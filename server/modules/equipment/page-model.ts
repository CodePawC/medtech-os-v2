/**
 * equipment SSR 视图模型（纯函数，无 SQL）：列表卡片行、筛选选项、分页链接、表单字段元数据、详情/履历 VM。
 * 模板只做展示循环（for/each），不做状态/权限/格式判断。0016 起仅医械台账单一视图（无 kind 切换/只读视图）。
 */
import { EQUIPMENT_STATUSES, EQUIPMENT_STATUS_LABELS } from './constants.js';
import type { EquipmentHistoryItemView, EquipmentView } from './schema.js';

export interface SelectOptionVm {
  readonly value: string;
  readonly label: string;
  readonly selected: boolean;
}

export interface EquipmentRowVm {
  readonly id: string;
  readonly assetCode: string;
  readonly name: string;
  readonly statusLabel: string;
  readonly statusTone: 'ok' | 'warn' | 'muted';
  readonly categoryName: string;
  readonly departmentName: string;
  readonly location: string;
  readonly model: string;
  readonly version: number;
  readonly detailHref: string;
  readonly editHref: string;
}

function statusToneOf(status: string): 'ok' | 'warn' | 'muted' {
  if (status === 'in_stock' || status === 'in_use') return 'ok';
  if (status === 'under_repair' || status === 'borrowed') return 'warn';
  return 'muted';
}

export function toEquipmentRowVm(v: EquipmentView): EquipmentRowVm {
  return {
    id: v.id,
    assetCode: v.assetCode,
    name: v.name,
    statusLabel: v.statusLabel,
    statusTone: statusToneOf(v.status),
    categoryName: v.categoryName,
    departmentName: v.departmentName ?? '—',
    location: v.location ? v.location : '—',
    model: v.model ? v.model : '—',
    version: v.version,
    detailHref: `/equipment/${v.id}`,
    editHref: `/equipment/${v.id}/edit`,
  };
}

export interface PaginationVm {
  readonly page: number;
  readonly pageSize: number;
  readonly totalPages: number;
  readonly total: number;
  readonly hasPrev: boolean;
  readonly hasNext: boolean;
  readonly prevHref: string;
  readonly nextHref: string;
}

export interface EquipmentFilterInput {
  readonly q?: string;
  readonly categoryId?: string;
  readonly departmentId?: string;
  readonly status?: string;
  readonly intakeBatchId?: string;
}

/** 导出 CSV 链接（与列表同筛选，不带 page/pageSize；空筛选返回裸路径）。 */
export function buildExportHref(input: EquipmentFilterInput): string {
  const p = new URLSearchParams();
  if (input.q) p.set('q', input.q);
  if (input.categoryId) p.set('categoryId', input.categoryId);
  if (input.departmentId) p.set('departmentId', input.departmentId);
  if (input.status) p.set('status', input.status);
  if (input.intakeBatchId) p.set('intakeBatchId', input.intakeBatchId);
  const qs = p.toString();
  return qs ? `/api/v2/equipment/export?${qs}` : '/api/v2/equipment/export';
}

export function buildEquipmentPagination(input: EquipmentFilterInput & { page: number; pageSize: number; total: number }): PaginationVm {
  const totalPages = Math.max(1, Math.ceil(input.total / input.pageSize));
  const href = (page: number): string => {
    const p = new URLSearchParams();
    if (input.q) p.set('q', input.q);
    if (input.categoryId) p.set('categoryId', input.categoryId);
    if (input.departmentId) p.set('departmentId', input.departmentId);
    if (input.status) p.set('status', input.status);
    if (input.intakeBatchId) p.set('intakeBatchId', input.intakeBatchId);
    p.set('page', String(page));
    return `/equipment?${p.toString()}`;
  };
  return {
    page: input.page,
    pageSize: input.pageSize,
    totalPages,
    total: input.total,
    hasPrev: input.page > 1,
    hasNext: input.page < totalPages,
    prevHref: href(Math.max(1, input.page - 1)),
    nextHref: href(Math.min(totalPages, input.page + 1)),
  };
}

