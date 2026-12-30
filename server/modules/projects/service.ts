/**
 * projects 服务（S5-b）：项目台账 / 重点项目监控（里程碑、周报、进度与预警）/ 招标项目与投标人登记。
 * 写操作全部走 runCommand（事务 + 行锁 + version 乐观锁 + 幂等键 + 审计/outbox 同事务）。
 * 构造时不访问 DB（单测 buildApp 不传 pool 也能装配）。
 */
import type pg from 'pg';
import { randomUUID } from 'node:crypto';
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { hasPermission, PERMISSIONS } from '../../shared/rbac.js';
import * as repo from './repository.js';
import * as tRepo from './repository-tender.js';
import { ProjectCommands } from './commands-project.js';
import { MilestoneCommands } from './commands-milestone.js';
import { TenderCommands } from './commands-tender.js';
import { BidderCommands } from './commands-bidder.js';
import { toBidderView, toMilestoneView, toProjectView, toTenderView, toWeeklyReportView } from './view-model.js';
import type { BroadcastFn, CommandDeps, RequestCtx } from './types.js';
import type {
  CreateMilestoneBody,
  CreateProjectBody,
  CreateWeeklyReportBody,
  ListKeyProjectsQuery,
  ListProjectsQuery,
  MilestoneView,
  ProjectStatusBody,
  ProjectView,
  UpdateMilestoneBody,
  UpdateProjectBody,
  WeeklyReportView,
} from './schema.js';
import type {
  BidderView,
  CreateBidderBody,
  CreateTenderBody,
  ListTendersQuery,
  TenderActionBody,
  TenderView,
  UpdateBidderBody,
  UpdateTenderBody,
} from './schema-tender.js';

export interface ProjectsServiceOptions {
  readonly pool: pg.Pool;
  readonly broadcast?: BroadcastFn;
}

export interface ProjectListResult {
  readonly items: ProjectView[];
  readonly total: number;
}

export interface ProjectDetailResult {
  readonly item: ProjectView;
  readonly milestones: MilestoneView[];
  readonly reports: WeeklyReportView[];
}

export interface TenderListResult {
  readonly items: TenderView[];
  readonly total: number;
}

export interface TenderDetailResult {
  readonly item: TenderView;
  readonly bidders: BidderView[];
}

export interface ProjectWriteOutcome {
  readonly item: ProjectView;
  readonly replayed: boolean;
}

export interface MilestoneWriteOutcome {
  readonly item: MilestoneView;
  readonly replayed: boolean;
}

export interface WeeklyWriteOutcome {
  readonly item: WeeklyReportView;
  readonly replayed: boolean;
}

export interface TenderWriteOutcome {
  readonly item: TenderView;
  readonly replayed: boolean;
}

export interface BidderWriteOutcome {
  readonly item: BidderView;
  readonly replayed: boolean;
}

export type { CommandDeps, RequestCtx };

export function newSsrKey(): string {
  return `ssr-${randomUUID()}`;
}

function projectNotFound(): AppError {
  return new AppError(ERROR_CODES.PROJECT_NOT_FOUND, HTTP_STATUS.notFound, '项目不存在');
}

function milestoneNotFound(): AppError {
  return new AppError(ERROR_CODES.PROJECT_MILESTONE_NOT_FOUND, HTTP_STATUS.notFound, '里程碑不存在');
}

function tenderNotFound(): AppError {
  return new AppError(ERROR_CODES.TENDER_NOT_FOUND, HTTP_STATUS.notFound, '招标项目不存在');
}

function bidderNotFound(): AppError {
  return new AppError(ERROR_CODES.TENDER_BIDDER_NOT_FOUND, HTTP_STATUS.notFound, '投标人不存在');
}

export class ProjectsService {
  private readonly pool: pg.Pool;
  private readonly broadcast?: BroadcastFn;
  private readonly projectCommands: ProjectCommands;
  private readonly milestoneCommands: MilestoneCommands;
  private readonly tenderCommands: TenderCommands;
  private readonly bidderCommands: BidderCommands;

