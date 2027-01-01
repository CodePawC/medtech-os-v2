/**
 * terminals 验收入库批次契约：terminal_intake_batches（TEB-；batch_no 唯一）。
 * 仅 draft 可挂设备（设备 intakeBatchId 指向批次，service 校验 status=draft）；
 * complete 重算 item_count/total_amount 并置 completed；cancel 若已挂设备 422 LEDGER_INVALID_STATE。
 */
import { z } from 'zod';
import { TERMINAL_BATCH_STATUSES } from './constants.js';
import {
  batchIdSchema,
  dateSchema,
  expectedVersionSchema,
  idRefSchema,
  itemEnvelope,
  listEnvelope,
  normalizePageQuery,
} from './schema-base.js';

const batchStatusSchema = z.enum(TERMINAL_BATCH_STATUSES);
const batchNoSchema = z.string().trim().min(1).max(64);

export const terminalBatchViewSchema = z.object({
  id: z.string(),
  batchNo: z.string(),
  supplierId: z.string().nullable(),
  supplierName: z.string().nullable(),
  departmentId: z.string().nullable(),
  departmentName: z.string().nullable(),
  intakeDate: z.string(),
  itemCount: z.number(),
  totalAmount: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  remark: z.string(),
  createdBy: z.string(),
  createdByName: z.string().nullable(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type TerminalBatchView = z.infer<typeof terminalBatchViewSchema>;

export const terminalBatchListResponseSchema = listEnvelope(terminalBatchViewSchema);
export const terminalBatchResponseSchema = itemEnvelope(terminalBatchViewSchema);

const batchListFields = {
  q: z.string().trim().max(100).optional(),
  status: batchStatusSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

export const listTerminalBatchesQuerySchema = z.object(batchListFields).strict();
export type ListTerminalBatchesQuery = z.infer<typeof listTerminalBatchesQuerySchema>;

export const terminalBatchIdParamSchema = z.object({ id: batchIdSchema }).strict();

export const createTerminalBatchBodySchema = z
  .object({
    batchNo: batchNoSchema,
    supplierId: z.union([idRefSchema('SUP', '供应商编号'), z.literal(''), z.null()]).optional(),
    departmentId: z.union([idRefSchema('DEP', '科室编号'), z.literal(''), z.null()]).optional(),
    intakeDate: dateSchema,
    remark: z.string().trim().max(2000).default(''),
  })
  .strict();
export type CreateTerminalBatchBody = z.infer<typeof createTerminalBatchBodySchema>;

export const terminalBatchActionBodySchema = z
  .object({ expectedVersion: expectedVersionSchema, _idempotencyKey: z.string().trim().max(128).optional() })
  .strict();
export type TerminalBatchActionBody = z.infer<typeof terminalBatchActionBodySchema>;

// ---- SSR ----
export const terminalBatchListPageQuerySchema = z.preprocess(normalizePageQuery, z.object(batchListFields).strict());
export type TerminalBatchListPageQuery = z.infer<typeof terminalBatchListPageQuerySchema>;

export const terminalBatchFormSchema = z
  .object({
    batchNo: z.string().trim().min(1).max(64),
    supplierId: z.union([idRefSchema('SUP', '供应商编号'), z.literal('')]).default(''),
    departmentId: z.union([idRefSchema('DEP', '科室编号'), z.literal('')]).default(''),
    intakeDate: dateSchema,
    remark: z.string().trim().max(2000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type TerminalBatchForm = z.infer<typeof terminalBatchFormSchema>;
