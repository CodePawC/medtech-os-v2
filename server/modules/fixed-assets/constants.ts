/**
 * fixed-assets 模块共享常量：固定资产卡片分类/状态/折旧方法、履历动作、变更/盘点/导入/对账枚举与中文文案；
 * 错误码复用 shared/errors.ts（卡片 63/64，扩展 84–87）。
 */
import { ERROR_CODES } from '../../shared/errors.js';

export const FIXED_ASSET_ERROR_CODES = {
  ASSET_NOT_FOUND: ERROR_CODES.FINANCE_ASSET_NOT_FOUND,
  DEPRECIATION_NOT_FOUND: ERROR_CODES.FINANCE_DEPRECIATION_NOT_FOUND,
  CHANGE_NOT_FOUND: ERROR_CODES.FIXED_ASSET_CHANGE_NOT_FOUND,
  INVENTORY_NOT_FOUND: ERROR_CODES.FIXED_ASSET_INVENTORY_NOT_FOUND,
  IMPORT_BATCH_NOT_FOUND: ERROR_CODES.FIXED_ASSET_IMPORT_BATCH_NOT_FOUND,
  RECONCILIATION_NOT_FOUND: ERROR_CODES.FIXED_ASSET_RECONCILIATION_NOT_FOUND,
} as const;

export const ASSET_CATEGORIES = ['medical_equipment', 'general_equipment', 'furniture', 'vehicle', 'software', 'other'] as const;
export type AssetCategory = (typeof ASSET_CATEGORIES)[number];
export const ASSET_CATEGORY_LABELS: Record<AssetCategory, string> = {
  medical_equipment: '医疗设备',
  general_equipment: '通用设备',
  furniture: '家具',
  vehicle: '车辆',
  software: '软件',
  other: '其他',
};

export const DEPRECIATION_METHODS = ['straight_line', 'double_declining'] as const;
export type DepreciationMethod = (typeof DEPRECIATION_METHODS)[number];
export const DEPRECIATION_METHOD_LABELS: Record<DepreciationMethod, string> = {
  straight_line: '年限平均法',
  double_declining: '双倍余额递减法',
};

export const ASSET_STATUSES = ['in_use', 'idle', 'pending_scrap', 'disposed'] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number];
export const ASSET_STATUS_LABELS: Record<AssetStatus, string> = {
  in_use: '在用',
  idle: '闲置',
  pending_scrap: '待报废',
  disposed: '已处置',
};

/** 履历动作（finance_fixed_asset_history.action 枚举）。 */
export const HISTORY_ACTIONS = ['create', 'update', 'status_change', 'change', 'depreciation', 'disposal', 'split', 'merge', 'import'] as const;
export type HistoryAction = (typeof HISTORY_ACTIONS)[number];
export const HISTORY_ACTION_LABELS: Record<HistoryAction, string> = {
  create: '新建',
  update: '编辑',
  status_change: '状态变更',
  change: '变更',
  depreciation: '计提折旧',
  disposal: '处置',
  split: '拆分',
  merge: '合并',
  import: '导入',
};

export const CHANGE_TYPES = ['transfer', 'split', 'merge', 'append', 'dispose', 'revalue', 'adjust'] as const;
export type ChangeType = (typeof CHANGE_TYPES)[number];
export const CHANGE_TYPE_LABELS: Record<ChangeType, string> = {
  transfer: '调拨',
  split: '拆分',
  merge: '合并',
  append: '追加原值',
  dispose: '处置',
  revalue: '重估原值',
  adjust: '信息调整',
};

export const CHANGE_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
export type ChangeStatus = (typeof CHANGE_STATUSES)[number];
export const CHANGE_STATUS_LABELS: Record<ChangeStatus, string> = {
  pending: '待审批',
  approved: '已批准',
  rejected: '已驳回',
  cancelled: '已撤销',
};

export const INVENTORY_STATUSES = ['draft', 'in_progress', 'completed', 'cancelled'] as const;
export type InventoryStatus = (typeof INVENTORY_STATUSES)[number];
export const INVENTORY_STATUS_LABELS: Record<InventoryStatus, string> = {
  draft: '草稿',
  in_progress: '盘点中',
  completed: '已完成',
  cancelled: '已取消',
};

export const INVENTORY_ITEM_RESULTS = ['pending', 'matched', 'mismatch', 'missing', 'surplus'] as const;
export type InventoryItemResult = (typeof INVENTORY_ITEM_RESULTS)[number];
export const INVENTORY_ITEM_RESULT_LABELS: Record<InventoryItemResult, string> = {
  pending: '待盘点',
  matched: '相符',
  mismatch: '不符',
  missing: '盘亏',
  surplus: '盘盈',
};

export const IMPORT_BATCH_STATUSES = ['draft', 'processing', 'completed', 'cancelled'] as const;
export type ImportBatchStatus = (typeof IMPORT_BATCH_STATUSES)[number];
export const IMPORT_BATCH_STATUS_LABELS: Record<ImportBatchStatus, string> = {
  draft: '草稿',
  processing: '处理中',
  completed: '已完成',
  cancelled: '已取消',
};