  constructor(opts: ProjectsServiceOptions) {
    this.pool = opts.pool;
    this.broadcast = opts.broadcast;
    const deps = (): CommandDeps => this.cmdDeps();
    this.projectCommands = new ProjectCommands(deps);
    this.milestoneCommands = new MilestoneCommands(deps);
    this.tenderCommands = new TenderCommands(deps);
    this.bidderCommands = new BidderCommands(deps);
  }

  private db(): pg.Pool {
    if (!this.pool) throw new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, HTTP_STATUS.serviceUnavailable, '数据库未就绪');
    return this.pool;
  }

  private cmdDeps(): CommandDeps {
    return this.broadcast ? { pool: this.db(), broadcast: this.broadcast } : { pool: this.db() };
  }

  // ---------- 项目读 ----------

  private async listProjectsInternal(query: {
    q?: string;
    projectType?: string;
    status?: string;
    isKeyProject?: boolean;
    page: number;
    pageSize: number;
  }): Promise<ProjectListResult> {
    const { rows, total } = await repo.listProjects(this.db(), {
      q: query.q,
      projectType: query.projectType,
      status: query.status,
      isKeyProject: query.isKeyProject,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map((r) => toProjectView(r)), total };
  }

  async list(_principal: RequestPrincipal, query: ListProjectsQuery): Promise<ProjectListResult> {
    return this.listProjectsInternal({
      q: query.q,
      projectType: query.projectType,
      status: query.status,
      isKeyProject: query.isKeyProject === undefined ? undefined : query.isKeyProject === 'true',
      page: query.page,
      pageSize: query.pageSize,
    });
  }

  async listKeyProjects(_principal: RequestPrincipal, query: ListKeyProjectsQuery): Promise<ProjectListResult> {
    return this.listProjectsInternal({
      q: query.q,
      projectType: query.projectType,
      status: query.status,
      isKeyProject: true,
      page: query.page,
      pageSize: query.pageSize,
    });
  }

  async get(principal: RequestPrincipal, id: string): Promise<ProjectView> {
    void principal;
    const row = await repo.findProjectById(this.db(), id);
    if (!row) throw projectNotFound();
    return toProjectView(row);
  }

  async getDetail(principal: RequestPrincipal, id: string): Promise<ProjectDetailResult> {
    const item = await this.get(principal, id);
    const [milestones, reports] = await Promise.all([
      repo.listMilestones(this.db(), id),
      repo.listWeeklyReports(this.db(), id),
    ]);
    return { item, milestones: milestones.map((m) => toMilestoneView(m)), reports: reports.map(toWeeklyReportView) };
  }

  // ---------- 项目写 ----------

  async create(principal: RequestPrincipal, body: CreateProjectBody, ctx: RequestCtx = {}): Promise<ProjectWriteOutcome> {
    const res = await this.projectCommands.create(principal, body, ctx);
    return { item: await this.get(principal, res.id), replayed: res.replayed };
  }

  async update(principal: RequestPrincipal, id: string, body: UpdateProjectBody, ctx: RequestCtx = {}): Promise<ProjectWriteOutcome> {
    const res = await this.projectCommands.update(principal, id, body, ctx);
    return { item: await this.get(principal, res.id), replayed: res.replayed };
  }

  async changeStatus(principal: RequestPrincipal, id: string, body: ProjectStatusBody, ctx: RequestCtx = {}): Promise<ProjectWriteOutcome> {
    const res = await this.projectCommands.changeStatus(principal, id, body, ctx);
    return { item: await this.get(principal, res.id), replayed: res.replayed };
  }

  async createMilestone(principal: RequestPrincipal, projectId: string, body: CreateMilestoneBody, ctx: RequestCtx = {}): Promise<MilestoneWriteOutcome> {
    const res = await this.milestoneCommands.createMilestone(principal, projectId, body, ctx);
    const row = await repo.findMilestoneById(this.db(), projectId, res.id);
    if (!row) throw milestoneNotFound();
    return { item: toMilestoneView(row), replayed: res.replayed };
  }

  async updateMilestone(
    principal: RequestPrincipal,
    projectId: string,
    milestoneId: string,
    body: UpdateMilestoneBody,
    ctx: RequestCtx = {},
  ): Promise<MilestoneWriteOutcome> {
    const res = await this.milestoneCommands.updateMilestone(principal, projectId, milestoneId, body, ctx);
    const row = await repo.findMilestoneById(this.db(), projectId, res.id);
    if (!row) throw milestoneNotFound();
    return { item: toMilestoneView(row), replayed: res.replayed };
  }

  async createWeeklyReport(principal: RequestPrincipal, projectId: string, body: CreateWeeklyReportBody, ctx: RequestCtx = {}): Promise<WeeklyWriteOutcome> {
    const res = await this.milestoneCommands.createWeeklyReport(principal, projectId, body, ctx);
    const row = await repo.findWeeklyReportById(this.db(), projectId, res.id);
    if (!row) throw new AppError(ERROR_CODES.NOT_FOUND, HTTP_STATUS.notFound, '周报不存在');
    return { item: toWeeklyReportView(row), replayed: res.replayed };
  }

  // ---------- 招标读 ----------

  async listTenders(_principal: RequestPrincipal, query: ListTendersQuery): Promise<TenderListResult> {
    const { rows, total } = await tRepo.listTenders(this.db(), {
      q: query.q,
      method: query.method,
      status: query.status,
      projectId: query.projectId,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map(toTenderView), total };
  }

  async getTender(principal: RequestPrincipal, id: string): Promise<TenderView> {
    void principal;
    const row = await tRepo.findTenderById(this.db(), id);
    if (!row) throw tenderNotFound();
    return toTenderView(row);
  }

  async getTenderDetail(principal: RequestPrincipal, id: string): Promise<TenderDetailResult> {
    const item = await this.getTender(principal, id);
    const bidders = await tRepo.listBidders(this.db(), id);
    return { item, bidders: bidders.map(toBidderView) };
  }

  // ---------- 招标写 ----------

  async createTender(principal: RequestPrincipal, body: CreateTenderBody, ctx: RequestCtx = {}): Promise<TenderWriteOutcome> {
    const res = await this.tenderCommands.create(principal, body, ctx);
    return { item: await this.getTender(principal, res.id), replayed: res.replayed };
  }

  async updateTender(principal: RequestPrincipal, id: string, body: UpdateTenderBody, ctx: RequestCtx = {}): Promise<TenderWriteOutcome> {
    const res = await this.tenderCommands.update(principal, id, body, ctx);
    return { item: await this.getTender(principal, res.id), replayed: res.replayed };
  }

  async tenderAction(principal: RequestPrincipal, id: string, body: TenderActionBody, ctx: RequestCtx = {}): Promise<TenderWriteOutcome> {
    const res = await this.tenderCommands.action(principal, id, body, ctx);
    return { item: await this.getTender(principal, res.id), replayed: res.replayed };
  }

  async createBidder(principal: RequestPrincipal, tenderId: string, body: CreateBidderBody, ctx: RequestCtx = {}): Promise<BidderWriteOutcome> {
    const res = await this.bidderCommands.createBidder(principal, tenderId, body, ctx);
    const row = await tRepo.findBidderById(this.db(), tenderId, res.id);
    if (!row) throw bidderNotFound();
    return { item: toBidderView(row), replayed: res.replayed };
  }

  async updateBidder(principal: RequestPrincipal, tenderId: string, bidderId: string, body: UpdateBidderBody, ctx: RequestCtx = {}): Promise<BidderWriteOutcome> {
    const res = await this.bidderCommands.updateBidder(principal, tenderId, bidderId, body, ctx);
    const row = await tRepo.findBidderById(this.db(), tenderId, res.id);
    if (!row) throw bidderNotFound();
    return { item: toBidderView(row), replayed: res.replayed };
  }

  // ---------- 权限辅助（页面用） ----------

  canWriteProject(principal: RequestPrincipal): boolean {
    return hasPermission(principal, PERMISSIONS.PROJECT_WRITE);
  }

  canWriteTender(principal: RequestPrincipal): boolean {
    return hasPermission(principal, PERMISSIONS.TENDER_WRITE);
  }
}
