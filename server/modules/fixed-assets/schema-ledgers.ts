/**
 * fixed-assets 台账扩展 API 契约（zod .strict()）：变更申请 / 盘点单 / 导入批次 / 对账单元数据与写命令。
 * 由 schema.ts 统一 re-export，路由与页面从 './schema.js' 一处导入。
 */
import { z } from 'zod';
import {
  ASSET_CATEGORIES,
  CHANGE_STATUSES,
  CHANGE_TYPES,
  DEPRECIATION_METHODS,
  IMPORT_BATCH_STATUSES,
  INVENTORY_STATUSES,
  RECONCILIATION_STATUSES,
} from './constants.js';
import {
  dateSchema,
  dropEmptyStrings,
  idRefSchema,
  moneyDefaultZero,
  moneySchema,
  optionalIdRef,
  periodSchema,
} from './schema-common.js';

const changeTypeSchema = z.enum(CHANGE_TYPES);
const changeStatusSchema = z.enum(CHANGE_STATUSES);
const inventoryStatusSchema = z.enum(INVENTORY_STATUSES);
const inventoryCheckResultSchema = z.enum(['matched', 'mismatch', 'missing', 'surplus'] as const);
const importBatchStatusSchema = z.enum(IMPORT_BATCH_STATUSES);
const reconciliationStatusSchema = z.enum(RECONCILIATION_STATUSES);
const assetIdSchema = idRefSchema('FA', '资产编号');
const changeIdSchema = idRefSchema('FAC', '变更申请编号');
const inventoryIdSchema = idRefSchema('FAI', '盘点单编号');
const importBatchIdSchema = idRefSchema('FIM', '导入批次编号');
const reconciliationIdSchema = idRefSchema('FAR', '对账单编号');

const pageBase = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

// ---- 路径参数 ----

export const changeIdParamSchema = z.object({ id: changeIdSchema }).strict();
export const inventoryIdParamSchema = z.object({ id: inventoryIdSchema }).strict();
export const inventoryItemParamSchema = z.object({ id: inventoryIdSchema, itemId: z.coerce.number().int().min(1) }).strict();
export const importBatchIdParamSchema = z.object({ id: importBatchIdSchema }).strict();
export const reconciliationIdParamSchema = z.object({ id: reconciliationIdSchema }).strict();

// ---- 列表查询 ----

const listChangesBase = {
  q: z.string().trim().max(100).optional(),
  assetId: optionalIdRef('FA', '资产编号').optional(),
  changeType: changeTypeSchema.optional(),
  status: changeStatusSchema.optional(),
  ...pageBase,
};
export const listChangesQuerySchema = z.object(listChangesBase).strict();
export type ListChangesQuery = z.infer<typeof listChangesQuerySchema>;

const listInventoriesBase = {
  q: z.string().trim().max(100).optional(),
  status: inventoryStatusSchema.optional(),
  ...pageBase,
};
export const listInventoriesQuerySchema = z.object(listInventoriesBase).strict();
export type ListInventoriesQuery = z.infer<typeof listInventoriesQuerySchema>;

const listImportBatchesBase = {
  q: z.string().trim().max(100).optional(),
  status: importBatchStatusSchema.optional(),
  ...pageBase,
};
export const listImportBatchesQuerySchema = z.object(listImportBatchesBase).strict();
export type ListImportBatchesQuery = z.infer<typeof listImportBatchesQuerySchema>;

const listReconciliationsBase = {
  q: z.string().trim().max(100).optional(),
  period: periodSchema.optional(),
  status: reconciliationStatusSchema.optional(),
  ...pageBase,
};
export const listReconciliationsQuerySchema = z.object(listReconciliationsBase).strict();
export type ListReconciliationsQuery = z.infer<typeof listReconciliationsQuerySchema>;

// ---- 变更申请写命令 ----
// 拆分/合并分摊（0020）：allocatedAmount 为分摊金额（拆分须等于 amount；合并取源卡原值），
// allocationRatio 为占源卡原值百分比（0..100，最多 2 位小数；拆分缺省按 amount / 源卡原值 × 100 计算，合并固定 100.00）。

const optionalAllocatedAmount = z
  .union([moneySchema, z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === undefined || v === null || v === '' ? null : v));

const optionalAllocationRatio = z
  .union([moneySchema, z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === undefined || v === null || v === '' ? null : v))
  .refine((v) => v === null || Number(v) <= 100, '分摊比例应在 0–100 之间');

