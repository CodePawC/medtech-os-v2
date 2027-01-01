/**
 * terminals 盘点单数据访问：terminal_inventories（TEI-）+ terminal_inventory_items（BIGSERIAL id，无 version）。
 * 写函数首参为 pg.PoolClient；读函数接受 Pool | PoolClient。
 */
import type pg from 'pg';
import { escapeLike, type Db } from './repository-kit.js';

export interface TerminalInventoryRow {
  id: string;
  title: string;
  department_id: string | null;
  department_name?: string | null;
  status: string;
  started_by: string;
  started_by_name?: string | null;
  completed_by: string | null;
  completed_by_name?: string | null;
  completed_at: Date | null;
  remark: string;
  item_total?: number;
  item_checked?: number;
  item_matched?: number;
  item_mismatch?: number;
  item_missing?: number;
  item_surplus?: number;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface TerminalInventoryItemRow {
  id: string;
  inventory_id: string;
  device_id: string;
  device_asset_code?: string | null;
  device_name?: string | null;
  device_type?: string | null;
  expected_department_id: string | null;
  expected_department_name?: string | null;
  actual_location: string;
  result: string;
  checked_by: string | null;
  checked_by_name?: string | null;
  checked_at: Date | null;
  remark: string;
  created_at: Date;
  updated_at: Date;
}

const INVENTORY_SELECT = `
  SELECT i.id, i.title, i.department_id, d.name AS department_name, i.status,
         i.started_by, su.display_name AS started_by_name, i.completed_by, cu.display_name AS completed_by_name,
         i.completed_at, i.remark,
         COALESCE(st.total, 0)::int AS item_total, COALESCE(st.checked, 0)::int AS item_checked,
         COALESCE(st.matched, 0)::int AS item_matched, COALESCE(st.mismatch, 0)::int AS item_mismatch,
         COALESCE(st.missing, 0)::int AS item_missing, COALESCE(st.surplus, 0)::int AS item_surplus,
         i.version, i.created_at, i.updated_at
    FROM terminal_inventories i
    LEFT JOIN departments d ON d.id = i.department_id
    LEFT JOIN users su ON su.id = i.started_by
    LEFT JOIN users cu ON cu.id = i.completed_by
    LEFT JOIN LATERAL (
      SELECT count(*) AS total,
             count(*) FILTER (WHERE it.result <> 'pending') AS checked,
             count(*) FILTER (WHERE it.result = 'matched') AS matched,
             count(*) FILTER (WHERE it.result = 'mismatch') AS mismatch,
             count(*) FILTER (WHERE it.result = 'missing') AS missing,
             count(*) FILTER (WHERE it.result = 'surplus') AS surplus
        FROM terminal_inventory_items it WHERE it.inventory_id = i.id
    ) st ON true`;

export interface InventoryListFilter {
  readonly q?: string;
  readonly status?: string;
  readonly departmentId?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listInventories(db: Db, f: InventoryListFilter): Promise<{ rows: TerminalInventoryRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown): void => {
    params.push(value);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (f.status !== undefined) add('i.status = ?', f.status);
  if (f.departmentId !== undefined) add('i.department_id = ?', f.departmentId);
  if (f.q !== undefined && f.q.trim() !== '') {
    params.push(`%${escapeLike(f.q)}%`);
    const idx = params.length;
    where.push(`(i.title ILIKE $${idx} OR i.remark ILIKE $${idx})`);
  }
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM terminal_inventories i ${clause}`, params);
  const res = await db.query<TerminalInventoryRow>(
    `${INVENTORY_SELECT} ${clause} ORDER BY i.updated_at DESC, i.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findInventoryById(db: Db, id: string): Promise<TerminalInventoryRow | undefined> {
  const res = await db.query<TerminalInventoryRow>(`${INVENTORY_SELECT} WHERE i.id = $1`, [id]);
  return res.rows[0];
}

export const ITEM_SELECT = `
  SELECT it.id, it.inventory_id, it.device_id, t.asset_code AS device_asset_code, t.name AS device_name, t.device_type AS device_type,
         it.expected_department_id, ed.name AS expected_department_name, it.actual_location, it.result,
         it.checked_by, cu.display_name AS checked_by_name, it.checked_at, it.remark, it.created_at, it.updated_at
    FROM terminal_inventory_items it
    JOIN terminal_devices t ON t.id = it.device_id
    LEFT JOIN departments ed ON ed.id = it.expected_department_id
    LEFT JOIN users cu ON cu.id = it.checked_by`;

export async function listInventoryItems(db: Db, inventoryId: string): Promise<TerminalInventoryItemRow[]> {
  const res = await db.query<TerminalInventoryItemRow>(
    `${ITEM_SELECT} WHERE it.inventory_id = $1 ORDER BY t.asset_code ASC, it.id ASC`,
    [inventoryId],
  );
  return res.rows;
}

export async function findInventoryItem(db: Db, inventoryId: string, itemId: number): Promise<TerminalInventoryItemRow | undefined> {
  const res = await db.query<TerminalInventoryItemRow>(`${ITEM_SELECT} WHERE it.inventory_id = $1 AND it.id = $2`, [inventoryId, itemId]);
  return res.rows[0];
}

export interface InsertInventoryInput {
  readonly id: string;
  readonly title: string;
  readonly departmentId: string | null;
  readonly remark: string;
  readonly startedBy: string;
}

export async function insertInventory(client: pg.PoolClient, i: InsertInventoryInput): Promise<TerminalInventoryRow> {
  const res = await client.query<TerminalInventoryRow>(
    `INSERT INTO terminal_inventories (id, title, department_id, status, started_by, remark, version)
     VALUES ($1, $2, $3, 'draft', $4, $5, 1)
     RETURNING id, title, department_id, status, started_by, completed_by, completed_at, remark, version, created_at, updated_at`,
    [i.id, i.title, i.departmentId, i.startedBy, i.remark],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertInventory returned no row');
  return row;
}

/**
 * 盘点开始时生成明细：仅插入尚无明细的设备（已有 items 跳过），
 * departmentId 为空=全部未处置设备（status NOT IN retired/disposed），否则该科室未处置设备。
 * expected_department_id=设备当前 department_id；result='pending'。
 */
export async function seedInventoryItems(client: pg.PoolClient, inventoryId: string, departmentId: string | null): Promise<number> {
  const params: unknown[] = [inventoryId];
  let deptClause = '';
  if (departmentId !== null) {
    params.push(departmentId);
    deptClause = ` AND t.department_id = $${params.length}`;
  }
  const res = await client.query(
    `INSERT INTO terminal_inventory_items (inventory_id, device_id, expected_department_id, actual_location, result)
     SELECT $1, t.id, t.department_id, '', 'pending'
       FROM terminal_devices t
      WHERE t.status NOT IN ('retired', 'disposed')${deptClause}
        AND NOT EXISTS (SELECT 1 FROM terminal_inventory_items it WHERE it.inventory_id = $1 AND it.device_id = t.id)
      ORDER BY t.asset_code ASC, t.id ASC`,
    params,
  );
  return res.rowCount ?? 0;
}

/** 盘点单状态 UPDATE 片段（$3 起）：start → in_progress。 */
export function inventoryStartSet(startIndex = 3): { setSql: string; params: unknown[] } {
  return { setSql: `status = $${startIndex}`, params: ['in_progress'] };
}

/** 盘点单状态 UPDATE 片段（$3 起）：complete → completed + completed_by/completed_at。 */
export function inventoryCompleteSet(completedBy: string, startIndex = 3): { setSql: string; params: unknown[] } {
  return {
    setSql: `status = 'completed', completed_by = $${startIndex}, completed_at = GREATEST(now(), created_at)`,
    params: [completedBy],
  };
}

/** 盘点单状态 UPDATE 片段（$3 起）：cancel → cancelled。 */
export function inventoryCancelSet(startIndex = 3): { setSql: string; params: unknown[] } {
  return { setSql: `status = $${startIndex}`, params: ['cancelled'] };
}

/** 明细登记（无 version 列，普通 UPDATE；仅 in_progress 盘点单在命令层校验）。 */
export async function updateInventoryItem(
  client: pg.PoolClient,
  inventoryId: string,
  itemId: number,
  i: { result: string; actualLocation: string; remark: string; checkedBy: string },
): Promise<void> {
  const res = await client.query(
    `UPDATE terminal_inventory_items
        SET result = $3, actual_location = $4, remark = $5, checked_by = $6, checked_at = GREATEST(now(), created_at), updated_at = now()
      WHERE id = $1 AND inventory_id = $2`,
    [itemId, inventoryId, i.result, i.actualLocation, i.remark, i.checkedBy],
  );
  if ((res.rowCount ?? 0) === 0) throw new Error('inventory item not found');
}
