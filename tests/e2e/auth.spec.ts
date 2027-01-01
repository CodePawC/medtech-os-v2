import { test, expect } from '@playwright/test';
import pg from 'pg';

/**
 * S2 认证主路径 e2e（门禁 9，现代 Chromium）：
 * 1) /login 用默认管理员（admin / Medtech#Init2026）登录 → 会话 Cookie 属性 HttpOnly; Secure; SameSite=Lax；
 * 2) 首次登录被重定向到 /change-password（must_change_password）；确认密码不一致报错；成功改密后会话轮换并回到首页；
 * 3) 首页展示已登录用户；登出后 Cookie 清除、旧会话 token 立即失效（/api/v2/auth/me 401）；
 * 4) 未登录访问受保护页面 /approvals → 302 到 /login?next=%2Fapprovals（隐藏域回填 next）→ 登录后回跳 /approvals；
 * 5) 测试前后重置默认管理员种子状态，保证可重复运行（不依赖/不污染其他数据）。
 * 真实 Chrome 109 真机验收留给 S6。
 */

const { Pool } = pg;

// 与 server/db/seed-data.ts 的 DEFAULT_ADMIN 保持一致（e2e 不 import 服务端模块，避免打包边界耦合）
const ADMIN_ID = 'USR-0001';
const ADMIN_USERNAME = 'admin';
const ADMIN_INITIAL_PASSWORD = 'Medtech#Init2026';
const ADMIN_INITIAL_HASH =
  'scrypt$N=32768,r=8,p=1$qiimdYa4KdoxiKiJZM0IrQ==$kcHh0PM0uWckYy5tZ1E8qepRk1mY7F93ytAb+a6PnhfKkwJvpf4KpExKKDIVFb80/edTF771+4QNT04/jKy2Bw==';
const NEW_PASSWORD = 'E2e#NewPassw0rd!2026';

async function resetAdmin(pool: pg.Pool): Promise<void> {
  await pool.query(
    `DELETE FROM outbox_events WHERE entity_id = $1 OR entity_id IN (SELECT id FROM auth_sessions WHERE user_id = $1)`,
    [ADMIN_ID],
  );
  await pool.query(
    `DELETE FROM audit_logs WHERE actor_id = $1 OR entity_id = $1 OR entity_id IN (SELECT id FROM auth_sessions WHERE user_id = $1)`,
    [ADMIN_ID],
  );
  await pool.query('DELETE FROM auth_sessions WHERE user_id = $1', [ADMIN_ID]);
  await pool.query(
    `UPDATE users SET password_hash = $2, must_change_password = true, failed_login_count = 0, locked_until = NULL,
            last_login_at = NULL, password_changed_at = NULL WHERE id = $1`,
    [ADMIN_ID, ADMIN_INITIAL_HASH],
  );
}

