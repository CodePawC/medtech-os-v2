/**
 * workorders API 契约（zod .strict()）与 SSR 页面/表单 schema。
 * 状态机：pending_dispatch（待派工）→ dispatched（已派工）→ accepted（已接单）→ arrived（已到场）→
 *   completed（已完工）→ clinically_accepted（临床已验收）→ closed（已关闭）；待派工/已派工/已接单/已到场可取消（cancelled）。
 */
import { z } from 'zod';
import { WORKORDER_PRIORITIES, WORKORDER_STATUSES } from './constants.js';

export const emptyQuerySchema = z.object({}).strict();

export function okEnvelope<T extends z.ZodType>(data: T) {
  return z.object({ success: z.literal(true), data });
}

export const errorEnvelopeSchema = z.object({
  success: z.literal(false),
  error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }),
});

export const errorResponses = {
  400: errorEnvelopeSchema,
  401: errorEnvelopeSchema,
  403: errorEnvelopeSchema,
  404: errorEnvelopeSchema,
  409: errorEnvelopeSchema,
  422: errorEnvelopeSchema,
  429: errorEnvelopeSchema,
} as const;

export const pageMetaSchema = z.object({ page: z.number(), pageSize: z.number(), total: z.number() });

export function listEnvelope<T extends z.ZodType>(item: T) {
  return z.object({ success: z.literal(true), data: z.object({ items: z.array(item) }), meta: pageMetaSchema.optional() });
}

export function itemEnvelope<T extends z.ZodType>(item: T) {
  return okEnvelope(z.object({ item }));
}

// ---- 通用字段规则 ----
const prioritySchema = z.enum(WORKORDER_PRIORITIES);
const statusSchema = z.enum(WORKORDER_STATUSES);
const idRefSchema = (prefix: string) => z.string().trim().regex(new RegExp(`^${prefix}-[A-Za-z0-9_-]{6,64}$`), '工单编号格式不正确');

// ---- 视图（API 输出） ----
export const workorderViewSchema = z.object({
  id: z.string(),
  equipmentId: z.string(),
  equipmentName: z.string(),
  equipmentAssetCode: z.string(),
  reporterId: z.string(),
  reporterName: z.string(),
  department: z.string(),
  contactPhone: z.string(),
  title: z.string(),
  description: z.string(),
  priority: z.string(),
  priorityLabel: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  assignedTo: z.string().nullable(),
  assignedToName: z.string(),
  dispatchNote: z.string(),
  dispatchedAt: z.string().nullable(),
  acceptedAt: z.string().nullable(),
  arrivedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  completionNote: z.string(),
  clinicallyAcceptedAt: z.string().nullable(),
  clinicalNote: z.string(),
  closedAt: z.string().nullable(),
  cancelledAt: z.string().nullable(),
  cancelReason: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type WorkorderView = z.infer<typeof workorderViewSchema>;

export const workorderHistoryItemSchema = z.object({
  id: z.string(),
  workorderId: z.string(),
  workorderVersion: z.number(),
  action: z.string(),
  actionLabel: z.string(),
  fromStatus: z.string().nullable(),
  fromStatusLabel: z.string(),
  toStatus: z.string(),
  toStatusLabel: z.string(),
  operatorId: z.string(),
  operatorName: z.string(),
  comment: z.string(),
  decidedAt: z.string(),
});
export type WorkorderHistoryItem = z.infer<typeof workorderHistoryItemSchema>;

export const workorderListResponseSchema = listEnvelope(workorderViewSchema);
export const workorderResponseSchema = itemEnvelope(workorderViewSchema);
export const workorderHistoryResponseSchema = listEnvelope(workorderHistoryItemSchema);

// ---- API 查询 / 参数 / 请求体 ----
export const listWorkordersQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    status: statusSchema.optional(),
    priority: prioritySchema.optional(),
    equipmentId: z.string().trim().max(64).optional(),
    assignedTo: z.string().trim().max(64).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
export type ListWorkordersQuery = z.infer<typeof listWorkordersQuerySchema>;

export const workorderIdParamSchema = z.object({ id: idRefSchema('WO') }).strict();

const ticketFields = {
  equipmentId: z.string().trim().min(1).max(64),
  department: z.string().trim().max(100).default(''),
  contactPhone: z.string().trim().max(40).default(''),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(5000),
  priority: prioritySchema.default('normal'),
};

export const createWorkorderBodySchema = z
  .object({
    ...ticketFields,
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type CreateWorkorderBody = z.infer<typeof createWorkorderBodySchema>;

export const updateWorkorderBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    ...ticketFields,
  })
  .strict();
export type UpdateWorkorderBody = z.infer<typeof updateWorkorderBodySchema>;

export const dispatchWorkorderBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    assignedTo: z.string().trim().min(1).max(64),
    dispatchNote: z.string().trim().max(2000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type DispatchWorkorderBody = z.infer<typeof dispatchWorkorderBodySchema>;

export const acceptWorkorderBodySchema = z.object({ expectedVersion: z.coerce.number().int().min(1) }).strict();
export const arriveWorkorderBodySchema = z.object({ expectedVersion: z.coerce.number().int().min(1) }).strict();

export const completeWorkorderBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    completionNote: z.string().trim().max(2000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type CompleteWorkorderBody = z.infer<typeof completeWorkorderBodySchema>;

export const clinicalAcceptWorkorderBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    clinicalNote: z.string().trim().max(2000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type ClinicalAcceptWorkorderBody = z.infer<typeof clinicalAcceptWorkorderBodySchema>;

export const closeWorkorderBodySchema = z.object({ expectedVersion: z.coerce.number().int().min(1) }).strict();

export const cancelWorkorderBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    cancelReason: z.string().trim().min(1).max(500),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type CancelWorkorderBody = z.infer<typeof cancelWorkorderBodySchema>;

// ---- SSR 页面查询 / 表单（application/x-www-form-urlencoded） ----
function dropEmptyStrings(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v !== '') out[k] = v;
  }
  return out;
}

export const workorderListPageQuerySchema = z.preprocess(
  dropEmptyStrings,
  z
    .object({
      q: z.string().trim().max(100).optional(),
      status: statusSchema.optional(),
      priority: prioritySchema.optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
    })
    .strict(),
);
export type WorkorderListPageQuery = z.infer<typeof workorderListPageQuerySchema>;

export const workorderFormSchema = z
  .object({
    ...ticketFields,
    expectedVersion: z.coerce.number().int().min(1).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type WorkorderForm = z.infer<typeof workorderFormSchema>;

export const workorderActionFormSchema = z
  .object({ expectedVersion: z.coerce.number().int().min(1), _idempotencyKey: z.string().trim().max(128).optional() })
  .strict();

export const workorderDispatchFormSchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    assignedTo: z.string().trim().min(1).max(64),
    dispatchNote: z.string().trim().max(2000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();

export const workorderCompleteFormSchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    completionNote: z.string().trim().max(2000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();

export const workorderClinicalFormSchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    clinicalNote: z.string().trim().max(2000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();

export const workorderCancelFormSchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    cancelReason: z.string().trim().min(1).max(500),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
