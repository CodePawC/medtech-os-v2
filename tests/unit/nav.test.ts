import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  NAV_GROUPS,
  SUPPLIER_NAV_GROUPS,
  BOTTOM_NAV_KEYS,
  SUPPLIER_HOME_KEY,
  buildNavVm,
  resolveNavCurrentKey,
  isSupplierNavPath,
} from '../../server/shared/nav.js';
import { PERMISSIONS, ROLE_PERMISSION_SEED, ROLE_CODES, hasPermission, type Principal } from '../../server/shared/rbac.js';

/**
 * 导航唯一数据源单测（server/shared/nav.ts）：
 * 1) 5 组固定顺序与标题、20 项 key/label/href/icon/permission 完整清单（0016 起设备资产组 6 项：医械/非医/终端/固定资产台账 + 生命周期 + 报修积分）；
 * 2) 图标名 ⊆ nav-icon.eta 的 16 个命名图标（不新增图标名；新台账复用 equipment 图标）；
 * 3) buildNavVm：管理员 20 项/底部 5 项；auditor 20 项；engineer/viewer 种子权限 19 项（无 /users，有 /portal/suppliers 与新台账项）；匿名 2 项；
 *    供应商 2 项（供应商工作台 + 公开门户）与底部 2 项；
 * 4) aria-current：全部路由前缀映射表 + 未知路径不高亮 + /api/health、/api/v2/docs 精确匹配 + /finance/fixed-assets 仍高亮 finance。
 */

const SEED_PRINCIPAL = (role: keyof typeof ROLE_PERMISSION_SEED): Principal => ({
  userId: `USR-${role}`,
  role,
  permissions: ROLE_PERMISSION_SEED[role],
});

const ALL_ITEMS = NAV_GROUPS.flatMap((g) => g.items.map((item) => ({ ...item, group: g.title })));
const allVisibleItems = (vm: ReturnType<typeof buildNavVm>): Array<{ key: string; label: string; href: string; icon: string; current: boolean }> =>
  vm.groups.flatMap((g) => g.items.map((item) => ({ key: item.key, label: item.label, href: item.href, icon: item.icon, current: item.current })));

