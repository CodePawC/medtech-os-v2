/**
 * finance SSR 页面服务（合同 / 发票 / 财务概览）：预计算页面视图模型，并代理写操作到 FinanceService。
 * 固定资产/预算/折旧与写代理见 page-service-assets.ts / page-service-budget.ts；模板只做展示循环。
 */
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { newSsrKey, type RequestCtx } from './service.js';
import { buildFinancePagination, buildFinanceTabs, type PaginationVm, type SelectOptionVm } from './page-model.js';
import {
  toContractRowVm,
  toInvoiceRowVm,
  toBudgetRowVm,
  type AssetRowVm,
  type BudgetRowVm,
  type ContractRowVm,
  type DepreciationRowVm,
  type InvoiceRowVm,
} from './page-model-lists.js';
import {
  buildContractChangeForm,
  buildContractFilterSelects,
  buildContractForm,
  buildInvoiceFilterSelects,
  buildInvoiceForm,
  type FinanceFormVm,
} from './page-model-forms.js';
import { buildContractDetailVm, buildInvoiceDetailVm } from './page-model-detail.js';
import { shanghaiToday } from './view-model.js';
import { FinanceAssetPages } from './page-service-assets.js';
import { badRequest, readonlyError } from './page-service-core.js';
import type { ContractChangeForm, ContractForm, InvoiceForm } from './schema-forms.js';
import type {
  BudgetExecutionBody,
  BudgetStatusBody,
  ContractListPageQuery,
  ContractStatusBody,
  CreateContractBody,
  CreateInvoiceBody,
  InvoiceListPageQuery,
  InvoiceStatusBody,
  UpdateContractBody,
  UpdateInvoiceBody,
} from './schema.js';

export class FinancePageService extends FinanceAssetPages {
  // ---------- 财务概览 ----------

