/**
 * portal SSR 页面视图模型服务（纯读取 + VM 预计算；由 PortalService 继承复用，不单独注册路由）。
 * 公开门户：首页/内容详情/公告列表/公告详情；院内管理：内容列表与表单/公告列表与表单/联系渠道与到期提醒。
 * 所有状态、权限、链接、徽标色调在服务端预计算，模板只做展示循环。
 */
import type pg from 'pg';
import { randomUUID } from 'node:crypto';
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { hasPermission, PERMISSIONS } from '../../shared/rbac.js';
import * as repo from './repository.js';
import * as supplierRepo from './repository-supplier.js';
import { shanghaiToday, toAnnouncementView, toContactView, toPublicContentView, toQualificationView } from './view-model.js';
import { PORTAL_SECTIONS, PORTAL_SECTION_LABELS, QUALIFICATION_REMIND_DAYS } from './constants.js';
import {
  adminNav,
  buildPagination,
  sectionTabs,
  toAnnouncementCardVm,
  toContactVm,
  toContentAdminRowVm,
  toPublicContentCardVm,
  toReminderVm,
  type AnnouncementCardVm,
  type ContentAdminRowVm,
  type PublicContentCardVm,
} from './page-model.js';
import { buildAnnouncementForm, buildContactForm, buildContentForm } from './page-model-forms.js';
import { announcementCategoryOptions } from './page-model-supplier.js';
import type { PortalAnnouncementPageQuery, PortalListPageQuery } from './schema-forms.js';

export interface PortalPageServiceOptions {
  readonly pool: pg.Pool;
}

export function newSsrKey(): string {
  return `ssr-${randomUUID()}`;
}

function portalNotFound(message: string): AppError {
  return new AppError(ERROR_CODES.PORTAL_NOT_FOUND, HTTP_STATUS.notFound, message);
}

function stateInvalid(message: string): AppError {
  return new AppError(ERROR_CODES.STATE_INVALID_TRANSITION, HTTP_STATUS.unprocessable, message);
}

const EMPTY_CARD_OPTS = { isAdmin: false, publishKey: '', archiveKey: '', publishAction: '', archiveAction: '' } as const;

export class PortalPageService {
  protected readonly pool: pg.Pool;

  constructor(opts: PortalPageServiceOptions) {
    this.pool = opts.pool;
  }

