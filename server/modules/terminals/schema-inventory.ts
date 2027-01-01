/**
 * terminals 盘点单契约：terminal_inventories（TEI-）+ terminal_inventory_items（BIGSERIAL id，无 version）。
 * draft → in_progress（start 生成明细：department_id 为空=全部未处置设备，否则该科室设备；expected_department_id=设备当前科室；
 * result=pending；已有明细跳过）→ completed（写 completed_by/completed_at）；draft/in_progress → cancelled。
 */
import { z } from 'zod';
import { TERMINAL_INVENTORY_RESULTS, TERMINAL_INVENTORY_STATUSES } from './constants.js';
import {
  actionPlainBodySchema,
  departmentIdSchema,
  idRefSchema,
  inventoryIdSchema,
  itemEnvelope,
  itemIdSchema,
  listEnvelope,
  normalizePageQuery,
} from './schema-base.js';

const inventoryStatusSchema = z.enum(TERMINAL_INVENTORY_STATUSES);
const inventoryResultSchema = z.enum(TERMINAL_INVENTORY_RESULTS);

export const terminalInventoryViewSchema = z.object({
  id: z.string(),
  title: z.string(),
  departmentId: z.string().nullable(),
  departmentName: z.string().nullable(),
  status: z.string(),
  statusLabel: z.string(),
  startedBy: z.string(),
  startedByName: z.string().nullable(),
  completedBy: z.string().nullable(),
  completedByName: z.string().nullable(),
  completedAt: z.string().nullable(),
  remark: z.string(),
  itemTotal: z.number(),
  itemChecked: z.number(),
  itemMatched: z.number(),
  itemMismatch: z.number(),
  itemMissing: z.number(),
  itemSurplus: z.number(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type TerminalInventoryView = z.infer<typeof terminalInventoryViewSchema>;

export const terminalInventoryItemViewSchema = z.object({
  id: z.number(),
  inventoryId: z.string(),
  deviceId: z.string(),
  deviceAssetCode: z.string().nullable(),
  deviceName: z.string().nullable(),
  deviceTypeLabel: z.string().nullable(),
  expectedDepartmentId: z.string().nullable(),
  expectedDepartmentName: z.string().nullable(),
  actualLocation: z.string(),
  result: z.string(),
  resultLabel: z.string(),
  checkedBy: z.string().nullable(),
  checkedByName: z.string().nullable(),
  checkedAt: z.string().nullable(),
  remark: z.string(),
});
export type TerminalInventoryItemView = z.infer<typeof terminalInventoryItemViewSchema>;

export const terminalInventoryDetailViewSchema = terminalInventoryViewSchema.extend({
  items: z.array(terminalInventoryItemViewSchema),
});
export type TerminalInventoryDetailView = z.infer<typeof terminalInventoryDetailViewSchema>;

export const terminalInventoryListResponseSchema = listEnvelope(terminalInventoryViewSchema);
export const terminalInventoryResponseSchema = itemEnvelope(terminalInventoryViewSchema);
export const terminalInventoryDetailResponseSchema = itemEnvelope(terminalInventoryDetailViewSchema);

const inventoryListFields = {
  q: z.string().trim().max(100).optional(),
  status: inventoryStatusSchema.optional(),
  departmentId: idRefSchema('DEP', '科室编号').optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

export const listTerminalInventoriesQuerySchema = z.object(inventoryListFields).strict();
export type ListTerminalInventoriesQuery = z.infer<typeof listTerminalInventoriesQuerySchema>;

export const terminalInventoryIdParamSchema = z.object({ id: inventoryIdSchema }).strict();
export const terminalInventoryItemParamSchema = z.object({ id: inventoryIdSchema, itemId: itemIdSchema }).strict();

export const createTerminalInventoryBodySchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    departmentId: z.union([departmentIdSchema, z.literal(''), z.null()]).optional(),
    remark: z.string().trim().max(1000).default(''),
  })
  .strict();
export type CreateTerminalInventoryBody = z.infer<typeof createTerminalInventoryBodySchema>;

export const updateTerminalInventoryItemBodySchema = z
  .object({
    result: inventoryResultSchema,
    actualLocation: z.string().trim().max(200).default(''),
    remark: z.string().trim().max(1000).default(''),
  })
  .strict();
export type UpdateTerminalInventoryItemBody = z.infer<typeof updateTerminalInventoryItemBodySchema>;

export const terminalInventoryActionBodySchema = actionPlainBodySchema;
export type TerminalInventoryActionBody = z.infer<typeof terminalInventoryActionBodySchema>;

// ---- SSR ----
export const terminalInventoryListPageQuerySchema = z.preprocess(normalizePageQuery, z.object(inventoryListFields).strict());
export type TerminalInventoryListPageQuery = z.infer<typeof terminalInventoryListPageQuerySchema>;

export const terminalInventoryFormSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    departmentId: z.union([idRefSchema('DEP', '科室编号'), z.literal('')]).default(''),
    remark: z.string().trim().max(1000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type TerminalInventoryForm = z.infer<typeof terminalInventoryFormSchema>;

export const terminalInventoryItemFormSchema = z
  .object({
    result: inventoryResultSchema,
    actualLocation: z.string().trim().max(200).default(''),
    remark: z.string().trim().max(1000).default(''),
  })
  .strict();
export type TerminalInventoryItemForm = z.infer<typeof terminalInventoryItemFormSchema>;
