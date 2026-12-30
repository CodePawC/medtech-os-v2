import { test, expect } from '@playwright/test';
import pg from 'pg';
import {
  ENG,
  VIEW,
  AUD,
  cleanup,
  seed,
  login,
  logout,
  assertNoHorizontalOverflow,
  assertTouchTargets,
  assertCleanHtml,
  assertCsp,
  trackConsoleErrors,
} from './finance-helpers.js';

/**
 * S5-b finance e2e（门禁 9，现代 Chromium）：
 * 1) engineer 登录 → 顶部导航「财务」→ /finance 概览 → 合同台账 → 新建合同 → 详情 → 编辑（v2）→ 新增金额变更（+2500.50 → v3）；
 * 2) 合同状态：标记部分开票 → 归档（只读提示/表单隐藏）→ 恢复履行；
 * 3) 发票：新建（价税自动计算）→ 核验通过 → 进入财务核销 → 确认支付归档（终态只读）；驳回分支 → 重新提交核验；
 * 4) 预算：新建 → 批准 → 登记执行（超支预警 125.50/100 → 126%）→ 关闭（只读）；
 * 5) 固定资产：新建 → 月度折旧计提（950.00）→ 折旧明细列表 → 编辑为已处置（只读）；
 * 6) viewer / auditor 只读：无新建/编辑入口，/new 403，详情无表单；未登录 /finance 302 /login?next=；
 * 7) 360px / 390px 视口：概览/合同列表/合同新建/详情/编辑/发票/预算/固定资产/折旧列表无横向溢出，控件热区 ≥44px；
 * 8) 无内联脚本、无 hx-on、无 hx-vals="js:"、无内联 style，CSP 无 unsafe，控制台零错误；
 * 9) 测试前后清理夹具用户/财务六表/审计/outbox/幂等键。
 */

const { Pool } = pg;

const CT_NAME = 'E2E 影像设备采购合同';
const CT_NAME_EDITED = 'E2E 影像设备采购合同（修订）';
const CT_CODE = 'E2E-FIN-CT-001';
const INV_NO = 'E2E-FIN-INV-001';
const BDG_CODE = 'E2E-FIN-BDG-001';
const ASSET_CARD = 'E2E-FIN-FA-001';

