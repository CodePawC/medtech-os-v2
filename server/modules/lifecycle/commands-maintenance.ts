/**
 * lifecycle 写命令（一）：维保计划/记录、强检计划/检定、计量器具/校准记录。
 * 全部经 runCommand（事务 + 行锁 + version 乐观锁 + 幂等键 + 审计/outbox 同事务）。
 */
import { runCommand } from '../../kernel/command.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  LIFECYCLE_COMMANDS,
  LIFECYCLE_ENTITIES,
  LIFECYCLE_ID_PREFIX,
  LIFECYCLE_MANDATORY_TRANSITIONS,
  type LifecycleMandatoryAction,
  type LifecycleMandatoryStatus,
} from './constants.js';
import * as repo from './repository.js';
import * as instRepo from './repository-instruments.js';
import {
  addMonths,
  baseCtx,
  dateOnly,
  invalidTransition,
  newId,
  recordNotFound,
  todayStr,
  versionConflict,
  withPgErrors,
} from './command-kit.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type {
  ActiveStatusBody,
  CreateCalibrationBody,
  CreateInstrumentBody,
  CreateMaintenanceRecordBody,
  CreateMandatoryBody,
  InstrumentStatusBody,
  LifecycleActionBody,
  MaintenancePlanBody,
  MandatoryRecordBody,
  UpdateInstrumentBody,
  UpdateMaintenancePlanBody,
  UpdateMandatoryBody,
} from './schema.js';

// ---------------- 维保计划 ----------------

export async function createMaintenancePlan(deps: () => CommandDeps, p: RequestPrincipal, b: MaintenancePlanBody, c: RequestCtx): Promise<CommandResultRef> {
  const res = await runCommand(
    deps(),
    { ...baseCtx(p, c), name: b.name, equipmentId: b.equipmentId, supplierId: b.supplierId ?? null, frequency: b.frequency, nextDueDate: b.nextDueDate ?? null, description: b.description },
    {
      name: LIFECYCLE_COMMANDS.MAINT_PLAN_CREATE,
      async execute(tx, cmd) {
        const id = newId(LIFECYCLE_ID_PREFIX.MAINT_PLAN);
        await withPgErrors(() =>
          repo.insertMaintenancePlan(tx.client, {
            id, name: cmd.name, equipmentId: cmd.equipmentId, supplierId: cmd.supplierId, frequency: cmd.frequency,
            nextDueDate: cmd.nextDueDate, description: cmd.description, createdBy: p.userId,
          }),
        );
        await tx.audit({ action: LIFECYCLE_COMMANDS.MAINT_PLAN_CREATE, entity: LIFECYCLE_ENTITIES.MAINT_PLAN, entityId: id, entityVersion: 1, summary: `新建维保计划 ${cmd.name}`, detail: { frequency: cmd.frequency } });
        await tx.outbox({ eventType: 'lifecycle.maintenance_plan.created', entity: LIFECYCLE_ENTITIES.MAINT_PLAN, entityId: id, entityVersion: 1, payload: { equipmentId: cmd.equipmentId } });
        return { id, version: 1 };
      },
    },
  );
  return { id: res.result.id, replayed: res.replayed };
}

