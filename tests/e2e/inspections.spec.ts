/**
 * S5-a inspections e2e（门禁 9，现代 Chromium）：
 * 1) engineer 登录 → 工作台「巡检」入口 → /inspections 工作台 → 新建巡检计划（设备/周期/巡检项）→ 计划详情 → 生成巡检任务；
 * 2) 任务执行页（手机卡片化）：开始巡检 → 逐项选择结果（必检项不可不适用由服务端拒绝）→ 提交完成 → 只读；
 * 3) 登记风险待办 → 开始处理 → 登记整改 → admin 验证 → admin 关闭（风险待办闭环 + 流转日志 5 条）；
 * 4) viewer 只读：无新建入口；/inspections/tasks/new 与 /inspections/plans/new 403；风险详情无处理/验证/关闭表单；
 * 5) 360px / 390px 视口：工作台/任务列表/任务执行页/计划列表/风险列表无横向滚动，主要按钮/输入/下拉/文本域/单选框热区 ≥44px；
 * 6) 执行页 PDA 扫码输入框 inputmode="numeric" + autofocus；无内联脚本、无 hx-on、无 hx-vals="js:"、无内联 style，CSP 无 unsafe，控制台零错误；
 * 7) 测试前后清理夹具用户/巡检/风险/设备/审计/outbox/幂等键。
 */
import { test, expect, type Page } from '@playwright/test';
import pg from 'pg';
import { hashPassword } from '../../server/modules/auth/password.js';

const { Pool } = pg;

const E2E_PASSWORD = 'E2e#Insp2026!';
const ADM = { id: 'USR-E2E-INADM', username: 'e2e_in_admin', role: 'admin' };
const ENG = { id: 'USR-E2E-INENG', username: 'e2e_in_engineer', role: 'engineer' };
const VIEW = { id: 'USR-E2E-INVIEW', username: 'e2e_in_viewer', role: 'viewer' };
const IDS = [ADM.id, ENG.id, VIEW.id];
const ASSET_CODE = 'E2E-IN-EQ-0001';
const ASSET_NAME = 'E2E 巡检影像科 DR 主机';
const PLAN_NAME = 'E2E DR 主机月度巡检计划';
const TASK_TITLE = 'E2E DR 主机月度巡检任务';
const RISK_TITLE = 'E2E 球管温度异常偏高';

