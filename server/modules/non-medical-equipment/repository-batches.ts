/**
 * non-medical-equipment 数据访问层（入库批次 non_medical_equipment_intake_batches，NEB-）：
 * 本模块唯一允许出现 SQL 的位置；从 repository.ts 拆出以保持单文件 ≤400 行。
 */
import type pg from 'pg';
import { escapeLike, NME_SELECT, type Db, type EquipmentRow } from './repository.js';

export interface BatchRow {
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
    FROM non_medical_equipment_intake_batches b
    LEFT JOIN suppliers s ON s.id = b.supplier_id
    LEFT JOIN departments d ON d.id = b.department_id
    LEFT JOIN users u ON u.id = b.created_by`;

export interface ListBatchFilter {
  readonly q?: string;
  readonly status?: string;
  readonly supplierId?: string;
  readonly departmentId?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listBatches(db: Db, f: ListBatchFilter): Promise<{ rows: BatchRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown): void => {
    params.push(value);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (f.status !== undefined) add('b.status = ?', f.status);
  if (f.supplierId !== undefined) add('b.supplier_id = ?', f.supplierId);
  if (f.departmentId !== undefined) add('b.department_id = ?', f.departmentId);
  if (f.q !== undefined && f.q.trim() !== '') {
    params.push(`%${escapeLike(f.q)}%`);
    const idx = params.length;
    where.push(`(b.batch_no ILIKE $${idx} OR b.remark ILIKE $${idx})`);
  }
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM non_medical_equipment_intake_batches b ${clause}`, params);
  const res = await db.query<BatchRow>(
    `${BATCH_SELECT} ${clause} ORDER BY b.intake_date DESC, b.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findBatchById(db: Db, id: string): Promise<BatchRow | undefined> {
  const res = await db.query<BatchRow>(`${BATCH_SELECT} WHERE b.id = $1`, [id]);
  return res.rows[0];
}

export async function listBatchEquipment(db: Db, batchId: string): Promise<EquipmentRow[]> {
  const res = await db.query<EquipmentRow>(`${NME_SELECT} WHERE e.intake_batch_id = $1 ORDER BY e.asset_code ASC, e.id ASC`, [batchId]);
  return res.rows;
}

export async function countBatchEquipment(db: Db, batchId: string): Promise<number> {
  const res = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM non_medical_equipment WHERE intake_batch_id = $1`, [batchId]);
  return Number(res.rows[0]?.c ?? 0);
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

export async function insertBatch(client: pg.PoolClient, i: InsertBatchInput): Promise<BatchRow> {
  const res = await client.query<BatchRow>(
    `INSERT INTO non_medical_equipment_intake_batches
       (id, batch_no, supplier_id, department_id, intake_date, remark, created_by, version)
     VALUES ($1, $2, $3, $4, $5::date, $6, $7, 1)
     RETURNING id, batch_no, supplier_id, department_id, intake_date, item_count, total_amount::text AS total_amount, status, remark, created_by, version, created_at, updated_at`,
    [i.id, i.batchNo, i.supplierId, i.departmentId, i.intakeDate, i.remark, i.createdBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertBatch returned no row');
  return row;
}

/** 批量入库聚合：按批次统计设备数与采购金额合计（无金额设备按 0 计，空批次 '0.00'）。 */
export async function aggregateBatchEquipment(db: Db, batchId: string): Promise<{ itemCount: number; totalAmount: string }> {
  const res = await db.query<{ cnt: number; total: string }>(
    `SELECT count(*)::int AS cnt, COALESCE(sum(purchase_amount), 0)::numeric(14, 2)::text AS total
       FROM non_medical_equipment WHERE intake_batch_id = $1`,
    [batchId],
  );
  const row = res.rows[0];
  return { itemCount: Number(row?.cnt ?? 0), totalAmount: String(row?.total ?? '0.00') };
}

/** 批量入库后批次聚合 UPDATE 片段（$3 起：status / item_count / total_amount）。 */
export function batchAggregateFieldsSet(status: string, itemCount: number, totalAmount: string, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `status = $${s}, item_count = $${s + 1}, total_amount = $${s + 2}::numeric`,
    params: [status, itemCount, totalAmount],
  };
}

/** 完成批次：按已挂设备重算 item_count / total_amount 并置 completed（$2=expectedVersion）。 */
export async function completeBatchRow(client: pg.PoolClient, id: string, expectedVersion: number): Promise<number> {
  const res = await client.query<{ version: number }>(
    `UPDATE non_medical_equipment_intake_batches b
        SET item_count = (SELECT count(*)::int FROM non_medical_equipment e WHERE e.intake_batch_id = b.id),
            total_amount = COALESCE((SELECT sum(e.purchase_amount) FROM non_medical_equipment e WHERE e.intake_batch_id = b.id), 0),
            status = 'completed', version = b.version + 1, updated_at = now()
      WHERE b.id = $1 AND b.version = $2
      RETURNING version`,
    [id, expectedVersion],
  );
  const row = res.rows[0];
  if (!row) throw new Error('completeBatchRow version conflict');
  return row.version;
}
