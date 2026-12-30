/**
 * lifecycle 表单 VM 构建（纯函数）：创建/编辑表单字段、选项、hidden 字段（expectedVersion/_idempotencyKey）。
 * 各实体字段名与 schema-ssr.ts 一一对应。
 */
import {
  LIFECYCLE_ACTIVE_STATUSES,
  LIFECYCLE_ACTIVE_STATUS_LABELS,
  LIFECYCLE_CALIBRATION_RESULTS,
  LIFECYCLE_CALIBRATION_RESULT_LABELS,
  LIFECYCLE_DISPOSAL_METHODS,
  LIFECYCLE_DISPOSAL_METHOD_LABELS,
  LIFECYCLE_MAINT_FREQUENCIES,
  LIFECYCLE_MAINT_FREQUENCY_LABELS,
  LIFECYCLE_MAINT_TYPES,
  LIFECYCLE_MAINT_TYPE_LABELS,
  LIFECYCLE_MOVEMENT_TYPES,
  LIFECYCLE_MOVEMENT_TYPE_LABELS,
} from './constants.js';
import type {
  CalibrationRecordView,
  LoanView,
  MaintenancePlanView,
  MaintenanceRecordView,
  MandatoryInspectionView,
  MeasuringInstrumentView,
  ScrapRequestView,
  SparePartView,
} from './schema-views.js';
import { fld, selectField, type FormFieldVm, type HiddenFieldVm, type OptionVm } from './pages-helpers.js';
import { toOptions } from './vm-rows.js';

export interface LifecycleFormVm {
  mode: 'create' | 'edit';
  title: string;
  action: string;
  fields: FormFieldVm[];
  hiddenFields: HiddenFieldVm[];
  expectedVersion: number | null;
  idempotencyKey: string;
  submitLabel: string;
  cancelHref: string;
}

export interface EquipmentOptionVm {
  value: string;
  label: string;
}
export interface NamedOptionVm {
  value: string;
  label: string;
}
export interface PlanOptionVm {
  value: string;
  label: string;
}

function hidden(expectedVersion: number | null, idempotencyKey: string): HiddenFieldVm[] {
  const out: HiddenFieldVm[] = [{ name: '_idempotencyKey', value: idempotencyKey }];
  if (expectedVersion !== null) out.push({ name: 'expectedVersion', value: String(expectedVersion) });
  return out;
}

function formBase(mode: 'create' | 'edit', title: string, action: string, cancelHref: string, expectedVersion: number | null, idempotencyKey: string): LifecycleFormVm {
  return {
    mode, title, action, fields: [], hiddenFields: hidden(expectedVersion, idempotencyKey),
    expectedVersion, idempotencyKey,
    submitLabel: mode === 'create' ? '创建' : '保存修改',
    cancelHref,
  };
}

const equipmentOpts = (list: ReadonlyArray<EquipmentOptionVm>): OptionVm[] => list.map((e) => ({ value: e.value, label: e.label }));
const namedOpts = (list: ReadonlyArray<NamedOptionVm>): OptionVm[] => list.map((e) => ({ value: e.value, label: e.label }));

// ---------------- 维保计划 ----------------

export function buildPlanForm(
  mode: 'create' | 'edit',
  rec: MaintenancePlanView | null,
  idempotencyKey: string,
  equipment: ReadonlyArray<EquipmentOptionVm>,
  suppliers: ReadonlyArray<NamedOptionVm>,
): LifecycleFormVm {
  const eq = equipmentOpts(equipment);
  const defaultEq = rec?.equipmentId ?? equipment[0]?.value ?? '';
  const action = rec ? `/lifecycle/maintenance/${rec.id}/edit` : '/lifecycle/maintenance/new';
  const cancelHref = rec ? `/lifecycle/maintenance/${rec.id}` : '/lifecycle/maintenance';
  const f = formBase(mode, rec ? `编辑维保计划 ${rec.id}` : '新建维保计划', action, cancelHref, rec?.version ?? null, idempotencyKey);
  f.fields = [
    fld('name', '计划名称', 'text', rec?.name ?? '', { required: true, maxLength: 120 }),
    selectField('equipmentId', '设备', defaultEq, eq, { required: true }),
    selectField('supplierId', '维保供应商', rec?.supplierId ?? '', namedOpts(suppliers), { hint: '可不指定' }),
    selectField('frequency', '维保频次', rec?.frequency ?? 'quarterly', toOptions(LIFECYCLE_MAINT_FREQUENCY_LABELS, LIFECYCLE_MAINT_FREQUENCIES), { required: true }),
    fld('nextDueDate', '下次到期日', 'date', rec?.nextDueDate ?? '', { hint: '格式 YYYY-MM-DD，可留空' }),
    fld('description', '说明', 'textarea', rec?.description ?? '', { maxLength: 2000 }),
  ];
  return f;
}

