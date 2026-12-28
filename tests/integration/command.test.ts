import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import pg from 'pg';
import { runCommand, type CommandContext } from '../../server/kernel/command.js';
import { sha256Hex } from '../../server/shared/hash.js';
import { ERROR_CODES } from '../../server/shared/errors.js';

const { Pool } = pg;
const appUrl = process.env.DATABASE_URL as string;
const ownerUrl = process.env.DATABASE_URL_OWNER as string;
let pool: pg.Pool;
let ownerPool: pg.Pool;

const TEST_TABLE = 's1_kernel_test_items';

beforeAll(async () => {
  pool = new Pool({ connectionString: appUrl, max: 5 });
  ownerPool = new Pool({ connectionString: ownerUrl, max: 2 });
  // 测试夹具：owner 建带 version 列的临时业务表（证明 app 无法 DDL；仅测试用）
  await ownerPool.query(`DROP TABLE IF EXISTS ${TEST_TABLE}`);
  await ownerPool.query(
    `CREATE TABLE ${TEST_TABLE} (id TEXT PRIMARY KEY, name TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  );
  await ownerPool.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${TEST_TABLE} TO medtech_v2_app`);
  await pool.query(`DELETE FROM outbox_events WHERE entity = 'test_item'`);
  await pool.query(`DELETE FROM audit_logs WHERE entity = 'test_item'`);
  await pool.query(`DELETE FROM idempotency_keys WHERE command = 'test.item.create' OR command = 'test.item.rename'`);
});

afterAll(async () => {
  await pool.query(`DELETE FROM outbox_events WHERE entity = 'test_item'`);
  await pool.query(`DELETE FROM audit_logs WHERE entity = 'test_item'`);
  await pool.query(`DELETE FROM idempotency_keys WHERE command IN ('test.item.create', 'test.item.rename')`);
  await ownerPool.query(`DROP TABLE IF EXISTS ${TEST_TABLE}`);
  await pool.end();
  await ownerPool.end();
});

const ctx = (key?: string): CommandContext => ({ actor: { id: 'u-1', role: 'tester' }, requestId: 'req-1', idempotencyKey: key });

