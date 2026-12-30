/**
 * 数据库迁移：0009_inspections
 * S5-a 移动巡检 + 风险待办（inspections）：
 * - inspection_plans：巡检计划（id IP-xxxx；equipment_id/department_id FK RESTRICT；frequency daily/weekly/monthly/quarterly；
 *   checklist_items 为关系型子表 inspection_plan_items，不存 JSONB/payload；status active/inactive；version 乐观锁）
 * - inspection_plan_items：计划巡检项（BIGSERIAL PK；plan_id FK CASCADE；seq 唯一；label/required_item；只随计划维护）
 * - inspection_tasks：巡检任务（id IT-xxxx；plan_id/equipment_id/assignee_id FK；due_at；status pending/in_progress/completed/cancelled；
 *   started_at/completed_at/cancelled_at；version 乐观锁）
 * - inspection_task_items：任务巡检项结果（BIGSERIAL PK；task_id FK CASCADE；seq；result ok/abnormal/na；UNIQUE(task_id, seq)）
 * - inspection_risks：风险待办/隐患整改（id IR-xxxx；task_id 可空 FK SET NULL；equipment_id FK RESTRICT；
 *   severity low/medium/high/critical；status open/processing/rectified/verified/closed；due_at 超期预警；
 *   assignee_id/rectified_by/verified_by FK users RESTRICT；version 乐观锁）
 * - inspection_risk_logs：风险待办流转日志（BIGSERIAL PK；risk_id FK CASCADE；risk_version；action；operator_id FK RESTRICT；只追加）
 * 状态机：任务 pending → in_progress → completed（或 pending/in_progress → cancelled）；
 *   风险 open → processing → rectified → verified → closed（open/processing 可直接 rectified 登记整改，verified 后可 closed）。
 * 约束下沉 PG：PK、NOT NULL、CHECK、UNIQUE、FK；每表 created_at/updated_at TIMESTAMPTZ；无 JSONB/payload 列。
 * 种子：仅 inspection:read / inspection:write / inspection:verify 及角色映射（ON CONFLICT DO NOTHING）；lifecycle 权限由 0010 种子。
 */
import { PERMISSIONS, PERMISSION_CATALOG } from '../../shared/rbac.js';
import { seedRolePermissions } from '../seed-data.js';

const sqlLiteral = (v: string): string => `'${v.replace(/'/g, "''")}'`;

const INSPECTION_PERMISSION_KEYS = [PERMISSIONS.INSPECTION_READ, PERMISSIONS.INSPECTION_WRITE, PERMISSIONS.INSPECTION_VERIFY] as const;

