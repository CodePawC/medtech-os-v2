/**
 * inspections SSR 页面视图模型装配（从 service.ts 拆出，保持单文件 ≤400 行）：
 * 读取列表/详情/下拉选项并构建页面 VM（模板只展示，不做状态/权限/格式判断）。
 */
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import * as repo from './repository.js';
import * as riskRepo from './risk-repository.js';
import {
  buildPlanDetailVm,
  buildPlanFilterSelects,
  buildPlanForm,
  buildPlanPagination,
  buildRiskDetailVm,
  buildRiskFilterSelects,
  buildRiskForm,
  buildRiskPagination,
  buildTaskDetailVm,
  buildTaskFilterSelects,
  buildTaskForm,
  buildTaskPagination,
  toPlanRowVm,
  toRiskRowVm,
  toTaskRowVm,
  type DepartmentOptionVm,
  type EquipmentOptionVm,
  type UserOptionVm,
  type PlanOptionVm,
  type PlanView,
  type RiskView,
  type TaskView,
} from './page-model.js';
import { toRiskLogItem, toRiskView } from './view-model.js';
import type pg from 'pg';
import type {
  CreatePlanBody,
  CreateRiskBody,
  CreateTaskBody,
  ListPlansQuery,
  ListRisksQuery,
  ListTasksQuery,
  PlanForm,
  PlanListPageQuery,
  PlanStatusBody,
  RiskForm,
  RiskListPageQuery,
  TaskForm,
  TaskListPageQuery,
  UpdatePlanBody,
} from './schema.js';
import type { RequestCtx } from './types.js';

/**
 * ssr-views 所需的服务能力（结构化类型，避免 ssr-views ↔ service 循环依赖；由 InspectionsService 实现）。
 */
export interface InspectionsSsrHost {
  db(): pg.Pool;
  tasksWithItems(rows: repo.TaskRow[]): Promise<TaskView[]>;
  canWrite(principal: RequestPrincipal): boolean;
  canVerify(principal: RequestPrincipal): boolean;
  newSsrKey(): string;
  parseItemsText(text: string): Array<{ label: string; requiredItem: boolean }>;
  listPlans(query: ListPlansQuery): Promise<{ items: PlanView[]; total: number }>;
  getPlan(id: string): Promise<PlanView>;
  createPlan(principal: RequestPrincipal, body: CreatePlanBody, ctx?: RequestCtx): Promise<{ item: PlanView; replayed: boolean }>;
  updatePlan(principal: RequestPrincipal, id: string, body: UpdatePlanBody, ctx?: RequestCtx): Promise<{ item: PlanView; replayed: boolean }>;
  setPlanStatus(principal: RequestPrincipal, id: string, body: PlanStatusBody, ctx?: RequestCtx): Promise<{ item: PlanView; replayed: boolean }>;
  listTasks(query: ListTasksQuery): Promise<{ items: TaskView[]; total: number }>;
  getTask(id: string): Promise<TaskView>;
  createTask(principal: RequestPrincipal, body: CreateTaskBody, ctx?: RequestCtx): Promise<{ item: TaskView; replayed: boolean }>;
  listRisks(query: ListRisksQuery): Promise<{ items: RiskView[]; total: number }>;
  createRisk(principal: RequestPrincipal, body: CreateRiskBody, ctx?: RequestCtx): Promise<{ item: RiskView; replayed: boolean }>;
}

function riskNotFound(): AppError {
  return new AppError(ERROR_CODES.INSPECTION_RISK_NOT_FOUND, HTTP_STATUS.notFound, '风险待办不存在');
}

export async function equipmentOptions(svc: InspectionsSsrHost): Promise<EquipmentOptionVm[]> {
  const rows = await repo.listEquipmentOptions(svc.db());
  return rows.map((r) => ({ value: r.id, label: `${r.assetCode} · ${r.name}` }));
}

export async function departmentOptions(svc: InspectionsSsrHost): Promise<DepartmentOptionVm[]> {
  const rows = await repo.listDepartmentOptions(svc.db());
  return rows.map((r) => ({ value: r.id, label: r.name }));
}

export async function assigneeOptions(svc: InspectionsSsrHost): Promise<UserOptionVm[]> {
  const rows = await repo.listAssigneeOptions(svc.db());
  return rows.map((r) => ({ value: r.id, label: r.name }));
}

export async function planOptions(svc: InspectionsSsrHost): Promise<PlanOptionVm[]> {
  const rows = await repo.listActivePlanOptions(svc.db());
  return rows.map((r) => ({ value: r.id, label: r.name }));
}

