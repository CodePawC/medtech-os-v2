/**
 * lifecycle 数据访问层（一）：公共 WHERE/分页辅助 + 维保计划/记录、强检。
 * 其余域见 repository-instruments.ts（计量/校准/下拉）、repository-ops.ts（报废/调配）、repository-parts.ts（备件）。
 * 所有函数接受 pg.Pool（只读）或 pg.PoolClient（runCommand 事务内）。
 */
import type pg from 'pg';

export type Db = pg.Pool | pg.PoolClient;
export interface ListResult<T> {
  rows: T[];
  total: number;
}

export interface MaintenancePlanRow {
  id: string;
  name: string;
  equipment_id: string;
  equipment_name?: string;
  equipment_asset_code?: string;
  supplier_id: string | null;
  supplier_name?: string | null;
  frequency: string;
  next_due_date: Date | string | null;
  description: string;
  status: string;
  created_by: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface MaintenanceRecordRow {
  id: string;
  plan_id: string | null;
  plan_name?: string | null;
  equipment_id: string;
  equipment_name?: string;
  equipment_asset_code?: string;
  maintenance_type: string;
  performed_on: Date | string;
  performed_by_name: string;
  cost: string;
  summary: string;
  status: string;
  created_by: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface MandatoryRow {
  id: string;
  equipment_id: string;
  equipment_name?: string;
  equipment_asset_code?: string;
  inspection_type: string;
  cycle_months: number;
  last_inspected_on: Date | string | null;
  next_due_on: Date | string | null;
  certificate_no: string;
  agency_name: string;
  result: string;
  status: string;
  note: string;
  created_by: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

/** 列表查询 WHERE 构造器（参数化占位符，避免字符串拼接注入）。 */
export class Where {
  readonly parts: string[] = [];
  readonly params: unknown[] = [];
  eq(col: string, v: unknown): this {
    if (v !== undefined) {
      this.params.push(v);
      this.parts.push(`${col} = $${this.params.length}`);
    }
    return this;
  }
  like(cols: string[], q?: string): this {
    if (q !== undefined && q.trim() !== '') {
      this.params.push(`%${q.trim().replace(/[\\%_]/g, '\\$&')}%`);
      const i = this.params.length;
      this.parts.push(`(${cols.map((c) => `${c} ILIKE $${i}`).join(' OR ')})`);
    }
    return this;
  }
  sql(): string {
    return this.parts.length > 0 ? `WHERE ${this.parts.join(' AND ')}` : '';
  }
}

export async function paged<T extends pg.QueryResultRow>(db: Db, countFrom: string, selectSql: string, w: Where, orderBy: string, limit: number, offset: number): Promise<ListResult<T>> {
  const clause = w.sql();
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c ${countFrom} ${clause}`, w.params);
  const res = await db.query<T>(`${selectSql} ${clause} ORDER BY ${orderBy} LIMIT $${w.params.length + 1} OFFSET $${w.params.length + 2}`, [
    ...w.params,
    limit,
    offset,
  ]);
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

const PLAN_FROM = 'FROM lifecycle_maintenance_plans p JOIN medical_equipment e ON e.id = p.equipment_id';
const PLAN_SELECT = `SELECT p.id, p.name, p.equipment_id, e.name AS equipment_name, e.asset_code AS equipment_asset_code,
  p.supplier_id, s.name AS supplier_name, p.frequency, p.next_due_date, p.description, p.status,
  p.created_by, p.version, p.created_at, p.updated_at ${PLAN_FROM} LEFT JOIN suppliers s ON s.id = p.supplier_id`;

const RECORD_FROM = 'FROM lifecycle_maintenance_records r JOIN medical_equipment e ON e.id = r.equipment_id';
const RECORD_SELECT = `SELECT r.id, r.plan_id, p.name AS plan_name, r.equipment_id, e.name AS equipment_name, e.asset_code AS equipment_asset_code,
  r.maintenance_type, r.performed_on, r.performed_by_name, r.cost, r.summary, r.status,
  r.created_by, r.version, r.created_at, r.updated_at ${RECORD_FROM} LEFT JOIN lifecycle_maintenance_plans p ON p.id = r.plan_id`;

const MANDATORY_FROM = 'FROM lifecycle_mandatory_inspections m JOIN medical_equipment e ON e.id = m.equipment_id';
const MANDATORY_SELECT = `SELECT m.id, m.equipment_id, e.name AS equipment_name, e.asset_code AS equipment_asset_code,
  m.inspection_type, m.cycle_months, m.last_inspected_on, m.next_due_on, m.certificate_no, m.agency_name,
  m.result, m.status, m.note, m.created_by, m.version, m.created_at, m.updated_at ${MANDATORY_FROM}`;

// ---- 维保计划 ----

export interface MaintenancePlanFilter {
  readonly q?: string;
  readonly equipmentId?: string;
  readonly status?: string;
  readonly frequency?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listMaintenancePlans(db: Db, f: MaintenancePlanFilter): Promise<ListResult<MaintenancePlanRow>> {
  const w = new Where()
    .eq('p.equipment_id', f.equipmentId)
    .eq('p.status', f.status)
    .eq('p.frequency', f.frequency)
    .like(['p.id', 'p.name', 'p.description', 'e.name', 'e.asset_code'], f.q);
  return paged<MaintenancePlanRow>(db, PLAN_FROM, PLAN_SELECT, w, 'p.next_due_date ASC NULLS LAST, p.updated_at DESC, p.id DESC', f.limit, f.offset);
}

export async function findMaintenancePlanById(db: Db, id: string): Promise<MaintenancePlanRow | undefined> {
  const res = await db.query<MaintenancePlanRow>(`${PLAN_SELECT} WHERE p.id = $1`, [id]);
  return res.rows[0];
}

export interface MaintenancePlanInput {
  readonly name: string;
  readonly equipmentId: string;
  readonly supplierId: string | null;
  readonly frequency: string;
  readonly nextDueDate: string | null;
  readonly description: string;
}

export async function insertMaintenancePlan(client: pg.PoolClient, i: MaintenancePlanInput & { id: string; createdBy: string }): Promise<void> {
  await client.query(
    `INSERT INTO lifecycle_maintenance_plans (id, name, equipment_id, supplier_id, frequency, next_due_date, description, status, created_by, version)
     VALUES ($1, $2, $3, $4, $5, $6::date, $7, 'active', $8, 1)`,
    [i.id, i.name, i.equipmentId, i.supplierId, i.frequency, i.nextDueDate, i.description, i.createdBy],
  );
}

export function maintenancePlanFieldsSet(f: MaintenancePlanInput, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `name = $${s}, equipment_id = $${s + 1}, supplier_id = $${s + 2}, frequency = $${s + 3}, next_due_date = $${s + 4}::date, description = $${s + 5}`,
    params: [f.name, f.equipmentId, f.supplierId, f.frequency, f.nextDueDate, f.description],
  };
}

export function statusFieldsSet(status: string, startIndex = 3): { setSql: string; params: unknown[] } {
  return { setSql: `status = $${startIndex}`, params: [status] };
}

/** 登记维保记录后推进启用中计划的 next_due_date（startIndex 与 updateWithVersion 的 version 参数占位对齐）。 */
export function planNextDueFieldsSet(nextDueDate: string, startIndex = 3): { setSql: string; params: unknown[] } {
  return { setSql: `next_due_date = $${startIndex}::date`, params: [nextDueDate] };
}

// ---- 维保记录 ----

export interface MaintenanceRecordFilter {
  readonly q?: string;
  readonly equipmentId?: string;
  readonly planId?: string;
  readonly status?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listMaintenanceRecords(db: Db, f: MaintenanceRecordFilter): Promise<ListResult<MaintenanceRecordRow>> {
  const w = new Where()
    .eq('r.equipment_id', f.equipmentId)
    .eq('r.plan_id', f.planId)
    .eq('r.status', f.status)
    .like(['r.id', 'r.summary', 'r.performed_by_name', 'e.name'], f.q);
  return paged<MaintenanceRecordRow>(db, RECORD_FROM, RECORD_SELECT, w, 'r.performed_on DESC, r.id DESC', f.limit, f.offset);
}

export async function findMaintenanceRecordById(db: Db, id: string): Promise<MaintenanceRecordRow | undefined> {
  const res = await db.query<MaintenanceRecordRow>(`${RECORD_SELECT} WHERE r.id = $1`, [id]);
  return res.rows[0];
}

export interface MaintenanceRecordInput {
  readonly planId: string | null;
  readonly equipmentId: string;
  readonly maintenanceType: string;
  readonly performedOn: string;
  readonly performedByName: string;
  readonly cost: string;
  readonly summary: string;
}

export async function insertMaintenanceRecord(client: pg.PoolClient, i: MaintenanceRecordInput & { id: string; createdBy: string }): Promise<void> {
  await client.query(
    `INSERT INTO lifecycle_maintenance_records
       (id, plan_id, equipment_id, maintenance_type, performed_on, performed_by_name, cost, summary, status, created_by, version)
     VALUES ($1, $2, $3, $4, $5::date, $6, $7::numeric, $8, 'completed', $9, 1)`,
    [i.id, i.planId, i.equipmentId, i.maintenanceType, i.performedOn, i.performedByName, i.cost, i.summary, i.createdBy],
  );
}

// ---- 强检 ----

export interface MandatoryFilter {
  readonly q?: string;
  readonly equipmentId?: string;
  readonly status?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listMandatory(db: Db, f: MandatoryFilter): Promise<ListResult<MandatoryRow>> {
  const w = new Where()
    .eq('m.equipment_id', f.equipmentId)
    .eq('m.status', f.status)
    .like(['m.id', 'm.inspection_type', 'm.certificate_no', 'm.agency_name', 'e.name'], f.q);
  return paged<MandatoryRow>(db, MANDATORY_FROM, MANDATORY_SELECT, w, 'm.next_due_on ASC NULLS LAST, m.id DESC', f.limit, f.offset);
}

export async function findMandatoryById(db: Db, id: string): Promise<MandatoryRow | undefined> {
  const res = await db.query<MandatoryRow>(`${MANDATORY_SELECT} WHERE m.id = $1`, [id]);
  return res.rows[0];
}

export interface MandatoryInput {
  readonly equipmentId: string;
  readonly inspectionType: string;
  readonly cycleMonths: number;
  readonly lastInspectedOn: string | null;
  readonly nextDueOn: string | null;
  readonly certificateNo: string;
  readonly agencyName: string;
  readonly result: string;
  readonly status: string;
  readonly note: string;
}

export async function insertMandatory(client: pg.PoolClient, i: MandatoryInput & { id: string; createdBy: string }): Promise<void> {
  await client.query(
    `INSERT INTO lifecycle_mandatory_inspections
       (id, equipment_id, inspection_type, cycle_months, last_inspected_on, next_due_on, certificate_no, agency_name, result, status, note, created_by, version)
     VALUES ($1, $2, $3, $4, $5::date, $6::date, $7, $8, $9, $10, $11, $12, 1)`,
    [i.id, i.equipmentId, i.inspectionType, i.cycleMonths, i.lastInspectedOn, i.nextDueOn, i.certificateNo, i.agencyName, i.result, i.status, i.note, i.createdBy],
  );
}

export function mandatoryFieldsSet(f: MandatoryInput, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql:
      `equipment_id = $${s}, inspection_type = $${s + 1}, cycle_months = $${s + 2}, last_inspected_on = $${s + 3}::date, next_due_on = $${s + 4}::date, ` +
      `certificate_no = $${s + 5}, agency_name = $${s + 6}, result = $${s + 7}, status = $${s + 8}, note = $${s + 9}`,
    params: [f.equipmentId, f.inspectionType, f.cycleMonths, f.lastInspectedOn, f.nextDueOn, f.certificateNo, f.agencyName, f.result, f.status, f.note],
  };
}

export interface MandatoryRecordInput {
  readonly result: string;
  readonly lastInspectedOn: string;
  readonly nextDueOn: string;
  readonly certificateNo: string;
  readonly agencyName: string;
  readonly note: string;
}

export function mandatoryRecordFieldsSet(f: MandatoryRecordInput, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `status = 'certified', result = $${s}, last_inspected_on = $${s + 1}::date, next_due_on = $${s + 2}::date, certificate_no = $${s + 3}, agency_name = $${s + 4}, note = $${s + 5}`,
    params: [f.result, f.lastInspectedOn, f.nextDueOn, f.certificateNo, f.agencyName, f.note],
  };
}
