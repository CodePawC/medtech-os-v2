/**
 * non-medical-equipment 写命令（入库批次）：全部走 runCommand（事务 + 行锁 + version 乐观锁 + 幂等键 +
 * 审计/outbox 同事务）。批次状态机：draft → completed（重算 item_count / total_amount）；
 * draft → cancelled（已挂设备时 422 LEDGER_INVALID_STATE）；completed/cancelled 为终态。
 * intake：批量入库（rows 数组，单事务整批原子：任一行失败整批回滚并返回 422 + 行号/字段错误；
 *   成功逐台写设备 + 履历 create + 审计/outbox，重算批次 item_count / total_amount）。
 */
import { runCommand } from '../../kernel/command.js';
import { AppError, ERROR_CODES, conflict, unprocessable } from '../../shared/errors.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  NME_BATCH_ENTITY,
  NME_BATCH_ID_PREFIX,
  NME_COMMANDS,
  NME_ENTITY,
  NME_ID_PREFIX,
  NME_LEDGER_TYPE,
} from './constants.js';
import * as repo from './repository-batches.js';
import * as eqRepo from './repository.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { BatchActionBody, CreateBatchBody } from './schema.js';
import {
  validateIntakeRows,
  type IntakeBatchBody,
  type IntakeRow,
} from './schema-intake.js';
import {
  baseCtx,
  batchNotFound,
  checkError,
  constraintOf,
  fkError,
  invalidTransition,
  isCheckViolation,
  isForeignKeyViolation,
  isUniqueViolation,
  newId,
  versionConflict,
} from './command-helpers.js';

function nullIfEmpty(v: string | null | undefined): string | null {
  return v === undefined || v === null || v === '' ? null : v;
}

function isDateError(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return code === '22007' || code === '22008';
}

