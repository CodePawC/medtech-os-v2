import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  createHarness,
  login,
  rawLogin,
  authHeaders,
  sessionCookie,
  auditCount,
  type TestHarness,
} from './auth-fixture.js';
import { verifyPassword } from '../../server/modules/auth/password.js';
import { SESSION_COOKIE } from '../../server/modules/auth/constants.js';

/**
 * 用户管理 SSR 页面集成（真实 PG）：
 * GET /users、POST /users、POST /users/:id/reset-password、POST /users/:id/activate、POST /users/:id/deactivate。
 * 表单 POST 需 Origin 严格匹配 + application/x-www-form-urlencoded；成功 302 PRG 回 /users?notice=；错误同页渲染 .form-error。
 * 自清：按用户名前缀 up_ 清用户/会话/角色及对应审计/outbox/idempotency_keys（夹具 cleanupTestData 不覆盖新增用户）。
 */
const NEW_PASSWORD = 'Init#Key2026!Xy';
const RESET_PASSWORD = 'Reset#Key2026!Qp';
const PREFIX = 'up_';
const ORIGIN = 'http://localhost:80';

let h: TestHarness;

async function cleanupUp(): Promise<void> {
  const pool = h.pool;
  const idsRes = await pool.query<{ id: string }>(`SELECT id FROM users WHERE username LIKE $1`, [`${PREFIX}%`]);
  const ids = idsRes.rows.map((r) => r.id);
  if (ids.length > 0) {
    const sessionIds = await pool.query<{ id: string }>(`SELECT id FROM auth_sessions WHERE user_id = ANY($1::text[])`, [ids]);
    const sids = sessionIds.rows.map((r) => r.id);
    await pool.query('DELETE FROM auth_sessions WHERE user_id = ANY($1::text[])', [ids]);
    await pool.query(
      `DELETE FROM audit_logs WHERE actor_id = ANY($1::text[]) OR entity_id = ANY($1::text[]) OR entity_id = ANY($2::text[])`,
      [ids, sids],
    );
    await pool.query(`DELETE FROM outbox_events WHERE entity_id = ANY($1::text[]) OR entity_id = ANY($2::text[])`, [ids, sids]);
    await pool.query('DELETE FROM user_roles WHERE user_id = ANY($1::text[])', [ids]);
    await pool.query('DELETE FROM users WHERE id = ANY($1::text[])', [ids]);
  }
  await pool.query(`DELETE FROM idempotency_keys WHERE command LIKE 'rbac.user.%'`);
}

function formHeaders(token: string): Record<string, string> {
  return { ...authHeaders(token), 'content-type': 'application/x-www-form-urlencoded' };
}
function formBody(fields: Record<string, string>): string {
  return new URLSearchParams(fields).toString();
}
function adminToken(): Promise<string> {
  return login(h.app, 'it_admin');
}

