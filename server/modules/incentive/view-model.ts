/**
 * incentive 视图模型（纯函数，无 SQL）：行 → API 视图、文案/色调映射；纯计算在 calc.ts 并在此转出。
 * 积分为整数（pointsLabel 千分位展示仅用于页面/文案）。
 */
import {
  LEDGER_ENTRY_TYPE_LABELS,
  LEDGER_SOURCE_TYPE_LABELS,
  LEADERBOARD_PERIOD_LABELS,
  LEADERBOARD_SCOPE_LABELS,
  REDEMPTION_STATUS_LABELS,
  REWARD_CATEGORY_LABELS,
  RULE_CATEGORY_LABELS,
  type LeaderboardPeriod,
  type LeaderboardScope,
} from './constants.js';
import { formatDateTime, pgDateString } from './command-helpers.js';
import { pointsLabel, signedPointsLabel } from './calc.js';
import type { AccountRow, LedgerRow, RuleRow } from './repository.js';
import type { LeaderboardRow, RedemptionRow, RewardRow } from './repository-rewards.js';
import type {
  AccountView,
  LeaderboardEntryView,
  LedgerView,
  RedemptionView,
  RewardView,
  RuleView,
} from './schema-views.js';

export * from './calc.js';

function labelOf(labels: Record<string, string>, v: string): string {
  return labels[v] ?? v;
}

export function ruleCategoryLabel(v: string): string {
  return labelOf(RULE_CATEGORY_LABELS, v);
}
export function rewardCategoryLabel(v: string): string {
  return labelOf(REWARD_CATEGORY_LABELS, v);
}
export function redemptionStatusLabel(v: string): string {
  return labelOf(REDEMPTION_STATUS_LABELS, v);
}
export function ledgerEntryTypeLabel(v: string): string {
  return labelOf(LEDGER_ENTRY_TYPE_LABELS, v);
}
export function ledgerSourceTypeLabel(v: string): string {
  return labelOf(LEDGER_SOURCE_TYPE_LABELS, v);
}
export function leaderboardScopeLabel(v: string): string {
  return labelOf(LEADERBOARD_SCOPE_LABELS, v);
}
export function leaderboardPeriodLabel(v: string): string {
  return labelOf(LEADERBOARD_PERIOD_LABELS, v);
}

export type Tone = 'ok' | 'warn' | 'danger' | 'muted' | 'info';

export function redemptionStatusTone(status: string): Tone {
  if (status === 'verified') return 'ok';
  if (status === 'issued' || status === 'approved') return 'info';
  if (status === 'pending_review') return 'warn';
  if (status === 'rejected') return 'danger';
  return 'muted';
}

export function ledgerEntryTone(entryType: string): Tone {
  if (entryType === 'earn' || entryType === 'refund') return 'ok';
  if (entryType === 'redeem') return 'info';
  return 'warn';
}

// ---- 行 → 视图 ----

export function toRuleView(r: RuleRow): RuleView {
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    category: r.category,
    categoryLabel: ruleCategoryLabel(r.category),
    points: r.points,
    maxPerMonth: r.max_per_month,
    description: r.description,
    isActive: r.is_active,
    createdBy: r.created_by,
    createdByName: r.created_by_name ?? r.created_by,
    updatedBy: r.updated_by,
    updatedByName: r.updated_by_name ?? r.updated_by,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toAccountView(r: AccountRow): AccountView {
  return {
    id: r.id,
    userId: r.user_id,
    username: r.username ?? '',
    displayName: r.display_name ?? r.user_id,
    departmentId: r.department_id,
    departmentName: r.department_name ?? null,
    balance: r.balance,
    totalEarned: r.total_earned,
    totalSpent: r.total_spent,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toLedgerView(r: LedgerRow): LedgerView {
  return {
    id: r.id,
    accountId: r.account_id,
    userId: r.user_id,
    userName: r.user_name ?? r.user_id,
    departmentId: r.department_id,
    departmentName: r.department_name ?? null,
    entryType: r.entry_type,
    entryTypeLabel: ledgerEntryTypeLabel(r.entry_type),
    points: r.points,
    signedPoints: signedPointsLabel(r.points),
    balanceAfter: r.balance_after,
    sourceType: r.source_type,
    sourceTypeLabel: ledgerSourceTypeLabel(r.source_type),
    sourceId: r.source_id,
    ruleId: r.rule_id,
    ruleName: r.rule_name ?? null,
    redemptionId: r.redemption_id,
    operatorId: r.operator_id,
    operatorName: r.operator_name ?? r.operator_id,
    occurredOn: pgDateString(r.occurred_on),
    note: r.note,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toRewardView(r: RewardRow): RewardView {
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    category: r.category,
    categoryLabel: rewardCategoryLabel(r.category),
    pointsCost: r.points_cost,
    stock: r.stock,
    redeemedCount: r.redeemed_count,
    description: r.description,
    isActive: r.is_active,
    createdBy: r.created_by,
    createdByName: r.created_by_name ?? r.created_by,
    updatedBy: r.updated_by,
    updatedByName: r.updated_by_name ?? r.updated_by,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toRedemptionView(r: RedemptionRow): RedemptionView {
  return {
    id: r.id,
    rewardId: r.reward_id,
    rewardName: r.reward_name,
    accountId: r.account_id,
    userId: r.user_id,
    userName: r.user_name ?? r.user_id,
    departmentId: r.department_id,
    departmentName: r.department_name ?? null,
    pointsCost: r.points_cost,
    quantity: r.quantity,
    totalPoints: r.total_points,
    status: r.status,
    statusLabel: redemptionStatusLabel(r.status),
    remark: r.remark,
    reviewNote: r.review_note,
    reviewedBy: r.reviewed_by,
    reviewedByName: r.reviewed_by_name ?? null,
    reviewedAt: formatDateTime(r.reviewed_at),
    issuedBy: r.issued_by,
    issuedByName: r.issued_by_name ?? null,
    issuedAt: formatDateTime(r.issued_at),
    verifiedBy: r.verified_by,
    verifiedByName: r.verified_by_name ?? null,
    verifiedAt: formatDateTime(r.verified_at),
    cancelledBy: r.cancelled_by,
    cancelledByName: r.cancelled_by_name ?? null,
    cancelledAt: formatDateTime(r.cancelled_at),
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toLeaderboardEntries(rows: LeaderboardRow[], offset = 0): LeaderboardEntryView[] {
  return rows.map((r, i) => ({
    rank: offset + i + 1,
    subjectId: r.subject_id,
    subjectName: r.subject_name,
    departmentId: r.department_id,
    departmentName: r.department_name ?? null,
    totalPoints: r.total_points,
    entryCount: r.entry_count,
  }));
}

export function leaderboardScope(v: string): LeaderboardScope {
  return v === 'department' ? 'department' : 'personal';
}

export function leaderboardPeriod(v: string): LeaderboardPeriod {
  return v === 'year' ? 'year' : 'month';
}

export { pointsLabel, signedPointsLabel };
