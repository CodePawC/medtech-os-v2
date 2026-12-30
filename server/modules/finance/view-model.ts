/**
 * finance 视图模型（纯函数，无 SQL）：行 → API 视图、文案/色调映射；纯计算（到期预警/预算执行/价税/折旧）在 calc.ts 并在此转出。
 */
import {
  ASSET_CATEGORY_LABELS,
  ASSET_STATUS_LABELS,
  BUDGET_CATEGORY_LABELS,
  BUDGET_STATUS_LABELS,
  CONTRACT_CHANGE_TYPE_LABELS,
  CONTRACT_STATUS_LABELS,
  CONTRACT_TYPE_LABELS,
  DEPRECIATION_METHOD_LABELS,
  INVOICE_DIRECTION_LABELS,
  INVOICE_STATUS_LABELS,
} from './constants.js';
import { computeBudgetExecution, computeContractExpiry, formatDateTime } from './calc.js';
import type { ContractChangeRow, ContractRow, InvoiceRow } from './repository.js';
import type { AssetRow, BudgetRow, DepreciationRow } from './repository-budget.js';
import type {
  AssetView,
  BudgetView,
  ContractChangeView,
  ContractView,
  DepreciationView,
  InvoiceView,
} from './schema-views.js';

export * from './calc.js';

function labelOf(labels: Record<string, string>, v: string): string {
  return labels[v] ?? v;
}

export function contractTypeLabel(v: string): string {
  return labelOf(CONTRACT_TYPE_LABELS, v);
}
export function contractStatusLabel(v: string): string {
  return labelOf(CONTRACT_STATUS_LABELS, v);
}
export function contractChangeTypeLabel(v: string): string {
  return labelOf(CONTRACT_CHANGE_TYPE_LABELS, v);
}
export function invoiceDirectionLabel(v: string): string {
  return labelOf(INVOICE_DIRECTION_LABELS, v);
}
export function invoiceStatusLabel(v: string): string {
  return labelOf(INVOICE_STATUS_LABELS, v);
}
export function budgetCategoryLabel(v: string): string {
  return labelOf(BUDGET_CATEGORY_LABELS, v);
}
export function budgetStatusLabel(v: string): string {
  return labelOf(BUDGET_STATUS_LABELS, v);
}
export function assetCategoryLabel(v: string): string {
  return labelOf(ASSET_CATEGORY_LABELS, v);
}
export function assetStatusLabel(v: string): string {
  return labelOf(ASSET_STATUS_LABELS, v);
}
export function depreciationMethodLabel(v: string): string {
  return labelOf(DEPRECIATION_METHOD_LABELS, v);
}

export type Tone = 'ok' | 'warn' | 'danger' | 'muted' | 'info';

export function contractStatusTone(status: string): Tone {
  if (status === 'fully_invoiced') return 'ok';
  if (status === 'partially_invoiced') return 'info';
  if (status === 'expiring_soon') return 'warn';
  if (status === 'archived') return 'muted';
  return 'info';
}

export function invoiceStatusTone(status: string): Tone {
  if (status === 'paid_archived') return 'ok';
  if (status === 'verified_pending_payment' || status === 'writing_off') return 'info';
  if (status === 'rejected') return 'danger';
  return 'warn';
}

export function budgetStatusTone(status: string): Tone {
  if (status === 'executing') return 'info';
  if (status === 'approved') return 'ok';
  if (status === 'closed') return 'muted';
  return 'warn';
}

export function assetStatusTone(status: string): Tone {
  if (status === 'in_use') return 'ok';
  if (status === 'idle') return 'info';
  if (status === 'pending_scrap') return 'warn';
  return 'muted';
}

// ---- 行 → 视图 ----

