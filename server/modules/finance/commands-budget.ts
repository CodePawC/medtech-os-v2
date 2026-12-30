/**
 * finance 写命令（预算编制与执行）：全部走 runCommand。
 * 预算状态机：draft →(approve) approved →(start_execution) executing →(close) closed；approved →(close) closed。
 * closed 为终态只读（不可编辑/登记执行）。
 * 执行登记：仅 approved/executing 可登记；已执行金额累加（允许超过预算金额以触发超支预警，view-model 计算）；
 * 首次登记执行时 approved 自动转为 executing。
 */
import { runCommand } from '../../kernel/command.js';
import { ERROR_CODES, conflict, unprocessable } from '../../shared/errors.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  BUDGET_ENTITY,
  BUDGET_ID_PREFIX,
  FINANCE_COMMANDS,
  type BudgetAction,
  type BudgetStatus,
} from './constants.js';
import * as repo from './repository-budget.js';
import * as baseRepo from './repository.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { BudgetExecutionBody, BudgetStatusBody, CreateBudgetBody, UpdateBudgetBody } from './schema.js';
import {
  baseCtx,
  budgetNotFound,
  checkError,
  invalidTransition,
  isCheckViolation,
  isForeignKeyViolation,
  isUniqueViolation,
  newId,
  versionConflict,
} from './command-helpers.js';
import { centsToMoney, moneyToCents } from './view-model.js';

const STATUS_TRANSITIONS: Record<BudgetAction, { from: readonly BudgetStatus[]; to: BudgetStatus; label: string }> = {
  approve: { from: ['draft'], to: 'approved', label: '批准预算' },
  start_execution: { from: ['approved'], to: 'executing', label: '开始执行' },
  close: { from: ['approved', 'executing'], to: 'closed', label: '关闭预算' },
};

