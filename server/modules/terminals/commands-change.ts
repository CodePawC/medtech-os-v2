/**
 * terminals 变动单写命令（runCommand）：create / approve / reject / cancel。
 * - create：pending；from_department_id/from_staff_id 取自设备当前值；requested_by=当前主体。
 * - approve（pending→approved）：同事务执行设备变更并写设备履历 action='change'：
 *   transfer → department_id=to_department_id；assign → responsible_staff_id=to_staff_id；
 *   return → 清空 department_id 与 responsible_staff_id；repair → status='under_repair'；
 *   scrap → status='retired'；dispose → status='disposed'。
 *   设备变更导致 status 变化的履历 from/to 使用新状态；其余保持原状态。
 * - reject（pending→rejected）/ cancel（pending→cancelled）：写 decided_by/decided_at 或仅 cancel。
 */
import { runCommand } from '../../kernel/command.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  TERMINAL_CHANGE_ENTITY,
  TERMINAL_CHANGE_ID_PREFIX,
  TERMINAL_CHANGE_STATUSES,
  TERMINAL_COMMANDS,
} from './constants.js';
import * as repo from './repository.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { CreateTerminalChangeBody, TerminalChangeDecideBody } from './schema.js';
import {
  baseCtx,
  changeNotFound,
  checkError,
  fkError,
  invalidState,
  newId,
  nullIfEmpty,
  terminalNotFound,
  versionConflict,
} from './command-kit.js';

interface DeviceMutation {
  readonly patch: { departmentId?: string | null; responsibleStaffId?: string | null; status?: string };
  readonly action: string;
}

function buildMutation(changeType: string, toDepartmentId: string | null, toStaffId: string | null): DeviceMutation {
  if (changeType === 'transfer') {
    if (toDepartmentId === null) throw invalidState('科室调拨必须指定目标科室');
    return { patch: { departmentId: toDepartmentId }, action: 'terminal.change.transfer' };
  }
  if (changeType === 'assign') {
    if (toStaffId === null) throw invalidState('指派责任人必须指定目标责任人');
    return { patch: { responsibleStaffId: toStaffId }, action: 'terminal.change.assign' };
  }
  if (changeType === 'return') return { patch: { departmentId: null, responsibleStaffId: null }, action: 'terminal.change.return' };
  if (changeType === 'repair') return { patch: { status: 'under_repair' }, action: 'terminal.change.repair' };
  if (changeType === 'scrap') return { patch: { status: 'retired' }, action: 'terminal.change.scrap' };
  if (changeType === 'dispose') return { patch: { status: 'disposed' }, action: 'terminal.change.dispose' };
  throw invalidState('不支持的变动类型');
}

