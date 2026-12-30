/**
 * finance SSR 详情页视图模型（纯函数，无 SQL）：合同详情（状态动作/变更记录表单/关联发票）、
 * 发票详情（状态动作）、预算详情（状态动作/执行登记）、固定资产详情（折旧明细/计提表单）。
 * 所有可执行动作与只读提示按状态与权限预计算；模板只做展示循环。
 */
import {
  BUDGET_ACTION_LABELS,
  CONTRACT_ACTION_LABELS,
  INVOICE_ACTION_LABELS,
  type BudgetAction,
  type BudgetStatus,
  type ContractAction,
  type ContractStatus,
  type InvoiceAction,
  type InvoiceStatus,
} from './constants.js';
import type {
  AssetView,
  BudgetView,
  ContractView,
  DepreciationView,
  InvoiceView,
} from './schema-views.js';
import {
  assetStatusTone,
  budgetStatusTone,
  contractStatusTone,
  invoiceStatusTone,
} from './view-model.js';
import { moneyLabel } from './page-model.js';
import {
  toContractChangeRowVm,
  toDepreciationRowVm,
  toInvoiceRowVm,
  type ContractChangeRowVm,
  type DepreciationRowVm,
  type InvoiceRowVm,
} from './page-model-lists.js';
import type { FinanceFormVm, OptionPair } from './page-model-forms.js';

export interface StatusActionVm {
  readonly action: string;
  readonly label: string;
  readonly key: string;
  readonly primary: boolean;
}

function expiryTone(level: string): string {
  if (level === 'danger') return 'danger';
  if (level === 'warn') return 'warn';
  if (level === 'info') return 'info';
  return 'muted';
}

// ---- 合同详情 ----

const CONTRACT_ACTIONS_BY_STATUS: Record<ContractStatus, { action: ContractAction; primary: boolean }[]> = {
  active: [
    { action: 'mark_partially_invoiced', primary: false },
    { action: 'mark_fully_invoiced', primary: false },
    { action: 'mark_expiring', primary: false },
    { action: 'archive', primary: false },
  ],
  partially_invoiced: [
    { action: 'mark_fully_invoiced', primary: false },
    { action: 'mark_expiring', primary: false },
    { action: 'archive', primary: false },
  ],
  expiring_soon: [
    { action: 'mark_partially_invoiced', primary: false },
    { action: 'mark_fully_invoiced', primary: false },
    { action: 'archive', primary: false },
  ],
  fully_invoiced: [{ action: 'archive', primary: false }],
  archived: [{ action: 'reopen', primary: true }],
};

export interface ContractDetailVm {
  readonly contract: ContractView;
  readonly statusTone: string;
  readonly expiryTone: string;
  readonly hasExpiry: boolean;
  readonly amountLabel: string;
  readonly invoicedTotalLabel: string;
  readonly projectLabel: string;
  readonly periodLabel: string;
  readonly canWrite: boolean;
  readonly canEdit: boolean;
  readonly canAddChange: boolean;
  readonly editHref: string | null;
  readonly backHref: string;
  readonly readOnlyNotice: string | null;
  readonly statusActions: StatusActionVm[];
  readonly changes: ContractChangeRowVm[];
  readonly invoices: InvoiceRowVm[];
  readonly changeForm: FinanceFormVm;
}

