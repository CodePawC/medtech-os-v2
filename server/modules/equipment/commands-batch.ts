/**
 * equipment 入库批次写命令（全部走 kernel/command 的 runCommand：事务 + 行锁 + version 乐观锁 +
 * 幂等键 + 审计/outbox 同事务）：
 * - create：新建草稿批次（batchNo 可省略自动生成 MEB-<YYYYMMDD>-<随机>）；
 * - complete：仅 draft → completed，重算 item_count/total_amount（COUNT/SUM purchase_amount）；
 * - cancel：仅 draft → cancelled，已关联设备时 422 LEDGER_INVALID_STATE；
 * - intake：批量入库（rows 数组，单事务整批原子：任一行失败整批回滚，返回 422 + 行号/字段错误；
 *   成功逐台写设备 + 履历 create，重算批次 item_count/total_amount，写审计/outbox）。
 */
import type pg from 'pg';
import { randomUUID, randomBytes } from 'node:crypto';
import { runCommand } from '../../kernel/command.js';
import { AppError, ERROR_CODES, conflict, isUniqueViolation, unprocessable } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  BATCH_COMMANDS,
  BATCH_ENTITY,
  BATCH_ID_PREFIX,
  EQUIPMENT_ENTITY,
  EQUIPMENT_ID_PREFIX,
  type BatchStatus,
} from './constants.js';
import * as repo from './repository.js';
import * as batchRepo from './repository-batch.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import {
  validateIntakeRows,
  type CreateBatchBody,
  type IntakeBatchBody,
  type IntakeRow,
} from './schema-batch.js';

interface BaseCtx {
  readonly actor: { readonly id: string; readonly role: string };
  readonly requestId?: string;
  readonly ip?: string;
  readonly idempotencyKey?: string;
}

function baseCtx(principal: RequestPrincipal, reqCtx: RequestCtx): BaseCtx {
  return {
    actor: { id: principal.userId, role: principal.role },
    requestId: reqCtx.requestId,
    ip: reqCtx.ip,
    idempotencyKey: reqCtx.idempotencyKey,
  };
}

function newBatchId(): string {
  return `${BATCH_ID_PREFIX}${randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

function newEquipmentId(): string {
  return `${EQUIPMENT_ID_PREFIX}${randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

function autoBatchNo(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const date = `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}`;
  const rand = randomBytes(3).toString('hex').toUpperCase();
  return `MEB-${date}-${rand}`;
}

function batchNotFound(): AppError {
  return new AppError(ERROR_CODES.MEDICAL_EQUIPMENT_BATCH_NOT_FOUND, HTTP_STATUS.notFound, '入库批次不存在');
}

function versionConflict(expectedVersion: number): AppError {
  return conflict(ERROR_CODES.VERSION_CONFLICT, '版本冲突，请刷新后重试', { expectedVersion });
}

function invalidState(message: string): AppError {
  return unprocessable(ERROR_CODES.LEDGER_INVALID_STATE, message);
}

function nullIfEmpty(v: string | null | undefined): string | null {
  return v === undefined || v === null || v === '' ? null : v;
}

function isFkViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23503';
}

function isCheckViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23514';
}

function isDateError(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return code === '22007' || code === '22008';
}

function batchFkError(err: unknown): AppError | null {
  if (!isFkViolation(err)) return null;
  const constraint = String((err as { constraint?: string }).constraint ?? '');
  if (constraint.includes('supplier')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '供应商不存在', { field: 'supplierId' });
  if (constraint.includes('department')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '科室不存在', { field: 'departmentId' });
  return unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联的基础档案不存在');
}

