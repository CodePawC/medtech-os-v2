import { describe, it, expect } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { z } from 'zod';
import { serializerCompiler, validatorCompiler, type ZodTypeProvider } from '@fastify/type-provider-zod';
import fastifyCookie from '@fastify/cookie';
import { registerAuthGuard } from '../../server/modules/auth/guard.js';
import type { AuthServiceLike, AuthenticatedPrincipal } from '../../server/modules/auth/auth.types.js';
import { registerErrorHandlers } from '../../server/error-handler.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import { PERMISSIONS, PUBLIC_PERMISSION } from '../../server/shared/rbac.js';
import type { AppInstance } from '../../server/shared/types.js';
const TOKEN = 'unit-test-token-aaaaaaaaaaaaaaaaaaaa';

function principal(overrides: Partial<AuthenticatedPrincipal> = {}): AuthenticatedPrincipal {
  return {
    userId: 'USR-U1',
    sessionId: 'SES-U1',
    username: 'tester',
    displayName: '测试用户',
    role: 'viewer',
    roles: ['viewer'],
    permissions: [PERMISSIONS.AUTH_PROFILE_READ, PERMISSIONS.EVENTS_READ],
    mustChangePassword: false,
    ...overrides,
  };
}

function fakeAuth(map: Record<string, AuthenticatedPrincipal>): AuthServiceLike {
  return {
    async authenticateToken(token: string | undefined | null): Promise<AuthenticatedPrincipal | null> {
      if (!token) return null;
      return map[token] ?? null;
    },
  };
}

const emptyQuery = z.object({}).strict();

async function makeGuardApp(auth: AuthServiceLike, permission: string, extraConfig: Record<string, unknown> = {}): Promise<FastifyInstance> {
  const app = Fastify().withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  await app.register(fastifyCookie);
  registerErrorHandlers(app as unknown as AppInstance);
  registerAuthGuard(app as unknown as AppInstance, { getAuthService: () => auth });
  app.get('/r', { config: { permission, ...extraConfig }, schema: { querystring: emptyQuery } }, async () => ({ success: true, data: { ok: true } }));
  app.post('/r', { config: { permission, ...extraConfig }, schema: { querystring: emptyQuery } }, async () => ({ success: true, data: { ok: true } }));
  return app;
}

