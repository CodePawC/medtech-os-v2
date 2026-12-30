/**
 * negotiation SSR 页面共享辅助（baseVm / 表单 POST 校验 / 错误渲染 / 请求上下文）。
 * 抽离自 pages.ts，保持单文件 ≤400 行门禁；不包含任何路由声明。
 */
import type { AppEnv } from '../../config/env.js';
import { getPrincipal } from '../../shared/request-auth.js';
import { emptyQuerySchema } from './schema.js';
import type { RequestCtx, NegotiationService } from './service.js';
import type { NegotiationFormVm } from './page-model.js';

export interface NegotiationPagesDeps {
  readonly negotiationService: NegotiationService;
  readonly env?: Pick<AppEnv, 'APP_ENV'>;
}

export interface FormRequest {
  readonly ip?: string;
  readonly id: string;
  readonly headers: Record<string, unknown>;
  readonly body: unknown;
  readonly params: unknown;
  readonly query: unknown;
}

export function isFormPost(req: FormRequest): boolean {
  return String(req.headers['content-type'] ?? '').toLowerCase().includes('application/x-www-form-urlencoded');
}

export function reqCtx(req: FormRequest): RequestCtx {
  return { ip: req.ip, requestId: req.id, actorUserId: '', actorName: '', actorRole: '', actorPermissions: [] };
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
    navKey: 'negotiations',
    assets: {
      css: '/public/css/tokens.css',
      approvalsCss: '/public/css/approvals.css',
      workordersCss: '/public/css/workorders.css',
      negotiationCss: '/public/css/negotiation.css',
      htmx: '/public/htmx/htmx.min.js',
      htmxInit: '/public/js/htmx-init.js',
      appJs: '/public/js/app.js',
    },
  };
}

export const NO_STORE = 'no-store';
export const FORM_QUERY = { querystring: emptyQuerySchema } as const;
export const FORM_CT = 'text/plain; charset=utf-8';

export function applyRawValues(form: NegotiationFormVm, body: unknown): NegotiationFormVm {
  const raw: Record<string, string> = {};
  if (body && typeof body === 'object') {
    for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
      if (typeof v === 'string') raw[k] = v;
    }
  }
  return {
    ...form,
    fields: form.fields.map((f) => (raw[f.name] === undefined || f.readOnly ? f : { ...f, value: raw[f.name] as string })),
  };
}

export type PageReply = {
  status: (code: number) => PageReply;
  header: (k: string, v: string) => PageReply;
  view: (t: string, vm: Record<string, unknown>, o: Record<string, unknown>) => unknown;
  type: (t: string) => PageReply;
  send: (b: string) => unknown;
  redirect: (url: string, code?: number) => unknown;
};

export type ViewPageFn = (reply: PageReply, template: string, vm: Record<string, unknown>, code?: number) => unknown;
export type NotFoundViewFn = (reply: PageReply, code: number, title: string, message: string, backHref: string) => unknown;

export interface ActionHelper {
  readonly viewPage: ViewPageFn;
  readonly notFoundView: NotFoundViewFn;
  readonly action: (
    req: unknown,
    reply: PageReply,
    failTitle: string,
    badBodyMsg: string,
    parse: (body: unknown, principal: NonNullable<ReturnType<typeof getPrincipal>>, id: string) => { ok: true; run: () => Promise<unknown> } | { ok: false },
  ) => Promise<unknown>;
}

export function createPageHelpers(svc: NegotiationService, env: Pick<AppEnv, 'APP_ENV'>): ActionHelper {
  const viewPage: ViewPageFn = (reply, template, vm, code) => {
    const target = code === undefined ? reply : reply.status(code);
    target.header('Cache-Control', NO_STORE);
    return target.view(template, vm, { layout: 'layouts/base' });
  };
  const notFoundView: NotFoundViewFn = (reply, code, title, message, backHref) =>
    viewPage(reply, 'pages/not-found', { ...baseVm(env, title), message, backHref }, code);
  const action: ActionHelper['action'] = async (req, reply, failTitle, badBodyMsg, parse) => {
    const principal = getPrincipal(req as never);
    if (!principal) return reply.redirect('/login');
    const r = req as FormRequest;
    const { id } = r.params as { id: string };
    if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type(FORM_CT).send('仅支持表单提交');
    const p = parse(r.body ?? {}, principal, id);
    if (!p.ok) return notFoundView(reply, 400, failTitle, badBodyMsg, `/negotiations/${id}`);
    try {
      await p.run();
      return reply.redirect(`/negotiations/${id}`);
    } catch (err) {
      return notFoundView(reply, statusOf(err, 422), failTitle, messageOf(err, '操作失败'), `/negotiations/${id}`);
    }
  };
  // svc 保留在闭包签名中，便于后续 helper 扩展；当前 action 由调用方传入 svc 方法
  void svc;
  return { viewPage, notFoundView, action };
}
