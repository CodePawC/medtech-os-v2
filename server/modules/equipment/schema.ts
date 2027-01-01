/**
 * equipment API 契约（zod .strict()）与 SSR 页面/表单 schema。
 * 0016 起医械台账独立为 medical_equipment：本模块只管理医械台账（EQ-），不再有 asset_kind 字段；
 * 非医设备/终端/固定资产各自独立台账与模块。
 * 入库批次（medical_equipment_intake_batches，MEB-）契约见 schema-batch.ts。
 */
import { z } from 'zod';
import { EQUIPMENT_STATUSES } from './constants.js';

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

// ---- 通用字段规则（供 schema-batch.ts 复用） ----
export const statusSchema = z.enum(EQUIPMENT_STATUSES);
export const idRefSchema = (prefix: string) => z.string().trim().regex(new RegExp(`^${prefix}-[A-Za-z0-9_-]{6,64}$`), '关联编号格式不正确');
export const categoryIdSchema = z.string().trim().regex(/^[a-z][a-z0-9_]{1,48}$/, '设备分类编码格式不正确');
export const assetCodeSchema = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{1,63}$/, '资产编码格式不正确（2–64 位字母/数字/_.-）');
export const moneySchema = z.string().trim().regex(/^\d{1,12}(\.\d{1,2})?$/, '金额格式不正确（最多两位小数）');
export const dateSchema = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD');
export const optionalRef = (prefix: string) => z.union([idRefSchema(prefix), z.literal(''), z.null()]).optional();
export const optionalMoney = z.union([moneySchema, z.literal(''), z.null()]).optional();
export const optionalDate = z.union([dateSchema, z.literal(''), z.null()]).optional();

// ---- 视图（API 输出） ----
export const equipmentViewSchema = z.object({
  id: z.string(),
  assetCode: z.string(),
  name: z.string(),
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
  intakeBatchId: z.string().nullable(),
  intakeBatchNo: z.string().nullable(),
  remark: z.string(),
  version: z.number(),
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
    intakeBatchId: idRefSchema('MEB').optional(),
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
    intakeBatchId: optionalRef('MEB'),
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
    /** undefined = 保留现有批次；''/null = 解绑；非空 = 校验批次存在且为 draft（等于当前批次时跳过 draft 校验）。 */
    intakeBatchId: optionalRef('MEB'),
    remark: z.string().trim().max(2000).default(''),
    comment: z.string().trim().max(2000).default(''),
  })
  .strict();
export type UpdateEquipmentBody = z.infer<typeof updateEquipmentBodySchema>;

// ---- SSR 页面查询 / 表单（application/x-www-form-urlencoded） ----
/** 丢弃空串；并忽略历史遗留的 kind 参数（0016 起医械台账单一视图，kind 不再参与筛选）。 */
function normalizePageQuery(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (k === 'kind') continue;
    if (v !== '') out[k] = v;
  }
  return out;
}

export const equipmentListPageQuerySchema = z.preprocess(
  normalizePageQuery,
  z
    .object({
      q: z.string().trim().max(100).optional(),
      categoryId: categoryIdSchema.optional(),
      departmentId: idRefSchema('DEP').optional(),
      status: statusSchema.optional(),
      intakeBatchId: idRefSchema('MEB').optional(),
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
    intakeBatchId: z.union([idRefSchema('MEB'), z.literal('')]).default(''),
    remark: z.string().trim().max(2000).default(''),
    comment: z.string().trim().max(2000).default(''),
    expectedVersion: z.coerce.number().int().min(1).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type EquipmentForm = z.infer<typeof equipmentFormSchema>;
