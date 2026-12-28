/**
 * 认证模块共享类型（无运行时依赖，避免 service ↔ rbac.service / guard 循环依赖）。
 */
import type { Principal } from '../../shared/rbac.js';
import type { SessionView, UserView } from './schema.js';
import type { SessionRow, UserRow } from './repository.js';

export interface AuthContext {
  readonly ip?: string;
  readonly userAgent?: string;
  readonly requestId?: string;
  /** 写请求幂等键（来自 Idempotency-Key 头；由 service 透传给 runCommand）。 */
  readonly idempotencyKey?: string;
}

export interface AuthenticatedPrincipal extends Principal {
  readonly sessionId: string;
  readonly username: string;
  readonly displayName: string;
  readonly mustChangePassword: boolean;
}

/** 守卫依赖的最小认证接口（AuthService 满足；单测可注入假实现）。 */
export interface AuthServiceLike {
  authenticateToken(token: string | undefined | null): Promise<AuthenticatedPrincipal | null>;
}

export interface LoginResult {
  readonly user: {
    readonly id: string;
    readonly username: string;
    readonly displayName: string;
    readonly roles: string[];
    readonly permissions: string[];
    readonly mustChangePassword: boolean;
    readonly isActive: boolean;
    readonly lastLoginAt: string | null;
  };
  readonly token: string;
  readonly sessionId: string;
  readonly expiresAt: string;
}

export function toIso(d: Date | string | null): string | null {
  if (!d) return null;
  return d instanceof Date ? d.toISOString() : new Date(d).toISOString();
}

/** 用户视图映射（不包含 password_hash；auth/rbac 服务共用）。 */
export function toUserView(user: UserRow, roles: string[], permissions: string[]): UserView {
  return {
    id: user.id,
    username: user.username,
    displayName: user.display_name,
    roles,
    permissions,
    mustChangePassword: user.must_change_password,
    isActive: user.is_active,
    lastLoginAt: toIso(user.last_login_at),
  };
}

export function truncateUa(ua: string | undefined): string | null {
  if (!ua) return null;
  const trimmed = ua.trim();
  if (!trimmed) return null;
  return trimmed.length > 512 ? trimmed.slice(0, 512) : trimmed;
}

/** 会话视图映射（不包含 token_hash / 明文 token）。 */
export function toSessionView(r: SessionRow, current: boolean): SessionView {
  return {
    id: r.id,
    current,
    ipAddress: r.ip_address,
    userAgent: r.user_agent,
    createdAt: toIso(r.created_at) ?? '',
    lastSeenAt: toIso(r.last_seen_at),
    expiresAt: toIso(r.expires_at) ?? '',
    rotatedFrom: r.rotated_from,
  };
}
