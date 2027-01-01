/**
 * non-medical-equipment SSR 列表卡片行视图模型（纯函数，无 SQL）：
 * 设备 / 入库批次 / 变动单 / 盘点单 / 盘点明细 的卡片行 VM 与状态色调映射。
 * 模板只做展示循环；状态色调仅使用 tokens.css 既有 badge-ok/warn/danger/muted。
 */
import type {
  BatchView,
  ChangeView,
  EquipmentView,
  InventoryItemView,
  InventoryView,
} from './schema-views.js';
import { formatMoney } from './view-model.js';

export function equipmentStatusTone(status: string): 'ok' | 'warn' | 'muted' {
  if (status === 'in_stock' || status === 'in_use') return 'ok';
  if (status === 'under_repair' || status === 'borrowed') return 'warn';
  return 'muted';
}

export function batchStatusTone(status: string): 'ok' | 'warn' | 'muted' {
  if (status === 'completed') return 'ok';
  if (status === 'draft') return 'warn';
  return 'muted';
}

export function changeStatusTone(status: string): 'ok' | 'warn' | 'danger' | 'muted' {
  if (status === 'approved') return 'ok';
  if (status === 'pending') return 'warn';
  if (status === 'rejected') return 'danger';
  return 'muted';
}

export function inventoryStatusTone(status: string): 'ok' | 'warn' | 'muted' {
  if (status === 'completed') return 'ok';
  if (status === 'in_progress') return 'warn';
  return 'muted';
}

export function inventoryResultTone(result: string): 'ok' | 'warn' | 'danger' | 'muted' {
  if (result === 'matched') return 'ok';
  if (result === 'missing') return 'danger';
  if (result === 'mismatch' || result === 'surplus') return 'warn';
  return 'muted';
}

export interface EquipmentRowVm {
  readonly id: string;
  readonly assetCode: string;
  readonly name: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly categoryName: string;
  readonly departmentName: string;
  readonly location: string;
  readonly model: string;
  readonly version: number;
  readonly detailHref: string;
  readonly editHref: string;
}

export function toEquipmentRowVm(v: EquipmentView): EquipmentRowVm {
  return {
    id: v.id,
    assetCode: v.assetCode,
    name: v.name,
    statusLabel: v.statusLabel,
    statusTone: equipmentStatusTone(v.status),
    categoryName: v.categoryName,
    departmentName: v.departmentName ?? '—',
    location: v.location ? v.location : '—',
    model: v.model ? v.model : '—',
    version: v.version,
    detailHref: `/non-medical-equipment/${v.id}`,
    editHref: `/non-medical-equipment/${v.id}/edit`,
  };
}

export interface BatchRowVm {
  readonly id: string;
  readonly batchNo: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly supplierName: string;
  readonly departmentName: string;
  readonly intakeDate: string;
  readonly itemCount: number;
  readonly totalAmountLabel: string;
  readonly version: number;
  readonly detailHref: string;
}

export function toBatchRowVm(v: BatchView): BatchRowVm {
  return {
    id: v.id,
    batchNo: v.batchNo,
    statusLabel: v.statusLabel,
    statusTone: batchStatusTone(v.status),
    supplierName: v.supplierName ?? '—',
    departmentName: v.departmentName ?? '—',
    intakeDate: v.intakeDate,
    itemCount: v.itemCount,
    totalAmountLabel: formatMoney(v.totalAmount) || '¥0.00',
    version: v.version,
    detailHref: `/non-medical-equipment/intake-batches/${v.id}`,
  };
}

export interface ChangeRowVm {
  readonly id: string;
  readonly equipmentLabel: string;
  readonly changeTypeLabel: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly fromLabel: string;
  readonly toLabel: string;
  readonly reason: string;
  readonly requestedByName: string;
  readonly createdAt: string;
  readonly detailHref: string;
}

export function toChangeRowVm(v: ChangeView): ChangeRowVm {
  const equipmentLabel = v.equipmentAssetCode ? `${v.equipmentAssetCode} · ${v.equipmentName}` : v.equipmentId;
  const fromLabel = v.fromDepartmentName ?? v.fromStaffName ?? '—';
  const toLabel = v.toDepartmentName ?? v.toStaffName ?? '—';
  return {
    id: v.id,
    equipmentLabel,
    changeTypeLabel: v.changeTypeLabel,
    statusLabel: v.statusLabel,
    statusTone: changeStatusTone(v.status),
    fromLabel,
    toLabel,
    reason: v.reason,
    requestedByName: v.requestedByName ?? v.requestedBy,
    createdAt: v.createdAt,
    detailHref: `/non-medical-equipment/changes/${v.id}`,
  };
}

export interface InventoryRowVm {
  readonly id: string;
  readonly title: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly departmentName: string;
  readonly itemCount: number;
  readonly pendingCount: number;
  readonly diffCount: number;
  readonly startedByName: string;
  readonly updatedAt: string;
  readonly detailHref: string;
}

export function toInventoryRowVm(v: InventoryView): InventoryRowVm {
  return {
    id: v.id,
    title: v.title,
    statusLabel: v.statusLabel,
    statusTone: inventoryStatusTone(v.status),
    departmentName: v.departmentName ?? '全部未处置设备',
    itemCount: v.itemCount,
    pendingCount: v.pendingCount,
    diffCount: v.mismatchCount + v.missingCount + v.surplusCount,
    startedByName: v.startedByName ?? v.startedBy,
    updatedAt: v.updatedAt,
    detailHref: `/non-medical-equipment/inventories/${v.id}`,
  };
}

export interface InventoryItemRowVm {
  readonly id: number;
  readonly equipmentId: string;
  readonly equipmentLabel: string;
  readonly expectedDepartmentName: string;
  readonly actualLocation: string;
  readonly resultLabel: string;
  readonly resultTone: string;
  readonly checkedByName: string;
  readonly checkedAt: string;
  readonly remark: string;
  readonly equipmentHref: string;
}

export function toInventoryItemRowVm(it: InventoryItemView): InventoryItemRowVm {
  return {
    id: it.id,
    equipmentId: it.equipmentId,
    equipmentLabel: it.equipmentAssetCode ? `${it.equipmentAssetCode} · ${it.equipmentName}` : it.equipmentId,
    expectedDepartmentName: it.expectedDepartmentName ?? '—',
    actualLocation: it.actualLocation ? it.actualLocation : '—',
    resultLabel: it.resultLabel,
    resultTone: inventoryResultTone(it.result),
    checkedByName: it.checkedByName ?? '—',
    checkedAt: it.checkedAt ? it.checkedAt : '—',
    remark: it.remark ? it.remark : '—',
    equipmentHref: `/non-medical-equipment/${it.equipmentId}`,
  };
}
