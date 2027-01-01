// 0016 asset ledgers 迁移演练断言（从 migration-drill.ts 拆出以保持单文件 ≤400 行门禁）。
import type pg from 'pg';
import { ASSET_LEDGER_CORE, LEDGER_0015, LEDGER_0016, S4_CORE, VERSIONS_0015, VERSIONS_0016 } from './migration-drill-tables.js';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
}

async function tableNames(c: pg.Client): Promise<string[]> {
  const r = await c.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY table_name`,
  );
  return r.rows.map((x) => x.table_name);
}

async function columnNames(c: pg.Client, table: string): Promise<string[]> {
  const r = await c.query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1`,
    [table],
  );
  return r.rows.map((x) => x.column_name);
}

async function indexNames(c: pg.Client, table: string): Promise<string[]> {
  const r = await c.query<{ indexname: string }>(`SELECT indexname FROM pg_indexes WHERE schemaname='public' AND tablename=$1`, [table]);
  return r.rows.map((x) => x.indexname);
}

async function constraintNames(c: pg.Client, table: string): Promise<string[]> {
  const r = await c.query<{ conname: string }>(`SELECT conname FROM pg_constraint WHERE conrelid = $1::regclass`, [`public.${table}`]);
  return r.rows.map((x) => x.conname);
}

async function ledgerNames(c: pg.Client): Promise<string[]> {
  const r = await c.query<{ name: string }>(`SELECT name FROM "pgmigrations" ORDER BY id`);
  return r.rows.map((x) => x.name);
}

async function versionList(c: pg.Client): Promise<string> {
  const r = await c.query<{ version: string }>(`SELECT version FROM schema_versions ORDER BY version`);
  return r.rows.map((x) => x.version).join(',');
}

function assertLedger(actual: readonly string[], expected: readonly string[], label: string): void {
  assert(
    actual.length === expected.length && expected.every((n, i) => actual[i] === n),
    `${label}：pgmigrations 应为 ${expected.join(', ')}，实际 ${JSON.stringify(actual)}`,
  );
}

async function seedCounts(c: pg.Client): Promise<{ perms: number; role_perms: number; cats: number; medical: number; non_medical: number; terminal: number }> {
  const r = await c.query<{ perms: number; role_perms: number; cats: number; medical: number; non_medical: number; terminal: number }>(
    `SELECT (SELECT count(*)::int FROM permissions) AS perms, (SELECT count(*)::int FROM role_permissions) AS role_perms,
            (SELECT count(*)::int FROM asset_categories) AS cats,
            (SELECT count(*)::int FROM asset_categories WHERE ledger_type='medical') AS medical,
            (SELECT count(*)::int FROM asset_categories WHERE ledger_type='non_medical') AS non_medical,
            (SELECT count(*)::int FROM asset_categories WHERE ledger_type='terminal') AS terminal`,
  );
  return r.rows[0] as { perms: number; role_perms: number; cats: number; medical: number; non_medical: number; terminal: number };
}