export const createChangeBodySchema = z
  .object({
    assetId: assetIdSchema,
    changeType: changeTypeSchema,
    targetAssetId: optionalIdRef('FA', '目标资产编号'),
    fromDepartment: z.string().trim().max(100).default(''),
    toDepartment: z.string().trim().max(100).default(''),
    fromPerson: z.string().trim().max(100).default(''),
    toPerson: z.string().trim().max(100).default(''),
    amount: moneyDefaultZero,
    allocatedAmount: optionalAllocatedAmount,
    allocationRatio: optionalAllocationRatio,
    reason: z.string().trim().min(1).max(1000),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type CreateChangeBody = z.infer<typeof createChangeBodySchema>;

export const changeDecisionBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1).optional(),
    comment: z.string().trim().max(1000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type ChangeDecisionBody = z.infer<typeof changeDecisionBodySchema>;

// ---- 盘点单写命令 ----

export const createInventoryBodySchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    remark: z.string().trim().max(1000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type CreateInventoryBody = z.infer<typeof createInventoryBodySchema>;

export const inventoryActionBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type InventoryActionBody = z.infer<typeof inventoryActionBodySchema>;

export const inventoryItemCheckBodySchema = z
  .object({
    result: inventoryCheckResultSchema,
    actualLocation: z.string().trim().max(200).default(''),
    remark: z.string().trim().max(1000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type InventoryItemCheckBody = z.infer<typeof inventoryItemCheckBodySchema>;

// ---- 导入批次写命令 ----
// 导入行：CSV/JSON 原始值宽松归一（非法日期/金额/枚举落库为 NULL，由 process 标记 error 行），
// 文本列按表约束截断上限校验；数据库 CHECK 约束保证落库值合法。

const ASSET_CATEGORY_SET = new Set<string>(ASSET_CATEGORIES);
const DEPRECIATION_METHOD_SET = new Set<string>(DEPRECIATION_METHODS);
const METHOD_LABEL_TO_KEY: Record<string, string> = {
  年限平均法: 'straight_line',
  直线法: 'straight_line',
  双倍余额递减法: 'double_declining',
};
const CATEGORY_LABEL_TO_KEY: Record<string, string> = {
  医疗设备: 'medical_equipment',
  通用设备: 'general_equipment',
  家具: 'furniture',
  车辆: 'vehicle',
  软件: 'software',
  其他: 'other',
};

function rawText(v: unknown): string {
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

function lenientEnum(transform: (s: string) => string | null) {
  return z
    .union([z.string(), z.number(), z.null()])
    .optional()
    .transform((v) => transform(rawText(v)));
}

function lenientMoney(max?: number) {
  return z
    .union([z.string(), z.number(), z.null()])
    .optional()
    .transform((v) => {
      const s = rawText(v);
      if (!/^\d{1,12}(\.\d{1,2})?$/.test(s)) return null;
      if (max !== undefined && Number(s) > max) return null;
      return s;
    });
}

function lenientDate() {
  return z
    .union([z.string(), z.null()])
    .optional()
    .transform((v) => {
      const s = rawText(v);
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
      if (!m) return null;
      const y = Number(m[1]);
      const mo = Number(m[2]);
      const d = Number(m[3]);
      const dt = new Date(Date.UTC(y, mo - 1, d));
      if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
      return s;
    });
}

export const importRowInputSchema = z
  .object({
    cardNo: z.union([z.string(), z.null()]).optional().transform((v) => rawText(v).slice(0, 64)),
    assetName: z.union([z.string(), z.null()]).optional().transform((v) => rawText(v).slice(0, 200)),
    category: lenientEnum((s) => (ASSET_CATEGORY_SET.has(s) ? s : (CATEGORY_LABEL_TO_KEY[s] ?? null))),
    originalValue: lenientMoney(),
    residualRate: lenientMoney(100),
    usefulLifeYears: z
      .union([z.string(), z.number(), z.null()])
      .optional()
      .transform((v) => {
        const s = rawText(v);
        if (!/^\d{1,3}$/.test(s)) return null;
        const n = Number(s);
        return n >= 1 && n <= 100 ? n : null;
      }),
    depreciationMethod: lenientEnum((s) => (DEPRECIATION_METHOD_SET.has(s) ? s : (METHOD_LABEL_TO_KEY[s] ?? null))),
    startDate: lenientDate(),
    usingDepartment: z.union([z.string(), z.null()]).optional().transform((v) => rawText(v).slice(0, 100)),
    responsiblePerson: z.union([z.string(), z.null()]).optional().transform((v) => rawText(v).slice(0, 100)),
  })
  .strict();
export type ImportRowInput = z.infer<typeof importRowInputSchema>;

export const createImportBatchBodySchema = z
  .object({
    batchNo: z.string().trim().min(1).max(64),
    sourceFilename: z.string().trim().max(300).default(''),
    remark: z.string().trim().max(1000).default(''),
    importMode: z.literal('merge_by_card_no').optional(),
    rows: z.array(importRowInputSchema).min(1).max(500),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type CreateImportBatchBody = z.infer<typeof createImportBatchBodySchema>;

export const importActionBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type ImportActionBody = z.infer<typeof importActionBodySchema>;

// ---- 对账单写命令 ----

export const createReconciliationBodySchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    period: periodSchema,
    note: z.string().trim().max(1000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type CreateReconciliationBody = z.infer<typeof createReconciliationBodySchema>;

export const reconciliationActionBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type ReconciliationActionBody = z.infer<typeof reconciliationActionBodySchema>;

// ---- SSR 页面查询 ----

export const changeListPageQuerySchema = z.preprocess(
  dropEmptyStrings,
  z
    .object({
      q: z.string().trim().max(100).optional(),
      assetId: z.string().trim().max(100).optional(),
      changeType: z.string().trim().max(64).optional(),
      status: z.string().trim().max(64).optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
    })
    .strict()
    .transform((v) => ({
      ...v,
      assetId: /^FA-[A-Za-z0-9_-]{6,64}$/.test(v.assetId ?? '') ? v.assetId : undefined,
      changeType: CHANGE_TYPES.includes(v.changeType as (typeof CHANGE_TYPES)[number])
        ? (v.changeType as (typeof CHANGE_TYPES)[number])
        : undefined,
      status: CHANGE_STATUSES.includes(v.status as (typeof CHANGE_STATUSES)[number])
        ? (v.status as (typeof CHANGE_STATUSES)[number])
        : undefined,
    })),
);
export type ChangeListPageQuery = z.infer<typeof changeListPageQuerySchema>;
export function normalizeChangePageQuery(raw: unknown): ChangeListPageQuery {
  const parsed = changeListPageQuerySchema.safeParse(raw);
  const base: ChangeListPageQuery = { page: 1, pageSize: 20, assetId: undefined, changeType: undefined, status: undefined };
  return parsed.success ? parsed.data : base;
}

export const inventoryListPageQuerySchema = z.preprocess(
  dropEmptyStrings,
  z
    .object({
      q: z.string().trim().max(100).optional(),
      status: z.string().trim().max(64).optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
    })
    .strict()
    .transform((v) => ({
      ...v,
      status: INVENTORY_STATUSES.includes(v.status as (typeof INVENTORY_STATUSES)[number])
        ? (v.status as (typeof INVENTORY_STATUSES)[number])
        : undefined,
    })),
);
export type InventoryListPageQuery = z.infer<typeof inventoryListPageQuerySchema>;
export function normalizeInventoryPageQuery(raw: unknown): InventoryListPageQuery {
  const parsed = inventoryListPageQuerySchema.safeParse(raw);
  return parsed.success ? parsed.data : { page: 1, pageSize: 20, status: undefined };
}

export const importBatchListPageQuerySchema = z.preprocess(
  dropEmptyStrings,
  z
    .object({
      q: z.string().trim().max(100).optional(),
      status: z.string().trim().max(64).optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
    })
    .strict()
    .transform((v) => ({
      ...v,
      status: IMPORT_BATCH_STATUSES.includes(v.status as (typeof IMPORT_BATCH_STATUSES)[number])
        ? (v.status as (typeof IMPORT_BATCH_STATUSES)[number])
        : undefined,
    })),
);
export type ImportBatchListPageQuery = z.infer<typeof importBatchListPageQuerySchema>;
export function normalizeImportBatchPageQuery(raw: unknown): ImportBatchListPageQuery {
  const parsed = importBatchListPageQuerySchema.safeParse(raw);
  return parsed.success ? parsed.data : { page: 1, pageSize: 20, status: undefined };
}

export const reconciliationListPageQuerySchema = z.preprocess(
  dropEmptyStrings,
  z
    .object({
      q: z.string().trim().max(100).optional(),
      period: z.string().trim().max(7).optional(),
      status: z.string().trim().max(64).optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
    })
    .strict()
    .transform((v) => ({
      ...v,
      period: /^[0-9]{4}-(0[1-9]|1[0-2])$/.test(v.period ?? '') ? v.period : undefined,
      status: RECONCILIATION_STATUSES.includes(v.status as (typeof RECONCILIATION_STATUSES)[number])
        ? (v.status as (typeof RECONCILIATION_STATUSES)[number])
        : undefined,
    })),
);
export type ReconciliationListPageQuery = z.infer<typeof reconciliationListPageQuerySchema>;
export function normalizeReconciliationPageQuery(raw: unknown): ReconciliationListPageQuery {
  const parsed = reconciliationListPageQuerySchema.safeParse(raw);
  return parsed.success ? parsed.data : { page: 1, pageSize: 20, period: undefined, status: undefined };
}

export { dateSchema };
