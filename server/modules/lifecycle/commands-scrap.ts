/**
 * lifecycle 写命令（二）：报废申请 / 审批（submit 可携带 0006 scrap_disposal 审批单号）/ 处置单（approved → disposed，同事务生成 SD-xxxx）。
 */
import { runCommand } from '../../kernel/command.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { LIFECYCLE_COMMANDS, LIFECYCLE_ENTITIES, LIFECYCLE_ID_PREFIX, LIFECYCLE_SCRAP_TRANSITIONS, type LifecycleScrapStatus } from './constants.js';
import * as ops from './repository-ops.js';
import { baseCtx, invalidTransition, newId, recordNotFound, versionConflict, withPgErrors } from './command-kit.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { CreateScrapBody, ScrapDecisionBody, ScrapDisposeBody, ScrapSubmitBody, UpdateScrapBody } from './schema.js';

// ---------------- 报废申请 ----------------

export async function createScrap(deps: () => CommandDeps, p: RequestPrincipal, b: CreateScrapBody, c: RequestCtx): Promise<CommandResultRef> {
  const res = await runCommand(
    deps(),
    { ...baseCtx(p, c), equipmentId: b.equipmentId, approvalId: b.approvalId ?? null, reason: b.reason, appraisalNote: b.appraisalNote, salvageValue: b.salvageValue, suggestedMethod: b.suggestedMethod },
    {
      name: LIFECYCLE_COMMANDS.SCRAP_CREATE,
      async execute(tx, cmd) {
        const id = newId(LIFECYCLE_ID_PREFIX.SCRAP_REQUEST);
        await withPgErrors(() =>
          ops.insertScrapRequest(tx.client, {
            id, equipmentId: cmd.equipmentId, approvalId: cmd.approvalId, reason: cmd.reason, appraisalNote: cmd.appraisalNote,
            salvageValue: cmd.salvageValue, suggestedMethod: cmd.suggestedMethod, createdBy: p.userId,
          }),
        );
        await tx.audit({ action: LIFECYCLE_COMMANDS.SCRAP_CREATE, entity: LIFECYCLE_ENTITIES.SCRAP_REQUEST, entityId: id, entityVersion: 1, summary: '新建报废申请' });
        await tx.outbox({ eventType: 'lifecycle.scrap_request.created', entity: LIFECYCLE_ENTITIES.SCRAP_REQUEST, entityId: id, entityVersion: 1, payload: { equipmentId: cmd.equipmentId } });
        return { id, version: 1 };
      },
    },
  );
  return { id: res.result.id, replayed: res.replayed };
}

export async function updateScrap(deps: () => CommandDeps, p: RequestPrincipal, id: string, b: UpdateScrapBody, c: RequestCtx): Promise<CommandResultRef> {
  const res = await runCommand(
    deps(),
    { ...baseCtx(p, c), scrapId: id, expectedVersion: b.expectedVersion, equipmentId: b.equipmentId, approvalId: b.approvalId ?? null, reason: b.reason, appraisalNote: b.appraisalNote, salvageValue: b.salvageValue, suggestedMethod: b.suggestedMethod },
    {
      name: LIFECYCLE_COMMANDS.SCRAP_UPDATE,
      async execute(tx, cmd) {
        const locked = await tx.lockById<ops.ScrapRequestRow>('lifecycle_scrap_requests', cmd.scrapId);
        if (!locked) throw recordNotFound('报废申请不存在');
        if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
        if (locked.status !== 'draft') throw invalidTransition('仅草稿报废申请可编辑');
        const f = ops.scrapFieldsSet({ equipmentId: cmd.equipmentId, approvalId: cmd.approvalId, reason: cmd.reason, appraisalNote: cmd.appraisalNote, salvageValue: cmd.salvageValue, suggestedMethod: cmd.suggestedMethod });
        const v = await withPgErrors(() => tx.updateWithVersion('lifecycle_scrap_requests', cmd.scrapId, locked.version, f.setSql, f.params));
        await tx.audit({ action: LIFECYCLE_COMMANDS.SCRAP_UPDATE, entity: LIFECYCLE_ENTITIES.SCRAP_REQUEST, entityId: cmd.scrapId, entityVersion: v, summary: '编辑报废申请' });
        await tx.outbox({ eventType: 'lifecycle.scrap_request.updated', entity: LIFECYCLE_ENTITIES.SCRAP_REQUEST, entityId: cmd.scrapId, entityVersion: v });
        return { id: cmd.scrapId, version: v };
      },
    },
  );
  return { id: res.result.id, replayed: res.replayed };
}