export const IMPORT_ROW_STATUSES = ['pending', 'matched', 'created', 'error', 'skipped'] as const;
export type ImportRowStatus = (typeof IMPORT_ROW_STATUSES)[number];
export const IMPORT_ROW_STATUS_LABELS: Record<ImportRowStatus, string> = {
  pending: '待处理',
  matched: '已匹配',
  created: '已新建',
  error: '错误',
  skipped: '已跳过',
};

export const IMPORT_MATCH_TYPES = ['none', 'one_to_one', 'one_to_many', 'many_to_one'] as const;
export type ImportMatchType = (typeof IMPORT_MATCH_TYPES)[number];
export const IMPORT_MATCH_TYPE_LABELS: Record<ImportMatchType, string> = {
  none: '未匹配',
  one_to_one: '一对一',
  one_to_many: '一对多',
  many_to_one: '多对一',
};

/** 导入唯一支持的模式：按卡片号合并（命中卡片挂接，未命中行落 error，不新建卡片）。 */
export const IMPORT_MODES = ['merge_by_card_no'] as const;
export type ImportMode = (typeof IMPORT_MODES)[number];
export const IMPORT_MODE_LABELS: Record<ImportMode, string> = {
  merge_by_card_no: '按卡片号合并',
};
export const IMPORT_UNMATCHED_MESSAGE = '未匹配到卡片编号（仅支持按卡片号合并，不新建卡片）';

export const RECONCILIATION_STATUSES = ['draft', 'in_progress', 'balanced', 'unbalanced', 'closed', 'cancelled'] as const;
export type ReconciliationStatus = (typeof RECONCILIATION_STATUSES)[number];
export const RECONCILIATION_STATUS_LABELS: Record<ReconciliationStatus, string> = {
  draft: '草稿',
  in_progress: '对账中',
  balanced: '平衡',
  unbalanced: '不平衡',
  closed: '已关闭',
  cancelled: '已取消',
};

/** 命令名（参与幂等指纹 key 哈希前缀）。 */
export const FIXED_ASSET_COMMANDS = {
  ASSET_CREATE: 'fixed_asset.create',
  ASSET_UPDATE: 'fixed_asset.update',
  ASSET_STATUS: 'fixed_asset.status',
  DEPRECIATION_ACCRUE: 'fixed_asset.depreciate',
  DEPRECIATION_BATCH: 'fixed_asset.depreciate.batch',
  CHANGE_CREATE: 'fixed_asset.change.create',
  CHANGE_APPROVE: 'fixed_asset.change.approve',
  CHANGE_REJECT: 'fixed_asset.change.reject',
  CHANGE_CANCEL: 'fixed_asset.change.cancel',
  INVENTORY_CREATE: 'fixed_asset.inventory.create',
  INVENTORY_START: 'fixed_asset.inventory.start',
  INVENTORY_CHECK: 'fixed_asset.inventory.check',
  INVENTORY_COMPLETE: 'fixed_asset.inventory.complete',
  INVENTORY_CANCEL: 'fixed_asset.inventory.cancel',
  IMPORT_CREATE: 'fixed_asset.import.create',
  IMPORT_PROCESS: 'fixed_asset.import.process',
  IMPORT_CANCEL: 'fixed_asset.import.cancel',
  RECONCILIATION_CREATE: 'fixed_asset.reconciliation.create',
  RECONCILIATION_COMPUTE: 'fixed_asset.reconciliation.compute',
  RECONCILIATION_CLOSE: 'fixed_asset.reconciliation.close',
  RECONCILIATION_CANCEL: 'fixed_asset.reconciliation.cancel',
} as const;

export const ASSET_ENTITY = 'finance_fixed_asset';
export const HISTORY_ENTITY = 'finance_fixed_asset_history';
export const DEPRECIATION_ENTITY = 'finance_depreciation_entry';
export const CHANGE_ENTITY = 'finance_fixed_asset_change';
export const INVENTORY_ENTITY = 'finance_fixed_asset_inventory';
export const INVENTORY_ITEM_ENTITY = 'finance_fixed_asset_inventory_item';
export const IMPORT_BATCH_ENTITY = 'finance_fixed_asset_import_batch';
export const IMPORT_ROW_ENTITY = 'finance_fixed_asset_import_row';
export const RECONCILIATION_ENTITY = 'finance_fixed_asset_reconciliation';

export const ASSET_ID_PREFIX = 'FA-';
export const DEPRECIATION_ID_PREFIX = 'DPR-';
export const CHANGE_ID_PREFIX = 'FAC-';
export const INVENTORY_ID_PREFIX = 'FAI-';
export const IMPORT_BATCH_ID_PREFIX = 'FIM-';
export const RECONCILIATION_ID_PREFIX = 'FAR-';

/** 导入明细默认列顺序（SSR 粘贴 CSV 表头/列序一致）。 */
export const IMPORT_CSV_COLUMNS = [
  'cardNo',
  'assetName',
  'category',
  'originalValue',
  'residualRate',
  'usefulLifeYears',
  'depreciationMethod',
  'startDate',
  'usingDepartment',
  'responsiblePerson',
] as const;
