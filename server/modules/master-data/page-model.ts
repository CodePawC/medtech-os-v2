/**
 * master-data SSR 视图模型（纯函数，无 SQL）：标签页、表单字段元数据、列表卡片行、分页链接。
 * 模板只做展示循环（for/each），不做状态/权限/格式判断。
 */
import {
  ASSET_LEDGER_TYPE_LABELS,
  ASSET_LEDGER_TYPES,
  MASTER_RESOURCES,
  MASTER_RESOURCE_LABELS,
  type MasterResource,
} from './constants.js';
import type {
  CategoryView,
  DepartmentView,
  DictionaryView,
  StaffView,
  SupplierView,
} from './schema.js';

export interface TabVm {
  readonly key: MasterResource;
  readonly label: string;
  readonly href: string;
  readonly active: boolean;
}

export function buildTabs(active: MasterResource): TabVm[] {
  return MASTER_RESOURCES.map((key) => ({
    key,
    label: MASTER_RESOURCE_LABELS[key],
    href: `/master-data?tab=${key}`,
    active: key === active,
  }));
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

export function buildPagination(input: { tab: MasterResource; q?: string; page: number; pageSize: number; total: number }): PaginationVm {
  const totalPages = Math.max(1, Math.ceil(input.total / input.pageSize));
  const href = (page: number): string => {
    const p = new URLSearchParams();
    p.set('tab', input.tab);
    if (input.q) p.set('q', input.q);
    p.set('page', String(page));
    return `/master-data?${p.toString()}`;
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

export interface SelectOptionVm {
  readonly value: string;
  readonly label: string;
  readonly selected: boolean;
}

export interface FormFieldVm {
  readonly name: string;
  readonly label: string;
  readonly type: 'text' | 'number' | 'email' | 'tel' | 'textarea' | 'select' | 'checkbox';
  readonly value: string;
  readonly checked: boolean;
  readonly required: boolean;
  readonly readOnly: boolean;
  readonly maxLength: number;
  readonly placeholder: string;
  readonly hint: string;
  readonly options: SelectOptionVm[];
}

export interface FormVm {
  readonly mode: 'create' | 'edit';
  readonly title: string;
  readonly action: string;
  readonly fields: FormFieldVm[];
  readonly expectedVersion: number | null;
  readonly idempotencyKey: string;
  readonly submitLabel: string;
  readonly cancelHref: string;
}

export interface RowVm {
  readonly key: string;
  readonly title: string;
  readonly statusLabel: string;
  readonly statusTone: 'ok' | 'muted';
  readonly rows: ReadonlyArray<{ readonly label: string; readonly value: string }>;
  readonly editHref: string;
  readonly deactivate: { readonly action: string; readonly expectedVersion: number; readonly idempotencyKey: string } | null;
}

export interface DeptOption {
  readonly id: string;
  readonly name: string;
}

const EMPTY = '—';

function field(
  name: string,
  label: string,
  type: FormFieldVm['type'],
  value: string,
  opts: Partial<Pick<FormFieldVm, 'required' | 'readOnly' | 'maxLength' | 'placeholder' | 'hint' | 'checked' | 'options'>> = {},
): FormFieldVm {
  return {
    name,
    label,
    type,
    value,
    checked: opts.checked ?? false,
    required: opts.required ?? false,
    readOnly: opts.readOnly ?? false,
    maxLength: opts.maxLength ?? 0,
    placeholder: opts.placeholder ?? '',
    hint: opts.hint ?? '',
    options: opts.options ?? [],
  };
}

function sortField(value: string): FormFieldVm {
  return field('sortOrder', '排序号', 'number', value, { maxLength: 4, placeholder: '0–9999', hint: '数字越小越靠前' });
}

function activeField(isActive: boolean): FormFieldVm {
  return field('isActive', '启用（取消勾选即停用，不物理删除）', 'checkbox', 'true', { checked: isActive });
}

function hiddenFor(tab: MasterResource, mode: 'create' | 'edit', editKey: string | null): { action: string; cancelHref: string } {
  if (mode === 'edit' && editKey !== null) {
    return { action: `/master-data/${tab}/${encodeURIComponent(editKey)}`, cancelHref: `/master-data?tab=${tab}` };
  }
  return { action: `/master-data/${tab}`, cancelHref: `/master-data?tab=${tab}` };
}

export function departmentForm(mode: 'create' | 'edit', rec: DepartmentView | null, idempotencyKey: string): FormVm {
  const v = rec;
  const edit = mode === 'edit' && v !== null;
  const { action, cancelHref } = hiddenFor('departments', edit ? 'edit' : 'create', v?.id ?? null);
  const fields: FormFieldVm[] = [
    field('code', '科室编码', 'text', v?.code ?? '', { required: true, readOnly: edit, maxLength: 32, placeholder: '如 IMG / DEPT01' }),
    field('name', '科室名称', 'text', v?.name ?? '', { required: true, maxLength: 100 }),
    field('contactName', '联系人', 'text', v?.contactName ?? '', { maxLength: 100 }),
    field('contactPhone', '联系电话', 'tel', v?.contactPhone ?? '', { maxLength: 40 }),
    field('description', '说明', 'textarea', v?.description ?? '', { maxLength: 500 }),
    sortField(v ? String(v.sortOrder) : '0'),
  ];
  if (edit) fields.push(activeField(v.isActive));
  return {
    mode: edit ? 'edit' : 'create',
    title: edit ? `编辑科室：${v.name}` : '新增科室',
    action,
    fields,
    expectedVersion: edit ? v.version : null,
    idempotencyKey,
    submitLabel: edit ? '保存修改' : '新增科室',
    cancelHref,
  };
}

export function staffForm(mode: 'create' | 'edit', rec: StaffView | null, depts: readonly DeptOption[], idempotencyKey: string): FormVm {
  const v = rec;
  const edit = mode === 'edit' && v !== null;
  const { action, cancelHref } = hiddenFor('staff', edit ? 'edit' : 'create', v?.id ?? null);
  const selectedDept = v?.departmentId ?? '';
  const deptOptions: SelectOptionVm[] = [
    { value: '', label: '未指定科室', selected: selectedDept === '' },
    ...depts.map((d) => ({ value: d.id, label: d.name, selected: d.id === selectedDept })),
  ];
  const fields: FormFieldVm[] = [
    field('employeeNo', '工号', 'text', v?.employeeNo ?? '', { required: true, readOnly: edit, maxLength: 32 }),
    field('name', '姓名', 'text', v?.name ?? '', { required: true, maxLength: 100 }),
    field('departmentId', '所属科室', 'select', selectedDept, { options: deptOptions }),
    field('title', '职称', 'text', v?.title ?? '', { maxLength: 100 }),
    field('phone', '电话', 'tel', v?.phone ?? '', { maxLength: 40 }),
    field('email', '邮箱', 'email', v?.email ?? '', { maxLength: 120 }),
  ];
  if (edit) fields.push(activeField(v.isActive));
  return {
    mode: edit ? 'edit' : 'create',
    title: edit ? `编辑人员：${v.name}` : '新增人员',
    action,
    fields,
    expectedVersion: edit ? v.version : null,
    idempotencyKey,
    submitLabel: edit ? '保存修改' : '新增人员',
    cancelHref,
  };
}

export function supplierForm(mode: 'create' | 'edit', rec: SupplierView | null, idempotencyKey: string): FormVm {
  const v = rec;
  const edit = mode === 'edit' && v !== null;
  const { action, cancelHref } = hiddenFor('suppliers', edit ? 'edit' : 'create', v?.id ?? null);
  const fields: FormFieldVm[] = [
    field('code', '供应商编码', 'text', v?.code ?? '', { required: true, readOnly: edit, maxLength: 32 }),
    field('name', '供应商名称', 'text', v?.name ?? '', { required: true, maxLength: 200 }),
    field('contactName', '联系人', 'text', v?.contactName ?? '', { maxLength: 100 }),
    field('contactPhone', '联系电话', 'tel', v?.contactPhone ?? '', { maxLength: 40 }),
    field('email', '邮箱', 'email', v?.email ?? '', { maxLength: 120 }),
    field('address', '地址', 'text', v?.address ?? '', { maxLength: 300 }),
  ];
  if (edit) fields.push(activeField(v.isActive));
  return {
    mode: edit ? 'edit' : 'create',
    title: edit ? `编辑供应商：${v.name}` : '新增供应商',
    action,
    fields,
    expectedVersion: edit ? v.version : null,
    idempotencyKey,
    submitLabel: edit ? '保存修改' : '新增供应商',
    cancelHref,
  };
}

export function dictionaryForm(mode: 'create' | 'edit', rec: DictionaryView | null, idempotencyKey: string): FormVm {
  const v = rec;
  const edit = mode === 'edit' && v !== null;
  const editKey = edit ? `${v.category}:${v.code}` : null;
  const { action, cancelHref } = hiddenFor('dictionaries', edit ? 'edit' : 'create', editKey);
  const fields: FormFieldVm[] = [
    field('category', '字典分类', 'text', v?.category ?? '', { required: true, readOnly: edit, maxLength: 49, placeholder: '如 device_category' }),
    field('code', '字典编码', 'text', v?.code ?? '', { required: true, readOnly: edit, maxLength: 64 }),
    field('label', '显示名称', 'text', v?.label ?? '', { required: true, maxLength: 100 }),
    sortField(v ? String(v.sortOrder) : '0'),
  ];
  if (edit) fields.push(activeField(v.isActive));
  return {
    mode: edit ? 'edit' : 'create',
    title: edit ? `编辑字典项：${v.label}` : '新增字典项',
    action,
    fields,
    expectedVersion: edit ? v.version : null,
    idempotencyKey,
    submitLabel: edit ? '保存修改' : '新增字典项',
    cancelHref,
  };
}

export function categoryForm(mode: 'create' | 'edit', rec: CategoryView | null, idempotencyKey: string): FormVm {
  const v = rec;
  const edit = mode === 'edit' && v !== null;
  const { action, cancelHref } = hiddenFor('categories', edit ? 'edit' : 'create', v?.id ?? null);
  const ledgerType = v?.ledgerType ?? 'medical';
  const fields: FormFieldVm[] = [
    field('id', '分类编码', 'text', v?.id ?? '', { required: true, readOnly: edit, maxLength: 49, placeholder: '如 imaging / us_ultrasound', hint: '小写字母开头，2–49 位小写字母/数字/_' }),
    field('name', '分类名称', 'text', v?.name ?? '', { required: true, maxLength: 100 }),
    field('ledgerType', '所属台账', 'select', ledgerType, {
      required: true,
      options: ASSET_LEDGER_TYPES.map((t) => ({ value: t, label: ASSET_LEDGER_TYPE_LABELS[t], selected: t === ledgerType })),
    }),
    field('description', '说明', 'textarea', v?.description ?? '', { maxLength: 500 }),
    sortField(v ? String(v.sortOrder) : '0'),
  ];
  if (edit) fields.push(activeField(v.isActive));
  return {
    mode: edit ? 'edit' : 'create',
    title: edit ? `编辑资产分类：${v.name}` : '新增资产分类',
    action,
    fields,
    expectedVersion: edit ? v.version : null,
    idempotencyKey,
    submitLabel: edit ? '保存修改' : '新增资产分类',
    cancelHref,
  };
}

function kvRow(label: string, value: string): { label: string; value: string } {
  return { label, value: value === '' ? EMPTY : value };
}

function deactivateVm(tab: MasterResource, id: string, version: number, isActive: boolean) {
  if (!isActive) return null;
  return {
    action: `/master-data/${tab}/${encodeURIComponent(id)}/deactivate`,
    expectedVersion: version,
    idempotencyKey: `ssr-deact-${tab}-${id}-v${version}`,
  };
}

export function departmentRow(v: DepartmentView): RowVm {
  return {
    key: v.id,
    title: v.name,
    statusLabel: v.isActive ? '启用' : '已停用',
    statusTone: v.isActive ? 'ok' : 'muted',
    rows: [
      kvRow('科室编码', v.code),
      kvRow('联系人', v.contactName),
      kvRow('联系电话', v.contactPhone),
      kvRow('排序号', String(v.sortOrder)),
      kvRow('版本', `v${v.version}`),
    ],
    editHref: `/master-data?tab=departments&edit=${encodeURIComponent(v.id)}`,
    deactivate: deactivateVm('departments', v.id, v.version, v.isActive),
  };
}

export function staffRow(v: StaffView): RowVm {
  return {
    key: v.id,
    title: `${v.name}（${v.employeeNo}）`,
    statusLabel: v.isActive ? '启用' : '已停用',
    statusTone: v.isActive ? 'ok' : 'muted',
    rows: [
      kvRow('工号', v.employeeNo),
      kvRow('所属科室', v.departmentName ?? ''),
      kvRow('职称', v.title),
      kvRow('电话', v.phone),
      kvRow('邮箱', v.email),
      kvRow('版本', `v${v.version}`),
    ],
    editHref: `/master-data?tab=staff&edit=${encodeURIComponent(v.id)}`,
    deactivate: deactivateVm('staff', v.id, v.version, v.isActive),
  };
}

export function supplierRow(v: SupplierView): RowVm {
  return {
    key: v.id,
    title: v.name,
    statusLabel: v.isActive ? '启用' : '已停用',
    statusTone: v.isActive ? 'ok' : 'muted',
    rows: [
      kvRow('供应商编码', v.code),
      kvRow('联系人', v.contactName),
      kvRow('联系电话', v.contactPhone),
      kvRow('邮箱', v.email),
      kvRow('地址', v.address),
      kvRow('版本', `v${v.version}`),
    ],
    editHref: `/master-data?tab=suppliers&edit=${encodeURIComponent(v.id)}`,
    deactivate: deactivateVm('suppliers', v.id, v.version, v.isActive),
  };
}

export function dictionaryRow(v: DictionaryView): RowVm {
  const key = `${v.category}:${v.code}`;
  return {
    key,
    title: v.label,
    statusLabel: v.isActive ? '启用' : '已停用',
    statusTone: v.isActive ? 'ok' : 'muted',
    rows: [
      kvRow('字典分类', v.category),
      kvRow('字典编码', v.code),
      kvRow('排序号', String(v.sortOrder)),
      kvRow('版本', `v${v.version}`),
    ],
    editHref: `/master-data?tab=dictionaries&edit=${encodeURIComponent(key)}`,
    deactivate: deactivateVm('dictionaries', key, v.version, v.isActive),
  };
}

export function categoryRow(v: CategoryView): RowVm {
  return {
    key: v.id,
    title: v.name,
    statusLabel: v.isActive ? '启用' : '已停用',
    statusTone: v.isActive ? 'ok' : 'muted',
    rows: [
      kvRow('分类编码', v.id),
      kvRow('所属台账', ASSET_LEDGER_TYPE_LABELS[v.ledgerType]),
      kvRow('说明', v.description),
      kvRow('排序号', String(v.sortOrder)),
      kvRow('版本', `v${v.version}`),
    ],
    editHref: `/master-data?tab=categories&edit=${encodeURIComponent(v.id)}`,
    deactivate: deactivateVm('categories', v.id, v.version, v.isActive),
  };
}
