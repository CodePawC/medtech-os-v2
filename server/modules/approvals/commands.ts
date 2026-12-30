/**
 * 审批写命令（全部走 kernel/command 的 runCommand：事务 + SELECT ... FOR UPDATE 行锁 + version 乐观锁 +
 * 幂等键 + 审计/outbox 同事务）。SQL 只出现在 repository.ts。
 * S3-c：按 body.type 分派到 6 类明细表与归一化函数；状态机/守卫数据统一由 definitions.buildGuardData 生成。
 */
import type pg from 'pg';
import { randomUUID } from 'node:crypto';
import { runCommand } from '../../kernel/command.js';
import { AppError, ERROR_CODES, conflict, isUniqueViolation, unprocessable } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { normalizeApproval, requireApprovalDefinition, type ApprovalType, type CreateApprovalBody, type UpdateApprovalBody } from './definitions/index.js';
import type { ApprovalWorkflowData } from './definitions/workflow.js';
import { APPROVAL_COMMANDS, APPROVAL_ENTITY } from './constants.js';
import * as repo from './repository.js';
import type { ApplicationRow } from './repository.js';
import { buildWorkflowData } from './view-model.js';
import { lockApplication, requireDetails, runTransition } from './transition.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { AttachBody, DecisionBody } from './schema.js';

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

