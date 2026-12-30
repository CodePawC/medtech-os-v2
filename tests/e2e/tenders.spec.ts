import { test, expect } from '@playwright/test';
import pg from 'pg';
import {
  TADM,
  TVIEW,
  TIDS,
  cleanup,
  seed,
  login,
  logout,
  assertNoHorizontalOverflow,
  assertTouchTargets,
  assertCleanHtml,
  trackConsoleErrors,
} from './projects-helpers.js';

/**
 * S5-b 招标项目 e2e（门禁 9，现代 Chromium）：
 * 1) admin 登录 → 新建关联项目（用于招标关联）→ /tenders 列表 → 新建招标 → 详情（招标计划 / 版本 v1）→ 编辑（v2）；
 * 2) 登记投标人 ×2（新建表单带 open 的 <details>；首次提交成功后服务端重渲染为折叠，需重新展开）→ 更新投标人（入围 / 91.25）；
 * 3) 360px / 390px 视口：招标列表/新建/详情/编辑无横向滚动，热区 ≥44px；
 * 4) 流程动作：发布公告 → 开标 → 进入评标（各 +1 版本）→ 定标表单 → 已定标（v6，终态只读、投标人中标/未中标、编辑页 422）；
 * 5) viewer 只读：/tenders 无新建入口；/tenders/new 403；详情无编辑/动作/表单；
 * 6) 无内联脚本、无 hx-on、无 hx-vals="js:"、无内联 style，CSP 无 unsafe-inline/unsafe-eval，控制台零错误（仅过滤预期 403/422 导航错误）。
 * 项目台账/里程碑/周报/监控见 projects.spec.ts。
 */

const { Pool } = pg;

const LINK_PROJECT_NAME = 'E2E 招标关联影像设备项目';
const TENDER_TITLE = 'E2E 影像设备采购公开招标';
const TENDER_TITLE_EDITED = 'E2E 影像设备采购公开招标（修订）';

