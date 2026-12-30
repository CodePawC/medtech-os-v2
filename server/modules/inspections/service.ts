/**
 * inspections 服务（S5-a）：移动巡检（计划/任务/执行/巡检项结果）+ 风险待办/隐患整改闭环（待处理→处理中→已整改→已验证→关闭，超期预警）。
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
import * as riskRepo from './risk-repository.js';
import { InspectionsCommands } from './commands.js';
import { toPlanView, toRiskLogItem, toRiskView, toTaskView } from './view-model.js';
import * as ssrViews from './ssr-views.js';
import type { BroadcastFn, CommandDeps, RequestCtx } from './types.js';
import type {
  CancelTaskBody,
  CompleteTaskBody,
  CreatePlanBody,
  CreateRiskBody,
  CreateTaskBody,
  ListPlansQuery,
  ListRisksQuery,
  ListTasksQuery,
  PlanForm,
  PlanListPageQuery,
  PlanStatusBody,
  PlanView,
  RectifyRiskBody,
  RiskActionBody,
  RiskForm,
  RiskListPageQuery,
  RiskLogItem,
  RiskView,
  TaskForm,
  TaskListPageQuery,
  TaskView,
  UpdatePlanBody,
} from './schema.js';

export interface InspectionsServiceOptions {
  readonly pool: pg.Pool;
  readonly broadcast?: BroadcastFn;
}

export interface PlanListResult {
  readonly items: PlanView[];
  readonly total: number;
}
export interface TaskListResult {
  readonly items: TaskView[];
  readonly total: number;
}
export interface RiskListResult {
  readonly items: RiskView[];
  readonly total: number;
}
export interface WriteOutcome<T> {
  readonly item: T;
  readonly replayed: boolean;
}
export interface RiskDetailResult {
  readonly item: RiskView;
  readonly logs: RiskLogItem[];
}

export type { CommandDeps, RequestCtx };

export function newSsrKey(): string {
  return `ssr-${randomUUID()}`;
}

function planNotFound(): AppError {
  return new AppError(ERROR_CODES.INSPECTION_PLAN_NOT_FOUND, HTTP_STATUS.notFound, '巡检计划不存在');
}
function taskNotFound(): AppError {
  return new AppError(ERROR_CODES.INSPECTION_TASK_NOT_FOUND, HTTP_STATUS.notFound, '巡检任务不存在');
}
function riskNotFound(): AppError {
  return new AppError(ERROR_CODES.INSPECTION_RISK_NOT_FOUND, HTTP_STATUS.notFound, '风险待办不存在');
}
function badRequest(message: string): AppError {
  return new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, message);
}

/** 把多行文本解析为巡检项（去空行、去首尾空白、限 50 项、每项 ≤200 字）。 */
export function parseItemsText(text: string): Array<{ label: string; requiredItem: boolean }> {
  const lines = text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (lines.length === 0) throw badRequest('请至少填写一个巡检项');
  if (lines.length > 50) throw badRequest('巡检项最多 50 项');
  for (const line of lines) {
    if (line.length > 200) throw badRequest('单个巡检项不超过 200 字');
  }
  return lines.map((label) => ({ label, requiredItem: true }));
}

export class InspectionsService {
  private readonly pool: pg.Pool;
  private readonly broadcast?: BroadcastFn;
  private readonly commands: InspectionsCommands;

  constructor(opts: InspectionsServiceOptions) {
    this.pool = opts.pool;
    this.broadcast = opts.broadcast;
    this.commands = new InspectionsCommands(() => this.cmdDeps());
  }

  private cmdDeps(): CommandDeps {
    return this.broadcast ? { pool: this.db_(), broadcast: this.broadcast } : { pool: this.db_() };
  }

  // ---------- 读：巡检计划 ----------

