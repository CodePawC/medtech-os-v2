import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS, PUBLIC_PERMISSION } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import type { AppEnv } from '../../config/env.js';
import { sessionCookieOptions, sessionCookieClearOptions, SESSION_COOKIE_NAME } from './cookie.js';
import {
  changePasswordBodySchema,
  changePasswordResponseSchema,
  emptyQuerySchema,
  errorResponses,
  loginBodySchema,
  loginResponseSchema,
  logoutResponseSchema,
  revokedResponseSchema,
  rotateResponseSchema,
  sessionIdParamSchema,
  sessionsResponseSchema,
  userResponseSchema,
} from './schema.js';
import type { AuthService } from './service.js';

export interface AuthRouteDeps {
  readonly authService: AuthService;
  readonly env: Pick<AppEnv, 'APP_ENV' | 'APP_BASE_URL' | 'AUTH_LOGIN_RATE_LIMIT_MAX' | 'AUTH_LOGIN_RATE_LIMIT_WINDOW'>;
}

function requestMeta(req: { ip?: string; headers: Record<string, unknown>; id: string }): { ip?: string; userAgent?: string; requestId: string; idempotencyKey?: string } {
  const ua = req.headers['user-agent'];
  const idem = req.headers['idempotency-key'];
  return {
    ip: req.ip,
    userAgent: typeof ua === 'string' ? ua : undefined,
    requestId: req.id,
    idempotencyKey: typeof idem === 'string' && idem.trim() ? idem.trim().slice(0, 128) : undefined,
  };
}

function cookieMaxAge(expiresAt: string): number {
  return Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000);
}

/**
 * auth 模块 HTTP 路由（薄入口：校验 → service → 统一响应包；不写 SQL、不写规则）：
 * - POST /api/v2/auth/login（公开；统一 CSRF 校验；路由级限流 AUTH_LOGIN_RATE_LIMIT_MAX/WINDOW，与全局 600/min 独立）
 * - POST /api/v2/auth/logout、POST /api/v2/auth/rotate、GET /api/v2/auth/me、POST /api/v2/auth/change-password
 * - GET /api/v2/auth/sessions、DELETE /api/v2/auth/sessions/:id
 * 每条路由显式声明 config.permission（硬规则 4）与 zod schema。
 */
export async function registerAuthRoutes(app: AppServer, deps: AuthRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const auth = deps.authService;
  const env = deps.env;

  typed.post(
    `${API_PREFIX}/auth/login`,
    {
      config: {
        permission: PUBLIC_PERMISSION,
        rateLimit: { max: env.AUTH_LOGIN_RATE_LIMIT_MAX, timeWindow: env.AUTH_LOGIN_RATE_LIMIT_WINDOW },
      },
      schema: {
        tags: ['auth'],
        summary: '登录（创建 auth_sessions 会话并写入 HttpOnly Cookie）',
        body: loginBodySchema,
        querystring: emptyQuerySchema,
        response: { 200: loginResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const result = await auth.login(req.body, requestMeta(req));
      reply.setCookie(SESSION_COOKIE_NAME, result.token, sessionCookieOptions(env, cookieMaxAge(result.expiresAt)));
      return ok({ user: result.user, expiresAt: result.expiresAt });
    },
  );

  typed.post(
    `${API_PREFIX}/auth/logout`,
    {
      config: { permission: PERMISSIONS.AUTH_LOGOUT, allowPasswordChangeRequired: true },
      schema: {
        tags: ['auth'],
        summary: '登出（撤销当前会话）',
        querystring: emptyQuerySchema,
        response: { 200: logoutResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      await auth.logout(requirePrincipal(req), requestMeta(req));
      reply.clearCookie(SESSION_COOKIE_NAME, sessionCookieClearOptions());
      return ok({ loggedOut: true as const });
    },
  );

  typed.get(
    `${API_PREFIX}/auth/me`,
    {
      config: { permission: PERMISSIONS.AUTH_PROFILE_READ, allowPasswordChangeRequired: true },
      schema: {
        tags: ['auth'],
        summary: '当前登录用户信息（不含口令哈希）',
        querystring: emptyQuerySchema,
        response: { 200: userResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const user = await auth.me(requirePrincipal(req));
      return ok({ user });
    },
  );

  typed.post(
    `${API_PREFIX}/auth/change-password`,
    {
      config: { permission: PERMISSIONS.AUTH_CHANGE_PASSWORD, allowPasswordChangeRequired: true },
      schema: {
        tags: ['auth'],
        summary: '修改密码（首次登录强制改密；成功后轮换会话 token）',
        body: changePasswordBodySchema,
        querystring: emptyQuerySchema,
        response: { 200: changePasswordResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const result = await auth.changePassword(requirePrincipal(req), req.body, requestMeta(req));
      reply.setCookie(SESSION_COOKIE_NAME, result.token, sessionCookieOptions(env, cookieMaxAge(result.expiresAt)));
      return ok({ changed: true as const, expiresAt: result.expiresAt });
    },
  );

  typed.post(
    `${API_PREFIX}/auth/rotate`,
    {
      config: { permission: PERMISSIONS.AUTH_SESSIONS_ROTATE, allowPasswordChangeRequired: true },
      schema: {
        tags: ['auth'],
        summary: '会话轮换（旧 token 失效 + 新 token 新会话）',
        querystring: emptyQuerySchema,
        response: { 200: rotateResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const result = await auth.rotateSession(requirePrincipal(req), requestMeta(req));
      reply.setCookie(SESSION_COOKIE_NAME, result.token, sessionCookieOptions(env, cookieMaxAge(result.expiresAt)));
      return ok({ sessionId: result.sessionId, expiresAt: result.expiresAt });
    },
  );

  typed.get(
    `${API_PREFIX}/auth/sessions`,
    {
      config: { permission: PERMISSIONS.AUTH_SESSIONS_READ, allowPasswordChangeRequired: true },
      schema: {
        tags: ['auth'],
        summary: '本人会话列表（auth_sessions 关系表实时查询）',
        querystring: emptyQuerySchema,
        response: { 200: sessionsResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const sessions = await auth.listSessions(requirePrincipal(req));
      return ok({ sessions });
    },
  );

  typed.delete(
    `${API_PREFIX}/auth/sessions/:id`,
    {
      config: { permission: PERMISSIONS.AUTH_SESSIONS_REVOKE, allowPasswordChangeRequired: true },
      schema: {
        tags: ['auth'],
        summary: '撤销指定会话（本人会话或具备 auth:sessions:revoke-any 权限）',
        params: sessionIdParamSchema,
        querystring: emptyQuerySchema,
        response: { 200: revokedResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      await auth.revokeSession(requirePrincipal(req), req.params.id, requestMeta(req));
      return ok({ revoked: true as const });
    },
  );
}
