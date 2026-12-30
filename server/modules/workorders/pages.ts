/**
 * workorders SSR 页面（薄入口：视图模型在 service 预计算，模板只展示）：
 * - GET  /workorders                     工单列表（?status/priority/q + 分页）
 * - GET  /workorders/new                 报修表单（仅 workorder:write）
 * - POST /workorders                     报修提交（表单 POST，x-www-form-urlencoded）
 * - GET  /workorders/:id                 详情（含流转历史与派工/接单/到场/完工/验收/关闭/取消入口）
 * - GET  /workorders/:id/edit            编辑工单（仅待派工；非待派工 422）
 * - POST /workorders/:id                 保存修改（隐藏 expectedVersion 乐观锁）
 * - POST /workorders/:id/dispatch        派工（workorder:dispatch；仅待派工）
 * - POST /workorders/:id/accept          接单（仅已派工）
 * - POST /workorders/:id/arrive          到场（仅已接单）
 * - POST /workorders/:id/complete        完工（仅已到场）
 * - POST /workorders/:id/clinical-accept 临床验收（仅已完工）
 * - POST /workorders/:id/close           关闭（仅临床已验收）
 * - POST /workorders/:id/cancel          取消（待派工/已派工/已接单/已到场）
 * 写请求由全局守卫强制 CSRF（Origin 严格匹配 / X-Requested-With）；非表单提交 415。
 */
import type { AppInstance } from '../../shared/types.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import type { AppEnv } from '../../config/env.js';
import {
  emptyQuerySchema,
  workorderActionFormSchema,
  workorderCancelFormSchema,
  workorderClinicalFormSchema,
  workorderCompleteFormSchema,
  workorderDispatchFormSchema,
  workorderFormSchema,
  workorderListPageQuerySchema,
  type WorkorderForm,
  type WorkorderListPageQuery,
} from './schema.js';
import type { RequestCtx, WorkordersService } from './service.js';
import type { WorkorderFormVm } from './page-model.js';

export interface WorkordersPagesDeps {
  readonly workordersService: WorkordersService;
  readonly env?: Pick<AppEnv, 'APP_ENV'>;
}

interface FormRequest {
  readonly ip?: string;
  readonly id: string;
  readonly headers: Record<string, unknown>;
  readonly body: unknown;
  readonly params: unknown;
  readonly query: unknown;
}

function isFormPost(req: FormRequest): boolean {
  return String(req.headers['content-type'] ?? '').toLowerCase().includes('application/x-www-form-urlencoded');
}

function reqCtx(req: FormRequest): RequestCtx {
  return { ip: req.ip, requestId: req.id };
}

function statusOf(err: unknown, fallback: number): number {
  const s = (err as { status?: number }).status;
  return typeof s === 'number' && s >= 400 && s < 600 ? s : fallback;
}

function messageOf(err: unknown, fallback: string): string {
  const msg = (err as { message?: string }).message;
  return msg || fallback;
}

function baseVm(env: Pick<AppEnv, 'APP_ENV'> | undefined, title: string): Record<string, unknown> {
  return {
    title,
    appVersion: '0.1.0',
    environment: env?.APP_ENV ?? 'unknown',
    showNoticesNav: true,
    showWorkordersNav: true,
    navKey: 'workorders',
    assets: {
      css: '/public/css/tokens.css',
      approvalsCss: '/public/css/approvals.css',
      equipmentCss: '/public/css/equipment.css',
      noticesCss: '/public/css/notices.css',
      workordersCss: '/public/css/workorders.css',
      htmx: '/public/htmx/htmx.min.js',
      htmxInit: '/public/js/htmx-init.js',
      appJs: '/public/js/app.js',
    },
  };
}

const NO_STORE = 'no-store';
const FORM_QUERY = { querystring: emptyQuerySchema } as const;

/** 把已提交的扁平表单值回填到表单字段（仅用于错误回显；不信任为业务值）。 */
function applyRawValues(form: WorkorderFormVm, body: unknown): WorkorderFormVm {
  const raw: Record<string, string> = {};
  if (body && typeof body === 'object') {
    for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
      if (typeof v === 'string') raw[k] = v;
    }
  }
  return {
    ...form,
    fields: form.fields.map((f) => {
      if (raw[f.name] === undefined || f.readOnly) return f;
      const next = { ...f, value: raw[f.name] as string };
      if (f.type === 'select' && f.options.length > 0) {
        return { ...next, options: f.options.map((o) => ({ ...o, selected: o.value === next.value })) };
      }
      return next;
    }),
  };
}

