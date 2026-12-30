/**
 * 数据库迁移：0014_portal
 * S5 P1 门户（portal）：
 * - 公开门户：portal_public_contents（医院/设备科介绍、服务指南等内容，slug 唯一）、
 *   portal_announcements（公告/通知，audience=public|supplier；status draft/published/archived）、
 *   portal_contact_channels（公开联系渠道，无个人隐私字段）；
 * - 供应商协同：portal_supplier_profiles（supplier_id = suppliers.id 一对一）、
 *   portal_supplier_accounts（供应商账号身份绑定：user_id 唯一 → supplier_id；服务端按身份隔离）、
 *   portal_supplier_qualifications（资质/证书有效期，到期提醒按 expires_at 服务端计算）、
 *   portal_orders（订单协作）、portal_contracts（合同）、portal_invoices（发票，order_id 可空）、
 *   portal_messages（留言/回复，parent_id 自关联）、portal_feedback（供应商反馈与处理）。
 * 约束下沉 PG：PK、NOT NULL、CHECK、UNIQUE、FK；每表 created_at/updated_at TIMESTAMPTZ；无 JSONB/payload 列；金额 NUMERIC(14,2)。
 * 种子：权限点 portal:read / portal:write / portal:supplier 及角色映射（ON CONFLICT DO NOTHING，兼容既有库与空库新建）。
 */
import { PERMISSIONS, PERMISSION_CATALOG } from '../../shared/rbac.js';
import { seedRolePermissions } from '../seed-data.js';

const sqlLiteral = (v: string): string => `'${v.replace(/'/g, "''")}'`;

const PORTAL_PERMISSION_KEYS = [PERMISSIONS.PORTAL_READ, PERMISSIONS.PORTAL_WRITE, PERMISSIONS.PORTAL_SUPPLIER] as const;

