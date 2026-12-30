/**
 * attachments 写命令（全部走 kernel/command 的 runCommand：事务 + 行锁 + version 乐观锁 + 幂等键 + 审计/outbox 同事务）：
 * - register：登记附件元数据（storage_key 由服务端按 ATT-id + 内容哈希/文件名生成；sha256 可空）；
 * - delete：软删附件（status=deleted，仅上传者或 admin；对不存在/已删除返回 404 ATTACHMENT_NOT_FOUND）。
 */
import { randomUUID } from 'node:crypto';
import { runCommand } from '../../kernel/command.js';
import { AppError, ERROR_CODES, conflict, isUniqueViolation } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import { buildStorageKey } from '../../shared/attachment-validation.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { ATTACHMENT_COMMANDS, ATTACHMENT_ENTITY, ATTACHMENT_ID_PREFIX } from './constants.js';
import * as repo from './repository.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';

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

export function newAttachmentId(): string {
  return `${ATTACHMENT_ID_PREFIX}${randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

function notFound(): AppError {
  return new AppError(ERROR_CODES.ATTACHMENT_NOT_FOUND, HTTP_STATUS.notFound, '附件不存在');
}

function isCheckViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23514';
}

export interface RegisterAttachmentInput {
  readonly ownerType: string;
  readonly ownerId: string;
  readonly filename: string;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly sha256: string | null;
}

export interface RegisterAttachmentResult extends CommandResultRef {
  readonly storageKey: string;
}

/** 命令执行器：构造时只保存依赖工厂（延迟到请求时访问 pool，单测不传 pool 也能装配）。 */
export class AttachmentCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  private get runDeps(): CommandDeps {
    return this.deps();
  }

  async register(principal: RequestPrincipal, input: RegisterAttachmentInput, reqCtx: RequestCtx): Promise<RegisterAttachmentResult> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        ownerType: input.ownerType,
        ownerId: input.ownerId,
        filename: input.filename,
        contentType: input.contentType,
        sizeBytes: input.sizeBytes,
        sha256: input.sha256,
      },
      {
        name: ATTACHMENT_COMMANDS.REGISTER,
        async execute(tx, cmd) {
          const id = newAttachmentId();
          const storageKey = buildStorageKey(id, cmd.sha256 ?? id, cmd.filename);
          try {
            await repo.insertAttachment(tx.client, {
              id,
              ownerType: cmd.ownerType,
              ownerId: cmd.ownerId,
              filename: cmd.filename,
              contentType: cmd.contentType,
              sizeBytes: cmd.sizeBytes,
              storageKey,
              sha256: cmd.sha256,
              uploadedBy: principal.userId,
            });
          } catch (err) {
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '附件存储键已存在', { storageKey });
            if (isCheckViolation(err)) throw new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, '附件数据不满足约束条件');
            throw err;
          }
          await tx.audit({
            action: 'attachments.create',
            entity: ATTACHMENT_ENTITY,
            entityId: id,
            entityVersion: 1,
            summary: '上传附件',
            detail: { ownerType: cmd.ownerType, ownerId: cmd.ownerId, filename: cmd.filename, contentType: cmd.contentType, sizeBytes: cmd.sizeBytes },
          });
          await tx.outbox({
            eventType: 'attachment.created',
            entity: ATTACHMENT_ENTITY,
            entityId: id,
            entityVersion: 1,
            payload: { ownerType: cmd.ownerType, ownerId: cmd.ownerId, contentType: cmd.contentType, sizeBytes: cmd.sizeBytes },
          });
          return { id, version: 1, storageKey };
        },
      },
    );
    return { id: res.result.id, version: res.result.version, storageKey: res.result.storageKey, replayed: res.replayed };
  }

  async remove(principal: RequestPrincipal, id: string, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), attachmentId: id },
      {
        name: ATTACHMENT_COMMANDS.DELETE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.AttachmentRow>('attachments', cmd.attachmentId);
          if (!locked || locked.status !== 'active') throw notFound();
          if (locked.uploaded_by !== principal.userId && principal.role !== 'admin') {
            throw new AppError(ERROR_CODES.FORBIDDEN, HTTP_STATUS.forbidden, '仅上传者或管理员可删除附件');
          }
          const newVersion = await tx.updateWithVersion('attachments', cmd.attachmentId, locked.version, `status = 'deleted'`, []);
          await tx.audit({
            action: 'attachments.delete',
            entity: ATTACHMENT_ENTITY,
            entityId: cmd.attachmentId,
            entityVersion: newVersion,
            summary: '删除附件（软删）',
            detail: { ownerType: locked.owner_type, ownerId: locked.owner_id, filename: locked.filename },
          });
          await tx.outbox({
            eventType: 'attachment.deleted',
            entity: ATTACHMENT_ENTITY,
            entityId: cmd.attachmentId,
            entityVersion: newVersion,
            payload: { ownerType: locked.owner_type, ownerId: locked.owner_id },
          });
          return { id: cmd.attachmentId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed, version: res.result.version };
  }
}
