import { test, expect, type Page } from '@playwright/test';
import pg from 'pg';
import { hashPassword } from '../../server/modules/auth/password.js';

/**
 * S2-b 审批内核 e2e（门禁 9，现代 Chromium）：
 * 1) engineer 登录 → /approvals 列表 → /approvals/new 发起采购增配并「保存并提交」→ 详情页（待科室审批，时间线含发起/提交）；
 * 2) admin 登录 → 详情页点击「同意」→ 决策页点击快捷模板填入意见 → 确认同意 → 时间线新增科室审批同意；
 * 3) 390px / 360px 视口：审批列表、表单、详情、决策页无横向滚动，主要按钮/输入热区 ≥44px；
 * 4) 审批页面无内联脚本、无 hx-on、无 hx-vals="js:"、无内联 style，CSP 响应头无 unsafe-inline/unsafe-eval，控制台零错误；
 * 5) 测试前后清理夹具用户（e2e_engineer / e2e_admin）及其审批数据，保证可重复运行。
 */

const { Pool } = pg;

const E2E_PASSWORD = 'E2e#Approve2026!';
const ENG = { id: 'USR-E2E-ENG', username: 'e2e_engineer', role: 'engineer' };
const ADM = { id: 'USR-E2E-ADM', username: 'e2e_admin', role: 'admin' };
const VIEW = { id: 'USR-E2E-VIEW', username: 'e2e_viewer', role: 'viewer' };
const IDS = [ENG.id, ADM.id, VIEW.id];
const TITLE = 'E2E 影像科 DR 球管增配';

async function cleanup(pool: pg.Pool): Promise<void> {
  const appIds = 'SELECT id FROM approval_applications WHERE applicant_id = ANY($1::text[])';
  await pool.query(`DELETE FROM audit_logs WHERE actor_id = ANY($1::text[]) OR entity_id IN (${appIds})`, [IDS]);
  await pool.query(`DELETE FROM outbox_events WHERE entity_id IN (${appIds})`, [IDS]);
  await pool.query(`DELETE FROM idempotency_keys WHERE command LIKE 'approvals.%'`);
  await pool.query(`DELETE FROM approval_audit_logs WHERE application_id IN (${appIds})`, [IDS]);
  await pool.query(`DELETE FROM approval_attachments WHERE application_id IN (${appIds})`, [IDS]);
  await pool.query(`DELETE FROM approval_procurement_increase_details WHERE application_id IN (${appIds})`, [IDS]);
  await pool.query('DELETE FROM approval_applications WHERE applicant_id = ANY($1::text[])', [IDS]);
  await pool.query('DELETE FROM auth_sessions WHERE user_id = ANY($1::text[])', [IDS]);
  await pool.query('DELETE FROM user_roles WHERE user_id = ANY($1::text[])', [IDS]);
  await pool.query('DELETE FROM users WHERE id = ANY($1::text[])', [IDS]);
}

