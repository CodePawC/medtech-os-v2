import { test, expect, type Page } from '@playwright/test';
import pg from 'pg';
import { hashPassword } from '../../server/modules/auth/password.js';
import { login, logout, assertCleanHtml } from './approvals-helpers.js';
import { MOBILE_VIEWPORTS, assertBottomNav, assertBottomNavHidden, assertMobileBaseline } from './mobile-helpers.js';

const { Pool } = pg;

/**
 * S4 前端基线 e2e（门禁 9，现代 Chromium）：
 * 1) 桌面 1280：登录 → 工作台 → 设备台账 → 工单 → 审批 → 通知 → 基础档案主路径，h1 唯一、tabs 数量、
 *    底部导航隐藏、干净 HTML、CSP 无 unsafe、控制台零错误；
 * 2) 手机端 360/390/768 三档：上述页面 + 各新建表单 + 基础档案分区，无横向溢出、热区 ≥44px、
 *    底部导航可见且链接 ≥44px/body 预留底部高度、干净 HTML；768px（≤768 断点）仍为移动布局；
 * 3) 测试前后清理夹具用户/会话/审计，不触碰其他 spec 的数据。
 */

const E2E_PASSWORD = 'E2e#Baseline2026!';
const ADM = { id: 'USR-E2E-S4ADM', username: 'e2e_s4_admin', role: 'admin' };
const IDS = [ADM.id];

async function cleanup(pool: pg.Pool): Promise<void> {
  const sessions = 'SELECT id FROM auth_sessions WHERE user_id = ANY($1::text[])';
  await pool.query(`DELETE FROM audit_logs WHERE actor_id = ANY($1::text[]) OR entity_id IN (${sessions})`, [IDS]);
  await pool.query(`DELETE FROM outbox_events WHERE entity_id IN (${sessions})`, [IDS]);
  await pool.query('DELETE FROM auth_sessions WHERE user_id = ANY($1::text[])', [IDS]);
  await pool.query('DELETE FROM user_roles WHERE user_id = ANY($1::text[])', [IDS]);
  await pool.query('DELETE FROM users WHERE id = ANY($1::text[])', [IDS]);
}

async function seed(pool: pg.Pool): Promise<void> {
  await cleanup(pool);
  const hash = await hashPassword(E2E_PASSWORD);
  await pool.query(
    'INSERT INTO users (id, username, display_name, password_hash, must_change_password, is_active) VALUES ($1, $2, $3, $4, false, true)',
    [ADM.id, ADM.username, ADM.username, hash],
  );
  await pool.query('INSERT INTO user_roles (user_id, role_code) VALUES ($1, $2)', [ADM.id, ADM.role]);
}

function assertCsp(res: { headers(): Record<string, string> } | null, label: string): void {
  const csp = res?.headers()['content-security-policy'] ?? '';
  expect(csp, `${label}: 缺少 CSP`).toContain("script-src 'self'");
  expect(csp, `${label}: CSP 不得含 unsafe`).not.toMatch(/unsafe-inline|unsafe-eval/);
}

interface PageCase {
  readonly path: string;
  readonly h1: string;
  readonly tabs?: number;
  readonly navHref?: string;
}

const MAIN_PAGES: readonly PageCase[] = [
  { path: '/', h1: '工作台', navHref: '/' },
  { path: '/equipment', h1: '设备台账', navHref: '/equipment' },
  { path: '/workorders', h1: '工单池', navHref: '/workorders' },
  { path: '/approvals', h1: '审批中心', navHref: '/approvals' },
  { path: '/notices', h1: '通知公告', tabs: 3 },
  { path: '/master-data?tab=departments', h1: '基础档案', tabs: 5, navHref: '/master-data' },
];

const FORM_PAGES: readonly PageCase[] = [
  { path: '/approvals/new', h1: '发起采购增配申请', tabs: 6 },
  { path: '/equipment/new', h1: '新增医疗设备' },
  { path: '/workorders/new', h1: '新建报修工单' },
  { path: '/notices/new', h1: '新建公告' },
  { path: '/master-data?tab=suppliers', h1: '基础档案', tabs: 5, navHref: '/master-data' },
];