export class BudgetCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  private get runDeps(): CommandDeps {
    return this.deps();
  }

  async create(principal: RequestPrincipal, body: CreateBudgetBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        code: body.code,
        name: body.name,
        year: body.year,
        department: body.department,
        projectId: body.projectId,
        category: body.category,
        amount: body.amount,
        status: body.status,
        remark: body.remark,
      },
      {
        name: FINANCE_COMMANDS.BUDGET_CREATE,
        async execute(tx, cmd) {
          if ((await repo.countBudgetsByCode(tx.client, cmd.code)) > 0) {
            throw conflict(ERROR_CODES.CONFLICT, '预算编号已存在', { field: 'code' });
          }
          if (cmd.projectId && !(await baseRepo.projectExists(tx.client, cmd.projectId))) {
            throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联项目不存在', { field: 'projectId' });
          }
          const id = newId(BUDGET_ID_PREFIX);
          try {
            await repo.insertBudget(tx.client, {
              id,
              code: cmd.code,
              name: cmd.name,
              year: cmd.year,
              department: cmd.department,
              projectId: cmd.projectId,
              category: cmd.category,
              amount: cmd.amount,
              status: cmd.status,
              remark: cmd.remark,
              createdBy: principal.userId,
            });
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '预算编号已存在', { field: 'code' });
            if (isForeignKeyViolation(err)) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联数据不存在', { field: 'projectId' });
            throw err;
          }
          await tx.audit({
            action: 'finance.budget.create',
            entity: BUDGET_ENTITY,
            entityId: id,
            entityVersion: 1,
            summary: '新建预算',
            detail: { code: cmd.code, name: cmd.name, year: cmd.year, amount: cmd.amount },
          });
          await tx.outbox({
            eventType: 'finance.budget.created',
            entity: BUDGET_ENTITY,
            entityId: id,
            entityVersion: 1,
            payload: { status: cmd.status, year: cmd.year, amount: cmd.amount },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async update(principal: RequestPrincipal, id: string, body: UpdateBudgetBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        budgetId: id,
        expectedVersion: body.expectedVersion,
        code: body.code,
        name: body.name,
        year: body.year,
        department: body.department,
        projectId: body.projectId,
        category: body.category,
        amount: body.amount,
        remark: body.remark,
      },
      {
        name: FINANCE_COMMANDS.BUDGET_UPDATE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.BudgetRow>('finance_budgets', cmd.budgetId);
          if (!locked) throw budgetNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status === 'closed') throw invalidTransition('已关闭预算为只读，不可编辑');
          if (cmd.code !== locked.code && (await repo.countBudgetsByCode(tx.client, cmd.code, cmd.budgetId)) > 0) {
            throw conflict(ERROR_CODES.CONFLICT, '预算编号已存在', { field: 'code' });
          }
          if (cmd.projectId && cmd.projectId !== locked.project_id && !(await baseRepo.projectExists(tx.client, cmd.projectId))) {
            throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联项目不存在', { field: 'projectId' });
          }
          const fields = repo.budgetFieldsSet({
            code: cmd.code,
            name: cmd.name,
            year: cmd.year,
            department: cmd.department,
            projectId: cmd.projectId,
            category: cmd.category,
            amount: cmd.amount,
            remark: cmd.remark,
          });
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('finance_budgets', cmd.budgetId, locked.version, fields.setSql, fields.params);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '预算编号已存在', { field: 'code' });
            if (isForeignKeyViolation(err)) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联数据不存在', { field: 'projectId' });
            throw err;
          }
          await tx.audit({
            action: 'finance.budget.update',
            entity: BUDGET_ENTITY,
            entityId: cmd.budgetId,
            entityVersion: newVersion,
            summary: '编辑预算',
            detail: { code: cmd.code, name: cmd.name, amount: cmd.amount },
          });
          await tx.outbox({
            eventType: 'finance.budget.updated',
            entity: BUDGET_ENTITY,
            entityId: cmd.budgetId,
            entityVersion: newVersion,
            payload: { status: locked.status, year: cmd.year, amount: cmd.amount },
          });
          return { id: cmd.budgetId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async changeStatus(principal: RequestPrincipal, id: string, body: BudgetStatusBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), budgetId: id, action: body.action, expectedVersion: body.expectedVersion, comment: body.comment },
      {
        name: FINANCE_COMMANDS.BUDGET_STATUS,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.BudgetRow>('finance_budgets', cmd.budgetId);
          if (!locked) throw budgetNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          const rule = STATUS_TRANSITIONS[cmd.action];
          if (!rule.from.includes(locked.status as BudgetStatus)) {
            throw invalidTransition(`当前状态（${locked.status}）不可执行「${rule.label}」`);
          }
          const fields = repo.budgetStatusFieldsSet(rule.to);
          const newVersion = await tx.updateWithVersion('finance_budgets', cmd.budgetId, locked.version, fields.setSql, fields.params);
          await tx.audit({
            action: 'finance.budget.status',
            entity: BUDGET_ENTITY,
            entityId: cmd.budgetId,
            entityVersion: newVersion,
            summary: rule.label,
            detail: { fromStatus: locked.status, toStatus: rule.to, comment: cmd.comment },
          });
          await tx.outbox({
            eventType: 'finance.budget.status_changed',
            entity: BUDGET_ENTITY,
            entityId: cmd.budgetId,
            entityVersion: newVersion,
            payload: { fromStatus: locked.status, toStatus: rule.to, action: cmd.action },
          });
          return { id: cmd.budgetId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async recordExecution(principal: RequestPrincipal, id: string, body: BudgetExecutionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), budgetId: id, amount: body.amount, expectedVersion: body.expectedVersion, note: body.note },
      {
        name: FINANCE_COMMANDS.BUDGET_EXECUTION,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.BudgetRow>('finance_budgets', cmd.budgetId);
          if (!locked) throw budgetNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status !== 'approved' && locked.status !== 'executing') {
            throw invalidTransition(`当前状态（${locked.status}）不可登记预算执行`);
          }
          const executedCents = moneyToCents(locked.executed_amount);
          const addCents = moneyToCents(cmd.amount);
          if (!Number.isFinite(addCents) || addCents <= 0) {
            throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '执行金额必须大于 0', { field: 'amount' });
          }
          const nextExecuted = centsToMoney((Number.isFinite(executedCents) ? executedCents : 0) + addCents);
          const nextStatus: BudgetStatus = locked.status === 'approved' ? 'executing' : (locked.status as BudgetStatus);
          const fields = repo.budgetExecutionFieldsSet(nextExecuted, nextStatus);
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('finance_budgets', cmd.budgetId, locked.version, fields.setSql, fields.params);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          await tx.audit({
            action: 'finance.budget.execution',
            entity: BUDGET_ENTITY,
            entityId: cmd.budgetId,
            entityVersion: newVersion,
            summary: '登记预算执行',
            detail: { fromStatus: locked.status, toStatus: nextStatus, amount: cmd.amount, executedAmount: nextExecuted, note: cmd.note },
          });
          await tx.outbox({
            eventType: 'finance.budget.execution_recorded',
            entity: BUDGET_ENTITY,
            entityId: cmd.budgetId,
            entityVersion: newVersion,
            payload: { fromStatus: locked.status, toStatus: nextStatus, amount: cmd.amount, executedAmount: nextExecuted },
          });
          return { id: cmd.budgetId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}
