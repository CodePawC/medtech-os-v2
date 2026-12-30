/** projects 写命令共享辅助（错误构造、基础上下文、ID 生成、PG 约束错误识别）。 */
import { randomUUID } from 'node:crypto';
import { AppError, ERROR_CODES, conflict, unprocessable } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { PROJECT_ERROR_CODES } from './constants.js';
import type { RequestCtx } from './types.js';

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

export function newId(prefix: string): string {
  return `${prefix}${randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

export function projectNotFound(): AppError {
  return new AppError(PROJECT_ERROR_CODES.PROJECT_NOT_FOUND, HTTP_STATUS.notFound, '项目不存在');
}

export function milestoneNotFound(): AppError {
  return new AppError(PROJECT_ERROR_CODES.PROJECT_MILESTONE_NOT_FOUND, HTTP_STATUS.notFound, '里程碑不存在');
}

export function tenderNotFound(): AppError {
  return new AppError(ERROR_CODES.TENDER_NOT_FOUND, HTTP_STATUS.notFound, '招标项目不存在');
}

export function bidderNotFound(): AppError {
  return new AppError(ERROR_CODES.TENDER_BIDDER_NOT_FOUND, HTTP_STATUS.notFound, '投标人不存在');
}

export function versionConflict(expectedVersion: number): AppError {
  return conflict(ERROR_CODES.VERSION_CONFLICT, '版本冲突，请刷新后重试', { expectedVersion });
}

export function invalidTransition(message: string): AppError {
  return unprocessable(ERROR_CODES.STATE_INVALID_TRANSITION, message);
}

function pgCode(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null ? (err as { code?: string }).code : undefined;
}

export function isCheckViolation(err: unknown): boolean {
  return pgCode(err) === '23514';
}

export function isForeignKeyViolation(err: unknown): boolean {
  return pgCode(err) === '23503';
}

export function isUniqueViolation(err: unknown): boolean {
  return pgCode(err) === '23505';
}

export function checkError(err: unknown): AppError {
  const constraint = String((err as { constraint?: string }).constraint ?? '');
  if (constraint.includes('date_order')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '结束日期不得早于开始日期', { field: 'endDate' });
  return unprocessable(ERROR_CODES.VALIDATION_ERROR, '数据不满足约束条件');
}
