/**
 * terminals 变动单契约：terminal_changes（TEC-；transfer/assign/return/repair/scrap/dispose）。
 * pending → approved / rejected / cancelled；批准时同事务执行设备变更并写设备履历 action='change'。
 */
import { z } from 'zod';
import { TERMINAL_CHANGE_STATUSES, TERMINAL_CHANGE_TYPES } from './constants.js';
import {
  actionCommentBodySchema,
  changeIdSchema,
  deviceIdSchema,
  idRefSchema,
  itemEnvelope,
  listEnvelope,
  normalizePageQuery,
} from './schema-base.js';

const changeTypeSchema = z.enum(TERMINAL_CHANGE_TYPES);
const changeStatusSchema = z.enum(TERMINAL_CHANGE_STATUSES);
const optDep = z.union([idRefSchema('DEP', '科室编号'), z.literal(''), z.null()]);
const optStaff = z.union([idRefSchema('STF', '员工编号'), z.literal(''), z.null()]);

export const terminalChangeViewSchema = z.object({
  id: z.string(),
  deviceId: z.string(),
  deviceAssetCode: z.string().nullable(),
  deviceName: z.string().nullable(),
  changeType: z.string(),
  changeTypeLabel: z.string(),
  fromDepartmentId: z.string().nullable(),
  fromDepartmentName: z.string().nullable(),
  toDepartmentId: z.string().nullable(),
  toDepartmentName: z.string().nullable(),
  fromStaffId: z.string().nullable(),
  fromStaffName: z.string().nullable(),
  toStaffId: z.string().nullable(),
  toStaffName: z.string().nullable(),
  reason: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  requestedBy: z.string(),
  requestedByName: z.string().nullable(),
  decidedBy: z.string().nullable(),
  decidedByName: z.string().nullable(),
  decidedAt: z.string().nullable(),
  decisionComment: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type TerminalChangeView = z.infer<typeof terminalChangeViewSchema>;

export const terminalChangeListResponseSchema = listEnvelope(terminalChangeViewSchema);
export const terminalChangeResponseSchema = itemEnvelope(terminalChangeViewSchema);

const changeListFields = {
  q: z.string().trim().max(100).optional(),
  changeType: changeTypeSchema.optional(),
  status: changeStatusSchema.optional(),
  deviceId: deviceIdSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

export const listTerminalChangesQuerySchema = z.object(changeListFields).strict();
export type ListTerminalChangesQuery = z.infer<typeof listTerminalChangesQuerySchema>;

export const terminalChangeIdParamSchema = z.object({ id: changeIdSchema }).strict();

export const createTerminalChangeBodySchema = z
  .object({
    deviceId: deviceIdSchema,
    changeType: changeTypeSchema,
    toDepartmentId: optDep.optional(),
    toStaffId: optStaff.optional(),
    reason: z.string().trim().min(1).max(1000),
  })
  .strict();
export type CreateTerminalChangeBody = z.infer<typeof createTerminalChangeBodySchema>;

/** 变动单批准/驳回：评论区 + 可选幂等键（决定人取当前登录主体）。 */
export const terminalChangeDecideBodySchema = actionCommentBodySchema;
export type TerminalChangeDecideBody = z.infer<typeof terminalChangeDecideBodySchema>;

/** 变动单取消：仅 expectedVersion + 可选说明（写入 decision_comment 供追踪）。 */
export const terminalChangeCancelBodySchema = actionCommentBodySchema;
export type TerminalChangeCancelBody = z.infer<typeof terminalChangeCancelBodySchema>;

// ---- SSR ----
export const terminalChangeListPageQuerySchema = z.preprocess(normalizePageQuery, z.object(changeListFields).strict());
export type TerminalChangeListPageQuery = z.infer<typeof terminalChangeListPageQuerySchema>;

/** 发起变动单表单页查询：支持 ?deviceId= 预选设备（非法值忽略，仅作下拉预选）。 */
export const terminalChangeNewPageQuerySchema = z.preprocess(
  normalizePageQuery,
  z.object({ deviceId: z.string().trim().max(64).optional() }).strict(),
);
export type TerminalChangeNewPageQuery = z.infer<typeof terminalChangeNewPageQuerySchema>;

export const terminalChangeFormSchema = z
  .object({
    deviceId: deviceIdSchema,
    changeType: changeTypeSchema,
    toDepartmentId: z.union([idRefSchema('DEP', '科室编号'), z.literal('')]).default(''),
    toStaffId: z.union([idRefSchema('STF', '员工编号'), z.literal('')]).default(''),
    reason: z.string().trim().min(1).max(1000),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type TerminalChangeForm = z.infer<typeof terminalChangeFormSchema>;

/** SSR 批准/驳回/取消动作表单。 */
export const terminalChangeActionFormSchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    comment: z.string().trim().max(1000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type TerminalChangeActionForm = z.infer<typeof terminalChangeActionFormSchema>;
