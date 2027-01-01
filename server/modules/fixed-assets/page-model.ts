/**
 * fixed-assets SSR 视图模型公共原语（纯函数，无 SQL）：标签页、分页、表单字段与下拉选项构造。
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

export type FixedAssetsTabKey = 'cards' | 'changes' | 'inventories' | 'imports' | 'reconciliations';

export function buildFixedAssetsTabs(active: FixedAssetsTabKey): LinkTabVm[] {
  const items: { key: FixedAssetsTabKey; label: string; href: string }[] = [
    { key: 'cards', label: '资产卡片', href: '/fixed-assets' },
    { key: 'changes', label: '变更申请', href: '/fixed-assets/changes' },
    { key: 'inventories', label: '资产盘点', href: '/fixed-assets/inventories' },
    { key: 'imports', label: '导入批次', href: '/fixed-assets/import-batches' },
    { key: 'reconciliations', label: '对账管理', href: '/fixed-assets/reconciliations' },
  ];
  return items.map((t) => ({ ...t, active: t.key === active }));
}

/** 卡片详情状态动作按钮（PUT 状态由 /fixed-assets/:id/status 命令处理）。 */
export function buildAssetStatusActions(asset: { id: string; status: string }, canWrite: boolean, keys: Record<string, string>): StatusActionVm[] {
  if (!canWrite || asset.status === 'disposed') return [];
  const list: { status: string; label: string; primary: boolean }[] = [];
  if (asset.status !== 'in_use') list.push({ status: 'in_use', label: '标记在用', primary: true });
  if (asset.status !== 'idle') list.push({ status: 'idle', label: '标记闲置', primary: false });
  if (asset.status !== 'pending_scrap') list.push({ status: 'pending_scrap', label: '标记待报废', primary: false });
  if (asset.status !== 'disposed') list.push({ status: 'disposed', label: '标记已处置', primary: false });
  return list.map((a) => ({ action: a.status, label: a.label, href: `/fixed-assets/${asset.id}/status`, key: keys[a.status] ?? '', primary: a.primary }));
}

/** 状态动作按钮 VM（批准/驳回/撤销、开始/完成/取消、处理/取消、计算/关闭/取消通用）。 */
export interface StatusActionVm {
  readonly action: string;
  readonly label: string;
  readonly href: string;
  readonly key: string;
  readonly primary: boolean;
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

/** 带空选项的关联下拉（资产 / 目标资产 / 不关联设备）。 */
export function withEmptyOption(emptyLabel: string, current: string, options: readonly { value: string; label: string }[]): SelectOptionVm[] {
  return [
    { value: '', label: emptyLabel, selected: current === '' },
    ...options.map((o) => ({ value: o.value, label: o.label, selected: o.value === current })),
  ];
}

export function moneyLabel(v: string): string {
  return `¥${v}`;
}

export function buildFixedAssetsPagination(input: {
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
