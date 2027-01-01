import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHarness, login, sessionCookie, TEST_PASSWORD, getTestHash, type TestHarness } from './auth-fixture.js';
import { SESSION_COOKIE } from '../../server/modules/auth/constants.js';

/**
 * SSR 未登录 302 到 /login?next=… + 登录后安全回跳（PM 派单修复）集成测试：
 * 1) 未登录 GET /approvals（Accept: text/html）→ 302 Location=/login?next=%2Fapprovals + Cache-Control: no-store；
 * 2) GET /login?next=%2Fapprovals 表单含隐藏域 next；非法 next 不回显原串；HTML 转义防 XSS；未知 query 仍 400；
 * 3) POST /login 带 next=/approvals 成功 → 302 Location=/approvals + 会话 Cookie；
 * 4) next=//evil.com、https://evil.com、/\evil、含换行、/login、/api/* 等 → 302 到 /；
 * 5) must_change_password=true 用户带 next 仍 302 /change-password（忽略 next）；
 * 6) POST /login 未知字段仍 400 且回显保留 next 隐藏域；密码错误回显保留 next 隐藏域 + no-store。
 */

let h: TestHarness;

const FORM_HEADERS = { 'content-type': 'application/x-www-form-urlencoded', origin: 'http://localhost:80' };

function formBody(fields: Record<string, string>): string {
  return new URLSearchParams(fields).toString();
}

function hiddenNext(html: string): string {
  return /name="next" value="([^"]*)"/.exec(html)?.[1] ?? '';
}

beforeAll(async () => {
  h = await createHarness();
});

afterAll(async () => {
  await h.close();
});

