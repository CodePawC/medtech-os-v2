/**
 * 数据库迁移：0015_repair_incentive
 * S5 P1 报修积分 / 榜单 / 兑换（repair-incentive）：
 * - incentive_point_rules：积分规则配置（报修完工/巡检合格/项目里程碑等；code 唯一；points>0；max_per_month 可空）；
 * - incentive_accounts：积分账户汇总（user_id 唯一；balance/total_earned/total_spent 整数且 total_earned = balance + total_spent）；
 * - incentive_rewards：兑换商品（code 唯一；points_cost>0；stock>=0；redeemed_count>=0；下架 is_active=false）；
 * - incentive_redemptions：兑换申请（pending_review → approved → issued → verified；pending_review/approved 可 rejected/cancelled；
 *   提交时事务内扣减积分与库存，驳回/取消事务内退回积分与库存；reward_name/points_cost 为提交时快照）；
 * - incentive_ledger：积分流水（只追加：earn 正分 / redeem 负分 / refund 正分 / adjust 可正可负；balance_after 记录入账后余额；
 *   source_type + source_id + entry_type 部分唯一索引防重复发放；redemption_id 关联兑换单）。
 * 约束下沉 PG：PK、NOT NULL、CHECK、UNIQUE、FK；每表 created_at/updated_at TIMESTAMPTZ 与 version 乐观锁；无 JSONB/payload 列；积分为 INTEGER（禁止浮点）。
 * 种子：权限点 incentive:read / incentive:write / incentive:redeem / incentive:manage 及角色映射（ON CONFLICT DO NOTHING，兼容既有库与空库新建）。
 */
import { PERMISSIONS, PERMISSION_CATALOG } from '../../shared/rbac.js';
import { seedRolePermissions } from '../seed-data.js';

const sqlLiteral = (v: string): string => `'${v.replace(/'/g, "''")}'`;

const INCENTIVE_PERMISSION_KEYS = [
  PERMISSIONS.INCENTIVE_READ,
  PERMISSIONS.INCENTIVE_WRITE,
  PERMISSIONS.INCENTIVE_REDEEM,
  PERMISSIONS.INCENTIVE_MANAGE,
] as const;

