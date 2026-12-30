/**
 * finance SSR 列表行视图模型（纯函数，无 SQL）：合同/发票/预算/固定资产/折旧明细行 → 卡片展示 VM。
 * 状态色调、金额文案、预警标记、编辑链接均在此预计算；模板只做展示循环。
 */
import type { AssetView, BudgetView, ContractChangeView, ContractView, DepreciationView, InvoiceView } from './schema-views.js';
import {
  assetStatusTone,
  budgetStatusTone,
  contractStatusTone,
  invoiceStatusTone,
} from './view-model.js';
import { moneyLabel } from './page-model.js';

function expiryTone(level: string): string {
  if (level === 'danger') return 'danger';
  if (level === 'warn') return 'warn';
  if (level === 'info') return 'info';
  return 'muted';
}

export interface ContractRowVm {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly typeLabel: string;
  readonly counterparty: string;
  readonly amountLabel: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly expiryLabel: string;
  readonly expiryTone: string;
  readonly expiryReason: string;
  readonly hasExpiry: boolean;
  readonly projectLabel: string;
  readonly periodLabel: string;
  readonly invoiceSummary: string;
  readonly detailHref: string;
  readonly editHref: string | null;
}

export function toContractRowVm(v: ContractView, canWrite: boolean): ContractRowVm {
  return {
    id: v.id,
    code: v.code,
    name: v.name,
    typeLabel: v.contractTypeLabel,
    counterparty: v.counterparty,
    amountLabel: moneyLabel(v.amount),
    statusLabel: v.statusLabel,
    statusTone: contractStatusTone(v.status),
    expiryLabel: v.expiryLabel,
    expiryTone: expiryTone(v.expiryLevel),
    expiryReason: v.expiryReason,
    hasExpiry: v.expiryLevel !== 'none',
    projectLabel: v.projectName ? v.projectName : v.projectId ? v.projectId : '—',
    periodLabel: `${v.startDate ? v.startDate : '—'} 至 ${v.endDate ? v.endDate : '—'}`,
    invoiceSummary: `已关联发票 ${v.invoiceCount} 张 · 已开票 ${moneyLabel(v.invoicedTotal)} · 变更 ${v.changeCount} 条`,
    detailHref: `/finance/contracts/${v.id}`,
    editHref: canWrite && v.status !== 'archived' ? `/finance/contracts/${v.id}/edit` : null,
  };
}

export interface ContractChangeRowVm {
  readonly id: string;
  readonly changeTypeLabel: string;
  readonly changeDate: string;
  readonly amountDeltaLabel: string;
  readonly reason: string;
  readonly createdByName: string;
  readonly createdAt: string;
}

export function toContractChangeRowVm(c: ContractChangeView): ContractChangeRowVm {
  const negative = c.amountDelta.startsWith('-');
  return {
    id: c.id,
    changeTypeLabel: c.changeTypeLabel,
    changeDate: c.changeDate,
    amountDeltaLabel: negative ? `-¥${c.amountDelta.slice(1)}` : `+¥${c.amountDelta}`,
    reason: c.reason,
    createdByName: c.createdByName,
    createdAt: c.createdAt,
  };
}

export interface InvoiceRowVm {
  readonly id: string;
  readonly directionLabel: string;
  readonly invoiceNo: string;
  readonly title: string;
  readonly contractLabel: string;
  readonly exclTaxLabel: string;
  readonly taxLabel: string;
  readonly totalLabel: string;
  readonly issueDate: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly detailHref: string;
  readonly editHref: string | null;
}

export function toInvoiceRowVm(v: InvoiceView, canWrite: boolean): InvoiceRowVm {
  return {
    id: v.id,
    directionLabel: v.directionLabel,
    invoiceNo: v.invoiceNo,
    title: v.title || '—',
    contractLabel: v.contractCode ? `${v.contractCode} · ${v.contractName ?? ''}` : '未关联合同',
    exclTaxLabel: moneyLabel(v.amountExclTax),
    taxLabel: `税额 ${moneyLabel(v.taxAmount)}（${v.taxRate}%）`,
    totalLabel: moneyLabel(v.totalAmount),
    issueDate: v.issueDate,
    statusLabel: v.statusLabel,
    statusTone: invoiceStatusTone(v.status),
    detailHref: `/finance/invoices/${v.id}`,
    editHref: canWrite && v.status === 'pending_verification' ? `/finance/invoices/${v.id}/edit` : null,
  };
}

