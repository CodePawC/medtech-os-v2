/**
 * 认证核心服务（蓝图 §2.4/§2.5，S2）：
 * - 会话：独立 auth_sessions 表；Cookie 仅存随机 token；DB 只存 sha256(token)；每次请求实时查库校验；
 * - 密码：异步 scrypt（N=2^15, r=8, p=1）+ timingSafeEqual；首次登录强制改密；登录失败锁定（Redis + 进程内降级）；
 * - 写操作统一走 kernel/command 的 runCommand（事务 + 幂等 + 审计同事务 + outbox 同事务）。
 */
import type pg from 'pg';
import { runCommand } from '../../kernel/command.js';
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { sha256Hex } from '../../shared/hash.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { AppEnv } from '../../config/env.js';
import { hashPassword, verifyPassword, verifyDummyPassword, generateSessionToken, generateSessionId } from './password.js';
import { LoginLockout, IP_LOCKOUT_PREFIX, type RedisLike } from './lockout.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { SESSION_COOKIE, AUTH_ERROR_CODES } from './constants.js';
import { validatePasswordStrength } from './password-policy.js';
import type { UserView, SessionView, LoginBody, ChangePasswordBody } from './schema.js';
import type { AuthContext, AuthenticatedPrincipal, LoginResult } from './auth.types.js';
import { truncateUa, toUserView, toSessionView } from './auth.types.js';
import * as repo from './repository.js';
import type { UserRow } from './repository.js';

export { SESSION_COOKIE, AUTH_ERROR_CODES };
export type { AuthContext, AuthenticatedPrincipal, LoginResult } from './auth.types.js';
export { validatePasswordStrength } from './password-policy.js';
export { sessionCookieOptions } from './cookie.js';

export interface AuthServiceOptions {
  readonly pool: pg.Pool;
  readonly env: AppEnv;
  readonly lockout?: LoginLockout;
  /** 测试可注入 IP 维度锁定（默认按 AUTH_LOCKOUT_IP_MAX_FAILURES 构造）。 */
  readonly ipLockout?: LoginLockout;
  readonly redis?: RedisLike | null;
  readonly now?: () => Date;
  /** 测试用：降低 scrypt 成本的哈希函数覆盖（生产路径必须为默认 SCRYPT_PARAMS）。 */
  readonly hashOverride?: (password: string) => Promise<string>;
  /** 测试用：可注入校验函数（仅单测；默认使用真实异步 scrypt + timingSafeEqual）。 */
  readonly verifyOverride?: (password: string, stored: string) => Promise<boolean>;
}

export class AuthService {
  private readonly pool: pg.Pool;
  private readonly env: AppEnv;
  private readonly lockout: LoginLockout;
  private readonly ipLockout: LoginLockout;
  private readonly now: () => Date;
  private readonly hashFn: (password: string) => Promise<string>;
  private readonly verifyFn: (password: string, stored: string) => Promise<boolean>;

  constructor(opts: AuthServiceOptions) {
    this.pool = opts.pool;
    this.env = opts.env;
    this.now = opts.now ?? (() => new Date());
    const lockOpts = { lockMs: opts.env.AUTH_LOCKOUT_MS, windowMs: opts.env.AUTH_LOCKOUT_WINDOW_MS, redis: opts.redis ?? null };
    this.lockout = opts.lockout ?? new LoginLockout({ ...lockOpts, maxFailures: opts.env.AUTH_LOCKOUT_MAX_FAILURES });
    this.ipLockout = opts.ipLockout ?? new LoginLockout({ ...lockOpts, maxFailures: opts.env.AUTH_LOCKOUT_IP_MAX_FAILURES, prefix: IP_LOCKOUT_PREFIX });
    this.hashFn = opts.hashOverride ?? ((p) => hashPassword(p));
    this.verifyFn = opts.verifyOverride ?? ((p, stored) => verifyPassword(p, stored));
  }

  // ---------- 认证（读路径：会话校验每次实时查 auth_sessions，不缓存整文档） ----------

