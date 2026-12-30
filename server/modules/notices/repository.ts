/**
 * notices 数据访问层：本模块唯一允许出现 SQL 的位置（蓝图 §2.2 硬规则 2）。
 * notices（公告主体）+ notice_reads（已读关系，复合主键 (notice_id, user_id)）。
 * 所有函数接受 pg.Pool（只读查询）或 pg.PoolClient（runCommand 事务内读写）。
 */
import type pg from 'pg';

export type Db = pg.Pool | pg.PoolClient;

export interface NoticeRow {
  id: string;
  title: string;
  category: string;
  level: string;
  content: string;
  is_pinned: boolean;
  status: string;
  publish_at: Date | null;
  expire_at: Date | null;
  created_by: string;
  created_by_name?: string;
  version: number;
  is_read?: boolean;
  read_at?: Date | null;
  created_at: Date;
  updated_at: Date;
}

/** 联表：发布人显示名 + 当前用户已读标记（is_read/read_at 由 notice_reads LEFT JOIN 得出）。 */
const NOTICE_SELECT = `
  SELECT n.id, n.title, n.category, n.level, n.content, n.is_pinned, n.status,
         n.publish_at, n.expire_at, n.created_by, u.display_name AS created_by_name,
         n.version, n.created_at, n.updated_at,
         (r.notice_id IS NOT NULL) AS is_read, r.read_at
    FROM notices n
    JOIN users u ON u.id = n.created_by
    LEFT JOIN notice_reads r ON r.notice_id = n.id AND r.user_id = $1`;

function escapeLike(q: string): string {
  return q.trim().replace(/[\\%_]/g, '\\$&');
}

// ---- 读：列表 / 详情 / 未读数 ----

export interface ListFilter {
  readonly userId: string;
  readonly q?: string;
  readonly category?: string;
  readonly level?: string;
  readonly status?: string;
  /** all=全部；unread=未读；read=已读 */
  readonly readState?: string;
  readonly pinned?: boolean;
  /** 是否包含草稿（仅 notice:write 持有者可见草稿；其余角色仅 published/archived）。 */
  readonly includeDrafts: boolean;
  readonly limit: number;
  readonly offset: number;
}

