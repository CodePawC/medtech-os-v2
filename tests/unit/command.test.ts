import { describe, it, expect } from 'vitest';
import { runCommand, type CommandContext } from '../../server/kernel/command.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import { FakePool } from '../helpers/fake-pg.js';
import type pg from 'pg';

function makePool(): { pool: pg.Pool; fake: FakePool } {
  const fake = new FakePool();
  fake.addTable('items', [{ id: 'I-1', name: 'v1', version: 1 }]);
  return { pool: fake as unknown as pg.Pool, fake };
}

const ctx = (extra: Partial<CommandContext> = {}): CommandContext => ({
  actor: { id: 'u-1', role: 'tester' },
  requestId: 'req-1',
  ...extra,
});

describe('kernel/command (unit, fake pool)', () => {
  it('成功路径：事务内审计 + outbox + 广播四字段事件 + 记录日志', async () => {
    const { pool, fake } = makePool();
    const broadcasted: unknown[] = [];
    const logs: Array<{ obj: unknown; msg?: string }> = [];
    const logger = { info: (obj: unknown, msg?: string) => logs.push({ obj, msg }) } as never;
    const res = await runCommand(
      { pool, broadcast: (e) => broadcasted.push(e), logger },
      ctx(),
      {
        name: 'items.create',
        async execute(tx, c) {
          await tx.audit({ action: 'create', entity: 'item', entityId: 'I-1', entityVersion: 1, summary: '创建', detail: { a: 1 } });
          const id = await tx.outbox({ eventType: 'item.created', entity: 'item', entityId: 'I-1', entityVersion: 1, payload: { secret: 1 } });
          const noBroadcast = await tx.outbox({ eventType: 'item.noop', entity: 'item', entityId: 'I-1', entityVersion: 1, broadcast: false });
          expect(noBroadcast).toBeGreaterThan(id);
          expect(c.actor.id).toBe('u-1');
          return { ok: true };
        },
      },
    );
    expect(res).toMatchObject({ result: { ok: true }, replayed: false, version: 1 });
    expect(res.outboxIds).toHaveLength(2);
    expect(broadcasted).toEqual([{ entity: 'item', id: 'I-1', version: 1, type: 'item.created' }]);
    expect(fake.audits).toHaveLength(1);
    expect(fake.audits[0]).toMatchObject({ action: 'create', entity: 'item', entity_id: 'I-1', detail: '{"a":1}', ip_address: null });
    expect(logs.some((l) => l.msg === 'command executed')).toBe(true);
  });

  it('幂等：首次执行落 completed；重复同 key 直接返回首次结果且不重跑 execute', async () => {
    const { pool, fake } = makePool();
    let calls = 0;
    const spec = {
      name: 'items.create',
      idempotencyTtlMs: 60_000,
      serializeResult: (r: { id: string }) => ({ id: r.id }),
      async execute() {
        calls += 1;
        return { id: 'I-9' };
      },
    };
    const first = await runCommand({ pool }, ctx({ idempotencyKey: 'k-1' }), spec);
    const second = await runCommand({ pool }, ctx({ idempotencyKey: 'k-1' }), spec);
    expect(first.replayed).toBe(false);
    expect(second.replayed).toBe(true);
    expect(second.result).toEqual({ id: 'I-9' });
    expect(calls).toBe(1);
    expect([...fake.idempotency.values()][0]).toMatchObject({ status: 'completed', result_body: { id: 'I-9' } });
  });

  it('幂等：同 key 不同请求内容抛 409 IDEMPOTENCY_MISMATCH', async () => {
    const { pool } = makePool();
    const spec = { name: 'items.create', async execute() { return { ok: 1 }; } };
    await runCommand({ pool }, ctx({ idempotencyKey: 'k-2' }), spec);
    await expect(runCommand({ pool }, ctx({ idempotencyKey: 'k-2', actor: { id: 'u-2', role: 'tester' } }), spec)).rejects.toMatchObject({
      code: ERROR_CODES.IDEMPOTENCY_MISMATCH,
      status: 409,
    });
  });

  it('幂等：同 key 仍 in_progress 抛 409 CONFLICT', async () => {
    const { pool, fake } = makePool();
    const keyHash = (await import('../../server/shared/hash.js')).sha256Hex('items.create:k-3');
    fake.idempotency.set(keyHash, { request_hash: 'whatever', status: 'in_progress', result_body: null });
    const requestHash = (await import('../../server/shared/hash.js')).stableHash({
      command: 'items.create',
      actor: 'u-1',
      payload: ctx({ idempotencyKey: 'k-3' }),
    });
    fake.idempotency.set(keyHash, { request_hash: requestHash, status: 'in_progress', result_body: null });
    await expect(
      runCommand({ pool }, ctx({ idempotencyKey: 'k-3' }), { name: 'items.create', async execute() { return 1; } }),
    ).rejects.toMatchObject({ code: ERROR_CODES.CONFLICT, status: 409 });
  });

  it('并发同 key 唯一约束冲突：读取已完成结果并按重放返回', async () => {
    const { pool, fake } = makePool();
    const keyHash = (await import('../../server/shared/hash.js')).sha256Hex('items.create:k-4');
    fake.uniqueViolationOnIdempotencyInsert = true;
    fake.hideIdempotencyOnSelect = true;
    fake.idempotency.set(keyHash, { request_hash: 'x', status: 'completed', result_body: { winner: true } });
    const res = await runCommand({ pool }, ctx({ idempotencyKey: 'k-4' }), { name: 'items.create', async execute() { return { loser: true }; } });
    expect(res).toMatchObject({ replayed: true, result: { winner: true }, outboxIds: [] });
  });

  it('唯一约束冲突但首次结果未完成：继续抛出原错误', async () => {
    const { pool, fake } = makePool();
    fake.uniqueViolationOnIdempotencyInsert = true;
    await expect(
      runCommand({ pool }, ctx({ idempotencyKey: 'k-5' }), { name: 'items.create', async execute() { return 1; } }),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('execute 抛错：回滚并向上抛出，不广播', async () => {
    const { pool, fake } = makePool();
    const broadcasted: unknown[] = [];
    await expect(
      runCommand({ pool, broadcast: (e) => broadcasted.push(e) }, ctx(), {
        name: 'items.fail',
        async execute(tx) {
          await tx.outbox({ eventType: 'x', entity: 'item', entityId: 'I-1', entityVersion: 1 });
          throw new Error('boom');
        },
      }),
    ).rejects.toThrow('boom');
    expect(broadcasted).toEqual([]);
    expect(fake.sqlLog).toContain('ROLLBACK');
  });

  it('lockById / requireVersion / updateWithVersion / 乐观锁冲突 409', async () => {
    const { pool } = makePool();
    const res = await runCommand({ pool }, ctx(), {
      name: 'items.rename',
      async execute(tx) {
        const locked = await tx.lockById<{ id: string; version: number }>('items', 'I-1');
        expect(locked?.version).toBe(1);
        expect(await tx.requireVersion('items', 'I-1')).toBe(1);
        expect(await tx.lockById('items', 'NOPE')).toBeUndefined();
        const v = await tx.updateWithVersion('items', 'I-1', 1, 'name = $3', ['v2']);
        await tx.outbox({ eventType: 'item.renamed', entity: 'item', entityId: 'I-1', entityVersion: v });
        return { v };
      },
    });
    expect(res.result).toEqual({ v: 2 });
    await expect(
      runCommand({ pool }, ctx(), {
        name: 'items.rename',
        async execute(tx) {
          await tx.updateWithVersion('items', 'I-1', 1, 'name = $3', ['stale']);
          return null;
        },
      }),
    ).rejects.toMatchObject({ code: ERROR_CODES.VERSION_CONFLICT, status: 409 });
    await expect(
      runCommand({ pool }, ctx(), {
        name: 'items.rename',
        async execute(tx) {
          await tx.requireVersion('items', 'MISSING');
          return null;
        },
      }),
    ).rejects.toMatchObject({ code: ERROR_CODES.NOT_FOUND, status: 404 });
  });

  it('非法标识符被拒绝（防 SQL 注入）', async () => {
    const { pool } = makePool();
    await expect(
      runCommand({ pool }, ctx(), {
        name: 'items.bad',
        async execute(tx) {
          await tx.lockById('items; DROP TABLE x', 'I-1');
          return null;
        },
      }),
    ).rejects.toThrow('非法标识符');
    await expect(
      runCommand({ pool }, ctx(), {
        name: 'items.bad',
        async execute(tx) {
          await tx.requireVersion('items', 'I-1');
          await tx.updateWithVersion('items', 'I-1', 1, 'name = $3', []);
          return null;
        },
      }),
    ).resolves.toMatchObject({ replayed: false });
  });
});
