/**
 * non-medical-equipment 写命令（盘点单 / 盘点明细）：全部走 runCommand（事务 + 行锁 + version 乐观锁 +
 * 幂等键 + 审计/outbox 同事务）。
 * 状态机：draft →(start) in_progress →(complete) completed；draft/in_progress →(cancel) cancelled。
 * start：快照生成明细（department_id 空=全部未处置设备；expected_department_id=设备当前 department_id；result=pending；已有 items 跳过）。
 * check：仅 in_progress 可登记 result/actual_location/remark，写 checked_by/checked_at。
 * complete：写 completed_by/completed_at；差异（mismatch/missing/surplus）写审计与 outbox，不直接改设备主表。
 */
import { runCommand } from '../../kernel/command.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { NME_COMMANDS, NME_INVENTORY_DIFF_RESULTS, NME_INVENTORY_ENTITY, NME_INVENTORY_ID_PREFIX } from './constants.js';
import * as ledgerRepo from './repository-ledger.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { CreateInventoryBody, InventoryActionBody, InventoryItemUpdateBody } from './schema.js';
import {
  baseCtx,
  checkError,
  fkError,
  inventoryItemNotFound,
  inventoryNotFound,
  invalidTransition,
  isCheckViolation,
  newId,
  versionConflict,
} from './command-helpers.js';

function nullIfEmpty(v: string | null | undefined): string | null {
  return v === undefined || v === null || v === '' ? null : v;
}

