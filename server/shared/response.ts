import type { ErrorBody } from './errors.js';

export interface PageMeta {
  page: number;
  pageSize: number;
  total: number;
}

export interface SuccessEnvelope<T> {
  success: true;
  data: T;
  meta?: Record<string, unknown> & Partial<PageMeta>;
}

export interface FailureEnvelope {
  success: false;
  error: ErrorBody;
}

export type Envelope<T> = SuccessEnvelope<T> | FailureEnvelope;

/** 成功响应包：{ success: true, data, meta? }。 */
export function ok<T>(data: T, meta?: SuccessEnvelope<T>['meta']): SuccessEnvelope<T> {
  return meta === undefined ? { success: true, data } : { success: true, data, meta };
}

/** 失败响应包：{ success: false, error: { code, message, details? } }。 */
export function fail(error: ErrorBody): FailureEnvelope {
  return { success: false, error };
}

/** 统一 SSE 事件载荷：仅 { entity, id, version, type }，不含敏感明文。 */
export interface DomainEvent {
  entity: string;
  id: string;
  version: number;
  type: string;
}
