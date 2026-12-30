/**
 * inspections SSR 页面（风险待办）：/inspection-risks*。
 * 视图模型在 service 预计算，模板只展示；写请求由全局守卫强制 CSRF，非表单提交 415。
 * 验证/关闭路由声明 PERMISSIONS.INSPECTION_VERIFY（默认仅 admin）。
 */
import type { AppInstance } from '../../shared/types.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import type { AppEnv } from '../../config/env.js';
import {
  riskActionFormSchema,
  riskFormSchema,
  riskListPageQuerySchema,
  riskRectifyFormSchema,
  type RiskListPageQuery,
} from './schema.js';
import type { InspectionsService } from './service.js';
import type { RiskFormVm } from './page-model.js';
import {
  FORM_QUERY,
  applyRawValues,
  baseVm,
  createPageKit,
  isFormPost,
  messageOf,
  reqCtx,
  statusOf,
  type FormRequest,
} from './pages-helpers.js';

export interface InspectionRiskPagesDeps {
  readonly inspectionsService: InspectionsService;
  readonly env?: Pick<AppEnv, 'APP_ENV'>;
}

export async function registerInspectionRiskPages(app: AppInstance, deps: InspectionRiskPagesDeps): Promise<void> {
  const svc = deps.inspectionsService;
  const env = deps.env ?? app.env;
  const { viewPage, notFoundView, plain415, action } = createPageKit(env);
    // ================= 风险待办 =================
    app.get(
      '/inspection-risks',
      {
        config: { permission: PERMISSIONS.INSPECTION_READ },
        schema: { tags: ['pages'], summary: 'SSR 风险待办列表（状态/等级/超期筛选 + 分页）', querystring: riskListPageQuerySchema },
      } as never,
      async (req, reply) => {
        const principal = getPrincipal(req);
        if (!principal) return reply.redirect('/login');
        const parsed = riskListPageQuerySchema.safeParse(req.query ?? {});
        const query: RiskListPageQuery = parsed.success ? parsed.data : { page: 1, pageSize: 20 };
        const vm = await svc.risksPage(principal, query);
        return viewPage(reply, 'pages/inspection-risks', { ...baseVm(env, '风险待办 · MEDTECH OS v2'), ...vm });
      },
    );
  
    app.get(
      '/inspection-risks/new',
      {
        config: { permission: PERMISSIONS.INSPECTION_WRITE },
        schema: { tags: ['pages'], summary: 'SSR 登记风险待办表单', querystring: FORM_QUERY.querystring },
      } as never,
      async (req, reply) => {
        const principal = getPrincipal(req);
        if (!principal) return reply.redirect('/login');
        const q = (req.query ?? {}) as { equipmentId?: string; taskId?: string; title?: string };
        const vm = await svc.riskNewPage(principal, { equipmentId: q.equipmentId, taskId: q.taskId, title: q.title });
        return viewPage(reply, 'pages/inspection-risk-form', { ...baseVm(env, '登记风险待办 · MEDTECH OS v2'), ...vm, error: null });
      },
    );
  
    app.post(
      '/inspection-risks',
      {
        config: { permission: PERMISSIONS.INSPECTION_WRITE },
        schema: { tags: ['pages'], summary: 'SSR 登记风险待办表单提交', querystring: FORM_QUERY.querystring },
      } as never,
      async (req, reply) => {
        const principal = getPrincipal(req);
        if (!principal) return reply.redirect('/login');
        const r = req as unknown as FormRequest;
        if (!isFormPost(r)) return plain415(reply);
        const renderErr = async (code: number, message: string): Promise<unknown> => {
          const vm = await svc.riskNewPage(principal);
          return viewPage(reply, 'pages/inspection-risk-form', { ...baseVm(env, '登记风险待办 · MEDTECH OS v2'), ...vm, form: applyRawValues(vm.form as RiskFormVm, r.body), error: message }, code);
        };
        const parsed = riskFormSchema.safeParse(r.body ?? {});
        if (!parsed.success) return renderErr(400, '请检查必填项与格式（关联设备、风险标题、处理人必填）');
        try {
          const out = await svc.saveRiskForm(principal, parsed.data, reqCtx(r));
          return reply.redirect(`/inspection-risks/${out.item.id}`);
        } catch (err) {
          return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
        }
      },
    );
  
    app.get(
      '/inspection-risks/:id',
      {
        config: { permission: PERMISSIONS.INSPECTION_READ },
        schema: { tags: ['pages'], summary: 'SSR 风险待办详情（处理/整改/验证/关闭 + 流转日志）', querystring: FORM_QUERY.querystring },
      } as never,
      async (req, reply) => {
        const principal = getPrincipal(req);
        if (!principal) return reply.redirect('/login');
        const { id } = req.params as { id: string };
        try {
          const vm = await svc.riskDetailPage(principal, id);
          return viewPage(reply, 'pages/inspection-risk-detail', { ...baseVm(env, '风险待办详情 · MEDTECH OS v2'), ...vm });
        } catch (err) {
          if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '风险待办不存在 · MEDTECH OS v2', messageOf(err, '风险待办不存在'), '/inspection-risks');
          throw err;
        }
      },
    );
  
    app.post(
      '/inspection-risks/:id/start',
      {
        config: { permission: PERMISSIONS.INSPECTION_WRITE },
        schema: { tags: ['pages'], summary: 'SSR 开始处理风险待办（open → processing）', querystring: FORM_QUERY.querystring },
      } as never,
      (req, reply) => {
        const { id } = req.params as { id: string };
        return action(req, reply, '开始处理失败 · MEDTECH OS v2', '表单参数无效，请返回重试', `/inspection-risks/${id}`, (body) => {
          const p = riskActionFormSchema.safeParse(body);
          if (!p.success) return { ok: false };
          const principal = getPrincipal(req)!;
          return { ok: true, run: () => svc.startRisk(principal, id, { expectedVersion: p.data.expectedVersion, note: p.data.note, _idempotencyKey: p.data._idempotencyKey }, { ...reqCtx(req as unknown as FormRequest), idempotencyKey: p.data._idempotencyKey }) };
        }, (out) => `/inspection-risks/${out.item.id}`);
      },
    );
  
    app.post(
      '/inspection-risks/:id/rectify',
      {
        config: { permission: PERMISSIONS.INSPECTION_WRITE },
        schema: { tags: ['pages'], summary: 'SSR 登记整改（open/processing → rectified）', querystring: FORM_QUERY.querystring },
      } as never,
      (req, reply) => {
        const { id } = req.params as { id: string };
        return action(req, reply, '登记整改失败 · MEDTECH OS v2', '请填写整改说明', `/inspection-risks/${id}`, (body) => {
          const p = riskRectifyFormSchema.safeParse(body);
          if (!p.success) return { ok: false };
          const principal = getPrincipal(req)!;
          return { ok: true, run: () => svc.rectifyRisk(principal, id, p.data, { ...reqCtx(req as unknown as FormRequest), idempotencyKey: p.data._idempotencyKey }) };
        }, (out) => `/inspection-risks/${out.item.id}`);
      },
    );
  
    app.post(
      '/inspection-risks/:id/verify',
      {
        config: { permission: PERMISSIONS.INSPECTION_VERIFY },
        schema: { tags: ['pages'], summary: 'SSR 验证风险待办（rectified → verified；仅 inspection:verify）', querystring: FORM_QUERY.querystring },
      } as never,
      (req, reply) => {
        const { id } = req.params as { id: string };
        return action(req, reply, '验证失败 · MEDTECH OS v2', '表单参数无效，请返回重试', `/inspection-risks/${id}`, (body) => {
          const p = riskActionFormSchema.safeParse(body);
          if (!p.success) return { ok: false };
          const principal = getPrincipal(req)!;
          return { ok: true, run: () => svc.verifyRisk(principal, id, { expectedVersion: p.data.expectedVersion, note: p.data.note, _idempotencyKey: p.data._idempotencyKey }, { ...reqCtx(req as unknown as FormRequest), idempotencyKey: p.data._idempotencyKey }) };
        }, (out) => `/inspection-risks/${out.item.id}`);
      },
    );
  
    app.post(
      '/inspection-risks/:id/close',
      {
        config: { permission: PERMISSIONS.INSPECTION_VERIFY },
        schema: { tags: ['pages'], summary: 'SSR 关闭风险待办（verified → closed；仅 inspection:verify）', querystring: FORM_QUERY.querystring },
      } as never,
      (req, reply) => {
        const { id } = req.params as { id: string };
        return action(req, reply, '关闭失败 · MEDTECH OS v2', '表单参数无效，请返回重试', `/inspection-risks/${id}`, (body) => {
          const p = riskActionFormSchema.safeParse(body);
          if (!p.success) return { ok: false };
          const principal = getPrincipal(req)!;
          return { ok: true, run: () => svc.closeRisk(principal, id, { expectedVersion: p.data.expectedVersion, note: p.data.note, _idempotencyKey: p.data._idempotencyKey }, { ...reqCtx(req as unknown as FormRequest), idempotencyKey: p.data._idempotencyKey }) };
        }, (out) => `/inspection-risks/${out.item.id}`);
      },
    );
}
