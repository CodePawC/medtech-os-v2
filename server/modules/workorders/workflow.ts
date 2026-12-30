/**
 * workorders 状态流转命令（接单/到场/完工/临床验收/关闭/取消）：由 WorkorderCommands 委托调用。
 * 全部走 runCommand：事务 + 行锁 + version 乐观锁 + 幂等键 + 审计/outbox/历史同事务。
 */
import { runCommand } from '../../kernel/command.js';
import { AppError, ERROR_CODES, conflict, unprocessable } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { WORKORDER_COMMANDS, WORKORDER_ENTITY } from './constants.js';
import * as repo from './repository.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { CancelWorkorderBody, ClinicalAcceptWorkorderBody, CompleteWorkorderBody } from './schema.js';

interface BaseCtx {
  readonly actor: { readonly id: string; readonly role: string };
  readonly requestId?: string;
  readonly ip?: string;
  readonly idempotencyKey?: string;
}

export function baseCtx(principal: RequestPrincipal, reqCtx: RequestCtx): BaseCtx {
  return {
    actor: { id: principal.userId, role: principal.role },
    requestId: reqCtx.requestId,
    ip: reqCtx.ip,
    idempotencyKey: reqCtx.idempotencyKey,
  };
}

export function notFound(): AppError {
  return new AppError(ERROR_CODES.WORKORDER_NOT_FOUND, HTTP_STATUS.notFound, '工单不存在');
}

export function versionConflict(expectedVersion: number): AppError {
  return conflict(ERROR_CODES.VERSION_CONFLICT, '版本冲突，请刷新后重试', { expectedVersion });
}

export function invalidTransition(message: string): AppError {
  return unprocessable(ERROR_CODES.STATE_INVALID_TRANSITION, message);
}

interface TransitionSpec {
  readonly command: string;
  readonly action: string;
  readonly event: string;
  readonly from: string;
  readonly to: string;
  readonly summary: string;
  readonly invalidMessage: string;
  readonly fields: { setSql: string; params: unknown[] };
  readonly comment?: string;
  readonly detail?: Record<string, unknown>;
}

export async function runTransition(
  deps: () => CommandDeps,
  principal: RequestPrincipal,
  id: string,
  expectedVersion: number,
  reqCtx: RequestCtx,
  t: TransitionSpec,
): Promise<CommandResultRef> {
  const res = await runCommand(
    deps(),
    { ...baseCtx(principal, reqCtx), workorderId: id, expectedVersion, note: t.comment ?? '' },
    {
      name: t.command,
      async execute(tx, cmd) {
        const locked = await tx.lockById<repo.WorkorderRow>('workorders', cmd.workorderId);
        if (!locked) throw notFound();
        if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
        if (locked.status !== t.from) throw invalidTransition(t.invalidMessage);
        const newVersion = await tx.updateWithVersion('workorders', cmd.workorderId, locked.version, t.fields.setSql, t.fields.params);
        await repo.insertWorkorderHistory(tx.client, {
          workorderId: cmd.workorderId,
          workorderVersion: newVersion,
          action: t.action,
          fromStatus: locked.status,
          toStatus: t.to,
          operatorId: principal.userId,
          operatorName: principal.displayName,
          comment: t.comment ?? '',
        });
        await tx.audit({
          action: t.command,
          entity: WORKORDER_ENTITY,
          entityId: cmd.workorderId,
          entityVersion: newVersion,
          summary: t.summary,
          detail: { fromStatus: locked.status, toStatus: t.to, ...(t.detail ?? {}) },
        });
        await tx.outbox({
          eventType: t.event,
          entity: WORKORDER_ENTITY,
          entityId: cmd.workorderId,
          entityVersion: newVersion,
          payload: { fromStatus: locked.status, toStatus: t.to, ...(t.detail ?? {}) },
        });
        return { id: cmd.workorderId, version: newVersion };
      },
    },
  );
  return { id: res.result.id, replayed: res.replayed };
}

export function accept(deps: () => CommandDeps, principal: RequestPrincipal, id: string, expectedVersion: number, reqCtx: RequestCtx): Promise<CommandResultRef> {
  return runTransition(deps, principal, id, expectedVersion, reqCtx, {
    command: WORKORDER_COMMANDS.ACCEPT,
    action: 'accept',
    event: 'workorder.accepted',
    from: 'dispatched',
    to: 'accepted',
    summary: '接单',
    invalidMessage: '仅已派工工单可接单',
    fields: repo.acceptFieldsSet(),
  });
}