export const up = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  const newPermSet = new Set<string>(INSPECTION_PERMISSION_KEYS);
  const permissionValues = PERMISSION_CATALOG.filter((p) => newPermSet.has(p.key))
    .map((p) => `(${sqlLiteral(p.key)}, ${sqlLiteral(p.module)}, ${sqlLiteral(p.description)})`)
    .join(',\n      ');
  const rolePermValues = seedRolePermissions()
    .filter((rp) => newPermSet.has(rp.permissionKey))
    .map((rp) => `(${sqlLiteral(rp.roleCode)}, ${sqlLiteral(rp.permissionKey)})`)
    .join(',\n      ');

  pgm.sql(`
    -- inspection_plans：巡检计划（frequency 周期；equipment/department FK RESTRICT；version 乐观锁）
    CREATE TABLE inspection_plans (
      id              TEXT PRIMARY KEY,
      name            TEXT NOT NULL,
      equipment_id    TEXT NOT NULL REFERENCES equipment (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      department_id   TEXT REFERENCES departments (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      frequency       TEXT NOT NULL DEFAULT 'monthly',
      description     TEXT NOT NULL DEFAULT '',
      status          TEXT NOT NULL DEFAULT 'active',
      created_by      TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version         INTEGER NOT NULL DEFAULT 1,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT inspection_plans_id_format CHECK (id ~ '^IP-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT inspection_plans_name_len CHECK (length(btrim(name)) BETWEEN 1 AND 120),
      CONSTRAINT inspection_plans_frequency_valid CHECK (frequency IN ('daily', 'weekly', 'monthly', 'quarterly')),
      CONSTRAINT inspection_plans_description_len CHECK (length(description) <= 2000),
      CONSTRAINT inspection_plans_status_valid CHECK (status IN ('active', 'inactive')),
      CONSTRAINT inspection_plans_version_positive CHECK (version > 0)
    );
    CREATE INDEX inspection_plans_equipment_idx ON inspection_plans (equipment_id);
    CREATE INDEX inspection_plans_department_idx ON inspection_plans (department_id);
    CREATE INDEX inspection_plans_created_by_idx ON inspection_plans (created_by);
    CREATE INDEX inspection_plans_status_idx ON inspection_plans (status, updated_at DESC, id DESC);

    -- inspection_plan_items：计划巡检项（关系型子表；seq 计划内唯一）
    CREATE TABLE inspection_plan_items (
      id              BIGSERIAL PRIMARY KEY,
      plan_id         TEXT NOT NULL REFERENCES inspection_plans (id) ON DELETE CASCADE ON UPDATE CASCADE,
      seq             INTEGER NOT NULL,
      label           TEXT NOT NULL,
      required_item   BOOLEAN NOT NULL DEFAULT true,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT inspection_plan_items_seq_positive CHECK (seq > 0 AND seq <= 100),
      CONSTRAINT inspection_plan_items_label_len CHECK (length(btrim(label)) BETWEEN 1 AND 200)
    );
    CREATE UNIQUE INDEX inspection_plan_items_plan_seq_key ON inspection_plan_items (plan_id, seq);

    -- inspection_tasks：巡检任务（status pending/in_progress/completed/cancelled；version 乐观锁）
    CREATE TABLE inspection_tasks (
      id              TEXT PRIMARY KEY,
      plan_id         TEXT REFERENCES inspection_plans (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      equipment_id    TEXT NOT NULL REFERENCES equipment (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      department_id   TEXT REFERENCES departments (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      assignee_id     TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      assignee_name   TEXT NOT NULL,
      title           TEXT NOT NULL,
      due_at          TIMESTAMPTZ NOT NULL,
      status          TEXT NOT NULL DEFAULT 'pending',
      started_at      TIMESTAMPTZ,
      completed_at    TIMESTAMPTZ,
      cancelled_at    TIMESTAMPTZ,
      cancel_reason   TEXT NOT NULL DEFAULT '',
      summary         TEXT NOT NULL DEFAULT '',
      created_by      TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version         INTEGER NOT NULL DEFAULT 1,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT inspection_tasks_id_format CHECK (id ~ '^IT-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT inspection_tasks_title_len CHECK (length(btrim(title)) BETWEEN 1 AND 200),
      CONSTRAINT inspection_tasks_assignee_name_len CHECK (length(btrim(assignee_name)) BETWEEN 1 AND 100),
      CONSTRAINT inspection_tasks_status_valid CHECK (status IN ('pending', 'in_progress', 'completed', 'cancelled')),
      CONSTRAINT inspection_tasks_cancel_len CHECK (length(cancel_reason) <= 500),
      CONSTRAINT inspection_tasks_summary_len CHECK (length(summary) <= 2000),
      CONSTRAINT inspection_tasks_version_positive CHECK (version > 0)
    );
    CREATE INDEX inspection_tasks_plan_idx ON inspection_tasks (plan_id);
    CREATE INDEX inspection_tasks_equipment_idx ON inspection_tasks (equipment_id);
    CREATE INDEX inspection_tasks_department_idx ON inspection_tasks (department_id);
    CREATE INDEX inspection_tasks_assignee_idx ON inspection_tasks (assignee_id);
    CREATE INDEX inspection_tasks_created_by_idx ON inspection_tasks (created_by);
    CREATE INDEX inspection_tasks_status_idx ON inspection_tasks (status, due_at ASC, id DESC);
    CREATE INDEX inspection_tasks_due_idx ON inspection_tasks (due_at ASC, id ASC);

    -- inspection_task_items：任务巡检项结果（UNIQUE(task_id, seq)；result ok/abnormal/na）
    CREATE TABLE inspection_task_items (
      id              BIGSERIAL PRIMARY KEY,
      task_id         TEXT NOT NULL REFERENCES inspection_tasks (id) ON DELETE CASCADE ON UPDATE CASCADE,
      seq             INTEGER NOT NULL,
      label           TEXT NOT NULL,
      required_item   BOOLEAN NOT NULL DEFAULT true,
      result          TEXT,
      note            TEXT NOT NULL DEFAULT '',
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT inspection_task_items_seq_positive CHECK (seq > 0 AND seq <= 100),
      CONSTRAINT inspection_task_items_label_len CHECK (length(btrim(label)) BETWEEN 1 AND 200),
      CONSTRAINT inspection_task_items_result_valid CHECK (result IS NULL OR result IN ('ok', 'abnormal', 'na')),
      CONSTRAINT inspection_task_items_note_len CHECK (length(note) <= 1000)
    );
    CREATE UNIQUE INDEX inspection_task_items_task_seq_key ON inspection_task_items (task_id, seq);

    -- inspection_risks：风险待办/隐患整改（open → processing → rectified → verified → closed；超期预警看 due_at）
    CREATE TABLE inspection_risks (
      id              TEXT PRIMARY KEY,
      task_id         TEXT REFERENCES inspection_tasks (id) ON DELETE SET NULL ON UPDATE CASCADE,
      equipment_id    TEXT NOT NULL REFERENCES equipment (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      department_id   TEXT REFERENCES departments (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      title           TEXT NOT NULL,
      description     TEXT NOT NULL DEFAULT '',
      severity        TEXT NOT NULL DEFAULT 'medium',
      status          TEXT NOT NULL DEFAULT 'open',
      assignee_id     TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      assignee_name   TEXT NOT NULL,
      due_at          TIMESTAMPTZ,
      processing_at   TIMESTAMPTZ,
      processing_note TEXT NOT NULL DEFAULT '',
      rectified_at    TIMESTAMPTZ,
      rectification_note TEXT NOT NULL DEFAULT '',
      rectified_by    TEXT REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      rectified_by_name TEXT NOT NULL DEFAULT '',
      verified_at     TIMESTAMPTZ,
      verified_by     TEXT REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      verified_by_name TEXT NOT NULL DEFAULT '',
      verify_note     TEXT NOT NULL DEFAULT '',
      closed_at       TIMESTAMPTZ,
      created_by      TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version         INTEGER NOT NULL DEFAULT 1,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT inspection_risks_id_format CHECK (id ~ '^IR-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT inspection_risks_title_len CHECK (length(btrim(title)) BETWEEN 1 AND 200),
      CONSTRAINT inspection_risks_description_len CHECK (length(description) <= 5000),
      CONSTRAINT inspection_risks_severity_valid CHECK (severity IN ('low', 'medium', 'high', 'critical')),
      CONSTRAINT inspection_risks_status_valid CHECK (status IN ('open', 'processing', 'rectified', 'verified', 'closed')),
      CONSTRAINT inspection_risks_assignee_name_len CHECK (length(btrim(assignee_name)) BETWEEN 1 AND 100),
      CONSTRAINT inspection_risks_note_len CHECK (length(processing_note) <= 2000 AND length(rectification_note) <= 2000 AND length(verify_note) <= 2000),
      CONSTRAINT inspection_risks_version_positive CHECK (version > 0)
    );
    CREATE INDEX inspection_risks_task_idx ON inspection_risks (task_id);
    CREATE INDEX inspection_risks_equipment_idx ON inspection_risks (equipment_id);
    CREATE INDEX inspection_risks_department_idx ON inspection_risks (department_id);
    CREATE INDEX inspection_risks_assignee_idx ON inspection_risks (assignee_id);
    CREATE INDEX inspection_risks_created_by_idx ON inspection_risks (created_by);
    CREATE INDEX inspection_risks_rectified_by_idx ON inspection_risks (rectified_by);
    CREATE INDEX inspection_risks_verified_by_idx ON inspection_risks (verified_by);
    CREATE INDEX inspection_risks_status_idx ON inspection_risks (status, updated_at DESC, id DESC);
    CREATE INDEX inspection_risks_due_idx ON inspection_risks (due_at ASC, id ASC);

    -- inspection_risk_logs：风险待办流转日志（只追加；risk_version 每版本一条；operator_id FK RESTRICT）
    CREATE TABLE inspection_risk_logs (
      id              BIGSERIAL PRIMARY KEY,
      risk_id         TEXT NOT NULL REFERENCES inspection_risks (id) ON DELETE CASCADE ON UPDATE CASCADE,
      risk_version    INTEGER NOT NULL,
      action          TEXT NOT NULL,
      from_status     TEXT,
      to_status       TEXT NOT NULL,
      operator_id     TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      operator_name   TEXT NOT NULL,
      comment         TEXT NOT NULL DEFAULT '',
      decided_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT inspection_risk_logs_version_positive CHECK (risk_version > 0),
      CONSTRAINT inspection_risk_logs_action_valid CHECK (action IN ('create', 'start', 'rectify', 'verify', 'close')),
      CONSTRAINT inspection_risk_logs_from_status_valid CHECK (from_status IS NULL OR from_status IN ('open', 'processing', 'rectified', 'verified', 'closed')),
      CONSTRAINT inspection_risk_logs_to_status_valid CHECK (to_status IN ('open', 'processing', 'rectified', 'verified', 'closed')),
      CONSTRAINT inspection_risk_logs_operator_name_len CHECK (length(operator_name) BETWEEN 1 AND 100),
      CONSTRAINT inspection_risk_logs_comment_len CHECK (length(comment) <= 2000)
    );
    CREATE UNIQUE INDEX inspection_risk_logs_risk_version_key ON inspection_risk_logs (risk_id, risk_version);
    CREATE INDEX inspection_risk_logs_risk_time_idx ON inspection_risk_logs (risk_id, decided_at, id);
    CREATE INDEX inspection_risk_logs_operator_idx ON inspection_risk_logs (operator_id, decided_at DESC);

    -- ---- 种子：权限点 inspection:read/inspection:write/inspection:verify + 角色映射（ON CONFLICT DO NOTHING）----
    INSERT INTO permissions (key, module, description) VALUES
      ${permissionValues}
    ON CONFLICT (key) DO NOTHING;

    INSERT INTO role_permissions (role_code, permission_key) VALUES
      ${rolePermValues}
    ON CONFLICT (role_code, permission_key) DO NOTHING;

    INSERT INTO schema_versions (version, description) VALUES ('0009', 'S5-a inspections tables: inspection_plans, inspection_plan_items, inspection_tasks, inspection_task_items, inspection_risks, inspection_risk_logs');
  `);
};

export const down = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  const keys = INSPECTION_PERMISSION_KEYS.map((k) => sqlLiteral(k)).join(', ');
  pgm.sql(`
    DELETE FROM schema_versions WHERE version = '0009';
    DROP TABLE IF EXISTS inspection_risk_logs;
    DROP TABLE IF EXISTS inspection_risks;
    DROP TABLE IF EXISTS inspection_task_items;
    DROP TABLE IF EXISTS inspection_tasks;
    DROP TABLE IF EXISTS inspection_plan_items;
    DROP TABLE IF EXISTS inspection_plans;
    DELETE FROM role_permissions WHERE permission_key IN (${keys});
    DELETE FROM permissions WHERE key IN (${keys});
  `);
};
