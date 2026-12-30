/**
 * approvals 视图模型（纯函数，无 SQL）：状态文案/节点文案/可执行动作/脱敏/时间格式化全部在 service 层预计算，
 * 模板只展示（蓝图 §3.6：模板不算状态、不做权限与金额判断）。
 * S3-c：6 类共用同一 view-model（类型定义驱动：groups / childTables / print / list summary / guard data）。
 */
import { maskMoney, maskPhone } from '../../shared/pii.js';
import { availableActions } from '../../kernel/state-machine.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { APPROVAL_ACTION_LABELS, approvalWorkflow, type ApprovalAuditAction, type ApprovalWorkflowData } from './definitions/workflow.js';
import {
  APPROVAL_TYPE_DEFINITIONS,
  APPROVAL_TYPE_LABELS,
  APPROVAL_TYPE_SHORT_LABELS,
  getApprovalDefinition,
  type ApprovalType,
  type ApprovalTypeDefinition,
  type FieldMeta,
} from './definitions/index.js';
import { DEVICE_CATEGORY_OPTIONS } from './definitions/procurement-increase.js';
import { APPROVAL_ATTACHMENT_ENTITY, APPROVAL_ENTITY, LIST_TABS, LIST_TAB_LABELS, SENSITIVE_VIEW_PERMISSION, type ListTab } from './constants.js';
import {
  categoryLabel, methodLabel, nodeLabel, statusLabel, urgencyLabel,
  type ApprovalActionView, type ApprovalAttachmentView, type ApprovalChildTableView, type ApprovalDetailFieldView,
  type ApprovalDetailGroupView, type ApprovalDetailsView, type ApprovalListItemView, type ApprovalPrintView,
  type ApprovalTimelineItemView, type ApprovalView, type ListTabView,
} from './schema.js';
import type { ApplicationRow, ApplicationSummaryRow, ApprovalAuditRow, AttachmentRow, DetailsRow } from './repository.js';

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
  if (!value) return '';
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

function definitionFor(type: string): ApprovalTypeDefinition {
  return getApprovalDefinition(type) ?? APPROVAL_TYPE_DEFINITIONS.procurement_increase;
}

export function typeLabelOf(type: string): string {
  return (APPROVAL_TYPE_LABELS as Record<string, string>)[type] ?? type;
}

export function typeShortLabelOf(type: string): string {
  return (APPROVAL_TYPE_SHORT_LABELS as Record<string, string>)[type] ?? type;
}

export function toListItemView(row: ApplicationSummaryRow, sensitive: boolean): ApprovalListItemView {
  const isProcurement = row.type === 'procurement_increase';
  const summaryAmount = moneyText(row.s_amount ?? '', sensitive);
  return {
    id: row.id, type: row.type, typeLabel: typeLabelOf(row.type), title: row.title,
    status: row.status, statusLabel: statusLabel(row.status), currentNode: row.current_node, nodeLabel: nodeLabel(row.current_node),
    urgency: row.urgency, urgencyLabel: urgencyLabel(row.urgency), department: row.department,
    applicantId: row.applicant_id, applicantName: row.applicant_name ?? '',
    deviceName: isProcurement ? (row.device_name ?? '') : (row.s_primary ?? ''),
    supplierName: isProcurement ? (row.supplier_name ?? '') : (row.s_secondary ?? ''),
    totalAmount: isProcurement ? moneyText(row.total_amount ?? '', sensitive) : summaryAmount,
    budgetAmount: isProcurement ? moneyText(row.budget_amount ?? '', sensitive) : '',
    primary: row.s_primary ?? (isProcurement ? (row.device_name ?? '') : ''),
    secondary: row.s_secondary ?? (isProcurement ? (row.supplier_name ?? '') : ''),
    amount: summaryAmount, date: row.s_date ?? '', version: row.version,
    updatedAt: formatDateTime(row.updated_at), createdAt: formatDateTime(row.created_at),
  };
}

/** 采购增配旧详情视图（保留 21 字段形状兼容既有 API 断言；明细行来自 repository 的 camelCase 映射）。 */
export function toDetailsView(d: DetailsRow, sensitive: boolean): ApprovalDetailsView {
  const s = (k: string): string => (d[k] === null || d[k] === undefined ? '' : String(d[k]));
  return {
    deviceName: s('deviceName'), deviceCategory: s('deviceCategory'), deviceCategoryLabel: categoryText(s('deviceCategory')),
    deviceModel: s('deviceModel'), quantity: Number(d.quantity ?? 0),
    unitPrice: moneyText(s('unitPrice'), sensitive), totalAmount: moneyText(s('totalAmount'), sensitive),
    budgetAmount: moneyText(s('budgetAmount'), sensitive), budgetSource: s('budgetSource'),
    supplierName: s('supplierName'), supplierPhone: phoneText(s('supplierPhone'), sensitive),
    procurementMethod: s('procurementMethod'), procurementMethodLabel: methodLabel(s('procurementMethod')),
    comparisonCount: Number(d.comparisonCount ?? 0), comparisonSummary: s('comparisonSummary'),
    justification: s('justification'), expectedBenefit: s('expectedBenefit'),
    expectedDeliveryAt: d.expectedDeliveryAt ? String(d.expectedDeliveryAt) : null,
    contactName: s('contactName'), contactPhone: phoneText(s('contactPhone'), sensitive), redacted: !sensitive,
  };
}

