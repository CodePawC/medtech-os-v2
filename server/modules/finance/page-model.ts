/**
 * finance SSR 视图模型公共原语（纯函数，无 SQL）：标签页、分页、表单字段与下拉选项构造。
 * 列表行/表单/详情 VM 见 page-model-lists.ts / page-model-forms.ts / page-model-detail.ts。
 */
export interface SelectOptionVm {
  readonly value: string;
  readonly label: string;
  readonly selected: boolean;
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

export interface LinkTabVm {
  readonly key: string;
  readonly label: string;
  readonly href: string;
  readonly active: boolean;
}

export type FinanceTabKey = 'home' | 'contracts' | 'invoices' | 'budgets' | 'assets' | 'depreciation';

export function buildFinanceTabs(active: FinanceTabKey): LinkTabVm[] {
  const items: { key: FinanceTabKey; label: string; href: string }[] = [
    { key: 'home', label: '财务概览', href: '/finance' },
    { key: 'contracts', label: '合同台账', href: '/finance/contracts' },
    { key: 'invoices', label: '发票管理', href: '/finance/invoices' },
    { key: 'budgets', label: '预算管理', href: '/finance/budgets' },
    { key: 'assets', label: '固定资产', href: '/finance/fixed-assets' },
    { key: 'depreciation', label: '折旧计提', href: '/finance/depreciation' },
  ];
  return items.map((t) => ({ ...t, active: t.key === active }));
}

export interface FormFieldVm {
  readonly name: string;
  readonly label: string;
  readonly type: 'text' | 'textarea' | 'select' | 'number' | 'date';
  readonly value: string;
  readonly required: boolean;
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
  opts: Partial<Pick<FormFieldVm, 'required' | 'maxLength' | 'placeholder' | 'hint' | 'options'>> = {},
): FormFieldVm {
  return {
    name,
    label,
    type,
    value,
    required: opts.required ?? false,
    maxLength: opts.maxLength ?? 0,
    placeholder: opts.placeholder ?? '',
    hint: opts.hint ?? '',
    options: opts.options ?? [],
  };
}

export function selectOptions(values: readonly string[], labels: Record<string, string>, current: string): SelectOptionVm[] {
  return values.map((v) => ({ value: v, label: labels[v] ?? v, selected: v === current }));
}

/** 带「全部…」空选项的筛选下拉。 */
export function withAllOption(allLabel: string, current: string | undefined, values: readonly string[], labels: Record<string, string>): SelectOptionVm[] {
  return [
    { value: '', label: allLabel, selected: !current },
    ...values.map((v) => ({ value: v, label: labels[v] ?? v, selected: v === current })),
  ];
}

/** 带「不关联…」空选项的关联下拉（项目/合同/设备）。 */
export function withEmptyOption(emptyLabel: string, current: string, options: readonly { value: string; label: string }[]): SelectOptionVm[] {
  return [
    { value: '', label: emptyLabel, selected: current === '' },
    ...options.map((o) => ({ value: o.value, label: o.label, selected: o.value === current })),
  ];
}

export function moneyLabel(v: string): string {
  return `¥${v}`;
}

export function buildFinancePagination(input: {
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
