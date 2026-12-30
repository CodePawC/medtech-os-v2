/**
 * workorders 服务（S3-b）：工单列表/详情/历史 + 报修/编辑/派工/接单/到场/完工/临床验收/关闭/取消。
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
import { WorkorderCommands } from './commands.js';
import {
  buildWorkorderDetailVm,
  buildWorkorderFilterSelects,
  buildWorkorderForm,
  buildWorkorderPagination,
  toWorkorderRowVm,
  type EquipmentOptionVm,
  type WorkorderDetailVm,
  type WorkorderFormVm,
} from './page-model.js';
import { toWorkorderHistoryItem, toWorkorderView } from './view-model.js';
import type { BroadcastFn, CommandDeps, RequestCtx } from './types.js';
import type {
  CancelWorkorderBody,
  ClinicalAcceptWorkorderBody,
  CompleteWorkorderBody,
  CreateWorkorderBody,
  DispatchWorkorderBody,
  ListWorkordersQuery,
  UpdateWorkorderBody,
  WorkorderForm,
  WorkorderHistoryItem,
  WorkorderListPageQuery,
  WorkorderView,
} from './schema.js';

export interface WorkordersServiceOptions {
  readonly pool: pg.Pool;
  readonly broadcast?: BroadcastFn;
}

export interface WorkorderListResult {
  readonly items: WorkorderView[];
  readonly total: number;
}

export interface WorkorderWriteOutcome {
  readonly item: WorkorderView;
  readonly replayed: boolean;
}

export interface WorkorderDetailResult {
  readonly item: WorkorderView;
  readonly history: WorkorderHistoryItem[];
}

export type { CommandDeps, RequestCtx };

export function newSsrKey(): string {
  return `ssr-${randomUUID()}`;
}

function notFound(): AppError {
  return new AppError(ERROR_CODES.WORKORDER_NOT_FOUND, HTTP_STATUS.notFound, '工单不存在');
}

function badRequest(message: string): AppError {
  return new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, message);
}

export class WorkordersService {
  private readonly pool: pg.Pool;
  private readonly broadcast?: BroadcastFn;
  private readonly commands: WorkorderCommands;

  constructor(opts: WorkordersServiceOptions) {
    this.pool = opts.pool;
    this.broadcast = opts.broadcast;
    this.commands = new WorkorderCommands(() => this.cmdDeps());
  }

  private db(): pg.Pool {
    if (!this.pool) throw new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, HTTP_STATUS.serviceUnavailable, '数据库未就绪');
    return this.pool;
  }

  private cmdDeps(): CommandDeps {
    return this.broadcast ? { pool: this.db(), broadcast: this.broadcast } : { pool: this.db() };
  }

  private canWrite(principal: RequestPrincipal): boolean {
    return hasPermission(principal, PERMISSIONS.WORKORDER_WRITE);
  }

  private canDispatch(principal: RequestPrincipal): boolean {
    return hasPermission(principal, PERMISSIONS.WORKORDER_DISPATCH);
  }

  // ---------- 读 ----------

  async list(query: ListWorkordersQuery): Promise<WorkorderListResult> {
    const { rows, total } = await repo.listWorkorders(this.db(), {
      q: query.q,
      status: query.status,
      priority: query.priority,
      equipmentId: query.equipmentId,
      assignedTo: query.assignedTo,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map(toWorkorderView), total };
  }

  async get(id: string): Promise<WorkorderView> {
    const row = await repo.findWorkorderById(this.db(), id);
    if (!row) throw notFound();
    return toWorkorderView(row);
  }

  async history(id: string): Promise<WorkorderHistoryItem[]> {
    const row = await repo.findWorkorderById(this.db(), id);
    if (!row) throw notFound();
    const rows = await repo.listWorkorderHistory(this.db(), id);
    return rows.map(toWorkorderHistoryItem);
  }

  async detail(id: string): Promise<WorkorderDetailResult> {
    const row = await repo.findWorkorderById(this.db(), id);
    if (!row) throw notFound();
    const rows = await repo.listWorkorderHistory(this.db(), id);
    return { item: toWorkorderView(row), history: rows.map(toWorkorderHistoryItem) };
  }

  // ---------- 写（全部 runCommand；实现见 commands.ts） ----------

  async create(principal: RequestPrincipal, body: CreateWorkorderBody, ctx: RequestCtx = {}): Promise<WorkorderWriteOutcome> {
    const res = await this.commands.create(principal, body, ctx);
    return { item: await this.get(res.id), replayed: res.replayed };
  }

  async update(principal: RequestPrincipal, id: string, body: UpdateWorkorderBody, ctx: RequestCtx = {}): Promise<WorkorderWriteOutcome> {
    const res = await this.commands.update(principal, id, body, ctx);
    return { item: await this.get(res.id), replayed: res.replayed };
  }

  async dispatch(principal: RequestPrincipal, id: string, body: DispatchWorkorderBody, ctx: RequestCtx = {}): Promise<WorkorderWriteOutcome> {
    const res = await this.commands.dispatch(principal, id, body, ctx);
    return { item: await this.get(res.id), replayed: res.replayed };
  }

  async accept(principal: RequestPrincipal, id: string, expectedVersion: number, ctx: RequestCtx = {}): Promise<WorkorderWriteOutcome> {
    const res = await this.commands.accept(principal, id, expectedVersion, ctx);
    return { item: await this.get(res.id), replayed: res.replayed };
  }

  async arrive(principal: RequestPrincipal, id: string, expectedVersion: number, ctx: RequestCtx = {}): Promise<WorkorderWriteOutcome> {
    const res = await this.commands.arrive(principal, id, expectedVersion, ctx);
    return { item: await this.get(res.id), replayed: res.replayed };
  }

  async complete(principal: RequestPrincipal, id: string, body: CompleteWorkorderBody, ctx: RequestCtx = {}): Promise<WorkorderWriteOutcome> {
    const res = await this.commands.complete(principal, id, body, ctx);
    return { item: await this.get(res.id), replayed: res.replayed };
  }

  async clinicalAccept(principal: RequestPrincipal, id: string, body: ClinicalAcceptWorkorderBody, ctx: RequestCtx = {}): Promise<WorkorderWriteOutcome> {
    const res = await this.commands.clinicalAccept(principal, id, body, ctx);
    return { item: await this.get(res.id), replayed: res.replayed };
  }

  async close(principal: RequestPrincipal, id: string, expectedVersion: number, ctx: RequestCtx = {}): Promise<WorkorderWriteOutcome> {
    const res = await this.commands.close(principal, id, expectedVersion, ctx);
    return { item: await this.get(res.id), replayed: res.replayed };
  }

  async cancel(principal: RequestPrincipal, id: string, body: CancelWorkorderBody, ctx: RequestCtx = {}): Promise<WorkorderWriteOutcome> {
    const res = await this.commands.cancel(principal, id, body, ctx);
    return { item: await this.get(res.id), replayed: res.replayed };
  }

  // ---------- SSR 页面视图模型（预计算，模板只展示） ----------

  private async equipmentOptions(): Promise<EquipmentOptionVm[]> {
    const rows = await repo.listEquipmentOptions(this.db());
    return rows.map((r) => ({ value: r.id, label: `${r.assetCode} · ${r.name}` }));
  }

  async listPage(principal: RequestPrincipal, query: WorkorderListPageQuery): Promise<Record<string, unknown>> {
    const filter = { q: query.q, status: query.status, priority: query.priority };
    const list = await this.list({ ...filter, page: query.page, pageSize: query.pageSize });
    const canWrite = this.canWrite(principal);
    return {
      rows: list.items.map((v) => toWorkorderRowVm(v, canWrite)),
      total: list.total,
      filters: { q: query.q ?? '', status: query.status ?? '', priority: query.priority ?? '' },
      selects: buildWorkorderFilterSelects(filter),
      pagination: buildWorkorderPagination({ ...filter, page: query.page, pageSize: query.pageSize, total: list.total }),
      canWrite,
      canDispatch: this.canDispatch(principal),
      principalName: principal.displayName,
    };
  }

  async detailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const row = await repo.findWorkorderById(this.db(), id);
    if (!row) throw notFound();
    const workorder = toWorkorderView(row);
    const [historyRows, assignees] = await Promise.all([
      repo.listWorkorderHistory(this.db(), id),
      workorder.status === 'pending_dispatch' ? repo.listAssigneeOptions(this.db()) : Promise.resolve([]),
    ]);
    const history = historyRows.map(toWorkorderHistoryItem);
    const vm: WorkorderDetailVm = buildWorkorderDetailVm(
      workorder,
      { canWrite: this.canWrite(principal), canDispatch: this.canDispatch(principal) },
      assignees.map((a) => ({ id: a.id, name: a.name })),
      {
        dispatchKey: `ssr-${id}-${principal.userId}-dispatch-v${workorder.version}`,
        acceptKey: `ssr-${id}-${principal.userId}-accept-v${workorder.version}`,
        arriveKey: `ssr-${id}-${principal.userId}-arrive-v${workorder.version}`,
        completeKey: `ssr-${id}-${principal.userId}-complete-v${workorder.version}`,
        clinicalKey: `ssr-${id}-${principal.userId}-clinical-v${workorder.version}`,
        closeKey: `ssr-${id}-${principal.userId}-close-v${workorder.version}`,
        cancelKey: `ssr-${id}-${principal.userId}-cancel-v${workorder.version}`,
      },
      history,
    );
    return { ...vm };
  }

  async newPage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    const options = await this.equipmentOptions();
    return {
      form: buildWorkorderForm('create', null, newSsrKey(), options),
      canWrite: this.canWrite(principal),
      principalName: principal.displayName,
    };
  }

  async editPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const row = await repo.findWorkorderById(this.db(), id);
    if (!row) throw notFound();
    const workorder = toWorkorderView(row);
    if (workorder.status !== 'pending_dispatch') {
      throw new AppError(ERROR_CODES.STATE_INVALID_TRANSITION, HTTP_STATUS.unprocessable, '仅待派工工单可编辑');
    }
    const options = await this.equipmentOptions();
    return {
      form: buildWorkorderForm('edit', workorder, newSsrKey(), options),
      canWrite: this.canWrite(principal),
      principalName: principal.displayName,
    };
  }

  /** SSR 表单保存：创建（无 id）或更新（带 id + expectedVersion）。 */
  async saveForm(principal: RequestPrincipal, form: WorkorderForm, opts: { id?: string; expectedVersion?: number }, ctx: RequestCtx = {}): Promise<WorkorderWriteOutcome> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    const common = {
      equipmentId: form.equipmentId,
      department: form.department,
      contactPhone: form.contactPhone,
      title: form.title,
      description: form.description,
      priority: form.priority,
    };
    if (opts.id !== undefined) {
      if (opts.expectedVersion === undefined) throw badRequest('缺少 expectedVersion');
      return this.update(principal, opts.id, { expectedVersion: opts.expectedVersion, ...common }, c);
    }
    return this.create(principal, common, c);
  }
}

export type { WorkorderFormVm };
