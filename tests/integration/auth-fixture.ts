/**
 * 集成测试共享夹具（auth/rbac/audit）：真实 PG（app 角色）+ 真实 AuthService/RbacService + buildApp。
 * 账号：it_admin / it_auditor / it_engineer / it_viewer（密码 Test#Passw0rd!2026，must_change_password=false）。
 * 清理：删除夹具账号的会话/角色/用户/审计/outbox 与测试期间改动的角色权限，恢复种子状态。
 */
import { expect } from 'vitest';
import pg from 'pg';
import { buildApp } from '../../server/app.js';
import type { AppInstance } from '../../server/shared/types.js';
import { loadEnv } from '../../server/config/env.js';
import { createLogger } from '../../server/shared/logger.js';
import { AuthService } from '../../server/modules/auth/service.js';
import { hashPassword } from '../../server/modules/auth/password.js';
import { SESSION_COOKIE } from '../../server/modules/auth/constants.js';
import { ROLE_PERMISSION_SEED, ROLE_CODES } from '../../server/shared/rbac.js';
import type { ObjectStorageAdapter } from '../../server/adapters/minio/index.js';

export const TEST_PASSWORD = 'Test#Passw0rd!2026';
export const TEST_USERS = [
  { id: 'USR-T-ADMIN', username: 'it_admin', role: 'admin' },
  { id: 'USR-T-AUD', username: 'it_auditor', role: 'auditor' },
  { id: 'USR-T-ENG', username: 'it_engineer', role: 'engineer' },
  { id: 'USR-T-VIEW', username: 'it_viewer', role: 'viewer' },
] as const;
export const TEST_IDS = TEST_USERS.map((u) => u.id);

let cachedHash: string | null = null;

export async function getTestHash(): Promise<string> {
  if (!cachedHash) cachedHash = await hashPassword(TEST_PASSWORD);
  return cachedHash;
}

export const IT_ENV_SOURCE: Record<string, string | undefined> = {
  ...process.env,
  APP_ENV: 'test',
  APP_DOCS_ENABLED: 'true',
  LOG_LEVEL: 'silent',
  RATE_LIMIT_MAX: '5000',
  AUTH_LOCKOUT_MAX_FAILURES: '5',
  AUTH_LOCKOUT_MS: '900000',
  AUTH_LOCKOUT_WINDOW_MS: '900000',
  // 集成测试批量登录/矩阵探针共用同一进程，放宽登录路由级限流（默认 10/min 由专门用例以独立小阈值覆盖）
  AUTH_LOGIN_RATE_LIMIT_MAX: '10000',
};

export const IT_ENV = loadEnv(IT_ENV_SOURCE);

export interface TestHarness {
  readonly pool: pg.Pool;
  readonly app: AppInstance;
  close(): Promise<void>;
}