export class InventoryCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  private get runDeps(): CommandDeps {
    return this.deps();
  }

  async create(principal: RequestPrincipal, body: CreateInventoryBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        title: body.title,
        departmentId: nullIfEmpty(body.departmentId),
        remark: body.remark,
      },
      {
        name: NME_COMMANDS.INVENTORY_CREATE,
        async execute(tx, cmd) {
          const id = newId(NME_INVENTORY_ID_PREFIX);
          try {
            await ledgerRepo.insertInventory(tx.client, {
              id,
              title: cmd.title,
              departmentId: cmd.departmentId,
              remark: cmd.remark,
              startedBy: principal.userId,
            });
          } catch (err) {
            const fk = fkError(err);
            if (fk) throw fk;
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          await tx.audit({
            action: 'non_medical_equipment_inventory.create',
            entity: NME_INVENTORY_ENTITY,
            entityId: id,
            entityVersion: 1,
            summary: '新建非医设备盘点单',
            detail: { title: cmd.title, departmentId: cmd.departmentId },
          });
          await tx.outbox({
            eventType: 'non_medical_equipment_inventory.created',
            entity: NME_INVENTORY_ENTITY,
            entityId: id,
            entityVersion: 1,
            payload: { status: 'draft', departmentId: cmd.departmentId },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async start(principal: RequestPrincipal, id: string, body: InventoryActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        inventoryId: id,
        expectedVersion: body.expectedVersion,
        comment: body.comment,
      },
      {
        name: NME_COMMANDS.INVENTORY_START,
        async execute(tx, cmd) {
          const locked = await tx.lockById<ledgerRepo.InventoryRow>('non_medical_equipment_inventories', cmd.inventoryId);
          if (!locked) throw inventoryNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status !== 'draft') throw invalidTransition('仅草稿状态的盘点单可开始盘点', { status: locked.status });
          const snap = await ledgerRepo.startInventorySnapshot(tx.client, cmd.inventoryId, locked.version, locked.department_id);
          await tx.audit({
            action: 'non_medical_equipment_inventory.start',
            entity: NME_INVENTORY_ENTITY,
            entityId: cmd.inventoryId,
            entityVersion: snap.version,
            summary: '开始非医设备盘点（生成盘点明细快照）',
            detail: { insertedItems: snap.inserted, departmentId: locked.department_id, comment: cmd.comment },
          });
          await tx.outbox({
            eventType: 'non_medical_equipment_inventory.started',
            entity: NME_INVENTORY_ENTITY,
            entityId: cmd.inventoryId,
            entityVersion: snap.version,
            payload: { insertedItems: snap.inserted, status: 'in_progress' },
          });
          return { id: cmd.inventoryId, version: snap.version };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async checkItem(
    principal: RequestPrincipal,
    id: string,
    itemId: string,
    body: InventoryItemUpdateBody,
    reqCtx: RequestCtx,
  ): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        inventoryId: id,
        itemId,
        result: body.result,
        actualLocation: body.actualLocation,
        remark: body.remark,
      },
      {
        name: NME_COMMANDS.INVENTORY_CHECK,
        async execute(tx, cmd) {
          const locked = await tx.lockById<ledgerRepo.InventoryRow>('non_medical_equipment_inventories', cmd.inventoryId);
          if (!locked) throw inventoryNotFound();
          if (locked.status !== 'in_progress') throw invalidTransition('仅盘点中的盘点单可登记明细', { status: locked.status });
          const updated = await ledgerRepo.updateInventoryItemCheck(tx.client, cmd.inventoryId, cmd.itemId, {
            result: cmd.result,
            actualLocation: cmd.actualLocation,
            remark: cmd.remark,
            checkedBy: principal.userId,
          });
          if (!updated) throw inventoryItemNotFound();
          await tx.audit({
            action: 'non_medical_equipment_inventory.check',
            entity: NME_INVENTORY_ENTITY,
            entityId: cmd.inventoryId,
            entityVersion: locked.version,
            summary: '登记非医设备盘点明细',
            detail: { itemId: Number(updated.id), equipmentId: updated.equipment_id, result: cmd.result, actualLocation: cmd.actualLocation },
          });
          await tx.outbox({
            eventType: 'non_medical_equipment_inventory.checked',
            entity: NME_INVENTORY_ENTITY,
            entityId: cmd.inventoryId,
            entityVersion: locked.version,
            payload: { itemId: Number(updated.id), equipmentId: updated.equipment_id, result: cmd.result },
          });
          return { id: String(updated.id), version: locked.version };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async complete(principal: RequestPrincipal, id: string, body: InventoryActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        inventoryId: id,
        expectedVersion: body.expectedVersion,
        comment: body.comment,
      },
      {
        name: NME_COMMANDS.INVENTORY_COMPLETE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<ledgerRepo.InventoryRow>('non_medical_equipment_inventories', cmd.inventoryId);
          if (!locked) throw inventoryNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status !== 'in_progress') throw invalidTransition('仅盘点中的盘点单可完成', { status: locked.status });
          const counts = await ledgerRepo.inventoryResultCounts(tx.client, cmd.inventoryId);
          const diffCounts: Record<string, number> = {};
          for (const key of NME_INVENTORY_DIFF_RESULTS) diffCounts[key] = counts[key] ?? 0;
          const diffTotal = NME_INVENTORY_DIFF_RESULTS.reduce((sum, key) => sum + (diffCounts[key] ?? 0), 0);
          let newVersion: number;
          try {
            newVersion = await ledgerRepo.completeInventoryRow(tx.client, cmd.inventoryId, locked.version, principal.userId);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          await tx.audit({
            action: 'non_medical_equipment_inventory.complete',
            entity: NME_INVENTORY_ENTITY,
            entityId: cmd.inventoryId,
            entityVersion: newVersion,
            summary: '完成非医设备盘点（差异写入审计，不改设备主表）',
            detail: { counts, diffCounts, diffTotal, comment: cmd.comment },
          });
          await tx.outbox({
            eventType: 'non_medical_equipment_inventory.completed',
            entity: NME_INVENTORY_ENTITY,
            entityId: cmd.inventoryId,
            entityVersion: newVersion,
            payload: { counts, diffCounts, diffTotal, status: 'completed' },
          });
          if (diffTotal > 0) {
            await tx.outbox({
              eventType: 'non_medical_equipment_inventory.diff_detected',
              entity: NME_INVENTORY_ENTITY,
              entityId: cmd.inventoryId,
              entityVersion: newVersion,
              payload: { diffCounts, diffTotal },
            });
          }
          return { id: cmd.inventoryId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async cancel(principal: RequestPrincipal, id: string, body: InventoryActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        inventoryId: id,
        expectedVersion: body.expectedVersion,
        comment: body.comment,
      },
      {
        name: NME_COMMANDS.INVENTORY_CANCEL,
        async execute(tx, cmd) {
          const locked = await tx.lockById<ledgerRepo.InventoryRow>('non_medical_equipment_inventories', cmd.inventoryId);
          if (!locked) throw inventoryNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status !== 'draft' && locked.status !== 'in_progress') {
            throw invalidTransition('仅草稿或盘点中的盘点单可取消', { status: locked.status });
          }
          const newVersion = await tx.updateWithVersion('non_medical_equipment_inventories', cmd.inventoryId, locked.version, 'status = $3', ['cancelled']);
          await tx.audit({
            action: 'non_medical_equipment_inventory.cancel',
            entity: NME_INVENTORY_ENTITY,
            entityId: cmd.inventoryId,
            entityVersion: newVersion,
            summary: '取消非医设备盘点单',
            detail: { comment: cmd.comment },
          });
          await tx.outbox({
            eventType: 'non_medical_equipment_inventory.cancelled',
            entity: NME_INVENTORY_ENTITY,
            entityId: cmd.inventoryId,
            entityVersion: newVersion,
            payload: { status: 'cancelled' },
          });
          return { id: cmd.inventoryId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}