export const up = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  const newPermSet = new Set<string>(INCENTIVE_PERMISSION_KEYS);
  const permissionValues = PERMISSION_CATALOG.filter((p) => newPermSet.has(p.key))
    .map((p) => `(${sqlLiteral(p.key)}, ${sqlLiteral(p.module)}, ${sqlLiteral(p.description)})`)
    .join(',\n      ');
  const rolePermValues = seedRolePermissions()
    .filter((rp) => newPermSet.has(rp.permissionKey))
    .map((rp) => `(${sqlLiteral(rp.roleCode)}, ${sqlLiteral(rp.permissionKey)})`)
    .join(',\n      ');

  pgm.sql(`
    -- incentive_point_rules：积分规则配置（报修完工/巡检合格/项目里程碑等；max_per_month 为空表示不限次数）
    CREATE TABLE incentive_point_rules (
      id             TEXT PRIMARY KEY,
      code           TEXT NOT NULL,
      name           TEXT NOT NULL,
      category       TEXT NOT NULL DEFAULT 'repair',
      points         INTEGER NOT NULL,
      max_per_month  INTEGER,
      description    TEXT NOT NULL DEFAULT '',
      is_active      BOOLEAN NOT NULL DEFAULT true,
      created_by     TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      updated_by     TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version        INTEGER NOT NULL DEFAULT 1,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT incentive_point_rules_id_format CHECK (id ~ '^IRL-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT incentive_point_rules_code_format CHECK (code ~ '^[a-z][a-z0-9_]{2,63}$'),
      CONSTRAINT incentive_point_rules_name_len CHECK (length(btrim(name)) BETWEEN 1 AND 100),
      CONSTRAINT incentive_point_rules_category_valid CHECK (category IN ('repair', 'inspection', 'project', 'other')),
      CONSTRAINT incentive_point_rules_points_positive CHECK (points > 0 AND points <= 100000),
      CONSTRAINT incentive_point_rules_max_month_positive CHECK (max_per_month IS NULL OR (max_per_month > 0 AND max_per_month <= 1000)),
      CONSTRAINT incentive_point_rules_desc_len CHECK (length(description) <= 500),
      CONSTRAINT incentive_point_rules_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX incentive_point_rules_code_key ON incentive_point_rules (code);
    CREATE INDEX incentive_point_rules_active_idx ON incentive_point_rules (is_active, category, id);

    -- incentive_accounts：积分账户汇总（每人一行；total_earned = balance + total_spent 恒等；账户由首次积分入账/兑换时创建）
    CREATE TABLE incentive_accounts (
      id             TEXT PRIMARY KEY,
      user_id        TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      department_id  TEXT REFERENCES departments (id) ON DELETE SET NULL ON UPDATE CASCADE,
      balance        INTEGER NOT NULL DEFAULT 0,
      total_earned   INTEGER NOT NULL DEFAULT 0,
      total_spent    INTEGER NOT NULL DEFAULT 0,
      version        INTEGER NOT NULL DEFAULT 1,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT incentive_accounts_id_format CHECK (id ~ '^IAC-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT incentive_accounts_balance_non_negative CHECK (balance >= 0),
      CONSTRAINT incentive_accounts_earned_non_negative CHECK (total_earned >= 0),
      CONSTRAINT incentive_accounts_spent_non_negative CHECK (total_spent >= 0),
      CONSTRAINT incentive_accounts_balance_consistent CHECK (total_earned = balance + total_spent),
      CONSTRAINT incentive_accounts_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX incentive_accounts_user_key ON incentive_accounts (user_id);
    CREATE INDEX incentive_accounts_department_idx ON incentive_accounts (department_id);

    -- incentive_rewards：兑换商品（code 唯一；库存 stock 与已兑换 redeemed_count 均非负；下架 is_active=false）
    CREATE TABLE incentive_rewards (
      id              TEXT PRIMARY KEY,
      code            TEXT NOT NULL,
      name            TEXT NOT NULL,
      category        TEXT NOT NULL DEFAULT 'other',
      points_cost     INTEGER NOT NULL,
      stock           INTEGER NOT NULL DEFAULT 0,
      redeemed_count  INTEGER NOT NULL DEFAULT 0,
      description     TEXT NOT NULL DEFAULT '',
      is_active       BOOLEAN NOT NULL DEFAULT true,
      created_by      TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      updated_by      TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version         INTEGER NOT NULL DEFAULT 1,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT incentive_rewards_id_format CHECK (id ~ '^IRW-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT incentive_rewards_code_format CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$'),
      CONSTRAINT incentive_rewards_name_len CHECK (length(btrim(name)) BETWEEN 1 AND 100),
      CONSTRAINT incentive_rewards_category_valid CHECK (category IN ('daily', 'office', 'equipment', 'voucher', 'other')),
      CONSTRAINT incentive_rewards_points_cost_positive CHECK (points_cost > 0 AND points_cost <= 1000000),
      CONSTRAINT incentive_rewards_stock_non_negative CHECK (stock >= 0 AND stock <= 1000000),
      CONSTRAINT incentive_rewards_redeemed_non_negative CHECK (redeemed_count >= 0),
      CONSTRAINT incentive_rewards_desc_len CHECK (length(description) <= 1000),
      CONSTRAINT incentive_rewards_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX incentive_rewards_code_key ON incentive_rewards (code);
    CREATE INDEX incentive_rewards_active_idx ON incentive_rewards (is_active, category, points_cost, id);

    -- incentive_redemptions：积分兑换申请（提交时事务内扣积分+扣库存；pending_review → approved → issued → verified；
    -- pending_review 可 rejected/cancelled；approved 可 cancelled；驳回/取消事务内退回积分+库存）
    CREATE TABLE incentive_redemptions (
      id            TEXT PRIMARY KEY,
      reward_id     TEXT NOT NULL REFERENCES incentive_rewards (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      reward_name   TEXT NOT NULL,
      account_id    TEXT NOT NULL REFERENCES incentive_accounts (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      user_id       TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      department_id TEXT REFERENCES departments (id) ON DELETE SET NULL ON UPDATE CASCADE,
      points_cost   INTEGER NOT NULL,
      quantity      INTEGER NOT NULL DEFAULT 1,
      total_points  INTEGER NOT NULL,
      status        TEXT NOT NULL DEFAULT 'pending_review',
      remark        TEXT NOT NULL DEFAULT '',
      review_note   TEXT NOT NULL DEFAULT '',
      reviewed_by   TEXT REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      reviewed_at   TIMESTAMPTZ,
      issued_by     TEXT REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      issued_at     TIMESTAMPTZ,
      verified_by   TEXT REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      verified_at   TIMESTAMPTZ,
      cancelled_by  TEXT REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      cancelled_at  TIMESTAMPTZ,
      version       INTEGER NOT NULL DEFAULT 1,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT incentive_redemptions_id_format CHECK (id ~ '^IRD-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT incentive_redemptions_reward_name_len CHECK (length(btrim(reward_name)) BETWEEN 1 AND 100),
      CONSTRAINT incentive_redemptions_points_cost_positive CHECK (points_cost > 0),
      CONSTRAINT incentive_redemptions_quantity_valid CHECK (quantity BETWEEN 1 AND 10),
      CONSTRAINT incentive_redemptions_total_consistent CHECK (total_points = points_cost * quantity AND total_points > 0),
      CONSTRAINT incentive_redemptions_status_valid CHECK (status IN ('pending_review', 'approved', 'issued', 'verified', 'rejected', 'cancelled')),
      CONSTRAINT incentive_redemptions_remark_len CHECK (length(remark) <= 500),
      CONSTRAINT incentive_redemptions_review_note_len CHECK (length(review_note) <= 500),
      CONSTRAINT incentive_redemptions_review_consistent CHECK ((reviewed_by IS NULL) = (reviewed_at IS NULL)),
      CONSTRAINT incentive_redemptions_issue_consistent CHECK ((issued_by IS NULL) = (issued_at IS NULL)),
      CONSTRAINT incentive_redemptions_verify_consistent CHECK ((verified_by IS NULL) = (verified_at IS NULL)),
      CONSTRAINT incentive_redemptions_cancel_consistent CHECK ((cancelled_by IS NULL) = (cancelled_at IS NULL)),
      CONSTRAINT incentive_redemptions_version_positive CHECK (version > 0)
    );
    CREATE INDEX incentive_redemptions_user_idx ON incentive_redemptions (user_id, created_at DESC, id DESC);
    CREATE INDEX incentive_redemptions_status_idx ON incentive_redemptions (status, created_at DESC, id DESC);
    CREATE INDEX incentive_redemptions_reward_idx ON incentive_redemptions (reward_id);
    CREATE INDEX incentive_redemptions_department_idx ON incentive_redemptions (department_id);

    -- incentive_ledger：积分流水（只追加；earn 正分 / redeem 负分 / refund 正分 / adjust 可正可负；balance_after 为入账后余额）
    CREATE TABLE incentive_ledger (
      id             TEXT PRIMARY KEY,
      account_id     TEXT NOT NULL REFERENCES incentive_accounts (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      user_id        TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      department_id  TEXT REFERENCES departments (id) ON DELETE SET NULL ON UPDATE CASCADE,
      entry_type     TEXT NOT NULL,
      points         INTEGER NOT NULL,
      balance_after  INTEGER NOT NULL,
      source_type    TEXT NOT NULL DEFAULT 'manual',
      source_id      TEXT NOT NULL DEFAULT '',
      rule_id        TEXT REFERENCES incentive_point_rules (id) ON DELETE SET NULL ON UPDATE CASCADE,
      redemption_id  TEXT REFERENCES incentive_redemptions (id) ON DELETE SET NULL ON UPDATE CASCADE,
      operator_id    TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      occurred_on    DATE NOT NULL,
      note           TEXT NOT NULL DEFAULT '',
      version        INTEGER NOT NULL DEFAULT 1,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT incentive_ledger_id_format CHECK (id ~ '^ILD-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT incentive_ledger_entry_type_valid CHECK (entry_type IN ('earn', 'redeem', 'refund', 'adjust')),
      CONSTRAINT incentive_ledger_points_sign CHECK (
        (entry_type = 'earn' AND points > 0) OR (entry_type = 'redeem' AND points < 0) OR (entry_type = 'refund' AND points > 0) OR (entry_type = 'adjust' AND points <> 0)
      ),
      CONSTRAINT incentive_ledger_points_range CHECK (points BETWEEN -1000000 AND 1000000),
      CONSTRAINT incentive_ledger_balance_non_negative CHECK (balance_after >= 0),
      CONSTRAINT incentive_ledger_source_type_valid CHECK (source_type IN ('workorder', 'inspection', 'project', 'rule', 'redemption', 'manual')),
      CONSTRAINT incentive_ledger_note_len CHECK (length(note) <= 500),
      CONSTRAINT incentive_ledger_version_positive CHECK (version > 0)
    );
    -- 防重复发放：同一来源（source_id 非空）+ 同一流水类型只允许一条（如同一工单只能奖励一次；同一兑换单只能退回一次）
    CREATE UNIQUE INDEX incentive_ledger_source_key ON incentive_ledger (source_type, source_id, entry_type) WHERE source_id <> '';
    CREATE INDEX incentive_ledger_user_idx ON incentive_ledger (user_id, occurred_on DESC, id DESC);
    CREATE INDEX incentive_ledger_occurred_idx ON incentive_ledger (entry_type, occurred_on, user_id);
    CREATE INDEX incentive_ledger_department_idx ON incentive_ledger (department_id, occurred_on);
    CREATE INDEX incentive_ledger_rule_idx ON incentive_ledger (rule_id, user_id, occurred_on);
    CREATE INDEX incentive_ledger_redemption_idx ON incentive_ledger (redemption_id);

    -- ---- 种子：权限点 incentive:read/write/redeem/manage + 角色映射（ON CONFLICT DO NOTHING）----
    INSERT INTO permissions (key, module, description) VALUES
      ${permissionValues}
    ON CONFLICT (key) DO NOTHING;

    INSERT INTO role_permissions (role_code, permission_key) VALUES
      ${rolePermValues}
    ON CONFLICT (role_code, permission_key) DO NOTHING;

    INSERT INTO schema_versions (version, description) VALUES ('0015', 'S5 P1 repair-incentive tables: point rules/accounts/rewards/redemptions/ledger');
  `);
};

export const down = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  const keys = INCENTIVE_PERMISSION_KEYS.map((k) => sqlLiteral(k)).join(', ');
  pgm.sql(`
    DELETE FROM schema_versions WHERE version = '0015';
    DROP TABLE IF EXISTS incentive_ledger;
    DROP TABLE IF EXISTS incentive_redemptions;
    DROP TABLE IF EXISTS incentive_rewards;
    DROP TABLE IF EXISTS incentive_accounts;
    DROP TABLE IF EXISTS incentive_point_rules;
    DELETE FROM role_permissions WHERE permission_key IN (${keys});
    DELETE FROM permissions WHERE key IN (${keys});
  `);
};
