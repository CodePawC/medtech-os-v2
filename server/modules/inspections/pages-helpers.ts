/**
 * inspections SSR 页面公共助手（从 pages.ts 拆出，保持单文件 ≤400 行）：
 * 表单 POST 判定、请求上下文、基础布局 VM、错误回显、动作表单统一处理（未登录 302 / 非表单 415 / 校验失败 400 / 业务错提示页）。
 */
import type { AppEnv } from '../../config/env.js';
import type { InspectionsService } from './service.js';
import { z } from 'zod';
import type { FormFieldVm } from './page-model.js';

export interface FormRequest {
  readonly ip?: string;
  readonly id: string;
  readonly headers: Record<string, unknown>;
  readonly body: unknown;
  readonly params: unknown;
  readonly query: unknown;
}

export interface PageReply {
  status: (code: number) => PageReply;
  header: (k: string, v: string) => PageReply;
  view: (t: string, vm: Record<string, unknown>, o: Record<string, unknown>) => unknown;
  type: (t: string) => PageReply;
  send: (b: string) => unknown;
  redirect: (url: string, code?: number) => unknown;
}

export function isFormPost(req: FormRequest): boolean {
  return String(req.headers['content-type'] ?? '').toLowerCase().includes('application/x-www-form-urlencoded');
}

export function reqCtx(req: FormRequest): { ip?: string; requestId?: string } {
  return { ip: req.ip, requestId: req.id };
}

export function statusOf(err: unknown, fallback: number): number {
  const s = (err as { status?: number }).status;
  return typeof s === 'number' && s >= 400 && s < 600 ? s : fallback;
}

export function messageOf(err: unknown, fallback: string): string {
  const msg = (err as { message?: string }).message;
  return msg || fallback;
}

export function baseVm(env: Pick<AppEnv, 'APP_ENV'> | undefined, title: string): Record<string, unknown> {
  return {
    title,
    appVersion: '0.1.0',
    environment: env?.APP_ENV ?? 'unknown',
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
      htmx: '/public/htmx/htmx.min.js',
      htmxInit: '/public/js/htmx-init.js',
      appJs: '/public/js/app.js',
    },
  };
}

export const NO_STORE = 'no-store';
export const FORM_QUERY = { querystring: z.object({}).passthrough() } as const;

/** 把已提交的扁平表单值回填到表单字段（仅用于错误回显；不信任为业务值）。 */
export function applyRawValues<T extends { fields: FormFieldVm[] }>(form: T, body: unknown): T {
  const raw: Record<string, string> = {};
  if (body && typeof body === 'object') {
    for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
      if (typeof v === 'string') raw[k] = v;
    }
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

export type { InspectionsService };
