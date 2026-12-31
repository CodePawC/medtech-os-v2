/**
 * negotiation 集成测试（S5-c 阳光议价，真实 PG app 角色 + buildApp + 会话）：
 * 1) 回归：创建议价会话成功（修复前 host 参与者以 status='admitted' 插入但 admitted_at 为空，
 *    违反 CHECK negotiation_participants_admitted_consistency → 500）；
 *    校验 host participant：role=host、status=admitted、admitted_at 非空、admitted_by=hostId；
 * 2) 报名签到（waiting）→ 主持准入（admitted + admitted_at/admitted_by 非空）→ 详情参与者视图；
 * 3) 幂等重放不重复写入；SSR 新建表单（POST /negotiations）创建成功并跳转详情；
 * 4) LiveKit Webhook 回写（participant_joined/left）：admitted 行保持 admitted 且 admitted_at 不被清空。
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHarness, login, authHeaders, sessionCookie, TEST_IDS, type TestHarness } from './auth-fixture.js';
import { setLiveKitAdapter, LiveKitHttpAdapter, UnconfiguredLiveKitAdapter, signJwtHs256 } from '../../server/adapters/index.js';
import type { NegotiationView, NegotiationDetailView } from '../../server/modules/negotiation/schema.js';
import { mapParticipant } from '../../server/modules/negotiation/repository-mappers.js';

interface ApiRes<T> {
  statusCode: number;
  body: { success: boolean; data?: T; error?: { code: string; message: string } };
}

let h: TestHarness;
let admin: string;
let engineer: string;
let viewer: string;

const ORIGIN = 'http://localhost:80';

async function call<T>(method: 'GET' | 'POST' | 'PUT', url: string, token: string, payload?: unknown, extra: Record<string, string> = {}): Promise<ApiRes<T>> {
  const headers: Record<string, string> = { ...authHeaders(token), ...extra };
  const res = await h.app.inject({ method, url, headers, payload: payload as never });
  return { statusCode: res.statusCode, body: res.json() as ApiRes<T>['body'] };
}

async function detailOf(id: string, token = admin): Promise<NegotiationDetailView> {
  const res = await call<NegotiationDetailView>('GET', `/api/v2/negotiations/${id}`, token);
  expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
  return res.body.data!;
}

beforeAll(async () => {
  h = await createHarness();
  admin = await login(h.app, 'it_admin');
  engineer = await login(h.app, 'it_engineer');
  viewer = await login(h.app, 'it_viewer');
});

afterAll(async () => {
  setLiveKitAdapter(null);
  await h.close();
});

describe('negotiation 创建/报名/准入/Webhook（真实 PG）', () => {
  it('创建议价会话成功：host 参与者 status=admitted 且 admitted_at/admitted_by 非空（回归 admitted_consistency）', async () => {
    const title = `UAT 回归议价-${Date.now()}`;
    const res = await call<{ item: NegotiationView }>('POST', '/api/v2/negotiations', admin, { title, description: '回归 negotiation_participants_admitted_consistency' });
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    const item = res.body.data!.item;
    expect(item).toMatchObject({ title, status: 'draft', hostId: 'USR-T-ADMIN', version: 1 });

    const detail = await detailOf(item.id);
    const host = detail.participants.find((p) => p.userId === 'USR-T-ADMIN');
    expect(host, '创建后应存在 host 参与者').toBeDefined();
    expect(host).toMatchObject({ role: 'host', status: 'admitted', supplierId: null });
    expect(host!.admittedAt).toBeTruthy();
    expect(Number.isNaN(new Date(host!.admittedAt as string).getTime())).toBe(false);

    // 数据库直查：admitted_at 非空、admitted_by=hostId、CHECK 约束满足
    const row = await h.pool.query<{ status: string; admitted_at: Date | null; admitted_by: string | null }>(
      'SELECT status, admitted_at, admitted_by FROM negotiation_participants WHERE negotiation_id = $1 AND user_id = $2',
      [item.id, 'USR-T-ADMIN'],
    );
    expect(row.rows[0]?.status).toBe('admitted');
    expect(row.rows[0]?.admitted_at).not.toBeNull();
    expect(row.rows[0]?.admitted_by).toBe('USR-T-ADMIN');

    // 映射层：ParticipantRow.admittedAt / admittedBy 非空
    const mapped = mapParticipant({
      id: 1,
      negotiation_id: item.id,
      user_id: 'USR-T-ADMIN',
      display_name: 'admin',
      role: 'host',
      supplier_id: null,
      status: row.rows[0]?.status ?? 'admitted',
      mic_muted: false,
      camera_enabled: false,
      admitted_by: row.rows[0]?.admitted_by,
      checked_in_at: new Date(),
      admitted_at: row.rows[0]?.admitted_at,
      version: 1,
    });
    expect(mapped.admittedAt).not.toBeNull();
    expect(mapped.admittedBy).toBe('USR-T-ADMIN');
  });

  it('幂等键重放：同 key 同载荷返回同一会话且不重复插入 host 参与者', async () => {
    const key = `neg-create-idem-${Date.now()}`;
    const first = await call<{ item: NegotiationView }>('POST', '/api/v2/negotiations', admin, { title: '幂等议价', description: '', _idempotencyKey: key }, { 'idempotency-key': key });
    expect(first.statusCode, JSON.stringify(first.body)).toBe(200);
    const second = await call<{ item: NegotiationView }>('POST', '/api/v2/negotiations', admin, { title: '幂等议价', description: '', _idempotencyKey: key }, { 'idempotency-key': key });
    expect(second.statusCode, JSON.stringify(second.body)).toBe(200);
    expect(second.body.data!.item.id).toBe(first.body.data!.item.id);
    const count = await h.pool.query<{ c: string }>('SELECT count(*)::text AS c FROM negotiation_participants WHERE negotiation_id = $1', [first.body.data!.item.id]);
    expect(Number(count.rows[0]?.c)).toBe(1);
  });

  it('报名（waiting）→ 准入（admitted + admitted_at/admitted_by 非空）→ 详情可见', async () => {
    const created = await call<{ item: NegotiationView }>('POST', '/api/v2/negotiations', admin, { title: '准入流程议价', description: '' });
    expect(created.statusCode, JSON.stringify(created.body)).toBe(200);
    const id = created.body.data!.item.id;

    // viewer（有 negotiation:read）报名签到 → waiting
    const reg = await call<{ item: NegotiationView }>('POST', `/api/v2/negotiations/${id}/register`, viewer, { expectedVersion: 1, role: 'member' });
    expect(reg.statusCode, JSON.stringify(reg.body)).toBe(200);
    expect(reg.body.data!.item.version).toBe(2);

    let detail = await detailOf(id);
    const waiting = detail.participants.find((p) => p.userId === 'USR-T-VIEW');
    expect(waiting).toMatchObject({ role: 'member', status: 'waiting', admittedAt: null });

    // 非主持（engineer 有 host 权限但非本会话 host/admin？engineer 角色非 admin 且非 host → 403）
    const forbidden = await call('POST', `/api/v2/negotiations/${id}/admit`, engineer, { expectedVersion: 2, userId: 'USR-T-VIEW' });
    expect(forbidden.statusCode).toBe(403);

    // 主持（admin）准入 → admitted + admitted_at/admitted_by
    const admit = await call<{ item: NegotiationView }>('POST', `/api/v2/negotiations/${id}/admit`, admin, { expectedVersion: 2, userId: 'USR-T-VIEW' });
    expect(admit.statusCode, JSON.stringify(admit.body)).toBe(200);
    expect(admit.body.data!.item.version).toBe(3);

    detail = await detailOf(id);
    const admitted = detail.participants.find((p) => p.userId === 'USR-T-VIEW');
    expect(admitted).toMatchObject({ status: 'admitted' });
    expect(admitted!.admittedAt).toBeTruthy();

    const row = await h.pool.query<{ status: string; admitted_at: Date | null; admitted_by: string | null }>(
      'SELECT status, admitted_at, admitted_by FROM negotiation_participants WHERE negotiation_id = $1 AND user_id = $2',
      [id, 'USR-T-VIEW'],
    );
    expect(row.rows[0]).toMatchObject({ status: 'admitted', admitted_by: 'USR-T-ADMIN' });
    expect(row.rows[0]?.admitted_at).not.toBeNull();
  });

  it('SSR 新建表单 POST /negotiations 成功（302 详情）且 host 参与者满足约束', async () => {
    const title = `SSR 议价-${Date.now()}`;
    const res = await h.app.inject({
      method: 'POST',
      url: '/negotiations',
      headers: { cookie: String(sessionCookie(admin).cookie ?? ''), origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' },
      payload: `title=${encodeURIComponent(title)}&description=${encodeURIComponent('SSR 创建')}&_idempotencyKey=ssr-neg-${Date.now()}`,
    });
    expect(res.statusCode, res.body.slice(0, 300)).toBe(302);
    const loc = String(res.headers.location ?? '');
    expect(loc).toMatch(/^\/negotiations\/NEG-[A-Za-z0-9_-]+$/);
    const id = loc.slice('/negotiations/'.length);
    const detail = await detailOf(id);
    expect(detail.negotiation.title).toBe(title);
    const host = detail.participants.find((p) => p.userId === 'USR-T-ADMIN');
    expect(host).toMatchObject({ role: 'host', status: 'admitted' });
    expect(host!.admittedAt).toBeTruthy();
  });

  it('LiveKit Webhook participant_joined/left：admitted 行保持 admitted 且 admitted_at 不被清空', async () => {
    // 配置真实 LiveKit 适配器（仅本地验签，不发起外部网络请求）
    setLiveKitAdapter(
      new LiveKitHttpAdapter({
        url: 'http://127.0.0.1:7880',
        wsUrl: 'ws://127.0.0.1:7880',
        httpUrl: 'http://127.0.0.1:7880',
        apiKey: 'devkey',
        apiSecret: 'devsecret-0123456789abcdef0123456789abcdef',
        webhookSecret: 'devsecret-0123456789abcdef0123456789abcdef',
        egressEnabled: false,
        tokenTtlSeconds: 3600,
      }),
    );
    try {
      const created = await call<{ item: NegotiationView }>('POST', '/api/v2/negotiations', admin, { title: 'Webhook 议价', description: '' });
      expect(created.statusCode, JSON.stringify(created.body)).toBe(200);
      const id = created.body.data!.item.id;
      const before = await h.pool.query<{ admitted_at: Date | null }>('SELECT admitted_at FROM negotiation_participants WHERE negotiation_id = $1 AND user_id = $2', [id, 'USR-T-ADMIN']);
      expect(before.rows[0]?.admitted_at).not.toBeNull();

      const send = async (event: string, identity: string): Promise<number> => {
        const body = JSON.stringify({ event, room: { name: id }, participant: { identity } });
        const token = signJwtHs256({ sha256: await sha256b64(body), exp: Math.floor(Date.now() / 1000) + 60 }, 'devsecret-0123456789abcdef0123456789abcdef');
        const res = await h.app.inject({
          method: 'POST',
          url: '/api/v2/negotiations/livekit/webhook',
          headers: { 'content-type': 'application/webhook+json', authorization: `Bearer ${token}` },
          payload: body,
        });
        return res.statusCode;
      };
      expect(await send('participant_joined', 'USR-T-ADMIN')).toBe(200);
      const afterJoin = await h.pool.query<{ status: string; admitted_at: Date | null }>('SELECT status, admitted_at FROM negotiation_participants WHERE negotiation_id = $1 AND user_id = $2', [id, 'USR-T-ADMIN']);
      expect(afterJoin.rows[0]?.status).toBe('admitted');
      expect(afterJoin.rows[0]?.admitted_at).not.toBeNull();
      expect(await send('participant_left', 'USR-T-ADMIN')).toBe(200);
      const afterLeft = await h.pool.query<{ status: string; admitted_at: Date | null }>('SELECT status, admitted_at FROM negotiation_participants WHERE negotiation_id = $1 AND user_id = $2', [id, 'USR-T-ADMIN']);
      expect(afterLeft.rows[0]?.status).toBe('left');
      // 约束仅要求 admitted 时 admitted_at 非空；left 保留历史 admitted_at
      expect(afterLeft.rows[0]?.admitted_at).not.toBeNull();
    } finally {
      setLiveKitAdapter(new UnconfiguredLiveKitAdapter());
    }
  });
});

async function sha256b64(s: string): Promise<string> {
  const { createHash } = await import('node:crypto');
  return createHash('sha256').update(s, 'utf8').digest('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

// 引用 TEST_IDS 以保持夹具契约（清理范围与 auth-fixture 一致）
void TEST_IDS;
