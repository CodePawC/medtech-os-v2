/**
 * fixed-assets 写命令（固定资产对账单）：全部走 runCommand。
 * 状态机：draft → in_progress/balanced/unbalanced（compute 结果）→ closed；draft/in_progress/balanced/unbalanced → cancelled。
 * 计算口径（compute，按对账期间 period 的期末日）：
 * - 台账口径（ledger_count / ledger_total）：finance_fixed_assets 中 start_date <= 期末日 且 status <> 'disposed' 的卡片数 + 原值合计；
 * - 财务口径（finance_count / finance_total）：同一批卡片按折旧明细还原「期末净值」= original_value - 截至 period 的累计折旧（period <= 对账期间），
 *   单卡净值下限为 0（GREATEST(..., 0)）；已处置卡片同样排除；
 * - difference = ledger_total - finance_total（PG CHECK difference_consistent，数值以分为单位计算避免浮点误差）；
 * - status = difference == 0 ? 'balanced' : 'unbalanced'；仅 draft / in_progress 可计算（再次计算覆盖上次结果，version+1）。
 * 关闭（close）：status='closed'，closed_by/closed_at 同写（CHECK close_consistent）；仅 balanced/unbalanced 可关闭。
 */
import { runCommand } from '../../kernel/command.js';
import { ERROR_CODES, conflict } from '../../shared/errors.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  FIXED_ASSET_COMMANDS,
  RECONCILIATION_ENTITY,
  RECONCILIATION_ID_PREFIX,
} from './constants.js';
import * as optRepo from './repository-cards-options.js';
import * as repo from './repository-reconciliations.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { CreateReconciliationBody, ReconciliationActionBody } from './schema.js';
import {
  baseCtx,
  checkError,
  invalidTransition,
  isCheckViolation,
  isUniqueViolation,
  newId,
  reconciliationNotFound,
  versionConflict,
} from './command-helpers.js';
import { centsToMoney, moneyToCents, periodEndDate } from './calc.js';

