/**
 * 数据库迁移：0001_init_core
 * S1 必需基础表：schema_versions、idempotency_keys、outbox_events、audit_logs。
 * 约束下沉 PG：PK、NOT NULL、CHECK、FK（业务表间以 entity/id 软关联，显式 FK 见 outbox/audit 的幂等键与 schema 版本）。
 * 所有表含 created_at / updated_at；时间 TIMESTAMPTZ；不使用 payload JSONB。
 */

export const up = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  pgm.sql(`
    -- schema_versions：模式版本登记（迁移账本 pgmigrations 之外的可查询业务视图）
    CREATE TABLE schema_versions (
      version     TEXT PRIMARY KEY,
      description TEXT NOT NULL,
      applied_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT schema_versions_version_not_empty CHECK (length(version) > 0),
      CONSTRAINT schema_versions_description_not_empty CHECK (length(description) > 0)
    );

    -- idempotency_keys：命令幂等（唯一键 + 请求指纹 + 首次结果 + 过期时间）
    CREATE TABLE idempotency_keys (
      key             TEXT PRIMARY KEY,
      command         TEXT NOT NULL,
      request_hash    TEXT NOT NULL,
      status          TEXT NOT NULL DEFAULT 'in_progress',
      result_status   INTEGER,
      result_body     JSONB,
      expires_at      TIMESTAMPTZ NOT NULL,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT idempotency_keys_key_not_empty CHECK (length(key) BETWEEN 8 AND 200),
      CONSTRAINT idempotency_keys_command_not_empty CHECK (length(command) > 0),
      CONSTRAINT idempotency_keys_status_valid CHECK (status IN ('in_progress', 'completed')),
      CONSTRAINT idempotency_keys_completed_has_result CHECK (
        status <> 'completed' OR result_status IS NOT NULL
      ),
      CONSTRAINT idempotency_keys_result_status_valid CHECK (
        result_status IS NULL OR result_status BETWEEN 100 AND 599
      )
    );
    CREATE INDEX idempotency_keys_expires_at_idx ON idempotency_keys (expires_at);
    CREATE INDEX idempotency_keys_created_at_idx ON idempotency_keys (created_at);

    -- outbox_events：与业务写入同事务；至少一次投递、失败重试、死信可查
    CREATE TABLE outbox_events (
      id             BIGSERIAL PRIMARY KEY,
      event_type     TEXT NOT NULL,
      entity         TEXT NOT NULL,
      entity_id      TEXT NOT NULL,
      entity_version INTEGER NOT NULL,
      event_data     JSONB NOT NULL DEFAULT '{}'::jsonb,
      status         TEXT NOT NULL DEFAULT 'pending',
      attempts       INTEGER NOT NULL DEFAULT 0,
      max_attempts   INTEGER NOT NULL DEFAULT 5,
      available_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
      locked_by      TEXT,
      locked_at      TIMESTAMPTZ,
      last_error     TEXT,
      processed_at   TIMESTAMPTZ,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT outbox_events_event_type_not_empty CHECK (length(event_type) > 0),
      CONSTRAINT outbox_events_entity_not_empty CHECK (length(entity) > 0),
      CONSTRAINT outbox_events_entity_id_not_empty CHECK (length(entity_id) > 0),
      CONSTRAINT outbox_events_version_positive CHECK (entity_version > 0),
      CONSTRAINT outbox_events_status_valid CHECK (status IN ('pending', 'processing', 'delivered', 'dead')),
      CONSTRAINT outbox_events_attempts_valid CHECK (attempts >= 0 AND max_attempts >= 1),
      CONSTRAINT outbox_events_dead_has_error CHECK (status <> 'dead' OR last_error IS NOT NULL),
      CONSTRAINT outbox_events_delivered_has_time CHECK (status <> 'delivered' OR processed_at IS NOT NULL)
    );
    CREATE INDEX outbox_events_pending_idx ON outbox_events (status, available_at) WHERE status = 'pending';
    CREATE INDEX outbox_events_entity_idx ON outbox_events (entity, entity_id);
    CREATE INDEX outbox_events_created_at_idx ON outbox_events (created_at);

    -- audit_logs：审计与业务写入同事务；只追加，不更新/删除
    CREATE TABLE audit_logs (
      id             BIGSERIAL PRIMARY KEY,
      request_id     TEXT,
      actor_id       TEXT,
      actor_role     TEXT,
      action         TEXT NOT NULL,
      entity         TEXT NOT NULL,
      entity_id      TEXT NOT NULL,
      entity_version INTEGER,
      summary        TEXT,
      detail         JSONB,
      ip_address     INET,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT audit_logs_action_not_empty CHECK (length(action) > 0),
      CONSTRAINT audit_logs_entity_not_empty CHECK (length(entity) > 0),
      CONSTRAINT audit_logs_entity_id_not_empty CHECK (length(entity_id) > 0),
      CONSTRAINT audit_logs_version_positive CHECK (entity_version IS NULL OR entity_version > 0)
    );
    CREATE INDEX audit_logs_entity_idx ON audit_logs (entity, entity_id, created_at);
    CREATE INDEX audit_logs_actor_idx ON audit_logs (actor_id, created_at);
    CREATE INDEX audit_logs_created_at_idx ON audit_logs (created_at);

    INSERT INTO schema_versions (version, description) VALUES ('0001', 'S1 core tables: schema_versions, idempotency_keys, outbox_events, audit_logs');
  `);
};

export const down = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  pgm.sql(`
    DROP TABLE IF EXISTS audit_logs;
    DROP TABLE IF EXISTS outbox_events;
    DROP TABLE IF EXISTS idempotency_keys;
    DROP TABLE IF EXISTS schema_versions;
  `);
};
