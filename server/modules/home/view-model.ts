/**
 * 首页视图模型（纯函数，无 SQL / 无 IO）：
 * - 匿名：保持系统状态页（h1“系统状态”）；
 * - 已登录且 mustChangePassword：保留首次登录提示/去改密/登出；
 * - 已登录：工作台（我的待办 / 我发起的 / 模块入口 / 折叠系统状态），列表/文案/链接全部在此预计算，模板只展示。
 */
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { hasPermission, PERMISSIONS } from '../../shared/rbac.js';

export type HomeMode = 'anonymous' | 'mustChangePassword' | 'workbench';

export interface HomeViewModel {
  readonly title: string;
  readonly appVersion: string;
  readonly environment: string;
  readonly heading: string;
  readonly mode: HomeMode;
  readonly statusState: 'ok' | 'warn';
  readonly statusLabel: string;
  readonly dbLabel: string;
  readonly checks: ReadonlyArray<{ readonly label: string; readonly value: string; readonly state: 'ok' | 'warn' }>;
  readonly assets: { readonly css: string; readonly htmx: string; readonly htmxInit: string; readonly appJs: string; readonly approvalsCss?: string; readonly workbenchCss?: string };
  readonly showNoticesNav: boolean;
  /** 当前页导航高亮键（纯展示；匿名/mustChangePassword 为 home）。 */
  readonly navKey: string;
  readonly user: { readonly displayName: string; readonly mustChangePassword: boolean } | null;
  readonly workbench: HomeWorkbenchView | null;
  /** 顶部导航是否显示「工单」入口（仅工作台模式且用户有 workorder:read 权限时显示）。 */
  readonly showWorkordersNav: boolean;
  /** 顶部导航是否显示「巡检」入口（仅工作台模式且用户有 inspection:read 权限时显示）。 */
  readonly showInspectionsNav: boolean;
  /** 顶部导航是否显示「全生命周期」入口（仅工作台模式且用户有 lifecycle:read 权限时显示）。 */
  readonly showLifecycleNav: boolean;
  /** 顶部导航是否显示「项目」入口（仅工作台模式且用户有 project:read 权限时显示）。 */
  readonly showProjectsNav: boolean;
  /** 顶部导航是否显示「阳光议价」入口（仅工作台模式且用户有 negotiation:read 权限时显示）。 */
  readonly showNegotiationNav: boolean;
  /** 顶部导航是否显示「公开门户」入口（仅工作台模式显示；公开门户匿名可读）。 */
  readonly showPortalNav: boolean;
  /** 顶部导航是否显示「财务」入口（仅工作台模式且用户有 finance:read 权限时显示）。 */
  readonly showFinanceNav: boolean;
  /** 顶部导航是否显示「报修积分」入口（仅工作台模式且用户有 incentive:read 权限时显示）。 */
  readonly showIncentiveNav: boolean;
  /** 顶部导航是否显示「用户管理」入口（仅工作台模式且用户有 users:read 权限时显示；admin/auditor 可见）。 */
  readonly showUsersNav: boolean;
}

/** 审批列表项的最小结构（与 ApprovalService.list 返回项结构兼容；避免跨模块导入内部 schema）。 */
export interface HomeApprovalSource {
  readonly id: string;
  readonly type: string;
  readonly title: string;
  readonly status: string;
  readonly statusLabel: string;
  readonly applicantName: string;
  readonly updatedAt: string;
}

export interface HomeApprovalList {
  readonly items: readonly HomeApprovalSource[];
  readonly total: number;
}

export interface HomeApprovalItem {
  readonly id: string;
  readonly title: string;
  readonly typeLabel: string;
  readonly status: string;
  readonly statusLabel: string;
  readonly applicantName: string;
  readonly updatedAt: string;
  readonly href: string;
}

export interface HomeApprovalSection {
  readonly total: number;
  readonly items: readonly HomeApprovalItem[];
  readonly isEmpty: boolean;
  readonly emptyText: string;
  readonly emptyLinkLabel: string;
  readonly emptyLinkHref: string;
}

export interface HomeEntry {
  readonly label: string;
  readonly href: string;
}