export function toContractView(r: ContractRow, today: string = formatDateTime(new Date()).slice(0, 10)): ContractView {
  const expiry = computeContractExpiry(r.end_date, r.status, today);
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    contractType: r.contract_type,
    contractTypeLabel: contractTypeLabel(r.contract_type),
    counterparty: r.counterparty,
    amount: r.amount,
    startDate: r.start_date,
    endDate: r.end_date,
    projectId: r.project_id,
    projectName: r.project_name ?? null,
    status: r.status,
    statusLabel: contractStatusLabel(r.status),
    description: r.description,
    createdBy: r.created_by,
    createdByName: r.created_by_name ?? r.created_by,
    version: r.version,
    changeCount: r.change_count ?? 0,
    invoiceCount: r.invoice_count ?? 0,
    invoicedTotal: r.invoiced_total ?? '0.00',
    expiryLevel: expiry.level,
    expiryLabel: expiry.label,
    expiryReason: expiry.reason,
    daysToExpiry: expiry.daysToExpiry,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toContractChangeView(r: ContractChangeRow): ContractChangeView {
  return {
    id: r.id,
    contractId: r.contract_id,
    changeType: r.change_type,
    changeTypeLabel: contractChangeTypeLabel(r.change_type),
    changeDate: r.change_date,
    amountDelta: r.amount_delta,
    reason: r.reason,
    createdBy: r.created_by,
    createdByName: r.created_by_name ?? r.created_by,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toInvoiceView(r: InvoiceRow): InvoiceView {
  return {
    id: r.id,
    direction: r.direction,
    directionLabel: invoiceDirectionLabel(r.direction),
    invoiceNo: r.invoice_no,
    title: r.title,
    contractId: r.contract_id,
    contractCode: r.contract_code ?? null,
    contractName: r.contract_name ?? null,
    amountExclTax: r.amount_excl_tax,
    taxRate: r.tax_rate,
    taxAmount: r.tax_amount,
    totalAmount: r.total_amount,
    issueDate: r.issue_date,
    status: r.status,
    statusLabel: invoiceStatusLabel(r.status),
    verifiedBy: r.verified_by,
    verifiedByName: r.verified_by_name ?? null,
    verifiedAt: formatDateTime(r.verified_at),
    remark: r.remark,
    createdBy: r.created_by,
    createdByName: r.created_by_name ?? r.created_by,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toBudgetView(r: BudgetRow): BudgetView {
  const exec = computeBudgetExecution(r.amount, r.executed_amount);
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    year: r.year,
    department: r.department,
    projectId: r.project_id,
    projectName: r.project_name ?? null,
    category: r.category,
    categoryLabel: budgetCategoryLabel(r.category),
    amount: r.amount,
    executedAmount: r.executed_amount,
    remainingAmount: exec.remainingAmount,
    executionPercent: exec.executionPercent,
    overspend: exec.overspend,
    overspendAmount: exec.overspendAmount,
    overspendLabel: exec.overspendLabel,
    status: r.status,
    statusLabel: budgetStatusLabel(r.status),
    remark: r.remark,
    createdBy: r.created_by,
    createdByName: r.created_by_name ?? r.created_by,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toAssetView(r: AssetRow): AssetView {
  return {
    id: r.id,
    cardNo: r.card_no,
    name: r.name,
    category: r.category,
    categoryLabel: assetCategoryLabel(r.category),
    originalValue: r.original_value,
    residualRate: r.residual_rate,
    usefulLifeYears: r.useful_life_years,
    depreciationMethod: r.depreciation_method,
    depreciationMethodLabel: depreciationMethodLabel(r.depreciation_method),
    accumulatedDepreciation: r.accumulated_depreciation,
    netBookValue: r.net_book_value,
    startDate: typeof r.start_date === 'string' ? r.start_date.slice(0, 10) : formatDateTime(r.start_date).slice(0, 10),
    usingDepartment: r.using_department,
    responsiblePerson: r.responsible_person,
    equipmentId: r.equipment_id,
    equipmentName: r.equipment_name ?? null,
    status: r.status,
    statusLabel: assetStatusLabel(r.status),
    remark: r.remark,
    createdBy: r.created_by,
    createdByName: r.created_by_name ?? r.created_by,
    version: r.version,
    entryCount: r.entry_count ?? 0,
    lastPeriod: r.last_period ?? null,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toDepreciationView(r: DepreciationRow): DepreciationView {
  return {
    id: r.id,
    assetId: r.asset_id,
    assetName: r.asset_name ?? null,
    assetCardNo: r.asset_card_no ?? null,
    period: r.period,
    method: r.method,
    methodLabel: depreciationMethodLabel(r.method),
    amount: r.amount,
    accumulatedAfter: r.accumulated_after,
    netValueAfter: r.net_value_after,
    note: r.note,
    createdBy: r.created_by,
    createdByName: r.created_by_name ?? r.created_by,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}
