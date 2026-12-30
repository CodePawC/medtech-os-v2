/**
 * lifecycle 数据访问层（三）：备件目录、库存与出入库流水。
 * 公共 Where/paged/ListResult 见 repository.ts。
 */
import type pg from 'pg';
import { paged, Where, type Db, type ListResult } from './repository.js';

export interface SparePartRow {
  id: string;
  code: string;
  name: string;
  specification: string;
  unit: string;
  category: string;
  safety_stock: number;
  unit_price: string;
  status: string;
  note: string;
  created_by: string;
  version: number;
  created_at: Date;
  updated_at: Date;
  quantity?: number;
  location?: string;
  stock_version?: number;
}

export interface StockRow {
  part_id: string;
  quantity: number;
  location: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface MovementRow {
  id: string;
  part_id: string;
  part_name?: string;
  movement_type: string;
  quantity: number;
  stock_before: number;
  stock_after: number;
  ref_type: string;
  ref_id: string;
  remark: string;
  operator_id: string;
  operator_name: string;
  created_at: Date;
  updated_at: Date;
}

const PART_FROM = 'FROM lifecycle_spare_parts sp LEFT JOIN lifecycle_spare_part_stock st ON st.part_id = sp.id';
const PART_SELECT = `SELECT sp.id, sp.code, sp.name, sp.specification, sp.unit, sp.category, sp.safety_stock, sp.unit_price,
  sp.status, sp.note, sp.created_by, sp.version, sp.created_at, sp.updated_at,
  COALESCE(st.quantity, 0) AS quantity, COALESCE(st.location, '') AS location, COALESCE(st.version, 1) AS stock_version
  ${PART_FROM}`;

export interface SparePartFilter {
  readonly q?: string;
  readonly status?: string;
  readonly lowStock?: boolean;
  readonly limit: number;
  readonly offset: number;
}

export async function listSpareParts(db: Db, f: SparePartFilter): Promise<ListResult<SparePartRow>> {
  const w = new Where()
    .eq('sp.status', f.status)
    .like(['sp.id', 'sp.code', 'sp.name', 'sp.specification', 'sp.category', 'st.location'], f.q);
  if (f.lowStock === true) w.parts.push('COALESCE(st.quantity, 0) <= sp.safety_stock');
  else if (f.lowStock === false) w.parts.push('COALESCE(st.quantity, 0) > sp.safety_stock');
  return paged<SparePartRow>(db, PART_FROM, PART_SELECT, w, 'sp.updated_at DESC, sp.id DESC', f.limit, f.offset);
}

export async function findSparePartById(db: Db, id: string): Promise<SparePartRow | undefined> {
  const res = await db.query<SparePartRow>(`${PART_SELECT} WHERE sp.id = $1`, [id]);
  return res.rows[0];
}

export interface SparePartInput {
  readonly code: string;
  readonly name: string;
  readonly specification: string;
  readonly unit: string;
  readonly category: string;
  readonly safetyStock: number;
  readonly unitPrice: string;
  readonly status: string;
  readonly note: string;
  readonly location: string;
}

export async function insertSparePart(client: pg.PoolClient, i: SparePartInput & { id: string; createdBy: string }): Promise<void> {
  await client.query(
    `INSERT INTO lifecycle_spare_parts
       (id, code, name, specification, unit, category, safety_stock, unit_price, status, note, created_by, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::numeric, $9, $10, $11, 1)`,
    [i.id, i.code, i.name, i.specification, i.unit, i.category, i.safetyStock, i.unitPrice, i.status, i.note, i.createdBy],
  );
  await client.query(`INSERT INTO lifecycle_spare_part_stock (part_id, quantity, location, version) VALUES ($1, 0, $2, 1)`, [i.id, i.location]);
}

export function sparePartFieldsSet(f: Omit<SparePartInput, 'location'>, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql:
      `code = $${s}, name = $${s + 1}, specification = $${s + 2}, unit = $${s + 3}, category = $${s + 4}, ` +
      `safety_stock = $${s + 5}, unit_price = $${s + 6}::numeric, status = $${s + 7}, note = $${s + 8}`,
    params: [f.code, f.name, f.specification, f.unit, f.category, f.safetyStock, f.unitPrice, f.status, f.note],
  };
}

export async function updateStockLocation(client: pg.PoolClient, partId: string, location: string): Promise<void> {
  await client.query(`UPDATE lifecycle_spare_part_stock SET location = $1, updated_at = now() WHERE part_id = $2`, [location, partId]);
}

export async function lockStock(client: pg.PoolClient, partId: string): Promise<StockRow | undefined> {
  const res = await client.query<StockRow>(`SELECT * FROM lifecycle_spare_part_stock WHERE part_id = $1 FOR UPDATE`, [partId]);
  return res.rows[0];
}

export async function updateStockQuantity(client: pg.PoolClient, partId: string, expectedVersion: number, quantity: number): Promise<number> {
  const res = await client.query<{ version: number }>(
    `UPDATE lifecycle_spare_part_stock SET quantity = $1, version = version + 1, updated_at = now()
      WHERE part_id = $2 AND version = $3 RETURNING version`,
    [quantity, partId, expectedVersion],
  );
  const row = res.rows[0];
  if (!row) throw new Error('stock_version_conflict');
  return row.version;
}

export interface MovementInput {
  readonly partId: string;
  readonly movementType: string;
  readonly quantity: number;
  readonly stockBefore: number;
  readonly stockAfter: number;
  readonly refType: string;
  readonly refId: string;
  readonly remark: string;
  readonly operatorId: string;
  readonly operatorName: string;
}

export async function insertMovement(client: pg.PoolClient, i: MovementInput): Promise<string> {
  const res = await client.query<{ id: string }>(
    `INSERT INTO lifecycle_spare_part_movements
       (part_id, movement_type, quantity, stock_before, stock_after, ref_type, ref_id, remark, operator_id, operator_name)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id::text AS id`,
    [i.partId, i.movementType, i.quantity, i.stockBefore, i.stockAfter, i.refType, i.refId, i.remark, i.operatorId, i.operatorName],
  );
  return res.rows[0]?.id ?? '';
}

const MOVEMENT_FROM = 'FROM lifecycle_spare_part_movements mv JOIN lifecycle_spare_parts sp ON sp.id = mv.part_id';
const MOVEMENT_SELECT = `SELECT mv.id::text AS id, mv.part_id, sp.name AS part_name, mv.movement_type, mv.quantity,
  mv.stock_before, mv.stock_after, mv.ref_type, mv.ref_id, mv.remark, mv.operator_id, mv.operator_name, mv.created_at, mv.updated_at
  ${MOVEMENT_FROM}`;

export async function listMovements(db: Db, partId: string | undefined, limit: number, offset: number): Promise<ListResult<MovementRow>> {
  const w = new Where().eq('mv.part_id', partId);
  return paged<MovementRow>(db, MOVEMENT_FROM, MOVEMENT_SELECT, w, 'mv.created_at DESC, mv.id DESC', limit, offset);
}

export async function findMovementById(db: Db, id: string): Promise<MovementRow | undefined> {
  const res = await db.query<MovementRow>(`${MOVEMENT_SELECT} WHERE mv.id = $1`, [id]);
  return res.rows[0];
}
