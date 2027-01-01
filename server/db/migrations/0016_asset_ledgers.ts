/**
 * 数据库迁移：0016_asset_ledgers
 * 四类资产台账独立建表（ERP 数据建模规范：一表一实体，禁止用 asset_kind 混合多类台账）：
 * - 改名（保留数据）：equipment → medical_equipment（去 asset_kind，新增 intake_batch_id）、
 *   equipment_history → medical_equipment_history（equipment_id → medical_equipment_id）、
 *   equipment_categories → asset_categories（新增 ledger_type：medical/non_medical/terminal + 12 项新种子）；
 * - 医械：medical_equipment_intake_batches（MEB-）；
 * - 非医：non_medical_equipment / _history / _intake_batches / _changes / _inventories / _inventory_items；
 * - 终端：terminal_devices / _history / terminal_intake_batches / terminal_changes / terminal_inventories / terminal_inventory_items；
 * - 固定资产（finance_fixed_assets 保留）：finance_fixed_asset_history / _changes / _inventories / _inventory_items /
 *   finance_fixed_asset_import_batches / _import_rows / finance_fixed_asset_reconciliations。
 * 约束下沉 PG：PK、NOT NULL、CHECK、UNIQUE、FK；每表 created_at/updated_at TIMESTAMPTZ；主表/单据表带 version 乐观锁；
 * 履历/明细/行表不带 version；无 JSONB/payload 列。
 * 种子：资产分类 17 项（5 医械 + 6 非医 + 6 终端）；权限点 non_medical_equipment:read/write、terminal:read/write、
 * fixed_asset:read/write 及角色映射（ON CONFLICT DO NOTHING，兼容既有库与空库新建）。
 */
import { PERMISSIONS, PERMISSION_CATALOG } from '../../shared/rbac.js';
import { seedRolePermissions, SEED_ASSET_CATEGORIES } from '../seed-data.js';

const sqlLiteral = (v: string): string => `'${v.replace(/'/g, "''")}'`;

const LEDGER_PERMISSION_KEYS = [
  PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ,
  PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE,
  PERMISSIONS.TERMINAL_READ,
  PERMISSIONS.TERMINAL_WRITE,
  PERMISSIONS.FIXED_ASSET_READ,
  PERMISSIONS.FIXED_ASSET_WRITE,
] as const;

const NEW_CATEGORY_IDS = ['nm_hvac', 'nm_power', 'nm_elevator', 'nm_water', 'nm_office', 'nm_other', 'term_desktop', 'term_laptop', 'term_printer', 'term_pda', 'term_network', 'term_other'] as const;

