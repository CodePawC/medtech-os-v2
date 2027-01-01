import { describe, it, expect } from 'vitest';
import {
  buildHomeViewModel,
  buildHomeWorkbenchView,
  toHomeApprovalItem,
  type HomeApprovalList,
  type HomeApprovalSource,
} from '../../server/modules/home/view-model.js';

/**
 * 首页视图模型单测（纯函数，无 DB / 无 IO）：
 * 1) 匿名保持系统状态页；2) mustChangePassword 保留提示/去改密/登出且不渲染工作台；
 * 3) 工作台：我的待办/我发起的（最多 5 条 + 总数）、模块入口按权限预计算 canCreate、折叠系统状态；
 * 4) 空态与查询失败降级（warning，不抛错）。
 */

const ENV = { APP_ENV: 'test' };

function approval(overrides: Partial<HomeApprovalSource> = {}): HomeApprovalSource {
  return {
    id: 'APR-000001',
    type: 'procurement_increase',
    title: '影像科 DR 球管增配',
    status: 'pending_dept',
    statusLabel: '待科室审批',
    applicantName: 'it_admin',
    updatedAt: '2026-12-29 10:30',
    ...overrides,
  };
}

function list(items: HomeApprovalSource[], total = items.length): HomeApprovalList {
  return { items, total };
}

const ENGINEER = {
  userId: 'USR-T-ENG',
  role: 'engineer',
  permissions: [
    'approval:read',
    'approval:create',
    'approval:decide',
    'auth:change-password',
    'notice:read',
    'workorder:read',
    'workorder:write',
    'inspection:read',
    'lifecycle:read',
    'project:read',
    'negotiation:read',
    'finance:read',
    'incentive:read',
  ],
};
const VIEWER = {
  userId: 'USR-T-VIEW',
  role: 'viewer',
  permissions: [
    'approval:read',
    'auth:change-password',
    'notice:read',
    'workorder:read',
    'inspection:read',
    'lifecycle:read',
    'project:read',
    'negotiation:read',
    'finance:read',
    'incentive:read',
  ],
};

describe('首页视图模型：匿名 / mustChangePassword', () => {
  it('匿名：mode=anonymous、h1=系统状态、无工作台、无审批样式；DB 失败时状态为 warn', () => {
    const vm = buildHomeViewModel(ENV, true, null);
    expect(vm.mode).toBe('anonymous');
    expect(vm.heading).toBe('系统状态');
    expect(vm.user).toBeNull();
    expect(vm.workbench).toBeNull();
    expect(vm.statusState).toBe('ok');
    expect(vm.statusLabel).toBe('运行正常');
    expect(vm.dbLabel).toBe('PostgreSQL 已连接');
    expect(vm.checks).toHaveLength(4);
    expect(vm.assets.approvalsCss).toBeUndefined();
    // 匿名导航 VM：仅 工作台 + 公开门户（底部 2 项）；空组不渲染
    expect(vm.nav.groups.map((g) => [g.title, g.items.map((i) => i.label)])).toEqual([['总览', ['工作台']], ['经营协同', ['公开门户']]]);
    expect(vm.nav.bottom.map((b) => b.href)).toEqual(['/', '/portal/public']);
    const down = buildHomeViewModel(ENV, false, null);
    expect(down.statusState).toBe('warn');
    expect(down.statusLabel).toBe('数据库不可用');
    expect(down.dbLabel).toBe('PostgreSQL 未连接');
    expect(down.checks[1]).toMatchObject({ label: '数据库', state: 'warn', value: '探测失败' });
  });

  it('mustChangePassword：mode=mustChangePassword、h1=工作台、保留 user 提示、不渲染工作台', () => {
    const vm = buildHomeViewModel(ENV, true, { displayName: '系统管理员', mustChangePassword: true }, {
      principal: ENGINEER,
      pending: list([approval()]),
      submitted: list([]),
    });
    expect(vm.mode).toBe('mustChangePassword');
    expect(vm.heading).toBe('工作台');
    expect(vm.user).toEqual({ displayName: '系统管理员', mustChangePassword: true });
    expect(vm.workbench).toBeNull();
    expect(vm.assets.approvalsCss).toBeUndefined();
    // mustChangePassword：最小导航（等价匿名，仅 工作台 + 公开门户），不暴露模块
    expect(vm.nav.groups.flatMap((g) => g.items.map((i) => i.href))).toEqual(['/', '/portal/public']);
  });
});

