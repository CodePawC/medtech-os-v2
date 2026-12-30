import { expect } from 'vitest';
import { createHarness, login, authHeaders, sessionCookie, auditCount, outboxCount, type TestHarness } from './auth-fixture.js';

/**
 * incentive 集成测试共享夹具：真实 PG app 角色 + buildApp + 四角色会话（admin/auditor/engineer/viewer）。
 * 每个测试文件独立创建 harness（beforeAll）并在 afterAll 关闭；auth-fixture 负责清理 incentive 五表/审计/outbox/幂等键。
 */

export interface ApiResult<T> {
  statusCode: number;
  body: {
    success: boolean;
    data?: T;
    error?: { code: string; message: string; details?: Record<string, unknown> };
    meta?: { page: number; pageSize: number; total: number };
  };
  headers: Record<string, unknown>;
}

export interface RuleItem {
  id: string;
  code: string;
  name: string;
  category: string;
  categoryLabel: string;
  points: number;
  maxPerMonth: number | null;
  description: string;
  isActive: boolean;
  createdBy: string;
  createdByName: string;
  updatedBy: string;
  updatedByName: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface AccountItem {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  departmentId: string | null;
  departmentName: string | null;
  balance: number;
  totalEarned: number;
  totalSpent: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface LedgerItem {
  id: string;
  accountId: string;
  userId: string;
  userName: string;
  departmentId: string | null;
  departmentName: string | null;
  entryType: string;
  entryTypeLabel: string;
  points: number;
  signedPoints: string;
  balanceAfter: number;
  sourceType: string;
  sourceTypeLabel: string;
  sourceId: string;
  ruleId: string | null;
  ruleName: string | null;
  redemptionId: string | null;
  operatorId: string;
  operatorName: string;
  occurredOn: string;
  note: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface RewardItem {
  id: string;
  code: string;
  name: string;
  category: string;
  categoryLabel: string;
  pointsCost: number;
  stock: number;
  redeemedCount: number;
  description: string;
  isActive: boolean;
  createdBy: string;
  createdByName: string;
  updatedBy: string;
  updatedByName: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface RedemptionItem {
  id: string;
  rewardId: string;
  rewardName: string;
  accountId: string;
  userId: string;
  userName: string;
  departmentId: string | null;
  departmentName: string | null;
  pointsCost: number;
  quantity: number;
  totalPoints: number;
  status: string;
  statusLabel: string;
  remark: string;
  reviewNote: string;
  reviewedBy: string | null;
  reviewedByName: string | null;
  reviewedAt: string;
  issuedBy: string | null;
  issuedByName: string | null;
  issuedAt: string;
  verifiedBy: string | null;
  verifiedByName: string | null;
  verifiedAt: string;
  cancelledBy: string | null;
  cancelledByName: string | null;
  cancelledAt: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface LeaderboardItem {
  rank: number;
  subjectId: string;
  subjectName: string;
  departmentId: string | null;
  departmentName: string | null;
  totalPoints: number;
  entryCount: number;
}

export interface LeaderboardData {
  scope: string;
  scopeLabel: string;
  period: string;
  periodLabel: string;
  periodKey: string;
  from: string;
  to: string;
  items: LeaderboardItem[];
}

export interface IncentiveCtx {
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
  createRule(overrides?: Record<string, unknown>, token?: string, idem?: string): Promise<RuleItem>;
  createReward(overrides?: Record<string, unknown>, token?: string, idem?: string): Promise<RewardItem>;
  award(overrides?: Record<string, unknown>, token?: string, idem?: string): Promise<LedgerItem>;
  formHeaders(token: string): Record<string, string>;
  postForm(token: string, url: string, payload: string): Promise<{ statusCode: number; location?: string; body: string }>;
  getPage(token: string | null, url: string): Promise<{ statusCode: number; location?: string; body: string }>;
}

let seq = 0;
export function uniq(prefix = 'INC'): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq}`;
}

/** 唯一规则编码（小写字母开头，3–64 位小写字母/数字/下划线）。 */
export function uniqRuleCode(prefix = 'rule'): string {
  seq += 1;
  return `${prefix}_${Date.now().toString(36)}_${seq}`;
}

/** 唯一商品编号（2–32 位字母数字下划线连字符）。 */
export function uniqRewardCode(prefix = 'RW'): string {
  seq += 1;
  return `${prefix}${Date.now().toString(36)}${seq}`;
}

export async function setupIncentive(): Promise<IncentiveCtx> {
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

  const createRule: IncentiveCtx['createRule'] = async (overrides = {}, token = admin, idem) => {
    const res = await call<{ item: RuleItem }>('POST', '/api/v2/repair-incentive/rules', token, {
      code: uniqRuleCode(),
      name: uniq('规则'),
      category: 'repair',
      points: 20,
      description: '集成测试规则',
      ...overrides,
    }, idem ? { 'idempotency-key': idem } : {});
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return res.body.data!.item;
  };

  const createReward: IncentiveCtx['createReward'] = async (overrides = {}, token = admin, idem) => {
    const res = await call<{ item: RewardItem }>('POST', '/api/v2/repair-incentive/rewards', token, {
      code: uniqRewardCode(),
      name: uniq('商品'),
      category: 'daily',
      pointsCost: 100,
      stock: 5,
      description: '集成测试商品',
      ...overrides,
    }, idem ? { 'idempotency-key': idem } : {});
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return res.body.data!.item;
  };

  const award: IncentiveCtx['award'] = async (overrides = {}, token = admin, idem) => {
    const payload: Record<string, unknown> = {
      userId: 'USR-T-ENG',
      note: '集成测试发放',
      ...overrides,
    };
    if (payload.ruleId === undefined && payload.points === undefined) payload.points = 100;
    const res = await call<{ item: LedgerItem }>('POST', '/api/v2/repair-incentive/points/award', token, payload, idem ? { 'idempotency-key': idem } : {});
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    return res.body.data!.item;
  };

  const formHeaders: IncentiveCtx['formHeaders'] = (token) => ({
    cookie: String(sessionCookie(token).cookie ?? ''),
    origin: ORIGIN,
    'content-type': 'application/x-www-form-urlencoded',
  });

  const postForm: IncentiveCtx['postForm'] = async (token, url, payload) => {
    const res = await h.app.inject({ method: 'POST', url, headers: formHeaders(token), payload });
    return { statusCode: res.statusCode, location: res.headers.location as string | undefined, body: res.body };
  };

  const getPage: IncentiveCtx['getPage'] = async (token, url) => {
    const res = await h.app.inject({ method: 'GET', url, headers: token ? sessionCookie(token) : { accept: 'text/html' } });
    return { statusCode: res.statusCode, location: res.headers.location as string | undefined, body: res.body };
  };

  return { h, admin, auditor, engineer, viewer, ORIGIN, call, createRule, createReward, award, formHeaders, postForm, getPage };
}

export { auditCount, outboxCount };
