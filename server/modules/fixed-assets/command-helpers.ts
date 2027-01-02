/** fixed-assets 写命令共享辅助（错误构造、基础上下文、ID 生成、PG 约束错误识别、操作人名称）。 */
import { randomUUID } from 'node:crypto';
import { AppError, ERROR_CODES, conflict, unprocessable } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { FIXED_ASSET_ERROR_CODES } from './constants.js';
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

/** 履历/审计记录的操作人显示名（1–100 字；displayName 为空时回退 username/系统）。 */
export function operatorNameOf(principal: RequestPrincipal): string {
  const raw = (principal.displayName || principal.username || '系统').trim();
  return (raw || '系统').slice(0, 100);
}

export function newId(prefix: string): string {
  return `${prefix}${randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

export function assetNotFound(): AppError {
  return new AppError(FIXED_ASSET_ERROR_CODES.ASSET_NOT_FOUND, HTTP_STATUS.notFound, '固定资产不存在');
}

export function depreciationNotFound(): AppError {
  return new AppError(FIXED_ASSET_ERROR_CODES.DEPRECIATION_NOT_FOUND, HTTP_STATUS.notFound, '折旧计提记录不存在');
}

export function changeNotFound(): AppError {
  return new AppError(FIXED_ASSET_ERROR_CODES.CHANGE_NOT_FOUND, HTTP_STATUS.notFound, '固定资产变更申请不存在');
}

export function inventoryNotFound(message = '固定资产盘点单不存在'): AppError {
  return new AppError(FIXED_ASSET_ERROR_CODES.INVENTORY_NOT_FOUND, HTTP_STATUS.notFound, message);
}

export function importBatchNotFound(): AppError {
  return new AppError(FIXED_ASSET_ERROR_CODES.IMPORT_BATCH_NOT_FOUND, HTTP_STATUS.notFound, '固定资产导入批次不存在');
}

export function reconciliationNotFound(): AppError {
  return new AppError(FIXED_ASSET_ERROR_CODES.RECONCILIATION_NOT_FOUND, HTTP_STATUS.notFound, '固定资产对账单不存在');
}

/** PG date 列在 node-pg 中反序列化为 Date；统一转为 YYYY-MM-DD 字符串（Asia/Shanghai 日期不变）。 */
export function pgDateString(value: string | Date | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.slice(0, 10);
  if (Number.isNaN(value.getTime())) return '';
  return formatDateTime(value).slice(0, 10);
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

/** 把 PG CHECK 约束名映射为 422 可读消息（覆盖 0012 卡片/折旧与 0016 扩展表约束）。 */
export function checkError(err: unknown): AppError {
  const constraint = String((err as { constraint?: string }).constraint ?? '');
  if (constraint.includes('nbv_consistent') || constraint.includes('net_book_value_non_negative')) {
    return unprocessable(ERROR_CODES.VALIDATION_ERROR, '净值应等于原值减累计折旧且不得为负', { field: 'originalValue' });
  }
  if (constraint.includes('original_non_negative') || constraint.includes('accumulated_non_negative')) {
    return unprocessable(ERROR_CODES.VALIDATION_ERROR, '原值与累计折旧不得为负', { field: 'originalValue' });
  }
  if (constraint.includes('residual_rate_range')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '残值率应在 0–100 之间', { field: 'residualRate' });
  if (constraint.includes('life_range')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '使用年限应在 1–100 之间', { field: 'usefulLifeYears' });
  if (constraint.includes('method_valid')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '折旧方法无效', { field: 'depreciationMethod' });
  if (constraint.includes('card_no_format')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '卡片编号格式不正确', { field: 'cardNo' });
  if (constraint.includes('category_valid')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '资产分类无效', { field: 'category' });
  if (constraint.includes('status_valid')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '状态无效', { field: 'status' });
  if (constraint.includes('difference_consistent')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '对账差额应等于台账合计减财务合计', { field: 'difference' });
  if (constraint.includes('decision_consistent')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '已审批的变更必须记录审批人');
  if (constraint.includes('complete_consistent')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '盘点完成人/完成时间不一致');
  if (constraint.includes('close_consistent')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '对账关闭人/关闭时间不一致');
  if (constraint.includes('amount_non_negative')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '金额不得为负', { field: 'amount' });
  if (constraint.includes('allocated_amount_non_negative')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '分摊金额不得为负', { field: 'allocatedAmount' });
  if (constraint.includes('allocation_ratio_range')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '分摊比例应在 0–100 之间', { field: 'allocationRatio' });
  if (constraint.includes('import_mode_valid')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '仅支持按卡片号合并导入（merge_by_card_no）', { field: 'importMode' });
  if (constraint.includes('period_format')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '期间格式应为 YYYY-MM', { field: 'period' });
  if (constraint.includes('reason_len')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '变更原因应为 1–1000 字', { field: 'reason' });
  if (constraint.includes('title_len')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '标题应为 1–200 字', { field: 'title' });
  if (constraint.includes('operator_name_len')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '操作人名称应为 1–100 字');
  if (constraint.includes('comment_len') || constraint.includes('note_len')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '备注/说明超出长度限制');
  if (constraint.includes('action_valid')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '履历动作无效');
  return unprocessable(ERROR_CODES.VALIDATION_ERROR, '数据不满足约束条件');
}
