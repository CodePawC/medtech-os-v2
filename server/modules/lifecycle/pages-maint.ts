/**
 * lifecycle SSR 页面（维保）：工作台入口由 pages.ts 注册，本文件注册维保计划/记录全部页面。
 * 视图模型在 ssr-maint.ts 预计算，模板只展示；写请求由全局守卫强制 CSRF，非表单提交 415。
 */
import type { AppInstance } from '../../shared/types.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import type { AppEnv } from '../../config/env.js';
import {
  maintenanceListPageQuerySchema,
  maintenancePlanFormSchema,
  maintenanceRecordFormSchema,
  maintenanceRecordListPageQuerySchema,
  type MaintenanceListPageQuery,
  type MaintenanceRecordListPageQuery,
} from './schema.js';
import type { LifecycleService } from './service.js';
import * as ssr from './ssr-maint.js';
import type { LifecycleFormVm } from './vm-forms.js';
import { withSelectValues } from './form-defaults.js';
import {
  FORM_QUERY,
  baseVm,
  createPageKit,
  isFormPost,
  messageOf,
  reqCtx,
  statusOf,
  type FormRequest,
} from './pages-helpers.js';

export interface LifecycleMaintPagesDeps {
  readonly lifecycleService: LifecycleService;
  readonly env?: Pick<AppEnv, 'APP_ENV'>;
}

const PLAN_SELECTS = ['equipmentId', 'supplierId', 'frequency'] as const;
const RECORD_SELECTS = ['planId', 'equipmentId', 'maintenanceType'] as const;