export async function workbenchPage(svc: InspectionsSsrHost, principal: RequestPrincipal): Promise<Record<string, unknown>> {
  const [myTasks, pendingRisks, overdueRisks, activePlans] = await Promise.all([
    repo.listTasks(svc.db(), { assigneeId: principal.userId, status: 'pending', limit: 5, offset: 0 }),
    riskRepo.listRisks(svc.db(), { status: 'open', limit: 5, offset: 0 }),
    riskRepo.listRisks(svc.db(), { overdue: true, limit: 1, offset: 0 }),
    repo.listPlans(svc.db(), { status: 'active', limit: 1, offset: 0 }),
  ]);
  const now = new Date();
  const myTaskViews: TaskView[] = await svc.tasksWithItems(myTasks.rows);
  return {
    myTaskRows: myTaskViews.map((v) => toTaskRowVm(v)),
    myTaskTotal: myTasks.total,
    riskRows: pendingRisks.rows.map((r) => toRiskRowVm(toRiskView(r, now))),
    riskTotal: pendingRisks.total,
    overdueTotal: overdueRisks.total,
    activePlanTotal: activePlans.total,
    canWrite: svc.canWrite(principal),
    canVerify: svc.canVerify(principal),
    principalName: principal.displayName,
  };
}

export async function plansPage(svc: InspectionsSsrHost, principal: RequestPrincipal, query: PlanListPageQuery): Promise<Record<string, unknown>> {
  const filter = { q: query.q, status: query.status, frequency: query.frequency };
  const list = await svc.listPlans({ ...filter, page: query.page, pageSize: query.pageSize });
  const canWrite = svc.canWrite(principal);
  return {
    rows: list.items.map((v) => toPlanRowVm(v, canWrite)),
    total: list.total,
    filters: { q: query.q ?? '', status: query.status ?? '', frequency: query.frequency ?? '' },
    selects: buildPlanFilterSelects(filter),
    pagination: buildPlanPagination({ ...filter, page: query.page, pageSize: query.pageSize, total: list.total }),
    canWrite,
    principalName: principal.displayName,
  };
}

export async function planNewPage(svc: InspectionsSsrHost, principal: RequestPrincipal): Promise<Record<string, unknown>> {
  const [equipment, departments] = await Promise.all([equipmentOptions(svc), departmentOptions(svc)]);
  return {
    form: buildPlanForm('create', null, svc.newSsrKey(), equipment, departments),
    canWrite: svc.canWrite(principal),
    principalName: principal.displayName,
  };
}

export async function planDetailPage(svc: InspectionsSsrHost, principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
  const plan = await svc.getPlan(id);
  return { ...buildPlanDetailVm(plan, svc.canWrite(principal), `ssr-${id}-${principal.userId}-plan-status-v${plan.version}`) };
}

export async function planEditPage(svc: InspectionsSsrHost, principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
  const plan = await svc.getPlan(id);
  const [equipment, departments] = await Promise.all([equipmentOptions(svc), departmentOptions(svc)]);
  return {
    form: buildPlanForm('edit', plan, svc.newSsrKey(), equipment, departments),
    canWrite: svc.canWrite(principal),
    principalName: principal.displayName,
  };
}

export async function savePlanForm(
  svc: InspectionsSsrHost,
  principal: RequestPrincipal,
  form: PlanForm,
  opts: { id?: string; expectedVersion?: number },
  ctx: RequestCtx = {},
): Promise<{ item: PlanView; replayed: boolean }> {
  const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
  const items = svc.parseItemsText(form.itemsText);
  const common = {
    name: form.name,
    equipmentId: form.equipmentId,
    departmentId: form.departmentId,
    frequency: form.frequency,
    description: form.description,
    items,
  };
  if (opts.id !== undefined) {
    if (opts.expectedVersion === undefined) throw new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, '缺少 expectedVersion');
    return svc.updatePlan(principal, opts.id, { expectedVersion: opts.expectedVersion, ...common }, c);
  }
  return svc.createPlan(principal, common, c);
}

export async function setPlanStatus(
  svc: InspectionsSsrHost,
  principal: RequestPrincipal,
  id: string,
  body: PlanStatusBody,
  ctx: RequestCtx = {},
): Promise<{ item: PlanView; replayed: boolean }> {
  return svc.setPlanStatus(principal, id, body, ctx);
}

export async function tasksPage(svc: InspectionsSsrHost, principal: RequestPrincipal, query: TaskListPageQuery): Promise<Record<string, unknown>> {
  const mine = query.mine === '1';
  const filter = { q: query.q, status: query.status, mine: query.mine };
  const list = await svc.listTasks({
    q: query.q,
    status: query.status,
    assigneeId: mine ? principal.userId : undefined,
    page: query.page,
    pageSize: query.pageSize,
  });
  return {
    rows: list.items.map((v) => toTaskRowVm(v)),
    total: list.total,
    filters: { q: query.q ?? '', status: query.status ?? '', mine: query.mine ?? '' },
    selects: buildTaskFilterSelects(filter),
    pagination: buildTaskPagination({ ...filter, page: query.page, pageSize: query.pageSize, total: list.total }),
    canWrite: svc.canWrite(principal),
    principalName: principal.displayName,
  };
}

