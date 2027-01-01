/**
 * fixed-assets 数据访问层（固定资产对账单 finance_fixed_asset_reconciliations）。
 */
import type pg from 'pg';
import type { Db } from './repository-cards.js';

export interface ReconciliationRow {
  id: string;
  title: string;
  period: string;
  status: string;
  ledger_count: number;
  finance_count: number;
  ledger_total: string;
  finance_total: string;
  difference: string;
  note: string;
  created_by: string;
  created_by_name?: string;
  closed_by: string | null;
  closed_by_name?: string | null;
  closed_at: Date | null;
  version: number;
  created_at: Date;
  updated_at: Date;
}

const RECONCILIATION_SELECT = `
  SELECT r.id, r.title, r.period, r.status, r.ledger_count, r.finance_count, r.ledger_total::text AS ledger_total,
         r.finance_total::text AS finance_total, r.difference::text AS difference, r.note, r.created_by,
         cu.display_name AS created_by_name, r.closed_by, clu.display_name AS closed_by_name, r.closed_at,
         r.version, r.created_at, r.updated_at
    FROM finance_fixed_asset_reconciliations r
    JOIN users cu ON cu.id = r.created_by
    LEFT JOIN users clu ON clu.id = r.closed_by`;

function escapeLike(q: string): string {
  return q.trim().replace(/[\\%_]/g, '\\$&');
}

function whereBuilder(): { where: string[]; params: unknown[]; add: (sql: string, value: unknown) => void; like: (sql: string, q: string) => void } {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown): void => {
    params.push(value);
    where.push(sql.replace('?', `$${params.length}`));
  };
  const like = (sql: string, q: string): void => {
    params.push(`%${escapeLike(q)}%`);
    const idx = params.length;
    where.push(sql.replace(/\?/g, `$${idx}`));
  };
  return { where, params, add, like };
}

export interface ListReconciliationsFilter {
  readonly q?: string;
  readonly period?: string;
  readonly status?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listReconciliations(db: Db, f: ListReconciliationsFilter): Promise<{ rows: ReconciliationRow[]; total: number }> {
  const b = whereBuilder();
  if (f.period !== undefined) b.add('r.period = ?', f.period);
  if (f.status !== undefined) b.add('r.status = ?', f.status);
  if (f.q !== undefined && f.q.trim() !== '') b.like('(r.title ILIKE ? OR r.period ILIKE ? OR r.note ILIKE ?)', f.q);
  const clause = b.where.length > 0 ? `WHERE ${b.where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM finance_fixed_asset_reconciliations r ${clause}`, b.params);
  const res = await db.query<ReconciliationRow>(
    `${RECONCILIATION_SELECT} ${clause} ORDER BY r.period DESC, r.updated_at DESC, r.id DESC LIMIT $${b.params.length + 1} OFFSET $${b.params.length + 2}`,
    [...b.params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findReconciliationById(db: Db, id: string): Promise<ReconciliationRow | undefined> {
  const res = await db.query<ReconciliationRow>(`${RECONCILIATION_SELECT} WHERE r.id = $1`, [id]);
  return res.rows[0];
}

export interface InsertReconciliationInput {
  readonly id: string;
  readonly title: string;
  readonly period: string;
  readonly note: string;
  readonly createdBy: string;
}

export async function insertReconciliation(client: pg.PoolClient, i: InsertReconciliationInput): Promise<ReconciliationRow> {
  const res = await client.query<ReconciliationRow>(
    `INSERT INTO finance_fixed_asset_reconciliations (id, title, period, status, note, created_by, version)
     VALUES ($1, $2, $3, 'draft', $4, $5, 1)
     RETURNING id, title, period, status, ledger_count, finance_count, ledger_total::text AS ledger_total,
               finance_total::text AS finance_total, difference::text AS difference, note, created_by, closed_by, closed_at,
               version, created_at, updated_at`,
    [i.id, i.title, i.period, i.note, i.createdBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertReconciliation returned no row');
  return row;
}

export interface ReconciliationComputeFieldsInput {
  readonly status: string;
  readonly ledgerCount: number;
  readonly financeCount: number;
  readonly ledgerTotal: string;
  readonly financeTotal: string;
  readonly difference: string;
}

export function reconciliationComputeFieldsSet(f: ReconciliationComputeFieldsInput, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `status = $${s}, ledger_count = $${s + 1}, finance_count = $${s + 2}, ledger_total = $${s + 3}::numeric,
      finance_total = $${s + 4}::numeric, difference = $${s + 5}::numeric`,
    params: [f.status, f.ledgerCount, f.financeCount, f.ledgerTotal, f.financeTotal, f.difference],
  };
}

export function reconciliationStatusFieldsSet(status: string, startIndex = 3): { setSql: string; params: unknown[] } {
  return { setSql: `status = $${startIndex}`, params: [status] };
}

export function reconciliationCloseFieldsSet(closedBy: string, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return { setSql: `status = 'closed', closed_by = $${s}, closed_at = now()`, params: [closedBy] };
}
