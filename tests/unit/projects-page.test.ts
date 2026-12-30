/**
 * projects page-model 单元测试：列表/监控卡片/筛选/分页/表单/详情 VM（按状态与权限预计算）。
 * 行夹具见 projects-fixture.ts。不访问 DB / 网络。
 */
import { describe, it, expect } from 'vitest';
import { toBidderView, toMilestoneView, toProjectView, toTenderView, toWeeklyReportView } from '../../server/modules/projects/view-model.js';
import {
  buildProjectFilterSelects,
  buildProjectForm,
  buildProjectPagination,
  buildProjectTabs,
  toKeyProjectCardVm,
  toProjectRowVm,
} from '../../server/modules/projects/page-model.js';
import {
  buildMilestoneEditForm,
  buildMilestoneForm,
  buildProjectDetailVm,
  buildWeeklyForm,
  toMilestoneRowVm,
  toWeeklyReportVm,
} from '../../server/modules/projects/page-model-detail.js';
import {
  buildBidderForm,
  buildTenderDetailVm,
  buildTenderFilterSelects,
  buildTenderForm,
  buildTenderPagination,
  toBidderRowVm,
  toTenderRowVm,
} from '../../server/modules/projects/page-model-tender.js';
import { TODAY, pRow, msRow, wrRow, tRow, bRow } from './projects-fixture.js';

