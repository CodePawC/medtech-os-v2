import { expect } from 'vitest';
import { createHarness, login, authHeaders, sessionCookie, type TestHarness } from './auth-fixture.js';

/**
 * notices 集成测试共享夹具：真实 PG app 角色 + buildApp + 四角色会话（admin/auditor/engineer/viewer）。
 * 每个测试文件独立创建 harness（beforeAll）并在 afterAll 关闭；auth-fixture 负责清理 notices/notice_reads/审计/outbox/幂等键。
 */

export interface NoticeItem {
  id: string;
  title: string;
  category: string;
  categoryLabel: string;
  level: string;
  levelLabel: string;
  content: string;
  isPinned: boolean;
  status: string;
  statusLabel: string;
  publishAt: string | null;
  expireAt: string | null;
  createdBy: string;
  createdByName: string;
  version: number;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApiResult<T> {
  statusCode: number;
  body: { success: boolean; data?: T; error?: { code: string; message: string; details?: Record<string, unknown> } };
  headers: Record<string, unknown>;
}

export interface NoticesCtx {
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
  createNotice(overrides?: Record<string, unknown>, token?: string, idem?: string): Promise<NoticeItem>;
  publishNotice(id: string, expectedVersion: number, token?: string, idem?: string): Promise<ApiResult<{ item: NoticeItem }>>;
  archiveNotice(id: string, expectedVersion: number, token?: string): Promise<ApiResult<{ item: NoticeItem }>>;
  formHeaders(token: string): Record<string, string>;
  postForm(token: string, url: string, payload: string): Promise<{ statusCode: number; location?: string; body: string }>;
  getPage(token: string | null, url: string): Promise<{ statusCode: number; location?: string; body: string }>;
}

let seq = 0;
export function uniqueTitle(prefix = '公告'): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq}`;
}

export async function setupNotices(): Promise<NoticesCtx> {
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

  const createNotice: NoticesCtx['createNotice'] = async (overrides = {}, token = admin, idem) => {
    const res = await call<{ item: NoticeItem }>('POST', '/api/v2/notices', token, { title: uniqueTitle(), ...overrides }, idem ? { 'idempotency-key': idem } : {});
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return res.body.data!.item;
  };

  const publishNotice: NoticesCtx['publishNotice'] = (id, expectedVersion, token = admin, idem) =>
    call<{ item: NoticeItem }>('POST', `/api/v2/notices/${id}/publish`, token, { expectedVersion }, idem ? { 'idempotency-key': idem } : {});

  const archiveNotice: NoticesCtx['archiveNotice'] = (id, expectedVersion, token = admin) =>
    call<{ item: NoticeItem }>('POST', `/api/v2/notices/${id}/archive`, token, { expectedVersion });

  const formHeaders: NoticesCtx['formHeaders'] = (token) => ({
    cookie: String(sessionCookie(token).cookie ?? ''),
    origin: ORIGIN,
    'content-type': 'application/x-www-form-urlencoded',
  });

  const postForm: NoticesCtx['postForm'] = async (token, url, payload) => {
    const res = await h.app.inject({ method: 'POST', url, headers: formHeaders(token), payload });
    return { statusCode: res.statusCode, location: res.headers.location as string | undefined, body: res.body };
  };

  const getPage: NoticesCtx['getPage'] = async (token, url) => {
    const res = await h.app.inject({ method: 'GET', url, headers: token ? sessionCookie(token) : { accept: 'text/html' } });
    return { statusCode: res.statusCode, location: res.headers.location as string | undefined, body: res.body };
  };

  return { h, admin, auditor, engineer, viewer, ORIGIN, call, createNotice, publishNotice, archiveNotice, formHeaders, postForm, getPage };
}
