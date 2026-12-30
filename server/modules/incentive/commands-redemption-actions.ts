/**
 * incentive 写命令（兑换单审核/发放/核销/取消）：全部走 runCommand。
 * 状态机：pending_review →(approve) approved →(issue) issued →(verify) verified；
 * pending_review →(reject) rejected（退分退库存）；pending_review|approved →(cancel) cancelled（退分退库存）。
 * 退款流水 source_type='redemption' + source_id=兑换单号 + entry_type='refund'，由部分唯一索引防重复退回；
 * 退分与退库存与状态变更同一事务（账户/商品行锁 + version 乐观锁）。
 */
import { runCommand } from '../../kernel/command.js';
import { ERROR_CODES, conflict, unprocessable } from '../../shared/errors.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { INCENTIVE_COMMANDS, LEDGER_ID_PREFIX, REDEMPTION_ENTITY } from './constants.js';
import * as repo from './repository.js';
import * as rRepo from './repository-rewards.js';
import type { AccountRow } from './repository.js';
import type { RedemptionRow, RewardRow } from './repository-rewards.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { RedemptionActionBody } from './schema.js';
import {
  applyRefund,
  baseCtx,
  checkError,
  isCheckViolation,
  isForeignKeyViolation,
  isUniqueViolationOn,
  invalidTransition,
  newId,
  redemptionNotFound,
  rewardNotFound,
  shanghaiToday,
  versionConflict,
} from './command-helpers.js';
import { REDEMPTION_TRANSITIONS, canTransition } from './calc.js';

const SOURCE_KEY = 'incentive_ledger_source_key';

export class RedemptionActionCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  private get runDeps(): CommandDeps {
    return this.deps();
  }

  async action(principal: RequestPrincipal, id: string, body: RedemptionActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        redemptionId: id,
        action: body.action,
        expectedVersion: body.expectedVersion,
        reviewNote: body.reviewNote,
      },
      {
        name: INCENTIVE_COMMANDS.REDEMPTION_ACTION,
        async execute(tx, cmd) {
          const locked = await tx.lockById<RedemptionRow>('incentive_redemptions', cmd.redemptionId);
          if (!locked) throw redemptionNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          const trans = REDEMPTION_TRANSITIONS[cmd.action];
          if (!canTransition(locked.status, cmd.action)) {
            throw invalidTransition(`当前状态「${locked.status}」不可执行「${trans.label}」`);
          }
          let newVersion: number;
          let refundLedgerId: string | null = null;
          let balanceAfter: number | null = null;

          if (cmd.action === 'approve' || cmd.action === 'reject') {
            const fields = rRepo.redemptionReviewFieldsSet(trans.to, cmd.reviewNote, principal.userId);
            newVersion = await tx.updateWithVersion('incentive_redemptions', cmd.redemptionId, locked.version, fields.setSql, fields.params);
          } else if (cmd.action === 'issue') {
            const fields = rRepo.redemptionIssueFieldsSet(trans.to, principal.userId);
            newVersion = await tx.updateWithVersion('incentive_redemptions', cmd.redemptionId, locked.version, fields.setSql, fields.params);
          } else if (cmd.action === 'verify') {
            const fields = rRepo.redemptionVerifyFieldsSet(trans.to, principal.userId);
            newVersion = await tx.updateWithVersion('incentive_redemptions', cmd.redemptionId, locked.version, fields.setSql, fields.params);
          } else {
            const fields = rRepo.redemptionCancelFieldsSet(trans.to, principal.userId);
            newVersion = await tx.updateWithVersion('incentive_redemptions', cmd.redemptionId, locked.version, fields.setSql, fields.params);
          }

          // 驳回/取消：同事务退回积分与库存（账户行锁 + 退款流水 + 商品库存回滚）
          if (trans.refunds) {
            const account = await tx.lockById<AccountRow>('incentive_accounts', locked.account_id);
            if (!account) throw new Error('redemption account missing');
            const change = applyRefund(
              { balance: account.balance, totalEarned: account.total_earned, totalSpent: account.total_spent },
              locked.total_points,
            );
            if (!change.ok) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, change.reason);
            const acctFields = repo.accountFieldsSet({ ...change.change });
            try {
              await tx.updateWithVersion('incentive_accounts', account.id, account.version, acctFields.setSql, acctFields.params);
            } catch (err) {
              if (isCheckViolation(err)) throw checkError(err);
              throw err;
            }
            balanceAfter = change.change.balance;
            const reward = await tx.lockById<RewardRow>('incentive_rewards', locked.reward_id);
            if (!reward) throw rewardNotFound();
            const stockFields = rRepo.rewardStockFieldsSet(reward.stock + locked.quantity, Math.max(0, reward.redeemed_count - locked.quantity));
            try {
              await tx.updateWithVersion('incentive_rewards', reward.id, reward.version, stockFields.setSql, stockFields.params);
            } catch (err) {
              if (isCheckViolation(err)) throw checkError(err);
              throw err;
            }
            refundLedgerId = newId(LEDGER_ID_PREFIX);
            try {
              await repo.insertLedger(tx.client, {
                id: refundLedgerId,
                accountId: account.id,
                userId: locked.user_id,
                departmentId: locked.department_id,
                entryType: 'refund',
                points: locked.total_points,
                balanceAfter: change.change.balance,
                sourceType: 'redemption',
                sourceId: locked.id,
                ruleId: null,
                redemptionId: locked.id,
                operatorId: principal.userId,
                occurredOn: shanghaiToday(),
                note: `兑换${cmd.action === 'reject' ? '驳回' : '取消'}退回 ${locked.reward_name} ×${locked.quantity}`,
              });
            } catch (err) {
              if (isUniqueViolationOn(err, SOURCE_KEY)) throw conflict(ERROR_CODES.CONFLICT, '该兑换单已退回积分');
              if (isCheckViolation(err)) throw checkError(err);
              if (isForeignKeyViolation(err)) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联数据不存在');
              throw err;
            }
          }

          await tx.audit({
            action: `incentive.redemption.${cmd.action}`,
            entity: REDEMPTION_ENTITY,
            entityId: cmd.redemptionId,
            entityVersion: newVersion,
            summary: trans.label,
            detail: {
              fromStatus: locked.status,
              toStatus: trans.to,
              reviewNote: cmd.reviewNote,
              refundedPoints: trans.refunds ? locked.total_points : 0,
              refundLedgerId,
              balanceAfter,
            },
          });
          await tx.outbox({
            eventType: `incentive.redemption.${trans.to}`,
            entity: REDEMPTION_ENTITY,
            entityId: cmd.redemptionId,
            entityVersion: newVersion,
            payload: {
              rewardId: locked.reward_id,
              userId: locked.user_id,
              action: cmd.action,
              fromStatus: locked.status,
              toStatus: trans.to,
              refundedPoints: trans.refunds ? locked.total_points : 0,
            },
          });
          return { id: cmd.redemptionId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}
