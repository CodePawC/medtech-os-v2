/**
 * non-medical-equipment API 视图 schema（zod，API 输出契约）：设备台账 / 设备履历 / 入库批次 / 变动单 / 盘点单 / 盘点明细。
 */
import { z } from 'zod';
import { itemEnvelope, listEnvelope } from './schema-common.js';

// ---- 设备台账 ----

export const equipmentViewSchema = z.object({
  id: z.string(),
  assetCode: z.string(),
  name: z.string(),
  categoryId: z.string(),
  categoryName: z.string(),
  departmentId: z.string().nullable(),
  departmentName: z.string().nullable(),
  supplierId: z.string().nullable(),
  supplierName: z.string().nullable(),
  responsibleStaffId: z.string().nullable(),
  responsibleStaffName: z.string().nullable(),
  model: z.string(),
  serialNo: z.string(),
  manufacturer: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  location: z.string(),
  purchaseAmount: z.string().nullable(),
  purchasedAt: z.string().nullable(),
  warrantyUntil: z.string().nullable(),
  intakeBatchId: z.string().nullable(),
  intakeBatchNo: z.string().nullable(),
  remark: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type EquipmentView = z.infer<typeof equipmentViewSchema>;

export const equipmentHistoryItemSchema = z.object({
  id: z.number(),
  equipmentId: z.string(),
  equipmentVersion: z.number(),
  action: z.string(),
  actionLabel: z.string(),
  fromStatus: z.string().nullable(),
  fromStatusLabel: z.string(),
  toStatus: z.string(),
  toStatusLabel: z.string(),
  operatorId: z.string(),
  operatorName: z.string(),
  comment: z.string(),
  decidedAt: z.string(),
});
export type EquipmentHistoryItemView = z.infer<typeof equipmentHistoryItemSchema>;

export const equipmentListResponseSchema = listEnvelope(equipmentViewSchema);
export const equipmentResponseSchema = itemEnvelope(equipmentViewSchema);
export const equipmentHistoryResponseSchema = listEnvelope(equipmentHistoryItemSchema);

// ---- 入库批次 ----

export const batchViewSchema = z.object({
  id: z.string(),
  batchNo: z.string(),
  supplierId: z.string().nullable(),
  supplierName: z.string().nullable(),
  departmentId: z.string().nullable(),
  departmentName: z.string().nullable(),
  intakeDate: z.string(),
  itemCount: z.number(),
  totalAmount: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  remark: z.string(),
  createdBy: z.string(),
  createdByName: z.string().nullable(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type BatchView = z.infer<typeof batchViewSchema>;

export const batchListResponseSchema = listEnvelope(batchViewSchema);
export const batchResponseSchema = itemEnvelope(batchViewSchema);

// ---- 设备变动单 ----

export const changeViewSchema = z.object({
  id: z.string(),
  equipmentId: z.string(),
  equipmentAssetCode: z.string(),
  equipmentName: z.string(),
  changeType: z.string(),
  changeTypeLabel: z.string(),
  fromDepartmentId: z.string().nullable(),
  fromDepartmentName: z.string().nullable(),
  toDepartmentId: z.string().nullable(),
  toDepartmentName: z.string().nullable(),
  fromStaffId: z.string().nullable(),
  fromStaffName: z.string().nullable(),
  toStaffId: z.string().nullable(),
  toStaffName: z.string().nullable(),
  reason: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  requestedBy: z.string(),
  requestedByName: z.string().nullable(),
  decidedBy: z.string().nullable(),
  decidedByName: z.string().nullable(),
  decidedAt: z.string().nullable(),
  decisionComment: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ChangeView = z.infer<typeof changeViewSchema>;

export const changeListResponseSchema = listEnvelope(changeViewSchema);
export const changeResponseSchema = itemEnvelope(changeViewSchema);

// ---- 盘点单 / 盘点明细 ----

export const inventoryViewSchema = z.object({
  id: z.string(),
  title: z.string(),
  departmentId: z.string().nullable(),
  departmentName: z.string().nullable(),
  status: z.string(),
  statusLabel: z.string(),
  startedBy: z.string(),
  startedByName: z.string().nullable(),
  completedBy: z.string().nullable(),
  completedByName: z.string().nullable(),
  completedAt: z.string().nullable(),
  remark: z.string(),
  itemCount: z.number(),
  pendingCount: z.number(),
  matchedCount: z.number(),
  mismatchCount: z.number(),
  missingCount: z.number(),
  surplusCount: z.number(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type InventoryView = z.infer<typeof inventoryViewSchema>;

export const inventoryItemViewSchema = z.object({
  id: z.number(),
  inventoryId: z.string(),
  equipmentId: z.string(),
  equipmentAssetCode: z.string(),
  equipmentName: z.string(),
  expectedDepartmentId: z.string().nullable(),
  expectedDepartmentName: z.string().nullable(),
  actualLocation: z.string(),
  result: z.string(),
  resultLabel: z.string(),
  checkedBy: z.string().nullable(),
  checkedByName: z.string().nullable(),
  checkedAt: z.string().nullable(),
  remark: z.string(),
});
export type InventoryItemView = z.infer<typeof inventoryItemViewSchema>;

export const inventoryDetailResponseSchema = itemEnvelope(
  inventoryViewSchema.extend({ items: z.array(inventoryItemViewSchema) }),
);
export const inventoryListResponseSchema = listEnvelope(inventoryViewSchema);
export const inventoryResponseSchema = itemEnvelope(inventoryViewSchema);
export const inventoryItemResponseSchema = itemEnvelope(inventoryItemViewSchema);
