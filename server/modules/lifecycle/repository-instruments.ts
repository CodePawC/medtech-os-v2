/**
 * lifecycle 数据访问层（二）：计量器具、校准记录、表单下拉选项。
 * 公共 Where/paged/ListResult 见 repository.ts。
 */
import type pg from 'pg';
import { paged, Where, type Db, type ListResult } from './repository.js';

export interface InstrumentRow {
  id: string;
  code: string;
  name: string;
  equipment_id: string | null;
  equipment_name?: string | null;
  equipment_asset_code?: string | null;
  department_id: string | null;
  department_name?: string | null;
  model: string;
  range_text: string;
  accuracy_class: string;
  calibration_cycle_months: number;
  last_calibrated_on: Date | string | null;
  next_due_on: Date | string | null;
  status: string;
  note: string;
  created_by: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface CalibrationRow {
  id: string;
  instrument_id: string;
  instrument_name?: string;
  calibrated_on: Date | string;
  result: string;
  certificate_no: string;
  agency_name: string;
  cost: string;
  calibrated_by: string;
  calibrated_by_name: string;
  note: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

const INSTRUMENT_FROM = 'FROM lifecycle_measuring_instruments i LEFT JOIN medical_equipment e ON e.id = i.equipment_id';
const INSTRUMENT_SELECT = `SELECT i.id, i.code, i.name, i.equipment_id, e.name AS equipment_name, e.asset_code AS equipment_asset_code,
  i.department_id, d.name AS department_name, i.model, i.range_text, i.accuracy_class,
  i.calibration_cycle_months, i.last_calibrated_on, i.next_due_on, i.status, i.note,
  i.created_by, i.version, i.created_at, i.updated_at ${INSTRUMENT_FROM} LEFT JOIN departments d ON d.id = i.department_id`;

const CALIBRATION_FROM = 'FROM lifecycle_calibration_records c JOIN lifecycle_measuring_instruments i ON i.id = c.instrument_id';
const CALIBRATION_SELECT = `SELECT c.id, c.instrument_id, i.name AS instrument_name, c.calibrated_on, c.result, c.certificate_no,
  c.agency_name, c.cost, c.calibrated_by, c.calibrated_by_name, c.note,
  c.version, c.created_at, c.updated_at ${CALIBRATION_FROM}`;

export interface InstrumentFilter {
  readonly q?: string;
  readonly equipmentId?: string;
  readonly departmentId?: string;
  readonly status?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listInstruments(db: Db, f: InstrumentFilter): Promise<ListResult<InstrumentRow>> {
  const w = new Where()
    .eq('i.equipment_id', f.equipmentId)
    .eq('i.department_id', f.departmentId)
    .eq('i.status', f.status)
    .like(['i.id', 'i.code', 'i.name', 'i.model', 'e.name'], f.q);
  return paged<InstrumentRow>(db, INSTRUMENT_FROM, INSTRUMENT_SELECT, w, 'i.next_due_on ASC NULLS LAST, i.updated_at DESC, i.id DESC', f.limit, f.offset);
}

export async function findInstrumentById(db: Db, id: string): Promise<InstrumentRow | undefined> {
  const res = await db.query<InstrumentRow>(`${INSTRUMENT_SELECT} WHERE i.id = $1`, [id]);
  return res.rows[0];
}

export interface InstrumentInput {
  readonly code: string;
  readonly name: string;
  readonly equipmentId: string | null;
  readonly departmentId: string | null;
  readonly model: string;
  readonly rangeText: string;
  readonly accuracyClass: string;
  readonly calibrationCycleMonths: number;
  readonly lastCalibratedOn: string | null;
  readonly nextDueOn: string | null;
  readonly status: string;
  readonly note: string;
}

export async function insertInstrument(client: pg.PoolClient, i: InstrumentInput & { id: string; createdBy: string }): Promise<void> {
  await client.query(
    `INSERT INTO lifecycle_measuring_instruments
       (id, code, name, equipment_id, department_id, model, range_text, accuracy_class, calibration_cycle_months,
        last_calibrated_on, next_due_on, status, note, created_by, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::date, $11::date, $12, $13, $14, 1)`,
    [
      i.id, i.code, i.name, i.equipmentId, i.departmentId, i.model, i.rangeText, i.accuracyClass,
      i.calibrationCycleMonths, i.lastCalibratedOn, i.nextDueOn, i.status, i.note, i.createdBy,
    ],
  );
}

export function instrumentFieldsSet(f: InstrumentInput, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql:
      `code = $${s}, name = $${s + 1}, equipment_id = $${s + 2}, department_id = $${s + 3}, model = $${s + 4}, range_text = $${s + 5}, ` +
      `accuracy_class = $${s + 6}, calibration_cycle_months = $${s + 7}, last_calibrated_on = $${s + 8}::date, next_due_on = $${s + 9}::date, status = $${s + 10}, note = $${s + 11}`,
    params: [f.code, f.name, f.equipmentId, f.departmentId, f.model, f.rangeText, f.accuracyClass, f.calibrationCycleMonths, f.lastCalibratedOn, f.nextDueOn, f.status, f.note],
  };
}

export function instrumentCalibrationFieldsSet(lastCalibratedOn: string, nextDueOn: string, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return { setSql: `last_calibrated_on = $${s}::date, next_due_on = $${s + 1}::date`, params: [lastCalibratedOn, nextDueOn] };
}

export async function listCalibrations(db: Db, instrumentId: string, limit: number, offset: number): Promise<ListResult<CalibrationRow>> {
  const w = new Where().eq('c.instrument_id', instrumentId);
  return paged<CalibrationRow>(db, CALIBRATION_FROM, CALIBRATION_SELECT, w, 'c.calibrated_on DESC, c.id DESC', limit, offset);
}

export async function findCalibrationById(db: Db, id: string): Promise<CalibrationRow | undefined> {
  const res = await db.query<CalibrationRow>(`${CALIBRATION_SELECT} WHERE c.id = $1`, [id]);
  return res.rows[0];
}

export interface CalibrationInput {
  readonly instrumentId: string;
  readonly calibratedOn: string;
  readonly result: string;
  readonly certificateNo: string;
  readonly agencyName: string;
  readonly cost: string;
  readonly calibratedBy: string;
  readonly calibratedByName: string;
  readonly note: string;
}

export async function insertCalibration(client: pg.PoolClient, i: CalibrationInput & { id: string }): Promise<void> {
  await client.query(
    `INSERT INTO lifecycle_calibration_records
       (id, instrument_id, calibrated_on, result, certificate_no, agency_name, cost, calibrated_by, calibrated_by_name, note, version)
     VALUES ($1, $2, $3::date, $4, $5, $6, $7::numeric, $8, $9, $10, 1)`,
    [i.id, i.instrumentId, i.calibratedOn, i.result, i.certificateNo, i.agencyName, i.cost, i.calibratedBy, i.calibratedByName, i.note],
  );
}

// ---- 表单下拉选项 ----

export interface EquipmentOptionRow {
  readonly id: string;
  readonly name: string;
  readonly assetCode: string;
}

export async function listEquipmentOptions(db: Db): Promise<EquipmentOptionRow[]> {
  const res = await db.query<EquipmentOptionRow>(`SELECT id, name, asset_code AS "assetCode" FROM medical_equipment ORDER BY asset_code ASC, id ASC`);
  return res.rows;
}

export interface NamedOptionRow {
  readonly id: string;
  readonly name: string;
}

export async function listDepartmentOptions(db: Db): Promise<NamedOptionRow[]> {
  const res = await db.query<NamedOptionRow>(`SELECT id, name FROM departments WHERE is_active = true ORDER BY sort_order ASC, id ASC`);
  return res.rows;
}

export async function listSupplierOptions(db: Db): Promise<NamedOptionRow[]> {
  const res = await db.query<NamedOptionRow>(`SELECT id, name FROM suppliers ORDER BY name ASC, id ASC`);
  return res.rows;
}

export interface PlanOptionRow {
  readonly id: string;
  readonly name: string;
  readonly equipmentId: string;
}

export async function listActiveMaintenancePlanOptions(db: Db): Promise<PlanOptionRow[]> {
  const res = await db.query<PlanOptionRow>(
    `SELECT id, name, equipment_id AS "equipmentId" FROM lifecycle_maintenance_plans WHERE status = 'active' ORDER BY name ASC, id ASC`,
  );
  return res.rows;
}
