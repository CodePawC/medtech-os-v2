/**
 * incentive 写命令（积分规则维护 + 积分发放/人工调整）：全部走 runCommand。
 * 并发/幂等：账户行 SELECT … FOR UPDATE（按 user_id 锁定）；来源 + 类型部分唯一索引防重复发放；
 * 发放/调整事务内同步写流水（只追加）与账户汇总（total_earned = balance + total_spent 恒等）。
 */
import { runCommand } from '../../kernel/command.js';
import { ERROR_CODES, conflict, unprocessable } from '../../shared/errors.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  ACCOUNT_ENTITY,
  ACCOUNT_ID_PREFIX,
  INCENTIVE_COMMANDS,
  LEDGER_ENTITY,
  LEDGER_ID_PREFIX,
  RULE_ENTITY,
  RULE_ID_PREFIX,
  type LedgerSourceType,
} from './constants.js';
import * as repo from './repository.js';
import type { AccountRow, RuleRow } from './repository.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { AdjustPointsBody, AwardPointsBody, CreateRuleBody, ToggleRuleBody, UpdateRuleBody } from './schema.js';
import {
  applyAdjust,
  applyEarn,
  baseCtx,
  checkError,
  duplicateAward,
  isCheckViolation,
  isForeignKeyViolation,
  isUniqueViolation,
  isUniqueViolationOn,
  ledgerNotFound,
  newId,
  ruleNotFound,
  shanghaiToday,
  versionConflict,
} from './command-helpers.js';
import { exceedsMonthlyCap, periodRange } from './calc.js';

const SOURCE_KEY = 'incentive_ledger_source_key';