describe('SSR 未登录跳转登录页与 next 回跳', () => {
  it('未登录 GET /approvals（Accept: text/html）→ 302 /login?next=%2Fapprovals + no-store；GET /login?next=… 表单含隐藏域 next', async () => {
    const res = await h.app.inject({ method: 'GET', url: '/approvals', headers: { accept: 'text/html,application/xhtml+xml' } });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/login?next=%2Fapprovals');
    expect(res.headers['cache-control']).toBe('no-store');

    // 查询串保留（原 url 整体编码进 next）
    const withQuery = await h.app.inject({ method: 'GET', url: '/approvals?type=all&page=2', headers: { accept: 'text/html' } });
    expect(withQuery.statusCode).toBe(302);
    expect(withQuery.headers.location).toBe(`/login?next=${encodeURIComponent('/approvals?type=all&page=2')}`);

    // 未登录 GET /approvals（无 Accept/JSON）仍 401 JSON
    const json = await h.app.inject({ method: 'GET', url: '/approvals', headers: { accept: 'application/json' } });
    expect(json.statusCode).toBe(401);
    expect(json.json()).toMatchObject({ success: false, error: { code: 'AUTH_SESSION_INVALID' } });

    // GET /login?next=%2Fapprovals：200 HTML + 隐藏域 next 回填 + no-store
    const page = await h.app.inject({ method: 'GET', url: '/login?next=%2Fapprovals' });
    expect(page.statusCode).toBe(200);
    expect(page.headers['content-type']).toContain('text/html');
    expect(page.headers['cache-control']).toBe('no-store');
    expect(page.body).toContain('<input type="hidden" name="next" value="/approvals">');
    expect(hiddenNext(page.body)).toBe('/approvals');

    // 不带 next：隐藏域为空
    const plain = await h.app.inject({ method: 'GET', url: '/login' });
    expect(plain.statusCode).toBe(200);
    expect(plain.body).toContain('<input type="hidden" name="next" value="">');

    // 未知 query 字段仍被 .strict() 拒绝 400
    const unknownQuery = await h.app.inject({ method: 'GET', url: '/login?unknown=1' });
    expect(unknownQuery.statusCode).toBe(400);
    expect(unknownQuery.json()).toMatchObject({ success: false, error: { code: 'VALIDATION_ERROR' } });
  });

  it('next 输出 HTML 转义：恶意片段不原样出现在隐藏域；非法 next 不回显原串', async () => {
    // 以 / 开头的站内路径但含 HTML 元字符：Eta <%= %> 转义后输出
    const xss = await h.app.inject({ method: 'GET', url: `/login?next=${encodeURIComponent('/approvals"><script>alert(1)</script>')}` });
    expect(xss.statusCode).toBe(200);
    expect(xss.body).not.toContain('<script>alert(1)</script>');
    expect(hiddenNext(xss.body)).toContain('&lt;script&gt;');
    expect(hiddenNext(xss.body)).not.toContain('"');

    // 非站内相对路径（不转义也无法回跳）：不回显原串，回退为空
    const external = await h.app.inject({ method: 'GET', url: `/login?next=${encodeURIComponent('https://evil.com/"><script>alert(1)</script>')}` });
    expect(external.statusCode).toBe(200);
    expect(hiddenNext(external.body)).toBe('');
    expect(external.body).not.toContain('evil.com');
    expect(external.body).not.toContain('<script>alert(1)</script>');
  });

  it('POST /login 带 next=/approvals 成功 → 302 /approvals + 会话 Cookie；带 next=/approvals?type=all 保留查询串', async () => {
    const ok = await h.app.inject({
      method: 'POST',
      url: '/login',
      headers: FORM_HEADERS,
      payload: formBody({ username: 'it_engineer', password: TEST_PASSWORD, next: '/approvals' }),
    });
    expect(ok.statusCode).toBe(302);
    expect(ok.headers.location).toBe('/approvals');
    expect(ok.headers['cache-control']).toBe('no-store');
    expect(String(ok.headers['set-cookie'] ?? '')).toMatch(/session=/);

    const withQuery = await h.app.inject({
      method: 'POST',
      url: '/login',
      headers: FORM_HEADERS,
      payload: formBody({ username: 'it_engineer', password: TEST_PASSWORD, next: '/approvals?type=all&page=2' }),
    });
    expect(withQuery.statusCode).toBe(302);
    expect(withQuery.headers.location).toBe('/approvals?type=all&page=2');
  });

  it('开放重定向防护：//evil.com、https://evil.com、/\\evil、换行、/login、/api/* 等 next 一律 302 到 /', async () => {
    const badNexts = [
      '//evil.com',
      'https://evil.com',
      'http://evil.com/approvals',
      'javascript:alert(1)',
      '/\\evil.com',
      '/approvals\r\nLocation: https://evil.com',
      '/approvals\n',
      '/login',
      '/login?next=/approvals',
      '/api/v2/approvals',
    ];
    for (const next of badNexts) {
      const res = await h.app.inject({
        method: 'POST',
        url: '/login',
        headers: FORM_HEADERS,
        payload: formBody({ username: 'it_viewer', password: TEST_PASSWORD, next }),
      });
      expect(res.statusCode, `next=${JSON.stringify(next)}`).toBe(302);
      expect(res.headers.location, `next=${JSON.stringify(next)}`).toBe('/');
    }
  });

  it('must_change_password=true 用户带 next 仍 302 /change-password（忽略 next）；改密后回首页', async () => {
    const id = 'USR-T-NEXT';
    const username = 'it_next';
    await h.pool.query('DELETE FROM auth_sessions WHERE user_id = $1', [id]);
    await h.pool.query('DELETE FROM user_roles WHERE user_id = $1', [id]);
    await h.pool.query('DELETE FROM users WHERE id = $1', [id]);
    await h.pool.query(`INSERT INTO users (id, username, display_name, password_hash, must_change_password, is_active) VALUES ($1, $2, $2, $3, true, true)`, [id, username, await getTestHash()]);
    await h.pool.query(`INSERT INTO user_roles (user_id, role_code) VALUES ($1, 'viewer')`, [id]);
    try {
      const res = await h.app.inject({
        method: 'POST',
        url: '/login',
        headers: FORM_HEADERS,
        payload: formBody({ username, password: TEST_PASSWORD, next: '/approvals' }),
      });
      expect(res.statusCode).toBe(302);
      expect(res.headers.location).toBe('/change-password');
      // 已登录但必须改密：GET /login 仍显示登录页（不跳 /），并保留 next 隐藏域
      const token = /session=([^;]+)/.exec(String(res.headers['set-cookie'] ?? ''))?.[1] ?? '';
      const again = await h.app.inject({ method: 'GET', url: '/login?next=%2Fapprovals', headers: { cookie: `${SESSION_COOKIE}=${token}` } });
      expect(again.statusCode).toBe(200);
      expect(hiddenNext(again.body)).toBe('/approvals');
      // 访问受保护页面仍 403 AUTH_PASSWORD_CHANGE_REQUIRED（已登录不做 302）
      const blocked = await h.app.inject({ method: 'GET', url: '/approvals', headers: { cookie: `${SESSION_COOKIE}=${token}`, accept: 'text/html' } });
      expect(blocked.statusCode).toBe(403);
      expect(blocked.json()).toMatchObject({ success: false, error: { code: 'AUTH_PASSWORD_CHANGE_REQUIRED' } });
    } finally {
      await h.pool.query('DELETE FROM outbox_events WHERE entity_id = $1 OR entity_id IN (SELECT id FROM auth_sessions WHERE user_id = $1)', [id]);
      await h.pool.query('DELETE FROM audit_logs WHERE actor_id = $1 OR entity_id = $1 OR entity_id IN (SELECT id FROM auth_sessions WHERE user_id = $1)', [id]);
      await h.pool.query('DELETE FROM auth_sessions WHERE user_id = $1', [id]);
      await h.pool.query('DELETE FROM user_roles WHERE user_id = $1', [id]);
      await h.pool.query('DELETE FROM users WHERE id = $1', [id]);
    }
  });

  it('POST /login 未知字段仍 400（.strict()）且回显保留 next 隐藏域 + no-store；密码错误 401 回显保留 next + no-store', async () => {
    const unknown = await h.app.inject({
      method: 'POST',
      url: '/login',
      headers: FORM_HEADERS,
      payload: formBody({ username: 'it_viewer', password: TEST_PASSWORD, next: '/approvals', evil: '1' }),
    });
    expect(unknown.statusCode).toBe(400);
    expect(unknown.headers['content-type']).toContain('text/html');
    expect(unknown.headers['cache-control']).toBe('no-store');
    expect(hiddenNext(unknown.body)).toBe('/approvals');

    // 密码错误：回显登录页保留 next 隐藏域（不泄露口令），no-store
    const wrong = await h.app.inject({
      method: 'POST',
      url: '/login',
      headers: FORM_HEADERS,
      payload: formBody({ username: 'it_viewer', password: 'Wrong#Passw0rd!2026', next: '/approvals' }),
    });
    expect(wrong.statusCode).toBe(401);
    expect(wrong.headers['content-type']).toContain('text/html');
    expect(wrong.headers['cache-control']).toBe('no-store');
    expect(wrong.body).toContain('用户名或密码错误');
    expect(hiddenNext(wrong.body)).toBe('/approvals');
    expect(wrong.body).not.toContain('Wrong#Passw0rd!2026');
    // SSR 失败提示不泄露剩余尝试次数
    expect(wrong.body).not.toContain('remainingAttempts');
    expect(wrong.body).not.toContain('剩余');

    // 非法 next 的表单校验失败回显：不回显原串
    const badNext = await h.app.inject({
      method: 'POST',
      url: '/login',
      headers: FORM_HEADERS,
      payload: formBody({ username: 'it_viewer', password: TEST_PASSWORD, next: 'https://evil.com', evil: '1' }),
    });
    expect(badNext.statusCode).toBe(400);
    expect(hiddenNext(badNext.body)).toBe('');
  });

  it('已登录非强制改密用户访问 GET /login 仍 302 /（忽略 next）', async () => {
    const token = await login(h.app, 'it_auditor');
    const res = await h.app.inject({ method: 'GET', url: '/login?next=%2Fapprovals', headers: sessionCookie(token) });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/');
  });
});
