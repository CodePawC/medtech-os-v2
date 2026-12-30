/**
 * portal SSR 页面共享类型与助手（薄入口 pages.ts / pages-admin-forms.ts / pages-supplier.ts 复用）。
 */
import type { RequestCtx } from './types.js';

export const NO_STORE = 'no-store';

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

export type ViewPageFn = (reply: PageReply, template: string, vm: Record<string, unknown>, code?: number) => unknown;
export type ErrorViewFn = (reply: PageReply, code: number, title: string, message: string, backHref: string) => unknown;
export type BaseVmFn = (env: { readonly APP_ENV?: string } | undefined, title: string) => Record<string, unknown>;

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

/** 非表单提交统一 415 纯文本（Cache-Control: no-store）。 */
export function rejectNonForm(reply: PageReply): unknown {
  return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
}
