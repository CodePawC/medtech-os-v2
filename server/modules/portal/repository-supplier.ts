/**
 * portal 供应商协同只读查询（本模块 SQL 仅允许出现在 repository*.ts；routes 不直接 import）。
 * 所有按供应商隔离的查询都要求调用方传入已由服务端解析出的 supplierId。
 */
import type {
  ContractRow,
  Db,
  FeedbackRow,
  InvoiceRow,
  MessageRow,
  OrderRow,
  PageFilter,
  QualificationRow,
  SupplierAccountRow,
  SupplierProfileRow,
} from './repository.js';
import { escapeLike } from './repository.js';

/** 按登录用户解析供应商身份（服务端唯一入口；不信任客户端传入的 supplierId）。 */
export async function findSupplierAccountByUserId(db: Db, userId: string): Promise<SupplierAccountRow | undefined> {
  const res = await db.query<SupplierAccountRow>(
    `SELECT a.id, a.supplier_id, a.user_id, a.title, a.is_active, a.created_by, a.version, a.created_at, a.updated_at,
            u.username, u.display_name,
            p.id AS profile_id, p.status AS profile_status, p.display_name AS supplier_name, p.display_name AS profile_display_name,
            s.code AS supplier_code, s.name AS supplier_display_name
       FROM portal_supplier_accounts a
       JOIN users u ON u.id = a.user_id
       JOIN portal_supplier_profiles p ON p.supplier_id = a.supplier_id
       JOIN suppliers s ON s.id = a.supplier_id
      WHERE a.user_id = $1`,
    [userId],
  );
  const row = res.rows[0];
  if (row && row.supplier_display_name) row.supplier_name = row.supplier_display_name;
  return row;
}

export async function findSupplierAccountById(db: Db, id: string): Promise<SupplierAccountRow | undefined> {
  const res = await db.query<SupplierAccountRow>(
    `SELECT a.*, u.username, u.display_name FROM portal_supplier_accounts a JOIN users u ON u.id = a.user_id WHERE a.id = $1`,
    [id],
  );
  return res.rows[0];
}

export async function listAllQualifications(db: Db, f: PageFilter & { status?: string }): Promise<{ rows: QualificationRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (f.status) {
    params.push(f.status);
    where.push(`status = $${params.length}`);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM portal_supplier_qualifications ${clause}`, params);
  const res = await db.query<QualificationRow>(
    `SELECT * FROM portal_supplier_qualifications ${clause} ORDER BY status ASC, expires_at ASC, id ASC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

/** 即将到期/已过期的有效资质（服务端统一以 Asia/Shanghai 今日为基准计算阈值）。 */
export async function listExpiringQualifications(db: Db, today: string, withinDays: number): Promise<QualificationRow[]> {
  const res = await db.query<QualificationRow>(
    `SELECT * FROM portal_supplier_qualifications
      WHERE status = 'active' AND expires_at <= ($1::date + ($2::int || ' days')::interval)::date
      ORDER BY expires_at ASC, id ASC`,
    [today, withinDays],
  );
  return res.rows;
}

export async function findSupplierProfileBySupplierId(db: Db, supplierId: string): Promise<SupplierProfileRow | undefined> {
  const res = await db.query<SupplierProfileRow>(
    `SELECT p.*, s.code AS supplier_code, s.name AS supplier_name
       FROM portal_supplier_profiles p JOIN suppliers s ON s.id = p.supplier_id WHERE p.supplier_id = $1`,
    [supplierId],
  );
  return res.rows[0];
}

/** 内部供应商主键（SUP-…）按 id 查找；不存在或已停用返回 undefined。 */
export async function findActiveSupplierById(db: Db, supplierId: string): Promise<{ id: string; code: string; name: string; is_active: boolean } | undefined> {
  const res = await db.query<{ id: string; code: string; name: string; is_active: boolean }>(
    `SELECT id, code, name, is_active FROM suppliers WHERE id = $1`,
    [supplierId],
  );
  const row = res.rows[0];
  return row && row.is_active ? row : undefined;
}

export async function countSupplierOrders(db: Db, supplierId: string): Promise<number> {
  const res = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM portal_orders WHERE supplier_id = $1`, [supplierId]);
  return Number(res.rows[0]?.c ?? 0);
}

export async function countSupplierContracts(db: Db, supplierId: string): Promise<number> {
  const res = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM portal_contracts WHERE supplier_id = $1`, [supplierId]);
  return Number(res.rows[0]?.c ?? 0);
}

export async function countSupplierInvoices(db: Db, supplierId: string): Promise<number> {
  const res = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM portal_invoices WHERE supplier_id = $1`, [supplierId]);
  return Number(res.rows[0]?.c ?? 0);
}

export async function countSupplierMessages(db: Db, supplierId: string): Promise<number> {
  const res = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM portal_messages WHERE supplier_id = $1 AND parent_id IS NULL`, [supplierId]);
  return Number(res.rows[0]?.c ?? 0);
}

