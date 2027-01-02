// 0020 fixed-asset allocations & import mode 迁移演练断言（从 migration-drill.ts 拆出以保持单文件 ≤400 行门禁）。
import pg from 'pg';
import { LEDGER_0019, LEDGER_0020, VERSIONS_0019, VERSIONS_0020 } from './migration-drill-tables.js';
import { assertDown0019 } from './migration-drill-0019.js';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
}

interface ColumnInfo {
  data_type: string;
  numeric_precision: number | null;
  numeric_scale: number | null;
  is_nullable: string;
  column_default: string | null;
}

async function columnInfo(c: pg.Client, table: string, column: string): Promise<ColumnInfo | undefined> {
  const r = await c.query<ColumnInfo>(
    `SELECT data_type, numeric_precision, numeric_scale, is_nullable, column_default
       FROM information_schema.columns
      WHERE table_schema='public' AND table_name=$1 AND column_name=$2`,
    [table, column],
  );
  return r.rows[0];
}

async function constraintDef(c: pg.Client, name: string): Promise<string> {
  const r = await c.query<{ def: string }>(
    `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = $1`,
    [name],
  );
  return r.rows[0]?.def ?? '';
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
  return constraintDef(c, 'finance_fixed_asset_reconciliations_status_valid');
}

/** 0020 up 后断言：账本 18 条 / schema_versions 含 0020 / 新增 3 列与 3 条 CHECK / 默认值 / 0019 对账 CHECK 保留。 */
export async function assertUp0020(owner: pg.Client, opts?: { skipLedger?: boolean }): Promise<void> {
  if (!opts?.skipLedger) {
    const ledger = await ledgerNames(owner);
    assert(
      ledger.length === LEDGER_0020.length && LEDGER_0020.every((n, i) => ledger[i] === n),
      `0020 up 后 pgmigrations 应为 ${LEDGER_0020.join(', ')}，实际 ${JSON.stringify(ledger)}`,
    );
    const versions = await versionList(owner);
    assert(versions === VERSIONS_0020, `0020 up 后 schema_versions 应为 ${VERSIONS_0020}，实际 ${versions}`);
  }

  const allocated = await columnInfo(owner, 'finance_fixed_asset_changes', 'allocated_amount');
  assert(
    allocated?.data_type === 'numeric' && allocated.numeric_precision === 14 && allocated.numeric_scale === 2 &&
      allocated.is_nullable === 'NO' && (allocated.column_default ?? '').includes('0'),
    `0020 up 后 allocated_amount 应为 NUMERIC(14,2) NOT NULL DEFAULT 0，实际 ${JSON.stringify(allocated)}`,
  );
  const ratio = await columnInfo(owner, 'finance_fixed_asset_changes', 'allocation_ratio');
  assert(
    ratio?.data_type === 'numeric' && ratio.numeric_precision === 5 && ratio.numeric_scale === 2 &&
      ratio.is_nullable === 'NO' && (ratio.column_default ?? '').includes('0'),
    `0020 up 后 allocation_ratio 应为 NUMERIC(5,2) NOT NULL DEFAULT 0，实际 ${JSON.stringify(ratio)}`,
  );
  const allocCheck = await constraintDef(owner, 'finance_fixed_asset_changes_allocated_amount_non_negative');
  assert(allocCheck.includes('allocated_amount') && allocCheck.includes('>='), `0020 up 后缺少 allocated_amount >= 0 CHECK，实际 ${allocCheck}`);
  const ratioCheck = await constraintDef(owner, 'finance_fixed_asset_changes_allocation_ratio_range');
  assert(
    ratioCheck.includes('allocation_ratio') && ratioCheck.includes('>=') && ratioCheck.includes('<=') && ratioCheck.includes('100'),
    `0020 up 后缺少 allocation_ratio 0..100 CHECK，实际 ${ratioCheck}`,
  );

  const mode = await columnInfo(owner, 'finance_fixed_asset_import_batches', 'import_mode');
  assert(
    mode?.data_type === 'text' && mode.is_nullable === 'NO' && (mode.column_default ?? '').includes('merge_by_card_no'),
    `0020 up 后 import_mode 应为 TEXT NOT NULL DEFAULT 'merge_by_card_no'，实际 ${JSON.stringify(mode)}`,
  );
  const modeCheck = await constraintDef(owner, 'finance_fixed_asset_import_batches_import_mode_valid');
  assert(modeCheck.includes('import_mode') && modeCheck.includes('merge_by_card_no'), `0020 up 后 import_mode CHECK 应仅允许 merge_by_card_no，实际 ${modeCheck}`);

  const recCheck = await recStatusCheck(owner);
  assert(recCheck.includes("'cancelled'"), `0020 up 后 0019 对账 status CHECK 应保留 cancelled，实际 ${recCheck}`);
}

