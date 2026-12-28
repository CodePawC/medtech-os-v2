import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { ClientRequest } from 'node:http';
import { buildApp } from '../../server/app.js';
import { loadEnv } from '../../server/config/env.js';
import { createLogger } from '../../server/shared/logger.js';
import { EventBus } from '../../server/kernel/event-bus.js';
import type { AuthServiceLike, AuthenticatedPrincipal } from '../../server/modules/auth/auth.types.js';

const env = loadEnv({ ...process.env, DATABASE_URL: 'postgres://medtech_v2_app:placeholder@localhost:5432/placeholder', APP_ENV: 'test', APP_DOCS_ENABLED: 'false', LOG_LEVEL: 'silent', SSE_MAX_CONNECTIONS: '1' });

/** 单测假认证服务：任意非空 token 视为已登录且有 events:read（不连库）。 */
const fakeAuth = {
  async authenticateToken(token: string | undefined | null): Promise<AuthenticatedPrincipal | null> {
    if (!token) return null;
    return {
      userId: 'USR-TEST',
      sessionId: 'SES-TEST',
      username: 'tester',
      displayName: '测试用户',
      role: 'viewer',
      roles: ['viewer'],
      permissions: ['events:read'],
      mustChangePassword: false,
    };
  },
} as unknown as AuthServiceLike;

describe('SSE 上限与 htmx 静态断言（单测，无 DB）', () => {
  it('SSE 连接数达到上限：带 Cookie 的新连接收到 error 事件并结束', async () => {
    const bus = new EventBus({ maxConnections: 1 });
    const app = await buildApp({ env, logger: createLogger({ level: 'silent' }), eventBus: bus, authService: fakeAuth as never });
    await app.ready();
    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    try {
      const http = await import('node:http');
      const first = await new Promise<{ status: number; req: ClientRequest; destroy: () => void }>((resolve, reject) => {
        const req = http.get(`${address}/api/v2/events`, { headers: { cookie: 'session=unit-test-token-aaaaaaaaaaaaaaaaaaaa' } }, (r) => {
          r.once('data', () => resolve({ status: r.statusCode ?? 0, req, destroy: () => { req.destroy(); r.destroy(); } }));
        });
        req.on('error', (e) => { if ((e as { code?: string }).code !== 'ECONNRESET') reject(e); });
      });
      expect(first.status).toBe(200);
      const second = await new Promise<string>((resolve, reject) => {
        const req = http.get(`${address}/api/v2/events`, { headers: { cookie: 'session=unit-test-token-bbbbbbbbbbbbbbbbbbbb' } }, (r) => {
          let buf = '';
          r.on('data', (c: Buffer) => { buf += c.toString('utf8'); });
          r.on('end', () => resolve(buf));
        });
        req.on('error', reject);
      });
      expect(second).toContain('event: error');
      expect(second).toContain('RATE_LIMITED');
      first.destroy();
    } finally {
      await app.close();
    }
  });

  it('public/js/htmx-init.js 外链初始化：allowEval/allowScriptTags=false + selfRequestsOnly + historyCacheSize=0', () => {
    const src = readFileSync('public/js/htmx-init.js', 'utf8');
    expect(src).toContain('window.htmx.config.allowEval = false;');
    expect(src).toContain('window.htmx.config.allowScriptTags = false;');
    expect(src).toContain('window.htmx.config.selfRequestsOnly = true;');
    expect(src).toContain('window.htmx.config.historyCacheSize = 0;');
    expect(src).toContain('window.htmx.config.includeIndicatorStyles = false;');
    // 不包含内联事件或 eval
    expect(src).not.toMatch(/\beval\s*\(|new Function\s*\(/);
  });

  it('htmx.min.js 为 1.9.12 原版（未改源码，SHA256 固定）', async () => {
    const buf = readFileSync('public/htmx/htmx.min.js');
    expect(buf.length).toBe(48101);
    expect(createHash('sha256').update(buf).digest('hex').toUpperCase()).toBe('449317ADE7881E949510DB614991E195C3A099C4C791C24DACEC55F9F4A2A452');
    const pkg = JSON.parse(readFileSync('node_modules/htmx.org/package.json', 'utf8')) as { version: string };
    expect(pkg.version).toBe('1.9.12');
  });

  it('Eta 模板：base.eta 脚本顺序 htmx.min.js → htmx-init.js → app.js 且全部 defer，无内联 <script>', () => {
    const src = readFileSync('server/views/layouts/base.eta', 'utf8');
    // 模板中含 Eta 表达式 `<%= ... %>`，不能用简单 `<script[^>]*>` 正则；按 <script 出现次数切块
    const blocks = src.split(/<script\b/i).slice(1);
    expect(blocks).toHaveLength(3);
    for (const block of blocks) {
      const tag = block.slice(0, block.indexOf('</script>'));
      expect(tag).toMatch(/\bdefer\b/);
      expect(tag.replace(/<%=[\s\S]*?%>/g, 'X').trim().endsWith('>')).toBe(true);
      expect(tag.replace(/<%=[\s\S]*?%>/g, '').replace(/[^>]*>/, '').trim()).toBe('');
    }
    expect(src.indexOf('assets.htmx')).toBeLessThan(src.indexOf('assets.htmxInit'));
    expect(src.indexOf('assets.htmxInit')).toBeLessThan(src.indexOf('assets.appJs'));
    expect(src).not.toMatch(/hx-on[:a-z-]*\s*=/i);
    expect(src).not.toMatch(/\sstyle\s*=\s*"/i);
  });
});