export interface OptionRow {
  readonly id: string;
  readonly name: string;
}

export interface EquipmentOptionsInput {
  readonly categories: readonly OptionRow[];
  readonly departments: readonly OptionRow[];
  readonly suppliers: readonly OptionRow[];
  readonly staff: readonly OptionRow[];
  readonly batches?: readonly OptionRow[];
}

export interface FilterSelectsVm {
  readonly categoryOptions: SelectOptionVm[];
  readonly departmentOptions: SelectOptionVm[];
  readonly statusOptions: SelectOptionVm[];
  readonly batchOptions: SelectOptionVm[];
}

export function buildFilterSelects(filter: EquipmentFilterInput, opts: EquipmentOptionsInput): FilterSelectsVm {
  return {
    categoryOptions: [
      { value: '', label: '全部分类', selected: !filter.categoryId },
      ...opts.categories.map((c) => ({ value: c.id, label: c.name, selected: c.id === filter.categoryId })),
    ],
    departmentOptions: [
      { value: '', label: '全部科室', selected: !filter.departmentId },
      ...opts.departments.map((d) => ({ value: d.id, label: d.name, selected: d.id === filter.departmentId })),
    ],
    statusOptions: [
      { value: '', label: '全部状态', selected: !filter.status },
      ...EQUIPMENT_STATUSES.map((s) => ({ value: s, label: EQUIPMENT_STATUS_LABELS[s], selected: s === filter.status })),
    ],
    batchOptions: [
      { value: '', label: '全部批次', selected: !filter.intakeBatchId },
      ...(opts.batches ?? []).map((b) => ({ value: b.id, label: b.name, selected: b.id === filter.intakeBatchId })),
    ],
  };
}

export interface FormFieldVm {
  readonly name: string;
  readonly label: string;
  readonly type: 'text' | 'number' | 'date' | 'textarea' | 'select';
  readonly value: string;
  readonly required: boolean;
  readonly readOnly: boolean;
  readonly maxLength: number;
  readonly placeholder: string;
  readonly hint: string;
  readonly options: SelectOptionVm[];
}

export interface EquipmentFormVm {
  readonly mode: 'create' | 'edit';
  readonly title: string;
  readonly action: string;
  readonly fields: FormFieldVm[];
  readonly expectedVersion: number | null;
  readonly idempotencyKey: string;
  readonly submitLabel: string;
  readonly cancelHref: string;
}

function fld(
  name: string,
  label: string,
  type: FormFieldVm['type'],
  value: string,
  opts: Partial<Pick<FormFieldVm, 'required' | 'readOnly' | 'maxLength' | 'placeholder' | 'hint' | 'options'>> = {},
): FormFieldVm {
  return {
    name,
    label,
    type,
    value,
    required: opts.required ?? false,
    readOnly: opts.readOnly ?? false,
    maxLength: opts.maxLength ?? 0,
    placeholder: opts.placeholder ?? '',
    hint: opts.hint ?? '',
    options: opts.options ?? [],
  };
}

function selectOptions(rows: readonly OptionRow[], selected: string, emptyLabel: string): SelectOptionVm[] {
  return [
    { value: '', label: emptyLabel, selected: selected === '' },
    ...rows.map((r) => ({ value: r.id, label: r.name, selected: r.id === selected })),
  ];
}

