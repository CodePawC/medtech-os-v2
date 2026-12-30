/**
 * projects 模块共享常量：项目类型/状态、里程碑状态、周报风险级别、招标方式/状态、投标状态的中文文案；
 * 错误码登记在 shared/errors.ts（PROJECT_NOT_FOUND / PROJECT_MILESTONE_NOT_FOUND / TENDER_NOT_FOUND / TENDER_BIDDER_NOT_FOUND）。
 */
import { ERROR_CODES } from '../../shared/errors.js';

export const PROJECT_ERROR_CODES = {
  PROJECT_NOT_FOUND: ERROR_CODES.PROJECT_NOT_FOUND,
  PROJECT_MILESTONE_NOT_FOUND: ERROR_CODES.PROJECT_MILESTONE_NOT_FOUND,
  TENDER_NOT_FOUND: ERROR_CODES.TENDER_NOT_FOUND,
  TENDER_BIDDER_NOT_FOUND: ERROR_CODES.TENDER_BIDDER_NOT_FOUND,
} as const;

export const PROJECT_TYPES = ['equipment', 'informatization', 'infrastructure', 'research', 'other'] as const;
export type ProjectType = (typeof PROJECT_TYPES)[number];
export const PROJECT_TYPE_LABELS: Record<ProjectType, string> = {
  equipment: '设备类',
  informatization: '信息化',
  infrastructure: '基建类',
  research: '科研类',
  other: '其他',
};

export const PROJECT_STATUSES = ['planning', 'in_progress', 'paused', 'completed', 'cancelled'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  planning: '立项规划',
  in_progress: '实施中',
  paused: '已暂停',
  completed: '已完成',
  cancelled: '已取消',
};

/** 项目状态动作（POST /projects/:id/status）：合法转换见 commands-projects.ts。 */
export const PROJECT_STATUS_ACTIONS = ['start', 'pause', 'resume', 'complete', 'cancel'] as const;
export type ProjectStatusAction = (typeof PROJECT_STATUS_ACTIONS)[number];
export const PROJECT_STATUS_ACTION_LABELS: Record<ProjectStatusAction, string> = {
  start: '启动实施',
  pause: '暂停项目',
  resume: '恢复实施',
  complete: '完成项目',
  cancel: '取消项目',
};

export const MILESTONE_STATUSES = ['pending', 'in_progress', 'done', 'blocked'] as const;
export type MilestoneStatus = (typeof MILESTONE_STATUSES)[number];
export const MILESTONE_STATUS_LABELS: Record<MilestoneStatus, string> = {
  pending: '待开始',
  in_progress: '进行中',
  done: '已完成',
  blocked: '受阻',
};

export const RISK_LEVELS = ['low', 'medium', 'high'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];
export const RISK_LEVEL_LABELS: Record<RiskLevel, string> = {
  low: '低风险',
  medium: '中风险',
  high: '高风险',
};

export const WARNING_LEVELS = ['none', 'info', 'warn', 'danger'] as const;
export type WarningLevel = (typeof WARNING_LEVELS)[number];
export const WARNING_LEVEL_LABELS: Record<WarningLevel, string> = {
  none: '正常',
  info: '关注',
  warn: '预警',
  danger: '告警',
};

export const TENDER_METHODS = ['open', 'invited', 'competitive_negotiation', 'single_source'] as const;
export type TenderMethod = (typeof TENDER_METHODS)[number];
export const TENDER_METHOD_LABELS: Record<TenderMethod, string> = {
  open: '公开招标',
  invited: '邀请招标',
  competitive_negotiation: '竞争性谈判',
  single_source: '单一来源',
};

export const TENDER_STATUSES = ['planned', 'announced', 'opening', 'evaluating', 'awarded', 'failed', 'cancelled'] as const;
export type TenderStatus = (typeof TENDER_STATUSES)[number];
export const TENDER_STATUS_LABELS: Record<TenderStatus, string> = {
  planned: '招标计划',
  announced: '已公告',
  opening: '开标中',
  evaluating: '评标中',
  awarded: '已定标',
  failed: '流标',
  cancelled: '已取消',
};

export const TENDER_ACTIONS = ['announce', 'open_bids', 'evaluate', 'award', 'fail', 'cancel'] as const;
export type TenderAction = (typeof TENDER_ACTIONS)[number];
export const TENDER_ACTION_LABELS: Record<TenderAction, string> = {
  announce: '发布招标公告',
  open_bids: '开标',
  evaluate: '进入评标',
  award: '定标',
  fail: '流标',
  cancel: '取消招标',
};

export const BID_STATUSES = ['invited', 'submitted', 'disqualified', 'shortlisted', 'won', 'lost'] as const;
export type BidStatus = (typeof BID_STATUSES)[number];
export const BID_STATUS_LABELS: Record<BidStatus, string> = {
  invited: '已邀请',
  submitted: '已投标',
  disqualified: '资格不符',
  shortlisted: '入围',
  won: '中标',
  lost: '未中标',
};

/** 命令名（参与幂等指纹 key 哈希前缀）。 */
export const PROJECT_COMMANDS = {
  CREATE: 'projects.create',
  UPDATE: 'projects.update',
  STATUS: 'projects.status',
  MILESTONE_CREATE: 'projects.milestone.create',
  MILESTONE_UPDATE: 'projects.milestone.update',
  WEEKLY_CREATE: 'projects.weekly.create',
} as const;

export const TENDER_COMMANDS = {
  CREATE: 'tenders.create',
  UPDATE: 'tenders.update',
  ACTION: 'tenders.action',
  BIDDER_CREATE: 'tenders.bidder.create',
  BIDDER_UPDATE: 'tenders.bidder.update',
} as const;

export const PROJECT_ENTITY = 'project';
export const MILESTONE_ENTITY = 'project_milestone';
export const WEEKLY_ENTITY = 'project_weekly_report';
export const TENDER_ENTITY = 'tender';
export const BIDDER_ENTITY = 'tender_bidder';

export const PROJECT_ID_PREFIX = 'PRJ-';
export const MILESTONE_ID_PREFIX = 'MS-';
export const WEEKLY_ID_PREFIX = 'WR-';
export const TENDER_ID_PREFIX = 'TND-';
export const BIDDER_ID_PREFIX = 'BD-';
