/**
 * 数据库迁移：0012_finance
 * S5-b 财务模块（finance）：
 * - finance_contracts：合同台账（CT-xxxx；编号唯一；类型/相对方/金额/起止日期/关联项目/状态/到期预警；version 乐观锁）
 * - finance_contract_changes：合同变更记录（CC-xxxx；contract_id FK CASCADE；变更类型/日期/金额增减/原因；只追加）
 * - finance_invoices：发票登记（INV-xxxx；开具/接收方向；同一方向发票号唯一；关联合同 FK SET NULL；不含税金额/税率/税额/价税合计；状态）
 * - finance_budgets：预算编制与执行（BDG-xxxx；编号唯一；年度/科室/关联项目/科目/预算金额/已执行金额；状态）
 * - finance_fixed_assets：固定资产卡片（FA-xxxx；card_no 唯一；原值/残值率/使用年限/折旧方法/累计折旧/净值/使用科室/责任人；equipment_id FK 可空）
 * - finance_depreciation_entries：折旧计提明细（DPR-xxxx；asset_id FK CASCADE；period YYYY-MM 同资产唯一；本期折旧额/累计折旧/净值）
 * 约束下沉 PG：PK、NOT NULL、CHECK、UNIQUE、FK；每表 created_at/updated_at TIMESTAMPTZ；金额 NUMERIC(14,2)；无 JSONB/payload 列。
 * 种子：权限点 finance:read / finance:write 及角色映射（ON CONFLICT DO NOTHING）。
 */
import { PERMISSIONS, PERMISSION_CATALOG } from '../../shared/rbac.js';
import { seedRolePermissions } from '../seed-data.js';

const sqlLiteral = (v: string): string => `'${v.replace(/'/g, "''")}'`;

const FINANCE_PERMISSION_KEYS = [PERMISSIONS.FINANCE_READ, PERMISSIONS.FINANCE_WRITE] as const;