  async homePage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    const [contracts, invoices, budgets, assets] = await Promise.all([
      this.svc.listContracts(principal, { page: 1, pageSize: 100 }),
      this.svc.listInvoices(principal, { page: 1, pageSize: 100 }),
      this.svc.listBudgets(principal, { page: 1, pageSize: 100 }),
      this.svc.listAssets(principal, { page: 1, pageSize: 1 }),
    ]);
    const expiring = contracts.items.filter((c) => c.expiryLevel === 'warn' || c.expiryLevel === 'danger');
    const pendingInvoices = invoices.items.filter((i) => i.status === 'pending_verification' || i.status === 'verified_pending_payment' || i.status === 'writing_off');
    const overspendBudgets = budgets.items.filter((b) => b.overspend);
    return {
      tabs: buildFinanceTabs('home'),
      principalName: principal.displayName,
      canWrite: this.canWriteFinance(principal),
      stats: [
        { key: 'contracts', label: '合同台账', value: `${contracts.total} 份`, href: '/finance/contracts' },
        { key: 'invoices', label: '发票登记', value: `${invoices.total} 张`, href: '/finance/invoices' },
        { key: 'budgets', label: '预算编制', value: `${budgets.total} 项`, href: '/finance/budgets' },
        { key: 'assets', label: '固定资产', value: `${assets.total} 张`, href: '/finance/fixed-assets' },
      ],
      expiring: expiring.slice(0, 10).map((c) => toContractRowVm(c, false)),
      pendingInvoices: pendingInvoices.slice(0, 10).map((inv) => toInvoiceRowVm(inv, false)),
      overspendBudgets: overspendBudgets.slice(0, 10).map((b) => toBudgetRowVm(b, false)),
      contractTotal: contracts.total,
      invoiceTotal: invoices.total,
      budgetTotal: budgets.total,
      assetTotal: assets.total,
      expiringCount: expiring.length,
      pendingInvoiceCount: pendingInvoices.length,
      overspendCount: overspendBudgets.length,
    };
  }

  // ---------- 合同 ----------

  async contractListPage(principal: RequestPrincipal, query: ContractListPageQuery): Promise<Record<string, unknown>> {
    const list = await this.svc.listContracts(principal, {
      q: query.q,
      contractType: query.contractType,
      status: query.status,
      page: query.page,
      pageSize: query.pageSize,
    });
    const canWrite = this.canWriteFinance(principal);
    const filter = { q: query.q, contractType: query.contractType, status: query.status };
    return {
      tabs: buildFinanceTabs('contracts'),
      rows: list.items.map((v) => toContractRowVm(v, canWrite)),
      total: list.total,
      filters: { q: query.q ?? '', contractType: query.contractType ?? '', status: query.status ?? '' },
      selects: buildContractFilterSelects(filter),
      pagination: buildFinancePagination({ basePath: '/finance/contracts', params: { q: query.q, contractType: query.contractType, status: query.status }, page: query.page, pageSize: query.pageSize, total: list.total }),
      canWrite,
      principalName: principal.displayName,
    };
  }

  async newContractPage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    return {
      tabs: buildFinanceTabs('contracts'),
      form: buildContractForm('create', null, newSsrKey(), await this.projectOptions()),
      canWrite: this.canWriteFinance(principal),
      principalName: principal.displayName,
    };
  }

  async editContractPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const contract = await this.svc.getContract(principal, id);
    if (contract.status === 'archived') throw readonlyError('已归档合同为只读，不可编辑');
    return {
      tabs: buildFinanceTabs('contracts'),
      form: buildContractForm('edit', contract, newSsrKey(), await this.projectOptions()),
      canWrite: this.canWriteFinance(principal),
      principalName: principal.displayName,
    };
  }

  async contractDetailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const detail = await this.svc.getContractDetail(principal, id);
    const canWrite = this.canWriteFinance(principal);
    const statusKeys: Record<string, string> = {};
    for (const action of ['mark_partially_invoiced', 'mark_fully_invoiced', 'mark_expiring', 'archive', 'reopen']) {
      statusKeys[action] = `ssr-${id}-${principal.userId}-contract-${action}-v${detail.item.version}`;
    }
    const today = shanghaiToday();
    const changeForm = buildContractChangeForm(id, newSsrKey(), today);
    const vm = buildContractDetailVm(detail.item, detail.changes, detail.invoices, canWrite, {
      statusKeys,
      changeCreateKey: newSsrKey(),
      today,
    }, changeForm);
    return { ...vm, tabs: buildFinanceTabs('contracts'), principalName: principal.displayName };
  }

  async saveContractForm(
    principal: RequestPrincipal,
    form: ContractForm,
    opts: { id?: string; expectedVersion?: number },
    ctx: RequestCtx = {},
  ): Promise<{ item: { id: string }; replayed: boolean }> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    const common = {
      code: form.code,
      name: form.name,
      contractType: form.contractType,
      counterparty: form.counterparty,
      amount: form.amount,
      startDate: form.startDate,
      endDate: form.endDate,
      projectId: form.projectId,
      description: form.description,
    };
    if (opts.id !== undefined) {
      if (opts.expectedVersion === undefined) throw badRequest('缺少 expectedVersion');
      const body: UpdateContractBody = { expectedVersion: opts.expectedVersion, ...common };
      return this.svc.updateContract(principal, opts.id, body, c);
    }
    const body: CreateContractBody = { ...common, status: form.status };
    return this.svc.createContract(principal, body, c);
  }

  // ---------- 发票 ----------

  async invoiceListPage(principal: RequestPrincipal, query: InvoiceListPageQuery): Promise<Record<string, unknown>> {
    const list = await this.svc.listInvoices(principal, {
      q: query.q,
      direction: query.direction,
      status: query.status,
      contractId: query.contractId,
      page: query.page,
      pageSize: query.pageSize,
    });
    const canWrite = this.canWriteFinance(principal);
    const filter = { q: query.q, direction: query.direction, status: query.status, contractId: query.contractId };
    return {
      tabs: buildFinanceTabs('invoices'),
      rows: list.items.map((v) => toInvoiceRowVm(v, canWrite)),
      total: list.total,
      filters: { q: query.q ?? '', direction: query.direction ?? '', status: query.status ?? '', contractId: query.contractId ?? '' },
      selects: buildInvoiceFilterSelects(filter, await this.contractOptions()),
      pagination: buildFinancePagination({ basePath: '/finance/invoices', params: { q: query.q, direction: query.direction, status: query.status, contractId: query.contractId }, page: query.page, pageSize: query.pageSize, total: list.total }),
      canWrite,
      principalName: principal.displayName,
    };
  }

  async newInvoicePage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    return {
      tabs: buildFinanceTabs('invoices'),
      form: buildInvoiceForm('create', null, newSsrKey(), await this.contractOptions()),
      canWrite: this.canWriteFinance(principal),
      principalName: principal.displayName,
    };
  }

  async editInvoicePage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const invoice = await this.svc.getInvoice(principal, id);
    if (invoice.status !== 'pending_verification') throw readonlyError('仅待核验状态的发票可编辑');
    return {
      tabs: buildFinanceTabs('invoices'),
      form: buildInvoiceForm('edit', invoice, newSsrKey(), await this.contractOptions()),
      canWrite: this.canWriteFinance(principal),
      principalName: principal.displayName,
    };
  }

  async invoiceDetailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const invoice = await this.svc.getInvoice(principal, id);
    const canWrite = this.canWriteFinance(principal);
    const statusKeys: Record<string, string> = {};
    for (const action of ['verify', 'reject', 'write_off', 'pay', 'reopen']) {
      statusKeys[action] = `ssr-${id}-${principal.userId}-invoice-${action}-v${invoice.version}`;
    }
    const vm = buildInvoiceDetailVm(invoice, canWrite, statusKeys);
    return { ...vm, tabs: buildFinanceTabs('invoices'), principalName: principal.displayName };
  }

  async saveInvoiceForm(
    principal: RequestPrincipal,
    form: InvoiceForm,
    opts: { id?: string; expectedVersion?: number },
    ctx: RequestCtx = {},
  ): Promise<{ item: { id: string }; replayed: boolean }> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    const common = {
      direction: form.direction,
      invoiceNo: form.invoiceNo,
      title: form.title,
      contractId: form.contractId,
      amountExclTax: form.amountExclTax,
      taxRate: form.taxRate,
      taxAmount: form.taxAmount,
      totalAmount: form.totalAmount,
      issueDate: form.issueDate,
      remark: form.remark,
    };
    if (opts.id !== undefined) {
      if (opts.expectedVersion === undefined) throw badRequest('缺少 expectedVersion');
      const body: UpdateInvoiceBody = { expectedVersion: opts.expectedVersion, ...common };
      return this.svc.updateInvoice(principal, opts.id, body, c);
    }
    const body: CreateInvoiceBody = common;
    return this.svc.createInvoice(principal, body, c);
  }

  // ---------- 写操作代理 ----------

  contractAction(principal: RequestPrincipal, id: string, body: ContractStatusBody, ctx?: RequestCtx): Promise<{ item: { id: string }; replayed: boolean }> {
    return this.svc.changeContractStatus(principal, id, body, ctx);
  }

  createContractChange(principal: RequestPrincipal, contractId: string, body: ContractChangeForm, ctx?: RequestCtx): Promise<{ item: { id: string }; replayed: boolean }> {
    return this.svc.createContractChange(principal, contractId, body, ctx);
  }

  invoiceAction(principal: RequestPrincipal, id: string, body: InvoiceStatusBody, ctx?: RequestCtx): Promise<{ item: { id: string }; replayed: boolean }> {
    return this.svc.changeInvoiceStatus(principal, id, body, ctx);
  }

  budgetAction(principal: RequestPrincipal, id: string, body: BudgetStatusBody, ctx?: RequestCtx): Promise<{ item: { id: string }; replayed: boolean }> {
    return this.svc.changeBudgetStatus(principal, id, body, ctx);
  }

  recordBudgetExecution(principal: RequestPrincipal, id: string, body: BudgetExecutionBody, ctx?: RequestCtx): Promise<{ item: { id: string }; replayed: boolean }> {
    return this.svc.recordBudgetExecution(principal, id, body, ctx);
  }
}

export type {
  AssetRowVm,
  BudgetRowVm,
  ContractRowVm,
  DepreciationRowVm,
  FinanceFormVm,
  InvoiceRowVm,
  PaginationVm,
  SelectOptionVm,
};
