/**
 * portal SSR 表单 schema（扁平字符串；仅校验格式，业务规则在 service/commands）与页面查询参数。
 * 从 schema-supplier.ts 拆出，保持单文件 ≤400 行。
 */
import { z } from 'zod';
import {
  CERT_TYPES,
  FEEDBACK_ACTIONS,
  FEEDBACK_CATEGORIES,
  MESSAGE_CATEGORIES,
  ORDER_ACTIONS,
} from './constants.js';
import { amountSchema, codeNoSchema, dateSchema, checkExpireAfterPublish, optionalDateTime } from './schema.js';
import type { CreateAnnouncementBody, UpdateAnnouncementBody } from './schema-admin.js';

// ---- SSR 表单 schema（扁平字符串；仅校验格式，业务规则在 service/commands） ----
const formStr = (max: number) => z.string().max(max).optional().default('');
export const portalListPageQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    status: z.string().trim().max(32).optional(),
    section: z.string().trim().max(32).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
export type PortalListPageQuery = z.infer<typeof portalListPageQuerySchema>;

export const portalAnnouncementPageQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    category: z.string().trim().max(32).optional(),
    pinned: z.string().trim().max(8).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
export type PortalAnnouncementPageQuery = z.infer<typeof portalAnnouncementPageQuerySchema>;

export const announcementPublishFormSchema = z
  .object({ expectedVersion: z.coerce.number().int().min(1), _idempotencyKey: formStr(128) })
  .strict();
export const announcementFormSchema = z
  .object({
    audience: z.enum(['public', 'supplier']).default('public'),
    category: z.enum(['announcement', 'policy', 'procurement', 'service', 'other']).default('announcement'),
    title: z.string().trim().min(1).max(200),
    summary: formStr(500),
    body: formStr(10000),
    isPinned: z.enum(['true', 'false', '']).optional().default('false'),
    publishAt: formStr(32),
    expireAt: formStr(32),
    _idempotencyKey: formStr(128),
  })
  .strict();
export type AnnouncementForm = z.infer<typeof announcementFormSchema>;
export const announcementCreateFormSchema = z
  .object({
    audience: z.enum(['public', 'supplier']).default('public'),
    category: z.enum(['announcement', 'policy', 'procurement', 'service', 'other']).default('announcement'),
    title: z.string().trim().min(1).max(200),
    summary: formStr(500),
    body: formStr(10000),
    isPinned: z.enum(['true', 'false', '']).optional().default('false'),
    publishAt: formStr(32),
    expireAt: formStr(32),
    _idempotencyKey: formStr(128),
  })
  .strict()
  .superRefine((v, ctx) => {
    const publishAt = v.publishAt.trim();
    const expireAt = v.expireAt.trim();
    if (publishAt !== '' && expireAt !== '') {
      checkExpireAfterPublish(
        {
          publishAt: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(publishAt) ? publishAt : null,
          expireAt: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(expireAt) ? expireAt : null,
        },
        ctx,
      );
    }
  });
export type AnnouncementCreateForm = z.infer<typeof announcementCreateFormSchema>;

export const supplierQualificationFormSchema = z
  .object({
    certType: z.enum(CERT_TYPES),
    certNo: z.string().trim().min(1).max(120),
    issuedOn: dateSchema,
    expiresAt: dateSchema,
    remark: formStr(500),
    _idempotencyKey: formStr(128),
  })
  .strict()
  .refine((v) => v.expiresAt >= v.issuedOn, { path: ['expiresAt'], message: '到期日不得早于发证日' });
export type SupplierQualificationForm = z.infer<typeof supplierQualificationFormSchema>;

export const supplierFeedbackFormSchema = z
  .object({
    category: z.enum(FEEDBACK_CATEGORIES).default('other'),
    subject: z.string().trim().min(1).max(200),
    content: z.string().trim().min(1).max(5000),
    _idempotencyKey: formStr(128),
  })
  .strict();
