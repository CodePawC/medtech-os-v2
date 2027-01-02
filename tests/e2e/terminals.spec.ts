import { test, expect, type Page } from '@playwright/test';
import pg from 'pg';
import {
  ENG,
  VIEW,
  cleanup,
  seed,
  login,
  logout,
  statusBadge,
  assertNoHorizontalOverflow,
  assertTouchTargets,
  assertCleanHtml,
  assertCsp,
  assertSummaryAndCsvExport,
  trackConsoleErrors,
  DEPT_ID,
  STAFF_ID,
  SUP_ID,
} from './terminals-helpers.js';

/**
 * P4 终端台账（terminal-devices-ledger）e2e（门禁 9，现代 Chromium）：
 * 1) 未登录 /terminals → 302 /login?next=；engineer 登录 → /terminals 列表（标题/新建入口/4 分区 subnav/卡片）；
 * 2) 设备：新增（MAC 小写→大写、主机名大写→小写）→ 详情（徽标/lead/履历 1 条 新增入库 v1）→ 编辑（状态→在用，履历 v2 状态变更）
 *    → 详情状态表单（→闲置，履历 v3）；
 * 3) 批次：新建草稿批次 → 详情（草稿）→ 第二台设备挂草稿批次 → 批次关联设备 1 台 → 完成批次（重算数量/金额）→ 已完成无动作；
 * 4) 变动单：从设备详情发起（?deviceId= 预选，送修）→ 详情（待审批 三动作）→ 批准（同事务设备→维修中 + 履历 变更单执行 v4）；
 * 5) 盘点单：新建（不选科室）→ 开始盘点（生成明细）→ 登记一条 账实相符 → 完成盘点（已完成、明细只读）；
 * 6) viewer 只读（无新建/编辑/动作表单，/new 403，只读提示可见；有导出 CSV 链接且可下载）；auditor 只读；
 *    CSV 导出：列表「导出 CSV」链接保留筛选参数，下载响应头/BOM/列/筛选口径符合 shared/csv 契约；
 * 7) 360/390 视口：设备/批次/变动/盘点各列表、新建、详情、编辑无横向溢出、控件热区 ≥44px；
 * 8) 无内联脚本、无 hx-on、无 hx-vals="js:"、无内联 style，CSP 无 unsafe，控制台零错误（过滤预期 403/422）；
 * 9) 测试前后清理夹具用户/科室/员工/供应商/终端七表/审计/outbox/幂等键。
 */

const { Pool } = pg;

const DEV1_CODE = 'E2E-TM-PC-001';
const DEV1_NAME = 'E2E 门诊工作站';
const DEV2_CODE = 'E2E-TM-PDA-002';
const DEV2_NAME = 'E2E 病区 PDA';
const BATCH_NO = 'E2E-TEB-001';
const INV_TITLE = 'E2E 终端盘点单';

async function assertNoTerminalsActionForms(page: Page, label: string): Promise<void> {
  await expect(page.locator('form.action-form'), `${label}: 不应出现动作表单`).toHaveCount(0);
}

