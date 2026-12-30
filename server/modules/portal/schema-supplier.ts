/**
 * portal 供应商协同 schema：院内管理 API（portal:read/write）+ 供应商自助 API（portal:supplier）+ SSR 表单 schema。
 * 所有对象 .strict()；金额字符串；日期 YYYY-MM-DD；供应商自助请求体不含 supplierId（服务端按登录身份解析）。
 */
import { z } from 'zod';
import {
  CERT_TYPES,
  FEEDBACK_ACTIONS,
  FEEDBACK_CATEGORIES,
  FEEDBACK_STATUSES,
  INVOICE_STATUSES,
  MESSAGE_CATEGORIES,
  ORDER_ACTIONS,
  ORDER_STATUSES,
  CONTRACT_STATUSES,
  QUALIFICATION_STATUSES,
} from './constants.js';
import {
  amountSchema,
  codeNoSchema,
  dateSchema,
  idRefSchema,
  idempotencyKeyField,
  optionalDate,
  supplierCodeSchema,
} from './schema.js';

const pageBase = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

export const orderStatusSchema = z.enum(ORDER_STATUSES);
export const contractStatusSchema = z.enum(CONTRACT_STATUSES);
export const invoiceStatusSchema = z.enum(INVOICE_STATUSES);
export const feedbackStatusSchema = z.enum(FEEDBACK_STATUSES);
export const feedbackCategorySchema = z.enum(FEEDBACK_CATEGORIES);
export const certTypeSchema = z.enum(CERT_TYPES);
export const messageCategorySchema = z.enum(MESSAGE_CATEGORIES);

// ---- 院内管理 API ----
export const supplierProfileIdParamSchema = z.object({ id: idRefSchema('PSP') }).strict();
export const listSuppliersQuerySchema = z
  .object({ q: z.string().trim().max(100).optional(), status: z.enum(['active', 'suspended']).optional(), ...pageBase })
  .strict();
export const createSupplierBodySchema = z
  .object({
    supplierCode: supplierCodeSchema,
    displayName: z.string().trim().min(1).max(200),
    contactName: z.string().trim().max(100).default(''),
    contactPhone: z.string().trim().max(40).default(''),
    contactEmail: z.string().trim().max(120).default(''),
    businessScope: z.string().trim().max(1000).default(''),
    serviceRegion: z.string().trim().max(200).default(''),
    _idempotencyKey: idempotencyKeyField,
  })
  .strict();
export type CreateSupplierBody = z.infer<typeof createSupplierBodySchema>;
export const bindAccountBodySchema = z
  .object({ username: z.string().trim().min(1).max(64), title: z.string().trim().max(100).default(''), _idempotencyKey: idempotencyKeyField })
  .strict();
export type BindAccountBody = z.infer<typeof bindAccountBodySchema>;

export const qualificationIdParamSchema = z.object({ id: idRefSchema('PSQ') }).strict();
export const listQualificationsQuerySchema = z
  .object({ supplierId: idRefSchema('SUP').optional(), status: z.enum(QUALIFICATION_STATUSES).optional(), ...pageBase })
  .strict();
const qualificationShape = {
  certType: certTypeSchema,
  certNo: z.string().trim().min(1).max(120),
  issuedOn: dateSchema,
  expiresAt: dateSchema,
  remark: z.string().trim().max(500).default(''),
  _idempotencyKey: idempotencyKeyField,
};
const qualificationRefine = (v: { issuedOn: string; expiresAt: string }, ctx: z.RefinementCtx): void => {
  if (v.expiresAt < v.issuedOn) ctx.addIssue({ code: 'custom', path: ['expiresAt'], message: '到期日不得早于发证日' });
};
export const createQualificationBodySchema = z
  .object({ supplierId: idRefSchema('SUP'), ...qualificationShape })
  .strict()
  .superRefine(qualificationRefine);
export type CreateQualificationBody = z.infer<typeof createQualificationBodySchema>;

export const orderIdParamSchema = z.object({ id: idRefSchema('POR') }).strict();
export const listOrdersQuerySchema = z
  .object({ supplierId: idRefSchema('SUP').optional(), status: orderStatusSchema.optional(), q: z.string().trim().max(100).optional(), ...pageBase })
  .strict();
export const createOrderBodySchema = z
  .object({
    supplierId: idRefSchema('SUP'),
    orderNo: codeNoSchema,
    title: z.string().trim().min(1).max(200),
    amount: amountSchema,
    expectedDeliveryAt: optionalDate,
    note: z.string().trim().max(1000).default(''),
    _idempotencyKey: idempotencyKeyField,
  })
  .strict();
export type CreateOrderBody = z.infer<typeof createOrderBodySchema>;
export const orderTransitionBodySchema = z
  .object({ action: z.enum(ORDER_ACTIONS), expectedVersion: z.number().int().min(1), _idempotencyKey: idempotencyKeyField })
  .strict();
export type OrderTransitionBody = z.infer<typeof orderTransitionBodySchema>;

export const contractIdParamSchema = z.object({ id: idRefSchema('PCN') }).strict();
export const listContractsQuerySchema = z
  .object({ supplierId: idRefSchema('SUP').optional(), status: contractStatusSchema.optional(), q: z.string().trim().max(100).optional(), ...pageBase })
  .strict();
export const createContractBodySchema = z
  .object({
    supplierId: idRefSchema('SUP'),
    contractNo: codeNoSchema,
    title: z.string().trim().min(1).max(200),
    amount: amountSchema,
    startsOn: dateSchema,
    endsOn: dateSchema,
    note: z.string().trim().max(1000).default(''),
    _idempotencyKey: idempotencyKeyField,
  })
  .strict()
  .refine((v) => v.endsOn >= v.startsOn, { path: ['endsOn'], message: '结束日不得早于开始日' });
