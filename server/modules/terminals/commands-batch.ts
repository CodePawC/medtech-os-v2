/**
 * terminals 验收入库批次写命令（runCommand）：create / complete / cancel / intake。
 * - create：batch_no 唯一（冲突 409）；status=draft；created_by=当前主体；item_count=0/total_amount=0。
 * - complete：仅 draft 可完成；重算 item_count/total_amount（关联设备数 / 金额合计）并置 completed。
 * - cancel：仅 draft 可取消；若已挂设备 422 LEDGER_INVALID_STATE；否则置 cancelled。
 * - intake：仅 draft 可批量入库；单事务整批原子（任一行失败整批回滚，不产生半批）；
 *   逐行校验分类必须为终端台账分类且启用 → insertTerminal（intake_batch_id=批次）+ 履历 create v1 + 审计/outbox；
 *   全部成功后重算 item_count/total_amount 并推进批次版本 + 批次审计/outbox。
 */
import { runCommand } from '../../kernel/command.js';
import { AppError, ERROR_CODES, conflict, isUniqueViolation, unprocessable } from '../../shared/errors.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  TERMINAL_COMMANDS,
  TERMINAL_ENTITY,
  TERMINAL_BATCH_ENTITY,
  TERMINAL_BATCH_ID_PREFIX,
  TERMINAL_ID_PREFIX,
} from './constants.js';
import * as repo from './repository.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import {
  validateIntakeRows,
  type CreateTerminalBatchBody,
  type TerminalIntakeBatchBody,
  type TerminalIntakeRow,
} from './schema.js';
import { baseCtx, batchNotFound, checkError, fkError, invalidState, newId, nullIfEmpty, versionConflict } from './command-kit.js';

function isCheckViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23514';
}

/** 批量入库单行失败的字段映射（唯一/FK/CHECK → 422 + {row, field} 带行号）。 */
function rowError(err: unknown, rowNo: number): AppError | null {
  const constraint = String((err as { constraint?: string } | null)?.constraint ?? '');
  if (isUniqueViolation(err)) {
    return unprocessable(ERROR_CODES.VALIDATION_ERROR, `第 ${rowNo} 行：资产编码已存在`, { row: rowNo, field: 'assetCode' });
  }
  if (typeof err === 'object' && err !== null && (err as { code?: string }).code === '23503') {
    if (constraint.includes('category')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, `第 ${rowNo} 行：设备分类不存在`, { row: rowNo, field: 'categoryId' });
    if (constraint.includes('department')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, `第 ${rowNo} 行：使用科室不存在`, { row: rowNo, field: 'departmentId' });
    if (constraint.includes('supplier')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, `第 ${rowNo} 行：供应商不存在`, { row: rowNo, field: 'supplierId' });
    if (constraint.includes('staff')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, `第 ${rowNo} 行：责任人不存在`, { row: rowNo, field: 'responsibleStaffId' });
    if (constraint.includes('intake_batch')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, `第 ${rowNo} 行：验收入库批次不存在`, { row: rowNo, field: 'intakeBatchId' });
    return unprocessable(ERROR_CODES.VALIDATION_ERROR, `第 ${rowNo} 行：关联的基础数据不存在`, { row: rowNo, field: 'row' });
  }
  if (isCheckViolation(err)) {
    if (constraint.includes('warranty_after_purchase')) {
      return unprocessable(ERROR_CODES.VALIDATION_ERROR, `第 ${rowNo} 行：保修截止日期不能早于采购日期`, { row: rowNo, field: 'warrantyUntil' });
    }
    if (constraint.includes('ip_format')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, `第 ${rowNo} 行：IP 地址格式不正确`, { row: rowNo, field: 'ipAddress' });
    if (constraint.includes('mac_format')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, `第 ${rowNo} 行：MAC 地址格式不正确（如 00:1A:2B:3C:4D:5E）`, { row: rowNo, field: 'macAddress' });
    if (constraint.includes('asset_code_format')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, `第 ${rowNo} 行：资产编码格式不正确`, { row: rowNo, field: 'assetCode' });
    return unprocessable(ERROR_CODES.VALIDATION_ERROR, `第 ${rowNo} 行：设备数据不满足约束条件`, { row: rowNo, field: 'row' });
  }
  return null;
}

