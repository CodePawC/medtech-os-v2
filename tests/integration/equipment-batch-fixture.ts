/**
 * P6 医械入库批次集成测试共享夹具（真实 PG app 角色 + buildApp + 会话）：
 * 类型、API/表单/页面请求助手、批次与设备创建助手、无内联脚本断言。
 * 测试用例拆分在 equipment-batch.test.ts（API/批量入库/设备关联）与 equipment-batch-ssr.test.ts（SSR）。
 */
import { expect, beforeAll, afterAll } from 'vitest';
import { createHarness, login, authHeaders, sessionCookie, type TestHarness } from './auth-fixture.js';

export interface BatchItem {
  id: string;
  batchNo: string;
  intakeDate: string;
  supplierId: string | null;
  supplierName: string | null;
  departmentId: string | null;
  departmentName: string | null;
  itemCount: number;
  totalAmount: string;
  status: string;
  statusLabel: string;
  remark: string;
  createdBy: string;
  createdByName: string;
  version: number;
}

export interface EquipmentItem {
  id: string;
  assetCode: string;
  name: string;
  categoryId: string;
  status: string;
  statusLabel: string;
  purchaseAmount: string | null;
  intakeBatchId: string | null;
  intakeBatchNo: string | null;
  version: number;
}

export type Api<T> = {
  success: boolean;
  data: T;
  meta?: { page: number; pageSize: number; total: number };
  error?: { code: string; message: string; details?: Record<string, unknown> };
};

export interface BatchCtx {
  readonly h: TestHarness;
  readonly admin: string;
  readonly auditor: string;
  readonly engineer: string;
  readonly viewer: string;
  readonly depId: string;
  readonly supId: string;
  readonly ORIGIN: string;
  uniq(prefix: string): string;
  api<T = Record<string, unknown>>(method: 'GET' | 'POST' | 'PUT', url: string, token: string | null, payload?: unknown, extra?: Record<string, string>): Promise<{ statusCode: number; headers: Record<string, unknown>; body: Api<T> }>;
  createBatch(token: string, payload?: Record<string, unknown>, idem?: string): Promise<BatchItem>;
  row(overrides?: Record<string, unknown>): Record<string, unknown>;
  createEquipment(token: string, payload?: Record<string, unknown>, idem?: string): Promise<{ statusCode: number; headers: Record<string, unknown>; body: Api<{ item: EquipmentItem }> }>;
  updatePayload(item: EquipmentItem, overrides?: Record<string, unknown>): Record<string, unknown>;
  postForm(token: string, url: string, payload: string | Record<string, string>): Promise<{ statusCode: number; location?: string; body: string }>;
  getPage(token: string | null, url: string): Promise<{ statusCode: number; location?: string; body: string }>;
}

export function noInline(body: string): void {
  expect(body).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
  expect(body).not.toMatch(/\son[a-z]+\s*=\s*["']/i);
  expect(body).not.toMatch(/\shx-on[a-z:-]*\s*=/i);
  expect(body).not.toMatch(/\shx-vals\s*=\s*["']js:/i);
  expect(body).not.toMatch(/\sstyle\s*=\s*["']/i);
}

/** 在测试文件顶层调用：注册 beforeAll/afterAll 并返回延迟初始化的上下文访问器。 */
export function setupBatchSuite(): () => BatchCtx {
  let ctx: BatchCtx | null = null;
  beforeAll(async () => {
    const h = await createHarness();
    const admin = await login(h.app, 'it_admin');
    const auditor = await login(h.app, 'it_auditor');
    const engineer = await login(h.app, 'it_engineer');
    const viewer = await login(h.app, 'it_viewer');
    const dep = await h.app.inject({ method: 'POST', url: '/api/v2/master-data/departments', headers: authHeaders(admin), payload: { code: `BQD${Date.now().toString(36)}`.toUpperCase(), name: '批次测试科室' } });
    const depId = (dep.json() as { data: { item: { id: string } } }).data.item.id;
    const sup = await h.app.inject({ method: 'POST', url: '/api/v2/master-data/suppliers', headers: authHeaders(admin), payload: { code: `BQS${Date.now().toString(36)}`.toUpperCase(), name: '批次测试供应商' } });
    const supId = (sup.json() as { data: { item: { id: string } } }).data.item.id;
    const ORIGIN = 'http://localhost:80';
    let seq = 0;
    const uniq = (prefix: string): string => {
      seq += 1;
      return `${prefix}-${Date.now().toString(36)}-${seq}`.toUpperCase();
    };
    const api: BatchCtx['api'] = async (method, url, token, payload, extra = {}) => {
      const headers: Record<string, string> = { ...(token ? authHeaders(token) : {}) };
      if (method === 'GET') {
        delete headers['x-requested-with'];
        delete headers.origin;
      }
      Object.assign(headers, extra);
      const res = await h.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as never } : {}) });
      return { statusCode: res.statusCode, headers: res.headers as Record<string, unknown>, body: res.json() as never };
    };
    const createBatch: BatchCtx['createBatch'] = async (token, payload = {}, idem) => {
      const res = await api<{ item: BatchItem }>('POST', '/api/v2/equipment/intake-batches', token, { intakeDate: '2026-01-02', ...payload }, idem ? { 'idempotency-key': idem } : {});
      expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
      return res.body.data.item;
    };
    const row: BatchCtx['row'] = (overrides = {}) => ({
      assetCode: uniq('EQ-B'),
      name: '批次入库设备',
      categoryId: 'imaging',
      model: 'X-100',
      purchaseAmount: '1000.50',
      ...overrides,
    });
    const createEquipment: BatchCtx['createEquipment'] = async (token, payload = {}, idem) =>
      api<{ item: EquipmentItem }>('POST', '/api/v2/equipment', token, {
        assetCode: uniq('EQ-E'),
        name: '批次关联设备',
        categoryId: 'imaging',
        purchaseAmount: '200.00',
        ...payload,
      }, idem ? { 'idempotency-key': idem } : {});
    const updatePayload: BatchCtx['updatePayload'] = (item, overrides = {}) => ({
      expectedVersion: item.version,
      name: item.name,
      categoryId: item.categoryId,
      status: item.status,
      purchaseAmount: item.purchaseAmount ?? '',
      ...overrides,
    });
    const postForm: BatchCtx['postForm'] = async (token, url, payload) => {
      const body = typeof payload === 'string' ? payload : new URLSearchParams(payload).toString();
      const headers = { cookie: String(sessionCookie(token).cookie ?? ''), origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' };
      const res = await h.app.inject({ method: 'POST', url, headers, payload: body });
      return { statusCode: res.statusCode, location: res.headers.location as string | undefined, body: res.body };
    };
    const getPage: BatchCtx['getPage'] = async (token, url) => {
      const res = await h.app.inject({ method: 'GET', url, headers: token ? { ...sessionCookie(token), accept: 'text/html' } : { accept: 'text/html' } });
      return { statusCode: res.statusCode, location: res.headers.location as string | undefined, body: res.body };
    };
    ctx = { h, admin, auditor, engineer, viewer, depId, supId, ORIGIN, uniq, api, createBatch, row, createEquipment, updatePayload, postForm, getPage };
  });
  afterAll(async () => {
    if (ctx) await ctx.h.close();
  });
  return () => {
    if (!ctx) throw new Error('batch suite not initialized');
    return ctx;
  };
}
