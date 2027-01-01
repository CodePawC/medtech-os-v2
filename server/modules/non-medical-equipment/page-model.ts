/**
 * non-medical-equipment SSR 视图模型公共原语与列表行/筛选下拉（纯函数，无 SQL）：
 * 标签页、分页、表单字段与下拉构造、四域状态色调、卡片行 VM 与筛选下拉 VM。
 * 表单 VM 见 page-model-forms.ts，详情 VM 见 page-model-detail.ts；模板只做展示循环。
 */
import {
  NME_BATCH_STATUSES,
  NME_BATCH_STATUS_LABELS,
  NME_CHANGE_STATUSES,
  NME_CHANGE_STATUS_LABELS,
  NME_CHANGE_TYPES,
  NME_CHANGE_TYPE_LABELS,
  NME_INVENTORY_RESULTS,
  NME_INVENTORY_RESULT_LABELS,
  NME_INVENTORY_STATUSES,
  NME_INVENTORY_STATUS_LABELS,
  NME_STATUSES,
  NME_STATUS_LABELS,
} from './constants.js';
import { formatAmount } from './view-model.js';

export interface SelectOptionVm {
  readonly value: string;
  readonly label: string;
  readonly selected: boolean;
}

export interface OptionRow {
  readonly id: string;
  readonly name: string;
}

export type OptionPair = { readonly value: string; readonly label: string };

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

export type NmeTabKey = 'equipment' | 'batches' | 'changes' | 'inventories';

export interface LinkTabVm {
  readonly key: NmeTabKey;
  readonly label: string;
  readonly href: string;
  readonly active: boolean;
}

