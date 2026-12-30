/**
 * projects SSR 页面服务：预计算页面视图模型（列表/详情/表单/重点项目监控/招标），并代理写操作到 ProjectsService。
 * 模板只做展示循环；所有状态/权限/格式判断在此完成。
 */
import type pg from 'pg';
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { hasPermission, PERMISSIONS } from '../../shared/rbac.js';
import * as repo from './repository.js';
import { newSsrKey, type ProjectsService, type RequestCtx } from './service.js';
import {
  buildProjectFilterSelects,
  buildProjectForm,
  buildProjectPagination,
  buildProjectTabs,
  toKeyProjectCardVm,
  toProjectRowVm,
} from './page-model.js';
import { buildProjectDetailVm } from './page-model-detail.js';
import {
  buildTenderDetailVm,
  buildTenderFilterSelects,
  buildTenderForm,
  buildTenderPagination,
  toTenderRowVm,
} from './page-model-tender.js';
import { shanghaiToday } from './view-model.js';
import type {
  CreateMilestoneBody,
  CreateProjectBody,
  CreateWeeklyReportBody,
  ListKeyProjectsQuery,
  ListProjectsQuery,
  MilestoneView,
  ProjectForm,
  ProjectListPageQuery,
  ProjectStatusBody,
  UpdateMilestoneBody,
  UpdateProjectBody,
} from './schema.js';
import type {
  BidderForm,
  BidderView,
  CreateBidderBody,
  CreateTenderBody,
  TenderActionBody,
  TenderActionForm,
  TenderForm,
  TenderListPageQuery,
  UpdateBidderBody,
  UpdateTenderBody,
} from './schema-tender.js';
import { BID_STATUSES, BID_STATUS_LABELS } from './constants.js';
import type { BidderFormVm } from './page-model-tender.js';
import type { FormFieldVm } from './page-model.js';
import type {
  BidderWriteOutcome,
  MilestoneWriteOutcome,
  ProjectWriteOutcome,
  TenderWriteOutcome,
  WeeklyWriteOutcome,
} from './service.js';

function badRequest(message: string): AppError {
  return new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, message);
}

function readonlyError(message: string): AppError {
  return new AppError(ERROR_CODES.STATE_INVALID_TRANSITION, HTTP_STATUS.unprocessable, message);
}

export class ProjectsPageService {
  constructor(
    private readonly svc: ProjectsService,
    private readonly pool: pg.Pool,
  ) {}

  private canWriteProject(principal: RequestPrincipal): boolean {
    return hasPermission(principal, PERMISSIONS.PROJECT_WRITE);
  }

  private canWriteTender(principal: RequestPrincipal): boolean {
    return hasPermission(principal, PERMISSIONS.TENDER_WRITE);
  }

  // ---------- 项目台账 ----------

  async listPage(principal: RequestPrincipal, query: ProjectListPageQuery): Promise<Record<string, unknown>> {
    const isKeyProject = query.isKeyProject === undefined ? undefined : query.isKeyProject === 'true';
    const list = await this.svc.list(principal, {
      q: query.q,
      projectType: query.projectType,
      status: query.status,
      isKeyProject: query.isKeyProject,
      page: query.page,
      pageSize: query.pageSize,
    } satisfies ListProjectsQuery);
    const canWrite = this.canWriteProject(principal);
    const filter = { q: query.q, projectType: query.projectType, status: query.status, isKeyProject };
    return {
      tabs: buildProjectTabs('projects'),
      rows: list.items.map((v) => toProjectRowVm(v, canWrite)),
      total: list.total,
      filters: { q: query.q ?? '', projectType: query.projectType ?? '', status: query.status ?? '', isKeyProject: query.isKeyProject ?? '' },
      selects: buildProjectFilterSelects(filter),
      pagination: buildProjectPagination({ ...filter, basePath: '/projects', page: query.page, pageSize: query.pageSize, total: list.total }),
      canWrite,
      principalName: principal.displayName,
    };
  }