/** 按字段元数据对原始值做格式化/脱敏（金额 → ¥ 或 ¥ ****；电话 → 掩码；下拉选项 → 中文标签）。 */
function formatFieldValue(meta: FieldMeta | undefined, raw: string, sensitive: boolean): string {
  if (raw === '' || raw === '—') return '—';
  if (meta) {
    if (meta.type === 'money') return moneyText(raw, sensitive);
    if (meta.type === 'tel' || meta.name === 'supplierPhone' || meta.name === 'contactPhone' || meta.name === 'vendorPhone') return phoneText(raw, sensitive);
    if (meta.type === 'select' && meta.options) {
      const hit = meta.options.find((o) => o.value === raw);
      if (hit) return hit.label;
    }
  }
  return raw;
}

/** 通用详情分组：definition.toDetailFields（原始值）→ 按字段元数据格式化/脱敏 → 按 group 聚合。 */
export function buildDetailGroups(def: ApprovalTypeDefinition, details: DetailsRow, sensitive: boolean): ApprovalDetailGroupView[] {
  const raw = [...def.toDetailFields(details), ...(def.computedDetailFields ? def.computedDetailFields(details) : [])];
  const byLabel = new Map<string, FieldMeta>();
  for (const f of def.fields) byLabel.set(f.label, f);
  const groups: { title: string; fields: ApprovalDetailFieldView[] }[] = [];
  const index = new Map<string, ApprovalDetailFieldView[]>();
  for (const item of raw) {
    const value = item.format === 'money' ? moneyText(item.value, sensitive) : item.format === 'phone' ? phoneText(item.value, sensitive) : formatFieldValue(byLabel.get(item.label), item.value, sensitive);
    const field: ApprovalDetailFieldView = { label: item.label, value, group: item.group, sensitive: item.sensitive === true, empty: item.empty === true || value === '—' };
    let arr = index.get(item.group);
    if (!arr) {
      arr = [];
      index.set(item.group, arr);
      groups.push({ title: item.group, fields: arr });
    }
    arr.push(field);
  }
  return groups;
}

/** 通用关系型子表视图（供应商报价 / 零部件清单）；金额按权限脱敏，布尔转 是/否。 */
export function buildChildTables(def: ApprovalTypeDefinition, details: DetailsRow, sensitive: boolean): ApprovalChildTableView[] {
  const out: ApprovalChildTableView[] = [];
  for (const t of def.childTables ?? []) {
    const rows: Record<string, string>[] = [];
    if (t.key === 'quotations') {
      const list = Array.isArray(details.quotations) ? (details.quotations as Record<string, unknown>[]) : [];
      for (const q of list) {
        const row: Record<string, string> = {};
        for (const col of t.columns) {
          const v = q[col.key];
          if (col.kind === 'money') row[col.key] = moneyText(v === null || v === undefined ? '' : String(v), sensitive);
          else if (col.kind === 'bool') row[col.key] = v === true ? '是' : '否';
          else row[col.key] = v === null || v === undefined ? '' : String(v);
        }
        rows.push(row);
      }
    } else {
      const list = Array.isArray(details.partsReplaced) ? (details.partsReplaced as unknown[]) : [];
      for (const p of list) rows.push({ partName: String(p ?? '') });
    }
    out.push({ key: t.key, title: t.title, columns: t.columns.map((c) => ({ key: c.key, label: c.label, kind: c.kind })), rows });
  }
  return out;
}

export function toPrintView(def: ApprovalTypeDefinition): ApprovalPrintView {
  return { ...def.print };
}

export function toAttachmentView(a: AttachmentRow, downloadUrl: string | null): ApprovalAttachmentView {
  return {
    id: a.id, category: a.category, categoryLabel: categoryLabel(a.category), fileName: a.file_name, contentType: a.content_type,
    sizeBytes: Number(a.size_bytes), sizeLabel: formatBytes(Number(a.size_bytes)), downloadUrl,
    uploadedBy: a.uploaded_by, uploadedByName: a.uploaded_by_name ?? '', createdAt: formatDateTime(a.created_at),
  };
}

export function toTimelineItem(row: ApprovalAuditRow): ApprovalTimelineItemView {
  return {
    id: Number(row.id), action: row.action, actionLabel: (APPROVAL_ACTION_LABELS as Record<string, string>)[row.action] ?? row.action,
    fromStatus: row.from_status, toStatus: row.to_status,
    fromStatusLabel: row.from_status ? statusLabel(row.from_status) : '', toStatusLabel: statusLabel(row.to_status),
    node: row.node, nodeLabel: nodeLabel(row.node), operatorId: row.operator_id, operatorName: row.operator_name,
    operatorRole: row.operator_role, comment: row.comment, decidedAt: formatDateTime(row.decided_at),
  };
}

