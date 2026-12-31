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
  createUserBodySchema,
  emptyQuerySchema,
  errorResponses,
  permissionsResponseSchema,
  resetPasswordBodySchema,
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

  typed.post(
    `${API_PREFIX}/users`,
    {
      config: { permission: PERMISSIONS.USERS_WRITE },
      schema: {
        tags: ['rbac'],
        summary: '创建用户（初始口令必填；must_change_password=true；写操作走命令处理器 + 审计/outbox 同事务）',
        body: createUserBodySchema,
        querystring: emptyQuerySchema,
        response: { 201: userResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const user = await rbac.createUser(requirePrincipal(req), req.body, reqMeta(req));
      return reply.status(201).send(ok({ user }));
    },
  );

  typed.post(
    `${API_PREFIX}/users/:id/reset-password`,
    {
      config: { permission: PERMISSIONS.USERS_WRITE },
      schema: {
        tags: ['rbac'],
        summary: '重置用户口令（强制下次登录改密；吊销该用户全部现有会话；审计/outbox 同事务）',
        params: userIdParamSchema,
        body: resetPasswordBodySchema,
        querystring: emptyQuerySchema,
        response: { 200: userResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const user = await rbac.resetUserPassword(requirePrincipal(req), req.params.id, req.body.newPassword, reqMeta(req));
      return ok({ user });
    },
  );

  typed.post(
    `${API_PREFIX}/users/:id/activate`,
    {
      config: { permission: PERMISSIONS.USERS_WRITE },
      schema: {
        tags: ['rbac'],
        summary: '启用用户（清除登录失败/锁定状态；审计/outbox 同事务）',
        params: userIdParamSchema,
        querystring: emptyQuerySchema,
        response: { 200: userResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const user = await rbac.activateUser(requirePrincipal(req), req.params.id, reqMeta(req));
      return ok({ user });
    },
  );

  typed.post(
    `${API_PREFIX}/users/:id/deactivate`,
    {
      config: { permission: PERMISSIONS.USERS_WRITE },
      schema: {
        tags: ['rbac'],
        summary: '停用用户（禁止停用自己/最后一个启用的 admin；吊销全部会话；审计/outbox 同事务）',
        params: userIdParamSchema,
        querystring: emptyQuerySchema,
        response: { 200: userResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const user = await rbac.deactivateUser(requirePrincipal(req), req.params.id, reqMeta(req));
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
