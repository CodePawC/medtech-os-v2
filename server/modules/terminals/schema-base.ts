/** terminals 契约公共部分：统一响应包、错误响应、通用字段规则（日期/金额/编号/IP/MAC）。 */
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
export const idRefSchema = (prefix: string, label = '编号') =>
  z.string().trim().regex(new RegExp(`^${prefix}-${ID_SUFFIX}$`), `${label}格式不正确`);

export const deviceIdSchema = idRefSchema('TRM', '终端设备编号');
export const batchIdSchema = idRefSchema('TEB', '入库批次编号');
export const changeIdSchema = idRefSchema('TEC', '变动单编号');
export const inventoryIdSchema = idRefSchema('TEI', '盘点单编号');
export const itemIdSchema = z.coerce.number().int().min(1);

export const departmentIdSchema = idRefSchema('DEP', '科室编号');
export const supplierIdSchema = idRefSchema('SUP', '供应商编号');
export const staffIdSchema = idRefSchema('STF', '员工编号');
export const userIdSchema = idRefSchema('USR', '用户编号');
export const categoryIdSchema = z.string().trim().regex(/^[a-z][a-z0-9_]{1,48}$/, '设备分类编码格式不正确');
export const assetCodeSchema = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{1,63}$/, '资产编码格式不正确（2–64 位字母/数字/_.-）');
export const moneySchema = z.string().trim().regex(/^\d{1,12}(\.\d{1,2})?$/, '金额格式不正确（最多两位小数）');
export const dateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, '日期无效');

/**
 * IPv4 地址：空串或四段 0–255 数字（与 DB CHECK terminal_devices_ip_format 保持同一条正则；DB 只校验数字位数）。
 */
export const ipSchema = z
  .string()
  .trim()
  .refine((v) => v === '' || /^([0-9]{1,3}\.){3}[0-9]{1,3}$/.test(v), 'IP 地址格式不正确（如 192.168.1.10）')
  .refine((v) => v === '' || v.split('.').every((p) => Number(p) <= 255), 'IP 地址每段需在 0–255');
/**
 * MAC 地址：空串或 6 组冒号分隔十六进制；统一存大写（toUpperCase 规范化）以便检索与展示。
 */
export const macSchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .refine((v) => v === '' || /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(v), 'MAC 地址格式不正确（如 00:1A:2B:3C:4D:5E）');
export const hostnameSchema = z
  .string()
  .trim()
  .transform((v) => v.toLowerCase())
  .refine((v) => v.length <= 120, '主机名不超过 120 个字符');

export const optionalRef = (prefix: string, label = '编号') => z.union([idRefSchema(prefix, label), z.literal(''), z.null()]).optional();
export const optionalMoney = z.union([moneySchema, z.literal(''), z.null()]).optional();
export const optionalDate = z.union([dateSchema, z.literal(''), z.null()]).optional();

export const idemSchema = z.string().trim().max(128).optional();
export const expectedVersionSchema = z.coerce.number().int().min(1);
export const pageSchema = z.coerce.number().int().min(1).default(1);
export const pageSizeSchema = z.coerce.number().int().min(1).max(100).default(20);

/** SSR 页面查询：丢弃空串，避免 `<select>` 空选项触发枚举校验失败。 */
export function normalizePageQuery(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v !== '') out[k] = v;
  }
  return out;
}

/** 动作表单通用体：expectedVersion 乐观锁 + 可选备注/幂等键。 */
export const actionCommentBodySchema = z
  .object({ expectedVersion: expectedVersionSchema, comment: z.string().trim().max(1000).default(''), _idempotencyKey: idemSchema })
  .strict();
export const actionPlainBodySchema = z
  .object({ expectedVersion: expectedVersionSchema, _idempotencyKey: idemSchema })
  .strict();
export const actionNoteBodySchema = z
  .object({ expectedVersion: expectedVersionSchema, note: z.string().trim().max(1000).default(''), _idempotencyKey: idemSchema })
  .strict();
