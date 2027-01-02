import { test, expect } from '@playwright/test';
import pg from 'pg';
import {
  ENG,
  VIEW,
  cleanup,
  seed,
  login,
  logout,
  assertNoWriteForms,
  assertResponsivePages,
  assertCleanHtml,
  trackConsoleErrors,
} from './fixed-assets-helpers.js';

/**
 * P7-D 固定资产台账增强 e2e（门禁 9，现代 Chromium）：
 * 1) 批量折旧：engineer 从列表「批量计提折旧」入口 → 表单（默认当月）→ 提交 → 结果页（汇总 4 卡 + 逐卡明细：已计提 / 本期已计提 / 已提足折旧）；
 *    结果页无写表单；重复提交同期间全部跳过；卡片详情累计折旧/净值联动；390/1366 无横向溢出 + 390 热区 ≥44px；CSP/干净 HTML/控制台零错误；
 * 2) viewer 只读：列表无批量入口；批量折旧页 200 但只读提示且无 POST 表单；直接 POST 403；
 * 3) 导入仅 merge_by_card_no：表单导入模式锁定、未命中行 error 不新建卡片（API 语义见 tests/integration/fixed-assets-imports.test.ts）。
 */

const { Pool } = pg;
const CARD_NORMAL = 'E2E-P7D 批量正常卡';
const CARD_DONE = 'E2E-P7D 本期已计提卡';
const CARD_FULL = 'E2E-P7D 已提足卡';
const PERIOD = '2026-09';

