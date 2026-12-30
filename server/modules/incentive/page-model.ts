/**
 * incentive SSR 视图模型公共原语（纯函数，无 SQL）：标签页、分页、表单字段与下拉选项构造。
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

export type IncentiveTabKey = 'home' | 'rules' | 'points' | 'ledger' | 'rewards' | 'redemptions' | 'leaderboard';

export function buildIncentiveTabs(active: IncentiveTabKey): LinkTabVm[] {
  const items: { key: IncentiveTabKey; label: string; href: string }[] = [
    { key: 'home', label: '积分概览', href: '/incentive' },
    { key: 'rules', label: '积分规则', href: '/incentive/rules' },
    { key: 'points', label: '积分账户', href: '/incentive/points' },
    { key: 'ledger', label: '积分流水', href: '/incentive/points/ledger' },
    { key: 'rewards', label: '兑换商城', href: '/incentive/rewards' },
    { key: 'redemptions', label: '兑换申请', href: '/incentive/redemptions' },
    { key: 'leaderboard', label: '积分榜单', href: '/incentive/leaderboard' },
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

/** 带空选项的下拉（关联用户/规则/科室等）。 */
export function withEmptyOption(emptyLabel: string, current: string, options: readonly { value: string; label: string }[]): SelectOptionVm[] {
  return [
    { value: '', label: emptyLabel, selected: current === '' },
    ...options.map((o) => ({ value: o.value, label: o.label, selected: o.value === current })),
  ];
}

export function optionList(options: readonly { value: string; label: string }[], current: string): SelectOptionVm[] {
  return options.map((o) => ({ value: o.value, label: o.label, selected: o.value === current }));
}

export function buildIncentivePagination(input: {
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

export type OptionPair = { readonly value: string; readonly label: string };

export interface IncentiveFormVm {
  readonly mode: 'create' | 'edit';
  readonly title: string;
  readonly action: string;
  readonly fields: FormFieldVm[];
  readonly expectedVersion: number | null;
  readonly idempotencyKey: string;
  readonly submitLabel: string;
  readonly cancelHref: string;
}

export function formVm(input: IncentiveFormVm): IncentiveFormVm {
  return input;
}

export interface StatusActionVm {
  readonly action: string;
  readonly label: string;
  readonly key: string;
  readonly primary: boolean;
}
