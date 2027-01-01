/**
 * non-medical-equipment 数据访问层（设备变动单 / 盘点单 / 盘点明细）：本模块唯一允许出现 SQL 的位置。
 * 表：non_medical_equipment_changes（NEC-）/ non_medical_equipment_inventories（NEI-）/ non_medical_equipment_inventory_items（BIGSERIAL）。
 */
import type pg from 'pg';
import type { Db } from './repository.js';

export interface ChangeRow {
  id: string;
  equipment_id: string;
  equipment_asset_code?: string;
  equipment_name?: string;
  change_type: string;
  from_department_id: string | null;
  from_department_name?: string | null;
  to_department_id: string | null;
  to_department_name?: string | null;
  from_staff_id: string | null;
  from_staff_name?: string | null;
  to_staff_id: string | null;
  to_staff_name?: string | null;
  reason: string;
  status: string;
  requested_by: string;
  requested_by_name?: string | null;
  decided_by: string | null;
  decided_by_name?: string | null;
  decided_at: Date | null;
  decision_comment: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface InventoryRow {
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
  item_count?: string | number;
  pending_count?: string | number;
  matched_count?: string | number;
  mismatch_count?: string | number;
  missing_count?: string | number;
  surplus_count?: string | number;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface InventoryItemRow {
  id: string;
  inventory_id: string;
  equipment_id: string;
  equipment_asset_code?: string;
  equipment_name?: string;
  expected_department_id: string | null;
  expected_department_name?: string | null;
  actual_location: string;
  result: string;
  checked_by: string | null;
  checked_by_name?: string | null;
  checked_at: Date | null;
  remark: string;
}

const CHANGE_SELECT = `
  SELECT ch.id, ch.equipment_id, e.asset_code AS equipment_asset_code, e.name AS equipment_name,
         ch.change_type,
         ch.from_department_id, fd.name AS from_department_name, ch.to_department_id, td.name AS to_department_name,
         ch.from_staff_id, fs.name AS from_staff_name, ch.to_staff_id, ts.name AS to_staff_name,
         ch.reason, ch.status, ch.requested_by, ru.display_name AS requested_by_name,
         ch.decided_by, du.display_name AS decided_by_name, ch.decided_at, ch.decision_comment,
         ch.version, ch.created_at, ch.updated_at
    FROM non_medical_equipment_changes ch
    JOIN non_medical_equipment e ON e.id = ch.equipment_id
    LEFT JOIN departments fd ON fd.id = ch.from_department_id
    LEFT JOIN departments td ON td.id = ch.to_department_id
    LEFT JOIN staff fs ON fs.id = ch.from_staff_id
    LEFT JOIN staff ts ON ts.id = ch.to_staff_id
    LEFT JOIN users ru ON ru.id = ch.requested_by
    LEFT JOIN users du ON du.id = ch.decided_by`;

const INVENTORY_SELECT = `
  SELECT i.id, i.title, i.department_id, d.name AS department_name, i.status,
         i.started_by, su.display_name AS started_by_name, i.completed_by, cu.display_name AS completed_by_name,
         i.completed_at, i.remark,
         (SELECT count(*) FROM non_medical_equipment_inventory_items it WHERE it.inventory_id = i.id)::text AS item_count,
         (SELECT count(*) FROM non_medical_equipment_inventory_items it WHERE it.inventory_id = i.id AND it.result = 'pending')::text AS pending_count,
         (SELECT count(*) FROM non_medical_equipment_inventory_items it WHERE it.inventory_id = i.id AND it.result = 'matched')::text AS matched_count,
         (SELECT count(*) FROM non_medical_equipment_inventory_items it WHERE it.inventory_id = i.id AND it.result = 'mismatch')::text AS mismatch_count,
         (SELECT count(*) FROM non_medical_equipment_inventory_items it WHERE it.inventory_id = i.id AND it.result = 'missing')::text AS missing_count,
         (SELECT count(*) FROM non_medical_equipment_inventory_items it WHERE it.inventory_id = i.id AND it.result = 'surplus')::text AS surplus_count,
         i.version, i.created_at, i.updated_at
    FROM non_medical_equipment_inventories i
    LEFT JOIN departments d ON d.id = i.department_id
    LEFT JOIN users su ON su.id = i.started_by
    LEFT JOIN users cu ON cu.id = i.completed_by`;

const ITEM_SELECT = `
  SELECT it.id, it.inventory_id, it.equipment_id, e.asset_code AS equipment_asset_code, e.name AS equipment_name,
         it.expected_department_id, d.name AS expected_department_name, it.actual_location, it.result,
         it.checked_by, u.display_name AS checked_by_name, it.checked_at, it.remark
    FROM non_medical_equipment_inventory_items it
    JOIN non_medical_equipment e ON e.id = it.equipment_id
    LEFT JOIN departments d ON d.id = it.expected_department_id
    LEFT JOIN users u ON u.id = it.checked_by`;

function escapeLike(q: string): string {
  return q.trim().replace(/[\\%_]/g, '\\$&');
}

function whereBuilder(): { where: string[]; params: unknown[]; add: (sql: string, value: unknown) => void; like: (sql: string, q: string) => void; clause: () => string } {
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
  return { where, params, add, like, clause: () => (where.length > 0 ? `WHERE ${where.join(' AND ')}` : '') };
}

// ================= 设备变动单：读 =================

export interface ListChangeFilter {
  readonly q?: string;
  readonly equipmentId?: string;
  readonly changeType?: string;
  readonly status?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listChanges(db: Db, f: ListChangeFilter): Promise<{ rows: ChangeRow[]; total: number }> {
  const b = whereBuilder();
  if (f.equipmentId !== undefined) b.add('ch.equipment_id = ?', f.equipmentId);
  if (f.changeType !== undefined) b.add('ch.change_type = ?', f.changeType);
  if (f.status !== undefined) b.add('ch.status = ?', f.status);
  if (f.q !== undefined && f.q.trim() !== '') b.like('(ch.id ILIKE ? OR e.asset_code ILIKE ? OR e.name ILIKE ? OR ch.reason ILIKE ?)', f.q);
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM non_medical_equipment_changes ch JOIN non_medical_equipment e ON e.id = ch.equipment_id ${b.clause()}`, b.params);
  const res = await db.query<ChangeRow>(
    `${CHANGE_SELECT} ${b.clause()} ORDER BY ch.created_at DESC, ch.id DESC LIMIT $${b.params.length + 1} OFFSET $${b.params.length + 2}`,
    [...b.params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findChangeById(db: Db, id: string): Promise<ChangeRow | undefined> {
  const res = await db.query<ChangeRow>(`${CHANGE_SELECT} WHERE ch.id = $1`, [id]);
  return res.rows[0];
}

export interface InsertChangeInput {
  readonly id: string;
  readonly equipmentId: string;
  readonly changeType: string;
  readonly fromDepartmentId: string | null;
  readonly toDepartmentId: string | null;
  readonly fromStaffId: string | null;
  readonly toStaffId: string | null;
  readonly reason: string;
  readonly requestedBy: string;
}

export async function insertChange(client: pg.PoolClient, i: InsertChangeInput): Promise<ChangeRow> {
  const res = await client.query<ChangeRow>(
    `INSERT INTO non_medical_equipment_changes
       (id, equipment_id, change_type, from_department_id, to_department_id, from_staff_id, to_staff_id, reason, requested_by, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 1)
     RETURNING id, equipment_id, change_type, from_department_id, to_department_id, from_staff_id, to_staff_id, reason, status, requested_by, decided_by, decided_at, decision_comment, version, created_at, updated_at`,
    [i.id, i.equipmentId, i.changeType, i.fromDepartmentId, i.toDepartmentId, i.fromStaffId, i.toStaffId, i.reason, i.requestedBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertChange returned no row');
  return row;
}

/** 决策（approve/reject/cancel）：置状态 + 决策人/时间/意见，version 乐观锁（$3 起业务列）。 */
export async function updateChangeDecision(
  client: pg.PoolClient,
  id: string,
  expectedVersion: number,
  status: string,
  decidedBy: string | null,
  decisionComment: string,
): Promise<number> {
  const res = await client.query<{ version: number }>(
    `UPDATE non_medical_equipment_changes
        SET status = $3, decided_by = $4, decided_at = CASE WHEN $4::text IS NULL THEN NULL ELSE now() END,
            decision_comment = $5, version = version + 1, updated_at = now()
      WHERE id = $1 AND version = $2
      RETURNING version`,
    [id, expectedVersion, status, decidedBy, decisionComment],
  );
  const row = res.rows[0];
  if (!row) throw new Error('updateChangeDecision version conflict');
  return row.version;
}

// ================= 盘点单 / 盘点明细：读 =================

export interface ListInventoryFilter {
  readonly q?: string;
  readonly status?: string;
  readonly departmentId?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listInventories(db: Db, f: ListInventoryFilter): Promise<{ rows: InventoryRow[]; total: number }> {
  const b = whereBuilder();
  if (f.status !== undefined) b.add('i.status = ?', f.status);
  if (f.departmentId !== undefined) b.add('i.department_id = ?', f.departmentId);
  if (f.q !== undefined && f.q.trim() !== '') b.like('(i.id ILIKE ? OR i.title ILIKE ? OR i.remark ILIKE ?)', f.q);
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM non_medical_equipment_inventories i ${b.clause()}`, b.params);
  const res = await db.query<InventoryRow>(
    `${INVENTORY_SELECT} ${b.clause()} ORDER BY i.updated_at DESC, i.id DESC LIMIT $${b.params.length + 1} OFFSET $${b.params.length + 2}`,
    [...b.params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findInventoryById(db: Db, id: string): Promise<InventoryRow | undefined> {
  const res = await db.query<InventoryRow>(`${INVENTORY_SELECT} WHERE i.id = $1`, [id]);
  return res.rows[0];
}

export async function listInventoryItems(db: Db, inventoryId: string): Promise<InventoryItemRow[]> {
  const res = await db.query<InventoryItemRow>(`${ITEM_SELECT} WHERE it.inventory_id = $1 ORDER BY e.asset_code ASC, it.id ASC`, [inventoryId]);
  return res.rows;
}

export async function findInventoryItemById(db: Db, inventoryId: string, itemId: string): Promise<InventoryItemRow | undefined> {
  const res = await db.query<InventoryItemRow>(`${ITEM_SELECT} WHERE it.inventory_id = $1 AND it.id = $2`, [inventoryId, itemId]);
  return res.rows[0];
}

export interface InsertInventoryInput {
  readonly id: string;
  readonly title: string;
  readonly departmentId: string | null;
  readonly remark: string;
  readonly startedBy: string;
}

export async function insertInventory(client: pg.PoolClient, i: InsertInventoryInput): Promise<InventoryRow> {
  const res = await client.query<InventoryRow>(
    `INSERT INTO non_medical_equipment_inventories (id, title, department_id, remark, started_by, version)
     VALUES ($1, $2, $3, $4, $5, 1)
     RETURNING id, title, department_id, status, started_by, completed_by, completed_at, remark, version, created_at, updated_at`,
    [i.id, i.title, i.departmentId, i.remark, i.startedBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertInventory returned no row');
  return row;
}

/** 开始盘点：draft → in_progress，快照生成明细（department_id 空=全部未处置设备；已有 items 跳过）。返回新 version 与新增条数。 */
export async function startInventorySnapshot(
  client: pg.PoolClient,
  inventoryId: string,
  expectedVersion: number,
  departmentId: string | null,
): Promise<{ version: number; inserted: number }> {
  const res = await client.query<{ version: number }>(
    `UPDATE non_medical_equipment_inventories
        SET status = 'in_progress', version = version + 1, updated_at = now()
      WHERE id = $1 AND version = $2
      RETURNING version`,
    [inventoryId, expectedVersion],
  );
  const row = res.rows[0];
  if (!row) throw new Error('startInventorySnapshot version conflict');
  const ins = await client.query<{ id: string }>(
    `INSERT INTO non_medical_equipment_inventory_items (inventory_id, equipment_id, expected_department_id, result)
     SELECT $1, e.id, e.department_id, 'pending'
       FROM non_medical_equipment e
      WHERE e.status NOT IN ('retired', 'disposed')
        AND ($2::text IS NULL OR e.department_id = $2::text)
        AND NOT EXISTS (SELECT 1 FROM non_medical_equipment_inventory_items it WHERE it.inventory_id = $1 AND it.equipment_id = e.id)
      ORDER BY e.asset_code ASC, e.id ASC
      RETURNING id`,
    [inventoryId, departmentId],
  );
  return { version: row.version, inserted: ins.rowCount ?? 0 };
}

/** 登记盘点明细：仅 in_progress 盘点单可登记（调用方先锁定盘点单并校验状态）。 */
export async function updateInventoryItemCheck(
  client: pg.PoolClient,
  inventoryId: string,
  itemId: string,
  input: { readonly result: string; readonly actualLocation: string; readonly remark: string; readonly checkedBy: string },
): Promise<InventoryItemRow | undefined> {
  const res = await client.query<{ id: string }>(
    `UPDATE non_medical_equipment_inventory_items
        SET result = $3, actual_location = $4, remark = $5, checked_by = $6, checked_at = now(), updated_at = now()
      WHERE inventory_id = $1 AND id = $2
      RETURNING id`,
    [inventoryId, itemId, input.result, input.actualLocation, input.remark, input.checkedBy],
  );
  if (!res.rows[0]) return undefined;
  return findInventoryItemById(client, inventoryId, itemId);
}

/** 完成盘点：in_progress → completed，写 completed_by / completed_at（CHECK 要求二者同时非空）。 */
export async function completeInventoryRow(client: pg.PoolClient, id: string, expectedVersion: number, completedBy: string): Promise<number> {
  const res = await client.query<{ version: number }>(
    `UPDATE non_medical_equipment_inventories
        SET status = 'completed', completed_by = $3, completed_at = now(), version = version + 1, updated_at = now()
      WHERE id = $1 AND version = $2
      RETURNING version`,
    [id, expectedVersion, completedBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('completeInventoryRow version conflict');
  return row.version;
}

export async function inventoryResultCounts(db: Db, inventoryId: string): Promise<Record<string, number>> {
  const res = await db.query<{ result: string; c: string }>(
    `SELECT result, count(*)::text AS c FROM non_medical_equipment_inventory_items WHERE inventory_id = $1 GROUP BY result`,
    [inventoryId],
  );
  const out: Record<string, number> = {};
  for (const r of res.rows) out[r.result] = Number(r.c);
  return out;
}