function newApprovalId(): string {
  return `APR-${randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

function newAttachmentId(): string {
  return `ATT-${randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

function asValidationError(err: unknown): AppError {
  const message = err instanceof Error ? err.message : '参数校验失败';
  return new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, message);
}

function normalize(raw: { type: string; title: string; department: string; urgency: string; summary: string; details: unknown }) {
  try {
    return normalizeApproval(raw.type as ApprovalType, {
      title: raw.title,
      department: raw.department,
      urgency: raw.urgency as 'normal' | 'urgent' | 'critical',
      summary: raw.summary,
      details: raw.details,
    });
  } catch (err) {
    throw asValidationError(err);
  }
}

/** 命令执行器：构造时只保存依赖工厂（延迟到请求时访问 pool，单测不传 pool 也能装配）。 */
export class ApprovalCommands {
  private readonly deps: () => CommandDeps;
  private readonly storageConfigured: () => boolean;

  constructor(deps: () => CommandDeps, storageConfigured: () => boolean) {
    this.deps = deps;
    this.storageConfigured = storageConfigured;
  }

  private get runDeps(): CommandDeps {
    return this.deps();
  }

  async create(principal: RequestPrincipal, body: CreateApprovalBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const normalized = normalize(body);
    const type = normalized.type;
    const input = normalized;
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        operatorName: principal.displayName,
        type,
        title: input.title,
        department: input.department,
        urgency: input.urgency,
        summary: input.summary,
        details: input.details,
        submit: body.submit,
      },
      {
        name: APPROVAL_COMMANDS.CREATE,
        async execute(tx, cmd) {
          const id = newApprovalId();
          await repo.insertApplication(tx.client, {
            id,
            type,
            title: cmd.title,
            applicantId: principal.userId,
            department: cmd.department,
            urgency: cmd.urgency,
            summary: cmd.summary,
          });
          await repo.insertDetails(tx.client, type, id, cmd.details);
          await repo.insertApprovalAudit(tx.client, {
            applicationId: id,
            applicationVersion: 1,
            action: 'create',
            fromStatus: null,
            toStatus: 'draft',
            node: null,
            operatorId: principal.userId,
            operatorRole: principal.role,
            operatorName: cmd.operatorName,
            comment: '',
          });
          await tx.audit({ action: 'approvals.create', entity: APPROVAL_ENTITY, entityId: id, entityVersion: 1, summary: '发起审批申请', detail: { type, status: 'draft' } });
          await tx.outbox({ eventType: 'approval.created', entity: APPROVAL_ENTITY, entityId: id, entityVersion: 1, payload: { type, status: 'draft' } });
          let version = 1;
          if (cmd.submit) {
            const guard = requireApprovalDefinition(type).buildGuardData({ ...input.details, applicantId: principal.userId });
            const wfData: ApprovalWorkflowData = {
              applicantId: principal.userId,
              amountCents: guard.amountCents,
              unitPriceCents: type === 'procurement_increase' ? guard.amountCents : undefined,
              justification: guard.justification,
              extraOk: guard.extraOk,
              comment: '',
            };
            const appRow = { id, status: 'draft', type, applicant_id: principal.userId, current_node: null, version: 1 } as ApplicationRow;
            version = await runTransition(tx, {
              app: appRow,
              wfData,
              action: 'submit',
              actor: { id: principal.userId, role: principal.role },
              operatorName: cmd.operatorName,
              expectedVersion: 1,
              ctx: { comment: '' },
            });
          }
          return { id, version };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async updateDraft(principal: RequestPrincipal, id: string, body: UpdateApprovalBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const normalized = normalize(body);
    const input = normalized;
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        operatorName: principal.displayName,
        approvalId: id,
        expectedVersion: body.expectedVersion,
        title: input.title,
        department: input.department,
        urgency: input.urgency,
        summary: input.summary,
        details: input.details,
      },
      {
        name: APPROVAL_COMMANDS.UPDATE,
        async execute(tx, cmd) {
          const locked = await lockApplication(tx, cmd.approvalId);
          if (locked.applicant_id !== principal.userId) throw new AppError(ERROR_CODES.FORBIDDEN, HTTP_STATUS.forbidden, '仅申请人可修改草稿');
          if (locked.status !== 'draft') throw unprocessable(ERROR_CODES.STATE_INVALID_TRANSITION, '仅草稿状态可修改');
          if (locked.version !== cmd.expectedVersion) throw conflict(ERROR_CODES.VERSION_CONFLICT, '版本冲突，请刷新后重试', { expectedVersion: cmd.expectedVersion });
          const fields = repo.applicationFieldsSet({ title: cmd.title, department: cmd.department, urgency: cmd.urgency, summary: cmd.summary });
          const newVersion = await tx.updateWithVersion('approval_applications', cmd.approvalId, locked.version, fields.setSql, fields.params);
          await repo.updateDetails(tx.client, locked.type, cmd.approvalId, cmd.details);
          await repo.insertApprovalAudit(tx.client, {
            applicationId: cmd.approvalId,
            applicationVersion: newVersion,
            action: 'update',
            fromStatus: 'draft',
            toStatus: 'draft',
            node: null,
            operatorId: principal.userId,
            operatorRole: principal.role,
            operatorName: cmd.operatorName,
            comment: '',
          });
          await tx.audit({ action: 'approvals.update', entity: APPROVAL_ENTITY, entityId: cmd.approvalId, entityVersion: newVersion, summary: '修改草稿', detail: { type: locked.type } });
          await tx.outbox({ eventType: 'approval.updated', entity: APPROVAL_ENTITY, entityId: cmd.approvalId, entityVersion: newVersion, payload: { status: 'draft', type: locked.type } });
          return { id: cmd.approvalId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async submit(principal: RequestPrincipal, id: string, expectedVersion: number, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), operatorName: principal.displayName, approvalId: id, expectedVersion },
      {
        name: APPROVAL_COMMANDS.SUBMIT,
        async execute(tx, cmd) {
          const locked = await lockApplication(tx, cmd.approvalId);
          if (locked.version !== cmd.expectedVersion) throw conflict(ERROR_CODES.VERSION_CONFLICT, '版本冲突，请刷新后重试', { expectedVersion: cmd.expectedVersion });
          const details = await requireDetails(tx, cmd.approvalId, locked.type);
          const version = await runTransition(tx, {
            app: locked,
            wfData: buildWorkflowData(locked, details),
            action: 'submit',
            actor: { id: principal.userId, role: principal.role },
            operatorName: cmd.operatorName,
            expectedVersion: locked.version,
            ctx: { comment: '' },
          });
          return { id: cmd.approvalId, version };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async decide(principal: RequestPrincipal, id: string, body: DecisionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        operatorName: principal.displayName,
        approvalId: id,
        expectedVersion: body.expectedVersion,
        action: body.action,
        comment: body.comment,
      },
      {
        name: APPROVAL_COMMANDS.DECIDE,
        async execute(tx, cmd) {
          const locked = await lockApplication(tx, cmd.approvalId);
          if (locked.version !== cmd.expectedVersion) throw conflict(ERROR_CODES.VERSION_CONFLICT, '版本冲突，请刷新后重试', { expectedVersion: cmd.expectedVersion });
          const details = await requireDetails(tx, cmd.approvalId, locked.type);
          const version = await runTransition(tx, {
            app: locked,
            wfData: buildWorkflowData(locked, details, cmd.comment),
            action: cmd.action,
            actor: { id: principal.userId, role: principal.role },
            operatorName: cmd.operatorName,
            expectedVersion: locked.version,
            ctx: { comment: cmd.comment },
          });
          return { id: cmd.approvalId, version };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async archive(principal: RequestPrincipal, id: string, expectedVersion: number, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), operatorName: principal.displayName, approvalId: id, expectedVersion },
      {
        name: APPROVAL_COMMANDS.ARCHIVE,
        async execute(tx, cmd) {
          const locked = await lockApplication(tx, cmd.approvalId);
          if (locked.version !== cmd.expectedVersion) throw conflict(ERROR_CODES.VERSION_CONFLICT, '版本冲突，请刷新后重试', { expectedVersion: cmd.expectedVersion });
          const details = await requireDetails(tx, cmd.approvalId, locked.type);
          const version = await runTransition(tx, {
            app: locked,
            wfData: buildWorkflowData(locked, details),
            action: 'archive',
            actor: { id: principal.userId, role: principal.role },
            operatorName: cmd.operatorName,
            expectedVersion: locked.version,
            ctx: { comment: '' },
          });
          return { id: cmd.approvalId, version };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  /** 添加附件元数据（文件体由 MinIO 预签名直传；仅登记关系行 + 审计/outbox 同事务）。 */
  async attach(principal: RequestPrincipal, id: string, body: AttachBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        operatorName: principal.displayName,
        approvalId: id,
        category: body.category,
        fileName: body.fileName,
        contentType: body.contentType,
        sizeBytes: body.sizeBytes,
        objectKey: body.objectKey,
      },
      {
        name: APPROVAL_COMMANDS.ATTACH,
        async execute(tx, cmd) {
          const locked = await lockApplication(tx, cmd.approvalId);
          if (locked.status === 'archived') throw unprocessable(ERROR_CODES.STATE_INVALID_TRANSITION, '已归档申请只读');
          if (locked.applicant_id !== principal.userId && principal.role !== 'admin') {
            throw new AppError(ERROR_CODES.FORBIDDEN, HTTP_STATUS.forbidden, '仅申请人或管理员可添加附件');
          }
          const attachmentId = newAttachmentId();
          try {
            await repo.insertAttachment(tx.client, {
              id: attachmentId,
              applicationId: cmd.approvalId,
              category: cmd.category,
              fileName: cmd.fileName,
              contentType: cmd.contentType,
              sizeBytes: cmd.sizeBytes,
              objectKey: cmd.objectKey,
              uploadedBy: principal.userId,
            });
          } catch (err) {
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '附件对象键已存在', { objectKey: cmd.objectKey });
            throw err;
          }
          await tx.audit({
            action: 'approvals.attachment_added',
            entity: APPROVAL_ENTITY,
            entityId: cmd.approvalId,
            entityVersion: locked.version,
            summary: '添加审批附件',
            detail: { attachmentId, category: cmd.category, contentType: cmd.contentType, sizeBytes: cmd.sizeBytes },
          });
          await tx.outbox({ eventType: 'approval.attachment_added', entity: APPROVAL_ENTITY, entityId: cmd.approvalId, entityVersion: locked.version, payload: { attachmentId } });
          return { id: cmd.approvalId, version: locked.version, attachmentId };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed, attachmentId: res.result.attachmentId };
  }

  /** 暴露存储可用性给调用方（保留给未来直传签名用）。 */
  get storage(): boolean {
    return this.storageConfigured();
  }
}

export type { pg };
