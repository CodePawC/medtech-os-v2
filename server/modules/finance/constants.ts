/**
 * finance 模块共享常量：合同类型/状态/动作、变更类型、发票方向/状态/动作、预算科目/状态/动作、
 * 固定资产分类/折旧方法/状态的中文文案；错误码登记在 shared/errors.ts。
 */
import { ERROR_CODES } from '../../shared/errors.js';

export const FINANCE_ERROR_CODES = {
  CONTRACT_NOT_FOUND: ERROR_CODES.FINANCE_CONTRACT_NOT_FOUND,
  CONTRACT_CHANGE_NOT_FOUND: ERROR_CODES.FINANCE_CONTRACT_CHANGE_NOT_FOUND,
  INVOICE_NOT_FOUND: ERROR_CODES.FINANCE_INVOICE_NOT_FOUND,
  BUDGET_NOT_FOUND: ERROR_CODES.FINANCE_BUDGET_NOT_FOUND,
  ASSET_NOT_FOUND: ERROR_CODES.FINANCE_ASSET_NOT_FOUND,
  DEPRECIATION_NOT_FOUND: ERROR_CODES.FINANCE_DEPRECIATION_NOT_FOUND,
} as const;

export const CONTRACT_TYPES = [
  'equipment_procurement',
  'maintenance_service',
  'metrology_testing',
  'minor_repair',
  'consumable_accessory',
] as const;
export type ContractType = (typeof CONTRACT_TYPES)[number];
export const CONTRACT_TYPE_LABELS: Record<ContractType, string> = {
  equipment_procurement: '设备采购',
  maintenance_service: '维保服务',
  metrology_testing: '计量检测',
  minor_repair: '零星维修',
  consumable_accessory: '耗材配件',
};

export const CONTRACT_STATUSES = ['active', 'partially_invoiced', 'fully_invoiced', 'expiring_soon', 'archived'] as const;
export type ContractStatus = (typeof CONTRACT_STATUSES)[number];
export const CONTRACT_STATUS_LABELS: Record<ContractStatus, string> = {
  active: '履行中',
  partially_invoiced: '部分开票',
  fully_invoiced: '已全额开票',
  expiring_soon: '即将到期',
  archived: '已归档',
};

/** 合同状态动作（POST /contracts/:id/status）：合法转换见 commands-contract.ts。 */
export const CONTRACT_ACTIONS = ['mark_partially_invoiced', 'mark_fully_invoiced', 'mark_expiring', 'archive', 'reopen'] as const;
export type ContractAction = (typeof CONTRACT_ACTIONS)[number];
export const CONTRACT_ACTION_LABELS: Record<ContractAction, string> = {
  mark_partially_invoiced: '标记部分开票',
  mark_fully_invoiced: '标记全额开票',
  mark_expiring: '标记即将到期',
  archive: '归档合同',
  reopen: '恢复履行',
};

export const CONTRACT_CHANGE_TYPES = ['amount', 'term', 'scope', 'other'] as const;
export type ContractChangeType = (typeof CONTRACT_CHANGE_TYPES)[number];
export const CONTRACT_CHANGE_TYPE_LABELS: Record<ContractChangeType, string> = {
  amount: '金额变更',
  term: '期限变更',
  scope: '范围变更',
  other: '其他变更',
};

/** 合同到期预警窗口（天）。 */
export const CONTRACT_EXPIRY_WINDOW_DAYS = 30;

export const INVOICE_DIRECTIONS = ['issued', 'received'] as const;
export type InvoiceDirection = (typeof INVOICE_DIRECTIONS)[number];
export const INVOICE_DIRECTION_LABELS: Record<InvoiceDirection, string> = {
  issued: '开具发票（销项）',
  received: '接收发票（进项）',
};

export const INVOICE_STATUSES = [
  'pending_verification',
  'verified_pending_payment',
  'writing_off',
  'paid_archived',
  'rejected',
] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  pending_verification: '待核验',
  verified_pending_payment: '已核验待付款',
  writing_off: '财务核销中',
  paid_archived: '已支付归档',
  rejected: '已驳回',
};

export const INVOICE_ACTIONS = ['verify', 'reject', 'write_off', 'pay', 'reopen'] as const;
export type InvoiceAction = (typeof INVOICE_ACTIONS)[number];
export const INVOICE_ACTION_LABELS: Record<InvoiceAction, string> = {
  verify: '核验通过',
  reject: '驳回发票',
  write_off: '进入财务核销',
  pay: '确认支付归档',
  reopen: '重新提交核验',
};

export const BUDGET_CATEGORIES = ['equipment', 'maintenance', 'consumables', 'informatization', 'infrastructure', 'research', 'other'] as const;
export type BudgetCategory = (typeof BUDGET_CATEGORIES)[number];
export const BUDGET_CATEGORY_LABELS: Record<BudgetCategory, string> = {
  equipment: '设备购置',
  maintenance: '维修维保',
  consumables: '耗材',
  informatization: '信息化',
  infrastructure: '基建',
  research: '科研',
  other: '其他',
};

export const BUDGET_STATUSES = ['draft', 'approved', 'executing', 'closed'] as const;
export type BudgetStatus = (typeof BUDGET_STATUSES)[number];
export const BUDGET_STATUS_LABELS: Record<BudgetStatus, string> = {
  draft: '编制中',
  approved: '已批准',
  executing: '执行中',
  closed: '已关闭',
};

export const BUDGET_ACTIONS = ['approve', 'start_execution', 'close'] as const;
export type BudgetAction = (typeof BUDGET_ACTIONS)[number];
export const BUDGET_ACTION_LABELS: Record<BudgetAction, string> = {
  approve: '批准预算',
  start_execution: '开始执行',
  close: '关闭预算',
};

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

/** 命令名（参与幂等指纹 key 哈希前缀）。 */
export const FINANCE_COMMANDS = {
  CONTRACT_CREATE: 'finance.contract.create',
  CONTRACT_UPDATE: 'finance.contract.update',
  CONTRACT_STATUS: 'finance.contract.status',
  CONTRACT_CHANGE_CREATE: 'finance.contract.change.create',
  INVOICE_CREATE: 'finance.invoice.create',
  INVOICE_UPDATE: 'finance.invoice.update',
  INVOICE_STATUS: 'finance.invoice.status',
  BUDGET_CREATE: 'finance.budget.create',
  BUDGET_UPDATE: 'finance.budget.update',
  BUDGET_STATUS: 'finance.budget.status',
  BUDGET_EXECUTION: 'finance.budget.execution',
  ASSET_CREATE: 'finance.asset.create',
  ASSET_UPDATE: 'finance.asset.update',
  DEPRECIATION_ACCRUE: 'finance.depreciation.accrue',
} as const;

export const CONTRACT_ENTITY = 'finance_contract';
export const CONTRACT_CHANGE_ENTITY = 'finance_contract_change';
export const INVOICE_ENTITY = 'finance_invoice';
export const BUDGET_ENTITY = 'finance_budget';
export const ASSET_ENTITY = 'finance_fixed_asset';
export const DEPRECIATION_ENTITY = 'finance_depreciation_entry';

export const CONTRACT_ID_PREFIX = 'CT-';
export const CONTRACT_CHANGE_ID_PREFIX = 'CC-';
export const INVOICE_ID_PREFIX = 'INV-';
export const BUDGET_ID_PREFIX = 'BDG-';
export const ASSET_ID_PREFIX = 'FA-';
export const DEPRECIATION_ID_PREFIX = 'DPR-';
