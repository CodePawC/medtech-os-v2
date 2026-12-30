/**
 * lifecycle SSR 页面查询 / 表单 schema（application/x-www-form-urlencoded；dropEmptyStrings 预处理）。
 */
import { z } from 'zod';
import {
  LIFECYCLE_ACTIVE_STATUSES,
  LIFECYCLE_DISPOSAL_METHODS,
  LIFECYCLE_INSTRUMENT_STATUSES,
  LIFECYCLE_LOAN_STATUSES,
  LIFECYCLE_MAINT_FREQUENCIES,
  LIFECYCLE_MAINT_RECORD_STATUSES,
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

export function dropEmptyStrings(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (v !== '') out[k] = v;
  return out;
}

const activeStatus = z.enum(LIFECYCLE_ACTIVE_STATUSES);
const freq = z.enum(LIFECYCLE_MAINT_FREQUENCIES);
const mandatoryStatus = z.enum(LIFECYCLE_MANDATORY_STATUSES);
const instrumentStatus = z.enum(LIFECYCLE_INSTRUMENT_STATUSES);
const disposalMethod = z.enum(LIFECYCLE_DISPOSAL_METHODS);
const scrapStatus = z.enum(LIFECYCLE_SCRAP_STATUSES);
const loanStatus = z.enum(LIFECYCLE_LOAN_STATUSES);
const partStatus = z.enum(LIFECYCLE_SPARE_PART_STATUSES);
const movementType = z.enum(LIFECYCLE_MOVEMENT_TYPES);

const listQuery = <T extends z.ZodRawShape>(extra: T) =>
  z.preprocess(
    dropEmptyStrings,
    z.object({ q: z.string().trim().max(100).optional(), page: pageSchema, pageSize: pageSizeSchema, ...extra }).strict(),
  );

export const maintenanceListPageQuerySchema = listQuery({ status: activeStatus.optional(), frequency: freq.optional() });
export type MaintenanceListPageQuery = z.infer<typeof maintenanceListPageQuerySchema>;
export const maintenanceRecordListPageQuerySchema = listQuery({ status: z.enum(LIFECYCLE_MAINT_RECORD_STATUSES).optional() });
export type MaintenanceRecordListPageQuery = z.infer<typeof maintenanceRecordListPageQuerySchema>;
export const mandatoryListPageQuerySchema = listQuery({ status: mandatoryStatus.optional() });
export type MandatoryListPageQuery = z.infer<typeof mandatoryListPageQuerySchema>;
export const instrumentListPageQuerySchema = listQuery({ status: instrumentStatus.optional() });
export type InstrumentListPageQuery = z.infer<typeof instrumentListPageQuerySchema>;
export const scrapListPageQuerySchema = listQuery({ status: scrapStatus.optional() });
export type ScrapListPageQuery = z.infer<typeof scrapListPageQuerySchema>;
export const loanListPageQuerySchema = listQuery({ status: loanStatus.optional() });
export type LoanListPageQuery = z.infer<typeof loanListPageQuerySchema>;
export const sparePartListPageQuerySchema = listQuery({ status: partStatus.optional(), lowStock: z.enum(['1']).optional() });
export type SparePartListPageQuery = z.infer<typeof sparePartListPageQuerySchema>;

export const maintenancePlanFormSchema = z.preprocess(
  dropEmptyStrings,
  z
    .object({
      name: z.string().trim().min(1).max(120),
      equipmentId: equipmentIdSchema,
      supplierId: supplierIdSchema.optional(),
      frequency: freq.default('quarterly'),
      nextDueDate: dateSchema.optional(),
      description: z.string().trim().max(2000).default(''),
      expectedVersion: z.coerce.number().int().min(1).optional(),
      _idempotencyKey: idemSchema,
    })
    .strict(),
);
export type MaintenancePlanForm = z.infer<typeof maintenancePlanFormSchema>;

export const maintenanceRecordFormSchema = z.preprocess(
  dropEmptyStrings,
  z
    .object({
      planId: z.string().trim().regex(/^MP-[A-Za-z0-9_-]{6,64}$/, '维保计划编号格式不正确').optional(),
      equipmentId: equipmentIdSchema,
      maintenanceType: z.enum(['preventive', 'corrective', 'inspection']).default('preventive'),
      performedOn: dateSchema,
      performedByName: z.string().trim().max(100).default(''),
      cost: moneySchema.default('0'),
      summary: z.string().trim().max(2000).default(''),
      _idempotencyKey: idemSchema,
    })
    .strict(),
);
export type MaintenanceRecordForm = z.infer<typeof maintenanceRecordFormSchema>;

export const mandatoryFormSchema = z.preprocess(
  dropEmptyStrings,
  z
    .object({
      equipmentId: equipmentIdSchema,
      inspectionType: z.string().trim().min(1).max(120),
      cycleMonths: z.coerce.number().int().min(1).max(120).default(12),
      lastInspectedOn: dateSchema.optional(),
      nextDueOn: dateSchema.optional(),
      certificateNo: z.string().trim().max(120).default(''),
      agencyName: z.string().trim().max(200).default(''),
      note: z.string().trim().max(2000).default(''),
      expectedVersion: z.coerce.number().int().min(1).optional(),
      _idempotencyKey: idemSchema,
    })
    .strict(),
);
export type MandatoryForm = z.infer<typeof mandatoryFormSchema>;

export const mandatoryRecordFormSchema = z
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
export type MandatoryRecordForm = z.infer<typeof mandatoryRecordFormSchema>;

export const instrumentFormSchema = z.preprocess(
  dropEmptyStrings,
  z
    .object({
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
      expectedVersion: z.coerce.number().int().min(1).optional(),
      _idempotencyKey: idemSchema,
    })
    .strict(),
);
export type InstrumentForm = z.infer<typeof instrumentFormSchema>;

export const calibrationFormSchema = z
  .object({
    calibratedOn: dateSchema,
    result: z.enum(['passed', 'failed', 'adjusted']).default('passed'),
    certificateNo: z.string().trim().max(120).default(''),
    agencyName: z.string().trim().max(200).default(''),
    cost: moneySchema.default('0'),
    calibratedByName: z.string().trim().max(100).default(''),
    note: z.string().trim().max(2000).default(''),
    _idempotencyKey: idemSchema,
  })
  .strict();
export type CalibrationForm = z.infer<typeof calibrationFormSchema>;

export const scrapFormSchema = z.preprocess(
  dropEmptyStrings,
  z
    .object({
      equipmentId: equipmentIdSchema,
      approvalId: approvalIdSchema.optional(),
      reason: z.string().trim().min(1).max(2000),
      appraisalNote: z.string().trim().max(5000).default(''),
      salvageValue: moneySchema.default('0'),
      suggestedMethod: disposalMethod.default('scrap'),
      expectedVersion: z.coerce.number().int().min(1).optional(),
      _idempotencyKey: idemSchema,
    })
    .strict(),
);
export type ScrapForm = z.infer<typeof scrapFormSchema>;

export const scrapSubmitFormSchema = z.preprocess(
  dropEmptyStrings,
  z.object({ expectedVersion: expectedVersionSchema, approvalId: approvalIdSchema.optional(), _idempotencyKey: idemSchema }).strict(),
);
export type ScrapSubmitForm = z.infer<typeof scrapSubmitFormSchema>;
export const scrapDecisionFormSchema = z
  .object({ expectedVersion: expectedVersionSchema, note: z.string().trim().max(2000).default(''), _idempotencyKey: idemSchema })
  .strict();
export type ScrapDecisionForm = z.infer<typeof scrapDecisionFormSchema>;
export const scrapDisposeFormSchema = z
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
export type ScrapDisposeForm = z.infer<typeof scrapDisposeFormSchema>;

export const loanFormSchema = z.preprocess(
  dropEmptyStrings,
  z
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
    .strict(),
);
export type LoanForm = z.infer<typeof loanFormSchema>;

export const loanLoanFormSchema = z.object({ expectedVersion: expectedVersionSchema, loanedOn: dateSchema, note: z.string().trim().max(2000).default(''), _idempotencyKey: idemSchema }).strict();
export type LoanLoanForm = z.infer<typeof loanLoanFormSchema>;
export const loanReturnFormSchema = z.object({ expectedVersion: expectedVersionSchema, returnedOn: dateSchema, note: z.string().trim().max(2000).default(''), _idempotencyKey: idemSchema }).strict();
export type LoanReturnForm = z.infer<typeof loanReturnFormSchema>;
export const loanExtendFormSchema = z.preprocess(
  dropEmptyStrings,
  z
    .object({ expectedVersion: expectedVersionSchema, dueOn: dateSchema, approvalId: approvalIdSchema.optional(), note: z.string().trim().max(2000).default(''), _idempotencyKey: idemSchema })
    .strict(),
);
export type LoanExtendForm = z.infer<typeof loanExtendFormSchema>;
export const loanCancelFormSchema = z
  .object({ expectedVersion: expectedVersionSchema, note: z.string().trim().max(2000).default(''), _idempotencyKey: idemSchema })
  .strict();
export type LoanCancelForm = z.infer<typeof loanCancelFormSchema>;

export const sparePartFormSchema = z.preprocess(
  dropEmptyStrings,
  z
    .object({
      code: codeSchema,
      name: z.string().trim().min(1).max(120),
      specification: z.string().trim().max(200).default(''),
      unit: z.string().trim().max(20).default('件'),
      category: z.string().trim().max(60).default('通用'),
      safetyStock: z.coerce.number().int().min(0).max(999999).default(0),
      unitPrice: moneySchema.default('0'),
      location: z.string().trim().max(120).default(''),
      note: z.string().trim().max(2000).default(''),
      expectedVersion: z.coerce.number().int().min(1).optional(),
      _idempotencyKey: idemSchema,
    })
    .strict(),
);
export type SparePartForm = z.infer<typeof sparePartFormSchema>;

export const movementFormSchema = z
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
export type MovementForm = z.infer<typeof movementFormSchema>;
