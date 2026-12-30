/**
 * approvals 数据访问层：本模块唯一允许出现 SQL 的位置（蓝图 §2.2 硬规则 2）。
 * 所有函数接受 pg.Pool（只读查询）或 pg.PoolClient（runCommand 事务内读写）。
 * S3-c 6 类：approval_applications + 6 张分类型明细表 + 2 张关系型子表 + approval_attachments + approval_audit_logs；
 * 明细读写按审批类型分派到对应表（0006_approvals_six_types），明细行以 camelCase 字段返回供 definitions 使用。
 */
import type pg from 'pg';
import { DETAIL_SPECS, type ColSpec, type ColKind } from './detail-specs.js';
export type Db = pg.Pool | pg.PoolClient;
export interface ApplicationRow {
  id: string;
  type: string;
  title: string;
  applicant_id: string;
  department: string;
  urgency: string;
  summary: string;
  status: string;
  current_node: string | null;
  version: number;
  submitted_at: Date | null;
  decided_at: Date | null;
  archived_at: Date | null;
  created_at: Date;
  updated_at: Date;
  applicant_name?: string;
}
export interface ApplicationSummaryRow extends ApplicationRow {
  applicant_name: string;
  device_name: string | null;
  supplier_name: string | null;
  total_amount: string | null;
  budget_amount: string | null;
  s_primary: string | null;
  s_secondary: string | null;
  s_amount: string | null;
  s_date: string | null;
}
/** 明细行（camelCase；含子表 quotations / partsReplaced）。 */
export type DetailsRow = Record<string, unknown>;
export type DetailsRecord = DetailsRow;
export interface AttachmentRow {
  id: string;
  application_id: string;
  category: string;
  file_name: string;
  content_type: string;
  size_bytes: string;
  object_key: string;
  uploaded_by: string;
  uploaded_by_name?: string;
  created_at: Date;
  updated_at: Date;
}
export interface ApprovalAuditRow {
  id: string;
  application_id: string;
  application_version: number;
  action: string;
  from_status: string | null;
  to_status: string;
  node: string | null;
  operator_id: string;
  operator_role: string;
  operator_name: string;
  comment: string;
  decided_at: Date;
  created_at: Date;
  updated_at: Date;
}
const APP_COLS =
  'a.id, a.type, a.title, a.applicant_id, a.department, a.urgency, a.summary, a.status, a.current_node, a.version, a.submitted_at, a.decided_at, a.archived_at, a.created_at, a.updated_at';
const ATTACHMENT_COLS =
  'att.id, att.application_id, att.category, att.file_name, att.content_type, att.size_bytes, att.object_key, att.uploaded_by, att.created_at, att.updated_at';
const AUDIT_COLS =
  'id, application_id, application_version, action, from_status, to_status, node, operator_id, operator_role, operator_name, comment, decided_at, created_at, updated_at';
function selectExpr(s: ColSpec): string {
  if (s.kind === 'numeric') return `${s.col}::text AS "${s.key}"`;
  if (s.kind === 'date') return `to_char(${s.col}, 'YYYY-MM-DD') AS "${s.key}"`;
  return `${s.col} AS "${s.key}"`;
}
function castPlaceholder(n: number, kind: ColKind): string {
  if (kind === 'numeric') return `$${n}::numeric`;
  if (kind === 'date') return `$${n}::date`;
  if (kind === 'int') return `$${n}::int`;
  return `$${n}`;
}
function paramOf(kind: ColKind, v: unknown): unknown {
  if (v === undefined || v === null) return null;
  if (kind === 'text') return String(v);
  if (v === '') return null;
  return v;
}
// ---- 读：列表 / 详情 ----
export interface ListFilter {
  /** 限定状态集合（如 pending_*）；undefined 表示不过滤，空数组表示无结果。 */
  readonly statuses?: readonly string[];
  readonly applicantId?: string;
  readonly excludeApplicantId?: string;
  readonly search?: string;
  readonly type?: string;
  readonly urgency?: string;
}
const LIST_FROM = `FROM approval_applications a
  JOIN users u ON u.id = a.applicant_id
  LEFT JOIN approval_procurement_increase_details pi ON pi.application_id = a.id
  LEFT JOIN approval_part_replacement_details pr ON pr.application_id = a.id
  LEFT JOIN approval_scrap_disposal_details sd ON sd.application_id = a.id
  LEFT JOIN approval_loan_extension_details le ON le.application_id = a.id
  LEFT JOIN approval_overdue_filing_details ofd ON ofd.application_id = a.id
  LEFT JOIN approval_return_factory_repair_details rf ON rf.application_id = a.id`;
