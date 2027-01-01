/**
 * inspections 数据访问层（一）：巡检计划 / 计划巡检项 / 巡检任务 / 任务巡检项结果 / 表单下拉选项。
 * 本模块唯一允许出现 SQL 的位置（蓝图 §2.2 硬规则 2）；风险待办 SQL 见 risk-repository.ts。
 * 所有函数接受 pg.Pool（只读查询）或 pg.PoolClient（runCommand 事务内读写）。
 */
import type pg from 'pg';

export type Db = pg.Pool | pg.PoolClient;

export interface PlanRow {
  id: string;
  name: string;
  equipment_id: string;
  equipment_name?: string;
  equipment_asset_code?: string;
  department_id: string | null;
  department_name?: string | null;
  frequency: string;
  description: string;
  status: string;
  created_by: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface PlanItemRow {
  id: string;
  plan_id: string;
  seq: number;
  label: string;
  required_item: boolean;
}

export interface TaskRow {
  id: string;
  plan_id: string | null;
  plan_name?: string | null;
  equipment_id: string;
  equipment_name?: string;
  equipment_asset_code?: string;
  department_id: string | null;
  department_name?: string | null;
  assignee_id: string;
  assignee_name: string;
  title: string;
  due_at: Date;
  status: string;
  started_at: Date | null;
  completed_at: Date | null;
  cancelled_at: Date | null;
  cancel_reason: string;
  summary: string;
  created_by: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface TaskItemRow {
  id: string;
  task_id: string;
  seq: number;
  label: string;
  required_item: boolean;
  result: string | null;
  note: string;
}

const PLAN_SELECT = `
  SELECT p.id, p.name, p.equipment_id, e.name AS equipment_name, e.asset_code AS equipment_asset_code,
         p.department_id, d.name AS department_name, p.frequency, p.description, p.status,
         p.created_by, p.version, p.created_at, p.updated_at
    FROM inspection_plans p
    JOIN medical_equipment e ON e.id = p.equipment_id
    LEFT JOIN departments d ON d.id = p.department_id`;

const TASK_SELECT = `
  SELECT t.id, t.plan_id, p.name AS plan_name, t.equipment_id, e.name AS equipment_name, e.asset_code AS equipment_asset_code,
         t.department_id, d.name AS department_name, t.assignee_id, t.assignee_name, t.title, t.due_at, t.status,
         t.started_at, t.completed_at, t.cancelled_at, t.cancel_reason, t.summary, t.created_by,
         t.version, t.created_at, t.updated_at
    FROM inspection_tasks t
    JOIN medical_equipment e ON e.id = t.equipment_id
    LEFT JOIN departments d ON d.id = t.department_id
    LEFT JOIN inspection_plans p ON p.id = t.plan_id`;

const PLAN_ITEM_COLS = 'id, plan_id, seq, label, required_item';
const TASK_ITEM_COLS = 'id, task_id, seq, label, required_item, result, note';

function escapeLike(q: string): string {
  return q.trim().replace(/[\\%_]/g, '\\$&');
}

function addLike(where: string[], params: unknown[], columns: string[], q: string): void {
  params.push(`%${escapeLike(q)}%`);
  const idx = params.length;
  where.push(`(${columns.map((c) => `${c} ILIKE $${idx}`).join(' OR ')})`);
}

// ---- 读：巡检计划 ----

export interface PlanListFilter {
  readonly q?: string;
  readonly equipmentId?: string;
  readonly status?: string;
  readonly frequency?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listPlans(db: Db, f: PlanListFilter): Promise<{ rows: PlanRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown): void => {
    params.push(value);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (f.equipmentId !== undefined) add('p.equipment_id = ?', f.equipmentId);
  if (f.status !== undefined) add('p.status = ?', f.status);
  if (f.frequency !== undefined) add('p.frequency = ?', f.frequency);
  if (f.q !== undefined && f.q.trim() !== '') addLike(where, params, ['p.id', 'p.name', 'p.description', 'e.name'], f.q);
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(
    `SELECT count(*)::text AS c FROM inspection_plans p JOIN medical_equipment e ON e.id = p.equipment_id ${clause}`,
    params,
  );
  const res = await db.query<PlanRow>(
    `${PLAN_SELECT} ${clause} ORDER BY p.updated_at DESC, p.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findPlanById(db: Db, id: string): Promise<PlanRow | undefined> {
  const res = await db.query<PlanRow>(`${PLAN_SELECT} WHERE p.id = $1`, [id]);
  return res.rows[0];
}

export async function listPlanItems(db: Db, planId: string): Promise<PlanItemRow[]> {
  const res = await db.query<PlanItemRow>(`SELECT ${PLAN_ITEM_COLS} FROM inspection_plan_items WHERE plan_id = $1 ORDER BY seq ASC, id ASC`, [planId]);
  return res.rows;
}

export async function listPlanItemsByPlanIds(db: Db, planIds: readonly string[]): Promise<PlanItemRow[]> {
  if (planIds.length === 0) return [];
  const res = await db.query<PlanItemRow>(
    `SELECT ${PLAN_ITEM_COLS} FROM inspection_plan_items WHERE plan_id = ANY($1::text[]) ORDER BY plan_id ASC, seq ASC, id ASC`,
    [planIds],
  );
  return res.rows;
}

export async function listActivePlanOptions(db: Db): Promise<Array<{ id: string; name: string; equipmentId: string }>> {
  const res = await db.query<{ id: string; name: string; equipmentId: string }>(
    `SELECT id, name, equipment_id AS "equipmentId" FROM inspection_plans WHERE status = 'active' ORDER BY name ASC, id ASC`,
  );
  return res.rows;
}

// ---- 读：巡检任务 ----

export interface TaskListFilter {
  readonly q?: string;
  readonly status?: string;
  readonly equipmentId?: string;
  readonly assigneeId?: string;
  readonly planId?: string;
  readonly limit: number;
  readonly offset: number;
}

export async function listTasks(db: Db, f: TaskListFilter): Promise<{ rows: TaskRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown): void => {
    params.push(value);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (f.status !== undefined) add('t.status = ?', f.status);
  if (f.equipmentId !== undefined) add('t.equipment_id = ?', f.equipmentId);
  if (f.assigneeId !== undefined) add('t.assignee_id = ?', f.assigneeId);
  if (f.planId !== undefined) add('t.plan_id = ?', f.planId);
  if (f.q !== undefined && f.q.trim() !== '') addLike(where, params, ['t.id', 't.title', 't.summary', 'e.name'], f.q);
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(
    `SELECT count(*)::text AS c FROM inspection_tasks t JOIN medical_equipment e ON e.id = t.equipment_id ${clause}`,
    params,
  );
  const res = await db.query<TaskRow>(
    `${TASK_SELECT} ${clause} ORDER BY t.due_at ASC, t.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findTaskById(db: Db, id: string): Promise<TaskRow | undefined> {
  const res = await db.query<TaskRow>(`${TASK_SELECT} WHERE t.id = $1`, [id]);
  return res.rows[0];
}

export async function listTaskItems(db: Db, taskId: string): Promise<TaskItemRow[]> {
  const res = await db.query<TaskItemRow>(`SELECT ${TASK_ITEM_COLS} FROM inspection_task_items WHERE task_id = $1 ORDER BY seq ASC, id ASC`, [taskId]);
  return res.rows;
}

export async function listTaskItemsByTaskIds(db: Db, taskIds: readonly string[]): Promise<TaskItemRow[]> {
  if (taskIds.length === 0) return [];
  const res = await db.query<TaskItemRow>(
    `SELECT ${TASK_ITEM_COLS} FROM inspection_task_items WHERE task_id = ANY($1::text[]) ORDER BY task_id ASC, seq ASC, id ASC`,
    [taskIds],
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
  const res = await db.query<EquipmentOptionRow>(`SELECT id, name, asset_code AS "assetCode" FROM medical_equipment ORDER BY asset_code ASC, id ASC`);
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

export interface DepartmentOptionRow {
  readonly id: string;
  readonly name: string;
}

export async function listDepartmentOptions(db: Db): Promise<DepartmentOptionRow[]> {
  const res = await db.query<DepartmentOptionRow>(`SELECT id, name FROM departments WHERE is_active = true ORDER BY sort_order ASC, id ASC`);
  return res.rows;
}

// ---- 写（runCommand 事务内）：计划 ----

export interface InsertPlanInput {
  readonly id: string;
  readonly name: string;
  readonly equipmentId: string;
  readonly departmentId: string | null;
  readonly frequency: string;
  readonly description: string;
  readonly createdBy: string;
}

export async function insertPlan(client: pg.PoolClient, i: InsertPlanInput): Promise<void> {
  await client.query(
    `INSERT INTO inspection_plans (id, name, equipment_id, department_id, frequency, description, status, created_by, version)
     VALUES ($1, $2, $3, $4, $5, $6, 'active', $7, 1)`,
    [i.id, i.name, i.equipmentId, i.departmentId, i.frequency, i.description, i.createdBy],
  );
}

export async function insertPlanItems(client: pg.PoolClient, planId: string, items: readonly { label: string; requiredItem: boolean }[]): Promise<void> {
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i]!;
    await client.query(`INSERT INTO inspection_plan_items (plan_id, seq, label, required_item) VALUES ($1, $2, $3, $4)`, [
      planId,
      i + 1,
      it.label,
      it.requiredItem,
    ]);
  }
}

export async function deletePlanItems(client: pg.PoolClient, planId: string): Promise<void> {
  await client.query(`DELETE FROM inspection_plan_items WHERE plan_id = $1`, [planId]);
}

export interface PlanFieldsInput {
  readonly name: string;
  readonly equipmentId: string;
  readonly departmentId: string | null;
  readonly frequency: string;
  readonly description: string;
}

export function planFieldsSet(f: PlanFieldsInput, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `name = $${s}, equipment_id = $${s + 1}, department_id = $${s + 2}, frequency = $${s + 3}, description = $${s + 4}`,
    params: [f.name, f.equipmentId, f.departmentId, f.frequency, f.description],
  };
}

export function planStatusFieldsSet(status: string, startIndex = 3): { setSql: string; params: unknown[] } {
  return { setSql: `status = $${startIndex}`, params: [status] };
}

// ---- 写（runCommand 事务内）：任务 ----

export interface InsertTaskInput {
  readonly id: string;
  readonly planId: string | null;
  readonly equipmentId: string;
  readonly departmentId: string | null;
  readonly assigneeId: string;
  readonly assigneeName: string;
  readonly title: string;
  readonly dueAt: string;
  readonly createdBy: string;
}

export async function insertTask(client: pg.PoolClient, i: InsertTaskInput): Promise<void> {
  await client.query(
    `INSERT INTO inspection_tasks
       (id, plan_id, equipment_id, department_id, assignee_id, assignee_name, title, due_at, status, created_by, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz, 'pending', $9, 1)`,
    [i.id, i.planId, i.equipmentId, i.departmentId, i.assigneeId, i.assigneeName, i.title, i.dueAt, i.createdBy],
  );
}

export async function insertTaskItems(client: pg.PoolClient, taskId: string, items: readonly { label: string; requiredItem: boolean }[]): Promise<void> {
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i]!;
    await client.query(`INSERT INTO inspection_task_items (task_id, seq, label, required_item, note) VALUES ($1, $2, $3, $4, '')`, [
      taskId,
      i + 1,
      it.label,
      it.requiredItem,
    ]);
  }
}

export interface TaskItemResultInput {
  readonly seq: number;
  readonly result: string;
  readonly note: string;
}

export async function updateTaskItemResults(client: pg.PoolClient, taskId: string, items: readonly TaskItemResultInput[]): Promise<number> {
  let changed = 0;
  for (const it of items) {
    const res = await client.query(
      `UPDATE inspection_task_items SET result = $3, note = $4, updated_at = now() WHERE task_id = $1 AND seq = $2`,
      [taskId, it.seq, it.result, it.note],
    );
    changed += res.rowCount ?? 0;
  }
  return changed;
}

export function taskStartFieldsSet(startIndex = 3): { setSql: string; params: unknown[] } {
  return { setSql: `status = 'in_progress', started_at = $${startIndex}::timestamptz`, params: [new Date().toISOString()] };
}

export function taskCompleteFieldsSet(summary: string, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `status = 'completed', completed_at = $${s}::timestamptz, summary = $${s + 1}`,
    params: [new Date().toISOString(), summary],
  };
}

export function taskCancelFieldsSet(cancelReason: string, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `status = 'cancelled', cancelled_at = $${s}::timestamptz, cancel_reason = $${s + 1}`,
    params: [new Date().toISOString(), cancelReason],
  };
}
