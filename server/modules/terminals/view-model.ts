/**
 * terminals 视图模型（纯函数，无 SQL）：行 → API 视图（设备/批次/变动单/盘点单/盘点明细）、履历时间线、状态/类型文案、日期金额格式化。
 * 模板只展示预计算值。
 */
import {
  HISTORY_ACTION_LABELS,
  TERMINAL_BATCH_STATUS_LABELS,
  TERMINAL_CHANGE_STATUS_LABELS,
  TERMINAL_CHANGE_TYPE_LABELS,
  TERMINAL_DEVICE_TYPE_LABELS,
  TERMINAL_INVENTORY_RESULT_LABELS,
  TERMINAL_INVENTORY_STATUS_LABELS,
  TERMINAL_STATUS_LABELS,
  type HistoryAction,
  type TerminalBatchStatus,
  type TerminalChangeStatus,
  type TerminalChangeType,
  type TerminalDeviceType,
  type TerminalInventoryResult,
  type TerminalInventoryStatus,
  type TerminalStatus,
} from './constants.js';
import { dateOnly } from './repository-kit.js';
import type { TerminalBatchRow } from './repository-batch.js';
import type { TerminalChangeRow } from './repository-change.js';
import type { TerminalDeviceRow, TerminalHistoryRow } from './repository-device.js';
import type { TerminalInventoryItemRow, TerminalInventoryRow } from './repository-inventory.js';
import type { CsvCell } from '../../shared/csv.js';
import type {
  TerminalBatchView,
  TerminalChangeView,
  TerminalDeviceView,
  TerminalHistoryItemView,
  TerminalInventoryItemView,
  TerminalInventoryView,
} from './schema.js';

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

export function statusLabel(status: string): string {
  return (TERMINAL_STATUS_LABELS as Record<string, string>)[status] ?? status;
}

export function deviceTypeLabel(t: string): string {
  return (TERMINAL_DEVICE_TYPE_LABELS as Record<string, string>)[t] ?? t;
}

export function historyActionLabel(action: string): string {
  return (HISTORY_ACTION_LABELS as Record<string, string>)[action] ?? action;
}

export function batchStatusLabel(status: string): string {
  return (TERMINAL_BATCH_STATUS_LABELS as Record<string, string>)[status] ?? status;
}

export function changeTypeLabel(t: string): string {
  return (TERMINAL_CHANGE_TYPE_LABELS as Record<string, string>)[t] ?? t;
}

export function changeStatusLabel(status: string): string {
  return (TERMINAL_CHANGE_STATUS_LABELS as Record<string, string>)[status] ?? status;
}

export function inventoryStatusLabel(status: string): string {
  return (TERMINAL_INVENTORY_STATUS_LABELS as Record<string, string>)[status] ?? status;
}

export function inventoryResultLabel(result: string): string {
  return (TERMINAL_INVENTORY_RESULT_LABELS as Record<string, string>)[result] ?? result;
}

// ================= CSV 导出列（终端设备台账） =================

/** 终端设备台账 CSV 导出表头（顺序与 terminalCsvRow 一一对应；单元格清洗由 shared/csv 统一处理）。 */
export const TERMINALS_CSV_HEADERS = [
  '资产编码',
  '设备名称',
  '设备分类',
  '设备类型',
  '使用科室',
  '供应商',
  '责任人',
  '状态',
  '主机名',
  'IP 地址',
  'MAC 地址',
  '操作系统',
  '规格',
  '规格型号',
  '序列号',
  '生产厂家',
  '存放位置',
  '采购金额',
  '采购日期',
  '保修截止日期',
  '入库批次号',
  '备注',
  '版本',
  '更新时间',
] as const;

