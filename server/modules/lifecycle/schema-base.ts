/** lifecycle 契约公共部分：统一响应包、错误响应、通用字段规则（日期/金额/编号格式）。 */
import { z } from 'zod';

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
const ID_SUFFIX = '[A-Za-z0-9_-]{6,64}';
export const mpIdSchema = z.string().trim().regex(new RegExp(`^MP-${ID_SUFFIX}$`), '维保计划编号格式不正确');
export const mrIdSchema = z.string().trim().regex(new RegExp(`^MR-${ID_SUFFIX}$`), '维保记录编号格式不正确');
export const siIdSchema = z.string().trim().regex(new RegExp(`^SI-${ID_SUFFIX}$`), '强检记录编号格式不正确');
export const miIdSchema = z.string().trim().regex(new RegExp(`^MI-${ID_SUFFIX}$`), '计量器具编号格式不正确');
export const crIdSchema = z.string().trim().regex(new RegExp(`^CR-${ID_SUFFIX}$`), '校准记录编号格式不正确');
export const srIdSchema = z.string().trim().regex(new RegExp(`^SR-${ID_SUFFIX}$`), '报废申请编号格式不正确');
export const sdIdSchema = z.string().trim().regex(new RegExp(`^SD-${ID_SUFFIX}$`), '处置单编号格式不正确');
export const lnIdSchema = z.string().trim().regex(new RegExp(`^LN-${ID_SUFFIX}$`), '借用单编号格式不正确');
export const spIdSchema = z.string().trim().regex(new RegExp(`^SP-${ID_SUFFIX}$`), '备件编号格式不正确');

export const equipmentIdSchema = z.string().trim().min(1).max(64);
export const departmentIdSchema = z.string().trim().min(1).max(64);
export const supplierIdSchema = z.string().trim().min(1).max(64);
export const userIdSchema = z.string().trim().min(1).max(64);
export const approvalIdSchema = z.string().trim().regex(/^APR-[A-Za-z0-9_-]{6,64}$/, '审批单号格式不正确');
export const codeSchema = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{1,31}$/, '编码需为 2–32 位字母/数字/下划线/连字符');
export const dateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, '日期无效');
export const moneySchema = z
  .union([z.string().trim(), z.number()])
  .transform((v) => (typeof v === 'number' ? (Number.isFinite(v) && v >= 0 ? v.toFixed(2) : String(v)) : v))
  .refine((v) => /^\d{1,12}(\.\d{1,2})?$/.test(v), '金额格式不正确（非负，最多两位小数）');
export const idemSchema = z.string().trim().max(128).optional();
export const expectedVersionSchema = z.coerce.number().int().min(1);
export const pageSchema = z.coerce.number().int().min(1).default(1);
export const pageSizeSchema = z.coerce.number().int().min(1).max(100).default(20);
