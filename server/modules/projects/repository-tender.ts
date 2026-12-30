/**
 * projects 数据访问层（招标项目 / 投标人登记）：本模块唯一允许出现 SQL 的位置（蓝图 §2.2 硬规则 2）。
 * 招标项目关联项目（project_id FK SET NULL）、关联审批单通过文本 ID 记录（不跨模块查审批表）。
 */
import type pg from 'pg';
import type { Db } from './repository.js';

export interface TenderRow {
  id: string;
  code: string;
  title: string;
  project_id: string | null;
  project_name?: string | null;
  method: string;
  budget: string;
  announcement_date: string | null;
  bid_deadline: string | null;
  bid_opening_date: string | null;
  status: string;
  award_winner_name: string;
  award_amount: string | null;
  award_date: string | null;
  result_note: string;
  description: string;
  created_by: string;
  created_by_name?: string;
  bidder_count?: number;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface BidderRow {
  id: string;
  tender_id: string;
  supplier_name: string;
  quote_amount: string;
  contact_name: string;
  contact_phone: string;
  bid_status: string;
  score: string | null;
  remark: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

const TENDER_SELECT = `
  SELECT t.id, t.code, t.title, t.project_id, p.name AS project_name, t.method, t.budget::text AS budget,
         to_char(t.announcement_date, 'YYYY-MM-DD') AS announcement_date,
         to_char(t.bid_deadline, 'YYYY-MM-DD') AS bid_deadline,
         to_char(t.bid_opening_date, 'YYYY-MM-DD') AS bid_opening_date,
         t.status, t.award_winner_name, t.award_amount::text AS award_amount,
         to_char(t.award_date, 'YYYY-MM-DD') AS award_date, t.result_note, t.description,
         t.created_by, u.display_name AS created_by_name, COALESCE(b.cnt, 0)::int AS bidder_count,
         t.version, t.created_at, t.updated_at
    FROM tenders t
    JOIN users u ON u.id = t.created_by
    LEFT JOIN projects p ON p.id = t.project_id
    LEFT JOIN (SELECT tender_id, count(*)::int AS cnt FROM tender_bidders GROUP BY tender_id) b ON b.tender_id = t.id`;

function escapeLike(q: string): string {
  return q.trim().replace(/[\\%_]/g, '\\$&');
}

export interface ListTendersFilter {
  readonly q?: string;
  readonly method?: string;
  readonly status?: string;
  readonly projectId?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listTenders(db: Db, f: ListTendersFilter): Promise<{ rows: TenderRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown): void => {
    params.push(value);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (f.method !== undefined) add('t.method = ?', f.method);
  if (f.status !== undefined) add('t.status = ?', f.status);
  if (f.projectId !== undefined) add('t.project_id = ?', f.projectId);
  if (f.q !== undefined && f.q.trim() !== '') {
    params.push(`%${escapeLike(f.q)}%`);
    const idx = params.length;
    where.push(`(t.code ILIKE $${idx} OR t.title ILIKE $${idx} OR t.award_winner_name ILIKE $${idx})`);
  }
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM tenders t ${clause}`, params);
  const res = await db.query<TenderRow>(
    `${TENDER_SELECT} ${clause}
      ORDER BY t.updated_at DESC, t.id DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findTenderById(db: Db, id: string): Promise<TenderRow | undefined> {
  const res = await db.query<TenderRow>(`${TENDER_SELECT} WHERE t.id = $1`, [id]);
  return res.rows[0];
}

export async function countTendersByCode(db: Db, code: string, excludeId?: string): Promise<number> {
  const res = excludeId
    ? await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM tenders WHERE code = $1 AND id <> $2`, [code, excludeId])
    : await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM tenders WHERE code = $1`, [code]);
  return Number(res.rows[0]?.c ?? 0);
}

const BIDDER_SELECT = `
  SELECT id, tender_id, supplier_name, quote_amount::text AS quote_amount, contact_name, contact_phone, bid_status,
         score::text AS score, remark, version, created_at, updated_at
    FROM tender_bidders`;

export async function listBidders(db: Db, tenderId: string): Promise<BidderRow[]> {
  const res = await db.query<BidderRow>(`${BIDDER_SELECT} WHERE tender_id = $1 ORDER BY id`, [tenderId]);
  return res.rows;
}

export async function findBidderById(db: Db, tenderId: string, bidderId: string): Promise<BidderRow | undefined> {
  const res = await db.query<BidderRow>(`${BIDDER_SELECT} WHERE tender_id = $1 AND id = $2`, [tenderId, bidderId]);
  return res.rows[0];
}

export async function findBidderBySupplier(db: Db, tenderId: string, supplierName: string, excludeId?: string): Promise<{ id: string } | undefined> {
  const res = excludeId
    ? await db.query<{ id: string }>(`SELECT id FROM tender_bidders WHERE tender_id = $1 AND supplier_name = $2 AND id <> $3`, [tenderId, supplierName, excludeId])
    : await db.query<{ id: string }>(`SELECT id FROM tender_bidders WHERE tender_id = $1 AND supplier_name = $2`, [tenderId, supplierName]);
  return res.rows[0];
}

export interface InsertTenderInput {
  readonly id: string;
  readonly code: string;
  readonly title: string;
  readonly projectId: string | null;
  readonly method: string;
  readonly budget: string;
  readonly announcementDate: string | null;
  readonly bidDeadline: string | null;
  readonly bidOpeningDate: string | null;
  readonly description: string;
  readonly createdBy: string;
}

export async function insertTender(client: pg.PoolClient, i: InsertTenderInput): Promise<TenderRow> {
  const res = await client.query<TenderRow>(
    `INSERT INTO tenders
       (id, code, title, project_id, method, budget, announcement_date, bid_deadline, bid_opening_date, status, description, created_by, version)
     VALUES ($1, $2, $3, $4, $5, $6::numeric, $7::date, $8::date, $9::date, 'planned', $10, $11, 1)
     RETURNING id, code, title, project_id, method, budget::text AS budget, to_char(announcement_date, 'YYYY-MM-DD') AS announcement_date,
               to_char(bid_deadline, 'YYYY-MM-DD') AS bid_deadline, to_char(bid_opening_date, 'YYYY-MM-DD') AS bid_opening_date,
               status, award_winner_name, award_amount::text AS award_amount, to_char(award_date, 'YYYY-MM-DD') AS award_date,
               result_note, description, created_by, version, created_at, updated_at`,
    [i.id, i.code, i.title, i.projectId, i.method, i.budget, i.announcementDate, i.bidDeadline, i.bidOpeningDate, i.description, i.createdBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertTender returned no row');
  return row;
}

export interface TenderFieldsInput {
  readonly code: string;
  readonly title: string;
  readonly projectId: string | null;
  readonly method: string;
  readonly budget: string;
  readonly announcementDate: string | null;
  readonly bidDeadline: string | null;
  readonly bidOpeningDate: string | null;
  readonly description: string;
}

export function tenderFieldsSet(f: TenderFieldsInput, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `code = $${s}, title = $${s + 1}, project_id = $${s + 2}, method = $${s + 3}, budget = $${s + 4}::numeric,
      announcement_date = $${s + 5}::date, bid_deadline = $${s + 6}::date, bid_opening_date = $${s + 7}::date, description = $${s + 8}`,
    params: [f.code, f.title, f.projectId, f.method, f.budget, f.announcementDate, f.bidDeadline, f.bidOpeningDate, f.description],
  };
}

export interface TenderActionFields {
  readonly status: string;
  readonly announcementDate?: string | null;
  readonly bidOpeningDate?: string | null;
  readonly awardWinnerName?: string;
  readonly awardAmount?: string | null;
  readonly awardDate?: string | null;
  readonly resultNote?: string;
}

/** 招标动作 UPDATE 片段：按动作只更新相关列（$1=id、$2=expectedVersion，业务列从 $3 开始）。 */
export function tenderActionFieldsSet(action: string, a: TenderActionFields, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  if (action === 'announce') {
    return { setSql: `status = $${s}, announcement_date = COALESCE(announcement_date, $${s + 1}::date)`, params: [a.status, a.announcementDate ?? null] };
  }
  if (action === 'open_bids') {
    return { setSql: `status = $${s}, bid_opening_date = COALESCE(bid_opening_date, $${s + 1}::date)`, params: [a.status, a.bidOpeningDate ?? null] };
  }
  if (action === 'award') {
    return {
      setSql: `status = $${s}, award_winner_name = $${s + 1}, award_amount = $${s + 2}::numeric, award_date = $${s + 3}::date, result_note = $${s + 4}`,
      params: [a.status, a.awardWinnerName ?? '', a.awardAmount ?? null, a.awardDate ?? null, a.resultNote ?? ''],
    };
  }
  if (action === 'fail' || action === 'cancel') {
    return { setSql: `status = $${s}, result_note = $${s + 1}`, params: [a.status, a.resultNote ?? ''] };
  }
  return { setSql: `status = $${s}`, params: [a.status] };
}

export interface InsertBidderInput {
  readonly id: string;
  readonly tenderId: string;
  readonly supplierName: string;
  readonly quoteAmount: string;
  readonly contactName: string;
  readonly contactPhone: string;
  readonly bidStatus: string;
  readonly score: string | null;
  readonly remark: string;
}

export async function insertBidder(client: pg.PoolClient, i: InsertBidderInput): Promise<BidderRow> {
  const res = await client.query<BidderRow>(
    `INSERT INTO tender_bidders (id, tender_id, supplier_name, quote_amount, contact_name, contact_phone, bid_status, score, remark, version)
     VALUES ($1, $2, $3, $4::numeric, $5, $6, $7, $8::numeric, $9, 1)
     RETURNING id, tender_id, supplier_name, quote_amount::text AS quote_amount, contact_name, contact_phone, bid_status, score::text AS score, remark, version, created_at, updated_at`,
    [i.id, i.tenderId, i.supplierName, i.quoteAmount, i.contactName, i.contactPhone, i.bidStatus, i.score, i.remark],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertBidder returned no row');
  return row;
}

export interface BidderFieldsInput {
  readonly supplierName: string;
  readonly quoteAmount: string;
  readonly contactName: string;
  readonly contactPhone: string;
  readonly bidStatus: string;
  readonly score: string | null;
  readonly remark: string;
}

/** 定标后同步投标人状态：同名中标人 → won，其余未终态（invited/submitted/shortlisted）→ lost；不升投标人 version。 */
export async function markAwardBidders(client: pg.PoolClient, tenderId: string, winnerName: string): Promise<void> {
  await client.query(
    `UPDATE tender_bidders
        SET bid_status = CASE WHEN supplier_name = $2 THEN 'won' ELSE 'lost' END,
            updated_at = now()
      WHERE tender_id = $1 AND bid_status IN ('invited', 'submitted', 'shortlisted')`,
    [tenderId, winnerName],
  );
}

export function bidderFieldsSet(f: BidderFieldsInput, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `supplier_name = $${s}, quote_amount = $${s + 1}::numeric, contact_name = $${s + 2}, contact_phone = $${s + 3},
      bid_status = $${s + 4}, score = $${s + 5}::numeric, remark = $${s + 6}`,
    params: [f.supplierName, f.quoteAmount, f.contactName, f.contactPhone, f.bidStatus, f.score, f.remark],
  };
}