/** 状态机数据：按审批类型定义 buildGuardData 生成（6 类共用；采购保留 unitPriceCents 兼容）。 */
export function buildWorkflowData(app: ApplicationRow, details: DetailsRow, comment = ''): ApprovalWorkflowData {
  const def = definitionFor(app.type);
  const guard = def.buildGuardData({ ...details, applicantId: app.applicant_id, comment });
  return {
    applicantId: app.applicant_id,
    unitPriceCents: app.type === 'procurement_increase' ? guard.amountCents : undefined,
    amountCents: guard.amountCents,
    justification: guard.justification,
    extraOk: guard.extraOk,
    comment,
  };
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
    machine: approvalWorkflow, current: app.status, actor: { id: principal.userId, role: principal.role },
    ctx: { comment: '（待填写）' }, data,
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
  const def = definitionFor(app.type);
  const sensitive = canSeeSensitive(principal);
  const actions = await buildActions(principal, app, details);
  return {
    id: app.id, type: app.type, typeLabel: typeLabelOf(app.type), typeShortLabel: typeShortLabelOf(app.type),
    title: app.title, summary: app.summary, status: app.status, statusLabel: statusLabel(app.status), statusTone: statusTone(app.status),
    currentNode: app.current_node, nodeLabel: nodeLabel(app.current_node), urgency: app.urgency, urgencyLabel: urgencyLabel(app.urgency),
    department: app.department, applicantId: app.applicant_id, applicantName: app.applicant_name ?? '', version: app.version,
    submittedAt: app.submitted_at ? formatDateTime(app.submitted_at) : null,
    decidedAt: app.decided_at ? formatDateTime(app.decided_at) : null,
    archivedAt: app.archived_at ? formatDateTime(app.archived_at) : null,
    createdAt: formatDateTime(app.created_at), updatedAt: formatDateTime(app.updated_at),
    details: app.type === 'procurement_increase' ? toDetailsView(details, sensitive) : { redacted: !sensitive },
    groups: buildDetailGroups(def, details, sensitive),
    childTables: buildChildTables(def, details, sensitive),
    print: toPrintView(def),
    attachments: attachments.map((a) => toAttachmentView(a, storageConfigured ? `/api/v2/approvals/${app.id}/attachments/${a.id}/download` : null)),
    timeline: audits.map(toTimelineItem),
    actions,
  };
}

/** 列表筛选标签（保留当前搜索/类型/紧急度筛选参数；数量由 service 预计算）。 */
export function buildTabViews(active: ListTab, counts: Record<ListTab, number | null>, baseQuery: { q?: string; type?: string; urgency?: string }): ListTabView[] {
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

function strOf(v: unknown): string {
  return v === null || v === undefined ? '' : String(v);
}

/** 草稿/编辑表单的扁平初始值（模板渲染 input value 用；6 类通用 + 配件报价 4 组 + 超期零部件文本）。 */
export function buildFormValues(app: ApplicationRow | null, details: DetailsRow | null, type?: ApprovalType): Record<string, string> {
  if (!app || !details) return {};
  const def = definitionFor(type ?? app.type);
  const out: Record<string, string> = { title: app.title, department: app.department, urgency: app.urgency, summary: app.summary };
  for (const f of def.fields) {
    if (f.name === 'title' || f.name === 'department' || f.name === 'urgency' || f.name === 'summary') continue;
    if (f.name === 'partsReplacedText') {
      const parts = Array.isArray(details.partsReplaced) ? (details.partsReplaced as unknown[]) : [];
      out.partsReplacedText = parts.map((p) => String(p ?? '')).join('\n');
      continue;
    }
    out[f.name] = strOf(details[f.name]);
  }
  if (def.type === 'part_replacement') {
    const list = Array.isArray(details.quotations) ? (details.quotations as Record<string, unknown>[]) : [];
    for (let i = 1; i <= 4; i += 1) {
      const q = list[i - 1];
      out[`q${i}_supplier`] = q ? strOf(q.supplier) : '';
      out[`q${i}_partModel`] = q ? strOf(q.partModel) : '';
      out[`q${i}_price`] = q ? strOf(q.price) : '';
      out[`q${i}_leadTimeDays`] = q ? strOf(q.leadTimeDays) : '';
      out[`q${i}_warrantyMonths`] = q ? strOf(q.warrantyMonths) : '';
      out[`q${i}_isRecommended`] = q && q.isRecommended === true ? 'true' : '';
      out[`q${i}_notes`] = q ? strOf(q.notes) : '';
    }
  }
  return out;
}

export { APPROVAL_ENTITY, APPROVAL_ATTACHMENT_ENTITY };
export type { ApprovalAuditAction };
