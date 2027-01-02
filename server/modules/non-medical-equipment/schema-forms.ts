/**
 * non-medical-equipment SSR 表单与列表查询 schema（application/x-www-form-urlencoded）：
 * 设备表单 / 设备状态变更 / 批次表单与动作 / 变动单表单与决策 / 盘点单表单、动作与明细登记 / 四个列表页查询。
 * 表单字段一律为字符串（空串表示未填），由 service/page-service 归一为 null 或 API 请求体；全部 .strict()。
 */
import { z } from 'zod';
import {
  assetCodeSchema,
  categoryIdSchema,
  dateSchema,
  dropEmptyStrings,
  idRefSchema,
  moneySchema,
} from './schema-common.js';
import {
  batchStatusSchema,
  changeStatusSchema,
  changeTypeSchema,
  inventoryResultSchema,
  inventoryStatusSchema,
  statusSchema,
} from './schema.js';

const optionalText = (prefix: string, label: string) => z.union([idRefSchema(prefix, label), z.literal('')]).default('');
const optionalMoneyStr = z.union([moneySchema, z.literal('')]).default('');
const optionalDateStr = z.union([dateSchema, z.literal('')]).default('');
const versionField = z.coerce.number().int().min(1);
const idemField = z.preprocess((v) => (v === '' ? undefined : v), z.string().trim().max(128).optional());

// ================= 设备台账表单 / 状态变更 =================

export const equipmentFormSchema = z
  .object({
    assetCode: assetCodeSchema,
    name: z.string().trim().min(1).max(120),
    categoryId: categoryIdSchema,
    departmentId: optionalText('DEP', '科室编号'),
    supplierId: optionalText('SUP', '供应商编号'),
    responsibleStaffId: optionalText('STF', '员工编号'),
    model: z.string().trim().max(120).default(''),
    serialNo: z.string().trim().max(120).default(''),
    manufacturer: z.string().trim().max(200).default(''),
    status: statusSchema.default('in_stock'),
    location: z.string().trim().max(200).default(''),
    purchaseAmount: optionalMoneyStr,
    purchasedAt: optionalDateStr,
    warrantyUntil: optionalDateStr,
    intakeBatchId: optionalText('NEB', '批次编号'),
    remark: z.string().trim().max(2000).default(''),
    comment: z.string().trim().max(2000).default(''),
    expectedVersion: versionField.optional(),
    _idempotencyKey: idemField,
  })
  .strict();
export type EquipmentForm = z.infer<typeof equipmentFormSchema>;

export const equipmentStatusFormSchema = z
  .object({
    status: statusSchema,
    expectedVersion: versionField,
    comment: z.string().trim().max(2000).default(''),
    _idempotencyKey: idemField,
  })
  .strict();
export type EquipmentStatusForm = z.infer<typeof equipmentStatusFormSchema>;

// ================= 入库批次表单 / 动作 =================

export const batchFormSchema = z
  .object({
    batchNo: z.string().trim().min(1).max(64),
    supplierId: optionalText('SUP', '供应商编号'),
    departmentId: optionalText('DEP', '科室编号'),
    intakeDate: dateSchema,
    remark: z.string().trim().max(2000).default(''),
    _idempotencyKey: idemField,
  })
  .strict();
export type BatchForm = z.infer<typeof batchFormSchema>;

export const batchActionFormSchema = z
  .object({
    expectedVersion: versionField,
    comment: z.string().trim().max(2000).default(''),
    _idempotencyKey: idemField,
  })
  .strict();
export type BatchActionForm = z.infer<typeof batchActionFormSchema>;

export const batchIntakeFormSchema = z
  .object({
    rowsText: z.string().max(60000).default(''),
    expectedVersion: versionField,
    _idempotencyKey: idemField,
  })
  .strict();
export type BatchIntakeForm = z.infer<typeof batchIntakeFormSchema>;

// ================= 设备变动单表单 / 决策 =================

export const changeFormSchema = z
  .object({
    equipmentId: idRefSchema('NME', '设备编号'),
    changeType: changeTypeSchema,
    toDepartmentId: optionalText('DEP', '科室编号'),
    toStaffId: optionalText('STF', '员工编号'),
    reason: z.string().trim().min(1).max(1000),
    _idempotencyKey: idemField,
  })
  .strict();
export type ChangeForm = z.infer<typeof changeFormSchema>;

export const changeDecisionFormSchema = z
  .object({
    expectedVersion: versionField,
    decisionComment: z.string().trim().max(1000).default(''),
    _idempotencyKey: idemField,
  })
  .strict();
export type ChangeDecisionForm = z.infer<typeof changeDecisionFormSchema>;

// ================= 盘点单表单 / 动作 / 明细登记 =================

export const inventoryFormSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    departmentId: optionalText('DEP', '科室编号'),
    remark: z.string().trim().max(1000).default(''),
    _idempotencyKey: idemField,
  })
  .strict();
export type InventoryForm = z.infer<typeof inventoryFormSchema>;

export const inventoryActionFormSchema = z
  .object({
    expectedVersion: versionField,
    comment: z.string().trim().max(1000).default(''),
    _idempotencyKey: idemField,
  })
  .strict();
export type InventoryActionForm = z.infer<typeof inventoryActionFormSchema>;

export const inventoryItemFormSchema = z
  .object({
    result: inventoryResultSchema,
    actualLocation: z.string().trim().max(200).default(''),
    remark: z.string().trim().max(1000).default(''),
    _idempotencyKey: idemField,
  })
  .strict();
export type InventoryItemForm = z.infer<typeof inventoryItemFormSchema>;

// ================= 列表页查询（空串按未提供处理） =================

const equipmentListPageQuerySchema = z.preprocess(
  dropEmptyStrings,
  z
    .object({
      q: z.string().trim().max(100).optional(),
      categoryId: categoryIdSchema.optional(),
      departmentId: idRefSchema('DEP', '科室编号').optional(),
      status: statusSchema.optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
    })
    .strict(),
);
export type EquipmentListPageQuery = z.infer<typeof equipmentListPageQuerySchema>;
export { equipmentListPageQuerySchema };

export const batchListPageQuerySchema = z.preprocess(
  dropEmptyStrings,
  z
    .object({
      q: z.string().trim().max(100).optional(),
      status: batchStatusSchema.optional(),
      supplierId: idRefSchema('SUP', '供应商编号').optional(),
      departmentId: idRefSchema('DEP', '科室编号').optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
    })
    .strict(),
);
export type BatchListPageQuery = z.infer<typeof batchListPageQuerySchema>;

export const changeListPageQuerySchema = z.preprocess(
  dropEmptyStrings,
  z
    .object({
      q: z.string().trim().max(100).optional(),
      equipmentId: idRefSchema('NME', '设备编号').optional(),
      changeType: changeTypeSchema.optional(),
      status: changeStatusSchema.optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
    })
    .strict(),
);
export type ChangeListPageQuery = z.infer<typeof changeListPageQuerySchema>;

export const inventoryListPageQuerySchema = z.preprocess(
  dropEmptyStrings,
  z
    .object({
      q: z.string().trim().max(100).optional(),
      status: inventoryStatusSchema.optional(),
      departmentId: idRefSchema('DEP', '科室编号').optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
    })
    .strict(),
);
export type InventoryListPageQuery = z.infer<typeof inventoryListPageQuerySchema>;
