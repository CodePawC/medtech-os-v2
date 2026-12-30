import { describe, it, expect } from 'vitest';
import { BACKUP_STRATEGY, JSONB_WHITELIST, MIGRATIONS, TABLES, isJsonbColumnRegistered, registeredTableNames } from '../../server/db/registry.js';

describe('数据登记表 registry.ts（蓝图 §2.3 第 8 条：单一登记表/迁移/备份策略）', () => {
  it('S1 核心表 + S2 认证/RBAC 表 + 迁移账本全部登记，备份策略统一', () => {
    expect(registeredTableNames()).toEqual(
      expect.arrayContaining([
        'schema_versions',
        'idempotency_keys',
        'outbox_events',
        'audit_logs',
        'users',
        'roles',
        'permissions',
        'role_permissions',
        'user_roles',
        'auth_sessions',
        'dictionaries',
        'site_settings',
        'approval_part_replacement_details',
        'approval_part_replacement_quotations',
        'approval_scrap_disposal_details',
        'approval_loan_extension_details',
        'approval_overdue_filing_details',
        'approval_overdue_filing_parts',
        'approval_return_factory_repair_details',
        'equipment_categories',
        'departments',
        'staff',
        'suppliers',
        'equipment',
        'equipment_history',
        'notices',
        'notice_reads',
        'attachments',
        'inspection_plans',
        'inspection_plan_items',
        'inspection_tasks',
        'inspection_task_items',
        'inspection_risks',
        'inspection_risk_logs',
        'lifecycle_maintenance_plans',
        'lifecycle_maintenance_records',
        'lifecycle_mandatory_inspections',
        'lifecycle_measuring_instruments',
        'lifecycle_calibration_records',
        'lifecycle_scrap_requests',
        'lifecycle_scrap_disposals',
        'lifecycle_loans',
        'lifecycle_loan_events',
        'lifecycle_spare_parts',
        'lifecycle_spare_part_stock',
        'lifecycle_spare_part_movements',
        'projects',
        'project_milestones',
        'project_weekly_reports',
        'tenders',
        'tender_bidders',
        'finance_contracts',
        'finance_contract_changes',
        'finance_invoices',
        'finance_budgets',
        'finance_fixed_assets',
        'finance_depreciation_entries',
        'negotiations',
        'negotiation_rounds',
        'negotiation_quotes',
        'negotiation_logs',
        'negotiation_signoffs',
        'negotiation_participants',
        'negotiation_recordings',
        'portal_public_contents',
        'portal_announcements',
        'portal_contact_channels',
        'portal_supplier_profiles',
        'portal_supplier_accounts',
        'portal_supplier_qualifications',
        'portal_orders',
        'portal_contracts',
        'portal_invoices',
        'portal_messages',
        'portal_feedback',
        'incentive_point_rules',
        'incentive_accounts',
        'incentive_rewards',
        'incentive_redemptions',
        'incentive_ledger',
        'pgmigrations',
      ]),
    );
    for (const t of TABLES) expect(t.backup).toBe(BACKUP_STRATEGY);
    expect(MIGRATIONS.map((m) => m.version)).toEqual(['0001', '0002', '0003', '0004', '0005', '0006', '0007', '0008', '0009', '0010', '0011', '0012', '0013', '0014', '0015']);
    expect(MIGRATIONS[1]?.tables).toEqual(
      expect.arrayContaining(['users', 'roles', 'permissions', 'role_permissions', 'user_roles', 'auth_sessions', 'dictionaries', 'site_settings']),
    );
    expect(MIGRATIONS[3]?.tables).toEqual(
      expect.arrayContaining(['equipment_categories', 'departments', 'staff', 'suppliers', 'equipment', 'equipment_history']),
    );
    expect(MIGRATIONS[4]?.tables).toEqual(['workorders', 'workorder_history']);
    expect(MIGRATIONS[4]?.file).toBe('0005_workorders.ts');
    expect(MIGRATIONS[5]?.file).toBe('0006_approvals_six_types.ts');
    expect(MIGRATIONS[5]?.tables).toEqual([
      'approval_part_replacement_details',
      'approval_part_replacement_quotations',
      'approval_scrap_disposal_details',
      'approval_loan_extension_details',
      'approval_overdue_filing_details',
      'approval_overdue_filing_parts',
      'approval_return_factory_repair_details',
    ]);
    expect(MIGRATIONS[6]?.tables).toEqual(['notices', 'notice_reads']);
    expect(MIGRATIONS[7]?.tables).toEqual(['attachments']);
    expect(MIGRATIONS[7]?.file).toBe('0008_attachments.ts');
    expect(MIGRATIONS[8]?.file).toBe('0009_inspections.ts');
    expect(MIGRATIONS[8]?.tables).toEqual(['inspection_plans', 'inspection_plan_items', 'inspection_tasks', 'inspection_task_items', 'inspection_risks', 'inspection_risk_logs']);
    expect(MIGRATIONS[9]?.version).toBe('0010');
    expect(MIGRATIONS[9]?.file).toBe('0010_lifecycle.ts');
    expect(MIGRATIONS[9]?.tables).toEqual([
      'lifecycle_maintenance_plans',
      'lifecycle_maintenance_records',
      'lifecycle_mandatory_inspections',
      'lifecycle_measuring_instruments',
      'lifecycle_calibration_records',
      'lifecycle_scrap_requests',
      'lifecycle_scrap_disposals',
      'lifecycle_loans',
      'lifecycle_loan_events',
      'lifecycle_spare_parts',
      'lifecycle_spare_part_stock',
      'lifecycle_spare_part_movements',
    ]);
    expect(MIGRATIONS[10]?.file).toBe('0011_projects.ts');
    expect(MIGRATIONS[10]?.tables).toEqual(['projects', 'project_milestones', 'project_weekly_reports', 'tenders', 'tender_bidders']);
    expect(MIGRATIONS[11]?.version).toBe('0012');
    expect(MIGRATIONS[11]?.file).toBe('0012_finance.ts');
    expect(MIGRATIONS[11]?.tables).toEqual([
      'finance_contracts',
      'finance_contract_changes',
      'finance_invoices',
      'finance_budgets',
      'finance_fixed_assets',
      'finance_depreciation_entries',
    ]);
    expect(MIGRATIONS[12]?.version).toBe('0013');
    expect(MIGRATIONS[12]?.file).toBe('0013_negotiation.ts');
    expect(MIGRATIONS[12]?.tables).toEqual([
      'negotiations',
      'negotiation_rounds',
      'negotiation_quotes',
      'negotiation_logs',
      'negotiation_signoffs',
      'negotiation_participants',
      'negotiation_recordings',
    ]);
    expect(MIGRATIONS[13]?.version).toBe('0014');
    expect(MIGRATIONS[13]?.file).toBe('0014_portal.ts');
    expect(MIGRATIONS[13]?.tables).toEqual([
      'portal_public_contents',
      'portal_announcements',
      'portal_contact_channels',
      'portal_supplier_profiles',
      'portal_supplier_accounts',
      'portal_supplier_qualifications',
      'portal_orders',
      'portal_contracts',
      'portal_invoices',
      'portal_messages',
      'portal_feedback',
    ]);
    expect(MIGRATIONS[14]?.version).toBe('0015');
    expect(MIGRATIONS[14]?.file).toBe('0015_repair_incentive.ts');
    expect(MIGRATIONS[14]?.tables).toEqual([
      'incentive_point_rules',
      'incentive_accounts',
      'incentive_rewards',
      'incentive_redemptions',
      'incentive_ledger',
    ]);
  });

  it('outbox_events.event_data 登记为 JSONB 白名单例外（仅投递信封、永不查询）', () => {
    expect(isJsonbColumnRegistered('outbox_events', 'event_data')).toBe(true);
    const col = JSONB_WHITELIST.find((c) => c.table === 'outbox_events' && c.column === 'event_data');
    expect(col?.queryPolicy).toBe('never_queried_as_predicate');
    expect(col?.purpose).toContain('永不查询');
  });

  it('未登记列返回 false', () => {
    expect(isJsonbColumnRegistered('outbox_events', 'payload')).toBe(false);
    expect(isJsonbColumnRegistered('audit_logs', 'extra')).toBe(false);
  });
});
