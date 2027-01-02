/**
 * 数据登记表（蓝图 §2.3 第 8 条）：单一 registry.ts 登记表 / 迁移 / 备份策略与 JSONB 白名单例外。
 * 新增表、JSONB 列或备份策略只改这里；集成测试断言 public schema 的表与 JSONB 列均已登记（不再维护双白名单）。
 */
export type BackupStrategy = 'daily_pg_dump_plus_minio_30d';

export interface JsonbColumnRegistration {
  readonly table: string;
  readonly column: string;
  /** 用途说明 */
  readonly purpose: string;
  /** 白名单例外只整取整存，永不作为查询/过滤/排序/索引条件（蓝图 §2.3 第 3 条） */
  readonly queryPolicy: 'never_queried_as_predicate';
  /** 例外审批记录 */
  readonly approved: string;
}

export interface TableRegistration {
  readonly name: string;
  /** 创建该表的迁移（或工具账本） */
  readonly migration: string;
  readonly backup: BackupStrategy;
  readonly description: string;
}

/** 备份策略（蓝图 §2.3 第 12 条 / §2.7）：每日 pg_dump + MinIO 归档，保留 30 天。 */
export const BACKUP_STRATEGY: BackupStrategy = 'daily_pg_dump_plus_minio_30d';

export const TABLES: readonly TableRegistration[] = [
  { name: 'schema_versions', migration: '0001_init_core', backup: BACKUP_STRATEGY, description: '模式版本登记' },
  { name: 'idempotency_keys', migration: '0001_init_core', backup: BACKUP_STRATEGY, description: '命令幂等键与首次结果' },
  { name: 'outbox_events', migration: '0001_init_core', backup: BACKUP_STRATEGY, description: 'outbox 投递（与业务写入同事务）' },
  { name: 'audit_logs', migration: '0001_init_core', backup: BACKUP_STRATEGY, description: '审计日志（只追加）' },
  { name: 'users', migration: '0002_auth_rbac', backup: BACKUP_STRATEGY, description: '用户账号（scrypt 密码哈希、首次改密、锁定状态）' },
  { name: 'roles', migration: '0002_auth_rbac', backup: BACKUP_STRATEGY, description: '角色目录' },
  { name: 'permissions', migration: '0002_auth_rbac', backup: BACKUP_STRATEGY, description: '权限点目录（全局唯一 key）' },
  { name: 'role_permissions', migration: '0002_auth_rbac', backup: BACKUP_STRATEGY, description: '角色 → 权限点映射' },
  { name: 'user_roles', migration: '0002_auth_rbac', backup: BACKUP_STRATEGY, description: '用户 → 角色' },
  { name: 'auth_sessions', migration: '0002_auth_rbac', backup: BACKUP_STRATEGY, description: '认证会话独立关系表（token hash/过期/IP/UA/轮换/撤销）' },
  { name: 'dictionaries', migration: '0002_auth_rbac', backup: BACKUP_STRATEGY, description: '字典（系统内置）' },
  { name: 'site_settings', migration: '0002_auth_rbac', backup: BACKUP_STRATEGY, description: '站点设置（系统内置）' },
  { name: 'approval_applications', migration: '0003_approvals_sample', backup: BACKUP_STRATEGY, description: '审批申请公共表（状态/版本/申请人/紧急度；不含 JSONB 明细）' },
  { name: 'approval_procurement_increase_details', migration: '0003_approvals_sample', backup: BACKUP_STRATEGY, description: '采购增配审批分类型明细（规范列：预算/金额/供应商/比价/论证）' },
  { name: 'approval_attachments', migration: '0003_approvals_sample', backup: BACKUP_STRATEGY, description: '审批附件元数据（对象键/大小/类型；文件走 MinIO 适配器）' },
  { name: 'approval_audit_logs', migration: '0003_approvals_sample', backup: BACKUP_STRATEGY, description: '审批流转与签批记录（operator_id + 时间 + 意见；只追加）' },
  { name: 'approval_part_replacement_details', migration: '0006_approvals_six_types', backup: BACKUP_STRATEGY, description: '高额配件更换审批明细（设备/故障/技术评估/预算）' },
  { name: 'approval_part_replacement_quotations', migration: '0006_approvals_six_types', backup: BACKUP_STRATEGY, description: '配件更换供应商报价比选（关系型子表，seq 1..20）' },
  { name: 'approval_scrap_disposal_details', migration: '0006_approvals_six_types', backup: BACKUP_STRATEGY, description: '设备报废技术鉴定明细（报废类别/技术评价/残值/处置方式）' },
  { name: 'approval_loan_extension_details', migration: '0006_approvals_six_types', backup: BACKUP_STRATEGY, description: '应急借用延期审批明细（借用单/原到期日/申请延期至/延期原因）' },
  { name: 'approval_overdue_filing_details', migration: '0006_approvals_six_types', backup: BACKUP_STRATEGY, description: '超期服役整修备案明细（整修/稳定性检验/电气安全/准用期）' },
  { name: 'approval_overdue_filing_parts', migration: '0006_approvals_six_types', backup: BACKUP_STRATEGY, description: '超期服役整修更换零部件清单（关系型子表，seq 1..50）' },
  { name: 'approval_return_factory_repair_details', migration: '0006_approvals_six_types', backup: BACKUP_STRATEGY, description: '精密器械返厂大修明细（返修设备/预算/临床论证/超期备案）' },
  { name: 'asset_categories', migration: '0004_masterdata_equipment', backup: BACKUP_STRATEGY, description: '资产分类（0016 由 equipment_categories 改名；id = 分类 code；ledger_type 区分 medical/non_medical/terminal）' },
  { name: 'departments', migration: '0004_masterdata_equipment', backup: BACKUP_STRATEGY, description: '科室基础档案（DEP-xxxx；code 唯一；停用不物理删除）' },
  { name: 'staff', migration: '0004_masterdata_equipment', backup: BACKUP_STRATEGY, description: '人员基础档案（STF-xxxx；工号唯一；department_id FK）' },
  { name: 'suppliers', migration: '0004_masterdata_equipment', backup: BACKUP_STRATEGY, description: '供应商基础档案（SUP-xxxx；code 唯一）' },
  { name: 'medical_equipment', migration: '0004_masterdata_equipment', backup: BACKUP_STRATEGY, description: '医疗器械台账（0016 由 equipment 改名；去 asset_kind；intake_batch_id FK；金额 NUMERIC(14,2)；version 乐观锁）' },
  { name: 'medical_equipment_history', migration: '0004_masterdata_equipment', backup: BACKUP_STRATEGY, description: '医疗器械履历（0016 由 equipment_history 改名；medical_equipment_id + 版本；operator_id FK；只追加）' },
  { name: 'workorders', migration: '0005_workorders', backup: BACKUP_STRATEGY, description: '工单主体（WO-xxxx；equipment_id FK；报修/派工/接单/到场/完工/临床验收/关闭；version 乐观锁）' },
  { name: 'workorder_history', migration: '0005_workorders', backup: BACKUP_STRATEGY, description: '工单流转历史（workorder_id + 版本；operator_id FK；只追加）' },
  { name: 'notices', migration: '0007_notices', backup: BACKUP_STRATEGY, description: '通知公告（NT-xxxx；status draft/published/archived；is_pinned；created_by FK；version 乐观锁）' },
  { name: 'notice_reads', migration: '0007_notices', backup: BACKUP_STRATEGY, description: '公告已读关系（notice_id FK CASCADE；user_id FK RESTRICT；复合主键 (notice_id, user_id)；read_at）' },
  { name: 'attachments', migration: '0008_attachments', backup: BACKUP_STRATEGY, description: '通用附件元数据（ATT-xxxx；owner_type/owner_id 归属；storage_key UNIQUE；sha256；uploaded_by FK；status active/deleted 软删；version 乐观锁）' },
  { name: 'inspection_plans', migration: '0009_inspections', backup: BACKUP_STRATEGY, description: '巡检计划（IP-xxxx；equipment_id/department_id FK；frequency daily/weekly/monthly/quarterly；status active/inactive；version 乐观锁）' },
  { name: 'inspection_plan_items', migration: '0009_inspections', backup: BACKUP_STRATEGY, description: '计划巡检项（plan_id FK CASCADE；seq 计划内唯一；required_item）' },
  { name: 'inspection_tasks', migration: '0009_inspections', backup: BACKUP_STRATEGY, description: '巡检任务（IT-xxxx；plan_id/equipment_id/assignee_id FK；status pending/in_progress/completed/cancelled；due_at；version 乐观锁）' },
  { name: 'inspection_task_items', migration: '0009_inspections', backup: BACKUP_STRATEGY, description: '任务巡检项结果（task_id FK CASCADE；seq；result ok/abnormal/na；note）' },
  { name: 'inspection_risks', migration: '0009_inspections', backup: BACKUP_STRATEGY, description: '风险待办/隐患整改（IR-xxxx；severity low/medium/high/critical；status open/processing/rectified/verified/closed；due_at 超期预警；version 乐观锁）' },
  { name: 'inspection_risk_logs', migration: '0009_inspections', backup: BACKUP_STRATEGY, description: '风险待办流转日志（risk_id FK CASCADE；risk_version 唯一；operator_id FK；只追加）' },
  { name: 'lifecycle_maintenance_plans', migration: '0010_lifecycle', backup: BACKUP_STRATEGY, description: '维保计划（MP-xxxx；equipment_id/supplier_id FK；frequency monthly/quarterly/semi_annual/annual；next_due_date 到期提醒；status active/inactive；version 乐观锁）' },
  { name: 'lifecycle_maintenance_records', migration: '0010_lifecycle', backup: BACKUP_STRATEGY, description: '维保记录（MR-xxxx；plan_id 可空 FK SET NULL；equipment_id FK；maintenance_type preventive/corrective/inspection；cost NUMERIC(14,2)；status completed/cancelled；version 乐观锁）' },
  { name: 'lifecycle_mandatory_inspections', migration: '0010_lifecycle', backup: BACKUP_STRATEGY, description: '强检计划/检定记录（SI-xxxx；equipment_id FK；cycle_months 1..120；last_inspected_on/next_due_on；status planned/certified/overdue/suspended；result passed/failed/pending；version 乐观锁）' },
  { name: 'lifecycle_measuring_instruments', migration: '0010_lifecycle', backup: BACKUP_STRATEGY, description: '计量器具台账（MI-xxxx；code 唯一；equipment_id/department_id FK；calibration_cycle_months 1..120；last_calibrated_on/next_due_on；status active/retired；version 乐观锁）' },
  { name: 'lifecycle_calibration_records', migration: '0010_lifecycle', backup: BACKUP_STRATEGY, description: '计量校准记录（CR-xxxx；instrument_id FK CASCADE；calibrated_on；result passed/failed/adjusted；cost NUMERIC(14,2)；calibrated_by FK；version 乐观锁）' },
  { name: 'lifecycle_scrap_requests', migration: '0010_lifecycle', backup: BACKUP_STRATEGY, description: '报废申请（SR-xxxx；equipment_id FK；approval_id 仅记录 0006 scrap_disposal 审批单号；salvage_value NUMERIC(14,2)；status draft/pending/approved/rejected/disposed；version 乐观锁）' },
  { name: 'lifecycle_scrap_disposals', migration: '0010_lifecycle', backup: BACKUP_STRATEGY, description: '报废处置单（SD-xxxx；scrap_request_id 唯一 FK CASCADE；disposed_on；disposal_method；salvage_income NUMERIC(14,2)；handled_by FK；version 乐观锁）' },
  { name: 'lifecycle_loans', migration: '0010_lifecycle', backup: BACKUP_STRATEGY, description: '应急调配/借用（LN-xxxx；equipment_id/from_department_id/to_department_id FK；status pending/approved/loaned/returned/overdue/cancelled；approval_id 记录 loan_extension 审批单号；version 乐观锁）' },
  { name: 'lifecycle_loan_events', migration: '0010_lifecycle', backup: BACKUP_STRATEGY, description: '调配流转日志（loan_id FK CASCADE；loan_version 唯一；action create/approve/loan/return/extend/cancel；只追加）' },
  { name: 'lifecycle_spare_parts', migration: '0010_lifecycle', backup: BACKUP_STRATEGY, description: '备件目录（SP-xxxx；code 唯一；safety_stock；unit_price NUMERIC(14,2)；status active/inactive；version 乐观锁）' },
  { name: 'lifecycle_spare_part_stock', migration: '0010_lifecycle', backup: BACKUP_STRATEGY, description: '备件库存（part_id 主键/唯一 FK CASCADE；quantity 非负；location；version 乐观锁）' },
  { name: 'lifecycle_spare_part_movements', migration: '0010_lifecycle', backup: BACKUP_STRATEGY, description: '备件出入库流水（part_id FK RESTRICT；movement_type in/out/adjust；quantity 正数；stock_before/stock_after；operator_id FK；只追加）' },
  { name: 'projects', migration: '0011_projects', backup: BACKUP_STRATEGY, description: '项目台账（PRJ-xxxx；code 唯一；类型/预算/负责人/状态/重点项目标记；equipment_id FK；approval_id 仅记录审批单号；version 乐观锁）' },
  { name: 'project_milestones', migration: '0011_projects', backup: BACKUP_STRATEGY, description: '项目里程碑（MS-xxxx；project_id FK CASCADE；截止日期/状态/进度 0–100；version 乐观锁）' },
  { name: 'project_weekly_reports', migration: '0011_projects', backup: BACKUP_STRATEGY, description: '重点项目周报（WR-xxxx；project_id FK CASCADE；周起始日唯一；进度/风险级别/总结/问题/下周计划；reported_by FK）' },
  { name: 'tenders', migration: '0011_projects', backup: BACKUP_STRATEGY, description: '招标项目（TND-xxxx；code 唯一；project_id FK SET NULL；方式/预算/公告与开标日期/状态/定标结果；version 乐观锁）' },
  { name: 'tender_bidders', migration: '0011_projects', backup: BACKUP_STRATEGY, description: '招标投标人登记（BD-xxxx；tender_id FK CASCADE；同一招标投标人名称唯一；报价/评分 0–100/投标状态；version 乐观锁）' },
  { name: 'finance_contracts', migration: '0012_finance', backup: BACKUP_STRATEGY, description: '合同台账（CT-xxxx；code 唯一；类型/相对方/金额/起止日期/关联项目/状态/到期预警；created_by FK；version 乐观锁）' },
  { name: 'finance_contract_changes', migration: '0012_finance', backup: BACKUP_STRATEGY, description: '合同变更记录（CC-xxxx；contract_id FK CASCADE；变更类型/日期/金额增减/原因；created_by FK；只追加）' },
  { name: 'finance_invoices', migration: '0012_finance', backup: BACKUP_STRATEGY, description: '发票登记（INV-xxxx；direction issued/received；invoice_no 同方向唯一；contract_id FK SET NULL；不含税金额/税率/税额/价税合计；开票日期/状态；version 乐观锁）' },
  { name: 'finance_budgets', migration: '0012_finance', backup: BACKUP_STRATEGY, description: '预算编制与执行（BDG-xxxx；code 唯一；年度/科室/关联项目/科目；预算金额/已执行金额；状态 draft/approved/executing/closed；version 乐观锁）' },
  { name: 'finance_fixed_assets', migration: '0012_finance', backup: BACKUP_STRATEGY, description: '固定资产卡片（FA-xxxx；card_no 唯一；原值/累计折旧/残值率/使用年限/折旧方法/启用日期/使用科室/责任人；equipment_id FK 可空；status in_use/idle/pending_scrap/disposed；version 乐观锁）' },
  { name: 'finance_depreciation_entries', migration: '0012_finance', backup: BACKUP_STRATEGY, description: '折旧计提明细（DPR-xxxx；asset_id FK CASCADE；期间 YYYY-MM 同资产唯一；方法/本期折旧额/累计折旧/净值；created_by FK；version 乐观锁）' },
  { name: 'negotiations', migration: '0013_negotiation', backup: BACKUP_STRATEGY, description: '阳光议价会话（NEG-xxxx；status 状态机；host_id FK；round_open；version 乐观锁）' },
  { name: 'negotiation_rounds', migration: '0013_negotiation', backup: BACKUP_STRATEGY, description: '议价轮次（negotiation_id FK CASCADE；round_no UNIQUE(negotiation_id, round_no)；open/closed）' },
  { name: 'negotiation_quotes', migration: '0013_negotiation', backup: BACKUP_STRATEGY, description: '供应商正式报价（NQ-xxxx；金额 NUMERIC(14,2)；supplier_id FK；round_id FK；status submitted/returned）' },
  { name: 'negotiation_logs', migration: '0013_negotiation', backup: BACKUP_STRATEGY, description: '议价日志（只追加；visibility public/internal；supplier 仅见 public）' },
  { name: 'negotiation_signoffs', migration: '0013_negotiation', backup: BACKUP_STRATEGY, description: '议价会签（UNIQUE(negotiation_id, signer_id)；decision agree/reject/abstain）' },
  { name: 'negotiation_participants', migration: '0013_negotiation', backup: BACKUP_STRATEGY, description: '参会/报名签到/准入/静音状态（UNIQUE(negotiation_id, user_id)；supplier 绑定 supplier_id）' },
  { name: 'negotiation_recordings', migration: '0013_negotiation', backup: BACKUP_STRATEGY, description: '服务端 Egress 录制元数据（NRC-xxxx；status pending/active/stopped/failed；不含媒体本体）' },
  { name: 'portal_public_contents', migration: '0014_portal', backup: BACKUP_STRATEGY, description: '公开门户内容页（PUC-xxxx；section hospital_intro/equipment_intro/service_guide；slug 唯一；草稿/发布；version 乐观锁）' },
  { name: 'portal_announcements', migration: '0014_portal', backup: BACKUP_STRATEGY, description: '门户公告（PAN-xxxx；受众 public/supplier；分类；置顶；草稿/发布/归档；publish_at/expire_at 有效窗口；version 乐观锁）' },
  { name: 'portal_contact_channels', migration: '0014_portal', backup: BACKUP_STRATEGY, description: '公开联系渠道（PCH-xxxx；仅公开办公信息：科室/办公电话/办公邮箱/服务时间；无个人隐私）' },
  { name: 'portal_supplier_profiles', migration: '0014_portal', backup: BACKUP_STRATEGY, description: '供应商协同档案（PSP-xxxx；supplier_id 唯一 FK suppliers；display_name/联系人/经营范围；status active/suspended；version 乐观锁）' },
  { name: 'portal_supplier_accounts', migration: '0014_portal', backup: BACKUP_STRATEGY, description: '供应商协同账号绑定（PSA-xxxx；user_id 唯一 FK users；supplier_id FK portal_supplier_profiles(supplier_id)；服务端按登录身份隔离）' },
  { name: 'portal_supplier_qualifications', migration: '0014_portal', backup: BACKUP_STRATEGY, description: '供应商资质证书（PSQ-xxxx；cert_type/cert_no/issued_on/expires_at；到期前 30 天提醒；version 乐观锁）' },
  { name: 'portal_orders', migration: '0014_portal', backup: BACKUP_STRATEGY, description: '供应商协同订单（POR-xxxx；order_no 唯一；金额 NUMERIC(14,2)；pending/confirmed/shipped/delivered/cancelled；version 乐观锁）' },
  { name: 'portal_contracts', migration: '0014_portal', backup: BACKUP_STRATEGY, description: '供应商协同合同（PCN-xxxx；contract_no 唯一；金额 NUMERIC(14,2)；draft/active/terminated；version 乐观锁）' },
  { name: 'portal_invoices', migration: '0014_portal', backup: BACKUP_STRATEGY, description: '供应商协同发票（PIN-xxxx；invoice_no 唯一；order_id FK portal_orders ON DELETE SET NULL；金额 NUMERIC(14,2)；submitted/verified/paid/rejected；version 乐观锁）' },
  { name: 'portal_messages', migration: '0014_portal', backup: BACKUP_STRATEGY, description: '供应商协同留言（PMS-xxxx；parent_id 自关联 CASCADE；sender_type supplier/staff；open/replied/closed；version 乐观锁）' },
  { name: 'portal_feedback', migration: '0014_portal', backup: BACKUP_STRATEGY, description: '供应商反馈（PFB-xxxx；category；open/processing/resolved/closed；handling_note/handled_by；version 乐观锁）' },
  { name: 'incentive_point_rules', migration: '0015_repair_incentive', backup: BACKUP_STRATEGY, description: '积分规则配置（IRL-xxxx；rule_code 唯一；category repair/inspection/project/other；points 1..100000；max_per_month 可空；is_active；version 乐观锁）' },
  { name: 'incentive_accounts', migration: '0015_repair_incentive', backup: BACKUP_STRATEGY, description: '积分账户（IAC-xxxx；user_id 唯一 FK users；department_id FK SET NULL；balance/total_earned/total_spent 非负且 total_earned = balance + total_spent；version 乐观锁）' },
  { name: 'incentive_rewards', migration: '0015_repair_incentive', backup: BACKUP_STRATEGY, description: '积分兑换奖品（IRW-xxxx；code 唯一；category daily/office/equipment/voucher/other；points_cost/stock/redeemed_count；is_active；version 乐观锁）' },
  { name: 'incentive_redemptions', migration: '0015_repair_incentive', backup: BACKUP_STRATEGY, description: '积分兑换申请（IRD-xxxx；reward/account/user FK；quantity 1..10；total_points = points_cost * quantity；pending_review/approved/issued/verified/rejected/cancelled 状态机与审签人/时间；version 乐观锁）' },
  { name: 'incentive_ledger', migration: '0015_repair_incentive', backup: BACKUP_STRATEGY, description: '积分流水（ILD-xxxx；只追加；entry_type earn/redeem/refund/adjust 符号 CHECK；balance_after；source_type/source_id 部分唯一防重复发放；rule/redemption FK SET NULL）' },
  { name: 'medical_equipment_intake_batches', migration: '0016_asset_ledgers', backup: BACKUP_STRATEGY, description: '医械验收入库批次（MEB-xxxx；batch_no 唯一；supplier/department FK；item_count/total_amount 非负；status draft/completed/cancelled；version 乐观锁）' },
  { name: 'non_medical_equipment', migration: '0016_asset_ledgers', backup: BACKUP_STRATEGY, description: '非医疗设备台账（NME-xxxx；asset_code 唯一；category_id FK asset_categories；status 7 值；intake_batch_id FK；version 乐观锁）' },
  { name: 'non_medical_equipment_history', migration: '0016_asset_ledgers', backup: BACKUP_STRATEGY, description: '非医疗设备履历（non_medical_equipment_id + equipment_version 唯一；action create/update/status_change/change；只追加）' },
  { name: 'non_medical_equipment_intake_batches', migration: '0016_asset_ledgers', backup: BACKUP_STRATEGY, description: '非医验收入库批次（NEB-xxxx；batch_no 唯一；status draft/completed/cancelled；version 乐观锁）' },
  { name: 'non_medical_equipment_changes', migration: '0016_asset_ledgers', backup: BACKUP_STRATEGY, description: '非医设备变更申请（NEC-xxxx；change_type transfer/assign/return/repair/scrap/dispose；pending/approved/rejected/cancelled；version 乐观锁）' },
  { name: 'non_medical_equipment_inventories', migration: '0016_asset_ledgers', backup: BACKUP_STRATEGY, description: '非医设备盘点单（NEI-xxxx；status draft/in_progress/completed/cancelled；started_by/completed_by FK；version 乐观锁）' },
  { name: 'non_medical_equipment_inventory_items', migration: '0016_asset_ledgers', backup: BACKUP_STRATEGY, description: '非医盘点明细（inventory_id FK CASCADE；equipment_id FK；UNIQUE(inventory_id, equipment_id)；result pending/matched/mismatch/missing/surplus）' },
  { name: 'terminal_devices', migration: '0016_asset_ledgers', backup: BACKUP_STRATEGY, description: '终端设备台账（TRM-xxxx；asset_code 唯一；device_type 六类；ip/mac 格式 CHECK；status 7 值；intake_batch_id FK；version 乐观锁）' },
  { name: 'terminal_devices_history', migration: '0016_asset_ledgers', backup: BACKUP_STRATEGY, description: '终端设备履历（terminal_device_id + device_version 唯一；action create/update/status_change/change；只追加）' },
  { name: 'terminal_intake_batches', migration: '0016_asset_ledgers', backup: BACKUP_STRATEGY, description: '终端验收入库批次（TEB-xxxx；batch_no 唯一；status draft/completed/cancelled；version 乐观锁）' },
  { name: 'terminal_changes', migration: '0016_asset_ledgers', backup: BACKUP_STRATEGY, description: '终端设备变更申请（TEC-xxxx；device_id FK terminal_devices；change_type 六类；pending/approved/rejected/cancelled；version 乐观锁）' },
  { name: 'terminal_inventories', migration: '0016_asset_ledgers', backup: BACKUP_STRATEGY, description: '终端设备盘点单（TEI-xxxx；status draft/in_progress/completed/cancelled；version 乐观锁）' },
  { name: 'terminal_inventory_items', migration: '0016_asset_ledgers', backup: BACKUP_STRATEGY, description: '终端盘点明细（inventory_id FK CASCADE；device_id FK；UNIQUE(inventory_id, device_id)；result 五值）' },
  { name: 'finance_fixed_asset_history', migration: '0016_asset_ledgers', backup: BACKUP_STRATEGY, description: '固定资产履历（asset_id + asset_version 唯一；action 9 值；from_status/to_status；只追加）' },
  { name: 'finance_fixed_asset_changes', migration: '0016_asset_ledgers', backup: BACKUP_STRATEGY, description: '固定资产变更申请（FAC-xxxx；asset_id/target_asset_id FK；change_type 七类；amount 非负；0020 增 allocated_amount 非负 / allocation_ratio 0..100（拆分/合并分摊）；pending/approved/rejected/cancelled；version 乐观锁）' },
  { name: 'finance_fixed_asset_inventories', migration: '0016_asset_ledgers', backup: BACKUP_STRATEGY, description: '固定资产盘点单（FAI-xxxx；status draft/in_progress/completed/cancelled；version 乐观锁）' },
  { name: 'finance_fixed_asset_inventory_items', migration: '0016_asset_ledgers', backup: BACKUP_STRATEGY, description: '固定资产盘点明细（inventory_id FK CASCADE；asset_id FK；UNIQUE(inventory_id, asset_id)；result 五值）' },
  { name: 'finance_fixed_asset_import_batches', migration: '0016_asset_ledgers', backup: BACKUP_STRATEGY, description: '固定资产导入批次（FIM-xxxx；batch_no 唯一；total_rows/matched_count/created_count/error_count 非负；0020 增 import_mode 仅 merge_by_card_no；status draft/processing/completed/cancelled；version 乐观锁）' },
  { name: 'finance_fixed_asset_import_rows', migration: '0016_asset_ledgers', backup: BACKUP_STRATEGY, description: '固定资产导入明细行（batch_id FK CASCADE；row_no>0；UNIQUE(batch_id, row_no)；match_type 四值；matched/created_asset_id FK SET NULL）' },
  { name: 'finance_fixed_asset_reconciliations', migration: '0016_asset_ledgers', backup: BACKUP_STRATEGY, description: '固定资产对账单（FAR-xxxx；period YYYY-MM；status draft/in_progress/balanced/unbalanced/closed/cancelled（0019 放开 cancelled）；difference = ledger_total - finance_total；version 乐观锁）' },
  { name: 'pgmigrations', migration: 'node-pg-migrate ledger', backup: BACKUP_STRATEGY, description: '迁移账本（工具维护）' },
];

