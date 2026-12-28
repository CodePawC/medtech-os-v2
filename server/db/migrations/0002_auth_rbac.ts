/**
 * 数据库迁移：0002_auth_rbac
 * S2 auth + rbac + audit 全链路关系表（蓝图 §2.3 第 6/7/10 条、§2.4 RBAC、§2.5 会话、§6 种子）：
 * users / roles / permissions / role_permissions / user_roles / auth_sessions / dictionaries / site_settings。
 * 约束下沉 PG：PK、NOT NULL、CHECK、UNIQUE、FK；每表 created_at/updated_at TIMESTAMPTZ；无 payload 列。
 * 种子：角色、权限点、角色权限映射、默认管理员（首次登录强制改密）、字典、站点设置。
 */
import { SEED_DICTIONARIES, SEED_PERMISSIONS, SEED_ROLES, SEED_SITE_SETTINGS, DEFAULT_ADMIN, seedRolePermissions } from '../seed-data.js';

const sqlLiteral = (v: string): string => `'${v.replace(/'/g, "''")}'`;

export const up = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  const rolePermValues = seedRolePermissions()
    .map((rp) => `(${sqlLiteral(rp.roleCode)}, ${sqlLiteral(rp.permissionKey)})`)
    .join(',\n      ');
  const permissionValues = SEED_PERMISSIONS.map(
    (p) => `(${sqlLiteral(p.key)}, ${sqlLiteral(p.module)}, ${sqlLiteral(p.description)})`,
  ).join(',\n      ');
  const roleValues = SEED_ROLES.map(
    (r) => `(${sqlLiteral(r.code)}, ${sqlLiteral(r.name)}, ${sqlLiteral(r.description)}, true)`,
  ).join(',\n      ');
  const dictValues = SEED_DICTIONARIES.map(
    (d) => `(${sqlLiteral(d.category)}, ${sqlLiteral(d.code)}, ${sqlLiteral(d.label)}, ${d.sortOrder}, true)`,
  ).join(',\n      ');
  const settingValues = SEED_SITE_SETTINGS.map(
    (s) => `(${sqlLiteral(s.key)}, ${sqlLiteral(s.value)}, ${sqlLiteral(s.description)})`,
  ).join(',\n      ');

  pgm.sql(`
    -- users：账号（密码只存 scrypt 哈希；首次登录强制改密；锁定状态持久化）
    CREATE TABLE users (
      id                    TEXT PRIMARY KEY,
      username              TEXT NOT NULL,
      display_name          TEXT NOT NULL,
      password_hash         TEXT NOT NULL,
      must_change_password  BOOLEAN NOT NULL DEFAULT true,
      is_active             BOOLEAN NOT NULL DEFAULT true,
      failed_login_count    INTEGER NOT NULL DEFAULT 0,
      locked_until          TIMESTAMPTZ,
      last_login_at         TIMESTAMPTZ,
      password_changed_at   TIMESTAMPTZ,
      version               INTEGER NOT NULL DEFAULT 1,
      created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT users_username_format CHECK (username ~ '^[a-z0-9_.-]{3,64}$'),
      CONSTRAINT users_display_name_not_empty CHECK (length(display_name) BETWEEN 1 AND 100),
      CONSTRAINT users_password_hash_format CHECK (password_hash ~ '^scrypt\\$N=32768,r=8,p=1\\$'),
      CONSTRAINT users_failed_login_count_non_negative CHECK (failed_login_count >= 0),
      CONSTRAINT users_version_positive CHECK (version > 0)
    );
    CREATE UNIQUE INDEX users_username_key ON users (username);
    CREATE INDEX users_active_idx ON users (is_active);

    -- roles：角色
    CREATE TABLE roles (
      code          TEXT PRIMARY KEY,
      name          TEXT NOT NULL,
      description   TEXT NOT NULL DEFAULT '',
      is_system     BOOLEAN NOT NULL DEFAULT false,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT roles_code_format CHECK (code ~ '^[a-z][a-z0-9_-]{1,31}$'),
      CONSTRAINT roles_name_not_empty CHECK (length(name) BETWEEN 1 AND 64)
    );

    -- permissions：权限点目录（全局唯一 key，如 equipment:read）
    CREATE TABLE permissions (
      key           TEXT PRIMARY KEY,
      module        TEXT NOT NULL,
      description   TEXT NOT NULL DEFAULT '',
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT permissions_key_format CHECK (key ~ '^[a-z][a-z0-9_-]*(:[a-z][a-z0-9_-]*)+$'),
      CONSTRAINT permissions_module_format CHECK (module ~ '^[a-z][a-z0-9_-]*$')
    );

    -- role_permissions：角色 → 权限点映射
    CREATE TABLE role_permissions (
      role_code       TEXT NOT NULL REFERENCES roles (code) ON DELETE CASCADE ON UPDATE CASCADE,
      permission_key  TEXT NOT NULL REFERENCES permissions (key) ON DELETE CASCADE ON UPDATE CASCADE,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (role_code, permission_key)
    );
    CREATE INDEX role_permissions_permission_idx ON role_permissions (permission_key);

    -- user_roles：用户 → 角色（多角色；至少一个角色由应用层与种子保证）
    CREATE TABLE user_roles (
      user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE ON UPDATE CASCADE,
      role_code   TEXT NOT NULL REFERENCES roles (code) ON DELETE RESTRICT ON UPDATE CASCADE,
      assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, role_code)
    );
    CREATE INDEX user_roles_role_idx ON user_roles (role_code);

    -- auth_sessions：会话独立关系表（token hash、过期、IP/UA、轮换链、登出/撤销失效；禁止 JSONB 文档）
    CREATE TABLE auth_sessions (
      id                TEXT PRIMARY KEY,
      user_id           TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE ON UPDATE CASCADE,
      token_hash        TEXT NOT NULL,
      expires_at        TIMESTAMPTZ NOT NULL,
      last_seen_at      TIMESTAMPTZ,
      ip_address        INET,
      user_agent        TEXT,
      rotated_from      TEXT REFERENCES auth_sessions (id) ON DELETE SET NULL ON UPDATE CASCADE,
      rotated_at        TIMESTAMPTZ,
      revoked_at        TIMESTAMPTZ,
      revoked_reason    TEXT,
      created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT auth_sessions_id_format CHECK (id ~ '^SES-[A-Za-z0-9_-]{8,64}$'),
      CONSTRAINT auth_sessions_token_hash_format CHECK (token_hash ~ '^[0-9a-f]{64}$'),
      CONSTRAINT auth_sessions_expires_after_created CHECK (expires_at > created_at),
      CONSTRAINT auth_sessions_user_agent_len CHECK (user_agent IS NULL OR length(user_agent) <= 512),
      CONSTRAINT auth_sessions_revoked_reason_len CHECK (revoked_reason IS NULL OR length(revoked_reason) <= 64),
      CONSTRAINT auth_sessions_revoked_has_time CHECK (revoked_at IS NULL OR revoked_reason IS NOT NULL)
    );
    CREATE UNIQUE INDEX auth_sessions_token_hash_key ON auth_sessions (token_hash);
    CREATE INDEX auth_sessions_user_idx ON auth_sessions (user_id, expires_at);
    CREATE INDEX auth_sessions_expires_idx ON auth_sessions (expires_at);
    CREATE INDEX auth_sessions_active_idx ON auth_sessions (expires_at) WHERE revoked_at IS NULL;

    -- dictionaries：字典（系统内置：设备分类等）
    CREATE TABLE dictionaries (
      category     TEXT NOT NULL,
      code         TEXT NOT NULL,
      label        TEXT NOT NULL,
      sort_order   INTEGER NOT NULL DEFAULT 0,
      is_active    BOOLEAN NOT NULL DEFAULT true,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (category, code),
      CONSTRAINT dictionaries_category_format CHECK (category ~ '^[a-z][a-z0-9_]{1,48}$'),
      CONSTRAINT dictionaries_code_format CHECK (code ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
      CONSTRAINT dictionaries_label_not_empty CHECK (length(label) BETWEEN 1 AND 100)
    );

    -- site_settings：站点设置（键值；只允许系统内置键）
    CREATE TABLE site_settings (
      key           TEXT PRIMARY KEY,
      value         TEXT NOT NULL,
      description   TEXT NOT NULL DEFAULT '',
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT site_settings_key_format CHECK (key ~ '^[a-z][a-z0-9_.-]{1,63}$'),
      CONSTRAINT site_settings_value_len CHECK (length(value) <= 1024)
    );

    -- ---- 种子：角色 / 权限点 / 角色权限映射 / 默认管理员 / 字典 / 站点设置 ----
    INSERT INTO roles (code, name, description, is_system) VALUES
      ${roleValues};

    INSERT INTO permissions (key, module, description) VALUES
      ${permissionValues};

    INSERT INTO role_permissions (role_code, permission_key) VALUES
      ${rolePermValues};

    INSERT INTO users (id, username, display_name, password_hash, must_change_password, is_active)
      VALUES (${sqlLiteral(DEFAULT_ADMIN.id)}, ${sqlLiteral(DEFAULT_ADMIN.username)}, ${sqlLiteral(DEFAULT_ADMIN.displayName)}, ${sqlLiteral(DEFAULT_ADMIN.passwordHash)}, true, true);

    INSERT INTO user_roles (user_id, role_code)
      VALUES (${sqlLiteral(DEFAULT_ADMIN.id)}, 'admin');

    INSERT INTO dictionaries (category, code, label, sort_order, is_active) VALUES
      ${dictValues};

    INSERT INTO site_settings (key, value, description) VALUES
      ${settingValues};

    INSERT INTO schema_versions (version, description) VALUES ('0002', 'S2 auth/rbac/audit tables: users, roles, permissions, role_permissions, user_roles, auth_sessions, dictionaries, site_settings');
  `);
};

export const down = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  pgm.sql(`
    DELETE FROM schema_versions WHERE version = '0002';
    DROP TABLE IF EXISTS site_settings;
    DROP TABLE IF EXISTS dictionaries;
    DROP TABLE IF EXISTS auth_sessions;
    DROP TABLE IF EXISTS user_roles;
    DROP TABLE IF EXISTS role_permissions;
    DROP TABLE IF EXISTS permissions;
    DROP TABLE IF EXISTS roles;
    DROP TABLE IF EXISTS users;
  `);
};
