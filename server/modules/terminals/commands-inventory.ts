/**
 * terminals 盘点单写命令（runCommand）：create / start / updateItem / complete / cancel。
 * - create：status=draft；started_by=当前主体；department_id 可空（空=全部未处置设备）。
 * - start（draft→in_progress）：生成明细（未处置设备；department_id 空=全部，否则该科室；expected_department_id=设备当前科室；已有 items 跳过）。
 * - updateItem：仅 in_progress 可登记（result/actual_location/remark；checked_by=当前主体，checked_at=now）；明细无 version 列。
 * - complete（in_progress→completed）：写 completed_by/completed_at；其余状态 422 LEDGER_INVALID_STATE。
 * - cancel（draft/in_progress→cancelled）；completed 不可取消。
 */
import { runCommand } from '../../kernel/command.js';
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  TERMINAL_COMMANDS,
  TERMINAL_INVENTORY_ENTITY,
  TERMINAL_INVENTORY_ID_PREFIX,
} from './constants.js';
import * as repo from './repository.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { CreateTerminalInventoryBody, UpdateTerminalInventoryItemBody } from './schema.js';
import {
  baseCtx,
  checkError,
  fkError,
  invalidState,
  inventoryNotFound,
  newId,
  nullIfEmpty,
  versionConflict,
} from './command-kit.js';

