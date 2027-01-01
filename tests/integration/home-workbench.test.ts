import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import pg from 'pg';
import { createHarness, login, rawLogin, sessionCookie, getTestHash, IT_ENV, type TestHarness } from './auth-fixture.js';
import { validCreate, createAs } from './approvals-fixture.js';
import { buildApp } from '../../server/app.js';
import { createLogger } from '../../server/shared/logger.js';
import { AuthService } from '../../server/modules/auth/service.js';
import { SESSION_COOKIE } from '../../server/modules/auth/constants.js';

/**
 * 首页工作台集成测试（真实 PG app 角色 + buildApp + 会话）：
 * 1) engineer 有 pending 待办（admin 发起并提交 pending_dept，排除本人申请）→ 工作台“我的待办”显示标题/类型/状态/提交人/详情链接；
 * 2) viewer 无待办 → “暂无待办”“暂无发起的申请”空态，且无“发起申请”入口；
 * 3) admin “我发起的”显示自己提交的申请 + 全部链接；
 * 4) 匿名不查审批（无工作台/无审批数据，仍为系统状态页）；
 * 5) mustChangePassword 用户首页仍显示首次登录提示/去修改密码/登出表单，不渲染工作台；
 * 6) 审批数据查询失败（坏 pool）时首页 200 降级空态 + 警告，不 500；
 * 7) aria-current 按 path 前缀高亮（projects/key-projects/tenders/finance/incentive/inspections/master-data/users/portal 管理页/公开门户独立高亮）；
 * 8) 供应商账号（/portal/supplier*，含未绑定 409）侧栏仅 供应商工作台 + 公开门户，底部 2 项，不出现院内菜单。
 */

let h: TestHarness;
let admin: string;
let engineer: string;
let viewer: string;
let approvalId = '';

beforeAll(async () => {
  h = await createHarness();
  admin = await login(h.app, 'it_admin');
  engineer = await login(h.app, 'it_engineer');
  viewer = await login(h.app, 'it_viewer');
  const created = await createAs(h, admin, validCreate({ title: '工作台待办测试 · DR 球管增配', submit: true }), `it-home-create-${Date.now()}`);
  approvalId = created.id;
});

afterAll(async () => {
  await h.close();
});

