/**
 * finance SSR 页面服务（预算部分，从 page-service.ts 拆出）：预算列表/新建/编辑/详情（执行率/余额/超支预警/状态动作/执行登记）。
 * 继承 FinancePageCore 的依赖与公共助手；资产/折旧见 page-service-assets.ts，合同/发票见 page-service.ts。
 */
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { newSsrKey, type RequestCtx } from './service.js';
import { buildFinancePagination, buildFinanceTabs } from './page-model.js';
import { toBudgetRowVm } from './page-model-lists.js';
import { buildBudgetDetailVm } from './page-model-detail.js';
import { buildBudgetExecutionForm, buildBudgetFilterSelects, buildBudgetForm } from './page-model-forms.js';
import { shanghaiToday } from './view-model.js';
import { FinancePageCore, badRequest, readonlyError } from './page-service-core.js';
import type { BudgetForm } from './schema-forms.js';
import type { BudgetListPageQuery, CreateBudgetBody, UpdateBudgetBody } from './schema.js';

export class FinanceBudgetPages extends FinancePageCore {
  async budgetListPage(principal: RequestPrincipal, query: BudgetListPageQuery): Promise<Record<string, unknown>> {
    const list = await this.svc.listBudgets(principal, {
      q: query.q,
      year: query.year,
      category: query.category,
      status: query.status,
      page: query.page,
      pageSize: query.pageSize,
    });
    const canWrite = this.canWriteFinance(principal);
    const filter = { q: query.q, year: query.year === undefined ? undefined : String(query.year), category: query.category, status: query.status };
    const years = [2024, 2025, 2026, 2027, 2028].map(String);
    return {
      tabs: buildFinanceTabs('budgets'),
      rows: list.items.map((v) => toBudgetRowVm(v, canWrite)),
      total: list.total,
      filters: { q: query.q ?? '', year: filter.year ?? '', category: query.category ?? '', status: query.status ?? '' },
      selects: buildBudgetFilterSelects(filter, years),
      pagination: buildFinancePagination({ basePath: '/finance/budgets', params: { q: query.q, year: filter.year, category: query.category, status: query.status }, page: query.page, pageSize: query.pageSize, total: list.total }),
      canWrite,
      principalName: principal.displayName,
    };
  }

  async newBudgetPage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    return {
      tabs: buildFinanceTabs('budgets'),
      form: buildBudgetForm('create', null, newSsrKey(), await this.projectOptions(), Number(shanghaiToday().slice(0, 4))),
      canWrite: this.canWriteFinance(principal),
      principalName: principal.displayName,
    };
  }

  async editBudgetPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const budget = await this.svc.getBudget(principal, id);
    if (budget.status === 'closed') throw readonlyError('已关闭预算为只读，不可编辑');
    return {
      tabs: buildFinanceTabs('budgets'),
      form: buildBudgetForm('edit', budget, newSsrKey(), await this.projectOptions()),
      canWrite: this.canWriteFinance(principal),
      principalName: principal.displayName,
    };
  }

  async budgetDetailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const budget = await this.svc.getBudget(principal, id);
    const canWrite = this.canWriteFinance(principal);
    const statusKeys: Record<string, string> = {};
    for (const action of ['approve', 'start_execution', 'close']) {
      statusKeys[action] = `ssr-${id}-${principal.userId}-budget-${action}-v${budget.version}`;
    }
    const vm = buildBudgetDetailVm(budget, canWrite, { statusKeys }, buildBudgetExecutionForm(id, newSsrKey()));
    return { ...vm, tabs: buildFinanceTabs('budgets'), principalName: principal.displayName };
  }

  async saveBudgetForm(
    principal: RequestPrincipal,
    form: BudgetForm,
    opts: { id?: string; expectedVersion?: number },
    ctx: RequestCtx = {},
  ): Promise<{ item: { id: string }; replayed: boolean }> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    const common = {
      code: form.code,
      name: form.name,
      year: form.year,
      department: form.department,
      projectId: form.projectId,
      category: form.category,
      amount: form.amount,
      remark: form.remark,
    };
    if (opts.id !== undefined) {
      if (opts.expectedVersion === undefined) throw badRequest('缺少 expectedVersion');
      const body: UpdateBudgetBody = { expectedVersion: opts.expectedVersion, ...common };
      return this.svc.updateBudget(principal, opts.id, body, c);
    }
    const body: CreateBudgetBody = { ...common, status: form.status };
    return this.svc.createBudget(principal, body, c);
  }
}
