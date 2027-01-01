/**
 * fixed-assets 数据访问层（固定资产盘点单 finance_fixed_asset_inventories + 明细 finance_fixed_asset_inventory_items）。
 */
import type pg from 'pg';
import type { Db } from './repository-cards.js';

export interface InventoryRow {
  id: string;
  title: string;
  status: string;
  started_by: string;
  started_by_name?: string;
  completed_by: string | null;
  completed_by_name?: string | null;
  completed_at: Date | null;
  remark: string;
  item_count?: number;
  checked_count?: number;
  mismatch_count?: number;
  missing_count?: number;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface InventoryItemRow {
  id: number;
  inventory_id: string;
  asset_id: string;
  asset_card_no?: string | null;
  asset_name?: string | null;
  expected_department: string;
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
  SELECT i.id, i.title, i.status, i.started_by, su.display_name AS started_by_name, i.completed_by,
         cu.display_name AS completed_by_name, i.completed_at, i.remark,
         COALESCE(s.cnt, 0)::int AS item_count, COALESCE(s.checked, 0)::int AS checked_count,
         COALESCE(s.mismatch, 0)::int AS mismatch_count, COALESCE(s.missing, 0)::int AS missing_count,
         i.version, i.created_at, i.updated_at
    FROM finance_fixed_asset_inventories i
    JOIN users su ON su.id = i.started_by
    LEFT JOIN users cu ON cu.id = i.completed_by
    LEFT JOIN (
      SELECT inventory_id,
             count(*)::int AS cnt,
             count(*) FILTER (WHERE result <> 'pending')::int AS checked,
             count(*) FILTER (WHERE result IN ('mismatch', 'surplus'))::int AS mismatch,
             count(*) FILTER (WHERE result = 'missing')::int AS missing
        FROM finance_fixed_asset_inventory_items GROUP BY inventory_id
    ) s ON s.inventory_id = i.id`;

const ITEM_SELECT = `
  SELECT it.id::int AS id, it.inventory_id, it.asset_id, a.card_no AS asset_card_no, a.name AS asset_name,
         it.expected_department, it.actual_location, it.result, it.checked_by, cu.display_name AS checked_by_name,
         it.checked_at, it.remark, it.created_at, it.updated_at
    FROM finance_fixed_asset_inventory_items it
    JOIN finance_fixed_assets a ON a.id = it.asset_id
    LEFT JOIN users cu ON cu.id = it.checked_by`;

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

export interface ListInventoriesFilter {
  readonly q?: string;
  readonly status?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listInventories(db: Db, f: ListInventoriesFilter): Promise<{ rows: InventoryRow[]; total: number }> {
  const b = whereBuilder();
  if (f.status !== undefined) b.add('i.status = ?', f.status);
  if (f.q !== undefined && f.q.trim() !== '') b.like('(i.title ILIKE ? OR i.remark ILIKE ?)', f.q);
  const clause = b.where.length > 0 ? `WHERE ${b.where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM finance_fixed_asset_inventories i ${clause}`, b.params);
  const res = await db.query<InventoryRow>(
    `${INVENTORY_SELECT} ${clause} ORDER BY i.updated_at DESC, i.id DESC LIMIT $${b.params.length + 1} OFFSET $${b.params.length + 2}`,
    [...b.params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findInventoryById(db: Db, id: string): Promise<InventoryRow | undefined> {
  const res = await db.query<InventoryRow>(`${INVENTORY_SELECT} WHERE i.id = $1`, [id]);
  return res.rows[0];
}

export async function listInventoryItems(db: Db, inventoryId: string): Promise<InventoryItemRow[]> {
  const res = await db.query<InventoryItemRow>(`${ITEM_SELECT} WHERE it.inventory_id = $1 ORDER BY a.card_no ASC, it.id ASC`, [inventoryId]);
  return res.rows;
}

export async function countPendingItems(db: Db, inventoryId: string): Promise<number> {
  const res = await db.query<{ c: number }>(
    `SELECT count(*)::int AS c FROM finance_fixed_asset_inventory_items WHERE inventory_id = $1 AND result = 'pending'`,
    [inventoryId],
  );
  return res.rows[0]?.c ?? 0;
}

export async function findInventoryItemById(db: Db, inventoryId: string, itemId: number): Promise<InventoryItemRow | undefined> {
  const res = await db.query<InventoryItemRow>(`${ITEM_SELECT} WHERE it.inventory_id = $1 AND it.id = $2`, [inventoryId, itemId]);
  return res.rows[0];
}

export interface InsertInventoryInput {
  readonly id: string;
  readonly title: string;
  readonly remark: string;
  readonly startedBy: string;
}

export async function insertInventory(client: pg.PoolClient, i: InsertInventoryInput): Promise<InventoryRow> {
  const res = await client.query<InventoryRow>(
    `INSERT INTO finance_fixed_asset_inventories (id, title, status, started_by, remark, version)
     VALUES ($1, $2, 'draft', $3, $4, 1)
     RETURNING id, title, status, started_by, completed_by, completed_at, remark, version, created_at, updated_at`,
    [i.id, i.title, i.startedBy, i.remark],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertInventory returned no row');
  return row;
}

/** 盘点开始快照：批量插入明细（UNIQUE(inventory_id, asset_id) 冲突跳过，可重复调用不重复插行）。 */
export async function snapshotInventoryItems(
  client: pg.PoolClient,
  inventoryId: string,
  assets: readonly { id: string; using_department: string }[],
): Promise<number> {
  let inserted = 0;
  for (const a of assets) {
    const res = await client.query(
      `INSERT INTO finance_fixed_asset_inventory_items (inventory_id, asset_id, expected_department, result)
       VALUES ($1, $2, $3, 'pending')
       ON CONFLICT (inventory_id, asset_id) DO NOTHING`,
      [inventoryId, a.id, a.using_department],
    );
    inserted += res.rowCount ?? 0;
  }
  return inserted;
}

export interface InventoryItemCheckInput {
  readonly result: string;
  readonly actualLocation: string;
  readonly remark: string;
  readonly checkedBy: string;
}

export async function updateInventoryItemCheck(
  client: pg.PoolClient,
  inventoryId: string,
  itemId: number,
  i: InventoryItemCheckInput,
): Promise<InventoryItemRow | undefined> {
  const res = await client.query<InventoryItemRow>(
    `UPDATE finance_fixed_asset_inventory_items
        SET result = $3, actual_location = $4, remark = $5, checked_by = $6, checked_at = now(), updated_at = now()
      WHERE inventory_id = $1 AND id = $2
      RETURNING id::int AS id, inventory_id, asset_id, expected_department, actual_location, result, checked_by, checked_at, remark, created_at, updated_at`,
    [inventoryId, itemId, i.result, i.actualLocation, i.remark, i.checkedBy],
  );
  return res.rows[0];
}

export function inventoryStatusFieldsSet(status: string, startIndex = 3): { setSql: string; params: unknown[] } {
  return { setSql: `status = $${startIndex}`, params: [status] };
}

export function inventoryCompleteFieldsSet(completedBy: string, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return { setSql: `status = 'completed', completed_by = $${s}, completed_at = now()`, params: [completedBy] };
}
