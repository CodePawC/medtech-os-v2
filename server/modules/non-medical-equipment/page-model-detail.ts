/**
 * non-medical-equipment SSR 详情页视图模型（纯函数，无 SQL）：
 * 设备详情（信息 + 状态变更表单 + 履历）、批次详情（完成/取消动作 + 已挂设备）、
 * 变动单详情（批准/驳回/取消动作）、盘点单详情（开始/完成/取消动作 + 明细登记表单）。
 * 所有可执行动作与只读提示按状态与权限预计算；模板只做展示循环。
 */
import { NME_STATUSES, NME_STATUS_LABELS } from './constants.js';
import type {
  BatchView,
  ChangeView,
  EquipmentHistoryItemView,
  EquipmentView,
  InventoryItemView,
  InventoryView,
} from './schema-views.js';
import {
  batchStatusTone,
  changeStatusTone,
  equipmentStatusTone,
  inventoryStatusTone,
  toEquipmentRowVm,
  toInventoryItemRowVm,
  type EquipmentRowVm,
  type InventoryItemRowVm,
} from './page-model-lists.js';
import { fld, selectOptions, type FormFieldVm, type LinkTabVm } from './page-model.js';
import { buildInventoryItemCheckForm, type InventoryItemCheckFormVm } from './page-model-forms.js';
import { formatMoney } from './view-model.js';

// ---- 设备详情 ----

export interface EquipmentStatusFormVm {
  readonly action: string;
  readonly fields: FormFieldVm[];
  readonly submitLabel: string;
  readonly idempotencyKey: string;
}

export function buildEquipmentStatusForm(equipment: EquipmentView, idempotencyKey: string): EquipmentStatusFormVm {
  return {
    action: `/non-medical-equipment/${equipment.id}/status`,
    fields: [
      fld('status', '目标状态', 'select', equipment.status, {
        required: true,
        options: selectOptions(NME_STATUSES, NME_STATUS_LABELS, equipment.status),
      }),
      fld('comment', '变更说明', 'text', '', { maxLength: 2000, placeholder: '可选；记录到设备履历' }),
    ],
    submitLabel: '提交状态变更',
    idempotencyKey,
  };
}

export interface EquipmentDetailVm {
  readonly equipment: EquipmentView;
  readonly statusTone: string;
  readonly canWrite: boolean;
  readonly editHref: string | null;
  readonly history: readonly EquipmentHistoryItemView[];
  readonly backHref: string;
  readonly purchaseAmountLabel: string;
  readonly tabs: LinkTabVm[];
  readonly statusForm: EquipmentStatusFormVm;
  readonly readOnlyNotice: string | null;
}

export function buildEquipmentDetailVm(
  equipment: EquipmentView,
  history: readonly EquipmentHistoryItemView[],
  canWrite: boolean,
  tabs: LinkTabVm[],
  idempotencyKey: string,
): EquipmentDetailVm {
  return {
    equipment,
    statusTone: equipmentStatusTone(equipment.status),
    canWrite,
    editHref: canWrite ? `/non-medical-equipment/${equipment.id}/edit` : null,
    history,
    backHref: '/non-medical-equipment',
    purchaseAmountLabel: formatMoney(equipment.purchaseAmount),
    tabs,
    statusForm: buildEquipmentStatusForm(equipment, idempotencyKey),
    readOnlyNotice: canWrite ? null : '当前账号仅有只读权限，不能编辑设备或变更状态。',
  };
}

// ---- 入库批次详情 ----

export interface BatchIntakeFormVm {
  readonly action: string;
  readonly expectedVersion: number;
  readonly idempotencyKey: string;
  readonly rowsText: string;
  readonly rowsTextLabel: string;
  readonly hint: string;
  readonly placeholder: string;
  readonly submitLabel: string;
  readonly columnHint: string;
}

export interface BatchDetailVm {
  readonly batch: BatchView;
  readonly statusTone: string;
  readonly canWrite: boolean;
  readonly canComplete: boolean;
  readonly canCancel: boolean;
  readonly completeKey: string;
  readonly cancelKey: string;
  readonly showIntakeForm: boolean;
  readonly intakeForm: BatchIntakeFormVm | null;
  readonly intakeError: string | null;
  readonly itemRows: readonly EquipmentRowVm[];
  readonly backHref: string;
  readonly tabs: LinkTabVm[];
  readonly totalAmountLabel: string;
  readonly readOnlyNotice: string | null;
}

/** 批量入库表单 VM：仅草稿批次且当前用户可写时返回，否则 null（模板据此隐藏表单并提示不可入库）。 */
export function buildBatchIntakeForm(batch: BatchView, canWrite: boolean, keySeed: string): BatchIntakeFormVm | null {
  if (!canWrite || batch.status !== 'draft') return null;
  return {
    action: `/non-medical-equipment/intake-batches/${batch.id}/intake`,
    expectedVersion: batch.version,
    idempotencyKey: `${keySeed}-intake`,
    rowsText: '',
    rowsTextLabel: '设备清单（每行一台设备，英文逗号分隔）',
    hint: '必填列：资产编码, 设备名称, 设备分类编码；可选列依次：规格型号, 采购金额, 序列号, 采购日期, 保修截止日期, 存放位置, 备注',
    placeholder: 'NME-HVAC-101, 中央空调主机, nm_hvac, KFR-120, 120000.50',
    submitLabel: '批量入库',
    columnHint: '示例：NME-HVAC-101, 中央空调主机, nm_hvac, KFR-120, 120000.50\n（一行失败整批回滚，不产生部分数据）',
  };
}

