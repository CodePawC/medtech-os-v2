// 迁移/角色演练（s1-gates §2）：owner 跑 up → down → up；app 连库冒烟 + 越权 DDL 断言 + 超时断言。仅针对本地/CI 临时 PG；不接触生产。
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { setupRolesAndDatabase, grantAppDml } from './db-setup-roles.js';
import * as T from './migration-drill-tables.js';
import { assertUp0016, assertDown0016 } from './migration-drill-0016.js';
import { assertUp0019, assertDown0019 } from './migration-drill-0019.js';

const { Client } = pg;
const { S1_CORE, S2_CORE, S3_CORE, S3_SIX, S4_LEGACY_CORE, S5_CORE, S5B_CORE, S6_CORE, S7_CORE, INS_CORE, LIFE_CORE, FIN_CORE, NEG_CORE, PORTAL_CORE, INC_CORE } = T;
const { ALL_TABLES, LEDGER_0008, LEDGER_0009, LEDGER_0010, LEDGER_0011, LEDGER_0012, LEDGER_0013, LEDGER_0014, LEDGER_0019 } = T;
const { VERSIONS_0008, VERSIONS_0009, VERSIONS_0010, VERSIONS_0011, VERSIONS_0012, VERSIONS_0013, VERSIONS_0014, VERSIONS_0019 } = T;
const MIGRATION_DIR = 'server/db/migrations';
const MIGRATIONS_TABLE = 'pgmigrations';

function runMigrate(direction: 'up' | 'down', ownerUrl: string, count?: number): string {
  const args = ['node-pg-migrate', direction];
  if (count !== undefined) args.push(String(count));
  args.push('-m', MIGRATION_DIR, '-j', 'ts', '-t', MIGRATIONS_TABLE);
  const res = spawnSync(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    args,
    { env: { ...process.env, DATABASE_URL: ownerUrl }, encoding: 'utf8', shell: true },
  );
  const out = `${res.stdout ?? ''}${res.stderr ?? ''}`;
  if (res.status !== 0) throw new Error(`migrate ${direction} failed (${res.status}):\n${out}`);
  return out;
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
}

async function open(url: string): Promise<pg.Client> {
  const c = new Client({ connectionString: url });
  await c.connect();
  return c;
}

/** 打开 owner 连接执行断言并在结束后关闭（避免每段重复 try/finally 样板）。 */
async function withOwner<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = await open(url);
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

