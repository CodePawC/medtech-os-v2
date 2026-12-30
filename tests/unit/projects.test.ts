/**
 * projects 纯函数单元测试：zod 契约（项目/里程碑/周报/招标/投标人）与 view-model 派生数据（含进度与预警边界）。
 * page-model 见 projects-page.test.ts；行夹具见 projects-fixture.ts。不访问 DB / 网络。
 */
import { describe, it, expect } from 'vitest';
import {
  BID_STATUSES,
  BID_STATUS_LABELS,
  MILESTONE_STATUSES,
  MILESTONE_STATUS_LABELS,
  PROJECT_COMMANDS,
  PROJECT_ERROR_CODES,
  PROJECT_STATUS_ACTIONS,
  PROJECT_STATUS_ACTION_LABELS,
  PROJECT_STATUSES,
  PROJECT_STATUS_LABELS,
  PROJECT_TYPES,
  PROJECT_TYPE_LABELS,
  RISK_LEVELS,
  RISK_LEVEL_LABELS,
  TENDER_ACTIONS,
  TENDER_ACTION_LABELS,
  TENDER_COMMANDS,
  TENDER_METHODS,
  TENDER_METHOD_LABELS,
  TENDER_STATUSES,
  TENDER_STATUS_LABELS,
  WARNING_LEVELS,
  WARNING_LEVEL_LABELS,
} from '../../server/modules/projects/constants.js';
import {
  DATE_RE,
  MONEY_RE,
  codeSchema,
  dateSchema,
  dropEmptyStrings,
  emptyQuerySchema,
  formBool,
  idRefSchema,
  moneyDefaultZero,
  moneySchema,
  optionalDate,
  optionalIdRef,
  optionalMoney,
} from '../../server/modules/projects/schema-common.js';
import {
  createMilestoneBodySchema,
  createProjectBodySchema,
  createWeeklyReportBodySchema,
  keyProjectPageQuerySchema,
  listKeyProjectsQuerySchema,
  listProjectsQuerySchema,
  milestoneFormSchema,
  milestoneParamSchema,
  projectFormSchema,
  projectIdParamSchema,
  projectListPageQuerySchema,
  projectStatusBodySchema,
  projectStatusFormSchema,
  updateMilestoneBodySchema,
  updateProjectBodySchema,
  weeklyReportFormSchema,
} from '../../server/modules/projects/schema.js';
import {
  bidderFormSchema,
  bidderParamSchema,
  bidderViewSchema,
  createBidderBodySchema,
  createTenderBodySchema,
  listTendersQuerySchema,
  tenderActionBodySchema,
  tenderActionFormSchema,
  tenderFormSchema,
  tenderIdParamSchema,
  tenderListPageQuerySchema,
  tenderViewSchema,
  updateBidderBodySchema,
  updateTenderBodySchema,
} from '../../server/modules/projects/schema-tender.js';
import {
  bidStatusTone,
  computeProjectProgress,
  computeProjectWarning,
  formatDateTime,
  milestoneStatusTone,
  projectStatusTone,
  riskTone,
  shanghaiToday,
  tenderStatusTone,
  toBidderView,
  toMilestoneView,
  toProjectView,
  toTenderView,
  toWeeklyReportView,
  warningTone,
} from '../../server/modules/projects/view-model.js';
import { CREATED, TODAY, pRow, msRow, wrRow, tRow, bRow } from './projects-fixture.js';

