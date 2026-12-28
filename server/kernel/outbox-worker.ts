import type pg from 'pg';
import type { Logger } from 'pino';
import type { DomainEvent } from '../shared/response.js';
import { OUTBOX_STATUS } from '../config/constants.js';

export type OutboxHandler = (event: OutboxRow) => Promise<void>;

export interface OutboxRow {
  readonly id: number;
  readonly eventType: string;
  readonly entity: string;
  readonly entityId: string;
  readonly entityVersion: number;
  readonly payload: Record<string, unknown>;
  readonly attempts: number;
  readonly maxAttempts: number;
}

export interface OutboxWorkerOptions {
  readonly pool: pg.Pool;
  readonly logger?: Logger;
  readonly pollMs: number;
  readonly batchSize: number;
  readonly maxAttempts: number;
  /** PG advisory lock 键（单实例选主）。 */
  readonly lockKey: number;
  /** 投递处理器：返回即成功；抛错则重试/死信。 */
  readonly handler?: OutboxHandler;
  /** 同时广播到 SSE 事件总线（仅 {entity,id,version,type}）。 */
  readonly broadcast?: (event: DomainEvent) => void;
}

/**
 * outbox worker 骨架：
 * - 应用内定时轮询；PG advisory lock 选主（多实例只有一个实例领取任务）。
 * - 至少一次投递：领取时 status=processing + locked_by；成功后 delivered；失败 attempts+1，
 *   未达 max_attempts 回 pending 并退避，达到则 dead（死信可查）。
 * - SIGTERM：stop() 置停止标记，等待在途批次 drain 后释放锁/连接。
 */
export class OutboxWorker {
  private readonly pool: pg.Pool;
  private readonly logger?: Logger;
  private readonly pollMs: number;
  private readonly batchSize: number;
  private readonly maxAttempts: number;
  private readonly lockKey: number;
  private readonly handler: OutboxHandler;
  private readonly broadcast?: (event: DomainEvent) => void;
  private readonly workerId: string;
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private stopped = false;
  private draining: Promise<void> | null = null;
  private leaderConn: pg.PoolClient | null = null;
  private leader = false;

  constructor(opts: OutboxWorkerOptions, workerId = `worker-${process.pid}`) {
    this.pool = opts.pool;
    this.logger = opts.logger;
    this.pollMs = opts.pollMs;
    this.batchSize = opts.batchSize;
    this.maxAttempts = opts.maxAttempts;
    this.lockKey = opts.lockKey;
    this.workerId = workerId;
    this.broadcast = opts.broadcast;
    this.handler =
      opts.handler ??
      (async (row) => {
        // 默认处理器：仅记录并视为已投递（S1 骨架；S2 起注册通知/联动处理器）。
        this.logger?.info({ outboxEventId: row.id, entity: row.entity, entityId: row.entityId }, 'outbox delivered (noop handler)');
      });
  }

  get isRunning(): boolean {
    return this.running;
  }

  get isLeader(): boolean {
    return this.leader;
  }

  start(): void {
    if (this.running) return;
    this.stopped = false;
    this.running = true;
    this.schedule(0);
  }

