/**
 * negotiation 写命令（核心：创建/编辑/报名/准入/静音/开轮次/关轮次/暂停/恢复；报价及后续见 commands-flow.ts）。
 * 全部走 kernel/command 的 runCommand：事务 + SELECT … FOR UPDATE 行锁 + version 乐观锁 + 幂等键 + 审计/outbox 同事务。
 * 归档后任何写操作 409 ARCHIVED_READONLY；非法状态 422 STATE_INVALID_TRANSITION。
 */
import { randomUUID } from 'node:crypto';
import { runCommand } from '../../kernel/command.js';
import { AppError, ERROR_CODES, conflict, unprocessable } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { NEGOTIATION_COMMANDS, NEGOTIATION_ENTITY, NEGOTIATION_PREFIX } from './constants.js';
import * as repo from './repository.js';
import { baseCtx, invalidTransition, isHostOrAdmin, lockGuard, notFound, requireHost } from './command-base.js';
import { NegotiationFlowCommands } from './commands-flow.js';
import type { CommandDeps, CommandResultRef, RequestCtx, NegotiationRow } from './types.js';
import type {
  ActionBody,
  AdmitBody,
  CreateNegotiationBody,
  MuteBody,
  QuoteReturnBody,
  QuoteSubmitBody,
  RegisterBody,
  SignoffBody,
  UpdateNegotiationBody,
} from './schema.js';

