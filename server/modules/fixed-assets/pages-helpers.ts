/**
 * fixed-assets SSR 页面公共辅助：baseVm（导航与资源：showFinanceNav 分组 + financeCss 公共原语 + fixedAssetsCss 模块特化）、
 * 表单 POST 判定、请求上下文、错误状态/消息提取、统一页面/动作处理（未登录 302 / 非表单 415 / 校验失败 400 / 业务错提示页）。
 */
import type { AppEnv } from '../../config/env.js';
import type { RequestCtx } from './service.js';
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

export function reqCtx(req: FormRequest): RequestCtx {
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
      noticesCss: '/public/css/notices.css',
      projectsCss: '/public/css/projects.css',
      financeCss: '/public/css/finance.css',
      fixedAssetsCss: '/public/css/fixed-assets.css',
      htmx: '/public/htmx/htmx.min.js',
      htmxInit: '/public/js/htmx-init.js',
      appJs: '/public/js/app.js',
    },
  };
}

export const NO_STORE = 'no-store';

/** 表单回填：仅回填该表单实际渲染的字段，保留 mode/action/expectedVersion 等元数据。 */
export function refillForm<T extends { fields: FormFieldVm[] }>(form: T, body: unknown): T {
  const raw: Record<string, string> = {};
  if (body && typeof body === 'object') {
    for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
      if (typeof v === 'string') raw[k] = v;
    }
  }
  return {
    ...form,
    fields: form.fields.map((f) => {
      if (raw[f.name] === undefined) return f;
      const next = { ...f, value: raw[f.name] as string };
      if (f.type === 'select' && f.options.length > 0) {
        return { ...next, options: f.options.map((o) => ({ ...o, selected: o.value === next.value })) };
      }
      return next;
    }),
  };
}

export interface FixedAssetsPageKit {
  viewPage: (reply: PageReply, template: string, vm: Record<string, unknown>, code?: number) => unknown;
  notFoundView: (reply: PageReply, code: number, title: string, message: string, backHref: string) => unknown;
  plain415: (reply: PageReply) => unknown;
}

export function makeFixedAssetsPageKit(env: Pick<AppEnv, 'APP_ENV'> | undefined): FixedAssetsPageKit {
  const viewPage = (reply: PageReply, template: string, vm: Record<string, unknown>, code?: number): unknown => {
    const target = code === undefined ? reply : reply.status(code);
    target.header('Cache-Control', NO_STORE);
    return target.view(template, vm, { layout: 'layouts/base' });
  };
  const notFoundView = (reply: PageReply, code: number, title: string, message: string, backHref: string): unknown =>
    viewPage(reply, 'pages/not-found', { ...baseVm(env, title), message, backHref }, code);
  const plain415 = (reply: PageReply): unknown =>
    reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
  return { viewPage, notFoundView, plain415 };
}

export type { FormFieldVm };
