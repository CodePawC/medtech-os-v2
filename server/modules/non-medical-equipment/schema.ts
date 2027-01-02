/**
 * non-medical-equipment API 契约（zod .strict()）：设备台账 / 入库批次 / 设备变动单 / 盘点单与盘点明细
 * 的查询、参数与请求体 schema；响应 schema 见 schema-views.ts，SSR 表单 schema 见 schema-forms.ts。
 */
import { z } from 'zod';
import {
  NME_BATCH_STATUSES,
  NME_CHANGE_STATUSES,
  NME_CHANGE_TYPES,
  NME_INVENTORY_RESULTS,
  NME_INVENTORY_STATUSES,
  NME_STATUSES,
} from './constants.js';
import {
  assetCodeSchema,
  categoryIdSchema,
  dateSchema,
  idRefSchema,
  optionalMoney,
  optionalQueryIdRef,
  optionalIdRef,
  optionalDate,
} from './schema-common.js';

// ---- 通用枚举 / 引用 ----
export const statusSchema = z.enum(NME_STATUSES);
export const batchStatusSchema = z.enum(NME_BATCH_STATUSES);
export const changeTypeSchema = z.enum(NME_CHANGE_TYPES);
export const changeStatusSchema = z.enum(NME_CHANGE_STATUSES);
export const inventoryStatusSchema = z.enum(NME_INVENTORY_STATUSES);
export const inventoryResultSchema = z.enum(NME_INVENTORY_RESULTS);

const equipmentRef = idRefSchema('NME', '设备编号');
const departmentQueryRef = optionalQueryIdRef('DEP', '科室编号');
const supplierQueryRef = optionalQueryIdRef('SUP', '供应商编号');
const optionalRef = optionalIdRef;
const optionalQueryRef = optionalQueryIdRef;

// ================= 设备台账 =================

export const listEquipmentQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    categoryId: categoryIdSchema.optional(),
    departmentId: departmentQueryRef,
    status: statusSchema.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
export type ListEquipmentQuery = z.infer<typeof listEquipmentQuerySchema>;

/** CSV 导出查询：与列表相同筛选口径（q/categoryId/departmentId/status），不分页。 */
export const exportEquipmentQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    categoryId: categoryIdSchema.optional(),
    departmentId: departmentQueryRef,
    status: statusSchema.optional(),
  })
  .strict();
export type ExportEquipmentQuery = z.infer<typeof exportEquipmentQuerySchema>;

export const equipmentIdParamSchema = z.object({ id: idRefSchema('NME', '设备编号') }).strict();

const equipmentCommonFields = {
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
  intakeBatchId: optionalRef('NEB'),
  remark: z.string().trim().max(2000).default(''),
};

export const createEquipmentBodySchema = z
  .object({
    assetCode: assetCodeSchema,
    ...equipmentCommonFields,
  })
  .strict();
export type CreateEquipmentBody = z.infer<typeof createEquipmentBodySchema>;

export const updateEquipmentBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    ...equipmentCommonFields,
    comment: z.string().trim().max(2000).default(''),
  })
  .strict();
export type UpdateEquipmentBody = z.infer<typeof updateEquipmentBodySchema>;

export const equipmentStatusBodySchema = z
  .object({
    status: statusSchema,
    expectedVersion: z.coerce.number().int().min(1),
    comment: z.string().trim().max(2000).default(''),
  })
  .strict();
export type EquipmentStatusBody = z.infer<typeof equipmentStatusBodySchema>;

// ================= 入库批次 =================

export const listBatchesQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    status: batchStatusSchema.optional(),
    supplierId: supplierQueryRef,
    departmentId: departmentQueryRef,
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
export type ListBatchesQuery = z.infer<typeof listBatchesQuerySchema>;

export const batchIdParamSchema = z.object({ id: idRefSchema('NEB', '批次编号') }).strict();

export const createBatchBodySchema = z
  .object({
    batchNo: z.string().trim().min(1).max(64),
    supplierId: optionalRef('SUP'),
    departmentId: optionalRef('DEP'),
    intakeDate: dateSchema,
    remark: z.string().trim().max(2000).default(''),
  })
  .strict();
export type CreateBatchBody = z.infer<typeof createBatchBodySchema>;

export const batchActionBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    comment: z.string().trim().max(2000).default(''),
  })
  .strict();
export type BatchActionBody = z.infer<typeof batchActionBodySchema>;

// ================= 设备变动单 =================

export const listChangesQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    equipmentId: optionalQueryRef('NME', '设备编号'),
    changeType: changeTypeSchema.optional(),
    status: changeStatusSchema.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
export type ListChangesQuery = z.infer<typeof listChangesQuerySchema>;

export const changeIdParamSchema = z.object({ id: idRefSchema('NEC', '变动单编号') }).strict();

export const createChangeBodySchema = z
  .object({
    equipmentId: equipmentRef,
    changeType: changeTypeSchema,
    toDepartmentId: optionalRef('DEP'),
    toStaffId: optionalRef('STF'),
    reason: z.string().trim().min(1).max(1000),
  })
  .strict();
export type CreateChangeBody = z.infer<typeof createChangeBodySchema>;

export const changeDecisionBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    decisionComment: z.string().trim().max(1000).default(''),
  })
  .strict();
export type ChangeDecisionBody = z.infer<typeof changeDecisionBodySchema>;

// ================= 盘点单 / 盘点明细 =================

export const listInventoriesQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    status: inventoryStatusSchema.optional(),
    departmentId: departmentQueryRef,
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
export type ListInventoriesQuery = z.infer<typeof listInventoriesQuerySchema>;

export const inventoryIdParamSchema = z.object({ id: idRefSchema('NEI', '盘点单编号') }).strict();

export const inventoryItemParamSchema = z
  .object({ id: idRefSchema('NEI', '盘点单编号'), itemId: z.coerce.number().int().min(1) })
  .strict();

export const createInventoryBodySchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    departmentId: optionalRef('DEP'),
    remark: z.string().trim().max(1000).default(''),
  })
  .strict();
export type CreateInventoryBody = z.infer<typeof createInventoryBodySchema>;

export const inventoryActionBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    comment: z.string().trim().max(1000).default(''),
  })
  .strict();
export type InventoryActionBody = z.infer<typeof inventoryActionBodySchema>;

export const inventoryItemUpdateBodySchema = z
  .object({
    result: inventoryResultSchema,
    actualLocation: z.string().trim().max(200).default(''),
    remark: z.string().trim().max(1000).default(''),
  })
  .strict();
export type InventoryItemUpdateBody = z.infer<typeof inventoryItemUpdateBodySchema>;

