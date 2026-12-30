/**
 * inspections 状态流转命令（任务开始/完成/取消；风险待办开始处理/登记整改/验证/关闭）：由 InspectionsCommands 委托调用。
 * 全部走 runCommand：事务 + 行锁 + version 乐观锁 + 幂等键 + 审计/outbox/流转日志同事务。
 * 状态机：任务 pending → in_progress → completed；pending/in_progress → cancelled。
 *   风险 open → processing → rectified → verified → closed；open/processing 可直接 rectified。
 */
import { runCommand } from '../../kernel/command.js';
import { AppError, ERROR_CODES, conflict, unprocessable } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  INSPECTION_COMMANDS,
  INSPECTION_PLAN_ENTITY,
  INSPECTION_RISK_ENTITY,
  INSPECTION_TASK_ENTITY,
} from './constants.js';
import * as repo from './repository.js';
import * as riskRepo from './risk-repository.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { CompleteTaskBody, RiskActionBody, RectifyRiskBody } from './schema.js';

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

export function planNotFound(): AppError {
  return new AppError(ERROR_CODES.INSPECTION_PLAN_NOT_FOUND, HTTP_STATUS.notFound, '巡检计划不存在');
}

export function taskNotFound(): AppError {
  return new AppError(ERROR_CODES.INSPECTION_TASK_NOT_FOUND, HTTP_STATUS.notFound, '巡检任务不存在');
}

export function riskNotFound(): AppError {
  return new AppError(ERROR_CODES.INSPECTION_RISK_NOT_FOUND, HTTP_STATUS.notFound, '风险待办不存在');
}

export function versionConflict(expectedVersion: number): AppError {
  return conflict(ERROR_CODES.VERSION_CONFLICT, '版本冲突，请刷新后重试', { expectedVersion });
}

export function invalidTransition(message: string): AppError {
  return unprocessable(ERROR_CODES.STATE_INVALID_TRANSITION, message);
}

export function validationError(message: string, field?: string): AppError {
  return unprocessable(ERROR_CODES.VALIDATION_ERROR, message, field ? { field } : undefined);
}

// ---------------- 巡检任务 ----------------

interface TaskTransitionSpec {
  readonly command: string;
  readonly action: string;
  readonly event: string;
  readonly from: readonly string[];
  readonly to: string;
  readonly summary: string;
  readonly invalidMessage: string;
  readonly fields: { setSql: string; params: unknown[] };
  readonly comment?: string;
  readonly detail?: Record<string, unknown>;
}

async function runTaskTransition(
  deps: () => CommandDeps,
  principal: RequestPrincipal,
  id: string,
  expectedVersion: number,
  reqCtx: RequestCtx,
  t: TaskTransitionSpec,
): Promise<CommandResultRef> {
  const res = await runCommand(
    deps(),
    { ...baseCtx(principal, reqCtx), taskId: id, expectedVersion, note: t.comment ?? '' },
    {
      name: t.command,
      async execute(tx, cmd) {
        const locked = await tx.lockById<repo.TaskRow>('inspection_tasks', cmd.taskId);
        if (!locked) throw taskNotFound();
        if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
        if (!t.from.includes(locked.status)) throw invalidTransition(t.invalidMessage);
        const newVersion = await tx.updateWithVersion('inspection_tasks', cmd.taskId, locked.version, t.fields.setSql, t.fields.params);
        await tx.audit({
          action: t.command,
          entity: INSPECTION_TASK_ENTITY,
          entityId: cmd.taskId,
          entityVersion: newVersion,
          summary: t.summary,
          detail: { fromStatus: locked.status, toStatus: t.to, ...(t.detail ?? {}) },
        });
        await tx.outbox({
          eventType: t.event,
          entity: INSPECTION_TASK_ENTITY,
          entityId: cmd.taskId,
          entityVersion: newVersion,
          payload: { fromStatus: locked.status, toStatus: t.to, ...(t.detail ?? {}) },
        });
        return { id: cmd.taskId, version: newVersion };
      },
    },
  );
  return { id: res.result.id, replayed: res.replayed };
}

export function startTask(deps: () => CommandDeps, principal: RequestPrincipal, id: string, expectedVersion: number, reqCtx: RequestCtx): Promise<CommandResultRef> {
  return runTaskTransition(deps, principal, id, expectedVersion, reqCtx, {
    command: INSPECTION_COMMANDS.TASK_START,
    action: 'start',
    event: 'inspection_task.started',
    from: ['pending'],
    to: 'in_progress',
    summary: '开始巡检',
    invalidMessage: '仅待执行巡检任务可开始',
    fields: repo.taskStartFieldsSet(),
  });
}