/** 0016 up 后断言：20 新表 + 3 张改名表 + 种子 17 分类 / 58 权限点 / 154 角色映射（skipLedger：由最新迁移断言账本/版本）。 */
export async function assertUp0016(owner: pg.Client, opts?: { skipLedger?: boolean }): Promise<void> {
  const names = await tableNames(owner);
  for (const t of [...S4_CORE, ...ASSET_LEDGER_CORE]) assert(names.includes(t), `0016 up 后缺少表 ${t}`);
  for (const t of ['equipment', 'equipment_history', 'equipment_categories']) assert(!names.includes(t), `0016 up 后旧表 ${t} 应已改名`);

  if (!opts?.skipLedger) {
    assertLedger(await ledgerNames(owner), LEDGER_0016, '0016 up 后');
    assert((await versionList(owner)) === VERSIONS_0016, `0016 up 后 schema_versions 应为 ${VERSIONS_0016}`);
  }

  const sc = await seedCounts(owner);
  assert(
    sc.perms === 58 && sc.role_perms === 154 && sc.cats === 17 && sc.medical === 5 && sc.non_medical === 6 && sc.terminal === 6,
    `0016 up 后种子计数异常（期望 perms 58 / role_perms 154 / cats 17 = 5+6+6）：${JSON.stringify(sc)}`,
  );
  const roleCounts = await owner.query<{ admin: number; auditor: number; engineer: number; viewer: number }>(
    `SELECT (SELECT count(*)::int FROM role_permissions WHERE role_code='admin') AS admin,
            (SELECT count(*)::int FROM role_permissions WHERE role_code='auditor') AS auditor,
            (SELECT count(*)::int FROM role_permissions WHERE role_code='engineer') AS engineer,
            (SELECT count(*)::int FROM role_permissions WHERE role_code='viewer') AS viewer`,
  );
  assert(
    JSON.stringify(roleCounts.rows[0]) === JSON.stringify({ admin: 58, auditor: 27, engineer: 45, viewer: 24 }),
    `0016 up 后角色映射计数应为 admin 58 / auditor 27 / engineer 45 / viewer 24，实际 ${JSON.stringify(roleCounts.rows[0])}`,
  );
  const ledgerPerms = await owner.query<{ c: number }>(
    `SELECT count(*)::int AS c FROM permissions WHERE key IN ('non_medical_equipment:read','non_medical_equipment:write','terminal:read','terminal:write','fixed_asset:read','fixed_asset:write')`,
  );
  assert(ledgerPerms.rows[0]?.c === 6, `0016 up 后应新增 6 个台账权限点，实际 ${ledgerPerms.rows[0]?.c}`);

  const meCols = await columnNames(owner, 'medical_equipment');
  assert(!meCols.includes('asset_kind'), '0016 up 后 medical_equipment 不应再有 asset_kind 列');
  assert(meCols.includes('intake_batch_id'), '0016 up 后 medical_equipment 应有 intake_batch_id 列');
  const meIdx = await indexNames(owner, 'medical_equipment');
  for (const idx of ['medical_equipment_asset_code_key', 'medical_equipment_updated_idx', 'medical_equipment_intake_batch_idx']) {
    assert(meIdx.includes(idx), `0016 up 后 medical_equipment 缺少索引 ${idx}`);
  }
  assert(!meIdx.includes('equipment_kind_idx'), '0016 up 后 equipment_kind_idx 应已删除');
  const meCons = await constraintNames(owner, 'medical_equipment');
  for (const con of ['medical_equipment_pkey', 'medical_equipment_status_valid', 'medical_equipment_intake_batch_id_fkey']) {
    assert(meCons.includes(con), `0016 up 后 medical_equipment 缺少约束 ${con}`);
  }
  assert(!meCons.includes('equipment_asset_kind_valid'), '0016 up 后 equipment_asset_kind_valid 应已删除');

  const mhCols = await columnNames(owner, 'medical_equipment_history');
  assert(mhCols.includes('medical_equipment_id') && !mhCols.includes('equipment_id'), '0016 up 后履历列应为 medical_equipment_id');
  const mhIdx = await indexNames(owner, 'medical_equipment_history');
  assert(mhIdx.includes('medical_equipment_history_eq_version_key'), '0016 up 后履历唯一索引应改名');

  const acCols = await columnNames(owner, 'asset_categories');
  assert(acCols.includes('ledger_type'), '0016 up 后 asset_categories 应有 ledger_type 列');
  const acIdx = await indexNames(owner, 'asset_categories');
  assert(acIdx.includes('asset_categories_ledger_idx'), '0016 up 后 asset_categories 缺少 ledger_type 索引');
}

