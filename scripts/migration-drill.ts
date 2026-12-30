// 迁移/角色演练（s1-gates §2）：owner 跑 up → down → up；app 连库冒烟 + 越权 DDL 断言 + 超时断言。
// 仅针对本地/CI 临时 PG（DATABASE_URL_OWNER / DATABASE_URL_APP / DATABASE_URL_ADMIN）；不接触生产。
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { setupRolesAndDatabase, grantAppDml } from './db-setup-roles.js';

const { Client } = pg;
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

  // 1) owner up → down → up（S1 + S2 + S3 + S4 + S5 + S6 + S7 八条迁移；S3 含 0006 审批 6 类）
  const S1_CORE = ['schema_versions', 'idempotency_keys', 'outbox_events', 'audit_logs'];
  const S2_CORE = ['users', 'roles', 'permissions', 'role_permissions', 'user_roles', 'auth_sessions', 'dictionaries', 'site_settings'];
  const S3_CORE = ['approval_applications', 'approval_procurement_increase_details', 'approval_attachments', 'approval_audit_logs'];
  const S3_SIX = [
    'approval_part_replacement_details',
    'approval_part_replacement_quotations',
    'approval_scrap_disposal_details',
    'approval_loan_extension_details',
    'approval_overdue_filing_details',
    'approval_overdue_filing_parts',
    'approval_return_factory_repair_details',
  ];
  const S4_CORE = ['equipment_categories', 'departments', 'staff', 'suppliers', 'equipment', 'equipment_history'];
  const S7_CORE = ['workorders', 'workorder_history'];
  const S5_CORE = ['notices', 'notice_reads'];
  const S6_CORE = ['attachments'];
  const S5B_CORE = ['projects', 'project_milestones', 'project_weekly_reports', 'tenders', 'tender_bidders'];
  runMigrate('up', ownerUrl);
  steps.push('owner up: OK');
  const owner = await open(ownerUrl);
  try {
    const names = await tableNames(owner);
    for (const t of ['pgmigrations', ...S1_CORE, ...S2_CORE, ...S3_CORE, ...S3_SIX, ...S4_CORE, ...S7_CORE, ...S5_CORE, ...S6_CORE, ...S5B_CORE]) {
      assert(names.includes(t), `up 后缺少表 ${t}（实际：${names.join(',')}）`);
    }
    const ledger1 = await ledgerRows(owner);
    assertLedger(ledger1, ['0001_init_core', '0002_auth_rbac', '0003_approvals_sample', '0004_masterdata_equipment', '0005_workorders', '0006_approvals_six_types', '0007_notices', '0008_attachments', '0011_projects'], 'up 后');
    const versions = await versionRows(owner);
    assertVersions(versions, '0001,0002,0003,0004,0005,0006,0007,0008,0011', 'schema_versions');
    const seedCounts = await owner.query<{ roles: number; perms: number; role_perms: number; admins: number; dicts: number; settings: number; cats: number }>(
      `SELECT (SELECT count(*)::int FROM roles) AS roles, (SELECT count(*)::int FROM permissions) AS perms,
              (SELECT count(*)::int FROM role_permissions) AS role_perms,
              (SELECT count(*)::int FROM users WHERE username='admin' AND must_change_password AND is_active) AS admins,
              (SELECT count(*)::int FROM dictionaries) AS dicts, (SELECT count(*)::int FROM site_settings) AS settings,
              (SELECT count(*)::int FROM equipment_categories) AS cats`,
    );
    const sc = seedCounts.rows[0];
    assert(
      sc && sc.roles >= 4 && sc.perms >= 32 && sc.role_perms >= 88 && sc.admins === 1 && sc.dicts >= 1 && sc.settings >= 1 && sc.cats >= 5,
      `S2/S3/S4/S5/S6/S5-b 种子计数异常：${JSON.stringify(sc)}`,
    );
    steps.push('owner up: S1+S2+S3+S4+S5+S6+S7+S5-b tables + pgmigrations ledger (9) + schema_versions (0001..0008,0011) + seed counts OK');
  } finally {
    await owner.end();
  }

  // down 一条：仅回滚 0011（验证 0011.down 可逆：项目/招标 5 表删除 + project/tender 权限点移除；S1+S2+S3+S4+S5+S6+S7 表保留）
  runMigrate('down', ownerUrl, 1);
  const ownerS5B = await open(ownerUrl);
  try {
    const s5bNames = await tableNames(ownerS5B);
    for (const t of S5B_CORE) assert(!s5bNames.includes(t), `0011 down 后表 ${t} 应已删除`);
    for (const t of [...S1_CORE, ...S2_CORE, ...S3_CORE, ...S3_SIX, ...S4_CORE, ...S7_CORE, ...S5_CORE, ...S6_CORE]) assert(s5bNames.includes(t), `0011 down 后表 ${t} 应保留`);
    const ledgerS5B = await ledgerRows(ownerS5B);
    assertLedger(ledgerS5B, ['0001_init_core', '0002_auth_rbac', '0003_approvals_sample', '0004_masterdata_equipment', '0005_workorders', '0006_approvals_six_types', '0007_notices', '0008_attachments'], '0011 down 后');
    const s5bPerms = await ownerS5B.query<{ c: number }>(`SELECT count(*)::int AS c FROM permissions WHERE key LIKE 'project:%' OR key LIKE 'tender:%'`);
    assert(s5bPerms.rows[0]?.c === 0, `0011 down 后 project:*/tender:* 权限点应已删除，实际 ${s5bPerms.rows[0]?.c}`);
    const s5bCounts = await ownerS5B.query<{ perms: number; role_perms: number }>(
      `SELECT (SELECT count(*)::int FROM permissions) AS perms, (SELECT count(*)::int FROM role_permissions) AS role_perms`,
    );
    assert(s5bCounts.rows[0]?.perms === 28 && s5bCounts.rows[0]?.role_perms === 76, `0011 down 后权限计数应恢复 28/76，实际 ${JSON.stringify(s5bCounts.rows[0])}`);
    const s5bVersions = await versionRows(ownerS5B);
    assertVersions(s5bVersions, '0001,0002,0003,0004,0005,0006,0007,0008', 'schema_versions');
    steps.push('owner down 1 (0011_projects): S5-b projects/tenders 5 tables + project/tender permissions dropped + schema_versions 0011 removed + S1/S2/S3/S4/S5/S6/S7 tables kept + ledger has 0001..0008 OK');
  } finally {
    await ownerS5B.end();
  }

  // down 一条：仅回滚 0008（验证 0008.down 可逆：附件表删除 + attachment 权限点移除；S1+S2+S3+S4+S5 表保留）
  runMigrate('down', ownerUrl, 1);
  const ownerS6 = await open(ownerUrl);
  try {
    const s6Names = await tableNames(ownerS6);
    for (const t of S6_CORE) assert(!s6Names.includes(t), `0008 down 后表 ${t} 应已删除`);
    for (const t of [...S1_CORE, ...S2_CORE, ...S3_CORE, ...S3_SIX, ...S4_CORE, ...S7_CORE, ...S5_CORE]) assert(s6Names.includes(t), `0008 down 后表 ${t} 应保留`);
    const ledgerS6 = await ledgerRows(ownerS6);
    assertLedger(ledgerS6, ['0001_init_core', '0002_auth_rbac', '0003_approvals_sample', '0004_masterdata_equipment', '0005_workorders', '0006_approvals_six_types', '0007_notices'], '0008 down 后');
    const attachmentPerms = await ownerS6.query<{ c: number }>(`SELECT count(*)::int AS c FROM permissions WHERE key LIKE 'attachment:%'`);
    assert(attachmentPerms.rows[0]?.c === 0, `0008 down 后 attachment:* 权限点应已删除，实际 ${attachmentPerms.rows[0]?.c}`);
    const s6Versions = await versionRows(ownerS6);
    assertVersions(s6Versions, '0001,0002,0003,0004,0005,0006,0007', 'schema_versions');
    steps.push('owner down 1 (0008_attachments): S6 attachments table + attachment permissions dropped + schema_versions 0008 removed + S1/S2/S3/S4/S7/S5 tables kept + ledger has 0001,0002,0003,0004,0005,0006,0007 OK');
  } finally {
    await ownerS6.end();
  }

  // down 一条：仅回滚 0007（验证 0007.down 可逆：公告表删除 + notice 权限点移除；S1+S2+S3+S4 表保留）
  runMigrate('down', ownerUrl, 1);
  const ownerS5 = await open(ownerUrl);
  try {
    const s5Names = await tableNames(ownerS5);
    for (const t of S5_CORE) assert(!s5Names.includes(t), `0007 down 后表 ${t} 应已删除`);
    for (const t of [...S1_CORE, ...S2_CORE, ...S3_CORE, ...S3_SIX, ...S4_CORE, ...S7_CORE]) assert(s5Names.includes(t), `0007 down 后表 ${t} 应保留`);
    const ledgerS5 = await ledgerRows(ownerS5);
    assertLedger(ledgerS5, ['0001_init_core', '0002_auth_rbac', '0003_approvals_sample', '0004_masterdata_equipment', '0005_workorders', '0006_approvals_six_types'], '0007 down 后');
    const noticePerms = await ownerS5.query<{ c: number }>(`SELECT count(*)::int AS c FROM permissions WHERE key LIKE 'notice:%'`);
    assert(noticePerms.rows[0]?.c === 0, `0007 down 后 notice:* 权限点应已删除，实际 ${noticePerms.rows[0]?.c}`);
    const s5Versions = await versionRows(ownerS5);
    assertVersions(s5Versions, '0001,0002,0003,0004,0005,0006', 'schema_versions');
    steps.push('owner down 1 (0007_notices): S5 notices/notice_reads tables + notice permissions dropped + schema_versions 0007 removed + S1/S2/S3/S4/S7 tables kept + ledger has 0001..0004 + 0005 + 0006 OK');
  } finally {
    await ownerS5.end();
  }

  // down 一条：仅回滚 0006（验证 0006.down 可逆：7 张分型明细/子表删除 + 采购扩展列/约束删除 + type CHECK 恢复单类 + 权限计数不变；S1/S2/S3 基础表保留）
  runMigrate('down', ownerUrl, 1);
  const ownerS3b = await open(ownerUrl);
  try {
    const s3bNames = await tableNames(ownerS3b);
    for (const t of S3_SIX) assert(!s3bNames.includes(t), `0006 down 后表 ${t} 应已删除`);
    for (const t of [...S1_CORE, ...S2_CORE, ...S3_CORE, ...S7_CORE]) assert(s3bNames.includes(t), `0006 down 后表 ${t} 应保留`);
    const ledgerS3b = await ledgerRows(ownerS3b);
    assertLedger(ledgerS3b, ['0001_init_core', '0002_auth_rbac', '0003_approvals_sample', '0004_masterdata_equipment', '0005_workorders'], '0006 down 后');
    const s3bVersions = await versionRows(ownerS3b);
    assertVersions(s3bVersions, '0001,0002,0003,0004,0005', 'schema_versions');
    const extraCol = await ownerS3b.query<{ c: number }>(
      `SELECT count(*)::int AS c FROM information_schema.columns WHERE table_schema='public' AND table_name='approval_procurement_increase_details' AND column_name IN ('target_equipment_name','scene_photo','estimated_budget')`,
    );
    assert(extraCol.rows[0]?.c === 0, `0006 down 后采购扩展列应已删除，实际 ${extraCol.rows[0]?.c}`);
    const s3bPerms = await ownerS3b.query<{ perms: number; role_perms: number; approval_perms: number }>(
      `SELECT (SELECT count(*)::int FROM permissions) AS perms, (SELECT count(*)::int FROM role_permissions) AS role_perms,
              (SELECT count(*)::int FROM permissions WHERE key LIKE 'approval:%') AS approval_perms`,
    );
    assert(
      s3bPerms.rows[0]?.perms === 24 && s3bPerms.rows[0]?.role_perms === 65 && s3bPerms.rows[0]?.approval_perms === 4,
      `0006 down 后权限计数应保持 24/65（0008 的 attachment:* 与 0007 的 notice:* 已随各自 down 移除；0006 不新增权限点）且 approval:% 仍 4 条，实际 ${JSON.stringify(s3bPerms.rows[0])}`,
    );
    steps.push('owner down 1 (0006_approvals_six_types): S3-c 7 detail/child tables + procurement extra columns dropped + schema_versions 0006 removed + permissions unchanged + ledger has 0001,0002,0003,0004,0005 OK');
  } finally {
    await ownerS3b.end();
  }

  // down 一条：仅回滚 0005（验证 0005.down 可逆：工单表删除；workorder 权限点属 0002 种子保留；S1+S2+S3+S4 表保留）
  runMigrate('down', ownerUrl, 1);
  const ownerS7 = await open(ownerUrl);
  try {
    const s7Names = await tableNames(ownerS7);
    for (const t of S7_CORE) assert(!s7Names.includes(t), `0005 down 后表 ${t} 应已删除`);
    for (const t of [...S1_CORE, ...S2_CORE, ...S3_CORE, ...S4_CORE]) assert(s7Names.includes(t), `0005 down 后表 ${t} 应保留`);
    const ledgerS7 = await ledgerRows(ownerS7);
    assertLedger(ledgerS7, ['0001_init_core', '0002_auth_rbac', '0003_approvals_sample', '0004_masterdata_equipment'], '0005 down 后');
    const workorderPerms = await ownerS7.query<{ c: number }>(`SELECT count(*)::int AS c FROM permissions WHERE key LIKE 'workorder:%'`);
    assert(workorderPerms.rows[0]?.c === 3, `0005 down 后 workorder:* 权限点应保留（属 0002 种子，共 3 个），实际 ${workorderPerms.rows[0]?.c}`);
    const s7Versions = await versionRows(ownerS7);
    assertVersions(s7Versions, '0001,0002,0003,0004', 'schema_versions');
    steps.push('owner down 1 (0005_workorders): S7 workorders/workorder_history tables dropped + workorder permissions kept (0002 seed) + schema_versions 0005 removed + S1/S2/S3/S4 tables kept + ledger has 0001..0004 OK');
  } finally {
    await ownerS7.end();
  }

  // down 一条：仅回滚 0004（验证 0004.down 可逆：基础档案/设备表删除 + master 权限点移除 + dictionaries.version 移除；S1+S2+S3 表保留）
  runMigrate('down', ownerUrl, 1);
  const ownerS4 = await open(ownerUrl);
  try {
    const s4Names = await tableNames(ownerS4);
    for (const t of S4_CORE) assert(!s4Names.includes(t), `0004 down 后表 ${t} 应已删除`);
    for (const t of [...S1_CORE, ...S2_CORE, ...S3_CORE]) assert(s4Names.includes(t), `0004 down 后表 ${t} 应保留`);
    const ledgerS4 = await ledgerRows(ownerS4);
    assertLedger(ledgerS4, ['0001_init_core', '0002_auth_rbac', '0003_approvals_sample'], '0004 down 后');
    const masterPerms = await ownerS4.query<{ c: number }>(`SELECT count(*)::int AS c FROM permissions WHERE key LIKE 'master:%'`);
    assert(masterPerms.rows[0]?.c === 0, `0004 down 后 master:* 权限点应已删除，实际 ${masterPerms.rows[0]?.c}`);
    const dictVersion = await ownerS4.query<{ c: number }>(
      `SELECT count(*)::int AS c FROM information_schema.columns WHERE table_schema='public' AND table_name='dictionaries' AND column_name='version'`,
    );
    assert(dictVersion.rows[0]?.c === 0, '0004 down 后 dictionaries.version 列应已移除');
    steps.push('owner down 1 (0004_masterdata_equipment): S4 master-data/equipment tables + master permissions dropped + dictionaries.version removed + S1/S2/S3 tables kept + ledger has 0001,0002,0003 OK');
  } finally {
    await ownerS4.end();
  }

  // down 一条：仅回滚 0003（验证 0003.down 可逆：审批表删除 + 审批权限点移除；S1+S2 表保留）
  runMigrate('down', ownerUrl, 1);
  const ownerS3 = await open(ownerUrl);
  try {
    const s3Names = await tableNames(ownerS3);
    for (const t of S3_CORE) assert(!s3Names.includes(t), `0003 down 后表 ${t} 应已删除`);
    for (const t of [...S1_CORE, ...S2_CORE]) assert(s3Names.includes(t), `0003 down 后表 ${t} 应保留`);
    const ledgerS3 = await ledgerRows(ownerS3);
    assertLedger(ledgerS3, ['0001_init_core', '0002_auth_rbac'], '0003 down 后');
    const approvalPerms = await ownerS3.query<{ c: number }>(`SELECT count(*)::int AS c FROM permissions WHERE key LIKE 'approval:%'`);
    assert(approvalPerms.rows[0]?.c === 0, `0003 down 后 approval:* 权限点应已删除，实际 ${approvalPerms.rows[0]?.c}`);
    steps.push('owner down 1 (0003_approvals_sample): S3 approval tables + approval permissions dropped + S1/S2 tables kept + ledger has 0001,0002 OK');
  } finally {
    await ownerS3.end();
  }

  // down 一条：仅回滚 0002（验证 0002.down 可逆、S1 表保留、种子随表删除）
  runMigrate('down', ownerUrl, 1);
  const ownerMid = await open(ownerUrl);
  try {
    const midNames = await tableNames(ownerMid);
    for (const t of S2_CORE) assert(!midNames.includes(t), `0002 down 后表 ${t} 应已删除`);
    for (const t of S1_CORE) assert(midNames.includes(t), `0002 down 后 S1 表 ${t} 应保留`);
    const ledgerMid = await ledgerRows(ownerMid);
    assertLedger(ledgerMid, ['0001_init_core'], '0002 down 后');
    steps.push('owner down 1 (0002_auth_rbac): S2 tables dropped + S1 tables kept + ledger has 0001 only OK');
  } finally {
    await ownerMid.end();
  }

  // 再 down 一条：回滚 0001，全部表删除、账本为空
  runMigrate('down', ownerUrl, 1);
  const owner2 = await open(ownerUrl);
  try {
    const names = await tableNames(owner2);
    for (const t of [...S1_CORE, ...S2_CORE, ...S3_CORE, ...S3_SIX, ...S4_CORE, ...S7_CORE, ...S5_CORE, ...S5B_CORE]) {
      assert(!names.includes(t), `down 后表 ${t} 应已删除`);
    }
    const ledger2 = await owner2.query(`SELECT count(*)::int AS c FROM "${MIGRATIONS_TABLE}"`);
    assert(ledger2.rows[0]?.c === 0, 'down 后 pgmigrations 应为空');
    steps.push('owner down: all S1+S2+S3+S4+S5+S6+S7+S5-b tables dropped + ledger empty OK');
  } finally {
    await owner2.end();
  }

  runMigrate('up', ownerUrl);
  const owner3 = await open(ownerUrl);
  try {
    const ledger3 = await ledgerRows(owner3);
    assertLedger(ledger3, ['0001_init_core', '0002_auth_rbac', '0003_approvals_sample', '0004_masterdata_equipment', '0005_workorders', '0006_approvals_six_types', '0007_notices', '0008_attachments', '0011_projects'], '再次 up 后');
    steps.push('owner up (again): OK');
  } finally {
    await owner3.end();
  }

  // 2) 迁移后授权 app 仅 DML
  await grantAppDml(ownerUrl);
  steps.push('grant app DML (SELECT/INSERT/UPDATE/DELETE + sequences USAGE) OK');

  // 3) app 角色连库冒烟 + 越权 DDL 断言 + 超时断言
  const app = await open(appUrl);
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
