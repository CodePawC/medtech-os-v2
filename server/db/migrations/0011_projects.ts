/**
 * 数据库迁移：0011_projects
 * S5-b 项目管理（projects）：
 * - projects：项目台账（id PRJ-xxxx；编号唯一；类型/预算/负责人/状态/关联设备/关联审批单；is_key_project 重点项目标记；version 乐观锁）
 * - project_milestones：重点项目里程碑（MS-xxxx；project_id FK CASCADE；状态/进度 0..100/截止日期）
 * - project_weekly_reports：重点项目周报（WR-xxxx；project_id FK CASCADE；week_start 唯一；进度/风险级别/总结/问题/下周计划）
 * - tenders：招标项目（id TND-xxxx；编号唯一；关联项目 project_id FK SET NULL；方式/预算/公告日/截止日/开标日/状态/定标结果；version 乐观锁）
 * - tender_bidders：投标人登记（BD-xxxx；tender_id FK CASCADE；报价/联系人/投标状态/评分；同一招标同一投标人唯一）
 * 约束下沉 PG：PK、NOT NULL、CHECK、UNIQUE、FK；每表 created_at/updated_at TIMESTAMPTZ；无 JSONB/payload 列。
 * 种子：权限点 project:read / project:write / tender:read / tender:write 及角色映射（ON CONFLICT DO NOTHING）。
 */
import { PERMISSIONS, PERMISSION_CATALOG } from '../../shared/rbac.js';
import { seedRolePermissions } from '../seed-data.js';

const sqlLiteral = (v: string): string => `'${v.replace(/'/g, "''")}'`;

const PROJECT_PERMISSION_KEYS = [
  PERMISSIONS.PROJECT_READ,
  PERMISSIONS.PROJECT_WRITE,
  PERMISSIONS.TENDER_READ,
  PERMISSIONS.TENDER_WRITE,
] as const;

