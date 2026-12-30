/**
 * negotiation 命令共享辅助（错误工厂/锁守卫/上下文）：不依赖 runCommand，供 commands.ts 与 commands-flow.ts 复用。
 * 注意：为避免 check-routes 误报，此处不出现任何 app/typed 路由调用。
 */
import { AppError, ERROR_CODES, conflict, unprocessable } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import type { RequestCtx, NegotiationRow } from './types.js';

export function notFound(): AppError {
  return new AppError(ERROR_CODES.NEGOTIATION_NOT_FOUND, HTTP_STATUS.notFound, '议价会话不存在');
}

export function quoteNotFound(): AppError {
  return new AppError(ERROR_CODES.NEGOTIATION_QUOTE_NOT_FOUND, HTTP_STATUS.notFound, '报价不存在');
}

export function archivedReadonly(): AppError {
  return conflict(ERROR_CODES.ARCHIVED_READONLY, '议价已归档，只读不可修改');
}

export function versionConflict(expectedVersion: number): AppError {
  return conflict(ERROR_CODES.VERSION_CONFLICT, '版本冲突，请刷新后重试', { expectedVersion });
}

export function invalidTransition(message: string): AppError {
  return unprocessable(ERROR_CODES.STATE_INVALID_TRANSITION, message);
}

export function baseCtx(principal: RequestPrincipal, reqCtx: RequestCtx) {
  return {
    actor: { id: principal.userId, role: principal.role },
    requestId: reqCtx.requestId,
    ip: reqCtx.ip,
    idempotencyKey: reqCtx.idempotencyKey,
  };
}

export function lockGuard(locked: NegotiationRow | undefined, expectedVersion: number): NegotiationRow {
  if (!locked) throw notFound();
  if (locked.status === 'archived') throw archivedReadonly();
  if (locked.version !== expectedVersion) throw versionConflict(expectedVersion);
  return locked;
}

export function isHostOrAdmin(principal: RequestPrincipal, locked: NegotiationRow): boolean {
  return principal.role === 'admin' || locked.hostId === principal.userId;
}

export function requireHost(principal: RequestPrincipal, locked: NegotiationRow): void {
  if (!isHostOrAdmin(principal, locked)) throw new AppError(ERROR_CODES.FORBIDDEN, HTTP_STATUS.forbidden, '仅主持人可执行该操作');
}

export function pgCode(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null ? (err as { code?: string }).code : undefined;
}
