/**
 * projects 数据访问层（项目台账 / 里程碑 / 周报）：本模块唯一允许出现 SQL 的位置（蓝图 §2.2 硬规则 2）。
 * 所有函数接受 pg.Pool（只读查询）或 pg.PoolClient（runCommand 事务内读写）。
 * DATE 列统一 to_char 为 YYYY-MM-DD 文本，避免时区漂移。
 */
import type pg from 'pg';

export type Db = pg.Pool | pg.PoolClient;

export interface ProjectRow {
  id: string;
  code: string;
  name: string;
  project_type: string;
  budget: string;
  manager_name: string;
  department: string;
  status: string;
  is_key_project: boolean;
  equipment_id: string | null;
  equipment_name?: string | null;
  approval_id: string | null;
  start_date: string | null;
  end_date: string | null;
  description: string;
  created_by: string;
  created_by_name?: string;
  version: number;
  milestone_total?: number;
  milestone_done?: number;
  overdue_milestones?: number;
  latest_report_week?: string | null;
  latest_progress?: number | null;
  latest_risk?: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface MilestoneRow {
  id: string;
  project_id: string;
  title: string;
  due_date: string | null;
  status: string;
  progress: number;
  note: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface WeeklyReportRow {
  id: string;
  project_id: string;
  week_start: string;
  progress: number;
  risk_level: string;
  summary: string;
  issues: string;
  next_plan: string;
  reported_by: string;
  reported_by_name?: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

const PROJECT_SELECT = `
  SELECT p.id, p.code, p.name, p.project_type, p.budget::text AS budget, p.manager_name, p.department,
         p.status, p.is_key_project, p.equipment_id, e.name AS equipment_name, p.approval_id,
         to_char(p.start_date, 'YYYY-MM-DD') AS start_date, to_char(p.end_date, 'YYYY-MM-DD') AS end_date,
         p.description, p.created_by, u.display_name AS created_by_name, p.version,
         COALESCE(m.total, 0)::int AS milestone_total, COALESCE(m.done, 0)::int AS milestone_done,
         COALESCE(m.overdue, 0)::int AS overdue_milestones,
         to_char(lr.week_start, 'YYYY-MM-DD') AS latest_report_week, lr.progress AS latest_progress, lr.risk_level AS latest_risk,
         p.created_at, p.updated_at
    FROM projects p
    JOIN users u ON u.id = p.created_by
    LEFT JOIN medical_equipment e ON e.id = p.equipment_id
    LEFT JOIN (
      SELECT project_id, count(*)::int AS total, count(*) FILTER (WHERE status = 'done')::int AS done,
             count(*) FILTER (WHERE status <> 'done' AND due_date IS NOT NULL AND due_date < CURRENT_DATE)::int AS overdue
        FROM project_milestones GROUP BY project_id
    ) m ON m.project_id = p.id
    LEFT JOIN LATERAL (
      SELECT r.week_start, r.progress, r.risk_level
        FROM project_weekly_reports r
       WHERE r.project_id = p.id
       ORDER BY r.week_start DESC, r.id DESC
       LIMIT 1
    ) lr ON true`;

function escapeLike(q: string): string {
  return q.trim().replace(/[\\%_]/g, '\\$&');
}

export interface ListProjectsFilter {
  readonly q?: string;
  readonly projectType?: string;
  readonly status?: string;
  readonly isKeyProject?: boolean;
  readonly limit: number;
  readonly offset: number;
}

export async function listProjects(db: Db, f: ListProjectsFilter): Promise<{ rows: ProjectRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown): void => {
    params.push(value);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (f.projectType !== undefined) add('p.project_type = ?', f.projectType);
  if (f.status !== undefined) add('p.status = ?', f.status);
  if (f.isKeyProject !== undefined) add('p.is_key_project = ?', f.isKeyProject);
  if (f.q !== undefined && f.q.trim() !== '') {
    params.push(`%${escapeLike(f.q)}%`);
    const idx = params.length;
    where.push(`(p.code ILIKE $${idx} OR p.name ILIKE $${idx} OR p.manager_name ILIKE $${idx} OR p.department ILIKE $${idx})`);
  }
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM projects p ${clause}`, params);
  const res = await db.query<ProjectRow>(
    `${PROJECT_SELECT} ${clause}
      ORDER BY p.is_key_project DESC, p.updated_at DESC, p.id DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}

export async function findProjectById(db: Db, id: string): Promise<ProjectRow | undefined> {
  const res = await db.query<ProjectRow>(`${PROJECT_SELECT} WHERE p.id = $1`, [id]);
  return res.rows[0];
}

export async function equipmentExists(db: Db, id: string): Promise<boolean> {
  const res = await db.query<{ id: string }>(`SELECT id FROM medical_equipment WHERE id = $1`, [id]);
  return res.rows.length > 0;
}

export interface EquipmentOptionRow {
  readonly id: string;
  readonly code: string;
  readonly name: string;
}

export async function listEquipmentOptions(db: Db): Promise<EquipmentOptionRow[]> {
  const res = await db.query<EquipmentOptionRow>(`SELECT id, asset_code AS code, name FROM medical_equipment ORDER BY name, id LIMIT 200`);
  return res.rows;
}

export async function countProjectsByCode(db: Db, code: string, excludeId?: string): Promise<number> {
  const res = excludeId
    ? await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM projects WHERE code = $1 AND id <> $2`, [code, excludeId])
    : await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM projects WHERE code = $1`, [code]);
  return Number(res.rows[0]?.c ?? 0);
}

export async function projectSummary(db: Db): Promise<{ total: number; keyTotal: number; active: number; warning: number }> {
  const res = await db.query<{ total: string; key_total: string; active: string }>(
    `SELECT count(*)::text AS total,
            count(*) FILTER (WHERE is_key_project)::text AS key_total,
            count(*) FILTER (WHERE status = 'in_progress')::text AS active
       FROM projects`,
  );
  const r = res.rows[0];
  return { total: Number(r?.total ?? 0), keyTotal: Number(r?.key_total ?? 0), active: Number(r?.active ?? 0), warning: 0 };
}

// ---- 里程碑 ----

const MILESTONE_SELECT = `
  SELECT id, project_id, title, to_char(due_date, 'YYYY-MM-DD') AS due_date, status, progress, note, version, created_at, updated_at
    FROM project_milestones`;

export async function listMilestones(db: Db, projectId: string): Promise<MilestoneRow[]> {
  const res = await db.query<MilestoneRow>(`${MILESTONE_SELECT} WHERE project_id = $1 ORDER BY due_date NULLS LAST, id`, [projectId]);
  return res.rows;
}

export async function findMilestoneById(db: Db, projectId: string, milestoneId: string): Promise<MilestoneRow | undefined> {
  const res = await db.query<MilestoneRow>(`${MILESTONE_SELECT} WHERE project_id = $1 AND id = $2`, [projectId, milestoneId]);
  return res.rows[0];
}

export interface InsertMilestoneInput {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly dueDate: string | null;
  readonly status: string;
  readonly progress: number;
  readonly note: string;
}

export async function insertMilestone(client: pg.PoolClient, i: InsertMilestoneInput): Promise<MilestoneRow> {
  const res = await client.query<MilestoneRow>(
    `INSERT INTO project_milestones (id, project_id, title, due_date, status, progress, note, version)
     VALUES ($1, $2, $3, $4::date, $5, $6, $7, 1)
     RETURNING id, project_id, title, to_char(due_date, 'YYYY-MM-DD') AS due_date, status, progress, note, version, created_at, updated_at`,
    [i.id, i.projectId, i.title, i.dueDate, i.status, i.progress, i.note],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertMilestone returned no row');
  return row;
}

export interface MilestoneFieldsInput {
  readonly title: string;
  readonly dueDate: string | null;
  readonly status: string;
  readonly progress: number;
  readonly note: string;
}

export function milestoneFieldsSet(f: MilestoneFieldsInput, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `title = $${s}, due_date = $${s + 1}::date, status = $${s + 2}, progress = $${s + 3}, note = $${s + 4}`,
    params: [f.title, f.dueDate, f.status, f.progress, f.note],
  };
}

// ---- 周报 ----

const REPORT_SELECT = `
  SELECT r.id, r.project_id, to_char(r.week_start, 'YYYY-MM-DD') AS week_start, r.progress, r.risk_level,
         r.summary, r.issues, r.next_plan, r.reported_by, u.display_name AS reported_by_name, r.version,
         r.created_at, r.updated_at
    FROM project_weekly_reports r
    JOIN users u ON u.id = r.reported_by`;

export async function listWeeklyReports(db: Db, projectId: string, limit = 20): Promise<WeeklyReportRow[]> {
  const res = await db.query<WeeklyReportRow>(
    `${REPORT_SELECT} WHERE r.project_id = $1 ORDER BY r.week_start DESC, r.id DESC LIMIT $2`,
    [projectId, limit],
  );
  return res.rows;
}

export async function findWeeklyReportById(db: Db, projectId: string, reportId: string): Promise<WeeklyReportRow | undefined> {
  const res = await db.query<WeeklyReportRow>(`${REPORT_SELECT} WHERE r.project_id = $1 AND r.id = $2`, [projectId, reportId]);
  return res.rows[0];
}

export async function findWeeklyReportByWeek(db: Db, projectId: string, weekStart: string): Promise<WeeklyReportRow | undefined> {
  const res = await db.query<{ id: string }>(`SELECT id FROM project_weekly_reports WHERE project_id = $1 AND week_start = $2::date`, [
    projectId,
    weekStart,
  ]);
  return res.rows[0] as WeeklyReportRow | undefined;
}

export interface InsertWeeklyReportInput {
  readonly id: string;
  readonly projectId: string;
  readonly weekStart: string;
  readonly progress: number;
  readonly riskLevel: string;
  readonly summary: string;
  readonly issues: string;
  readonly nextPlan: string;
  readonly reportedBy: string;
}

export async function insertWeeklyReport(client: pg.PoolClient, i: InsertWeeklyReportInput): Promise<WeeklyReportRow> {
  const res = await client.query<WeeklyReportRow>(
    `INSERT INTO project_weekly_reports
       (id, project_id, week_start, progress, risk_level, summary, issues, next_plan, reported_by, version)
     VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9, 1)
     RETURNING id, project_id, to_char(week_start, 'YYYY-MM-DD') AS week_start, progress, risk_level, summary, issues, next_plan, reported_by, version, created_at, updated_at`,
    [i.id, i.projectId, i.weekStart, i.progress, i.riskLevel, i.summary, i.issues, i.nextPlan, i.reportedBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertWeeklyReport returned no row');
  return row;
}

// ---- 写（runCommand 事务内） ----

export interface InsertProjectInput {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly projectType: string;
  readonly budget: string;
  readonly managerName: string;
  readonly department: string;
  readonly status: string;
  readonly isKeyProject: boolean;
  readonly equipmentId: string | null;
  readonly approvalId: string | null;
  readonly startDate: string | null;
  readonly endDate: string | null;
  readonly description: string;
  readonly createdBy: string;
}

export async function insertProject(client: pg.PoolClient, i: InsertProjectInput): Promise<ProjectRow> {
  const res = await client.query<ProjectRow>(
    `INSERT INTO projects
       (id, code, name, project_type, budget, manager_name, department, status, is_key_project, equipment_id, approval_id,
        start_date, end_date, description, created_by, version)
     VALUES ($1, $2, $3, $4, $5::numeric, $6, $7, $8, $9, $10, $11, $12::date, $13::date, $14, $15, 1)
     RETURNING id, code, name, project_type, budget::text AS budget, manager_name, department, status, is_key_project,
               equipment_id, approval_id, to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(end_date, 'YYYY-MM-DD') AS end_date,
               description, created_by, version, created_at, updated_at`,
    [i.id, i.code, i.name, i.projectType, i.budget, i.managerName, i.department, i.status, i.isKeyProject, i.equipmentId, i.approvalId, i.startDate, i.endDate, i.description, i.createdBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertProject returned no row');
  return row;
}

export interface ProjectFieldsInput {
  readonly code: string;
  readonly name: string;
  readonly projectType: string;
  readonly budget: string;
  readonly managerName: string;
  readonly department: string;
  readonly isKeyProject: boolean;
  readonly equipmentId: string | null;
  readonly approvalId: string | null;
  readonly startDate: string | null;
  readonly endDate: string | null;
  readonly description: string;
}

/** 项目公共字段 UPDATE 片段（配合 tx.updateWithVersion：$1=id、$2=expectedVersion，业务列从 $3 开始）。 */
export function projectFieldsSet(f: ProjectFieldsInput, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `code = $${s}, name = $${s + 1}, project_type = $${s + 2}, budget = $${s + 3}::numeric, manager_name = $${s + 4},
      department = $${s + 5}, is_key_project = $${s + 6}, equipment_id = $${s + 7}, approval_id = $${s + 8},
      start_date = $${s + 9}::date, end_date = $${s + 10}::date, description = $${s + 11}`,
    params: [f.code, f.name, f.projectType, f.budget, f.managerName, f.department, f.isKeyProject, f.equipmentId, f.approvalId, f.startDate, f.endDate, f.description],
  };
}

export function projectStatusFieldsSet(status: string, startIndex = 3): { setSql: string; params: unknown[] } {
  return { setSql: `status = $${startIndex}`, params: [status] };
}