describe('auth/guard 全局守卫（preValidation：认证/权限/强制改密/CSRF）', () => {
  it('未声明 config.permission 的路由默认拒绝 403 FORBIDDEN', async () => {
    const app = await makeGuardApp(fakeAuth({}), '');
    try {
      const res = await app.inject({ method: 'GET', url: '/r' });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.FORBIDDEN } });
    } finally {
      await app.close();
    }
  });

  it('SSR 页面导航未登录：GET/HEAD 非 /api/ 且 Accept 含 text/html 或 sec-fetch-mode: navigate → 302 /login?next=… + no-store；API/POST/JSON 仍 401', async () => {
    const app = await makeGuardApp(fakeAuth({ [TOKEN]: principal() }), PERMISSIONS.EVENTS_READ);
    app.get('/approvals', { config: { permission: PERMISSIONS.EVENTS_READ }, schema: { querystring: emptyQuery } }, async () => ({ success: true, data: { ok: true } }));
    app.get('/api/v2/approvals', { config: { permission: PERMISSIONS.EVENTS_READ }, schema: { querystring: emptyQuery } }, async () => ({ success: true, data: { ok: true } }));
    try {
      // 浏览器页面导航（Accept: text/html）：302 到 /login?next=<encodeURIComponent(原 url)> + Cache-Control: no-store
      const html = await app.inject({ method: 'GET', url: '/approvals?type=all', headers: { accept: 'text/html,application/xhtml+xml' } });
      expect(html.statusCode).toBe(302);
      expect(html.headers.location).toBe(`/login?next=${encodeURIComponent('/approvals?type=all')}`);
      expect(html.headers['cache-control']).toBe('no-store');
      // HEAD 页面导航同样 302 + no-store
      const head = await app.inject({ method: 'HEAD', url: '/approvals', headers: { accept: 'text/html' } });
      expect(head.statusCode).toBe(302);
      expect(head.headers.location).toBe('/login?next=%2Fapprovals');
      expect(head.headers['cache-control']).toBe('no-store');
      // sec-fetch-mode: navigate（无 Accept）同样按页面导航处理
      const navigate = await app.inject({ method: 'GET', url: '/approvals', headers: { 'sec-fetch-mode': 'navigate' } });
      expect(navigate.statusCode).toBe(302);
      expect(navigate.headers.location).toBe('/login?next=%2Fapprovals');
      // 无效会话 Cookie 的页面导航同样 302（不泄露会话状态）
      const badCookie = await app.inject({ method: 'GET', url: '/approvals', headers: { accept: 'text/html', cookie: 'session=wrong-token-aaaaaaaaaaaaaaaaaaaa' } });
      expect(badCookie.statusCode).toBe(302);
      expect(badCookie.headers.location).toBe('/login?next=%2Fapprovals');
      // GET /api/* 未登录仍 401 JSON（即使 Accept 含 text/html）
      const api = await app.inject({ method: 'GET', url: '/api/v2/approvals', headers: { accept: 'text/html' } });
      expect(api.statusCode).toBe(401);
      expect(api.json()).toMatchObject({ success: false, error: { code: 'AUTH_SESSION_INVALID' } });
      // POST 页面路由未登录仍 401（即使 Accept 含 text/html）
      const post = await app.inject({ method: 'POST', url: '/r', headers: { accept: 'text/html' }, payload: {} });
      expect(post.statusCode).toBe(401);
      expect(post.json()).toMatchObject({ success: false, error: { code: 'AUTH_SESSION_INVALID' } });
      // Accept: application/json 的 GET 页面路由仍 401 JSON
      const json = await app.inject({ method: 'GET', url: '/approvals', headers: { accept: 'application/json' } });
      expect(json.statusCode).toBe(401);
      expect(json.json()).toMatchObject({ success: false, error: { code: 'AUTH_SESSION_INVALID' } });
      // 无 Accept 且无 sec-fetch-mode 的 GET 仍 401
      const bare = await app.inject({ method: 'GET', url: '/approvals' });
      expect(bare.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('已登录但 mustChangePassword=true 访问页面路由仍 403 AUTH_PASSWORD_CHANGE_REQUIRED（不 302）；已登录缺权限仍 403', async () => {
    const must = principal({ mustChangePassword: true, permissions: [PERMISSIONS.EVENTS_READ] });
    const blocked = await makeGuardApp(fakeAuth({ [TOKEN]: must }), PERMISSIONS.EVENTS_READ);
    try {
      const res = await blocked.inject({ method: 'GET', url: '/r', headers: { cookie: `session=${TOKEN}`, accept: 'text/html' } });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ success: false, error: { code: 'AUTH_PASSWORD_CHANGE_REQUIRED' } });
    } finally {
      await blocked.close();
    }
    const noPerm = await makeGuardApp(fakeAuth({ [TOKEN]: principal() }), PERMISSIONS.AUDIT_READ);
    try {
      const res = await noPerm.inject({ method: 'GET', url: '/r', headers: { cookie: `session=${TOKEN}`, accept: 'text/html' } });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.FORBIDDEN } });
    } finally {
      await noPerm.close();
    }
  });

  it('匿名访问受保护路由：401 AUTH_SESSION_INVALID；无效 token 同样 401', async () => {
    const app = await makeGuardApp(fakeAuth({ [TOKEN]: principal() }), PERMISSIONS.EVENTS_READ);
    try {
      const anon = await app.inject({ method: 'GET', url: '/r' });
      expect(anon.statusCode).toBe(401);
      expect(anon.json()).toMatchObject({ success: false, error: { code: 'AUTH_SESSION_INVALID' } });
      const bad = await app.inject({ method: 'GET', url: '/r', headers: { cookie: 'session=wrong-token-aaaaaaaaaaaaaaaaaaaa' } });
      expect(bad.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('已登录但缺少权限点：403 FORBIDDEN（details.requiredPermission）', async () => {
    const app = await makeGuardApp(fakeAuth({ [TOKEN]: principal() }), PERMISSIONS.AUDIT_READ);
    try {
      const res = await app.inject({ method: 'GET', url: '/r', headers: { cookie: `session=${TOKEN}` } });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.FORBIDDEN, details: { requiredPermission: PERMISSIONS.AUDIT_READ } } });
    } finally {
      await app.close();
    }
  });

  it('已登录且有权限点：放行 200', async () => {
    const app = await makeGuardApp(fakeAuth({ [TOKEN]: principal() }), PERMISSIONS.EVENTS_READ);
    try {
      const res = await app.inject({ method: 'GET', url: '/r', headers: { cookie: `session=${TOKEN}` } });
      expect(res.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('must_change_password=true：非 allowPasswordChangeRequired 路由 403 AUTH_PASSWORD_CHANGE_REQUIRED；允许路由放行', async () => {
    const must = principal({ mustChangePassword: true, permissions: [PERMISSIONS.EVENTS_READ, PERMISSIONS.AUTH_CHANGE_PASSWORD] });
    const blocked = await makeGuardApp(fakeAuth({ [TOKEN]: must }), PERMISSIONS.EVENTS_READ);
    try {
      const res = await blocked.inject({ method: 'GET', url: '/r', headers: { cookie: `session=${TOKEN}` } });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ success: false, error: { code: 'AUTH_PASSWORD_CHANGE_REQUIRED' } });
    } finally {
      await blocked.close();
    }
    const allowed = await makeGuardApp(fakeAuth({ [TOKEN]: must }), PERMISSIONS.AUTH_CHANGE_PASSWORD, { allowPasswordChangeRequired: true });
    try {
      const res = await allowed.inject({ method: 'GET', url: '/r', headers: { cookie: `session=${TOKEN}` } });
      expect(res.statusCode).toBe(200);
    } finally {
      await allowed.close();
    }
  });

  it('public 路由：匿名可访问；携带有效会话仍解析登录态；无效会话忽略', async () => {
    const app = Fastify().withTypeProvider<ZodTypeProvider>();
    app.setValidatorCompiler(validatorCompiler);
    app.setSerializerCompiler(serializerCompiler);
    await app.register(fastifyCookie);
    registerErrorHandlers(app as unknown as AppInstance);
    registerAuthGuard(app as unknown as AppInstance, { getAuthService: () => fakeAuth({ [TOKEN]: principal() }) });
    app.get('/p', { config: { permission: PUBLIC_PERMISSION }, schema: { querystring: emptyQuery } }, async (req) => {
      const { getPrincipal } = await import('../../server/shared/request-auth.js');
      const p = getPrincipal(req);
      return { success: true, data: { user: p ? p.username : null } };
    });
    try {
      expect((await app.inject({ method: 'GET', url: '/p' })).json()).toEqual({ success: true, data: { user: null } });
      expect((await app.inject({ method: 'GET', url: '/p', headers: { cookie: `session=${TOKEN}` } })).json()).toEqual({ success: true, data: { user: 'tester' } });
      expect((await app.inject({ method: 'GET', url: '/p', headers: { cookie: 'session=bogus-token-aaaaaaaaaaaaaaaaaa' } })).json()).toEqual({ success: true, data: { user: null } });
    } finally {
      await app.close();
    }
  });

  it('CSRF：写请求缺 Origin 且无 X-Requested-With → 403 AUTH_CSRF_FAILED；Origin 匹配放行；X-Requested-With 放行；csrf:false 跳过', async () => {
    const app = await makeGuardApp(fakeAuth({ [TOKEN]: principal() }), PERMISSIONS.EVENTS_READ);
    const headers = { cookie: `session=${TOKEN}` };
    try {
      const blocked = await app.inject({ method: 'POST', url: '/r', headers, payload: {} });
      expect(blocked.statusCode).toBe(403);
      expect(blocked.json()).toMatchObject({ success: false, error: { code: 'AUTH_CSRF_FAILED' } });
      const mismatch = await app.inject({ method: 'POST', url: '/r', headers: { ...headers, origin: 'http://evil.example' }, payload: {} });
      expect(mismatch.statusCode).toBe(403);
      const okOrigin = await app.inject({ method: 'POST', url: '/r', headers: { ...headers, origin: 'http://localhost:80' }, payload: {} });
      expect(okOrigin.statusCode).toBe(200);
      const okXhr = await app.inject({ method: 'POST', url: '/r', headers: { ...headers, 'x-requested-with': 'XMLHttpRequest' }, payload: {} });
      expect(okXhr.statusCode).toBe(200);
    } finally {
      await app.close();
    }
    const noCsrf = await makeGuardApp(fakeAuth({ [TOKEN]: principal() }), PERMISSIONS.EVENTS_READ, { csrf: false });
    try {
      const res = await noCsrf.inject({ method: 'POST', url: '/r', headers: { cookie: `session=${TOKEN}` }, payload: {} });
      expect(res.statusCode).toBe(200);
    } finally {
      await noCsrf.close();
    }
  });

  it('CSRF 回归：经反代带端口 Host（$http_host）与 https Origin 匹配放行；Host 丢端口 → 403 origin_mismatch', async () => {
    const app = Fastify({ trustProxy: true }).withTypeProvider<ZodTypeProvider>();
    app.setValidatorCompiler(validatorCompiler);
    app.setSerializerCompiler(serializerCompiler);
    await app.register(fastifyCookie);
    registerErrorHandlers(app as unknown as AppInstance);
    registerAuthGuard(app as unknown as AppInstance, { getAuthService: () => fakeAuth({ [TOKEN]: principal() }) });
    app.post('/r', { config: { permission: PERMISSIONS.EVENTS_READ }, schema: { querystring: emptyQuery } }, async () => ({ success: true, data: { ok: true } }));
    try {
      const base = { cookie: `session=${TOKEN}`, 'x-forwarded-proto': 'https', origin: 'https://10.200.0.30:8443' };
      const ok = await app.inject({ method: 'POST', url: '/r', headers: { ...base, host: '10.200.0.30:8443' }, payload: {} });
      expect(ok.statusCode).toBe(200);
      const lostPort = await app.inject({ method: 'POST', url: '/r', headers: { ...base, host: '10.200.0.30' }, payload: {} });
      expect(lostPort.statusCode).toBe(403);
      expect(lostPort.json()).toMatchObject({ success: false, error: { code: 'AUTH_CSRF_FAILED', details: { reason: 'origin_mismatch' } } });
    } finally {
      await app.close();
    }
  });

  it('未知路由（is404）放行给 404 处理器，不被守卫拦截为 401/403', async () => {
    const app = await makeGuardApp(fakeAuth({}), PERMISSIONS.EVENTS_READ);
    try {
      const res = await app.inject({ method: 'GET', url: '/no-such' });
      expect(res.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });
});