/** 行级 422（带行号 + 字段）。 */
function rowValidationError(rowNo: number, field: string, message: string): AppError {
  return unprocessable(ERROR_CODES.VALIDATION_ERROR, `第 ${rowNo} 行：${message}`, { row: rowNo, field });
}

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

  async intake(principal: RequestPrincipal, batchId: string, body: TerminalIntakeBatchBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const rowErrors = validateIntakeRows(body.rows);
    if (rowErrors.length > 0) {
      const first = rowErrors[0]!;
      throw unprocessable(ERROR_CODES.VALIDATION_ERROR, `第 ${first.line} 行：${first.message}`, { row: first.line, field: first.field, errors: rowErrors });
    }
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), batchId, expectedVersion: body.expectedVersion, rows: body.rows },
      {
        name: TERMINAL_COMMANDS.BATCH_INTAKE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.TerminalBatchRow>('terminal_intake_batches', cmd.batchId);
          if (!locked) throw batchNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status !== 'draft') throw invalidState(`当前批次状态（${locked.status}）不可批量入库`);
          const createdIds: string[] = [];
          for (let i = 0; i < cmd.rows.length; i += 1) {
            const row: TerminalIntakeRow = cmd.rows[i]!;
            const rowNo = i + 1;
            const category = await repo.findTerminalCategory(tx.client, row.categoryId);
            if (!category) throw rowValidationError(rowNo, 'categoryId', '设备分类必须为终端台账分类且已启用');
            const deviceId = newId(TERMINAL_ID_PREFIX);
            try {
              await repo.insertTerminal(tx.client, {
                id: deviceId,
                assetCode: row.assetCode,
                name: row.name,
                categoryId: row.categoryId,
                departmentId: nullIfEmpty(row.departmentId),
                supplierId: nullIfEmpty(row.supplierId),
                responsibleStaffId: nullIfEmpty(row.responsibleStaffId),
                deviceType: row.deviceType,
                hostname: row.hostname.toLowerCase(),
                ipAddress: row.ipAddress,
                macAddress: row.macAddress.toUpperCase(),
                osName: row.osName,
                spec: row.spec,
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
            await repo.insertTerminalHistory(tx.client, {
              deviceId,
              deviceVersion: 1,
              action: 'create',
              fromStatus: null,
              toStatus: row.status,
              operatorId: principal.userId,
              operatorName: principal.displayName,
              comment: `入库批次 ${locked.batch_no}`,
            });
            await tx.audit({ action: 'terminal.create', entity: TERMINAL_ENTITY, entityId: deviceId, entityVersion: 1, summary: '批量入库新增终端设备', detail: { assetCode: row.assetCode, deviceType: row.deviceType, status: row.status, intakeBatchId: cmd.batchId, batchNo: locked.batch_no } });
            await tx.outbox({ eventType: 'terminal.created', entity: TERMINAL_ENTITY, entityId: deviceId, entityVersion: 1, payload: { assetCode: row.assetCode, deviceType: row.deviceType, status: row.status, intakeBatchId: cmd.batchId } });
            createdIds.push(deviceId);
          }
          const agg = await repo.recomputeBatchTotals(tx.client, cmd.batchId);
          const set = repo.batchStatusSet(locked.status, agg.itemCount, agg.totalAmount);
          const newVersion = await tx.updateWithVersion('terminal_intake_batches', cmd.batchId, locked.version, set.setSql, set.params);
          await tx.audit({ action: 'terminal_batch.intake', entity: TERMINAL_BATCH_ENTITY, entityId: cmd.batchId, entityVersion: newVersion, summary: '终端批量入库', detail: { batchNo: locked.batch_no, count: createdIds.length, itemCount: agg.itemCount, totalAmount: agg.totalAmount } });
          await tx.outbox({ eventType: 'terminal_batch.intake', entity: TERMINAL_BATCH_ENTITY, entityId: cmd.batchId, entityVersion: newVersion, payload: { batchNo: locked.batch_no, count: createdIds.length, itemCount: agg.itemCount, totalAmount: agg.totalAmount } });
          return { id: cmd.batchId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}
