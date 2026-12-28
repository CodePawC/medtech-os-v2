import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  assignRolesBodySchema,
  auditListQuerySchema,
  auditLogsResponseSchema,
  emptyQuerySchema,
  errorResponses,
  permissionsResponseSchema,
  roleCodeParamSchema,
  roleResponseSchema,
  rolesResponseSchema,
  setRolePermissionsBodySchema,
  userIdParamSchema,
  userResponseSchema,
  usersResponseSchema,
  userListQuerySchema,
} from './schema.js';
import type { RbacService } from './rbac.service.js';

export interface RbacRouteDeps {
  readonly rbacService: RbacService;
}

function reqMeta(req: { ip?: string; headers: Record<string, unknown>; id: string }): { ip?: string; requestId: string; idempotencyKey?: string } {
  const idem = req.headers['idempotency-key'];
  return { ip: req.ip, requestId: req.id, idempotencyKey: typeof idem === 'string' && idem.trim() ? idem.trim().slice(0, 128) : undefined };
}

/**
 * RBAC / 用户 / 角色 / 审计日志 HTTP 路由（薄入口）：
 * - GET /api/v2/users、GET /api/v2/users/:id、PUT /api/v2/users/:id/roles
 * - GET /api/v2/roles、PUT /api/v2/roles/:code/permissions、GET /api/v2/permissions
 * - GET /api/v2/audit-logs
 * 每条路由显式声明 config.permission 与 zod schema（硬规则 4）。
 */
export async function registerRbacRoutes(app: AppServer, deps: RbacRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const rbac = deps.rbacService;

  typed.get(
    `${API_PREFIX}/users`,
    {
      config: { permission: PERMISSIONS.USERS_READ },
      schema: {
        tags: ['rbac'],
        summary: '用户列表（含角色与权限点）',
        querystring: userListQuerySchema,
        response: { 200: usersResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { users, total } = await rbac.listUsers(q.page, q.pageSize);
      return ok({ users }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.get(
    `${API_PREFIX}/users/:id`,
    {
      config: { permission: PERMISSIONS.USERS_READ },
      schema: {
        tags: ['rbac'],
        summary: '用户详情（含角色与权限点）',
        params: userIdParamSchema,
        querystring: emptyQuerySchema,
        response: { 200: userResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const user = await rbac.getUser(req.params.id);
      return ok({ user });
    },
  );

  typed.put(
    `${API_PREFIX}/users/:id/roles`,
    {
      config: { permission: PERMISSIONS.USERS_WRITE },
      schema: {
        tags: ['rbac'],
        summary: '分配用户角色（整体替换；写操作走命令处理器 + 审计/outbox 同事务）',
        params: userIdParamSchema,
        body: assignRolesBodySchema,
        querystring: emptyQuerySchema,
        response: { 200: userResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const user = await rbac.assignUserRoles(requirePrincipal(req), req.params.id, req.body.roles, reqMeta(req));
      return ok({ user });
    },
  );

  typed.get(
    `${API_PREFIX}/roles`,
    {
      config: { permission: PERMISSIONS.ROLES_READ },
      schema: {
        tags: ['rbac'],
        summary: '角色列表（含角色 → 权限点映射）',
        querystring: emptyQuerySchema,
        response: { 200: rolesResponseSchema, ...errorResponses },
      },
    },
    async () => {
      const roles = await rbac.listRoles();
      return ok({ roles });
    },
  );

  typed.put(
    `${API_PREFIX}/roles/:code/permissions`,
    {
      config: { permission: PERMISSIONS.ROLES_WRITE },
      schema: {
        tags: ['rbac'],
        summary: '设置角色权限点（整体替换；写操作走命令处理器 + 审计/outbox 同事务）',
        params: roleCodeParamSchema,
        body: setRolePermissionsBodySchema,
        querystring: emptyQuerySchema,
        response: { 200: roleResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const role = await rbac.setRolePermissions(requirePrincipal(req), req.params.code, req.body.permissions, reqMeta(req));
      return ok({ role });
    },
  );

  typed.get(
    `${API_PREFIX}/permissions`,
    {
      config: { permission: PERMISSIONS.ROLES_READ },
      schema: {
        tags: ['rbac'],
        summary: '权限点目录（全局唯一 key）',
        querystring: emptyQuerySchema,
        response: { 200: permissionsResponseSchema, ...errorResponses },
      },
    },
    async () => {
      const permissions = await rbac.listPermissions();
      return ok({ permissions });
    },
  );

  typed.get(
    `${API_PREFIX}/audit-logs`,
    {
      config: { permission: PERMISSIONS.AUDIT_READ },
      schema: {
        tags: ['audit'],
        summary: '审计日志查询（只读；分页 + 实体/动作/操作人过滤）',
        querystring: auditListQuerySchema,
        response: { 200: auditLogsResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { logs, total } = await rbac.listAuditLogs(
        { entity: q.entity, action: q.action, actorId: q.actorId },
        q.page,
        q.pageSize,
      );
      return ok({ logs }, { page: q.page, pageSize: q.pageSize, total });
    },
  );
}