export async function cleanupTestData(pool: pg.Pool): Promise<void> {
  // 财务（S5-b）：先清子表（折旧明细/合同变更/发票）再清主表（contracts → projects SET NULL；invoices → contracts SET NULL；fixed_assets.equipment_id → equipment SET NULL；created_by → users RESTRICT）
  // P7-D：先清固定资产台账 7 张子表（对 finance_fixed_assets 为 RESTRICT / SET NULL），再清 finance_fixed_assets，避免上次中断残留阻塞
  await pool.query('DELETE FROM finance_fixed_asset_inventory_items');
  await pool.query('DELETE FROM finance_fixed_asset_inventories');
  await pool.query('DELETE FROM finance_fixed_asset_changes');
  await pool.query('DELETE FROM finance_fixed_asset_history');
  await pool.query('DELETE FROM finance_fixed_asset_import_rows');
  await pool.query('DELETE FROM finance_fixed_asset_import_batches');
  await pool.query('DELETE FROM finance_fixed_asset_reconciliations');
  await pool.query('DELETE FROM finance_depreciation_entries');
  await pool.query('DELETE FROM finance_contract_changes');
  await pool.query('DELETE FROM finance_invoices');
  await pool.query('DELETE FROM finance_contracts');
  await pool.query('DELETE FROM finance_fixed_assets');
  await pool.query('DELETE FROM finance_budgets');
  // 项目台账/招标（S5-b）：先清子表（周报/里程碑/投标人）再清主表（projects.equipment_id → equipment RESTRICT、created_by → users RESTRICT；tenders.project_id → projects SET NULL）
  await pool.query('DELETE FROM tender_bidders');
  await pool.query('DELETE FROM tenders');
  await pool.query('DELETE FROM project_weekly_reports');
  await pool.query('DELETE FROM project_milestones');
  await pool.query('DELETE FROM projects');
  // 门户与供应商协同（S5 P1 portal）：先清门户子表与协同档案（多表 FK 对 users/suppliers 为 RESTRICT；保留默认联系渠道种子）
  await pool.query('DELETE FROM portal_feedback');
  await pool.query('DELETE FROM portal_messages');
  await pool.query('DELETE FROM portal_invoices');
  await pool.query('DELETE FROM portal_contracts');
  await pool.query('DELETE FROM portal_orders');
  await pool.query('DELETE FROM portal_supplier_qualifications');
  await pool.query('DELETE FROM portal_supplier_accounts');
  await pool.query('DELETE FROM portal_supplier_profiles');
  await pool.query(`DELETE FROM portal_contact_channels WHERE id <> 'PCH-DEFAULT0001'`);
  await pool.query('DELETE FROM portal_announcements');
  await pool.query('DELETE FROM portal_public_contents');
  // 报修积分（S5 P1 repair-incentive）：先清流水/兑换/商品/账户/规则（对 users/departments 为 RESTRICT；ledger.redemption_id/rule_id SET NULL）
  await pool.query('DELETE FROM incentive_ledger');
  await pool.query('DELETE FROM incentive_redemptions');
  await pool.query('DELETE FROM incentive_rewards');
  await pool.query('DELETE FROM incentive_accounts');
  await pool.query('DELETE FROM incentive_point_rules');
  // 工单（S3-b）：先清流转历史再清工单（workorders.equipment_id → equipment RESTRICT、reporter_id/assigned_to → users RESTRICT）
  await pool.query('DELETE FROM workorder_history');
  await pool.query('DELETE FROM workorders');
  // 巡检/风险待办（S5-a）：先清流转日志/风险/任务项/任务/计划项/计划（equipment/users/departments 均为 RESTRICT）
  await pool.query('DELETE FROM inspection_risk_logs');
  await pool.query('DELETE FROM inspection_risks');
  await pool.query('DELETE FROM inspection_task_items');
  await pool.query('DELETE FROM inspection_tasks');
  await pool.query('DELETE FROM inspection_plan_items');
  await pool.query('DELETE FROM inspection_plans');
  // 设备全生命周期（S5-a lifecycle）：先清子表（备件流水/库存、借用事件、报废处置、校准、强检、维保记录）再清主表（equipment/users/departments/suppliers 均为 RESTRICT）
  await pool.query('DELETE FROM lifecycle_spare_part_movements');
  await pool.query('DELETE FROM lifecycle_spare_part_stock');
  await pool.query('DELETE FROM lifecycle_spare_parts');
  await pool.query('DELETE FROM lifecycle_loan_events');
  await pool.query('DELETE FROM lifecycle_loans');
  await pool.query('DELETE FROM lifecycle_scrap_disposals');
  await pool.query('DELETE FROM lifecycle_scrap_requests');
  await pool.query('DELETE FROM lifecycle_calibration_records');
  await pool.query('DELETE FROM lifecycle_measuring_instruments');
  await pool.query('DELETE FROM lifecycle_mandatory_inspections');
  await pool.query('DELETE FROM lifecycle_maintenance_records');
  await pool.query('DELETE FROM lifecycle_maintenance_plans');
  // 设备台账/履历（S3-a，0016 改名）：先清履历再清设备（履历对设备 CASCADE，对 users RESTRICT）
  const equipmentIds = 'SELECT id FROM medical_equipment';
  await pool.query(`DELETE FROM medical_equipment_history WHERE medical_equipment_id IN (${equipmentIds})`);
  await pool.query('DELETE FROM medical_equipment');
  // 医械入库批次（P6）：设备清完后再清批次（medical_equipment.intake_batch_id ON DELETE SET NULL；批次对 users/departments/suppliers RESTRICT）
  await pool.query('DELETE FROM medical_equipment_intake_batches');
  // 非医设备台账（P3，0016）：先清子表（盘点明细→盘点单、变动单、履历→设备→入库批次；对 departments/suppliers/users/staff 为 RESTRICT）
  await pool.query('DELETE FROM non_medical_equipment_inventory_items');
  await pool.query('DELETE FROM non_medical_equipment_inventories');
  await pool.query('DELETE FROM non_medical_equipment_changes');
  await pool.query('DELETE FROM non_medical_equipment_history');
  await pool.query('DELETE FROM non_medical_equipment');
  await pool.query('DELETE FROM non_medical_equipment_intake_batches');
  // 阳光议价（S5-c）：先清议价子表与议价（对 users/suppliers 为 RESTRICT；日志/轮次/报价等 CASCADE）
  await pool.query('DELETE FROM negotiation_recordings');
  await pool.query('DELETE FROM negotiation_signoffs');
  await pool.query('DELETE FROM negotiation_participants');
  await pool.query('DELETE FROM negotiation_logs');
  await pool.query('DELETE FROM negotiation_quotes');
  await pool.query('DELETE FROM negotiation_rounds');
  await pool.query('DELETE FROM negotiations');
  // 终端台账（P4 terminal-devices-ledger，0016 terminal_* 7 表）：先清盘点明细/盘点单/变动单/设备履历/设备/批次（users/departments/suppliers/staff 均为 RESTRICT）
  await pool.query('DELETE FROM terminal_inventory_items');
  await pool.query('DELETE FROM terminal_inventories');
  await pool.query('DELETE FROM terminal_changes');
  await pool.query('DELETE FROM terminal_devices_history');
  await pool.query('DELETE FROM terminal_devices');
  await pool.query('DELETE FROM terminal_intake_batches');
  // 基础档案测试数据（S3-a）：按 FK 顺序清理（staff.department_id → departments），保留种子字典与种子设备分类
  await pool.query('DELETE FROM staff');
  await pool.query('DELETE FROM suppliers');
  await pool.query('DELETE FROM departments');
  await pool.query(`DELETE FROM asset_categories WHERE id NOT IN ('imaging','life_support','lab','treatment','other','nm_hvac','nm_power','nm_elevator','nm_water','nm_office','nm_other','term_desktop','term_laptop','term_printer','term_pda','term_network','term_other')`);
  await pool.query(`DELETE FROM dictionaries WHERE NOT ((category = 'device_category' AND code IN ('imaging','life_support','lab','treatment','other')))`);
  // 审批测试数据（S2-b）：先清审批子表与审批申请（对 users 为 RESTRICT），再清会话/用户
  const roleCodes = Object.keys(ROLE_PERMISSION_SEED);
  const approvalIds = 'SELECT id FROM approval_applications WHERE applicant_id = ANY($1::text[])';
  // 通用附件测试数据（S3-e）：先清附件（uploaded_by 对 users 为 RESTRICT），再清会话/用户
  await pool.query('DELETE FROM attachments');
  // 通知公告测试数据（S3-d）：先清已读关系再清公告（notices.created_by / notice_reads.user_id 对 users 为 RESTRICT）
  await pool.query('DELETE FROM notice_reads');
  await pool.query('DELETE FROM notices');
  await pool.query(
    `DELETE FROM audit_logs WHERE actor_id = ANY($1::text[]) OR entity_id = ANY($1::text[]) OR entity_id IN (SELECT id FROM auth_sessions WHERE user_id = ANY($1::text[])) OR entity_id IN (${approvalIds}) OR entity IN ('equipment','medical_equipment_batch') OR entity = 'workorder' OR entity = 'notice' OR entity = 'attachment' OR entity LIKE 'portal_%' OR entity IN ('inspection_plan','inspection_task','inspection_risk','project','project_milestone','project_weekly_report','tender','tender_bidder') OR entity IN ('department','staff','supplier','dictionary','equipment_category') OR entity IN ('negotiation','negotiation_quote','negotiation_round','negotiation_signoff','negotiation_participant','negotiation_recording') OR entity IN ('finance_contract','finance_contract_change','finance_invoice','finance_budget','finance_fixed_asset','finance_depreciation_entry') OR entity LIKE 'lifecycle_%' OR entity LIKE 'incentive_%' OR entity LIKE 'terminal%' OR entity LIKE 'non_medical_equipment%'`,
    [TEST_IDS],
  );
  await pool.query(
    `DELETE FROM outbox_events WHERE entity_id = ANY($1::text[]) OR entity_id IN (SELECT id FROM auth_sessions WHERE user_id = ANY($1::text[])) OR (entity = 'role' AND entity_id = ANY($2::text[])) OR entity_id IN (${approvalIds}) OR entity IN ('equipment','medical_equipment_batch') OR entity = 'workorder' OR entity = 'notice' OR entity = 'attachment' OR entity LIKE 'portal_%' OR entity IN ('inspection_plan','inspection_task','inspection_risk','project','project_milestone','project_weekly_report','tender','tender_bidder') OR entity IN ('department','staff','supplier','dictionary','equipment_category') OR entity IN ('negotiation','negotiation_quote','negotiation_round','negotiation_signoff','negotiation_participant','negotiation_recording') OR entity IN ('finance_contract','finance_contract_change','finance_invoice','finance_budget','finance_fixed_asset','finance_depreciation_entry') OR entity LIKE 'lifecycle_%' OR entity LIKE 'incentive_%' OR entity LIKE 'terminal%' OR entity LIKE 'non_medical_equipment%'`,
    [TEST_IDS, roleCodes],
  );
  await pool.query(`DELETE FROM idempotency_keys WHERE command LIKE 'approvals.%' OR command LIKE 'master.%' OR command LIKE 'equipment.%' OR command LIKE 'medical_equipment_batch.%' OR command LIKE 'workorders.%' OR command LIKE 'notices.%' OR command LIKE 'attachments.%' OR command LIKE 'inspections.%' OR command LIKE 'projects.%' OR command LIKE 'tenders.%' OR command LIKE 'negotiations.%' OR command LIKE 'portal.%' OR command LIKE 'finance.%' OR command LIKE 'fixed_asset.%' OR command LIKE 'lifecycle.%' OR command LIKE 'incentive.%' OR command LIKE 'terminal%' OR command LIKE 'non_medical_equipment.%'`);
  await pool.query(`DELETE FROM approval_audit_logs WHERE application_id IN (${approvalIds})`, [TEST_IDS]);
  await pool.query(`DELETE FROM approval_attachments WHERE application_id IN (${approvalIds})`, [TEST_IDS]);
  // S3-c 6 类：先清两张关系型子表，再清 5 张新增分型明细表与采购明细表
  await pool.query(`DELETE FROM approval_part_replacement_quotations WHERE application_id IN (${approvalIds})`, [TEST_IDS]);
  await pool.query(`DELETE FROM approval_overdue_filing_parts WHERE application_id IN (${approvalIds})`, [TEST_IDS]);
  await pool.query(`DELETE FROM approval_part_replacement_details WHERE application_id IN (${approvalIds})`, [TEST_IDS]);
  await pool.query(`DELETE FROM approval_scrap_disposal_details WHERE application_id IN (${approvalIds})`, [TEST_IDS]);
  await pool.query(`DELETE FROM approval_loan_extension_details WHERE application_id IN (${approvalIds})`, [TEST_IDS]);
  await pool.query(`DELETE FROM approval_overdue_filing_details WHERE application_id IN (${approvalIds})`, [TEST_IDS]);
  await pool.query(`DELETE FROM approval_return_factory_repair_details WHERE application_id IN (${approvalIds})`, [TEST_IDS]);
  await pool.query(`DELETE FROM approval_procurement_increase_details WHERE application_id IN (${approvalIds})`, [TEST_IDS]);
  await pool.query('DELETE FROM approval_applications WHERE applicant_id = ANY($1::text[])', [TEST_IDS]);
  await pool.query('DELETE FROM auth_sessions WHERE user_id = ANY($1::text[])', [TEST_IDS]);
  await pool.query('DELETE FROM user_roles WHERE user_id = ANY($1::text[])', [TEST_IDS]);
  await pool.query('DELETE FROM users WHERE id = ANY($1::text[])', [TEST_IDS]);
  // 恢复种子角色权限（测试可能临时改动角色权限点）
  for (const role of Object.keys(ROLE_PERMISSION_SEED) as Array<keyof typeof ROLE_PERMISSION_SEED>) {
    await pool.query('DELETE FROM role_permissions WHERE role_code = $1', [role]);
    for (const key of ROLE_PERMISSION_SEED[role]) {
      await pool.query('INSERT INTO role_permissions (role_code, permission_key) VALUES ($1, $2) ON CONFLICT DO NOTHING', [role, key]);
    }
  }
}