export function buildRecordForm(
  idempotencyKey: string,
  equipment: ReadonlyArray<EquipmentOptionVm>,
  plans: ReadonlyArray<PlanOptionVm>,
  preset: { planId?: string; equipmentId?: string } = {},
): LifecycleFormVm {
  const eq = equipmentOpts(equipment);
  const planOpts: OptionVm[] = plans.map((p) => ({ value: p.value, label: p.label }));
  const f = formBase('create', '登记维保记录', '/lifecycle/maintenance/records/new', '/lifecycle/maintenance/records', null, idempotencyKey);
  f.fields = [
    selectField('planId', '关联维保计划', preset.planId ?? '', planOpts, { hint: '可不关联（临时维保）' }),
    selectField('equipmentId', '设备', preset.equipmentId ?? equipment[0]?.value ?? '', eq, { required: true }),
    selectField('maintenanceType', '维保类型', 'preventive', toOptions(LIFECYCLE_MAINT_TYPE_LABELS, LIFECYCLE_MAINT_TYPES), { required: true }),
    fld('performedOn', '实施日期', 'date', '', { required: true, hint: 'YYYY-MM-DD' }),
    fld('performedByName', '实施人', 'text', '', { maxLength: 100 }),
    fld('cost', '费用（元）', 'text', '0', { inputmode: 'decimal', hint: '非负，最多两位小数' }),
    fld('summary', '维保摘要', 'textarea', '', { maxLength: 2000 }),
  ];
  return f;
}

// ---------------- 强检 ----------------

export function buildMandatoryForm(
  mode: 'create' | 'edit',
  rec: MandatoryInspectionView | null,
  idempotencyKey: string,
  equipment: ReadonlyArray<EquipmentOptionVm>,
): LifecycleFormVm {
  const eq = equipmentOpts(equipment);
  const action = rec ? `/lifecycle/mandatory/${rec.id}/edit` : '/lifecycle/mandatory/new';
  const cancelHref = rec ? `/lifecycle/mandatory/${rec.id}` : '/lifecycle/mandatory';
  const f = formBase(mode, rec ? `编辑强检计划 ${rec.id}` : '新建强检计划', action, cancelHref, rec?.version ?? null, idempotencyKey);
  f.fields = [
    selectField('equipmentId', '设备', rec?.equipmentId ?? equipment[0]?.value ?? '', eq, { required: true }),
    fld('inspectionType', '强检类别', 'text', rec?.inspectionType ?? '', { required: true, maxLength: 120, placeholder: '如：压力容器定期检验' }),
    fld('cycleMonths', '检定周期（月）', 'number', String(rec?.cycleMonths ?? 12), { required: true, inputmode: 'numeric' }),
    fld('lastInspectedOn', '上次检定日', 'date', rec?.lastInspectedOn ?? '', { hint: 'YYYY-MM-DD，可留空' }),
    fld('nextDueOn', '下次到期日', 'date', rec?.nextDueOn ?? '', { hint: 'YYYY-MM-DD，可留空' }),
    fld('certificateNo', '证书编号', 'text', rec?.certificateNo ?? '', { maxLength: 120 }),
    fld('agencyName', '检定机构', 'text', rec?.agencyName ?? '', { maxLength: 200 }),
    fld('note', '备注', 'textarea', rec?.note ?? '', { maxLength: 2000 }),
  ];
  return f;
}

