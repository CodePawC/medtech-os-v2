/**
 * portal 视图模型（纯函数，无 SQL）：行 → API 视图、中文文案、时间格式化（Asia/Shanghai 固定 +08:00）、资质到期状态。
 * 模板只展示预计算值（蓝图 §3.6）。
 */
import {
  ANNOUNCEMENT_AUDIENCE_LABELS,
  ANNOUNCEMENT_CATEGORY_LABELS,
  ANNOUNCEMENT_STATUS_LABELS,
  CERT_TYPE_LABELS,
  CONTRACT_STATUS_LABELS,
  FEEDBACK_CATEGORY_LABELS,
  FEEDBACK_STATUS_LABELS,
  INVOICE_STATUS_LABELS,
  MESSAGE_CATEGORY_LABELS,
  MESSAGE_SENDER_LABELS,
  MESSAGE_STATUS_LABELS,
  ORDER_STATUS_LABELS,
  PORTAL_SECTION_LABELS,
  QUALIFICATION_REMIND_DAYS,
  QUALIFICATION_STATUS_LABELS,
  SUPPLIER_PROFILE_STATUS_LABELS,
} from './constants.js';
import type {
  AnnouncementRow,
  ContactRow,
  ContractRow,
  FeedbackRow,
  InvoiceRow,
  MessageRow,
  OrderRow,
  PublicContentRow,
  QualificationRow,
  SupplierAccountRow,
  SupplierProfileRow,
} from './repository.js';
import type {
  AnnouncementView,
  ContactView,
  ContractView,
  FeedbackView,
  InvoiceView,
  MessageView,
  OrderView,
  PublicContentView,
  QualificationView,
  SupplierAccountView,
  SupplierProfileView,
} from './schema.js';

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** 时间格式化为 Asia/Shanghai 的 YYYY-MM-DD HH:mm（无夏令时，固定 +08:00）。 */
export function formatDateTime(value: Date | string | null | undefined): string {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const shifted = new Date(d.getTime() + SHANGHAI_OFFSET_MS);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${p(shifted.getUTCMonth() + 1)}-${p(shifted.getUTCDate())} ${p(shifted.getUTCHours())}:${p(shifted.getUTCMinutes())}`;
}

/** 日期/时间戳格式化为 Asia/Shanghai 的 YYYY-MM-DD（DATE 列 pg 默认返回 YYYY-MM-DD 字符串或 Date）。 */
export function formatDate(value: Date | string | null | undefined): string {
  if (!value) return '';
  if (typeof value === 'string') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    const m = /^(\d{4}-\d{2}-\d{2})T/.exec(value);
    if (m && value.endsWith('Z') === false && !/[+-]\d{2}:?\d{2}$/.test(value)) return m[1] as string;
  }
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const shifted = new Date(d.getTime() + SHANGHAI_OFFSET_MS);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${p(shifted.getUTCMonth() + 1)}-${p(shifted.getUTCDate())}`;
}

/** 当前日期（Asia/Shanghai）YYYY-MM-DD，用于资质到期计算（服务端统一口径）。 */
export function shanghaiToday(now: Date = new Date()): string {
  return formatDate(now);
}

/** 金额字符串规范为两位小数（NUMERIC(14,2) 文本输出，不经过浮点计算）。 */
export function normalizeAmount(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '0.00';
  const s = String(value).trim();
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) return s;
  const frac = (m[3] ?? '').padEnd(2, '0').slice(0, 2);
  return `${m[1]}${m[2]}.${frac}`;
}

function label(map: Record<string, string>, key: string): string {
  return map[key] ?? key;
}

export function expiryInfo(expiresAt: string, status: string, today: string): { daysToExpiry: number | null; expiryState: string; expiryLabel: string } {
  if (status !== 'active') return { daysToExpiry: null, expiryState: 'revoked', expiryLabel: '已撤销' };
  const exp = Date.parse(`${formatDate(expiresAt)}T00:00:00Z`);
  const now = Date.parse(`${today}T00:00:00Z`);
  if (Number.isNaN(exp) || Number.isNaN(now)) return { daysToExpiry: null, expiryState: 'unknown', expiryLabel: '日期无效' };
  const days = Math.round((exp - now) / DAY_MS);
  if (days < 0) return { daysToExpiry: days, expiryState: 'expired', expiryLabel: `已过期 ${Math.abs(days)} 天` };
  if (days === 0) return { daysToExpiry: 0, expiryState: 'expiring', expiryLabel: '今日到期' };
  if (days <= QUALIFICATION_REMIND_DAYS) return { daysToExpiry: days, expiryState: 'expiring', expiryLabel: `${days} 天后到期` };
  return { daysToExpiry: days, expiryState: 'valid', expiryLabel: '有效' };
}

