import { expect, type Page } from '@playwright/test';
import pg from 'pg';
import { hashPassword } from '../../server/modules/auth/password.js';

/** S2-b / S3-c 审批 e2e 共享夹具：用户种子/清理、登录登出、表单填充、响应式/热区/干净 HTML 断言。 */

export const E2E_PASSWORD = 'E2e#Approve2026!';
export const ENG = { id: 'USR-E2E-ENG', username: 'e2e_engineer', role: 'engineer' };
export const ADM = { id: 'USR-E2E-ADM', username: 'e2e_admin', role: 'admin' };
export const VIEW = { id: 'USR-E2E-VIEW', username: 'e2e_viewer', role: 'viewer' };
export const IDS = [ENG.id, ADM.id, VIEW.id];
export const TITLE = 'E2E 影像科 DR 球管增配';
// 两套 e2e 文件可并行：approvals.spec.ts 用上面 3 个账号，approvals-six-types.spec.ts 用 SIX_IDS（清理互不干扰）
export const SIX_ENG = { id: 'USR-E2E-SIXENG', username: 'e2e_six_engineer', role: 'engineer' };
export const SIX_ADM = { id: 'USR-E2E-SIXADM', username: 'e2e_six_admin', role: 'admin' };
export const SIX_VIEW = { id: 'USR-E2E-SIXVIEW', username: 'e2e_six_viewer', role: 'viewer' };
export const SIX_IDS = [SIX_ENG.id, SIX_ADM.id, SIX_VIEW.id];
export const SIX_PASSWORD = 'E2e#Approve2026!';

export async function cleanup(pool: pg.Pool): Promise<void> {
  await cleanupIds(pool, IDS);
}

export async function cleanupIds(pool: pg.Pool, ids: readonly string[]): Promise<void> {
  const appIds = 'SELECT id FROM approval_applications WHERE applicant_id = ANY($1::text[])';
  await pool.query(`DELETE FROM audit_logs WHERE actor_id = ANY($1::text[]) OR entity_id IN (${appIds})`, [ids]);
  await pool.query(`DELETE FROM outbox_events WHERE entity_id IN (${appIds})`, [ids]);
  await pool.query("DELETE FROM idempotency_keys WHERE command LIKE 'approvals.%'");
  await pool.query(`DELETE FROM approval_audit_logs WHERE application_id IN (${appIds})`, [ids]);
  await pool.query(`DELETE FROM approval_attachments WHERE application_id IN (${appIds})`, [ids]);
  // S3-c 6 类：先清两张关系型子表，再清 5 张新增分型明细表与采购明细表
  await pool.query(`DELETE FROM approval_part_replacement_quotations WHERE application_id IN (${appIds})`, [ids]);
  await pool.query(`DELETE FROM approval_overdue_filing_parts WHERE application_id IN (${appIds})`, [ids]);
  await pool.query(`DELETE FROM approval_part_replacement_details WHERE application_id IN (${appIds})`, [ids]);
  await pool.query(`DELETE FROM approval_scrap_disposal_details WHERE application_id IN (${appIds})`, [ids]);
  await pool.query(`DELETE FROM approval_loan_extension_details WHERE application_id IN (${appIds})`, [ids]);
  await pool.query(`DELETE FROM approval_overdue_filing_details WHERE application_id IN (${appIds})`, [ids]);
  await pool.query(`DELETE FROM approval_return_factory_repair_details WHERE application_id IN (${appIds})`, [ids]);
  await pool.query(`DELETE FROM approval_procurement_increase_details WHERE application_id IN (${appIds})`, [ids]);
  await pool.query('DELETE FROM approval_applications WHERE applicant_id = ANY($1::text[])', [ids]);
  await pool.query('DELETE FROM auth_sessions WHERE user_id = ANY($1::text[])', [ids]);
  await pool.query('DELETE FROM user_roles WHERE user_id = ANY($1::text[])', [ids]);
  await pool.query('DELETE FROM users WHERE id = ANY($1::text[])', [ids]);
}

async function seedUsers(pool: pg.Pool, ids: readonly string[], users: ReadonlyArray<{ id: string; username: string; role: string }>, password: string): Promise<void> {
  await cleanupIds(pool, ids);
  const hash = await hashPassword(password);
  for (const u of users) {
    await pool.query(
      'INSERT INTO users (id, username, display_name, password_hash, must_change_password, is_active) VALUES ($1, $2, $3, $4, false, true)',
      [u.id, u.username, u.username, hash],
    );
    await pool.query('INSERT INTO user_roles (user_id, role_code) VALUES ($1, $2)', [u.id, u.role]);
  }
}

export async function seed(pool: pg.Pool): Promise<void> {
  await seedUsers(pool, IDS, [ENG, ADM, VIEW], E2E_PASSWORD);
}

export async function seedSix(pool: pg.Pool): Promise<void> {
  await seedUsers(pool, SIX_IDS, [SIX_ENG, SIX_ADM, SIX_VIEW], SIX_PASSWORD);
}

export async function login(page: Page, username: string, password: string = E2E_PASSWORD): Promise<void> {
  await page.goto('/login');
  await page.fill('#username', username);
  await page.fill('#password', password);
  await Promise.all([page.waitForURL('/'), page.click('button[type="submit"]')]);
  await expect(page.locator('h1')).toHaveText('工作台');
}

export async function logout(page: Page): Promise<void> {
  await page.goto('/');
  await Promise.all([page.waitForURL('**/login'), page.click('form[action="/logout"] button[type="submit"]')]);
}

export async function fillNewForm(page: Page): Promise<void> {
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

export async function assertNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const m = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(m.scrollWidth, `${label}: 横向溢出 ${m.scrollWidth} > ${m.clientWidth}`).toBeLessThanOrEqual(m.clientWidth);
}

export async function assertTouchTargets(page: Page, label: string): Promise<void> {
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

export async function assertCleanHtml(page: Page, label: string): Promise<void> {
  const inlineScripts = await page.evaluate(() => [...document.querySelectorAll('script')].filter((s) => !s.getAttribute('src')).length);
  expect(inlineScripts, `${label}: 存在内联脚本`).toBe(0);
  const html = await page.content();
  expect(html, `${label}: 出现 hx-on`).not.toMatch(/hx-on[:a-z-]*\s*=/i);
  expect(html, `${label}: 出现 hx-vals="js:"`).not.toMatch(/hx-vals\s*=\s*["']js:/i);
  expect(html, `${label}: 出现内联 style`).not.toMatch(/\sstyle\s*=\s*"/i);
}