/** 工作台顶部统计卡（纯展示；数据全部来自现有 HomeWorkbenchInput，查询失败/无权限降级为 '—'，不误显 0）。 */
export interface HomeWorkbenchStat {
  readonly key: 'pending' | 'submitted' | 'unread' | 'workorders';
  readonly label: string;
  readonly value: string;
  readonly unit: string;
  readonly href: string;
  readonly tone: 'primary' | 'warn' | 'ok' | 'neutral';
  readonly available: boolean;
  readonly hint: string;
}

export interface HomeWorkbenchView {
  readonly pending: HomeApprovalSection;
  readonly submitted: HomeApprovalSection;
  readonly allSubmittedHref: string;
  readonly entries: readonly HomeEntry[];
  readonly canCreate: boolean;
  readonly warning: string | null;
  readonly notices: { readonly canRead: boolean; readonly unreadCount: number | null; readonly href: string; readonly summary: string };
  readonly workorders: { readonly canRead: boolean; readonly total: number | null; readonly href: string; readonly summary: string };
  readonly stats: readonly HomeWorkbenchStat[];
}

export interface HomeWorkbenchInput {
  readonly principal: Pick<RequestPrincipal, 'userId' | 'role' | 'permissions'>;
  /** null 表示审批列表查询失败/不可用（降级为空态 + 警告，不让首页 500）。 */
  readonly pending: HomeApprovalList | null;
  readonly submitted: HomeApprovalList | null;
  /** 未读公告数；null/undefined 表示未读查询失败或未注入（降级为不展示数量，不让首页 500）。 */
  readonly noticeUnread?: number | null;
  /** 工单总数；null/undefined 表示查询失败或未注入（降级为不展示数量，不让首页 500）。 */
  readonly workorderTotal?: number | null;
}

const HOME_LIST_LIMIT = 5;
const APPROVAL_TYPE_LABELS: Readonly<Record<string, string>> = {
  procurement_increase: '采购增配',
  part_replacement: '高额配件更换',
  scrap_disposal: '设备报废鉴定',
  loan_extension: '借用延期',
  overdue_filing: '超期整修备案',
  return_factory_repair: '返厂大修',
};
const WORKBENCH_UNAVAILABLE = '审批数据暂时不可用，请稍后刷新重试。';
const EMPTY_PRINCIPAL: Pick<RequestPrincipal, 'userId' | 'role' | 'permissions'> = { userId: '', role: 'anonymous', permissions: [] };

/** 审批列表项 → 首页条目（类型文案、详情链接、状态标签均在 VM 预计算）。 */
export function toHomeApprovalItem(item: HomeApprovalSource): HomeApprovalItem {
  return {
    id: item.id,
    title: item.title,
    typeLabel: APPROVAL_TYPE_LABELS[item.type] ?? item.type,
    status: item.status,
    statusLabel: item.statusLabel,
    applicantName: item.applicantName,
    updatedAt: item.updatedAt,
    href: `/approvals/${item.id}`,
  };
}

function toSection(list: HomeApprovalList | null, emptyText: string, emptyLinkLabel: string, emptyLinkHref: string): HomeApprovalSection {
  const items = list ? list.items.slice(0, HOME_LIST_LIMIT).map(toHomeApprovalItem) : [];
  return {
    total: list ? list.total : 0,
    items,
    isEmpty: items.length === 0,
    emptyText,
    emptyLinkLabel,
    emptyLinkHref,
  };
}

