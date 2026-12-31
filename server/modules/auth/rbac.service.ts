/**
 * RBAC / 用户 / 角色管理服务（S2）：
 * - 用户列表/详情/角色分配、角色列表/权限点、角色权限设置、权限点目录；
 * - 所有写操作走 runCommand（事务 + 幂等 + 审计 + outbox 同事务），HTTP 层不写 SQL；
 * - 角色/权限点变更后会话下一次请求即从 DB 实时读取生效（不缓存整文档）。
 */
import type pg from 'pg';
import { randomUUID } from 'node:crypto';
import { runCommand } from '../../kernel/command.js';
import { AppError, ERROR_CODES, isUniqueViolation } from '../../shared/errors.js';
import { sha256Hex } from '../../shared/hash.js';
import { HTTP_STATUS } from '../../config/constants.js';
import { toUserView, type AuthenticatedPrincipal, type AuthContext } from './auth.types.js';
import { AUTH_ERROR_CODES, type UserView, type RoleView, type PermissionView } from './schema.js';
import { validatePasswordStrength } from './password-policy.js';
import { hashPassword } from './password.js';
import * as repo from './repository.js';
import type { UserRow, RoleRow, PermissionRow, AuditRow } from './repository.js';

export interface RbacServiceOptions {
  readonly pool: pg.Pool;
}

/** 用户列表视图（附带角色与权限点）。 */
export async function buildUserViews(pool: pg.Pool, rows: UserRow[]): Promise<UserView[]> {
  const out: UserView[] = [];
  for (const u of rows) {
    const [roles, permissions] = await Promise.all([repo.getUserRoles(pool, u.id), repo.getUserPermissions(pool, u.id)]);
    out.push(toUserView(u, roles, permissions));
  }
  return out;
}

export class RbacService {
  private readonly pool: pg.Pool;

  constructor(opts: RbacServiceOptions) {
    this.pool = opts.pool;
  }

  async listUsers(page: number, pageSize: number): Promise<{ users: UserView[]; total: number }> {
    // 路由 config.permission = users:read 已由全局守卫校验（admin/auditor 可读）；列表返回全部用户与真实 total。
    const { rows, total } = await repo.listUsers(this.pool, pageSize, (page - 1) * pageSize);
    const users = await buildUserViews(this.pool, rows);
    return { users, total };
  }

  async getUser(userId: string): Promise<UserView> {
    // 路由 config.permission = users:read 已由全局守卫校验；允许查看任意用户详情。
    const user = await repo.findUserById(this.pool, userId);
    if (!user) throw new AppError(AUTH_ERROR_CODES.AUTH_USER_NOT_FOUND, HTTP_STATUS.notFound, '用户不存在');
    const [roles, permissions] = await Promise.all([repo.getUserRoles(this.pool, userId), repo.getUserPermissions(this.pool, userId)]);
    return toUserView(user, roles, permissions);
  }

