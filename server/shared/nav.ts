/**
 * 导航唯一数据源（UI 2.0 导航分组）：
 * - 分组（5 组固定顺序）+ 菜单项（key/label/href/permission/icon）集中声明；
 * - buildNavVm 纯函数按登录主体/权限/路径/供应商身份生成侧栏分组与底部导航（含 aria-current 判定）；
 * - registerNavLocals 全局 preHandler 钩子把 nav / navAccount 注入 reply.locals，供 layouts/base 渲染；
 * - 模板只展示 VM，不做权限/路径判断（check-templates 禁止 role/permission 比较与 .map/.filter）。
 */
import type { AppServer } from './types.js';
import { getPrincipal } from './request-auth.js';
import { hasPermission, PERMISSIONS, type PermissionKey, type Principal } from './rbac.js';
import { DOCS_PATH, HEALTH_PATH } from '../config/constants.js';

export type NavGroupId = 'overview' | 'daily' | 'assets' | 'collaboration' | 'system' | 'supplier';

/** 与 server/views/partials/nav-icon.eta 的 16 个命名图标一一对应（不新增图标名）。 */
export type NavIconName =
  | 'home'
  | 'approvals'
  | 'equipment'
  | 'workorders'
  | 'inspections'
  | 'lifecycle'
  | 'master-data'
  | 'notices'
  | 'projects'
  | 'negotiations'
  | 'portal'
  | 'finance'
  | 'incentive'
  | 'health'
  | 'docs'
  | 'users';

export const SUPPLIER_HOME_KEY = 'supplier-home';

export type NavItemKey =
  | 'home'
  | 'approvals'
  | 'workorders'
  | 'inspections'
  | 'notices'
  | 'equipment'
  | 'non-medical-equipment'
  | 'terminals'
  | 'fixed-assets'
  | 'lifecycle'
  | 'incentive'
  | 'projects'
  | 'negotiations'
  | 'finance'
  | 'portal'
  | 'portal-public'
  | 'master-data'
  | 'users'
  | 'health'
  | 'docs'
  | typeof SUPPLIER_HOME_KEY;

export interface NavItemDef {
  readonly key: NavItemKey;
  readonly label: string;
  readonly href: string;
  readonly icon: NavIconName;
  /** null 表示无权限限制（登录后始终可见）；匿名/供应商可见性由 buildNavVm 的白名单控制。 */
  readonly permission: PermissionKey | null;
}

export interface NavGroupDef {
  readonly id: NavGroupId;
  readonly title: string;
  readonly items: readonly NavItemDef[];
}

export interface NavItemVm {
  readonly key: string;
  readonly label: string;
  readonly href: string;
  readonly icon: NavIconName;
  readonly current: boolean;
}

export interface NavGroupVm {
  readonly id: string;
  readonly title: string;
  readonly items: readonly NavItemVm[];
}

export interface BottomNavItemVm {
  readonly key: string;
  readonly label: string;
  readonly href: string;
  readonly current: boolean;
}

export interface NavVm {
  readonly groups: readonly NavGroupVm[];
  readonly bottom: readonly BottomNavItemVm[];
}

export interface NavAccountVm {
  readonly href: string;
  readonly label: string;
}

export interface BuildNavVmInput {
  readonly principal?: Pick<Principal, 'userId' | 'role' | 'permissions'> | null;
  readonly path?: string;
  /** 供应商自助页面（/portal/supplier*）：侧栏只保留供应商工作台 + 公开门户。 */
  readonly isSupplier?: boolean;
  /** 匿名（或 mustChangePassword 最小导航）：只保留工作台 + 公开门户。 */
  readonly anonymous?: boolean;
}

