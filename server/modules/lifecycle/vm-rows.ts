/**
 * lifecycle 表单/列表/详情 VM 构建（纯函数，无 DB/IO）：模板只读取预计算字段/标签/tone/权限布尔值。
 * 维度：维保计划/记录、强检、计量器具/校准、报废申请/处置、借用/调配、备件/流水。
 */
import {
  LIFECYCLE_ACTIVE_STATUSES,
  LIFECYCLE_ACTIVE_STATUS_LABELS,
  LIFECYCLE_INSTRUMENT_STATUSES,
  LIFECYCLE_INSTRUMENT_STATUS_LABELS,
  LIFECYCLE_LOAN_STATUSES,
  LIFECYCLE_LOAN_STATUS_LABELS,
  LIFECYCLE_MAINT_FREQUENCIES,
  LIFECYCLE_MAINT_FREQUENCY_LABELS,
  LIFECYCLE_MANDATORY_STATUSES,
  LIFECYCLE_MANDATORY_STATUS_LABELS,
  LIFECYCLE_SCRAP_STATUSES,
  LIFECYCLE_SCRAP_STATUS_LABELS,
  LIFECYCLE_SPARE_PART_STATUSES,
  LIFECYCLE_SPARE_PART_STATUS_LABELS,
} from './constants.js';
import type {
  LoanView,
  MaintenancePlanView,
  MaintenanceRecordView,
  MandatoryInspectionView,
  MeasuringInstrumentView,
  MovementView,
  ScrapRequestView,
  SparePartView,
} from './schema-views.js';
import {
  activeTone,
  fmtMoney,
  instrumentStatusTone,
  loanStatusTone,
  mandatoryStatusTone,
  movementTypeTone,
  recordStatusTone,
  scrapStatusTone,
  sparePartTone,
  type Tone,
} from './view-model.js';
import {
  buildPagination,
  type FormFieldVm,
  type HiddenFieldVm,
  type OptionVm,
  type PaginationVm,
  type SelectOptionVm,
} from './pages-helpers.js';

export function toOptions(map: Record<string, string>, values: readonly string[]): OptionVm[] {
  return values.map((v) => ({ value: v, label: map[v] ?? v }));
}
export function mapOptions(map: Record<string, string>, values: readonly string[]): OptionVm[] {
  return toOptions(map, values);
}
export function statusOptions(map: Record<string, string>, values: readonly string[], allLabel = '全部'): SelectOptionVm[] {
  return [{ value: '', label: allLabel, selected: true }, ...values.map((v) => ({ value: v, label: map[v] ?? v, selected: false }))];
}
export function plainOptions(opts: ReadonlyArray<OptionVm>, current: string, emptyLabel?: string): SelectOptionVm[] {
  const base: OptionVm[] = emptyLabel !== undefined ? [{ value: '', label: emptyLabel }, ...opts] : [...opts];
  return base.map((o) => ({ value: o.value, label: o.label, selected: o.value === current }));
}
export function equipmentLabel(code: string, name: string): string {
  return code ? `${code} · ${name}` : name;
}

export type { OptionVm, SelectOptionVm, FormFieldVm, HiddenFieldVm };

// ---- 通用列表行 / 详情 VM ----

export interface PlanRowVm {
  id: string;
  name: string;
  equipmentLabel: string;
  frequencyLabel: string;
  nextDueDate: string;
  overdueLabel: string;
  statusLabel: string;
  statusTone: Tone;
  detailHref: string;
  editHref: string | null;
}

export function toPlanRowVm(v: MaintenancePlanView, canWrite: boolean): PlanRowVm {
  return {
    id: v.id, name: v.name, equipmentLabel: equipmentLabel(v.equipmentAssetCode, v.equipmentName),
    frequencyLabel: v.frequencyLabel, nextDueDate: v.nextDueDate ?? '未设置',
    overdueLabel: v.overdue ? '已超期' : '',
    statusLabel: v.statusLabel, statusTone: activeTone(v.status),
    detailHref: `/lifecycle/maintenance/${v.id}`,
    editHref: canWrite ? `/lifecycle/maintenance/${v.id}/edit` : null,
  };
}

