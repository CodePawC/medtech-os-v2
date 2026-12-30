/**
 * inspections 纯函数单元测试（契约/状态机/角色动作矩阵/视图模型）：常量与状态机、zod 契约（.strict() / 校验规则）、
 * view-model（时间/标签/色调/行→视图）、SSR 视图模型（行/筛选/分页/表单/详情权限动作）。不访问 DB / 网络。
 */
import { describe, it, expect } from 'vitest';
import {
  DEFAULT_CHECKLIST_LABELS,
  INSPECTION_COMMANDS,
  INSPECTION_ERROR_CODES,
  INSPECTION_FREQUENCIES,
  INSPECTION_FREQUENCY_LABELS,
  INSPECTION_ITEM_RESULTS,
  INSPECTION_ITEM_RESULT_LABELS,
  INSPECTION_PLAN_ENTITY,
  INSPECTION_PLAN_ID_PREFIX,
  INSPECTION_PLAN_STATUSES,
  INSPECTION_PLAN_STATUS_LABELS,
  INSPECTION_RISK_ACTIONS,
  INSPECTION_RISK_ACTION_LABELS,
  INSPECTION_RISK_ENTITY,
  INSPECTION_RISK_ID_PREFIX,
  INSPECTION_RISK_SEVERITIES,
  INSPECTION_RISK_SEVERITY_LABELS,
  INSPECTION_RISK_STATUSES,
  INSPECTION_RISK_STATUS_LABELS,
  INSPECTION_RISK_TRANSITIONS,
  INSPECTION_TASK_ACTIONS,
  INSPECTION_TASK_ACTION_LABELS,
  INSPECTION_TASK_ENTITY,
  INSPECTION_TASK_ID_PREFIX,
  INSPECTION_TASK_STATUSES,
  INSPECTION_TASK_STATUS_LABELS,
  INSPECTION_TASK_TRANSITIONS,
  type InspectionRiskAction,
  type InspectionRiskStatus,
  type InspectionTaskAction,
  type InspectionTaskStatus,
} from '../../server/modules/inspections/constants.js';
import {
  cancelTaskBodySchema,
  completeTaskBodySchema,
  createPlanBodySchema,
  createRiskBodySchema,
  createTaskBodySchema,
  emptyQuerySchema,
  listPlansQuerySchema,
  listRisksQuerySchema,
  listTasksQuerySchema,
  planFormSchema,
  planIdParamSchema,
  planListPageQuerySchema,
  planStatusBodySchema,
  planStatusFormSchema,
  planViewSchema,
  rectifyRiskBodySchema,
  riskActionBodySchema,
  riskActionFormSchema,
  riskFormSchema,
  riskIdParamSchema,
  riskListPageQuerySchema,
  riskLogItemSchema,
  riskRectifyFormSchema,
  riskViewSchema,
  startTaskBodySchema,
  taskActionFormSchema,
  taskCancelFormSchema,
  taskCompleteFormSchema,
  taskFormSchema,
  taskIdParamSchema,
  taskListPageQuerySchema,
  taskViewSchema,
  updatePlanBodySchema,
  type PlanView,
  type RiskLogItem,
  type RiskView,
  type TaskView,
} from '../../server/modules/inspections/schema.js';
import {
  toPlanView,
  toRiskLogItem,
  toRiskView,
  toTaskView,
} from '../../server/modules/inspections/view-model.js';
import { parseItemsText } from '../../server/modules/inspections/service.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import { PERMISSIONS, ROLE_PERMISSION_SEED, hasPermission, type RoleCode } from '../../server/shared/rbac.js';
import { planRow, planItems, taskRow, taskItems, riskRow, RISK_LOG_ROW } from './inspections-fixtures.js';