  async keyProjectsPage(principal: RequestPrincipal, query: ProjectListPageQuery): Promise<Record<string, unknown>> {
    const list = await this.svc.listKeyProjects(principal, {
      q: query.q,
      projectType: query.projectType,
      status: query.status,
      page: query.page,
      pageSize: query.pageSize,
    } satisfies ListKeyProjectsQuery);
    const canWrite = this.canWriteProject(principal);
    const cards = list.items.map((v) => toKeyProjectCardVm(v, canWrite));
    const warningCount = cards.filter((c) => c.hasWarning).length;
    const filter = { q: query.q, projectType: query.projectType, status: query.status };
    return {
      tabs: buildProjectTabs('key-projects'),
      cards,
      warningCount,
      total: list.total,
      filters: { q: query.q ?? '', projectType: query.projectType ?? '', status: query.status ?? '' },
      selects: buildProjectFilterSelects(filter),
      pagination: buildProjectPagination({ ...filter, basePath: '/key-projects', page: query.page, pageSize: query.pageSize, total: list.total }),
      canWrite,
      principalName: principal.displayName,
    };
  }

  private async equipmentOptions(): Promise<{ value: string; label: string }[]> {
    const rows = await repo.listEquipmentOptions(this.pool);
    return rows.map((r) => ({ value: r.id, label: `${r.code} · ${r.name}` }));
  }