/** 5 组固定顺序 + 20 项菜单（管理员全部可见；engineer/viewer 种子权限无 users:read → 19 项）。 */
export const NAV_GROUPS: readonly NavGroupDef[] = [
  {
    id: 'overview',
    title: '总览',
    items: [{ key: 'home', label: '工作台', href: '/', icon: 'home', permission: null }],
  },
  {
    id: 'daily',
    title: '日常业务',
    items: [
      { key: 'approvals', label: '审批中心', href: '/approvals', icon: 'approvals', permission: PERMISSIONS.APPROVAL_READ },
      { key: 'workorders', label: '工单池', href: '/workorders', icon: 'workorders', permission: PERMISSIONS.WORKORDER_READ },
      { key: 'inspections', label: '巡检管理', href: '/inspections', icon: 'inspections', permission: PERMISSIONS.INSPECTION_READ },
      { key: 'notices', label: '通知公告', href: '/notices', icon: 'notices', permission: PERMISSIONS.NOTICE_READ },
    ],
  },
  {
    id: 'assets',
    title: '设备资产',
    items: [
      { key: 'equipment', label: '医械台账', href: '/equipment', icon: 'equipment', permission: PERMISSIONS.EQUIPMENT_READ },
      { key: 'non-medical-equipment', label: '非医设备台账', href: '/non-medical-equipment', icon: 'equipment', permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ },
      { key: 'terminals', label: '终端台账', href: '/terminals', icon: 'equipment', permission: PERMISSIONS.TERMINAL_READ },
      { key: 'fixed-assets', label: '固定资产台账', href: '/fixed-assets', icon: 'equipment', permission: PERMISSIONS.FIXED_ASSET_READ },
      { key: 'lifecycle', label: '生命周期', href: '/lifecycle', icon: 'lifecycle', permission: PERMISSIONS.LIFECYCLE_READ },
      { key: 'incentive', label: '报修积分', href: '/incentive', icon: 'incentive', permission: PERMISSIONS.INCENTIVE_READ },
    ],
  },
  {
    id: 'collaboration',
    title: '经营协同',
    items: [
      { key: 'projects', label: '项目台账', href: '/projects', icon: 'projects', permission: PERMISSIONS.PROJECT_READ },
      { key: 'negotiations', label: '阳光议价', href: '/negotiations', icon: 'negotiations', permission: PERMISSIONS.NEGOTIATION_READ },
      { key: 'finance', label: '财务管理', href: '/finance', icon: 'finance', permission: PERMISSIONS.FINANCE_READ },
      { key: 'portal', label: '供应商协同', href: '/portal/suppliers', icon: 'portal', permission: PERMISSIONS.PORTAL_READ },
      { key: 'portal-public', label: '公开门户', href: '/portal/public', icon: 'portal', permission: null },
    ],
  },
  {
    id: 'system',
    title: '系统',
    items: [
      { key: 'master-data', label: '基础档案', href: '/master-data', icon: 'master-data', permission: PERMISSIONS.MASTER_READ },
      { key: 'users', label: '用户管理', href: '/users', icon: 'users', permission: PERMISSIONS.USERS_READ },
      { key: 'health', label: '系统状态', href: HEALTH_PATH, icon: 'health', permission: null },
      { key: 'docs', label: '接口文档', href: DOCS_PATH, icon: 'docs', permission: null },
    ],
  },
];

/** 供应商自助页面侧栏（仅 供应商工作台 + 公开门户；不出现任何院内菜单）。 */
export const SUPPLIER_NAV_GROUPS: readonly NavGroupDef[] = [
  {
    id: 'supplier',
    title: '供应商协同',
    items: [
      { key: SUPPLIER_HOME_KEY, label: '供应商工作台', href: '/portal/supplier', icon: 'home', permission: PERMISSIONS.PORTAL_SUPPLIER },
      { key: 'portal-public', label: '公开门户', href: '/portal/public', icon: 'portal', permission: null },
    ],
  },
];

/** 底部导航主站候选键（固定顺序：首页/审批/设备/工单/档案；不足 2 项时补公开门户）。 */
export const BOTTOM_NAV_KEYS: readonly NavItemKey[] = ['home', 'approvals', 'equipment', 'workorders', 'master-data'];

export const BOTTOM_NAV_LABELS: Readonly<Record<string, string>> = {
  home: '首页',
  approvals: '审批',
  equipment: '设备',
  workorders: '工单',
  'master-data': '档案',
  'portal-public': '公开门户',
  [SUPPLIER_HOME_KEY]: '工作台',
};

const ANONYMOUS_KEYS: readonly string[] = ['home', 'portal-public'];
const SUPPLIER_KEYS: readonly string[] = [SUPPLIER_HOME_KEY, 'portal-public'];

