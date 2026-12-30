/**
 * RBAC 权限矩阵集成（S5-b finance 路由）：每接口 × 每角色期望 allow/deny，
 * 匿名 SSR 302 / API 401、缺权限 403、允许通过鉴权（合法格式但不存在的 ID，鉴权先于业务 404，不产生数据写入）。
 * 通用矩阵见 rbac-matrix.test.ts；projects/tenders 见 rbac-matrix-projects.test.ts。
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

/** 仅本文件覆盖的 S5-b 财务路由（API + SSR）。 */
const FINANCE_ROUTES = new Set(
  PERMISSION_MATRIX.filter(
    (e) =>
      e.path.startsWith('/api/v2/finance/') ||
      e.path === '/finance' ||
      e.path.startsWith('/finance/'),
  ).map((e) => `${e.method} ${e.path}`),
);

function concretePath(path: string): string {
  if (path.startsWith('/api/v2/finance/contracts/:id') || path.startsWith('/finance/contracts/:id')) {
    return path
      .replace('/api/v2/finance/contracts/:id', '/api/v2/finance/contracts/CT-00000000000000000000')
      .replace('/finance/contracts/:id', '/finance/contracts/CT-00000000000000000000');
  }
  if (path.startsWith('/api/v2/finance/invoices/:id') || path.startsWith('/finance/invoices/:id')) {
    return path
      .replace('/api/v2/finance/invoices/:id', '/api/v2/finance/invoices/INV-00000000000000000000')
      .replace('/finance/invoices/:id', '/finance/invoices/INV-00000000000000000000');
  }
  if (path.startsWith('/api/v2/finance/budgets/:id') || path.startsWith('/finance/budgets/:id')) {
    return path
      .replace('/api/v2/finance/budgets/:id', '/api/v2/finance/budgets/BDG-00000000000000000000')
      .replace('/finance/budgets/:id', '/finance/budgets/BDG-00000000000000000000');
  }
  if (path.startsWith('/api/v2/finance/fixed-assets/:id') || path.startsWith('/finance/fixed-assets/:id')) {
    return path
      .replace('/api/v2/finance/fixed-assets/:id', '/api/v2/finance/fixed-assets/FA-00000000000000000000')
      .replace('/finance/fixed-assets/:id', '/finance/fixed-assets/FA-00000000000000000000');
  }
  if (path.startsWith('/api/v2/finance/depreciation/:id')) {
    return path.replace('/api/v2/finance/depreciation/:id', '/api/v2/finance/depreciation/DPR-00000000000000000000');
  }
  return path;
}

function payloadFor(method: string, path: string): unknown {
  if (method !== 'POST' && method !== 'PUT') return undefined;
  if (path === '/api/v2/finance/contracts' || path === '/finance/contracts') {
    return { code: 'CTPROBE-RBAC', name: '权限矩阵探针合同', contractType: 'equipment_procurement', counterparty: '探针相对方', amount: '1000.00', startDate: '2027-01-01', endDate: '2027-12-31', status: 'active' };
  }
  if (path === '/api/v2/finance/contracts/:id' || path === '/finance/contracts/:id') {
    return { expectedVersion: 1, code: 'CTPROBE-RBAC', name: '权限矩阵探针合同', contractType: 'equipment_procurement', counterparty: '探针相对方', amount: '1000.00', startDate: '2027-01-01', endDate: '2027-12-31' };
  }
  if (path === '/api/v2/finance/contracts/:id/status' || path === '/finance/contracts/:id/status') {
    return { action: 'archive', expectedVersion: 1, comment: '探针' };
  }
  if (path === '/api/v2/finance/contracts/:id/changes' || path === '/finance/contracts/:id/changes') {
    return { changeType: 'amount', changeDate: '2027-03-01', amountDelta: '100.00', reason: '探针变更' };
  }
  if (path === '/api/v2/finance/invoices' || path === '/finance/invoices') {
    return { direction: 'issued', invoiceNo: 'INV-PROBE-RBAC', title: '探针发票', amountExclTax: '100.00', taxRate: '13', issueDate: '2027-01-10' };
  }
  if (path === '/api/v2/finance/invoices/:id' || path === '/finance/invoices/:id') {
    return { expectedVersion: 1, direction: 'issued', invoiceNo: 'INV-PROBE-RBAC', title: '探针发票', amountExclTax: '100.00', taxRate: '13', issueDate: '2027-01-10' };
  }
  if (path === '/api/v2/finance/invoices/:id/status' || path === '/finance/invoices/:id/status') {
    return { action: 'verify', expectedVersion: 1, comment: '探针' };
  }
  if (path === '/api/v2/finance/budgets' || path === '/finance/budgets') {
    return { code: 'BDGPROBE-RBAC', name: '权限矩阵探针预算', year: 2027, category: 'equipment', amount: '1000.00', status: 'draft' };
  }
  if (path === '/api/v2/finance/budgets/:id' || path === '/finance/budgets/:id') {
    return { expectedVersion: 1, code: 'BDGPROBE-RBAC', name: '权限矩阵探针预算', year: 2027, category: 'equipment', amount: '1000.00' };
  }
  if (path === '/api/v2/finance/budgets/:id/status' || path === '/finance/budgets/:id/status') {
    return { action: 'approve', expectedVersion: 1, comment: '探针' };
  }
  if (path === '/api/v2/finance/budgets/:id/executions' || path === '/finance/budgets/:id/executions') {
    return { amount: '100.00', expectedVersion: 1, note: '探针执行' };
  }
  if (path === '/api/v2/finance/fixed-assets' || path === '/finance/fixed-assets') {
    return { cardNo: 'FAP-RBAC', name: '权限矩阵探针资产', category: 'medical_equipment', originalValue: '10000.00', residualRate: '5', usefulLifeYears: 5, depreciationMethod: 'straight_line', startDate: '2027-01-01', status: 'in_use' };
  }
  if (path === '/api/v2/finance/fixed-assets/:id' || path === '/finance/fixed-assets/:id') {
    return { expectedVersion: 1, cardNo: 'FAP-RBAC', name: '权限矩阵探针资产', category: 'medical_equipment', originalValue: '10000.00', residualRate: '5', usefulLifeYears: 5, depreciationMethod: 'straight_line', startDate: '2027-01-01', status: 'in_use' };
  }
  if (path === '/api/v2/finance/depreciation' || path === '/finance/depreciation') {
    return { assetId: 'FA-00000000000000000000', period: '2027-01', note: '探针计提' };
  }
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

describe('RBAC 权限矩阵集成（S5-b finance：每接口 × 每角色）', () => {
  it('矩阵含 56 条 S5-b 财务路由（24 API + 32 SSR）', () => {
    expect(FINANCE_ROUTES.size).toBe(56);
  });

  it('匿名：SSR 页面 GET 302 /login?next=…；API 与 POST 一律 401 AUTH_SESSION_INVALID', async () => {
    for (const ep of PERMISSION_MATRIX) {
      if (!FINANCE_ROUTES.has(`${ep.method} ${ep.path}`)) continue;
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
      if (!FINANCE_ROUTES.has(`${ep.method} ${ep.path}`)) continue;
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
      if (!FINANCE_ROUTES.has(`${ep.method} ${ep.path}`)) continue;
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