describe('inspections 常量与状态机：任务四态链 / 风险五态链；标签/命令/动作完整', () => {
  it('每个枚举值都有非空中文标签；命令名/实体名/ID 前缀/错误码固定', () => {
    for (const f of INSPECTION_FREQUENCIES) expect(INSPECTION_FREQUENCY_LABELS[f]).toBeTruthy();
    for (const s of INSPECTION_PLAN_STATUSES) expect(INSPECTION_PLAN_STATUS_LABELS[s]).toBeTruthy();
    for (const r of INSPECTION_ITEM_RESULTS) expect(INSPECTION_ITEM_RESULT_LABELS[r]).toBeTruthy();
    for (const s of INSPECTION_TASK_STATUSES) expect(INSPECTION_TASK_STATUS_LABELS[s]).toBeTruthy();
    for (const a of INSPECTION_TASK_ACTIONS) expect(INSPECTION_TASK_ACTION_LABELS[a]).toBeTruthy();
    for (const s of INSPECTION_RISK_SEVERITIES) expect(INSPECTION_RISK_SEVERITY_LABELS[s]).toBeTruthy();
    for (const s of INSPECTION_RISK_STATUSES) expect(INSPECTION_RISK_STATUS_LABELS[s]).toBeTruthy();
    for (const a of INSPECTION_RISK_ACTIONS) expect(INSPECTION_RISK_ACTION_LABELS[a]).toBeTruthy();
    expect(INSPECTION_COMMANDS).toEqual({
      PLAN_CREATE: 'inspections.plan_create',
      PLAN_UPDATE: 'inspections.plan_update',
      PLAN_STATUS: 'inspections.plan_status',
      TASK_CREATE: 'inspections.task_create',
      TASK_START: 'inspections.task_start',
      TASK_COMPLETE: 'inspections.task_complete',
      TASK_CANCEL: 'inspections.task_cancel',
      RISK_CREATE: 'inspections.risk_create',
      RISK_START: 'inspections.risk_start',
      RISK_RECTIFY: 'inspections.risk_rectify',
      RISK_VERIFY: 'inspections.risk_verify',
      RISK_CLOSE: 'inspections.risk_close',
    });
    expect(INSPECTION_PLAN_ENTITY).toBe('inspection_plan');
    expect(INSPECTION_TASK_ENTITY).toBe('inspection_task');
    expect(INSPECTION_RISK_ENTITY).toBe('inspection_risk');
    expect(INSPECTION_PLAN_ID_PREFIX).toBe('IP-');
    expect(INSPECTION_TASK_ID_PREFIX).toBe('IT-');
    expect(INSPECTION_RISK_ID_PREFIX).toBe('IR-');
    expect(INSPECTION_ERROR_CODES).toEqual({
      INSPECTION_TASK_NOT_FOUND: ERROR_CODES.INSPECTION_TASK_NOT_FOUND,
      INSPECTION_PLAN_NOT_FOUND: ERROR_CODES.INSPECTION_PLAN_NOT_FOUND,
      INSPECTION_RISK_NOT_FOUND: ERROR_CODES.INSPECTION_RISK_NOT_FOUND,
    });
    expect(ERROR_CODES.INSPECTION_TASK_NOT_FOUND).toBe('INSPECTION_TASK_NOT_FOUND');
    expect(ERROR_CODES.LIFECYCLE_RECORD_NOT_FOUND).toBe('LIFECYCLE_RECORD_NOT_FOUND');
    expect(DEFAULT_CHECKLIST_LABELS.length).toBe(4);
  });

  it('任务状态机：pending → in_progress → completed；pending/in_progress 可取消；completed/cancelled 终态', () => {
    expect(INSPECTION_TASK_STATUSES).toEqual(['pending', 'in_progress', 'completed', 'cancelled']);
    expect(INSPECTION_TASK_TRANSITIONS).toEqual({
      pending: ['in_progress', 'cancelled'],
      in_progress: ['completed', 'cancelled'],
      completed: [],
      cancelled: [],
    });
  });

  it('风险待办状态机：open → processing → rectified → verified → closed；open/processing 可直接登记整改（rectified）；closed 终态', () => {
    expect(INSPECTION_RISK_STATUSES).toEqual(['open', 'processing', 'rectified', 'verified', 'closed']);
    expect(INSPECTION_RISK_TRANSITIONS).toEqual({
      open: ['processing', 'rectified'],
      processing: ['rectified'],
      rectified: ['verified'],
      verified: ['closed'],
      closed: [],
    });
  });
});

