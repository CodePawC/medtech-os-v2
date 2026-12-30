/**
 * lifecycle 视图映射（纯函数，无 DB/IO）：DB 行 → API 视图（金额字符串、日期 YYYY-MM-DD、时间 YYYY-MM-DD HH:mm Asia/Shanghai）
 * + 标签/tone 查表（模板不做状态/金额比较）。
 */
import {
  LIFECYCLE_ACTIVE_STATUS_LABELS,
  LIFECYCLE_CALIBRATION_RESULT_LABELS,
  LIFECYCLE_DISPOSAL_METHOD_LABELS,
  LIFECYCLE_INSTRUMENT_STATUS_LABELS,
  LIFECYCLE_LOAN_ACTION_LABELS,
  LIFECYCLE_LOAN_STATUS_LABELS,
  LIFECYCLE_MAINT_FREQUENCY_LABELS,
  LIFECYCLE_MAINT_RECORD_STATUS_LABELS,
  LIFECYCLE_MAINT_TYPE_LABELS,
  LIFECYCLE_MANDATORY_RESULT_LABELS,
  LIFECYCLE_MANDATORY_STATUS_LABELS,
  LIFECYCLE_MOVEMENT_TYPE_LABELS,
  LIFECYCLE_SCRAP_STATUS_LABELS,
  LIFECYCLE_SPARE_PART_STATUS_LABELS,
  type LifecycleActiveStatus,
  type LifecycleCalibrationResult,
  type LifecycleDisposalMethod,
  type LifecycleInstrumentStatus,
  type LifecycleLoanAction,
  type LifecycleLoanStatus,
  type LifecycleMaintenanceFrequency,
  type LifecycleMaintenanceRecordStatus,
  type LifecycleMaintenanceType,
  type LifecycleMandatoryResult,
  type LifecycleMandatoryStatus,
  type LifecycleMovementType,
  type LifecycleScrapStatus,
  type LifecycleSparePartStatus,
} from './constants.js';
import type * as repo from './repository.js';
import type * as instRepo from './repository-instruments.js';
import type * as ops from './repository-ops.js';
import type * as parts from './repository-parts.js';
import type {
  CalibrationRecordView,
  LoanEventView,
  LoanView,
  MaintenancePlanView,
  MaintenanceRecordView,
  MandatoryInspectionView,
  MeasuringInstrumentView,
  MovementView,
  ScrapDisposalView,
  ScrapRequestView,
  SparePartView,
} from './schema-views.js';

export type Tone = 'ok' | 'warn' | 'danger' | 'muted';

const SHANGHAI_OFFSET_MS = 8 * 3600 * 1000;

/** 固定 Asia/Shanghai 输出 YYYY-MM-DD HH:mm；空/非法返回 ''。 */
export function formatDateTime(value: Date | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const s = new Date(d.getTime() + SHANGHAI_OFFSET_MS).toISOString();
  return `${s.slice(0, 10)} ${s.slice(11, 16)}`;
}