export async function registerLifecycleMaintPages(app: AppInstance, deps: LifecycleMaintPagesDeps): Promise<void> {
  const svc = deps.lifecycleService;
  const env = deps.env ?? app.env;
  const { viewPage, notFoundView, plain415, action } = createPageKit(env);
  const base = (title: string): Record<string, unknown> => baseVm(env, title);

  // ---------- 维保计划列表 ----------
  app.get(
    '/lifecycle/maintenance',
    {
      config: { permission: PERMISSIONS.LIFECYCLE_READ },
      schema: { tags: ['pages'], summary: 'SSR 维保计划列表（状态/频次筛选 + 分页）', querystring: maintenanceListPageQuerySchema },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = maintenanceListPageQuerySchema.safeParse(req.query ?? {});
      const query: MaintenanceListPageQuery = parsed.success ? parsed.data : { page: 1, pageSize: 20 };
      const vm = await svc.maintenancePage(principal, query);
      return viewPage(reply, 'pages/lifecycle-list', { ...base('维保计划 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/lifecycle/maintenance/new',
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建维保计划表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.maintenanceNewPage(principal);
      return viewPage(reply, 'pages/lifecycle-form', { ...base('新建维保计划 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/lifecycle/maintenance/new',
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 创建维保计划表单提交', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.maintenanceNewPage(principal);
        const form = withSelectValues(vm.form as LifecycleFormVm, r.body as Record<string, unknown>, PLAN_SELECTS);
        return viewPage(reply, 'pages/lifecycle-form', { ...base('新建维保计划 · MEDTECH OS v2'), ...vm, form, error: message }, code);
      };
      const parsed = maintenancePlanFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（计划名称、设备、频次必填）');
      try {
        const out = await svc.saveMaintenancePlanForm(principal, parsed.data, {}, reqCtx(r));
        return reply.redirect(`/lifecycle/maintenance/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.get(
    '/lifecycle/maintenance/records',
    {
      config: { permission: PERMISSIONS.LIFECYCLE_READ },
      schema: { tags: ['pages'], summary: 'SSR 维保记录列表（状态筛选 + 分页）', querystring: maintenanceRecordListPageQuerySchema },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = maintenanceRecordListPageQuerySchema.safeParse(req.query ?? {});
      const query: MaintenanceRecordListPageQuery = parsed.success ? parsed.data : { page: 1, pageSize: 20 };
      const vm = await ssr.maintenanceRecordsPage(svc, principal, query);
      return viewPage(reply, 'pages/lifecycle-list', { ...base('维保记录 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/lifecycle/maintenance/records/new',
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 登记维保记录表单（可带 ?planId= 预选计划）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const q = (req.query ?? {}) as { planId?: unknown };
      const preset = typeof q.planId === 'string' && q.planId.length > 0 ? { planId: q.planId } : undefined;
      const vm = await svc.maintenanceRecordNewPage(principal, preset);
      return viewPage(reply, 'pages/lifecycle-record-form', { ...base('登记维保记录 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/lifecycle/maintenance/records/new',
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 登记维保记录表单提交（更新计划下次到期日）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.maintenanceRecordNewPage(principal);
        const form = withSelectValues(vm.form as LifecycleFormVm, r.body as Record<string, unknown>, RECORD_SELECTS);
        return viewPage(reply, 'pages/lifecycle-record-form', { ...base('登记维保记录 · MEDTECH OS v2'), ...vm, form, error: message }, code);
      };
      const parsed = maintenanceRecordFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（设备、维保类型、实施日期必填）');
      try {
        const out = await svc.saveMaintenanceRecordForm(principal, parsed.data, reqCtx(r));
        return reply.redirect(`/lifecycle/maintenance/records/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.get(
    '/lifecycle/maintenance/records/:id',
    {
      config: { permission: PERMISSIONS.LIFECYCLE_READ },
      schema: { tags: ['pages'], summary: 'SSR 维保记录详情（按状态预计算作废动作）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await ssr.maintenanceRecordDetailPage(svc, principal, id);
        return viewPage(reply, 'pages/lifecycle-detail', { ...base('维保记录详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '维保记录不存在 · MEDTECH OS v2', messageOf(err, '维保记录不存在'), '/lifecycle/maintenance/records');
        throw err;
      }
    },
  );

  app.post(
    '/lifecycle/maintenance/records/:id/cancel',
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 作废维保记录（completed → cancelled）', querystring: FORM_QUERY.querystring },
    } as never,
    (req, reply) => {
      const { id } = req.params as { id: string };
      return action(req, reply, '作废记录失败 · MEDTECH OS v2', '请填写作废原因', `/lifecycle/maintenance/records/${id}`, (body) => {
        const raw = (body ?? {}) as Record<string, unknown>;
        const ev = Number(raw.expectedVersion);
        const note = typeof raw.note === 'string' ? raw.note.trim() : '';
        const key = typeof raw._idempotencyKey === 'string' ? raw._idempotencyKey : undefined;
        if (!Number.isInteger(ev) || ev < 1 || note.length === 0 || note.length > 2000) return { ok: false };
        const principal = getPrincipal(req)!;
        return {
          ok: true,
          run: () =>
            svc.cancelMaintenanceRecord(principal, id, { expectedVersion: ev, note, ...(key ? { _idempotencyKey: key } : {}) }, { ...reqCtx(req as unknown as FormRequest), ...(key ? { idempotencyKey: key } : {}) }),
        };
      }, (out) => `/lifecycle/maintenance/records/${out.item.id}`);
    },
  );

  // ---------- 维保计划详情 / 编辑 ----------
  app.get(
    '/lifecycle/maintenance/:id',
    {
      config: { permission: PERMISSIONS.LIFECYCLE_READ },
      schema: { tags: ['pages'], summary: 'SSR 维保计划详情（启停动作按权限/状态预计算）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.maintenancePlanDetailPage(principal, id);
        return viewPage(reply, 'pages/lifecycle-detail', { ...base('维保计划详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '维保计划不存在 · MEDTECH OS v2', messageOf(err, '维保计划不存在'), '/lifecycle/maintenance');
        throw err;
      }
    },
  );

  app.get(
    '/lifecycle/maintenance/:id/edit',
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 编辑维保计划表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await ssr.maintenanceEditPage(svc, principal, id);
        return viewPage(reply, 'pages/lifecycle-form', { ...base('编辑维保计划 · MEDTECH OS v2'), ...vm, error: null });
      } catch (err) {
        return notFoundView(reply, statusOf(err, 404), '无法编辑 · MEDTECH OS v2', messageOf(err, '无法编辑该维保计划'), `/lifecycle/maintenance/${id}`);
      }
    },
  );

  app.post(
    '/lifecycle/maintenance/:id/edit',
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 保存维保计划修改（expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        try {
          const vm = await ssr.maintenanceEditPage(svc, principal, id);
          const form = withSelectValues(vm.form as LifecycleFormVm, r.body as Record<string, unknown>, PLAN_SELECTS);
          return viewPage(reply, 'pages/lifecycle-form', { ...base('编辑维保计划 · MEDTECH OS v2'), ...vm, form, error: message }, code);
        } catch {
          return notFoundView(reply, code, '无法保存 · MEDTECH OS v2', message, `/lifecycle/maintenance/${id}`);
        }
      };
      const parsed = maintenancePlanFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（计划名称、设备、频次必填）');
      if (parsed.data.expectedVersion === undefined) return renderErr(400, '缺少 expectedVersion');
      try {
        const out = await svc.saveMaintenancePlanForm(principal, parsed.data, { id, expectedVersion: parsed.data.expectedVersion }, reqCtx(r));
        return reply.redirect(`/lifecycle/maintenance/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.post(
    '/lifecycle/maintenance/:id/status',
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 启用/停用维保计划（active ↔ inactive）', querystring: FORM_QUERY.querystring },
    } as never,
    (req, reply) => {
      const { id } = req.params as { id: string };
      return action(req, reply, '计划状态变更失败 · MEDTECH OS v2', '表单参数无效，请返回重试', `/lifecycle/maintenance/${id}`, (body) => {
        const raw = (body ?? {}) as Record<string, unknown>;
        const ev = Number(raw.expectedVersion);
        const st = raw.status === 'active' || raw.status === 'inactive' ? raw.status : null;
        const key = typeof raw._idempotencyKey === 'string' ? raw._idempotencyKey : undefined;
        if (!Number.isInteger(ev) || ev < 1 || st === null) return { ok: false };
        const principal = getPrincipal(req)!;
        return {
          ok: true,
          run: () =>
            svc.setMaintenancePlanStatus(principal, id, { expectedVersion: ev, status: st, ...(key ? { _idempotencyKey: key } : {}) }, { ...reqCtx(req as unknown as FormRequest), ...(key ? { idempotencyKey: key } : {}) }),
        };
      }, (out) => `/lifecycle/maintenance/${out.item.id}`);
    },
  );
}
