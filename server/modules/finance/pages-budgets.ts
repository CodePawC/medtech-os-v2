/**
 * finance SSR 页面：预算管理（/finance/budgets 列表/新建/编辑/详情/状态动作/执行登记）。
 * 薄入口：视图模型在 page-service/page-model 预计算，模板只做展示循环。
 */
import type { AppInstance } from '../../shared/types.js';
import { z } from 'zod';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import { budgetExecutionFormSchema, budgetFormSchema, budgetStatusFormSchema } from './schema-forms.js';
import { budgetListPageQuerySchema, emptyQuerySchema, type BudgetListPageQuery } from './schema.js';
import { dropEmptyStrings } from './schema-common.js';
import type { FinanceFormVm } from './page-model-forms.js';
import {
  baseVm,
  isFormPost,
  makeFinancePageKit,
  messageOf,
  refillForm,
  reqCtx,
  statusOf,
  type FormRequest,
} from './pages-helpers.js';
import type { FinancePagesDeps } from './pages-contracts.js';

const FORM_QUERY = { querystring: emptyQuerySchema } as const;
/** 页面查询的宽松校验：空串/非法值回退默认，不因筛选参数 400（页面自行 safeParse）。 */
const LOOSE_QUERY = { querystring: z.unknown() } as const;
const DEFAULT_QUERY: BudgetListPageQuery = { page: 1, pageSize: 20 };

export async function registerBudgetPages(app: AppInstance, deps: FinancePagesDeps): Promise<void> {
  const svc = deps.pagesService;
  const env = deps.env ?? app.env;
  const { viewPage, notFoundView, plain415 } = makeFinancePageKit(env);

  app.get(
    '/finance/budgets',
    {
      config: { permission: PERMISSIONS.FINANCE_READ },
      schema: { tags: ['pages'], summary: 'SSR 预算列表（年度/科目/状态筛选 + 分页 + 执行率/超支预警）', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = budgetListPageQuerySchema.safeParse(dropEmptyStrings(req.query ?? {}));
      const query = parsed.success ? parsed.data : DEFAULT_QUERY;
      const vm = await svc.budgetListPage(principal, query);
      return viewPage(reply, 'pages/finance-budgets-list', { ...baseVm(env, '预算管理 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/finance/budgets/new',
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建预算表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.newBudgetPage(principal);
      return viewPage(reply, 'pages/finance-budget-form', { ...baseVm(env, '新建预算 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/finance/budgets',
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建预算表单提交', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.newBudgetPage(principal);
        return viewPage(reply, 'pages/finance-budget-form', { ...baseVm(env, '新建预算 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as FinanceFormVm, r.body), error: message }, code);
      };
      const parsed = budgetFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（编号 2–32 位；名称 1–200 字；年度 2000–2100；金额最多 2 位小数）');
      try {
        const out = await svc.saveBudgetForm(principal, parsed.data, {}, reqCtx(r));
        return reply.redirect(`/finance/budgets/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.get(
    '/finance/budgets/:id',
    {
      config: { permission: PERMISSIONS.FINANCE_READ },
      schema: { tags: ['pages'], summary: 'SSR 预算详情（执行率/余额/超支预警/状态动作/执行登记）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.budgetDetailPage(principal, id);
        return viewPage(reply, 'pages/finance-budget-detail', { ...baseVm(env, '预算详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '预算不存在 · MEDTECH OS v2', messageOf(err, '预算不存在'), '/finance/budgets');
        throw err;
      }
    },
  );

  app.get(
    '/finance/budgets/:id/edit',
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 编辑预算表单（已关闭 422 只读）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.editBudgetPage(principal, id);
        return viewPage(reply, 'pages/finance-budget-form', { ...baseVm(env, '编辑预算 · MEDTECH OS v2'), ...vm, error: null });
      } catch (err) {
        return notFoundView(reply, statusOf(err, 404), '无法编辑 · MEDTECH OS v2', messageOf(err, '无法编辑该预算'), `/finance/budgets/${id}`);
      }
    },
  );

  app.post(
    '/finance/budgets/:id',
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 保存预算修改（expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        try {
          const vm = await svc.editBudgetPage(principal, id);
          return viewPage(reply, 'pages/finance-budget-form', { ...baseVm(env, '编辑预算 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as FinanceFormVm, r.body), error: message }, code);
        } catch {
          return notFoundView(reply, code, '无法保存 · MEDTECH OS v2', message, `/finance/budgets/${id}`);
        }
      };
      const parsed = budgetFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（编号 2–32 位；名称 1–200 字；年度 2000–2100；金额最多 2 位小数）');
      const form = parsed.data;
      try {
        if (form.expectedVersion === undefined) return renderErr(400, '缺少 expectedVersion，请刷新页面后重试');
        const out = await svc.saveBudgetForm(principal, form, { id, expectedVersion: form.expectedVersion }, reqCtx(r));
        return reply.redirect(`/finance/budgets/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.post(
    '/finance/budgets/:id/status',
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 预算状态动作（approve/start_execution/close）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return plain415(reply);
      const parsed = budgetStatusFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return notFoundView(reply, 400, '状态变更失败 · MEDTECH OS v2', '表单参数无效，请返回重试', `/finance/budgets/${id}`);
      try {
        await svc.budgetAction(principal, id, {
          action: parsed.data.action,
          expectedVersion: parsed.data.expectedVersion,
          comment: parsed.data.comment,
        }, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey });
        return reply.redirect(`/finance/budgets/${id}`);
      } catch (err) {
        return notFoundView(reply, statusOf(err, 422), '状态变更失败 · MEDTECH OS v2', messageOf(err, '状态变更失败'), `/finance/budgets/${id}`);
      }
    },
  );

  app.post(
    '/finance/budgets/:id/executions',
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 登记预算执行（金额大于 0；超过预算触发超支预警）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return plain415(reply);
      const parsed = budgetExecutionFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return notFoundView(reply, 400, '登记执行失败 · MEDTECH OS v2', '请检查执行金额（大于 0，最多 2 位小数）与版本', `/finance/budgets/${id}`);
      try {
        await svc.recordBudgetExecution(principal, id, {
          amount: parsed.data.amount,
          expectedVersion: parsed.data.expectedVersion,
          note: parsed.data.note,
          _idempotencyKey: parsed.data._idempotencyKey,
        }, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey });
        return reply.redirect(`/finance/budgets/${id}`);
      } catch (err) {
        return notFoundView(reply, statusOf(err, 422), '登记执行失败 · MEDTECH OS v2', messageOf(err, '登记执行失败'), `/finance/budgets/${id}`);
      }
    },
  );
}
