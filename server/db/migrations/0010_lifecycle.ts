/**
 * 数据库迁移：0010_lifecycle
 * S5-a 设备全生命周期（lifecycle）：维保 / 强检 / 计量 / 报废 / 应急调配 / 备件库存。
 * - lifecycle_maintenance_plans：维保计划（id MP-xxxx；equipment_id/supplier_id FK RESTRICT；frequency monthly/quarterly/semi_annual/annual；
 *   next_due_date 到期提醒；status active/inactive；version 乐观锁）
 * - lifecycle_maintenance_records：维保记录（MR-xxxx；plan_id 可空 FK SET NULL；equipment_id FK RESTRICT；maintenance_type preventive/corrective/inspection；
 *   cost NUMERIC(14,2)；status completed/cancelled；version 乐观锁）
 * - lifecycle_mandatory_inspections：强检计划/记录（id SI-xxxx；equipment_id FK RESTRICT；inspection_type 强制检定类别；cycle_months 1..120；
 *   last_inspected_on/next_due_on DATE；status planned/certified/overdue/suspended；result passed/failed/pending；version 乐观锁）
 * - lifecycle_measuring_instruments：计量器具台账（id MI-xxxx；equipment_id 可空 FK RESTRICT；name/code 唯一；range_text/accuracy_class；
 *   calibration_cycle_months 1..120；last_calibrated_on/next_due_on DATE；status active/retired；version 乐观锁）
 * - lifecycle_calibration_records：计量校准记录（CR-xxxx；instrument_id FK CASCADE；calibrated_on DATE；result passed/failed/adjusted；
 *   certificate_no；cost NUMERIC(14,2)；calibrated_by FK users RESTRICT；version 乐观锁）
 * - lifecycle_scrap_requests：报废申请（id SR-xxxx；equipment_id FK RESTRICT；approval_id 仅记录 0006 scrap_disposal 审批单号；reason；
 *   appraisal_note 技术鉴定；salvage_value NUMERIC(14,2)；disposal_method；status draft/pending/approved/rejected/disposed；version 乐观锁）
 * - lifecycle_scrap_disposals：报废处置单（SD-xxxx；scrap_request_id FK CASCADE；disposed_on DATE；disposal_method；salvage_income NUMERIC(14,2)；
 *   handled_by FK users RESTRICT；version 乐观锁）
 * - lifecycle_loans：应急调配/借用（id LN-xxxx；equipment_id FK RESTRICT；from_department_id/to_department_id FK RESTRICT；borrower_name；
 *   loaned_on/due_on DATE；returned_on DATE；status pending/approved/loaned/returned/overdue/cancelled；approval_id 仅记录 loan_extension 审批单号；
 *   version 乐观锁）
 * - lifecycle_loan_events：调配流转日志（BIGSERIAL PK；loan_id FK CASCADE；loan_version；action create/approve/loan/return/extend/cancel；只追加）
 * - lifecycle_spare_parts：备件目录（id SP-xxxx；code 唯一；name；specification；unit；category；safety_stock 安全库存；unit_price NUMERIC(14,2)；
 *   status active/inactive；version 乐观锁）
 * - lifecycle_spare_part_stock：备件库存（part_id PK/UNIQUE FK CASCADE；quantity 非负；location；version 乐观锁）
 * - lifecycle_spare_part_movements：备件出入库流水（BIGSERIAL PK；part_id FK RESTRICT；movement_type in/out/adjust；quantity 正数；stock_after 非负；
 *   ref_type/ref_id 业务关联；operator_id FK users RESTRICT；只追加）
 * 约束下沉 PG：PK、NOT NULL、CHECK、UNIQUE、FK；每表 created_at/updated_at TIMESTAMPTZ；无 JSONB/payload 列；金额 NUMERIC(14,2)。
 * 种子：仅 lifecycle:read / lifecycle:write 及角色映射（ON CONFLICT DO NOTHING）。
 */