test.describe('S5-b 招标项目（新建/编辑/投标人/公告→开标→评标→定标；viewer 只读；360/390 响应式与热区）', () => {
  let pool: pg.Pool;

  test.beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL as string, max: 2 });
    await seed(pool, [TADM, TVIEW]);
  });

  test.afterAll(async () => {
    await cleanup(pool, TIDS);
    await pool.end();
  });

  test('招标全链 + 定标；响应式/热区/CSP/控制台零错误', async ({ page }) => {
    const tracker = trackConsoleErrors(page);
    const consoleErrors = tracker.errors;

    // ---- admin：先建一个关联项目 ----
    await login(page, TADM.username);
    await page.goto('/projects/new');
    await page.fill('#p-code', 'E2E-PRJ-TND');
    await page.fill('#p-name', LINK_PROJECT_NAME);
    await page.selectOption('#p-projectType', 'equipment');
    await page.fill('#p-budget', '1000000.00');
    await Promise.all([page.waitForURL(/\/projects\/PRJ-/), page.click('button[type="submit"]')]);
    const projectId = /\/projects\/(PRJ-[A-Za-z0-9_-]+)/.exec(page.url())?.[1] ?? '';
    expect(projectId).not.toBe('');

    // ---- 招标：新建 → 编辑 → 登记投标人 ×2 → 公告 → 开标 → 评标 → 定标 ----
    const tListRes = await page.goto('/tenders');
    expect(tListRes?.status()).toBe(200);
    await expect(page.locator('h1')).toHaveText('招标项目');
    await expect(page.locator('a.button[href="/tenders/new"]')).toBeVisible();
    await assertCleanHtml(page, '/tenders');
    await page.click('a.button[href="/tenders/new"]');
    await expect(page.locator('h1')).toHaveText('新建招标项目');
    await assertCleanHtml(page, '/tenders/new');
    await page.fill('#t-code', 'E2E-TND-001');
    await page.fill('#t-title', TENDER_TITLE);
    await page.selectOption('#t-projectId', projectId);
    await page.selectOption('#t-method', 'open');
    await page.fill('#t-budget', '900000.00');
    await page.fill('#t-bidDeadline', '2027-03-01');
    await page.fill('#t-bidOpeningDate', '2027-03-05');
    await page.fill('#t-description', '影像设备采购公开招标说明。');
    await Promise.all([page.waitForURL(/\/tenders\/TND-/), page.click('button[type="submit"]')]);
    const tenderUrl = page.url();
    const tenderId = /\/tenders\/(TND-[A-Za-z0-9_-]+)/.exec(tenderUrl)?.[1] ?? '';
    expect(tenderId).not.toBe('');
    await expect(page.locator('h1')).toHaveText(TENDER_TITLE);
    await expect(page.locator('main')).toContainText('招标计划');
    await expect(page.locator('main')).toContainText('版本 v1');
    await expect(page.locator(`a[href="/tenders/${tenderId}/edit"]`)).toBeVisible();
    await expect(page.locator(`form[action="/tenders/${tenderId}/action"] button:has-text("发布招标公告")`)).toBeVisible();
    await expect(page.locator(`form[action="/tenders/${tenderId}/bidders"]`)).toBeVisible();
    await expect(page.locator('input[name="awardWinnerName"]')).toHaveCount(0);
    await assertCleanHtml(page, '/tenders/:id');

    // 编辑招标（版本 v2）
    await page.click('a.button:has-text("编辑招标项目")');
    await expect(page.locator('h1')).toContainText('编辑招标项目：');
    await expect(page.locator('input[name="expectedVersion"]')).toHaveValue('1');
    await page.fill('#t-title', TENDER_TITLE_EDITED);
    await Promise.all([page.waitForURL(new RegExp(`/tenders/${tenderId}$`)), page.click('button[type="submit"]')]);
    await expect(page.locator('h1')).toHaveText(TENDER_TITLE_EDITED);
    await expect(page.locator('main')).toContainText('版本 v2');

    // 登记投标人 ×2（新建表单带 open 的 <details>；首次提交成功后服务端重渲染为折叠，需重新展开）
    const openBidderForm = async (): Promise<void> => {
      const details = page.locator('details.edit-details:has(form[action="/tenders/' + tenderId + '/bidders"])');
      if (!(await details.evaluate((el) => (el as HTMLDetailsElement).open))) await details.locator('> summary').click();
    };
    await openBidderForm();
    await page.fill('#bd-new-supplierName', '甲投标公司');
    await page.fill('#bd-new-quoteAmount', '880000.00');
    await page.fill('#bd-new-contactName', '李经理');
    await page.fill('#bd-new-contactPhone', '13800000000');
    await page.selectOption('#bd-new-bidStatus', 'shortlisted');
    await page.fill('#bd-new-score', '88.50');
    await Promise.all([page.waitForURL(new RegExp(`/tenders/${tenderId}$`)), page.click('form[action="/tenders/' + tenderId + '/bidders"] button[type="submit"]')]);
    await openBidderForm();
    await page.fill('#bd-new-supplierName', '乙投标公司');
    await page.fill('#bd-new-quoteAmount', '890000.00');
    await page.selectOption('#bd-new-bidStatus', 'submitted');
    await page.fill('#bd-new-score', '81.00');
    await Promise.all([page.waitForURL(new RegExp(`/tenders/${tenderId}$`)), page.click('form[action="/tenders/' + tenderId + '/bidders"] button[type="submit"]')]);
    await expect(page.locator('.bidder-card')).toHaveCount(2);
    await expect(page.locator('.bidder-card', { hasText: '甲投标公司' })).toContainText('¥880000.00');
    await expect(page.locator('main')).toContainText('版本 v2');

    // 更新投标人（乙 → 入围 / 91.25）
    const bCard = page.locator('.bidder-card', { hasText: '乙投标公司' });
    await bCard.locator('summary').click();
    await bCard.locator('select[name="bidStatus"]').selectOption('shortlisted');
    await bCard.locator('input[name="score"]').fill('91.25');
    await Promise.all([page.waitForURL(new RegExp(`/tenders/${tenderId}$`)), bCard.locator('button:has-text("保存投标人")').click()]);
    await expect(page.locator('.bidder-card', { hasText: '乙投标公司' })).toContainText('91.25');

    // 360 / 390：招标列表/新建/详情/编辑无横向溢出、热区 ≥44px
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/tenders');
      await assertNoHorizontalOverflow(page, `招标列表 ${width}px`);
      await assertTouchTargets(page, `招标列表 ${width}px`);
      await page.goto('/tenders/new');
      await assertNoHorizontalOverflow(page, `新建招标 ${width}px`);
      await assertTouchTargets(page, `新建招标 ${width}px`);
      await page.goto(tenderUrl);
      await assertNoHorizontalOverflow(page, `招标详情 ${width}px`);
      await assertTouchTargets(page, `招标详情 ${width}px`);
      await page.goto(`${tenderUrl}/edit`);
      await assertNoHorizontalOverflow(page, `编辑招标 ${width}px`);
      await assertTouchTargets(page, `编辑招标 ${width}px`);
    }
    await page.setViewportSize({ width: 1280, height: 800 });

    // 流程动作：发布公告 → 开标 → 进入评标（各 +1 版本）
    await page.goto(tenderUrl);
    await Promise.all([page.waitForURL(new RegExp(`/tenders/${tenderId}$`)), page.click(`form[action="/tenders/${tenderId}/action"] button:has-text("发布招标公告")`)]);
    await expect(page.locator('main')).toContainText('已公告');
    await expect(page.locator('main')).toContainText('版本 v3');
    await Promise.all([page.waitForURL(new RegExp(`/tenders/${tenderId}$`)), page.click(`form[action="/tenders/${tenderId}/action"] button:has-text("开标")`)]);
    await expect(page.locator('main')).toContainText('开标中');
    await expect(page.locator('main')).toContainText('版本 v4');
    await Promise.all([page.waitForURL(new RegExp(`/tenders/${tenderId}$`)), page.click(`form[action="/tenders/${tenderId}/action"] button:has-text("进入评标")`)]);
    await expect(page.locator('main')).toContainText('评标中');
    await expect(page.locator('main')).toContainText('版本 v5');

    // 定标表单（evaluating 才出现）
    await expect(page.locator('input[name="awardWinnerName"]')).toBeVisible();
    await page.fill('#award-winner', '甲投标公司');
    await page.fill('#award-amount', '880000.00');
    await page.fill('#award-date', '2027-04-01');
    await page.fill('#award-note', '综合评分第一');
    await Promise.all([page.waitForURL(new RegExp(`/tenders/${tenderId}$`)), page.click('button:has-text("确认定标")')]);
    await expect(page.locator('main')).toContainText('已定标');
    await expect(page.locator('main')).toContainText('版本 v6');
    await expect(page.locator('main')).toContainText('甲投标公司');
    await expect(page.locator('main')).toContainText('¥880000.00');
    await expect(page.locator('main')).toContainText('招标项目已结束，资料只读。');
    await expect(page.locator('a.button', { hasText: '编辑招标项目' })).toHaveCount(0);
    await expect(page.locator(`form[action="/tenders/${tenderId}/action"]`)).toHaveCount(0);
    await expect(page.locator(`form[action="/tenders/${tenderId}/bidders"]`)).toHaveCount(0);
    await expect(page.locator('input[name="awardWinnerName"]')).toHaveCount(0);
    await expect(page.locator('.bidder-card', { hasText: '甲投标公司' })).toContainText('中标');
    await expect(page.locator('.bidder-card', { hasText: '乙投标公司' })).toContainText('未中标');
    const editAwarded = await page.goto(`${tenderUrl}/edit`);
    expect(editAwarded?.status()).toBe(422);
    await logout(page);

    // ---- viewer：只读（无新建/编辑/动作/表单；新建页 403） ----
    await login(page, TVIEW.username);
    await page.goto('/tenders');
    await expect(page.locator('a.button[href="/tenders/new"]')).toHaveCount(0);
    await expect(page.locator(`a[href="/tenders/${tenderId}/edit"]`)).toHaveCount(0);
    const tForbidden = await page.goto('/tenders/new');
    expect(tForbidden?.status()).toBe(403);
    await page.goto(tenderUrl);
    await expect(page.locator('h1')).toHaveText(TENDER_TITLE_EDITED);
    await expect(page.locator('a.button', { hasText: '编辑招标项目' })).toHaveCount(0);
    await expect(page.locator(`form[action="/tenders/${tenderId}/action"]`)).toHaveCount(0);
    await expect(page.locator(`form[action="/tenders/${tenderId}/bidders"]`)).toHaveCount(0);

    // 预期内的 403（viewer 访问新建页）/ 422（已定标招标编辑页）导航会触发浏览器资源错误日志，仅过滤这两类；
    // 其余控制台错误与页面异常必须为 0。
    expect(consoleErrors.filter((m) => !/status of (403|422)/.test(m))).toEqual([]);
  });
});