test.describe('S2 认证主路径（SSR 登录 → 强制改密 → 首页已登录 → 登出）', () => {
  let pool: pg.Pool;

  test.beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL as string, max: 2 });
    await resetAdmin(pool);
  });

  test.afterAll(async () => {
    await resetAdmin(pool);
    await pool.end();
  });

  test('admin 首次登录强制改密、Cookie 属性正确、登出后会话失效', async ({ page, context, request }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    // 1) 登录页
    await page.goto('/login');
    await expect(page.locator('h1')).toHaveText('登录 MEDTECH OS v2');
    await page.fill('#username', ADMIN_USERNAME);
    await page.fill('#password', ADMIN_INITIAL_PASSWORD);
    await Promise.all([page.waitForURL('**/change-password'), page.click('button[type="submit"]')]);
    await expect(page.locator('h1')).toHaveText('修改密码');
    await expect(page.locator('main')).toContainText('系统管理员（admin）');

    // 首次登录强制改密状态下的首页：除“去修改密码”外也必须提供退出登录表单（/logout 对该状态放行）
    await page.goto('/');
    await expect(page.locator('main')).toContainText('首次登录需修改密码');
    await expect(page.locator('a.button[href="/change-password"]')).toBeVisible();
    await expect(page.locator('form[action="/logout"] button[type="submit"]')).toBeVisible();
    await page.goto('/change-password');
    await expect(page.locator('h1')).toHaveText('修改密码');

    // 会话 Cookie 属性：HttpOnly + Secure + SameSite=Lax（脚本不可读）
    const loginCookies = await context.cookies();
    const loginSession = loginCookies.find((c) => c.name === 'session');
    expect(loginSession, '登录后应写入 session Cookie').toBeTruthy();
    expect(loginSession!.httpOnly).toBe(true);
    expect(loginSession!.secure).toBe(true);
    expect(loginSession!.sameSite).toBe('Lax');
    const tokenBeforeChange = loginSession!.value;
    expect(await page.evaluate(() => document.cookie)).not.toContain(tokenBeforeChange);

    // 2) 首次改密：确认不一致 → 400 提示；成功 → 会话轮换 + 回首页
    await page.fill('#currentPassword', ADMIN_INITIAL_PASSWORD);
    await page.fill('#newPassword', NEW_PASSWORD);
    await page.fill('#confirmPassword', `${NEW_PASSWORD}-x`);
    await Promise.all([page.waitForLoadState('load'), page.click('button[type="submit"]')]);
    await expect(page.locator('.form-error')).toContainText('两次输入的新密码不一致');
    // 上述故意的不一致提交返回 400，浏览器会记录一条 "Failed to load resource: 400"；其余控制台错误/CSP 违规必须为 0
    expect(consoleErrors.filter((m) => !m.includes('status of 400'))).toEqual([]);

    await page.fill('#currentPassword', ADMIN_INITIAL_PASSWORD);
    await page.fill('#newPassword', NEW_PASSWORD);
    await page.fill('#confirmPassword', NEW_PASSWORD);
    await Promise.all([page.waitForURL('/'), page.click('button[type="submit"]')]);
    await expect(page.locator('h1')).toHaveText('工作台');
    await expect(page.locator('main')).toContainText('已登录：系统管理员');
    await expect(page.locator('main')).not.toContainText('首次登录需修改密码');

    const afterChangeCookies = await context.cookies();
    const rotatedSession = afterChangeCookies.find((c) => c.name === 'session');
    expect(rotatedSession, '改密后应轮换会话 Cookie').toBeTruthy();
    expect(rotatedSession!.value).not.toBe(tokenBeforeChange);

    // 改密前的旧会话 token 立即失效
    const oldMe = await request.get('/api/v2/auth/me', { headers: { cookie: `session=${tokenBeforeChange}` } });
    expect(oldMe.status()).toBe(401);
    expect(await oldMe.json()).toMatchObject({ success: false, error: { code: 'AUTH_SESSION_INVALID' } });

    // 3) 登出：回登录页，Cookie 清除，轮换后的 token 也失效
    await Promise.all([page.waitForURL('**/login'), page.click('form[action="/logout"] button[type="submit"]')]);
    await expect(page.locator('h1')).toHaveText('登录 MEDTECH OS v2');
    const afterLogoutCookies = await context.cookies();
    expect(afterLogoutCookies.find((c) => c.name === 'session')).toBeUndefined();

    const tokenAfterChange = rotatedSession!.value;
    const revokedMe = await request.get('/api/v2/auth/me', { headers: { cookie: `session=${tokenAfterChange}` } });
    expect(revokedMe.status()).toBe(401);
    expect(await revokedMe.json()).toMatchObject({ success: false, error: { code: 'AUTH_SESSION_INVALID' } });

    // 匿名访问首页：302 到登录页
    await page.goto('/');
    await page.waitForURL((url) => url.pathname === '/login');
    await expect(page.locator('h1')).toHaveText('登录 MEDTECH OS v2');

    // 4) 未登录访问受保护页面 /approvals → 302 到 /login?next=%2Fapprovals；表单隐藏域回填 next；登录后回跳 /approvals
    await page.goto('/approvals');
    await page.waitForURL((url) => url.pathname === '/login' && url.searchParams.get('next') === '/approvals');
    await expect(page.locator('h1')).toHaveText('登录 MEDTECH OS v2');
    await expect(page.locator('input[name="next"]')).toHaveValue('/approvals');
    await page.fill('#username', ADMIN_USERNAME);
    await page.fill('#password', NEW_PASSWORD);
    await Promise.all([page.waitForURL((url) => url.pathname === '/approvals'), page.click('button[type="submit"]')]);
    await expect(page.locator('h1')).toHaveText('审批中心');

    // 开放重定向防护（真实浏览器）：next=//evil.com 不回显，登录后回退 /
    await page.goto('/');
    await Promise.all([page.waitForURL('**/login'), page.click('form[action="/logout"] button[type="submit"]')]);
    await page.goto('/login?next=%2F%2Fevil.com');
    await expect(page.locator('input[name="next"]')).toHaveValue('');
    await page.fill('#username', ADMIN_USERNAME);
    await page.fill('#password', NEW_PASSWORD);
    await Promise.all([page.waitForURL((url) => url.pathname === '/'), page.click('button[type="submit"]')]);
    await expect(page.locator('h1')).toHaveText('工作台');

    expect(consoleErrors.filter((m) => !m.includes('status of 400'))).toEqual([]);
  });

  test('登录 CSRF（真实 HTTP）：APIRequestContext 缺 Origin/X-Requested-With 或恶意 Origin → 403 AUTH_CSRF_FAILED；同源 Origin / X-Requested-With 放行；SSR 失败提示不泄露剩余次数', async ({ request }) => {
    await resetAdmin(pool);
    const creds = { username: ADMIN_USERNAME, password: ADMIN_INITIAL_PASSWORD };
    // 无 Origin 且无 X-Requested-With：跨站表单/脚本可伪造 → 403
    const noCsrf = await request.post('/api/v2/auth/login', { data: creds });
    expect(noCsrf.status()).toBe(403);
    expect(await noCsrf.json()).toMatchObject({ success: false, error: { code: 'AUTH_CSRF_FAILED', details: { reason: 'missing_origin_and_header' } } });
    // 恶意 Origin：403
    const badOrigin = await request.post('/api/v2/auth/login', { headers: { origin: 'http://evil.example' }, data: creds });
    expect(badOrigin.status()).toBe(403);
    expect(await badOrigin.json()).toMatchObject({ success: false, error: { code: 'AUTH_CSRF_FAILED', details: { reason: 'origin_mismatch' } } });
    // Origin: null（沙箱/重定向）：403
    const nullOrigin = await request.post('/api/v2/auth/login', { headers: { origin: 'null' }, data: creds });
    expect(nullOrigin.status()).toBe(403);
    expect(await nullOrigin.json()).toMatchObject({ success: false, error: { code: 'AUTH_CSRF_FAILED', details: { reason: 'origin_invalid' } } });
    // 非浏览器客户端带 X-Requested-With：放行（200）
    const xhr = await request.post('/api/v2/auth/login', { headers: { 'x-requested-with': 'XMLHttpRequest' }, data: creds });
    expect(xhr.status()).toBe(200);
    // 同源 Origin（浏览器真实请求头）：放行（200）
    const origin = new URL(xhr.url()).origin;
    const sameOrigin = await request.post('/api/v2/auth/login', { headers: { origin }, data: creds });
    expect(sameOrigin.status()).toBe(200);
    // SSR 表单失败回显：不泄露 remainingAttempts/剩余次数（带同源 Origin 才进入业务校验）
    const badForm = await request.post('/login', {
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin },
      data: 'username=admin&password=Wrong#Passw0rd!2026',
    });
    expect(badForm.status()).toBe(401);
    const html = await badForm.text();
    expect(html).toContain('用户名或密码错误');
    expect(html).not.toContain('remainingAttempts');
    expect(html).not.toContain('剩余');
  });
});