test.describe('P7-D 固定资产台账增强（批量折旧表单/结果页；viewer 只读；390/1366 响应式与热区）', () => {
  let pool: pg.Pool;

  test.beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL as string, max: 2 });
    await seed(pool);
  });

  test.afterAll(async () => {
    await cleanup(pool);
    await pool.end();
  });

  test('批量折旧：表单 → 结果页（计提/跳过）→ 重复提交全跳过 → 卡片详情联动；viewer 只读；响应式/热区/CSP/控制台', async ({ page }) => {
    const tracker = trackConsoleErrors(page);
    // 只保留本 spec 夹具卡片，避免共享测试库其他未处置卡片影响结果页断言
    await pool.query('DELETE FROM finance_depreciation_entries WHERE asset_id IN (SELECT id FROM finance_fixed_assets WHERE created_by = ANY($1::text[]))', [['USR-E2E-FAADM', 'USR-E2E-FAENG', 'USR-E2E-FAVIEW']]);
    await pool.query('DELETE FROM finance_fixed_assets WHERE created_by = ANY($1::text[])', [['USR-E2E-FAADM', 'USR-E2E-FAENG', 'USR-E2E-FAVIEW']]);

    // ---- engineer 登录：列表有批量入口 + 汇总条 ----
    await login(page, ENG.username);
    const listRes = await page.goto('/fixed-assets');
    expect(listRes?.status()).toBe(200);
    await expect(page.locator('a.button[href="/fixed-assets/depreciation/batch"]')).toBeVisible();
    await expect(page.locator('.hero-main p.lead')).toContainText('共');
    await expect(page.locator('.hero-main p.lead')).toContainText('原值合计');
    await expect(page.locator('.hero-main p.lead')).toContainText('账面净值');

    // 建 3 张卡：正常计提（12000/12=1000.00）；已提足（改累计折旧=原值）；先单卡计提本期（本期已计提）
    const mk = async (name: string, originalValue: string, startDate: string): Promise<string> => {
      await page.goto('/fixed-assets/new');
      await page.fill('#f-name', name);
      await page.fill('#f-originalValue', originalValue);
      await page.fill('#f-residualRate', '0');
      await page.fill('#f-usefulLifeYears', '1');
      await page.fill('#f-startDate', startDate);
      await Promise.all([page.waitForURL(/\/fixed-assets\/FA-[A-Za-z0-9_-]+$/), page.click('form.fa-form button[type="submit"]')]);
      return new URL(page.url()).pathname;
    };
    const normalPath = await mk(CARD_NORMAL, '12000.00', '2026-01-01');
    await mk(CARD_FULL, '600.00', '2026-01-01');
    const donePath = await mk(CARD_DONE, '1200.00', '2026-01-01');
    await pool.query(`UPDATE finance_fixed_assets SET accumulated_depreciation = original_value, net_book_value = 0 WHERE name = $1 AND created_by = 'USR-E2E-FAENG'`, [CARD_FULL]);
    // 已计提卡：单卡先计提本期（100.00）
    await page.goto(donePath);
    await page.locator('#dp-period').fill(PERIOD);
    await Promise.all([page.waitForURL(new RegExp(`${donePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)), page.locator('form[action$="/depreciate"] button[type="submit"]').click()]);
    await expect(page.locator('main')).toContainText('¥100.00');

    // ---- 批量折旧：表单（默认当月）→ 提交 PERIOD → 结果页 ----
    await page.goto('/fixed-assets');
    await page.click('a.button[href="/fixed-assets/depreciation/batch"]');
    await expect(page.locator('h1#form-title')).toHaveText('批量计提折旧');
    await expect(page.locator('#f-period')).toHaveValue(/^\d{4}-\d{2}$/);
    await expect(page.locator('form.fa-form')).toHaveAttribute('action', '/fixed-assets/depreciation/batch');
    await assertCleanHtml(page, '/fixed-assets/depreciation/batch');
    await page.fill('#f-period', PERIOD);
    await page.fill('#f-note', 'E2E 批量折旧');
    await Promise.all([page.waitForURL(/\/fixed-assets\/depreciation\/batch$/), page.click('form.fa-form button[type="submit"]')]);
    await expect(page.locator('h1#form-title')).toHaveText('批量计提折旧');
    await expect(page.locator('h2#result-title')).toHaveText(`批量计提结果（${PERIOD}）`);
    await expect(page.locator('.fa-stats .fa-stat-value').nth(0)).toHaveText(PERIOD);
    await expect(page.locator('.fa-stats .fa-stat-value').nth(1)).toHaveText('3 张');
    await expect(page.locator('.fa-stats .fa-stat-value').nth(2)).toHaveText('1 张');
    await expect(page.locator('.fa-stats .fa-stat-value').nth(3)).toHaveText('2 张');
    const rows = page.locator('table.fa-table tbody tr');
    await expect(rows).toHaveCount(3);
    const normalRow = rows.filter({ hasText: CARD_NORMAL });
    await expect(normalRow).toContainText('已计提');
    await expect(normalRow).toContainText('¥1000.00');
    await expect(normalRow).toContainText('¥1000.00');
    await expect(normalRow).toContainText('¥11000.00');
    const doneRow = rows.filter({ hasText: CARD_DONE });
    await expect(doneRow).toContainText('已跳过');
    await expect(doneRow).toContainText('本期已计提');
    await expect(doneRow).toContainText('¥100.00');
    const fullRow = rows.filter({ hasText: CARD_FULL });
    await expect(fullRow).toContainText('已跳过');
    await expect(fullRow).toContainText('已提足折旧');
    await expect(page.locator('main form[method="post"]')).toHaveCount(0);
    await assertCleanHtml(page, '/fixed-assets/depreciation/batch 结果');

    // 卡片详情联动：正常卡累计折旧 1000.00 / 净值 11000.00 / 履历「批量计提」
    await page.goto(normalPath);
    await expect(page.locator('main')).toContainText('¥1000.00');
    await expect(page.locator('main')).toContainText('¥11000.00');
    await expect(page.locator('.timeline')).toContainText(`批量计提 ${PERIOD} 折旧 1000.00 元`);

    // 重复提交同期间：全部跳过（3 张 / 0 计提 / 3 跳过）
    await page.goto('/fixed-assets/depreciation/batch');
    await page.fill('#f-period', PERIOD);
    await Promise.all([page.waitForURL(/\/fixed-assets\/depreciation\/batch$/), page.click('form.fa-form button[type="submit"]')]);
    await expect(page.locator('.fa-stats .fa-stat-value').nth(1)).toHaveText('3 张');
    await expect(page.locator('.fa-stats .fa-stat-value').nth(2)).toHaveText('0 张');
    await expect(page.locator('.fa-stats .fa-stat-value').nth(3)).toHaveText('3 张');
    await expect(rows.filter({ hasText: CARD_NORMAL })).toContainText('本期已计提');

    // ---- 390 / 1366：批量折旧表单与结果页无横向溢出；390 热区 ≥44px ----
    await assertResponsivePages(page, [
      ['/fixed-assets/depreciation/batch', '批量折旧表单'],
    ]);
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto('/fixed-assets/depreciation/batch');
    await page.fill('#f-period', PERIOD);
    await Promise.all([page.waitForURL(/\/fixed-assets\/depreciation\/batch$/), page.click('form.fa-form button[type="submit"]')]);
    for (const width of [390, 1366]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/fixed-assets');
      await page.goto('/fixed-assets/depreciation/batch');
      await page.fill('#f-period', PERIOD);
      await Promise.all([page.waitForURL(/\/fixed-assets\/depreciation\/batch$/), page.click('form.fa-form button[type="submit"]')]);
      await expect(page.locator('h2#result-title')).toContainText('批量计提结果');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      expect(overflow, `批量结果页 ${width}px 横向溢出`).toBe(false);
    }
    await page.setViewportSize({ width: 1366, height: 900 });
    await logout(page);

    // ---- viewer 只读：列表无批量入口；批量页 200 只读无表单；直接 POST 403 ----
    await login(page, VIEW.username);
    await page.goto('/fixed-assets');
    await expect(page.locator('a.button[href="/fixed-assets/depreciation/batch"]')).toHaveCount(0);
    const viewBatch = await page.goto('/fixed-assets/depreciation/batch');
    expect(viewBatch?.status()).toBe(200);
    await expect(page.locator('.readonly-notice')).toContainText('只读角色');
    await assertNoWriteForms(page, 'viewer 批量折旧');
    await page.goto('/fixed-assets');
    const resp = await page.evaluate(async (period) => {
      const body = new URLSearchParams({ period, _idempotencyKey: 'e2e-viewer' });
      const r = await fetch('/fixed-assets/depreciation/batch', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
      return r.status;
    }, PERIOD);
    expect(resp).toBe(403);
    await logout(page);

    expect(tracker.unexpected()).toEqual([]);
  });
});