export async function updateMaintenancePlan(deps: () => CommandDeps, p: RequestPrincipal, id: string, b: UpdateMaintenancePlanBody, c: RequestCtx): Promise<CommandResultRef> {
  const res = await runCommand(
    deps(),
    { ...baseCtx(p, c), planId: id, expectedVersion: b.expectedVersion, name: b.name, equipmentId: b.equipmentId, supplierId: b.supplierId ?? null, frequency: b.frequency, nextDueDate: b.nextDueDate ?? null, description: b.description },
    {
      name: LIFECYCLE_COMMANDS.MAINT_PLAN_UPDATE,
      async execute(tx, cmd) {
        const locked = await tx.lockById<repo.MaintenancePlanRow>('lifecycle_maintenance_plans', cmd.planId);
        if (!locked) throw recordNotFound('维保计划不存在');
        if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
        const f = repo.maintenancePlanFieldsSet({ name: cmd.name, equipmentId: cmd.equipmentId, supplierId: cmd.supplierId, frequency: cmd.frequency, nextDueDate: cmd.nextDueDate, description: cmd.description });
        const v = await withPgErrors(() => tx.updateWithVersion('lifecycle_maintenance_plans', cmd.planId, locked.version, f.setSql, f.params));
        await tx.audit({ action: LIFECYCLE_COMMANDS.MAINT_PLAN_UPDATE, entity: LIFECYCLE_ENTITIES.MAINT_PLAN, entityId: cmd.planId, entityVersion: v, summary: '编辑维保计划' });
        await tx.outbox({ eventType: 'lifecycle.maintenance_plan.updated', entity: LIFECYCLE_ENTITIES.MAINT_PLAN, entityId: cmd.planId, entityVersion: v });
        return { id: cmd.planId, version: v };
      },
    },
  );
  return { id: res.result.id, replayed: res.replayed };
}

export async function setMaintenancePlanStatus(deps: () => CommandDeps, p: RequestPrincipal, id: string, b: ActiveStatusBody, c: RequestCtx): Promise<CommandResultRef> {
  const res = await runCommand(
    deps(),
    { ...baseCtx(p, c), planId: id, expectedVersion: b.expectedVersion, status: b.status },
    {
      name: LIFECYCLE_COMMANDS.MAINT_PLAN_STATUS,
      async execute(tx, cmd) {
        const locked = await tx.lockById<repo.MaintenancePlanRow>('lifecycle_maintenance_plans', cmd.planId);
        if (!locked) throw recordNotFound('维保计划不存在');
        if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
        if (locked.status === cmd.status) throw invalidTransition(cmd.status === 'active' ? '维保计划已处于启用状态' : '维保计划已处于停用状态');
        const f = repo.statusFieldsSet(cmd.status);
        const v = await tx.updateWithVersion('lifecycle_maintenance_plans', cmd.planId, locked.version, f.setSql, f.params);
        await tx.audit({ action: LIFECYCLE_COMMANDS.MAINT_PLAN_STATUS, entity: LIFECYCLE_ENTITIES.MAINT_PLAN, entityId: cmd.planId, entityVersion: v, summary: cmd.status === 'active' ? '启用维保计划' : '停用维保计划', detail: { fromStatus: locked.status, toStatus: cmd.status } });
        await tx.outbox({ eventType: `lifecycle.maintenance_plan.${cmd.status === 'active' ? 'activated' : 'deactivated'}`, entity: LIFECYCLE_ENTITIES.MAINT_PLAN, entityId: cmd.planId, entityVersion: v });
        return { id: cmd.planId, version: v };
      },
    },
  );
  return { id: res.result.id, replayed: res.replayed };
}

export async function createMaintenanceRecord(deps: () => CommandDeps, p: RequestPrincipal, b: CreateMaintenanceRecordBody, c: RequestCtx): Promise<CommandResultRef> {
  const res = await runCommand(
    deps(),
    { ...baseCtx(p, c), planId: b.planId ?? null, equipmentId: b.equipmentId, maintenanceType: b.maintenanceType, performedOn: b.performedOn, performedByName: b.performedByName, cost: b.cost, summary: b.summary },
    {
      name: LIFECYCLE_COMMANDS.MAINT_RECORD_CREATE,
      async execute(tx, cmd) {
        const id = newId(LIFECYCLE_ID_PREFIX.MAINT_RECORD);
        await withPgErrors(() =>
          repo.insertMaintenanceRecord(tx.client, {
            id, planId: cmd.planId, equipmentId: cmd.equipmentId, maintenanceType: cmd.maintenanceType, performedOn: cmd.performedOn,
            performedByName: cmd.performedByName, cost: cmd.cost, summary: cmd.summary, createdBy: p.userId,
          }),
        );
        await tx.audit({ action: LIFECYCLE_COMMANDS.MAINT_RECORD_CREATE, entity: LIFECYCLE_ENTITIES.MAINT_RECORD, entityId: id, entityVersion: 1, summary: '登记维保记录' });
        await tx.outbox({ eventType: 'lifecycle.maintenance_record.created', entity: LIFECYCLE_ENTITIES.MAINT_RECORD, entityId: id, entityVersion: 1, payload: { equipmentId: cmd.equipmentId } });
        return { id, version: 1 };
      },
    },
  );
  return { id: res.result.id, replayed: res.replayed };
}

