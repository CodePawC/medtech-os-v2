/**
 * lifecycle SSR 页面辅助：表单请求判定、错误提取、页面基座 VM（导航/CSS 槽）、表单字段 VM 与选项工具。
 * 与 inspections 同构；模板不做权限/状态/金额判断，全部在 VM 里预计算。
 */
import type { AppEnv } from '../../config/env.js';
import { z } from 'zod';
import type { Tone } from './view-model.js';

export interface FormRequest {
  ip?: string;
  id?: string;
  headers: Record<string, unknown>;
  body?: unknown;
  params?: unknown;
  query?: unknown;
}

export interface PageReply {
  status(code: number): PageReply;
  header(name: string, value: string): PageReply;
  view(template: string, vm: Record<string, unknown>, opts?: { layout?: string }): unknown;
  type(value: string): PageReply;
  send(payload: string): unknown;
  redirect(url: string): unknown;
}

export function isFormPost(req: FormRequest): boolean {
  const ct = String(req.headers['content-type'] ?? '').toLowerCase();
  return ct.includes('application/x-www-form-urlencoded');
}

export function reqCtx(req: FormRequest): { ip?: string; requestId?: string } {
  return { ip: req.ip, requestId: typeof req.id === 'string' ? req.id : undefined };
}

export function statusOf(err: unknown, fallback: number): number {
  const s = (err as { status?: unknown } | null)?.status;
  return typeof s === 'number' ? s : fallback;
}

export function messageOf(err: unknown, fallback: string): string {
  const m = (err as { message?: unknown } | null)?.message;
  return typeof m === 'string' && m.length > 0 ? m : fallback;
}

export const NO_STORE = 'no-store';
export const FORM_QUERY = { querystring: z.object({}).passthrough() } as const;

/** 页面基座 VM：主导航开关 + 全部 CSS/JS 资源槽（lifecycle 模块统一开启 lifecycleCss 与 showLifecycleNav）。 */
export function baseVm(env: Pick<AppEnv, 'APP_ENV'> | undefined, title: string): Record<string, unknown> {
  const environment = env?.APP_ENV ?? 'development';
  return {
    title,
    appVersion: '0.1.0',
    environment,
    showNoticesNav: true,
    showWorkordersNav: true,
    showInspectionsNav: true,
    showLifecycleNav: true,
    showProjectsNav: true,
    showPortalNav: true,
    showFinanceNav: true,
    showIncentiveNav: true,
    showNegotiationNav: true,
    assets: {
      css: '/public/css/tokens.css',
      approvalsCss: '/public/css/approvals.css',
      equipmentCss: '/public/css/equipment.css',
      noticesCss: '/public/css/notices.css',
      workordersCss: '/public/css/workorders.css',
      inspectionsCss: '/public/css/inspections.css',
      lifecycleCss: '/public/css/lifecycle.css',
      htmx: '/public/htmx/htmx.min.js',
      htmxInit: '/public/js/htmx-init.js',
      appJs: '/public/js/app.js',
    },
  };
}

// ---- 表单字段 VM ----

export interface SelectOptionVm {
  value: string;
  label: string;
  selected: boolean;
}

export interface FormFieldVm {
  name: string;
  label: string;
  type: 'text' | 'textarea' | 'select' | 'date' | 'number' | 'tel';
  value: string;
  required: boolean;
  readOnly: boolean;
  maxLength?: number;
  placeholder?: string;
  hint?: string;
  inputmode?: string;
  options: SelectOptionVm[];
}

export interface HiddenFieldVm {
  name: string;
  value: string;
}

export interface OptionVm {
  value: string;
  label: string;
}

export function optionsWithSelected(options: ReadonlyArray<OptionVm>, current: string): SelectOptionVm[] {
  return options.map((o) => ({ value: o.value, label: o.label, selected: o.value === current }));
}

export function fld(
  name: string,
  label: string,
  type: FormFieldVm['type'],
  value: string,
  opts: Partial<Pick<FormFieldVm, 'required' | 'readOnly' | 'maxLength' | 'placeholder' | 'hint' | 'inputmode' | 'options'>> = {},
): FormFieldVm {
  return {
    name, label, type, value,
    required: opts.required ?? false,
    readOnly: opts.readOnly ?? false,
    ...(opts.maxLength !== undefined ? { maxLength: opts.maxLength } : {}),
    ...(opts.placeholder !== undefined ? { placeholder: opts.placeholder } : {}),
    ...(opts.hint !== undefined ? { hint: opts.hint } : {}),
    ...(opts.inputmode !== undefined ? { inputmode: opts.inputmode } : {}),
    options: opts.options ?? [],
  };
}

export function selectField(
  name: string,
  label: string,
  current: string,
  options: ReadonlyArray<OptionVm>,
  opts: Partial<Pick<FormFieldVm, 'required' | 'readOnly' | 'hint'>> = {},
): FormFieldVm {
  return fld(name, label, 'select', current, { ...opts, options: optionsWithSelected(options, current) });
}

/** 回填已提交的扁平表单值（仅错误回显，不信任为业务值）。 */
export function applyRawValues<T extends { fields: FormFieldVm[] }>(form: T, body: unknown): T {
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

// ---- 分页 VM ----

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

export function toneBadge(tone: Tone): string {
  return `badge badge-${tone}`;
}

export interface SelectOption {
  readonly value: string;
  readonly label: string;
}

export const EMPTY_SELECT: OptionVm = { value: '', label: '全部' };
export const NONE_SELECT = (label: string): OptionVm => ({ value: '', label });

export interface PageKit {
  viewPage: (reply: PageReply, template: string, vm: Record<string, unknown>, code?: number) => unknown;
  notFoundView: (reply: PageReply, code: number, title: string, message: string, backHref: string) => unknown;
  plain415: (reply: PageReply) => unknown;
  action: (
    req: unknown,
    reply: PageReply,
    failTitle: string,
    badBodyMsg: string,
    backHref: string,
    parse: (body: unknown) => { ok: true; run: () => Promise<{ item: { id: string } }> } | { ok: false },
    redirectTo: (out: { item: { id: string } }) => string,
  ) => Promise<unknown>;
}

export function createPageKit(env: Pick<AppEnv, 'APP_ENV'> | undefined): PageKit {
  const viewPage = (reply: PageReply, template: string, vm: Record<string, unknown>, code?: number): unknown => {
    const target = code === undefined ? reply : reply.status(code);
    target.header('Cache-Control', NO_STORE);
    return target.view(template, vm, { layout: 'layouts/base' });
  };
  const notFoundView = (reply: PageReply, code: number, title: string, message: string, backHref: string): unknown =>
    viewPage(reply, 'pages/not-found', { ...baseVm(env, title), message, backHref }, code);
  const plain415 = (reply: PageReply): unknown => reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
  const action: PageKit['action'] = async (req, reply, failTitle, badBodyMsg, backHref, parse, redirectTo) => {
    const r = req as FormRequest;
    if (!isFormPost(r)) return plain415(reply);
    const p = parse(r.body ?? {});
    if (!p.ok) return notFoundView(reply, 400, failTitle, badBodyMsg, backHref);
    try {
      const out = await p.run();
      return reply.redirect(redirectTo(out));
    } catch (err) {
      return notFoundView(reply, statusOf(err, 422), failTitle, messageOf(err, '操作失败'), backHref);
    }
  };
  return { viewPage, notFoundView, plain415, action };
}

export function principalOf(req: unknown): { userId: string } | null {
  return (req as { principal?: { userId: string } }).principal ?? null;
}
