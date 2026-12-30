/**
 * RBAC 权限矩阵集成（S5 P1 repair-incentive 路由）：每接口 × 每角色期望 allow/deny，
 * 匿名 SSR 302 / API 401、缺权限 403、允许通过鉴权（合法格式但不存在的 ID，鉴权先于业务 404，不产生数据写入）。
 * 通用矩阵见 rbac-matrix.test.ts；finance 见 rbac-matrix-finance.test.ts。
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHarness, login, type TestHarness } from './auth-fixture.js';
import { PERMISSION_MATRIX } from '../helpers/permission-matrix.js';
import { SESSION_COOKIE } from '../../server/modules/auth/constants.js';
import { incentiveConcretePath, incentivePayloadFor } from './incentive-matrix-probe.js';

let h: TestHarness;

beforeAll(async () => {
  h = await createHarness();
});

afterAll(async () => {
  await h.close();
});

const ROLE_USER: Record<string, string> = { admin: 'it_admin', auditor: 'it_auditor', engineer: 'it_engineer', viewer: 'it_viewer' };

/** 仅本文件覆盖的 S5 P1 报修积分路由（API + SSR）。 */
const INCENTIVE_ROUTES = new Set(
  PERMISSION_MATRIX.filter(
    (e) =>
      e.path.startsWith('/api/v2/repair-incentive/') ||
      e.path === '/incentive' ||
      e.path.startsWith('/incentive/'),
  ).map((e) => `${e.method} ${e.path}`),
);

function concretePath(path: string): string {
  return incentiveConcretePath(path) ?? path;
}

function payloadFor(method: string, path: string): unknown {
  if (method !== 'POST' && method !== 'PUT') return undefined;
  return incentivePayloadFor(path, 'rbac') ?? { _probe: '1' };
}

function headersFor(method: string, token: string | null): Record<string, string> {
  const base: Record<string, string> = {};
  if (token) base.cookie = `${SESSION_COOKIE}=${token}`;
  if (method !== 'GET') {
    base['content-type'] = 'application/x-www-form-urlencoded';
    base['x-requested-with'] = 'XMLHttpRequest';
    base.origin = 'http://localhost:80';
  }
  return base;
}

describe('RBAC 权限矩阵集成（S5 P1 repair-incentive：每接口 × 每角色）', () => {
  it('矩阵含 48 条 S5 P1 报修积分路由（20 API + 28 SSR）', () => {
    expect(INCENTIVE_ROUTES.size).toBe(48);
  });

  it('匿名：SSR 页面 GET 302 /login?next=…；API 与 POST 一律 401 AUTH_SESSION_INVALID', async () => {
    for (const ep of PERMISSION_MATRIX) {
      if (!INCENTIVE_ROUTES.has(`${ep.method} ${ep.path}`)) continue;
      if (ep.expected.anonymous === 'allow') continue;
      const url = concretePath(ep.path);
      const isSsrPageGet = ep.method === 'GET' && !ep.path.startsWith('/api/');
      const headers = isSsrPageGet ? { ...headersFor(ep.method, null), accept: 'text/html' } : headersFor(ep.method, null);
      const res = await h.app.inject({ method: ep.method, url, headers, payload: payloadFor(ep.method, ep.path) as never });
      if (isSsrPageGet) {
        expect(res.statusCode, `anonymous ${ep.method} ${ep.path}`).toBe(302);
        expect(res.headers.location, `anonymous ${ep.method} ${ep.path}`).toBe(`/login?next=${encodeURIComponent(url)}`);
        expect(res.headers['cache-control']).toBe('no-store');
      } else {
        expect(res.statusCode, `anonymous ${ep.method} ${ep.path}`).toBe(401);
        expect(res.json().error.code).toBe('AUTH_SESSION_INVALID');
      }
    }
  });

  it('已登录各角色：期望 deny 的路由返回 403 FORBIDDEN（details.requiredPermission）', async () => {
    const tokens: Record<string, string> = {};
    for (const role of ['admin', 'auditor', 'engineer', 'viewer']) {
      tokens[role] = await login(h.app, ROLE_USER[role] ?? '');
    }
    let denied = 0;
    for (const ep of PERMISSION_MATRIX) {
      if (!INCENTIVE_ROUTES.has(`${ep.method} ${ep.path}`)) continue;
      for (const role of ['admin', 'auditor', 'engineer', 'viewer'] as const) {
        if (ep.expected[role] !== 'deny') continue;
        const res = await h.app.inject({ method: ep.method, url: concretePath(ep.path), headers: headersFor(ep.method, tokens[role] ?? null), payload: payloadFor(ep.method, ep.path) as never });
        expect(res.statusCode, `${role} ${ep.method} ${ep.path}`).toBe(403);
        const body = res.json();
        expect(body.error.code, `${role} ${ep.method} ${ep.path}`).toBe('FORBIDDEN');
        expect(body.error.details?.requiredPermission, `${role} ${ep.method} ${ep.path}`).toBe(ep.permission);
        denied += 1;
      }
    }
    // 只读角色：auditor/viewer 全部写路由 403；engineer 对 incentive:manage 403
    expect(denied).toBeGreaterThan(0);
  });

  it('已登录各角色：矩阵期望 allow 的路由通过鉴权（非 401/403）', async () => {
    const tokens: Record<string, string> = {};
    for (const role of ['admin', 'auditor', 'engineer', 'viewer']) {
      tokens[role] = await login(h.app, ROLE_USER[role] ?? '');
    }
    for (const ep of PERMISSION_MATRIX) {
      if (!INCENTIVE_ROUTES.has(`${ep.method} ${ep.path}`)) continue;
      for (const role of ['admin', 'auditor', 'engineer', 'viewer'] as const) {
        if (ep.expected[role] !== 'allow') continue;
        // 写路由仅验证「通过鉴权」（非 401/403）；对不存在的 ID 业务层返回 404/422，均 <500
        const res = await h.app.inject({ method: ep.method, url: concretePath(ep.path), headers: headersFor(ep.method, tokens[role] ?? null), payload: payloadFor(ep.method, ep.path) as never });
        expect(res.statusCode, `${role} ${ep.method} ${ep.path}`).not.toBe(401);
        expect(res.statusCode, `${role} ${ep.method} ${ep.path}`).not.toBe(403);
        expect(res.statusCode, `${role} ${ep.method} ${ep.path}`).toBeLessThan(500);
      }
    }
  });
});