describe('用户管理 SSR 页面集成：/users 列表 + 创建/重置口令/启停表单（PRG + 错误渲染 + 权限）', () => {
  beforeAll(async () => {
    h = await createHarness();
    await cleanupUp();
  });

  afterAll(async () => {
    await cleanupUp();
    await h.close();
  });

  it('GET /users：admin 200 + Cache-Control no-store + 列表/创建表单/角色多选；未登录页面导航 302 /login?next=%2Fusers；engineer 403；auditor 只读 200', async () => {
    const admin = await adminToken();
    const res = await h.app.inject({ method: 'GET', url: '/users', headers: { ...sessionCookie(admin), accept: 'text/html' } });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-type']).toContain('text/html');
    const html = res.body;
    expect(html).toContain('用户管理');
    expect(html).toContain('创建用户');
    expect(html).toContain('name="role_admin"');
    expect(html).toContain('name="role_auditor"');
    expect(html).toContain('name="role_engineer"');
    expect(html).toContain('name="role_viewer"');
    expect(html).toContain('name="username"');
    expect(html).toContain('name="displayName"');
    expect(html).toContain('name="password"');
    expect(html).toContain('it_admin');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('/public/css/users.css');
    const anon = await h.app.inject({ method: 'GET', url: '/users', headers: { accept: 'text/html' } });
    expect(anon.statusCode).toBe(302);
    expect(anon.headers.location).toBe('/login?next=%2Fusers');
    expect(anon.headers['cache-control']).toBe('no-store');
    const eng = await login(h.app, 'it_engineer');
    const forbidden = await h.app.inject({ method: 'GET', url: '/users', headers: { ...sessionCookie(eng), accept: 'text/html' } });
    expect(forbidden.statusCode).toBe(403);
    const aud = await login(h.app, 'it_auditor');
    const readonly = await h.app.inject({ method: 'GET', url: '/users', headers: { ...sessionCookie(aud), accept: 'text/html' } });
    expect(readonly.statusCode).toBe(200);
    expect(readonly.headers['cache-control']).toBe('no-store');
    expect(readonly.body).toContain('用户管理');
    expect(readonly.body).not.toContain('action="/users"');
    expect(readonly.body).not.toContain('name="newPassword"');
    expect(readonly.body).not.toContain('value="on"');
    expect(readonly.body).toContain('it_admin');
  });

  it('POST /users（表单）：302 PRG 回 /users?notice=；新用户 must_change_password=true 可登录且强制改密；审计/outbox 落库；重复用户名 409 同页 .form-error', async () => {
    const admin = await adminToken();
    const username = `${PREFIX}create`;
    const beforeAudit = await auditCount(h.pool, `action = 'rbac.user.created'`, []);
    const res = await h.app.inject({
      method: 'POST',
      url: '/users',
      headers: formHeaders(admin),
      payload: formBody({ username, displayName: '表单用户', password: NEW_PASSWORD, role_auditor: 'on', role_viewer: 'on', _idempotencyKey: `up-create-${Date.now()}` }),
    });
    expect(res.statusCode, res.body).toBe(302);
    expect(res.headers.location).toMatch(/^\/users\?notice=/);
    expect(decodeURIComponent(String(res.headers.location))).toContain(`已创建用户 ${username}`);
    expect(await auditCount(h.pool, `action = 'rbac.user.created'`, [])).toBe(beforeAudit + 1);
    const row = (await h.pool.query('SELECT id, must_change_password, is_active FROM users WHERE username = $1', [username])).rows[0];
    expect(row.must_change_password).toBe(true);
    expect(row.is_active).toBe(true);
    const roles = (await h.pool.query('SELECT role_code FROM user_roles WHERE user_id = $1 ORDER BY role_code', [row.id])).rows.map((r) => r.role_code);
    expect(roles).toEqual(['auditor', 'viewer']);

    // 新用户可登录但必须改密（首次登录强制改密）
    const first = await rawLogin(h.app, username, { password: NEW_PASSWORD });
    expect(first.statusCode, JSON.stringify(first.body)).toBe(200);
    expect((first.body as { data: { user: { mustChangePassword: boolean } } }).data.user.mustChangePassword).toBe(true);
    const blocked = await h.app.inject({ method: 'GET', url: '/api/v2/users', headers: sessionCookie(first.token) });
    expect(blocked.statusCode).toBe(403);

    // 重复用户名：409 同页渲染 .form-error，保留输入（不回显口令）
    const dup = await h.app.inject({
      method: 'POST',
      url: '/users',
      headers: formHeaders(admin),
      payload: formBody({ username, displayName: '重复用户', password: NEW_PASSWORD, role_viewer: 'on', _idempotencyKey: `up-dup-${Date.now()}` }),
    });
    expect(dup.statusCode, dup.body).toBe(409);
    expect(dup.headers['cache-control']).toBe('no-store');
    expect(dup.body).toContain('class="form-error"');
    expect(dup.body).toContain('用户名已存在');
    expect(dup.body).toContain('value="重复用户"');
    expect(dup.body).not.toContain(NEW_PASSWORD);
  });

  it('POST /users 校验失败：弱口令 400 AUTH_WEAK_PASSWORD 文案 + .form-error；未知角色 400；缺角色 400；未知字段 400；保留用户名/显示名/角色勾选', async () => {
    const admin = await adminToken();
    const weak = await h.app.inject({
      method: 'POST',
      url: '/users',
      headers: formHeaders(admin),
      payload: formBody({ username: `${PREFIX}weak`, displayName: '弱口令', password: 'short', role_viewer: 'on', _idempotencyKey: `up-weak-${Date.now()}` }),
    });
    expect(weak.statusCode, weak.body).toBe(400);
    expect(weak.body).toContain('class="form-error"');
    expect(weak.body).toContain('密码长度至少 12 位');
    expect(weak.body).toContain(`value="${PREFIX}weak"`);
    expect(weak.body).toContain('value="弱口令"');
    expect(weak.body).toMatch(/name="role_viewer"[^>]*checked/);
    const unknownRole = await h.app.inject({
      method: 'POST',
      url: '/users',
      headers: formHeaders(admin),
      payload: formBody({ username: `${PREFIX}ghost`, displayName: '未知角色', password: NEW_PASSWORD, role_ghost: 'on', _idempotencyKey: `up-ghost-${Date.now()}` }),
    });
    // 未知 role_ 字段被剥离 → roleCodes 为空 → schema 400
    expect(unknownRole.statusCode).toBe(400);
    expect(unknownRole.body).toContain('class="form-error"');
    const noRole = await h.app.inject({
      method: 'POST',
      url: '/users',
      headers: formHeaders(admin),
      payload: formBody({ username: `${PREFIX}norole`, displayName: '缺角色', password: NEW_PASSWORD, _idempotencyKey: `up-norole-${Date.now()}` }),
    });
    expect(noRole.statusCode).toBe(400);
    expect(noRole.body).toContain('class="form-error"');
    const extra = await h.app.inject({
      method: 'POST',
      url: '/users',
      headers: formHeaders(admin),
      payload: formBody({ username: `${PREFIX}extra`, displayName: '未知字段', password: NEW_PASSWORD, role_viewer: 'on', extra: '1' }),
    });
    expect(extra.statusCode).toBe(400);
    expect(extra.body).toContain('class="form-error"');
    const created = await h.pool.query('SELECT count(*)::int AS c FROM users WHERE username = ANY($1::text[])', [[`${PREFIX}weak`, `${PREFIX}ghost`, `${PREFIX}norole`, `${PREFIX}extra`]]);
    expect(created.rows[0].c).toBe(0);
  });

  it('POST /users 非表单 415；未登录 401；auditor/engineer/viewer 403；错误方法/CSRF 缺 Origin 403 AUTH_CSRF_FAILED', async () => {
    const admin = await adminToken();
    const json = await h.app.inject({
      method: 'POST',
      url: '/users',
      headers: { ...authHeaders(admin), 'content-type': 'application/json' },
      payload: { username: `${PREFIX}json`, displayName: 'JSON', password: NEW_PASSWORD, roleCodes: ['viewer'] },
    });
    expect(json.statusCode).toBe(415);
    expect(json.headers['cache-control']).toBe('no-store');
    expect(json.body).toContain('仅支持表单提交');
    const anon = await h.app.inject({
      method: 'POST',
      url: '/users',
      headers: { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' },
      payload: formBody({ username: `${PREFIX}anon`, displayName: '匿名', password: NEW_PASSWORD, role_viewer: 'on' }),
    });
    expect(anon.statusCode).toBe(401);
    for (const [username, role] of [['it_auditor', 'auditor'], ['it_engineer', 'engineer'], ['it_viewer', 'viewer']] as const) {
      const token = await login(h.app, username);
      const res = await h.app.inject({
        method: 'POST',
        url: '/users',
        headers: formHeaders(token),
        payload: formBody({ username: `${PREFIX}${role}`, displayName: '无权限', password: NEW_PASSWORD, role_viewer: 'on' }),
      });
      expect(res.statusCode, role).toBe(403);
      expect(res.json()).toMatchObject({ success: false, error: { code: 'FORBIDDEN', details: { requiredPermission: 'users:write' } } });
    }
    const noCsrf = await h.app.inject({
      method: 'POST',
      url: '/users',
      headers: { cookie: `${SESSION_COOKIE}=${admin}`, 'content-type': 'application/x-www-form-urlencoded' },
      payload: formBody({ username: `${PREFIX}nocsrf`, displayName: '无CSRF', password: NEW_PASSWORD, role_viewer: 'on' }),
    });
    expect(noCsrf.statusCode).toBe(403);
    expect(noCsrf.json()).toMatchObject({ success: false, error: { code: 'AUTH_CSRF_FAILED' } });
  });

  it('重置口令表单：302 PRG；旧会话全部失效 revoked_reason=password_reset；must_change_password=true；弱口令 400 .form-error；未知用户 404', async () => {
    const admin = await adminToken();
    const username = `${PREFIX}reset`;
    const created = await h.app.inject({
      method: 'POST',
      url: '/users',
      headers: formHeaders(admin),
      payload: formBody({ username, displayName: '重置用户', password: NEW_PASSWORD, role_viewer: 'on', _idempotencyKey: `up-reset-c-${Date.now()}` }),
    });
    expect(created.statusCode).toBe(302);
    const id = (await h.pool.query('SELECT id FROM users WHERE username = $1', [username])).rows[0].id as string;
    const first = await rawLogin(h.app, username, { password: NEW_PASSWORD });
    const changed = await h.app.inject({ method: 'POST', url: '/api/v2/auth/change-password', headers: authHeaders(first.token), payload: { currentPassword: NEW_PASSWORD, newPassword: NEW_PASSWORD + '2' } });
    expect(changed.statusCode, changed.body).toBe(200);
    const active = await login(h.app, username, { password: NEW_PASSWORD + '2' });
    const preActive = (await h.pool.query('SELECT id FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL', [id])).rows.map((r) => r.id as string);
    expect(preActive.length).toBeGreaterThanOrEqual(1);

    const res = await h.app.inject({
      method: 'POST',
      url: `/users/${id}/reset-password`,
      headers: formHeaders(admin),
      payload: formBody({ newPassword: RESET_PASSWORD, _idempotencyKey: `up-reset-${Date.now()}` }),
    });
    expect(res.statusCode, res.body).toBe(302);
    expect(decodeURIComponent(String(res.headers.location))).toContain('已重置口令');
    const me = await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: sessionCookie(active) });
    expect(me.statusCode).toBe(401);
    const revoked = (await h.pool.query('SELECT revoked_reason FROM auth_sessions WHERE id = ANY($1::text[])', [preActive])).rows;
    for (const s of revoked) expect(s.revoked_reason).toBe('password_reset');
    const row = (await h.pool.query('SELECT password_hash, must_change_password FROM users WHERE id = $1', [id])).rows[0];
    expect(row.must_change_password).toBe(true);
    expect(await verifyPassword(RESET_PASSWORD, row.password_hash)).toBe(true);
    const newLogin = await rawLogin(h.app, username, { password: RESET_PASSWORD });
    expect(newLogin.statusCode).toBe(200);
    expect((newLogin.body as { data: { user: { mustChangePassword: boolean } } }).data.user.mustChangePassword).toBe(true);
    const weak = await h.app.inject({
      method: 'POST',
      url: `/users/${id}/reset-password`,
      headers: formHeaders(admin),
      payload: formBody({ newPassword: 'short', _idempotencyKey: `up-reset-w-${Date.now()}` }),
    });
    expect(weak.statusCode).toBe(400);
    expect(weak.body).toContain('class="form-error"');
    expect(weak.body).toContain('密码长度至少 12 位');
    const missing = await h.app.inject({
      method: 'POST',
      url: '/users/USR-NOPE/reset-password',
      headers: formHeaders(admin),
      payload: formBody({ newPassword: RESET_PASSWORD, _idempotencyKey: `up-reset-m-${Date.now()}` }),
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.body).toContain('class="form-error"');
  });

  it('启停表单：停用 302 + 会话失效 revoked_reason=deactivated + 登录 403；启用 302 恢复并清 failed/locked；自停用 400 .form-error；未知用户 404', async () => {
    const admin = await adminToken();
    const username = `${PREFIX}toggle`;
    const created = await h.app.inject({
      method: 'POST',
      url: '/users',
      headers: formHeaders(admin),
      payload: formBody({ username, displayName: '启停用户', password: NEW_PASSWORD, role_viewer: 'on', _idempotencyKey: `up-toggle-c-${Date.now()}` }),
    });
    expect(created.statusCode).toBe(302);
    const id = (await h.pool.query('SELECT id FROM users WHERE username = $1', [username])).rows[0].id as string;
    const first = await rawLogin(h.app, username, { password: NEW_PASSWORD });
    await h.app.inject({ method: 'POST', url: '/api/v2/auth/change-password', headers: authHeaders(first.token), payload: { currentPassword: NEW_PASSWORD, newPassword: NEW_PASSWORD + '2' } });
    const tok = await login(h.app, username, { password: NEW_PASSWORD + '2' });
    const preActive = (await h.pool.query('SELECT id FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL', [id])).rows.map((r) => r.id as string);

    const off = await h.app.inject({
      method: 'POST',
      url: `/users/${id}/deactivate`,
      headers: formHeaders(admin),
      payload: formBody({ _idempotencyKey: `up-toggle-off-${Date.now()}` }),
    });
    expect(off.statusCode, off.body).toBe(302);
    expect(decodeURIComponent(String(off.headers.location))).toContain('已停用用户');
    const me = await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: sessionCookie(tok) });
    expect(me.statusCode).toBe(401);
    const revoked = (await h.pool.query('SELECT revoked_reason FROM auth_sessions WHERE id = ANY($1::text[])', [preActive])).rows;
    for (const s of revoked) expect(s.revoked_reason).toBe('deactivated');
    const loginTry = await rawLogin(h.app, username, { password: NEW_PASSWORD + '2' });
    expect(loginTry.statusCode).toBe(403);
    expect(loginTry.body).toMatchObject({ success: false, error: { code: 'AUTH_ACCOUNT_DISABLED' } });

    await h.pool.query(`UPDATE users SET failed_login_count = 3, locked_until = now() + interval '10 minutes' WHERE id = $1`, [id]);
    const on = await h.app.inject({
      method: 'POST',
      url: `/users/${id}/activate`,
      headers: formHeaders(admin),
      payload: formBody({ _idempotencyKey: `up-toggle-on-${Date.now()}` }),
    });
    expect(on.statusCode, on.body).toBe(302);
    expect(decodeURIComponent(String(on.headers.location))).toContain('已启用用户');
    const after = (await h.pool.query('SELECT is_active, failed_login_count, locked_until FROM users WHERE id = $1', [id])).rows[0];
    expect(after).toMatchObject({ is_active: true, failed_login_count: 0, locked_until: null });
    const relogin = await rawLogin(h.app, username, { password: NEW_PASSWORD + '2' });
    expect(relogin.statusCode).toBe(200);
    const self = await h.app.inject({
      method: 'POST',
      url: '/users/USR-T-ADMIN/deactivate',
      headers: formHeaders(admin),
      payload: formBody({ _idempotencyKey: `up-self-${Date.now()}` }),
    });
    expect(self.statusCode).toBe(400);
    expect(self.body).toContain('class="form-error"');
    expect(self.body).toContain('不能停用当前登录账号');
    const missing = await h.app.inject({
      method: 'POST',
      url: '/users/USR-NOPE/deactivate',
      headers: formHeaders(admin),
      payload: formBody({ _idempotencyKey: `up-missing-${Date.now()}` }),
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.body).toContain('class="form-error"');
    // 表单非 urlencoded 提交 → 415；错误页仍保持 no-store
    const nonForm = await h.app.inject({ method: 'POST', url: `/users/${id}/activate`, headers: { ...authHeaders(admin), 'content-type': 'application/json' }, payload: {} });
    expect(nonForm.statusCode).toBe(415);
    expect(missing.headers['cache-control']).toBe('no-store');
  });

  it('?notice= 成功提示 .notice 渲染（长度 >200 被 querystring schema 拒绝 400）；GET /users 列表展示新建用户行与状态徽标', async () => {
    const admin = await adminToken();
    const username = `${PREFIX}list`;
    const created = await h.app.inject({
      method: 'POST',
      url: '/users',
      headers: formHeaders(admin),
      payload: formBody({ username, displayName: '列表用户', password: NEW_PASSWORD, role_engineer: 'on', _idempotencyKey: `up-list-c-${Date.now()}` }),
    });
    expect(created.statusCode).toBe(302);
    const notice = await h.app.inject({ method: 'GET', url: `/users?notice=${encodeURIComponent('已创建用户 ' + username)}`, headers: { ...sessionCookie(admin), accept: 'text/html' } });
    expect(notice.statusCode).toBe(200);
    expect(notice.body).toContain('class="notice"');
    expect(notice.body).toContain(`已创建用户 ${username}`);
    expect(notice.body).toContain(username);
    expect(notice.body).toContain('列表用户');
    expect(notice.body).toContain('需改密');
    expect(notice.body).toContain(`action="/users/`);
    const longNotice = 'x'.repeat(201);
    const rejected = await h.app.inject({ method: 'GET', url: `/users?notice=${longNotice}`, headers: { ...sessionCookie(admin), accept: 'text/html' } });
    expect(rejected.statusCode).toBe(400);
  });

  it('表单幂等：同 _idempotencyKey 同载荷重放不重复建号/审计/outbox；同 key 不同载荷 409 .form-error', async () => {
    const admin = await adminToken();
    const key = `up-idem-${Date.now()}`;
    const body = formBody({ username: `${PREFIX}idem`, displayName: '幂等用户', password: NEW_PASSWORD, role_viewer: 'on', _idempotencyKey: key });
    const beforeAudit = await auditCount(h.pool, `action = 'rbac.user.created'`, []);
    const a = await h.app.inject({ method: 'POST', url: '/users', headers: formHeaders(admin), payload: body });
    expect(a.statusCode, a.body).toBe(302);
    const b = await h.app.inject({ method: 'POST', url: '/users', headers: formHeaders(admin), payload: body });
    expect(b.statusCode, b.body).toBe(302);
    expect(await auditCount(h.pool, `action = 'rbac.user.created'`, [])).toBe(beforeAudit + 1);
    const count = await h.pool.query('SELECT count(*)::int AS c FROM users WHERE username = $1', [`${PREFIX}idem`]);
    expect(count.rows[0].c).toBe(1);
    const c = await h.app.inject({ method: 'POST', url: '/users', headers: formHeaders(admin), payload: formBody({ username: `${PREFIX}idem2`, displayName: '幂等用户', password: NEW_PASSWORD, role_viewer: 'on', _idempotencyKey: key }) });
    expect(c.statusCode).toBe(409);
    expect(c.body).toContain('class="form-error"');
    expect(c.body).toContain('幂等键已用于不同的请求内容');
  });
});