/** 工作台视图（纯函数）：权限预计算 canCreate/入口；查询失败降级空态并给出警告。 */
export function buildHomeWorkbenchView(input: HomeWorkbenchInput): HomeWorkbenchView {
  const { principal } = input;
  const canCreate = hasPermission(principal, PERMISSIONS.APPROVAL_CREATE);
  const canChangePassword = hasPermission(principal, PERMISSIONS.AUTH_CHANGE_PASSWORD);
  const canReadNotices = hasPermission(principal, PERMISSIONS.NOTICE_READ);
  const canReadWorkorders = hasPermission(principal, PERMISSIONS.WORKORDER_READ);
  const canWriteWorkorders = hasPermission(principal, PERMISSIONS.WORKORDER_WRITE);
  const canReadInspections = hasPermission(principal, PERMISSIONS.INSPECTION_READ);
  const canReadLifecycle = hasPermission(principal, PERMISSIONS.LIFECYCLE_READ);
  const canReadProjects = hasPermission(principal, PERMISSIONS.PROJECT_READ);
  const canReadFinance = hasPermission(principal, PERMISSIONS.FINANCE_READ);
  const canReadNegotiation = hasPermission(principal, PERMISSIONS.NEGOTIATION_READ);
  const canReadIncentive = hasPermission(principal, PERMISSIONS.INCENTIVE_READ);
  const unread = canReadNotices ? (input.noticeUnread ?? null) : null;
  const workorderTotal = canReadWorkorders ? (input.workorderTotal ?? null) : null;
  const pending = toSection(input.pending, '暂无待办', '前往审批中心', '/approvals');
  const submitted = toSection(
    input.submitted,
    '暂无发起的申请',
    canCreate ? '发起申请' : '前往审批中心',
    canCreate ? '/approvals/new' : '/approvals',
  );
  const entries: HomeEntry[] = [
    { label: '审批中心', href: '/approvals' },
    ...(canCreate ? [{ label: '发起申请', href: '/approvals/new' }] : []),
    ...(canReadNotices ? [{ label: unread !== null && unread > 0 ? `通知公告（未读 ${unread}）` : '通知公告', href: '/notices' }] : []),
    ...(canReadWorkorders ? [{ label: workorderTotal !== null && workorderTotal > 0 ? `工单池（${workorderTotal}）` : '工单池', href: '/workorders' }] : []),
    ...(canWriteWorkorders ? [{ label: '报修', href: '/workorders/new' }] : []),
    ...(canReadInspections ? [{ label: '巡检', href: '/inspections' }] : []),
    ...(canReadLifecycle ? [{ label: '全生命周期', href: '/lifecycle' }] : []),
    ...(canReadProjects ? [{ label: '项目', href: '/projects' }] : []),
    ...(canReadFinance ? [{ label: '财务', href: '/finance' }] : []),
    ...(canReadNegotiation ? [{ label: '阳光议价', href: '/negotiations' }] : []),
    { label: '公开门户', href: '/portal/public' },
    ...(canReadIncentive ? [{ label: '报修积分', href: '/incentive' }] : []),
    { label: '健康检查', href: '/api/health' },
    { label: 'API 文档', href: '/api/v2/docs' },
    ...(canChangePassword ? [{ label: '修改密码', href: '/change-password' }] : []),
  ];
  const warning = input.pending === null || input.submitted === null ? WORKBENCH_UNAVAILABLE : null;
  const notices = {
    canRead: canReadNotices,
    unreadCount: unread,
    href: '/notices',
    summary: unread !== null && unread > 0 ? `未读公告 ${unread} 条` : '暂无未读公告',
  };
  const workorders = {
    canRead: canReadWorkorders,
    total: workorderTotal,
    href: '/workorders',
    summary: workorderTotal !== null && workorderTotal > 0 ? `工单池共 ${workorderTotal} 条` : '暂无工单',
  };
  const approvalStat = (key: 'pending' | 'submitted', label: string, section: HomeApprovalSection, href: string): HomeWorkbenchStat => {
    const available = key === 'pending' ? input.pending !== null : input.submitted !== null;
    return {
      key,
      label,
      value: available ? String(section.total) : '—',
      unit: '项',
      href,
      tone: available && section.total > 0 ? 'primary' : 'neutral',
      available,
      hint: available ? (section.total > 0 ? '点击查看列表' : '暂无记录') : '审批数据暂不可用',
    };
  };
  const countStat = (key: 'unread' | 'workorders', label: string, count: number | null, canRead: boolean, href: string, unit: string, toneWhenPositive: 'warn' | 'ok'): HomeWorkbenchStat => {
    const available = count !== null;
    return {
      key,
      label,
      value: available ? String(count) : '—',
      unit,
      href,
      tone: available && count > 0 ? toneWhenPositive : 'neutral',
      available,
      hint: available ? (count > 0 ? '点击查看' : '暂无记录') : canRead ? '查询暂不可用' : '无权限查看',
    };
  };
  const stats: HomeWorkbenchStat[] = [
    approvalStat('pending', '我的待办', pending, '/approvals'),
    approvalStat('submitted', '我发起的', submitted, '/approvals?tab=my_submitted'),
    countStat('unread', '未读公告', unread, canReadNotices, '/notices', '条', 'warn'),
    countStat('workorders', '工单池', workorderTotal, canReadWorkorders, '/workorders', '单', 'ok'),
  ];
  return { pending, submitted, allSubmittedHref: '/approvals?tab=my_submitted', entries, canCreate, warning, notices, workorders, stats };
}