describe('projects 常量：枚举中文标签与命令名完整', () => {
  it('每个枚举值都有非空中文标签；错误码登记到 shared/errors', () => {
    for (const v of PROJECT_TYPES) expect(PROJECT_TYPE_LABELS[v]).toBeTruthy();
    for (const v of PROJECT_STATUSES) expect(PROJECT_STATUS_LABELS[v]).toBeTruthy();
    for (const v of PROJECT_STATUS_ACTIONS) expect(PROJECT_STATUS_ACTION_LABELS[v]).toBeTruthy();
    for (const v of MILESTONE_STATUSES) expect(MILESTONE_STATUS_LABELS[v]).toBeTruthy();
    for (const v of RISK_LEVELS) expect(RISK_LEVEL_LABELS[v]).toBeTruthy();
    for (const v of WARNING_LEVELS) expect(WARNING_LEVEL_LABELS[v]).toBeTruthy();
    for (const v of TENDER_METHODS) expect(TENDER_METHOD_LABELS[v]).toBeTruthy();
    for (const v of TENDER_STATUSES) expect(TENDER_STATUS_LABELS[v]).toBeTruthy();
    for (const v of TENDER_ACTIONS) expect(TENDER_ACTION_LABELS[v]).toBeTruthy();
    for (const v of BID_STATUSES) expect(BID_STATUS_LABELS[v]).toBeTruthy();
    expect(PROJECT_COMMANDS.CREATE).toBe('projects.create');
    expect(TENDER_COMMANDS.ACTION).toBe('tenders.action');
    expect(PROJECT_ERROR_CODES.PROJECT_NOT_FOUND).toBe('PROJECT_NOT_FOUND');
    expect(PROJECT_ERROR_CODES.TENDER_BIDDER_NOT_FOUND).toBe('TENDER_BIDDER_NOT_FOUND');
  });
});

describe('schema-common：金额/日期/编号/布尔公共规则', () => {
  it('金额字符串：最多 12 位整数 + 2 位小数，拒绝负数/科学计数/空串', () => {
    expect(MONEY_RE.test('0')).toBe(true);
    expect(MONEY_RE.test('1200000.50')).toBe(true);
    expect(MONEY_RE.test('-1')).toBe(false);
    expect(MONEY_RE.test('1e3')).toBe(false);
    expect(MONEY_RE.test('1.234')).toBe(false);
    expect(MONEY_RE.test('')).toBe(false);
    expect(moneySchema.parse(' 88.00 ')).toBe('88.00');
    expect(moneySchema.safeParse('1.234').success).toBe(false);
    expect(optionalMoney.parse(undefined)).toBeNull();
    expect(optionalMoney.parse('')).toBeNull();
    expect(optionalMoney.parse('12.5')).toBe('12.5');
    expect(moneyDefaultZero.parse(undefined)).toBe('0');
    expect(moneyDefaultZero.parse('')).toBe('0');
    expect(moneyDefaultZero.parse('9.99')).toBe('9.99');
  });

  it('日期 YYYY-MM-DD 且为真实日历日期；空值归一化为 null', () => {
    expect(DATE_RE.test('2026-02-28')).toBe(true);
    expect(dateSchema.parse('2026-02-28')).toBe('2026-02-28');
    expect(dateSchema.safeParse('2026-02-30').success).toBe(false);
    expect(dateSchema.safeParse('2026-13-01').success).toBe(false);
    expect(dateSchema.safeParse('2026/01/01').success).toBe(false);
    expect(optionalDate.parse(undefined)).toBeNull();
    expect(optionalDate.parse('')).toBeNull();
    expect(optionalDate.parse('2026-03-01')).toBe('2026-03-01');
  });

  it('编号 ID 前缀/长度校验；codeSchema；dropEmptyStrings；formBool', () => {
    expect(idRefSchema('PRJ').parse('PRJ-ABCDEF123456')).toBe('PRJ-ABCDEF123456');
    expect(idRefSchema('PRJ').safeParse('TND-ABCDEF123456').success).toBe(false);
    expect(idRefSchema('PRJ').safeParse('PRJ-12345').success).toBe(false);
    expect(optionalIdRef('EQ').parse('')).toBeNull();
    expect(optionalIdRef('EQ').parse(undefined)).toBeNull();
    expect(optionalIdRef('EQ').parse('EQ-00000001')).toBe('EQ-00000001');
    expect(codeSchema.safeParse('A1').success).toBe(true);
    expect(codeSchema.safeParse('A').success).toBe(false);
    expect(codeSchema.safeParse('-BAD').success).toBe(false);
    expect(codeSchema.safeParse('x'.repeat(33)).success).toBe(false);
    expect(dropEmptyStrings({ a: '', b: '1', c: '' })).toEqual({ b: '1' });
    expect(dropEmptyStrings(null)).toBeNull();
    expect(formBool.parse('on')).toBe(true);
    expect(formBool.parse('true')).toBe(true);
    expect(formBool.parse('false')).toBe(false);
    expect(emptyQuerySchema.safeParse({ x: '1' }).success).toBe(false);
  });
});

