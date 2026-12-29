/**
 * 数据库迁移：0003_approvals_sample
 * S2-b 审批内核最小样板（蓝图 §3.6 二 / §4 approvals）：
 * - approval_applications：审批公共表（状态机 7 状态 + version 乐观锁 + 申请人 FK；不含 JSONB 明细）
 * - approval_procurement_increase_details：采购增配分类型明细表（全部规范列；金额 NUMERIC(14,2)）
 * - approval_attachments：审批附件关系表（对象键/大小/类型；文件体走 MinIO 适配器）
 * - approval_audit_logs：审批流转/签批记录（operator_id + 时间 + 意见；只追加，每版本一条）
 * 约束下沉 PG：PK、NOT NULL、CHECK、UNIQUE、FK；每表 created_at/updated_at TIMESTAMPTZ。
 * 种子：新增审批权限点 approval:read/create/decide/archive 及角色映射（ON CONFLICT DO NOTHING，
 * 兼容“0002 已应用（18 权限点）后再升 0003”的既有库与空库新建两条路径）。
 */
import { PERMISSIONS, PERMISSION_CATALOG } from '../../shared/rbac.js';
import { seedRolePermissions } from '../seed-data.js';

const sqlLiteral = (v: string): string => `'${v.replace(/'/g, "''")}'`;

const APPROVAL_PERMISSION_KEYS = [
  PERMISSIONS.APPROVAL_READ,
  PERMISSIONS.APPROVAL_CREATE,
  PERMISSIONS.APPROVAL_DECIDE,
  PERMISSIONS.APPROVAL_ARCHIVE,
] as const;