/** pg DATE（Date 或字符串）→ 'YYYY-MM-DD'；空返回 null。 */
export function fmtDate(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value.slice(0, 10);
  const y = value.getFullYear();
  const m = String(value.getMonth() + 1).padStart(2, '0');
  const d = String(value.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** NUMERIC(14,2) 字符串/数字 → 两位小数字符串。 */
export function fmtMoney(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '0.00';
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return '0.00';
  return n.toFixed(2);
}

function todayLocal(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function labelOf<T extends string>(map: Record<T, string>, value: string): string {
  return (map as Record<string, string>)[value] ?? value;
}

// ---- tone（模板只读 tone，不做状态比较）----
export const frequencyTone = (_v: string): Tone => 'muted';
export const activeTone = (v: string): Tone => (v === 'active' ? 'ok' : 'muted');
export function mandatoryStatusTone(v: string): Tone {
  if (v === 'certified') return 'ok';
  if (v === 'overdue') return 'danger';
  if (v === 'suspended') return 'muted';
  return 'warn';
}
export function instrumentStatusTone(v: string): Tone {
  return v === 'active' ? 'ok' : 'muted';
}
export function scrapStatusTone(v: string): Tone {
  if (v === 'approved') return 'ok';
  if (v === 'rejected') return 'danger';
  if (v === 'disposed') return 'muted';
  if (v === 'pending') return 'warn';
  return 'muted';
}
export function loanStatusTone(v: string): Tone {
  if (v === 'returned') return 'ok';
  if (v === 'overdue') return 'danger';
  if (v === 'cancelled') return 'muted';
  if (v === 'pending' || v === 'approved') return 'warn';
  return 'ok';
}
export function recordStatusTone(v: string): Tone {
  return v === 'completed' ? 'ok' : 'muted';
}
export function sparePartTone(v: string, lowStock: boolean): Tone {
  if (lowStock) return 'danger';
  return v === 'active' ? 'ok' : 'muted';
}
export function movementTypeTone(v: string): Tone {
  if (v === 'in') return 'ok';
  if (v === 'out') return 'warn';
  return 'muted';
}

// ---- row → view ----

export function toMaintenancePlanView(r: repo.MaintenancePlanRow, today: string = todayLocal()): MaintenancePlanView {
  const due = fmtDate(r.next_due_date);
  return {
    id: r.id,
    name: r.name,
    equipmentId: r.equipment_id,
    equipmentName: r.equipment_name ?? '',
    equipmentAssetCode: r.equipment_asset_code ?? '',
    supplierId: r.supplier_id,
    supplierName: r.supplier_name ?? '',
    frequency: r.frequency,
    frequencyLabel: labelOf<LifecycleMaintenanceFrequency>(LIFECYCLE_MAINT_FREQUENCY_LABELS, r.frequency),
    nextDueDate: due,
    overdue: r.status === 'active' && due !== null && due < today,
    description: r.description,
    status: r.status,
    statusLabel: labelOf<LifecycleActiveStatus>(LIFECYCLE_ACTIVE_STATUS_LABELS, r.status),
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toMaintenanceRecordView(r: repo.MaintenanceRecordRow): MaintenanceRecordView {
  return {
    id: r.id,
    planId: r.plan_id,
    planName: r.plan_name ?? '',
    equipmentId: r.equipment_id,
    equipmentName: r.equipment_name ?? '',
    equipmentAssetCode: r.equipment_asset_code ?? '',
    maintenanceType: r.maintenance_type,
    maintenanceTypeLabel: labelOf<LifecycleMaintenanceType>(LIFECYCLE_MAINT_TYPE_LABELS, r.maintenance_type),
    performedOn: fmtDate(r.performed_on) ?? '',
    performedByName: r.performed_by_name,
    cost: fmtMoney(r.cost),
    summary: r.summary,
    status: r.status,
    statusLabel: labelOf<LifecycleMaintenanceRecordStatus>(LIFECYCLE_MAINT_RECORD_STATUS_LABELS, r.status),
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toMandatoryView(r: repo.MandatoryRow, today: string = todayLocal()): MandatoryInspectionView {
  const due = fmtDate(r.next_due_on);
  return {
    id: r.id,
    equipmentId: r.equipment_id,
    equipmentName: r.equipment_name ?? '',
    equipmentAssetCode: r.equipment_asset_code ?? '',
    inspectionType: r.inspection_type,
    cycleMonths: r.cycle_months,
    lastInspectedOn: fmtDate(r.last_inspected_on),
    nextDueOn: due,
    certificateNo: r.certificate_no,
    agencyName: r.agency_name,
    result: r.result,
    resultLabel: labelOf<LifecycleMandatoryResult>(LIFECYCLE_MANDATORY_RESULT_LABELS, r.result),
    status: r.status,
    statusLabel: labelOf<LifecycleMandatoryStatus>(LIFECYCLE_MANDATORY_STATUS_LABELS, r.status),
    overdue: due !== null && due < today && r.status !== 'certified' && r.status !== 'suspended',
    note: r.note,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toInstrumentView(r: instRepo.InstrumentRow, today: string = todayLocal()): MeasuringInstrumentView {
  const due = fmtDate(r.next_due_on);
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    equipmentId: r.equipment_id,
    equipmentName: r.equipment_name ?? '',
    equipmentAssetCode: r.equipment_asset_code ?? '',
    departmentId: r.department_id,
    departmentName: r.department_name ?? '',
    model: r.model,
    rangeText: r.range_text,
    accuracyClass: r.accuracy_class,
    calibrationCycleMonths: r.calibration_cycle_months,
    lastCalibratedOn: fmtDate(r.last_calibrated_on),
    nextDueOn: due,
    status: r.status,
    statusLabel: labelOf<LifecycleInstrumentStatus>(LIFECYCLE_INSTRUMENT_STATUS_LABELS, r.status),
    overdue: r.status === 'active' && due !== null && due < today,
    note: r.note,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toCalibrationView(r: instRepo.CalibrationRow): CalibrationRecordView {
  return {
    id: r.id,
    instrumentId: r.instrument_id,
    instrumentName: r.instrument_name ?? '',
    calibratedOn: fmtDate(r.calibrated_on) ?? '',
    result: r.result,
    resultLabel: labelOf<LifecycleCalibrationResult>(LIFECYCLE_CALIBRATION_RESULT_LABELS, r.result),
    certificateNo: r.certificate_no,
    agencyName: r.agency_name,
    cost: fmtMoney(r.cost),
    calibratedBy: r.calibrated_by,
    calibratedByName: r.calibrated_by_name,
    note: r.note,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toScrapDisposalView(r: ops.DisposalRow): ScrapDisposalView {
  return {
    id: r.id,
    scrapRequestId: r.scrap_request_id,
    disposedOn: fmtDate(r.disposed_on) ?? '',
    disposalMethod: r.disposal_method,
    disposalMethodLabel: labelOf<LifecycleDisposalMethod>(LIFECYCLE_DISPOSAL_METHOD_LABELS, r.disposal_method),
    salvageIncome: fmtMoney(r.salvage_income),
    handledBy: r.handled_by,
    handledByName: r.handled_by_name,
    remark: r.remark,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toScrapView(r: ops.ScrapRequestRow): ScrapRequestView {
  const disposal: ScrapDisposalView | null = r.disposal_id
    ? {
        id: r.disposal_id,
        scrapRequestId: r.id,
        disposedOn: fmtDate(r.disposed_on) ?? '',
        disposalMethod: r.disposal_method ?? 'scrap',
        disposalMethodLabel: labelOf<LifecycleDisposalMethod>(LIFECYCLE_DISPOSAL_METHOD_LABELS, r.disposal_method ?? 'scrap'),
        salvageIncome: fmtMoney(r.salvage_income),
        handledBy: r.handled_by ?? '',
        handledByName: r.handled_by_name ?? '',
        remark: r.disposal_remark ?? '',
        version: r.disposal_version ?? 1,
        createdAt: formatDateTime(r.disposal_created_at),
        updatedAt: formatDateTime(r.disposal_updated_at),
      }
    : null;
  return {
    id: r.id,
    equipmentId: r.equipment_id,
    equipmentName: r.equipment_name ?? '',
    equipmentAssetCode: r.equipment_asset_code ?? '',
    approvalId: r.approval_id,
    reason: r.reason,
    appraisalNote: r.appraisal_note,
    salvageValue: fmtMoney(r.salvage_value),
    suggestedMethod: r.suggested_method,
    suggestedMethodLabel: labelOf<LifecycleDisposalMethod>(LIFECYCLE_DISPOSAL_METHOD_LABELS, r.suggested_method),
    status: r.status,
    statusLabel: labelOf<LifecycleScrapStatus>(LIFECYCLE_SCRAP_STATUS_LABELS, r.status),
    decidedAt: r.decided_at ? formatDateTime(r.decided_at) : null,
    decidedBy: r.decided_by,
    decidedByName: r.decided_by_name ?? '',
    decisionNote: r.decision_note,
    createdBy: r.created_by,
    disposal,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toLoanView(r: ops.LoanRow, today: string = todayLocal()): LoanView {
  const due = fmtDate(r.due_on) ?? '';
  const overdue = r.status === 'overdue' || ((r.status === 'loaned' || r.status === 'approved') && due !== '' && due < today);
  return {
    id: r.id,
    equipmentId: r.equipment_id,
    equipmentName: r.equipment_name ?? '',
    equipmentAssetCode: r.equipment_asset_code ?? '',
    fromDepartmentId: r.from_department_id,
    fromDepartmentName: r.from_department_name ?? '',
    toDepartmentId: r.to_department_id,
    toDepartmentName: r.to_department_name ?? '',
    borrowerName: r.borrower_name,
    borrowerPhone: r.borrower_phone,
    reason: r.reason,
    loanedOn: fmtDate(r.loaned_on),
    dueOn: due,
    returnedOn: fmtDate(r.returned_on),
    status: r.status,
    statusLabel: labelOf<LifecycleLoanStatus>(LIFECYCLE_LOAN_STATUS_LABELS, r.status),
    overdue,
    approvalId: r.approval_id,
    extensionCount: r.extension_count,
    createdBy: r.created_by,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toLoanEventView(r: ops.LoanEventRow): LoanEventView {
  return {
    id: String(r.id),
    loanId: r.loan_id,
    loanVersion: r.loan_version,
    action: r.action,
    actionLabel: labelOf<LifecycleLoanAction>(LIFECYCLE_LOAN_ACTION_LABELS, r.action),
    fromStatus: r.from_status,
    fromStatusLabel: r.from_status ? labelOf<LifecycleLoanStatus>(LIFECYCLE_LOAN_STATUS_LABELS, r.from_status) : '—',
    toStatus: r.to_status,
    toStatusLabel: labelOf<LifecycleLoanStatus>(LIFECYCLE_LOAN_STATUS_LABELS, r.to_status),
    operatorId: r.operator_id,
    operatorName: r.operator_name,
    comment: r.comment,
    decidedAt: formatDateTime(r.decided_at),
  };
}

export function toSparePartView(r: parts.SparePartRow): SparePartView {
  const quantity = Number(r.quantity ?? 0);
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    specification: r.specification,
    unit: r.unit,
    category: r.category,
    safetyStock: r.safety_stock,
    unitPrice: fmtMoney(r.unit_price),
    status: r.status,
    statusLabel: labelOf<LifecycleSparePartStatus>(LIFECYCLE_SPARE_PART_STATUS_LABELS, r.status),
    quantity,
    location: r.location ?? '',
    stockVersion: Number(r.stock_version ?? 1),
    lowStock: quantity <= r.safety_stock,
    note: r.note,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toMovementView(r: parts.MovementRow): MovementView {
  return {
    id: String(r.id),
    partId: r.part_id,
    partName: r.part_name ?? '',
    movementType: r.movement_type,
    movementTypeLabel: labelOf<LifecycleMovementType>(LIFECYCLE_MOVEMENT_TYPE_LABELS, r.movement_type),
    quantity: r.quantity,
    stockBefore: r.stock_before,
    stockAfter: r.stock_after,
    refType: r.ref_type,
    refId: r.ref_id,
    remark: r.remark,
    operatorId: r.operator_id,
    operatorName: r.operator_name,
    createdAt: formatDateTime(r.created_at),
  };
}
