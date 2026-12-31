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
 * 6) 审批数据查询失败（坏 pool）时首页 200 降级空态 + 警告，不 500。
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
  it('匿名：仍为系统状态页，不展示工作台/审批数据', async () => {
    const res = await h.app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<h1 id="home-title">系统状态</h1>');
    expect(res.body).toContain('当前未登录');
    expect(res.body).not.toContain('我的待办');
    expect(res.body).not.toContain('我发起的');
    expect(res.body).not.toContain(approvalId);
    expect(res.body).not.toContain('/public/css/approvals.css');
    expect(res.body).not.toContain('href="/workorders"');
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
    // engineer 有 approval:create → 发起申请入口 + 修改密码入口；有 workorder:read/write → 工单池与报修入口
    expect(html).toContain('href="/approvals/new"');
    expect(html).toContain('href="/change-password"');
    expect(html).toContain('href="/approvals?tab=my_submitted"');
    expect(html).toContain('href="/workorders"');
    expect(html).toContain('href="/workorders/new"');
    expect(html).toContain('工单池');
    expect(html).toContain('<span>工单</span>');
    // S5 模块入口与顶部导航（engineer 有各模块 read 权限）
    for (const href of ['/inspections', '/lifecycle', '/projects', '/finance', '/negotiations', '/portal/public', '/incentive']) {
      expect(html).toContain(`href="${href}"`);
    }
    expect(html).toContain('<span>巡检</span>');
    expect(html).toContain('<span>全生命周期</span>');
    expect(html).toContain('<span>项目</span>');
    expect(html).toContain('<span>阳光议价</span>');
    expect(html).toContain('<span>公开门户</span>');
    expect(html).toContain('<span>财务</span>');
    expect(html).toContain('<span>报修积分</span>');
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
    // viewer 有 workorder:read 无 workorder:write → 工单池面板与导航，但无报修入口
    expect(html).toContain('href="/workorders"');
    expect(html).toContain('工单池');
    expect(html).not.toContain('href="/workorders/new"');
    // viewer 有 S5 模块 read 权限 → 模块入口与顶部导航可见
    for (const href of ['/inspections', '/lifecycle', '/projects', '/finance', '/negotiations', '/portal/public', '/incentive']) {
      expect(html).toContain(`href="${href}"`);
    }
    expect(html).not.toContain(approvalId);
  });

  it('admin：我发起的显示自己提交的申请与全部链接', async () => {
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
    } finally {
      await h.pool.query('DELETE FROM outbox_events WHERE entity_id = $1 OR entity_id IN (SELECT id FROM auth_sessions WHERE user_id = $1)', [id]);
      await h.pool.query('DELETE FROM audit_logs WHERE actor_id = $1 OR entity_id = $1 OR entity_id IN (SELECT id FROM auth_sessions WHERE user_id = $1)', [id]);
      await h.pool.query('DELETE FROM auth_sessions WHERE user_id = $1', [id]);
      await h.pool.query('DELETE FROM user_roles WHERE user_id = $1', [id]);
      await h.pool.query('DELETE FROM users WHERE id = $1', [id]);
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
    } finally {
      await app.close();
      await brokenPool.end().catch(() => undefined);
      await goodPool.end().catch(() => undefined);
    }
  });
});
