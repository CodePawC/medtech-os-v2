/**
 * workorders 写命令（全部走 kernel/command 的 runCommand：事务 + 行锁 + version 乐观锁 + 幂等键 + 审计/outbox 同事务；
 * 每次流转同事务追加 workorder_history，UNIQUE(workorder_id, workorder_version) 保证每版本一条）。
 * 状态机：pending_dispatch → dispatched → accepted → arrived → completed → clinically_accepted → closed；
 *   待派工/已派工/已接单/已到场可取消（cancelled）；非法转换 422 STATE_INVALID_TRANSITION。
 * 接单/到场/完工/验收/关闭/取消实现见 workflow.ts。
 */
import { randomUUID } from 'node:crypto';
import { runCommand } from '../../kernel/command.js';
import { AppError, ERROR_CODES, unprocessable } from '../../shared/errors.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { WORKORDER_COMMANDS, WORKORDER_ENTITY, WORKORDER_ID_PREFIX } from './constants.js';
import * as repo from './repository.js';
import * as workflow from './workflow.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type {
  CancelWorkorderBody,
  ClinicalAcceptWorkorderBody,
  CompleteWorkorderBody,
  CreateWorkorderBody,
  DispatchWorkorderBody,
  UpdateWorkorderBody,
} from './schema.js';

