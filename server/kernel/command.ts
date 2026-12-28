import type pg from 'pg';
import { ERROR_CODES, AppError, conflict, isUniqueViolation } from '../shared/errors.js';
import { sha256Hex, stableHash } from '../shared/hash.js';
import { pickLogMeta, type Logger } from '../shared/logger.js';
import type { DomainEvent } from '../shared/response.js';
import { OUTBOX_STATUS } from '../config/constants.js';

/** 命令执行上下文：由路由层/SSR 表单/适配器构造，传入命令处理器。 */
export interface CommandContext {
  readonly actor: { readonly id: string; readonly role: string };
  readonly requestId?: string;
  readonly ip?: string;
  /** 幂等键（来自 Idempotency-Key 头或 SSR 隐藏字段）；无键时不做幂等存储。 */
  readonly idempotencyKey?: string;
  /** 客户端携带的聚合版本（乐观锁）。 */
  readonly expectedVersion?: number;
}

export interface AuditInput {
  readonly action: string;
  readonly entity: string;
  readonly entityId: string;
  readonly entityVersion?: number;
  readonly summary?: string;
  readonly detail?: Record<string, unknown>;
}

export interface OutboxInput {
  readonly eventType: string;
  readonly entity: string;
  readonly entityId: string;
  readonly entityVersion: number;
  readonly payload?: Record<string, unknown>;
  /** 是否同时广播给 SSE 事件总线（只推 {entity,id,version,type}）。 */
  readonly broadcast?: boolean;
}

export interface CommandSpec<TCtx extends CommandContext, TResult> {
  /** 命令名，全局唯一，如 'approvals.decide'；参与幂等指纹计算。 */
  readonly name: string;
  /** 幂等键有效期（毫秒），默认 24h。 */
  readonly idempotencyTtlMs?: number;
  /** 在事务内执行命令主体：通过 tx 访问 repository / 锁 / 审计 / outbox。 */
  readonly execute: (tx: CommandTx<TCtx>, ctx: TCtx) => Promise<TResult>;
  /** 结果序列化为可存储 JSON（默认直接存）。 */
  readonly serializeResult?: (result: TResult) => unknown;
}

export interface CommandTx<TCtx extends CommandContext> {
  readonly client: pg.PoolClient;
  readonly ctx: TCtx;
  /** SELECT ... FOR UPDATE 行锁辅助：返回锁定行（不存在返回 undefined）。 */
  lockById<T extends pg.QueryResultRow = pg.QueryResultRow>(
    table: string,
    id: string,
    idColumn?: string,
  ): Promise<T | undefined>;
  /** 读取当前 version（不存在抛 NOT_FOUND）；用于乐观锁比对。 */
  requireVersion(table: string, id: string): Promise<number>;
  /** 乐观锁更新：UPDATE ... WHERE id=$1 AND version=$2 RETURNING version；版本不匹配抛 409 VERSION_CONFLICT。 */
  updateWithVersion(
    table: string,
    id: string,
    expectedVersion: number,
    setSql: string,
    params: unknown[],
  ): Promise<number>;
  /** 同事务写审计日志。 */
  audit(input: AuditInput): Promise<void>;
  /** 同事务写 outbox 事件。 */
  outbox(input: OutboxInput): Promise<number>;
}

export interface CommandDeps {
  readonly pool: pg.Pool;
  readonly logger?: Logger;
  readonly broadcast?: (event: DomainEvent) => void;
  readonly now?: () => Date;
}

export interface CommandResult<TResult> {
  readonly result: TResult;
  readonly replayed: boolean;
  readonly version?: number;
  readonly outboxIds: readonly number[];
}

const IDENT = /^[a-z_][a-z0-9_]*$/;
function assertIdent(name: string): string {
  if (!IDENT.test(name)) throw new Error(`非法标识符：${name}`);
  return name;
}

const DEFAULT_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * 命令处理器：PG 事务封装 + SELECT FOR UPDATE 辅助 + version 乐观锁 + idempotency_keys 幂等 +
 * audit_logs / outbox_events 同事务写入。所有写操作必须经此入口。
 */