export const up = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  const newPermSet = new Set<string>(APPROVAL_PERMISSION_KEYS);
  const permissionValues = PERMISSION_CATALOG.filter((p) => newPermSet.has(p.key))
    .map((p) => `(${sqlLiteral(p.key)}, ${sqlLiteral(p.module)}, ${sqlLiteral(p.description)})`)
    .join(',\n      ');
  const rolePermValues = seedRolePermissions()
    .filter((rp) => newPermSet.has(rp.permissionKey))
    .map((rp) => `(${sqlLiteral(rp.roleCode)}, ${sqlLiteral(rp.permissionKey)})`)
    .join(',\n      ');

  pgm.sql(`
    -- approval_applications：审批申请公共表（分类型明细在 approval_procurement_increase_details）
    CREATE TABLE approval_applications (
      id              TEXT PRIMARY KEY,
      type            TEXT NOT NULL,
      title           TEXT NOT NULL,
      applicant_id    TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      department      TEXT NOT NULL,
      urgency         TEXT NOT NULL DEFAULT 'normal',
      summary         TEXT NOT NULL DEFAULT '',
      status          TEXT NOT NULL DEFAULT 'draft',
      current_node    TEXT,
      version         INTEGER NOT NULL DEFAULT 1,
      submitted_at    TIMESTAMPTZ,
      decided_at      TIMESTAMPTZ,
      archived_at     TIMESTAMPTZ,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT approval_applications_id_format CHECK (id ~ '^APR-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT approval_applications_type_valid CHECK (type IN ('procurement_increase')),
      CONSTRAINT approval_applications_title_len CHECK (length(btrim(title)) BETWEEN 2 AND 200),
      CONSTRAINT approval_applications_department_len CHECK (length(btrim(department)) BETWEEN 1 AND 100),
      CONSTRAINT approval_applications_urgency_valid CHECK (urgency IN ('normal', 'urgent', 'critical')),
      CONSTRAINT approval_applications_summary_len CHECK (length(summary) <= 4000),
      CONSTRAINT approval_applications_status_valid CHECK (status IN ('draft', 'pending_dept', 'pending_engineering', 'pending_committee', 'approved', 'rejected', 'archived')),
      CONSTRAINT approval_applications_current_node_valid CHECK (current_node IS NULL OR current_node IN ('dept', 'engineering', 'committee')),
      CONSTRAINT approval_applications_version_positive CHECK (version > 0),
      CONSTRAINT approval_applications_node_matches_status CHECK (
        (status = 'pending_dept' AND current_node = 'dept')
        OR (status = 'pending_engineering' AND current_node = 'engineering')
        OR (status = 'pending_committee' AND current_node = 'committee')
        OR (status IN ('draft', 'approved', 'rejected', 'archived') AND current_node IS NULL)
      ),
      CONSTRAINT approval_applications_submitted_has_time CHECK (status = 'draft' OR submitted_at IS NOT NULL),
      CONSTRAINT approval_applications_decided_has_time CHECK (status NOT IN ('approved', 'rejected', 'archived') OR decided_at IS NOT NULL),
      CONSTRAINT approval_applications_archived_has_time CHECK (status <> 'archived' OR archived_at IS NOT NULL)
    );
    CREATE INDEX approval_applications_status_idx ON approval_applications (status, updated_at DESC);
    CREATE INDEX approval_applications_applicant_idx ON approval_applications (applicant_id, created_at DESC);
    CREATE INDEX approval_applications_type_idx ON approval_applications (type);
    CREATE INDEX approval_applications_urgency_idx ON approval_applications (urgency);
    CREATE INDEX approval_applications_updated_idx ON approval_applications (updated_at DESC, id DESC);

    -- approval_procurement_increase_details：采购增配明细（与公共表 1:1；全部规范列）
    CREATE TABLE approval_procurement_increase_details (
      application_id       TEXT PRIMARY KEY REFERENCES approval_applications (id) ON DELETE CASCADE ON UPDATE CASCADE,
      device_name          TEXT NOT NULL,
      device_category      TEXT NOT NULL,
      device_model         TEXT NOT NULL DEFAULT '',
      quantity             INTEGER NOT NULL,
      unit_price           NUMERIC(14, 2) NOT NULL,
      total_amount         NUMERIC(14, 2) NOT NULL,
      budget_amount        NUMERIC(14, 2) NOT NULL,
      budget_source        TEXT NOT NULL,
      supplier_name        TEXT NOT NULL,
      supplier_phone       TEXT NOT NULL DEFAULT '',
      procurement_method   TEXT NOT NULL DEFAULT 'competitive',
      comparison_count     INTEGER NOT NULL DEFAULT 1,
      comparison_summary   TEXT NOT NULL DEFAULT '',
      justification        TEXT NOT NULL DEFAULT '',
      expected_benefit     TEXT NOT NULL DEFAULT '',
      expected_delivery_at TIMESTAMPTZ,
      contact_name         TEXT NOT NULL DEFAULT '',
      contact_phone        TEXT NOT NULL DEFAULT '',
      created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT approval_pid_device_name_len CHECK (length(btrim(device_name)) BETWEEN 1 AND 120),
      CONSTRAINT approval_pid_device_category_len CHECK (length(btrim(device_category)) BETWEEN 1 AND 64),
      CONSTRAINT approval_pid_quantity_positive CHECK (quantity BETWEEN 1 AND 10000),
      CONSTRAINT approval_pid_unit_price_non_negative CHECK (unit_price >= 0),
      CONSTRAINT approval_pid_total_amount_non_negative CHECK (total_amount >= 0),
      CONSTRAINT approval_pid_budget_amount_non_negative CHECK (budget_amount >= 0),
      CONSTRAINT approval_pid_total_matches_quantity CHECK (total_amount = unit_price * quantity),
      CONSTRAINT approval_pid_budget_source_len CHECK (length(btrim(budget_source)) BETWEEN 1 AND 120),
      CONSTRAINT approval_pid_supplier_name_len CHECK (length(btrim(supplier_name)) BETWEEN 1 AND 200),
      CONSTRAINT approval_pid_procurement_method_valid CHECK (procurement_method IN ('competitive', 'single_source', 'framework', 'other')),
      CONSTRAINT approval_pid_comparison_count_valid CHECK (comparison_count BETWEEN 1 AND 20),
      CONSTRAINT approval_pid_text_lengths CHECK (
        length(device_model) <= 120 AND length(comparison_summary) <= 2000 AND length(justification) <= 4000 AND length(expected_benefit) <= 2000
      ),
      CONSTRAINT approval_pid_phones_len CHECK (length(supplier_phone) <= 40 AND length(contact_phone) <= 40 AND length(contact_name) <= 100)
    );
    CREATE INDEX approval_pid_device_idx ON approval_procurement_increase_details (device_name);
    CREATE INDEX approval_pid_supplier_idx ON approval_procurement_increase_details (supplier_name);

    -- approval_attachments：审批附件元数据（application_id 业务关联列有 FK；对象键唯一）
    CREATE TABLE approval_attachments (
      id              TEXT PRIMARY KEY,
      application_id  TEXT NOT NULL REFERENCES approval_applications (id) ON DELETE CASCADE ON UPDATE CASCADE,
      category        TEXT NOT NULL DEFAULT 'site_photo',
      file_name       TEXT NOT NULL,
      content_type    TEXT NOT NULL,
      size_bytes      BIGINT NOT NULL,
      object_key      TEXT NOT NULL,
      uploaded_by     TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT approval_attachments_id_format CHECK (id ~ '^ATT-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT approval_attachments_category_valid CHECK (category IN ('site_photo', 'quotation', 'justification', 'other')),
      CONSTRAINT approval_attachments_file_name_len CHECK (length(btrim(file_name)) BETWEEN 1 AND 255),
      CONSTRAINT approval_attachments_content_type_valid CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
      CONSTRAINT approval_attachments_size_valid CHECK (size_bytes BETWEEN 0 AND 10485760),
      CONSTRAINT approval_attachments_object_key_len CHECK (length(object_key) BETWEEN 1 AND 512)
    );
    CREATE UNIQUE INDEX approval_attachments_object_key_key ON approval_attachments (object_key);
    CREATE INDEX approval_attachments_application_idx ON approval_attachments (application_id, created_at);

    -- approval_audit_logs：审批流转/签批记录（operator_id + 时间 + 意见 = 签批凭证；只追加；每版本一条）
    CREATE TABLE approval_audit_logs (
      id                   BIGSERIAL PRIMARY KEY,
      application_id       TEXT NOT NULL REFERENCES approval_applications (id) ON DELETE CASCADE ON UPDATE CASCADE,
      application_version  INTEGER NOT NULL,
      action               TEXT NOT NULL,
      from_status          TEXT,
      to_status            TEXT NOT NULL,
      node                 TEXT,
      operator_id          TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      operator_role        TEXT NOT NULL,
      operator_name        TEXT NOT NULL,
      comment              TEXT NOT NULL DEFAULT '',
      decided_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT approval_audit_logs_version_positive CHECK (application_version > 0),
      CONSTRAINT approval_audit_logs_action_valid CHECK (action IN ('create', 'update', 'submit', 'approve', 'reject', 'archive')),
      CONSTRAINT approval_audit_logs_from_status_valid CHECK (from_status IS NULL OR from_status IN ('draft', 'pending_dept', 'pending_engineering', 'pending_committee', 'approved', 'rejected', 'archived')),
      CONSTRAINT approval_audit_logs_to_status_valid CHECK (to_status IN ('draft', 'pending_dept', 'pending_engineering', 'pending_committee', 'approved', 'rejected', 'archived')),
      CONSTRAINT approval_audit_logs_node_valid CHECK (node IS NULL OR node IN ('dept', 'engineering', 'committee')),
      CONSTRAINT approval_audit_logs_operator_role_len CHECK (length(operator_role) BETWEEN 1 AND 32),
      CONSTRAINT approval_audit_logs_operator_name_len CHECK (length(operator_name) BETWEEN 1 AND 100),
      CONSTRAINT approval_audit_logs_comment_len CHECK (length(comment) <= 2000),
      CONSTRAINT approval_audit_logs_reject_requires_comment CHECK (action <> 'reject' OR length(btrim(comment)) > 0)
    );
    CREATE UNIQUE INDEX approval_audit_logs_app_version_key ON approval_audit_logs (application_id, application_version);
    CREATE INDEX approval_audit_logs_app_time_idx ON approval_audit_logs (application_id, decided_at, id);
    CREATE INDEX approval_audit_logs_operator_idx ON approval_audit_logs (operator_id, decided_at DESC);

    -- ---- 种子：审批权限点 + 角色映射（ON CONFLICT DO NOTHING：兼容既有库增量升级与空库新建）----
    INSERT INTO permissions (key, module, description) VALUES
      ${permissionValues}
    ON CONFLICT (key) DO NOTHING;

    INSERT INTO role_permissions (role_code, permission_key) VALUES
      ${rolePermValues}
    ON CONFLICT (role_code, permission_key) DO NOTHING;

    INSERT INTO schema_versions (version, description) VALUES ('0003', 'S2-b approval sample tables: approval_applications, approval_procurement_increase_details, approval_attachments, approval_audit_logs');
  `);
};

export const down = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  const keys = APPROVAL_PERMISSION_KEYS.map((k) => sqlLiteral(k)).join(', ');
  pgm.sql(`
    DELETE FROM schema_versions WHERE version = '0003';
    DROP TABLE IF EXISTS approval_audit_logs;
    DROP TABLE IF EXISTS approval_attachments;
    DROP TABLE IF EXISTS approval_procurement_increase_details;
    DROP TABLE IF EXISTS approval_applications;
    DELETE FROM role_permissions WHERE permission_key IN (${keys});
    DELETE FROM permissions WHERE key IN (${keys});
  `);
};
