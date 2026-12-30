import { expect } from 'vitest';
import { createHarness, login, authHeaders, sessionCookie, type TestHarness } from './auth-fixture.js';

/**
 * finance 集成测试共享夹具：真实 PG app 角色 + buildApp + 四角色会话（admin/auditor/engineer/viewer）。
 * 每个测试文件独立创建 harness（beforeAll）并在 afterAll 关闭；auth-fixture 负责清理 finance 六表/审计/outbox/幂等键。
 */

export interface ApiResult<T> {
  statusCode: number;
  body: { success: boolean; data?: T; error?: { code: string; message: string; details?: Record<string, unknown> }; meta?: { page: number; pageSize: number; total: number } };
  headers: Record<string, unknown>;
}

export interface ContractItem {
  id: string;
  code: string;
  name: string;
  contractType: string;
  contractTypeLabel: string;
  counterparty: string;
  amount: string;
  startDate: string | null;
  endDate: string | null;
  projectId: string | null;
  projectName: string | null;
  status: string;
  statusLabel: string;
  description: string;
  createdBy: string;
  createdByName: string;
  version: number;
  changeCount: number;
  invoiceCount: number;
  invoicedTotal: string;
  expiryLevel: string;
  expiryLabel: string;
  expiryReason: string;
  daysToExpiry: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface ContractChangeItem {
  id: string;
  contractId: string;
  changeType: string;
  changeTypeLabel: string;
  changeDate: string;
  amountDelta: string;
  reason: string;
  createdBy: string;
  createdByName: string;
  version: number;
}

export interface InvoiceItem {
  id: string;
  direction: string;
  directionLabel: string;
  invoiceNo: string;
  title: string;
  contractId: string | null;
  contractCode: string | null;
  contractName: string | null;
  amountExclTax: string;
  taxRate: string;
  taxAmount: string;
  totalAmount: string;
  issueDate: string;
  status: string;
  statusLabel: string;
  verifiedBy: string | null;
  verifiedByName: string | null;
  verifiedAt: string;
  remark: string;
  createdBy: string;
  createdByName: string;
  version: number;
}

export interface BudgetItem {
  id: string;
  code: string;
  name: string;
  year: number;
  department: string;
  projectId: string | null;
  projectName: string | null;
  category: string;
  categoryLabel: string;
  amount: string;
  executedAmount: string;
  remainingAmount: string;
  executionPercent: number;
  overspend: boolean;
  overspendAmount: string;
  overspendLabel: string;
  status: string;
  statusLabel: string;
  remark: string;
  version: number;
}

export interface AssetItem {
  id: string;
  cardNo: string;
  name: string;
  category: string;
  categoryLabel: string;
  originalValue: string;
  residualRate: string;
  usefulLifeYears: number;
  depreciationMethod: string;
  depreciationMethodLabel: string;
  accumulatedDepreciation: string;
  netBookValue: string;
  startDate: string;
  usingDepartment: string;
  responsiblePerson: string;
  equipmentId: string | null;
  equipmentName: string | null;
  status: string;
  statusLabel: string;
  remark: string;
  version: number;
  entryCount: number;
  lastPeriod: string | null;
}

export interface DepreciationItem {
  id: string;
  assetId: string;
  assetName: string | null;
  assetCardNo: string | null;
  period: string;
  method: string;
  methodLabel: string;
  amount: string;
  accumulatedAfter: string;
  netValueAfter: string;
  note: string;
  createdBy: string;
  createdByName: string;
  version: number;
}

export interface FinanceCtx {
  readonly h: TestHarness;
  readonly admin: string;
  readonly auditor: string;
  readonly engineer: string;
  readonly viewer: string;
  readonly ORIGIN: string;
  call<T = Record<string, unknown>>(
    method: 'GET' | 'POST' | 'PUT',
    url: string,
    token: string | null,
    payload?: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<ApiResult<T>>;
  createContract(overrides?: Record<string, unknown>, token?: string, idem?: string): Promise<ContractItem>;
  createInvoice(overrides?: Record<string, unknown>, token?: string, idem?: string): Promise<InvoiceItem>;
  createBudget(overrides?: Record<string, unknown>, token?: string, idem?: string): Promise<BudgetItem>;
  createAsset(overrides?: Record<string, unknown>, token?: string, idem?: string): Promise<AssetItem>;
  formHeaders(token: string): Record<string, string>;
  postForm(token: string, url: string, payload: string): Promise<{ statusCode: number; location?: string; body: string }>;
  getPage(token: string | null, url: string): Promise<{ statusCode: number; location?: string; body: string }>;
}

let seq = 0;
export function uniq(prefix = 'S5B'): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq}`;
}

/** 唯一业务编号（2–32 位字母数字下划线连字符）。 */
export function uniqCode(prefix = 'C'): string {
  seq += 1;
  return `${prefix}${Date.now().toString(36)}${seq}`;
}

export async function setupFinance(): Promise<FinanceCtx> {
  const h = await createHarness();
  const admin = await login(h.app, 'it_admin');
  const auditor = await login(h.app, 'it_auditor');
  const engineer = await login(h.app, 'it_engineer');
  const viewer = await login(h.app, 'it_viewer');
  const ORIGIN = 'http://localhost:80';

  const call = async <T = Record<string, unknown>>(
    method: 'GET' | 'POST' | 'PUT',
    url: string,
    token: string | null,
    payload?: unknown,
    extraHeaders: Record<string, string> = {},
  ): Promise<ApiResult<T>> => {
    const headers: Record<string, string> = { ...(token ? authHeaders(token) : {}) };
    if (method === 'GET') {
      delete headers['x-requested-with'];
      delete headers.origin;
    }
    for (const [k, v] of Object.entries(extraHeaders)) headers[k] = v;
    const res = await h.app.inject({ method, url, headers, payload: payload as never });
    return { statusCode: res.statusCode, body: res.json() as ApiResult<T>['body'], headers: res.headers as Record<string, unknown> };
  };

  const createContract: FinanceCtx['createContract'] = async (overrides = {}, token = admin, idem) => {
    const res = await call<{ item: ContractItem }>('POST', '/api/v2/finance/contracts', token, { code: uniqCode('CT'), name: uniq('合同'), counterparty: uniq('相对方'), ...overrides }, idem ? { 'idempotency-key': idem } : {});
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return res.body.data!.item;
  };

  const createInvoice: FinanceCtx['createInvoice'] = async (overrides = {}, token = admin, idem) => {
    const res = await call<{ item: InvoiceItem }>('POST', '/api/v2/finance/invoices', token, { invoiceNo: uniqCode('INV'), issueDate: '2026-03-10', ...overrides }, idem ? { 'idempotency-key': idem } : {});
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return res.body.data!.item;
  };

  const createBudget: FinanceCtx['createBudget'] = async (overrides = {}, token = admin, idem) => {
    const res = await call<{ item: BudgetItem }>('POST', '/api/v2/finance/budgets', token, { code: uniqCode('BDG'), name: uniq('预算'), year: 2026, ...overrides }, idem ? { 'idempotency-key': idem } : {});
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return res.body.data!.item;
  };

  const createAsset: FinanceCtx['createAsset'] = async (overrides = {}, token = admin, idem) => {
    const res = await call<{ item: AssetItem }>('POST', '/api/v2/finance/fixed-assets', token, { cardNo: uniqCode('FA'), name: uniq('资产'), startDate: '2026-01-01', ...overrides }, idem ? { 'idempotency-key': idem } : {});
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return res.body.data!.item;
  };

  const formHeaders: FinanceCtx['formHeaders'] = (token) => ({
    cookie: String(sessionCookie(token).cookie ?? ''),
    origin: ORIGIN,
    'content-type': 'application/x-www-form-urlencoded',
  });

  const postForm: FinanceCtx['postForm'] = async (token, url, payload) => {
    const res = await h.app.inject({ method: 'POST', url, headers: formHeaders(token), payload });
    return { statusCode: res.statusCode, location: res.headers.location as string | undefined, body: res.body };
  };

  const getPage: FinanceCtx['getPage'] = async (token, url) => {
    const res = await h.app.inject({ method: 'GET', url, headers: token ? sessionCookie(token) : { accept: 'text/html' } });
    return { statusCode: res.statusCode, location: res.headers.location as string | undefined, body: res.body };
  };

  return { h, admin, auditor, engineer, viewer, ORIGIN, call, createContract, createInvoice, createBudget, createAsset, formHeaders, postForm, getPage };
}
