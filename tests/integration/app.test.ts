import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import pg from 'pg';
import { buildApp } from '../../server/app.js';
import type { AppInstance } from '../../server/shared/types.js';
import { loadEnv } from '../../server/config/env.js';
import { createLogger } from '../../server/shared/logger.js';
import { EventBus } from '../../server/kernel/event-bus.js';
import { AuthService } from '../../server/modules/auth/service.js';
import { hashPassword } from '../../server/modules/auth/password.js';
import { SESSION_COOKIE } from '../../server/modules/auth/constants.js';

const { Pool } = pg;
let pool: pg.Pool;
let app: AppInstance;
const env = loadEnv({ ...process.env, APP_ENV: 'test', APP_DOCS_ENABLED: 'true', LOG_LEVEL: 'silent', RATE_LIMIT_MAX: '1000', AUTH_LOGIN_RATE_LIMIT_MAX: '10000' });

// 测试专用账号（集成测试夹具，bcrypt 之外的快速 scrypt 参数仅用于加速；必须满足 users_password_hash_format CHECK）
// 约束要求 scrypt$N=32768,r=8,p=1$ 前缀，因此测试夹具同样使用规范参数哈希（哈希一次复用）。
const TEST_PASSWORD = 'Test#Passw0rd!2026';
const TEST_USERS = [
  { id: 'USR-T-ADMIN', username: 'it_admin', role: 'admin' },
  { id: 'USR-T-ENG', username: 'it_engineer', role: 'engineer' },
  { id: 'USR-T-VIEW', username: 'it_viewer', role: 'viewer' },
] as const;
let testHash = '';

async function cleanupUsers(): Promise<void> {
  const ids = TEST_USERS.map((u) => u.id);
  // 会话实体的审计/outbox（entity_id = auth_sessions.id）必须先于会话删除清理，否则子查询为空、残留孤儿行
  await pool.query(
    `DELETE FROM outbox_events WHERE entity_id = ANY($1::text[]) OR entity_id IN (SELECT id FROM auth_sessions WHERE user_id = ANY($1::text[])) OR (entity = 'role' AND entity_id = ANY($2::text[]))`,
    [ids, ['admin', 'auditor', 'engineer', 'viewer']],
  );
  await pool.query(
    `DELETE FROM audit_logs WHERE actor_id = ANY($1::text[]) OR entity_id = ANY($1::text[]) OR entity_id IN (SELECT id FROM auth_sessions WHERE user_id = ANY($1::text[]))`,
    [ids],
  );
  await pool.query('DELETE FROM auth_sessions WHERE user_id = ANY($1::text[])', [ids]);
  await pool.query('DELETE FROM user_roles WHERE user_id = ANY($1::text[])', [ids]);
  await pool.query('DELETE FROM users WHERE id = ANY($1::text[])', [ids]);
}

async function seedTestUsers(): Promise<void> {
  testHash = await hashPassword(TEST_PASSWORD);
  await cleanupUsers();
  for (const u of TEST_USERS) {
    await pool.query(
      `INSERT INTO users (id, username, display_name, password_hash, must_change_password, is_active) VALUES ($1, $2, $3, $4, false, true)`,
      [u.id, u.username, u.username, testHash],
    );
    await pool.query('INSERT INTO user_roles (user_id, role_code) VALUES ($1, $2)', [u.id, u.role]);
  }
}

async function login(username: string, password = TEST_PASSWORD): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v2/auth/login',
    headers: { 'x-requested-with': 'XMLHttpRequest', origin: 'http://localhost:80' },
    payload: { username, password },
  });
  expect(res.statusCode, `login ${username}: ${res.body}`).toBe(200);
  const setCookie = res.headers['set-cookie'];
  const raw = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  const m = /session=([^;]+)/.exec(String(raw ?? ''));
  expect(m, 'login 响应缺少 session Cookie').not.toBeNull();
  return m![1]!;
}

beforeAll(async () => {
  pool = new Pool({ connectionString: process.env.DATABASE_URL as string, max: 5 });
  await seedTestUsers();
  const authService = new AuthService({ pool, env });
  app = await buildApp({ env, logger: createLogger({ level: 'silent' }), pool, authService });
  app.decorate('pg', pool);
  await app.ready();
});

