/**
 * 数据库迁移：0004_masterdata_equipment
 * S3-a 基础档案（master-data）+ 医械台账（equipment）：
 * - equipment_categories：设备分类独立表（id = 分类 code，TEXT PK；equipment.category_id FK 约束）
 * - departments / staff / suppliers：科室 / 人员 / 供应商（业务主键 DEP-/STF-/SUP-，编码唯一，停用不物理删除）
 * - equipment：设备台账公共表（asset_kind 区分 medical/non_medical/fixed_asset；金额 NUMERIC(14,2)；version 乐观锁）
 * - equipment_history：设备履历（BIGSERIAL PK；equipment_id FK CASCADE；operator_id FK RESTRICT；只追加，每版本一条）
 * - dictionaries：补 version 列（复合主键 (category, code) 的乐观锁；不重复建表）
 * 约束下沉 PG：PK、NOT NULL、CHECK、UNIQUE、FK；每表 created_at/updated_at TIMESTAMPTZ；无 JSONB/payload 列。
 * 种子：设备分类 5 项；权限点 master:read / master:write 及角色映射（ON CONFLICT DO NOTHING，兼容既有库与空库新建）。
 */
import { PERMISSIONS, PERMISSION_CATALOG } from '../../shared/rbac.js';
import { seedRolePermissions, SEED_EQUIPMENT_CATEGORIES } from '../seed-data.js';

const sqlLiteral = (v: string): string => `'${v.replace(/'/g, "''")}'`;

const MASTER_PERMISSION_KEYS = [PERMISSIONS.MASTER_READ, PERMISSIONS.MASTER_WRITE] as const;

