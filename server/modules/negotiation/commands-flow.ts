/**
 * negotiation 写命令（续）：报价/退回报价/会签/结束/归档/录制（由 NegotiationCommands 委托调用）。
 * 全部走 runCommand：事务 + 行锁 + version 乐观锁 + 幂等键 + 审计/outbox 同事务。
 */
import { runCommand } from '../../kernel/command.js';
import { AppError, ERROR_CODES, conflict, serviceUnavailable, unprocessable } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  NEGOTIATION_COMMANDS,
  NEGOTIATION_ENTITY,
  NEGOTIATION_QUOTE_PREFIX,
  NEGOTIATION_QUOTE_ENTITY,
  NEGOTIATION_RECORDING_PREFIX,
} from './constants.js';
import * as repo from './repository.js';
import { baseCtx, lockGuard, quoteNotFound, requireHost, invalidTransition } from './command-base.js';
import type { CommandDeps, CommandResultRef, RequestCtx, NegotiationRow } from './types.js';
import type { ActionBody, QuoteReturnBody, QuoteSubmitBody, SignoffBody } from './schema.js';
import { getLiveKitAdapter } from '../../adapters/index.js';

function newId(prefix: string): string {
  return `${prefix}${randomUUID().replace(/-/g, '').slice(0, 20)}`;
}
import { randomUUID } from 'node:crypto';

function pgCode(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null ? (err as { code?: string }).code : undefined;
}

