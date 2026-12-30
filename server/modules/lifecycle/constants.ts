/**
 * lifecycle 模块共享常量：维保/强检/计量/报废/调配/备件 状态、文案、状态机流转、命令名与实体名。
 * 错误码：LIFECYCLE_RECORD_NOT_FOUND（记录不存在）、LIFECYCLE_STOCK_INSUFFICIENT（备件库存不足）、
 * STATE_INVALID_TRANSITION / VERSION_CONFLICT / VALIDATION_ERROR 复用 shared/errors。
 */
import { ERROR_CODES } from '../../shared/errors.js';

export const LIFECYCLE_ERROR_CODES = {
  RECORD_NOT_FOUND: ERROR_CODES.LIFECYCLE_RECORD_NOT_FOUND,
  STOCK_INSUFFICIENT: ERROR_CODES.LIFECYCLE_STOCK_INSUFFICIENT,
} as const;

export const LIFECYCLE_MAINT_FREQUENCIES = ['monthly', 'quarterly', 'semi_annual', 'annual'] as const;
export type LifecycleMaintenanceFrequency = (typeof LIFECYCLE_MAINT_FREQUENCIES)[number];
/** 维保频次 → 月数（登记维保记录后按 performedOn + 月数推进计划 next_due_date）。 */
export const LIFECYCLE_MAINT_FREQUENCY_MONTHS: Record<LifecycleMaintenanceFrequency, number> = {
  monthly: 1,
  quarterly: 3,
  semi_annual: 6,
  annual: 12,
};
export const LIFECYCLE_MAINT_FREQUENCY_LABELS: Record<LifecycleMaintenanceFrequency, string> = {
  monthly: '每月',
  quarterly: '每季度',
  semi_annual: '每半年',
  annual: '每年',
};

export const LIFECYCLE_ACTIVE_STATUSES = ['active', 'inactive'] as const;
export type LifecycleActiveStatus = (typeof LIFECYCLE_ACTIVE_STATUSES)[number];
export const LIFECYCLE_ACTIVE_STATUS_LABELS: Record<LifecycleActiveStatus, string> = { active: '启用', inactive: '停用' };

export const LIFECYCLE_MAINT_TYPES = ['preventive', 'corrective', 'inspection'] as const;
export type LifecycleMaintenanceType = (typeof LIFECYCLE_MAINT_TYPES)[number];
export const LIFECYCLE_MAINT_TYPE_LABELS: Record<LifecycleMaintenanceType, string> = {
  preventive: '预防性维护',
  corrective: '故障维修',
  inspection: '检查',
};

export const LIFECYCLE_MAINT_RECORD_STATUSES = ['completed', 'cancelled'] as const;
export type LifecycleMaintenanceRecordStatus = (typeof LIFECYCLE_MAINT_RECORD_STATUSES)[number];
export const LIFECYCLE_MAINT_RECORD_STATUS_LABELS: Record<LifecycleMaintenanceRecordStatus, string> = {
  completed: '已完成',
  cancelled: '已作废',
};

export const LIFECYCLE_MANDATORY_STATUSES = ['planned', 'certified', 'overdue', 'suspended'] as const;
export type LifecycleMandatoryStatus = (typeof LIFECYCLE_MANDATORY_STATUSES)[number];
export const LIFECYCLE_MANDATORY_STATUS_LABELS: Record<LifecycleMandatoryStatus, string> = {
  planned: '计划中',
  certified: '已检定',
  overdue: '已超期',
  suspended: '已停用',
};

export const LIFECYCLE_MANDATORY_RESULTS = ['passed', 'failed', 'pending'] as const;
export type LifecycleMandatoryResult = (typeof LIFECYCLE_MANDATORY_RESULTS)[number];
export const LIFECYCLE_MANDATORY_RESULT_LABELS: Record<LifecycleMandatoryResult, string> = {
  passed: '合格',
  failed: '不合格',
  pending: '待检定',
};

export const LIFECYCLE_MANDATORY_ACTIONS = ['record', 'overdue', 'suspend', 'resume'] as const;
export type LifecycleMandatoryAction = (typeof LIFECYCLE_MANDATORY_ACTIONS)[number];
export const LIFECYCLE_MANDATORY_ACTION_LABELS: Record<LifecycleMandatoryAction, string> = {
  record: '登记检定',
  overdue: '标记超期',
  suspend: '停用',
  resume: '恢复计划',
};

/** 强检状态机：planned → certified / overdue / suspended；certified ↔ overdue、certified → suspended；suspended → planned。 */
export const LIFECYCLE_MANDATORY_TRANSITIONS: Record<LifecycleMandatoryStatus, readonly LifecycleMandatoryStatus[]> = {
  planned: ['certified', 'overdue', 'suspended'],
  certified: ['overdue', 'suspended'],
  overdue: ['certified', 'suspended'],
  suspended: ['planned'],
};

