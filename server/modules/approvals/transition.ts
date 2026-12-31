/**
 * 事务内状态机落库（SQL 仍只出现在 repository.ts）：
 * executeTransition（状态机 + 节点角色 + 守卫）→ onPersist：乐观锁更新 approval_applications（version+1）→
 * 同事务写 approval_audit_logs（签批凭证：operator_id + 时间 + 意见）+ audit_logs + outbox_events。
 * 6 类审批共用同一状态机；明细读取按 app.type 分发到对应明细表（0006）。
 */
import type pg from 'pg';
import { executeTransition } from '../../kernel/state-machine.js';
import { AppError, ERROR_CODES, unprocessable } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import {
  approvalWorkflow,
  nodeOfStatus,
  describeGuardFailure,
  APPROVAL_ACTION_LABELS,
  type ApprovalWorkflowCtx,
  type ApprovalWorkflowData,
} from './definitions/workflow.js';
import { APPROVAL_ENTITY } from './constants.js';
import * as repo from './repository.js';
import type { ApplicationRow, DetailsRow } from './repository.js';

export interface TransitionTx {
  readonly client: pg.PoolClient;
  lockById<T extends pg.QueryResultRow = pg.QueryResultRow>(table: string, id: string, idColumn?: string): Promise<T | undefined>;
  updateWithVersion(table: string, id: string, expectedVersion: number, setSql: string, params: unknown[]): Promise<number>;
  audit(input: { action: string; entity: string; entityId: string; entityVersion?: number; summary?: string; detail?: Record<string, unknown> }): Promise<void>;
  outbox(input: { eventType: string; entity: string; entityId: string; entityVersion: number; payload?: Record<string, unknown>; broadcast?: boolean }): Promise<number>;
}

export async function lockApplication(tx: Pick<TransitionTx, 'lockById'>, id: string): Promise<ApplicationRow> {
  const locked = await tx.lockById<ApplicationRow>('approval_applications', id);
  if (!locked) throw new AppError(ERROR_CODES.APPROVAL_NOT_FOUND, HTTP_STATUS.notFound, '审批申请不存在');
  return locked;
}

export async function requireDetails(tx: { client: pg.PoolClient }, id: string, type: string): Promise<DetailsRow> {
  const details = await repo.findDetailsByApplicationId(tx.client, id, type);
  if (!details) throw new AppError(ERROR_CODES.APPROVAL_NOT_FOUND, HTTP_STATUS.notFound, '审批明细不存在');
  return details;
}

export interface RunTransitionInput {
  readonly app: ApplicationRow;
  readonly wfData: ApprovalWorkflowData;
  readonly action: 'submit' | 'approve' | 'reject' | 'archive';
  readonly actor: { readonly id: string; readonly role: string };
  readonly operatorName: string;
  readonly expectedVersion: number;
  readonly ctx: ApprovalWorkflowCtx;
}

/** 状态机转换 → 乐观锁落库 → 同事务写 approval_audit_logs + audit_logs + outbox_events；返回新 version。 */
export async function runTransition(tx: TransitionTx, input: RunTransitionInput): Promise<number> {
  const { app, wfData, action, actor, operatorName, expectedVersion, ctx } = input;
  let newVersion = expectedVersion;
  let toStatus = app.status;
  const result = await executeTransition<ApprovalWorkflowCtx, ApprovalWorkflowData>({
    machine: approvalWorkflow,
    current: app.status,
    action,
    actor,
    ctx,
    data: wfData,
    async onPersist(to) {
      toStatus = to;
      const statusSet = repo.statusSetSql({
        status: to,
        currentNode: nodeOfStatus(to),
        touchSubmittedAt: to === 'pending_dept',
        touchDecidedAt: to === 'approved' || to === 'rejected',
        touchArchivedAt: to === 'archived',
      });
      newVersion = await tx.updateWithVersion('approval_applications', app.id, expectedVersion, statusSet.setSql, statusSet.params);
    },
  }).catch((err: unknown): never => {
    // 仅转换 approvals 的守卫失败文案（kernel 通用语义不变）；API 与 SSR 均经此处，同时生效。
    if (err instanceof AppError && err.code === ERROR_CODES.STATE_GUARD_FAILED) {
      const message = describeGuardFailure({
        type: app.type,
        action,
        actorId: actor.id,
        applicantId: app.applicant_id,
        data: wfData,
        comment: ctx.comment,
      });
      if (message) throw unprocessable(ERROR_CODES.STATE_GUARD_FAILED, message, err.details);
    }
    throw err;
  });
  const comment = (ctx.comment ?? '').trim();
  await repo.insertApprovalAudit(tx.client, {
    applicationId: app.id,
    applicationVersion: newVersion,
    action,
    fromStatus: result.from,
    toStatus: result.to,
    node: action === 'submit' || action === 'archive' ? null : app.current_node,
    operatorId: actor.id,
    operatorRole: actor.role,
    operatorName,
    comment,
  });
  await tx.audit({
    action: `approvals.${action}`,
    entity: APPROVAL_ENTITY,
    entityId: app.id,
    entityVersion: newVersion,
    summary: `审批${APPROVAL_ACTION_LABELS[action] ?? action}`,
    detail: { from: result.from, to: result.to, node: app.current_node, type: app.type },
  });
  await tx.outbox({
    eventType: eventTypeFor(toStatus),
    entity: APPROVAL_ENTITY,
    entityId: app.id,
    entityVersion: newVersion,
    payload: { from: result.from, to: result.to, node: app.current_node, type: app.type },
  });
  return newVersion;
}

function eventTypeFor(to: string): string {
  if (to === 'pending_dept') return 'approval.submitted';
  if (to === 'approved') return 'approval.approved';
  if (to === 'rejected') return 'approval.rejected';
  if (to === 'archived') return 'approval.archived';
  return 'approval.node_approved';
}