export async function submitScrap(deps: () => CommandDeps, p: RequestPrincipal, id: string, b: ScrapSubmitBody, c: RequestCtx): Promise<CommandResultRef> {
  const res = await runCommand(
    deps(),
    { ...baseCtx(p, c), scrapId: id, expectedVersion: b.expectedVersion, approvalId: b.approvalId ?? null },
    {
      name: LIFECYCLE_COMMANDS.SCRAP_SUBMIT,
      async execute(tx, cmd) {
        const locked = await tx.lockById<ops.ScrapRequestRow>('lifecycle_scrap_requests', cmd.scrapId);
        if (!locked) throw recordNotFound('报废申请不存在');
        if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
        if (!LIFECYCLE_SCRAP_TRANSITIONS[locked.status as LifecycleScrapStatus]?.includes('pending')) throw invalidTransition('仅草稿报废申请可提交审批');
        const f = ops.scrapSubmitFieldsSet(cmd.approvalId);
        const v = await withPgErrors(() => tx.updateWithVersion('lifecycle_scrap_requests', cmd.scrapId, locked.version, f.setSql, f.params));
        await tx.audit({ action: LIFECYCLE_COMMANDS.SCRAP_SUBMIT, entity: LIFECYCLE_ENTITIES.SCRAP_REQUEST, entityId: cmd.scrapId, entityVersion: v, summary: '提交报废审批', detail: { approvalId: cmd.approvalId } });
        await tx.outbox({ eventType: 'lifecycle.scrap_request.submitted', entity: LIFECYCLE_ENTITIES.SCRAP_REQUEST, entityId: cmd.scrapId, entityVersion: v, payload: { approvalId: cmd.approvalId } });
        return { id: cmd.scrapId, version: v };
      },
    },
  );
  return { id: res.result.id, replayed: res.replayed };
}

async function scrapDecision(deps: () => CommandDeps, p: RequestPrincipal, id: string, b: ScrapDecisionBody, c: RequestCtx, to: 'approved' | 'rejected'): Promise<CommandResultRef> {
  const command = to === 'approved' ? LIFECYCLE_COMMANDS.SCRAP_APPROVE : LIFECYCLE_COMMANDS.SCRAP_REJECT;
  const res = await runCommand(
    deps(),
    { ...baseCtx(p, c), scrapId: id, expectedVersion: b.expectedVersion, decision: to, note: b.note },
    {
      name: command,
      async execute(tx, cmd) {
        const locked = await tx.lockById<ops.ScrapRequestRow>('lifecycle_scrap_requests', cmd.scrapId);
        if (!locked) throw recordNotFound('报废申请不存在');
        if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
        if (!LIFECYCLE_SCRAP_TRANSITIONS[locked.status as LifecycleScrapStatus]?.includes(to)) throw invalidTransition('仅待审批报废申请可审批');
        const f = ops.scrapDecisionFieldsSet(to, p.userId, cmd.note);
        const v = await tx.updateWithVersion('lifecycle_scrap_requests', cmd.scrapId, locked.version, f.setSql, f.params);
        await tx.audit({ action: command, entity: LIFECYCLE_ENTITIES.SCRAP_REQUEST, entityId: cmd.scrapId, entityVersion: v, summary: to === 'approved' ? '报废审批通过' : '报废审批驳回', detail: { fromStatus: locked.status, toStatus: to, note: cmd.note } });
        await tx.outbox({ eventType: `lifecycle.scrap_request.${to}`, entity: LIFECYCLE_ENTITIES.SCRAP_REQUEST, entityId: cmd.scrapId, entityVersion: v, payload: { fromStatus: locked.status, toStatus: to } });
        return { id: cmd.scrapId, version: v };
      },
    },
  );
  return { id: res.result.id, replayed: res.replayed };
}

