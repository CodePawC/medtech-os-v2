/**
 * terminals 验收入库批次写命令（runCommand）：create / complete / cancel。
 * - create：batch_no 唯一（冲突 409）；status=draft；created_by=当前主体；item_count=0/total_amount=0。
 * - complete：仅 draft 可完成；重算 item_count/total_amount（关联设备数 / 金额合计）并置 completed。
 * - cancel：仅 draft 可取消；若已挂设备 422 LEDGER_INVALID_STATE；否则置 cancelled。
 */
import { runCommand } from '../../kernel/command.js';
import { ERROR_CODES, conflict, isUniqueViolation } from '../../shared/errors.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  TERMINAL_COMMANDS,
  TERMINAL_BATCH_ENTITY,
  TERMINAL_BATCH_ID_PREFIX,
} from './constants.js';
import * as repo from './repository.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { CreateTerminalBatchBody } from './schema.js';
import { baseCtx, batchNotFound, checkError, fkError, invalidState, newId, nullIfEmpty, versionConflict } from './command-kit.js';

export class TerminalBatchCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  private get runDeps(): CommandDeps {
    return this.deps();
  }

  async create(principal: RequestPrincipal, body: CreateTerminalBatchBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        batchNo: body.batchNo,
        supplierId: nullIfEmpty(body.supplierId),
        departmentId: nullIfEmpty(body.departmentId),
        intakeDate: body.intakeDate,
        remark: body.remark,
      },
      {
        name: TERMINAL_COMMANDS.BATCH_CREATE,
        async execute(tx, cmd) {
          const id = newId(TERMINAL_BATCH_ID_PREFIX);
          try {
            await repo.insertBatch(tx.client, {
              id,
              batchNo: cmd.batchNo,
              supplierId: cmd.supplierId,
              departmentId: cmd.departmentId,
              intakeDate: cmd.intakeDate,
              remark: cmd.remark,
              createdBy: principal.userId,
            });
          } catch (err) {
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '批次号已存在', { batchNo: cmd.batchNo });
            const fk = fkError(err);
            if (fk) throw fk;
            if (typeof err === 'object' && err !== null && (err as { code?: string }).code === '23514') throw checkError(err);
            throw err;
          }
          await tx.audit({ action: 'terminal_batch.create', entity: TERMINAL_BATCH_ENTITY, entityId: id, entityVersion: 1, summary: '新建终端验收入库批次', detail: { batchNo: cmd.batchNo, intakeDate: cmd.intakeDate } });
          await tx.outbox({ eventType: 'terminal_batch.created', entity: TERMINAL_BATCH_ENTITY, entityId: id, entityVersion: 1, payload: { batchNo: cmd.batchNo, intakeDate: cmd.intakeDate } });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async complete(principal: RequestPrincipal, id: string, body: { expectedVersion: number }, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), batchId: id, expectedVersion: body.expectedVersion },
      {
        name: TERMINAL_COMMANDS.BATCH_COMPLETE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.TerminalBatchRow>('terminal_intake_batches', cmd.batchId);
          if (!locked) throw batchNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status !== 'draft') throw invalidState('仅草稿状态的批次可以完成');
          const totals = await repo.recomputeBatchTotals(tx.client, cmd.batchId);
          const set = repo.batchStatusSet('completed', totals.itemCount, totals.totalAmount);
          const newVersion = await tx.updateWithVersion('terminal_intake_batches', cmd.batchId, locked.version, set.setSql, set.params);
          await tx.audit({ action: 'terminal_batch.complete', entity: TERMINAL_BATCH_ENTITY, entityId: cmd.batchId, entityVersion: newVersion, summary: '完成终端验收入库批次', detail: { itemCount: totals.itemCount, totalAmount: totals.totalAmount } });
          await tx.outbox({ eventType: 'terminal_batch.completed', entity: TERMINAL_BATCH_ENTITY, entityId: cmd.batchId, entityVersion: newVersion, payload: { itemCount: totals.itemCount, totalAmount: totals.totalAmount } });
          return { id: cmd.batchId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async cancel(principal: RequestPrincipal, id: string, body: { expectedVersion: number }, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), batchId: id, expectedVersion: body.expectedVersion },
      {
        name: TERMINAL_COMMANDS.BATCH_CANCEL,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.TerminalBatchRow>('terminal_intake_batches', cmd.batchId);
          if (!locked) throw batchNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status !== 'draft') throw invalidState('仅草稿状态的批次可以取消');
          const attached = await repo.countDevicesByBatch(tx.client, cmd.batchId);
          if (attached > 0) throw invalidState(`该批次已挂接 ${attached} 台设备，不能取消`);
          const set = repo.batchStatusSet('cancelled', locked.item_count, locked.total_amount);
          const newVersion = await tx.updateWithVersion('terminal_intake_batches', cmd.batchId, locked.version, set.setSql, set.params);
          await tx.audit({ action: 'terminal_batch.cancel', entity: TERMINAL_BATCH_ENTITY, entityId: cmd.batchId, entityVersion: newVersion, summary: '取消终端验收入库批次', detail: { batchNo: locked.batch_no } });
          await tx.outbox({ eventType: 'terminal_batch.cancelled', entity: TERMINAL_BATCH_ENTITY, entityId: cmd.batchId, entityVersion: newVersion, payload: { batchNo: locked.batch_no } });
          return { id: cmd.batchId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}
