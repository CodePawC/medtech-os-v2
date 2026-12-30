/**
 * finance SSR 表单 schema（application/x-www-form-urlencoded）：创建/编辑共用字段 + expectedVersion/_idempotencyKey。
 * 状态动作/变更/执行/计提等子表单 schema 也在此集中声明。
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
} from './constants.js';
import {
  cardNoSchema,
  codeSchema,
  dateSchema,
  idRefSchema,
  moneySchema,
  optionalDate,
  optionalIdRef,
  optionalMoney,
  periodSchema,
  residualRateSchema,
  signedMoneySchema,
  taxRateSchema,
} from './schema-common.js';

const contractIdRef = idRefSchema('CT', '合同编号');

function checkDateOrder(val: { startDate?: string | null; endDate?: string | null }, ctx: z.RefinementCtx): void {
  if (val.startDate && val.endDate && val.endDate < val.startDate) {
    ctx.addIssue({ code: 'custom', path: ['endDate'], message: '结束日期不得早于开始日期' });
  }
}

export const contractFormSchema = z
  .object({
    code: codeSchema,
    name: z.string().trim().min(1).max(200),
    contractType: z.enum(CONTRACT_TYPES).default('equipment_procurement'),
    counterparty: z.string().trim().min(1).max(200),
    amount: moneySchema.default('0'),
    startDate: optionalDate,
    endDate: optionalDate,
    projectId: optionalIdRef('PRJ', '项目编号'),
    status: z.enum(CONTRACT_STATUSES).default('active'),
    description: z.string().trim().max(2000).default(''),
    expectedVersion: z.coerce.number().int().min(1).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict()
  .superRefine(checkDateOrder);
export type ContractForm = z.infer<typeof contractFormSchema>;

export const contractStatusFormSchema = z
  .object({
    action: z.enum(CONTRACT_ACTIONS),
    expectedVersion: z.coerce.number().int().min(1),
    comment: z.string().trim().max(500).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();

export const contractChangeFormSchema = z
  .object({
    changeType: z.enum(CONTRACT_CHANGE_TYPES).default('amount'),
    changeDate: dateSchema,
    amountDelta: signedMoneySchema.default('0'),
    reason: z.string().trim().min(1).max(1000),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type ContractChangeForm = z.infer<typeof contractChangeFormSchema>;

export const invoiceFormSchema = z
  .object({
    direction: z.enum(INVOICE_DIRECTIONS).default('issued'),
    invoiceNo: z.string().trim().min(1).max(64),
    title: z.string().trim().max(200).default(''),
    contractId: optionalIdRef('CT', '合同编号'),
    amountExclTax: moneySchema.default('0'),
    taxRate: taxRateSchema,
    taxAmount: optionalMoney,
    totalAmount: optionalMoney,
    issueDate: dateSchema,
    remark: z.string().trim().max(1000).default(''),
    expectedVersion: z.coerce.number().int().min(1).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type InvoiceForm = z.infer<typeof invoiceFormSchema>;

export const invoiceStatusFormSchema = z
  .object({
    action: z.enum(INVOICE_ACTIONS),
    expectedVersion: z.coerce.number().int().min(1),
    comment: z.string().trim().max(500).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();

export const budgetFormSchema = z
  .object({
    code: codeSchema,
    name: z.string().trim().min(1).max(200),
    year: z.coerce.number().int().min(2000).max(2100),
    department: z.string().trim().max(100).default(''),
    projectId: optionalIdRef('PRJ', '项目编号'),
    category: z.enum(BUDGET_CATEGORIES).default('other'),
    amount: moneySchema.default('0'),
    status: z.enum(BUDGET_STATUSES).default('draft'),
    remark: z.string().trim().max(1000).default(''),
    expectedVersion: z.coerce.number().int().min(1).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type BudgetForm = z.infer<typeof budgetFormSchema>;

export const budgetStatusFormSchema = z
  .object({
    action: z.enum(BUDGET_ACTIONS),
    expectedVersion: z.coerce.number().int().min(1),
    comment: z.string().trim().max(500).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();

export const budgetExecutionFormSchema = z
  .object({
    amount: moneySchema.refine((v) => !/^0+(\.0{1,2})?$/.test(v), '执行金额必须大于 0'),
    expectedVersion: z.coerce.number().int().min(1),
    note: z.string().trim().max(200).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();

export const assetFormSchema = z
  .object({
    cardNo: cardNoSchema,
    name: z.string().trim().min(1).max(200),
    category: z.enum(ASSET_CATEGORIES).default('medical_equipment'),
    originalValue: moneySchema.default('0'),
    residualRate: residualRateSchema,
    usefulLifeYears: z.coerce.number().int().min(1).max(100).default(5),
    depreciationMethod: z.enum(DEPRECIATION_METHODS).default('straight_line'),
    startDate: dateSchema,
    usingDepartment: z.string().trim().max(100).default(''),
    responsiblePerson: z.string().trim().max(100).default(''),
    equipmentId: optionalIdRef('EQ', '设备编号'),
    status: z.enum(ASSET_STATUSES).default('in_use'),
    remark: z.string().trim().max(1000).default(''),
    expectedVersion: z.coerce.number().int().min(1).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type AssetForm = z.infer<typeof assetFormSchema>;

export const depreciationFormSchema = z
  .object({
    assetId: idRefSchema('FA', '资产编号'),
    period: periodSchema,
    note: z.string().trim().max(500).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type DepreciationForm = z.infer<typeof depreciationFormSchema>;

export { contractIdRef };
