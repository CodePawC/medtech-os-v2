// 迁移表清单常量（migration-drill.ts 专用；拆分以保持 migration-drill.ts ≤400 行门禁）。
export const S1_CORE = ['schema_versions', 'idempotency_keys', 'outbox_events', 'audit_logs'];
export const S2_CORE = ['users', 'roles', 'permissions', 'role_permissions', 'user_roles', 'auth_sessions', 'dictionaries', 'site_settings'];
export const S3_CORE = ['approval_applications', 'approval_procurement_increase_details', 'approval_attachments', 'approval_audit_logs'];
export const S3_SIX = [
  'approval_part_replacement_details',
  'approval_part_replacement_quotations',
  'approval_scrap_disposal_details',
  'approval_loan_extension_details',
  'approval_overdue_filing_details',
  'approval_overdue_filing_parts',
  'approval_return_factory_repair_details',
];
export const S4_LEGACY_CORE = ['equipment_categories', 'departments', 'staff', 'suppliers', 'equipment', 'equipment_history'];
export const S4_CORE = ['asset_categories', 'departments', 'staff', 'suppliers', 'medical_equipment', 'medical_equipment_history'];
export const ASSET_LEDGER_CORE = [
  'medical_equipment_intake_batches',
  'non_medical_equipment',
  'non_medical_equipment_history',
  'non_medical_equipment_intake_batches',
  'non_medical_equipment_changes',
  'non_medical_equipment_inventories',
  'non_medical_equipment_inventory_items',
  'terminal_devices',
  'terminal_devices_history',
  'terminal_intake_batches',
  'terminal_changes',
  'terminal_inventories',
  'terminal_inventory_items',
  'finance_fixed_asset_history',
  'finance_fixed_asset_changes',
  'finance_fixed_asset_inventories',
  'finance_fixed_asset_inventory_items',
  'finance_fixed_asset_import_batches',
  'finance_fixed_asset_import_rows',
  'finance_fixed_asset_reconciliations',
];
export const S7_CORE = ['workorders', 'workorder_history'];
export const S5_CORE = ['notices', 'notice_reads'];
export const S6_CORE = ['attachments'];
export const INS_CORE = ['inspection_plans', 'inspection_plan_items', 'inspection_tasks', 'inspection_task_items', 'inspection_risks', 'inspection_risk_logs'];
export const LIFE_CORE = [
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
];
export const S5B_CORE = ['projects', 'project_milestones', 'project_weekly_reports', 'tenders', 'tender_bidders'];
export const FIN_CORE = ['finance_contracts', 'finance_contract_changes', 'finance_invoices', 'finance_budgets', 'finance_fixed_assets', 'finance_depreciation_entries'];
export const NEG_CORE = [
  'negotiations',
  'negotiation_rounds',
  'negotiation_quotes',
  'negotiation_logs',
  'negotiation_signoffs',
  'negotiation_participants',
  'negotiation_recordings',
];
export const PORTAL_CORE = [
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
];
export const INC_CORE = ['incentive_point_rules', 'incentive_accounts', 'incentive_rewards', 'incentive_redemptions', 'incentive_ledger'];
export const ALL_TABLES = [...S1_CORE, ...S2_CORE, ...S3_CORE, ...S3_SIX, ...S4_CORE, ...ASSET_LEDGER_CORE, ...S7_CORE, ...S5_CORE, ...S6_CORE, ...INS_CORE, ...LIFE_CORE, ...S5B_CORE, ...FIN_CORE, ...NEG_CORE, ...PORTAL_CORE, ...INC_CORE];

// 账本/版本期望（显式列表；新增迁移只在末尾追加）
export const LEDGER_0008 = ['0001_init_core', '0002_auth_rbac', '0003_approvals_sample', '0004_masterdata_equipment', '0005_workorders', '0006_approvals_six_types', '0007_notices', '0008_attachments'];
export const LEDGER_0009 = [...LEDGER_0008, '0009_inspections'];
export const LEDGER_0010 = [...LEDGER_0009, '0010_lifecycle'];
export const LEDGER_0011 = [...LEDGER_0010, '0011_projects'];
export const LEDGER_0012 = [...LEDGER_0011, '0012_finance'];
export const LEDGER_0013 = [...LEDGER_0012, '0013_negotiation'];
export const LEDGER_0014 = [...LEDGER_0013, '0014_portal'];
export const LEDGER_0015 = [...LEDGER_0014, '0015_repair_incentive'];
export const LEDGER_0016 = [...LEDGER_0015, '0016_asset_ledgers'];
export const LEDGER_0019 = [...LEDGER_0016, '0019_fixed_asset_ops'];
export const LEDGER_0020 = [...LEDGER_0019, '0020_fixed_asset_allocations_and_import_mode'];
export const VERSIONS_0008 = '0001,0002,0003,0004,0005,0006,0007,0008';
export const VERSIONS_0009 = `${VERSIONS_0008},0009`;
export const VERSIONS_0010 = `${VERSIONS_0009},0010`;
export const VERSIONS_0011 = `${VERSIONS_0010},0011`;
export const VERSIONS_0012 = `${VERSIONS_0011},0012`;
export const VERSIONS_0013 = `${VERSIONS_0012},0013`;
export const VERSIONS_0014 = `${VERSIONS_0013},0014`;
export const VERSIONS_0015 = `${VERSIONS_0014},0015`;
export const VERSIONS_0016 = `${VERSIONS_0015},0016`;
export const VERSIONS_0019 = `${VERSIONS_0016},0019`;
export const VERSIONS_0020 = `${VERSIONS_0019},0020`;
