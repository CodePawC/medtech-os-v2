import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHarness, rawLogin, login, authHeaders, sessionCookie, type TestHarness } from './auth-fixture.js';
import { DEFAULT_ADMIN, SEED_DICTIONARIES, SEED_PERMISSIONS, SEED_ROLES, SEED_SITE_SETTINGS, seedRolePermissions } from '../../server/db/seed-data.js';
import { PERMISSION_CATALOG, ROLE_CATALOG, ROLE_PERMISSION_SEED } from '../../server/shared/rbac.js';
import { verifyPassword } from '../../server/modules/auth/password.js';
import { auditCount, outboxCount } from './auth-fixture.js';

let h: TestHarness;

beforeAll(async () => {
  h = await createHarness();
});

afterAll(async () => {
  await h.close();
});

describe('RBAC 集成：用户/角色/权限写命令（事务 + 幂等 + 审计 + outbox）、种子一致性与 SSR 流程', () => {
  it('种子一致性：DB 角色/权限点/角色权限映射/默认管理员/字典/站点设置与目录一致；默认管理员哈希为规范 scrypt 且 must_change_password=true', async () => {
    const roles = (await h.pool.query('SELECT code, name, description, is_system FROM roles ORDER BY code')).rows;
    expect(roles.map((r) => r.code)).toEqual(SEED_ROLES.map((r) => r.code));
    for (const r of ROLE_CATALOG) {
      const row = roles.find((x) => x.code === r.code)!;
      expect(row).toMatchObject({ name: r.name, description: r.description, is_system: true });
    }
    const perms = (await h.pool.query('SELECT key, module, description FROM permissions ORDER BY key')).rows;
    expect(perms).toEqual([...SEED_PERMISSIONS].map((p) => ({ key: p.key, module: p.module, description: p.description })).sort((a, b) => a.key.localeCompare(b.key)));
    const rp = (await h.pool.query('SELECT role_code, permission_key FROM role_permissions ORDER BY role_code, permission_key')).rows;
    const expectedRp = seedRolePermissions().map((x) => ({ role_code: x.roleCode, permission_key: x.permissionKey })).sort((a, b) => a.role_code.localeCompare(b.role_code) || a.permission_key.localeCompare(b.permission_key));
    expect(rp).toEqual(expectedRp);
    const admin = (await h.pool.query(`SELECT id, username, display_name, password_hash, must_change_password, is_active FROM users WHERE id = $1`, [DEFAULT_ADMIN.id])).rows[0];
    expect(admin).toMatchObject({ id: 'USR-0001', username: 'admin', display_name: DEFAULT_ADMIN.displayName, must_change_password: true, is_active: true });
    expect(admin.password_hash).toBe(DEFAULT_ADMIN.passwordHash);
    expect(admin.password_hash).toMatch(/^scrypt\$N=32768,r=8,p=1\$/);
    expect(await verifyPassword(DEFAULT_ADMIN.initialPasswordHint, admin.password_hash)).toBe(true);
    const adminRoles = await h.pool.query('SELECT role_code FROM user_roles WHERE user_id = $1', [DEFAULT_ADMIN.id]);
    expect(adminRoles.rows.map((r) => r.role_code)).toEqual(['admin']);
    const dicts = (await h.pool.query('SELECT category, code, label, sort_order FROM dictionaries ORDER BY sort_order, code')).rows;
    expect(dicts.map((d) => ({ category: d.category, code: d.code, label: d.label, sortOrder: d.sort_order }))).toEqual([...SEED_DICTIONARIES]);
    const settings = (await h.pool.query('SELECT key, value, description FROM site_settings ORDER BY key')).rows;
    expect(settings).toEqual([...SEED_SITE_SETTINGS].sort((a, b) => a.key.localeCompare(b.key)));
    expect(SEED_PERMISSIONS).toBe(PERMISSION_CATALOG);
    expect(SEED_ROLES).toBe(ROLE_CATALOG);
    expect(Object.keys(ROLE_PERMISSION_SEED)).toEqual(['admin', 'auditor', 'engineer', 'viewer']);
  });

  it('PUT /users/:id/roles：整体替换角色 + 审计 rbac.user.roles_assigned + outbox 同事务；缺角色 400；不存在用户 404；空角色 400；幂等键重试返回首次结果', async () => {
    const admin = await login(h.app, 'it_admin');
    const idem = `it-roles-${Date.now()}`;
    const beforeAudit = await auditCount(h.pool, `action = 'rbac.user.roles_assigned' AND entity_id = 'USR-T-VIEW'`, []);
    const beforeOutbox = await outboxCount(h.pool, `event_type = 'rbac.user.roles_assigned' AND entity_id = 'USR-T-VIEW'`, []);
    const res = await h.app.inject({ method: 'PUT', url: '/api/v2/users/USR-T-VIEW/roles', headers: authHeaders(admin, { 'idempotency-key': idem }), payload: { roles: ['engineer', 'viewer', 'engineer'] } });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { data: { user: { id: string; roles: string[]; permissions: string[] } } };
    expect(body.data.user.id).toBe('USR-T-VIEW');
    expect(body.data.user.roles).toEqual(['engineer', 'viewer']);
    expect(body.data.user.permissions).toEqual(expect.arrayContaining(['equipment:write', 'workorder:dispatch', 'equipment:read']));
    expect(await auditCount(h.pool, `action = 'rbac.user.roles_assigned' AND entity_id = 'USR-T-VIEW'`, [])).toBe(beforeAudit + 1);
    expect(await outboxCount(h.pool, `event_type = 'rbac.user.roles_assigned' AND entity_id = 'USR-T-VIEW'`, [])).toBe(beforeOutbox + 1);
    const audit = await h.pool.query(`SELECT actor_id, actor_role, summary, detail FROM audit_logs WHERE action = 'rbac.user.roles_assigned' AND entity_id = 'USR-T-VIEW' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0]).toMatchObject({ actor_id: 'USR-T-ADMIN', actor_role: 'admin', detail: { roles: ['engineer', 'viewer'] } });
    const ob = await h.pool.query(`SELECT event_data FROM outbox_events WHERE event_type = 'rbac.user.roles_assigned' AND entity_id = 'USR-T-VIEW' ORDER BY id DESC LIMIT 1`);
    expect(ob.rows[0].event_data).toMatchObject({ roles: ['engineer', 'viewer'] });

    // 同幂等键重试（新请求 requestId 不同）：返回首次结果，不重复写审计/outbox
    const retry = await h.app.inject({ method: 'PUT', url: '/api/v2/users/USR-T-VIEW/roles', headers: authHeaders(admin, { 'idempotency-key': idem }), payload: { roles: ['engineer', 'viewer', 'engineer'] } });
    expect(retry.statusCode).toBe(200);
    expect(retry.json()).toEqual(res.json());
    expect(await auditCount(h.pool, `action = 'rbac.user.roles_assigned' AND entity_id = 'USR-T-VIEW'`, [])).toBe(beforeAudit + 1);
    expect(await outboxCount(h.pool, `event_type = 'rbac.user.roles_assigned' AND entity_id = 'USR-T-VIEW'`, [])).toBe(beforeOutbox + 1);
    // 同幂等键不同载荷 → 409 IDEMPOTENCY_MISMATCH
    const conflict = await h.app.inject({ method: 'PUT', url: '/api/v2/users/USR-T-VIEW/roles', headers: authHeaders(admin, { 'idempotency-key': idem }), payload: { roles: ['viewer'] } });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json()).toMatchObject({ success: false, error: { code: 'IDEMPOTENCY_MISMATCH' } });
    // 同幂等键换目标用户（同载荷）同样 409：userId 属于业务载荷
    const otherUser = await h.app.inject({ method: 'PUT', url: '/api/v2/users/USR-T-ENG/roles', headers: authHeaders(admin, { 'idempotency-key': idem }), payload: { roles: ['engineer', 'viewer', 'engineer'] } });
    expect(otherUser.statusCode).toBe(409);
    expect(otherUser.json()).toMatchObject({ success: false, error: { code: 'IDEMPOTENCY_MISMATCH' } });
    // 角色权限写命令：同 key 重放返回首次结果、不同载荷 409、不重复写审计/outbox
    const permIdem = `it-perm-${Date.now()}`;
    const originalEng = [...ROLE_PERMISSION_SEED.engineer];
    try {
      const pa = await auditCount(h.pool, `action = 'rbac.role.permissions_set' AND entity_id = 'engineer'`, []);
      const po = await outboxCount(h.pool, `event_type = 'rbac.role.permissions_set' AND entity_id = 'engineer'`, []);
      const p1 = await h.app.inject({ method: 'PUT', url: '/api/v2/roles/engineer/permissions', headers: authHeaders(admin, { 'idempotency-key': permIdem }), payload: { permissions: originalEng } });
      expect(p1.statusCode).toBe(200);
      const p2 = await h.app.inject({ method: 'PUT', url: '/api/v2/roles/engineer/permissions', headers: authHeaders(admin, { 'idempotency-key': permIdem }), payload: { permissions: originalEng } });
      expect(p2.statusCode).toBe(200);
      expect(p2.json()).toEqual(p1.json());
      expect(await auditCount(h.pool, `action = 'rbac.role.permissions_set' AND entity_id = 'engineer'`, [])).toBe(pa + 1);
      expect(await outboxCount(h.pool, `event_type = 'rbac.role.permissions_set' AND entity_id = 'engineer'`, [])).toBe(po + 1);
      const p3 = await h.app.inject({ method: 'PUT', url: '/api/v2/roles/engineer/permissions', headers: authHeaders(admin, { 'idempotency-key': permIdem }), payload: { permissions: ['equipment:read'] } });
      expect(p3.statusCode).toBe(409);
      expect(p3.json()).toMatchObject({ success: false, error: { code: 'IDEMPOTENCY_MISMATCH' } });
      const p4 = await h.app.inject({ method: 'PUT', url: '/api/v2/roles/viewer/permissions', headers: authHeaders(admin, { 'idempotency-key': permIdem }), payload: { permissions: originalEng } });
      expect(p4.statusCode).toBe(409);
    } finally {
      const restoreEng = await h.app.inject({ method: 'PUT', url: '/api/v2/roles/engineer/permissions', headers: authHeaders(admin), payload: { permissions: originalEng } });
      expect(restoreEng.statusCode).toBe(200);
    }

    // 错误分支
    const missingRole = await h.app.inject({ method: 'PUT', url: '/api/v2/users/USR-T-VIEW/roles', headers: authHeaders(admin), payload: { roles: ['viewer', 'nope'] } });
    expect(missingRole.statusCode).toBe(400);
    expect(missingRole.json()).toMatchObject({ success: false, error: { code: 'AUTH_ROLE_NOT_FOUND', details: { roles: ['nope'] } } });
    const missingUser = await h.app.inject({ method: 'PUT', url: '/api/v2/users/USR-NOPE/roles', headers: authHeaders(admin), payload: { roles: ['viewer'] } });
    expect(missingUser.statusCode).toBe(404);
    expect(missingUser.json()).toMatchObject({ success: false, error: { code: 'AUTH_USER_NOT_FOUND' } });
    const empty = await h.app.inject({ method: 'PUT', url: '/api/v2/users/USR-T-VIEW/roles', headers: authHeaders(admin), payload: { roles: [] } });
    expect(empty.statusCode).toBe(400);
    const unknownField = await h.app.inject({ method: 'PUT', url: '/api/v2/users/USR-T-VIEW/roles', headers: authHeaders(admin), payload: { roles: ['viewer'], extra: 1 } });
    expect(unknownField.statusCode).toBe(400);
    // 恢复夹具角色
    const restore = await h.app.inject({ method: 'PUT', url: '/api/v2/users/USR-T-VIEW/roles', headers: authHeaders(admin), payload: { roles: ['viewer'] } });
    expect(restore.statusCode).toBe(200);
  });

  it('PUT /roles/:code/permissions：整体替换 + 审计 rbac.role.permissions_set + outbox 同事务；角色不存在 404；权限点不存在 400；未知字段 400；变更后实时生效', async () => {
    const admin = await login(h.app, 'it_admin');
    const original = [...ROLE_PERMISSION_SEED.engineer];
    try {
      const beforeAudit = await auditCount(h.pool, `action = 'rbac.role.permissions_set' AND entity_id = 'engineer'`, []);
      const beforeOutbox = await outboxCount(h.pool, `event_type = 'rbac.role.permissions_set' AND entity_id = 'engineer'`, []);
      const next = original.filter((p) => p !== 'equipment:write');
      const res = await h.app.inject({ method: 'PUT', url: '/api/v2/roles/engineer/permissions', headers: authHeaders(admin), payload: { permissions: [...next, 'equipment:read'] } });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { data: { role: { code: string; permissions: string[]; isSystem: boolean } } };
      expect(body.data.role.code).toBe('engineer');
      expect(body.data.role.isSystem).toBe(true);
      expect(body.data.role.permissions).toEqual([...next].sort());
      expect(await auditCount(h.pool, `action = 'rbac.role.permissions_set' AND entity_id = 'engineer'`, [])).toBe(beforeAudit + 1);
      expect(await outboxCount(h.pool, `event_type = 'rbac.role.permissions_set' AND entity_id = 'engineer'`, [])).toBe(beforeOutbox + 1);
      const ob = await h.pool.query(`SELECT event_data FROM outbox_events WHERE event_type = 'rbac.role.permissions_set' AND entity_id = 'engineer' ORDER BY id DESC LIMIT 1`);
      expect(ob.rows[0].event_data).toMatchObject({ permissions: [...next].sort() });
      // 角色列表包含最新映射；权限点目录与目录常量一致
      const roles = await h.app.inject({ method: 'GET', url: '/api/v2/roles', headers: sessionCookie(admin) });
      expect(roles.statusCode).toBe(200);
      const roleList = (roles.json() as { data: { roles: Array<{ code: string; permissions: string[] }> } }).data.roles;
      expect(roleList.find((r) => r.code === 'engineer')!.permissions).toEqual([...next].sort());
      const perms = await h.app.inject({ method: 'GET', url: '/api/v2/permissions', headers: sessionCookie(admin) });
      expect(perms.statusCode).toBe(200);
      expect((perms.json() as { data: { permissions: Array<{ key: string }> } }).data.permissions.map((p) => p.key)).toEqual(expect.arrayContaining(Object.values(PERMISSION_CATALOG).map((p) => p.key)));

      const missingRole = await h.app.inject({ method: 'PUT', url: '/api/v2/roles/nope/permissions', headers: authHeaders(admin), payload: { permissions: ['equipment:read'] } });
      expect(missingRole.statusCode).toBe(404);
      expect(missingRole.json()).toMatchObject({ success: false, error: { code: 'AUTH_ROLE_NOT_FOUND' } });
      const missingPerm = await h.app.inject({ method: 'PUT', url: '/api/v2/roles/engineer/permissions', headers: authHeaders(admin), payload: { permissions: ['equipment:read', 'no:such:perm'] } });
      expect(missingPerm.statusCode).toBe(400);
      expect(missingPerm.json()).toMatchObject({ success: false, error: { code: 'AUTH_PERMISSION_NOT_FOUND', details: { permissions: ['no:such:perm'] } } });
      const unknownField = await h.app.inject({ method: 'PUT', url: '/api/v2/roles/engineer/permissions', headers: authHeaders(admin), payload: { permissions: ['equipment:read'], extra: 1 } });
      expect(unknownField.statusCode).toBe(400);
    } finally {
      const restore = await h.app.inject({ method: 'PUT', url: '/api/v2/roles/engineer/permissions', headers: authHeaders(admin), payload: { permissions: original } });
      expect(restore.statusCode).toBe(200);
    }
  });

  it('种子默认管理员 admin 首次登录：成功返回 mustChangePassword=true，业务路由被 403 AUTH_PASSWORD_CHANGE_REQUIRED 拦截（不修改种子数据）', async () => {
    const out = await rawLogin(h.app, 'admin', { password: DEFAULT_ADMIN.initialPasswordHint });
    expect(out.statusCode).toBe(200);
    const body = out.body as { data: { user: { id: string; roles: string[]; mustChangePassword: boolean } } };
    expect(body.data.user).toMatchObject({ id: 'USR-0001', roles: ['admin'], mustChangePassword: true });
    const blocked = await h.app.inject({ method: 'GET', url: '/api/v2/users', headers: sessionCookie(out.token) });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json()).toMatchObject({ success: false, error: { code: 'AUTH_PASSWORD_CHANGE_REQUIRED' } });
    // 清理该会话/审计/outbox（保留种子管理员原样：哈希、must_change_password=true）
    await h.pool.query(`DELETE FROM outbox_events WHERE entity_id IN (SELECT id FROM auth_sessions WHERE user_id = 'USR-0001') OR entity_id = 'USR-0001'`);
    await h.pool.query(`DELETE FROM audit_logs WHERE actor_id = 'USR-0001' OR entity_id IN (SELECT id FROM auth_sessions WHERE user_id = 'USR-0001')`);
    await h.pool.query(`DELETE FROM auth_sessions WHERE user_id = 'USR-0001'`);
    await h.pool.query(`UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = NULL WHERE id = 'USR-0001'`);
    const admin = (await h.pool.query(`SELECT password_hash, must_change_password, failed_login_count, locked_until FROM users WHERE id = 'USR-0001'`)).rows[0];
    expect(admin).toMatchObject({ password_hash: DEFAULT_ADMIN.passwordHash, must_change_password: true, failed_login_count: 0, locked_until: null });
  });

  it('审计日志覆盖：登录/失败/角色变更/权限变更均写 audit_logs 且可按 entity/action/actorId 查询；口令与令牌绝不入审计', async () => {
    const admin = await login(h.app, 'it_admin');
    const audit = await h.app.inject({ method: 'GET', url: '/api/v2/audit-logs?entity=role&action=rbac.role.permissions_set&page=1&pageSize=10', headers: sessionCookie(admin) });
    expect(audit.statusCode).toBe(200);
    const logs = (audit.json() as { data: { logs: Array<{ action: string; entity: string; actorId: string }> } }).data.logs;
    expect(logs.length).toBeGreaterThanOrEqual(1);
    for (const l of logs) {
      expect(l.action).toBe('rbac.role.permissions_set');
      expect(l.entity).toBe('role');
    }
    // 按 actorId 过滤
    const byActor = await h.app.inject({ method: 'GET', url: '/api/v2/audit-logs?actorId=USR-T-ADMIN&page=1&pageSize=100', headers: sessionCookie(admin) });
    expect(byActor.statusCode).toBe(200);
    const actorLogs = (byActor.json() as { data: { logs: Array<{ actorId: string | null; action: string }> } }).data.logs;
    expect(actorLogs.length).toBeGreaterThanOrEqual(1);
    for (const l of actorLogs) expect(l.actorId).toBe('USR-T-ADMIN');
    expect(actorLogs.map((l) => l.action)).toEqual(expect.arrayContaining(['auth.login', 'rbac.user.roles_assigned', 'rbac.role.permissions_set']));

    // 失败登录写审计（actor_role=anonymous），随后成功登录写 auth.login
    const beforeFailed = await auditCount(h.pool, `action = 'auth.login.failed' AND entity_id = 'USR-T-ENG'`, []);
    const failed = await rawLogin(h.app, 'it_engineer', { password: 'Wrong#Passw0rd!2026' });
    expect(failed.statusCode).toBe(401);
    expect(await auditCount(h.pool, `action = 'auth.login.failed' AND entity_id = 'USR-T-ENG'`, [])).toBe(beforeFailed + 1);
    const failedRow = await h.pool.query(`SELECT actor_id, actor_role, summary FROM audit_logs WHERE action = 'auth.login.failed' AND entity_id = 'USR-T-ENG' ORDER BY id DESC LIMIT 1`);
    expect(failedRow.rows[0]).toMatchObject({ actor_id: 'USR-T-ENG', actor_role: 'anonymous' });
    const engToken = await login(h.app, 'it_engineer');
    const engSession = (await h.pool.query('SELECT id FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1', ['USR-T-ENG'])).rows[0].id as string;
    expect(engToken).not.toBe('');
    expect(await auditCount(h.pool, `action = 'auth.login' AND entity_id = $1`, [engSession])).toBe(1);

    // 敏感信息绝不入审计：任何审计行的 detail/summary 不含口令、scrypt 哈希或会话明文 token
    const leak = await h.pool.query(
      `SELECT count(*)::int AS c FROM audit_logs
        WHERE detail::text ILIKE '%scrypt$%' OR detail::text ILIKE '%Passw0rd%' OR summary ILIKE '%Passw0rd%' OR detail::text LIKE $1 OR summary LIKE $1`,
      [`%${admin}%`],
    );
    expect(leak.rows[0].c).toBe(0);
    const outboxLeak = await h.pool.query(
      `SELECT count(*)::int AS c FROM outbox_events WHERE event_data::text ILIKE '%scrypt$%' OR event_data::text ILIKE '%Passw0rd%' OR event_data::text LIKE $1`,
      [`%${admin}%`],
    );
    expect(outboxLeak.rows[0].c).toBe(0);
  });
});