export function toPublicContentView(r: PublicContentRow): PublicContentView {
  return {
    id: r.id,
    slug: r.slug,
    section: r.section,
    sectionLabel: label(PORTAL_SECTION_LABELS as Record<string, string>, r.section),
    title: r.title,
    summary: r.summary,
    body: r.body,
    sortOrder: r.sort_order,
    isPublished: r.is_published,
    version: r.version,
    publishedAt: r.published_at ? formatDateTime(r.published_at) : null,
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toAnnouncementView(r: AnnouncementRow): AnnouncementView {
  return {
    id: r.id,
    audience: r.audience,
    audienceLabel: label(ANNOUNCEMENT_AUDIENCE_LABELS as Record<string, string>, r.audience),
    category: r.category,
    categoryLabel: label(ANNOUNCEMENT_CATEGORY_LABELS as Record<string, string>, r.category),
    title: r.title,
    summary: r.summary,
    body: r.body,
    isPinned: r.is_pinned,
    status: r.status,
    statusLabel: label(ANNOUNCEMENT_STATUS_LABELS as Record<string, string>, r.status),
    publishAt: r.publish_at ? formatDateTime(r.publish_at) : null,
    expireAt: r.expire_at ? formatDateTime(r.expire_at) : null,
    createdByName: r.created_by_name ?? r.created_by,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toContactView(r: ContactRow): ContactView {
  return {
    id: r.id,
    name: r.name,
    department: r.department,
    phone: r.phone,
    email: r.email,
    serviceHours: r.service_hours,
    sortOrder: r.sort_order,
    isActive: r.is_active,
    version: r.version,
  };
}

export function toSupplierProfileView(r: SupplierProfileRow): SupplierProfileView {
  return {
    id: r.id,
    supplierId: r.supplier_id,
    supplierCode: r.supplier_code ?? '',
    supplierName: r.supplier_name ?? '',
    displayName: r.display_name,
    contactName: r.contact_name,
    contactPhone: r.contact_phone,
    contactEmail: r.contact_email,
    businessScope: r.business_scope,
    serviceRegion: r.service_region,
    status: r.status,
    statusLabel: label(SUPPLIER_PROFILE_STATUS_LABELS, r.status),
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toSupplierAccountView(r: SupplierAccountRow): SupplierAccountView {
  return {
    id: r.id,
    supplierId: r.supplier_id,
    userId: r.user_id,
    username: r.username ?? '',
    displayName: r.display_name ?? '',
    title: r.title,
    isActive: r.is_active,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
  };
}

export function toQualificationView(r: QualificationRow, today: string = shanghaiToday()): QualificationView {
  const exp = expiryInfo(r.expires_at, r.status, today);
  return {
    id: r.id,
    supplierId: r.supplier_id,
    certType: r.cert_type,
    certTypeLabel: label(CERT_TYPE_LABELS as Record<string, string>, r.cert_type),
    certNo: r.cert_no,
    issuedOn: formatDate(r.issued_on),
    expiresAt: formatDate(r.expires_at),
    remark: r.remark,
    status: r.status,
    statusLabel: label(QUALIFICATION_STATUS_LABELS, r.status),
    daysToExpiry: exp.daysToExpiry,
    expiryState: exp.expiryState,
    expiryLabel: exp.expiryLabel,
    version: r.version,
  };
}

export function toOrderView(r: OrderRow): OrderView {
  return {
    id: r.id,
    supplierId: r.supplier_id,
    orderNo: r.order_no,
    title: r.title,
    amount: normalizeAmount(r.amount),
    status: r.status,
    statusLabel: label(ORDER_STATUS_LABELS as Record<string, string>, r.status),
    expectedDeliveryAt: r.expected_delivery_at ? formatDate(r.expected_delivery_at) : null,
    note: r.note,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toContractView(r: ContractRow): ContractView {
  return {
    id: r.id,
    supplierId: r.supplier_id,
    contractNo: r.contract_no,
    title: r.title,
    amount: normalizeAmount(r.amount),
    startsOn: formatDate(r.starts_on),
    endsOn: formatDate(r.ends_on),
    status: r.status,
    statusLabel: label(CONTRACT_STATUS_LABELS, r.status),
    note: r.note,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toInvoiceView(r: InvoiceRow): InvoiceView {
  return {
    id: r.id,
    supplierId: r.supplier_id,
    orderId: r.order_id,
    invoiceNo: r.invoice_no,
    amount: normalizeAmount(r.amount),
    issuedOn: formatDate(r.issued_on),
    dueOn: formatDate(r.due_on),
    status: r.status,
    statusLabel: label(INVOICE_STATUS_LABELS as Record<string, string>, r.status),
    note: r.note,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

export function toMessageView(r: MessageRow): MessageView {
  return {
    id: r.id,
    supplierId: r.supplier_id,
    parentId: r.parent_id,
    category: r.category,
    categoryLabel: label(MESSAGE_CATEGORY_LABELS as Record<string, string>, r.category),
    subject: r.subject,
    body: r.body,
    senderType: r.sender_type,
    senderTypeLabel: label(MESSAGE_SENDER_LABELS, r.sender_type),
    senderName: r.sender_name ?? r.sender_user_id,
    status: r.status,
    statusLabel: label(MESSAGE_STATUS_LABELS, r.status),
    version: r.version,
    createdAt: formatDateTime(r.created_at),
  };
}

export function toFeedbackView(r: FeedbackRow): FeedbackView {
  return {
    id: r.id,
    supplierId: r.supplier_id,
    category: r.category,
    categoryLabel: label(FEEDBACK_CATEGORY_LABELS as Record<string, string>, r.category),
    subject: r.subject,
    content: r.content,
    status: r.status,
    statusLabel: label(FEEDBACK_STATUS_LABELS, r.status),
    handlingNote: r.handling_note,
    submittedBy: r.submitted_by,
    handledBy: r.handled_by,
    version: r.version,
    createdAt: formatDateTime(r.created_at),
    updatedAt: formatDateTime(r.updated_at),
  };
}

/** 徽标色调（模板只展示 badge-<tone>，不判断状态）。 */
export function toneOf(status: string): 'ok' | 'warn' | 'danger' | 'muted' | 'info' {
  if (['active', 'published', 'delivered', 'paid', 'verified', 'resolved', 'valid'].includes(status)) return 'ok';
  if (['draft', 'pending', 'submitted', 'open', 'processing', 'expiring'].includes(status)) return 'warn';
  if (['suspended', 'cancelled', 'rejected', 'terminated', 'expired', 'revoked'].includes(status)) return 'danger';
  if (['confirmed', 'shipped', 'replied', 'closed', 'archived'].includes(status)) return 'muted';
  return 'info';
}
