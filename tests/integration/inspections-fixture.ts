import { expect } from 'vitest';
import { createHarness, login, authHeaders, sessionCookie, type TestHarness } from './auth-fixture.js';

/**
 * inspections 集成测试共享夹具：真实 PG app 角色 + buildApp + 四角色会话（admin/auditor/engineer/viewer）。
 * 设备台账夹具：通过 API 由 admin 创建（巡检计划/任务/风险 equipment_id 外键引用）。
 * 清理由 auth-fixture cleanupTestData 负责（6 张巡检表 + 审计/outbox/幂等键）。
 */

export interface PlanItem {
  seq: number;
  label: string;
  requiredItem: boolean;
}
export interface PlanItemView {
  id: string;
  name: string;
  equipmentId: string;
  equipmentName: string;
  equipmentAssetCode: string;
  departmentId: string | null;
  departmentName: string;
  frequency: string;
  frequencyLabel: string;
  description: string;
  status: string;
  statusLabel: string;
  items: PlanItem[];
  version: number;
  createdAt: string;
  updatedAt: string;
}
export interface TaskItemView {
  seq: number;
  label: string;
  requiredItem: boolean;
  result: string;
  resultLabel: string;
  note: string;
}
export interface TaskItem {
  id: string;
  planId: string | null;
  planName: string;
  equipmentId: string;
  equipmentName: string;
  equipmentAssetCode: string;
  departmentId: string | null;
  departmentName: string;
  assigneeId: string;
  assigneeName: string;
  title: string;
  dueAt: string;
  status: string;
  statusLabel: string;
  startedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string;
  summary: string;
  items: TaskItemView[];
  version: number;
  createdAt: string;
  updatedAt: string;
}
export interface RiskItem {
  id: string;
  taskId: string | null;
  equipmentId: string;
  equipmentName: string;
  equipmentAssetCode: string;
  departmentId: string | null;
  departmentName: string;
  title: string;
  description: string;
  severity: string;
  severityLabel: string;
  status: string;
  statusLabel: string;
  assigneeId: string;
  assigneeName: string;
  dueAt: string | null;
  overdue: boolean;
  processingAt: string | null;
  processingNote: string;
  rectifiedAt: string | null;
  rectificationNote: string;
  rectifiedBy: string | null;
  rectifiedByName: string;
  verifiedAt: string | null;
  verifiedBy: string | null;
  verifiedByName: string;
  verifyNote: string;
  closedAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}