export async function countSupplierFeedback(db: Db, supplierId: string): Promise<number> {
  const res = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM portal_feedback WHERE supplier_id = $1`, [supplierId]);
  return Number(res.rows[0]?.c ?? 0);
}

export async function listAllSupplierAccounts(db: Db, supplierId: string): Promise<SupplierAccountRow[]> {
  const res = await db.query<SupplierAccountRow>(
    `SELECT a.*, u.username, u.display_name FROM portal_supplier_accounts a JOIN users u ON u.id = a.user_id WHERE a.supplier_id = $1 ORDER BY a.created_at ASC, a.id ASC`,
    [supplierId],
  );
  return res.rows;
}

export async function findSupplierProfileById(db: Db, id: string): Promise<SupplierProfileRow | undefined> {
  const res = await db.query<SupplierProfileRow>(
    `SELECT p.*, s.code AS supplier_code, s.name AS supplier_name
       FROM portal_supplier_profiles p JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = $1`,
    [id],
  );
  return res.rows[0];
}

export async function listSupplierProfiles(db: Db, f: PageFilter & { status?: string; q?: string }): Promise<{ rows: SupplierProfileRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (f.status) {
    params.push(f.status);
    where.push(`p.status = $${params.length}`);
  }
  if (f.q && f.q.trim() !== '') {
    params.push(`%${escapeLike(f.q)}%`);
    where.push(`(p.display_name ILIKE $${params.length} OR s.name ILIKE $${params.length} OR s.code ILIKE $${params.length})`);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM portal_supplier_profiles p JOIN suppliers s ON s.id = p.supplier_id ${clause}`, params);
  const res = await db.query<SupplierProfileRow>(
    `SELECT p.*, s.code AS supplier_code, s.name AS supplier_name
       FROM portal_supplier_profiles p JOIN suppliers s ON s.id = p.supplier_id ${clause}
      ORDER BY p.status ASC, p.display_name ASC, p.id ASC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function listSupplierAccounts(db: Db, f: PageFilter & { supplierId?: string }): Promise<{ rows: SupplierAccountRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (f.supplierId) {
    params.push(f.supplierId);
    where.push(`a.supplier_id = $${params.length}`);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM portal_supplier_accounts a ${clause}`, params);
  const res = await db.query<SupplierAccountRow>(
    `SELECT a.*, u.username, u.display_name FROM portal_supplier_accounts a JOIN users u ON u.id = a.user_id ${clause}
      ORDER BY a.created_at ASC, a.id ASC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findUserByUsername(db: Db, username: string): Promise<{ id: string; username: string; display_name: string; is_active: boolean } | undefined> {
  const res = await db.query<{ id: string; username: string; display_name: string; is_active: boolean }>(
    `SELECT id, username, display_name, is_active FROM users WHERE username = $1`,
    [username],
  );
  return res.rows[0];
}

export async function findSupplierByCode(db: Db, code: string): Promise<{ id: string; code: string; name: string; is_active: boolean } | undefined> {
  const res = await db.query<{ id: string; code: string; name: string; is_active: boolean }>(
    `SELECT id, code, name, is_active FROM suppliers WHERE code = $1`,
    [code],
  );
  return res.rows[0];
}

export async function countActiveAccounts(db: Db, supplierId: string): Promise<number> {
  const res = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM portal_supplier_accounts WHERE supplier_id = $1 AND is_active = true`, [supplierId]);
  return Number(res.rows[0]?.c ?? 0);
}

export async function listQualifications(db: Db, supplierId: string): Promise<QualificationRow[]> {
  const res = await db.query<QualificationRow>(
    `SELECT * FROM portal_supplier_qualifications WHERE supplier_id = $1 ORDER BY status ASC, expires_at ASC, id ASC`,
    [supplierId],
  );
  return res.rows;
}

export async function findQualificationById(db: Db, id: string): Promise<QualificationRow | undefined> {
  const res = await db.query<QualificationRow>(`SELECT * FROM portal_supplier_qualifications WHERE id = $1`, [id]);
  return res.rows[0];
}

