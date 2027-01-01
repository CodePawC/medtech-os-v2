/**
 * non-medical-equipment 写命令共享辅助（错误构造、基础上下文、ID 生成、PG 约束错误识别、日期归一）。
 * 非法状态流转统一抛 422 LEDGER_INVALID_STATE（errors.ts 既有错误码，不修改 errors.ts）。
 */
import { randomUUID } from 'node:crypto';
import { AppError, ERROR_CODES, conflict, unprocessable } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { NME_ERROR_CODES } from './constants.js';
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

export function equipmentNotFound(): AppError {
  return new AppError(NME_ERROR_CODES.NOT_FOUND, HTTP_STATUS.notFound, '非医设备台账记录不存在');
}

export function batchNotFound(): AppError {
  return new AppError(NME_ERROR_CODES.BATCH_NOT_FOUND, HTTP_STATUS.notFound, '入库批次不存在');
}

export function changeNotFound(): AppError {
  return new AppError(NME_ERROR_CODES.CHANGE_NOT_FOUND, HTTP_STATUS.notFound, '设备变动单不存在');
}

export function inventoryNotFound(): AppError {
  return new AppError(NME_ERROR_CODES.INVENTORY_NOT_FOUND, HTTP_STATUS.notFound, '盘点单不存在');
}

export function inventoryItemNotFound(): AppError {
  return new AppError(NME_ERROR_CODES.INVENTORY_NOT_FOUND, HTTP_STATUS.notFound, '盘点明细不存在');
}

export function versionConflict(expectedVersion: number): AppError {
  return conflict(ERROR_CODES.VERSION_CONFLICT, '版本冲突，请刷新后重试', { expectedVersion });
}

/** 非法状态流转 / 业务状态校验失败：422 LEDGER_INVALID_STATE。 */
export function invalidTransition(message: string, details?: Record<string, unknown>): AppError {
  return unprocessable(NME_ERROR_CODES.INVALID_STATE, message, details);
}

export function validationError(message: string, field?: string): AppError {
  return unprocessable(ERROR_CODES.VALIDATION_ERROR, message, field ? { field } : undefined);
}

/** PG date 列在 node-pg 中反序列化为 Date；统一转为 YYYY-MM-DD 字符串（Asia/Shanghai 日期不变）。 */
export function pgDateString(value: string | Date | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.slice(0, 10);
  if (Number.isNaN(value.getTime())) return '';
  const shifted = new Date(value.getTime() + 8 * 60 * 60 * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${p(shifted.getUTCMonth() + 1)}-${p(shifted.getUTCDate())}`;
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

export function constraintOf(err: unknown): string {
  return String((err as { constraint?: string }).constraint ?? '');
}

/** 设备台账外键冲突 → 422 VALIDATION_ERROR（按约束名给出字段）。 */
export function fkError(err: unknown): AppError | null {
  if (!isForeignKeyViolation(err)) return null;
  const constraint = constraintOf(err);
  if (constraint.includes('category')) return validationError('设备分类不存在', 'categoryId');
  if (constraint.includes('department')) return validationError('科室不存在', 'departmentId');
  if (constraint.includes('supplier')) return validationError('供应商不存在', 'supplierId');
  if (constraint.includes('staff')) return validationError('责任人不存在', 'responsibleStaffId');
  if (constraint.includes('intake_batch')) return validationError('入库批次不存在', 'intakeBatchId');
  return validationError('关联的基础档案不存在');
}

/** CHECK 约束冲突 → 422 VALIDATION_ERROR（按约束名给出提示）。 */
export function checkError(err: unknown): AppError {
  const constraint = constraintOf(err);
  if (constraint.includes('warranty_after_purchase')) return validationError('保修截止日期不能早于采购日期', 'warrantyUntil');
  if (constraint.includes('asset_code_format')) return validationError('资产编码格式不正确（2–64 位字母/数字/_.-）', 'assetCode');
  if (constraint.includes('decision_consistent')) return validationError('变动单决策信息不完整');
  if (constraint.includes('decided_after_created')) return validationError('决策时间不得早于创建时间');
  if (constraint.includes('complete_consistent')) return validationError('盘点完成信息不完整');
  if (constraint.includes('_len')) return validationError('字段长度超出限制');
  return validationError('数据不满足约束条件');
}
