/**
 * fixed-assets API 视图契约（zod）：固定资产卡片/履历/折旧/变更/盘点/导入/对账视图与响应信封。
 * 金额一律字符串（NUMERIC(14,2)），日期 YYYY-MM-DD，时间 YYYY-MM-DD HH:mm（Asia/Shanghai）。
 */
import { z } from 'zod';
import { itemEnvelope, listEnvelope, okEnvelope } from './schema-common.js';

export const assetViewSchema = z.object({
  id: z.string(),
  cardNo: z.string(),
  name: z.string(),
  category: z.string(),
  categoryLabel: z.string(),
  originalValue: z.string(),
  residualRate: z.string(),
  usefulLifeYears: z.number(),
  depreciationMethod: z.string(),
  depreciationMethodLabel: z.string(),
  accumulatedDepreciation: z.string(),
  netBookValue: z.string(),
  startDate: z.string(),
  usingDepartment: z.string(),
  responsiblePerson: z.string(),
  equipmentId: z.string().nullable(),
  equipmentName: z.string().nullable(),
  status: z.string(),
  statusLabel: z.string(),
  remark: z.string(),
  createdBy: z.string(),
  createdByName: z.string(),
  version: z.number(),
  entryCount: z.number(),
  lastPeriod: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AssetView = z.infer<typeof assetViewSchema>;

export const historyViewSchema = z.object({
  id: z.number(),
  assetId: z.string(),
  assetVersion: z.number(),
  action: z.string(),
  actionLabel: z.string(),
  fromStatus: z.string().nullable(),
  fromStatusLabel: z.string().nullable(),
  toStatus: z.string(),
  toStatusLabel: z.string(),
  operatorId: z.string(),
  operatorName: z.string(),
  comment: z.string(),
  decidedAt: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type HistoryView = z.infer<typeof historyViewSchema>;

export const depreciationViewSchema = z.object({
  id: z.string(),
  assetId: z.string(),
  assetName: z.string().nullable(),
  assetCardNo: z.string().nullable(),
  period: z.string(),
  method: z.string(),
  methodLabel: z.string(),
  amount: z.string(),
  accumulatedAfter: z.string(),
  netValueAfter: z.string(),
  note: z.string(),
  createdBy: z.string(),
  createdByName: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type DepreciationView = z.infer<typeof depreciationViewSchema>;

export const changeViewSchema = z.object({
  id: z.string(),
  assetId: z.string(),
  assetCardNo: z.string().nullable(),
  assetName: z.string().nullable(),
  targetAssetId: z.string().nullable(),
  targetCardNo: z.string().nullable(),
  targetName: z.string().nullable(),
  changeType: z.string(),
  changeTypeLabel: z.string(),
  fromDepartment: z.string(),
  toDepartment: z.string(),
  fromPerson: z.string(),
  toPerson: z.string(),
  amount: z.string(),
  allocatedAmount: z.string(),
  allocationRatio: z.string(),
  reason: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  requestedBy: z.string(),
  requestedByName: z.string(),
  decidedBy: z.string().nullable(),
  decidedByName: z.string().nullable(),
  decidedAt: z.string(),
  decisionComment: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ChangeView = z.infer<typeof changeViewSchema>;

export const inventoryViewSchema = z.object({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  startedBy: z.string(),
  startedByName: z.string(),
  completedBy: z.string().nullable(),
  completedByName: z.string().nullable(),
  completedAt: z.string(),
  remark: z.string(),
  itemCount: z.number(),
  checkedCount: z.number(),
  mismatchCount: z.number(),
  missingCount: z.number(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type InventoryView = z.infer<typeof inventoryViewSchema>;

export const inventoryItemViewSchema = z.object({
  id: z.number(),
  inventoryId: z.string(),
  assetId: z.string(),
  assetCardNo: z.string().nullable(),
  assetName: z.string().nullable(),
  expectedDepartment: z.string(),
  actualLocation: z.string(),
  result: z.string(),
  resultLabel: z.string(),
  checkedBy: z.string().nullable(),
  checkedByName: z.string().nullable(),
  checkedAt: z.string(),
  remark: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type InventoryItemView = z.infer<typeof inventoryItemViewSchema>;

export const importBatchViewSchema = z.object({
  id: z.string(),
  batchNo: z.string(),
  sourceFilename: z.string(),
  importMode: z.string(),
  importModeLabel: z.string(),
  totalRows: z.number(),
  matchedCount: z.number(),
  createdCount: z.number(),
  errorCount: z.number(),
  status: z.string(),
  statusLabel: z.string(),
  remark: z.string(),
  createdBy: z.string(),
  createdByName: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ImportBatchView = z.infer<typeof importBatchViewSchema>;

export const importRowViewSchema = z.object({
  id: z.number(),
  batchId: z.string(),
  rowNo: z.number(),
  cardNo: z.string(),
  assetName: z.string(),
  category: z.string().nullable(),
  categoryLabel: z.string(),
  originalValue: z.string().nullable(),
  residualRate: z.string().nullable(),
  usefulLifeYears: z.number().nullable(),
  depreciationMethod: z.string().nullable(),
  depreciationMethodLabel: z.string(),
  startDate: z.string().nullable(),
  usingDepartment: z.string(),
  responsiblePerson: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  matchType: z.string(),
  matchTypeLabel: z.string(),
  matchedAssetId: z.string().nullable(),
  matchedAssetCardNo: z.string().nullable(),
  createdAssetId: z.string().nullable(),
  createdAssetCardNo: z.string().nullable(),
  errorMessage: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ImportRowView = z.infer<typeof importRowViewSchema>;

export const reconciliationViewSchema = z.object({
  id: z.string(),
  title: z.string(),
  period: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  ledgerCount: z.number(),
  financeCount: z.number(),
  ledgerTotal: z.string(),
  financeTotal: z.string(),
  difference: z.string(),
  note: z.string(),
  createdBy: z.string(),
  createdByName: z.string(),
  closedBy: z.string().nullable(),
  closedByName: z.string().nullable(),
  closedAt: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ReconciliationView = z.infer<typeof reconciliationViewSchema>;

export const assetListResponseSchema = listEnvelope(assetViewSchema);
export const assetResponseSchema = itemEnvelope(assetViewSchema);
export const assetDetailResponseSchema = okEnvelope(z.object({ item: assetViewSchema, entries: z.array(depreciationViewSchema) }));
export const historyListResponseSchema = okEnvelope(z.object({ items: z.array(historyViewSchema) }));
export const depreciationListResponseSchema = listEnvelope(depreciationViewSchema);
export const depreciationResponseSchema = itemEnvelope(depreciationViewSchema);
export const changeListResponseSchema = listEnvelope(changeViewSchema);
export const changeResponseSchema = itemEnvelope(changeViewSchema);
export const inventoryListResponseSchema = listEnvelope(inventoryViewSchema);
export const inventoryResponseSchema = itemEnvelope(inventoryViewSchema);
export const inventoryDetailResponseSchema = okEnvelope(z.object({ item: inventoryViewSchema, items: z.array(inventoryItemViewSchema) }));
export const inventoryItemResponseSchema = itemEnvelope(inventoryItemViewSchema);
export const importBatchListResponseSchema = listEnvelope(importBatchViewSchema);
export const importBatchResponseSchema = itemEnvelope(importBatchViewSchema);
export const importBatchDetailResponseSchema = okEnvelope(z.object({ item: importBatchViewSchema, rows: z.array(importRowViewSchema) }));
export const reconciliationListResponseSchema = listEnvelope(reconciliationViewSchema);
export const reconciliationResponseSchema = itemEnvelope(reconciliationViewSchema);

/** 批量计提折旧单卡结果（API 与 SSR 结果页共用）。 */
export const batchDepreciateItemSchema = z.object({
  assetId: z.string(),
  cardNo: z.string(),
  name: z.string(),
  outcome: z.enum(['accrued', 'skipped']),
  reason: z.string(),
  amount: z.string(),
  accumulatedAfter: z.string(),
  netValueAfter: z.string(),
});
export type BatchDepreciateItem = z.infer<typeof batchDepreciateItemSchema>;

export const batchDepreciateResultSchema = z.object({
  period: z.string(),
  total: z.number(),
  accrued: z.number(),
  skipped: z.number(),
  items: z.array(batchDepreciateItemSchema),
});
export type BatchDepreciateResult = z.infer<typeof batchDepreciateResultSchema>;

export const batchDepreciateResponseSchema = itemEnvelope(batchDepreciateResultSchema);
