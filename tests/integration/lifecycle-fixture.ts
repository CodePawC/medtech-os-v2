import { expect } from 'vitest';
import { createHarness, login, authHeaders, sessionCookie, type TestHarness } from './auth-fixture.js';

/**
 * lifecycle 集成测试共享夹具：真实 PG app 角色 + buildApp + 四角色会话（admin/auditor/engineer/viewer）。
 * 基础档案夹具：科室/供应商/两台设备（经 API 由 admin 创建，lifecycle 各表对 equipment/departments/suppliers/users 为 RESTRICT）。
 * 清理由 auth-fixture cleanupTestData 负责（12 张 lifecycle 表 + 审计/outbox/幂等键）。
 */

export interface ApiResult<T> {
  statusCode: number;
  body: { success: boolean; data?: T; error?: { code: string; message: string; details?: Record<string, unknown> }; meta?: { page: number; pageSize: number; total: number } };
  headers: Record<string, unknown>;
}

export interface MaintenancePlanItem {
  id: string;
  name: string;
  equipmentId: string;
  equipmentName: string;
  equipmentAssetCode: string;
  supplierId: string | null;
  supplierName: string;
  frequency: string;
  frequencyLabel: string;
  nextDueDate: string | null;
  overdue: boolean;
  description: string;
  status: string;
  statusLabel: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}
export interface MaintenanceRecordItem {
  id: string;
  planId: string | null;
  planName: string;
  equipmentId: string;
  equipmentName: string;
  maintenanceType: string;
  maintenanceTypeLabel: string;
  performedOn: string;
  performedByName: string;
  cost: string;
  summary: string;
  status: string;
  statusLabel: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}
export interface MandatoryItem {
  id: string;
  equipmentId: string;
  inspectionType: string;
  cycleMonths: number;
  lastInspectedOn: string | null;
  nextDueOn: string | null;
  certificateNo: string;
  agencyName: string;
  result: string;
  resultLabel: string;
  status: string;
  statusLabel: string;
  overdue: boolean;
  note: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}
export interface InstrumentItem {
  id: string;
  code: string;
  name: string;
  equipmentId: string | null;
  departmentId: string | null;
  model: string;
  rangeText: string;
  accuracyClass: string;
  calibrationCycleMonths: number;
  lastCalibratedOn: string | null;
  nextDueOn: string | null;
  status: string;
  statusLabel: string;
  overdue: boolean;
  note: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}
export interface CalibrationItem {
  id: string;
  instrumentId: string;
  calibratedOn: string;
  result: string;
  resultLabel: string;
  certificateNo: string;
  agencyName: string;
  cost: string;
  calibratedBy: string;
  calibratedByName: string;
  note: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}
export interface ScrapItem {
  id: string;
  equipmentId: string;
  equipmentName: string;
  approvalId: string | null;
  reason: string;
  appraisalNote: string;
  salvageValue: string;
  suggestedMethod: string;
  suggestedMethodLabel: string;
  status: string;
  statusLabel: string;
  decidedAt: string | null;
  decidedBy: string | null;
  decidedByName: string;
  decisionNote: string;
  createdBy: string;
  disposal: { id: string; scrapRequestId: string; disposedOn: string; disposalMethod: string; disposalMethodLabel: string; salvageIncome: string; handledBy: string; handledByName: string; remark: string; version: number } | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}
export interface LoanItem {
  id: string;
  equipmentId: string;
  equipmentName: string;
  fromDepartmentId: string | null;
  fromDepartmentName: string;
  toDepartmentId: string | null;
  toDepartmentName: string;
  borrowerName: string;
  borrowerPhone: string;
  reason: string;
  loanedOn: string | null;
  dueOn: string;
  returnedOn: string | null;
  status: string;
  statusLabel: string;
  overdue: boolean;
  approvalId: string | null;
  extensionCount: number;
  createdBy: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}
export interface LoanEventItem {
  id: string;
  loanId: string;
  loanVersion: number;
  action: string;
  actionLabel: string;
  fromStatus: string | null;
  fromStatusLabel: string;
  toStatus: string;
  toStatusLabel: string;
  operatorId: string;
  operatorName: string;
  comment: string;
  decidedAt: string;
}
export interface SparePartItem {
  id: string;
  code: string;
  name: string;
  specification: string;
  unit: string;
  category: string;
  safetyStock: number;
  unitPrice: string;
  status: string;
  statusLabel: string;
  quantity: number;
  location: string;
  stockVersion: number;
  lowStock: boolean;
  note: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}