  /** 从 Cookie 原始 token 校验会话；无效/过期/已撤销/用户禁用一律返回 null（不区分原因，防探测）。 */
  async authenticateToken(token: string | undefined | null): Promise<AuthenticatedPrincipal | null> {
    if (!token || token.length < 20 || token.length > 200) return null;
    const tokenHash = sha256Hex(token);
    const row = await repo.findSessionByTokenHash(this.pool, tokenHash);
    if (!row) return null;
    const now = this.now();
    if (row.revoked_at !== null || row.expires_at.getTime() <= now.getTime()) return null;
    if (!row.user_is_active) return null;
    const [roles, permissions] = await Promise.all([
      repo.getUserRoles(this.pool, row.user_id),
      repo.getUserPermissions(this.pool, row.user_id),
    ]);
    return {
      userId: row.user_id,
      sessionId: row.id,
      username: row.username,
      displayName: row.display_name,
      role: roles[0] ?? 'none',
      roles,
      permissions,
      mustChangePassword: row.must_change_password,
    };
  }

  /** 登录：IP/用户名锁定检查 → 用户查询 → 异步 scrypt + timingSafeEqual → 建会话（同事务审计）→ 返回 token。 */
  async login(body: LoginBody, ctx: AuthContext = {}): Promise<LoginResult> {
    const username = body.username.trim().toLowerCase();
    const clientIp = ctx.ip ?? '';
    const ipLock = clientIp ? await this.ipLockout.status(clientIp) : { locked: false, failures: 0, retryAfterMs: 0 };
    if (ipLock.locked) throw this.lockedError(ipLock.retryAfterMs);
    const lock = await this.lockout.status(username);
    if (lock.locked) throw this.lockedError(lock.retryAfterMs);
    const user = await repo.findUserByUsername(this.pool, username);
    if (!user) {
      // 固定耗时假校验，降低用户名枚举时序差异；失败同时计入用户名与 IP 维度
      await verifyDummyPassword(body.password);
      await this.lockout.recordFailure(username);
      const ipRetry = await this.recordIpFailure(clientIp);
      if (ipRetry !== null) throw this.lockedError(ipRetry);
      throw this.invalidCredentialsError();
    }
    if (!user.is_active) {
      await verifyDummyPassword(body.password);
      throw new AppError(AUTH_ERROR_CODES.AUTH_ACCOUNT_DISABLED, HTTP_STATUS.forbidden, '账号已被禁用，请联系管理员');
    }
    const now = this.now();
    if (user.locked_until && user.locked_until.getTime() > now.getTime()) {
      throw this.lockedError(user.locked_until.getTime() - now.getTime());
    }
    const passwordOk = await this.verifyFn(body.password, user.password_hash);
    if (!passwordOk) {
      const lockState = await this.lockout.recordFailure(username);
      const ipRetry = await this.recordIpFailure(clientIp);
      const lockedUntil = lockState.locked ? new Date(now.getTime() + lockState.retryAfterMs) : null;
      await this.recordFailureAudit(user, ctx, lockedUntil);
      if (lockState.locked) throw this.lockedError(lockState.retryAfterMs);
      if (ipRetry !== null) throw this.lockedError(ipRetry);
      throw this.invalidCredentialsError();
    }

    // 成功：创建会话 + 审计同事务
    const token = generateSessionToken();
    const tokenHash = sha256Hex(token);
    const sessionId = generateSessionId();
    const expiresAt = new Date(now.getTime() + this.env.AUTH_SESSION_TTL_MS);
    const ua = truncateUa(ctx.userAgent);
    const ip = ctx.ip ?? null;
    const roles = await repo.getUserRoles(this.pool, user.id);
    // 登录成功命令不启用幂等重放：结果包含新会话明文 token（敏感信息不得落库），且每次登录应新建独立会话。
    await runCommand(
      { pool: this.pool, now: () => this.now() },
      { actor: { id: user.id, role: roles[0] ?? 'none' }, requestId: ctx.requestId, ip: ip ?? undefined, userId: user.id },
      {
        name: 'auth.login',
        async execute(tx, cmd) {
          await repo.insertSession(tx.client, { id: sessionId, userId: cmd.userId, tokenHash, expiresAt, ipAddress: ip, userAgent: ua, rotatedFrom: null });
          await repo.recordLoginSuccess(tx.client, cmd.userId);
          await tx.audit({ action: 'auth.login', entity: 'auth_session', entityId: sessionId, summary: '登录成功' });
          await tx.outbox({ eventType: 'auth.session.created', entity: 'auth_session', entityId: sessionId, entityVersion: 1, payload: { userId: cmd.userId } });
        },
      },
    );
    await this.lockout.reset(username);
    const permissions = await repo.getUserPermissions(this.pool, user.id);
    return {
      user: toUserView(user, roles, permissions),
      token,
      sessionId,
      expiresAt: expiresAt.toISOString(),
    };
  }