describe('导航数据源 NAV_GROUPS（5 组固定顺序 + 20 项）', () => {
  it('5 组固定顺序与标题：总览 / 日常业务 / 设备资产 / 经营协同 / 系统', () => {
    expect(NAV_GROUPS.map((g) => g.id)).toEqual(['overview', 'daily', 'assets', 'collaboration', 'system']);
    expect(NAV_GROUPS.map((g) => g.title)).toEqual(['总览', '日常业务', '设备资产', '经营协同', '系统']);
    expect(NAV_GROUPS.map((g) => g.items.length)).toEqual([1, 4, 6, 5, 4]);
    expect(ALL_ITEMS).toHaveLength(20);
  });

  it('20 项完整清单（key / label / href / icon / permission 与分组）', () => {
    const expected: Array<[string, string, string, string, string | null, string]> = [
      ['home', '工作台', '/', 'home', null, '总览'],
      ['approvals', '审批中心', '/approvals', 'approvals', 'approval:read', '日常业务'],
      ['workorders', '工单池', '/workorders', 'workorders', 'workorder:read', '日常业务'],
      ['inspections', '巡检管理', '/inspections', 'inspections', 'inspection:read', '日常业务'],
      ['notices', '通知公告', '/notices', 'notices', 'notice:read', '日常业务'],
      ['equipment', '医械台账', '/equipment', 'equipment', 'equipment:read', '设备资产'],
      ['non-medical-equipment', '非医设备台账', '/non-medical-equipment', 'equipment', 'non_medical_equipment:read', '设备资产'],
      ['terminals', '终端台账', '/terminals', 'equipment', 'terminal:read', '设备资产'],
      ['fixed-assets', '固定资产台账', '/fixed-assets', 'equipment', 'fixed_asset:read', '设备资产'],
      ['lifecycle', '生命周期', '/lifecycle', 'lifecycle', 'lifecycle:read', '设备资产'],
      ['incentive', '报修积分', '/incentive', 'incentive', 'incentive:read', '设备资产'],
      ['projects', '项目台账', '/projects', 'projects', 'project:read', '经营协同'],
      ['negotiations', '阳光议价', '/negotiations', 'negotiations', 'negotiation:read', '经营协同'],
      ['finance', '财务管理', '/finance', 'finance', 'finance:read', '经营协同'],
      ['portal', '供应商协同', '/portal/suppliers', 'portal', 'portal:read', '经营协同'],
      ['portal-public', '公开门户', '/portal/public', 'portal', null, '经营协同'],
      ['master-data', '基础档案', '/master-data', 'master-data', 'master:read', '系统'],
      ['users', '用户管理', '/users', 'users', 'users:read', '系统'],
      ['health', '系统状态', '/api/health', 'health', null, '系统'],
      ['docs', '接口文档', '/api/v2/docs', 'docs', null, '系统'],
    ];
    expect(ALL_ITEMS.map((i) => [i.key, i.label, i.href, i.icon, i.permission, i.group])).toEqual(expected);
    // 权限点均为 PERMISSIONS 目录常量
    const known = new Set<string>(Object.values(PERMISSIONS));
    for (const item of ALL_ITEMS) {
      if (item.permission !== null) expect(known.has(item.permission), `${item.key} 权限点未登记`).toBe(true);
    }
    // key 唯一
    expect(new Set(ALL_ITEMS.map((i) => i.key)).size).toBe(20);
  });

  it('图标名 ⊆ nav-icon.eta 现有 16 个命名图标（不新增图标名；共 17 个 svg 含 else 兜底）', () => {
    const icon = readFileSync('server/views/partials/nav-icon.eta', 'utf8');
    const names = new Set(ALL_ITEMS.map((i) => i.icon));
    expect(names.size).toBe(16);
    for (const name of names) expect(icon, `nav-icon 缺少 ${name}`).toContain(`it.icon === '${name}'`);
    expect((icon.match(/<svg\b/g) ?? []).length).toBe(17);
    // 供应商协同与公开门户共用 portal 图标；供应商工作台用 home 图标（不新增图标名）
    const supplierItems = SUPPLIER_NAV_GROUPS.flatMap((g) => g.items);
    expect(supplierItems.map((i) => [i.key, i.label, i.href, i.icon])).toEqual([
      [SUPPLIER_HOME_KEY, '供应商工作台', '/portal/supplier', 'home'],
      ['portal-public', '公开门户', '/portal/public', 'portal'],
    ]);
  });
});

