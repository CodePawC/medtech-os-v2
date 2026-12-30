/**
 * inspections 页面模型单元测试（SSR 行/筛选/分页/表单/详情权限动作 VM + parseItemsText）。纯函数，不访问 DB / 网络。
 */
import { describe, it, expect } from 'vitest';
import {
  buildPagination,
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
} from '../../server/modules/inspections/page-model.js';
import { toPlanView, toRiskLogItem, toRiskView, toTaskView } from '../../server/modules/inspections/view-model.js';
import { parseItemsText } from '../../server/modules/inspections/service.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import { INSPECTION_FREQUENCIES, INSPECTION_PLAN_STATUSES, INSPECTION_RISK_SEVERITIES, INSPECTION_RISK_STATUSES, INSPECTION_TASK_STATUSES } from '../../server/modules/inspections/constants.js';
import type { PlanView, RiskLogItem, RiskView, TaskView } from '../../server/modules/inspections/schema.js';
import { planRow, planItems, taskRow, taskItems, riskRow, RISK_LOG_ROW } from './inspections-fixtures.js';

describe('inspections parseItemsText：多行文本 → 巡检项（去空行/去空白/上限校验）', () => {
  it('拆分多行、去空白空行，全部默认为必检项', () => {
    expect(parseItemsText(' 外观 \n\n 电源\r\n 运行状态 ')).toEqual([
      { label: '外观', requiredItem: true },
      { label: '电源', requiredItem: true },
      { label: '运行状态', requiredItem: true },
    ]);
  });
  it('空文本/超过 50 项/单项超过 200 字 → 400 VALIDATION_ERROR', () => {
    for (const bad of ['', '  \n \n ', Array.from({ length: 51 }, (_, i) => `项${i}`).join('\n'), 'x'.repeat(201)]) {
      let caught: unknown;
      try {
        parseItemsText(bad);
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(Error);
      expect((caught as { status?: number }).status).toBe(400);
      expect((caught as { code?: string }).code).toBe(ERROR_CODES.VALIDATION_ERROR);
    }
  });
});

describe('inspections page-model：行/筛选/分页/表单/详情权限动作 VM 纯函数', () => {
  const planView = (): PlanView => toPlanView(planRow(), planItems());
  const taskView = (overrides: Partial<TaskView> = {}): TaskView => ({ ...toTaskView(taskRow(), taskItems()), ...overrides });
  const riskView = (overrides: Partial<RiskView> = {}): RiskView => ({ ...toRiskView(riskRow(), new Date('2026-01-03T00:00:00Z')), ...overrides });

  it('buildPagination：总页数/上下页链接保留筛选参数；边界页', () => {
    const p = buildPagination('/inspections/plans', { q: 'DR', status: 'active' }, 2, 10, 25);
    expect(p).toMatchObject({ page: 2, pageSize: 10, totalPages: 3, total: 25, hasPrev: true, hasNext: true });
    expect(p.prevHref).toContain('q=DR');
    expect(p.prevHref).toContain('status=active');
    expect(p.prevHref).toContain('page=1');
    expect(p.nextHref).toContain('page=3');
    const single = buildPagination('/inspections/plans', {}, 1, 20, 0);
    expect(single).toMatchObject({ totalPages: 1, hasPrev: false, hasNext: false, prevHref: '/inspections/plans?page=1', nextHref: '/inspections/plans?page=1' });
  });

  it('巡检计划：toPlanRowVm 编辑入口按 canWrite；筛选选项含全部 + 枚举；分页路径 /inspections/plans', () => {
    const row = toPlanRowVm(planView(), true);
    expect(row).toMatchObject({
      id: 'IP-ABCDEF1234567890ABCD', name: 'DR 月度巡检计划', equipmentName: 'DR 主机', equipmentAssetCode: 'EQ-DR-001', department: '影像科',
      frequencyLabel: '每月', frequencyTone: 'muted', statusLabel: '启用', statusTone: 'ok', itemCount: 2, updatedAt: '2026-01-02 11:04',
      detailHref: '/inspections/plans/IP-ABCDEF1234567890ABCD', editHref: '/inspections/plans/IP-ABCDEF1234567890ABCD/edit',
    });
    expect(toPlanRowVm(planView(), false).editHref).toBeNull();
    expect(toPlanRowVm(toPlanView(planRow({ department_id: null, department_name: null }), []), true).department).toBe('—');

    const s = buildPlanFilterSelects({ status: 'active', frequency: 'weekly' });
    expect(s.statusOptions[0]).toEqual({ value: '', label: '全部状态', selected: false });
    expect(s.statusOptions).toHaveLength(1 + INSPECTION_PLAN_STATUSES.length);
    expect(s.statusOptions.find((o) => o.selected)).toEqual({ value: 'active', label: '启用', selected: true });
    expect(s.frequencyOptions[0]).toEqual({ value: '', label: '全部周期', selected: false });
    expect(s.frequencyOptions).toHaveLength(1 + INSPECTION_FREQUENCIES.length);
    expect(s.frequencyOptions.find((o) => o.selected)).toEqual({ value: 'weekly', label: '每周', selected: true });
    expect(buildPlanFilterSelects({}).statusOptions[0]).toMatchObject({ value: '', selected: true });
    expect(buildPlanFilterSelects({}).frequencyOptions[0]).toMatchObject({ value: '', selected: true });

    const pg = buildPlanPagination({ q: 'DR', status: 'active', page: 2, pageSize: 10, total: 25 });
    expect(pg).toMatchObject({ page: 2, totalPages: 3, hasPrev: true, hasNext: true });
    expect(pg.nextHref).toContain('/inspections/plans?');
    expect(pg.nextHref).toContain('status=active');
    expect(pg.nextHref).toContain('page=3');
  });

  it('巡检任务：toTaskRowVm；筛选选项（全部状态 + 4 状态）；分页路径 /inspections/tasks', () => {
    const row = toTaskRowVm(taskView());
    expect(row).toMatchObject({
      id: 'IT-ABCDEF1234567890ABCD', title: '影像科 DR 月度巡检', planName: 'DR 月度巡检计划', equipmentName: 'DR 主机', equipmentAssetCode: 'EQ-DR-001',
      assigneeName: 'it_engineer', dueAt: '2026-01-05 18:00', statusLabel: '待执行', statusTone: 'muted', detailHref: '/inspections/tasks/IT-ABCDEF1234567890ABCD',
    });
    expect(toTaskRowVm(taskView({ planName: '' })).planName).toBe('临时任务');
    const s = buildTaskFilterSelects({ status: 'pending' });
    expect(s.statusOptions[0]).toEqual({ value: '', label: '全部状态', selected: false });
    expect(s.statusOptions).toHaveLength(1 + INSPECTION_TASK_STATUSES.length);
    expect(s.statusOptions.find((o) => o.selected)).toEqual({ value: 'pending', label: '待执行', selected: true });
    expect(buildTaskFilterSelects({}).statusOptions[0]).toMatchObject({ value: '', selected: true });
    const pg = buildTaskPagination({ q: 'DR', status: 'pending', mine: '1', page: 1, pageSize: 20, total: 21 });
    expect(pg).toMatchObject({ page: 1, totalPages: 2, hasPrev: false, hasNext: true });
    expect(pg.nextHref).toContain('/inspections/tasks?');
    expect(pg.nextHref).toContain('mine=1');
    expect(pg.nextHref).toContain('page=2');
  });

  it('风险待办：toRiskRowVm 超期标签；筛选选项（全部 + 5 状态/4 等级）；分页路径 /inspection-risks', () => {
    expect(toRiskRowVm(riskView())).toMatchObject({
      id: 'IR-ABCDEF1234567890ABCD', title: '球管温度异常偏高', equipmentName: 'DR 主机', assigneeName: 'it_engineer', severityLabel: '高', severityTone: 'danger',
      statusLabel: '待处理', statusTone: 'danger', dueAt: '2026-01-05 18:00', overdue: false, overdueLabel: '', detailHref: '/inspection-risks/IR-ABCDEF1234567890ABCD',
    });
    expect(toRiskRowVm(riskView({ overdue: true }))).toMatchObject({ overdue: true, overdueLabel: '已超期' });
    expect(toRiskRowVm(riskView({ dueAt: null }))).toMatchObject({ dueAt: '未设置', overdueLabel: '' });
    const s = buildRiskFilterSelects({ status: 'open', severity: 'high' });
    expect(s.statusOptions[0]).toEqual({ value: '', label: '全部状态', selected: false });
    expect(s.statusOptions).toHaveLength(1 + INSPECTION_RISK_STATUSES.length);
    expect(s.statusOptions.find((o) => o.selected)).toEqual({ value: 'open', label: '待处理', selected: true });
    expect(s.severityOptions[0]).toEqual({ value: '', label: '全部等级', selected: false });
    expect(s.severityOptions).toHaveLength(1 + INSPECTION_RISK_SEVERITIES.length);
    expect(s.severityOptions.find((o) => o.selected)).toEqual({ value: 'high', label: '高', selected: true });
    const pg = buildRiskPagination({ status: 'open', severity: 'high', overdue: '1', page: 3, pageSize: 10, total: 25 });
    expect(pg).toMatchObject({ page: 3, totalPages: 3, hasPrev: true, hasNext: false });
    expect(pg.prevHref).toContain('/inspection-risks?');
    expect(pg.prevHref).toContain('overdue=1');
    expect(pg.prevHref).toContain('page=2');
  });

  it('buildPlanForm：默认首设备/启用周期/编辑回填；空设备提示与科室“不指定”选项', () => {
    const eq = [{ value: 'EQ-1', label: 'DR 主机（EQ-DR-001）' }];
    const depts = [{ value: 'DEP-1', label: '影像科' }];
    const form = buildPlanForm('create', null, 'k-1', eq, depts);
    expect(form).toMatchObject({ mode: 'create', action: '/inspections/plans', submitLabel: '创建计划', idempotencyKey: 'k-1', emptyEquipment: false, cancelHref: '/inspections/plans' });
    expect(form.title).toBe('新建巡检计划');
    expect(form.expectedVersion).toBeNull();
    expect(form.fields.find((f) => f.name === 'equipmentId')).toMatchObject({ value: 'EQ-1', required: true });
    expect(form.fields.find((f) => f.name === 'frequency')).toMatchObject({ value: 'monthly' });
    expect(form.fields.find((f) => f.name === 'itemsText')).toMatchObject({ value: '', type: 'textarea', required: true });
    expect(form.fields.find((f) => f.name === 'departmentId')?.options[0]).toMatchObject({ value: '', label: '不指定科室' });
    const pv = planView();
    const edit = buildPlanForm('edit', { ...pv, departmentId: 'DEP-1' }, 'k-2', eq, depts);
    expect(edit).toMatchObject({ mode: 'edit', title: `编辑巡检计划：${pv.name}`, action: `/inspections/plans/${pv.id}`, submitLabel: '保存修改', expectedVersion: pv.version, cancelHref: `/inspections/plans/${pv.id}` });
    expect(edit.fields.find((f) => f.name === 'name')?.value).toBe(pv.name);
    expect(edit.fields.find((f) => f.name === 'itemsText')?.value).toBe('外观与附件完整\n电源与线缆正常');
    expect(edit.fields.find((f) => f.name === 'departmentId')).toMatchObject({ value: 'DEP-1' });
    const empty = buildPlanForm('create', null, 'k-3', [], []);
    expect(empty).toMatchObject({ emptyEquipment: true });
    expect(empty.fields.find((f) => f.name === 'equipmentId')?.hint).toContain('暂无设备');
    expect(empty.fields.find((f) => f.name === 'departmentId')?.options).toHaveLength(1);
  });

  it('buildTaskForm / buildRiskForm：默认值、计划/任务预设、隐藏 taskId、空设备/人员提示', () => {
    const eq = [{ value: 'EQ-1', label: 'DR 主机' }];
    const depts = [{ value: 'DEP-1', label: '影像科' }];
    const users = [{ value: 'USR-1', label: 'it_engineer' }];
    const plans = [{ value: 'IP-1', label: '月度计划（启用）' }];
    const tf = buildTaskForm('k-t', eq, depts, users, plans, { planId: 'IP-1', equipmentId: 'EQ-1', title: '任务' });
    expect(tf).toMatchObject({ mode: 'create', action: '/inspections/tasks', idempotencyKey: 'k-t', emptyEquipment: false, emptyAssignee: false });
    expect(tf.fields.find((f) => f.name === 'planId')?.options[0]).toMatchObject({ value: '', label: '不关联计划（临时任务）' });
    expect(tf.fields.find((f) => f.name === 'planId')).toMatchObject({ value: 'IP-1' });
    expect(tf.fields.find((f) => f.name === 'itemsText')?.required).toBe(false);
    expect(buildTaskForm('k-t2', [], [], [], [], {}).emptyEquipment).toBe(true);
    expect(buildTaskForm('k-t2', [], [], [], [], {}).emptyAssignee).toBe(true);
    expect(buildTaskForm('k-t2', [], [], [], [], {}).fields.find((f) => f.name === 'planId')?.options).toHaveLength(1);

    const rf = buildRiskForm('k-r', eq, depts, users, { equipmentId: 'EQ-1', taskId: 'IT-1', title: '风险' });
    expect(rf).toMatchObject({ title: '登记风险待办', action: '/inspection-risks', idempotencyKey: 'k-r', emptyEquipment: false, emptyAssignee: false });
    expect(rf.hiddenFields).toEqual([{ name: 'taskId', value: 'IT-1' }]);
    expect(rf.fields.find((f) => f.name === 'severity')).toMatchObject({ value: 'medium' });
    expect(buildRiskForm('k-r2', [], [], [], {}).hiddenFields).toEqual([]);
    expect(buildRiskForm('k-r2', [], [], [], {}).emptyEquipment).toBe(true);
  });

  it('buildPlanDetailVm：编辑/启停/生成任务入口与只读提示按 canWrite 与状态预计算', () => {
    const active = buildPlanDetailVm(planView(), true, 'tk');
    expect(active).toMatchObject({
      canWrite: true, canEdit: true, editHref: '/inspections/plans/IP-ABCDEF1234567890ABCD/edit', canToggleStatus: true, toggleKey: 'tk',
      createTaskHref: '/inspections/tasks/new?planId=IP-ABCDEF1234567890ABCD', readOnlyNotice: null,
    });
    expect(active.toggleStatusLabel).toBe('停用计划');
    expect(active.toggleAction).toBe('inactive');
    const ro = buildPlanDetailVm(planView(), false, 'tk');
    expect(ro).toMatchObject({ canEdit: false, editHref: null, canToggleStatus: false, createTaskHref: null });
    expect(ro.readOnlyNotice).toContain('仅可查看');
    const inactive = buildPlanDetailVm({ ...planView(), status: 'inactive' }, true, 'tk');
    expect(inactive.toggleStatusLabel).toBe('启用计划');
    expect(inactive.toggleAction).toBe('active');
    expect(inactive.createTaskHref).toBeNull();
  });

  it('buildTaskDetailVm：4 状态 × canWrite 的 canStart/canComplete/canCancel 与只读/超期提示', () => {
    const keys = { startKey: 's', completeKey: 'c', cancelKey: 'x' };
    const pending = buildTaskDetailVm(taskView({ status: 'pending' }), { canWrite: true }, keys);
    expect(pending).toMatchObject({ canWrite: true, canStart: true, canComplete: false, canCancel: true, readOnlyNotice: null });
    const inProgress = buildTaskDetailVm(taskView({ status: 'in_progress', startedAt: '2026-01-02 11:04' }), { canWrite: true }, keys);
    expect(inProgress).toMatchObject({ canStart: false, canComplete: true, canCancel: true });
    const completed = buildTaskDetailVm(taskView({ status: 'completed', completedAt: '2026-01-05 18:00' }), { canWrite: true }, keys);
    expect(completed).toMatchObject({ canStart: false, canComplete: false, canCancel: false });
    expect(completed.readOnlyNotice).toContain('已完成');
    const cancelled = buildTaskDetailVm(taskView({ status: 'cancelled', cancelledAt: '2026-01-05 18:00', cancelReason: '误报' }), { canWrite: true }, keys);
    expect(cancelled).toMatchObject({ canStart: false, canComplete: false, canCancel: false });
    expect(cancelled.readOnlyNotice).toContain('已取消');
    const viewer = buildTaskDetailVm(taskView({ status: 'pending' }), { canWrite: false }, keys);
    expect(viewer).toMatchObject({ canStart: false, canComplete: false, canCancel: false });
    expect(viewer.readOnlyNotice).toContain('仅可查看');
    expect(pending.items).toHaveLength(2);
  });

  it('buildRiskDetailVm：5 状态 × (canWrite,canVerify) 动作矩阵：verify/close 仅 canVerify；只读/终态提示', () => {
    const keys = { startKey: 's', rectifyKey: 'r', verifyKey: 'v', closeKey: 'c' };
    const eng = { canWrite: true, canVerify: false };
    const adm = { canWrite: true, canVerify: true };
    const ro = { canWrite: false, canVerify: false };
    const open = buildRiskDetailVm(riskView({ status: 'open' }), eng, keys, []);
    expect(open).toMatchObject({ canStart: true, canRectify: true, canVerifyAction: false, canClose: false, readOnlyNotice: null });
    const processing = buildRiskDetailVm(riskView({ status: 'processing' }), eng, keys, []);
    expect(processing).toMatchObject({ canStart: false, canRectify: true, canVerifyAction: false, canClose: false });
    const rectified = buildRiskDetailVm(riskView({ status: 'rectified' }), eng, keys, []);
    expect(rectified).toMatchObject({ canStart: false, canRectify: false, canVerifyAction: false, canClose: false });
    expect(rectified.readOnlyNotice).toBeNull();
    expect(buildRiskDetailVm(riskView({ status: 'rectified' }), adm, keys, []).canVerifyAction).toBe(true);
    expect(buildRiskDetailVm(riskView({ status: 'rectified' }), adm, keys, []).canClose).toBe(false);
    expect(buildRiskDetailVm(riskView({ status: 'verified' }), adm, keys, []).canClose).toBe(true);
    expect(buildRiskDetailVm(riskView({ status: 'verified' }), adm, keys, []).canVerifyAction).toBe(false);
    const closed = buildRiskDetailVm(riskView({ status: 'closed' }), adm, keys, []);
    expect(closed).toMatchObject({ canStart: false, canRectify: false, canVerifyAction: false, canClose: false });
    expect(closed.readOnlyNotice).toContain('已关闭');
    const viewer = buildRiskDetailVm(riskView({ status: 'open' }), ro, keys, []);
    expect(viewer).toMatchObject({ canStart: false, canRectify: false, canVerifyAction: false, canClose: false });
    expect(viewer.readOnlyNotice).toContain('仅可查看');
    expect(viewer.readOnlyNotice).toContain('不可处理或验证');
    const log: RiskLogItem = toRiskLogItem(RISK_LOG_ROW);
    expect(buildRiskDetailVm(riskView({ status: 'open' }), adm, keys, [log]).logs).toHaveLength(1);
  });
});