/** 终端设备行 → CSV 单元格（金额无值输出空串；日期 YYYY-MM-DD；状态/设备类型输出中文文案；公式注入清洗由 toCsv/sanitizeCell 负责）。 */
export function terminalCsvRow(r: TerminalDeviceRow): CsvCell[] {
  return [
    r.asset_code,
    r.name,
    r.category_name ?? r.category_id,
    deviceTypeLabel(r.device_type),
    r.department_name ?? '',
    r.supplier_name ?? '',
    r.responsible_staff_name ?? '',
    statusLabel(r.status),
    r.hostname,
    r.ip_address,
    r.mac_address,
    r.os_name,
    r.spec,
    r.model,
    r.serial_no,
    r.manufacturer,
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

export function toTerminalView(r: TerminalDeviceRow): TerminalDeviceView {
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
    deviceType: r.device_type,
    deviceTypeLabel: deviceTypeLabel(r.device_type),
    hostname: r.hostname,
    ipAddress: r.ip_address,
    macAddress: r.mac_address,
    osName: r.os_name,
    spec: r.spec,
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

export function toHistoryView(h: TerminalHistoryRow): TerminalHistoryItemView {
  return {
    id: Number(h.id),
    terminalDeviceId: h.terminal_device_id,
    deviceVersion: h.device_version,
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

export function toBatchView(r: TerminalBatchRow): TerminalBatchView {
  return {
    id: r.id,
    batchNo: r.batch_no,
    supplierId: r.supplier_id,
    supplierName: r.supplier_name ?? null,
    departmentId: r.department_id,
    departmentName: r.department_name ?? null,
    intakeDate: dateOnly(r.intake_date) ?? '',
    itemCount: Number(r.item_count ?? 0),
    totalAmount: r.total_amount,
    status: r.status,
    statusLabel: batchStatusLabel(r.status),
    remark: r.remark,
    createdBy: r.created_by,
    createdByName: r.created_by_name ?? null,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toChangeView(r: TerminalChangeRow): TerminalChangeView {
  return {
    id: r.id,
    deviceId: r.device_id,
    deviceAssetCode: r.device_asset_code ?? null,
    deviceName: r.device_name ?? null,
    changeType: r.change_type,
    changeTypeLabel: changeTypeLabel(r.change_type),
    fromDepartmentId: r.from_department_id,
    fromDepartmentName: r.from_department_name ?? null,
    toDepartmentId: r.to_department_id,
    toDepartmentName: r.to_department_name ?? null,
    fromStaffId: r.from_staff_id,
    fromStaffName: r.from_staff_name ?? null,
    toStaffId: r.to_staff_id,
    toStaffName: r.to_staff_name ?? null,
    reason: r.reason,
    status: r.status,
    statusLabel: changeStatusLabel(r.status),
    requestedBy: r.requested_by,
    requestedByName: r.requested_by_name ?? null,
    decidedBy: r.decided_by,
    decidedByName: r.decided_by_name ?? null,
    decidedAt: r.decided_at ? formatDateTime(r.decided_at) : null,
    decisionComment: r.decision_comment,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toInventoryView(r: TerminalInventoryRow): TerminalInventoryView {
  return {
    id: r.id,
    title: r.title,
    departmentId: r.department_id,
    departmentName: r.department_name ?? null,
    status: r.status,
    statusLabel: inventoryStatusLabel(r.status),
    startedBy: r.started_by,
    startedByName: r.started_by_name ?? null,
    completedBy: r.completed_by,
    completedByName: r.completed_by_name ?? null,
    completedAt: r.completed_at ? formatDateTime(r.completed_at) : null,
    remark: r.remark,
    itemTotal: Number(r.item_total ?? 0),
    itemChecked: Number(r.item_checked ?? 0),
    itemMatched: Number(r.item_matched ?? 0),
    itemMismatch: Number(r.item_mismatch ?? 0),
    itemMissing: Number(r.item_missing ?? 0),
    itemSurplus: Number(r.item_surplus ?? 0),
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toInventoryItemView(r: TerminalInventoryItemRow): TerminalInventoryItemView {
  return {
    id: Number(r.id),
    inventoryId: r.inventory_id,
    deviceId: r.device_id,
    deviceAssetCode: r.device_asset_code ?? null,
    deviceName: r.device_name ?? null,
    deviceTypeLabel: r.device_type ? deviceTypeLabel(r.device_type) : null,
    expectedDepartmentId: r.expected_department_id,
    expectedDepartmentName: r.expected_department_name ?? null,
    actualLocation: r.actual_location,
    result: r.result,
    resultLabel: inventoryResultLabel(r.result),
    checkedBy: r.checked_by,
    checkedByName: r.checked_by_name ?? null,
    checkedAt: r.checked_at ? formatDateTime(r.checked_at) : null,
    remark: r.remark,
  };
}

export type {
  HistoryAction,
  TerminalBatchStatus,
  TerminalChangeStatus,
  TerminalChangeType,
  TerminalDeviceType,
  TerminalInventoryResult,
  TerminalInventoryStatus,
  TerminalStatus,
};
