/**
 * terminals 设备台账写命令（runCommand：事务 + 行锁 + version 乐观锁 + 幂等键 + 审计/outbox 同事务）：
 * - create：新增终端设备（category 必须 ledger_type='terminal' 且启用；同事务写履历 create v1；id 前缀 TRM-）。
 * - update：编辑（expectedVersion；asset_code 不可改；状态变化时履历 action='status_change'，否则 'update'）。
 * - statusChange：仅改状态 + 说明（履历 action='status_change'；同版本号）。
 * - 如挂 intakeBatchId：目标批次必须存在且为 draft；批次为非 draft 时 422 LEDGER_INVALID_STATE。
 * SQL 只出现在 repository-*.ts。
 */
import { runCommand } from '../../kernel/command.js';
import { ERROR_CODES, conflict, isUniqueViolation, unprocessable } from '../../shared/errors.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  TERMINAL_COMMANDS,
  TERMINAL_ENTITY,
  TERMINAL_ID_PREFIX,
} from './constants.js';
import * as repo from './repository.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { CreateTerminalBody, TerminalStatusChangeBody, UpdateTerminalBody } from './schema.js';
import {
  baseCtx,
  checkError,
  fkError,
  invalidState,
  newId,
  nullIfEmpty,
  terminalNotFound,
  versionConflict,
} from './command-kit.js';

/** 校验分类归属终端台账 + 目标批次为草稿（事务内读取，避免 TOCTOU）。 */
async function guardRefs(client: import('pg').PoolClient, categoryId: string, intakeBatchId: string | null): Promise<void> {
  const category = await repo.findTerminalCategory(client, categoryId);
  if (!category) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '设备分类必须为终端台账分类且已启用', { field: 'categoryId' });
  if (intakeBatchId !== null) {
    const batch = await repo.findBatchStatusById(client, intakeBatchId);
    if (!batch) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '验收入库批次不存在', { field: 'intakeBatchId' });
    if (batch.status !== 'draft') throw invalidState('验收入库批次已完成或已取消，不能挂接设备');
  }
}

