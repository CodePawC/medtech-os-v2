/**
 * equipment 入库批次共享工具（打破 service ↔ service-batch 循环依赖；不含 SQL）：
 * 批次不存在错误、SSR 幂等键、批次状态文案、批次写结果类型。
 */
import { randomUUID } from 'node:crypto';
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import { BATCH_STATUS_LABELS } from './constants.js';
import type { BatchView } from './schema-batch.js';

/** 批次不存在错误（API/SSR 共用）。 */
export function batchNotFound(): AppError {
  return new AppError(ERROR_CODES.MEDICAL_EQUIPMENT_BATCH_NOT_FOUND, HTTP_STATUS.notFound, '入库批次不存在');
}

/** SSR 表单隐藏幂等键（每次渲染新值）。 */
export function newSsrKey(): string {
  return `ssr-${randomUUID()}`;
}

/** 批次状态中文文案（未知状态原样返回）。 */
export function batchStatusLabelOf(status: string): string {
  return (BATCH_STATUS_LABELS as Record<string, string>)[status] ?? status;
}

export interface BatchListResult {
  readonly items: BatchView[];
  readonly total: number;
}

export interface BatchWriteOutcome {
  readonly item: BatchView;
  readonly replayed: boolean;
}
