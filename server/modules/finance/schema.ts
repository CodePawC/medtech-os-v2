/**
 * finance API 契约（zod .strict()）：列表查询 / 路径参数 / 写命令请求体 / SSR 页面查询。
 * 视图与响应信封见 schema-views.ts；SSR 表单 schema 见 schema-forms.ts。
 * 金额一律为字符串（NUMERIC(14,2)），日期 YYYY-MM-DD，期间 YYYY-MM。
 */
import { z } from 'zod';
import {
  ASSET_CATEGORIES,
  ASSET_STATUSES,
  BUDGET_ACTIONS,
  BUDGET_CATEGORIES,
  BUDGET_STATUSES,
  CONTRACT_ACTIONS,
  CONTRACT_CHANGE_TYPES,
  CONTRACT_STATUSES,
  CONTRACT_TYPES,
  DEPRECIATION_METHODS,
  INVOICE_ACTIONS,
  INVOICE_DIRECTIONS,
  INVOICE_STATUSES,
} from './constants.js';
import {
  cardNoSchema,
  codeSchema,
  dateSchema,
  dropEmptyStrings,
  emptyQuerySchema,
  idRefSchema,
  moneyDefaultZero,
  moneySchema,
  optionalDate,
  optionalIdRef,
  optionalMoney,
  optionalQueryIdRef,
  periodSchema,
  residualRateSchema,
  signedMoneySchema,
  taxRateSchema,
} from './schema-common.js';

export { emptyQuerySchema };
export * from './schema-views.js';

const contractTypeSchema = z.enum(CONTRACT_TYPES);
const contractStatusSchema = z.enum(CONTRACT_STATUSES);
const contractActionSchema = z.enum(CONTRACT_ACTIONS);
const contractChangeTypeSchema = z.enum(CONTRACT_CHANGE_TYPES);
const invoiceDirectionSchema = z.enum(INVOICE_DIRECTIONS);
const invoiceStatusSchema = z.enum(INVOICE_STATUSES);
const invoiceActionSchema = z.enum(INVOICE_ACTIONS);
const budgetCategorySchema = z.enum(BUDGET_CATEGORIES);
const budgetStatusSchema = z.enum(BUDGET_STATUSES);
const budgetActionSchema = z.enum(BUDGET_ACTIONS);
const assetCategorySchema = z.enum(ASSET_CATEGORIES);
const assetStatusSchema = z.enum(ASSET_STATUSES);
const depreciationMethodSchema = z.enum(DEPRECIATION_METHODS);

const contractIdSchema = idRefSchema('CT', '合同编号');
const invoiceIdSchema = idRefSchema('INV', '发票编号');
const budgetIdSchema = idRefSchema('BDG', '预算编号');
const assetIdSchema = idRefSchema('FA', '资产编号');
const depreciationIdSchema = idRefSchema('DPR', '折旧记录编号');

function checkDateOrder(val: { startDate?: string | null; endDate?: string | null }, ctx: z.RefinementCtx): void {
  if (val.startDate && val.endDate && val.endDate < val.startDate) {
    ctx.addIssue({ code: 'custom', path: ['endDate'], message: '结束日期不得早于开始日期' });
  }
}

// ---- 列表查询 / 路径参数 ----

const pageBase = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

const listContractsBase = {
  q: z.string().trim().max(100).optional(),
  contractType: contractTypeSchema.optional(),
  status: contractStatusSchema.optional(),
  ...pageBase,
};
export const listContractsQuerySchema = z.object(listContractsBase).strict();
export type ListContractsQuery = z.infer<typeof listContractsQuerySchema>;

const listInvoicesBase = {
  q: z.string().trim().max(100).optional(),
  direction: invoiceDirectionSchema.optional(),
  status: invoiceStatusSchema.optional(),
  contractId: optionalQueryIdRef('CT', '合同编号'),
  ...pageBase,
};
export const listInvoicesQuerySchema = z.object(listInvoicesBase).strict();
export type ListInvoicesQuery = z.infer<typeof listInvoicesQuerySchema>;

