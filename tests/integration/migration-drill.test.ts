import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { runDrill } from '../../scripts/migration-drill.js';

const ownerUrl = process.env.DATABASE_URL_OWNER as string;
const appUrl = process.env.DATABASE_URL as string;
const adminUrl = process.env.DATABASE_URL_ADMIN;
const dbName = process.env.APP_DB_NAME;

const ALL_TABLES = ['pgmigrations', 'schema_versions', 'idempotency_keys', 'outbox_events', 'audit_logs', 'users', 'roles', 'permissions', 'role_permissions', 'user_roles', 'auth_sessions', 'dictionaries', 'site_settings', 'approval_applications', 'approval_procurement_increase_details', 'approval_attachments', 'approval_audit_logs', 'approval_part_replacement_details', 'approval_part_replacement_quotations', 'approval_scrap_disposal_details', 'approval_loan_extension_details', 'approval_overdue_filing_details', 'approval_overdue_filing_parts', 'approval_return_factory_repair_details', 'asset_categories', 'departments', 'staff', 'suppliers', 'medical_equipment', 'medical_equipment_history', 'medical_equipment_intake_batches', 'non_medical_equipment', 'non_medical_equipment_history', 'non_medical_equipment_intake_batches', 'non_medical_equipment_changes', 'non_medical_equipment_inventories', 'non_medical_equipment_inventory_items', 'terminal_devices', 'terminal_devices_history', 'terminal_intake_batches', 'terminal_changes', 'terminal_inventories', 'terminal_inventory_items', 'finance_fixed_asset_history', 'finance_fixed_asset_changes', 'finance_fixed_asset_inventories', 'finance_fixed_asset_inventory_items', 'finance_fixed_asset_import_batches', 'finance_fixed_asset_import_rows', 'finance_fixed_asset_reconciliations', 'workorders', 'workorder_history', 'notices', 'notice_reads', 'attachments', 'inspection_plans', 'inspection_plan_items', 'inspection_tasks', 'inspection_task_items', 'inspection_risks', 'inspection_risk_logs', 'lifecycle_maintenance_plans', 'lifecycle_maintenance_records', 'lifecycle_mandatory_inspections', 'lifecycle_measuring_instruments', 'lifecycle_calibration_records', 'lifecycle_scrap_requests', 'lifecycle_scrap_disposals', 'lifecycle_loans', 'lifecycle_loan_events', 'lifecycle_spare_parts', 'lifecycle_spare_part_stock', 'lifecycle_spare_part_movements', 'projects', 'project_milestones', 'project_weekly_reports', 'tenders', 'tender_bidders', 'finance_contracts', 'finance_contract_changes', 'finance_invoices', 'finance_budgets', 'finance_fixed_assets', 'finance_depreciation_entries', 'negotiations', 'negotiation_rounds', 'negotiation_quotes', 'negotiation_logs', 'negotiation_signoffs', 'negotiation_participants', 'negotiation_recordings', 'portal_public_contents', 'portal_announcements', 'portal_contact_channels', 'portal_supplier_profiles', 'portal_supplier_accounts', 'portal_supplier_qualifications', 'portal_orders', 'portal_contracts', 'portal_invoices', 'portal_messages', 'portal_feedback', 'incentive_point_rules', 'incentive_accounts', 'incentive_rewards', 'incentive_redemptions', 'incentive_ledger'];
const FK_COLS = ['role_permissions.role_code', 'role_permissions.permission_key', 'user_roles.user_id', 'user_roles.role_code', 'auth_sessions.user_id', 'auth_sessions.rotated_from', 'approval_applications.applicant_id', 'approval_procurement_increase_details.application_id', 'approval_attachments.application_id', 'approval_attachments.uploaded_by', 'approval_audit_logs.application_id', 'approval_audit_logs.operator_id', 'approval_part_replacement_details.application_id', 'approval_part_replacement_quotations.application_id', 'approval_scrap_disposal_details.application_id', 'approval_loan_extension_details.application_id', 'approval_overdue_filing_details.application_id', 'approval_overdue_filing_parts.application_id', 'approval_return_factory_repair_details.application_id', 'workorders.equipment_id', 'workorders.reporter_id', 'workorders.assigned_to', 'workorder_history.workorder_id', 'workorder_history.operator_id', 'staff.department_id', 'medical_equipment.category_id', 'medical_equipment.department_id', 'medical_equipment.supplier_id', 'medical_equipment.responsible_staff_id', 'medical_equipment.intake_batch_id', 'medical_equipment_history.medical_equipment_id', 'medical_equipment_history.operator_id', 'medical_equipment_intake_batches.supplier_id', 'medical_equipment_intake_batches.department_id', 'medical_equipment_intake_batches.created_by', 'non_medical_equipment.category_id', 'non_medical_equipment.department_id', 'non_medical_equipment.supplier_id', 'non_medical_equipment.responsible_staff_id', 'non_medical_equipment.intake_batch_id', 'non_medical_equipment_history.non_medical_equipment_id', 'non_medical_equipment_history.operator_id', 'non_medical_equipment_intake_batches.supplier_id', 'non_medical_equipment_intake_batches.department_id', 'non_medical_equipment_intake_batches.created_by', 'non_medical_equipment_changes.equipment_id', 'non_medical_equipment_changes.from_department_id', 'non_medical_equipment_changes.to_department_id', 'non_medical_equipment_changes.from_staff_id', 'non_medical_equipment_changes.to_staff_id', 'non_medical_equipment_changes.requested_by', 'non_medical_equipment_changes.decided_by', 'non_medical_equipment_inventories.department_id', 'non_medical_equipment_inventories.started_by', 'non_medical_equipment_inventories.completed_by', 'non_medical_equipment_inventory_items.inventory_id', 'non_medical_equipment_inventory_items.equipment_id', 'non_medical_equipment_inventory_items.expected_department_id', 'non_medical_equipment_inventory_items.checked_by', 'terminal_devices.category_id', 'terminal_devices.department_id', 'terminal_devices.supplier_id', 'terminal_devices.responsible_staff_id', 'terminal_devices.intake_batch_id', 'terminal_devices_history.terminal_device_id', 'terminal_devices_history.operator_id', 'terminal_intake_batches.supplier_id', 'terminal_intake_batches.department_id', 'terminal_intake_batches.created_by', 'terminal_changes.device_id', 'terminal_changes.from_department_id', 'terminal_changes.to_department_id', 'terminal_changes.from_staff_id', 'terminal_changes.to_staff_id', 'terminal_changes.requested_by', 'terminal_changes.decided_by', 'terminal_inventories.department_id', 'terminal_inventories.started_by', 'terminal_inventories.completed_by', 'terminal_inventory_items.inventory_id', 'terminal_inventory_items.device_id', 'terminal_inventory_items.expected_department_id', 'terminal_inventory_items.checked_by', 'finance_fixed_asset_history.asset_id', 'finance_fixed_asset_history.operator_id', 'finance_fixed_asset_changes.asset_id', 'finance_fixed_asset_changes.target_asset_id', 'finance_fixed_asset_changes.requested_by', 'finance_fixed_asset_changes.decided_by', 'finance_fixed_asset_inventories.started_by', 'finance_fixed_asset_inventories.completed_by', 'finance_fixed_asset_inventory_items.inventory_id', 'finance_fixed_asset_inventory_items.asset_id', 'finance_fixed_asset_inventory_items.checked_by', 'finance_fixed_asset_import_batches.created_by', 'finance_fixed_asset_import_rows.batch_id', 'finance_fixed_asset_import_rows.matched_asset_id', 'finance_fixed_asset_import_rows.created_asset_id', 'finance_fixed_asset_reconciliations.created_by', 'finance_fixed_asset_reconciliations.closed_by', 'notices.created_by', 'notice_reads.notice_id', 'notice_reads.user_id', 'attachments.uploaded_by', 'inspection_plans.equipment_id', 'inspection_plans.department_id', 'inspection_plans.created_by', 'inspection_plan_items.plan_id', 'inspection_tasks.plan_id', 'inspection_tasks.equipment_id', 'inspection_tasks.assignee_id', 'inspection_task_items.task_id', 'inspection_risks.task_id', 'inspection_risks.equipment_id', 'inspection_risks.assignee_id', 'inspection_risks.created_by', 'inspection_risk_logs.risk_id', 'inspection_risk_logs.operator_id', 'lifecycle_maintenance_plans.equipment_id', 'lifecycle_maintenance_plans.supplier_id', 'lifecycle_maintenance_plans.created_by', 'lifecycle_maintenance_records.plan_id', 'lifecycle_maintenance_records.equipment_id', 'lifecycle_maintenance_records.created_by', 'lifecycle_mandatory_inspections.equipment_id', 'lifecycle_mandatory_inspections.created_by', 'lifecycle_measuring_instruments.equipment_id', 'lifecycle_measuring_instruments.department_id', 'lifecycle_measuring_instruments.created_by', 'lifecycle_calibration_records.instrument_id', 'lifecycle_calibration_records.calibrated_by', 'lifecycle_scrap_requests.equipment_id', 'lifecycle_scrap_requests.decided_by', 'lifecycle_scrap_requests.created_by', 'lifecycle_scrap_disposals.scrap_request_id', 'lifecycle_scrap_disposals.handled_by', 'lifecycle_loans.equipment_id', 'lifecycle_loans.from_department_id', 'lifecycle_loans.to_department_id', 'lifecycle_loans.created_by', 'lifecycle_loan_events.loan_id', 'lifecycle_loan_events.operator_id', 'lifecycle_spare_parts.created_by', 'lifecycle_spare_part_stock.part_id', 'lifecycle_spare_part_movements.part_id', 'lifecycle_spare_part_movements.operator_id', 'projects.equipment_id', 'projects.created_by', 'project_milestones.project_id', 'project_weekly_reports.project_id', 'project_weekly_reports.reported_by', 'tenders.project_id', 'tenders.created_by', 'tender_bidders.tender_id', 'finance_contracts.project_id', 'finance_contracts.created_by', 'finance_contract_changes.contract_id', 'finance_contract_changes.created_by', 'finance_invoices.contract_id', 'finance_invoices.verified_by', 'finance_invoices.created_by', 'finance_budgets.project_id', 'finance_budgets.created_by', 'finance_fixed_assets.equipment_id', 'finance_fixed_assets.created_by', 'finance_depreciation_entries.asset_id', 'finance_depreciation_entries.created_by', 'negotiations.host_id', 'negotiation_rounds.negotiation_id', 'negotiation_rounds.opened_by', 'negotiation_rounds.closed_by', 'negotiation_quotes.negotiation_id', 'negotiation_quotes.round_id', 'negotiation_quotes.supplier_id', 'negotiation_quotes.submitted_by', 'negotiation_quotes.returned_by', 'negotiation_logs.negotiation_id', 'negotiation_logs.actor_id', 'negotiation_signoffs.negotiation_id', 'negotiation_signoffs.signer_id', 'negotiation_participants.negotiation_id', 'negotiation_participants.user_id', 'negotiation_participants.supplier_id', 'negotiation_participants.admitted_by', 'negotiation_recordings.negotiation_id', 'negotiation_recordings.started_by', 'portal_supplier_profiles.supplier_id', 'portal_supplier_accounts.user_id', 'portal_supplier_accounts.supplier_id', 'portal_supplier_qualifications.supplier_id', 'portal_orders.supplier_id', 'portal_orders.created_by', 'portal_contracts.supplier_id', 'portal_contracts.created_by', 'portal_invoices.supplier_id', 'portal_invoices.order_id', 'portal_invoices.created_by', 'portal_messages.supplier_id', 'portal_messages.parent_id', 'portal_feedback.supplier_id', 'portal_contact_channels.created_by', 'incentive_point_rules.created_by', 'incentive_point_rules.updated_by', 'incentive_accounts.user_id', 'incentive_accounts.department_id', 'incentive_rewards.created_by', 'incentive_rewards.updated_by', 'incentive_redemptions.reward_id', 'incentive_redemptions.account_id', 'incentive_redemptions.user_id', 'incentive_redemptions.department_id', 'incentive_redemptions.reviewed_by', 'incentive_redemptions.issued_by', 'incentive_redemptions.verified_by', 'incentive_redemptions.cancelled_by', 'incentive_ledger.account_id', 'incentive_ledger.user_id', 'incentive_ledger.operator_id', 'incentive_ledger.department_id', 'incentive_ledger.rule_id', 'incentive_ledger.redemption_id'];
const CHECK_TABLES = ['idempotency_keys', 'outbox_events', 'audit_logs', 'schema_versions', 'users', 'roles', 'permissions', 'auth_sessions', 'dictionaries', 'site_settings', 'approval_applications', 'approval_procurement_increase_details', 'approval_attachments', 'approval_audit_logs', 'approval_part_replacement_details', 'approval_part_replacement_quotations', 'approval_scrap_disposal_details', 'approval_loan_extension_details', 'approval_overdue_filing_details', 'approval_overdue_filing_parts', 'approval_return_factory_repair_details', 'asset_categories', 'departments', 'staff', 'suppliers', 'medical_equipment', 'medical_equipment_history', 'medical_equipment_intake_batches', 'non_medical_equipment', 'non_medical_equipment_history', 'non_medical_equipment_intake_batches', 'non_medical_equipment_changes', 'non_medical_equipment_inventories', 'non_medical_equipment_inventory_items', 'terminal_devices', 'terminal_devices_history', 'terminal_intake_batches', 'terminal_changes', 'terminal_inventories', 'terminal_inventory_items', 'finance_fixed_asset_history', 'finance_fixed_asset_changes', 'finance_fixed_asset_inventories', 'finance_fixed_asset_inventory_items', 'finance_fixed_asset_import_batches', 'finance_fixed_asset_import_rows', 'finance_fixed_asset_reconciliations', 'workorders', 'workorder_history', 'notices', 'notice_reads', 'attachments', 'inspection_plans', 'inspection_plan_items', 'inspection_tasks', 'inspection_task_items', 'inspection_risks', 'inspection_risk_logs', 'lifecycle_maintenance_plans', 'lifecycle_maintenance_records', 'lifecycle_mandatory_inspections', 'lifecycle_measuring_instruments', 'lifecycle_calibration_records', 'lifecycle_scrap_requests', 'lifecycle_scrap_disposals', 'lifecycle_loans', 'lifecycle_loan_events', 'lifecycle_spare_parts', 'lifecycle_spare_part_stock', 'lifecycle_spare_part_movements', 'projects', 'project_milestones', 'project_weekly_reports', 'tenders', 'tender_bidders', 'finance_contracts', 'finance_contract_changes', 'finance_invoices', 'finance_budgets', 'finance_fixed_assets', 'finance_depreciation_entries', 'negotiations', 'negotiation_rounds', 'negotiation_quotes', 'negotiation_logs', 'negotiation_signoffs', 'negotiation_participants', 'negotiation_recordings', 'portal_public_contents', 'portal_announcements', 'portal_contact_channels', 'portal_supplier_profiles', 'portal_supplier_accounts', 'portal_supplier_qualifications', 'portal_orders', 'portal_contracts', 'portal_invoices', 'portal_messages', 'portal_feedback', 'incentive_point_rules', 'incentive_accounts', 'incentive_rewards', 'incentive_redemptions', 'incentive_ledger'];

