/**
 * tenders 写命令（招标项目 / 招标流程动作）：全部走 runCommand。
 * 招标状态机：planned →(announce) announced →(open_bids) opening →(evaluate) evaluating →(award) awarded；
 * announced/opening/evaluating →(fail) failed；planned/announced/opening/evaluating →(cancel) cancelled；
 * awarded/failed/cancelled 为终态，不可再编辑或执行动作。
 * 定标：必须填写中标人 + 中标金额（定标日期缺省取当日）；尚无投标人登记不可定标；同步标记中标/未中标投标人。
 * 投标人命令见 commands-bidder.ts。
 */
import { runCommand } from '../../kernel/command.js';
import { ERROR_CODES, conflict, unprocessable } from '../../shared/errors.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  TENDER_ACTION_LABELS,
  TENDER_COMMANDS,
  TENDER_ENTITY,
  TENDER_ID_PREFIX,
  type TenderAction,
  type TenderStatus,
} from './constants.js';
import * as repo from './repository.js';
import * as tRepo from './repository-tender.js';
import {
  baseCtx,
  checkError,
  invalidTransition,
  isCheckViolation,
  isForeignKeyViolation,
  isUniqueViolation,
  newId,
  tenderNotFound,
  versionConflict,
} from './command-helpers.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { CreateTenderBody, TenderActionBody, UpdateTenderBody } from './schema-tender.js';
import { shanghaiToday } from './view-model.js';

interface TenderActionRule {
  readonly from: readonly TenderStatus[];
  readonly to: TenderStatus;
}

const TENDER_TRANSITIONS: Record<TenderAction, TenderActionRule> = {
  announce: { from: ['planned'], to: 'announced' },
  open_bids: { from: ['announced'], to: 'opening' },
  evaluate: { from: ['opening'], to: 'evaluating' },
  award: { from: ['evaluating'], to: 'awarded' },
  fail: { from: ['announced', 'opening', 'evaluating'], to: 'failed' },
  cancel: { from: ['planned', 'announced', 'opening', 'evaluating'], to: 'cancelled' },
};

export function isTenderTerminal(status: string): boolean {
  return status === 'awarded' || status === 'failed' || status === 'cancelled';
}

