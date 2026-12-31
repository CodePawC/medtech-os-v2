import { z } from 'zod';
import { AUTH_ERROR_CODES } from './constants.js';

export { AUTH_ERROR_CODES };
export type AuthErrorCode = (typeof AUTH_ERROR_CODES)[keyof typeof AUTH_ERROR_CODES];

/**
 * auth 模块集中声明的错误码（全局唯一，蓝图 §2.4：每个模块在 schema.ts 集中声明）。
 * 实际定义在 constants.ts（避免与 service/routes 循环依赖），此处统一再导出。
 */

/** 登录请求：用户名 + 密码；拒绝未知字段。 */
export const loginBodySchema = z
  .object({
    username: z.string().trim().toLowerCase().min(3).max(64).regex(/^[a-z0-9_.-]+$/),
    password: z.string().min(1).max(256),
  })
  .strict();
export type LoginBody = z.infer<typeof loginBodySchema>;

/** 改密请求：当前密码 + 新密码；拒绝未知字段。 */
export const changePasswordBodySchema = z
  .object({
    currentPassword: z.string().min(1).max(256),
    newPassword: z.string().min(12).max(256),
  })
  .strict();
export type ChangePasswordBody = z.infer<typeof changePasswordBodySchema>;

export const emptyQuerySchema = z.object({}).strict();

/** SSR 登录页查询参数：可选 next（登录后回跳目标；长度/安全校验在 pages.ts 的 nextForVm/safeNextPath 完成，非法值静默回退 `/`）。 */
export const loginQuerySchema = z
  .object({
    next: z.string().optional(),
  })
  .strict();

export const sessionIdParamSchema = z
  .object({ id: z.string().min(1).max(80).regex(/^SES-[A-Za-z0-9_-]+$/) })
  .strict();

export const userIdParamSchema = z
  .object({ id: z.string().min(1).max(64).regex(/^[A-Za-z0-9_.-]+$/) })
  .strict();

export const roleCodeParamSchema = z
  .object({ code: z.string().min(2).max(32).regex(/^[a-z][a-z0-9_-]+$/) })
  .strict();

export const assignRolesBodySchema = z
  .object({ roles: z.array(z.string().min(2).max(32).regex(/^[a-z][a-z0-9_-]+$/)).min(1).max(16) })
  .strict();
export type AssignRolesBody = z.infer<typeof assignRolesBodySchema>;

/** 用户管理写请求（建号/重置口令）：角色去重与存在性由 service 校验；密码强度由 validatePasswordStrength 校验（弱口令 → 400 AUTH_WEAK_PASSWORD）。 */
const roleCodeArraySchema = z.array(z.string().min(2).max(32).regex(/^[a-z][a-z0-9_-]+$/)).min(1).max(16);

export const createUserBodySchema = z
  .object({
    username: z.string().trim().toLowerCase().min(3).max(64).regex(/^[a-z0-9_.-]+$/),
    displayName: z.string().trim().min(1).max(100),
    roleCodes: roleCodeArraySchema,
    password: z.string().min(1).max(256),
  })
  .strict();
export type CreateUserBody = z.infer<typeof createUserBodySchema>;

export const resetPasswordBodySchema = z
  .object({
    newPassword: z.string().min(1).max(256),
  })
  .strict();
export type ResetPasswordBody = z.infer<typeof resetPasswordBodySchema>;

export const setRolePermissionsBodySchema = z
  .object({ permissions: z.array(z.string().min(3).max(64).regex(/^[a-z][a-z0-9_-]*(:[a-z][a-z0-9_-]*)+$/)).max(200) })
  .strict();
export type SetRolePermissionsBody = z.infer<typeof setRolePermissionsBodySchema>;

/** 用户视图（不包含 password_hash）。 */
export const userViewSchema = z.object({
  id: z.string(),
  username: z.string(),
  displayName: z.string(),
  roles: z.array(z.string()),
  permissions: z.array(z.string()),
  mustChangePassword: z.boolean(),
  isActive: z.boolean(),
  lastLoginAt: z.string().nullable(),
});
export type UserView = z.infer<typeof userViewSchema>;

export const sessionViewSchema = z.object({
  id: z.string(),
  current: z.boolean(),
  ipAddress: z.string().nullable(),
  userAgent: z.string().nullable(),
  createdAt: z.string(),
  lastSeenAt: z.string().nullable(),
  expiresAt: z.string(),
  rotatedFrom: z.string().nullable(),
});
export type SessionView = z.infer<typeof sessionViewSchema>;

