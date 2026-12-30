/**
 * incentive API 契约（zod .strict()）：列表查询 / 路径参数 / 写命令请求体 / SSR 页面查询。
 * 视图与响应信封见 schema-views.ts；SSR 表单 schema 见 schema-forms.ts。
 * 积分一律为整数（INTEGER），日期 YYYY-MM-DD，期间 YYYY-MM。
 */
import { z } from 'zod';
import {
  LEADERBOARD_PERIODS,
  LEADERBOARD_SCOPES,
  LEDGER_ENTRY_TYPES,
  LEDGER_SOURCE_TYPES,
  REDEMPTION_ACTIONS,
  REDEMPTION_MAX_QUANTITY,
  REDEMPTION_STATUSES,
  REWARD_CATEGORIES,
  RULE_CATEGORIES,
} from './constants.js';
import {
  adjustPointsSchema,
  boolField,
  dateSchema,
  dropEmptyStrings,
  emptyQuerySchema,
  idRefSchema,
  intRange,
  optionalBoolQuery,
  optionalDate,
  optionalIdRef,
  optionalMaxPerMonth,
  optionalQueryIdRef,
  rewardCodeSchema,
  ruleCodeSchema,
} from './schema-common.js';

export { emptyQuerySchema };
export * from './schema-views.js';

const ruleCategorySchema = z.enum(RULE_CATEGORIES);
const rewardCategorySchema = z.enum(REWARD_CATEGORIES);
const redemptionStatusSchema = z.enum(REDEMPTION_STATUSES);
const redemptionActionSchema = z.enum(REDEMPTION_ACTIONS);
const ledgerEntryTypeSchema = z.enum(LEDGER_ENTRY_TYPES);
const ledgerSourceTypeSchema = z.enum(LEDGER_SOURCE_TYPES);
const scopeSchema = z.enum(LEADERBOARD_SCOPES);
const periodTypeSchema = z.enum(LEADERBOARD_PERIODS);
const activeQuerySchema = z.enum(['true', 'false']);
const periodKeySchema = z.string().trim().regex(/^(\d{4}-(0[1-9]|1[0-2])|\d{4})$/, '周期格式应为 YYYY-MM 或 YYYY');

const ruleIdSchema = idRefSchema('IRL', '规则编号');
const rewardIdSchema = idRefSchema('IRW', '商品编号');
const redemptionIdSchema = idRefSchema('IRD', '兑换单编号');
const ledgerIdSchema = idRefSchema('ILD', '流水编号');
/** 用户编号：与 users.id 一致（种子 USR-0001、夹具 USR-T-ADMIN 等，宽松格式 1–64 位，存在性由业务校验 422）。 */
export const userRefSchema = z.string().trim().min(1).max(64);

// ---- 列表查询 / 路径参数 ----

const pageBase = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

const listRulesBase = {
  q: z.string().trim().max(100).optional(),
  category: ruleCategorySchema.optional(),
  active: activeQuerySchema.optional(),
  ...pageBase,
};
export const listRulesQuerySchema = z.object(listRulesBase).strict();
export type ListRulesQuery = z.infer<typeof listRulesQuerySchema>;

const listPointsBase = {
  q: z.string().trim().max(100).optional(),
  departmentId: optionalQueryIdRef('DEP', '科室编号'),
  ...pageBase,
};
export const listPointsQuerySchema = z.object(listPointsBase).strict();
export type ListPointsQuery = z.infer<typeof listPointsQuerySchema>;

const listLedgerBase = {
  q: z.string().trim().max(100).optional(),
  userId: z.string().trim().min(1).max(64).optional(),
  entryType: ledgerEntryTypeSchema.optional(),
  from: dateSchema.optional(),
  to: dateSchema.optional(),
  ...pageBase,
};
export const listLedgerQuerySchema = z.object(listLedgerBase).strict();
export type ListLedgerQuery = z.infer<typeof listLedgerQuerySchema>;

const listRewardsBase = {
  q: z.string().trim().max(100).optional(),
  category: rewardCategorySchema.optional(),
  active: activeQuerySchema.optional(),
  ...pageBase,
};
export const listRewardsQuerySchema = z.object(listRewardsBase).strict();
export type ListRewardsQuery = z.infer<typeof listRewardsQuerySchema>;

const listRedemptionsBase = {
  q: z.string().trim().max(100).optional(),
  status: redemptionStatusSchema.optional(),
  rewardId: optionalQueryIdRef('IRW', '商品编号'),
  mine: optionalBoolQuery,
  ...pageBase,
};
export const listRedemptionsQuerySchema = z.object(listRedemptionsBase).strict();
export type ListRedemptionsQuery = z.infer<typeof listRedemptionsQuerySchema>;

const leaderboardBase = {
  scope: scopeSchema.default('personal'),
  period: periodTypeSchema.default('month'),
  periodKey: periodKeySchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};
export const leaderboardQuerySchema = z.object(leaderboardBase).strict();
export type LeaderboardQuery = z.infer<typeof leaderboardQuerySchema>;

export const ruleIdParamSchema = z.object({ id: ruleIdSchema }).strict();
export const rewardIdParamSchema = z.object({ id: rewardIdSchema }).strict();
export const redemptionIdParamSchema = z.object({ id: redemptionIdSchema }).strict();
export const ledgerIdParamSchema = z.object({ id: ledgerIdSchema }).strict();

