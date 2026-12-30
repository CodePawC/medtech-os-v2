/**
 * projects 写命令（项目台账）：全部走 kernel/command 的 runCommand
 * （事务 + 行锁 + version 乐观锁 + 幂等键 + 审计/outbox 同事务）。
 * 项目状态机：planning →(start) in_progress →(pause) paused →(resume) in_progress；
 * in_progress →(complete) completed；planning/in_progress/paused →(cancel) cancelled；completed/cancelled 终态只读。
 * 里程碑/周报命令见 commands-milestone.ts。
 */
import { runCommand } from '../../kernel/command.js';
import { ERROR_CODES, conflict, unprocessable } from '../../shared/errors.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  PROJECT_COMMANDS,
  PROJECT_ENTITY,
  PROJECT_ID_PREFIX,
  type ProjectStatus,
  type ProjectStatusAction,
} from './constants.js';
import * as repo from './repository.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { CreateProjectBody, ProjectStatusBody, UpdateProjectBody } from './schema.js';
import {
  baseCtx,
  checkError,
  invalidTransition,
  isCheckViolation,
  isForeignKeyViolation,
  isUniqueViolation,
  newId,
  projectNotFound,
  versionConflict,
} from './command-helpers.js';

const STATUS_TRANSITIONS: Record<ProjectStatusAction, { from: readonly ProjectStatus[]; to: ProjectStatus; label: string }> = {
  start: { from: ['planning'], to: 'in_progress', label: '启动实施' },
  pause: { from: ['in_progress'], to: 'paused', label: '暂停项目' },
  resume: { from: ['paused'], to: 'in_progress', label: '恢复实施' },
  complete: { from: ['in_progress'], to: 'completed', label: '完成项目' },
  cancel: { from: ['planning', 'in_progress', 'paused'], to: 'cancelled', label: '取消项目' },
};