export const up = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  const newPermSet = new Set<string>(FINANCE_PERMISSION_KEYS);
  const permissionValues = PERMISSION_CATALOG.filter((p) => newPermSet.has(p.key))
    .map((p) => `(${sqlLiteral(p.key)}, ${sqlLiteral(p.module)}, ${sqlLiteral(p.description)})`)
    .join(',\n      ');
  const rolePermValues = seedRolePermissions()
    .filter((rp) => newPermSet.has(rp.permissionKey))
    .map((rp) => `(${sqlLiteral(rp.roleCode)}, ${sqlLiteral(rp.permissionKey)})`)
    .join(',\n      ');

  pgm.sql(`
    -- finance_contracts：合同台账（CT-xxxx；contract_type 五类；status active/partially_invoiced/fully_invoiced/expiring_soon/archived）
    CREATE TABLE finance_contracts (
      id              TEXT PRIMARY KEY,
      code            TEXT NOT NULL,
      name            TEXT NOT NULL,
      contract_type   TEXT NOT NULL DEFAULT 'equipment_procurement',
      counterparty    TEXT NOT NULL,
      amount          NUMERIC(14, 2) NOT NULL DEFAULT 0,
      start_date      DATE,
      end_date        DATE,
      project_id      TEXT REFERENCES projects (id) ON DELETE SET NULL ON UPDATE CASCADE,
      status          TEXT NOT NULL DEFAULT 'active',
      description     TEXT NOT NULL DEFAULT '',
      created_by      TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version         INTEGER NOT NULL DEFAULT 1,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT finance_contracts_id_format CHECK (id ~ '^CT-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT finance_contracts_code_format CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9_-]{1,31}$'),
      CONSTRAINT finance_contracts_name_len CHECK (length(btrim(name)) BETWEEN 1 AND 200),
      CONSTRAINT finance_contracts_type_valid CHECK (contract_type IN ('equipment_procurement', 'maintenance_service', 'metrology_testing', 'minor_repair', 'consumable_accessory')),
      CONSTRAINT finance_contracts_counterparty_len CHECK (length(btrim(counterparty)) BETWEEN 1 AND 200),
      CONSTRAINT finance_contracts_amount_non_negative CHECK (amount >= 0),
      CONSTRAINT finance_contracts_date_order CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date),
      CONSTRAINT finance_contracts_status_valid CHECK (status IN ('active', 'partially_invoiced', 'fully_invoiced', 'expiring_soon', 'archived')),
      CONSTRAINT finance_contracts_description_len CHECK (length(description) <= 2000),
      CONSTRAINT finance_contracts_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX finance_contracts_code_key ON finance_contracts (code);
    CREATE INDEX finance_contracts_status_idx ON finance_contracts (status, updated_at DESC, id DESC);
    CREATE INDEX finance_contracts_project_idx ON finance_contracts (project_id);
    CREATE INDEX finance_contracts_end_date_idx ON finance_contracts (end_date NULLS LAST, id);
    CREATE INDEX finance_contracts_created_by_idx ON finance_contracts (created_by);

    -- finance_contract_changes：合同变更记录（CC-xxxx；contract_id FK CASCADE；change_type amount/term/scope/other；金额增减可为负）
    CREATE TABLE finance_contract_changes (
      id            TEXT PRIMARY KEY,
      contract_id   TEXT NOT NULL REFERENCES finance_contracts (id) ON DELETE CASCADE ON UPDATE CASCADE,
      change_type   TEXT NOT NULL DEFAULT 'amount',
      change_date   DATE NOT NULL,
      amount_delta  NUMERIC(14, 2) NOT NULL DEFAULT 0,
      reason        TEXT NOT NULL,
      created_by    TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version       INTEGER NOT NULL DEFAULT 1,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT finance_contract_changes_id_format CHECK (id ~ '^CC-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT finance_contract_changes_type_valid CHECK (change_type IN ('amount', 'term', 'scope', 'other')),
      CONSTRAINT finance_contract_changes_reason_len CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
      CONSTRAINT finance_contract_changes_version_positive CHECK (version > 0)
    );
    CREATE INDEX finance_contract_changes_contract_idx ON finance_contract_changes (contract_id, change_date DESC, id DESC);
    CREATE INDEX finance_contract_changes_created_by_idx ON finance_contract_changes (created_by);

    -- finance_invoices：发票登记（INV-xxxx；direction issued/received；同一方向发票号唯一；total_amount = amount_excl_tax + tax_amount）
    CREATE TABLE finance_invoices (
      id                TEXT PRIMARY KEY,
      direction         TEXT NOT NULL DEFAULT 'issued',
      invoice_no        TEXT NOT NULL,
      title             TEXT NOT NULL DEFAULT '',
      contract_id       TEXT REFERENCES finance_contracts (id) ON DELETE SET NULL ON UPDATE CASCADE,
      amount_excl_tax   NUMERIC(14, 2) NOT NULL DEFAULT 0,
      tax_rate          NUMERIC(5, 2) NOT NULL DEFAULT 0,
      tax_amount        NUMERIC(14, 2) NOT NULL DEFAULT 0,
      total_amount      NUMERIC(14, 2) NOT NULL DEFAULT 0,
      issue_date        DATE NOT NULL,
      status            TEXT NOT NULL DEFAULT 'pending_verification',
      verified_by       TEXT REFERENCES users (id) ON DELETE SET NULL ON UPDATE CASCADE,
      verified_at       TIMESTAMPTZ,
      remark            TEXT NOT NULL DEFAULT '',
      created_by        TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version           INTEGER NOT NULL DEFAULT 1,
      created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT finance_invoices_id_format CHECK (id ~ '^INV-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT finance_invoices_direction_valid CHECK (direction IN ('issued', 'received')),
      CONSTRAINT finance_invoices_invoice_no_len CHECK (length(btrim(invoice_no)) BETWEEN 1 AND 64),
      CONSTRAINT finance_invoices_title_len CHECK (length(title) <= 200),
      CONSTRAINT finance_invoices_amount_non_negative CHECK (amount_excl_tax >= 0 AND tax_amount >= 0 AND total_amount >= 0),
      CONSTRAINT finance_invoices_tax_rate_range CHECK (tax_rate >= 0 AND tax_rate <= 100),
      CONSTRAINT finance_invoices_total_consistent CHECK (total_amount = amount_excl_tax + tax_amount),
      CONSTRAINT finance_invoices_status_valid CHECK (status IN ('pending_verification', 'verified_pending_payment', 'writing_off', 'paid_archived', 'rejected')),
      CONSTRAINT finance_invoices_remark_len CHECK (length(remark) <= 1000),
      CONSTRAINT finance_invoices_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX finance_invoices_direction_no_key ON finance_invoices (direction, invoice_no);
    CREATE INDEX finance_invoices_status_idx ON finance_invoices (status, updated_at DESC, id DESC);
    CREATE INDEX finance_invoices_contract_idx ON finance_invoices (contract_id);
    CREATE INDEX finance_invoices_issue_date_idx ON finance_invoices (issue_date DESC, id DESC);
    CREATE INDEX finance_invoices_created_by_idx ON finance_invoices (created_by);

    -- finance_budgets：预算编制与执行（BDG-xxxx；年度/科室/关联项目/科目；已执行金额允许超预算以触发超支预警）
    CREATE TABLE finance_budgets (
      id              TEXT PRIMARY KEY,
      code            TEXT NOT NULL,
      name            TEXT NOT NULL,
      year            INTEGER NOT NULL,
      department      TEXT NOT NULL DEFAULT '',
      project_id      TEXT REFERENCES projects (id) ON DELETE SET NULL ON UPDATE CASCADE,
      category        TEXT NOT NULL DEFAULT 'other',
      amount          NUMERIC(14, 2) NOT NULL DEFAULT 0,
      executed_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
      status          TEXT NOT NULL DEFAULT 'draft',
      remark          TEXT NOT NULL DEFAULT '',
      created_by      TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version         INTEGER NOT NULL DEFAULT 1,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT finance_budgets_id_format CHECK (id ~ '^BDG-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT finance_budgets_code_format CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9_-]{1,31}$'),
      CONSTRAINT finance_budgets_name_len CHECK (length(btrim(name)) BETWEEN 1 AND 200),
      CONSTRAINT finance_budgets_year_range CHECK (year BETWEEN 2000 AND 2100),
      CONSTRAINT finance_budgets_department_len CHECK (length(department) <= 100),
      CONSTRAINT finance_budgets_category_valid CHECK (category IN ('equipment', 'maintenance', 'consumables', 'informatization', 'infrastructure', 'research', 'other')),
      CONSTRAINT finance_budgets_amount_non_negative CHECK (amount >= 0 AND executed_amount >= 0),
      CONSTRAINT finance_budgets_status_valid CHECK (status IN ('draft', 'approved', 'executing', 'closed')),
      CONSTRAINT finance_budgets_remark_len CHECK (length(remark) <= 1000),
      CONSTRAINT finance_budgets_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX finance_budgets_code_key ON finance_budgets (code);
    CREATE INDEX finance_budgets_year_idx ON finance_budgets (year DESC, status, updated_at DESC, id DESC);
    CREATE INDEX finance_budgets_project_idx ON finance_budgets (project_id);
    CREATE INDEX finance_budgets_created_by_idx ON finance_budgets (created_by);

    -- finance_fixed_assets：固定资产卡片（FA-xxxx；净值 = 原值 - 累计折旧；折旧方法 straight_line/double_declining）
    CREATE TABLE finance_fixed_assets (
      id                       TEXT PRIMARY KEY,
      card_no                  TEXT NOT NULL,
      name                     TEXT NOT NULL,
      category                 TEXT NOT NULL DEFAULT 'medical_equipment',
      original_value           NUMERIC(14, 2) NOT NULL DEFAULT 0,
      residual_rate            NUMERIC(5, 2) NOT NULL DEFAULT 5.00,
      useful_life_years        INTEGER NOT NULL DEFAULT 5,
      depreciation_method      TEXT NOT NULL DEFAULT 'straight_line',
      accumulated_depreciation NUMERIC(14, 2) NOT NULL DEFAULT 0,
      net_book_value           NUMERIC(14, 2) NOT NULL DEFAULT 0,
      start_date               DATE NOT NULL,
      using_department         TEXT NOT NULL DEFAULT '',
      responsible_person       TEXT NOT NULL DEFAULT '',
      equipment_id             TEXT REFERENCES equipment (id) ON DELETE SET NULL ON UPDATE CASCADE,
      status                   TEXT NOT NULL DEFAULT 'in_use',
      remark                   TEXT NOT NULL DEFAULT '',
      created_by               TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version                  INTEGER NOT NULL DEFAULT 1,
      created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT finance_fixed_assets_id_format CHECK (id ~ '^FA-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT finance_fixed_assets_card_no_format CHECK (card_no ~ '^[A-Za-z0-9][A-Za-z0-9_-]{1,63}$'),
      CONSTRAINT finance_fixed_assets_name_len CHECK (length(btrim(name)) BETWEEN 1 AND 200),
      CONSTRAINT finance_fixed_assets_category_valid CHECK (category IN ('medical_equipment', 'general_equipment', 'furniture', 'vehicle', 'software', 'other')),
      CONSTRAINT finance_fixed_assets_original_non_negative CHECK (original_value >= 0),
      CONSTRAINT finance_fixed_assets_residual_rate_range CHECK (residual_rate >= 0 AND residual_rate <= 100),
      CONSTRAINT finance_fixed_assets_life_range CHECK (useful_life_years BETWEEN 1 AND 100),
      CONSTRAINT finance_fixed_assets_method_valid CHECK (depreciation_method IN ('straight_line', 'double_declining')),
      CONSTRAINT finance_fixed_assets_accumulated_non_negative CHECK (accumulated_depreciation >= 0),
      CONSTRAINT finance_fixed_assets_nbv_consistent CHECK (net_book_value = original_value - accumulated_depreciation),
      CONSTRAINT finance_fixed_assets_net_book_value_non_negative CHECK (net_book_value >= 0),
      CONSTRAINT finance_fixed_assets_status_valid CHECK (status IN ('in_use', 'idle', 'pending_scrap', 'disposed')),
      CONSTRAINT finance_fixed_assets_department_len CHECK (length(using_department) <= 100 AND length(responsible_person) <= 100),
      CONSTRAINT finance_fixed_assets_remark_len CHECK (length(remark) <= 1000),
      CONSTRAINT finance_fixed_assets_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX finance_fixed_assets_card_no_key ON finance_fixed_assets (card_no);
    CREATE INDEX finance_fixed_assets_status_idx ON finance_fixed_assets (status, updated_at DESC, id DESC);
    CREATE INDEX finance_fixed_assets_equipment_idx ON finance_fixed_assets (equipment_id);
    CREATE INDEX finance_fixed_assets_created_by_idx ON finance_fixed_assets (created_by);

    -- finance_depreciation_entries：折旧计提明细（DPR-xxxx；asset_id FK CASCADE；period YYYY-MM 同资产唯一）
    CREATE TABLE finance_depreciation_entries (
      id                TEXT PRIMARY KEY,
      asset_id          TEXT NOT NULL REFERENCES finance_fixed_assets (id) ON DELETE CASCADE ON UPDATE CASCADE,
      period            TEXT NOT NULL,
      method            TEXT NOT NULL DEFAULT 'straight_line',
      amount            NUMERIC(14, 2) NOT NULL DEFAULT 0,
      accumulated_after NUMERIC(14, 2) NOT NULL DEFAULT 0,
      net_value_after   NUMERIC(14, 2) NOT NULL DEFAULT 0,
      note              TEXT NOT NULL DEFAULT '',
      created_by        TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version           INTEGER NOT NULL DEFAULT 1,
      created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT finance_depreciation_entries_id_format CHECK (id ~ '^DPR-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT finance_depreciation_entries_period_format CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
      CONSTRAINT finance_depreciation_entries_method_valid CHECK (method IN ('straight_line', 'double_declining')),
      CONSTRAINT finance_depreciation_entries_amount_non_negative CHECK (amount >= 0 AND accumulated_after >= 0 AND net_value_after >= 0),
      CONSTRAINT finance_depreciation_entries_note_len CHECK (length(note) <= 500),
      CONSTRAINT finance_depreciation_entries_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX finance_depreciation_entries_asset_period_key ON finance_depreciation_entries (asset_id, period);
    CREATE INDEX finance_depreciation_entries_period_idx ON finance_depreciation_entries (period DESC, id DESC);
    CREATE INDEX finance_depreciation_entries_created_by_idx ON finance_depreciation_entries (created_by);

    -- ---- 种子：权限点 finance:read/finance:write + 角色映射（ON CONFLICT DO NOTHING）----
    INSERT INTO permissions (key, module, description) VALUES
      ${permissionValues}
    ON CONFLICT (key) DO NOTHING;

    INSERT INTO role_permissions (role_code, permission_key) VALUES
      ${rolePermValues}
    ON CONFLICT (role_code, permission_key) DO NOTHING;

    INSERT INTO schema_versions (version, description) VALUES ('0012', 'S5-b finance tables: finance_contracts, finance_contract_changes, finance_invoices, finance_budgets, finance_fixed_assets, finance_depreciation_entries');
  `);
};

export const down = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  const keys = FINANCE_PERMISSION_KEYS.map((k) => sqlLiteral(k)).join(', ');
  pgm.sql(`
    DELETE FROM schema_versions WHERE version = '0012';
    DROP TABLE IF EXISTS finance_depreciation_entries;
    DROP TABLE IF EXISTS finance_invoices;
    DROP TABLE IF EXISTS finance_contract_changes;
    DROP TABLE IF EXISTS finance_contracts;
    DROP TABLE IF EXISTS finance_fixed_assets;
    DROP TABLE IF EXISTS finance_budgets;
    DELETE FROM role_permissions WHERE permission_key IN (${keys});
    DELETE FROM permissions WHERE key IN (${keys});
  `);
};