  /** 建号：口令强度校验 → scrypt 哈希 → 同事务写 users/user_roles/审计/outbox；初始 must_change_password=true。 */
  async createUser(
    principal: AuthenticatedPrincipal,
    input: { username: string; displayName: string; roleCodes: readonly string[]; password: string },
    ctx: AuthContext = {},
  ): Promise<UserView> {
    const username = input.username.trim().toLowerCase();
    const displayName = input.displayName.trim();
    const roles = [...new Set(input.roleCodes)].sort();
    if (roles.length === 0) throw new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, '至少需要分配一个角色');
    const strengthError = validatePasswordStrength(input.password);
    if (strengthError) throw new AppError(AUTH_ERROR_CODES.AUTH_WEAK_PASSWORD, HTTP_STATUS.badRequest, strengthError);
    const found = await repo.findRolesByCodes(this.pool, roles);
    const missing = roles.filter((r) => !found.includes(r));
    if (missing.length > 0) {
      throw new AppError(AUTH_ERROR_CODES.AUTH_ROLE_NOT_FOUND, HTTP_STATUS.badRequest, '角色不存在', { roles: missing });
    }
    const passwordHash = await hashPassword(input.password);
    // 确定性口令摘要仅用于幂等请求指纹（scrypt 随机盐哈希每次不同，不能入指纹）；明文口令不进入上下文/审计/outbox；
    // passwordHash 与新建 id 由 execute 闭包捕获（不进 ctx，不参与幂等指纹）
    const passwordDigest = sha256Hex(`rbac-password:${input.password}`);
    try {
      const result = await runCommand(
        { pool: this.pool },
        // 业务载荷（username/displayName/roles/passwordDigest）进入幂等指纹
        { actor: { id: principal.userId, role: principal.role }, requestId: ctx.requestId, ip: ctx.ip, idempotencyKey: ctx.idempotencyKey, username, displayName, roles, passwordDigest },
        {
          name: 'rbac.user.create',
          async execute(tx, cmd) {
            // 用户名重复在事务内判定（放在 RESULT 幂等重放之后，保证同 key 重试返回首次结果）
            const existing = await repo.findUserByUsername(tx.client, cmd.username);
            if (existing) throw new AppError(ERROR_CODES.CONFLICT, HTTP_STATUS.conflict, '用户名已存在');
            const userId = `USR-${randomUUID().replace(/-/g, '').slice(0, 20)}`;
            const row = await repo.insertUser(tx.client, { id: userId, username: cmd.username, displayName: cmd.displayName, passwordHash });
            for (const code of cmd.roles) await repo.insertUserRole(tx.client, userId, code);
            await tx.audit({
              action: 'rbac.user.created',
              entity: 'user',
              entityId: userId,
              entityVersion: row.version,
              summary: '创建用户',
              detail: { username: cmd.username, roles: cmd.roles },
            });
            await tx.outbox({ eventType: 'rbac.user.created', entity: 'user', entityId: userId, entityVersion: row.version, payload: { username: cmd.username, roles: cmd.roles } });
            const [roleCodes, permissions] = await Promise.all([repo.getUserRoles(tx.client, userId), repo.getUserPermissions(tx.client, userId)]);
            return toUserView(row, roleCodes, permissions);
          },
        },
      );
      return result.result;
    } catch (err) {
      if (isUniqueViolation(err)) throw new AppError(ERROR_CODES.CONFLICT, HTTP_STATUS.conflict, '用户名已存在');
      throw err;
    }
  }

  /** 重置口令：强制下次登录改密（must_change_password=true）+ 清失败/锁定 + 吊销该用户全部现有会话（reason=password_reset）。 */
  async resetUserPassword(principal: AuthenticatedPrincipal, userId: string, newPassword: string, ctx: AuthContext = {}): Promise<UserView> {
    const strengthError = validatePasswordStrength(newPassword);
    if (strengthError) throw new AppError(AUTH_ERROR_CODES.AUTH_WEAK_PASSWORD, HTTP_STATUS.badRequest, strengthError);
    const passwordHash = await hashPassword(newPassword);
    const passwordDigest = sha256Hex(`rbac-password:${newPassword}`);
    const result = await runCommand(
      { pool: this.pool },
      // 业务载荷（userId/passwordDigest）进入幂等指纹；passwordHash 由 execute 闭包捕获（不进 ctx）；明文口令不进入上下文/审计/outbox
      { actor: { id: principal.userId, role: principal.role }, requestId: ctx.requestId, ip: ctx.ip, idempotencyKey: ctx.idempotencyKey, userId, passwordDigest },
      {
        name: 'rbac.user.reset_password',
        async execute(tx, cmd) {
          const locked = await repo.lockUserById(tx.client, cmd.userId);
          if (!locked) throw new AppError(AUTH_ERROR_CODES.AUTH_USER_NOT_FOUND, HTTP_STATUS.notFound, '用户不存在');
          const updated = await repo.resetUserPassword(tx.client, cmd.userId, passwordHash);
          if (!updated) throw new AppError(AUTH_ERROR_CODES.AUTH_USER_NOT_FOUND, HTTP_STATUS.notFound, '用户不存在');
          const revoked = await repo.revokeUserSessions(tx.client, cmd.userId, 'password_reset');
          await tx.audit({
            action: 'rbac.user.password_reset',
            entity: 'user',
            entityId: cmd.userId,
            entityVersion: updated.version,
            summary: '重置用户口令',
            detail: { username: updated.username, revokedSessions: revoked },
          });
          await tx.outbox({ eventType: 'rbac.user.password_reset', entity: 'user', entityId: cmd.userId, entityVersion: updated.version, payload: { revokedSessions: revoked }, broadcast: false });
          const [roles, permissions] = await Promise.all([repo.getUserRoles(tx.client, cmd.userId), repo.getUserPermissions(tx.client, cmd.userId)]);
          return toUserView(updated, roles, permissions);
        },
      },
    );
    return result.result;
  }

  /** 启用用户：清失败/锁定计数，version + 1。 */
  async activateUser(principal: AuthenticatedPrincipal, userId: string, ctx: AuthContext = {}): Promise<UserView> {
    const result = await runCommand(
      { pool: this.pool },
      { actor: { id: principal.userId, role: principal.role }, requestId: ctx.requestId, ip: ctx.ip, idempotencyKey: ctx.idempotencyKey, userId },
      {
        name: 'rbac.user.activate',
        async execute(tx, cmd) {
          const locked = await repo.lockUserById(tx.client, cmd.userId);
          if (!locked) throw new AppError(AUTH_ERROR_CODES.AUTH_USER_NOT_FOUND, HTTP_STATUS.notFound, '用户不存在');
          const updated = await repo.setUserActive(tx.client, cmd.userId, true);
          if (!updated) throw new AppError(AUTH_ERROR_CODES.AUTH_USER_NOT_FOUND, HTTP_STATUS.notFound, '用户不存在');
          await tx.audit({ action: 'rbac.user.activated', entity: 'user', entityId: cmd.userId, entityVersion: updated.version, summary: '启用用户', detail: { username: updated.username } });
          await tx.outbox({ eventType: 'rbac.user.activated', entity: 'user', entityId: cmd.userId, entityVersion: updated.version, payload: { username: updated.username } });
          const [roles, permissions] = await Promise.all([repo.getUserRoles(tx.client, cmd.userId), repo.getUserPermissions(tx.client, cmd.userId)]);
          return toUserView(updated, roles, permissions);
        },
      },
    );
    return result.result;
  }

  /** 停用用户：禁止停用自己；禁止停用最后一个启用的 admin（锁行防并发）；吊销全部未撤销会话（reason=deactivated）。 */
  async deactivateUser(principal: AuthenticatedPrincipal, userId: string, ctx: AuthContext = {}): Promise<UserView> {
    if (principal.userId === userId) throw new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, '不能停用当前登录账号');
    const result = await runCommand(
      { pool: this.pool },
      { actor: { id: principal.userId, role: principal.role }, requestId: ctx.requestId, ip: ctx.ip, idempotencyKey: ctx.idempotencyKey, userId },
      {
        name: 'rbac.user.deactivate',
        async execute(tx, cmd) {
          const activeAdmins = await repo.countActiveAdmins(tx.client, true);
          const locked = await repo.lockUserById(tx.client, cmd.userId);
          if (!locked) throw new AppError(AUTH_ERROR_CODES.AUTH_USER_NOT_FOUND, HTTP_STATUS.notFound, '用户不存在');
          const targetRoles = await repo.getUserRoles(tx.client, cmd.userId);
          if (locked.is_active && targetRoles.includes('admin') && activeAdmins <= 1) {
            throw new AppError(ERROR_CODES.CONFLICT, HTTP_STATUS.conflict, '不能停用最后一个启用的管理员');
          }
          const updated = await repo.setUserActive(tx.client, cmd.userId, false);
          if (!updated) throw new AppError(AUTH_ERROR_CODES.AUTH_USER_NOT_FOUND, HTTP_STATUS.notFound, '用户不存在');
          const revoked = await repo.revokeUserSessions(tx.client, cmd.userId, 'deactivated');
          await tx.audit({
            action: 'rbac.user.deactivated',
            entity: 'user',
            entityId: cmd.userId,
            entityVersion: updated.version,
            summary: '停用用户',
            detail: { username: updated.username, revokedSessions: revoked },
          });
          await tx.outbox({ eventType: 'rbac.user.deactivated', entity: 'user', entityId: cmd.userId, entityVersion: updated.version, payload: { username: updated.username, revokedSessions: revoked }, broadcast: false });
          const [roles, permissions] = await Promise.all([repo.getUserRoles(tx.client, cmd.userId), repo.getUserPermissions(tx.client, cmd.userId)]);
          return toUserView(updated, roles, permissions);
        },
      },
    );
    return result.result;
  }

  /** 分配用户角色（整体替换；至少一个角色；角色必须存在）。 */
  async assignUserRoles(principal: AuthenticatedPrincipal, userId: string, roleCodes: readonly string[], ctx: AuthContext = {}): Promise<UserView> {
    const unique = [...new Set(roleCodes)].sort();
    if (unique.length === 0) throw new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, '至少需要分配一个角色');
    const found = await repo.findRolesByCodes(this.pool, unique);
    const missing = unique.filter((r) => !found.includes(r));
    if (missing.length > 0) {
      throw new AppError(AUTH_ERROR_CODES.AUTH_ROLE_NOT_FOUND, HTTP_STATUS.badRequest, '角色不存在', { roles: missing });
    }
    const result = await runCommand(
      { pool: this.pool },
      // 业务载荷（userId/roles）进入幂等请求指纹：同 key 不同用户/角色 → 409 IDEMPOTENCY_MISMATCH
      { actor: { id: principal.userId, role: principal.role }, requestId: ctx.requestId, ip: ctx.ip, idempotencyKey: ctx.idempotencyKey, userId, roles: unique },
      {
        name: 'rbac.user.assign_roles',
        async execute(tx, cmd) {
          const locked = await repo.lockUserById(tx.client, cmd.userId);
          if (!locked) throw new AppError(AUTH_ERROR_CODES.AUTH_USER_NOT_FOUND, HTTP_STATUS.notFound, '用户不存在');
          await repo.deleteUserRoles(tx.client, cmd.userId);
          for (const code of cmd.roles) await repo.insertUserRole(tx.client, cmd.userId, code);
          await tx.audit({
            action: 'rbac.user.roles_assigned',
            entity: 'user',
            entityId: cmd.userId,
            entityVersion: locked.version,
            summary: '分配用户角色',
            detail: { roles: cmd.roles },
          });
          await tx.outbox({ eventType: 'rbac.user.roles_assigned', entity: 'user', entityId: cmd.userId, entityVersion: locked.version, payload: { roles: cmd.roles } });
          const [roles, permissions] = await Promise.all([repo.getUserRoles(tx.client, cmd.userId), repo.getUserPermissions(tx.client, cmd.userId)]);
          return toUserView(locked, roles, permissions);
        },
      },
    );
    return result.result;
  }

  async listRoles(): Promise<RoleView[]> {
    const [roles, perms] = await Promise.all([repo.listRoles(this.pool), repo.listAllRolePermissions(this.pool)]);
    return roles.map((r: RoleRow) => ({
      code: r.code,
      name: r.name,
      description: r.description,
      isSystem: r.is_system,
      permissions: perms.filter((p) => p.role_code === r.code).map((p) => p.permission_key),
    }));
  }

  async listPermissions(): Promise<PermissionView[]> {
    const rows = await repo.listPermissions(this.pool);
    return rows.map((p: PermissionRow) => ({ key: p.key, module: p.module, description: p.description }));
  }

  /** 设置角色权限点（整体替换；权限点必须存在）。 */
  async setRolePermissions(principal: AuthenticatedPrincipal, roleCode: string, permissionKeys: readonly string[], ctx: AuthContext = {}): Promise<RoleView> {
    const unique = [...new Set(permissionKeys)].sort();
    const roles = await repo.findRolesByCodes(this.pool, [roleCode]);
    if (roles.length === 0) throw new AppError(AUTH_ERROR_CODES.AUTH_ROLE_NOT_FOUND, HTTP_STATUS.notFound, '角色不存在');
    const found = await repo.findPermissionsByKeys(this.pool, unique);
    const missing = unique.filter((p) => !found.includes(p));
    if (missing.length > 0) {
      throw new AppError(AUTH_ERROR_CODES.AUTH_PERMISSION_NOT_FOUND, HTTP_STATUS.badRequest, '权限点不存在', { permissions: missing });
    }
    const result = await runCommand(
      { pool: this.pool },
      // 业务载荷（roleCode/permissions）进入幂等请求指纹：同 key 不同角色/权限点 → 409 IDEMPOTENCY_MISMATCH
      { actor: { id: principal.userId, role: principal.role }, requestId: ctx.requestId, ip: ctx.ip, idempotencyKey: ctx.idempotencyKey, roleCode, permissions: unique },
      {
        name: 'rbac.role.set_permissions',
        async execute(tx, cmd) {
          await repo.deleteRolePermissions(tx.client, cmd.roleCode);
          for (const key of cmd.permissions) await repo.insertRolePermission(tx.client, cmd.roleCode, key);
          await tx.audit({
            action: 'rbac.role.permissions_set',
            entity: 'role',
            entityId: cmd.roleCode,
            entityVersion: 1,
            summary: '设置角色权限点',
            detail: { permissions: cmd.permissions },
          });
          await tx.outbox({ eventType: 'rbac.role.permissions_set', entity: 'role', entityId: cmd.roleCode, entityVersion: 1, payload: { permissions: cmd.permissions } });
          return { code: cmd.roleCode, permissions: cmd.permissions };
        },
      },
    );
    const all = await this.listRoles();
    return all.find((r) => r.code === roleCode) ?? { code: result.result.code, name: roleCode, description: '', isSystem: false, permissions: result.result.permissions };
  }

  async listAuditLogs(
    filter: { entity?: string; action?: string; actorId?: string },
    page: number,
    pageSize: number,
  ): Promise<{ logs: AuditView[]; total: number }> {
    const { rows, total } = await repo.listAuditLogs(this.pool, filter, pageSize, (page - 1) * pageSize);
    return {
      logs: rows.map((r: AuditRow) => ({
        id: Number(r.id),
        requestId: r.request_id,
        actorId: r.actor_id,
        actorRole: r.actor_role,
        action: r.action,
        entity: r.entity,
        entityId: r.entity_id,
        summary: r.summary,
        createdAt: r.created_at.toISOString(),
      })),
      total,
    };
  }
}

export interface AuditView {
  id: number;
  requestId: string | null;
  actorId: string | null;
  actorRole: string | null;
  action: string;
  entity: string;
  entityId: string;
  summary: string | null;
  createdAt: string;
}
