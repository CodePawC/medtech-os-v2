/**
 * fixed-assets SSR 列表行视图模型（纯函数，无 SQL）：卡片 / 变更申请 / 盘点单 / 盘点明细 / 导入批次 / 导入行 / 对账行 → 展示 VM。
 * 状态色调、金额文案、链接均在此预计算；模板只做展示循环。
 */
import type {
  AssetView,
  ChangeView,
  DepreciationView,
  HistoryView,
  ImportBatchView,
  ImportRowView,
  InventoryItemView,
  InventoryView,
  ReconciliationView,
} from './schema-views.js';
import {
  assetStatusTone,
  changeStatusTone,
  importBatchStatusTone,
  importRowStatusTone,
  inventoryResultTone,
  inventoryStatusTone,
  reconciliationStatusTone,
} from './view-model.js';
import { moneyLabel } from './page-model.js';

// ---- 固定资产卡片 ----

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
    statusLabel: v.statusLabel,
    statusTone: assetStatusTone(v.status),
    lastPeriodLabel: v.lastPeriod ? `最近计提 ${v.lastPeriod}（${v.entryCount} 期）` : '尚未计提折旧',
    detailHref: `/fixed-assets/${v.id}`,
    editHref: canWrite && v.status !== 'disposed' ? `/fixed-assets/${v.id}/edit` : null,
  };
}

// ---- 折旧明细行 ----

export interface DepreciationRowVm {
  readonly id: string;
  readonly period: string;
  readonly methodLabel: string;
  readonly amountLabel: string;
  readonly accumulatedLabel: string;
  readonly netLabel: string;
  readonly note: string;
  readonly createdByName: string;
  readonly createdAt: string;
}

export function toDepreciationRowVm(v: DepreciationView): DepreciationRowVm {
  return {
    id: v.id,
    period: v.period,
    methodLabel: v.methodLabel,
    amountLabel: moneyLabel(v.amount),
    accumulatedLabel: moneyLabel(v.accumulatedAfter),
    netLabel: moneyLabel(v.netValueAfter),
    note: v.note,
    createdByName: v.createdByName,
    createdAt: v.createdAt,
  };
}

// ---- 履历时间线行 ----

export interface HistoryRowVm {
  readonly id: number;
  readonly actionLabel: string;
  readonly fromStatusLabel: string | null;
  readonly toStatusLabel: string;
  readonly assetVersion: number;
  readonly operatorName: string;
  readonly decidedAt: string;
  readonly comment: string;
}

export function toHistoryRowVm(v: HistoryView): HistoryRowVm {
  return {
    id: v.id,
    actionLabel: v.actionLabel,
    fromStatusLabel: v.fromStatusLabel,
    toStatusLabel: v.toStatusLabel,
    assetVersion: v.assetVersion,
    operatorName: v.operatorName,
    decidedAt: v.decidedAt,
    comment: v.comment,
  };
}

// ---- 变更申请 ----

export interface ChangeRowVm {
  readonly id: string;
  readonly assetLabel: string;
  readonly assetId: string;
  readonly targetLabel: string;
  readonly changeTypeLabel: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly amountLabel: string;
  readonly fromLabel: string;
  readonly toLabel: string;
  readonly reason: string;
  readonly requestedByName: string;
  readonly createdAt: string;
  readonly detailHref: string;
}

function personPlaceLabel(dept: string, person: string): string {
  const d = dept || '—';
  const p = person || '—';
  return `${d} · ${p}`;
}

export function toChangeRowVm(v: ChangeView): ChangeRowVm {
  const hasTarget = v.targetAssetId !== null;
  const targetLabel = hasTarget ? `${v.targetCardNo ?? v.targetAssetId} · ${v.targetName ?? ''}` : '—';
  return {
    id: v.id,
    assetLabel: `${v.assetCardNo ?? v.assetId} · ${v.assetName ?? ''}`,
    assetId: v.assetId,
    targetLabel,
    changeTypeLabel: v.changeTypeLabel,
    statusLabel: v.statusLabel,
    statusTone: changeStatusTone(v.status),
    amountLabel: moneyLabel(v.amount),
    fromLabel: personPlaceLabel(v.fromDepartment, v.fromPerson),
    toLabel: personPlaceLabel(v.toDepartment, v.toPerson),
    reason: v.reason,
    requestedByName: v.requestedByName,
    createdAt: v.createdAt,
    detailHref: `/fixed-assets/changes/${v.id}`,
  };
}

// ---- 盘点单 / 明细 ----

export interface InventoryRowVm {
  readonly id: string;
  readonly title: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly startedByName: string;
  readonly summaryLabel: string;
  readonly remark: string;
  readonly createdAt: string;
  readonly detailHref: string;
}

