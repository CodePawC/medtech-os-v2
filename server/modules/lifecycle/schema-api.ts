/**
 * lifecycle API 查询 / 参数 / 请求体 schema（.strict()，拒绝未知字段）。
 * 分页默认 page=1/pageSize=20（上限 100）；金额为非负字符串或数字（最多两位小数）。
 */
import { z } from 'zod';
import {
  LIFECYCLE_ACTIVE_STATUSES,
  LIFECYCLE_CALIBRATION_RESULTS,
  LIFECYCLE_DISPOSAL_METHODS,
  LIFECYCLE_INSTRUMENT_STATUSES,
  LIFECYCLE_LOAN_STATUSES,
  LIFECYCLE_MAINT_FREQUENCIES,
  LIFECYCLE_MAINT_RECORD_STATUSES,
  LIFECYCLE_MAINT_TYPES,
  LIFECYCLE_MANDATORY_RESULTS,
  LIFECYCLE_MANDATORY_STATUSES,
  LIFECYCLE_MOVEMENT_TYPES,
  LIFECYCLE_SCRAP_STATUSES,
  LIFECYCLE_SPARE_PART_STATUSES,
} from './constants.js';
import {
  approvalIdSchema,
  codeSchema,
  dateSchema,
  departmentIdSchema,
  equipmentIdSchema,
  expectedVersionSchema,
  idemSchema,
  moneySchema,
  pageSchema,
  pageSizeSchema,
  supplierIdSchema,
} from './schema-base.js';

const activeStatus = z.enum(LIFECYCLE_ACTIVE_STATUSES);
const freq = z.enum(LIFECYCLE_MAINT_FREQUENCIES);
const maintType = z.enum(LIFECYCLE_MAINT_TYPES);
const mandatoryStatus = z.enum(LIFECYCLE_MANDATORY_STATUSES);
const mandatoryResult = z.enum(LIFECYCLE_MANDATORY_RESULTS);
const instrumentStatus = z.enum(LIFECYCLE_INSTRUMENT_STATUSES);
const calibResult = z.enum(LIFECYCLE_CALIBRATION_RESULTS);
const disposalMethod = z.enum(LIFECYCLE_DISPOSAL_METHODS);
const scrapStatus = z.enum(LIFECYCLE_SCRAP_STATUSES);
const loanStatus = z.enum(LIFECYCLE_LOAN_STATUSES);
const partStatus = z.enum(LIFECYCLE_SPARE_PART_STATUSES);
const movementType = z.enum(LIFECYCLE_MOVEMENT_TYPES);

const qOpt = z.string().trim().max(100).optional();
const idOpt = z.string().trim().max(64).optional();

// ---- 维保计划 / 记录 ----
export const listMaintenancePlansQuerySchema = z
  .object({ q: qOpt, equipmentId: idOpt, status: activeStatus.optional(), frequency: freq.optional(), page: pageSchema, pageSize: pageSizeSchema })
  .strict();
export type ListMaintenancePlansQuery = z.infer<typeof listMaintenancePlansQuerySchema>;

export const maintenancePlanBodySchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    equipmentId: equipmentIdSchema,
    supplierId: supplierIdSchema.optional(),
    frequency: freq.default('quarterly'),
    nextDueDate: dateSchema.optional(),
    description: z.string().trim().max(2000).default(''),
    _idempotencyKey: idemSchema,
  })
  .strict();
export type MaintenancePlanBody = z.infer<typeof maintenancePlanBodySchema>;
export const updateMaintenancePlanBodySchema = maintenancePlanBodySchema.extend({ expectedVersion: expectedVersionSchema }).strict();
export type UpdateMaintenancePlanBody = z.infer<typeof updateMaintenancePlanBodySchema>;

export const activeStatusBodySchema = z.object({ expectedVersion: expectedVersionSchema, status: activeStatus, _idempotencyKey: idemSchema }).strict();
export type ActiveStatusBody = z.infer<typeof activeStatusBodySchema>;

export const listMaintenanceRecordsQuerySchema = z
  .object({ q: qOpt, equipmentId: idOpt, planId: idOpt, status: z.enum(LIFECYCLE_MAINT_RECORD_STATUSES).optional(), page: pageSchema, pageSize: pageSizeSchema })
  .strict();
