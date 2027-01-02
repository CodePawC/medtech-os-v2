/**
 * equipment SSR 页面（薄入口：视图模型在 service 预计算，模板只展示）：
 * - GET  /equipment               列表（筛选 q/categoryId/departmentId/status + 分页；0016 起单一医械台账视图，历史 kind 参数忽略）
 * - GET  /equipment/new           新增医疗设备表单
 * - POST /equipment               新增医疗设备（表单 POST，x-www-form-urlencoded）
 * - GET  /equipment/:id           详情（含履历时间线）
 * - GET  /equipment/:id/edit      编辑医疗设备
 * - POST /equipment/:id           保存修改（隐藏 expectedVersion 乐观锁；状态变更同事务写履历）
 * 写请求由全局守卫强制 CSRF（Origin 严格匹配 / X-Requested-With）；非表单提交 415。
 */
import type { AppInstance } from '../../shared/types.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import type { AppEnv } from '../../config/env.js';
import {
  emptyQuerySchema,
  equipmentFormSchema,
  equipmentListPageQuerySchema,
  type EquipmentForm,
  type EquipmentListPageQuery,
} from './schema.js';
import type { EquipmentService, RequestCtx } from './service.js';
import type { EquipmentFormVm } from './page-model.js';
import { registerEquipmentBatchPages } from './pages-batch.js';
import { registerEquipmentLabelPages } from './pages-label.js';

export interface EquipmentPagesDeps {
  readonly equipmentService: EquipmentService;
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
    navKey: 'equipment',
    assets: {
      css: '/public/css/tokens.css',
      approvalsCss: '/public/css/approvals.css',
      equipmentCss: '/public/css/equipment.css',
      htmx: '/public/htmx/htmx.min.js',
      htmxInit: '/public/js/htmx-init.js',
      appJs: '/public/js/app.js',
    },
  };
}

const NO_STORE = 'no-store';
const FORM_QUERY = { querystring: emptyQuerySchema } as const;

/** 把已提交的扁平表单值回填到表单字段（仅用于错误回显；不信任为业务值）。 */
function applyRawValues(form: EquipmentFormVm, body: unknown): EquipmentFormVm {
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

export async function registerEquipmentPages(app: AppInstance, deps: EquipmentPagesDeps): Promise<void> {
  const svc = deps.equipmentService;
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

  // 入库批次页面先注册，避免 /equipment/:id 抢占 /equipment/intake-batches*。
  await registerEquipmentBatchPages(app, deps);
  // 二维码标牌页 /equipment/:id/label 也须在 /equipment/:id 之前注册。
  await registerEquipmentLabelPages(app, deps);

  app.get(
    '/equipment',
    {
      config: { permission: PERMISSIONS.EQUIPMENT_READ },
      schema: { tags: ['pages'], summary: 'SSR 医械台账列表（筛选 + 分页）', querystring: equipmentListPageQuerySchema },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = equipmentListPageQuerySchema.safeParse(req.query ?? {});
      const query: EquipmentListPageQuery = parsed.success ? parsed.data : equipmentListPageQuerySchema.parse({});
      const vm = await svc.listPage(principal, query);
      return viewPage(reply, 'pages/equipment-list', { ...baseVm(env, '设备台账 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/equipment/new',
    {
      config: { permission: PERMISSIONS.EQUIPMENT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新增医疗设备表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.newPage(principal);
      return viewPage(reply, 'pages/equipment-form', { ...baseVm(env, '新增设备 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/equipment',
    {
      config: { permission: PERMISSIONS.EQUIPMENT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新增医疗设备表单提交', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.newPage(principal);
        return viewPage(reply, 'pages/equipment-form', { ...baseVm(env, '新增设备 · MEDTECH OS v2'), ...vm, form: applyRawValues(vm.form as EquipmentFormVm, r.body), error: message }, code);
      };
      const parsed = equipmentFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（资产编码 2–64 位；金额最多两位小数；日期 YYYY-MM-DD）');
      try {
        const out = await svc.saveForm(principal, parsed.data, {}, reqCtx(r));
        return reply.redirect(`/equipment/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.get(
    '/equipment/:id',
    {
      config: { permission: PERMISSIONS.EQUIPMENT_READ },
      schema: { tags: ['pages'], summary: 'SSR 设备详情（含履历时间线）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.detailPage(principal, id);
        return viewPage(reply, 'pages/equipment-detail', { ...baseVm(env, '设备详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '设备不存在 · MEDTECH OS v2', messageOf(err, '设备台账记录不存在'), '/equipment');
        throw err;
      }
    },
  );

  app.get(
    '/equipment/:id/edit',
    {
      config: { permission: PERMISSIONS.EQUIPMENT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 编辑医疗设备表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.editPage(principal, id);
        return viewPage(reply, 'pages/equipment-form', { ...baseVm(env, '编辑设备 · MEDTECH OS v2'), ...vm, error: null });
      } catch (err) {
        return notFoundView(reply, statusOf(err, 404), '无法编辑 · MEDTECH OS v2', messageOf(err, '无法编辑该设备'), `/equipment/${id}`);
      }
    },
  );

  app.post(
    '/equipment/:id',
    {
      config: { permission: PERMISSIONS.EQUIPMENT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 保存设备修改（expectedVersion 乐观锁；状态变更同事务写履历）', querystring: FORM_QUERY.querystring },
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
          return viewPage(reply, 'pages/equipment-form', { ...baseVm(env, '编辑设备 · MEDTECH OS v2'), ...vm, form: applyRawValues(vm.form as EquipmentFormVm, r.body), error: message }, code);
        } catch {
          return notFoundView(reply, code, '无法保存 · MEDTECH OS v2', message, `/equipment/${id}`);
        }
      };
      const parsed = equipmentFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（金额最多两位小数；日期 YYYY-MM-DD）');
      const form: EquipmentForm = parsed.data;
      try {
        if (form.expectedVersion === undefined) throw new Error('缺少 expectedVersion');
        const out = await svc.saveForm(principal, form, { id, expectedVersion: form.expectedVersion }, reqCtx(r));
        return reply.redirect(`/equipment/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );
}