export async function completeTask(
  deps: () => CommandDeps,
  principal: RequestPrincipal,
  id: string,
  body: CompleteTaskBody,
  reqCtx: RequestCtx,
): Promise<CommandResultRef> {
  const res = await runCommand(
    deps(),
    {
      ...baseCtx(principal, reqCtx),
      taskId: id,
      expectedVersion: body.expectedVersion,
      summary: body.summary,
      items: body.items.map((it) => ({ seq: it.seq, result: it.result, note: it.note })),
    },
    {
      name: INSPECTION_COMMANDS.TASK_COMPLETE,
      async execute(tx, cmd) {
        const locked = await tx.lockById<repo.TaskRow>('inspection_tasks', cmd.taskId);
        if (!locked) throw taskNotFound();
        if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
        if (locked.status !== 'in_progress') throw invalidTransition('仅执行中巡检任务可完成');
        const taskItems = await repo.listTaskItems(tx.client, cmd.taskId);
        const inputBySeq = new Map(cmd.items.map((it) => [it.seq, it]));
        for (const ti of taskItems) {
          const input = inputBySeq.get(ti.seq);
          if (!input) throw validationError(`巡检项 #${ti.seq} 缺少检查结果`, 'items');
          if (ti.required_item && input.result === 'na') throw validationError(`必检项「${ti.label}」不可标记为不适用`, 'items');
        }
        const seqSet = new Set(taskItems.map((ti) => ti.seq));
        for (const it of cmd.items) {
          if (!seqSet.has(it.seq)) throw validationError(`巡检项 #${it.seq} 不存在`, 'items');
        }
        const changed = await repo.updateTaskItemResults(tx.client, cmd.taskId, cmd.items);
        if (changed !== taskItems.length) throw validationError('巡检项结果未完整保存', 'items');
        const abnormalCount = cmd.items.filter((it) => it.result === 'abnormal').length;
        const fields = repo.taskCompleteFieldsSet(cmd.summary);
        const newVersion = await tx.updateWithVersion('inspection_tasks', cmd.taskId, locked.version, fields.setSql, fields.params);
        await tx.audit({
          action: INSPECTION_COMMANDS.TASK_COMPLETE,
          entity: INSPECTION_TASK_ENTITY,
          entityId: cmd.taskId,
          entityVersion: newVersion,
          summary: '完成巡检',
          detail: { fromStatus: locked.status, toStatus: 'completed', abnormalCount, summary: cmd.summary },
        });
        await tx.outbox({
          eventType: 'inspection_task.completed',
          entity: INSPECTION_TASK_ENTITY,
          entityId: cmd.taskId,
          entityVersion: newVersion,
          payload: { fromStatus: locked.status, toStatus: 'completed', abnormalCount },
        });
        return { id: cmd.taskId, version: newVersion };
      },
    },
  );
  return { id: res.result.id, replayed: res.replayed };
}

export function cancelTask(
  deps: () => CommandDeps,
  principal: RequestPrincipal,
  id: string,
  body: { expectedVersion: number; cancelReason: string },
  reqCtx: RequestCtx,
): Promise<CommandResultRef> {
  return runTaskTransition(deps, principal, id, body.expectedVersion, reqCtx, {
    command: INSPECTION_COMMANDS.TASK_CANCEL,
    action: 'cancel',
    event: 'inspection_task.cancelled',
    from: ['pending', 'in_progress'],
    to: 'cancelled',
    summary: '取消巡检任务',
    invalidMessage: '当前状态不可取消巡检任务',
    fields: repo.taskCancelFieldsSet(body.cancelReason),
    comment: body.cancelReason,
    detail: { cancelReason: body.cancelReason },
  });
}

// ---------------- 风险待办 ----------------

interface RiskTransitionSpec {
  readonly command: string;
  readonly action: string;
  readonly event: string;
  readonly from: readonly string[];
  readonly to: string;
  readonly summary: string;
  readonly invalidMessage: string;
  readonly fields: { setSql: string; params: unknown[] };
  readonly comment: string;
  readonly detail?: Record<string, unknown>;
}

