import { test, expect, type Page } from '@playwright/test';
import pg from 'pg';
import { hashPassword } from '../../server/modules/auth/password.js';

/**
 * P7-E 医械台账增强 e2e（门禁 9，现代 Chromium）：
 * 1) engineer 登录 → /equipment 看到合计条（共 N 条 · 采购金额合计 ¥X）与「导出 CSV」链接（带筛选不带分页）；
 * 2) 详情 → 点「打印标牌」→ /equipment/:id/label 200、svg 可见且 viewBox 正确、[data-print-trigger] 可见，
 *    替换 window.print 计数后点击断言被调用；1366 与 390 无横向滚动、控制台零错误、无内联脚本/hx-on/内联 style、CSP 合规；
 * 3) CSV 导出：page.request 带会话 cookie GET 导出链接断言 200 + content-type + Content-Disposition + BOM/表头；
 * 4) 测试前后清理夹具用户/设备/履历/入库批次/科室/供应商/审计/outbox/幂等键，保留种子分类与字典。
 */

const { Pool } = pg;

const E2E_PASSWORD = 'E2e#Asset2026!';
const ENG = { id: 'USR-E2E-EQLENG', username: 'e2e_eq_label_engineer', role: 'engineer' };
const IDS = [ENG.id];
const DEPT_CODE = 'E2ELBDEPT';
const SUP_CODE = 'E2ELBSUP';
const ASSET_CODE = 'E2E-LB-0001';
const ASSET_NAME = 'E2E 标牌监护仪';
const SEED_CATEGORIES = `('imaging','life_support','lab','treatment','other','nm_hvac','nm_power','nm_elevator','nm_water','nm_office','nm_other','term_desktop','term_laptop','term_printer','term_pda','term_network','term_other')`;
const SEED_DICTIONS = `('imaging','life_support','lab','treatment','other')`;

async function cleanup(pool: pg.Pool): Promise<void> {
  await pool.query('DELETE FROM medical_equipment_history WHERE medical_equipment_id IN (SELECT id FROM medical_equipment)');
  await pool.query('DELETE FROM medical_equipment');
  await pool.query('DELETE FROM medical_equipment_intake_batches');
  await pool.query('DELETE FROM staff');
  await pool.query('DELETE FROM suppliers WHERE code = $1', [SUP_CODE]);
  await pool.query('DELETE FROM departments WHERE code = $1', [DEPT_CODE]);
  await pool.query(`DELETE FROM asset_categories WHERE id NOT IN ${SEED_CATEGORIES}`);
  await pool.query(`DELETE FROM dictionaries WHERE NOT (category = 'device_category' AND code IN ${SEED_DICTIONS})`);
  await pool.query(
    `DELETE FROM audit_logs WHERE actor_id = ANY($1::text[]) OR entity IN ('equipment','medical_equipment_batch','department','staff','supplier','dictionary','equipment_category')`,
    [IDS],
  );
  await pool.query(
    `DELETE FROM outbox_events WHERE entity IN ('equipment','medical_equipment_batch','department','staff','supplier','dictionary','equipment_category')`,
  );
  await pool.query(`DELETE FROM idempotency_keys WHERE command LIKE 'master.%' OR command LIKE 'equipment.%' OR command LIKE 'medical_equipment_batch.%'`);
  await pool.query('DELETE FROM auth_sessions WHERE user_id = ANY($1::text[])', [IDS]);
  await pool.query('DELETE FROM user_roles WHERE user_id = ANY($1::text[])', [IDS]);
  await pool.query('DELETE FROM users WHERE id = ANY($1::text[])', [IDS]);
}

async function seed(pool: pg.Pool): Promise<void> {
  await cleanup(pool);
  const hash = await hashPassword(E2E_PASSWORD);
  await pool.query(
    'INSERT INTO users (id, username, display_name, password_hash, must_change_password, is_active) VALUES ($1, $2, $3, $4, false, true)',
    [ENG.id, ENG.username, ENG.username, hash],
  );
  await pool.query('INSERT INTO user_roles (user_id, role_code) VALUES ($1, $2)', [ENG.id, ENG.role]);
}

async function login(page: Page, username: string): Promise<void> {
  await page.goto('/login');
  await page.fill('#username', username);
  await page.fill('#password', E2E_PASSWORD);
  await Promise.all([page.waitForURL('/'), page.click('button[type="submit"]')]);
  await expect(page.locator('h1')).toHaveText('工作台');
}

async function assertNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const m = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(m.scrollWidth, `${label}: 横向溢出 ${m.scrollWidth} > ${m.clientWidth}`).toBeLessThanOrEqual(m.clientWidth);
}

async function assertTouchTargets(page: Page, label: string): Promise<void> {
  const small = await page.evaluate(() => {
    const nodes = document.querySelectorAll('main a.button, main button, main input:not([type="hidden"]), main select, main textarea, nav.tabs a.tab');
    const out: Array<{ tag: string; text: string; w: number; h: number }> = [];
    for (let i = 0; i < nodes.length; i += 1) {
      const el = nodes[i] as HTMLElement;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (r.width < 44 || r.height < 44) {
        out.push({ tag: el.tagName.toLowerCase(), text: (el.textContent || el.getAttribute('name') || '').trim().slice(0, 24), w: Math.round(r.width), h: Math.round(r.height) });
      }
    }
    return out;
  });
  expect(small, `${label}: 热区不足 44px 的控件 ${JSON.stringify(small)}`).toEqual([]);
}

