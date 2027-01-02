/**
 * terminals 模块共享常量：终端设备 / 验收入库批次 / 变动单 / 盘点单 的枚举、中文文案、命令名与实体名。
 * 表结构以 0016_asset_ledgers.ts 为准（terminal_* 7 表）；错误码登记在 shared/errors.ts。
 */
import { ERROR_CODES } from '../../shared/errors.js';

export const TERMINALS_ERROR_CODES = {
  TERMINAL_NOT_FOUND: ERROR_CODES.TERMINAL_NOT_FOUND,
  TERMINAL_CHANGE_NOT_FOUND: ERROR_CODES.TERMINAL_CHANGE_NOT_FOUND,
  TERMINAL_INVENTORY_NOT_FOUND: ERROR_CODES.TERMINAL_INVENTORY_NOT_FOUND,
  TERMINAL_BATCH_NOT_FOUND: ERROR_CODES.TERMINAL_BATCH_NOT_FOUND,
  LEDGER_INVALID_STATE: ERROR_CODES.LEDGER_INVALID_STATE,
  CONFLICT: ERROR_CODES.CONFLICT,
  VERSION_CONFLICT: ERROR_CODES.VERSION_CONFLICT,
  VALIDATION_ERROR: ERROR_CODES.VALIDATION_ERROR,
} as const;

export const TERMINAL_STATUSES = ['in_stock', 'in_use', 'idle', 'under_repair', 'borrowed', 'retired', 'disposed'] as const;
export type TerminalStatus = (typeof TERMINAL_STATUSES)[number];
export const TERMINAL_STATUS_LABELS: Record<TerminalStatus, string> = {
  in_stock: '在库',
  in_use: '在用',
  idle: '闲置',
  under_repair: '维修中',
  borrowed: '借出',
  retired: '已报废',
  disposed: '已处置',
};

export const TERMINAL_DEVICE_TYPES = ['desktop', 'laptop', 'printer', 'pda', 'network', 'other'] as const;
export type TerminalDeviceType = (typeof TERMINAL_DEVICE_TYPES)[number];
export const TERMINAL_DEVICE_TYPE_LABELS: Record<TerminalDeviceType, string> = {
  desktop: '台式电脑',
  laptop: '笔记本',
  printer: '打印机/外设',
  pda: 'PDA 终端',
  network: '网络设备',
  other: '其他终端',
};

export const HISTORY_ACTIONS = ['create', 'update', 'status_change', 'change'] as const;
export type HistoryAction = (typeof HISTORY_ACTIONS)[number];
export const HISTORY_ACTION_LABELS: Record<HistoryAction, string> = {
  create: '新增入库',
  update: '信息更新',
  status_change: '状态变更',
  change: '变更单执行',
};

export const TERMINAL_CHANGE_TYPES = ['transfer', 'assign', 'return', 'repair', 'scrap', 'dispose'] as const;
export type TerminalChangeType = (typeof TERMINAL_CHANGE_TYPES)[number];
export const TERMINAL_CHANGE_TYPE_LABELS: Record<TerminalChangeType, string> = {
  transfer: '科室调拨',
  assign: '指派责任人',
  return: '退还/回收',
  repair: '送修',
  scrap: '报废',
  dispose: '处置',
};

export const TERMINAL_CHANGE_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
export type TerminalChangeStatus = (typeof TERMINAL_CHANGE_STATUSES)[number];
export const TERMINAL_CHANGE_STATUS_LABELS: Record<TerminalChangeStatus, string> = {
  pending: '待审批',
  approved: '已批准',
  rejected: '已驳回',
  cancelled: '已取消',
};

export const TERMINAL_BATCH_STATUSES = ['draft', 'completed', 'cancelled'] as const;
export type TerminalBatchStatus = (typeof TERMINAL_BATCH_STATUSES)[number];
export const TERMINAL_BATCH_STATUS_LABELS: Record<TerminalBatchStatus, string> = {
  draft: '草稿',
  completed: '已完成',
  cancelled: '已取消',
};

export const TERMINAL_INVENTORY_STATUSES = ['draft', 'in_progress', 'completed', 'cancelled'] as const;
export type TerminalInventoryStatus = (typeof TERMINAL_INVENTORY_STATUSES)[number];
export const TERMINAL_INVENTORY_STATUS_LABELS: Record<TerminalInventoryStatus, string> = {
  draft: '草稿',
  in_progress: '盘点中',
  completed: '已完成',
  cancelled: '已取消',
};

export const TERMINAL_INVENTORY_RESULTS = ['pending', 'matched', 'mismatch', 'missing', 'surplus'] as const;
export type TerminalInventoryResult = (typeof TERMINAL_INVENTORY_RESULTS)[number];
export const TERMINAL_INVENTORY_RESULT_LABELS: Record<TerminalInventoryResult, string> = {
  pending: '待盘点',
  matched: '账实相符',
  mismatch: '位置不符',
  missing: '盘亏',
  surplus: '盘盈',
};

/** 终端台账命令名（参与幂等指纹 key 哈希前缀）。 */
export const TERMINAL_COMMANDS = {
  CREATE: 'terminal.create',
  UPDATE: 'terminal.update',
  STATUS_CHANGE: 'terminal.status_change',
  BATCH_CREATE: 'terminal_batch.create',
  BATCH_COMPLETE: 'terminal_batch.complete',
  BATCH_CANCEL: 'terminal_batch.cancel',
  BATCH_INTAKE: 'terminal_batch.intake',
  CHANGE_CREATE: 'terminal_change.create',
  CHANGE_APPROVE: 'terminal_change.approve',
  CHANGE_REJECT: 'terminal_change.reject',
  CHANGE_CANCEL: 'terminal_change.cancel',
  INVENTORY_CREATE: 'terminal_inventory.create',
  INVENTORY_START: 'terminal_inventory.start',
  INVENTORY_UPDATE_ITEM: 'terminal_inventory.update_item',
  INVENTORY_COMPLETE: 'terminal_inventory.complete',
  INVENTORY_CANCEL: 'terminal_inventory.cancel',
} as const;

export const TERMINAL_ENTITY = 'terminal_device';
export const TERMINAL_BATCH_ENTITY = 'terminal_intake_batch';
export const TERMINAL_CHANGE_ENTITY = 'terminal_change';
export const TERMINAL_INVENTORY_ENTITY = 'terminal_inventory';

export const TERMINAL_ID_PREFIX = 'TRM-';
export const TERMINAL_BATCH_ID_PREFIX = 'TEB-';
export const TERMINAL_CHANGE_ID_PREFIX = 'TEC-';
export const TERMINAL_INVENTORY_ID_PREFIX = 'TEI-';

/** 盘点/变动状态流转：仅这些状态允许被取消。 */
export const CHANGE_CANCELLABLE: readonly TerminalChangeStatus[] = ['pending'];
export const INVENTORY_CANCELLABLE: readonly TerminalInventoryStatus[] = ['draft', 'in_progress'];