export function buildMandatoryRecordForm(rec: MandatoryInspectionView, idempotencyKey: string): LifecycleFormVm {
  const f = formBase('create', '登记检定结果', `/lifecycle/mandatory/${rec.id}/record`, `/lifecycle/mandatory/${rec.id}`, rec.version, idempotencyKey);
  f.fields = [
    fld('inspectedOn', '检定日期', 'date', '', { required: true, hint: 'YYYY-MM-DD' }),
    selectField('result', '检定结论', 'passed', [{ value: 'passed', label: '合格' }, { value: 'failed', label: '不合格' }], { required: true }),
    fld('certificateNo', '证书编号', 'text', rec.certificateNo, { maxLength: 120 }),
    fld('agencyName', '检定机构', 'text', rec.agencyName, { maxLength: 200 }),
    fld('note', '备注', 'textarea', '', { maxLength: 2000 }),
  ];
  return f;
}

// ---------------- 计量器具 ----------------

export function buildInstrumentForm(
  mode: 'create' | 'edit',
  rec: MeasuringInstrumentView | null,
  idempotencyKey: string,
  equipment: ReadonlyArray<EquipmentOptionVm>,
  departments: ReadonlyArray<NamedOptionVm>,
): LifecycleFormVm {
  const eq = equipmentOpts(equipment);
  const action = rec ? `/lifecycle/instruments/${rec.id}/edit` : '/lifecycle/instruments/new';
  const cancelHref = rec ? `/lifecycle/instruments/${rec.id}` : '/lifecycle/instruments';
  const f = formBase(mode, rec ? `编辑计量器具 ${rec.code}` : '新建计量器具', action, cancelHref, rec?.version ?? null, idempotencyKey);
  f.fields = [
    fld('code', '器具编码', 'text', rec?.code ?? '', { required: true, maxLength: 32, hint: '2–32 位字母/数字/下划线/连字符' }),
    fld('name', '器具名称', 'text', rec?.name ?? '', { required: true, maxLength: 120 }),
    selectField('equipmentId', '关联设备', rec?.equipmentId ?? '', eq, { hint: '可不关联' }),
    selectField('departmentId', '使用科室', rec?.departmentId ?? '', namedOpts(departments), { hint: '可不指定' }),
    fld('model', '型号', 'text', rec?.model ?? '', { maxLength: 120 }),
    fld('rangeText', '量程', 'text', rec?.rangeText ?? '', { maxLength: 120 }),
    fld('accuracyClass', '准确度等级', 'text', rec?.accuracyClass ?? '', { maxLength: 120 }),
    fld('calibrationCycleMonths', '校准周期（月）', 'number', String(rec?.calibrationCycleMonths ?? 12), { required: true, inputmode: 'numeric' }),
    fld('lastCalibratedOn', '上次校准日', 'date', rec?.lastCalibratedOn ?? '', { hint: 'YYYY-MM-DD，可留空' }),
    fld('nextDueOn', '下次到期日', 'date', rec?.nextDueOn ?? '', { hint: 'YYYY-MM-DD，可留空' }),
    fld('note', '备注', 'textarea', rec?.note ?? '', { maxLength: 2000 }),
  ];
  return f;
}

export function buildCalibrationForm(instrumentId: string, idempotencyKey: string): LifecycleFormVm {
  const f = formBase('create', '登记校准记录', `/lifecycle/instruments/${instrumentId}/calibrations`, `/lifecycle/instruments/${instrumentId}`, null, idempotencyKey);
  f.fields = [
    fld('calibratedOn', '校准日期', 'date', '', { required: true, hint: 'YYYY-MM-DD' }),
    selectField('result', '校准结论', 'passed', toOptions(LIFECYCLE_CALIBRATION_RESULT_LABELS, LIFECYCLE_CALIBRATION_RESULTS), { required: true }),
    fld('certificateNo', '证书编号', 'text', '', { maxLength: 120 }),
    fld('agencyName', '校准机构', 'text', '', { maxLength: 200 }),
    fld('cost', '费用（元）', 'text', '0', { inputmode: 'decimal' }),
    fld('calibratedByName', '校准人', 'text', '', { maxLength: 100 }),
    fld('note', '备注', 'textarea', '', { maxLength: 2000 }),
  ];
  return f;
}

