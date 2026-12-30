/**
 * incentive 写命令（兑换商品维护 + 兑换申请提交）：全部走 runCommand。
 * 并发防超兑：提交时按 reward_id / user_id 行锁（SELECT … FOR UPDATE）校验库存与余额，
 * 再同事务扣减库存、扣减积分账户（total_earned = balance + total_spent 恒等）、写 redeem 流水（只追加）。
 * 审核/发放/核销/驳回/取消动作见 commands-redemption-actions.ts。
 */
import { runCommand } from '../../kernel/command.js';
import { ERROR_CODES, conflict, unprocessable } from '../../shared/errors.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  ACCOUNT_ID_PREFIX,
  INCENTIVE_COMMANDS,
  LEDGER_ID_PREFIX,
  REDEMPTION_ENTITY,
  REDEMPTION_ID_PREFIX,
  REWARD_ENTITY,
  REWARD_ID_PREFIX,
} from './constants.js';
import * as repo from './repository.js';
import * as rRepo from './repository-rewards.js';
import type { AccountRow } from './repository.js';
import type { RewardRow } from './repository-rewards.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { CreateRedemptionBody, CreateRewardBody, ToggleRewardBody, UpdateRewardBody } from './schema.js';
import {
  applyRedeem,
  baseCtx,
  checkError,
  insufficientPoints,
  isCheckViolation,
  isForeignKeyViolation,
  isUniqueViolation,
  invalidTransition,
  newId,
  outOfStock,
  rewardNotFound,
  shanghaiToday,
  versionConflict,
} from './command-helpers.js';