describe('projects page-model：标签/行/卡片/筛选/分页/表单/详情 VM', () => {
  it('buildProjectTabs：三项与 active 标记', () => {
    expect(buildProjectTabs('key-projects').map((t) => [t.key, t.href, t.active])).toEqual([
      ['projects', '/projects', false],
      ['key-projects', '/key-projects', true],
      ['tenders', '/tenders', false],
    ]);
  });

  it('toProjectRowVm / toKeyProjectCardVm：编辑入口按 canWrite 与状态预计算', () => {
    const view = toProjectView(pRow(), TODAY);
    const row = toProjectRowVm(view, true);
    expect(row).toMatchObject({ budgetLabel: '¥1200000.00', progressLabel: '25%', milestoneLabel: '1/4', warningTone: 'info', hasWarning: true, detailHref: '/projects/PRJ-ABCDEF123456', editHref: '/projects/PRJ-ABCDEF123456/edit' });
    expect(toProjectRowVm(toProjectView(pRow({ status: 'cancelled', manager_name: '', department: '' }), TODAY), true)).toMatchObject({ managerName: '—', department: '—', editHref: null, statusTone: 'danger' });
    expect(toProjectRowVm(view, false).editHref).toBeNull();
    const card = toKeyProjectCardVm(toProjectView(pRow({ latest_report_week: '2026-06-22', latest_risk: 'high', latest_progress: 70 }), TODAY), false);
    expect(card).toMatchObject({ riskTone: 'danger', latestReportWeek: '2026-06-22', latestReportLabel: '最新周报 2026-06-22', monitorHref: '/projects/PRJ-ABCDEF123456', editHref: null });
    expect(toKeyProjectCardVm(view, true)).toMatchObject({ latestReportWeek: '—', latestReportLabel: '尚无周报' });
  });

  it('buildProjectPagination / buildProjectFilterSelects：保留筛选参数', () => {
    const p = buildProjectPagination({ q: '影像', projectType: 'equipment', status: 'in_progress', isKeyProject: true, basePath: '/projects', page: 2, pageSize: 10, total: 25 });
    expect(p).toMatchObject({ page: 2, pageSize: 10, totalPages: 3, total: 25, hasPrev: true, hasNext: true });
    expect(p.prevHref).toContain('isKeyProject=true');
    expect(p.prevHref).toContain('page=1');
    expect(p.nextHref).toContain('page=3');
    expect(buildProjectPagination({ basePath: '/key-projects', page: 1, pageSize: 20, total: 0 })).toMatchObject({ totalPages: 1, hasPrev: false, hasNext: false });
    const s = buildProjectFilterSelects({ projectType: 'equipment', status: 'paused', isKeyProject: false });
    expect(s.typeOptions.find((o) => o.selected)?.value).toBe('equipment');
    expect(s.statusOptions.find((o) => o.selected)?.value).toBe('paused');
    expect(s.keyOptions.find((o) => o.selected)?.value).toBe('false');
    expect(buildProjectFilterSelects({}).keyOptions[0]).toMatchObject({ value: '', selected: true });
  });

  it('buildProjectForm：新建含初始状态与设备选项；编辑回填 expectedVersion 且无 status 字段', () => {
    const create = buildProjectForm('create', null, 'key-1', [{ value: 'EQ-00000001', label: 'EQ-00000001 · DR 主机' }]);
    expect(create).toMatchObject({ mode: 'create', title: '新建项目', action: '/projects', expectedVersion: null, idempotencyKey: 'key-1', submitLabel: '创建项目', cancelHref: '/projects' });
    expect(create.fields.map((f) => f.name)).toEqual(['code', 'name', 'projectType', 'budget', 'managerName', 'department', 'status', 'isKeyProject', 'equipmentId', 'approvalId', 'startDate', 'endDate', 'description']);
    const f = Object.fromEntries(create.fields.map((x) => [x.name, x]));
    expect(f.code).toMatchObject({ type: 'text', required: true, maxLength: 32, value: '' });
    expect(f.isKeyProject?.options.find((o) => o.selected)?.value).toBe('false');
    expect(f.equipmentId?.options.map((o) => o.value)).toEqual(['', 'EQ-00000001']);
    const edit = buildProjectForm('edit', toProjectView(pRow({ is_key_project: false, equipment_id: 'EQ-00000001', start_date: '2026-01-01', end_date: '2026-12-31' }), TODAY), 'key-2', [{ value: 'EQ-00000001', label: 'EQ-00000001 · DR 主机' }]);
    const ef = Object.fromEntries(edit.fields.map((x) => [x.name, x]));
    expect(edit).toMatchObject({ mode: 'edit', action: '/projects/PRJ-ABCDEF123456', expectedVersion: 2, cancelHref: '/projects/PRJ-ABCDEF123456' });
    expect(ef.status).toBeUndefined();
    expect(ef.budget?.value).toBe('1200000.00');
    expect(ef.equipmentId?.options.find((o) => o.selected)?.value).toBe('EQ-00000001');
    expect(ef.isKeyProject?.options.find((o) => o.selected)?.value).toBe('false');
  });

  it('buildProjectDetailVm：按权限与状态预计算状态动作、只读提示、里程碑/周报入口', () => {
    const keys = { statusKeys: { start: 'sk' }, milestoneEditKeys: { 'MS-ABCDEF123456': 'mk' }, milestoneCreateKey: 'mck', weeklyCreateKey: 'wck', today: TODAY };
    const m = toMilestoneView(msRow({ due_date: '2026-05-01', status: 'in_progress' }), TODAY);
    const r = toWeeklyReportView(wrRow());
    const planning = buildProjectDetailVm(toProjectView(pRow({ status: 'planning', is_key_project: false }), TODAY), [m], [r], true, keys);
    expect(planning.statusActions.map((a) => [a.action, a.key])).toEqual([['start', 'sk'], ['cancel', '']]);
    expect(planning).toMatchObject({ canWrite: true, canEdit: true, isKey: false, canAddMilestone: true, canAddWeekly: false, readOnlyNotice: null, editHref: '/projects/PRJ-ABCDEF123456/edit' });
    expect(planning.milestones[0]).toMatchObject({ statusTone: 'info', progressLabel: '50%', dueDateLabel: '2026-05-01', overdueLabel: '已逾期', editKey: 'mk' });
    expect(planning.reports[0]).toMatchObject({ riskTone: 'warn', progressLabel: '60%' });
    const inProgress = buildProjectDetailVm(toProjectView(pRow(), TODAY), [], [], true, keys);
    expect(inProgress.statusActions.map((a) => a.action)).toEqual(['pause', 'complete', 'cancel']);
    expect(inProgress).toMatchObject({ canAddWeekly: true, milestoneForm: { mode: 'create', action: '/projects/PRJ-ABCDEF123456/milestones', expectedVersion: null, idempotencyKey: 'mck' }, weeklyForm: { action: '/projects/PRJ-ABCDEF123456/weekly-reports', idempotencyKey: 'wck' } });
    expect(buildProjectDetailVm(toProjectView(pRow({ status: 'paused' }), TODAY), [], [], true, keys).statusActions.map((a) => a.action)).toEqual(['resume', 'cancel']);
    const completed = buildProjectDetailVm(toProjectView(pRow({ status: 'completed' }), TODAY), [], [], true, keys);
    expect(completed.statusActions).toEqual([]);
    expect(completed.readOnlyNotice).toContain('项目已完成');
    expect(completed.canAddMilestone).toBe(false);
    const cancelled = buildProjectDetailVm(toProjectView(pRow({ status: 'cancelled' }), TODAY), [], [], true, keys);
    expect(cancelled).toMatchObject({ canEdit: false, editHref: null, readOnlyNotice: '项目已取消，资料只读。' });
    expect(buildProjectDetailVm(toProjectView(pRow(), TODAY), [], [], false, keys)).toMatchObject({ canWrite: false, statusActions: [], canAddMilestone: false, canAddWeekly: false });
  });

  it('buildMilestoneForm / buildMilestoneEditForm / buildWeeklyForm / toMilestoneRowVm / toWeeklyReportVm', () => {
    const create = buildMilestoneForm('create', null, 'k1', 'PRJ-ABCDEF123456');
    expect(create).toMatchObject({ mode: 'create', action: '/projects/PRJ-ABCDEF123456/milestones', expectedVersion: null, submitLabel: '新增里程碑' });
    expect(create.fields.map((f) => f.name)).toEqual(['title', 'dueDate', 'status', 'progress', 'note']);
    const m = toMilestoneView(msRow({ progress: 40 }), TODAY);
    const edit = buildMilestoneEditForm(m, 'PRJ-ABCDEF123456', 'k2');
    expect(edit).toMatchObject({ mode: 'edit', action: '/projects/PRJ-ABCDEF123456/milestones/MS-ABCDEF123456', expectedVersion: 1, title: '编辑里程碑：设备到货验收' });
    expect(edit.fields.find((f) => f.name === 'progress')?.value).toBe('40');
    const wf = buildWeeklyForm('wk', 'PRJ-ABCDEF123456', 67, TODAY);
    expect(wf).toMatchObject({ action: '/projects/PRJ-ABCDEF123456/weekly-reports', idempotencyKey: 'wk' });
    expect(wf.fields.map((f) => [f.name, f.value])).toEqual([['weekStart', TODAY], ['progress', '67'], ['riskLevel', 'low'], ['summary', ''], ['issues', ''], ['nextPlan', '']]);
    expect(toMilestoneRowVm(toMilestoneView(msRow({ status: 'done', progress: 100, due_date: null }), TODAY), { editKey: 'e' })).toMatchObject({ statusTone: 'ok', progressLabel: '100%', dueDateLabel: '—', overdueLabel: '', editKey: 'e' });
    expect(toWeeklyReportVm(toWeeklyReportView(wrRow({ risk_level: 'low' })))).toMatchObject({ riskTone: 'ok', progressLabel: '60%' });
  });
});

