/**
 * P3 非医设备台账 e2e 共享夹具：账号种子/清理（USR-E2E-NME* 前缀）、登录登出、
 * 响应式/热区/干净 HTML/CSP/控制台断言（复用 projects-helpers 实现）。
 * 清理范围：非医 7 表全量（测试库内仅本 spec 写入，清理保持幂等）+ 本 spec 创建的基础档案 + 审计/outbox/幂等键 + 夹具用户。
 */
import type { Page } from '@playwright/test';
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

export const E2E_PASSWORD = 'E2e#NonMed2026!';
export const ADM = { id: 'USR-E2E-NMEADM', username: 'e2e_nme_admin', role: 'admin' };
export const ENG = { id: 'USR-E2E-NMEENG', username: 'e2e_nme_engineer', role: 'engineer' };
export const VIEW = { id: 'USR-E2E-NMEVIEW', username: 'e2e_nme_viewer', role: 'viewer' };
export const IDS = [ADM.id, ENG.id, VIEW.id];
export const SEED_CATEGORIES = `('imaging','life_support','lab','treatment','other','nm_hvac','nm_power','nm_elevator','nm_water','nm_office','nm_other','term_desktop','term_laptop','term_printer','term_pda','term_network','term_other')`;
export const DEPT_CODE = 'E2ENMEDEP';
export const DEPT_ID = 'DEP-E2E-NME-0001';
export const DEPT2_ID = 'DEP-E2E-NME-0002';
export const SUP_CODE = 'E2ENMESUP';
export const SUP_ID = 'SUP-E2E-NME-0001';
export const STAFF_NO = 'E2ENMESTF';
export const STAFF_ID = 'STF-E2E-NME-0001';
export const DEPT_NAME = 'E2E 非医后勤科';
export const DEPT2_CODE = 'E2ENMEDEP2';
export const DEPT2_NAME = 'E2E 非医总务科';

export async function cleanup(pool: pg.Pool, ids: readonly string[] = IDS): Promise<void> {
  // 非医 7 表：先子表后主表（对 departments/suppliers/staff/users 为 RESTRICT）
  await pool.query('DELETE FROM non_medical_equipment_inventory_items');
  await pool.query('DELETE FROM non_medical_equipment_inventories');
  await pool.query('DELETE FROM non_medical_equipment_changes');
  await pool.query('DELETE FROM non_medical_equipment_history');
  await pool.query('DELETE FROM non_medical_equipment');
  await pool.query('DELETE FROM non_medical_equipment_intake_batches');
  // 基础档案（仅本 spec 创建）
  await pool.query('DELETE FROM staff WHERE id = $1 OR employee_no = $2', [STAFF_ID, STAFF_NO]);
  await pool.query('DELETE FROM suppliers WHERE id = $1 OR code = $2', [SUP_ID, SUP_CODE]);
  await pool.query('DELETE FROM departments WHERE id = ANY($1::text[]) OR code IN ($2, $3)', [[DEPT_ID, DEPT2_ID], DEPT_CODE, DEPT2_CODE]);
  await pool.query(`DELETE FROM asset_categories WHERE id NOT IN ${SEED_CATEGORIES}`);
  await pool.query(
    `DELETE FROM audit_logs WHERE actor_id = ANY($1::text[]) OR entity LIKE 'non_medical_equipment%' OR entity IN ('department','staff','supplier')`,
    [ids],
  );
  await pool.query(
    `DELETE FROM outbox_events WHERE entity LIKE 'non_medical_equipment%' OR entity IN ('department','staff','supplier')`,
  );
  await pool.query(`DELETE FROM idempotency_keys WHERE command LIKE 'non_medical_equipment.%' OR command LIKE 'master.%'`);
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
  await pool.query('INSERT INTO departments (id, code, name) VALUES ($1, $2, $3), ($4, $5, $6)', [DEPT_ID, DEPT_CODE, DEPT_NAME, DEPT2_ID, DEPT2_CODE, DEPT2_NAME]);
  await pool.query('INSERT INTO suppliers (id, code, name) VALUES ($1, $2, $3)', [SUP_ID, SUP_CODE, 'E2E 非医供应商']);
  await pool.query('INSERT INTO staff (id, employee_no, name, department_id) VALUES ($1, $2, $3, $4)', [STAFF_ID, STAFF_NO, 'E2E 非医责任人', DEPT_ID]);
}

export async function login(page: Page, username: string): Promise<void> {
  await page.goto('/login');
  await page.fill('#username', username);
  await page.fill('#password', E2E_PASSWORD);
  await Promise.all([page.waitForURL('/'), page.click('button[type="submit"]')]);
}

export async function logout(page: Page): Promise<void> {
  await page.goto('/');
  await Promise.all([page.waitForURL('**/login'), page.click('form[action="/logout"] button[type="submit"]')]);
}

/** 读取页面上元素的文本内容列表（供列表断言）。 */
export async function cardTexts(page: Page, selector: string): Promise<string[]> {
  return page.locator(selector).allInnerTexts();
}