/** 0020 down 后断言：账本回 0019、schema_versions 移除 0020、3 列与 3 条 CHECK 删除、0019 对账 CHECK 保留。 */
export async function assertDown0020(owner: pg.Client, opts?: { skipLedger?: boolean }): Promise<void> {
  if (!opts?.skipLedger) {
    const ledger = await ledgerNames(owner);
    assert(
      ledger.length === LEDGER_0019.length && LEDGER_0019.every((n, i) => ledger[i] === n),
      `0020 down 后 pgmigrations 应为 ${LEDGER_0019.join(', ')}，实际 ${JSON.stringify(ledger)}`,
    );
    const versions = await versionList(owner);
    assert(versions === VERSIONS_0019, `0020 down 后 schema_versions 应为 ${VERSIONS_0019}，实际 ${versions}`);
  }

  assert(!(await columnInfo(owner, 'finance_fixed_asset_changes', 'allocated_amount')), '0020 down 后 allocated_amount 应已删除');
  assert(!(await columnInfo(owner, 'finance_fixed_asset_changes', 'allocation_ratio')), '0020 down 后 allocation_ratio 应已删除');
  assert(!(await columnInfo(owner, 'finance_fixed_asset_import_batches', 'import_mode')), '0020 down 后 import_mode 应已删除');
  assert(!(await constraintDef(owner, 'finance_fixed_asset_changes_allocated_amount_non_negative')), '0020 down 后 allocated_amount CHECK 应已删除');
  assert(!(await constraintDef(owner, 'finance_fixed_asset_changes_allocation_ratio_range')), '0020 down 后 allocation_ratio CHECK 应已删除');
  assert(!(await constraintDef(owner, 'finance_fixed_asset_import_batches_import_mode_valid')), '0020 down 后 import_mode CHECK 应已删除');

  const recCheck = await recStatusCheck(owner);
  assert(recCheck.includes("'cancelled'"), `0020 down 后 0019 对账 status CHECK 应保留 cancelled，实际 ${recCheck}`);
}

async function withOwner<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

/**
 * 依次回滚 0020 与 0019 并断言（各 down 一条）：
 * 0020 → 新增列/3 条 CHECK 删除、账本回 0019；0019 → 对账 status CHECK 恢复 0016 原定义、账本回 0016。
 * 返回两条步骤文案（供 migration-drill.ts 写入 steps，保持该文件 ≤400 行）。
 */
export async function drillDown0020Then0019(ownerUrl: string, migrateDownOne: () => void): Promise<string[]> {
  const steps: string[] = [];
  migrateDownOne();
  await withOwner(ownerUrl, async (owner) => {
    await assertDown0020(owner);
    steps.push(
      'owner down 1 (0020_fixed_asset_allocations_and_import_mode): allocated_amount/allocation_ratio/import_mode columns + 3 CHECK constraints dropped + schema_versions 0020 removed + ledger back to 0019 OK',
    );
  });
  migrateDownOne();
  await withOwner(ownerUrl, async (owner) => {
    await assertDown0019(owner);
    steps.push(
      'owner down 1 (0019_fixed_asset_ops): reconciliation status CHECK restored to 0016 + schema_versions 0019 removed + ledger back to 0016 OK',
    );
  });
  return steps;
}