export async function listOrders(db: Db, f: PageFilter & { supplierId?: string; status?: string; q?: string }): Promise<{ rows: OrderRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (f.supplierId) {
    params.push(f.supplierId);
    where.push(`supplier_id = $${params.length}`);
  }
  if (f.status) {
    params.push(f.status);
    where.push(`status = $${params.length}`);
  }
  if (f.q && f.q.trim() !== '') {
    params.push(`%${escapeLike(f.q)}%`);
    where.push(`(title ILIKE $${params.length} OR order_no ILIKE $${params.length})`);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM portal_orders ${clause}`, params);
  const res = await db.query<OrderRow>(
    `SELECT * FROM portal_orders ${clause} ORDER BY created_at DESC, id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findOrderById(db: Db, id: string): Promise<OrderRow | undefined> {
  const res = await db.query<OrderRow>(`SELECT * FROM portal_orders WHERE id = $1`, [id]);
  return res.rows[0];
}

export async function listContracts(db: Db, f: PageFilter & { supplierId?: string; status?: string; q?: string }): Promise<{ rows: ContractRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (f.supplierId) {
    params.push(f.supplierId);
    where.push(`supplier_id = $${params.length}`);
  }
  if (f.status) {
    params.push(f.status);
    where.push(`status = $${params.length}`);
  }
  if (f.q && f.q.trim() !== '') {
    params.push(`%${escapeLike(f.q)}%`);
    where.push(`(title ILIKE $${params.length} OR contract_no ILIKE $${params.length})`);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM portal_contracts ${clause}`, params);
  const res = await db.query<ContractRow>(
    `SELECT * FROM portal_contracts ${clause} ORDER BY ends_on DESC, id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findContractById(db: Db, id: string): Promise<ContractRow | undefined> {
  const res = await db.query<ContractRow>(`SELECT * FROM portal_contracts WHERE id = $1`, [id]);
  return res.rows[0];
}

export async function listInvoices(db: Db, f: PageFilter & { supplierId?: string; status?: string; q?: string }): Promise<{ rows: InvoiceRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (f.supplierId) {
    params.push(f.supplierId);
    where.push(`supplier_id = $${params.length}`);
  }
  if (f.status) {
    params.push(f.status);
    where.push(`status = $${params.length}`);
  }
  if (f.q && f.q.trim() !== '') {
    params.push(`%${escapeLike(f.q)}%`);
    where.push(`(invoice_no ILIKE $${params.length} OR note ILIKE $${params.length})`);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM portal_invoices ${clause}`, params);
  const res = await db.query<InvoiceRow>(
    `SELECT * FROM portal_invoices ${clause} ORDER BY issued_on DESC, id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findInvoiceById(db: Db, id: string): Promise<InvoiceRow | undefined> {
  const res = await db.query<InvoiceRow>(`SELECT * FROM portal_invoices WHERE id = $1`, [id]);
  return res.rows[0];
}

export async function listMessages(db: Db, f: PageFilter & { supplierId?: string; parentId?: string | null; rootsOnly?: boolean }): Promise<{ rows: MessageRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (f.supplierId) {
    params.push(f.supplierId);
    where.push(`m.supplier_id = $${params.length}`);
  }
  if (f.parentId) {
    params.push(f.parentId);
    where.push(`m.parent_id = $${params.length}`);
  } else if (f.rootsOnly) {
    where.push('m.parent_id IS NULL');
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM portal_messages m ${clause}`, params);
  const res = await db.query<MessageRow>(
    `SELECT m.*, u.display_name AS sender_name FROM portal_messages m JOIN users u ON u.id = m.sender_user_id ${clause}
      ORDER BY m.created_at DESC, m.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findMessageById(db: Db, id: string): Promise<MessageRow | undefined> {
  const res = await db.query<MessageRow>(
    `SELECT m.*, u.display_name AS sender_name FROM portal_messages m JOIN users u ON u.id = m.sender_user_id WHERE m.id = $1`,
    [id],
  );
  return res.rows[0];
}

export async function listFeedback(db: Db, f: PageFilter & { supplierId?: string; status?: string }): Promise<{ rows: FeedbackRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (f.supplierId) {
    params.push(f.supplierId);
    where.push(`supplier_id = $${params.length}`);
  }
  if (f.status) {
    params.push(f.status);
    where.push(`status = $${params.length}`);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM portal_feedback ${clause}`, params);
  const res = await db.query<FeedbackRow>(
    `SELECT * FROM portal_feedback ${clause} ORDER BY created_at DESC, id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findFeedbackById(db: Db, id: string): Promise<FeedbackRow | undefined> {
  const res = await db.query<FeedbackRow>(`SELECT * FROM portal_feedback WHERE id = $1`, [id]);
  return res.rows[0];
}