export class RuleAndPointsCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  private get runDeps(): CommandDeps {
    return this.deps();
  }

  async createRule(principal: RequestPrincipal, body: CreateRuleBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        code: body.code,
        name: body.name,
        category: body.category,
        points: body.points,
        maxPerMonth: body.maxPerMonth,
        description: body.description,
        isActive: body.isActive,
      },
      {
        name: INCENTIVE_COMMANDS.RULE_CREATE,
        async execute(tx, cmd) {
          if ((await repo.countRulesByCode(tx.client, cmd.code)) > 0) {
            throw conflict(ERROR_CODES.CONFLICT, '规则编码已存在', { field: 'code' });
          }
          const id = newId(RULE_ID_PREFIX);
          try {
            await repo.insertRule(tx.client, {
              id, code: cmd.code, name: cmd.name, category: cmd.category, points: cmd.points,
              maxPerMonth: cmd.maxPerMonth, description: cmd.description, isActive: cmd.isActive, createdBy: principal.userId,
            });
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '规则编码已存在', { field: 'code' });
            if (isForeignKeyViolation(err)) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '创建人不存在', { field: 'createdBy' });
            throw err;
          }
          await tx.audit({
            action: 'incentive.rule.create',
            entity: RULE_ENTITY, entityId: id, entityVersion: 1, summary: '新建积分规则',
            detail: { code: cmd.code, name: cmd.name, category: cmd.category, points: cmd.points, maxPerMonth: cmd.maxPerMonth },
          });
          await tx.outbox({
            eventType: 'incentive.rule.created',
            entity: RULE_ENTITY, entityId: id, entityVersion: 1,
            payload: { code: cmd.code, category: cmd.category, points: cmd.points, isActive: cmd.isActive },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async updateRule(principal: RequestPrincipal, id: string, body: UpdateRuleBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        ruleId: id,
        expectedVersion: body.expectedVersion,
        code: body.code,
        name: body.name,
        category: body.category,
        points: body.points,
        maxPerMonth: body.maxPerMonth,
        description: body.description,
      },
      {
        name: INCENTIVE_COMMANDS.RULE_UPDATE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<RuleRow>('incentive_point_rules', cmd.ruleId);
          if (!locked) throw ruleNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (cmd.code !== locked.code && (await repo.countRulesByCode(tx.client, cmd.code, cmd.ruleId)) > 0) {
            throw conflict(ERROR_CODES.CONFLICT, '规则编码已存在', { field: 'code' });
          }
          const fields = repo.ruleFieldsSet(
            { code: cmd.code, name: cmd.name, category: cmd.category, points: cmd.points, maxPerMonth: cmd.maxPerMonth, description: cmd.description },
            principal.userId,
          );
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('incentive_point_rules', cmd.ruleId, locked.version, fields.setSql, fields.params);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '规则编码已存在', { field: 'code' });
            if (isForeignKeyViolation(err)) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '更新人不存在');
            throw err;
          }
          await tx.audit({
            action: 'incentive.rule.update',
            entity: RULE_ENTITY,
            entityId: cmd.ruleId,
            entityVersion: newVersion,
            summary: '编辑积分规则',
            detail: { code: cmd.code, name: cmd.name, points: cmd.points, maxPerMonth: cmd.maxPerMonth },
          });
          await tx.outbox({
            eventType: 'incentive.rule.updated',
            entity: RULE_ENTITY,
            entityId: cmd.ruleId,
            entityVersion: newVersion,
            payload: { code: cmd.code, points: cmd.points, isActive: locked.is_active },
          });
          return { id: cmd.ruleId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async toggleRule(principal: RequestPrincipal, id: string, body: ToggleRuleBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(this.runDeps, { ...baseCtx(principal, reqCtx), ruleId: id, expectedVersion: body.expectedVersion }, {
        name: INCENTIVE_COMMANDS.RULE_TOGGLE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<RuleRow>('incentive_point_rules', cmd.ruleId);
          if (!locked) throw ruleNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          const next = !locked.is_active;
          const fields = repo.ruleActiveFieldsSet(next, principal.userId);
          const newVersion = await tx.updateWithVersion('incentive_point_rules', cmd.ruleId, locked.version, fields.setSql, fields.params);
          await tx.audit({
            action: 'incentive.rule.toggle',
            entity: RULE_ENTITY,
            entityId: cmd.ruleId,
            entityVersion: newVersion,
            summary: next ? '启用积分规则' : '停用积分规则',
            detail: { code: locked.code, fromActive: locked.is_active, toActive: next },
          });
          await tx.outbox({
            eventType: 'incentive.rule.toggled',
            entity: RULE_ENTITY,
            entityId: cmd.ruleId,
            entityVersion: newVersion,
            payload: { code: locked.code, isActive: next },
          });
          return { id: cmd.ruleId, version: newVersion };
        },
      });
    return { id: res.result.id, replayed: res.replayed };
  }

  async award(principal: RequestPrincipal, body: AwardPointsBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        userId: body.userId,
        ruleId: body.ruleId,
        points: body.points,
        sourceType: body.sourceType,
        sourceId: body.sourceId,
        occurredOn: body.occurredOn,
        note: body.note,
      },
      {
        name: INCENTIVE_COMMANDS.POINTS_AWARD,
        async execute(tx, cmd) {
          if (!(await repo.userExists(tx.client, cmd.userId))) {
            throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '目标用户不存在', { field: 'userId' });
          }
          let rule: RuleRow | undefined;
          if (cmd.ruleId) {
            const lockedRule = await tx.lockById<RuleRow>('incentive_point_rules', cmd.ruleId);
            if (!lockedRule) throw ruleNotFound();
            if (!lockedRule.is_active) throw unprocessable(ERROR_CODES.STATE_INVALID_TRANSITION, '积分规则已停用，不可发放', { ruleId: cmd.ruleId });
            rule = lockedRule;
          }
          const points = cmd.points ?? rule?.points;
          if (points === undefined || points <= 0) {
            throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '未指定规则时必须填写发放积分', { field: 'points' });
          }
          const sourceType: LedgerSourceType = cmd.sourceType ?? (rule ? 'rule' : 'manual');
          const sourceId = cmd.sourceId.trim();
          const occurredOn = cmd.occurredOn ?? shanghaiToday();
          if (sourceId !== '') {
            const dup = await repo.findAnyLedgerBySource(tx.client, sourceType, sourceId, 'earn');
            if (dup) throw duplicateAward();
          }
          if (rule && rule.max_per_month !== null) {
            const range = periodRange(occurredOn.slice(0, 7));
            if (!range) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '发生日期格式不正确', { field: 'occurredOn' });
            const already = await repo.sumEarnedInMonth(tx.client, cmd.userId, range.from, range.to);
            if (exceedsMonthlyCap(already, points, rule.max_per_month)) {
              throw unprocessable(ERROR_CODES.STATE_GUARD_FAILED, `超过规则每月上限（${rule.max_per_month} 次）`, {
                maxPerMonth: rule.max_per_month,
                alreadyEarnedThisMonth: already,
                pointsToAward: points,
              });
            }
          }
          // 账户：按 user_id 行锁（不存在则创建；并发首建由唯一索引兜底，冲突后重锁）
          let account = await tx.lockById<AccountRow>('incentive_accounts', cmd.userId, 'user_id');
          const departmentId = account?.department_id ?? (await repo.findUserDepartment(tx.client, cmd.userId));
          if (!account) {
            const newAccountId = newId(ACCOUNT_ID_PREFIX);
            try {
              await repo.insertAccount(tx.client, { id: newAccountId, userId: cmd.userId, departmentId, balance: 0, totalEarned: 0, totalSpent: 0 });
            } catch (err) {
              if (!isUniqueViolation(err)) {
                if (isCheckViolation(err)) throw checkError(err);
                if (isForeignKeyViolation(err)) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '目标用户不存在', { field: 'userId' });
                throw err;
              }
            }
            account = await tx.lockById<AccountRow>('incentive_accounts', cmd.userId, 'user_id');
          }
          if (!account) throw new Error('account lock failed');
          const change = applyEarn({ balance: account.balance, totalEarned: account.total_earned, totalSpent: account.total_spent }, points);
          if (!change.ok) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, change.reason, { field: 'points' });
          const acctFields = repo.accountFieldsSet({ ...change.change });
          let acctVersion: number;
          try {
            acctVersion = await tx.updateWithVersion('incentive_accounts', account.id, account.version, acctFields.setSql, acctFields.params);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          const ledgerId = newId(LEDGER_ID_PREFIX);
          try {
            await repo.insertLedger(tx.client, {
              id: ledgerId,
              accountId: account.id,
              userId: cmd.userId,
              departmentId,
              entryType: 'earn',
              points,
              balanceAfter: change.change.balance,
              sourceType,
              sourceId,
              ruleId: rule ? rule.id : null,
              redemptionId: null,
              operatorId: principal.userId,
              occurredOn,
              note: cmd.note,
            });
          } catch (err) {
            if (isUniqueViolationOn(err, SOURCE_KEY)) throw duplicateAward();
            if (isCheckViolation(err)) throw checkError(err);
            if (isForeignKeyViolation(err)) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联数据不存在');
            throw err;
          }
          await tx.audit({
            action: 'incentive.points.award',
            entity: LEDGER_ENTITY,
            entityId: ledgerId,
            entityVersion: 1,
            summary: '发放积分',
            detail: { userId: cmd.userId, points, ruleId: rule?.id ?? null, sourceType, sourceId, balanceAfter: change.change.balance },
          });
          await tx.outbox({
            eventType: 'incentive.points.awarded',
            entity: ACCOUNT_ENTITY,
            entityId: account.id,
            entityVersion: acctVersion,
            payload: { ledgerId, userId: cmd.userId, points, balanceAfter: change.change.balance },
          });
          return { id: ledgerId, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async adjust(principal: RequestPrincipal, body: AdjustPointsBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        userId: body.userId,
        points: body.points,
        occurredOn: body.occurredOn,
        note: body.note,
      },
      {
        name: INCENTIVE_COMMANDS.POINTS_ADJUST,
        async execute(tx, cmd) {
          if (!(await repo.userExists(tx.client, cmd.userId))) {
            throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '目标用户不存在', { field: 'userId' });
          }
          const account = await tx.lockById<AccountRow>('incentive_accounts', cmd.userId, 'user_id');
          if (!account) throw ledgerNotFound();
          const occurredOn = cmd.occurredOn ?? shanghaiToday();
          const change = applyAdjust({ balance: account.balance, totalEarned: account.total_earned, totalSpent: account.total_spent }, cmd.points);
          if (!change.ok) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, change.reason, { field: 'points', available: account.balance });
          const acctFields = repo.accountFieldsSet({ ...change.change });
          let acctVersion: number;
          try {
            acctVersion = await tx.updateWithVersion('incentive_accounts', account.id, account.version, acctFields.setSql, acctFields.params);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          const ledgerId = newId(LEDGER_ID_PREFIX);
          try {
            await repo.insertLedger(tx.client, {
              id: ledgerId,
              accountId: account.id,
              userId: cmd.userId,
              departmentId: account.department_id,
              entryType: 'adjust',
              points: cmd.points,
              balanceAfter: change.change.balance,
              sourceType: 'manual',
              sourceId: '',
              ruleId: null,
              redemptionId: null,
              operatorId: principal.userId,
              occurredOn,
              note: cmd.note,
            });
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            if (isForeignKeyViolation(err)) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联数据不存在');
            throw err;
          }
          await tx.audit({
            action: 'incentive.points.adjust',
            entity: LEDGER_ENTITY,
            entityId: ledgerId,
            entityVersion: 1,
            summary: '人工调整积分',
            detail: { userId: cmd.userId, points: cmd.points, balanceAfter: change.change.balance, note: cmd.note },
          });
          await tx.outbox({
            eventType: 'incentive.points.adjusted',
            entity: ACCOUNT_ENTITY,
            entityId: account.id,
            entityVersion: acctVersion,
            payload: { ledgerId, userId: cmd.userId, points: cmd.points, balanceAfter: change.change.balance },
          });
          return { id: ledgerId, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}