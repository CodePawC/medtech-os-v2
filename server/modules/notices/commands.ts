/**
 * notices 写命令（全部走 kernel/command 的 runCommand：事务 + 行锁 + version 乐观锁 + 幂等键 + 审计/outbox 同事务）。
 * 状态机：draft → published → archived；archived 只读；发布/归档仅从合法状态转换（422 STATE_INVALID_TRANSITION）。
 * 已读命令：ON CONFLICT DO NOTHING 保证幂等（重复已读不改写 read_at），首次已读才写审计/outbox。
 */
import { randomUUID } from 'node:crypto';
import { runCommand } from '../../kernel/command.js';
import { AppError, ERROR_CODES, conflict, unprocessable } from '../../shared/errors.js';
import { hasPermission, PERMISSIONS } from '../../shared/rbac.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { NOTICE_COMMANDS, NOTICE_ENTITY, NOTICE_ID_PREFIX } from './constants.js';
import * as repo from './repository.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { CreateNoticeBody, UpdateNoticeBody } from './schema.js';

interface BaseCtx {
  readonly actor: { readonly id: string; readonly role: string };
  readonly requestId?: string;
  readonly ip?: string;
  readonly idempotencyKey?: string;
}

function baseCtx(principal: RequestPrincipal, reqCtx: RequestCtx): BaseCtx {
  return {
    actor: { id: principal.userId, role: principal.role },
    requestId: reqCtx.requestId,
    ip: reqCtx.ip,
    idempotencyKey: reqCtx.idempotencyKey,
  };
}

