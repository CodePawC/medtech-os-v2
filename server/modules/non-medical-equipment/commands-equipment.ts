/**
 * non-medical-equipment 写命令（设备台账）：全部走 kernel/command 的 runCommand（事务 + 行锁 + version 乐观锁 +
 * 幂等键 + 审计/outbox 同事务）；新增/编辑/状态变更同事务写 non_medical_equipment_history（每版本一条）。
 * 校验：分类必须 ledger_type='non_medical' 且 is_active；带 intakeBatchId 时批次必须为 draft（422 LEDGER_INVALID_STATE）；
 * asset_code 唯一冲突 409；非法状态流转 422 LEDGER_INVALID_STATE。SQL 只出现在 repository*.ts。
 */
import { runCommand } from '../../kernel/command.js';
import { ERROR_CODES, conflict } from '../../shared/errors.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  NME_COMMANDS,
  NME_ENTITY,
  NME_ID_PREFIX,
  NME_LEDGER_TYPE,
  NME_STATUS_LABELS,
  type NmeStatus,
} from './constants.js';
import * as repo from './repository.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { CreateEquipmentBody, EquipmentStatusBody, UpdateEquipmentBody } from './schema.js';
import {
  baseCtx,
  checkError,
  equipmentNotFound,
  fkError,
  invalidTransition,
  isCheckViolation,
  isUniqueViolation,
  newId,
  validationError,
  versionConflict,
} from './command-helpers.js';

/** 允许的状态流转（retired 仅可再处置为 disposed；disposed 为终态）。 */
const ALLOWED_TRANSITIONS: Record<NmeStatus, readonly NmeStatus[]> = {
  in_stock: ['in_use', 'idle', 'under_repair', 'borrowed', 'retired', 'disposed'],
  in_use: ['in_stock', 'idle', 'under_repair', 'borrowed', 'retired', 'disposed'],
  idle: ['in_stock', 'in_use', 'under_repair', 'borrowed', 'retired', 'disposed'],
  under_repair: ['in_stock', 'in_use', 'idle', 'borrowed', 'retired', 'disposed'],
  borrowed: ['in_stock', 'in_use', 'idle', 'under_repair', 'retired', 'disposed'],
  retired: ['disposed'],
  disposed: [],
};

export function assertStatusTransition(from: string, to: string): void {
  const allowed = ALLOWED_TRANSITIONS[from as NmeStatus];
  if (!allowed || !allowed.includes(to as NmeStatus)) {
    const fromLabel = (NME_STATUS_LABELS as Record<string, string>)[from] ?? from;
    const toLabel = (NME_STATUS_LABELS as Record<string, string>)[to] ?? to;
    throw invalidTransition(`不允许的状态流转：${fromLabel} → ${toLabel}`, { fromStatus: from, toStatus: to });
  }
}