describe('projects schema：查询/参数/请求体/SSR 表单', () => {
  it('列表查询：默认 page=1/pageSize=20；枚举与范围校验；未知字段拒绝', () => {
    expect(listProjectsQuerySchema.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(listProjectsQuerySchema.parse({ q: ' 影像 ', projectType: 'equipment', status: 'in_progress', isKeyProject: 'true', page: '2', pageSize: '10' })).toMatchObject({ q: '影像', projectType: 'equipment', status: 'in_progress', isKeyProject: 'true', page: 2, pageSize: 10 });
    expect(listProjectsQuerySchema.safeParse({ projectType: 'bad' }).success).toBe(false);
    expect(listProjectsQuerySchema.safeParse({ status: 'bad' }).success).toBe(false);
    expect(listProjectsQuerySchema.safeParse({ isKeyProject: 'yes' }).success).toBe(false);
    expect(listProjectsQuerySchema.safeParse({ page: 0 }).success).toBe(false);
    expect(listProjectsQuerySchema.safeParse({ pageSize: 101 }).success).toBe(false);
    expect(listProjectsQuerySchema.safeParse({ extra: '1' }).success).toBe(false);
    expect(listKeyProjectsQuerySchema.parse({ status: 'in_progress' })).toEqual({ status: 'in_progress', page: 1, pageSize: 20 });
    expect(listKeyProjectsQuerySchema.safeParse({ isKeyProject: 'true' }).success).toBe(false);
  });

  it('参数校验：PRJ-/MS-/TND-/BD- 前缀与 strict', () => {
    expect(projectIdParamSchema.parse({ id: 'PRJ-ABCDEF123456' })).toEqual({ id: 'PRJ-ABCDEF123456' });
    expect(projectIdParamSchema.safeParse({ id: 'PRJ-1' }).success).toBe(false);
    expect(milestoneParamSchema.parse({ id: 'PRJ-ABCDEF123456', milestoneId: 'MS-ABCDEF123456' })).toEqual({ id: 'PRJ-ABCDEF123456', milestoneId: 'MS-ABCDEF123456' });
    expect(milestoneParamSchema.safeParse({ id: 'PRJ-ABCDEF123456', milestoneId: 'BD-ABCDEF123456' }).success).toBe(false);
    expect(tenderIdParamSchema.safeParse({ id: 'TND-ABCDEF123456' }).success).toBe(true);
    expect(bidderParamSchema.safeParse({ id: 'TND-ABCDEF123456', bidderId: 'BD-ABCDEF123456' }).success).toBe(true);
    expect(bidderParamSchema.safeParse({ id: 'TND-ABCDEF123456', bidderId: 'TND-ABCDEF123456' }).success).toBe(false);
  });

  it('createProjectBodySchema：默认值、日期先后、设备/审批单可选引用、未知字段拒绝', () => {
    const parsed = createProjectBodySchema.parse({ code: 'PRJ-2026-001', name: '  项目  ' });
    expect(parsed).toMatchObject({ name: '项目', projectType: 'equipment', budget: '0', managerName: '', department: '', status: 'planning', isKeyProject: false, equipmentId: null, approvalId: null, startDate: null, endDate: null, description: '' });
    expect(createProjectBodySchema.parse({ code: 'P-01', name: 'x', equipmentId: '', approvalId: '', budget: '' }).budget).toBe('0');
    expect(createProjectBodySchema.safeParse({ code: 'P-01', name: 'x', equipmentId: 'EQ-00000001' }).success).toBe(true);
    expect(createProjectBodySchema.safeParse({ code: 'P-01', name: 'x', equipmentId: 'PRJ-00000001' }).success).toBe(false);
    expect(createProjectBodySchema.safeParse({ code: 'P-01', name: 'x', approvalId: 'NOPE-00000001' }).success).toBe(false);
    const bad = createProjectBodySchema.safeParse({ code: 'P-01', name: 'x', startDate: '2026-05-01', endDate: '2026-04-01' });
    expect(bad.success).toBe(false);
    if (!bad.success) expect(bad.error.issues[0]?.path).toEqual(['endDate']);
    expect(createProjectBodySchema.safeParse({ code: 'P-01', name: '' }).success).toBe(false);
    expect(createProjectBodySchema.safeParse({ code: 'P-01', name: 'x', budget: '1.234' }).success).toBe(false);
    expect(createProjectBodySchema.safeParse({ code: 'P-01', name: 'x', extra: 1 }).success).toBe(false);
  });

  it('updateProjectBodySchema / projectStatusBodySchema：expectedVersion 必填', () => {
    expect(updateProjectBodySchema.safeParse({ code: 'P-01', name: 'x' }).success).toBe(false);
    expect(updateProjectBodySchema.parse({ code: 'P-01', name: 'x', expectedVersion: '3' }).expectedVersion).toBe(3);
    expect(updateProjectBodySchema.safeParse({ code: 'P-01', name: 'x', expectedVersion: 0 }).success).toBe(false);
    expect(projectStatusBodySchema.parse({ action: 'start', expectedVersion: 1 })).toEqual({ action: 'start', expectedVersion: 1, comment: '' });
    expect(projectStatusBodySchema.safeParse({ action: 'nope', expectedVersion: 1 }).success).toBe(false);
    expect(projectStatusBodySchema.safeParse({ action: 'start', expectedVersion: 1, extra: 1 }).success).toBe(false);
  });

  it('里程碑/周报请求体：进度 0..100；周报 weekStart 必填真实日期', () => {
    expect(createMilestoneBodySchema.parse({ title: ' 到货 ' })).toMatchObject({ title: '到货', dueDate: null, status: 'pending', progress: 0, note: '' });
    expect(createMilestoneBodySchema.safeParse({ title: 'x', progress: 101 }).success).toBe(false);
    expect(createMilestoneBodySchema.safeParse({ title: 'x', progress: -1 }).success).toBe(false);
    expect(updateMilestoneBodySchema.safeParse({ title: 'x' }).success).toBe(false);
    expect(updateMilestoneBodySchema.parse({ title: 'x', expectedVersion: 2, status: 'done', progress: 30 }).progress).toBe(30);
    const wr = createWeeklyReportBodySchema.parse({ weekStart: '2026-06-22', progress: 60, summary: ' 总结 ' });
    expect(wr).toMatchObject({ weekStart: '2026-06-22', progress: 60, riskLevel: 'low', summary: '总结', issues: '', nextPlan: '' });
    expect(createWeeklyReportBodySchema.safeParse({ weekStart: '2026-06-22', progress: 60, summary: 'x', riskLevel: 'extreme' }).success).toBe(false);
    expect(createWeeklyReportBodySchema.safeParse({ weekStart: '2026-02-30', progress: 60, summary: 'x' }).success).toBe(false);
    expect(createWeeklyReportBodySchema.safeParse({ weekStart: '2026-06-22', progress: 60, summary: '' }).success).toBe(false);
  });

  it('SSR 页面查询：空串丢弃后使用默认值；非法参数拒绝', () => {
    expect(projectListPageQuerySchema.parse({ q: '', projectType: '', status: '', isKeyProject: '', page: '', pageSize: '' })).toEqual({ page: 1, pageSize: 20 });
    expect(projectListPageQuerySchema.parse({ isKeyProject: 'false', page: '2' })).toMatchObject({ isKeyProject: 'false', page: 2 });
    expect(projectListPageQuerySchema.safeParse({ status: 'bogus' }).success).toBe(false);
    expect(keyProjectPageQuerySchema.parse({ q: '', status: '', projectType: '' })).toEqual({ page: 1, pageSize: 20 });
    expect(keyProjectPageQuerySchema.safeParse({ extra: 'x' }).success).toBe(false);
    expect(tenderListPageQuerySchema.parse({ q: '', method: '', status: '', projectId: '' })).toEqual({ page: 1, pageSize: 20 });
  });

  it('SSR 表单 schema：布尔预处理、expectedVersion/_idempotencyKey 可选、日期先后校验', () => {
    const base = { code: 'P-01', name: '项目', projectType: 'equipment', budget: '10.00', managerName: '', department: '', status: 'planning', equipmentId: '', approvalId: '', startDate: '', endDate: '', description: '' };
    expect(projectFormSchema.parse({ ...base, isKeyProject: 'on' })).toMatchObject({ isKeyProject: true, budget: '10.00', equipmentId: null, approvalId: null, startDate: null, endDate: null });
    expect(projectFormSchema.parse({ ...base, isKeyProject: '' }).isKeyProject).toBe(false);
    const edit = projectFormSchema.parse({ ...base, isKeyProject: 'false', expectedVersion: '4', _idempotencyKey: 'k-1' });
    expect(edit.expectedVersion).toBe(4);
    expect(edit._idempotencyKey).toBe('k-1');
    expect(projectFormSchema.safeParse({ ...base, isKeyProject: 'false', startDate: '2026-05-01', endDate: '2026-04-01' }).success).toBe(false);
    expect(projectFormSchema.safeParse({ ...base, isKeyProject: 'false', extra: 'x' }).success).toBe(false);
    expect(projectStatusFormSchema.parse({ action: 'cancel', expectedVersion: '2', _idempotencyKey: 'k' })).toEqual({ action: 'cancel', expectedVersion: 2, comment: '', _idempotencyKey: 'k' });
    expect(projectStatusFormSchema.safeParse({ action: 'start' }).success).toBe(false);
    expect(milestoneFormSchema.parse({ title: '里程碑' })).toMatchObject({ dueDate: null, status: 'pending', progress: 0 });
    expect(milestoneFormSchema.safeParse({ title: 'x', progress: 101 }).success).toBe(false);
    expect(weeklyReportFormSchema.parse({ weekStart: '2026-06-22', progress: '50', summary: '总结' })).toMatchObject({ progress: 50, riskLevel: 'low' });
    expect(weeklyReportFormSchema.safeParse({ weekStart: '2026-06-22', progress: 50, summary: '' }).success).toBe(false);
  });

  it('tenders schema：招标/投标人请求体与视图字段完整', () => {
    expect(createTenderBodySchema.parse({ code: 'TND-01', title: '招标' })).toMatchObject({ projectId: null, method: 'open', budget: '0', announcementDate: null, bidDeadline: null, bidOpeningDate: null, description: '' });
    expect(createTenderBodySchema.safeParse({ code: 'TND-01', title: '招标', announcementDate: '2026-05-10', bidDeadline: '2026-05-01' }).success).toBe(false);
    expect(createTenderBodySchema.safeParse({ code: 'TND-01', title: '招标', bidDeadline: '2026-05-10', bidOpeningDate: '2026-05-01' }).success).toBe(false);
    expect(createTenderBodySchema.safeParse({ code: 'TND-01', title: '招标', projectId: 'EQ-00000001' }).success).toBe(false);
    expect(updateTenderBodySchema.safeParse({ code: 'TND-01', title: '招标' }).success).toBe(false);
    expect(tenderActionBodySchema.parse({ action: 'award', expectedVersion: 3, awardWinnerName: ' 某公司 ', awardAmount: '880000.00' })).toMatchObject({ awardWinnerName: '某公司', awardAmount: '880000.00', awardDate: null, resultNote: '' });
    expect(tenderActionBodySchema.parse({ action: 'cancel', expectedVersion: 1 }).awardAmount).toBeNull();
    expect(tenderActionBodySchema.safeParse({ action: 'award', expectedVersion: 1, awardAmount: '1.234' }).success).toBe(false);
    expect(tenderActionBodySchema.safeParse({ action: 'nope', expectedVersion: 1 }).success).toBe(false);
    const bidder = createBidderBodySchema.parse({ supplierName: ' 某供应商 ', quoteAmount: '880000.00' });
    expect(bidder).toMatchObject({ supplierName: '某供应商', quoteAmount: '880000.00', contactName: '', contactPhone: '', bidStatus: 'submitted', score: null, remark: '' });
    expect(createBidderBodySchema.parse({ supplierName: 'A', quoteAmount: '1', score: '' }).score).toBeNull();
    expect(createBidderBodySchema.safeParse({ supplierName: 'A', quoteAmount: '1', score: '100.01' }).success).toBe(false);
    expect(createBidderBodySchema.safeParse({ supplierName: 'A', quoteAmount: '1', score: 'abc' }).success).toBe(false);
    expect(createBidderBodySchema.safeParse({ supplierName: '', quoteAmount: '1' }).success).toBe(false);
    expect(createBidderBodySchema.safeParse({ supplierName: 'A', quoteAmount: '-1' }).success).toBe(false);
    expect(updateBidderBodySchema.safeParse({ supplierName: 'A', quoteAmount: '1' }).success).toBe(false);
    expect(updateBidderBodySchema.parse({ supplierName: 'A', quoteAmount: '1', expectedVersion: '2' }).expectedVersion).toBe(2);
    expect(listTendersQuerySchema.parse({ method: 'open', projectId: 'PRJ-ABCDEF123456' })).toMatchObject({ method: 'open', projectId: 'PRJ-ABCDEF123456', page: 1, pageSize: 20 });
    expect(listTendersQuerySchema.safeParse({ method: 'bad' }).success).toBe(false);
    expect(listTendersQuerySchema.safeParse({ projectId: 'TND-ABCDEF123456' }).success).toBe(false);
    expect(tenderFormSchema.parse({ code: 'TND-01', title: '招标', projectId: '', method: 'open', budget: '0', announcementDate: '', bidDeadline: '', bidOpeningDate: '', description: '', expectedVersion: '2', _idempotencyKey: 'k' })).toMatchObject({ projectId: null, expectedVersion: 2, _idempotencyKey: 'k' });
    expect(tenderFormSchema.safeParse({ code: 'TND-01', title: '招标', method: 'open', budget: '0', bidDeadline: '2026-05-01', bidOpeningDate: '2026-04-01' }).success).toBe(false);
    expect(tenderActionFormSchema.parse({ action: 'award', expectedVersion: '2', awardWinnerName: '某公司', awardAmount: '', awardDate: '', resultNote: '', _idempotencyKey: 'k' })).toMatchObject({ expectedVersion: 2, awardAmount: null, awardDate: null, _idempotencyKey: 'k' });
    expect(bidderFormSchema.parse({ supplierName: 'A', quoteAmount: '1', bidStatus: 'shortlisted', score: '88.5', expectedVersion: '1' })).toMatchObject({ bidStatus: 'shortlisted', score: '88.5', expectedVersion: 1 });
    const tv = tenderViewSchema.parse(toTenderView(tRow()));
    expect(Object.keys(tv).sort()).toEqual(['announcementDate', 'awardAmount', 'awardDate', 'awardWinnerName', 'bidDeadline', 'bidOpeningDate', 'bidderCount', 'budget', 'code', 'createdAt', 'createdBy', 'createdByName', 'description', 'id', 'method', 'methodLabel', 'projectId', 'projectName', 'resultNote', 'status', 'statusLabel', 'title', 'updatedAt', 'version'].sort());
    const bv = bidderViewSchema.parse(toBidderView(bRow()));
    expect(bv).toMatchObject({ id: 'BD-ABCDEF123456', tenderId: 'TND-ABCDEF123456', bidStatusLabel: '已投标', score: null });
  });
});

describe('projects view-model：时间/色调/进度/预警边界/行 → 视图', () => {
  it('formatDateTime 固定 +08:00；shanghaiToday 跨日边界', () => {
    expect(formatDateTime(CREATED)).toBe('2026-01-02 11:04');
    expect(formatDateTime('2026-01-02T03:04:05Z')).toBe('2026-01-02 11:04');
    expect(formatDateTime(null)).toBe('');
    expect(formatDateTime('not-a-date')).toBe('');
    expect(shanghaiToday(new Date('2026-06-29T16:00:00Z'))).toBe('2026-06-30');
    expect(shanghaiToday(new Date('2026-06-29T15:59:59Z'))).toBe('2026-06-29');
  });

  it('色调映射：状态/里程碑/风险/预警/招标/投标', () => {
    expect(projectStatusTone('completed')).toBe('ok');
    expect(projectStatusTone('in_progress')).toBe('info');
    expect(projectStatusTone('paused')).toBe('warn');
    expect(projectStatusTone('cancelled')).toBe('danger');
    expect(projectStatusTone('planning')).toBe('muted');
    expect(milestoneStatusTone('done')).toBe('ok');
    expect(milestoneStatusTone('blocked')).toBe('danger');
    expect(milestoneStatusTone('pending')).toBe('muted');
    expect(riskTone('high')).toBe('danger');
    expect(riskTone('medium')).toBe('warn');
    expect(riskTone('low')).toBe('ok');
    expect(warningTone('danger')).toBe('danger');
    expect(warningTone('warn')).toBe('warn');
    expect(warningTone('info')).toBe('info');
    expect(warningTone('none')).toBe('muted');
    expect(tenderStatusTone('awarded')).toBe('ok');
    expect(tenderStatusTone('announced')).toBe('info');
    expect(tenderStatusTone('planned')).toBe('warn');
    expect(tenderStatusTone('failed')).toBe('danger');
    expect(bidStatusTone('won')).toBe('ok');
    expect(bidStatusTone('submitted')).toBe('info');
    expect(bidStatusTone('invited')).toBe('warn');
    expect(bidStatusTone('disqualified')).toBe('danger');
    expect(bidStatusTone('lost')).toBe('muted');
  });

  it('computeProjectProgress：终态优先；周报进度优先于里程碑比例；夹取 0..100 与取整', () => {
    expect(computeProjectProgress({ status: 'completed', latestProgress: 10, milestoneTotal: 1, milestoneDone: 0 })).toBe(100);
    expect(computeProjectProgress({ status: 'cancelled', latestProgress: 90, milestoneTotal: 1, milestoneDone: 1 })).toBe(0);
    expect(computeProjectProgress({ status: 'in_progress', latestProgress: 66.6, milestoneTotal: 4, milestoneDone: 1 })).toBe(67);
    expect(computeProjectProgress({ status: 'in_progress', latestProgress: 150 })).toBe(100);
    expect(computeProjectProgress({ status: 'in_progress', latestProgress: -5 })).toBe(0);
    expect(computeProjectProgress({ status: 'in_progress', latestProgress: null, milestoneTotal: 3, milestoneDone: 2 })).toBe(67);
    expect(computeProjectProgress({ status: 'planning', milestoneTotal: 0, milestoneDone: 0 })).toBe(0);
    expect(computeProjectProgress({ status: 'planning' })).toBe(0);
  });

  it('computeProjectWarning：终态/非重点项目 → none；高风险 → danger；逾期/中风险/超期 → warn；实施中无周报 → info；边界相等不算超期', () => {
    expect(computeProjectWarning({ status: 'completed', endDate: '2020-01-01', latestRisk: 'high', overdueMilestones: 3 }, TODAY).level).toBe('none');
    expect(computeProjectWarning({ status: 'cancelled', endDate: '2020-01-01', latestRisk: 'high' }, TODAY).level).toBe('none');
    expect(computeProjectWarning({ status: 'in_progress', endDate: '2020-01-01', latestRisk: 'high', isKeyProject: false }, TODAY).level).toBe('none');
    const high = computeProjectWarning({ status: 'in_progress', endDate: null, latestRisk: 'high', overdueMilestones: 2 }, TODAY);
    expect(high).toMatchObject({ level: 'danger', label: '告警', reason: '最新周报为高风险' });
    const overdue = computeProjectWarning({ status: 'in_progress', endDate: null, latestRisk: 'medium', overdueMilestones: 2 }, TODAY);
    expect(overdue).toMatchObject({ level: 'warn', reason: '有 2 个里程碑逾期未完成' });
    expect(computeProjectWarning({ status: 'in_progress', endDate: null, latestRisk: 'medium', overdueMilestones: 0, latestReportWeek: '2026-06-22' }, TODAY)).toMatchObject({ level: 'warn', reason: '最新周报为中风险' });
    expect(computeProjectWarning({ status: 'paused', endDate: '2026-06-29', latestRisk: 'low' }, TODAY)).toMatchObject({ level: 'warn', reason: '已超过计划结束日期 2026-06-29' });
    expect(computeProjectWarning({ status: 'in_progress', endDate: TODAY, latestRisk: 'low', latestReportWeek: null }, TODAY).level).toBe('info');
    expect(computeProjectWarning({ status: 'in_progress', endDate: null, latestRisk: 'low', latestReportWeek: '2026-06-22' }, TODAY).level).toBe('none');
    expect(computeProjectWarning({ status: 'planning', endDate: null, latestRisk: null, latestReportWeek: null }, TODAY).level).toBe('none');
  });

  it('toProjectView / toMilestoneView / toWeeklyReportView：视图字段与显示名回退', () => {
    const v = toProjectView(pRow({ equipment_id: 'EQ-00000001', equipment_name: 'DR 主机', approval_id: 'APR-00000000000000000000' }), TODAY);
    expect(v).toMatchObject({ id: 'PRJ-ABCDEF123456', projectTypeLabel: '设备类', statusLabel: '实施中', budget: '1200000.00', progress: 25, riskLevel: 'low', riskLabel: '低风险', warningLevel: 'info', warningLabel: '关注', warningReason: '实施中尚无周报', equipmentName: 'DR 主机', approvalId: 'APR-00000000000000000000', milestoneTotal: 4, milestoneDone: 1, createdByName: '系统管理员', createdAt: '2026-01-02 11:04' });
    expect(toProjectView(pRow({ created_by_name: undefined, latest_progress: 80, latest_risk: 'high', latest_report_week: '2026-06-22' }), TODAY)).toMatchObject({ createdByName: 'USR-T-ADMIN', progress: 80, riskLabel: '高风险', warningLevel: 'danger' });
    expect(toMilestoneView(msRow({ due_date: '2026-06-29', status: 'in_progress' }), TODAY).overdue).toBe(true);
    expect(toMilestoneView(msRow({ due_date: TODAY, status: 'in_progress' }), TODAY).overdue).toBe(false);
    expect(toMilestoneView(msRow({ due_date: '2026-06-29', status: 'done' }), TODAY).overdue).toBe(false);
    expect(toMilestoneView(msRow({ due_date: null, status: 'pending' }), TODAY).overdue).toBe(false);
    expect(toWeeklyReportView(wrRow({ reported_by_name: undefined }))).toMatchObject({ riskLabel: '中风险', reportedByName: 'USR-T-ENG', weekStart: '2026-06-22' });
  });
});
