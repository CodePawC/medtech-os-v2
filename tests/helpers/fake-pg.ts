// 极简内存假 PG 池（仅用于 kernel 单测；真实行为由 tests/integration 覆盖）。
// 实现 runCommand / OutboxWorker 使用的 SQL 子集；不追求通用 SQL 解析。

type Row = Record<string, unknown>;

export interface FakeOutboxRow {
  id: number;
  event_type: string;
  entity: string;
  entity_id: string;
  entity_version: number;
  event_data: unknown;
  attempts: number;
  max_attempts: number;
  status: 'pending' | 'processing' | 'delivered' | 'dead';
  available_at: Date;
  locked_by: string | null;
  locked_at: Date | null;
  processed_at: Date | null;
  last_error: string | null;
}

export interface FakeQueryResult {
  rows: Row[];
  rowCount: number;
}

export class FakePool {
  readonly idempotency = new Map<string, { request_hash: string; status: string; result_body: unknown }>();
  readonly audits: Row[] = [];
  readonly outbox: FakeOutboxRow[] = [];
  readonly tables = new Map<string, Map<string, Row>>();
  readonly advisoryLocks = new Set<number>();
  readonly sqlLog: string[] = [];
  nextOutboxId = 1;
  uniqueViolationOnIdempotencyInsert = false;
  hideIdempotencyOnSelect = false;
  afterUniqueViolationResult: unknown = undefined;

  addTable(name: string, rows: Row[] = []): void {
    const map = new Map<string, Row>();
    for (const r of rows) map.set(String(r.id), r);
    this.tables.set(name, map);
  }

  addOutboxRow(partial: Partial<FakeOutboxRow> & { entity_id: string }): FakeOutboxRow {
    const { entity_id, ...rest } = partial;
    const row: FakeOutboxRow = {
      id: this.nextOutboxId++,
      event_type: 'test.event',
      entity: 'test_entity',
      entity_version: 1,
      event_data: {},
      attempts: 0,
      max_attempts: 3,
      status: 'pending',
      available_at: new Date(Date.now() - 1000),
      locked_by: null,
      locked_at: null,
      processed_at: null,
      last_error: null,
      ...rest,
      entity_id,
    };
    this.outbox.push(row);
    return row;
  }

  async connect(): Promise<FakeClient> {
    return new FakeClient(this);
  }

  async query(sql: string, params: unknown[] = []): Promise<FakeQueryResult> {
    return exec(this, sql, params);
  }

  async end(): Promise<void> {
    // noop
  }
}

export class FakeClient {
  releaseCount = 0;
  constructor(private readonly pool: FakePool) {}
  async query(sql: string, params: unknown[] = []): Promise<FakeQueryResult> {
    return exec(this.pool, sql, params);
  }
  release(): void {
    this.releaseCount += 1;
  }
}