export async function taskNewPage(svc: InspectionsSsrHost, principal: RequestPrincipal, preset: { planId?: string } = {}): Promise<Record<string, unknown>> {
  const [equipment, departments, assignees, plans] = await Promise.all([
    equipmentOptions(svc),
    departmentOptions(svc),
    assigneeOptions(svc),
    planOptions(svc),
  ]);
  let presetOut: { planId?: string; equipmentId?: string; title?: string } = { planId: preset.planId };
  if (preset.planId) {
    const plan = await repo.findPlanById(svc.db(), preset.planId);
    if (plan) presetOut = { planId: plan.id, equipmentId: plan.equipment_id, title: plan.name };
  }
  return {
    form: buildTaskForm(svc.newSsrKey(), equipment, departments, assignees, plans, presetOut),
    canWrite: svc.canWrite(principal),
    principalName: principal.displayName,
  };
}

export async function taskDetailPage(svc: InspectionsSsrHost, principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
  const task = await svc.getTask(id);
  return {
    ...buildTaskDetailVm(task, { canWrite: svc.canWrite(principal) }, {
      startKey: `ssr-${id}-${principal.userId}-task-start-v${task.version}`,
      completeKey: `ssr-${id}-${principal.userId}-task-complete-v${task.version}`,
      cancelKey: `ssr-${id}-${principal.userId}-task-cancel-v${task.version}`,
    }),
  };
}

export async function saveTaskForm(svc: InspectionsSsrHost, principal: RequestPrincipal, form: TaskForm, ctx: RequestCtx = {}): Promise<{ item: TaskView; replayed: boolean }> {
  const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
  const items = form.itemsText ? svc.parseItemsText(form.itemsText) : undefined;
  return svc.createTask(
    principal,
    {
      planId: form.planId,
      equipmentId: form.equipmentId,
      departmentId: form.departmentId,
      assigneeId: form.assigneeId,
      title: form.title,
      dueAt: form.dueAt,
      items,
    },
    c,
  );
}

export async function risksPage(svc: InspectionsSsrHost, principal: RequestPrincipal, query: RiskListPageQuery): Promise<Record<string, unknown>> {
  const overdue = query.overdue === '1';
  const filter = { q: query.q, status: query.status, severity: query.severity, overdue: query.overdue };
  const list = await svc.listRisks({
    q: query.q,
    status: query.status,
    severity: query.severity,
    overdue: overdue ? 'true' : undefined,
    page: query.page,
    pageSize: query.pageSize,
  });
  return {
    rows: list.items.map((v) => toRiskRowVm(v)),
    total: list.total,
    filters: { q: query.q ?? '', status: query.status ?? '', severity: query.severity ?? '', overdue: query.overdue ?? '' },
    selects: buildRiskFilterSelects(filter),
    pagination: buildRiskPagination({ ...filter, page: query.page, pageSize: query.pageSize, total: list.total }),
    canWrite: svc.canWrite(principal),
    canVerify: svc.canVerify(principal),
    principalName: principal.displayName,
  };
}

export async function riskNewPage(
  svc: InspectionsSsrHost,
  principal: RequestPrincipal,
  preset: { equipmentId?: string; taskId?: string; title?: string } = {},
): Promise<Record<string, unknown>> {
  const [equipment, departments, assignees] = await Promise.all([equipmentOptions(svc), departmentOptions(svc), assigneeOptions(svc)]);
  return {
    form: buildRiskForm(svc.newSsrKey(), equipment, departments, assignees, preset),
    canWrite: svc.canWrite(principal),
    principalName: principal.displayName,
  };
}

export async function riskDetailPage(svc: InspectionsSsrHost, principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
  const row = await riskRepo.findRiskById(svc.db(), id);
  if (!row) throw riskNotFound();
  const logRows = await riskRepo.listRiskLogs(svc.db(), id);
  const risk = toRiskView(row);
  const logs = logRows.map(toRiskLogItem);
  return {
    ...buildRiskDetailVm(
      risk,
      { canWrite: svc.canWrite(principal), canVerify: svc.canVerify(principal) },
      {
        startKey: `ssr-${id}-${principal.userId}-risk-start-v${risk.version}`,
        rectifyKey: `ssr-${id}-${principal.userId}-risk-rectify-v${risk.version}`,
        verifyKey: `ssr-${id}-${principal.userId}-risk-verify-v${risk.version}`,
        closeKey: `ssr-${id}-${principal.userId}-risk-close-v${risk.version}`,
      },
      logs,
    ),
  };
}

export async function saveRiskForm(svc: InspectionsSsrHost, principal: RequestPrincipal, form: RiskForm, ctx: RequestCtx = {}): Promise<{ item: RiskView; replayed: boolean }> {
  const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
  return svc.createRisk(
    principal,
    {
      taskId: form.taskId,
      equipmentId: form.equipmentId,
      departmentId: form.departmentId,
      title: form.title,
      description: form.description,
      severity: form.severity,
      assigneeId: form.assigneeId,
      dueAt: form.dueAt,
    },
    c,
  );
}
