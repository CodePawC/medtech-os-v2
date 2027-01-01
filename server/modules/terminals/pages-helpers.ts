/**
 * terminals SSR 页面公共辅助（薄入口工具）：
 * - 页面基座 VM（导航/CSS 槽：terminalsCss 槽已在 base.eta 预备）；
 * - 表单 POST 判定（非表单 415）、错误提取、viewPage/notFoundView；
 * - 动作表单解析辅助（错误回显到 not-found 页）。
 */
import type { AppEnv } from '../../config/env.js';
import type { AppInstance } from '../../shared/types.js';
import {
  applyRawValues,
  type TerminalsFormVm,
  type TerminalsDetailVm,
  type TerminalsListVm,
} from './page-model.js';

export interface FormRequest {
  ip?: string;
  id?: string;
  headers: Record<string, unknown>;
  body?: unknown;
  params?: unknown;
  query?: unknown;
}

export type PageReply = {
  status: (code: number) => PageReply;
  header: (k: string, v: string) => PageReply;
  view: (t: string, vm: Record<string, unknown>, o: Record<string, unknown>) => unknown;
  type: (t: string) => PageReply;
  send: (b: string) => unknown;
  redirect: (url: string, code?: number) => unknown;
};

export const NO_STORE = 'no-store';
export const TERMINALS_TITLE = '终端台账 · MEDTECH OS v2';

export function baseVm(env: Pick<AppEnv, 'APP_ENV'> | undefined, title: string): Record<string, unknown> {
  return {
    title,
    appVersion: '0.1.0',
    environment: env?.APP_ENV ?? 'unknown',
    showNoticesNav: true,
    showWorkordersNav: true,
    navKey: 'terminals',
    assets: {
      css: '/public/css/tokens.css',
      approvalsCss: '/public/css/approvals.css',
      terminalsCss: '/public/css/terminals.css',
      htmx: '/public/htmx/htmx.min.js',
      htmxInit: '/public/js/htmx-init.js',
      appJs: '/public/js/app.js',
    },
  };
}

export function isFormPost(req: FormRequest): boolean {
  return String(req.headers['content-type'] ?? '').toLowerCase().includes('application/x-www-form-urlencoded');
}

export function reqCtxOf(req: FormRequest): { ip?: string; requestId?: string } {
  return { ip: req.ip, requestId: typeof req.id === 'string' ? req.id : undefined };
}

export function statusOf(err: unknown, fallback: number): number {
  const s = (err as { status?: unknown } | null)?.status;
  return typeof s === 'number' && s >= 400 && s < 600 ? s : fallback;
}

export function messageOf(err: unknown, fallback: string): string {
  const m = (err as { message?: unknown } | null)?.message;
  return typeof m === 'string' && m.length > 0 ? m : fallback;
}

export interface PageKit {
  readonly env: Pick<AppEnv, 'APP_ENV'> | undefined;
  viewPage(reply: PageReply, template: string, vm: Record<string, unknown>, code?: number): unknown;
  notFoundView(reply: PageReply, code: number, title: string, message: string, backHref: string): unknown;
  plain415(reply: PageReply): unknown;
  renderFormError(reply: PageReply, template: string, title: string, vm: Record<string, unknown>, body: unknown, message: string, code: number): unknown;
}

export function createPageKit(app: AppInstance, env: Pick<AppEnv, 'APP_ENV'> | undefined): PageKit {
  const viewPage = (reply: PageReply, template: string, vm: Record<string, unknown>, code?: number): unknown => {
    const target = code === undefined ? reply : reply.status(code);
    target.header('Cache-Control', NO_STORE);
    return target.view(template, vm, { layout: 'layouts/base' });
  };
  const notFoundView = (reply: PageReply, code: number, title: string, message: string, backHref: string): unknown =>
    viewPage(reply, 'pages/not-found', { ...baseVm(env, title), message, backHref }, code);
  const plain415 = (reply: PageReply): unknown =>
    reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
  const renderFormError = (
    reply: PageReply,
    template: string,
    title: string,
    vm: Record<string, unknown>,
    body: unknown,
    message: string,
    code: number,
  ): unknown => {
    const form = applyRawValues(vm.form as TerminalsFormVm, body);
    return viewPage(reply, template, { ...baseVm(env, title), ...vm, form, error: message }, code);
  };
  return { env, viewPage, notFoundView, plain415, renderFormError };
}

export type { TerminalsFormVm, TerminalsDetailVm, TerminalsListVm };
