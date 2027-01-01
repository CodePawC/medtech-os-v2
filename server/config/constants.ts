/** 全局常量：错误码、默认值、路径约定。 */

export const API_PREFIX = '/api/v2';
export const SSE_PATH = `${API_PREFIX}/events`;
export const HEALTH_PATH = '/api/health';
export const DOCS_PATH = `${API_PREFIX}/docs`;

export const PAGINATION = {
  defaultPage: 1,
  defaultPageSize: 20,
  maxPageSize: 200,
} as const;

/** SSE 事件只允许这四个字段：实体、ID、版本、类型。 */
export const SSE_EVENT_FIELDS = ['entity', 'id', 'version', 'type'] as const;

export const ROLES = {
  OWNER: 'medtech_v2_owner',
  APP: 'medtech_v2_app',
} as const;

/** S2 认证/RBAC/种子表清单（与 registry.ts TABLES 同步维护；迁移/授权脚本按 registry 全表授权）。 */
export const S2_TABLES = [
  'users',
  'roles',
  'permissions',
  'role_permissions',
  'user_roles',
  'auth_sessions',
  'dictionaries',
  'site_settings',
] as const;
export type S2Table = (typeof S2_TABLES)[number];

/** S3 审批样板表清单（0003_approvals_sample；与 registry.ts TABLES 同步维护）。 */
export const S3_TABLES = [
  'approval_applications',
  'approval_procurement_increase_details',
  'approval_attachments',
  'approval_audit_logs',
  'approval_part_replacement_details',
  'approval_part_replacement_quotations',
  'approval_scrap_disposal_details',
  'approval_loan_extension_details',
  'approval_overdue_filing_details',
  'approval_overdue_filing_parts',
  'approval_return_factory_repair_details',
] as const;
export type S3Table = (typeof S3_TABLES)[number];

/** S4 基础档案 + 设备台账表清单（0004_masterdata_equipment；表名随 0016 改名：asset_categories/medical_equipment/medical_equipment_history；与 registry.ts TABLES 同步维护）。 */
export const S4_TABLES = [
  'asset_categories',
  'departments',
  'staff',
  'suppliers',
  'medical_equipment',
  'medical_equipment_history',
] as const;
export type S4Table = (typeof S4_TABLES)[number];

/** 0016 四类资产台账新增表清单（20 表；与 registry.ts TABLES 同步维护）。 */
export const ASSET_LEDGER_TABLES = [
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
] as const;
export type AssetLedgerTable = (typeof ASSET_LEDGER_TABLES)[number];

/** S5 通知公告表清单（0007_notices；与 registry.ts TABLES 同步维护）。 */
export const S5_TABLES = ['notices', 'notice_reads'] as const;
export type S5Table = (typeof S5_TABLES)[number];

export const S6_TABLES = ['attachments'] as const;
export type S6Table = (typeof S6_TABLES)[number];

/** S5-a 移动巡检 + 风险待办表清单（0009_inspections；与 registry.ts TABLES 同步维护）。 */
export const INSPECTIONS_TABLES = [
  'inspection_plans',
  'inspection_plan_items',
  'inspection_tasks',
  'inspection_task_items',
  'inspection_risks',
  'inspection_risk_logs',
] as const;
export type InspectionsTable = (typeof INSPECTIONS_TABLES)[number];

/** S5-b 项目台账 / 重点项目监控 / 招标项目表清单（0011_projects；与 registry.ts TABLES 同步维护）。 */
export const PROJECT_TABLES = [
  'projects',
  'project_milestones',
  'project_weekly_reports',
  'tenders',
  'tender_bidders',
] as const;
export type ProjectTable = (typeof PROJECT_TABLES)[number];

/** S5-c 阳光议价表清单（0013_negotiation；与 registry.ts TABLES 同步维护）。 */
export const S7_TABLES = [
  'negotiations',
  'negotiation_rounds',
  'negotiation_quotes',
  'negotiation_logs',
  'negotiation_signoffs',
  'negotiation_participants',
  'negotiation_recordings',
] as const;
export type S7Table = (typeof S7_TABLES)[number];

/** S5 P1 门户与供应商协同表清单（0014_portal；与 registry.ts TABLES 同步维护）。 */
export const PORTAL_TABLES = [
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
] as const;
export type PortalTable = (typeof PORTAL_TABLES)[number];

/** S5-b 财务模块表清单（0012_finance：合同/变更/发票/预算/固定资产/折旧；与 registry.ts TABLES 同步维护）。 */
export const FINANCE_TABLES = [
  'finance_contracts',
  'finance_contract_changes',
  'finance_invoices',
  'finance_budgets',
  'finance_fixed_assets',
  'finance_depreciation_entries',
] as const;
export type FinanceTable = (typeof FINANCE_TABLES)[number];

/** S5-a 设备全生命周期表清单（0010_lifecycle：维保/强检/计量/报废/应急调配/备件库存；与 registry.ts TABLES 同步维护）。 */
export const LIFECYCLE_TABLES = [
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
] as const;
export type LifecycleTable = (typeof LIFECYCLE_TABLES)[number];

/** S5 P1 报修积分/榜单/兑换表清单（0015_repair_incentive；与 registry.ts TABLES 同步维护）。 */
export const INCENTIVE_TABLES = [
  'incentive_point_rules',
  'incentive_accounts',
  'incentive_rewards',
  'incentive_redemptions',
  'incentive_ledger',
] as const;
export type IncentiveTable = (typeof INCENTIVE_TABLES)[number];

/** 业务表清单：用于行数/约束断言与迁移角色授权脚本（S1 基础表 + S2 认证/RBAC 表 + S3 审批样板表 + S4 基础档案/设备 + S5 通知公告 + S6 附件 + S5-a 巡检/风险待办 + S5-a 全生命周期 + S5-b 项目/招标 + S5-b 财务 + S5-c 阳光议价 + S5 P1 门户/供应商协同 + S5 P1 报修积分/榜单/兑换）。 */
export const S1_TABLES = [
  'idempotency_keys',
  'outbox_events',
  'audit_logs',
  'schema_versions',
  ...S2_TABLES,
  ...S3_TABLES,
  ...S4_TABLES,
  ...ASSET_LEDGER_TABLES,
  ...S5_TABLES,
  ...S6_TABLES,
  ...INSPECTIONS_TABLES,
  ...LIFECYCLE_TABLES,
  ...PROJECT_TABLES,
  ...FINANCE_TABLES,
  ...S7_TABLES,
  ...PORTAL_TABLES,
  ...INCENTIVE_TABLES,
] as const;
export type S1Table = (typeof S1_TABLES)[number];

export const OUTBOX_STATUS = {
  PENDING: 'pending',
  PROCESSING: 'processing',
  DELIVERED: 'delivered',
  DEAD: 'dead',
} as const;
export type OutboxStatus = (typeof OUTBOX_STATUS)[keyof typeof OUTBOX_STATUS];

export const HTTP_STATUS = {
  ok: 200,
  created: 201,
  noContent: 204,
  movedTemporarily: 302,
  badRequest: 400,
  unauthorized: 401,
  forbidden: 403,
  notFound: 404,
  conflict: 409,
  payloadTooLarge: 413,
  unsupportedMediaType: 415,
  unprocessable: 422,
  tooMany: 429,
  internal: 500,
  serviceUnavailable: 503,
} as const;