export function calibrationRows(v: CalibrationRecordView[]): Array<{ id: string; calibratedOn: string; resultLabel: string; certificateNo: string; agencyName: string; cost: string; calibratedByName: string }> {
  return v.map((c) => ({ id: c.id, calibratedOn: c.calibratedOn, resultLabel: c.resultLabel, certificateNo: c.certificateNo || '—', agencyName: c.agencyName || '—', cost: c.cost, calibratedByName: c.calibratedByName || '—' }));
}

// ---------------- 报废申请 ----------------

export function buildScrapForm(
  mode: 'create' | 'edit',
  rec: ScrapRequestView | null,
  idempotencyKey: string,
  equipment: ReadonlyArray<EquipmentOptionVm>,
): LifecycleFormVm {
  const eq = equipmentOpts(equipment);
  const action = rec ? `/lifecycle/scrap/${rec.id}/edit` : '/lifecycle/scrap/new';
  const cancelHref = rec ? `/lifecycle/scrap/${rec.id}` : '/lifecycle/scrap';
  const f = formBase(mode, rec ? `编辑报废申请 ${rec.id}` : '新建报废申请', action, cancelHref, rec?.version ?? null, idempotencyKey);
  f.fields = [
    selectField('equipmentId', '设备', rec?.equipmentId ?? equipment[0]?.value ?? '', eq, { required: true }),
    fld('approvalId', '关联审批单号', 'text', rec?.approvalId ?? '', { maxLength: 70, placeholder: 'APR-…（可不填）', hint: '对应 0006 报废处置审批单' }),
    fld('reason', '报废原因', 'textarea', rec?.reason ?? '', { required: true, maxLength: 2000 }),
    fld('appraisalNote', '技术鉴定', 'textarea', rec?.appraisalNote ?? '', { maxLength: 5000 }),
    fld('salvageValue', '预估残值（元）', 'text', rec?.salvageValue ?? '0', { inputmode: 'decimal' }),
    selectField('suggestedMethod', '建议处置方式', rec?.suggestedMethod ?? 'scrap', toOptions(LIFECYCLE_DISPOSAL_METHOD_LABELS, LIFECYCLE_DISPOSAL_METHODS), { required: true }),
  ];
  return f;
}

export function buildDisposeForm(rec: ScrapRequestView, idempotencyKey: string): LifecycleFormVm {
  const f = formBase('create', '登记处置', `/lifecycle/scrap/${rec.id}/dispose`, `/lifecycle/scrap/${rec.id}`, rec.version, idempotencyKey);
  f.fields = [
    fld('disposedOn', '处置日期', 'date', '', { required: true, hint: 'YYYY-MM-DD' }),
    selectField('disposalMethod', '处置方式', rec.suggestedMethod, toOptions(LIFECYCLE_DISPOSAL_METHOD_LABELS, LIFECYCLE_DISPOSAL_METHODS), { required: true }),
    fld('salvageIncome', '残值收入（元）', 'text', '0', { inputmode: 'decimal' }),
    fld('handledByName', '经办人', 'text', '', { maxLength: 100 }),
    fld('remark', '处置说明', 'textarea', '', { maxLength: 2000 }),
  ];
  return f;
}

// ---------------- 借用 / 调配 ----------------

