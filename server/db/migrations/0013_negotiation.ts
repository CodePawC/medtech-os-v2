/**
 * 数据库迁移：0013_negotiation
 * S5-c 阳光议价（negotiation）：
 * - negotiations：议价会话主体（id NEG-xxxx；title/description；status draft/open/paused/signoff/archived；
 *   host_id/host_name；round_open + current_round_no；paused_at/ended_at/archived_at；version 乐观锁）
 * - negotiation_rounds：轮次（negotiation_id FK CASCADE；round_no UNIQUE(negotiation_id, round_no)；open/closed）
 * - negotiation_quotes：供应商正式报价（id NQ-xxxx；金额 NUMERIC(14,2) 且 CHECK > 0；supplier_id FK suppliers RESTRICT；
 *   round_id FK；status submitted/returned；同一轮同一供应商仅一条 submitted（部分唯一索引））
 * - negotiation_logs：议价日志（只追加；visibility public/internal；供应商仅见 public）
 * - negotiation_signoffs：会签（UNIQUE(negotiation_id, signer_id)；decision agree/reject/abstain）
 * - negotiation_participants：报名签到/准入/静音（UNIQUE(negotiation_id, user_id)；supplier 绑定 supplier_id）
 * - negotiation_recordings：服务端 Egress 录制元数据（id NRC-xxxx；status pending/active/stopped/failed；不含媒体本体）
 * 约束下沉 PG：PK、NOT NULL、CHECK、UNIQUE、FK；每表 created_at/updated_at TIMESTAMPTZ；无 JSONB/payload 列。
 * 种子：权限点 negotiation:read/create/quote/host/signoff/archive 及角色映射（ON CONFLICT DO NOTHING）。
 */
import { PERMISSIONS, PERMISSION_CATALOG } from '../../shared/rbac.js';
import { seedRolePermissions } from '../seed-data.js';

const sqlLiteral = (v: string): string => `'${v.replace(/'/g, "''")}'`;

const NEGOTIATION_PERMISSION_KEYS = [
  PERMISSIONS.NEGOTIATION_READ,
  PERMISSIONS.NEGOTIATION_CREATE,
  PERMISSIONS.NEGOTIATION_QUOTE,
  PERMISSIONS.NEGOTIATION_HOST,
  PERMISSIONS.NEGOTIATION_SIGNOFF,
  PERMISSIONS.NEGOTIATION_ARCHIVE,
] as const;

