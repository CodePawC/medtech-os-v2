/** portal 模块内部共享类型（打破 service ↔ commands 循环依赖；不含运行期逻辑）。 */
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

/** 供应商身份绑定（服务端按登录用户 userId 从 portal_supplier_accounts 解析，不信任客户端传入的 supplierId）。 */
export interface SupplierBinding {
  readonly accountId: string;
  readonly userId: string;
  readonly supplierId: string;
  readonly profileId: string;
  readonly displayName: string;
  readonly supplierCode: string;
  readonly supplierName: string;
  readonly status: string;
}

export interface ListResult<T> {
  readonly items: T[];
  readonly total: number;
}
