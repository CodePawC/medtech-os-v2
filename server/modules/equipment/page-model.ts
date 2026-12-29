/**
 * equipment SSR 视图模型（纯函数，无 SQL）：列表卡片行、筛选选项、分页链接、表单字段元数据、详情/履历 VM。
 * 模板只做展示循环（for/each），不做状态/权限/格式判断。
 */
import { ASSET_KINDS, ASSET_KIND_LABELS, EQUIPMENT_STATUSES, EQUIPMENT_STATUS_LABELS, type AssetKind } from './constants.js';
import type { EquipmentHistoryItemView, EquipmentView } from './schema.js';

export interface SelectOptionVm {
  readonly value: string;
  readonly label: string;
  readonly selected: boolean;
}

export interface KindTabVm {
  readonly key: AssetKind;
  readonly label: string;
  readonly href: string;
  readonly active: boolean;
}

export function buildKindTabs(active: AssetKind): KindTabVm[] {
  return ASSET_KINDS.map((key) => ({
    key,
    label: ASSET_KIND_LABELS[key],
    href: `/equipment?kind=${key}`,
    active: key === active,
  }));
}

export interface EquipmentRowVm {
  readonly id: string;
  readonly assetCode: string;
  readonly name: string;
  readonly kindLabel: string;
  readonly statusLabel: string;
  readonly statusTone: 'ok' | 'warn' | 'muted';
  readonly categoryName: string;
  readonly departmentName: string;
  readonly location: string;
  readonly model: string;
  readonly version: number;
  readonly readOnly: boolean;
  readonly detailHref: string;
  readonly editHref: string | null;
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
    kindLabel: v.assetKindLabel,
    statusLabel: v.statusLabel,
    statusTone: statusToneOf(v.status),
    categoryName: v.categoryName,
    departmentName: v.departmentName ?? '—',
    location: v.location ? v.location : '—',
    model: v.model ? v.model : '—',
    version: v.version,
    readOnly: v.readOnly,
    detailHref: `/equipment/${v.id}`,
    editHref: v.readOnly ? null : `/equipment/${v.id}/edit`,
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
  readonly kind: AssetKind;
  readonly q?: string;
  readonly categoryId?: string;
  readonly departmentId?: string;
  readonly status?: string;
}

export function buildEquipmentPagination(input: EquipmentFilterInput & { page: number; pageSize: number; total: number }): PaginationVm {
  const totalPages = Math.max(1, Math.ceil(input.total / input.pageSize));
  const href = (page: number): string => {
    const p = new URLSearchParams();
    p.set('kind', input.kind);
    if (input.q) p.set('q', input.q);
    if (input.categoryId) p.set('categoryId', input.categoryId);
    if (input.departmentId) p.set('departmentId', input.departmentId);
    if (input.status) p.set('status', input.status);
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
}

export interface FilterSelectsVm {
  readonly categoryOptions: SelectOptionVm[];
  readonly departmentOptions: SelectOptionVm[];
  readonly statusOptions: SelectOptionVm[];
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
  const status = v?.status ?? 'in_stock';
  const fields: FormFieldVm[] = [
    fld('assetCode', '资产编码', 'text', v?.assetCode ?? '', { required: true, readOnly: edit, maxLength: 64, placeholder: '如 EQ-DR-001', hint: '全院唯一；创建后不可修改' }),
    fld('name', '设备名称', 'text', v?.name ?? '', { required: true, maxLength: 120 }),
    fld('categoryId', '设备分类', 'select', categoryId, { required: true, options: selectOptions(opts.categories, categoryId, '请选择分类') }),
    fld('departmentId', '使用科室', 'select', departmentId, { options: selectOptions(opts.departments, departmentId, '未指定科室') }),
    fld('supplierId', '供应商', 'select', supplierId, { options: selectOptions(opts.suppliers, supplierId, '未指定供应商') }),
    fld('responsibleStaffId', '责任人', 'select', staffId, { options: selectOptions(opts.staff, staffId, '未指定责任人') }),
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
  readonly readOnlyNotice: string | null;
  readonly purchaseAmountLabel: string;
}

export function buildEquipmentDetailVm(equipment: EquipmentView, history: readonly EquipmentHistoryItemView[], canWrite: boolean, amountLabel: string): EquipmentDetailVm {
  const editable = canWrite && !equipment.readOnly;
  return {
    equipment,
    statusTone: statusToneOf(equipment.status),
    canWrite,
    editHref: editable ? `/equipment/${equipment.id}/edit` : null,
    history,
    backHref: `/equipment?kind=${equipment.assetKind}`,
    readOnlyNotice: equipment.readOnly ? '非医疗设备/固定资产为只读视图，不支持编辑或状态变更。' : null,
    purchaseAmountLabel: amountLabel,
  };
}