async function cleanup(pool: pg.Pool): Promise<void> {
  await pool.query('DELETE FROM inspection_risk_logs');
  await pool.query('DELETE FROM inspection_risks');
  await pool.query('DELETE FROM inspection_task_items');
  await pool.query('DELETE FROM inspection_tasks');
  await pool.query('DELETE FROM inspection_plan_items');
  await pool.query('DELETE FROM inspection_plans');
  await pool.query('DELETE FROM medical_equipment_history');
  await pool.query('DELETE FROM medical_equipment');
  await pool.query(
    `DELETE FROM audit_logs WHERE actor_id = ANY($1::text[]) OR entity IN ('inspection_plan', 'inspection_task', 'inspection_risk', 'equipment') OR entity_id LIKE 'IP-%' OR entity_id LIKE 'IT-%' OR entity_id LIKE 'IR-%'`,
    [IDS],
  );
  await pool.query(
    `DELETE FROM outbox_events WHERE entity IN ('inspection_plan', 'inspection_task', 'inspection_risk', 'equipment') OR entity_id LIKE 'IP-%' OR entity_id LIKE 'IT-%' OR entity_id LIKE 'IR-%'`,
  );
  await pool.query(`DELETE FROM idempotency_keys WHERE command LIKE 'inspections.%' OR command LIKE 'equipment.%'`);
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
    `INSERT INTO medical_equipment (id, asset_code, name, category_id, status, version) VALUES ($1, $2, $3, 'imaging', 'in_use', 1)`,
    ['EQ-E2E-IN0001', ASSET_CODE, ASSET_NAME],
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
    const nodes = document.querySelectorAll('main a.button, main button, main input:not([type="hidden"]), main select, main textarea, main label.ins-radio, nav.ins-subnav a');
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

test.describe('S5-a 移动巡检 + 风险待办（计划 → 任务执行 → 风险闭环；viewer 只读；360/390 响应式与热区）', () => {
  let pool: pg.Pool;

  test.beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL as string, max: 2 });
    await seed(pool);
  });

  test.afterAll(async () => {
    await cleanup(pool);
    await pool.end();
  });

  test('计划 → 任务执行（扫码/必检/完成）→ 风险登记 → 处理 → 整改 → admin 验证 → 关闭；viewer 只读；响应式/热区/CSP/控制台零错误', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    // ---- engineer：登录 → 首页巡检入口 → 工作台 ----
    await login(page, ENG.username);
    const homeRes = await page.goto('/');
    expect(homeRes?.status()).toBe(200);
    assertCsp(homeRes, '/');
    await expect(page.locator('nav.nav a[href="/inspections"]')).toBeVisible();
    await assertCleanHtml(page, '/');

    const wbRes = await page.goto('/inspections');
    expect(wbRes?.status()).toBe(200);
    assertCsp(wbRes, '/inspections');
    await expect(page.locator('h1')).toHaveText('巡检工作台');
    await expect(page.locator('main')).toContainText('我的待执行任务');
    await assertCleanHtml(page, '/inspections');

    // ---- 新建巡检计划 ----
    await page.goto('/inspections/plans/new');
    await expect(page.locator('h1')).toHaveText('新建巡检计划');
    await expect(page.locator('#n-equipmentId')).toContainText(ASSET_NAME);
    await page.fill('#n-name', PLAN_NAME);
    await page.selectOption('#n-frequency', 'monthly');
    await page.fill('#n-itemsText', '外观与附件完整\n电源与线缆正常\n运行状态正常');
    await page.fill('#n-description', 'E2E 月度巡检计划');
    await Promise.all([page.waitForURL(/\/inspections\/plans\/IP-/), page.click('button[type="submit"]')]);
    const planUrl = page.url();
    const planId = /\/inspections\/plans\/(IP-[A-Za-z0-9_-]+)/.exec(planUrl)?.[1] ?? '';
    expect(planId).not.toBe('');
    await expect(page.locator('h1')).toHaveText(PLAN_NAME);
    await expect(page.locator('main')).toContainText('版本 v1');
    await expect(page.locator('main')).toContainText('启用');
    await expect(page.locator('a.button', { hasText: '生成巡检任务' })).toBeVisible();
    await assertCleanHtml(page, '/inspections/plans/:id');

    // ---- 由计划生成巡检任务 ----
    await page.click('a.button:has-text("生成巡检任务")');
    await expect(page.locator('h1')).toHaveText('新建巡检任务');
    await expect(page.locator('#n-planId')).toHaveValue(planId);
    await expect(page.locator('#n-equipmentId')).toContainText(ASSET_NAME);
    await page.fill('#n-title', TASK_TITLE);
    await page.selectOption('#n-assigneeId', ENG.id);
    await page.fill('#n-dueAt', '2027-01-15T18:00');
    await Promise.all([page.waitForURL(/\/inspections\/tasks\/IT-/), page.click('button[type="submit"]')]);
    const taskUrl = page.url();
    const taskId = /\/inspections\/tasks\/(IT-[A-Za-z0-9_-]+)/.exec(taskUrl)?.[1] ?? '';
    expect(taskId).not.toBe('');
    await expect(page.locator('h1')).toHaveText(TASK_TITLE);
    await expect(page.locator('main')).toContainText('待执行');
    await expect(page.locator('main')).toContainText('版本 v1');
    await expect(page.locator('form[action="/inspections/tasks/' + taskId + '/start"]')).toBeVisible();
    await assertCleanHtml(page, '/inspections/tasks/:id');

    // ---- 开始巡检 → 执行页（手机卡片化 + PDA 扫码输入框）----
    await Promise.all([page.waitForURL(new RegExp(`/inspections/tasks/${taskId}$`)), page.click('button:has-text("开始巡检")')]);
    await expect(page.locator('main')).toContainText('执行中');
    await expect(page.locator('main')).toContainText('版本 v2');
    await expect(page.locator('#task-scan-code')).toHaveAttribute('inputmode', 'numeric');
    await expect(page.locator('#task-scan-code')).toHaveAttribute('autofocus', '');
    await expect(page.locator('#task-scan-code')).toHaveValue(ASSET_CODE);
    await expect(page.locator('form[action="/inspections/tasks/' + taskId + '/complete"]')).toBeVisible();
    // 必检项不可不适用（服务端拒绝）
    await page.check('input[name="result_1"][value="na"]');
    await page.check('input[name="result_2"][value="ok"]');
    await page.check('input[name="result_3"][value="ok"]');
    await page.fill('#task-summary', '外观检查');
    await Promise.all([page.waitForLoadState('domcontentloaded'), page.click('button:has-text("提交完成巡检")')]);
    await expect(page.locator('.form-error, [role="alert"]').first()).toContainText('必检项');
    // 422 错误页后重新进入执行页（状态仍为执行中），正常提交：全部正常
    await page.goto(taskUrl);
    await expect(page.locator('form[action="/inspections/tasks/' + taskId + '/complete"]')).toBeVisible();
    await page.check('input[name="result_1"][value="ok"]');
    await page.check('input[name="result_2"][value="ok"]');
    await page.check('input[name="result_3"][value="ok"]');
    await page.fill('#task-summary', '三项巡检全部正常');
    await Promise.all([page.waitForURL(new RegExp(`/inspections/tasks/${taskId}$`)), page.click('button:has-text("提交完成巡检")')]);
    await expect(page.locator('main')).toContainText('已完成');
    await expect(page.locator('main')).toContainText('版本 v3');
    await expect(page.locator('main')).toContainText('三项巡检全部正常');
    await expect(page.locator('form[action="/inspections/tasks/' + taskId + '/complete"]')).toHaveCount(0);
    await assertCleanHtml(page, '/inspections/tasks/:id (completed)');

    // ---- 360 / 390：工作台/任务列表/执行页/计划列表/计划详情/风险列表/风险登记无横向溢出、热区 ≥44px ----
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      for (const [path, label] of [
        ['/inspections', '巡检工作台'],
        ['/inspections/tasks', '巡检任务列表'],
        [taskUrl, '巡检任务详情'],
        ['/inspections/plans', '巡检计划列表'],
        [planUrl, '巡检计划详情'],
        ['/inspection-risks', '风险待办列表'],
        ['/inspection-risks/new', '登记风险待办'],
      ] as const) {
        await page.goto(path);
        await assertNoHorizontalOverflow(page, `${label} ${width}px`);
        await assertTouchTargets(page, `${label} ${width}px`);
      }
    }
    await page.setViewportSize({ width: 1280, height: 800 });

    // ---- 登记风险待办 ----
    await page.goto(`/inspection-risks/new?taskId=${taskId}&equipmentId=EQ-E2E-IN0001&title=${encodeURIComponent(RISK_TITLE)}`);
    await expect(page.locator('h1')).toHaveText('登记风险待办');
    await expect(page.locator('#n-equipmentId')).toContainText(ASSET_NAME);
    await page.fill('#n-title', RISK_TITLE);
    await page.fill('#n-description', '巡检发现球管表面温度超过阈值');
    await page.selectOption('#n-severity', 'high');
    await page.selectOption('#n-assigneeId', ENG.id);
    await page.fill('#n-dueAt', '2027-01-10T18:00');
    await Promise.all([page.waitForURL(/\/inspection-risks\/IR-/), page.click('button[type="submit"]')]);
    const riskUrl = page.url();
    const riskId = /\/inspection-risks\/(IR-[A-Za-z0-9_-]+)/.exec(riskUrl)?.[1] ?? '';
    expect(riskId).not.toBe('');
    await expect(page.locator('h1')).toHaveText(RISK_TITLE);
    await expect(page.locator('main')).toContainText('待处理');
    await expect(page.locator('main')).toContainText('版本 v1');
    await expect(page.locator('form[action="/inspection-risks/' + riskId + '/start"]')).toBeVisible();
    await expect(page.locator('form[action="/inspection-risks/' + riskId + '/verify"]')).toHaveCount(0);
    await assertCleanHtml(page, '/inspection-risks/:id');

    // engineer：开始处理 → 登记整改
    await Promise.all([page.waitForURL(new RegExp(`/inspection-risks/${riskId}$`)), page.click('button:has-text("开始处理")')]);
    await expect(page.locator('main')).toContainText('处理中');
    await expect(page.locator('main')).toContainText('版本 v2');
    await page.fill('#risk-rectify-note', '清理散热风道并更换温度传感器');
    await Promise.all([page.waitForURL(new RegExp(`/inspection-risks/${riskId}$`)), page.click('button:has-text("确认已整改")')]);
    await expect(page.locator('main')).toContainText('已整改');
    await expect(page.locator('main')).toContainText('版本 v3');
    await expect(page.locator('main')).toContainText('清理散热风道并更换温度传感器');
    // engineer 无 inspection:verify：无验证/关闭表单
    await expect(page.locator('form[action="/inspection-risks/' + riskId + '/verify"]')).toHaveCount(0);
    await expect(page.locator('form[action="/inspection-risks/' + riskId + '/close"]')).toHaveCount(0);
    await logout(page);

    // ---- admin：验证 → 关闭 ----
    await login(page, ADM.username);
    await page.goto(riskUrl);
    await expect(page.locator('form[action="/inspection-risks/' + riskId + '/verify"]')).toBeVisible();
    await page.fill('#risk-verify-note', '现场复核温度恢复正常');
    await Promise.all([page.waitForURL(new RegExp(`/inspection-risks/${riskId}$`)), page.click('button:has-text("验证通过")')]);
    await expect(page.locator('main')).toContainText('已验证');
    await expect(page.locator('main')).toContainText('版本 v4');
    await expect(page.locator('main')).toContainText('现场复核温度恢复正常');
    await page.fill('#risk-close-note', '整改闭环，关闭待办');
    await Promise.all([page.waitForURL(new RegExp(`/inspection-risks/${riskId}$`)), page.click('button:has-text("关闭风险待办")')]);
    await expect(page.locator('main')).toContainText('已关闭');
    await expect(page.locator('main')).toContainText('版本 v5');
    await expect(page.locator('main')).toContainText('流转日志（5）');
    await expect(page.locator('main')).toContainText('登记风险');
    await expect(page.locator('main')).toContainText('验证通过');
    for (const suffix of ['start', 'rectify', 'verify', 'close']) {
      await expect(page.locator('form[action="/inspection-risks/' + riskId + '/' + suffix + '"]')).toHaveCount(0);
    }
    await assertCleanHtml(page, '/inspection-risks/:id (closed)');
    // 列表卡片显示终态与超期标签
    await page.goto('/inspection-risks?status=closed');
    const card = page.locator(`article.ins-card:has(a[href="/inspection-risks/${riskId}"])`);
    await expect(card).toContainText(RISK_TITLE);
    await expect(card).toContainText('已关闭');
    await logout(page);

    // ---- viewer：只读 ----
    await login(page, VIEW.username);
    await page.goto('/inspections');
    await expect(page.locator('h1')).toHaveText('巡检工作台');
    await expect(page.locator('a[href="/inspections/tasks/new"]')).toHaveCount(0);
    await expect(page.locator('a[href="/inspections/plans/new"]')).toHaveCount(0);
    await expect(page.locator('a[href="/inspection-risks/new"]')).toHaveCount(0);
    const forbiddenTask = await page.goto('/inspections/tasks/new');
    expect(forbiddenTask?.status()).toBe(403);
    const forbiddenPlan = await page.goto('/inspections/plans/new');
    expect(forbiddenPlan?.status()).toBe(403);
    const forbiddenRisk = await page.goto('/inspection-risks/new');
    expect(forbiddenRisk?.status()).toBe(403);
    await page.goto(taskUrl);
    await expect(page.locator('h1')).toHaveText(TASK_TITLE);
    await expect(page.locator('main')).toContainText('已完成');
    await expect(page.locator('main')).toContainText('巡检任务已完成，只读。');
    for (const suffix of ['start', 'complete', 'cancel']) {
      await expect(page.locator('form[action="/inspections/tasks/' + taskId + '/' + suffix + '"]')).toHaveCount(0);
    }
    await page.goto(riskUrl);
    await expect(page.locator('h1')).toHaveText(RISK_TITLE);
    await expect(page.locator('main')).toContainText('已关闭');
    for (const suffix of ['start', 'rectify', 'verify', 'close']) {
      await expect(page.locator('form[action="/inspection-risks/' + riskId + '/' + suffix + '"]')).toHaveCount(0);
    }
    await page.goto(planUrl);
    await expect(page.locator('a.button', { hasText: '编辑计划' })).toHaveCount(0);
    await expect(page.locator('form[action="/inspections/plans/' + planId + '/status"]')).toHaveCount(0);
    await logout(page);

    // 预期内的 403（viewer 访问新建页）导航会触发浏览器资源错误日志，仅过滤该类；
    // 其余控制台错误与页面异常必须为 0。
    const expectedNavErrors = (m: string): boolean => /status of (403|422)/.test(m);
    expect(consoleErrors.filter((m) => !expectedNavErrors(m))).toEqual([]);
  });
});
