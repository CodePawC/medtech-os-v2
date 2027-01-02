import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import pg from 'pg';
import {
  ADM,
  ENG,
  VIEW,
  DEPT_ID,
  DEPT2_ID,
  cleanup,
  seed,
  login,
  logout,
  assertNoHorizontalOverflow,
  assertTouchTargets,
  assertCleanHtml,
  assertCsp,
  trackConsoleErrors,
} from './non-medical-equipment-helpers.js';

/**
 * P3 非医设备台账 e2e（门禁 9，现代 Chromium）：
 * 1) 管理员登录 → /non-medical-equipment 列表（h1 非医设备台账）→ 新增设备 → 详情（v1 履历新增入库）→
 *    编辑（v2 履历 update）→ 详情页状态变更表单（v3 履历 status_change）；
 * 2) engineer 可写：新增批次（完成）、新增变动单（批准后设备改科室+履历 change）、新增盘点（开始→明细登记→完成）；
 * 3) viewer 只读：列表无新增入口、/new 403、详情无状态变更表单；
 * 4) 390 / 1366 视口：四组列表/表单/详情无横向溢出、控件热区 ≥44px（390）；无内联脚本/style/hx-on，CSP 无 unsafe，控制台零错误；
 * 5) 测试前后清理夹具账号 USR-E2E-NME*、非医 7 表、部门/供应商/员工、审计/outbox/幂等键。
 */

const { Pool } = pg;
const EQ_CODE = 'E2E-NME-0001';
const EQ_NAME = 'E2E 中央空调主机';

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

