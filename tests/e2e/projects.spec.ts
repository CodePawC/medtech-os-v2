import { test, expect } from '@playwright/test';
import pg from 'pg';
import {
  ADM,
  ENG,
  VIEW,
  cleanup,
  seed,
  login,
  logout,
  assertNoHorizontalOverflow,
  assertTouchTargets,
  assertCleanHtml,
  assertCsp,
  trackConsoleErrors,
} from './projects-helpers.js';

/**
 * S5-b 项目管理 e2e（门禁 9，现代 Chromium）：
 * 1) engineer 登录 → /projects 列表 → 新建项目（重点项目）→ 详情 → 编辑（v2）→ 里程碑（新增/完成）→ 周报（进度 40 / 中风险）；
 * 2) /key-projects 监控卡片显示风险/告警/最新周报/整体进度；
 * 3) admin 启动 → 暂停 → 恢复 → 完成（全链版本递增）；完成终态只读提示、里程碑/周报表单隐藏、编辑仍可用；
 * 4) 取消分支：新建项目 → 取消 → 详情只读提示「项目已取消，资料只读。」；编辑页 422；
 * 5) viewer 只读：/projects 无新建入口；/projects/new 403；详情无编辑/动作/表单；
 * 6) 360px / 390px 视口：列表/新建/详情/编辑/监控无横向滚动，主要按钮/输入/下拉/文本域/标签热区 ≥44px；
 * 7) 无内联脚本、无 hx-on、无 hx-vals="js:"、无内联 style，CSP 无 unsafe-inline/unsafe-eval，控制台零错误；
 * 8) 测试前后清理夹具用户/项目/里程碑/周报/招标/投标人/审计/outbox/幂等键。
 * 招标全链见 tenders.spec.ts。
 */

const { Pool } = pg;

const PROJECT_NAME = 'E2E 影像中心设备更新项目';
const PROJECT_NAME_EDITED = 'E2E 影像中心设备更新项目（修订）';
const PROJECT_CANCEL_NAME = 'E2E 待取消项目';