async function tableNames(c: pg.Client): Promise<string[]> {
  const r = await c.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY table_name`,
  );
  return r.rows.map((x) => x.table_name);
}

async function ledgerRows(c: pg.Client): Promise<{ rowCount: number; rows: Array<{ name?: string }> }> {
  const r = await c.query<{ name: string }>(`SELECT name FROM "${MIGRATIONS_TABLE}" ORDER BY id`);
  return { rowCount: r.rowCount ?? 0, rows: r.rows };
}

async function versionRows(c: pg.Client): Promise<{ rows: Array<{ version: string }> }> {
  const r = await c.query<{ version: string }>(`SELECT version FROM schema_versions ORDER BY version`);
  return { rows: r.rows };
}

function assertLedger(actual: { rowCount: number; rows: Array<{ name?: string }> }, expected: readonly string[], label: string): void {
  assert(
    actual.rowCount === expected.length && expected.every((n, i) => actual.rows[i]?.name === n),
    `${label}：pgmigrations 应为 ${expected.join(', ')}，实际 ${JSON.stringify(actual.rows)}`,
  );
}

function assertVersions(actual: { rows: Array<{ version: string }> }, expected: string, label: string): void {
  assert(
    actual.rows.map((r) => r.version).join(',') === expected,
    `${label}：schema_versions 应为 ${expected}，实际 ${JSON.stringify(actual.rows)}`,
  );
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

  // 1) owner up → down → up（0001..0010 lifecycle + 0011 projects + 0012 finance + 0013 negotiation + 0014 portal + 0015 repair-incentive；S3 含 0006 审批 6 类）
  runMigrate('up', ownerUrl);
  steps.push('owner up: OK');
  await withOwner(ownerUrl, async (owner) => {
    const names = await tableNames(owner);
    for (const t of ['pgmigrations', ...ALL_TABLES]) {
      assert(names.includes(t), `up 后缺少表 ${t}（实际：${names.join(',')}）`);
    }
    assertLedger(await ledgerRows(owner), LEDGER_0019, 'up 后');
    assertVersions(await versionRows(owner), VERSIONS_0019, 'schema_versions');
    await assertUp0016(owner, { skipLedger: true });
    await assertUp0019(owner);
    steps.push('owner up: S1+S2+S3+S4+S5+S6+S7+INS+LIFE+S5-b+FIN+S5-c+portal+incentive+asset-ledgers tables + pgmigrations ledger (17) + schema_versions (0001,0002,0003,0004,0005,0006,0007,0008,0009,0010,0011,0012,0013,0014,0015,0016,0019) + seed counts OK');
  });

  // down 一条：仅回滚 0019（验证 0019.down 可逆：对账 status CHECK 恢复 0016 原定义；20 张台账表保留）
  runMigrate('down', ownerUrl, 1);
  await withOwner(ownerUrl, async (ownerFix) => {
    await assertDown0019(ownerFix);
    steps.push('owner down 1 (0019_fixed_asset_ops): reconciliation status CHECK restored to 0016 + schema_versions 0019 removed + ledger back to 0016 OK');
  });

  // down 一条：仅回滚 0016（验证 0016.down 可逆：20 张台账新表 + 6 权限点移除；3 张表改回旧名与旧列/约束/索引；种子回 17→5 分类、58/154→52/136）
  runMigrate('down', ownerUrl, 1);
  await withOwner(ownerUrl, async (ownerLed) => {
    await assertDown0016(ownerLed);
    steps.push('owner down 1 (0016_asset_ledgers): 20 asset-ledger tables + 6 ledger permissions dropped + schema_versions 0016 removed + equipment/equipment_history/equipment_categories restored + ledger back to 0015 + permissions 52/136 + cats 5 OK');
  });

  // down 一条：仅回滚 0015（验证 0015.down 可逆：repair-incentive 5 表 + incentive 权限点移除；0014 等表保留）
  runMigrate('down', ownerUrl, 1);
  await withOwner(ownerUrl, async (ownerInc) => {
    const incNames = await tableNames(ownerInc);
    for (const t of INC_CORE) assert(!incNames.includes(t), `0015 down 后表 ${t} 应已删除`);
    for (const t of [...S1_CORE, ...S2_CORE, ...S3_CORE, ...S3_SIX, ...S4_LEGACY_CORE, ...S7_CORE, ...S5_CORE, ...S6_CORE, ...INS_CORE, ...LIFE_CORE, ...S5B_CORE, ...FIN_CORE, ...NEG_CORE, ...PORTAL_CORE]) assert(incNames.includes(t), `0015 down 后表 ${t} 应保留`);
    assertLedger(await ledgerRows(ownerInc), LEDGER_0014, '0015 down 后');
    const incPerms = await ownerInc.query<{ c: number; perms: number; role_perms: number }>(`SELECT (SELECT count(*)::int FROM permissions WHERE key LIKE 'incentive:%') AS c, (SELECT count(*)::int FROM permissions) AS perms, (SELECT count(*)::int FROM role_permissions) AS role_perms`);
    assert(incPerms.rows[0]?.c === 0 && incPerms.rows[0]?.perms === 48 && incPerms.rows[0]?.role_perms === 127, `0015 down 后 incentive:* 应已删除且权限计数回到 48/127，实际 ${JSON.stringify(incPerms.rows[0])}`);
    assertVersions(await versionRows(ownerInc), VERSIONS_0014, 'schema_versions');
    steps.push('owner down 1 (0015_repair_incentive): S5 P1 repair-incentive 5 tables + incentive permissions dropped + schema_versions 0015 removed + S1/S2/S3/S4/S5/S6/S7/S5-a/S5-b/FIN/S5-c/portal tables kept + ledger has 0001..0009 + 0011 + 0012 + 0013 + 0014 + permissions 48/127 OK');
  });

  // down 一条：仅回滚 0014（验证 0014.down 可逆：门户 11 表 + portal:* 权限点移除；S1..S7 + S5-a + S5-b + S5-c 表保留）
  runMigrate('down', ownerUrl, 1);
  await withOwner(ownerUrl, async (ownerPortal) => {
    const portalNames = await tableNames(ownerPortal);
    const kept = [...S1_CORE, ...S2_CORE, ...S3_CORE, ...S3_SIX, ...S4_LEGACY_CORE, ...S7_CORE, ...S5_CORE, ...S6_CORE, ...INS_CORE, ...LIFE_CORE, ...S5B_CORE, ...FIN_CORE, ...NEG_CORE];
    for (const t of PORTAL_CORE) assert(!portalNames.includes(t), `0014 down 后表 ${t} 应已删除`);
    for (const t of kept) assert(portalNames.includes(t), `0014 down 后表 ${t} 应保留`);
    assertLedger(await ledgerRows(ownerPortal), LEDGER_0013, '0014 down 后');
    const portalPerms = await ownerPortal.query<{ c: number; perms: number; role_perms: number }>(`SELECT (SELECT count(*)::int FROM permissions WHERE key LIKE 'portal:%') AS c, (SELECT count(*)::int FROM permissions) AS perms, (SELECT count(*)::int FROM role_permissions) AS role_perms`);
    assert(portalPerms.rows[0]?.c === 0 && portalPerms.rows[0]?.perms === 45 && portalPerms.rows[0]?.role_perms === 120, `0014 down 后 portal:* 应已删除且权限计数回到 45/120（含 0013 的 negotiation 6 权限点与 0012 的 finance 2 权限点），实际 ${JSON.stringify(portalPerms.rows[0])}`);
    assertVersions(await versionRows(ownerPortal), VERSIONS_0013, 'schema_versions');
    steps.push('owner down 1 (0014_portal): S5 P1 portal 11 tables + portal permissions dropped + schema_versions 0014 removed + S1/S2/S3/S4/S5/S6/S7/S5-a/S5-b/S5-c tables kept + ledger has 0001..0009 + 0011 + 0012 + 0013 OK');
  });

  // down 一条：仅回滚 0013（验证 0013.down 可逆：7 张议价表 + negotiation 权限点移除；S1..S6 + S5-a + S5-b + FIN 表保留）
  runMigrate('down', ownerUrl, 1);
  await withOwner(ownerUrl, async (ownerNeg) => {
    const negNames = await tableNames(ownerNeg);
    for (const t of NEG_CORE) assert(!negNames.includes(t), `0013 down 后表 ${t} 应已删除`);
    for (const t of [...S1_CORE, ...S2_CORE, ...S3_CORE, ...S3_SIX, ...S4_LEGACY_CORE, ...S7_CORE, ...S5_CORE, ...S6_CORE, ...INS_CORE, ...LIFE_CORE, ...S5B_CORE, ...FIN_CORE]) {
      assert(negNames.includes(t), `0013 down 后表 ${t} 应保留`);
    }
    assertLedger(await ledgerRows(ownerNeg), LEDGER_0012, '0013 down 后');
    const negPerms = await ownerNeg.query<{ c: number; perms: number; role_perms: number }>(`SELECT (SELECT count(*)::int FROM permissions WHERE key LIKE 'negotiation:%') AS c, (SELECT count(*)::int FROM permissions) AS perms, (SELECT count(*)::int FROM role_permissions) AS role_perms`);
    assert(negPerms.rows[0]?.c === 0 && negPerms.rows[0]?.perms === 39 && negPerms.rows[0]?.role_perms === 107, `0013 down 后 negotiation:* 应已删除且权限计数回到 39/107（含 0011 的 project/tender 4 权限点与 0012 的 finance 2 权限点），实际 ${JSON.stringify(negPerms.rows[0])}`);
    assertVersions(await versionRows(ownerNeg), VERSIONS_0012, 'schema_versions');
    steps.push('owner down 1 (0013_negotiation): S5-c 7 negotiation tables + negotiation permissions dropped + schema_versions 0013 removed + S1/S2/S3/S4/S5/S6/S7/S5-a/S5-b/FIN tables kept + ledger has 0001..0012 + permissions 39/107 OK');
  });

  // down 一条：仅回滚 0012（验证 0012.down 可逆：财务 6 表删除 + finance:read/write 权限点/角色映射移除；S5-b 等表保留）
  runMigrate('down', ownerUrl, 1);
  await withOwner(ownerUrl, async (ownerFin) => {
    const finNames = await tableNames(ownerFin);
    for (const t of FIN_CORE) assert(!finNames.includes(t), `0012 down 后表 ${t} 应已删除`);
    for (const t of [...S1_CORE, ...S2_CORE, ...S3_CORE, ...S3_SIX, ...S4_LEGACY_CORE, ...S7_CORE, ...S5_CORE, ...S6_CORE, ...INS_CORE, ...LIFE_CORE, ...S5B_CORE]) assert(finNames.includes(t), `0012 down 后表 ${t} 应保留`);
    assertLedger(await ledgerRows(ownerFin), LEDGER_0011, '0012 down 后');
    const finPerms = await ownerFin.query<{ c: number; perms: number; role_perms: number }>(`SELECT (SELECT count(*)::int FROM permissions WHERE key LIKE 'finance:%') AS c, (SELECT count(*)::int FROM permissions) AS perms, (SELECT count(*)::int FROM role_permissions) AS role_perms`);
    assert(finPerms.rows[0]?.c === 0 && finPerms.rows[0]?.perms === 37 && finPerms.rows[0]?.role_perms === 101, `0012 down 后 finance:* 应已删除且权限计数回到 37/101，实际 ${JSON.stringify(finPerms.rows[0])}`);
    assertVersions(await versionRows(ownerFin), VERSIONS_0011, 'schema_versions');
    steps.push('owner down 1 (0012_finance): FIN finance 6 tables + finance permissions dropped + schema_versions 0012 removed + S1/S2/S3/S4/S5/S6/S7/S5-a/S5-b tables kept + ledger has 0001..0009+0011 + permissions 37/101 OK');
  });

  // down 一条：仅回滚 0011（验证 0011.down 可逆：项目/招标 5 表删除 + project/tender 权限点移除；S1+S2+S3+S4+S5+S6+S7+S5-a 表保留）
  runMigrate('down', ownerUrl, 1);
  await withOwner(ownerUrl, async (ownerS5B) => {
    const s5bNames = await tableNames(ownerS5B);
    for (const t of S5B_CORE) assert(!s5bNames.includes(t), `0011 down 后表 ${t} 应已删除`);
    for (const t of [...S1_CORE, ...S2_CORE, ...S3_CORE, ...S3_SIX, ...S4_LEGACY_CORE, ...S7_CORE, ...S5_CORE, ...S6_CORE, ...INS_CORE, ...LIFE_CORE]) assert(s5bNames.includes(t), `0011 down 后表 ${t} 应保留`);
    assertLedger(await ledgerRows(ownerS5B), LEDGER_0010, '0011 down 后');
    const s5bPerms = await ownerS5B.query<{ c: number; perms: number; role_perms: number }>(`SELECT (SELECT count(*)::int FROM permissions WHERE key LIKE 'project:%' OR key LIKE 'tender:%') AS c, (SELECT count(*)::int FROM permissions) AS perms, (SELECT count(*)::int FROM role_permissions) AS role_perms`);
    assert(s5bPerms.rows[0]?.c === 0 && s5bPerms.rows[0]?.perms === 33 && s5bPerms.rows[0]?.role_perms === 89, `0011 down 后 project:*/tender:* 应已删除且权限计数回到 33/89（含 0010 的 lifecycle 2/6，属 0002 全量种子），实际 ${JSON.stringify(s5bPerms.rows[0])}`);
    assertVersions(await versionRows(ownerS5B), VERSIONS_0010, 'schema_versions');
    steps.push('owner down 1 (0011_projects): S5-b projects/tenders 5 tables + project/tender permissions dropped + schema_versions 0011 removed + S1/S2/S3/S4/S5/S6/S7/S5-a/LIFE tables kept + ledger has 0001..0010 OK');
  });

  // down 一条：仅回滚 0010（验证 0010.down 可逆：全生命周期 12 表删除 + lifecycle 权限点/角色映射移除；0001..0009 表保留）
  runMigrate('down', ownerUrl, 1);
  await withOwner(ownerUrl, async (ownerLife) => {
    const lifeNames = await tableNames(ownerLife);
    for (const t of LIFE_CORE) assert(!lifeNames.includes(t), `0010 down 后表 ${t} 应已删除`);
    for (const t of [...S1_CORE, ...S2_CORE, ...S3_CORE, ...S3_SIX, ...S4_LEGACY_CORE, ...S7_CORE, ...S5_CORE, ...S6_CORE, ...INS_CORE]) assert(lifeNames.includes(t), `0010 down 后表 ${t} 应保留`);
    assertLedger(await ledgerRows(ownerLife), LEDGER_0009, '0010 down 后');
    const lifePerms = await ownerLife.query<{ c: number; perms: number; role_perms: number }>(`SELECT (SELECT count(*)::int FROM permissions WHERE key LIKE 'lifecycle:%') AS c, (SELECT count(*)::int FROM permissions) AS perms, (SELECT count(*)::int FROM role_permissions) AS role_perms`);
    assert(lifePerms.rows[0]?.c === 0 && lifePerms.rows[0]?.perms === 31 && lifePerms.rows[0]?.role_perms === 83, `0010 down 后 lifecycle:* 应已删除且权限计数回到 31/83（0001..0009 种子），实际 ${JSON.stringify(lifePerms.rows[0])}`);
    assertVersions(await versionRows(ownerLife), VERSIONS_0009, 'schema_versions');
    steps.push('owner down 1 (0010_lifecycle): S5-a 12 lifecycle tables + lifecycle permissions dropped + schema_versions 0010 removed + S1/S2/S3/S4/S5/S6/S7/INS tables kept + ledger has 0001..0009 + permissions 31/83 OK');
  });

  // down 一条：仅回滚 0009（验证 0009.down 可逆：巡检 6 表删除 + inspection 权限点/角色映射移除；0001..0008 表保留）
  runMigrate('down', ownerUrl, 1);
  await withOwner(ownerUrl, async (ownerIns) => {
    const insNames = await tableNames(ownerIns);
    for (const t of INS_CORE) assert(!insNames.includes(t), `0009 down 后表 ${t} 应已删除`);
    for (const t of [...S1_CORE, ...S2_CORE, ...S3_CORE, ...S3_SIX, ...S4_LEGACY_CORE, ...S7_CORE, ...S5_CORE, ...S6_CORE]) assert(insNames.includes(t), `0009 down 后表 ${t} 应保留`);
    assertLedger(await ledgerRows(ownerIns), LEDGER_0008, '0009 down 后');
    const permCounts = await ownerIns.query<{ inspection: number; perms: number; role_perms: number }>(`SELECT (SELECT count(*)::int FROM permissions WHERE key LIKE 'inspection:%') AS inspection, (SELECT count(*)::int FROM permissions) AS perms, (SELECT count(*)::int FROM role_permissions) AS role_perms`);
    assert(permCounts.rows[0]?.inspection === 0 && permCounts.rows[0]?.perms === 28 && permCounts.rows[0]?.role_perms === 76, `0009 down 后 inspection:* 应已删除，权限计数 28/76（0001..0008 种子；lifecycle 已随 0010 down 移除），实际 ${JSON.stringify(permCounts.rows[0])}`);
    assertVersions(await versionRows(ownerIns), VERSIONS_0008, 'schema_versions');
    steps.push('owner down 1 (0009_inspections): S5-a 6 inspection tables + inspection permissions dropped + schema_versions 0009 removed + S1/S2/S3/S4/S5/S6/S7 tables kept + ledger has 0001,0002,0003,0004,0005,0006,0007,0008 + permissions 28/76 OK');
  });

  // down 一条：仅回滚 0008（验证 0008.down 可逆：附件表删除 + attachment 权限点移除；S1+S2+S3+S4+S5 表保留）
  runMigrate('down', ownerUrl, 1);
  await withOwner(ownerUrl, async (ownerS6) => {
    const s6Names = await tableNames(ownerS6);
    for (const t of S6_CORE) assert(!s6Names.includes(t), `0008 down 后表 ${t} 应已删除`);
    for (const t of [...S1_CORE, ...S2_CORE, ...S3_CORE, ...S3_SIX, ...S4_LEGACY_CORE, ...S7_CORE, ...S5_CORE]) assert(s6Names.includes(t), `0008 down 后表 ${t} 应保留`);
    assertLedger(await ledgerRows(ownerS6), LEDGER_0008.slice(0, 7), '0008 down 后');
    const attachmentPerms = await ownerS6.query<{ c: number }>(`SELECT count(*)::int AS c FROM permissions WHERE key LIKE 'attachment:%'`);
    assert(attachmentPerms.rows[0]?.c === 0, `0008 down 后 attachment:* 权限点应已删除，实际 ${attachmentPerms.rows[0]?.c}`);
    assertVersions(await versionRows(ownerS6), VERSIONS_0008.split(',').slice(0, 7).join(','), 'schema_versions');
    steps.push('owner down 1 (0008_attachments): S6 attachments table + attachment permissions dropped + schema_versions 0008 removed + S1/S2/S3/S4/S7/S5 tables kept + ledger has 0001,0002,0003,0004,0005,0006,0007 OK');
  });

  // down 一条：仅回滚 0007（验证 0007.down 可逆：公告表删除 + notice 权限点移除；S1+S2+S3+S4 表保留）
  runMigrate('down', ownerUrl, 1);
  await withOwner(ownerUrl, async (ownerS5) => {
    const s5Names = await tableNames(ownerS5);
    for (const t of S5_CORE) assert(!s5Names.includes(t), `0007 down 后表 ${t} 应已删除`);
    for (const t of [...S1_CORE, ...S2_CORE, ...S3_CORE, ...S3_SIX, ...S4_LEGACY_CORE, ...S7_CORE]) assert(s5Names.includes(t), `0007 down 后表 ${t} 应保留`);
    assertLedger(await ledgerRows(ownerS5), LEDGER_0008.slice(0, 6), '0007 down 后');
    const noticePerms = await ownerS5.query<{ c: number }>(`SELECT count(*)::int AS c FROM permissions WHERE key LIKE 'notice:%'`);
    assert(noticePerms.rows[0]?.c === 0, `0007 down 后 notice:* 权限点应已删除，实际 ${noticePerms.rows[0]?.c}`);
    assertVersions(await versionRows(ownerS5), VERSIONS_0008.split(',').slice(0, 6).join(','), 'schema_versions');
    steps.push('owner down 1 (0007_notices): S5 notices/notice_reads tables + notice permissions dropped + schema_versions 0007 removed + S1/S2/S3/S4/S7 tables kept + ledger has 0001..0004 + 0005 + 0006 OK');
  });

  // down 一条：仅回滚 0006（验证 0006.down 可逆：7 张分型明细/子表删除 + 采购扩展列/约束删除 + type CHECK 恢复单类 + 权限计数不变；S1/S2/S3 基础表保留）
  runMigrate('down', ownerUrl, 1);
  await withOwner(ownerUrl, async (ownerS3b) => {
    const s3bNames = await tableNames(ownerS3b);
    for (const t of S3_SIX) assert(!s3bNames.includes(t), `0006 down 后表 ${t} 应已删除`);
    for (const t of [...S1_CORE, ...S2_CORE, ...S3_CORE, ...S7_CORE]) assert(s3bNames.includes(t), `0006 down 后表 ${t} 应保留`);
    assertLedger(await ledgerRows(ownerS3b), LEDGER_0008.slice(0, 5), '0006 down 后');
    assertVersions(await versionRows(ownerS3b), VERSIONS_0008.split(',').slice(0, 5).join(','), 'schema_versions');
    const extraCol = await ownerS3b.query<{ c: number }>(
      `SELECT count(*)::int AS c FROM information_schema.columns WHERE table_schema='public' AND table_name='approval_procurement_increase_details' AND column_name IN ('target_equipment_name','scene_photo','estimated_budget')`,
    );
    assert(extraCol.rows[0]?.c === 0, `0006 down 后采购扩展列应已删除，实际 ${extraCol.rows[0]?.c}`);
    const s3bPerms = await ownerS3b.query<{ perms: number; role_perms: number; approval_perms: number }>(`SELECT (SELECT count(*)::int FROM permissions) AS perms, (SELECT count(*)::int FROM role_permissions) AS role_perms, (SELECT count(*)::int FROM permissions WHERE key LIKE 'approval:%') AS approval_perms`);
    assert(s3bPerms.rows[0]?.perms === 24 && s3bPerms.rows[0]?.role_perms === 65 && s3bPerms.rows[0]?.approval_perms === 4, `0006 down 后权限计数应保持 24/65（0010 的 lifecycle:*、0009 的 inspection:*、0008 的 attachment:*、0007 的 notice:* 已随各自 down 移除；0006 不新增权限点）且 approval:% 仍 4 条，实际 ${JSON.stringify(s3bPerms.rows[0])}`);
    steps.push('owner down 1 (0006_approvals_six_types): S3-c 7 detail/child tables + procurement extra columns dropped + schema_versions 0006 removed + permissions unchanged + ledger has 0001,0002,0003,0004,0005 OK');
  });

  // down 一条：仅回滚 0005（验证 0005.down 可逆：工单表删除；workorder 权限点属 0002 种子保留；S1+S2+S3+S4 表保留）
  runMigrate('down', ownerUrl, 1);
  await withOwner(ownerUrl, async (ownerS7) => {
    const s7Names = await tableNames(ownerS7);
    for (const t of S7_CORE) assert(!s7Names.includes(t), `0005 down 后表 ${t} 应已删除`);
    for (const t of [...S1_CORE, ...S2_CORE, ...S3_CORE, ...S4_LEGACY_CORE]) assert(s7Names.includes(t), `0005 down 后表 ${t} 应保留`);
    assertLedger(await ledgerRows(ownerS7), LEDGER_0008.slice(0, 4), '0005 down 后');
    const workorderPerms = await ownerS7.query<{ c: number }>(`SELECT count(*)::int AS c FROM permissions WHERE key LIKE 'workorder:%'`);
    assert(workorderPerms.rows[0]?.c === 3, `0005 down 后 workorder:* 权限点应保留（属 0002 种子，共 3 个），实际 ${workorderPerms.rows[0]?.c}`);
    assertVersions(await versionRows(ownerS7), VERSIONS_0008.split(',').slice(0, 4).join(','), 'schema_versions');
    steps.push('owner down 1 (0005_workorders): S7 workorders/workorder_history tables dropped + workorder permissions kept (0002 seed) + schema_versions 0005 removed + S1/S2/S3/S4 tables kept + ledger has 0001..0004 OK');
  });

  // down 一条：仅回滚 0004（验证 0004.down 可逆：基础档案/设备表删除 + master 权限点移除 + dictionaries.version 移除；S1+S2+S3 表保留）
  runMigrate('down', ownerUrl, 1);
  await withOwner(ownerUrl, async (ownerS4) => {
    const s4Names = await tableNames(ownerS4);
    for (const t of S4_LEGACY_CORE) assert(!s4Names.includes(t), `0004 down 后表 ${t} 应已删除`);
    for (const t of [...S1_CORE, ...S2_CORE, ...S3_CORE]) assert(s4Names.includes(t), `0004 down 后表 ${t} 应保留`);
    assertLedger(await ledgerRows(ownerS4), LEDGER_0008.slice(0, 3), '0004 down 后');
    const masterPerms = await ownerS4.query<{ c: number }>(`SELECT count(*)::int AS c FROM permissions WHERE key LIKE 'master:%'`);
    assert(masterPerms.rows[0]?.c === 0, `0004 down 后 master:* 权限点应已删除，实际 ${masterPerms.rows[0]?.c}`);
    const dictVersion = await ownerS4.query<{ c: number }>(
      `SELECT count(*)::int AS c FROM information_schema.columns WHERE table_schema='public' AND table_name='dictionaries' AND column_name='version'`,
    );
    assert(dictVersion.rows[0]?.c === 0, '0004 down 后 dictionaries.version 列应已移除');
    steps.push('owner down 1 (0004_masterdata_equipment): S4 master-data/equipment tables + master permissions dropped + dictionaries.version removed + S1/S2/S3 tables kept + ledger has 0001,0002,0003 OK');
  });

  // down 一条：仅回滚 0003（验证 0003.down 可逆：审批表删除 + 审批权限点移除；S1+S2 表保留）
  runMigrate('down', ownerUrl, 1);
  await withOwner(ownerUrl, async (ownerS3) => {
    const s3Names = await tableNames(ownerS3);
    for (const t of S3_CORE) assert(!s3Names.includes(t), `0003 down 后表 ${t} 应已删除`);
    for (const t of [...S1_CORE, ...S2_CORE]) assert(s3Names.includes(t), `0003 down 后表 ${t} 应保留`);
    assertLedger(await ledgerRows(ownerS3), LEDGER_0008.slice(0, 2), '0003 down 后');
    const approvalPerms = await ownerS3.query<{ c: number }>(`SELECT count(*)::int AS c FROM permissions WHERE key LIKE 'approval:%'`);
    assert(approvalPerms.rows[0]?.c === 0, `0003 down 后 approval:* 权限点应已删除，实际 ${approvalPerms.rows[0]?.c}`);
    steps.push('owner down 1 (0003_approvals_sample): S3 approval tables + approval permissions dropped + S1/S2 tables kept + ledger has 0001,0002 OK');
  });

  // down 一条：仅回滚 0002（验证 0002.down 可逆、S1 表保留、种子随表删除）
  runMigrate('down', ownerUrl, 1);
  await withOwner(ownerUrl, async (ownerMid) => {
    const midNames = await tableNames(ownerMid);
    for (const t of S2_CORE) assert(!midNames.includes(t), `0002 down 后表 ${t} 应已删除`);
    for (const t of S1_CORE) assert(midNames.includes(t), `0002 down 后 S1 表 ${t} 应保留`);
    assertLedger(await ledgerRows(ownerMid), LEDGER_0008.slice(0, 1), '0002 down 后');
    steps.push('owner down 1 (0002_auth_rbac): S2 tables dropped + S1 tables kept + ledger has 0001 only OK');
  });

  // 再 down 一条：回滚 0001，全部表删除、账本为空
  runMigrate('down', ownerUrl, 1);
  await withOwner(ownerUrl, async (owner2) => {
    const names = await tableNames(owner2);
    for (const t of ALL_TABLES) assert(!names.includes(t), `down 后表 ${t} 应已删除`);
    const ledger2 = await owner2.query(`SELECT count(*)::int AS c FROM "${MIGRATIONS_TABLE}"`);
    assert(ledger2.rows[0]?.c === 0, 'down 后 pgmigrations 应为空');
    steps.push('owner down: all S1+S2+S3+S4+S5+S6+S7+S5-a+LIFE+S5-b+FIN+S5-c+portal+incentive tables dropped + ledger empty OK');
  });

  runMigrate('up', ownerUrl);
  await withOwner(ownerUrl, async (owner3) => {
    assertLedger(await ledgerRows(owner3), LEDGER_0019, '再次 up 后');
    assertVersions(await versionRows(owner3), VERSIONS_0019, '再次 up 后 schema_versions');
    await assertUp0019(owner3);
    steps.push('owner up (again): OK');
  });

  // 2) 迁移后授权 app 仅 DML
  await grantAppDml(ownerUrl);
  steps.push('grant app DML (SELECT/INSERT/UPDATE/DELETE + sequences USAGE) OK');

  // 3) app 角色连库冒烟 + 越权 DDL 断言 + 超时断言
  await withOwner(appUrl, async (app) => {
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
  });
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