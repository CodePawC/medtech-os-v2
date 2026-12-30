/**
 * negotiation SSR 页面（薄入口：视图模型在 service 预计算，模板只展示；≤768px 卡片化、无 JS 可读可提交）：
 * - GET  /negotiations                     列表（?status/q + 分页）
 * - GET  /negotiations/new                 创建表单（negotiation:create）
 * - POST /negotiations                     创建提交（x-www-form-urlencoded）
 * - GET  /negotiations/:id                 详情（供应商隔离视图；主持控制/报价/会签/录制入口按状态权限预计算）
 * - GET  /negotiations/:id/edit            编辑（仅 draft）
 * - POST /negotiations/:id                 保存修改（expectedVersion 乐观锁）
 * - GET  /negotiations/:id/room            议价房间（仅音频默认；动态 import livekit-client；断线轮询兜底）
 * - POST /negotiations/:id/register        报名签到
 * - POST /negotiations/:id/admit           准入（主持）
 * - POST /negotiations/:id/mute            静音/解除静音（主持）
 * - POST /negotiations/:id/open-round      开轮次（主持）
 * - POST /negotiations/:id/close-round     关轮次（主持）
 * - POST /negotiations/:id/pause           暂停（主持）
 * - POST /negotiations/:id/resume          恢复（主持）
 * - POST /negotiations/:id/quote           提交报价（供应商；二次确认）
 * - POST /negotiations/:id/quote-return    退回报价（主持）
 * - POST /negotiations/:id/signoff         会签
 * - POST /negotiations/:id/end             结束进入会签（主持；危险操作二次确认）
 * - POST /negotiations/:id/archive         归档（主持；危险操作二次确认）
 * - POST /negotiations/:id/recording-start 开始 Egress 录制（主持）
 * - POST /negotiations/:id/recording-stop  停止录制（主持）
 * 写请求由全局守卫强制 CSRF；非表单提交 415。
 */
import type { AppInstance } from '../../shared/types.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import type { AppEnv } from '../../config/env.js';
import {
  emptyQuerySchema,
  negotiationActionFormSchema,
  negotiationAdmitFormSchema,
  negotiationFormSchema,
  negotiationListPageQuerySchema,
  negotiationMuteFormSchema,
  negotiationQuoteFormSchema,
  negotiationQuoteReturnFormSchema,
  negotiationRecordingStopFormSchema,
  negotiationRegisterFormSchema,
  negotiationSignoffFormSchema,
  type NegotiationForm,
  type NegotiationListPageQuery,
} from './schema.js';
import type { NegotiationService } from './service.js';
import type { NegotiationFormVm } from './page-model.js';
import {
  applyRawValues,
  baseVm,
  createPageHelpers,
  FORM_QUERY,
  FORM_CT,
  isFormPost,
  messageOf,
  NO_STORE,
  reqCtx,
  statusOf,
  type FormRequest,
  type NegotiationPagesDeps,
  type PageReply,
} from './pages-common.js';

export type { NegotiationPagesDeps } from './pages-common.js';