export type ListMaintenanceRecordsQuery = z.infer<typeof listMaintenanceRecordsQuerySchema>;

export const createMaintenanceRecordBodySchema = z
  .object({
    planId: z.string().trim().regex(/^MP-[A-Za-z0-9_-]{6,64}$/, '维保计划编号格式不正确').optional(),
    equipmentId: equipmentIdSchema,
    maintenanceType: maintType.default('preventive'),
    performedOn: dateSchema,
    performedByName: z.string().trim().max(100).default(''),
    cost: moneySchema.default('0'),
    summary: z.string().trim().max(2000).default(''),
    _idempotencyKey: idemSchema,
  })
  .strict();
export type CreateMaintenanceRecordBody = z.infer<typeof createMaintenanceRecordBodySchema>;

export const actionBodySchema = z
  .object({ expectedVersion: expectedVersionSchema, note: z.string().trim().max(2000).default(''), _idempotencyKey: idemSchema })
  .strict();
export type LifecycleActionBody = z.infer<typeof actionBodySchema>;

// ---- 强检 ----
export const listMandatoryQuerySchema = z
  .object({ q: qOpt, equipmentId: idOpt, status: mandatoryStatus.optional(), page: pageSchema, pageSize: pageSizeSchema })
  .strict();
export type ListMandatoryQuery = z.infer<typeof listMandatoryQuerySchema>;

const mandatoryFields = {
  equipmentId: equipmentIdSchema,
  inspectionType: z.string().trim().min(1).max(120),
  cycleMonths: z.coerce.number().int().min(1).max(120).default(12),
  lastInspectedOn: dateSchema.optional(),
  nextDueOn: dateSchema.optional(),
  certificateNo: z.string().trim().max(120).default(''),
  agencyName: z.string().trim().max(200).default(''),
  result: mandatoryResult.default('pending'),
  note: z.string().trim().max(2000).default(''),
};
export const createMandatoryBodySchema = z
  .object({ ...mandatoryFields, status: mandatoryStatus.default('planned'), _idempotencyKey: idemSchema })
  .strict()
  .refine((v) => !v.nextDueOn || !v.lastInspectedOn || v.nextDueOn >= v.lastInspectedOn, { message: '下次到期日不得早于上次检定日', path: ['nextDueOn'] });
export type CreateMandatoryBody = z.infer<typeof createMandatoryBodySchema>;
export const updateMandatoryBodySchema = z
  .object({ ...mandatoryFields, status: mandatoryStatus, expectedVersion: expectedVersionSchema, _idempotencyKey: idemSchema })
  .strict()
  .refine((v) => !v.nextDueOn || !v.lastInspectedOn || v.nextDueOn >= v.lastInspectedOn, { message: '下次到期日不得早于上次检定日', path: ['nextDueOn'] });
export type UpdateMandatoryBody = z.infer<typeof updateMandatoryBodySchema>;

export const mandatoryRecordBodySchema = z
  .object({
    expectedVersion: expectedVersionSchema,
    inspectedOn: dateSchema,
    result: z.enum(['passed', 'failed']),
    certificateNo: z.string().trim().max(120).default(''),
    agencyName: z.string().trim().max(200).default(''),
    note: z.string().trim().max(2000).default(''),
    _idempotencyKey: idemSchema,
  })
  .strict();
export type MandatoryRecordBody = z.infer<typeof mandatoryRecordBodySchema>;

// ---- 计量器具 / 校准记录 ----
export const listInstrumentsQuerySchema = z
  .object({ q: qOpt, equipmentId: idOpt, departmentId: idOpt, status: instrumentStatus.optional(), page: pageSchema, pageSize: pageSizeSchema })
  .strict();
export type ListInstrumentsQuery = z.infer<typeof listInstrumentsQuerySchema>;