export function arrive(deps: () => CommandDeps, principal: RequestPrincipal, id: string, expectedVersion: number, reqCtx: RequestCtx): Promise<CommandResultRef> {
  return runTransition(deps, principal, id, expectedVersion, reqCtx, {
    command: WORKORDER_COMMANDS.ARRIVE,
    action: 'arrive',
    event: 'workorder.arrived',
    from: 'accepted',
    to: 'arrived',
    summary: '到场',
    invalidMessage: '仅已接单工单可到场',
    fields: repo.arriveFieldsSet(),
  });
}

export function complete(deps: () => CommandDeps, principal: RequestPrincipal, id: string, body: CompleteWorkorderBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
  return runTransition(deps, principal, id, body.expectedVersion, reqCtx, {
    command: WORKORDER_COMMANDS.COMPLETE,
    action: 'complete',
    event: 'workorder.completed',
    from: 'arrived',
    to: 'completed',
    summary: '完工',
    invalidMessage: '仅已到场工单可完工',
    fields: repo.completeFieldsSet({ completionNote: body.completionNote }),
    comment: body.completionNote,
    detail: { completionNote: body.completionNote },
  });
}

export function clinicalAccept(deps: () => CommandDeps, principal: RequestPrincipal, id: string, body: ClinicalAcceptWorkorderBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
  return runTransition(deps, principal, id, body.expectedVersion, reqCtx, {
    command: WORKORDER_COMMANDS.CLINICAL_ACCEPT,
    action: 'clinical_accept',
    event: 'workorder.clinically_accepted',
    from: 'completed',
    to: 'clinically_accepted',
    summary: '临床验收',
    invalidMessage: '仅已完工工单可临床验收',
    fields: repo.clinicalAcceptFieldsSet({ clinicalNote: body.clinicalNote }),
    comment: body.clinicalNote,
    detail: { clinicalNote: body.clinicalNote },
  });
}

export function close(deps: () => CommandDeps, principal: RequestPrincipal, id: string, expectedVersion: number, reqCtx: RequestCtx): Promise<CommandResultRef> {
  return runTransition(deps, principal, id, expectedVersion, reqCtx, {
    command: WORKORDER_COMMANDS.CLOSE,
    action: 'close',
    event: 'workorder.closed',
    from: 'clinically_accepted',
    to: 'closed',
    summary: '关闭工单',
    invalidMessage: '仅临床已验收工单可关闭',
    fields: repo.closeFieldsSet(),
  });
}

export async function cancel(deps: () => CommandDeps, principal: RequestPrincipal, id: string, body: CancelWorkorderBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
  const res = await runCommand(
    deps(),
    { ...baseCtx(principal, reqCtx), workorderId: id, expectedVersion: body.expectedVersion, cancelReason: body.cancelReason },
    {
      name: WORKORDER_COMMANDS.CANCEL,
      async execute(tx, cmd) {
        const locked = await tx.lockById<repo.WorkorderRow>('workorders', cmd.workorderId);
        if (!locked) throw notFound();
        if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
        if (!['pending_dispatch', 'dispatched', 'accepted', 'arrived'].includes(locked.status)) {
          throw invalidTransition('当前状态不可取消工单');
        }
        const fields = repo.cancelFieldsSet({ cancelReason: cmd.cancelReason });
        const newVersion = await tx.updateWithVersion('workorders', cmd.workorderId, locked.version, fields.setSql, fields.params);
        await repo.insertWorkorderHistory(tx.client, {
          workorderId: cmd.workorderId,
          workorderVersion: newVersion,
          action: 'cancel',
          fromStatus: locked.status,
          toStatus: 'cancelled',
          operatorId: principal.userId,
          operatorName: principal.displayName,
          comment: cmd.cancelReason,
        });
        await tx.audit({
          action: 'workorders.cancel',
          entity: WORKORDER_ENTITY,
          entityId: cmd.workorderId,
          entityVersion: newVersion,
          summary: '取消工单',
          detail: { fromStatus: locked.status, toStatus: 'cancelled', cancelReason: cmd.cancelReason },
        });
        await tx.outbox({
          eventType: 'workorder.cancelled',
          entity: WORKORDER_ENTITY,
          entityId: cmd.workorderId,
          entityVersion: newVersion,
          payload: { fromStatus: locked.status, toStatus: 'cancelled', cancelReason: cmd.cancelReason },
        });
        return { id: cmd.workorderId, version: newVersion };
      },
    },
  );
  return { id: res.result.id, replayed: res.replayed };
}