const listBudgetsBase = {
  q: z.string().trim().max(100).optional(),
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  category: budgetCategorySchema.optional(),
  status: budgetStatusSchema.optional(),
  ...pageBase,
};
export const listBudgetsQuerySchema = z.object(listBudgetsBase).strict();
export type ListBudgetsQuery = z.infer<typeof listBudgetsQuerySchema>;

const listAssetsBase = {
  q: z.string().trim().max(100).optional(),
  category: assetCategorySchema.optional(),
  status: assetStatusSchema.optional(),
  ...pageBase,
};
export const listAssetsQuerySchema = z.object(listAssetsBase).strict();
export type ListAssetsQuery = z.infer<typeof listAssetsQuerySchema>;

const listDepreciationBase = {
  assetId: optionalQueryIdRef('FA', '资产编号'),
  period: periodSchema.optional(),
  ...pageBase,
};
export const listDepreciationQuerySchema = z.object(listDepreciationBase).strict();
export type ListDepreciationQuery = z.infer<typeof listDepreciationQuerySchema>;

export const contractIdParamSchema = z.object({ id: contractIdSchema }).strict();
export const invoiceIdParamSchema = z.object({ id: invoiceIdSchema }).strict();
export const budgetIdParamSchema = z.object({ id: budgetIdSchema }).strict();
export const assetIdParamSchema = z.object({ id: assetIdSchema }).strict();
export const depreciationIdParamSchema = z.object({ id: depreciationIdSchema }).strict();

// ---- 合同写命令 ----

