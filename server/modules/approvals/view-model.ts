/**
 * approvals 视图模型（纯函数，无 SQL）：状态文案/节点文案/可执行动作/脱敏/时间格式化全部在 service 层预计算，
 * 模板只展示（蓝图 §3.6：模板不算状态、不做权限与金额判断）。
 */
import { maskMoney, maskPhone } from '../../shared/pii.js';
import { availableActions } from '../../kernel/state-machine.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  APPROVAL_ACTION_LABELS,
  approvalWorkflow,
  type ApprovalAuditAction,
  type ApprovalWorkflowData,
} from './definitions/workflow.js';
import { DEVICE_CATEGORY_OPTIONS, parseMoneyToCents } from './definitions/procurement-increase.js';
import { APPROVAL_ATTACHMENT_ENTITY, APPROVAL_ENTITY, LIST_TABS, LIST_TAB_LABELS, SENSITIVE_VIEW_PERMISSION, type ListTab } from './constants.js';
import {
  categoryLabel,
  methodLabel,
  nodeLabel,
  statusLabel,
  urgencyLabel,
  type ApprovalActionView,
  type ApprovalAttachmentView,
  type ApprovalDetailsView,
  type ApprovalListItemView,
  type ApprovalTimelineItemView,
  type ApprovalView,
  type ListTabView,
} from './schema.js';
import type {
  ApplicationRow,
  ApplicationSummaryRow,
  ApprovalAuditRow,
  AttachmentRow,
  DetailsRow,
} from './repository.js';

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;

/** 时间格式化为 Asia/Shanghai 的 YYYY-MM-DD HH:mm（无夏令时，固定 +08:00）。 */
export function formatDateTime(value: Date | string | null | undefined): string {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const shifted = new Date(d.getTime() + SHANGHAI_OFFSET_MS);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${p(shifted.getUTCMonth() + 1)}-${p(shifted.getUTCDate())} ${p(shifted.getUTCHours())}:${p(shifted.getUTCMinutes())}`;
}

/** 日期格式化为 Asia/Shanghai 的 YYYY-MM-DD。 */
export function formatDate(value: Date | string | null | undefined): string {
  const dt = formatDateTime(value);
  return dt ? dt.slice(0, 10) : '';
}

export function formatMoney(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  return `¥${n.toFixed(2)}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function categoryText(code: string): string {
  return DEVICE_CATEGORY_OPTIONS.find((o) => o.value === code)?.label ?? code;
}

/** 是否可见明文金额/手机号（具备 approval:decide 的 admin/engineer）；仅 approval:read 时脱敏。 */
export function canSeeSensitive(principal: Pick<RequestPrincipal, 'permissions'>): boolean {
  return principal.permissions.includes(SENSITIVE_VIEW_PERMISSION);
}

function moneyText(value: string, sensitive: boolean): string {
  return sensitive ? formatMoney(value) : maskMoney(value);
}

function phoneText(value: string, sensitive: boolean): string {
  if (!value) return '';
  return sensitive ? value : maskPhone(value);
}

function statusTone(status: string): 'ok' | 'warn' | 'muted' {
  if (status === 'approved' || status === 'archived') return 'ok';
  if (status === 'pending_dept' || status === 'pending_engineering' || status === 'pending_committee') return 'warn';
  return 'muted';
}

export function toListItemView(row: ApplicationSummaryRow, sensitive: boolean): ApprovalListItemView {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    status: row.status,
    statusLabel: statusLabel(row.status),
    currentNode: row.current_node,
    nodeLabel: nodeLabel(row.current_node),
    urgency: row.urgency,
    urgencyLabel: urgencyLabel(row.urgency),
    department: row.department,
    applicantId: row.applicant_id,
    applicantName: row.applicant_name ?? '',
    deviceName: row.device_name,
    supplierName: row.supplier_name,
    totalAmount: moneyText(row.total_amount, sensitive),
    budgetAmount: moneyText(row.budget_amount, sensitive),
    version: row.version,
    updatedAt: formatDateTime(row.updated_at),
    createdAt: formatDateTime(row.created_at),
  };
}

