/**
 * projects 写命令（里程碑 / 周报）：全部走 runCommand（事务 + 行锁 + 乐观锁 + 幂等键 + 审计/outbox 同事务）。
 * 里程碑：status=done 时 progress 归一化为 100，status=pending 时 progress 归一化为 0；项目终态不可增改。
 * 周报：仅重点项目、非终态项目可提交；同一项目同一周唯一。
 */
import { runCommand } from '../../kernel/command.js';
import { ERROR_CODES, conflict } from '../../shared/errors.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  MILESTONE_ENTITY,
  MILESTONE_ID_PREFIX,
  PROJECT_COMMANDS,
  WEEKLY_ENTITY,
  WEEKLY_ID_PREFIX,
} from './constants.js';
import * as repo from './repository.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { CreateMilestoneBody, CreateWeeklyReportBody, UpdateMilestoneBody } from './schema.js';
import {
  baseCtx,
  checkError,
  invalidTransition,
  isCheckViolation,
  isUniqueViolation,
  milestoneNotFound,
  newId,
  projectNotFound,
  versionConflict,
} from './command-helpers.js';

function isTerminal(status: string): boolean {
  return status === 'completed' || status === 'cancelled';
}

function normalizeMilestone(status: string, progress: number): number {
  if (status === 'done') return 100;
  if (status === 'pending') return 0;
  return progress;
}

export class MilestoneCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  private get runDeps(): CommandDeps {
    return this.deps();
  }

  async createMilestone(principal: RequestPrincipal, projectId: string, body: CreateMilestoneBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        projectId,
        title: body.title,
        dueDate: body.dueDate,
        status: body.status,
        progress: body.progress,
        note: body.note,
      },
      {
        name: PROJECT_COMMANDS.MILESTONE_CREATE,
        async execute(tx, cmd) {
          const project = await tx.lockById<repo.ProjectRow>('projects', cmd.projectId);
          if (!project) throw projectNotFound();
          if (isTerminal(project.status)) throw invalidTransition('项目已结束，不可新增里程碑');
          const id = newId(MILESTONE_ID_PREFIX);
          const progress = normalizeMilestone(cmd.status, cmd.progress);
          try {
            await repo.insertMilestone(tx.client, {
              id,
              projectId: cmd.projectId,
              title: cmd.title,
              dueDate: cmd.dueDate,
              status: cmd.status,
              progress,
              note: cmd.note,
            });
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          await tx.audit({
            action: 'projects.milestone.create',
            entity: MILESTONE_ENTITY,
            entityId: id,
            entityVersion: 1,
            summary: '新增里程碑',
            detail: { projectId: cmd.projectId, title: cmd.title, status: cmd.status, progress },
          });
          await tx.outbox({
            eventType: 'project.milestone.created',
            entity: MILESTONE_ENTITY,
            entityId: id,
            entityVersion: 1,
            payload: { projectId: cmd.projectId, status: cmd.status, progress },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async updateMilestone(
    principal: RequestPrincipal,
    projectId: string,
    milestoneId: string,
    body: UpdateMilestoneBody,
    reqCtx: RequestCtx,
  ): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        projectId,
        milestoneId,
        expectedVersion: body.expectedVersion,
        title: body.title,
        dueDate: body.dueDate,
        status: body.status,
        progress: body.progress,
        note: body.note,
      },
      {
        name: PROJECT_COMMANDS.MILESTONE_UPDATE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.MilestoneRow>('project_milestones', cmd.milestoneId);
          if (!locked || locked.project_id !== cmd.projectId) throw milestoneNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          const project = await repo.findProjectById(tx.client, cmd.projectId);
          if (project && isTerminal(project.status)) throw invalidTransition('项目已结束，不可修改里程碑');
          const progress = normalizeMilestone(cmd.status, cmd.progress);
          const fields = repo.milestoneFieldsSet({
            title: cmd.title,
            dueDate: cmd.dueDate,
            status: cmd.status,
            progress,
            note: cmd.note,
          });
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('project_milestones', cmd.milestoneId, locked.version, fields.setSql, fields.params);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          await tx.audit({
            action: 'projects.milestone.update',
            entity: MILESTONE_ENTITY,
            entityId: cmd.milestoneId,
            entityVersion: newVersion,
            summary: '更新里程碑',
            detail: { projectId: cmd.projectId, title: cmd.title, status: cmd.status, progress },
          });
          await tx.outbox({
            eventType: 'project.milestone.updated',
            entity: MILESTONE_ENTITY,
            entityId: cmd.milestoneId,
            entityVersion: newVersion,
            payload: { projectId: cmd.projectId, status: cmd.status, progress },
          });
          return { id: cmd.milestoneId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async createWeeklyReport(principal: RequestPrincipal, projectId: string, body: CreateWeeklyReportBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        projectId,
        weekStart: body.weekStart,
        progress: body.progress,
        riskLevel: body.riskLevel,
        summary: body.summary,
        issues: body.issues,
        nextPlan: body.nextPlan,
      },
      {
        name: PROJECT_COMMANDS.WEEKLY_CREATE,
        async execute(tx, cmd) {
          const project = await tx.lockById<repo.ProjectRow>('projects', cmd.projectId);
          if (!project) throw projectNotFound();
          if (!project.is_key_project) throw invalidTransition('仅重点项目可提交周报');
          if (isTerminal(project.status)) throw invalidTransition('项目已结束，不可提交周报');
          if (await repo.findWeeklyReportByWeek(tx.client, cmd.projectId, cmd.weekStart)) {
            throw conflict(ERROR_CODES.CONFLICT, '该项目该周已存在周报', { field: 'weekStart' });
          }
          const id = newId(WEEKLY_ID_PREFIX);
          try {
            await repo.insertWeeklyReport(tx.client, {
              id,
              projectId: cmd.projectId,
              weekStart: cmd.weekStart,
              progress: cmd.progress,
              riskLevel: cmd.riskLevel,
              summary: cmd.summary,
              issues: cmd.issues,
              nextPlan: cmd.nextPlan,
              reportedBy: principal.userId,
            });
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '该项目该周已存在周报', { field: 'weekStart' });
            throw err;
          }
          await tx.audit({
            action: 'projects.weekly.create',
            entity: WEEKLY_ENTITY,
            entityId: id,
            entityVersion: 1,
            summary: '提交重点项目周报',
            detail: { projectId: cmd.projectId, weekStart: cmd.weekStart, progress: cmd.progress, riskLevel: cmd.riskLevel },
          });
          await tx.outbox({
            eventType: 'project.weekly_report.created',
            entity: WEEKLY_ENTITY,
            entityId: id,
            entityVersion: 1,
            payload: { projectId: cmd.projectId, weekStart: cmd.weekStart, progress: cmd.progress, riskLevel: cmd.riskLevel },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}