export class ProjectCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  private get runDeps(): CommandDeps {
    return this.deps();
  }

  async create(principal: RequestPrincipal, body: CreateProjectBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        code: body.code,
        name: body.name,
        projectType: body.projectType,
        budget: body.budget,
        managerName: body.managerName,
        department: body.department,
        status: body.status,
        isKeyProject: body.isKeyProject,
        equipmentId: body.equipmentId,
        approvalId: body.approvalId,
        startDate: body.startDate,
        endDate: body.endDate,
        description: body.description,
      },
      {
        name: PROJECT_COMMANDS.CREATE,
        async execute(tx, cmd) {
          if ((await repo.countProjectsByCode(tx.client, cmd.code)) > 0) {
            throw conflict(ERROR_CODES.CONFLICT, '项目编号已存在', { field: 'code' });
          }
          if (cmd.equipmentId && !(await repo.equipmentExists(tx.client, cmd.equipmentId))) {
            throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联设备不存在', { field: 'equipmentId' });
          }
          const id = newId(PROJECT_ID_PREFIX);
          try {
            await repo.insertProject(tx.client, {
              id,
              code: cmd.code,
              name: cmd.name,
              projectType: cmd.projectType,
              budget: cmd.budget,
              managerName: cmd.managerName,
              department: cmd.department,
              status: cmd.status,
              isKeyProject: cmd.isKeyProject,
              equipmentId: cmd.equipmentId,
              approvalId: cmd.approvalId,
              startDate: cmd.startDate,
              endDate: cmd.endDate,
              description: cmd.description,
              createdBy: principal.userId,
            });
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '项目编号已存在', { field: 'code' });
            if (isForeignKeyViolation(err)) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联数据不存在', { field: 'equipmentId' });
            throw err;
          }
          await tx.audit({
            action: 'projects.create',
            entity: PROJECT_ENTITY,
            entityId: id,
            entityVersion: 1,
            summary: '新建项目',
            detail: { code: cmd.code, name: cmd.name, projectType: cmd.projectType, isKeyProject: cmd.isKeyProject },
          });
          await tx.outbox({
            eventType: 'project.created',
            entity: PROJECT_ENTITY,
            entityId: id,
            entityVersion: 1,
            payload: { status: cmd.status, projectType: cmd.projectType, isKeyProject: cmd.isKeyProject },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async update(principal: RequestPrincipal, id: string, body: UpdateProjectBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        projectId: id,
        expectedVersion: body.expectedVersion,
        code: body.code,
        name: body.name,
        projectType: body.projectType,
        budget: body.budget,
        managerName: body.managerName,
        department: body.department,
        isKeyProject: body.isKeyProject,
        equipmentId: body.equipmentId,
        approvalId: body.approvalId,
        startDate: body.startDate,
        endDate: body.endDate,
        description: body.description,
      },
      {
        name: PROJECT_COMMANDS.UPDATE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.ProjectRow>('projects', cmd.projectId);
          if (!locked) throw projectNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status === 'cancelled') throw invalidTransition('已取消项目为只读，不可编辑');
          if (cmd.code !== locked.code && (await repo.countProjectsByCode(tx.client, cmd.code, cmd.projectId)) > 0) {
            throw conflict(ERROR_CODES.CONFLICT, '项目编号已存在', { field: 'code' });
          }
          if (cmd.equipmentId && cmd.equipmentId !== locked.equipment_id && !(await repo.equipmentExists(tx.client, cmd.equipmentId))) {
            throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联设备不存在', { field: 'equipmentId' });
          }
          const fields = repo.projectFieldsSet({
            code: cmd.code,
            name: cmd.name,
            projectType: cmd.projectType,
            budget: cmd.budget,
            managerName: cmd.managerName,
            department: cmd.department,
            isKeyProject: cmd.isKeyProject,
            equipmentId: cmd.equipmentId,
            approvalId: cmd.approvalId,
            startDate: cmd.startDate,
            endDate: cmd.endDate,
            description: cmd.description,
          });
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('projects', cmd.projectId, locked.version, fields.setSql, fields.params);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '项目编号已存在', { field: 'code' });
            throw err;
          }
          await tx.audit({
            action: 'projects.update',
            entity: PROJECT_ENTITY,
            entityId: cmd.projectId,
            entityVersion: newVersion,
            summary: '编辑项目',
            detail: { code: cmd.code, name: cmd.name, isKeyProject: cmd.isKeyProject },
          });
          await tx.outbox({
            eventType: 'project.updated',
            entity: PROJECT_ENTITY,
            entityId: cmd.projectId,
            entityVersion: newVersion,
            payload: { status: locked.status, projectType: cmd.projectType, isKeyProject: cmd.isKeyProject },
          });
          return { id: cmd.projectId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async changeStatus(principal: RequestPrincipal, id: string, body: ProjectStatusBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), projectId: id, action: body.action, expectedVersion: body.expectedVersion, comment: body.comment },
      {
        name: PROJECT_COMMANDS.STATUS,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.ProjectRow>('projects', cmd.projectId);
          if (!locked) throw projectNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          const rule = STATUS_TRANSITIONS[cmd.action];
          if (!rule.from.includes(locked.status as ProjectStatus)) {
            throw invalidTransition(`当前状态（${locked.status}）不可执行「${rule.label}」`);
          }
          const fields = repo.projectStatusFieldsSet(rule.to);
          const newVersion = await tx.updateWithVersion('projects', cmd.projectId, locked.version, fields.setSql, fields.params);
          await tx.audit({
            action: 'projects.status',
            entity: PROJECT_ENTITY,
            entityId: cmd.projectId,
            entityVersion: newVersion,
            summary: rule.label,
            detail: { fromStatus: locked.status, toStatus: rule.to, comment: cmd.comment },
          });
          await tx.outbox({
            eventType: 'project.status_changed',
            entity: PROJECT_ENTITY,
            entityId: cmd.projectId,
            entityVersion: newVersion,
            payload: { fromStatus: locked.status, toStatus: rule.to, action: cmd.action },
          });
          return { id: cmd.projectId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}