import { PERMISSIONS, PERMISSION_CATALOG } from '../../shared/rbac.js';
import { seedRolePermissions } from '../seed-data.js';

const sqlLiteral = (v: string): string => `'${v.replace(/'/g, "''")}'`;

const LIFECYCLE_PERMISSION_KEYS = [PERMISSIONS.LIFECYCLE_READ, PERMISSIONS.LIFECYCLE_WRITE] as const;

export const up = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  const newPermSet = new Set<string>(LIFECYCLE_PERMISSION_KEYS);
  const permissionValues = PERMISSION_CATALOG.filter((p) => newPermSet.has(p.key))
    .map((p) => `(${sqlLiteral(p.key)}, ${sqlLiteral(p.module)}, ${sqlLiteral(p.description)})`)
    .join(',\n      ');
  const rolePermValues = seedRolePermissions()
    .filter((rp) => newPermSet.has(rp.permissionKey))
    .map((rp) => `(${sqlLiteral(rp.roleCode)}, ${sqlLiteral(rp.permissionKey)})`)
    .join(',\n      ');

  pgm.sql(`
    -- lifecycle_maintenance_plans：维保计划（MP-xxxx；frequency；next_due_date 到期提醒；status active/inactive）
    CREATE TABLE lifecycle_maintenance_plans (
      id              TEXT PRIMARY KEY,
      name            TEXT NOT NULL,
      equipment_id    TEXT NOT NULL REFERENCES equipment (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      supplier_id     TEXT REFERENCES suppliers (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      frequency       TEXT NOT NULL DEFAULT 'quarterly',
      next_due_date   DATE,
      description     TEXT NOT NULL DEFAULT '',
      status          TEXT NOT NULL DEFAULT 'active',
      created_by      TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version         INTEGER NOT NULL DEFAULT 1,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT lifecycle_maintenance_plans_id_format CHECK (id ~ '^MP-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT lifecycle_maintenance_plans_name_len CHECK (length(btrim(name)) BETWEEN 1 AND 120),
      CONSTRAINT lifecycle_maintenance_plans_frequency_valid CHECK (frequency IN ('monthly', 'quarterly', 'semi_annual', 'annual')),
      CONSTRAINT lifecycle_maintenance_plans_description_len CHECK (length(description) <= 2000),
      CONSTRAINT lifecycle_maintenance_plans_status_valid CHECK (status IN ('active', 'inactive')),
      CONSTRAINT lifecycle_maintenance_plans_version_positive CHECK (version > 0)
    );
    CREATE INDEX lifecycle_maintenance_plans_equipment_idx ON lifecycle_maintenance_plans (equipment_id);
    CREATE INDEX lifecycle_maintenance_plans_supplier_idx ON lifecycle_maintenance_plans (supplier_id);
    CREATE INDEX lifecycle_maintenance_plans_created_by_idx ON lifecycle_maintenance_plans (created_by);
    CREATE INDEX lifecycle_maintenance_plans_status_idx ON lifecycle_maintenance_plans (status, next_due_date ASC NULLS LAST, id DESC);

    -- lifecycle_maintenance_records：维保记录（MR-xxxx；maintenance_type preventive/corrective/inspection；status completed/cancelled）
    CREATE TABLE lifecycle_maintenance_records (
      id                TEXT PRIMARY KEY,
      plan_id           TEXT REFERENCES lifecycle_maintenance_plans (id) ON DELETE SET NULL ON UPDATE CASCADE,
      equipment_id      TEXT NOT NULL REFERENCES equipment (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      maintenance_type  TEXT NOT NULL DEFAULT 'preventive',
      performed_on      DATE NOT NULL,
      performed_by_name TEXT NOT NULL DEFAULT '',
      cost              NUMERIC(14, 2) NOT NULL DEFAULT 0,
      summary           TEXT NOT NULL DEFAULT '',
      status            TEXT NOT NULL DEFAULT 'completed',
      created_by        TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version           INTEGER NOT NULL DEFAULT 1,
      created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT lifecycle_maintenance_records_id_format CHECK (id ~ '^MR-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT lifecycle_maintenance_records_type_valid CHECK (maintenance_type IN ('preventive', 'corrective', 'inspection')),
      CONSTRAINT lifecycle_maintenance_records_cost_non_negative CHECK (cost >= 0),
      CONSTRAINT lifecycle_maintenance_records_status_valid CHECK (status IN ('completed', 'cancelled')),
      CONSTRAINT lifecycle_maintenance_records_summary_len CHECK (length(summary) <= 2000 AND length(performed_by_name) <= 100),
      CONSTRAINT lifecycle_maintenance_records_version_positive CHECK (version > 0)
    );
    CREATE INDEX lifecycle_maintenance_records_plan_idx ON lifecycle_maintenance_records (plan_id);
    CREATE INDEX lifecycle_maintenance_records_equipment_idx ON lifecycle_maintenance_records (equipment_id, performed_on DESC, id DESC);
    CREATE INDEX lifecycle_maintenance_records_created_by_idx ON lifecycle_maintenance_records (created_by);

    -- lifecycle_mandatory_inspections：强检计划/检定记录（SI-xxxx；cycle_months 1..120；status planned/certified/overdue/suspended）
    CREATE TABLE lifecycle_mandatory_inspections (
      id                  TEXT PRIMARY KEY,
      equipment_id        TEXT NOT NULL REFERENCES equipment (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      inspection_type     TEXT NOT NULL,
      cycle_months        INTEGER NOT NULL DEFAULT 12,
      last_inspected_on   DATE,
      next_due_on         DATE,
      certificate_no      TEXT NOT NULL DEFAULT '',
      agency_name         TEXT NOT NULL DEFAULT '',
      result              TEXT NOT NULL DEFAULT 'pending',
      status              TEXT NOT NULL DEFAULT 'planned',
      note                TEXT NOT NULL DEFAULT '',
      created_by          TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version             INTEGER NOT NULL DEFAULT 1,
      created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT lifecycle_mandatory_inspections_id_format CHECK (id ~ '^SI-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT lifecycle_mandatory_inspections_type_len CHECK (length(btrim(inspection_type)) BETWEEN 1 AND 120),
      CONSTRAINT lifecycle_mandatory_inspections_cycle_range CHECK (cycle_months BETWEEN 1 AND 120),
      CONSTRAINT lifecycle_mandatory_inspections_result_valid CHECK (result IN ('passed', 'failed', 'pending')),
      CONSTRAINT lifecycle_mandatory_inspections_status_valid CHECK (status IN ('planned', 'certified', 'overdue', 'suspended')),
      CONSTRAINT lifecycle_mandatory_inspections_note_len CHECK (length(note) <= 2000 AND length(certificate_no) <= 120 AND length(agency_name) <= 200),
      CONSTRAINT lifecycle_mandatory_inspections_due_order CHECK (next_due_on IS NULL OR last_inspected_on IS NULL OR next_due_on >= last_inspected_on),
      CONSTRAINT lifecycle_mandatory_inspections_version_positive CHECK (version > 0)
    );
    CREATE INDEX lifecycle_mandatory_inspections_equipment_idx ON lifecycle_mandatory_inspections (equipment_id);
    CREATE INDEX lifecycle_mandatory_inspections_created_by_idx ON lifecycle_mandatory_inspections (created_by);
    CREATE INDEX lifecycle_mandatory_inspections_status_idx ON lifecycle_mandatory_inspections (status, next_due_on ASC NULLS LAST, id DESC);

    -- lifecycle_measuring_instruments：计量器具台账（MI-xxxx；code 唯一；status active/retired；next_due_on 校准到期）
    CREATE TABLE lifecycle_measuring_instruments (
      id                       TEXT PRIMARY KEY,
      code                     TEXT NOT NULL,
      name                     TEXT NOT NULL,
      equipment_id             TEXT REFERENCES equipment (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      department_id            TEXT REFERENCES departments (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      model                    TEXT NOT NULL DEFAULT '',
      range_text               TEXT NOT NULL DEFAULT '',
      accuracy_class           TEXT NOT NULL DEFAULT '',
      calibration_cycle_months INTEGER NOT NULL DEFAULT 12,
      last_calibrated_on       DATE,
      next_due_on              DATE,
      status                   TEXT NOT NULL DEFAULT 'active',
      note                     TEXT NOT NULL DEFAULT '',
      created_by               TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version                  INTEGER NOT NULL DEFAULT 1,
      created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT lifecycle_measuring_instruments_id_format CHECK (id ~ '^MI-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT lifecycle_measuring_instruments_code_format CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9_-]{1,31}$'),
      CONSTRAINT lifecycle_measuring_instruments_name_len CHECK (length(btrim(name)) BETWEEN 1 AND 120),
      CONSTRAINT lifecycle_measuring_instruments_cycle_range CHECK (calibration_cycle_months BETWEEN 1 AND 120),
      CONSTRAINT lifecycle_measuring_instruments_status_valid CHECK (status IN ('active', 'retired')),
      CONSTRAINT lifecycle_measuring_instruments_text_len CHECK (length(model) <= 120 AND length(range_text) <= 120 AND length(accuracy_class) <= 120 AND length(note) <= 2000),
      CONSTRAINT lifecycle_measuring_instruments_due_order CHECK (next_due_on IS NULL OR last_calibrated_on IS NULL OR next_due_on >= last_calibrated_on),
      CONSTRAINT lifecycle_measuring_instruments_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX lifecycle_measuring_instruments_code_key ON lifecycle_measuring_instruments (code);
    CREATE INDEX lifecycle_measuring_instruments_equipment_idx ON lifecycle_measuring_instruments (equipment_id);
    CREATE INDEX lifecycle_measuring_instruments_department_idx ON lifecycle_measuring_instruments (department_id);
    CREATE INDEX lifecycle_measuring_instruments_created_by_idx ON lifecycle_measuring_instruments (created_by);
    CREATE INDEX lifecycle_measuring_instruments_status_idx ON lifecycle_measuring_instruments (status, next_due_on ASC NULLS LAST, id DESC);

    -- lifecycle_calibration_records：计量校准记录（CR-xxxx；instrument_id FK CASCADE；result passed/failed/adjusted）
    CREATE TABLE lifecycle_calibration_records (
      id              TEXT PRIMARY KEY,
      instrument_id   TEXT NOT NULL REFERENCES lifecycle_measuring_instruments (id) ON DELETE CASCADE ON UPDATE CASCADE,
      calibrated_on   DATE NOT NULL,
      result          TEXT NOT NULL DEFAULT 'passed',
      certificate_no  TEXT NOT NULL DEFAULT '',
      agency_name     TEXT NOT NULL DEFAULT '',
      cost            NUMERIC(14, 2) NOT NULL DEFAULT 0,
      calibrated_by   TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      calibrated_by_name TEXT NOT NULL DEFAULT '',
      note            TEXT NOT NULL DEFAULT '',
      version         INTEGER NOT NULL DEFAULT 1,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT lifecycle_calibration_records_id_format CHECK (id ~ '^CR-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT lifecycle_calibration_records_result_valid CHECK (result IN ('passed', 'failed', 'adjusted')),
      CONSTRAINT lifecycle_calibration_records_cost_non_negative CHECK (cost >= 0),
      CONSTRAINT lifecycle_calibration_records_text_len CHECK (length(certificate_no) <= 120 AND length(agency_name) <= 200 AND length(calibrated_by_name) <= 100 AND length(note) <= 2000),
      CONSTRAINT lifecycle_calibration_records_version_positive CHECK (version > 0)
    );
    CREATE INDEX lifecycle_calibration_records_instrument_idx ON lifecycle_calibration_records (instrument_id, calibrated_on DESC, id DESC);
    CREATE INDEX lifecycle_calibration_records_calibrated_by_idx ON lifecycle_calibration_records (calibrated_by);

    -- lifecycle_scrap_requests：报废申请（SR-xxxx；status draft/pending/approved/rejected/disposed；approval_id 仅记录 0006 scrap_disposal 审批单号）
    CREATE TABLE lifecycle_scrap_requests (
      id                TEXT PRIMARY KEY,
      equipment_id      TEXT NOT NULL REFERENCES equipment (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      approval_id       TEXT,
      reason            TEXT NOT NULL,
      appraisal_note    TEXT NOT NULL DEFAULT '',
      salvage_value     NUMERIC(14, 2) NOT NULL DEFAULT 0,
      suggested_method  TEXT NOT NULL DEFAULT 'scrap',
      status            TEXT NOT NULL DEFAULT 'draft',
      decided_at        TIMESTAMPTZ,
      decided_by        TEXT REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      decision_note     TEXT NOT NULL DEFAULT '',
      created_by        TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version           INTEGER NOT NULL DEFAULT 1,
      created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT lifecycle_scrap_requests_id_format CHECK (id ~ '^SR-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT lifecycle_scrap_requests_reason_len CHECK (length(btrim(reason)) BETWEEN 1 AND 2000),
      CONSTRAINT lifecycle_scrap_requests_appraisal_len CHECK (length(appraisal_note) <= 5000 AND length(decision_note) <= 2000),
      CONSTRAINT lifecycle_scrap_requests_salvage_non_negative CHECK (salvage_value >= 0),
      CONSTRAINT lifecycle_scrap_requests_method_valid CHECK (suggested_method IN ('scrap', 'sale', 'donate', 'return', 'other')),
      CONSTRAINT lifecycle_scrap_requests_status_valid CHECK (status IN ('draft', 'pending', 'approved', 'rejected', 'disposed')),
      CONSTRAINT lifecycle_scrap_requests_approval_id_format CHECK (approval_id IS NULL OR approval_id ~ '^APR-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT lifecycle_scrap_requests_version_positive CHECK (version > 0)
    );
    CREATE INDEX lifecycle_scrap_requests_equipment_idx ON lifecycle_scrap_requests (equipment_id);
    CREATE INDEX lifecycle_scrap_requests_created_by_idx ON lifecycle_scrap_requests (created_by);
    CREATE INDEX lifecycle_scrap_requests_decided_by_idx ON lifecycle_scrap_requests (decided_by);
    CREATE INDEX lifecycle_scrap_requests_status_idx ON lifecycle_scrap_requests (status, updated_at DESC, id DESC);

    -- lifecycle_scrap_disposals：报废处置单（SD-xxxx；scrap_request_id FK CASCADE；salvage_income NUMERIC(14,2)）
    CREATE TABLE lifecycle_scrap_disposals (
      id                TEXT PRIMARY KEY,
      scrap_request_id  TEXT NOT NULL REFERENCES lifecycle_scrap_requests (id) ON DELETE CASCADE ON UPDATE CASCADE,
      disposed_on       DATE NOT NULL,
      disposal_method   TEXT NOT NULL DEFAULT 'scrap',
      salvage_income    NUMERIC(14, 2) NOT NULL DEFAULT 0,
      handled_by        TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      handled_by_name   TEXT NOT NULL DEFAULT '',
      remark            TEXT NOT NULL DEFAULT '',
      version           INTEGER NOT NULL DEFAULT 1,
      created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT lifecycle_scrap_disposals_id_format CHECK (id ~ '^SD-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT lifecycle_scrap_disposals_method_valid CHECK (disposal_method IN ('scrap', 'sale', 'donate', 'return', 'other')),
      CONSTRAINT lifecycle_scrap_disposals_income_non_negative CHECK (salvage_income >= 0),
      CONSTRAINT lifecycle_scrap_disposals_text_len CHECK (length(handled_by_name) <= 100 AND length(remark) <= 2000),
      CONSTRAINT lifecycle_scrap_disposals_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX lifecycle_scrap_disposals_request_key ON lifecycle_scrap_disposals (scrap_request_id);
    CREATE INDEX lifecycle_scrap_disposals_handled_by_idx ON lifecycle_scrap_disposals (handled_by);

    -- lifecycle_loans：应急调配/借用（LN-xxxx；status pending/approved/loaned/returned/overdue/cancelled；approval_id 记录 loan_extension 审批单号）
    CREATE TABLE lifecycle_loans (
      id                  TEXT PRIMARY KEY,
      equipment_id        TEXT NOT NULL REFERENCES equipment (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      from_department_id  TEXT REFERENCES departments (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      to_department_id    TEXT REFERENCES departments (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      borrower_name       TEXT NOT NULL,
      borrower_phone      TEXT NOT NULL DEFAULT '',
      reason              TEXT NOT NULL,
      loaned_on           DATE,
      due_on              DATE NOT NULL,
      returned_on         DATE,
      status              TEXT NOT NULL DEFAULT 'pending',
      approval_id         TEXT,
      extension_count     INTEGER NOT NULL DEFAULT 0,
      created_by          TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version             INTEGER NOT NULL DEFAULT 1,
      created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT lifecycle_loans_id_format CHECK (id ~ '^LN-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT lifecycle_loans_borrower_len CHECK (length(btrim(borrower_name)) BETWEEN 1 AND 100 AND length(borrower_phone) <= 40),
      CONSTRAINT lifecycle_loans_reason_len CHECK (length(btrim(reason)) BETWEEN 1 AND 2000),
      CONSTRAINT lifecycle_loans_status_valid CHECK (status IN ('pending', 'approved', 'loaned', 'returned', 'overdue', 'cancelled')),
      CONSTRAINT lifecycle_loans_approval_id_format CHECK (approval_id IS NULL OR approval_id ~ '^APR-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT lifecycle_loans_extension_non_negative CHECK (extension_count >= 0),
      CONSTRAINT lifecycle_loans_date_order CHECK ((returned_on IS NULL OR loaned_on IS NULL OR returned_on >= loaned_on) AND (loaned_on IS NULL OR due_on >= loaned_on)),
      CONSTRAINT lifecycle_loans_version_positive CHECK (version > 0)
    );
    CREATE INDEX lifecycle_loans_equipment_idx ON lifecycle_loans (equipment_id);
    CREATE INDEX lifecycle_loans_from_dept_idx ON lifecycle_loans (from_department_id);
    CREATE INDEX lifecycle_loans_to_dept_idx ON lifecycle_loans (to_department_id);
    CREATE INDEX lifecycle_loans_created_by_idx ON lifecycle_loans (created_by);
    CREATE INDEX lifecycle_loans_status_idx ON lifecycle_loans (status, due_on ASC, id DESC);

    -- lifecycle_loan_events：调配流转日志（BIGSERIAL PK；loan_id FK CASCADE；只追加）
    CREATE TABLE lifecycle_loan_events (
      id              BIGSERIAL PRIMARY KEY,
      loan_id         TEXT NOT NULL REFERENCES lifecycle_loans (id) ON DELETE CASCADE ON UPDATE CASCADE,
      loan_version    INTEGER NOT NULL,
      action          TEXT NOT NULL,
      from_status     TEXT,
      to_status       TEXT NOT NULL,
      operator_id     TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      operator_name   TEXT NOT NULL,
      comment         TEXT NOT NULL DEFAULT '',
      decided_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT lifecycle_loan_events_version_positive CHECK (loan_version > 0),
      CONSTRAINT lifecycle_loan_events_action_valid CHECK (action IN ('create', 'approve', 'loan', 'return', 'extend', 'cancel')),
      CONSTRAINT lifecycle_loan_events_from_status_valid CHECK (from_status IS NULL OR from_status IN ('pending', 'approved', 'loaned', 'returned', 'overdue', 'cancelled')),
      CONSTRAINT lifecycle_loan_events_to_status_valid CHECK (to_status IN ('pending', 'approved', 'loaned', 'returned', 'overdue', 'cancelled')),
      CONSTRAINT lifecycle_loan_events_operator_name_len CHECK (length(operator_name) BETWEEN 1 AND 100),
      CONSTRAINT lifecycle_loan_events_comment_len CHECK (length(comment) <= 2000)
    );
    CREATE UNIQUE INDEX lifecycle_loan_events_loan_version_key ON lifecycle_loan_events (loan_id, loan_version);
    CREATE INDEX lifecycle_loan_events_loan_time_idx ON lifecycle_loan_events (loan_id, decided_at, id);
    CREATE INDEX lifecycle_loan_events_operator_idx ON lifecycle_loan_events (operator_id, decided_at DESC);

    -- lifecycle_spare_parts：备件目录（SP-xxxx；code 唯一；safety_stock 安全库存；unit_price NUMERIC(14,2)；status active/inactive）
    CREATE TABLE lifecycle_spare_parts (
      id              TEXT PRIMARY KEY,
      code            TEXT NOT NULL,
      name            TEXT NOT NULL,
      specification   TEXT NOT NULL DEFAULT '',
      unit            TEXT NOT NULL DEFAULT '件',
      category        TEXT NOT NULL DEFAULT '通用',
      safety_stock    INTEGER NOT NULL DEFAULT 0,
      unit_price      NUMERIC(14, 2) NOT NULL DEFAULT 0,
      status          TEXT NOT NULL DEFAULT 'active',
      note            TEXT NOT NULL DEFAULT '',
      created_by      TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version         INTEGER NOT NULL DEFAULT 1,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT lifecycle_spare_parts_id_format CHECK (id ~ '^SP-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT lifecycle_spare_parts_code_format CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9_-]{1,31}$'),
      CONSTRAINT lifecycle_spare_parts_name_len CHECK (length(btrim(name)) BETWEEN 1 AND 120),
      CONSTRAINT lifecycle_spare_parts_text_len CHECK (length(specification) <= 200 AND length(unit) <= 20 AND length(category) <= 60 AND length(note) <= 2000),
      CONSTRAINT lifecycle_spare_parts_safety_non_negative CHECK (safety_stock >= 0),
      CONSTRAINT lifecycle_spare_parts_price_non_negative CHECK (unit_price >= 0),
      CONSTRAINT lifecycle_spare_parts_status_valid CHECK (status IN ('active', 'inactive')),
      CONSTRAINT lifecycle_spare_parts_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX lifecycle_spare_parts_code_key ON lifecycle_spare_parts (code);
    CREATE INDEX lifecycle_spare_parts_status_idx ON lifecycle_spare_parts (status, updated_at DESC, id DESC);
    CREATE INDEX lifecycle_spare_parts_created_by_idx ON lifecycle_spare_parts (created_by);

    -- lifecycle_spare_part_stock：备件库存（part_id 唯一 FK CASCADE；quantity 非负；version 乐观锁）
    CREATE TABLE lifecycle_spare_part_stock (
      part_id         TEXT PRIMARY KEY REFERENCES lifecycle_spare_parts (id) ON DELETE CASCADE ON UPDATE CASCADE,
      quantity        INTEGER NOT NULL DEFAULT 0,
      location        TEXT NOT NULL DEFAULT '',
      version         INTEGER NOT NULL DEFAULT 1,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT lifecycle_spare_part_stock_quantity_non_negative CHECK (quantity >= 0),
      CONSTRAINT lifecycle_spare_part_stock_location_len CHECK (length(location) <= 120),
      CONSTRAINT lifecycle_spare_part_stock_version_positive CHECK (version > 0)
    );
    CREATE INDEX lifecycle_spare_part_stock_low_idx ON lifecycle_spare_part_stock (quantity ASC, part_id);

    -- lifecycle_spare_part_movements：备件出入库流水（BIGSERIAL PK；movement_type in/out/adjust；quantity 正数；stock_after 非负；只追加）
    CREATE TABLE lifecycle_spare_part_movements (
      id              BIGSERIAL PRIMARY KEY,
      part_id         TEXT NOT NULL REFERENCES lifecycle_spare_parts (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      movement_type   TEXT NOT NULL,
      quantity        INTEGER NOT NULL,
      stock_before    INTEGER NOT NULL,
      stock_after     INTEGER NOT NULL,
      ref_type        TEXT NOT NULL DEFAULT '',
      ref_id          TEXT NOT NULL DEFAULT '',
      remark          TEXT NOT NULL DEFAULT '',
      operator_id     TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      operator_name   TEXT NOT NULL,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT lifecycle_spare_part_movements_type_valid CHECK (movement_type IN ('in', 'out', 'adjust')),
      CONSTRAINT lifecycle_spare_part_movements_quantity_positive CHECK (quantity > 0),
      CONSTRAINT lifecycle_spare_part_movements_stock_non_negative CHECK (stock_before >= 0 AND stock_after >= 0),
      CONSTRAINT lifecycle_spare_part_movements_ref_len CHECK (length(ref_type) <= 60 AND length(ref_id) <= 120 AND length(remark) <= 1000),
      CONSTRAINT lifecycle_spare_part_movements_operator_name_len CHECK (length(operator_name) BETWEEN 1 AND 100)
    );
    CREATE INDEX lifecycle_spare_part_movements_part_time_idx ON lifecycle_spare_part_movements (part_id, created_at DESC, id DESC);
    CREATE INDEX lifecycle_spare_part_movements_operator_idx ON lifecycle_spare_part_movements (operator_id, created_at DESC);

    -- ---- 种子：权限点 lifecycle:read/lifecycle:write + 角色映射（ON CONFLICT DO NOTHING）----
    INSERT INTO permissions (key, module, description) VALUES
      ${permissionValues}
    ON CONFLICT (key) DO NOTHING;

    INSERT INTO role_permissions (role_code, permission_key) VALUES
      ${rolePermValues}
    ON CONFLICT (role_code, permission_key) DO NOTHING;

    INSERT INTO schema_versions (version, description) VALUES ('0010', 'S5-a lifecycle tables: lifecycle_maintenance_plans, lifecycle_maintenance_records, lifecycle_mandatory_inspections, lifecycle_measuring_instruments, lifecycle_calibration_records, lifecycle_scrap_requests, lifecycle_scrap_disposals, lifecycle_loans, lifecycle_loan_events, lifecycle_spare_parts, lifecycle_spare_part_stock, lifecycle_spare_part_movements');
  `);
};

export const down = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  const keys = LIFECYCLE_PERMISSION_KEYS.map((k) => sqlLiteral(k)).join(', ');
  pgm.sql(`
    DELETE FROM schema_versions WHERE version = '0010';
    DROP TABLE IF EXISTS lifecycle_spare_part_movements;
    DROP TABLE IF EXISTS lifecycle_spare_part_stock;
    DROP TABLE IF EXISTS lifecycle_spare_parts;
    DROP TABLE IF EXISTS lifecycle_loan_events;
    DROP TABLE IF EXISTS lifecycle_loans;
    DROP TABLE IF EXISTS lifecycle_scrap_disposals;
    DROP TABLE IF EXISTS lifecycle_scrap_requests;
    DROP TABLE IF EXISTS lifecycle_calibration_records;
    DROP TABLE IF EXISTS lifecycle_measuring_instruments;
    DROP TABLE IF EXISTS lifecycle_mandatory_inspections;
    DROP TABLE IF EXISTS lifecycle_maintenance_records;
    DROP TABLE IF EXISTS lifecycle_maintenance_plans;
    DELETE FROM role_permissions WHERE permission_key IN (${keys});
    DELETE FROM permissions WHERE key IN (${keys});
  `);
};
