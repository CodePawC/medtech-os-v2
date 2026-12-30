/**
 * portal API 契约（zod .strict()）：统一响应包、字段规则、视图 schema、公开门户 API 与院内门户 API 的查询/参数/请求体。
 * 供应商自助 API 与 SSR 表单 schema 见 schema-supplier.ts。
 * 金额以字符串传输（NUMERIC(14,2) 不经过浮点）；日期为 YYYY-MM-DD；时间按 Asia/Shanghai 解释。
 */
import { z } from 'zod';
import { ANNOUNCEMENT_CATEGORIES, PORTAL_SECTIONS } from './constants.js';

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
export const idRefSchema = (prefix: string) =>
  z.string().trim().regex(new RegExp(`^${prefix}-[A-Za-z0-9_-]{6,64}$`), `${prefix} 编号格式不正确`);

export const idempotencyKeyField = z.string().trim().max(128).optional();

export const slugSchema = z.string().trim().regex(/^[a-z0-9][a-z0-9-]{1,63}$/, 'slug 仅允许小写字母、数字、连字符（2–64 位）');
export const codeNoSchema = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/, '单号仅允许字母、数字、下划线、连字符（3–64 位）');
export const supplierCodeSchema = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{1,31}$/, '供应商编码格式不正确');
export const amountSchema = z.string().trim().regex(/^\d{1,12}(\.\d{1,2})?$/, '金额格式应为非负数字（最多两位小数）');

export const dateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD')
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), '日期无效');
export const optionalDate = z
  .union([dateSchema, z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === undefined || v === null || v === '' ? null : v));

const DT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:?\d{2})?$/;
const NAIVE_DT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;

export function normalizeDateTime(raw: string): string {
  const v = raw.trim();
  if (NAIVE_DT_RE.test(v)) return `${v.length === 16 ? `${v}:00` : v}+08:00`;
  return v;
}

const dateTimeSchema = z
  .string()
  .trim()
  .regex(DT_RE, '时间格式应为 YYYY-MM-DDTHH:mm')
  .refine((v) => !Number.isNaN(Date.parse(normalizeDateTime(v))), '时间格式应为 YYYY-MM-DDTHH:mm')
  .transform(normalizeDateTime);

export const optionalDateTime = z
  .union([dateTimeSchema, z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === undefined || v === null || v === '' ? null : v));

export function checkExpireAfterPublish(val: { publishAt?: string | null; expireAt?: string | null }, ctx: z.RefinementCtx): void {
  if (!val.publishAt || !val.expireAt) return;
  if (Date.parse(val.expireAt) < Date.parse(val.publishAt)) {
    ctx.addIssue({ code: 'custom', path: ['expireAt'], message: '失效时间不得早于发布时间' });
  }
}


// ---- 视图（API 输出） ----
export const publicContentViewSchema = z.object({
  id: z.string(),
  slug: z.string(),
  section: z.string(),
  sectionLabel: z.string(),
  title: z.string(),
  summary: z.string(),
  body: z.string(),
  sortOrder: z.number(),
  isPublished: z.boolean(),
  version: z.number(),
  publishedAt: z.string().nullable(),
  updatedAt: z.string(),
});
export type PublicContentView = z.infer<typeof publicContentViewSchema>;

export const announcementViewSchema = z.object({
  id: z.string(),
  audience: z.string(),
  audienceLabel: z.string(),
  category: z.string(),
  categoryLabel: z.string(),
  title: z.string(),
  summary: z.string(),
  body: z.string(),
  isPinned: z.boolean(),
  status: z.string(),
  statusLabel: z.string(),
  publishAt: z.string().nullable(),
  expireAt: z.string().nullable(),
  createdByName: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AnnouncementView = z.infer<typeof announcementViewSchema>;

export const contactViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  department: z.string(),
  phone: z.string(),
  email: z.string(),
  serviceHours: z.string(),
  sortOrder: z.number(),
  isActive: z.boolean(),
  version: z.number(),
});
export type ContactView = z.infer<typeof contactViewSchema>;