test.describe('P3 非医设备台账（管理员全链；engineer 可写；viewer 只读；390/1366 响应式与热区）', () => {
  let pool: pg.Pool;

  test.beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL as string, max: 2 });
    await seed(pool);
  });

  test.afterAll(async () => {
    await cleanup(pool);
    await pool.end();
  });

  test('设备全链 + 批次/变动单/盘点 SSR 流程 + 只读角色 + 响应式/热区/CSP/控制台零错误', async ({ page }) => {
    const tracker = trackConsoleErrors(page);

    // ---- 未登录访问 → 302 /login ----
    await page.goto('/non-medical-equipment');
    expect(new URL(page.url()).pathname).toBe('/login');

    // ---- 管理员：登录 → 非医设备台账列表 ----
    await login(page, ADM.username);
    const listRes = await page.goto('/non-medical-equipment');
    expect(listRes?.status()).toBe(200);
    assertCsp(listRes, '/non-medical-equipment');
    await expect(page.locator('h1#nme-title')).toHaveText('非医设备台账');
    await expect(page.locator('nav.nav a[href="/non-medical-equipment"]')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('a.button[href="/non-medical-equipment/new"]')).toBeVisible();
    await expect(page.locator('nav.tabs a.tab')).toHaveCount(4);
    await expect(page.locator('nav.tabs a.tab.tab-active')).toContainText('设备台账');
    await assertCleanHtml(page, '/non-medical-equipment');

    // ---- 新增设备（表单 POST → 302 详情） ----
    await page.click('a.button[href="/non-medical-equipment/new"]');
    await expect(page.locator('h1#form-title')).toHaveText('新增非医设备');
    await assertCleanHtml(page, '/non-medical-equipment/new');
    await page.fill('#nme-assetCode', EQ_CODE);
    await page.fill('#nme-name', EQ_NAME);
    await page.selectOption('#nme-categoryId', 'nm_hvac');
    await page.selectOption('#nme-departmentId', DEPT_ID);
    await page.selectOption('#nme-status', 'in_stock');
    await page.fill('#nme-model', 'HV-200');
    await page.fill('#nme-serialNo', 'SN-E2E-NME-1');
    await page.fill('#nme-manufacturer', 'E2E 机电厂家');
    await page.fill('#nme-location', '门诊楼 B1');
    await page.fill('#nme-purchaseAmount', '56000.50');
    await page.fill('#nme-purchasedAt', '2025-06-01');
    await page.fill('#nme-warrantyUntil', '2027-06-01');
    await page.fill('#nme-remark', 'E2E 首次入库');
    await Promise.all([page.waitForURL(/\/non-medical-equipment\/NME-/), page.click('form.form-wide button[type="submit"]')]);

    const eqPath = new URL(page.url()).pathname;
    const eqId = /\/non-medical-equipment\/(NME-[A-Za-z0-9_-]+)/.exec(eqPath)?.[1] ?? '';
    expect(eqId).not.toBe('');
    await expect(page.locator('h1#detail-title')).toHaveText(EQ_NAME);
    await expect(page.locator('main')).toContainText('在库');
    await expect(page.locator('main')).toContainText(EQ_CODE);
    await expect(page.locator('main')).toContainText('¥56000.50');
    await expect(page.locator('main')).toContainText('版本 v1');
    await expect(page.locator('.timeline-item')).toHaveCount(1);
    await expect(page.locator('.timeline')).toContainText('新增入库');
    await expect(page.locator('a.button[href="/non-medical-equipment/' + eqId + '/edit"]')).toBeVisible();
    await expect(page.locator(`form[action="/non-medical-equipment/${eqId}/status"]`)).toBeVisible();
    await assertCleanHtml(page, '/non-medical-equipment/:id');

    // ---- 编辑（v2，履历 update） ----
    await page.click(`a.button[href="/non-medical-equipment/${eqId}/edit"]`);
    await expect(page.locator('h1#form-title')).toContainText('编辑设备');
    await expect(page.locator('input[name="expectedVersion"]')).toHaveValue('1');
    await expect(page.locator('#nme-assetCode')).toHaveAttribute('readonly', '');
    await assertCleanHtml(page, '/non-medical-equipment/:id/edit');
    await page.fill('#nme-name', `${EQ_NAME}（更新）`);
    await page.fill('#nme-comment', 'E2E 调整名称');
    await Promise.all([page.waitForURL(new RegExp(`/non-medical-equipment/${eqId}$`)), page.click('form.form-wide button[type="submit"]')]);
    await expect(page.locator('h1#detail-title')).toHaveText(`${EQ_NAME}（更新）`);
    await expect(page.locator('main')).toContainText('版本 v2');
    await expect(page.locator('.timeline-item')).toHaveCount(2);
    await expect(page.locator('.timeline')).toContainText('E2E 调整名称');

    // ---- 详情页状态变更表单（in_stock → in_use，v3，履历 status_change） ----
    await page.selectOption('#nme-st-status', 'in_use');
    await page.fill('#nme-st-comment', 'E2E 投入使用');
    await Promise.all([
      page.waitForURL(new RegExp(`/non-medical-equipment/${eqId}$`)),
      page.click(`form[action="/non-medical-equipment/${eqId}/status"] button[type="submit"]`),
    ]);
    await expect(page.locator('.badge').first()).toContainText('在用');
    await expect(page.locator('main')).toContainText('版本 v3');
    await expect(page.locator('.timeline-item')).toHaveCount(3);
    await expect(page.locator('.timeline')).toContainText('状态变更');
    await expect(page.locator('.timeline')).toContainText('E2E 投入使用');

    // ---- 列表可见刚新增的设备 ----
    await page.goto('/non-medical-equipment');
    await expect(page.locator('article.nme-card', { hasText: EQ_CODE })).toContainText(`${EQ_NAME}（更新）`);
    await expect(page.locator('article.nme-card', { hasText: EQ_CODE })).toContainText('在用');

    // ---- 批次：新建 → 完成 ----
    await page.goto('/non-medical-equipment/intake-batches');
    await expect(page.locator('h1#batch-title')).toHaveText('非医设备入库批次');
    await page.click('a.button[href="/non-medical-equipment/intake-batches/new"]');
    await expect(page.locator('h1#form-title')).toHaveText('新建入库批次');
    await page.fill('#nme-b-batchNo', 'E2E-NEB-0001');
    await page.selectOption('#nme-b-departmentId', DEPT_ID);
    await page.fill('#nme-b-intakeDate', '2027-01-05');
    await page.fill('#nme-b-remark', 'E2E 验收批次');
    await Promise.all([page.waitForURL(/\/non-medical-equipment\/intake-batches\/NEB-/), page.click('form.form-wide button[type="submit"]')]);
    const batchPath = new URL(page.url()).pathname;
    await expect(page.locator('h1#detail-title')).toContainText('E2E-NEB-0001');
    await expect(page.locator('main')).toContainText('草稿');
    await expect(page.locator(`form[action="${batchPath}/intake"]`)).toBeVisible();

    // ---- 批量入库：两行（英文/中文逗号混用）→ 302 详情；设备/履历/批次聚合/版本 ----
    const batchCode1 = 'E2E-NME-B001';
    const batchCode2 = 'E2E-NME-B002';
    await page.fill(
      '#nme-batch-rowsText',
      `${batchCode1}, E2E 批量空调主机, nm_hvac, KFR-120, 12000.00, SN-E2E-B1, 2026-01-02, 2028-01-02, 门诊楼 B1, 首批\n${batchCode2}，E2E 批量配电柜，nm_power，GGD-1，3000.25`,
    );
    await Promise.all([
      page.waitForURL(new RegExp(`${escapeRe(batchPath)}$`)),
      page.click(`form[action="${batchPath}/intake"] button[type="submit"]`),
    ]);
    await expect(page.locator('h1#detail-title')).toContainText('E2E-NEB-0001');
    await expect(page.locator('main')).toContainText('已挂设备（2）');
    await expect(page.locator('main')).toContainText(batchCode1);
    await expect(page.locator('main')).toContainText(batchCode2);
    await expect(page.locator('main')).toContainText('¥15000.25');
    await expect(page.locator('main')).toContainText('版本 v2');

    // ---- 批量入库失败（第 2 行重复编码）→ 422 回显 rowsText 与行号，整批不落库 ----
    const dupCode = 'E2E-NME-B003';
    const dupText = `${dupCode}, E2E 未入库设备, nm_hvac\n${batchCode1}, E2E 重复设备, nm_hvac`;
    await page.fill('#nme-batch-rowsText', dupText);
    await Promise.all([
      page.waitForURL(new RegExp(`${escapeRe(batchPath)}/intake$`)),
      page.click(`form[action="${batchPath}/intake"] button[type="submit"]`),
    ]);
    await expect(page.locator('p.form-error')).toContainText('第 2 行');
    await expect(page.locator('#nme-batch-rowsText')).toHaveValue(dupText);
    await expect(page.locator('main')).toContainText('已挂设备（2）');
    await page.goto(batchPath);
    await expect(page.locator('main')).not.toContainText(dupCode);

    await Promise.all([
      page.waitForURL(new RegExp(`${escapeRe(batchPath)}$`)),
      page.click(`form[action="${batchPath}/complete"] button[type="submit"]`),
    ]);
    await expect(page.locator('.badge').first()).toContainText('已完成');
    await expect(page.locator('main')).toContainText('版本 v3');
    await expect(page.locator(`form[action="${batchPath}/intake"]`)).toHaveCount(0);
    await expect(page.locator('main')).toContainText('当前批次状态不可批量入库');

    // ---- 设备列表合计条：共 3 条 · 金额合计 ¥71000.75；分类筛选口径同步 ----
    await page.goto('/non-medical-equipment');
    await expect(page.locator('p.lead')).toContainText('共 3 条 · 金额合计 ¥71000.75');
    await expect(page.locator('a[href="/api/v2/non-medical-equipment/export"]')).toBeVisible();
    await page.goto('/non-medical-equipment?categoryId=nm_power');
    await expect(page.locator('p.lead')).toContainText('共 1 条 · 金额合计 ¥3000.25');
    await expect(page.locator('a[href="/api/v2/non-medical-equipment/export?categoryId=nm_power"]')).toBeVisible();
    await page.goto('/non-medical-equipment?q=E2E-NO-SUCH-CODE');
    await expect(page.locator('p.lead')).toContainText('共 0 条 · 金额合计 ¥0.00');

    // ---- CSV 导出（真实浏览器下载）：保留当前筛选参数，响应头与正文符合 shared/csv 契约 ----
    await page.goto('/non-medical-equipment?categoryId=nm_power');
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.click('a[href="/api/v2/non-medical-equipment/export?categoryId=nm_power"]'),
    ]);
    expect(download.suggestedFilename()).toMatch(/^non-medical-equipment-\d{8}-\d{4}\.csv$/);
    const csv = await readFile(await download.path(), 'utf8');
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"资产编码","设备名称","设备分类"');
    expect(csv).toContain(batchCode2);
    expect(csv).not.toContain(EQ_CODE);
    expect(csv).toContain('"3000.25"');
    const exportRes = await page.request.get('/api/v2/non-medical-equipment/export?categoryId=nm_power');
    expect(exportRes.status()).toBe(200);
    expect(exportRes.headers()['content-type']).toBe('text/csv; charset=utf-8');
    expect(exportRes.headers()['content-disposition']).toContain('attachment');
    expect(exportRes.headers()['cache-control']).toBe('no-store');
    expect(exportRes.headers()['x-content-type-options']).toBe('nosniff');

    // ---- 变动单：新建（调拨）→ 批准 → 设备改科室 + 履历 change ----
    await page.goto('/non-medical-equipment/changes');
    await expect(page.locator('h1#change-title')).toHaveText('非医设备变动单');
    await page.click('a.button[href="/non-medical-equipment/changes/new"]');
    await expect(page.locator('h1#form-title')).toHaveText('新建设备变动单');
    await page.selectOption('#nme-c-equipmentId', eqId);
    await page.selectOption('#nme-c-changeType', 'transfer');
    await page.selectOption('#nme-c-toDepartmentId', DEPT2_ID);
    await page.fill('#nme-c-reason', 'E2E 科室调拨');
    await Promise.all([page.waitForURL(/\/non-medical-equipment\/changes\/NEC-/), page.click('form.form-wide button[type="submit"]')]);
    const changePath = new URL(page.url()).pathname;
    await expect(page.locator('main')).toContainText('待审批');
    await expect(page.locator('main')).toContainText('E2E 科室调拨');
    await Promise.all([
      page.waitForURL(new RegExp(`${escapeRe(changePath)}$`)),
      page.click(`form[action="${changePath}/approve"] button[type="submit"]`),
    ]);
    await expect(page.locator('.badge').first()).toContainText('已批准');
    await expect(page.locator('main')).toContainText('E2E 非医总务科');

    await page.goto(eqPath);
    await expect(page.locator('main')).toContainText('版本 v4');
    await expect(page.locator('.timeline-item')).toHaveCount(4);
    await expect(page.locator('.timeline')).toContainText('变动审批');
    await expect(page.locator('.timeline')).toContainText('审批通过：E2E 科室调拨');

    // ---- 盘点：新建 → 开始（快照明细）→ 明细登记 → 完成 ----
    await page.goto('/non-medical-equipment/inventories');
    await expect(page.locator('h1#inventory-title')).toHaveText('非医设备盘点');
    await page.click('a.button[href="/non-medical-equipment/inventories/new"]');
    await expect(page.locator('h1#form-title')).toHaveText('新建盘点单');
    await page.fill('#nme-i-title', 'E2E 一季度非医盘点');
    await page.selectOption('#nme-i-departmentId', DEPT2_ID);
    await Promise.all([page.waitForURL(/\/non-medical-equipment\/inventories\/NEI-/), page.click('form.form-wide button[type="submit"]')]);
    const invPath = new URL(page.url()).pathname;
    await expect(page.locator('main')).toContainText('草稿');
    await Promise.all([
      page.waitForURL(new RegExp(`${escapeRe(invPath)}$`)),
      page.click(`form[action="${invPath}/start"] button[type="submit"]`),
    ]);
    await expect(page.locator('.badge').first()).toContainText('盘点中');
    await expect(page.locator('main')).toContainText('盘点明细（1）');
    await expect(page.locator('main')).toContainText(`${EQ_NAME}（更新）`);
    const itemDetails = page.locator('details.nme-check-item').first();
    await itemDetails.locator('summary').click();
    const itemForm = itemDetails.locator('form');
    await itemForm.locator('select[name="result"]').selectOption('matched');
    await itemForm.locator('input[name="actualLocation"]').fill('总务科 1F');
    await Promise.all([
      page.waitForURL(new RegExp(`${escapeRe(invPath)}$`)),
      itemForm.locator('button[type="submit"]').click(),
    ]);
    await expect(page.locator('main')).toContainText('总务科 1F');
    await Promise.all([
      page.waitForURL(new RegExp(`${escapeRe(invPath)}$`)),
      page.click(`form[action="${invPath}/complete"] button[type="submit"]`),
    ]);
    await expect(page.locator('.badge').first()).toContainText('已完成');
    await expect(page.locator('main')).toContainText('盘点单已结束，仅可查看明细。');

    // ---- 390 / 1366：四组列表/新建/详情无横向溢出；390 热区 ≥44px ----
    for (const width of [390, 1366]) {
      await page.setViewportSize({ width, height: 900 });
      const urls: Array<[string, string]> = [
        ['/non-medical-equipment', '设备列表'],
        ['/non-medical-equipment/new', '新增设备'],
        [eqPath, '设备详情'],
        [`${eqPath}/edit`, '编辑设备'],
        ['/non-medical-equipment/intake-batches', '批次列表'],
        ['/non-medical-equipment/intake-batches/new', '新建批次'],
        [batchPath, '批次详情'],
        ['/non-medical-equipment/changes', '变动单列表'],
        ['/non-medical-equipment/changes/new', '新建变动单'],
        [changePath, '变动单详情'],
        ['/non-medical-equipment/inventories', '盘点列表'],
        ['/non-medical-equipment/inventories/new', '新建盘点'],
        [invPath, '盘点详情'],
      ];
      for (const [url, label] of urls) {
        const res = await page.goto(url);
        expect(res?.status(), `${label}: ${url}`).toBe(200);
        await assertNoHorizontalOverflow(page, `${label} ${width}px`);
        if (width === 390) await assertTouchTargets(page, `${label} 390px`);
      }
    }
    await page.setViewportSize({ width: 1366, height: 900 });
    await logout(page);

    // ---- engineer 可写：列表有新增入口；/new 200 ----
    await login(page, ENG.username);
    const engList = await page.goto('/non-medical-equipment');
    expect(engList?.status()).toBe(200);
    await expect(page.locator('a.button[href="/non-medical-equipment/new"]')).toBeVisible();
    await page.goto('/non-medical-equipment/new');
    await expect(page.locator('h1#form-title')).toHaveText('新增非医设备');
    await logout(page);

    // ---- viewer 只读：列表无新增按钮；有导出 CSV 链接且可下载；四组新建页 403；详情无编辑/状态变更表单 ----
    await login(page, VIEW.username);
    const viewList = await page.goto('/non-medical-equipment');
    expect(viewList?.status()).toBe(200);
    await expect(page.locator('a.button[href="/non-medical-equipment/new"]')).toHaveCount(0);
    await expect(page.locator('a[href="/api/v2/non-medical-equipment/export"]')).toBeVisible();
    const viewExport = await page.request.get('/api/v2/non-medical-equipment/export');
    expect(viewExport.status()).toBe(200);
    expect(viewExport.headers()['content-type']).toBe('text/csv; charset=utf-8');
    expect(await viewExport.text()).toContain(EQ_CODE);
    await expect(page.locator(`article.nme-card a[href="${eqPath}"]`).first()).toBeVisible();
    for (const url of ['/non-medical-equipment/new', '/non-medical-equipment/intake-batches/new', '/non-medical-equipment/changes/new', '/non-medical-equipment/inventories/new']) {
      const res = await page.goto(url);
      expect(res?.status(), `viewer ${url}`).toBe(403);
    }
    await page.goto(eqPath);
    await expect(page.locator(`form[action="${eqPath}/status"]`)).toHaveCount(0);
    await expect(page.locator(`a[href="${eqPath}/edit"]`)).toHaveCount(0);
    await expect(page.locator('.readonly-notice')).toContainText('只读');

    expect(tracker.unexpected()).toEqual([]);
  });
});
