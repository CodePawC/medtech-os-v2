import { test, expect, type Page } from '@playwright/test';
import pg from 'pg';
import { hashPassword } from '../../server/modules/auth/password.js';

/**
 * S3-b 工单 e2e（门禁 9，现代 Chromium）：
 * 1) engineer 登录 → 工作台工单池入口 → /workorders 列表 → 新建报修 → 详情（待派工：可编辑/派工/取消）→ 编辑（版本 v2）；
 * 2) admin 派工 → engineer 接单 → 到场 → 完工 → 临床验收 → admin 关闭（全链 7 版本）；终态只读；
 * 3) viewer 只读：无新建入口；/workorders/new 403；详情无编辑/派工/接单/取消表单；
 * 4) 取消分支：新建后取消 → 只读提示「工单已取消，只读。」；
 * 5) 360px / 390px 视口：列表/新建/详情/编辑无横向滚动，主要按钮/输入/下拉/文本域热区 ≥44px；
 * 6) 无内联脚本、无 hx-on、无 hx-vals="js:"、无内联 style，CSP 无 unsafe-inline/unsafe-eval，控制台零错误；
 * 7) 测试前后清理夹具用户/工单/历史/设备/审计/outbox/幂等键。
 */

const { Pool } = pg;

const E2E_PASSWORD = 'E2e#Work2026!';
const ADM = { id: 'USR-E2E-WOADM', username: 'e2e_wo_admin', role: 'admin' };
const ENG = { id: 'USR-E2E-WOENG', username: 'e2e_wo_engineer', role: 'engineer' };
const VIEW = { id: 'USR-E2E-WOVIEW', username: 'e2e_wo_viewer', role: 'viewer' };
const IDS = [ADM.id, ENG.id, VIEW.id];
const ASSET_CODE = 'E2E-WO-EQ-0001';
const ASSET_NAME = 'E2E 工单影像科 DR 主机';
const WO_TITLE = 'E2E 影像科 DR 球管无法曝光';
const WO_TITLE_EDITED = 'E2E 影像科 DR 球管无法曝光（补充：间歇性报错）';
const WO_CANCEL_TITLE = 'E2E 误报工单（待取消）';

async function cleanup(pool: pg.Pool): Promise<void> {
  await pool.query('DELETE FROM workorder_history WHERE workorder_id IN (SELECT id FROM workorders)');
  await pool.query('DELETE FROM workorders');
  await pool.query('DELETE FROM equipment');
  await pool.query(
    `DELETE FROM audit_logs WHERE actor_id = ANY($1::text[]) OR entity IN ('workorder', 'equipment') OR entity_id LIKE 'WO-%'`,
    [IDS],
  );
  await pool.query(`DELETE FROM outbox_events WHERE entity IN ('workorder', 'equipment') OR entity_id LIKE 'WO-%'`);
  await pool.query(`DELETE FROM idempotency_keys WHERE command LIKE 'workorders.%' OR command LIKE 'equipment.%'`);
  await pool.query('DELETE FROM auth_sessions WHERE user_id = ANY($1::text[])', [IDS]);
  await pool.query('DELETE FROM user_roles WHERE user_id = ANY($1::text[])', [IDS]);
  await pool.query('DELETE FROM users WHERE id = ANY($1::text[])', [IDS]);
}

