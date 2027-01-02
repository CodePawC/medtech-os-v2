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
  assertNoWriteForms,
  expectNoMatches,
  assertResponsivePages,
  assertCleanHtml,
  assertCsp,
  trackConsoleErrors,
} from './fixed-assets-helpers.js';

/**
 * P5 固定资产台账 e2e（门禁 9，现代 Chromium）：
 * 1) 未登录 /fixed-assets → 302 /login；管理员登录 → 列表（标题/导航/新建与批量入口/5 tabs/汇总条）；
 * 2) 卡片：新建（自动 cardNo）→ 详情（v1）→ 编辑（v2）→ 状态变更（v3）→ 计提折旧（v4 + 明细表）；
 * 3) 变更：调拨（?assetId= 预选）→ 待审批 → 批准 → 卡片 v6 履历 + 科室/责任人 + 关联变更；
 * 4) 盘点：新建 → 开始（快照明细）→ 登记 → 完成（只读）；导入：CSV 新建 → 仅按卡片号合并 → 已完成（未命中 error 不新建）；
 * 5) 对账：新建 → 计算（台账 vs 财务口径，差异 ≠ 0 → 不平衡）→ 关闭（只读）；
 * 6) 列表汇总条（P7-D）；批量折旧 e2e 见 fixed-assets-p7d.spec.ts；engineer 可写；viewer 只读；
 * 7) 390/1366 无溢出 + 390 热区 ≥44px；无内联脚本/style/hx-on，CSP 无 unsafe，控制台零错误；前后清理夹具。
 */

const { Pool } = pg;
const CARD_NAME = 'E2E 固资彩色多普勒超声诊断仪';
const CHANGE_DEPT = 'E2E 超声科';
const INV_TITLE = 'E2E 年度固定资产盘点';
const BATCH_NO = 'E2E-FIM-0001';
const REC_TITLE = 'E2E 固定资产对账';

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

