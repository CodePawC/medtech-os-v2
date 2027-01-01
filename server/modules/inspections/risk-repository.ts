/**
 * inspections 数据访问层（二）：风险待办 inspection_risks + 流转日志 inspection_risk_logs。
 * 本模块唯一允许出现 SQL 的位置（蓝图 §2.2 硬规则 2）；巡检计划/任务 SQL 见 repository.ts。
 */
import type pg from 'pg';
import type { Db } from './repository.js';

export interface RiskRow {
  id: string;
  task_id: string | null;
  equipment_id: string;
  equipment_name?: string;
  equipment_asset_code?: string;
  department_id: string | null;
  department_name?: string | null;
  title: string;
  description: string;
  severity: string;
  status: string;
  assignee_id: string;
  assignee_name: string;
  due_at: Date | null;
  processing_at: Date | null;
  processing_note: string;
  rectified_at: Date | null;
  rectification_note: string;
  rectified_by: string | null;
  rectified_by_name: string;
  verified_at: Date | null;
  verified_by: string | null;
  verified_by_name: string;
  verify_note: string;
  closed_at: Date | null;
  created_by: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface RiskLogRow {
  id: string;
  risk_id: string;
  risk_version: number;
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

const RISK_SELECT = `
  SELECT r.id, r.task_id, r.equipment_id, e.name AS equipment_name, e.asset_code AS equipment_asset_code,
         r.department_id, d.name AS department_name, r.title, r.description, r.severity, r.status,
         r.assignee_id, r.assignee_name, r.due_at, r.processing_at, r.processing_note,
         r.rectified_at, r.rectification_note, r.rectified_by, r.rectified_by_name,
         r.verified_at, r.verified_by, r.verified_by_name, r.verify_note, r.closed_at, r.created_by,
         r.version, r.created_at, r.updated_at
    FROM inspection_risks r
    JOIN medical_equipment e ON e.id = r.equipment_id
    LEFT JOIN departments d ON d.id = r.department_id`;

const LOG_COLS =
  'id, risk_id, risk_version, action, from_status, to_status, operator_id, operator_name, comment, decided_at, created_at, updated_at';

function escapeLike(q: string): string {
  return q.trim().replace(/[\\%_]/g, '\\$&');
}

export interface RiskListFilter {
  readonly q?: string;
  readonly status?: string;
  readonly severity?: string;
  readonly equipmentId?: string;
  readonly assigneeId?: string;
  readonly overdue?: boolean;
  readonly limit: number;
  readonly offset: number;
}

export async function listRisks(db: Db, f: RiskListFilter): Promise<{ rows: RiskRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown): void => {
    params.push(value);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (f.status !== undefined) add('r.status = ?', f.status);
  if (f.severity !== undefined) add('r.severity = ?', f.severity);
  if (f.equipmentId !== undefined) add('r.equipment_id = ?', f.equipmentId);
  if (f.assigneeId !== undefined) add('r.assignee_id = ?', f.assigneeId);
  if (f.overdue === true) {
    where.push(`r.due_at IS NOT NULL AND r.due_at < now() AND r.status NOT IN ('verified', 'closed')`);
  }
  if (f.q !== undefined && f.q.trim() !== '') {
    params.push(`%${escapeLike(f.q)}%`);
    const idx = params.length;
    where.push(`(r.id ILIKE $${idx} OR r.title ILIKE $${idx} OR r.description ILIKE $${idx} OR e.name ILIKE $${idx})`);
  }
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(
    `SELECT count(*)::text AS c FROM inspection_risks r JOIN medical_equipment e ON e.id = r.equipment_id ${clause}`,
    params,
  );
  const res = await db.query<RiskRow>(
    `${RISK_SELECT} ${clause} ORDER BY r.updated_at DESC, r.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findRiskById(db: Db, id: string): Promise<RiskRow | undefined> {
  const res = await db.query<RiskRow>(`${RISK_SELECT} WHERE r.id = $1`, [id]);
  return res.rows[0];
}

export async function listRiskLogs(db: Db, riskId: string): Promise<RiskLogRow[]> {
  const res = await db.query<RiskLogRow>(`SELECT ${LOG_COLS} FROM inspection_risk_logs WHERE risk_id = $1 ORDER BY decided_at ASC, id ASC`, [riskId]);
  return res.rows;
}

export interface InsertRiskInput {
  readonly id: string;
  readonly taskId: string | null;
  readonly equipmentId: string;
  readonly departmentId: string | null;
  readonly title: string;
  readonly description: string;
  readonly severity: string;
  readonly assigneeId: string;
  readonly assigneeName: string;
  readonly dueAt: string | null;
  readonly createdBy: string;
}

export async function insertRisk(client: pg.PoolClient, i: InsertRiskInput): Promise<void> {
  await client.query(
    `INSERT INTO inspection_risks
       (id, task_id, equipment_id, department_id, title, description, severity, status, assignee_id, assignee_name, due_at, created_by, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'open', $8, $9, $10::timestamptz, $11, 1)`,
    [i.id, i.taskId, i.equipmentId, i.departmentId, i.title, i.description, i.severity, i.assigneeId, i.assigneeName, i.dueAt, i.createdBy],
  );
}

export function riskStartFieldsSet(note: string, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `status = 'processing', processing_at = $${s}::timestamptz, processing_note = $${s + 1}`,
    params: [new Date().toISOString(), note],
  };
}

export function riskRectifyFieldsSet(f: { rectificationNote: string; rectifiedBy: string; rectifiedByName: string }, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `status = 'rectified', rectified_at = $${s}::timestamptz, rectification_note = $${s + 1}, rectified_by = $${s + 2}, rectified_by_name = $${s + 3}`,
    params: [new Date().toISOString(), f.rectificationNote, f.rectifiedBy, f.rectifiedByName],
  };
}

export function riskVerifyFieldsSet(f: { verifyNote: string; verifiedBy: string; verifiedByName: string }, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `status = 'verified', verified_at = $${s}::timestamptz, verify_note = $${s + 1}, verified_by = $${s + 2}, verified_by_name = $${s + 3}`,
    params: [new Date().toISOString(), f.verifyNote, f.verifiedBy, f.verifiedByName],
  };
}

export function riskCloseFieldsSet(startIndex = 3): { setSql: string; params: unknown[] } {
  return { setSql: `status = 'closed', closed_at = $${startIndex}::timestamptz`, params: [new Date().toISOString()] };
}

export interface InsertRiskLogInput {
  readonly riskId: string;
  readonly riskVersion: number;
  readonly action: string;
  readonly fromStatus: string | null;
  readonly toStatus: string;
  readonly operatorId: string;
  readonly operatorName: string;
  readonly comment: string;
}

export async function insertRiskLog(client: pg.PoolClient, h: InsertRiskLogInput): Promise<void> {
  await client.query(
    `INSERT INTO inspection_risk_logs (risk_id, risk_version, action, from_status, to_status, operator_id, operator_name, comment)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [h.riskId, h.riskVersion, h.action, h.fromStatus, h.toStatus, h.operatorId, h.operatorName, h.comment],
  );
}
