/**
 * fixed-assets 写命令（固定资产盘点单）：全部走 runCommand。
 * 状态机：draft → in_progress → completed；draft/in_progress → cancelled。
 * - 创建：draft，started_by = 当前用户。
 * - 开始盘点：仅 draft；快照全部未处置卡片为明细（expected_department = 卡片 using_department，result = pending）；
 *   重复开始/已有明细的卡片跳过（ON CONFLICT DO NOTHING），version+1。
 * - 明细盘点：仅 in_progress 盘点单；登记 result（matched/mismatch/missing/surplus）、actual_location、remark、checked_by/checked_at。
 * - 完成：仅 in_progress；completed_by/at 同写（CHECK complete_consistent），version+1。
 * - 取消：仅 draft/in_progress；version+1。
 */
import { runCommand } from '../../kernel/command.js';
import { ERROR_CODES, conflict } from '../../shared/errors.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  FIXED_ASSET_COMMANDS,
  INVENTORY_ENTITY,
  INVENTORY_ID_PREFIX,
  INVENTORY_ITEM_ENTITY,
} from './constants.js';
import * as optRepo from './repository-cards-options.js';
import * as repo from './repository-inventories.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { CreateInventoryBody, InventoryActionBody, InventoryItemCheckBody } from './schema.js';
import {
  baseCtx,
  checkError,
  inventoryNotFound,
  invalidTransition,
  isCheckViolation,
  isUniqueViolation,
  newId,
  versionConflict,
} from './command-helpers.js';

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
      { ...baseCtx(principal, reqCtx), title: body.title, remark: body.remark },
      {
        name: FIXED_ASSET_COMMANDS.INVENTORY_CREATE,
        async execute(tx, cmd) {
          const id = newId(INVENTORY_ID_PREFIX);
          try {
            await repo.insertInventory(tx.client, { id, title: cmd.title, remark: cmd.remark, startedBy: principal.userId });
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          await tx.audit({
            action: 'fixed_asset_inventory.create',
            entity: INVENTORY_ENTITY,
            entityId: id,
            entityVersion: 1,
            summary: '新建固定资产盘点单',
            detail: { title: cmd.title },
          });
          await tx.outbox({
            eventType: 'fixed_asset_inventory.created',
            entity: INVENTORY_ENTITY,
            entityId: id,
            entityVersion: 1,
            payload: { status: 'draft' },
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
      { ...baseCtx(principal, reqCtx), inventoryId: id, expectedVersion: body.expectedVersion },
      {
        name: FIXED_ASSET_COMMANDS.INVENTORY_START,
        async execute(tx, cmd) {
          const inv = await tx.lockById<repo.InventoryRow>('finance_fixed_asset_inventories', cmd.inventoryId);
          if (!inv) throw inventoryNotFound();
          if (cmd.expectedVersion !== undefined && inv.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (inv.status !== 'draft') throw invalidTransition('仅草稿状态的盘点单可开始盘点');
          const assets = await optRepo.listNonDisposedAssetsForSnapshot(tx.client);
          const inserted = await repo.snapshotInventoryItems(tx.client, inv.id, assets);
          const fields = repo.inventoryStatusFieldsSet('in_progress');
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('finance_fixed_asset_inventories', inv.id, inv.version, fields.setSql, fields.params);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          await tx.audit({
            action: 'fixed_asset_inventory.start',
            entity: INVENTORY_ENTITY,
            entityId: inv.id,
            entityVersion: newVersion,
            summary: '开始固定资产盘点（快照未处置卡片）',
            detail: { snapshotCount: assets.length, insertedCount: inserted },
          });
          await tx.outbox({
            eventType: 'fixed_asset_inventory.started',
            entity: INVENTORY_ENTITY,
            entityId: inv.id,
            entityVersion: newVersion,
            payload: { status: 'in_progress', snapshotCount: assets.length },
          });
          return { id: inv.id, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async checkItem(
    principal: RequestPrincipal,
    id: string,
    itemId: number,
    body: InventoryItemCheckBody,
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
        name: FIXED_ASSET_COMMANDS.INVENTORY_CHECK,
        async execute(tx, cmd) {
          const inv = await tx.lockById<repo.InventoryRow>('finance_fixed_asset_inventories', cmd.inventoryId);
          if (!inv) throw inventoryNotFound();
          if (inv.status !== 'in_progress') throw invalidTransition('仅盘点中的盘点单可登记盘点结果');
          let updated: repo.InventoryItemRow | undefined;
          try {
            updated = await repo.updateInventoryItemCheck(tx.client, inv.id, cmd.itemId, {
              result: cmd.result,
              actualLocation: cmd.actualLocation,
              remark: cmd.remark,
              checkedBy: principal.userId,
            });
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          if (!updated) throw inventoryNotFound('盘点明细不存在');
          await tx.audit({
            action: 'fixed_asset_inventory.check',
            entity: INVENTORY_ITEM_ENTITY,
            entityId: String(cmd.itemId),
            entityVersion: 1,
            summary: '登记固定资产盘点结果',
            detail: { inventoryId: inv.id, assetId: updated.asset_id, result: cmd.result },
          });
          await tx.outbox({
            eventType: 'fixed_asset_inventory.item_checked',
            entity: INVENTORY_ITEM_ENTITY,
            entityId: String(cmd.itemId),
            entityVersion: 1,
            payload: { inventoryId: inv.id, assetId: updated.asset_id, result: cmd.result },
          });
          return { id: inv.id, version: inv.version };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async complete(principal: RequestPrincipal, id: string, body: InventoryActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), inventoryId: id, expectedVersion: body.expectedVersion },
      {
        name: FIXED_ASSET_COMMANDS.INVENTORY_COMPLETE,
        async execute(tx, cmd) {
          const inv = await tx.lockById<repo.InventoryRow>('finance_fixed_asset_inventories', cmd.inventoryId);
          if (!inv) throw inventoryNotFound();
          if (cmd.expectedVersion !== undefined && inv.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (inv.status !== 'in_progress') throw invalidTransition('仅盘点中的盘点单可完成盘点');
          // 完成前所有明细须已登记盘点结果（pending 仍存在 → 422）
          const remaining = await repo.countPendingItems(tx.client, inv.id);
          if (remaining > 0) throw invalidTransition(`仍有 ${remaining} 条明细未登记盘点结果，请全部登记后再完成`);
          const fields = repo.inventoryCompleteFieldsSet(principal.userId);
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('finance_fixed_asset_inventories', inv.id, inv.version, fields.setSql, fields.params);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          await tx.audit({
            action: 'fixed_asset_inventory.complete',
            entity: INVENTORY_ENTITY,
            entityId: inv.id,
            entityVersion: newVersion,
            summary: '完成固定资产盘点',
            detail: { title: inv.title },
          });
          await tx.outbox({
            eventType: 'fixed_asset_inventory.completed',
            entity: INVENTORY_ENTITY,
            entityId: inv.id,
            entityVersion: newVersion,
            payload: { status: 'completed' },
          });
          return { id: inv.id, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async cancel(principal: RequestPrincipal, id: string, body: InventoryActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), inventoryId: id, expectedVersion: body.expectedVersion },
      {
        name: FIXED_ASSET_COMMANDS.INVENTORY_CANCEL,
        async execute(tx, cmd) {
          const inv = await tx.lockById<repo.InventoryRow>('finance_fixed_asset_inventories', cmd.inventoryId);
          if (!inv) throw inventoryNotFound();
          if (cmd.expectedVersion !== undefined && inv.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (inv.status !== 'draft' && inv.status !== 'in_progress') throw invalidTransition('仅草稿或盘点中的盘点单可取消');
          const fields = repo.inventoryStatusFieldsSet('cancelled');
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('finance_fixed_asset_inventories', inv.id, inv.version, fields.setSql, fields.params);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '盘点单状态更新冲突，请重试');
            throw err;
          }
          await tx.audit({
            action: 'fixed_asset_inventory.cancel',
            entity: INVENTORY_ENTITY,
            entityId: inv.id,
            entityVersion: newVersion,
            summary: '取消固定资产盘点单',
            detail: { fromStatus: inv.status },
          });
          await tx.outbox({
            eventType: 'fixed_asset_inventory.cancelled',
            entity: INVENTORY_ENTITY,
            entityId: inv.id,
            entityVersion: newVersion,
            payload: { status: 'cancelled' },
          });
          return { id: inv.id, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}