/** 批量入库单行失败的字段映射（唯一/FK/CHECK/日期 → 422 + {row, field}）。 */
function rowError(err: unknown, rowNo: number): AppError | null {
  const constraint = String((err as { constraint?: string } | null)?.constraint ?? '');
  if (isUniqueViolation(err)) {
    return unprocessable(ERROR_CODES.VALIDATION_ERROR, `第 ${rowNo} 行：资产编码已存在`, { row: rowNo, field: 'assetCode' });
  }
  if (isFkViolation(err)) {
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
        batchNo: nullIfEmpty(body.batchNo),
        intakeDate: body.intakeDate,
        supplierId: nullIfEmpty(body.supplierId),
        departmentId: nullIfEmpty(body.departmentId),
        remark: body.remark,
      },
      {
        name: BATCH_COMMANDS.CREATE,
        async execute(tx, cmd) {
          const batchNo = cmd.batchNo ?? autoBatchNo();
          if ((await batchRepo.countBatchesByBatchNo(tx.client, batchNo)) > 0) {
            throw conflict(ERROR_CODES.CONFLICT, '批次号已存在', { field: 'batchNo' });
          }
          const id = newBatchId();
          try {
            await batchRepo.insertBatch(tx.client, {
              id,
              batchNo,
              supplierId: cmd.supplierId,
              departmentId: cmd.departmentId,
              intakeDate: cmd.intakeDate,
              remark: cmd.remark,
              createdBy: principal.userId,
            });
          } catch (err) {
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '批次号已存在', { field: 'batchNo' });
            const fk = batchFkError(err);
            if (fk) throw fk;
            if (isCheckViolation(err) || isDateError(err)) {
              throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '批次数据不符合约束（请检查日期/批次号/备注长度）');
            }
            throw err;
          }
          await tx.audit({
            action: 'medical_equipment_batch.create',
            entity: BATCH_ENTITY,
            entityId: id,
            entityVersion: 1,
            summary: '新建入库批次',
            detail: { batchNo, intakeDate: cmd.intakeDate, supplierId: cmd.supplierId, departmentId: cmd.departmentId },
          });
          await tx.outbox({
            eventType: 'medical_equipment_batch.created',
            entity: BATCH_ENTITY,
            entityId: id,
            entityVersion: 1,
            payload: { batchNo, status: 'draft', intakeDate: cmd.intakeDate },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async complete(principal: RequestPrincipal, batchId: string, expectedVersion: number, comment: string, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), batchId, expectedVersion, comment },
      {
        name: BATCH_COMMANDS.COMPLETE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<batchRepo.BatchRow>('medical_equipment_intake_batches', cmd.batchId);
          if (!locked) throw batchNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status !== 'draft') throw invalidState(`当前批次状态（${locked.status}）不可完成`);
          const agg = await batchRepo.aggregateBatchEquipment(tx.client, cmd.batchId);
          const fields = batchRepo.batchAggregateFieldsSet('completed' satisfies BatchStatus, agg.itemCount, agg.totalAmount);
          const newVersion = await tx.updateWithVersion('medical_equipment_intake_batches', cmd.batchId, locked.version, fields.setSql, fields.params);
          await tx.audit({
            action: 'medical_equipment_batch.complete',
            entity: BATCH_ENTITY,
            entityId: cmd.batchId,
            entityVersion: newVersion,
            summary: '完成入库批次',
            detail: { fromStatus: locked.status, toStatus: 'completed', itemCount: agg.itemCount, totalAmount: agg.totalAmount, comment: cmd.comment },
          });
          await tx.outbox({
            eventType: 'medical_equipment_batch.completed',
            entity: BATCH_ENTITY,
            entityId: cmd.batchId,
            entityVersion: newVersion,
            payload: { fromStatus: locked.status, toStatus: 'completed', itemCount: agg.itemCount, totalAmount: agg.totalAmount },
          });
          return { id: cmd.batchId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async cancel(principal: RequestPrincipal, batchId: string, expectedVersion: number, comment: string, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), batchId, expectedVersion, comment },
      {
        name: BATCH_COMMANDS.CANCEL,
        async execute(tx, cmd) {
          const locked = await tx.lockById<batchRepo.BatchRow>('medical_equipment_intake_batches', cmd.batchId);
          if (!locked) throw batchNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status !== 'draft') throw invalidState(`当前批次状态（${locked.status}）不可取消`);
          if ((await batchRepo.countEquipmentByBatchId(tx.client, cmd.batchId)) > 0) {
            throw invalidState('批次已关联设备，不能取消');
          }
          const fields = batchRepo.batchStatusFieldsSet('cancelled' satisfies BatchStatus);
          const newVersion = await tx.updateWithVersion('medical_equipment_intake_batches', cmd.batchId, locked.version, fields.setSql, fields.params);
          await tx.audit({
            action: 'medical_equipment_batch.cancel',
            entity: BATCH_ENTITY,
            entityId: cmd.batchId,
            entityVersion: newVersion,
            summary: '取消入库批次',
            detail: { fromStatus: locked.status, toStatus: 'cancelled', comment: cmd.comment },
          });
          await tx.outbox({
            eventType: 'medical_equipment_batch.cancelled',
            entity: BATCH_ENTITY,
            entityId: cmd.batchId,
            entityVersion: newVersion,
            payload: { fromStatus: locked.status, toStatus: 'cancelled' },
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
        name: BATCH_COMMANDS.INTAKE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<batchRepo.BatchRow>('medical_equipment_intake_batches', cmd.batchId);
          if (!locked) throw batchNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status !== 'draft') throw invalidState(`当前批次状态（${locked.status}）不可批量入库`);
          const createdIds: string[] = [];
          for (let i = 0; i < cmd.rows.length; i += 1) {
            const row: IntakeRow = cmd.rows[i]!;
            const rowNo = i + 1;
            const equipmentId = newEquipmentId();
            const supplierId = nullIfEmpty(row.supplierId);
            const departmentId = nullIfEmpty(row.departmentId);
            try {
              await repo.insertEquipment(tx.client, {
                id: equipmentId,
                assetCode: row.assetCode,
                name: row.name,
                categoryId: row.categoryId,
                departmentId,
                supplierId,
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
            await repo.insertEquipmentHistory(tx.client, {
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
              action: 'equipment.create',
              entity: EQUIPMENT_ENTITY,
              entityId: equipmentId,
              entityVersion: 1,
              summary: '批量入库新增医疗设备',
              detail: { assetCode: row.assetCode, status: row.status, intakeBatchId: cmd.batchId, batchNo: locked.batch_no },
            });
            await tx.outbox({
              eventType: 'equipment.created',
              entity: EQUIPMENT_ENTITY,
              entityId: equipmentId,
              entityVersion: 1,
              payload: { assetCode: row.assetCode, status: row.status, intakeBatchId: cmd.batchId },
            });
            createdIds.push(equipmentId);
          }
          const agg = await batchRepo.aggregateBatchEquipment(tx.client, cmd.batchId);
          const fields = batchRepo.batchAggregateFieldsSet(locked.status, agg.itemCount, agg.totalAmount);
          const newVersion = await tx.updateWithVersion('medical_equipment_intake_batches', cmd.batchId, locked.version, fields.setSql, fields.params);
          await tx.audit({
            action: 'medical_equipment_batch.intake',
            entity: BATCH_ENTITY,
            entityId: cmd.batchId,
            entityVersion: newVersion,
            summary: '批量入库',
            detail: { batchNo: locked.batch_no, count: createdIds.length, itemCount: agg.itemCount, totalAmount: agg.totalAmount },
          });
          await tx.outbox({
            eventType: 'medical_equipment_batch.intake',
            entity: BATCH_ENTITY,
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

export type { pg };