function newId(prefix: string): string {
  return `${prefix}${randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

export { notFound, quoteNotFound, archivedReadonly, versionConflict, invalidTransition, baseCtx, lockGuard, isHostOrAdmin, requireHost, pgCode } from './command-base.js';

export class NegotiationCommands {
  private readonly deps: () => CommandDeps;
  private readonly flow: NegotiationFlowCommands;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
    this.flow = new NegotiationFlowCommands(deps);
  }

  async create(principal: RequestPrincipal, body: CreateNegotiationBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.deps(),
      { ...baseCtx(principal, reqCtx), title: body.title, description: body.description, hostId: body.hostId ?? principal.userId },
      {
        name: NEGOTIATION_COMMANDS.CREATE,
        async execute(tx, cmd) {
          const id = newId(NEGOTIATION_PREFIX);
          const hostId = cmd.hostId;
          const hostName = hostId === principal.userId ? principal.displayName : ((await repo.findActiveUserById(tx.client, hostId))?.name ?? principal.displayName);
          await repo.insertNegotiation(tx.client, { id, title: cmd.title, description: cmd.description, hostId, hostName });
          await repo.insertParticipant(tx.client, {
            negotiationId: id,
            userId: hostId,
            displayName: hostName,
            role: 'host',
            supplierId: null,
            status: 'admitted',
            admittedBy: hostId,
            admittedAt: new Date().toISOString(),
          });
          await repo.insertLog(tx.client, { negotiationId: id, visibility: 'public', action: 'create', actorId: principal.userId, actorName: principal.displayName, message: cmd.title });
          await tx.audit({ action: 'negotiations.create', entity: NEGOTIATION_ENTITY, entityId: id, entityVersion: 1, summary: '创建阳光议价会话', detail: { title: cmd.title, hostId } });
          await tx.outbox({ eventType: 'negotiation.created', entity: NEGOTIATION_ENTITY, entityId: id, entityVersion: 1, payload: { status: 'draft', hostId } });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async update(principal: RequestPrincipal, id: string, body: UpdateNegotiationBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.deps(),
      { ...baseCtx(principal, reqCtx), negotiationId: id, expectedVersion: body.expectedVersion, title: body.title, description: body.description },
      {
        name: NEGOTIATION_COMMANDS.UPDATE,
        async execute(tx, cmd) {
          const locked = lockGuard(await tx.lockById<NegotiationRow>('negotiations', cmd.negotiationId), cmd.expectedVersion);
          if (!isHostOrAdmin(principal, locked)) throw new AppError(ERROR_CODES.FORBIDDEN, HTTP_STATUS.forbidden, '仅主持人可编辑');
          if (locked.status !== 'draft') throw invalidTransition('仅草稿状态可编辑');
          const fields = repo.negotiationFieldsSet({ title: cmd.title, description: cmd.description });
          const newVersion = await tx.updateWithVersion('negotiations', cmd.negotiationId, locked.version, fields.setSql, fields.params);
          await tx.audit({ action: 'negotiations.update', entity: NEGOTIATION_ENTITY, entityId: cmd.negotiationId, entityVersion: newVersion, summary: '编辑阳光议价会话', detail: { status: locked.status } });
          await tx.outbox({ eventType: 'negotiation.updated', entity: NEGOTIATION_ENTITY, entityId: cmd.negotiationId, entityVersion: newVersion, payload: { status: locked.status } });
          return { id: cmd.negotiationId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async register(principal: RequestPrincipal, id: string, body: RegisterBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.deps(),
      { ...baseCtx(principal, reqCtx), negotiationId: id, expectedVersion: body.expectedVersion, role: body.role, supplierId: body.supplierId ?? null },
      {
        name: NEGOTIATION_COMMANDS.REGISTER,
        async execute(tx, cmd) {
          const locked = lockGuard(await tx.lockById<NegotiationRow>('negotiations', cmd.negotiationId), cmd.expectedVersion);
          if (locked.status === 'signoff' || locked.status === 'archived') throw invalidTransition('会签/归档阶段不可报名签到');
          const existing = await repo.findParticipant(tx.client, cmd.negotiationId, principal.userId);
          if (existing) {
            if (existing.status !== 'left' && existing.status !== 'removed') throw conflict(ERROR_CODES.CONFLICT, '已报名签到，无需重复提交');
            const f = repo.participantFieldsSet({ status: 'waiting' });
            await tx.updateWithVersion('negotiation_participants', String(existing.id), existing.version, f.setSql, f.params);
          } else {
            const role = cmd.role;
            const supplierId = role === 'supplier' ? cmd.supplierId : null;
            if (role === 'supplier') {
              if (!supplierId) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '供应商报名需指定供应商', { field: 'supplierId' });
              const sup = await repo.findSupplierById(tx.client, supplierId);
              if (!sup) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '供应商不存在或已停用', { field: 'supplierId' });
            }
            await repo.insertParticipant(tx.client, { negotiationId: cmd.negotiationId, userId: principal.userId, displayName: principal.displayName, role, supplierId, status: 'waiting' });
          }
          await repo.insertLog(tx.client, { negotiationId: cmd.negotiationId, visibility: 'public', action: 'register', actorId: principal.userId, actorName: principal.displayName, message: '报名签到' });
          const newVersion = await tx.updateWithVersion('negotiations', cmd.negotiationId, locked.version, 'status = status', []);
          await tx.audit({ action: 'negotiations.register', entity: NEGOTIATION_ENTITY, entityId: cmd.negotiationId, entityVersion: newVersion, summary: '报名签到', detail: { role: cmd.role } });
          await tx.outbox({ eventType: 'negotiation.registered', entity: NEGOTIATION_ENTITY, entityId: cmd.negotiationId, entityVersion: newVersion, payload: { role: cmd.role } });
          return { id: cmd.negotiationId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async admit(principal: RequestPrincipal, id: string, body: AdmitBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.deps(),
      { ...baseCtx(principal, reqCtx), negotiationId: id, expectedVersion: body.expectedVersion, targetUserId: body.userId },
      {
        name: NEGOTIATION_COMMANDS.ADMIT,
        async execute(tx, cmd) {
          const locked = lockGuard(await tx.lockById<NegotiationRow>('negotiations', cmd.negotiationId), cmd.expectedVersion);
          requireHost(principal, locked);
          if (locked.status === 'signoff' || locked.status === 'archived') throw invalidTransition('会签/归档阶段不可准入');
          const target = await repo.findParticipant(tx.client, cmd.negotiationId, cmd.targetUserId);
          if (!target) throw notFound();
          if (target.status === 'removed') throw invalidTransition('已移除的参与者不可准入');
          const f = repo.participantFieldsSet({ status: 'admitted', admittedBy: principal.userId, admittedAt: new Date().toISOString() });
          await tx.updateWithVersion('negotiation_participants', String(target.id), target.version, f.setSql, f.params);
          await repo.insertLog(tx.client, { negotiationId: cmd.negotiationId, visibility: 'public', action: 'admit', actorId: principal.userId, actorName: principal.displayName, message: `准入 ${target.displayName}` });
          const newVersion = await tx.updateWithVersion('negotiations', cmd.negotiationId, locked.version, 'status = status', []);
          await tx.audit({ action: 'negotiations.admit', entity: NEGOTIATION_ENTITY, entityId: cmd.negotiationId, entityVersion: newVersion, summary: '准入参会者', detail: { userId: cmd.targetUserId } });
          await tx.outbox({ eventType: 'negotiation.admitted', entity: NEGOTIATION_ENTITY, entityId: cmd.negotiationId, entityVersion: newVersion, payload: { userId: cmd.targetUserId } });
          return { id: cmd.negotiationId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async mute(principal: RequestPrincipal, id: string, body: MuteBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.deps(),
      { ...baseCtx(principal, reqCtx), negotiationId: id, expectedVersion: body.expectedVersion, targetUserId: body.userId, muted: body.muted },
      {
        name: NEGOTIATION_COMMANDS.MUTE,
        async execute(tx, cmd) {
          const locked = lockGuard(await tx.lockById<NegotiationRow>('negotiations', cmd.negotiationId), cmd.expectedVersion);
          requireHost(principal, locked);
          const target = await repo.findParticipant(tx.client, cmd.negotiationId, cmd.targetUserId);
          if (!target) throw notFound();
          const f = repo.participantFieldsSet({ micMuted: cmd.muted });
          await tx.updateWithVersion('negotiation_participants', String(target.id), target.version, f.setSql, f.params);
          await repo.insertLog(tx.client, { negotiationId: cmd.negotiationId, visibility: 'public', action: 'mute', actorId: principal.userId, actorName: principal.displayName, message: `${cmd.muted ? '静音' : '解除静音'} ${target.displayName}` });
          const newVersion = await tx.updateWithVersion('negotiations', cmd.negotiationId, locked.version, 'status = status', []);
          await tx.audit({ action: 'negotiations.mute', entity: NEGOTIATION_ENTITY, entityId: cmd.negotiationId, entityVersion: newVersion, summary: cmd.muted ? '静音参会者' : '解除静音', detail: { userId: cmd.targetUserId, muted: cmd.muted } });
          await tx.outbox({ eventType: 'negotiation.muted', entity: NEGOTIATION_ENTITY, entityId: cmd.negotiationId, entityVersion: newVersion, payload: { userId: cmd.targetUserId, muted: cmd.muted } });
          return { id: cmd.negotiationId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async openRound(principal: RequestPrincipal, id: string, body: ActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.deps(),
      { ...baseCtx(principal, reqCtx), negotiationId: id, expectedVersion: body.expectedVersion },
      {
        name: NEGOTIATION_COMMANDS.OPEN_ROUND,
        async execute(tx, cmd) {
          const locked = lockGuard(await tx.lockById<NegotiationRow>('negotiations', cmd.negotiationId), cmd.expectedVersion);
          requireHost(principal, locked);
          if (locked.status !== 'draft' && locked.status !== 'open') throw invalidTransition('仅草稿/进行中状态可开启轮次');
          if (locked.roundOpen) throw invalidTransition('当前已有开放轮次，请先关闭');
          const roundNo = locked.currentRoundNo + 1;
          await repo.insertRound(tx.client, { negotiationId: cmd.negotiationId, roundNo, openedBy: principal.userId });
          const f = repo.statusFieldsSet({ status: 'open', roundOpen: true, currentRoundNo: roundNo });
          const newVersion = await tx.updateWithVersion('negotiations', cmd.negotiationId, locked.version, f.setSql, f.params);
          await repo.insertLog(tx.client, { negotiationId: cmd.negotiationId, visibility: 'public', action: 'round_open', actorId: principal.userId, actorName: principal.displayName, message: `开启第 ${roundNo} 轮` });
          await tx.audit({ action: 'negotiations.open_round', entity: NEGOTIATION_ENTITY, entityId: cmd.negotiationId, entityVersion: newVersion, summary: '开启议价轮次', detail: { roundNo } });
          await tx.outbox({ eventType: 'negotiation.round_opened', entity: NEGOTIATION_ENTITY, entityId: cmd.negotiationId, entityVersion: newVersion, payload: { roundNo, status: 'open' } });
          return { id: cmd.negotiationId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async closeRound(principal: RequestPrincipal, id: string, body: ActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.deps(),
      { ...baseCtx(principal, reqCtx), negotiationId: id, expectedVersion: body.expectedVersion },
      {
        name: NEGOTIATION_COMMANDS.CLOSE_ROUND,
        async execute(tx, cmd) {
          const locked = lockGuard(await tx.lockById<NegotiationRow>('negotiations', cmd.negotiationId), cmd.expectedVersion);
          requireHost(principal, locked);
          if (locked.status !== 'open' || !locked.roundOpen) throw invalidTransition('仅进行中且轮次开放时可关闭轮次');
          const round = await repo.findOpenRound(tx.client, cmd.negotiationId);
          if (round) await repo.closeRoundById(tx.client, round.id, principal.userId, new Date().toISOString());
          const f = repo.statusFieldsSet({ status: 'open', roundOpen: false });
          const newVersion = await tx.updateWithVersion('negotiations', cmd.negotiationId, locked.version, f.setSql, f.params);
          await repo.insertLog(tx.client, { negotiationId: cmd.negotiationId, visibility: 'public', action: 'round_close', actorId: principal.userId, actorName: principal.displayName, message: `关闭第 ${locked.currentRoundNo} 轮` });
          await tx.audit({ action: 'negotiations.close_round', entity: NEGOTIATION_ENTITY, entityId: cmd.negotiationId, entityVersion: newVersion, summary: '关闭议价轮次', detail: { roundNo: locked.currentRoundNo } });
          await tx.outbox({ eventType: 'negotiation.round_closed', entity: NEGOTIATION_ENTITY, entityId: cmd.negotiationId, entityVersion: newVersion, payload: { roundNo: locked.currentRoundNo, status: 'open' } });
          return { id: cmd.negotiationId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async pause(principal: RequestPrincipal, id: string, body: ActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.deps(),
      { ...baseCtx(principal, reqCtx), negotiationId: id, expectedVersion: body.expectedVersion },
      {
        name: NEGOTIATION_COMMANDS.PAUSE,
        async execute(tx, cmd) {
          const locked = lockGuard(await tx.lockById<NegotiationRow>('negotiations', cmd.negotiationId), cmd.expectedVersion);
          requireHost(principal, locked);
          if (locked.status !== 'open') throw invalidTransition('仅进行中状态可暂停');
          const now = new Date().toISOString();
          const f = repo.statusFieldsSet({ status: 'paused', roundOpen: locked.roundOpen, pausedAt: now });
          const newVersion = await tx.updateWithVersion('negotiations', cmd.negotiationId, locked.version, f.setSql, f.params);
          await repo.insertLog(tx.client, { negotiationId: cmd.negotiationId, visibility: 'public', action: 'pause', actorId: principal.userId, actorName: principal.displayName, message: '暂停议价' });
          await tx.audit({ action: 'negotiations.pause', entity: NEGOTIATION_ENTITY, entityId: cmd.negotiationId, entityVersion: newVersion, summary: '暂停议价', detail: { status: 'paused' } });
          await tx.outbox({ eventType: 'negotiation.paused', entity: NEGOTIATION_ENTITY, entityId: cmd.negotiationId, entityVersion: newVersion, payload: { status: 'paused' } });
          return { id: cmd.negotiationId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async resume(principal: RequestPrincipal, id: string, body: ActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.deps(),
      { ...baseCtx(principal, reqCtx), negotiationId: id, expectedVersion: body.expectedVersion },
      {
        name: NEGOTIATION_COMMANDS.RESUME,
        async execute(tx, cmd) {
          const locked = lockGuard(await tx.lockById<NegotiationRow>('negotiations', cmd.negotiationId), cmd.expectedVersion);
          requireHost(principal, locked);
          if (locked.status !== 'paused') throw invalidTransition('仅已暂停状态可恢复');
          const f = repo.statusFieldsSet({ status: 'open', roundOpen: locked.roundOpen, pausedAt: null });
          const newVersion = await tx.updateWithVersion('negotiations', cmd.negotiationId, locked.version, f.setSql, f.params);
          await repo.insertLog(tx.client, { negotiationId: cmd.negotiationId, visibility: 'public', action: 'resume', actorId: principal.userId, actorName: principal.displayName, message: '恢复议价' });
          await tx.audit({ action: 'negotiations.resume', entity: NEGOTIATION_ENTITY, entityId: cmd.negotiationId, entityVersion: newVersion, summary: '恢复议价', detail: { status: 'open' } });
          await tx.outbox({ eventType: 'negotiation.resumed', entity: NEGOTIATION_ENTITY, entityId: cmd.negotiationId, entityVersion: newVersion, payload: { status: 'open' } });
          return { id: cmd.negotiationId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  // ---- 报价/会签/结束/归档/录制（commands-flow.ts） ----
  quoteSubmit(principal: RequestPrincipal, id: string, body: QuoteSubmitBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    return this.flow.quoteSubmit(principal, id, body, reqCtx);
  }
  quoteReturn(principal: RequestPrincipal, id: string, body: QuoteReturnBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    return this.flow.quoteReturn(principal, id, body, reqCtx);
  }
  signoff(principal: RequestPrincipal, id: string, body: SignoffBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    return this.flow.signoff(principal, id, body, reqCtx);
  }
  end(principal: RequestPrincipal, id: string, body: ActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    return this.flow.end(principal, id, body, reqCtx);
  }
  archive(principal: RequestPrincipal, id: string, body: ActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    return this.flow.archive(principal, id, body, reqCtx);
  }
  recordingStart(principal: RequestPrincipal, id: string, body: ActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    return this.flow.recordingStart(principal, id, body, reqCtx);
  }
  recordingStop(principal: RequestPrincipal, id: string, body: { expectedVersion: number; recordingId: string; _idempotencyKey?: string }, reqCtx: RequestCtx): Promise<CommandResultRef> {
    return this.flow.recordingStop(principal, id, body, reqCtx);
  }
}