describe('buildNavVm：角色过滤（管理员 / auditor / engineer / viewer / 匿名 / 供应商）', () => {
  it('管理员（全部权限）：5 组 20 项，含供应商协同与用户管理；底部 5 项顺序 首页/审批/设备/工单/档案', () => {
    const vm = buildNavVm({ principal: SEED_PRINCIPAL(ROLE_CODES.ADMIN), path: '/' });
    expect(vm.groups.map((g) => g.title)).toEqual(['总览', '日常业务', '设备资产', '经营协同', '系统']);
    const items = allVisibleItems(vm);
    expect(items.map((i) => i.href)).toEqual([
      '/',
      '/approvals',
      '/workorders',
      '/inspections',
      '/notices',
      '/equipment',
      '/non-medical-equipment',
      '/terminals',
      '/fixed-assets',
      '/lifecycle',
      '/incentive',
      '/projects',
      '/negotiations',
      '/finance',
      '/portal/suppliers',
      '/portal/public',
      '/master-data',
      '/users',
      '/api/health',
      '/api/v2/docs',
    ]);
    expect(items.filter((i) => i.current).map((i) => i.key)).toEqual(['home']);
    expect(vm.bottom.map((b) => [b.key, b.label, b.href, b.current])).toEqual([
      ['home', '首页', '/', true],
      ['approvals', '审批', '/approvals', false],
      ['equipment', '设备', '/equipment', false],
      ['workorders', '工单', '/workorders', false],
      ['master-data', '档案', '/master-data', false],
    ]);
    expect(BOTTOM_NAV_KEYS).toEqual(['home', 'approvals', 'equipment', 'workorders', 'master-data']);
  });

  it('auditor 种子权限（含 users:read + portal:read + 三新台账 read）：20 项全可见（与管理员同导航）', () => {
    const vm = buildNavVm({ principal: SEED_PRINCIPAL(ROLE_CODES.AUDITOR), path: '/approvals' });
    const items = allVisibleItems(vm);
    expect(items).toHaveLength(20);
    expect(items.some((i) => i.href === '/users')).toBe(true);
    expect(items.some((i) => i.href === '/portal/suppliers')).toBe(true);
    expect(items.filter((i) => i.current).map((i) => i.key)).toEqual(['approvals']);
  });

  it('engineer 种子权限：19 项（无用户管理，含供应商协同/公开门户与新台账项）；空组不渲染', () => {
    const vm = buildNavVm({ principal: SEED_PRINCIPAL(ROLE_CODES.ENGINEER), path: '/portal/suppliers' });
    const items = allVisibleItems(vm);
    expect(items).toHaveLength(19);
    expect(items.some((i) => i.href === '/users')).toBe(false);
    expect(items.some((i) => i.href === '/non-medical-equipment')).toBe(true);
    expect(items.some((i) => i.href === '/terminals')).toBe(true);
    expect(items.some((i) => i.href === '/fixed-assets')).toBe(true);
    expect(items.some((i) => i.href === '/portal/suppliers')).toBe(true);
    expect(items.some((i) => i.href === '/portal/public')).toBe(true);
    expect(vm.groups.find((g) => g.title === '系统')?.items.map((i) => i.key)).toEqual(['master-data', 'health', 'docs']);
    expect(items.filter((i) => i.current).map((i) => i.key)).toEqual(['portal']);
    // 底部仍为 5 项（engineer 有 workorder:read / master:read）
    expect(vm.bottom.map((b) => b.href)).toEqual(['/', '/approvals', '/equipment', '/workorders', '/master-data']);
  });

  it('viewer 种子权限：19 项（无 /users，含 /portal/suppliers 与新台账项）；仅 approval:read 时只保留 工作台+审批中心+公开门户+系统状态+接口文档，底部取 首页+审批', () => {
    const vm = buildNavVm({ principal: SEED_PRINCIPAL(ROLE_CODES.VIEWER), path: '/projects/PRJ-1' });
    const items = allVisibleItems(vm);
    expect(items).toHaveLength(19);
    expect(items.some((i) => i.href === '/users')).toBe(false);
    expect(items.some((i) => i.href === '/portal/suppliers')).toBe(true);
    expect(items.some((i) => i.href === '/non-medical-equipment')).toBe(true);
    expect(items.some((i) => i.href === '/terminals')).toBe(true);
    expect(items.some((i) => i.href === '/fixed-assets')).toBe(true);
    expect(items.filter((i) => i.current).map((i) => i.key)).toEqual(['projects']);
    // 每个分组只保留可见项；无空组
    for (const g of vm.groups) expect(g.items.length).toBeGreaterThan(0);

    const minimal = buildNavVm({ principal: { userId: 'USR-MIN', role: 'viewer', permissions: ['approval:read'] }, path: '/approvals' });
    expect(minimal.groups.map((g) => [g.title, g.items.map((i) => i.label)])).toEqual([
      ['总览', ['工作台']],
      ['日常业务', ['审批中心']],
      ['经营协同', ['公开门户']],
      ['系统', ['系统状态', '接口文档']],
    ]);
    // 主站底部候选：首页 + 审批（2 项，不再追加公开门户）
    expect(minimal.bottom.map((b) => [b.href, b.label, b.current])).toEqual([
      ['/', '首页', false],
      ['/approvals', '审批', true],
    ]);
    // 无任何权限的登录用户：主站底部候选仅首页（1 项 < 2）→ 追加公开门户
    const none = buildNavVm({ principal: { userId: 'USR-NONE', role: 'custom', permissions: [] }, path: '/portal/public' });
    expect(none.bottom.map((b) => [b.href, b.label, b.current])).toEqual([
      ['/', '首页', false],
      ['/portal/public', '公开门户', true],
    ]);
  });

  it('匿名：只显示 工作台 + 公开门户（可分别置于 总览 / 经营协同，其余空组不渲染）；底部 2 项', () => {
    for (const input of [{}, { principal: null }, { anonymous: true, principal: SEED_PRINCIPAL(ROLE_CODES.ADMIN) }, { principal: { userId: '', role: 'anonymous', permissions: [] } }]) {
      const vm = buildNavVm({ ...input, path: '/' });
      expect(vm.groups.map((g) => [g.id, g.title, g.items.map((i) => [i.label, i.href, i.current])])).toEqual([
        ['overview', '总览', [['工作台', '/', true]]],
        ['collaboration', '经营协同', [['公开门户', '/portal/public', false]]],
      ]);
      expect(vm.bottom.map((b) => [b.key, b.label, b.href, b.current])).toEqual([
        ['home', '首页', '/', true],
        ['portal-public', '公开门户', '/portal/public', false],
      ]);
    }
  });

  it('供应商账号（isSupplier）：侧栏仅 供应商工作台 + 公开门户（不出现院内菜单）；底部 2 项；current 按路径', () => {
    const eng = SEED_PRINCIPAL(ROLE_CODES.ENGINEER);
    const vm = buildNavVm({ principal: eng, path: '/portal/supplier/orders', isSupplier: true });
    expect(vm.groups.map((g) => g.title)).toEqual(['供应商协同']);
    expect(vm.groups[0]?.items.map((i) => [i.key, i.label, i.href, i.icon, i.current])).toEqual([
      [SUPPLIER_HOME_KEY, '供应商工作台', '/portal/supplier', 'home', true],
      ['portal-public', '公开门户', '/portal/public', 'portal', false],
    ]);
    expect(vm.bottom.map((b) => [b.key, b.label, b.href, b.current])).toEqual([
      [SUPPLIER_HOME_KEY, '工作台', '/portal/supplier', true],
      ['portal-public', '公开门户', '/portal/public', false],
    ]);
    // 未登录时 isSupplier 不生效（匿名仍为 工作台 + 公开门户）
    const anonSupplier = buildNavVm({ principal: null, path: '/portal/supplier', isSupplier: true });
    expect(allVisibleItems(anonSupplier).map((i) => i.href)).toEqual(['/', '/portal/public']);
    // isSupplierNavPath：/portal/supplier 与 /portal/supplier/* 命中，/portal/suppliers 不命中
    expect(isSupplierNavPath('/portal/supplier')).toBe(true);
    expect(isSupplierNavPath('/portal/supplier/profile')).toBe(true);
    expect(isSupplierNavPath('/portal/supplier/orders?page=2')).toBe(true);
    expect(isSupplierNavPath('/portal/suppliers')).toBe(false);
    expect(isSupplierNavPath('/portal/suppliers/PSP-000001')).toBe(false);
    expect(isSupplierNavPath('/portal')).toBe(false);
  });

  it('权限按 hasPermission 逐项过滤：无任何权限的登录用户只看到 无权限限制项（工作台/公开门户/系统状态/接口文档）', () => {
    const principal: Principal = { userId: 'USR-NONE', role: 'custom', permissions: [] };
    const vm = buildNavVm({ principal, path: '/master-data' });
    expect(allVisibleItems(vm).map((i) => [i.key, i.href, i.current])).toEqual([
      ['home', '/', false],
      ['portal-public', '/portal/public', false],
      ['health', '/api/health', false],
      ['docs', '/api/v2/docs', false],
    ]);
    // 与 hasPermission 一致：有 portal:read 即显示 供应商协同
    const withPortal = { ...principal, permissions: [PERMISSIONS.PORTAL_READ] };
    expect(hasPermission(withPortal, PERMISSIONS.PORTAL_READ)).toBe(true);
    expect(allVisibleItems(buildNavVm({ principal: withPortal, path: '/' })).some((i) => i.href === '/portal/suppliers')).toBe(true);
    // 0016：三个新台账权限点各自独立控制对应菜单项
    for (const [perm, href] of [
      [PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ, '/non-medical-equipment'],
      [PERMISSIONS.TERMINAL_READ, '/terminals'],
      [PERMISSIONS.FIXED_ASSET_READ, '/fixed-assets'],
    ] as const) {
      expect(allVisibleItems(buildNavVm({ principal: { ...principal, permissions: [perm] }, path: '/' })).some((i) => i.href === href), perm).toBe(true);
    }
  });
});