describe('首页工作台（集成）', () => {
  it('匿名：仍为系统状态页，不展示工作台/审批数据；导航仅 工作台 + 公开门户，无模块入口面板', async () => {
    const res = await h.app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<h1 id="home-title">系统状态</h1>');
    expect(res.body).toContain('当前未登录');
    expect(res.body).not.toContain('我的待办');
    expect(res.body).not.toContain('我发起的');
    expect(res.body).not.toContain(approvalId);
    expect(res.body).not.toContain('/public/css/approvals.css');
    expect(res.body).not.toContain('href="/workorders"');
    // 匿名导航：侧栏仅 工作台 + 公开门户（底部同样 2 项）；entries 为空时隐藏模块入口面板
    expect(res.body).toContain('<span>工作台</span>');
    expect(res.body).toContain('<span>公开门户</span>');
    const sidebar = res.body.slice(res.body.indexOf('<nav class="nav"'), res.body.indexOf('</nav>', res.body.indexOf('<nav class="nav"')));
    expect((sidebar.match(/<a\b/g) ?? []).length).toBe(2);
    expect(sidebar).toContain('href="/"');
    expect(sidebar).toContain('href="/portal/public"');
    expect(sidebar).not.toContain('href="/approvals"');
    expect(res.body).not.toContain('模块入口');
    expect(res.body).not.toContain('aria-labelledby="entries-title"');
    expect(res.body).not.toContain('href="/change-password"');
    const bottom = res.body.slice(res.body.indexOf('<nav class="bottom-nav"'), res.body.indexOf('</nav>', res.body.indexOf('<nav class="bottom-nav"')));
    expect(bottom).toContain('href="/"');
    expect(bottom).toContain('href="/portal/public"');
    expect((bottom.match(/<a\b/g) ?? []).length).toBe(2);
  });

  it('engineer：我的待办显示 pending_dept 审批（标题/类型/状态/提交人/时间/详情链接），含发起申请入口', async () => {
    const res = await h.app.inject({ method: 'GET', url: '/', headers: sessionCookie(engineer) });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const html = res.body;
    expect(html).toContain('<h1 id="home-title">工作台</h1>');
    expect(html).toContain('已登录');
    expect(html).toContain('it_engineer');
    expect(html).toContain('我的待办');
    expect(html).toContain('工作台待办测试 · DR 球管增配');
    expect(html).toContain('采购增配');
    expect(html).toContain('待科室审批');
    expect(html).toContain('提交人：it_admin');
    expect(html).toContain(`href="/approvals/${approvalId}"`);
    expect(html).toMatch(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
    expect(html).not.toContain('暂无待办');
    // engineer 有 approval:create → hero 动作区「发起申请」+ 页头账户区「修改密码」；首页 entries 不再含 /approvals/new、/workorders/new、/change-password
    expect(html).toContain('href="/approvals/new"');
    expect(html).toContain('href="/change-password"');
    expect(html).toContain('class="topbar-account" href="/change-password"');
    expect(html).toContain('href="/approvals?tab=my_submitted"');
    expect(html).toContain('href="/workorders"');
    expect(html).not.toContain('href="/workorders/new"');
    expect(html).toContain('工单池');
    expect(html).toContain('<span>工单池</span>');
    const hero = html.slice(html.indexOf('class="hero-actions"'), html.indexOf('</div>', html.indexOf('class="hero-actions"')));
    expect(hero).toContain('<a class="button button-primary" href="/approvals/new">发起申请</a>');
    expect(hero).toContain('action="/logout"');
    const entries = html.slice(html.indexOf('aria-labelledby="entries-title"'), html.indexOf('</section>', html.indexOf('aria-labelledby="entries-title"')));
    expect(entries).not.toContain('href="/approvals/new"');
    expect(entries).not.toContain('href="/workorders/new"');
    expect(entries).not.toContain('href="/change-password"');
    // S5 模块入口与顶部导航（engineer 种子权限有各模块 read 与 portal:read，无 users:read）
    for (const href of ['/inspections', '/lifecycle', '/projects', '/finance', '/negotiations', '/portal/public', '/portal/suppliers', '/incentive']) {
      expect(html).toContain(`href="${href}"`);
    }
    expect(html).toContain('<span>巡检管理</span>');
    expect(html).toContain('<span>生命周期</span>');
    expect(html).toContain('<span>项目台账</span>');
    expect(html).toContain('<span>阳光议价</span>');
    expect(html).toContain('<span>公开门户</span>');
    expect(html).toContain('<span>财务管理</span>');
    expect(html).toContain('<span>报修积分</span>');
    // 5 组标题固定顺序；engineer 无 users:read → 系统组只有 基础档案/系统状态/接口文档
    const titles = [...html.matchAll(/<p class="nav-title">([^<]+)<\/p>/g)].map((m) => m[1]);
    expect(titles).toEqual(['总览', '日常业务', '设备资产', '经营协同', '系统']);
    const sidebar = html.slice(html.indexOf('<nav class="nav"'), html.indexOf('</nav>', html.indexOf('<nav class="nav"')));
    expect(sidebar).toContain('<span>基础档案</span>');
    expect(sidebar).toContain('<span>系统状态</span>');
    expect(sidebar).toContain('<span>接口文档</span>');
    expect(sidebar).not.toContain('用户管理');
    expect(sidebar).toContain('<a aria-current="page" href="/">');
    expect((sidebar.match(/<a\b/g) ?? []).length).toBe(16);
    expect(html).toMatch(/<details[^>]*>[\s\S]*<summary>系统状态<\/summary>[\s\S]*运行正常/);
    expect(html).not.toContain('审批数据暂时不可用');
    // P2 工作台统计卡：4 张卡渲染，数值来自现有工作台数据
    expect(html).toContain('aria-labelledby="stats-title"');
    expect(html).toContain('工作台概览');
    expect(html).toContain('class="workbench-stat-grid"');
    expect(html).toMatch(/class="workbench-stat workbench-stat-[a-z]+" href="\/approvals"[\s\S]*?我的待办[\s\S]*?workbench-stat-value">\d+</);
    expect(html).toContain('href="/notices"');
    expect(html).toContain('未读公告');
    expect(html).toContain('href="/workorders"');
  });

  it('viewer：无待办空态（暂无待办 / 暂无发起的申请），无发起申请入口，不报错', async () => {
    const res = await h.app.inject({ method: 'GET', url: '/', headers: sessionCookie(viewer) });
    expect(res.statusCode).toBe(200);
    const html = res.body;
    expect(html).toContain('<h1 id="home-title">工作台</h1>');
    expect(html).toContain('我的待办（0）');
    expect(html).toContain('暂无待办');
    expect(html).toContain('暂无发起的申请');
    expect(html).toContain('前往审批中心');
    expect(html).not.toContain('href="/approvals/new"');
    expect(html).not.toContain('发起申请');
    expect(html).toContain('href="/approvals"');
    expect(html).toContain('href="/api/health"');
    expect(html).toContain('href="/api/v2/docs"');
    // viewer 有 workorder:read 无 workorder:write → 工单池面板与导航，但无报修入口；entries 与侧栏同源（含 portal/suppliers 与基础档案，无用户管理）
    expect(html).toContain('href="/workorders"');
    expect(html).toContain('工单池');
    expect(html).not.toContain('href="/workorders/new"');
    // viewer 种子权限有 S5 模块 read 与 portal:read → 模块入口与顶部导航可见
    for (const href of ['/inspections', '/lifecycle', '/projects', '/finance', '/negotiations', '/portal/public', '/portal/suppliers', '/incentive', '/master-data']) {
      expect(html).toContain(`href="${href}"`);
    }
    expect(html).toContain('<span>工单池</span>');
    expect(html).toContain('<span>巡检管理</span>');
    expect(html).toContain('<span>生命周期</span>');
    expect(html).toContain('<span>项目台账</span>');
    expect(html).toContain('<span>财务管理</span>');
    expect(html).toContain('<span>基础档案</span>');
    expect(html).not.toContain('href="/users"');
    const entries = html.slice(html.indexOf('aria-labelledby="entries-title"'), html.indexOf('</section>', html.indexOf('aria-labelledby="entries-title"')));
    expect(entries).toContain('href="/portal/suppliers"');
    expect(entries).toContain('href="/api/health"');
    expect(entries).toContain('href="/api/v2/docs"');
    expect(entries).not.toContain('href="/users"');
    expect(html).not.toContain(approvalId);
  });

  it('admin：我发起的显示自己提交的申请与全部链接；侧栏 17 项、模块入口 16 项（与侧栏同序，去掉工作台自身）', async () => {
    const res = await h.app.inject({ method: 'GET', url: '/', headers: sessionCookie(admin) });
    expect(res.statusCode).toBe(200);
    const html = res.body;
    expect(html).toContain('我发起的');
    expect(html).toContain('工作台待办测试 · DR 球管增配');
    expect(html).toContain('href="/approvals?tab=my_submitted"');
    expect(html).toContain('href="/approvals/new"');
    expect(html).not.toContain('暂无发起的申请');
    // admin 不能审批本人申请：待办列表不含自己发起的
    expect(html).toContain('暂无待办');
    const sidebar = html.slice(html.indexOf('<nav class="nav"'), html.indexOf('</nav>', html.indexOf('<nav class="nav"')));
    expect((sidebar.match(/<a\b/g) ?? []).length).toBe(17);
    expect(sidebar).toContain('<span>用户管理</span>');
    expect(sidebar).toContain('<span>供应商协同</span>');
    expect(sidebar).toContain('<a aria-current="page" href="/">');
    const entries = html.slice(html.indexOf('aria-labelledby="entries-title"'), html.indexOf('</section>', html.indexOf('aria-labelledby="entries-title"')));
    expect([...entries.matchAll(/<a class="button" href="([^"]+)"/g)].map((m) => m[1])).toEqual([
      '/approvals',
      '/workorders',
      '/inspections',
      '/notices',
      '/equipment',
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
    // 顶栏账户区：登录态显示「修改密码」链接；entries 面板不再含修改密码
    expect(html).toContain('<a class="topbar-account" href="/change-password">修改密码</a>');
    expect(entries).not.toContain('/change-password');
    expect(entries).not.toContain('/approvals/new');
  });

  it('mustChangePassword 用户：首页显示首次登录提示/去修改密码/登出表单，不渲染工作台', async () => {
    const id = 'USR-T-HOME-FIRST';
    const username = 'it_home_first';
    await h.pool.query('DELETE FROM auth_sessions WHERE user_id = $1', [id]);
    await h.pool.query('DELETE FROM user_roles WHERE user_id = $1', [id]);
    await h.pool.query('DELETE FROM users WHERE id = $1', [id]);
    await h.pool.query(`INSERT INTO users (id, username, display_name, password_hash, must_change_password, is_active) VALUES ($1, $2, $2, $3, true, true)`, [id, username, await getTestHash()]);
    await h.pool.query(`INSERT INTO user_roles (user_id, role_code) VALUES ($1, 'engineer')`, [id]);
    try {
      const out = await rawLogin(h.app, username);
      expect(out.statusCode).toBe(200);
      const res = await h.app.inject({ method: 'GET', url: '/', headers: { cookie: `${SESSION_COOKIE}=${out.token}` } });
      expect(res.statusCode).toBe(200);
      const html = res.body;
      expect(html).toContain('<h1 id="home-title">工作台</h1>');
      expect(html).toContain('已登录');
      expect(html).toContain('it_home_first');
      expect(html).toContain('首次登录需修改密码');
      expect(html).toContain('去修改密码');
      expect(html).toMatch(/<form method="post" action="\/logout" class="inline-form">[\s\S]*?<button type="submit" class="button">退出登录<\/button>/);
      expect(html).not.toContain('我的待办');
      expect(html).not.toContain('我发起的');
      // mustChangePassword 最小导航（等价匿名）：侧栏仅 工作台 + 公开门户，不暴露模块
      const sidebar = html.slice(html.indexOf('<nav class="nav"'), html.indexOf('</nav>', html.indexOf('<nav class="nav"')));
      expect((sidebar.match(/<a\b/g) ?? []).length).toBe(2);
      expect(sidebar).toContain('<span>工作台</span>');
      expect(sidebar).toContain('<span>公开门户</span>');
      expect(sidebar).not.toContain('href="/approvals"');
      expect(html).not.toContain('aria-labelledby="entries-title"');
    } finally {
      await h.pool.query('DELETE FROM outbox_events WHERE entity_id = $1 OR entity_id IN (SELECT id FROM auth_sessions WHERE user_id = $1)', [id]);
      await h.pool.query('DELETE FROM audit_logs WHERE actor_id = $1 OR entity_id = $1 OR entity_id IN (SELECT id FROM auth_sessions WHERE user_id = $1)', [id]);
      await h.pool.query('DELETE FROM auth_sessions WHERE user_id = $1', [id]);
      await h.pool.query('DELETE FROM user_roles WHERE user_id = $1', [id]);
      await h.pool.query('DELETE FROM users WHERE id = $1', [id]);
    }
  });

  it('aria-current：projects/key-projects/tenders、finance、incentive、inspections、master-data、users、portal 管理页高亮对应菜单；公开门户独立高亮；匿名 /portal/public 仅 工作台+公开门户', async () => {
    const cases: Array<[string, string]> = [
      ['/projects', '/projects'],
      ['/key-projects', '/projects'],
      ['/tenders', '/projects'],
      ['/finance', '/finance'],
      ['/incentive', '/incentive'],
      ['/inspections', '/inspections'],
      ['/master-data', '/master-data'],
      ['/users', '/users'],
      ['/portal', '/portal/suppliers'],
      ['/portal/announcements', '/portal/suppliers'],
      ['/portal/suppliers', '/portal/suppliers'],
      ['/portal/public', '/portal/public'],
    ];
    for (const [path, href] of cases) {
      const res = await h.app.inject({ method: 'GET', url: path, headers: sessionCookie(admin) });
      expect(res.statusCode, path).toBe(200);
      const sidebar = res.body.slice(res.body.indexOf('<nav class="nav"'), res.body.indexOf('</nav>', res.body.indexOf('<nav class="nav"')));
      expect([...sidebar.matchAll(/<a aria-current="page" href="([^"]+)"/g)].map((m) => m[1]), path).toEqual([href]);
      expect(sidebar, path).toContain('<span>供应商协同</span>');
      expect(sidebar, path).toContain('<span>公开门户</span>');
    }
    // 匿名公开门户：仅 工作台 + 公开门户；公开门户高亮（供应商协同不可见）
    const anon = await h.app.inject({ method: 'GET', url: '/portal/public' });
    expect(anon.statusCode).toBe(200);
    const sidebar = anon.body.slice(anon.body.indexOf('<nav class="nav"'), anon.body.indexOf('</nav>', anon.body.indexOf('<nav class="nav"')));
    expect((sidebar.match(/<a\b/g) ?? []).length).toBe(2);
    expect([...sidebar.matchAll(/<a[^>]*aria-current="page"[^>]*href="([^"]+)"/g)].map((m) => m[1])).toEqual(['/portal/public']);
    expect(sidebar).not.toContain('供应商协同');
    const bottom = anon.body.slice(anon.body.indexOf('<nav class="bottom-nav"'), anon.body.indexOf('</nav>', anon.body.indexOf('<nav class="bottom-nav"')));
    expect([...bottom.matchAll(/<a[^>]*aria-current="page"[^>]*href="([^"]+)"/g)].map((m) => m[1])).toEqual(['/portal/public']);
    expect(anon.body).not.toContain('href="/change-password"');
  });

  it('供应商账号（/portal/supplier*）：侧栏仅 供应商工作台 + 公开门户（不出现院内菜单），底部 2 项；未绑定 409 页面同样走供应商导航', async () => {
    // 未绑定（engineer 有 portal:supplier 但未绑定）→ 409 页面仍按 /portal/supplier 路径走供应商导航
    const unbound = await h.app.inject({ method: 'GET', url: '/portal/supplier', headers: sessionCookie(engineer) });
    expect(unbound.statusCode).toBe(409);
    const unboundSidebar = unbound.body.slice(unbound.body.indexOf('<nav class="nav"'), unbound.body.indexOf('</nav>', unbound.body.indexOf('<nav class="nav"')));
    expect((unboundSidebar.match(/<a\b/g) ?? []).length).toBe(2);
    expect(unboundSidebar).toContain('<span>供应商工作台</span>');
    expect(unboundSidebar).toContain('<span>公开门户</span>');
    expect(unboundSidebar).not.toContain('/approvals');
    expect(unboundSidebar).not.toContain('/workorders');

    const id = 'USR-T-HOME-SUP';
    const username = 'it_home_sup';
    const supId = 'SUP-HOMENAV01';
    const profileId = 'PSP-HOMENAV01';
    const accountId = 'PSA-HOMENAV01';
    const cleanup = async (): Promise<void> => {
      const sessions = 'SELECT id FROM auth_sessions WHERE user_id = $1';
      await h.pool.query(`DELETE FROM audit_logs WHERE actor_id = $1 OR entity_id = $1 OR entity_id IN (${sessions})`, [id]);
      await h.pool.query(`DELETE FROM outbox_events WHERE entity_id = $1 OR entity_id IN (${sessions})`, [id]);
      await h.pool.query('DELETE FROM auth_sessions WHERE user_id = $1', [id]);
      await h.pool.query('DELETE FROM portal_supplier_accounts WHERE id = $1', [accountId]);
      await h.pool.query('DELETE FROM portal_supplier_profiles WHERE id = $1', [profileId]);
      await h.pool.query('DELETE FROM suppliers WHERE id = $1', [supId]);
      await h.pool.query('DELETE FROM user_roles WHERE user_id = $1', [id]);
      await h.pool.query('DELETE FROM users WHERE id = $1', [id]);
    };
    await cleanup();
    try {
      await h.pool.query(`INSERT INTO users (id, username, display_name, password_hash, must_change_password, is_active) VALUES ($1, $2, $2, $3, false, true)`, [id, username, await getTestHash()]);
      await h.pool.query(`INSERT INTO user_roles (user_id, role_code) VALUES ($1, 'engineer')`, [id]);
      await h.pool.query(`INSERT INTO suppliers (id, code, name) VALUES ($1, 'HOMENAV01', '导航测试供应商')`, [supId]);
      await h.pool.query(`INSERT INTO portal_supplier_profiles (id, supplier_id, display_name, created_by) VALUES ($1, $2, '导航测试供应商', 'USR-T-ADMIN')`, [profileId, supId]);
      await h.pool.query(`INSERT INTO portal_supplier_accounts (id, supplier_id, user_id, created_by) VALUES ($1, $2, $3, 'USR-T-ADMIN')`, [accountId, supId, id]);
      const token = await login(h.app, username);
      for (const path of ['/portal/supplier', '/portal/supplier/profile']) {
        const res = await h.app.inject({ method: 'GET', url: path, headers: sessionCookie(token) });
        expect(res.statusCode, path).toBe(200);
        const sidebar = res.body.slice(res.body.indexOf('<nav class="nav"'), res.body.indexOf('</nav>', res.body.indexOf('<nav class="nav"')));
        expect((sidebar.match(/<a\b/g) ?? []).length, path).toBe(2);
        expect(sidebar).toContain('<a aria-current="page" href="/portal/supplier">');
        expect(sidebar).toContain('<span>供应商工作台</span>');
        expect(sidebar).toContain('href="/portal/public"');
        expect(sidebar).toContain('<span>公开门户</span>');
        for (const forbidden of ['/approvals', '/workorders', '/equipment', '/master-data', '/finance', '/users', '/notices']) {
          expect(sidebar, `${path} 不应出现院内菜单 ${forbidden}`).not.toContain(forbidden);
        }
        expect(res.body).not.toContain('用户管理');
        const bottom = res.body.slice(res.body.indexOf('<nav class="bottom-nav"'), res.body.indexOf('</nav>', res.body.indexOf('<nav class="bottom-nav"')));
        expect([...bottom.matchAll(/<a[^>]*href="([^"]+)"/g)].map((m) => m[1]), path).toEqual(['/portal/supplier', '/portal/public']);
        expect(bottom).toContain('<a aria-current="page" href="/portal/supplier">工作台</a>');
        expect(bottom).toContain('<a href="/portal/public">公开门户</a>');
        // 顶栏账户区：登录态仍显示修改密码链接
        expect(res.body).toContain('<a class="topbar-account" href="/change-password">修改密码</a>');
      }
    } finally {
      await cleanup();
    }
  });

  it('审批数据查询失败（坏 pool）：首页 200 降级空态 + 警告，不 500', async () => {
    const goodPool = new pg.Pool({ connectionString: process.env.DATABASE_URL as string, max: 2 });
    const brokenPool = new pg.Pool({ connectionString: 'postgres://medtech_v2_app:wrong@127.0.0.1:1/none', connectionTimeoutMillis: 300 });
    const authService = new AuthService({ pool: goodPool, env: IT_ENV });
    const app = await buildApp({ env: IT_ENV, logger: createLogger({ level: 'silent' }), pool: brokenPool, authService });
    app.decorate('pg', goodPool);
    await app.ready();
    try {
      const res = await app.inject({ method: 'GET', url: '/', headers: sessionCookie(engineer) });
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain('<h1 id="home-title">工作台</h1>');
      expect(res.body).toContain('审批数据暂时不可用');
      expect(res.body).toContain('暂无待办');
      expect(res.body).toContain('暂无发起的申请');
      expect(res.body).toContain('<summary>系统状态</summary>');
      expect(res.body).toContain('运行正常');
      // workorders 查询同样降级：不 500、不显示工单池入口（计数/入口不可用）
      expect(res.body).not.toContain('工单池（');
      // P2 统计卡在查询失败时降级为「—」，不误显 0，仍 200
      expect(res.body).toContain('aria-labelledby="stats-title"');
      expect(res.body).toContain('workbench-stat-value">—</strong>');
      expect(res.body).toContain('审批数据暂不可用');
      expect(res.body).toContain('查询暂不可用');
      // 侧栏仍为 engineer 完整 16 项（降级不影响导航）；entries 的工单池不带计数
      expect(res.body).toContain('<span>工单池</span>');
      expect(res.body).toContain('href="/workorders"');
      expect(res.body).toContain('<span>系统状态</span>');
    } finally {
      await app.close();
      await brokenPool.end().catch(() => undefined);
      await goodPool.end().catch(() => undefined);
    }
  });
});