export async function cancelMaintenanceRecord(deps: () => CommandDeps, p: RequestPrincipal, id: string, b: LifecycleActionBody, c: RequestCtx): Promise<CommandResultRef> {
  const res = await runCommand(
    deps(),
    { ...baseCtx(p, c), recordId: id, expectedVersion: b.expectedVersion, note: b.note },
    {
      name: LIFECYCLE_COMMANDS.MAINT_RECORD_CANCEL,
      async execute(tx, cmd) {
        const locked = await tx.lockById<repo.MaintenanceRecordRow>('lifecycle_maintenance_records', cmd.recordId);
        if (!locked) throw recordNotFound('维保记录不存在');
        if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
        if (locked.status !== 'completed') throw invalidTransition('仅已完成维保记录可作废');
        const f = repo.statusFieldsSet('cancelled');
        const v = await tx.updateWithVersion('lifecycle_maintenance_records', cmd.recordId, locked.version, f.setSql, f.params);
        await tx.audit({ action: LIFECYCLE_COMMANDS.MAINT_RECORD_CANCEL, entity: LIFECYCLE_ENTITIES.MAINT_RECORD, entityId: cmd.recordId, entityVersion: v, summary: '作废维保记录', detail: { note: cmd.note } });
        await tx.outbox({ eventType: 'lifecycle.maintenance_record.cancelled', entity: LIFECYCLE_ENTITIES.MAINT_RECORD, entityId: cmd.recordId, entityVersion: v });
        return { id: cmd.recordId, version: v };
      },
    },
  );
  return { id: res.result.id, replayed: res.replayed };
}

// ---------------- 强检 ----------------

export async function createMandatory(deps: () => CommandDeps, p: RequestPrincipal, b: CreateMandatoryBody, c: RequestCtx): Promise<CommandResultRef> {
  const res = await runCommand(
    deps(),
    {
      ...baseCtx(p, c), equipmentId: b.equipmentId, inspectionType: b.inspectionType, cycleMonths: b.cycleMonths,
      lastInspectedOn: b.lastInspectedOn ?? null, nextDueOn: b.nextDueOn ?? null, certificateNo: b.certificateNo,
      agencyName: b.agencyName, result: b.result, status: b.status, note: b.note,
    },
    {
      name: LIFECYCLE_COMMANDS.MANDATORY_CREATE,
      async execute(tx, cmd) {
        const id = newId(LIFECYCLE_ID_PREFIX.MANDATORY);
        await withPgErrors(() =>
          repo.insertMandatory(tx.client, {
            id, equipmentId: cmd.equipmentId, inspectionType: cmd.inspectionType, cycleMonths: cmd.cycleMonths,
            lastInspectedOn: cmd.lastInspectedOn, nextDueOn: cmd.nextDueOn, certificateNo: cmd.certificateNo, agencyName: cmd.agencyName,
            result: cmd.result, status: cmd.status, note: cmd.note, createdBy: p.userId,
          }),
        );
        await tx.audit({ action: LIFECYCLE_COMMANDS.MANDATORY_CREATE, entity: LIFECYCLE_ENTITIES.MANDATORY, entityId: id, entityVersion: 1, summary: `新建强检计划 ${cmd.inspectionType}` });
        await tx.outbox({ eventType: 'lifecycle.mandatory_inspection.created', entity: LIFECYCLE_ENTITIES.MANDATORY, entityId: id, entityVersion: 1 });
        return { id, version: 1 };
      },
    },
  );
  return { id: res.result.id, replayed: res.replayed };
}

