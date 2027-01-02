/**
 * fixed-assets 写命令（固定资产批量折旧计提）：单命令单事务，全部成功或全部回滚。
 * 规则：锁定全部未处置卡片（status <> 'disposed' ORDER BY id FOR UPDATE），逐卡判断：
 * - 期间早于启用月份 → skip（reason=「期间早于启用月份」）；
 * - 本期已计提（finance_depreciation_entries 已存在）→ skip（reason=「本期已计提」）；
 * - computeMonthlyDepreciation 返回 '0.00'（含已提足）→ skip（reason=「已提足折旧」）；
 * - 否则计提：insert DPEntry（DPR-）、更新卡片累计折旧/净值/version、履历 action='depreciation'、
 *   逐卡审计 fixed_asset.depreciation.accrue + outbox fixed_asset.depreciation.accrued。
 * 已处置卡片不参与（不锁、不计入 total）；批次结束写审计 fixed_asset.depreciation.batch + outbox fixed_asset.depreciation.batch_accrued。
 * 返回完整批次结果 { period, total, accrued, skipped, items }（幂等键重放时原样返回）。
 */
import { runCommand } from '../../kernel/command.js';
import { ERROR_CODES, unprocessable } from '../../shared/errors.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  ASSET_ENTITY,
  DEPRECIATION_ENTITY,
  DEPRECIATION_ID_PREFIX,
  FIXED_ASSET_COMMANDS,
} from './constants.js';
import * as repo from './repository-cards.js';
import * as batchRepo from './repository-cards-batch.js';
import type { CommandDeps, RequestCtx } from './types.js';
import type { BatchDepreciateBody, BatchDepreciateItem, BatchDepreciateResult } from './schema.js';
import { baseCtx, checkError, isCheckViolation, newId, operatorNameOf, pgDateString } from './command-helpers.js';
import { computeMonthlyDepreciation } from './calc.js';

export class BatchDepreciationCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  private get runDeps(): CommandDeps {
    return this.deps();
  }

  async batch(principal: RequestPrincipal, body: BatchDepreciateBody, reqCtx: RequestCtx): Promise<{ result: BatchDepreciateResult; replayed: boolean }> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), period: body.period, note: body.note },
      {
        name: FIXED_ASSET_COMMANDS.DEPRECIATION_BATCH,
        async execute(tx, cmd) {
          const cards = await batchRepo.lockActiveAssetsForUpdate(tx.client);
          const opName = operatorNameOf(principal);
          const items: BatchDepreciateItem[] = [];
          for (const card of cards) {
            const startMonth = pgDateString(card.start_date).slice(0, 7);
            const base = { assetId: card.id, cardNo: card.card_no, name: card.name };
            if (cmd.period < startMonth) {
              items.push({
                ...base,
                outcome: 'skipped',
                reason: `期间早于启用月份（${startMonth}）`,
                amount: '0.00',
                accumulatedAfter: card.accumulated_depreciation,
                netValueAfter: card.net_book_value,
              });
              continue;
            }
            const existing = await repo.findDepreciationByAssetPeriod(tx.client, card.id, cmd.period);
            if (existing) {
              items.push({
                ...base,
                outcome: 'skipped',
                reason: '本期已计提',
                amount: '0.00',
                accumulatedAfter: card.accumulated_depreciation,
                netValueAfter: card.net_book_value,
              });
              continue;
            }
            const calc = computeMonthlyDepreciation({
              method: card.depreciation_method,
              originalValue: card.original_value,
              residualRate: card.residual_rate,
              usefulLifeYears: card.useful_life_years,
              accumulatedDepreciation: card.accumulated_depreciation,
              netBookValue: card.net_book_value,
            });
            if (calc.amount === '0.00') {
              items.push({
                ...base,
                outcome: 'skipped',
                reason: '已提足折旧',
                amount: '0.00',
                accumulatedAfter: card.accumulated_depreciation,
                netValueAfter: card.net_book_value,
              });
              continue;
            }
            const entryId = newId(DEPRECIATION_ID_PREFIX);
            let newVersion: number;
            try {
              await repo.insertDepreciationEntry(tx.client, {
                id: entryId,
                assetId: card.id,
                period: cmd.period,
                method: card.depreciation_method,
                amount: calc.amount,
                accumulatedAfter: calc.accumulatedAfter,
                netValueAfter: calc.netValueAfter,
                note: cmd.note,
                createdBy: principal.userId,
              });
              const fields = repo.assetDepreciationFieldsSet(calc.accumulatedAfter, calc.netValueAfter);
              newVersion = await tx.updateWithVersion('finance_fixed_assets', card.id, card.version, fields.setSql, fields.params);
            } catch (err) {
              if (isCheckViolation(err)) throw checkError(err);
              throw err;
            }
            await repo.insertHistory(tx.client, {
              assetId: card.id,
              assetVersion: newVersion,
              action: 'depreciation',
              fromStatus: card.status,
              toStatus: card.status,
              operatorId: principal.userId,
              operatorName: opName,
              comment: `批量计提 ${cmd.period} 折旧 ${calc.amount} 元`,
            });
            await tx.audit({
              action: 'fixed_asset.depreciation.accrue',
              entity: DEPRECIATION_ENTITY,
              entityId: entryId,
              entityVersion: 1,
              summary: '计提固定资产折旧（批量）',
              detail: { assetId: card.id, period: cmd.period, amount: calc.amount, assetVersion: newVersion, batch: true },
            });
            await tx.outbox({
              eventType: 'fixed_asset.depreciation.accrued',
              entity: DEPRECIATION_ENTITY,
              entityId: entryId,
              entityVersion: 1,
              payload: { assetId: card.id, period: cmd.period, amount: calc.amount, assetVersion: newVersion, batch: true },
            });
            items.push({
              ...base,
              outcome: 'accrued',
              reason: '',
              amount: calc.amount,
              accumulatedAfter: calc.accumulatedAfter,
              netValueAfter: calc.netValueAfter,
            });
          }
          if (!cmd.period) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '期间格式应为 YYYY-MM', { field: 'period' });
          const accrued = items.filter((i) => i.outcome === 'accrued').length;
          const skipped = items.length - accrued;
          const result: BatchDepreciateResult = { period: cmd.period, total: items.length, accrued, skipped, items };
          await tx.audit({
            action: 'fixed_asset.depreciation.batch',
            entity: ASSET_ENTITY,
            entityId: cmd.period,
            entityVersion: 1,
            summary: `批量计提 ${cmd.period} 折旧`,
            detail: { period: cmd.period, total: result.total, accrued: result.accrued, skipped: result.skipped, note: cmd.note },
          });
          await tx.outbox({
            eventType: 'fixed_asset.depreciation.batch_accrued',
            entity: ASSET_ENTITY,
            entityId: cmd.period,
            entityVersion: 1,
            payload: { period: cmd.period, total: result.total, accrued: result.accrued, skipped: result.skipped },
          });
          return result;
        },
      },
    );
    return { result: res.result, replayed: res.replayed };
  }
}