export function toDetailsView(d: DetailsRow, sensitive: boolean): ApprovalDetailsView {
  return {
    deviceName: d.device_name,
    deviceCategory: d.device_category,
    deviceCategoryLabel: categoryText(d.device_category),
    deviceModel: d.device_model,
    quantity: d.quantity,
    unitPrice: moneyText(d.unit_price, sensitive),
    totalAmount: moneyText(d.total_amount, sensitive),
    budgetAmount: moneyText(d.budget_amount, sensitive),
    budgetSource: d.budget_source,
    supplierName: d.supplier_name,
    supplierPhone: phoneText(d.supplier_phone, sensitive),
    procurementMethod: d.procurement_method,
    procurementMethodLabel: methodLabel(d.procurement_method),
    comparisonCount: d.comparison_count,
    comparisonSummary: d.comparison_summary,
    justification: d.justification,
    expectedBenefit: d.expected_benefit,
    expectedDeliveryAt: d.expected_delivery_at ? formatDate(d.expected_delivery_at) : null,
    contactName: d.contact_name,
    contactPhone: phoneText(d.contact_phone, sensitive),
    redacted: !sensitive,
  };
}

export function toAttachmentView(a: AttachmentRow, downloadUrl: string | null): ApprovalAttachmentView {
  return {
    id: a.id,
    category: a.category,
    categoryLabel: categoryLabel(a.category),
    fileName: a.file_name,
    contentType: a.content_type,
    sizeBytes: Number(a.size_bytes),
    sizeLabel: formatBytes(Number(a.size_bytes)),
    downloadUrl,
    uploadedBy: a.uploaded_by,
    uploadedByName: a.uploaded_by_name ?? '',
    createdAt: formatDateTime(a.created_at),
  };
}

export function toTimelineItem(row: ApprovalAuditRow): ApprovalTimelineItemView {
  return {
    id: Number(row.id),
    action: row.action,
    actionLabel: (APPROVAL_ACTION_LABELS as Record<string, string>)[row.action] ?? row.action,
    fromStatus: row.from_status,
    toStatus: row.to_status,
    fromStatusLabel: row.from_status ? statusLabel(row.from_status) : '',
    toStatusLabel: statusLabel(row.to_status),
    node: row.node,
    nodeLabel: nodeLabel(row.node),
    operatorId: row.operator_id,
    operatorName: row.operator_name,
    operatorRole: row.operator_role,
    comment: row.comment,
    decidedAt: formatDateTime(row.decided_at),
  };
}

/** 状态机数据（申请人 + 单价分 + 论证说明）。 */
export function buildWorkflowData(app: ApplicationRow, details: DetailsRow, comment = ''): ApprovalWorkflowData {
  let unitPriceCents = 0;
  try {
    unitPriceCents = parseMoneyToCents(details.unit_price, '单价');
  } catch {
    // 非法金额按 0 处理（状态机守卫会拒绝提交）
  }
  return { applicantId: app.applicant_id, unitPriceCents, justification: details.justification, comment };
}

const ACTION_META: Record<string, { label: string; kind: 'form' | 'link'; tone: 'primary' | 'danger' | 'neutral' }> = {
  submit: { label: '提交审批', kind: 'form', tone: 'primary' },
  approve: { label: '同意', kind: 'link', tone: 'primary' },
  reject: { label: '驳回', kind: 'link', tone: 'danger' },
  archive: { label: '归档', kind: 'form', tone: 'neutral' },
};

/** 预计算当前用户在该申请上可执行的动作（角色 + 状态机 + 守卫），模板只展示按钮。 */
export async function buildActions(
  principal: Pick<RequestPrincipal, 'userId' | 'role'>,
  app: ApplicationRow,
  details: DetailsRow,
): Promise<ApprovalActionView[]> {
  const data = buildWorkflowData(app, details);
  // 预计算可执行动作：驳回守卫要求审批意见非空，而意见由用户在决策表单填写；
  // 这里用占位非空意见探测状态机（仅判断动作在角色/状态下是否可见），真正提交时由命令重新以实际意见校验。
  const allowed = await availableActions({
    machine: approvalWorkflow,
    current: app.status,
    actor: { id: principal.userId, role: principal.role },
    ctx: { comment: '（待填写）' },
    data,
  });
  const out: ApprovalActionView[] = [];
  for (const action of allowed) {
    const meta = ACTION_META[action];
    if (!meta) continue;
    if (action === 'approve' || action === 'reject') {
      out.push({ action: action as ApprovalActionView['action'], label: meta.label, kind: 'link', tone: meta.tone, href: `/approvals/${app.id}/decide?action=${action}` });
    } else {
      out.push({ action: action as ApprovalActionView['action'], label: meta.label, kind: 'form', tone: meta.tone, href: `/approvals/${app.id}/${action}` });
    }
  }
  return out;
}