afterAll(async () => {
  await app.close();
  await cleanupUsers();
  await pool.end();
});

function cspOf(headers: Record<string, unknown>): string {
  return String(headers['content-security-policy'] ?? '');
}

describe('app routes + CSP (integration)', () => {
  it('GET /api/health 返回 {success:true,data:{status:"ok",db:"ok"}}（含 DB SELECT 1）', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ success: true, data: { status: 'ok', db: 'ok' } });
  });

  it('DB 不可用时 /api/health 返回 503 + 统一失败包（不泄露堆栈/连接串）', async () => {
    const brokenPool = new Pool({ connectionString: 'postgres://medtech_v2_app:wrong@127.0.0.1:1/none', connectionTimeoutMillis: 500 });
    const brokenApp = await buildApp({ env, logger: createLogger({ level: 'silent' }), pool: brokenPool });
    brokenApp.decorate('pg', brokenPool);
    await brokenApp.ready();
    const res = await brokenApp.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(503);
    const body = res.json() as { success: boolean; error: { code: string; message: string } };
    expect(body).toMatchObject({ success: false, error: { code: 'DB_UNAVAILABLE' } });
    expect(JSON.stringify(body)).not.toContain('postgres://');
    await brokenApp.close();
    await brokenPool.end().catch(() => undefined);
  });

  it('CSP 响应头：首页（匿名 302 也带 CSP）与 API 均无 unsafe-inline / unsafe-eval，且含蓝图全部指令', async () => {
    for (const url of ['/', '/api/health', '/api/nope', '/api/v2/events']) {
      const res = await app.inject({ method: 'GET', url });
      if (url === '/') {
        expect(res.statusCode).toBe(302);
        expect(res.headers.location).toBe('/login');
      }
      const csp = cspOf(res.headers);
      expect(csp, `${url} 缺少 CSP`).not.toBe('');
      expect(csp).not.toMatch(/unsafe-inline|unsafe-eval/);
      for (const d of ["default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data: blob:", "connect-src 'self'", "font-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"]) {
        expect(csp, `${url} CSP 缺少 ${d}`).toContain(d);
      }
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(String(res.headers['x-frame-options'] ?? '')).toMatch(/DENY/i);
    }
  });

  it('登录页 HTML：无内联 <script>、无 hx-on:*、无内联 style 属性，外链脚本顺序 htmx → htmx-init → app（defer）', async () => {
    const res = await app.inject({ method: 'GET', url: '/login' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    const html = res.body;
    // 无内联 script：所有 <script> 必须有 src 且无内联内容
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    expect(scripts.length).toBeGreaterThanOrEqual(3);
    for (const [, attrs, inner] of scripts) {
      expect(attrs).toMatch(/\bsrc="\/public\//);
      expect(attrs).toMatch(/\bdefer\b/);
      expect((inner ?? '').trim()).toBe('');
    }
    // 脚本顺序：htmx.min.js → htmx-init.js → app.js
    const srcs = scripts.map((m) => /src="([^"]+)"/.exec(m[1] ?? '')?.[1]);
    expect(srcs).toEqual(['/public/htmx/htmx.min.js', '/public/js/htmx-init.js', '/public/js/app.js']);
    // 无 hx-on:*、无内联 style 属性、无内联事件处理器
    expect(html).not.toMatch(/hx-on[:a-z-]*\s*=/i);
    expect(html).not.toMatch(/\sstyle\s*=\s*"/i);
    expect(html).not.toMatch(/\son[a-z]+\s*=\s*"/i);
    expect(html).not.toMatch(/hx-vals\s*=\s*['"]js:/i);
    // 登录页：纯登录卡片（无应用外壳/无系统状态页内容）
    expect(html).toContain('MEDTECH OS v2');
    expect(html).toContain('<h1 id="login-title">登录 MEDTECH OS v2</h1>');
    expect(html).not.toContain('当前未登录');
    expect(html).not.toContain('运行正常');
  });

  it('首页登录态：匿名 302 到 /login（no-store、不渲染首页）；带有效会话显示工作台（已登录用户名/我的待办/我发起的/模块入口/折叠系统状态）', async () => {
    const anon = await app.inject({ method: 'GET', url: '/' });
    expect(anon.statusCode).toBe(302);
    expect(anon.headers.location).toBe('/login');
    expect(anon.headers['cache-control']).toBe('no-store');
    expect(anon.body).not.toContain('我的待办');
    expect(anon.body).not.toContain('系统状态');
    expect(anon.body).not.toContain('当前未登录');
    const token = await login('it_viewer');
    const authed = await app.inject({ method: 'GET', url: '/', headers: { cookie: `${SESSION_COOKIE}=${token}` } });
    expect(authed.statusCode).toBe(200);
    expect(authed.body).toContain('<h1 id="home-title">工作台</h1>');
    // 顶栏标题与 <title> 同为「工作台」（与 h1 一致；MEDTECH OS v2 仍由侧栏品牌/页脚保留）
    expect(authed.body).toContain('<p class="topbar-title">工作台</p>');
    expect(authed.body).toContain('<title>工作台</title>');
    expect(authed.body).toContain('MEDTECH OS v2');
    expect(authed.body).toContain('已登录');
    expect(authed.body).toContain('it_viewer');
    // 工作台内容：我的待办（viewer 无待办 → 空态）/ 我发起的 / 模块入口 / 折叠系统状态
    expect(authed.body).toContain('我的待办');
    expect(authed.body).toContain('暂无待办');
    expect(authed.body).toContain('我发起的');
    expect(authed.body).toContain('暂无发起的申请');
    expect(authed.body).toContain('模块入口');
    expect(authed.body).toContain('href="/approvals"');
    expect(authed.body).toContain('href="/api/health"');
    expect(authed.body).toContain('href="/api/v2/docs"');
    // viewer 无 approval:create：不展示“发起申请”入口
    expect(authed.body).not.toContain('href="/approvals/new"');
    expect(authed.body).toMatch(/<details[^>]*>[\s\S]*<summary>系统状态<\/summary>/);
    expect(authed.body).toContain('运行正常');
    expect(authed.headers['cache-control']).toBe('no-store');
  });

  it('静态资源：htmx.min.js 为 1.9.12 原版（未改源码），htmx-init.js 含 allowEval=false / allowScriptTags=false', async () => {
    const htmx = await app.inject({ method: 'GET', url: '/public/htmx/htmx.min.js' });
    expect(htmx.statusCode).toBe(200);
    expect(htmx.body.length).toBe(48101);
    const init = await app.inject({ method: 'GET', url: '/public/js/htmx-init.js' });
    expect(init.statusCode).toBe(200);
    expect(init.body).toContain('htmx.config.allowEval = false');
    expect(init.body).toContain('htmx.config.allowScriptTags = false');
    expect(init.body).toContain('htmx.config.selfRequestsOnly = true');
    const css = await app.inject({ method: 'GET', url: '/public/css/tokens.css' });
    expect(css.statusCode).toBe(200);
    expect(css.headers['content-type']).toContain('text/css');
  });

  it('未知字段拒绝：首页/事件流 query 传入未知参数返回 400 VALIDATION_ERROR', async () => {
    const home = await app.inject({ method: 'GET', url: '/?unknown=1' });
    expect(home.statusCode).toBe(400);
    expect(home.json()).toMatchObject({ success: false, error: { code: 'VALIDATION_ERROR' } });
    const token = await login('it_viewer');
    const events = await app.inject({ method: 'GET', url: '/api/v2/events?foo=bar', headers: { cookie: `${SESSION_COOKIE}=${token}` } });
    expect(events.statusCode).toBe(400);
  });

  it('404：/api/* 返回统一失败包；页面返回纯文本', async () => {
    const api = await app.inject({ method: 'GET', url: '/api/v2/unknown' });
    expect(api.statusCode).toBe(404);
    expect(api.json()).toMatchObject({ success: false, error: { code: 'NOT_FOUND' } });
    const page = await app.inject({ method: 'GET', url: '/no-such-page' });
    expect(page.statusCode).toBe(404);
    expect(page.body).toBe('404 Not Found');
  });

  it('OpenAPI 3.1 文档由 @fastify/swagger 生成（/api/v2/docs/json 与 /api/v2/docs/）', async () => {
    const doc = await app.inject({ method: 'GET', url: '/api/v2/docs/json' });
    expect(doc.statusCode).toBe(200);
    const spec = doc.json() as { openapi: string; paths: Record<string, unknown> };
    expect(spec.openapi).toBe('3.1.0');
    expect(Object.keys(spec.paths)).toEqual(expect.arrayContaining(['/api/health', '/api/v2/events', '/api/v2/auth/login', '/api/v2/auth/me', '/api/v2/roles']));
    const ui = await app.inject({ method: 'GET', url: '/api/v2/docs/' });
    expect(ui.statusCode).toBe(200);
    expect(ui.headers['content-type']).toContain('text/html');
  });

  it('SSE /api/v2/events：无 Cookie 401 AUTH_SESSION_INVALID；带有效会话返回 text/event-stream 且支持事件推送与 Last-Event-ID', async () => {
    const unauth = await app.inject({ method: 'GET', url: '/api/v2/events' });
    expect(unauth.statusCode).toBe(401);
    expect(unauth.json()).toMatchObject({ success: false, error: { code: 'AUTH_SESSION_INVALID' } });

    const token = await login('it_viewer');
    const bus = new EventBus({ maxConnections: 10 });
    bus.publish({ entity: 'equipment', id: 'EQ-1', version: 1, type: 'equipment.updated' });
    const eventsApp = await buildApp({ env, logger: createLogger({ level: 'silent' }), eventBus: bus, pool });
    eventsApp.decorate('pg', pool);
    await eventsApp.ready();

    const address = await eventsApp.listen({ port: 0, host: '127.0.0.1' });
    try {
      // 使用原生 http 读取流更稳定
      const http = await import('node:http');
      const received = await new Promise<{ status: number; contentType: string; chunk: string }>((resolve, reject) => {
        const req = http.get(`${address}/api/v2/events`, { headers: { cookie: `${SESSION_COOKIE}=${token}`, 'last-event-id': '0' } }, (r) => {
          let buf = '';
          r.on('data', (c: Buffer) => {
            buf += c.toString('utf8');
            if (buf.includes('equipment.updated')) {
              req.destroy();
              resolve({ status: r.statusCode ?? 0, contentType: String(r.headers['content-type']), chunk: buf });
            }
          });
          r.on('end', () => resolve({ status: r.statusCode ?? 0, contentType: String(r.headers['content-type']), chunk: buf }));
        });
        req.on('error', (e) => { if ((e as { code?: string }).code === 'ECONNRESET') return; reject(e); });
        setTimeout(() => { req.destroy(); resolve({ status: 0, contentType: '', chunk: '' }); }, 1500).unref();
      });
      expect(received.status).toBe(200);
      expect(received.contentType).toContain('text/event-stream');
      expect(received.chunk).toContain('id: 1');
      expect(received.chunk).toContain('data: {"entity":"equipment","id":"EQ-1","version":1,"type":"equipment.updated"}');

      // 实时推送：发布新事件应到达已连接客户端
      const live = await new Promise<string>((resolve, reject) => {
        const req = http.get(`${address}/api/v2/events`, { headers: { cookie: `${SESSION_COOKIE}=${token}` } }, (r) => {
          let buf = '';
          r.on('data', (c: Buffer) => {
            buf += c.toString('utf8');
            if (buf.includes('equipment.updated')) { req.destroy(); resolve(buf); }
          });
        });
        req.on('error', (e) => { if ((e as { code?: string }).code === 'ECONNRESET') return; reject(e); });
        setTimeout(() => { bus.publish({ entity: 'workorder', id: 'WO-9', version: 4, type: 'equipment.updated' }); }, 120);
        setTimeout(() => { req.destroy(); resolve('timeout'); }, 2000).unref();
      });
      expect(live).toContain('"entity":"workorder","id":"WO-9","version":4');
      expect(live).not.toMatch(/phone|amount|password/);
    } finally {
      await eventsApp.close();
    }
  });
});