export type SupplierFeedbackForm = z.infer<typeof supplierFeedbackFormSchema>;

export const supplierMessageFormSchema = z
  .object({
    category: z.enum(MESSAGE_CATEGORIES).default('general'),
    subject: z.string().trim().min(1).max(200),
    body: z.string().trim().min(1).max(5000),
    _idempotencyKey: formStr(128),
  })
  .strict();
export type SupplierMessageForm = z.infer<typeof supplierMessageFormSchema>;

export const supplierReplyFormSchema = z
  .object({ body: z.string().trim().min(1).max(5000), _idempotencyKey: formStr(128) })
  .strict();

export const supplierInvoiceFormSchema = z
  .object({
    orderId: formStr(80),
    invoiceNo: codeNoSchema,
    amount: amountSchema,
    issuedOn: dateSchema,
    dueOn: dateSchema,
    note: formStr(1000),
    _idempotencyKey: formStr(128),
  })
  .strict()
  .refine((v) => v.dueOn >= v.issuedOn, { path: ['dueOn'], message: '到期日不得早于开票日' });
export type SupplierInvoiceForm = z.infer<typeof supplierInvoiceFormSchema>;

export const supplierOrderTransitionFormSchema = z
  .object({ action: z.enum(ORDER_ACTIONS), expectedVersion: z.coerce.number().int().min(1), _idempotencyKey: formStr(128) })
  .strict();

export const supplierActionFormSchema = z
  .object({ action: z.enum(FEEDBACK_ACTIONS), handlingNote: formStr(2000), expectedVersion: z.coerce.number().int().min(1), _idempotencyKey: formStr(128) })
  .strict();

// ---- SSR 表单 schema：内容页 / 联系渠道 / 供应商协同（院内管理） ----
const formSectionSchema = z.enum(['hospital_intro', 'equipment_intro', 'service_guide']);
const formAnnCategorySchema = z.enum(['announcement', 'policy', 'procurement', 'service', 'other']);
const formSupplierCodeSchema = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{1,31}$/, '供应商编码格式不正确');

export const contentCreateFormSchema = z
  .object({
    slug: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{1,63}$/, 'slug 仅允许小写字母、数字、连字符（2–64 位）'),
    section: formSectionSchema.default('service_guide'),
    title: z.string().trim().min(1).max(200),
    summary: formStr(500),
    body: formStr(10000),
    sortOrder: z.coerce.number().int().min(0).max(9999).default(0),
    _idempotencyKey: formStr(128),
  })
  .strict();
export type ContentCreateForm = z.infer<typeof contentCreateFormSchema>;

export const contentUpdateFormSchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    slug: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{1,63}$/, 'slug 仅允许小写字母、数字、连字符（2–64 位）'),
    section: formSectionSchema,
    title: z.string().trim().min(1).max(200),
    summary: formStr(500),
    body: formStr(10000),
    sortOrder: z.coerce.number().int().min(0).max(9999).default(0),
    _idempotencyKey: formStr(128),
  })
  .strict();
export type ContentUpdateForm = z.infer<typeof contentUpdateFormSchema>;

export const contactFormSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    department: formStr(100),
    phone: formStr(40),
    email: formStr(120),
    serviceHours: formStr(120),
    sortOrder: z.coerce.number().int().min(0).max(9999).default(0),
    _idempotencyKey: formStr(128),
  })
  .strict();

export const supplierCreateFormSchema = z
  .object({
    supplierCode: formSupplierCodeSchema,
    displayName: z.string().trim().min(1).max(200),
    contactName: formStr(100),
    contactPhone: formStr(40),
    contactEmail: formStr(120),
    businessScope: formStr(1000),
    serviceRegion: formStr(200),
    _idempotencyKey: formStr(128),
  })
  .strict();

export const bindAccountFormSchema = z.object({ username: z.string().trim().min(1).max(64), title: formStr(100), _idempotencyKey: formStr(128) }).strict();

