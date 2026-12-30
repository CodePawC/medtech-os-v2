/**
 * 数据库迁移：0005_workorders
 * S3-b 工单模块（workorders）：
 * - workorders：工单主体（id WO-xxxx；equipment_id FK equipment RESTRICT；报修人/科室/故障标题/描述/优先级/状态；
 *   派工信息 assigned_to/assigned_to_name/dispatch_note/dispatched_at；接单/到场/完工/临床验收/关闭/取消时间戳与说明；
 *   version 乐观锁；每表 created_at/updated_at TIMESTAMPTZ；无 JSONB/payload 列）
 * - workorder_history：工单流转历史（BIGSERIAL PK；workorder_id FK CASCADE；workorder_version；
 *   UNIQUE(workorder_id, workorder_version)；operator_id FK RESTRICT；只追加）
 * 状态机：pending_dispatch → dispatched → accepted → arrived → completed → clinically_accepted → closed；
 *   另支持 cancelled（待派工/已派工/已接单/已到场可取消）。
 * 约束下沉 PG：PK、NOT NULL、CHECK、UNIQUE、FK。
 * 权限点 workorder:read / workorder:write / workorder:dispatch 已在 0002 种子（本迁移不新增/不删除权限）。
 */
export const up = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  pgm.sql(`
    -- workorders：工单主体（status 七态 + cancelled；version 乐观锁）
    CREATE TABLE workorders (
      id                      TEXT PRIMARY KEY,
      equipment_id            TEXT NOT NULL REFERENCES equipment (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      reporter_id             TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      reporter_name           TEXT NOT NULL,
      department              TEXT NOT NULL DEFAULT '',
      contact_phone           TEXT NOT NULL DEFAULT '',
      title                   TEXT NOT NULL,
      description             TEXT NOT NULL,
      priority                TEXT NOT NULL DEFAULT 'normal',
      status                  TEXT NOT NULL DEFAULT 'pending_dispatch',
      assigned_to             TEXT REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      assigned_to_name        TEXT NOT NULL DEFAULT '',
      dispatch_note           TEXT NOT NULL DEFAULT '',
      dispatched_at           TIMESTAMPTZ,
      accepted_at             TIMESTAMPTZ,
      arrived_at              TIMESTAMPTZ,
      completed_at            TIMESTAMPTZ,
      completion_note         TEXT NOT NULL DEFAULT '',
      clinically_accepted_at  TIMESTAMPTZ,
      clinical_note           TEXT NOT NULL DEFAULT '',
      closed_at               TIMESTAMPTZ,
      cancelled_at            TIMESTAMPTZ,
      cancel_reason           TEXT NOT NULL DEFAULT '',
      version                 INTEGER NOT NULL DEFAULT 1,
      created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT workorders_id_format CHECK (id ~ '^WO-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT workorders_reporter_name_len CHECK (length(btrim(reporter_name)) BETWEEN 1 AND 100),
      CONSTRAINT workorders_department_len CHECK (length(department) <= 100),
      CONSTRAINT workorders_contact_phone_len CHECK (length(contact_phone) <= 40),
      CONSTRAINT workorders_title_len CHECK (length(btrim(title)) BETWEEN 1 AND 200),
      CONSTRAINT workorders_description_len CHECK (length(btrim(description)) BETWEEN 1 AND 5000),
      CONSTRAINT workorders_priority_valid CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
      CONSTRAINT workorders_status_valid CHECK (status IN (
        'pending_dispatch', 'dispatched', 'accepted', 'arrived', 'completed',
        'clinically_accepted', 'closed', 'cancelled'
      )),
      CONSTRAINT workorders_assigned_len CHECK (length(assigned_to_name) <= 100 AND length(dispatch_note) <= 2000),
      CONSTRAINT workorders_completion_len CHECK (length(completion_note) <= 2000 AND length(clinical_note) <= 2000),
      CONSTRAINT workorders_cancel_len CHECK (length(cancel_reason) <= 500),
      CONSTRAINT workorders_version_positive CHECK (version > 0)
    );
    CREATE INDEX workorders_equipment_idx ON workorders (equipment_id);
    CREATE INDEX workorders_reporter_idx ON workorders (reporter_id);
    CREATE INDEX workorders_assigned_idx ON workorders (assigned_to);
    CREATE INDEX workorders_status_idx ON workorders (status, updated_at DESC, id DESC);
    CREATE INDEX workorders_priority_idx ON workorders (priority, updated_at DESC, id DESC);

    -- workorder_history：工单流转历史（只追加；每版本一条；workorder_id FK CASCADE；operator_id FK RESTRICT）
    CREATE TABLE workorder_history (
      id                 BIGSERIAL PRIMARY KEY,
      workorder_id       TEXT NOT NULL REFERENCES workorders (id) ON DELETE CASCADE ON UPDATE CASCADE,
      workorder_version  INTEGER NOT NULL,
      action             TEXT NOT NULL,
      from_status        TEXT,
      to_status          TEXT NOT NULL,
      operator_id        TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      operator_name      TEXT NOT NULL,
      comment            TEXT NOT NULL DEFAULT '',
      decided_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT workorder_history_version_positive CHECK (workorder_version > 0),
      CONSTRAINT workorder_history_action_valid CHECK (action IN (
        'create', 'update', 'dispatch', 'accept', 'arrive', 'complete', 'clinical_accept', 'close', 'cancel'
      )),
      CONSTRAINT workorder_history_from_status_valid CHECK (from_status IS NULL OR from_status IN (
        'pending_dispatch', 'dispatched', 'accepted', 'arrived', 'completed',
        'clinically_accepted', 'closed', 'cancelled'
      )),
      CONSTRAINT workorder_history_to_status_valid CHECK (to_status IN (
        'pending_dispatch', 'dispatched', 'accepted', 'arrived', 'completed',
        'clinically_accepted', 'closed', 'cancelled'
      )),
      CONSTRAINT workorder_history_operator_name_len CHECK (length(operator_name) BETWEEN 1 AND 100),
      CONSTRAINT workorder_history_comment_len CHECK (length(comment) <= 2000)
    );
    CREATE UNIQUE INDEX workorder_history_wo_version_key ON workorder_history (workorder_id, workorder_version);
    CREATE INDEX workorder_history_wo_time_idx ON workorder_history (workorder_id, decided_at, id);
    CREATE INDEX workorder_history_operator_idx ON workorder_history (operator_id, decided_at DESC);

    INSERT INTO schema_versions (version, description) VALUES ('0005', 'S3-b workorders tables: workorders, workorder_history');
  `);
};

export const down = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  // 注意：workorder:read/write/dispatch 权限点与角色映射属于 0002 种子，此处不删除。
  pgm.sql(`
    DELETE FROM schema_versions WHERE version = '0005';
    DROP TABLE IF EXISTS workorder_history;
    DROP TABLE IF EXISTS workorders;
  `);
};
