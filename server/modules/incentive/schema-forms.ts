/**
 * incentive SSR 表单 schema（application/x-www-form-urlencoded）：规则/商品/积分调整/兑换 表单与动作表单。
 * 与 API 请求体共享同一组字段规则（整数积分 / 编码 / 日期 / 枚举）。
 */
import { z } from 'zod';
import {
  LEDGER_SOURCE_TYPES,
  REDEMPTION_ACTIONS,
  REDEMPTION_MAX_QUANTITY,
  REWARD_CATEGORIES,
  RULE_CATEGORIES,
} from './constants.js';
import {
  adjustPointsSchema,
  boolField,
  dateSchema,
  idRefSchema,
  intRange,
  optionalMaxPerMonth,
  rewardCodeSchema,
  ruleCodeSchema,
} from './schema-common.js';

const idemKey = z.string().trim().max(128).optional();
const expectedVersionField = z.coerce.number().int().min(1).optional();
/** 用户编号：与 users.id 一致（种子 USR-0001、夹具 USR-T-ADMIN 等；存在性由业务校验 422）。 */
const userIdRef = z.string().trim().min(1).max(64);

export const ruleFormSchema = z
  .object({
    code: ruleCodeSchema,
    name: z.string().trim().min(1).max(100),
    category: z.enum(RULE_CATEGORIES).default('repair'),
    points: intRange(1, 100000, '积分值'),
    maxPerMonth: optionalMaxPerMonth,
    description: z.string().trim().max(500).default(''),
    isActive: boolField.optional(),
    expectedVersion: expectedVersionField,
    _idempotencyKey: idemKey,
  })
  .strict();
export type RuleForm = z.infer<typeof ruleFormSchema>;

export const toggleFormSchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    _idempotencyKey: idemKey,
  })
  .strict();

export const awardFormSchema = z
  .object({
    userId: userIdRef,
    ruleId: z.union([idRefSchema('IRL', '规则编号'), z.literal('')]).optional().transform((v) => (v ? v : null)),
    points: z.union([intRange(1, 1000000, '发放积分'), z.literal('')]).optional().transform((v) => (v === '' || v === undefined ? undefined : v)),
    sourceType: z.union([z.enum(LEDGER_SOURCE_TYPES), z.literal('')]).optional(),
    sourceId: z.string().trim().max(100).default(''),
    occurredOn: z.union([dateSchema, z.literal('')]).optional().transform((v) => (v ? v : null)),
    note: z.string().trim().max(500).default(''),
    _idempotencyKey: idemKey,
  })
  .strict();
export type AwardForm = z.infer<typeof awardFormSchema>;

export const adjustFormSchema = z
  .object({
    userId: userIdRef,
    points: adjustPointsSchema,
    occurredOn: z.union([dateSchema, z.literal('')]).optional().transform((v) => (v ? v : null)),
    note: z.string().trim().max(500).default(''),
    _idempotencyKey: idemKey,
  })
  .strict();
export type AdjustForm = z.infer<typeof adjustFormSchema>;

export const rewardFormSchema = z
  .object({
    code: rewardCodeSchema,
    name: z.string().trim().min(1).max(100),
    category: z.enum(REWARD_CATEGORIES).default('other'),
    pointsCost: intRange(1, 1000000, '所需积分'),
    stock: intRange(0, 1000000, '库存').default(0),
    description: z.string().trim().max(1000).default(''),
    isActive: boolField.optional(),
    expectedVersion: expectedVersionField,
    _idempotencyKey: idemKey,
  })
  .strict();
export type RewardForm = z.infer<typeof rewardFormSchema>;

export const redeemFormSchema = z
  .object({
    rewardId: idRefSchema('IRW', '商品编号'),
    quantity: intRange(1, REDEMPTION_MAX_QUANTITY, '兑换数量').default(1),
    remark: z.string().trim().max(500).default(''),
    _idempotencyKey: idemKey,
  })
  .strict();
export type RedeemForm = z.infer<typeof redeemFormSchema>;

export const redemptionActionFormSchema = z
  .object({
    action: z.enum(REDEMPTION_ACTIONS),
    expectedVersion: z.coerce.number().int().min(1),
    reviewNote: z.string().trim().max(500).default(''),
    _idempotencyKey: idemKey,
  })
  .strict();
export type RedemptionActionForm = z.infer<typeof redemptionActionFormSchema>;