async function seed(pool: pg.Pool): Promise<void> {
  await cleanup(pool);
  const hash = await hashPassword(E2E_PASSWORD);
  for (const u of [ADM, ENG, VIEW]) {
    await pool.query(
      'INSERT INTO users (id, username, display_name, password_hash, must_change_password, is_active) VALUES ($1, $2, $3, $4, false, true)',
      [u.id, u.username, u.username, hash],
    );
    await pool.query('INSERT INTO user_roles (user_id, role_code) VALUES ($1, $2)', [u.id, u.role]);
  }
  await pool.query(
    `INSERT INTO equipment (id, asset_code, name, asset_kind, category_id, status, version) VALUES ($1, $2, $3, 'medical', 'imaging', 'in_use', 1)`,
    ['EQ-E2E-WO0001', ASSET_CODE, ASSET_NAME],
  );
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

test.describe('S3-b 工单（engineer 报修/编辑 → admin 派工 → engineer 接单/到场/完工/验收 → admin 关闭；viewer 只读；取消；360/390 响应式与热区）', () => {
  let pool: pg.Pool;

  test.beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL as string, max: 2 });
    await seed(pool);
  });

  test.afterAll(async () => {
    await cleanup(pool);
    await pool.end();
  });

  test('报修 → 派工 → 接单 → 到场 → 完工 → 临床验收 → 关闭主链路；viewer 只读；取消；响应式/热区/CSP/控制台零错误', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    // ---- engineer：登录 → 工作台工单池入口（首页不再有报修入口，报修入口在工单池列表页）----
    await login(page, ENG.username);
    const homeRes = await page.goto('/');
    expect(homeRes?.status()).toBe(200);
    assertCsp(homeRes, '/');
    await expect(page.locator('a[href="/workorders"]').first()).toBeVisible();
    await expect(page.locator('a[href="/workorders/new"]')).toHaveCount(0);
    await expect(page.locator('section[aria-labelledby="workorders-title"]')).toContainText('工单池');
    await assertCleanHtml(page, '/');

    // ---- 列表：新建报修入口 + 无工单空态 ----
    const listRes = await page.goto('/workorders');
    expect(listRes?.status()).toBe(200);
    assertCsp(listRes, '/workorders');
    await expect(page.locator('h1')).toHaveText('工单池');
    await expect(page.locator('a.button[href="/workorders/new"]')).toBeVisible();
    await expect(page.locator('main')).toContainText('暂无符合条件的工单');
    await assertCleanHtml(page, '/workorders');

    // ---- 新建报修 ----
    await page.click('a.button[href="/workorders/new"]');
    await expect(page.locator('h1')).toHaveText('新建报修工单');
    await assertCleanHtml(page, '/workorders/new');
    await expect(page.locator('#n-equipmentId option')).toHaveCount(1);
    await expect(page.locator('#n-equipmentId')).toContainText(ASSET_NAME);
    await page.fill('#n-title', WO_TITLE);
    await page.fill('#n-department', '影像科');
    await page.fill('#n-contactPhone', '13800000000');
    await page.selectOption('#n-priority', 'high');
    await page.fill('#n-description', '第一行：球管无法曝光。\n第二行：重启后间歇性恢复。');
    await Promise.all([page.waitForURL(/\/workorders\/WO-/), page.click('button[type="submit"]')]);

    const detailUrl = page.url();
    const workorderId = /\/workorders\/(WO-[A-Za-z0-9_-]+)/.exec(detailUrl)?.[1] ?? '';
    expect(workorderId).not.toBe('');
    await expect(page.locator('h1')).toHaveText(WO_TITLE);
    await expect(page.locator('main')).toContainText('待派工');
    await expect(page.locator('main')).toContainText('高');
    await expect(page.locator('main')).toContainText('版本 v1');
    await expect(page.locator('main')).toContainText('流转历史（1）');
    await expect(page.locator('a.button', { hasText: '编辑工单' })).toBeVisible();
    await expect(page.locator('form[action="/workorders/' + workorderId + '/dispatch"]')).toBeVisible();
    await expect(page.locator('form[action="/workorders/' + workorderId + '/cancel"]')).toBeVisible();
    await expect(page.locator('form[action="/workorders/' + workorderId + '/accept"]')).toHaveCount(0);
    await expect(page.locator('form[action="/workorders/' + workorderId + '/arrive"]')).toHaveCount(0);
    await expect(page.locator('form[action="/workorders/' + workorderId + '/complete"]')).toHaveCount(0);
    await expect(page.locator('form[action="/workorders/' + workorderId + '/clinical-accept"]')).toHaveCount(0);
    await expect(page.locator('form[action="/workorders/' + workorderId + '/close"]')).toHaveCount(0);
    await assertCleanHtml(page, '/workorders/:id');

    // ---- 编辑（版本 v2） ----
    await page.click('a.button:has-text("编辑工单")');
    await expect(page.locator('h1')).toContainText('编辑工单：');
    await expect(page.locator('input[name="expectedVersion"]')).toHaveValue('1');
    await expect(page.locator('#n-title')).toHaveValue(WO_TITLE);
    await expect(page.locator('#n-equipmentId')).toHaveValue('EQ-E2E-WO0001');
    await expect(page.locator('#n-priority')).toHaveValue('high');
    await assertCleanHtml(page, '/workorders/:id/edit');
    await page.fill('#n-title', WO_TITLE_EDITED);
    await Promise.all([page.waitForURL(new RegExp(`/workorders/${workorderId}$`)), page.click('button[type="submit"]')]);
    await expect(page.locator('h1')).toHaveText(WO_TITLE_EDITED);
    await expect(page.locator('main')).toContainText('版本 v2');
    await expect(page.locator('main')).toContainText('流转历史（2）');
    await expect(page.locator('.wo-history')).toContainText('编辑');

    // ---- 360 / 390：列表/新建/详情/编辑无横向溢出、热区 ≥44px ----
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/workorders');
      await assertNoHorizontalOverflow(page, `工单列表 ${width}px`);
      await assertTouchTargets(page, `工单列表 ${width}px`);
      await page.goto('/workorders/new');
      await assertNoHorizontalOverflow(page, `新建报修 ${width}px`);
      await assertTouchTargets(page, `新建报修 ${width}px`);
      await page.goto(detailUrl);
      await assertNoHorizontalOverflow(page, `工单详情 ${width}px`);
      await assertTouchTargets(page, `工单详情 ${width}px`);
      await page.goto(`${detailUrl}/edit`);
      await assertNoHorizontalOverflow(page, `编辑工单 ${width}px`);
      await assertTouchTargets(page, `编辑工单 ${width}px`);
    }
    await page.setViewportSize({ width: 1280, height: 800 });

    // ---- 派工（engineer 有 workorder:dispatch）：选 admin 为派工对象 ----
    await page.goto(detailUrl);
    await page.selectOption('#wo-assignee', ADM.id);
    await page.fill('#wo-dispatch-note', '请尽快到场处理');
    await Promise.all([page.waitForURL(new RegExp(`/workorders/${workorderId}$`)), page.click('button:has-text("确认派工")')]);
    await expect(page.locator('main')).toContainText('已派工');
    await expect(page.locator('main')).toContainText('版本 v3');
    await expect(page.locator('main')).toContainText('e2e_wo_admin');
    await expect(page.locator('main')).toContainText('请尽快到场处理');
    await expect(page.locator('form[action="/workorders/' + workorderId + '/dispatch"]')).toHaveCount(0);
    await expect(page.locator('form[action="/workorders/' + workorderId + '/accept"]')).toBeVisible();
    await expect(page.locator('form[action="/workorders/' + workorderId + '/cancel"]')).toBeVisible();
    await expect(page.locator('a.button', { hasText: '编辑工单' })).toHaveCount(0);
    await logout(page);

    // ---- admin：接单（admin 有 workorder:write）→ 到场 → 完工 → 临床验收 → 关闭 ----
    await login(page, ADM.username);
    await page.goto(detailUrl);
    await expect(page.locator('form[action="/workorders/' + workorderId + '/accept"]')).toBeVisible();
    await Promise.all([page.waitForURL(new RegExp(`/workorders/${workorderId}$`)), page.click('button:has-text("接单")')]);
    await expect(page.locator('main')).toContainText('已接单');
    await expect(page.locator('main')).toContainText('版本 v4');
    await expect(page.locator('form[action="/workorders/' + workorderId + '/arrive"]')).toBeVisible();
    await Promise.all([page.waitForURL(new RegExp(`/workorders/${workorderId}$`)), page.click('button:has-text("到场")')]);
    await expect(page.locator('main')).toContainText('已到场');
    await expect(page.locator('main')).toContainText('版本 v5');
    await page.fill('#wo-completion-note', '更换球管并完成校准');
    await Promise.all([page.waitForURL(new RegExp(`/workorders/${workorderId}$`)), page.click('button:has-text("确认完工")')]);
    await expect(page.locator('main')).toContainText('已完工');
    await expect(page.locator('main')).toContainText('版本 v6');
    await expect(page.locator('main')).toContainText('更换球管并完成校准');
    await expect(page.locator('form[action="/workorders/' + workorderId + '/cancel"]')).toHaveCount(0);
    await page.fill('#wo-clinical-note', '临床确认曝光正常，验收通过');
    await Promise.all([page.waitForURL(new RegExp(`/workorders/${workorderId}$`)), page.click('button:has-text("确认验收")')]);
    await expect(page.locator('main')).toContainText('临床已验收');
    await expect(page.locator('main')).toContainText('版本 v7');
    await expect(page.locator('form[action="/workorders/' + workorderId + '/close"]')).toBeVisible();
    await Promise.all([page.waitForURL(new RegExp(`/workorders/${workorderId}$`)), page.click('button:has-text("关闭工单")')]);
    await expect(page.locator('main')).toContainText('已关闭');
    await expect(page.locator('main')).toContainText('版本 v8');
    await expect(page.locator('main')).toContainText('工单已关闭，只读。');
    await expect(page.locator('main')).toContainText('流转历史（8）');
    await expect(page.locator('a.button', { hasText: '编辑工单' })).toHaveCount(0);
    for (const suffix of ['dispatch', 'accept', 'arrive', 'complete', 'clinical-accept', 'close', 'cancel']) {
      await expect(page.locator('form[action="/workorders/' + workorderId + '/' + suffix + '"]')).toHaveCount(0);
    }
    await assertCleanHtml(page, '/workorders/:id (closed)');
    // 列表卡片显示终态
    await page.goto('/workorders');
    const card = page.locator(`article.wo-card:has(a[href="/workorders/${workorderId}"])`);
    await expect(card).toContainText(WO_TITLE_EDITED);
    await expect(card).toContainText('已关闭');
    await expect(card).not.toContainText('编辑');
    await logout(page);

    // ---- viewer：无新建入口；/workorders/new 403；详情只读 ----
    await login(page, VIEW.username);
    await page.goto('/workorders');
    await expect(page.locator('a.button[href="/workorders/new"]')).toHaveCount(0);
    await expect(page.locator(`article.wo-card:has(a[href="/workorders/${workorderId}"])`)).toContainText(WO_TITLE_EDITED);
    const forbidden = await page.goto('/workorders/new');
    expect(forbidden?.status()).toBe(403);
    await page.goto(detailUrl);
    await expect(page.locator('h1')).toHaveText(WO_TITLE_EDITED);
    await expect(page.locator('main')).toContainText('已关闭');
    await expect(page.locator('a.button', { hasText: '编辑工单' })).toHaveCount(0);
    for (const suffix of ['dispatch', 'accept', 'arrive', 'complete', 'clinical-accept', 'close', 'cancel']) {
      await expect(page.locator('form[action="/workorders/' + workorderId + '/' + suffix + '"]')).toHaveCount(0);
    }
    // viewer 有 workorder:read：首页有工单池入口但无报修入口
    await page.goto('/');
    await expect(page.locator('a[href="/workorders"]').first()).toBeVisible();
    await expect(page.locator('a[href="/workorders/new"]')).toHaveCount(0);
    await logout(page);

    // ---- 取消分支：engineer 新建 → 取消（填写原因）→ 只读 ----
    await login(page, ENG.username);
    await page.goto('/workorders/new');
    await page.fill('#n-title', WO_CANCEL_TITLE);
    await page.fill('#n-description', '误报，实际设备正常');
    await Promise.all([page.waitForURL(/\/workorders\/WO-/), page.click('button[type="submit"]')]);
    const cancelUrl = page.url();
    const cancelId = /\/workorders\/(WO-[A-Za-z0-9_-]+)/.exec(cancelUrl)?.[1] ?? '';
    expect(cancelId).not.toBe('');
    await expect(page.locator('main')).toContainText('待派工');
    await expect(page.locator('form[action="/workorders/' + cancelId + '/cancel"]')).toBeVisible();
    await page.fill('#wo-cancel-reason', '报修信息有误，设备已自检恢复');
    await Promise.all([page.waitForURL(new RegExp(`/workorders/${cancelId}$`)), page.click('button:has-text("取消工单")')]);
    await expect(page.locator('main')).toContainText('已取消');
    await expect(page.locator('main')).toContainText('工单已取消，只读。');
    await expect(page.locator('main')).toContainText('报修信息有误，设备已自检恢复');
    await expect(page.locator('main')).toContainText('版本 v2');
    await expect(page.locator('form[action="/workorders/' + cancelId + '/cancel"]')).toHaveCount(0);
    await expect(page.locator('form[action="/workorders/' + cancelId + '/dispatch"]')).toHaveCount(0);
    // 列表按状态筛选：已取消仅命中取消单；q 搜索命中标题
    await page.goto('/workorders?status=cancelled');
    await expect(page.locator(`article.wo-card:has(a[href="/workorders/${cancelId}"])`)).toContainText(WO_CANCEL_TITLE);
    await expect(page.locator(`article.wo-card:has(a[href="/workorders/${workorderId}"])`)).toHaveCount(0);
    await page.goto(`/workorders?q=${encodeURIComponent('球管无法曝光')}`);
    await expect(page.locator(`article.wo-card:has(a[href="/workorders/${workorderId}"])`)).toContainText(WO_TITLE_EDITED);
    await expect(page.locator(`article.wo-card:has(a[href="/workorders/${cancelId}"])`)).toHaveCount(0);
    await logout(page);

    // 预期内的 403（viewer 访问 /workorders/new）导航会触发浏览器资源错误日志，仅过滤该类；
    // 其余控制台错误与页面异常必须为 0。
    const expectedNavErrors = (m: string): boolean => /status of (403|422)/.test(m);
    expect(consoleErrors.filter((m) => !expectedNavErrors(m))).toEqual([]);
  });
});
