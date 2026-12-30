/**
 * portal 数据访问层（公开门户 + 共享行类型）：本模块唯一允许出现 SQL 的位置（蓝图 §2.2 硬规则 2）。
 * 公开门户：portal_public_contents / portal_announcements / portal_contact_channels（只读公开查询，过滤已发布/未过期）。
 * 供应商协同查询见 repository-supplier.ts；写操作片段见 repository-writes.ts。
 * 所有函数接受 pg.Pool（只读查询）或 pg.PoolClient（runCommand 事务内读写）。
 */
import type pg from 'pg';

export type Db = pg.Pool | pg.PoolClient;

export interface PublicContentRow {
  id: string;
  slug: string;
  section: string;
  title: string;
  summary: string;
  body: string;
  sort_order: number;
  is_published: boolean;
  published_at: Date | null;
  created_by: string;
  updated_by: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface AnnouncementRow {
  id: string;
  audience: string;
  category: string;
  title: string;
  summary: string;
  body: string;
  is_pinned: boolean;
  status: string;
  publish_at: Date | null;
  expire_at: Date | null;
  created_by: string;
  created_by_name?: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface ContactRow {
  id: string;
  name: string;
  department: string;
  phone: string;
  email: string;
  service_hours: string;
  sort_order: number;
  is_active: boolean;
  created_by: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface SupplierProfileRow {
  id: string;
  supplier_id: string;
  display_name: string;
  contact_name: string;
  contact_phone: string;
  contact_email: string;
  business_scope: string;
  service_region: string;
  status: string;
  created_by: string;
  version: number;
  created_at: Date;
  updated_at: Date;
  supplier_code?: string;
  supplier_name?: string;
}

export interface SupplierAccountRow {
  id: string;
  supplier_id: string;
  user_id: string;
  title: string;
  is_active: boolean;
  created_by: string;
  version: number;
  created_at: Date;
  updated_at: Date;
  username?: string;
  display_name?: string;
  profile_id?: string;
  profile_status?: string;
  supplier_code?: string;
  supplier_name?: string;
  supplier_display_name?: string;
  profile_display_name?: string;
}

export interface QualificationRow {
  id: string;
  supplier_id: string;
  cert_type: string;
  cert_no: string;
  issued_on: string;
  expires_at: string;
  remark: string;
  status: string;
  created_by: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface OrderRow {
  id: string;
  supplier_id: string;
  order_no: string;
  title: string;
  amount: string;
  status: string;
  expected_delivery_at: string | null;
  note: string;
  created_by: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface ContractRow {
  id: string;
  supplier_id: string;
  contract_no: string;
  title: string;
  amount: string;
  starts_on: string;
  ends_on: string;
  status: string;
  note: string;
  created_by: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface InvoiceRow {
  id: string;
  supplier_id: string;
  order_id: string | null;
  invoice_no: string;
  amount: string;
  issued_on: string;
  due_on: string;
  status: string;
  note: string;
  created_by: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface MessageRow {
  id: string;
  supplier_id: string;
  parent_id: string | null;
  category: string;
  subject: string;
  body: string;
  sender_type: string;
  sender_user_id: string;
  sender_name?: string;
  status: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface FeedbackRow {
  id: string;
  supplier_id: string;
  category: string;
  subject: string;
  content: string;
  status: string;
  handling_note: string;
  submitted_by: string;
  handled_by: string | null;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface PageFilter {
  readonly limit: number;
  readonly offset: number;
}

export function escapeLike(q: string): string {
  return q.trim().replace(/[\\%_]/g, '\\$&');
}

// ---- 公开门户（只读） ----

export async function listPublishedContents(db: Db, section?: string): Promise<PublicContentRow[]> {
  const params: unknown[] = [];
  let where = `WHERE is_published = true`;
  if (section) {
    params.push(section);
    where += ` AND section = $${params.length}`;
  }
  const res = await db.query<PublicContentRow>(
    `SELECT * FROM portal_public_contents ${where} ORDER BY section, sort_order ASC, id ASC`,
    params,
  );
  return res.rows;
}

export async function findPublishedContentBySlug(db: Db, slug: string): Promise<PublicContentRow | undefined> {
  const res = await db.query<PublicContentRow>(
    `SELECT * FROM portal_public_contents WHERE slug = $1 AND is_published = true`,
    [slug],
  );
  return res.rows[0];
}

export async function findContentById(db: Db, id: string): Promise<PublicContentRow | undefined> {
  const res = await db.query<PublicContentRow>(`SELECT * FROM portal_public_contents WHERE id = $1`, [id]);
  return res.rows[0];
}

export async function findContentBySlug(db: Db, slug: string): Promise<PublicContentRow | undefined> {
  const res = await db.query<PublicContentRow>(`SELECT * FROM portal_public_contents WHERE slug = $1`, [slug]);
  return res.rows[0];
}

export interface ListContentsFilter extends PageFilter {
  readonly section?: string;
  readonly includeUnpublished: boolean;
}

export async function listContentsAdmin(db: Db, f: ListContentsFilter): Promise<{ rows: PublicContentRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (!f.includeUnpublished) where.push('is_published = true');
  if (f.section) {
    params.push(f.section);
    where.push(`section = $${params.length}`);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM portal_public_contents ${clause}`, params);
  const res = await db.query<PublicContentRow>(
    `SELECT * FROM portal_public_contents ${clause} ORDER BY section, sort_order ASC, id ASC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

/** 公开可见公告：published 且在发布窗口内（publish_at 为空或 <= now()；expire_at 为空或 > now()），audience=public。 */
export async function listPublicAnnouncements(db: Db, f: PageFilter & { category?: string; pinnedOnly?: boolean; q?: string }): Promise<{ rows: AnnouncementRow[]; total: number }> {
  const where: string[] = [
    `a.status = 'published'`,
    `a.audience = 'public'`,
    `(a.publish_at IS NULL OR a.publish_at <= now())`,
    `(a.expire_at IS NULL OR a.expire_at > now())`,
  ];
  const params: unknown[] = [];
  if (f.category) {
    params.push(f.category);
    where.push(`a.category = $${params.length}`);
  }
  if (f.pinnedOnly) where.push('a.is_pinned = true');
  if (f.q && f.q.trim() !== '') {
    params.push(`%${escapeLike(f.q)}%`);
    where.push(`(a.title ILIKE $${params.length} OR a.summary ILIKE $${params.length} OR a.body ILIKE $${params.length})`);
  }
  const clause = `WHERE ${where.join(' AND ')}`;
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM portal_announcements a ${clause}`, params);
  const res = await db.query<AnnouncementRow>(
    `SELECT a.*, u.display_name AS created_by_name FROM portal_announcements a JOIN users u ON u.id = a.created_by ${clause}
      ORDER BY a.is_pinned DESC, COALESCE(a.publish_at, a.created_at) DESC, a.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findPublicAnnouncementById(db: Db, id: string): Promise<AnnouncementRow | undefined> {
  const res = await db.query<AnnouncementRow>(
    `SELECT a.*, u.display_name AS created_by_name FROM portal_announcements a JOIN users u ON u.id = a.created_by
      WHERE a.id = $1 AND a.status = 'published' AND a.audience = 'public'
        AND (a.publish_at IS NULL OR a.publish_at <= now()) AND (a.expire_at IS NULL OR a.expire_at > now())`,
    [id],
  );
  return res.rows[0];
}

/** 供应商可见公告：public + supplier 受众；published 且在发布窗口内。 */
export async function listSupplierAnnouncements(db: Db, f: PageFilter): Promise<{ rows: AnnouncementRow[]; total: number }> {
  const where = `WHERE a.status = 'published' AND a.audience IN ('public','supplier')
    AND (a.publish_at IS NULL OR a.publish_at <= now()) AND (a.expire_at IS NULL OR a.expire_at > now())`;
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM portal_announcements a ${where}`);
  const res = await db.query<AnnouncementRow>(
    `SELECT a.*, u.display_name AS created_by_name FROM portal_announcements a JOIN users u ON u.id = a.created_by ${where}
      ORDER BY a.is_pinned DESC, COALESCE(a.publish_at, a.created_at) DESC, a.id DESC LIMIT $1 OFFSET $2`,
    [f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export interface ListAnnouncementsFilter extends PageFilter {
  readonly q?: string;
  readonly audience?: string;
  readonly category?: string;
  readonly status?: string;
  readonly includeUnpublished: boolean;
}

export async function listAnnouncementsAdmin(db: Db, f: ListAnnouncementsFilter): Promise<{ rows: AnnouncementRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, v: unknown): void => {
    params.push(v);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (!f.includeUnpublished) where.push(`a.status <> 'draft'`);
  if (f.audience) add('a.audience = ?', f.audience);
  if (f.category) add('a.category = ?', f.category);
  if (f.status) add('a.status = ?', f.status);
  if (f.q && f.q.trim() !== '') {
    params.push(`%${escapeLike(f.q)}%`);
    where.push(`(a.title ILIKE $${params.length} OR a.summary ILIKE $${params.length} OR a.body ILIKE $${params.length})`);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM portal_announcements a ${clause}`, params);
  const res = await db.query<AnnouncementRow>(
    `SELECT a.*, u.display_name AS created_by_name FROM portal_announcements a JOIN users u ON u.id = a.created_by ${clause}
      ORDER BY a.is_pinned DESC, COALESCE(a.publish_at, a.created_at) DESC, a.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findAnnouncementById(db: Db, id: string): Promise<AnnouncementRow | undefined> {
  const res = await db.query<AnnouncementRow>(
    `SELECT a.*, u.display_name AS created_by_name FROM portal_announcements a JOIN users u ON u.id = a.created_by WHERE a.id = $1`,
    [id],
  );
  return res.rows[0];
}

export async function listActiveContacts(db: Db): Promise<ContactRow[]> {
  const res = await db.query<ContactRow>(`SELECT * FROM portal_contact_channels WHERE is_active = true ORDER BY sort_order ASC, id ASC`);
  return res.rows;
}

export async function listContactsAdmin(db: Db): Promise<ContactRow[]> {
  const res = await db.query<ContactRow>(`SELECT * FROM portal_contact_channels ORDER BY sort_order ASC, id ASC`);
  return res.rows;
}

export async function findContactById(db: Db, id: string): Promise<ContactRow | undefined> {
  const res = await db.query<ContactRow>(`SELECT * FROM portal_contact_channels WHERE id = $1`, [id]);
  return res.rows[0];
}
