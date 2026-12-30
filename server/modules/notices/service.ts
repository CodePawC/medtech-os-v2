/**
 * notices 服务（S3-d）：通知公告列表/详情/未读数 + 创建/编辑/发布/归档/标记已读。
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
import { NoticeCommands } from './commands.js';
import {
  buildNoticeDetailVm,
  buildNoticeFilterSelects,
  buildNoticeForm,
  buildNoticePagination,
  buildNoticeTabs,
  toNoticeRowVm,
  type NoticeDetailVm,
  type NoticeFormVm,
} from './page-model.js';
import { toNoticeView } from './view-model.js';
import type { BroadcastFn, CommandDeps, RequestCtx } from './types.js';
import type {
  CreateNoticeBody,
  ListNoticesQuery,
  NoticeForm,
  NoticeListPageQuery,
  NoticeView,
  UpdateNoticeBody,
} from './schema.js';

export interface NoticesServiceOptions {
  readonly pool: pg.Pool;
  readonly broadcast?: BroadcastFn;
}

export interface NoticeListResult {
  readonly items: NoticeView[];
  readonly total: number;
}

export interface NoticeWriteOutcome {
  readonly item: NoticeView;
  readonly replayed: boolean;
}

export interface NoticeReadOutcome extends NoticeWriteOutcome {
  readonly firstRead: boolean;
}

export type { CommandDeps, RequestCtx };

export function newSsrKey(): string {
  return `ssr-${randomUUID()}`;
}

function notFound(): AppError {
  return new AppError(ERROR_CODES.NOTICE_NOT_FOUND, HTTP_STATUS.notFound, '公告不存在');
}

function badRequest(message: string): AppError {
  return new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, message);
}

export class NoticesService {
  private readonly pool: pg.Pool;
  private readonly broadcast?: BroadcastFn;
  private readonly commands: NoticeCommands;

  constructor(opts: NoticesServiceOptions) {
    this.pool = opts.pool;
    this.broadcast = opts.broadcast;
    this.commands = new NoticeCommands(() => this.cmdDeps());
  }

  private db(): pg.Pool {
    if (!this.pool) throw new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, HTTP_STATUS.serviceUnavailable, '数据库未就绪');
    return this.pool;
  }

  private cmdDeps(): CommandDeps {
    return this.broadcast ? { pool: this.db(), broadcast: this.broadcast } : { pool: this.db() };
  }

  // ---------- 读 ----------

  private canWrite(principal: RequestPrincipal): boolean {
    return hasPermission(principal, PERMISSIONS.NOTICE_WRITE);
  }

  async list(principal: RequestPrincipal, query: ListNoticesQuery): Promise<NoticeListResult> {
    const { rows, total } = await repo.listNotices(this.db(), {
      userId: principal.userId,
      q: query.q,
      category: query.category,
      level: query.level,
      status: query.status,
      readState: query.readState,
      pinned: query.pinned === undefined ? undefined : query.pinned === 'true',
      includeDrafts: this.canWrite(principal),
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map(toNoticeView), total };
  }

  async get(principal: RequestPrincipal, id: string): Promise<NoticeView> {
    const row = await repo.findNoticeById(this.db(), id, principal.userId, this.canWrite(principal));
    if (!row) throw notFound();
    return toNoticeView(row);
  }

  async unreadCount(principal: RequestPrincipal): Promise<number> {
    return repo.countUnread(this.db(), principal.userId);
  }

  // ---------- 写（全部 runCommand；实现见 commands.ts） ----------

  async create(principal: RequestPrincipal, body: CreateNoticeBody, ctx: RequestCtx = {}): Promise<NoticeWriteOutcome> {
    const res = await this.commands.create(principal, body, ctx);
    return { item: await this.get(principal, res.id), replayed: res.replayed };
  }

  async update(principal: RequestPrincipal, id: string, body: UpdateNoticeBody, ctx: RequestCtx = {}): Promise<NoticeWriteOutcome> {
    const res = await this.commands.update(principal, id, body, ctx);
    return { item: await this.get(principal, res.id), replayed: res.replayed };
  }

  async publish(principal: RequestPrincipal, id: string, expectedVersion: number, ctx: RequestCtx = {}): Promise<NoticeWriteOutcome> {
    const res = await this.commands.publish(principal, id, expectedVersion, ctx);
    return { item: await this.get(principal, res.id), replayed: res.replayed };
  }

  async archive(principal: RequestPrincipal, id: string, expectedVersion: number, ctx: RequestCtx = {}): Promise<NoticeWriteOutcome> {
    const res = await this.commands.archive(principal, id, expectedVersion, ctx);
    return { item: await this.get(principal, res.id), replayed: res.replayed };
  }

  async markRead(principal: RequestPrincipal, id: string, ctx: RequestCtx = {}): Promise<NoticeReadOutcome> {
    const res = await this.commands.read(principal, id, ctx);
    return { item: await this.get(principal, res.id), replayed: res.replayed, firstRead: res.firstRead === true };
  }

  // ---------- SSR 页面视图模型（预计算，模板只展示） ----------

  async listPage(principal: RequestPrincipal, query: NoticeListPageQuery): Promise<Record<string, unknown>> {
    const filter = {
      q: query.q,
      category: query.category,
      level: query.level,
      status: query.status,
      readState: query.readState,
      pinned: query.pinned === undefined ? undefined : query.pinned === 'true',
    };
    const [list, unreadCount] = await Promise.all([
      this.list(principal, {
        q: query.q,
        category: query.category,
        level: query.level,
        status: query.status,
        readState: query.readState,
        pinned: query.pinned,
        page: query.page,
        pageSize: query.pageSize,
      }),
      this.unreadCount(principal),
    ]);
    const canWrite = hasPermission(principal, PERMISSIONS.NOTICE_WRITE);
    return {
      tabs: buildNoticeTabs(query.readState, unreadCount),
      unreadCount,
      rows: list.items.map((v) => toNoticeRowVm(v, canWrite)),
      total: list.total,
      filters: {
        q: query.q ?? '',
        category: query.category ?? '',
        level: query.level ?? '',
        status: query.status ?? '',
        readState: query.readState,
        pinned: query.pinned ?? '',
      },
      selects: buildNoticeFilterSelects(filter),
      pagination: buildNoticePagination({ ...filter, page: query.page, pageSize: query.pageSize, total: list.total }),
      canWrite,
      principalName: principal.displayName,
    };
  }

  async detailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const canWrite = this.canWrite(principal);
    const row = await repo.findNoticeById(this.db(), id, principal.userId, canWrite);
    if (!row) throw notFound();
    const notice = toNoticeView(row);
    const vm: NoticeDetailVm = buildNoticeDetailVm(notice, canWrite, {
      publishKey: `ssr-${id}-${principal.userId}-publish-v${notice.version}`,
      archiveKey: `ssr-${id}-${principal.userId}-archive-v${notice.version}`,
      readKey: `ssr-${id}-${principal.userId}-read-v${notice.version}`,
    });
    return { ...vm };
  }

  async newPage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    return {
      form: buildNoticeForm('create', null, newSsrKey()),
      canWrite: hasPermission(principal, PERMISSIONS.NOTICE_WRITE),
      principalName: principal.displayName,
    };
  }

  async editPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const row = await repo.findNoticeById(this.db(), id, principal.userId, true);
    if (!row) throw notFound();
    const notice = toNoticeView(row);
    if (notice.status === 'archived') {
      throw new AppError(ERROR_CODES.STATE_INVALID_TRANSITION, HTTP_STATUS.unprocessable, '已归档公告为只读，不可编辑');
    }
    return {
      form: buildNoticeForm('edit', notice, newSsrKey()),
      canWrite: hasPermission(principal, PERMISSIONS.NOTICE_WRITE),
      principalName: principal.displayName,
    };
  }

  /** SSR 表单保存：创建（无 id）或更新（带 id + expectedVersion）。 */
  async saveForm(principal: RequestPrincipal, form: NoticeForm, opts: { id?: string; expectedVersion?: number }, ctx: RequestCtx = {}): Promise<NoticeWriteOutcome> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    const common = {
      title: form.title,
      category: form.category,
      level: form.level,
      content: form.content,
      isPinned: form.isPinned,
      publishAt: form.publishAt,
      expireAt: form.expireAt,
    };
    if (opts.id !== undefined) {
      if (opts.expectedVersion === undefined) throw badRequest('缺少 expectedVersion');
      return this.update(principal, opts.id, { expectedVersion: opts.expectedVersion, ...common }, c);
    }
    return this.create(principal, common, c);
  }
}

export type { NoticeFormVm };
