/**
 * 数据库迁移：0008_attachments
 * S3-e 通用附件模块（attachments）：
 * - attachments：附件元数据（id ATT-xxxx；owner_type/owner_id 归属；filename/content_type/size_bytes；
 *   storage_key UNIQUE（对象存储键，服务端生成）；sha256 校验和；uploaded_by FK users RESTRICT；
 *   status active/deleted（软删）；version 乐观锁；created_at/updated_at TIMESTAMPTZ）
 * - 约束下沉 PG：PK、NOT NULL、CHECK（MIME 白名单/大小上限/文件名长度/sha256 格式/状态/版本）、UNIQUE、FK；无 JSONB/payload 列
 * - 种子：权限点 attachment:read / attachment:write 及角色映射（ON CONFLICT DO NOTHING，兼容既有库与空库新建）
 */
import { PERMISSIONS, PERMISSION_CATALOG } from '../../shared/rbac.js';
import { seedRolePermissions } from '../seed-data.js';

const sqlLiteral = (v: string): string => `'${v.replace(/'/g, "''")}'`;

const ATTACHMENT_PERMISSION_KEYS = [PERMISSIONS.ATTACHMENT_READ, PERMISSIONS.ATTACHMENT_WRITE] as const;

export const up = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  const newPermSet = new Set<string>(ATTACHMENT_PERMISSION_KEYS);
  const permissionValues = PERMISSION_CATALOG.filter((p) => newPermSet.has(p.key))
    .map((p) => `(${sqlLiteral(p.key)}, ${sqlLiteral(p.module)}, ${sqlLiteral(p.description)})`)
    .join(',\n      ');
  const rolePermValues = seedRolePermissions()
    .filter((rp) => newPermSet.has(rp.permissionKey))
    .map((rp) => `(${sqlLiteral(rp.roleCode)}, ${sqlLiteral(rp.permissionKey)})`)
    .join(',\n      ');

  pgm.sql(`
    -- attachments：通用附件元数据（文件本体在对象存储；status active/deleted 软删；version 乐观锁）
    CREATE TABLE attachments (
      id            TEXT PRIMARY KEY,
      owner_type    TEXT NOT NULL DEFAULT 'general',
      owner_id      TEXT NOT NULL DEFAULT 'general',
      filename      TEXT NOT NULL,
      content_type  TEXT NOT NULL,
      size_bytes    BIGINT NOT NULL,
      storage_key   TEXT NOT NULL UNIQUE,
      sha256        TEXT,
      uploaded_by   TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      status        TEXT NOT NULL DEFAULT 'active',
      version       INTEGER NOT NULL DEFAULT 1,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      CONSTRAINT attachments_id_format CHECK (id ~ '^ATT-[A-Za-z0-9_-]{6,64}$'),
      CONSTRAINT attachments_owner_type_valid CHECK (owner_type IN ('general', 'approval', 'equipment', 'workorder', 'notice')),
      CONSTRAINT attachments_owner_id_len CHECK (length(btrim(owner_id)) BETWEEN 1 AND 128),
      CONSTRAINT attachments_filename_len CHECK (length(btrim(filename)) BETWEEN 1 AND 255),
      CONSTRAINT attachments_content_type_valid CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
      CONSTRAINT attachments_size_bytes_range CHECK (size_bytes BETWEEN 0 AND 10485760),
      CONSTRAINT attachments_storage_key_len CHECK (length(btrim(storage_key)) BETWEEN 1 AND 512),
      CONSTRAINT attachments_sha256_format CHECK (sha256 IS NULL OR sha256 ~ '^[a-f0-9]{64}$'),
      CONSTRAINT attachments_status_valid CHECK (status IN ('active', 'deleted')),
      CONSTRAINT attachments_version_positive CHECK (version > 0)
    );
    CREATE INDEX attachments_owner_idx ON attachments (owner_type, owner_id);
    CREATE INDEX attachments_uploaded_by_idx ON attachments (uploaded_by);
    CREATE INDEX attachments_status_idx ON attachments (status);
    CREATE INDEX attachments_created_at_idx ON attachments (created_at DESC);

    -- ---- 种子：权限点 attachment:read/attachment:write + 角色映射（ON CONFLICT DO NOTHING）----
    INSERT INTO permissions (key, module, description) VALUES
      ${permissionValues}
    ON CONFLICT (key) DO NOTHING;

    INSERT INTO role_permissions (role_code, permission_key) VALUES
      ${rolePermValues}
    ON CONFLICT (role_code, permission_key) DO NOTHING;

    INSERT INTO schema_versions (version, description) VALUES ('0008', 'S3-e attachments table: attachments');
  `);
};

export const down = async (pgm: { sql: (q: string) => void }): Promise<void> => {
  const keys = ATTACHMENT_PERMISSION_KEYS.map((k) => sqlLiteral(k)).join(', ');
  pgm.sql(`
    DELETE FROM schema_versions WHERE version = '0008';
    DROP TABLE IF EXISTS attachments;
    DELETE FROM role_permissions WHERE permission_key IN (${keys});
    DELETE FROM permissions WHERE key IN (${keys});
  `);
};
