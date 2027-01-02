/**
 * terminals 服务层（构造不访问 DB；pool 由调用方注入，单测 buildApp 不传 pool 也能 ready）：
 * - 读走 repository-*.ts；写全部委托 commands-*.ts（runCommand：事务 + 行锁 + 乐观锁 + 幂等 + 审计/outbox 同事务）。
 * - API 方法返回视图/结果；SSR 方法返回预计算 VM（模板只展示）。SSR 子域实现拆分见 service-ssr.ts。
 */
import type pg from 'pg';
import { randomUUID } from 'node:crypto';
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import { toCsv, csvDownloadHeaders, csvFilename } from '../../shared/csv.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import * as repo from './repository.js';
import {
  TerminalBatchCommands,
  TerminalChangeCommands,
  TerminalDeviceCommands,
  TerminalInventoryCommands,
} from './commands.js';
import { TERMINALS_CSV_HEADERS, terminalCsvRow, toBatchView, toChangeView, toHistoryView, toInventoryItemView, toInventoryView, toTerminalView } from './view-model.js';
import type { BroadcastFn, CommandDeps, RequestCtx, TerminalsListResult, TerminalsWriteOutcome } from './types.js';
import type { TerminalsServiceSsr } from './ssr-types.js';
import { installSsrMethods } from './service-ssr.js';
import type {
  CreateTerminalBatchBody,
  CreateTerminalBody,
  CreateTerminalChangeBody,
  CreateTerminalInventoryBody,
  ExportTerminalsQuery,
  ListTerminalBatchesQuery,
  ListTerminalChangesQuery,
  ListTerminalInventoriesQuery,
  ListTerminalsQuery,
  TerminalBatchView,
  TerminalChangeDecideBody,
  TerminalChangeView,
  TerminalDeviceView,
  TerminalHistoryItemView,
  TerminalIntakeBatchBody,
  TerminalInventoryDetailView,
  TerminalInventoryView,
  UpdateTerminalBody,
  UpdateTerminalInventoryItemBody,
} from './schema.js';

export interface TerminalsServiceOptions {
  readonly pool: pg.Pool;
  readonly broadcast?: BroadcastFn;
}

export type { TerminalsListResult, TerminalsWriteOutcome };

/** CSV 导出结果：正文（UTF-8 BOM + CRLF）、下载响应头与行数（不含表头）。 */
export interface TerminalsCsvExport {
  readonly body: string;
  readonly headers: Record<string, string>;
  readonly rowCount: number;
}

/**
 * SSR 方法由 service-ssr.ts 在模块加载时混入 TerminalsService.prototype（构造签名不变、不访问 DB）。
 * 类型上用同名接口合并声明实例侧方法（实体属性声明不产生运行期字段），实现只在 service-ssr.ts 一处。
 */
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging, @typescript-eslint/no-empty-object-type -- 接口合并仅补 SSR 方法静态类型，运行期方法由 installSsrMethods 混入
export interface TerminalsService extends TerminalsServiceSsr {}

export type { CommandDeps, RequestCtx };

/** SSR 表单用的幂等键（不依赖 kernel 内部实现；页面重渲染时生成新键，重复提交同一隐藏键会被幂等表拦截）。 */
export function newSsrKey(): string {
  return `ssr-${randomUUID()}`;
}

function terminalNotFound(): AppError {
  return new AppError(ERROR_CODES.TERMINAL_NOT_FOUND, HTTP_STATUS.notFound, '终端设备不存在');
}
function batchNotFound(): AppError {
  return new AppError(ERROR_CODES.TERMINAL_BATCH_NOT_FOUND, HTTP_STATUS.notFound, '验收入库批次不存在');
}
function changeNotFound(): AppError {
  return new AppError(ERROR_CODES.TERMINAL_CHANGE_NOT_FOUND, HTTP_STATUS.notFound, '终端变动单不存在');
}
function inventoryNotFound(): AppError {
  return new AppError(ERROR_CODES.TERMINAL_INVENTORY_NOT_FOUND, HTTP_STATUS.notFound, '终端盘点单不存在');
}

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- 同上
export class TerminalsService {
  private readonly pool: pg.Pool;
  private readonly broadcast?: BroadcastFn;
  private readonly deviceCommands: TerminalDeviceCommands;
  private readonly batchCommands: TerminalBatchCommands;
  private readonly changeCommands: TerminalChangeCommands;
  private readonly inventoryCommands: TerminalInventoryCommands;