test.describe('P5 固定资产台账（管理员全链；engineer 可写；viewer 只读；390/1366 响应式与热区）', () => {
  let pool: pg.Pool;

  test.beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL as string, max: 2 });
    await seed(pool);
  });

  test.afterAll(async () => {
    await cleanup(pool);
    await pool.end();
  });

  test('卡片/变更/盘点/导入/对账 SSR 全链 + 只读角色 + 响应式/热区/CSP/控制台零错误', async ({ page }) => {
    const tracker = trackConsoleErrors(page);

    // ---- 未登录访问 → 302 /login ----
    await page.goto('/fixed-assets');
    expect(new URL(page.url()).pathname).toBe('/login');

    // ---- 管理员：登录 → 固定资产台账列表 ----
    await login(page, ADM.username);
    const listRes = await page.goto('/fixed-assets');
    expect(listRes?.status()).toBe(200);
    assertCsp(listRes, '/fixed-assets');
    await expect(page.locator('h1#fa-title')).toHaveText('固定资产台账');
    await expect(page.locator('nav.nav a[href="/fixed-assets"]')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('a.button[href="/fixed-assets/new"]')).toBeVisible();
    await expect(page.locator('a.button[href="/fixed-assets/depreciation/batch"]')).toBeVisible();
    await expect(page.locator('nav.tabs a.tab')).toHaveCount(5);
    await expect(page.locator('nav.tabs a.tab.tab-active')).toContainText('资产卡片');
    // 列表汇总条（P7-D）：当前用户 · 共 N 张 · 原值合计 ¥X · 累计折旧 ¥Y · 账面净值 ¥Z
    await expect(page.locator('.hero-main p.lead')).toContainText('原值合计');
    await expect(page.locator('.hero-main p.lead')).toContainText('累计折旧');
    await expect(page.locator('.hero-main p.lead')).toContainText('账面净值');
    await expect(page.locator('.hero-main p.lead')).toContainText('¥');
    await assertCleanHtml(page, '/fixed-assets');

    // ---- 新建卡片（cardNo 留空自动生成；表单 POST → 302 详情） ----
    await page.click('a.button[href="/fixed-assets/new"]');
    await expect(page.locator('h1#form-title')).toHaveText('新建固定资产卡片');
    await assertCleanHtml(page, '/fixed-assets/new');
    await page.fill('#f-name', CARD_NAME);
    await page.selectOption('#f-category', 'medical_equipment');
    await page.fill('#f-originalValue', '120000.00');
    await page.fill('#f-residualRate', '5.00');
    await page.fill('#f-usefulLifeYears', '10');
    await page.selectOption('#f-depreciationMethod', 'straight_line');
    await page.fill('#f-startDate', '2026-01-01');
    await page.fill('#f-usingDepartment', CHANGE_DEPT);
    await page.fill('#f-responsiblePerson', 'E2E 王工');
    await page.selectOption('#f-status', 'in_use');
    await page.fill('#f-remark', 'E2E 首次建档');
    await Promise.all([page.waitForURL(/\/fixed-assets\/FA-[A-Za-z0-9_-]+$/), page.click('form.fa-form button[type="submit"]')]);
    const cardPath = new URL(page.url()).pathname;
    const cardId = /\/fixed-assets\/(FA-[A-Za-z0-9_-]+)$/.exec(cardPath)?.[1] ?? '';
    expect(cardId).not.toBe('');
    await expect(page.locator('h1#detail-title')).toHaveText(CARD_NAME);
    await expect(page.locator('.lead .badge').first()).toContainText('在用');
    await expect(page.locator('.lead')).toContainText('医疗设备');
    await expect(page.locator('main')).toContainText('版本 v1');
    await expect(page.locator('main')).toContainText('¥120000.00');
    await expect(page.locator('.timeline-item')).toHaveCount(1);
    await expect(page.locator('.timeline')).toContainText('新建');
    await expect(page.locator(`a.button[href="${cardPath}/edit"]`)).toBeVisible();
    await expect(page.locator(`form[action="${cardPath}/status"]`)).toHaveCount(3);
    await expect(page.locator(`a.button[href="/fixed-assets/changes/new?assetId=${cardId}"]`)).toBeVisible();
    await assertCleanHtml(page, '/fixed-assets/:id');
    // 列表可见刚新建的卡片（自动生成 cardNo）与编辑入口
    await page.goto('/fixed-assets');
    const cardArticle = page.locator('article.fa-card', { hasText: CARD_NAME });
    await expect(cardArticle).toBeVisible();
    await expect(cardArticle).toContainText('在用');
    await expect(cardArticle).toContainText('¥120000.00');
    await expect(cardArticle.locator(`a[href="${cardPath}/edit"]`)).toBeVisible();
    const cardNo = (await cardArticle.locator('.badge-muted').first().innerText()).trim();
    expect(cardNo.length).toBeGreaterThanOrEqual(2);

    // ---- 编辑（v2，履历 编辑） ----
    await page.goto(cardPath);
    await page.click(`a.button[href="${cardPath}/edit"]`);
    await expect(page.locator('h1#form-title')).toContainText('编辑固定资产');
    await expect(page.locator('input[name="expectedVersion"]')).toHaveValue('1');
    await expect(page.locator('#f-cardNo')).toHaveValue(cardNo);
    await assertCleanHtml(page, '/fixed-assets/:id/edit');
    await page.fill('#f-name', `${CARD_NAME}（更新）`);
    await page.fill('#f-remark', 'E2E 调整名称');
    await Promise.all([page.waitForURL(new RegExp(`${escapeRe(cardPath)}$`)), page.click('form.fa-form button[type="submit"]')]);
    await expect(page.locator('h1#detail-title')).toHaveText(`${CARD_NAME}（更新）`);
    await expect(page.locator('main')).toContainText('版本 v2');
    await expect(page.locator('.timeline-item')).toHaveCount(2);
    await expect(page.locator('.timeline')).toContainText('编辑');

    // ---- 详情页状态变更（在用 → 闲置，v3，履历 状态变更） ----
    const idleForm = page.locator(`form[action="${cardPath}/status"]`).filter({ has: page.locator('input[name="status"][value="idle"]') });
    await expect(idleForm.locator('button[type="submit"]')).toHaveText('标记闲置');
    await Promise.all([page.waitForURL(new RegExp(`${escapeRe(cardPath)}$`)), idleForm.locator('button[type="submit"]').click()]);
    await expect(page.locator('.lead .badge').first()).toContainText('闲置');
    await expect(page.locator('main')).toContainText('版本 v3');
    await expect(page.locator('.timeline-item')).toHaveCount(3);
    await expect(page.locator('.timeline')).toContainText('状态变更');
    await expect(page.locator('.timeline')).toContainText('在用 → 闲置');

    // ---- 计提折旧（2026-02，v4，履历 计提折旧 + 折旧明细表） ----
    const depForm = page.locator(`form[action="${cardPath}/depreciate"]`);
    await expect(page.locator('#dp-period')).toBeVisible();
    await depForm.locator('#dp-period').fill('2026-02');
    await depForm.locator('#dp-note').fill('E2E 首期计提');
    await Promise.all([page.waitForURL(new RegExp(`${escapeRe(cardPath)}$`)), depForm.locator('button[type="submit"]').click()]);
    await expect(page.locator('main')).toContainText('版本 v4');
    await expect(page.locator('.timeline-item')).toHaveCount(4);
    await expect(page.locator('.timeline')).toContainText('计提折旧');
    // 年限平均法：原值 120000，残值率 5% → 应计折旧 114000 / 120 月 = 950.00
    await expect(page.locator('table.fa-table tbody tr')).toHaveCount(1);
    await expect(page.locator('table.fa-table tbody tr').first()).toContainText('2026-02');
    await expect(page.locator('table.fa-table tbody tr').first()).toContainText('¥950.00');
    await expect(page.locator('main')).toContainText('¥119050.00');

    // ---- 变更申请：从卡片详情发起（?assetId= 预选，调拨）→ 详情（待审批）→ 批准 ----
    await page.goto(cardPath);
    await page.click(`a.button[href="/fixed-assets/changes/new?assetId=${cardId}"]`);
    await expect(page.locator('h1#form-title')).toHaveText('新建变更申请');
    await expect(page.locator('#f-assetId')).toHaveValue(cardId);
    await assertCleanHtml(page, '/fixed-assets/changes/new');
    await page.selectOption('#f-changeType', 'transfer');
    await page.fill('#f-toDepartment', 'E2E 总务科');
    await page.fill('#f-toPerson', 'E2E 李工');
    await page.fill('#f-reason', 'E2E 科室调拨');
    await Promise.all([page.waitForURL(/\/fixed-assets\/changes\/FAC-[A-Za-z0-9_-]+$/), page.click('form.fa-form button[type="submit"]')]);
    const changePath = new URL(page.url()).pathname;
    const changeId = /\/fixed-assets\/changes\/(FAC-[A-Za-z0-9_-]+)$/.exec(changePath)?.[1] ?? '';
    expect(changeId).not.toBe('');
    await expect(page.locator('h1#detail-title')).toContainText(`调拨 · ${changeId}`);
    await expect(page.locator('.lead .badge').first()).toContainText('待审批');
    await expect(page.locator('main')).toContainText('E2E 科室调拨');
    await expect(page.locator(`form[action="${changePath}/approve"] #dec-comment`)).toBeVisible();
    await expect(page.locator(`form[action="${changePath}/approve"] button[formaction="${changePath}/approve"]`)).toHaveText('批准');
    await expect(page.locator(`button[formaction="${changePath}/reject"]`)).toHaveText('驳回');
    await expect(page.locator(`button[formaction="${changePath}/cancel"]`)).toHaveText('撤销');
    await assertCleanHtml(page, '/fixed-assets/changes/:id');
    await page.fill('#dec-comment', '同意调拨');
    await Promise.all([
      page.waitForURL(new RegExp(`${escapeRe(changePath)}$`)),
      page.click(`form[action="${changePath}/approve"] button[formaction="${changePath}/approve"]`),
    ]);
    await expect(page.locator('.lead .badge').first()).toContainText('已批准');
    await expect(page.locator('main')).toContainText('同意调拨');
    await expect(page.locator('.readonly-notice')).toContainText('已批准');
    await assertNoWriteForms(page, '已批准变更单');

    // 卡片：发起变更推进版本（v5 履历 变更），批准后调拨生效（v6 履历 变更）+ 科室/责任人更新 + 关联变更列表
    await page.goto(cardPath);
    await expect(page.locator('main')).toContainText('版本 v6');
    await expect(page.locator('.timeline-item')).toHaveCount(6);
    await expect(page.locator('.timeline')).toContainText('变更');
    await expect(page.locator('.timeline')).toContainText('调拨：E2E 超声科 → E2E 总务科');
    await expect(page.locator('dl.kv')).toContainText('E2E 总务科');
    await expect(page.locator('dl.kv')).toContainText('E2E 李工');
    await expect(page.locator(`section[aria-labelledby="changes-title"] a[href="${changePath}"]`)).toHaveCount(1);

    // 变更列表可见刚批准的申请
    await page.goto('/fixed-assets/changes');
    await expect(page.locator('h1#fa-title')).toHaveText('变更申请');
    await expect(page.locator('article.fa-card', { hasText: changeId })).toContainText('已批准');
    await expect(page.locator('article.fa-card', { hasText: changeId })).toContainText('E2E 科室调拨');

    // ---- 盘点单：新建 → 开始盘点（快照明细）→ 登记明细 → 完成 ----
    await page.goto('/fixed-assets/inventories');
    await expect(page.locator('h1#fa-inv-title')).toHaveText('资产盘点');
    await page.click('a.button[href="/fixed-assets/inventories/new"]');
    await expect(page.locator('h1#form-title')).toHaveText('新建盘点单');
    await page.fill('#f-title', INV_TITLE);
    await page.fill('#f-remark', 'E2E 年度盘点');
    await Promise.all([page.waitForURL(/\/fixed-assets\/inventories\/FAI-[A-Za-z0-9_-]+$/), page.click('form.fa-form button[type="submit"]')]);
    const invPath = new URL(page.url()).pathname;
    const invId = /\/fixed-assets\/inventories\/(FAI-[A-Za-z0-9_-]+)$/.exec(invPath)?.[1] ?? '';
    expect(invId).not.toBe('');
    await expect(page.locator('h1#detail-title')).toHaveText(INV_TITLE);
    await expect(page.locator('.lead .badge').first()).toContainText('草稿');
    await expect(page.locator('main')).toContainText('暂无盘点明细');
    await expect(page.locator(`form[action="${invPath}/start"] button[type="submit"]`)).toHaveText('开始盘点');
    await expect(page.locator(`form[action="${invPath}/cancel"] button[type="submit"]`)).toHaveText('取消盘点');
    await assertCleanHtml(page, '/fixed-assets/inventories/:id');
    await Promise.all([page.waitForURL(new RegExp(`${escapeRe(invPath)}$`)), page.click(`form[action="${invPath}/start"] button[type="submit"]`)]);
    await expect(page.locator('.lead .badge').first()).toContainText('盘点中');
    const invRows = page.locator('table.fa-table tbody tr');
    const invRowCount = await invRows.count();
    expect(invRowCount).toBeGreaterThanOrEqual(1);
    await expect(page.locator('main')).toContainText(`${CARD_NAME}（更新）`);
    await expect(page.locator('form.fa-check-form')).toHaveCount(invRowCount);
    const firstCheckForm = page.locator('form.fa-check-form').first();
    const checkAction = (await firstCheckForm.getAttribute('action')) ?? '';
    const itemId = /\/items\/(\d+)$/.exec(checkAction)?.[1] ?? '';
    expect(itemId).not.toBe('');
    await page.selectOption(`#chk-${itemId}-result`, 'matched');
    await page.fill(`#chk-${itemId}-actualLocation`, '总务科 1F');
    await page.fill(`#chk-${itemId}-remark`, '账实相符');
    await Promise.all([page.waitForURL(new RegExp(`${escapeRe(invPath)}$`)), firstCheckForm.locator('button[type="submit"]').click()]);
    await expect(page.locator('table.fa-table tbody tr').first()).toContainText('总务科 1F');
    await expect(page.locator('table.fa-table tbody tr').first()).toContainText('账实相符');
    await expect(page.locator('form.fa-check-form')).toHaveCount(invRowCount - 1);
    await Promise.all([page.waitForURL(new RegExp(`${escapeRe(invPath)}$`)), page.click(`form[action="${invPath}/complete"] button[type="submit"]`)]);
    await expect(page.locator('.lead .badge').first()).toContainText('已完成');
    await expect(page.locator('.readonly-notice')).toContainText('盘点单已完成，明细只读。');
    await expect(page.locator('form.fa-check-form')).toHaveCount(0);
    await assertNoWriteForms(page, '已完成盘点单');

    // ---- 导入批次：CSV 新建 → 仅按卡片号合并（merge_by_card_no）→ 已完成 ----
    await page.goto('/fixed-assets/import-batches');
    await expect(page.locator('h1#fa-imp-title')).toHaveText('导入批次');
    await page.click('a.button[href="/fixed-assets/import-batches/new"]');
    await expect(page.locator('h1#form-title')).toHaveText('新建导入批次');
    await expect(page.locator('#f-importMode')).toHaveValue('merge_by_card_no');
    await page.fill('#f-batchNo', BATCH_NO);
    await page.fill('#f-sourceFilename', 'e2e-fixed-assets.csv');
    await page.fill('#f-remark', 'E2E 导入验证');
    const csv = [
      `# E2E 导入：1 行按卡片编号精确匹配已有卡片，2 行未命中记错误（不新建卡片）`,
      'cardNo,assetName,category,originalValue,residualRate,usefulLifeYears,depreciationMethod,startDate,usingDepartment,responsiblePerson',
      `${cardNo},${CARD_NAME}（更新）,medical_equipment,120000.00,5.00,10,straight_line,2026-01-01,${CHANGE_DEPT},E2E 王工`,
      'E2E-IMP-0001,E2E 导入未命中设备,general_equipment,5000.00,5.00,5,straight_line,2026-02-15,E2E 设备科,E2E 赵工',
      'E2E-IMP-0002,,general_equipment,800.00,5.00,5,straight_line,2026-02-15,E2E 设备科,E2E 赵工',
    ].join('\n');
    await page.fill('#f-rowsText', csv);
    await assertCleanHtml(page, '/fixed-assets/import-batches/new');
    await Promise.all([page.waitForURL(/\/fixed-assets\/import-batches\/FIM-[A-Za-z0-9_-]+$/), page.click('form.fa-form button[type="submit"]')]);
    const batchPath = new URL(page.url()).pathname;
    const batchId = /\/fixed-assets\/import-batches\/(FIM-[A-Za-z0-9_-]+)$/.exec(batchPath)?.[1] ?? '';
    expect(batchId).not.toBe('');
    await expect(page.locator('h1#detail-title')).toHaveText(BATCH_NO);
    await expect(page.locator('.lead .badge').first()).toContainText('草稿');
    await expect(page.locator('.lead')).toContainText('版本 v1');
    await expect(page.locator('dl.kv')).toContainText('按卡片号合并');
    await expect(page.locator('table.fa-table tbody tr')).toHaveCount(3);
    await expect(page.locator('table.fa-table tbody tr').first()).toContainText('待处理');
    await expect(page.locator(`form[action="${batchPath}/process"] button[type="submit"]`)).toHaveText('执行匹配处理');
    await expect(page.locator(`form[action="${batchPath}/cancel"] button[type="submit"]`)).toHaveText('取消批次');
    await assertCleanHtml(page, '/fixed-assets/import-batches/:id');
    await Promise.all([page.waitForURL(new RegExp(`${escapeRe(batchPath)}$`)), page.click(`form[action="${batchPath}/process"] button[type="submit"]`)]);
    await expect(page.locator('.lead .badge').first()).toContainText('已完成');
    await expect(page.locator('.lead')).toContainText('版本 v2');
    await expect(page.locator('.readonly-notice')).toContainText('导入批次已完成处理，结果只读。');
    await expect(page.locator('.fa-stat-value').nth(0)).toHaveText('3 行');
    await expect(page.locator('.fa-stat-value').nth(1)).toHaveText('1 行');
    await expect(page.locator('.fa-stat-value').nth(2)).toHaveText('0 行');
    await expect(page.locator('.fa-stat-value').nth(3)).toHaveText('2 行');
    const importRows = page.locator('table.fa-table tbody tr');
    await expect(importRows.nth(0)).toContainText('已匹配');
    await expect(importRows.nth(0)).toContainText('一对一');
    await expect(importRows.nth(1)).toContainText('错误');
    await expect(importRows.nth(1)).toContainText('未匹配到卡片编号（仅支持按卡片号合并，不新建卡片）');
    await expect(importRows.nth(2)).toContainText('错误');
    await expect(importRows.nth(2)).toContainText('未匹配到卡片编号（仅支持按卡片号合并，不新建卡片）');
    await assertNoWriteForms(page, '已完成导入批次');

    // 未命中行不新建卡片：列表不存在「E2E 导入未命中设备」，已有卡片字段未被导入改写
    await page.goto('/fixed-assets');
    await expect(page.locator('article.fa-card', { hasText: 'E2E 导入未命中设备' })).toHaveCount(0);
    await expect(page.locator('article.fa-card', { hasText: CARD_NAME }).first()).toContainText('¥120000.00');

    // ---- 对账单：新建 → 计算（台账口径 = 原值合计；财务口径 = 原值 − 已计提折旧；差异 ≠ 0 → 不平衡）→ 关闭 ----
    await page.goto('/fixed-assets/reconciliations');
    await expect(page.locator('h1#fa-rec-title')).toHaveText('对账管理');
    await page.click('a.button[href="/fixed-assets/reconciliations/new"]');
    await expect(page.locator('h1#form-title')).toHaveText('新建对账单');
    await page.fill('#f-title', REC_TITLE);
    await page.fill('#f-period', '2026-02');
    await page.fill('#f-note', 'E2E 对账验证');
    await assertCleanHtml(page, '/fixed-assets/reconciliations/new');
    await Promise.all([page.waitForURL(/\/fixed-assets\/reconciliations\/FAR-[A-Za-z0-9_-]+$/), page.click('form.fa-form button[type="submit"]')]);
    const recPath = new URL(page.url()).pathname;
    const recId = /\/fixed-assets\/reconciliations\/(FAR-[A-Za-z0-9_-]+)$/.exec(recPath)?.[1] ?? '';
    expect(recId).not.toBe('');
    await expect(page.locator('h1#detail-title')).toHaveText(REC_TITLE);
    await expect(page.locator('.lead .badge').first()).toContainText('草稿');
    await expect(page.locator(`form[action="${recPath}/compute"] button[type="submit"]`)).toHaveText('执行对账计算');
    await expect(page.locator(`form[action="${recPath}/cancel"] button[type="submit"]`)).toHaveText('取消对账单');
    await assertCleanHtml(page, '/fixed-assets/reconciliations/:id');
    await Promise.all([page.waitForURL(new RegExp(`${escapeRe(recPath)}$`)), page.click(`form[action="${recPath}/compute"] button[type="submit"]`)]);
    await expect(page.locator('.lead .badge').first()).toContainText('不平衡');
    await expect(page.locator('.lead')).toContainText('版本 v2');
    // 共享测试库可能残留其他未处置卡片（如 finance.spec 的 E2E-FIN-FA-001），仅断言本 spec 的主卡片口径与差额非 0
    await expect(page.locator('.fa-stat-value').nth(0)).toContainText('¥120000.00');
    await expect(page.locator('.fa-stat-value').nth(1)).toContainText('¥119050.00');
    await expect(page.locator('.fa-stat-value').nth(2)).not.toHaveText('¥0.00');
    await expect(page.locator(`form[action="${recPath}/close"] button[type="submit"]`)).toHaveText('关闭对账单');
    await Promise.all([page.waitForURL(new RegExp(`${escapeRe(recPath)}$`)), page.click(`form[action="${recPath}/close"] button[type="submit"]`)]);
    await expect(page.locator('.lead .badge').first()).toContainText('已关闭');
    await expect(page.locator('.lead')).toContainText('版本 v3');
    await expect(page.locator('.readonly-notice')).toContainText('对账单已关闭，结果只读。');
    await assertNoWriteForms(page, '已关闭对账单');

    // ---- 390 / 1366：五组列表/新建/详情/编辑无横向溢出；390 热区 ≥44px ----
    await assertResponsivePages(page, [
      ['/fixed-assets', '卡片列表'],
      ['/fixed-assets/new', '新建卡片'],
      [cardPath, '卡片详情'],
      [`${cardPath}/edit`, '编辑卡片'],
      ['/fixed-assets/changes', '变更列表'],
      ['/fixed-assets/changes/new', '新建变更'],
      [changePath, '变更详情'],
      ['/fixed-assets/inventories', '盘点列表'],
      ['/fixed-assets/inventories/new', '新建盘点'],
      [invPath, '盘点详情'],
      ['/fixed-assets/import-batches', '导入批次列表'],
      ['/fixed-assets/import-batches/new', '新建导入批次'],
      [batchPath, '导入批次详情'],
      ['/fixed-assets/reconciliations', '对账列表'],
      ['/fixed-assets/reconciliations/new', '新建对账'],
      [recPath, '对账详情'],
    ]);
    await logout(page);

    // ---- engineer 可写：列表有新建/批量入口；五类 /new 200 ----
    await login(page, ENG.username);
    const engList = await page.goto('/fixed-assets');
    expect(engList?.status()).toBe(200);
    await expect(page.locator('a.button[href="/fixed-assets/new"]')).toBeVisible();
    await expect(page.locator('a.button[href="/fixed-assets/depreciation/batch"]')).toBeVisible();
    for (const url of ['/fixed-assets/new', '/fixed-assets/changes/new', '/fixed-assets/inventories/new', '/fixed-assets/import-batches/new', '/fixed-assets/reconciliations/new']) {
      const res = await page.goto(url);
      expect(res?.status(), `engineer ${url}`).toBe(200);
    }
    await logout(page);

    // ---- viewer 只读：列表无新建/批量；五类 /new 403；批量页只读无表单；详情无写控件 ----
    await login(page, VIEW.username);
    const viewList = await page.goto('/fixed-assets');
    expect(viewList?.status()).toBe(200);
    assertCsp(viewList, 'viewer /fixed-assets');
    await expect(page.locator('a.button[href="/fixed-assets/new"]')).toHaveCount(0);
    await expect(page.locator('a.button[href="/fixed-assets/depreciation/batch"]')).toHaveCount(0);
    await expect(page.locator(`article.fa-card a[href="${cardPath}"]`).first()).toBeVisible();
    await expect(page.locator('article.fa-card a[href$="/edit"]')).toHaveCount(0);
    for (const url of ['/fixed-assets/new', '/fixed-assets/changes/new', '/fixed-assets/inventories/new', '/fixed-assets/import-batches/new', '/fixed-assets/reconciliations/new']) {
      const res = await page.goto(url);
      expect(res?.status(), `viewer ${url}`).toBe(403);
    }
    expect((await page.goto('/fixed-assets/depreciation/batch'))?.status()).toBe(200);
    await expect(page.locator('.readonly-notice')).toContainText('只读角色');
    await assertNoWriteForms(page, 'viewer 批量折旧');
    expect((await page.goto(`${cardPath}/edit`))?.status()).toBe(403);
    await page.goto(cardPath);
    await expectNoMatches(page, [`a[href="${cardPath}/edit"]`, 'form[action$="/status"]', 'form[action$="/depreciate"]', `a[href="/fixed-assets/changes/new?assetId=${cardId}"]`], 'viewer 卡片详情');
    await page.goto(changePath);
    await assertNoWriteForms(page, 'viewer 变更详情');
    await page.goto(invPath);
    await expectNoMatches(page, ['form.fa-check-form'], 'viewer 盘点明细');
    await assertNoWriteForms(page, 'viewer 盘点详情');
    await page.goto(batchPath);
    await assertNoWriteForms(page, 'viewer 导入批次详情');
    await page.goto(recPath);
    await assertNoWriteForms(page, 'viewer 对账详情');
    await page.goto('/fixed-assets/changes');
    await expectNoMatches(page, ['a.button[href="/fixed-assets/changes/new"]'], 'viewer 变更列表');
    await logout(page);

    expect(tracker.unexpected()).toEqual([]);
  });
});
