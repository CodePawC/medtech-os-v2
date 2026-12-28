import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import pg from 'pg';
import { OutboxWorker } from '../../server/kernel/outbox-worker.js';

const { Pool } = pg;
let pool: pg.Pool;
const ENTITY = 'outbox_test';

beforeAll(async () => {
  pool = new Pool({ connectionString: process.env.DATABASE_URL as string, max: 8 });
  await pool.query(`DELETE FROM outbox_events WHERE entity = $1`, [ENTITY]);
});

afterAll(async () => {
  await pool.query(`DELETE FROM outbox_events WHERE entity = $1`, [ENTITY]);
  await pool.end();
});

async function insertEvent(id: string, entityVersion = 1): Promise<number> {
  const res = await pool.query<{ id: string }>(
    `INSERT INTO outbox_events (event_type, entity, entity_id, entity_version, event_data) VALUES ('outbox_test.fired', $1, $2, $3, '{}'::jsonb) RETURNING id`,
    [ENTITY, id, entityVersion],
  );
  return Number(res.rows[0]?.id);
}

async function rowOf(id: number): Promise<{ status: string; attempts: number; last_error: string | null; locked_by: string | null }> {
  const res = await pool.query(`SELECT status, attempts, last_error, locked_by FROM outbox_events WHERE id = $1`, [id]);
  return res.rows[0];
}

describe('kernel/outbox-worker (integration, app role)', () => {
  it('至少一次投递：成功 → delivered + processed_at；广播只含四字段', async () => {
    const id = await insertEvent('O-1');
    const delivered: number[] = [];
    const broadcasted: unknown[] = [];
    const worker = new OutboxWorker(
      {
        pool,
        pollMs: 50,
        batchSize: 10,
        maxAttempts: 3,
        lockKey: 7421999,
        handler: async (row) => { delivered.push(row.id); },
        broadcast: (ev) => broadcasted.push(ev),
      },
      'test-worker',
    );
    const count = await worker.processBatch();
    expect(count).toBeGreaterThanOrEqual(1);
    expect(delivered).toContain(id);
    const row = await pool.query(`SELECT status, processed_at FROM outbox_events WHERE id = $1`, [id]);
    expect(row.rows[0].status).toBe('delivered');
    expect(row.rows[0].processed_at).not.toBeNull();
    expect(broadcasted).toContainEqual({ entity: ENTITY, id: 'O-1', version: 1, type: 'outbox_test.fired' });
  });

  it('失败重试计数：未达上限回 pending 并退避；达到上限 dead + last_error', async () => {
    const id = await insertEvent('O-2');
    let failCalls = 0;
    const worker = new OutboxWorker(
      {
        pool,
        pollMs: 50,
        batchSize: 10,
        maxAttempts: 2,
        lockKey: 7421998,
        handler: async () => { failCalls += 1; throw new Error('downstream unavailable'); },
      },
      'test-worker-fail',
    );
    // 第一次失败：attempts=1 → pending（退避 available_at 在未来）
    await worker.processBatch();
    expect(failCalls).toBe(1);
    let row = await rowOf(id);
    expect(row).toMatchObject({ status: 'pending', attempts: 1, last_error: 'downstream unavailable', locked_by: null });
    // 立即再领取：available_at 未到，不会被领取
    const notYet = await worker.processBatch();
    expect(notYet).toBe(0);
    // 手动把 available_at 提前，模拟退避到期 → 第二次失败达到 max_attempts=2 → dead
    await pool.query(`UPDATE outbox_events SET available_at = now() - interval '1 second' WHERE id = $1`, [id]);
    await worker.processBatch();
    row = await rowOf(id);
    expect(row).toMatchObject({ status: 'dead', attempts: 2, last_error: 'downstream unavailable' });
  });

  it('advisory lock 选主：同一 lockKey 只有一个实例获得锁；stop 后释放', async () => {
    const lockKey = 7421997;
    const a = new OutboxWorker({ pool, pollMs: 60000, batchSize: 1, maxAttempts: 1, lockKey, handler: async () => undefined }, 'leader-a');
    const b = new OutboxWorker({ pool, pollMs: 60000, batchSize: 1, maxAttempts: 1, lockKey, handler: async () => undefined }, 'leader-b');
    // 通过一次 processBatch 之前的锁尝试触发选主：用 start/stop 观察 isLeader
    a.start();
    b.start();
    await new Promise((r) => setTimeout(r, 150));
    const leaders = [a.isLeader, b.isLeader].filter(Boolean).length;
    expect(leaders).toBe(1);
    await a.stop();
    await b.stop();
    expect(a.isLeader).toBe(false);
    expect(b.isLeader).toBe(false);
  });

  it('start 轮询自动投递 + stop drain 后不再处理新事件', async () => {
    const id = await insertEvent('O-3');
    const seen: number[] = [];
    const worker = new OutboxWorker(
      {
        pool,
        pollMs: 50,
        batchSize: 10,
        maxAttempts: 3,
        lockKey: 7421996,
        handler: async (row) => { seen.push(row.id); },
      },
      'test-worker-poll',
    );
    worker.start();
    await new Promise((r) => setTimeout(r, 300));
    await worker.stop();
    expect(worker.isRunning).toBe(false);
    expect(seen).toContain(id);
    const row = await rowOf(id);
    expect(row.status).toBe('delivered');
  });
});