describe('inspections 流程 × 状态 × 动作 × 角色 矩阵（与 workflow 允许的 from 状态及路由权限一致）', () => {
  const TASK_ACTION_RULES: Record<InspectionTaskAction, { from: readonly InspectionTaskStatus[]; to: InspectionTaskStatus | null; permission: string }> = {
    create: { from: [], to: 'pending', permission: PERMISSIONS.INSPECTION_WRITE },
    start: { from: ['pending'], to: 'in_progress', permission: PERMISSIONS.INSPECTION_WRITE },
    complete: { from: ['in_progress'], to: 'completed', permission: PERMISSIONS.INSPECTION_WRITE },
    cancel: { from: ['pending', 'in_progress'], to: 'cancelled', permission: PERMISSIONS.INSPECTION_WRITE },
  };
  const RISK_ACTION_RULES: Record<InspectionRiskAction, { from: readonly InspectionRiskStatus[]; to: InspectionRiskStatus | null; permission: string }> = {
    create: { from: [], to: 'open', permission: PERMISSIONS.INSPECTION_WRITE },
    start: { from: ['open'], to: 'processing', permission: PERMISSIONS.INSPECTION_WRITE },
    rectify: { from: ['open', 'processing'], to: 'rectified', permission: PERMISSIONS.INSPECTION_WRITE },
    verify: { from: ['rectified'], to: 'verified', permission: PERMISSIONS.INSPECTION_VERIFY },
    close: { from: ['verified'], to: 'closed', permission: PERMISSIONS.INSPECTION_VERIFY },
  };
  const ROLES: RoleCode[] = ['admin', 'auditor', 'engineer', 'viewer'];
  const allowed = (role: RoleCode, permission: string): boolean => (ROLE_PERMISSION_SEED[role] as readonly string[]).includes(permission);

  it('任务 4 状态 × 4 动作：状态可执行性与状态机 TRANSITIONS 完全一致；权限仅 admin/engineer 可写（含完成）', () => {
    for (const action of INSPECTION_TASK_ACTIONS) {
      const rule = TASK_ACTION_RULES[action];
      for (const status of INSPECTION_TASK_STATUSES) {
        const stateAllowed = rule.from.includes(status);
        if (rule.to) expect(stateAllowed, `${action} from ${status}`).toBe(INSPECTION_TASK_TRANSITIONS[status].includes(rule.to));
        else expect(stateAllowed).toBe(false);
        for (const role of ROLES) {
          const roleAllowed = allowed(role, rule.permission);
          expect(roleAllowed, `${role} ${action}`).toBe(role === 'admin' || role === 'engineer');
          if (!roleAllowed) expect(role === 'auditor' || role === 'viewer').toBe(true);
        }
      }
    }
  });

  it('风险 5 状态 × 5 动作：状态可执行性与状态机 TRANSITIONS 完全一致；verify/close 仅 admin（INSPECTION_VERIFY），其余写 admin/engineer', () => {
    for (const action of INSPECTION_RISK_ACTIONS) {
      const rule = RISK_ACTION_RULES[action];
      for (const status of INSPECTION_RISK_STATUSES) {
        const stateAllowed = rule.from.includes(status);
        if (rule.to) expect(stateAllowed, `${action} from ${status}`).toBe(INSPECTION_RISK_TRANSITIONS[status].includes(rule.to));
        else expect(stateAllowed).toBe(false);
        for (const role of ROLES) {
          const roleAllowed = allowed(role, rule.permission);
          if (action === 'verify' || action === 'close') expect(roleAllowed, `${role} ${action}`).toBe(role === 'admin');
          else expect(roleAllowed, `${role} ${action}`).toBe(role === 'admin' || role === 'engineer');
        }
      }
    }
  });

  it('角色权限边界：inspection:read 四角色均有；inspection:verify 仅 admin；auditor/viewer 仅只读', () => {
    for (const role of ROLES) expect(hasPermission({ userId: 'USR-T-1', role, permissions: ROLE_PERMISSION_SEED[role] }, PERMISSIONS.INSPECTION_READ)).toBe(true);
    for (const role of ['auditor', 'viewer'] as const) {
      expect(allowed(role, PERMISSIONS.INSPECTION_WRITE)).toBe(false);
      expect(allowed(role, PERMISSIONS.INSPECTION_VERIFY)).toBe(false);
    }
    expect(allowed('engineer', PERMISSIONS.INSPECTION_WRITE)).toBe(true);
    expect(allowed('engineer', PERMISSIONS.INSPECTION_VERIFY)).toBe(false);
    expect(allowed('admin', PERMISSIONS.INSPECTION_VERIFY)).toBe(true);
  });
});

