import { test, expect } from '@playwright/test';
import pg from 'pg';
import {
  ADM,
  ENG,
  VIEW,
  AUD,
  DEPT_NAME,
  cleanup,
  seed,
  login,
  logout,
  assertNoHorizontalOverflow,
  assertTouchTargets,
  assertCleanHtml,
  assertCsp,
  trackConsoleErrors,
} from './incentive-helpers.js';

/**
 * S5 P1 repair-incentive e2e（门禁 9，现代 Chromium）：
 * 1) 未登录 /incentive → 302 /login?next=；
 * 2) engineer 登录 → 顶部导航「报修积分」→ /incentive 概览 → 规则列表/新建/详情/编辑（v2）/启停 → 发放积分 → 流水列表/详情 → 人工调整；
 * 3) 兑换商城：新建商品 → 详情 → 编辑（v2）→ 立即兑换（提交申请 v3，扣分扣库存）→ 兑换详情 → 我的兑换申请；
 * 4) admin 审核通过 → 确认发放 → 核销确认（终态只读）；驳回/取消分支退分退库存；
 * 5) 积分榜单：个人/科室 × 月度/年度 + 周期筛选；
 * 6) 360px / 390px 视口：概览/规则/账户/流水/榜单/商城/兑换申请主要页面无横向滚动，控件热区 ≥44px；
 * 7) 无内联脚本、无 hx-on、无 hx-vals="js:"、无内联 style，CSP 无 unsafe，控制台零错误；
 * 8) viewer / auditor 只读：无写/兑换入口，/incentive/rules/new、/incentive/points/award、兑换表单 403，详情无表单；
 * 9) 测试前后清理夹具用户/科室/人员/激励五表/审计/outbox/幂等键。
 */

const { Pool } = pg;

const RULE_CODE = 'e2e_repair_done';
const RULE_NAME = 'E2E 报修完工积分';
const RULE_NAME_EDITED = 'E2E 报修完工积分（修订）';
const REWARD_CODE = 'E2E-INC-THERMOS';
const REWARD_NAME = 'E2E 保温杯';
const REWARD_NAME_EDITED = 'E2E 保温杯（升级款）';

