/**
 * terminals SSR 视图模型公共层（纯函数，无 SQL）：VM 类型定义、tone、选项/字段工具、错误回显、分页、子域导航。
 * 设备子域构建见 page-model.ts；批次/变动/盘点子域见 vm-*.ts。
 */
import type { OptionRow } from './repository-kit.js';

export type Tone = 'ok' | 'warn' | 'danger' | 'muted';

export interface SelectOptionVm {
  value: string;
  label: string;
  selected: boolean;
}

export interface FormFieldVm {
  name: string;
  label: string;
  type: 'text' | 'textarea' | 'select' | 'date' | 'number' | 'search' | 'tel';
  value: string;
  required: boolean;
  readOnly: boolean;
  maxLength?: number;
  placeholder?: string;
  hint?: string;
  options: SelectOptionVm[];
}

export interface HiddenFieldVm {
  name: string;
  value: string;
}

export interface PaginationVm {
  page: number;
  pageSize: number;
  totalPages: number;
  total: number;
  hasPrev: boolean;
  hasNext: boolean;
  prevHref: string;
  nextHref: string;
}

export interface SubnavItem {
  href: string;
  label: string;
  current: boolean;
}

export interface ListFilterVm {
  name: string;
  label: string;
  type: 'search' | 'select';
  value: string;
  placeholder: string;
  options: SelectOptionVm[];
}

export interface ListCardVm {
  href: string;
  title: string;
  statusTone: Tone;
  statusLabel: string;
  badges: string[];
  kv: Array<{ label: string; value: string }>;
  editHref: string | null;
}

export interface TerminalsSummaryVm {
  total: number;
  activeCount: number;
  totalAmountLabel: string;
  text: string;
}

export interface TerminalsListVm {
  backHref: string;
  backLabel: string;
  heading: string;
  lead: string;
  principalName: string;
  createHref: string;
  createLabel: string;
  subnav: SubnavItem[];
  extraLinks: Array<{ href: string; label: string }>;
  filterAction: string;
  filters: ListFilterVm[];
  emptyText: string;
  cards: ListCardVm[];
  pagination: PaginationVm;
  summary?: TerminalsSummaryVm;
}

export interface TerminalsFormVm {
  title: string;
  lead: string;
  action: string;
  hiddenFields: HiddenFieldVm[];
  fields: FormFieldVm[];
  submitLabel: string;
  cancelHref: string;
}

export interface DetailActionVm {
  key: string;
  title: string;
  description: string;
  action: string;
  hiddenFields: HiddenFieldVm[];
  fields: FormFieldVm[];
  submitLabel: string;
  danger: boolean;
}

export interface DetailSectionVm {
  title: string;
  columns: string[];
  rows: Array<{ cells: string[] }>;
  emptyText: string;
}

export interface DetailLinkVm {
  href: string;
  label: string;
  primary: boolean;
}

export interface TerminalsDetailVm {
  backHref: string;
  backLabel: string;
  heading: string;
  statusTone: Tone;
  statusLabel: string;
  lead: string;
  readOnlyNotice: string;
  links: DetailLinkVm[];
  subnav: SubnavItem[];
  kv: Array<{ label: string; value: string }>;
  sections: DetailSectionVm[];
  actions: DetailActionVm[];
}

export interface TerminalOptionsInput {
  readonly categories: readonly OptionRow[];
  readonly departments: readonly OptionRow[];
  readonly suppliers: readonly OptionRow[];
  readonly staff: readonly OptionRow[];
  readonly draftBatches: readonly OptionRow[];
  readonly devices: ReadonlyArray<{ id: string; name: string; asset_code: string }>;
}

// ---- tone ----
export function deviceStatusTone(status: string): Tone {
  if (status === 'in_stock' || status === 'in_use') return 'ok';
  if (status === 'under_repair' || status === 'borrowed') return 'warn';
  return 'muted';
}

// ---- 字段 / 选项工具 ----
export function optionsWithSelected(options: ReadonlyArray<{ value: string; label: string }>, current: string): SelectOptionVm[] {
  return options.map((o) => ({ value: o.value, label: o.label, selected: o.value === current }));
}

export function rowsOptions(rows: readonly OptionRow[], current: string, emptyLabel: string): SelectOptionVm[] {
  return [
    ...(emptyLabel ? [{ value: '', label: emptyLabel, selected: current === '' }] : []),
    ...rows.map((r) => ({ value: r.id, label: r.name, selected: r.id === current })),
  ];
}

export function enumOptions(values: readonly string[], labels: Record<string, string>, current: string, emptyLabel = ''): SelectOptionVm[] {
  return [
    ...(emptyLabel ? [{ value: '', label: emptyLabel, selected: current === '' }] : []),
    ...values.map((v) => ({ value: v, label: labels[v] ?? v, selected: v === current })),
  ];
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
    ...(opts.maxLength !== undefined ? { maxLength: opts.maxLength } : {}),
    ...(opts.placeholder !== undefined ? { placeholder: opts.placeholder } : {}),
    ...(opts.hint !== undefined ? { hint: opts.hint } : {}),
    options: opts.options ?? [],
  };
}

export function hiddenFields(expectedVersion: number | null, key: string, extra: Array<{ name: string; value: string }> = []): HiddenFieldVm[] {
  const out: HiddenFieldVm[] = [...extra];
  if (expectedVersion !== null) out.push({ name: 'expectedVersion', value: String(expectedVersion) });
  if (key) out.push({ name: '_idempotencyKey', value: key });
  return out;
}

export function applyRawValues(form: TerminalsFormVm, body: unknown): TerminalsFormVm {
  const raw: Record<string, string> = {};
  if (body && typeof body === 'object') {
    for (const [k, v] of Object.entries(body as Record<string, unknown>)) if (typeof v === 'string') raw[k] = v;
  }
  return {
    ...form,
    fields: form.fields.map((f) => {
      if (raw[f.name] === undefined || f.readOnly) return f;
      const next = { ...f, value: raw[f.name] as string };
      if (f.type === 'select' && f.options.length > 0) {
        return { ...next, options: f.options.map((o) => ({ ...o, selected: o.value === next.value })) };
      }
      return next;
    }),
  };
}

export function buildPagination(basePath: string, params: Record<string, string | undefined>, page: number, pageSize: number, total: number): PaginationVm {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const href = (p: number): string => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') sp.set(k, v);
    sp.set('page', String(p));
    return `${basePath}?${sp.toString()}`;
  };
  return {
    page, pageSize, totalPages, total,
    hasPrev: page > 1, hasNext: page < totalPages,
    prevHref: href(Math.max(1, page - 1)), nextHref: href(Math.min(totalPages, page + 1)),
  };
}

export function terminalsSubnav(current: 'devices' | 'batches' | 'changes' | 'inventories'): SubnavItem[] {
  const items: Array<{ key: typeof current; href: string; label: string }> = [
    { key: 'devices', href: '/terminals', label: '终端设备' },
    { key: 'batches', href: '/terminals/intake-batches', label: '验收入库批次' },
    { key: 'changes', href: '/terminals/changes', label: '变动单' },
    { key: 'inventories', href: '/terminals/inventories', label: '盘点单' },
  ];
  return items.map((i) => ({ href: i.href, label: i.label, current: i.key === current }));
}

export function dash(v: string | null | undefined): string {
  return v ? v : '—';
}