export function buildHomeViewModel(
  env: { APP_ENV: string },
  dbOk: boolean,
  user: { displayName: string; mustChangePassword: boolean } | null = null,
  workbenchInput: HomeWorkbenchInput | null = null,
): HomeViewModel {
  const mode: HomeMode = user === null ? 'anonymous' : user.mustChangePassword ? 'mustChangePassword' : 'workbench';
  const workbench =
    mode === 'workbench'
      ? buildHomeWorkbenchView(workbenchInput ?? { principal: EMPTY_PRINCIPAL, pending: null, submitted: null })
      : null;
  const showNoticesNav = mode === 'workbench' && workbench !== null && workbench.notices.canRead;
  const showWorkordersNav = mode === 'workbench' && workbench !== null && workbench.workorders.canRead;
  const showInspectionsNav = mode === 'workbench' && hasPermission(workbenchInput?.principal ?? EMPTY_PRINCIPAL, PERMISSIONS.INSPECTION_READ);
  const showLifecycleNav = mode === 'workbench' && hasPermission(workbenchInput?.principal ?? EMPTY_PRINCIPAL, PERMISSIONS.LIFECYCLE_READ);
  const showProjectsNav = mode === 'workbench' && hasPermission(workbenchInput?.principal ?? EMPTY_PRINCIPAL, PERMISSIONS.PROJECT_READ);
  const showNegotiationNav = mode === 'workbench' && hasPermission(workbenchInput?.principal ?? EMPTY_PRINCIPAL, PERMISSIONS.NEGOTIATION_READ);
  const showPortalNav = mode === 'workbench';
  const showFinanceNav = mode === 'workbench' && hasPermission(workbenchInput?.principal ?? EMPTY_PRINCIPAL, PERMISSIONS.FINANCE_READ);
  const showIncentiveNav = mode === 'workbench' && hasPermission(workbenchInput?.principal ?? EMPTY_PRINCIPAL, PERMISSIONS.INCENTIVE_READ);
  const showUsersNav = mode === 'workbench' && hasPermission(workbenchInput?.principal ?? EMPTY_PRINCIPAL, PERMISSIONS.USERS_READ);
  // 顶栏标题与 <title> 共用 it.title：匿名系统状态页显示「系统状态」，登录态（工作台/首次改密）显示「工作台」，与 h1 一致
  const heading = mode === 'anonymous' ? '系统状态' : '工作台';
  return {
    title: heading,
    appVersion: '0.1.0',
    environment: env.APP_ENV,
    heading,
    mode,
    statusState: dbOk ? 'ok' : 'warn',
    statusLabel: dbOk ? '运行正常' : '数据库不可用',
    dbLabel: dbOk ? 'PostgreSQL 已连接' : 'PostgreSQL 未连接',
    checks: [
      { label: '应用进程', value: 'Fastify 5 · Node 24 LTS', state: 'ok' },
      { label: '数据库', value: dbOk ? 'SELECT 1 正常' : '探测失败', state: dbOk ? 'ok' : 'warn' },
      { label: '安全头', value: 'CSP 已启用（无 inline/eval）', state: 'ok' },
      { label: '实时通道', value: 'SSE /api/v2/events', state: 'ok' },
    ],
    assets: {
      css: '/public/css/tokens.css',
      ...(workbench ? { approvalsCss: '/public/css/approvals.css', workbenchCss: '/public/css/workbench.css' } : {}),
      htmx: '/public/htmx/htmx.min.js',
      htmxInit: '/public/js/htmx-init.js',
      appJs: '/public/js/app.js',
    },
    showNoticesNav,
    showWorkordersNav,
    navKey: 'home',
    showInspectionsNav,
    showLifecycleNav,
    showProjectsNav,
    showNegotiationNav,
    showPortalNav,
    showFinanceNav,
    showIncentiveNav,
    showUsersNav,
    user,
    workbench,
  };
}
