/**
 * terminals 验收入库批次数据访问：terminal_intake_batches（TEB-）。
 * 写函数（insert/update/清空）首参为 pg.PoolClient（runCommand 事务内）；读函数接受 Pool | PoolClient。
 */
import type pg from 'pg';
import { escapeLike, type Db } from './repository-kit.js';

export interface TerminalBatchRow {
  id: string;
  batch_no: string;
  supplier_id: string | null;
  supplier_name?: string | null;
  department_id: string | null;
  department_name?: string | null;
  intake_date: Date | string;
  item_count: number;
  total_amount: string;
  status: string;
  remark: string;
  created_by: string;
  created_by_name?: string | null;
  version: number;
  created_at: Date;
  updated_at: Date;
}

const BATCH_SELECT = `
  SELECT b.id, b.batch_no, b.supplier_id, s.name AS supplier_name, b.department_id, d.name AS department_name,
         b.intake_date, b.item_count, b.total_amount::text AS total_amount, b.status, b.remark,
         b.created_by, u.display_name AS created_by_name, b.version, b.created_at, b.updated_at
    FROM terminal_intake_batches b
    LEFT JOIN suppliers s ON s.id = b.supplier_id
    LEFT JOIN departments d ON d.id = b.department_id
    LEFT JOIN users u ON u.id = b.created_by`;

export interface BatchListFilter {
  readonly q?: string;
  readonly status?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listBatches(db: Db, f: BatchListFilter): Promise<{ rows: TerminalBatchRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown): void => {
    params.push(value);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (f.status !== undefined) add('b.status = ?', f.status);
  if (f.q !== undefined && f.q.trim() !== '') {
    params.push(`%${escapeLike(f.q)}%`);
    const idx = params.length;
    where.push(`(b.batch_no ILIKE $${idx} OR b.remark ILIKE $${idx})`);
  }
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM terminal_intake_batches b ${clause}`, params);
  const res = await db.query<TerminalBatchRow>(
    `${BATCH_SELECT} ${clause} ORDER BY b.intake_date DESC, b.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findBatchById(db: Db, id: string): Promise<TerminalBatchRow | undefined> {
  const res = await db.query<TerminalBatchRow>(`${BATCH_SELECT} WHERE b.id = $1`, [id]);
  return res.rows[0];
}

/** 仅查批次状态（设备挂接批次时校验必须为 draft；事务内读）。 */
export async function findBatchStatusById(db: Db, id: string): Promise<{ id: string; status: string } | undefined> {
  const res = await db.query<{ id: string; status: string }>('SELECT id, status FROM terminal_intake_batches WHERE id = $1', [id]);
  return res.rows[0];
}

export interface InsertBatchInput {
  readonly id: string;
  readonly batchNo: string;
  readonly supplierId: string | null;
  readonly departmentId: string | null;
  readonly intakeDate: string;
  readonly remark: string;
  readonly createdBy: string;
}

export async function insertBatch(client: pg.PoolClient, i: InsertBatchInput): Promise<TerminalBatchRow> {
  const res = await client.query<TerminalBatchRow>(
    `INSERT INTO terminal_intake_batches (id, batch_no, supplier_id, department_id, intake_date, item_count, total_amount, status, remark, created_by, version)
     VALUES ($1, $2, $3, $4, $5::date, 0, 0, 'draft', $6, $7, 1)
     RETURNING id, batch_no, supplier_id, department_id, intake_date, item_count, total_amount::text AS total_amount,
               status, remark, created_by, version, created_at, updated_at`,
    [i.id, i.batchNo, i.supplierId, i.departmentId, i.intakeDate, i.remark, i.createdBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertBatch returned no row');
  return row;
}

/** 重算批次汇总：item_count/total_amount 来自关联设备（total_amount 仅统计非空 purchase_amount）。 */
export async function recomputeBatchTotals(client: pg.PoolClient, batchId: string): Promise<{ itemCount: number; totalAmount: string }> {
  const res = await client.query<{ item_count: number; total_amount: string }>(
    `SELECT count(*)::int AS item_count, COALESCE(sum(purchase_amount), 0)::text AS total_amount
       FROM terminal_devices WHERE intake_batch_id = $1`,
    [batchId],
  );
  return { itemCount: res.rows[0]?.item_count ?? 0, totalAmount: res.rows[0]?.total_amount ?? '0' };
}

/** 批次汇总字段 UPDATE 片段：status/item_count/total_amount（配合 tx.updateWithVersion，$3 起）。 */
export function batchStatusSet(status: string, itemCount: number, totalAmount: string, startIndex = 3): { setSql: string; params: unknown[] } {
  return {
    setSql: `status = $${startIndex}, item_count = $${startIndex + 1}, total_amount = $${startIndex + 2}::numeric`,
    params: [status, itemCount, totalAmount],
  };
}