export const MIGRATIONS: readonly { readonly version: string; readonly file: string; readonly tables: readonly string[] }[] = [
  { version: '0001', file: '0001_init_core.ts', tables: ['schema_versions', 'idempotency_keys', 'outbox_events', 'audit_logs'] },
  {
    version: '0002',
    file: '0002_auth_rbac.ts',
    tables: ['users', 'roles', 'permissions', 'role_permissions', 'user_roles', 'auth_sessions', 'dictionaries', 'site_settings'],
  },
  {
    version: '0003',
    file: '0003_approvals_sample.ts',
    tables: ['approval_applications', 'approval_procurement_increase_details', 'approval_attachments', 'approval_audit_logs'],
  },
  {
    version: '0004',
    file: '0004_masterdata_equipment.ts',
    tables: ['equipment_categories', 'departments', 'staff', 'suppliers', 'equipment', 'equipment_history'],
  },
  {
    version: '0005',
    file: '0005_workorders.ts',
    tables: ['workorders', 'workorder_history'],
  },
  {
    version: '0006',
    file: '0006_approvals_six_types.ts',
    tables: [
      'approval_part_replacement_details',
      'approval_part_replacement_quotations',
      'approval_scrap_disposal_details',
      'approval_loan_extension_details',
      'approval_overdue_filing_details',
      'approval_overdue_filing_parts',
      'approval_return_factory_repair_details',
    ],
  },
  {
    version: '0007',
    file: '0007_notices.ts',
    tables: ['notices', 'notice_reads'],
  },
  {
    version: '0008',
    file: '0008_attachments.ts',
    tables: ['attachments'],
  },
  {
    version: '0009',
    file: '0009_inspections.ts',
    tables: ['inspection_plans', 'inspection_plan_items', 'inspection_tasks', 'inspection_task_items', 'inspection_risks', 'inspection_risk_logs'],
  },
  {
    version: '0010',
    file: '0010_lifecycle.ts',
    tables: [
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
    ],
  },
  {
    version: '0011',
    file: '0011_projects.ts',
    tables: ['projects', 'project_milestones', 'project_weekly_reports', 'tenders', 'tender_bidders'],
  },
  {
    version: '0012',
    file: '0012_finance.ts',
    tables: ['finance_contracts', 'finance_contract_changes', 'finance_invoices', 'finance_budgets', 'finance_fixed_assets', 'finance_depreciation_entries'],
  },
  {
    version: '0013',
    file: '0013_negotiation.ts',
    tables: [
      'negotiations',
      'negotiation_rounds',
      'negotiation_quotes',
      'negotiation_logs',
      'negotiation_signoffs',
      'negotiation_participants',
      'negotiation_recordings',
    ],
  },
  {
    version: '0014',
    file: '0014_portal.ts',
    tables: [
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
    ],
  },
  {
    version: '0015',
    file: '0015_repair_incentive.ts',
    tables: ['incentive_point_rules', 'incentive_accounts', 'incentive_rewards', 'incentive_redemptions', 'incentive_ledger'],
  },
  {
    version: '0016',
    file: '0016_asset_ledgers.ts',
    tables: [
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
    ],
  },
  {
    version: '0019',
    file: '0019_fixed_asset_ops.ts',
    tables: [],
  },
  {
    version: '0020',
    file: '0020_fixed_asset_allocations_and_import_mode.ts',
    tables: [],
  },
];

