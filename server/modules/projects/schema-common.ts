/**
 * projects 公共契约工具：响应信封、错误响应、通用字段规则（金额字符串 / 日期 / 编号 ID）。
 * 金额一律以字符串输入（NUMERIC(14,2)），禁止浮点；日期为 YYYY-MM-DD（DATE 列）。
 */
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

export const MONEY_RE = /^\d{1,12}(\.\d{1,2})?$/;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 金额字符串（最多 12 位整数 + 2 位小数）；空串/null 归一化为 null（可选金额）。 */
export const moneySchema = z
  .string()
  .trim()
  .regex(MONEY_RE, '金额格式应为最多 12 位整数与 2 位小数')
  .transform((v) => v);

export const optionalMoney = z
  .union([moneySchema, z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === undefined || v === null || v === '' ? null : v));

/** 默认 0 的金额（创建时未填按 0）。 */
export const moneyDefaultZero = z
  .union([moneySchema, z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === undefined || v === null || v === '' ? '0' : v));

function isValidDate(raw: string): boolean {
  if (!DATE_RE.test(raw)) return false;
  const [y, m, d] = raw.split('-').map((x) => Number(x));
  if (!y || !m || !d) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export const dateSchema = z.string().trim().regex(DATE_RE, '日期格式应为 YYYY-MM-DD').refine(isValidDate, '日期无效');

export const optionalDate = z
  .union([dateSchema, z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === undefined || v === null || v === '' ? null : v));

export const idRefSchema = (prefix: string, label = '编号') =>
  z
    .string()
    .trim()
    .regex(new RegExp(`^${prefix}-[A-Za-z0-9_-]{6,64}$`), `${label}格式不正确`);

export const optionalIdRef = (prefix: string, label = '编号') =>
  z
    .union([idRefSchema(prefix, label), z.literal(''), z.null()])
    .optional()
    .transform((v) => (v === undefined || v === null || v === '' ? null : v));

export const codeSchema = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{1,31}$/, '编号应为 2–32 位字母/数字/下划线/连字符');

/** SSR 页面查询：空字符串按未提供处理（?status=&q= 不报错）。 */
export function dropEmptyStrings(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v !== '') out[k] = v;
  }
  return out;
}

export const formBool = z.preprocess((v) => v === true || v === 'true' || v === 'on' || v === '1', z.boolean());