export const supplierProfileViewSchema = z.object({
  id: z.string(),
  supplierId: z.string(),
  supplierCode: z.string(),
  supplierName: z.string(),
  displayName: z.string(),
  contactName: z.string(),
  contactPhone: z.string(),
  contactEmail: z.string(),
  businessScope: z.string(),
  serviceRegion: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type SupplierProfileView = z.infer<typeof supplierProfileViewSchema>;

export const supplierAccountViewSchema = z.object({
  id: z.string(),
  supplierId: z.string(),
  userId: z.string(),
  username: z.string(),
  displayName: z.string(),
  title: z.string(),
  isActive: z.boolean(),
  version: z.number(),
  createdAt: z.string(),
});
export type SupplierAccountView = z.infer<typeof supplierAccountViewSchema>;

export const qualificationViewSchema = z.object({
  id: z.string(),
  supplierId: z.string(),
  certType: z.string(),
  certTypeLabel: z.string(),
  certNo: z.string(),
  issuedOn: z.string(),
  expiresAt: z.string(),
  remark: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  daysToExpiry: z.number().nullable(),
  expiryState: z.string(),
  expiryLabel: z.string(),
  version: z.number(),
});
export type QualificationView = z.infer<typeof qualificationViewSchema>;

export const orderViewSchema = z.object({
  id: z.string(),
  supplierId: z.string(),
  orderNo: z.string(),
  title: z.string(),
  amount: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  expectedDeliveryAt: z.string().nullable(),
  note: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type OrderView = z.infer<typeof orderViewSchema>;

export const contractViewSchema = z.object({
  id: z.string(),
  supplierId: z.string(),
  contractNo: z.string(),
  title: z.string(),
  amount: z.string(),
  startsOn: z.string(),
  endsOn: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  note: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ContractView = z.infer<typeof contractViewSchema>;

export const invoiceViewSchema = z.object({
  id: z.string(),
  supplierId: z.string(),
  orderId: z.string().nullable(),
  invoiceNo: z.string(),
  amount: z.string(),
  issuedOn: z.string(),
  dueOn: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  note: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type InvoiceView = z.infer<typeof invoiceViewSchema>;

export const messageViewSchema = z.object({
  id: z.string(),
  supplierId: z.string(),
  parentId: z.string().nullable(),
  category: z.string(),
  categoryLabel: z.string(),
  subject: z.string(),
  body: z.string(),
  senderType: z.string(),
  senderTypeLabel: z.string(),
  senderName: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  version: z.number(),
  createdAt: z.string(),
});
export type MessageView = z.infer<typeof messageViewSchema>;

export const feedbackViewSchema = z.object({
  id: z.string(),
  supplierId: z.string(),
  category: z.string(),
  categoryLabel: z.string(),
  subject: z.string(),
  content: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  handlingNote: z.string(),
  submittedBy: z.string(),
  handledBy: z.string().nullable(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type FeedbackView = z.infer<typeof feedbackViewSchema>;

export const supplierBindingViewSchema = z.object({
  bound: z.boolean(),
  accountId: z.string().nullable(),
  supplierId: z.string().nullable(),
  profileId: z.string().nullable(),
  displayName: z.string().nullable(),
  supplierCode: z.string().nullable(),
  supplierName: z.string().nullable(),
  status: z.string().nullable(),
  title: z.string().nullable(),
});
export type SupplierBindingView = z.infer<typeof supplierBindingViewSchema>;

// ---- 响应包 ----
export const publicContentListResponseSchema = listEnvelope(publicContentViewSchema);
export const publicContentResponseSchema = itemEnvelope(publicContentViewSchema);
export const publicAnnouncementListResponseSchema = listEnvelope(announcementViewSchema);
export const publicAnnouncementResponseSchema = itemEnvelope(announcementViewSchema);
export const contactListResponseSchema = listEnvelope(contactViewSchema);
export const announcementListResponseSchema = listEnvelope(announcementViewSchema);
export const announcementResponseSchema = itemEnvelope(announcementViewSchema);
export const supplierListResponseSchema = listEnvelope(supplierProfileViewSchema);
export const supplierProfileResponseSchema = itemEnvelope(supplierProfileViewSchema);
export const supplierDetailResponseSchema = okEnvelope(
  z.object({
    profile: supplierProfileViewSchema,
    accounts: z.array(supplierAccountViewSchema),
    qualifications: z.array(qualificationViewSchema),
  }),
);
export const supplierAccountResponseSchema = itemEnvelope(supplierAccountViewSchema);
export const qualificationListResponseSchema = listEnvelope(qualificationViewSchema);
export const qualificationResponseSchema = itemEnvelope(qualificationViewSchema);
export const orderListResponseSchema = listEnvelope(orderViewSchema);
export const orderResponseSchema = itemEnvelope(orderViewSchema);
export const contractListResponseSchema = listEnvelope(contractViewSchema);
export const contractResponseSchema = itemEnvelope(contractViewSchema);
export const invoiceListResponseSchema = listEnvelope(invoiceViewSchema);
export const invoiceResponseSchema = itemEnvelope(invoiceViewSchema);
export const messageListResponseSchema = listEnvelope(messageViewSchema);
export const messageResponseSchema = itemEnvelope(messageViewSchema);
export const feedbackListResponseSchema = listEnvelope(feedbackViewSchema);
export const feedbackResponseSchema = itemEnvelope(feedbackViewSchema);

const pageBase = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

const sectionSchema = z.enum(PORTAL_SECTIONS);
const annCategorySchema = z.enum(ANNOUNCEMENT_CATEGORIES);

// ---- 公开 API 查询/参数 ----
export const publicContentsQuerySchema = z.object({ section: sectionSchema.optional() }).strict();
export const publicContentSlugParamSchema = z.object({ slug: slugSchema }).strict();
export const publicAnnouncementsQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    category: annCategorySchema.optional(),
    pinned: z.enum(['true', 'false']).optional(),
    ...pageBase,
  })
  .strict();
export const announcementIdParamSchema = z.object({ id: idRefSchema('PAN') }).strict();