export function approveScrap(deps: () => CommandDeps, p: RequestPrincipal, id: string, b: ScrapDecisionBody, c: RequestCtx): Promise<CommandResultRef> {
  return scrapDecision(deps, p, id, b, c, 'approved');
}
export function rejectScrap(deps: () => CommandDeps, p: RequestPrincipal, id: string, b: ScrapDecisionBody, c: RequestCtx): Promise<CommandResultRef> {
  return scrapDecision(deps, p, id, b, c, 'rejected');
}

/** 登记处置：approved → disposed；同事务生成报废处置单（SD-xxxx，一对一）+ 审计/outbox。 */
export async function disposeScrap(deps: () => CommandDeps, p: RequestPrincipal, id: string, b: ScrapDisposeBody, c: RequestCtx): Promise<CommandResultRef> {
  const res = await runCommand(
    deps(),
    {
      ...baseCtx(p, c), scrapId: id, expectedVersion: b.expectedVersion, disposedOn: b.disposedOn, disposalMethod: b.disposalMethod,
      salvageIncome: b.salvageIncome, handledByName: b.handledByName, remark: b.remark,
    },
    {
      name: LIFECYCLE_COMMANDS.SCRAP_DISPOSE,
      async execute(tx, cmd) {
        const locked = await tx.lockById<ops.ScrapRequestRow>('lifecycle_scrap_requests', cmd.scrapId);
        if (!locked) throw recordNotFound('报废申请不存在');
        if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
        if (!LIFECYCLE_SCRAP_TRANSITIONS[locked.status as LifecycleScrapStatus]?.includes('disposed')) throw invalidTransition('仅已批准报废申请可登记处置');
        const disposalId = newId(LIFECYCLE_ID_PREFIX.SCRAP_DISPOSAL);
        const f = ops.scrapDisposeFieldsSet();
        const v = await tx.updateWithVersion('lifecycle_scrap_requests', cmd.scrapId, locked.version, f.setSql, f.params);
        await withPgErrors(() =>
          ops.insertDisposal(tx.client, {
            id: disposalId, scrapRequestId: cmd.scrapId, disposedOn: cmd.disposedOn, disposalMethod: cmd.disposalMethod,
            salvageIncome: cmd.salvageIncome, handledBy: p.userId, handledByName: cmd.handledByName || p.displayName, remark: cmd.remark,
          }),
        );
        await tx.audit({ action: LIFECYCLE_COMMANDS.SCRAP_DISPOSE, entity: LIFECYCLE_ENTITIES.SCRAP_REQUEST, entityId: cmd.scrapId, entityVersion: v, summary: '登记报废处置', detail: { fromStatus: locked.status, toStatus: 'disposed', disposalId, disposalMethod: cmd.disposalMethod } });
        await tx.outbox({ eventType: 'lifecycle.scrap_request.disposed', entity: LIFECYCLE_ENTITIES.SCRAP_REQUEST, entityId: cmd.scrapId, entityVersion: v, payload: { disposalId, disposalMethod: cmd.disposalMethod } });
        await tx.outbox({ eventType: 'lifecycle.scrap_disposal.created', entity: LIFECYCLE_ENTITIES.SCRAP_DISPOSAL, entityId: disposalId, entityVersion: 1, payload: { scrapRequestId: cmd.scrapId } });
        return { id: cmd.scrapId, disposalId, version: v };
      },
      serializeResult: (r) => ({ id: r.id }),
    },
  );
  return { id: res.result.id, replayed: res.replayed };
}