/** 批量入库单行失败的字段映射（唯一/FK/CHECK/日期 → 422 + {row, field}）。 */
function rowError(err: unknown, rowNo: number): AppError | null {
  const constraint = constraintOf(err);
  if (isUniqueViolation(err)) {
    return unprocessable(ERROR_CODES.VALIDATION_ERROR, `第 ${rowNo} 行：资产编码已存在`, { row: rowNo, field: 'assetCode' });
  }
  if (isForeignKeyViolation(err)) {
    if (constraint.includes('category')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, `第 ${rowNo} 行：设备分类不存在`, { row: rowNo, field: 'categoryId' });
    if (constraint.includes('department')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, `第 ${rowNo} 行：使用科室不存在`, { row: rowNo, field: 'departmentId' });
    if (constraint.includes('supplier')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, `第 ${rowNo} 行：供应商不存在`, { row: rowNo, field: 'supplierId' });
    if (constraint.includes('staff')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, `第 ${rowNo} 行：责任人不存在`, { row: rowNo, field: 'responsibleStaffId' });
    return unprocessable(ERROR_CODES.VALIDATION_ERROR, `第 ${rowNo} 行：关联的基础档案不存在`, { row: rowNo, field: 'row' });
  }
  if (isCheckViolation(err)) {
    if (constraint.includes('warranty_after_purchase')) {
      return unprocessable(ERROR_CODES.VALIDATION_ERROR, `第 ${rowNo} 行：保修截止日期不能早于采购日期`, { row: rowNo, field: 'warrantyUntil' });
    }
    return unprocessable(ERROR_CODES.VALIDATION_ERROR, `第 ${rowNo} 行：设备数据不满足约束条件`, { row: rowNo, field: 'row' });
  }
  if (isDateError(err)) {
    return unprocessable(ERROR_CODES.VALIDATION_ERROR, `第 ${rowNo} 行：日期无效`, { row: rowNo, field: 'purchasedAt' });
  }
  return null;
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

  async intake(principal: RequestPrincipal, batchId: string, body: IntakeBatchBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const rowErrors = validateIntakeRows(body.rows);
    if (rowErrors.length > 0) {
      const first = rowErrors[0]!;
      throw unprocessable(ERROR_CODES.VALIDATION_ERROR, `第 ${first.line} 行：${first.message}`, { row: first.line, field: first.field, errors: rowErrors });
    }
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), batchId, expectedVersion: body.expectedVersion, rows: body.rows },
      {
        name: NME_COMMANDS.BATCH_INTAKE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.BatchRow>('non_medical_equipment_intake_batches', cmd.batchId);
          if (!locked) throw batchNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status !== 'draft') throw invalidTransition(`当前批次状态（${locked.status}）不可批量入库`, { status: locked.status });
          const createdIds: string[] = [];
          for (let i = 0; i < cmd.rows.length; i += 1) {
            const row: IntakeRow = cmd.rows[i]!;
            const rowNo = i + 1;
            const category = await eqRepo.findCategoryById(tx.client, row.categoryId);
            if (!category) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, `第 ${rowNo} 行：设备分类不存在`, { row: rowNo, field: 'categoryId' });
            if (category.ledger_type !== NME_LEDGER_TYPE) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, `第 ${rowNo} 行：设备分类不属于非医设备台账`, { row: rowNo, field: 'categoryId' });
            if (!category.is_active) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, `第 ${rowNo} 行：设备分类已停用`, { row: rowNo, field: 'categoryId' });
            const equipmentId = newId(NME_ID_PREFIX);
            try {
              await eqRepo.insertEquipment(tx.client, {
                id: equipmentId,
                assetCode: row.assetCode,
                name: row.name,
                categoryId: row.categoryId,
                departmentId: nullIfEmpty(row.departmentId),
                supplierId: nullIfEmpty(row.supplierId),
                responsibleStaffId: nullIfEmpty(row.responsibleStaffId),
                model: row.model,
                serialNo: row.serialNo,
                manufacturer: row.manufacturer,
                status: row.status,
                location: row.location,
                purchaseAmount: nullIfEmpty(row.purchaseAmount),
                purchasedAt: nullIfEmpty(row.purchasedAt),
                warrantyUntil: nullIfEmpty(row.warrantyUntil),
                intakeBatchId: cmd.batchId,
                remark: row.remark,
              });
            } catch (err) {
              const mapped = rowError(err, rowNo);
              if (mapped) throw mapped;
              throw err;
            }
            await eqRepo.insertEquipmentHistory(tx.client, {
              equipmentId,
              equipmentVersion: 1,
              action: 'create',
              fromStatus: null,
              toStatus: row.status,
              operatorId: principal.userId,
              operatorName: principal.displayName,
              comment: `入库批次 ${locked.batch_no}`,
            });
            await tx.audit({
              action: 'non_medical_equipment.create',
              entity: NME_ENTITY,
              entityId: equipmentId,
              entityVersion: 1,
              summary: '批量入库新增非医设备',
              detail: { assetCode: row.assetCode, status: row.status, intakeBatchId: cmd.batchId, batchNo: locked.batch_no },
            });
            await tx.outbox({
              eventType: 'non_medical_equipment.created',
              entity: NME_ENTITY,
              entityId: equipmentId,
              entityVersion: 1,
              payload: { assetCode: row.assetCode, status: row.status, intakeBatchId: cmd.batchId },
            });
            createdIds.push(equipmentId);
          }
          const agg = await repo.aggregateBatchEquipment(tx.client, cmd.batchId);
          const fields = repo.batchAggregateFieldsSet(locked.status, agg.itemCount, agg.totalAmount);
          const newVersion = await tx.updateWithVersion('non_medical_equipment_intake_batches', cmd.batchId, locked.version, fields.setSql, fields.params);
          await tx.audit({
            action: 'non_medical_equipment_batch.intake',
            entity: NME_BATCH_ENTITY,
            entityId: cmd.batchId,
            entityVersion: newVersion,
            summary: '批量入库',
            detail: { batchNo: locked.batch_no, count: createdIds.length, itemCount: agg.itemCount, totalAmount: agg.totalAmount },
          });
          await tx.outbox({
            eventType: 'non_medical_equipment_batch.intake',
            entity: NME_BATCH_ENTITY,
            entityId: cmd.batchId,
            entityVersion: newVersion,
            payload: { batchNo: locked.batch_no, count: createdIds.length, itemCount: agg.itemCount, totalAmount: agg.totalAmount },
          });
          return { id: cmd.batchId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}