export interface RiskLogItem {
  id: string;
  riskId: string;
  riskVersion: number;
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

export interface ApiResult<T> {
  statusCode: number;
  body: { success: boolean; data?: T; error?: { code: string; message: string; details?: Record<string, unknown> } };
  headers: Record<string, unknown>;
}

export interface InspectionsCtx {
  readonly h: TestHarness;
  readonly admin: string;
  readonly auditor: string;
  readonly engineer: string;
  readonly viewer: string;
  readonly ORIGIN: string;
  readonly equipmentId: string;
  readonly equipment2Id: string;
  readonly engineerUserId: string;
  readonly adminUserId: string;
  call<T = Record<string, unknown>>(
    method: 'GET' | 'POST' | 'PUT',
    url: string,
    token: string | null,
    payload?: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<ApiResult<T>>;
  createPlan(overrides?: Record<string, unknown>, token?: string, idem?: string): Promise<PlanItemView>;
  createTask(overrides?: Record<string, unknown>, token?: string, idem?: string): Promise<TaskItem>;
  createRisk(overrides?: Record<string, unknown>, token?: string, idem?: string): Promise<RiskItem>;
  riskLogs(id: string, token?: string): Promise<RiskLogItem[]>;
  /** 走任务主链到 in_progress（start），返回当前任务与版本。 */
  startTask(id: string, version: number, token?: string): Promise<{ item: TaskItem; version: number }>;
  formHeaders(token: string): Record<string, string>;
  postForm(token: string, url: string, payload: string): Promise<{ statusCode: number; location?: string; body: string }>;
  getPage(token: string | null, url: string): Promise<{ statusCode: number; location?: string; body: string }>;
}

let seq = 0;
export function uniqueName(prefix = '巡检'): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq}`;
}

let codeSeq = 0;
export function uniqueAssetCode(prefix = 'ISEQ'): string {
  codeSeq += 1;
  return `${prefix}-${Date.now().toString(36)}-${codeSeq}`.toUpperCase();
}

export function futureDue(hours = 24): string {
  return new Date(Date.now() + hours * 3600 * 1000).toISOString();
}
export function pastDue(hours = 24): string {
  return new Date(Date.now() - hours * 3600 * 1000).toISOString();
}

export async function setupInspections(): Promise<InspectionsCtx> {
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

  const createEq = async (name: string): Promise<string> => {
    const res = await h.app.inject({
      method: 'POST',
      url: '/api/v2/equipment',
      headers: authHeaders(admin),
      payload: { assetCode: uniqueAssetCode(), name, assetKind: 'medical', categoryId: 'imaging' },
    });
    expect(res.statusCode, res.body).toBe(200);
    return (res.json() as { data: { item: { id: string } } }).data.item.id;
  };
  const equipmentId = await createEq('巡检夹具 DR 主机');
  const equipment2Id = await createEq('巡检夹具 CT 主机');

  const users = await h.pool.query<{ id: string; username: string }>(`SELECT id, username FROM users WHERE username IN ('it_engineer','it_admin')`);
  const engineerUserId = users.rows.find((u) => u.username === 'it_engineer')!.id;
  const adminUserId = users.rows.find((u) => u.username === 'it_admin')!.id;

  const createPlan: InspectionsCtx['createPlan'] = async (overrides = {}, token = admin, idem) => {
    const res = await call<{ item: PlanItemView }>(
      'POST',
      '/api/v2/inspections/plans',
      token,
      {
        name: uniqueName('巡检计划'),
        equipmentId,
        frequency: 'monthly',
        description: '例行巡检计划',
        items: [{ label: '外观与附件完整', requiredItem: true }, { label: '电源与线缆正常', requiredItem: false }],
        ...overrides,
      },
      idem ? { 'idempotency-key': idem } : {},
    );
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return res.body.data!.item;
  };

  const createTask: InspectionsCtx['createTask'] = async (overrides = {}, token = admin, idem) => {
    const res = await call<{ item: TaskItem }>(
      'POST',
      '/api/v2/inspections/tasks',
      token,
      {
        equipmentId,
        assigneeId: engineerUserId,
        title: uniqueName('巡检任务'),
        dueAt: futureDue(),
        items: [{ label: '外观与附件完整', requiredItem: true }, { label: '电源与线缆正常', requiredItem: false }],
        ...overrides,
      },
      idem ? { 'idempotency-key': idem } : {},
    );
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return res.body.data!.item;
  };

  const createRisk: InspectionsCtx['createRisk'] = async (overrides = {}, token = admin, idem) => {
    const res = await call<{ item: RiskItem }>(
      'POST',
      '/api/v2/inspection-risks',
      token,
      { equipmentId, title: uniqueName('风险'), description: '巡检发现异常', severity: 'high', assigneeId: engineerUserId, dueAt: futureDue(), ...overrides },
      idem ? { 'idempotency-key': idem } : {},
    );
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return res.body.data!.item;
  };

  const riskLogs: InspectionsCtx['riskLogs'] = async (id, token = admin) => {
    const res = await call<{ items: RiskLogItem[] }>('GET', `/api/v2/inspection-risks/${id}/logs`, token);
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return res.body.data!.items;
  };

  const startTask: InspectionsCtx['startTask'] = async (id, version, token = admin) => {
    const res = await call<{ item: TaskItem }>('POST', `/api/v2/inspections/tasks/${id}/start`, token, { expectedVersion: version });
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return { item: res.body.data!.item, version: res.body.data!.item.version };
  };

  const formHeaders: InspectionsCtx['formHeaders'] = (token) => ({
    cookie: String(sessionCookie(token).cookie ?? ''),
    origin: ORIGIN,
    'content-type': 'application/x-www-form-urlencoded',
  });
  const postForm: InspectionsCtx['postForm'] = async (token, url, payload) => {
    const res = await h.app.inject({ method: 'POST', url, headers: formHeaders(token), payload });
    return { statusCode: res.statusCode, location: res.headers.location as string | undefined, body: res.body };
  };
  const getPage: InspectionsCtx['getPage'] = async (token, url) => {
    const res = await h.app.inject({ method: 'GET', url, headers: token ? sessionCookie(token) : { accept: 'text/html' } });
    return { statusCode: res.statusCode, location: res.headers.location as string | undefined, body: res.body };
  };

  return {
    h, admin, auditor, engineer, viewer, ORIGIN, equipmentId, equipment2Id, engineerUserId, adminUserId,
    call, createPlan, createTask, createRisk, riskLogs, startTask, formHeaders, postForm, getPage,
  };
}
