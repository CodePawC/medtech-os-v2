/**
 * fixed-assets API 契约（zod .strict()）：固定资产卡片 / 履历 / 折旧 / 列表查询 / 路径参数 / SSR 页面查询。
 * 扩展表（变更/盘点/导入/对账）契约在 schema-ledgers.ts 并在此统一导出；视图见 schema-views.ts；SSR 表单见 schema-forms.ts。
 * 金额一律为字符串（NUMERIC(14,2)），日期 YYYY-MM-DD，期间 YYYY-MM。
 */
import { z } from 'zod';
import { ASSET_CATEGORIES, ASSET_STATUSES, DEPRECIATION_METHODS } from './constants.js';
import {
  cardNoSchema,
  dateSchema,
  dropEmptyStrings,
  emptyQuerySchema,
  idRefSchema,
  moneyDefaultZero,
  optionalCardNo,
  optionalDate,
  optionalIdRef,
  periodSchema,
  residualRateSchema,
} from './schema-common.js';

export { emptyQuerySchema };
export * from './schema-views.js';
export * from './schema-ledgers.js';

const assetCategorySchema = z.enum(ASSET_CATEGORIES);
const assetStatusSchema = z.enum(ASSET_STATUSES);
const depreciationMethodSchema = z.enum(DEPRECIATION_METHODS);
const assetIdSchema = idRefSchema('FA', '资产编号');

// ---- 列表查询 / 路径参数 ----

const pageBase = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

const assetFilterBase = {
  q: z.string().trim().max(100).optional(),
  category: assetCategorySchema.optional(),
  status: assetStatusSchema.optional(),
  usingDepartment: z.string().trim().max(100).optional(),
};

const listAssetsBase = {
  ...assetFilterBase,
  ...pageBase,
};
export const listAssetsQuerySchema = z.object(listAssetsBase).strict();
export type ListAssetsQuery = z.infer<typeof listAssetsQuerySchema>;

/** CSV 导出查询：与列表相同筛选口径（q/分类/状态/使用科室），不分页（page/pageSize 等未知字段 strict 拒绝）。 */
export const exportAssetsQuerySchema = z.object(assetFilterBase).strict();
export type ExportAssetsQuery = z.infer<typeof exportAssetsQuerySchema>;

export const assetIdParamSchema = z.object({ id: assetIdSchema }).strict();

// ---- 固定资产卡片写命令 ----

const cardFieldsBase = {
  name: z.string().trim().min(1).max(200),
  category: assetCategorySchema.default('medical_equipment'),
  originalValue: moneyDefaultZero,
  residualRate: residualRateSchema,
  usefulLifeYears: z.coerce.number().int().min(1).max(100).default(5),
  depreciationMethod: depreciationMethodSchema.default('straight_line'),
  startDate: dateSchema,
  usingDepartment: z.string().trim().max(100).default(''),
  responsiblePerson: z.string().trim().max(100).default(''),
  equipmentId: optionalIdRef('EQ', '设备编号'),
  status: assetStatusSchema.default('in_use'),
  remark: z.string().trim().max(1000).default(''),
};

export const createAssetBodySchema = z
  .object({
    cardNo: optionalCardNo,
    ...cardFieldsBase,
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type CreateAssetBody = z.infer<typeof createAssetBodySchema>;

export const updateAssetBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    cardNo: cardNoSchema,
    ...cardFieldsBase,
  })
  .strict();
export type UpdateAssetBody = z.infer<typeof updateAssetBodySchema>;

export const assetStatusBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    status: assetStatusSchema,
    comment: z.string().trim().max(1000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type AssetStatusBody = z.infer<typeof assetStatusBodySchema>;

// ---- 折旧计提写命令（资产 ID 走路径参数） ----

export const depreciateBodySchema = z
  .object({
    period: periodSchema,
    note: z.string().trim().max(500).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type DepreciateBody = z.infer<typeof depreciateBodySchema>;

/** 批量计提折旧请求体：期间 + 备注；未处置卡片逐卡计提或跳过，单事务全部成功或全部回滚。 */
export const batchDepreciateBodySchema = z
  .object({
    period: periodSchema,
    note: z.string().trim().max(500).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type BatchDepreciateBody = z.infer<typeof batchDepreciateBodySchema>;

// ---- SSR 页面查询 ----

const listAssetPageBase = {
  q: z.string().trim().max(100).optional(),
  category: z.string().trim().max(64).optional(),
  status: z.string().trim().max(64).optional(),
  usingDepartment: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

export const assetListPageQuerySchema = z
  .preprocess(dropEmptyStrings, z.object(listAssetPageBase).strict())
  .transform((v) => ({
    ...v,
    category: ASSET_CATEGORIES.includes(v.category as (typeof ASSET_CATEGORIES)[number])
      ? (v.category as (typeof ASSET_CATEGORIES)[number])
      : undefined,
    status: ASSET_STATUSES.includes(v.status as (typeof ASSET_STATUSES)[number])
      ? (v.status as (typeof ASSET_STATUSES)[number])
      : undefined,
  }))
  .transform((v): ListAssetsQuery => ({ ...v }));
export type AssetListPageQuery = z.infer<typeof assetListPageQuerySchema>;

export function normalizeAssetPageQuery(raw: unknown): AssetListPageQuery {
  const parsed = assetListPageQuerySchema.safeParse(raw);
  return parsed.success ? parsed.data : { page: 1, pageSize: 20, category: undefined, status: undefined };
}

export { dateSchema, optionalDate };
