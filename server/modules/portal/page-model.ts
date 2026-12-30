/**
 * portal SSR 视图模型（纯函数，无 SQL）：公开门户页面（/portal/public、/portal/public/announcements/:id）、
 * 院内公开门户管理页（/portal）、供应商协同页（/portal/supplier）的预计算视图模型。
 * 模板只做展示循环（for/each），不做状态/权限/格式判断。
 */
import {
  ANNOUNCEMENT_AUDIENCES,
  ANNOUNCEMENT_CATEGORY_LABELS,
  ANNOUNCEMENT_STATUSES,
  ANNOUNCEMENT_STATUS_LABELS,
  CERT_TYPES,
  CERT_TYPE_LABELS,
  FEEDBACK_CATEGORIES,
  FEEDBACK_CATEGORY_LABELS,
  MESSAGE_CATEGORIES,
  MESSAGE_CATEGORY_LABELS,
  ORDER_ACTIONS,
  ORDER_STATUS_LABELS,
  PORTAL_SECTIONS,
  PORTAL_SECTION_LABELS,
  SUPPLIER_PROFILE_STATUSES,
} from './constants.js';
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
  SupplierProfileView,
} from './schema.js';
import { toneOf } from './view-model.js';

export interface SelectOptionVm {
  readonly value: string;
  readonly label: string;
  readonly selected: boolean;
}

export interface LinkVm {
  readonly label: string;
  readonly href: string;
  readonly active: boolean;
}

export function optionsFrom(values: readonly string[], labels: Record<string, string>, current: string | undefined, allLabel?: string): SelectOptionVm[] {
  const out: SelectOptionVm[] = [];
  if (allLabel !== undefined) out.push({ value: '', label: allLabel, selected: current === undefined || current === '' });
  for (const v of values) out.push({ value: v, label: labels[v] ?? v, selected: current === v });
  return out;
}

export const SECTION_OPTIONS = PORTAL_SECTIONS.map((s) => ({ value: s, label: PORTAL_SECTION_LABELS[s] }));

export function sectionTabs(current: string | undefined, baseHref: string): LinkVm[] {
  const tabs: LinkVm[] = [{ label: '全部', href: baseHref, active: current === undefined || current === '' }];
  for (const s of PORTAL_SECTIONS) tabs.push({ label: PORTAL_SECTION_LABELS[s], href: `${baseHref}?section=${s}`, active: current === s });
  return tabs;
}

export function supplierNav(active: string): LinkVm[] {
  const items: Array<[string, string, string]> = [
    ['overview', '工作台', '/portal/supplier'],
    ['profile', '企业档案与资质', '/portal/supplier/profile'],
    ['orders', '订单协同', '/portal/supplier/orders'],
    ['contracts', '合同与发票', '/portal/supplier/contracts'],
    ['messages', '留言与反馈', '/portal/supplier/messages'],
  ];
  return items.map(([key, label, href]) => ({ label, href, active: key === active }));
}

export function adminNav(active: string): LinkVm[] {
  const items: Array<[string, string, string]> = [
    ['contents', '门户内容', '/portal'],
    ['announcements', '门户公告', '/portal/announcements'],
    ['suppliers', '供应商协同', '/portal/suppliers'],
  ];
  return items.map(([key, label, href]) => ({ label, href, active: key === active }));
}

export interface PaginationVm {
  readonly page: number;
  readonly pageSize: number;
  readonly totalPages: number;
  readonly total: number;
  readonly hasPrev: boolean;
  readonly hasNext: boolean;
  readonly prevHref: string;
  readonly nextHref: string;
}

export function buildPagination(baseHref: string, params: Record<string, string | undefined>, page: number, pageSize: number, total: number): PaginationVm {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const href = (p: number): string => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') sp.set(k, v);
    sp.set('page', String(p));
    return `${baseHref}?${sp.toString()}`;
  };
  return {
    page,
    pageSize,
    totalPages,
    total,
    hasPrev: page > 1,
    hasNext: page < totalPages,
    prevHref: href(Math.max(1, page - 1)),
    nextHref: href(Math.min(totalPages, page + 1)),
  };
}

// ---- 公开门户 ----
export interface PublicContentCardVm {
  readonly id: string;
  readonly slug: string;
  readonly section: string;
  readonly sectionLabel: string;
  readonly title: string;
  readonly summary: string;
  readonly body: string;
  readonly publishedAtLabel: string;
  readonly detailHref: string;
}

export function toPublicContentCardVm(v: PublicContentView): PublicContentCardVm {
  return {
    id: v.id,
    slug: v.slug,
    section: v.section,
    sectionLabel: v.sectionLabel,
    title: v.title,
    summary: v.summary,
    body: v.body,
    publishedAtLabel: v.publishedAt ?? '—',
    detailHref: `/portal/public/contents/${v.slug}`,
  };
}

export interface AnnouncementCardVm {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly body: string;
  readonly categoryLabel: string;
  readonly audienceLabel: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly isPinned: boolean;
  readonly publishAtLabel: string;
  readonly expireAtLabel: string;
  readonly createdByName: string;
  readonly version: number;
  readonly detailHref: string;
  readonly editHref: string | null;
  readonly canViewPublic: boolean;
  readonly canPublish: boolean;
  readonly canArchive: boolean;
  readonly publishKey: string;
  readonly archiveKey: string;
  readonly publishAction: string;
  readonly archiveAction: string;
  readonly isAdmin: boolean;
}

