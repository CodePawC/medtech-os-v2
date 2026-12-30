/**
 * finance 写命令（固定资产折旧计提）：全部走 runCommand（事务 + 行锁 + 乐观锁 + 幂等 + 审计/outbox 同事务）。
 * 计提规则：锁定资产卡片（disposed 只读不可计提）；同一资产同一期间唯一（重复 409）；
 * 期间不得早于资产启用月份；按折旧方法（年限平均法/双倍余额递减法）以整数分计算本期折旧额；
 * 已提足折旧（本期金额为 0 且已达应计折旧总额）→ 422；插入 DPR- 明细并同步更新资产累计折旧/净值（version+1）。
 */
import { runCommand } from '../../kernel/command.js';
import { ERROR_CODES, conflict, unprocessable } from '../../shared/errors.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { DEPRECIATION_ENTITY, DEPRECIATION_ID_PREFIX, FINANCE_COMMANDS } from './constants.js';
import * as repo from './repository-budget.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { AccrueDepreciationBody } from './schema.js';
import {
  assetNotFound,
  baseCtx,
  checkError,
  invalidTransition,
  isCheckViolation,
  isUniqueViolation,
  newId,
  pgDateString,
} from './command-helpers.js';
import { computeMonthlyDepreciation } from './view-model.js';

export class DepreciationCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  private get runDeps(): CommandDeps {
    return this.deps();
  }

  async accrue(principal: RequestPrincipal, body: AccrueDepreciationBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), assetId: body.assetId, period: body.period, note: body.note },
      {
        name: FINANCE_COMMANDS.DEPRECIATION_ACCRUE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.AssetRow>('finance_fixed_assets', cmd.assetId);
          if (!locked) throw assetNotFound();
          if (locked.status === 'disposed') throw invalidTransition('已处置固定资产不可计提折旧');
          const startMonth = pgDateString(locked.start_date).slice(0, 7);
          if (cmd.period < startMonth) {
            throw unprocessable(ERROR_CODES.VALIDATION_ERROR, `计提期间不得早于资产启用月份（${startMonth}）`, { field: 'period' });
          }
          const existing = await repo.findDepreciationByAssetPeriod(tx.client, cmd.assetId, cmd.period);
          if (existing) throw conflict(ERROR_CODES.CONFLICT, '该资产在此期间已计提折旧', { field: 'period' });
          const calc = computeMonthlyDepreciation({
            method: locked.depreciation_method,
            originalValue: locked.original_value,
            residualRate: locked.residual_rate,
            usefulLifeYears: locked.useful_life_years,
            accumulatedDepreciation: locked.accumulated_depreciation,
            netBookValue: locked.net_book_value,
          });
          if (calc.amount === '0.00') {
            throw invalidTransition('该资产已提足折旧，无需继续计提');
          }
          const id = newId(DEPRECIATION_ID_PREFIX);
          let entryRow: repo.DepreciationRow;
          try {
            entryRow = await repo.insertDepreciationEntry(tx.client, {
              id,
              assetId: cmd.assetId,
              period: cmd.period,
              method: locked.depreciation_method,
              amount: calc.amount,
              accumulatedAfter: calc.accumulatedAfter,
              netValueAfter: calc.netValueAfter,
              note: cmd.note,
              createdBy: principal.userId,
            });
          } catch (err) {
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '该资产在此期间已计提折旧', { field: 'period' });
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          const fields = repo.assetDepreciationFieldsSet(calc.accumulatedAfter, calc.netValueAfter);
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('finance_fixed_assets', cmd.assetId, locked.version, fields.setSql, fields.params);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          await tx.audit({
            action: 'finance.depreciation.accrue',
            entity: DEPRECIATION_ENTITY,
            entityId: id,
            entityVersion: 1,
            summary: '计提固定资产折旧',
            detail: { assetId: cmd.assetId, period: cmd.period, amount: calc.amount, assetVersion: newVersion },
          });
          await tx.outbox({
            eventType: 'finance.depreciation.accrued',
            entity: DEPRECIATION_ENTITY,
            entityId: id,
            entityVersion: 1,
            payload: { assetId: cmd.assetId, period: cmd.period, amount: calc.amount, assetVersion: newVersion },
          });
          return { id, version: entryRow.version };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}
