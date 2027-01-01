/**
 * non-medical-equipment 写命令（入库批次）：全部走 runCommand（事务 + 行锁 + version 乐观锁 + 幂等键 +
 * 审计/outbox 同事务）。批次状态机：draft → completed（重算 item_count / total_amount）；
 * draft → cancelled（已挂设备时 422 LEDGER_INVALID_STATE）；completed/cancelled 为终态。
 */
import { runCommand } from '../../kernel/command.js';
import { ERROR_CODES, conflict } from '../../shared/errors.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { NME_BATCH_ENTITY, NME_BATCH_ID_PREFIX, NME_COMMANDS } from './constants.js';
import * as repo from './repository-batches.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { BatchActionBody, CreateBatchBody } from './schema.js';
import {
  baseCtx,
  batchNotFound,
  checkError,
  fkError,
  invalidTransition,
  isCheckViolation,
  isUniqueViolation,
  newId,
  versionConflict,
} from './command-helpers.js';

function nullIfEmpty(v: string | null | undefined): string | null {
  return v === undefined || v === null || v === '' ? null : v;
}

export class BatchCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  private get runDeps(): CommandDeps {
    return this.deps();
  }

  async create(principal: RequestPrincipal, body: CreateBatchBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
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
        name: NME_COMMANDS.BATCH_CREATE,
        async execute(tx, cmd) {
          const id = newId(NME_BATCH_ID_PREFIX);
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
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '批次编号已存在', { batchNo: cmd.batchNo });
            const fk = fkError(err);
            if (fk) throw fk;
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          await tx.audit({
            action: 'non_medical_equipment_batch.create',
            entity: NME_BATCH_ENTITY,
            entityId: id,
            entityVersion: 1,
            summary: '新建非医设备入库批次',
            detail: { batchNo: cmd.batchNo, intakeDate: cmd.intakeDate },
          });
          await tx.outbox({
            eventType: 'non_medical_equipment_batch.created',
            entity: NME_BATCH_ENTITY,
            entityId: id,
            entityVersion: 1,
            payload: { batchNo: cmd.batchNo, status: 'draft' },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async complete(principal: RequestPrincipal, id: string, body: BatchActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        batchId: id,
        expectedVersion: body.expectedVersion,
        comment: body.comment,
      },
      {
        name: NME_COMMANDS.BATCH_COMPLETE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.BatchRow>('non_medical_equipment_intake_batches', cmd.batchId);
          if (!locked) throw batchNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status !== 'draft') {
            throw invalidTransition('仅草稿状态的入库批次可完成', { status: locked.status });
          }
          let newVersion: number;
          try {
            newVersion = await repo.completeBatchRow(tx.client, cmd.batchId, locked.version);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          const updated = await repo.findBatchById(tx.client, cmd.batchId);
          const itemCount = updated?.item_count ?? 0;
          const totalAmount = updated?.total_amount ?? '0';
          await tx.audit({
            action: 'non_medical_equipment_batch.complete',
            entity: NME_BATCH_ENTITY,
            entityId: cmd.batchId,
            entityVersion: newVersion,
            summary: '完成非医设备入库批次（重算设备数/采购总额）',
            detail: { itemCount, totalAmount, comment: cmd.comment },
          });
          await tx.outbox({
            eventType: 'non_medical_equipment_batch.completed',
            entity: NME_BATCH_ENTITY,
            entityId: cmd.batchId,
            entityVersion: newVersion,
            payload: { itemCount, totalAmount, status: 'completed' },
          });
          return { id: cmd.batchId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async cancel(principal: RequestPrincipal, id: string, body: BatchActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        batchId: id,
        expectedVersion: body.expectedVersion,
        comment: body.comment,
      },
      {
        name: NME_COMMANDS.BATCH_CANCEL,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.BatchRow>('non_medical_equipment_intake_batches', cmd.batchId);
          if (!locked) throw batchNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status !== 'draft') {
            throw invalidTransition('仅草稿状态的入库批次可取消', { status: locked.status });
          }
          const attached = await repo.countBatchEquipment(tx.client, cmd.batchId);
          if (attached > 0) {
            throw invalidTransition('批次已挂设备，不能取消', { attachedCount: attached });
          }
          const newVersion = await tx.updateWithVersion('non_medical_equipment_intake_batches', cmd.batchId, locked.version, 'status = $3', ['cancelled']);
          await tx.audit({
            action: 'non_medical_equipment_batch.cancel',
            entity: NME_BATCH_ENTITY,
            entityId: cmd.batchId,
            entityVersion: newVersion,
            summary: '取消非医设备入库批次',
            detail: { comment: cmd.comment },
          });
          await tx.outbox({
            eventType: 'non_medical_equipment_batch.cancelled',
            entity: NME_BATCH_ENTITY,
            entityId: cmd.batchId,
            entityVersion: newVersion,
            payload: { status: 'cancelled' },
          });
          return { id: cmd.batchId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}
