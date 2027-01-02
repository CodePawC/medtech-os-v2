// 0019 fixed-asset reconciliation cancel 迁移演练断言（从 migration-drill.ts 拆出以保持单文件 ≤400 行门禁）。
import type pg from 'pg';
import { LEDGER_0016, LEDGER_0019, VERSIONS_0016, VERSIONS_0019 } from './migration-drill-tables.js';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
}

async function ledgerNames(c: pg.Client): Promise<string[]> {
  const r = await c.query<{ name: string }>(`SELECT name FROM "pgmigrations" ORDER BY id`);
  return r.rows.map((x) => x.name);
}

async function versionList(c: pg.Client): Promise<string> {
  const r = await c.query<{ version: string }>(`SELECT version FROM schema_versions ORDER BY version`);
  return r.rows.map((x) => x.version).join(',');
}

async function recStatusCheck(c: pg.Client): Promise<string> {
  const r = await c.query<{ def: string }>(
    `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'finance_fixed_asset_reconciliations_status_valid'`,
  );
  return r.rows[0]?.def ?? '';
}

/** 0019 up 后断言：账本 17 条、schema_versions 含 0019、对账 status CHECK 允许 cancelled（skipLedger：由最新迁移断言账本/版本）。 */
export async function assertUp0019(owner: pg.Client, opts?: { skipLedger?: boolean }): Promise<void> {
  if (!opts?.skipLedger) {
    const ledger = await ledgerNames(owner);
    assert(
      ledger.length === LEDGER_0019.length && LEDGER_0019.every((n, i) => ledger[i] === n),
      `0019 up 后 pgmigrations 应为 ${LEDGER_0019.join(', ')}，实际 ${JSON.stringify(ledger)}`,
    );
    const versions = await versionList(owner);
    assert(versions === VERSIONS_0019, `0019 up 后 schema_versions 应为 ${VERSIONS_0019}，实际 ${versions}`);
  }
  const def = await recStatusCheck(owner);
  assert(def.includes("'cancelled'"), `0019 up 后对账 status CHECK 应允许 cancelled，实际 ${def}`);
}

/** 0019 down 后断言：账本回 0016、schema_versions 移除 0019、CHECK 恢复 0016 原定义（skipLedger：由调用方断言账本/版本）。 */
export async function assertDown0019(owner: pg.Client, opts?: { skipLedger?: boolean }): Promise<void> {
  if (!opts?.skipLedger) {
    const ledger = await ledgerNames(owner);
    assert(
      ledger.length === LEDGER_0016.length && LEDGER_0016.every((n, i) => ledger[i] === n),
      `0019 down 后 pgmigrations 应为 ${LEDGER_0016.join(', ')}，实际 ${JSON.stringify(ledger)}`,
    );
    const versions = await versionList(owner);
    assert(versions === VERSIONS_0016, `0019 down 后 schema_versions 应为 ${VERSIONS_0016}，实际 ${versions}`);
  }
  const def = await recStatusCheck(owner);
  assert(!def.includes("'cancelled'") && def.includes("'closed'"), `0019 down 后对账 status CHECK 应恢复 0016 原定义，实际 ${def}`);
}