describe('migration drill (owner up→down→up + app smoke + DDL denied 42501 + timeouts)', () => {
  it('完整演练通过（s1-gates §2 第 1–3 步 + S2 0002 迁移）', async () => {
    const result = await runDrill(ownerUrl, appUrl, adminUrl, dbName);
    const steps = result.steps.join('\n');
    expect(steps).toContain('owner up: S1+S2+S3+S4+S5+S6+S7+INS+LIFE+S5-b+FIN+S5-c+portal+incentive+asset-ledgers tables + pgmigrations ledger (18) + schema_versions (0001,0002,0003,0004,0005,0006,0007,0008,0009,0010,0011,0012,0013,0014,0015,0016,0019,0020) + seed counts OK');
    expect(steps).toContain('owner down 1 (0020_fixed_asset_allocations_and_import_mode): allocated_amount/allocation_ratio/import_mode columns + 3 CHECK constraints dropped + schema_versions 0020 removed + ledger back to 0019 OK');
    expect(steps).toContain('owner down 1 (0019_fixed_asset_ops): reconciliation status CHECK restored to 0016 + schema_versions 0019 removed + ledger back to 0016 OK');
    expect(steps).toContain('owner down 1 (0016_asset_ledgers): 20 asset-ledger tables + 6 ledger permissions dropped + schema_versions 0016 removed + equipment/equipment_history/equipment_categories restored + ledger back to 0015 + permissions 52/136 + cats 5 OK');
    expect(steps).toContain('owner down 1 (0015_repair_incentive): S5 P1 repair-incentive 5 tables + incentive permissions dropped + schema_versions 0015 removed + S1/S2/S3/S4/S5/S6/S7/S5-a/S5-b/FIN/S5-c/portal tables kept + ledger has 0001..0009 + 0011 + 0012 + 0013 + 0014 + permissions 48/127 OK');
    expect(steps).toContain('owner down 1 (0014_portal): S5 P1 portal 11 tables + portal permissions dropped + schema_versions 0014 removed + S1/S2/S3/S4/S5/S6/S7/S5-a/S5-b/S5-c tables kept + ledger has 0001..0009 + 0011 + 0012 + 0013 OK');
    expect(steps).toContain('owner down 1 (0013_negotiation): S5-c 7 negotiation tables + negotiation permissions dropped + schema_versions 0013 removed + S1/S2/S3/S4/S5/S6/S7/S5-a/S5-b/FIN tables kept + ledger has 0001..0012 + permissions 39/107 OK');
    expect(steps).toContain('owner down 1 (0012_finance): FIN finance 6 tables + finance permissions dropped + schema_versions 0012 removed + S1/S2/S3/S4/S5/S6/S7/S5-a/S5-b tables kept + ledger has 0001..0009+0011 + permissions 37/101 OK');
    expect(steps).toContain('owner down 1 (0011_projects): S5-b projects/tenders 5 tables + project/tender permissions dropped + schema_versions 0011 removed + S1/S2/S3/S4/S5/S6/S7/S5-a/LIFE tables kept + ledger has 0001..0010 OK');
    expect(steps).toContain('owner down 1 (0010_lifecycle): S5-a 12 lifecycle tables + lifecycle permissions dropped + schema_versions 0010 removed + S1/S2/S3/S4/S5/S6/S7/INS tables kept + ledger has 0001..0009 + permissions 31/83 OK');
    expect(steps).toContain('owner down 1 (0009_inspections): S5-a 6 inspection tables + inspection permissions dropped + schema_versions 0009 removed + S1/S2/S3/S4/S5/S6/S7 tables kept + ledger has 0001,0002,0003,0004,0005,0006,0007,0008 + permissions 28/76 OK');
    expect(steps).toContain('owner down 1 (0008_attachments): S6 attachments table + attachment permissions dropped + schema_versions 0008 removed + S1/S2/S3/S4/S7/S5 tables kept + ledger has 0001,0002,0003,0004,0005,0006,0007 OK');
    expect(steps).toContain('owner down 1 (0007_notices): S5 notices/notice_reads tables + notice permissions dropped + schema_versions 0007 removed + S1/S2/S3/S4/S7 tables kept + ledger has 0001..0004 + 0005 + 0006 OK');
    expect(steps).toContain('owner down 1 (0006_approvals_six_types): S3-c 7 detail/child tables + procurement extra columns dropped + schema_versions 0006 removed + permissions unchanged + ledger has 0001,0002,0003,0004,0005 OK');
    expect(steps).toContain('owner down 1 (0005_workorders): S7 workorders/workorder_history tables dropped + workorder permissions kept (0002 seed) + schema_versions 0005 removed + S1/S2/S3/S4 tables kept + ledger has 0001..0004 OK');
    expect(steps).toContain('owner down 1 (0004_masterdata_equipment): S4 master-data/equipment tables + master permissions dropped + dictionaries.version removed + S1/S2/S3 tables kept + ledger has 0001,0002,0003 OK');
    expect(steps).toContain('owner down 1 (0003_approvals_sample): S3 approval tables + approval permissions dropped + S1/S2 tables kept + ledger has 0001,0002 OK');
    expect(steps).toContain('owner down 1 (0002_auth_rbac): S2 tables dropped + S1 tables kept + ledger has 0001 only OK');
    expect(steps).toContain('owner down: all S1+S2+S3+S4+S5+S6+S7+S5-a+LIFE+S5-b+FIN+S5-c+portal+incentive tables dropped + ledger empty OK');
    expect(steps).toContain('owner up (again): OK');
    expect(steps).toContain('app timeouts: statement_timeout=10s, idle_in_transaction_session_timeout=30s, lock_timeout=3s OK');
    for (const label of ['CREATE TABLE', 'ALTER TABLE', 'DROP TABLE', 'CREATE INDEX']) {
      expect(steps).toContain(`app DDL denied: ${label} -> SQLSTATE 42501 OK`);
    }
  }, 180000);

  it('约束断言：每表有 PK、无 payload 列、均有 created_at/updated_at（s1-gates §2 / 蓝图 §2.3）', async () => {
    const { Client } = await import('pg');
    const c = new Client({ connectionString: appUrl });
    await c.connect();
    try {
      const tables = await c.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name`,
      );
      const names = tables.rows.map((r) => r.table_name);
      for (const t of ALL_TABLES) {
        expect(names).toContain(t);
      }
      // S2 业务关联列必须有 FK（蓝图 §2.3 第 6 条：业务关联列有 FK）
      const fkCols = await c.query<{ table_name: string; column_name: string }>(
        `SELECT tc.table_name, kcu.column_name FROM information_schema.table_constraints tc
           JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
          WHERE tc.table_schema='public' AND tc.constraint_type='FOREIGN KEY'`,
      );
      const fkSet = new Set(fkCols.rows.map((r) => `${r.table_name}.${r.column_name}`));
      for (const fk of FK_COLS) {
        expect(fkSet.has(fk), `缺少外键 ${fk}`).toBe(true);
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
      // CHECK 约束存在（S1 + S2 表约束下沉）
      const checks = await c.query<{ c: string }>(
        `SELECT count(*)::text AS c FROM information_schema.table_constraints WHERE table_schema='public' AND constraint_type='CHECK' AND table_name = ANY($1::text[])`,
        [CHECK_TABLES],
      );
      expect(Number(checks.rows[0]?.c)).toBeGreaterThanOrEqual(100);
      // S2 种子与目录一致（角色/权限点/默认管理员/字典/站点设置）；S3-a 设备分类种子 5 项
      const counts = await c.query<{ roles: number; perms: number; role_perms: number; admin: number; dicts: number; settings: number; cats: number }>(
        `SELECT (SELECT count(*)::int FROM roles) AS roles, (SELECT count(*)::int FROM permissions) AS perms,
                (SELECT count(*)::int FROM role_permissions) AS role_perms,
                (SELECT count(*)::int FROM users WHERE id='USR-0001' AND username='admin' AND must_change_password) AS admin,
                (SELECT count(*)::int FROM dictionaries) AS dicts, (SELECT count(*)::int FROM site_settings) AS settings,
                (SELECT count(*)::int FROM asset_categories) AS cats`,
      );
      expect(counts.rows[0]).toEqual({ roles: 4, perms: 58, role_perms: 154, admin: 1, dicts: 5, settings: 3, cats: 17 });
      // 默认管理员哈希为规范 scrypt 参数
      const hash = await c.query<{ password_hash: string }>(`SELECT password_hash FROM users WHERE id='USR-0001'`);
      expect(hash.rows[0]?.password_hash.startsWith('scrypt$N=32768,r=8,p=1$')).toBe(true);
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