export async function updateMandatory(deps: () => CommandDeps, p: RequestPrincipal, id: string, b: UpdateMandatoryBody, c: RequestCtx): Promise<CommandResultRef> {
  const res = await runCommand(
    deps(),
    {
      ...baseCtx(p, c), mandatoryId: id, expectedVersion: b.expectedVersion, equipmentId: b.equipmentId, inspectionType: b.inspectionType,
      cycleMonths: b.cycleMonths, lastInspectedOn: b.lastInspectedOn ?? null, nextDueOn: b.nextDueOn ?? null, certificateNo: b.certificateNo,
      agencyName: b.agencyName, result: b.result, status: b.status, note: b.note,
    },
    {
      name: LIFECYCLE_COMMANDS.MANDATORY_UPDATE,
      async execute(tx, cmd) {
        const locked = await tx.lockById<repo.MandatoryRow>('lifecycle_mandatory_inspections', cmd.mandatoryId);
        if (!locked) throw recordNotFound('强检记录不存在');
        if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
        if (cmd.status !== locked.status && !LIFECYCLE_MANDATORY_TRANSITIONS[locked.status as LifecycleMandatoryStatus]?.includes(cmd.status as LifecycleMandatoryStatus)) {
          throw invalidTransition('强检状态流转不合法');
        }
        const f = repo.mandatoryFieldsSet({
          equipmentId: cmd.equipmentId, inspectionType: cmd.inspectionType, cycleMonths: cmd.cycleMonths, lastInspectedOn: cmd.lastInspectedOn,
          nextDueOn: cmd.nextDueOn, certificateNo: cmd.certificateNo, agencyName: cmd.agencyName, result: cmd.result, status: cmd.status, note: cmd.note,
        });
        const v = await withPgErrors(() => tx.updateWithVersion('lifecycle_mandatory_inspections', cmd.mandatoryId, locked.version, f.setSql, f.params));
        await tx.audit({ action: LIFECYCLE_COMMANDS.MANDATORY_UPDATE, entity: LIFECYCLE_ENTITIES.MANDATORY, entityId: cmd.mandatoryId, entityVersion: v, summary: '编辑强检记录' });
        await tx.outbox({ eventType: 'lifecycle.mandatory_inspection.updated', entity: LIFECYCLE_ENTITIES.MANDATORY, entityId: cmd.mandatoryId, entityVersion: v });
        return { id: cmd.mandatoryId, version: v };
      },
    },
  );
  return { id: res.result.id, replayed: res.replayed };
}

