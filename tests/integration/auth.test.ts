import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  createHarness,
  rawLogin,
  login,
  authHeaders,
  sessionCookie,
  TEST_PASSWORD,
  IT_ENV_SOURCE,
  type TestHarness,
} from './auth-fixture.js';
import { buildApp } from '../../server/app.js';
import { loadEnv } from '../../server/config/env.js';
import { createLogger } from '../../server/shared/logger.js';
import { SESSION_COOKIE } from '../../server/modules/auth/constants.js';
import { sha256Hex } from '../../server/shared/hash.js';
import { ROLE_PERMISSION_SEED } from '../../server/shared/rbac.js';

let h: TestHarness;

beforeAll(async () => {
  h = await createHarness();
});

afterAll(async () => {
  await h.close();
});

describe('auth 集成：登录 / Cookie / 会话 / 锁定 / CSRF / 登出 / 轮换', () => {
  it('登录成功：200 + Cookie HttpOnly; Secure; SameSite=Lax; Path=/ + 会话落 auth_sessions（仅存 token hash）+ 审计/outbox 同事务', async () => {
    const res = await rawLogin(h.app, 'it_admin', { origin: 'http://localhost:80' });
    expect(res.statusCode).toBe(200);
    expect(res.setCookie).toContain('session=');
    expect(res.setCookie).toMatch(/HttpOnly/i);
    expect(res.setCookie).toMatch(/Secure/i);
    expect(res.setCookie).toMatch(/SameSite=Lax/i);
    expect(res.setCookie).toMatch(/Path=\//i);
    expect(res.setCookie).toMatch(/Max-Age=\d+/i);
    const body = res.body as { success: boolean; data: { user: Record<string, unknown>; expiresAt: string } };
    expect(body.success).toBe(true);
    expect(body.data.user).toMatchObject({ id: 'USR-T-ADMIN', username: 'it_admin', roles: ['admin'], mustChangePassword: false, isActive: true });
    expect(body.data.user).not.toHaveProperty('passwordHash');
    expect(JSON.stringify(body)).not.toContain('scrypt$');
    expect(JSON.stringify(body)).not.toContain(TEST_PASSWORD);

    // auth_sessions：按 token hash 可查，明文 token 不落库
    const hash = sha256Hex(res.token);
    const s = await h.pool.query('SELECT id, user_id, token_hash, ip_address, user_agent, revoked_at, rotated_from, expires_at FROM auth_sessions WHERE token_hash = $1', [hash]);
    expect(s.rowCount).toBe(1);
    expect(s.rows[0].user_id).toBe('USR-T-ADMIN');
    expect(s.rows[0].revoked_at).toBeNull();
    expect(s.rows[0].rotated_from).toBeNull();
    expect(s.rows[0].token_hash).not.toBe(res.token);
    const leaked = await h.pool.query('SELECT count(*)::int AS c FROM auth_sessions WHERE token_hash = $1 OR id = $1', [res.token]);
    expect(leaked.rows[0].c).toBe(0);

    // 审计 + outbox 同事务
    const sessionId = s.rows[0].id as string;
    const audit = await h.pool.query(`SELECT action, entity, entity_id, actor_id, actor_role, ip_address FROM audit_logs WHERE action = 'auth.login' AND entity_id = $1`, [sessionId]);
    expect(audit.rowCount).toBe(1);
    expect(audit.rows[0]).toMatchObject({ entity: 'auth_session', actor_id: 'USR-T-ADMIN', actor_role: 'admin' });
    const outbox = await h.pool.query(`SELECT event_type, entity, entity_id, entity_version FROM outbox_events WHERE entity_id = $1`, [sessionId]);
    expect(outbox.rows[0]).toMatchObject({ event_type: 'auth.session.created', entity: 'auth_session', entity_version: 1 });
    const u = await h.pool.query('SELECT last_login_at, failed_login_count FROM users WHERE id = $1', ['USR-T-ADMIN']);
    expect(u.rows[0].last_login_at).not.toBeNull();
    expect(u.rows[0].failed_login_count).toBe(0);
  });

  it('GET /api/v2/auth/me：带会话 200 返回本人信息与权限点；无 Cookie/无效 Cookie 401 AUTH_SESSION_INVALID', async () => {
    const token = await login(h.app, 'it_auditor');
    const me = await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: sessionCookie(token) });
    expect(me.statusCode).toBe(200);
    const body = me.json() as { data: { user: { username: string; roles: string[]; permissions: string[]; mustChangePassword: boolean } } };
    expect(body.data.user.username).toBe('it_auditor');
    expect(body.data.user.roles).toEqual(['auditor']);
    expect(body.data.user.permissions).toEqual([...ROLE_PERMISSION_SEED.auditor].sort());
    expect(body.data.user.mustChangePassword).toBe(false);
    expect(JSON.stringify(body)).not.toContain('passwordHash');

    const anon = await h.app.inject({ method: 'GET', url: '/api/v2/auth/me' });
    expect(anon.statusCode).toBe(401);
    expect(anon.json()).toMatchObject({ success: false, error: { code: 'AUTH_SESSION_INVALID' } });
    const bogus = await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: sessionCookie('not-a-real-token-aaaaaaaaaaaaaaaaaaaa') });
    expect(bogus.statusCode).toBe(401);
  });

  it('错误口令：401 AUTH_INVALID_CREDENTIALS（details 不返回 remainingAttempts）+ 失败审计；未知用户同样 401 不区分', async () => {
    const before = await h.pool.query(`SELECT count(*)::int AS c FROM audit_logs WHERE action = 'auth.login.failed' AND entity_id = 'USR-T-ENG'`);
    const r1 = await rawLogin(h.app, 'it_engineer', { password: 'Wrong#Passw0rd!2026' });
    expect(r1.statusCode).toBe(401);
    expect(r1.body).toMatchObject({ success: false, error: { code: 'AUTH_INVALID_CREDENTIALS' } });
    expect(JSON.stringify(r1.body)).not.toContain('remainingAttempts');
    expect((r1.body as { error: { details?: Record<string, unknown> } }).error.details?.remainingAttempts).toBeUndefined();
    expect(r1.setCookie).toBe('');
    const r2 = await rawLogin(h.app, 'it_engineer', { password: 'Wrong#Passw0rd!2026' });
    expect(r2.statusCode).toBe(401);
    expect(r2.body).toMatchObject({ success: false, error: { code: 'AUTH_INVALID_CREDENTIALS' } });
    expect(JSON.stringify(r2.body)).not.toContain('remainingAttempts');
    const unknown = await rawLogin(h.app, 'no_such_user', { password: 'Wrong#Passw0rd!2026' });
    expect(unknown.statusCode).toBe(401);
    expect(unknown.body).toMatchObject({ success: false, error: { code: 'AUTH_INVALID_CREDENTIALS' } });
    expect(JSON.stringify(unknown.body)).not.toContain('remainingAttempts');
    const after = await h.pool.query(`SELECT count(*)::int AS c FROM audit_logs WHERE action = 'auth.login.failed' AND entity_id = 'USR-T-ENG'`);
    expect(after.rows[0].c).toBe(before.rows[0].c + 2);
    const user = await h.pool.query('SELECT failed_login_count FROM users WHERE id = $1', ['USR-T-ENG']);
    expect(user.rows[0].failed_login_count).toBe(2);
    // 登录成功清零
    await login(h.app, 'it_engineer');
    const reset = await h.pool.query('SELECT failed_login_count FROM users WHERE id = $1', ['USR-T-ENG']);
    expect(reset.rows[0].failed_login_count).toBe(0);
  });

  it('登录失败锁定：连续失败达到阈值返回 429 AUTH_ACCOUNT_LOCKED + details.retryAfterMs；锁定期内正确口令也 429', async () => {
    // 专用账号（避免进程内锁定计数影响其他用例）
    const { getTestHash } = await import('./auth-fixture.js');
    const id = 'USR-T-LOCK';
    await h.pool.query('DELETE FROM auth_sessions WHERE user_id = $1', [id]);
    await h.pool.query('DELETE FROM user_roles WHERE user_id = $1', [id]);
    await h.pool.query('DELETE FROM users WHERE id = $1', [id]);
    await h.pool.query(`INSERT INTO users (id, username, display_name, password_hash, must_change_password, is_active) VALUES ($1, 'it_lock', 'it_lock', $2, false, true)`, [id, await getTestHash()]);
    await h.pool.query(`INSERT INTO user_roles (user_id, role_code) VALUES ($1, 'viewer')`, [id]);
    try {
      for (let i = 0; i < 4; i += 1) {
        const r = await rawLogin(h.app, 'it_lock', { password: 'Wrong#Passw0rd!2026' });
        expect(r.statusCode).toBe(401);
      }
      const fifth = await rawLogin(h.app, 'it_lock', { password: 'Wrong#Passw0rd!2026' });
      expect(fifth.statusCode).toBe(429);
      expect(fifth.body).toMatchObject({ success: false, error: { code: 'AUTH_ACCOUNT_LOCKED', details: { retryAfterMs: expect.any(Number) } } });
      expect(JSON.stringify(fifth.body)).not.toContain('remainingAttempts');
      const locked = await rawLogin(h.app, 'it_lock');
      expect(locked.statusCode).toBe(429);
      expect(locked.body).toMatchObject({ success: false, error: { code: 'AUTH_ACCOUNT_LOCKED' } });
      expect(JSON.stringify(locked.body)).not.toContain('remainingAttempts');
      const row = await h.pool.query('SELECT failed_login_count, locked_until FROM users WHERE id = $1', [id]);
      expect(row.rows[0].locked_until).not.toBeNull();
      const audit = await h.pool.query(`SELECT count(*)::int AS c FROM audit_logs WHERE action = 'auth.login.failed' AND entity_id = $1`, [id]);
      expect(audit.rows[0].c).toBe(5);
    } finally {
      await h.pool.query('DELETE FROM outbox_events WHERE entity_id = $1 OR entity_id IN (SELECT id FROM auth_sessions WHERE user_id = $1)', [id]);
      await h.pool.query('DELETE FROM audit_logs WHERE actor_id = $1 OR entity_id = $1 OR entity_id IN (SELECT id FROM auth_sessions WHERE user_id = $1)', [id]);
      await h.pool.query('DELETE FROM auth_sessions WHERE user_id = $1', [id]);
      await h.pool.query('DELETE FROM user_roles WHERE user_id = $1', [id]);
      await h.pool.query('DELETE FROM users WHERE id = $1', [id]);
    }
  });

  it('CSRF：写请求缺 Origin 且无 X-Requested-With → 403 AUTH_CSRF_FAILED；Origin 不匹配 → 403；Origin 匹配或 X-Requested-With 放行', async () => {
    const token = await login(h.app, 'it_engineer');
    const base = { cookie: `${SESSION_COOKIE}=${token}` };
    const noOrigin = await h.app.inject({ method: 'POST', url: '/api/v2/auth/logout', headers: base });
    expect(noOrigin.statusCode).toBe(403);
    expect(noOrigin.json()).toMatchObject({ success: false, error: { code: 'AUTH_CSRF_FAILED', details: { reason: 'missing_origin_and_header' } } });
    const badOrigin = await h.app.inject({ method: 'POST', url: '/api/v2/auth/logout', headers: { ...base, origin: 'http://evil.example' } });
    expect(badOrigin.statusCode).toBe(403);
    expect(badOrigin.json()).toMatchObject({ success: false, error: { code: 'AUTH_CSRF_FAILED', details: { reason: 'origin_mismatch' } } });
    const nullOrigin = await h.app.inject({ method: 'POST', url: '/api/v2/auth/logout', headers: { ...base, origin: 'null' } });
    expect(nullOrigin.statusCode).toBe(403);
    expect(nullOrigin.json()).toMatchObject({ success: false, error: { code: 'AUTH_CSRF_FAILED' } });
    const okXhr = await h.app.inject({ method: 'POST', url: '/api/v2/auth/logout', headers: { ...base, 'x-requested-with': 'XMLHttpRequest' } });
    expect(okXhr.statusCode).toBe(200);
  });

  it('登录 CSRF：POST /api/v2/auth/login 与 POST /login 统一走 verifyCsrf（缺头/恶意 Origin/Origin:null → 403 AUTH_CSRF_FAILED；同源 Origin 或 X-Requested-With 放行）', async () => {
    // API 登录：无 Origin 且无 X-Requested-With → 403，且不消耗登录计数/不返回 401
    const apiNoCsrf = await h.app.inject({ method: 'POST', url: '/api/v2/auth/login', payload: { username: 'it_admin', password: TEST_PASSWORD } });
    expect(apiNoCsrf.statusCode).toBe(403);
    expect(apiNoCsrf.json()).toMatchObject({ success: false, error: { code: 'AUTH_CSRF_FAILED', details: { reason: 'missing_origin_and_header' } } });
    const apiBadOrigin = await h.app.inject({ method: 'POST', url: '/api/v2/auth/login', headers: { origin: 'http://evil.example' }, payload: { username: 'it_admin', password: TEST_PASSWORD } });
    expect(apiBadOrigin.statusCode).toBe(403);
    expect(apiBadOrigin.json()).toMatchObject({ success: false, error: { code: 'AUTH_CSRF_FAILED', details: { reason: 'origin_mismatch' } } });
    const apiNullOrigin = await h.app.inject({ method: 'POST', url: '/api/v2/auth/login', headers: { origin: 'null' }, payload: { username: 'it_admin', password: TEST_PASSWORD } });
    expect(apiNullOrigin.statusCode).toBe(403);
    expect(apiNullOrigin.json()).toMatchObject({ success: false, error: { code: 'AUTH_CSRF_FAILED', details: { reason: 'origin_invalid' } } });
    const apiXhr = await h.app.inject({ method: 'POST', url: '/api/v2/auth/login', headers: { 'x-requested-with': 'XMLHttpRequest' }, payload: { username: 'it_admin', password: TEST_PASSWORD } });
    expect(apiXhr.statusCode).toBe(200);
    const apiOrigin = await h.app.inject({ method: 'POST', url: '/api/v2/auth/login', headers: { origin: 'http://localhost:80' }, payload: { username: 'it_admin', password: TEST_PASSWORD } });
    expect(apiOrigin.statusCode).toBe(200);

    // SSR 登录表单：同样受 CSRF 保护
    const form = { 'content-type': 'application/x-www-form-urlencoded' };
    const ssrNoCsrf = await h.app.inject({ method: 'POST', url: '/login', headers: form, payload: 'username=it_admin&password=x' });
    expect(ssrNoCsrf.statusCode).toBe(403);
    expect(ssrNoCsrf.json()).toMatchObject({ success: false, error: { code: 'AUTH_CSRF_FAILED', details: { reason: 'missing_origin_and_header' } } });
    const ssrBadOrigin = await h.app.inject({ method: 'POST', url: '/login', headers: { ...form, origin: 'http://evil.example' }, payload: 'username=it_admin&password=x' });
    expect(ssrBadOrigin.statusCode).toBe(403);
    expect(ssrBadOrigin.json()).toMatchObject({ success: false, error: { code: 'AUTH_CSRF_FAILED', details: { reason: 'origin_mismatch' } } });
    const ssrOrigin = await h.app.inject({ method: 'POST', url: '/login', headers: { ...form, origin: 'http://localhost:80' }, payload: `username=it_admin&password=${encodeURIComponent(TEST_PASSWORD)}` });
    expect(ssrOrigin.statusCode).toBe(302);
    const ssrXhr = await h.app.inject({ method: 'POST', url: '/login', headers: { ...form, 'x-requested-with': 'XMLHttpRequest' }, payload: `username=it_admin&password=${encodeURIComponent(TEST_PASSWORD)}` });
    expect(ssrXhr.statusCode).toBe(302);
  });

  it('IP 维度锁定：同一 IP 跨多个不存在用户名连续失败达阈值 → 429 AUTH_ACCOUNT_LOCKED + retryAfterMs；其他 IP 不受影响', async () => {
    // 复用同一 PG 池的独立 app（小阈值 IP 锁定 5），不重新 seed/清理共享夹具数据
    const env = loadEnv({ ...IT_ENV_SOURCE, AUTH_LOCKOUT_IP_MAX_FAILURES: '5' });
    const ipApp = await buildApp({ env, logger: createLogger({ level: 'silent' }), pool: h.pool });
    ipApp.decorate('pg', h.pool);
    await ipApp.ready();
    try {
      const attackerIp = '198.51.100.77';
      const otherIp = '198.51.100.88';
      const expectedIpMax = 5;
      for (let i = 1; i <= expectedIpMax; i += 1) {
        const r = await rawLogin(ipApp, `ghost_${i}`, { password: 'Wrong#Passw0rd!2026', ip: attackerIp });
        if (i < expectedIpMax) {
          expect(r.statusCode, `attempt ${i}`).toBe(401);
          expect(r.body).toMatchObject({ success: false, error: { code: 'AUTH_INVALID_CREDENTIALS' } });
          expect(JSON.stringify(r.body)).not.toContain('remainingAttempts');
        } else {
          expect(r.statusCode).toBe(429);
          expect(r.body).toMatchObject({ success: false, error: { code: 'AUTH_ACCOUNT_LOCKED', details: { retryAfterMs: expect.any(Number) } } });
          expect(JSON.stringify(r.body)).not.toContain('remainingAttempts');
        }
      }
      // 锁定期内该 IP 即使使用正确账号+正确口令也 429
      const blocked = await rawLogin(ipApp, 'it_admin', { ip: attackerIp });
      expect(blocked.statusCode).toBe(429);
      expect(blocked.body).toMatchObject({ success: false, error: { code: 'AUTH_ACCOUNT_LOCKED', details: { retryAfterMs: expect.any(Number) } } });
      // 其他 IP 不受影响（错误口令返回 401，不泄露 remainingAttempts）
      const other = await rawLogin(ipApp, 'it_viewer', { password: 'Wrong#Passw0rd!2026', ip: otherIp });
      expect(other.statusCode).toBe(401);
      expect(other.body).toMatchObject({ success: false, error: { code: 'AUTH_INVALID_CREDENTIALS' } });
      // 正确口令登录成功仅重置用户名计数、不重置 IP 计数：attackerIp 仍被锁定
      const okOtherIp = await rawLogin(ipApp, 'it_admin', { ip: otherIp });
      expect(okOtherIp.statusCode).toBe(200);
      const stillBlocked = await rawLogin(ipApp, 'it_admin', { ip: attackerIp });
      expect(stillBlocked.statusCode).toBe(429);
    } finally {
      await ipApp.close();
    }
  });

  it('登录路由级限流：POST /api/v2/auth/login 与 POST /login 超过 AUTH_LOGIN_RATE_LIMIT_MAX 返回 429 RATE_LIMITED（两路由计数独立）', async () => {
    const env = loadEnv({ ...IT_ENV_SOURCE, AUTH_LOGIN_RATE_LIMIT_MAX: '2' });
    const limited = await buildApp({ env, logger: createLogger({ level: 'silent' }), pool: h.pool });
    limited.decorate('pg', h.pool);
    await limited.ready();
    try {
      const headers = { 'x-requested-with': 'XMLHttpRequest', origin: 'http://localhost:80' };
      // 前 2 次成功登录（it_admin 存在且口令正确）
      for (let i = 0; i < 2; i += 1) {
        const r = await limited.inject({ method: 'POST', url: '/api/v2/auth/login', headers, payload: { username: 'it_admin', password: TEST_PASSWORD } });
        expect(r.statusCode).toBe(200);
      }
      // 第 3 次超限 → 429 RATE_LIMITED（统一失败包）
      const third = await limited.inject({ method: 'POST', url: '/api/v2/auth/login', headers, payload: { username: 'it_admin', password: TEST_PASSWORD } });
      expect(third.statusCode).toBe(429);
      expect(third.json()).toMatchObject({ success: false, error: { code: 'RATE_LIMITED' } });
      expect(third.headers['retry-after']).toBeDefined();
      expect(third.headers['cache-control']).toBe('no-store');

      // SSR 表单路由计数独立：仍可访问（前 2 次 302，第 3 次 429）
      const form = { 'content-type': 'application/x-www-form-urlencoded', origin: 'http://localhost:80' };
      for (let i = 0; i < 2; i += 1) {
        const r = await limited.inject({ method: 'POST', url: '/login', headers: form, payload: `username=it_admin&password=${encodeURIComponent(TEST_PASSWORD)}` });
        expect(r.statusCode).toBe(302);
      }
      const ssrThird = await limited.inject({ method: 'POST', url: '/login', headers: form, payload: `username=it_admin&password=${encodeURIComponent(TEST_PASSWORD)}` });
      expect(ssrThird.statusCode).toBe(429);
      expect(ssrThird.json()).toMatchObject({ success: false, error: { code: 'RATE_LIMITED' } });
    } finally {
      await limited.close();
    }
  });

  it('登出：撤销当前会话 + 审计 auth.logout + outbox；清 Cookie 属性与写入一致；旧 token 立即 401（不缓存）', async () => {
    const token = await login(h.app, 'it_auditor');
    expect((await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: sessionCookie(token) })).statusCode).toBe(200);
    const sessionId = (await h.pool.query('SELECT id FROM auth_sessions WHERE token_hash = $1', [sha256Hex(token)])).rows[0].id as string;
    const out = await h.app.inject({ method: 'POST', url: '/api/v2/auth/logout', headers: authHeaders(token) });
    expect(out.statusCode).toBe(200);
    expect(out.json()).toEqual({ success: true, data: { loggedOut: true } });
    const clear = String(out.headers['set-cookie'] ?? '');
    expect(clear).toContain('session=');
    expect(clear).toMatch(/HttpOnly/i);
    expect(clear).toMatch(/Secure/i);
    expect(clear).toMatch(/SameSite=Lax/i);
    expect(clear).toMatch(/Expires=Thu, 01 Jan 1970/i);
    const row = await h.pool.query('SELECT revoked_at, revoked_reason FROM auth_sessions WHERE id = $1', [sessionId]);
    expect(row.rows[0].revoked_reason).toBe('logout');
    expect(row.rows[0].revoked_at).not.toBeNull();
    expect((await h.pool.query(`SELECT count(*)::int AS c FROM audit_logs WHERE action = 'auth.logout' AND entity_id = $1`, [sessionId])).rows[0].c).toBe(1);
    expect((await h.pool.query(`SELECT count(*)::int AS c FROM outbox_events WHERE event_type = 'auth.session.revoked' AND entity_id = $1`, [sessionId])).rows[0].c).toBe(1);
    const after = await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: sessionCookie(token) });
    expect(after.statusCode).toBe(401);
    expect(after.json()).toMatchObject({ success: false, error: { code: 'AUTH_SESSION_INVALID' } });
  });

  it('会话过期（expires_at 已过）：authenticateToken 返回 null；受保护路由 401 AUTH_SESSION_INVALID；轮换 401 且不新建会话', async () => {
    const token = await login(h.app, 'it_viewer');
    const sessionId = (await h.pool.query('SELECT id FROM auth_sessions WHERE token_hash = $1', [sha256Hex(token)])).rows[0].id as string;
    // 把 created_at / expires_at 同时拨到过去（满足 CHECK expires_at > created_at，模拟会话 TTL 到期；不依赖真实等待）
    await h.pool.query(
      `UPDATE auth_sessions SET created_at = now() - interval '2 hours', updated_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' WHERE id = $1`,
      [sessionId],
    );
    const expiredMe = await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: sessionCookie(token) });
    expect(expiredMe.statusCode).toBe(401);
    expect(expiredMe.json()).toMatchObject({ success: false, error: { code: 'AUTH_SESSION_INVALID' } });
    const rot = await h.app.inject({ method: 'POST', url: '/api/v2/auth/rotate', headers: authHeaders(token) });
    expect(rot.statusCode).toBe(401);
    expect(rot.json()).toMatchObject({ success: false, error: { code: 'AUTH_SESSION_INVALID' } });
  });

  it('会话列表/撤销/轮换：current 标注；DELETE 撤销本人会话；轮换后旧 token 失效、新 token 有效且 rotated_from 链正确', async () => {
    const t1 = await login(h.app, 'it_engineer');
    const t2 = await login(h.app, 'it_engineer');
    const list = await h.app.inject({ method: 'GET', url: '/api/v2/auth/sessions', headers: sessionCookie(t1) });
    expect(list.statusCode).toBe(200);
    const sessions = (list.json() as { data: { sessions: Array<{ id: string; current: boolean; ipAddress: string | null; userAgent: string | null; rotatedFrom: string | null }> } }).data.sessions;
    expect(sessions.length).toBeGreaterThanOrEqual(2);
    expect(sessions.filter((s) => s.current)).toHaveLength(1);
    expect(JSON.stringify(sessions)).not.toContain(t1);
    expect(JSON.stringify(sessions)).not.toContain(sha256Hex(t1));

    // 撤销第二个会话（本人）
    const secondId = sessions.find((s) => !s.current)!.id;
    const del = await h.app.inject({ method: 'DELETE', url: `/api/v2/auth/sessions/${secondId}`, headers: authHeaders(t1) });
    expect(del.statusCode).toBe(200);
    expect((await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: sessionCookie(t2) })).statusCode).toBe(401);
    const missing = await h.app.inject({ method: 'DELETE', url: '/api/v2/auth/sessions/SES-00000000-0000-0000-0000-000000000000', headers: authHeaders(t1) });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ success: false, error: { code: 'AUTH_SESSION_NOT_FOUND' } });

    // 轮换：旧 token 立即失效，新 token 有效，rotated_from = 旧会话 ID
    const oldSid = (await h.pool.query('SELECT id FROM auth_sessions WHERE token_hash = $1', [sha256Hex(t1)])).rows[0].id as string;
    const rot = await h.app.inject({ method: 'POST', url: '/api/v2/auth/rotate', headers: authHeaders(t1) });
    expect(rot.statusCode).toBe(200);
    const rotBody = rot.json() as { data: { sessionId: string; expiresAt: string } };
    const newToken = /session=([^;]+)/.exec(String(rot.headers['set-cookie'] ?? ''))![1]!;
    expect(newToken).not.toBe(t1);
    expect((await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: sessionCookie(t1) })).statusCode).toBe(401);
    expect((await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: sessionCookie(newToken) })).statusCode).toBe(200);
    const newRow = await h.pool.query('SELECT rotated_from, revoked_at, revoked_reason FROM auth_sessions WHERE id = $1', [rotBody.data.sessionId]);
    expect(newRow.rows[0].rotated_from).toBe(oldSid);
    const oldRow = await h.pool.query('SELECT rotated_at, revoked_at, revoked_reason FROM auth_sessions WHERE id = $1', [oldSid]);
    expect(oldRow.rows[0].rotated_at).not.toBeNull();
    expect(oldRow.rows[0].revoked_reason).toBe('rotated');
    expect((await h.pool.query(`SELECT count(*)::int AS c FROM audit_logs WHERE action = 'auth.session.rotated' AND entity_id = $1`, [rotBody.data.sessionId])).rows[0].c).toBe(1);
  });
});