const LIST_SELECT = `SELECT ${APP_COLS}, u.display_name AS applicant_name,
  pi.device_name, pi.supplier_name, pi.total_amount::text AS total_amount, pi.budget_amount::text AS budget_amount,
  CASE a.type
    WHEN 'procurement_increase' THEN COALESCE(NULLIF(pi.target_equipment_name, ''), pi.device_name, '')
    WHEN 'part_replacement' THEN COALESCE(pr.equipment_name, '')
    WHEN 'scrap_disposal' THEN COALESCE(sd.equipment_name, '')
    WHEN 'loan_extension' THEN COALESCE(le.equipment_name, '')
    WHEN 'overdue_filing' THEN COALESCE(ofd.equipment_name, '')
    WHEN 'return_factory_repair' THEN COALESCE(rf.target_equipment_name, '')
    ELSE '' END AS s_primary,
  CASE a.type
    WHEN 'procurement_increase' THEN COALESCE(pi.supplier_name, '')
    WHEN 'part_replacement' THEN COALESCE(pr.part_name, '')
    WHEN 'scrap_disposal' THEN COALESCE(sd.scrap_category, '')
    WHEN 'loan_extension' THEN COALESCE(le.loan_id, '')
    WHEN 'overdue_filing' THEN COALESCE(ofd.stability_test_agency, '')
    WHEN 'return_factory_repair' THEN COALESCE(rf.target_vendor, '')
    ELSE '' END AS s_secondary,
  CASE a.type
    WHEN 'procurement_increase' THEN COALESCE(NULLIF(pi.estimated_budget::text, ''), pi.budget_amount::text, pi.total_amount::text)
    WHEN 'part_replacement' THEN pr.part_estimated_cost::text
    WHEN 'scrap_disposal' THEN sd.salvage_value_estimate::text
    WHEN 'loan_extension' THEN NULL
    WHEN 'overdue_filing' THEN ofd.refurbish_cost::text
    WHEN 'return_factory_repair' THEN rf.estimated_budget::text
    ELSE NULL END AS s_amount,
  CASE a.type
    WHEN 'procurement_increase' THEN to_char(pi.expected_delivery_at, 'YYYY-MM-DD')
    WHEN 'part_replacement' THEN to_char(pr.equipment_purchase_date, 'YYYY-MM-DD')
    WHEN 'scrap_disposal' THEN to_char(sd.equipment_purchase_date, 'YYYY-MM-DD')
    WHEN 'loan_extension' THEN to_char(le.requested_due_date, 'YYYY-MM-DD')
    WHEN 'overdue_filing' THEN to_char(ofd.extended_valid_until, 'YYYY-MM-DD')
    WHEN 'return_factory_repair' THEN to_char(rf.of_valid_until, 'YYYY-MM-DD')
    ELSE NULL END AS s_date`;
const SEARCH_SQL = `(a.title ILIKE ? OR a.summary ILIKE ?
  OR pi.device_name ILIKE ? OR pi.supplier_name ILIKE ? OR pi.target_equipment_name ILIKE ?
  OR pr.equipment_name ILIKE ? OR pr.part_name ILIKE ?
  OR sd.equipment_name ILIKE ?
  OR le.equipment_name ILIKE ? OR le.loan_id ILIKE ?
  OR ofd.equipment_name ILIKE ? OR ofd.stability_test_agency ILIKE ?
  OR rf.target_equipment_name ILIKE ? OR rf.target_vendor ILIKE ?)`;
