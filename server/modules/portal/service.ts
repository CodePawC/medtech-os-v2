/**
 * portal 服务（公开门户 + 院内公开门户管理 + 供应商身份解析 + 协同只读查询与写命令编排）。
 * 构造时不访问 DB（单测 buildApp 不传 pool 也能装配）；写操作全部走 commands（runCommand）。
 * 供应商身份隔离：portal:supplier 路由一律先按登录 userId 解析 portal_supplier_accounts（不信任客户端 supplierId）；
 * 未绑定/账号停用 → 409 PORTAL_SUPPLIER_UNBOUND；档案暂停 → 403 PORTAL_SUPPLIER_SUSPENDED；跨供应商访问 → 404。
 */
import type pg from 'pg';
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import * as repo from './repository.js';
import * as supplierRepo from './repository-supplier.js';
import { PortalPublicCommands } from './commands-public.js';
import type { PortalSupplierCommands } from './commands-supplier-part2.js';
import { PortalSupplierCommands as PortalSupplierCommandsImpl } from './commands-supplier-part2.js';
import { toAnnouncementView, toContactView, toPublicContentView, toQualificationView, toSupplierAccountView, toSupplierProfileView, shanghaiToday } from './view-model.js';
import { QUALIFICATION_REMIND_DAYS } from './constants.js';
import type { BroadcastFn, CommandDeps, CommandResultRef, RequestCtx, SupplierBinding } from './types.js';
import type {
  AnnouncementView,
  ContactView,
  PublicContentView,
  QualificationView,
  SupplierAccountView,
  SupplierProfileView,
  SupplierBindingView,
} from './schema.js';
import type { BindAccountBody, CreateSupplierBody } from './schema-supplier.js';
import type { CreateAnnouncementBody, CreateContactBody, CreateContentBody, UpdateAnnouncementBody, UpdateContentBody } from './schema-admin.js';
import { PortalPageService } from './page-service.js';

export interface PortalServiceOptions {
  readonly pool: pg.Pool;
  readonly broadcast?: BroadcastFn;
}

export interface PortalListResult<T> {
  readonly items: T[];
  readonly total: number;
}

export interface SupplierDetailResult {
  readonly profile: SupplierProfileView;
  readonly accounts: SupplierAccountView[];
  readonly qualifications: QualificationView[];
}

export interface WriteOutcome<T> {
  readonly item: T;
  readonly replayed: boolean;
}

function portalNotFound(message: string): AppError {
  return new AppError(ERROR_CODES.PORTAL_NOT_FOUND, HTTP_STATUS.notFound, message);
}

export class PortalService extends PortalPageService {
  private readonly broadcast?: BroadcastFn;
  readonly publicCommands: PortalPublicCommands;
  readonly supplierCommands: PortalSupplierCommands;

  constructor(opts: PortalServiceOptions) {
    super({ pool: opts.pool });
    this.broadcast = opts.broadcast;
    this.publicCommands = new PortalPublicCommands(() => this.cmdDeps());
    this.supplierCommands = new PortalSupplierCommandsImpl(() => this.cmdDeps());
  }

  private cmdDeps(): CommandDeps {
    return this.broadcast ? { pool: this.db(), broadcast: this.broadcast } : { pool: this.db() };
  }

  // ---------- 公开门户（只读；无个人隐私字段） ----------

  async publicContents(section?: string): Promise<PublicContentView[]> {
    const rows = await repo.listPublishedContents(this.db(), section);
    return rows.map(toPublicContentView);
  }

  async publicContentBySlug(slug: string): Promise<PublicContentView> {
    const row = await repo.findPublishedContentBySlug(this.db(), slug);
    if (!row) throw portalNotFound('内容不存在');
    return toPublicContentView(row);
  }

  async publicAnnouncements(f: { category?: string; pinnedOnly?: boolean; q?: string; limit: number; offset: number }): Promise<PortalListResult<AnnouncementView>> {
    const { rows, total } = await repo.listPublicAnnouncements(this.db(), f);
    return { items: rows.map(toAnnouncementView), total };
  }

  async publicAnnouncement(id: string): Promise<AnnouncementView> {
    const row = await repo.findPublicAnnouncementById(this.db(), id);
    if (!row) throw portalNotFound('公告不存在');
    return toAnnouncementView(row);
  }

  async publicContacts(): Promise<ContactView[]> {
    const rows = await repo.listActiveContacts(this.db());
    return rows.map(toContactView);
  }

  async supplierAnnouncements(f: { limit: number; offset: number }): Promise<PortalListResult<AnnouncementView>> {
    const { rows, total } = await repo.listSupplierAnnouncements(this.db(), f);
    return { items: rows.map(toAnnouncementView), total };
  }

