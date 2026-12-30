/**
 * incentive 模块共享常量（S5 P1 报修积分 / 榜单 / 兑换）：
 * 规则分类 / 商品分类 / 兑换状态与动作 / 流水类型与来源 / 命令名 / 实体名 / ID 前缀；
 * 错误码登记在 shared/errors.ts。
 */
import { ERROR_CODES } from '../../shared/errors.js';

export const INCENTIVE_ERROR_CODES = {
  NOT_FOUND: ERROR_CODES.INCENTIVE_NOT_FOUND,
  RULE_NOT_FOUND: ERROR_CODES.INCENTIVE_RULE_NOT_FOUND,
  REWARD_NOT_FOUND: ERROR_CODES.INCENTIVE_REWARD_NOT_FOUND,
  REDEMPTION_NOT_FOUND: ERROR_CODES.INCENTIVE_REDEMPTION_NOT_FOUND,
  INSUFFICIENT_POINTS: ERROR_CODES.INCENTIVE_INSUFFICIENT_POINTS,
  OUT_OF_STOCK: ERROR_CODES.INCENTIVE_OUT_OF_STOCK,
  DUPLICATE: ERROR_CODES.INCENTIVE_DUPLICATE,
} as const;

// ---- 积分规则 ----

export const RULE_CATEGORIES = ['repair', 'inspection', 'project', 'other'] as const;
export type RuleCategory = (typeof RULE_CATEGORIES)[number];
export const RULE_CATEGORY_LABELS: Record<RuleCategory, string> = {
  repair: '报修完工',
  inspection: '巡检合格',
  project: '项目里程碑',
  other: '其他',
};

// ---- 兑换商品 ----

export const REWARD_CATEGORIES = ['daily', 'office', 'equipment', 'voucher', 'other'] as const;
export type RewardCategory = (typeof REWARD_CATEGORIES)[number];
export const REWARD_CATEGORY_LABELS: Record<RewardCategory, string> = {
  daily: '生活日用',
  office: '办公用品',
  equipment: '维修工具',
  voucher: '代金券',
  other: '其他',
};

// ---- 兑换单状态与动作 ----

export const REDEMPTION_STATUSES = ['pending_review', 'approved', 'issued', 'verified', 'rejected', 'cancelled'] as const;
export type RedemptionStatus = (typeof REDEMPTION_STATUSES)[number];
export const REDEMPTION_STATUS_LABELS: Record<RedemptionStatus, string> = {
  pending_review: '待审核',
  approved: '已通过',
  issued: '已发放',
  verified: '已核销',
  rejected: '已驳回',
  cancelled: '已取消',
};

export const REDEMPTION_ACTIONS = ['approve', 'reject', 'issue', 'verify', 'cancel'] as const;
export type RedemptionAction = (typeof REDEMPTION_ACTIONS)[number];
export const REDEMPTION_ACTION_LABELS: Record<RedemptionAction, string> = {
  approve: '审核通过',
  reject: '驳回申请',
  issue: '确认发放',
  verify: '核销确认',
  cancel: '取消申请',
};

/** 兑换数量上限（与 PG CHECK quantity BETWEEN 1 AND 10 一致）。 */
export const REDEMPTION_MAX_QUANTITY = 10;

// ---- 积分流水 ----

export const LEDGER_ENTRY_TYPES = ['earn', 'redeem', 'refund', 'adjust'] as const;
export type LedgerEntryType = (typeof LEDGER_ENTRY_TYPES)[number];
export const LEDGER_ENTRY_TYPE_LABELS: Record<LedgerEntryType, string> = {
  earn: '积分获得',
  redeem: '兑换扣减',
  refund: '兑换退回',
  adjust: '人工调整',
};

export const LEDGER_SOURCE_TYPES = ['workorder', 'inspection', 'project', 'rule', 'redemption', 'manual'] as const;
export type LedgerSourceType = (typeof LEDGER_SOURCE_TYPES)[number];
export const LEDGER_SOURCE_TYPE_LABELS: Record<LedgerSourceType, string> = {
  workorder: '工单完工',
  inspection: '巡检合格',
  project: '项目里程碑',
  rule: '规则发放',
  redemption: '兑换单',
  manual: '人工调整',
};

// ---- 榜单 ----

export const LEADERBOARD_SCOPES = ['personal', 'department'] as const;
export type LeaderboardScope = (typeof LEADERBOARD_SCOPES)[number];
export const LEADERBOARD_SCOPE_LABELS: Record<LeaderboardScope, string> = {
  personal: '个人榜',
  department: '科室榜',
};

export const LEADERBOARD_PERIODS = ['month', 'year'] as const;
export type LeaderboardPeriod = (typeof LEADERBOARD_PERIODS)[number];
export const LEADERBOARD_PERIOD_LABELS: Record<LeaderboardPeriod, string> = {
  month: '月度榜',
  year: '年度榜',
};

// ---- 命令名（参与幂等指纹 key 哈希前缀） ----

export const INCENTIVE_COMMANDS = {
  RULE_CREATE: 'incentive.rule.create',
  RULE_UPDATE: 'incentive.rule.update',
  RULE_TOGGLE: 'incentive.rule.toggle',
  POINTS_AWARD: 'incentive.points.award',
  POINTS_ADJUST: 'incentive.points.adjust',
  REWARD_CREATE: 'incentive.reward.create',
  REWARD_UPDATE: 'incentive.reward.update',
  REWARD_TOGGLE: 'incentive.reward.toggle',
  REDEMPTION_CREATE: 'incentive.redemption.create',
  REDEMPTION_ACTION: 'incentive.redemption.action',
} as const;

// ---- 实体名（审计/outbox/SSE） ----

export const RULE_ENTITY = 'incentive_point_rule';
export const ACCOUNT_ENTITY = 'incentive_account';
export const REWARD_ENTITY = 'incentive_reward';
export const REDEMPTION_ENTITY = 'incentive_redemption';
export const LEDGER_ENTITY = 'incentive_ledger';

// ---- ID 前缀（与迁移 CHECK 约束一致） ----

export const RULE_ID_PREFIX = 'IRL-';
export const ACCOUNT_ID_PREFIX = 'IAC-';
export const REWARD_ID_PREFIX = 'IRW-';
export const REDEMPTION_ID_PREFIX = 'IRD-';
export const LEDGER_ID_PREFIX = 'ILD-';

/** 规则编号格式（小写字母开头，3–64 位小写字母/数字/下划线）。 */
export const RULE_CODE_RE = /^[a-z][a-z0-9_]{2,63}$/;
/** 商品编号格式（2–32 位字母/数字/下划线/连字符）。 */
export const REWARD_CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$/;
