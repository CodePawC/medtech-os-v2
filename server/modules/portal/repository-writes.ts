/**
 * portal 写操作 SQL 片段（runCommand 事务内使用）：仅 INSERT 与 UPDATE 字段片段，全部参数化。
 * 状态流转在 commands.ts 校验后，通过 fieldsSet 片段配合 tx.updateWithVersion 写入（乐观锁）。
 */
import type pg from 'pg';
import type {
  AnnouncementRow,
  ContactRow,
  ContractRow,
  FeedbackRow,
  InvoiceRow,
  MessageRow,
  OrderRow,
  PublicContentRow,
  QualificationRow,
  SupplierAccountRow,
  SupplierProfileRow,
} from './repository.js';

export async function insertContent(client: pg.PoolClient, i: {
  id: string; slug: string; section: string; title: string; summary: string; body: string; sortOrder: number; createdBy: string;
}): Promise<PublicContentRow> {
  const res = await client.query<PublicContentRow>(
    `INSERT INTO portal_public_contents (id, slug, section, title, summary, body, sort_order, is_published, created_by, updated_by, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, false, $8, $8, 1) RETURNING *`,
    [i.id, i.slug, i.section, i.title, i.summary, i.body, i.sortOrder, i.createdBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertContent returned no row');
  return row;
}

export function contentFieldsSet(f: {
  slug: string; section: string; title: string; summary: string; body: string; sortOrder: number;
}, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `slug = $${s}, section = $${s + 1}, title = $${s + 2}, summary = $${s + 3}, body = $${s + 4}, sort_order = $${s + 5}`,
    params: [f.slug, f.section, f.title, f.summary, f.body, f.sortOrder],
  };
}

export function contentPublishFieldsSet(nowIso: string, startIndex = 3): { setSql: string; params: unknown[] } {
  return {
    setSql: `is_published = true, published_at = COALESCE(published_at, $${startIndex}::timestamptz)`,
    params: [nowIso],
  };
}

export async function insertAnnouncement(client: pg.PoolClient, i: {
  id: string; audience: string; category: string; title: string; summary: string; body: string; isPinned: boolean;
  publishAt: string | null; expireAt: string | null; createdBy: string;
}): Promise<AnnouncementRow> {
  const res = await client.query<AnnouncementRow>(
    `INSERT INTO portal_announcements (id, audience, category, title, summary, body, is_pinned, status, publish_at, expire_at, created_by, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'draft', $8::timestamptz, $9::timestamptz, $10, 1) RETURNING *`,
    [i.id, i.audience, i.category, i.title, i.summary, i.body, i.isPinned, i.publishAt, i.expireAt, i.createdBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertAnnouncement returned no row');
  return row;
}

export function announcementFieldsSet(f: {
  audience: string; category: string; title: string; summary: string; body: string; isPinned: boolean; publishAt: string | null; expireAt: string | null;
}, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `audience = $${s}, category = $${s + 1}, title = $${s + 2}, summary = $${s + 3}, body = $${s + 4}, is_pinned = $${s + 5},
      publish_at = $${s + 6}::timestamptz, expire_at = $${s + 7}::timestamptz`,
    params: [f.audience, f.category, f.title, f.summary, f.body, f.isPinned, f.publishAt, f.expireAt],
  };
}

export function publishAnnouncementFieldsSet(nowIso: string, startIndex = 3): { setSql: string; params: unknown[] } {
  return { setSql: `status = 'published', publish_at = COALESCE(publish_at, $${startIndex}::timestamptz)`, params: [nowIso] };
}

export async function insertContact(client: pg.PoolClient, i: {
  id: string; name: string; department: string; phone: string; email: string; serviceHours: string; sortOrder: number; createdBy: string;
}): Promise<ContactRow> {
  const res = await client.query<ContactRow>(
    `INSERT INTO portal_contact_channels (id, name, department, phone, email, service_hours, sort_order, is_active, created_by, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, true, $8, 1) RETURNING *`,
    [i.id, i.name, i.department, i.phone, i.email, i.serviceHours, i.sortOrder, i.createdBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertContact returned no row');
  return row;
}

export async function insertSupplierProfile(client: pg.PoolClient, i: {
  id: string; supplierId: string; displayName: string; contactName: string; contactPhone: string; contactEmail: string;
  businessScope: string; serviceRegion: string; createdBy: string;
}): Promise<SupplierProfileRow> {
  const res = await client.query<SupplierProfileRow>(
    `INSERT INTO portal_supplier_profiles (id, supplier_id, display_name, contact_name, contact_phone, contact_email, business_scope, service_region, status, created_by, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active', $9, 1) RETURNING *`,
    [i.id, i.supplierId, i.displayName, i.contactName, i.contactPhone, i.contactEmail, i.businessScope, i.serviceRegion, i.createdBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertSupplierProfile returned no row');
  return row;
}

export async function insertSupplierAccount(client: pg.PoolClient, i: {
  id: string; supplierId: string; userId: string; title: string; createdBy: string;
}): Promise<SupplierAccountRow> {
  // 幂等/并发安全：先插入占位行（user_id 唯一），已存在则直接返回既有绑定（service 层已校验归属与状态）
  await client.query(
    `INSERT INTO portal_supplier_accounts (id, supplier_id, user_id, title, is_active, created_by, version)
     VALUES ($1, $2, $3, $4, true, $5, 1) ON CONFLICT (user_id) DO NOTHING`,
    [i.id, i.supplierId, i.userId, i.title, i.createdBy],
  );
  const res = await client.query<SupplierAccountRow>(
    `SELECT * FROM portal_supplier_accounts WHERE user_id = $1`,
    [i.userId],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertSupplierAccount returned no row');
  return row;
}

export async function insertQualification(client: pg.PoolClient, i: {
  id: string; supplierId: string; certType: string; certNo: string; issuedOn: string; expiresAt: string; remark: string; createdBy: string;
}): Promise<QualificationRow> {
  const res = await client.query<QualificationRow>(
    `INSERT INTO portal_supplier_qualifications (id, supplier_id, cert_type, cert_no, issued_on, expires_at, remark, status, created_by, version)
     VALUES ($1, $2, $3, $4, $5::date, $6::date, $7, 'active', $8, 1) RETURNING *`,
    [i.id, i.supplierId, i.certType, i.certNo, i.issuedOn, i.expiresAt, i.remark, i.createdBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertQualification returned no row');
  return row;
}

export async function insertOrder(client: pg.PoolClient, i: {
  id: string; supplierId: string; orderNo: string; title: string; amount: string; expectedDeliveryAt: string | null; note: string; createdBy: string;
}): Promise<OrderRow> {
  const res = await client.query<OrderRow>(
    `INSERT INTO portal_orders (id, supplier_id, order_no, title, amount, status, expected_delivery_at, note, created_by, version)
     VALUES ($1, $2, $3, $4, $5::numeric, 'pending', $6::date, $7, $8, 1) RETURNING *`,
    [i.id, i.supplierId, i.orderNo, i.title, i.amount, i.expectedDeliveryAt, i.note, i.createdBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertOrder returned no row');
  return row;
}

export async function insertContract(client: pg.PoolClient, i: {
  id: string; supplierId: string; contractNo: string; title: string; amount: string; startsOn: string; endsOn: string; note: string; createdBy: string;
}): Promise<ContractRow> {
  const res = await client.query<ContractRow>(
    `INSERT INTO portal_contracts (id, supplier_id, contract_no, title, amount, starts_on, ends_on, status, note, created_by, version)
     VALUES ($1, $2, $3, $4, $5::numeric, $6::date, $7::date, 'draft', $8, $9, 1) RETURNING *`,
    [i.id, i.supplierId, i.contractNo, i.title, i.amount, i.startsOn, i.endsOn, i.note, i.createdBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertContract returned no row');
  return row;
}

export async function insertInvoice(client: pg.PoolClient, i: {
  id: string; supplierId: string; orderId: string | null; invoiceNo: string; amount: string; issuedOn: string; dueOn: string; note: string; createdBy: string;
}): Promise<InvoiceRow> {
  const res = await client.query<InvoiceRow>(
    `INSERT INTO portal_invoices (id, supplier_id, order_id, invoice_no, amount, issued_on, due_on, status, note, created_by, version)
     VALUES ($1, $2, $3, $4, $5::numeric, $6::date, $7::date, 'submitted', $8, $9, 1) RETURNING *`,
    [i.id, i.supplierId, i.orderId, i.invoiceNo, i.amount, i.issuedOn, i.dueOn, i.note, i.createdBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertInvoice returned no row');
  return row;
}

export async function insertMessage(client: pg.PoolClient, i: {
  id: string; supplierId: string; parentId: string | null; category: string; subject: string; body: string; senderType: string; senderUserId: string;
}): Promise<MessageRow> {
  const res = await client.query<MessageRow>(
    `INSERT INTO portal_messages (id, supplier_id, parent_id, category, subject, body, sender_type, sender_user_id, status, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'open', 1) RETURNING *`,
    [i.id, i.supplierId, i.parentId, i.category, i.subject, i.body, i.senderType, i.senderUserId],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertMessage returned no row');
  return row;
}

export async function insertFeedback(client: pg.PoolClient, i: {
  id: string; supplierId: string; category: string; subject: string; content: string; submittedBy: string;
}): Promise<FeedbackRow> {
  const res = await client.query<FeedbackRow>(
    `INSERT INTO portal_feedback (id, supplier_id, category, subject, content, status, handling_note, submitted_by, version)
     VALUES ($1, $2, $3, $4, $5, 'open', '', $6, 1) RETURNING *`,
    [i.id, i.supplierId, i.category, i.subject, i.content, i.submittedBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertFeedback returned no row');
  return row;
}

/** 简单状态字段片段：status = $3（配合 tx.updateWithVersion）。 */
export function statusFieldsSet(status: string, startIndex = 3): { setSql: string; params: unknown[] } {
  return { setSql: `status = $${startIndex}`, params: [status] };
}

/** 留言状态与主题状态联动：主题行 status 更新片段。 */
export function messageStatusFieldsSet(status: string, startIndex = 3): { setSql: string; params: unknown[] } {
  return { setSql: `status = $${startIndex}`, params: [status] };
}

/** 反馈处理片段：status + handling_note + handled_by。 */
export function feedbackHandleFieldsSet(f: { status: string; handlingNote: string; handledBy: string }, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `status = $${s}, handling_note = $${s + 1}, handled_by = $${s + 2}`,
    params: [f.status, f.handlingNote, f.handledBy],
  };
}

/** 供应商档案状态片段：status = $3（active|suspended）。 */
export function supplierProfileStatusFieldsSet(status: string, startIndex = 3): { setSql: string; params: unknown[] } {
  return { setSql: `status = $${startIndex}`, params: [status] };
}