export const up = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  const newPermSet = new Set<string>(PORTAL_PERMISSION_KEYS);
  const permissionValues = PERMISSION_CATALOG.filter((p) => newPermSet.has(p.key))
    .map((p) => `(${sqlLiteral(p.key)}, ${sqlLiteral(p.module)}, ${sqlLiteral(p.description)})`)
    .join(',\n      ');
  const rolePermValues = seedRolePermissions()
    .filter((rp) => newPermSet.has(rp.permissionKey))
    .map((rp) => `(${sqlLiteral(rp.roleCode)}, ${sqlLiteral(rp.permissionKey)})`)
    .join(',\n      ');

  pgm.sql(`
    -- portal_public_contents：公开门户内容页（医院介绍/设备科介绍/服务指南；slug 唯一；is_published 控制公开可见）
    CREATE TABLE portal_public_contents (
      id            TEXT PRIMARY KEY,
      slug          TEXT NOT NULL,
      section       TEXT NOT NULL DEFAULT 'service_guide',
      title         TEXT NOT NULL,
      summary       TEXT NOT NULL DEFAULT '',
      body          TEXT NOT NULL DEFAULT '',
      sort_order    INTEGER NOT NULL DEFAULT 0,
      is_published  BOOLEAN NOT NULL DEFAULT false,
      published_at  TIMESTAMPTZ,
      created_by    TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      updated_by    TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version       INTEGER NOT NULL DEFAULT 1,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT portal_public_contents_id_format CHECK (id ~ '^PUC-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT portal_public_contents_slug_format CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,63}$'),
      CONSTRAINT portal_public_contents_section_valid CHECK (section IN ('hospital_intro', 'equipment_intro', 'service_guide')),
      CONSTRAINT portal_public_contents_title_len CHECK (length(btrim(title)) BETWEEN 1 AND 200),
      CONSTRAINT portal_public_contents_summary_len CHECK (length(summary) <= 500),
      CONSTRAINT portal_public_contents_body_len CHECK (length(body) <= 10000),
      CONSTRAINT portal_public_contents_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX portal_public_contents_slug_key ON portal_public_contents (slug);
    CREATE INDEX portal_public_contents_published_idx ON portal_public_contents (is_published, section, sort_order, id);

    -- portal_announcements：门户公告/通知（audience=public 对公开门户可见；supplier 仅供应商登录可见；draft 仅 portal:write 可见）
    CREATE TABLE portal_announcements (
      id            TEXT PRIMARY KEY,
      audience      TEXT NOT NULL DEFAULT 'public',
      category      TEXT NOT NULL DEFAULT 'announcement',
      title         TEXT NOT NULL,
      summary       TEXT NOT NULL DEFAULT '',
      body          TEXT NOT NULL DEFAULT '',
      is_pinned     BOOLEAN NOT NULL DEFAULT false,
      status        TEXT NOT NULL DEFAULT 'draft',
      publish_at    TIMESTAMPTZ,
      expire_at     TIMESTAMPTZ,
      created_by    TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version       INTEGER NOT NULL DEFAULT 1,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT portal_announcements_id_format CHECK (id ~ '^PAN-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT portal_announcements_audience_valid CHECK (audience IN ('public', 'supplier')),
      CONSTRAINT portal_announcements_category_valid CHECK (category IN ('announcement', 'policy', 'procurement', 'service', 'other')),
      CONSTRAINT portal_announcements_title_len CHECK (length(btrim(title)) BETWEEN 1 AND 200),
      CONSTRAINT portal_announcements_summary_len CHECK (length(summary) <= 500),
      CONSTRAINT portal_announcements_body_len CHECK (length(body) <= 10000),
      CONSTRAINT portal_announcements_status_valid CHECK (status IN ('draft', 'published', 'archived')),
      CONSTRAINT portal_announcements_expire_after_publish CHECK (expire_at IS NULL OR publish_at IS NULL OR expire_at >= publish_at),
      CONSTRAINT portal_announcements_version_positive CHECK (version > 0)
    );
    CREATE INDEX portal_announcements_public_idx ON portal_announcements (status, audience, is_pinned DESC, publish_at DESC, id DESC);
    CREATE INDEX portal_announcements_created_by_idx ON portal_announcements (created_by);

    -- portal_contact_channels：公开联系渠道（科室/服务窗口；仅公开办公信息，无个人隐私）
    CREATE TABLE portal_contact_channels (
      id            TEXT PRIMARY KEY,
      name          TEXT NOT NULL,
      department    TEXT NOT NULL DEFAULT '',
      phone         TEXT NOT NULL DEFAULT '',
      email         TEXT NOT NULL DEFAULT '',
      service_hours TEXT NOT NULL DEFAULT '',
      sort_order    INTEGER NOT NULL DEFAULT 0,
      is_active     BOOLEAN NOT NULL DEFAULT true,
      created_by    TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version       INTEGER NOT NULL DEFAULT 1,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT portal_contact_channels_id_format CHECK (id ~ '^PCH-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT portal_contact_channels_name_len CHECK (length(btrim(name)) BETWEEN 1 AND 100),
      CONSTRAINT portal_contact_channels_phone_len CHECK (length(phone) <= 40),
      CONSTRAINT portal_contact_channels_email_len CHECK (length(email) <= 120),
      CONSTRAINT portal_contact_channels_hours_len CHECK (length(service_hours) <= 120),
      CONSTRAINT portal_contact_channels_version_positive CHECK (version > 0)
    );
    CREATE INDEX portal_contact_channels_active_idx ON portal_contact_channels (is_active, sort_order, id);

    -- portal_supplier_profiles：供应商协同档案（supplier_id = suppliers.id 一对一，唯一；id 为档案主键供命令乐观锁使用）
    CREATE TABLE portal_supplier_profiles (
      id             TEXT PRIMARY KEY,
      supplier_id    TEXT NOT NULL REFERENCES suppliers (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      display_name   TEXT NOT NULL,
      contact_name   TEXT NOT NULL DEFAULT '',
      contact_phone  TEXT NOT NULL DEFAULT '',
      contact_email  TEXT NOT NULL DEFAULT '',
      business_scope TEXT NOT NULL DEFAULT '',
      service_region TEXT NOT NULL DEFAULT '',
      status         TEXT NOT NULL DEFAULT 'active',
      created_by     TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version        INTEGER NOT NULL DEFAULT 1,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT portal_supplier_profiles_id_format CHECK (id ~ '^PSP-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT portal_supplier_profiles_name_len CHECK (length(btrim(display_name)) BETWEEN 1 AND 200),
      CONSTRAINT portal_supplier_profiles_contact_name_len CHECK (length(contact_name) <= 100),
      CONSTRAINT portal_supplier_profiles_contact_phone_len CHECK (length(contact_phone) <= 40),
      CONSTRAINT portal_supplier_profiles_contact_email_len CHECK (length(contact_email) <= 120),
      CONSTRAINT portal_supplier_profiles_scope_len CHECK (length(business_scope) <= 1000),
      CONSTRAINT portal_supplier_profiles_region_len CHECK (length(service_region) <= 200),
      CONSTRAINT portal_supplier_profiles_status_valid CHECK (status IN ('active', 'suspended')),
      CONSTRAINT portal_supplier_profiles_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX portal_supplier_profiles_supplier_key ON portal_supplier_profiles (supplier_id);
    CREATE INDEX portal_supplier_profiles_status_idx ON portal_supplier_profiles (status, supplier_id);

    -- portal_supplier_accounts：供应商账号身份绑定（user_id 唯一；portal:supplier 权限 + 本表绑定才可访问供应商接口）
    CREATE TABLE portal_supplier_accounts (
      id          TEXT PRIMARY KEY,
      supplier_id TEXT NOT NULL REFERENCES portal_supplier_profiles (supplier_id) ON DELETE RESTRICT ON UPDATE CASCADE,
      user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      title       TEXT NOT NULL DEFAULT '',
      is_active   BOOLEAN NOT NULL DEFAULT true,
      created_by  TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version     INTEGER NOT NULL DEFAULT 1,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT portal_supplier_accounts_id_format CHECK (id ~ '^PSA-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT portal_supplier_accounts_title_len CHECK (length(title) <= 100),
      CONSTRAINT portal_supplier_accounts_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX portal_supplier_accounts_user_key ON portal_supplier_accounts (user_id);
    CREATE INDEX portal_supplier_accounts_supplier_idx ON portal_supplier_accounts (supplier_id, is_active);

    -- portal_supplier_qualifications：供应商资质/证书（有效期到期提醒由服务端按 expires_at 计算；revoked 保留记录）
    CREATE TABLE portal_supplier_qualifications (
      id            TEXT PRIMARY KEY,
      supplier_id   TEXT NOT NULL REFERENCES portal_supplier_profiles (supplier_id) ON DELETE RESTRICT ON UPDATE CASCADE,
      cert_type     TEXT NOT NULL,
      cert_no       TEXT NOT NULL,
      issued_on     DATE NOT NULL,
      expires_at    DATE NOT NULL,
      remark        TEXT NOT NULL DEFAULT '',
      status        TEXT NOT NULL DEFAULT 'active',
      created_by    TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version       INTEGER NOT NULL DEFAULT 1,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT portal_supplier_qualifications_id_format CHECK (id ~ '^PSQ-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT portal_supplier_qualifications_type_valid CHECK (cert_type IN ('business_license', 'medical_device_license', 'iso13485', 'authorization_letter', 'other')),
      CONSTRAINT portal_supplier_qualifications_cert_no_len CHECK (length(btrim(cert_no)) BETWEEN 1 AND 120),
      CONSTRAINT portal_supplier_qualifications_dates_valid CHECK (expires_at >= issued_on),
      CONSTRAINT portal_supplier_qualifications_remark_len CHECK (length(remark) <= 500),
      CONSTRAINT portal_supplier_qualifications_status_valid CHECK (status IN ('active', 'revoked')),
      CONSTRAINT portal_supplier_qualifications_version_positive CHECK (version > 0)
    );
    CREATE INDEX portal_supplier_qualifications_supplier_idx ON portal_supplier_qualifications (supplier_id, status, expires_at);
    CREATE INDEX portal_supplier_qualifications_expiry_idx ON portal_supplier_qualifications (status, expires_at);

    -- portal_orders：供应商订单协作（金额 NUMERIC(14,2)；状态机 pending → confirmed → shipped → delivered；pending/confirmed 可 cancelled）
    CREATE TABLE portal_orders (
      id                   TEXT PRIMARY KEY,
      supplier_id          TEXT NOT NULL REFERENCES portal_supplier_profiles (supplier_id) ON DELETE RESTRICT ON UPDATE CASCADE,
      order_no             TEXT NOT NULL,
      title                TEXT NOT NULL,
      amount               NUMERIC(14, 2) NOT NULL DEFAULT 0,
      status               TEXT NOT NULL DEFAULT 'pending',
      expected_delivery_at DATE,
      note                 TEXT NOT NULL DEFAULT '',
      created_by           TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version              INTEGER NOT NULL DEFAULT 1,
      created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT portal_orders_id_format CHECK (id ~ '^POR-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT portal_orders_order_no_format CHECK (order_no ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$'),
      CONSTRAINT portal_orders_title_len CHECK (length(btrim(title)) BETWEEN 1 AND 200),
      CONSTRAINT portal_orders_amount_non_negative CHECK (amount >= 0),
      CONSTRAINT portal_orders_status_valid CHECK (status IN ('pending', 'confirmed', 'shipped', 'delivered', 'cancelled')),
      CONSTRAINT portal_orders_note_len CHECK (length(note) <= 1000),
      CONSTRAINT portal_orders_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX portal_orders_order_no_key ON portal_orders (order_no);
    CREATE INDEX portal_orders_supplier_idx ON portal_orders (supplier_id, status, created_at DESC, id DESC);

    -- portal_contracts：供应商合同协作（金额 NUMERIC(14,2)；有效期 starts_on/ends_on；draft → active → terminated）
    CREATE TABLE portal_contracts (
      id            TEXT PRIMARY KEY,
      supplier_id   TEXT NOT NULL REFERENCES portal_supplier_profiles (supplier_id) ON DELETE RESTRICT ON UPDATE CASCADE,
      contract_no   TEXT NOT NULL,
      title         TEXT NOT NULL,
      amount        NUMERIC(14, 2) NOT NULL DEFAULT 0,
      starts_on     DATE NOT NULL,
      ends_on       DATE NOT NULL,
      status        TEXT NOT NULL DEFAULT 'draft',
      note          TEXT NOT NULL DEFAULT '',
      created_by    TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version       INTEGER NOT NULL DEFAULT 1,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT portal_contracts_id_format CHECK (id ~ '^PCN-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT portal_contracts_no_format CHECK (contract_no ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$'),
      CONSTRAINT portal_contracts_title_len CHECK (length(btrim(title)) BETWEEN 1 AND 200),
      CONSTRAINT portal_contracts_amount_non_negative CHECK (amount >= 0),
      CONSTRAINT portal_contracts_period_valid CHECK (ends_on >= starts_on),
      CONSTRAINT portal_contracts_status_valid CHECK (status IN ('draft', 'active', 'terminated')),
      CONSTRAINT portal_contracts_note_len CHECK (length(note) <= 1000),
      CONSTRAINT portal_contracts_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX portal_contracts_no_key ON portal_contracts (contract_no);
    CREATE INDEX portal_contracts_supplier_idx ON portal_contracts (supplier_id, status, ends_on);

    -- portal_invoices：供应商发票协作（order_id 可空；金额 NUMERIC(14,2)；submitted → verified → paid；submitted/verified 可 rejected）
    CREATE TABLE portal_invoices (
      id            TEXT PRIMARY KEY,
      supplier_id   TEXT NOT NULL REFERENCES portal_supplier_profiles (supplier_id) ON DELETE RESTRICT ON UPDATE CASCADE,
      order_id      TEXT REFERENCES portal_orders (id) ON DELETE SET NULL ON UPDATE CASCADE,
      invoice_no    TEXT NOT NULL,
      amount        NUMERIC(14, 2) NOT NULL,
      issued_on     DATE NOT NULL,
      due_on        DATE NOT NULL,
      status        TEXT NOT NULL DEFAULT 'submitted',
      note          TEXT NOT NULL DEFAULT '',
      created_by    TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version       INTEGER NOT NULL DEFAULT 1,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT portal_invoices_id_format CHECK (id ~ '^PIN-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT portal_invoices_no_format CHECK (invoice_no ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$'),
      CONSTRAINT portal_invoices_amount_positive CHECK (amount > 0),
      CONSTRAINT portal_invoices_dates_valid CHECK (due_on >= issued_on),
      CONSTRAINT portal_invoices_status_valid CHECK (status IN ('submitted', 'verified', 'paid', 'rejected')),
      CONSTRAINT portal_invoices_note_len CHECK (length(note) <= 1000),
      CONSTRAINT portal_invoices_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX portal_invoices_no_key ON portal_invoices (invoice_no);
    CREATE INDEX portal_invoices_supplier_idx ON portal_invoices (supplier_id, status, issued_on DESC, id DESC);
    CREATE INDEX portal_invoices_order_idx ON portal_invoices (order_id);

    -- portal_messages：供应商协同留言（parent_id 为空=主题；回复行 parent_id 指向主题；sender_type 区分供应商/院内员工）
    CREATE TABLE portal_messages (
      id             TEXT PRIMARY KEY,
      supplier_id    TEXT NOT NULL REFERENCES portal_supplier_profiles (supplier_id) ON DELETE RESTRICT ON UPDATE CASCADE,
      parent_id      TEXT REFERENCES portal_messages (id) ON DELETE CASCADE ON UPDATE CASCADE,
      category       TEXT NOT NULL DEFAULT 'general',
      subject        TEXT NOT NULL DEFAULT '',
      body           TEXT NOT NULL,
      sender_type    TEXT NOT NULL,
      sender_user_id TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      status         TEXT NOT NULL DEFAULT 'open',
      version        INTEGER NOT NULL DEFAULT 1,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT portal_messages_id_format CHECK (id ~ '^PMS-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT portal_messages_category_valid CHECK (category IN ('general', 'order', 'contract', 'invoice', 'qualification', 'feedback')),
      CONSTRAINT portal_messages_subject_len CHECK (length(subject) <= 200),
      CONSTRAINT portal_messages_body_len CHECK (length(btrim(body)) BETWEEN 1 AND 5000),
      CONSTRAINT portal_messages_sender_valid CHECK (sender_type IN ('supplier', 'staff')),
      CONSTRAINT portal_messages_status_valid CHECK (status IN ('open', 'replied', 'closed')),
      CONSTRAINT portal_messages_root_has_subject CHECK (parent_id IS NOT NULL OR length(btrim(subject)) BETWEEN 1 AND 200),
      CONSTRAINT portal_messages_version_positive CHECK (version > 0)
    );
    CREATE INDEX portal_messages_supplier_idx ON portal_messages (supplier_id, parent_id, created_at DESC, id DESC);
    CREATE INDEX portal_messages_parent_idx ON portal_messages (parent_id, created_at ASC, id ASC);

    -- portal_feedback：供应商反馈与处理（open → processing → resolved → closed；处理意见 handling_note）
    CREATE TABLE portal_feedback (
      id             TEXT PRIMARY KEY,
      supplier_id    TEXT NOT NULL REFERENCES portal_supplier_profiles (supplier_id) ON DELETE RESTRICT ON UPDATE CASCADE,
      category       TEXT NOT NULL DEFAULT 'other',
      subject        TEXT NOT NULL,
      content        TEXT NOT NULL,
      status         TEXT NOT NULL DEFAULT 'open',
      handling_note  TEXT NOT NULL DEFAULT '',
      submitted_by   TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      handled_by     TEXT REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version        INTEGER NOT NULL DEFAULT 1,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT portal_feedback_id_format CHECK (id ~ '^PFB-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT portal_feedback_category_valid CHECK (category IN ('service', 'quality', 'process', 'other')),
      CONSTRAINT portal_feedback_subject_len CHECK (length(btrim(subject)) BETWEEN 1 AND 200),
      CONSTRAINT portal_feedback_content_len CHECK (length(btrim(content)) BETWEEN 1 AND 5000),
      CONSTRAINT portal_feedback_status_valid CHECK (status IN ('open', 'processing', 'resolved', 'closed')),
      CONSTRAINT portal_feedback_handling_len CHECK (length(handling_note) <= 2000),
      CONSTRAINT portal_feedback_version_positive CHECK (version > 0)
    );
    CREATE INDEX portal_feedback_supplier_idx ON portal_feedback (supplier_id, status, created_at DESC, id DESC);

    -- ---- 种子：权限点 portal:read/portal:write/portal:supplier + 角色映射（ON CONFLICT DO NOTHING）----
    INSERT INTO permissions (key, module, description) VALUES
      ${permissionValues}
    ON CONFLICT (key) DO NOTHING;

    INSERT INTO role_permissions (role_code, permission_key) VALUES
      ${rolePermValues}
    ON CONFLICT (role_code, permission_key) DO NOTHING;

    -- 默认公开联系渠道（公开办公信息，无个人隐私；created_by = 种子管理员 USR-0001）
    INSERT INTO portal_contact_channels (id, name, department, phone, email, service_hours, sort_order, created_by)
    VALUES ('PCH-DEFAULT0001', '医学装备科服务窗口', '医学装备科', '0000-00000000', 'medtech@example.invalid', '工作日 08:00-17:30', 1, 'USR-0001')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO schema_versions (version, description) VALUES ('0014', 'S5 P1 portal tables: public portal contents/announcements/contacts + supplier collaboration profiles/accounts/qualifications/orders/contracts/invoices/messages/feedback');
  `);
};

export const down = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  const keys = PORTAL_PERMISSION_KEYS.map((k) => sqlLiteral(k)).join(', ');
  pgm.sql(`
    DELETE FROM schema_versions WHERE version = '0014';
    DROP TABLE IF EXISTS portal_feedback;
    DROP TABLE IF EXISTS portal_messages;
    DROP TABLE IF EXISTS portal_invoices;
    DROP TABLE IF EXISTS portal_contracts;
    DROP TABLE IF EXISTS portal_orders;
    DROP TABLE IF EXISTS portal_supplier_qualifications;
    DROP TABLE IF EXISTS portal_supplier_accounts;
    DROP TABLE IF EXISTS portal_supplier_profiles;
    DROP TABLE IF EXISTS portal_contact_channels;
    DROP TABLE IF EXISTS portal_announcements;
    DROP TABLE IF EXISTS portal_public_contents;
    DELETE FROM role_permissions WHERE permission_key IN (${keys});
    DELETE FROM permissions WHERE key IN (${keys});
  `);
};
