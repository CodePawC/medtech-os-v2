/**
 * RBAC 权限矩阵集成（S5-b projects/tenders 路由）：每接口 × 每角色期望 allow/deny，
 * 匿名 SSR 302 / API 401、缺权限 403、允许通过鉴权（合法格式但不存在的 ID，鉴权先于业务 404，不产生数据写入）。
 * 通用矩阵（auth/users/roles/equipment/master-data/approvals/workorders/notices/attachments）见 rbac-matrix.test.ts。
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHarness, login, type TestHarness } from './auth-fixture.js';
import { PERMISSION_MATRIX } from '../helpers/permission-matrix.js';
import { SESSION_COOKIE } from '../../server/modules/auth/constants.js';

let h: TestHarness;

beforeAll(async () => {
  h = await createHarness();
});

afterAll(async () => {
  await h.close();
});

const ROLE_USER: Record<string, string> = { admin: 'it_admin', auditor: 'it_auditor', engineer: 'it_engineer', viewer: 'it_viewer' };

/** 仅本文件覆盖的 S5-b 路由（API + SSR）。 */
const PROJECT_ROUTES = new Set(
  PERMISSION_MATRIX.filter(
    (e) =>
      e.path === '/api/v2/projects' ||
      e.path === '/api/v2/projects/key-projects' ||
      e.path.startsWith('/api/v2/projects/') ||
      e.path === '/api/v2/tenders' ||
      e.path.startsWith('/api/v2/tenders/') ||
      e.path === '/projects' ||
      e.path === '/projects/new' ||
      e.path.startsWith('/projects/') ||
      e.path === '/key-projects' ||
      e.path === '/tenders' ||
      e.path === '/tenders/new' ||
      e.path.startsWith('/tenders/'),
  ).map((e) => `${e.method} ${e.path}`),
);

function concretePath(path: string): string {
  if (path.startsWith('/api/v2/projects/:id') || path.startsWith('/projects/:id')) {
    return path
      .replace('/api/v2/projects/:id', '/api/v2/projects/PRJ-00000000000000000000')
      .replace('/projects/:id', '/projects/PRJ-00000000000000000000')
      .replace(':milestoneId', 'MS-00000000000000000000');
  }
  if (path.startsWith('/api/v2/tenders/:id') || path.startsWith('/tenders/:id')) {
    return path
      .replace('/api/v2/tenders/:id', '/api/v2/tenders/TND-00000000000000000000')
      .replace('/tenders/:id', '/tenders/TND-00000000000000000000')
      .replace(':bidderId', 'BD-00000000000000000000');
  }
  return path;
}

function payloadFor(method: string, path: string): unknown {
  if (method !== 'POST' && method !== 'PUT') return undefined;
  if (path === '/api/v2/projects') return { code: 'PROBE-RBAC', name: '权限矩阵探针项目', projectType: 'equipment', budget: '1000.00', isKeyProject: false };
  if (path === '/api/v2/projects/:id') return { expectedVersion: 1, code: 'PROBE-RBAC', name: '权限矩阵探针项目', projectType: 'equipment', budget: '1000.00', isKeyProject: false };
  if (path === '/api/v2/projects/:id/status') return { action: 'start', expectedVersion: 1 };
  if (path === '/api/v2/projects/:id/milestones') return { title: '探针里程碑', status: 'pending', progress: 0 };
  if (path === '/api/v2/projects/:id/milestones/:milestoneId') return { expectedVersion: 1, title: '探针里程碑', status: 'in_progress', progress: 50 };
  if (path === '/api/v2/projects/:id/weekly-reports') return { weekStart: '2027-01-04', progress: 50, riskLevel: 'low', summary: '探针周报' };
  if (path === '/api/v2/tenders') return { code: 'TPROBE-RBAC', title: '权限矩阵探针招标', method: 'open', budget: '1000.00' };
  if (path === '/api/v2/tenders/:id') return { expectedVersion: 1, code: 'TPROBE-RBAC', title: '权限矩阵探针招标', method: 'open', budget: '1000.00' };
  if (path === '/api/v2/tenders/:id/action') return { action: 'announce', expectedVersion: 1 };
  if (path === '/api/v2/tenders/:id/bidders') return { supplierName: '探针投标人', quoteAmount: '900.00', bidStatus: 'submitted' };
  if (path === '/api/v2/tenders/:id/bidders/:bidderId') return { expectedVersion: 1, supplierName: '探针投标人', quoteAmount: '900.00', bidStatus: 'submitted' };
  // SSR 表单（POST）：合法表单编码，鉴权先于业务校验
  return { _probe: '1' };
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

describe('RBAC 权限矩阵集成（S5-b projects/tenders：每接口 × 每角色）', () => {
  it('矩阵含 36 条 S5-b 路由（16 API + 20 SSR）', () => {
    expect(PROJECT_ROUTES.size).toBe(36);
  });

  it('匿名：SSR 页面 GET 302 /login?next=…；API 与 POST 一律 401 AUTH_SESSION_INVALID', async () => {
    for (const ep of PERMISSION_MATRIX) {
      if (!PROJECT_ROUTES.has(`${ep.method} ${ep.path}`)) continue;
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
      if (!PROJECT_ROUTES.has(`${ep.method} ${ep.path}`)) continue;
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
    // 只读角色：auditor/viewer 全部写路由 403；admin/engineer 无 deny
    expect(denied).toBeGreaterThan(0);
  });

  it('已登录各角色：矩阵期望 allow 的路由通过鉴权（非 401/403）', async () => {
    const tokens: Record<string, string> = {};
    for (const role of ['admin', 'auditor', 'engineer', 'viewer']) {
      tokens[role] = await login(h.app, ROLE_USER[role] ?? '');
    }
    for (const ep of PERMISSION_MATRIX) {
      if (!PROJECT_ROUTES.has(`${ep.method} ${ep.path}`)) continue;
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