export async function seedTestUsers(pool: pg.Pool): Promise<void> {
  const hash = await getTestHash();
  await cleanupTestData(pool);
  for (const u of TEST_USERS) {
    await pool.query(
      `INSERT INTO users (id, username, display_name, password_hash, must_change_password, is_active) VALUES ($1, $2, $3, $4, false, true)`,
      [u.id, u.username, u.username, hash],
    );
    await pool.query('INSERT INTO user_roles (user_id, role_code) VALUES ($1, $2)', [u.id, u.role]);
  }
}

export interface HarnessOptions {
  /** 注入附件存储适配器（默认不注入：走 env.MINIO_*，未配置时附件接口 503）。 */
  readonly storage?: ObjectStorageAdapter;
  /** 覆盖测试环境变量（如小阈值限流/锁定；在 IT_ENV_SOURCE 基础上合并）。 */
  readonly env?: Record<string, string>;
}

export async function createHarness(opts: HarnessOptions = {}): Promise<TestHarness> {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL as string, max: 8 });
  await seedTestUsers(pool);
  const env = opts.env ? loadEnv({ ...IT_ENV_SOURCE, ...opts.env }) : IT_ENV;
  const authService = new AuthService({ pool, env });
  const app = await buildApp({ env, logger: createLogger({ level: 'silent' }), pool, authService, ...(opts.storage ? { storage: opts.storage } : {}) });
  app.decorate('pg', pool);
  await app.ready();
  return {
    pool,
    app,
    async close() {
      await app.close();
      await cleanupTestData(pool);
      await pool.end();
    },
  };
}