export async function registerWorkordersPages(app: AppInstance, deps: WorkordersPagesDeps): Promise<void> {
  const svc = deps.workordersService;
  const env = deps.env ?? app.env;
  type PageReply = {
    status: (code: number) => PageReply;
    header: (k: string, v: string) => PageReply;
    view: (t: string, vm: Record<string, unknown>, o: Record<string, unknown>) => unknown;
    type: (t: string) => PageReply;
    send: (b: string) => unknown;
    redirect: (url: string, code?: number) => unknown;
  };
  const viewPage = (reply: PageReply, template: string, vm: Record<string, unknown>, code?: number): unknown => {
    const target = code === undefined ? reply : reply.status(code);
    target.header('Cache-Control', NO_STORE);
    return target.view(template, vm, { layout: 'layouts/base' });
  };
  const notFoundView = (reply: PageReply, code: number, title: string, message: string, backHref: string): unknown =>
    viewPage(reply, 'pages/not-found', { ...baseVm(env, title), message, backHref }, code);

  /** 流转动作表单统一处理：登录/表单类型/参数校验 → 命令 → 重定向详情；失败渲染 4xx 提示页。 */
  const action = async (
    req: unknown,
    reply: PageReply,
    failTitle: string,
    badBodyMsg: string,
    parse: (body: unknown) => { ok: true; run: () => Promise<{ item: { id: string } }> } | { ok: false },
  ): Promise<unknown> => {
    const principal = getPrincipal(req as never);
    if (!principal) return reply.redirect('/login');
    const r = req as FormRequest;
    const { id } = r.params as { id: string };
    if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
    const p = parse(r.body ?? {});
    if (!p.ok) return notFoundView(reply, 400, failTitle, badBodyMsg, `/workorders/${id}`);
    try {
      const out = await p.run();
      return reply.redirect(`/workorders/${out.item.id}`);
    } catch (err) {
      return notFoundView(reply, statusOf(err, 422), failTitle, messageOf(err, '操作失败'), `/workorders/${id}`);
    }
  };

  app.get(
    '/workorders',
    {
      config: { permission: PERMISSIONS.WORKORDER_READ },
      schema: { tags: ['pages'], summary: 'SSR 工单列表（状态/优先级筛选 + 分页）', querystring: workorderListPageQuerySchema },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = workorderListPageQuerySchema.safeParse(req.query ?? {});
      const query: WorkorderListPageQuery = parsed.success ? parsed.data : { page: 1, pageSize: 20 };
      const vm = await svc.listPage(principal, query);
      return viewPage(reply, 'pages/workorders-list', { ...baseVm(env, '工单池 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/workorders/new',
    {
      config: { permission: PERMISSIONS.WORKORDER_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建报修工单表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.newPage(principal);
      return viewPage(reply, 'pages/workorders-form', { ...baseVm(env, '新建报修 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/workorders',
    {
      config: { permission: PERMISSIONS.WORKORDER_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建报修表单提交', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.newPage(principal);
        return viewPage(reply, 'pages/workorders-form', { ...baseVm(env, '新建报修 · MEDTECH OS v2'), ...vm, form: applyRawValues(vm.form as WorkorderFormVm, r.body), error: message }, code);
      };
      const parsed = workorderFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（设备、故障标题、故障描述必填；描述不超过 5000 字）');
      try {
        const out = await svc.saveForm(principal, parsed.data, {}, reqCtx(r));
        return reply.redirect(`/workorders/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.get(
    '/workorders/:id',
    {
      config: { permission: PERMISSIONS.WORKORDER_READ },
      schema: { tags: ['pages'], summary: 'SSR 工单详情（流转动作按权限与状态预计算）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.detailPage(principal, id);
        return viewPage(reply, 'pages/workorders-detail', { ...baseVm(env, '工单详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '工单不存在 · MEDTECH OS v2', messageOf(err, '工单不存在'), '/workorders');
        throw err;
      }
    },
  );

  app.get(
    '/workorders/:id/edit',
    {
      config: { permission: PERMISSIONS.WORKORDER_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 编辑工单表单（仅待派工）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.editPage(principal, id);
        return viewPage(reply, 'pages/workorders-form', { ...baseVm(env, '编辑工单 · MEDTECH OS v2'), ...vm, error: null });
      } catch (err) {
        return notFoundView(reply, statusOf(err, 404), '无法编辑 · MEDTECH OS v2', messageOf(err, '无法编辑该工单'), `/workorders/${id}`);
      }
    },
  );

  app.post(
    '/workorders/:id',
    {
      config: { permission: PERMISSIONS.WORKORDER_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 保存工单修改（expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        try {
          const vm = await svc.editPage(principal, id);
          return viewPage(reply, 'pages/workorders-form', { ...baseVm(env, '编辑工单 · MEDTECH OS v2'), ...vm, form: applyRawValues(vm.form as WorkorderFormVm, r.body), error: message }, code);
        } catch {
          return notFoundView(reply, code, '无法保存 · MEDTECH OS v2', message, `/workorders/${id}`);
        }
      };
      const parsed = workorderFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（设备、故障标题、故障描述必填；描述不超过 5000 字）');
      const form: WorkorderForm = parsed.data;
      try {
        if (form.expectedVersion === undefined) throw new Error('缺少 expectedVersion');
        const out = await svc.saveForm(principal, form, { id, expectedVersion: form.expectedVersion }, reqCtx(r));
        return reply.redirect(`/workorders/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.post(
    '/workorders/:id/dispatch',
    {
      config: { permission: PERMISSIONS.WORKORDER_DISPATCH },
      schema: { tags: ['pages'], summary: 'SSR 派工表单（仅待派工；expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    (req, reply) =>
      action(req, reply, '派工失败 · MEDTECH OS v2', '请选择派工对象并填写参数', (body) => {
        const p = workorderDispatchFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        const principal = getPrincipal(req)!;
        const { id } = req.params as { id: string };
        return { ok: true, run: () => svc.dispatch(principal, id, p.data, { ...reqCtx(req as unknown as FormRequest), idempotencyKey: p.data._idempotencyKey }) };
      }),
  );

  app.post(
    '/workorders/:id/accept',
    {
      config: { permission: PERMISSIONS.WORKORDER_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 接单表单（仅已派工；expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    (req, reply) =>
      action(req, reply, '接单失败 · MEDTECH OS v2', '表单参数无效，请返回重试', (body) => {
        const p = workorderActionFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        const principal = getPrincipal(req)!;
        const { id } = req.params as { id: string };
        return { ok: true, run: () => svc.accept(principal, id, p.data.expectedVersion, { ...reqCtx(req as unknown as FormRequest), idempotencyKey: p.data._idempotencyKey }) };
      }),
  );

  app.post(
    '/workorders/:id/arrive',
    {
      config: { permission: PERMISSIONS.WORKORDER_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 到场表单（仅已接单；expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    (req, reply) =>
      action(req, reply, '到场失败 · MEDTECH OS v2', '表单参数无效，请返回重试', (body) => {
        const p = workorderActionFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        const principal = getPrincipal(req)!;
        const { id } = req.params as { id: string };
        return { ok: true, run: () => svc.arrive(principal, id, p.data.expectedVersion, { ...reqCtx(req as unknown as FormRequest), idempotencyKey: p.data._idempotencyKey }) };
      }),
  );

  app.post(
    '/workorders/:id/complete',
    {
      config: { permission: PERMISSIONS.WORKORDER_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 完工表单（仅已到场；expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    (req, reply) =>
      action(req, reply, '完工失败 · MEDTECH OS v2', '表单参数无效，请返回重试', (body) => {
        const p = workorderCompleteFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        const principal = getPrincipal(req)!;
        const { id } = req.params as { id: string };
        return { ok: true, run: () => svc.complete(principal, id, p.data, { ...reqCtx(req as unknown as FormRequest), idempotencyKey: p.data._idempotencyKey }) };
      }),
  );

  app.post(
    '/workorders/:id/clinical-accept',
    {
      config: { permission: PERMISSIONS.WORKORDER_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 临床验收表单（仅已完工；expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    (req, reply) =>
      action(req, reply, '验收失败 · MEDTECH OS v2', '表单参数无效，请返回重试', (body) => {
        const p = workorderClinicalFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        const principal = getPrincipal(req)!;
        const { id } = req.params as { id: string };
        return { ok: true, run: () => svc.clinicalAccept(principal, id, p.data, { ...reqCtx(req as unknown as FormRequest), idempotencyKey: p.data._idempotencyKey }) };
      }),
  );

  app.post(
    '/workorders/:id/close',
    {
      config: { permission: PERMISSIONS.WORKORDER_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 关闭工单表单（仅临床已验收；expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    (req, reply) =>
      action(req, reply, '关闭失败 · MEDTECH OS v2', '表单参数无效，请返回重试', (body) => {
        const p = workorderActionFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        const principal = getPrincipal(req)!;
        const { id } = req.params as { id: string };
        return { ok: true, run: () => svc.close(principal, id, p.data.expectedVersion, { ...reqCtx(req as unknown as FormRequest), idempotencyKey: p.data._idempotencyKey }) };
      }),
  );

  app.post(
    '/workorders/:id/cancel',
    {
      config: { permission: PERMISSIONS.WORKORDER_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 取消工单表单（待派工/已派工/已接单/已到场；expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    (req, reply) =>
      action(req, reply, '取消失败 · MEDTECH OS v2', '请填写取消原因', (body) => {
        const p = workorderCancelFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        const principal = getPrincipal(req)!;
        const { id } = req.params as { id: string };
        return { ok: true, run: () => svc.cancel(principal, id, p.data, { ...reqCtx(req as unknown as FormRequest), idempotencyKey: p.data._idempotencyKey }) };
      }),
  );
}
