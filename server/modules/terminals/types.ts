/** terminals 模块内部共享类型（打破 service ↔ commands 循环依赖；不含运行期逻辑）。 */
import type pg from 'pg';

export type BroadcastFn = (event: { entity: string; id: string; version: number; type: string }) => void;

export interface CommandDeps {
  readonly pool: pg.Pool;
  readonly broadcast?: BroadcastFn;
}

export interface RequestCtx {
  readonly ip?: string;
  readonly requestId?: string;
  readonly idempotencyKey?: string;
}

export interface CommandResultRef {
  readonly id: string;
  readonly replayed: boolean;
}

/** 列表查询结果（service 读方法 / SSR 读方法共用）。 */
export interface TerminalsListResult<T> {
  readonly items: T[];
  readonly total: number;
}

/** 写命令结果（service 写方法 / SSR 保存方法共用：最新视图 + 是否幂等重放）。 */
export interface TerminalsWriteOutcome<T> {
  readonly item: T;
  readonly replayed: boolean;
}
