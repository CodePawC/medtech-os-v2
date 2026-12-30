/**
 * incentive SSR 详情页视图模型（纯函数，无 SQL）：积分规则详情、兑换商品详情、兑换申请详情（状态动作/流水记录）。
 * 所有可执行动作与只读提示按状态与权限预计算；模板只做展示循环。
 */
import {
  REDEMPTION_ACTION_LABELS,
  REDEMPTION_STATUS_LABELS,
  type RedemptionAction,
} from './constants.js';
import type { LedgerView, RedemptionView, RewardView, RuleView } from './schema-views.js';
import { availableActions, pointsLabel, redemptionStatusTone } from './view-model.js';
import { toLedgerRowVm, type LedgerRowVm } from './page-model-lists.js';
import type { StatusActionVm } from './page-model.js';

function redemptionActions(status: string, canManage: boolean, keys: Record<string, string>): StatusActionVm[] {
  if (!canManage) return [];
  const primaryActions: RedemptionAction[] = ['approve', 'issue', 'verify'];
  return availableActions(status).map((action) => ({
    action,
    label: REDEMPTION_ACTION_LABELS[action],
    key: keys[action] ?? '',
    primary: primaryActions.includes(action),
  }));
}

// ---- 积分规则详情 ----

export interface RuleDetailVm {
  readonly rule: RuleView;
  readonly pointsLabel: string;
  readonly maxPerMonthLabel: string;
  readonly activeTone: string;
  readonly canWrite: boolean;
  readonly canEdit: boolean;
  readonly editHref: string | null;
  readonly backHref: string;
  readonly readOnlyNotice: string | null;
  readonly statusActions: StatusActionVm[];
  readonly toggleAction: string;
}

export function buildRuleDetailVm(rule: RuleView, canWrite: boolean, toggleKey: string): RuleDetailVm {
  return {
    rule,
    pointsLabel: `${pointsLabel(rule.points)} 分`,
    maxPerMonthLabel: rule.maxPerMonth === null ? '不限' : `每月最多 ${rule.maxPerMonth} 分`,
    activeTone: rule.isActive ? 'ok' : 'muted',
    canWrite,
    canEdit: canWrite,
    editHref: canWrite ? `/incentive/rules/${rule.id}/edit` : null,
    backHref: '/incentive/rules',
    readOnlyNotice: rule.isActive ? null : '规则已停用，不可用于积分发放；如需使用请重新启用。',
    statusActions: canWrite
      ? [{ action: 'toggle', label: rule.isActive ? '停用规则' : '启用规则', key: toggleKey, primary: !rule.isActive }]
      : [],
    toggleAction: `/incentive/rules/${rule.id}/toggle`,
  };
}

// ---- 兑换商品详情 ----

export interface RewardDetailVm {
  readonly reward: RewardView;
  readonly pointsCostLabel: string;
  readonly stockLabel: string;
  readonly redeemedCountLabel: string;
  readonly activeTone: string;
  readonly canWrite: boolean;
  readonly canRedeem: boolean;
  readonly redeemable: boolean;
  readonly redeemHref: string | null;
  readonly editHref: string | null;
  readonly backHref: string;
  readonly readOnlyNotice: string | null;
  readonly statusActions: StatusActionVm[];
  readonly toggleAction: string;
}

export function buildRewardDetailVm(reward: RewardView, canWrite: boolean, canRedeem: boolean, toggleKey: string): RewardDetailVm {
  const redeemable = canRedeem && reward.isActive && reward.stock > 0;
  let readOnlyNotice: string | null = null;
  if (!reward.isActive) readOnlyNotice = '商品已下架，暂不可兑换。';
  else if (reward.stock <= 0) readOnlyNotice = '商品库存不足，暂不可兑换。';
  return {
    reward,
    pointsCostLabel: `${pointsLabel(reward.pointsCost)} 分`,
    stockLabel: `${pointsLabel(reward.stock)} 件`,
    redeemedCountLabel: `${pointsLabel(reward.redeemedCount)} 件`,
    activeTone: reward.isActive ? 'ok' : 'muted',
    canWrite,
    canRedeem,
    redeemable,
    redeemHref: redeemable ? `/incentive/rewards/${reward.id}/redeem` : null,
    editHref: canWrite ? `/incentive/rewards/${reward.id}/edit` : null,
    backHref: '/incentive/rewards',
    readOnlyNotice,
    statusActions: canWrite
      ? [{ action: 'toggle', label: reward.isActive ? '下架商品' : '上架商品', key: toggleKey, primary: !reward.isActive }]
      : [],
    toggleAction: `/incentive/rewards/${reward.id}/toggle`,
  };
}

export interface LedgerDetailVm {
  readonly ledger: LedgerRowVm;
  readonly backHref: string;
  readonly redemptionHref: string | null;
}

export function buildLedgerDetailVm(ledger: LedgerView): LedgerDetailVm {
  const row = toLedgerRowVm(ledger);
  return { ledger: row, backHref: '/incentive/points/ledger', redemptionHref: row.redemptionHref };
}

// ---- 兑换申请详情 ----

export interface RedemptionDetailVm {
  readonly redemption: RedemptionView;
  readonly statusTone: string;
  readonly totalPointsLabel: string;
  readonly canManage: boolean;
  readonly backHref: string;
  readonly readOnlyNotice: string | null;
  readonly statusActions: StatusActionVm[];
  readonly ledger: LedgerRowVm[];
  readonly ledgerCount: number;
  readonly actionHref: string;
}

export function buildRedemptionDetailVm(
  redemption: RedemptionView,
  ledger: LedgerView[],
  canManage: boolean,
  keys: Record<string, string>,
): RedemptionDetailVm {
  const actions = redemptionActions(redemption.status, canManage, keys);
  let readOnlyNotice: string | null = null;
  if (!canManage) readOnlyNotice = '仅积分管理员可执行审核、发放、核销与取消动作。';
  else if (actions.length === 0) readOnlyNotice = `当前状态「${REDEMPTION_STATUS_LABELS[redemption.status as keyof typeof REDEMPTION_STATUS_LABELS] ?? redemption.status}」已无可用动作。`;
  return {
    redemption,
    statusTone: redemptionStatusTone(redemption.status),
    totalPointsLabel: `${pointsLabel(redemption.totalPoints)} 分`,
    canManage,
    backHref: '/incentive/redemptions',
    readOnlyNotice,
    statusActions: actions,
    ledger: ledger.map(toLedgerRowVm),
    ledgerCount: ledger.length,
    actionHref: `/incentive/redemptions/${redemption.id}/action`,
  };
}
