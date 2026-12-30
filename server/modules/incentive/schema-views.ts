/**
 * incentive API 视图契约（zod）：积分规则 / 积分账户 / 积分流水 / 兑换商品 / 兑换单 / 榜单条目视图与响应信封。
 * 积分一律为整数；日期 YYYY-MM-DD，时间 YYYY-MM-DD HH:mm（Asia/Shanghai）。
 */
import { z } from 'zod';
import { itemEnvelope, listEnvelope, okEnvelope, pageMetaSchema } from './schema-common.js';

export const ruleViewSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  category: z.string(),
  categoryLabel: z.string(),
  points: z.number(),
  maxPerMonth: z.number().nullable(),
  description: z.string(),
  isActive: z.boolean(),
  createdBy: z.string(),
  createdByName: z.string(),
  updatedBy: z.string(),
  updatedByName: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type RuleView = z.infer<typeof ruleViewSchema>;

export const accountViewSchema = z.object({
  id: z.string(),
  userId: z.string(),
  username: z.string(),
  displayName: z.string(),
  departmentId: z.string().nullable(),
  departmentName: z.string().nullable(),
  balance: z.number(),
  totalEarned: z.number(),
  totalSpent: z.number(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AccountView = z.infer<typeof accountViewSchema>;

export const ledgerViewSchema = z.object({
  id: z.string(),
  accountId: z.string(),
  userId: z.string(),
  userName: z.string(),
  departmentId: z.string().nullable(),
  departmentName: z.string().nullable(),
  entryType: z.string(),
  entryTypeLabel: z.string(),
  points: z.number(),
  signedPoints: z.string(),
  balanceAfter: z.number(),
  sourceType: z.string(),
  sourceTypeLabel: z.string(),
  sourceId: z.string(),
  ruleId: z.string().nullable(),
  ruleName: z.string().nullable(),
  redemptionId: z.string().nullable(),
  operatorId: z.string(),
  operatorName: z.string(),
  occurredOn: z.string(),
  note: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type LedgerView = z.infer<typeof ledgerViewSchema>;

export const rewardViewSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  category: z.string(),
  categoryLabel: z.string(),
  pointsCost: z.number(),
  stock: z.number(),
  redeemedCount: z.number(),
  description: z.string(),
  isActive: z.boolean(),
  createdBy: z.string(),
  createdByName: z.string(),
  updatedBy: z.string(),
  updatedByName: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type RewardView = z.infer<typeof rewardViewSchema>;

export const redemptionViewSchema = z.object({
  id: z.string(),
  rewardId: z.string(),
  rewardName: z.string(),
  accountId: z.string(),
  userId: z.string(),
  userName: z.string(),
  departmentId: z.string().nullable(),
  departmentName: z.string().nullable(),
  pointsCost: z.number(),
  quantity: z.number(),
  totalPoints: z.number(),
  status: z.string(),
  statusLabel: z.string(),
  remark: z.string(),
  reviewNote: z.string(),
  reviewedBy: z.string().nullable(),
  reviewedByName: z.string().nullable(),
  reviewedAt: z.string(),
  issuedBy: z.string().nullable(),
  issuedByName: z.string().nullable(),
  issuedAt: z.string(),
  verifiedBy: z.string().nullable(),
  verifiedByName: z.string().nullable(),
  verifiedAt: z.string(),
  cancelledBy: z.string().nullable(),
  cancelledByName: z.string().nullable(),
  cancelledAt: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type RedemptionView = z.infer<typeof redemptionViewSchema>;

export const leaderboardEntryViewSchema = z.object({
  rank: z.number(),
  subjectId: z.string(),
  subjectName: z.string(),
  departmentId: z.string().nullable(),
  departmentName: z.string().nullable(),
  totalPoints: z.number(),
  entryCount: z.number(),
});
export type LeaderboardEntryView = z.infer<typeof leaderboardEntryViewSchema>;

export const leaderboardResponseSchema = okEnvelope(
  z.object({
    scope: z.string(),
    scopeLabel: z.string(),
    period: z.string(),
    periodLabel: z.string(),
    periodKey: z.string(),
    from: z.string(),
    to: z.string(),
    items: z.array(leaderboardEntryViewSchema),
  }),
).extend({ meta: pageMetaSchema.optional() });
export const leaderboardListResponseSchema = listEnvelope(leaderboardEntryViewSchema);

export const ruleListResponseSchema = listEnvelope(ruleViewSchema);
export const ruleResponseSchema = itemEnvelope(ruleViewSchema);
export const accountListResponseSchema = listEnvelope(accountViewSchema);
export const accountResponseSchema = itemEnvelope(accountViewSchema);
export const ledgerListResponseSchema = listEnvelope(ledgerViewSchema);
export const ledgerResponseSchema = itemEnvelope(ledgerViewSchema);
export const rewardListResponseSchema = listEnvelope(rewardViewSchema);
export const rewardResponseSchema = itemEnvelope(rewardViewSchema);
export const redemptionListResponseSchema = listEnvelope(redemptionViewSchema);
export const redemptionResponseSchema = itemEnvelope(redemptionViewSchema);
