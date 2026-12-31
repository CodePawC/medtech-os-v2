import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHarness, login, authHeaders, sessionCookie, type TestHarness } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';

/**
 * S2-b 审批内核最小样板集成测试（真实 PG app 角色 + buildApp + 会话）：
 * 1) 创建草稿 → 提交 → 多级签批（科室/工程/委员会）→ 归档完整链路；
 * 2) 审批审计 approval_audit_logs + audit_logs + outbox_events 同事务写入；
 * 3) 决策接口 POST /api/v2/approvals/:id/decisions：Idempotency-Key 重放返回首次结果且不重复写审计/outbox；
 * 4) 乐观锁 version 冲突 409 VERSION_CONFLICT；无权限 403 FORBIDDEN；
 * 5) 并发双决策只成功一次（SELECT ... FOR UPDATE 行锁 + 版本校验）；
 * 6) 驳回必须填写意见（状态机守卫）；申请人不得自审；委员会终审仅 admin；
 * 7) 附件关系行登记（approval_attachments）与下载 503（MinIO 未配置）；
 * 8) 列表标签/搜索/分页 + 详情脱敏（viewer 仅 approval:read 时金额/手机号脱敏）。
 */

let h: TestHarness;
let admin: string;
let engineer: string;
let viewer: string;

function validCreate(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: '影像科 DR 球管增配',
    department: '影像科',
    urgency: 'urgent',
    summary: 'DR 球管老化导致检查排队',
    details: {
      deviceName: 'DR 球管',
      deviceCategory: 'imaging',
      deviceModel: 'X-100',
      quantity: 2,
      unitPrice: '1234.56',
      budgetAmount: '5000.00',
      budgetSource: '2026 年设备更新专项',
      supplierName: '某医疗设备公司',
      supplierPhone: '13800138000',
      procurementMethod: 'competitive',
      comparisonCount: 3,
      comparisonSummary: '三家比价，价格最低者中选',
      justification: '设备老化导致检查排队，需增配以保障临床诊疗需求。',
      expectedBenefit: '日均检查量提升 30%',
      expectedDeliveryAt: '2026-03-01',
      contactName: '张三',
      contactPhone: '13900139000',
    },
    ...overrides,
  };
}

async function createAs(token: string, body: Record<string, unknown>, idem?: string): Promise<{ id: string; version: number; res: Awaited<ReturnType<TestHarness['app']['inject']>> }> {
  const headers = authHeaders(token, idem ? { 'idempotency-key': idem } : {});
  const res = await h.app.inject({ method: 'POST', url: '/api/v2/approvals', headers, payload: body });
  expect(res.statusCode, res.body).toBe(200);
  const json = res.json() as { data: { approval: { id: string; version: number; status: string } } };
  return { id: json.data.approval.id, version: json.data.approval.version, res };
}

async function decide(token: string, id: string, body: Record<string, unknown>, idem?: string) {
  return h.app.inject({
    method: 'POST',
    url: `/api/v2/approvals/${id}/decisions`,
    headers: authHeaders(token, idem ? { 'idempotency-key': idem } : {}),
    payload: body,
  });
}

beforeAll(async () => {
  h = await createHarness();
  admin = await login(h.app, 'it_admin');
  engineer = await login(h.app, 'it_engineer');
  viewer = await login(h.app, 'it_viewer');
});

afterAll(async () => {
  await h.close();
});

