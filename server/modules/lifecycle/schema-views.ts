/** lifecycle API 输出视图 schema（维保/强检/计量/报废/调配/备件）。金额为字符串（NUMERIC(14,2)），日期 YYYY-MM-DD。 */
import { z } from 'zod';
import { itemEnvelope, listEnvelope } from './schema-base.js';

export const maintenancePlanViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  equipmentId: z.string(),
  equipmentName: z.string(),
  equipmentAssetCode: z.string(),
  supplierId: z.string().nullable(),
  supplierName: z.string(),
  frequency: z.string(),
  frequencyLabel: z.string(),
  nextDueDate: z.string().nullable(),
  overdue: z.boolean(),
  description: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type MaintenancePlanView = z.infer<typeof maintenancePlanViewSchema>;

export const maintenanceRecordViewSchema = z.object({
  id: z.string(),
  planId: z.string().nullable(),
  planName: z.string(),
  equipmentId: z.string(),
  equipmentName: z.string(),
  equipmentAssetCode: z.string(),
  maintenanceType: z.string(),
  maintenanceTypeLabel: z.string(),
  performedOn: z.string(),
  performedByName: z.string(),
  cost: z.string(),
  summary: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type MaintenanceRecordView = z.infer<typeof maintenanceRecordViewSchema>;

export const mandatoryInspectionViewSchema = z.object({
  id: z.string(),
  equipmentId: z.string(),
  equipmentName: z.string(),
  equipmentAssetCode: z.string(),
  inspectionType: z.string(),
  cycleMonths: z.number(),
  lastInspectedOn: z.string().nullable(),
  nextDueOn: z.string().nullable(),
  certificateNo: z.string(),
  agencyName: z.string(),
  result: z.string(),
  resultLabel: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  overdue: z.boolean(),
  note: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type MandatoryInspectionView = z.infer<typeof mandatoryInspectionViewSchema>;

export const measuringInstrumentViewSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  equipmentId: z.string().nullable(),
  equipmentName: z.string(),
  equipmentAssetCode: z.string(),
  departmentId: z.string().nullable(),
  departmentName: z.string(),
  model: z.string(),
  rangeText: z.string(),
  accuracyClass: z.string(),
  calibrationCycleMonths: z.number(),
  lastCalibratedOn: z.string().nullable(),
  nextDueOn: z.string().nullable(),
  status: z.string(),
  statusLabel: z.string(),
  overdue: z.boolean(),
  note: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type MeasuringInstrumentView = z.infer<typeof measuringInstrumentViewSchema>;

export const calibrationRecordViewSchema = z.object({
  id: z.string(),
  instrumentId: z.string(),
  instrumentName: z.string(),
  calibratedOn: z.string(),
  result: z.string(),
  resultLabel: z.string(),
  certificateNo: z.string(),
  agencyName: z.string(),
  cost: z.string(),
  calibratedBy: z.string(),
  calibratedByName: z.string(),
  note: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type CalibrationRecordView = z.infer<typeof calibrationRecordViewSchema>;

export const scrapDisposalViewSchema = z.object({
  id: z.string(),
  scrapRequestId: z.string(),
  disposedOn: z.string(),
  disposalMethod: z.string(),
  disposalMethodLabel: z.string(),
  salvageIncome: z.string(),
  handledBy: z.string(),
  handledByName: z.string(),
  remark: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ScrapDisposalView = z.infer<typeof scrapDisposalViewSchema>;

export const scrapRequestViewSchema = z.object({
  id: z.string(),
  equipmentId: z.string(),
  equipmentName: z.string(),
  equipmentAssetCode: z.string(),
  approvalId: z.string().nullable(),
  reason: z.string(),
  appraisalNote: z.string(),
  salvageValue: z.string(),
  suggestedMethod: z.string(),
  suggestedMethodLabel: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  decidedAt: z.string().nullable(),
  decidedBy: z.string().nullable(),
  decidedByName: z.string(),
  decisionNote: z.string(),
  createdBy: z.string(),
  disposal: scrapDisposalViewSchema.nullable(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ScrapRequestView = z.infer<typeof scrapRequestViewSchema>;

export const loanEventViewSchema = z.object({
  id: z.string(),
  loanId: z.string(),
  loanVersion: z.number(),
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
export type LoanEventView = z.infer<typeof loanEventViewSchema>;

export const loanViewSchema = z.object({
  id: z.string(),
  equipmentId: z.string(),
  equipmentName: z.string(),
  equipmentAssetCode: z.string(),
  fromDepartmentId: z.string().nullable(),
  fromDepartmentName: z.string(),
  toDepartmentId: z.string().nullable(),
  toDepartmentName: z.string(),
  borrowerName: z.string(),
  borrowerPhone: z.string(),
  reason: z.string(),
  loanedOn: z.string().nullable(),
  dueOn: z.string(),
  returnedOn: z.string().nullable(),
  status: z.string(),
  statusLabel: z.string(),
  overdue: z.boolean(),
  approvalId: z.string().nullable(),
  extensionCount: z.number(),
  createdBy: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type LoanView = z.infer<typeof loanViewSchema>;

export const sparePartViewSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  specification: z.string(),
  unit: z.string(),
  category: z.string(),
  safetyStock: z.number(),
  unitPrice: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  quantity: z.number(),
  location: z.string(),
  stockVersion: z.number(),
  lowStock: z.boolean(),
  note: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type SparePartView = z.infer<typeof sparePartViewSchema>;

export const movementViewSchema = z.object({
  id: z.string(),
  partId: z.string(),
  partName: z.string(),
  movementType: z.string(),
  movementTypeLabel: z.string(),
  quantity: z.number(),
  stockBefore: z.number(),
  stockAfter: z.number(),
  refType: z.string(),
  refId: z.string(),
  remark: z.string(),
  operatorId: z.string(),
  operatorName: z.string(),
  createdAt: z.string(),
});
export type MovementView = z.infer<typeof movementViewSchema>;

export const maintenancePlanListResponseSchema = listEnvelope(maintenancePlanViewSchema);
export const maintenancePlanResponseSchema = itemEnvelope(maintenancePlanViewSchema);
export const maintenanceRecordListResponseSchema = listEnvelope(maintenanceRecordViewSchema);
export const maintenanceRecordResponseSchema = itemEnvelope(maintenanceRecordViewSchema);
export const mandatoryListResponseSchema = listEnvelope(mandatoryInspectionViewSchema);
export const mandatoryResponseSchema = itemEnvelope(mandatoryInspectionViewSchema);
export const instrumentListResponseSchema = listEnvelope(measuringInstrumentViewSchema);
export const instrumentResponseSchema = itemEnvelope(measuringInstrumentViewSchema);
export const calibrationListResponseSchema = listEnvelope(calibrationRecordViewSchema);
export const calibrationResponseSchema = itemEnvelope(calibrationRecordViewSchema);
export const scrapListResponseSchema = listEnvelope(scrapRequestViewSchema);
export const scrapResponseSchema = itemEnvelope(scrapRequestViewSchema);
export const loanListResponseSchema = listEnvelope(loanViewSchema);
export const loanResponseSchema = itemEnvelope(loanViewSchema);
export const loanEventListResponseSchema = listEnvelope(loanEventViewSchema);
export const sparePartListResponseSchema = listEnvelope(sparePartViewSchema);
export const sparePartResponseSchema = itemEnvelope(sparePartViewSchema);
export const movementListResponseSchema = listEnvelope(movementViewSchema);
export const movementResponseSchema = itemEnvelope(movementViewSchema);
