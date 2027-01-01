import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHarness, rawLogin, login, authHeaders, sessionCookie, TEST_PASSWORD, type TestHarness } from './auth-fixture.js';
import { SESSION_COOKIE } from '../../server/modules/auth/constants.js';
import { verifyPassword } from '../../server/modules/auth/password.js';
import { getTestHash } from './auth-fixture.js';

let h: TestHarness;
const NEW_PASSWORD = 'New#Passw0rd!2026';

beforeAll(async () => {
  h = await createHarness();
});

afterAll(async () => {
  await h.close();
});

describe('auth 集成：改密 / 首次强制改密 / 审计日志', () => {
  it('改密：当前密码错 401；弱密码 422 AUTH_WEAK_PASSWORD；复用 422 AUTH_PASSWORD_REUSE；成功轮换 token + 撤销其他会话 + 审计/outbox 同事务', async () => {
    const token = await login(h.app, 'it_viewer');
    const other = await login(h.app, 'it_viewer');
    const bad = await h.app.inject({ method: 'POST', url: '/api/v2/auth/change-password', headers: authHeaders(token), payload: { currentPassword: 'Wrong#Passw0rd!2026', newPassword: NEW_PASSWORD } });
    expect(bad.statusCode).toBe(401);
    expect(bad.json()).toMatchObject({ success: false, error: { code: 'AUTH_INVALID_CREDENTIALS' } });
    // 未知字段拒绝（.strict()）
    const unknown = await h.app.inject({ method: 'POST', url: '/api/v2/auth/change-password', headers: authHeaders(token), payload: { currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD, extra: 1 } });
    expect(unknown.statusCode).toBe(400);
    const weak = await h.app.inject({ method: 'POST', url: '/api/v2/auth/change-password', headers: authHeaders(token), payload: { currentPassword: TEST_PASSWORD, newPassword: 'alllowercase12345' } });
    expect(weak.statusCode).toBe(422);
    expect(weak.json()).toMatchObject({ success: false, error: { code: 'AUTH_WEAK_PASSWORD' } });
    const reuse = await h.app.inject({ method: 'POST', url: '/api/v2/auth/change-password', headers: authHeaders(token), payload: { currentPassword: TEST_PASSWORD, newPassword: TEST_PASSWORD } });
    expect(reuse.statusCode).toBe(422);
    expect(reuse.json()).toMatchObject({ success: false, error: { code: 'AUTH_PASSWORD_REUSE' } });

    const ok = await h.app.inject({ method: 'POST', url: '/api/v2/auth/change-password', headers: authHeaders(token), payload: { currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ success: true, data: { changed: true } });
    const newToken = /session=([^;]+)/.exec(String(ok.headers['set-cookie'] ?? ''))![1]!;
    expect(newToken).not.toBe(token);
    // 旧 token 与其他会话立即失效，新 token 有效
    expect((await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: sessionCookie(token) })).statusCode).toBe(401);
    expect((await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: sessionCookie(other) })).statusCode).toBe(401);
    const me = await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: sessionCookie(newToken) });
    expect(me.statusCode).toBe(200);
    // 新哈希可校验、旧密码不可校验；审计与 outbox 同事务
    const row = await h.pool.query('SELECT password_hash, must_change_password FROM users WHERE id = $1', ['USR-T-VIEW']);
    expect(row.rows[0].password_hash).toMatch(/^scrypt\$N=32768,r=8,p=1\$/);
    expect(await verifyPassword(NEW_PASSWORD, row.rows[0].password_hash)).toBe(true);
    expect(await verifyPassword(TEST_PASSWORD, row.rows[0].password_hash)).toBe(false);
    expect((await h.pool.query(`SELECT count(*)::int AS c FROM audit_logs WHERE action = 'auth.password.changed' AND entity_id = 'USR-T-VIEW'`)).rows[0].c).toBe(1);
    const ob = await h.pool.query(`SELECT event_data FROM outbox_events WHERE event_type = 'auth.password.changed' AND entity_id = 'USR-T-VIEW'`);
    expect(ob.rows[0].event_data).toMatchObject({ revokedOtherSessions: 1 });
    // 新密码可登录；旧密码不再可登录
    expect((await rawLogin(h.app, 'it_viewer', { password: NEW_PASSWORD })).statusCode).toBe(200);
    expect((await rawLogin(h.app, 'it_viewer', { password: TEST_PASSWORD })).statusCode).toBe(401);
    // 恢复夹具密码（不影响其他用例）：直接写回原哈希
    await h.pool.query('UPDATE users SET password_hash = $2, must_change_password = false, failed_login_count = 0, locked_until = NULL WHERE id = $1', ['USR-T-VIEW', await getTestHash()]);
  });

  it('首次登录强制改密：must_change_password=true 仅允许改密/登出/me/会话路由；改密成功后解除并轮换会话', async () => {
    const id = 'USR-T-FIRST';
    const username = 'it_first';
    await h.pool.query('DELETE FROM auth_sessions WHERE user_id = $1', [id]);
    await h.pool.query('DELETE FROM user_roles WHERE user_id = $1', [id]);
    await h.pool.query('DELETE FROM users WHERE id = $1', [id]);
    await h.pool.query(`INSERT INTO users (id, username, display_name, password_hash, must_change_password, is_active) VALUES ($1, $2, $2, $3, true, true)`, [id, username, await getTestHash()]);
    await h.pool.query(`INSERT INTO user_roles (user_id, role_code) VALUES ($1, 'admin')`, [id]);
    try {
      const loginRes = await rawLogin(h.app, username);
      expect(loginRes.statusCode).toBe(200);
      const body = loginRes.body as { data: { user: { mustChangePassword: boolean } } };
      expect(body.data.user.mustChangePassword).toBe(true);
      const token = loginRes.token;
      // 业务路由被拦截：403 AUTH_PASSWORD_CHANGE_REQUIRED（即使有 admin 权限）
      const users = await h.app.inject({ method: 'GET', url: '/api/v2/users', headers: sessionCookie(token) });
      expect(users.statusCode).toBe(403);
      expect(users.json()).toMatchObject({ success: false, error: { code: 'AUTH_PASSWORD_CHANGE_REQUIRED' } });
      expect((await h.app.inject({ method: 'GET', url: '/api/v2/roles', headers: sessionCookie(token) })).statusCode).toBe(403);
      // 允许路由：me / sessions / change-password / logout
      const me = await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: sessionCookie(token) });
      expect(me.statusCode).toBe(200);
      expect((me.json() as { data: { user: { mustChangePassword: boolean } } }).data.user.mustChangePassword).toBe(true);
      expect((await h.app.inject({ method: 'GET', url: '/api/v2/auth/sessions', headers: sessionCookie(token) })).statusCode).toBe(200);
      const cp = await h.app.inject({ method: 'POST', url: '/api/v2/auth/change-password', headers: authHeaders(token), payload: { currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD } });
      expect(cp.statusCode).toBe(200);
      const newToken = /session=([^;]+)/.exec(String(cp.headers['set-cookie'] ?? ''))![1]!;
      expect((await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: sessionCookie(token) })).statusCode).toBe(401);
      const me2 = await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: sessionCookie(newToken) });
      expect(me2.statusCode).toBe(200);
      expect((me2.json() as { data: { user: { mustChangePassword: boolean } } }).data.user.mustChangePassword).toBe(false);
      expect((await h.app.inject({ method: 'GET', url: '/api/v2/users', headers: sessionCookie(newToken) })).statusCode).toBe(200);
    } finally {
      await h.pool.query('DELETE FROM outbox_events WHERE entity_id = $1 OR entity_id IN (SELECT id FROM auth_sessions WHERE user_id = $1)', [id]);
      await h.pool.query('DELETE FROM audit_logs WHERE actor_id = $1 OR entity_id = $1 OR entity_id IN (SELECT id FROM auth_sessions WHERE user_id = $1)', [id]);
      await h.pool.query('DELETE FROM auth_sessions WHERE user_id = $1', [id]);
      await h.pool.query('DELETE FROM user_roles WHERE user_id = $1', [id]);
      await h.pool.query('DELETE FROM users WHERE id = $1', [id]);
    }
  });

  it('审计日志查询 GET /api/v2/audit-logs：admin/auditor 可读；按 action 过滤 + 分页 meta；不泄露敏感字段；非法参数 400', async () => {
    const adminToken = await login(h.app, 'it_admin');
    const res = await h.app.inject({ method: 'GET', url: '/api/v2/audit-logs?action=auth.login&page=1&pageSize=5', headers: sessionCookie(adminToken) });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { success: boolean; data: { logs: Array<Record<string, unknown>> }; meta: { page: number; pageSize: number; total: number } };
    expect(body.success).toBe(true);
    expect(body.meta).toMatchObject({ page: 1, pageSize: 5 });
    expect(body.meta.total).toBeGreaterThanOrEqual(1);
    expect(body.data.logs.length).toBeLessThanOrEqual(5);
    for (const log of body.data.logs) {
      expect(log.action).toBe('auth.login');
      expect(Object.keys(log).sort()).toEqual(['action', 'actorId', 'actorRole', 'createdAt', 'entity', 'entityId', 'id', 'requestId', 'summary']);
    }
    expect(JSON.stringify(body)).not.toContain('password');
    expect(JSON.stringify(body)).not.toContain('scrypt$');
    // 未知 query 字段 400；非法分页 400
    expect((await h.app.inject({ method: 'GET', url: '/api/v2/audit-logs?nope=1', headers: sessionCookie(adminToken) })).statusCode).toBe(400);
    expect((await h.app.inject({ method: 'GET', url: '/api/v2/audit-logs?page=0', headers: sessionCookie(adminToken) })).statusCode).toBe(400);
    // actorId 过滤
    const byActor = await h.app.inject({ method: 'GET', url: '/api/v2/audit-logs?actorId=USR-T-ADMIN', headers: sessionCookie(adminToken) });
    expect(byActor.statusCode).toBe(200);
    const logs = (byActor.json() as { data: { logs: Array<{ actorId: string }> } }).data.logs;
    expect(logs.length).toBeGreaterThan(0);
    for (const l of logs) expect(l.actorId).toBe('USR-T-ADMIN');
  });

  it('SSR 表单流程：/login → 302 /change-password（首次强制改密）→ 改密 → 302 / → 首页已登录 → /logout → 302 /login + Cookie 清除', async () => {
    const id = 'USR-T-SSR';
    const username = 'it_ssr';
    await h.pool.query('DELETE FROM auth_sessions WHERE user_id = $1', [id]);
    await h.pool.query('DELETE FROM user_roles WHERE user_id = $1', [id]);
    await h.pool.query('DELETE FROM users WHERE id = $1', [id]);
    await h.pool.query(`INSERT INTO users (id, username, display_name, password_hash, must_change_password, is_active) VALUES ($1, $2, $2, $3, true, true)`, [id, username, await getTestHash()]);
    await h.pool.query(`INSERT INTO user_roles (user_id, role_code) VALUES ($1, 'viewer')`, [id]);
    try {
      const page = await h.app.inject({ method: 'GET', url: '/login' });
      expect(page.statusCode).toBe(200);
      expect(page.headers['content-type']).toContain('text/html');
      expect(page.body).toContain('name="username"');
      expect(page.body).toContain('name="password"');
      expect(page.body).not.toMatch(/<script(?![^>]*\bsrc=)/i);

      const formHeaders = { 'content-type': 'application/x-www-form-urlencoded', origin: 'http://localhost:80' };
      const badForm = await h.app.inject({ method: 'POST', url: '/login', headers: formHeaders, payload: 'username=it_ssr&password=wrong' });
      expect(badForm.statusCode).toBe(401);
      expect(badForm.body).toContain('form-error');
      expect(badForm.body).toContain('用户名或密码错误');
      // SSR 失败页不泄露剩余尝试次数（仅展示 error 文案，不含 remainingAttempts/内部细节）
      expect(badForm.body).not.toContain('remainingAttempts');
      expect(badForm.body).not.toContain('剩余');
      // 未知字段拒绝（.strict()）
      expect((await h.app.inject({ method: 'POST', url: '/login', headers: formHeaders, payload: 'username=it_ssr&password=x&extra=1' })).statusCode).toBe(400);

      const okLogin = await h.app.inject({ method: 'POST', url: '/login', headers: formHeaders, payload: `username=${username}&password=${encodeURIComponent(TEST_PASSWORD)}` });
      expect(okLogin.statusCode).toBe(302);
      expect(okLogin.headers.location).toBe('/change-password');
      const setCookie = String(okLogin.headers['set-cookie'] ?? '');
      expect(setCookie).toMatch(/HttpOnly/i);
      expect(setCookie).toMatch(/Secure/i);
      expect(setCookie).toMatch(/SameSite=Lax/i);
      const token = /session=([^;]+)/.exec(setCookie)![1]!;
      const cookie = { cookie: `${SESSION_COOKIE}=${token}` };

      // 首页：已登录但需改密 → 提示去改密 + 允许直接登出
      const home1 = await h.app.inject({ method: 'GET', url: '/', headers: cookie });
      expect(home1.statusCode).toBe(200);
      expect(home1.body).toContain('<h1 id="home-title">工作台</h1>');
      expect(home1.body).toContain('已登录');
      expect(home1.body).toContain('首次登录需修改密码');
      expect(home1.body).toContain('去修改密码');
      expect(home1.body).toMatch(/<form method="post" action="\/logout" class="inline-form">[\s\S]*?<button type="submit" class="button">退出登录<\/button>/);
      expect(home1.body).not.toContain('我的待办');
      expect((await h.app.inject({ method: 'GET', url: '/login', headers: cookie })).statusCode).toBe(200);

      const cpPage = await h.app.inject({ method: 'GET', url: '/change-password', headers: cookie });
      expect(cpPage.statusCode).toBe(200);
      expect(cpPage.body).toContain('name="currentPassword"');
      expect(cpPage.body).toContain('name="newPassword"');
      // 表单改密：缺 CSRF（无 Origin 无 X-Requested-With）→ 403
      const noCsrf = await h.app.inject({ method: 'POST', url: '/change-password', headers: { ...cookie, 'content-type': 'application/x-www-form-urlencoded' }, payload: `currentPassword=${encodeURIComponent(TEST_PASSWORD)}&newPassword=${encodeURIComponent(NEW_PASSWORD)}&confirmPassword=${encodeURIComponent(NEW_PASSWORD)}` });
      expect(noCsrf.statusCode).toBe(403);
      // 确认不一致 → 400 页面错误
      const mismatch = await h.app.inject({ method: 'POST', url: '/change-password', headers: { ...cookie, ...formHeaders }, payload: `currentPassword=${encodeURIComponent(TEST_PASSWORD)}&newPassword=${encodeURIComponent(NEW_PASSWORD)}&confirmPassword=${encodeURIComponent('Other#Passw0rd!2026')}` });
      expect(mismatch.statusCode).toBe(400);
      expect(mismatch.body).toContain('两次输入的新密码不一致');
      // 成功改密 → 302 / + 新 Cookie
      const cpOk = await h.app.inject({ method: 'POST', url: '/change-password', headers: { ...cookie, ...formHeaders }, payload: `currentPassword=${encodeURIComponent(TEST_PASSWORD)}&newPassword=${encodeURIComponent(NEW_PASSWORD)}&confirmPassword=${encodeURIComponent(NEW_PASSWORD)}` });
      expect(cpOk.statusCode).toBe(302);
      expect(cpOk.headers.location).toBe('/');
      const newToken = /session=([^;]+)/.exec(String(cpOk.headers['set-cookie'] ?? ''))![1]!;
      expect(newToken).not.toBe(token);
      expect((await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: cookie })).statusCode).toBe(401);
      const newCookie = { cookie: `${SESSION_COOKIE}=${newToken}` };
      // 首页已登录且可退出；GET /login 302 /
      const home2 = await h.app.inject({ method: 'GET', url: '/', headers: newCookie });
      expect(home2.statusCode).toBe(200);
      expect(home2.body).toContain('<h1 id="home-title">工作台</h1>');
      expect(home2.body).toContain('已登录');
      expect(home2.body).toContain('退出登录');
      expect(home2.body).not.toContain('首次登录需修改密码');
      expect(home2.body).toContain('我的待办');
      expect(home2.body).toContain('我发起的');
      const loginRedirect = await h.app.inject({ method: 'GET', url: '/login', headers: newCookie });
      expect(loginRedirect.statusCode).toBe(302);
      expect(loginRedirect.headers.location).toBe('/');
      // 表单登出（同源 Origin）→ 302 /login + 清 Cookie；旧会话失效
      const logout = await h.app.inject({ method: 'POST', url: '/logout', headers: { ...newCookie, origin: 'http://localhost:80' } });
      expect(logout.statusCode).toBe(302);
      expect(logout.headers.location).toBe('/login');
      expect(String(logout.headers['set-cookie'] ?? '')).toMatch(/Expires=Thu, 01 Jan 1970/i);
      expect((await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: newCookie })).statusCode).toBe(401);
    } finally {
      await h.pool.query('DELETE FROM outbox_events WHERE entity_id = $1 OR entity_id IN (SELECT id FROM auth_sessions WHERE user_id = $1)', [id]);
      await h.pool.query('DELETE FROM audit_logs WHERE actor_id = $1 OR entity_id = $1 OR entity_id IN (SELECT id FROM auth_sessions WHERE user_id = $1)', [id]);
      await h.pool.query('DELETE FROM auth_sessions WHERE user_id = $1', [id]);
      await h.pool.query('DELETE FROM user_roles WHERE user_id = $1', [id]);
      await h.pool.query('DELETE FROM users WHERE id = $1', [id]);
    }
  });
});