export class NegotiationFlowCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  async quoteSubmit(principal: RequestPrincipal, id: string, body: QuoteSubmitBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.deps(),
      {
        ...baseCtx(principal, reqCtx),
        negotiationId: id,
        expectedVersion: body.expectedVersion,
        amount: body.amount,
        note: body.note,
        supplierId: body.supplierId ?? reqCtx.actorSupplierId ?? null,
      },
      {
        name: NEGOTIATION_COMMANDS.QUOTE_SUBMIT,
        async execute(tx, cmd) {
          const locked = lockGuard(await tx.lockById<NegotiationRow>('negotiations', cmd.negotiationId), cmd.expectedVersion);
          if (locked.status !== 'open' || !locked.roundOpen) throw invalidTransition('仅进行中且轮次开放时可提交报价');
          const participant = await repo.findParticipant(tx.client, cmd.negotiationId, principal.userId);
          const supplierId = cmd.supplierId ?? participant?.supplierId ?? null;
          if (!supplierId) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '仅供应商身份可提交报价', { field: 'supplierId' });
          if (principal.role !== 'admin' && participant && participant.role === 'supplier' && participant.supplierId !== supplierId) {
            throw new AppError(ERROR_CODES.FORBIDDEN, HTTP_STATUS.forbidden, '不可代其他供应商报价');
          }
          const sup = await repo.findSupplierById(tx.client, supplierId);
          if (!sup) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '供应商不存在或已停用', { field: 'supplierId' });
          const round = await repo.findOpenRound(tx.client, cmd.negotiationId);
          if (!round) throw invalidTransition('当前无开放轮次');
          const quoteId = newId(NEGOTIATION_QUOTE_PREFIX);
          try {
            await repo.insertQuote(tx.client, {
              id: quoteId,
              negotiationId: cmd.negotiationId,
              roundId: round.id,
              supplierId,
              amount: cmd.amount,
              note: cmd.note,
              submittedBy: principal.userId,
            });
          } catch (err) {
            if (pgCode(err) === '23505') throw conflict(ERROR_CODES.CONFLICT, '本轮已提交报价，如需修改请先由主持人退回', { supplierId });
            if (pgCode(err) === '23514') throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '报价金额或字段不满足约束');
            throw err;
          }
          await repo.insertLog(tx.client, { negotiationId: cmd.negotiationId, visibility: 'public', action: 'quote_submit', actorId: principal.userId, actorName: principal.displayName, message: `${sup.name} 提交第 ${round.roundNo} 轮报价` });
          const newVersion = await tx.updateWithVersion('negotiations', cmd.negotiationId, locked.version, 'status = status', []);
          await tx.audit({ action: 'negotiations.quote_submit', entity: NEGOTIATION_QUOTE_ENTITY, entityId: quoteId, entityVersion: 1, summary: '提交正式报价', detail: { negotiationId: cmd.negotiationId, roundNo: round.roundNo, supplierId, amount: cmd.amount } });
          await tx.outbox({ eventType: 'negotiation.quote_submitted', entity: NEGOTIATION_QUOTE_ENTITY, entityId: quoteId, entityVersion: 1, payload: { negotiationId: cmd.negotiationId, roundNo: round.roundNo, supplierId, negotiationVersion: newVersion } });
          return { id: quoteId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async quoteReturn(principal: RequestPrincipal, id: string, body: QuoteReturnBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.deps(),
      { ...baseCtx(principal, reqCtx), negotiationId: id, expectedVersion: body.expectedVersion, quoteId: body.quoteId, reason: body.reason },
      {
        name: NEGOTIATION_COMMANDS.QUOTE_RETURN,
        async execute(tx, cmd) {
          const locked = lockGuard(await tx.lockById<NegotiationRow>('negotiations', cmd.negotiationId), cmd.expectedVersion);
          requireHost(principal, locked);
          if (locked.status !== 'open') throw invalidTransition('仅进行中状态可退回报价');
          const quote = await tx.lockById<repo.QuoteRaw>('negotiation_quotes', cmd.quoteId);
          if (!quote || quote.negotiation_id !== cmd.negotiationId) throw quoteNotFound();
          if (quote.status !== 'submitted') throw invalidTransition('仅已提交报价可退回');
          const f = repo.returnQuoteFieldsSet({ returnedBy: principal.userId, returnedReason: cmd.reason, returnedAt: new Date().toISOString() });
          const newQuoteVersion = await tx.updateWithVersion('negotiation_quotes', cmd.quoteId, quote.version, f.setSql, f.params);
          await repo.insertLog(tx.client, { negotiationId: cmd.negotiationId, visibility: 'public', action: 'quote_return', actorId: principal.userId, actorName: principal.displayName, message: `退回报价 ${cmd.quoteId}${cmd.reason ? `：${cmd.reason}` : ''}` });
          const newVersion = await tx.updateWithVersion('negotiations', cmd.negotiationId, locked.version, 'status = status', []);
          await tx.audit({ action: 'negotiations.quote_return', entity: NEGOTIATION_QUOTE_ENTITY, entityId: cmd.quoteId, entityVersion: newQuoteVersion, summary: '退回报价', detail: { negotiationId: cmd.negotiationId, reason: cmd.reason } });
          await tx.outbox({ eventType: 'negotiation.quote_returned', entity: NEGOTIATION_QUOTE_ENTITY, entityId: cmd.quoteId, entityVersion: newQuoteVersion, payload: { negotiationId: cmd.negotiationId, reason: cmd.reason } });
          return { id: cmd.negotiationId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async signoff(principal: RequestPrincipal, id: string, body: SignoffBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.deps(),
      { ...baseCtx(principal, reqCtx), negotiationId: id, expectedVersion: body.expectedVersion, decision: body.decision, comment: body.comment },
      {
        name: NEGOTIATION_COMMANDS.SIGNOFF,
        async execute(tx, cmd) {
          const locked = lockGuard(await tx.lockById<NegotiationRow>('negotiations', cmd.negotiationId), cmd.expectedVersion);
          if (locked.status !== 'signoff') throw invalidTransition('仅会签阶段可提交会签意见');
          try {
            await repo.insertSignoff(tx.client, { negotiationId: cmd.negotiationId, signerId: principal.userId, signerName: principal.displayName, decision: cmd.decision, comment: cmd.comment });
          } catch (err) {
            if (pgCode(err) !== '23505') throw err;
            await repo.updateSignoff(tx.client, cmd.negotiationId, principal.userId, cmd.decision, cmd.comment);
          }
          await repo.insertLog(tx.client, { negotiationId: cmd.negotiationId, visibility: 'public', action: 'signoff', actorId: principal.userId, actorName: principal.displayName, message: `会签：${cmd.decision}` });
          const newVersion = await tx.updateWithVersion('negotiations', cmd.negotiationId, locked.version, 'status = status', []);
          await tx.audit({ action: 'negotiations.signoff', entity: NEGOTIATION_ENTITY, entityId: cmd.negotiationId, entityVersion: newVersion, summary: '提交会签意见', detail: { decision: cmd.decision } });
          await tx.outbox({ eventType: 'negotiation.signed', entity: NEGOTIATION_ENTITY, entityId: cmd.negotiationId, entityVersion: newVersion, payload: { decision: cmd.decision } });
          return { id: cmd.negotiationId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async end(principal: RequestPrincipal, id: string, body: ActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.deps(),
      { ...baseCtx(principal, reqCtx), negotiationId: id, expectedVersion: body.expectedVersion },
      {
        name: NEGOTIATION_COMMANDS.END,
        async execute(tx, cmd) {
          const locked = lockGuard(await tx.lockById<NegotiationRow>('negotiations', cmd.negotiationId), cmd.expectedVersion);
          requireHost(principal, locked);
          if (locked.status !== 'open' && locked.status !== 'paused') throw invalidTransition('仅进行中/已暂停状态可结束议价');
          const now = new Date().toISOString();
          if (locked.roundOpen) {
            const round = await repo.findOpenRound(tx.client, cmd.negotiationId);
            if (round) await repo.closeRoundById(tx.client, round.id, principal.userId, now);
          }
          const f = repo.statusFieldsSet({ status: 'signoff', roundOpen: false, endedAt: now });
          const newVersion = await tx.updateWithVersion('negotiations', cmd.negotiationId, locked.version, f.setSql, f.params);
          await repo.insertLog(tx.client, { negotiationId: cmd.negotiationId, visibility: 'public', action: 'end', actorId: principal.userId, actorName: principal.displayName, message: '结束议价，进入会签' });
          await tx.audit({ action: 'negotiations.end', entity: NEGOTIATION_ENTITY, entityId: cmd.negotiationId, entityVersion: newVersion, summary: '结束议价进入会签', detail: { status: 'signoff' } });
          await tx.outbox({ eventType: 'negotiation.ended', entity: NEGOTIATION_ENTITY, entityId: cmd.negotiationId, entityVersion: newVersion, payload: { status: 'signoff' } });
          return { id: cmd.negotiationId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async archive(principal: RequestPrincipal, id: string, body: ActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.deps(),
      { ...baseCtx(principal, reqCtx), negotiationId: id, expectedVersion: body.expectedVersion },
      {
        name: NEGOTIATION_COMMANDS.ARCHIVE,
        async execute(tx, cmd) {
          const locked = lockGuard(await tx.lockById<NegotiationRow>('negotiations', cmd.negotiationId), cmd.expectedVersion);
          if (principal.role !== 'admin' && locked.hostId !== principal.userId) throw new AppError(ERROR_CODES.FORBIDDEN, HTTP_STATUS.forbidden, '仅主持人可归档');
          if (locked.status !== 'signoff') throw invalidTransition('仅会签阶段可归档');
          const now = new Date().toISOString();
          const f = repo.statusFieldsSet({ status: 'archived', roundOpen: false, archivedAt: now });
          const newVersion = await tx.updateWithVersion('negotiations', cmd.negotiationId, locked.version, f.setSql, f.params);
          await repo.insertLog(tx.client, { negotiationId: cmd.negotiationId, visibility: 'public', action: 'archive', actorId: principal.userId, actorName: principal.displayName, message: '归档议价（只读）' });
          await tx.audit({ action: 'negotiations.archive', entity: NEGOTIATION_ENTITY, entityId: cmd.negotiationId, entityVersion: newVersion, summary: '归档议价会话', detail: { status: 'archived' } });
          await tx.outbox({ eventType: 'negotiation.archived', entity: NEGOTIATION_ENTITY, entityId: cmd.negotiationId, entityVersion: newVersion, payload: { status: 'archived' } });
          return { id: cmd.negotiationId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async recordingStart(principal: RequestPrincipal, id: string, body: ActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const adapter = getLiveKitAdapter();
    const res = await runCommand(
      this.deps(),
      { ...baseCtx(principal, reqCtx), negotiationId: id, expectedVersion: body.expectedVersion },
      {
        name: NEGOTIATION_COMMANDS.RECORDING_START,
        async execute(tx, cmd) {
          const locked = lockGuard(await tx.lockById<NegotiationRow>('negotiations', cmd.negotiationId), cmd.expectedVersion);
          requireHost(principal, locked);
          if (!adapter.configured || !adapter.egressEnabled) {
            throw serviceUnavailable(ERROR_CODES.RECORDING_UNAVAILABLE, '录制不可用：服务端 Egress 未部署或未启用');
          }
          if (locked.status !== 'open' && locked.status !== 'paused') throw invalidTransition('仅进行中/已暂停状态可开始录制');
          const recId = newId(NEGOTIATION_RECORDING_PREFIX);
          let egressId = '';
          let status = 'pending';
          try {
            const out = await adapter.startEgress({ roomName: cmd.negotiationId, negotiationId: cmd.negotiationId });
            egressId = out.egressId;
            status = out.status;
          } catch (err) {
            await repo.insertRecording(tx.client, { id: recId, negotiationId: cmd.negotiationId, egressId, status: 'failed', startedBy: principal.userId });
            throw serviceUnavailable(ERROR_CODES.RECORDING_UNAVAILABLE, '录制服务启动失败');
          }
          await repo.insertRecording(tx.client, { id: recId, negotiationId: cmd.negotiationId, egressId, status, startedBy: principal.userId });
          await repo.insertLog(tx.client, { negotiationId: cmd.negotiationId, visibility: 'public', action: 'recording_start', actorId: principal.userId, actorName: principal.displayName, message: '开始录制（服务端 Egress）' });
          const newVersion = await tx.updateWithVersion('negotiations', cmd.negotiationId, locked.version, 'status = status', []);
          await tx.audit({ action: 'negotiations.recording_start', entity: NEGOTIATION_ENTITY, entityId: cmd.negotiationId, entityVersion: newVersion, summary: '开始录制', detail: { recordingId: recId } });
          await tx.outbox({ eventType: 'negotiation.recording_started', entity: NEGOTIATION_ENTITY, entityId: cmd.negotiationId, entityVersion: newVersion, payload: { recordingId: recId } });
          return { id: recId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async recordingStop(principal: RequestPrincipal, id: string, body: { expectedVersion: number; recordingId: string; _idempotencyKey?: string }, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const adapter = getLiveKitAdapter();
    const res = await runCommand(
      this.deps(),
      { ...baseCtx(principal, reqCtx), negotiationId: id, expectedVersion: body.expectedVersion, recordingId: body.recordingId },
      {
        name: NEGOTIATION_COMMANDS.RECORDING_STOP,
        async execute(tx, cmd) {
          const locked = lockGuard(await tx.lockById<NegotiationRow>('negotiations', cmd.negotiationId), cmd.expectedVersion);
          requireHost(principal, locked);
          const rec = await tx.lockById<repo.RecordingRaw>('negotiation_recordings', cmd.recordingId);
          if (!rec || rec.negotiation_id !== cmd.negotiationId) throw new AppError(ERROR_CODES.NOT_FOUND, HTTP_STATUS.notFound, '录制记录不存在');
          if (rec.status === 'stopped' || rec.status === 'failed') throw invalidTransition('录制已结束');
          if (rec.egress_id && adapter.configured && adapter.egressEnabled) {
            try {
              await adapter.stopEgress(rec.egress_id);
            } catch {
              // 停止失败仍标记本地 stopped 并记录；服务端 Webhook 可回写最终状态
            }
          }
          const f = repo.recordingFieldsSet({ status: 'stopped', endedAt: new Date().toISOString() });
          await tx.updateWithVersion('negotiation_recordings', cmd.recordingId, rec.version, f.setSql, f.params);
          await repo.insertLog(tx.client, { negotiationId: cmd.negotiationId, visibility: 'public', action: 'recording_stop', actorId: principal.userId, actorName: principal.displayName, message: '停止录制' });
          const newVersion = await tx.updateWithVersion('negotiations', cmd.negotiationId, locked.version, 'status = status', []);
          await tx.audit({ action: 'negotiations.recording_stop', entity: NEGOTIATION_ENTITY, entityId: cmd.negotiationId, entityVersion: newVersion, summary: '停止录制', detail: { recordingId: cmd.recordingId } });
          await tx.outbox({ eventType: 'negotiation.recording_stopped', entity: NEGOTIATION_ENTITY, entityId: cmd.negotiationId, entityVersion: newVersion, payload: { recordingId: cmd.recordingId } });
          return { id: cmd.negotiationId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}

export type { CommandDeps };