export const adminOrderFormSchema = z
  .object({
    orderNo: codeNoSchema,
    title: z.string().trim().min(1).max(200),
    amount: amountSchema,
    expectedDeliveryAt: z.union([dateSchema, z.literal('')]).optional().default(''),
    note: formStr(1000),
    _idempotencyKey: formStr(128),
  })
  .strict();
export type AdminOrderForm = z.infer<typeof adminOrderFormSchema>;

export const adminContractFormSchema = z
  .object({
    contractNo: codeNoSchema,
    title: z.string().trim().min(1).max(200),
    amount: amountSchema,
    startsOn: dateSchema,
    endsOn: dateSchema,
    note: formStr(1000),
    _idempotencyKey: formStr(128),
  })
  .strict()
  .refine((v) => v.endsOn >= v.startsOn, { path: ['endsOn'], message: '结束日不得早于开始日' });
export type AdminContractForm = z.infer<typeof adminContractFormSchema>;

export const invoiceTransitionFormSchema = z
  .object({ action: z.enum(['verify', 'pay', 'reject']), expectedVersion: z.coerce.number().int().min(1), _idempotencyKey: formStr(128) })
  .strict();

// 公告表单：把 datetime-local 字符串转换为 API 请求体（时间按 Asia/Shanghai 解释；isPinned 转布尔）。
export function announcementFormToBody(f: AnnouncementCreateForm, expectedVersion?: number): CreateAnnouncementBody | UpdateAnnouncementBody {
  const base = {
    audience: f.audience,
    category: f.category,
    title: f.title,
    summary: f.summary,
    body: f.body,
    isPinned: f.isPinned === 'true',
    publishAt: optionalDateTime.parse(f.publishAt.trim() === '' ? null : f.publishAt.trim()),
    expireAt: optionalDateTime.parse(f.expireAt.trim() === '' ? null : f.expireAt.trim()),
    _idempotencyKey: f._idempotencyKey || undefined,
  };
  return expectedVersion === undefined ? base : { ...base, expectedVersion };
}

export const announcementAdminFormSchema = announcementFormSchema.extend({
  category: formAnnCategorySchema,
});
export const announcementAdminCreateFormSchema = z
  .object({
    audience: z.enum(['public', 'supplier']).default('public'),
    category: formAnnCategorySchema.default('announcement'),
    title: z.string().trim().min(1).max(200),
    summary: formStr(500),
    body: formStr(10000),
    isPinned: z.enum(['true', 'false', '']).optional().default('false'),
    publishAt: formStr(32),
    expireAt: formStr(32),
    _idempotencyKey: formStr(128),
  })
  .strict()
  .superRefine((v, ctx) => {
    const publishAt = v.publishAt.trim();
    const expireAt = v.expireAt.trim();
    if (publishAt === '' || expireAt === '') return;
    const p = optionalDateTime.safeParse(publishAt);
    const e = optionalDateTime.safeParse(expireAt);
    if (p.success && e.success) checkExpireAfterPublish({ publishAt: p.data, expireAt: e.data }, ctx);
  });
export type AnnouncementAdminCreateForm = z.infer<typeof announcementAdminCreateFormSchema>;
export const announcementAdminUpdateFormSchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    audience: z.enum(['public', 'supplier']).default('public'),
    category: formAnnCategorySchema.default('announcement'),
    title: z.string().trim().min(1).max(200),
    summary: formStr(500),
    body: formStr(10000),
    isPinned: z.enum(['true', 'false', '']).optional().default('false'),
    publishAt: formStr(32),
    expireAt: formStr(32),
    _idempotencyKey: formStr(128),
  })
  .strict()
  .superRefine((v, ctx) => {
    const publishAt = v.publishAt.trim();
    const expireAt = v.expireAt.trim();
    if (publishAt === '' || expireAt === '') return;
    const p = optionalDateTime.safeParse(publishAt);
    const e = optionalDateTime.safeParse(expireAt);
    if (p.success && e.success) checkExpireAfterPublish({ publishAt: p.data, expireAt: e.data }, ctx);
  });

