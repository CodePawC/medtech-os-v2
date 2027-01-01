/**
 * equipment 写命令（全部走 kernel/command 的 runCommand：事务 + 行锁 + version 乐观锁 +
 * 幂等键 + 审计/outbox 同事务；医械新增/编辑/状态变更同事务写 medical_equipment_history）。SQL 只出现在 repository.ts。
 * 0016 起医械台账独立为 medical_equipment：本模块写接口只操作医械台账（非医/终端/固定资产在各自模块）。
 */
import type pg from 'pg';
import { randomUUID } from 'node:crypto';
import { runCommand } from '../../kernel/command.js';
import { AppError, ERROR_CODES, conflict, isUniqueViolation, unprocessable } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { EQUIPMENT_COMMANDS, EQUIPMENT_ENTITY, EQUIPMENT_ID_PREFIX } from './constants.js';
import * as repo from './repository.js';
import * as batchRepo from './repository-batch.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { CreateEquipmentBody, UpdateEquipmentBody } from './schema.js';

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

function newEquipmentId(): string {
  return `${EQUIPMENT_ID_PREFIX}${randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

function isFkViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23503';
}

function notFound(): AppError {
  return new AppError(ERROR_CODES.EQUIPMENT_NOT_FOUND, HTTP_STATUS.notFound, '设备台账记录不存在');
}

function versionConflict(expectedVersion: number): AppError {
  return conflict(ERROR_CODES.VERSION_CONFLICT, '版本冲突，请刷新后重试', { expectedVersion });
}

function nullIfEmpty(v: string | null | undefined): string | null {
  return v === undefined || v === null || v === '' ? null : v;
}

/** 校验关联批次存在且为草稿（不存在 404 MEDICAL_EQUIPMENT_BATCH_NOT_FOUND；非草稿 422 LEDGER_INVALID_STATE）。 */
async function assertDraftBatch(client: pg.PoolClient, batchId: string): Promise<void> {
  const batch = await batchRepo.findBatchRowForUpdate(client, batchId);
  if (!batch) {
    throw new AppError(ERROR_CODES.MEDICAL_EQUIPMENT_BATCH_NOT_FOUND, HTTP_STATUS.notFound, '入库批次不存在');
  }
  if (batch.status !== 'draft') {
    throw unprocessable(ERROR_CODES.LEDGER_INVALID_STATE, '仅草稿状态的入库批次可关联设备', { batchId, status: batch.status });
  }
}

function fkError(err: unknown): AppError | null {
  if (!isFkViolation(err)) return null;
  const constraint = String((err as { constraint?: string }).constraint ?? '');
  if (constraint.includes('category')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '设备分类不存在', { field: 'categoryId' });
  if (constraint.includes('department')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '所属科室不存在', { field: 'departmentId' });
  if (constraint.includes('supplier')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '供应商不存在', { field: 'supplierId' });
  if (constraint.includes('staff')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '责任人不存在', { field: 'responsibleStaffId' });
  return unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联的基础档案不存在');
}

function isCheckViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23514';
}

function checkError(err: unknown): AppError {
  const constraint = String((err as { constraint?: string }).constraint ?? '');
  if (constraint.includes('warranty_after_purchase')) {
    return unprocessable(ERROR_CODES.VALIDATION_ERROR, '保修截止日期不能早于采购日期', { field: 'warrantyUntil' });
  }
  return unprocessable(ERROR_CODES.VALIDATION_ERROR, '设备数据不满足约束条件');
}

/** 命令执行器：构造时只保存依赖工厂（延迟到请求时访问 pool，单测不传 pool 也能装配）。 */
export class EquipmentCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  private get runDeps(): CommandDeps {
    return this.deps();
  }

  async create(principal: RequestPrincipal, body: CreateEquipmentBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        operatorName: principal.displayName,
        assetCode: body.assetCode,
        name: body.name,
        categoryId: body.categoryId,
        departmentId: nullIfEmpty(body.departmentId),
        supplierId: nullIfEmpty(body.supplierId),
        responsibleStaffId: nullIfEmpty(body.responsibleStaffId),
        model: body.model,
        serialNo: body.serialNo,
        manufacturer: body.manufacturer,
        status: body.status,
        location: body.location,
        purchaseAmount: nullIfEmpty(body.purchaseAmount),
        purchasedAt: nullIfEmpty(body.purchasedAt),
        warrantyUntil: nullIfEmpty(body.warrantyUntil),
        intakeBatchId: nullIfEmpty(body.intakeBatchId),
        remark: body.remark,
      },
      {
        name: EQUIPMENT_COMMANDS.CREATE,
        async execute(tx, cmd) {
          const id = newEquipmentId();
          try {
            if (cmd.intakeBatchId) await assertDraftBatch(tx.client, cmd.intakeBatchId);
            await repo.insertEquipment(tx.client, {
              id,
              assetCode: cmd.assetCode,
              name: cmd.name,
              categoryId: cmd.categoryId,
              departmentId: cmd.departmentId,
              supplierId: cmd.supplierId,
              responsibleStaffId: cmd.responsibleStaffId,
              model: cmd.model,
              serialNo: cmd.serialNo,
              manufacturer: cmd.manufacturer,
              status: cmd.status,
              location: cmd.location,
              purchaseAmount: cmd.purchaseAmount,
              purchasedAt: cmd.purchasedAt,
              warrantyUntil: cmd.warrantyUntil,
              intakeBatchId: cmd.intakeBatchId,
              remark: cmd.remark,
            });
          } catch (err) {
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '资产编码已存在', { assetCode: cmd.assetCode });
            const fk = fkError(err);
            if (fk) throw fk;
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          await repo.insertEquipmentHistory(tx.client, {
            equipmentId: id,
            equipmentVersion: 1,
            action: 'create',
            fromStatus: null,
            toStatus: cmd.status,
            operatorId: principal.userId,
            operatorName: cmd.operatorName,
            comment: cmd.remark,
          });
          await tx.audit({ action: 'equipment.create', entity: EQUIPMENT_ENTITY, entityId: id, entityVersion: 1, summary: '新增医疗设备', detail: { assetCode: cmd.assetCode, status: cmd.status } });
          await tx.outbox({ eventType: 'equipment.created', entity: EQUIPMENT_ENTITY, entityId: id, entityVersion: 1, payload: { assetCode: cmd.assetCode, status: cmd.status } });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async update(principal: RequestPrincipal, id: string, body: UpdateEquipmentBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        operatorName: principal.displayName,
        equipmentId: id,
        expectedVersion: body.expectedVersion,
        name: body.name,
        categoryId: body.categoryId,
        departmentId: nullIfEmpty(body.departmentId),
        supplierId: nullIfEmpty(body.supplierId),
        responsibleStaffId: nullIfEmpty(body.responsibleStaffId),
        model: body.model,
        serialNo: body.serialNo,
        manufacturer: body.manufacturer,
        status: body.status,
        location: body.location,
        purchaseAmount: nullIfEmpty(body.purchaseAmount),
        purchasedAt: nullIfEmpty(body.purchasedAt),
        warrantyUntil: nullIfEmpty(body.warrantyUntil),
        /** undefined = 保留现有批次（不进入幂等指纹也无妨）；''/null = 解绑；非空 = 校验草稿批次。 */
        intakeBatchId: body.intakeBatchId === undefined ? '__KEEP__' : nullIfEmpty(body.intakeBatchId),
        remark: body.remark,
        comment: body.comment,
      },
      {
        name: EQUIPMENT_COMMANDS.UPDATE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.EquipmentRow>('medical_equipment', cmd.equipmentId);
          if (!locked) throw notFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          const currentBatchId = locked.intake_batch_id ?? null;
          let nextBatchId: string | null;
          if (cmd.intakeBatchId === '__KEEP__') {
            nextBatchId = currentBatchId;
          } else {
            nextBatchId = cmd.intakeBatchId;
            if (nextBatchId !== currentBatchId && nextBatchId !== null) await assertDraftBatch(tx.client, nextBatchId);
          }
          const fields = repo.equipmentFieldsSet({
            name: cmd.name,
            categoryId: cmd.categoryId,
            departmentId: cmd.departmentId,
            supplierId: cmd.supplierId,
            responsibleStaffId: cmd.responsibleStaffId,
            model: cmd.model,
            serialNo: cmd.serialNo,
            manufacturer: cmd.manufacturer,
            status: cmd.status,
            location: cmd.location,
            purchaseAmount: cmd.purchaseAmount,
            purchasedAt: cmd.purchasedAt,
            warrantyUntil: cmd.warrantyUntil,
            intakeBatchId: nextBatchId,
            remark: cmd.remark,
          });
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('medical_equipment', cmd.equipmentId, locked.version, fields.setSql, fields.params);
          } catch (err) {
            const fk = fkError(err);
            if (fk) throw fk;
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          const action = locked.status !== cmd.status ? 'status_change' : 'update';
          await repo.insertEquipmentHistory(tx.client, {
            equipmentId: cmd.equipmentId,
            equipmentVersion: newVersion,
            action,
            fromStatus: locked.status,
            toStatus: cmd.status,
            operatorId: principal.userId,
            operatorName: cmd.operatorName,
            comment: cmd.comment,
          });
          await tx.audit({ action: `equipment.${action === 'status_change' ? 'status_change' : 'update'}`, entity: EQUIPMENT_ENTITY, entityId: cmd.equipmentId, entityVersion: newVersion, summary: action === 'status_change' ? '设备状态变更' : '编辑设备信息', detail: { fromStatus: locked.status, toStatus: cmd.status } });
          await tx.outbox({ eventType: `equipment.${action === 'status_change' ? 'status_changed' : 'updated'}`, entity: EQUIPMENT_ENTITY, entityId: cmd.equipmentId, entityVersion: newVersion, payload: { fromStatus: locked.status, toStatus: cmd.status } });
          return { id: cmd.equipmentId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}

export type { pg };
