/**
 * lifecycle 写命令（一·续）：强检状态流转（登记检定 / 标记超期 / 停用 / 恢复计划）。
 * 由 commands.ts 统一出口调用；创建/编辑仍在 commands-maintenance.ts。
 */
import { runCommand } from '../../kernel/command.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  LIFECYCLE_COMMANDS,
  LIFECYCLE_ENTITIES,
  LIFECYCLE_MANDATORY_TRANSITIONS,
  type LifecycleMandatoryAction,
  type LifecycleMandatoryStatus,
} from './constants.js';
import * as repo from './repository.js';
import {
  addMonths,
  baseCtx,
  invalidTransition,
  recordNotFound,
  todayStr,
  versionConflict,
  withPgErrors,
} from './command-kit.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { LifecycleActionBody, MandatoryRecordBody } from './schema.js';

export async function mandatoryTransition(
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