export async function runCommand<TCtx extends CommandContext, TResult>(
  deps: CommandDeps,
  ctx: TCtx,
  spec: CommandSpec<TCtx, TResult>,
): Promise<CommandResult<TResult>> {
  const now = deps.now ?? (() => new Date());
  const keyHash = ctx.idempotencyKey ? sha256Hex(`${spec.name}:${ctx.idempotencyKey}`) : undefined;
  // 幂等请求指纹：仅命令名 + 操作人 + 业务载荷；排除 requestId/ip/idempotencyKey 等请求级元数据（同 key 重试指纹一致）。
  const { actor: _actor, requestId: _requestId, ip: _ip, idempotencyKey: _idempotencyKey, ...payload } = ctx;
  const requestHash = stableHash({ command: spec.name, actor: ctx.actor.id, payload: JSON.parse(JSON.stringify(payload)) });
  const client = await deps.pool.connect();
  const outboxIds: number[] = [];
  const events: DomainEvent[] = [];
  try {
    await client.query('BEGIN');
    if (keyHash) {
      const existing = await claimIdempotency(client, keyHash, spec.name, requestHash, ctx, spec.idempotencyTtlMs ?? DEFAULT_IDEMPOTENCY_TTL_MS, now());
      if (existing) {
        await client.query('COMMIT');
        deps.logger?.info(pickLogMeta({ command: spec.name, idempotencyKeyHash: keyHash, statusCode: 200 }), 'command idempotent replay');
        return { result: existing as TResult, replayed: true, outboxIds: [] };
      }
    }
    const tx: CommandTx<TCtx> = {
      client,
      ctx,
      async lockById(table, id, idColumn = 'id') {
        const t = assertIdent(table);
        const col = assertIdent(idColumn);
        const res = await client.query(`SELECT * FROM ${t} WHERE ${col} = $1 FOR UPDATE`, [id]);
        return res.rows[0] as never;
      },
      async requireVersion(table, id) {
        const t = assertIdent(table);
        const res = await client.query<{ version: number }>(`SELECT version FROM ${t} WHERE id = $1`, [id]);
        const row = res.rows[0];
        if (!row) throw new AppError(ERROR_CODES.NOT_FOUND, 404, '资源不存在');
        return row.version;
      },
      async updateWithVersion(table, id, expectedVersion, setSql, params) {
        const t = assertIdent(table);
        const res = await client.query<{ version: number }>(
          `UPDATE ${t} SET ${setSql}, version = version + 1, updated_at = now() WHERE id = $1 AND version = $2 RETURNING version`,
          [id, expectedVersion, ...params],
        );
        const row = res.rows[0];
        if (!row) throw conflict(ERROR_CODES.VERSION_CONFLICT, '版本冲突，请刷新后重试', { expectedVersion });
        return row.version;
      },
      async audit(input) {
        await client.query(
          `INSERT INTO audit_logs (request_id, actor_id, actor_role, action, entity, entity_id, entity_version, summary, detail, ip_address)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)`,
          [
            ctx.requestId ?? null,
            ctx.actor.id || null,
            ctx.actor.role || null,
            input.action,
            input.entity,
            input.entityId,
            input.entityVersion ?? null,
            input.summary ?? null,
            input.detail ? JSON.stringify(input.detail) : null,
            ctx.ip ?? null,
          ],
        );
      },
      async outbox(input) {
        const res = await client.query<{ id: string }>(
          `INSERT INTO outbox_events (event_type, entity, entity_id, entity_version, event_data)
           VALUES ($1, $2, $3, $4, $5::jsonb) RETURNING id`,
          [input.eventType, input.entity, input.entityId, input.entityVersion, JSON.stringify(input.payload ?? {})],
        );
        const id = Number(res.rows[0]?.id);
        outboxIds.push(id);
        if (input.broadcast !== false) {
          events.push({ entity: input.entity, id: input.entityId, version: input.entityVersion, type: input.eventType });
        }
        return id;
      },
    };
    const result = await spec.execute(tx, ctx);
    if (keyHash) {
      const serialized = spec.serializeResult ? spec.serializeResult(result) : result;
      await client.query(
        `UPDATE idempotency_keys SET status = 'completed', result_status = 200, result_body = $2::jsonb, updated_at = now() WHERE key = $1`,
        [keyHash, JSON.stringify(serialized ?? null)],
      );
    }
    await client.query('COMMIT');
    for (const ev of events) deps.broadcast?.(ev);
    deps.logger?.info(
      pickLogMeta({ command: spec.name, entity: events[0]?.entity, entityId: events[0]?.id, version: events[0]?.version, outboxEventId: outboxIds[0] }),
      'command executed',
    );
    return { result, replayed: false, outboxIds, version: events[0]?.version };
  } catch (err) {
    await safeRollback(client);
    if (keyHash && isUniqueViolation(err)) {
      // 并发同 key：读取首次结果返回
      const existing = await readCompleted(deps.pool, keyHash);
      if (existing !== undefined) return { result: existing as TResult, replayed: true, outboxIds: [] };
    }
    throw err;
  } finally {
    client.release();
  }
}

async function safeRollback(client: pg.PoolClient): Promise<void> {
  try {
    await client.query('ROLLBACK');
  } catch {
    // 连接已断开时忽略回滚错误
  }
}

/**
 * 占用幂等键：已存在且已完成则返回首次结果；已存在且指纹不同抛 409 IDEMPOTENCY_MISMATCH；
 * 不存在则插入 in_progress。并发插入冲突由调用方捕获唯一约束后读取首次结果。
 */
async function claimIdempotency(
  client: pg.PoolClient,
  keyHash: string,
  command: string,
  requestHash: string,
  _ctx: CommandContext,
  ttlMs: number,
  now: Date,
): Promise<unknown | undefined> {
  const expiresAt = new Date(now.getTime() + ttlMs);
  const res = await client.query<{ request_hash: string; status: string; result_body: unknown }>(
    `SELECT request_hash, status, result_body FROM idempotency_keys WHERE key = $1 FOR UPDATE`,
    [keyHash],
  );
  const row = res.rows[0];
  if (row) {
    if (row.request_hash !== requestHash) {
      throw conflict(ERROR_CODES.IDEMPOTENCY_MISMATCH, '幂等键已用于不同的请求内容', { idempotencyKeyHash: keyHash });
    }
    if (row.status === 'completed') return row.result_body;
    throw conflict(ERROR_CODES.CONFLICT, '相同幂等键的命令正在处理中，请稍后重试');
  }
  await client.query(
    `INSERT INTO idempotency_keys (key, command, request_hash, status, expires_at) VALUES ($1, $2, $3, 'in_progress', $4)`,
    [keyHash, command, requestHash, expiresAt],
  );
  return undefined;
}

async function readCompleted(pool: pg.Pool, keyHash: string): Promise<unknown | undefined> {
  const res = await pool.query<{ status: string; result_body: unknown }>(
    `SELECT status, result_body FROM idempotency_keys WHERE key = $1`,
    [keyHash],
  );
  const row = res.rows[0];
  return row && row.status === 'completed' ? row.result_body : undefined;
}

export { OUTBOX_STATUS };