export interface RecordRowVm {
  id: string;
  planName: string;
  equipmentLabel: string;
  maintenanceTypeLabel: string;
  performedOn: string;
  performedByName: string;
  cost: string;
  statusLabel: string;
  statusTone: Tone;
}

export function toRecordRowVm(v: MaintenanceRecordView): RecordRowVm {
  return {
    id: v.id, planName: v.planName || '临时维保', equipmentLabel: equipmentLabel(v.equipmentAssetCode, v.equipmentName),
    maintenanceTypeLabel: v.maintenanceTypeLabel, performedOn: v.performedOn, performedByName: v.performedByName || '—',
    cost: v.cost, statusLabel: v.statusLabel, statusTone: recordStatusTone(v.status),
  };
}

export interface MandatoryRowVm {
  id: string;
  equipmentLabel: string;
  inspectionType: string;
  nextDueOn: string;
  overdueLabel: string;
  resultLabel: string;
  statusLabel: string;
  statusTone: Tone;
  detailHref: string;
}

export function toMandatoryRowVm(v: MandatoryInspectionView): MandatoryRowVm {
  return {
    id: v.id, equipmentLabel: equipmentLabel(v.equipmentAssetCode, v.equipmentName), inspectionType: v.inspectionType,
    nextDueOn: v.nextDueOn ?? '未设置', overdueLabel: v.overdue ? '已超期' : '',
    resultLabel: v.resultLabel, statusLabel: v.statusLabel, statusTone: mandatoryStatusTone(v.status),
    detailHref: `/lifecycle/mandatory/${v.id}`,
  };
}

export interface InstrumentRowVm {
  id: string;
  code: string;
  name: string;
  departmentName: string;
  nextDueOn: string;
  overdueLabel: string;
  statusLabel: string;
  statusTone: Tone;
  detailHref: string;
}

export function toInstrumentRowVm(v: MeasuringInstrumentView): InstrumentRowVm {
  return {
    id: v.id, code: v.code, name: v.name, departmentName: v.departmentName || '—',
    nextDueOn: v.nextDueOn ?? '未设置', overdueLabel: v.overdue ? '已超期' : '',
    statusLabel: v.statusLabel, statusTone: instrumentStatusTone(v.status),
    detailHref: `/lifecycle/instruments/${v.id}`,
  };
}

export interface ScrapRowVm {
  id: string;
  equipmentLabel: string;
  reason: string;
  salvageValue: string;
  approvalId: string;
  statusLabel: string;
  statusTone: Tone;
  detailHref: string;
}

export function toScrapRowVm(v: ScrapRequestView): ScrapRowVm {
  return {
    id: v.id, equipmentLabel: equipmentLabel(v.equipmentAssetCode, v.equipmentName), reason: v.reason,
    salvageValue: v.salvageValue, approvalId: v.approvalId ?? '—',
    statusLabel: v.statusLabel, statusTone: scrapStatusTone(v.status),
    detailHref: `/lifecycle/scrap/${v.id}`,
  };
}

export interface LoanRowVm {
  id: string;
  equipmentLabel: string;
  borrowerName: string;
  toDepartmentName: string;
  dueOn: string;
  overdueLabel: string;
  statusLabel: string;
  statusTone: Tone;
  detailHref: string;
}

export function toLoanRowVm(v: LoanView): LoanRowVm {
  return {
    id: v.id, equipmentLabel: equipmentLabel(v.equipmentAssetCode, v.equipmentName), borrowerName: v.borrowerName,
    toDepartmentName: v.toDepartmentName || '—', dueOn: v.dueOn, overdueLabel: v.overdue ? '已逾期' : '',
    statusLabel: v.statusLabel, statusTone: loanStatusTone(v.status),
    detailHref: `/lifecycle/loans/${v.id}`,
  };
}

export interface SparePartRowVm {
  id: string;
  code: string;
  name: string;
  specification: string;
  quantity: number;
  unit: string;
  safetyStock: number;
  lowStockLabel: string;
  location: string;
  statusLabel: string;
  statusTone: Tone;
  detailHref: string;
}