export interface BudgetRowVm {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly yearLabel: string;
  readonly department: string;
  readonly projectLabel: string;
  readonly categoryLabel: string;
  readonly amountLabel: string;
  readonly executedLabel: string;
  readonly remainingLabel: string;
  readonly percentLabel: string;
  readonly overspend: boolean;
  readonly overspendLabel: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly detailHref: string;
  readonly editHref: string | null;
}

export function toBudgetRowVm(v: BudgetView, canWrite: boolean): BudgetRowVm {
  return {
    id: v.id,
    code: v.code,
    name: v.name,
    yearLabel: `${v.year} 年度`,
    department: v.department || '—',
    projectLabel: v.projectName ? v.projectName : v.projectId ? v.projectId : '—',
    categoryLabel: v.categoryLabel,
    amountLabel: moneyLabel(v.amount),
    executedLabel: moneyLabel(v.executedAmount),
    remainingLabel: moneyLabel(v.remainingAmount),
    percentLabel: `${v.executionPercent}%`,
    overspend: v.overspend,
    overspendLabel: v.overspendLabel,
    statusLabel: v.statusLabel,
    statusTone: budgetStatusTone(v.status),
    detailHref: `/finance/budgets/${v.id}`,
    editHref: canWrite && v.status !== 'closed' ? `/finance/budgets/${v.id}/edit` : null,
  };
}

export interface AssetRowVm {
  readonly id: string;
  readonly cardNo: string;
  readonly name: string;
  readonly categoryLabel: string;
  readonly originalLabel: string;
  readonly accumulatedLabel: string;
  readonly netLabel: string;
  readonly methodLabel: string;
  readonly lifeLabel: string;
  readonly usingLabel: string;
  readonly responsiblePerson: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly lastPeriodLabel: string;
  readonly detailHref: string;
  readonly editHref: string | null;
}

export function toAssetRowVm(v: AssetView, canWrite: boolean): AssetRowVm {
  return {
    id: v.id,
    cardNo: v.cardNo,
    name: v.name,
    categoryLabel: v.categoryLabel,
    originalLabel: moneyLabel(v.originalValue),
    accumulatedLabel: moneyLabel(v.accumulatedDepreciation),
    netLabel: moneyLabel(v.netBookValue),
    methodLabel: v.depreciationMethodLabel,
    lifeLabel: `${v.usefulLifeYears} 年 · 残值率 ${v.residualRate}%`,
    usingLabel: `${v.usingDepartment || '—'} · ${v.responsiblePerson || '—'}`,
    responsiblePerson: v.responsiblePerson || '—',
    statusLabel: v.statusLabel,
    statusTone: assetStatusTone(v.status),
    lastPeriodLabel: v.lastPeriod ? `最近计提 ${v.lastPeriod}（${v.entryCount} 期）` : '尚未计提折旧',
    detailHref: `/finance/fixed-assets/${v.id}`,
    editHref: canWrite && v.status !== 'disposed' ? `/finance/fixed-assets/${v.id}/edit` : null,
  };
}

export interface DepreciationRowVm {
  readonly id: string;
  readonly period: string;
  readonly assetLabel: string;
  readonly assetId: string;
  readonly methodLabel: string;
  readonly amountLabel: string;
  readonly accumulatedLabel: string;
  readonly netLabel: string;
  readonly note: string;
  readonly createdByName: string;
  readonly createdAt: string;
  readonly assetHref: string;
}

export function toDepreciationRowVm(v: DepreciationView): DepreciationRowVm {
  return {
    id: v.id,
    period: v.period,
    assetLabel: `${v.assetCardNo ?? '—'} · ${v.assetName ?? v.assetId}`,
    assetId: v.assetId,
    methodLabel: v.methodLabel,
    amountLabel: moneyLabel(v.amount),
    accumulatedLabel: moneyLabel(v.accumulatedAfter),
    netLabel: moneyLabel(v.netValueAfter),
    note: v.note,
    createdByName: v.createdByName,
    createdAt: v.createdAt,
    assetHref: `/finance/fixed-assets/${v.assetId}`,
  };
}