export function buildLoanForm(
  idempotencyKey: string,
  equipment: ReadonlyArray<EquipmentOptionVm>,
  departments: ReadonlyArray<NamedOptionVm>,
): LifecycleFormVm {
  const eq = equipmentOpts(equipment);
  const f = formBase('create', '新建借用/应急调配单', '/lifecycle/loans/new', '/lifecycle/loans', null, idempotencyKey);
  f.fields = [
    selectField('equipmentId', '设备', equipment[0]?.value ?? '', eq, { required: true }),
    selectField('fromDepartmentId', '调出科室', '', namedOpts(departments), { hint: '可不指定' }),
    selectField('toDepartmentId', '调入/借用科室', '', namedOpts(departments), { hint: '可不指定' }),
    fld('borrowerName', '借用人', 'text', '', { required: true, maxLength: 100 }),
    fld('borrowerPhone', '联系电话', 'tel', '', { maxLength: 40, inputmode: 'tel' }),
    fld('reason', '借用原因', 'textarea', '', { required: true, maxLength: 2000 }),
    fld('loanedOn', '借出日期', 'date', '', { hint: 'YYYY-MM-DD，可留空' }),
    fld('dueOn', '到期日', 'date', '', { required: true, hint: 'YYYY-MM-DD' }),
    fld('approvalId', '关联审批单号', 'text', '', { maxLength: 70, placeholder: 'APR-…（可不填）', hint: '对应 0006 借用延期审批单' }),
  ];
  return f;
}

// ---------------- 备件 ----------------

export function buildSparePartForm(
  mode: 'create' | 'edit',
  rec: SparePartView | null,
  idempotencyKey: string,
): LifecycleFormVm {
  const action = rec ? `/lifecycle/spare-parts/${rec.id}/edit` : '/lifecycle/spare-parts/new';
  const cancelHref = rec ? `/lifecycle/spare-parts/${rec.id}` : '/lifecycle/spare-parts';
  const f = formBase(mode, rec ? `编辑备件 ${rec.code}` : '新建备件', action, cancelHref, rec?.version ?? null, idempotencyKey);
  f.fields = [
    fld('code', '备件编码', 'text', rec?.code ?? '', { required: true, maxLength: 32, hint: '2–32 位字母/数字/下划线/连字符' }),
    fld('name', '备件名称', 'text', rec?.name ?? '', { required: true, maxLength: 120 }),
    fld('specification', '规格型号', 'text', rec?.specification ?? '', { maxLength: 200 }),
    fld('unit', '单位', 'text', rec?.unit ?? '件', { maxLength: 20 }),
    fld('category', '分类', 'text', rec?.category ?? '通用', { maxLength: 60 }),
    fld('safetyStock', '安全库存', 'number', String(rec?.safetyStock ?? 0), { inputmode: 'numeric' }),
    fld('unitPrice', '单价（元）', 'text', rec?.unitPrice ?? '0', { inputmode: 'decimal' }),
    fld('location', '库位', 'text', rec?.location ?? '', { maxLength: 120 }),
    fld('note', '备注', 'textarea', rec?.note ?? '', { maxLength: 2000 }),
  ];
  return f;
}

export function buildMovementForm(part: SparePartView, idempotencyKey: string): LifecycleFormVm {
  const f = formBase('create', `备件出入库 · ${part.name}`, `/lifecycle/spare-parts/${part.id}/movements`, `/lifecycle/spare-parts/${part.id}`, part.stockVersion, idempotencyKey);
  f.fields = [
    selectField('movementType', '类型', 'in', toOptions(LIFECYCLE_MOVEMENT_TYPE_LABELS, LIFECYCLE_MOVEMENT_TYPES), { required: true, hint: '盘点调整时数量填目标库存量' }),
    fld('quantity', '数量', 'number', '1', { required: true, inputmode: 'numeric' }),
    fld('refType', '关联单据类型', 'text', '', { maxLength: 60, placeholder: '如：workorder / loan' }),
    fld('refId', '关联单据号', 'text', '', { maxLength: 120 }),
    fld('remark', '备注', 'textarea', '', { maxLength: 1000 }),
  ];
  return f;
}

export { LIFECYCLE_ACTIVE_STATUSES, LIFECYCLE_ACTIVE_STATUS_LABELS };
export type { MaintenancePlanView, MaintenanceRecordView, MandatoryInspectionView, MeasuringInstrumentView, ScrapRequestView, LoanView, SparePartView };