export function buildContractDetailVm(
  contract: ContractView,
  changes: Parameters<typeof toContractChangeRowVm>[0][],
  invoices: InvoiceView[],
  canWrite: boolean,
  keys: { statusKeys: Record<string, string>; changeCreateKey: string; today: string },
  changeForm: FinanceFormVm,
): ContractDetailVm {
  const archived = contract.status === 'archived';
  const actions = canWrite ? CONTRACT_ACTIONS_BY_STATUS[contract.status as ContractStatus] ?? [] : [];
  return {
    contract,
    statusTone: contractStatusTone(contract.status),
    expiryTone: expiryTone(contract.expiryLevel),
    hasExpiry: contract.expiryLevel !== 'none',
    amountLabel: moneyLabel(contract.amount),
    invoicedTotalLabel: moneyLabel(contract.invoicedTotal),
    projectLabel: contract.projectName ? contract.projectName : contract.projectId ? contract.projectId : '—',
    periodLabel: `${contract.startDate ? contract.startDate : '—'} 至 ${contract.endDate ? contract.endDate : '—'}`,
    canWrite,
    canEdit: canWrite && !archived,
    canAddChange: canWrite && !archived,
    editHref: canWrite && !archived ? `/finance/contracts/${contract.id}/edit` : null,
    backHref: '/finance/contracts',
    readOnlyNotice: archived ? '合同已归档，资料只读；如需修改请先恢复履行。' : null,
    statusActions: actions.map((a) => ({
      action: a.action,
      label: CONTRACT_ACTION_LABELS[a.action],
      key: keys.statusKeys[a.action] ?? '',
      primary: a.primary,
    })),
    changes: changes.map(toContractChangeRowVm),
    invoices: invoices.map((inv) => toInvoiceRowVm(inv, canWrite)),
    changeForm,
  };
}

// ---- 发票详情 ----

const INVOICE_ACTIONS_BY_STATUS: Record<InvoiceStatus, { action: InvoiceAction; primary: boolean }[]> = {
  pending_verification: [
    { action: 'verify', primary: true },
    { action: 'reject', primary: false },
  ],
  verified_pending_payment: [{ action: 'write_off', primary: true }],
  writing_off: [{ action: 'pay', primary: true }],
  paid_archived: [],
  rejected: [{ action: 'reopen', primary: true }],
};

export interface InvoiceDetailVm {
  readonly invoice: InvoiceView;
  readonly statusTone: string;
  readonly exclTaxLabel: string;
  readonly taxLabel: string;
  readonly totalLabel: string;
  readonly contractLabel: string;
  readonly canWrite: boolean;
  readonly canEdit: boolean;
  readonly editHref: string | null;
  readonly backHref: string;
  readonly statusActions: StatusActionVm[];
  readonly verifiedLabel: string;
}

export function buildInvoiceDetailVm(invoice: InvoiceView, canWrite: boolean, statusKeys: Record<string, string>): InvoiceDetailVm {
  const editable = invoice.status === 'pending_verification';
  const actions = canWrite ? INVOICE_ACTIONS_BY_STATUS[invoice.status as InvoiceStatus] ?? [] : [];
  return {
    invoice,
    statusTone: invoiceStatusTone(invoice.status),
    exclTaxLabel: moneyLabel(invoice.amountExclTax),
    taxLabel: `${moneyLabel(invoice.taxAmount)}（税率 ${invoice.taxRate}%）`,
    totalLabel: moneyLabel(invoice.totalAmount),
    contractLabel: invoice.contractCode ? `${invoice.contractCode} · ${invoice.contractName ?? ''}` : '未关联合同',
    canWrite,
    canEdit: canWrite && editable,
    editHref: canWrite && editable ? `/finance/invoices/${invoice.id}/edit` : null,
    backHref: '/finance/invoices',
    statusActions: actions.map((a) => ({ action: a.action, label: INVOICE_ACTION_LABELS[a.action], key: statusKeys[a.action] ?? '', primary: a.primary })),
    verifiedLabel: invoice.verifiedByName ? `${invoice.verifiedByName} · ${invoice.verifiedAt}` : '尚未核验',
  };
}

// ---- 预算详情 ----

const BUDGET_ACTIONS_BY_STATUS: Record<BudgetStatus, { action: BudgetAction; primary: boolean }[]> = {
  draft: [{ action: 'approve', primary: true }],
  approved: [
    { action: 'start_execution', primary: true },
    { action: 'close', primary: false },
  ],
  executing: [{ action: 'close', primary: false }],
  closed: [],
};

