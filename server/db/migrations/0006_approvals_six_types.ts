/**
 * 数据库迁移：0006_approvals_six_types
 * S3-c 审批 6 类铺开（蓝图 §3.6 / §4 approvals）：
 * - 扩展 approval_applications.type CHECK 为 6 类（procurement_increase / part_replacement / scrap_disposal /
 *   loan_extension / overdue_filing / return_factory_repair）；
 * - 为既有 procurement_increase 明细表补充 v1 论证扩展列（预算池/同类存量/效益/场地/资质/借调/风险/AI 报告等）；
 * - 新增 5 张分类型明细表 + 2 张关系型子表（供应商报价、替换零部件清单），全部规范列、金额 NUMERIC(14,2)，禁 JSONB/payload；
 * - 约束下沉 PG：PK、NOT NULL、CHECK、FK（application_id ON DELETE CASCADE ON UPDATE CASCADE）；每表 created_at/updated_at TIMESTAMPTZ；
 * - 不新增权限点（沿用 0003 的 approval:read/create/decide/archive；权限总数保持 28 / role_permissions 76，含 0008 附件权限）。
 * down 可逆：删除新增表/列并恢复 approval_applications_type_valid 为单类。
 */

const PROCUREMENT_EXTRA_COLUMNS: readonly { name: string; ddl: string }[] = [
  { name: 'target_equipment_name', ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: 'target_model', ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: 'target_count', ddl: 'INTEGER NOT NULL DEFAULT 1' },
  { name: 'estimated_budget', ddl: 'NUMERIC(14, 2)' },
  { name: 'clinical_necessity_reason', ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: 'borrowing_history_summary', ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: 'clinical_risk_analysis', ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: 'ai_recommendation_report', ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: 'budget_pool_id', ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: 'budget_pool_name', ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: 'budget_available_snapshot', ddl: 'NUMERIC(14, 2)' },
  { name: 'same_category_stock_count', ddl: 'INTEGER' },
  { name: 'same_category_avg_utilization', ddl: 'NUMERIC(5, 2)' },
  { name: 'expected_monthly_exams', ddl: 'INTEGER NOT NULL DEFAULT 180' },
  { name: 'expected_unit_fee', ddl: 'NUMERIC(14, 2) NOT NULL DEFAULT 180.00' },
  { name: 'estimated_payback_months', ddl: 'NUMERIC(8, 1)' },
  { name: 'site_preparation_status', ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: 'staff_qualification_status', ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: 'source_replacement_demand_id', ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: 'source_scrap_order_id', ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: 'linked_scrap_order_id', ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: 'scene_photo', ddl: "TEXT NOT NULL DEFAULT ''" },
];