export interface LoginOptions {
  readonly password?: string;
  readonly origin?: string;
  readonly ip?: string;
}

export interface LoginOutcome {
  readonly statusCode: number;
  readonly token: string;
  readonly setCookie: string;
  readonly body: Record<string, unknown>;
}

export async function rawLogin(app: AppInstance, username: string, opts: LoginOptions = {}): Promise<LoginOutcome> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v2/auth/login',
    headers: { 'x-requested-with': 'XMLHttpRequest', origin: opts.origin ?? 'http://localhost:80' },
    payload: { username, password: opts.password ?? TEST_PASSWORD },
    ...(opts.ip ? { remoteAddress: opts.ip } : {}),
  });
  const setCookie = res.headers['set-cookie'];
  const raw = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  const m = /session=([^;]+)/.exec(String(raw ?? ''));
  return { statusCode: res.statusCode, token: m?.[1] ?? '', setCookie: String(raw ?? ''), body: res.json() as Record<string, unknown> };
}

export async function login(app: AppInstance, username: string, opts: LoginOptions = {}): Promise<string> {
  const out = await rawLogin(app, username, opts);
  expect(out.statusCode, `login ${username}: ${JSON.stringify(out.body)}`).toBe(200);
  expect(out.token, 'login 响应缺少 session Cookie').not.toBe('');
  return out.token;
}

export function authHeaders(token: string, extra: Record<string, string> = {}): Record<string, string> {
  return { cookie: `${SESSION_COOKIE}=${token}`, 'x-requested-with': 'XMLHttpRequest', origin: 'http://localhost:80', ...extra };
}

export function sessionCookie(token: string): Record<string, string> {
  return { cookie: `${SESSION_COOKIE}=${token}` };
}

export async function auditCount(pool: pg.Pool, where: string, params: unknown[]): Promise<number> {
  const res = await pool.query<{ c: string }>(`SELECT count(*)::text AS c FROM audit_logs WHERE ${where}`, params);
  return Number(res.rows[0]?.c ?? 0);
}

export async function outboxCount(pool: pg.Pool, where: string, params: unknown[]): Promise<number> {
  const res = await pool.query<{ c: string }>(`SELECT count(*)::text AS c FROM outbox_events WHERE ${where}`, params);
  return Number(res.rows[0]?.c ?? 0);
}

export { ROLE_CODES };