describe('tenders page-model：行/筛选/分页/表单/详情 VM', () => {
  it('toTenderRowVm / buildTenderFilterSelects / buildTenderPagination', () => {
    const v = toTenderView(tRow({ project_name: '影像设备更新项目', bidder_count: 2, bid_deadline: '2026-07-01' }));
    expect(toTenderRowVm(v, true)).toMatchObject({ projectName: '影像设备更新项目', budgetLabel: '¥900000.00', deadlineLabel: '2026-07-01', bidderCountLabel: '2 家', awardLabel: '—', hasAward: false, detailHref: '/tenders/TND-ABCDEF123456', editHref: '/tenders/TND-ABCDEF123456/edit' });
    expect(toTenderRowVm(toTenderView(tRow({ status: 'awarded', award_winner_name: '某公司', award_amount: '880000.00' })), true)).toMatchObject({ awardLabel: '某公司 · ¥880000.00', hasAward: true, editHref: null, statusTone: 'ok' });
    expect(toTenderRowVm(v, false).editHref).toBeNull();
    expect(toTenderRowVm(toTenderView(tRow({ status: 'failed' })), true).editHref).toBeNull();
    expect(toTenderRowVm(toTenderView(tRow({ status: 'cancelled' })), true).editHref).toBeNull();
    const s = buildTenderFilterSelects({ method: 'invited', status: 'opening' });
    expect(s.methodOptions.find((o) => o.selected)?.value).toBe('invited');
    expect(s.statusOptions.find((o) => o.selected)?.value).toBe('opening');
    const p = buildTenderPagination({ q: '招标', method: 'open', status: 'planned', projectId: 'PRJ-ABCDEF123456', page: 1, pageSize: 10, total: 15 });
    expect(p).toMatchObject({ totalPages: 2, hasPrev: false, hasNext: true });
    expect(p.nextHref).toContain('method=open');
    expect(p.nextHref).toContain('projectId=PRJ-ABCDEF123456');
    expect(p.nextHref).toContain('page=2');
  });

  it('buildTenderForm / buildBidderForm / toBidderRowVm', () => {
    const create = buildTenderForm('create', null, 'k1', [{ value: 'PRJ-ABCDEF123456', label: 'PRJ-2026-001 · 影像设备更新项目' }]);
    expect(create).toMatchObject({ mode: 'create', action: '/tenders', expectedVersion: null });
    expect(create.fields.map((f) => f.name)).toEqual(['code', 'title', 'projectId', 'method', 'budget', 'announcementDate', 'bidDeadline', 'bidOpeningDate', 'description']);
    expect(create.fields.find((f) => f.name === 'projectId')?.options.map((o) => o.value)).toEqual(['', 'PRJ-ABCDEF123456']);
    const edit = buildTenderForm('edit', toTenderView(tRow({ project_id: 'PRJ-ABCDEF123456', method: 'invited' })), 'k2', [{ value: 'PRJ-ABCDEF123456', label: 'PRJ-2026-001 · 影像设备更新项目' }]);
    expect(edit).toMatchObject({ mode: 'edit', action: '/tenders/TND-ABCDEF123456', expectedVersion: 1, cancelHref: '/tenders/TND-ABCDEF123456' });
    expect(edit.fields.find((f) => f.name === 'projectId')?.options.find((o) => o.selected)?.value).toBe('PRJ-ABCDEF123456');
    const bf = buildBidderForm('bk', 'TND-ABCDEF123456');
    expect(bf).toMatchObject({ mode: 'create', action: '/tenders/TND-ABCDEF123456/bidders', expectedVersion: null, idempotencyKey: 'bk' });
    expect(bf.fields.map((f) => f.name)).toEqual(['supplierName', 'quoteAmount', 'contactName', 'contactPhone', 'bidStatus', 'score', 'remark']);
    const br = toBidderRowVm(toBidderView(bRow({ score: '88.50' })), { editKey: 'ek' });
    expect(br).toMatchObject({ bidStatusTone: 'info', quoteLabel: '¥880000.00', scoreLabel: '88.50', editKey: 'ek' });
    expect(toBidderRowVm(toBidderView(bRow()), { editKey: 'e' }).scoreLabel).toBe('—');
  });

  it('buildTenderDetailVm：按状态与权限预计算流程动作、定标表单与终态只读', () => {
    const keys = { actionKeys: { announce: 'ak', open_bids: 'ok', evaluate: 'ek', award: 'awk', fail: 'fk', cancel: 'ck' }, bidderEditKeys: { 'BD-ABCDEF123456': 'bk' }, bidderCreateKey: 'bck', today: TODAY };
    const planned = buildTenderDetailVm(toTenderView(tRow({ status: 'planned' })), [toBidderView(bRow())], true, keys);
    expect(planned.actions.map((a) => a.action)).toEqual(['announce', 'cancel']);
    expect(planned.awardAction).toBeNull();
    expect(planned).toMatchObject({ canWrite: true, canEdit: true, editHref: '/tenders/TND-ABCDEF123456/edit', readOnlyNotice: null, canAddBidder: true, awardKey: '' });
    expect(planned.bidders[0]).toMatchObject({ editKey: 'bk' });
    expect(planned.bidderForm.action).toBe('/tenders/TND-ABCDEF123456/bidders');
    expect(buildTenderDetailVm(toTenderView(tRow({ status: 'announced' })), [], true, keys).actions.map((a) => a.action)).toEqual(['open_bids', 'fail', 'cancel']);
    expect(buildTenderDetailVm(toTenderView(tRow({ status: 'opening' })), [], true, keys).actions.map((a) => a.action)).toEqual(['evaluate', 'fail', 'cancel']);
    const evaluating = buildTenderDetailVm(toTenderView(tRow({ status: 'evaluating', bidder_count: 2 })), [], true, keys);
    expect(evaluating.actions.map((a) => a.action)).toEqual(['fail', 'cancel']);
    expect(evaluating.awardAction).toMatchObject({ action: 'award', key: 'awk', needsAward: true, label: '定标' });
    expect(evaluating.awardKey).toBe('awk');
    const awarded = buildTenderDetailVm(toTenderView(tRow({ status: 'awarded', award_winner_name: '某公司', award_amount: '880000.00' })), [], true, keys);
    expect(awarded).toMatchObject({ actions: [], awardAction: null, canEdit: false, editHref: null, canAddBidder: false, awardAmountLabel: '¥880000.00', readOnlyNotice: '招标项目已结束，资料只读。' });
    expect(buildTenderDetailVm(toTenderView(tRow({ status: 'failed' })), [], true, keys).readOnlyNotice).toContain('只读');
    expect(buildTenderDetailVm(toTenderView(tRow({ status: 'cancelled' })), [], true, keys).readOnlyNotice).toContain('只读');
    expect(buildTenderDetailVm(toTenderView(tRow({ status: 'evaluating' })), [], false, keys)).toMatchObject({ actions: [], awardAction: null, canWrite: false, canAddBidder: false });
  });
});
