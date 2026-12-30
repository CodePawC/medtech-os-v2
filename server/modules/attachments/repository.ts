/**
 * attachments 数据访问层：本模块唯一允许出现 SQL 的位置（蓝图 §2.2 硬规则 2）。
 * attachments（通用附件元数据；文件本体在对象存储；status active/deleted 软删）。
 * 所有函数接受 pg.Pool（只读查询）或 pg.PoolClient（runCommand 事务内读写）。
 */
import type pg from 'pg';

export type Db = pg.Pool | pg.PoolClient;

export interface AttachmentRow {
  id: string;
  owner_type: string;
  owner_id: string;
  filename: string;
  content_type: string;
  size_bytes: string | number;
  storage_key: string;
  sha256: string | null;
  uploaded_by: string;
  uploaded_by_name?: string;
  status: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

const ATTACHMENT_SELECT = `
  SELECT a.id, a.owner_type, a.owner_id, a.filename, a.content_type, a.size_bytes, a.storage_key, a.sha256,
         a.uploaded_by, u.display_name AS uploaded_by_name, a.status, a.version, a.created_at, a.updated_at
    FROM attachments a
    JOIN users u ON u.id = a.uploaded_by`;

/** 查询有效（未软删）附件；软删后对 API 不可见（404）。 */
export async function findActiveById(db: Db, id: string): Promise<AttachmentRow | undefined> {
  const res = await db.query<AttachmentRow>(`${ATTACHMENT_SELECT} WHERE a.id = $1 AND a.status = 'active'`, [id]);
  return res.rows[0];
}

/** 查询任意状态附件（删除命令返回软删后的视图用）。 */
export async function findByIdAnyStatus(db: Db, id: string): Promise<AttachmentRow | undefined> {
  const res = await db.query<AttachmentRow>(`${ATTACHMENT_SELECT} WHERE a.id = $1`, [id]);
  return res.rows[0];
}

export interface InsertAttachmentInput {
  readonly id: string;
  readonly ownerType: string;
  readonly ownerId: string;
  readonly filename: string;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly storageKey: string;
  readonly sha256: string | null;
  readonly uploadedBy: string;
}

export async function insertAttachment(client: pg.PoolClient, i: InsertAttachmentInput): Promise<AttachmentRow> {
  const res = await client.query<AttachmentRow>(
    `INSERT INTO attachments
       (id, owner_type, owner_id, filename, content_type, size_bytes, storage_key, sha256, uploaded_by, status, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'active', 1)
     RETURNING id, owner_type, owner_id, filename, content_type, size_bytes, storage_key, sha256, uploaded_by, status, version, created_at, updated_at`,
    [i.id, i.ownerType, i.ownerId, i.filename, i.contentType, i.sizeBytes, i.storageKey, i.sha256, i.uploadedBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertAttachment returned no row');
  return row;
}
