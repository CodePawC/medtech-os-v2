import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHarness, login, authHeaders, sessionCookie, type TestHarness } from './auth-fixture.js';
import { PERMISSION_MATRIX, type Subject } from '../helpers/permission-matrix.js';
import { ROLE_PERMISSION_SEED } from '../../server/shared/rbac.js';
import { SESSION_COOKIE } from '../../server/modules/auth/constants.js';
import { sha256Hex } from '../../server/shared/hash.js';
import {
  ROLE_USER,
  concretePath,
  payloadFor,
  SKIP_ALLOW,
  headersFor,
} from './rbac-matrix-probes.js';
import { NEGOTIATION_SKIP_ALLOW, negotiationConcretePath, negotiationProbePayload } from './rbac-matrix-negotiation.js';
import { LIFECYCLE_SKIP_ALLOW, lifecycleConcretePath, lifecycleProbePayload } from './rbac-matrix-lifecycle.js';
import { USERS_SKIP_ALLOW, usersConcretePath, usersProbePayload } from './users-matrix-probe.js';

let h: TestHarness;

beforeAll(async () => {
  h = await createHarness();
});

afterAll(async () => {
  await h.close();
});

describe('RBAC 权限矩阵集成（每接口 × 每角色：匿名页面 302 / 匿名 API 401 / 缺权限 403 / 允许通过鉴权）', () => {
  it('匿名：非 public 的 SSR 页面 GET（非 /api/）带 Accept: text/html → 302 到 /login?next=… + no-store；非 public 的 API/POST 路由一律 401 AUTH_SESSION_INVALID；public 路由可访问（非 401/403）', async () => {
    for (const ep of PERMISSION_MATRIX) {
      if (ep.expected.anonymous === 'allow') continue;
      if (ep.method === 'GET' && ep.path === '/api/v2/events') continue; // SSE 在下方单独验证
      const url = lifecycleConcretePath(ep.path) ?? negotiationConcretePath(ep.path) ?? usersConcretePath(ep.path) ?? concretePath(ep.path, null);
      const isSsrPageGet = ep.method === 'GET' && !ep.path.startsWith('/api/');
      const headers = isSsrPageGet ? { ...headersFor(ep.method, ep.path, null), accept: 'text/html' } : headersFor(ep.method, ep.path, null);
      const probe = lifecycleProbePayload(ep.method, ep.path, null) ?? negotiationProbePayload(ep.method, ep.path, null) ?? usersProbePayload(ep.method, ep.path, null) ?? payloadFor(ep.method, ep.path, null);
      const res = await h.app.inject({ method: ep.method, url, headers, payload: probe as never });
      if (isSsrPageGet) {
        expect(res.statusCode, `${ep.method} ${ep.path}`).toBe(302);
        expect(res.headers.location, `${ep.method} ${ep.path}`).toBe(`/login?next=${encodeURIComponent(url)}`);
        expect(res.headers['cache-control'], `${ep.method} ${ep.path}`).toBe('no-store');
      } else {
        expect(res.statusCode, `${ep.method} ${ep.path}`).toBe(401);
        expect(res.json(), `${ep.method} ${ep.path}`).toMatchObject({ success: false, error: { code: 'AUTH_SESSION_INVALID' } });
      }
    }
    for (const ep of PERMISSION_MATRIX.filter((e) => e.expected.anonymous === 'allow')) {
      if (ep.path === '/api/v2/events' || ep.path === '/login') continue; // 登录表单 POST 单独在 auth 集成测试验证
      const probe = lifecycleProbePayload(ep.method, ep.path, null) ?? negotiationProbePayload(ep.method, ep.path, null) ?? usersProbePayload(ep.method, ep.path, null) ?? payloadFor(ep.method, ep.path, null);
      const res = await h.app.inject({ method: ep.method, url: lifecycleConcretePath(ep.path) ?? negotiationConcretePath(ep.path) ?? usersConcretePath(ep.path) ?? concretePath(ep.path, null), headers: headersFor(ep.method, ep.path, null), payload: probe as never });
      expect([401, 403], `${ep.method} ${ep.path} -> ${res.statusCode} ${res.body}`).not.toContain(res.statusCode);
    }
  });

  it('已登录各角色：矩阵期望 deny 的路由返回 403 FORBIDDEN（details.requiredPermission）', async () => {
    const tokens: Record<string, string> = {};
    for (const role of Object.keys(ROLE_USER)) tokens[role] = await login(h.app, ROLE_USER[role]!);
    for (const role of Object.keys(ROLE_USER)) {
      for (const ep of PERMISSION_MATRIX) {
        if (ep.expected[role as Subject] !== 'deny') continue;
        if (ep.method === 'GET' && ep.path === '/api/v2/events') continue;
        const res = await h.app.inject({
          method: ep.method,
          url: lifecycleConcretePath(ep.path) ?? negotiationConcretePath(ep.path) ?? usersConcretePath(ep.path) ?? concretePath(ep.path, role),
          headers: headersFor(ep.method, ep.path, tokens[role]!),
          payload: (lifecycleProbePayload(ep.method, ep.path, role) ?? negotiationProbePayload(ep.method, ep.path, role) ?? usersProbePayload(ep.method, ep.path, role) ?? payloadFor(ep.method, ep.path, role)) as never,
        });
        expect(res.statusCode, `${role} ${ep.method} ${ep.path}`).toBe(403);
        expect(res.json(), `${role} ${ep.method} ${ep.path}`).toMatchObject({ success: false, error: { code: 'FORBIDDEN', details: { requiredPermission: ep.permission } } });
      }
    }
  });

  it('已登录各角色：矩阵期望 allow 的路由通过鉴权（非 401/403；角色权限写路由写入当前种子集合，幂等）', async () => {
    const tokens: Record<string, string> = {};
    for (const role of Object.keys(ROLE_USER)) tokens[role] = await login(h.app, ROLE_USER[role]!);
    for (const role of Object.keys(ROLE_USER)) {
      for (const ep of PERMISSION_MATRIX) {
        if (ep.expected[role as Subject] !== 'allow') continue;
        if (ep.method === 'GET' && ep.path === '/api/v2/events') continue;
        if (SKIP_ALLOW.has(`${ep.method} ${ep.path}`)) continue;
        if (NEGOTIATION_SKIP_ALLOW.includes(`${ep.method} ${ep.path}`)) continue;
        if (LIFECYCLE_SKIP_ALLOW.includes(`${ep.method} ${ep.path}`)) continue;
        if (USERS_SKIP_ALLOW.includes(`${ep.method} ${ep.path}`)) continue;
        const payload = ep.path === '/api/v2/roles/:code/permissions' ? { permissions: [...ROLE_PERMISSION_SEED.viewer] } : (lifecycleProbePayload(ep.method, ep.path, role) ?? negotiationProbePayload(ep.method, ep.path, role) ?? usersProbePayload(ep.method, ep.path, role) ?? payloadFor(ep.method, ep.path, role));
        const res = await h.app.inject({
          method: ep.method,
          url: lifecycleConcretePath(ep.path) ?? negotiationConcretePath(ep.path) ?? usersConcretePath(ep.path) ?? concretePath(ep.path, role),
          headers: headersFor(ep.method, ep.path, tokens[role]!),
          payload: payload as never,
        });
        expect([401, 403], `${role} ${ep.method} ${ep.path} -> ${res.statusCode} ${res.body}`).not.toContain(res.statusCode);
        if (res.statusCode >= 500) throw new Error(`${role} ${ep.method} ${ep.path} -> ${res.statusCode} ${res.body}`);
      }
    }
  });

  it('SSE /api/v2/events：匿名 401；viewer 有 events:read 放行 200（text/event-stream）', async () => {
    const anon = await h.app.inject({ method: 'GET', url: '/api/v2/events' });
    expect(anon.statusCode).toBe(401);
    const token = await login(h.app, 'it_viewer');
    // 真实 HTTP 监听：SSE 长连接会 hijack 响应，inject 会等待连接关闭，故用 http.get 读取首包后立即销毁。
    const address = await h.app.listen({ port: 0, host: '127.0.0.1' });
    let first: { status: number; contentType: string; chunk: string; destroy: () => void } | null = null;
    try {
      const http = await import('node:http');
      first = await new Promise<{ status: number; contentType: string; chunk: string; destroy: () => void }>((resolve, reject) => {
        const req = http.get(`${address}/api/v2/events`, { headers: { cookie: `${SESSION_COOKIE}=${token}` } }, (r) => {
          r.once('data', (c: Buffer) => resolve({ status: r.statusCode ?? 0, contentType: String(r.headers['content-type'] ?? ''), chunk: c.toString('utf8'), destroy: () => { req.destroy(); r.destroy(); } }));
        });
        req.on('error', reject);
      });
      expect(first.status).toBe(200);
      expect(first.contentType).toContain('text/event-stream');
      expect(first.chunk).toContain(': connected');
    } finally {
      first?.destroy();
    }
  });

  it('登录接口幂等键不重放：同 Idempotency-Key 两次登录各自创建独立会话（token 明文绝不入 idempotency_keys）', async () => {
    const idem = `it-login-${Date.now()}`;
    const hdr = { 'x-requested-with': 'XMLHttpRequest', origin: 'http://localhost:80', 'idempotency-key': idem };
    const payload = { username: 'it_engineer', password: 'Test#Passw0rd!2026' };
    const a = await h.app.inject({ method: 'POST', url: '/api/v2/auth/login', headers: hdr, payload });
    const b = await h.app.inject({ method: 'POST', url: '/api/v2/auth/login', headers: hdr, payload });
    expect(a.statusCode).toBe(200);
    expect(b.statusCode).toBe(200);
    const ta = /session=([^;]+)/.exec(String(a.headers['set-cookie'] ?? ''))![1]!;
    const tb = /session=([^;]+)/.exec(String(b.headers['set-cookie'] ?? ''))![1]!;
    expect(ta).not.toBe(tb);
    expect((await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: sessionCookie(ta) })).statusCode).toBe(200);
    expect((await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: sessionCookie(tb) })).statusCode).toBe(200);
    const keys = await h.pool.query(`SELECT count(*)::int AS c FROM idempotency_keys WHERE key = $1`, [sha256Hex(`auth.login:${idem}`)]);
    expect(keys.rows[0].c).toBe(0);
    const leaked = await h.pool.query(`SELECT count(*)::int AS c FROM idempotency_keys WHERE result_body::text LIKE $1 OR result_body::text LIKE $2`, [`%${ta}%`, `%${tb}%`]);
    expect(leaked.rows[0].c).toBe(0);
  });

  it('角色权限变更实时生效（不缓存整文档）：移除 viewer 的 auth:profile:read 后下一次请求 403；恢复后 200', async () => {
    const admin = await login(h.app, 'it_admin');
    const viewer = await login(h.app, 'it_viewer');
    expect((await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: sessionCookie(viewer) })).statusCode).toBe(200);
    const viewerPerms = ROLE_PERMISSION_SEED.viewer.filter((p) => p !== 'auth:profile:read');
    const put = await h.app.inject({ method: 'PUT', url: '/api/v2/roles/viewer/permissions', headers: authHeaders(admin), payload: { permissions: viewerPerms } });
    expect(put.statusCode).toBe(200);
    const denied = await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: sessionCookie(viewer) });
    expect(denied.statusCode).toBe(403);
    expect(denied.json()).toMatchObject({ success: false, error: { code: 'FORBIDDEN', details: { requiredPermission: 'auth:profile:read' } } });
    const restore = await h.app.inject({ method: 'PUT', url: '/api/v2/roles/viewer/permissions', headers: authHeaders(admin), payload: { permissions: [...ROLE_PERMISSION_SEED.viewer] } });
    expect(restore.statusCode).toBe(200);
    expect((await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: sessionCookie(viewer) })).statusCode).toBe(200);
  });

  it('auditor 只读可见性：用户列表返回全部用户 + 真实 total；可查看任意用户详情；写角色 403', async () => {
    const auditor = await login(h.app, 'it_auditor');
    const list = await h.app.inject({ method: 'GET', url: '/api/v2/users?page=1&pageSize=100', headers: sessionCookie(auditor) });
    expect(list.statusCode).toBe(200);
    const body = list.json() as { data: { users: Array<{ id: string }> }; meta: { total: number } };
    const ids = body.data.users.map((u) => u.id);
    expect(ids).toEqual(expect.arrayContaining(['USR-T-ADMIN', 'USR-T-AUD', 'USR-T-ENG', 'USR-T-VIEW', 'USR-0001']));
    expect(body.meta.total).toBeGreaterThanOrEqual(5);
    expect(JSON.stringify(body)).not.toContain('password_hash');
    expect(JSON.stringify(body)).not.toContain('scrypt$');
    const detail = await h.app.inject({ method: 'GET', url: '/api/v2/users/USR-T-ENG', headers: sessionCookie(auditor) });
    expect(detail.statusCode).toBe(200);
    expect((detail.json() as { data: { user: { id: string; roles: string[] } } }).data.user).toMatchObject({ id: 'USR-T-ENG', roles: ['engineer'] });
    const missing = await h.app.inject({ method: 'GET', url: '/api/v2/users/USR-NOPE', headers: sessionCookie(auditor) });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ success: false, error: { code: 'AUTH_USER_NOT_FOUND' } });
    const write = await h.app.inject({ method: 'PUT', url: '/api/v2/users/USR-T-ENG/roles', headers: authHeaders(auditor), payload: { roles: ['admin'] } });
    expect(write.statusCode).toBe(403);
  });
});
