/**
 * finance 写命令（合同台账 / 合同变更）：全部走 kernel/command 的 runCommand
 * （事务 + 行锁 + version 乐观锁 + 幂等键 + 审计/outbox 同事务）。
 * 合同状态机：active → partially_invoiced / fully_invoiced / expiring_soon / archived；
 * partially_invoiced → fully_invoiced / expiring_soon / archived；expiring_soon → active / partially_invoiced / fully_invoiced / archived；
 * fully_invoiced → archived；archived →(reopen) active。已归档合同只读（不可编辑/新增变更）。
 * 合同变更：change_type=amount 且 amount_delta≠0 时同步调整合同金额（不得为负）并递增合同版本。
 */
import { runCommand } from '../../kernel/command.js';
import { ERROR_CODES, conflict, unprocessable } from '../../shared/errors.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  CONTRACT_CHANGE_ENTITY,
  CONTRACT_CHANGE_ID_PREFIX,
  CONTRACT_ENTITY,
  CONTRACT_ID_PREFIX,
  FINANCE_COMMANDS,
  type ContractAction,
  type ContractStatus,
} from './constants.js';
import * as repo from './repository.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type {
  ContractStatusBody,
  CreateContractBody,
  CreateContractChangeBody,
  UpdateContractBody,
} from './schema.js';
import {
  baseCtx,
  checkError,
  contractNotFound,
  invalidTransition,
  isCheckViolation,
  isForeignKeyViolation,
  isUniqueViolation,
  newId,
  versionConflict,
} from './command-helpers.js';
import { centsToMoney, moneyToCents } from './view-model.js';

const STATUS_TRANSITIONS: Record<ContractAction, { from: readonly ContractStatus[]; to: ContractStatus; label: string }> = {
  mark_partially_invoiced: { from: ['active', 'expiring_soon'], to: 'partially_invoiced', label: '标记部分开票' },
  mark_fully_invoiced: { from: ['active', 'partially_invoiced', 'expiring_soon'], to: 'fully_invoiced', label: '标记全额开票' },
  mark_expiring: { from: ['active', 'partially_invoiced'], to: 'expiring_soon', label: '标记即将到期' },
  archive: { from: ['active', 'partially_invoiced', 'fully_invoiced', 'expiring_soon'], to: 'archived', label: '归档合同' },
  reopen: { from: ['archived'], to: 'active', label: '恢复履行' },
};

