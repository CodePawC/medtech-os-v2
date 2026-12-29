/**
 * approvals 数据访问层：本模块唯一允许出现 SQL 的位置（蓝图 §2.2 硬规则 2）。
 * 所有函数接受 pg.Pool（只读查询）或 pg.PoolClient（runCommand 事务内读写）。
 * 数据关系化：approval_applications + approval_procurement_increase_details + approval_attachments + approval_audit_logs。
 */
import type pg from 'pg';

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
  device_name: string;
  supplier_name: string;
  total_amount: string;
  budget_amount: string;
}

export interface DetailsRow {
  application_id: string;
  device_name: string;
  device_category: string;
  device_model: string;
  quantity: number;
  unit_price: string;
  total_amount: string;
  budget_amount: string;
  budget_source: string;
  supplier_name: string;
  supplier_phone: string;
  procurement_method: string;
  comparison_count: number;
  comparison_summary: string;
  justification: string;
  expected_benefit: string;
  expected_delivery_at: Date | null;
  contact_name: string;
  contact_phone: string;
  created_at: Date;
  updated_at: Date;
}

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

const DETAIL_COLS =
  'application_id, device_name, device_category, device_model, quantity, unit_price, total_amount, budget_amount, budget_source, supplier_name, supplier_phone, procurement_method, comparison_count, comparison_summary, justification, expected_benefit, expected_delivery_at, contact_name, contact_phone, created_at, updated_at';

const ATTACHMENT_COLS =
  'att.id, att.application_id, att.category, att.file_name, att.content_type, att.size_bytes, att.object_key, att.uploaded_by, att.created_at, att.updated_at';

const AUDIT_COLS =
  'id, application_id, application_version, action, from_status, to_status, node, operator_id, operator_role, operator_name, comment, decided_at, created_at, updated_at';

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

export async function listApplications(
  db: Db,
  filter: ListFilter,
  limit: number,
  offset: number,
): Promise<{ rows: ApplicationSummaryRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown): string => {
    params.push(value);
    where.push(sql.replace('?', `$${params.length}`));
    return `$${params.length}`;
  };
  if (filter.statuses !== undefined) {
    add('a.status = ANY(?::text[])', filter.statuses);
  }
  if (filter.applicantId !== undefined) add('a.applicant_id = ?', filter.applicantId);
  if (filter.excludeApplicantId !== undefined) add('a.applicant_id <> ?', filter.excludeApplicantId);
  if (filter.type !== undefined) add('a.type = ?', filter.type);
  if (filter.urgency !== undefined) add('a.urgency = ?', filter.urgency);
  if (filter.search !== undefined && filter.search.trim() !== '') {
    const escaped = filter.search.trim().replace(/[\\%_]/g, '\\$&');
    params.push(`%${escaped}%`);
    const idx = params.length;
    where.push(`(a.title ILIKE $${idx} OR d.device_name ILIKE $${idx} OR d.supplier_name ILIKE $${idx} OR a.summary ILIKE $${idx})`);
  }
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ c: string }>(
    `SELECT count(*)::text AS c FROM approval_applications a JOIN approval_procurement_increase_details d ON d.application_id = a.id ${clause}`,
    params,
  );
  const res = await db.query<ApplicationSummaryRow>(
    `SELECT ${APP_COLS}, u.display_name AS applicant_name, d.device_name, d.supplier_name, d.total_amount::text AS total_amount, d.budget_amount::text AS budget_amount
       FROM approval_applications a
       JOIN approval_procurement_increase_details d ON d.application_id = a.id
       JOIN users u ON u.id = a.applicant_id
       ${clause}
      ORDER BY a.updated_at DESC, a.id DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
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

export async function findDetailsByApplicationId(db: Db, applicationId: string): Promise<DetailsRow | undefined> {
  const res = await db.query<DetailsRow>(
    `SELECT ${DETAIL_COLS} FROM approval_procurement_increase_details WHERE application_id = $1`,
    [applicationId],
  );
  return res.rows[0];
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

export interface DetailsWriteInput {
  readonly deviceName: string;
  readonly deviceCategory: string;
  readonly deviceModel: string;
  readonly quantity: number;
  readonly unitPrice: string;
  readonly totalAmount: string;
  readonly budgetAmount: string;
  readonly budgetSource: string;
  readonly supplierName: string;
  readonly supplierPhone: string;
  readonly procurementMethod: string;
  readonly comparisonCount: number;
  readonly comparisonSummary: string;
  readonly justification: string;
  readonly expectedBenefit: string;
  readonly expectedDeliveryAt: string | null;
  readonly contactName: string;
  readonly contactPhone: string;
}

export async function insertDetails(client: pg.PoolClient, applicationId: string, d: DetailsWriteInput): Promise<void> {
  await client.query(
    `INSERT INTO approval_procurement_increase_details
       (application_id, device_name, device_category, device_model, quantity, unit_price, total_amount, budget_amount, budget_source,
        supplier_name, supplier_phone, procurement_method, comparison_count, comparison_summary, justification, expected_benefit,
        expected_delivery_at, contact_name, contact_phone)
     VALUES ($1, $2, $3, $4, $5, $6::numeric, $7::numeric, $8::numeric, $9, $10, $11, $12, $13, $14, $15, $16, $17::date, $18, $19)`,
    [
      applicationId,
      d.deviceName,
      d.deviceCategory,
      d.deviceModel,
      d.quantity,
      d.unitPrice,
      d.totalAmount,
      d.budgetAmount,
      d.budgetSource,
      d.supplierName,
      d.supplierPhone,
      d.procurementMethod,
      d.comparisonCount,
      d.comparisonSummary,
      d.justification,
      d.expectedBenefit,
      d.expectedDeliveryAt,
      d.contactName,
      d.contactPhone,
    ],
  );
}

export async function updateDetails(client: pg.PoolClient, applicationId: string, d: DetailsWriteInput): Promise<void> {
  await client.query(
    `UPDATE approval_procurement_increase_details
        SET device_name = $2, device_category = $3, device_model = $4, quantity = $5, unit_price = $6::numeric,
            total_amount = $7::numeric, budget_amount = $8::numeric, budget_source = $9, supplier_name = $10,
            supplier_phone = $11, procurement_method = $12, comparison_count = $13, comparison_summary = $14,
            justification = $15, expected_benefit = $16, expected_delivery_at = $17::date, contact_name = $18,
            contact_phone = $19, updated_at = now()
      WHERE application_id = $1`,
    [
      applicationId,
      d.deviceName,
      d.deviceCategory,
      d.deviceModel,
      d.quantity,
      d.unitPrice,
      d.totalAmount,
      d.budgetAmount,
      d.budgetSource,
      d.supplierName,
      d.supplierPhone,
      d.procurementMethod,
      d.comparisonCount,
      d.comparisonSummary,
      d.justification,
      d.expectedBenefit,
      d.expectedDeliveryAt,
      d.contactName,
      d.contactPhone,
    ],
  );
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
