/**
 * lifecycle 数据访问层（二）：报废申请/处置单、借用/应急调配与流转日志、备件目录/库存/出入库流水。
 * 与 repository.ts 共用 Where/paged（此处不重复实现）。
 */
import type pg from 'pg';
import { paged, Where, type Db, type ListResult } from './repository.js';

export interface ScrapRequestRow {
  id: string;
  equipment_id: string;
  equipment_name?: string;
  equipment_asset_code?: string;
  approval_id: string | null;
  reason: string;
  appraisal_note: string;
  salvage_value: string;
  suggested_method: string;
  status: string;
  decided_at: Date | null;
  decided_by: string | null;
  decided_by_name?: string | null;
  decision_note: string;
  created_by: string;
  version: number;
  created_at: Date;
  updated_at: Date;
  disposal_id?: string | null;
  disposed_on?: Date | string | null;
  disposal_method?: string | null;
  salvage_income?: string | null;
  handled_by?: string | null;
  handled_by_name?: string | null;
  disposal_remark?: string | null;
  disposal_version?: number | null;
  disposal_created_at?: Date | null;
  disposal_updated_at?: Date | null;
}

export interface DisposalRow {
  id: string;
  scrap_request_id: string;
  disposed_on: Date | string;
  disposal_method: string;
  salvage_income: string;
  handled_by: string;
  handled_by_name: string;
  remark: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface LoanRow {
  id: string;
  equipment_id: string;
  equipment_name?: string;
  equipment_asset_code?: string;
  from_department_id: string | null;
  from_department_name?: string | null;
  to_department_id: string | null;
  to_department_name?: string | null;
  borrower_name: string;
  borrower_phone: string;
  reason: string;
  loaned_on: Date | string | null;
  due_on: Date | string;
  returned_on: Date | string | null;
  status: string;
  approval_id: string | null;
  extension_count: number;
  created_by: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface LoanEventRow {
  id: string;
  loan_id: string;
  loan_version: number;
  action: string;
  from_status: string | null;
  to_status: string;
  operator_id: string;
  operator_name: string;
  comment: string;
  decided_at: Date;
  created_at: Date;
}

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

// ---- 报废申请 ----

const SCRAP_FROM = 'FROM lifecycle_scrap_requests s JOIN equipment e ON e.id = s.equipment_id';
const SCRAP_SELECT = `SELECT s.id, s.equipment_id, e.name AS equipment_name, e.asset_code AS equipment_asset_code,
  s.approval_id, s.reason, s.appraisal_note, s.salvage_value, s.suggested_method, s.status,
  s.decided_at, s.decided_by, u.display_name AS decided_by_name, s.decision_note, s.created_by,
  s.version, s.created_at, s.updated_at,
  d.id AS disposal_id, d.disposed_on, d.disposal_method, d.salvage_income, d.handled_by, d.handled_by_name,
  d.remark AS disposal_remark, d.version AS disposal_version, d.created_at AS disposal_created_at, d.updated_at AS disposal_updated_at
  ${SCRAP_FROM} LEFT JOIN users u ON u.id = s.decided_by LEFT JOIN lifecycle_scrap_disposals d ON d.scrap_request_id = s.id`;

export interface ScrapFilter {
  readonly q?: string;
  readonly equipmentId?: string;
  readonly status?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listScrapRequests(db: Db, f: ScrapFilter): Promise<ListResult<ScrapRequestRow>> {
  const w = new Where()
    .eq('s.equipment_id', f.equipmentId)
    .eq('s.status', f.status)
    .like(['s.id', 's.reason', 's.appraisal_note', 's.approval_id', 'e.name', 'e.asset_code'], f.q);
  return paged<ScrapRequestRow>(db, SCRAP_FROM, SCRAP_SELECT, w, 's.updated_at DESC, s.id DESC', f.limit, f.offset);
}

export async function findScrapRequestById(db: Db, id: string): Promise<ScrapRequestRow | undefined> {
  const res = await db.query<ScrapRequestRow>(`${SCRAP_SELECT} WHERE s.id = $1`, [id]);
  return res.rows[0];
}

export interface ScrapInput {
  readonly equipmentId: string;
  readonly approvalId: string | null;
  readonly reason: string;
  readonly appraisalNote: string;
  readonly salvageValue: string;
  readonly suggestedMethod: string;
}

export async function insertScrapRequest(client: pg.PoolClient, i: ScrapInput & { id: string; createdBy: string }): Promise<void> {
  await client.query(
    `INSERT INTO lifecycle_scrap_requests
       (id, equipment_id, approval_id, reason, appraisal_note, salvage_value, suggested_method, status, created_by, version)
     VALUES ($1, $2, $3, $4, $5, $6::numeric, $7, 'draft', $8, 1)`,
    [i.id, i.equipmentId, i.approvalId, i.reason, i.appraisalNote, i.salvageValue, i.suggestedMethod, i.createdBy],
  );
}

export function scrapFieldsSet(f: ScrapInput, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `equipment_id = $${s}, approval_id = $${s + 1}, reason = $${s + 2}, appraisal_note = $${s + 3}, salvage_value = $${s + 4}::numeric, suggested_method = $${s + 5}`,
    params: [f.equipmentId, f.approvalId, f.reason, f.appraisalNote, f.salvageValue, f.suggestedMethod],
  };
}

export function scrapSubmitFieldsSet(approvalId: string | null, startIndex = 3): { setSql: string; params: unknown[] } {
  return { setSql: `status = 'pending', approval_id = COALESCE($${startIndex}, approval_id)`, params: [approvalId] };
}

export function scrapDecisionFieldsSet(status: 'approved' | 'rejected', decidedBy: string, decisionNote: string, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `status = $${s}, decided_at = now(), decided_by = $${s + 1}, decision_note = $${s + 2}`,
    params: [status, decidedBy, decisionNote],
  };
}

export function scrapDisposeFieldsSet(startIndex = 3): { setSql: string; params: unknown[] } {
  return { setSql: `status = 'disposed'`, params: [] };
}

export interface DisposalInput {
  readonly scrapRequestId: string;
  readonly disposedOn: string;
  readonly disposalMethod: string;
  readonly salvageIncome: string;
  readonly handledBy: string;
  readonly handledByName: string;
  readonly remark: string;
}

export async function insertDisposal(client: pg.PoolClient, i: DisposalInput & { id: string }): Promise<void> {
  await client.query(
    `INSERT INTO lifecycle_scrap_disposals
       (id, scrap_request_id, disposed_on, disposal_method, salvage_income, handled_by, handled_by_name, remark, version)
     VALUES ($1, $2, $3::date, $4, $5::numeric, $6, $7, $8, 1)`,
    [i.id, i.scrapRequestId, i.disposedOn, i.disposalMethod, i.salvageIncome, i.handledBy, i.handledByName, i.remark],
  );
}

// ---- 借用 / 应急调配 ----

const LOAN_FROM = 'FROM lifecycle_loans l JOIN equipment e ON e.id = l.equipment_id';
const LOAN_SELECT = `SELECT l.id, l.equipment_id, e.name AS equipment_name, e.asset_code AS equipment_asset_code,
  l.from_department_id, fd.name AS from_department_name, l.to_department_id, td.name AS to_department_name,
  l.borrower_name, l.borrower_phone, l.reason, l.loaned_on, l.due_on, l.returned_on, l.status, l.approval_id,
  l.extension_count, l.created_by, l.version, l.created_at, l.updated_at
  ${LOAN_FROM} LEFT JOIN departments fd ON fd.id = l.from_department_id LEFT JOIN departments td ON td.id = l.to_department_id`;

export interface LoanFilter {
  readonly q?: string;
  readonly equipmentId?: string;
  readonly status?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listLoans(db: Db, f: LoanFilter): Promise<ListResult<LoanRow>> {
  const w = new Where()
    .eq('l.equipment_id', f.equipmentId)
    .eq('l.status', f.status)
    .like(['l.id', 'l.borrower_name', 'l.borrower_phone', 'l.reason', 'l.approval_id', 'e.name', 'e.asset_code'], f.q);
  return paged<LoanRow>(db, LOAN_FROM, LOAN_SELECT, w, 'l.due_on ASC, l.id DESC', f.limit, f.offset);
}

export async function findLoanById(db: Db, id: string): Promise<LoanRow | undefined> {
  const res = await db.query<LoanRow>(`${LOAN_SELECT} WHERE l.id = $1`, [id]);
  return res.rows[0];
}

export interface LoanInput {
  readonly equipmentId: string;
  readonly fromDepartmentId: string | null;
  readonly toDepartmentId: string | null;
  readonly borrowerName: string;
  readonly borrowerPhone: string;
  readonly reason: string;
  readonly loanedOn: string | null;
  readonly dueOn: string;
  readonly approvalId: string | null;
}

export async function insertLoan(client: pg.PoolClient, i: LoanInput & { id: string; createdBy: string }): Promise<void> {
  await client.query(
    `INSERT INTO lifecycle_loans
       (id, equipment_id, from_department_id, to_department_id, borrower_name, borrower_phone, reason,
        loaned_on, due_on, status, approval_id, extension_count, created_by, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9::date, 'pending', $10, 0, $11, 1)`,
    [i.id, i.equipmentId, i.fromDepartmentId, i.toDepartmentId, i.borrowerName, i.borrowerPhone, i.reason, i.loanedOn, i.dueOn, i.approvalId, i.createdBy],
  );
}

export function loanStatusFieldsSet(status: string, startIndex = 3): { setSql: string; params: unknown[] } {
  return { setSql: `status = $${startIndex}`, params: [status] };
}

export function loanLoanFieldsSet(loanedOn: string, startIndex = 3): { setSql: string; params: unknown[] } {
  return { setSql: `status = 'loaned', loaned_on = $${startIndex}::date`, params: [loanedOn] };
}

export function loanReturnFieldsSet(returnedOn: string, startIndex = 3): { setSql: string; params: unknown[] } {
  return { setSql: `status = 'returned', returned_on = $${startIndex}::date`, params: [returnedOn] };
}

export function loanExtendFieldsSet(dueOn: string, approvalId: string | null, startIndex = 3): { setSql: string; params: unknown[] } {
  return {
    setSql: `due_on = $${startIndex}::date, approval_id = COALESCE($${startIndex + 1}, approval_id), extension_count = extension_count + 1`,
    params: [dueOn, approvalId],
  };
}

export interface LoanEventInput {
  readonly loanId: string;
  readonly loanVersion: number;
  readonly action: string;
  readonly fromStatus: string | null;
  readonly toStatus: string;
  readonly operatorId: string;
  readonly operatorName: string;
  readonly comment: string;
}

export async function insertLoanEvent(client: pg.PoolClient, i: LoanEventInput): Promise<void> {
  await client.query(
    `INSERT INTO lifecycle_loan_events (loan_id, loan_version, action, from_status, to_status, operator_id, operator_name, comment, decided_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())`,
    [i.loanId, i.loanVersion, i.action, i.fromStatus, i.toStatus, i.operatorId, i.operatorName, i.comment],
  );
}

export async function listLoanEvents(db: Db, loanId: string): Promise<LoanEventRow[]> {
  const res = await db.query<LoanEventRow>(
    `SELECT id::text AS id, loan_id, loan_version, action, from_status, to_status, operator_id, operator_name, comment, decided_at, created_at
       FROM lifecycle_loan_events WHERE loan_id = $1 ORDER BY decided_at ASC, id ASC`,
    [loanId],
  );
  return res.rows;
}

// ---- 备件目录 / 库存 / 流水 ----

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
  await client.query(
    `INSERT INTO lifecycle_spare_part_stock (part_id, quantity, location, version) VALUES ($1, 0, $2, 1)`,
    [i.id, i.location],
  );
}