export async function listApplications(
  db: Db,
  filter: ListFilter,
  limit: number,
  offset: number,
): Promise<{ rows: ApplicationSummaryRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown): void => {
    params.push(value);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (filter.statuses !== undefined) add('a.status = ANY(?::text[])', filter.statuses);
  if (filter.applicantId !== undefined) add('a.applicant_id = ?', filter.applicantId);
  if (filter.excludeApplicantId !== undefined) add('a.applicant_id <> ?', filter.excludeApplicantId);
  if (filter.type !== undefined) add('a.type = ?', filter.type);
  if (filter.urgency !== undefined) add('a.urgency = ?', filter.urgency);
  if (filter.search !== undefined && filter.search.trim() !== '') {
    const escaped = filter.search.trim().replace(/[\\%_]/g, '\\$&');
    params.push(`%${escaped}%`);
    const idx = params.length;
    where.push(SEARCH_SQL.replace(/\?/g, `$${idx}`));
  }
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(`SELECT count(*)::text AS c ${LIST_FROM} ${clause}`, params);
  const res = await db.query<ApplicationSummaryRow>(
    `${LIST_SELECT} ${LIST_FROM} ${clause} ORDER BY a.updated_at DESC, a.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset],
  );
  return { rows: res.rows, total: Number(total.rows[0]?.c ?? 0) };
}
export async function findApplicationById(db: Db, id: string): Promise<ApplicationRow | undefined> {
  const res = await db.query<ApplicationRow>(
    `SELECT ${APP_COLS}, u.display_name AS applicant_name FROM approval_applications a JOIN users u ON u.id = a.applicant_id WHERE a.id = $1`,
    [id],
  );
  return res.rows[0];
}
export async function findDetailsByApplicationId(db: Db, applicationId: string, type: string): Promise<DetailsRow | undefined> {
  const spec = DETAIL_SPECS[type];
  if (!spec) return undefined;
  const cols = spec.cols.map(selectExpr).join(', ');
  const res = await db.query<DetailsRow>(`SELECT ${cols} FROM ${spec.table} WHERE application_id = $1`, [applicationId]);
  const row = res.rows[0];
  if (!row) return undefined;
  if (type === 'part_replacement') {
    const q = await db.query<Record<string, unknown>>(
      `SELECT supplier, part_model AS "partModel", price::text AS price, lead_time_days AS "leadTimeDays",
              warranty_months AS "warrantyMonths", is_recommended AS "isRecommended", notes
         FROM approval_part_replacement_quotations WHERE application_id = $1 ORDER BY seq ASC`,
      [applicationId],
    );
    row.quotations = q.rows;
  }
  if (type === 'overdue_filing') {
    const p = await db.query<{ part_name: string }>(
      `SELECT part_name FROM approval_overdue_filing_parts WHERE application_id = $1 ORDER BY seq ASC`,
      [applicationId],
    );
    row.partsReplaced = p.rows.map((r) => r.part_name);
  }
  return row;
}
export async function listAttachments(db: Db, applicationId: string): Promise<AttachmentRow[]> {
  const res = await db.query<AttachmentRow>(
    `SELECT ${ATTACHMENT_COLS}, u.display_name AS uploaded_by_name
       FROM approval_attachments att JOIN users u ON u.id = att.uploaded_by
      WHERE att.application_id = $1 ORDER BY att.created_at ASC, att.id ASC`,
    [applicationId],
  );
  return res.rows;
}
export async function listApprovalAudits(db: Db, applicationId: string): Promise<ApprovalAuditRow[]> {
  const res = await db.query<ApprovalAuditRow>(
    `SELECT ${AUDIT_COLS} FROM approval_audit_logs WHERE application_id = $1 ORDER BY decided_at ASC, id ASC`,
    [applicationId],
  );
  return res.rows;
}
// ---- 写（runCommand 事务内） ----
export interface InsertApplicationInput {
  readonly id: string;
  readonly type: string;
  readonly title: string;
  readonly applicantId: string;
  readonly department: string;
  readonly urgency: string;
  readonly summary: string;
}
export async function insertApplication(client: pg.PoolClient, input: InsertApplicationInput): Promise<ApplicationRow> {
  const res = await client.query<ApplicationRow>(
    `INSERT INTO approval_applications (id, type, title, applicant_id, department, urgency, summary, status, current_node, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'draft', NULL, 1) RETURNING *`,
    [input.id, input.type, input.title, input.applicantId, input.department, input.urgency, input.summary],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertApplication returned no row');
  return row;
}
export type DetailsWriteInput = Record<string, unknown>;
async function writeChildren(client: pg.PoolClient, type: string, applicationId: string, d: DetailsWriteInput): Promise<void> {
  if (type === 'part_replacement') {
    await client.query('DELETE FROM approval_part_replacement_quotations WHERE application_id = $1', [applicationId]);
    const quotations = Array.isArray(d.quotations) ? (d.quotations as Record<string, unknown>[]) : [];
    for (let i = 0; i < quotations.length && i < 20; i += 1) {
      const q = quotations[i] ?? {};
      await client.query(
        `INSERT INTO approval_part_replacement_quotations
           (application_id, seq, supplier, part_model, price, lead_time_days, warranty_months, is_recommended, notes)
         VALUES ($1, $2, $3, $4, $5::numeric, $6::int, $7::int, $8, $9)`,
        [
          applicationId,
          i + 1,
          String(q.supplier ?? ''),
          String(q.partModel ?? ''),
          paramOf('numeric', q.price ?? '0.00'),
          paramOf('int', q.leadTimeDays ?? 0),
          paramOf('int', q.warrantyMonths ?? 0),
          q.isRecommended === true,
          String(q.notes ?? ''),
        ],
      );
    }
  }
  if (type === 'overdue_filing') {
    await client.query('DELETE FROM approval_overdue_filing_parts WHERE application_id = $1', [applicationId]);
    const parts = Array.isArray(d.partsReplaced) ? (d.partsReplaced as unknown[]) : [];
    for (let i = 0; i < parts.length && i < 50; i += 1) {
      await client.query(
        `INSERT INTO approval_overdue_filing_parts (application_id, seq, part_name) VALUES ($1, $2, $3)`,
        [applicationId, i + 1, String(parts[i] ?? '').slice(0, 200)],
      );
    }
  }
}
export async function insertDetails(client: pg.PoolClient, type: string, applicationId: string, d: DetailsWriteInput): Promise<void> {
  const spec = DETAIL_SPECS[type];
  if (!spec) throw new Error(`未知审批类型：${type}`);
  const cols = ['application_id', ...spec.cols.map((c) => c.col)];
  const vals = ['$1', ...spec.cols.map((c, i) => castPlaceholder(i + 2, c.kind))];
  const params = [applicationId, ...spec.cols.map((c) => paramOf(c.kind, d[c.key]))];
  await client.query(`INSERT INTO ${spec.table} (${cols.join(', ')}) VALUES (${vals.join(', ')})`, params);
  await writeChildren(client, type, applicationId, d);
}
export async function updateDetails(client: pg.PoolClient, type: string, applicationId: string, d: DetailsWriteInput): Promise<void> {
  const spec = DETAIL_SPECS[type];
  if (!spec) throw new Error(`未知审批类型：${type}`);
  const sets = spec.cols.map((c, i) => `${c.col} = ${castPlaceholder(i + 2, c.kind)}`);
  const params = [applicationId, ...spec.cols.map((c) => paramOf(c.kind, d[c.key]))];
  await client.query(`UPDATE ${spec.table} SET ${sets.join(', ')}, updated_at = now() WHERE application_id = $1`, params);
  await writeChildren(client, type, applicationId, d);
}
export interface ApplicationFieldsInput {
  readonly title: string;
  readonly department: string;
  readonly urgency: string;
  readonly summary: string;
}
/** 草稿公共字段 UPDATE 片段（配合 tx.updateWithVersion：$1=id、$2=expectedVersion，业务列从 $3 开始）。 */
export function applicationFieldsSet(f: ApplicationFieldsInput, startIndex = 3): { setSql: string; params: unknown[] } {
  const s = startIndex;
  return {
    setSql: `title = $${s}, department = $${s + 1}, urgency = $${s + 2}, summary = $${s + 3}`,
    params: [f.title, f.department, f.urgency, f.summary],
  };
}
export interface StatusSetInput {
  readonly status: string;
  readonly currentNode: string | null;
  readonly touchSubmittedAt?: boolean;
  readonly touchDecidedAt?: boolean;
  readonly touchArchivedAt?: boolean;
}
/** 状态机落库 UPDATE 片段（配合 tx.updateWithVersion；时间列由 DB now() 写入）。 */
export function statusSetSql(s: StatusSetInput, startIndex = 3): { setSql: string; params: unknown[] } {
  const parts = [`status = $${startIndex}`, `current_node = $${startIndex + 1}`];
  if (s.touchSubmittedAt) parts.push('submitted_at = COALESCE(submitted_at, now())');
  if (s.touchDecidedAt) parts.push('decided_at = now()');
  if (s.touchArchivedAt) parts.push('archived_at = now()');
  return { setSql: parts.join(', '), params: [s.status, s.currentNode] };
}
export interface InsertApprovalAuditInput {
  readonly applicationId: string;
  readonly applicationVersion: number;
  readonly action: string;
  readonly fromStatus: string | null;
  readonly toStatus: string;
  readonly node: string | null;
  readonly operatorId: string;
  readonly operatorRole: string;
  readonly operatorName: string;
  readonly comment: string;
}
export async function insertApprovalAudit(client: pg.PoolClient, a: InsertApprovalAuditInput): Promise<void> {
  await client.query(
    `INSERT INTO approval_audit_logs
       (application_id, application_version, action, from_status, to_status, node, operator_id, operator_role, operator_name, comment)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [a.applicationId, a.applicationVersion, a.action, a.fromStatus, a.toStatus, a.node, a.operatorId, a.operatorRole, a.operatorName, a.comment],
  );
}
export interface InsertAttachmentInput {
  readonly id: string;
  readonly applicationId: string;
  readonly category: string;
  readonly fileName: string;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly objectKey: string;
  readonly uploadedBy: string;
}
export async function insertAttachment(client: pg.PoolClient, a: InsertAttachmentInput): Promise<AttachmentRow> {
  const res = await client.query<AttachmentRow>(
    `INSERT INTO approval_attachments (id, application_id, category, file_name, content_type, size_bytes, object_key, uploaded_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [a.id, a.applicationId, a.category, a.fileName, a.contentType, a.sizeBytes, a.objectKey, a.uploadedBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('insertAttachment returned no row');
  return row;
}