async function runRiskTransition(
  deps: () => CommandDeps,
  principal: RequestPrincipal,
  id: string,
  expectedVersion: number,
  reqCtx: RequestCtx,
  t: RiskTransitionSpec,
): Promise<CommandResultRef> {
  const res = await runCommand(
    deps(),
    { ...baseCtx(principal, reqCtx), riskId: id, expectedVersion, note: t.comment },
    {
      name: t.command,
      async execute(tx, cmd) {
        const locked = await tx.lockById<riskRepo.RiskRow>('inspection_risks', cmd.riskId);
        if (!locked) throw riskNotFound();
        if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
        if (!t.from.includes(locked.status)) throw invalidTransition(t.invalidMessage);
        const newVersion = await tx.updateWithVersion('inspection_risks', cmd.riskId, locked.version, t.fields.setSql, t.fields.params);
        await riskRepo.insertRiskLog(tx.client, {
          riskId: cmd.riskId,
          riskVersion: newVersion,
          action: t.action,
          fromStatus: locked.status,
          toStatus: t.to,
          operatorId: principal.userId,
          operatorName: principal.displayName,
          comment: t.comment,
        });
        await tx.audit({
          action: t.command,
          entity: INSPECTION_RISK_ENTITY,
          entityId: cmd.riskId,
          entityVersion: newVersion,
          summary: t.summary,
          detail: { fromStatus: locked.status, toStatus: t.to, ...(t.detail ?? {}) },
        });
        await tx.outbox({
          eventType: t.event,
          entity: INSPECTION_RISK_ENTITY,
          entityId: cmd.riskId,
          entityVersion: newVersion,
          payload: { fromStatus: locked.status, toStatus: t.to, ...(t.detail ?? {}) },
        });
        return { id: cmd.riskId, version: newVersion };
      },
    },
  );
  return { id: res.result.id, replayed: res.replayed };
}

export function startRisk(deps: () => CommandDeps, principal: RequestPrincipal, id: string, body: RiskActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
  return runRiskTransition(deps, principal, id, body.expectedVersion, reqCtx, {
    command: INSPECTION_COMMANDS.RISK_START,
    action: 'start',
    event: 'inspection_risk.started',
    from: ['open'],
    to: 'processing',
    summary: '开始处理风险待办',
    invalidMessage: '仅待处理风险待办可开始处理',
    fields: riskRepo.riskStartFieldsSet(body.note),
    comment: body.note,
  });
}

export function rectifyRisk(deps: () => CommandDeps, principal: RequestPrincipal, id: string, body: RectifyRiskBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
  return runRiskTransition(deps, principal, id, body.expectedVersion, reqCtx, {
    command: INSPECTION_COMMANDS.RISK_RECTIFY,
    action: 'rectify',
    event: 'inspection_risk.rectified',
    from: ['open', 'processing'],
    to: 'rectified',
    summary: '登记整改',
    invalidMessage: '仅待处理/处理中风险待办可登记整改',
    fields: riskRepo.riskRectifyFieldsSet({
      rectificationNote: body.rectificationNote,
      rectifiedBy: principal.userId,
      rectifiedByName: principal.displayName,
    }),
    comment: body.rectificationNote,
    detail: { rectificationNote: body.rectificationNote },
  });
}

export function verifyRisk(deps: () => CommandDeps, principal: RequestPrincipal, id: string, body: RiskActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
  return runRiskTransition(deps, principal, id, body.expectedVersion, reqCtx, {
    command: INSPECTION_COMMANDS.RISK_VERIFY,
    action: 'verify',
    event: 'inspection_risk.verified',
    from: ['rectified'],
    to: 'verified',
    summary: '验证通过',
    invalidMessage: '仅已整改风险待办可验证',
    fields: riskRepo.riskVerifyFieldsSet({
      verifyNote: body.note,
      verifiedBy: principal.userId,
      verifiedByName: principal.displayName,
    }),
    comment: body.note,
    detail: { verifyNote: body.note },
  });
}

export function closeRisk(deps: () => CommandDeps, principal: RequestPrincipal, id: string, body: RiskActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
  return runRiskTransition(deps, principal, id, body.expectedVersion, reqCtx, {
    command: INSPECTION_COMMANDS.RISK_CLOSE,
    action: 'close',
    event: 'inspection_risk.closed',
    from: ['verified'],
    to: 'closed',
    summary: '关闭风险待办',
    invalidMessage: '仅已验证风险待办可关闭',
    fields: riskRepo.riskCloseFieldsSet(),
    comment: body.note,
  });
}

export { INSPECTION_PLAN_ENTITY };