async function expectPageCase(page: Page, c: PageCase, label: string): Promise<void> {
  const res = await page.goto(c.path);
  expect(res?.status(), `${label}: 状态码`).toBe(200);
  assertCsp(res, label);
  await expect(page.locator('h1'), `${label}: h1 必须唯一`).toHaveCount(1);
  await expect(page.locator('h1'), `${label}: h1 文本`).toHaveText(c.h1);
  if (c.tabs !== undefined) {
    await expect(page.locator('nav.tabs a.tab'), `${label}: tabs 数量`).toHaveCount(c.tabs);
  }
  await assertCleanHtml(page, label);
}

test.describe('S4 前端基线（桌面主路径 + 360/390/768 移动端响应式）', () => {
  let pool: pg.Pool;

  test.beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL as string, max: 2 });
    await seed(pool);
  });

  test.afterAll(async () => {
    await cleanup(pool);
    await pool.end();
  });

  test('桌面 1280：登录 → 工作台 → 设备台账 → 工单 → 审批 → 通知 → 基础档案；底部导航隐藏、CSP/干净 HTML、控制台零错误', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    await page.setViewportSize({ width: 1280, height: 800 });
    await login(page, ADM.username, E2E_PASSWORD);
    await expect(page.locator('.brand')).toHaveText('MEDTECH OS v2');
    await expect(page.locator('h1')).toHaveText('工作台');
    await expect(page.locator('nav.tabs a.tab')).toHaveCount(0);

    for (const c of MAIN_PAGES) {
      const label = `桌面 ${c.path}`;
      await expectPageCase(page, c, label);
      await assertBottomNavHidden(page, label);
      await expect(page.locator('nav.bottom-nav'), `${label}: 底部导航在桌面应 display:none`).toHaveCSS('display', 'none');
    }

    // 工作台统计卡与模块入口与登出表单（首页唯一）
    await page.goto('/');
    await expect(page.locator('section[aria-labelledby="stats-title"]')).toBeVisible();
    await expect(page.locator('section[aria-labelledby="stats-title"] .workbench-stat')).toHaveCount(4);
    await expect(page.locator('form[action="/logout"] button[type="submit"]')).toHaveCount(1);
    await expect(page.locator('section[aria-labelledby="entries-title"] a.button')).toHaveCount(19);
    expect(
      await page.locator('section[aria-labelledby="entries-title"] a.button').evaluateAll((els) => els.map((el) => el.getAttribute('href'))),
    ).toEqual([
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

    await logout(page);
    expect(consoleErrors).toEqual([]);
  });

  test('手机端 360/390/768：主路径与新建表单无横向溢出、热区 ≥44px、底部导航可见且 ≥44px、干净 HTML', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    await page.setViewportSize({ width: 1280, height: 800 });
    await login(page, ADM.username, E2E_PASSWORD);
    await assertBottomNavHidden(page, '登录后桌面首页');

    for (const vp of MOBILE_VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      for (const c of [...MAIN_PAGES, ...FORM_PAGES]) {
        const label = `${vp.width}px ${c.path}`;
        await expectPageCase(page, c, label);
        await assertMobileBaseline(page, label);
        if (c.navHref) {
          const active = page.locator(`nav.bottom-nav a[aria-current="page"][href="${c.navHref}"]`);
          await expect(active, `${label}: 底部导航当前项`).toHaveCount(1);
        }
      }
      // 768px 仍命中 ≤768 单断点：底部导航为移动布局，admin 按权限可见 5 项（首页/审批/设备/工单/档案）
      await page.goto('/');
      await assertBottomNav(page, `${vp.width}px 首页`);
      const hrefs = await page.locator('nav.bottom-nav a').evaluateAll((els) => els.map((el) => el.getAttribute('href')));
      expect(hrefs).toEqual(['/', '/approvals', '/equipment', '/workorders', '/master-data']);
    }

    await page.setViewportSize({ width: 1280, height: 800 });
    await logout(page);
    expect(consoleErrors).toEqual([]);
  });
});