test.describe('S5-b 项目管理（engineer 新建/编辑/里程碑/周报 → admin 状态流转/完成/取消；viewer 只读；360/390 响应式与热区）', () => {
  let pool: pg.Pool;

  test.beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL as string, max: 2 });
    await seed(pool);
  });

  test.afterAll(async () => {
    await cleanup(pool);
    await pool.end();
  });

  test('项目台账/里程碑/周报/状态流转/重点项目监控；响应式/热区/CSP/控制台零错误', async ({ page }) => {
    const tracker = trackConsoleErrors(page);
    const consoleErrors = tracker.errors;

    // ---- engineer：登录 → 工作台（顶部导航由首页视图模型控制，不含项目入口）→ /projects ----
    await login(page, ENG.username);
    const homeRes = await page.goto('/');
    expect(homeRes?.status()).toBe(200);
    assertCsp(homeRes, '/');
    await assertCleanHtml(page, '/');

    // ---- 列表：新建入口 + 导航项目入口 ----
    const listRes = await page.goto('/projects');
    expect(listRes?.status()).toBe(200);
    assertCsp(listRes, '/projects');
    await expect(page.locator('a[href="/projects"]').first()).toBeVisible();
    await expect(page.locator('h1')).toHaveText('项目台账');
    await expect(page.locator('a.button[href="/projects/new"]')).toBeVisible();
    await expect(page.locator('nav.tabs a.tab')).toHaveCount(3);
    await assertCleanHtml(page, '/projects');

    // ---- 新建项目（重点项目） ----
    await page.click('a.button[href="/projects/new"]');
    await expect(page.locator('h1')).toHaveText('新建项目');
    await assertCleanHtml(page, '/projects/new');
    await page.fill('#p-code', 'E2E-PRJ-001');
    await page.fill('#p-name', PROJECT_NAME);
    await page.selectOption('#p-projectType', 'equipment');
    await page.fill('#p-budget', '1200000.50');
    await page.fill('#p-managerName', '张工');
    await page.fill('#p-department', '设备科');
    await page.selectOption('#p-isKeyProject', 'true');
    await page.selectOption('#p-status', 'planning');
    await page.fill('#p-startDate', '2027-01-01');
    await page.fill('#p-endDate', '2027-12-31');
    await page.fill('#p-description', '第一行：影像设备更新。\n第二行：纳入重点项目监控。');
    await Promise.all([page.waitForURL(/\/projects\/PRJ-/), page.click('button[type="submit"]')]);

    const detailUrl = page.url();
    const projectId = /\/projects\/(PRJ-[A-Za-z0-9_-]+)/.exec(detailUrl)?.[1] ?? '';
    expect(projectId).not.toBe('');
    await expect(page.locator('h1')).toHaveText(PROJECT_NAME);
    await expect(page.locator('main')).toContainText('立项规划');
    await expect(page.locator('main')).toContainText('重点项目');
    await expect(page.locator('main')).toContainText('版本 v1');
    await expect(page.locator('a.button', { hasText: '编辑项目' })).toBeVisible();
    await expect(page.locator(`form[action="/projects/${projectId}/status"] button:has-text("启动实施")`)).toBeVisible();
    await expect(page.locator(`form[action="/projects/${projectId}/status"] button:has-text("取消项目")`)).toBeVisible();
    await expect(page.locator(`form[action="/projects/${projectId}/milestones"]`)).toBeVisible();
    await expect(page.locator(`form[action="/projects/${projectId}/weekly-reports"]`)).toBeVisible();
    await assertCleanHtml(page, '/projects/:id');

    // ---- 编辑项目（版本 v2） ----
    await page.click('a.button:has-text("编辑项目")');
    await expect(page.locator('h1')).toContainText('编辑项目：');
    await expect(page.locator('input[name="expectedVersion"]')).toHaveValue('1');
    await expect(page.locator('#p-name')).toHaveValue(PROJECT_NAME);
    await expect(page.locator('#p-budget')).toHaveValue('1200000.50');
    await expect(page.locator('#p-isKeyProject')).toHaveValue('true');
    await assertCleanHtml(page, '/projects/:id/edit');
    await page.fill('#p-name', PROJECT_NAME_EDITED);
    await Promise.all([page.waitForURL(new RegExp(`/projects/${projectId}$`)), page.click('button[type="submit"]')]);
    await expect(page.locator('h1')).toHaveText(PROJECT_NAME_EDITED);
    await expect(page.locator('main')).toContainText('版本 v2');

    // ---- engineer 新增里程碑（不递增项目版本） ----
    await page.fill('#ms-new-title', '设备到货验收');
    await page.fill('#ms-new-dueDate', '2027-03-01');
    await page.selectOption('#ms-new-status', 'pending');
    await page.fill('#ms-new-progress', '10');
    await Promise.all([page.waitForURL(new RegExp(`/projects/${projectId}$`)), page.click('form[action="/projects/' + projectId + '/milestones"] button[type="submit"]')]);
    await expect(page.locator('.milestone-card')).toContainText('设备到货验收');
    await expect(page.locator('main')).toContainText('版本 v2');
    // 更新里程碑为已完成（进度自动 100）
    const msCard = page.locator('.milestone-card', { hasText: '设备到货验收' });
    await msCard.locator('summary').click();
    await msCard.locator('select[name="status"]').selectOption('done');
    await Promise.all([
      page.waitForURL(new RegExp(`/projects/${projectId}$`)),
      msCard.locator('button:has-text("保存里程碑")').click(),
    ]);
    await expect(page.locator('.milestone-card')).toContainText('已完成');
    await expect(page.locator('.milestone-card')).toContainText('进度 100%');

    // ---- engineer 提交周报（进度 40 / 中风险）→ 预警与风险显示 ----
    await page.fill('#wr-weekStart', '2027-01-04');
    await page.fill('#wr-progress', '40');
    await page.selectOption('#wr-riskLevel', 'medium');
    await page.fill('#wr-summary', '本周完成设备选型与到货验收。');
    await page.fill('#wr-issues', '供应商交期偏紧。');
    await page.fill('#wr-nextPlan', '下周完成安装调试。');
    await Promise.all([page.waitForURL(new RegExp(`/projects/${projectId}$`)), page.click('form[action="/projects/' + projectId + '/weekly-reports"] button[type="submit"]')]);
    await expect(page.locator('main')).toContainText('本周完成设备选型与到货验收。');
    await expect(page.locator('main')).toContainText('最新周报');
    await expect(page.locator('.report-item')).toContainText('风险：中风险');
    await expect(page.locator('.report-item')).toContainText('进度 40%');

    // ---- 360 / 390：项目列表/新建/详情/编辑/监控无横向溢出、热区 ≥44px ----
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/projects');
      await assertNoHorizontalOverflow(page, `项目列表 ${width}px`);
      await assertTouchTargets(page, `项目列表 ${width}px`);
      await page.goto('/projects/new');
      await assertNoHorizontalOverflow(page, `新建项目 ${width}px`);
      await assertTouchTargets(page, `新建项目 ${width}px`);
      await page.goto(detailUrl);
      await assertNoHorizontalOverflow(page, `项目详情 ${width}px`);
      await assertTouchTargets(page, `项目详情 ${width}px`);
      await page.goto(`${detailUrl}/edit`);
      await assertNoHorizontalOverflow(page, `编辑项目 ${width}px`);
      await assertTouchTargets(page, `编辑项目 ${width}px`);
      await page.goto('/key-projects');
      await assertNoHorizontalOverflow(page, `重点项目监控 ${width}px`);
      await assertTouchTargets(page, `重点项目监控 ${width}px`);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await logout(page);

    // ---- admin：重点项目监控卡片（风险/预警/最新周报）→ 启动 → 暂停 → 恢复 → 完成 ----
    await login(page, ADM.username);
    const keyRes = await page.goto('/key-projects');
    expect(keyRes?.status()).toBe(200);
    assertCsp(keyRes, '/key-projects');
    await expect(page.locator('h1')).toHaveText('重点项目监控');
    const keyCard = page.locator(`article.key-project-card:has(a[href="/projects/${projectId}"])`);
    await expect(keyCard).toBeVisible();
    await expect(keyCard).toContainText('风险：中风险');
    await expect(keyCard).toContainText('预警：最新周报为中风险');
    await expect(keyCard).toContainText('最新周报 2027-01-04');
    await expect(keyCard).toContainText('整体进度40%');
    await assertCleanHtml(page, '/key-projects');

    await page.goto(detailUrl);
    await Promise.all([page.waitForURL(new RegExp(`/projects/${projectId}$`)), page.click('form[action="/projects/' + projectId + '/status"] button:has-text("启动实施")')]);
    await expect(page.locator('main')).toContainText('实施中');
    await expect(page.locator('main')).toContainText('版本 v3');
    await Promise.all([page.waitForURL(new RegExp(`/projects/${projectId}$`)), page.click('form[action="/projects/' + projectId + '/status"] button:has-text("暂停项目")')]);
    await expect(page.locator('main')).toContainText('已暂停');
    await expect(page.locator('main')).toContainText('版本 v4');
    await Promise.all([page.waitForURL(new RegExp(`/projects/${projectId}$`)), page.click('form[action="/projects/' + projectId + '/status"] button:has-text("恢复实施")')]);
    await expect(page.locator('main')).toContainText('实施中');
    await expect(page.locator('main')).toContainText('版本 v5');
    await Promise.all([page.waitForURL(new RegExp(`/projects/${projectId}$`)), page.click('form[action="/projects/' + projectId + '/status"] button:has-text("完成项目")')]);
    await expect(page.locator('main')).toContainText('已完成');
    await expect(page.locator('main')).toContainText('版本 v6');
    await expect(page.locator('main')).toContainText('项目已完成，里程碑与周报不可再变更。');
    await expect(page.locator('form[action="/projects/' + projectId + '/status"]')).toHaveCount(0);
    await expect(page.locator('form[action="/projects/' + projectId + '/milestones"]')).toHaveCount(0);
    await expect(page.locator('form[action="/projects/' + projectId + '/weekly-reports"]')).toHaveCount(0);
    // 已完成仍可编辑（仅取消只读）
    await expect(page.locator('a.button', { hasText: '编辑项目' })).toBeVisible();
    await page.goto('/projects');
    await expect(page.locator(`article.project-card:has(a[href="/projects/${projectId}"])`)).toContainText('已完成');
    await logout(page);

    // ---- admin：新建 → 取消 → 只读；编辑页 422 ----
    await login(page, ADM.username);
    await page.goto('/projects/new');
    await page.fill('#p-code', 'E2E-PRJ-CANCEL');
    await page.fill('#p-name', PROJECT_CANCEL_NAME);
    await page.selectOption('#p-projectType', 'other');
    await page.fill('#p-budget', '5000');
    await Promise.all([page.waitForURL(/\/projects\/PRJ-/), page.click('button[type="submit"]')]);
    const cancelUrl = page.url();
    const cancelId = /\/projects\/(PRJ-[A-Za-z0-9_-]+)/.exec(cancelUrl)?.[1] ?? '';
    expect(cancelId).not.toBe('');
    await Promise.all([page.waitForURL(new RegExp(`/projects/${cancelId}$`)), page.click('form[action="/projects/' + cancelId + '/status"] button:has-text("取消项目")')]);
    await expect(page.locator('main')).toContainText('已取消');
    await expect(page.locator('main')).toContainText('项目已取消，资料只读。');
    await expect(page.locator('a.button', { hasText: '编辑项目' })).toHaveCount(0);
    await expect(page.locator('form[action="/projects/' + cancelId + '/status"]')).toHaveCount(0);
    await expect(page.locator('form[action="/projects/' + cancelId + '/milestones"]')).toHaveCount(0);
    const editCancelled = await page.goto(`${cancelUrl}/edit`);
    expect(editCancelled?.status()).toBe(422);
    await logout(page);

    // ---- viewer：只读（无新建/编辑/动作/表单；新建页 403） ----
    await login(page, VIEW.username);
    await page.goto('/projects');
    await expect(page.locator('a.button[href="/projects/new"]')).toHaveCount(0);
    await expect(page.locator(`a[href="/projects/${projectId}/edit"]`)).toHaveCount(0);
    const pForbidden = await page.goto('/projects/new');
    expect(pForbidden?.status()).toBe(403);
    await page.goto(detailUrl);
    await expect(page.locator('h1')).toHaveText(PROJECT_NAME_EDITED);
    await expect(page.locator('a.button', { hasText: '编辑项目' })).toHaveCount(0);
    await expect(page.locator(`form[action="/projects/${projectId}/status"]`)).toHaveCount(0);
    await expect(page.locator(`form[action="/projects/${projectId}/milestones"]`)).toHaveCount(0);
    await expect(page.locator(`form[action="/projects/${projectId}/weekly-reports"]`)).toHaveCount(0);

    // 预期内的 403（viewer 访问新建页）/ 422（已取消项目编辑页）导航会触发浏览器资源错误日志，仅过滤这两类；
    // 其余控制台错误与页面异常必须为 0。
    expect(consoleErrors.filter((m) => !/status of (403|422)/.test(m))).toEqual([]);
  });
});
