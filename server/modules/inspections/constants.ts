/**
 * inspections 模块共享常量：巡检计划周期 / 巡检项结果 / 任务状态 / 风险等级与状态 / 状态机流转 / 命令名 / 中文文案；
 * 错误码登记在 shared/errors.ts（INSPECTION_TASK_NOT_FOUND / INSPECTION_PLAN_NOT_FOUND / INSPECTION_RISK_NOT_FOUND）。
 */
import { ERROR_CODES } from '../../shared/errors.js';

export const INSPECTION_ERROR_CODES = {
  INSPECTION_TASK_NOT_FOUND: ERROR_CODES.INSPECTION_TASK_NOT_FOUND,
  INSPECTION_PLAN_NOT_FOUND: ERROR_CODES.INSPECTION_PLAN_NOT_FOUND,
  INSPECTION_RISK_NOT_FOUND: ERROR_CODES.INSPECTION_RISK_NOT_FOUND,
} as const;

export const INSPECTION_FREQUENCIES = ['daily', 'weekly', 'monthly', 'quarterly'] as const;
export type InspectionFrequency = (typeof INSPECTION_FREQUENCIES)[number];

export const INSPECTION_FREQUENCY_LABELS: Record<InspectionFrequency, string> = {
  daily: '每日',
  weekly: '每周',
  monthly: '每月',
  quarterly: '每季度',
};

export const INSPECTION_PLAN_STATUSES = ['active', 'inactive'] as const;
export type InspectionPlanStatus = (typeof INSPECTION_PLAN_STATUSES)[number];

export const INSPECTION_PLAN_STATUS_LABELS: Record<InspectionPlanStatus, string> = {
  active: '启用',
  inactive: '停用',
};

export const INSPECTION_ITEM_RESULTS = ['ok', 'abnormal', 'na'] as const;
export type InspectionItemResult = (typeof INSPECTION_ITEM_RESULTS)[number];

export const INSPECTION_ITEM_RESULT_LABELS: Record<InspectionItemResult, string> = {
  ok: '正常',
  abnormal: '异常',
  na: '不适用',
};

export const INSPECTION_TASK_STATUSES = ['pending', 'in_progress', 'completed', 'cancelled'] as const;
export type InspectionTaskStatus = (typeof INSPECTION_TASK_STATUSES)[number];

export const INSPECTION_TASK_STATUS_LABELS: Record<InspectionTaskStatus, string> = {
  pending: '待执行',
  in_progress: '执行中',
  completed: '已完成',
  cancelled: '已取消',
};

/** 巡检任务状态机合法流转：pending → in_progress → completed；pending/in_progress 可取消。 */
export const INSPECTION_TASK_TRANSITIONS: Record<InspectionTaskStatus, readonly InspectionTaskStatus[]> = {
  pending: ['in_progress', 'cancelled'],
  in_progress: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
};

export const INSPECTION_TASK_ACTIONS = ['create', 'start', 'complete', 'cancel'] as const;
export type InspectionTaskAction = (typeof INSPECTION_TASK_ACTIONS)[number];

export const INSPECTION_TASK_ACTION_LABELS: Record<InspectionTaskAction, string> = {
  create: '创建任务',
  start: '开始巡检',
  complete: '完成巡检',
  cancel: '取消任务',
};

export const INSPECTION_RISK_SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export type InspectionRiskSeverity = (typeof INSPECTION_RISK_SEVERITIES)[number];

export const INSPECTION_RISK_SEVERITY_LABELS: Record<InspectionRiskSeverity, string> = {
  low: '低',
  medium: '中',
  high: '高',
  critical: '紧急',
};

export const INSPECTION_RISK_STATUSES = ['open', 'processing', 'rectified', 'verified', 'closed'] as const;
export type InspectionRiskStatus = (typeof INSPECTION_RISK_STATUSES)[number];

export const INSPECTION_RISK_STATUS_LABELS: Record<InspectionRiskStatus, string> = {
  open: '待处理',
  processing: '处理中',
  rectified: '已整改',
  verified: '已验证',
  closed: '已关闭',
};

/** 风险待办状态机合法流转：open → processing → rectified → verified → closed；open/processing 可直接登记整改（rectified）。 */
export const INSPECTION_RISK_TRANSITIONS: Record<InspectionRiskStatus, readonly InspectionRiskStatus[]> = {
  open: ['processing', 'rectified'],
  processing: ['rectified'],
  rectified: ['verified'],
  verified: ['closed'],
  closed: [],
};

export const INSPECTION_RISK_ACTIONS = ['create', 'start', 'rectify', 'verify', 'close'] as const;
export type InspectionRiskAction = (typeof INSPECTION_RISK_ACTIONS)[number];

export const INSPECTION_RISK_ACTION_LABELS: Record<InspectionRiskAction, string> = {
  create: '登记风险',
  start: '开始处理',
  rectify: '登记整改',
  verify: '验证通过',
  close: '关闭风险',
};

/** 巡检命令名（参与幂等指纹 key 哈希前缀）。 */
export const INSPECTION_COMMANDS = {
  PLAN_CREATE: 'inspections.plan_create',
  PLAN_UPDATE: 'inspections.plan_update',
  PLAN_STATUS: 'inspections.plan_status',
  TASK_CREATE: 'inspections.task_create',
  TASK_START: 'inspections.task_start',
  TASK_COMPLETE: 'inspections.task_complete',
  TASK_CANCEL: 'inspections.task_cancel',
  RISK_CREATE: 'inspections.risk_create',
  RISK_START: 'inspections.risk_start',
  RISK_RECTIFY: 'inspections.risk_rectify',
  RISK_VERIFY: 'inspections.risk_verify',
  RISK_CLOSE: 'inspections.risk_close',
} as const;

export const INSPECTION_PLAN_ENTITY = 'inspection_plan';
export const INSPECTION_TASK_ENTITY = 'inspection_task';
export const INSPECTION_RISK_ENTITY = 'inspection_risk';

export const INSPECTION_PLAN_ID_PREFIX = 'IP-';
export const INSPECTION_TASK_ID_PREFIX = 'IT-';
export const INSPECTION_RISK_ID_PREFIX = 'IR-';

export const DEFAULT_CHECKLIST_LABELS = ['外观与附件完整', '电源与线缆正常', '运行状态正常', '安全防护有效'] as const;