  protected db(): pg.Pool {
    if (!this.pool) throw new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, HTTP_STATUS.serviceUnavailable, '数据库未就绪');
    return this.pool;
  }

  protected canWrite(principal: RequestPrincipal): boolean {
    return hasPermission(principal, PERMISSIONS.PORTAL_WRITE);
  }

  // ---------- 公开门户（匿名只读） ----------

  async publicHomePage(_principal: RequestPrincipal | undefined): Promise<Record<string, unknown>> {
    const db = this.db();
    const [contentRows, annRes, contactRows] = await Promise.all([
      repo.listPublishedContents(db),
      repo.listPublicAnnouncements(db, { limit: 5, offset: 0 }),
      repo.listActiveContacts(db),
    ]);
    const contents = contentRows.map((r) => toPublicContentCardVm(toPublicContentView(r)));
    const sections = PORTAL_SECTIONS.map((s) => ({
      key: s,
      label: PORTAL_SECTION_LABELS[s],
      contents: contents.filter((c) => c.section === s),
    }));
    const announcements: AnnouncementCardVm[] = annRes.rows.map((r) => {
      const v = toAnnouncementView(r);
      return toAnnouncementCardVm(v, { ...EMPTY_CARD_OPTS, detailHref: `/portal/public/announcements/${v.id}` });
    });
    return {
      sections,
      announcements,
      contacts: contactRows.map((r) => toContactVm(toContactView(r))),
      announcementsHref: '/portal/public/announcements',
      hasAnnouncements: announcements.length > 0,
    };
  }

  async publicContentPage(slug: string): Promise<Record<string, unknown>> {
    const row = await repo.findPublishedContentBySlug(this.db(), slug);
    if (!row) throw portalNotFound('内容不存在');
    const view = toPublicContentView(row);
    const content: PublicContentCardVm = toPublicContentCardVm(view);
    return { title: view.title, content, backHref: '/portal/public' };
  }

  async publicAnnouncementsPage(q: PortalAnnouncementPageQuery): Promise<Record<string, unknown>> {
    const pinnedOnly = q.pinned === 'true';
    const { rows, total } = await repo.listPublicAnnouncements(this.db(), {
      q: q.q,
      category: q.category,
      pinnedOnly,
      limit: q.pageSize,
      offset: (q.page - 1) * q.pageSize,
    });
    const cards = rows.map((r) => {
      const v = toAnnouncementView(r);
      return toAnnouncementCardVm(v, { ...EMPTY_CARD_OPTS, detailHref: `/portal/public/announcements/${v.id}` });
    });
    const pinnedOptions = [
      { value: '', label: '全部', selected: q.pinned === undefined || q.pinned === '' },
      { value: 'true', label: '仅置顶', selected: q.pinned === 'true' },
    ];
    return {
      rows: cards,
      total,
      filters: { q: q.q ?? '', category: q.category ?? '', pinned: q.pinned ?? '' },
      selects: { categoryOptions: announcementCategoryOptions(q.category, true), pinnedOptions },
      pagination: buildPagination('/portal/public/announcements', { q: q.q, category: q.category, pinned: q.pinned }, q.page, q.pageSize, total),
      backHref: '/portal/public',
    };
  }

  async publicAnnouncementPage(id: string): Promise<Record<string, unknown>> {
    const row = await repo.findPublicAnnouncementById(this.db(), id);
    if (!row) throw portalNotFound('公告不存在');
    const v = toAnnouncementView(row);
    const announcement = toAnnouncementCardVm(v, { ...EMPTY_CARD_OPTS, detailHref: `/portal/public/announcements/${v.id}` });
    return { title: v.title, announcement, backHref: '/portal/public/announcements' };
  }

  // ---------- 院内：门户内容管理 ----------

  async contentsPage(principal: RequestPrincipal, q: PortalListPageQuery): Promise<Record<string, unknown>> {
    const canWrite = this.canWrite(principal);
    const { rows, total } = await repo.listContentsAdmin(this.db(), {
      section: q.section,
      includeUnpublished: canWrite,
      limit: q.pageSize,
      offset: (q.page - 1) * q.pageSize,
    });
    const cards: ContentAdminRowVm[] = rows.map((r) => {
      const view = toPublicContentView(r);
      return toContentAdminRowVm({
        view,
        publishKey: `ssr-${view.id}-${principal.userId}-publish-v${view.version}`,
        editKey: `ssr-${view.id}-${principal.userId}-edit-v${view.version}`,
      });
    });
    return {
      rows: cards,
      total,
      tabs: sectionTabs(q.section, '/portal'),
      filters: { section: q.section ?? '', q: q.q ?? '' },
      pagination: buildPagination('/portal', { section: q.section }, q.page, q.pageSize, total),
      canWrite,
      principalName: principal.displayName,
      adminNav: adminNav('contents'),
    };
  }

  async contentNewPage(): Promise<Record<string, unknown>> {
    return { form: buildContentForm('create', null, newSsrKey()) };
  }

  async contentEditPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const row = await repo.findContentById(this.db(), id);
    if (!row || (!row.is_published && !this.canWrite(principal))) throw portalNotFound('门户内容不存在');
    const view = toPublicContentView(row);
    return {
      form: buildContentForm('edit', view, newSsrKey()),
      canWrite: this.canWrite(principal),
      principalName: principal.displayName,
    };
  }

  // ---------- 院内：门户公告管理 ----------

  async announcementsPage(principal: RequestPrincipal, q: PortalAnnouncementPageQuery): Promise<Record<string, unknown>> {
    const canWrite = this.canWrite(principal);
    const { rows, total } = await repo.listAnnouncementsAdmin(this.db(), {
      q: q.q,
      category: q.category,
      includeUnpublished: canWrite,
      limit: q.pageSize,
      offset: (q.page - 1) * q.pageSize,
    });
    const cards = rows.map((r) => {
      const v = toAnnouncementView(r);
      return toAnnouncementCardVm(v, {
        isAdmin: canWrite,
        editHref: canWrite && v.status !== 'archived' ? `/portal/announcements/${v.id}/edit` : undefined,
        detailHref: `/portal/public/announcements/${v.id}`,
        publishKey: `ssr-${v.id}-${principal.userId}-publish-v${v.version}`,
        archiveKey: `ssr-${v.id}-${principal.userId}-archive-v${v.version}`,
        publishAction: `/portal/announcements/${v.id}/publish`,
        archiveAction: `/portal/announcements/${v.id}/archive`,
      });
    });
    const pinnedOptions = [
      { value: '', label: '全部', selected: q.pinned === undefined || q.pinned === '' },
      { value: 'true', label: '仅置顶', selected: q.pinned === 'true' },
    ];
    return {
      rows: cards,
      total,
      filters: { q: q.q ?? '', category: q.category ?? '', pinned: q.pinned ?? '' },
      selects: { categoryOptions: announcementCategoryOptions(q.category, true), pinnedOptions },
      pagination: buildPagination('/portal/announcements', { q: q.q, category: q.category, pinned: q.pinned }, q.page, q.pageSize, total),
      canWrite,
      principalName: principal.displayName,
      adminNav: adminNav('announcements'),
    };
  }

  async announcementNewPage(): Promise<Record<string, unknown>> {
    return { form: buildAnnouncementForm('create', null, newSsrKey()) };
  }

  async announcementEditPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const row = await repo.findAnnouncementById(this.db(), id);
    if (!row || (row.status === 'draft' && !this.canWrite(principal))) throw portalNotFound('门户公告不存在');
    if (row.status === 'archived') throw stateInvalid('已归档公告为只读，不可编辑');
    const view = toAnnouncementView(row);
    return {
      form: buildAnnouncementForm('edit', view, newSsrKey()),
      canWrite: this.canWrite(principal),
      principalName: principal.displayName,
    };
  }

  // ---------- 院内：联系渠道与资质到期提醒 ----------

  async contactsPage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    const db = this.db();
    const today = shanghaiToday();
    const [contacts, expiring] = await Promise.all([
      repo.listContactsAdmin(db),
      supplierRepo.listExpiringQualifications(db, today, QUALIFICATION_REMIND_DAYS),
    ]);
    const reminders = expiring.map((r) => toReminderVm(toQualificationView(r, today)));
    return {
      contacts: contacts.map((r) => toContactVm(toContactView(r))),
      reminders,
      hasReminders: reminders.length > 0,
      contactForm: buildContactForm(newSsrKey()),
      canWrite: this.canWrite(principal),
      principalName: principal.displayName,
      adminNav: adminNav('contacts'),
    };
  }
}
