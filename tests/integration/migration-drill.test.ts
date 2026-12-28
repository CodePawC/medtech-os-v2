import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { runDrill } from '../../scripts/migration-drill.js';

const ownerUrl = process.env.DATABASE_URL_OWNER as string;
const appUrl = process.env.DATABASE_URL as string;
const adminUrl = process.env.DATABASE_URL_ADMIN;
const dbName = process.env.APP_DB_NAME;

describe('migration drill (owner up→down→up + app smoke + DDL denied 42501 + timeouts)', () => {
  it('完整演练通过（s1-gates §2 第 1–3 步）', async () => {
    const result = await runDrill(ownerUrl, appUrl, adminUrl, dbName);
    const steps = result.steps.join('\n');
    expect(steps).toContain('owner up: tables + pgmigrations ledger OK');
    expect(steps).toContain('owner down: all S1 tables dropped + ledger empty OK');
    expect(steps).toContain('owner up (again): OK');
    expect(steps).toContain('app timeouts: statement_timeout=10s, idle_in_transaction_session_timeout=30s, lock_timeout=3s OK');
    for (const label of ['CREATE TABLE', 'ALTER TABLE', 'DROP TABLE', 'CREATE INDEX']) {
      expect(steps).toContain(`app DDL denied: ${label} -> SQLSTATE 42501 OK`);
    }
  }, 120000);

  it('约束断言：每表有 PK、无 payload 列、均有 created_at/updated_at（s1-gates §2 / 蓝图 §2.3）', async () => {
    const { Client } = await import('pg');
    const c = new Client({ connectionString: appUrl });
    await c.connect();
    try {
      const tables = await c.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name`,
      );
      const names = tables.rows.map((r) => r.table_name);
      for (const t of ['pgmigrations', 'schema_versions', 'idempotency_keys', 'outbox_events', 'audit_logs']) {
        expect(names).toContain(t);
      }
      for (const t of names) {
        const pk = await c.query(
          `SELECT 1 FROM information_schema.table_constraints WHERE table_schema='public' AND table_name=$1 AND constraint_type='PRIMARY KEY'`,
          [t],
        );
        expect(pk.rowCount, `${t} 缺少 PRIMARY KEY`).toBeGreaterThan(0);
        const cols = await c.query<{ column_name: string; data_type: string }>(
          `SELECT column_name, data_type FROM information_schema.columns WHERE table_schema='public' AND table_name=$1`,
          [t],
        );
        const colNames = cols.rows.map((r) => r.column_name);
        expect(colNames, `${t} 不得有 payload 列`).not.toContain('payload');
        // pgmigrations 是 node-pg-migrate 自带的账本表（id/name/run_on），不属于业务表，豁免 created_at/updated_at
        if (t === 'pgmigrations') continue;
        expect(colNames, `${t} 缺少 created_at`).toContain('created_at');
        expect(colNames, `${t} 缺少 updated_at`).toContain('updated_at');
        // 时间列必须 TIMESTAMPTZ
        for (const col of ['created_at', 'updated_at']) {
          const row = cols.rows.find((r) => r.column_name === col);
          expect(row?.data_type, `${t}.${col} 应为 timestamp with time zone`).toBe('timestamp with time zone');
        }
      }
      // CHECK 约束存在（S1 表约束下沉）
      const checks = await c.query<{ c: string }>(
        `SELECT count(*)::text AS c FROM information_schema.table_constraints WHERE table_schema='public' AND constraint_type='CHECK' AND table_name IN ('idempotency_keys','outbox_events','audit_logs','schema_versions')`,
      );
      expect(Number(checks.rows[0]?.c)).toBeGreaterThanOrEqual(10);
    } finally {
      await c.end();
    }
  });

  it('registry.ts 单一登记表：public schema 的表与 JSONB 列全部已登记（蓝图 §2.3 第 8 条，无双白名单）', async () => {
    const { TABLES, JSONB_WHITELIST } = await import('../../server/db/registry.js');
    const { Client } = await import('pg');
    const c = new Client({ connectionString: appUrl });
    await c.connect();
    try {
      const tables = await c.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name`,
      );
      const registered = new Set(TABLES.map((t) => t.name));
      for (const t of tables.rows) {
        expect(registered.has(t.table_name), `表 ${t.table_name} 未在 server/db/registry.ts 登记`).toBe(true);
      }
      const jsonb = await c.query<{ table_name: string; column_name: string }>(
        `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema='public' AND data_type='jsonb' ORDER BY table_name, column_name`,
      );
      const whitelist = new Set(JSONB_WHITELIST.map((j) => `${j.table}.${j.column}`));
      for (const j of jsonb.rows) {
        expect(whitelist.has(`${j.table_name}.${j.column_name}`), `JSONB 列 ${j.table_name}.${j.column_name} 未在 registry.ts 白名单登记`).toBe(true);
      }
      expect(whitelist.has('outbox_events.event_data')).toBe(true);
    } finally {
      await c.end();
    }
  });

  it('迁移与运行分离：app.ts / server.ts / main.ts 不 import 迁移模块或 node-pg-migrate', () => {
    for (const f of ['server/app.ts', 'server/server.ts', 'server/main.ts']) {
      const src = readFileSync(f, 'utf8');
      expect(src, `${f} 不得引用 db/migrations`).not.toMatch(/db\/migrations|node-pg-migrate/);
    }
    const poolSrc = readFileSync('server/db/pool.ts', 'utf8');
    expect(poolSrc).not.toMatch(/node-pg-migrate|migrations/);
    // 应用连接池只用 DATABASE_URL（app 角色），不读 DATABASE_URL_OWNER
    expect(poolSrc).not.toContain('DATABASE_URL_OWNER');
  });
});