/** 0016 down 后断言：20 新表/种子删除，旧表名/旧列/旧约束索引恢复，账本与权限计数回 0015。 */
export async function assertDown0016(owner: pg.Client): Promise<void> {
  const names = await tableNames(owner);
  for (const t of ASSET_LEDGER_CORE) assert(!names.includes(t), `0016 down 后表 ${t} 应已删除`);
  for (const t of ['asset_categories', 'medical_equipment', 'medical_equipment_history']) assert(!names.includes(t), `0016 down 后新表名 ${t} 应已改回`);
  for (const t of ['equipment_categories', 'equipment', 'equipment_history']) assert(names.includes(t), `0016 down 后旧表 ${t} 应已恢复`);

  assertLedger(await ledgerNames(owner), LEDGER_0015, '0016 down 后');
  assert((await versionList(owner)) === VERSIONS_0015, `0016 down 后 schema_versions 应为 ${VERSIONS_0015}`);

  const perms = await owner.query<{ perms: number; role_perms: number; ledger: number }>(
    `SELECT (SELECT count(*)::int FROM permissions) AS perms, (SELECT count(*)::int FROM role_permissions) AS role_perms,
            (SELECT count(*)::int FROM permissions WHERE key LIKE 'non_medical_equipment:%' OR key LIKE 'terminal:%' OR key LIKE 'fixed_asset:%') AS ledger`,
  );
  const p = perms.rows[0];
  assert(p?.perms === 52 && p.role_perms === 136 && p.ledger === 0, `0016 down 后权限应回 52/136 且台账权限点清零，实际 ${JSON.stringify(p)}`);

  const cats = await owner.query<{ c: number; nm: number }>(
    `SELECT (SELECT count(*)::int FROM equipment_categories) AS c,
            (SELECT count(*)::int FROM equipment_categories WHERE id IN ('nm_hvac','nm_power','nm_elevator','nm_water','nm_office','nm_other','term_desktop','term_laptop','term_printer','term_pda','term_network','term_other')) AS nm`,
  );
  assert(cats.rows[0]?.c === 5 && cats.rows[0]?.nm === 0, `0016 down 后分类应回 5 项且新种子已删，实际 ${JSON.stringify(cats.rows[0])}`);

  const acCols = await columnNames(owner, 'equipment_categories');
  assert(!acCols.includes('ledger_type'), '0016 down 后 equipment_categories 不应有 ledger_type 列');
  assert(!(await indexNames(owner, 'equipment_categories')).includes('asset_categories_ledger_idx'), '0016 down 后 asset_categories_ledger_idx 应已删除');
  const acCons = await constraintNames(owner, 'equipment_categories');
  assert(acCons.includes('equipment_categories_pkey') && acCons.includes('equipment_categories_id_format'), '0016 down 后分类约束名应恢复');

  const eqCols = await columnNames(owner, 'equipment');
  assert(eqCols.includes('asset_kind') && !eqCols.includes('intake_batch_id'), '0016 down 后 equipment 应恢复 asset_kind 且无 intake_batch_id');
  const eqIdx = await indexNames(owner, 'equipment');
  assert(eqIdx.includes('equipment_kind_idx') && eqIdx.includes('equipment_asset_code_key'), '0016 down 后 equipment 索引应恢复');
  const eqCons = await constraintNames(owner, 'equipment');
  assert(eqCons.includes('equipment_pkey') && eqCons.includes('equipment_asset_kind_valid'), '0016 down 后 equipment 约束应恢复');

  const ehCols = await columnNames(owner, 'equipment_history');
  assert(ehCols.includes('equipment_id') && !ehCols.includes('medical_equipment_id'), '0016 down 后履历列应恢复 equipment_id');
  const ehIdx = await indexNames(owner, 'equipment_history');
  assert(ehIdx.includes('equipment_history_eq_version_key'), '0016 down 后履历索引名应恢复');
  const ehCons = await constraintNames(owner, 'equipment_history');
  assert(ehCons.includes('equipment_history_equipment_id_fkey'), '0016 down 后履历 FK 约束名应恢复');
}