export function buildEquipmentForm(mode: 'create' | 'edit', rec: EquipmentView | null, opts: EquipmentOptionsInput, idempotencyKey: string): EquipmentFormVm {
  const v = rec;
  const edit = mode === 'edit' && v !== null;
  const categoryId = v?.categoryId ?? '';
  const departmentId = v?.departmentId ?? '';
  const supplierId = v?.supplierId ?? '';
  const staffId = v?.responsibleStaffId ?? '';
  const categories = opts.categories;
  const departments = opts.departments;
  const suppliers = opts.suppliers;
  const staff = opts.staff;
  const status = v?.status ?? 'in_stock';
  const batchId = v?.intakeBatchId ?? '';
  const batchOptions = selectOptions(opts.batches ?? [], batchId, '未关联入库批次');
  const fields: FormFieldVm[] = [
    fld('assetCode', '资产编码', 'text', v?.assetCode ?? '', { required: true, readOnly: edit, maxLength: 64, placeholder: '如 EQ-DR-001', hint: '全院唯一；创建后不可修改' }),
    fld('name', '设备名称', 'text', v?.name ?? '', { required: true, maxLength: 120 }),
    fld('categoryId', '设备分类', 'select', categoryId, { required: true, options: selectOptions(categories, categoryId, '请选择分类') }),
    fld('departmentId', '使用科室', 'select', departmentId, { options: selectOptions(departments, departmentId, '未指定科室') }),
    fld('supplierId', '供应商', 'select', supplierId, { options: selectOptions(suppliers, supplierId, '未指定供应商') }),
    fld('responsibleStaffId', '责任人', 'select', staffId, { options: selectOptions(staff, staffId, '未指定责任人') }),
    fld('status', '设备状态', 'select', status, {
      required: true,
      options: EQUIPMENT_STATUSES.map((s) => ({ value: s, label: EQUIPMENT_STATUS_LABELS[s], selected: s === status })),
    }),
    fld('model', '规格型号', 'text', v?.model ?? '', { maxLength: 120 }),
    fld('serialNo', '序列号', 'text', v?.serialNo ?? '', { maxLength: 120 }),
    fld('manufacturer', '生产厂家', 'text', v?.manufacturer ?? '', { maxLength: 200 }),
    fld('location', '存放位置', 'text', v?.location ?? '', { maxLength: 200 }),
    fld('purchaseAmount', '采购金额（元）', 'text', v?.purchaseAmount ?? '', { maxLength: 15, placeholder: '如 120000.00', hint: '最多两位小数，可留空' }),
    fld('purchasedAt', '采购日期', 'date', v?.purchasedAt ?? '', { hint: '可留空' }),
    fld('warrantyUntil', '保修截止', 'date', v?.warrantyUntil ?? '', { hint: '不早于采购日期，可留空' }),
    fld('intakeBatchId', '入库批次', 'select', batchId, { options: batchOptions, hint: '仅草稿状态的入库批次可关联；可留空' }),
    fld('remark', '备注', 'textarea', v?.remark ?? '', { maxLength: 2000 }),
  ];
  if (edit) {
    fields.push(fld('comment', '变更说明', 'textarea', '', { maxLength: 2000, hint: '可选；状态变更时记录到履历' }));
  }
  return {
    mode: edit ? 'edit' : 'create',
    title: edit ? `编辑设备：${v.name}` : '新增医疗设备',
    action: edit ? `/equipment/${v.id}` : '/equipment',
    fields,
    expectedVersion: edit ? v.version : null,
    idempotencyKey,
    submitLabel: edit ? '保存修改' : '新增设备',
    cancelHref: edit ? `/equipment/${v.id}` : '/equipment',
  };
}

export interface EquipmentDetailVm {
  readonly equipment: EquipmentView;
  readonly statusTone: 'ok' | 'warn' | 'muted';
  readonly canWrite: boolean;
  readonly editHref: string | null;
  readonly history: readonly EquipmentHistoryItemView[];
  readonly backHref: string;
  readonly purchaseAmountLabel: string;
  readonly intakeBatchHref: string | null;
  readonly labelHref: string;
}

export function buildEquipmentDetailVm(equipment: EquipmentView, history: readonly EquipmentHistoryItemView[], canWrite: boolean, amountLabel: string): EquipmentDetailVm {
  return {
    equipment,
    statusTone: statusToneOf(equipment.status),
    canWrite,
    editHref: canWrite ? `/equipment/${equipment.id}/edit` : null,
    history,
    backHref: '/equipment',
    purchaseAmountLabel: amountLabel,
    intakeBatchHref: equipment.intakeBatchId ? `/equipment/intake-batches/${equipment.intakeBatchId}` : null,
    labelHref: `/equipment/${equipment.id}/label`,
  };
}
