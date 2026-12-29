/**
 * equipment API 契约（zod .strict()）与 SSR 页面/表单 schema。
 * 医械台账（medical）可写；非医疗设备/固定资产（non_medical/fixed_asset）只读视图（写接口 422 EQUIPMENT_READONLY_ASSET）。
 */
import { z } from 'zod';
import { ASSET_KINDS, EQUIPMENT_STATUSES } from './constants.js';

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
const assetKindSchema = z.enum(ASSET_KINDS);
const statusSchema = z.enum(EQUIPMENT_STATUSES);
const idRefSchema = (prefix: string) => z.string().trim().regex(new RegExp(`^${prefix}-[A-Za-z0-9_-]{6,64}$`), '关联编号格式不正确');
const categoryIdSchema = z.string().trim().regex(/^[a-z][a-z0-9_]{1,48}$/, '设备分类编码格式不正确');
const assetCodeSchema = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{1,63}$/, '资产编码格式不正确（2–64 位字母/数字/_.-）');
const moneySchema = z.string().trim().regex(/^\d{1,12}(\.\d{1,2})?$/, '金额格式不正确（最多两位小数）');
const dateSchema = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD');
const optionalRef = (prefix: string) => z.union([idRefSchema(prefix), z.literal(''), z.null()]).optional();
const optionalMoney = z.union([moneySchema, z.literal(''), z.null()]).optional();
const optionalDate = z.union([dateSchema, z.literal(''), z.null()]).optional();

// ---- 视图（API 输出） ----
export const equipmentViewSchema = z.object({
  id: z.string(),
  assetCode: z.string(),
  name: z.string(),
  assetKind: z.string(),
  assetKindLabel: z.string(),
  categoryId: z.string(),
  categoryName: z.string(),
  departmentId: z.string().nullable(),
  departmentName: z.string().nullable(),
  supplierId: z.string().nullable(),
  supplierName: z.string().nullable(),
  responsibleStaffId: z.string().nullable(),
  responsibleStaffName: z.string().nullable(),
  model: z.string(),
  serialNo: z.string(),
  manufacturer: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  location: z.string(),
  purchaseAmount: z.string().nullable(),
  purchasedAt: z.string().nullable(),
  warrantyUntil: z.string().nullable(),
  remark: z.string(),
  version: z.number(),
  readOnly: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type EquipmentView = z.infer<typeof equipmentViewSchema>;

export const equipmentHistoryItemSchema = z.object({
  id: z.number(),
  equipmentId: z.string(),
  equipmentVersion: z.number(),
  action: z.string(),
  actionLabel: z.string(),
  fromStatus: z.string().nullable(),
  fromStatusLabel: z.string(),
  toStatus: z.string(),
  toStatusLabel: z.string(),
  operatorId: z.string(),
  operatorName: z.string(),
  comment: z.string(),
  decidedAt: z.string(),
});
export type EquipmentHistoryItemView = z.infer<typeof equipmentHistoryItemSchema>;

export const equipmentListResponseSchema = listEnvelope(equipmentViewSchema);
export const equipmentResponseSchema = itemEnvelope(equipmentViewSchema);
export const equipmentHistoryResponseSchema = listEnvelope(equipmentHistoryItemSchema);

// ---- API 查询 / 参数 / 请求体 ----
export const listEquipmentQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    categoryId: categoryIdSchema.optional(),
    departmentId: idRefSchema('DEP').optional(),
    status: statusSchema.optional(),
    assetKind: assetKindSchema.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
export type ListEquipmentQuery = z.infer<typeof listEquipmentQuerySchema>;

export const equipmentIdParamSchema = z.object({ id: idRefSchema('EQ') }).strict();

export const createEquipmentBodySchema = z
  .object({
    assetCode: assetCodeSchema,
    name: z.string().trim().min(1).max(120),
    assetKind: assetKindSchema.default('medical'),
    categoryId: categoryIdSchema,
    departmentId: optionalRef('DEP'),
    supplierId: optionalRef('SUP'),
    responsibleStaffId: optionalRef('STF'),
    model: z.string().trim().max(120).default(''),
    serialNo: z.string().trim().max(120).default(''),
    manufacturer: z.string().trim().max(200).default(''),
    status: statusSchema.default('in_stock'),
    location: z.string().trim().max(200).default(''),
    purchaseAmount: optionalMoney,
    purchasedAt: optionalDate,
    warrantyUntil: optionalDate,
    remark: z.string().trim().max(2000).default(''),
  })
  .strict();
export type CreateEquipmentBody = z.infer<typeof createEquipmentBodySchema>;

export const updateEquipmentBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    name: z.string().trim().min(1).max(120),
    categoryId: categoryIdSchema,
    departmentId: optionalRef('DEP'),
    supplierId: optionalRef('SUP'),
    responsibleStaffId: optionalRef('STF'),
    model: z.string().trim().max(120).default(''),
    serialNo: z.string().trim().max(120).default(''),
    manufacturer: z.string().trim().max(200).default(''),
    status: statusSchema.default('in_stock'),
    location: z.string().trim().max(200).default(''),
    purchaseAmount: optionalMoney,
    purchasedAt: optionalDate,
    warrantyUntil: optionalDate,
    remark: z.string().trim().max(2000).default(''),
    comment: z.string().trim().max(2000).default(''),
  })
  .strict();
export type UpdateEquipmentBody = z.infer<typeof updateEquipmentBodySchema>;

// ---- SSR 页面查询 / 表单（application/x-www-form-urlencoded） ----
function dropEmptyStrings(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v !== '') out[k] = v;
  }
  return out;
}

export const equipmentListPageQuerySchema = z.preprocess(
  dropEmptyStrings,
  z
    .object({
      kind: assetKindSchema.default('medical'),
      q: z.string().trim().max(100).optional(),
      categoryId: categoryIdSchema.optional(),
      departmentId: idRefSchema('DEP').optional(),
      status: statusSchema.optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
    })
    .strict(),
);
export type EquipmentListPageQuery = z.infer<typeof equipmentListPageQuerySchema>;

export const equipmentFormSchema = z
  .object({
    assetCode: assetCodeSchema,
    name: z.string().trim().min(1).max(120),
    categoryId: categoryIdSchema,
    departmentId: z.union([idRefSchema('DEP'), z.literal('')]).default(''),
    supplierId: z.union([idRefSchema('SUP'), z.literal('')]).default(''),
    responsibleStaffId: z.union([idRefSchema('STF'), z.literal('')]).default(''),
    model: z.string().trim().max(120).default(''),
    serialNo: z.string().trim().max(120).default(''),
    manufacturer: z.string().trim().max(200).default(''),
    status: statusSchema.default('in_stock'),
    location: z.string().trim().max(200).default(''),
    purchaseAmount: z.union([moneySchema, z.literal('')]).default(''),
    purchasedAt: z.union([dateSchema, z.literal('')]).default(''),
    warrantyUntil: z.union([dateSchema, z.literal('')]).default(''),
    remark: z.string().trim().max(2000).default(''),
    comment: z.string().trim().max(2000).default(''),
    expectedVersion: z.coerce.number().int().min(1).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type EquipmentForm = z.infer<typeof equipmentFormSchema>;
