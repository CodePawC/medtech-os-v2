import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  createHarness,
  login,
  rawLogin,
  authHeaders,
  sessionCookie,
  auditCount,
  outboxCount,
  TEST_PASSWORD,
  type TestHarness,
} from './auth-fixture.js';
import { RbacService } from '../../server/modules/auth/rbac.service.js';
import { verifyPassword } from '../../server/modules/auth/password.js';
import type { AuthenticatedPrincipal } from '../../server/modules/auth/auth.types.js';

/**
 * 用户管理最小闭环 API 集成（真实 PG）：
 * POST /api/v2/users、POST /api/v2/users/:id/reset-password、/activate、/deactivate。
 * 自清：按用户名前缀 ua_ 清 users/user_roles/auth_sessions 及对应 audit/outbox/idempotency_keys（夹具 cleanupTestData 不覆盖新增用户）。
 * 测试口令不含 password/123456/qwerty/admin/medtech 片段，且绝不写入审计/outbox。
 */
const NEW_PASSWORD = 'Init#Key2026!Xy';
const RESET_PASSWORD = 'Reset#Key2026!Qp';
const PREFIX = 'ua_';

let h: TestHarness;
let rbac: RbacService;

async function cleanupUa(): Promise<void> {
  const pool = h.pool;
  const idsRes = await pool.query<{ id: string }>(`SELECT id FROM users WHERE username LIKE $1`, [`${PREFIX}%`]);
  const ids = idsRes.rows.map((r) => r.id);
  if (ids.length > 0) {
    // 先取会话 ID（审计/outbox 的 entity_id 指向会话），再删会话/角色/用户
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
  // 幂等键可能记录新建用户为 actor（USR-T-ADMIN 的 rbac.user.* 命令），无需按 actor 清理（夹具只保留自己的键，重复清理无副作用）
}

async function adminToken(): Promise<string> {
  return login(h.app, 'it_admin');
}

describe('用户管理 API 集成：创建/重置口令/启停（命令 + 审计/outbox + 会话吊销 + 保护规则）', () => {
  beforeAll(async () => {
    h = await createHarness();
    rbac = new RbacService({ pool: h.pool });
    await cleanupUa();
  });

  afterAll(async () => {
    await cleanupUa();
    await h.close();
  });

  it('POST /api/v2/users：201 返回用户视图（无 password_hash）；角色去重排序；users/user_roles/审计/outbox 同事务；must_change_password=true；id 为 USR-+20hex', async () => {
    const admin = await adminToken();
    const username = `${PREFIX}create`;
    const idem = `ua-create-${Date.now()}`;
    const beforeAudit = await auditCount(h.pool, `action = 'rbac.user.created'`, []);
    const beforeOutbox = await outboxCount(h.pool, `event_type = 'rbac.user.created'`, []);
    const res = await h.app.inject({
      method: 'POST',
      url: '/api/v2/users',
      headers: authHeaders(admin, { 'idempotency-key': idem }),
      payload: { username: `  ${username.toUpperCase()}  `, displayName: ' 测试用户  ', roleCodes: ['viewer', 'auditor', 'viewer'], password: NEW_PASSWORD },
    });
    expect(res.statusCode, res.body).toBe(201);
    const body = res.json() as { success: boolean; data: { user: Record<string, unknown> } };
    expect(body.success).toBe(true);
    const user = body.data.user;
    expect(user).toMatchObject({ username, displayName: '测试用户', roles: ['auditor', 'viewer'], mustChangePassword: true, isActive: true });
    expect(user.id).toMatch(/^USR-[0-9a-f]{20}$/);
    expect(user.permissions).toEqual(expect.arrayContaining(['users:read']));
    expect(JSON.stringify(body)).not.toContain('password_hash');
    expect(JSON.stringify(body)).not.toContain('scrypt$');
    const id = user.id as string;
    const row = (await h.pool.query('SELECT password_hash, must_change_password, is_active FROM users WHERE id = $1', [id])).rows[0];
    expect(row.must_change_password).toBe(true);
    expect(row.is_active).toBe(true);
    expect(row.password_hash).toMatch(/^scrypt\$/);
    expect(await verifyPassword(NEW_PASSWORD, row.password_hash)).toBe(true);
    const roles = (await h.pool.query('SELECT role_code FROM user_roles WHERE user_id = $1 ORDER BY role_code', [id])).rows.map((r) => r.role_code);
    expect(roles).toEqual(['auditor', 'viewer']);
    expect(await auditCount(h.pool, `action = 'rbac.user.created'`, [])).toBe(beforeAudit + 1);
    expect(await outboxCount(h.pool, `event_type = 'rbac.user.created'`, [])).toBe(beforeOutbox + 1);
    const audit = (await h.pool.query(`SELECT actor_id, actor_role, summary, detail, entity_id, entity_version FROM audit_logs WHERE action = 'rbac.user.created' AND entity_id = $1`, [id])).rows[0];
    expect(audit).toMatchObject({ actor_id: 'USR-T-ADMIN', actor_role: 'admin', summary: '创建用户', entity_version: 1 });
    expect(audit.detail).toEqual({ username, roles: ['auditor', 'viewer'] });
    expect(JSON.stringify(audit)).not.toContain(NEW_PASSWORD);
    expect(JSON.stringify(audit)).not.toContain('scrypt$');
    const outbox = (await h.pool.query(`SELECT entity_id, event_data FROM outbox_events WHERE event_type = 'rbac.user.created' AND entity_id = $1`, [id])).rows[0];
    expect(JSON.stringify(outbox.event_data)).not.toContain(NEW_PASSWORD);
    expect(JSON.stringify(outbox.event_data)).not.toContain('scrypt$');
  });

  it('幂等键重放：同 key 同载荷返回首次结果且不重复审计/outbox；同 key 不同载荷 409 IDEMPOTENCY_MISMATCH', async () => {
    const admin = await adminToken();
    const idem = `ua-idem-${Date.now()}`;
    const payload = { username: `${PREFIX}idem`, displayName: '幂等用户', roleCodes: ['viewer'], password: NEW_PASSWORD };
    const beforeAudit = await auditCount(h.pool, `action = 'rbac.user.created'`, []);
    const beforeOutbox = await outboxCount(h.pool, `event_type = 'rbac.user.created'`, []);
    const a = await h.app.inject({ method: 'POST', url: '/api/v2/users', headers: authHeaders(admin, { 'idempotency-key': idem }), payload });
    expect(a.statusCode, a.body).toBe(201);
    const b = await h.app.inject({ method: 'POST', url: '/api/v2/users', headers: authHeaders(admin, { 'idempotency-key': idem }), payload });
    expect(b.statusCode, b.body).toBe(201);
    expect((b.json() as { data: { user: { id: string } } }).data.user.id).toBe((a.json() as { data: { user: { id: string } } }).data.user.id);
    expect(await auditCount(h.pool, `action = 'rbac.user.created'`, [])).toBe(beforeAudit + 1);
    expect(await outboxCount(h.pool, `event_type = 'rbac.user.created'`, [])).toBe(beforeOutbox + 1);
    const c = await h.app.inject({ method: 'POST', url: '/api/v2/users', headers: authHeaders(admin, { 'idempotency-key': idem }), payload: { ...payload, displayName: '另一个名字' } });
    expect(c.statusCode).toBe(409);
    expect(c.json()).toMatchObject({ success: false, error: { code: 'IDEMPOTENCY_MISMATCH' } });
  });

  it('建号校验：用户名重复 409 CONFLICT；弱口令 400 AUTH_WEAK_PASSWORD；未知角色 400 AUTH_ROLE_NOT_FOUND；空角色 400；未知字段 400；存在角色但弱口令同测', async () => {
    const admin = await adminToken();
    const ok = await h.app.inject({ method: 'POST', url: '/api/v2/users', headers: authHeaders(admin), payload: { username: `${PREFIX}dup`, displayName: '重复', roleCodes: ['viewer'], password: NEW_PASSWORD } });
    expect(ok.statusCode).toBe(201);
    const dup = await h.app.inject({ method: 'POST', url: '/api/v2/users', headers: authHeaders(admin), payload: { username: `${PREFIX}dup`, displayName: '重复', roleCodes: ['viewer'], password: NEW_PASSWORD } });
    expect(dup.statusCode).toBe(409);
    expect(dup.json()).toMatchObject({ success: false, error: { code: 'CONFLICT' } });
    const weak = await h.app.inject({ method: 'POST', url: '/api/v2/users', headers: authHeaders(admin), payload: { username: `${PREFIX}weak`, displayName: '弱口令', roleCodes: ['viewer'], password: 'short' } });
    expect(weak.statusCode).toBe(400);
    expect(weak.json()).toMatchObject({ success: false, error: { code: 'AUTH_WEAK_PASSWORD' } });
    const weak2 = await h.app.inject({ method: 'POST', url: '/api/v2/users', headers: authHeaders(admin), payload: { username: `${PREFIX}weak2`, displayName: '弱口令', roleCodes: ['viewer'], password: 'Abcdef123456' } });
    expect(weak2.statusCode).toBe(400);
    expect(weak2.json()).toMatchObject({ success: false, error: { code: 'AUTH_WEAK_PASSWORD' } });
    const unknownRole = await h.app.inject({ method: 'POST', url: '/api/v2/users', headers: authHeaders(admin), payload: { username: `${PREFIX}norole`, displayName: '未知角色', roleCodes: ['viewer', 'ghost'], password: NEW_PASSWORD } });
    expect(unknownRole.statusCode).toBe(400);
    expect(unknownRole.json()).toMatchObject({ success: false, error: { code: 'AUTH_ROLE_NOT_FOUND' } });
    const noRoles = await h.app.inject({ method: 'POST', url: '/api/v2/users', headers: authHeaders(admin), payload: { username: `${PREFIX}empty`, displayName: '空角色', roleCodes: [], password: NEW_PASSWORD } });
    expect(noRoles.statusCode).toBe(400);
    const unknownField = await h.app.inject({ method: 'POST', url: '/api/v2/users', headers: authHeaders(admin), payload: { username: `${PREFIX}extra`, displayName: '多余字段', roleCodes: ['viewer'], password: NEW_PASSWORD, extra: 1 } });
    expect(unknownField.statusCode).toBe(400);
    expect(await auditCount(h.pool, `action = 'rbac.user.created' AND entity_id IN (SELECT id FROM users WHERE username = ANY($1::text[]))`, [[`${PREFIX}weak`, `${PREFIX}weak2`, `${PREFIX}norole`, `${PREFIX}empty`, `${PREFIX}extra`]])).toBe(0);
  });

  it('鉴权：未登录 401；auditor/engineer/viewer 对写接口 403（含重置/启停/建号）', async () => {
    const anon = await h.app.inject({ method: 'POST', url: '/api/v2/users', headers: { 'x-requested-with': 'XMLHttpRequest', origin: 'http://localhost:80' }, payload: { username: `${PREFIX}anon`, displayName: '匿名', roleCodes: ['viewer'], password: NEW_PASSWORD } });
    expect(anon.statusCode).toBe(401);
    for (const [username, role] of [['it_auditor', 'auditor'], ['it_engineer', 'engineer'], ['it_viewer', 'viewer']] as const) {
      const token = await login(h.app, username);
      const create = await h.app.inject({ method: 'POST', url: '/api/v2/users', headers: authHeaders(token), payload: { username: `${PREFIX}${role}`, displayName: '无权限', roleCodes: ['viewer'], password: NEW_PASSWORD } });
      expect(create.statusCode, role).toBe(403);
      expect(create.json()).toMatchObject({ success: false, error: { code: 'FORBIDDEN', details: { requiredPermission: 'users:write' } } });
      const reset = await h.app.inject({ method: 'POST', url: '/api/v2/users/USR-T-ADMIN/reset-password', headers: authHeaders(token), payload: { newPassword: NEW_PASSWORD } });
      expect(reset.statusCode, role).toBe(403);
      const deact = await h.app.inject({ method: 'POST', url: '/api/v2/users/USR-T-ADMIN/deactivate', headers: authHeaders(token), payload: {} });
      expect(deact.statusCode, role).toBe(403);
      const act = await h.app.inject({ method: 'POST', url: '/api/v2/users/USR-T-ADMIN/activate', headers: authHeaders(token), payload: {} });
      expect(act.statusCode, role).toBe(403);
    }
  });

  it('重置口令：旧会话全部 401 + revoked_reason=password_reset；must_change_password=true 且强制改密；旧口令失败、新口令成功；审计 rbac.user.password_reset + outbox，不泄露口令/哈希', async () => {
    const admin = await adminToken();
    const created = await h.app.inject({ method: 'POST', url: '/api/v2/users', headers: authHeaders(admin), payload: { username: `${PREFIX}reset`, displayName: '重置用户', roleCodes: ['viewer'], password: NEW_PASSWORD } });
    expect(created.statusCode).toBe(201);
    const id = (created.json() as { data: { user: { id: string } } }).data.user.id;
    // 新用户首登（must_change_password=true）改密后进入正常态，再创建第二个会话
    const firstLogin = await rawLogin(h.app, `${PREFIX}reset`, { password: NEW_PASSWORD });
    expect(firstLogin.statusCode).toBe(200);
    expect((firstLogin.body as { data: { user: { mustChangePassword: boolean } } }).data.user.mustChangePassword).toBe(true);
    const changed = await h.app.inject({ method: 'POST', url: '/api/v2/auth/change-password', headers: authHeaders(firstLogin.token), payload: { currentPassword: NEW_PASSWORD, newPassword: NEW_PASSWORD + '2' } });
    expect(changed.statusCode, changed.body).toBe(200);
    // 重置前的活跃会话（用改密后的 token 无效——change-password 会轮换会话；重新登录获得正常态会话）
    const active = await login(h.app, `${PREFIX}reset`, { password: NEW_PASSWORD + '2' });
    const rest = await rawLogin(h.app, `${PREFIX}reset`, { password: NEW_PASSWORD + '2' });
    expect(rest.statusCode).toBe(200);
    const preActive = (await h.pool.query('SELECT id FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL', [id])).rows.map((r) => r.id as string);
    expect(preActive.length).toBeGreaterThanOrEqual(2);
    const beforeAudit = await auditCount(h.pool, `action = 'rbac.user.password_reset'`, []);
    const beforeOutbox = await outboxCount(h.pool, `event_type = 'rbac.user.password_reset'`, []);
    const reset = await h.app.inject({ method: 'POST', url: `/api/v2/users/${id}/reset-password`, headers: authHeaders(admin), payload: { newPassword: RESET_PASSWORD } });
    expect(reset.statusCode, reset.body).toBe(200);
    const rbody = reset.json() as { data: { user: { mustChangePassword: boolean; isActive: boolean } } };
    expect(rbody.data.user).toMatchObject({ mustChangePassword: true, isActive: true });
    expect(JSON.stringify(rbody)).not.toContain('password_hash');
    expect(JSON.stringify(rbody)).not.toContain('scrypt$');
    // 旧会话全部失效
    for (const tok of [active, rest.token]) {
      const me = await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: sessionCookie(tok) });
      expect(me.statusCode).toBe(401);
    }
    const sessions = (await h.pool.query('SELECT id, revoked_reason FROM auth_sessions WHERE id = ANY($1::text[])', [preActive])).rows;
    expect(sessions.length).toBe(preActive.length);
    for (const s of sessions) expect(s.revoked_reason).toBe('password_reset');
    const stillActive = (await h.pool.query('SELECT count(*)::int AS c FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL', [id])).rows[0].c;
    expect(stillActive).toBe(0);
    // 旧口令失败、新口令成功且必须改密
    const oldTry = await rawLogin(h.app, `${PREFIX}reset`, { password: NEW_PASSWORD + '2' });
    expect(oldTry.statusCode).toBe(401);
    const newLogin = await rawLogin(h.app, `${PREFIX}reset`, { password: RESET_PASSWORD });
    expect(newLogin.statusCode).toBe(200);
    expect((newLogin.body as { data: { user: { mustChangePassword: boolean } } }).data.user.mustChangePassword).toBe(true);
    const blocked = await h.app.inject({ method: 'GET', url: '/api/v2/users', headers: sessionCookie(newLogin.token) });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json()).toMatchObject({ success: false, error: { code: 'AUTH_PASSWORD_CHANGE_REQUIRED' } });
    expect(await auditCount(h.pool, `action = 'rbac.user.password_reset'`, [])).toBe(beforeAudit + 1);
    expect(await outboxCount(h.pool, `event_type = 'rbac.user.password_reset'`, [])).toBe(beforeOutbox + 1);
    const audit = (await h.pool.query(`SELECT actor_id, summary, detail, entity_id FROM audit_logs WHERE action = 'rbac.user.password_reset' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [id])).rows[0];
    expect(audit).toMatchObject({ actor_id: 'USR-T-ADMIN', summary: '重置用户口令', entity_id: id });
    expect(audit.detail).toMatchObject({ username: `${PREFIX}reset` });
    expect(typeof audit.detail.revokedSessions).toBe('number');
    expect(JSON.stringify(audit)).not.toContain(RESET_PASSWORD);
    expect(JSON.stringify(audit)).not.toContain('scrypt$');
    // 弱口令 400 AUTH_WEAK_PASSWORD；不存在用户 404
    const weak = await h.app.inject({ method: 'POST', url: `/api/v2/users/${id}/reset-password`, headers: authHeaders(admin), payload: { newPassword: 'weak' } });
    expect(weak.statusCode).toBe(400);
    expect(weak.json()).toMatchObject({ success: false, error: { code: 'AUTH_WEAK_PASSWORD' } });
    const missing = await h.app.inject({ method: 'POST', url: '/api/v2/users/USR-NOPE/reset-password', headers: authHeaders(admin), payload: { newPassword: RESET_PASSWORD } });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ success: false, error: { code: 'AUTH_USER_NOT_FOUND' } });
  });

  it('停用：吊销全部未撤销会话 revoked_reason=deactivated；登录 403 AUTH_ACCOUNT_DISABLED；审计 rbac.user.deactivated + outbox；启用恢复并清 failed/locked；审计 rbac.user.activated + outbox', async () => {
    const admin = await adminToken();
    const created = await h.app.inject({ method: 'POST', url: '/api/v2/users', headers: authHeaders(admin), payload: { username: `${PREFIX}toggle`, displayName: '启停用户', roleCodes: ['viewer'], password: NEW_PASSWORD } });
    expect(created.statusCode).toBe(201);
    const id = (created.json() as { data: { user: { id: string } } }).data.user.id;
    const firstLogin = await rawLogin(h.app, `${PREFIX}toggle`, { password: NEW_PASSWORD });
    await h.app.inject({ method: 'POST', url: '/api/v2/auth/change-password', headers: authHeaders(firstLogin.token), payload: { currentPassword: NEW_PASSWORD, newPassword: NEW_PASSWORD + '2' } });
    const tok = await login(h.app, `${PREFIX}toggle`, { password: NEW_PASSWORD + '2' });
    const preActive = (await h.pool.query('SELECT id FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL', [id])).rows.map((r) => r.id as string);
    expect(preActive.length).toBeGreaterThanOrEqual(1);
    const beforeA = await auditCount(h.pool, `action = 'rbac.user.deactivated'`, []);
    const beforeO = await outboxCount(h.pool, `event_type = 'rbac.user.deactivated'`, []);
    const deact = await h.app.inject({ method: 'POST', url: `/api/v2/users/${id}/deactivate`, headers: authHeaders(admin), payload: {} });
    expect(deact.statusCode, deact.body).toBe(200);
    expect((deact.json() as { data: { user: { isActive: boolean } } }).data.user.isActive).toBe(false);
    const me = await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: sessionCookie(tok) });
    expect(me.statusCode).toBe(401);
    const revoked = (await h.pool.query('SELECT revoked_reason FROM auth_sessions WHERE id = ANY($1::text[])', [preActive])).rows;
    expect(revoked.length).toBe(preActive.length);
    for (const s of revoked) expect(s.revoked_reason).toBe('deactivated');
    const loginTry = await rawLogin(h.app, `${PREFIX}toggle`, { password: NEW_PASSWORD + '2' });
    expect(loginTry.statusCode).toBe(403);
    expect(loginTry.body).toMatchObject({ success: false, error: { code: 'AUTH_ACCOUNT_DISABLED' } });
    const auditD = (await h.pool.query(`SELECT actor_id, summary, detail FROM audit_logs WHERE action = 'rbac.user.deactivated' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [id])).rows[0];
    expect(auditD).toMatchObject({ actor_id: 'USR-T-ADMIN', summary: '停用用户' });
    expect(auditD.detail).toMatchObject({ username: `${PREFIX}toggle` });
    expect(await auditCount(h.pool, `action = 'rbac.user.deactivated'`, [])).toBe(beforeA + 1);
    expect(await outboxCount(h.pool, `event_type = 'rbac.user.deactivated'`, [])).toBe(beforeO + 1);
    // 人为写入失败计数/锁定时间，启用后清零
    await h.pool.query('UPDATE users SET failed_login_count = 3, locked_until = now() + interval \'10 minutes\' WHERE id = $1', [id]);
    const beforeActA = await auditCount(h.pool, `action = 'rbac.user.activated'`, []);
    const beforeActO = await outboxCount(h.pool, `event_type = 'rbac.user.activated'`, []);
    const act = await h.app.inject({ method: 'POST', url: `/api/v2/users/${id}/activate`, headers: authHeaders(admin), payload: {} });
    expect(act.statusCode, act.body).toBe(200);
    expect((act.json() as { data: { user: { isActive: boolean } } }).data.user.isActive).toBe(true);
    const after = (await h.pool.query('SELECT failed_login_count, locked_until, version FROM users WHERE id = $1', [id])).rows[0];
    expect(after.failed_login_count).toBe(0);
    expect(after.locked_until).toBeNull();
    expect(after.version).toBeGreaterThan(3);
    const auditA = (await h.pool.query(`SELECT actor_id, summary, detail FROM audit_logs WHERE action = 'rbac.user.activated' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [id])).rows[0];
    expect(auditA).toMatchObject({ actor_id: 'USR-T-ADMIN', summary: '启用用户' });
    expect(await auditCount(h.pool, `action = 'rbac.user.activated'`, [])).toBe(beforeActA + 1);
    expect(await outboxCount(h.pool, `event_type = 'rbac.user.activated'`, [])).toBe(beforeActO + 1);
    // 启用后可重新登录
    const relogin = await rawLogin(h.app, `${PREFIX}toggle`, { password: NEW_PASSWORD + '2' });
    expect(relogin.statusCode).toBe(200);
  });

  it('保护规则：不能停用自己 400；不能停用最后一个启用的 admin 409（临时停用种子 USR-0001 并在 finally 恢复）；不存在用户 404', async () => {
    const admin = await adminToken();
    const self = await h.app.inject({ method: 'POST', url: '/api/v2/users/USR-T-ADMIN/deactivate', headers: authHeaders(admin), payload: {} });
    expect(self.statusCode).toBe(400);
    expect(self.json()).toMatchObject({ success: false, error: { code: 'VALIDATION_ERROR', message: '不能停用当前登录账号' } });
    const missing = await h.app.inject({ method: 'POST', url: '/api/v2/users/USR-NOPE/deactivate', headers: authHeaders(admin), payload: {} });
    expect(missing.statusCode).toBe(404);
    // 最后一个启用 admin：临时停用种子 USR-0001（保留夹具 USR-T-ADMIN 为一个启用 admin），直接以非目标操作人调用 service 停用 USR-T-ADMIN
    await h.pool.query(`UPDATE users SET is_active = false WHERE id = 'USR-0001'`);
    try {
      const actor: AuthenticatedPrincipal = {
        userId: 'USR-T-AUD',
        role: 'auditor',
        permissions: ['users:write'],
        sessionId: 'SES-TEST',
        username: 'it_auditor',
        displayName: 'it_auditor',
        mustChangePassword: false,
      };
      await expect(rbac.deactivateUser(actor, 'USR-T-ADMIN', {})).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
      const stillActive = (await h.pool.query(`SELECT is_active FROM users WHERE id = 'USR-T-ADMIN'`)).rows[0].is_active;
      expect(stillActive).toBe(true);
    } finally {
      await h.pool.query(`UPDATE users SET is_active = true WHERE id = 'USR-0001'`);
    }
    // 与 USR-0001 均启用时，停用一个非自己 admin 成功（用新建 admin 用户验证完整性）
    const created = await h.app.inject({ method: 'POST', url: '/api/v2/users', headers: authHeaders(admin), payload: { username: `${PREFIX}adm2`, displayName: '第二管理员', roleCodes: ['admin'], password: NEW_PASSWORD } });
    expect(created.statusCode).toBe(201);
    const id2 = (created.json() as { data: { user: { id: string } } }).data.user.id;
    const off = await h.app.inject({ method: 'POST', url: `/api/v2/users/${id2}/deactivate`, headers: authHeaders(admin), payload: {} });
    expect(off.statusCode, off.body).toBe(200);
  });

  it('敏感信息全表扫描：audit_logs/outbox_events 不含新建口令/重置口令/scrypt 哈希（仅业务字段入审计）', async () => {
    const leakAudit = await h.pool.query(
      `SELECT count(*)::int AS c FROM audit_logs WHERE detail::text LIKE $1 OR detail::text LIKE $2 OR detail::text ILIKE '%scrypt$%'`,
      [`%${NEW_PASSWORD}%`, `%${RESET_PASSWORD}%`],
    );
    expect(leakAudit.rows[0].c).toBe(0);
    const leakOutbox = await h.pool.query(
      `SELECT count(*)::int AS c FROM outbox_events WHERE event_data::text LIKE $1 OR event_data::text LIKE $2 OR event_data::text ILIKE '%scrypt$%'`,
      [`%${NEW_PASSWORD}%`, `%${RESET_PASSWORD}%`],
    );
    expect(leakOutbox.rows[0].c).toBe(0);
    // 夹具种子账号保持可用
    const check = await rawLogin(h.app, 'it_admin', { password: TEST_PASSWORD });
    expect(check.statusCode).toBe(200);
  });
});
