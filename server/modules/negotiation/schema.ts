/**
 * negotiation API 契约（zod .strict()）与 SSR 页面/表单 schema。
 * 状态机：draft → open ⇄ paused → signoff → archived（archived 只读 409 ARCHIVED_READONLY）。
 * 轮次：draft/open 且无开放轮次时可开新轮次；open 且轮次开放时可关轮次/报价；结束自动关轮。
 */
import { z } from 'zod';
import {
  LOG_VISIBILITIES,
  NEGOTIATION_STATUSES,
  SIGN_OFF_DECISIONS,
  MAX_AMOUNT,
} from './constants.js';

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
  503: errorEnvelopeSchema,
} as const;

export const pageMetaSchema = z.object({ page: z.number(), pageSize: z.number(), total: z.number() });

export function listEnvelope<T extends z.ZodType>(item: T) {
  return z.object({ success: z.literal(true), data: z.object({ items: z.array(item) }), meta: pageMetaSchema.optional() });
}

export function itemEnvelope<T extends z.ZodType>(item: T) {
  return okEnvelope(z.object({ item }));
}

// ---- 通用字段规则 ----
const statusSchema = z.enum(NEGOTIATION_STATUSES);
const visibilitySchema = z.enum(LOG_VISIBILITIES);
const decisionSchema = z.enum(SIGN_OFF_DECISIONS);
const idRefSchema = (prefix: string) => z.string().trim().regex(new RegExp(`^${prefix}-[A-Za-z0-9_-]{6,64}$`), '编号格式不正确');

export const amountSchema = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^\d{1,12}(\.\d{1,2})?$/.test(v) && Number(v) > 0 && Number(v) <= MAX_AMOUNT, '金额格式不正确（须为大于 0 且最多两位小数的数值）');

