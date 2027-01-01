/** non-medical-equipment 模块命令类型：广播函数、命令依赖、请求上下文、命令结果引用（与 equipment/finance 模块一致）。 */
import type pg from 'pg';

export type BroadcastFn = (ev: { entity: string; id: string; version: number; type: string }) => void;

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
