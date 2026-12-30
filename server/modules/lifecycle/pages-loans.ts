/**
 * lifecycle SSR 页面（借用/应急调配）：/lifecycle/loans*（列表/新建/详情/批准/取消/借出/归还/延期）。
 * 视图模型在 ssr-loans.ts 预计算；写请求由全局守卫强制 CSRF，非表单提交 415。
 */
import type { AppInstance } from '../../shared/types.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import type { AppEnv } from '../../config/env.js';
import {
  loanCancelFormSchema,
  loanExtendFormSchema,
  loanFormSchema,
  loanListPageQuerySchema,
  loanLoanFormSchema,
  loanReturnFormSchema,
  type LoanListPageQuery,
} from './schema.js';
import type { LifecycleService } from './service.js';
import type { LifecycleFormVm } from './vm-forms.js';
import { withSelectValues } from './form-defaults.js';
import { FORM_QUERY, baseVm, createPageKit, isFormPost, messageOf, reqCtx, statusOf, type FormRequest } from './pages-helpers.js';

export interface LifecycleLoanPagesDeps {
  readonly lifecycleService: LifecycleService;
  readonly env?: Pick<AppEnv, 'APP_ENV'>;
}

const LOAN_SELECTS = ['equipmentId', 'fromDepartmentId', 'toDepartmentId'] as const;

export async function registerLifecycleLoanPages(app: AppInstance, deps: LifecycleLoanPagesDeps): Promise<void> {
  const svc = deps.lifecycleService;
  const env = deps.env ?? app.env;
  const { viewPage, notFoundView, plain415, action } = createPageKit(env);
  const base = (title: string): Record<string, unknown> => baseVm(env, title);

  app.get(
    '/lifecycle/loans',
    { config: { permission: PERMISSIONS.LIFECYCLE_READ }, schema: { tags: ['pages'], summary: 'SSR 借用/应急调配列表（状态筛选 + 分页）', querystring: loanListPageQuerySchema } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = loanListPageQuerySchema.safeParse(req.query ?? {});
      const query: LoanListPageQuery = parsed.success ? parsed.data : { page: 1, pageSize: 20 };
      const vm = await svc.loansPage(principal, query);
      return viewPage(reply, 'pages/lifecycle-list', { ...base('应急调配 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/lifecycle/loans/new',
    { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: 'SSR 新建借用/应急调配单表单', querystring: FORM_QUERY.querystring } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.loanNewPage(principal);
      return viewPage(reply, 'pages/lifecycle-form', { ...base('新建借用/调配单 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/lifecycle/loans/new',
    { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: 'SSR 创建借用/应急调配单表单提交', querystring: FORM_QUERY.querystring } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.loanNewPage(principal);
        const form = withSelectValues(vm.form as LifecycleFormVm, r.body as Record<string, unknown>, LOAN_SELECTS);
        return viewPage(reply, 'pages/lifecycle-form', { ...base('新建借用/调配单 · MEDTECH OS v2'), ...vm, form, error: message }, code);
      };
      const parsed = loanFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（设备、借用人、借用原因、到期日必填）');
      try {
        const out = await svc.saveLoanForm(principal, parsed.data, reqCtx(r));
        return reply.redirect(`/lifecycle/loans/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.get(
    '/lifecycle/loans/:id',
    { config: { permission: PERMISSIONS.LIFECYCLE_READ }, schema: { tags: ['pages'], summary: 'SSR 借用/调配单详情（批准/取消/借出/归还/延期动作 + 流转日志）', querystring: FORM_QUERY.querystring } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.loanDetailPage(principal, id);
        return viewPage(reply, 'pages/lifecycle-detail', { ...base('借用/调配单详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '借用/调配单不存在 · MEDTECH OS v2', messageOf(err, '借用/调配单不存在'), '/lifecycle/loans');
        throw err;
      }
    },
  );

  for (const kind of ['approve', 'cancel'] as const) {
    app.post(
      `/lifecycle/loans/:id/${kind}`,
      { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: `SSR 借用单${kind === 'approve' ? '批准' : '取消'}（expectedVersion 乐观锁）`, querystring: FORM_QUERY.querystring } } as never,
      (req, reply) => {
        const { id } = req.params as { id: string };
        return action(req, reply, '借用单操作失败 · MEDTECH OS v2', '表单参数无效，请返回重试', `/lifecycle/loans/${id}`, (body) => {
          const p = loanCancelFormSchema.safeParse(body);
          if (!p.success) return { ok: false };
          const principal = getPrincipal(req)!;
          return {
            ok: true,
            run: () => svc.loanAction(principal, id, kind, { expectedVersion: p.data.expectedVersion, note: p.data.note, ...(p.data._idempotencyKey ? { _idempotencyKey: p.data._idempotencyKey } : {}) }, { ...reqCtx(req as unknown as FormRequest), ...(p.data._idempotencyKey ? { idempotencyKey: p.data._idempotencyKey } : {}) }),
          };
        }, (out) => `/lifecycle/loans/${out.item.id}`);
      },
    );
  }

  app.post(
    '/lifecycle/loans/:id/loan',
    { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: 'SSR 确认借出（approved → loaned）', querystring: FORM_QUERY.querystring } } as never,
    (req, reply) => {
      const { id } = req.params as { id: string };
      return action(req, reply, '确认借出失败 · MEDTECH OS v2', '请填写借出日期', `/lifecycle/loans/${id}`, (body) => {
        const p = loanLoanFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        const principal = getPrincipal(req)!;
        return { ok: true, run: () => svc.loanOut(principal, id, p.data, { ...reqCtx(req as unknown as FormRequest), ...(p.data._idempotencyKey ? { idempotencyKey: p.data._idempotencyKey } : {}) }) };
      }, (out) => `/lifecycle/loans/${out.item.id}`);
    },
  );

  app.post(
    '/lifecycle/loans/:id/return',
    { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: 'SSR 归还入库（loaned/overdue → returned）', querystring: FORM_QUERY.querystring } } as never,
    (req, reply) => {
      const { id } = req.params as { id: string };
      return action(req, reply, '归还失败 · MEDTECH OS v2', '请填写归还日期', `/lifecycle/loans/${id}`, (body) => {
        const p = loanReturnFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        const principal = getPrincipal(req)!;
        return { ok: true, run: () => svc.returnLoan(principal, id, p.data, { ...reqCtx(req as unknown as FormRequest), ...(p.data._idempotencyKey ? { idempotencyKey: p.data._idempotencyKey } : {}) }) };
      }, (out) => `/lifecycle/loans/${out.item.id}`);
    },
  );

  app.post(
    '/lifecycle/loans/:id/extend',
    { config: { permission: PERMISSIONS.LIFECYCLE_WRITE }, schema: { tags: ['pages'], summary: 'SSR 借用延期（→ overdue；新到期日不得早于当前到期日）', querystring: FORM_QUERY.querystring } } as never,
    (req, reply) => {
      const { id } = req.params as { id: string };
      return action(req, reply, '延期失败 · MEDTECH OS v2', '请填写新到期日', `/lifecycle/loans/${id}`, (body) => {
        const p = loanExtendFormSchema.safeParse(body);
        if (!p.success) return { ok: false };
        const principal = getPrincipal(req)!;
        return { ok: true, run: () => svc.extendLoan(principal, id, p.data, { ...reqCtx(req as unknown as FormRequest), ...(p.data._idempotencyKey ? { idempotencyKey: p.data._idempotencyKey } : {}) }) };
      }, (out) => `/lifecycle/loans/${out.item.id}`);
    },
  );
}
