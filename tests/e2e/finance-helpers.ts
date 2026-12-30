/**
 * S5-b finance e2e 共享夹具：用户种子/清理、登录登出、响应式/热区/干净 HTML/CSP 断言（复用 projects-helpers 实现）。
 * 供 finance.spec.ts 使用；账号前缀 USR-E2E-FIN* 与其它 spec 隔离，beforeAll 清理 + afterAll 清理。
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

export const E2E_PASSWORD = 'E2e#Finance2026!';
export const ADM = { id: 'USR-E2E-FINADM', username: 'e2e_fin_admin', role: 'admin' };
export const ENG = { id: 'USR-E2E-FINENG', username: 'e2e_fin_engineer', role: 'engineer' };
export const VIEW = { id: 'USR-E2E-FINVIEW', username: 'e2e_fin_viewer', role: 'viewer' };
export const AUD = { id: 'USR-E2E-FINAUD', username: 'e2e_fin_auditor', role: 'auditor' };
export const IDS = [ADM.id, ENG.id, VIEW.id, AUD.id];

export async function cleanup(pool: pg.Pool, ids: readonly string[] = IDS): Promise<void> {
  const contractIds = 'SELECT id FROM finance_contracts WHERE created_by = ANY($1::text[])';
  const assetIds = 'SELECT id FROM finance_fixed_assets WHERE created_by = ANY($1::text[])';
  const budgetIds = 'SELECT id FROM finance_budgets WHERE created_by = ANY($1::text[])';
  await pool.query('DELETE FROM finance_depreciation_entries WHERE asset_id IN (SELECT id FROM finance_fixed_assets WHERE created_by = ANY($1::text[]))', [ids]);
  await pool.query('DELETE FROM finance_contract_changes WHERE contract_id IN (SELECT id FROM finance_contracts WHERE created_by = ANY($1::text[]))', [ids]);
  await pool.query('DELETE FROM finance_invoices WHERE created_by = ANY($1::text[]) OR contract_id IN (SELECT id FROM finance_contracts WHERE created_by = ANY($1::text[]))', [ids]);
  await pool.query('DELETE FROM finance_contracts WHERE created_by = ANY($1::text[])', [ids]);
  await pool.query('DELETE FROM finance_fixed_assets WHERE created_by = ANY($1::text[])', [ids]);
  await pool.query('DELETE FROM finance_budgets WHERE created_by = ANY($1::text[])', [ids]);
  await pool.query(
    `DELETE FROM audit_logs WHERE actor_id = ANY($1::text[]) OR entity_id = ANY($1::text[]) OR entity_id IN (${contractIds}) OR entity_id IN (${assetIds}) OR entity_id IN (${budgetIds}) OR entity IN ('finance_contract','finance_contract_change','finance_invoice','finance_budget','finance_fixed_asset','finance_depreciation_entry')`,
    [ids],
  );
  await pool.query(
    `DELETE FROM outbox_events WHERE entity_id = ANY($1::text[]) OR entity_id IN (${contractIds}) OR entity_id IN (${assetIds}) OR entity_id IN (${budgetIds}) OR entity IN ('finance_contract','finance_contract_change','finance_invoice','finance_budget','finance_fixed_asset','finance_depreciation_entry')`,
    [ids],
  );
  await pool.query(`DELETE FROM idempotency_keys WHERE command LIKE 'finance.%'`);
  await pool.query('DELETE FROM auth_sessions WHERE user_id = ANY($1::text[])', [ids]);
  await pool.query('DELETE FROM user_roles WHERE user_id = ANY($1::text[])', [ids]);
  await pool.query('DELETE FROM users WHERE id = ANY($1::text[])', [ids]);
}

export async function seed(pool: pg.Pool, users: readonly { id: string; username: string; role: string }[] = [ADM, ENG, VIEW, AUD]): Promise<void> {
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
}

export async function logout(page: Page): Promise<void> {
  await page.goto('/');
  await Promise.all([page.waitForURL('**/login'), page.click('form[action="/logout"] button[type="submit"]')]);
}
