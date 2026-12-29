/**
 * equipment 视图模型（纯函数，无 SQL）：行 → API 视图、履历时间线、状态/资产类型文案、日期与金额格式化。
 * 模板只展示预计算值（蓝图 §3.6）。
 */
import {
  ASSET_KIND_LABELS,
  EQUIPMENT_STATUS_LABELS,
  HISTORY_ACTION_LABELS,
  type AssetKind,
  type EquipmentStatus,
  type HistoryAction,
} from './constants.js';
import type { EquipmentHistoryRow, EquipmentRow } from './repository.js';
import type { EquipmentHistoryItemView, EquipmentView } from './schema.js';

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

export function assetKindLabel(kind: string): string {
  return (ASSET_KIND_LABELS as Record<string, string>)[kind] ?? kind;
}

export function statusLabel(status: string): string {
  return (EQUIPMENT_STATUS_LABELS as Record<string, string>)[status] ?? status;
}

export function historyActionLabel(action: string): string {
  return (HISTORY_ACTION_LABELS as Record<string, string>)[action] ?? action;
}

/** 只有医疗设备可写；非医疗设备/固定资产只读。 */
export function isReadOnlyKind(kind: string): boolean {
  return (kind as AssetKind) !== 'medical';
}

export function toEquipmentView(r: EquipmentRow): EquipmentView {
  return {
    id: r.id,
    assetCode: r.asset_code,
    name: r.name,
    assetKind: r.asset_kind,
    assetKindLabel: assetKindLabel(r.asset_kind),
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
    remark: r.remark,
    version: r.version,
    readOnly: isReadOnlyKind(r.asset_kind),
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toHistoryView(h: EquipmentHistoryRow): EquipmentHistoryItemView {
  return {
    id: Number(h.id),
    equipmentId: h.equipment_id,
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

export type { AssetKind, EquipmentStatus, HistoryAction };