  /** 账号或 IP 锁定统一错误（仅携带 retryAfterMs，不泄露剩余尝试次数）。 */
  private lockedError(retryAfterMs: number): AppError {
    return new AppError(AUTH_ERROR_CODES.AUTH_ACCOUNT_LOCKED, HTTP_STATUS.tooMany, '登录失败次数过多，账号已临时锁定，请稍后再试', {
      retryAfterMs,
    });
  }

  /** 统一凭据错误：不再返回 remainingAttempts（避免向攻击者暴露账号锁定进度）。 */
  private invalidCredentialsError(): AppError {
    return new AppError(AUTH_ERROR_CODES.AUTH_INVALID_CREDENTIALS, HTTP_STATUS.unauthorized, '用户名或密码错误');
  }

  /** 记录一次 IP 维度失败；返回锁定剩余毫秒（未锁定或无 IP 返回 null，调用方据此返回 429）。 */
  private async recordIpFailure(ip: string): Promise<number | null> {
    if (!ip) return null;
    const status = await this.ipLockout.recordFailure(ip);
    return status.locked ? status.retryAfterMs : null;
  }

  /** 登录失败审计（独立事务；不包含口令等敏感信息）。 */
  private async recordFailureAudit(user: UserRow, ctx: AuthContext, lockedUntil: Date | null): Promise<void> {
    try {
      await runCommand(
        { pool: this.pool, now: () => this.now() },
        { actor: { id: user.id, role: 'anonymous' }, requestId: ctx.requestId, ip: ctx.ip },
        {
          name: 'auth.login.failed',
          async execute(tx) {
            await repo.recordLoginFailure(tx.client, user.id, lockedUntil);
            await tx.audit({
              action: 'auth.login.failed',
              entity: 'user',
              entityId: user.id,
              summary: lockedUntil ? '登录失败（账号已锁定）' : '登录失败',
            });
            await tx.outbox({ eventType: 'auth.login.failed', entity: 'user', entityId: user.id, entityVersion: 1, payload: {}, broadcast: false });
          },
        },
      );
    } catch {
      // 审计失败不阻断登录错误返回
    }
  }

  /** 登出：撤销当前会话 + 审计同事务；幂等（重复登出不报错）。 */
  async logout(principal: AuthenticatedPrincipal, ctx: AuthContext = {}): Promise<void> {
    await runCommand(
      { pool: this.pool, now: () => this.now() },
      // 业务载荷（sessionId）进入幂等请求指纹
      { actor: { id: principal.userId, role: principal.role }, requestId: ctx.requestId, ip: ctx.ip, idempotencyKey: ctx.idempotencyKey, sessionId: principal.sessionId },
      {
        name: 'auth.logout',
        async execute(tx, cmd) {
          const changed = await repo.revokeSession(tx.client, cmd.sessionId, 'logout');
          if (changed) {
            await tx.audit({ action: 'auth.logout', entity: 'auth_session', entityId: cmd.sessionId, summary: '登出' });
            await tx.outbox({ eventType: 'auth.session.revoked', entity: 'auth_session', entityId: cmd.sessionId, entityVersion: 1, payload: { reason: 'logout' } });
          }
        },
      },
    );
  }

