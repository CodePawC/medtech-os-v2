/**
 * non-medical-equipment 数据访问层（设备台账 / 设备履历）：本模块唯一允许出现 SQL 的位置。
 * 所有函数接受 pg.Pool（只读查询）或 pg.PoolClient（runCommand 事务内读写）。
 * 表：non_medical_equipment（NME-）/ non_medical_equipment_history；
 * 入库批次见 repository-batches.ts，变动单/盘点见 repository-ledger.ts。
 */
import type pg from 'pg';

export type Db = pg.Pool | pg.PoolClient;

export interface EquipmentRow {
  id: string;
  asset_code: string;
  name: string;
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
  intake_batch_id: string | null;
  intake_batch_no?: string | null;
  remark: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface EquipmentHistoryRow {
  id: string;
  non_medical_equipment_id: string;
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

export const NME_SELECT = `
  SELECT e.id, e.asset_code, e.name, e.category_id, c.name AS category_name,
         e.department_id, d.name AS department_name, e.supplier_id, s.name AS supplier_name,
         e.responsible_staff_id, st.name AS responsible_staff_name,
         e.model, e.serial_no, e.manufacturer, e.status, e.location,
         e.purchase_amount::text AS purchase_amount, e.purchased_at, e.warranty_until,
         e.intake_batch_id, b.batch_no AS intake_batch_no, e.remark,
         e.version, e.created_at, e.updated_at
    FROM non_medical_equipment e
    JOIN asset_categories c ON c.id = e.category_id
    LEFT JOIN departments d ON d.id = e.department_id
    LEFT JOIN suppliers s ON s.id = e.supplier_id
    LEFT JOIN staff st ON st.id = e.responsible_staff_id
    LEFT JOIN non_medical_equipment_intake_batches b ON b.id = e.intake_batch_id`;

const HISTORY_COLS =
  'id, non_medical_equipment_id, equipment_version, action, from_status, to_status, operator_id, operator_name, comment, decided_at, created_at, updated_at';

export function escapeLike(q: string): string {
  return q.trim().replace(/[\\%_]/g, '\\$&');
}

// ================= 设备台账：读 =================

export interface ListFilter {
  readonly q?: string;
  readonly categoryId?: string;
  readonly departmentId?: string;
  readonly status?: string;
  readonly limit: number;
  readonly offset: number;
}

export type EquipmentFilter = Omit<ListFilter, 'limit' | 'offset'>;

export interface EquipmentWhereFilter {
  readonly q?: string;
  readonly categoryId?: string;
  readonly departmentId?: string;
  readonly status?: string;
}

/** 设备列表 / 合计条共用 WHERE 构造（返回子句与参数数组，$n 占位从 1 开始）。 */
export function buildEquipmentWhere(f: EquipmentWhereFilter): { clause: string; params: unknown[] } {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown): void => {
    params.push(value);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (f.categoryId !== undefined) add('e.category_id = ?', f.categoryId);
  if (f.departmentId !== undefined) add('e.department_id = ?', f.departmentId);
  if (f.status !== undefined) add('e.status = ?', f.status);
  if (f.q !== undefined && f.q.trim() !== '') {
    params.push(`%${escapeLike(f.q)}%`);
    const idx = params.length;
    where.push(`(e.asset_code ILIKE $${idx} OR e.name ILIKE $${idx} OR e.model ILIKE $${idx} OR e.serial_no ILIKE $${idx} OR e.manufacturer ILIKE $${idx})`);
  }
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  return { clause, params };
}

export async function listEquipment(db: Db, f: ListFilter): Promise<{ rows: EquipmentRow[]; total: number }> {
  const { clause, params } = buildEquipmentWhere(f);
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM non_medical_equipment e ${clause}`, params);
  const res = await db.query<EquipmentRow>(
    `${NME_SELECT} ${clause} ORDER BY e.updated_at DESC, e.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

/** 列表合计条：与 listEquipment 相同筛选条件下的设备数量与采购金额合计（无金额按 0 计，空结果 '0.00'）。 */
export async function equipmentSummary(db: Db, f: EquipmentWhereFilter): Promise<{ totalCount: number; totalAmount: string }> {
  const { clause, params } = buildEquipmentWhere(f);
  const res = await db.query<{ c: string; total: string }>(
    `SELECT count(*)::text AS c, COALESCE(SUM(e.purchase_amount), 0)::numeric(14, 2)::text AS total FROM non_medical_equipment e ${clause}`,
    params,
  );
  const row = res.rows[0];
  return { totalCount: Number(row?.c ?? 0), totalAmount: String(row?.total ?? '0.00') };
}

/**
 * CSV 导出：与 listEquipment 相同筛选与排序（updated_at DESC, id DESC），不分页；返回全量设备行（含关联名称）。
 * 与合计条共用 buildEquipmentWhere，保证「列表看到什么、导出就是什么」口径一致。
 */
export async function listEquipmentForExport(db: Db, f: EquipmentWhereFilter): Promise<EquipmentRow[]> {
  const { clause, params } = buildEquipmentWhere(f);
  const res = await db.query<EquipmentRow>(`${NME_SELECT} ${clause} ORDER BY e.updated_at DESC, e.id DESC`, params);
  return res.rows;
}

export async function findEquipmentById(db: Db, id: string): Promise<EquipmentRow | undefined> {
  const res = await db.query<EquipmentRow>(`${NME_SELECT} WHERE e.id = $1`, [id]);
  return res.rows[0];
}

export async function listEquipmentHistory(db: Db, equipmentId: string): Promise<EquipmentHistoryRow[]> {
  const res = await db.query<EquipmentHistoryRow>(
    `SELECT ${HISTORY_COLS} FROM non_medical_equipment_history WHERE non_medical_equipment_id = $1 ORDER BY decided_at ASC, id ASC`,
    [equipmentId],
  );
  return res.rows;
}

// ================= 表单下拉选项（仅启用中的基础档案） =================

export interface OptionRow {
  readonly id: string;
  readonly name: string;
}

export interface CategoryRefRow {
  id: string;
  name: string;
  ledger_type: string;
  is_active: boolean;
}

export async function findCategoryById(db: Db, id: string): Promise<CategoryRefRow | undefined> {
  const res = await db.query<CategoryRefRow>(`SELECT id, name, ledger_type, is_active FROM asset_categories WHERE id = $1`, [id]);
  return res.rows[0];
}

export async function listCategoryOptions(db: Db): Promise<OptionRow[]> {
  const res = await db.query<OptionRow>(`SELECT id, name FROM asset_categories WHERE is_active = true AND ledger_type = 'non_medical' ORDER BY sort_order ASC, id ASC`);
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

export async function listEquipmentOptions(db: Db): Promise<OptionRow[]> {
  const res = await db.query<OptionRow>(`SELECT id, asset_code || ' · ' || name AS name FROM non_medical_equipment ORDER BY updated_at DESC, id DESC LIMIT 500`);
  return res.rows;
}

export async function listBatchOptions(db: Db): Promise<OptionRow[]> {
  const res = await db.query<OptionRow>(`SELECT id, batch_no || ' · ' || status AS name FROM non_medical_equipment_intake_batches WHERE status IN ('draft', 'completed') ORDER BY intake_date DESC, id DESC LIMIT 500`);
  return res.rows;
}

// ================= 设备台账：写（runCommand 事务内） =================

export interface InsertEquipmentInput {
  readonly id: string;
  readonly assetCode: string;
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
  readonly intakeBatchId: string | null;
  readonly remark: string;
}

export async function insertEquipment(client: pg.PoolClient, i: InsertEquipmentInput): Promise<EquipmentRow> {
  const res = await client.query<EquipmentRow>(
    `INSERT INTO non_medical_equipment
       (id, asset_code, name, category_id, department_id, supplier_id, responsible_staff_id,
        model, serial_no, manufacturer, status, location, purchase_amount, purchased_at, warranty_until, intake_batch_id, remark, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::numeric, $14::timestamptz, $15::timestamptz, $16, $17, 1)
     RETURNING id, asset_code, name, category_id, department_id, supplier_id, responsible_staff_id,
               model, serial_no, manufacturer, status, location, purchase_amount::text AS purchase_amount,
               purchased_at, warranty_until, intake_batch_id, remark, version, created_at, updated_at`,
    [
      i.id,
      i.assetCode,
      i.name,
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
      i.intakeBatchId,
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
  readonly intakeBatchId: string | null;
  readonly remark: string;
}

/** 设备台账公共字段 UPDATE 片段（配合 tx.updateWithVersion：$1=id、$2=expectedVersion，业务列从 $3 开始）。 */
export function equipmentFieldsSet(f: EquipmentFieldsInput, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `name = $${s}, category_id = $${s + 1}, department_id = $${s + 2}, supplier_id = $${s + 3}, responsible_staff_id = $${s + 4},
      model = $${s + 5}, serial_no = $${s + 6}, manufacturer = $${s + 7}, status = $${s + 8}, location = $${s + 9},
      purchase_amount = $${s + 10}::numeric, purchased_at = $${s + 11}::timestamptz, warranty_until = $${s + 12}::timestamptz,
      intake_batch_id = $${s + 13}, remark = $${s + 14}`,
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
      f.intakeBatchId,
      f.remark,
    ],
  };
}

/** 变动审批通过后的归属/状态更新片段（$3 起：department_id / responsible_staff_id / status）。 */
export function equipmentAssignmentSet(startIndex = 3): string {
  const s = startIndex;
  return `department_id = $${s}, responsible_staff_id = $${s + 1}, status = $${s + 2}`;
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
    `INSERT INTO non_medical_equipment_history
       (non_medical_equipment_id, equipment_version, action, from_status, to_status, operator_id, operator_name, comment)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [h.equipmentId, h.equipmentVersion, h.action, h.fromStatus, h.toStatus, h.operatorId, h.operatorName, h.comment],
  );
}
