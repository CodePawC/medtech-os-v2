/**
 * 统一路由守卫（全局 preValidation，注册于所有业务路由之前；在 body/query 校验前完成认证与权限判定）：
 * 1) 跳过静态资源 / OpenAPI 文档路由；
 * 2) 写请求（非 GET/HEAD/OPTIONS）默认强制 CSRF 校验（Origin 严格匹配；无 Origin 退回 X-Requested-With），
 *    路由 config.csrf === false 仅用于服务端签名验签等无 Cookie 的机器入口（如 LiveKit Webhook）；
 * 3) 读取路由 config.permission：
 *    - 未声明 → 默认拒绝（403 FORBIDDEN），配合 scripts/check-routes.mjs 在 lint 阶段拦截（硬规则 4）；
 *    - 'public' → 公开；若携带有效会话 Cookie 仍尝试解析（用于首页/登录页展示登录态，失败忽略）；
 *    - 其他 → 必须已登录（401 AUTH_SESSION_INVALID）+ 具备权限点（403 FORBIDDEN）；
 *      例外：浏览器页面导航请求（GET/HEAD、非 /api/、Accept 含 text/html 或 sec-fetch-mode: navigate）
 *      未登录时 302 到 `/login?next=<encodeURIComponent(原 url)>`（Cache-Control: no-store），便于登录后回跳；
 *      其余（API/JSON/POST 表单）仍返回 401 JSON；
 *    - must_change_password=true 时除 config.allowPasswordChangeRequired 路由外一律 403 AUTH_PASSWORD_CHANGE_REQUIRED。
 */
import type { AppServer } from '../../shared/types.js';
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { requirePermission, PUBLIC_PERMISSION } from '../../shared/rbac.js';
import { verifyCsrf } from '../../shared/csrf.js';
import { setPrincipal, type RequestPrincipal } from '../../shared/request-auth.js';
import { DOCS_PATH } from '../../config/constants.js';
import { SESSION_COOKIE, AUTH_ERROR_CODES } from './constants.js';
import type { AuthServiceLike } from './auth.types.js';

export interface RouteGuardConfig {
  /** 权限点 key 或 'public'；每个路由必须显式声明（硬规则 4）。 */
  readonly permission: string;
  /** 写请求 CSRF 校验；默认 true（仅服务端签名验签等机器入口可设 false，登录路由不得豁免）。 */
  readonly csrf?: boolean;
  /** must_change_password=true 时是否允许访问（仅改密/登出/me/会话管理）。 */
  readonly allowPasswordChangeRequired?: boolean;
}

export interface GuardDeps {
  readonly getAuthService: () => AuthServiceLike;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const NAVIGATION_METHODS = new Set(['GET', 'HEAD']);

/** 页面导航请求判定：GET/HEAD、req.url 不以 /api/ 开头，且 Accept 含 text/html 或 sec-fetch-mode: navigate。 */
function isPageNavigation(req: { method: string; url: string; headers: Record<string, string | string[] | undefined> }): boolean {
  if (!NAVIGATION_METHODS.has(req.method.toUpperCase())) return false;
  if (req.url.startsWith('/api/')) return false;
  const accept = req.headers.accept;
  const acceptValue = (Array.isArray(accept) ? accept.join(',') : accept ?? '').toLowerCase();
  if (acceptValue.includes('text/html')) return true;
  const fetchMode = req.headers['sec-fetch-mode'];
  const mode = Array.isArray(fetchMode) ? fetchMode[0] : fetchMode;
  return typeof mode === 'string' && mode.toLowerCase() === 'navigate';
}

/** 写请求 CSRF 校验：Origin 严格匹配站点 Host；无 Origin 退回 X-Requested-With: XMLHttpRequest。 */
function verifyWriteCsrf(req: { method: string; headers: Record<string, string | string[] | undefined>; protocol: string }): void {
  const csrf = verifyCsrf({
    method: req.method,
    headers: req.headers,
    protocol: req.protocol,
    host: Array.isArray(req.headers.host) ? req.headers.host[0] : req.headers.host,
  });
  if (!csrf.ok) {
    throw new AppError(AUTH_ERROR_CODES.AUTH_CSRF_FAILED, 403, 'CSRF 校验失败', { reason: csrf.reason });
  }
}

function isSkippedUrl(url: string): boolean {
  const path = url.split('?')[0] ?? '';
  return path.startsWith('/public/') || path === DOCS_PATH || path.startsWith(`${DOCS_PATH}/`);
}

export function registerAuthGuard(app: AppServer, deps: GuardDeps): void {
  // preValidation：在 body/query 校验之前完成认证与权限判定（匿名 401 / 缺权限 403 不被 400 掩盖）。
  app.addHook('preValidation', async (req, reply) => {
    if (req.is404) return;
    if (isSkippedUrl(req.url)) return;
    const cfg = (req.routeOptions.config ?? {}) as Partial<RouteGuardConfig>;
    const permission = cfg.permission;
    if (!permission || typeof permission !== 'string') {
      // 默认拒绝：未声明权限点的路由不可访问（lint 阶段也会失败）
      throw new AppError(ERROR_CODES.FORBIDDEN, 403, '路由未声明权限点');
    }

    // 认证/权限先于 CSRF：匿名访问受保护路由统一 401，已登录才校验写请求 CSRF（403 AUTH_CSRF_FAILED）。
    const token = req.cookies?.[SESSION_COOKIE];
    if (permission === PUBLIC_PERMISSION) {
      if (token) {
        try {
          const principal = await deps.getAuthService().authenticateToken(token);
          if (principal) setPrincipal(req, principal as RequestPrincipal);
        } catch {
          // 公开路由：会话解析失败不影响访问
        }
      }
      if (!SAFE_METHODS.has(req.method.toUpperCase()) && cfg.csrf !== false) verifyWriteCsrf(req);
      return;
    }

    const principal = await deps.getAuthService().authenticateToken(token);
    if (!principal) {
      // SSR 页面导航未登录：302 到登录页并携带 next（登录后回跳）；API/JSON/POST 仍 401。
      if (isPageNavigation(req)) {
        reply.header('Cache-Control', 'no-store');
        return reply.redirect(`/login?next=${encodeURIComponent(req.url)}`);
      }
      throw new AppError(AUTH_ERROR_CODES.AUTH_SESSION_INVALID, 401, '未登录或会话已失效');
    }
    setPrincipal(req, principal as RequestPrincipal);
    if (!SAFE_METHODS.has(req.method.toUpperCase()) && cfg.csrf !== false) verifyWriteCsrf(req);
    if (principal.mustChangePassword && cfg.allowPasswordChangeRequired !== true) {
      throw new AppError(AUTH_ERROR_CODES.AUTH_PASSWORD_CHANGE_REQUIRED, 403, '首次登录必须修改密码后才能继续操作');
    }
    requirePermission(principal, permission);
  });
}