export async function registerNegotiationPages(app: AppInstance, deps: NegotiationPagesDeps): Promise<void> {
  const svc = deps.negotiationService;
  const env = deps.env ?? app.env;
  const { viewPage, notFoundView, action } = createPageHelpers(svc, env);

  const ctx = (req: unknown, d: { _idempotencyKey?: string }) => ({
    ...reqCtx(req as FormRequest),
    idempotencyKey: d._idempotencyKey,
  });

  app.get(
    '/negotiations',
    {
      config: { permission: PERMISSIONS.NEGOTIATION_READ },
      schema: { tags: ['pages'], summary: 'SSR 阳光议价列表（状态筛选 + 分页）', querystring: negotiationListPageQuerySchema },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = negotiationListPageQuerySchema.safeParse(req.query ?? {});
      const query: NegotiationListPageQuery = parsed.success ? parsed.data : { page: 1, pageSize: 20 };
      const vm = await svc.listPage(principal, query);
      return viewPage(reply, 'pages/negotiation-list', { ...baseVm(env, '阳光议价 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/negotiations/new',
    {
      config: { permission: PERMISSIONS.NEGOTIATION_CREATE },
      schema: { tags: ['pages'], summary: 'SSR 新建阳光议价表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.newPage(principal);
      return viewPage(reply, 'pages/negotiation-form', { ...baseVm(env, '新建议价 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/negotiations',
    {
      config: { permission: PERMISSIONS.NEGOTIATION_CREATE },
      schema: { tags: ['pages'], summary: 'SSR 新建阳光议价表单提交', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type(FORM_CT).send('仅支持表单提交');
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.newPage(principal);
        return viewPage(reply, 'pages/negotiation-form', { ...baseVm(env, '新建议价 · MEDTECH OS v2'), ...vm, form: applyRawValues(vm.form as NegotiationFormVm, r.body), error: message }, code);
      };
      const parsed = negotiationFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（标题必填，说明不超过 5000 字）');
      try {
        const out = await svc.saveForm(principal, parsed.data, {}, reqCtx(r));
        return reply.redirect(`/negotiations/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.get(
    '/negotiations/:id',
    {
      config: { permission: PERMISSIONS.NEGOTIATION_READ },
      schema: { tags: ['pages'], summary: 'SSR 阳光议价详情（供应商隔离；主持/报价/会签入口预计算）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.detailPage(principal, id);
        return viewPage(reply, 'pages/negotiation-detail', { ...baseVm(env, '议价详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '议价不存在 · MEDTECH OS v2', messageOf(err, '议价不存在'), '/negotiations');
        throw err;
      }
    },
  );

  app.get(
    '/negotiations/:id/room',
    {
      config: { permission: PERMISSIONS.NEGOTIATION_READ },
      schema: { tags: ['pages'], summary: 'SSR 议价房间（默认关摄像头仅音频；动态 import livekit-client）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.detailPage(principal, id);
        return viewPage(reply, 'pages/negotiation-room', { ...baseVm(env, '议价房间 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '议价不存在 · MEDTECH OS v2', messageOf(err, '议价不存在'), '/negotiations');
        throw err;
      }
    },
  );

  app.get(
    '/negotiations/:id/edit',
    {
      config: { permission: PERMISSIONS.NEGOTIATION_CREATE },
      schema: { tags: ['pages'], summary: 'SSR 编辑议价表单（仅草稿）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.editPage(principal, id);
        return viewPage(reply, 'pages/negotiation-form', { ...baseVm(env, '编辑议价 · MEDTECH OS v2'), ...vm, error: null });
      } catch (err) {
        return notFoundView(reply, statusOf(err, 404), '无法编辑 · MEDTECH OS v2', messageOf(err, '无法编辑该议价'), `/negotiations/${id}`);
      }
    },
  );

  app.post(
    '/negotiations/:id',
    {
      config: { permission: PERMISSIONS.NEGOTIATION_CREATE },
      schema: { tags: ['pages'], summary: 'SSR 保存议价修改（expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type(FORM_CT).send('仅支持表单提交');
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        try {
          const vm = await svc.editPage(principal, id);
          return viewPage(reply, 'pages/negotiation-form', { ...baseVm(env, '编辑议价 · MEDTECH OS v2'), ...vm, form: applyRawValues(vm.form as NegotiationFormVm, r.body), error: message }, code);
        } catch {
          return notFoundView(reply, code, '无法保存 · MEDTECH OS v2', message, `/negotiations/${id}`);
        }
      };
      const parsed = negotiationFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式');
      const form: NegotiationForm = parsed.data;
      try {
        if (form.expectedVersion === undefined) throw new Error('缺少 expectedVersion');
        const out = await svc.saveForm(principal, form, { id, expectedVersion: form.expectedVersion }, reqCtx(r));
        return reply.redirect(`/negotiations/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  // ---- 表单动作（POST /negotiations/:id/<action>） ----
  app.post(
    '/negotiations/:id/register',
    { config: { permission: PERMISSIONS.NEGOTIATION_READ }, schema: { tags: ['pages'], summary: 'SSR 报名签到表单', querystring: FORM_QUERY.querystring } } as never,
    (req, reply) =>
      action(req, reply, '报名失败 · MEDTECH OS v2', '表单参数无效，请返回重试', (body, principal, id) => {
        const p = negotiationRegisterFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        return { ok: true, run: () => svc.register(principal, id, p.data, ctx(req, p.data)) };
      }),
  );
  app.post(
    '/negotiations/:id/admit',
    { config: { permission: PERMISSIONS.NEGOTIATION_HOST }, schema: { tags: ['pages'], summary: 'SSR 准入表单（主持控制）', querystring: FORM_QUERY.querystring } } as never,
    (req, reply) =>
      action(req, reply, '准入失败 · MEDTECH OS v2', '表单参数无效，请返回重试', (body, principal, id) => {
        const p = negotiationAdmitFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        return { ok: true, run: () => svc.admit(principal, id, p.data, ctx(req, p.data)) };
      }),
  );
  app.post(
    '/negotiations/:id/mute',
    { config: { permission: PERMISSIONS.NEGOTIATION_HOST }, schema: { tags: ['pages'], summary: 'SSR 静音/解除静音表单（主持控制）', querystring: FORM_QUERY.querystring } } as never,
    (req, reply) =>
      action(req, reply, '静音控制失败 · MEDTECH OS v2', '表单参数无效，请返回重试', (body, principal, id) => {
        const p = negotiationMuteFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        return { ok: true, run: () => svc.mute(principal, id, p.data, ctx(req, p.data)) };
      }),
  );
  app.post(
    '/negotiations/:id/open-round',
    { config: { permission: PERMISSIONS.NEGOTIATION_HOST }, schema: { tags: ['pages'], summary: 'SSR 开启轮次（主持控制）', querystring: FORM_QUERY.querystring } } as never,
    (req, reply) =>
      action(req, reply, '开启轮次失败 · MEDTECH OS v2', '表单参数无效，请返回重试', (body, principal, id) => {
        const p = negotiationActionFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        return { ok: true, run: () => svc.openRound(principal, id, p.data, ctx(req, p.data)) };
      }),
  );
  app.post(
    '/negotiations/:id/close-round',
    { config: { permission: PERMISSIONS.NEGOTIATION_HOST }, schema: { tags: ['pages'], summary: 'SSR 关闭轮次（主持控制）', querystring: FORM_QUERY.querystring } } as never,
    (req, reply) =>
      action(req, reply, '关闭轮次失败 · MEDTECH OS v2', '表单参数无效，请返回重试', (body, principal, id) => {
        const p = negotiationActionFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        return { ok: true, run: () => svc.closeRound(principal, id, p.data, ctx(req, p.data)) };
      }),
  );
  app.post(
    '/negotiations/:id/pause',
    { config: { permission: PERMISSIONS.NEGOTIATION_HOST }, schema: { tags: ['pages'], summary: 'SSR 暂停议价（主持控制）', querystring: FORM_QUERY.querystring } } as never,
    (req, reply) =>
      action(req, reply, '暂停失败 · MEDTECH OS v2', '表单参数无效，请返回重试', (body, principal, id) => {
        const p = negotiationActionFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        return { ok: true, run: () => svc.pause(principal, id, p.data, ctx(req, p.data)) };
      }),
  );
  app.post(
    '/negotiations/:id/resume',
    { config: { permission: PERMISSIONS.NEGOTIATION_HOST }, schema: { tags: ['pages'], summary: 'SSR 恢复议价（主持控制）', querystring: FORM_QUERY.querystring } } as never,
    (req, reply) =>
      action(req, reply, '恢复失败 · MEDTECH OS v2', '表单参数无效，请返回重试', (body, principal, id) => {
        const p = negotiationActionFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        return { ok: true, run: () => svc.resume(principal, id, p.data, ctx(req, p.data)) };
      }),
  );
  app.post(
    '/negotiations/:id/quote',
    { config: { permission: PERMISSIONS.NEGOTIATION_QUOTE }, schema: { tags: ['pages'], summary: 'SSR 提交报价（供应商；金额 inputmode=decimal）', querystring: FORM_QUERY.querystring } } as never,
    (req, reply) =>
      action(req, reply, '报价提交失败 · MEDTECH OS v2', '请填写正确的报价金额（大于 0，最多两位小数）', (body, principal, id) => {
        const p = negotiationQuoteFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        return { ok: true, run: () => svc.quoteSubmit(principal, id, p.data, ctx(req, p.data)) };
      }),
  );
  app.post(
    '/negotiations/:id/quote-return',
    { config: { permission: PERMISSIONS.NEGOTIATION_HOST }, schema: { tags: ['pages'], summary: 'SSR 退回报价（主持控制）', querystring: FORM_QUERY.querystring } } as never,
    (req, reply) =>
      action(req, reply, '退回报价失败 · MEDTECH OS v2', '表单参数无效，请返回重试', (body, principal, id) => {
        const p = negotiationQuoteReturnFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        return { ok: true, run: () => svc.quoteReturn(principal, id, p.data, ctx(req, p.data)) };
      }),
  );
  app.post(
    '/negotiations/:id/signoff',
    { config: { permission: PERMISSIONS.NEGOTIATION_SIGNOFF }, schema: { tags: ['pages'], summary: 'SSR 会签表单（signoff 状态）', querystring: FORM_QUERY.querystring } } as never,
    (req, reply) =>
      action(req, reply, '会签失败 · MEDTECH OS v2', '表单参数无效，请返回重试', (body, principal, id) => {
        const p = negotiationSignoffFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        return { ok: true, run: () => svc.signoff(principal, id, p.data, ctx(req, p.data)) };
      }),
  );
  app.post(
    '/negotiations/:id/end',
    { config: { permission: PERMISSIONS.NEGOTIATION_HOST }, schema: { tags: ['pages'], summary: 'SSR 结束议价（主持控制；危险操作二次确认）', querystring: FORM_QUERY.querystring } } as never,
    (req, reply) =>
      action(req, reply, '结束议价失败 · MEDTECH OS v2', '表单参数无效，请返回重试', (body, principal, id) => {
        const p = negotiationActionFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        return { ok: true, run: () => svc.end(principal, id, p.data, ctx(req, p.data)) };
      }),
  );
  app.post(
    '/negotiations/:id/archive',
    { config: { permission: PERMISSIONS.NEGOTIATION_ARCHIVE }, schema: { tags: ['pages'], summary: 'SSR 归档议价（危险操作二次确认；归档后只读）', querystring: FORM_QUERY.querystring } } as never,
    (req, reply) =>
      action(req, reply, '归档失败 · MEDTECH OS v2', '表单参数无效，请返回重试', (body, principal, id) => {
        const p = negotiationActionFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        return { ok: true, run: () => svc.archive(principal, id, p.data, ctx(req, p.data)) };
      }),
  );
  app.post(
    '/negotiations/:id/recording-start',
    { config: { permission: PERMISSIONS.NEGOTIATION_HOST }, schema: { tags: ['pages'], summary: 'SSR 开始服务端 Egress 录制（主持控制）', querystring: FORM_QUERY.querystring } } as never,
    (req, reply) =>
      action(req, reply, '开始录制失败 · MEDTECH OS v2', '表单参数无效，请返回重试', (body, principal, id) => {
        const p = negotiationActionFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        return { ok: true, run: () => svc.recordingStart(principal, id, p.data, ctx(req, p.data)) };
      }),
  );
  app.post(
    '/negotiations/:id/recording-stop',
    { config: { permission: PERMISSIONS.NEGOTIATION_HOST }, schema: { tags: ['pages'], summary: 'SSR 停止录制（主持控制）', querystring: FORM_QUERY.querystring } } as never,
    (req, reply) =>
      action(req, reply, '停止录制失败 · MEDTECH OS v2', '表单参数无效，请返回重试', (body, principal, id) => {
        const p = negotiationRecordingStopFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        return { ok: true, run: () => svc.recordingStop(principal, id, p.data, ctx(req, p.data)) };
      }),
  );
}
