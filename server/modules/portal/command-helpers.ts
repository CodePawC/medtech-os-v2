/**
 * portal 命令公共助手：命令上下文构造、错误构造、PG 约束错误映射、ID 生成。
 * 所有写命令经 kernel/command.ts runCommand（事务 + 行锁 + version 乐观锁 + 幂等键 + 审计/outbox 同事务）。
 */
import { randomUUID } from 'node:crypto';
import { AppError, ERROR_CODES, conflict, isUniqueViolation, unprocessable } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import type { CommandDeps, RequestCtx } from './types.js';

export interface BaseCtx {
  readonly actor: { readonly id: string; readonly role: string };
  readonly requestId?: string;
  readonly ip?: string;
  readonly idempotencyKey?: string;
}

export function baseCtx(principal: RequestPrincipal, reqCtx: RequestCtx): BaseCtx {
  return {
    actor: { id: principal.userId, role: principal.role },
    requestId: reqCtx.requestId,
    ip: reqCtx.ip,
    idempotencyKey: reqCtx.idempotencyKey,
  };
}

export function newPortalId(prefix: string): string {
  return `${prefix}${randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

export function portalNotFound(message: string): AppError {
  return new AppError(ERROR_CODES.PORTAL_NOT_FOUND, HTTP_STATUS.notFound, message);
}

export function portalDuplicate(message: string, details?: unknown): AppError {
  return conflict(ERROR_CODES.PORTAL_DUPLICATE, message, details);
}

export function versionConflict(expectedVersion: number): AppError {
  return conflict(ERROR_CODES.VERSION_CONFLICT, '版本冲突，请刷新后重试', { expectedVersion });
}

export function invalidTransition(message: string): AppError {
  return unprocessable(ERROR_CODES.STATE_INVALID_TRANSITION, message);
}

export function validationError(message: string, details?: unknown): AppError {
  return unprocessable(ERROR_CODES.VALIDATION_ERROR, message, details);
}

export function isCheckViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23514';
}

export function isForeignKeyViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23503';
}

/** 把 PG 唯一约束冲突映射为 409 PORTAL_DUPLICATE（幂等键冲突仍由 runCommand 处理，不会走到这里）。 */
export function mapWriteError(err: unknown, duplicateMessage: string): never {
  if (isUniqueViolation(err)) throw portalDuplicate(duplicateMessage);
  if (isCheckViolation(err)) {
    const constraint = String((err as { constraint?: string }).constraint ?? '');
    throw validationError('数据不满足约束条件', constraint ? { constraint } : undefined);
  }
  if (isForeignKeyViolation(err)) {
    throw portalNotFound('关联资源不存在');
  }
  throw err;
}

/** 命令类基类：只保存依赖工厂（延迟到请求时访问 pool，单测不传 pool 也能装配）。 */
export abstract class PortalCommandBase {
  protected readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  protected get runDeps(): CommandDeps {
    return this.deps();
  }
}
