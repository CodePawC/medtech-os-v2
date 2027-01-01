import { test, expect } from '@playwright/test';

/**
 * S1 e2e 最小一条（门禁 9）：现代 Chromium 下
 * 1) 匿名访问 `/` 302 到 /login（Cache-Control: no-store），登录页 SSR 加载（无控制台错误/CSP 违规）；
 * 2) /api/health 返回 { success: true, data: { status: 'ok', db: 'ok' } }；
 * 3) htmx 已加载且 htmx-init.js 生效（allowEval=false / allowScriptTags=false / selfRequestsOnly=true）；
 * 4) 页面无内联脚本、无 hx-on:*、CSP 响应头无 unsafe-inline/unsafe-eval。
 * 真实 Chrome 109 真机手工验收项（Win7 离线包 + Chrome 109）留给 S6。
 */
test.describe('S1 登录页 + 健康检查', () => {
  test('匿名 / 302 到 /login、登录页加载、htmx 配置生效、/api/health 契约正确、CSP 生效', async ({ page, request }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    // 匿名访问 `/`：不渲染首页，直接 302 到 /login（no-store）
    const rootRes = await request.get('/', { maxRedirects: 0 });
    expect(rootRes.status()).toBe(302);
    expect(rootRes.headers()['location']).toBe('/login');
    expect(rootRes.headers()['cache-control']).toBe('no-store');

    const response = await page.goto('/');
    expect(response?.status()).toBe(200);
    expect(new URL(page.url()).pathname).toBe('/login');

    // CSP 响应头：无 unsafe-inline / unsafe-eval
    const csp = response?.headers()['content-security-policy'] ?? '';
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toMatch(/unsafe-inline|unsafe-eval/);
    expect(response?.headers()['x-frame-options']).toBe('DENY');

    // 登录页 SSR 内容（纯登录卡片，无应用外壳）
    await expect(page.locator('h1')).toHaveText('登录 MEDTECH OS v2');
    await expect(page.locator('.login-card')).toHaveCount(1);
    await expect(page.locator('aside.sidebar')).toHaveCount(0);
    await expect(page.locator('nav.bottom-nav')).toHaveCount(0);

    // 外链脚本按顺序加载并生效：htmx → htmx-init → app（defer 顺序执行）
    await page.waitForFunction(() => document.documentElement.getAttribute('data-htmx-ready') === 'true');
    const htmxConfig = await page.evaluate(() => {
      const h = (window as unknown as { htmx?: { config: { allowEval: boolean; allowScriptTags: boolean; selfRequestsOnly: boolean } } }).htmx;
      return h ? { allowEval: h.config.allowEval, allowScriptTags: h.config.allowScriptTags, selfRequestsOnly: h.config.selfRequestsOnly } : null;
    });
    expect(htmxConfig).toEqual({ allowEval: false, allowScriptTags: false, selfRequestsOnly: true });

    // 无内联脚本、无 hx-on:*、无内联 style
    const html = await page.content();
    const inlineScripts = await page.evaluate(() => [...document.querySelectorAll('script')].filter((s) => !s.getAttribute('src')).length);
    expect(inlineScripts).toBe(0);
    expect(html).not.toMatch(/hx-on[:a-z-]*\s*=/i);
    expect(html).not.toMatch(/\sstyle\s*=\s*"/i);

    // Referrer-Policy: same-origin —— 同源写请求携带真实 Origin（CSRF Origin 严格匹配前提），跨源不泄露来源路径
    expect(response?.headers()['referrer-policy']).toBe('same-origin');

    // /api/health 契约
    const health = await request.get('/api/health');
    expect(health.status()).toBe(200);
    expect(await health.json()).toEqual({ success: true, data: { status: 'ok', db: 'ok' } });

    expect(consoleErrors).toEqual([]);
  });
});
