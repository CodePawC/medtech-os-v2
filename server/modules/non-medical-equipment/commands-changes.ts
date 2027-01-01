/**
 * non-medical-equipment 写命令（设备变动单）：全部走 runCommand（事务 + 行锁 + version 乐观锁 + 幂等键 +
 * 审计/outbox 同事务）。状态机：pending → approved / rejected / cancelled（仅 pending 可决策）。
 * 审批通过同事务执行：transfer 改 department_id；assign 改 responsible_staff_id；return 清 department/staff；
 * repair → status=under_repair；scrap → status=retired；dispose → status=disposed；写设备履历 action='change'，设备 version+1。
 * rejected 必须写 decided_by（0016 CHECK decision_consistent）；decided_at >= created_at。
 */
import { runCommand } from '../../kernel/command.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  NME_CHANGE_ENTITY,
  NME_CHANGE_ID_PREFIX,
  NME_CHANGE_TARGET_STATUS,
  NME_COMMANDS,
  NME_ENTITY,
  type NmeChangeType,
} from './constants.js';
import * as repo from './repository.js';
import * as ledgerRepo from './repository-ledger.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { ChangeDecisionBody, CreateChangeBody } from './schema.js';
import {
  baseCtx,
  changeNotFound,
  checkError,
  equipmentNotFound,
  fkError,
  invalidTransition,
  isCheckViolation,
  newId,
  validationError,
  versionConflict,
} from './command-helpers.js';
import { assertStatusTransition } from './commands-equipment.js';

function nullIfEmpty(v: string | null | undefined): string | null {
  return v === undefined || v === null || v === '' ? null : v;
}

interface ApplyInput {
  readonly changeType: string;
  readonly toDepartmentId: string | null;
  readonly toStaffId: string | null;
}

/** 审批通过：按变动类型计算设备目标归属/状态并校验状态机，返回 updateWithVersion 片段参数。 */
function planApply(locked: repo.EquipmentRow, cmd: ApplyInput): { status: string; departmentId: string | null; staffId: string | null } {
  const type = cmd.changeType as NmeChangeType;
  let status = locked.status;
  let departmentId = locked.department_id;
  let staffId = locked.responsible_staff_id;
  if (type === 'transfer') {
    if (!cmd.toDepartmentId) throw validationError('科室调拨必须指定调入科室', 'toDepartmentId');
    departmentId = cmd.toDepartmentId;
  } else if (type === 'assign') {
    if (!cmd.toStaffId) throw validationError('责任人指派必须指定新责任人', 'toStaffId');
    staffId = cmd.toStaffId;
  } else if (type === 'return') {
    departmentId = null;
    staffId = null;
  } else {
    const target = NME_CHANGE_TARGET_STATUS[type];
    if (target) {
      if (locked.status === target) throw invalidTransition(`设备已处于目标状态，无需重复${type}`, { status: locked.status });
      assertStatusTransition(locked.status, target);
      status = target;
    }
  }
  return { status, departmentId, staffId };
}