export const up = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  const newPermSet = new Set<string>(NEGOTIATION_PERMISSION_KEYS);
  const permissionValues = PERMISSION_CATALOG.filter((p) => newPermSet.has(p.key))
    .map((p) => `(${sqlLiteral(p.key)}, ${sqlLiteral(p.module)}, ${sqlLiteral(p.description)})`)
    .join(',\n      ');
  const rolePermValues = seedRolePermissions()
    .filter((rp) => newPermSet.has(rp.permissionKey))
    .map((rp) => `(${sqlLiteral(rp.roleCode)}, ${sqlLiteral(rp.permissionKey)})`)
    .join(',\n      ');

  pgm.sql(`
    -- negotiations：阳光议价会话主体（status draft/open/paused/signoff/archived；round_open 标记当前是否有开放轮次；version 乐观锁）
    CREATE TABLE negotiations (
      id                TEXT PRIMARY KEY,
      title             TEXT NOT NULL,
      description       TEXT NOT NULL DEFAULT '',
      status            TEXT NOT NULL DEFAULT 'draft',
      host_id           TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      host_name         TEXT NOT NULL,
      round_open        BOOLEAN NOT NULL DEFAULT false,
      current_round_no  INTEGER NOT NULL DEFAULT 0,
      paused_at         TIMESTAMPTZ,
      ended_at          TIMESTAMPTZ,
      archived_at       TIMESTAMPTZ,
      version           INTEGER NOT NULL DEFAULT 1,
      created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT negotiations_id_format CHECK (id ~ '^NEG-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT negotiations_title_len CHECK (length(btrim(title)) BETWEEN 1 AND 200),
      CONSTRAINT negotiations_description_len CHECK (length(description) <= 5000),
      CONSTRAINT negotiations_status_valid CHECK (status IN ('draft', 'open', 'paused', 'signoff', 'archived')),
      CONSTRAINT negotiations_host_name_len CHECK (length(btrim(host_name)) BETWEEN 1 AND 100),
      CONSTRAINT negotiations_round_no_nonneg CHECK (current_round_no >= 0),
      CONSTRAINT negotiations_round_open_flag CHECK (NOT round_open OR current_round_no > 0),
      CONSTRAINT negotiations_version_positive CHECK (version > 0)
    );
    CREATE INDEX negotiations_status_idx ON negotiations (status, updated_at DESC, id DESC);
    CREATE INDEX negotiations_host_idx ON negotiations (host_id);

    -- negotiation_rounds：议价轮次（round_no 在会话内唯一；open/closed；closed 必须有 closed_at）
    CREATE TABLE negotiation_rounds (
      id              BIGSERIAL PRIMARY KEY,
      negotiation_id  TEXT NOT NULL REFERENCES negotiations (id) ON DELETE CASCADE ON UPDATE CASCADE,
      round_no        INTEGER NOT NULL,
      status          TEXT NOT NULL DEFAULT 'open',
      opened_by       TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      closed_by       TEXT REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      opened_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      closed_at       TIMESTAMPTZ,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT negotiation_rounds_round_no_positive CHECK (round_no > 0),
      CONSTRAINT negotiation_rounds_status_valid CHECK (status IN ('open', 'closed')),
      CONSTRAINT negotiation_rounds_closed_consistency CHECK (
        (status = 'open' AND closed_at IS NULL) OR (status = 'closed' AND closed_at IS NOT NULL)
      )
    );
    CREATE UNIQUE INDEX negotiation_rounds_no_key ON negotiation_rounds (negotiation_id, round_no);
    CREATE INDEX negotiation_rounds_neg_idx ON negotiation_rounds (negotiation_id, round_no DESC);

    -- negotiation_quotes：供应商正式报价（金额 NUMERIC(14,2) > 0；同一轮同一供应商仅一条 submitted）
    CREATE TABLE negotiation_quotes (
      id               TEXT PRIMARY KEY,
      negotiation_id   TEXT NOT NULL REFERENCES negotiations (id) ON DELETE CASCADE ON UPDATE CASCADE,
      round_id         BIGINT NOT NULL REFERENCES negotiation_rounds (id) ON DELETE CASCADE ON UPDATE CASCADE,
      supplier_id      TEXT NOT NULL REFERENCES suppliers (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      amount           NUMERIC(14,2) NOT NULL,
      note             TEXT NOT NULL DEFAULT '',
      status           TEXT NOT NULL DEFAULT 'submitted',
      submitted_by     TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      returned_by      TEXT REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      returned_reason  TEXT NOT NULL DEFAULT '',
      returned_at      TIMESTAMPTZ,
      version          INTEGER NOT NULL DEFAULT 1,
      created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT negotiation_quotes_id_format CHECK (id ~ '^NQ-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT negotiation_quotes_amount_range CHECK (amount > 0 AND amount <= 999999999999.99),
      CONSTRAINT negotiation_quotes_note_len CHECK (length(note) <= 500),
      CONSTRAINT negotiation_quotes_status_valid CHECK (status IN ('submitted', 'returned')),
      CONSTRAINT negotiation_quotes_returned_consistency CHECK (
        (status = 'submitted' AND returned_at IS NULL) OR (status = 'returned' AND returned_at IS NOT NULL)
      ),
      CONSTRAINT negotiation_quotes_returned_reason_len CHECK (length(returned_reason) <= 500),
      CONSTRAINT negotiation_quotes_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX negotiation_quotes_active_key ON negotiation_quotes (negotiation_id, round_id, supplier_id) WHERE status = 'submitted';
    CREATE INDEX negotiation_quotes_neg_idx ON negotiation_quotes (negotiation_id, created_at DESC, id DESC);
    CREATE INDEX negotiation_quotes_supplier_idx ON negotiation_quotes (supplier_id);
    CREATE INDEX negotiation_quotes_round_idx ON negotiation_quotes (round_id);

    -- negotiation_logs：议价日志（只追加；public 对参与者可见，internal 仅院内主持/会签人员可见）
    CREATE TABLE negotiation_logs (
      id              BIGSERIAL PRIMARY KEY,
      negotiation_id  TEXT NOT NULL REFERENCES negotiations (id) ON DELETE CASCADE ON UPDATE CASCADE,
      visibility      TEXT NOT NULL DEFAULT 'public',
      action          TEXT NOT NULL,
      actor_id        TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      actor_name      TEXT NOT NULL,
      message         TEXT NOT NULL DEFAULT '',
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT negotiation_logs_visibility_valid CHECK (visibility IN ('public', 'internal')),
      CONSTRAINT negotiation_logs_action_valid CHECK (action IN (
        'create', 'round_open', 'round_close', 'pause', 'resume', 'end', 'archive',
        'register', 'admit', 'mute', 'quote_submit', 'quote_return', 'signoff', 'recording_start', 'recording_stop'
      )),
      CONSTRAINT negotiation_logs_actor_name_len CHECK (length(btrim(actor_name)) BETWEEN 1 AND 100),
      CONSTRAINT negotiation_logs_message_len CHECK (length(message) <= 1000)
    );
    CREATE INDEX negotiation_logs_neg_idx ON negotiation_logs (negotiation_id, created_at ASC, id ASC);

    -- negotiation_signoffs：会签（每会话每人一条；decision agree/reject/abstain）
    CREATE TABLE negotiation_signoffs (
      id              BIGSERIAL PRIMARY KEY,
      negotiation_id  TEXT NOT NULL REFERENCES negotiations (id) ON DELETE CASCADE ON UPDATE CASCADE,
      signer_id       TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      signer_name     TEXT NOT NULL,
      decision        TEXT NOT NULL,
      comment         TEXT NOT NULL DEFAULT '',
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT negotiation_signoffs_decision_valid CHECK (decision IN ('agree', 'reject', 'abstain')),
      CONSTRAINT negotiation_signoffs_signer_name_len CHECK (length(btrim(signer_name)) BETWEEN 1 AND 100),
      CONSTRAINT negotiation_signoffs_comment_len CHECK (length(comment) <= 1000)
    );
    CREATE UNIQUE INDEX negotiation_signoffs_neg_signer_key ON negotiation_signoffs (negotiation_id, signer_id);
    CREATE INDEX negotiation_signoffs_neg_idx ON negotiation_signoffs (negotiation_id, created_at ASC, id ASC);

    -- negotiation_participants：报名签到/准入/静音（supplier 角色必须绑定 supplier_id）
    CREATE TABLE negotiation_participants (
      id              BIGSERIAL PRIMARY KEY,
      negotiation_id  TEXT NOT NULL REFERENCES negotiations (id) ON DELETE CASCADE ON UPDATE CASCADE,
      user_id         TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      display_name    TEXT NOT NULL,
      role            TEXT NOT NULL DEFAULT 'member',
      supplier_id     TEXT REFERENCES suppliers (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      status          TEXT NOT NULL DEFAULT 'checked_in',
      mic_muted       BOOLEAN NOT NULL DEFAULT false,
      camera_enabled  BOOLEAN NOT NULL DEFAULT false,
      admitted_by     TEXT REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      checked_in_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
      admitted_at     TIMESTAMPTZ,
      version         INTEGER NOT NULL DEFAULT 1,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT negotiation_participants_role_valid CHECK (role IN ('host', 'member', 'supplier')),
      CONSTRAINT negotiation_participants_status_valid CHECK (status IN ('checked_in', 'waiting', 'admitted', 'removed', 'left')),
      CONSTRAINT negotiation_participants_supplier_binding CHECK (
        (role = 'supplier' AND supplier_id IS NOT NULL) OR (role <> 'supplier' AND supplier_id IS NULL)
      ),
      CONSTRAINT negotiation_participants_display_name_len CHECK (length(btrim(display_name)) BETWEEN 1 AND 100),
      CONSTRAINT negotiation_participants_admitted_consistency CHECK (status <> 'admitted' OR admitted_at IS NOT NULL),
      CONSTRAINT negotiation_participants_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX negotiation_participants_neg_user_key ON negotiation_participants (negotiation_id, user_id);
    CREATE INDEX negotiation_participants_neg_idx ON negotiation_participants (negotiation_id, id ASC);
    CREATE INDEX negotiation_participants_supplier_idx ON negotiation_participants (supplier_id);

    -- negotiation_recordings：服务端 Egress 录制元数据（不含媒体本体；egress_id 用于 Webhook 回写状态）
    CREATE TABLE negotiation_recordings (
      id              TEXT PRIMARY KEY,
      negotiation_id  TEXT NOT NULL REFERENCES negotiations (id) ON DELETE CASCADE ON UPDATE CASCADE,
      egress_id       TEXT NOT NULL DEFAULT '',
      status          TEXT NOT NULL DEFAULT 'pending',
      started_by      TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      ended_at        TIMESTAMPTZ,
      error_message   TEXT NOT NULL DEFAULT '',
      version         INTEGER NOT NULL DEFAULT 1,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT negotiation_recordings_id_format CHECK (id ~ '^NRC-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT negotiation_recordings_status_valid CHECK (status IN ('pending', 'active', 'stopped', 'failed')),
      CONSTRAINT negotiation_recordings_egress_len CHECK (length(egress_id) <= 200),
      CONSTRAINT negotiation_recordings_error_len CHECK (length(error_message) <= 500),
      CONSTRAINT negotiation_recordings_version_positive CHECK (version > 0)
    );
    CREATE INDEX negotiation_recordings_neg_idx ON negotiation_recordings (negotiation_id, started_at DESC, id DESC);
    CREATE INDEX negotiation_recordings_egress_idx ON negotiation_recordings (egress_id);

    -- ---- 种子：权限点 negotiation:* + 角色映射（ON CONFLICT DO NOTHING）----
    INSERT INTO permissions (key, module, description) VALUES
      ${permissionValues}
    ON CONFLICT (key) DO NOTHING;

    INSERT INTO role_permissions (role_code, permission_key) VALUES
      ${rolePermValues}
    ON CONFLICT (role_code, permission_key) DO NOTHING;

    INSERT INTO schema_versions (version, description) VALUES ('0013', 'S5-c negotiation tables: negotiations, negotiation_rounds, negotiation_quotes, negotiation_logs, negotiation_signoffs, negotiation_participants, negotiation_recordings');
  `);
};

export const down = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  const keys = NEGOTIATION_PERMISSION_KEYS.map((k) => sqlLiteral(k)).join(', ');
  pgm.sql(`
    DELETE FROM schema_versions WHERE version = '0013';
    DROP TABLE IF EXISTS negotiation_recordings;
    DROP TABLE IF EXISTS negotiation_signoffs;
    DROP TABLE IF EXISTS negotiation_participants;
    DROP TABLE IF EXISTS negotiation_quotes;
    DROP TABLE IF EXISTS negotiation_logs;
    DROP TABLE IF EXISTS negotiation_rounds;
    DROP TABLE IF EXISTS negotiations;
    DELETE FROM role_permissions WHERE permission_key IN (${keys});
    DELETE FROM permissions WHERE key IN (${keys});
  `);
};