function newNoticeId(): string {
  return `${NOTICE_ID_PREFIX}${randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

function notFound(): AppError {
  return new AppError(ERROR_CODES.NOTICE_NOT_FOUND, HTTP_STATUS.notFound, '公告不存在');
}

function versionConflict(expectedVersion: number): AppError {
  return conflict(ERROR_CODES.VERSION_CONFLICT, '版本冲突，请刷新后重试', { expectedVersion });
}

function invalidTransition(message: string): AppError {
  return unprocessable(ERROR_CODES.STATE_INVALID_TRANSITION, message);
}

function isCheckViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23514';
}

function checkError(err: unknown): AppError {
  const constraint = String((err as { constraint?: string }).constraint ?? '');
  if (constraint.includes('expire_after_publish')) {
    return unprocessable(ERROR_CODES.VALIDATION_ERROR, '失效时间不得早于发布时间', { field: 'expireAt' });
  }
  return unprocessable(ERROR_CODES.VALIDATION_ERROR, '公告数据不满足约束条件');
}

/** 命令执行器：构造时只保存依赖工厂（延迟到请求时访问 pool，单测不传 pool 也能装配）。 */
export class NoticeCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  private get runDeps(): CommandDeps {
    return this.deps();
  }

  async create(principal: RequestPrincipal, body: CreateNoticeBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        title: body.title,
        category: body.category,
        level: body.level,
        content: body.content,
        isPinned: body.isPinned,
        publishAt: body.publishAt,
        expireAt: body.expireAt,
      },
      {
        name: NOTICE_COMMANDS.CREATE,
        async execute(tx, cmd) {
          const id = newNoticeId();
          try {
            await repo.insertNotice(tx.client, {
              id,
              title: cmd.title,
              category: cmd.category,
              level: cmd.level,
              content: cmd.content,
              isPinned: cmd.isPinned,
              publishAt: cmd.publishAt,
              expireAt: cmd.expireAt,
              createdBy: principal.userId,
            });
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          await tx.audit({
            action: 'notices.create',
            entity: NOTICE_ENTITY,
            entityId: id,
            entityVersion: 1,
            summary: '新建公告草稿',
            detail: { title: cmd.title, category: cmd.category, level: cmd.level, isPinned: cmd.isPinned },
          });
          await tx.outbox({
            eventType: 'notice.created',
            entity: NOTICE_ENTITY,
            entityId: id,
            entityVersion: 1,
            payload: { status: 'draft', category: cmd.category, level: cmd.level, isPinned: cmd.isPinned },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async update(principal: RequestPrincipal, id: string, body: UpdateNoticeBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        noticeId: id,
        expectedVersion: body.expectedVersion,
        title: body.title,
        category: body.category,
        level: body.level,
        content: body.content,
        isPinned: body.isPinned,
        publishAt: body.publishAt,
        expireAt: body.expireAt,
      },
      {
        name: NOTICE_COMMANDS.UPDATE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.NoticeRow>('notices', cmd.noticeId);
          if (!locked) throw notFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status === 'archived') throw invalidTransition('已归档公告为只读，不可编辑');
          const fields = repo.noticeFieldsSet({
            title: cmd.title,
            category: cmd.category,
            level: cmd.level,
            content: cmd.content,
            isPinned: cmd.isPinned,
            publishAt: cmd.publishAt,
            expireAt: cmd.expireAt,
          });
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('notices', cmd.noticeId, locked.version, fields.setSql, fields.params);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          await tx.audit({
            action: 'notices.update',
            entity: NOTICE_ENTITY,
            entityId: cmd.noticeId,
            entityVersion: newVersion,
            summary: '编辑公告',
            detail: { status: locked.status, title: cmd.title, category: cmd.category, level: cmd.level, isPinned: cmd.isPinned },
          });
          await tx.outbox({
            eventType: 'notice.updated',
            entity: NOTICE_ENTITY,
            entityId: cmd.noticeId,
            entityVersion: newVersion,
            payload: { status: locked.status, category: cmd.category, level: cmd.level, isPinned: cmd.isPinned },
          });
          return { id: cmd.noticeId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async publish(principal: RequestPrincipal, id: string, expectedVersion: number, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), noticeId: id, expectedVersion },
      {
        name: NOTICE_COMMANDS.PUBLISH,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.NoticeRow>('notices', cmd.noticeId);
          if (!locked) throw notFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status !== 'draft') throw invalidTransition('仅草稿状态可发布');
          const fields = repo.publishFieldsSet();
          const newVersion = await tx.updateWithVersion('notices', cmd.noticeId, locked.version, fields.setSql, fields.params);
          await tx.audit({
            action: 'notices.publish',
            entity: NOTICE_ENTITY,
            entityId: cmd.noticeId,
            entityVersion: newVersion,
            summary: '发布公告',
            detail: { fromStatus: locked.status, toStatus: 'published' },
          });
          await tx.outbox({
            eventType: 'notice.published',
            entity: NOTICE_ENTITY,
            entityId: cmd.noticeId,
            entityVersion: newVersion,
            payload: { fromStatus: locked.status, toStatus: 'published' },
          });
          return { id: cmd.noticeId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async archive(principal: RequestPrincipal, id: string, expectedVersion: number, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), noticeId: id, expectedVersion },
      {
        name: NOTICE_COMMANDS.ARCHIVE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.NoticeRow>('notices', cmd.noticeId);
          if (!locked) throw notFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status !== 'published') throw invalidTransition('仅已发布公告可归档');
          const fields = repo.archiveFieldsSet();
          const newVersion = await tx.updateWithVersion('notices', cmd.noticeId, locked.version, fields.setSql, fields.params);
          await tx.audit({
            action: 'notices.archive',
            entity: NOTICE_ENTITY,
            entityId: cmd.noticeId,
            entityVersion: newVersion,
            summary: '归档公告',
            detail: { fromStatus: locked.status, toStatus: 'archived' },
          });
          await tx.outbox({
            eventType: 'notice.archived',
            entity: NOTICE_ENTITY,
            entityId: cmd.noticeId,
            entityVersion: newVersion,
            payload: { fromStatus: locked.status, toStatus: 'archived' },
          });
          return { id: cmd.noticeId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  /** 标记已读：幂等（重复已读不改写 read_at；首次已读才写审计/outbox，重复已读不产生新事件）。 */
  async read(principal: RequestPrincipal, id: string, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), noticeId: id },
      {
        name: NOTICE_COMMANDS.READ,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.NoticeRow>('notices', cmd.noticeId);
          if (!locked) throw notFound();
          if (locked.status === 'draft') {
            // 草稿仅 notice:write 持有者可见：非管理员视为不存在（404），管理员为状态机非法转换（422）
            if (!hasPermission(principal, PERMISSIONS.NOTICE_WRITE)) throw notFound();
            throw invalidTransition('草稿公告不可标记已读');
          }
          if (locked.status !== 'published') throw invalidTransition('仅已发布公告可标记已读');
          const firstRead = await repo.markNoticeRead(tx.client, cmd.noticeId, principal.userId);
          if (firstRead) {
            await tx.audit({
              action: 'notices.read',
              entity: NOTICE_ENTITY,
              entityId: cmd.noticeId,
              entityVersion: locked.version,
              summary: '标记公告已读',
              detail: { userId: principal.userId },
            });
            await tx.outbox({
              eventType: 'notice.read',
              entity: NOTICE_ENTITY,
              entityId: cmd.noticeId,
              entityVersion: locked.version,
              payload: { userId: principal.userId },
            });
          }
          return { id: cmd.noticeId, version: locked.version, firstRead };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed, firstRead: res.replayed ? false : (res.result.firstRead ?? false) };
  }
}