// ---- 积分规则写命令 ----

export const createRuleBodySchema = z
  .object({
    code: ruleCodeSchema,
    name: z.string().trim().min(1).max(100),
    category: ruleCategorySchema.default('repair'),
    points: intRange(1, 100000, '积分值'),
    maxPerMonth: optionalMaxPerMonth,
    description: z.string().trim().max(500).default(''),
    isActive: boolField.default(true),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type CreateRuleBody = z.infer<typeof createRuleBodySchema>;

export const updateRuleBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    code: ruleCodeSchema,
    name: z.string().trim().min(1).max(100),
    category: ruleCategorySchema.default('repair'),
    points: intRange(1, 100000, '积分值'),
    maxPerMonth: optionalMaxPerMonth,
    description: z.string().trim().max(500).default(''),
  })
  .strict();
export type UpdateRuleBody = z.infer<typeof updateRuleBodySchema>;

export const toggleRuleBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
  })
  .strict();
export type ToggleRuleBody = z.infer<typeof toggleRuleBodySchema>;

// ---- 积分发放 / 人工调整 ----

export const awardPointsBodySchema = z
  .object({
    userId: userRefSchema,
    ruleId: optionalIdRef('IRL', '规则编号'),
    points: intRange(1, 1000000, '发放积分').optional(),
    sourceType: ledgerSourceTypeSchema.optional(),
    sourceId: z.string().trim().max(100).default(''),
    occurredOn: optionalDate,
    note: z.string().trim().max(500).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (!val.ruleId && val.points === undefined) {
      ctx.addIssue({ code: 'custom', path: ['points'], message: '未指定规则时必须填写发放积分' });
    }
  });
export type AwardPointsBody = z.infer<typeof awardPointsBodySchema>;

export const adjustPointsBodySchema = z
  .object({
    userId: userRefSchema,
    points: adjustPointsSchema,
    occurredOn: optionalDate,
    note: z.string().trim().max(500).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type AdjustPointsBody = z.infer<typeof adjustPointsBodySchema>;

// ---- 兑换商品写命令 ----

export const createRewardBodySchema = z
  .object({
    code: rewardCodeSchema,
    name: z.string().trim().min(1).max(100),
    category: rewardCategorySchema.default('other'),
    pointsCost: intRange(1, 1000000, '所需积分'),
    stock: intRange(0, 1000000, '库存').default(0),
    description: z.string().trim().max(1000).default(''),
    isActive: boolField.default(true),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type CreateRewardBody = z.infer<typeof createRewardBodySchema>;

export const updateRewardBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    code: rewardCodeSchema,
    name: z.string().trim().min(1).max(100),
    category: rewardCategorySchema.default('other'),
    pointsCost: intRange(1, 1000000, '所需积分'),
    stock: intRange(0, 1000000, '库存'),
    description: z.string().trim().max(1000).default(''),
  })
  .strict();
export type UpdateRewardBody = z.infer<typeof updateRewardBodySchema>;

export const toggleRewardBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
  })
  .strict();
export type ToggleRewardBody = z.infer<typeof toggleRewardBodySchema>;

// ---- 兑换申请写命令 ----

export const createRedemptionBodySchema = z
  .object({
    rewardId: rewardIdSchema,
    quantity: intRange(1, REDEMPTION_MAX_QUANTITY, '兑换数量').default(1),
    remark: z.string().trim().max(500).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type CreateRedemptionBody = z.infer<typeof createRedemptionBodySchema>;

export const redemptionActionBodySchema = z
  .object({
    action: redemptionActionSchema,
    expectedVersion: z.coerce.number().int().min(1),
    reviewNote: z.string().trim().max(500).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type RedemptionActionBody = z.infer<typeof redemptionActionBodySchema>;

// ---- SSR 页面查询 ----

export const ruleListPageQuerySchema = z.preprocess(dropEmptyStrings, z.object(listRulesBase).strict());
export type RuleListPageQuery = z.infer<typeof ruleListPageQuerySchema>;
export const pointListPageQuerySchema = z.preprocess(dropEmptyStrings, z.object(listPointsBase).strict());
export type PointListPageQuery = z.infer<typeof pointListPageQuerySchema>;
export const ledgerListPageQuerySchema = z.preprocess(dropEmptyStrings, z.object(listLedgerBase).strict());
export type LedgerListPageQuery = z.infer<typeof ledgerListPageQuerySchema>;
export const rewardListPageQuerySchema = z.preprocess(dropEmptyStrings, z.object(listRewardsBase).strict());
export type RewardListPageQuery = z.infer<typeof rewardListPageQuerySchema>;
export const redemptionListPageQuerySchema = z.preprocess(dropEmptyStrings, z.object(listRedemptionsBase).strict());
export type RedemptionListPageQuery = z.infer<typeof redemptionListPageQuerySchema>;
export const leaderboardPageQuerySchema = z.preprocess(dropEmptyStrings, z.object(leaderboardBase).strict());
export type LeaderboardPageQuery = z.infer<typeof leaderboardPageQuerySchema>;