  async newProjectPage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    return {
      form: buildProjectForm('create', null, newSsrKey(), await this.equipmentOptions()),
      canWrite: this.canWriteProject(principal),
      principalName: principal.displayName,
    };
  }

  async editProjectPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const project = await this.svc.get(principal, id);
    if (project.status === 'cancelled') throw readonlyError('已取消项目为只读，不可编辑');
    return {
      form: buildProjectForm('edit', project, newSsrKey(), await this.equipmentOptions()),
      canWrite: this.canWriteProject(principal),
      principalName: principal.displayName,
    };
  }

  async projectDetailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const detail = await this.svc.getDetail(principal, id);
    const canWrite = this.canWriteProject(principal);
    const statusKeys: Record<string, string> = {};
    for (const action of ['start', 'pause', 'resume', 'complete', 'cancel']) {
      statusKeys[action] = `ssr-${id}-${principal.userId}-status-${action}-v${detail.item.version}`;
    }
    const milestoneEditKeys: Record<string, string> = {};
    for (const m of detail.milestones) milestoneEditKeys[m.id] = `ssr-${id}-${m.id}-${principal.userId}-msedit-v${m.version}`;
    const vm = buildProjectDetailVm(detail.item, detail.milestones, detail.reports, canWrite, {
      statusKeys,
      milestoneEditKeys,
      milestoneCreateKey: newSsrKey(),
      weeklyCreateKey: newSsrKey(),
      today: shanghaiToday(),
    });
    return { ...vm, principalName: principal.displayName };
  }

  /** SSR 表单保存：创建（无 id）或更新（带 id + expectedVersion）。 */
  async saveProjectForm(principal: RequestPrincipal, form: ProjectForm, opts: { id?: string; expectedVersion?: number }, ctx: RequestCtx = {}): Promise<ProjectWriteOutcome> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    const common = {
      code: form.code,
      name: form.name,
      projectType: form.projectType,
      budget: form.budget,
      managerName: form.managerName,
      department: form.department,
      isKeyProject: form.isKeyProject,
      equipmentId: form.equipmentId,
      approvalId: form.approvalId,
      startDate: form.startDate,
      endDate: form.endDate,
      description: form.description,
    };
    if (opts.id !== undefined) {
      if (opts.expectedVersion === undefined) throw badRequest('缺少 expectedVersion');
      const body: UpdateProjectBody = { expectedVersion: opts.expectedVersion, ...common };
      return this.svc.update(principal, opts.id, body, c);
    }
    const body: CreateProjectBody = { ...common, status: form.status };
    return this.svc.create(principal, body, c);
  }

  // ---------- 招标 ----------

  async tenderListPage(principal: RequestPrincipal, query: TenderListPageQuery): Promise<Record<string, unknown>> {
    const list = await this.svc.listTenders(principal, {
      q: query.q,
      method: query.method,
      status: query.status,
      projectId: query.projectId,
      page: query.page,
      pageSize: query.pageSize,
    });
    const canWrite = this.canWriteTender(principal);
    const filter = { q: query.q, method: query.method, status: query.status, projectId: query.projectId };
    return {
      tabs: buildProjectTabs('tenders'),
      rows: list.items.map((v) => toTenderRowVm(v, canWrite)),
      total: list.total,
      filters: { q: query.q ?? '', method: query.method ?? '', status: query.status ?? '', projectId: query.projectId ?? '' },
      selects: buildTenderFilterSelects(filter),
      pagination: buildTenderPagination({ ...filter, page: query.page, pageSize: query.pageSize, total: list.total }),
      canWrite,
      principalName: principal.displayName,
    };
  }

  private async projectOptions(): Promise<{ value: string; label: string }[]> {
    const { rows } = await repo.listProjects(this.pool, { limit: 200, offset: 0 });
    return rows.map((r) => ({ value: r.id, label: `${r.code} · ${r.name}` }));
  }

  async newTenderPage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    return {
      form: buildTenderForm('create', null, newSsrKey(), await this.projectOptions()),
      canWrite: this.canWriteTender(principal),
      principalName: principal.displayName,
    };
  }

  async editTenderPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const tender = await this.svc.getTender(principal, id);
    if (tender.status === 'awarded' || tender.status === 'failed' || tender.status === 'cancelled') {
      throw readonlyError('招标项目已结束，不可编辑');
    }
    return {
      form: buildTenderForm('edit', tender, newSsrKey(), await this.projectOptions()),
      canWrite: this.canWriteTender(principal),
      principalName: principal.displayName,
    };
  }

  async tenderDetailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const detail = await this.svc.getTenderDetail(principal, id);
    const canWrite = this.canWriteTender(principal);
    const actionKeys: Record<string, string> = {};
    for (const action of ['announce', 'open_bids', 'evaluate', 'award', 'fail', 'cancel']) {
      actionKeys[action] = `ssr-${id}-${principal.userId}-tender-${action}-v${detail.item.version}`;
    }
    const bidderEditKeys: Record<string, string> = {};
    for (const b of detail.bidders) bidderEditKeys[b.id] = `ssr-${id}-${b.id}-${principal.userId}-bidder-v${b.version}`;
    const vm = buildTenderDetailVm(detail.item, detail.bidders, canWrite, {
      actionKeys,
      bidderEditKeys,
      bidderCreateKey: newSsrKey(),
      today: shanghaiToday(),
    });
    return { ...vm, principalName: principal.displayName };
  }

  async saveTenderForm(principal: RequestPrincipal, form: TenderForm, opts: { id?: string; expectedVersion?: number }, ctx: RequestCtx = {}): Promise<TenderWriteOutcome> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    const common = {
      code: form.code,
      title: form.title,
      projectId: form.projectId,
      method: form.method,
      budget: form.budget,
      announcementDate: form.announcementDate,
      bidDeadline: form.bidDeadline,
      bidOpeningDate: form.bidOpeningDate,
      description: form.description,
    };
    if (opts.id !== undefined) {
      if (opts.expectedVersion === undefined) throw badRequest('缺少 expectedVersion');
      const body: UpdateTenderBody = { expectedVersion: opts.expectedVersion, ...common };
      return this.svc.updateTender(principal, opts.id, body, c);
    }
    const body: CreateTenderBody = common;
    return this.svc.createTender(principal, body, c);
  }

  // ---------- 写操作代理 ----------

  changeStatus(principal: RequestPrincipal, id: string, body: ProjectStatusBody, ctx?: RequestCtx): Promise<ProjectWriteOutcome> {
    return this.svc.changeStatus(principal, id, body, ctx);
  }

  createMilestone(principal: RequestPrincipal, projectId: string, body: CreateMilestoneBody, ctx?: RequestCtx): Promise<MilestoneWriteOutcome> {
    return this.svc.createMilestone(principal, projectId, body, ctx);
  }

  updateMilestone(principal: RequestPrincipal, projectId: string, milestoneId: string, body: UpdateMilestoneBody, ctx?: RequestCtx): Promise<MilestoneWriteOutcome> {
    return this.svc.updateMilestone(principal, projectId, milestoneId, body, ctx);
  }

  createWeeklyReport(principal: RequestPrincipal, projectId: string, body: CreateWeeklyReportBody, ctx?: RequestCtx): Promise<WeeklyWriteOutcome> {
    return this.svc.createWeeklyReport(principal, projectId, body, ctx);
  }

  tenderAction(principal: RequestPrincipal, id: string, body: TenderActionBody, ctx?: RequestCtx): Promise<TenderWriteOutcome> {
    return this.svc.tenderAction(principal, id, body, ctx);
  }

  createBidder(principal: RequestPrincipal, tenderId: string, body: CreateBidderBody, ctx?: RequestCtx): Promise<BidderWriteOutcome> {
    return this.svc.createBidder(principal, tenderId, body, ctx);
  }

  updateBidder(principal: RequestPrincipal, tenderId: string, bidderId: string, body: UpdateBidderBody, ctx?: RequestCtx): Promise<BidderWriteOutcome> {
    return this.svc.updateBidder(principal, tenderId, bidderId, body, ctx);
  }

  // ---------- 招标子表单回填（编辑投标人）：按记录预构建表单 VM ----------

  bidderEditForm(bidder: BidderView, tenderId: string, idempotencyKey: string): BidderFormVm {
    const statusOptions = BID_STATUSES.map((s) => ({ value: s, label: BID_STATUS_LABELS[s], selected: s === bidder.bidStatus }));
    const fields: FormFieldVm[] = [
      { name: 'supplierName', label: '投标人名称', type: 'text', value: bidder.supplierName, required: true, maxLength: 200, placeholder: '供应商/投标单位全称', hint: '', options: [] },
      { name: 'quoteAmount', label: '投标报价（元）', type: 'text', value: bidder.quoteAmount, required: true, maxLength: 15, placeholder: '0.00', hint: '', options: [] },
      { name: 'contactName', label: '联系人', type: 'text', value: bidder.contactName, required: false, maxLength: 100, placeholder: '联系人姓名', hint: '', options: [] },
      { name: 'contactPhone', label: '联系电话', type: 'text', value: bidder.contactPhone, required: false, maxLength: 40, placeholder: '电话/手机', hint: '', options: [] },
      { name: 'bidStatus', label: '投标状态', type: 'select', value: bidder.bidStatus, required: true, maxLength: 0, placeholder: '', hint: '', options: statusOptions },
      { name: 'score', label: '综合评分', type: 'text', value: bidder.score ?? '', required: false, maxLength: 6, placeholder: '0–100（可选）', hint: '最多 2 位小数', options: [] },
      { name: 'remark', label: '备注', type: 'textarea', value: bidder.remark, required: false, maxLength: 1000, placeholder: '资格、报价或评审说明', hint: '', options: [] },
    ];
    return {
      mode: 'edit',
      title: `编辑投标人：${bidder.supplierName}`,
      action: `/tenders/${tenderId}/bidders/${bidder.id}`,
      fields,
      expectedVersion: bidder.version,
      idempotencyKey,
      submitLabel: '保存投标人',
      cancelHref: `/tenders/${tenderId}`,
    };
  }

  /** 招标详情页的投标人编辑表单：按当前投标人记录构建（无记录返回 null）。 */
  async bidderEditFormPage(principal: RequestPrincipal, tenderId: string, bidderId: string): Promise<Record<string, unknown> | null> {
    const detail = await this.svc.getTenderDetail(principal, tenderId);
    const bidder = detail.bidders.find((b) => b.id === bidderId);
    if (!bidder) return null;
    return {
      form: this.bidderEditForm(bidder, tenderId, newSsrKey()),
      canWrite: this.canWriteTender(principal),
      principalName: principal.displayName,
    };
  }
}

export type { BidderForm, MilestoneView, TenderActionForm };
