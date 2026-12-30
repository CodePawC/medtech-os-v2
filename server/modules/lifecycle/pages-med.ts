/**
 * lifecycle SSR 页面（强检 / 计量）：/lifecycle/mandatory* 与 /lifecycle/instruments*。
 * 视图模型在 ssr-med.ts 预计算，模板只展示；写请求由全局守卫强制 CSRF，非表单提交 415。
 */
import type { AppInstance } from '../../shared/types.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import type { AppEnv } from '../../config/env.js';
import {
  calibrationFormSchema,
  instrumentFormSchema,
  instrumentListPageQuerySchema,
  mandatoryFormSchema,
  mandatoryListPageQuerySchema,
  mandatoryRecordFormSchema,
  type InstrumentListPageQuery,
  type MandatoryListPageQuery,
} from './schema.js';
import type { LifecycleService } from './service.js';
import * as ssr from './ssr-med.js';
import type { LifecycleFormVm } from './vm-forms.js';
import { withSelectValues } from './form-defaults.js';
import { FORM_QUERY, baseVm, createPageKit, isFormPost, messageOf, reqCtx, statusOf, type FormRequest } from './pages-helpers.js';

export interface LifecycleMedPagesDeps {
  readonly lifecycleService: LifecycleService;
  readonly env?: Pick<AppEnv, 'APP_ENV'>;
}

const MANDATORY_SELECTS = ['equipmentId'] as const;
const INSTRUMENT_SELECTS = ['equipmentId', 'departmentId'] as const;

