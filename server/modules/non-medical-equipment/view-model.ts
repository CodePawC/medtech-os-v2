/**
 * non-medical-equipment 视图模型（纯函数，无 SQL）：行 → API 视图、履历/批次/变动/盘点/明细视图、
 * 状态/结果/类型/动作中文文案、日期与金额格式化。模板只展示预计算值（蓝图 §3.6）。
 */
import {
  NME_BATCH_STATUS_LABELS,
  NME_CHANGE_STATUS_LABELS,
  NME_CHANGE_TYPE_LABELS,
  NME_HISTORY_ACTION_LABELS,
  NME_INVENTORY_RESULT_LABELS,
  NME_INVENTORY_STATUS_LABELS,
  NME_STATUS_LABELS,
} from './constants.js';
import type { EquipmentHistoryRow, EquipmentRow } from './repository.js';
import type { BatchRow } from './repository-batches.js';
import type { ChangeRow, InventoryItemRow, InventoryRow } from './repository-ledger.js';
import type {
  BatchView,
  ChangeView,
  EquipmentHistoryItemView,
  EquipmentView,
  InventoryItemView,
  InventoryView,
} from './schema-views.js';
import { pgDateString } from './command-helpers.js';
import type { CsvCell } from '../../shared/csv.js';

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;

/** 时间格式化为 Asia/Shanghai 的 YYYY-MM-DD HH:mm（无夏令时，固定 +08:00）。 */
export function formatDateTime(value: Date | string | null | undefined): string {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const shifted = new Date(d.getTime() + SHANGHAI_OFFSET_MS);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${p(shifted.getUTCMonth() + 1)}-${p(shifted.getUTCDate())} ${p(shifted.getUTCHours())}:${p(shifted.getUTCMinutes())}`;
}

/** 日期格式化为 Asia/Shanghai 的 YYYY-MM-DD。 */
export function formatDate(value: Date | string | null | undefined): string {
  const dt = formatDateTime(value);
  return dt ? dt.slice(0, 10) : '';
}

export function formatMoney(value: string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  return `¥${n.toFixed(2)}`;
}

/** 金额字符串归一为 2 位小数（无货币符号；用于详情/列表展示）。 */
export function formatAmount(value: string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '0.00';
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  return n.toFixed(2);
}

export function statusLabel(status: string): string {
  return (NME_STATUS_LABELS as Record<string, string>)[status] ?? status;
}

export function historyActionLabel(action: string): string {
  return (NME_HISTORY_ACTION_LABELS as Record<string, string>)[action] ?? action;
}

export function batchStatusLabel(status: string): string {
  return (NME_BATCH_STATUS_LABELS as Record<string, string>)[status] ?? status;
}

export function changeTypeLabel(t: string): string {
  return (NME_CHANGE_TYPE_LABELS as Record<string, string>)[t] ?? t;
}

export function changeStatusLabel(s: string): string {
  return (NME_CHANGE_STATUS_LABELS as Record<string, string>)[s] ?? s;
}

export function inventoryStatusLabel(s: string): string {
  return (NME_INVENTORY_STATUS_LABELS as Record<string, string>)[s] ?? s;
}

export function inventoryResultLabel(r: string): string {
  return (NME_INVENTORY_RESULT_LABELS as Record<string, string>)[r] ?? r;
}

/** 当前上海日期（YYYY-MM-DD），用于 SSR 新建批次表单默认验收日期。 */
export function shanghaiToday(): string {
  return formatDate(new Date());
}

// ================= CSV 导出列（设备台账） =================

/** 设备台账 CSV 导出表头（顺序与 equipmentCsvRow 一一对应；纯文本，单元格清洗由 shared/csv 统一处理）。 */
export const EQUIPMENT_CSV_HEADERS = [
  '资产编码',
  '设备名称',
  '设备分类',
  '使用科室',
  '供应商',
  '责任人',
  '规格型号',
  '序列号',
  '生产厂家',
  '状态',
  '存放位置',
  '采购金额',
  '采购日期',
  '保修截止日期',
  '入库批次号',
  '备注',
  '版本',
  '更新时间',
] as const;

/** 设备行 → CSV 单元格（金额无值输出空串；日期 YYYY-MM-DD；状态输出中文文案；公式注入清洗由 toCsv/sanitizeCell 负责）。 */
export function equipmentCsvRow(r: EquipmentRow): CsvCell[] {
  return [
    r.asset_code,
    r.name,
    r.category_name ?? r.category_id,
    r.department_name ?? '',
    r.supplier_name ?? '',
    r.responsible_staff_name ?? '',
    r.model,
    r.serial_no,
    r.manufacturer,
    statusLabel(r.status),
    r.location,
    r.purchase_amount ?? '',
    r.purchased_at ? formatDate(r.purchased_at) : '',
    r.warranty_until ? formatDate(r.warranty_until) : '',
    r.intake_batch_no ?? '',
    r.remark,
    r.version,
    formatDateTime(r.updated_at),
  ];
}

export function toEquipmentView(r: EquipmentRow): EquipmentView {
  return {
    id: r.id,
    assetCode: r.asset_code,
    name: r.name,
    categoryId: r.category_id,
    categoryName: r.category_name ?? r.category_id,
    departmentId: r.department_id,
    departmentName: r.department_name ?? null,
    supplierId: r.supplier_id,
    supplierName: r.supplier_name ?? null,
    responsibleStaffId: r.responsible_staff_id,
    responsibleStaffName: r.responsible_staff_name ?? null,
    model: r.model,
    serialNo: r.serial_no,
    manufacturer: r.manufacturer,
    status: r.status,
    statusLabel: statusLabel(r.status),
    location: r.location,
    purchaseAmount: r.purchase_amount,
    purchasedAt: r.purchased_at ? formatDate(r.purchased_at) : null,
    warrantyUntil: r.warranty_until ? formatDate(r.warranty_until) : null,
    intakeBatchId: r.intake_batch_id,
    intakeBatchNo: r.intake_batch_no ?? null,
    remark: r.remark,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toHistoryView(h: EquipmentHistoryRow): EquipmentHistoryItemView {
  return {
    id: Number(h.id),
    equipmentId: h.non_medical_equipment_id,
    equipmentVersion: h.equipment_version,
    action: h.action,
    actionLabel: historyActionLabel(h.action),
    fromStatus: h.from_status,
    fromStatusLabel: h.from_status ? statusLabel(h.from_status) : '',
    toStatus: h.to_status,
    toStatusLabel: statusLabel(h.to_status),
    operatorId: h.operator_id,
    operatorName: h.operator_name,
    comment: h.comment,
    decidedAt: formatDateTime(h.decided_at),
  };
}

export function toBatchView(b: BatchRow): BatchView {
  return {
    id: b.id,
    batchNo: b.batch_no,
    supplierId: b.supplier_id,
    supplierName: b.supplier_name ?? null,
    departmentId: b.department_id,
    departmentName: b.department_name ?? null,
    intakeDate: pgDateString(b.intake_date),
    itemCount: Number(b.item_count),
    totalAmount: b.total_amount,
    status: b.status,
    statusLabel: batchStatusLabel(b.status),
    remark: b.remark,
    createdBy: b.created_by,
    createdByName: b.created_by_name ?? null,
    version: b.version,
    createdAt: formatDateTime(b.created_at),
    updatedAt: formatDateTime(b.updated_at),
  };
}

export function toChangeView(c: ChangeRow): ChangeView {
  return {
    id: c.id,
    equipmentId: c.equipment_id,
    equipmentAssetCode: c.equipment_asset_code ?? '',
    equipmentName: c.equipment_name ?? '',
    changeType: c.change_type,
    changeTypeLabel: changeTypeLabel(c.change_type),
    fromDepartmentId: c.from_department_id,
    fromDepartmentName: c.from_department_name ?? null,
    toDepartmentId: c.to_department_id,
    toDepartmentName: c.to_department_name ?? null,
    fromStaffId: c.from_staff_id,
    fromStaffName: c.from_staff_name ?? null,
    toStaffId: c.to_staff_id,
    toStaffName: c.to_staff_name ?? null,
    reason: c.reason,
    status: c.status,
    statusLabel: changeStatusLabel(c.status),
    requestedBy: c.requested_by,
    requestedByName: c.requested_by_name ?? null,
    decidedBy: c.decided_by,
    decidedByName: c.decided_by_name ?? null,
    decidedAt: c.decided_at ? formatDateTime(c.decided_at) : null,
    decisionComment: c.decision_comment,
    version: c.version,
    createdAt: formatDateTime(c.created_at),
    updatedAt: formatDateTime(c.updated_at),
  };
}

export function toInventoryView(i: InventoryRow): InventoryView {
  return {
    id: i.id,
    title: i.title,
    departmentId: i.department_id,
    departmentName: i.department_name ?? null,
    status: i.status,
    statusLabel: inventoryStatusLabel(i.status),
    startedBy: i.started_by,
    startedByName: i.started_by_name ?? null,
    completedBy: i.completed_by,
    completedByName: i.completed_by_name ?? null,
    completedAt: i.completed_at ? formatDateTime(i.completed_at) : null,
    remark: i.remark,
    itemCount: Number(i.item_count ?? 0),
    pendingCount: Number(i.pending_count ?? 0),
    matchedCount: Number(i.matched_count ?? 0),
    mismatchCount: Number(i.mismatch_count ?? 0),
    missingCount: Number(i.missing_count ?? 0),
    surplusCount: Number(i.surplus_count ?? 0),
    version: i.version,
    createdAt: formatDateTime(i.created_at),
    updatedAt: formatDateTime(i.updated_at),
  };
}

export function toInventoryItemView(it: InventoryItemRow): InventoryItemView {
  return {
    id: Number(it.id),
    inventoryId: it.inventory_id,
    equipmentId: it.equipment_id,
    equipmentAssetCode: it.equipment_asset_code ?? '',
    equipmentName: it.equipment_name ?? '',
    expectedDepartmentId: it.expected_department_id,
    expectedDepartmentName: it.expected_department_name ?? null,
    actualLocation: it.actual_location,
    result: it.result,
    resultLabel: inventoryResultLabel(it.result),
    checkedBy: it.checked_by,
    checkedByName: it.checked_by_name ?? null,
    checkedAt: it.checked_at ? formatDateTime(it.checked_at) : null,
    remark: it.remark,
  };
}
