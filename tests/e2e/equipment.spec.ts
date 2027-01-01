import { test, expect, type Page } from '@playwright/test';
import pg from 'pg';
import { hashPassword } from '../../server/modules/auth/password.js';

/**
 * S3-a 基础档案 + 医械台账 e2e（门禁 9，现代 Chromium）：
 * 1) engineer 登录 → /equipment 列表（h1 设备台账）→ 新增医疗设备 → 详情/履历时间线（v1 新增入库）→ 编辑（状态变更）→ 履历 v2；
 * 2) admin 登录 → /master-data?tab=departments 新增科室 → 列表可见 → /master-data?tab=suppliers 新增供应商；
 * 2b) admin 登录 → /equipment/intake-batches/new 新建批次（带设备清单）→ 详情页批量入库 → 详情/设备台账/设备详情显示批次与设备；390/1366 响应式；
 * 3) 360px / 390px 视口：设备列表/新建/详情/编辑、基础档案各分区无横向滚动，主要按钮/输入/标签热区 ≥44px；
 * 4) 无内联脚本、无 hx-on、无 hx-vals="js:"、无内联 style，CSP 无 unsafe-inline/unsafe-eval，控制台零错误；
 * 5) 测试前后清理夹具用户/设备/履历/入库批次/科室/供应商/审计/outbox/幂等键，保留种子分类与字典。
 */

const { Pool } = pg;

const E2E_PASSWORD = 'E2e#Asset2026!';
const ENG = { id: 'USR-E2E-EQENG', username: 'e2e_eq_engineer', role: 'engineer' };
const ADM = { id: 'USR-E2E-EQADM', username: 'e2e_eq_admin', role: 'admin' };
const IDS = [ENG.id, ADM.id];
const DEPT_CODE = 'E2EDEPT';
const SUP_CODE = 'E2ESUP';
const ASSET_CODE = 'E2E-EQ-0001';
const ASSET_NAME = 'E2E 影像科 DR 主机';
const BATCH_NO = 'MEB-E2E-0001';
const BULK1_CODE = 'E2E-EQ-BULK-0001';
const BULK1_NAME = 'E2E 批量入库彩超';
const BULK2_CODE = 'E2E-EQ-BULK-0002';
const BULK2_NAME = 'E2E 详情入库监护仪';
const SEED_CATEGORIES = `('imaging','life_support','lab','treatment','other','nm_hvac','nm_power','nm_elevator','nm_water','nm_office','nm_other','term_desktop','term_laptop','term_printer','term_pda','term_network','term_other')`;
const SEED_DICTIONS = `('imaging','life_support','lab','treatment','other')`;

async function cleanup(pool: pg.Pool): Promise<void> {
  await pool.query(`DELETE FROM medical_equipment_history WHERE medical_equipment_id IN (SELECT id FROM medical_equipment)`);
  await pool.query('DELETE FROM medical_equipment');
  await pool.query('DELETE FROM medical_equipment_intake_batches');
  await pool.query('DELETE FROM staff');
  await pool.query(`DELETE FROM suppliers WHERE code = $1`, [SUP_CODE]);
  await pool.query(`DELETE FROM departments WHERE code = $1`, [DEPT_CODE]);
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
  for (const u of [ENG, ADM]) {
    await pool.query(
      'INSERT INTO users (id, username, display_name, password_hash, must_change_password, is_active) VALUES ($1, $2, $3, $4, false, true)',
      [u.id, u.username, u.username, hash],
    );
    await pool.query('INSERT INTO user_roles (user_id, role_code) VALUES ($1, $2)', [u.id, u.role]);
  }
}

async function login(page: Page, username: string): Promise<void> {
  await page.goto('/login');
  await page.fill('#username', username);
  await page.fill('#password', E2E_PASSWORD);
  await Promise.all([page.waitForURL('/'), page.click('button[type="submit"]')]);
  await expect(page.locator('h1')).toHaveText('工作台');
}

