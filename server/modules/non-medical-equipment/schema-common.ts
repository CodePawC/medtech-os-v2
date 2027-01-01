/**
 * non-medical-equipment 公共契约工具：响应信封、错误响应、通用字段规则
 * （资产编码 / 分类编码 / 金额字符串 / 日期 / 编号 ID 引用 / 空串归一）。
 * 金额一律以字符串输入（NUMERIC(14,2)），禁止浮点；日期为 YYYY-MM-DD（设备采购/保修列是 TIMESTAMPTZ，批次验收日与 SSR 日期字段为 DATE）。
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

/** 金额字符串（最多 12 位整数 + 2 位小数）。 */
export const moneySchema = z
  .string()
  .trim()
  .regex(MONEY_RE, '金额格式应为最多 12 位整数与 2 位小数')
  .transform((v) => v);

export const optionalMoney = z
  .union([moneySchema, z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === undefined || v === null || v === '' ? null : v));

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

/** 列表查询用可选 ID 引用：空串/缺省归一为 undefined。 */
export const optionalQueryIdRef = (prefix: string, label = '编号') =>
  z
    .union([idRefSchema(prefix, label), z.literal('')])
    .optional()
    .transform((v) => (v === undefined || v === '' ? undefined : v));

/** 资产编码：2–64 位字母/数字/_.-（与 0016 CHECK non_medical_equipment_asset_code_format 一致）。 */
export const assetCodeSchema = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{1,63}$/, '资产编码格式不正确（2–64 位字母/数字/_.-）');

/** 设备分类编码（asset_categories.id 为 TEXT 主键，小写蛇形）。 */
export const categoryIdSchema = z.string().trim().regex(/^[a-z][a-z0-9_]{1,48}$/, '设备分类编码格式不正确');

/** SSR 页面查询：空字符串按未提供处理（?status=&q= 不报错）。 */
export function dropEmptyStrings(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v !== '') out[k] = v;
  }
  return out;
}
