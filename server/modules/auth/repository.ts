/**
 * auth/rbac/audit 数据访问层：本模块唯一允许出现 SQL 的位置（蓝图 §2.2 硬规则 2）。
 * 所有函数接受 pg.Pool（只读查询）或 pg.PoolClient（runCommand 事务内读写）。
 * 不缓存整文档；auth_sessions 关系表按 token_hash 单行查询（蓝图 §2.3 第 10 条）。
 */
import type pg from 'pg';

export type Db = pg.Pool | pg.PoolClient;

export interface UserRow {
  id: string;
  username: string;
  display_name: string;
  password_hash: string;
  must_change_password: boolean;
  is_active: boolean;
  failed_login_count: number;
  locked_until: Date | null;
  last_login_at: Date | null;
  password_changed_at: Date | null;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface SessionRow {
  id: string;
  user_id: string;
  token_hash: string;
  expires_at: Date;
  last_seen_at: Date | null;
  ip_address: string | null;
  user_agent: string | null;
  rotated_from: string | null;
  rotated_at: Date | null;
  revoked_at: Date | null;
  revoked_reason: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface SessionWithUserRow extends SessionRow {
  username: string;
  display_name: string;
  must_change_password: boolean;
  user_is_active: boolean;
  user_version: number;
}

export interface RoleRow {
  code: string;
  name: string;
  description: string;
  is_system: boolean;
  created_at: Date;
  updated_at: Date;
}

export interface PermissionRow {
  key: string;
  module: string;
  description: string;
  created_at: Date;
  updated_at: Date;
}

export interface AuditRow {
  id: string;
  request_id: string | null;
  actor_id: string | null;
  actor_role: string | null;
  action: string;
  entity: string;
  entity_id: string;
  entity_version: number | null;
  summary: string | null;
  created_at: Date;
}

const USER_COLS =
  'id, username, display_name, password_hash, must_change_password, is_active, failed_login_count, locked_until, last_login_at, password_changed_at, version, created_at, updated_at';
const SESSION_COLS =
  'id, user_id, token_hash, expires_at, last_seen_at, ip_address, user_agent, rotated_from, rotated_at, revoked_at, revoked_reason, created_at, updated_at';

// ---- users ----

export async function findUserByUsername(db: Db, username: string): Promise<UserRow | undefined> {
  const res = await db.query<UserRow>(`SELECT ${USER_COLS} FROM users WHERE username = $1`, [username]);
  return res.rows[0];
}

export async function findUserById(db: Db, id: string): Promise<UserRow | undefined> {
  const res = await db.query<UserRow>(`SELECT ${USER_COLS} FROM users WHERE id = $1`, [id]);
  return res.rows[0];
}

export async function lockUserById(client: pg.PoolClient, id: string): Promise<UserRow | undefined> {
  const res = await client.query<UserRow>(`SELECT ${USER_COLS} FROM users WHERE id = $1 FOR UPDATE`, [id]);
  return res.rows[0];
}

export async function insertUser(client: pg.PoolClient, input: { id: string; username: string; displayName: string; passwordHash: string }): Promise<UserRow> {
  const res = await client.query<UserRow>(
    `INSERT INTO users (id, username, display_name, password_hash, must_change_password, is_active)
     VALUES ($1, $2, $3, $4, true, true) RETURNING ${USER_COLS}`,
    [input.id, input.username, input.displayName, input.passwordHash],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertUser returned no row');
  return row;
}

export async function countActiveAdmins(client: pg.PoolClient, lock = false): Promise<number> {
  if (lock) {
    // 锁住全部启用 admin 行，避免并发停用导致最后一个启用管理员被同时停用
    const locked = await client.query<{ id: string }>(
      `SELECT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id WHERE ur.role_code = 'admin' AND u.is_active FOR UPDATE OF u`,
    );
    return locked.rows.length;
  }
  const res = await client.query<{ c: string }>(
    `SELECT count(DISTINCT u.id)::text AS c FROM users u JOIN user_roles ur ON ur.user_id = u.id WHERE ur.role_code = 'admin' AND u.is_active`,
  );
  return Number(res.rows[0]?.c ?? 0);
}

export async function listUsers(db: Db, limit: number, offset: number): Promise<{ rows: UserRow[]; total: number }> {
  const total = await db.query<{ c: string }>('SELECT count(*)::text AS c FROM users');
  const res = await db.query<UserRow>(
    `SELECT ${USER_COLS} FROM users ORDER BY created_at ASC, id ASC LIMIT $1 OFFSET $2`,
    [limit, offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function recordLoginSuccess(client: pg.PoolClient, userId: string): Promise<void> {
  await client.query(
    `UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = now(), updated_at = now() WHERE id = $1`,
    [userId],
  );
}

export async function recordLoginFailure(client: pg.PoolClient, userId: string, lockedUntil: Date | null): Promise<void> {
  await client.query(
    `UPDATE users SET failed_login_count = failed_login_count + 1, locked_until = COALESCE($2, locked_until), updated_at = now() WHERE id = $1`,
    [userId, lockedUntil],
  );
}

/** 更新密码哈希并解除首次改密/锁定状态，version + 1；返回新版本号。 */
export async function updateUserPassword(client: pg.PoolClient, userId: string, passwordHash: string): Promise<number> {
  const res = await client.query<{ version: number }>(
    `UPDATE users SET password_hash = $2, must_change_password = false, password_changed_at = now(), failed_login_count = 0,
            locked_until = NULL, version = version + 1, updated_at = now() WHERE id = $1 RETURNING version`,
    [userId, passwordHash],
  );
  return res.rows[0]?.version ?? 0;
}

/** 重置口令：写新哈希并强制下次登录改密、清失败/锁定计数，version + 1；不解除 must_change_password（与 updateUserPassword 不同）。 */
export async function resetUserPassword(client: pg.PoolClient, userId: string, passwordHash: string): Promise<UserRow | undefined> {
  const res = await client.query<UserRow>(
    `UPDATE users SET password_hash = $2, must_change_password = true, failed_login_count = 0, locked_until = NULL,
            password_changed_at = now(), version = version + 1, updated_at = now() WHERE id = $1 RETURNING ${USER_COLS}`,
    [userId, passwordHash],
  );
  return res.rows[0];
}

/** 启用/停用用户，version + 1；启用时清失败/锁定计数。 */
export async function setUserActive(client: pg.PoolClient, userId: string, active: boolean): Promise<UserRow | undefined> {
  const res = await client.query<UserRow>(
    `UPDATE users SET is_active = $2, failed_login_count = CASE WHEN $2 THEN 0 ELSE failed_login_count END,
            locked_until = CASE WHEN $2 THEN NULL ELSE locked_until END, version = version + 1, updated_at = now()
      WHERE id = $1 RETURNING ${USER_COLS}`,
    [userId, active],
  );
  return res.rows[0];
}

// ---- authz ----

export async function getUserRoles(db: Db, userId: string): Promise<string[]> {
  const res = await db.query<{ code: string }>(
    `SELECT r.code FROM user_roles ur JOIN roles r ON r.code = ur.role_code WHERE ur.user_id = $1 ORDER BY r.code`,
    [userId],
  );
  return res.rows.map((r) => r.code);
}

export async function getUserPermissions(db: Db, userId: string): Promise<string[]> {
  const res = await db.query<{ permission_key: string }>(
    `SELECT DISTINCT rp.permission_key FROM user_roles ur
       JOIN role_permissions rp ON rp.role_code = ur.role_code
      WHERE ur.user_id = $1 ORDER BY rp.permission_key`,
    [userId],
  );
  return res.rows.map((r) => r.permission_key);
}

export async function listRoles(db: Db): Promise<RoleRow[]> {
  const res = await db.query<RoleRow>('SELECT code, name, description, is_system, created_at, updated_at FROM roles ORDER BY code');
  return res.rows;
}

export async function listPermissions(db: Db): Promise<PermissionRow[]> {
  const res = await db.query<PermissionRow>('SELECT key, module, description, created_at, updated_at FROM permissions ORDER BY module, key');
  return res.rows;
}

export async function listAllRolePermissions(db: Db): Promise<Array<{ role_code: string; permission_key: string }>> {
  const res = await db.query<{ role_code: string; permission_key: string }>(
    'SELECT role_code, permission_key FROM role_permissions ORDER BY role_code, permission_key',
  );
  return res.rows;
}

export async function findRolesByCodes(db: Db, codes: readonly string[]): Promise<string[]> {
  if (codes.length === 0) return [];
  const res = await db.query<{ code: string }>('SELECT code FROM roles WHERE code = ANY($1::text[]) ORDER BY code', [codes]);
  return res.rows.map((r) => r.code);
}

export async function deleteUserRoles(client: pg.PoolClient, userId: string): Promise<void> {
  await client.query('DELETE FROM user_roles WHERE user_id = $1', [userId]);
}

export async function insertUserRole(client: pg.PoolClient, userId: string, roleCode: string): Promise<void> {
  await client.query('INSERT INTO user_roles (user_id, role_code) VALUES ($1, $2) ON CONFLICT DO NOTHING', [userId, roleCode]);
}

export async function deleteRolePermissions(client: pg.PoolClient, roleCode: string): Promise<void> {
  await client.query('DELETE FROM role_permissions WHERE role_code = $1', [roleCode]);
}

export async function insertRolePermission(client: pg.PoolClient, roleCode: string, permissionKey: string): Promise<void> {
  await client.query('INSERT INTO role_permissions (role_code, permission_key) VALUES ($1, $2) ON CONFLICT DO NOTHING', [roleCode, permissionKey]);
}

export async function findPermissionsByKeys(db: Db, keys: readonly string[]): Promise<string[]> {
  if (keys.length === 0) return [];
  const res = await db.query<{ key: string }>('SELECT key FROM permissions WHERE key = ANY($1::text[]) ORDER BY key', [keys]);
  return res.rows.map((r) => r.key);
}

// ---- auth_sessions ----

export interface InsertSessionInput {
  readonly id: string;
  readonly userId: string;
  readonly tokenHash: string;
  readonly expiresAt: Date;
  readonly ipAddress: string | null;
  readonly userAgent: string | null;
  readonly rotatedFrom: string | null;
}

export async function insertSession(client: pg.PoolClient, s: InsertSessionInput): Promise<SessionRow> {
  const res = await client.query<SessionRow>(
    `INSERT INTO auth_sessions (id, user_id, token_hash, expires_at, ip_address, user_agent, rotated_from)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${SESSION_COLS}`,
    [s.id, s.userId, s.tokenHash, s.expiresAt, s.ipAddress, s.userAgent, s.rotatedFrom],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertSession returned no row');
  return row;
}

export async function findSessionByTokenHash(db: Db, tokenHash: string): Promise<SessionWithUserRow | undefined> {
  const res = await db.query<SessionWithUserRow>(
    `SELECT s.id, s.user_id, s.token_hash, s.expires_at, s.last_seen_at, s.ip_address, s.user_agent, s.rotated_from, s.rotated_at,
            s.revoked_at, s.revoked_reason, s.created_at, s.updated_at,
            u.username, u.display_name, u.must_change_password, u.is_active AS user_is_active, u.version AS user_version
       FROM auth_sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1`,
    [tokenHash],
  );
  return res.rows[0];
}

export async function findSessionById(db: Db, id: string): Promise<SessionRow | undefined> {
  const res = await db.query<SessionRow>(`SELECT ${SESSION_COLS} FROM auth_sessions WHERE id = $1`, [id]);
  return res.rows[0];
}

export async function lockSessionById(client: pg.PoolClient, id: string): Promise<SessionRow | undefined> {
  const res = await client.query<SessionRow>(`SELECT ${SESSION_COLS} FROM auth_sessions WHERE id = $1 FOR UPDATE`, [id]);
  return res.rows[0];
}

export async function listSessionsByUser(db: Db, userId: string): Promise<SessionRow[]> {
  const res = await db.query<SessionRow>(
    `SELECT ${SESSION_COLS} FROM auth_sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100`,
    [userId],
  );
  return res.rows;
}

export async function revokeSession(client: pg.PoolClient, id: string, reason: string): Promise<boolean> {
  const res = await client.query(
    `UPDATE auth_sessions SET revoked_at = now(), revoked_reason = $2, updated_at = now() WHERE id = $1 AND revoked_at IS NULL`,
    [id, reason],
  );
  return (res.rowCount ?? 0) > 0;
}

export async function markSessionRotated(client: pg.PoolClient, id: string, reason: string): Promise<boolean> {
  const res = await client.query(
    `UPDATE auth_sessions SET rotated_at = now(), revoked_at = now(), revoked_reason = $2, updated_at = now() WHERE id = $1 AND revoked_at IS NULL`,
    [id, reason],
  );
  return (res.rowCount ?? 0) > 0;
}

export async function revokeUserSessions(client: pg.PoolClient, userId: string, reason: string, exceptId?: string): Promise<number> {
  const res = await client.query(
    `UPDATE auth_sessions SET revoked_at = now(), revoked_reason = $2, updated_at = now()
      WHERE user_id = $1 AND revoked_at IS NULL AND ($3::text IS NULL OR id <> $3)`,
    [userId, reason, exceptId ?? null],
  );
  return res.rowCount ?? 0;
}

// ---- audit ----

export interface AuditFilter {
  readonly entity?: string;
  readonly action?: string;
  readonly actorId?: string;
}

export async function listAuditLogs(db: Db, filter: AuditFilter, limit: number, offset: number): Promise<{ rows: AuditRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown): void => {
    params.push(value);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (filter.entity) add('entity = ?', filter.entity);
  if (filter.action) add('action = ?', filter.action);
  if (filter.actorId) add('actor_id = ?', filter.actorId);
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM audit_logs ${clause}`, params);
  const res = await db.query<AuditRow>(
    `SELECT id, request_id, actor_id, actor_role, action, entity, entity_id, entity_version, summary, created_at
       FROM audit_logs ${clause} ORDER BY id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

// ---- seed data read (dictionaries / site_settings) ----

export async function listDictionaries(db: Db, category?: string): Promise<Array<{ category: string; code: string; label: string; sort_order: number }>> {
  if (category) {
    const res = await db.query<{ category: string; code: string; label: string; sort_order: number }>(
      'SELECT category, code, label, sort_order FROM dictionaries WHERE category = $1 AND is_active ORDER BY sort_order, code',
      [category],
    );
    return res.rows;
  }
  const res = await db.query<{ category: string; code: string; label: string; sort_order: number }>(
    'SELECT category, code, label, sort_order FROM dictionaries WHERE is_active ORDER BY category, sort_order, code',
  );
  return res.rows;
}

export async function listSiteSettings(db: Db): Promise<Array<{ key: string; value: string; description: string }>> {
  const res = await db.query<{ key: string; value: string; description: string }>('SELECT key, value, description FROM site_settings ORDER BY key');
  return res.rows;
}
