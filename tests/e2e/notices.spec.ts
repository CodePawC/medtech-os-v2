import { test, expect, type Page } from '@playwright/test';
import pg from 'pg';
import { hashPassword } from '../../server/modules/auth/password.js';

/**
 * S3-d 通知公告 e2e（门禁 9，现代 Chromium）：
 * 1) admin 登录 → 工作台显示通知公告入口与未读数 → /notices 列表 → 新建公告（保存草稿）→ 详情页（草稿：可编辑/发布）→ 发布公告；
 * 2) engineer 登录 → /notices 未读列表/未读徽标 → 详情页标记已读 → 未读数回落 → 列表已读 tab 可见；
 * 3) viewer 登录 → 列表无新建入口；/notices/new 403；详情页无编辑/发布/归档，仅可标记已读；
 * 4) admin 归档已发布公告 → 详情只读提示，无编辑/发布/归档/标记已读入口；/notices/:id/edit 422；
 * 5) 360px / 390px 视口：列表/新建/详情/编辑无横向滚动，主要按钮/输入/标签热区 ≥44px；
 * 6) 无内联脚本、无 hx-on、无 hx-vals="js:"、无内联 style，CSP 无 unsafe-inline/unsafe-eval，控制台零错误；
 * 7) 测试前后清理夹具用户/公告/已读记录/审计/outbox/幂等键。
 */

const { Pool } = pg;

const E2E_PASSWORD = 'E2e#Notice2026!';
const ADM = { id: 'USR-E2E-NTADM', username: 'e2e_nt_admin', role: 'admin' };
const ENG = { id: 'USR-E2E-NTENG', username: 'e2e_nt_engineer', role: 'engineer' };
const VIEW = { id: 'USR-E2E-NTVIEW', username: 'e2e_nt_viewer', role: 'viewer' };
const IDS = [ADM.id, ENG.id, VIEW.id];
const NOTICE_TITLE = 'E2E 关于影像科设备巡检安排的通知';
const NOTICE_TITLE_EDITED = 'E2E 关于影像科设备巡检安排的通知（修订）';

