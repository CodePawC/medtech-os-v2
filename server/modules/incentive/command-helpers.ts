/** incentive 写命令共享辅助（错误构造、基础上下文、ID 生成、PG 约束错误识别）。 */
import { randomUUID } from 'node:crypto';
import { AppError, ERROR_CODES, conflict, unprocessable } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { INCENTIVE_ERROR_CODES } from './constants.js';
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

export function ruleNotFound(): AppError {
  return new AppError(INCENTIVE_ERROR_CODES.RULE_NOT_FOUND, HTTP_STATUS.notFound, '积分规则不存在');
}

export function accountNotFound(): AppError {
  return new AppError(INCENTIVE_ERROR_CODES.NOT_FOUND, HTTP_STATUS.notFound, '积分账户不存在');
}

export function rewardNotFound(): AppError {
  return new AppError(INCENTIVE_ERROR_CODES.REWARD_NOT_FOUND, HTTP_STATUS.notFound, '兑换商品不存在');
}

export function redemptionNotFound(): AppError {
  return new AppError(INCENTIVE_ERROR_CODES.REDEMPTION_NOT_FOUND, HTTP_STATUS.notFound, '兑换申请不存在');
}

export function ledgerNotFound(): AppError {
  return new AppError(INCENTIVE_ERROR_CODES.NOT_FOUND, HTTP_STATUS.notFound, '积分流水不存在');
}

export function insufficientPoints(available: number, required: number): AppError {
  return unprocessable(INCENTIVE_ERROR_CODES.INSUFFICIENT_POINTS, '积分余额不足', { available, required });
}

export function outOfStock(available: number, required: number): AppError {
  return unprocessable(INCENTIVE_ERROR_CODES.OUT_OF_STOCK, '商品库存不足', { available, required });
}

export function duplicateAward(): AppError {
  return conflict(INCENTIVE_ERROR_CODES.DUPLICATE, '该来源已发放过积分，请勿重复发放');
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

export function isUniqueViolationOn(err: unknown, constraint: string): boolean {
  return isUniqueViolation(err) && String((err as { constraint?: string }).constraint ?? '').includes(constraint);
}

export function checkError(err: unknown): AppError {
  const constraint = String((err as { constraint?: string }).constraint ?? '');
  if (constraint.includes('balance_consistent')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '账户余额与累计获得/消耗不一致');
  if (constraint.includes('balance_non_negative')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '积分余额不得为负');
  if (constraint.includes('total_consistent')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '兑换总积分应等于单价乘以数量');
  if (constraint.includes('points_sign')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '流水积分符号与类型不匹配');
  if (constraint.includes('quantity_valid')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '兑换数量应在 1–10 之间', { field: 'quantity' });
  if (constraint.includes('points_range')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '单笔积分应在 -1000000 到 1000000 之间', { field: 'points' });
  return unprocessable(ERROR_CODES.VALIDATION_ERROR, '数据不满足约束条件');
}

export {
  applyAdjust,
  applyEarn,
  applyRedeem,
  applyRefund,
  formatDateTime,
  shanghaiToday,
} from './calc.js';

/** PG date 列在 node-pg 中反序列化为 Date；统一转为 YYYY-MM-DD 字符串（Asia/Shanghai 日期不变）。 */
export function pgDateString(value: string | Date | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.slice(0, 10);
  if (Number.isNaN(value.getTime())) return '';
  return formatDateTime(value).slice(0, 10);
}