async function seed(pool: pg.Pool): Promise<void> {
  await cleanup(pool);
  const hash = await hashPassword(E2E_PASSWORD);
  for (const u of [ENG, ADM, VIEW]) {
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
  await expect(page.locator('h1')).toHaveText('系统状态');
}

async function logout(page: Page): Promise<void> {
  await page.goto('/');
  await Promise.all([page.waitForURL('**/login'), page.click('form[action="/logout"] button[type="submit"]')]);
}

async function fillNewForm(page: Page): Promise<void> {
  await page.fill('#f-title', TITLE);
  await page.fill('#f-department', '影像科');
  await page.selectOption('#f-urgency', 'urgent');
  await page.fill('#f-summary', 'DR 球管老化导致检查排队，申请增配。');
  await page.fill('#f-deviceName', 'DR 球管');
  await page.selectOption('#f-deviceCategory', 'imaging');
  await page.fill('#f-deviceModel', 'X-100');
  await page.fill('#f-quantity', '2');
  await page.fill('#f-unitPrice', '1234.56');
  await page.fill('#f-budgetAmount', '5000.00');
  await page.fill('#f-budgetSource', '2026 年设备更新专项');
  await page.fill('#f-supplierName', '某医疗设备公司');
  await page.fill('#f-supplierPhone', '13800138000');
  await page.selectOption('#f-procurementMethod', 'competitive');
  await page.fill('#f-comparisonCount', '3');
  await page.fill('#f-comparisonSummary', '三家比价，价格最低者中选。');
  await page.fill('#f-justification', '设备老化导致检查排队，需增配以保障临床诊疗需求。');
  await page.fill('#f-expectedBenefit', '日均检查量提升 30%');
  await page.fill('#f-expectedDeliveryAt', '2026-03-01');
  await page.fill('#f-contactName', '张三');
  await page.fill('#f-contactPhone', '13900139000');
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

test.describe('S2-b 审批主路径（发起 → 提交 → 决策页快捷模板同意 → 时间线；360/390 响应式与热区）', () => {
  let pool: pg.Pool;

  test.beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL as string, max: 2 });
    await seed(pool);
  });

  test.afterAll(async () => {
    await cleanup(pool);
    await pool.end();
  });

  test('engineer 发起并提交，admin 决策同意，时间线/状态/脱敏/响应式/热区/CSP 全部符合', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    // ---- engineer：列表 → 发起并提交 ----
    await login(page, ENG.username);
    const listRes = await page.goto('/approvals');
    expect(listRes?.status()).toBe(200);
    const csp = listRes?.headers()['content-security-policy'] ?? '';
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toMatch(/unsafe-inline|unsafe-eval/);
    await expect(page.locator('h1')).toHaveText('审批中心');
    await expect(page.locator('a.button[href="/approvals/new"]')).toBeVisible();
    await assertCleanHtml(page, '/approvals');

    await page.click('a.button[href="/approvals/new"]');
    await expect(page.locator('h1')).toHaveText('发起采购增配申请');
    await assertCleanHtml(page, '/approvals/new');
    await fillNewForm(page);
    await Promise.all([page.waitForURL(/\/approvals\/APR-/), page.click('button[name="intent"][value="submit"]')]);

    const detailUrl = page.url();
    const approvalId = /\/approvals\/(APR-[A-Za-z0-9_-]+)/.exec(detailUrl)?.[1] ?? '';
    expect(approvalId).not.toBe('');

    await expect(page.locator('h1')).toHaveText(TITLE);
    await expect(page.locator('.badge')).toHaveText('待科室审批');
    await expect(page.locator('main')).toContainText('¥1234.56');
    await expect(page.locator('main')).toContainText('¥2469.12');
    await expect(page.locator('.timeline-item')).toHaveCount(2);
    await expect(page.locator('.timeline')).toContainText('发起申请');
    await expect(page.locator('.timeline')).toContainText('提交审批');
    // 申请人不得自审：详情页无同意/驳回链接
    await expect(page.locator('a.button', { hasText: '同意' })).toHaveCount(0);
    await assertCleanHtml(page, '/approvals/:id');

    // ---- 390px / 360px：详情页无横向滚动、热区 ≥44px ----
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(detailUrl);
      await assertNoHorizontalOverflow(page, `详情 ${width}px`);
      await assertTouchTargets(page, `详情 ${width}px`);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await logout(page);

    // ---- admin：列表 → 详情 → 同意（决策页快捷模板）----
    await login(page, ADM.username);
    await page.goto('/approvals');
    await expect(page.locator(`article.approval-card:has(a[href="/approvals/${approvalId}"])`)).toContainText(TITLE);
    await page.goto(detailUrl);
    await expect(page.locator('.badge')).toHaveText('待科室审批');
    const approveLink = page.locator('a.button', { hasText: '同意' });
    await expect(approveLink).toBeVisible();
    await expect(page.locator('a.button', { hasText: '驳回' })).toBeVisible();

    await page.click('a.button:has-text("同意")');
    await expect(page.locator('h1')).toHaveText('同意审批');
    await expect(page.locator('#comment')).toHaveValue('');
    // 快捷模板点击填入意见（外链 app.js 增强，无内联脚本）
    const firstTemplate = page.locator('button.template-btn').first();
    const tplText = (await firstTemplate.getAttribute('data-template')) ?? '';
    expect(tplText.length).toBeGreaterThan(0);
    await firstTemplate.click();
    await expect(page.locator('#comment')).toHaveValue(tplText);
    await assertCleanHtml(page, '/approvals/:id/decide');

    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      await assertNoHorizontalOverflow(page, `决策页 ${width}px`);
      await assertTouchTargets(page, `决策页 ${width}px`);
    }
    await page.setViewportSize({ width: 1280, height: 800 });

    await Promise.all([page.waitForURL(new RegExp(`/approvals/${approvalId}$`)), page.click('button[type="submit"]')]);
    await expect(page.locator('.badge')).toHaveText('待工程审批');
    await expect(page.locator('.timeline-item')).toHaveCount(3);
    await expect(page.locator('.timeline')).toContainText('科室审批');
    await expect(page.locator('.timeline')).toContainText(tplText);
    await expect(page.locator('main')).toContainText('版本 v3');

    // ---- 360/390：列表页与新建表单页无横向滚动、热区 ≥44px ----
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/approvals');
      await assertNoHorizontalOverflow(page, `列表 ${width}px`);
      await assertTouchTargets(page, `列表 ${width}px`);
      await page.goto('/approvals/new');
      await assertNoHorizontalOverflow(page, `新建 ${width}px`);
      await assertTouchTargets(page, `新建 ${width}px`);
    }
    await page.setViewportSize({ width: 1280, height: 800 });

    // ---- viewer（仅 approval:read）查看详情：金额与手机号脱敏，且无发起按钮/决策动作 ----
    await logout(page);
    await login(page, VIEW.username);
    await page.goto('/approvals');
    await expect(page.locator('a.button[href="/approvals/new"]')).toHaveCount(0);
    await page.goto(detailUrl);
    await expect(page.locator('main')).toContainText('¥ ****');
    await expect(page.locator('main')).toContainText('138****8000');
    await expect(page.locator('main')).toContainText('139****9000');
    await expect(page.locator('main')).not.toContainText('¥1234.56');
    await expect(page.locator('a.button', { hasText: '同意' })).toHaveCount(0);
    await expect(page.locator('a.button', { hasText: '归档' })).toHaveCount(0);
    await assertCleanHtml(page, 'viewer 详情');

    expect(consoleErrors).toEqual([]);
  });

  test('engineer 真实浏览器编辑草稿（隐藏域 expectedVersion）→ 保存草稿 v2 → 保存并提交 v4 → 时间线正确', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    await login(page, ENG.username);
    await page.goto('/approvals/new');
    await fillNewForm(page);
    await Promise.all([page.waitForURL(/\/approvals\/APR-/), page.click('button[name="intent"][value="draft"]')]);
    const approvalId = /\/approvals\/(APR-[A-Za-z0-9_-]+)/.exec(page.url())?.[1] ?? '';
    expect(approvalId).not.toBe('');
    await expect(page.locator('.badge')).toHaveText('草稿');
    await expect(page.locator('main')).toContainText('版本 v1');
    await expect(page.locator('.timeline-item')).toHaveCount(1);

    // 进入编辑页：隐藏域 expectedVersion 与库中版本一致；保存草稿 → v2（PM 验收阻塞项的真实浏览器路径）
    await expect(page.locator('a.button', { hasText: '编辑草稿' })).toBeVisible();
    await page.click('a.button:has-text("编辑草稿")');
    await expect(page.locator('h1')).toHaveText('编辑审批草稿');
    await expect(page.locator('input[name="expectedVersion"]')).toHaveValue('1');
    await assertCleanHtml(page, '/approvals/:id/edit');
    await page.fill('#f-title', `${TITLE}（已编辑）`);
    await page.fill('#f-quantity', '3');
    await Promise.all([page.waitForURL(new RegExp(`/approvals/${approvalId}$`)), page.click('button[name="intent"][value="draft"]')]);
    await expect(page.locator('h1')).toHaveText(`${TITLE}（已编辑）`);
    await expect(page.locator('.badge')).toHaveText('草稿');
    await expect(page.locator('main')).toContainText('版本 v2');
    await expect(page.locator('main')).toContainText('¥3703.68');
    await expect(page.locator('.timeline-item')).toHaveCount(2);
    await expect(page.locator('.timeline')).toContainText('修改草稿');

    // 再次编辑并「保存并提交」：updateDraft v2→v3，submit v3→v4
    await page.click('a.button:has-text("编辑草稿")');
    await expect(page.locator('input[name="expectedVersion"]')).toHaveValue('2');
    await page.fill('#f-title', TITLE);
    await page.fill('#f-quantity', '2');
    await Promise.all([page.waitForURL(new RegExp(`/approvals/${approvalId}$`)), page.click('button[name="intent"][value="submit"]')]);
    await expect(page.locator('h1')).toHaveText(TITLE);
    await expect(page.locator('.badge')).toHaveText('待科室审批');
    await expect(page.locator('main')).toContainText('版本 v4');
    await expect(page.locator('main')).toContainText('¥2469.12');
    await expect(page.locator('.timeline-item')).toHaveCount(4);
    await expect(page.locator('.timeline')).toContainText('修改草稿');
    await expect(page.locator('.timeline')).toContainText('提交审批');

    // 列表清空筛选（?type=&urgency= 空字符串归一化）在 360/390 无横向滚动、热区 ≥44px
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/approvals?type=&urgency=');
      await assertNoHorizontalOverflow(page, `列表空筛选 ${width}px`);
      await assertTouchTargets(page, `列表空筛选 ${width}px`);
    }
    expect(consoleErrors).toEqual([]);
  });
});
