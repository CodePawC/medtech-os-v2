/**
 * S5-b projects e2e 共享夹具：用户种子/清理、登录登出、响应式/热区/干净 HTML/CSP 断言。
 * 供 projects.spec.ts（项目台账/里程碑/周报/状态流转/重点项目监控）与 tenders.spec.ts（招标全链 + 定标）复用。
 * 两文件使用同一套 e2e_* 账号但 Playwright 默认串行（fullyParallel=false），beforeAll 清理 + afterAll 清理互不干扰。
 */
import { expect, type Page } from '@playwright/test';
import pg from 'pg';
import { hashPassword } from '../../server/modules/auth/password.js';

export const E2E_PASSWORD = 'E2e#Project2026!';
export const ADM = { id: 'USR-E2E-PRJADM', username: 'e2e_prj_admin', role: 'admin' };
export const ENG = { id: 'USR-E2E-PRJENG', username: 'e2e_prj_engineer', role: 'engineer' };
export const VIEW = { id: 'USR-E2E-PRJVIEW', username: 'e2e_prj_viewer', role: 'viewer' };
export const IDS = [ADM.id, ENG.id, VIEW.id];
// tenders.spec.ts 使用独立账号（同 approvals-helpers 的两套账号思路），避免两文件账号重叠导致清理互扰
export const TADM = { id: 'USR-E2E-TNDADM', username: 'e2e_tnd_admin', role: 'admin' };
export const TENG = { id: 'USR-E2E-TNDENG', username: 'e2e_tnd_engineer', role: 'engineer' };
export const TVIEW = { id: 'USR-E2E-TNDVIEW', username: 'e2e_tnd_viewer', role: 'viewer' };
export const TIDS = [TADM.id, TENG.id, TVIEW.id];

export async function cleanup(pool: pg.Pool, ids: readonly string[] = IDS): Promise<void> {
  const projectIds = 'SELECT id FROM projects WHERE created_by = ANY($1::text[])';
  const tenderIds = 'SELECT id FROM tenders WHERE created_by = ANY($1::text[])';
  await pool.query('DELETE FROM tender_bidders WHERE tender_id IN (SELECT id FROM tenders WHERE created_by = ANY($1::text[]))', [ids]);
  await pool.query('DELETE FROM tenders WHERE created_by = ANY($1::text[])', [ids]);
  await pool.query('DELETE FROM project_weekly_reports WHERE project_id IN (SELECT id FROM projects WHERE created_by = ANY($1::text[]))', [ids]);
  await pool.query('DELETE FROM project_milestones WHERE project_id IN (SELECT id FROM projects WHERE created_by = ANY($1::text[]))', [ids]);
  await pool.query('DELETE FROM projects WHERE created_by = ANY($1::text[])', [ids]);
  await pool.query(
    `DELETE FROM audit_logs WHERE actor_id = ANY($1::text[]) OR entity IN ('project', 'project_milestone', 'project_weekly_report', 'tender', 'tender_bidder') OR entity_id IN (${projectIds}) OR entity_id IN (${tenderIds})`,
    [ids],
  );
  await pool.query(
    `DELETE FROM outbox_events WHERE entity IN ('project', 'project_milestone', 'project_weekly_report', 'tender', 'tender_bidder') OR entity_id IN (${projectIds}) OR entity_id IN (${tenderIds})`,
    [ids],
  );
  await pool.query(`DELETE FROM idempotency_keys WHERE command LIKE 'projects.%' OR command LIKE 'tenders.%'`);
  await pool.query('DELETE FROM auth_sessions WHERE user_id = ANY($1::text[])', [ids]);
  await pool.query('DELETE FROM user_roles WHERE user_id = ANY($1::text[])', [ids]);
  await pool.query('DELETE FROM users WHERE id = ANY($1::text[])', [ids]);
}

export async function seed(pool: pg.Pool, users: readonly { id: string; username: string; role: string }[] = [ADM, ENG, VIEW]): Promise<void> {
  await cleanup(pool, users.map((u) => u.id));
  const hash = await hashPassword(E2E_PASSWORD);
  for (const u of users) {
    await pool.query(
      'INSERT INTO users (id, username, display_name, password_hash, must_change_password, is_active) VALUES ($1, $2, $3, $4, false, true)',
      [u.id, u.username, u.username, hash],
    );
    await pool.query('INSERT INTO user_roles (user_id, role_code) VALUES ($1, $2)', [u.id, u.role]);
  }
}

export async function login(page: Page, username: string): Promise<void> {
  await page.goto('/login');
  await page.fill('#username', username);
  await page.fill('#password', E2E_PASSWORD);
  await Promise.all([page.waitForURL('/'), page.click('button[type="submit"]')]);
  await expect(page.locator('h1')).toHaveText('工作台');
}

export async function logout(page: Page): Promise<void> {
  await page.goto('/');
  await Promise.all([page.waitForURL('**/login'), page.click('form[action="/logout"] button[type="submit"]')]);
}

export async function assertNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const m = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(m.scrollWidth, `${label}: 横向溢出 ${m.scrollWidth} > ${m.clientWidth}`).toBeLessThanOrEqual(m.clientWidth);
}

export async function assertTouchTargets(page: Page, label: string): Promise<void> {
  const small = await page.evaluate(() => {
    const nodes = document.querySelectorAll('main a.button, main button, main input:not([type="hidden"]), main select, main textarea, nav.tabs a.tab, details.edit-details > summary');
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

export async function assertCleanHtml(page: Page, label: string): Promise<void> {
  const inlineScripts = await page.evaluate(() => [...document.querySelectorAll('script')].filter((s) => !s.getAttribute('src')).length);
  expect(inlineScripts, `${label}: 存在内联脚本`).toBe(0);
  const html = await page.content();
  expect(html, `${label}: 出现 hx-on`).not.toMatch(/hx-on[:a-z-]*\s*=/i);
  expect(html, `${label}: 出现 hx-vals="js:"`).not.toMatch(/hx-vals\s*=\s*["']js:/i);
  expect(html, `${label}: 出现内联 style`).not.toMatch(/\sstyle\s*=\s*"/i);
}

export function assertCsp(res: { headers(): Record<string, string> } | null, label: string): void {
  const csp = res?.headers()['content-security-policy'] ?? '';
  expect(csp, `${label}: 缺少 CSP`).toContain("script-src 'self'");
  expect(csp, `${label}: CSP 不得含 unsafe`).not.toMatch(/unsafe-inline|unsafe-eval/);
}

/** 收集页面 console error / pageerror；返回过滤函数（仅排除预期内的 403/422 导航错误）。 */
export function trackConsoleErrors(page: Page): { errors: string[]; unexpected: () => string[] } {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));
  return { errors, unexpected: () => errors.filter((m) => !/status of (403|422)/.test(m)) };
}