const instrumentFields = {
  code: codeSchema,
  name: z.string().trim().min(1).max(120),
  equipmentId: equipmentIdSchema.optional(),
  departmentId: departmentIdSchema.optional(),
  model: z.string().trim().max(120).default(''),
  rangeText: z.string().trim().max(120).default(''),
  accuracyClass: z.string().trim().max(120).default(''),
  calibrationCycleMonths: z.coerce.number().int().min(1).max(120).default(12),
  lastCalibratedOn: dateSchema.optional(),
  nextDueOn: dateSchema.optional(),
  note: z.string().trim().max(2000).default(''),
};
export const createInstrumentBodySchema = z
  .object({ ...instrumentFields, status: instrumentStatus.default('active'), _idempotencyKey: idemSchema })
  .strict()
  .refine((v) => !v.nextDueOn || !v.lastCalibratedOn || v.nextDueOn >= v.lastCalibratedOn, { message: '下次校准到期日不得早于上次校准日', path: ['nextDueOn'] });
export type CreateInstrumentBody = z.infer<typeof createInstrumentBodySchema>;
export const updateInstrumentBodySchema = z
  .object({ ...instrumentFields, status: instrumentStatus, expectedVersion: expectedVersionSchema, _idempotencyKey: idemSchema })
  .strict()
  .refine((v) => !v.nextDueOn || !v.lastCalibratedOn || v.nextDueOn >= v.lastCalibratedOn, { message: '下次校准到期日不得早于上次校准日', path: ['nextDueOn'] });
export type UpdateInstrumentBody = z.infer<typeof updateInstrumentBodySchema>;

export const instrumentStatusBodySchema = z.object({ expectedVersion: expectedVersionSchema, status: instrumentStatus, _idempotencyKey: idemSchema }).strict();
export type InstrumentStatusBody = z.infer<typeof instrumentStatusBodySchema>;

export const createCalibrationBodySchema = z
  .object({
    calibratedOn: dateSchema,
    result: calibResult.default('passed'),
    certificateNo: z.string().trim().max(120).default(''),
    agencyName: z.string().trim().max(200).default(''),
    cost: moneySchema.default('0'),
    calibratedByName: z.string().trim().max(100).default(''),
    note: z.string().trim().max(2000).default(''),
    _idempotencyKey: idemSchema,
  })
  .strict();
export type CreateCalibrationBody = z.infer<typeof createCalibrationBodySchema>;

// ---- 报废申请 / 处置单 ----
export const listScrapQuerySchema = z.object({ q: qOpt, equipmentId: idOpt, status: scrapStatus.optional(), page: pageSchema, pageSize: pageSizeSchema }).strict();
export type ListScrapQuery = z.infer<typeof listScrapQuerySchema>;

const scrapFields = {
  equipmentId: equipmentIdSchema,
  approvalId: approvalIdSchema.optional(),
  reason: z.string().trim().min(1).max(2000),
  appraisalNote: z.string().trim().max(5000).default(''),
  salvageValue: moneySchema.default('0'),
  suggestedMethod: disposalMethod.default('scrap'),
};
export const createScrapBodySchema = z.object({ ...scrapFields, _idempotencyKey: idemSchema }).strict();
export type CreateScrapBody = z.infer<typeof createScrapBodySchema>;
export const updateScrapBodySchema = z.object({ ...scrapFields, expectedVersion: expectedVersionSchema, _idempotencyKey: idemSchema }).strict();
export type UpdateScrapBody = z.infer<typeof updateScrapBodySchema>;

export const scrapSubmitBodySchema = z.object({ expectedVersion: expectedVersionSchema, approvalId: approvalIdSchema.optional(), _idempotencyKey: idemSchema }).strict();
export type ScrapSubmitBody = z.infer<typeof scrapSubmitBodySchema>;
export const scrapDecisionBodySchema = z
  .object({ expectedVersion: expectedVersionSchema, note: z.string().trim().max(2000).default(''), _idempotencyKey: idemSchema })
  .strict();
export type ScrapDecisionBody = z.infer<typeof scrapDecisionBodySchema>;
export const scrapDisposeBodySchema = z
  .object({
    expectedVersion: expectedVersionSchema,
    disposedOn: dateSchema,
    disposalMethod: disposalMethod.default('scrap'),
    salvageIncome: moneySchema.default('0'),
    handledByName: z.string().trim().max(100).default(''),
    remark: z.string().trim().max(2000).default(''),
    _idempotencyKey: idemSchema,
  })
  .strict();
export type ScrapDisposeBody = z.infer<typeof scrapDisposeBodySchema>;