  /**
   * 修改密码：校验当前密码 → 强度校验 → scrypt 新哈希 → 更新用户（强制改密解除）→
   * 会话轮换（旧会话失效 + 新 token 新会话，rotated_from 链）→ 撤销其他会话 → 审计/outbox 同事务。
   * 返回新 token，路由层写入新 Cookie（旧 Cookie 立即失效）。
   */
  async changePassword(
    principal: AuthenticatedPrincipal,
    body: ChangePasswordBody,
    ctx: AuthContext = {},
  ): Promise<{ changed: true; token: string; sessionId: string; expiresAt: string }> {
    if (body.newPassword === body.currentPassword) {
      throw new AppError(AUTH_ERROR_CODES.AUTH_PASSWORD_REUSE, HTTP_STATUS.unprocessable, '新密码不能与当前密码相同');
    }
    const strengthError = validatePasswordStrength(body.newPassword);
    if (strengthError) {
      throw new AppError(AUTH_ERROR_CODES.AUTH_WEAK_PASSWORD, HTTP_STATUS.unprocessable, strengthError);
    }
    const user = await repo.findUserById(this.pool, principal.userId);
    if (!user) throw new AppError(ERROR_CODES.NOT_FOUND, HTTP_STATUS.notFound, '用户不存在');
    const currentOk = await this.verifyFn(body.currentPassword, user.password_hash);
    if (!currentOk) {
      throw new AppError(AUTH_ERROR_CODES.AUTH_INVALID_CREDENTIALS, HTTP_STATUS.unauthorized, '当前密码不正确');
    }
    const newHash = await this.hashFn(body.newPassword);
    const now = this.now();
    const token = generateSessionToken();
    const tokenHash = sha256Hex(token);
    const sessionId = generateSessionId();
    const expiresAt = new Date(now.getTime() + this.env.AUTH_SESSION_TTL_MS);
    // 改密命令不启用幂等重放：结果包含轮换后的新会话明文 token（敏感信息不得落库）。
    await runCommand(
      { pool: this.pool, now: () => this.now() },
      { actor: { id: principal.userId, role: principal.role }, requestId: ctx.requestId, ip: ctx.ip, userId: principal.userId },
      {
        name: 'auth.change_password',
        async execute(tx, cmd) {
          const locked = await repo.lockUserById(tx.client, cmd.userId);
          if (!locked) throw new AppError(ERROR_CODES.NOT_FOUND, HTTP_STATUS.notFound, '用户不存在');
          const newVersion = await repo.updateUserPassword(tx.client, cmd.userId, newHash);
          // 当前会话轮换：旧 token 立即失效；其他会话全部撤销
          await repo.markSessionRotated(tx.client, principal.sessionId, 'password_changed');
          const revoked = await repo.revokeUserSessions(tx.client, cmd.userId, 'password_changed', principal.sessionId);
          await repo.insertSession(tx.client, {
            id: sessionId,
            userId: cmd.userId,
            tokenHash,
            expiresAt,
            ipAddress: ctx.ip ?? null,
            userAgent: truncateUa(ctx.userAgent),
            rotatedFrom: principal.sessionId,
          });
          await tx.audit({
            action: 'auth.password.changed',
            entity: 'user',
            entityId: cmd.userId,
            entityVersion: newVersion,
            summary: '修改密码',
            detail: { revokedOtherSessions: revoked, rotatedFrom: principal.sessionId },
          });
          await tx.outbox({
            eventType: 'auth.password.changed',
            entity: 'user',
            entityId: cmd.userId,
            entityVersion: newVersion,
            payload: { revokedOtherSessions: revoked },
            broadcast: false,
          });
        },
      },
    );
    return { changed: true, token, sessionId, expiresAt: expiresAt.toISOString() };
  }

  /** 当前用户信息（不返回口令哈希）。 */
  async me(principal: AuthenticatedPrincipal): Promise<UserView> {
    const user = await repo.findUserById(this.pool, principal.userId);
    if (!user) throw new AppError(ERROR_CODES.NOT_FOUND, HTTP_STATUS.notFound, '用户不存在');
    const [roles, permissions] = await Promise.all([
      repo.getUserRoles(this.pool, user.id),
      repo.getUserPermissions(this.pool, user.id),
    ]);
    return toUserView(user, roles, permissions);
  }

  // ---------- 会话管理 ----------

  async listSessions(principal: AuthenticatedPrincipal, targetUserId?: string): Promise<SessionView[]> {
    const userId = targetUserId ?? principal.userId;
    if (userId !== principal.userId && !principal.permissions.includes(PERMISSIONS.AUTH_SESSIONS_REVOKE_ANY)) {
      throw new AppError(ERROR_CODES.FORBIDDEN, HTTP_STATUS.forbidden, '无权限查看其他用户会话');
    }
    const rows = await repo.listSessionsByUser(this.pool, userId);
    return rows.map((r) => toSessionView(r, r.id === principal.sessionId));
  }