export function buildBatchDetailVm(
  batch: BatchView,
  items: readonly EquipmentView[],
  canWrite: boolean,
  keys: { completeKey: string; cancelKey: string; intakeKey: string },
  tabs: LinkTabVm[],
): BatchDetailVm {
  const isDraft = batch.status === 'draft';
  return {
    batch,
    statusTone: batchStatusTone(batch.status),
    canWrite,
    canComplete: canWrite && isDraft,
    canCancel: canWrite && isDraft,
    completeKey: keys.completeKey,
    cancelKey: keys.cancelKey,
    showIntakeForm: canWrite && isDraft,
    intakeForm: buildBatchIntakeForm(batch, canWrite, keys.intakeKey),
    intakeError: null,
    itemRows: items.map(toEquipmentRowVm),
    backHref: '/non-medical-equipment/intake-batches',
    tabs,
    totalAmountLabel: formatMoney(batch.totalAmount) || '¥0.00',
    readOnlyNotice: canWrite && !isDraft ? '批次已完成或已取消，不可再操作。' : null,
  };
}

// ---- 变动单详情 ----

export interface ChangeDetailVm {
  readonly change: ChangeView;
  readonly statusTone: string;
  readonly canWrite: boolean;
  readonly canDecide: boolean;
  readonly approveKey: string;
  readonly rejectKey: string;
  readonly cancelKey: string;
  readonly approveNoteKey: string;
  readonly rejectNoteKey: string;
  readonly backHref: string;
  readonly tabs: LinkTabVm[];
  readonly equipmentHref: string;
  readonly equipmentLabel: string;
  readonly fromLabel: string;
  readonly toLabel: string;
  readonly readOnlyNotice: string | null;
}

export function buildChangeDetailVm(
  change: ChangeView,
  canWrite: boolean,
  keys: { approveKey: string; rejectKey: string; cancelKey: string; approveNoteKey: string; rejectNoteKey: string },
  tabs: LinkTabVm[],
): ChangeDetailVm {
  const pending = change.status === 'pending';
  const equipmentLabel = change.equipmentAssetCode ? `${change.equipmentAssetCode} · ${change.equipmentName}` : change.equipmentId;
  return {
    change,
    statusTone: changeStatusTone(change.status),
    canWrite,
    canDecide: canWrite && pending,
    approveKey: keys.approveKey,
    rejectKey: keys.rejectKey,
    cancelKey: keys.cancelKey,
    approveNoteKey: keys.approveNoteKey,
    rejectNoteKey: keys.rejectNoteKey,
    backHref: '/non-medical-equipment/changes',
    tabs,
    equipmentHref: `/non-medical-equipment/${change.equipmentId}`,
    equipmentLabel,
    fromLabel: change.fromDepartmentName ?? change.fromStaffName ?? '—',
    toLabel: change.toDepartmentName ?? change.toStaffName ?? '—',
    readOnlyNotice: canWrite && !pending ? '变动单已处理完毕，不可再决策。' : null,
  };
}

// ---- 盘点单详情 ----

export type InventoryItemCheckVm = InventoryItemCheckFormVm & { readonly itemId: number };

export interface InventoryDetailVm {
  readonly inventory: InventoryView;
  readonly statusTone: string;
  readonly canWrite: boolean;
  readonly canStart: boolean;
  readonly canComplete: boolean;
  readonly canCancel: boolean;
  readonly canCheck: boolean;
  readonly startKey: string;
  readonly completeKey: string;
  readonly cancelKey: string;
  readonly items: readonly InventoryItemRowVm[];
  readonly itemForms: readonly InventoryItemCheckVm[];
  readonly backHref: string;
  readonly tabs: LinkTabVm[];
  readonly diffCount: number;
  readonly readOnlyNotice: string | null;
}

export function buildInventoryDetailVm(
  inventory: InventoryView,
  items: readonly InventoryItemView[],
  canWrite: boolean,
  keys: { startKey: string; completeKey: string; cancelKey: string; itemKeys: readonly string[] },
  tabs: LinkTabVm[],
): InventoryDetailVm {
  const isDraft = inventory.status === 'draft';
  const isInProgress = inventory.status === 'in_progress';
  const diffCount = inventory.mismatchCount + inventory.missingCount + inventory.surplusCount;
  const itemForms: InventoryItemCheckVm[] = items.map((it, idx) => ({
    ...buildInventoryItemCheckForm(inventory.id, it, keys.itemKeys[idx] ?? ''),
    itemId: it.id,
  }));
  return {
    inventory,
    statusTone: inventoryStatusTone(inventory.status),
    canWrite,
    canStart: canWrite && isDraft,
    canComplete: canWrite && isInProgress,
    canCancel: canWrite && (isDraft || isInProgress),
    canCheck: canWrite && isInProgress,
    startKey: keys.startKey,
    completeKey: keys.completeKey,
    cancelKey: keys.cancelKey,
    items: items.map(toInventoryItemRowVm),
    itemForms,
    backHref: '/non-medical-equipment/inventories',
    tabs,
    diffCount,
    readOnlyNotice: canWrite && !isDraft && !isInProgress ? '盘点单已结束，仅可查看明细。' : null,
  };
}
