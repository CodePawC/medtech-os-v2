/**
 * terminals 命令公共工具：ID 生成、FK/CHECK/UNIQUE 错误映射、通用业务错误。
 * 错误码：设备不存在 → TERMINAL_NOT_FOUND(404)；批次 → TERMINAL_BATCH_NOT_FOUND；
 * 变动单 → TERMINAL_CHANGE_NOT_FOUND；盘点单 → TERMINAL_INVENTORY_NOT_FOUND；
 * 非法流转 → LEDGER_INVALID_STATE(422)；版本冲突 → VERSION_CONFLICT(409)；参数错误 → VALIDATION_ERROR(422/400)。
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

export function terminalNotFound(message = '终端设备不存在'): AppError {
  return new AppError(ERROR_CODES.TERMINAL_NOT_FOUND, HTTP_STATUS.notFound, message);
}

export function batchNotFound(message = '验收入库批次不存在'): AppError {
  return new AppError(ERROR_CODES.TERMINAL_BATCH_NOT_FOUND, HTTP_STATUS.notFound, message);
}

export function changeNotFound(message = '终端变动单不存在'): AppError {
  return new AppError(ERROR_CODES.TERMINAL_CHANGE_NOT_FOUND, HTTP_STATUS.notFound, message);
}

export function inventoryNotFound(message = '终端盘点单不存在'): AppError {
  return new AppError(ERROR_CODES.TERMINAL_INVENTORY_NOT_FOUND, HTTP_STATUS.notFound, message);
}

export function versionConflict(expectedVersion: number): AppError {
  return conflict(ERROR_CODES.VERSION_CONFLICT, '版本冲突，请刷新后重试', { expectedVersion });
}

export function invalidState(message: string): AppError {
  return unprocessable(ERROR_CODES.LEDGER_INVALID_STATE, message);
}

export function validationError(message: string, field?: string): AppError {
  return unprocessable(ERROR_CODES.VALIDATION_ERROR, message, field ? { field } : undefined);
}

export function nullIfEmpty(v: string | null | undefined): string | null {
  return v === undefined || v === null || v === '' ? null : v;
}

function isFkViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23503';
}

/** 把 PG FK(23503) 映射为 422 并指明字段；非 FK 返回 null。 */
export function fkError(err: unknown): AppError | null {
  if (!isFkViolation(err)) return null;
  const c = String((err as { constraint?: string }).constraint ?? '');
  if (c.includes('category_id')) return validationError('设备分类不存在', 'categoryId');
  if (c.includes('intake_batch_id')) return validationError('验收入库批次不存在', 'intakeBatchId');
  if (c.includes('device_id')) return validationError('终端设备不存在', 'deviceId');
  if (c.includes('to_department_id')) return validationError('目标科室不存在', 'toDepartmentId');
  if (c.includes('from_department_id')) return validationError('原科室不存在', 'fromDepartmentId');
  if (c.includes('expected_department_id')) return validationError('盘点期望科室不存在', 'expectedDepartmentId');
  if (c.includes('department_id')) return validationError('所属科室不存在', 'departmentId');
  if (c.includes('supplier_id')) return validationError('供应商不存在', 'supplierId');
  if (c.includes('to_staff_id')) return validationError('目标责任人不存在', 'toStaffId');
  if (c.includes('from_staff_id')) return validationError('原责任人不存在', 'fromStaffId');
  if (c.includes('staff')) return validationError('责任人不存在', 'responsibleStaffId');
  if (c.includes('requested_by') || c.includes('decided_by') || c.includes('started_by') || c.includes('completed_by') || c.includes('checked_by') || c.includes('operator_id') || c.includes('created_by') || c.includes('user')) {
    return validationError('关联用户不存在');
  }
  return validationError('关联的基础数据不存在');
}

/** 把 PG CHECK(23514) 映射为 422 业务错误（带字段）。 */
export function checkError(err: unknown): AppError {
  const c = String((err as { constraint?: string }).constraint ?? '');
  if (c.includes('warranty_after_purchase')) return validationError('保修截止日期不能早于采购日期', 'warrantyUntil');
  if (c.includes('decided_after_created') || c.includes('date_order')) return validationError('日期先后顺序不合法');
  if (c.includes('ip_format')) return validationError('IP 地址格式不正确', 'ipAddress');
  if (c.includes('mac_format')) return validationError('MAC 地址格式不正确（如 00:1A:2B:3C:4D:5E）', 'macAddress');
  if (c.includes('asset_code_format')) return validationError('资产编码格式不正确', 'assetCode');
  if (c.includes('id_format')) return validationError('编号格式不正确');
  if (c.includes('complete_consistent')) return validationError('盘点完成人与完成时间必须同时存在');
  if (c.includes('decision_consistent')) return validationError('审批结果与审批人不一致');
  if (c.includes('type_valid') || c.includes('status_valid') || c.includes('result_valid')) return validationError('枚举值不合法');
  return validationError('数据不满足约束条件');
}