test.describe('P4 终端台账（engineer 设备/批次/变动单/盘点单全链；viewer 只读；360/390 响应式与热区）', () => {
  let pool: pg.Pool;

  test.beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL as string, max: 2 });
    await seed(pool);
  });

  test.afterAll(async () => {
    await cleanup(pool);
    await pool.end();
  });

  test('设备/批次/变动单/盘点单全链 + 只读角色 + 响应式/热区/CSP/控制台零错误', async ({ page }) => {
    const tracker = trackConsoleErrors(page);
    const consoleErrors = tracker.errors;

    // ---- 未登录 /terminals → 302 /login?next= ----
    await page.goto('/terminals');
    expect(new URL(page.url()).pathname).toBe('/login');
    expect(page.url()).toContain('next=%2Fterminals');

    // ---- engineer：登录 → /terminals 列表 ----
    await login(page, ENG.username);
    const listRes = await page.goto('/terminals');
    expect(listRes?.status()).toBe(200);
    assertCsp(listRes, '/terminals');
    await expect(page.locator('h1#terminals-title')).toHaveText('终端台账');
    await expect(page.locator('a.button[href="/terminals/new"]')).toBeVisible();
    await expect(page.locator('nav.terminals-subnav a')).toHaveCount(4);
    await expect(page.locator('nav.terminals-subnav a[aria-current="page"]')).toHaveAttribute('href', '/terminals');
    await expect(page.locator('a.terminals-title-link[href^="/terminals/TRM-"]')).toHaveCount(0);
    await expect(page.locator('p.empty')).toHaveText('暂无符合条件的终端设备。');
    await assertCleanHtml(page, '/terminals');

    // ---- 新建设备（MAC 小写输入 → 大写；主机名大写输入 → 小写） ----
    await page.click('a.button[href="/terminals/new"]');
    await expect(page.locator('h1#terminals-form-title')).toHaveText('新增终端设备');
    await assertCleanHtml(page, '/terminals/new');
    await page.fill('#t-assetCode', DEV1_CODE);
    await page.fill('#t-name', DEV1_NAME);
    await page.selectOption('#t-categoryId', 'term_desktop');
    await page.selectOption('#t-deviceType', 'desktop');
    await page.selectOption('#t-status', 'in_stock');
    await page.selectOption('#t-departmentId', DEPT_ID);
    await page.selectOption('#t-responsibleStaffId', STAFF_ID);
    await page.selectOption('#t-supplierId', SUP_ID);
    await page.fill('#t-hostname', 'WS-E2E-001');
    await page.fill('#t-ipAddress', '192.168.10.21');
    await page.fill('#t-macAddress', '00:1a:2b:3c:4d:5e');
    await page.fill('#t-osName', 'Windows 11');
    await page.fill('#t-spec', 'i7/16G/512G');
    await page.fill('#t-model', 'OptiPlex 7010');
    await page.fill('#t-serialNo', 'SN-E2E-TM-001');
    await page.fill('#t-manufacturer', 'Dell');
    await page.fill('#t-location', '门诊 1 楼');
    await page.fill('#t-purchaseAmount', '5200.00');
    await page.fill('#t-purchasedAt', '2025-06-01');
    await page.fill('#t-warrantyUntil', '2028-06-01');
    await page.fill('#t-remark', 'E2E 首次入库');
    await Promise.all([page.waitForURL(/\/terminals\/TRM-[A-Za-z0-9_-]+$/), page.click('button.button-primary')]);
    const dev1Url = page.url();
    const dev1Id = /\/terminals\/(TRM-[A-Za-z0-9_-]+)$/.exec(dev1Url)?.[1] ?? '';
    expect(dev1Id).not.toBe('');

    // ---- 设备详情：徽标/lead/字段/履历 1 条（新增入库 v1） ----
    await expect(page.locator('h1#terminals-detail-title')).toHaveText(DEV1_NAME);
    await expect(statusBadge(page)).toHaveText('在库');
    await expect(page.locator('.lead .muted')).toContainText(`资产编码 ${DEV1_CODE}`);
    await expect(page.locator('.lead .muted')).toContainText('版本 v1');
    await expect(page.locator('main')).toContainText('00:1A:2B:3C:4D:5E');
    await expect(page.locator('main')).toContainText('ws-e2e-001');
    await expect(page.locator('main')).toContainText('¥5200.00');
    await expect(page.locator('section[aria-label="设备履历"] h2#terminals-history-title')).toHaveText('设备履历（1）');
    await expect(page.locator('ol.timeline > li.timeline-item')).toHaveCount(1);
    await expect(page.locator('ol.timeline .timeline-head strong').first()).toHaveText('新增入库');
    await expect(page.locator('ol.timeline .timeline-meta').first()).toContainText('版本 v1');
    await expect(page.locator('a.button[href="/terminals/' + dev1Id + '/edit"]')).toHaveText('编辑设备');
    await expect(page.locator('a[href="/terminals/changes/new?deviceId=' + dev1Id + '"]')).toBeVisible();
    await assertCleanHtml(page, '/terminals/:id');

    // ---- 编辑设备：状态 in_stock → in_use（履历 v2 状态变更） ----
    await page.click('a.button[href="/terminals/' + dev1Id + '/edit"]');
    await expect(page.locator('h1#terminals-form-title')).toContainText(`编辑终端设备：${DEV1_NAME}`);
    await expect(page.locator('input[name="expectedVersion"]')).toHaveValue('1');
    await expect(page.locator('#t-assetCode')).toHaveAttribute('readonly', '');
    await page.selectOption('#t-status', 'in_use');
    await page.fill('#t-comment', '投入使用');
    await Promise.all([page.waitForURL(new RegExp(`/terminals/${dev1Id}$`)), page.click('button.button-primary')]);
    await expect(statusBadge(page)).toHaveText('在用');
    await expect(page.locator('.lead .muted')).toContainText('版本 v2');
    await expect(page.locator('section[aria-label="设备履历"] h2#terminals-history-title')).toHaveText('设备履历（2）');
    await expect(page.locator('ol.timeline > li.timeline-item')).toHaveCount(2);
    await expect(page.locator('ol.timeline')).toContainText('状态变更');
    await expect(page.locator('ol.timeline')).toContainText('说明：投入使用');

    // ---- 详情状态表单：→ idle（履历 v3） ----
    const statusForm = page.locator(`form.action-form[action="/terminals/${dev1Id}/status"]`);
    await expect(statusForm).toBeVisible();
    await expect(statusForm.locator('input[name="expectedVersion"]')).toHaveValue('2');
    await statusForm.locator('#a-status-status').selectOption('idle');
    await statusForm.locator('#a-status-comment').fill('暂存备用');
    await Promise.all([page.waitForURL(new RegExp(`/terminals/${dev1Id}$`)), statusForm.locator('button[type="submit"]').click()]);
    await expect(statusBadge(page)).toHaveText('闲置');
    await expect(page.locator('.lead .muted')).toContainText('版本 v3');
    await expect(page.locator('ol.timeline > li.timeline-item')).toHaveCount(3);

    // ---- 批次：新建草稿批次 ----
    await page.goto('/terminals/intake-batches');
    await expect(page.locator('h1#terminals-title')).toHaveText('验收入库批次');
    await page.click('a.button[href="/terminals/intake-batches/new"]');
    await expect(page.locator('h1#terminals-form-title')).toHaveText('新建验收入库批次');
    await page.fill('#t-batchNo', BATCH_NO);
    await page.fill('#t-intakeDate', '2027-01-05');
    await page.selectOption('#t-departmentId', DEPT_ID);
    await page.selectOption('#t-supplierId', SUP_ID);
    await page.fill('#t-remark', 'E2E 批量入库');
    await Promise.all([page.waitForURL(/\/terminals\/intake-batches\/TEB-[A-Za-z0-9_-]+$/), page.click('button.button-primary')]);
    const batchUrl = page.url();
    const batchId = /\/terminals\/intake-batches\/(TEB-[A-Za-z0-9_-]+)$/.exec(batchUrl)?.[1] ?? '';
    expect(batchId).not.toBe('');
    await expect(page.locator('h1#terminals-detail-title')).toHaveText(BATCH_NO);
    await expect(statusBadge(page)).toHaveText('草稿');
    await expect(page.locator('.lead .muted')).toContainText('设备 0 台');
    await expect(page.locator('form.action-form[action="/terminals/intake-batches/' + batchId + '/complete"] button[type="submit"]')).toHaveText('完成批次');
    await expect(page.locator('form.action-form[action="/terminals/intake-batches/' + batchId + '/cancel"] button[type="submit"]')).toHaveText('取消批次');
    await expect(page.locator('form.batch-intake-form[action="/terminals/intake-batches/' + batchId + '/intake"]')).toBeVisible();
    await expect(page.locator('form.batch-intake-form #batch-rowsText')).toBeVisible();
    await expect(page.locator('form.batch-intake-form button[type="submit"]')).toHaveText('批量入库');
    await assertCleanHtml(page, '/terminals/intake-batches/:id');

    // ---- 批量入库：草稿批次文本域一次入库 2 台（含中文设备类型；单事务原子） ----
    const bulkCodeA = 'E2E-TM-BULK-001';
    const bulkCodeB = 'E2E-TM-BULK-002';
    const bulkText = [
      `${bulkCodeA}, E2E 批量工作站, term_desktop, 台式机, BULK-WS-01, 10.20.30.41, 00:1a:2b:3c:4d:71, Windows 11, i7/16G, OptiPlex 7010, SN-BULK-1, Dell, 3200.00, 2027-01-04, 2029-01-04, 门诊 2 楼, 批量入库 A`,
      `${bulkCodeB}, E2E 批量打印机, term_printer, 打印机, , , , , , LaserJet M404, SN-BULK-2, HP, 1500.50, 2027-01-04, , 门诊 2 楼, 批量入库 B`,
    ].join('\n');
    await page.fill('#batch-rowsText', bulkText);
    await Promise.all([page.waitForURL(new RegExp(`/terminals/intake-batches/${batchId}$`)), page.click('form.batch-intake-form button[type="submit"]')]);
    await expect(statusBadge(page)).toHaveText('草稿');
    await expect(page.locator('.lead .muted')).toContainText('设备 2 台');
    await expect(page.locator('.lead .muted')).toContainText('版本 v2');
    await expect(page.locator('section[aria-label="关联设备（2）"] table.detail-table tbody tr')).toHaveCount(2);
    await expect(page.locator('section[aria-label="关联设备（2）"]')).toContainText(bulkCodeA);
    await expect(page.locator('section[aria-label="关联设备（2）"]')).toContainText(bulkCodeB);
    await expect(page.locator('main')).toContainText('4700.50');
    await expect(page.locator('form.batch-intake-form input[name="expectedVersion"]')).toHaveValue('2');
    await assertCleanHtml(page, '/terminals/intake-batches/:id');

    // 批量入库失败（第 2 行分类不存在）→ 422 错误页带行号并回显文本域；整批回滚（仍 2 台、版本不变）
    const badText = ['E2E-TM-BULK-BAD-001, E2E 回滚终端, term_desktop', 'E2E-TM-BULK-BAD-002, E2E 坏分类, no_such_category'].join('\n');
    await page.fill('#batch-rowsText', badText);
    const [badRes] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith(`/terminals/intake-batches/${batchId}/intake`) && r.request().method() === 'POST'),
      page.click('form.batch-intake-form button[type="submit"]'),
    ]);
    expect(badRes.status()).toBe(422);
    await expect(page.locator('.form-error')).toContainText('第 2 行：设备分类必须为终端台账分类且已启用');
    await expect(page.locator('#batch-rowsText')).toHaveValue(badText);
    await expect(page.locator('.lead .muted')).toContainText('设备 2 台');
    await expect(page.locator('.lead .muted')).toContainText('版本 v2');
    await assertCleanHtml(page, '/terminals/intake-batches/:id');

    // ---- 列表合计条（与筛选同口径）+ CSV 导出（真实浏览器下载；保留筛选参数，响应头与正文符合 shared/csv 契约） ----
    await assertSummaryAndCsvExport(page, { dev1: DEV1_CODE, bulkA: bulkCodeA, bulkB: bulkCodeB });
    await page.goto(batchUrl);

    // ---- 第二台设备挂草稿批次 → 批次详情关联设备 3 台（批量 2 + 手工 1）→ 完成批次 ----
    await page.goto('/terminals/new');
    await page.fill('#t-assetCode', DEV2_CODE);
    await page.fill('#t-name', DEV2_NAME);
    await page.selectOption('#t-categoryId', 'term_pda');
    await page.selectOption('#t-deviceType', 'pda');
    await page.selectOption('#t-status', 'in_stock');
    await page.selectOption('#t-departmentId', DEPT_ID);
    await page.selectOption('#t-intakeBatchId', batchId);
    await page.fill('#t-purchaseAmount', '1800.50');
    await page.fill('#t-purchasedAt', '2027-01-04');
    await page.fill('#t-warrantyUntil', '2028-01-04');
    await Promise.all([page.waitForURL(/\/terminals\/TRM-[A-Za-z0-9_-]+$/), page.click('button.button-primary')]);
    const dev2Id = /\/terminals\/(TRM-[A-Za-z0-9_-]+)$/.exec(page.url())?.[1] ?? '';
    expect(dev2Id).not.toBe('');
    await expect(page.locator('a[href="/terminals/intake-batches/' + batchId + '"]')).toHaveText('查看入库批次');
    await page.goto(batchUrl);
    await expect(page.locator('section[aria-label="关联设备（3）"] table.detail-table tbody tr')).toHaveCount(3);
    await expect(page.locator('section[aria-label="关联设备（3）"]')).toContainText(DEV2_NAME);
    await expect(page.locator('section[aria-label="关联设备（3）"]')).toContainText(DEV2_CODE);
    await expect(page.locator('section[aria-label="关联设备（3）"]')).toContainText(bulkCodeA);
    await expect(page.locator('section[aria-label="关联设备（3）"]')).toContainText(bulkCodeB);
    await Promise.all([page.waitForURL(new RegExp(`/terminals/intake-batches/${batchId}$`)), page.click('form.action-form[action="/terminals/intake-batches/' + batchId + '/complete"] button[type="submit"]')]);
    await expect(statusBadge(page)).toHaveText('已完成');
    await expect(page.locator('.lead .muted')).toContainText('设备 3 台');
    await expect(page.locator('.lead .muted')).toContainText('版本 v3');
    await expect(page.locator('main')).toContainText('6501.00');
    await expect(page.locator('form.batch-intake-form')).toHaveCount(0);
    await expect(page.locator('section[aria-label="可执行动作"]')).toContainText('当前状态或权限下没有可执行动作。');
    await assertNoTerminalsActionForms(page, '已完成批次');

    // ---- 变动单：从设备详情发起（?deviceId= 预选，送修）→ 详情（待审批）→ 批准 ----
    await page.goto(dev1Url);
    await page.click('a[href="/terminals/changes/new?deviceId=' + dev1Id + '"]');
    await expect(page.locator('h1#terminals-form-title')).toHaveText('发起变动单');
    await expect(page.locator('#t-deviceId')).toHaveValue(dev1Id);
    await page.selectOption('#t-changeType', 'repair');
    await page.fill('#t-reason', '主板故障送修');
    await Promise.all([page.waitForURL(/\/terminals\/changes\/TEC-[A-Za-z0-9_-]+$/), page.click('button.button-primary')]);
    const changeUrl = page.url();
    const changeId = /\/terminals\/changes\/(TEC-[A-Za-z0-9_-]+)$/.exec(changeUrl)?.[1] ?? '';
    expect(changeId).not.toBe('');
    await expect(page.locator('h1#terminals-detail-title')).toHaveText(`送修 · ${DEV1_NAME}`);
    await expect(statusBadge(page)).toHaveText('待审批');
    await expect(page.locator('form.action-form[action="/terminals/changes/' + changeId + '/approve"] #a-approve-comment')).toBeVisible();
    await expect(page.locator('form.action-form[action="/terminals/changes/' + changeId + '/reject"] #a-reject-comment')).toBeVisible();
    await expect(page.locator('form.action-form[action="/terminals/changes/' + changeId + '/cancel"] #a-cancel-comment')).toBeVisible();
    await expect(page.locator('a[href="/terminals/' + dev1Id + '"]')).toHaveText('查看设备');
    await assertCleanHtml(page, '/terminals/changes/:id');
    const approveForm = page.locator(`form.action-form[action="/terminals/changes/${changeId}/approve"]`);
    await approveForm.locator('#a-approve-comment').fill('同意送修');
    await Promise.all([page.waitForURL(new RegExp(`/terminals/changes/${changeId}$`)), approveForm.locator('button[type="submit"]').click()]);
    await expect(statusBadge(page)).toHaveText('已批准');
    await expect(page.locator('main')).toContainText('同意送修');
    await assertNoTerminalsActionForms(page, '已批准变动单');
    await page.goto(dev1Url);
    await expect(statusBadge(page)).toHaveText('维修中');
    await expect(page.locator('.lead .muted')).toContainText('版本 v4');
    await expect(page.locator('section[aria-label="设备履历"] h2#terminals-history-title')).toHaveText('设备履历（4）');
    await expect(page.locator('ol.timeline')).toContainText('变更单执行');

    // ---- 盘点单：新建（不选科室）→ 开始盘点 → 登记明细 → 完成盘点 ----
    await page.goto('/terminals/inventories');
    await expect(page.locator('h1#terminals-title')).toHaveText('盘点单');
    await page.click('a.button[href="/terminals/inventories/new"]');
    await expect(page.locator('h1#terminals-form-title')).toHaveText('新建盘点单');
    await page.fill('#t-title', INV_TITLE);
    await page.fill('#t-remark', 'E2E 年度盘点');
    await Promise.all([page.waitForURL(/\/terminals\/inventories\/TEI-[A-Za-z0-9_-]+$/), page.click('button.button-primary')]);
    const invUrl = page.url();
    const invId = /\/terminals\/inventories\/(TEI-[A-Za-z0-9_-]+)$/.exec(invUrl)?.[1] ?? '';
    expect(invId).not.toBe('');
    await expect(page.locator('h1#terminals-detail-title')).toHaveText(INV_TITLE);
    await expect(statusBadge(page)).toHaveText('草稿');
    await expect(page.locator('h2#terminals-inv-items-title')).toContainText('盘点明细（已盘 0 / 共 0');
    await expect(page.locator('p.empty')).toContainText('尚未开始盘点（开始盘点后生成明细）。');
    await expect(page.locator('form.action-form[action="/terminals/inventories/' + invId + '/start"] button[type="submit"]')).toHaveText('开始盘点');
    await expect(page.locator('form.action-form[action="/terminals/inventories/' + invId + '/cancel"] button[type="submit"]')).toHaveText('取消盘点单');
    await assertCleanHtml(page, '/terminals/inventories/:id');
    await Promise.all([page.waitForURL(new RegExp(`/terminals/inventories/${invId}$`)), page.click('form.action-form[action="/terminals/inventories/' + invId + '/start"] button[type="submit"]')]);
    await expect(statusBadge(page)).toHaveText('盘点中');
    await expect(page.locator('h2#terminals-inv-items-title')).toContainText('盘点明细（已盘 0 / 共 4');
    await expect(page.locator('table.inventory-table tbody tr')).toHaveCount(4);
    const itemForms = page.locator('form.item-form');
    await expect(itemForms).toHaveCount(4);
    const firstRow = page.locator('table.inventory-table tbody tr').first();
    const firstItemForm = firstRow.locator('form.item-form');
    const firstItemAction = await firstItemForm.getAttribute('action');
    const firstItemId = /\/items\/(\d+)$/.exec(firstItemAction ?? '')?.[1] ?? '';
    expect(firstItemId).not.toBe('');
    await page.selectOption(`#item-result-${firstItemId}`, 'matched');
    await page.fill(`#item-loc-${firstItemId}`, '门诊 1 楼 101');
    await page.fill(`#item-remark-${firstItemId}`, '账实相符');
    await Promise.all([page.waitForURL(new RegExp(`/terminals/inventories/${invId}$`)), firstItemForm.locator('button[type="submit"]').click()]);
    await expect(page.locator('h2#terminals-inv-items-title')).toContainText('盘点明细（已盘 1 / 共 4');
    await expect(page.locator('table.inventory-table tbody tr').first()).toContainText('账实相符');
    await expect(page.locator('table.inventory-table tbody tr').first()).toContainText('门诊 1 楼 101');
    await Promise.all([page.waitForURL(new RegExp(`/terminals/inventories/${invId}$`)), page.click('form.action-form[action="/terminals/inventories/' + invId + '/complete"] button[type="submit"]')]);
    await expect(statusBadge(page)).toHaveText('已完成');
    await expect(page.locator('section[aria-label="可执行动作"]')).toContainText('当前状态或权限下没有可执行动作。');
    await expect(page.locator('form.item-form')).toHaveCount(0);
    await expect(page.locator('table.inventory-table span.muted', { hasText: '不可登记' })).toHaveCount(4);

    // ---- 360 / 390：设备/批次/变动/盘点各页面无横向溢出、热区 ≥44px ----
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      for (const [path, label] of [
        ['/terminals', '终端设备列表'],
        ['/terminals/new', '新增终端设备'],
        [dev1Url, '终端设备详情'],
        [`${dev1Url}/edit`, '编辑终端设备'],
        ['/terminals/intake-batches', '入库批次列表'],
        ['/terminals/intake-batches/new', '新建入库批次'],
        [batchUrl, '入库批次详情'],
        ['/terminals/changes', '变动单列表'],
        ['/terminals/changes/new', '发起变动单'],
        [changeUrl, '变动单详情'],
        ['/terminals/inventories', '盘点单列表'],
        ['/terminals/inventories/new', '新建盘点单'],
        [invUrl, '盘点单详情'],
      ] as const) {
        await page.goto(path);
        await assertNoHorizontalOverflow(page, `${label} ${width}px`);
        await assertTouchTargets(page, `${label} ${width}px`);
      }
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await logout(page);

    // ---- viewer：只读（无新建/编辑/动作表单；/new 403；只读提示可见） ----
    await login(page, VIEW.username);
    const vList = await page.goto('/terminals');
    expect(vList?.status()).toBe(200);
    assertCsp(vList, 'viewer /terminals');
    await expect(page.locator('a.button[href="/terminals/new"]')).toHaveCount(0);
    await expect(page.locator('a[href="/api/v2/terminals/export"]')).toBeVisible();
    const viewExport = await page.request.get('/api/v2/terminals/export');
    expect(viewExport.status()).toBe(200);
    expect(viewExport.headers()['content-type']).toBe('text/csv; charset=utf-8');
    expect(await viewExport.text()).toContain(DEV1_CODE);
    await expect(page.locator('article.terminals-card').first()).toBeVisible();
    await expect(page.locator('article.terminals-card a.button.button-secondary')).toHaveCount(0);
    for (const path of ['/terminals/new', '/terminals/intake-batches/new', '/terminals/changes/new', '/terminals/inventories/new']) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(403);
    }
    expect((await page.goto(`${dev1Url}/edit`))?.status()).toBe(403);
    await page.goto(dev1Url);
    await expect(page.locator('.readonly-notice')).toContainText('当前账号为只读权限，不能编辑或变更设备状态。');
    await expect(page.locator('a.button[href="/terminals/' + dev1Id + '/edit"]')).toHaveCount(0);
    await expect(page.locator('form.action-form')).toHaveCount(0);
    await expect(page.locator('section[aria-label="可执行动作"]')).toContainText('当前状态或权限下没有可执行动作。');
    await page.goto(batchUrl);
    await expect(page.locator('.readonly-notice')).toContainText('当前账号为只读权限，不能创建或操作批次。');
    await expect(page.locator('form.batch-intake-form')).toHaveCount(0);
    await assertNoTerminalsActionForms(page, 'viewer 批次详情');
    await page.goto(changeUrl);
    await expect(page.locator('.readonly-notice')).toContainText('当前账号为只读权限，不能审批或操作变动单。');
    await assertNoTerminalsActionForms(page, 'viewer 变动单详情');
    await page.goto(invUrl);
    await expect(page.locator('.readonly-notice')).toContainText('当前账号为只读权限，不能开始/登记/完成盘点。');
    await assertNoTerminalsActionForms(page, 'viewer 盘点单详情');
    await expect(page.locator('form.item-form')).toHaveCount(0);
    await logout(page);

    // 预期内的 403 导航会触发浏览器资源错误日志，仅过滤这一类；其余控制台错误与页面异常必须为 0。
    expect(consoleErrors.filter((m) => !/status of (403|422)/.test(m))).toEqual([]);
  });
});
