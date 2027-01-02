/**
 * terminals 设备台账契约（API + SSR 表单）：终端设备（terminal_devices，TRM-）+ 履历（terminal_devices_history）。
 * 分类必须为 ledger_type='terminal' 且启用（service/commands 校验）；asset_code 唯一；IP/MAC 允许空串。
 */
import { z } from 'zod';
import { TERMINAL_DEVICE_TYPES, TERMINAL_STATUSES } from './constants.js';
import {
  assetCodeSchema,
  categoryIdSchema,
  dateSchema,
  deviceIdSchema,
  hostnameSchema,
  idRefSchema,
  ipSchema,
  listEnvelope,
  macSchema,
  itemEnvelope,
  moneySchema,
  normalizePageQuery,
  optionalDate,
  optionalMoney,
  optionalRef,
} from './schema-base.js';

const statusSchema = z.enum(TERMINAL_STATUSES);
const typeSchema = z.enum(TERMINAL_DEVICE_TYPES);

// ---- 视图（API 输出） ----
export const terminalDeviceViewSchema = z.object({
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
  deviceType: z.string(),
  deviceTypeLabel: z.string(),
  hostname: z.string(),
  ipAddress: z.string(),
  macAddress: z.string(),
  osName: z.string(),
  spec: z.string(),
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
export type TerminalDeviceView = z.infer<typeof terminalDeviceViewSchema>;

export const terminalHistoryItemSchema = z.object({
  id: z.number(),
  terminalDeviceId: z.string(),
  deviceVersion: z.number(),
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
export type TerminalHistoryItemView = z.infer<typeof terminalHistoryItemSchema>;

export const terminalDeviceListResponseSchema = listEnvelope(terminalDeviceViewSchema);
export const terminalDeviceResponseSchema = itemEnvelope(terminalDeviceViewSchema);
export const terminalHistoryResponseSchema = listEnvelope(terminalHistoryItemSchema);

// ---- API 查询 / 参数 / 请求体 ----
const listFilterFields = {
  q: z.string().trim().max(100).optional(),
  deviceType: typeSchema.optional(),
  categoryId: categoryIdSchema.optional(),
  departmentId: idRefSchema('DEP', '科室编号').optional(),
  status: statusSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

export const listTerminalsQuerySchema = z.object(listFilterFields).strict();
export type ListTerminalsQuery = z.infer<typeof listTerminalsQuerySchema>;

/** CSV 导出查询：与列表相同筛选口径（q/deviceType/categoryId/departmentId/status），不分页。 */
export const exportTerminalsQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    deviceType: typeSchema.optional(),
    categoryId: categoryIdSchema.optional(),
    departmentId: idRefSchema('DEP', '科室编号').optional(),
    status: statusSchema.optional(),
  })
  .strict();
export type ExportTerminalsQuery = z.infer<typeof exportTerminalsQuerySchema>;

export const terminalDeviceIdParamSchema = z.object({ id: deviceIdSchema }).strict();

const deviceCreateFields = {
  assetCode: assetCodeSchema,
  name: z.string().trim().min(1).max(120),
  categoryId: categoryIdSchema,
  departmentId: optionalRef('DEP', '科室编号'),
  supplierId: optionalRef('SUP', '供应商编号'),
  responsibleStaffId: optionalRef('STF', '员工编号'),
  deviceType: typeSchema.default('other'),
  hostname: hostnameSchema.default(''),
  ipAddress: ipSchema.default(''),
  macAddress: macSchema.default(''),
  osName: z.string().trim().max(120).default(''),
  spec: z.string().trim().max(500).default(''),
  model: z.string().trim().max(120).default(''),
  serialNo: z.string().trim().max(120).default(''),
  manufacturer: z.string().trim().max(200).default(''),
  status: statusSchema.default('in_stock'),
  location: z.string().trim().max(200).default(''),
  purchaseAmount: optionalMoney,
  purchasedAt: optionalDate,
  warrantyUntil: optionalDate,
  intakeBatchId: optionalRef('TEB', '入库批次编号'),
  remark: z.string().trim().max(2000).default(''),
};

export const createTerminalBodySchema = z.object(deviceCreateFields).strict();
export type CreateTerminalBody = z.infer<typeof createTerminalBodySchema>;

export const updateTerminalBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    ...deviceCreateFields,
    // 编辑不允许改 asset_code（与 equipment 一致）；以下字段可覆盖默认值
    comment: z.string().trim().max(2000).default(''),
  })
  .strict()
  .omit({ assetCode: true });
export type UpdateTerminalBody = z.infer<typeof updateTerminalBodySchema>;

/** 状态变更：仅改状态 + 可选说明；同事务写 status_change 履历。 */
export const terminalStatusChangeBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    status: statusSchema,
    comment: z.string().trim().max(2000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type TerminalStatusChangeBody = z.infer<typeof terminalStatusChangeBodySchema>;

// ---- SSR 页面查询 / 表单（application/x-www-form-urlencoded） ----
export const terminalsListPageQuerySchema = z.preprocess(normalizePageQuery, z.object(listFilterFields).strict());
export type TerminalsListPageQuery = z.infer<typeof terminalsListPageQuerySchema>;

export const terminalDeviceFormSchema = z
  .object({
    assetCode: z.union([assetCodeSchema, z.literal('')]).default(''),
    name: z.string().trim().min(1).max(120),
    categoryId: categoryIdSchema,
    departmentId: z.union([idRefSchema('DEP', '科室编号'), z.literal('')]).default(''),
    supplierId: z.union([idRefSchema('SUP', '供应商编号'), z.literal('')]).default(''),
    responsibleStaffId: z.union([idRefSchema('STF', '员工编号'), z.literal('')]).default(''),
    deviceType: typeSchema.default('other'),
    hostname: hostnameSchema.default(''),
    ipAddress: z.union([ipSchema, z.literal('')]).default(''),
    macAddress: z.union([macSchema, z.literal('')]).default(''),
    osName: z.string().trim().max(120).default(''),
    spec: z.string().trim().max(500).default(''),
    model: z.string().trim().max(120).default(''),
    serialNo: z.string().trim().max(120).default(''),
    manufacturer: z.string().trim().max(200).default(''),
    status: statusSchema.default('in_stock'),
    location: z.string().trim().max(200).default(''),
    purchaseAmount: z.union([moneySchema, z.literal('')]).default(''),
    purchasedAt: z.union([dateSchema, z.literal('')]).default(''),
    warrantyUntil: z.union([dateSchema, z.literal('')]).default(''),
    intakeBatchId: z.union([idRefSchema('TEB', '入库批次编号'), z.literal('')]).default(''),
    remark: z.string().trim().max(2000).default(''),
    comment: z.string().trim().max(2000).default(''),
    expectedVersion: z.coerce.number().int().min(1).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type TerminalDeviceForm = z.infer<typeof terminalDeviceFormSchema>;

/** SSR 状态变更动作表单。 */
export const terminalStatusFormSchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    status: statusSchema,
    comment: z.string().trim().max(2000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type TerminalStatusForm = z.infer<typeof terminalStatusFormSchema>;