function newWorkorderId(): string {
  return `${WORKORDER_ID_PREFIX}${randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

function isFkViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23503';
}

function isCheckViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23514';
}

function fkError(err: unknown): AppError | null {
  if (!isFkViolation(err)) return null;
  const constraint = String((err as { constraint?: string }).constraint ?? '');
  if (constraint.includes('equipment')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联设备不存在', { field: 'equipmentId' });
  if (constraint.includes('reporter')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '报修人不存在', { field: 'reporterId' });
  return unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联的基础数据不存在');
}

function checkError(err: unknown): AppError {
  const constraint = String((err as { constraint?: string }).constraint ?? '');
  if (constraint.includes('priority')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '优先级不合法', { field: 'priority' });
  return unprocessable(ERROR_CODES.VALIDATION_ERROR, '工单数据不满足约束条件');
}

/** 命令执行器：构造时只保存依赖工厂（延迟到请求时访问 pool，单测不传 pool 也能装配）。 */
export class WorkorderCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  async create(principal: RequestPrincipal, body: CreateWorkorderBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.deps(),
      {
        ...workflow.baseCtx(principal, reqCtx),
        reporterName: principal.displayName,
        equipmentId: body.equipmentId,
        department: body.department,
        contactPhone: body.contactPhone,
        title: body.title,
        description: body.description,
        priority: body.priority,
      },
      {
        name: WORKORDER_COMMANDS.CREATE,
        async execute(tx, cmd) {
          const id = newWorkorderId();
          try {
            await repo.insertWorkorder(tx.client, {
              id,
              equipmentId: cmd.equipmentId,
              reporterId: principal.userId,
              reporterName: cmd.reporterName,
              department: cmd.department,
              contactPhone: cmd.contactPhone,
              title: cmd.title,
              description: cmd.description,
              priority: cmd.priority,
            });
          } catch (err) {
            const fk = fkError(err);
            if (fk) throw fk;
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          await repo.insertWorkorderHistory(tx.client, {
            workorderId: id,
            workorderVersion: 1,
            action: 'create',
            fromStatus: null,
            toStatus: 'pending_dispatch',
            operatorId: principal.userId,
            operatorName: cmd.reporterName,
            comment: cmd.title,
          });
          await tx.audit({
            action: 'workorders.create',
            entity: WORKORDER_ENTITY,
            entityId: id,
            entityVersion: 1,
            summary: '新建报修工单',
            detail: { equipmentId: cmd.equipmentId, priority: cmd.priority, status: 'pending_dispatch' },
          });
          await tx.outbox({
            eventType: 'workorder.created',
            entity: WORKORDER_ENTITY,
            entityId: id,
            entityVersion: 1,
            payload: { status: 'pending_dispatch', equipmentId: cmd.equipmentId, priority: cmd.priority },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async update(principal: RequestPrincipal, id: string, body: UpdateWorkorderBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.deps(),
      {
        ...workflow.baseCtx(principal, reqCtx),
        workorderId: id,
        expectedVersion: body.expectedVersion,
        equipmentId: body.equipmentId,
        department: body.department,
        contactPhone: body.contactPhone,
        title: body.title,
        description: body.description,
        priority: body.priority,
      },
      {
        name: WORKORDER_COMMANDS.UPDATE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.WorkorderRow>('workorders', cmd.workorderId);
          if (!locked) throw workflow.notFound();
          if (locked.version !== cmd.expectedVersion) throw workflow.versionConflict(cmd.expectedVersion);
          if (locked.status !== 'pending_dispatch') throw workflow.invalidTransition('仅待派工工单可编辑');
          const fields = repo.workorderFieldsSet({
            equipmentId: cmd.equipmentId,
            department: cmd.department,
            contactPhone: cmd.contactPhone,
            title: cmd.title,
            description: cmd.description,
            priority: cmd.priority,
          });
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('workorders', cmd.workorderId, locked.version, fields.setSql, fields.params);
          } catch (err) {
            const fk = fkError(err);
            if (fk) throw fk;
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          await repo.insertWorkorderHistory(tx.client, {
            workorderId: cmd.workorderId,
            workorderVersion: newVersion,
            action: 'update',
            fromStatus: locked.status,
            toStatus: locked.status,
            operatorId: principal.userId,
            operatorName: principal.displayName,
            comment: cmd.title,
          });
          await tx.audit({
            action: 'workorders.update',
            entity: WORKORDER_ENTITY,
            entityId: cmd.workorderId,
            entityVersion: newVersion,
            summary: '编辑报修工单',
            detail: { status: locked.status, equipmentId: cmd.equipmentId, priority: cmd.priority },
          });
          await tx.outbox({
            eventType: 'workorder.updated',
            entity: WORKORDER_ENTITY,
            entityId: cmd.workorderId,
            entityVersion: newVersion,
            payload: { status: locked.status, equipmentId: cmd.equipmentId, priority: cmd.priority },
          });
          return { id: cmd.workorderId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async dispatch(principal: RequestPrincipal, id: string, body: DispatchWorkorderBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.deps(),
      {
        ...workflow.baseCtx(principal, reqCtx),
        workorderId: id,
        expectedVersion: body.expectedVersion,
        assignedTo: body.assignedTo,
        dispatchNote: body.dispatchNote,
      },
      {
        name: WORKORDER_COMMANDS.DISPATCH,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.WorkorderRow>('workorders', cmd.workorderId);
          if (!locked) throw workflow.notFound();
          if (locked.version !== cmd.expectedVersion) throw workflow.versionConflict(cmd.expectedVersion);
          if (locked.status !== 'pending_dispatch') throw workflow.invalidTransition('仅待派工工单可派工');
          const assignee = await repo.findAssigneeById(tx.client, cmd.assignedTo);
          if (!assignee) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '派工对象不存在或不可派工', { field: 'assignedTo' });
          const fields = repo.dispatchFieldsSet({ assignedTo: assignee.id, assignedToName: assignee.name, dispatchNote: cmd.dispatchNote });
          const newVersion = await tx.updateWithVersion('workorders', cmd.workorderId, locked.version, fields.setSql, fields.params);
          await repo.insertWorkorderHistory(tx.client, {
            workorderId: cmd.workorderId,
            workorderVersion: newVersion,
            action: 'dispatch',
            fromStatus: locked.status,
            toStatus: 'dispatched',
            operatorId: principal.userId,
            operatorName: principal.displayName,
            comment: cmd.dispatchNote || `派工给 ${assignee.name}`,
          });
          await tx.audit({
            action: 'workorders.dispatch',
            entity: WORKORDER_ENTITY,
            entityId: cmd.workorderId,
            entityVersion: newVersion,
            summary: '派工',
            detail: { fromStatus: locked.status, toStatus: 'dispatched', assignedTo: assignee.id, assignedToName: assignee.name },
          });
          await tx.outbox({
            eventType: 'workorder.dispatched',
            entity: WORKORDER_ENTITY,
            entityId: cmd.workorderId,
            entityVersion: newVersion,
            payload: { fromStatus: locked.status, toStatus: 'dispatched', assignedTo: assignee.id },
          });
          return { id: cmd.workorderId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  accept(principal: RequestPrincipal, id: string, expectedVersion: number, reqCtx: RequestCtx): Promise<CommandResultRef> {
    return workflow.accept(this.deps, principal, id, expectedVersion, reqCtx);
  }

  arrive(principal: RequestPrincipal, id: string, expectedVersion: number, reqCtx: RequestCtx): Promise<CommandResultRef> {
    return workflow.arrive(this.deps, principal, id, expectedVersion, reqCtx);
  }

  complete(principal: RequestPrincipal, id: string, body: CompleteWorkorderBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    return workflow.complete(this.deps, principal, id, body, reqCtx);
  }

  clinicalAccept(principal: RequestPrincipal, id: string, body: ClinicalAcceptWorkorderBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    return workflow.clinicalAccept(this.deps, principal, id, body, reqCtx);
  }

  close(principal: RequestPrincipal, id: string, expectedVersion: number, reqCtx: RequestCtx): Promise<CommandResultRef> {
    return workflow.close(this.deps, principal, id, expectedVersion, reqCtx);
  }

  cancel(principal: RequestPrincipal, id: string, body: CancelWorkorderBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    return workflow.cancel(this.deps, principal, id, body, reqCtx);
  }
}
