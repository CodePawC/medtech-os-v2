/**
 * tenders 写命令（投标人登记）：全部走 runCommand（事务 + 行锁 + 乐观锁 + 幂等键 + 审计/outbox 同事务）。
 * 招标项目终态（awarded/failed/cancelled）不可新增/修改投标人；同一招标同一投标人名称唯一。
 */
import { runCommand } from '../../kernel/command.js';
import { ERROR_CODES, conflict } from '../../shared/errors.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { BIDDER_ENTITY, BIDDER_ID_PREFIX, TENDER_COMMANDS } from './constants.js';
import * as tRepo from './repository-tender.js';
import {
  baseCtx,
  bidderNotFound,
  checkError,
  invalidTransition,
  isCheckViolation,
  isUniqueViolation,
  newId,
  tenderNotFound,
  versionConflict,
} from './command-helpers.js';
import { isTenderTerminal } from './commands-tender.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { CreateBidderBody, UpdateBidderBody } from './schema-tender.js';

export class BidderCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  private get runDeps(): CommandDeps {
    return this.deps();
  }

  async createBidder(principal: RequestPrincipal, tenderId: string, body: CreateBidderBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        tenderId,
        supplierName: body.supplierName,
        quoteAmount: body.quoteAmount,
        contactName: body.contactName,
        contactPhone: body.contactPhone,
        bidStatus: body.bidStatus,
        score: body.score,
        remark: body.remark,
      },
      {
        name: TENDER_COMMANDS.BIDDER_CREATE,
        async execute(tx, cmd) {
          const tender = await tx.lockById<tRepo.TenderRow>('tenders', cmd.tenderId);
          if (!tender) throw tenderNotFound();
          if (isTenderTerminal(tender.status)) throw invalidTransition('招标项目已结束，不可登记投标人');
          if (await tRepo.findBidderBySupplier(tx.client, cmd.tenderId, cmd.supplierName)) {
            throw conflict(ERROR_CODES.CONFLICT, '该投标人已登记', { field: 'supplierName' });
          }
          const id = newId(BIDDER_ID_PREFIX);
          try {
            await tRepo.insertBidder(tx.client, {
              id,
              tenderId: cmd.tenderId,
              supplierName: cmd.supplierName,
              quoteAmount: cmd.quoteAmount,
              contactName: cmd.contactName,
              contactPhone: cmd.contactPhone,
              bidStatus: cmd.bidStatus,
              score: cmd.score,
              remark: cmd.remark,
            });
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '该投标人已登记', { field: 'supplierName' });
            throw err;
          }
          await tx.audit({
            action: 'tenders.bidder.create',
            entity: BIDDER_ENTITY,
            entityId: id,
            entityVersion: 1,
            summary: '登记投标人',
            detail: { tenderId: cmd.tenderId, supplierName: cmd.supplierName, quoteAmount: cmd.quoteAmount },
          });
          await tx.outbox({
            eventType: 'tender.bidder.created',
            entity: BIDDER_ENTITY,
            entityId: id,
            entityVersion: 1,
            payload: { tenderId: cmd.tenderId, bidStatus: cmd.bidStatus, quoteAmount: cmd.quoteAmount },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async updateBidder(
    principal: RequestPrincipal,
    tenderId: string,
    bidderId: string,
    body: UpdateBidderBody,
    reqCtx: RequestCtx,
  ): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        tenderId,
        bidderId,
        expectedVersion: body.expectedVersion,
        supplierName: body.supplierName,
        quoteAmount: body.quoteAmount,
        contactName: body.contactName,
        contactPhone: body.contactPhone,
        bidStatus: body.bidStatus,
        score: body.score,
        remark: body.remark,
      },
      {
        name: TENDER_COMMANDS.BIDDER_UPDATE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<tRepo.BidderRow>('tender_bidders', cmd.bidderId);
          if (!locked || locked.tender_id !== cmd.tenderId) throw bidderNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          const tender = await tx.lockById<tRepo.TenderRow>('tenders', cmd.tenderId);
          if (!tender) throw tenderNotFound();
          if (isTenderTerminal(tender.status)) throw invalidTransition('招标项目已结束，不可修改投标人');
          if (cmd.supplierName !== locked.supplier_name && (await tRepo.findBidderBySupplier(tx.client, cmd.tenderId, cmd.supplierName, cmd.bidderId))) {
            throw conflict(ERROR_CODES.CONFLICT, '该投标人已登记', { field: 'supplierName' });
          }
          const fields = tRepo.bidderFieldsSet({
            supplierName: cmd.supplierName,
            quoteAmount: cmd.quoteAmount,
            contactName: cmd.contactName,
            contactPhone: cmd.contactPhone,
            bidStatus: cmd.bidStatus,
            score: cmd.score,
            remark: cmd.remark,
          });
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('tender_bidders', cmd.bidderId, locked.version, fields.setSql, fields.params);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '该投标人已登记', { field: 'supplierName' });
            throw err;
          }
          await tx.audit({
            action: 'tenders.bidder.update',
            entity: BIDDER_ENTITY,
            entityId: cmd.bidderId,
            entityVersion: newVersion,
            summary: '更新投标人登记',
            detail: { tenderId: cmd.tenderId, supplierName: cmd.supplierName, bidStatus: cmd.bidStatus, score: cmd.score ?? undefined },
          });
          await tx.outbox({
            eventType: 'tender.bidder.updated',
            entity: BIDDER_ENTITY,
            entityId: cmd.bidderId,
            entityVersion: newVersion,
            payload: { tenderId: cmd.tenderId, bidStatus: cmd.bidStatus, quoteAmount: cmd.quoteAmount },
          });
          return { id: cmd.bidderId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}
