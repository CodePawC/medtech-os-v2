import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHarness, login, authHeaders, sessionCookie, type TestHarness } from './auth-fixture.js';
import { PERMISSION_MATRIX, type Subject } from '../helpers/permission-matrix.js';
import { ROLE_PERMISSION_SEED } from '../../server/shared/rbac.js';
import { SESSION_COOKIE } from '../../server/modules/auth/constants.js';
import { sha256Hex } from '../../server/shared/hash.js';

let h: TestHarness;

beforeAll(async () => {
  h = await createHarness();
});

afterAll(async () => {
  await h.close();
});

const ROLE_USER: Record<string, string> = {
  admin: 'it_admin',
  auditor: 'it_auditor',
  engineer: 'it_engineer',
  viewer: 'it_viewer',
};

const ROLE_ID: Record<string, string> = {
  admin: 'USR-T-ADMIN',
  auditor: 'USR-T-AUD',
  engineer: 'USR-T-ENG',
  viewer: 'USR-T-VIEW',
};

/** 把矩阵路径参数替换为真实存在的夹具 ID（避免 400/404 干扰鉴权判定）。 */
function concretePath(path: string, role: string | null): string {
  if (path === '/api/v2/users/:id') return `/api/v2/users/${role ? ROLE_ID[role] : 'USR-0001'}`;
  if (path === '/api/v2/users/:id/roles') return `/api/v2/users/${role ? ROLE_ID[role] : 'USR-0001'}/roles`;
  if (path === '/api/v2/roles/:code/permissions') return '/api/v2/roles/viewer/permissions';
  if (path === '/api/v2/auth/sessions/:id') return '/api/v2/auth/sessions/SES-00000000-0000-0000-0000-000000000000';
  // 设备台账（S3-a）：具体前缀优先，避免通用 :id 误伤
  if (path.startsWith('/api/v2/equipment/:id') || path.startsWith('/equipment/:id')) {
    return path
      .replace('/api/v2/equipment/:id', '/api/v2/equipment/EQ-00000000000000000000')
      .replace('/equipment/:id', '/equipment/EQ-00000000000000000000');
  }
  // 基础档案（S3-a）
  if (path === '/api/v2/master-data/departments/:id') return '/api/v2/master-data/departments/DEP-00000000000000000000';
  if (path === '/api/v2/master-data/staff/:id') return '/api/v2/master-data/staff/STF-00000000000000000000';
  if (path === '/api/v2/master-data/suppliers/:id') return '/api/v2/master-data/suppliers/SUP-00000000000000000000';
  if (path === '/api/v2/master-data/dictionaries/:category/:code') return '/api/v2/master-data/dictionaries/device_category/imaging';
  if (path === '/api/v2/master-data/equipment-categories/:id') return '/api/v2/master-data/equipment-categories/imaging';
  if (path.startsWith('/master-data/:tab')) {
    return path
      .replace(':tab', 'departments')
      .replace(':id', 'DEP-00000000000000000000');
  }
  // 通知公告（S3-d）：合法格式但不存在于库中的 ID（鉴权先于业务 404，避免 allow 循环改动真实数据）
  if (path.startsWith('/api/v2/notices/:id') || path.startsWith('/notices/:id')) {
    return path
      .replace('/api/v2/notices/:id', '/api/v2/notices/NT-00000000000000000000')
      .replace('/notices/:id', '/notices/NT-00000000000000000000');
  }
  // 工单（S3-b）：合法格式但不存在于库中的 ID（鉴权先于业务 404，避免 allow 循环改动真实数据）
  if (path.startsWith('/api/v2/workorders/:id') || path.startsWith('/workorders/:id')) {
    return path
      .replace('/api/v2/workorders/:id', '/api/v2/workorders/WO-00000000000000000000')
      .replace('/workorders/:id', '/workorders/WO-00000000000000000000');
  }
  // 通用附件（S3-e）：具体前缀优先，避免通用 :id 误伤（鉴权先于业务 404）
  if (path.startsWith('/api/v2/attachments/:id')) {
    return path.replace('/api/v2/attachments/:id', '/api/v2/attachments/ATT-00000000000000000000');
  }
  // 审批（S2-b）：路径参数使用合法格式但不存在于库中的 ID（鉴权先于业务 404，避免 allow 循环改动真实数据）
  return path
    .replace(':attachmentId', 'ATT-00000000000000000000')
    .replace(':id', 'APR-00000000000000000000');
}