export const createContractBodySchema = z
  .object({
    code: codeSchema,
    name: z.string().trim().min(1).max(200),
    contractType: contractTypeSchema.default('equipment_procurement'),
    counterparty: z.string().trim().min(1).max(200),
    amount: moneyDefaultZero,
    startDate: optionalDate,
    endDate: optionalDate,
    projectId: optionalIdRef('PRJ', '项目编号'),
    status: contractStatusSchema.default('active'),
    description: z.string().trim().max(2000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict()
  .superRefine(checkDateOrder);
export type CreateContractBody = z.infer<typeof createContractBodySchema>;

export const updateContractBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    code: codeSchema,
    name: z.string().trim().min(1).max(200),
    contractType: contractTypeSchema.default('equipment_procurement'),
    counterparty: z.string().trim().min(1).max(200),
    amount: moneyDefaultZero,
    startDate: optionalDate,
    endDate: optionalDate,
    projectId: optionalIdRef('PRJ', '项目编号'),
    description: z.string().trim().max(2000).default(''),
  })
  .strict()
  .superRefine(checkDateOrder);
export type UpdateContractBody = z.infer<typeof updateContractBodySchema>;

export const contractStatusBodySchema = z
  .object({
    action: contractActionSchema,
    expectedVersion: z.coerce.number().int().min(1),
    comment: z.string().trim().max(500).default(''),
  })
  .strict();
export type ContractStatusBody = z.infer<typeof contractStatusBodySchema>;

export const createContractChangeBodySchema = z
  .object({
    changeType: contractChangeTypeSchema.default('amount'),
    changeDate: dateSchema,
    amountDelta: signedMoneySchema.default('0'),
    reason: z.string().trim().min(1).max(1000),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type CreateContractChangeBody = z.infer<typeof createContractChangeBodySchema>;

// ---- 发票写命令 ----

export const createInvoiceBodySchema = z
  .object({
    direction: invoiceDirectionSchema.default('issued'),
    invoiceNo: z.string().trim().min(1).max(64),
    title: z.string().trim().max(200).default(''),
    contractId: optionalIdRef('CT', '合同编号'),
    amountExclTax: moneyDefaultZero,
    taxRate: taxRateSchema,
    taxAmount: optionalMoney,
    totalAmount: optionalMoney,
    issueDate: dateSchema,
    remark: z.string().trim().max(1000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type CreateInvoiceBody = z.infer<typeof createInvoiceBodySchema>;

export const updateInvoiceBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    direction: invoiceDirectionSchema.default('issued'),
    invoiceNo: z.string().trim().min(1).max(64),
    title: z.string().trim().max(200).default(''),
    contractId: optionalIdRef('CT', '合同编号'),
    amountExclTax: moneyDefaultZero,
    taxRate: taxRateSchema,
    taxAmount: optionalMoney,
    totalAmount: optionalMoney,
    issueDate: dateSchema,
    remark: z.string().trim().max(1000).default(''),
  })
  .strict();
export type UpdateInvoiceBody = z.infer<typeof updateInvoiceBodySchema>;

export const invoiceStatusBodySchema = z
  .object({
    action: invoiceActionSchema,
    expectedVersion: z.coerce.number().int().min(1),
    comment: z.string().trim().max(500).default(''),
  })
  .strict();
export type InvoiceStatusBody = z.infer<typeof invoiceStatusBodySchema>;

// ---- 预算写命令 ----

export const createBudgetBodySchema = z
  .object({
    code: codeSchema,
    name: z.string().trim().min(1).max(200),
    year: z.coerce.number().int().min(2000).max(2100),
    department: z.string().trim().max(100).default(''),
    projectId: optionalIdRef('PRJ', '项目编号'),
    category: budgetCategorySchema.default('other'),
    amount: moneyDefaultZero,
    status: budgetStatusSchema.default('draft'),
    remark: z.string().trim().max(1000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type CreateBudgetBody = z.infer<typeof createBudgetBodySchema>;

export const updateBudgetBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    code: codeSchema,
    name: z.string().trim().min(1).max(200),
    year: z.coerce.number().int().min(2000).max(2100),
    department: z.string().trim().max(100).default(''),
    projectId: optionalIdRef('PRJ', '项目编号'),
    category: budgetCategorySchema.default('other'),
    amount: moneyDefaultZero,
    remark: z.string().trim().max(1000).default(''),
  })
  .strict();
export type UpdateBudgetBody = z.infer<typeof updateBudgetBodySchema>;

export const budgetStatusBodySchema = z
  .object({
    action: budgetActionSchema,
    expectedVersion: z.coerce.number().int().min(1),
    comment: z.string().trim().max(500).default(''),
  })
  .strict();
export type BudgetStatusBody = z.infer<typeof budgetStatusBodySchema>;

export const budgetExecutionBodySchema = z
  .object({
    amount: moneySchema.refine((v) => !/^0+(\.0{1,2})?$/.test(v), '执行金额必须大于 0'),
    expectedVersion: z.coerce.number().int().min(1),
    note: z.string().trim().max(200).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type BudgetExecutionBody = z.infer<typeof budgetExecutionBodySchema>;

// ---- 固定资产写命令 ----

export const createAssetBodySchema = z
  .object({
    cardNo: cardNoSchema,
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
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type CreateAssetBody = z.infer<typeof createAssetBodySchema>;

export const updateAssetBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    cardNo: cardNoSchema,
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
  })
  .strict();
export type UpdateAssetBody = z.infer<typeof updateAssetBodySchema>;

// ---- 折旧写命令 ----

export const accrueDepreciationBodySchema = z
  .object({
    assetId: assetIdSchema,
    period: periodSchema,
    note: z.string().trim().max(500).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type AccrueDepreciationBody = z.infer<typeof accrueDepreciationBodySchema>;

// ---- SSR 页面查询 ----

export const contractListPageQuerySchema = z.preprocess(dropEmptyStrings, z.object(listContractsBase).strict());
export type ContractListPageQuery = z.infer<typeof contractListPageQuerySchema>;
export const invoiceListPageQuerySchema = z.preprocess(dropEmptyStrings, z.object(listInvoicesBase).strict());
export type InvoiceListPageQuery = z.infer<typeof invoiceListPageQuerySchema>;
export const budgetListPageQuerySchema = z.preprocess(dropEmptyStrings, z.object(listBudgetsBase).strict());
export type BudgetListPageQuery = z.infer<typeof budgetListPageQuerySchema>;
export const assetListPageQuerySchema = z.preprocess(dropEmptyStrings, z.object(listAssetsBase).strict());
export type AssetListPageQuery = z.infer<typeof assetListPageQuerySchema>;
export const depreciationListPageQuerySchema = z.preprocess(dropEmptyStrings, z.object(listDepreciationBase).strict());
export type DepreciationListPageQuery = z.infer<typeof depreciationListPageQuerySchema>;