describe('approvals 集成：完整审批链路（创建 → 提交 → 科室 → 工程 → 委员会 → 归档）', () => {
  it('engineer 发起并提交；admin 科室同意、工程同意、委员会同意；admin 归档；每步写 approval_audit_logs + audit_logs + outbox 同事务', async () => {
    const created = await createAs(engineer, validCreate({ submit: true }), `it-apr-create-${Date.now()}`);
    expect(created.res.headers['idempotency-replayed']).toBe('false');
    const id = created.id;

    // 创建并提交后状态：pending_dept，version=2（create v1 + submit v2）
    const afterCreate = await h.app.inject({ method: 'GET', url: `/api/v2/approvals/${id}`, headers: sessionCookie(engineer) });
    expect(afterCreate.statusCode).toBe(200);
    const v1 = afterCreate.json() as { data: { approval: { status: string; version: number; currentNode: string | null; actions: Array<{ action: string }> } } };
    expect(v1.data.approval).toMatchObject({ status: 'pending_dept', version: 2, currentNode: 'dept' });
    // 申请人（engineer）在 pending_dept 不能自审
    expect(v1.data.approval.actions.map((a) => a.action)).toEqual([]);

    // 申请人提交后不能再次 submit（状态机 422）
    const reSubmit = await h.app.inject({ method: 'POST', url: `/api/v2/approvals/${id}/submit`, headers: authHeaders(engineer), payload: { expectedVersion: 2 } });
    expect(reSubmit.statusCode).toBe(422);
    expect(reSubmit.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.STATE_INVALID_TRANSITION } });

    // admin 科室节点同意：version 2 → 3，pending_engineering
    const d1 = await decide(admin, id, { action: 'approve', comment: '科室情况属实，同意。', expectedVersion: 2 }, `it-apr-d1-${Date.now()}`);
    expect(d1.statusCode, d1.body).toBe(200);
    expect(d1.headers['idempotency-replayed']).toBe('false');
    expect((d1.json() as { data: { approval: { status: string; version: number; currentNode: string } } }).data.approval).toMatchObject({ status: 'pending_engineering', version: 3, currentNode: 'engineering' });

    // admin 工程节点同意：version 3 → 4，pending_committee
    const d2 = await decide(admin, id, { action: 'approve', comment: '工程评估通过。', expectedVersion: 3 }, `it-apr-d2-${Date.now()}`);
    expect(d2.statusCode, d2.body).toBe(200);
    expect((d2.json() as { data: { approval: { status: string; version: number } } }).data.approval).toMatchObject({ status: 'pending_committee', version: 4 });

    // 委员会终审仅 admin；engineer 在 pending_committee 被状态机拒绝（403 STATE_FORBIDDEN_ROLE）
    const engFinal = await decide(engineer, id, { action: 'approve', comment: '越权终审', expectedVersion: 4 }, `it-apr-engfinal-${Date.now()}`);
    expect(engFinal.statusCode).toBe(403);
    expect(engFinal.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.STATE_FORBIDDEN_ROLE } });

    const d3 = await decide(admin, id, { action: 'approve', comment: '委员会终审同意。', expectedVersion: 4 }, `it-apr-d3-${Date.now()}`);
    expect(d3.statusCode, d3.body).toBe(200);
    expect((d3.json() as { data: { approval: { status: string; version: number; decidedAt: string | null; actions: Array<{ action: string }> } } }).data.approval).toMatchObject({ status: 'approved', version: 5 });
    expect((d3.json() as { data: { approval: { decidedAt: string | null } } }).data.approval.decidedAt).toBeTruthy();

    // engineer 归档 → 403（无 approval:archive 权限）
    const engArchive = await h.app.inject({ method: 'POST', url: `/api/v2/approvals/${id}/archive`, headers: authHeaders(engineer), payload: { expectedVersion: 5 } });
    expect(engArchive.statusCode).toBe(403);
    expect(engArchive.json()).toMatchObject({ success: false, error: { code: 'FORBIDDEN', details: { requiredPermission: 'approval:archive' } } });

    const arch = await h.app.inject({ method: 'POST', url: `/api/v2/approvals/${id}/archive`, headers: authHeaders(admin), payload: { expectedVersion: 5 } });
    expect(arch.statusCode, arch.body).toBe(200);
    expect((arch.json() as { data: { approval: { status: string; version: number; archivedAt: string | null } } }).data.approval).toMatchObject({ status: 'archived', version: 6 });
    expect((arch.json() as { data: { approval: { archivedAt: string | null } } }).data.approval.archivedAt).toBeTruthy();

    // 时间线：create, submit, approve×3, archive 共 6 条，每版本唯一；审批凭证含 operator/role/comment/decided_at
    const detail = await h.app.inject({ method: 'GET', url: `/api/v2/approvals/${id}`, headers: sessionCookie(admin) });
    const view = (detail.json() as { data: { approval: { timeline: Array<{ action: string; toStatus: string; operatorId: string; operatorRole: string; comment: string; decidedAt: string }>; version: number; status: string } } }).data.approval;
    expect(view.timeline.map((t) => t.action)).toEqual(['create', 'submit', 'approve', 'approve', 'approve', 'archive']);
    expect(view.timeline.map((t) => t.toStatus)).toEqual(['draft', 'pending_dept', 'pending_engineering', 'pending_committee', 'approved', 'archived']);
    expect(view.timeline[1]).toMatchObject({ operatorId: 'USR-T-ENG', operatorRole: 'engineer' });
    expect(view.timeline[2]).toMatchObject({ operatorId: 'USR-T-ADMIN', operatorRole: 'admin', comment: '科室情况属实，同意。' });
    for (const item of view.timeline) expect(item.decidedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);

    const auditRows = await h.pool.query(`SELECT application_version, action, to_status, operator_id, comment FROM approval_audit_logs WHERE application_id = $1 ORDER BY application_version`, [id]);
    expect(auditRows.rows.map((r) => r.application_version)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(auditRows.rows.map((r) => r.action)).toEqual(['create', 'submit', 'approve', 'approve', 'approve', 'archive']);

    const globalAudits = await h.pool.query(`SELECT action, actor_id, entity_version FROM audit_logs WHERE entity = 'approval_application' AND entity_id = $1 ORDER BY id`, [id]);
    expect(globalAudits.rows.map((r) => r.action)).toEqual(['approvals.create', 'approvals.submit', 'approvals.approve', 'approvals.approve', 'approvals.approve', 'approvals.archive']);
    const outbox = await h.pool.query(`SELECT event_type, entity_version FROM outbox_events WHERE entity = 'approval_application' AND entity_id = $1 ORDER BY id`, [id]);
    expect(outbox.rows.map((r) => r.event_type)).toEqual(['approval.created', 'approval.submitted', 'approval.node_approved', 'approval.node_approved', 'approval.approved', 'approval.archived']);
    expect(outbox.rows.map((r) => r.entity_version)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('驳回必须填写审批意见（守卫 422 STATE_GUARD_FAILED）；驳回后归档；草稿编辑 expectedVersion 乐观锁', async () => {
    const created = await createAs(engineer, validCreate({ submit: false }));
    const id = created.id;
    expect(created.version).toBe(1);

    // 缺少 expectedVersion → 400
    const upd = await h.app.inject({ method: 'PUT', url: `/api/v2/approvals/${id}`, headers: authHeaders(engineer), payload: validCreate({ submit: false }) });
    expect(upd.statusCode).toBe(400);

    const body = validCreate();
    const upd2 = await h.app.inject({
      method: 'PUT',
      url: `/api/v2/approvals/${id}`,
      headers: authHeaders(engineer),
      payload: { expectedVersion: 1, title: body.title, department: body.department, urgency: body.urgency, summary: body.summary, details: { ...(body.details as Record<string, unknown>), quantity: 3, unitPrice: '100.00' } },
    });
    expect(upd2.statusCode, upd2.body).toBe(200);
    const updView = (upd2.json() as { data: { approval: { version: number; details: { totalAmount: string } } } }).data.approval;
    expect(updView.version).toBe(2);
    expect(updView.details.totalAmount).toBe('¥300.00');

    // 过期版本更新 → 409 VERSION_CONFLICT
    const stale = await h.app.inject({
      method: 'PUT',
      url: `/api/v2/approvals/${id}`,
      headers: authHeaders(engineer),
      payload: { expectedVersion: 1, title: body.title, department: body.department, urgency: body.urgency, summary: body.summary, details: body.details },
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VERSION_CONFLICT } });

    // 提交：version 2 → 3
    const sub = await h.app.inject({ method: 'POST', url: `/api/v2/approvals/${id}/submit`, headers: authHeaders(engineer), payload: { expectedVersion: 2 } });
    expect(sub.statusCode, sub.body).toBe(200);

    // admin 驳回不填意见 → 422 STATE_GUARD_FAILED
    const noComment = await decide(admin, id, { action: 'reject', comment: '   ', expectedVersion: 3 });
    expect(noComment.statusCode).toBe(422);
    expect(noComment.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.STATE_GUARD_FAILED } });

    // 填写意见驳回 → rejected，version 4
    const rej = await decide(admin, id, { action: 'reject', comment: '预算不足，暂缓采购。', expectedVersion: 3 });
    expect(rej.statusCode, rej.body).toBe(200);
    const rejView = (rej.json() as { data: { approval: { status: string; version: number; decidedAt: string | null } } }).data.approval;
    expect(rejView).toMatchObject({ status: 'rejected', version: 4 });
    expect(rejView.decidedAt).toBeTruthy();

    // 驳回后可归档
    const arch = await h.app.inject({ method: 'POST', url: `/api/v2/approvals/${id}/archive`, headers: authHeaders(admin), payload: { expectedVersion: 4 } });
    expect(arch.statusCode, arch.body).toBe(200);
    expect((arch.json() as { data: { approval: { status: string; version: number } } }).data.approval).toMatchObject({ status: 'archived', version: 5 });

    // 已归档后决策 → 422 STATE_INVALID_TRANSITION（终态）
    const afterArchive = await decide(admin, id, { action: 'approve', comment: '迟到同意', expectedVersion: 5 });
    expect(afterArchive.statusCode).toBe(422);
    expect(afterArchive.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.STATE_INVALID_TRANSITION } });
  });

  it('提交守卫业务文案（API）：采购 4 字论证 → 422 message 含「论证说明不少于 10 字」且非「守卫未通过：submit」；≥10 字且单价>0 → 200 pending_dept', async () => {
    const body = validCreate();
    const short = await createAs(engineer, { ...body, submit: false, details: { ...(body.details as Record<string, unknown>), unitPrice: '12000.00', justification: '论证说明' } });
    const bad = await h.app.inject({ method: 'POST', url: `/api/v2/approvals/${short.id}/submit`, headers: authHeaders(engineer), payload: { expectedVersion: 1 } });
    expect(bad.statusCode, bad.body).toBe(422);
    const err = (bad.json() as { error: { code: string; message: string } }).error;
    expect(err.code).toBe(ERROR_CODES.STATE_GUARD_FAILED);
    expect(err.message).toContain('论证说明不少于 10 字');
    expect(err.message).toContain('当前 4 字');
    expect(err.message).not.toBe('守卫未通过：submit');
    const ok = await createAs(engineer, { ...body, submit: false, details: { ...(body.details as Record<string, unknown>), unitPrice: '12000.00', justification: '设备老化导致检查排队，需增配以保障临床诊疗需求。' } });
    const sub = await h.app.inject({ method: 'POST', url: `/api/v2/approvals/${ok.id}/submit`, headers: authHeaders(engineer), payload: { expectedVersion: 1 } });
    expect(sub.statusCode, sub.body).toBe(200);
    expect((sub.json() as { data: { approval: { status: string; version: number } } }).data.approval).toMatchObject({ status: 'pending_dept', version: 2 });
  });

  it('提交守卫：单价 0 或论证 < 10 字时草稿可保存但提交被拒 422 STATE_GUARD_FAILED', async () => {
    const body = validCreate();
    const created = await createAs(engineer, {
      ...body,
      submit: false,
      details: { ...(body.details as Record<string, unknown>), unitPrice: '0.00', justification: '太短' },
    });
    const sub = await h.app.inject({ method: 'POST', url: `/api/v2/approvals/${created.id}/submit`, headers: authHeaders(engineer), payload: { expectedVersion: 1 } });
    expect(sub.statusCode).toBe(422);
    expect(sub.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.STATE_GUARD_FAILED } });
    // 草稿仍为 draft，version 未变
    const row = await h.pool.query('SELECT status, version FROM approval_applications WHERE id = $1', [created.id]);
    expect(row.rows[0]).toEqual({ status: 'draft', version: 1 });
  });

  it('决策幂等：同 Idempotency-Key 重放返回首次结果（replayed=true）且不重复写 approval_audit_logs/audit_logs/outbox；同 key 不同载荷 409 IDEMPOTENCY_MISMATCH', async () => {
    const created = await createAs(engineer, validCreate({ submit: true }));
    const id = created.id;
    const key = `it-apr-idem-${Date.now()}`;
    const first = await decide(admin, id, { action: 'approve', comment: '同意', expectedVersion: 2 }, key);
    expect(first.statusCode, first.body).toBe(200);
    expect(first.headers['idempotency-replayed']).toBe('false');
    const firstBody = first.json() as { data: { approval: { version: number; status: string }; replayed: boolean } };
    expect(firstBody.data.replayed).toBe(false);
    expect(firstBody.data.approval).toMatchObject({ status: 'pending_engineering', version: 3 });

    const countSql = `SELECT (SELECT count(*)::int FROM approval_audit_logs WHERE application_id = $1) AS a,
                             (SELECT count(*)::int FROM audit_logs WHERE entity_id = $1) AS g,
                             (SELECT count(*)::int FROM outbox_events WHERE entity_id = $1) AS o`;
    const before = await h.pool.query(countSql, [id]);
    expect(before.rows[0]).toEqual({ a: 3, g: 3, o: 3 });

    const second = await decide(admin, id, { action: 'approve', comment: '同意', expectedVersion: 2 }, key);
    expect(second.statusCode).toBe(200);
    expect(second.headers['idempotency-replayed']).toBe('true');
    const secondBody = second.json() as { data: { approval: unknown; replayed: boolean } };
    expect(secondBody.data.replayed).toBe(true);
    expect(secondBody.data.approval).toEqual(firstBody.data.approval);

    const after = await h.pool.query(countSql, [id]);
    expect(after.rows[0]).toEqual({ a: 3, g: 3, o: 3 });

    // 同 key 不同载荷（comment 不同）→ 409 IDEMPOTENCY_MISMATCH
    const mismatch = await decide(admin, id, { action: 'approve', comment: '不同意见', expectedVersion: 2 }, key);
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.IDEMPOTENCY_MISMATCH } });

    // 同 key 已完成后，不同用户使用同 key 亦 409（actor 属于幂等指纹）
    const otherActor = await decide(engineer, id, { action: 'approve', comment: '同意', expectedVersion: 2 }, key);
    expect(otherActor.statusCode).toBe(409);
  });

  it('并发双决策只成功一次：SELECT FOR UPDATE 行锁 + version 校验，另一个 409 VERSION_CONFLICT', async () => {
    const created = await createAs(engineer, validCreate({ submit: true }));
    const id = created.id;
    const [a, b] = await Promise.all([
      decide(admin, id, { action: 'approve', comment: '并发 A', expectedVersion: 2 }, `it-apr-conc-a-${Date.now()}`),
      decide(admin, id, { action: 'approve', comment: '并发 B', expectedVersion: 2 }, `it-apr-conc-b-${Date.now()}`),
    ]);
    const codes = [a.statusCode, b.statusCode].sort((x, y) => x - y);
    expect(codes).toEqual([200, 409]);
    const loser = a.statusCode === 409 ? a : b;
    expect(loser.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VERSION_CONFLICT } });
    const winner = a.statusCode === 200 ? a : b;
    expect((winner.json() as { data: { approval: { status: string; version: number } } }).data.approval).toMatchObject({ status: 'pending_engineering', version: 3 });
    const audits = await h.pool.query(`SELECT count(*)::int AS c FROM approval_audit_logs WHERE application_id = $1 AND action = 'approve'`, [id]);
    expect(audits.rows[0].c).toBe(1);
    const row = await h.pool.query('SELECT status, version FROM approval_applications WHERE id = $1', [id]);
    expect(row.rows[0]).toEqual({ status: 'pending_engineering', version: 3 });
  });

  it('无权限 403：viewer 可读但不可创建/决策；engineer 不可归档；未登录 401；不存在 404；非法 ID 400', async () => {
    const created = await createAs(engineer, validCreate({ submit: false }));
    const id = created.id;

    const anonList = await h.app.inject({ method: 'GET', url: '/api/v2/approvals' });
    expect(anonList.statusCode).toBe(401);

    const viewerList = await h.app.inject({ method: 'GET', url: '/api/v2/approvals', headers: sessionCookie(viewer) });
    expect(viewerList.statusCode).toBe(200);

    const viewerCreate = await h.app.inject({ method: 'POST', url: '/api/v2/approvals', headers: authHeaders(viewer), payload: validCreate() });
    expect(viewerCreate.statusCode).toBe(403);
    expect(viewerCreate.json()).toMatchObject({ success: false, error: { code: 'FORBIDDEN', details: { requiredPermission: 'approval:create' } } });

    const viewerDecide = await decide(viewer, id, { action: 'approve', comment: 'x', expectedVersion: 1 });
    expect(viewerDecide.statusCode).toBe(403);
    expect(viewerDecide.json()).toMatchObject({ success: false, error: { code: 'FORBIDDEN', details: { requiredPermission: 'approval:decide' } } });

    const engineerArchive = await h.app.inject({ method: 'POST', url: `/api/v2/approvals/${id}/archive`, headers: authHeaders(engineer), payload: { expectedVersion: 1 } });
    expect(engineerArchive.statusCode).toBe(403);
    expect(engineerArchive.json()).toMatchObject({ success: false, error: { details: { requiredPermission: 'approval:archive' } } });

    const missing = await h.app.inject({ method: 'GET', url: '/api/v2/approvals/APR-00000000000000000000', headers: sessionCookie(admin) });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ success: false, error: { code: 'APPROVAL_NOT_FOUND' } });

    const badId = await h.app.inject({ method: 'GET', url: '/api/v2/approvals/not-an-id', headers: sessionCookie(admin) });
    expect(badId.statusCode).toBe(400);
  });
});
