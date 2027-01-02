/**
 * P4 终端台账（terminal-devices-ledger）e2e 共享夹具：
 * - 用户/科室/员工/供应商种子与清理（账号前缀 USR-E2E-TM*、e2e_tm_*；科室 DEP-E2E-TM-001 / 员工 STF-E2E-TM-001 / 供应商 SUP-E2E-TM-001）；
 * - 登录登出（复用 finance-helpers 写法）、响应式/热区/干净 HTML/CSP/控制台错误断言（复用 projects-helpers 实现）；
 * - 清理顺序遵循 FK：terminal_inventory_items → terminal_inventories → terminal_changes → terminal_devices_history →
 *   terminal_devices → terminal_intake_batches → staff → suppliers → departments → audit/outbox/idempotency → auth_sessions/user_roles/users。
 */
import { readFile } from 'node:fs/promises';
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

export const E2E_PASSWORD = 'E2e#Terminals2026!';
export interface E2eUser {
  readonly id: string;
  readonly username: string;
  readonly role: string;
  readonly displayName: string;
}
export const ADM: E2eUser = { id: 'USR-E2E-TMADM', username: 'e2e_tm_admin', role: 'admin', displayName: 'E2E 终端管理员' };
export const ENG: E2eUser = { id: 'USR-E2E-TMENG', username: 'e2e_tm_engineer', role: 'engineer', displayName: 'E2E 终端工程师' };
export const VIEW: E2eUser = { id: 'USR-E2E-TMVIEW', username: 'e2e_tm_viewer', role: 'viewer', displayName: 'E2E 终端只读用户' };
export const IDS = [ADM.id, ENG.id, VIEW.id];

export const DEPT_ID = 'DEP-E2E-TM-001';
export const DEPT_CODE = 'E2E_TM_DEPT';
export const DEPT_NAME = 'E2E 终端设备科';
export const DEPT2_ID = 'DEP-E2E-TM-002';
export const DEPT2_CODE = 'E2E_TM_DEPT2';
export const DEPT2_NAME = 'E2E 终端信息科';
export const STAFF_ID = 'STF-E2E-TM-001';
export const STAFF_NO = 'E2E_TM_STF1';
export const STAFF_NAME = 'E2E 终端责任人';
export const SUP_ID = 'SUP-E2E-TM-001';
export const SUP_CODE = 'E2E_TM_SUP';
export const SUP_NAME = 'E2E 终端设备供应商';
/** 夹具业务数据前缀（cleanup 兜底识别；与 terminals.spec.ts 的 assetCode/batchNo 常量一致）。 */
export const ASSET_PREFIX = 'E2E-TM-';
export const BATCH_PREFIX = 'E2E-TEB-';
export const INV_PREFIX = 'E2E 终端盘点单';

const ENTITY_IN = `'terminal_device','terminal_intake_batch','terminal_change','terminal_inventory'`;

export async function cleanup(pool: pg.Pool, ids: readonly string[] = IDS): Promise<void> {
  // 先收集测试产生的业务 ID（删除后子查询为空），再按 FK 顺序清理终端七表
  // 说明：terminal_devices.id 为随机 ID（TRM-<uuid>），无法由用户/批次反查，按夹具 asset_code 前缀兜底收集，保证清理可重复执行。
  const q = async (sql: string, params: unknown[]): Promise<string[]> => (await pool.query<{ id: string }>(sql, params)).rows.map((r) => r.id);
  const batchIds = await q('SELECT id FROM terminal_intake_batches WHERE created_by = ANY($1::text[]) OR batch_no LIKE $2', [ids, `${BATCH_PREFIX}%`]);
  const deviceIds = await q(
    `SELECT id FROM terminal_devices WHERE asset_code LIKE $3
        OR intake_batch_id = ANY($1::text[])
        OR id IN (SELECT device_id FROM terminal_changes WHERE requested_by = ANY($2::text[]))
        OR id IN (SELECT device_id FROM terminal_inventory_items WHERE inventory_id IN (SELECT id FROM terminal_inventories WHERE started_by = ANY($2::text[])))`,
    [batchIds, ids, `${ASSET_PREFIX}%`],
  );
  const changeIds = await q(
    'SELECT id FROM terminal_changes WHERE requested_by = ANY($1::text[]) OR device_id = ANY($2::text[])',
    [ids, deviceIds],
  );
  const inventoryIds = await q(
    'SELECT id FROM terminal_inventories WHERE started_by = ANY($1::text[]) OR completed_by = ANY($1::text[]) OR title LIKE $3 OR id IN (SELECT inventory_id FROM terminal_inventory_items WHERE device_id = ANY($2::text[]))',
    [ids, deviceIds, `${INV_PREFIX}%`],
  );
  const allIds = [...ids, ...batchIds, ...deviceIds, ...changeIds, ...inventoryIds];
  await pool.query('DELETE FROM terminal_inventory_items WHERE inventory_id = ANY($1::text[]) OR device_id = ANY($2::text[])', [inventoryIds, deviceIds]);
  await pool.query('DELETE FROM terminal_inventories WHERE id = ANY($1::text[])', [inventoryIds]);
  await pool.query('DELETE FROM terminal_changes WHERE id = ANY($1::text[])', [changeIds]);
  await pool.query('DELETE FROM terminal_devices_history WHERE terminal_device_id = ANY($1::text[]) OR operator_id = ANY($2::text[])', [deviceIds, ids]);
  await pool.query('DELETE FROM terminal_devices WHERE id = ANY($1::text[])', [deviceIds]);
  await pool.query('DELETE FROM terminal_intake_batches WHERE id = ANY($1::text[])', [batchIds]);
  await pool.query(
    `DELETE FROM audit_logs WHERE actor_id = ANY($1::text[]) OR entity IN (${ENTITY_IN}) OR entity_id = ANY($2::text[])`,
    [ids, allIds],
  );
  await pool.query(
    `DELETE FROM outbox_events WHERE entity IN (${ENTITY_IN}) OR entity_id = ANY($1::text[])`,
    [allIds],
  );
  await pool.query(`DELETE FROM idempotency_keys WHERE command LIKE 'terminal%'`);
  await pool.query('DELETE FROM auth_sessions WHERE user_id = ANY($1::text[])', [ids]);
  await pool.query('DELETE FROM user_roles WHERE user_id = ANY($1::text[])', [ids]);
  await pool.query('DELETE FROM staff WHERE id = $1 OR employee_no = $2', [STAFF_ID, STAFF_NO]);
  await pool.query('DELETE FROM suppliers WHERE id = $1 OR code = $2', [SUP_ID, SUP_CODE]);
  await pool.query('DELETE FROM departments WHERE id = ANY($1::text[]) OR code = ANY($2::text[])', [[DEPT_ID, DEPT2_ID], [DEPT_CODE, DEPT2_CODE]]);
  await pool.query('DELETE FROM users WHERE id = ANY($1::text[])', [ids]);
}