async function mandatoryTransition(
  deps: () => CommandDeps,
  p: RequestPrincipal,
  id: string,
  expectedVersion: number,
  action: LifecycleMandatoryAction,
  note: string,
  c: RequestCtx,
  record?: MandatoryRecordBody,
): Promise<CommandResultRef> {
  const command = {
    record: LIFECYCLE_COMMANDS.MANDATORY_RECORD,
    overdue: LIFECYCLE_COMMANDS.MANDATORY_OVERDUE,
    suspend: LIFECYCLE_COMMANDS.MANDATORY_SUSPEND,
    resume: LIFECYCLE_COMMANDS.MANDATORY_RESUME,
  }[action];
  const to = ({ record: 'certified', overdue: 'overdue', suspend: 'suspended', resume: 'planned' } as const)[action] as LifecycleMandatoryStatus;
  const res = await runCommand(
    deps(),
    {
      ...baseCtx(p, c), mandatoryId: id, expectedVersion, action, note,
      inspectedOn: record?.inspectedOn ?? null, result: record?.result ?? null,
      certificateNo: record?.certificateNo ?? '', agencyName: record?.agencyName ?? '',
    },
    {
      name: command,
      async execute(tx, cmd) {
        const locked = await tx.lockById<repo.MandatoryRow>('lifecycle_mandatory_inspections', cmd.mandatoryId);
        if (!locked) throw recordNotFound('强检记录不存在');
        if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
        if (!LIFECYCLE_MANDATORY_TRANSITIONS[locked.status as LifecycleMandatoryStatus]?.includes(to)) {
          throw invalidTransition('当前状态不可执行该强检操作');
        }
        const fields: { setSql: string; params: unknown[] } =
          action === 'record'
            ? repo.mandatoryRecordFieldsSet({
                result: record?.result ?? 'passed',
                lastInspectedOn: record?.inspectedOn ?? todayStr(),
                nextDueOn: addMonths(record?.inspectedOn ?? todayStr(), locked.cycle_months),
                certificateNo: record?.certificateNo ?? '',
                agencyName: record?.agencyName ?? '',
                note,
              })
            : repo.statusFieldsSet(String(to));
        const v = await withPgErrors(() => tx.updateWithVersion('lifecycle_mandatory_inspections', cmd.mandatoryId, locked.version, fields.setSql, fields.params));
        await tx.audit({ action: command, entity: LIFECYCLE_ENTITIES.MANDATORY, entityId: cmd.mandatoryId, entityVersion: v, summary: '强检状态流转', detail: { fromStatus: locked.status, toStatus: to, action } });
        await tx.outbox({ eventType: `lifecycle.mandatory_inspection.${to}`, entity: LIFECYCLE_ENTITIES.MANDATORY, entityId: cmd.mandatoryId, entityVersion: v, payload: { fromStatus: locked.status, toStatus: to } });
        return { id: cmd.mandatoryId, version: v };
      },
    },
  );
  return { id: res.result.id, replayed: res.replayed };
}

export function recordMandatory(deps: () => CommandDeps, p: RequestPrincipal, id: string, b: MandatoryRecordBody, c: RequestCtx): Promise<CommandResultRef> {
  return mandatoryTransition(deps, p, id, b.expectedVersion, 'record', b.note, c, b);
}
export function overdueMandatory(deps: () => CommandDeps, p: RequestPrincipal, id: string, b: LifecycleActionBody, c: RequestCtx): Promise<CommandResultRef> {
  return mandatoryTransition(deps, p, id, b.expectedVersion, 'overdue', b.note, c);
}
export function suspendMandatory(deps: () => CommandDeps, p: RequestPrincipal, id: string, b: LifecycleActionBody, c: RequestCtx): Promise<CommandResultRef> {
  return mandatoryTransition(deps, p, id, b.expectedVersion, 'suspend', b.note, c);
}
export function resumeMandatory(deps: () => CommandDeps, p: RequestPrincipal, id: string, b: LifecycleActionBody, c: RequestCtx): Promise<CommandResultRef> {
  return mandatoryTransition(deps, p, id, b.expectedVersion, 'resume', b.note, c);
}

// ---------------- 计量器具 ----------------

export async function createInstrument(deps: () => CommandDeps, p: RequestPrincipal, b: CreateInstrumentBody, c: RequestCtx): Promise<CommandResultRef> {
  const res = await runCommand(
    deps(),
    {
      ...baseCtx(p, c), code: b.code, name: b.name, equipmentId: b.equipmentId ?? null, departmentId: b.departmentId ?? null,
      model: b.model, rangeText: b.rangeText, accuracyClass: b.accuracyClass, calibrationCycleMonths: b.calibrationCycleMonths,
      lastCalibratedOn: b.lastCalibratedOn ?? null, nextDueOn: b.nextDueOn ?? null, status: b.status, note: b.note,
    },
    {
      name: LIFECYCLE_COMMANDS.INSTRUMENT_CREATE,
      async execute(tx, cmd) {
        const id = newId(LIFECYCLE_ID_PREFIX.INSTRUMENT);
        await withPgErrors(() =>
          instRepo.insertInstrument(tx.client, {
            id, code: cmd.code, name: cmd.name, equipmentId: cmd.equipmentId, departmentId: cmd.departmentId, model: cmd.model,
            rangeText: cmd.rangeText, accuracyClass: cmd.accuracyClass, calibrationCycleMonths: cmd.calibrationCycleMonths,
            lastCalibratedOn: cmd.lastCalibratedOn, nextDueOn: cmd.nextDueOn, status: cmd.status, note: cmd.note, createdBy: p.userId,
          }),
        );
        await tx.audit({ action: LIFECYCLE_COMMANDS.INSTRUMENT_CREATE, entity: LIFECYCLE_ENTITIES.INSTRUMENT, entityId: id, entityVersion: 1, summary: `新建计量器具 ${cmd.code}` });
        await tx.outbox({ eventType: 'lifecycle.measuring_instrument.created', entity: LIFECYCLE_ENTITIES.INSTRUMENT, entityId: id, entityVersion: 1 });
        return { id, version: 1 };
      },
    },
  );
  return { id: res.result.id, replayed: res.replayed };
}