  constructor(opts: TerminalsServiceOptions) {
    this.pool = opts.pool;
    this.broadcast = opts.broadcast;
    this.deviceCommands = new TerminalDeviceCommands(() => this.cmdDeps());
    this.batchCommands = new TerminalBatchCommands(() => this.cmdDeps());
    this.changeCommands = new TerminalChangeCommands(() => this.cmdDeps());
    this.inventoryCommands = new TerminalInventoryCommands(() => this.cmdDeps());
  }

  /** 供 SSR 子域（service-ssr.ts）使用的数据库连接（延迟检查 pool）。 */
  db(): pg.Pool {
    if (!this.pool) throw new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, HTTP_STATUS.serviceUnavailable, '数据库未就绪');
    return this.pool;
  }

  private cmdDeps(): CommandDeps {
    return this.broadcast ? { pool: this.db(), broadcast: this.broadcast } : { pool: this.db() };
  }

  // ==================== 设备台账（API） ====================

  async list(query: ListTerminalsQuery): Promise<TerminalsListResult<TerminalDeviceView>> {
    const { rows, total } = await repo.listTerminals(this.db(), {
      q: query.q,
      deviceType: query.deviceType,
      categoryId: query.categoryId,
      departmentId: query.departmentId,
      status: query.status,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map(toTerminalView), total };
  }

  /** 列表合计条（与 list() 同筛选口径）：总条数 / 非处置台数 / 采购金额合计。 */
  async terminalsSummary(query: Omit<ListTerminalsQuery, 'page' | 'pageSize'>): Promise<repo.TerminalSummary> {
    return repo.terminalsSummary(this.db(), {
      q: query.q,
      deviceType: query.deviceType,
      categoryId: query.categoryId,
      departmentId: query.departmentId,
      status: query.status,
    });
  }

  /**
   * 终端设备台账 CSV 导出（GET /api/v2/terminals/export）：
   * 与列表相同筛选口径（q/deviceType/categoryId/departmentId/status）与排序（updated_at DESC, id DESC），不分页；
   * 使用公共 shared/csv：sanitizeCell 防公式注入 + 引号转义 + UTF-8 BOM + CRLF + RFC 5987 下载头。
   */
  async exportTerminals(query: ExportTerminalsQuery, now: Date = new Date()): Promise<TerminalsCsvExport> {
    const rows = await repo.listTerminalsForExport(this.db(), {
      q: query.q,
      deviceType: query.deviceType,
      categoryId: query.categoryId,
      departmentId: query.departmentId,
      status: query.status,
    });
    const body = toCsv(TERMINALS_CSV_HEADERS, rows.map(terminalCsvRow));
    const headers = csvDownloadHeaders(csvFilename('terminals', now));
    return { body, headers, rowCount: rows.length };
  }

  async get(id: string): Promise<TerminalDeviceView> {
    const row = await repo.findTerminalById(this.db(), id);
    if (!row) throw terminalNotFound();
    return toTerminalView(row);
  }

  async history(id: string): Promise<TerminalHistoryItemView[]> {
    const db = this.db();
    const row = await repo.findTerminalById(db, id);
    if (!row) throw terminalNotFound();
    return (await repo.listTerminalHistory(db, id)).map(toHistoryView);
  }

  async create(principal: RequestPrincipal, body: CreateTerminalBody, ctx: RequestCtx = {}): Promise<TerminalsWriteOutcome<TerminalDeviceView>> {
    const res = await this.deviceCommands.create(principal, body, ctx);
    return { item: await this.get(res.id), replayed: res.replayed };
  }

  async update(principal: RequestPrincipal, id: string, body: UpdateTerminalBody, ctx: RequestCtx = {}): Promise<TerminalsWriteOutcome<TerminalDeviceView>> {
    const res = await this.deviceCommands.update(principal, id, body, ctx);
    return { item: await this.get(res.id), replayed: res.replayed };
  }

  async statusChange(principal: RequestPrincipal, id: string, body: { expectedVersion: number; status: string; comment: string; _idempotencyKey?: string }, ctx: RequestCtx = {}): Promise<TerminalsWriteOutcome<TerminalDeviceView>> {
    const c = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? body._idempotencyKey };
    const res = await this.deviceCommands.statusChange(principal, id, { expectedVersion: body.expectedVersion, status: body.status as never, comment: body.comment, _idempotencyKey: body._idempotencyKey }, c);
    return { item: await this.get(res.id), replayed: res.replayed };
  }

  // ==================== 批次（API） ====================

  async listBatches(query: ListTerminalBatchesQuery): Promise<TerminalsListResult<TerminalBatchView>> {
    const { rows, total } = await repo.listBatches(this.db(), {
      q: query.q,
      status: query.status,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map(toBatchView), total };
  }

  async getBatch(id: string): Promise<TerminalBatchView> {
    const row = await repo.findBatchById(this.db(), id);
    if (!row) throw batchNotFound();
    return toBatchView(row);
  }

  async createBatch(principal: RequestPrincipal, body: CreateTerminalBatchBody, ctx: RequestCtx = {}): Promise<TerminalsWriteOutcome<TerminalBatchView>> {
    const res = await this.batchCommands.create(principal, body, ctx);
    return { item: await this.getBatch(res.id), replayed: res.replayed };
  }

  async completeBatch(principal: RequestPrincipal, id: string, body: { expectedVersion: number; _idempotencyKey?: string }, ctx: RequestCtx = {}): Promise<TerminalsWriteOutcome<TerminalBatchView>> {
    const c = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? body._idempotencyKey };
    const res = await this.batchCommands.complete(principal, id, { expectedVersion: body.expectedVersion }, c);
    return { item: await this.getBatch(res.id), replayed: res.replayed };
  }

  async cancelBatch(principal: RequestPrincipal, id: string, body: { expectedVersion: number; _idempotencyKey?: string }, ctx: RequestCtx = {}): Promise<TerminalsWriteOutcome<TerminalBatchView>> {
    const c = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? body._idempotencyKey };
    const res = await this.batchCommands.cancel(principal, id, { expectedVersion: body.expectedVersion }, c);
    return { item: await this.getBatch(res.id), replayed: res.replayed };
  }

  async intakeBatch(principal: RequestPrincipal, id: string, body: TerminalIntakeBatchBody, ctx: RequestCtx = {}): Promise<TerminalsWriteOutcome<TerminalBatchView>> {
    const c = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? body._idempotencyKey };
    const res = await this.batchCommands.intake(principal, id, body, c);
    return { item: await this.getBatch(res.id), replayed: res.replayed };
  }

  // ==================== 变动单（API） ====================

  async listChanges(query: ListTerminalChangesQuery): Promise<TerminalsListResult<TerminalChangeView>> {
    const { rows, total } = await repo.listChanges(this.db(), {
      q: query.q,
      changeType: query.changeType,
      status: query.status,
      deviceId: query.deviceId,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map(toChangeView), total };
  }

  async getChange(id: string): Promise<TerminalChangeView> {
    const row = await repo.findChangeById(this.db(), id);
    if (!row) throw changeNotFound();
    return toChangeView(row);
  }

  async createChange(principal: RequestPrincipal, body: CreateTerminalChangeBody, ctx: RequestCtx = {}): Promise<TerminalsWriteOutcome<TerminalChangeView>> {
    const res = await this.changeCommands.create(principal, body, ctx);
    return { item: await this.getChange(res.id), replayed: res.replayed };
  }

  async approveChange(principal: RequestPrincipal, id: string, body: TerminalChangeDecideBody, ctx: RequestCtx = {}): Promise<TerminalsWriteOutcome<TerminalChangeView>> {
    const c = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? body._idempotencyKey };
    const res = await this.changeCommands.approve(principal, id, body, c);
    return { item: await this.getChange(res.id), replayed: res.replayed };
  }

  async rejectChange(principal: RequestPrincipal, id: string, body: TerminalChangeDecideBody, ctx: RequestCtx = {}): Promise<TerminalsWriteOutcome<TerminalChangeView>> {
    const c = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? body._idempotencyKey };
    const res = await this.changeCommands.reject(principal, id, body, c);
    return { item: await this.getChange(res.id), replayed: res.replayed };
  }

  async cancelChange(principal: RequestPrincipal, id: string, body: TerminalChangeDecideBody, ctx: RequestCtx = {}): Promise<TerminalsWriteOutcome<TerminalChangeView>> {
    const c = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? body._idempotencyKey };
    const res = await this.changeCommands.cancel(principal, id, body, c);
    return { item: await this.getChange(res.id), replayed: res.replayed };
  }

  // ==================== 盘点单（API） ====================

  async listInventories(query: ListTerminalInventoriesQuery): Promise<TerminalsListResult<TerminalInventoryView>> {
    const { rows, total } = await repo.listInventories(this.db(), {
      q: query.q,
      status: query.status,
      departmentId: query.departmentId,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map(toInventoryView), total };
  }

  async getInventory(id: string): Promise<TerminalInventoryView> {
    const row = await repo.findInventoryById(this.db(), id);
    if (!row) throw inventoryNotFound();
    return toInventoryView(row);
  }

  async getInventoryDetail(id: string): Promise<TerminalInventoryDetailView> {
    const db = this.db();
    const row = await repo.findInventoryById(db, id);
    if (!row) throw inventoryNotFound();
    const items = (await repo.listInventoryItems(db, id)).map(toInventoryItemView);
    return { ...toInventoryView(row), items };
  }

  async createInventory(principal: RequestPrincipal, body: CreateTerminalInventoryBody, ctx: RequestCtx = {}): Promise<TerminalsWriteOutcome<TerminalInventoryView>> {
    const res = await this.inventoryCommands.create(principal, body, ctx);
    return { item: await this.getInventory(res.id), replayed: res.replayed };
  }

  async startInventory(principal: RequestPrincipal, id: string, body: { expectedVersion: number; _idempotencyKey?: string }, ctx: RequestCtx = {}): Promise<TerminalsWriteOutcome<TerminalInventoryView>> {
    const c = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? body._idempotencyKey };
    const res = await this.inventoryCommands.start(principal, id, { expectedVersion: body.expectedVersion }, c);
    return { item: await this.getInventory(res.id), replayed: res.replayed };
  }

  async updateInventoryItem(
    principal: RequestPrincipal,
    inventoryId: string,
    itemId: number,
    body: UpdateTerminalInventoryItemBody,
    ctx: RequestCtx = {},
  ): Promise<TerminalsWriteOutcome<TerminalInventoryDetailView>> {
    const res = await this.inventoryCommands.updateItem(principal, inventoryId, itemId, body, ctx);
    return { item: await this.getInventoryDetail(res.id), replayed: res.replayed };
  }

  async completeInventory(principal: RequestPrincipal, id: string, body: { expectedVersion: number; _idempotencyKey?: string }, ctx: RequestCtx = {}): Promise<TerminalsWriteOutcome<TerminalInventoryView>> {
    const c = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? body._idempotencyKey };
    const res = await this.inventoryCommands.complete(principal, id, { expectedVersion: body.expectedVersion }, c);
    return { item: await this.getInventory(res.id), replayed: res.replayed };
  }

  async cancelInventory(principal: RequestPrincipal, id: string, body: { expectedVersion: number; _idempotencyKey?: string }, ctx: RequestCtx = {}): Promise<TerminalsWriteOutcome<TerminalInventoryView>> {
    const c = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? body._idempotencyKey };
    const res = await this.inventoryCommands.cancel(principal, id, { expectedVersion: body.expectedVersion }, c);
    return { item: await this.getInventory(res.id), replayed: res.replayed };
  }
}

// 把 service-ssr.ts 的 SSR 方法混入 TerminalsService.prototype（只执行一次；必须在类定义之后调用）。
installSsrMethods(TerminalsService as unknown as { prototype: Record<string, unknown> });
