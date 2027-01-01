import type { AppInstance } from '../../shared/types.js';
import { PERMISSIONS, PUBLIC_PERMISSION } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import type { AppEnv } from '../../config/env.js';
import type { AuthService } from './service.js';
import { sessionCookieOptions, sessionCookieClearOptions, SESSION_COOKIE_NAME } from './cookie.js';
import { loginFormSchema, loginQuerySchema, changePasswordFormSchema, emptyQuerySchema } from './schema.js';

export interface AuthPagesDeps {
  readonly authService: AuthService;
  readonly env?: AppEnv;
}

interface FormRequest {
  readonly ip?: string;
  readonly id: string;
  readonly headers: Record<string, unknown>;
  readonly body: unknown;
  log: { error: (obj: Record<string, unknown>, msg: string) => void };
}

/** 表单请求体解析（Eta SSR 页面：application/x-www-form-urlencoded；未知字段拒绝）。 */
function parseForm<T>(req: FormRequest, schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false } }): T | null {
  if (!isFormPost(req)) return null;
  const parsed = schema.safeParse(req.body ?? {});
  return parsed.success ? parsed.data : null;
}

function requestMeta(req: FormRequest): { ip?: string; userAgent?: string; requestId: string } {
  const ua = req.headers['user-agent'];
  return { ip: req.ip, userAgent: typeof ua === 'string' ? ua : undefined, requestId: req.id };
}

function isFormPost(req: FormRequest): boolean {
  return String(req.headers['content-type'] ?? '').toLowerCase().includes('application/x-www-form-urlencoded');
}

/** 布局（layouts/base.eta）所需的公共视图模型字段。 */
function baseVm(env: Pick<AppEnv, 'APP_ENV'> | undefined, title: string): Record<string, unknown> {
  return {
    title,
    appVersion: '0.1.0',
    environment: env?.APP_ENV ?? 'unknown',
    showNoticesNav: false,
    navKey: 'home',
    assets: {
      css: '/public/css/tokens.css',
      htmx: '/public/htmx/htmx.min.js',
      htmxInit: '/public/js/htmx-init.js',
      appJs: '/public/js/app.js',
    },
  };
}

/** 登录/改密页使用独立 layouts/auth.eta（无侧栏/顶栏/页脚/底部导航，仅 tokens.css + 3 个 defer 脚本）。 */
const AUTH_VIEW = { layout: 'layouts/auth' } as const;

function loginVm(env: Pick<AppEnv, 'APP_ENV'> | undefined, error: string | null, next: unknown = ''): Record<string, unknown> {
  return { ...baseVm(env, '登录 · MEDTECH OS v2'), error, next: nextForVm(next) };
}

/**
 * 登录后回跳目标安全校验：仅允许站内相对路径（单个 `/` 开头），否则回退 `/`。
 * 拒绝：非字符串/空/超 512、`//` 开头、含反斜杠、路径部分含冒号（协议/端口前缀）、
 *      含控制字符或换行、以 `/login` 或 `/api/` 开头（避免登录循环与 API 跳转）。
 */
