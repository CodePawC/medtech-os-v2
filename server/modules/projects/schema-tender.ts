/**
 * tenders API 契约（zod .strict()）与 SSR 页面/表单 schema：招标项目 / 投标人登记 / 招标流程动作。
 */
import { z } from 'zod';
import { BID_STATUSES, TENDER_METHODS, TENDER_STATUSES } from './constants.js';
import {
  codeSchema,
  dateSchema,
  dropEmptyStrings,
  formBool,
  idRefSchema,
  itemEnvelope,
  listEnvelope,
  moneyDefaultZero,
  moneySchema,
  okEnvelope,
  optionalDate,
  optionalIdRef,
  optionalMoney,
} from './schema-common.js';

const tenderMethodSchema = z.enum(TENDER_METHODS);
const tenderStatusSchema = z.enum(TENDER_STATUSES);
const bidStatusSchema = z.enum(BID_STATUSES);
const tenderIdSchema = idRefSchema('TND', '招标编号');
const bidderIdSchema = idRefSchema('BD', '投标人编号');

const scoreSchema = z
  .union([
    z
      .string()
      .trim()
      .regex(/^\d{1,3}(\.\d{1,2})?$/, '评分格式应为 0–100 的数字（最多 2 位小数）')
      .refine((v) => Number(v) <= 100, '评分不得超过 100'),
    z.literal(''),
    z.null(),
  ])
  .optional()
  .transform((v) => (v === undefined || v === null || v === '' ? null : v));

function checkTenderDates(
  val: { announcementDate?: string | null; bidDeadline?: string | null; bidOpeningDate?: string | null },
  ctx: z.RefinementCtx,
): void {
  if (val.announcementDate && val.bidDeadline && val.bidDeadline < val.announcementDate) {
    ctx.addIssue({ code: 'custom', path: ['bidDeadline'], message: '投标截止日不得早于公告日' });
  }
  if (val.bidDeadline && val.bidOpeningDate && val.bidOpeningDate < val.bidDeadline) {
    ctx.addIssue({ code: 'custom', path: ['bidOpeningDate'], message: '开标日不得早于投标截止日' });
  }
}