  async listPlans(query: ListPlansQuery): Promise<PlanListResult> {
    const { rows, total } = await repo.listPlans(this.db_(), {
      q: query.q,
      equipmentId: query.equipmentId,
      status: query.status,
      frequency: query.frequency,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    const items = await repo.listPlanItemsByPlanIds(this.db_(), rows.map((r) => r.id));
    const byPlan = new Map<string, repo.PlanItemRow[]>();
    for (const it of items) {
      const list = byPlan.get(it.plan_id);
      if (list) list.push(it);
      else byPlan.set(it.plan_id, [it]);
    }
    return { items: rows.map((r) => toPlanView(r, byPlan.get(r.id) ?? [])), total };
  }

  async getPlan(id: string): Promise<PlanView> {
    const row = await repo.findPlanById(this.db_(), id);
    if (!row) throw planNotFound();
    const items = await repo.listPlanItems(this.db_(), id);
    return toPlanView(row, items);
  }

  async createPlan(principal: RequestPrincipal, body: CreatePlanBody, ctx: RequestCtx = {}): Promise<WriteOutcome<PlanView>> {
    const res = await this.commands.createPlan(principal, body, ctx);
    return { item: await this.getPlan(res.id), replayed: res.replayed };
  }

  async updatePlan(principal: RequestPrincipal, id: string, body: UpdatePlanBody, ctx: RequestCtx = {}): Promise<WriteOutcome<PlanView>> {
    const res = await this.commands.updatePlan(principal, id, body, ctx);
    return { item: await this.getPlan(res.id), replayed: res.replayed };
  }

  async setPlanStatus(principal: RequestPrincipal, id: string, body: PlanStatusBody, ctx: RequestCtx = {}): Promise<WriteOutcome<PlanView>> {
    const res = await this.commands.setPlanStatus(principal, id, body, ctx);
    return { item: await this.getPlan(res.id), replayed: res.replayed };
  }

  // ---------- 读：巡检任务 ----------


  async listTasks(query: ListTasksQuery): Promise<TaskListResult> {
    const { rows, total } = await repo.listTasks(this.db_(), {
      q: query.q,
      status: query.status,
      equipmentId: query.equipmentId,
      assigneeId: query.assigneeId,
      planId: query.planId,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: await this.tasksWithItems(rows), total };
  }

  async getTask(id: string): Promise<TaskView> {
    const row = await repo.findTaskById(this.db_(), id);
    if (!row) throw taskNotFound();
    const items = await repo.listTaskItems(this.db_(), id);
    return toTaskView(row, items);
  }

  async createTask(principal: RequestPrincipal, body: CreateTaskBody, ctx: RequestCtx = {}): Promise<WriteOutcome<TaskView>> {
    const res = await this.commands.createTask(principal, body, ctx);
    return { item: await this.getTask(res.id), replayed: res.replayed };
  }

  async startTask(principal: RequestPrincipal, id: string, expectedVersion: number, ctx: RequestCtx = {}): Promise<WriteOutcome<TaskView>> {
    const res = await this.commands.startTask(principal, id, expectedVersion, ctx);
    return { item: await this.getTask(res.id), replayed: res.replayed };
  }

  async completeTask(principal: RequestPrincipal, id: string, body: CompleteTaskBody, ctx: RequestCtx = {}): Promise<WriteOutcome<TaskView>> {
    const res = await this.commands.completeTask(principal, id, body, ctx);
    return { item: await this.getTask(res.id), replayed: res.replayed };
  }

  async cancelTask(principal: RequestPrincipal, id: string, body: CancelTaskBody, ctx: RequestCtx = {}): Promise<WriteOutcome<TaskView>> {
    const res = await this.commands.cancelTask(principal, id, body, ctx);
    return { item: await this.getTask(res.id), replayed: res.replayed };
  }

  // ---------- 读：风险待办 ----------

  async listRisks(query: ListRisksQuery): Promise<RiskListResult> {
    const { rows, total } = await riskRepo.listRisks(this.db_(), {
      q: query.q,
      status: query.status,
      severity: query.severity,
      equipmentId: query.equipmentId,
      assigneeId: query.assigneeId,
      overdue: query.overdue === undefined ? undefined : query.overdue === 'true',
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    const now = new Date();
    return { items: rows.map((r) => toRiskView(r, now)), total };
  }

  async getRisk(id: string): Promise<RiskView> {
    const row = await riskRepo.findRiskById(this.db_(), id);
    if (!row) throw riskNotFound();
    return toRiskView(row);
  }

  async riskLogs(id: string): Promise<RiskLogItem[]> {
    const row = await riskRepo.findRiskById(this.db_(), id);
    if (!row) throw riskNotFound();
    const rows = await riskRepo.listRiskLogs(this.db_(), id);
    return rows.map(toRiskLogItem);
  }

  async createRisk(principal: RequestPrincipal, body: CreateRiskBody, ctx: RequestCtx = {}): Promise<WriteOutcome<RiskView>> {
    const res = await this.commands.createRisk(principal, body, ctx);
    return { item: await this.getRisk(res.id), replayed: res.replayed };
  }

  async startRisk(principal: RequestPrincipal, id: string, body: RiskActionBody, ctx: RequestCtx = {}): Promise<WriteOutcome<RiskView>> {
    const res = await this.commands.startRisk(principal, id, body, ctx);
    return { item: await this.getRisk(res.id), replayed: res.replayed };
  }

  async rectifyRisk(principal: RequestPrincipal, id: string, body: RectifyRiskBody, ctx: RequestCtx = {}): Promise<WriteOutcome<RiskView>> {
    const res = await this.commands.rectifyRisk(principal, id, body, ctx);
    return { item: await this.getRisk(res.id), replayed: res.replayed };
  }

  async verifyRisk(principal: RequestPrincipal, id: string, body: RiskActionBody, ctx: RequestCtx = {}): Promise<WriteOutcome<RiskView>> {
    const res = await this.commands.verifyRisk(principal, id, body, ctx);
    return { item: await this.getRisk(res.id), replayed: res.replayed };
  }

  async closeRisk(principal: RequestPrincipal, id: string, body: RiskActionBody, ctx: RequestCtx = {}): Promise<WriteOutcome<RiskView>> {
    const res = await this.commands.closeRisk(principal, id, body, ctx);
    return { item: await this.getRisk(res.id), replayed: res.replayed };
  }

  // ---------- SSR 页面装配（委托 ssr-views，保持本文件聚焦读/写用例） ----------

  db(): pg.Pool {
    return this.db_();
  }
  private db_(): pg.Pool {
    if (!this.pool) throw new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, HTTP_STATUS.serviceUnavailable, '数据库未就绪');
    return this.pool;
  }
  canWrite(principal: RequestPrincipal): boolean {
    return hasPermission(principal, PERMISSIONS.INSPECTION_WRITE);
  }
  canVerify(principal: RequestPrincipal): boolean {
    return hasPermission(principal, PERMISSIONS.INSPECTION_VERIFY);
  }
  newSsrKey(): string {
    return newSsrKey();
  }
  parseItemsText(text: string): Array<{ label: string; requiredItem: boolean }> {
    return parseItemsText(text);
  }
  async tasksWithItems(rows: repo.TaskRow[]): Promise<TaskView[]> {
    const items = await repo.listTaskItemsByTaskIds(this.db_(), rows.map((r) => r.id));
    const byTask = new Map<string, repo.TaskItemRow[]>();
    for (const it of items) {
      const list = byTask.get(it.task_id);
      if (list) list.push(it);
      else byTask.set(it.task_id, [it]);
    }
    return rows.map((r) => toTaskView(r, byTask.get(r.id) ?? []));
  }
  workbenchPage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    return ssrViews.workbenchPage(this, principal);
  }
  plansPage(principal: RequestPrincipal, query: PlanListPageQuery): Promise<Record<string, unknown>> {
    return ssrViews.plansPage(this, principal, query);
  }
  planNewPage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    return ssrViews.planNewPage(this, principal);
  }
  planDetailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    return ssrViews.planDetailPage(this, principal, id);
  }
  planEditPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    return ssrViews.planEditPage(this, principal, id);
  }
  savePlanForm(
    principal: RequestPrincipal,
    form: PlanForm,
    opts: { id?: string; expectedVersion?: number },
    ctx: RequestCtx = {},
  ): Promise<{ item: PlanView; replayed: boolean }> {
    return ssrViews.savePlanForm(this, principal, form, opts, ctx);
  }
  tasksPage(principal: RequestPrincipal, query: TaskListPageQuery): Promise<Record<string, unknown>> {
    return ssrViews.tasksPage(this, principal, query);
  }
  taskNewPage(principal: RequestPrincipal, preset: { planId?: string } = {}): Promise<Record<string, unknown>> {
    return ssrViews.taskNewPage(this, principal, preset);
  }
  taskDetailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    return ssrViews.taskDetailPage(this, principal, id);
  }
  saveTaskForm(principal: RequestPrincipal, form: TaskForm, ctx: RequestCtx = {}): Promise<{ item: TaskView; replayed: boolean }> {
    return ssrViews.saveTaskForm(this, principal, form, ctx);
  }
  risksPage(principal: RequestPrincipal, query: RiskListPageQuery): Promise<Record<string, unknown>> {
    return ssrViews.risksPage(this, principal, query);
  }
  riskNewPage(
    principal: RequestPrincipal,
    preset: { equipmentId?: string; taskId?: string; title?: string } = {},
  ): Promise<Record<string, unknown>> {
    return ssrViews.riskNewPage(this, principal, preset);
  }
  riskDetailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    return ssrViews.riskDetailPage(this, principal, id);
  }
  saveRiskForm(principal: RequestPrincipal, form: RiskForm, ctx: RequestCtx = {}): Promise<{ item: RiskView; replayed: boolean }> {
    return ssrViews.saveRiskForm(this, principal, form, ctx);
  }
}