function matchesPrefix(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

/** 依据路径前缀解析当前高亮键（未知路径返回 null，不高亮）。 */
export function resolveNavCurrentKey(rawPath: string): string | null {
  const withoutQuery = (rawPath.split('?')[0] ?? '/').split('#')[0] ?? '/';
  const path = withoutQuery === '' ? '/' : withoutQuery;
  if (path === '/') return 'home';
  if (matchesPrefix(path, '/portal/supplier')) return SUPPLIER_HOME_KEY;
  if (matchesPrefix(path, '/portal/public')) return 'portal-public';
  // 院内门户管理页（/portal 精确、/portal/contents*、/portal/announcements*、/portal/contacts、/portal/suppliers* 等）归入「供应商协同」
  if (path === '/portal' || path.startsWith('/portal/')) return 'portal';
  if (path === HEALTH_PATH) return 'health';
  if (path === DOCS_PATH) return 'docs';
  if (matchesPrefix(path, '/approvals')) return 'approvals';
  if (matchesPrefix(path, '/workorders')) return 'workorders';
  if (matchesPrefix(path, '/inspections') || matchesPrefix(path, '/inspection-risks')) return 'inspections';
  if (matchesPrefix(path, '/notices')) return 'notices';
  if (matchesPrefix(path, '/equipment')) return 'equipment';
  if (matchesPrefix(path, '/non-medical-equipment')) return 'non-medical-equipment';
  if (matchesPrefix(path, '/terminals')) return 'terminals';
  if (matchesPrefix(path, '/fixed-assets')) return 'fixed-assets';
  if (matchesPrefix(path, '/lifecycle')) return 'lifecycle';
  if (matchesPrefix(path, '/incentive')) return 'incentive';
  if (matchesPrefix(path, '/projects') || matchesPrefix(path, '/key-projects') || matchesPrefix(path, '/tenders')) return 'projects';
  if (matchesPrefix(path, '/negotiations')) return 'negotiations';
  if (matchesPrefix(path, '/finance')) return 'finance';
  if (matchesPrefix(path, '/master-data')) return 'master-data';
  if (matchesPrefix(path, '/users')) return 'users';
  return null;
}

/** 供应商自助页面路径（/portal/supplier 或 /portal/supplier/*；不匹配 /portal/suppliers）。 */
export function isSupplierNavPath(rawPath: string): boolean {
  const path = rawPath.split('?')[0] ?? '/';
  return path === '/portal/supplier' || path.startsWith('/portal/supplier/');
}

function toBottomItem(item: NavItemVm): BottomNavItemVm {
  return { key: item.key, label: BOTTOM_NAV_LABELS[item.key] ?? item.label, href: item.href, current: item.current };
}

/** 生成导航 VM（纯函数，无 IO）。 */
export function buildNavVm(input: BuildNavVmInput = {}): NavVm {
  const principal = input.principal ?? null;
  const anonymous = input.anonymous === true || principal === null || !principal.userId;
  const supplier = !anonymous && input.isSupplier === true;
  const currentKey = resolveNavCurrentKey(input.path ?? '/');
  const defs = supplier ? SUPPLIER_NAV_GROUPS : NAV_GROUPS;
  const allowedKeys = anonymous ? ANONYMOUS_KEYS : supplier ? SUPPLIER_KEYS : null;
  const groups: NavGroupVm[] = [];
  const visible = new Map<string, NavItemVm>();
  for (const group of defs) {
    const items: NavItemVm[] = [];
    for (const item of group.items) {
      const permitted = allowedKeys
        ? allowedKeys.includes(item.key)
        : item.permission === null || (principal !== null && hasPermission(principal, item.permission));
      if (!permitted) continue;
      const vm: NavItemVm = { key: item.key, label: item.label, href: item.href, icon: item.icon, current: currentKey === item.key };
      items.push(vm);
      visible.set(item.key, vm);
    }
    if (items.length > 0) groups.push({ id: group.id, title: group.title, items });
  }

  const bottom: BottomNavItemVm[] = [];
  if (supplier) {
    for (const key of SUPPLIER_KEYS) {
      const item = visible.get(key);
      if (item) bottom.push(toBottomItem(item));
    }
  } else {
    for (const key of BOTTOM_NAV_KEYS) {
      const item = visible.get(key);
      if (item) bottom.push(toBottomItem(item));
    }
    if (bottom.length < 2) {
      const pub = visible.get('portal-public');
      if (pub) bottom.push(toBottomItem(pub));
    }
  }
  return { groups, bottom };
}

/**
 * 全局 preHandler：把 nav / navAccount 写入 reply.locals（@fastify/view 合并顺序 defaultCtx → locals → page data，
 * 页面 VM 的 nav 可覆盖；navAccount 仅来自 locals）。必须早于业务页面路由注册（Fastify 注册时捕获钩子）。
 */
export function registerNavLocals(app: AppServer): void {
  app.addHook('preHandler', async (req, reply) => {
    const principal = getPrincipal(req);
    const path = (req.url ?? '/').split('?')[0] ?? '/';
    const minimal = !principal || !principal.userId || principal.mustChangePassword;
    const isSupplier = !minimal && isSupplierNavPath(path);
    const nav = buildNavVm({ principal: minimal ? null : principal, path, isSupplier, anonymous: minimal });
    const navAccount: NavAccountVm | null = principal && principal.userId ? { href: '/change-password', label: '修改密码' } : null;
    const target = reply as unknown as { locals?: Record<string, unknown> };
    target.locals = { ...(target.locals ?? {}), nav, navAccount };
  });
}