  // ---------- 院内：公开门户内容管理（portal:read 读，portal:write 写） ----------

  async listContents(principal: RequestPrincipal, f: { section?: string; limit: number; offset: number }): Promise<PortalListResult<PublicContentView>> {
    const { rows, total } = await repo.listContentsAdmin(this.db(), { ...f, includeUnpublished: this.canWrite(principal) });
    return { items: rows.map(toPublicContentView), total };
  }

  async getContent(principal: RequestPrincipal, id: string): Promise<PublicContentView> {
    const row = await repo.findContentById(this.db(), id);
    if (!row || (!row.is_published && !this.canWrite(principal))) throw portalNotFound('门户内容不存在');
    return toPublicContentView(row);
  }

  async createContent(principal: RequestPrincipal, body: CreateContentBody, ctx: RequestCtx = {}): Promise<WriteOutcome<PublicContentView>> {
    const res = await this.publicCommands.createContent(principal, body, ctx);
    return { item: await this.getContent(principal, res.id), replayed: res.replayed };
  }

  async updateContent(principal: RequestPrincipal, id: string, body: UpdateContentBody, ctx: RequestCtx = {}): Promise<WriteOutcome<PublicContentView>> {
    const res = await this.publicCommands.updateContent(principal, id, body, ctx);
    return { item: await this.getContent(principal, res.id), replayed: res.replayed };
  }

  async publishContent(principal: RequestPrincipal, id: string, expectedVersion: number, ctx: RequestCtx = {}): Promise<WriteOutcome<PublicContentView>> {
    const res = await this.publicCommands.publishContent(principal, id, expectedVersion, ctx);
    return { item: await this.getContent(principal, res.id), replayed: res.replayed };
  }

  // ---------- 院内：门户公告管理 ----------

  async listAnnouncements(
    principal: RequestPrincipal,
    f: { q?: string; audience?: string; category?: string; status?: string; limit: number; offset: number },
  ): Promise<PortalListResult<AnnouncementView>> {
    const { rows, total } = await repo.listAnnouncementsAdmin(this.db(), { ...f, includeUnpublished: this.canWrite(principal) });
    return { items: rows.map(toAnnouncementView), total };
  }

  async getAnnouncement(principal: RequestPrincipal, id: string): Promise<AnnouncementView> {
    const row = await repo.findAnnouncementById(this.db(), id);
    if (!row || (row.status === 'draft' && !this.canWrite(principal))) throw portalNotFound('公告不存在');
    return toAnnouncementView(row);
  }

  async createAnnouncement(principal: RequestPrincipal, body: CreateAnnouncementBody, ctx: RequestCtx = {}): Promise<WriteOutcome<AnnouncementView>> {
    const res = await this.publicCommands.createAnnouncement(principal, body, ctx);
    return { item: await this.getAnnouncement(principal, res.id), replayed: res.replayed };
  }

  async updateAnnouncement(principal: RequestPrincipal, id: string, body: UpdateAnnouncementBody, ctx: RequestCtx = {}): Promise<WriteOutcome<AnnouncementView>> {
    const res = await this.publicCommands.updateAnnouncement(principal, id, body, ctx);
    return { item: await this.getAnnouncement(principal, res.id), replayed: res.replayed };
  }

  async publishAnnouncement(principal: RequestPrincipal, id: string, expectedVersion: number, ctx: RequestCtx = {}): Promise<WriteOutcome<AnnouncementView>> {
    const res = await this.publicCommands.publishAnnouncement(principal, id, expectedVersion, ctx);
    return { item: await this.getAnnouncement(principal, res.id), replayed: res.replayed };
  }

  async archiveAnnouncement(principal: RequestPrincipal, id: string, expectedVersion: number, ctx: RequestCtx = {}): Promise<WriteOutcome<AnnouncementView>> {
    const res = await this.publicCommands.archiveAnnouncement(principal, id, expectedVersion, ctx);
    return { item: await this.getAnnouncement(principal, res.id), replayed: res.replayed };
  }

  // ---------- 院内：联系渠道 ----------

  async listContactsAdmin(): Promise<ContactView[]> {
    const rows = await repo.listContactsAdmin(this.db());
    return rows.map(toContactView);
  }

  async createContact(principal: RequestPrincipal, body: CreateContactBody, ctx: RequestCtx = {}): Promise<WriteOutcome<ContactView>> {
    const res = await this.publicCommands.createContact(principal, body, ctx);
    const row = await repo.findContactById(this.db(), res.id);
    if (!row) throw portalNotFound('联系渠道不存在');
    return { item: toContactView(row), replayed: res.replayed };
  }

  // ---------- 院内：供应商协同档案 ----------