// ---- 视图 ----
export const tenderViewSchema = z.object({
  id: z.string(),
  code: z.string(),
  title: z.string(),
  projectId: z.string().nullable(),
  projectName: z.string().nullable(),
  method: z.string(),
  methodLabel: z.string(),
  budget: z.string(),
  announcementDate: z.string().nullable(),
  bidDeadline: z.string().nullable(),
  bidOpeningDate: z.string().nullable(),
  status: z.string(),
  statusLabel: z.string(),
  awardWinnerName: z.string(),
  awardAmount: z.string().nullable(),
  awardDate: z.string().nullable(),
  resultNote: z.string(),
  description: z.string(),
  createdBy: z.string(),
  createdByName: z.string(),
  bidderCount: z.number(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type TenderView = z.infer<typeof tenderViewSchema>;

export const bidderViewSchema = z.object({
  id: z.string(),
  tenderId: z.string(),
  supplierName: z.string(),
  quoteAmount: z.string(),
  contactName: z.string(),
  contactPhone: z.string(),
  bidStatus: z.string(),
  bidStatusLabel: z.string(),
  score: z.string().nullable(),
  remark: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type BidderView = z.infer<typeof bidderViewSchema>;

export const tenderListResponseSchema = listEnvelope(tenderViewSchema);
export const tenderResponseSchema = itemEnvelope(tenderViewSchema);
export const tenderDetailResponseSchema = okEnvelope(z.object({ item: tenderViewSchema, bidders: z.array(bidderViewSchema) }));
export const bidderResponseSchema = itemEnvelope(bidderViewSchema);

// ---- API 查询 / 参数 / 请求体 ----
const listBase = {
  q: z.string().trim().max(100).optional(),
  method: tenderMethodSchema.optional(),
  status: tenderStatusSchema.optional(),
  projectId: idRefSchema('PRJ', '项目编号').optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

export const listTendersQuerySchema = z.object(listBase).strict();
export type ListTendersQuery = z.infer<typeof listTendersQuerySchema>;

export const tenderIdParamSchema = z.object({ id: tenderIdSchema }).strict();
export const bidderParamSchema = z.object({ id: tenderIdSchema, bidderId: bidderIdSchema }).strict();

const tenderFields = {
  code: codeSchema,
  title: z.string().trim().min(1).max(200),
  projectId: optionalIdRef('PRJ', '项目编号'),
  method: tenderMethodSchema.default('open'),
  budget: moneyDefaultZero,
  announcementDate: optionalDate,
  bidDeadline: optionalDate,
  bidOpeningDate: optionalDate,
  description: z.string().trim().max(2000).default(''),
};

export const createTenderBodySchema = z
  .object({ ...tenderFields, _idempotencyKey: z.string().trim().max(128).optional() })
  .strict()
  .superRefine(checkTenderDates);
export type CreateTenderBody = z.infer<typeof createTenderBodySchema>;

export const updateTenderBodySchema = z
  .object({ expectedVersion: z.coerce.number().int().min(1), ...tenderFields })
  .strict()
  .superRefine(checkTenderDates);
export type UpdateTenderBody = z.infer<typeof updateTenderBodySchema>;

export const tenderActionBodySchema = z
  .object({
    action: z.enum(['announce', 'open_bids', 'evaluate', 'award', 'fail', 'cancel']),
    expectedVersion: z.coerce.number().int().min(1),
    awardWinnerName: z.string().trim().max(200).default(''),
    awardAmount: optionalMoney,
    awardDate: optionalDate,
    resultNote: z.string().trim().max(2000).default(''),
  })
  .strict();
export type TenderActionBody = z.infer<typeof tenderActionBodySchema>;

const bidderFields = {
  supplierName: z.string().trim().min(1).max(200),
  quoteAmount: moneySchema,
  contactName: z.string().trim().max(100).default(''),
  contactPhone: z.string().trim().max(40).default(''),
  bidStatus: bidStatusSchema.default('submitted'),
  score: scoreSchema,
  remark: z.string().trim().max(1000).default(''),
};

export const createBidderBodySchema = z
  .object({ ...bidderFields, _idempotencyKey: z.string().trim().max(128).optional() })
  .strict();
export type CreateBidderBody = z.infer<typeof createBidderBodySchema>;

export const updateBidderBodySchema = z
  .object({ expectedVersion: z.coerce.number().int().min(1), ...bidderFields })
  .strict();
export type UpdateBidderBody = z.infer<typeof updateBidderBodySchema>;

// ---- SSR 页面查询 / 表单 ----
export const tenderListPageQuerySchema = z.preprocess(dropEmptyStrings, z.object(listBase).strict());
export type TenderListPageQuery = z.infer<typeof tenderListPageQuerySchema>;

export const tenderFormSchema = z
  .object({
    code: codeSchema,
    title: z.string().trim().min(1).max(200),
    projectId: optionalIdRef('PRJ', '项目编号'),
    method: tenderMethodSchema.default('open'),
    budget: moneySchema.default('0'),
    announcementDate: optionalDate,
    bidDeadline: optionalDate,
    bidOpeningDate: optionalDate,
    description: z.string().trim().max(2000).default(''),
    expectedVersion: z.coerce.number().int().min(1).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict()
  .superRefine(checkTenderDates);
export type TenderForm = z.infer<typeof tenderFormSchema>;

export const tenderActionFormSchema = z
  .object({
    action: z.enum(['announce', 'open_bids', 'evaluate', 'award', 'fail', 'cancel']),
    expectedVersion: z.coerce.number().int().min(1),
    awardWinnerName: z.string().trim().max(200).default(''),
    awardAmount: optionalMoney,
    awardDate: optionalDate,
    resultNote: z.string().trim().max(2000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type TenderActionForm = z.infer<typeof tenderActionFormSchema>;

export const bidderFormSchema = z
  .object({
    supplierName: z.string().trim().min(1).max(200),
    quoteAmount: moneySchema,
    contactName: z.string().trim().max(100).default(''),
    contactPhone: z.string().trim().max(40).default(''),
    bidStatus: bidStatusSchema.default('submitted'),
    score: scoreSchema,
    remark: z.string().trim().max(1000).default(''),
    expectedVersion: z.coerce.number().int().min(1).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type BidderForm = z.infer<typeof bidderFormSchema>;

export { dateSchema, formBool };