describe('kernel/command (integration, app role)', () => {
  it('事务内写入业务行 + audit_logs + outbox_events，并广播清洗后的事件', async () => {
    const broadcasted: unknown[] = [];
    const res = await runCommand(
      { pool, broadcast: (e) => broadcasted.push(e) },
      ctx(),
      {
        name: 'test.item.create',
        async execute(tx, c) {
          await tx.client.query(`INSERT INTO ${TEST_TABLE} (id, name) VALUES ('T-1', 'alpha')`);
          await tx.audit({ action: 'create', entity: 'test_item', entityId: 'T-1', entityVersion: 1, summary: '创建测试项' });
          await tx.outbox({ eventType: 'test_item.created', entity: 'test_item', entityId: 'T-1', entityVersion: 1, payload: { secret: 'not-broadcast' } });
          return { id: 'T-1', by: c.actor.id };
        },
      },
    );
    expect(res.replayed).toBe(false);
    expect(res.result).toEqual({ id: 'T-1', by: 'u-1' });
    expect(res.outboxIds).toHaveLength(1);
    expect(broadcasted).toEqual([{ entity: 'test_item', id: 'T-1', version: 1, type: 'test_item.created' }]);
    const audit = await pool.query(`SELECT action, actor_id, entity_version, summary FROM audit_logs WHERE entity = 'test_item' AND entity_id = 'T-1'`);
    expect(audit.rowCount).toBe(1);
    expect(audit.rows[0]).toMatchObject({ action: 'create', actor_id: 'u-1', entity_version: 1 });
    const outbox = await pool.query(`SELECT status, event_type, event_data FROM outbox_events WHERE entity = 'test_item' AND entity_id = 'T-1'`);
    expect(outbox.rows[0]).toMatchObject({ status: 'pending', event_type: 'test_item.created', event_data: { secret: 'not-broadcast' } });
  });

  it('幂等：同 key 重复提交返回首次结果，不重复写审计/outbox', async () => {
    let calls = 0;
    const spec = {
      name: 'test.item.create' as const,
      async execute(tx: Parameters<NonNullable<Parameters<typeof runCommand>[2]['execute']>>[0]) {
        calls += 1;
        const id = `T-IDEM-${calls}`;
        await tx.client.query(`INSERT INTO ${TEST_TABLE} (id, name) VALUES ($1, 'idem')`, [id]);
        await tx.audit({ action: 'create', entity: 'test_item', entityId: id, entityVersion: 1 });
        await tx.outbox({ eventType: 'test_item.created', entity: 'test_item', entityId: id, entityVersion: 1 });
        return { id };
      },
    };
    const first = await runCommand({ pool }, ctx('idem-key-0001'), spec);
    const second = await runCommand({ pool }, ctx('idem-key-0001'), spec);
    expect(first.replayed).toBe(false);
    expect(second.replayed).toBe(true);
    expect(second.result).toEqual(first.result);
    expect(calls).toBe(1);
    const rows = await pool.query(`SELECT count(*)::int AS c FROM audit_logs WHERE entity = 'test_item' AND entity_id = $1`, [first.result.id]);
    expect(rows.rows[0].c).toBe(1);
    const keyRow = await pool.query(`SELECT status, result_status, result_body FROM idempotency_keys WHERE key = $1`, [sha256Hex('test.item.create:idem-key-0001')]);
    expect(keyRow.rows[0]).toMatchObject({ status: 'completed', result_status: 200, result_body: first.result });
  });

  it('幂等：同 key 不同请求内容抛 409 IDEMPOTENCY_MISMATCH', async () => {
    const spec = (name: string) => ({
      name: 'test.item.create' as const,
      async execute() {
        return { name };
      },
    });
    await runCommand({ pool }, ctx('idem-key-0002'), spec('a'));
    // 同 key 但 payload 不同（actor 不同导致 requestHash 不同）
    await expect(
      runCommand({ pool }, { actor: { id: 'u-2', role: 'tester' }, idempotencyKey: 'idem-key-0002' }, spec('b')),
    ).rejects.toMatchObject({ code: ERROR_CODES.IDEMPOTENCY_MISMATCH, status: 409 });
  });

  it('命令失败整体回滚：业务行/审计/outbox/幂等键均不落库', async () => {
    await expect(
      runCommand({ pool }, ctx('idem-key-0003'), {
        name: 'test.item.create',
        async execute(tx) {
          await tx.client.query(`INSERT INTO ${TEST_TABLE} (id, name) VALUES ('T-ROLLBACK', 'x')`);
          await tx.audit({ action: 'create', entity: 'test_item', entityId: 'T-ROLLBACK', entityVersion: 1 });
          throw new Error('boom');
        },
      }),
    ).rejects.toThrow('boom');
    const item = await pool.query(`SELECT 1 FROM ${TEST_TABLE} WHERE id = 'T-ROLLBACK'`);
    expect(item.rowCount).toBe(0);
    const audit = await pool.query(`SELECT 1 FROM audit_logs WHERE entity = 'test_item' AND entity_id = 'T-ROLLBACK'`);
    expect(audit.rowCount).toBe(0);
    const key = await pool.query(`SELECT 1 FROM idempotency_keys WHERE key = $1`, [sha256Hex('test.item.create:idem-key-0003')]);
    expect(key.rowCount).toBe(0);
  });

  it('SELECT ... FOR UPDATE 行锁辅助与 version 乐观锁（冲突 409 VERSION_CONFLICT）', async () => {
    await pool.query(`INSERT INTO ${TEST_TABLE} (id, name, version) VALUES ('T-LOCK', 'v1', 1)`);
    const ok = await runCommand({ pool }, ctx(), {
      name: 'test.item.rename',
      async execute(tx) {
        const locked = await tx.lockById<{ id: string; version: number }>(TEST_TABLE, 'T-LOCK');
        expect(locked?.id).toBe('T-LOCK');
        expect(await tx.requireVersion(TEST_TABLE, 'T-LOCK')).toBe(1);
        const newVersion = await tx.updateWithVersion(TEST_TABLE, 'T-LOCK', 1, 'name = $3', ['v2']);
        await tx.audit({ action: 'rename', entity: 'test_item', entityId: 'T-LOCK', entityVersion: newVersion });
        await tx.outbox({ eventType: 'test_item.renamed', entity: 'test_item', entityId: 'T-LOCK', entityVersion: newVersion });
        return { version: newVersion };
      },
    });
    expect(ok.result.version).toBe(2);

    // 并发/过期版本：expectedVersion=1 再次更新必须 409 VERSION_CONFLICT，且事务回滚
    await expect(
      runCommand({ pool }, ctx(), {
        name: 'test.item.rename',
        async execute(tx) {
          await tx.updateWithVersion(TEST_TABLE, 'T-LOCK', 1, 'name = $3', ['stale']);
          return null;
        },
      }),
    ).rejects.toMatchObject({ code: ERROR_CODES.VERSION_CONFLICT, status: 409 });
    const row = await pool.query(`SELECT name, version FROM ${TEST_TABLE} WHERE id = 'T-LOCK'`);
    expect(row.rows[0]).toEqual({ name: 'v2', version: 2 });
  });

  it('requireVersion 对不存在的行抛 404 NOT_FOUND', async () => {
    await expect(
      runCommand({ pool }, ctx(), {
        name: 'test.item.rename',
        async execute(tx) {
          await tx.requireVersion(TEST_TABLE, 'T-NOPE');
          return null;
        },
      }),
    ).rejects.toMatchObject({ code: ERROR_CODES.NOT_FOUND, status: 404 });
  });
});