export const roleViewSchema = z.object({
  code: z.string(),
  name: z.string(),
  description: z.string(),
  isSystem: z.boolean(),
  permissions: z.array(z.string()),
});
export type RoleView = z.infer<typeof roleViewSchema>;

export const permissionViewSchema = z.object({
  key: z.string(),
  module: z.string(),
  description: z.string(),
});
export type PermissionView = z.infer<typeof permissionViewSchema>;

export const authAuditViewSchema = z.object({
  id: z.number(),
  requestId: z.string().nullable(),
  actorId: z.string().nullable(),
  actorRole: z.string().nullable(),
  action: z.string(),
  entity: z.string(),
  entityId: z.string(),
  summary: z.string().nullable(),
  createdAt: z.string(),
});

export const userListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(20),
  })
  .strict();

export const auditListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
    entity: z.string().min(1).max(64).optional(),
    action: z.string().min(1).max(64).optional(),
    actorId: z.string().min(1).max(64).optional(),
  })
  .strict();

/** 统一响应包 schema 工厂（OpenAPI 契约用）。 */
export function okEnvelope<T extends z.ZodType>(data: T) {
  return z.object({ success: z.literal(true), data });
}

export const errorEnvelopeSchema = z.object({
  success: z.literal(false),
  error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }),
});

export const loginResponseSchema = okEnvelope(
  z.object({
    user: userViewSchema,
    expiresAt: z.string(),
  }),
);

export const logoutResponseSchema = okEnvelope(z.object({ loggedOut: z.literal(true) }));

export const changePasswordResponseSchema = okEnvelope(
  z.object({
    changed: z.literal(true),
    expiresAt: z.string(),
  }),
);

export const rotateResponseSchema = okEnvelope(
  z.object({
    sessionId: z.string(),
    expiresAt: z.string(),
  }),
);

export const sessionsResponseSchema = okEnvelope(z.object({ sessions: z.array(sessionViewSchema) }));

export const revokedResponseSchema = okEnvelope(z.object({ revoked: z.literal(true) }));

const pageMetaSchema = z.object({ page: z.number(), pageSize: z.number(), total: z.number() }).optional();

export const usersResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({ users: z.array(userViewSchema) }),
  meta: pageMetaSchema,
});

export const userResponseSchema = okEnvelope(z.object({ user: userViewSchema }));

export const rolesResponseSchema = okEnvelope(
  z.object({
    roles: z.array(roleViewSchema),
  }),
);

export const roleResponseSchema = okEnvelope(z.object({ role: roleViewSchema }));

export const permissionsResponseSchema = okEnvelope(z.object({ permissions: z.array(permissionViewSchema) }));

export const auditLogsResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({ logs: z.array(authAuditViewSchema) }),
  meta: pageMetaSchema,
});

/** 标准错误响应（供 OpenAPI 契约声明；错误由统一错误处理器输出）。 */
export const errorResponses = {
  400: errorEnvelopeSchema,
  401: errorEnvelopeSchema,
  403: errorEnvelopeSchema,
  404: errorEnvelopeSchema,
  409: errorEnvelopeSchema,
  422: errorEnvelopeSchema,
  429: errorEnvelopeSchema,
} as const;

/** SSR 表单（application/x-www-form-urlencoded）。 */
export const loginFormSchema = z
  .object({
    username: z.string().trim().toLowerCase().min(3).max(64).regex(/^[a-z0-9_.-]+$/),
    password: z.string().min(1).max(256),
    next: z.string().max(512).optional(),
  })
  .strict();

/** SSR 用户管理页查询参数：可选 notice（成功提示文案；长度上限防滥用）。 */
export const usersPageQuerySchema = z
  .object({
    notice: z.string().max(200).optional(),
  })
  .strict();

export const createUserFormSchema = z
  .object({
    username: z.string().trim().toLowerCase().min(3).max(64).regex(/^[a-z0-9_.-]+$/),
    displayName: z.string().trim().min(1).max(100),
    password: z.string().min(1).max(256),
    roleCodes: roleCodeArraySchema,
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();

export const resetPasswordFormSchema = z
  .object({
    newPassword: z.string().min(1).max(256),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();

export const userActionFormSchema = z
  .object({
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();

export const changePasswordFormSchema = z
  .object({
    currentPassword: z.string().min(1).max(256),
    newPassword: z.string().min(12).max(256),
    confirmPassword: z.string().min(12).max(256),
  })
  .strict();
