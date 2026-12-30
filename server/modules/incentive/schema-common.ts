/**
 * incentive 公共契约工具：响应信封、错误响应、通用字段规则（整数积分 / 日期 / 期间 / 编号 ID / 规则与商品编码）。
 * 积分一律为整数（INTEGER，禁止浮点）；日期 YYYY-MM-DD（DATE 列）；期间 YYYY-MM。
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

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export const YEAR_RE = /^\d{4}$/;

/** 规则编号：小写字母开头，3–64 位小写字母/数字/下划线。 */
export const ruleCodeSchema = z.string().trim().regex(/^[a-z][a-z0-9_]{2,63}$/, '规则编码应为 3–64 位小写字母/数字/下划线且以字母开头');
/** 兑换商品编号：2–32 位字母/数字/下划线/连字符。 */
export const rewardCodeSchema = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$/, '商品编号应为 3–32 位字母/数字/下划线/连字符');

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

export const periodSchema = z.string().trim().regex(PERIOD_RE, '期间格式应为 YYYY-MM');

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

/** 列表查询用可选 ID 引用：空串/缺省归一为 undefined。 */
export const optionalQueryIdRef = (prefix: string, label = '编号') =>
  z
    .union([idRefSchema(prefix, label), z.literal('')])
    .optional()
    .transform((v) => (v === undefined || v === '' ? undefined : v))
    .optional();

/** 整数区间（coerce：兼容表单字符串与 JSON 数字）。 */
export function intRange(min: number, max: number, label: string) {
  return z.coerce.number().int(`${label}必须为整数`).min(min, `${label}应在 ${min}–${max} 之间`).max(max, `${label}应在 ${min}–${max} 之间`);
}

/** 可选月度上限：空串/null/缺省 → null；否则 1..1000 整数。 */
export const optionalMaxPerMonth = z
  .union([intRange(1, 1000, '每月上限'), z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === undefined || v === null || v === '' ? null : v));

/** 人工调整积分：非零整数，-1000000..1000000。 */
export const adjustPointsSchema = intRange(-1000000, 1000000, '调整积分').refine((v) => v !== 0, '调整积分必须为非零整数');

/** 布尔查询参数（true/false 字符串）。 */
export const optionalBoolQuery = z.enum(['true', 'false']).optional();

/** 布尔字段（JSON true/false；表单 'true'/'1'/'on' 也接受）。 */
export const boolField = z.preprocess((v) => {
  if (v === 'true' || v === '1' || v === 'on') return true;
  if (v === 'false' || v === '0') return false;
  return v;
}, z.boolean());

/** SSR 页面查询：空字符串按未提供处理（?status=&q= 不报错）。 */
export function dropEmptyStrings(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v !== '') out[k] = v;
  }
  return out;
}
