/**
 * inspections 写命令（全部走 kernel/command 的 runCommand：事务 + 行锁 + version 乐观锁 + 幂等键 + 审计/outbox 同事务）：
 * - 巡检计划：创建 / 编辑（替换巡检项）/ 启停；
 * - 巡检任务：创建（可引用启用中计划并复制巡检项，或直接给出巡检项）；
 * - 风险待办：登记（open；同事务写入 inspection_risk_logs）；
 * 任务/风险的状态流转见 workflow.ts。非法转换 422 STATE_INVALID_TRANSITION。
 */
import { randomUUID } from 'node:crypto';
import { runCommand } from '../../kernel/command.js';
import { AppError, ERROR_CODES, unprocessable } from '../../shared/errors.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  DEFAULT_CHECKLIST_LABELS,
  INSPECTION_COMMANDS,
  INSPECTION_PLAN_ENTITY,
  INSPECTION_PLAN_ID_PREFIX,
  INSPECTION_RISK_ENTITY,
  INSPECTION_RISK_ID_PREFIX,
  INSPECTION_TASK_ENTITY,
  INSPECTION_TASK_ID_PREFIX,
} from './constants.js';
import * as repo from './repository.js';
import * as riskRepo from './risk-repository.js';
import * as workflow from './workflow.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type {
  CompleteTaskBody,
  CreatePlanBody,
  CreateRiskBody,
  CreateTaskBody,
  PlanStatusBody,
  RectifyRiskBody,
  RiskActionBody,
  UpdatePlanBody,
} from './schema.js';