  async revokeSession(principal: AuthenticatedPrincipal, sessionId: string, ctx: AuthContext = {}): Promise<void> {
    const target = await repo.findSessionById(this.pool, sessionId);
    if (!target) throw new AppError(AUTH_ERROR_CODES.AUTH_SESSION_NOT_FOUND, HTTP_STATUS.notFound, '会话不存在');
    const isOwn = target.user_id === principal.userId;
    if (!isOwn && !principal.permissions.includes(PERMISSIONS.AUTH_SESSIONS_REVOKE_ANY)) {
      throw new AppError(ERROR_CODES.FORBIDDEN, HTTP_STATUS.forbidden, '无权限撤销其他用户会话');
    }
    await runCommand(
      { pool: this.pool, now: () => this.now() },
      // 业务载荷（sessionId）进入幂等请求指纹
      { actor: { id: principal.userId, role: principal.role }, requestId: ctx.requestId, ip: ctx.ip, idempotencyKey: ctx.idempotencyKey, sessionId },
      {
        name: 'auth.session.revoke',
        async execute(tx, cmd) {
          const locked = await repo.lockSessionById(tx.client, cmd.sessionId);
          if (!locked) throw new AppError(AUTH_ERROR_CODES.AUTH_SESSION_NOT_FOUND, HTTP_STATUS.notFound, '会话不存在');
          const changed = await repo.revokeSession(tx.client, cmd.sessionId, isOwn ? 'self_revoked' : 'admin_revoked');
          if (changed) {
            await tx.audit({ action: 'auth.session.revoked', entity: 'auth_session', entityId: cmd.sessionId, summary: isOwn ? '撤销本人会话' : '管理员撤销会话' });
            await tx.outbox({ eventType: 'auth.session.revoked', entity: 'auth_session', entityId: cmd.sessionId, entityVersion: 1, payload: { reason: 'revoked' } });
          }
        },
      },
    );
  }

  /** 会话轮换：旧会话失效 + 新 token 新会话（同事务），返回新 token；用于安全提升或定期轮换。 */
  async rotateSession(principal: AuthenticatedPrincipal, ctx: AuthContext = {}): Promise<{ token: string; sessionId: string; expiresAt: string }> {
    const token = generateSessionToken();
    const tokenHash = sha256Hex(token);
    const sessionId = generateSessionId();
    const now = this.now();
    const expiresAt = new Date(now.getTime() + this.env.AUTH_SESSION_TTL_MS);
    // 会话轮换命令不启用幂等重放：结果包含新会话明文 token（敏感信息不得落库）。
    await runCommand(
      { pool: this.pool, now: () => this.now() },
      { actor: { id: principal.userId, role: principal.role }, requestId: ctx.requestId, ip: ctx.ip, rotatedFrom: principal.sessionId },
      {
        name: 'auth.session.rotate',
        async execute(tx, cmd) {
          const locked = await repo.lockSessionById(tx.client, cmd.rotatedFrom);
          if (!locked || locked.revoked_at !== null || locked.expires_at.getTime() <= now.getTime()) {
            throw new AppError(AUTH_ERROR_CODES.AUTH_SESSION_INVALID, HTTP_STATUS.unauthorized, '会话已失效');
          }
          const rotated = await repo.markSessionRotated(tx.client, cmd.rotatedFrom, 'rotated');
          if (!rotated) throw new AppError(AUTH_ERROR_CODES.AUTH_SESSION_INVALID, HTTP_STATUS.unauthorized, '会话已失效');
          await repo.insertSession(tx.client, {
            id: sessionId,
            userId: principal.userId,
            tokenHash,
            expiresAt,
            ipAddress: ctx.ip ?? null,
            userAgent: truncateUa(ctx.userAgent),
            rotatedFrom: cmd.rotatedFrom,
          });
          await tx.audit({
            action: 'auth.session.rotated',
            entity: 'auth_session',
            entityId: sessionId,
            summary: '会话轮换',
            detail: { rotatedFrom: cmd.rotatedFrom },
          });
          await tx.outbox({ eventType: 'auth.session.rotated', entity: 'auth_session', entityId: sessionId, entityVersion: 1, payload: { rotatedFrom: cmd.rotatedFrom } });
        },
      },
    );
    return { token, sessionId, expiresAt: expiresAt.toISOString() };
  }
}

export { repo };
export type { UserRow, SessionRow } from './repository.js';