export async function listNotices(db: Db, f: ListFilter): Promise<{ rows: NoticeRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [f.userId];
  const add = (sql: string, value: unknown): void => {
    params.push(value);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (!f.includeDrafts) where.push(`n.status <> 'draft'`);
  if (f.status !== undefined) add('n.status = ?', f.status);
  if (f.category !== undefined) add('n.category = ?', f.category);
  if (f.level !== undefined) add('n.level = ?', f.level);
  if (f.pinned !== undefined) add('n.is_pinned = ?', f.pinned);
  // 未读/已读仅针对当前有效的已发布公告（未过期）：归档或过期公告不计入未读，也不出现在未读 tab。
  if (f.readState === 'unread') {
    where.push(`n.status = 'published'`);
    where.push(`(n.expire_at IS NULL OR n.expire_at > now())`);
    where.push('r.notice_id IS NULL');
  } else if (f.readState === 'read') {
    where.push(`n.status = 'published'`);
    where.push(`(n.expire_at IS NULL OR n.expire_at > now())`);
    where.push('r.notice_id IS NOT NULL');
  }
  if (f.q !== undefined && f.q.trim() !== '') {
    params.push(`%${escapeLike(f.q)}%`);
    const idx = params.length;
    where.push(`(n.title ILIKE $${idx} OR n.content ILIKE $${idx})`);
  }
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const from = `FROM notices n LEFT JOIN notice_reads r ON r.notice_id = n.id AND r.user_id = $1`;
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c ${from} ${clause}`, params);
  const res = await db.query<NoticeRow>(
    `${NOTICE_SELECT} ${clause}
      ORDER BY n.is_pinned DESC, COALESCE(n.publish_at, n.created_at) DESC, n.id DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findNoticeById(db: Db, id: string, userId: string, includeDrafts: boolean): Promise<NoticeRow | undefined> {
  const draftClause = includeDrafts ? '' : ` AND n.status <> 'draft'`;
  const res = await db.query<NoticeRow>(`${NOTICE_SELECT} WHERE n.id = $2${draftClause}`, [userId, id]);
  return res.rows[0];
}

/** 当前用户未读数：已发布且未归档、未过期、未读。 */
export async function countUnread(db: Db, userId: string): Promise<number> {
  const res = await db.query<{ c: string }>(
    `SELECT count(*)::text AS c
       FROM notices n
       LEFT JOIN notice_reads r ON r.notice_id = n.id AND r.user_id = $1
      WHERE n.status = 'published'
        AND (n.expire_at IS NULL OR n.expire_at > now())
        AND r.notice_id IS NULL`,
    [userId],
  );
  return Number(res.rows[0]?.c ?? 0);
}

// ---- 写（runCommand 事务内） ----

export interface InsertNoticeInput {
  readonly id: string;
  readonly title: string;
  readonly category: string;
  readonly level: string;
  readonly content: string;
  readonly isPinned: boolean;
  readonly publishAt: string | null;
  readonly expireAt: string | null;
  readonly createdBy: string;
}

export async function insertNotice(client: pg.PoolClient, i: InsertNoticeInput): Promise<NoticeRow> {
  const res = await client.query<NoticeRow>(
    `INSERT INTO notices
       (id, title, category, level, content, is_pinned, status, publish_at, expire_at, created_by, version)
     VALUES ($1, $2, $3, $4, $5, $6, 'draft', $7::timestamptz, $8::timestamptz, $9, 1)
     RETURNING id, title, category, level, content, is_pinned, status, publish_at, expire_at, created_by, version, created_at, updated_at`,
    [i.id, i.title, i.category, i.level, i.content, i.isPinned, i.publishAt, i.expireAt, i.createdBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertNotice returned no row');
  return row;
}

export interface NoticeFieldsInput {
  readonly title: string;
  readonly category: string;
  readonly level: string;
  readonly content: string;
  readonly isPinned: boolean;
  readonly publishAt: string | null;
  readonly expireAt: string | null;
}

/** 公告公共字段 UPDATE 片段（配合 tx.updateWithVersion：$1=id、$2=expectedVersion，业务列从 $3 开始）。 */
export function noticeFieldsSet(f: NoticeFieldsInput, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `title = $${s}, category = $${s + 1}, level = $${s + 2}, content = $${s + 3}, is_pinned = $${s + 4},
      publish_at = $${s + 5}::timestamptz, expire_at = $${s + 6}::timestamptz`,
    params: [f.title, f.category, f.level, f.content, f.isPinned, f.publishAt, f.expireAt],
  };
}

/** 发布：status → published；publish_at 为空时写入当前时间（保留已填写的定时发布时间）。 */
export function publishFieldsSet(startIndex = 3): { setSql: string; params: unknown[] } {
  return {
    setSql: `status = 'published', publish_at = COALESCE(publish_at, $${startIndex}::timestamptz)`,
    params: [new Date().toISOString()],
  };
}

export function archiveFieldsSet(): { setSql: string; params: unknown[] } {
  return { setSql: `status = 'archived'`, params: [] };
}

/**
 * 标记已读：ON CONFLICT (notice_id, user_id) DO NOTHING —— 重复已读不改写 read_at。
 * 返回 true 表示首次已读（插入成功），false 表示此前已读。
 */
export async function markNoticeRead(client: pg.PoolClient, noticeId: string, userId: string): Promise<boolean> {
  const res = await client.query<{ notice_id: string }>(
    `INSERT INTO notice_reads (notice_id, user_id)
     VALUES ($1, $2)
     ON CONFLICT (notice_id, user_id) DO NOTHING
     RETURNING notice_id`,
    [noticeId, userId],
  );
  return res.rowCount !== null && res.rowCount > 0;
}

export async function findReadAt(db: Db, noticeId: string, userId: string): Promise<Date | null | undefined> {
  const res = await db.query<{ read_at: Date }>(`SELECT read_at FROM notice_reads WHERE notice_id = $1 AND user_id = $2`, [noticeId, userId]);
  return res.rows[0]?.read_at ?? null;
}