export const up = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  const newPermSet = new Set<string>(PROJECT_PERMISSION_KEYS);
  const permissionValues = PERMISSION_CATALOG.filter((p) => newPermSet.has(p.key))
    .map((p) => `(${sqlLiteral(p.key)}, ${sqlLiteral(p.module)}, ${sqlLiteral(p.description)})`)
    .join(',\n      ');
  const rolePermValues = seedRolePermissions()
    .filter((rp) => newPermSet.has(rp.permissionKey))
    .map((rp) => `(${sqlLiteral(rp.roleCode)}, ${sqlLiteral(rp.permissionKey)})`)
    .join(',\n      ');

  pgm.sql(`
    -- projects：项目台账（PRJ-xxxx；status planning/in_progress/paused/completed/cancelled；is_key_project 重点项目）
    CREATE TABLE projects (
      id              TEXT PRIMARY KEY,
      code            TEXT NOT NULL,
      name            TEXT NOT NULL,
      project_type    TEXT NOT NULL DEFAULT 'equipment',
      budget          NUMERIC(14, 2) NOT NULL DEFAULT 0,
      manager_name    TEXT NOT NULL DEFAULT '',
      department      TEXT NOT NULL DEFAULT '',
      status          TEXT NOT NULL DEFAULT 'planning',
      is_key_project  BOOLEAN NOT NULL DEFAULT false,
      equipment_id    TEXT REFERENCES equipment (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      approval_id     TEXT,
      start_date      DATE,
      end_date        DATE,
      description     TEXT NOT NULL DEFAULT '',
      created_by      TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version         INTEGER NOT NULL DEFAULT 1,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT projects_id_format CHECK (id ~ '^PRJ-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT projects_code_format CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9_-]{1,31}$'),
      CONSTRAINT projects_name_len CHECK (length(btrim(name)) BETWEEN 1 AND 200),
      CONSTRAINT projects_project_type_valid CHECK (project_type IN ('equipment', 'informatization', 'infrastructure', 'research', 'other')),
      CONSTRAINT projects_budget_non_negative CHECK (budget >= 0),
      CONSTRAINT projects_status_valid CHECK (status IN ('planning', 'in_progress', 'paused', 'completed', 'cancelled')),
      CONSTRAINT projects_approval_id_format CHECK (approval_id IS NULL OR approval_id ~ '^APR-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT projects_date_order CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date),
      CONSTRAINT projects_manager_len CHECK (length(manager_name) <= 100 AND length(department) <= 100),
      CONSTRAINT projects_description_len CHECK (length(description) <= 2000),
      CONSTRAINT projects_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX projects_code_key ON projects (code);
    CREATE INDEX projects_status_idx ON projects (status, updated_at DESC, id DESC);
    CREATE INDEX projects_key_idx ON projects (is_key_project, updated_at DESC, id DESC);
    CREATE INDEX projects_equipment_idx ON projects (equipment_id);
    CREATE INDEX projects_created_by_idx ON projects (created_by);

    -- project_milestones：重点项目里程碑（MS-xxxx；project_id FK CASCADE；status pending/in_progress/done/blocked）
    CREATE TABLE project_milestones (
      id            TEXT PRIMARY KEY,
      project_id    TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE ON UPDATE CASCADE,
      title         TEXT NOT NULL,
      due_date      DATE,
      status        TEXT NOT NULL DEFAULT 'pending',
      progress      INTEGER NOT NULL DEFAULT 0,
      note          TEXT NOT NULL DEFAULT '',
      version       INTEGER NOT NULL DEFAULT 1,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT project_milestones_id_format CHECK (id ~ '^MS-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT project_milestones_title_len CHECK (length(btrim(title)) BETWEEN 1 AND 200),
      CONSTRAINT project_milestones_status_valid CHECK (status IN ('pending', 'in_progress', 'done', 'blocked')),
      CONSTRAINT project_milestones_progress_range CHECK (progress BETWEEN 0 AND 100),
      CONSTRAINT project_milestones_note_len CHECK (length(note) <= 1000),
      CONSTRAINT project_milestones_version_positive CHECK (version > 0)
    );
    CREATE INDEX project_milestones_project_idx ON project_milestones (project_id, due_date NULLS LAST, id);

    -- project_weekly_reports：重点项目周报（WR-xxxx；同一项目同一周唯一；risk_level low/medium/high）
    CREATE TABLE project_weekly_reports (
      id            TEXT PRIMARY KEY,
      project_id    TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE ON UPDATE CASCADE,
      week_start    DATE NOT NULL,
      progress      INTEGER NOT NULL,
      risk_level    TEXT NOT NULL DEFAULT 'low',
      summary       TEXT NOT NULL,
      issues        TEXT NOT NULL DEFAULT '',
      next_plan     TEXT NOT NULL DEFAULT '',
      reported_by   TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version       INTEGER NOT NULL DEFAULT 1,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT project_weekly_reports_id_format CHECK (id ~ '^WR-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT project_weekly_reports_progress_range CHECK (progress BETWEEN 0 AND 100),
      CONSTRAINT project_weekly_reports_risk_valid CHECK (risk_level IN ('low', 'medium', 'high')),
      CONSTRAINT project_weekly_reports_summary_len CHECK (length(btrim(summary)) BETWEEN 1 AND 2000),
      CONSTRAINT project_weekly_reports_issues_len CHECK (length(issues) <= 2000 AND length(next_plan) <= 2000),
      CONSTRAINT project_weekly_reports_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX project_weekly_reports_project_week_key ON project_weekly_reports (project_id, week_start);
    CREATE INDEX project_weekly_reports_project_idx ON project_weekly_reports (project_id, week_start DESC, id DESC);
    CREATE INDEX project_weekly_reports_reporter_idx ON project_weekly_reports (reported_by);

    -- tenders：招标项目（TND-xxxx；关联项目可空；status planned/announced/opening/evaluating/awarded/failed/cancelled）
    CREATE TABLE tenders (
      id                  TEXT PRIMARY KEY,
      code                TEXT NOT NULL,
      title               TEXT NOT NULL,
      project_id          TEXT REFERENCES projects (id) ON DELETE SET NULL ON UPDATE CASCADE,
      method              TEXT NOT NULL DEFAULT 'open',
      budget              NUMERIC(14, 2) NOT NULL DEFAULT 0,
      announcement_date   DATE,
      bid_deadline        DATE,
      bid_opening_date    DATE,
      status              TEXT NOT NULL DEFAULT 'planned',
      award_winner_name   TEXT NOT NULL DEFAULT '',
      award_amount        NUMERIC(14, 2),
      award_date          DATE,
      result_note         TEXT NOT NULL DEFAULT '',
      description         TEXT NOT NULL DEFAULT '',
      created_by          TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version             INTEGER NOT NULL DEFAULT 1,
      created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT tenders_id_format CHECK (id ~ '^TND-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT tenders_code_format CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9_-]{1,31}$'),
      CONSTRAINT tenders_title_len CHECK (length(btrim(title)) BETWEEN 1 AND 200),
      CONSTRAINT tenders_method_valid CHECK (method IN ('open', 'invited', 'competitive_negotiation', 'single_source')),
      CONSTRAINT tenders_budget_non_negative CHECK (budget >= 0),
      CONSTRAINT tenders_status_valid CHECK (status IN ('planned', 'announced', 'opening', 'evaluating', 'awarded', 'failed', 'cancelled')),
      CONSTRAINT tenders_deadline_after_announcement CHECK (bid_deadline IS NULL OR announcement_date IS NULL OR bid_deadline >= announcement_date),
      CONSTRAINT tenders_opening_after_deadline CHECK (bid_opening_date IS NULL OR bid_deadline IS NULL OR bid_opening_date >= bid_deadline),
      CONSTRAINT tenders_award_amount_non_negative CHECK (award_amount IS NULL OR award_amount >= 0),
      CONSTRAINT tenders_award_consistent CHECK (status <> 'awarded' OR (length(btrim(award_winner_name)) > 0 AND award_amount IS NOT NULL)),
      CONSTRAINT tenders_result_note_len CHECK (length(result_note) <= 2000 AND length(award_winner_name) <= 200),
      CONSTRAINT tenders_description_len CHECK (length(description) <= 2000),
      CONSTRAINT tenders_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX tenders_code_key ON tenders (code);
    CREATE INDEX tenders_status_idx ON tenders (status, updated_at DESC, id DESC);
    CREATE INDEX tenders_project_idx ON tenders (project_id);
    CREATE INDEX tenders_created_by_idx ON tenders (created_by);

    -- tender_bidders：投标人登记（BD-xxxx；tender_id FK CASCADE；bid_status invited/submitted/disqualified/shortlisted/won/lost）
    CREATE TABLE tender_bidders (
      id            TEXT PRIMARY KEY,
      tender_id     TEXT NOT NULL REFERENCES tenders (id) ON DELETE CASCADE ON UPDATE CASCADE,
      supplier_name TEXT NOT NULL,
      quote_amount  NUMERIC(14, 2) NOT NULL,
      contact_name  TEXT NOT NULL DEFAULT '',
      contact_phone TEXT NOT NULL DEFAULT '',
      bid_status    TEXT NOT NULL DEFAULT 'submitted',
      score         NUMERIC(5, 2),
      remark        TEXT NOT NULL DEFAULT '',
      version       INTEGER NOT NULL DEFAULT 1,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT tender_bidders_id_format CHECK (id ~ '^BD-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT tender_bidders_supplier_len CHECK (length(btrim(supplier_name)) BETWEEN 1 AND 200),
      CONSTRAINT tender_bidders_quote_non_negative CHECK (quote_amount >= 0),
      CONSTRAINT tender_bidders_contact_len CHECK (length(contact_name) <= 100 AND length(contact_phone) <= 40),
      CONSTRAINT tender_bidders_status_valid CHECK (bid_status IN ('invited', 'submitted', 'disqualified', 'shortlisted', 'won', 'lost')),
      CONSTRAINT tender_bidders_score_range CHECK (score IS NULL OR (score >= 0 AND score <= 100)),
      CONSTRAINT tender_bidders_remark_len CHECK (length(remark) <= 1000),
      CONSTRAINT tender_bidders_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX tender_bidders_tender_supplier_key ON tender_bidders (tender_id, supplier_name);
    CREATE INDEX tender_bidders_tender_idx ON tender_bidders (tender_id, id);

    -- ---- 种子：权限点 project:read/project:write/tender:read/tender:write + 角色映射（ON CONFLICT DO NOTHING）----
    INSERT INTO permissions (key, module, description) VALUES
      ${permissionValues}
    ON CONFLICT (key) DO NOTHING;

    INSERT INTO role_permissions (role_code, permission_key) VALUES
      ${rolePermValues}
    ON CONFLICT (role_code, permission_key) DO NOTHING;

    INSERT INTO schema_versions (version, description) VALUES ('0011', 'S5-b projects tables: projects, project_milestones, project_weekly_reports, tenders, tender_bidders');
  `);
};

export const down = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  const keys = PROJECT_PERMISSION_KEYS.map((k) => sqlLiteral(k)).join(', ');
  pgm.sql(`
    DELETE FROM schema_versions WHERE version = '0011';
    DROP TABLE IF EXISTS tender_bidders;
    DROP TABLE IF EXISTS tenders;
    DROP TABLE IF EXISTS project_weekly_reports;
    DROP TABLE IF EXISTS project_milestones;
    DROP TABLE IF EXISTS projects;
    DELETE FROM role_permissions WHERE permission_key IN (${keys});
    DELETE FROM permissions WHERE key IN (${keys});
  `);
};
