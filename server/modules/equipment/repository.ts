/**
 * equipment 数据访问层：本模块唯一允许出现 SQL 的位置（蓝图 §2.2 硬规则 2）。
 * 设备台账 equipment（asset_kind 区分 medical/non_medical/fixed_asset）+ 设备履历 equipment_history。
 * 所有函数接受 pg.Pool（只读查询）或 pg.PoolClient（runCommand 事务内读写）。
 */
import type pg from 'pg';

export type Db = pg.Pool | pg.PoolClient;

export interface EquipmentRow {
  id: string;
  asset_code: string;
  name: string;
  asset_kind: string;
  category_id: string;
  category_name?: string;
  department_id: string | null;
  department_name?: string | null;
  supplier_id: string | null;
  supplier_name?: string | null;
  responsible_staff_id: string | null;
  responsible_staff_name?: string | null;
  model: string;
  serial_no: string;
  manufacturer: string;
  status: string;
  location: string;
  purchase_amount: string | null;
  purchased_at: Date | null;
  warranty_until: Date | null;
  remark: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface EquipmentHistoryRow {
  id: string;
  equipment_id: string;
  equipment_version: number;
  action: string;
  from_status: string | null;
  to_status: string;
  operator_id: string;
  operator_name: string;
  comment: string;
  decided_at: Date;
  created_at: Date;
  updated_at: Date;
}

const EQ_SELECT = `
  SELECT e.id, e.asset_code, e.name, e.asset_kind, e.category_id, c.name AS category_name,
         e.department_id, d.name AS department_name, e.supplier_id, s.name AS supplier_name,
         e.responsible_staff_id, st.name AS responsible_staff_name,
         e.model, e.serial_no, e.manufacturer, e.status, e.location,
         e.purchase_amount::text AS purchase_amount, e.purchased_at, e.warranty_until, e.remark,
         e.version, e.created_at, e.updated_at
    FROM equipment e
    JOIN equipment_categories c ON c.id = e.category_id
    LEFT JOIN departments d ON d.id = e.department_id
    LEFT JOIN suppliers s ON s.id = e.supplier_id
    LEFT JOIN staff st ON st.id = e.responsible_staff_id`;

const HISTORY_COLS =
  'id, equipment_id, equipment_version, action, from_status, to_status, operator_id, operator_name, comment, decided_at, created_at, updated_at';

function escapeLike(q: string): string {
  return q.trim().replace(/[\\%_]/g, '\\$&');
}

// ---- 读：列表 / 详情 / 履历 ----

export interface ListFilter {
  readonly q?: string;
  readonly categoryId?: string;
  readonly departmentId?: string;
  readonly status?: string;
  readonly assetKind?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listEquipment(db: Db, f: ListFilter): Promise<{ rows: EquipmentRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown): void => {
    params.push(value);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (f.assetKind !== undefined) add('e.asset_kind = ?', f.assetKind);
  if (f.categoryId !== undefined) add('e.category_id = ?', f.categoryId);
  if (f.departmentId !== undefined) add('e.department_id = ?', f.departmentId);
  if (f.status !== undefined) add('e.status = ?', f.status);
  if (f.q !== undefined && f.q.trim() !== '') {
    params.push(`%${escapeLike(f.q)}%`);
    const idx = params.length;
    where.push(`(e.asset_code ILIKE $${idx} OR e.name ILIKE $${idx} OR e.model ILIKE $${idx} OR e.serial_no ILIKE $${idx} OR e.manufacturer ILIKE $${idx})`);
  }
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM equipment e ${clause}`, params);
  const res = await db.query<EquipmentRow>(
    `${EQ_SELECT} ${clause} ORDER BY e.updated_at DESC, e.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findEquipmentById(db: Db, id: string): Promise<EquipmentRow | undefined> {
  const res = await db.query<EquipmentRow>(`${EQ_SELECT} WHERE e.id = $1`, [id]);
  return res.rows[0];
}

export async function listEquipmentHistory(db: Db, equipmentId: string): Promise<EquipmentHistoryRow[]> {
  const res = await db.query<EquipmentHistoryRow>(
    `SELECT ${HISTORY_COLS} FROM equipment_history WHERE equipment_id = $1 ORDER BY decided_at ASC, id ASC`,
    [equipmentId],
  );
  return res.rows;
}

// ---- 读：表单下拉选项（仅启用中的基础档案；SQL 只在本模块 repository） ----

export interface OptionRow {
  readonly id: string;
  readonly name: string;
}

export async function listCategoryOptions(db: Db): Promise<OptionRow[]> {
  const res = await db.query<OptionRow>(`SELECT id, name FROM equipment_categories WHERE is_active = true ORDER BY sort_order ASC, id ASC`);
  return res.rows;
}

export async function listDepartmentOptions(db: Db): Promise<OptionRow[]> {
  const res = await db.query<OptionRow>(`SELECT id, name FROM departments WHERE is_active = true ORDER BY sort_order ASC, id ASC`);
  return res.rows;
}

export async function listSupplierOptions(db: Db): Promise<OptionRow[]> {
  const res = await db.query<OptionRow>(`SELECT id, name FROM suppliers WHERE is_active = true ORDER BY code ASC, id ASC`);
  return res.rows;
}

export async function listStaffOptions(db: Db): Promise<OptionRow[]> {
  const res = await db.query<OptionRow>(`SELECT id, name FROM staff WHERE is_active = true ORDER BY employee_no ASC, id ASC`);
  return res.rows;
}

// ---- 写（runCommand 事务内） ----

export interface InsertEquipmentInput {
  readonly id: string;
  readonly assetCode: string;
  readonly name: string;
  readonly assetKind: string;
  readonly categoryId: string;
  readonly departmentId: string | null;
  readonly supplierId: string | null;
  readonly responsibleStaffId: string | null;
  readonly model: string;
  readonly serialNo: string;
  readonly manufacturer: string;
  readonly status: string;
  readonly location: string;
  readonly purchaseAmount: string | null;
  readonly purchasedAt: string | null;
  readonly warrantyUntil: string | null;
  readonly remark: string;
}

export async function insertEquipment(client: pg.PoolClient, i: InsertEquipmentInput): Promise<EquipmentRow> {
  const res = await client.query<EquipmentRow>(
    `INSERT INTO equipment
       (id, asset_code, name, asset_kind, category_id, department_id, supplier_id, responsible_staff_id,
        model, serial_no, manufacturer, status, location, purchase_amount, purchased_at, warranty_until, remark, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::numeric, $15::timestamptz, $16::timestamptz, $17, 1)
     RETURNING id, asset_code, name, asset_kind, category_id, department_id, supplier_id, responsible_staff_id,
               model, serial_no, manufacturer, status, location, purchase_amount::text AS purchase_amount,
               purchased_at, warranty_until, remark, version, created_at, updated_at`,
    [
      i.id,
      i.assetCode,
      i.name,
      i.assetKind,
      i.categoryId,
      i.departmentId,
      i.supplierId,
      i.responsibleStaffId,
      i.model,
      i.serialNo,
      i.manufacturer,
      i.status,
      i.location,
      i.purchaseAmount,
      i.purchasedAt,
      i.warrantyUntil,
      i.remark,
    ],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertEquipment returned no row');
  return row;
}

export interface EquipmentFieldsInput {
  readonly name: string;
  readonly categoryId: string;
  readonly departmentId: string | null;
  readonly supplierId: string | null;
  readonly responsibleStaffId: string | null;
  readonly model: string;
  readonly serialNo: string;
  readonly manufacturer: string;
  readonly status: string;
  readonly location: string;
  readonly purchaseAmount: string | null;
  readonly purchasedAt: string | null;
  readonly warrantyUntil: string | null;
  readonly remark: string;
}

/** 设备台账公共字段 UPDATE 片段（配合 tx.updateWithVersion：$1=id、$2=expectedVersion，业务列从 $3 开始）。 */
export function equipmentFieldsSet(f: EquipmentFieldsInput, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `name = $${s}, category_id = $${s + 1}, department_id = $${s + 2}, supplier_id = $${s + 3}, responsible_staff_id = $${s + 4},
      model = $${s + 5}, serial_no = $${s + 6}, manufacturer = $${s + 7}, status = $${s + 8}, location = $${s + 9},
      purchase_amount = $${s + 10}::numeric, purchased_at = $${s + 11}::timestamptz, warranty_until = $${s + 12}::timestamptz, remark = $${s + 13}`,
    params: [
      f.name,
      f.categoryId,
      f.departmentId,
      f.supplierId,
      f.responsibleStaffId,
      f.model,
      f.serialNo,
      f.manufacturer,
      f.status,
      f.location,
      f.purchaseAmount,
      f.purchasedAt,
      f.warrantyUntil,
      f.remark,
    ],
  };
}

export interface InsertHistoryInput {
  readonly equipmentId: string;
  readonly equipmentVersion: number;
  readonly action: string;
  readonly fromStatus: string | null;
  readonly toStatus: string;
  readonly operatorId: string;
  readonly operatorName: string;
  readonly comment: string;
}

export async function insertEquipmentHistory(client: pg.PoolClient, h: InsertHistoryInput): Promise<void> {
  await client.query(
    `INSERT INTO equipment_history
       (equipment_id, equipment_version, action, from_status, to_status, operator_id, operator_name, comment)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [h.equipmentId, h.equipmentVersion, h.action, h.fromStatus, h.toStatus, h.operatorId, h.operatorName, h.comment],
  );
}