  async listSuppliers(f: { status?: string; q?: string; limit: number; offset: number }): Promise<PortalListResult<SupplierProfileView>> {
    const { rows, total } = await supplierRepo.listSupplierProfiles(this.db(), f);
    return { items: rows.map(toSupplierProfileView), total };
  }

  async getSupplierDetail(profileId: string): Promise<SupplierDetailResult> {
    const profile = await supplierRepo.findSupplierProfileById(this.db(), profileId);
    if (!profile) throw portalNotFound('供应商协同档案不存在');
    const [accounts, quals] = await Promise.all([
      supplierRepo.listAllSupplierAccounts(this.db(), profile.supplier_id),
      supplierRepo.listQualifications(this.db(), profile.supplier_id),
    ]);
    const today = shanghaiToday();
    return {
      profile: toSupplierProfileView(profile),
      accounts: accounts.map(toSupplierAccountView),
      qualifications: quals.map((q) => toQualificationView(q, today)),
    };
  }

  async createSupplier(principal: RequestPrincipal, body: CreateSupplierBody, ctx: RequestCtx = {}): Promise<WriteOutcome<SupplierDetailResult>> {
    const res = await this.supplierCommands.createSupplier(principal, body, ctx);
    return { item: await this.getSupplierDetail(res.id), replayed: res.replayed };
  }

  async bindAccount(principal: RequestPrincipal, profileId: string, body: BindAccountBody, ctx: RequestCtx = {}): Promise<WriteOutcome<SupplierAccountView>> {
    const res = await this.supplierCommands.bindAccount(principal, profileId, body, ctx);
    const row = await supplierRepo.findSupplierAccountById(this.db(), res.id);
    if (!row) throw portalNotFound('供应商账号不存在');
    return { item: toSupplierAccountView(row), replayed: res.replayed };
  }

  // ---------- 院内：资质到期提醒（服务端统一计算） ----------

  async listAllQualifications(f: { status?: string; limit: number; offset: number }): Promise<PortalListResult<QualificationView>> {
    const { rows, total } = await supplierRepo.listAllQualifications(this.db(), f);
    const today = shanghaiToday();
    return { items: rows.map((r) => toQualificationView(r, today)), total };
  }

  async listExpiringQualifications(withinDays: number = QUALIFICATION_REMIND_DAYS): Promise<QualificationView[]> {
    const today = shanghaiToday();
    const rows = await supplierRepo.listExpiringQualifications(this.db(), today, withinDays);
    return rows.map((r) => toQualificationView(r, today));
  }

  // ---------- 供应商身份解析（服务端唯一入口） ----------

  async getBindingOrNull(principal: RequestPrincipal): Promise<SupplierBinding | undefined> {
    const row = await supplierRepo.findSupplierAccountByUserId(this.db(), principal.userId);
    if (!row || !row.is_active || !row.profile_id || row.profile_status !== 'active') return undefined;
    return {
      accountId: row.id,
      userId: row.user_id,
      supplierId: row.supplier_id,
      profileId: row.profile_id,
      displayName: row.profile_display_name ?? row.supplier_name ?? '',
      supplierCode: row.supplier_code ?? '',
      supplierName: row.supplier_name ?? '',
      status: row.profile_status,
    };
  }

  /** 解析当前登录用户的供应商绑定；未绑定/账号停用 → 409 PORTAL_SUPPLIER_UNBOUND；档案暂停 → 403 PORTAL_SUPPLIER_SUSPENDED。 */
  async requireBinding(principal: RequestPrincipal): Promise<SupplierBinding> {
    const row = await supplierRepo.findSupplierAccountByUserId(this.db(), principal.userId);
    if (!row || !row.is_active || !row.profile_id) {
      throw new AppError(ERROR_CODES.PORTAL_SUPPLIER_UNBOUND, HTTP_STATUS.conflict, '当前账号未绑定供应商协同身份');
    }
    if (row.profile_status === 'suspended') {
      throw new AppError(ERROR_CODES.PORTAL_SUPPLIER_SUSPENDED, HTTP_STATUS.forbidden, '供应商协同档案已暂停');
    }
    if (row.profile_status !== 'active') {
      throw new AppError(ERROR_CODES.PORTAL_SUPPLIER_UNBOUND, HTTP_STATUS.conflict, '当前账号未绑定供应商协同身份');
    }
    return {
      accountId: row.id,
      userId: row.user_id,
      supplierId: row.supplier_id,
      profileId: row.profile_id,
      displayName: row.profile_display_name ?? row.supplier_name ?? '',
      supplierCode: row.supplier_code ?? '',
      supplierName: row.supplier_name ?? '',
      status: row.profile_status,
    };
  }

