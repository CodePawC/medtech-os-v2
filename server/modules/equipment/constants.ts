/**
 * equipment 模块共享常量：资产类型 / 设备状态 / 履历动作 的枚举与中文文案；
 * 错误码登记在 shared/errors.ts（EQUIPMENT_NOT_FOUND / EQUIPMENT_READONLY_ASSET）。
 */
import { ERROR_CODES } from '../../shared/errors.js';

export const EQUIPMENT_ERROR_CODES = {
  EQUIPMENT_NOT_FOUND: ERROR_CODES.EQUIPMENT_NOT_FOUND,
  EQUIPMENT_READONLY_ASSET: ERROR_CODES.EQUIPMENT_READONLY_ASSET,
} as const;

export const ASSET_KINDS = ['medical', 'non_medical', 'fixed_asset'] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

export const ASSET_KIND_LABELS: Record<AssetKind, string> = {
  medical: '医疗设备',
  non_medical: '非医疗设备',
  fixed_asset: '固定资产',
};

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

/** 设备台账命令名（参与幂等指纹 key 哈希前缀）。 */
export const EQUIPMENT_COMMANDS = {
  CREATE: 'equipment.create',
  UPDATE: 'equipment.update',
} as const;

export const EQUIPMENT_ENTITY = 'equipment';
export const EQUIPMENT_ID_PREFIX = 'EQ-';
