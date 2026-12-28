import { describe, it, expect } from 'vitest';
import { OutboxWorker } from '../../server/kernel/outbox-worker.js';
import { FakePool } from '../helpers/fake-pg.js';
import type pg from 'pg';

function makePool(): { pool: pg.Pool; fake: FakePool } {
  const fake = new FakePool();
  return { pool: fake as unknown as pg.Pool, fake };
}

const baseOpts = { pollMs: 60_000, batchSize: 10, maxAttempts: 3, lockKey: 777001 };

describe('kernel/outbox-worker (unit, fake pool)', () => {
  it('成功投递：status=delivered + processed_at + 广播四字段事件', async () => {
    const { pool, fake } = makePool();
    fake.addOutboxRow({ entity_id: 'E-1', event_type: 'e.created' });
    const delivered: number[] = [];
    const broadcasted: unknown[] = [];
    const worker = new OutboxWorker(
      { ...baseOpts, pool, handler: async (row) => { delivered.push(row.id); }, broadcast: (ev) => broadcasted.push(ev) },
      'w-1',
    );
    const n = await worker.processBatch();
    expect(n).toBe(1);
    expect(delivered).toEqual([1]);
    expect(fake.outbox[0]).toMatchObject({ status: 'delivered', locked_by: 'w-1' });
    expect(fake.outbox[0]?.processed_at).toBeInstanceOf(Date);
    expect(broadcasted).toEqual([{ entity: 'test_entity', id: 'E-1', version: 1, type: 'e.created' }]);
  });

  it('无待处理事件返回 0；未到期事件不领取', async () => {
    const { pool, fake } = makePool();
    fake.addOutboxRow({ entity_id: 'E-FUTURE', available_at: new Date(Date.now() + 60_000) });
    const worker = new OutboxWorker({ ...baseOpts, pool }, 'w-2');
    expect(await worker.processBatch()).toBe(0);
    expect(fake.outbox[0]?.status).toBe('pending');
  });

  it('失败重试：attempts+1 回 pending 并设置退避 available_at；达到上限转 dead', async () => {
    const { pool, fake } = makePool();
    fake.addOutboxRow({ entity_id: 'E-2', max_attempts: 2 });
    const worker = new OutboxWorker(
      { ...baseOpts, maxAttempts: 2, pool, handler: async () => { throw new Error('downstream down'); } },
      'w-3',
    );
    await worker.processBatch();
    expect(fake.outbox[0]).toMatchObject({ status: 'pending', attempts: 1, last_error: 'downstream down', locked_by: null });
    expect(fake.outbox[0]!.available_at.getTime()).toBeGreaterThan(Date.now());
    // 退避未到期不会被领取
    expect(await worker.processBatch()).toBe(0);
    // 手动提前 available_at 模拟退避到期 → 第二次失败达到 maxAttempts → dead
    fake.outbox[0]!.available_at = new Date(Date.now() - 1000);
    await worker.processBatch();
    expect(fake.outbox[0]).toMatchObject({ status: 'dead', attempts: 2, last_error: 'downstream down' });
  });

  it('默认 handler 为 noop，记录日志并标记 delivered', async () => {
    const { pool, fake } = makePool();
    fake.addOutboxRow({ entity_id: 'E-3' });
    const logs: string[] = [];
    const logger = { info: (_o: unknown, msg?: string) => logs.push(msg ?? '') } as never;
    const worker = new OutboxWorker({ ...baseOpts, pool, logger }, 'w-4');
    await worker.processBatch();
    expect(fake.outbox[0]?.status).toBe('delivered');
    expect(logs).toContain('outbox delivered (noop handler)');
  });

  it('advisory lock 选主：仅一个实例获得锁；stop 释放锁并可被另一实例获取', async () => {
    const { pool, fake } = makePool();
    const a = new OutboxWorker({ ...baseOpts, pool }, 'leader-a');
    const b = new OutboxWorker({ ...baseOpts, pool }, 'leader-b');
    a.start();
    b.start();
    await new Promise((r) => setTimeout(r, 50));
    expect([a.isLeader, b.isLeader].filter(Boolean)).toHaveLength(1);
    expect(fake.advisoryLocks.has(777001)).toBe(true);
    await a.stop();
    await b.stop();
    expect(a.isLeader).toBe(false);
    expect(b.isLeader).toBe(false);
    expect(fake.advisoryLocks.size).toBe(0);
  });

  it('start 重复调用幂等；stop 后不再处理新事件且可再次 start', async () => {
    const { pool, fake } = makePool();
    const seen: number[] = [];
    const worker = new OutboxWorker({ ...baseOpts, pool, pollMs: 20, handler: async (row) => { seen.push(row.id); } }, 'w-5');
    worker.start();
    worker.start();
    fake.addOutboxRow({ entity_id: 'E-5' });
    await new Promise((r) => setTimeout(r, 80));
    await worker.stop();
    expect(worker.isRunning).toBe(false);
    expect(seen).toContain(1);
    const before = seen.length;
    fake.addOutboxRow({ entity_id: 'E-6' });
    await new Promise((r) => setTimeout(r, 60));
    expect(seen.length).toBe(before);
    // 再次 start 可恢复
    worker.start();
    await new Promise((r) => setTimeout(r, 80));
    await worker.stop();
    expect(seen.length).toBeGreaterThan(before);
  });

  it('tick 中异常被捕获并记录 error 日志，不使进程崩溃', async () => {
    const { pool, fake } = makePool();
    const errors: string[] = [];
    const logger = {
      info: () => undefined,
      error: (_o: unknown, msg?: string) => errors.push(msg ?? ''),
      warn: () => undefined,
    } as never;
    let first = true;
    fake.connect = async () => {
      if (first) {
        first = false;
        throw new Error('pool exhausted');
      }
      return new (await import('../helpers/fake-pg.js')).FakeClient(fake);
    };
    const worker = new OutboxWorker({ ...baseOpts, pool, logger, pollMs: 20 }, 'w-6');
    worker.start();
    await new Promise((r) => setTimeout(r, 60));
    await worker.stop();
    expect(errors).toContain('outbox tick failed');
  });
});