function newId(prefix: string): string {
  return `${prefix}${randomUUID().replace(/-/g, '').slice(0, 20)}`;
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
  if (constraint.includes('department')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联科室不存在', { field: 'departmentId' });
  if (constraint.includes('assignee')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '巡检人不存在或不可指派', { field: 'assigneeId' });
  if (constraint.includes('plan_id')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联巡检计划不存在', { field: 'planId' });
  if (constraint.includes('task_id')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联巡检任务不存在', { field: 'taskId' });
  return unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联的基础数据不存在');
}

function checkError(err: unknown): AppError {
  const constraint = String((err as { constraint?: string }).constraint ?? '');
  if (constraint.includes('frequency')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '巡检周期不合法', { field: 'frequency' });
  if (constraint.includes('severity')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '风险等级不合法', { field: 'severity' });
  if (constraint.includes('status')) return unprocessable(ERROR_CODES.VALIDATION_ERROR, '状态不合法', { field: 'status' });
  return unprocessable(ERROR_CODES.VALIDATION_ERROR, '巡检数据不满足约束条件');
}

async function withFkErrors<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const fk = fkError(err);
    if (fk) throw fk;
    if (isCheckViolation(err)) throw checkError(err);
    throw err;
  }
}

/** 命令执行器：构造时只保存依赖工厂（延迟到请求时访问 pool，单测不传 pool 也能装配）。 */
export class InspectionsCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  async createPlan(principal: RequestPrincipal, body: CreatePlanBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const items = body.items.map((it) => ({ label: it.label, requiredItem: it.requiredItem ?? true }));
    const res = await runCommand(
      this.deps(),
      {
        ...workflow.baseCtx(principal, reqCtx),
        name: body.name,
        equipmentId: body.equipmentId,
        departmentId: body.departmentId ?? null,
        frequency: body.frequency,
        description: body.description,
        items,
      },
      {
        name: INSPECTION_COMMANDS.PLAN_CREATE,
        async execute(tx, cmd) {
          const id = newId(INSPECTION_PLAN_ID_PREFIX);
          await withFkErrors(async () => {
            await repo.insertPlan(tx.client, {
              id,
              name: cmd.name,
              equipmentId: cmd.equipmentId,
              departmentId: cmd.departmentId,
              frequency: cmd.frequency,
              description: cmd.description,
              createdBy: principal.userId,
            });
            await repo.insertPlanItems(tx.client, id, cmd.items);
          });
          await tx.audit({
            action: INSPECTION_COMMANDS.PLAN_CREATE,
            entity: INSPECTION_PLAN_ENTITY,
            entityId: id,
            entityVersion: 1,
            summary: '新建巡检计划',
            detail: { equipmentId: cmd.equipmentId, frequency: cmd.frequency, status: 'active', itemCount: cmd.items.length },
          });
          await tx.outbox({
            eventType: 'inspection_plan.created',
            entity: INSPECTION_PLAN_ENTITY,
            entityId: id,
            entityVersion: 1,
            payload: { status: 'active', equipmentId: cmd.equipmentId, frequency: cmd.frequency },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async updatePlan(principal: RequestPrincipal, id: string, body: UpdatePlanBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const items = body.items.map((it) => ({ label: it.label, requiredItem: it.requiredItem ?? true }));
    const res = await runCommand(
      this.deps(),
      {
        ...workflow.baseCtx(principal, reqCtx),
        planId: id,
        expectedVersion: body.expectedVersion,
        name: body.name,
        equipmentId: body.equipmentId,
        departmentId: body.departmentId ?? null,
        frequency: body.frequency,
        description: body.description,
        items,
      },
      {
        name: INSPECTION_COMMANDS.PLAN_UPDATE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.PlanRow>('inspection_plans', cmd.planId);
          if (!locked) throw workflow.planNotFound();
          if (locked.version !== cmd.expectedVersion) throw workflow.versionConflict(cmd.expectedVersion);
          const fields = repo.planFieldsSet({
            name: cmd.name,
            equipmentId: cmd.equipmentId,
            departmentId: cmd.departmentId,
            frequency: cmd.frequency,
            description: cmd.description,
          });
          const newVersion = await withFkErrors(async () => {
            const v = await tx.updateWithVersion('inspection_plans', cmd.planId, locked.version, fields.setSql, fields.params);
            await repo.deletePlanItems(tx.client, cmd.planId);
            await repo.insertPlanItems(tx.client, cmd.planId, cmd.items);
            return v;
          });
          await tx.audit({
            action: INSPECTION_COMMANDS.PLAN_UPDATE,
            entity: INSPECTION_PLAN_ENTITY,
            entityId: cmd.planId,
            entityVersion: newVersion,
            summary: '编辑巡检计划',
            detail: { equipmentId: cmd.equipmentId, frequency: cmd.frequency, status: locked.status, itemCount: cmd.items.length },
          });
          await tx.outbox({
            eventType: 'inspection_plan.updated',
            entity: INSPECTION_PLAN_ENTITY,
            entityId: cmd.planId,
            entityVersion: newVersion,
            payload: { status: locked.status, equipmentId: cmd.equipmentId, frequency: cmd.frequency },
          });
          return { id: cmd.planId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async setPlanStatus(principal: RequestPrincipal, id: string, body: PlanStatusBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.deps(),
      { ...workflow.baseCtx(principal, reqCtx), planId: id, expectedVersion: body.expectedVersion, status: body.status },
      {
        name: INSPECTION_COMMANDS.PLAN_STATUS,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.PlanRow>('inspection_plans', cmd.planId);
          if (!locked) throw workflow.planNotFound();
          if (locked.version !== cmd.expectedVersion) throw workflow.versionConflict(cmd.expectedVersion);
          const fields = repo.planStatusFieldsSet(cmd.status);
          const newVersion = await tx.updateWithVersion('inspection_plans', cmd.planId, locked.version, fields.setSql, fields.params);
          await tx.audit({
            action: INSPECTION_COMMANDS.PLAN_STATUS,
            entity: INSPECTION_PLAN_ENTITY,
            entityId: cmd.planId,
            entityVersion: newVersion,
            summary: cmd.status === 'active' ? '启用巡检计划' : '停用巡检计划',
            detail: { fromStatus: locked.status, toStatus: cmd.status },
          });
          await tx.outbox({
            eventType: 'inspection_plan.status_changed',
            entity: INSPECTION_PLAN_ENTITY,
            entityId: cmd.planId,
            entityVersion: newVersion,
            payload: { fromStatus: locked.status, toStatus: cmd.status },
          });
          return { id: cmd.planId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async createTask(principal: RequestPrincipal, body: CreateTaskBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const explicitItems = (body.items ?? []).map((it) => ({ label: it.label, requiredItem: it.requiredItem ?? true }));
    const res = await runCommand(
      this.deps(),
      {
        ...workflow.baseCtx(principal, reqCtx),
        planId: body.planId ?? null,
        equipmentId: body.equipmentId,
        departmentId: body.departmentId ?? null,
        assigneeId: body.assigneeId,
        title: body.title,
        dueAt: body.dueAt,
        items: explicitItems,
      },
      {
        name: INSPECTION_COMMANDS.TASK_CREATE,
        async execute(tx, cmd) {
          let planItems: Array<{ label: string; requiredItem: boolean }> = [];
          let equipmentId = cmd.equipmentId;
          let departmentId = cmd.departmentId;
          if (cmd.planId !== null) {
            const plan = await repo.findPlanById(tx.client, cmd.planId);
            if (!plan) throw workflow.validationError('关联巡检计划不存在', 'planId');
            if (plan.status !== 'active') throw workflow.validationError('仅启用中的巡检计划可生成任务', 'planId');
            const rows = await repo.listPlanItems(tx.client, cmd.planId);
            planItems = rows.map((r) => ({ label: r.label, requiredItem: r.required_item }));
            equipmentId = plan.equipment_id;
            departmentId = plan.department_id;
          }
          const items = planItems.length > 0 ? planItems : cmd.items.length > 0 ? cmd.items : DEFAULT_CHECKLIST_LABELS.map((label) => ({ label, requiredItem: true }));
          const assignee = await repo.findAssigneeById(tx.client, cmd.assigneeId);
          if (!assignee) throw workflow.validationError('巡检人不存在或不可指派', 'assigneeId');
          const id = newId(INSPECTION_TASK_ID_PREFIX);
          await withFkErrors(async () => {
            await repo.insertTask(tx.client, {
              id,
              planId: cmd.planId,
              equipmentId,
              departmentId,
              assigneeId: assignee.id,
              assigneeName: assignee.name,
              title: cmd.title,
              dueAt: cmd.dueAt,
              createdBy: principal.userId,
            });
            await repo.insertTaskItems(tx.client, id, items);
          });
          await tx.audit({
            action: INSPECTION_COMMANDS.TASK_CREATE,
            entity: INSPECTION_TASK_ENTITY,
            entityId: id,
            entityVersion: 1,
            summary: '创建巡检任务',
            detail: { planId: cmd.planId, equipmentId, assigneeId: assignee.id, status: 'pending', itemCount: items.length },
          });
          await tx.outbox({
            eventType: 'inspection_task.created',
            entity: INSPECTION_TASK_ENTITY,
            entityId: id,
            entityVersion: 1,
            payload: { status: 'pending', planId: cmd.planId, equipmentId, assigneeId: assignee.id },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async createRisk(principal: RequestPrincipal, body: CreateRiskBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.deps(),
      {
        ...workflow.baseCtx(principal, reqCtx),
        taskId: body.taskId ?? null,
        equipmentId: body.equipmentId,
        departmentId: body.departmentId ?? null,
        title: body.title,
        description: body.description,
        severity: body.severity,
        assigneeId: body.assigneeId,
        dueAt: body.dueAt ?? null,
      },
      {
        name: INSPECTION_COMMANDS.RISK_CREATE,
        async execute(tx, cmd) {
          if (cmd.taskId !== null) {
            const task = await repo.findTaskById(tx.client, cmd.taskId);
            if (!task) throw workflow.validationError('关联巡检任务不存在', 'taskId');
          }
          const assignee = await repo.findAssigneeById(tx.client, cmd.assigneeId);
          if (!assignee) throw workflow.validationError('风险待办处理人不存在或不可指派', 'assigneeId');
          const id = newId(INSPECTION_RISK_ID_PREFIX);
          await withFkErrors(async () => {
            await riskRepo.insertRisk(tx.client, {
              id,
              taskId: cmd.taskId,
              equipmentId: cmd.equipmentId,
              departmentId: cmd.departmentId,
              title: cmd.title,
              description: cmd.description,
              severity: cmd.severity,
              assigneeId: assignee.id,
              assigneeName: assignee.name,
              dueAt: cmd.dueAt,
              createdBy: principal.userId,
            });
          });
          await riskRepo.insertRiskLog(tx.client, {
            riskId: id,
            riskVersion: 1,
            action: 'create',
            fromStatus: null,
            toStatus: 'open',
            operatorId: principal.userId,
            operatorName: principal.displayName,
            comment: cmd.title,
          });
          await tx.audit({
            action: INSPECTION_COMMANDS.RISK_CREATE,
            entity: INSPECTION_RISK_ENTITY,
            entityId: id,
            entityVersion: 1,
            summary: '登记风险待办',
            detail: { taskId: cmd.taskId, equipmentId: cmd.equipmentId, severity: cmd.severity, status: 'open', assigneeId: assignee.id },
          });
          await tx.outbox({
            eventType: 'inspection_risk.created',
            entity: INSPECTION_RISK_ENTITY,
            entityId: id,
            entityVersion: 1,
            payload: { status: 'open', severity: cmd.severity, equipmentId: cmd.equipmentId, assigneeId: assignee.id },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  // ---- 状态流转（实现见 workflow.ts） ----

  startTask(principal: RequestPrincipal, id: string, expectedVersion: number, reqCtx: RequestCtx): Promise<CommandResultRef> {
    return workflow.startTask(this.deps, principal, id, expectedVersion, reqCtx);
  }

  completeTask(principal: RequestPrincipal, id: string, body: CompleteTaskBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    return workflow.completeTask(this.deps, principal, id, body, reqCtx);
  }

  cancelTask(principal: RequestPrincipal, id: string, body: { expectedVersion: number; cancelReason: string }, reqCtx: RequestCtx): Promise<CommandResultRef> {
    return workflow.cancelTask(this.deps, principal, id, body, reqCtx);
  }

  startRisk(principal: RequestPrincipal, id: string, body: RiskActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    return workflow.startRisk(this.deps, principal, id, body, reqCtx);
  }

  rectifyRisk(principal: RequestPrincipal, id: string, body: RectifyRiskBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    return workflow.rectifyRisk(this.deps, principal, id, body, reqCtx);
  }

  verifyRisk(principal: RequestPrincipal, id: string, body: RiskActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    return workflow.verifyRisk(this.deps, principal, id, body, reqCtx);
  }

  closeRisk(principal: RequestPrincipal, id: string, body: RiskActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    return workflow.closeRisk(this.deps, principal, id, body, reqCtx);
  }
}
