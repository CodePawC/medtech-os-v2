/**
 * non-medical-equipment 模块共享常量：非医设备 7 状态 / 履历动作 / 批次状态 / 变动类型与状态 / 盘点状态与明细结果
 * 的枚举与中文文案；四域命令名（参与幂等 key 哈希前缀）、实体名（审计/outbox）与 ID 前缀。
 * 错误码登记在 shared/errors.ts（NON_MEDICAL_EQUIPMENT_* / LEDGER_INVALID_STATE 等），本模块不修改 errors.ts。
 */
import { ERROR_CODES } from '../../shared/errors.js';

export const NME_ERROR_CODES = {
  NOT_FOUND: ERROR_CODES.NON_MEDICAL_EQUIPMENT_NOT_FOUND,
  BATCH_NOT_FOUND: ERROR_CODES.NON_MEDICAL_EQUIPMENT_BATCH_NOT_FOUND,
  CHANGE_NOT_FOUND: ERROR_CODES.NON_MEDICAL_EQUIPMENT_CHANGE_NOT_FOUND,
  INVENTORY_NOT_FOUND: ERROR_CODES.NON_MEDICAL_EQUIPMENT_INVENTORY_NOT_FOUND,
  INVALID_STATE: ERROR_CODES.LEDGER_INVALID_STATE,
} as const;

// ---- 设备台账 ----

export const NME_STATUSES = ['in_stock', 'in_use', 'idle', 'under_repair', 'borrowed', 'retired', 'disposed'] as const;
export type NmeStatus = (typeof NME_STATUSES)[number];

export const NME_STATUS_LABELS: Record<NmeStatus, string> = {
  in_stock: '在库',
  in_use: '在用',
  idle: '闲置',
  under_repair: '维修中',
  borrowed: '借出',
  retired: '已报废',
  disposed: '已处置',
};

/** 不可再挂盘点/不参与「未处置」快照的状态（与 0016 语义一致：retired/disposed 为已处置）。 */
export const NME_DISPOSED_STATUSES: readonly NmeStatus[] = ['retired', 'disposed'];

export const NME_HISTORY_ACTIONS = ['create', 'update', 'status_change', 'change'] as const;
export type NmeHistoryAction = (typeof NME_HISTORY_ACTIONS)[number];

export const NME_HISTORY_ACTION_LABELS: Record<NmeHistoryAction, string> = {
  create: '新增入库',
  update: '信息更新',
  status_change: '状态变更',
  change: '变动审批',
};

// ---- 验收入库批次 ----

export const NME_BATCH_STATUSES = ['draft', 'completed', 'cancelled'] as const;
export type NmeBatchStatus = (typeof NME_BATCH_STATUSES)[number];

export const NME_BATCH_STATUS_LABELS: Record<NmeBatchStatus, string> = {
  draft: '草稿',
  completed: '已完成',
  cancelled: '已取消',
};

// ---- 设备变动单 ----

export const NME_CHANGE_TYPES = ['transfer', 'assign', 'return', 'repair', 'scrap', 'dispose'] as const;
export type NmeChangeType = (typeof NME_CHANGE_TYPES)[number];

export const NME_CHANGE_TYPE_LABELS: Record<NmeChangeType, string> = {
  transfer: '科室调拨',
  assign: '责任人指派',
  return: '退库归还',
  repair: '送修',
  scrap: '报废',
  dispose: '处置',
};

export const NME_CHANGE_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
export type NmeChangeStatus = (typeof NME_CHANGE_STATUSES)[number];

export const NME_CHANGE_STATUS_LABELS: Record<NmeChangeStatus, string> = {
  pending: '待审批',
  approved: '已批准',
  rejected: '已驳回',
  cancelled: '已取消',
};

/** 变动类型 → 审批通过后设备目标状态（transfer/assign/return 不改状态，仅改归属）。 */
export const NME_CHANGE_TARGET_STATUS: Partial<Record<NmeChangeType, NmeStatus>> = {
  repair: 'under_repair',
  scrap: 'retired',
  dispose: 'disposed',
};

// ---- 盘点单 / 盘点明细 ----

export const NME_INVENTORY_STATUSES = ['draft', 'in_progress', 'completed', 'cancelled'] as const;
export type NmeInventoryStatus = (typeof NME_INVENTORY_STATUSES)[number];

export const NME_INVENTORY_STATUS_LABELS: Record<NmeInventoryStatus, string> = {
  draft: '草稿',
  in_progress: '盘点中',
  completed: '已完成',
  cancelled: '已取消',
};

export const NME_INVENTORY_RESULTS = ['pending', 'matched', 'mismatch', 'missing', 'surplus'] as const;
export type NmeInventoryResult = (typeof NME_INVENTORY_RESULTS)[number];

export const NME_INVENTORY_RESULT_LABELS: Record<NmeInventoryResult, string> = {
  pending: '待盘',
  matched: '相符',
  mismatch: '位置不符',
  missing: '盘亏',
  surplus: '盘盈',
};

/** 差异结果（完成盘点时写审计与 outbox，不直接改设备主表）。 */
export const NME_INVENTORY_DIFF_RESULTS: readonly NmeInventoryResult[] = ['mismatch', 'missing', 'surplus'];

// ---- 四域命令名 / 实体名 / ID 前缀 ----

export const NME_COMMANDS = {
  CREATE: 'non_medical_equipment.create',
  UPDATE: 'non_medical_equipment.update',
  STATUS: 'non_medical_equipment.status',
  BATCH_CREATE: 'non_medical_equipment_batch.create',
  BATCH_COMPLETE: 'non_medical_equipment_batch.complete',
  BATCH_CANCEL: 'non_medical_equipment_batch.cancel',
  BATCH_INTAKE: 'non_medical_equipment_batch.intake',
  CHANGE_CREATE: 'non_medical_equipment_change.create',
  CHANGE_APPROVE: 'non_medical_equipment_change.approve',
  CHANGE_REJECT: 'non_medical_equipment_change.reject',
  CHANGE_CANCEL: 'non_medical_equipment_change.cancel',
  INVENTORY_CREATE: 'non_medical_equipment_inventory.create',
  INVENTORY_START: 'non_medical_equipment_inventory.start',
  INVENTORY_CHECK: 'non_medical_equipment_inventory.check',
  INVENTORY_COMPLETE: 'non_medical_equipment_inventory.complete',
  INVENTORY_CANCEL: 'non_medical_equipment_inventory.cancel',
} as const;

export const NME_ENTITY = 'non_medical_equipment';
export const NME_BATCH_ENTITY = 'non_medical_equipment_batch';
export const NME_CHANGE_ENTITY = 'non_medical_equipment_change';
export const NME_INVENTORY_ENTITY = 'non_medical_equipment_inventory';

export const NME_ID_PREFIX = 'NME-';
export const NME_BATCH_ID_PREFIX = 'NEB-';
export const NME_CHANGE_ID_PREFIX = 'NEC-';
export const NME_INVENTORY_ID_PREFIX = 'NEI-';

/** 资产分类台账类型（0016 asset_categories.ledger_type）。 */
export const NME_LEDGER_TYPE = 'non_medical';