export class TerminalInventoryCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  private get runDeps(): CommandDeps {
    return this.deps();
  }

  async create(principal: RequestPrincipal, body: CreateTerminalInventoryBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        title: body.title,
        departmentId: nullIfEmpty(body.departmentId),
        remark: body.remark,
      },
      {
        name: TERMINAL_COMMANDS.INVENTORY_CREATE,
        async execute(tx, cmd) {
          const id = newId(TERMINAL_INVENTORY_ID_PREFIX);
          try {
            await repo.insertInventory(tx.client, {
              id,
              title: cmd.title,
              departmentId: cmd.departmentId,
              remark: cmd.remark,
              startedBy: principal.userId,
            });
          } catch (err) {
            const fk = fkError(err);
            if (fk) throw fk;
            if (typeof err === 'object' && err !== null && (err as { code?: string }).code === '23514') throw checkError(err);
            throw err;
          }
          await tx.audit({ action: 'terminal_inventory.create', entity: TERMINAL_INVENTORY_ENTITY, entityId: id, entityVersion: 1, summary: '新建终端设备盘点单', detail: { title: cmd.title, departmentId: cmd.departmentId } });
          await tx.outbox({ eventType: 'terminal_inventory.created', entity: TERMINAL_INVENTORY_ENTITY, entityId: id, entityVersion: 1, payload: { title: cmd.title, departmentId: cmd.departmentId } });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async start(principal: RequestPrincipal, id: string, body: { expectedVersion: number }, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), inventoryId: id, expectedVersion: body.expectedVersion },
      {
        name: TERMINAL_COMMANDS.INVENTORY_START,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.TerminalInventoryRow>('terminal_inventories', cmd.inventoryId);
          if (!locked) throw inventoryNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status !== 'draft') throw invalidState('仅草稿状态的盘点单可以开始盘点');
          const seeded = await repo.seedInventoryItems(tx.client, cmd.inventoryId, locked.department_id);
          const set = repo.inventoryStartSet();
          const newVersion = await tx.updateWithVersion('terminal_inventories', cmd.inventoryId, locked.version, set.setSql, set.params);
          await tx.audit({ action: 'terminal_inventory.start', entity: TERMINAL_INVENTORY_ENTITY, entityId: cmd.inventoryId, entityVersion: newVersion, summary: '开始终端设备盘点', detail: { seeded, departmentId: locked.department_id } });
          await tx.outbox({ eventType: 'terminal_inventory.started', entity: TERMINAL_INVENTORY_ENTITY, entityId: cmd.inventoryId, entityVersion: newVersion, payload: { seeded, departmentId: locked.department_id } });
          return { id: cmd.inventoryId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async updateItem(
    principal: RequestPrincipal,
    inventoryId: string,
    itemId: number,
    body: UpdateTerminalInventoryItemBody,
    reqCtx: RequestCtx,
  ): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        inventoryId,
        itemId,
        result: body.result,
        actualLocation: body.actualLocation,
        remark: body.remark,
      },
      {
        name: TERMINAL_COMMANDS.INVENTORY_UPDATE_ITEM,
        async execute(tx, cmd) {
          const inv = await tx.lockById<repo.TerminalInventoryRow>('terminal_inventories', cmd.inventoryId);
          if (!inv) throw inventoryNotFound();
          if (inv.status !== 'in_progress') throw invalidState('仅盘点中的盘点单可以登记明细');
          const item = await repo.findInventoryItem(tx.client, cmd.inventoryId, cmd.itemId);
          if (!item) throw new AppError(ERROR_CODES.TERMINAL_INVENTORY_NOT_FOUND, 404, '盘点明细不存在');
          try {
            await repo.updateInventoryItem(tx.client, cmd.inventoryId, cmd.itemId, {
              result: cmd.result,
              actualLocation: cmd.actualLocation,
              remark: cmd.remark,
              checkedBy: principal.userId,
            });
          } catch (err) {
            if (typeof err === 'object' && err !== null && (err as { code?: string }).code === '23514') throw checkError(err);
            throw err;
          }
          // 明细无 version 列：用盘点单当前 version 作为事件版本（同时刷新盘点单 updated_at/version 以便列表排序与乐观锁）
          const invVersion = await tx.updateWithVersion('terminal_inventories', cmd.inventoryId, inv.version, 'remark = remark', []);
          await tx.audit({ action: 'terminal_inventory.update_item', entity: TERMINAL_INVENTORY_ENTITY, entityId: cmd.inventoryId, entityVersion: invVersion, summary: '登记终端盘点明细', detail: { itemId: cmd.itemId, deviceId: item.device_id, result: cmd.result } });
          await tx.outbox({ eventType: 'terminal_inventory.item_updated', entity: TERMINAL_INVENTORY_ENTITY, entityId: cmd.inventoryId, entityVersion: invVersion, payload: { itemId: cmd.itemId, deviceId: item.device_id, result: cmd.result } });
          return { id: cmd.inventoryId, version: invVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async complete(principal: RequestPrincipal, id: string, body: { expectedVersion: number }, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), inventoryId: id, expectedVersion: body.expectedVersion },
      {
        name: TERMINAL_COMMANDS.INVENTORY_COMPLETE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.TerminalInventoryRow>('terminal_inventories', cmd.inventoryId);
          if (!locked) throw inventoryNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status !== 'in_progress') throw invalidState('仅盘点中的盘点单可以完成');
          const set = repo.inventoryCompleteSet(principal.userId);
          const newVersion = await tx.updateWithVersion('terminal_inventories', cmd.inventoryId, locked.version, set.setSql, set.params);
          await tx.audit({ action: 'terminal_inventory.complete', entity: TERMINAL_INVENTORY_ENTITY, entityId: cmd.inventoryId, entityVersion: newVersion, summary: '完成终端设备盘点', detail: { completedBy: principal.userId } });
          await tx.outbox({ eventType: 'terminal_inventory.completed', entity: TERMINAL_INVENTORY_ENTITY, entityId: cmd.inventoryId, entityVersion: newVersion, payload: { completedBy: principal.userId } });
          return { id: cmd.inventoryId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async cancel(principal: RequestPrincipal, id: string, body: { expectedVersion: number }, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), inventoryId: id, expectedVersion: body.expectedVersion },
      {
        name: TERMINAL_COMMANDS.INVENTORY_CANCEL,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.TerminalInventoryRow>('terminal_inventories', cmd.inventoryId);
          if (!locked) throw inventoryNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status === 'completed' || locked.status === 'cancelled') throw invalidState('已完成或已取消的盘点单不能再取消');
          const set = repo.inventoryCancelSet();
          const newVersion = await tx.updateWithVersion('terminal_inventories', cmd.inventoryId, locked.version, set.setSql, set.params);
          await tx.audit({ action: 'terminal_inventory.cancel', entity: TERMINAL_INVENTORY_ENTITY, entityId: cmd.inventoryId, entityVersion: newVersion, summary: '取消终端设备盘点单', detail: { fromStatus: locked.status } });
          await tx.outbox({ eventType: 'terminal_inventory.cancelled', entity: TERMINAL_INVENTORY_ENTITY, entityId: cmd.inventoryId, entityVersion: newVersion, payload: { fromStatus: locked.status } });
          return { id: cmd.inventoryId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}
