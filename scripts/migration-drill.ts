// 迁移/角色演练（s1-gates §2）：owner 跑 up → down → up；app 连库冒烟 + 越权 DDL 断言 + 超时断言。
// 仅针对本地/CI 临时 PG（DATABASE_URL_OWNER / DATABASE_URL_APP / DATABASE_URL_ADMIN）；不接触生产。
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { setupRolesAndDatabase, grantAppDml } from './db-setup-roles.js';

const { Client } = pg;
const MIGRATION_DIR = 'server/db/migrations';
const MIGRATIONS_TABLE = 'pgmigrations';

function runMigrate(direction: 'up' | 'down', ownerUrl: string): string {
  const res = spawnSync(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['node-pg-migrate', direction, '-m', MIGRATION_DIR, '-j', 'ts', '-t', MIGRATIONS_TABLE],
    { env: { ...process.env, DATABASE_URL: ownerUrl }, encoding: 'utf8', shell: true },
  );
  const out = `${res.stdout ?? ''}${res.stderr ?? ''}`;
  if (res.status !== 0) throw new Error(`migrate ${direction} failed (${res.status}):\n${out}`);
  return out;
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
}

export interface DrillResult {
  owner: string;
  steps: string[];
}

export async function runDrill(ownerUrl: string, appUrl: string, adminUrl?: string, dbName?: string): Promise<DrillResult> {
  const steps: string[] = [];
  // 0) 角色/库初始化（如提供 admin 连接）
  if (adminUrl && dbName) {
    const o = new URL(ownerUrl);
    const a = new URL(appUrl);
    await setupRolesAndDatabase({
      adminUrl,
      dbName,
      ownerPassword: decodeURIComponent(o.password),
      appPassword: decodeURIComponent(a.password),
    });
    steps.push('roles: owner/app created, app NOSUPERUSER NOCREATEDB NOCREATEROLE, timeouts set');
  }

  // 1) owner up → down → up
  runMigrate('up', ownerUrl);
  steps.push('owner up: OK');
  const owner = new Client({ connectionString: ownerUrl });
  await owner.connect();
  try {
    const tablesAfterUp = await owner.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY table_name`,
    );
    const names = tablesAfterUp.rows.map((r) => r.table_name);
    for (const t of ['pgmigrations', 'schema_versions', 'idempotency_keys', 'outbox_events', 'audit_logs']) {
      assert(names.includes(t), `up 后缺少表 ${t}（实际：${names.join(',')}）`);
    }
    const ledger1 = await owner.query<{ name: string }>(`SELECT name FROM "${MIGRATIONS_TABLE}" ORDER BY id`);
    assert(ledger1.rowCount === 1 && ledger1.rows[0]?.name === '0001_init_core', `pgmigrations 应有 1 条 0001_init_core，实际 ${JSON.stringify(ledger1.rows)}`);
    steps.push('owner up: tables + pgmigrations ledger OK');
  } finally {
    await owner.end();
  }

  runMigrate('down', ownerUrl);
  const owner2 = new Client({ connectionString: ownerUrl });
  await owner2.connect();
  try {
    const tablesAfterDown = await owner2.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY table_name`,
    );
    const names = tablesAfterDown.rows.map((r) => r.table_name);
    for (const t of ['schema_versions', 'idempotency_keys', 'outbox_events', 'audit_logs']) {
      assert(!names.includes(t), `down 后表 ${t} 应已删除`);
    }
    const ledger2 = await owner2.query(`SELECT count(*)::int AS c FROM "${MIGRATIONS_TABLE}"`);
    assert(ledger2.rows[0]?.c === 0, 'down 后 pgmigrations 应为空');
    steps.push('owner down: all S1 tables dropped + ledger empty OK');
  } finally {
    await owner2.end();
  }

  runMigrate('up', ownerUrl);
  const owner3 = new Client({ connectionString: ownerUrl });
  await owner3.connect();
  try {
    const ledger3 = await owner3.query<{ name: string }>(`SELECT name FROM "${MIGRATIONS_TABLE}" ORDER BY id`);
    assert(ledger3.rowCount === 1 && ledger3.rows[0]?.name === '0001_init_core', '再次 up 后 pgmigrations 应重新记录 0001_init_core');
    steps.push('owner up (again): OK');
  } finally {
    await owner3.end();
  }

  // 2) 迁移后授权 app 仅 DML
  await grantAppDml(ownerUrl);
  steps.push('grant app DML (SELECT/INSERT/UPDATE/DELETE + sequences USAGE) OK');

  // 3) app 角色连库冒烟 + 越权 DDL 断言 + 超时断言
  const app = new Client({ connectionString: appUrl });
  await app.connect();
  try {
    const roleRow = await app.query<{ current_user: string; rolsuper: boolean; rolcreatedb: boolean; rolcreaterole: boolean }>(
      `SELECT current_user, r.rolsuper, r.rolcreatedb, r.rolcreaterole FROM pg_roles r WHERE r.rolname = current_user`,
    );
    const rr = roleRow.rows[0];
    assert(rr?.current_user === 'medtech_v2_app', `app 连接用户应为 medtech_v2_app，实际 ${rr?.current_user}`);
    assert(!rr.rolsuper && !rr.rolcreatedb && !rr.rolcreaterole, 'app 角色不得为 SUPERUSER/CREATEDB/CREATEROLE');
    steps.push('app connect: current_user=medtech_v2_app, NOSUPERUSER/NOCREATEDB/NOCREATEROLE OK');

    // 超时参数
    const st = await app.query<{ statement_timeout: string }>(`SELECT current_setting('statement_timeout') AS statement_timeout`);
    const it = await app.query<{ v: string }>(`SELECT current_setting('idle_in_transaction_session_timeout') AS v`);
    const lt = await app.query<{ v: string }>(`SELECT current_setting('lock_timeout') AS v`);
    assert(st.rows[0]?.statement_timeout === '10s', `statement_timeout 应为 10s，实际 ${st.rows[0]?.statement_timeout}`);
    assert(it.rows[0]?.v === '30s', `idle_in_transaction_session_timeout 应为 30s，实际 ${it.rows[0]?.v}`);
    assert(lt.rows[0]?.v === '3s', `lock_timeout 应为 3s，实际 ${lt.rows[0]?.v}`);
    steps.push('app timeouts: statement_timeout=10s, idle_in_transaction_session_timeout=30s, lock_timeout=3s OK');

    // 读冒烟
    await app.query('SELECT 1');
    // 写冒烟（DML）
    await app.query(`INSERT INTO idempotency_keys (key, command, request_hash, expires_at) VALUES ('drill-key-0001', 'drill.noop', 'hash', now() + interval '1 hour')`);
    await app.query(`UPDATE idempotency_keys SET status = 'completed', result_status = 200 WHERE key = 'drill-key-0001'`);
    await app.query(`DELETE FROM idempotency_keys WHERE key = 'drill-key-0001'`);
    steps.push('app DML smoke: SELECT/INSERT/UPDATE/DELETE OK');

    // 越权 DDL 断言（SQLSTATE 42501）
    const ddl = [
      ['CREATE TABLE app_should_fail (id int)', 'CREATE TABLE'],
      ['ALTER TABLE audit_logs ADD COLUMN app_should_fail int', 'ALTER TABLE'],
      ['DROP TABLE audit_logs', 'DROP TABLE'],
      ['CREATE INDEX app_should_fail_idx ON audit_logs (action)', 'CREATE INDEX'],
    ] as const;
    for (const [sql, label] of ddl) {
      let code = '';
      try {
        await app.query(sql);
      } catch (e) {
        code = (e as { code?: string }).code ?? '';
      }
      assert(code === '42501', `${label} 应被拒且 SQLSTATE=42501，实际 code=${code || '(succeeded!)'}`);
      steps.push(`app DDL denied: ${label} -> SQLSTATE 42501 OK`);
    }
  } finally {
    await app.end();
  }
  return { owner: 'medtech_v2_owner', steps };
}

if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('scripts/migration-drill.ts')) {
  const ownerUrl = process.env.DATABASE_URL_OWNER;
  const appUrl = process.env.DATABASE_URL_APP ?? process.env.DATABASE_URL;
  const adminUrl = process.env.DATABASE_URL_ADMIN;
  const dbName = process.env.APP_DB_NAME;
  if (!ownerUrl || !appUrl) {
    console.error('需要 DATABASE_URL_OWNER 与 DATABASE_URL_APP（本地/CI 临时 PG）');
    process.exit(1);
  }
  const result = await runDrill(ownerUrl, appUrl, adminUrl, dbName);
  for (const s of result.steps) console.log(`[drill] ${s}`);
  console.log('[drill] ALL PASSED');
}
