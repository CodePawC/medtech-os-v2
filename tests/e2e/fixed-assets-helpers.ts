/**
 * P5 固定资产台账 e2e 共享夹具：账号种子/清理（USR-E2E-FA* 前缀）、登录登出、
 * 响应式/热区/干净 HTML/CSP/控制台断言（复用 projects-helpers 实现）。
 * 清理范围：本 spec 夹具用户创建的固定资产 7 表 + finance_fixed_assets / finance_depreciation_entries
 * （按 FK 顺序先子表后主表）+ 审计/outbox/幂等键 + 夹具用户。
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

export const E2E_PASSWORD = 'E2e#FixedAssets2026!';
export interface E2eUser {
  readonly id: string;
  readonly username: string;
  readonly role: string;
  readonly displayName: string;
}
export const ADM: E2eUser = { id: 'USR-E2E-FAADM', username: 'e2e_fa_admin', role: 'admin', displayName: 'E2E 固资管理员' };
export const ENG: E2eUser = { id: 'USR-E2E-FAENG', username: 'e2e_fa_engineer', role: 'engineer', displayName: 'E2E 固资工程师' };
export const VIEW: E2eUser = { id: 'USR-E2E-FAVIEW', username: 'e2e_fa_viewer', role: 'viewer', displayName: 'E2E 固资只读用户' };
export const IDS = [ADM.id, ENG.id, VIEW.id];

const ENTITY_IN = `'finance_fixed_asset','finance_fixed_asset_history','finance_depreciation_entry','finance_fixed_asset_change','finance_fixed_asset_inventory','finance_fixed_asset_inventory_item','finance_fixed_asset_import_batch','finance_fixed_asset_import_row','finance_fixed_asset_reconciliation'`;

export async function cleanup(pool: pg.Pool, ids: readonly string[] = IDS): Promise<void> {
  const q = async (sql: string, params: unknown[]): Promise<string[]> => (await pool.query<{ id: string }>(sql, params)).rows.map((r) => r.id);
  // 先按夹具用户/角色收集所有业务 ID（删除前），再按 FK 顺序清理（均为 RESTRICT/CASCADE 指向 users）
  const assetIds = await q('SELECT id FROM finance_fixed_assets WHERE created_by = ANY($1::text[])', [ids]);
  const changeIds = await q('SELECT id FROM finance_fixed_asset_changes WHERE requested_by = ANY($1::text[]) OR asset_id = ANY($2::text[])', [ids, assetIds]);
  const invIds = await q(
    'SELECT id FROM finance_fixed_asset_inventories WHERE started_by = ANY($1::text[]) OR id IN (SELECT inventory_id FROM finance_fixed_asset_inventory_items WHERE checked_by = ANY($1::text[]))',
    [ids],
  );
  const batchIds = await q('SELECT id FROM finance_fixed_asset_import_batches WHERE created_by = ANY($1::text[])', [ids]);
  const recIds = await q('SELECT id FROM finance_fixed_asset_reconciliations WHERE created_by = ANY($1::text[])', [ids]);
  const allIds = [...ids, ...assetIds, ...changeIds, ...invIds, ...batchIds, ...recIds];
  await pool.query('DELETE FROM finance_fixed_asset_inventory_items WHERE inventory_id = ANY($1::text[]) OR asset_id = ANY($2::text[]) OR checked_by = ANY($3::text[])', [invIds, assetIds, ids]);
  await pool.query('DELETE FROM finance_fixed_asset_inventories WHERE id = ANY($1::text[]) OR started_by = ANY($2::text[]) OR completed_by = ANY($2::text[])', [invIds, ids]);
  await pool.query('DELETE FROM finance_fixed_asset_changes WHERE id = ANY($1::text[]) OR asset_id = ANY($2::text[]) OR target_asset_id = ANY($2::text[]) OR requested_by = ANY($3::text[]) OR decided_by = ANY($3::text[])', [changeIds, assetIds, ids]);
  await pool.query('DELETE FROM finance_fixed_asset_history WHERE asset_id = ANY($1::text[]) OR operator_id = ANY($2::text[])', [assetIds, ids]);
  await pool.query('DELETE FROM finance_fixed_asset_import_rows WHERE batch_id = ANY($1::text[]) OR matched_asset_id = ANY($2::text[]) OR created_asset_id = ANY($2::text[])', [batchIds, assetIds]);
  await pool.query('DELETE FROM finance_fixed_asset_import_batches WHERE id = ANY($1::text[]) OR created_by = ANY($2::text[])', [batchIds, ids]);
  await pool.query('DELETE FROM finance_fixed_asset_reconciliations WHERE id = ANY($1::text[]) OR created_by = ANY($2::text[]) OR closed_by = ANY($2::text[])', [recIds, ids]);
  await pool.query('DELETE FROM finance_depreciation_entries WHERE asset_id = ANY($1::text[]) OR created_by = ANY($2::text[])', [assetIds, ids]);
  await pool.query('DELETE FROM finance_fixed_assets WHERE id = ANY($1::text[]) OR created_by = ANY($2::text[])', [assetIds, ids]);
  await pool.query(
    `DELETE FROM audit_logs WHERE actor_id = ANY($1::text[]) OR entity IN (${ENTITY_IN}) OR entity_id = ANY($2::text[]) OR entity LIKE 'finance_fixed_asset%'`,
    [ids, allIds],
  );
  await pool.query(
    `DELETE FROM outbox_events WHERE entity IN (${ENTITY_IN}) OR entity_id = ANY($1::text[]) OR entity LIKE 'finance_fixed_asset%'`,
    [allIds],
  );
  await pool.query(`DELETE FROM idempotency_keys WHERE command LIKE 'fixed_asset.%' OR command LIKE 'finance.fixed_asset%' OR command LIKE 'finance.depreciation%'`);
  await pool.query('DELETE FROM auth_sessions WHERE user_id = ANY($1::text[])', [ids]);
  await pool.query('DELETE FROM user_roles WHERE user_id = ANY($1::text[])', [ids]);
  await pool.query('DELETE FROM users WHERE id = ANY($1::text[])', [ids]);
}

export async function seed(pool: pg.Pool, users: readonly E2eUser[] = [ADM, ENG, VIEW]): Promise<void> {
  await cleanup(pool, users.map((u) => u.id));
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
}

export async function logout(page: Page): Promise<void> {
  await page.goto('/');
  await Promise.all([page.waitForURL('**/login'), page.click('form[action="/logout"] button[type="submit"]')]);
}

/** 断言当前页无任何 POST 表单（viewer 或终态只读）。 */
export async function assertNoWriteForms(page: Page, label: string): Promise<void> {
  await expect(page.locator('main form[method="post"]'), label).toHaveCount(0);
}

/** 断言多个选择器在页面上均无匹配（只读角色无写控件）。 */
export async function expectNoMatches(page: Page, selectors: readonly string[], label: string): Promise<void> {
  for (const sel of selectors) await expect(page.locator(sel), `${label}: ${sel}`).toHaveCount(0);
}

/** 390 / 1366 视口逐页断言无横向溢出，390 同时断言触控热区 ≥44px（每页应返回 200）。 */
export async function assertResponsivePages(page: Page, urls: ReadonlyArray<readonly [string, string]>): Promise<void> {
  for (const width of [390, 1366]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [url, label] of urls) {
      const res = await page.goto(url);
      expect(res?.status(), `${label}: ${url}`).toBe(200);
      await assertNoHorizontalOverflow(page, `${label} ${width}px`);
      if (width === 390) await assertTouchTargets(page, `${label} 390px`);
    }
  }
  await page.setViewportSize({ width: 1366, height: 900 });
}