describe('buildNavVm：aria-current 路径映射', () => {
  const cases: Array<[string, string | null]> = [
    ['/', 'home'],
    ['/?tab=x', 'home'],
    ['/approvals', 'approvals'],
    ['/approvals/APR-1', 'approvals'],
    ['/approvals/new', 'approvals'],
    ['/workorders', 'workorders'],
    ['/workorders/WO-1/edit', 'workorders'],
    ['/workorders/new', 'workorders'],
    ['/inspections', 'inspections'],
    ['/inspections/plans', 'inspections'],
    ['/inspections/tasks/T-1', 'inspections'],
    ['/inspection-risks', 'inspections'],
    ['/inspection-risks/RISK-1', 'inspections'],
    ['/notices', 'notices'],
    ['/notices/N-1/edit', 'notices'],
    ['/equipment', 'equipment'],
    ['/equipment/EQ-1', 'equipment'],
    ['/non-medical-equipment', 'non-medical-equipment'],
    ['/non-medical-equipment/NME-1', 'non-medical-equipment'],
    ['/terminals', 'terminals'],
    ['/terminals/TRM-1', 'terminals'],
    ['/fixed-assets', 'fixed-assets'],
    ['/fixed-assets/FAC-1', 'fixed-assets'],
    ['/lifecycle', 'lifecycle'],
    ['/lifecycle/spare-parts', 'lifecycle'],
    ['/incentive', 'incentive'],
    ['/incentive/leaderboard', 'incentive'],
    ['/incentive/points/ledger', 'incentive'],
    ['/projects', 'projects'],
    ['/projects/PRJ-1/edit', 'projects'],
    ['/key-projects', 'projects'],
    ['/key-projects/PRJ-1', 'projects'],
    ['/tenders', 'projects'],
    ['/tenders/T-1', 'projects'],
    ['/negotiations', 'negotiations'],
    ['/negotiations/NEG-1/room', 'negotiations'],
    ['/finance', 'finance'],
    ['/finance/budgets', 'finance'],
    ['/finance/fixed-assets', 'finance'],
    ['/finance/fixed-assets/FA-1', 'finance'],
    ['/finance/invoices/new', 'finance'],
    ['/portal', 'portal'],
    ['/portal/contents', 'portal'],
    ['/portal/contents/C-1/edit', 'portal'],
    ['/portal/announcements', 'portal'],
    ['/portal/announcements/A-1/edit', 'portal'],
    ['/portal/contacts', 'portal'],
    ['/portal/messages', 'portal'],
    ['/portal/orders', 'portal'],
    ['/portal/invoices', 'portal'],
    ['/portal/feedback', 'portal'],
    ['/portal/suppliers', 'portal'],
    ['/portal/suppliers/PSP-1', 'portal'],
    ['/portal/public', 'portal-public'],
    ['/portal/public/announcements', 'portal-public'],
    ['/portal/public/contents/about', 'portal-public'],
    ['/portal/supplier', SUPPLIER_HOME_KEY],
    ['/portal/supplier/profile', SUPPLIER_HOME_KEY],
    ['/portal/supplier/orders?page=1', SUPPLIER_HOME_KEY],
    ['/master-data', 'master-data'],
    ['/master-data?tab=departments', 'master-data'],
    ['/users', 'users'],
    ['/users?tab=roles', 'users'],
    ['/api/health', 'health'],
    ['/api/v2/docs', 'docs'],
    ['/change-password', null],
    ['/unknown/path', null],
    ['/api/health/extra', null],
    ['/api/v2/docs/extra', null],
  ];
  it('resolveNavCurrentKey 路径前缀/精确匹配表', () => {
    for (const [path, key] of cases) expect(resolveNavCurrentKey(path), path).toBe(key);
  });

  it('buildNavVm：仅当前项 current=true（管理员）；公开门户与供应商协同独立高亮；/portal/suppliers 不高亮公开门户；/finance/fixed-assets 高亮 finance 而非 fixed-assets', () => {
    const admin = SEED_PRINCIPAL(ROLE_CODES.ADMIN);
    for (const path of ['/portal/suppliers', '/portal/announcements', '/portal']) {
      const vm = buildNavVm({ principal: admin, path });
      expect(vm.groups.flatMap((g) => g.items).filter((i) => i.current).map((i) => i.key), path).toEqual(['portal']);
    }
    for (const path of ['/portal/public', '/portal/public/announcements']) {
      const vm = buildNavVm({ principal: admin, path });
      expect(vm.groups.flatMap((g) => g.items).filter((i) => i.current).map((i) => i.key), path).toEqual(['portal-public']);
    }
    for (const path of ['/projects', '/key-projects', '/tenders/1']) {
      const vm = buildNavVm({ principal: admin, path });
      expect(vm.groups.flatMap((g) => g.items).filter((i) => i.current).map((i) => i.key), path).toEqual(['projects']);
    }
    for (const path of ['/finance/fixed-assets', '/finance/fixed-assets/FA-1']) {
      const vm = buildNavVm({ principal: admin, path });
      expect(vm.groups.flatMap((g) => g.items).filter((i) => i.current).map((i) => i.key), path).toEqual(['finance']);
    }
    for (const path of ['/non-medical-equipment', '/non-medical-equipment/NME-1', '/terminals/TRM-1', '/fixed-assets/FAC-1']) {
      const vm = buildNavVm({ principal: admin, path });
      expect(vm.groups.flatMap((g) => g.items).filter((i) => i.current).map((i) => i.key), path).toEqual([resolveNavCurrentKey(path)]);
    }
    // 未知路径不高亮；底部导航同键高亮
    const unknown = buildNavVm({ principal: admin, path: '/change-password' });
    expect(unknown.groups.flatMap((g) => g.items).filter((i) => i.current)).toEqual([]);
    expect(unknown.bottom.filter((b) => b.current)).toEqual([]);
    const wo = buildNavVm({ principal: admin, path: '/workorders/WO-1' });
    expect(wo.bottom.filter((b) => b.current).map((b) => b.key)).toEqual(['workorders']);
    // /api/health、/api/v2/docs 精确匹配：不高亮底部导航
    expect(buildNavVm({ principal: admin, path: '/api/health' }).bottom.filter((b) => b.current)).toEqual([]);
    expect(buildNavVm({ principal: admin, path: '/api/v2/docs' }).bottom.filter((b) => b.current)).toEqual([]);
  });
});