export class TenderCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  private get runDeps(): CommandDeps {
    return this.deps();
  }

  async create(principal: RequestPrincipal, body: CreateTenderBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        code: body.code,
        title: body.title,
        projectId: body.projectId,
        method: body.method,
        budget: body.budget,
        announcementDate: body.announcementDate,
        bidDeadline: body.bidDeadline,
        bidOpeningDate: body.bidOpeningDate,
        description: body.description,
      },
      {
        name: TENDER_COMMANDS.CREATE,
        async execute(tx, cmd) {
          if ((await tRepo.countTendersByCode(tx.client, cmd.code)) > 0) {
            throw conflict(ERROR_CODES.CONFLICT, '招标编号已存在', { field: 'code' });
          }
          if (cmd.projectId && !(await repo.findProjectById(tx.client, cmd.projectId))) {
            throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联项目不存在', { field: 'projectId' });
          }
          const id = newId(TENDER_ID_PREFIX);
          try {
            await tRepo.insertTender(tx.client, {
              id,
              code: cmd.code,
              title: cmd.title,
              projectId: cmd.projectId,
              method: cmd.method,
              budget: cmd.budget,
              announcementDate: cmd.announcementDate,
              bidDeadline: cmd.bidDeadline,
              bidOpeningDate: cmd.bidOpeningDate,
              description: cmd.description,
              createdBy: principal.userId,
            });
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '招标编号已存在', { field: 'code' });
            if (isForeignKeyViolation(err)) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联项目不存在', { field: 'projectId' });
            throw err;
          }
          await tx.audit({
            action: 'tenders.create',
            entity: TENDER_ENTITY,
            entityId: id,
            entityVersion: 1,
            summary: '新建招标项目',
            detail: { code: cmd.code, title: cmd.title, method: cmd.method, budget: cmd.budget },
          });
          await tx.outbox({
            eventType: 'tender.created',
            entity: TENDER_ENTITY,
            entityId: id,
            entityVersion: 1,
            payload: { status: 'planned', method: cmd.method, projectId: cmd.projectId },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async update(principal: RequestPrincipal, id: string, body: UpdateTenderBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        tenderId: id,
        expectedVersion: body.expectedVersion,
        code: body.code,
        title: body.title,
        projectId: body.projectId,
        method: body.method,
        budget: body.budget,
        announcementDate: body.announcementDate,
        bidDeadline: body.bidDeadline,
        bidOpeningDate: body.bidOpeningDate,
        description: body.description,
      },
      {
        name: TENDER_COMMANDS.UPDATE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<tRepo.TenderRow>('tenders', cmd.tenderId);
          if (!locked) throw tenderNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (isTenderTerminal(locked.status)) throw invalidTransition('招标项目已结束，不可编辑');
          if (cmd.code !== locked.code && (await tRepo.countTendersByCode(tx.client, cmd.code, cmd.tenderId)) > 0) {
            throw conflict(ERROR_CODES.CONFLICT, '招标编号已存在', { field: 'code' });
          }
          if (cmd.projectId && cmd.projectId !== locked.project_id && !(await repo.findProjectById(tx.client, cmd.projectId))) {
            throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联项目不存在', { field: 'projectId' });
          }
          const fields = tRepo.tenderFieldsSet({
            code: cmd.code,
            title: cmd.title,
            projectId: cmd.projectId,
            method: cmd.method,
            budget: cmd.budget,
            announcementDate: cmd.announcementDate,
            bidDeadline: cmd.bidDeadline,
            bidOpeningDate: cmd.bidOpeningDate,
            description: cmd.description,
          });
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('tenders', cmd.tenderId, locked.version, fields.setSql, fields.params);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '招标编号已存在', { field: 'code' });
            throw err;
          }
          await tx.audit({
            action: 'tenders.update',
            entity: TENDER_ENTITY,
            entityId: cmd.tenderId,
            entityVersion: newVersion,
            summary: '编辑招标项目',
            detail: { code: cmd.code, title: cmd.title, method: cmd.method },
          });
          await tx.outbox({
            eventType: 'tender.updated',
            entity: TENDER_ENTITY,
            entityId: cmd.tenderId,
            entityVersion: newVersion,
            payload: { status: locked.status, method: cmd.method, projectId: cmd.projectId },
          });
          return { id: cmd.tenderId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async action(principal: RequestPrincipal, id: string, body: TenderActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        tenderId: id,
        action: body.action,
        expectedVersion: body.expectedVersion,
        awardWinnerName: body.awardWinnerName,
        awardAmount: body.awardAmount,
        awardDate: body.awardDate,
        resultNote: body.resultNote,
      },
      {
        name: TENDER_COMMANDS.ACTION,
        async execute(tx, cmd) {
          const locked = await tx.lockById<tRepo.TenderRow>('tenders', cmd.tenderId);
          if (!locked) throw tenderNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          const rule = TENDER_TRANSITIONS[cmd.action];
          if (!rule.from.includes(locked.status as TenderStatus)) {
            throw invalidTransition(`当前状态不可执行「${TENDER_ACTION_LABELS[cmd.action]}」`);
          }
          let winnerName = '';
          let awardAmount: string | null = null;
          let awardDate: string | null = null;
          if (cmd.action === 'award') {
            winnerName = cmd.awardWinnerName.trim();
            awardAmount = cmd.awardAmount;
            awardDate = cmd.awardDate ?? shanghaiToday();
            if (!winnerName) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '定标必须填写中标人', { field: 'awardWinnerName' });
            if (awardAmount === null) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '定标必须填写中标金额', { field: 'awardAmount' });
            if ((await tRepo.listBidders(tx.client, cmd.tenderId)).length === 0) throw invalidTransition('尚无投标人登记，不可定标');
          }
          const fields = tRepo.tenderActionFieldsSet(cmd.action, {
            status: rule.to,
            announcementDate: cmd.action === 'announce' ? shanghaiToday() : null,
            bidOpeningDate: cmd.action === 'open_bids' ? shanghaiToday() : null,
            awardWinnerName: winnerName,
            awardAmount,
            awardDate,
            resultNote: cmd.resultNote,
          });
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('tenders', cmd.tenderId, locked.version, fields.setSql, fields.params);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          if (cmd.action === 'award') await tRepo.markAwardBidders(tx.client, cmd.tenderId, winnerName);
          await tx.audit({
            action: `tenders.${cmd.action}`,
            entity: TENDER_ENTITY,
            entityId: cmd.tenderId,
            entityVersion: newVersion,
            summary: TENDER_ACTION_LABELS[cmd.action],
            detail: { fromStatus: locked.status, toStatus: rule.to, winnerName: winnerName || undefined, awardAmount: awardAmount ?? undefined },
          });
          await tx.outbox({
            eventType: `tender.${rule.to}`,
            entity: TENDER_ENTITY,
            entityId: cmd.tenderId,
            entityVersion: newVersion,
            payload: { fromStatus: locked.status, toStatus: rule.to, action: cmd.action, winnerName: winnerName || undefined },
          });
          return { id: cmd.tenderId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}