export const LIFECYCLE_MANDATORY_ACTION_TARGET: Record<LifecycleMandatoryAction, LifecycleMandatoryStatus> = {
  record: 'certified',
  overdue: 'overdue',
  suspend: 'suspended',
  resume: 'planned',
};

export const LIFECYCLE_MANDATORY_ACTION_FROM: Record<LifecycleMandatoryAction, readonly LifecycleMandatoryStatus[]> = {
  record: ['planned', 'overdue', 'certified'],
  overdue: ['planned', 'certified'],
  suspend: ['planned', 'overdue', 'certified'],
  resume: ['suspended'],
};

export const LIFECYCLE_INSTRUMENT_STATUSES = ['active', 'retired'] as const;
export type LifecycleInstrumentStatus = (typeof LIFECYCLE_INSTRUMENT_STATUSES)[number];
export const LIFECYCLE_INSTRUMENT_STATUS_LABELS: Record<LifecycleInstrumentStatus, string> = { active: '在用', retired: '停用' };

export const LIFECYCLE_CALIBRATION_RESULTS = ['passed', 'failed', 'adjusted'] as const;
export type LifecycleCalibrationResult = (typeof LIFECYCLE_CALIBRATION_RESULTS)[number];
export const LIFECYCLE_CALIBRATION_RESULT_LABELS: Record<LifecycleCalibrationResult, string> = {
  passed: '合格',
  failed: '不合格',
  adjusted: '调整后合格',
};

export const LIFECYCLE_DISPOSAL_METHODS = ['scrap', 'sale', 'donate', 'return', 'other'] as const;
export type LifecycleDisposalMethod = (typeof LIFECYCLE_DISPOSAL_METHODS)[number];
export const LIFECYCLE_DISPOSAL_METHOD_LABELS: Record<LifecycleDisposalMethod, string> = {
  scrap: '报废拆解',
  sale: '残值出售',
  donate: '捐赠',
  return: '退回供应商',
  other: '其他',
};

export const LIFECYCLE_SCRAP_STATUSES = ['draft', 'pending', 'approved', 'rejected', 'disposed'] as const;
export type LifecycleScrapStatus = (typeof LIFECYCLE_SCRAP_STATUSES)[number];
export const LIFECYCLE_SCRAP_STATUS_LABELS: Record<LifecycleScrapStatus, string> = {
  draft: '草稿',
  pending: '待审批',
  approved: '已批准',
  rejected: '已驳回',
  disposed: '已处置',
};

/** 报废申请状态机：draft → pending → approved/rejected；approved → disposed；rejected/disposed 终态。 */
export const LIFECYCLE_SCRAP_TRANSITIONS: Record<LifecycleScrapStatus, readonly LifecycleScrapStatus[]> = {
  draft: ['pending'],
  pending: ['approved', 'rejected'],
  approved: ['disposed'],
  rejected: [],
  disposed: [],
};

export const LIFECYCLE_SCRAP_ACTIONS = ['create', 'update', 'submit', 'approve', 'reject', 'dispose'] as const;
export type LifecycleScrapAction = (typeof LIFECYCLE_SCRAP_ACTIONS)[number];
export const LIFECYCLE_SCRAP_ACTION_LABELS: Record<LifecycleScrapAction, string> = {
  create: '新建报废申请',
  update: '编辑报废申请',
  submit: '提交审批',
  approve: '审批通过',
  reject: '审批驳回',
  dispose: '登记处置',
};

export const LIFECYCLE_LOAN_STATUSES = ['pending', 'approved', 'loaned', 'returned', 'overdue', 'cancelled'] as const;
export type LifecycleLoanStatus = (typeof LIFECYCLE_LOAN_STATUSES)[number];
export const LIFECYCLE_LOAN_STATUS_LABELS: Record<LifecycleLoanStatus, string> = {
  pending: '待审批',
  approved: '已批准',
  loaned: '借用中',
  returned: '已归还',
  overdue: '已逾期',
  cancelled: '已取消',
};

/** 借用/应急调配状态机：pending → approved/cancelled；approved → loaned/cancelled；loaned → returned；overdue → returned。 */
export const LIFECYCLE_LOAN_TRANSITIONS: Record<LifecycleLoanStatus, readonly LifecycleLoanStatus[]> = {
  pending: ['approved', 'cancelled'],
  approved: ['loaned', 'cancelled'],
  loaned: ['returned'],
  overdue: ['returned'],
  returned: [],
  cancelled: [],
};