// ---- 视图（API 输出） ----
export const negotiationViewSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  hostId: z.string(),
  hostName: z.string(),
  roundOpen: z.boolean(),
  currentRoundNo: z.number(),
  pausedAt: z.string().nullable(),
  endedAt: z.string().nullable(),
  archivedAt: z.string().nullable(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type NegotiationView = z.infer<typeof negotiationViewSchema>;

export const roundViewSchema = z.object({
  id: z.number(),
  roundNo: z.number(),
  status: z.string(),
  openedByName: z.string(),
  closedByName: z.string(),
  openedAt: z.string(),
  closedAt: z.string().nullable(),
});
export type RoundView = z.infer<typeof roundViewSchema>;

export const quoteViewSchema = z.object({
  id: z.string(),
  negotiationId: z.string(),
  roundId: z.number(),
  roundNo: z.number(),
  supplierId: z.string(),
  supplierName: z.string(),
  amount: z.string(),
  note: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  submittedByName: z.string(),
  returnedByName: z.string(),
  returnedReason: z.string(),
  returnedAt: z.string().nullable(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type QuoteView = z.infer<typeof quoteViewSchema>;

export const logViewSchema = z.object({
  id: z.number(),
  visibility: visibilitySchema,
  action: z.string(),
  actorName: z.string(),
  message: z.string(),
  createdAt: z.string(),
});
export type LogView = z.infer<typeof logViewSchema>;

export const signoffViewSchema = z.object({
  id: z.number(),
  signerId: z.string(),
  signerName: z.string(),
  decision: z.string(),
  decisionLabel: z.string(),
  comment: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type SignoffView = z.infer<typeof signoffViewSchema>;

export const participantViewSchema = z.object({
  id: z.number(),
  userId: z.string(),
  displayName: z.string(),
  role: z.string(),
  supplierId: z.string().nullable(),
  supplierName: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  micMuted: z.boolean(),
  cameraEnabled: z.boolean(),
  checkedInAt: z.string(),
  admittedAt: z.string().nullable(),
});
export type ParticipantView = z.infer<typeof participantViewSchema>;

export const recordingViewSchema = z.object({
  id: z.string(),
  egressId: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  startedByName: z.string(),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
  errorMessage: z.string(),
});
export type RecordingView = z.infer<typeof recordingViewSchema>;

export const negotiationDetailViewSchema = z.object({
  negotiation: negotiationViewSchema,
  rounds: z.array(roundViewSchema),
  quotes: z.array(quoteViewSchema),
  logs: z.array(logViewSchema),
  signoffs: z.array(signoffViewSchema),
  participants: z.array(participantViewSchema),
  recordings: z.array(recordingViewSchema),
  viewer: z.object({
    isHost: z.boolean(),
    isSupplierScoped: z.boolean(),
    supplierId: z.string().nullable(),
    canHost: z.boolean(),
    canQuote: z.boolean(),
    canSignoff: z.boolean(),
    canArchive: z.boolean(),
    canEdit: z.boolean(),
    livekitConfigured: z.boolean(),
    egressEnabled: z.boolean(),
  }),
});
export type NegotiationDetailView = z.infer<typeof negotiationDetailViewSchema>;

export const negotiationListResponseSchema = listEnvelope(negotiationViewSchema);
export const negotiationResponseSchema = itemEnvelope(negotiationViewSchema);
export const negotiationDetailResponseSchema = okEnvelope(negotiationDetailViewSchema);
export const quoteResponseSchema = itemEnvelope(quoteViewSchema);
export const livekitTokenResponseSchema = okEnvelope(
  z.object({ token: z.string(), url: z.string(), roomName: z.string(), identity: z.string(), expiresInSeconds: z.number() }),
);
export const recordingResponseSchema = itemEnvelope(recordingViewSchema);

// ---- API 查询 / 参数 / 请求体 ----
export const listNegotiationsQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    status: statusSchema.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
export type ListNegotiationsQuery = z.infer<typeof listNegotiationsQuerySchema>;

export const negotiationIdParamSchema = z.object({ id: idRefSchema('NEG') }).strict();

export const createNegotiationBodySchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(5000).default(''),
    hostId: z.string().trim().min(1).max(64).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type CreateNegotiationBody = z.infer<typeof createNegotiationBodySchema>;

export const updateNegotiationBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(5000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type UpdateNegotiationBody = z.infer<typeof updateNegotiationBodySchema>;

const versioned = { expectedVersion: z.coerce.number().int().min(1), _idempotencyKey: z.string().trim().max(128).optional() };

export const registerBodySchema = z
  .object({
    ...versioned,
    role: z.enum(['member', 'supplier']).default('member'),
    supplierId: z.string().trim().min(1).max(64).optional(),
  })
  .strict();
export type RegisterBody = z.infer<typeof registerBodySchema>;

export const admitBodySchema = z.object({ ...versioned, userId: z.string().trim().min(1).max(64) }).strict();
export type AdmitBody = z.infer<typeof admitBodySchema>;

export const muteBodySchema = z.object({ ...versioned, userId: z.string().trim().min(1).max(64), muted: z.boolean() }).strict();
export type MuteBody = z.infer<typeof muteBodySchema>;

export const actionBodySchema = z.object({ ...versioned }).strict();
export type ActionBody = z.infer<typeof actionBodySchema>;

export const quoteSubmitBodySchema = z
  .object({
    ...versioned,
    amount: amountSchema,
    note: z.string().trim().max(500).default(''),
    supplierId: z.string().trim().min(1).max(64).optional(),
  })
  .strict();
export type QuoteSubmitBody = z.infer<typeof quoteSubmitBodySchema>;

export const quoteReturnBodySchema = z
  .object({ ...versioned, quoteId: idRefSchema('NQ'), reason: z.string().trim().max(500).default('') })
  .strict();
export type QuoteReturnBody = z.infer<typeof quoteReturnBodySchema>;

export const signoffBodySchema = z
  .object({ ...versioned, decision: decisionSchema, comment: z.string().trim().max(1000).default('') })
  .strict();
export type SignoffBody = z.infer<typeof signoffBodySchema>;

export const recordingStartBodySchema = z.object({ ...versioned }).strict();
export const recordingStopBodySchema = z.object({ ...versioned, recordingId: idRefSchema('NRC') }).strict();
export type RecordingStopBody = z.infer<typeof recordingStopBodySchema>;

export const livekitTokenBodySchema = z.object({}).strict();

// ---- SSR 页面查询 / 表单（application/x-www-form-urlencoded） ----
function dropEmptyStrings(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v !== '') out[k] = v;
  }
  return out;
}

export const negotiationListPageQuerySchema = z.preprocess(
  dropEmptyStrings,
  z
    .object({
      q: z.string().trim().max(100).optional(),
      status: statusSchema.optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
    })
    .strict(),
);
export type NegotiationListPageQuery = z.infer<typeof negotiationListPageQuerySchema>;

export const negotiationFormSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(5000).default(''),
    expectedVersion: z.coerce.number().int().min(1).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type NegotiationForm = z.infer<typeof negotiationFormSchema>;

export const negotiationRegisterFormSchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    role: z.enum(['member', 'supplier']).default('member'),
    supplierId: z.string().trim().max(64).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();

export const negotiationAdmitFormSchema = z
  .object({ expectedVersion: z.coerce.number().int().min(1), userId: z.string().trim().min(1).max(64), _idempotencyKey: z.string().trim().max(128).optional() })
  .strict();

export const negotiationMuteFormSchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    userId: z.string().trim().min(1).max(64),
    muted: z.enum(['true', 'false']).transform((v) => v === 'true'),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();

export const negotiationActionFormSchema = z
  .object({ expectedVersion: z.coerce.number().int().min(1), _idempotencyKey: z.string().trim().max(128).optional() })
  .strict();

export const negotiationQuoteFormSchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    amount: amountSchema,
    note: z.string().trim().max(500).default(''),
    supplierId: z.string().trim().max(64).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();

export const negotiationQuoteReturnFormSchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    quoteId: idRefSchema('NQ'),
    reason: z.string().trim().max(500).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();

export const negotiationSignoffFormSchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    decision: decisionSchema,
    comment: z.string().trim().max(1000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();

export const negotiationRecordingStopFormSchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    recordingId: idRefSchema('NRC'),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