async function assertCleanHtml(page: Page, label: string): Promise<void> {
  const inlineScripts = await page.evaluate(() => [...document.querySelectorAll('script')].filter((s) => !s.getAttribute('src')).length);
  expect(inlineScripts, `${label}: 存在内联脚本`).toBe(0);
  const html = await page.content();
  expect(html, `${label}: 出现 hx-on`).not.toMatch(/hx-on[:a-z-]*\s*=/i);
  expect(html, `${label}: 出现 hx-vals="js:"`).not.toMatch(/hx-vals\s*=\s*["']js:/i);
  expect(html, `${label}: 出现内联 style`).not.toMatch(/\sstyle\s*=\s*"/i);
}

function assertCsp(res: { headers(): Record<string, string> } | null, label: string): void {
  const csp = res?.headers()['content-security-policy'] ?? '';
  expect(csp, `${label}: 缺少 CSP`).toContain("script-src 'self'");
  expect(csp, `${label}: CSP 不得含 unsafe`).not.toMatch(/unsafe-inline|unsafe-eval/);
}

test.describe('P7-E 医械合计条 / CSV 导出 / 二维码标牌打印页', () => {
  let pool: pg.Pool;

  test.beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL as string, max: 2 });
    await seed(pool);
  });

  test.afterAll(async () => {
    await cleanup(pool);
    await pool.end();
  });

  test('engineer 合计条 + 导出 CSV + 详情打印标牌（1366/390 无溢出、打印触发、控制台零错误）', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    // ---- 登录 → 设备台账列表 ----
    await login(page, ENG.username);
    const listRes = await page.goto('/equipment');
    expect(listRes?.status()).toBe(200);
    assertCsp(listRes, '/equipment');
    await expect(page.locator('h1')).toHaveText('设备台账');
    await expect(page.locator('a.button[href="/equipment/new"]')).toBeVisible();
    await assertCleanHtml(page, '/equipment');
    // 列表页始终展示合计条与「导出 CSV」入口（不假设空库，避免与同库其他 e2e 夹具互相影响）
    await expect(page.locator('main')).toContainText('采购金额合计');
    await expect(page.locator('a.button[href="/api/v2/equipment/export"]')).toBeVisible();

    // ---- 新增设备（标牌页字段齐全） ----
    await page.click('a.button[href="/equipment/new"]');
    await expect(page.locator('h1')).toHaveText('新增医疗设备');
    await page.fill('#e-assetCode', ASSET_CODE);
    await page.fill('#e-name', ASSET_NAME);
    await page.selectOption('#e-categoryId', 'life_support');
    await page.selectOption('#e-status', 'in_use');
    await page.fill('#e-model', 'M-9000');
    await page.fill('#e-serialNo', 'SN-E2E-LBL-001');
    await page.fill('#e-manufacturer', '某医疗设备厂家');
    await page.fill('#e-location', 'ICU 3 床');
    await page.fill('#e-purchaseAmount', '56000.00');
    await page.fill('#e-purchasedAt', '2025-05-01');
    await page.fill('#e-warrantyUntil', '2027-05-01');
    await Promise.all([page.waitForURL(/\/equipment\/EQ-/), page.click('button[type="submit"]')]);
    const detailUrl = page.url();
    const equipmentId = /\/equipment\/(EQ-[A-Za-z0-9_-]+)/.exec(detailUrl)?.[1] ?? '';
    expect(equipmentId).not.toBe('');

    // ---- 列表：用本夹具唯一资产编码 q 限定范围，断言合计条与带筛选导出链接 ----
    await page.goto(`/equipment?q=${ASSET_CODE}`);
    await expect(page.locator('main')).toContainText('共 1 条');
    await expect(page.locator('main')).toContainText('采购金额合计 ¥56000.00');
    await expect(page.locator(`a.button[href="/api/v2/equipment/export?q=${ASSET_CODE}"]`)).toBeVisible();
    await expect(page.locator(`article.equipment-card a.equipment-title-link[href="/equipment/${equipmentId}"]`)).toBeVisible();

    // 按状态筛选：合计条随筛选变化；导出链接带 q+status，不带 page/pageSize
    await page.goto(`/equipment?q=${ASSET_CODE}&status=in_stock`);
    await expect(page.locator('main')).toContainText('共 0 条');
    await expect(page.locator('main')).toContainText('采购金额合计 ¥0.00');
    await expect(page.locator(`a.button[href="/api/v2/equipment/export?q=${ASSET_CODE}&status=in_stock"]`)).toBeVisible();
    await page.goto(`/equipment?q=${ASSET_CODE}&status=in_use&page=2&pageSize=10`);
    await expect(page.locator('main')).toContainText('共 1 条');
    await expect(page.locator('main')).toContainText('采购金额合计 ¥56000.00');
    await expect(page.locator(`a.button[href="/api/v2/equipment/export?q=${ASSET_CODE}&status=in_use"]`)).toBeVisible();

    // ---- CSV 导出：带会话 cookie GET 导出链接（q+status 筛选，恰好表头 + 本设备 1 行） ----
    const csvRes = await page.request.get(`/api/v2/equipment/export?q=${ASSET_CODE}&status=in_use`);
    expect(csvRes.status()).toBe(200);
    expect(csvRes.headers()['content-type']).toBe('text/csv; charset=utf-8');
    expect(csvRes.headers()['content-disposition']).toContain('attachment; filename="medical-equipment-');
    expect(csvRes.headers()['content-disposition']).toContain("filename*=UTF-8''medical-equipment-");
    expect(csvRes.headers()['cache-control']).toBe('no-store');
    expect(csvRes.headers()['x-content-type-options']).toBe('nosniff');
    const csvBody = await csvRes.body();
    expect(csvBody[0]).toBe(0xef);
    expect(csvBody[1]).toBe(0xbb);
    expect(csvBody[2]).toBe(0xbf);
    const csvText = csvBody.toString('utf8').replace(/^\uFEFF/, '');
    expect(csvText).toContain('\r\n');
    const csvRows = csvText.split('\r\n').filter((l) => l !== '');
    expect(csvRows).toHaveLength(2);
    expect(csvRows[0]).toBe('"资产编码","设备名称","设备分类","设备状态","使用科室","供应商","责任人","规格型号","序列号","生产厂家","存放位置","采购金额","采购日期","保修截止","入库批次号","备注","创建时间","更新时间"');
    expect(csvRows[1]).toContain(`"${ASSET_CODE}"`);
    expect(csvRows[1]).toContain(`"${ASSET_NAME}"`);
    expect(csvRows[1]).toContain('"56000.00"');

    // ---- 详情 → 打印标牌链接 → 标牌页 ----
    await page.goto(detailUrl);
    await expect(page.locator(`a.button[href="/equipment/${equipmentId}/label"]`)).toBeVisible();
    await Promise.all([page.waitForURL(new RegExp(`/equipment/${equipmentId}/label$`)), page.click(`a.button[href="/equipment/${equipmentId}/label"]`)]);
    const labelRes = await page.goto(page.url());
    expect(labelRes?.status()).toBe(200);
    assertCsp(labelRes, '/equipment/:id/label');
    await expect(page.locator('h1')).toHaveText('医疗设备资产标牌');
    await expect(page.locator('main')).toContainText(ASSET_NAME);
    await expect(page.locator('main')).toContainText(ASSET_CODE);
    await expect(page.locator('main')).toContainText('SN-E2E-LBL-001');
    await expect(page.locator('main')).toContainText('M-9000');
    await expect(page.locator('main')).toContainText('ICU 3 床');
    await expect(page.locator('main')).toContainText('五莲县人民医院 · MEDTECH OS v2 资产标牌');
    await expect(page.locator('main')).toContainText('打印时间：');
    await assertCleanHtml(page, '/equipment/:id/label');
    // 二维码 SVG 可见且 viewBox 正确
    const svg = page.locator('.asset-label-qr svg');
    await expect(svg).toBeVisible();
    await expect(svg).toHaveAttribute('viewBox', /^0 0 \d+ \d+$/);
    await expect(svg).toHaveAttribute('role', 'img');
    await expect(svg).toHaveAttribute('aria-label', '二维码');
    const qrBox = await svg.boundingBox();
    expect(qrBox?.width ?? 0).toBeGreaterThan(100);
    expect(qrBox?.height ?? 0).toBeGreaterThan(100);
    // 返回详情链接
    await expect(page.locator(`a.button[href="/equipment/${equipmentId}"]`)).toBeVisible();

    // 打印按钮：[data-print-trigger] 可见；替换 window.print 计数后点击断言被调用
    const printBtn = page.locator('[data-print-trigger]');
    await expect(printBtn).toBeVisible();
    await expect(printBtn).toHaveText('打印标牌');
    await page.evaluate(() => {
      (window as unknown as { __printCount: number }).__printCount = 0;
      window.print = () => {
        (window as unknown as { __printCount: number }).__printCount += 1;
      };
    });
    await printBtn.click();
    const printCount = await page.evaluate(() => (window as unknown as { __printCount: number }).__printCount);
    expect(printCount).toBe(1);

    // ---- 1366 / 390：列表、详情、标牌页无横向溢出；按钮热区 ≥44px ----
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/equipment');
      await assertNoHorizontalOverflow(page, `设备列表 ${width}px`);
      await page.goto(detailUrl);
      await assertNoHorizontalOverflow(page, `设备详情 ${width}px`);
      await page.goto(`${detailUrl}/label`);
      await assertNoHorizontalOverflow(page, `标牌页 ${width}px`);
      await assertTouchTargets(page, `标牌页 ${width}px`);
      await assertCleanHtml(page, `标牌页 ${width}px`);
    }
    await page.setViewportSize({ width: 1280, height: 800 });

    expect(consoleErrors).toEqual([]);
  });
});