export function toInventoryRowVm(v: InventoryView): InventoryRowVm {
  return {
    id: v.id,
    title: v.title,
    statusLabel: v.statusLabel,
    statusTone: inventoryStatusTone(v.status),
    startedByName: v.startedByName,
    summaryLabel: `明细 ${v.itemCount} 条 · 已盘 ${v.checkedCount} 条 · 不符 ${v.mismatchCount} · 盘亏 ${v.missingCount}`,
    remark: v.remark,
    createdAt: v.createdAt,
    detailHref: `/fixed-assets/inventories/${v.id}`,
  };
}

export interface InventoryItemRowVm {
  readonly id: number;
  readonly assetLabel: string;
  readonly assetId: string;
  readonly assetHref: string;
  readonly expectedDepartment: string;
  readonly actualLocation: string;
  readonly resultLabel: string;
  readonly resultTone: string;
  readonly isPending: boolean;
  readonly checkedLabel: string;
  readonly remark: string;
  readonly checkAction: string;
}

export function toInventoryItemRowVm(v: InventoryItemView, inventoryId: string): InventoryItemRowVm {
  const isPending = v.result === 'pending';
  const checkedLabel = v.checkedBy ? `${v.checkedByName ?? v.checkedBy} · ${v.checkedAt}` : '待盘点';
  return {
    id: v.id,
    assetLabel: `${v.assetCardNo ?? v.assetId} · ${v.assetName ?? ''}`,
    assetId: v.assetId,
    assetHref: `/fixed-assets/${v.assetId}`,
    expectedDepartment: v.expectedDepartment || '—',
    actualLocation: v.actualLocation || '—',
    resultLabel: v.resultLabel,
    resultTone: inventoryResultTone(v.result),
    isPending,
    checkedLabel,
    remark: v.remark,
    checkAction: `/fixed-assets/inventories/${inventoryId}/items/${v.id}`,
  };
}

// ---- 导入批次 / 导入行 ----

export interface ImportBatchRowVm {
  readonly id: string;
  readonly batchNo: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly sourceFilename: string;
  readonly statsLabel: string;
  readonly createdByName: string;
  readonly createdAt: string;
  readonly detailHref: string;
}

export function toImportBatchRowVm(v: ImportBatchView): ImportBatchRowVm {
  return {
    id: v.id,
    batchNo: v.batchNo,
    statusLabel: v.statusLabel,
    statusTone: importBatchStatusTone(v.status),
    sourceFilename: v.sourceFilename || '—',
    statsLabel: `共 ${v.totalRows} 行 · 匹配 ${v.matchedCount} · 新建 ${v.createdCount} · 错误 ${v.errorCount}`,
    createdByName: v.createdByName,
    createdAt: v.createdAt,
    detailHref: `/fixed-assets/import-batches/${v.id}`,
  };
}

export interface ImportRowVm {
  readonly id: number;
  readonly rowNo: number;
  readonly cardNo: string;
  readonly assetName: string;
  readonly categoryLabel: string;
  readonly originalValueLabel: string;
  readonly startDate: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly matchTypeLabel: string;
  readonly matchedLabel: string;
  readonly createdLabel: string;
  readonly errorMessage: string;
  readonly hasError: boolean;
}

export function toImportRowVm(v: ImportRowView): ImportRowVm {
  const matchedLabel = v.matchedAssetId ? `${v.matchedAssetCardNo ?? v.matchedAssetId}` : '—';
  const createdLabel = v.createdAssetId ? `${v.createdAssetCardNo ?? v.createdAssetId}` : '—';
  return {
    id: v.id,
    rowNo: v.rowNo,
    cardNo: v.cardNo || '（自动生成）',
    assetName: v.assetName || '—',
    categoryLabel: v.categoryLabel || '—',
    originalValueLabel: v.originalValue !== null ? moneyLabel(v.originalValue) : '—',
    startDate: v.startDate ?? '—',
    statusLabel: v.statusLabel,
    statusTone: importRowStatusTone(v.status),
    matchTypeLabel: v.matchTypeLabel,
    matchedLabel,
    createdLabel,
    errorMessage: v.errorMessage,
    hasError: v.errorMessage !== '',
  };
}

// ---- 对账单 ----

export interface ReconciliationRowVm {
  readonly id: string;
  readonly title: string;
  readonly period: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly ledgerLabel: string;
  readonly financeLabel: string;
  readonly differenceLabel: string;
  readonly createdByName: string;
  readonly createdAt: string;
  readonly detailHref: string;
}

export function toReconciliationRowVm(v: ReconciliationView): ReconciliationRowVm {
  return {
    id: v.id,
    title: v.title,
    period: v.period,
    statusLabel: v.statusLabel,
    statusTone: reconciliationStatusTone(v.status),
    ledgerLabel: `${v.ledgerCount} 张 · ${moneyLabel(v.ledgerTotal)}`,
    financeLabel: `${v.financeCount} 张 · ${moneyLabel(v.financeTotal)}`,
    differenceLabel: moneyLabel(v.difference),
    createdByName: v.createdByName,
    createdAt: v.createdAt,
    detailHref: `/fixed-assets/reconciliations/${v.id}`,
  };
}
