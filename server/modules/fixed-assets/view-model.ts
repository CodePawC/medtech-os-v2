/**
 * fixed-assets 视图模型（纯函数，无 SQL）：行 → API 视图、文案/色调映射；纯计算（折旧/期末日期）在 calc.ts 并在此转出。
 */
import {
  ASSET_CATEGORY_LABELS,
  ASSET_STATUS_LABELS,
  CHANGE_STATUS_LABELS,
  CHANGE_TYPE_LABELS,
  DEPRECIATION_METHOD_LABELS,
  HISTORY_ACTION_LABELS,
  IMPORT_BATCH_STATUS_LABELS,
  IMPORT_MATCH_TYPE_LABELS,
  IMPORT_MODE_LABELS,
  IMPORT_ROW_STATUS_LABELS,
  INVENTORY_ITEM_RESULT_LABELS,
  INVENTORY_STATUS_LABELS,
  RECONCILIATION_STATUS_LABELS,
} from './constants.js';
import { formatDateTime } from './calc.js';
import type { AssetRow, DepreciationRow, HistoryRow } from './repository-cards.js';
import type { ChangeRow } from './repository-changes.js';
import type { InventoryItemRow, InventoryRow } from './repository-inventories.js';
import type { ImportBatchRow, ImportRowRow } from './repository-imports.js';
import type { ReconciliationRow } from './repository-reconciliations.js';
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

export * from './calc.js';
export * from './view-model-batch.js';