  private schedule(delay: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      void this.tick();
    }, delay);
    this.timer.unref?.();
  }

  private async tick(): Promise<void> {
    if (this.stopped) return;
    this.draining = (async () => {
      try {
        await this.tryAcquireLeadership();
        if (this.leader) await this.processBatch();
      } catch (err) {
        this.logger?.error({ err: (err as Error).message, code: (err as { code?: string }).code }, 'outbox tick failed');
      }
    })();
    try {
      await this.draining;
    } finally {
      this.draining = null;
      if (!this.stopped) this.schedule(this.pollMs);
    }
  }

  /** 通过专用连接持有 session 级 advisory lock 选主。 */
  private async tryAcquireLeadership(): Promise<void> {
    if (this.leader && this.leaderConn) return;
    const conn = await this.pool.connect();
    try {
      const res = await conn.query<{ locked: boolean }>('SELECT pg_try_advisory_lock($1) AS locked', [this.lockKey]);
      if (res.rows[0]?.locked) {
        this.leaderConn = conn;
        this.leader = true;
        this.logger?.info({ workerId: this.workerId }, 'outbox leader acquired');
        return;
      }
    } catch (err) {
      conn.release();
      throw err;
    }
    conn.release();
  }

  private async releaseLeadership(): Promise<void> {
    const conn = this.leaderConn;
    this.leaderConn = null;
    this.leader = false;
    if (!conn) return;
    try {
      await conn.query('SELECT pg_advisory_unlock($1)', [this.lockKey]);
    } catch {
      // 连接断开时锁自动释放
    } finally {
      conn.release();
    }
  }

  /** 领取并投递一批：FOR UPDATE SKIP LOCKED 保证并发安全（多实例场景）。 */
  async processBatch(): Promise<number> {
    const client = await this.pool.connect();
    let rows: OutboxRow[];
    try {
      await client.query('BEGIN');
      const res = await client.query<{
        id: string;
        event_type: string;
        entity: string;
        entity_id: string;
        entity_version: number;
        event_data: Record<string, unknown>;
        attempts: number;
        max_attempts: number;
      }>(
        `WITH picked AS (
           SELECT id FROM outbox_events
           WHERE status = 'pending' AND available_at <= now()
           ORDER BY id
           FOR UPDATE SKIP LOCKED
           LIMIT $1
         )
         UPDATE outbox_events o
         SET status = 'processing', locked_by = $2, locked_at = now(), updated_at = now()
         FROM picked WHERE o.id = picked.id
         RETURNING o.id, o.event_type, o.entity, o.entity_id, o.entity_version, o.event_data, o.attempts, o.max_attempts`,
        [this.batchSize, this.workerId],
      );
      rows = res.rows.map((r) => ({
        id: Number(r.id),
        eventType: r.event_type,
        entity: r.entity,
        entityId: r.entity_id,
        entityVersion: r.entity_version,
        payload: r.event_data,
        attempts: r.attempts,
        maxAttempts: r.max_attempts,
      }));
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
    if (rows.length === 0) return 0;

    for (const row of rows) {
      try {
        await this.handler(row);
        await this.pool.query(
          `UPDATE outbox_events SET status = 'delivered', processed_at = now(), updated_at = now(), last_error = NULL WHERE id = $1`,
          [row.id],
        );
        this.broadcast?.({ entity: row.entity, id: row.entityId, version: row.entityVersion, type: row.eventType });
        this.logger?.info({ outboxEventId: row.id, entity: row.entity, entityId: row.entityId, attempts: row.attempts }, 'outbox event delivered');
      } catch (err) {
        const attempts = row.attempts + 1;
        const dead = attempts >= Math.min(row.maxAttempts, this.maxAttempts);
        const backoffSec = Math.min(300, 2 ** attempts);
        await this.pool.query(
          `UPDATE outbox_events
             SET status = $2, attempts = $3, last_error = $4, locked_by = NULL, locked_at = NULL,
                 available_at = CASE WHEN $2 = 'pending' THEN now() + ($5 || ' seconds')::interval ELSE available_at END,
                 updated_at = now()
           WHERE id = $1`,
          [row.id, dead ? OUTBOX_STATUS.DEAD : OUTBOX_STATUS.PENDING, attempts, (err as Error).message.slice(0, 500), String(backoffSec)],
        );
        this.logger?.warn({ outboxEventId: row.id, attempts, code: dead ? 'OUTBOX_DEAD' : 'OUTBOX_RETRY' }, 'outbox delivery failed');
      }
    }
    return rows.length;
  }

  /** SIGTERM drain：停止调度，等待在途批次完成，释放 advisory lock。 */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.draining) {
      try {
        await this.draining;
      } catch {
        // 忽略在途批次错误
      }
    }
    await this.releaseLeadership();
    this.running = false;
    this.logger?.info({ workerId: this.workerId }, 'outbox worker stopped');
  }
}
