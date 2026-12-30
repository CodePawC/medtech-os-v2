/**
 * lifecycle 命令公共工具：ID 生成、FK/CHECK/UNIQUE 错误映射、通用业务错误、日期计算。
 * 错误码：记录不存在 → LIFECYCLE_RECORD_NOT_FOUND(404)；库存不足 → LIFECYCLE_STOCK_INSUFFICIENT(422)；
 * 非法流转 → STATE_INVALID_TRANSITION(422)；版本冲突 → VERSION_CONFLICT(409)；参数错误 → VALIDATION_ERROR(422/400)。
 */
import { randomUUID } from 'node:crypto';
import { AppError, ERROR_CODES, conflict, unprocessable } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import type { RequestCtx } from './types.js';

export function newId(prefix: string): string {
  return `${prefix}${randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

export function baseCtx(principal: RequestPrincipal, reqCtx: RequestCtx) {
  return {
    actor: { id: principal.userId, role: principal.role },
    requestId: reqCtx.requestId,
    ip: reqCtx.ip,
    idempotencyKey: reqCtx.idempotencyKey,
  };
}

export function recordNotFound(message = '记录不存在'): AppError {
  return new AppError(ERROR_CODES.LIFECYCLE_RECORD_NOT_FOUND, HTTP_STATUS.notFound, message);
}

export function versionConflict(expectedVersion: number): AppError {
  return conflict(ERROR_CODES.VERSION_CONFLICT, '版本冲突，请刷新后重试', { expectedVersion });
}

export function invalidTransition(message: string): AppError {
  return unprocessable(ERROR_CODES.STATE_INVALID_TRANSITION, message);
}

export function validationError(message: string, field?: string): AppError {
  return unprocessable(ERROR_CODES.VALIDATION_ERROR, message, field ? { field } : undefined);
}

export function badRequest(message: string): AppError {
  return new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, message);
}

export function stockInsufficient(available: number, requested: number): AppError {
  return unprocessable(ERROR_CODES.LIFECYCLE_STOCK_INSUFFICIENT, `备件库存不足（当前 ${available}，需出库 ${requested}）`, { available, requested });
}

export function duplicateCode(code: string): AppError {
  return conflict(ERROR_CODES.CONFLICT, `编码「${code}」已存在`, { field: 'code' });
}

function isFkViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23503';
}

function isCheckViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23514';
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505';
}

function fkError(err: unknown): AppError | null {
  if (!isFkViolation(err)) return null;
  const c = String((err as { constraint?: string }).constraint ?? '');
  if (c.includes('equipment_id')) return validationError('关联设备不存在', 'equipmentId');
  if (c.includes('supplier_id')) return validationError('关联供应商不存在', 'supplierId');
  if (c.includes('department_id')) return validationError('关联科室不存在', 'departmentId');
  if (c.includes('plan_id')) return validationError('关联维保计划不存在', 'planId');
  if (c.includes('instrument_id')) return validationError('关联计量器具不存在', 'instrumentId');
  if (c.includes('scrap_request_id')) return validationError('关联报废申请不存在', 'scrapRequestId');
  if (c.includes('loan_id')) return validationError('关联借用单不存在', 'loanId');
  if (c.includes('part_id')) return validationError('关联备件不存在', 'partId');
  if (c.includes('user') || c.includes('created_by') || c.includes('decided_by') || c.includes('handled_by') || c.includes('calibrated_by') || c.includes('operator_id')) {
    return validationError('关联用户不存在');
  }
  return validationError('关联的基础数据不存在');
}

function checkError(err: unknown): AppError {
  const c = String((err as { constraint?: string }).constraint ?? '');
  if (c.includes('date_order') || c.includes('due_order')) return validationError('日期先后顺序不合法');
  if (c.includes('code_format')) return validationError('编码格式不正确', 'code');
  if (c.includes('approval_id_format')) return validationError('审批单号格式不正确', 'approvalId');
  if (c.includes('status') || c.includes('type') || c.includes('method') || c.includes('result') || c.includes('frequency')) {
    return validationError('枚举值不合法');
  }
  return validationError('数据不满足约束条件');
}

/** 把 PG FK(23503)/CHECK(23514)/UNIQUE(23505) 错误映射为稳定的 422/409 业务错误。 */
export async function withPgErrors<T>(fn: () => Promise<T>, uniqueMessage?: string): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const fk = fkError(err);
    if (fk) throw fk;
    if (isUniqueViolation(err)) {
      if (uniqueMessage) throw conflict(ERROR_CODES.CONFLICT, uniqueMessage);
      const c = String((err as { constraint?: string }).constraint ?? '');
      if (c.includes('code')) throw validationError('编码已存在', 'code');
      throw conflict(ERROR_CODES.CONFLICT, uniqueMessage ?? '数据已存在');
    }
    if (isCheckViolation(err)) throw checkError(err);
    throw err;
  }
}

/** 把 pg DATE（Date 或 'YYYY-MM-DD' 字符串）归一为 'YYYY-MM-DD'。 */
export function dateOnly(v: Date | string | null | undefined): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return v.slice(0, 10);
  const y = v.getFullYear();
  const m = String(v.getMonth() + 1).padStart(2, '0');
  const d = String(v.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** 在 'YYYY-MM-DD' 上增加自然月（月末溢出时收敛到目标月最后一天）。 */
export function addMonths(dateStr: string, months: number): string {
  const [y, m, d] = dateStr.split('-').map((s) => Number(s));
  const base = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1 + months, 1));
  const yy = base.getUTCFullYear();
  const mm = base.getUTCMonth();
  const lastDay = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
  const day = Math.min(d ?? 1, lastDay);
  return `${yy}-${String(mm + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function todayStr(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}