export class ReconciliationCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  private get runDeps(): CommandDeps {
    return this.deps();
  }

  async create(principal: RequestPrincipal, body: CreateReconciliationBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), title: body.title, period: body.period, note: body.note },
      {
        name: FIXED_ASSET_COMMANDS.RECONCILIATION_CREATE,
        async execute(tx, cmd) {
          const id = newId(RECONCILIATION_ID_PREFIX);
          try {
            await repo.insertReconciliation(tx.client, {
              id,
              title: cmd.title,
              period: cmd.period,
              note: cmd.note,
              createdBy: principal.userId,
            });
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          await tx.audit({
            action: 'fixed_asset_reconciliation.create',
            entity: RECONCILIATION_ENTITY,
            entityId: id,
            entityVersion: 1,
            summary: '新建固定资产对账单',
            detail: { title: cmd.title, period: cmd.period },
          });
          await tx.outbox({
            eventType: 'fixed_asset_reconciliation.created',
            entity: RECONCILIATION_ENTITY,
            entityId: id,
            entityVersion: 1,
            payload: { status: 'draft', period: cmd.period },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async compute(principal: RequestPrincipal, id: string, body: ReconciliationActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), reconciliationId: id, expectedVersion: body.expectedVersion },
      {
        name: FIXED_ASSET_COMMANDS.RECONCILIATION_COMPUTE,
        async execute(tx, cmd) {
          const rec = await tx.lockById<repo.ReconciliationRow>('finance_fixed_asset_reconciliations', cmd.reconciliationId);
          if (!rec) throw reconciliationNotFound();
          if (cmd.expectedVersion !== undefined && rec.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (rec.status !== 'draft' && rec.status !== 'in_progress') {
            throw invalidTransition('仅草稿或对账中的对账单可执行计算');
          }
          const periodEnd = periodEndDate(rec.period);
          const [ledger, finance] = await Promise.all([
            optRepo.ledgerTotalsAsOf(tx.client, periodEnd),
            optRepo.financeTotalsAsOf(tx.client, rec.period, periodEnd),
          ]);
          const ledgerTotal = centsToMoney(moneyToCents(ledger.total) || 0);
          const financeTotal = centsToMoney(moneyToCents(finance.total) || 0);
          const diffCents = (moneyToCents(ledgerTotal) || 0) - (moneyToCents(financeTotal) || 0);
          const difference = centsToMoney(diffCents);
          const status = diffCents === 0 ? 'balanced' : 'unbalanced';
          const fields = repo.reconciliationComputeFieldsSet({
            status,
            ledgerCount: ledger.count,
            financeCount: finance.count,
            ledgerTotal,
            financeTotal,
            difference,
          });
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('finance_fixed_asset_reconciliations', rec.id, rec.version, fields.setSql, fields.params);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          await tx.audit({
            action: 'fixed_asset_reconciliation.compute',
            entity: RECONCILIATION_ENTITY,
            entityId: rec.id,
            entityVersion: newVersion,
            summary: '计算固定资产对账结果',
            detail: { period: rec.period, status, ledgerCount: ledger.count, financeCount: finance.count, ledgerTotal, financeTotal, difference },
          });
          await tx.outbox({
            eventType: 'fixed_asset_reconciliation.computed',
            entity: RECONCILIATION_ENTITY,
            entityId: rec.id,
            entityVersion: newVersion,
            payload: { status, period: rec.period, difference },
          });
          return { id: rec.id, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async close(principal: RequestPrincipal, id: string, body: ReconciliationActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), reconciliationId: id, expectedVersion: body.expectedVersion },
      {
        name: FIXED_ASSET_COMMANDS.RECONCILIATION_CLOSE,
        async execute(tx, cmd) {
          const rec = await tx.lockById<repo.ReconciliationRow>('finance_fixed_asset_reconciliations', cmd.reconciliationId);
          if (!rec) throw reconciliationNotFound();
          if (cmd.expectedVersion !== undefined && rec.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (rec.status !== 'balanced' && rec.status !== 'unbalanced') {
            throw invalidTransition('仅已计算（平衡/不平衡）的对账单可关闭');
          }
          const fields = repo.reconciliationCloseFieldsSet(principal.userId);
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('finance_fixed_asset_reconciliations', rec.id, rec.version, fields.setSql, fields.params);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          await tx.audit({
            action: 'fixed_asset_reconciliation.close',
            entity: RECONCILIATION_ENTITY,
            entityId: rec.id,
            entityVersion: newVersion,
            summary: '关闭固定资产对账单',
            detail: { period: rec.period, difference: rec.difference, previousStatus: rec.status },
          });
          await tx.outbox({
            eventType: 'fixed_asset_reconciliation.closed',
            entity: RECONCILIATION_ENTITY,
            entityId: rec.id,
            entityVersion: newVersion,
            payload: { status: 'closed', period: rec.period },
          });
          return { id: rec.id, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async cancel(principal: RequestPrincipal, id: string, body: ReconciliationActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), reconciliationId: id, expectedVersion: body.expectedVersion },
      {
        name: FIXED_ASSET_COMMANDS.RECONCILIATION_CANCEL,
        async execute(tx, cmd) {
          const rec = await tx.lockById<repo.ReconciliationRow>('finance_fixed_asset_reconciliations', cmd.reconciliationId);
          if (!rec) throw reconciliationNotFound();
          if (cmd.expectedVersion !== undefined && rec.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (rec.status === 'closed' || rec.status === 'cancelled') {
            throw invalidTransition('已关闭或已取消的对账单不可再取消');
          }
          const fields = repo.reconciliationStatusFieldsSet('cancelled');
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('finance_fixed_asset_reconciliations', rec.id, rec.version, fields.setSql, fields.params);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '对账单状态更新冲突，请重试');
            throw err;
          }
          await tx.audit({
            action: 'fixed_asset_reconciliation.cancel',
            entity: RECONCILIATION_ENTITY,
            entityId: rec.id,
            entityVersion: newVersion,
            summary: '取消固定资产对账单',
            detail: { period: rec.period, fromStatus: rec.status },
          });
          await tx.outbox({
            eventType: 'fixed_asset_reconciliation.cancelled',
            entity: RECONCILIATION_ENTITY,
            entityId: rec.id,
            entityVersion: newVersion,
            payload: { status: 'cancelled', period: rec.period },
          });
          return { id: rec.id, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}
