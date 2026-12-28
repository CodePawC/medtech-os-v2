/**
 * RBAC / 用户 / 角色管理服务（S2）：
 * - 用户列表/详情/角色分配、角色列表/权限点、角色权限设置、权限点目录；
 * - 所有写操作走 runCommand（事务 + 幂等 + 审计 + outbox 同事务），HTTP 层不写 SQL；
 * - 角色/权限点变更后会话下一次请求即从 DB 实时读取生效（不缓存整文档）。
 */
import type pg from 'pg';
import { runCommand } from '../../kernel/command.js';
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import { toUserView, type AuthenticatedPrincipal, type AuthContext } from './auth.types.js';
import { AUTH_ERROR_CODES, type UserView, type RoleView, type PermissionView } from './schema.js';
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