export async function seed(pool: pg.Pool, users: readonly E2eUser[] = [ADM, ENG, VIEW]): Promise<void> {
  await cleanup(pool, users.map((u) => u.id));
  await pool.query(
    `INSERT INTO departments (id, code, name, contact_name, sort_order, is_active) VALUES ($1, $2, $3, 'E2E 联系人', 900, true)`,
    [DEPT_ID, DEPT_CODE, DEPT_NAME],
  );
  await pool.query(
    `INSERT INTO departments (id, code, name, contact_name, sort_order, is_active) VALUES ($1, $2, $3, 'E2E 联系人', 901, true)`,
    [DEPT2_ID, DEPT2_CODE, DEPT2_NAME],
  );
  await pool.query(
    `INSERT INTO staff (id, employee_no, name, department_id, title, is_active) VALUES ($1, $2, $3, $4, '工程师', true)`,
    [STAFF_ID, STAFF_NO, STAFF_NAME, DEPT_ID],
  );
  await pool.query(
    `INSERT INTO suppliers (id, code, name, contact_name, email, is_active) VALUES ($1, $2, $3, 'E2E 供应商联系人', 'e2e-tm-supplier@example.com', true)`,
    [SUP_ID, SUP_CODE, SUP_NAME],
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

/** 页面状态徽标（.lead .badge）文本。 */
export function statusBadge(page: Page): ReturnType<Page['locator']> {
  return page.locator('.lead .badge');
}

/** 终端 CSV 导出 24 列表头（与 shared/csv 输出一致，带引号）。 */
export const TERMINALS_CSV_HEADER =
  '"资产编码","设备名称","设备分类","设备类型","使用科室","供应商","责任人","状态","主机名","IP 地址","MAC 地址","操作系统","规格","规格型号","序列号","生产厂家","存放位置","采购金额","采购日期","保修截止日期","入库批次号","备注","版本","更新时间"';

/** 列表合计条（与筛选同口径）+ CSV 导出（真实浏览器下载）：保留当前筛选参数，响应头与正文符合 shared/csv 契约。 */
export async function assertSummaryAndCsvExport(
  page: Page,
  codes: { readonly dev1: string; readonly bulkA: string; readonly bulkB: string },
): Promise<void> {
  // 当前库内 3 台：DEV1 5200.00 + 批量 3200.00 + 1500.50 = 9900.50
  const listSummaryRes = await page.goto('/terminals');
  expect(listSummaryRes?.status()).toBe(200);
  await expect(page.locator('[data-testid="terminals-summary"]')).toContainText('共 3 条 · 采购金额合计 ¥9900.50');
  await expect(page.locator('[data-testid="terminals-summary"]')).toContainText('非处置 3 台');
  await page.goto('/terminals?q=' + encodeURIComponent(codes.bulkA));
  await expect(page.locator('[data-testid="terminals-summary"]')).toContainText('共 1 条 · 采购金额合计 ¥3200.00');
  await expect(page.locator(`a[href="/api/v2/terminals/export?q=${encodeURIComponent(codes.bulkA)}"]`)).toBeVisible();

  const exportListRes = await page.goto('/terminals', { waitUntil: 'domcontentloaded' });
  expect(exportListRes?.status()).toBe(200);
  await expect(page.locator('a[href="/api/v2/terminals/export"]')).toHaveText('导出 CSV');
  await page.goto('/terminals?status=in_stock', { waitUntil: 'domcontentloaded' });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.click('a[href="/api/v2/terminals/export?status=in_stock"]'),
  ]);
  expect(download.suggestedFilename()).toMatch(/^terminals-\d{8}-\d{4}\.csv$/);
  const csv = await readFile(await download.path(), 'utf8');
  expect(csv.startsWith('\uFEFF')).toBe(true);
  expect(csv).toContain(TERMINALS_CSV_HEADER);
  expect(csv).toContain(codes.bulkA);
  expect(csv).toContain(codes.bulkB);
  expect(csv).not.toContain(codes.dev1);
  expect(csv).toContain('"3200.00"');
  expect(csv).toContain('"1500.50"');
  const exportRes = await page.request.get('/api/v2/terminals/export?status=in_stock');
  expect(exportRes.status()).toBe(200);
  expect(exportRes.headers()['content-type']).toBe('text/csv; charset=utf-8');
  expect(exportRes.headers()['content-disposition']).toContain('attachment');
  expect(exportRes.headers()['cache-control']).toBe('no-store');
  expect(exportRes.headers()['x-content-type-options']).toBe('nosniff');
}