export class ContractCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  private get runDeps(): CommandDeps {
    return this.deps();
  }

  async create(principal: RequestPrincipal, body: CreateContractBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        code: body.code,
        name: body.name,
        contractType: body.contractType,
        counterparty: body.counterparty,
        amount: body.amount,
        startDate: body.startDate,
        endDate: body.endDate,
        projectId: body.projectId,
        status: body.status,
        description: body.description,
      },
      {
        name: FINANCE_COMMANDS.CONTRACT_CREATE,
        async execute(tx, cmd) {
          if ((await repo.countContractsByCode(tx.client, cmd.code)) > 0) {
            throw conflict(ERROR_CODES.CONFLICT, '合同编号已存在', { field: 'code' });
          }
          if (cmd.projectId && !(await repo.projectExists(tx.client, cmd.projectId))) {
            throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联项目不存在', { field: 'projectId' });
          }
          const id = newId(CONTRACT_ID_PREFIX);
          try {
            await repo.insertContract(tx.client, {
              id,
              code: cmd.code,
              name: cmd.name,
              contractType: cmd.contractType,
              counterparty: cmd.counterparty,
              amount: cmd.amount,
              startDate: cmd.startDate,
              endDate: cmd.endDate,
              projectId: cmd.projectId,
              status: cmd.status,
              description: cmd.description,
              createdBy: principal.userId,
            });
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '合同编号已存在', { field: 'code' });
            if (isForeignKeyViolation(err)) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联数据不存在', { field: 'projectId' });
            throw err;
          }
          await tx.audit({
            action: 'finance.contract.create',
            entity: CONTRACT_ENTITY,
            entityId: id,
            entityVersion: 1,
            summary: '新建合同',
            detail: { code: cmd.code, name: cmd.name, contractType: cmd.contractType, amount: cmd.amount },
          });
          await tx.outbox({
            eventType: 'finance.contract.created',
            entity: CONTRACT_ENTITY,
            entityId: id,
            entityVersion: 1,
            payload: { status: cmd.status, contractType: cmd.contractType, amount: cmd.amount },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async update(principal: RequestPrincipal, id: string, body: UpdateContractBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        contractId: id,
        expectedVersion: body.expectedVersion,
        code: body.code,
        name: body.name,
        contractType: body.contractType,
        counterparty: body.counterparty,
        amount: body.amount,
        startDate: body.startDate,
        endDate: body.endDate,
        projectId: body.projectId,
        description: body.description,
      },
      {
        name: FINANCE_COMMANDS.CONTRACT_UPDATE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.ContractRow>('finance_contracts', cmd.contractId);
          if (!locked) throw contractNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status === 'archived') throw invalidTransition('已归档合同为只读，不可编辑');
          if (cmd.code !== locked.code && (await repo.countContractsByCode(tx.client, cmd.code, cmd.contractId)) > 0) {
            throw conflict(ERROR_CODES.CONFLICT, '合同编号已存在', { field: 'code' });
          }
          if (cmd.projectId && cmd.projectId !== locked.project_id && !(await repo.projectExists(tx.client, cmd.projectId))) {
            throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联项目不存在', { field: 'projectId' });
          }
          const fields = repo.contractFieldsSet({
            code: cmd.code,
            name: cmd.name,
            contractType: cmd.contractType,
            counterparty: cmd.counterparty,
            amount: cmd.amount,
            startDate: cmd.startDate,
            endDate: cmd.endDate,
            projectId: cmd.projectId,
            description: cmd.description,
          });
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('finance_contracts', cmd.contractId, locked.version, fields.setSql, fields.params);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '合同编号已存在', { field: 'code' });
            if (isForeignKeyViolation(err)) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联数据不存在', { field: 'projectId' });
            throw err;
          }
          await tx.audit({
            action: 'finance.contract.update',
            entity: CONTRACT_ENTITY,
            entityId: cmd.contractId,
            entityVersion: newVersion,
            summary: '编辑合同',
            detail: { code: cmd.code, name: cmd.name, amount: cmd.amount },
          });
          await tx.outbox({
            eventType: 'finance.contract.updated',
            entity: CONTRACT_ENTITY,
            entityId: cmd.contractId,
            entityVersion: newVersion,
            payload: { status: locked.status, contractType: cmd.contractType, amount: cmd.amount },
          });
          return { id: cmd.contractId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async changeStatus(principal: RequestPrincipal, id: string, body: ContractStatusBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), contractId: id, action: body.action, expectedVersion: body.expectedVersion, comment: body.comment },
      {
        name: FINANCE_COMMANDS.CONTRACT_STATUS,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.ContractRow>('finance_contracts', cmd.contractId);
          if (!locked) throw contractNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          const rule = STATUS_TRANSITIONS[cmd.action];
          if (!rule.from.includes(locked.status as ContractStatus)) {
            throw invalidTransition(`当前状态（${locked.status}）不可执行「${rule.label}」`);
          }
          const fields = repo.contractStatusFieldsSet(rule.to);
          const newVersion = await tx.updateWithVersion('finance_contracts', cmd.contractId, locked.version, fields.setSql, fields.params);
          await tx.audit({
            action: 'finance.contract.status',
            entity: CONTRACT_ENTITY,
            entityId: cmd.contractId,
            entityVersion: newVersion,
            summary: rule.label,
            detail: { fromStatus: locked.status, toStatus: rule.to, comment: cmd.comment },
          });
          await tx.outbox({
            eventType: 'finance.contract.status_changed',
            entity: CONTRACT_ENTITY,
            entityId: cmd.contractId,
            entityVersion: newVersion,
            payload: { fromStatus: locked.status, toStatus: rule.to, action: cmd.action },
          });
          return { id: cmd.contractId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async createChange(principal: RequestPrincipal, contractId: string, body: CreateContractChangeBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        contractId,
        changeType: body.changeType,
        changeDate: body.changeDate,
        amountDelta: body.amountDelta,
        reason: body.reason,
      },
      {
        name: FINANCE_COMMANDS.CONTRACT_CHANGE_CREATE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.ContractRow>('finance_contracts', cmd.contractId);
          if (!locked) throw contractNotFound();
          if (locked.status === 'archived') throw invalidTransition('已归档合同不可新增变更记录');
          let contractVersion = locked.version;
          const deltaCents = moneyToCents(cmd.amountDelta);
          if (!Number.isFinite(deltaCents)) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '变更金额格式不正确', { field: 'amountDelta' });
          if (cmd.changeType === 'amount' && deltaCents !== 0) {
            const currentCents = moneyToCents(locked.amount);
            const nextCents = (Number.isFinite(currentCents) ? currentCents : 0) + deltaCents;
            if (nextCents < 0) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '变更后合同金额不得为负', { field: 'amountDelta' });
            const amountFields = repo.contractAmountFieldsSet(centsToMoney(nextCents));
            contractVersion = await tx.updateWithVersion('finance_contracts', cmd.contractId, locked.version, amountFields.setSql, amountFields.params);
          }
          const id = newId(CONTRACT_CHANGE_ID_PREFIX);
          try {
            await repo.insertContractChange(tx.client, {
              id,
              contractId: cmd.contractId,
              changeType: cmd.changeType,
              changeDate: cmd.changeDate,
              amountDelta: cmd.amountDelta,
              reason: cmd.reason,
              createdBy: principal.userId,
            });
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          await tx.audit({
            action: 'finance.contract.change.create',
            entity: CONTRACT_CHANGE_ENTITY,
            entityId: id,
            entityVersion: 1,
            summary: '新增合同变更记录',
            detail: { contractId: cmd.contractId, changeType: cmd.changeType, amountDelta: cmd.amountDelta },
          });
          await tx.outbox({
            eventType: 'finance.contract.change_created',
            entity: CONTRACT_CHANGE_ENTITY,
            entityId: id,
            entityVersion: 1,
            payload: { contractId: cmd.contractId, changeType: cmd.changeType, amountDelta: cmd.amountDelta, contractVersion },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}