describe('inspections schema：查询/参数/请求体校验（.strict()）', () => {
  it('列表查询 schema：默认分页；筛选与范围校验；未知字段拒绝', () => {
    expect(listPlansQuerySchema.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(listPlansQuerySchema.parse({ q: ' DR ', status: 'active', frequency: 'monthly', equipmentId: 'EQ-1', page: '2', pageSize: '10' })).toMatchObject({ q: 'DR', status: 'active', frequency: 'monthly', equipmentId: 'EQ-1', page: 2, pageSize: 10 });
    expect(listPlansQuerySchema.safeParse({ status: 'bogus' }).success).toBe(false);
    expect(listPlansQuerySchema.safeParse({ frequency: 'hourly' }).success).toBe(false);
    expect(listPlansQuerySchema.safeParse({ page: 0 }).success).toBe(false);
    expect(listPlansQuerySchema.safeParse({ pageSize: 101 }).success).toBe(false);
    expect(listPlansQuerySchema.safeParse({ extra: '1' }).success).toBe(false);
    expect(listTasksQuerySchema.parse({ status: 'pending', assigneeId: 'USR-1', planId: 'IP-1' })).toMatchObject({ status: 'pending', assigneeId: 'USR-1', planId: 'IP-1', page: 1, pageSize: 20 });
    expect(listTasksQuerySchema.safeParse({ status: 'done' }).success).toBe(false);
    expect(listTasksQuerySchema.safeParse({ extra: '1' }).success).toBe(false);
    expect(listRisksQuerySchema.parse({ status: 'open', severity: 'high', overdue: 'true' })).toMatchObject({ status: 'open', severity: 'high', overdue: 'true', page: 1, pageSize: 20 });
    expect(listRisksQuerySchema.safeParse({ severity: 'fatal' }).success).toBe(false);
    expect(listRisksQuerySchema.safeParse({ overdue: '1' }).success).toBe(false);
    expect(emptyQuerySchema.safeParse({}).success).toBe(true);
    expect(emptyQuerySchema.safeParse({ a: '1' }).success).toBe(false);
  });

  it('ID 参数 schema：仅接受 IP-/IT-/IR- 前缀 + 6–64 位字母数字下划线连字符；未知字段拒绝', () => {
    expect(planIdParamSchema.parse({ id: 'IP-ABCDEF123456' })).toEqual({ id: 'IP-ABCDEF123456' });
    expect(planIdParamSchema.safeParse({ id: 'IP-12345' }).success).toBe(false);
    expect(planIdParamSchema.safeParse({ id: 'IT-ABCDEF123456' }).success).toBe(false);
    expect(planIdParamSchema.safeParse({ id: 'IP-ABCDEF123456', extra: '1' }).success).toBe(false);
    expect(planIdParamSchema.safeParse({ id: 'IP-BAD$ID123456' }).success).toBe(false);
    expect(taskIdParamSchema.safeParse({ id: 'IT-ABCDEF123456' }).success).toBe(true);
    expect(taskIdParamSchema.safeParse({ id: 'IP-ABCDEF123456' }).success).toBe(false);
    expect(riskIdParamSchema.safeParse({ id: 'IR-ABCDEF123456' }).success).toBe(true);
    expect(riskIdParamSchema.safeParse({ id: 'IT-ABCDEF123456' }).success).toBe(false);
  });

  it('createPlanBodySchema / updatePlanBodySchema / planStatusBodySchema：默认值、巡检项数量与长度、expectedVersion', () => {
    const parsed = createPlanBodySchema.parse({
      name: ' 计划 ',
      equipmentId: ' EQ-ABCDEF123456 ',
      items: [{ label: ' 外观 ' }],
    });
    expect(parsed).toMatchObject({ name: '计划', equipmentId: 'EQ-ABCDEF123456', frequency: 'monthly', description: '', items: [{ label: '外观' }] });
    expect(createPlanBodySchema.safeParse({ name: 'p', equipmentId: 'EQ-1', items: [] }).success).toBe(false);
    expect(createPlanBodySchema.safeParse({ name: 'p', equipmentId: 'EQ-1', items: [{ label: '' }] }).success).toBe(false);
    expect(createPlanBodySchema.safeParse({ name: 'p', equipmentId: 'EQ-1', frequency: 'hourly', items: [{ label: 'x' }] }).success).toBe(false);
    expect(createPlanBodySchema.safeParse({ name: 'p', equipmentId: 'EQ-1', items: [{ label: 'x' }], extra: 1 }).success).toBe(false);
    expect(createPlanBodySchema.safeParse({ name: 'p', equipmentId: 'EQ-1', items: Array.from({ length: 51 }, (_, i) => ({ label: `项${i}` })) }).success).toBe(false);
    const base = { name: 'p', equipmentId: 'EQ-1', items: [{ label: 'x', requiredItem: false }] };
    expect(updatePlanBodySchema.safeParse(base).success).toBe(false);
    expect(updatePlanBodySchema.parse({ ...base, expectedVersion: '3' }).expectedVersion).toBe(3);
    expect(updatePlanBodySchema.safeParse({ ...base, expectedVersion: 1, extra: 'x' }).success).toBe(false);
    expect(planStatusBodySchema.parse({ expectedVersion: 1, status: 'inactive' })).toMatchObject({ expectedVersion: 1, status: 'inactive' });
    expect(planStatusBodySchema.safeParse({ expectedVersion: 1, status: 'paused' }).success).toBe(false);
    expect(planStatusBodySchema.safeParse({ expectedVersion: 0, status: 'active' }).success).toBe(false);
  });

  it('任务请求体 schema：create/start/complete/cancel 校验（必检项结果枚举/条目数量/取消原因）', () => {
    const base = { equipmentId: 'EQ-1', assigneeId: 'USR-1', title: ' 巡检 ', dueAt: '2026-12-31T18:00' };
    expect(createTaskBodySchema.parse(base)).toMatchObject({ equipmentId: 'EQ-1', assigneeId: 'USR-1', title: '巡检', dueAt: '2026-12-31T18:00' });
    expect(createTaskBodySchema.parse({ ...base, planId: 'IP-ABCDEF123456', items: [{ label: '项' }] })).toMatchObject({ planId: 'IP-ABCDEF123456', items: [{ label: '项' }] });
    expect(createTaskBodySchema.safeParse({ ...base, dueAt: 'not-a-date' }).success).toBe(false);
    expect(createTaskBodySchema.safeParse({ ...base, extra: 1 }).success).toBe(false);
    expect(startTaskBodySchema.parse({ expectedVersion: '2' })).toEqual({ expectedVersion: 2 });
    expect(startTaskBodySchema.safeParse({ expectedVersion: 0 }).success).toBe(false);
    expect(startTaskBodySchema.safeParse({}).success).toBe(false);
    expect(completeTaskBodySchema.parse({ expectedVersion: 1, summary: ' 完成 ', items: [{ seq: '1', result: 'ok', note: ' 正常 ' }] })).toMatchObject({ expectedVersion: 1, summary: '完成', items: [{ seq: 1, result: 'ok', note: '正常' }] });
    expect(completeTaskBodySchema.safeParse({ expectedVersion: 1, items: [] }).success).toBe(false);
    expect(completeTaskBodySchema.safeParse({ expectedVersion: 1, items: [{ seq: 1, result: 'bad' }] }).success).toBe(false);
    expect(completeTaskBodySchema.safeParse({ expectedVersion: 1, items: [{ seq: 1, result: 'ok' }], extra: 1 }).success).toBe(false);
    expect(cancelTaskBodySchema.parse({ expectedVersion: 1, cancelReason: ' 信息有误 ' })).toMatchObject({ expectedVersion: 1, cancelReason: '信息有误' });
    expect(cancelTaskBodySchema.safeParse({ expectedVersion: 1, cancelReason: '' }).success).toBe(false);
    expect(cancelTaskBodySchema.safeParse({ expectedVersion: 1, cancelReason: 'x'.repeat(501) }).success).toBe(false);
  });

  it('风险请求体 schema：create/action/rectify 校验', () => {
    const parsed = createRiskBodySchema.parse({ equipmentId: 'EQ-1', title: ' 风险 ', assigneeId: 'USR-1' });
    expect(parsed).toMatchObject({ equipmentId: 'EQ-1', title: '风险', description: '', severity: 'medium', assigneeId: 'USR-1' });
    expect(createRiskBodySchema.parse({ equipmentId: 'EQ-1', title: 'r', assigneeId: 'USR-1', taskId: 'IT-ABCDEF123456', severity: 'critical', dueAt: '2026-12-31T18:00' })).toMatchObject({ taskId: 'IT-ABCDEF123456', severity: 'critical', dueAt: '2026-12-31T18:00' });
    expect(createRiskBodySchema.safeParse({ equipmentId: 'EQ-1', title: 'r', assigneeId: 'USR-1', severity: 'fatal' }).success).toBe(false);
    expect(createRiskBodySchema.safeParse({ equipmentId: 'EQ-1', title: 'r', assigneeId: 'USR-1', extra: 1 }).success).toBe(false);
    expect(riskActionBodySchema.parse({ expectedVersion: 1, note: ' 说明 ' })).toEqual({ expectedVersion: 1, note: '说明' });
    expect(riskActionBodySchema.safeParse({ expectedVersion: 1, note: 'x'.repeat(2001) }).success).toBe(false);
    expect(riskActionBodySchema.safeParse({ expectedVersion: 1, extra: 1 }).success).toBe(false);
    expect(rectifyRiskBodySchema.parse({ expectedVersion: 1, rectificationNote: ' 已更换 ' })).toMatchObject({ expectedVersion: 1, rectificationNote: '已更换' });
    expect(rectifyRiskBodySchema.safeParse({ expectedVersion: 1, rectificationNote: '' }).success).toBe(false);
  });

  it('SSR 查询/表单 schema：空串丢弃、默认值、expectedVersion/_idempotencyKey 可选、未知字段拒绝', () => {
    expect(planListPageQuerySchema.parse({ q: '', status: '', frequency: '', page: '', pageSize: '' })).toEqual({ page: 1, pageSize: 20 });
    expect(planListPageQuerySchema.parse({ status: 'active', frequency: 'daily', q: ' DR ', page: '2' })).toMatchObject({ status: 'active', frequency: 'daily', q: 'DR', page: 2 });
    expect(planListPageQuerySchema.safeParse({ status: 'bogus' }).success).toBe(false);
    expect(planListPageQuerySchema.safeParse({ extra: 'x' }).success).toBe(false);
    expect(taskListPageQuerySchema.parse({ q: '', status: '', mine: '', page: '' })).toEqual({ page: 1, pageSize: 20 });
    expect(taskListPageQuerySchema.parse({ mine: '1', status: 'pending' })).toMatchObject({ mine: '1', status: 'pending' });
    expect(taskListPageQuerySchema.safeParse({ mine: '2' }).success).toBe(false);
    expect(riskListPageQuerySchema.parse({ q: '', status: '', severity: '', overdue: '', page: '' })).toEqual({ page: 1, pageSize: 20 });
    expect(riskListPageQuerySchema.parse({ overdue: '1', severity: 'high' })).toMatchObject({ overdue: '1', severity: 'high' });
    expect(riskListPageQuerySchema.safeParse({ overdue: 'true' }).success).toBe(false);

    const p = planFormSchema.parse({ name: '计划', equipmentId: 'EQ-1', itemsText: '外观\n电源', departmentId: '', description: '', _idempotencyKey: 'k' });
    expect(p).toMatchObject({ name: '计划', equipmentId: 'EQ-1', itemsText: '外观\n电源', frequency: 'monthly', description: '', _idempotencyKey: 'k' });
    expect(p.expectedVersion).toBeUndefined();
    expect(planFormSchema.parse({ name: '计划', equipmentId: 'EQ-1', itemsText: '外观', expectedVersion: '4' }).expectedVersion).toBe(4);
    expect(planFormSchema.safeParse({ name: '计划', equipmentId: 'EQ-1', itemsText: '' }).success).toBe(false);
    expect(planFormSchema.safeParse({ name: '计划', equipmentId: 'EQ-1', itemsText: '外观', extra: 'x' }).success).toBe(false);
    expect(planStatusFormSchema.parse({ expectedVersion: '2', status: 'inactive', _idempotencyKey: 'k' })).toEqual({ expectedVersion: 2, status: 'inactive', _idempotencyKey: 'k' });
    expect(planStatusFormSchema.safeParse({ expectedVersion: 0, status: 'active' }).success).toBe(false);

    const t = taskFormSchema.parse({ equipmentId: 'EQ-1', assigneeId: 'USR-1', title: '任务', dueAt: '2026-12-31T18:00', planId: '', departmentId: '', itemsText: '', _idempotencyKey: 'k' });
    expect(t).toMatchObject({ equipmentId: 'EQ-1', assigneeId: 'USR-1', title: '任务', dueAt: '2026-12-31T18:00', _idempotencyKey: 'k' });
    expect(t.planId).toBeUndefined();
    expect(taskFormSchema.safeParse({ equipmentId: 'EQ-1', assigneeId: 'USR-1', title: '任务', dueAt: '2026-12-31T18:00', extra: 'x' }).success).toBe(false);
    expect(taskActionFormSchema.parse({ expectedVersion: '1', _idempotencyKey: 'k' })).toEqual({ expectedVersion: 1, _idempotencyKey: 'k' });
    expect(taskActionFormSchema.safeParse({ expectedVersion: 1, extra: 'x' }).success).toBe(false);
    expect(taskCompleteFormSchema.parse({ expectedVersion: '1', summary: '完成', result_1: 'ok', note_1: '正常', _idempotencyKey: 'k' })).toMatchObject({ expectedVersion: 1, summary: '完成', result_1: 'ok', note_1: '正常', _idempotencyKey: 'k' });
    expect(taskCompleteFormSchema.safeParse({ expectedVersion: 1, result_1: 'x'.repeat(1001) }).success).toBe(false);
    expect(taskCancelFormSchema.parse({ expectedVersion: '1', cancelReason: '误报', _idempotencyKey: 'k' })).toMatchObject({ expectedVersion: 1, cancelReason: '误报' });
    expect(taskCancelFormSchema.safeParse({ expectedVersion: 1, cancelReason: '' }).success).toBe(false);

    const r = riskFormSchema.parse({ equipmentId: 'EQ-1', title: '风险', assigneeId: 'USR-1', taskId: '', departmentId: '', dueAt: '', description: '', _idempotencyKey: 'k' });
    expect(r).toMatchObject({ equipmentId: 'EQ-1', title: '风险', assigneeId: 'USR-1', severity: 'medium', description: '', _idempotencyKey: 'k' });
    expect(r.taskId).toBeUndefined();
    expect(r.dueAt).toBeUndefined();
    expect(riskFormSchema.safeParse({ equipmentId: 'EQ-1', title: '风险', assigneeId: 'USR-1', extra: 'x' }).success).toBe(false);
    expect(riskActionFormSchema.parse({ expectedVersion: '1', note: '', _idempotencyKey: 'k' })).toEqual({ expectedVersion: 1, note: '', _idempotencyKey: 'k' });
    expect(riskRectifyFormSchema.parse({ expectedVersion: '1', rectificationNote: '已整改', _idempotencyKey: 'k' })).toMatchObject({ expectedVersion: 1, rectificationNote: '已整改' });
    expect(riskRectifyFormSchema.safeParse({ expectedVersion: 1, rectificationNote: '' }).success).toBe(false);
  });

  it('视图 schema：PlanView/TaskView/RiskView/RiskLogItem 输出形状可被 zod 校验', () => {
    const plan = toPlanView(planRow(), planItems());
    const task = toTaskView(taskRow(), taskItems());
    const risk = toRiskView(riskRow(), new Date('2026-01-03T00:00:00Z'));
    const log = toRiskLogItem(RISK_LOG_ROW);
    expect(planViewSchema.safeParse(plan).success).toBe(true);
    expect(taskViewSchema.safeParse(task).success).toBe(true);
    expect(riskViewSchema.safeParse(risk).success).toBe(true);
    expect(riskLogItemSchema.safeParse(log).success).toBe(true);
    expect(Object.keys(planViewSchema.parse(plan)).sort()).toEqual(
      ['id', 'name', 'equipmentId', 'equipmentName', 'equipmentAssetCode', 'departmentId', 'departmentName', 'frequency', 'frequencyLabel', 'description', 'status', 'statusLabel', 'items', 'version', 'createdAt', 'updatedAt'].sort(),
    );
    expect(Object.keys(riskLogItemSchema.parse(log)).sort()).toEqual(
      ['id', 'riskId', 'riskVersion', 'action', 'actionLabel', 'fromStatus', 'fromStatusLabel', 'toStatus', 'toStatusLabel', 'operatorId', 'operatorName', 'comment', 'decidedAt'].sort(),
    );
  });
});
