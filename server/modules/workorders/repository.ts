/**
 * workorders 数据访问层：本模块唯一允许出现 SQL 的位置（蓝图 §2.2 硬规则 2）。
 * workorders（工单主体）+ workorder_history（流转历史，只追加；UNIQUE(workorder_id, workorder_version)）。
 * 所有函数接受 pg.Pool（只读查询）或 pg.PoolClient（runCommand 事务内读写）。
 */
import type pg from 'pg';

export type Db = pg.Pool | pg.PoolClient;

export interface WorkorderRow {
  id: string;
  equipment_id: string;
  equipment_name?: string;
  equipment_asset_code?: string;
  reporter_id: string;
  reporter_name: string;
  department: string;
  contact_phone: string;
  title: string;
  description: string;
  priority: string;
  status: string;
  assigned_to: string | null;
  assigned_to_name: string;
  dispatch_note: string;
  dispatched_at: Date | null;
  accepted_at: Date | null;
  arrived_at: Date | null;
  completed_at: Date | null;
  completion_note: string;
  clinically_accepted_at: Date | null;
  clinical_note: string;
  closed_at: Date | null;
  cancelled_at: Date | null;
  cancel_reason: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface WorkorderHistoryRow {
  id: string;
  workorder_id: string;
  workorder_version: number;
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

const WO_SELECT = `
  SELECT w.id, w.equipment_id, e.name AS equipment_name, e.asset_code AS equipment_asset_code,
         w.reporter_id, w.reporter_name, w.department, w.contact_phone, w.title, w.description,
         w.priority, w.status, w.assigned_to, w.assigned_to_name, w.dispatch_note,
         w.dispatched_at, w.accepted_at, w.arrived_at, w.completed_at, w.completion_note,
         w.clinically_accepted_at, w.clinical_note, w.closed_at, w.cancelled_at, w.cancel_reason,
         w.version, w.created_at, w.updated_at
    FROM workorders w
    JOIN medical_equipment e ON e.id = w.equipment_id`;

const HISTORY_COLS =
  'id, workorder_id, workorder_version, action, from_status, to_status, operator_id, operator_name, comment, decided_at, created_at, updated_at';

function escapeLike(q: string): string {
  return q.trim().replace(/[\\%_]/g, '\\$&');
}

// ---- 读：列表 / 详情 / 历史 ----

export interface ListFilter {
  readonly q?: string;
  readonly status?: string;
  readonly priority?: string;
  readonly equipmentId?: string;
  readonly assignedTo?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listWorkorders(db: Db, f: ListFilter): Promise<{ rows: WorkorderRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown): void => {
    params.push(value);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (f.status !== undefined) add('w.status = ?', f.status);
  if (f.priority !== undefined) add('w.priority = ?', f.priority);
  if (f.equipmentId !== undefined) add('w.equipment_id = ?', f.equipmentId);
  if (f.assignedTo !== undefined) add('w.assigned_to = ?', f.assignedTo);
  if (f.q !== undefined && f.q.trim() !== '') {
    params.push(`%${escapeLike(f.q)}%`);
    const idx = params.length;
    where.push(`(w.id ILIKE $${idx} OR w.title ILIKE $${idx} OR w.description ILIKE $${idx} OR w.department ILIKE $${idx} OR w.reporter_name ILIKE $${idx})`);
  }
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(
    `SELECT count(*)::text AS c FROM workorders w JOIN medical_equipment e ON e.id = w.equipment_id ${clause}`,
    params,
  );
  const res = await db.query<WorkorderRow>(
    `${WO_SELECT} ${clause} ORDER BY w.updated_at DESC, w.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findWorkorderById(db: Db, id: string): Promise<WorkorderRow | undefined> {
  const res = await db.query<WorkorderRow>(`${WO_SELECT} WHERE w.id = $1`, [id]);
  return res.rows[0];
}

export async function listWorkorderHistory(db: Db, workorderId: string): Promise<WorkorderHistoryRow[]> {
  const res = await db.query<WorkorderHistoryRow>(
    `SELECT ${HISTORY_COLS} FROM workorder_history WHERE workorder_id = $1 ORDER BY decided_at ASC, id ASC`,
    [workorderId],
  );
  return res.rows;
}

// ---- 读：表单下拉选项（SQL 只在本模块 repository；不跨模块导入） ----

export interface EquipmentOptionRow {
  readonly id: string;
  readonly name: string;
  readonly assetCode: string;
}

export async function listEquipmentOptions(db: Db): Promise<EquipmentOptionRow[]> {
  const res = await db.query<EquipmentOptionRow>(
    `SELECT id, name, asset_code AS "assetCode" FROM medical_equipment ORDER BY asset_code ASC, id ASC`,
  );
  return res.rows;
}

export interface AssigneeOptionRow {
  readonly id: string;
  readonly name: string;
  readonly role: string;
}

export async function listAssigneeOptions(db: Db): Promise<AssigneeOptionRow[]> {
  const res = await db.query<AssigneeOptionRow>(
    `SELECT u.id, u.display_name AS name, ur.role_code AS role
       FROM users u
       JOIN user_roles ur ON ur.user_id = u.id
      WHERE u.is_active = true AND ur.role_code IN ('admin', 'engineer')
      ORDER BY ur.role_code ASC, u.display_name ASC, u.id ASC`,
  );
  return res.rows;
}

/** 校验派工对象：启用用户且角色为 admin/engineer。 */
export async function findAssigneeById(db: Db, id: string): Promise<{ id: string; name: string } | undefined> {
  const res = await db.query<{ id: string; name: string }>(
    `SELECT u.id, u.display_name AS name
       FROM users u
       JOIN user_roles ur ON ur.user_id = u.id
      WHERE u.id = $1 AND u.is_active = true AND ur.role_code IN ('admin', 'engineer')
      LIMIT 1`,
    [id],
  );
  return res.rows[0];
}

// ---- 写（runCommand 事务内） ----

export interface InsertWorkorderInput {
  readonly id: string;
  readonly equipmentId: string;
  readonly reporterId: string;
  readonly reporterName: string;
  readonly department: string;
  readonly contactPhone: string;
  readonly title: string;
  readonly description: string;
  readonly priority: string;
}

export async function insertWorkorder(client: pg.PoolClient, i: InsertWorkorderInput): Promise<WorkorderRow> {
  const res = await client.query<WorkorderRow>(
    `INSERT INTO workorders
       (id, equipment_id, reporter_id, reporter_name, department, contact_phone, title, description, priority, status, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending_dispatch', 1)
     RETURNING id, equipment_id, reporter_id, reporter_name, department, contact_phone, title, description,
               priority, status, assigned_to, assigned_to_name, dispatch_note, dispatched_at, accepted_at, arrived_at,
               completed_at, completion_note, clinically_accepted_at, clinical_note, closed_at, cancelled_at,
               cancel_reason, version, created_at, updated_at`,
    [i.id, i.equipmentId, i.reporterId, i.reporterName, i.department, i.contactPhone, i.title, i.description, i.priority],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertWorkorder returned no row');
  return row;
}

export interface WorkorderFieldsInput {
  readonly equipmentId: string;
  readonly department: string;
  readonly contactPhone: string;
  readonly title: string;
  readonly description: string;
  readonly priority: string;
}

/** 工单公共字段 UPDATE 片段（配合 tx.updateWithVersion：$1=id、$2=expectedVersion，业务列从 $3 开始）。 */
export function workorderFieldsSet(f: WorkorderFieldsInput, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `equipment_id = $${s}, department = $${s + 1}, contact_phone = $${s + 2}, title = $${s + 3},
      description = $${s + 4}, priority = $${s + 5}`,
    params: [f.equipmentId, f.department, f.contactPhone, f.title, f.description, f.priority],
  };
}

export function dispatchFieldsSet(f: { assignedTo: string; assignedToName: string; dispatchNote: string }, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `status = 'dispatched', assigned_to = $${s}, assigned_to_name = $${s + 1}, dispatch_note = $${s + 2},
      dispatched_at = $${s + 3}::timestamptz`,
    params: [f.assignedTo, f.assignedToName, f.dispatchNote, new Date().toISOString()],
  };
}

export function acceptFieldsSet(startIndex = 3): { setSql: string; params: unknown[] } {
  return { setSql: `status = 'accepted', accepted_at = $${startIndex}::timestamptz`, params: [new Date().toISOString()] };
}

export function arriveFieldsSet(startIndex = 3): { setSql: string; params: unknown[] } {
  return { setSql: `status = 'arrived', arrived_at = $${startIndex}::timestamptz`, params: [new Date().toISOString()] };
}

export function completeFieldsSet(f: { completionNote: string }, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `status = 'completed', completed_at = $${s}::timestamptz, completion_note = $${s + 1}`,
    params: [new Date().toISOString(), f.completionNote],
  };
}

export function clinicalAcceptFieldsSet(f: { clinicalNote: string }, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `status = 'clinically_accepted', clinically_accepted_at = $${s}::timestamptz, clinical_note = $${s + 1}`,
    params: [new Date().toISOString(), f.clinicalNote],
  };
}

export function closeFieldsSet(startIndex = 3): { setSql: string; params: unknown[] } {
  return { setSql: `status = 'closed', closed_at = $${startIndex}::timestamptz`, params: [new Date().toISOString()] };
}

export function cancelFieldsSet(f: { cancelReason: string }, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `status = 'cancelled', cancelled_at = $${s}::timestamptz, cancel_reason = $${s + 1}`,
    params: [new Date().toISOString(), f.cancelReason],
  };
}

export interface InsertHistoryInput {
  readonly workorderId: string;
  readonly workorderVersion: number;
  readonly action: string;
  readonly fromStatus: string | null;
  readonly toStatus: string;
  readonly operatorId: string;
  readonly operatorName: string;
  readonly comment: string;
}

export async function insertWorkorderHistory(client: pg.PoolClient, h: InsertHistoryInput): Promise<void> {
  await client.query(
    `INSERT INTO workorder_history
       (workorder_id, workorder_version, action, from_status, to_status, operator_id, operator_name, comment)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [h.workorderId, h.workorderVersion, h.action, h.fromStatus, h.toStatus, h.operatorId, h.operatorName, h.comment],
  );
}
