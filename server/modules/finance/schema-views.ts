/**
 * finance API 视图契约（zod）：合同/变更/发票/预算/固定资产/折旧视图与响应信封。
 * 金额一律字符串（NUMERIC(14,2)），日期 YYYY-MM-DD，时间 YYYY-MM-DD HH:mm（Asia/Shanghai）。
 */
import { z } from 'zod';
import { itemEnvelope, listEnvelope, okEnvelope } from './schema-common.js';

export const contractViewSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  contractType: z.string(),
  contractTypeLabel: z.string(),
  counterparty: z.string(),
  amount: z.string(),
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
  projectId: z.string().nullable(),
  projectName: z.string().nullable(),
  status: z.string(),
  statusLabel: z.string(),
  description: z.string(),
  createdBy: z.string(),
  createdByName: z.string(),
  version: z.number(),
  changeCount: z.number(),
  invoiceCount: z.number(),
  invoicedTotal: z.string(),
  expiryLevel: z.string(),
  expiryLabel: z.string(),
  expiryReason: z.string(),
  daysToExpiry: z.number().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ContractView = z.infer<typeof contractViewSchema>;

export const contractChangeViewSchema = z.object({
  id: z.string(),
  contractId: z.string(),
  changeType: z.string(),
  changeTypeLabel: z.string(),
  changeDate: z.string(),
  amountDelta: z.string(),
  reason: z.string(),
  createdBy: z.string(),
  createdByName: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ContractChangeView = z.infer<typeof contractChangeViewSchema>;

export const invoiceViewSchema = z.object({
  id: z.string(),
  direction: z.string(),
  directionLabel: z.string(),
  invoiceNo: z.string(),
  title: z.string(),
  contractId: z.string().nullable(),
  contractCode: z.string().nullable(),
  contractName: z.string().nullable(),
  amountExclTax: z.string(),
  taxRate: z.string(),
  taxAmount: z.string(),
  totalAmount: z.string(),
  issueDate: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  verifiedBy: z.string().nullable(),
  verifiedByName: z.string().nullable(),
  verifiedAt: z.string(),
  remark: z.string(),
  createdBy: z.string(),
  createdByName: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type InvoiceView = z.infer<typeof invoiceViewSchema>;

export const budgetViewSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  year: z.number(),
  department: z.string(),
  projectId: z.string().nullable(),
  projectName: z.string().nullable(),
  category: z.string(),
  categoryLabel: z.string(),
  amount: z.string(),
  executedAmount: z.string(),
  remainingAmount: z.string(),
  executionPercent: z.number(),
  overspend: z.boolean(),
  overspendAmount: z.string(),
  overspendLabel: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  remark: z.string(),
  createdBy: z.string(),
  createdByName: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type BudgetView = z.infer<typeof budgetViewSchema>;

export const assetViewSchema = z.object({
  id: z.string(),
  cardNo: z.string(),
  name: z.string(),
  category: z.string(),
  categoryLabel: z.string(),
  originalValue: z.string(),
  residualRate: z.string(),
  usefulLifeYears: z.number(),
  depreciationMethod: z.string(),
  depreciationMethodLabel: z.string(),
  accumulatedDepreciation: z.string(),
  netBookValue: z.string(),
  startDate: z.string(),
  usingDepartment: z.string(),
  responsiblePerson: z.string(),
  equipmentId: z.string().nullable(),
  equipmentName: z.string().nullable(),
  status: z.string(),
  statusLabel: z.string(),
  remark: z.string(),
  createdBy: z.string(),
  createdByName: z.string(),
  version: z.number(),
  entryCount: z.number(),
  lastPeriod: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AssetView = z.infer<typeof assetViewSchema>;

export const depreciationViewSchema = z.object({
  id: z.string(),
  assetId: z.string(),
  assetName: z.string().nullable(),
  assetCardNo: z.string().nullable(),
  period: z.string(),
  method: z.string(),
  methodLabel: z.string(),
  amount: z.string(),
  accumulatedAfter: z.string(),
  netValueAfter: z.string(),
  note: z.string(),
  createdBy: z.string(),
  createdByName: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type DepreciationView = z.infer<typeof depreciationViewSchema>;

export const contractListResponseSchema = listEnvelope(contractViewSchema);
export const contractResponseSchema = itemEnvelope(contractViewSchema);
export const contractDetailResponseSchema = okEnvelope(
  z.object({ item: contractViewSchema, changes: z.array(contractChangeViewSchema), invoices: z.array(invoiceViewSchema) }),
);
export const contractChangeResponseSchema = itemEnvelope(contractChangeViewSchema);
export const invoiceListResponseSchema = listEnvelope(invoiceViewSchema);
export const invoiceResponseSchema = itemEnvelope(invoiceViewSchema);
export const budgetListResponseSchema = listEnvelope(budgetViewSchema);
export const budgetResponseSchema = itemEnvelope(budgetViewSchema);
export const assetListResponseSchema = listEnvelope(assetViewSchema);
export const assetResponseSchema = itemEnvelope(assetViewSchema);
export const assetDetailResponseSchema = okEnvelope(z.object({ item: assetViewSchema, entries: z.array(depreciationViewSchema) }));
export const depreciationListResponseSchema = listEnvelope(depreciationViewSchema);
export const depreciationResponseSchema = itemEnvelope(depreciationViewSchema);