  async getBindingView(principal: RequestPrincipal): Promise<SupplierBindingView> {
    const row = await supplierRepo.findSupplierAccountByUserId(this.db(), principal.userId);
    if (!row || !row.is_active || !row.profile_id || row.profile_status !== 'active') {
      return { bound: false, accountId: null, supplierId: null, profileId: null, displayName: null, supplierCode: null, supplierName: null, status: null, title: null };
    }
    return {
      bound: true,
      accountId: row.id,
      supplierId: row.supplier_id,
      profileId: row.profile_id,
      displayName: row.profile_display_name ?? row.supplier_name ?? null,
      supplierCode: row.supplier_code ?? null,
      supplierName: row.supplier_name ?? null,
      status: row.profile_status ?? null,
      title: row.title,
    };
  }

  /** 供应商自助：企业档案 + 资质 + 到期提醒 + 各协作计数。 */
  async supplierMe(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    const binding = await this.requireBinding(principal);
    const db = this.db();
    const today = shanghaiToday();
    const [profileRow, qualRows, orders, contracts, invoices, messages, feedback] = await Promise.all([
      supplierRepo.findSupplierProfileBySupplierId(db, binding.supplierId),
      supplierRepo.listQualifications(db, binding.supplierId),
      supplierRepo.countSupplierOrders(db, binding.supplierId),
      supplierRepo.countSupplierContracts(db, binding.supplierId),
      supplierRepo.countSupplierInvoices(db, binding.supplierId),
      supplierRepo.countSupplierMessages(db, binding.supplierId),
      supplierRepo.countSupplierFeedback(db, binding.supplierId),
    ]);
    if (!profileRow) throw portalNotFound('供应商协同档案不存在');
    const quals = qualRows.map((q) => toQualificationView(q, today));
    const reminders = quals.filter((q) => q.expiryState === 'expired' || q.expiryState === 'expiring');
    return {
      bound: true as const,
      accountId: binding.accountId,
      userId: binding.userId,
      supplierId: binding.supplierId,
      profileId: binding.profileId,
      supplierCode: binding.supplierCode,
      supplierName: binding.supplierName,
      displayName: binding.displayName,
      status: binding.status,
      title: (await supplierRepo.findSupplierAccountById(db, binding.accountId))?.title ?? '',
      profile: toSupplierProfileView(profileRow),
      qualifications: quals,
      reminders,
      counts: { orders, contracts, invoices, messages, feedback },
    };
  }

  async supplierQualifications(principal: RequestPrincipal): Promise<QualificationView[]> {
    const binding = await this.requireBinding(principal);
    const today = shanghaiToday();
    const rows = await supplierRepo.listQualifications(this.db(), binding.supplierId);
    return rows.map((r) => toQualificationView(r, today));
  }

  async supplierReminders(principal: RequestPrincipal): Promise<QualificationView[]> {
    const binding = await this.requireBinding(principal);
    const today = shanghaiToday();
    const rows = await supplierRepo.listExpiringQualifications(this.db(), today, QUALIFICATION_REMIND_DAYS);
    return rows.filter((r) => r.supplier_id === binding.supplierId).map((r) => toQualificationView(r, today));
  }

  /** 供应商自助登记本企业资质（supplierId 由服务端身份解析）。 */
  async createOwnQualification(principal: RequestPrincipal, body: Parameters<PortalSupplierCommands['createQualification']>[2], ctx: RequestCtx = {}): Promise<WriteOutcome<QualificationView>> {
    const binding = await this.requireBinding(principal);
    const res = await this.supplierCommands.createQualification(principal, binding.supplierId, body, ctx);
    const row = await supplierRepo.findQualificationById(this.db(), res.id);
    if (!row) throw portalNotFound('资质不存在');
    return { item: toQualificationView(row, shanghaiToday()), replayed: res.replayed };
  }

  /** 院内管理登记供应商资质（supplierId 为内部 SUP-… 主键）。 */
  async createQualificationForSupplier(principal: RequestPrincipal, supplierId: string, body: Parameters<PortalSupplierCommands['createQualification']>[2], ctx: RequestCtx = {}): Promise<WriteOutcome<QualificationView>> {
    const res = await this.supplierCommands.createQualification(principal, supplierId, body, ctx);
    const row = await supplierRepo.findQualificationById(this.db(), res.id);
    if (!row) throw portalNotFound('资质不存在');
    return { item: toQualificationView(row, shanghaiToday()), replayed: res.replayed };
  }

  async writeResult<T>(ref: CommandResultRef, load: () => Promise<T>): Promise<WriteOutcome<T>> {
    return { item: await load(), replayed: ref.replayed };
  }
}

export type { RequestCtx };