function nullIfEmpty(v: string | null | undefined): string | null {
  return v === undefined || v === null || v === '' ? null : v;
}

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
        name: NME_COMMANDS.CREATE,
        async execute(tx, cmd) {
          const category = await repo.findCategoryById(tx.client, cmd.categoryId);
          if (!category) throw validationError('设备分类不存在', 'categoryId');
          if (category.ledger_type !== NME_LEDGER_TYPE) throw validationError('设备分类不属于非医设备台账', 'categoryId');
          if (!category.is_active) throw validationError('设备分类已停用', 'categoryId');
          if (cmd.intakeBatchId) {
            const batch = await tx.lockById<{ id: string; status: string }>('non_medical_equipment_intake_batches', cmd.intakeBatchId);
            if (!batch) throw validationError('入库批次不存在', 'intakeBatchId');
            if (batch.status !== 'draft') throw invalidTransition('仅草稿状态的入库批次可挂设备', { batchId: batch.id, status: batch.status });
          }
          const id = newId(NME_ID_PREFIX);
          try {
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
          await tx.audit({
            action: 'non_medical_equipment.create',
            entity: NME_ENTITY,
            entityId: id,
            entityVersion: 1,
            summary: '新增非医设备',
            detail: { assetCode: cmd.assetCode, categoryId: cmd.categoryId, status: cmd.status },
          });
          await tx.outbox({
            eventType: 'non_medical_equipment.created',
            entity: NME_ENTITY,
            entityId: id,
            entityVersion: 1,
            payload: { assetCode: cmd.assetCode, status: cmd.status },
          });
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
        intakeBatchId: nullIfEmpty(body.intakeBatchId),
        remark: body.remark,
        comment: body.comment,
      },
      {
        name: NME_COMMANDS.UPDATE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.EquipmentRow>('non_medical_equipment', cmd.equipmentId);
          if (!locked) throw equipmentNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          const category = await repo.findCategoryById(tx.client, cmd.categoryId);
          if (!category) throw validationError('设备分类不存在', 'categoryId');
          if (category.ledger_type !== NME_LEDGER_TYPE) throw validationError('设备分类不属于非医设备台账', 'categoryId');
          if (!category.is_active && category.id !== locked.category_id) throw validationError('设备分类已停用', 'categoryId');
          if (cmd.intakeBatchId && cmd.intakeBatchId !== locked.intake_batch_id) {
            const batch = await tx.lockById<{ id: string; status: string }>('non_medical_equipment_intake_batches', cmd.intakeBatchId);
            if (!batch) throw validationError('入库批次不存在', 'intakeBatchId');
            if (batch.status !== 'draft') throw invalidTransition('仅草稿状态的入库批次可挂设备', { batchId: batch.id, status: batch.status });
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
            intakeBatchId: cmd.intakeBatchId,
            remark: cmd.remark,
          });
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('non_medical_equipment', cmd.equipmentId, locked.version, fields.setSql, fields.params);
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
          await tx.audit({
            action: `non_medical_equipment.${action === 'status_change' ? 'status_change' : 'update'}`,
            entity: NME_ENTITY,
            entityId: cmd.equipmentId,
            entityVersion: newVersion,
            summary: action === 'status_change' ? '非医设备状态变更' : '编辑非医设备信息',
            detail: { fromStatus: locked.status, toStatus: cmd.status },
          });
          await tx.outbox({
            eventType: `non_medical_equipment.${action === 'status_change' ? 'status_changed' : 'updated'}`,
            entity: NME_ENTITY,
            entityId: cmd.equipmentId,
            entityVersion: newVersion,
            payload: { fromStatus: locked.status, toStatus: cmd.status },
          });
          return { id: cmd.equipmentId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async changeStatus(principal: RequestPrincipal, id: string, body: EquipmentStatusBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        operatorName: principal.displayName,
        equipmentId: id,
        expectedVersion: body.expectedVersion,
        status: body.status,
        comment: body.comment,
      },
      {
        name: NME_COMMANDS.STATUS,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.EquipmentRow>('non_medical_equipment', cmd.equipmentId);
          if (!locked) throw equipmentNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          assertStatusTransition(locked.status, cmd.status);
          const newVersion = await tx.updateWithVersion('non_medical_equipment', cmd.equipmentId, locked.version, 'status = $3', [cmd.status]);
          await repo.insertEquipmentHistory(tx.client, {
            equipmentId: cmd.equipmentId,
            equipmentVersion: newVersion,
            action: 'status_change',
            fromStatus: locked.status,
            toStatus: cmd.status,
            operatorId: principal.userId,
            operatorName: cmd.operatorName,
            comment: cmd.comment,
          });
          await tx.audit({
            action: 'non_medical_equipment.status_change',
            entity: NME_ENTITY,
            entityId: cmd.equipmentId,
            entityVersion: newVersion,
            summary: '非医设备状态变更',
            detail: { fromStatus: locked.status, toStatus: cmd.status },
          });
          await tx.outbox({
            eventType: 'non_medical_equipment.status_changed',
            entity: NME_ENTITY,
            entityId: cmd.equipmentId,
            entityVersion: newVersion,
            payload: { fromStatus: locked.status, toStatus: cmd.status },
          });
          return { id: cmd.equipmentId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}