function labelOf(labels: Record<string, string>, v: string): string {
  return labels[v] ?? v;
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
export function historyActionLabel(v: string): string {
  return labelOf(HISTORY_ACTION_LABELS, v);
}
export function changeTypeLabel(v: string): string {
  return labelOf(CHANGE_TYPE_LABELS, v);
}
export function changeStatusLabel(v: string): string {
  return labelOf(CHANGE_STATUS_LABELS, v);
}
export function inventoryStatusLabel(v: string): string {
  return labelOf(INVENTORY_STATUS_LABELS, v);
}
export function inventoryItemResultLabel(v: string): string {
  return labelOf(INVENTORY_ITEM_RESULT_LABELS, v);
}
export function importBatchStatusLabel(v: string): string {
  return labelOf(IMPORT_BATCH_STATUS_LABELS, v);
}
export function importRowStatusLabel(v: string): string {
  return labelOf(IMPORT_ROW_STATUS_LABELS, v);
}
export function importMatchTypeLabel(v: string): string {
  return labelOf(IMPORT_MATCH_TYPE_LABELS, v);
}
export function importModeLabel(v: string): string {
  return labelOf(IMPORT_MODE_LABELS, v);
}
export function reconciliationStatusLabel(v: string): string {
  return labelOf(RECONCILIATION_STATUS_LABELS, v);
}

export type Tone = 'ok' | 'warn' | 'danger' | 'muted' | 'info';

export function assetStatusTone(status: string): Tone {
  if (status === 'in_use') return 'ok';
  if (status === 'idle') return 'info';
  if (status === 'pending_scrap') return 'warn';
  return 'muted';
}

export function changeStatusTone(status: string): Tone {
  if (status === 'approved') return 'ok';
  if (status === 'rejected') return 'danger';
  if (status === 'cancelled') return 'muted';
  return 'warn';
}

export function inventoryStatusTone(status: string): Tone {
  if (status === 'completed') return 'ok';
  if (status === 'in_progress') return 'info';
  if (status === 'cancelled') return 'muted';
  return 'warn';
}

export function inventoryResultTone(result: string): Tone {
  if (result === 'matched') return 'ok';
  if (result === 'mismatch' || result === 'missing') return 'danger';
  if (result === 'surplus') return 'warn';
  return 'muted';
}

export function importBatchStatusTone(status: string): Tone {
  if (status === 'completed') return 'ok';
  if (status === 'processing') return 'info';
  if (status === 'cancelled') return 'muted';
  return 'warn';
}

export function importRowStatusTone(status: string): Tone {
  if (status === 'matched' || status === 'created') return 'ok';
  if (status === 'error') return 'danger';
  if (status === 'skipped') return 'muted';
  return 'info';
}

export function reconciliationStatusTone(status: string): Tone {
  if (status === 'balanced') return 'ok';
  if (status === 'unbalanced') return 'danger';
  if (status === 'closed') return 'muted';
  if (status === 'in_progress') return 'info';
  return 'warn';
}

// ---- 行 → 视图 ----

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

export function toHistoryView(r: HistoryRow): HistoryView {
  return {
    id: Number(r.id),
    assetId: r.asset_id,
    assetVersion: r.asset_version,
    action: r.action,
    actionLabel: historyActionLabel(r.action),
    fromStatus: r.from_status,
    fromStatusLabel: r.from_status ? assetStatusLabel(r.from_status) : null,
    toStatus: r.to_status,
    toStatusLabel: assetStatusLabel(r.to_status),
    operatorId: r.operator_id,
    operatorName: r.operator_name,
    comment: r.comment,
    decidedAt: formatDateTime(r.decided_at),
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

export function toChangeView(r: ChangeRow): ChangeView {
  return {
    id: r.id,
    assetId: r.asset_id,
    assetCardNo: r.asset_card_no ?? null,
    assetName: r.asset_name ?? null,
    targetAssetId: r.target_asset_id,
    targetCardNo: r.target_card_no ?? null,
    targetName: r.target_name ?? null,
    changeType: r.change_type,
    changeTypeLabel: changeTypeLabel(r.change_type),
    fromDepartment: r.from_department,
    toDepartment: r.to_department,
    fromPerson: r.from_person,
    toPerson: r.to_person,
    amount: r.amount,
    allocatedAmount: r.allocated_amount,
    allocationRatio: r.allocation_ratio,
    reason: r.reason,
    status: r.status,
    statusLabel: changeStatusLabel(r.status),
    requestedBy: r.requested_by,
    requestedByName: r.requested_by_name ?? r.requested_by,
    decidedBy: r.decided_by,
    decidedByName: r.decided_by_name ?? null,
    decidedAt: formatDateTime(r.decided_at),
    decisionComment: r.decision_comment,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toInventoryView(r: InventoryRow): InventoryView {
  return {
    id: r.id,
    title: r.title,
    status: r.status,
    statusLabel: inventoryStatusLabel(r.status),
    startedBy: r.started_by,
    startedByName: r.started_by_name ?? r.started_by,
    completedBy: r.completed_by,
    completedByName: r.completed_by_name ?? null,
    completedAt: formatDateTime(r.completed_at),
    remark: r.remark,
    itemCount: r.item_count ?? 0,
    checkedCount: r.checked_count ?? 0,
    mismatchCount: r.mismatch_count ?? 0,
    missingCount: r.missing_count ?? 0,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toInventoryItemView(r: InventoryItemRow): InventoryItemView {
  return {
    id: Number(r.id),
    inventoryId: r.inventory_id,
    assetId: r.asset_id,
    assetCardNo: r.asset_card_no ?? null,
    assetName: r.asset_name ?? null,
    expectedDepartment: r.expected_department,
    actualLocation: r.actual_location,
    result: r.result,
    resultLabel: inventoryItemResultLabel(r.result),
    checkedBy: r.checked_by,
    checkedByName: r.checked_by_name ?? null,
    checkedAt: formatDateTime(r.checked_at),
    remark: r.remark,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toImportBatchView(r: ImportBatchRow): ImportBatchView {
  return {
    id: r.id,
    batchNo: r.batch_no,
    sourceFilename: r.source_filename,
    importMode: r.import_mode,
    importModeLabel: importModeLabel(r.import_mode),
    totalRows: r.total_rows,
    matchedCount: r.matched_count,
    createdCount: r.created_count,
    errorCount: r.error_count,
    status: r.status,
    statusLabel: importBatchStatusLabel(r.status),
    remark: r.remark,
    createdBy: r.created_by,
    createdByName: r.created_by_name ?? r.created_by,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toImportRowView(r: ImportRowRow): ImportRowView {
  return {
    id: Number(r.id),
    batchId: r.batch_id,
    rowNo: r.row_no,
    cardNo: r.card_no,
    assetName: r.asset_name,
    category: r.category,
    categoryLabel: r.category ? assetCategoryLabel(r.category) : '',
    originalValue: r.original_value,
    residualRate: r.residual_rate,
    usefulLifeYears: r.useful_life_years,
    depreciationMethod: r.depreciation_method,
    depreciationMethodLabel: r.depreciation_method ? depreciationMethodLabel(r.depreciation_method) : '',
    startDate: r.start_date,
    usingDepartment: r.using_department,
    responsiblePerson: r.responsible_person,
    status: r.status,
    statusLabel: importRowStatusLabel(r.status),
    matchType: r.match_type,
    matchTypeLabel: importMatchTypeLabel(r.match_type),
    matchedAssetId: r.matched_asset_id,
    matchedAssetCardNo: r.matched_asset_card_no ?? null,
    createdAssetId: r.created_asset_id,
    createdAssetCardNo: r.created_asset_card_no ?? null,
    errorMessage: r.error_message,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toReconciliationView(r: ReconciliationRow): ReconciliationView {
  return {
    id: r.id,
    title: r.title,
    period: r.period,
    status: r.status,
    statusLabel: reconciliationStatusLabel(r.status),
    ledgerCount: r.ledger_count,
    financeCount: r.finance_count,
    ledgerTotal: r.ledger_total,
    financeTotal: r.finance_total,
    difference: r.difference,
    note: r.note,
    createdBy: r.created_by,
    createdByName: r.created_by_name ?? r.created_by,
    closedBy: r.closed_by,
    closedByName: r.closed_by_name ?? null,
    closedAt: formatDateTime(r.closed_at),
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}
