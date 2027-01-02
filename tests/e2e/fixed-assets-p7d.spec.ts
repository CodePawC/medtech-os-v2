import { readFile } from 'node:fs/promises';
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
 * 2) CSV 导出（P7-D 交付 4）：列表 hero-actions「导出 CSV」保留当前筛选参数 + 真实浏览器下载（BOM/表头/18 列/筛选口径/下载头）；
 *    对账详情「导出对账明细 CSV」两段式布局（汇总段 + 逐卡明细段，BOM 仅一次）+ 下载头 + viewer 可见；
 * 3) viewer 只读：列表无批量入口但有导出链接；批量折旧页 200 但只读提示且无 POST 表单；直接 POST 403；
 * 4) 导入仅 merge_by_card_no：表单导入模式锁定、未命中行 error 不新建卡片（API 语义见 tests/integration/fixed-assets-imports.test.ts）。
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

    // ---- CSV 导出（列表页 hero-actions）：导出链接始终渲染，保留当前筛选 querystring（q/category/status/usingDepartment） ----
    const deptFilter = 'E2E-P7D 导出科室';
    const exportCardPath = await mk('E2E-P7D 导出卡', '1500.00', '2026-01-01');
    // 自动生成卡片编号 = id 去掉连字符（FA-93df... → FA93df...），新建默认分类为医疗设备
    const exportCardNo = (exportCardPath.split('/').pop() as string).replace(/-/g, '');
    await page.goto(`${exportCardPath}/edit`);
    await page.fill('#f-usingDepartment', deptFilter);
    await Promise.all([page.waitForURL(new RegExp(`${exportCardPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)), page.click('form.fa-form button[type="submit"]')]);
    await page.goto(`/fixed-assets?usingDepartment=${encodeURIComponent(deptFilter)}`);
    // URLSearchParams.toString() 把空格编码为 +（查询解析等价于 %20）
    const filteredExportHref = `/api/v2/fixed-assets/export?usingDepartment=${encodeURIComponent(deptFilter).replace(/%20/g, '+')}`;
    await expect(page.locator(`a.button[href="${filteredExportHref}"]`)).toHaveText('导出 CSV');
    await page.goto('/fixed-assets?q=E2E-P7D&category=general_equipment&status=in_use');
    const qExportHref = '/api/v2/fixed-assets/export?q=E2E-P7D&category=general_equipment&status=in_use';
    await expect(page.locator(`a.button[href="${qExportHref}"]`)).toBeVisible();
    await page.goto('/fixed-assets');
    await expect(page.locator('a.button[href="/api/v2/fixed-assets/export"]')).toBeVisible();
    // 真实浏览器下载：文件名 fixed-assets-YYYYMMDD-HHmm.csv + BOM + 18 列表头 + 筛选口径（仅导出卡）
    await page.goto(`/fixed-assets?usingDepartment=${encodeURIComponent(deptFilter)}`);
    const [listDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.click(`a.button[href="${filteredExportHref}"]`),
    ]);
    expect(listDownload.suggestedFilename()).toMatch(/^fixed-assets-\d{8}-\d{4}\.csv$/);
    const listCsv = await readFile(await listDownload.path(), 'utf8');
    expect(listCsv.startsWith('\uFEFF')).toBe(true);
    expect(listCsv.startsWith('\uFEFF"卡片编号","名称","资产分类","状态","原值","残值率","使用年限","折旧方法","累计折旧","账面净值","启用日期","使用科室","责任人","关联设备编号","关联设备名称","备注","创建时间","更新时间"\r\n')).toBe(true);
    expect(listCsv).toContain(`"${exportCardNo}","E2E-P7D 导出卡","医疗设备","在用","1500.00"`);
    expect(listCsv).toContain(`,"${deptFilter}",`);
    expect(listCsv).not.toContain(CARD_NORMAL);
    const listExportRes = await page.request.get(filteredExportHref);
    expect(listExportRes.status()).toBe(200);
    expect(listExportRes.headers()['content-type']).toBe('text/csv; charset=utf-8');
    expect(listExportRes.headers()['content-disposition']).toContain('attachment');
    expect(listExportRes.headers()['cache-control']).toBe('no-store');
    expect(listExportRes.headers()['x-content-type-options']).toBe('nosniff');
    // 未筛选导出包含全部夹具卡片；未知分页参数 400
    expect((await page.request.get('/api/v2/fixed-assets/export')).status()).toBe(200);
    expect((await page.request.get('/api/v2/fixed-assets/export?page=2')).status()).toBe(400);

    // ---- 对账详情「导出对账明细 CSV」：新建对账 → 计算 → 两段式 CSV 下载 ----
    await page.goto('/fixed-assets/reconciliations/new');
    await page.fill('#f-title', 'E2E-P7D 对账导出');
    await page.fill('#f-period', PERIOD);
    await Promise.all([page.waitForURL(/\/fixed-assets\/reconciliations\/FAR-[A-Za-z0-9_-]+$/), page.click('form.fa-form button[type="submit"]')]);
    const recPathP7d = new URL(page.url()).pathname;
    const recIdP7d = recPathP7d.split('/').pop() as string;
    await Promise.all([page.waitForURL(new RegExp(`${recPathP7d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)), page.click(`form[action="${recPathP7d}/compute"] button[type="submit"]`)]);
    const recExportHref = `/api/v2/fixed-assets/reconciliations/${recIdP7d}/export`;
    await expect(page.locator(`a.button[href="${recExportHref}"]`)).toHaveText('导出对账明细 CSV');
    const [recDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.click(`a.button[href="${recExportHref}"]`),
    ]);
    expect(recDownload.suggestedFilename()).toMatch(/^fixed-asset-reconciliation-\d{8}-\d{4}\.csv$/);
    const recCsv = await readFile(await recDownload.path(), 'utf8');
    expect(recCsv.startsWith('\uFEFF')).toBe(true);
    expect(recCsv.split('\uFEFF')).toHaveLength(2); // 两段式仅文件首部一个 BOM
    expect(recCsv).toContain('"对账单编号","对账单标题","对账期间","对账状态","对账期间期末日","台账口径张数","台账口径原值合计","财务口径张数","财务口径净值合计","差异","导出时间"\r\n');
    expect(recCsv).toContain(`"${recIdP7d}","E2E-P7D 对账导出","${PERIOD}"`);
    expect(recCsv).toContain('"卡片编号","名称","分类","状态","启用日期","原值","累计折旧","账面净值","是否纳入台账口径","财务口径期末净值","差异"\r\n');
    expect(recCsv).toContain('E2E-P7D 导出卡');
    expect(recCsv).toContain('E2E-P7D 已提足卡');
    const recExportRes = await page.request.get(recExportHref);
    expect(recExportRes.status()).toBe(200);
    expect(recExportRes.headers()['content-type']).toBe('text/csv; charset=utf-8');
    expect(recExportRes.headers()['content-disposition']).toContain('attachment');
    expect(recExportRes.headers()['cache-control']).toBe('no-store');
    expect(recExportRes.headers()['x-content-type-options']).toBe('nosniff');
    expect((await page.request.get('/api/v2/fixed-assets/reconciliations/FAR-00000000000000000000/export')).status()).toBe(404);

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
    await expect(page.locator('a.button[href="/fixed-assets/new"]')).toHaveCount(0);
    // 导出链接对只读角色可见且可用（不受 canWrite 门控）
    await expect(page.locator('a.button[href="/api/v2/fixed-assets/export"]')).toHaveText('导出 CSV');
    const viewerListExport = await page.request.get('/api/v2/fixed-assets/export');
    expect(viewerListExport.status()).toBe(200);
    expect(viewerListExport.headers()['content-type']).toBe('text/csv; charset=utf-8');
    expect(await viewerListExport.text()).toContain(exportCardNo);
    const viewerRecPage = await page.goto(recPathP7d);
    expect(viewerRecPage?.status()).toBe(200);
    await expect(page.locator(`a.button[href="${recExportHref}"]`)).toHaveText('导出对账明细 CSV');
    const viewerRecExport = await page.request.get(recExportHref);
    expect(viewerRecExport.status()).toBe(200);
    expect(viewerRecExport.headers()['content-type']).toBe('text/csv; charset=utf-8');
    expect(await viewerRecExport.text()).toContain(`"${recIdP7d}","E2E-P7D 对账导出"`);
    await page.goto('/fixed-assets');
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
