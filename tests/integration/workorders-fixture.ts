import { expect } from 'vitest';
import { createHarness, login, authHeaders, sessionCookie, type TestHarness } from './auth-fixture.js';

/**
 * workorders 集成测试共享夹具：真实 PG app 角色 + buildApp + 四角色会话（admin/auditor/engineer/viewer）。
 * 每个测试文件独立创建 harness（beforeAll）并在 afterAll 关闭；auth-fixture 负责清理 workorders/workorder_history/审计/outbox/幂等键。
 * 设备台账夹具：通过 API 由 admin 创建（需要 1 条医疗设备，工单 equipment_id 外键引用）。
 */

export interface WorkorderItem {
  id: string;
  equipmentId: string;
  equipmentName: string;
  equipmentAssetCode: string;
  reporterId: string;
  reporterName: string;
  department: string;
  contactPhone: string;
  title: string;
  description: string;
  priority: string;
  priorityLabel: string;
  status: string;
  statusLabel: string;
  assignedTo: string | null;
  assignedToName: string;
  dispatchNote: string;
  dispatchedAt: string | null;
  acceptedAt: string | null;
  arrivedAt: string | null;
  completedAt: string | null;
  completionNote: string;
  clinicallyAcceptedAt: string | null;
  clinicalNote: string;
  closedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface WorkorderHistoryItem {
  id: string;
  workorderId: string;
  workorderVersion: number;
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

export interface WorkordersCtx {
  readonly h: TestHarness;
  readonly admin: string;
  readonly auditor: string;
  readonly engineer: string;
  readonly viewer: string;
  readonly ORIGIN: string;
  /** 主设备 ID（admin 创建的医疗设备）。 */
  readonly equipmentId: string;
  /** 另一台设备 ID（用于编辑换设备）。 */
  readonly equipment2Id: string;
  /** engineer 用户 ID（可派工对象）。 */
  readonly engineerUserId: string;
  call<T = Record<string, unknown>>(
    method: 'GET' | 'POST' | 'PUT',
    url: string,
    token: string | null,
    payload?: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<ApiResult<T>>;
  createWorkorder(overrides?: Record<string, unknown>, token?: string, idem?: string): Promise<WorkorderItem>;
  /** 走完整主链到指定状态（create + 各步流转），返回当前工单（版本递增）。 */
  advance(id: string, to: 'pending_dispatch' | 'dispatched' | 'accepted' | 'arrived' | 'completed' | 'clinically_accepted' | 'closed', version: number, token?: string): Promise<{ item: WorkorderItem; version: number }>;
  history(id: string, token?: string): Promise<WorkorderHistoryItem[]>;
  formHeaders(token: string): Record<string, string>;
  postForm(token: string, url: string, payload: string): Promise<{ statusCode: number; location?: string; body: string }>;
  getPage(token: string | null, url: string): Promise<{ statusCode: number; location?: string; body: string }>;
}

let seq = 0;
export function uniqueTitle(prefix = '工单'): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq}`;
}

let codeSeq = 0;
export function uniqueAssetCode(prefix = 'WOEQ'): string {
  codeSeq += 1;
  return `${prefix}-${Date.now().toString(36)}-${codeSeq}`.toUpperCase();
}

export async function setupWorkorders(): Promise<WorkordersCtx> {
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

  // 设备台账夹具（equipment 外键引用；admin 有 equipment:write）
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
  const equipmentId = await createEq('工单夹具 DR 主机');
  const equipment2Id = await createEq('工单夹具 CT 主机');

  const users = await h.pool.query<{ id: string }>(`SELECT id FROM users WHERE username = 'it_engineer'`);
  const engineerUserId = users.rows[0]!.id;

  const createWorkorder: WorkordersCtx['createWorkorder'] = async (overrides = {}, token = admin, idem) => {
    const res = await call<{ item: WorkorderItem }>(
      'POST',
      '/api/v2/workorders',
      token,
      { equipmentId, title: uniqueTitle(), description: '设备无法开机，需现场检查', ...overrides },
      idem ? { 'idempotency-key': idem } : {},
    );
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return res.body.data!.item;
  };

  const history: WorkordersCtx['history'] = async (id, token = admin) => {
    const res = await call<{ items: WorkorderHistoryItem[] }>('GET', `/api/v2/workorders/${id}/history`, token);
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return res.body.data!.items;
  };

  const advance: WorkordersCtx['advance'] = async (id, to, version, token = admin) => {
    let v = version;
    const step = async (suffix: string, payload: Record<string, unknown>): Promise<WorkorderItem> => {
      const res = await call<{ item: WorkorderItem }>('POST', `/api/v2/workorders/${id}/${suffix}`, token, { expectedVersion: v, ...payload });
      expect(res.statusCode, `${suffix}: ${JSON.stringify(res.body)}`).toBe(200);
      v = res.body.data!.item.version;
      return res.body.data!.item;
    };
    if (to === 'pending_dispatch') {
      const got = await call<{ item: WorkorderItem }>('GET', `/api/v2/workorders/${id}`, token);
      return { item: got.body.data!.item, version: v };
    }
    let item = await step('dispatch', { assignedTo: engineerUserId, dispatchNote: '请尽快处理' });
    if (to === 'dispatched') return { item, version: v };
    item = await step('accept', {});
    if (to === 'accepted') return { item, version: v };
    item = await step('arrive', {});
    if (to === 'arrived') return { item, version: v };
    item = await step('complete', { completionNote: '更换电源模块后恢复' });
    if (to === 'completed') return { item, version: v };
    item = await step('clinical-accept', { clinicalNote: '临床确认可正常使用' });
    if (to === 'clinically_accepted') return { item, version: v };
    item = await step('close', {});
    return { item, version: v };
  };

  const formHeaders: WorkordersCtx['formHeaders'] = (token) => ({
    cookie: String(sessionCookie(token).cookie ?? ''),
    origin: ORIGIN,
    'content-type': 'application/x-www-form-urlencoded',
  });

  const postForm: WorkordersCtx['postForm'] = async (token, url, payload) => {
    const res = await h.app.inject({ method: 'POST', url, headers: formHeaders(token), payload });
    return { statusCode: res.statusCode, location: res.headers.location as string | undefined, body: res.body };
  };

  const getPage: WorkordersCtx['getPage'] = async (token, url) => {
    const res = await h.app.inject({ method: 'GET', url, headers: token ? sessionCookie(token) : { accept: 'text/html' } });
    return { statusCode: res.statusCode, location: res.headers.location as string | undefined, body: res.body };
  };

  return {
    h, admin, auditor, engineer, viewer, ORIGIN, equipmentId, equipment2Id, engineerUserId,
    call, createWorkorder, advance, history, formHeaders, postForm, getPage,
  };
}