export const up = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  const newPermSet = new Set<string>(MASTER_PERMISSION_KEYS);
  const permissionValues = PERMISSION_CATALOG.filter((p) => newPermSet.has(p.key))
    .map((p) => `(${sqlLiteral(p.key)}, ${sqlLiteral(p.module)}, ${sqlLiteral(p.description)})`)
    .join(',\n      ');
  const rolePermValues = seedRolePermissions()
    .filter((rp) => newPermSet.has(rp.permissionKey))
    .map((rp) => `(${sqlLiteral(rp.roleCode)}, ${sqlLiteral(rp.permissionKey)})`)
    .join(',\n      ');
  const categoryValues = SEED_EQUIPMENT_CATEGORIES.map(
    (c) => `(${sqlLiteral(c.id)}, ${sqlLiteral(c.name)}, ${sqlLiteral(c.description)}, ${c.sortOrder}, true)`,
  ).join(',\n      ');

  pgm.sql(`
    -- equipment_categories：设备分类（id = 分类 code；被 equipment.category_id FK 引用）
    CREATE TABLE equipment_categories (
      id            TEXT PRIMARY KEY,
      name          TEXT NOT NULL,
      description   TEXT NOT NULL DEFAULT '',
      sort_order    INTEGER NOT NULL DEFAULT 0,
      is_active     BOOLEAN NOT NULL DEFAULT true,
      version       INTEGER NOT NULL DEFAULT 1,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT equipment_categories_id_format CHECK (id ~ '^[a-z][a-z0-9_]{1,48}$'),
      CONSTRAINT equipment_categories_name_len CHECK (length(btrim(name)) BETWEEN 1 AND 100),
      CONSTRAINT equipment_categories_description_len CHECK (length(description) <= 500),
      CONSTRAINT equipment_categories_sort_order_range CHECK (sort_order BETWEEN 0 AND 9999),
      CONSTRAINT equipment_categories_version_positive CHECK (version > 0)
    );

    -- departments：科室（业务主键 DEP-xxxx；code 唯一；停用不物理删除）
    CREATE TABLE departments (
      id              TEXT PRIMARY KEY,
      code            TEXT NOT NULL,
      name            TEXT NOT NULL,
      contact_name    TEXT NOT NULL DEFAULT '',
      contact_phone   TEXT NOT NULL DEFAULT '',
      description     TEXT NOT NULL DEFAULT '',
      sort_order      INTEGER NOT NULL DEFAULT 0,
      is_active       BOOLEAN NOT NULL DEFAULT true,
      version         INTEGER NOT NULL DEFAULT 1,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT departments_id_format CHECK (id ~ '^DEP-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT departments_code_format CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9_-]{1,31}$'),
      CONSTRAINT departments_name_len CHECK (length(btrim(name)) BETWEEN 1 AND 100),
      CONSTRAINT departments_contact_len CHECK (length(contact_name) <= 100 AND length(contact_phone) <= 40 AND length(description) <= 500),
      CONSTRAINT departments_sort_order_range CHECK (sort_order BETWEEN 0 AND 9999),
      CONSTRAINT departments_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX departments_code_key ON departments (code);
    CREATE INDEX departments_active_idx ON departments (is_active, sort_order, id);

    -- staff：人员（业务主键 STF-xxxx；工号唯一；department_id FK RESTRICT）
    CREATE TABLE staff (
      id              TEXT PRIMARY KEY,
      employee_no     TEXT NOT NULL,
      name            TEXT NOT NULL,
      department_id   TEXT REFERENCES departments (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      title           TEXT NOT NULL DEFAULT '',
      phone           TEXT NOT NULL DEFAULT '',
      email           TEXT NOT NULL DEFAULT '',
      is_active       BOOLEAN NOT NULL DEFAULT true,
      version         INTEGER NOT NULL DEFAULT 1,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT staff_id_format CHECK (id ~ '^STF-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT staff_employee_no_format CHECK (employee_no ~ '^[A-Za-z0-9][A-Za-z0-9_-]{1,31}$'),
      CONSTRAINT staff_name_len CHECK (length(btrim(name)) BETWEEN 1 AND 100),
      CONSTRAINT staff_title_len CHECK (length(title) <= 100),
      CONSTRAINT staff_phone_len CHECK (length(phone) <= 40),
      CONSTRAINT staff_email_len CHECK (length(email) <= 120),
      CONSTRAINT staff_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX staff_employee_no_key ON staff (employee_no);
    CREATE INDEX staff_department_idx ON staff (department_id);
    CREATE INDEX staff_active_idx ON staff (is_active, id);

    -- suppliers：供应商（业务主键 SUP-xxxx；code 唯一）
    CREATE TABLE suppliers (
      id              TEXT PRIMARY KEY,
      code            TEXT NOT NULL,
      name            TEXT NOT NULL,
      contact_name    TEXT NOT NULL DEFAULT '',
      contact_phone   TEXT NOT NULL DEFAULT '',
      email           TEXT NOT NULL DEFAULT '',
      address         TEXT NOT NULL DEFAULT '',
      is_active       BOOLEAN NOT NULL DEFAULT true,
      version         INTEGER NOT NULL DEFAULT 1,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT suppliers_id_format CHECK (id ~ '^SUP-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT suppliers_code_format CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9_-]{1,31}$'),
      CONSTRAINT suppliers_name_len CHECK (length(btrim(name)) BETWEEN 1 AND 200),
      CONSTRAINT suppliers_contact_len CHECK (length(contact_name) <= 100 AND length(contact_phone) <= 40 AND length(email) <= 120),
      CONSTRAINT suppliers_address_len CHECK (length(address) <= 300),
      CONSTRAINT suppliers_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX suppliers_code_key ON suppliers (code);
    CREATE INDEX suppliers_active_idx ON suppliers (is_active, id);

    -- equipment：设备台账（asset_kind 区分 medical/non_medical/fixed_asset；非医/固定资产只读）
    CREATE TABLE equipment (
      id                    TEXT PRIMARY KEY,
      asset_code            TEXT NOT NULL,
      name                  TEXT NOT NULL,
      asset_kind            TEXT NOT NULL DEFAULT 'medical',
      category_id           TEXT NOT NULL REFERENCES equipment_categories (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      department_id         TEXT REFERENCES departments (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      supplier_id           TEXT REFERENCES suppliers (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      responsible_staff_id  TEXT REFERENCES staff (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      model                 TEXT NOT NULL DEFAULT '',
      serial_no             TEXT NOT NULL DEFAULT '',
      manufacturer          TEXT NOT NULL DEFAULT '',
      status                TEXT NOT NULL DEFAULT 'in_stock',
      location              TEXT NOT NULL DEFAULT '',
      purchase_amount       NUMERIC(14, 2),
      purchased_at          TIMESTAMPTZ,
      warranty_until        TIMESTAMPTZ,
      remark                TEXT NOT NULL DEFAULT '',
      version               INTEGER NOT NULL DEFAULT 1,
      created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT equipment_id_format CHECK (id ~ '^EQ-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT equipment_asset_code_format CHECK (asset_code ~ '^[A-Za-z0-9][A-Za-z0-9_.-]{1,63}$'),
      CONSTRAINT equipment_name_len CHECK (length(btrim(name)) BETWEEN 1 AND 120),
      CONSTRAINT equipment_asset_kind_valid CHECK (asset_kind IN ('medical', 'non_medical', 'fixed_asset')),
      CONSTRAINT equipment_status_valid CHECK (status IN ('in_stock', 'in_use', 'under_repair', 'retired', 'borrowed')),
      CONSTRAINT equipment_model_len CHECK (length(model) <= 120 AND length(serial_no) <= 120 AND length(manufacturer) <= 200),
      CONSTRAINT equipment_location_len CHECK (length(location) <= 200),
      CONSTRAINT equipment_remark_len CHECK (length(remark) <= 2000),
      CONSTRAINT equipment_purchase_amount_non_negative CHECK (purchase_amount IS NULL OR purchase_amount >= 0),
      CONSTRAINT equipment_warranty_after_purchase CHECK (warranty_until IS NULL OR purchased_at IS NULL OR warranty_until >= purchased_at),
      CONSTRAINT equipment_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX equipment_asset_code_key ON equipment (asset_code);
    CREATE INDEX equipment_kind_idx ON equipment (asset_kind, updated_at DESC, id DESC);
    CREATE INDEX equipment_category_idx ON equipment (category_id);
    CREATE INDEX equipment_department_idx ON equipment (department_id);
    CREATE INDEX equipment_supplier_idx ON equipment (supplier_id);
    CREATE INDEX equipment_staff_idx ON equipment (responsible_staff_id);
    CREATE INDEX equipment_status_idx ON equipment (status);

    -- equipment_history：设备履历（只追加；每版本一条；equipment_id FK CASCADE；operator_id FK RESTRICT）
    CREATE TABLE equipment_history (
      id                 BIGSERIAL PRIMARY KEY,
      equipment_id       TEXT NOT NULL REFERENCES equipment (id) ON DELETE CASCADE ON UPDATE CASCADE,
      equipment_version  INTEGER NOT NULL,
      action             TEXT NOT NULL,
      from_status        TEXT,
      to_status          TEXT NOT NULL,
      operator_id        TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      operator_name      TEXT NOT NULL,
      comment            TEXT NOT NULL DEFAULT '',
      decided_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT equipment_history_version_positive CHECK (equipment_version > 0),
      CONSTRAINT equipment_history_action_valid CHECK (action IN ('create', 'update', 'status_change')),
      CONSTRAINT equipment_history_from_status_valid CHECK (from_status IS NULL OR from_status IN ('in_stock', 'in_use', 'under_repair', 'retired', 'borrowed')),
      CONSTRAINT equipment_history_to_status_valid CHECK (to_status IN ('in_stock', 'in_use', 'under_repair', 'retired', 'borrowed')),
      CONSTRAINT equipment_history_operator_name_len CHECK (length(operator_name) BETWEEN 1 AND 100),
      CONSTRAINT equipment_history_comment_len CHECK (length(comment) <= 2000)
    );
    CREATE UNIQUE INDEX equipment_history_eq_version_key ON equipment_history (equipment_id, equipment_version);
    CREATE INDEX equipment_history_eq_time_idx ON equipment_history (equipment_id, decided_at, id);
    CREATE INDEX equipment_history_operator_idx ON equipment_history (operator_id, decided_at DESC);

    -- dictionaries：补 version 列（复合主键 (category, code)；乐观锁版本）
    ALTER TABLE dictionaries ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE dictionaries ADD CONSTRAINT dictionaries_version_positive CHECK (version > 0);

    -- ---- 种子：设备分类 + 权限点 master:read/master:write + 角色映射（ON CONFLICT DO NOTHING）----
    INSERT INTO equipment_categories (id, name, description, sort_order, is_active) VALUES
      ${categoryValues};

    INSERT INTO permissions (key, module, description) VALUES
      ${permissionValues}
    ON CONFLICT (key) DO NOTHING;

    INSERT INTO role_permissions (role_code, permission_key) VALUES
      ${rolePermValues}
    ON CONFLICT (role_code, permission_key) DO NOTHING;

    INSERT INTO schema_versions (version, description) VALUES ('0004', 'S3-a master-data + equipment tables: equipment_categories, departments, staff, suppliers, equipment, equipment_history; dictionaries.version');
  `);
};

export const down = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  const keys = MASTER_PERMISSION_KEYS.map((k) => sqlLiteral(k)).join(', ');
  pgm.sql(`
    DELETE FROM schema_versions WHERE version = '0004';
    DROP TABLE IF EXISTS equipment_history;
    DROP TABLE IF EXISTS equipment;
    DROP TABLE IF EXISTS suppliers;
    DROP TABLE IF EXISTS staff;
    DROP TABLE IF EXISTS departments;
    DROP TABLE IF EXISTS equipment_categories;
    DELETE FROM role_permissions WHERE permission_key IN (${keys});
    DELETE FROM permissions WHERE key IN (${keys});
    ALTER TABLE dictionaries DROP CONSTRAINT IF EXISTS dictionaries_version_positive;
    ALTER TABLE dictionaries DROP COLUMN IF EXISTS version;
  `);
};