export class TerminalDeviceCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  private get runDeps(): CommandDeps {
    return this.deps();
  }

  async create(principal: RequestPrincipal, body: CreateTerminalBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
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
        deviceType: body.deviceType,
        hostname: body.hostname,
        ipAddress: body.ipAddress,
        macAddress: body.macAddress,
        osName: body.osName,
        spec: body.spec,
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
        name: TERMINAL_COMMANDS.CREATE,
        async execute(tx, cmd) {
          const id = newId(TERMINAL_ID_PREFIX);
          try {
            await guardRefs(tx.client, cmd.categoryId, cmd.intakeBatchId);
            await repo.insertTerminal(tx.client, {
              id,
              assetCode: cmd.assetCode,
              name: cmd.name,
              categoryId: cmd.categoryId,
              departmentId: cmd.departmentId,
              supplierId: cmd.supplierId,
              responsibleStaffId: cmd.responsibleStaffId,
              deviceType: cmd.deviceType,
              hostname: cmd.hostname.toLowerCase(),
              ipAddress: cmd.ipAddress,
              macAddress: cmd.macAddress.toUpperCase(),
              osName: cmd.osName,
              spec: cmd.spec,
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
            if (typeof err === 'object' && err !== null && (err as { code?: string }).code === '23514') throw checkError(err);
            throw err;
          }
          await repo.insertTerminalHistory(tx.client, {
            deviceId: id,
            deviceVersion: 1,
            action: 'create',
            fromStatus: null,
            toStatus: cmd.status,
            operatorId: principal.userId,
            operatorName: cmd.operatorName,
            comment: cmd.remark,
          });
          await tx.audit({ action: 'terminal.create', entity: TERMINAL_ENTITY, entityId: id, entityVersion: 1, summary: '新增终端设备', detail: { assetCode: cmd.assetCode, deviceType: cmd.deviceType, status: cmd.status } });
          await tx.outbox({ eventType: 'terminal.created', entity: TERMINAL_ENTITY, entityId: id, entityVersion: 1, payload: { assetCode: cmd.assetCode, deviceType: cmd.deviceType, status: cmd.status } });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async update(principal: RequestPrincipal, id: string, body: UpdateTerminalBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        operatorName: principal.displayName,
        deviceId: id,
        expectedVersion: body.expectedVersion,
        name: body.name,
        categoryId: body.categoryId,
        departmentId: nullIfEmpty(body.departmentId),
        supplierId: nullIfEmpty(body.supplierId),
        responsibleStaffId: nullIfEmpty(body.responsibleStaffId),
        deviceType: body.deviceType,
        hostname: body.hostname,
        ipAddress: body.ipAddress,
        macAddress: body.macAddress,
        osName: body.osName,
        spec: body.spec,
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
        name: TERMINAL_COMMANDS.UPDATE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.TerminalDeviceRow>('terminal_devices', cmd.deviceId);
          if (!locked) throw terminalNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          await guardRefs(tx.client, cmd.categoryId, cmd.intakeBatchId);
          const fields = repo.terminalFieldsSet({
            name: cmd.name,
            categoryId: cmd.categoryId,
            departmentId: cmd.departmentId,
            supplierId: cmd.supplierId,
            responsibleStaffId: cmd.responsibleStaffId,
            deviceType: cmd.deviceType,
            hostname: cmd.hostname.toLowerCase(),
            ipAddress: cmd.ipAddress,
            macAddress: cmd.macAddress.toUpperCase(),
            osName: cmd.osName,
            spec: cmd.spec,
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
            newVersion = await tx.updateWithVersion('terminal_devices', cmd.deviceId, locked.version, fields.setSql, fields.params);
          } catch (err) {
            const fk = fkError(err);
            if (fk) throw fk;
            if (typeof err === 'object' && err !== null && (err as { code?: string }).code === '23514') throw checkError(err);
            throw err;
          }
          const action = locked.status !== cmd.status ? 'status_change' : 'update';
          await repo.insertTerminalHistory(tx.client, {
            deviceId: cmd.deviceId,
            deviceVersion: newVersion,
            action,
            fromStatus: locked.status,
            toStatus: cmd.status,
            operatorId: principal.userId,
            operatorName: cmd.operatorName,
            comment: cmd.comment,
          });
          await tx.audit({ action: `terminal.${action}`, entity: TERMINAL_ENTITY, entityId: cmd.deviceId, entityVersion: newVersion, summary: action === 'status_change' ? '终端设备状态变更' : '编辑终端设备信息', detail: { fromStatus: locked.status, toStatus: cmd.status } });
          await tx.outbox({ eventType: action === 'status_change' ? 'terminal.status_changed' : 'terminal.updated', entity: TERMINAL_ENTITY, entityId: cmd.deviceId, entityVersion: newVersion, payload: { fromStatus: locked.status, toStatus: cmd.status } });
          return { id: cmd.deviceId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async statusChange(principal: RequestPrincipal, id: string, body: TerminalStatusChangeBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        operatorName: principal.displayName,
        deviceId: id,
        expectedVersion: body.expectedVersion,
        status: body.status,
        comment: body.comment,
      },
      {
        name: TERMINAL_COMMANDS.STATUS_CHANGE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.TerminalDeviceRow>('terminal_devices', cmd.deviceId);
          if (!locked) throw terminalNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status === 'disposed') throw invalidState('已处置的终端设备不能再变更状态');
          const patch = repo.devicePatchSet({ status: cmd.status });
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('terminal_devices', cmd.deviceId, locked.version, patch.setSql, patch.params);
          } catch (err) {
            if (typeof err === 'object' && err !== null && (err as { code?: string }).code === '23514') throw checkError(err);
            throw err;
          }
          await repo.insertTerminalHistory(tx.client, {
            deviceId: cmd.deviceId,
            deviceVersion: newVersion,
            action: 'status_change',
            fromStatus: locked.status,
            toStatus: cmd.status,
            operatorId: principal.userId,
            operatorName: cmd.operatorName,
            comment: cmd.comment,
          });
          await tx.audit({ action: 'terminal.status_change', entity: TERMINAL_ENTITY, entityId: cmd.deviceId, entityVersion: newVersion, summary: '终端设备状态变更', detail: { fromStatus: locked.status, toStatus: cmd.status } });
          await tx.outbox({ eventType: 'terminal.status_changed', entity: TERMINAL_ENTITY, entityId: cmd.deviceId, entityVersion: newVersion, payload: { fromStatus: locked.status, toStatus: cmd.status } });
          return { id: cmd.deviceId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}