export const up = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  const addCols = PROCUREMENT_EXTRA_COLUMNS.map((c) => `ADD COLUMN IF NOT EXISTS ${c.name} ${c.ddl}`).join(',\n      ');
  pgm.sql(`
    -- 1) 扩展审批类型枚举为 6 类
    ALTER TABLE approval_applications DROP CONSTRAINT approval_applications_type_valid;
    ALTER TABLE approval_applications
      ADD CONSTRAINT approval_applications_type_valid CHECK (
        type IN ('procurement_increase', 'part_replacement', 'scrap_disposal', 'loan_extension', 'overdue_filing', 'return_factory_repair')
      );

    -- 2) 采购增配明细表补充 v1 论证扩展列（全部可空或有默认值，兼容既有数据）
    ALTER TABLE approval_procurement_increase_details
      ${addCols};
    ALTER TABLE approval_procurement_increase_details
      ADD CONSTRAINT approval_pid_extended_non_negative CHECK (
        (estimated_budget IS NULL OR estimated_budget >= 0)
        AND (target_count BETWEEN 1 AND 10000)
        AND (budget_available_snapshot IS NULL OR budget_available_snapshot >= 0)
        AND (same_category_stock_count IS NULL OR same_category_stock_count BETWEEN 0 AND 100000)
        AND (same_category_avg_utilization IS NULL OR same_category_avg_utilization BETWEEN 0 AND 100)
        AND expected_monthly_exams BETWEEN 0 AND 10000000
        AND expected_unit_fee >= 0
        AND (estimated_payback_months IS NULL OR estimated_payback_months >= 0)
      ),
      ADD CONSTRAINT approval_pid_extended_text_lengths CHECK (
        length(target_equipment_name) <= 120
        AND length(target_model) <= 120
        AND length(clinical_necessity_reason) <= 4000
        AND length(borrowing_history_summary) <= 4000
        AND length(clinical_risk_analysis) <= 4000
        AND length(ai_recommendation_report) <= 8000
        AND length(budget_pool_id) <= 64
        AND length(budget_pool_name) <= 200
        AND length(site_preparation_status) <= 2000
        AND length(staff_qualification_status) <= 2000
        AND length(source_replacement_demand_id) <= 64
        AND length(source_scrap_order_id) <= 64
        AND length(linked_scrap_order_id) <= 64
        AND length(scene_photo) <= 255
      );

    -- 3) 高额配件更换 / 重大维修明细（part_replacement）
    CREATE TABLE approval_part_replacement_details (
      application_id                 TEXT PRIMARY KEY REFERENCES approval_applications (id) ON DELETE CASCADE ON UPDATE CASCADE,
      equipment_name                 TEXT NOT NULL,
      equipment_model                TEXT NOT NULL DEFAULT '',
      equipment_sn                   TEXT NOT NULL DEFAULT '',
      equipment_location             TEXT NOT NULL DEFAULT '',
      equipment_purchase_price       NUMERIC(14, 2),
      equipment_purchase_date        DATE,
      equipment_cumulative_maintenance_cost NUMERIC(14, 2),
      part_name                      TEXT NOT NULL,
      part_model                     TEXT NOT NULL DEFAULT '',
      part_estimated_cost            NUMERIC(14, 2) NOT NULL,
      fault_symptoms                 TEXT NOT NULL,
      technical_assessment           TEXT NOT NULL,
      downtime_impact                TEXT NOT NULL DEFAULT '',
      scene_photo                    TEXT NOT NULL DEFAULT '',
      created_at                     TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at                     TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT approval_prd_equipment_name_len CHECK (length(btrim(equipment_name)) BETWEEN 1 AND 200),
      CONSTRAINT approval_prd_part_name_len CHECK (length(btrim(part_name)) BETWEEN 1 AND 200),
      CONSTRAINT approval_prd_part_cost_non_negative CHECK (part_estimated_cost >= 0),
      CONSTRAINT approval_prd_equipment_money_non_negative CHECK (
        (equipment_purchase_price IS NULL OR equipment_purchase_price >= 0)
        AND (equipment_cumulative_maintenance_cost IS NULL OR equipment_cumulative_maintenance_cost >= 0)
      ),
      CONSTRAINT approval_prd_required_text CHECK (
        length(btrim(fault_symptoms)) BETWEEN 5 AND 4000 AND length(btrim(technical_assessment)) BETWEEN 10 AND 8000
      ),
      CONSTRAINT approval_prd_text_lengths CHECK (
        length(equipment_model) <= 200 AND length(equipment_sn) <= 120 AND length(equipment_location) <= 200
        AND length(part_model) <= 200 AND length(downtime_impact) <= 2000 AND length(scene_photo) <= 255
      )
    );
    CREATE INDEX approval_prd_equipment_idx ON approval_part_replacement_details (equipment_name);
    CREATE INDEX approval_prd_part_idx ON approval_part_replacement_details (part_name);

    -- 3.1) 配件更换供应商报价（关系型子表，替代 v1 supplierQuotations 数组；禁 JSONB）
    CREATE TABLE approval_part_replacement_quotations (
      application_id   TEXT NOT NULL REFERENCES approval_applications (id) ON DELETE CASCADE ON UPDATE CASCADE,
      seq              INTEGER NOT NULL,
      supplier         TEXT NOT NULL,
      part_model       TEXT NOT NULL DEFAULT '',
      price            NUMERIC(14, 2) NOT NULL,
      lead_time_days   INTEGER NOT NULL DEFAULT 0,
      warranty_months  INTEGER NOT NULL DEFAULT 0,
      is_recommended   BOOLEAN NOT NULL DEFAULT false,
      notes            TEXT NOT NULL DEFAULT '',
      created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (application_id, seq),
      CONSTRAINT approval_prq_seq_valid CHECK (seq BETWEEN 1 AND 20),
      CONSTRAINT approval_prq_supplier_len CHECK (length(btrim(supplier)) BETWEEN 1 AND 200),
      CONSTRAINT approval_prq_price_non_negative CHECK (price >= 0),
      CONSTRAINT approval_prq_lead_time_valid CHECK (lead_time_days BETWEEN 0 AND 3650),
      CONSTRAINT approval_prq_warranty_valid CHECK (warranty_months BETWEEN 0 AND 120),
      CONSTRAINT approval_prq_text_lengths CHECK (length(part_model) <= 200 AND length(notes) <= 1000)
    );
    CREATE INDEX approval_prq_recommended_idx ON approval_part_replacement_quotations (application_id, is_recommended DESC, seq);

    -- 4) 设备报废技术鉴定明细（scrap_disposal）
    CREATE TABLE approval_scrap_disposal_details (
      application_id                      TEXT PRIMARY KEY REFERENCES approval_applications (id) ON DELETE CASCADE ON UPDATE CASCADE,
      equipment_name                      TEXT NOT NULL,
      equipment_model                     TEXT NOT NULL DEFAULT '',
      equipment_sn                        TEXT NOT NULL DEFAULT '',
      equipment_location                  TEXT NOT NULL DEFAULT '',
      equipment_purchase_price            NUMERIC(14, 2),
      equipment_purchase_date             DATE,
      equipment_cumulative_maintenance_cost NUMERIC(14, 2),
      scrap_category                      TEXT NOT NULL DEFAULT 'beyond_repair',
      technical_evaluation                TEXT NOT NULL,
      salvage_value_estimate              NUMERIC(14, 2) NOT NULL DEFAULT 0,
      safety_hazard_notice                TEXT NOT NULL DEFAULT '',
      suggested_disposal_way              TEXT NOT NULL DEFAULT 'recycle_parts',
      scene_photo                         TEXT NOT NULL DEFAULT '',
      created_at                          TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at                          TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT approval_sdd_equipment_name_len CHECK (length(btrim(equipment_name)) BETWEEN 1 AND 200),
      CONSTRAINT approval_sdd_scrap_category_valid CHECK (scrap_category IN ('beyond_repair', 'obsolete_parts_unavailable', 'safety_hazard', 'economically_unfeasible')),
      CONSTRAINT approval_sdd_disposal_way_valid CHECK (suggested_disposal_way IN ('recycle_parts', 'hazardous_waste', 'auction', 'scrap_destroy')),
      CONSTRAINT approval_sdd_evaluation_len CHECK (length(btrim(technical_evaluation)) BETWEEN 10 AND 8000),
      CONSTRAINT approval_sdd_salvage_non_negative CHECK (salvage_value_estimate >= 0),
      CONSTRAINT approval_sdd_equipment_money_non_negative CHECK (
        (equipment_purchase_price IS NULL OR equipment_purchase_price >= 0)
        AND (equipment_cumulative_maintenance_cost IS NULL OR equipment_cumulative_maintenance_cost >= 0)
      ),
      CONSTRAINT approval_sdd_text_lengths CHECK (
        length(equipment_model) <= 200 AND length(equipment_sn) <= 120 AND length(equipment_location) <= 200
        AND length(safety_hazard_notice) <= 2000 AND length(scene_photo) <= 255
      )
    );
    CREATE INDEX approval_sdd_category_idx ON approval_scrap_disposal_details (scrap_category);

    -- 5) 应急借用延期特批明细（loan_extension）
    CREATE TABLE approval_loan_extension_details (
      application_id       TEXT PRIMARY KEY REFERENCES approval_applications (id) ON DELETE CASCADE ON UPDATE CASCADE,
      equipment_name       TEXT NOT NULL,
      equipment_model      TEXT NOT NULL DEFAULT '',
      equipment_sn         TEXT NOT NULL DEFAULT '',
      equipment_location   TEXT NOT NULL DEFAULT '',
      loan_id              TEXT NOT NULL DEFAULT '',
      original_due_date    DATE,
      requested_due_date   DATE NOT NULL,
      extension_reason     TEXT NOT NULL,
      scene_photo          TEXT NOT NULL DEFAULT '',
      created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT approval_led_equipment_name_len CHECK (length(btrim(equipment_name)) BETWEEN 1 AND 200),
      CONSTRAINT approval_led_due_order CHECK (original_due_date IS NULL OR requested_due_date >= original_due_date),
      CONSTRAINT approval_led_reason_len CHECK (length(btrim(extension_reason)) BETWEEN 10 AND 4000),
      CONSTRAINT approval_led_text_lengths CHECK (
        length(equipment_model) <= 200 AND length(equipment_sn) <= 120 AND length(equipment_location) <= 200
        AND length(loan_id) <= 64 AND length(scene_photo) <= 255
      )
    );
    CREATE INDEX approval_led_due_idx ON approval_loan_extension_details (requested_due_date);

    -- 6) 超期服役整修与稳定性备案明细（overdue_filing）
    CREATE TABLE approval_overdue_filing_details (
      application_id                      TEXT PRIMARY KEY REFERENCES approval_applications (id) ON DELETE CASCADE ON UPDATE CASCADE,
      equipment_name                      TEXT NOT NULL,
      equipment_model                     TEXT NOT NULL DEFAULT '',
      equipment_sn                        TEXT NOT NULL DEFAULT '',
      equipment_location                  TEXT NOT NULL DEFAULT '',
      equipment_purchase_price            NUMERIC(14, 2),
      equipment_purchase_date             DATE,
      equipment_cumulative_maintenance_cost NUMERIC(14, 2),
      overdue_years                       NUMERIC(5, 2) NOT NULL DEFAULT 0,
      original_lifespan_years             NUMERIC(5, 2) NOT NULL DEFAULT 0,
      refurbish_date                      DATE,
      refurbish_provider                  TEXT NOT NULL DEFAULT '',
      refurbish_summary                   TEXT NOT NULL DEFAULT '',
      refurbish_cost                      NUMERIC(14, 2) NOT NULL DEFAULT 0,
      stability_test_date                 DATE,
      stability_test_agency               TEXT NOT NULL,
      stability_test_report_no            TEXT NOT NULL,
      continuous_run_hours                INTEGER NOT NULL DEFAULT 72,
      electrical_safety_standard          TEXT NOT NULL DEFAULT '',
      extended_valid_until                DATE NOT NULL,
      monitoring_frequency                TEXT NOT NULL DEFAULT 'MONTHLY',
      filing_no                           TEXT NOT NULL DEFAULT '',
      technical_assessment                TEXT NOT NULL DEFAULT '',
      scene_photo                         TEXT NOT NULL DEFAULT '',
      created_at                          TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at                          TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT approval_ofd_equipment_name_len CHECK (length(btrim(equipment_name)) BETWEEN 1 AND 200),
      CONSTRAINT approval_ofd_years_non_negative CHECK (overdue_years >= 0 AND original_lifespan_years >= 0),
      CONSTRAINT approval_ofd_cost_non_negative CHECK (refurbish_cost >= 0),
      CONSTRAINT approval_ofd_run_hours_valid CHECK (continuous_run_hours BETWEEN 0 AND 10000),
      CONSTRAINT approval_ofd_monitoring_valid CHECK (monitoring_frequency IN ('MONTHLY', 'BIMONTHLY', 'QUARTERLY')),
      CONSTRAINT approval_ofd_agency_report_required CHECK (length(btrim(stability_test_agency)) BETWEEN 1 AND 200 AND length(btrim(stability_test_report_no)) BETWEEN 1 AND 120),
      CONSTRAINT approval_ofd_equipment_money_non_negative CHECK (
        (equipment_purchase_price IS NULL OR equipment_purchase_price >= 0)
        AND (equipment_cumulative_maintenance_cost IS NULL OR equipment_cumulative_maintenance_cost >= 0)
      ),
      CONSTRAINT approval_ofd_text_lengths CHECK (
        length(equipment_model) <= 200 AND length(equipment_sn) <= 120 AND length(equipment_location) <= 200
        AND length(refurbish_provider) <= 200 AND length(refurbish_summary) <= 4000
        AND length(electrical_safety_standard) <= 2000 AND length(filing_no) <= 64
        AND length(technical_assessment) <= 8000 AND length(scene_photo) <= 255
      )
    );
    CREATE INDEX approval_ofd_valid_idx ON approval_overdue_filing_details (extended_valid_until);

    -- 6.1) 替换零部件清单（关系型子表，替代 v1 partsReplacedList 数组；禁 JSONB）
    CREATE TABLE approval_overdue_filing_parts (
      application_id  TEXT NOT NULL REFERENCES approval_applications (id) ON DELETE CASCADE ON UPDATE CASCADE,
      seq             INTEGER NOT NULL,
      part_name       TEXT NOT NULL,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (application_id, seq),
      CONSTRAINT approval_ofp_seq_valid CHECK (seq BETWEEN 1 AND 50),
      CONSTRAINT approval_ofp_part_name_len CHECK (length(btrim(part_name)) BETWEEN 1 AND 200)
    );
    CREATE INDEX approval_ofp_app_idx ON approval_overdue_filing_parts (application_id, seq);

    -- 7) 精密器械返厂大修明细（return_factory_repair；v1 overdueFilingDetails 嵌套字段扁平化为规范列）
    CREATE TABLE approval_return_factory_repair_details (
      application_id                TEXT PRIMARY KEY REFERENCES approval_applications (id) ON DELETE CASCADE ON UPDATE CASCADE,
      target_equipment_id           TEXT NOT NULL DEFAULT '',
      target_equipment_name         TEXT NOT NULL,
      target_model                  TEXT NOT NULL DEFAULT '',
      target_count                  INTEGER NOT NULL DEFAULT 1,
      target_vendor                 TEXT NOT NULL,
      vendor_contact                TEXT NOT NULL DEFAULT '',
      vendor_phone                  TEXT NOT NULL DEFAULT '',
      estimated_budget              NUMERIC(14, 2) NOT NULL,
      estimated_cost                NUMERIC(14, 2),
      original_price                NUMERIC(14, 2) NOT NULL DEFAULT 0,
      warranty_months               INTEGER NOT NULL DEFAULT 12,
      drafted_by                    TEXT NOT NULL DEFAULT '',
      drafted_role                  TEXT NOT NULL DEFAULT '',
      borrowing_history_summary     TEXT NOT NULL DEFAULT '',
      clinical_necessity_reason     TEXT NOT NULL,
      clinical_risk_analysis        TEXT NOT NULL,
      ai_recommendation_report      TEXT NOT NULL DEFAULT '',
      of_filing_no                  TEXT NOT NULL DEFAULT '',
      of_original_lifespan_years    NUMERIC(5, 2),
      of_overdue_years              NUMERIC(5, 2),
      of_refurbish_date             DATE,
      of_refurbish_summary          TEXT NOT NULL DEFAULT '',
      of_stability_test_agency      TEXT NOT NULL DEFAULT '',
      of_stability_test_report_no   TEXT NOT NULL DEFAULT '',
      of_continuous_run_hours       INTEGER,
      of_drift_rate                 TEXT NOT NULL DEFAULT '',
      of_gb9706_result              TEXT NOT NULL DEFAULT '',
      of_valid_until                DATE,
      of_lead_engineer              TEXT NOT NULL DEFAULT '',
      of_monitoring_frequency       TEXT NOT NULL DEFAULT '',
      of_approval_doc_no            TEXT NOT NULL DEFAULT '',
      scene_photo                   TEXT NOT NULL DEFAULT '',
      created_at                    TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at                    TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT approval_rfd_target_name_len CHECK (length(btrim(target_equipment_name)) BETWEEN 1 AND 200),
      CONSTRAINT approval_rfd_target_count_valid CHECK (target_count BETWEEN 1 AND 100),
      CONSTRAINT approval_rfd_vendor_len CHECK (length(btrim(target_vendor)) BETWEEN 1 AND 200),
      CONSTRAINT approval_rfd_budget_non_negative CHECK (estimated_budget >= 0),
      CONSTRAINT approval_rfd_other_money_non_negative CHECK (
        (estimated_cost IS NULL OR estimated_cost >= 0)
        AND original_price >= 0
      ),
      CONSTRAINT approval_rfd_warranty_valid CHECK (warranty_months BETWEEN 0 AND 120),
      CONSTRAINT approval_rfd_reason_len CHECK (
        length(btrim(clinical_necessity_reason)) BETWEEN 10 AND 8000 AND length(btrim(clinical_risk_analysis)) BETWEEN 5 AND 8000
      ),
      CONSTRAINT approval_rfd_of_hours_valid CHECK (of_continuous_run_hours IS NULL OR of_continuous_run_hours BETWEEN 0 AND 10000),
      CONSTRAINT approval_rfd_of_frequency_valid CHECK (of_monitoring_frequency IN ('', 'MONTHLY', 'BIMONTHLY', 'QUARTERLY')),
      CONSTRAINT approval_rfd_text_lengths CHECK (
        length(target_equipment_id) <= 64 AND length(target_model) <= 200 AND length(vendor_contact) <= 120
        AND length(vendor_phone) <= 60 AND length(drafted_by) <= 100 AND length(drafted_role) <= 120
        AND length(borrowing_history_summary) <= 4000 AND length(ai_recommendation_report) <= 8000
        AND length(of_filing_no) <= 64 AND length(of_refurbish_summary) <= 4000
        AND length(of_stability_test_agency) <= 200 AND length(of_stability_test_report_no) <= 120
        AND length(of_drift_rate) <= 120 AND length(of_gb9706_result) <= 120 AND length(of_lead_engineer) <= 100
        AND length(of_approval_doc_no) <= 120 AND length(scene_photo) <= 255
      )
    );
    CREATE INDEX approval_rfd_vendor_idx ON approval_return_factory_repair_details (target_vendor);
    CREATE INDEX approval_rfd_equipment_idx ON approval_return_factory_repair_details (target_equipment_name);

    INSERT INTO schema_versions (version, description) VALUES ('0006', 'S3-c approvals six types: type enum extended + procurement extended columns + 5 detail tables + 2 child tables');
  `);
};

export const down = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  const dropCols = PROCUREMENT_EXTRA_COLUMNS.map((c) => `DROP COLUMN IF EXISTS ${c.name}`).join(',\n      ');
  pgm.sql(`
    DELETE FROM schema_versions WHERE version = '0006';
    DROP TABLE IF EXISTS approval_return_factory_repair_details;
    DROP TABLE IF EXISTS approval_overdue_filing_parts;
    DROP TABLE IF EXISTS approval_overdue_filing_details;
    DROP TABLE IF EXISTS approval_loan_extension_details;
    DROP TABLE IF EXISTS approval_scrap_disposal_details;
    DROP TABLE IF EXISTS approval_part_replacement_quotations;
    DROP TABLE IF EXISTS approval_part_replacement_details;
    ALTER TABLE approval_procurement_increase_details
      DROP CONSTRAINT IF EXISTS approval_pid_extended_non_negative,
      DROP CONSTRAINT IF EXISTS approval_pid_extended_text_lengths,
      ${dropCols};
    ALTER TABLE approval_applications DROP CONSTRAINT approval_applications_type_valid;
    ALTER TABLE approval_applications
      ADD CONSTRAINT approval_applications_type_valid CHECK (type IN ('procurement_increase'));
  `);
};