export async function updateInstrument(deps: () => CommandDeps, p: RequestPrincipal, id: string, b: UpdateInstrumentBody, c: RequestCtx): Promise<CommandResultRef> {
  const res = await runCommand(
    deps(),
    {
      ...baseCtx(p, c), instrumentId: id, expectedVersion: b.expectedVersion, code: b.code, name: b.name, equipmentId: b.equipmentId ?? null,
      departmentId: b.departmentId ?? null, model: b.model, rangeText: b.rangeText, accuracyClass: b.accuracyClass,
      calibrationCycleMonths: b.calibrationCycleMonths, lastCalibratedOn: b.lastCalibratedOn ?? null, nextDueOn: b.nextDueOn ?? null, status: b.status, note: b.note,
    },
    {
      name: LIFECYCLE_COMMANDS.INSTRUMENT_UPDATE,
      async execute(tx, cmd) {
        const locked = await tx.lockById<instRepo.InstrumentRow>('lifecycle_measuring_instruments', cmd.instrumentId);
        if (!locked) throw recordNotFound('计量器具不存在');
        if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
        const f = instRepo.instrumentFieldsSet({
          code: cmd.code, name: cmd.name, equipmentId: cmd.equipmentId, departmentId: cmd.departmentId, model: cmd.model,
          rangeText: cmd.rangeText, accuracyClass: cmd.accuracyClass, calibrationCycleMonths: cmd.calibrationCycleMonths,
          lastCalibratedOn: cmd.lastCalibratedOn, nextDueOn: cmd.nextDueOn, status: cmd.status, note: cmd.note,
        });
        const v = await withPgErrors(() => tx.updateWithVersion('lifecycle_measuring_instruments', cmd.instrumentId, locked.version, f.setSql, f.params));
        await tx.audit({ action: LIFECYCLE_COMMANDS.INSTRUMENT_UPDATE, entity: LIFECYCLE_ENTITIES.INSTRUMENT, entityId: cmd.instrumentId, entityVersion: v, summary: '编辑计量器具' });
        await tx.outbox({ eventType: 'lifecycle.measuring_instrument.updated', entity: LIFECYCLE_ENTITIES.INSTRUMENT, entityId: cmd.instrumentId, entityVersion: v });
        return { id: cmd.instrumentId, version: v };
      },
    },
  );
  return { id: res.result.id, replayed: res.replayed };
}

