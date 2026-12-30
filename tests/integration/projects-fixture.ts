import { expect } from 'vitest';
import { createHarness, login, authHeaders, sessionCookie, type TestHarness } from './auth-fixture.js';

/**
 * projects 集成测试共享夹具：真实 PG app 角色 + buildApp + 四角色会话（admin/auditor/engineer/viewer）。
 * 每个测试文件独立创建 harness（beforeAll）并在 afterAll 关闭；auth-fixture 负责清理 projects/tenders 子表/审计/outbox/幂等键。
 */

export interface ApiResult<T> {
  statusCode: number;
  body: { success: boolean; data?: T; error?: { code: string; message: string; details?: Record<string, unknown> } };
  headers: Record<string, unknown>;
}

export interface ProjectItem {
  id: string;
  code: string;
  name: string;
  projectType: string;
  projectTypeLabel: string;
  budget: string;
  managerName: string;
  department: string;
  status: string;
  statusLabel: string;
  isKeyProject: boolean;
  equipmentId: string | null;
  equipmentName: string | null;
  approvalId: string | null;
  startDate: string | null;
  endDate: string | null;
  description: string;
  createdBy: string;
  createdByName: string;
  version: number;
  progress: number;
  riskLevel: string;
  riskLabel: string;
  warningLevel: string;
  warningLabel: string;
  warningReason: string;
  milestoneTotal: number;
  milestoneDone: number;
  latestReportWeek: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MilestoneItem {
  id: string;
  projectId: string;
  title: string;
  dueDate: string | null;
  status: string;
  statusLabel: string;
  progress: number;
  note: string;
  overdue: boolean;
  version: number;
}

export interface WeeklyReportItem {
  id: string;
  projectId: string;
  weekStart: string;
  progress: number;
  riskLevel: string;
  riskLabel: string;
  summary: string;
  issues: string;
  nextPlan: string;
  reportedBy: string;
  reportedByName: string;
  version: number;
}

export interface TenderItem {
  id: string;
  code: string;
  title: string;
  projectId: string | null;
  projectName: string | null;
  method: string;
  methodLabel: string;
  budget: string;
  announcementDate: string | null;
  bidDeadline: string | null;
  bidOpeningDate: string | null;
  status: string;
  statusLabel: string;
  awardWinnerName: string;
  awardAmount: string | null;
  awardDate: string | null;
  resultNote: string;
  description: string;
  createdBy: string;
  createdByName: string;
  bidderCount: number;
  version: number;
}

export interface BidderItem {
  id: string;
  tenderId: string;
  supplierName: string;
  quoteAmount: string;
  contactName: string;
  contactPhone: string;
  bidStatus: string;
  bidStatusLabel: string;
  score: string | null;
  remark: string;
  version: number;
}

export interface ProjectsCtx {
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
  createProject(overrides?: Record<string, unknown>, token?: string, idem?: string): Promise<ProjectItem>;
  createTender(overrides?: Record<string, unknown>, token?: string, idem?: string): Promise<TenderItem>;
  createBidder(tenderId: string, overrides?: Record<string, unknown>, token?: string, idem?: string): Promise<BidderItem>;
  formHeaders(token: string): Record<string, string>;
  postForm(token: string, url: string, payload: string): Promise<{ statusCode: number; location?: string; body: string }>;
  getPage(token: string | null, url: string): Promise<{ statusCode: number; location?: string; body: string }>;
}

let seq = 0;
export function uniq(prefix = 'S5B'): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq}`;
}

/** 唯一项目/招标业务编号（2–32 位字母数字下划线连字符）。 */
export function uniqCode(prefix = 'P'): string {
  seq += 1;
  return `${prefix}${Date.now().toString(36)}${seq}`;
}

export async function setupProjects(): Promise<ProjectsCtx> {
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

  const createProject: ProjectsCtx['createProject'] = async (overrides = {}, token = admin, idem) => {
    const res = await call<{ item: ProjectItem }>('POST', '/api/v2/projects', token, { code: uniqCode('P'), name: uniq('项目'), ...overrides }, idem ? { 'idempotency-key': idem } : {});
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return res.body.data!.item;
  };

  const createTender: ProjectsCtx['createTender'] = async (overrides = {}, token = admin, idem) => {
    const res = await call<{ item: TenderItem }>('POST', '/api/v2/tenders', token, { code: uniqCode('T'), title: uniq('招标'), ...overrides }, idem ? { 'idempotency-key': idem } : {});
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return res.body.data!.item;
  };

  const createBidder: ProjectsCtx['createBidder'] = async (tenderId, overrides = {}, token = admin, idem) => {
    const res = await call<{ item: BidderItem }>('POST', `/api/v2/tenders/${tenderId}/bidders`, token, { supplierName: uniq('供应商'), quoteAmount: '880000.00', ...overrides }, idem ? { 'idempotency-key': idem } : {});
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return res.body.data!.item;
  };

  const formHeaders: ProjectsCtx['formHeaders'] = (token) => ({
    cookie: String(sessionCookie(token).cookie ?? ''),
    origin: ORIGIN,
    'content-type': 'application/x-www-form-urlencoded',
  });

  const postForm: ProjectsCtx['postForm'] = async (token, url, payload) => {
    const res = await h.app.inject({ method: 'POST', url, headers: formHeaders(token), payload });
    return { statusCode: res.statusCode, location: res.headers.location as string | undefined, body: res.body };
  };

  const getPage: ProjectsCtx['getPage'] = async (token, url) => {
    const res = await h.app.inject({ method: 'GET', url, headers: token ? sessionCookie(token) : { accept: 'text/html' } });
    return { statusCode: res.statusCode, location: res.headers.location as string | undefined, body: res.body };
  };

  return { h, admin, auditor, engineer, viewer, ORIGIN, call, createProject, createTender, createBidder, formHeaders, postForm, getPage };
}