export interface MovementItem {
  id: string;
  partId: string;
  partName: string;
  movementType: string;
  movementTypeLabel: string;
  quantity: number;
  stockBefore: number;
  stockAfter: number;
  refType: string;
  refId: string;
  remark: string;
  operatorId: string;
  operatorName: string;
  createdAt: string;
}

export interface LifecycleCtx {
  readonly h: TestHarness;
  readonly admin: string;
  readonly auditor: string;
  readonly engineer: string;
  readonly viewer: string;
  readonly ORIGIN: string;
  readonly equipmentId: string;
  readonly equipment2Id: string;
  readonly departmentId: string;
  readonly department2Id: string;
  readonly supplierId: string;
  readonly engineerUserId: string;
  readonly adminUserId: string;
  call<T = Record<string, unknown>>(
    method: 'GET' | 'POST' | 'PUT',
    url: string,
    token: string | null,
    payload?: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<ApiResult<T>>;
  createPlan(overrides?: Record<string, unknown>, token?: string, idem?: string): Promise<MaintenancePlanItem>;
  createMandatory(overrides?: Record<string, unknown>, token?: string, idem?: string): Promise<MandatoryItem>;
  createInstrument(overrides?: Record<string, unknown>, token?: string, idem?: string): Promise<InstrumentItem>;
  createScrap(overrides?: Record<string, unknown>, token?: string, idem?: string): Promise<ScrapItem>;
  createLoan(overrides?: Record<string, unknown>, token?: string, idem?: string): Promise<LoanItem>;
  createSparePart(overrides?: Record<string, unknown>, token?: string, idem?: string): Promise<SparePartItem>;
  formHeaders(token: string): Record<string, string>;
  postForm(token: string, url: string, payload: string): Promise<{ statusCode: number; location?: string; body: string }>;
  getPage(token: string | null, url: string): Promise<{ statusCode: number; location?: string; body: string }>;
}

let seq = 0;
export function uniq(prefix = 'LC'): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq}`;
}
let codeSeq = 0;
export function uniqCode(prefix = 'LC'): string {
  codeSeq += 1;
  return `${prefix}${Date.now().toString(36)}${codeSeq}`.toUpperCase().slice(0, 30);
}

export async function setupLifecycle(): Promise<LifecycleCtx> {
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
      delete headers['origin'];
    }
    for (const [k, v] of Object.entries(extraHeaders)) headers[k] = v;
    const res = await h.app.inject({ method, url, headers, payload: payload as never });
    return { statusCode: res.statusCode, body: res.json() as ApiResult<T>['body'], headers: res.headers as Record<string, unknown> };
  };

  const createEq = async (name: string, departmentId?: string, supplierId?: string): Promise<string> => {
    const res = await h.app.inject({
      method: 'POST',
      url: '/api/v2/equipment',
      headers: authHeaders(admin),
      payload: {
        assetCode: `EQ${uniqCode('L')}`, name, assetKind: 'medical', categoryId: 'imaging',
        ...(departmentId ? { departmentId } : {}), ...(supplierId ? { supplierId } : {}),
      },
    });
    expect(res.statusCode, res.body).toBe(200);
    return (res.json() as { data: { item: { id: string } } }).data.item.id;
  };

  const dep = await h.app.inject({ method: 'POST', url: '/api/v2/master-data/departments', headers: authHeaders(admin), payload: { code: uniqCode('DP'), name: '生命周期测试科室' } });
  expect(dep.statusCode, dep.body).toBe(200);
  const departmentId = (dep.json() as { data: { item: { id: string } } }).data.item.id;
  const dep2 = await h.app.inject({ method: 'POST', url: '/api/v2/master-data/departments', headers: authHeaders(admin), payload: { code: uniqCode('DP'), name: '生命周期借入科室' } });
  expect(dep2.statusCode, dep2.body).toBe(200);
  const department2Id = (dep2.json() as { data: { item: { id: string } } }).data.item.id;
  const sup = await h.app.inject({ method: 'POST', url: '/api/v2/master-data/suppliers', headers: authHeaders(admin), payload: { code: uniqCode('SP'), name: '生命周期测试供应商' } });
  expect(sup.statusCode, sup.body).toBe(200);
  const supplierId = (sup.json() as { data: { item: { id: string } } }).data.item.id;

  const equipmentId = await createEq('生命周期夹具 DR 主机', departmentId, supplierId);
  const equipment2Id = await createEq('生命周期夹具 CT 主机', departmentId, supplierId);

  const users = await h.pool.query<{ id: string; username: string }>(`SELECT id, username FROM users WHERE username IN ('it_engineer','it_admin')`);
  const engineerUserId = users.rows.find((u) => u.username === 'it_engineer')!.id;
  const adminUserId = users.rows.find((u) => u.username === 'it_admin')!.id;

  const createPlan: LifecycleCtx['createPlan'] = async (overrides = {}, token = admin, idem) => {
    const res = await call<{ item: MaintenancePlanItem }>(
      'POST',
      '/api/v2/lifecycle/maintenance/plans',
      token,
      { name: uniq('维保计划'), equipmentId, supplierId, frequency: 'quarterly', description: '例行维保', ...overrides },
      idem ? { 'idempotency-key': idem } : {},
    );
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return res.body.data!.item;
  };

  const createMandatory: LifecycleCtx['createMandatory'] = async (overrides = {}, token = admin, idem) => {
    const res = await call<{ item: MandatoryItem }>(
      'POST',
      '/api/v2/lifecycle/mandatory',
      token,
      { equipmentId, inspectionType: uniq('压力容器定期检验'), cycleMonths: 12, ...overrides },
      idem ? { 'idempotency-key': idem } : {},
    );
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return res.body.data!.item;
  };

  const createInstrument: LifecycleCtx['createInstrument'] = async (overrides = {}, token = admin, idem) => {
    const res = await call<{ item: InstrumentItem }>(
      'POST',
      '/api/v2/lifecycle/instruments',
      token,
      { code: uniqCode('MI'), name: '电子血压计', equipmentId, departmentId, ...overrides },
      idem ? { 'idempotency-key': idem } : {},
    );
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return res.body.data!.item;
  };

  const createScrap: LifecycleCtx['createScrap'] = async (overrides = {}, token = admin, idem) => {
    const res = await call<{ item: ScrapItem }>(
      'POST',
      '/api/v2/lifecycle/scrap',
      token,
      { equipmentId, reason: uniq('球管老化'), salvageValue: 100, ...overrides },
      idem ? { 'idempotency-key': idem } : {},
    );
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return res.body.data!.item;
  };

  const createLoan: LifecycleCtx['createLoan'] = async (overrides = {}, token = admin, idem) => {
    const res = await call<{ item: LoanItem }>(
      'POST',
      '/api/v2/lifecycle/loans',
      token,
      { equipmentId, fromDepartmentId: departmentId, toDepartmentId: department2Id, borrowerName: '张三', borrowerPhone: '13800000000', reason: uniq('急诊应急'), dueOn: '2027-06-30', ...overrides },
      idem ? { 'idempotency-key': idem } : {},
    );
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return res.body.data!.item;
  };

  const createSparePart: LifecycleCtx['createSparePart'] = async (overrides = {}, token = admin, idem) => {
    const res = await call<{ item: SparePartItem }>(
      'POST',
      '/api/v2/lifecycle/spare-parts',
      token,
      { code: uniqCode('PT'), name: uniq('球管'), unitPrice: 100, safetyStock: 2, ...overrides },
      idem ? { 'idempotency-key': idem } : {},
    );
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return res.body.data!.item;
  };

  const formHeaders: LifecycleCtx['formHeaders'] = (token) => ({
    cookie: String(sessionCookie(token).cookie ?? ''),
    origin: ORIGIN,
    'content-type': 'application/x-www-form-urlencoded',
  });
  const postForm: LifecycleCtx['postForm'] = async (token, url, payload) => {
    const res = await h.app.inject({ method: 'POST', url, headers: formHeaders(token), payload });
    return { statusCode: res.statusCode, location: res.headers.location as string | undefined, body: res.body };
  };
  const getPage: LifecycleCtx['getPage'] = async (token, url) => {
    const res = await h.app.inject({ method: 'GET', url, headers: token ? sessionCookie(token) : { accept: 'text/html' } });
    return { statusCode: res.statusCode, location: res.headers.location as string | undefined, body: res.body };
  };

  return {
    h, admin, auditor, engineer, viewer, ORIGIN, equipmentId, equipment2Id, departmentId, department2Id, supplierId, engineerUserId, adminUserId,
    call, createPlan, createMandatory, createInstrument, createScrap, createLoan, createSparePart, formHeaders, postForm, getPage,
  };
}