export function toSparePartRowVm(v: SparePartView): SparePartRowVm {
  return {
    id: v.id, code: v.code, name: v.name, specification: v.specification || '—', quantity: v.quantity, unit: v.unit,
    safetyStock: v.safetyStock, lowStockLabel: v.lowStock ? '低于安全库存' : '',
    location: v.location || '—', statusLabel: v.statusLabel, statusTone: sparePartTone(v.status, v.lowStock),
    detailHref: `/lifecycle/spare-parts/${v.id}`,
  };
}

export interface MovementRowVm {
  id: string;
  partName: string;
  movementTypeLabel: string;
  movementTone: Tone;
  quantity: number;
  stockBefore: number;
  stockAfter: number;
  operatorName: string;
  createdAt: string;
}

export function toMovementRowVm(v: MovementView): MovementRowVm {
  return {
    id: v.id, partName: v.partName, movementTypeLabel: v.movementTypeLabel, movementTone: movementTypeTone(v.movementType),
    quantity: v.quantity, stockBefore: v.stockBefore, stockAfter: v.stockAfter, operatorName: v.operatorName, createdAt: v.createdAt,
  };
}

// ---- 筛选下拉（全部带「全部」选项） ----

export interface FilterSelects {
  status: SelectOptionVm[];
  secondary: SelectOptionVm[];
}

export function buildPlanFilterSelects(f: { status?: string; frequency?: string }): FilterSelects {
  return {
    status: statusOptions(LIFECYCLE_ACTIVE_STATUS_LABELS, LIFECYCLE_ACTIVE_STATUSES).map((o) => ({ ...o, selected: o.value === (f.status ?? '') })),
    secondary: statusOptions(LIFECYCLE_MAINT_FREQUENCY_LABELS, LIFECYCLE_MAINT_FREQUENCIES).map((o) => ({ ...o, selected: o.value === (f.frequency ?? '') })),
  };
}
export function buildMandatoryFilterSelects(f: { status?: string }): FilterSelects {
  return {
    status: statusOptions(LIFECYCLE_MANDATORY_STATUS_LABELS, LIFECYCLE_MANDATORY_STATUSES).map((o) => ({ ...o, selected: o.value === (f.status ?? '') })),
    secondary: [],
  };
}
export function buildInstrumentFilterSelects(f: { status?: string }): FilterSelects {
  return {
    status: statusOptions(LIFECYCLE_INSTRUMENT_STATUS_LABELS, LIFECYCLE_INSTRUMENT_STATUSES).map((o) => ({ ...o, selected: o.value === (f.status ?? '') })),
    secondary: [],
  };
}
export function buildScrapFilterSelects(f: { status?: string }): FilterSelects {
  return {
    status: statusOptions(LIFECYCLE_SCRAP_STATUS_LABELS, LIFECYCLE_SCRAP_STATUSES).map((o) => ({ ...o, selected: o.value === (f.status ?? '') })),
    secondary: [],
  };
}
export function buildLoanFilterSelects(f: { status?: string }): FilterSelects {
  return {
    status: statusOptions(LIFECYCLE_LOAN_STATUS_LABELS, LIFECYCLE_LOAN_STATUSES).map((o) => ({ ...o, selected: o.value === (f.status ?? '') })),
    secondary: [],
  };
}
export function buildSparePartFilterSelects(f: { status?: string; lowStock?: string }): FilterSelects {
  return {
    status: statusOptions(LIFECYCLE_SPARE_PART_STATUS_LABELS, LIFECYCLE_SPARE_PART_STATUSES).map((o) => ({ ...o, selected: o.value === (f.status ?? '') })),
    secondary: [
      { value: '', label: '全部库存', selected: (f.lowStock ?? '') === '' },
      { value: '1', label: '仅低库存', selected: f.lowStock === '1' },
    ],
  };
}

export function buildListPagination(basePath: string, params: Record<string, string | undefined>, page: number, pageSize: number, total: number): PaginationVm {
  return buildPagination(basePath, params, page, pageSize, total);
}

export { fmtMoney };