export function toAnnouncementCardVm(v: AnnouncementView, opts: { isAdmin: boolean; editHref?: string; detailHref: string; publishKey: string; archiveKey: string; publishAction: string; archiveAction: string }): AnnouncementCardVm {
  return {
    id: v.id,
    title: v.title,
    summary: v.summary,
    body: v.body,
    categoryLabel: v.categoryLabel,
    audienceLabel: v.audienceLabel,
    statusLabel: v.statusLabel,
    statusTone: toneOf(v.status),
    isPinned: v.isPinned,
    publishAtLabel: v.publishAt ?? '—',
    expireAtLabel: v.expireAt ?? '—',
    createdByName: v.createdByName,
    version: v.version,
    detailHref: opts.detailHref,
    editHref: opts.editHref ?? null,
    canViewPublic: v.status === 'published' && v.audience === 'public',
    canPublish: opts.isAdmin && v.status === 'draft',
    canArchive: opts.isAdmin && v.status === 'published',
    publishKey: opts.publishKey,
    archiveKey: opts.archiveKey,
    publishAction: opts.publishAction,
    archiveAction: opts.archiveAction,
    isAdmin: opts.isAdmin,
  };
}

export interface ContactVm {
  readonly id: string;
  readonly name: string;
  readonly department: string;
  readonly phone: string;
  readonly email: string;
  readonly serviceHours: string;
}

export function toContactVm(c: ContactView): ContactVm {
  return { id: c.id, name: c.name, department: c.department, phone: c.phone, email: c.email, serviceHours: c.serviceHours };
}

// ---- 院内公开门户管理 ----
export interface ContentAdminRowVm {
  readonly id: string;
  readonly slug: string;
  readonly section: string;
  readonly sectionLabel: string;
  readonly title: string;
  readonly summary: string;
  readonly body: string;
  readonly sortOrder: number;
  readonly isPublished: boolean;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly publishedAtLabel: string;
  readonly updatedAtLabel: string;
  readonly version: number;
  readonly editHref: string;
  readonly editKey: string;
  readonly publicHref: string;
  readonly canPublish: boolean;
  readonly publishKey: string;
}

export interface ContentAdminRowInput {
  readonly view: PublicContentView;
  readonly publishKey: string;
  readonly editKey: string;
}

export function toContentAdminRowVm(i: ContentAdminRowInput): ContentAdminRowVm {
  const v = i.view;
  const isPublished = v.isPublished;
  return {
    id: v.id,
    slug: v.slug,
    section: v.section,
    sectionLabel: v.sectionLabel,
    title: v.title,
    summary: v.summary,
    body: v.body,
    sortOrder: v.sortOrder,
    isPublished,
    statusLabel: isPublished ? '已发布' : '草稿',
    statusTone: isPublished ? 'ok' : 'warn',
    publishedAtLabel: v.publishedAt ?? '—',
    updatedAtLabel: v.updatedAt,
    version: v.version,
    editHref: `/portal/contents/${v.id}/edit`,
    publicHref: `/portal/public/contents/${v.slug}`,
    canPublish: !isPublished,
    publishKey: i.publishKey,
    editKey: i.editKey,
  };
}

export interface SupplierAdminRowVm {
  readonly id: string;
  readonly supplierId: string;
  readonly supplierCode: string;
  readonly supplierName: string;
  readonly displayName: string;
  readonly contactName: string;
  readonly contactPhone: string;
  readonly contactEmail: string;
  readonly status: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly updatedAt: string;
  readonly detailHref: string;
}

export function toSupplierAdminRowVm(p: SupplierProfileView): SupplierAdminRowVm {
  return {
    id: p.id,
    supplierId: p.supplierId,
    supplierCode: p.supplierCode,
    supplierName: p.supplierName,
    displayName: p.displayName,
    contactName: p.contactName,
    contactPhone: p.contactPhone,
    contactEmail: p.contactEmail,
    status: p.status,
    statusLabel: p.statusLabel,
    statusTone: toneOf(p.status),
    updatedAt: p.updatedAt,
    detailHref: `/portal/suppliers/${p.id}`,
  };
}

export interface QualificationCardVm {
  readonly id: string;
  readonly certType: string;
  readonly certTypeLabel: string;
  readonly certNo: string;
  readonly issuedOn: string;
  readonly expiresAt: string;
  readonly remark: string;
  readonly status: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly daysToExpiry: number | null;
  readonly expiryState: string;
  readonly expiryLabel: string;
  readonly expiryTone: string;
}

export function toQualificationCardVm(q: QualificationView): QualificationCardVm {
  return {
    id: q.id,
    certType: q.certType,
    certTypeLabel: q.certTypeLabel,
    certNo: q.certNo,
    issuedOn: q.issuedOn,
    expiresAt: q.expiresAt,
    remark: q.remark,
    status: q.status,
    statusLabel: q.statusLabel,
    statusTone: toneOf(q.status),
    daysToExpiry: q.daysToExpiry,
    expiryState: q.expiryState,
    expiryLabel: q.expiryLabel,
    expiryTone: q.expiryState === 'expired' ? 'danger' : q.expiryState === 'expiring' ? 'warn' : q.expiryState === 'valid' ? 'ok' : 'muted',
  };
}

export interface ReminderVm {
  readonly id: string;
  readonly certTypeLabel: string;
  readonly certNo: string;
  readonly expiresAt: string;
  readonly expiryLabel: string;
  readonly expiryState: string;
  readonly expiryTone: string;
}

export function toReminderVm(q: QualificationView): ReminderVm {
  return {
    id: q.id,
    certTypeLabel: q.certTypeLabel,
    certNo: q.certNo,
    expiresAt: q.expiresAt,
    expiryLabel: q.expiryLabel,
    expiryState: q.expiryState,
    expiryTone: q.expiryState === 'expired' ? 'danger' : 'warn',
  };
}
