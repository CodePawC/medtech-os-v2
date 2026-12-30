/**
 * S5 P1 repair-incentive e2e 共享夹具：用户/科室种子、清理、登录登出、响应式/热区/干净 HTML/CSP 断言（复用 projects-helpers 实现）。
 * 供 incentive.spec.ts 使用；账号前缀 USR-E2E-INC* / e2e_inc_*、科室 DEP-E2E-INC-001 与其它 spec 隔离；
 * beforeAll 清理 + afterAll 清理；清理顺序遵循 FK：ledger → redemptions → rewards → accounts → rules → staff → departments → users。
 */
import { expect, type Page } from '@playwright/test';
import pg from 'pg';
import { hashPassword } from '../../server/modules/auth/password.js';
import {
  assertNoHorizontalOverflow,
  assertTouchTargets,
  assertCleanHtml,
  assertCsp,
  trackConsoleErrors,
} from './projects-helpers.js';

export { assertNoHorizontalOverflow, assertTouchTargets, assertCleanHtml, assertCsp, trackConsoleErrors };

export const E2E_PASSWORD = 'E2e#Incentive2026!';
export interface E2eUser {
  readonly id: string;
  readonly username: string;
  readonly role: string;
  readonly displayName: string;
}
export const ADM: E2eUser = { id: 'USR-E2E-INC-ADM', username: 'e2e_inc_admin', role: 'admin', displayName: 'E2E 积分管理员' };
export const ENG: E2eUser = { id: 'USR-E2E-INC-ENG', username: 'e2e_inc_engineer', role: 'engineer', displayName: 'E2E 报修工程师' };
export const VIEW: E2eUser = { id: 'USR-E2E-INC-VIEW', username: 'e2e_inc_viewer', role: 'viewer', displayName: 'E2E 只读用户' };
export const AUD: E2eUser = { id: 'USR-E2E-INC-AUD', username: 'e2e_inc_auditor', role: 'auditor', displayName: 'E2E 审计员' };
export const IDS = [ADM.id, ENG.id, VIEW.id, AUD.id];
export const DEPT_ID = 'DEP-E2E-INC-001';
export const DEPT_CODE = 'E2E_INC_DEPT';
export const DEPT_NAME = 'E2E 报修积分设备科';
export const STAFF_ID = 'STF-E2E-INC-001';
export const STAFF_NO = ENG.username;

export async function cleanup(pool: pg.Pool, ids: readonly string[] = IDS): Promise<void> {
  // 先收集测试产生的业务 ID（删除后子查询将为空），再按 FK 顺序清理激励五表
  const q = async (sql: string, params: unknown[]): Promise<string[]> => (await pool.query<{ id: string }>(sql, params)).rows.map((r) => r.id);
  const ruleIds = await q('SELECT id FROM incentive_point_rules WHERE created_by = ANY($1::text[]) OR updated_by = ANY($1::text[])', [ids]);
  const rewardIds = await q('SELECT id FROM incentive_rewards WHERE created_by = ANY($1::text[]) OR updated_by = ANY($1::text[])', [ids]);
  const redemptionIds = await q('SELECT id FROM incentive_redemptions WHERE user_id = ANY($1::text[]) OR reward_id = ANY($2::text[])', [ids, rewardIds]);
  const ledgerIds = await q(
    'SELECT id FROM incentive_ledger WHERE user_id = ANY($1::text[]) OR operator_id = ANY($1::text[]) OR rule_id = ANY($2::text[]) OR redemption_id = ANY($3::text[])',
    [ids, ruleIds, redemptionIds],
  );
  const allIds = [...ids, ...ruleIds, ...rewardIds, ...redemptionIds, ...ledgerIds];
  const entityIn = `'incentive_point_rule','incentive_account','incentive_reward','incentive_redemption','incentive_ledger'`;
  await pool.query('DELETE FROM incentive_ledger WHERE user_id = ANY($1::text[]) OR operator_id = ANY($1::text[]) OR rule_id = ANY($2::text[]) OR redemption_id = ANY($3::text[]) OR id = ANY($4::text[])', [ids, ruleIds, redemptionIds, ledgerIds]);
  await pool.query('DELETE FROM incentive_redemptions WHERE user_id = ANY($1::text[]) OR reward_id = ANY($2::text[]) OR id = ANY($3::text[])', [ids, rewardIds, redemptionIds]);
  await pool.query('DELETE FROM incentive_rewards WHERE id = ANY($1::text[])', [rewardIds]);
  await pool.query('DELETE FROM incentive_accounts WHERE user_id = ANY($1::text[])', [ids]);
  await pool.query('DELETE FROM incentive_point_rules WHERE id = ANY($1::text[])', [ruleIds]);
  await pool.query(`DELETE FROM audit_logs WHERE actor_id = ANY($1::text[]) OR entity IN (${entityIn}) OR entity_id = ANY($2::text[])`, [ids, allIds]);
  await pool.query(`DELETE FROM outbox_events WHERE entity IN (${entityIn}) OR entity_id = ANY($1::text[])`, [allIds]);
  await pool.query(`DELETE FROM idempotency_keys WHERE command LIKE 'incentive.%'`);
  await pool.query('DELETE FROM auth_sessions WHERE user_id = ANY($1::text[])', [ids]);
  await pool.query('DELETE FROM user_roles WHERE user_id = ANY($1::text[])', [ids]);
  await pool.query('DELETE FROM staff WHERE id = $1 OR employee_no = $2', [STAFF_ID, STAFF_NO]);
  await pool.query('DELETE FROM departments WHERE id = $1 OR code = $2', [DEPT_ID, DEPT_CODE]);
  await pool.query('DELETE FROM users WHERE id = ANY($1::text[])', [ids]);
}

export async function seed(pool: pg.Pool, users: readonly E2eUser[] = [ADM, ENG, VIEW, AUD]): Promise<void> {
  await cleanup(pool, users.map((u) => u.id));
  // 科室 + 在职人员（engineer 通过 users.username = staff.employee_no 归属科室，用于榜单科室维度与兑换单科室字段）
  await pool.query(
    `INSERT INTO departments (id, code, name, contact_name, sort_order, is_active) VALUES ($1, $2, $3, 'E2E 联系人', 900, true)`,
    [DEPT_ID, DEPT_CODE, DEPT_NAME],
  );
  await pool.query(
    `INSERT INTO staff (id, employee_no, name, department_id, title, is_active) VALUES ($1, $2, 'E2E 报修工程师', $3, '工程师', true)`,
    [STAFF_ID, STAFF_NO, DEPT_ID],
  );
  const hash = await hashPassword(E2E_PASSWORD);
  for (const u of users) {
    await pool.query(
      'INSERT INTO users (id, username, display_name, password_hash, must_change_password, is_active) VALUES ($1, $2, $3, $4, false, true)',
      [u.id, u.username, u.displayName, hash],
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