test.describe('S5 P1 报修积分（engineer 规则/发放/兑换全链；admin 审核/发放/核销；viewer/auditor 只读；360/390 响应式与热区）', () => {
  let pool: pg.Pool;

  test.beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL as string, max: 2 });
    await seed(pool);
  });

  test.afterAll(async () => {
    await cleanup(pool);
    await pool.end();
  });

  test('积分规则/发放/调整/流水/兑换商城/兑换审核/榜单 + 只读角色 + 响应式/热区/CSP/控制台零错误', async ({ page }) => {
    const tracker = trackConsoleErrors(page);
    const consoleErrors = tracker.errors;

    // ---- 未登录 /incentive → 302 /login?next= ----
    await page.goto('/incentive');
    expect(new URL(page.url()).pathname).toBe('/login');
    expect(page.url()).toContain('next=%2Fincentive');

    // ---- engineer：登录 → 顶部导航「报修积分」入口 → /incentive 概览 ----
    await login(page, ENG.username);
    const homeRes = await page.goto('/incentive');
    expect(homeRes?.status()).toBe(200);
    assertCsp(homeRes, '/incentive');
    await expect(page.locator('nav.nav a[href="/incentive"]')).toBeVisible();
    await expect(page.locator('h1#incentive-title')).toHaveText('报修积分');
    await expect(page.locator('a.button[href="/incentive/points/award"]')).toBeVisible();
    await expect(page.locator('a.button[href="/incentive/points/adjust"]')).toBeVisible();
    await expect(page.locator('a.button[href="/incentive/rules/new"]')).toBeVisible();
    await expect(page.locator('a.button[href="/incentive/rewards"]', { hasText: '去兑换' })).toBeVisible();
    await expect(page.locator('nav.tabs a.tab')).toHaveCount(7);
    await expect(page.locator('nav.tabs a.tab-active')).toHaveAttribute('href', '/incentive');
    await assertCleanHtml(page, '/incentive');

    // ---- 规则列表 → 新建规则 ----
    const rulesRes = await page.goto('/incentive/rules');
    expect(rulesRes?.status()).toBe(200);
    assertCsp(rulesRes, '/incentive/rules');
    await expect(page.locator('h1#rules-title')).toHaveText('积分规则');
    await expect(page.locator('a.button[href="/incentive/rules/new"]')).toBeVisible();
    await assertCleanHtml(page, '/incentive/rules');
    await page.click('a.button[href="/incentive/rules/new"]');
    await expect(page.locator('h1#form-title')).toHaveText('新建积分规则');
    await assertCleanHtml(page, '/incentive/rules/new');
    await page.fill('#f-code', RULE_CODE);
    await page.fill('#f-name', RULE_NAME);
    await page.selectOption('#f-category', 'repair');
    await page.fill('#f-points', '30');
    await page.fill('#f-maxPerMonth', '1000');
    await page.fill('#f-description', '完成报修工单并通过验收后发放。');
    await Promise.all([page.waitForURL(/\/incentive\/rules\/IRL-/), page.click('button[type="submit"]')]);
    const ruleUrl = page.url();
    const ruleId = /\/incentive\/rules\/(IRL-[A-Za-z0-9_-]+)/.exec(ruleUrl)?.[1] ?? '';
    expect(ruleId).not.toBe('');
    await expect(page.locator('h1#detail-title')).toHaveText(RULE_NAME);
    await expect(page.locator('main')).toContainText('启用中');
    await expect(page.locator('main')).toContainText('版本 v1');
    await expect(page.locator(`form[action="/incentive/rules/${ruleId}/toggle"] button:has-text("停用规则")`)).toBeVisible();
    await expect(page.locator(`a.button[href="/incentive/rules/${ruleId}/edit"]`)).toBeVisible();
    await assertCleanHtml(page, '/incentive/rules/:id');

    // ---- 编辑规则（v2） ----
    await page.click('a.button:has-text("编辑规则")');
    await expect(page.locator('h1#form-title')).toHaveText('编辑积分规则');
    await expect(page.locator('input[name="expectedVersion"]')).toHaveValue('1');
    await expect(page.locator('#f-name')).toHaveValue(RULE_NAME);
    await page.fill('#f-name', RULE_NAME_EDITED);
    await page.fill('#f-points', '40');
    await Promise.all([page.waitForURL(new RegExp(`/incentive/rules/${ruleId}$`)), page.click('button[type="submit"]')]);
    await expect(page.locator('h1#detail-title')).toHaveText(RULE_NAME_EDITED);
    await expect(page.locator('main')).toContainText('版本 v2');
    await expect(page.locator('main')).toContainText('40 分');

    // ---- 启停规则：停用（v3）→ 只读提示 → 重新启用（v4） ----
    await Promise.all([page.waitForURL(new RegExp(`/incentive/rules/${ruleId}$`)), page.click(`form[action="/incentive/rules/${ruleId}/toggle"] button:has-text("停用规则")`)]);
    await expect(page.locator('.readonly-notice')).toContainText('规则已停用');
    await expect(page.locator('main')).toContainText('版本 v3');
    await expect(page.locator(`form[action="/incentive/rules/${ruleId}/toggle"] button:has-text("启用规则")`)).toBeVisible();
    await Promise.all([page.waitForURL(new RegExp(`/incentive/rules/${ruleId}$`)), page.click(`form[action="/incentive/rules/${ruleId}/toggle"] button:has-text("启用规则")`)]);
    await expect(page.locator('main')).toContainText('版本 v4');
    await expect(page.locator('main')).toContainText('启用中');

    // ---- 发放积分：给 engineer 发放 100 分（不指定规则，直接给分）→ 302 流水详情 ----
    await page.goto('/incentive/points/award');
    await expect(page.locator('h1#form-title')).toHaveText('发放积分');
    await assertCleanHtml(page, '/incentive/points/award');
    await page.selectOption('#f-userId', ENG.id);
    await page.selectOption('#f-sourceType', 'manual');
    await page.fill('#f-sourceId', 'E2E-INC-AWARD-001');
    await page.fill('#f-points', '100');
    await page.fill('#f-occurredOn', '2026-02-10');
    await page.fill('#f-note', 'E2E 首次发放积分');
    await Promise.all([page.waitForURL(/\/incentive\/points\/ledger\/ILD-/), page.click('button[type="submit"]')]);
    const awardLedgerUrl = page.url();
    const awardLedgerId = /\/incentive\/points\/ledger\/(ILD-[A-Za-z0-9_-]+)/.exec(awardLedgerUrl)?.[1] ?? '';
    expect(awardLedgerId).not.toBe('');
    await expect(page.locator('h1#detail-title')).toContainText('积分获得');
    await expect(page.locator('main')).toContainText('+100');
    await expect(page.locator('main')).toContainText('余额 100');
    await expect(page.locator('main')).toContainText('E2E 首次发放积分');
    await assertCleanHtml(page, '/incentive/points/ledger/:id');

    // ---- 人工调整：+50（余额 150）→ 302 流水详情 ----
    await page.goto('/incentive/points/adjust');
    await expect(page.locator('h1#form-title')).toHaveText('人工调整积分');
    await page.selectOption('#f-userId', ENG.id);
    await page.fill('#f-points', '50');
    await page.fill('#f-occurredOn', '2026-02-11');
    await page.fill('#f-note', 'E2E 人工调整加分');
    await Promise.all([page.waitForURL(/\/incentive\/points\/ledger\/ILD-/), page.click('button[type="submit"]')]);
    await expect(page.locator('h1#detail-title')).toContainText('人工调整');
    await expect(page.locator('main')).toContainText('+50');
    await expect(page.locator('main')).toContainText('余额 150');

    // ---- 积分账户 / 流水列表 / 流水详情 ----
    await page.goto('/incentive/points?q=e2e_inc_engineer');
    await expect(page.locator('h1#points-title')).toHaveText('积分账户');
    await expect(page.locator('article.incentive-card', { hasText: ENG.displayName })).toContainText('150');
    await expect(page.locator('article.incentive-card', { hasText: ENG.displayName })).toContainText(DEPT_NAME);
    await assertCleanHtml(page, '/incentive/points');
    await page.goto(`/incentive/points/ledger?userId=${encodeURIComponent(ENG.id)}`);
    await expect(page.locator('h1#ledger-title')).toHaveText('积分流水');
    await expect(page.locator('main')).toContainText('E2E 首次发放积分');
    await expect(page.locator('main')).toContainText('E2E 人工调整加分');
    await expect(page.locator(`a[href="/incentive/points/ledger/${awardLedgerId}"]`).first()).toBeVisible();
    await assertCleanHtml(page, '/incentive/points/ledger');

    // ---- 兑换商城：新建商品 → 详情 → 编辑（v2）（engineer 具 incentive:write） ----
    await page.goto('/incentive/rewards/new');
    await expect(page.locator('h1#form-title')).toHaveText('新建兑换商品');
    await assertCleanHtml(page, '/incentive/rewards/new');
    await page.fill('#f-code', REWARD_CODE);
    await page.fill('#f-name', REWARD_NAME);
    await page.selectOption('#f-category', 'daily');
    await page.fill('#f-pointsCost', '60');
    await page.fill('#f-stock', '3');
    await page.fill('#f-description', 'E2E 积分兑换商品。');
    await Promise.all([page.waitForURL(/\/incentive\/rewards\/IRW-/), page.click('button[type="submit"]')]);
    const rewardUrl = page.url();
    const rewardId = /\/incentive\/rewards\/(IRW-[A-Za-z0-9_-]+)/.exec(rewardUrl)?.[1] ?? '';
    expect(rewardId).not.toBe('');
    await expect(page.locator('h1#detail-title')).toHaveText(REWARD_NAME);
    await expect(page.locator('main')).toContainText('已上架');
    await expect(page.locator('main')).toContainText('版本 v1');
    await expect(page.locator(`a.button[href="/incentive/rewards/${rewardId}/edit"]`)).toBeVisible();
    await expect(page.locator(`form[action="/incentive/rewards/${rewardId}/toggle"] button:has-text("下架商品")`)).toBeVisible();
    await assertCleanHtml(page, '/incentive/rewards/:id');
    await page.click('a.button:has-text("编辑商品")');
    await expect(page.locator('input[name="expectedVersion"]')).toHaveValue('1');
    await expect(page.locator('#f-name')).toHaveValue(REWARD_NAME);
    await page.fill('#f-name', REWARD_NAME_EDITED);
    await page.fill('#f-pointsCost', '50');
    await page.fill('#f-stock', '3');
    await Promise.all([page.waitForURL(new RegExp(`/incentive/rewards/${rewardId}$`)), page.click('button[type="submit"]')]);
    await expect(page.locator('h1#detail-title')).toHaveText(REWARD_NAME_EDITED);
    await expect(page.locator('main')).toContainText('版本 v2');
    await expect(page.locator('main')).toContainText('50 分');

    // ---- engineer：兑换商城列表 → 商品详情 → 立即兑换（2 件 = 100 分；余额 150→50；库存 3→1；商品 v3） ----
    const mallRes = await page.goto('/incentive/rewards');
    expect(mallRes?.status()).toBe(200);
    assertCsp(mallRes, '/incentive/rewards');
    await expect(page.locator('h1#rewards-title')).toHaveText('兑换商城');
    const rewardCard = page.locator('article.incentive-card', { hasText: REWARD_NAME_EDITED });
    await expect(rewardCard).toContainText('50 分');
    await expect(rewardCard).toContainText('3 件');
    await expect(rewardCard.locator(`a[href="/incentive/rewards/${rewardId}/redeem"]`)).toBeVisible();
    await assertCleanHtml(page, '/incentive/rewards');
    await page.goto(`/incentive/rewards/${rewardId}`);
    await expect(page.locator('h1#detail-title')).toHaveText(REWARD_NAME_EDITED);
    await Promise.all([page.waitForURL(new RegExp(`/incentive/rewards/${rewardId}/redeem$`)), page.click(`a.button[href="/incentive/rewards/${rewardId}/redeem"]`)]);
    await expect(page.locator('h1#form-title')).toHaveText('提交兑换申请');
    await expect(page.locator('#f-rewardId')).toHaveValue(rewardId);
    await expect(page.locator('#f-quantity')).toHaveValue('1');
    await assertCleanHtml(page, '/incentive/rewards/:id/redeem');
    await page.fill('#f-quantity', '2');
    await page.fill('#f-remark', 'E2E 兑换保温杯 2 件');
    await Promise.all([page.waitForURL(/\/incentive\/redemptions\/IRD-/), page.click('button[type="submit"]')]);
    const redemptionUrl = page.url();
    const redemptionId = /\/incentive\/redemptions\/(IRD-[A-Za-z0-9_-]+)/.exec(redemptionUrl)?.[1] ?? '';
    expect(redemptionId).not.toBe('');
    await expect(page.locator('h1#detail-title')).toHaveText(REWARD_NAME_EDITED);
    await expect(page.locator('main')).toContainText('待审核');
    await expect(page.locator('main')).toContainText('100 分');
    await expect(page.locator('main')).toContainText('×2');
    await expect(page.locator('main')).toContainText('版本 v1');
    await expect(page.locator(`form[action="/incentive/redemptions/${redemptionId}/action"]`)).toHaveCount(0);
    await expect(page.locator('main')).toContainText('仅积分管理员可执行审核');
    await expect(page.locator('#ledger-title')).toContainText('关联积分流水（1）');
    await expect(page.locator('main')).toContainText('兑换扣减');
    await expect(page.locator('main')).toContainText('-100');
    await assertCleanHtml(page, '/incentive/redemptions/:id');

    // 兑换后：余额 50 / 商品库存 1 / 已兑换 2；兑换申请列表 mine=true 可见
    await page.goto('/incentive/points?q=e2e_inc_engineer');
    await expect(page.locator('article.incentive-card', { hasText: ENG.displayName })).toContainText('50');
    await page.goto('/incentive/redemptions?mine=true');
    await expect(page.locator('h1#redemptions-title')).toHaveText('兑换申请');
    await expect(page.locator('article.incentive-card', { hasText: REWARD_NAME_EDITED })).toContainText('待审核');
    await assertCleanHtml(page, '/incentive/redemptions');
    await logout(page);

    // ---- admin：审核通过（v2）→ 确认发放（v3）→ 核销确认（v4，终态只读） ----
    await login(page, ADM.username);
    await page.goto(redemptionUrl);
    await expect(page.locator(`form[action="/incentive/redemptions/${redemptionId}/action"] button:has-text("审核通过")`)).toBeVisible();
    await expect(page.locator(`form[action="/incentive/redemptions/${redemptionId}/action"] button:has-text("驳回申请")`)).toBeVisible();
    await expect(page.locator(`form[action="/incentive/redemptions/${redemptionId}/action"] button:has-text("取消申请")`)).toBeVisible();
    await Promise.all([page.waitForURL(new RegExp(`/incentive/redemptions/${redemptionId}$`)), page.click(`form[action="/incentive/redemptions/${redemptionId}/action"] button:has-text("审核通过")`)]);
    await expect(page.locator('main')).toContainText('已通过');
    await expect(page.locator('main')).toContainText('版本 v2');
    await expect(page.locator(`form[action="/incentive/redemptions/${redemptionId}/action"] button:has-text("确认发放")`)).toBeVisible();
    await Promise.all([page.waitForURL(new RegExp(`/incentive/redemptions/${redemptionId}$`)), page.click(`form[action="/incentive/redemptions/${redemptionId}/action"] button:has-text("确认发放")`)]);
    await expect(page.locator('main')).toContainText('已发放');
    await expect(page.locator('main')).toContainText('版本 v3');
    await Promise.all([page.waitForURL(new RegExp(`/incentive/redemptions/${redemptionId}$`)), page.click(`form[action="/incentive/redemptions/${redemptionId}/action"] button:has-text("核销确认")`)]);
    await expect(page.locator('main')).toContainText('已核销');
    await expect(page.locator('main')).toContainText('版本 v4');
    await expect(page.locator(`form[action="/incentive/redemptions/${redemptionId}/action"]`)).toHaveCount(0);
    await expect(page.locator('.readonly-notice')).toContainText('已无可用动作');
    await assertCleanHtml(page, '/incentive/redemptions/:id（终态）');

    // ---- 驳回分支：engineer 再兑换 1 件（50 分，余额 50→0，库存 1→0）→ admin 驳回（退分退库存：余额 50、库存 1） ----
    await logout(page);
    await login(page, ENG.username);
    await page.goto(`/incentive/rewards/${rewardId}/redeem`);
    await page.fill('#f-quantity', '1');
    await page.fill('#f-remark', 'E2E 驳回分支');
    await Promise.all([page.waitForURL(/\/incentive\/redemptions\/IRD-/), page.click('button[type="submit"]')]);
    const rejectUrl = page.url();
    const rejectId = /\/incentive\/redemptions\/(IRD-[A-Za-z0-9_-]+)/.exec(rejectUrl)?.[1] ?? '';
    expect(rejectId).not.toBe('');
    await expect(page.locator('main')).toContainText('50 分');
    await logout(page);
    await login(page, ADM.username);
    await page.goto(rejectUrl);
    await Promise.all([page.waitForURL(new RegExp(`/incentive/redemptions/${rejectId}$`)), page.click(`form[action="/incentive/redemptions/${rejectId}/action"] button:has-text("驳回申请")`)]);
    await expect(page.locator('main')).toContainText('已驳回');
    await expect(page.locator('#ledger-title')).toContainText('关联积分流水（2）');
    await expect(page.locator('main')).toContainText('兑换退回');
    await expect(page.locator('main')).toContainText('+50');
    await expect(page.locator('main')).toContainText('余额 50');
    await page.goto(`/incentive/rewards/${rewardId}`);
    await expect(page.locator('main')).toContainText('1 件');
    await page.goto('/incentive/points?q=e2e_inc_engineer');
    await expect(page.locator('article.incentive-card', { hasText: ENG.displayName })).toContainText('50');

    // ---- 取消分支：engineer 兑换 1 件（余额 50→0）→ admin 取消申请（退分退库存：余额 50、库存 1） ----
    await logout(page);
    await login(page, ENG.username);
    await page.goto(`/incentive/rewards/${rewardId}/redeem`);
    await page.fill('#f-quantity', '1');
    await Promise.all([page.waitForURL(/\/incentive\/redemptions\/IRD-/), page.click('button[type="submit"]')]);
    const cancelUrl = page.url();
    const cancelId = /\/incentive\/redemptions\/(IRD-[A-Za-z0-9_-]+)/.exec(cancelUrl)?.[1] ?? '';
    expect(cancelId).not.toBe('');
    await logout(page);
    await login(page, ADM.username);
    await page.goto(cancelUrl);
    await Promise.all([page.waitForURL(new RegExp(`/incentive/redemptions/${cancelId}$`)), page.click(`form[action="/incentive/redemptions/${cancelId}/action"] button:has-text("取消申请")`)]);
    await expect(page.locator('main')).toContainText('已取消');
    await expect(page.locator('main')).toContainText('+50');
    await page.goto(`/incentive/rewards/${rewardId}`);
    await expect(page.locator('main')).toContainText('1 件');

    // ---- 积分榜单：个人月榜（2026-02：engineer 150 分）+ 科室年榜 + 周期筛选 ----
    const boardRes = await page.goto('/incentive/leaderboard?scope=personal&period=month&periodKey=2026-02');
    expect(boardRes?.status()).toBe(200);
    assertCsp(boardRes, '/incentive/leaderboard');
    await expect(page.locator('h1#board-title')).toHaveText('积分榜单');
    await expect(page.locator('main')).toContainText('个人榜');
    await expect(page.locator('main')).toContainText('2026-02');
    await expect(page.locator('.incentive-rank-item', { hasText: ENG.displayName })).toContainText('100 分');
    await expect(page.locator('.incentive-rank-item', { hasText: ENG.displayName })).toContainText(DEPT_NAME);
    await assertCleanHtml(page, '/incentive/leaderboard');
    await page.selectOption('#filter-scope', 'department');
    await page.selectOption('#filter-period', 'year');
    await page.fill('#filter-period-key', '2026');
    await Promise.all([page.waitForURL(/\/incentive\/leaderboard\?/), page.click('form[action="/incentive/leaderboard"] button[type="submit"]')]);
    await expect(page.locator('main')).toContainText('科室榜');
    await expect(page.locator('main')).toContainText('2026');
    await expect(page.locator('.incentive-rank-item', { hasText: DEPT_NAME })).toContainText('100 分');

    // ---- 360 / 390：主要页面无横向溢出、热区 ≥44px ----
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      for (const [path, label] of [
        ['/incentive', '积分概览'],
        ['/incentive/rules', '积分规则'],
        [ruleUrl, '规则详情'],
        ['/incentive/rules/new', '新建规则'],
        ['/incentive/points', '积分账户'],
        ['/incentive/points/ledger', '积分流水'],
        [awardLedgerUrl, '流水详情'],
        ['/incentive/points/award', '发放积分'],
        ['/incentive/leaderboard', '积分榜单'],
        ['/incentive/rewards', '兑换商城'],
        [rewardUrl, '商品详情'],
        [`/incentive/rewards/${rewardId}/redeem`, '提交兑换'],
        ['/incentive/redemptions', '兑换申请'],
        [redemptionUrl, '兑换详情'],
      ] as const) {
        await page.goto(path);
        await assertNoHorizontalOverflow(page, `${label} ${width}px`);
        await assertTouchTargets(page, `${label} ${width}px`);
      }
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await logout(page);

    // ---- viewer：只读（无写/兑换入口；写/兑换页面 403；详情无表单） ----
    await login(page, VIEW.username);
    const vHome = await page.goto('/incentive');
    expect(vHome?.status()).toBe(200);
    assertCsp(vHome, 'viewer /incentive');
    await expect(page.locator('a.button[href="/incentive/points/award"]')).toHaveCount(0);
    await expect(page.locator('a.button[href="/incentive/points/adjust"]')).toHaveCount(0);
    await expect(page.locator('a.button[href="/incentive/rules/new"]')).toHaveCount(0);
    await expect(page.locator('a.button', { hasText: '去兑换' })).toHaveCount(0);
    for (const path of ['/incentive/rules/new', '/incentive/points/award', '/incentive/points/adjust', `/incentive/rewards/${rewardId}/redeem`]) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(403);
    }
    await page.goto(ruleUrl);
    await expect(page.locator('h1#detail-title')).toHaveText(RULE_NAME_EDITED);
    await expect(page.locator('a.button', { hasText: '编辑规则' })).toHaveCount(0);
    await expect(page.locator(`form[action="/incentive/rules/${ruleId}/toggle"]`)).toHaveCount(0);
    await page.goto(rewardUrl);
    await expect(page.locator(`a.button[href="/incentive/rewards/${rewardId}/edit"]`)).toHaveCount(0);
    await expect(page.locator(`form[action="/incentive/rewards/${rewardId}/toggle"]`)).toHaveCount(0);
    await expect(page.locator(`a[href="/incentive/rewards/${rewardId}/redeem"]`)).toHaveCount(0);
    await page.goto(redemptionUrl);
    await expect(page.locator(`form[action="/incentive/redemptions/${redemptionId}/action"]`)).toHaveCount(0);
    await logout(page);

    // ---- auditor：只读（列表无新建入口；/incentive/points/award 403；兑换详情无审核动作） ----
    await login(page, AUD.username);
    await page.goto('/incentive/rules');
    await expect(page.locator('a.button[href="/incentive/rules/new"]')).toHaveCount(0);
    await expect(page.locator(`a[href="/incentive/rules/${ruleId}/edit"]`)).toHaveCount(0);
    const audForbidden = await page.goto('/incentive/points/award');
    expect(audForbidden?.status()).toBe(403);
    await page.goto(cancelUrl);
    await expect(page.locator('h1#detail-title')).toHaveText(REWARD_NAME_EDITED);
    await expect(page.locator(`form[action="/incentive/redemptions/${cancelId}/action"]`)).toHaveCount(0);
    await logout(page);

    // 预期内的 403/422 导航会触发浏览器资源错误日志，仅过滤这两类；其余控制台错误与页面异常必须为 0。
    expect(consoleErrors.filter((m) => !/status of (403|422)/.test(m))).toEqual([]);
  });
});