function exec(pool: FakePool, sqlRaw: string, params: unknown[]): FakeQueryResult {
  const sql = sqlRaw.replace(/\s+/g, ' ').trim();
  pool.sqlLog.push(sql);
  if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(sql)) return { rows: [], rowCount: 0 };

  // ---- command: idempotency ----
  if (sql.startsWith('SELECT request_hash, status, result_body FROM idempotency_keys')) {
    if (pool.hideIdempotencyOnSelect) return { rows: [], rowCount: 0 };
    const row = pool.idempotency.get(String(params[0]));
    return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
  }
  if (sql.startsWith('INSERT INTO idempotency_keys')) {
    if (pool.uniqueViolationOnIdempotencyInsert) {
      const err = Object.assign(new Error('duplicate key value violates unique constraint'), { code: '23505' });
      throw err;
    }
    const key = String(params[0]);
    if (pool.idempotency.has(key)) {
      throw Object.assign(new Error('duplicate key'), { code: '23505' });
    }
    pool.idempotency.set(key, { request_hash: String(params[2]), status: 'in_progress', result_body: null });
    return { rows: [], rowCount: 1 };
  }
  if (sql.startsWith('UPDATE idempotency_keys SET status = \'completed\'')) {
    const key = String(params[0]);
    const row = pool.idempotency.get(key);
    if (row) {
      row.status = 'completed';
      row.result_body = JSON.parse(String(params[1]));
    }
    return { rows: [], rowCount: row ? 1 : 0 };
  }
  if (sql.startsWith('SELECT status, result_body FROM idempotency_keys')) {
    const row = pool.idempotency.get(String(params[0]));
    return { rows: row ? [{ status: row.status, result_body: row.result_body }] : [], rowCount: row ? 1 : 0 };
  }

  // ---- command: audit / outbox insert ----
  if (sql.startsWith('INSERT INTO audit_logs')) {
    pool.audits.push({
      request_id: params[0],
      actor_id: params[1],
      actor_role: params[2],
      action: params[3],
      entity: params[4],
      entity_id: params[5],
      entity_version: params[6],
      summary: params[7],
      detail: params[8],
      ip_address: params[9],
    });
    return { rows: [], rowCount: 1 };
  }
  if (sql.startsWith('INSERT INTO outbox_events')) {
    const id = pool.nextOutboxId++;
    pool.outbox.push({
      id,
      event_type: String(params[0]),
      entity: String(params[1]),
      entity_id: String(params[2]),
      entity_version: Number(params[3]),
      event_data: JSON.parse(String(params[4])),
      attempts: 0,
      max_attempts: 5,
      status: 'pending',
      available_at: new Date(),
      locked_by: null,
      locked_at: null,
      processed_at: null,
      last_error: null,
    });
    return { rows: [{ id: String(id) }], rowCount: 1 };
  }

  // ---- command: table helpers ----
  const lockMatch = /^SELECT \* FROM ([a-z_][a-z0-9_]*) WHERE ([a-z_][a-z0-9_]*) = \$1 FOR UPDATE$/.exec(sql);
  if (lockMatch) {
    const t = pool.tables.get(lockMatch[1] as string);
    const row = t?.get(String(params[0]));
    return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
  }
  const verMatch = /^SELECT version FROM ([a-z_][a-z0-9_]*) WHERE id = \$1$/.exec(sql);
  if (verMatch) {
    const t = pool.tables.get(verMatch[1] as string);
    const row = t?.get(String(params[0]));
    return { rows: row ? [{ version: row.version }] : [], rowCount: row ? 1 : 0 };
  }
  const updMatch = /^UPDATE ([a-z_][a-z0-9_]*) SET (.*), version = version \+ 1, updated_at = now\(\) WHERE id = \$1 AND version = \$2 RETURNING version$/.exec(sql);
  if (updMatch) {
    const t = pool.tables.get(updMatch[1] as string);
    const row = t?.get(String(params[0]));
    if (!row || Number(row.version) !== Number(params[1])) return { rows: [], rowCount: 0 };
    row.version = Number(row.version) + 1;
    return { rows: [{ version: row.version }], rowCount: 1 };
  }

  // ---- outbox worker ----
  if (sql.startsWith('SELECT pg_try_advisory_lock($1) AS locked')) {
    const key = Number(params[0]);
    if (pool.advisoryLocks.has(key)) return { rows: [{ locked: false }], rowCount: 1 };
    pool.advisoryLocks.add(key);
    return { rows: [{ locked: true }], rowCount: 1 };
  }
  if (sql.startsWith('SELECT pg_advisory_unlock($1)')) {
    pool.advisoryLocks.delete(Number(params[0]));
    return { rows: [{ pg_advisory_unlock: true }], rowCount: 1 };
  }
  if (sql.startsWith('WITH picked AS')) {
    const limit = Number(params[0]);
    const workerId = String(params[1]);
    const now = Date.now();
    const picked = pool.outbox
      .filter((r) => r.status === 'pending' && r.available_at.getTime() <= now)
      .sort((a, b) => a.id - b.id)
      .slice(0, limit);
    for (const r of picked) {
      r.status = 'processing';
      r.locked_by = workerId;
      r.locked_at = new Date();
    }
    return {
      rows: picked.map((r) => ({
        id: String(r.id),
        event_type: r.event_type,
        entity: r.entity,
        entity_id: r.entity_id,
        entity_version: r.entity_version,
        event_data: r.event_data,
        attempts: r.attempts,
        max_attempts: r.max_attempts,
      })),
      rowCount: picked.length,
    };
  }
  if (sql.startsWith('UPDATE outbox_events SET status = \'delivered\'')) {
    const row = pool.outbox.find((r) => r.id === Number(params[0]));
    if (row) {
      row.status = 'delivered';
      row.processed_at = new Date();
      row.last_error = null;
    }
    return { rows: [], rowCount: row ? 1 : 0 };
  }
  if (sql.startsWith('UPDATE outbox_events SET status = $2, attempts = $3')) {
    const row = pool.outbox.find((r) => r.id === Number(params[0]));
    if (row) {
      row.status = params[1] as FakeOutboxRow['status'];
      row.attempts = Number(params[2]);
      row.last_error = String(params[3]);
      row.locked_by = null;
      row.locked_at = null;
      if (row.status === 'pending') {
        row.available_at = new Date(Date.now() + Number(params[4]) * 1000);
      }
    }
    return { rows: [], rowCount: row ? 1 : 0 };
  }

  throw new Error(`FakePool: 未实现的 SQL: ${sql.slice(0, 160)}`);
}