export type CreateContractBody = z.infer<typeof createContractBodySchema>;

export const invoiceIdParamSchema = z.object({ id: idRefSchema('PIN') }).strict();
export const listInvoicesQuerySchema = z
  .object({ supplierId: idRefSchema('SUP').optional(), status: invoiceStatusSchema.optional(), q: z.string().trim().max(100).optional(), ...pageBase })
  .strict();
const optionalOrderId = z
  .union([idRefSchema('POR'), z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === '' || v === null || v === undefined ? null : v));
const invoiceShape = {
  orderId: optionalOrderId,
  invoiceNo: codeNoSchema,
  amount: amountSchema,
  issuedOn: dateSchema,
  dueOn: dateSchema,
  note: z.string().trim().max(1000).default(''),
  _idempotencyKey: idempotencyKeyField,
};
const invoiceRefine = (v: { issuedOn: string; dueOn: string }, ctx: z.RefinementCtx): void => {
  if (v.dueOn < v.issuedOn) ctx.addIssue({ code: 'custom', path: ['dueOn'], message: '到期日不得早于开票日' });
};
export const createInvoiceBodySchema = z
  .object({ supplierId: idRefSchema('SUP'), ...invoiceShape })
  .strict()
  .superRefine(invoiceRefine);
export type CreateInvoiceBody = z.infer<typeof createInvoiceBodySchema>;
export const invoiceTransitionBodySchema = z
  .object({ action: z.enum(['verify', 'pay', 'reject']), expectedVersion: z.number().int().min(1), _idempotencyKey: idempotencyKeyField })
  .strict();
export type InvoiceTransitionBody = z.infer<typeof invoiceTransitionBodySchema>;

export const messageIdParamSchema = z.object({ id: idRefSchema('PMS') }).strict();
export const listMessagesQuerySchema = z
  .object({ supplierId: idRefSchema('SUP').optional(), rootsOnly: z.enum(['true', 'false']).optional(), ...pageBase })
  .strict();
export const replyMessageBodySchema = z.object({ body: z.string().trim().min(1).max(5000), _idempotencyKey: idempotencyKeyField }).strict();
export type ReplyMessageBody = z.infer<typeof replyMessageBodySchema>;

export const feedbackIdParamSchema = z.object({ id: idRefSchema('PFB') }).strict();
export const listFeedbackQuerySchema = z
  .object({ supplierId: idRefSchema('SUP').optional(), status: feedbackStatusSchema.optional(), ...pageBase })
  .strict();
export const handleFeedbackBodySchema = z
  .object({
    action: z.enum(FEEDBACK_ACTIONS),
    handlingNote: z.string().trim().max(2000).default(''),
    expectedVersion: z.number().int().min(1),
    _idempotencyKey: idempotencyKeyField,
  })
  .strict();
export type HandleFeedbackBody = z.infer<typeof handleFeedbackBodySchema>;

// ---- 供应商自助 API（portal:supplier） ----
export const supplierListQuerySchema = z
  .object({ status: orderStatusSchema.optional(), q: z.string().trim().max(100).optional(), ...pageBase })
  .strict();
export const supplierContractListQuerySchema = z
  .object({ status: contractStatusSchema.optional(), q: z.string().trim().max(100).optional(), ...pageBase })
  .strict();
export const supplierInvoiceListQuerySchema = z
  .object({ status: invoiceStatusSchema.optional(), q: z.string().trim().max(100).optional(), ...pageBase })
  .strict();
export const supplierMessageListQuerySchema = z.object({ rootsOnly: z.enum(['true', 'false']).optional(), ...pageBase }).strict();
export const supplierFeedbackListQuerySchema = z.object({ status: feedbackStatusSchema.optional(), ...pageBase }).strict();
export const supplierAnnouncementsQuerySchema = z.object(pageBase).strict();

export const supplierQualificationCreateSchema = z.object(qualificationShape).strict().superRefine(qualificationRefine);
export type SupplierQualificationCreate = z.infer<typeof supplierQualificationCreateSchema>;
export const supplierInvoiceCreateSchema = z.object(invoiceShape).strict().superRefine(invoiceRefine);
export type SupplierInvoiceCreate = z.infer<typeof supplierInvoiceCreateSchema>;
export const supplierMessageCreateSchema = z
  .object({
    category: messageCategorySchema.default('general'),
    subject: z.string().trim().min(1).max(200),
    body: z.string().trim().min(1).max(5000),
    _idempotencyKey: idempotencyKeyField,
  })
  .strict();
export type SupplierMessageCreate = z.infer<typeof supplierMessageCreateSchema>;
export const supplierFeedbackCreateSchema = z
  .object({
    category: feedbackCategorySchema.default('other'),
    subject: z.string().trim().min(1).max(200),
    content: z.string().trim().min(1).max(5000),
    _idempotencyKey: idempotencyKeyField,
  })
  .strict();
export type SupplierFeedbackCreate = z.infer<typeof supplierFeedbackCreateSchema>;

export const supplierMeResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    bound: z.literal(true),
    accountId: z.string(),
    userId: z.string(),
    supplierId: z.string(),
    profileId: z.string(),
    supplierCode: z.string(),
    supplierName: z.string(),
    displayName: z.string(),
    status: z.string(),
    title: z.string(),
    profile: z.record(z.string(), z.unknown()),
    qualifications: z.array(z.record(z.string(), z.unknown())),
    reminders: z.array(z.record(z.string(), z.unknown())),
    counts: z.object({ orders: z.number(), contracts: z.number(), invoices: z.number(), messages: z.number(), feedback: z.number() }),
  }),
});