export interface BudgetDetailVm {
  readonly budget: BudgetView;
  readonly statusTone: string;
  readonly amountLabel: string;
  readonly executedLabel: string;
  readonly remainingLabel: string;
  readonly percentLabel: string;
  readonly projectLabel: string;
  readonly canWrite: boolean;
  readonly canEdit: boolean;
  readonly canExecute: boolean;
  readonly editHref: string | null;
  readonly backHref: string;
  readonly readOnlyNotice: string | null;
  readonly statusActions: StatusActionVm[];
  readonly executionForm: FinanceFormVm;
}

export function buildBudgetDetailVm(
  budget: BudgetView,
  canWrite: boolean,
  keys: { statusKeys: Record<string, string> },
  executionForm: FinanceFormVm,
): BudgetDetailVm {
  const closed = budget.status === 'closed';
  const executable = budget.status === 'approved' || budget.status === 'executing';
  const actions = canWrite ? BUDGET_ACTIONS_BY_STATUS[budget.status as BudgetStatus] ?? [] : [];
  return {
    budget,
    statusTone: budgetStatusTone(budget.status),
    amountLabel: moneyLabel(budget.amount),
    executedLabel: moneyLabel(budget.executedAmount),
    remainingLabel: moneyLabel(budget.remainingAmount),
    percentLabel: `${budget.executionPercent}%`,
    projectLabel: budget.projectName ? budget.projectName : budget.projectId ? budget.projectId : '—',
    canWrite,
    canEdit: canWrite && !closed,
    canExecute: canWrite && executable,
    editHref: canWrite && !closed ? `/finance/budgets/${budget.id}/edit` : null,
    backHref: '/finance/budgets',
    readOnlyNotice: closed ? '预算已关闭，资料与执行金额只读。' : null,
    statusActions: actions.map((a) => ({ action: a.action, label: BUDGET_ACTION_LABELS[a.action], key: keys.statusKeys[a.action] ?? '', primary: a.primary })),
    executionForm,
  };
}

// ---- 固定资产详情 ----

export interface AssetDetailVm {
  readonly asset: AssetView;
  readonly statusTone: string;
  readonly originalLabel: string;
  readonly accumulatedLabel: string;
  readonly netLabel: string;
  readonly equipmentLabel: string;
  readonly canWrite: boolean;
  readonly canEdit: boolean;
  readonly canAccrue: boolean;
  readonly editHref: string | null;
  readonly backHref: string;
  readonly readOnlyNotice: string | null;
  readonly entries: DepreciationRowVm[];
  readonly depreciationForm: FinanceFormVm;
}

export function buildAssetDetailVm(
  asset: AssetView,
  entries: DepreciationView[],
  canWrite: boolean,
  depreciationForm: FinanceFormVm,
  assetOptions: readonly OptionPair[],
): AssetDetailVm {
  void assetOptions;
  const disposed = asset.status === 'disposed';
  return {
    asset,
    statusTone: assetStatusTone(asset.status),
    originalLabel: moneyLabel(asset.originalValue),
    accumulatedLabel: moneyLabel(asset.accumulatedDepreciation),
    netLabel: moneyLabel(asset.netBookValue),
    equipmentLabel: asset.equipmentName ? `${asset.equipmentId ?? ''} · ${asset.equipmentName}` : asset.equipmentId ? asset.equipmentId : '—',
    canWrite,
    canEdit: canWrite && !disposed,
    canAccrue: canWrite && !disposed,
    editHref: canWrite && !disposed ? `/finance/fixed-assets/${asset.id}/edit` : null,
    backHref: '/finance/fixed-assets',
    readOnlyNotice: disposed ? '资产已处置，卡片与折旧记录只读。' : null,
    entries: entries.map(toDepreciationRowVm),
    depreciationForm,
  };
}
