/**
 * notices API 契约（zod .strict()）与 SSR 页面/表单 schema。
 * 公告状态机：draft（草稿，可编辑/发布）→ published（已发布，可编辑/归档/已读）→ archived（已归档，只读）。
 * 时间输入：datetime-local（YYYY-MM-DDTHH:mm，无时区）按 Asia/Shanghai（+08:00）解释；带 Z/偏移量的 ISO 串原样保留。
 */
import { z } from 'zod';
import {
  NOTICE_CATEGORIES,
  NOTICE_LEVELS,
  NOTICE_READ_STATES,
  NOTICE_STATUSES,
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
} as const;

export const pageMetaSchema = z.object({ page: z.number(), pageSize: z.number(), total: z.number() });

export function listEnvelope<T extends z.ZodType>(item: T) {
  return z.object({ success: z.literal(true), data: z.object({ items: z.array(item) }), meta: pageMetaSchema.optional() });
}

export function itemEnvelope<T extends z.ZodType>(item: T) {
  return okEnvelope(z.object({ item }));
}

// ---- 通用字段规则 ----
const categorySchema = z.enum(NOTICE_CATEGORIES);
const levelSchema = z.enum(NOTICE_LEVELS);
const statusSchema = z.enum(NOTICE_STATUSES);
const readStateSchema = z.enum(NOTICE_READ_STATES);
const idRefSchema = (prefix: string) => z.string().trim().regex(new RegExp(`^${prefix}-[A-Za-z0-9_-]{6,64}$`), '公告编号格式不正确');

const DT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:?\d{2})?$/;
const NAIVE_DT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;

/** 把 datetime-local 的无时区时间按 +08:00 归一化为带偏移量的 ISO 串；其余原样返回。 */
export function normalizeDateTime(raw: string): string {
  const v = raw.trim();
  if (NAIVE_DT_RE.test(v)) return `${v.length === 16 ? `${v}:00` : v}+08:00`;
  return v;
}

function isValidDateTime(raw: string): boolean {
  return !Number.isNaN(Date.parse(normalizeDateTime(raw)));
}

const dateTimeSchema = z
  .string()
  .trim()
  .regex(DT_RE, '时间格式应为 YYYY-MM-DDTHH:mm')
  .refine(isValidDateTime, '时间格式应为 YYYY-MM-DDTHH:mm')
  .transform(normalizeDateTime);

const optionalDateTime = z
  .union([dateTimeSchema, z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === undefined || v === null || v === '' ? null : v));

/** 校验 expireAt 不得早于 publishAt（两者均已归一化为带时区串）。 */
function checkExpireAfterPublish(
  val: { publishAt?: string | null; expireAt?: string | null },
  ctx: z.RefinementCtx,
): void {
  if (!val.publishAt || !val.expireAt) return;
  if (Date.parse(val.expireAt) < Date.parse(val.publishAt)) {
    ctx.addIssue({ code: 'custom', path: ['expireAt'], message: '失效时间不得早于发布时间' });
  }
}

const pinnedQuerySchema = z.enum(['true', 'false']).optional();

// ---- 视图（API 输出） ----
export const noticeViewSchema = z.object({
  id: z.string(),
  title: z.string(),
  category: z.string(),
  categoryLabel: z.string(),
  level: z.string(),
  levelLabel: z.string(),
  content: z.string(),
  isPinned: z.boolean(),
  status: z.string(),
  statusLabel: z.string(),
  publishAt: z.string().nullable(),
  expireAt: z.string().nullable(),
  createdBy: z.string(),
  createdByName: z.string(),
  version: z.number(),
  isRead: z.boolean(),
  readAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type NoticeView = z.infer<typeof noticeViewSchema>;

export const noticeListResponseSchema = listEnvelope(noticeViewSchema);
export const noticeResponseSchema = itemEnvelope(noticeViewSchema);
export const unreadCountResponseSchema = okEnvelope(z.object({ unreadCount: z.number() }));

// ---- API 查询 / 参数 / 请求体 ----
export const listNoticesQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    category: categorySchema.optional(),
    level: levelSchema.optional(),
    status: statusSchema.optional(),
    readState: readStateSchema.default('all'),
    pinned: pinnedQuerySchema,
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
export type ListNoticesQuery = z.infer<typeof listNoticesQuerySchema>;

export const noticeIdParamSchema = z.object({ id: idRefSchema('NT') }).strict();

export const createNoticeBodySchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    category: categorySchema.default('announcement'),
    level: levelSchema.default('normal'),
    content: z.string().trim().max(5000).default(''),
    isPinned: z.boolean().default(false),
    publishAt: optionalDateTime,
    expireAt: optionalDateTime,
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict()
  .superRefine(checkExpireAfterPublish);
export type CreateNoticeBody = z.infer<typeof createNoticeBodySchema>;

export const updateNoticeBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    title: z.string().trim().min(1).max(200),
    category: categorySchema.default('announcement'),
    level: levelSchema.default('normal'),
    content: z.string().trim().max(5000).default(''),
    isPinned: z.boolean().default(false),
    publishAt: optionalDateTime,
    expireAt: optionalDateTime,
  })
  .strict()
  .superRefine(checkExpireAfterPublish);
export type UpdateNoticeBody = z.infer<typeof updateNoticeBodySchema>;

export const publishNoticeBodySchema = z.object({ expectedVersion: z.number().int().min(1) }).strict();
export type PublishNoticeBody = z.infer<typeof publishNoticeBodySchema>;
export const archiveNoticeBodySchema = z.object({ expectedVersion: z.number().int().min(1) }).strict();
export type ArchiveNoticeBody = z.infer<typeof archiveNoticeBodySchema>;

// ---- SSR 页面查询 / 表单（application/x-www-form-urlencoded） ----
function dropEmptyStrings(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v !== '') out[k] = v;
  }
  return out;
}

export const noticeListPageQuerySchema = z.preprocess(
  dropEmptyStrings,
  z
    .object({
      q: z.string().trim().max(100).optional(),
      category: categorySchema.optional(),
      level: levelSchema.optional(),
      status: statusSchema.optional(),
      readState: readStateSchema.default('all'),
      pinned: pinnedQuerySchema,
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
    })
    .strict(),
);
export type NoticeListPageQuery = z.infer<typeof noticeListPageQuerySchema>;

const formBool = z.preprocess((v) => v === true || v === 'true' || v === 'on' || v === '1', z.boolean());

export const noticeFormSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    category: categorySchema.default('announcement'),
    level: levelSchema.default('normal'),
    content: z.string().trim().max(5000).default(''),
    isPinned: formBool,
    publishAt: optionalDateTime,
    expireAt: optionalDateTime,
    expectedVersion: z.coerce.number().int().min(1).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict()
  .superRefine(checkExpireAfterPublish);
export type NoticeForm = z.infer<typeof noticeFormSchema>;

export const noticeActionFormSchema = z
  .object({ expectedVersion: z.coerce.number().int().min(1), _idempotencyKey: z.string().trim().max(128).optional() })
  .strict();

export const noticeReadFormSchema = z.object({ _idempotencyKey: z.string().trim().max(128).optional() }).strict();