test.describe('S5-b 财务（engineer 合同/发票/预算/固定资产/折旧全链；admin 状态流转；viewer/auditor 只读；360/390 响应式与热区）', () => {
  let pool: pg.Pool;

  test.beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL as string, max: 2 });
    await seed(pool);
  });

  test.afterAll(async () => {
    await cleanup(pool);
    await pool.end();
  });

  test('合同/发票/预算/固定资产/折旧全链 + 只读角色 + 响应式/热区/CSP/控制台零错误', async ({ page }) => {
    const tracker = trackConsoleErrors(page);
    const consoleErrors = tracker.errors;

    // ---- 未登录 /finance → 302 /login?next= ----
    await page.goto('/finance');
    expect(new URL(page.url()).pathname).toBe('/login');
    expect(page.url()).toContain('next=%2Ffinance');

    // ---- engineer：登录 → 顶部导航「财务」入口 → /finance 概览 ----
    await login(page, ENG.username);
    const homeRes = await page.goto('/finance');
    expect(homeRes?.status()).toBe(200);
    assertCsp(homeRes, '/finance');
    await expect(page.locator('nav.nav a[href="/finance"]')).toBeVisible();
    await expect(page.locator('h1#finance-title')).toHaveText('财务概览');
    await expect(page.locator('a.button[href="/finance/contracts/new"]')).toBeVisible();
    await expect(page.locator('a.button[href="/finance/invoices/new"]')).toBeVisible();
    await expect(page.locator('a.button[href="/finance/budgets/new"]')).toBeVisible();
    await expect(page.locator('a.button[href="/finance/fixed-assets/new"]')).toBeVisible();
    await expect(page.locator('nav.tabs a.tab')).toHaveCount(6);
    await assertCleanHtml(page, '/finance');

    // ---- 合同台账列表 → 新建合同 ----
    const listRes = await page.goto('/finance/contracts');
    expect(listRes?.status()).toBe(200);
    assertCsp(listRes, '/finance/contracts');
    await expect(page.locator('h1#contracts-title')).toHaveText('合同台账');
    await expect(page.locator('a.button[href="/finance/contracts/new"]')).toBeVisible();
    await assertCleanHtml(page, '/finance/contracts');
    await page.click('a.button[href="/finance/contracts/new"]');
    await expect(page.locator('h1#form-title')).toHaveText('新建合同');
    await assertCleanHtml(page, '/finance/contracts/new');
    await page.fill('#f-code', CT_CODE);
    await page.fill('#f-name', CT_NAME);
    await page.selectOption('#f-contractType', 'equipment_procurement');
    await page.fill('#f-counterparty', '西门子医疗系统有限公司');
    await page.fill('#f-amount', '120000.50');
    await page.fill('#f-startDate', '2027-01-01');
    await page.fill('#f-endDate', '2099-12-31');
    await page.fill('#f-description', '影像设备采购与安装调试。');
    await Promise.all([page.waitForURL(/\/finance\/contracts\/CT-/), page.click('button[type="submit"]')]);
    const contractUrl = page.url();
    const contractId = /\/finance\/contracts\/(CT-[A-Za-z0-9_-]+)/.exec(contractUrl)?.[1] ?? '';
    expect(contractId).not.toBe('');
    await expect(page.locator('h1#detail-title')).toHaveText(CT_NAME);
    await expect(page.locator('main')).toContainText('履行中');
    await expect(page.locator('main')).toContainText('版本 v1');
    await expect(page.locator('main')).toContainText('¥120000.50');
    await expect(page.locator(`form[action="/finance/contracts/${contractId}/status"] button:has-text("标记部分开票")`)).toBeVisible();
    await expect(page.locator(`form[action="/finance/contracts/${contractId}/changes"]`)).toBeVisible();
    await assertCleanHtml(page, '/finance/contracts/:id');

    // ---- 编辑合同（v2） ----
    await page.click('a.button:has-text("编辑合同")');
    await expect(page.locator('h1#form-title')).toContainText('编辑合同');
    await expect(page.locator('input[name="expectedVersion"]')).toHaveValue('1');
    await expect(page.locator('#f-name')).toHaveValue(CT_NAME);
    await page.fill('#f-name', CT_NAME_EDITED);
    await Promise.all([page.waitForURL(new RegExp(`/finance/contracts/${contractId}$`)), page.click('button[type="submit"]')]);
    await expect(page.locator('h1#detail-title')).toHaveText(CT_NAME_EDITED);
    await expect(page.locator('main')).toContainText('版本 v2');

    // ---- 新增金额变更（+2500.50 → 合同金额 122501.00 / v3 / 变更记录 1） ----
    await page.selectOption('#cc-changeType', 'amount');
    await page.fill('#cc-changeDate', '2027-03-01');
    await page.fill('#cc-amountDelta', '2500.50');
    await page.fill('#cc-reason', '增加配套附件与安装服务。');
    await Promise.all([page.waitForURL(new RegExp(`/finance/contracts/${contractId}$`)), page.click('form[action="/finance/contracts/' + contractId + '/changes"] button[type="submit"]')]);
    await expect(page.locator('main')).toContainText('版本 v3');
    await expect(page.locator('main')).toContainText('¥122501.00');
    await expect(page.locator('#changes-title')).toContainText('变更记录（1）');
    await expect(page.locator('.finance-list-item')).toContainText('增加配套附件与安装服务。');

    // ---- 合同状态：标记部分开票（v4）→ 归档（v5，只读提示/编辑与表单隐藏）→ 恢复履行（v6） ----
    await Promise.all([page.waitForURL(new RegExp(`/finance/contracts/${contractId}$`)), page.click('form[action="/finance/contracts/' + contractId + '/status"] button:has-text("标记部分开票")')]);
    await expect(page.locator('main')).toContainText('部分开票');
    await expect(page.locator('main')).toContainText('版本 v4');
    await Promise.all([page.waitForURL(new RegExp(`/finance/contracts/${contractId}$`)), page.click('form[action="/finance/contracts/' + contractId + '/status"] button:has-text("归档合同")')]);
    await expect(page.locator('main')).toContainText('已归档');
    await expect(page.locator('main')).toContainText('版本 v5');
    await expect(page.locator('.readonly-notice')).toContainText('合同已归档，资料只读');
    await expect(page.locator('a.button', { hasText: '编辑合同' })).toHaveCount(0);
    await expect(page.locator(`form[action="/finance/contracts/${contractId}/changes"]`)).toHaveCount(0);
    await expect(page.locator(`form[action="/finance/contracts/${contractId}/status"] button:has-text("归档合同")`)).toHaveCount(0);
    await expect(page.locator(`form[action="/finance/contracts/${contractId}/status"] button:has-text("恢复履行")`)).toBeVisible();
    const editArchived = await page.goto(`${contractUrl}/edit`);
    expect(editArchived?.status()).toBe(422);
    await page.goto(contractUrl);
    await Promise.all([page.waitForURL(new RegExp(`/finance/contracts/${contractId}$`)), page.click('form[action="/finance/contracts/' + contractId + '/status"] button:has-text("恢复履行")')]);
    await expect(page.locator('main')).toContainText('履行中');
    await expect(page.locator('main')).toContainText('版本 v6');

    // ---- 发票：新建（不含税 1000 / 税率 13 → 税额 130 / 合计 1130，关联合同）→ 核验 → 核销 → 支付归档 ----
    await page.goto('/finance/invoices/new');
    await expect(page.locator('h1#form-title')).toHaveText('登记发票');
    await page.selectOption('#f-direction', 'received');
    await page.fill('#f-invoiceNo', INV_NO);
    await page.fill('#f-title', '影像设备采购款');
    await page.selectOption('#f-contractId', contractId);
    await page.fill('#f-amountExclTax', '1000');
    await page.fill('#f-taxRate', '13');
    await page.fill('#f-issueDate', '2027-03-10');
    await Promise.all([page.waitForURL(/\/finance\/invoices\/INV-/), page.click('button[type="submit"]')]);
    const invoiceUrl = page.url();
    const invoiceId = /\/finance\/invoices\/(INV-[A-Za-z0-9_-]+)/.exec(invoiceUrl)?.[1] ?? '';
    expect(invoiceId).not.toBe('');
    await expect(page.locator('h1#detail-title')).toContainText(INV_NO);
    await expect(page.locator('main')).toContainText('待核验');
    await expect(page.locator('main')).toContainText('¥130.00');
    await expect(page.locator('main')).toContainText('¥1130.00');
    await expect(page.locator('main')).toContainText('版本 v1');
    await assertCleanHtml(page, '/finance/invoices/:id');
    await Promise.all([page.waitForURL(new RegExp(`/finance/invoices/${invoiceId}$`)), page.click('form[action="/finance/invoices/' + invoiceId + '/status"] button:has-text("核验通过")')]);
    await expect(page.locator('main')).toContainText('已核验待付款');
    await expect(page.locator('main')).toContainText('版本 v2');
    await Promise.all([page.waitForURL(new RegExp(`/finance/invoices/${invoiceId}$`)), page.click('form[action="/finance/invoices/' + invoiceId + '/status"] button:has-text("进入财务核销")')]);
    await expect(page.locator('main')).toContainText('财务核销中');
    await expect(page.locator('main')).toContainText('版本 v3');
    await Promise.all([page.waitForURL(new RegExp(`/finance/invoices/${invoiceId}$`)), page.click('form[action="/finance/invoices/' + invoiceId + '/status"] button:has-text("确认支付归档")')]);
    await expect(page.locator('main')).toContainText('已支付归档');
    await expect(page.locator('main')).toContainText('版本 v4');
    await expect(page.locator(`form[action="/finance/invoices/${invoiceId}/status"]`)).toHaveCount(0);
    await expect(page.locator('a.button', { hasText: '编辑发票' })).toHaveCount(0);

    // 发票驳回分支：新建 → 驳回 → 重新提交核验
    await page.goto('/finance/invoices/new');
    await page.selectOption('#f-direction', 'issued');
    await page.fill('#f-invoiceNo', 'E2E-FIN-INV-002');
    await page.fill('#f-amountExclTax', '500');
    await page.fill('#f-taxRate', '6');
    await page.fill('#f-issueDate', '2027-03-12');
    await Promise.all([page.waitForURL(/\/finance\/invoices\/INV-/), page.click('button[type="submit"]')]);
    const rejUrl = page.url();
    const rejId = /\/finance\/invoices\/(INV-[A-Za-z0-9_-]+)/.exec(rejUrl)?.[1] ?? '';
    expect(rejId).not.toBe('');
    await Promise.all([page.waitForURL(new RegExp(`/finance/invoices/${rejId}$`)), page.click('form[action="/finance/invoices/' + rejId + '/status"] button:has-text("驳回发票")')]);
    await expect(page.locator('main')).toContainText('已驳回');
    await Promise.all([page.waitForURL(new RegExp(`/finance/invoices/${rejId}$`)), page.click('form[action="/finance/invoices/' + rejId + '/status"] button:has-text("重新提交核验")')]);
    await expect(page.locator('main')).toContainText('待核验');

    // ---- 合同详情关联发票显示 1 张 / 已开票 ¥1130.00 ----
    await page.goto(contractUrl);
    await expect(page.locator('main')).toContainText('¥1130.00（1 张发票）');
    await expect(page.locator('main')).toContainText(INV_NO);

    // ---- 预算：新建 → 批准 → 登记执行 50 → 75.50（超支 25.50 / 126%）→ 关闭只读 ----
    await page.goto('/finance/budgets/new');
    await expect(page.locator('h1#form-title')).toHaveText('新建预算');
    await page.fill('#f-code', BDG_CODE);
    await page.fill('#f-name', 'E2E 设备购置预算');
    await page.fill('#f-year', '2026');
    await page.fill('#f-department', '设备科');
    await page.selectOption('#f-category', 'equipment');
    await page.fill('#f-amount', '100');
    await Promise.all([page.waitForURL(/\/finance\/budgets\/BDG-/), page.click('button[type="submit"]')]);
    const budgetUrl = page.url();
    const budgetId = /\/finance\/budgets\/(BDG-[A-Za-z0-9_-]+)/.exec(budgetUrl)?.[1] ?? '';
    expect(budgetId).not.toBe('');
    await expect(page.locator('h1#detail-title')).toHaveText('E2E 设备购置预算');
    await expect(page.locator('main')).toContainText('编制中');
    await expect(page.locator('main')).toContainText('当前状态不可登记执行');
    await Promise.all([page.waitForURL(new RegExp(`/finance/budgets/${budgetId}$`)), page.click('form[action="/finance/budgets/' + budgetId + '/status"] button:has-text("批准预算")')]);
    await expect(page.locator('main')).toContainText('已批准');
    await expect(page.locator('main')).toContainText('版本 v2');
    await expect(page.locator(`form[action="/finance/budgets/${budgetId}/executions"]`)).toBeVisible();
    await page.fill('#be-amount', '50');
    await page.fill('#be-note', '首笔支出');
    await Promise.all([page.waitForURL(new RegExp(`/finance/budgets/${budgetId}$`)), page.click('form[action="/finance/budgets/' + budgetId + '/executions"] button[type="submit"]')]);
    await expect(page.locator('main')).toContainText('执行中');
    await expect(page.locator('main')).toContainText('版本 v3');
    await expect(page.locator('main')).toContainText('¥50.00');
    await page.fill('#be-amount', '75.50');
    await Promise.all([page.waitForURL(new RegExp(`/finance/budgets/${budgetId}$`)), page.click('form[action="/finance/budgets/' + budgetId + '/executions"] button[type="submit"]')]);
    await expect(page.locator('main')).toContainText('版本 v4');
    await expect(page.locator('main')).toContainText('¥125.50');
    await expect(page.locator('main')).toContainText('超支 25.50');
    await expect(page.locator('main')).toContainText('126%');
    await Promise.all([page.waitForURL(new RegExp(`/finance/budgets/${budgetId}$`)), page.click('form[action="/finance/budgets/' + budgetId + '/status"] button:has-text("关闭预算")')]);
    await expect(page.locator('main')).toContainText('已关闭');
    await expect(page.locator('.readonly-notice')).toContainText('预算已关闭，资料与执行金额只读');
    await expect(page.locator(`form[action="/finance/budgets/${budgetId}/executions"]`)).toHaveCount(0);
    const editClosed = await page.goto(`${budgetUrl}/edit`);
    expect(editClosed?.status()).toBe(422);

    // ---- 固定资产：新建 → 计提 2026-01 折旧 950.00 → 折旧列表 → 编辑为已处置（只读） ----
    await page.goto('/finance/fixed-assets/new');
    await expect(page.locator('h1#form-title')).toHaveText('新建固定资产卡片');
    await page.fill('#f-cardNo', ASSET_CARD);
    await page.fill('#f-name', 'E2E 彩色多普勒超声诊断仪');
    await page.selectOption('#f-category', 'medical_equipment');
    await page.fill('#f-originalValue', '120000');
    await page.fill('#f-residualRate', '5');
    await page.fill('#f-usefulLifeYears', '10');
    await page.selectOption('#f-depreciationMethod', 'straight_line');
    await page.fill('#f-startDate', '2026-01-01');
    await page.fill('#f-usingDepartment', '超声科');
    await page.fill('#f-responsiblePerson', '王工');
    await Promise.all([page.waitForURL(/\/finance\/fixed-assets\/FA-/), page.click('button[type="submit"]')]);
    const assetUrl = page.url();
    const assetId = /\/finance\/fixed-assets\/(FA-[A-Za-z0-9_-]+)/.exec(assetUrl)?.[1] ?? '';
    expect(assetId).not.toBe('');
    await expect(page.locator('h1#detail-title')).toHaveText('E2E 彩色多普勒超声诊断仪');
    await expect(page.locator('main')).toContainText('¥120000.00');
    await expect(page.locator('main')).toContainText('尚未计提折旧');
    await assertCleanHtml(page, '/finance/fixed-assets/:id');
    await page.fill('#dp-period', '2026-01');
    await page.fill('#dp-note', '首月计提');
    await Promise.all([page.waitForURL(new RegExp(`/finance/fixed-assets/${assetId}\\?accrued=DPR-`)), page.click('form[action="/finance/depreciation"] button[type="submit"]')]);
    await expect(page.locator('main')).toContainText('¥950.00');
    await expect(page.locator('main')).toContainText('¥119050.00');
    await expect(page.locator('#entries-title')).toContainText('折旧计提明细（1）');
    await expect(page.locator('main')).toContainText('首月计提');
    await page.goto('/finance/depreciation');
    await expect(page.locator('h1#dep-title')).toHaveText('折旧计提明细');
    await expect(page.locator(`article.finance-card:has(a[href="/finance/fixed-assets/${assetId}"])`)).toContainText('¥950.00');
    await page.goto(`${assetUrl}/edit`);
    await expect(page.locator('h1#form-title')).toContainText('编辑固定资产');
    await page.selectOption('#f-status', 'disposed');
    await Promise.all([page.waitForURL(new RegExp(`/finance/fixed-assets/${assetId}$`)), page.click('button[type="submit"]')]);
    await expect(page.locator('.readonly-notice')).toContainText('资产已处置，卡片与折旧记录只读');
    await expect(page.locator('a.button', { hasText: '编辑卡片' })).toHaveCount(0);
    await expect(page.locator('form[action="/finance/depreciation"]')).toHaveCount(0);
    const editDisposed = await page.goto(`${assetUrl}/edit`);
    expect(editDisposed?.status()).toBe(422);

    // ---- 360 / 390：主要页面无横向溢出、热区 ≥44px ----
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      for (const [path, label] of [
        ['/finance', '财务概览'],
        ['/finance/contracts', '合同台账'],
        ['/finance/contracts/new', '新建合同'],
        [contractUrl, '合同详情'],
        [`${contractUrl}/edit`, '编辑合同'],
        ['/finance/invoices', '发票管理'],
        [invoiceUrl, '发票详情'],
        ['/finance/budgets', '预算管理'],
        [budgetUrl, '预算详情'],
        ['/finance/fixed-assets', '固定资产'],
        [assetUrl, '资产卡片'],
        ['/finance/depreciation', '折旧明细'],
      ] as const) {
        await page.goto(path);
        await assertNoHorizontalOverflow(page, `${label} ${width}px`);
        await assertTouchTargets(page, `${label} ${width}px`);
      }
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await logout(page);

    // ---- viewer：只读（无新建/编辑入口；/new 403；详情无表单） ----
    await login(page, VIEW.username);
    const vHome = await page.goto('/finance');
    expect(vHome?.status()).toBe(200);
    assertCsp(vHome, 'viewer /finance');
    await expect(page.locator('a.button[href="/finance/contracts/new"]')).toHaveCount(0);
    await expect(page.locator('a.button[href="/finance/invoices/new"]')).toHaveCount(0);
    await expect(page.locator('a.button[href="/finance/budgets/new"]')).toHaveCount(0);
    await expect(page.locator('a.button[href="/finance/fixed-assets/new"]')).toHaveCount(0);
    for (const path of ['/finance/contracts/new', '/finance/invoices/new', '/finance/budgets/new', '/finance/fixed-assets/new']) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(403);
    }
    await page.goto(contractUrl);
    await expect(page.locator('h1#detail-title')).toHaveText(CT_NAME_EDITED);
    await expect(page.locator('a.button', { hasText: '编辑合同' })).toHaveCount(0);
    await expect(page.locator(`form[action="/finance/contracts/${contractId}/status"]`)).toHaveCount(0);
    await expect(page.locator(`form[action="/finance/contracts/${contractId}/changes"]`)).toHaveCount(0);
    await page.goto(invoiceUrl);
    await expect(page.locator(`form[action="/finance/invoices/${invoiceId}/status"]`)).toHaveCount(0);
    await expect(page.locator('a.button', { hasText: '编辑发票' })).toHaveCount(0);
    await page.goto(budgetUrl);
    await expect(page.locator(`form[action="/finance/budgets/${budgetId}/status"]`)).toHaveCount(0);
    await expect(page.locator(`form[action="/finance/budgets/${budgetId}/executions"]`)).toHaveCount(0);
    await page.goto(assetUrl);
    await expect(page.locator('form[action="/finance/depreciation"]')).toHaveCount(0);
    await expect(page.locator('a.button', { hasText: '编辑卡片' })).toHaveCount(0);
    await logout(page);

    // ---- auditor：只读（列表无新建入口；/finance/contracts/new 403） ----
    await login(page, AUD.username);
    await page.goto('/finance/contracts');
    await expect(page.locator('a.button[href="/finance/contracts/new"]')).toHaveCount(0);
    await expect(page.locator(`a[href="/finance/contracts/${contractId}/edit"]`)).toHaveCount(0);
    const audForbidden = await page.goto('/finance/contracts/new');
    expect(audForbidden?.status()).toBe(403);
    await logout(page);

    // 预期内的 403/422 导航会触发浏览器资源错误日志，仅过滤这两类；其余控制台错误与页面异常必须为 0。
    expect(consoleErrors.filter((m) => !/status of (403|422)/.test(m))).toEqual([]);
  });
});