export class TerminalChangeCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  private get runDeps(): CommandDeps {
    return this.deps();
  }

  async create(principal: RequestPrincipal, body: CreateTerminalChangeBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        deviceId: body.deviceId,
        changeType: body.changeType,
        toDepartmentId: nullIfEmpty(body.toDepartmentId),
        toStaffId: nullIfEmpty(body.toStaffId),
        reason: body.reason,
      },
      {
        name: TERMINAL_COMMANDS.CHANGE_CREATE,
        async execute(tx, cmd) {
          const device = await tx.lockById<repo.TerminalDeviceRow>('terminal_devices', cmd.deviceId);
          if (!device) throw terminalNotFound();
          if (device.status === 'disposed') throw invalidState('已处置的终端设备不能发起变动单');
          const id = newId(TERMINAL_CHANGE_ID_PREFIX);
          try {
            await repo.insertChange(tx.client, {
              id,
              deviceId: cmd.deviceId,
              changeType: cmd.changeType,
              fromDepartmentId: device.department_id,
              toDepartmentId: cmd.toDepartmentId,
              fromStaffId: device.responsible_staff_id,
              toStaffId: cmd.toStaffId,
              reason: cmd.reason,
              requestedBy: principal.userId,
            });
          } catch (err) {
            const fk = fkError(err);
            if (fk) throw fk;
            if (typeof err === 'object' && err !== null && (err as { code?: string }).code === '23514') throw checkError(err);
            throw err;
          }
          await tx.audit({ action: 'terminal_change.create', entity: TERMINAL_CHANGE_ENTITY, entityId: id, entityVersion: 1, summary: '新建终端设备变动单', detail: { deviceId: cmd.deviceId, changeType: cmd.changeType } });
          await tx.outbox({ eventType: 'terminal_change.created', entity: TERMINAL_CHANGE_ENTITY, entityId: id, entityVersion: 1, payload: { deviceId: cmd.deviceId, changeType: cmd.changeType } });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async approve(principal: RequestPrincipal, id: string, body: TerminalChangeDecideBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        operatorName: principal.displayName,
        changeId: id,
        expectedVersion: body.expectedVersion,
        comment: body.comment,
      },
      {
        name: TERMINAL_COMMANDS.CHANGE_APPROVE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.TerminalChangeRow>('terminal_changes', cmd.changeId);
          if (!locked) throw changeNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status !== 'pending') throw invalidState('仅待审批的变动单可以批准');
          const device = await tx.lockById<repo.TerminalDeviceRow>('terminal_devices', locked.device_id);
          if (!device) throw terminalNotFound();
          const mutation = buildMutation(locked.change_type, locked.to_department_id, locked.to_staff_id);
          const nextStatus = mutation.patch.status ?? device.status;
          // 先更新变动单（乐观锁）
          const decision = repo.changeDecisionSet('approved', principal.userId, cmd.comment);
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('terminal_changes', cmd.changeId, locked.version, decision.setSql, decision.params);
          } catch (err) {
            if (typeof err === 'object' && err !== null && (err as { code?: string }).code === '23514') throw checkError(err);
            throw err;
          }
          // 同事务执行设备字段/状态变更（不加设备 expectedVersion：变动单本身已加锁，避免与设备编辑互相阻塞）
          const patch = repo.devicePatchSet(mutation.patch);
          let deviceVersion: number;
          try {
            deviceVersion = await tx.updateWithVersion('terminal_devices', locked.device_id, device.version, patch.setSql, patch.params);
          } catch (err) {
            const fk = fkError(err);
            if (fk) throw fk;
            if (typeof err === 'object' && err !== null && (err as { code?: string }).code === '23514') throw checkError(err);
            throw err;
          }
          // 设备履历（action='change'；每个设备版本恰好一条）
          await repo.insertTerminalHistory(tx.client, {
            deviceId: locked.device_id,
            deviceVersion,
            action: 'change',
            fromStatus: device.status,
            toStatus: nextStatus,
            operatorId: principal.userId,
            operatorName: cmd.operatorName,
            comment: cmd.comment || locked.reason,
          });
          await tx.audit({ action: 'terminal_change.approve', entity: TERMINAL_CHANGE_ENTITY, entityId: cmd.changeId, entityVersion: newVersion, summary: '批准终端设备变动单并执行变更', detail: { deviceId: locked.device_id, changeType: locked.change_type, op: mutation.action, deviceVersion } });
          await tx.outbox({ eventType: 'terminal_change.approved', entity: TERMINAL_CHANGE_ENTITY, entityId: cmd.changeId, entityVersion: newVersion, payload: { deviceId: locked.device_id, changeType: locked.change_type, deviceVersion } });
          await tx.audit({ action: mutation.action, entity: 'terminal_device', entityId: locked.device_id, entityVersion: deviceVersion, summary: '变动单执行设备变更', detail: { changeId: cmd.changeId, changeType: locked.change_type, fromStatus: device.status, toStatus: nextStatus } });
          await tx.outbox({ eventType: 'terminal.changed', entity: 'terminal_device', entityId: locked.device_id, entityVersion: deviceVersion, payload: { changeId: cmd.changeId, changeType: locked.change_type, fromStatus: device.status, toStatus: nextStatus } });
          return { id: cmd.changeId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async reject(principal: RequestPrincipal, id: string, body: TerminalChangeDecideBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    return this.decide(principal, id, 'rejected', body, reqCtx);
  }

  async cancel(principal: RequestPrincipal, id: string, body: TerminalChangeDecideBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    return this.decide(principal, id, 'cancelled', body, reqCtx);
  }

  private async decide(principal: RequestPrincipal, id: string, target: 'rejected' | 'cancelled', body: TerminalChangeDecideBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const isCancel = target === 'cancelled';
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        changeId: id,
        expectedVersion: body.expectedVersion,
        comment: body.comment,
      },
      {
        name: isCancel ? TERMINAL_COMMANDS.CHANGE_CANCEL : TERMINAL_COMMANDS.CHANGE_REJECT,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.TerminalChangeRow>('terminal_changes', cmd.changeId);
          if (!locked) throw changeNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status !== 'pending') throw invalidState(isCancel ? '仅待审批的变动单可以取消' : '仅待审批的变动单可以驳回');
          const set = isCancel
            ? repo.changeCancelSet(cmd.comment)
            : repo.changeDecisionSet('rejected', principal.userId, cmd.comment);
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('terminal_changes', cmd.changeId, locked.version, set.setSql, set.params);
          } catch (err) {
            if (typeof err === 'object' && err !== null && (err as { code?: string }).code === '23514') throw checkError(err);
            throw err;
          }
          await tx.audit({ action: `terminal_change.${target}`, entity: TERMINAL_CHANGE_ENTITY, entityId: cmd.changeId, entityVersion: newVersion, summary: isCancel ? '取消终端设备变动单' : '驳回终端设备变动单', detail: { fromStatus: locked.status, toStatus: target } });
          await tx.outbox({ eventType: isCancel ? 'terminal_change.cancelled' : 'terminal_change.rejected', entity: TERMINAL_CHANGE_ENTITY, entityId: cmd.changeId, entityVersion: newVersion, payload: { fromStatus: locked.status, toStatus: target } });
          return { id: cmd.changeId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}

export const CHANGE_STATUS_VALUES = TERMINAL_CHANGE_STATUSES;