export class ChangeCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  private get runDeps(): CommandDeps {
    return this.deps();
  }

  async create(principal: RequestPrincipal, body: CreateChangeBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        equipmentId: body.equipmentId,
        changeType: body.changeType,
        toDepartmentId: nullIfEmpty(body.toDepartmentId),
        toStaffId: nullIfEmpty(body.toStaffId),
        reason: body.reason,
      },
      {
        name: NME_COMMANDS.CHANGE_CREATE,
        async execute(tx, cmd) {
          const equipment = await tx.lockById<repo.EquipmentRow>('non_medical_equipment', cmd.equipmentId);
          if (!equipment) throw equipmentNotFound();
          if (cmd.changeType === 'transfer' && !cmd.toDepartmentId) throw validationError('科室调拨必须指定调入科室', 'toDepartmentId');
          if (cmd.changeType === 'assign' && !cmd.toStaffId) throw validationError('责任人指派必须指定新责任人', 'toStaffId');
          const id = newId(NME_CHANGE_ID_PREFIX);
          try {
            await ledgerRepo.insertChange(tx.client, {
              id,
              equipmentId: cmd.equipmentId,
              changeType: cmd.changeType,
              fromDepartmentId: equipment.department_id,
              toDepartmentId: cmd.toDepartmentId,
              fromStaffId: equipment.responsible_staff_id,
              toStaffId: cmd.toStaffId,
              reason: cmd.reason,
              requestedBy: principal.userId,
            });
          } catch (err) {
            const fk = fkError(err);
            if (fk) throw fk;
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          await tx.audit({
            action: 'non_medical_equipment_change.create',
            entity: NME_CHANGE_ENTITY,
            entityId: id,
            entityVersion: 1,
            summary: '提交非医设备变动申请',
            detail: { equipmentId: cmd.equipmentId, changeType: cmd.changeType },
          });
          await tx.outbox({
            eventType: 'non_medical_equipment_change.created',
            entity: NME_CHANGE_ENTITY,
            entityId: id,
            entityVersion: 1,
            payload: { equipmentId: cmd.equipmentId, changeType: cmd.changeType, status: 'pending' },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async approve(principal: RequestPrincipal, id: string, body: ChangeDecisionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        operatorName: principal.displayName,
        changeId: id,
        expectedVersion: body.expectedVersion,
        decisionComment: body.decisionComment,
      },
      {
        name: NME_COMMANDS.CHANGE_APPROVE,
        async execute(tx, cmd) {
          const change = await tx.lockById<ledgerRepo.ChangeRow>('non_medical_equipment_changes', cmd.changeId);
          if (!change) throw changeNotFound();
          if (change.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (change.status !== 'pending') throw invalidTransition('仅待审批的变动单可批准', { status: change.status });
          const equipment = await tx.lockById<repo.EquipmentRow>('non_medical_equipment', change.equipment_id);
          if (!equipment) throw equipmentNotFound();
          const plan = planApply(equipment, {
            changeType: change.change_type,
            toDepartmentId: change.to_department_id,
            toStaffId: change.to_staff_id,
          });
          let newEquipmentVersion: number;
          try {
            newEquipmentVersion = await tx.updateWithVersion(
              'non_medical_equipment',
              change.equipment_id,
              equipment.version,
              repo.equipmentAssignmentSet(),
              [plan.departmentId, plan.staffId, plan.status],
            );
          } catch (err) {
            const fk = fkError(err);
            if (fk) throw fk;
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          const historyComment = `变动单 ${change.id} 审批通过：${cmd.decisionComment || change.reason}`.slice(0, 2000);
          await repo.insertEquipmentHistory(tx.client, {
            equipmentId: change.equipment_id,
            equipmentVersion: newEquipmentVersion,
            action: 'change',
            fromStatus: equipment.status,
            toStatus: plan.status,
            operatorId: principal.userId,
            operatorName: cmd.operatorName,
            comment: historyComment,
          });
          const changeVersion = await ledgerRepo.updateChangeDecision(tx.client, cmd.changeId, change.version, 'approved', principal.userId, cmd.decisionComment);
          await tx.audit({
            action: 'non_medical_equipment_change.approve',
            entity: NME_CHANGE_ENTITY,
            entityId: cmd.changeId,
            entityVersion: changeVersion,
            summary: '批准非医设备变动单并执行',
            detail: {
              equipmentId: change.equipment_id,
              changeType: change.change_type,
              fromStatus: equipment.status,
              toStatus: plan.status,
              equipmentVersion: newEquipmentVersion,
            },
          });
          await tx.outbox({
            eventType: 'non_medical_equipment_change.approved',
            entity: NME_CHANGE_ENTITY,
            entityId: cmd.changeId,
            entityVersion: changeVersion,
            payload: { equipmentId: change.equipment_id, changeType: change.change_type, status: 'approved' },
          });
          await tx.outbox({
            eventType: 'non_medical_equipment.changed',
            entity: NME_ENTITY,
            entityId: change.equipment_id,
            entityVersion: newEquipmentVersion,
            payload: { changeId: change.id, changeType: change.change_type, fromStatus: equipment.status, toStatus: plan.status },
          });
          return { id: cmd.changeId, version: changeVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async reject(principal: RequestPrincipal, id: string, body: ChangeDecisionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    return this.decide(principal, id, body, reqCtx, 'reject');
  }

  async cancel(principal: RequestPrincipal, id: string, body: ChangeDecisionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    return this.decide(principal, id, body, reqCtx, 'cancel');
  }

  private async decide(
    principal: RequestPrincipal,
    id: string,
    body: ChangeDecisionBody,
    reqCtx: RequestCtx,
    action: 'reject' | 'cancel',
  ): Promise<CommandResultRef> {
    const targetStatus = action === 'reject' ? 'rejected' : 'cancelled';
    const commandName = action === 'reject' ? NME_COMMANDS.CHANGE_REJECT : NME_COMMANDS.CHANGE_CANCEL;
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        changeId: id,
        expectedVersion: body.expectedVersion,
        decisionComment: body.decisionComment,
      },
      {
        name: commandName,
        async execute(tx, cmd) {
          const change = await tx.lockById<ledgerRepo.ChangeRow>('non_medical_equipment_changes', cmd.changeId);
          if (!change) throw changeNotFound();
          if (change.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (change.status !== 'pending') throw invalidTransition('仅待审批的变动单可驳回或取消', { status: change.status });
          const newVersion = await ledgerRepo.updateChangeDecision(
            tx.client,
            cmd.changeId,
            change.version,
            targetStatus,
            principal.userId,
            cmd.decisionComment,
          );
          await tx.audit({
            action: `non_medical_equipment_change.${action}`,
            entity: NME_CHANGE_ENTITY,
            entityId: cmd.changeId,
            entityVersion: newVersion,
            summary: action === 'reject' ? '驳回非医设备变动单' : '取消非医设备变动单',
            detail: { equipmentId: change.equipment_id, changeType: change.change_type, decisionComment: cmd.decisionComment },
          });
          await tx.outbox({
            eventType: `non_medical_equipment_change.${targetStatus}`,
            entity: NME_CHANGE_ENTITY,
            entityId: cmd.changeId,
            entityVersion: newVersion,
            payload: { equipmentId: change.equipment_id, status: targetStatus },
          });
          return { id: cmd.changeId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}