export interface BuildViewInput {
  readonly app: ApplicationRow;
  readonly details: DetailsRow;
  readonly attachments: readonly AttachmentRow[];
  readonly audits: readonly ApprovalAuditRow[];
  /** MinIO 是否已配置（决定预签名下载链接是否可用）。 */
  readonly storageConfigured: boolean;
}

export async function buildApprovalView(
  principal: Pick<RequestPrincipal, 'userId' | 'role' | 'permissions'>,
  input: BuildViewInput,
): Promise<ApprovalView> {
  const { app, details, attachments, audits, storageConfigured } = input;
  const sensitive = canSeeSensitive(principal);
  const actions = await buildActions(principal, app, details);
  return {
    id: app.id,
    type: app.type,
    title: app.title,
    summary: app.summary,
    status: app.status,
    statusLabel: statusLabel(app.status),
    statusTone: statusTone(app.status),
    currentNode: app.current_node,
    nodeLabel: nodeLabel(app.current_node),
    urgency: app.urgency,
    urgencyLabel: urgencyLabel(app.urgency),
    department: app.department,
    applicantId: app.applicant_id,
    applicantName: app.applicant_name ?? '',
    version: app.version,
    submittedAt: app.submitted_at ? formatDateTime(app.submitted_at) : null,
    decidedAt: app.decided_at ? formatDateTime(app.decided_at) : null,
    archivedAt: app.archived_at ? formatDateTime(app.archived_at) : null,
    createdAt: formatDateTime(app.created_at),
    updatedAt: formatDateTime(app.updated_at),
    details: toDetailsView(details, sensitive),
    attachments: attachments.map((a) =>
      toAttachmentView(a, storageConfigured ? `/api/v2/approvals/${app.id}/attachments/${a.id}/download` : null),
    ),
    timeline: audits.map(toTimelineItem),
    actions,
  };
}

/** 列表筛选标签（保留当前搜索/类型/紧急度筛选参数；数量由 service 预计算）。 */
export function buildTabViews(
  active: ListTab,
  counts: Record<ListTab, number | null>,
  baseQuery: { q?: string; type?: string; urgency?: string },
): ListTabView[] {
  const extra = new URLSearchParams();
  if (baseQuery.q) extra.set('q', baseQuery.q);
  if (baseQuery.type) extra.set('type', baseQuery.type);
  if (baseQuery.urgency) extra.set('urgency', baseQuery.urgency);
  return LIST_TABS.map((tab) => {
    const params = new URLSearchParams(extra);
    params.set('tab', tab);
    return { key: tab, label: LIST_TAB_LABELS[tab], href: `/approvals?${params.toString()}`, active: tab === active, count: counts[tab] };
  });
}

/** 草稿/编辑表单的扁平初始值（模板渲染 input value 用）。 */
export function buildFormValues(app: ApplicationRow | null, details: DetailsRow | null): Record<string, string> {
  if (!app || !details) return {};
  return {
    title: app.title,
    department: app.department,
    urgency: app.urgency,
    summary: app.summary,
    deviceName: details.device_name,
    deviceCategory: details.device_category,
    deviceModel: details.device_model,
    quantity: String(details.quantity),
    unitPrice: details.unit_price,
    budgetAmount: details.budget_amount,
    budgetSource: details.budget_source,
    supplierName: details.supplier_name,
    supplierPhone: details.supplier_phone,
    procurementMethod: details.procurement_method,
    comparisonCount: String(details.comparison_count),
    comparisonSummary: details.comparison_summary,
    justification: details.justification,
    expectedBenefit: details.expected_benefit,
    expectedDeliveryAt: details.expected_delivery_at ? formatDate(details.expected_delivery_at) : '',
    contactName: details.contact_name,
    contactPhone: details.contact_phone,
  };
}

export { APPROVAL_ENTITY, APPROVAL_ATTACHMENT_ENTITY };
export type { ApprovalAuditAction };
