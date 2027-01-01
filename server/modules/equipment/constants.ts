/**
 * equipment 模块共享常量：设备状态 / 履历动作 / 入库批次状态 的枚举与中文文案；
 * 错误码登记在 shared/errors.ts（EQUIPMENT_NOT_FOUND；EQUIPMENT_READONLY_ASSET 保留但 0016 起不再抛出；
 * 入库批次使用 MEDICAL_EQUIPMENT_BATCH_NOT_FOUND 与 LEDGER_INVALID_STATE）。
 * 0016 起医械台账独立为 medical_equipment（id 前缀 EQ-），入库批次独立为 medical_equipment_intake_batches（MEB-）。
 */
import { ERROR_CODES } from '../../shared/errors.js';

export const EQUIPMENT_ERROR_CODES = {
  EQUIPMENT_NOT_FOUND: ERROR_CODES.EQUIPMENT_NOT_FOUND,
  EQUIPMENT_READONLY_ASSET: ERROR_CODES.EQUIPMENT_READONLY_ASSET,
  MEDICAL_EQUIPMENT_BATCH_NOT_FOUND: ERROR_CODES.MEDICAL_EQUIPMENT_BATCH_NOT_FOUND,
  LEDGER_INVALID_STATE: ERROR_CODES.LEDGER_INVALID_STATE,
} as const;

export const EQUIPMENT_STATUSES = ['in_stock', 'in_use', 'under_repair', 'retired', 'borrowed'] as const;
export type EquipmentStatus = (typeof EQUIPMENT_STATUSES)[number];

export const EQUIPMENT_STATUS_LABELS: Record<EquipmentStatus, string> = {
  in_stock: '在库',
  in_use: '在用',
  under_repair: '维修中',
  retired: '已报废',
  borrowed: '借出',
};

export const HISTORY_ACTIONS = ['create', 'update', 'status_change'] as const;
export type HistoryAction = (typeof HISTORY_ACTIONS)[number];

export const HISTORY_ACTION_LABELS: Record<HistoryAction, string> = {
  create: '新增入库',
  update: '信息更新',
  status_change: '状态变更',
};

/** 入库批次状态（0016 CHECK：draft / completed / cancelled）。 */
export const BATCH_STATUSES = ['draft', 'completed', 'cancelled'] as const;
export type BatchStatus = (typeof BATCH_STATUSES)[number];

export const BATCH_STATUS_LABELS: Record<BatchStatus, string> = {
  draft: '草稿',
  completed: '已完成',
  cancelled: '已取消',
};

/** 设备台账命令名（参与幂等指纹 key 哈希前缀）。 */
export const EQUIPMENT_COMMANDS = {
  CREATE: 'equipment.create',
  UPDATE: 'equipment.update',
} as const;

/** 入库批次命令名（参与幂等指纹 key 哈希前缀）。 */
export const BATCH_COMMANDS = {
  CREATE: 'medical_equipment_batch.create',
  COMPLETE: 'medical_equipment_batch.complete',
  CANCEL: 'medical_equipment_batch.cancel',
  INTAKE: 'medical_equipment_batch.intake',
} as const;

export const EQUIPMENT_ENTITY = 'equipment';
export const EQUIPMENT_ID_PREFIX = 'EQ-';

export const BATCH_ENTITY = 'medical_equipment_batch';
export const BATCH_ID_PREFIX = 'MEB-';