export async function setInstrumentStatus(deps: () => CommandDeps, p: RequestPrincipal, id: string, b: InstrumentStatusBody, c: RequestCtx): Promise<CommandResultRef> {
  const res = await runCommand(
    deps(),
    { ...baseCtx(p, c), instrumentId: id, expectedVersion: b.expectedVersion, status: b.status },
    {
      name: LIFECYCLE_COMMANDS.INSTRUMENT_STATUS,
      async execute(tx, cmd) {
        const locked = await tx.lockById<instRepo.InstrumentRow>('lifecycle_measuring_instruments', cmd.instrumentId);
        if (!locked) throw recordNotFound('计量器具不存在');
        if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
        if (locked.status === cmd.status) throw invalidTransition(cmd.status === 'active' ? '计量器具已处于启用状态' : '计量器具已处于停用状态');
        const f = repo.statusFieldsSet(cmd.status);
        const v = await tx.updateWithVersion('lifecycle_measuring_instruments', cmd.instrumentId, locked.version, f.setSql, f.params);
        await tx.audit({ action: LIFECYCLE_COMMANDS.INSTRUMENT_STATUS, entity: LIFECYCLE_ENTITIES.INSTRUMENT, entityId: cmd.instrumentId, entityVersion: v, summary: cmd.status === 'active' ? '启用计量器具' : '停用计量器具', detail: { fromStatus: locked.status, toStatus: cmd.status } });
        await tx.outbox({ eventType: `lifecycle.measuring_instrument.${cmd.status === 'active' ? 'activated' : 'retired'}`, entity: LIFECYCLE_ENTITIES.INSTRUMENT, entityId: cmd.instrumentId, entityVersion: v });
        return { id: cmd.instrumentId, version: v };
      },
    },
  );
  return { id: res.result.id, replayed: res.replayed };
}

export async function createCalibration(deps: () => CommandDeps, p: RequestPrincipal, instrumentId: string, b: CreateCalibrationBody, c: RequestCtx): Promise<CommandResultRef> {
  const res = await runCommand(
    deps(),
    {
      ...baseCtx(p, c), instrumentId, calibratedOn: b.calibratedOn, result: b.result, certificateNo: b.certificateNo,
      agencyName: b.agencyName, cost: b.cost, calibratedByName: b.calibratedByName, note: b.note,
    },
    {
      name: LIFECYCLE_COMMANDS.CALIBRATION_CREATE,
      async execute(tx, cmd) {
        const locked = await tx.lockById<instRepo.InstrumentRow>('lifecycle_measuring_instruments', cmd.instrumentId);
        if (!locked) throw recordNotFound('计量器具不存在');
        const id = newId(LIFECYCLE_ID_PREFIX.CALIBRATION);
        await withPgErrors(() =>
          instRepo.insertCalibration(tx.client, {
            id, instrumentId: cmd.instrumentId, calibratedOn: cmd.calibratedOn, result: cmd.result, certificateNo: cmd.certificateNo,
            agencyName: cmd.agencyName, cost: cmd.cost, calibratedBy: p.userId, calibratedByName: cmd.calibratedByName || p.displayName, note: cmd.note,
          }),
        );
        const nextDue = addMonths(cmd.calibratedOn, locked.calibration_cycle_months);
        const fields = instRepo.instrumentCalibrationFieldsSet(cmd.calibratedOn, nextDue);
        const v = await withPgErrors(() => tx.updateWithVersion('lifecycle_measuring_instruments', cmd.instrumentId, locked.version, fields.setSql, fields.params));
        await tx.audit({ action: LIFECYCLE_COMMANDS.CALIBRATION_CREATE, entity: LIFECYCLE_ENTITIES.CALIBRATION, entityId: id, entityVersion: 1, summary: '登记校准记录', detail: { instrumentId: cmd.instrumentId, instrumentVersion: v, result: cmd.result } });
        await tx.outbox({ eventType: 'lifecycle.calibration_record.created', entity: LIFECYCLE_ENTITIES.CALIBRATION, entityId: id, entityVersion: 1, payload: { instrumentId: cmd.instrumentId } });
        await tx.outbox({ eventType: 'lifecycle.measuring_instrument.calibrated', entity: LIFECYCLE_ENTITIES.INSTRUMENT, entityId: cmd.instrumentId, entityVersion: v, payload: { calibratedOn: cmd.calibratedOn, nextDueOn: nextDue } });
        return { id, instrumentVersion: v };
      },
      serializeResult: (r) => ({ id: r.id }),
    },
  );
  return { id: res.result.id, replayed: res.replayed };
}

export { dateOnly };