export const up = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  const newPermSet = new Set<string>(LEDGER_PERMISSION_KEYS);
  const permissionValues = PERMISSION_CATALOG.filter((p) => newPermSet.has(p.key))
    .map((p) => `(${sqlLiteral(p.key)}, ${sqlLiteral(p.module)}, ${sqlLiteral(p.description)})`)
    .join(',\n      ');
  const rolePermValues = seedRolePermissions()
    .filter((rp) => newPermSet.has(rp.permissionKey))
    .map((rp) => `(${sqlLiteral(rp.roleCode)}, ${sqlLiteral(rp.permissionKey)})`)
    .join(',\n      ');
  const newCategoryValues = SEED_ASSET_CATEGORIES.filter((c) => c.ledgerType !== 'medical')
    .map((c) => `(${sqlLiteral(c.id)}, ${sqlLiteral(c.name)}, ${sqlLiteral(c.description)}, ${c.sortOrder}, true, ${sqlLiteral(c.ledgerType)})`)
    .join(',\n      ');

  // ---- 1) 改名：equipment_categories → asset_categories（新增 ledger_type）----
  pgm.sql(`
    ALTER TABLE equipment_categories RENAME TO asset_categories;
    ALTER TABLE asset_categories RENAME CONSTRAINT equipment_categories_pkey TO asset_categories_pkey;
    ALTER TABLE asset_categories RENAME CONSTRAINT equipment_categories_id_format TO asset_categories_id_format;
    ALTER TABLE asset_categories RENAME CONSTRAINT equipment_categories_name_len TO asset_categories_name_len;
    ALTER TABLE asset_categories RENAME CONSTRAINT equipment_categories_description_len TO asset_categories_description_len;
    ALTER TABLE asset_categories RENAME CONSTRAINT equipment_categories_sort_order_range TO asset_categories_sort_order_range;
    ALTER TABLE asset_categories RENAME CONSTRAINT equipment_categories_version_positive TO asset_categories_version_positive;
    ALTER TABLE asset_categories ADD COLUMN ledger_type TEXT NOT NULL DEFAULT 'medical';
    ALTER TABLE asset_categories ADD CONSTRAINT asset_categories_ledger_type_valid CHECK (ledger_type IN ('medical', 'non_medical', 'terminal'));
    CREATE INDEX asset_categories_ledger_idx ON asset_categories (ledger_type, sort_order, id);
  `);

  // ---- 2) 医械批次表（先建，供 medical_equipment.intake_batch_id FK 引用）----
  pgm.sql(`
    -- medical_equipment_intake_batches：医械验收入库批次（MEB-xxxx；batch_no 唯一；status draft/completed/cancelled）
    CREATE TABLE medical_equipment_intake_batches (
      id             TEXT PRIMARY KEY,
      batch_no       TEXT NOT NULL,
      supplier_id    TEXT REFERENCES suppliers (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      department_id  TEXT REFERENCES departments (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      intake_date    DATE NOT NULL,
      item_count     INTEGER NOT NULL DEFAULT 0,
      total_amount   NUMERIC(14, 2) NOT NULL DEFAULT 0,
      status         TEXT NOT NULL DEFAULT 'draft',
      remark         TEXT NOT NULL DEFAULT '',
      created_by     TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version        INTEGER NOT NULL DEFAULT 1,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT medical_equipment_intake_batches_id_format CHECK (id ~ '^MEB-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT medical_equipment_intake_batches_batch_no_len CHECK (length(btrim(batch_no)) BETWEEN 1 AND 64),
      CONSTRAINT medical_equipment_intake_batches_item_count_non_negative CHECK (item_count >= 0),
      CONSTRAINT medical_equipment_intake_batches_total_amount_non_negative CHECK (total_amount >= 0),
      CONSTRAINT medical_equipment_intake_batches_status_valid CHECK (status IN ('draft', 'completed', 'cancelled')),
      CONSTRAINT medical_equipment_intake_batches_remark_len CHECK (length(remark) <= 2000),
      CONSTRAINT medical_equipment_intake_batches_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX medical_equipment_intake_batches_batch_no_key ON medical_equipment_intake_batches (batch_no);
    CREATE INDEX medical_equipment_intake_batches_date_idx ON medical_equipment_intake_batches (intake_date DESC, id DESC);
    CREATE INDEX medical_equipment_intake_batches_supplier_idx ON medical_equipment_intake_batches (supplier_id);
    CREATE INDEX medical_equipment_intake_batches_department_idx ON medical_equipment_intake_batches (department_id);
    CREATE INDEX medical_equipment_intake_batches_status_idx ON medical_equipment_intake_batches (status, updated_at DESC, id DESC);
  `);

  // ---- 3) 改名：equipment → medical_equipment（去 asset_kind，新增 intake_batch_id）----
  pgm.sql(`
    ALTER TABLE equipment RENAME TO medical_equipment;
    ALTER TABLE medical_equipment RENAME CONSTRAINT equipment_pkey TO medical_equipment_pkey;
    ALTER TABLE medical_equipment RENAME CONSTRAINT equipment_id_format TO medical_equipment_id_format;
    ALTER TABLE medical_equipment RENAME CONSTRAINT equipment_asset_code_format TO medical_equipment_asset_code_format;
    ALTER TABLE medical_equipment RENAME CONSTRAINT equipment_name_len TO medical_equipment_name_len;
    ALTER TABLE medical_equipment RENAME CONSTRAINT equipment_status_valid TO medical_equipment_status_valid;
    ALTER TABLE medical_equipment RENAME CONSTRAINT equipment_model_len TO medical_equipment_model_len;
    ALTER TABLE medical_equipment RENAME CONSTRAINT equipment_location_len TO medical_equipment_location_len;
    ALTER TABLE medical_equipment RENAME CONSTRAINT equipment_remark_len TO medical_equipment_remark_len;
    ALTER TABLE medical_equipment RENAME CONSTRAINT equipment_purchase_amount_non_negative TO medical_equipment_purchase_amount_non_negative;
    ALTER TABLE medical_equipment RENAME CONSTRAINT equipment_warranty_after_purchase TO medical_equipment_warranty_after_purchase;
    ALTER TABLE medical_equipment RENAME CONSTRAINT equipment_version_positive TO medical_equipment_version_positive;
    ALTER TABLE medical_equipment DROP CONSTRAINT equipment_asset_kind_valid;
    -- DROP COLUMN asset_kind 会连带删除依赖该列的 equipment_kind_idx
    ALTER TABLE medical_equipment DROP COLUMN asset_kind;
    ALTER INDEX equipment_asset_code_key RENAME TO medical_equipment_asset_code_key;
    ALTER INDEX equipment_category_idx RENAME TO medical_equipment_category_idx;
    ALTER INDEX equipment_department_idx RENAME TO medical_equipment_department_idx;
    ALTER INDEX equipment_supplier_idx RENAME TO medical_equipment_supplier_idx;
    ALTER INDEX equipment_staff_idx RENAME TO medical_equipment_staff_idx;
    ALTER INDEX equipment_status_idx RENAME TO medical_equipment_status_idx;
    CREATE INDEX medical_equipment_updated_idx ON medical_equipment (updated_at DESC, id DESC);
    ALTER TABLE medical_equipment ADD COLUMN intake_batch_id TEXT REFERENCES medical_equipment_intake_batches (id) ON DELETE SET NULL ON UPDATE CASCADE;
    CREATE INDEX medical_equipment_intake_batch_idx ON medical_equipment (intake_batch_id);
  `);

  // ---- 4) 改名：equipment_history → medical_equipment_history（equipment_id → medical_equipment_id）----
  pgm.sql(`
    ALTER TABLE equipment_history RENAME TO medical_equipment_history;
    ALTER TABLE medical_equipment_history RENAME COLUMN equipment_id TO medical_equipment_id;
    ALTER TABLE medical_equipment_history RENAME CONSTRAINT equipment_history_pkey TO medical_equipment_history_pkey;
    ALTER TABLE medical_equipment_history RENAME CONSTRAINT equipment_history_equipment_id_fkey TO medical_equipment_history_medical_equipment_id_fkey;
    ALTER TABLE medical_equipment_history RENAME CONSTRAINT equipment_history_operator_id_fkey TO medical_equipment_history_operator_id_fkey;
    ALTER TABLE medical_equipment_history RENAME CONSTRAINT equipment_history_version_positive TO medical_equipment_history_version_positive;
    ALTER TABLE medical_equipment_history RENAME CONSTRAINT equipment_history_action_valid TO medical_equipment_history_action_valid;
    ALTER TABLE medical_equipment_history RENAME CONSTRAINT equipment_history_from_status_valid TO medical_equipment_history_from_status_valid;
    ALTER TABLE medical_equipment_history RENAME CONSTRAINT equipment_history_to_status_valid TO medical_equipment_history_to_status_valid;
    ALTER TABLE medical_equipment_history RENAME CONSTRAINT equipment_history_operator_name_len TO medical_equipment_history_operator_name_len;
    ALTER TABLE medical_equipment_history RENAME CONSTRAINT equipment_history_comment_len TO medical_equipment_history_comment_len;
    ALTER INDEX equipment_history_eq_version_key RENAME TO medical_equipment_history_eq_version_key;
    ALTER INDEX equipment_history_eq_time_idx RENAME TO medical_equipment_history_eq_time_idx;
    ALTER INDEX equipment_history_operator_idx RENAME TO medical_equipment_history_operator_idx;
  `);

  // ---- 5) 非医疗设备台账（7 表）----
  pgm.sql(`
    -- non_medical_equipment_intake_batches：非医验收入库批次（NEB-xxxx；batch_no 唯一）
    CREATE TABLE non_medical_equipment_intake_batches (
      id             TEXT PRIMARY KEY,
      batch_no       TEXT NOT NULL,
      supplier_id    TEXT REFERENCES suppliers (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      department_id  TEXT REFERENCES departments (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      intake_date    DATE NOT NULL,
      item_count     INTEGER NOT NULL DEFAULT 0,
      total_amount   NUMERIC(14, 2) NOT NULL DEFAULT 0,
      status         TEXT NOT NULL DEFAULT 'draft',
      remark         TEXT NOT NULL DEFAULT '',
      created_by     TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version        INTEGER NOT NULL DEFAULT 1,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT non_medical_equipment_intake_batches_id_format CHECK (id ~ '^NEB-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT non_medical_equipment_intake_batches_batch_no_len CHECK (length(btrim(batch_no)) BETWEEN 1 AND 64),
      CONSTRAINT non_medical_equipment_intake_batches_item_count_non_negative CHECK (item_count >= 0),
      CONSTRAINT non_medical_equipment_intake_batches_total_amount_non_negative CHECK (total_amount >= 0),
      CONSTRAINT non_medical_equipment_intake_batches_status_valid CHECK (status IN ('draft', 'completed', 'cancelled')),
      CONSTRAINT non_medical_equipment_intake_batches_remark_len CHECK (length(remark) <= 2000),
      CONSTRAINT non_medical_equipment_intake_batches_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX non_medical_equipment_intake_batches_batch_no_key ON non_medical_equipment_intake_batches (batch_no);
    CREATE INDEX non_medical_equipment_intake_batches_date_idx ON non_medical_equipment_intake_batches (intake_date DESC, id DESC);
    CREATE INDEX non_medical_equipment_intake_batches_supplier_idx ON non_medical_equipment_intake_batches (supplier_id);
    CREATE INDEX non_medical_equipment_intake_batches_department_idx ON non_medical_equipment_intake_batches (department_id);

    -- non_medical_equipment：非医疗设备台账（NME-xxxx；asset_code 唯一；category_id 指向 asset_categories）
    CREATE TABLE non_medical_equipment (
      id                    TEXT PRIMARY KEY,
      asset_code            TEXT NOT NULL,
      name                  TEXT NOT NULL,
      category_id           TEXT NOT NULL REFERENCES asset_categories (id) ON DELETE RESTRICT ON UPDATE CASCADE,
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
      intake_batch_id       TEXT REFERENCES non_medical_equipment_intake_batches (id) ON DELETE SET NULL ON UPDATE CASCADE,
      remark                TEXT NOT NULL DEFAULT '',
      version               INTEGER NOT NULL DEFAULT 1,
      created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT non_medical_equipment_id_format CHECK (id ~ '^NME-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT non_medical_equipment_asset_code_format CHECK (asset_code ~ '^[A-Za-z0-9][A-Za-z0-9_.-]{1,63}$'),
      CONSTRAINT non_medical_equipment_name_len CHECK (length(btrim(name)) BETWEEN 1 AND 120),
      CONSTRAINT non_medical_equipment_status_valid CHECK (status IN ('in_stock', 'in_use', 'idle', 'under_repair', 'borrowed', 'retired', 'disposed')),
      CONSTRAINT non_medical_equipment_model_len CHECK (length(model) <= 120 AND length(serial_no) <= 120 AND length(manufacturer) <= 200),
      CONSTRAINT non_medical_equipment_location_len CHECK (length(location) <= 200),
      CONSTRAINT non_medical_equipment_remark_len CHECK (length(remark) <= 2000),
      CONSTRAINT non_medical_equipment_purchase_amount_non_negative CHECK (purchase_amount IS NULL OR purchase_amount >= 0),
      CONSTRAINT non_medical_equipment_warranty_after_purchase CHECK (warranty_until IS NULL OR purchased_at IS NULL OR warranty_until >= purchased_at),
      CONSTRAINT non_medical_equipment_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX non_medical_equipment_asset_code_key ON non_medical_equipment (asset_code);
    CREATE INDEX non_medical_equipment_updated_idx ON non_medical_equipment (updated_at DESC, id DESC);
    CREATE INDEX non_medical_equipment_category_idx ON non_medical_equipment (category_id);
    CREATE INDEX non_medical_equipment_department_idx ON non_medical_equipment (department_id);
    CREATE INDEX non_medical_equipment_supplier_idx ON non_medical_equipment (supplier_id);
    CREATE INDEX non_medical_equipment_staff_idx ON non_medical_equipment (responsible_staff_id);
    CREATE INDEX non_medical_equipment_status_idx ON non_medical_equipment (status);
    CREATE INDEX non_medical_equipment_intake_batch_idx ON non_medical_equipment (intake_batch_id);

    -- non_medical_equipment_history：非医设备履历（只追加；每版本一条；FK CASCADE）
    CREATE TABLE non_medical_equipment_history (
      id                        BIGSERIAL PRIMARY KEY,
      non_medical_equipment_id TEXT NOT NULL REFERENCES non_medical_equipment (id) ON DELETE CASCADE ON UPDATE CASCADE,
      equipment_version         INTEGER NOT NULL,
      action                    TEXT NOT NULL,
      from_status               TEXT,
      to_status                 TEXT NOT NULL,
      operator_id               TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      operator_name             TEXT NOT NULL,
      comment                   TEXT NOT NULL DEFAULT '',
      decided_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT non_medical_equipment_history_version_positive CHECK (equipment_version > 0),
      CONSTRAINT non_medical_equipment_history_action_valid CHECK (action IN ('create', 'update', 'status_change', 'change')),
      CONSTRAINT non_medical_equipment_history_from_status_valid CHECK (from_status IS NULL OR from_status IN ('in_stock', 'in_use', 'idle', 'under_repair', 'borrowed', 'retired', 'disposed')),
      CONSTRAINT non_medical_equipment_history_to_status_valid CHECK (to_status IN ('in_stock', 'in_use', 'idle', 'under_repair', 'borrowed', 'retired', 'disposed')),
      CONSTRAINT non_medical_equipment_history_operator_name_len CHECK (length(operator_name) BETWEEN 1 AND 100),
      CONSTRAINT non_medical_equipment_history_comment_len CHECK (length(comment) <= 2000)
    );
    CREATE UNIQUE INDEX non_medical_equipment_history_ver_key ON non_medical_equipment_history (non_medical_equipment_id, equipment_version);
    CREATE INDEX non_medical_equipment_history_time_idx ON non_medical_equipment_history (non_medical_equipment_id, decided_at, id);
    CREATE INDEX non_medical_equipment_history_operator_idx ON non_medical_equipment_history (operator_id, decided_at DESC);

    -- non_medical_equipment_changes：非医设备变更申请（NEC-xxxx；transfer/assign/return/repair/scrap/dispose）
    CREATE TABLE non_medical_equipment_changes (
      id                 TEXT PRIMARY KEY,
      equipment_id       TEXT NOT NULL REFERENCES non_medical_equipment (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      change_type        TEXT NOT NULL,
      from_department_id TEXT REFERENCES departments (id) ON DELETE SET NULL ON UPDATE CASCADE,
      to_department_id   TEXT REFERENCES departments (id) ON DELETE SET NULL ON UPDATE CASCADE,
      from_staff_id      TEXT REFERENCES staff (id) ON DELETE SET NULL ON UPDATE CASCADE,
      to_staff_id        TEXT REFERENCES staff (id) ON DELETE SET NULL ON UPDATE CASCADE,
      reason             TEXT NOT NULL,
      status             TEXT NOT NULL DEFAULT 'pending',
      requested_by       TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      decided_by         TEXT REFERENCES users (id) ON DELETE SET NULL ON UPDATE CASCADE,
      decided_at         TIMESTAMPTZ,
      decision_comment   TEXT NOT NULL DEFAULT '',
      version            INTEGER NOT NULL DEFAULT 1,
      created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT non_medical_equipment_changes_id_format CHECK (id ~ '^NEC-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT non_medical_equipment_changes_type_valid CHECK (change_type IN ('transfer', 'assign', 'return', 'repair', 'scrap', 'dispose')),
      CONSTRAINT non_medical_equipment_changes_reason_len CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
      CONSTRAINT non_medical_equipment_changes_status_valid CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
      CONSTRAINT non_medical_equipment_changes_decision_consistent CHECK (status IN ('pending', 'cancelled') OR decided_by IS NOT NULL),
      CONSTRAINT non_medical_equipment_changes_decided_after_created CHECK (decided_at IS NULL OR decided_at >= created_at),
      CONSTRAINT non_medical_equipment_changes_comment_len CHECK (length(decision_comment) <= 1000),
      CONSTRAINT non_medical_equipment_changes_version_positive CHECK (version > 0)
    );
    CREATE INDEX non_medical_equipment_changes_equipment_idx ON non_medical_equipment_changes (equipment_id, created_at DESC, id DESC);
    CREATE INDEX non_medical_equipment_changes_status_idx ON non_medical_equipment_changes (status, created_at DESC, id DESC);
    CREATE INDEX non_medical_equipment_changes_requested_by_idx ON non_medical_equipment_changes (requested_by);
    CREATE INDEX non_medical_equipment_changes_decided_by_idx ON non_medical_equipment_changes (decided_by);

    -- non_medical_equipment_inventories：非医设备盘点单（NEI-xxxx；status draft/in_progress/completed/cancelled）
    CREATE TABLE non_medical_equipment_inventories (
      id            TEXT PRIMARY KEY,
      title         TEXT NOT NULL,
      department_id TEXT REFERENCES departments (id) ON DELETE SET NULL ON UPDATE CASCADE,
      status        TEXT NOT NULL DEFAULT 'draft',
      started_by    TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      completed_by  TEXT REFERENCES users (id) ON DELETE SET NULL ON UPDATE CASCADE,
      completed_at  TIMESTAMPTZ,
      remark        TEXT NOT NULL DEFAULT '',
      version       INTEGER NOT NULL DEFAULT 1,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT non_medical_equipment_inventories_id_format CHECK (id ~ '^NEI-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT non_medical_equipment_inventories_title_len CHECK (length(btrim(title)) BETWEEN 1 AND 200),
      CONSTRAINT non_medical_equipment_inventories_status_valid CHECK (status IN ('draft', 'in_progress', 'completed', 'cancelled')),
      CONSTRAINT non_medical_equipment_inventories_complete_consistent CHECK ((completed_by IS NULL) = (completed_at IS NULL)),
      CONSTRAINT non_medical_equipment_inventories_remark_len CHECK (length(remark) <= 1000),
      CONSTRAINT non_medical_equipment_inventories_version_positive CHECK (version > 0)
    );
    CREATE INDEX non_medical_equipment_inventories_status_idx ON non_medical_equipment_inventories (status, updated_at DESC, id DESC);
    CREATE INDEX non_medical_equipment_inventories_department_idx ON non_medical_equipment_inventories (department_id);

    -- non_medical_equipment_inventory_items：非医盘点明细（inventory_id FK CASCADE；UNIQUE(inventory_id, equipment_id)）
    CREATE TABLE non_medical_equipment_inventory_items (
      id                     BIGSERIAL PRIMARY KEY,
      inventory_id           TEXT NOT NULL REFERENCES non_medical_equipment_inventories (id) ON DELETE CASCADE ON UPDATE CASCADE,
      equipment_id           TEXT NOT NULL REFERENCES non_medical_equipment (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      expected_department_id TEXT REFERENCES departments (id) ON DELETE SET NULL ON UPDATE CASCADE,
      actual_location        TEXT NOT NULL DEFAULT '',
      result                 TEXT NOT NULL DEFAULT 'pending',
      checked_by             TEXT REFERENCES users (id) ON DELETE SET NULL ON UPDATE CASCADE,
      checked_at             TIMESTAMPTZ,
      remark                 TEXT NOT NULL DEFAULT '',
      created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT non_medical_equipment_inventory_items_result_valid CHECK (result IN ('pending', 'matched', 'mismatch', 'missing', 'surplus')),
      CONSTRAINT non_medical_equipment_inventory_items_location_len CHECK (length(actual_location) <= 200),
      CONSTRAINT non_medical_equipment_inventory_items_remark_len CHECK (length(remark) <= 1000)
    );
    CREATE UNIQUE INDEX non_medical_equipment_inventory_items_key ON non_medical_equipment_inventory_items (inventory_id, equipment_id);
    CREATE INDEX non_medical_equipment_inventory_items_equipment_idx ON non_medical_equipment_inventory_items (equipment_id);
    CREATE INDEX non_medical_equipment_inventory_items_checked_by_idx ON non_medical_equipment_inventory_items (checked_by);
  `);

  // ---- 6) 终端设备台账（7 表）----
  pgm.sql(`
    -- terminal_intake_batches：终端验收入库批次（TEB-xxxx；batch_no 唯一）
    CREATE TABLE terminal_intake_batches (
      id             TEXT PRIMARY KEY,
      batch_no       TEXT NOT NULL,
      supplier_id    TEXT REFERENCES suppliers (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      department_id  TEXT REFERENCES departments (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      intake_date    DATE NOT NULL,
      item_count     INTEGER NOT NULL DEFAULT 0,
      total_amount   NUMERIC(14, 2) NOT NULL DEFAULT 0,
      status         TEXT NOT NULL DEFAULT 'draft',
      remark         TEXT NOT NULL DEFAULT '',
      created_by     TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version        INTEGER NOT NULL DEFAULT 1,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT terminal_intake_batches_id_format CHECK (id ~ '^TEB-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT terminal_intake_batches_batch_no_len CHECK (length(btrim(batch_no)) BETWEEN 1 AND 64),
      CONSTRAINT terminal_intake_batches_item_count_non_negative CHECK (item_count >= 0),
      CONSTRAINT terminal_intake_batches_total_amount_non_negative CHECK (total_amount >= 0),
      CONSTRAINT terminal_intake_batches_status_valid CHECK (status IN ('draft', 'completed', 'cancelled')),
      CONSTRAINT terminal_intake_batches_remark_len CHECK (length(remark) <= 2000),
      CONSTRAINT terminal_intake_batches_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX terminal_intake_batches_batch_no_key ON terminal_intake_batches (batch_no);
    CREATE INDEX terminal_intake_batches_date_idx ON terminal_intake_batches (intake_date DESC, id DESC);
    CREATE INDEX terminal_intake_batches_supplier_idx ON terminal_intake_batches (supplier_id);
    CREATE INDEX terminal_intake_batches_department_idx ON terminal_intake_batches (department_id);

    -- terminal_devices：终端设备台账（TRM-xxxx；asset_code 唯一；device_type 六类）
    CREATE TABLE terminal_devices (
      id                    TEXT PRIMARY KEY,
      asset_code            TEXT NOT NULL,
      name                  TEXT NOT NULL,
      category_id           TEXT NOT NULL REFERENCES asset_categories (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      department_id         TEXT REFERENCES departments (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      supplier_id           TEXT REFERENCES suppliers (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      responsible_staff_id  TEXT REFERENCES staff (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      device_type           TEXT NOT NULL DEFAULT 'other',
      hostname              TEXT NOT NULL DEFAULT '',
      ip_address            TEXT NOT NULL DEFAULT '',
      mac_address           TEXT NOT NULL DEFAULT '',
      os_name               TEXT NOT NULL DEFAULT '',
      spec                  TEXT NOT NULL DEFAULT '',
      model                 TEXT NOT NULL DEFAULT '',
      serial_no             TEXT NOT NULL DEFAULT '',
      manufacturer          TEXT NOT NULL DEFAULT '',
      status                TEXT NOT NULL DEFAULT 'in_stock',
      location              TEXT NOT NULL DEFAULT '',
      purchase_amount       NUMERIC(14, 2),
      purchased_at          TIMESTAMPTZ,
      warranty_until        TIMESTAMPTZ,
      intake_batch_id       TEXT REFERENCES terminal_intake_batches (id) ON DELETE SET NULL ON UPDATE CASCADE,
      remark                TEXT NOT NULL DEFAULT '',
      version               INTEGER NOT NULL DEFAULT 1,
      created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT terminal_devices_id_format CHECK (id ~ '^TRM-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT terminal_devices_asset_code_format CHECK (asset_code ~ '^[A-Za-z0-9][A-Za-z0-9_.-]{1,63}$'),
      CONSTRAINT terminal_devices_name_len CHECK (length(btrim(name)) BETWEEN 1 AND 120),
      CONSTRAINT terminal_devices_type_valid CHECK (device_type IN ('desktop', 'laptop', 'printer', 'pda', 'network', 'other')),
      CONSTRAINT terminal_devices_ip_format CHECK (ip_address = '' OR ip_address ~ '^([0-9]{1,3}\\.){3}[0-9]{1,3}$'),
      CONSTRAINT terminal_devices_mac_format CHECK (mac_address = '' OR mac_address ~ '^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$'),
      CONSTRAINT terminal_devices_status_valid CHECK (status IN ('in_stock', 'in_use', 'idle', 'under_repair', 'borrowed', 'retired', 'disposed')),
      CONSTRAINT terminal_devices_network_len CHECK (length(hostname) <= 120 AND length(ip_address) <= 45 AND length(mac_address) <= 17),
      CONSTRAINT terminal_devices_spec_len CHECK (length(os_name) <= 120 AND length(spec) <= 500),
      CONSTRAINT terminal_devices_model_len CHECK (length(model) <= 120 AND length(serial_no) <= 120 AND length(manufacturer) <= 200),
      CONSTRAINT terminal_devices_location_len CHECK (length(location) <= 200),
      CONSTRAINT terminal_devices_remark_len CHECK (length(remark) <= 2000),
      CONSTRAINT terminal_devices_purchase_amount_non_negative CHECK (purchase_amount IS NULL OR purchase_amount >= 0),
      CONSTRAINT terminal_devices_warranty_after_purchase CHECK (warranty_until IS NULL OR purchased_at IS NULL OR warranty_until >= purchased_at),
      CONSTRAINT terminal_devices_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX terminal_devices_asset_code_key ON terminal_devices (asset_code);
    CREATE INDEX terminal_devices_updated_idx ON terminal_devices (updated_at DESC, id DESC);
    CREATE INDEX terminal_devices_category_idx ON terminal_devices (category_id);
    CREATE INDEX terminal_devices_department_idx ON terminal_devices (department_id);
    CREATE INDEX terminal_devices_supplier_idx ON terminal_devices (supplier_id);
    CREATE INDEX terminal_devices_staff_idx ON terminal_devices (responsible_staff_id);
    CREATE INDEX terminal_devices_status_idx ON terminal_devices (status);
    CREATE INDEX terminal_devices_type_idx ON terminal_devices (device_type);
    CREATE INDEX terminal_devices_intake_batch_idx ON terminal_devices (intake_batch_id);

    -- terminal_devices_history：终端设备履历（只追加；每版本一条；FK CASCADE）
    CREATE TABLE terminal_devices_history (
      id                 BIGSERIAL PRIMARY KEY,
      terminal_device_id TEXT NOT NULL REFERENCES terminal_devices (id) ON DELETE CASCADE ON UPDATE CASCADE,
      device_version     INTEGER NOT NULL,
      action             TEXT NOT NULL,
      from_status        TEXT,
      to_status          TEXT NOT NULL,
      operator_id        TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      operator_name      TEXT NOT NULL,
      comment            TEXT NOT NULL DEFAULT '',
      decided_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT terminal_devices_history_version_positive CHECK (device_version > 0),
      CONSTRAINT terminal_devices_history_action_valid CHECK (action IN ('create', 'update', 'status_change', 'change')),
      CONSTRAINT terminal_devices_history_from_status_valid CHECK (from_status IS NULL OR from_status IN ('in_stock', 'in_use', 'idle', 'under_repair', 'borrowed', 'retired', 'disposed')),
      CONSTRAINT terminal_devices_history_to_status_valid CHECK (to_status IN ('in_stock', 'in_use', 'idle', 'under_repair', 'borrowed', 'retired', 'disposed')),
      CONSTRAINT terminal_devices_history_operator_name_len CHECK (length(operator_name) BETWEEN 1 AND 100),
      CONSTRAINT terminal_devices_history_comment_len CHECK (length(comment) <= 2000)
    );
    CREATE UNIQUE INDEX terminal_devices_history_ver_key ON terminal_devices_history (terminal_device_id, device_version);
    CREATE INDEX terminal_devices_history_time_idx ON terminal_devices_history (terminal_device_id, decided_at, id);
    CREATE INDEX terminal_devices_history_operator_idx ON terminal_devices_history (operator_id, decided_at DESC);

    -- terminal_changes：终端设备变更申请（TEC-xxxx；transfer/assign/return/repair/scrap/dispose）
    CREATE TABLE terminal_changes (
      id                 TEXT PRIMARY KEY,
      device_id          TEXT NOT NULL REFERENCES terminal_devices (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      change_type        TEXT NOT NULL,
      from_department_id TEXT REFERENCES departments (id) ON DELETE SET NULL ON UPDATE CASCADE,
      to_department_id   TEXT REFERENCES departments (id) ON DELETE SET NULL ON UPDATE CASCADE,
      from_staff_id      TEXT REFERENCES staff (id) ON DELETE SET NULL ON UPDATE CASCADE,
      to_staff_id        TEXT REFERENCES staff (id) ON DELETE SET NULL ON UPDATE CASCADE,
      reason             TEXT NOT NULL,
      status             TEXT NOT NULL DEFAULT 'pending',
      requested_by       TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      decided_by         TEXT REFERENCES users (id) ON DELETE SET NULL ON UPDATE CASCADE,
      decided_at         TIMESTAMPTZ,
      decision_comment   TEXT NOT NULL DEFAULT '',
      version            INTEGER NOT NULL DEFAULT 1,
      created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT terminal_changes_id_format CHECK (id ~ '^TEC-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT terminal_changes_type_valid CHECK (change_type IN ('transfer', 'assign', 'return', 'repair', 'scrap', 'dispose')),
      CONSTRAINT terminal_changes_reason_len CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
      CONSTRAINT terminal_changes_status_valid CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
      CONSTRAINT terminal_changes_decision_consistent CHECK (status IN ('pending', 'cancelled') OR decided_by IS NOT NULL),
      CONSTRAINT terminal_changes_decided_after_created CHECK (decided_at IS NULL OR decided_at >= created_at),
      CONSTRAINT terminal_changes_comment_len CHECK (length(decision_comment) <= 1000),
      CONSTRAINT terminal_changes_version_positive CHECK (version > 0)
    );
    CREATE INDEX terminal_changes_device_idx ON terminal_changes (device_id, created_at DESC, id DESC);
    CREATE INDEX terminal_changes_status_idx ON terminal_changes (status, created_at DESC, id DESC);
    CREATE INDEX terminal_changes_requested_by_idx ON terminal_changes (requested_by);
    CREATE INDEX terminal_changes_decided_by_idx ON terminal_changes (decided_by);

    -- terminal_inventories：终端设备盘点单（TEI-xxxx）
    CREATE TABLE terminal_inventories (
      id            TEXT PRIMARY KEY,
      title         TEXT NOT NULL,
      department_id TEXT REFERENCES departments (id) ON DELETE SET NULL ON UPDATE CASCADE,
      status        TEXT NOT NULL DEFAULT 'draft',
      started_by    TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      completed_by  TEXT REFERENCES users (id) ON DELETE SET NULL ON UPDATE CASCADE,
      completed_at  TIMESTAMPTZ,
      remark        TEXT NOT NULL DEFAULT '',
      version       INTEGER NOT NULL DEFAULT 1,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT terminal_inventories_id_format CHECK (id ~ '^TEI-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT terminal_inventories_title_len CHECK (length(btrim(title)) BETWEEN 1 AND 200),
      CONSTRAINT terminal_inventories_status_valid CHECK (status IN ('draft', 'in_progress', 'completed', 'cancelled')),
      CONSTRAINT terminal_inventories_complete_consistent CHECK ((completed_by IS NULL) = (completed_at IS NULL)),
      CONSTRAINT terminal_inventories_remark_len CHECK (length(remark) <= 1000),
      CONSTRAINT terminal_inventories_version_positive CHECK (version > 0)
    );
    CREATE INDEX terminal_inventories_status_idx ON terminal_inventories (status, updated_at DESC, id DESC);
    CREATE INDEX terminal_inventories_department_idx ON terminal_inventories (department_id);

    -- terminal_inventory_items：终端盘点明细（inventory_id FK CASCADE；UNIQUE(inventory_id, device_id)）
    CREATE TABLE terminal_inventory_items (
      id                     BIGSERIAL PRIMARY KEY,
      inventory_id           TEXT NOT NULL REFERENCES terminal_inventories (id) ON DELETE CASCADE ON UPDATE CASCADE,
      device_id              TEXT NOT NULL REFERENCES terminal_devices (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      expected_department_id TEXT REFERENCES departments (id) ON DELETE SET NULL ON UPDATE CASCADE,
      actual_location        TEXT NOT NULL DEFAULT '',
      result                 TEXT NOT NULL DEFAULT 'pending',
      checked_by             TEXT REFERENCES users (id) ON DELETE SET NULL ON UPDATE CASCADE,
      checked_at             TIMESTAMPTZ,
      remark                 TEXT NOT NULL DEFAULT '',
      created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT terminal_inventory_items_result_valid CHECK (result IN ('pending', 'matched', 'mismatch', 'missing', 'surplus')),
      CONSTRAINT terminal_inventory_items_location_len CHECK (length(actual_location) <= 200),
      CONSTRAINT terminal_inventory_items_remark_len CHECK (length(remark) <= 1000)
    );
    CREATE UNIQUE INDEX terminal_inventory_items_key ON terminal_inventory_items (inventory_id, device_id);
    CREATE INDEX terminal_inventory_items_device_idx ON terminal_inventory_items (device_id);
    CREATE INDEX terminal_inventory_items_checked_by_idx ON terminal_inventory_items (checked_by);
  `);

  // ---- 7) 固定资产台账扩展（7 表；finance_fixed_assets 保留不改名）----
  pgm.sql(`
    -- finance_fixed_asset_history：固定资产履历（只追加；每版本一条；asset_id FK CASCADE）
    CREATE TABLE finance_fixed_asset_history (
      id             BIGSERIAL PRIMARY KEY,
      asset_id       TEXT NOT NULL REFERENCES finance_fixed_assets (id) ON DELETE CASCADE ON UPDATE CASCADE,
      asset_version  INTEGER NOT NULL,
      action         TEXT NOT NULL,
      from_status    TEXT,
      to_status      TEXT NOT NULL,
      operator_id    TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      operator_name  TEXT NOT NULL,
      comment        TEXT NOT NULL DEFAULT '',
      decided_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT finance_fixed_asset_history_version_positive CHECK (asset_version > 0),
      CONSTRAINT finance_fixed_asset_history_action_valid CHECK (action IN ('create', 'update', 'status_change', 'change', 'depreciation', 'disposal', 'split', 'merge', 'import')),
      CONSTRAINT finance_fixed_asset_history_from_status_valid CHECK (from_status IS NULL OR from_status IN ('in_use', 'idle', 'pending_scrap', 'disposed')),
      CONSTRAINT finance_fixed_asset_history_to_status_valid CHECK (to_status IN ('in_use', 'idle', 'pending_scrap', 'disposed')),
      CONSTRAINT finance_fixed_asset_history_operator_name_len CHECK (length(operator_name) BETWEEN 1 AND 100),
      CONSTRAINT finance_fixed_asset_history_comment_len CHECK (length(comment) <= 2000)
    );
    CREATE UNIQUE INDEX finance_fixed_asset_history_ver_key ON finance_fixed_asset_history (asset_id, asset_version);
    CREATE INDEX finance_fixed_asset_history_time_idx ON finance_fixed_asset_history (asset_id, decided_at, id);
    CREATE INDEX finance_fixed_asset_history_operator_idx ON finance_fixed_asset_history (operator_id, decided_at DESC);

    -- finance_fixed_asset_changes：固定资产变更申请（FAC-xxxx；transfer/split/merge/append/dispose/revalue/adjust）
    CREATE TABLE finance_fixed_asset_changes (
      id                TEXT PRIMARY KEY,
      asset_id          TEXT NOT NULL REFERENCES finance_fixed_assets (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      target_asset_id   TEXT REFERENCES finance_fixed_assets (id) ON DELETE SET NULL ON UPDATE CASCADE,
      change_type       TEXT NOT NULL,
      from_department   TEXT NOT NULL DEFAULT '',
      to_department     TEXT NOT NULL DEFAULT '',
      from_person       TEXT NOT NULL DEFAULT '',
      to_person         TEXT NOT NULL DEFAULT '',
      amount            NUMERIC(14, 2) NOT NULL DEFAULT 0,
      reason            TEXT NOT NULL,
      status            TEXT NOT NULL DEFAULT 'pending',
      requested_by      TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      decided_by        TEXT REFERENCES users (id) ON DELETE SET NULL ON UPDATE CASCADE,
      decided_at        TIMESTAMPTZ,
      decision_comment  TEXT NOT NULL DEFAULT '',
      version           INTEGER NOT NULL DEFAULT 1,
      created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT finance_fixed_asset_changes_id_format CHECK (id ~ '^FAC-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT finance_fixed_asset_changes_type_valid CHECK (change_type IN ('transfer', 'split', 'merge', 'append', 'dispose', 'revalue', 'adjust')),
      CONSTRAINT finance_fixed_asset_changes_amount_non_negative CHECK (amount >= 0),
      CONSTRAINT finance_fixed_asset_changes_reason_len CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
      CONSTRAINT finance_fixed_asset_changes_status_valid CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
      CONSTRAINT finance_fixed_asset_changes_decision_consistent CHECK (status IN ('pending', 'cancelled') OR decided_by IS NOT NULL),
      CONSTRAINT finance_fixed_asset_changes_decided_after_created CHECK (decided_at IS NULL OR decided_at >= created_at),
      CONSTRAINT finance_fixed_asset_changes_comment_len CHECK (length(decision_comment) <= 1000),
      CONSTRAINT finance_fixed_asset_changes_version_positive CHECK (version > 0)
    );
    CREATE INDEX finance_fixed_asset_changes_asset_idx ON finance_fixed_asset_changes (asset_id, created_at DESC, id DESC);
    CREATE INDEX finance_fixed_asset_changes_status_idx ON finance_fixed_asset_changes (status, created_at DESC, id DESC);
    CREATE INDEX finance_fixed_asset_changes_requested_by_idx ON finance_fixed_asset_changes (requested_by);
    CREATE INDEX finance_fixed_asset_changes_decided_by_idx ON finance_fixed_asset_changes (decided_by);

    -- finance_fixed_asset_inventories：固定资产盘点单（FAI-xxxx）
    CREATE TABLE finance_fixed_asset_inventories (
      id            TEXT PRIMARY KEY,
      title         TEXT NOT NULL,
      status        TEXT NOT NULL DEFAULT 'draft',
      started_by    TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      completed_by  TEXT REFERENCES users (id) ON DELETE SET NULL ON UPDATE CASCADE,
      completed_at  TIMESTAMPTZ,
      remark        TEXT NOT NULL DEFAULT '',
      version       INTEGER NOT NULL DEFAULT 1,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT finance_fixed_asset_inventories_id_format CHECK (id ~ '^FAI-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT finance_fixed_asset_inventories_title_len CHECK (length(btrim(title)) BETWEEN 1 AND 200),
      CONSTRAINT finance_fixed_asset_inventories_status_valid CHECK (status IN ('draft', 'in_progress', 'completed', 'cancelled')),
      CONSTRAINT finance_fixed_asset_inventories_complete_consistent CHECK ((completed_by IS NULL) = (completed_at IS NULL)),
      CONSTRAINT finance_fixed_asset_inventories_remark_len CHECK (length(remark) <= 1000),
      CONSTRAINT finance_fixed_asset_inventories_version_positive CHECK (version > 0)
    );
    CREATE INDEX finance_fixed_asset_inventories_status_idx ON finance_fixed_asset_inventories (status, updated_at DESC, id DESC);

    -- finance_fixed_asset_inventory_items：固定资产盘点明细（inventory_id FK CASCADE；UNIQUE(inventory_id, asset_id)）
    CREATE TABLE finance_fixed_asset_inventory_items (
      id                  BIGSERIAL PRIMARY KEY,
      inventory_id        TEXT NOT NULL REFERENCES finance_fixed_asset_inventories (id) ON DELETE CASCADE ON UPDATE CASCADE,
      asset_id            TEXT NOT NULL REFERENCES finance_fixed_assets (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      expected_department TEXT NOT NULL DEFAULT '',
      actual_location     TEXT NOT NULL DEFAULT '',
      result              TEXT NOT NULL DEFAULT 'pending',
      checked_by          TEXT REFERENCES users (id) ON DELETE SET NULL ON UPDATE CASCADE,
      checked_at          TIMESTAMPTZ,
      remark              TEXT NOT NULL DEFAULT '',
      created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT finance_fixed_asset_inventory_items_result_valid CHECK (result IN ('pending', 'matched', 'mismatch', 'missing', 'surplus')),
      CONSTRAINT finance_fixed_asset_inventory_items_dept_len CHECK (length(expected_department) <= 100),
      CONSTRAINT finance_fixed_asset_inventory_items_location_len CHECK (length(actual_location) <= 200),
      CONSTRAINT finance_fixed_asset_inventory_items_remark_len CHECK (length(remark) <= 1000)
    );
    CREATE UNIQUE INDEX finance_fixed_asset_inventory_items_key ON finance_fixed_asset_inventory_items (inventory_id, asset_id);
    CREATE INDEX finance_fixed_asset_inventory_items_asset_idx ON finance_fixed_asset_inventory_items (asset_id);
    CREATE INDEX finance_fixed_asset_inventory_items_checked_by_idx ON finance_fixed_asset_inventory_items (checked_by);

    -- finance_fixed_asset_import_batches：固定资产导入批次（FIM-xxxx；batch_no 唯一；status draft/processing/completed/cancelled）
    CREATE TABLE finance_fixed_asset_import_batches (
      id               TEXT PRIMARY KEY,
      batch_no         TEXT NOT NULL,
      source_filename  TEXT NOT NULL DEFAULT '',
      total_rows       INTEGER NOT NULL DEFAULT 0,
      matched_count    INTEGER NOT NULL DEFAULT 0,
      created_count    INTEGER NOT NULL DEFAULT 0,
      error_count      INTEGER NOT NULL DEFAULT 0,
      status           TEXT NOT NULL DEFAULT 'draft',
      remark           TEXT NOT NULL DEFAULT '',
      created_by       TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version          INTEGER NOT NULL DEFAULT 1,
      created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT finance_fixed_asset_import_batches_id_format CHECK (id ~ '^FIM-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT finance_fixed_asset_import_batches_batch_no_len CHECK (length(btrim(batch_no)) BETWEEN 1 AND 64),
      CONSTRAINT finance_fixed_asset_import_batches_counts_non_negative CHECK (total_rows >= 0 AND matched_count >= 0 AND created_count >= 0 AND error_count >= 0),
      CONSTRAINT finance_fixed_asset_import_batches_status_valid CHECK (status IN ('draft', 'processing', 'completed', 'cancelled')),
      CONSTRAINT finance_fixed_asset_import_batches_filename_len CHECK (length(source_filename) <= 300),
      CONSTRAINT finance_fixed_asset_import_batches_remark_len CHECK (length(remark) <= 1000),
      CONSTRAINT finance_fixed_asset_import_batches_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX finance_fixed_asset_import_batches_batch_no_key ON finance_fixed_asset_import_batches (batch_no);
    CREATE INDEX finance_fixed_asset_import_batches_status_idx ON finance_fixed_asset_import_batches (status, updated_at DESC, id DESC);
    CREATE INDEX finance_fixed_asset_import_batches_created_by_idx ON finance_fixed_asset_import_batches (created_by);

    -- finance_fixed_asset_import_rows：固定资产导入明细行（batch_id FK CASCADE；UNIQUE(batch_id, row_no)）
    CREATE TABLE finance_fixed_asset_import_rows (
      id                   BIGSERIAL PRIMARY KEY,
      batch_id             TEXT NOT NULL REFERENCES finance_fixed_asset_import_batches (id) ON DELETE CASCADE ON UPDATE CASCADE,
      row_no               INTEGER NOT NULL,
      card_no              TEXT NOT NULL DEFAULT '',
      asset_name           TEXT NOT NULL DEFAULT '',
      category             TEXT,
      original_value       NUMERIC(14, 2),
      residual_rate        NUMERIC(5, 2),
      useful_life_years    INTEGER,
      depreciation_method  TEXT,
      start_date           DATE,
      using_department     TEXT NOT NULL DEFAULT '',
      responsible_person   TEXT NOT NULL DEFAULT '',
      status               TEXT NOT NULL DEFAULT 'pending',
      match_type           TEXT NOT NULL DEFAULT 'none',
      matched_asset_id     TEXT REFERENCES finance_fixed_assets (id) ON DELETE SET NULL ON UPDATE CASCADE,
      created_asset_id     TEXT REFERENCES finance_fixed_assets (id) ON DELETE SET NULL ON UPDATE CASCADE,
      error_message        TEXT NOT NULL DEFAULT '',
      created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT finance_fixed_asset_import_rows_row_no_positive CHECK (row_no > 0),
      CONSTRAINT finance_fixed_asset_import_rows_category_valid CHECK (category IS NULL OR category IN ('medical_equipment', 'general_equipment', 'furniture', 'vehicle', 'software', 'other')),
      CONSTRAINT finance_fixed_asset_import_rows_original_value_non_negative CHECK (original_value IS NULL OR original_value >= 0),
      CONSTRAINT finance_fixed_asset_import_rows_residual_rate_range CHECK (residual_rate IS NULL OR (residual_rate >= 0 AND residual_rate <= 100)),
      CONSTRAINT finance_fixed_asset_import_rows_life_range CHECK (useful_life_years IS NULL OR (useful_life_years BETWEEN 1 AND 100)),
      CONSTRAINT finance_fixed_asset_import_rows_method_valid CHECK (depreciation_method IS NULL OR depreciation_method IN ('straight_line', 'double_declining')),
      CONSTRAINT finance_fixed_asset_import_rows_status_valid CHECK (status IN ('pending', 'matched', 'created', 'error', 'skipped')),
      CONSTRAINT finance_fixed_asset_import_rows_match_type_valid CHECK (match_type IN ('none', 'one_to_one', 'one_to_many', 'many_to_one')),
      CONSTRAINT finance_fixed_asset_import_rows_text_len CHECK (length(card_no) <= 64 AND length(asset_name) <= 200 AND length(using_department) <= 100 AND length(responsible_person) <= 100),
      CONSTRAINT finance_fixed_asset_import_rows_error_len CHECK (length(error_message) <= 1000)
    );
    CREATE UNIQUE INDEX finance_fixed_asset_import_rows_key ON finance_fixed_asset_import_rows (batch_id, row_no);
    CREATE INDEX finance_fixed_asset_import_rows_status_idx ON finance_fixed_asset_import_rows (batch_id, status, row_no);
    CREATE INDEX finance_fixed_asset_import_rows_matched_idx ON finance_fixed_asset_import_rows (matched_asset_id);
    CREATE INDEX finance_fixed_asset_import_rows_created_idx ON finance_fixed_asset_import_rows (created_asset_id);

    -- finance_fixed_asset_reconciliations：固定资产对账单（FAR-xxxx；period YYYY-MM；difference = ledger_total - finance_total）
    CREATE TABLE finance_fixed_asset_reconciliations (
      id             TEXT PRIMARY KEY,
      title          TEXT NOT NULL,
      period         TEXT NOT NULL,
      status         TEXT NOT NULL DEFAULT 'draft',
      ledger_count   INTEGER NOT NULL DEFAULT 0,
      finance_count  INTEGER NOT NULL DEFAULT 0,
      ledger_total   NUMERIC(14, 2) NOT NULL DEFAULT 0,
      finance_total  NUMERIC(14, 2) NOT NULL DEFAULT 0,
      difference     NUMERIC(14, 2) NOT NULL DEFAULT 0,
      note           TEXT NOT NULL DEFAULT '',
      created_by     TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      closed_by      TEXT REFERENCES users (id) ON DELETE SET NULL ON UPDATE CASCADE,
      closed_at      TIMESTAMPTZ,
      version        INTEGER NOT NULL DEFAULT 1,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT finance_fixed_asset_reconciliations_id_format CHECK (id ~ '^FAR-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT finance_fixed_asset_reconciliations_title_len CHECK (length(btrim(title)) BETWEEN 1 AND 200),
      CONSTRAINT finance_fixed_asset_reconciliations_period_format CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
      CONSTRAINT finance_fixed_asset_reconciliations_status_valid CHECK (status IN ('draft', 'in_progress', 'balanced', 'unbalanced', 'closed')),
      CONSTRAINT finance_fixed_asset_reconciliations_counts_non_negative CHECK (ledger_count >= 0 AND finance_count >= 0),
      CONSTRAINT finance_fixed_asset_reconciliations_totals_non_negative CHECK (ledger_total >= 0 AND finance_total >= 0),
      CONSTRAINT finance_fixed_asset_reconciliations_difference_consistent CHECK (difference = ledger_total - finance_total),
      CONSTRAINT finance_fixed_asset_reconciliations_close_consistent CHECK ((closed_by IS NULL) = (closed_at IS NULL)),
      CONSTRAINT finance_fixed_asset_reconciliations_note_len CHECK (length(note) <= 1000),
      CONSTRAINT finance_fixed_asset_reconciliations_version_positive CHECK (version > 0)
    );
    CREATE INDEX finance_fixed_asset_reconciliations_period_idx ON finance_fixed_asset_reconciliations (period DESC, id DESC);
    CREATE INDEX finance_fixed_asset_reconciliations_status_idx ON finance_fixed_asset_reconciliations (status, updated_at DESC, id DESC);
    CREATE INDEX finance_fixed_asset_reconciliations_created_by_idx ON finance_fixed_asset_reconciliations (created_by);
  `);

  // ---- 8) 种子：分类 12 项新条目 + 权限点 6 个 + 角色映射 + schema_versions ----
  pgm.sql(`
    INSERT INTO asset_categories (id, name, description, sort_order, is_active, ledger_type) VALUES
      ${newCategoryValues}
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO permissions (key, module, description) VALUES
      ${permissionValues}
    ON CONFLICT (key) DO NOTHING;

    INSERT INTO role_permissions (role_code, permission_key) VALUES
      ${rolePermValues}
    ON CONFLICT (role_code, permission_key) DO NOTHING;

    INSERT INTO schema_versions (version, description) VALUES ('0016', 'asset ledgers: medical_equipment rename + non_medical_equipment + terminal_devices + finance_fixed_asset_* (20 tables)');
  `);
};