export function safeNextPath(raw: unknown): string {
  if (typeof raw !== 'string') return '/';
  if (raw.length === 0 || raw.length > 512) return '/';
  if (!raw.startsWith('/') || raw.startsWith('//')) return '/';
  if (raw.includes('\\')) return '/';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return '/';
  }
  const pathPart = raw.split(/[?#]/, 1)[0] ?? '';
  if (pathPart.includes(':')) return '/';
  if (raw.startsWith('/login') || raw.startsWith('/api/')) return '/';
  return raw;
}

/** 模板隐藏域回显值：非法/空 next 不回显原串（返回空串，登录后回退 `/`）。 */
function nextForVm(raw: unknown): string {
  if (raw === undefined || raw === null || raw === '') return '';
  const safe = safeNextPath(raw);
  return safe === '/' && raw !== '/' ? '' : safe;
}

/** 表单校验失败时从原始 urlencoded 表单体读取 next（parseForm 失败时没有解析结果）。 */
function rawFormNext(req: FormRequest): unknown {
  const body = req.body;
  if (!body || typeof body !== 'object') return undefined;
  return (body as Record<string, unknown>).next;
}

function changePasswordVm(env: Pick<AppEnv, 'APP_ENV'> | undefined, principal: { displayName: string; username: string }, error: string | null): Record<string, unknown> {
  return { ...baseVm(env, '修改密码 · MEDTECH OS v2'), error, displayName: principal.displayName, username: principal.username };
}

function statusOf(err: unknown, fallback: number): number {
  const s = (err as { status?: number }).status;
  return typeof s === 'number' && s >= 400 && s < 500 ? s : fallback;
}

function messageOf(err: unknown, fallback: string): string {
  return (err as { message?: string }).message || fallback;
}

const FORM_QUERY = { querystring: emptyQuerySchema } as const;

/**
 * SSR 认证页面（薄入口，视图模型在此准备；模板只展示）：
 * - GET/POST /login（登录表单；成功后 must_change_password ? /change-password : /）
 * - GET/POST /change-password（首次登录强制改密；成功后轮换会话 Cookie）
 * - POST /logout（表单登出）
 * 写请求（含登录）一律由全局守卫强制 CSRF 校验（Origin 严格匹配；无 Origin 退回 X-Requested-With）。
 * POST /login 另配路由级限流（AUTH_LOGIN_RATE_LIMIT_MAX/WINDOW），与 POST /api/v2/auth/login 计数独立。
 */
export async function registerAuthPages(app: AppInstance, deps: AuthPagesDeps): Promise<void> {
  const auth = deps.authService;
  const env = deps.env ?? app.env;

  app.get('/login', { config: { permission: PUBLIC_PERMISSION }, schema: { tags: ['pages'], summary: 'SSR 登录页', querystring: loginQuerySchema } } as never, async (req, reply) => {
    const principal = getPrincipal(req);
    if (principal && !principal.mustChangePassword) return reply.redirect('/');
    const next = (req.query as { next?: string } | undefined)?.next;
    return reply.header('Cache-Control', 'no-store').view('pages/login', loginVm(env, null, next), AUTH_VIEW);
  });

  app.post('/login', { config: { permission: PUBLIC_PERMISSION, rateLimit: { max: env.AUTH_LOGIN_RATE_LIMIT_MAX, timeWindow: env.AUTH_LOGIN_RATE_LIMIT_WINDOW } }, schema: { tags: ['pages'], summary: 'SSR 登录表单提交', querystring: FORM_QUERY.querystring } } as never, async (req, reply) => {
    const r = req as unknown as FormRequest;
    if (!isFormPost(r)) {
      return reply.status(415).header('Cache-Control', 'no-store').type('text/plain; charset=utf-8').send('仅支持表单提交');
    }
    const form = parseForm<{ username: string; password: string; next?: string }>(r, loginFormSchema);
    if (!form) {
      return reply.status(400).header('Cache-Control', 'no-store').view('pages/login', loginVm(env, '请输入有效的用户名和密码', rawFormNext(r)), AUTH_VIEW);
    }
    try {
      const result = await auth.login(form, requestMeta(r));
      const maxAge = Math.floor((new Date(result.expiresAt).getTime() - Date.now()) / 1000);
      reply.setCookie(SESSION_COOKIE_NAME, result.token, sessionCookieOptions(app.env, maxAge));
      const target = result.user.mustChangePassword ? '/change-password' : safeNextPath(form.next);
      return reply.header('Cache-Control', 'no-store').redirect(target);
    } catch (err) {
      return reply.status(statusOf(err, 401)).header('Cache-Control', 'no-store').view('pages/login', loginVm(env, messageOf(err, '登录失败'), form.next), AUTH_VIEW);
    }
  });

  app.get(
    '/change-password',
    { config: { permission: PERMISSIONS.AUTH_CHANGE_PASSWORD, allowPasswordChangeRequired: true }, schema: { tags: ['pages'], summary: 'SSR 修改密码页', querystring: FORM_QUERY.querystring } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      return reply.header('Cache-Control', 'no-store').view('pages/change-password', changePasswordVm(env, principal, null), AUTH_VIEW);
    },
  );

  app.post(
    '/change-password',
    { config: { permission: PERMISSIONS.AUTH_CHANGE_PASSWORD, allowPasswordChangeRequired: true }, schema: { tags: ['pages'], summary: 'SSR 修改密码表单提交', querystring: FORM_QUERY.querystring } } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) {
        return reply.status(415).type('text/plain; charset=utf-8').send('仅支持表单提交');
      }
      const form = parseForm<{ currentPassword: string; newPassword: string; confirmPassword: string }>(r, changePasswordFormSchema);
      if (!form) {
        return reply.status(400).view('pages/change-password', changePasswordVm(env, principal, '请填写完整：当前密码、新密码（至少 12 位）与确认密码'), AUTH_VIEW);
      }
      if (form.newPassword !== form.confirmPassword) {
        return reply.status(400).view('pages/change-password', changePasswordVm(env, principal, '两次输入的新密码不一致'), AUTH_VIEW);
      }
      try {
        const result = await auth.changePassword(principal, { currentPassword: form.currentPassword, newPassword: form.newPassword }, requestMeta(r));
        const maxAge = Math.floor((new Date(result.expiresAt).getTime() - Date.now()) / 1000);
        reply.setCookie(SESSION_COOKIE_NAME, result.token, sessionCookieOptions(app.env, maxAge));
        return reply.redirect('/');
      } catch (err) {
        return reply.status(statusOf(err, 422)).view('pages/change-password', changePasswordVm(env, principal, messageOf(err, '修改失败')), AUTH_VIEW);
      }
    },
  );

  app.post('/logout', { config: { permission: PERMISSIONS.AUTH_LOGOUT, allowPasswordChangeRequired: true }, schema: { tags: ['pages'], summary: 'SSR 登出表单提交', querystring: FORM_QUERY.querystring } } as never, async (req, reply) => {
    const principal = getPrincipal(req);
    if (principal) await auth.logout(principal, requestMeta(req as unknown as FormRequest));
    reply.clearCookie(SESSION_COOKIE_NAME, sessionCookieClearOptions());
    return reply.redirect('/login');
  });
}
