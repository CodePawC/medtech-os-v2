/**
 * equipment 入库批次数据访问层（SQL 仅在本模块 repository*.ts）：
 * medical_equipment_intake_batches（MEB-，0016）+ 批次聚合/选项查询。
 */
import type pg from 'pg';
import { batchStatusLabelOf } from './batch-shared.js';
import type { Db } from './repository.js';

export interface BatchRow {
  id: string;
  batch_no: string;
  supplier_id: string | null;
  supplier_name?: string | null;
  department_id: string | null;
  department_name?: string | null;
  intake_date: string;
  item_count: number;
  total_amount: string;
  status: string;
  remark: string;
  created_by: string;
  created_by_name?: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

const BATCH_SELECT = `
  SELECT b.id, b.batch_no, b.supplier_id, s.name AS supplier_name, b.department_id, d.name AS department_name,
         to_char(b.intake_date, 'YYYY-MM-DD') AS intake_date, b.item_count, b.total_amount::text AS total_amount,
         b.status, b.remark, b.created_by, u.display_name AS created_by_name, b.version, b.created_at, b.updated_at
    FROM medical_equipment_intake_batches b
    JOIN users u ON u.id = b.created_by
    LEFT JOIN suppliers s ON s.id = b.supplier_id
    LEFT JOIN departments d ON d.id = b.department_id`;

function escapeLike(q: string): string {
  return q.trim().replace(/[\\%_]/g, '\\$&');
}

// ---- 读 ----

export interface ListBatchesFilter {
  readonly q?: string;
  readonly status?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listBatches(db: Db, f: ListBatchesFilter): Promise<{ rows: BatchRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (f.status !== undefined) {
    params.push(f.status);
    where.push(`b.status = $${params.length}`);
  }
  if (f.q !== undefined && f.q.trim() !== '') {
    params.push(`%${escapeLike(f.q)}%`);
    const idx = params.length;
    where.push(`(b.batch_no ILIKE $${idx} OR b.remark ILIKE $${idx} OR s.name ILIKE $${idx} OR d.name ILIKE $${idx})`);
  }
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(
    `SELECT count(*)::text AS c
       FROM medical_equipment_intake_batches b
       LEFT JOIN suppliers s ON s.id = b.supplier_id
       LEFT JOIN departments d ON d.id = b.department_id
     ${clause}`,
    params,
  );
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

export async function countBatchesByBatchNo(db: Db, batchNo: string, excludeId?: string): Promise<number> {
  const res = excludeId
    ? await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM medical_equipment_intake_batches WHERE batch_no = $1 AND id <> $2`, [batchNo, excludeId])
    : await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM medical_equipment_intake_batches WHERE batch_no = $1`, [batchNo]);
  return Number(res.rows[0]?.c ?? 0);
}

/** 批次已关联设备数（用于取消校验 / 列表展示）。 */
export async function countEquipmentByBatchId(db: Db, batchId: string): Promise<number> {
  const res = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM medical_equipment WHERE intake_batch_id = $1`, [batchId]);
  return Number(res.rows[0]?.c ?? 0);
}

/** 批次聚合：关联设备数 + 采购金额合计（字符串，空批为 0.00）。 */
export async function aggregateBatchEquipment(db: Db, batchId: string): Promise<{ itemCount: number; totalAmount: string }> {
  const res = await db.query<{ cnt: number; total: string }>(
    `SELECT count(*)::int AS cnt, COALESCE(sum(purchase_amount), 0)::numeric(14, 2)::text AS total
       FROM medical_equipment WHERE intake_batch_id = $1`,
    [batchId],
  );
  const row = res.rows[0];
  return { itemCount: Number(row?.cnt ?? 0), totalAmount: String(row?.total ?? '0.00') };
}

/** 批次选项（草稿批次，供设备表单/新建表单下拉；按入库日期倒序）。 */
export async function listDraftBatchOptions(db: Db): Promise<{ id: string; name: string }[]> {
  const res = await db.query<{ id: string; batch_no: string }>(
    `SELECT id, batch_no FROM medical_equipment_intake_batches WHERE status = 'draft' ORDER BY intake_date DESC, id DESC LIMIT 200`,
  );
  return res.rows.map((r) => ({ id: r.id, name: r.batch_no }));
}

/** 批次下拉选项（全部状态，供设备列表筛选；名称附状态以便区分已归档批次）。 */
export async function listBatchOptions(db: Db): Promise<{ id: string; name: string }[]> {
  const res = await db.query<{ id: string; batch_no: string; status: string }>(
    `SELECT id, batch_no, status FROM medical_equipment_intake_batches ORDER BY intake_date DESC, id DESC LIMIT 200`,
  );
  return res.rows.map((r) => ({ id: r.id, name: `${r.batch_no}（${batchStatusLabelOf(r.status)}）` }));
}

// ---- 写（runCommand 事务内） ----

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
  const res = await client.query<{ id: string }>(
    `INSERT INTO medical_equipment_intake_batches
       (id, batch_no, supplier_id, department_id, intake_date, item_count, total_amount, status, remark, created_by, version)
     VALUES ($1, $2, $3, $4, $5::date, 0, 0, 'draft', $6, $7, 1)
     RETURNING id`,
    [i.id, i.batchNo, i.supplierId, i.departmentId, i.intakeDate, i.remark, i.createdBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertBatch returned no row');
  return { id: row.id } as BatchRow;
}

/** 事务内锁定批次行（batch 行 status 校验用；SELECT * ... FOR UPDATE）。 */
export async function findBatchRowForUpdate(client: pg.PoolClient, batchId: string): Promise<BatchRow | undefined> {
  const res = await client.query<BatchRow>(`SELECT * FROM medical_equipment_intake_batches WHERE id = $1 FOR UPDATE`, [batchId]);
  return res.rows[0];
}

/** 批次状态 + 聚合字段 UPDATE 片段（$1=id、$2=expectedVersion，业务列从 $3 开始）。 */
export function batchAggregateFieldsSet(status: string, itemCount: number, totalAmount: string, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `status = $${s}, item_count = $${s + 1}, total_amount = $${s + 2}::numeric`,
    params: [status, itemCount, totalAmount],
  };
}

/** 仅状态 UPDATE 片段（取消时保留已有 item_count/total_amount）。 */
export function batchStatusFieldsSet(status: string, startIndex = 3): { setSql: string; params: unknown[] } {
  return { setSql: `status = $${startIndex}`, params: [status] };
}