async function cleanup(pool: pg.Pool): Promise<void> {
  const noticeIds = 'SELECT id FROM notices WHERE created_by = ANY($1::text[])';
  await pool.query('DELETE FROM notice_reads WHERE notice_id IN (SELECT id FROM notices WHERE created_by = ANY($1::text[]))', [IDS]);
  await pool.query('DELETE FROM notices WHERE created_by = ANY($1::text[])', [IDS]);
  await pool.query(`DELETE FROM audit_logs WHERE actor_id = ANY($1::text[]) OR entity = 'notice' OR entity_id IN (${noticeIds})`, [IDS]);
  await pool.query(`DELETE FROM outbox_events WHERE entity = 'notice' OR entity_id IN (${noticeIds})`, [IDS]);
  await pool.query(`DELETE FROM idempotency_keys WHERE command LIKE 'notices.%'`);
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

test.describe('S3-d 通知公告（admin 新建草稿 → 发布；engineer 标记已读；viewer 只读；归档；360/390 响应式与热区）', () => {
  let pool: pg.Pool;

  test.beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL as string, max: 2 });
    await seed(pool);
  });

  test.afterAll(async () => {
    await cleanup(pool);
    await pool.end();
  });

  test('admin 新建 → 发布 → engineer 已读 → viewer 只读 → admin 归档；响应式/热区/CSP/控制台零错误', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    // ---- admin：登录 → 工作台显示通知公告入口 ----
    await login(page, ADM.username);
    const homeRes = await page.goto('/');
    expect(homeRes?.status()).toBe(200);
    assertCsp(homeRes, '/');
    await expect(page.locator('a[href="/notices"]').first()).toBeVisible();
    await assertCleanHtml(page, '/');

    // ---- 列表 ----
    const listRes = await page.goto('/notices');
    expect(listRes?.status()).toBe(200);
    assertCsp(listRes, '/notices');
    await expect(page.locator('h1')).toHaveText('通知公告');
    await expect(page.locator('a.button[href="/notices/new"]')).toBeVisible();
    await expect(page.locator('nav.tabs a.tab')).toHaveCount(3);
    await expect(page.locator('nav.tabs a.tab[href="/notices?readState=unread"]')).toContainText('未读（');
    await assertCleanHtml(page, '/notices');

    // ---- 新建公告（保存草稿） ----
    await page.click('a.button[href="/notices/new"]');
    await expect(page.locator('h1')).toHaveText('新建公告');
    await assertCleanHtml(page, '/notices/new');
    await page.fill('#n-title', NOTICE_TITLE);
    await page.selectOption('#n-category', 'announcement');
    await page.selectOption('#n-level', 'important');
    await page.selectOption('#n-isPinned', 'true');
    await page.fill('#n-publishAt', '2027-02-01T09:00');
    await page.fill('#n-expireAt', '2027-03-01T09:00');
    await page.fill('#n-content', '第一行：巡检时间安排。\n第二行：请各科室提前做好准备。');
    await Promise.all([page.waitForURL(/\/notices\/NT-/), page.click('button[type="submit"]')]);

    const detailUrl = page.url();
    const noticeId = /\/notices\/(NT-[A-Za-z0-9_-]+)/.exec(detailUrl)?.[1] ?? '';
    expect(noticeId).not.toBe('');
    await expect(page.locator('h1')).toHaveText(NOTICE_TITLE);
    await expect(page.locator('main')).toContainText('草稿');
    await expect(page.locator('main')).toContainText('版本 v1');
    await expect(page.locator('a.button', { hasText: '编辑公告' })).toBeVisible();
    await expect(page.locator('button', { hasText: '发布公告' })).toBeVisible();
    await expect(page.locator('button', { hasText: '归档公告' })).toHaveCount(0);
    await expect(page.locator('button', { hasText: '标记已读' })).toHaveCount(0);
    await assertCleanHtml(page, '/notices/:id');

    // ---- 编辑草稿 → 保存（版本 v2）→ 再改回标题（版本 v3） ----
    await page.click('a.button:has-text("编辑公告")');
    await expect(page.locator('h1')).toContainText('编辑公告：');
    await expect(page.locator('input[name="expectedVersion"]')).toHaveValue('1');
    await expect(page.locator('#n-title')).toHaveValue(NOTICE_TITLE);
    await assertCleanHtml(page, '/notices/:id/edit');
    await page.fill('#n-title', NOTICE_TITLE_EDITED);
    await page.fill('#n-content', '第一行：巡检时间安排。\n第二行：请各科室提前做好准备（修订版）。');
    await Promise.all([page.waitForURL(new RegExp(`/notices/${noticeId}$`)), page.click('button[type="submit"]')]);
    await expect(page.locator('h1')).toHaveText(NOTICE_TITLE_EDITED);
    await expect(page.locator('main')).toContainText('版本 v2');

    // ---- 发布公告（版本 v3） ----
    await Promise.all([page.waitForURL(new RegExp(`/notices/${noticeId}$`)), page.click('button:has-text("发布公告")')]);
    await expect(page.locator('main')).toContainText('已发布');
    await expect(page.locator('main')).toContainText('版本 v3');
    await expect(page.locator('button', { hasText: '发布公告' })).toHaveCount(0);
    await expect(page.locator('button', { hasText: '归档公告' })).toBeVisible();
    await expect(page.locator('button', { hasText: '标记已读' })).toBeVisible();

    // ---- 360 / 390：列表/新建/详情/编辑无横向溢出、热区 ≥44px ----
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/notices');
      await assertNoHorizontalOverflow(page, `公告列表 ${width}px`);
      await assertTouchTargets(page, `公告列表 ${width}px`);
      await page.goto('/notices/new');
      await assertNoHorizontalOverflow(page, `新建公告 ${width}px`);
      await assertTouchTargets(page, `新建公告 ${width}px`);
      await page.goto(detailUrl);
      await assertNoHorizontalOverflow(page, `公告详情 ${width}px`);
      await assertTouchTargets(page, `公告详情 ${width}px`);
      await page.goto(`${detailUrl}/edit`);
      await assertNoHorizontalOverflow(page, `编辑公告 ${width}px`);
      await assertTouchTargets(page, `编辑公告 ${width}px`);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await logout(page);

    // ---- engineer：未读列表 → 详情 → 标记已读 → 未读数回落 ----
    await login(page, ENG.username);
    await page.goto('/');
    await expect(page.locator('section[aria-labelledby="notices-title"]')).toContainText('未读公告 1 条');
    const engList = await page.goto('/notices?readState=unread');
    expect(engList?.status()).toBe(200);
    await expect(page.locator('a.button[href="/notices/new"]')).toHaveCount(0);
    const card = page.locator(`article.notice-card:has(a[href="/notices/${noticeId}"])`);
    await expect(card).toBeVisible();
    await expect(card).toContainText(NOTICE_TITLE_EDITED);
    await expect(card).toContainText('置顶');
    await expect(card).toContainText('未读');
    await card.locator(`a.notice-title-link[href="/notices/${noticeId}"]`).click();
    await expect(page.locator('h1')).toHaveText(NOTICE_TITLE_EDITED);
    await expect(page.locator('main')).toContainText('第一行：巡检时间安排。');
    await expect(page.locator('a.button', { hasText: '编辑公告' })).toHaveCount(0);
    await expect(page.locator('button', { hasText: '发布公告' })).toHaveCount(0);
    await expect(page.locator('button', { hasText: '归档公告' })).toHaveCount(0);
    await expect(page.locator('button', { hasText: '标记已读' })).toBeVisible();
    await assertCleanHtml(page, '/notices/:id (engineer)');
    await Promise.all([page.waitForURL(new RegExp(`/notices/${noticeId}$`)), page.click('button:has-text("标记已读")')]);
    await expect(page.locator('main')).toContainText('已读');
    await expect(page.locator('button', { hasText: '标记已读' })).toHaveCount(0);
    await page.goto('/notices?readState=read');
    await expect(page.locator(`article.notice-card:has(a[href="/notices/${noticeId}"])`)).toContainText('已读');
    await page.goto('/notices?readState=unread');
    await expect(page.locator(`article.notice-card:has(a[href="/notices/${noticeId}"])`)).toHaveCount(0);
    await page.goto('/');
    await expect(page.locator('section[aria-labelledby="notices-title"]')).toContainText('暂无未读公告');
    await logout(page);

    // ---- viewer：无新建入口；/notices/new 403；只读可标记已读 ----
    await login(page, VIEW.username);
    await page.goto('/notices');
    await expect(page.locator('a.button[href="/notices/new"]')).toHaveCount(0);
    const forbidden = await page.goto('/notices/new');
    expect(forbidden?.status()).toBe(403);
    await page.goto(detailUrl);
    await expect(page.locator('button', { hasText: '标记已读' })).toBeVisible();
    await expect(page.locator('a.button', { hasText: '编辑公告' })).toHaveCount(0);
    await Promise.all([page.waitForURL(new RegExp(`/notices/${noticeId}$`)), page.click('button:has-text("标记已读")')]);
    await expect(page.locator('button', { hasText: '标记已读' })).toHaveCount(0);
    await logout(page);

    // ---- admin：归档 → 只读；编辑页 422 ----
    await login(page, ADM.username);
    await page.goto(detailUrl);
    await Promise.all([page.waitForURL(new RegExp(`/notices/${noticeId}$`)), page.click('button:has-text("归档公告")')]);
    await expect(page.locator('main')).toContainText('已归档');
    await expect(page.locator('main')).toContainText('公告已归档，内容只读');
    await expect(page.locator('a.button', { hasText: '编辑公告' })).toHaveCount(0);
    await expect(page.locator('button', { hasText: '发布公告' })).toHaveCount(0);
    await expect(page.locator('button', { hasText: '归档公告' })).toHaveCount(0);
    await expect(page.locator('button', { hasText: '标记已读' })).toHaveCount(0);
    const editArchived = await page.goto(`${detailUrl}/edit`);
    expect(editArchived?.status()).toBe(422);
    // 列表筛选（已读/未读 tab 仍可用；归档后不再出现在未读 tab）
    await page.goto('/notices?readState=unread');
    await expect(page.locator(`article.notice-card:has(a[href="/notices/${noticeId}"])`)).toHaveCount(0);

    // 预期内的 403（viewer 访问 /notices/new）/ 422（已归档编辑页）导航会触发浏览器资源错误日志，仅过滤这两类；
    // 其余控制台错误与页面异常必须为 0。
    const expectedNavErrors = (m: string): boolean => /status of (403|422)/.test(m);
    expect(consoleErrors.filter((m) => !expectedNavErrors(m))).toEqual([]);
  });
});