function payloadFor(method: string, path: string, role: string | null): unknown {
  if (method !== 'POST' && method !== 'PUT') return undefined;
  if (path === '/api/v2/auth/login') return { username: ROLE_USER[role ?? 'viewer'], password: 'Test#Passw0rd!2026' };
  if (path === '/api/v2/auth/change-password') return { currentPassword: 'Wrong#Passw0rd!2026', newPassword: 'Other#Passw0rd!2026' };
  if (path === '/api/v2/users/:id/roles') return { roles: [role ?? 'viewer'] };
  if (path === '/api/v2/roles/:code/permissions') return { permissions: [...ROLE_PERMISSION_SEED.viewer] };
  // 设备台账（S3-a）：合法但不存在的业务载荷（鉴权先于业务 404/400；不产生写入）
  if (path === '/api/v2/equipment') {
    return {
      assetCode: `PROBE-${role ?? 'anon'}`,
      name: '权限矩阵探针设备',
      categoryId: 'imaging',
      status: 'in_stock',
      assetKind: 'medical',
      _idempotencyKey: `matrix-${role ?? 'anon'}`,
    };
  }
  if (path === '/api/v2/equipment/:id') {
    return { expectedVersion: 1, name: '权限矩阵探针设备', status: 'in_stock', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  // 基础档案（S3-a）：API 与 SSR 表单均给合法形状的探针载荷
  if (path === '/api/v2/master-data/departments' || path === '/master-data/:tab') {
    return { code: `MD-${role ?? 'anon'}`, name: '权限矩阵探针科室', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/master-data/staff') {
    return { employeeNo: `E-${role ?? 'anon'}`, name: '权限矩阵探针人员', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/master-data/suppliers') {
    return { code: `S-${role ?? 'anon'}`, name: '权限矩阵探针供应商', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/master-data/dictionaries') {
    return { category: 'probe', code: `c_${role ?? 'anon'}`, label: '探针字典项', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/master-data/equipment-categories') {
    return { id: `probe_${role ?? 'anon'}`, name: '探针分类', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/master-data/departments/:id' || path === '/api/v2/master-data/staff/:id' || path === '/api/v2/master-data/suppliers/:id' || path === '/api/v2/master-data/equipment-categories/:id' || path === '/api/v2/master-data/dictionaries/:category/:code' || path === '/master-data/:tab/:id') {
    return { expectedVersion: 1, name: '探针更新', isActive: true, _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/master-data/:tab/:id/deactivate') {
    return { expectedVersion: 1, _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  // 审批（S2-b）：合法但不存在的业务载荷 → service 返回 404/400（<500），不产生数据写入
  if (path === '/api/v2/approvals' || path === '/approvals') {
    return {
      title: '权限矩阵探针申请',
      department: '影像科',
      urgency: 'normal',
      summary: '',
      deviceName: '探针设备',
      deviceCategory: 'imaging',
      deviceModel: '',
      quantity: 1,
      unitPrice: '100.00',
      budgetAmount: '100.00',
      budgetSource: '测试预算',
      supplierName: '探针供应商',
      supplierPhone: '',
      procurementMethod: 'competitive',
      comparisonCount: 1,
      comparisonSummary: '',
      justification: '',
      expectedBenefit: '',
      expectedDeliveryAt: '',
      contactName: '',
      contactPhone: '',
      submit: false,
      intent: 'draft',
      _idempotencyKey: `matrix-${role ?? 'anon'}`,
    };
  }
  if (path === '/api/v2/approvals/:id' || path === '/approvals/:id') {
    return {
      expectedVersion: 1,
      title: '权限矩阵探针申请',
      department: '影像科',
      urgency: 'normal',
      summary: '',
      deviceName: '探针设备',
      deviceCategory: 'imaging',
      deviceModel: '',
      quantity: 1,
      unitPrice: '100.00',
      budgetAmount: '100.00',
      budgetSource: '测试预算',
      supplierName: '探针供应商',
      supplierPhone: '',
      procurementMethod: 'competitive',
      comparisonCount: 1,
      comparisonSummary: '',
      justification: '',
      expectedBenefit: '',
      expectedDeliveryAt: '',
      contactName: '',
      contactPhone: '',
      intent: 'draft',
      _idempotencyKey: `matrix-${role ?? 'anon'}`,
    };
  }
  if (path === '/api/v2/approvals/:id/decisions' || path === '/approvals/:id/decisions') {
    return { action: 'approve', comment: '同意', expectedVersion: 1, _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/approvals/:id/submit' || path === '/api/v2/approvals/:id/archive' || path === '/approvals/:id/submit' || path === '/approvals/:id/archive') {
    return { expectedVersion: 1, _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/approvals/:id/attachments') {
    return { category: 'site_photo', fileName: 'probe.png', contentType: 'image/png', sizeBytes: 1024, objectKey: `probe/${role ?? 'anon'}.png` };
  }
  // 工单（S3-b）：合法形状探针载荷；不存在 ID + 合法字段，不产生写入
  if (path === '/api/v2/workorders' || path === '/workorders') {
    return {
      equipmentId: 'EQ-00000000000000000000',
      department: '影像科',
      contactPhone: '13800000000',
      title: '权限矩阵探针报修',
      description: '权限矩阵探针报修描述',
      priority: 'normal',
      _idempotencyKey: `matrix-${role ?? 'anon'}`,
    };
  }
  if (path === '/api/v2/workorders/:id' || path === '/workorders/:id') {
    return {
      expectedVersion: 1,
      equipmentId: 'EQ-00000000000000000000',
      department: '影像科',
      contactPhone: '13800000000',
      title: '权限矩阵探针报修',
      description: '权限矩阵探针报修描述',
      priority: 'normal',
      _idempotencyKey: `matrix-${role ?? 'anon'}`,
    };
  }
  if (path === '/api/v2/workorders/:id/dispatch' || path === '/workorders/:id/dispatch') {
    return { expectedVersion: 1, assignedTo: 'USR-T-ENG', dispatchNote: '探针派工', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/workorders/:id/accept' || path === '/api/v2/workorders/:id/arrive' || path === '/api/v2/workorders/:id/close' || path === '/workorders/:id/accept' || path === '/workorders/:id/arrive' || path === '/workorders/:id/close') {
    return { expectedVersion: 1, _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/workorders/:id/complete' || path === '/workorders/:id/complete') {
    return { expectedVersion: 1, completionNote: '探针完工', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/workorders/:id/clinical-accept' || path === '/workorders/:id/clinical-accept') {
    return { expectedVersion: 1, clinicalNote: '探针验收', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  if (path === '/api/v2/workorders/:id/cancel' || path === '/workorders/:id/cancel') {
    return { expectedVersion: 1, cancelReason: '探针取消', _idempotencyKey: `matrix-${role ?? 'anon'}` };
  }
  // 通用附件（S3-e）：不支持的 MIME 探针 → 415（<500），不写库、不依赖存储配置
  if (path === '/api/v2/attachments') {
    return { filename: 'probe.txt', contentType: 'text/plain', sizeBytes: 16, ownerType: 'general' };
  }
  return {};
}

/** 破坏性/改变登录态或表单类路由：矩阵 allow 循环跳过，由 auth 集成测试逐项验证。 */
const SKIP_ALLOW = new Set([
  'POST /api/v2/auth/logout',
  'POST /api/v2/auth/change-password',
  'POST /api/v2/auth/rotate',
  'DELETE /api/v2/auth/sessions/:id',
  'POST /logout',
  'POST /login',
  'POST /change-password',
]);

function headersFor(method: string, path: string, token: string | null): Record<string, string> {
  const base: Record<string, string> = {};
  if (token) base.cookie = `${SESSION_COOKIE}=${token}`;
  if (method !== 'GET') {
    if (path === '/login' || path === '/change-password') base['content-type'] = 'application/x-www-form-urlencoded';
    base['x-requested-with'] = 'XMLHttpRequest';
    base.origin = 'http://localhost:80';
  }
  return base;
}

describe('RBAC 权限矩阵集成（每接口 × 每角色：匿名页面 302 / 匿名 API 401 / 缺权限 403 / 允许通过鉴权）', () => {
  it('匿名：非 public 的 SSR 页面 GET（非 /api/）带 Accept: text/html → 302 到 /login?next=… + no-store；非 public 的 API/POST 路由一律 401 AUTH_SESSION_INVALID；public 路由可访问（非 401/403）', async () => {
    for (const ep of PERMISSION_MATRIX) {
      if (ep.expected.anonymous === 'allow') continue;
      if (ep.method === 'GET' && ep.path === '/api/v2/events') continue; // SSE 在下方单独验证
      const url = concretePath(ep.path, null);
      const isSsrPageGet = ep.method === 'GET' && !ep.path.startsWith('/api/');
      const headers = isSsrPageGet ? { ...headersFor(ep.method, ep.path, null), accept: 'text/html' } : headersFor(ep.method, ep.path, null);
      const res = await h.app.inject({ method: ep.method, url, headers, payload: payloadFor(ep.method, ep.path, null) as never });
      if (isSsrPageGet) {
        expect(res.statusCode, `${ep.method} ${ep.path}`).toBe(302);
        expect(res.headers.location, `${ep.method} ${ep.path}`).toBe(`/login?next=${encodeURIComponent(url)}`);
        expect(res.headers['cache-control'], `${ep.method} ${ep.path}`).toBe('no-store');
      } else {
        expect(res.statusCode, `${ep.method} ${ep.path}`).toBe(401);
        expect(res.json(), `${ep.method} ${ep.path}`).toMatchObject({ success: false, error: { code: 'AUTH_SESSION_INVALID' } });
      }
    }
    for (const ep of PERMISSION_MATRIX.filter((e) => e.expected.anonymous === 'allow')) {
      if (ep.path === '/api/v2/events' || ep.path === '/login') continue; // 登录表单 POST 单独在 auth 集成测试验证
      const res = await h.app.inject({ method: ep.method, url: concretePath(ep.path, null), headers: headersFor(ep.method, ep.path, null), payload: payloadFor(ep.method, ep.path, null) as never });
      expect([401, 403], `${ep.method} ${ep.path} -> ${res.statusCode} ${res.body}`).not.toContain(res.statusCode);
    }
  });

  it('已登录各角色：矩阵期望 deny 的路由返回 403 FORBIDDEN（details.requiredPermission）', async () => {
    const tokens: Record<string, string> = {};
    for (const role of Object.keys(ROLE_USER)) tokens[role] = await login(h.app, ROLE_USER[role]!);
    for (const role of Object.keys(ROLE_USER)) {
      for (const ep of PERMISSION_MATRIX) {
        if (ep.expected[role as Subject] !== 'deny') continue;
        if (ep.method === 'GET' && ep.path === '/api/v2/events') continue;
        const res = await h.app.inject({
          method: ep.method,
          url: concretePath(ep.path, role),
          headers: headersFor(ep.method, ep.path, tokens[role]!),
          payload: payloadFor(ep.method, ep.path, role) as never,
        });
        expect(res.statusCode, `${role} ${ep.method} ${ep.path}`).toBe(403);
        expect(res.json(), `${role} ${ep.method} ${ep.path}`).toMatchObject({ success: false, error: { code: 'FORBIDDEN', details: { requiredPermission: ep.permission } } });
      }
    }
  });

  it('已登录各角色：矩阵期望 allow 的路由通过鉴权（非 401/403；角色权限写路由写入当前种子集合，幂等）', async () => {
    const tokens: Record<string, string> = {};
    for (const role of Object.keys(ROLE_USER)) tokens[role] = await login(h.app, ROLE_USER[role]!);
    for (const role of Object.keys(ROLE_USER)) {
      for (const ep of PERMISSION_MATRIX) {
        if (ep.expected[role as Subject] !== 'allow') continue;
        if (ep.method === 'GET' && ep.path === '/api/v2/events') continue;
        if (SKIP_ALLOW.has(`${ep.method} ${ep.path}`)) continue;
        const payload = ep.path === '/api/v2/roles/:code/permissions' ? { permissions: [...ROLE_PERMISSION_SEED.viewer] } : payloadFor(ep.method, ep.path, role);
        const res = await h.app.inject({
          method: ep.method,
          url: concretePath(ep.path, role),
          headers: headersFor(ep.method, ep.path, tokens[role]!),
          payload: payload as never,
        });
        expect([401, 403], `${role} ${ep.method} ${ep.path} -> ${res.statusCode} ${res.body}`).not.toContain(res.statusCode);
        if (res.statusCode >= 500) throw new Error(`${role} ${ep.method} ${ep.path} -> ${res.statusCode} ${res.body}`);
      }
    }
  });

  it('SSE /api/v2/events：匿名 401；viewer 有 events:read 放行 200（text/event-stream）', async () => {
    const anon = await h.app.inject({ method: 'GET', url: '/api/v2/events' });
    expect(anon.statusCode).toBe(401);
    const token = await login(h.app, 'it_viewer');
    // 真实 HTTP 监听：SSE 长连接会 hijack 响应，inject 会等待连接关闭，故用 http.get 读取首包后立即销毁。
    const address = await h.app.listen({ port: 0, host: '127.0.0.1' });
    let first: { status: number; contentType: string; chunk: string; destroy: () => void } | null = null;
    try {
      const http = await import('node:http');
      first = await new Promise<{ status: number; contentType: string; chunk: string; destroy: () => void }>((resolve, reject) => {
        const req = http.get(`${address}/api/v2/events`, { headers: { cookie: `${SESSION_COOKIE}=${token}` } }, (r) => {
          r.once('data', (c: Buffer) => resolve({ status: r.statusCode ?? 0, contentType: String(r.headers['content-type'] ?? ''), chunk: c.toString('utf8'), destroy: () => { req.destroy(); r.destroy(); } }));
        });
        req.on('error', reject);
      });
      expect(first.status).toBe(200);
      expect(first.contentType).toContain('text/event-stream');
      expect(first.chunk).toContain(': connected');
    } finally {
      first?.destroy();
    }
  });

  it('登录接口幂等键不重放：同 Idempotency-Key 两次登录各自创建独立会话（token 明文绝不入 idempotency_keys）', async () => {
    const idem = `it-login-${Date.now()}`;
    const hdr = { 'x-requested-with': 'XMLHttpRequest', origin: 'http://localhost:80', 'idempotency-key': idem };
    const payload = { username: 'it_engineer', password: 'Test#Passw0rd!2026' };
    const a = await h.app.inject({ method: 'POST', url: '/api/v2/auth/login', headers: hdr, payload });
    const b = await h.app.inject({ method: 'POST', url: '/api/v2/auth/login', headers: hdr, payload });
    expect(a.statusCode).toBe(200);
    expect(b.statusCode).toBe(200);
    const ta = /session=([^;]+)/.exec(String(a.headers['set-cookie'] ?? ''))![1]!;
    const tb = /session=([^;]+)/.exec(String(b.headers['set-cookie'] ?? ''))![1]!;
    expect(ta).not.toBe(tb);
    expect((await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: sessionCookie(ta) })).statusCode).toBe(200);
    expect((await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: sessionCookie(tb) })).statusCode).toBe(200);
    const keys = await h.pool.query(`SELECT count(*)::int AS c FROM idempotency_keys WHERE key = $1`, [sha256Hex(`auth.login:${idem}`)]);
    expect(keys.rows[0].c).toBe(0);
    const leaked = await h.pool.query(`SELECT count(*)::int AS c FROM idempotency_keys WHERE result_body::text LIKE $1 OR result_body::text LIKE $2`, [`%${ta}%`, `%${tb}%`]);
    expect(leaked.rows[0].c).toBe(0);
  });

  it('角色权限变更实时生效（不缓存整文档）：移除 viewer 的 auth:profile:read 后下一次请求 403；恢复后 200', async () => {
    const admin = await login(h.app, 'it_admin');
    const viewer = await login(h.app, 'it_viewer');
    expect((await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: sessionCookie(viewer) })).statusCode).toBe(200);
    const viewerPerms = ROLE_PERMISSION_SEED.viewer.filter((p) => p !== 'auth:profile:read');
    const put = await h.app.inject({ method: 'PUT', url: '/api/v2/roles/viewer/permissions', headers: authHeaders(admin), payload: { permissions: viewerPerms } });
    expect(put.statusCode).toBe(200);
    const denied = await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: sessionCookie(viewer) });
    expect(denied.statusCode).toBe(403);
    expect(denied.json()).toMatchObject({ success: false, error: { code: 'FORBIDDEN', details: { requiredPermission: 'auth:profile:read' } } });
    const restore = await h.app.inject({ method: 'PUT', url: '/api/v2/roles/viewer/permissions', headers: authHeaders(admin), payload: { permissions: [...ROLE_PERMISSION_SEED.viewer] } });
    expect(restore.statusCode).toBe(200);
    expect((await h.app.inject({ method: 'GET', url: '/api/v2/auth/me', headers: sessionCookie(viewer) })).statusCode).toBe(200);
  });

  it('auditor 只读可见性：用户列表返回全部用户 + 真实 total；可查看任意用户详情；写角色 403', async () => {
    const auditor = await login(h.app, 'it_auditor');
    const list = await h.app.inject({ method: 'GET', url: '/api/v2/users?page=1&pageSize=100', headers: sessionCookie(auditor) });
    expect(list.statusCode).toBe(200);
    const body = list.json() as { data: { users: Array<{ id: string }> }; meta: { total: number } };
    const ids = body.data.users.map((u) => u.id);
    expect(ids).toEqual(expect.arrayContaining(['USR-T-ADMIN', 'USR-T-AUD', 'USR-T-ENG', 'USR-T-VIEW', 'USR-0001']));
    expect(body.meta.total).toBeGreaterThanOrEqual(5);
    expect(JSON.stringify(body)).not.toContain('password_hash');
    expect(JSON.stringify(body)).not.toContain('scrypt$');
    const detail = await h.app.inject({ method: 'GET', url: '/api/v2/users/USR-T-ENG', headers: sessionCookie(auditor) });
    expect(detail.statusCode).toBe(200);
    expect((detail.json() as { data: { user: { id: string; roles: string[] } } }).data.user).toMatchObject({ id: 'USR-T-ENG', roles: ['engineer'] });
    const missing = await h.app.inject({ method: 'GET', url: '/api/v2/users/USR-NOPE', headers: sessionCookie(auditor) });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ success: false, error: { code: 'AUTH_USER_NOT_FOUND' } });
    const write = await h.app.inject({ method: 'PUT', url: '/api/v2/users/USR-T-ENG/roles', headers: authHeaders(auditor), payload: { roles: ['admin'] } });
    expect(write.statusCode).toBe(403);
  });
});
