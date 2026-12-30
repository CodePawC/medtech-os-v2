/** finance 写命令共享辅助（错误构造、基础上下文、ID 生成、PG 约束错误识别）。 */
import { randomUUID } from 'node:crypto';
import { AppError, ERROR_CODES, conflict, unprocessable } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { FINANCE_ERROR_CODES } from './constants.js';
import { formatDateTime } from './calc.js';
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

export function contractNotFound(): AppError {
  return new AppError(FINANCE_ERROR_CODES.CONTRACT_NOT_FOUND, HTTP_STATUS.notFound, '合同不存在');
}

export function contractChangeNotFound(): AppError {
  return new AppError(FINANCE_ERROR_CODES.CONTRACT_CHANGE_NOT_FOUND, HTTP_STATUS.notFound, '合同变更记录不存在');
}

export function invoiceNotFound(): AppError {
  return new AppError(FINANCE_ERROR_CODES.INVOICE_NOT_FOUND, HTTP_STATUS.notFound, '发票不存在');
}

export function budgetNotFound(): AppError {
  return new AppError(FINANCE_ERROR_CODES.BUDGET_NOT_FOUND, HTTP_STATUS.notFound, '预算不存在');
}

export function assetNotFound(): AppError {
  return new AppError(FINANCE_ERROR_CODES.ASSET_NOT_FOUND, HTTP_STATUS.notFound, '固定资产不存在');
}

/** PG date 列在 node-pg 中反序列化为 Date；统一转为 YYYY-MM-DD 字符串（Asia/Shanghai 日期不变）。 */
export function pgDateString(value: string | Date | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.slice(0, 10);
  if (Number.isNaN(value.getTime())) return '';
  return formatDateTime(value).slice(0, 10);
}

export function depreciationNotFound(): AppError {
  return new AppError(FINANCE_ERROR_CODES.DEPRECIATION_NOT_FOUND, HTTP_STATUS.notFound, '折旧计提记录不存在');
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
  if (constraint.includes('total_consistent')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '价税合计应等于不含税金额与税额之和', { field: 'totalAmount' });
  if (constraint.includes('nbv_consistent') || constraint.includes('net_book_value_non_negative')) {
    return unprocessable(ERROR_CODES.VALIDATION_ERROR, '净值应等于原值减累计折旧且不得为负', { field: 'originalValue' });
  }
  return unprocessable(ERROR_CODES.VALIDATION_ERROR, '数据不满足约束条件');
}