export async function registerLifecycleMedPages(app: AppInstance, deps: LifecycleMedPagesDeps): Promise<void> {
  const svc = deps.lifecycleService;
  const env = deps.env ?? app.env;
  const { viewPage, notFoundView, plain415, action } = createPageKit(env);
  const base = (title: string): Record<string, unknown> => baseVm(env, title);

  // ================= 强制检定 =================
  app.get(
    '/lifecycle/mandatory',
    { config: { permission: PERMISSIONS.LIFECYCLE_READ }, schema: { tags: ['pages'], summary: 'SSR 强检记录列表（状态筛选 + 分页）', querystring: mandatoryListPageQuerySchema } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = mandatoryListPageQuerySchema.safeParse(req.query ?? {});
      const query: MandatoryListPageQuery = parsed.success ? parsed.data : { page: 1, pageSize: 20 };
      const vm = await svc.mandatoryPage(principal, query);
      return viewPage(reply, 'pages/lifecycle-list', { ...base('强制检定 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/lifecycle/mandatory/new',
    { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: 'SSR 新建强检计划表单', querystring: FORM_QUERY.querystring } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.mandatoryNewPage(principal);
      return viewPage(reply, 'pages/lifecycle-form', { ...base('新建强检计划 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/lifecycle/mandatory/new',
    { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: 'SSR 创建强检计划表单提交', querystring: FORM_QUERY.querystring } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.mandatoryNewPage(principal);
        const form = withSelectValues(vm.form as LifecycleFormVm, r.body as Record<string, unknown>, MANDATORY_SELECTS);
        return viewPage(reply, 'pages/lifecycle-form', { ...base('新建强检计划 · MEDTECH OS v2'), ...vm, form, error: message }, code);
      };
      const parsed = mandatoryFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（设备、强检类别、检定周期必填）');
      try {
        const out = await svc.saveMandatoryForm(principal, parsed.data, {}, reqCtx(r));
        return reply.redirect(`/lifecycle/mandatory/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.get(
    '/lifecycle/mandatory/:id',
    { config: { permission: PERMISSIONS.LIFECYCLE_READ }, schema: { tags: ['pages'], summary: 'SSR 强检记录详情（登记检定/超期/停用/恢复按权限与状态预计算）', querystring: FORM_QUERY.querystring } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.mandatoryDetailPage(principal, id);
        return viewPage(reply, 'pages/lifecycle-detail', { ...base('强检记录详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '强检记录不存在 · MEDTECH OS v2', messageOf(err, '强检记录不存在'), '/lifecycle/mandatory');
        throw err;
      }
    },
  );

  app.get(
    '/lifecycle/mandatory/:id/edit',
    { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: 'SSR 编辑强检计划表单', querystring: FORM_QUERY.querystring } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await ssr.mandatoryEditPage(svc, principal, id);
        return viewPage(reply, 'pages/lifecycle-form', { ...base('编辑强检计划 · MEDTECH OS v2'), ...vm, error: null });
      } catch (err) {
        return notFoundView(reply, statusOf(err, 404), '无法编辑 · MEDTECH OS v2', messageOf(err, '无法编辑该强检记录'), `/lifecycle/mandatory/${id}`);
      }
    },
  );

  app.post(
    '/lifecycle/mandatory/:id/edit',
    { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: 'SSR 保存强检计划修改（expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        try {
          const vm = await ssr.mandatoryEditPage(svc, principal, id);
          const form = withSelectValues(vm.form as LifecycleFormVm, r.body as Record<string, unknown>, MANDATORY_SELECTS);
          return viewPage(reply, 'pages/lifecycle-form', { ...base('编辑强检计划 · MEDTECH OS v2'), ...vm, form, error: message }, code);
        } catch {
          return notFoundView(reply, code, '无法保存 · MEDTECH OS v2', message, `/lifecycle/mandatory/${id}`);
        }
      };
      const parsed = mandatoryFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（设备、强检类别、检定周期必填）');
      if (parsed.data.expectedVersion === undefined) return renderErr(400, '缺少 expectedVersion');
      try {
        const out = await svc.saveMandatoryForm(principal, parsed.data, { id, expectedVersion: parsed.data.expectedVersion }, reqCtx(r));
        return reply.redirect(`/lifecycle/mandatory/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.post(
    '/lifecycle/mandatory/:id/record',
    { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: 'SSR 登记强检结果（→ certified，按周期计算下次到期日）', querystring: FORM_QUERY.querystring } } as never,
    (req, reply) => {
      const { id } = req.params as { id: string };
      return action(req, reply, '登记检定失败 · MEDTECH OS v2', '请填写检定日期与检定结论', `/lifecycle/mandatory/${id}`, (body) => {
        const p = mandatoryRecordFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        const principal = getPrincipal(req)!;
        return {
          ok: true,
          run: () => svc.recordMandatory(principal, id, p.data, { ...reqCtx(req as unknown as FormRequest), ...(p.data._idempotencyKey ? { idempotencyKey: p.data._idempotencyKey } : {}) }),
        };
      }, (out) => `/lifecycle/mandatory/${out.item.id}`);
    },
  );

  for (const kind of ['overdue', 'suspend', 'resume'] as const) {
    app.post(
      `/lifecycle/mandatory/:id/${kind}`,
      { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: `SSR 强检动作 ${kind}（expectedVersion 乐观锁）`, querystring: FORM_QUERY.querystring } } as never,
      (req, reply) => {
        const { id } = req.params as { id: string };
        return action(req, reply, '强检状态变更失败 · MEDTECH OS v2', '表单参数无效，请返回重试', `/lifecycle/mandatory/${id}`, (body) => {
          const raw = (body ?? {}) as Record<string, unknown>;
          const ev = Number(raw.expectedVersion);
          const note = typeof raw.note === 'string' ? raw.note.slice(0, 2000) : '';
          const key = typeof raw._idempotencyKey === 'string' ? raw._idempotencyKey : undefined;
          if (!Number.isInteger(ev) || ev < 1) return { ok: false };
          const principal = getPrincipal(req)!;
          return {
            ok: true,
            run: () =>
              svc.mandatoryAction(principal, id, kind, { expectedVersion: ev, note, ...(key ? { _idempotencyKey: key } : {}) }, { ...reqCtx(req as unknown as FormRequest), ...(key ? { idempotencyKey: key } : {}) }),
          };
        }, (out) => `/lifecycle/mandatory/${out.item.id}`);
      },
    );
  }

  // ================= 计量器具 =================
  app.get(
    '/lifecycle/instruments',
    { config: { permission: PERMISSIONS.LIFECYCLE_READ }, schema: { tags: ['pages'], summary: 'SSR 计量器具列表（状态筛选 + 分页）', querystring: instrumentListPageQuerySchema } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = instrumentListPageQuerySchema.safeParse(req.query ?? {});
      const query: InstrumentListPageQuery = parsed.success ? parsed.data : { page: 1, pageSize: 20 };
      const vm = await svc.instrumentsPage(principal, query);
      return viewPage(reply, 'pages/lifecycle-list', { ...base('计量器具 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/lifecycle/instruments/new',
    { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: 'SSR 新建计量器具表单', querystring: FORM_QUERY.querystring } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.instrumentNewPage(principal);
      return viewPage(reply, 'pages/lifecycle-form', { ...base('新建计量器具 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/lifecycle/instruments/new',
    { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: 'SSR 创建计量器具表单提交', querystring: FORM_QUERY.querystring } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.instrumentNewPage(principal);
        const form = withSelectValues(vm.form as LifecycleFormVm, r.body as Record<string, unknown>, INSTRUMENT_SELECTS);
        return viewPage(reply, 'pages/lifecycle-form', { ...base('新建计量器具 · MEDTECH OS v2'), ...vm, form, error: message }, code);
      };
      const parsed = instrumentFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（器具编码、器具名称、校准周期必填）');
      try {
        const out = await svc.saveInstrumentForm(principal, parsed.data, {}, reqCtx(r));
        return reply.redirect(`/lifecycle/instruments/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.get(
    '/lifecycle/instruments/:id',
    { config: { permission: PERMISSIONS.LIFECYCLE_READ }, schema: { tags: ['pages'], summary: 'SSR 计量器具详情（校准记录表 + 状态/校准动作）', querystring: FORM_QUERY.querystring } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.instrumentDetailPage(principal, id);
        return viewPage(reply, 'pages/lifecycle-detail', { ...base('计量器具详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '计量器具不存在 · MEDTECH OS v2', messageOf(err, '计量器具不存在'), '/lifecycle/instruments');
        throw err;
      }
    },
  );

  app.get(
    '/lifecycle/instruments/:id/edit',
    { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: 'SSR 编辑计量器具表单', querystring: FORM_QUERY.querystring } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await ssr.instrumentEditPage(svc, principal, id);
        return viewPage(reply, 'pages/lifecycle-form', { ...base('编辑计量器具 · MEDTECH OS v2'), ...vm, error: null });
      } catch (err) {
        return notFoundView(reply, statusOf(err, 404), '无法编辑 · MEDTECH OS v2', messageOf(err, '无法编辑该计量器具'), `/lifecycle/instruments/${id}`);
      }
    },
  );

  app.post(
    '/lifecycle/instruments/:id/edit',
    { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: 'SSR 保存计量器具修改（expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        try {
          const vm = await ssr.instrumentEditPage(svc, principal, id);
          const form = withSelectValues(vm.form as LifecycleFormVm, r.body as Record<string, unknown>, INSTRUMENT_SELECTS);
          return viewPage(reply, 'pages/lifecycle-form', { ...base('编辑计量器具 · MEDTECH OS v2'), ...vm, form, error: message }, code);
        } catch {
          return notFoundView(reply, code, '无法保存 · MEDTECH OS v2', message, `/lifecycle/instruments/${id}`);
        }
      };
      const parsed = instrumentFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（器具编码、器具名称、校准周期必填）');
      if (parsed.data.expectedVersion === undefined) return renderErr(400, '缺少 expectedVersion');
      try {
        const out = await svc.saveInstrumentForm(principal, parsed.data, { id, expectedVersion: parsed.data.expectedVersion }, reqCtx(r));
        return reply.redirect(`/lifecycle/instruments/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.post(
    '/lifecycle/instruments/:id/status',
    { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: 'SSR 启用/停用计量器具（active ↔ retired）', querystring: FORM_QUERY.querystring } } as never,
    (req, reply) => {
      const { id } = req.params as { id: string };
      return action(req, reply, '器具状态变更失败 · MEDTECH OS v2', '表单参数无效，请返回重试', `/lifecycle/instruments/${id}`, (body) => {
        const raw = (body ?? {}) as Record<string, unknown>;
        const ev = Number(raw.expectedVersion);
        const st = raw.status === 'active' || raw.status === 'retired' ? raw.status : null;
        const key = typeof raw._idempotencyKey === 'string' ? raw._idempotencyKey : undefined;
        if (!Number.isInteger(ev) || ev < 1 || st === null) return { ok: false };
        const principal = getPrincipal(req)!;
        return {
          ok: true,
          run: () =>
            svc.setInstrumentStatus(principal, id, { expectedVersion: ev, status: st, ...(key ? { _idempotencyKey: key } : {}) }, { ...reqCtx(req as unknown as FormRequest), ...(key ? { idempotencyKey: key } : {}) }),
        };
      }, (out) => `/lifecycle/instruments/${out.item.id}`);
    },
  );

  app.post(
    '/lifecycle/instruments/:id/calibrations',
    { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: 'SSR 登记校准记录（同步更新器具上次校准日/下次到期日）', querystring: FORM_QUERY.querystring } } as never,
    (req, reply) => {
      const { id } = req.params as { id: string };
      return action(req, reply, '登记校准失败 · MEDTECH OS v2', '请填写校准日期与校准结论', `/lifecycle/instruments/${id}`, (body) => {
        const p = calibrationFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        const principal = getPrincipal(req)!;
        return {
          ok: true,
          run: () => ssr.saveCalibrationForm(svc, principal, id, p.data, { ...reqCtx(req as unknown as FormRequest), ...(p.data._idempotencyKey ? { idempotencyKey: p.data._idempotencyKey } : {}) }),
        };
      }, (out) => `/lifecycle/instruments/${id}?calibration=${out.item.id}`);
    },
  );
}
