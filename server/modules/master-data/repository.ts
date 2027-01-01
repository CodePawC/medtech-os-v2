/** master-data 数据访问层（本模块唯一 SQL 位置，蓝图 §2.2 硬规则 2）：五类档案 + 资产分类 asset_categories（0016 由 equipment_categories 改名，ledger_type 区分 medical/non_medical/terminal）。 */
/** 所有函数接受 pg.Pool（只读查询）或 pg.PoolClient（runCommand 事务内读写）。 */
import type pg from 'pg';
import { conflict, ERROR_CODES } from '../../shared/errors.js';

export type Db = pg.Pool | pg.PoolClient;

export interface DepartmentRow {
  id: string;
  code: string;
  name: string;
  contact_name: string;
  contact_phone: string;
  description: string;
  sort_order: number;
  is_active: boolean;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface StaffRow {
  id: string;
  employee_no: string;
  name: string;
  department_id: string | null;
  department_name?: string | null;
  title: string;
  phone: string;
  email: string;
  is_active: boolean;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface SupplierRow {
  id: string;
  code: string;
  name: string;
  contact_name: string;
  contact_phone: string;
  email: string;
  address: string;
  is_active: boolean;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface DictionaryRow {
  category: string;
  code: string;
  label: string;
  sort_order: number;
  is_active: boolean;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface CategoryRow {
  id: string;
  name: string;
  description: string;
  sort_order: number;
  ledger_type: string;
  is_active: boolean;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface ListOptions {
  readonly q?: string;
  readonly isActive?: boolean;
  readonly departmentId?: string;
  readonly category?: string;
  readonly ledgerType?: string;
  readonly limit: number;
  readonly offset: number;
}

const DEPT_COLS = 'id, code, name, contact_name, contact_phone, description, sort_order, is_active, version, created_at, updated_at';
const STAFF_COLS =
  's.id, s.employee_no, s.name, s.department_id, d.name AS department_name, s.title, s.phone, s.email, s.is_active, s.version, s.created_at, s.updated_at';
const SUPPLIER_COLS = 'id, code, name, contact_name, contact_phone, email, address, is_active, version, created_at, updated_at';
const DICT_COLS = 'category, code, label, sort_order, is_active, version, created_at, updated_at';
const CAT_COLS = 'id, name, description, sort_order, ledger_type, is_active, version, created_at, updated_at';

function escapeLike(q: string): string {
  return q.trim().replace(/[\\%_]/g, '\\$&');
}

/** 通用分页查询：clause/params 由调用方按白名单拼接（仅参数化占位，不拼接用户输入）；ORDER BY 固定在 WHERE 之后。 */
async function paged<T extends pg.QueryResultRow>(
  db: Db,
  countSql: string,
  listSql: string,
  orderSql: string,
  clause: string,
  params: unknown[],
  limit: number,
  offset: number,
): Promise<{ rows: T[]; total: number }> {
  const total = await db.query<{ c: string }>(`${countSql} ${clause}`, params);
  const res = await db.query<T>(`${listSql} ${clause} ${orderSql} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, limit, offset]);
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

// ---- 读：列表 / 单条 ----

export async function listDepartments(db: Db, o: ListOptions): Promise<{ rows: DepartmentRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (o.isActive !== undefined) { params.push(o.isActive); where.push(`is_active = $${params.length}`); }
  if (o.q && o.q.trim() !== '') {
    params.push(`%${escapeLike(o.q)}%`);
    where.push(`(code ILIKE $${params.length} OR name ILIKE $${params.length} OR contact_name ILIKE $${params.length})`);
  }
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  return paged<DepartmentRow>(db, 'SELECT count(*)::text AS c FROM departments', `SELECT ${DEPT_COLS} FROM departments`, 'ORDER BY sort_order ASC, id ASC', clause, params, o.limit, o.offset);
}

export async function findDepartmentById(db: Db, id: string): Promise<DepartmentRow | undefined> {
  const res = await db.query<DepartmentRow>(`SELECT ${DEPT_COLS} FROM departments WHERE id = $1`, [id]);
  return res.rows[0];
}

export async function listStaff(db: Db, o: ListOptions): Promise<{ rows: StaffRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (o.isActive !== undefined) { params.push(o.isActive); where.push(`s.is_active = $${params.length}`); }
  if (o.departmentId !== undefined) { params.push(o.departmentId); where.push(`s.department_id = $${params.length}`); }
  if (o.q && o.q.trim() !== '') {
    params.push(`%${escapeLike(o.q)}%`);
    where.push(`(s.employee_no ILIKE $${params.length} OR s.name ILIKE $${params.length} OR s.phone ILIKE $${params.length} OR s.title ILIKE $${params.length})`);
  }
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const listSql = `SELECT ${STAFF_COLS} FROM staff s LEFT JOIN departments d ON d.id = s.department_id`;
  return paged<StaffRow>(db, 'SELECT count(*)::text AS c FROM staff s', listSql, 'ORDER BY s.is_active DESC, s.employee_no ASC, s.id ASC', clause, params, o.limit, o.offset);
}

export async function findStaffById(db: Db, id: string): Promise<StaffRow | undefined> {
  const res = await db.query<StaffRow>(`SELECT ${STAFF_COLS} FROM staff s LEFT JOIN departments d ON d.id = s.department_id WHERE s.id = $1`, [id]);
  return res.rows[0];
}

export async function listSuppliers(db: Db, o: ListOptions): Promise<{ rows: SupplierRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (o.isActive !== undefined) { params.push(o.isActive); where.push(`is_active = $${params.length}`); }
  if (o.q && o.q.trim() !== '') {
    params.push(`%${escapeLike(o.q)}%`);
    where.push(`(code ILIKE $${params.length} OR name ILIKE $${params.length} OR contact_name ILIKE $${params.length})`);
  }
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  return paged<SupplierRow>(db, 'SELECT count(*)::text AS c FROM suppliers', `SELECT ${SUPPLIER_COLS} FROM suppliers`, 'ORDER BY is_active DESC, code ASC, id ASC', clause, params, o.limit, o.offset);
}

export async function findSupplierById(db: Db, id: string): Promise<SupplierRow | undefined> {
  const res = await db.query<SupplierRow>(`SELECT ${SUPPLIER_COLS} FROM suppliers WHERE id = $1`, [id]);
  return res.rows[0];
}

export async function listDictionaries(db: Db, o: ListOptions): Promise<{ rows: DictionaryRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (o.isActive !== undefined) { params.push(o.isActive); where.push(`is_active = $${params.length}`); }
  if (o.category !== undefined) { params.push(o.category); where.push(`category = $${params.length}`); }
  if (o.q && o.q.trim() !== '') {
    params.push(`%${escapeLike(o.q)}%`);
    where.push(`(category ILIKE $${params.length} OR code ILIKE $${params.length} OR label ILIKE $${params.length})`);
  }
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  return paged<DictionaryRow>(db, 'SELECT count(*)::text AS c FROM dictionaries', `SELECT ${DICT_COLS} FROM dictionaries`, 'ORDER BY category ASC, sort_order ASC, code ASC', clause, params, o.limit, o.offset);
}

export async function findDictionary(db: Db, category: string, code: string): Promise<DictionaryRow | undefined> {
  const res = await db.query<DictionaryRow>(`SELECT ${DICT_COLS} FROM dictionaries WHERE category = $1 AND code = $2`, [category, code]);
  return res.rows[0];
}

export async function listCategories(db: Db, o: ListOptions): Promise<{ rows: CategoryRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (o.isActive !== undefined) { params.push(o.isActive); where.push(`is_active = $${params.length}`); }
  if (o.ledgerType !== undefined) { params.push(o.ledgerType); where.push(`ledger_type = $${params.length}`); }
  if (o.q && o.q.trim() !== '') {
    params.push(`%${escapeLike(o.q)}%`);
    where.push(`(id ILIKE $${params.length} OR name ILIKE $${params.length})`);
  }
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  return paged<CategoryRow>(db, 'SELECT count(*)::text AS c FROM asset_categories', `SELECT ${CAT_COLS} FROM asset_categories`, 'ORDER BY sort_order ASC, id ASC', clause, params, o.limit, o.offset);
}

export async function findCategoryById(db: Db, id: string): Promise<CategoryRow | undefined> {
  const res = await db.query<CategoryRow>(`SELECT ${CAT_COLS} FROM asset_categories WHERE id = $1`, [id]);
  return res.rows[0];
}

// ---- 写（runCommand 事务内） ----

export interface InsertDepartmentInput {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly contactName: string;
  readonly contactPhone: string;
  readonly description: string;
  readonly sortOrder: number;
}

export async function insertDepartment(client: pg.PoolClient, i: InsertDepartmentInput): Promise<DepartmentRow> {
  const res = await client.query<DepartmentRow>(
    `INSERT INTO departments (id, code, name, contact_name, contact_phone, description, sort_order, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 1) RETURNING ${DEPT_COLS}`,
    [i.id, i.code, i.name, i.contactName, i.contactPhone, i.description, i.sortOrder],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertDepartment returned no row');
  return row;
}

export interface DepartmentFieldsInput {
  readonly name: string;
  readonly contactName: string;
  readonly contactPhone: string;
  readonly description: string;
  readonly sortOrder: number;
  readonly isActive: boolean;
}

export function departmentFieldsSet(f: DepartmentFieldsInput, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `name = $${s}, contact_name = $${s + 1}, contact_phone = $${s + 2}, description = $${s + 3}, sort_order = $${s + 4}, is_active = $${s + 5}`,
    params: [f.name, f.contactName, f.contactPhone, f.description, f.sortOrder, f.isActive],
  };
}

export interface InsertStaffInput {
  readonly id: string;
  readonly employeeNo: string;
  readonly name: string;
  readonly departmentId: string | null;
  readonly title: string;
  readonly phone: string;
  readonly email: string;
}

export async function insertStaff(client: pg.PoolClient, i: InsertStaffInput): Promise<StaffRow> {
  const res = await client.query<StaffRow>(
    `INSERT INTO staff (id, employee_no, name, department_id, title, phone, email, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 1) RETURNING id, employee_no, name, department_id, NULL::text AS department_name, title, phone, email, is_active, version, created_at, updated_at`,
    [i.id, i.employeeNo, i.name, i.departmentId, i.title, i.phone, i.email],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertStaff returned no row');
  return row;
}

export interface StaffFieldsInput {
  readonly name: string;
  readonly departmentId: string | null;
  readonly title: string;
  readonly phone: string;
  readonly email: string;
  readonly isActive: boolean;
}

export function staffFieldsSet(f: StaffFieldsInput, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `name = $${s}, department_id = $${s + 1}, title = $${s + 2}, phone = $${s + 3}, email = $${s + 4}, is_active = $${s + 5}`,
    params: [f.name, f.departmentId, f.title, f.phone, f.email, f.isActive],
  };
}

export interface InsertSupplierInput {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly contactName: string;
  readonly contactPhone: string;
  readonly email: string;
  readonly address: string;
}

export async function insertSupplier(client: pg.PoolClient, i: InsertSupplierInput): Promise<SupplierRow> {
  const res = await client.query<SupplierRow>(
    `INSERT INTO suppliers (id, code, name, contact_name, contact_phone, email, address, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 1) RETURNING ${SUPPLIER_COLS}`,
    [i.id, i.code, i.name, i.contactName, i.contactPhone, i.email, i.address],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertSupplier returned no row');
  return row;
}

export interface SupplierFieldsInput {
  readonly name: string;
  readonly contactName: string;
  readonly contactPhone: string;
  readonly email: string;
  readonly address: string;
  readonly isActive: boolean;
}

export function supplierFieldsSet(f: SupplierFieldsInput, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `name = $${s}, contact_name = $${s + 1}, contact_phone = $${s + 2}, email = $${s + 3}, address = $${s + 4}, is_active = $${s + 5}`,
    params: [f.name, f.contactName, f.contactPhone, f.email, f.address, f.isActive],
  };
}

export interface InsertDictionaryInput {
  readonly category: string;
  readonly code: string;
  readonly label: string;
  readonly sortOrder: number;
}

export async function insertDictionary(client: pg.PoolClient, i: InsertDictionaryInput): Promise<DictionaryRow> {
  const res = await client.query<DictionaryRow>(
    `INSERT INTO dictionaries (category, code, label, sort_order, version) VALUES ($1, $2, $3, $4, 1) RETURNING ${DICT_COLS}`,
    [i.category, i.code, i.label, i.sortOrder],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertDictionary returned no row');
  return row;
}

export interface DictionaryFieldsInput {
  readonly label: string;
  readonly sortOrder: number;
  readonly isActive: boolean;
}

/** 字典复合主键 (category, code) 的行锁查询（事务内 FOR UPDATE）。 */
export async function lockDictionary(client: pg.PoolClient, category: string, code: string): Promise<DictionaryRow | undefined> {
  const res = await client.query<DictionaryRow>(
    `SELECT ${DICT_COLS} FROM dictionaries WHERE category = $1 AND code = $2 FOR UPDATE`,
    [category, code],
  );
  return res.rows[0];
}

/** 字典自定义乐观锁更新（复合主键无法用 tx.updateWithVersion；不匹配抛 409 VERSION_CONFLICT）。 */
export async function updateDictionaryWithVersion(
  client: pg.PoolClient,
  category: string,
  code: string,
  expectedVersion: number,
  f: DictionaryFieldsInput,
): Promise<number> {
  const res = await client.query<{ version: number }>(
    `UPDATE dictionaries SET label = $3, sort_order = $4, is_active = $5, version = version + 1, updated_at = now()
      WHERE category = $1 AND code = $2 AND version = $6 RETURNING version`,
    [category, code, f.label, f.sortOrder, f.isActive, expectedVersion],
  );
  const row = res.rows[0];
  if (!row) throw conflict(ERROR_CODES.VERSION_CONFLICT, '版本冲突，请刷新后重试', { expectedVersion });
  return row.version;
}

export interface InsertCategoryInput {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly sortOrder: number;
  readonly ledgerType: string;
}

export async function insertCategory(client: pg.PoolClient, i: InsertCategoryInput): Promise<CategoryRow> {
  const res = await client.query<CategoryRow>(
    `INSERT INTO asset_categories (id, name, description, sort_order, ledger_type, version) VALUES ($1, $2, $3, $4, $5, 1) RETURNING ${CAT_COLS}`,
    [i.id, i.name, i.description, i.sortOrder, i.ledgerType],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertCategory returned no row');
  return row;
}

export interface CategoryFieldsInput {
  readonly name: string;
  readonly description: string;
  readonly sortOrder: number;
  readonly ledgerType: string;
  readonly isActive: boolean;
}

export function categoryFieldsSet(f: CategoryFieldsInput, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `name = $${s}, description = $${s + 1}, sort_order = $${s + 2}, ledger_type = $${s + 3}, is_active = $${s + 4}`,
    params: [f.name, f.description, f.sortOrder, f.ledgerType, f.isActive],
  };
}