async function logout(page: Page): Promise<void> {
  await page.goto('/');
  await Promise.all([page.waitForURL('**/login'), page.click('form[action="/logout"] button[type="submit"]')]);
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

test.describe('S3-a 医械台账 + 基础档案（engineer 新增设备 → 详情/履历；admin 新增科室/供应商；360/390 响应式与热区）', () => {
  let pool: pg.Pool;

  test.beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL as string, max: 2 });
    await seed(pool);
  });

  test.afterAll(async () => {
    await cleanup(pool);
    await pool.end();
  });

  test('engineer 新增医械 → 详情/履历 → 编辑状态变更；admin 新增科室与供应商；响应式/热区/CSP/控制台零错误', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    // ---- engineer：登录 → 设备台账列表 ----
    await login(page, ENG.username);
    const listRes = await page.goto('/equipment');
    expect(listRes?.status()).toBe(200);
    assertCsp(listRes, '/equipment');
    await expect(page.locator('h1')).toHaveText('设备台账');
    await expect(page.locator('a.button[href="/equipment/new"]')).toBeVisible();
    await assertCleanHtml(page, '/equipment');
    // 0016 起医械台账单一视图：不再有资产类型切换标签（历史 kind 参数被忽略）
    await expect(page.locator('nav.tabs a.tab')).toHaveCount(0);

    // ---- 新增设备表单 ----
    await page.click('a.button[href="/equipment/new"]');
    await expect(page.locator('h1')).toHaveText('新增医疗设备');
    await assertCleanHtml(page, '/equipment/new');
    await page.fill('#e-assetCode', ASSET_CODE);
    await page.fill('#e-name', ASSET_NAME);
    await page.selectOption('#e-categoryId', 'imaging');
    await page.selectOption('#e-status', 'in_stock');
    await page.fill('#e-model', 'X-100');
    await page.fill('#e-serialNo', 'SN-E2E-001');
    await page.fill('#e-manufacturer', '某医疗设备厂家');
    await page.fill('#e-location', '影像科 1 室');
    await page.fill('#e-purchaseAmount', '120000.50');
    await page.fill('#e-purchasedAt', '2025-06-01');
    await page.fill('#e-warrantyUntil', '2027-06-01');
    await page.fill('#e-remark', 'E2E 入库');
    await Promise.all([page.waitForURL(/\/equipment\/EQ-/), page.click('button[type="submit"]')]);

    const detailUrl = page.url();
    const equipmentId = /\/equipment\/(EQ-[A-Za-z0-9_-]+)/.exec(detailUrl)?.[1] ?? '';
    expect(equipmentId).not.toBe('');
    await expect(page.locator('h1')).toHaveText(ASSET_NAME);
    await expect(page.locator('.badge').first()).toContainText('在库');
    await expect(page.locator('main')).toContainText('医疗设备');
    await expect(page.locator('main')).toContainText('¥120000.50');
    await expect(page.locator('main')).toContainText('版本 v1');
    await expect(page.locator('.timeline-item')).toHaveCount(1);
    await expect(page.locator('.timeline')).toContainText('新增入库');
    await expect(page.locator('.timeline')).toContainText('在库');
    await expect(page.locator('a.button[href="/equipment/' + equipmentId + '/edit"]')).toBeVisible();
    await assertCleanHtml(page, '/equipment/:id');

    // ---- 编辑：状态 in_stock → in_use，履历 v2 status_change ----
    await page.click(`a.button[href="/equipment/${equipmentId}/edit"]`);
    await expect(page.locator('h1')).toContainText('编辑设备');
    await expect(page.locator('input[name="expectedVersion"]')).toHaveValue('1');
    await expect(page.locator('#e-assetCode')).toHaveAttribute('readonly', '');
    await assertCleanHtml(page, '/equipment/:id/edit');
    await page.selectOption('#e-status', 'in_use');
    await page.fill('#e-comment', '投入使用');
    await Promise.all([page.waitForURL(new RegExp(`/equipment/${equipmentId}$`)), page.click('button[type="submit"]')]);
    await expect(page.locator('.badge').first()).toContainText('在用');
    await expect(page.locator('main')).toContainText('版本 v2');
    await expect(page.locator('.timeline-item')).toHaveCount(2);
    await expect(page.locator('.timeline')).toContainText('状态变更');
    await expect(page.locator('.timeline')).toContainText('投入使用');

    // ---- 360 / 390：设备列表/新建/详情/编辑无横向溢出、热区 ≥44px ----
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/equipment');
      await assertNoHorizontalOverflow(page, `设备列表 ${width}px`);
      await assertTouchTargets(page, `设备列表 ${width}px`);
      await page.goto('/equipment/new');
      await assertNoHorizontalOverflow(page, `新增设备 ${width}px`);
      await assertTouchTargets(page, `新增设备 ${width}px`);
      await page.goto(detailUrl);
      await assertNoHorizontalOverflow(page, `设备详情 ${width}px`);
      await assertTouchTargets(page, `设备详情 ${width}px`);
      await page.goto(`${detailUrl}/edit`);
      await assertNoHorizontalOverflow(page, `编辑设备 ${width}px`);
      await assertTouchTargets(page, `编辑设备 ${width}px`);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await logout(page);

    // ---- admin：基础档案新增科室 ----
    await login(page, ADM.username);
    const mdRes = await page.goto('/master-data?tab=departments');
    expect(mdRes?.status()).toBe(200);
    assertCsp(mdRes, '/master-data');
    await expect(page.locator('h1')).toHaveText('基础档案');
    await assertCleanHtml(page, '/master-data');
    await expect(page.locator('nav.tabs a.tab')).toHaveCount(5);
    await page.fill('#m-code', DEPT_CODE);
    await page.fill('#m-name', 'E2E 影像科');
    await page.fill('#m-contactName', '张三');
    await Promise.all([page.waitForURL(/\/master-data\?tab=departments$/), page.click('form.form-wide button[type="submit"]')]);
    await expect(page.locator('article.master-card', { hasText: 'E2E 影像科' })).toBeVisible();

    // ---- admin：新增供应商 ----
    await page.goto('/master-data?tab=suppliers');
    await expect(page.locator('h1')).toHaveText('基础档案');
    await page.fill('#m-code', SUP_CODE);
    await page.fill('#m-name', 'E2E 医疗设备供应商');
    await page.fill('#m-email', 'e2e-supplier@example.com');
    await Promise.all([page.waitForURL(/\/master-data\?tab=suppliers$/), page.click('form.form-wide button[type="submit"]')]);
    await expect(page.locator('article.master-card', { hasText: 'E2E 医疗设备供应商' })).toBeVisible();
    await assertCleanHtml(page, '/master-data?tab=suppliers');

    // ---- admin：资产分类分区显示 ledgerType 所属台账（0016） ----
    await page.goto('/master-data?tab=categories');
    await expect(page.locator('#m-ledgerType option')).toHaveCount(3);
    await expect(page.locator('article.master-card', { hasText: '影像设备' })).toContainText('医疗设备');
    await expect(page.locator('article.master-card', { hasText: '空调通风' })).toContainText('非医设备');

    // ---- 360 / 390：基础档案各分区无横向溢出、热区 ≥44px ----
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      for (const tab of ['departments', 'staff', 'suppliers', 'dictionaries', 'categories']) {
        await page.goto(`/master-data?tab=${tab}`);
        await assertNoHorizontalOverflow(page, `基础档案 ${tab} ${width}px`);
        await assertTouchTargets(page, `基础档案 ${tab} ${width}px`);
      }
    }
    await page.setViewportSize({ width: 1280, height: 800 });

    // 设备列表出现刚新增的设备（返回医械台账）
    await page.goto('/equipment');
    await expect(page.locator(`article.equipment-card:has(a[href="/equipment/${equipmentId}"])`)).toContainText(ASSET_NAME);

    // ---- admin：入库批次 → 新建批次（带设备清单）→ 详情 → 详情页继续批量入库 → 详情显示设备 ----
    const batchListRes = await page.goto('/equipment/intake-batches');
    expect(batchListRes?.status()).toBe(200);
    assertCsp(batchListRes, '/equipment/intake-batches');
    await expect(page.locator('h1')).toHaveText('入库批次');
    await expect(page.locator('a.button[href="/equipment/intake-batches/new"]')).toBeVisible();
    await assertCleanHtml(page, '/equipment/intake-batches');
    await page.click('a.button[href="/equipment/intake-batches/new"]');
    await expect(page.locator('h1')).toHaveText('新建入库批次');
    await assertCleanHtml(page, '/equipment/intake-batches/new');
    await page.fill('#e-batchNo', BATCH_NO);
    await page.fill('#e-intakeDate', '2026-01-02');
    await page.fill('#e-remark', 'E2E 入库批次');
    await page.fill('#e-rowsText', `${BULK1_CODE}，${BULK1_NAME}，imaging，C-200，5000.25`);
    await Promise.all([page.waitForURL(/\/equipment\/intake-batches\/MEB-/), page.click('button[type="submit"]')]);
    const batchUrl = page.url();
    const batchId = /\/equipment\/intake-batches\/(MEB-[A-Za-z0-9_-]+)/.exec(batchUrl)?.[1] ?? '';
    expect(batchId).not.toBe('');
    await expect(page.locator('h1')).toHaveText(BATCH_NO);
    await expect(page.locator('main')).toContainText('草稿');
    await expect(page.locator('main')).toContainText('1 台');
    await expect(page.locator('main')).toContainText('¥5000.25');
    await expect(page.locator('main')).toContainText(BULK1_NAME);
    await expect(page.locator('main')).toContainText(BULK1_CODE);
    await assertCleanHtml(page, '/equipment/intake-batches/:id');

    // 详情页批量入库表单：追加一台设备（英文逗号 + 金额）
    await page.fill('#batch-rowsText', `${BULK2_CODE}, ${BULK2_NAME}, imaging, M-300, 300.10`);
    await Promise.all([page.waitForURL(new RegExp(`/equipment/intake-batches/${batchId}$`)), page.click('.batch-intake-form button[type="submit"]')]);
    await expect(page.locator('main')).toContainText('2 台');
    await expect(page.locator('main')).toContainText('¥5300.35');
    await expect(page.locator('main')).toContainText(BULK2_NAME);
    await expect(page.locator('main')).toContainText(BULK2_CODE);

    // 设备编辑表单：把先前新增的设备关联到该草稿批次
    await page.goto(`${detailUrl}/edit`);
    await page.selectOption('#e-intakeBatchId', batchId);
    await Promise.all([page.waitForURL(new RegExp(`/equipment/${equipmentId}$`)), page.click('button[type="submit"]')]);
    await expect(page.locator('main')).toContainText(BATCH_NO);
    await expect(page.locator(`a[href="/equipment/intake-batches/${batchId}"]`)).toBeVisible();

    // 完成批次：按关联设备重算数量与合计（3 台 = 120000.50 + 5000.25 + 300.10）
    await page.goto(batchUrl);
    await Promise.all([
      page.waitForURL(new RegExp(`/equipment/intake-batches/${batchId}$`)),
      page.click(`form[action="/equipment/intake-batches/${batchId}/complete"] button[type="submit"]`),
    ]);
    await expect(page.locator('.badge').first()).toContainText('已完成');
    await expect(page.locator('main')).toContainText('3 台');
    await expect(page.locator('main')).toContainText('¥125300.85');
    await expect(page.locator('main')).toContainText(ASSET_NAME);
    await expect(page.locator(`form[action="/equipment/intake-batches/${batchId}/intake"]`)).toHaveCount(0);

    // 设备台账：入库批次入口 + 按批次筛选
    await page.goto(`/equipment?intakeBatchId=${batchId}`);
    await expect(page.locator('a.button[href="/equipment/intake-batches"]')).toBeVisible();
    await expect(page.locator('#eq-batch')).toHaveValue(batchId);
    await expect(page.locator('main')).toContainText(BULK1_NAME);
    await expect(page.locator('main')).toContainText(BULK2_NAME);
    await expect(page.locator('article.equipment-card', { hasText: ASSET_NAME })).toBeVisible();

    // 设备详情显示入库批次链接
    await page.goto(`/equipment/${equipmentId}`);
    await expect(page.locator('main')).toContainText(BATCH_NO);
    await expect(page.locator(`a[href="/equipment/intake-batches/${batchId}"]`)).toBeVisible();

    // 入库批次列表/新建/详情响应式（390/1366 无横向溢出、热区 ≥44px）
    for (const width of [390, 1366]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/equipment/intake-batches');
      await assertNoHorizontalOverflow(page, `入库批次列表 ${width}px`);
      await assertTouchTargets(page, `入库批次列表 ${width}px`);
      await page.goto('/equipment/intake-batches/new');
      await assertNoHorizontalOverflow(page, `新建入库批次 ${width}px`);
      await assertTouchTargets(page, `新建入库批次 ${width}px`);
      await page.goto(batchUrl);
      await assertNoHorizontalOverflow(page, `入库批次详情 ${width}px`);
      await assertTouchTargets(page, `入库批次详情 ${width}px`);
    }
    await page.setViewportSize({ width: 1280, height: 800 });

    expect(consoleErrors).toEqual([]);
  });
});
