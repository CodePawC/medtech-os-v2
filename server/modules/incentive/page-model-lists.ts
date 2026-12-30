/**
 * incentive SSR 列表行视图模型（纯函数，无 SQL）：规则 / 积分账户 / 积分流水 / 兑换商品 / 兑换申请 / 榜单行 → 卡片展示 VM。
 * 状态色调、积分文案、编辑/兑换标记均在此预计算；模板只做展示循环。
 */
import type {
  AccountView,
  LeaderboardEntryView,
  LedgerView,
  RedemptionView,
  RewardView,
  RuleView,
} from './schema-views.js';
import {
  ledgerEntryTone,
  pointsLabel,
  rankLabel,
  redemptionStatusTone,
} from './view-model.js';

export interface RuleRowVm {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly categoryLabel: string;
  readonly pointsLabel: string;
  readonly maxPerMonthLabel: string;
  readonly activeLabel: string;
  readonly activeTone: string;
  readonly description: string;
  readonly updatedAt: string;
  readonly detailHref: string;
  readonly editHref: string | null;
}

export function toRuleRowVm(v: RuleView, canWrite: boolean): RuleRowVm {
  return {
    id: v.id,
    code: v.code,
    name: v.name,
    categoryLabel: v.categoryLabel,
    pointsLabel: `${pointsLabel(v.points)} 分`,
    maxPerMonthLabel: v.maxPerMonth === null ? '不限' : `每月 ${v.maxPerMonth} 分`,
    activeLabel: v.isActive ? '启用中' : '已停用',
    activeTone: v.isActive ? 'ok' : 'muted',
    description: v.description,
    updatedAt: v.updatedAt,
    detailHref: `/incentive/rules/${v.id}`,
    editHref: canWrite ? `/incentive/rules/${v.id}/edit` : null,
  };
}

export interface AccountRowVm {
  readonly id: string;
  readonly userId: string;
  readonly displayName: string;
  readonly username: string;
  readonly departmentLabel: string;
  readonly balanceLabel: string;
  readonly totalEarnedLabel: string;
  readonly totalSpentLabel: string;
  readonly updatedAt: string;
  readonly ledgerHref: string;
}

export function toAccountRowVm(v: AccountView): AccountRowVm {
  return {
    id: v.id,
    userId: v.userId,
    displayName: v.displayName,
    username: v.username,
    departmentLabel: v.departmentName ? v.departmentName : '未分配科室',
    balanceLabel: pointsLabel(v.balance),
    totalEarnedLabel: pointsLabel(v.totalEarned),
    totalSpentLabel: pointsLabel(v.totalSpent),
    updatedAt: v.updatedAt,
    ledgerHref: `/incentive/points/ledger?userId=${encodeURIComponent(v.userId)}`,
  };
}

export interface LedgerRowVm {
  readonly id: string;
  readonly userName: string;
  readonly entryTypeLabel: string;
  readonly entryTone: string;
  readonly signedPoints: string;
  readonly balanceAfterLabel: string;
  readonly sourceTypeLabel: string;
  readonly sourceLabel: string;
  readonly occurredOn: string;
  readonly note: string;
  readonly operatorName: string;
  readonly ruleName: string;
  readonly redemptionHref: string | null;
}

export function toLedgerRowVm(v: LedgerView): LedgerRowVm {
  const sourceLabel = v.sourceId ? `${v.sourceTypeLabel} · ${v.sourceId}` : v.sourceTypeLabel;
  return {
    id: v.id,
    userName: v.userName,
    entryTypeLabel: v.entryTypeLabel,
    entryTone: ledgerEntryTone(v.entryType),
    signedPoints: v.signedPoints,
    balanceAfterLabel: pointsLabel(v.balanceAfter),
    sourceTypeLabel: v.sourceTypeLabel,
    sourceLabel,
    occurredOn: v.occurredOn,
    note: v.note,
    operatorName: v.operatorName,
    ruleName: v.ruleName ? v.ruleName : '—',
    redemptionHref: v.redemptionId ? `/incentive/redemptions/${v.redemptionId}` : null,
  };
}

export interface RewardRowVm {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly categoryLabel: string;
  readonly pointsCostLabel: string;
  readonly stockLabel: string;
  readonly redeemedCountLabel: string;
  readonly activeLabel: string;
  readonly activeTone: string;
  readonly description: string;
  readonly detailHref: string;
  readonly editHref: string | null;
  readonly redeemable: boolean;
}

export function toRewardRowVm(v: RewardView, canWrite: boolean, canRedeem: boolean): RewardRowVm {
  const inStock = v.stock > 0;
  return {
    id: v.id,
    code: v.code,
    name: v.name,
    categoryLabel: v.categoryLabel,
    pointsCostLabel: `${pointsLabel(v.pointsCost)} 分`,
    stockLabel: `${pointsLabel(v.stock)} 件`,
    redeemedCountLabel: `${pointsLabel(v.redeemedCount)} 件`,
    activeLabel: v.isActive ? '已上架' : '已下架',
    activeTone: v.isActive ? 'ok' : 'muted',
    description: v.description,
    detailHref: `/incentive/rewards/${v.id}`,
    editHref: canWrite ? `/incentive/rewards/${v.id}/edit` : null,
    redeemable: canRedeem && v.isActive && inStock,
  };
}

export interface RedemptionRowVm {
  readonly id: string;
  readonly rewardName: string;
  readonly userName: string;
  readonly departmentLabel: string;
  readonly quantityLabel: string;
  readonly totalPointsLabel: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly createdAt: string;
  readonly detailHref: string;
}

export function toRedemptionRowVm(v: RedemptionView): RedemptionRowVm {
  return {
    id: v.id,
    rewardName: v.rewardName,
    userName: v.userName,
    departmentLabel: v.departmentName ? v.departmentName : '未分配科室',
    quantityLabel: `×${v.quantity}`,
    totalPointsLabel: `${pointsLabel(v.totalPoints)} 分`,
    statusLabel: v.statusLabel,
    statusTone: redemptionStatusTone(v.status),
    createdAt: v.createdAt,
    detailHref: `/incentive/redemptions/${v.id}`,
  };
}

export interface LeaderboardRowVm {
  readonly rank: number;
  readonly rankLabel: string;
  readonly subjectId: string;
  readonly subjectName: string;
  readonly departmentLabel: string;
  readonly totalPointsLabel: string;
  readonly entryCountLabel: string;
}

export function toLeaderboardRowVm(v: LeaderboardEntryView): LeaderboardRowVm {
  return {
    rank: v.rank,
    rankLabel: rankLabel(v.rank),
    subjectId: v.subjectId,
    subjectName: v.subjectName,
    departmentLabel: v.departmentName ? v.departmentName : '—',
    totalPointsLabel: `${pointsLabel(v.totalPoints)} 分`,
    entryCountLabel: `${v.entryCount} 笔`,
  };
}