describe('首页视图模型：工作台', () => {
  it('已登录：mode=workbench、h1=工作台、待办/我发起的映射与截断（最多 5 条 + total）', () => {
    const many = Array.from({ length: 7 }, (_, i) => approval({ id: `APR-00000${i + 1}`, title: `待办 ${i + 1}` }));
    const vm = buildHomeViewModel(ENV, true, { displayName: '工程师', mustChangePassword: false }, {
      principal: ENGINEER,
      pending: list(many, 7),
      submitted: list([approval({ id: 'APR-000009', status: 'draft', statusLabel: '草稿', applicantName: '工程师' })], 1),
    });
    expect(vm.mode).toBe('workbench');
    expect(vm.heading).toBe('工作台');
    expect(vm.assets.approvalsCss).toBe('/public/css/approvals.css');
    const wb = vm.workbench!;
    expect(wb.warning).toBeNull();
    expect(wb.canCreate).toBe(true);
    expect(wb.pending.total).toBe(7);
    expect(wb.pending.items).toHaveLength(5);
    expect(wb.pending.isEmpty).toBe(false);
    expect(wb.pending.items[0]).toEqual({
      id: 'APR-000001',
      title: '待办 1',
      typeLabel: '采购增配',
      status: 'pending_dept',
      statusLabel: '待科室审批',
      applicantName: 'it_admin',
      updatedAt: '2026-12-29 10:30',
      href: '/approvals/APR-000001',
    });
    expect(wb.submitted.total).toBe(1);
    expect(wb.submitted.items[0]).toMatchObject({ id: 'APR-000009', statusLabel: '草稿', href: '/approvals/APR-000009' });
    expect(wb.allSubmittedHref).toBe('/approvals?tab=my_submitted');
  });

  it('模块入口由导航可见项推导：engineer/viewer 含通知公告/工单池/巡检管理/生命周期/项目台账/阳光议价/财务管理/报修积分/公开门户/系统状态/接口文档；无发起申请/报修/修改密码；空态链接随 canCreate 变化；无 notice:read 不展示公告入口', () => {
    const eng = buildHomeWorkbenchView({ principal: ENGINEER, pending: list([]), submitted: list([]), noticeUnread: 3, workorderTotal: 4 });
    expect(eng.canCreate).toBe(true);
    expect(eng.entries.map((e) => e.href)).toEqual([
      '/approvals',
      '/workorders',
      '/inspections',
      '/notices',
      '/lifecycle',
      '/incentive',
      '/projects',
      '/negotiations',
      '/finance',
      '/portal/public',
      '/api/health',
      '/api/v2/docs',
    ]);
    expect(eng.entries.map((e) => e.label)).toEqual(['审批中心', '工单池（4）', '巡检管理', '通知公告（未读 3）', '生命周期', '报修积分', '项目台账', '阳光议价', '财务管理', '公开门户', '系统状态', '接口文档']);
    expect(eng.entries.some((e) => e.href === '/approvals/new' || e.href === '/workorders/new' || e.href === '/change-password')).toBe(false);
    expect(eng.notices).toEqual({ canRead: true, unreadCount: 3, href: '/notices', summary: '未读公告 3 条' });
    expect(eng.workorders).toEqual({ canRead: true, total: 4, href: '/workorders', summary: '工单池共 4 条' });
    expect(eng.pending).toMatchObject({ total: 0, isEmpty: true, emptyText: '暂无待办', emptyLinkHref: '/approvals', emptyLinkLabel: '前往审批中心' });
    expect(eng.submitted).toMatchObject({ total: 0, isEmpty: true, emptyText: '暂无发起的申请', emptyLinkHref: '/approvals/new', emptyLinkLabel: '发起申请' });

    const viewer = buildHomeWorkbenchView({ principal: VIEWER, pending: list([]), submitted: list([]), noticeUnread: 0 });
    expect(viewer.canCreate).toBe(false);
    expect(viewer.entries.map((e) => e.href)).toEqual([
      '/approvals',
      '/workorders',
      '/inspections',
      '/notices',
      '/lifecycle',
      '/incentive',
      '/projects',
      '/negotiations',
      '/finance',
      '/portal/public',
      '/api/health',
      '/api/v2/docs',
    ]);
    expect(viewer.entries.map((e) => e.label)).toEqual(['审批中心', '工单池', '巡检管理', '通知公告', '生命周期', '报修积分', '项目台账', '阳光议价', '财务管理', '公开门户', '系统状态', '接口文档']);
    expect(viewer.notices).toEqual({ canRead: true, unreadCount: 0, href: '/notices', summary: '暂无未读公告' });
    expect(viewer.workorders).toEqual({ canRead: true, total: null, href: '/workorders', summary: '暂无工单' });
    expect(viewer.submitted.emptyLinkHref).toBe('/approvals');
    expect(viewer.submitted.emptyLinkLabel).toBe('前往审批中心');
  });

  it('无 notice:read 权限时不展示公告入口；无 workorder/S5/设备/档案/门户/用户权限不展示对应入口（公开门户/系统状态/接口文档始终展示）；未读/工单查询失败降级为不展示数量', () => {
    const wb = buildHomeWorkbenchView({ principal: { userId: 'USR-X', role: 'viewer', permissions: ['approval:read'] }, pending: list([]), submitted: list([]), noticeUnread: 5, workorderTotal: 5 });
    expect(wb.entries.map((e) => e.label)).toEqual(['审批中心', '公开门户', '系统状态', '接口文档']);
    expect(wb.notices).toEqual({ canRead: false, unreadCount: null, href: '/notices', summary: '暂无未读公告' });
    expect(wb.workorders).toEqual({ canRead: false, total: null, href: '/workorders', summary: '暂无工单' });
    const degraded = buildHomeWorkbenchView({ principal: ENGINEER, pending: list([]), submitted: list([]), noticeUnread: null, workorderTotal: null });
    expect(degraded.entries.find((e) => e.href === '/notices')?.label).toBe('通知公告');
    expect(degraded.entries.find((e) => e.href === '/workorders')?.label).toBe('工单池');
    expect(degraded.notices.unreadCount).toBeNull();
    expect(degraded.workorders.total).toBeNull();
  });

  it('buildHomeViewModel：show*Nav 按权限预计算；匿名/mustChangePassword 为 false', () => {
    const eng = buildHomeViewModel(ENV, true, { displayName: '工程师', mustChangePassword: false }, { principal: ENGINEER, pending: list([]), submitted: list([]), noticeUnread: 2, workorderTotal: 1 });
    expect(eng.showNoticesNav).toBe(true);
    expect(eng.showWorkordersNav).toBe(true);
    expect(eng.showInspectionsNav).toBe(true);
    expect(eng.showLifecycleNav).toBe(true);
    expect(eng.showProjectsNav).toBe(true);
    expect(eng.showNegotiationNav).toBe(true);
    expect(eng.showPortalNav).toBe(true);
    expect(eng.showFinanceNav).toBe(true);
    expect(eng.showIncentiveNav).toBe(true);
    expect(eng.showUsersNav).toBe(false);
    expect(eng.workbench?.notices.unreadCount).toBe(2);
    expect(eng.workbench?.workorders.total).toBe(1);
    // 工作台 nav VM 与 entries 同源（engineer fixture 无 equipment/master/portal/users 权限 → 12 项 + 工作台）
    expect(eng.nav.groups.flatMap((g) => g.items.map((i) => i.href))).toEqual([
      '/',
      '/approvals',
      '/workorders',
      '/inspections',
      '/notices',
      '/lifecycle',
      '/incentive',
      '/projects',
      '/negotiations',
      '/finance',
      '/portal/public',
      '/api/health',
      '/api/v2/docs',
    ]);
    expect(eng.nav.groups.flatMap((g) => g.items).filter((i) => i.current).map((i) => i.key)).toEqual(['home']);
    const noNotice = buildHomeViewModel(ENV, true, { displayName: '访客', mustChangePassword: false }, { principal: { userId: 'USR-Y', role: 'viewer', permissions: ['approval:read'] }, pending: list([]), submitted: list([]) });
    expect(noNotice.showNoticesNav).toBe(false);
    expect(noNotice.showWorkordersNav).toBe(false);
    expect(noNotice.showInspectionsNav).toBe(false);
    expect(noNotice.showLifecycleNav).toBe(false);
    expect(noNotice.showProjectsNav).toBe(false);
    expect(noNotice.showNegotiationNav).toBe(false);
    expect(noNotice.showPortalNav).toBe(true);
    expect(noNotice.showFinanceNav).toBe(false);
    expect(noNotice.showIncentiveNav).toBe(false);
    expect(noNotice.showUsersNav).toBe(false);
    const admin = buildHomeViewModel(ENV, true, { displayName: '管理员', mustChangePassword: false }, { principal: { userId: 'USR-ADM', role: 'admin', permissions: ['approval:read', 'users:read'] }, pending: list([]), submitted: list([]) });
    expect(admin.showUsersNav).toBe(true);
    const anon = buildHomeViewModel(ENV, true, null);
    expect(anon.showNoticesNav).toBe(false);
    expect(anon.showWorkordersNav).toBe(false);
    expect(anon.showInspectionsNav).toBe(false);
    expect(anon.showLifecycleNav).toBe(false);
    expect(anon.showProjectsNav).toBe(false);
    expect(anon.showNegotiationNav).toBe(false);
    expect(anon.showPortalNav).toBe(false);
    expect(anon.showFinanceNav).toBe(false);
    expect(anon.showIncentiveNav).toBe(false);
    expect(anon.showUsersNav).toBe(false);
    const mustChange = buildHomeViewModel(ENV, true, { displayName: '系统管理员', mustChangePassword: true }, { principal: ENGINEER, pending: list([]), submitted: list([]) });
    expect(mustChange.showNoticesNav).toBe(false);
    expect(mustChange.showWorkordersNav).toBe(false);
    expect(mustChange.showInspectionsNav).toBe(false);
    expect(mustChange.showLifecycleNav).toBe(false);
    expect(mustChange.showProjectsNav).toBe(false);
    expect(mustChange.showNegotiationNav).toBe(false);
    expect(mustChange.showPortalNav).toBe(false);
    expect(mustChange.showFinanceNav).toBe(false);
    expect(mustChange.showIncentiveNav).toBe(false);
  });

  it('查询失败降级：pending/submitted 为 null 时展示空态 + warning，不抛错；workbench 模式缺省输入同样降级', () => {
    const partial = buildHomeWorkbenchView({ principal: ENGINEER, pending: null, submitted: list([approval()]) });
    expect(partial.warning).toContain('审批数据暂时不可用');
    expect(partial.pending).toMatchObject({ total: 0, isEmpty: true });
    expect(partial.submitted.isEmpty).toBe(false);

    const vm = buildHomeViewModel(ENV, false, { displayName: '工程师', mustChangePassword: false });
    expect(vm.mode).toBe('workbench');
    expect(vm.workbench!.warning).toContain('审批数据暂时不可用');
    expect(vm.workbench!.pending.isEmpty).toBe(true);
    expect(vm.workbench!.submitted.isEmpty).toBe(true);
    expect(vm.workbench!.canCreate).toBe(false);
    // 缺省 principal（空 userId）按匿名处理：模块入口仅公开门户
    expect(vm.workbench!.entries.map((e) => e.href)).toEqual(['/portal/public']);
    expect(vm.statusState).toBe('warn');
  });

  it('toHomeApprovalItem：已知类型映射中文标签，未知类型回退原值', () => {
    expect(toHomeApprovalItem(approval({ type: 'procurement_increase' })).typeLabel).toBe('采购增配');
    expect(toHomeApprovalItem(approval({ type: 'other_type' })).typeLabel).toBe('other_type');
  });

  it('stats 统计卡：4 张卡顺序固定，数值来自现有输入；查询失败/无权限降级为「—」且不误显 0', () => {
    const full = buildHomeWorkbenchView({ principal: ENGINEER, pending: list([approval()], 7), submitted: list([approval()], 1), noticeUnread: 3, workorderTotal: 4 });
    expect(full.stats.map((s) => [s.key, s.label, s.value, s.unit, s.href, s.tone, s.available])).toEqual([
      ['pending', '我的待办', '7', '项', '/approvals', 'primary', true],
      ['submitted', '我发起的', '1', '项', '/approvals?tab=my_submitted', 'primary', true],
      ['unread', '未读公告', '3', '条', '/notices', 'warn', true],
      ['workorders', '工单池', '4', '单', '/workorders', 'ok', true],
    ]);

    // 审批查询失败（null）→ value='—'、available=false、hint 为审批数据暂不可用；同时 warning 仍存在
    const approvalDown = buildHomeWorkbenchView({ principal: ENGINEER, pending: null, submitted: null, noticeUnread: 0, workorderTotal: 0 });
    expect(approvalDown.warning).toContain('审批数据暂时不可用');
    expect(approvalDown.stats[0]).toMatchObject({ key: 'pending', value: '—', available: false, hint: '审批数据暂不可用', tone: 'neutral' });
    expect(approvalDown.stats[1]).toMatchObject({ key: 'submitted', value: '—', available: false, hint: '审批数据暂不可用', tone: 'neutral' });
    expect(approvalDown.stats[2]).toMatchObject({ key: 'unread', value: '0', available: true, tone: 'neutral', hint: '暂无记录' });
    expect(approvalDown.stats[3]).toMatchObject({ key: 'workorders', value: '0', available: true, tone: 'neutral', hint: '暂无记录' });

    // 未读公告/工单查询失败（null）→ 有权限但查询失败
    const countsDown = buildHomeWorkbenchView({ principal: ENGINEER, pending: list([], 0), submitted: list([], 0), noticeUnread: null, workorderTotal: null });
    expect(countsDown.stats[0]).toMatchObject({ value: '0', available: true, tone: 'neutral', hint: '暂无记录' });
    expect(countsDown.stats[2]).toMatchObject({ key: 'unread', value: '—', available: false, hint: '查询暂不可用' });
    expect(countsDown.stats[3]).toMatchObject({ key: 'workorders', value: '—', available: false, hint: '查询暂不可用' });

    // 无 notice:read / workorder:read 权限：即使入参有值也不展示数字，hint 为无权限查看
    const noPerm = buildHomeWorkbenchView({ principal: { userId: 'USR-X', role: 'viewer', permissions: ['approval:read'] }, pending: list([], 0), submitted: list([], 0), noticeUnread: 5, workorderTotal: 5 });
    expect(noPerm.stats[2]).toMatchObject({ key: 'unread', value: '—', available: false, hint: '无权限查看' });
    expect(noPerm.stats[3]).toMatchObject({ key: 'workorders', value: '—', available: false, hint: '无权限查看' });

    // 缺省输入（buildHomeViewModel 无 workbenchInput）→ 4 张卡均降级，不抛错
    const degraded = buildHomeViewModel(ENV, false, { displayName: '工程师', mustChangePassword: false });
    expect(degraded.workbench!.stats).toHaveLength(4);
    for (const s of degraded.workbench!.stats) {
      expect(s.value).toBe('—');
      expect(s.available).toBe(false);
    }
  });
});