// ---- 借用/应急调配 ----
export const listLoansQuerySchema = z.object({ q: qOpt, equipmentId: idOpt, status: loanStatus.optional(), page: pageSchema, pageSize: pageSizeSchema }).strict();
export type ListLoansQuery = z.infer<typeof listLoansQuerySchema>;

export const createLoanBodySchema = z
  .object({
    equipmentId: equipmentIdSchema,
    fromDepartmentId: departmentIdSchema.optional(),
    toDepartmentId: departmentIdSchema.optional(),
    borrowerName: z.string().trim().min(1).max(100),
    borrowerPhone: z.string().trim().max(40).default(''),
    reason: z.string().trim().min(1).max(2000),
    loanedOn: dateSchema.optional(),
    dueOn: dateSchema,
    approvalId: approvalIdSchema.optional(),
    _idempotencyKey: idemSchema,
  })
  .strict()
  .refine((v) => !v.loanedOn || v.dueOn >= v.loanedOn, { message: '到期日不得早于借出日', path: ['dueOn'] });
export type CreateLoanBody = z.infer<typeof createLoanBodySchema>;

export const loanLoanBodySchema = z.object({ expectedVersion: expectedVersionSchema, loanedOn: dateSchema, note: z.string().trim().max(2000).default(''), _idempotencyKey: idemSchema }).strict();
export type LoanLoanBody = z.infer<typeof loanLoanBodySchema>;
export const loanReturnBodySchema = z.object({ expectedVersion: expectedVersionSchema, returnedOn: dateSchema, note: z.string().trim().max(2000).default(''), _idempotencyKey: idemSchema }).strict();
export type LoanReturnBody = z.infer<typeof loanReturnBodySchema>;
export const loanExtendBodySchema = z
  .object({ expectedVersion: expectedVersionSchema, dueOn: dateSchema, approvalId: approvalIdSchema.optional(), note: z.string().trim().max(2000).default(''), _idempotencyKey: idemSchema })
  .strict();
export type LoanExtendBody = z.infer<typeof loanExtendBodySchema>;
export const loanCancelBodySchema = z
  .object({ expectedVersion: expectedVersionSchema, note: z.string().trim().max(2000).default(''), _idempotencyKey: idemSchema })
  .strict();

// ---- 备件 ----
export const listSparePartsQuerySchema = z
  .object({ q: qOpt, status: partStatus.optional(), lowStock: z.enum(['true', 'false']).optional(), page: pageSchema, pageSize: pageSizeSchema })
  .strict();
export type ListSparePartsQuery = z.infer<typeof listSparePartsQuerySchema>;

const partFields = {
  code: codeSchema,
  name: z.string().trim().min(1).max(120),
  specification: z.string().trim().max(200).default(''),
  unit: z.string().trim().max(20).default('件'),
  category: z.string().trim().max(60).default('通用'),
  safetyStock: z.coerce.number().int().min(0).max(999999).default(0),
  unitPrice: moneySchema.default('0'),
  location: z.string().trim().max(120).default(''),
  note: z.string().trim().max(2000).default(''),
};
export const createSparePartBodySchema = z.object({ ...partFields, status: partStatus.default('active'), _idempotencyKey: idemSchema }).strict();
export type CreateSparePartBody = z.infer<typeof createSparePartBodySchema>;
export const updateSparePartBodySchema = z.object({ ...partFields, status: partStatus, expectedVersion: expectedVersionSchema, _idempotencyKey: idemSchema }).strict();
export type UpdateSparePartBody = z.infer<typeof updateSparePartBodySchema>;

export const listMovementsQuerySchema = z.object({ page: pageSchema, pageSize: pageSizeSchema }).strict();
export type ListMovementsQuery = z.infer<typeof listMovementsQuerySchema>;

export const createMovementBodySchema = z
  .object({
    expectedVersion: expectedVersionSchema,
    movementType: movementType,
    quantity: z.coerce.number().int().min(1).max(999999),
    refType: z.string().trim().max(60).default(''),
    refId: z.string().trim().max(120).default(''),
    remark: z.string().trim().max(1000).default(''),
    _idempotencyKey: idemSchema,
  })
  .strict();
export type CreateMovementBody = z.infer<typeof createMovementBodySchema>;
