/**
 * 数据库迁移：0007_notices
 * S3-d 通知公告（notices）：
 * - notices：公告主体（id NT-xxxx；title/category/level/content/is_pinned/status；
 *   publish_at/expire_at TIMESTAMPTZ + CHECK expire_at >= publish_at；created_by FK users RESTRICT；version 乐观锁）
 * - notice_reads：已读关系（notice_id FK notices CASCADE；user_id FK users RESTRICT；复合主键 (notice_id, user_id)；read_at）
 * 约束下沉 PG：PK、NOT NULL、CHECK、UNIQUE、FK；每表 created_at/updated_at TIMESTAMPTZ；无 JSONB/payload 列。
 * 种子：权限点 notice:read / notice:write 及角色映射（ON CONFLICT DO NOTHING，兼容既有库与空库新建）。
 */
import { PERMISSIONS, PERMISSION_CATALOG } from '../../shared/rbac.js';
import { seedRolePermissions } from '../seed-data.js';

const sqlLiteral = (v: string): string => `'${v.replace(/'/g, "''")}'`;

const NOTICE_PERMISSION_KEYS = [PERMISSIONS.NOTICE_READ, PERMISSIONS.NOTICE_WRITE] as const;

export const up = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  const newPermSet = new Set<string>(NOTICE_PERMISSION_KEYS);
  const permissionValues = PERMISSION_CATALOG.filter((p) => newPermSet.has(p.key))
    .map((p) => `(${sqlLiteral(p.key)}, ${sqlLiteral(p.module)}, ${sqlLiteral(p.description)})`)
    .join(',\n      ');
  const rolePermValues = seedRolePermissions()
    .filter((rp) => newPermSet.has(rp.permissionKey))
    .map((rp) => `(${sqlLiteral(rp.roleCode)}, ${sqlLiteral(rp.permissionKey)})`)
    .join(',\n      ');

  pgm.sql(`
    -- notices：通知公告（status draft/published/archived；is_pinned 置顶；version 乐观锁）
    CREATE TABLE notices (
      id            TEXT PRIMARY KEY,
      title         TEXT NOT NULL,
      category      TEXT NOT NULL DEFAULT 'announcement',
      level         TEXT NOT NULL DEFAULT 'normal',
      content       TEXT NOT NULL DEFAULT '',
      is_pinned     BOOLEAN NOT NULL DEFAULT false,
      status        TEXT NOT NULL DEFAULT 'draft',
      publish_at    TIMESTAMPTZ,
      expire_at     TIMESTAMPTZ,
      created_by    TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      version       INTEGER NOT NULL DEFAULT 1,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT notices_id_format CHECK (id ~ '^NT-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT notices_title_len CHECK (length(btrim(title)) BETWEEN 1 AND 200),
      CONSTRAINT notices_category_valid CHECK (category IN ('announcement', 'policy', 'maintenance', 'safety', 'other')),
      CONSTRAINT notices_level_valid CHECK (level IN ('normal', 'important', 'urgent')),
      CONSTRAINT notices_content_len CHECK (length(content) <= 5000),
      CONSTRAINT notices_status_valid CHECK (status IN ('draft', 'published', 'archived')),
      CONSTRAINT notices_expire_after_publish CHECK (expire_at IS NULL OR publish_at IS NULL OR expire_at >= publish_at),
      CONSTRAINT notices_version_positive CHECK (version > 0)
    );
    CREATE INDEX notices_pinned_idx ON notices (is_pinned DESC, publish_at DESC, id DESC);
    CREATE INDEX notices_status_idx ON notices (status, publish_at DESC, id DESC);
    CREATE INDEX notices_created_by_idx ON notices (created_by);
    CREATE INDEX notices_publish_at_idx ON notices (publish_at);

    -- notice_reads：公告已读关系（复合主键 (notice_id, user_id)；重复已读 ON CONFLICT DO NOTHING 不改写 read_at）
    CREATE TABLE notice_reads (
      notice_id     TEXT NOT NULL REFERENCES notices (id) ON DELETE CASCADE ON UPDATE CASCADE,
      user_id       TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      read_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (notice_id, user_id)
    );
    CREATE INDEX notice_reads_user_idx ON notice_reads (user_id, read_at DESC);

    -- ---- 种子：权限点 notice:read/notice:write + 角色映射（ON CONFLICT DO NOTHING）----
    INSERT INTO permissions (key, module, description) VALUES
      ${permissionValues}
    ON CONFLICT (key) DO NOTHING;

    INSERT INTO role_permissions (role_code, permission_key) VALUES
      ${rolePermValues}
    ON CONFLICT (role_code, permission_key) DO NOTHING;

    INSERT INTO schema_versions (version, description) VALUES ('0007', 'S3-d notices tables: notices, notice_reads');
  `);
};

export const down = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  const keys = NOTICE_PERMISSION_KEYS.map((k) => sqlLiteral(k)).join(', ');
  pgm.sql(`
    DELETE FROM schema_versions WHERE version = '0007';
    DROP TABLE IF EXISTS notice_reads;
    DROP TABLE IF EXISTS notices;
    DELETE FROM role_permissions WHERE permission_key IN (${keys});
    DELETE FROM permissions WHERE key IN (${keys});
  `);
};
