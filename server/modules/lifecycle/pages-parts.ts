/**
 * lifecycle SSR 页面（备件库存）：/lifecycle/spare-parts*（列表/新建/编辑/详情/状态/出入库流水）。
 * 视图模型在 ssr-parts.ts 预计算；写请求由全局守卫强制 CSRF，非表单提交 415。
 */
import type { AppInstance } from '../../shared/types.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import type { AppEnv } from '../../config/env.js';
import {
  movementFormSchema,
  sparePartFormSchema,
  sparePartListPageQuerySchema,
  type SparePartListPageQuery,
} from './schema.js';
import type { LifecycleService } from './service.js';
import * as ssr from './ssr-parts.js';
import type { LifecycleFormVm } from './vm-forms.js';
import { withSelectValues } from './form-defaults.js';
import { FORM_QUERY, baseVm, createPageKit, isFormPost, messageOf, reqCtx, statusOf, type FormRequest } from './pages-helpers.js';

export interface LifecyclePartPagesDeps {
  readonly lifecycleService: LifecycleService;
  readonly env?: Pick<AppEnv, 'APP_ENV'>;
}

export async function registerLifecyclePartPages(app: AppInstance, deps: LifecyclePartPagesDeps): Promise<void> {
  const svc = deps.lifecycleService;
  const env = deps.env ?? app.env;
  const { viewPage, notFoundView, plain415, action } = createPageKit(env);
  const base = (title: string): Record<string, unknown> => baseVm(env, title);

  app.get(
    '/lifecycle/spare-parts',
    { config: { permission: PERMISSIONS.LIFECYCLE_READ }, schema: { tags: ['pages'], summary: 'SSR 备件库存列表（状态/低库存筛选 + 分页）', querystring: sparePartListPageQuerySchema } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = sparePartListPageQuerySchema.safeParse(req.query ?? {});
      const query: SparePartListPageQuery = parsed.success ? parsed.data : { page: 1, pageSize: 20 };
      const vm = await svc.sparePartsPage(principal, query);
      return viewPage(reply, 'pages/lifecycle-list', { ...base('备件库存 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/lifecycle/spare-parts/new',
    { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: 'SSR 新建备件表单', querystring: FORM_QUERY.querystring } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.sparePartNewPage(principal);
      return viewPage(reply, 'pages/lifecycle-form', { ...base('新建备件 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/lifecycle/spare-parts/new',
    { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: 'SSR 创建备件表单提交', querystring: FORM_QUERY.querystring } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.sparePartNewPage(principal);
        const form = withSelectValues(vm.form as LifecycleFormVm, r.body as Record<string, unknown>, []);
        return viewPage(reply, 'pages/lifecycle-form', { ...base('新建备件 · MEDTECH OS v2'), ...vm, form, error: message }, code);
      };
      const parsed = sparePartFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（备件编码、备件名称必填；安全库存为非负整数，单价非负最多两位小数）');
      try {
        const out = await svc.saveSparePartForm(principal, parsed.data, {}, reqCtx(r));
        return reply.redirect(`/lifecycle/spare-parts/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.get(
    '/lifecycle/spare-parts/:id',
    { config: { permission: PERMISSIONS.LIFECYCLE_READ }, schema: { tags: ['pages'], summary: 'SSR 备件详情（库存/安全库存 + 出入库流水 + 流水/状态动作）', querystring: FORM_QUERY.querystring } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.sparePartDetailPage(principal, id);
        return viewPage(reply, 'pages/lifecycle-detail', { ...base('备件详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '备件不存在 · MEDTECH OS v2', messageOf(err, '备件不存在'), '/lifecycle/spare-parts');
        throw err;
      }
    },
  );

  app.get(
    '/lifecycle/spare-parts/:id/edit',
    { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: 'SSR 编辑备件表单', querystring: FORM_QUERY.querystring } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await ssr.sparePartEditPage(svc, principal, id);
        return viewPage(reply, 'pages/lifecycle-form', { ...base('编辑备件 · MEDTECH OS v2'), ...vm, error: null });
      } catch (err) {
        return notFoundView(reply, statusOf(err, 404), '无法编辑 · MEDTECH OS v2', messageOf(err, '无法编辑该备件'), `/lifecycle/spare-parts/${id}`);
      }
    },
  );

  app.post(
    '/lifecycle/spare-parts/:id/edit',
    { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: 'SSR 保存备件修改（expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        try {
          const vm = await ssr.sparePartEditPage(svc, principal, id);
          const form = withSelectValues(vm.form as LifecycleFormVm, r.body as Record<string, unknown>, []);
          return viewPage(reply, 'pages/lifecycle-form', { ...base('编辑备件 · MEDTECH OS v2'), ...vm, form, error: message }, code);
        } catch {
          return notFoundView(reply, code, '无法保存 · MEDTECH OS v2', message, `/lifecycle/spare-parts/${id}`);
        }
      };
      const parsed = sparePartFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（备件编码、备件名称必填；安全库存为非负整数，单价非负最多两位小数）');
      if (parsed.data.expectedVersion === undefined) return renderErr(400, '缺少 expectedVersion');
      try {
        const out = await svc.saveSparePartForm(principal, parsed.data, { id, expectedVersion: parsed.data.expectedVersion }, reqCtx(r));
        return reply.redirect(`/lifecycle/spare-parts/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.post(
    '/lifecycle/spare-parts/:id/status',
    { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: 'SSR 启用/停用备件（active ↔ inactive）', querystring: FORM_QUERY.querystring } } as never,
    (req, reply) => {
      const { id } = req.params as { id: string };
      return action(req, reply, '备件状态变更失败 · MEDTECH OS v2', '表单参数无效，请返回重试', `/lifecycle/spare-parts/${id}`, (body) => {
        const raw = (body ?? {}) as Record<string, unknown>;
        const ev = Number(raw.expectedVersion);
        const st = raw.status === 'active' || raw.status === 'inactive' ? raw.status : null;
        const key = typeof raw._idempotencyKey === 'string' ? raw._idempotencyKey : undefined;
        if (!Number.isInteger(ev) || ev < 1 || st === null) return { ok: false };
        const principal = getPrincipal(req)!;
        return {
          ok: true,
          run: () =>
            svc.setSparePartStatus(principal, id, { expectedVersion: ev, status: st, ...(key ? { _idempotencyKey: key } : {}) }, { ...reqCtx(req as unknown as FormRequest), ...(key ? { idempotencyKey: key } : {}) }),
        };
      }, (out) => `/lifecycle/spare-parts/${out.item.id}`);
    },
  );

  app.post(
    '/lifecycle/spare-parts/:id/movements',
    { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: 'SSR 备件出入库/盘点调整（锁库存行；库存不足返回 422）', querystring: FORM_QUERY.querystring } } as never,
    (req, reply) => {
      const { id } = req.params as { id: string };
      return action(req, reply, '提交流水失败 · MEDTECH OS v2', '请填写类型与数量（正整数）', `/lifecycle/spare-parts/${id}`, (body) => {
        const p = movementFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        const principal = getPrincipal(req)!;
        return {
          ok: true,
          run: () => ssr.saveMovementForm(svc, principal, id, p.data, { ...reqCtx(req as unknown as FormRequest), ...(p.data._idempotencyKey ? { idempotencyKey: p.data._idempotencyKey } : {}) }),
        };
      }, (out) => `/lifecycle/spare-parts/${id}?movement=${out.item.id}`);
    },
  );
}