export const down = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  const keys = LEDGER_PERMISSION_KEYS.map((k) => sqlLiteral(k)).join(', ');
  const categoryIds = NEW_CATEGORY_IDS.map((id) => sqlLiteral(id)).join(', ');
  pgm.sql(`
    DELETE FROM schema_versions WHERE version = '0016';

    -- 先解除 medical_equipment.intake_batch_id 对批次表的引用
    ALTER TABLE medical_equipment DROP CONSTRAINT IF EXISTS medical_equipment_intake_batch_id_fkey;
    DROP INDEX IF EXISTS medical_equipment_intake_batch_idx;
    ALTER TABLE medical_equipment DROP COLUMN IF EXISTS intake_batch_id;

    -- 逆序删除 20 张新表
    DROP TABLE IF EXISTS finance_fixed_asset_reconciliations;
    DROP TABLE IF EXISTS finance_fixed_asset_import_rows;
    DROP TABLE IF EXISTS finance_fixed_asset_import_batches;
    DROP TABLE IF EXISTS finance_fixed_asset_inventory_items;
    DROP TABLE IF EXISTS finance_fixed_asset_inventories;
    DROP TABLE IF EXISTS finance_fixed_asset_changes;
    DROP TABLE IF EXISTS finance_fixed_asset_history;
    DROP TABLE IF EXISTS terminal_inventory_items;
    DROP TABLE IF EXISTS terminal_inventories;
    DROP TABLE IF EXISTS terminal_changes;
    DROP TABLE IF EXISTS terminal_devices_history;
    DROP TABLE IF EXISTS terminal_devices;
    DROP TABLE IF EXISTS terminal_intake_batches;
    DROP TABLE IF EXISTS non_medical_equipment_inventory_items;
    DROP TABLE IF EXISTS non_medical_equipment_inventories;
    DROP TABLE IF EXISTS non_medical_equipment_changes;
    DROP TABLE IF EXISTS non_medical_equipment_history;
    DROP TABLE IF EXISTS non_medical_equipment;
    DROP TABLE IF EXISTS non_medical_equipment_intake_batches;
    DROP TABLE IF EXISTS medical_equipment_intake_batches;

    -- 删除 6 个权限点与角色映射
    DELETE FROM role_permissions WHERE permission_key IN (${keys});
    DELETE FROM permissions WHERE key IN (${keys});

    -- asset_categories：删非医/终端种子、删 ledger_type 列与索引、约束与表名改回 equipment_categories
    DELETE FROM asset_categories WHERE id IN (${categoryIds});
    DROP INDEX IF EXISTS asset_categories_ledger_idx;
    ALTER TABLE asset_categories DROP CONSTRAINT IF EXISTS asset_categories_ledger_type_valid;
    ALTER TABLE asset_categories DROP COLUMN IF EXISTS ledger_type;
    ALTER TABLE asset_categories RENAME CONSTRAINT asset_categories_pkey TO equipment_categories_pkey;
    ALTER TABLE asset_categories RENAME CONSTRAINT asset_categories_id_format TO equipment_categories_id_format;
    ALTER TABLE asset_categories RENAME CONSTRAINT asset_categories_name_len TO equipment_categories_name_len;
    ALTER TABLE asset_categories RENAME CONSTRAINT asset_categories_description_len TO equipment_categories_description_len;
    ALTER TABLE asset_categories RENAME CONSTRAINT asset_categories_sort_order_range TO equipment_categories_sort_order_range;
    ALTER TABLE asset_categories RENAME CONSTRAINT asset_categories_version_positive TO equipment_categories_version_positive;
    ALTER TABLE asset_categories RENAME TO equipment_categories;

    -- medical_equipment_history：约束/索引/列/表名改回 equipment_history
    ALTER TABLE medical_equipment_history RENAME CONSTRAINT medical_equipment_history_pkey TO equipment_history_pkey;
    ALTER TABLE medical_equipment_history RENAME CONSTRAINT medical_equipment_history_medical_equipment_id_fkey TO equipment_history_equipment_id_fkey;
    ALTER TABLE medical_equipment_history RENAME CONSTRAINT medical_equipment_history_operator_id_fkey TO equipment_history_operator_id_fkey;
    ALTER TABLE medical_equipment_history RENAME CONSTRAINT medical_equipment_history_version_positive TO equipment_history_version_positive;
    ALTER TABLE medical_equipment_history RENAME CONSTRAINT medical_equipment_history_action_valid TO equipment_history_action_valid;
    ALTER TABLE medical_equipment_history RENAME CONSTRAINT medical_equipment_history_from_status_valid TO equipment_history_from_status_valid;
    ALTER TABLE medical_equipment_history RENAME CONSTRAINT medical_equipment_history_to_status_valid TO equipment_history_to_status_valid;
    ALTER TABLE medical_equipment_history RENAME CONSTRAINT medical_equipment_history_operator_name_len TO equipment_history_operator_name_len;
    ALTER TABLE medical_equipment_history RENAME CONSTRAINT medical_equipment_history_comment_len TO equipment_history_comment_len;
    ALTER INDEX medical_equipment_history_eq_version_key RENAME TO equipment_history_eq_version_key;
    ALTER INDEX medical_equipment_history_eq_time_idx RENAME TO equipment_history_eq_time_idx;
    ALTER INDEX medical_equipment_history_operator_idx RENAME TO equipment_history_operator_idx;
    ALTER TABLE medical_equipment_history RENAME COLUMN medical_equipment_id TO equipment_id;
    ALTER TABLE medical_equipment_history RENAME TO equipment_history;

    -- medical_equipment：补回 asset_kind 列与 CHECK、索引，约束/索引/表名改回 equipment
    ALTER TABLE medical_equipment RENAME CONSTRAINT medical_equipment_pkey TO equipment_pkey;
    ALTER TABLE medical_equipment RENAME CONSTRAINT medical_equipment_id_format TO equipment_id_format;
    ALTER TABLE medical_equipment RENAME CONSTRAINT medical_equipment_asset_code_format TO equipment_asset_code_format;
    ALTER TABLE medical_equipment RENAME CONSTRAINT medical_equipment_name_len TO equipment_name_len;
    ALTER TABLE medical_equipment RENAME CONSTRAINT medical_equipment_status_valid TO equipment_status_valid;
    ALTER TABLE medical_equipment RENAME CONSTRAINT medical_equipment_model_len TO equipment_model_len;
    ALTER TABLE medical_equipment RENAME CONSTRAINT medical_equipment_location_len TO equipment_location_len;
    ALTER TABLE medical_equipment RENAME CONSTRAINT medical_equipment_remark_len TO equipment_remark_len;
    ALTER TABLE medical_equipment RENAME CONSTRAINT medical_equipment_purchase_amount_non_negative TO equipment_purchase_amount_non_negative;
    ALTER TABLE medical_equipment RENAME CONSTRAINT medical_equipment_warranty_after_purchase TO equipment_warranty_after_purchase;
    ALTER TABLE medical_equipment RENAME CONSTRAINT medical_equipment_version_positive TO equipment_version_positive;
    ALTER INDEX medical_equipment_asset_code_key RENAME TO equipment_asset_code_key;
    ALTER INDEX medical_equipment_category_idx RENAME TO equipment_category_idx;
    ALTER INDEX medical_equipment_department_idx RENAME TO equipment_department_idx;
    ALTER INDEX medical_equipment_supplier_idx RENAME TO equipment_supplier_idx;
    ALTER INDEX medical_equipment_staff_idx RENAME TO equipment_staff_idx;
    ALTER INDEX medical_equipment_status_idx RENAME TO equipment_status_idx;
    DROP INDEX IF EXISTS medical_equipment_updated_idx;
    ALTER TABLE medical_equipment ADD COLUMN asset_kind TEXT NOT NULL DEFAULT 'medical';
    ALTER TABLE medical_equipment ADD CONSTRAINT equipment_asset_kind_valid CHECK (asset_kind IN ('medical', 'non_medical', 'fixed_asset'));
    CREATE INDEX equipment_kind_idx ON medical_equipment (asset_kind, updated_at DESC, id DESC);
    ALTER TABLE medical_equipment RENAME TO equipment;
  `);
};