/**
 * JSONB 白名单例外（蓝图 §2.3 第 3 条）：只整取整存、永不查询；新增需评审。
 * - outbox_events.event_data：投递信封（OutboxWorker 原样读取后投递；不参与 WHERE/ORDER BY/JOIN/索引）。
 */
export const JSONB_WHITELIST: readonly JsonbColumnRegistration[] = [
  {
    table: 'outbox_events',
    column: 'event_data',
    purpose: 'outbox 投递信封（投递载荷，整取整存；仅作投递信封、永不查询）',
    queryPolicy: 'never_queried_as_predicate',
    approved: 'S1 评审（PM 验收 2026-12-28：登记为白名单例外）',
  },
  {
    table: 'idempotency_keys',
    column: 'result_body',
    purpose: '幂等键首次成功响应体（整取整存回放）',
    queryPolicy: 'never_queried_as_predicate',
    approved: 'S1 核心表设计（幂等回放需要；登记为白名单例外）',
  },
  {
    table: 'audit_logs',
    column: 'detail',
    purpose: '审计明细（只追加、整存整取）',
    queryPolicy: 'never_queried_as_predicate',
    approved: 'S1 核心表设计（审计明细；登记为白名单例外）',
  },
];

export function registeredTableNames(): readonly string[] {
  return TABLES.map((t) => t.name);
}

export function isJsonbColumnRegistered(table: string, column: string): boolean {
  return JSONB_WHITELIST.some((c) => c.table === table && c.column === column);
}
