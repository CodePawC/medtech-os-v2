/** attachments 模块内部共享类型（打断 service ↔ commands 循环依赖；不含运行期逻辑）。 */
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
  readonly version: number;
}