export const LIFECYCLE_LOAN_ACTIONS = ['create', 'approve', 'loan', 'return', 'extend', 'cancel'] as const;
export type LifecycleLoanAction = (typeof LIFECYCLE_LOAN_ACTIONS)[number];
export const LIFECYCLE_LOAN_ACTION_LABELS: Record<LifecycleLoanAction, string> = {
  create: '创建借用单',
  approve: '批准借用',
  loan: '确认借出',
  return: '归还入库',
  extend: '借用延期',
  cancel: '取消借用',
};

export const LIFECYCLE_SPARE_PART_STATUSES = ['active', 'inactive'] as const;
export type LifecycleSparePartStatus = (typeof LIFECYCLE_SPARE_PART_STATUSES)[number];
export const LIFECYCLE_SPARE_PART_STATUS_LABELS: Record<LifecycleSparePartStatus, string> = { active: '启用', inactive: '停用' };

export const LIFECYCLE_MOVEMENT_TYPES = ['in', 'out', 'adjust'] as const;
export type LifecycleMovementType = (typeof LIFECYCLE_MOVEMENT_TYPES)[number];
export const LIFECYCLE_MOVEMENT_TYPE_LABELS: Record<LifecycleMovementType, string> = {
  in: '入库',
  out: '出库',
  adjust: '盘点调整',
};

/** 命令名（参与幂等指纹 key 哈希前缀）。 */
export const LIFECYCLE_COMMANDS = {
  MAINT_PLAN_CREATE: 'lifecycle.maintenance_plan_create',
  MAINT_PLAN_UPDATE: 'lifecycle.maintenance_plan_update',
  MAINT_PLAN_STATUS: 'lifecycle.maintenance_plan_status',
  MAINT_RECORD_CREATE: 'lifecycle.maintenance_record_create',
  MAINT_RECORD_CANCEL: 'lifecycle.maintenance_record_cancel',
  MANDATORY_CREATE: 'lifecycle.mandatory_create',
  MANDATORY_UPDATE: 'lifecycle.mandatory_update',
  MANDATORY_RECORD: 'lifecycle.mandatory_record',
  MANDATORY_OVERDUE: 'lifecycle.mandatory_overdue',
  MANDATORY_SUSPEND: 'lifecycle.mandatory_suspend',
  MANDATORY_RESUME: 'lifecycle.mandatory_resume',
  INSTRUMENT_CREATE: 'lifecycle.instrument_create',
  INSTRUMENT_UPDATE: 'lifecycle.instrument_update',
  INSTRUMENT_STATUS: 'lifecycle.instrument_status',
  CALIBRATION_CREATE: 'lifecycle.calibration_create',
  SCRAP_CREATE: 'lifecycle.scrap_create',
  SCRAP_UPDATE: 'lifecycle.scrap_update',
  SCRAP_SUBMIT: 'lifecycle.scrap_submit',
  SCRAP_APPROVE: 'lifecycle.scrap_approve',
  SCRAP_REJECT: 'lifecycle.scrap_reject',
  SCRAP_DISPOSE: 'lifecycle.scrap_dispose',
  LOAN_CREATE: 'lifecycle.loan_create',
  LOAN_APPROVE: 'lifecycle.loan_approve',
  LOAN_LOAN: 'lifecycle.loan_loan',
  LOAN_RETURN: 'lifecycle.loan_return',
  LOAN_EXTEND: 'lifecycle.loan_extend',
  LOAN_CANCEL: 'lifecycle.loan_cancel',
  PART_CREATE: 'lifecycle.spare_part_create',
  PART_UPDATE: 'lifecycle.spare_part_update',
  PART_STATUS: 'lifecycle.spare_part_status',
  PART_MOVEMENT: 'lifecycle.spare_part_movement',
} as const;

export const LIFECYCLE_ENTITIES = {
  MAINT_PLAN: 'lifecycle_maintenance_plan',
  MAINT_RECORD: 'lifecycle_maintenance_record',
  MANDATORY: 'lifecycle_mandatory_inspection',
  INSTRUMENT: 'lifecycle_measuring_instrument',
  CALIBRATION: 'lifecycle_calibration_record',
  SCRAP_REQUEST: 'lifecycle_scrap_request',
  SCRAP_DISPOSAL: 'lifecycle_scrap_disposal',
  LOAN: 'lifecycle_loan',
  SPARE_PART: 'lifecycle_spare_part',
  MOVEMENT: 'lifecycle_spare_part_movement',
} as const;

export const LIFECYCLE_ID_PREFIX = {
  MAINT_PLAN: 'MP-',
  MAINT_RECORD: 'MR-',
  MANDATORY: 'SI-',
  INSTRUMENT: 'MI-',
  CALIBRATION: 'CR-',
  SCRAP_REQUEST: 'SR-',
  SCRAP_DISPOSAL: 'SD-',
  LOAN: 'LN-',
  SPARE_PART: 'SP-',
} as const;