export class RewardAndRedemptionCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  private get runDeps(): CommandDeps {
    return this.deps();
  }

  // ---------- 兑换商品 ----------

  async createReward(principal: RequestPrincipal, body: CreateRewardBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        code: body.code, name: body.name, category: body.category, pointsCost: body.pointsCost,
        stock: body.stock, description: body.description, isActive: body.isActive,
      },
      {
        name: INCENTIVE_COMMANDS.REWARD_CREATE,
        async execute(tx, cmd) {
          if ((await rRepo.countRewardsByCode(tx.client, cmd.code)) > 0) {
            throw conflict(ERROR_CODES.CONFLICT, '商品编号已存在', { field: 'code' });
          }
          const id = newId(REWARD_ID_PREFIX);
          try {
            await rRepo.insertReward(tx.client, {
              id, code: cmd.code, name: cmd.name, category: cmd.category, pointsCost: cmd.pointsCost,
              stock: cmd.stock, description: cmd.description, isActive: cmd.isActive, createdBy: principal.userId,
            });
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '商品编号已存在', { field: 'code' });
            if (isForeignKeyViolation(err)) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '创建人不存在', { field: 'createdBy' });
            throw err;
          }
          await tx.audit({
            action: 'incentive.reward.create', entity: REWARD_ENTITY, entityId: id, entityVersion: 1, summary: '新建兑换商品',
            detail: { code: cmd.code, name: cmd.name, category: cmd.category, pointsCost: cmd.pointsCost, stock: cmd.stock },
          });
          await tx.outbox({
            eventType: 'incentive.reward.created', entity: REWARD_ENTITY, entityId: id, entityVersion: 1,
            payload: { code: cmd.code, pointsCost: cmd.pointsCost, stock: cmd.stock, isActive: cmd.isActive },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async updateReward(principal: RequestPrincipal, id: string, body: UpdateRewardBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        rewardId: id, expectedVersion: body.expectedVersion, code: body.code, name: body.name, category: body.category,
        pointsCost: body.pointsCost, stock: body.stock, description: body.description,
      },
      {
        name: INCENTIVE_COMMANDS.REWARD_UPDATE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<RewardRow>('incentive_rewards', cmd.rewardId);
          if (!locked) throw rewardNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (cmd.code !== locked.code && (await rRepo.countRewardsByCode(tx.client, cmd.code, cmd.rewardId)) > 0) {
            throw conflict(ERROR_CODES.CONFLICT, '商品编号已存在', { field: 'code' });
          }
          const fields = rRepo.rewardFieldsSet(
            { code: cmd.code, name: cmd.name, category: cmd.category, pointsCost: cmd.pointsCost, stock: cmd.stock, description: cmd.description },
            principal.userId,
          );
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('incentive_rewards', cmd.rewardId, locked.version, fields.setSql, fields.params);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '商品编号已存在', { field: 'code' });
            if (isForeignKeyViolation(err)) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '更新人不存在');
            throw err;
          }
          await tx.audit({
            action: 'incentive.reward.update', entity: REWARD_ENTITY, entityId: cmd.rewardId, entityVersion: newVersion, summary: '编辑兑换商品',
            detail: { code: cmd.code, name: cmd.name, pointsCost: cmd.pointsCost, stock: cmd.stock },
          });
          await tx.outbox({
            eventType: 'incentive.reward.updated', entity: REWARD_ENTITY, entityId: cmd.rewardId, entityVersion: newVersion,
            payload: { code: cmd.code, pointsCost: cmd.pointsCost, stock: cmd.stock, isActive: locked.is_active },
          });
          return { id: cmd.rewardId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async toggleReward(principal: RequestPrincipal, id: string, body: ToggleRewardBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), rewardId: id, expectedVersion: body.expectedVersion },
      {
        name: INCENTIVE_COMMANDS.REWARD_TOGGLE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<RewardRow>('incentive_rewards', cmd.rewardId);
          if (!locked) throw rewardNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          const next = !locked.is_active;
          const fields = rRepo.rewardActiveFieldsSet(next, principal.userId);
          const newVersion = await tx.updateWithVersion('incentive_rewards', cmd.rewardId, locked.version, fields.setSql, fields.params);
          await tx.audit({
            action: 'incentive.reward.toggle', entity: REWARD_ENTITY, entityId: cmd.rewardId, entityVersion: newVersion,
            summary: next ? '上架兑换商品' : '下架兑换商品', detail: { code: locked.code, fromActive: locked.is_active, toActive: next },
          });
          await tx.outbox({
            eventType: 'incentive.reward.toggled', entity: REWARD_ENTITY, entityId: cmd.rewardId, entityVersion: newVersion,
            payload: { code: locked.code, isActive: next },
          });
          return { id: cmd.rewardId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  // ---------- 兑换申请提交 ----------

  async createRedemption(principal: RequestPrincipal, body: CreateRedemptionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), rewardId: body.rewardId, quantity: body.quantity, remark: body.remark },
      {
        name: INCENTIVE_COMMANDS.REDEMPTION_CREATE,
        async execute(tx, cmd) {
          // 1) 锁商品行：防并发超兑（库存校验 + 扣减在同一临界区）
          const reward = await tx.lockById<RewardRow>('incentive_rewards', cmd.rewardId);
          if (!reward) throw rewardNotFound();
          if (!reward.is_active) throw invalidTransition('兑换商品已下架，不可兑换');
          if (reward.stock < cmd.quantity) throw outOfStock(reward.stock, cmd.quantity);
          const total = reward.points_cost * cmd.quantity;
          if (!Number.isSafeInteger(total) || total <= 0 || total > 1000000) {
            throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '兑换总积分超出单笔范围', { field: 'quantity' });
          }
          // 2) 锁当前用户积分账户行（不存在则创建后再锁）
          let account = await tx.lockById<AccountRow>('incentive_accounts', principal.userId, 'user_id');
          if (!account) {
            const newAccountId = newId(ACCOUNT_ID_PREFIX);
            try {
              await repo.insertAccount(tx.client, {
                id: newAccountId, userId: principal.userId,
                departmentId: await repo.findUserDepartment(tx.client, principal.userId),
                balance: 0, totalEarned: 0, totalSpent: 0,
              });
            } catch (err) {
              if (!isUniqueViolation(err)) {
                if (isCheckViolation(err)) throw checkError(err);
                if (isForeignKeyViolation(err)) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '用户不存在', { field: 'userId' });
                throw err;
              }
            }
            account = await tx.lockById<AccountRow>('incentive_accounts', principal.userId, 'user_id');
          }
          if (!account) throw new Error('account lock failed');
          const change = applyRedeem(
            { balance: account.balance, totalEarned: account.total_earned, totalSpent: account.total_spent },
            reward.points_cost,
            cmd.quantity,
          );
          if (!change.ok) throw insufficientPoints(account.balance, total);

          // 3) 扣减库存 + 累加已兑换数（行已 FOR UPDATE 锁定；version 由 updateWithVersion 递增，不做陈旧版本比对）
          const stockFields = rRepo.rewardStockFieldsSet(reward.stock - cmd.quantity, reward.redeemed_count + cmd.quantity);
          let rewardVersion: number;
          try {
            rewardVersion = await tx.updateWithVersion('incentive_rewards', reward.id, reward.version, stockFields.setSql, stockFields.params);
          } catch (err) {
            if (isCheckViolation(err)) throw outOfStock(reward.stock, cmd.quantity);
            throw err;
          }

          // 4) 扣减积分账户（乐观锁 version）
          const acctFields = repo.accountFieldsSet({ ...change.change });
          let acctVersion: number;
          try {
            acctVersion = await tx.updateWithVersion('incentive_accounts', account.id, account.version, acctFields.setSql, acctFields.params);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }

          // 5) 新建兑换单（pending_review；reward_name/points_cost 为提交时快照）
          const redemptionId = newId(REDEMPTION_ID_PREFIX);
          const departmentId = account.department_id;
          try {
            await rRepo.insertRedemption(tx.client, {
              id: redemptionId, rewardId: reward.id, rewardName: reward.name, accountId: account.id,
              userId: principal.userId, departmentId, pointsCost: reward.points_cost, quantity: cmd.quantity,
              totalPoints: total, remark: cmd.remark,
            });
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            if (isForeignKeyViolation(err)) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联数据不存在');
            throw err;
          }

          // 6) 写兑换扣减流水（redeem 为负分；source_id=兑换单号用于防重复退回）
          const ledgerId = newId(LEDGER_ID_PREFIX);
          try {
            await repo.insertLedger(tx.client, {
              id: ledgerId, accountId: account.id, userId: principal.userId, departmentId, entryType: 'redeem',
              points: -total, balanceAfter: change.change.balance, sourceType: 'redemption', sourceId: redemptionId,
              ruleId: null, redemptionId, operatorId: principal.userId, occurredOn: shanghaiToday(),
              note: `兑换 ${reward.name} ×${cmd.quantity}`,
            });
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '兑换扣减流水重复');
            if (isForeignKeyViolation(err)) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联数据不存在');
            throw err;
          }

          await tx.audit({
            action: 'incentive.redemption.create', entity: REDEMPTION_ENTITY, entityId: redemptionId, entityVersion: 1,
            summary: '提交兑换申请',
            detail: { rewardId: reward.id, rewardName: reward.name, quantity: cmd.quantity, totalPoints: total, balanceAfter: change.change.balance, ledgerId },
          });
          await tx.outbox({
            eventType: 'incentive.redemption.created', entity: REDEMPTION_ENTITY, entityId: redemptionId, entityVersion: 1,
            payload: { rewardId: reward.id, userId: principal.userId, quantity: cmd.quantity, totalPoints: total, rewardVersion, acctVersion },
          });
          return { id: redemptionId, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}