export function buildNmeTabs(active: NmeTabKey): LinkTabVm[] {
  const items: { key: NmeTabKey; label: string; href: string }[] = [
    { key: 'equipment', label: '设备台账', href: '/non-medical-equipment' },
    { key: 'batches', label: '入库批次', href: '/non-medical-equipment/intake-batches' },
    { key: 'changes', label: '变动单', href: '/non-medical-equipment/changes' },
    { key: 'inventories', label: '盘点', href: '/non-medical-equipment/inventories' },
  ];
  return items.map((t) => ({ ...t, active: t.key === active }));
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

export function fld(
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

export function selectOptions(values: readonly string[], labels: Record<string, string>, current: string): SelectOptionVm[] {
  return values.map((v) => ({ value: v, label: labels[v] ?? v, selected: v === current }));
}

export function withAllOption(allLabel: string, current: string | undefined, values: readonly string[], labels: Record<string, string>): SelectOptionVm[] {
  return [
    { value: '', label: allLabel, selected: !current },
    ...values.map((v) => ({ value: v, label: labels[v] ?? v, selected: v === current })),
  ];
}

export function withEmptyOption(emptyLabel: string, current: string, options: readonly OptionPair[]): SelectOptionVm[] {
  return [
    { value: '', label: emptyLabel, selected: current === '' },
    ...options.map((o) => ({ value: o.value, label: o.label, selected: o.value === current })),
  ];
}

export function withAllRows(allLabel: string, current: string | undefined, rows: readonly OptionRow[]): SelectOptionVm[] {
  return [
    { value: '', label: allLabel, selected: !current },
    ...rows.map((r) => ({ value: r.id, label: r.name, selected: r.id === current })),
  ];
}

export function withEmptyRows(emptyLabel: string, current: string, rows: readonly OptionRow[]): SelectOptionVm[] {
  return [
    { value: '', label: emptyLabel, selected: current === '' },
    ...rows.map((r) => ({ value: r.id, label: r.name, selected: r.id === current })),
  ];
}

export function rowsToPairs(rows: readonly OptionRow[]): OptionPair[] {
  return rows.map((r) => ({ value: r.id, label: r.name }));
}

export function buildNmePagination(input: {
  basePath: string;
  params: Record<string, string | undefined>;
  page: number;
  pageSize: number;
  total: number;
}): PaginationVm {
  const totalPages = Math.max(1, Math.ceil(input.total / input.pageSize));
  const href = (page: number): string => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(input.params)) {
      if (v !== undefined && v !== '') p.set(k, v);
    }
    p.set('page', String(page));
    return `${input.basePath}?${p.toString()}`;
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

// ---- 四域状态色调（仅使用 tokens.css 既有 badge-ok/warn/danger/muted） ----

// ---- 选项集合与筛选下拉 ----

export interface NmeOptionsInput {
  readonly categories: readonly OptionRow[];
  readonly departments: readonly OptionRow[];
  readonly suppliers: readonly OptionRow[];
  readonly staff: readonly OptionRow[];
  readonly equipment: readonly OptionRow[];
  readonly batches: readonly OptionRow[];
}

export interface EquipmentFilterInput {
  readonly q?: string;
  readonly categoryId?: string;
  readonly departmentId?: string;
  readonly status?: string;
}

export interface EquipmentFilterSelectsVm {
  readonly categoryOptions: SelectOptionVm[];
  readonly departmentOptions: SelectOptionVm[];
  readonly statusOptions: SelectOptionVm[];
}

export function buildEquipmentFilterSelects(filter: EquipmentFilterInput, opts: Pick<NmeOptionsInput, 'categories' | 'departments'>): EquipmentFilterSelectsVm {
  return {
    categoryOptions: withAllRows('全部分类', filter.categoryId, opts.categories),
    departmentOptions: withAllRows('全部科室', filter.departmentId, opts.departments),
    statusOptions: withAllOption('全部状态', filter.status, NME_STATUSES, NME_STATUS_LABELS),
  };
}

export interface BatchFilterInput {
  readonly q?: string;
  readonly status?: string;
  readonly supplierId?: string;
  readonly departmentId?: string;
}

export interface BatchFilterSelectsVm {
  readonly statusOptions: SelectOptionVm[];
  readonly supplierOptions: SelectOptionVm[];
  readonly departmentOptions: SelectOptionVm[];
}

export function buildBatchFilterSelects(filter: BatchFilterInput, opts: Pick<NmeOptionsInput, 'suppliers' | 'departments'>): BatchFilterSelectsVm {
  return {
    statusOptions: withAllOption('全部状态', filter.status, NME_BATCH_STATUSES, NME_BATCH_STATUS_LABELS),
    supplierOptions: withAllRows('全部供应商', filter.supplierId, opts.suppliers),
    departmentOptions: withAllRows('全部科室', filter.departmentId, opts.departments),
  };
}

export interface ChangeFilterInput {
  readonly q?: string;
  readonly equipmentId?: string;
  readonly changeType?: string;
  readonly status?: string;
}

export interface ChangeFilterSelectsVm {
  readonly equipmentOptions: SelectOptionVm[];
  readonly typeOptions: SelectOptionVm[];
  readonly statusOptions: SelectOptionVm[];
}

export function buildChangeFilterSelects(filter: ChangeFilterInput, opts: Pick<NmeOptionsInput, 'equipment'>): ChangeFilterSelectsVm {
  return {
    equipmentOptions: withAllRows('全部设备', filter.equipmentId, opts.equipment),
    typeOptions: withAllOption('全部类型', filter.changeType, NME_CHANGE_TYPES, NME_CHANGE_TYPE_LABELS),
    statusOptions: withAllOption('全部状态', filter.status, NME_CHANGE_STATUSES, NME_CHANGE_STATUS_LABELS),
  };
}

export interface InventoryFilterInput {
  readonly q?: string;
  readonly status?: string;
  readonly departmentId?: string;
}

export interface InventoryFilterSelectsVm {
  readonly statusOptions: SelectOptionVm[];
  readonly departmentOptions: SelectOptionVm[];
}

export function buildInventoryFilterSelects(filter: InventoryFilterInput, opts: Pick<NmeOptionsInput, 'departments'>): InventoryFilterSelectsVm {
  return {
    statusOptions: withAllOption('全部状态', filter.status, NME_INVENTORY_STATUSES, NME_INVENTORY_STATUS_LABELS),
    departmentOptions: withAllRows('全部科室', filter.departmentId, opts.departments),
  };
}

export { NME_INVENTORY_RESULTS, NME_INVENTORY_RESULT_LABELS, formatAmount };
