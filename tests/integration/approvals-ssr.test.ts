import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHarness, login, authHeaders, sessionCookie, type TestHarness } from './auth-fixture.js';
import { validCreate, createAs as createApprovalAs, decide as decideApproval } from './approvals-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';

/**
 * S2-b 审批 SSR 集成测试（真实 PG app 角色 + buildApp + 会话；PM 验收补修回归）：
 * 1) GET /approvals/:id/edit → POST /approvals/:id 保存草稿（携带隐藏域 expectedVersion）→ intent=submit 保存并提交 → 时间线/状态/版本正确；
 * 2) SSR 编辑保存错误路径：未知字段 400 / 缺少 expectedVersion 400 / 过期版本 409，均 HTML 错误回显 + no-store；
 * 3) 列表页清空筛选（?type=&urgency= 空字符串）归一化为 undefined → 200 HTML；非法枚举仍 400 VALIDATION_ERROR（API 保持严格）；
 * 4) SSR 错误响应统一 Cache-Control: no-store：400/403/404/415/422（含 notFoundView 与 reply.status(...).view(...) 错误回显）。
 */

let h: TestHarness;
let admin: string;
let engineer: string;
let viewer: string;

/** SSR 表单 POST 头：浏览器同源 Origin + urlencoded（CSRF 严格匹配 Origin）。 */
function formHeaders(token: string, extra: Record<string, string> = {}): Record<string, string> {
  return { cookie: `session=${token}`, origin: 'http://localhost:80', 'content-type': 'application/x-www-form-urlencoded', ...extra };
}

function formBody(fields: Record<string, string>): string {
  return new URLSearchParams(fields).toString();
}

/** 把创建载荷扁平化为 SSR 表单字段（模拟 approval-form.eta 真实提交的隐藏域与按钮值）。 */
function formFields(overrides: Record<string, string> = {}): Record<string, string> {
  const body = validCreate();
  const details = body.details as Record<string, unknown>;
  const out: Record<string, string> = {
    _idempotencyKey: `ssr-it-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    intent: 'draft',
    title: String(body.title),
    department: String(body.department),
    urgency: String(body.urgency),
    summary: String(body.summary),
  };
  for (const [k, v] of Object.entries(details)) out[k] = v === null || v === undefined ? '' : String(v);
  return { ...out, ...overrides };
}

function createAs(token: string, body: Record<string, unknown>, idem?: string) {
  return createApprovalAs(h, token, body, idem);
}

function decide(token: string, id: string, body: Record<string, unknown>, idem?: string) {
  return decideApproval(h, token, id, body, idem);
}

/** 从 SSR 页面 HTML 中提取隐藏域值（expectedVersion / _idempotencyKey）。 */
function hidden(html: string, name: string): string {
  return new RegExp(`name="${name}" value="([^"]*)"`).exec(html)?.[1] ?? '';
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

describe('approvals SSR：编辑保存（expectedVersion）→ 保存并提交 → 时间线/状态', () => {
  it('GET /approvals/:id/edit → POST /approvals/:id 保存草稿（v1→v2）→ intent=submit 保存并提交（v2→v3→v4）→ 时间线与状态正确', async () => {
    const created = await createAs(engineer, validCreate({ submit: false }));
    const id = created.id;
    expect(created.version).toBe(1);

    // 1) GET 编辑页：渲染真实表单，隐藏域 expectedVersion 与 _idempotencyKey 与库中版本一致
    const editPage = await h.app.inject({ method: 'GET', url: `/approvals/${id}/edit`, headers: sessionCookie(engineer) });
    expect(editPage.statusCode, editPage.body).toBe(200);
    expect(editPage.headers['cache-control']).toBe('no-store');
    expect(editPage.headers['content-type']).toContain('text/html');
    expect(editPage.body).toContain(`action="/approvals/${id}"`);
    expect(hidden(editPage.body, 'expectedVersion')).toBe('1');
    const editKey = hidden(editPage.body, '_idempotencyKey');
    expect(editKey).not.toBe('');

    // 2) 真实浏览器路径：POST /approvals/:id 保存草稿（带隐藏域 expectedVersion + _idempotencyKey + intent=draft）
    const draftForm = formFields({ expectedVersion: '1', _idempotencyKey: editKey, intent: 'draft', title: '编辑后的 DR 球管增配', quantity: '3', unitPrice: '100.00' });
    const savedDraft = await h.app.inject({ method: 'POST', url: `/approvals/${id}`, headers: formHeaders(engineer), payload: formBody(draftForm) });
    expect(savedDraft.statusCode, savedDraft.body).toBe(302);
    expect(savedDraft.headers.location).toBe(`/approvals/${id}`);
    const afterDraft = await h.app.inject({ method: 'GET', url: `/api/v2/approvals/${id}`, headers: sessionCookie(engineer) });
    const draftView = (afterDraft.json() as { data: { approval: { status: string; version: number; title: string; details: { totalAmount: string } } } }).data.approval;
    expect(draftView).toMatchObject({ status: 'draft', version: 2, title: '编辑后的 DR 球管增配', details: { totalAmount: '¥300.00' } });

    // 3) 再次 GET 编辑页：expectedVersion 已更新为 2
    const editPage2 = await h.app.inject({ method: 'GET', url: `/approvals/${id}/edit`, headers: sessionCookie(engineer) });
    expect(editPage2.statusCode, editPage2.body).toBe(200);
    expect(hidden(editPage2.body, 'expectedVersion')).toBe('2');
    const editKey2 = hidden(editPage2.body, '_idempotencyKey');

    // 4) intent=submit：同一次请求保存并提交（updateDraft v2→v3，submit v3→v4）
    const submitForm = formFields({ expectedVersion: '2', _idempotencyKey: editKey2, intent: 'submit', title: '编辑并提交的 DR 球管增配', quantity: '2', unitPrice: '1234.56' });
    const savedSubmit = await h.app.inject({ method: 'POST', url: `/approvals/${id}`, headers: formHeaders(engineer), payload: formBody(submitForm) });
    expect(savedSubmit.statusCode, savedSubmit.body).toBe(302);
    expect(savedSubmit.headers.location).toBe(`/approvals/${id}`);

    // 5) 详情页（SSR）：状态待科室审批，时间线含 发起 → 修改草稿 ×2 → 提交审批
    const detailPage = await h.app.inject({ method: 'GET', url: `/approvals/${id}`, headers: sessionCookie(engineer) });
    expect(detailPage.statusCode, detailPage.body).toBe(200);
    expect(detailPage.headers['cache-control']).toBe('no-store');
    expect(detailPage.body).toContain('待科室审批');
    expect(detailPage.body).toContain('版本 v4');
    expect(detailPage.body).toContain('编辑并提交的 DR 球管增配');
    expect(detailPage.body).toContain('¥2469.12');
    expect(detailPage.body).toContain('修改草稿');
    expect(detailPage.body).toContain('提交审批');

    // 6) API 视图与 approval_audit_logs / outbox_events 一致
    const detail = await h.app.inject({ method: 'GET', url: `/api/v2/approvals/${id}`, headers: sessionCookie(engineer) });
    const view = (detail.json() as { data: { approval: { status: string; version: number; currentNode: string | null; title: string; timeline: Array<{ action: string; toStatus: string; operatorId: string }> } } }).data.approval;
    expect(view).toMatchObject({ status: 'pending_dept', version: 4, currentNode: 'dept', title: '编辑并提交的 DR 球管增配' });
    expect(view.timeline.map((t) => t.action)).toEqual(['create', 'update', 'update', 'submit']);
    expect(view.timeline.map((t) => t.toStatus)).toEqual(['draft', 'draft', 'draft', 'pending_dept']);
    const auditRows = await h.pool.query(`SELECT application_version, action, to_status FROM approval_audit_logs WHERE application_id = $1 ORDER BY application_version`, [id]);
    expect(auditRows.rows).toEqual([
      { application_version: 1, action: 'create', to_status: 'draft' },
      { application_version: 2, action: 'update', to_status: 'draft' },
      { application_version: 3, action: 'update', to_status: 'draft' },
      { application_version: 4, action: 'submit', to_status: 'pending_dept' },
    ]);
    const outbox = await h.pool.query(`SELECT event_type, entity_version FROM outbox_events WHERE entity_id = $1 ORDER BY id`, [id]);
    expect(outbox.rows.map((r) => r.event_type)).toEqual(['approval.created', 'approval.updated', 'approval.updated', 'approval.submitted']);
  });

  it('SSR 编辑保存错误路径：未知字段 400 / 缺少 expectedVersion 400 / 过期版本 409，均 HTML 回显 + no-store，草稿不变', async () => {
    const created = await createAs(engineer, validCreate({ submit: false }));
    const id = created.id;

    const unknown = await h.app.inject({ method: 'POST', url: `/approvals/${id}`, headers: formHeaders(engineer), payload: formBody(formFields({ expectedVersion: '1', evil: '1' })) });
    expect(unknown.statusCode).toBe(400);
    expect(unknown.headers['content-type']).toContain('text/html');
    expect(unknown.headers['cache-control']).toBe('no-store');
    expect(unknown.body).toContain('form-error');

    const noVersion = await h.app.inject({ method: 'POST', url: `/approvals/${id}`, headers: formHeaders(engineer), payload: formBody(formFields()) });
    expect(noVersion.statusCode).toBe(400);
    expect(noVersion.headers['cache-control']).toBe('no-store');
    expect(noVersion.body).toContain('缺少 expectedVersion');

    const stale = await h.app.inject({ method: 'POST', url: `/approvals/${id}`, headers: formHeaders(engineer), payload: formBody(formFields({ expectedVersion: '99' })) });
    expect(stale.statusCode).toBe(409);
    expect(stale.headers['cache-control']).toBe('no-store');
    expect(stale.body).toContain('版本冲突');

    const row = await h.pool.query('SELECT status, version FROM approval_applications WHERE id = $1', [id]);
    expect(row.rows[0]).toEqual({ status: 'draft', version: 1 });
  });
});

describe('approvals SSR：列表筛选空字符串归一化', () => {
  it('/approvals?type=&urgency= 归一化为 undefined → 200 HTML；非法枚举仍 400；API 列表保持严格', async () => {
    await createAs(engineer, validCreate({ submit: false }));
    for (const url of ['/approvals?type=', '/approvals?type=&urgency=', '/approvals?tab=all&type=&urgency=&q=', '/approvals?type=procurement_increase&urgency=']) {
      const res = await h.app.inject({ method: 'GET', url, headers: sessionCookie(engineer) });
      expect(res.statusCode, `${url} -> ${res.body.slice(0, 200)}`).toBe(200);
      expect(res.headers['content-type']).toContain('text/html');
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toContain('审批中心');
    }
    const badSsr = await h.app.inject({ method: 'GET', url: '/approvals?type=bogus', headers: sessionCookie(engineer) });
    expect(badSsr.statusCode).toBe(400);
    expect(badSsr.json()).toMatchObject({ success: false, error: { code: 'VALIDATION_ERROR' } });
    const badApi = await h.app.inject({ method: 'GET', url: '/api/v2/approvals?type=', headers: sessionCookie(engineer) });
    expect(badApi.statusCode).toBe(400);
    expect(badApi.json()).toMatchObject({ success: false, error: { code: 'VALIDATION_ERROR' } });
  });
});

describe('approvals SSR：错误响应统一 Cache-Control: no-store（400/403/404/415/422）', () => {
  it('创建 400 回显、403 守卫、404 notFoundView、编辑 403、415 纯文本、422 决策/提交错误均 no-store', async () => {
    const created = await createAs(engineer, validCreate({ submit: false }));
    const id = created.id;

    // 400：创建表单未知字段 → 错误回显
    const badCreate = await h.app.inject({ method: 'POST', url: '/approvals', headers: formHeaders(engineer), payload: formBody(formFields({ evil: '1' })) });
    expect(badCreate.statusCode).toBe(400);
    expect(badCreate.headers['content-type']).toContain('text/html');
    expect(badCreate.headers['cache-control']).toBe('no-store');

    // 403：viewer 访问 GET /approvals/new（全局守卫拒绝）
    const forbidden = await h.app.inject({ method: 'GET', url: '/approvals/new', headers: sessionCookie(viewer) });
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.headers['cache-control']).toBe('no-store');

    // 404：notFoundView（不存在的审批详情）
    const missing = await h.app.inject({ method: 'GET', url: '/approvals/APR-00000000000000000000', headers: sessionCookie(engineer) });
    expect(missing.statusCode).toBe(404);
    expect(missing.headers['content-type']).toContain('text/html');
    expect(missing.headers['cache-control']).toBe('no-store');
    expect(missing.body).toContain('无法完成操作');

    // 403：notFoundView（非申请人访问他人草稿编辑页）
    const editForbidden = await h.app.inject({ method: 'GET', url: `/approvals/${id}/edit`, headers: sessionCookie(admin) });
    expect(editForbidden.statusCode).toBe(403);
    expect(editForbidden.headers['cache-control']).toBe('no-store');

    // 415：POST 非表单 content-type（JSON）→ 纯文本 415 + no-store（创建 / 编辑 / 决策 / 提交 / 归档）
    const nonForm = [
      { url: '/approvals', headers: authHeaders(engineer) },
      { url: `/approvals/${id}`, headers: authHeaders(engineer) },
      { url: `/approvals/${id}/decisions`, headers: authHeaders(admin) },
      { url: `/approvals/${id}/submit`, headers: authHeaders(engineer) },
      { url: `/approvals/${id}/archive`, headers: authHeaders(admin) },
    ];
    for (const { url, headers } of nonForm) {
      const res = await h.app.inject({ method: 'POST', url, headers, payload: {} });
      expect(res.statusCode, url).toBe(415);
      expect(res.headers['cache-control'], url).toBe('no-store');
      expect(res.body, url).toBe('仅支持表单提交');
    }

    // 400：SSR 决策表单非法载荷（notFoundView）
    const badDecision = await h.app.inject({ method: 'POST', url: `/approvals/${id}/decisions`, headers: formHeaders(admin), payload: formBody({ action: 'bogus', expectedVersion: '1' }) });
    expect(badDecision.statusCode).toBe(400);
    expect(badDecision.headers['cache-control']).toBe('no-store');
    expect(badDecision.body).toContain('无法完成操作');

    // 400：SSR 决策页 query 非法（框架校验错误 JSON）→ 400 且 no-store
    const badDecidePage = await h.app.inject({ method: 'GET', url: `/approvals/${id}/decide?action=bogus`, headers: sessionCookie(admin) });
    expect(badDecidePage.statusCode).toBe(400);
    expect(badDecidePage.headers['cache-control']).toBe('no-store');

    // 422：SSR 决策提交（驳回无意见 → 决策页错误回显）
    const submitted = await createAs(engineer, validCreate({ submit: true }));
    const rejectNoComment = await h.app.inject({ method: 'POST', url: `/approvals/${submitted.id}/decisions`, headers: formHeaders(admin), payload: formBody({ action: 'reject', comment: '', expectedVersion: '2' }) });
    expect(rejectNoComment.statusCode).toBe(422);
    expect(rejectNoComment.headers['content-type']).toContain('text/html');
    expect(rejectNoComment.headers['cache-control']).toBe('no-store');
    expect(rejectNoComment.body).toContain('form-error');

    // 422：SSR 提交草稿失败（提交守卫：论证过短 → notFoundView，页面显示业务提示而非「守卫未通过：submit」）
    const shortDraft = await createAs(engineer, { ...validCreate(), details: { ...(validCreate().details as Record<string, unknown>), justification: '太短' }, submit: false });
    const badSubmit = await h.app.inject({ method: 'POST', url: `/approvals/${shortDraft.id}/submit`, headers: formHeaders(engineer), payload: formBody({ expectedVersion: '1', _idempotencyKey: `ssr-it-submit-${Date.now()}` }) });
    expect(badSubmit.statusCode).toBe(422);
    expect(badSubmit.headers['cache-control']).toBe('no-store');
    expect(badSubmit.body).toContain('无法完成操作');
    expect(badSubmit.body).toContain('论证说明不少于 10 字');
    expect(badSubmit.body).not.toContain('守卫未通过：submit');

    // 决策接口的 422 错误路径（守卫）仍走 JSON API 且 no-store（全局错误处理器）
    const apiReject = await decide(admin, submitted.id, { action: 'reject', comment: '   ', expectedVersion: 2 });
    expect(apiReject.statusCode).toBe(422);
    expect(apiReject.headers['cache-control']).toBe('no-store');
    expect(apiReject.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.STATE_GUARD_FAILED } });
  });

  it('SSR 采购增配守卫业务提示：4 字论证「保存并提交」→ 422 页面显示可操作文案（非「守卫未通过：submit」）；≥10 字且单价>0 提交成功', async () => {
    const base = formFields({ intent: 'submit', justification: '论证说明', unitPrice: '12000.00', budgetAmount: '50000.00' });
    const bad = await h.app.inject({ method: 'POST', url: '/approvals', headers: formHeaders(engineer), payload: formBody(base) });
    expect(bad.statusCode, bad.body).toBe(422);
    expect(bad.headers['cache-control']).toBe('no-store');
    expect(bad.body).toContain('form-error');
    expect(bad.body).toContain('论证说明不少于 10 字');
    expect(bad.body).not.toContain('守卫未通过：submit');
    // 表单底部常驻提交提示（定义驱动 submitHint）
    const newPage = await h.app.inject({ method: 'GET', url: '/approvals/new?type=procurement_increase', headers: sessionCookie(engineer) });
    expect(newPage.body).toContain('提交前需单价大于 0 且论证说明不少于 10 字');
    expect(newPage.body).toContain('data-submit-hint');

    const ok = await h.app.inject({ method: 'POST', url: '/approvals', headers: formHeaders(engineer), payload: formBody({ ...base, justification: '设备老化导致检查排队，需增配以保障临床诊疗需求。', _idempotencyKey: `ssr-it-ok-${Date.now()}` }) });
    expect(ok.statusCode, ok.body).toBe(302);
    const id = String(ok.headers.location).split('/').pop() as string;
    const row = await h.app.inject({ method: 'GET', url: `/api/v2/approvals/${id}`, headers: sessionCookie(engineer) });
    expect((row.json() as { data: { approval: { status: string; version: number } } }).data.approval).toMatchObject({ status: 'pending_dept', version: 2 });
  });

  it('SSR 草稿守卫不满足：编辑保存并提交 → 422 业务文案；详情页无提交按钮但展示暂不可提交原因；编辑修正后保存并提交成功', async () => {
    const created = await createAs(engineer, { ...validCreate(), submit: false, details: { ...(validCreate().details as Record<string, unknown>), justification: '论证说明' } });
    const id = created.id;
    const detail = await h.app.inject({ method: 'GET', url: `/approvals/${id}`, headers: sessionCookie(engineer) });
    expect(detail.statusCode, detail.body).toBe(200);
    expect(detail.body).not.toContain(`action="/approvals/${id}/submit"`);
    expect(detail.body).toContain('data-submit-blocked');
    expect(detail.body).toContain('论证说明不少于 10 字');
    expect(detail.body).not.toContain('守卫未通过：submit');
    // 编辑页：渲染 submitHint；保存并提交（4 字论证）→ 422 回显业务文案（使用页面隐藏域版本与幂等键）
    const edit = await h.app.inject({ method: 'GET', url: `/approvals/${id}/edit`, headers: sessionCookie(engineer) });
    expect(edit.statusCode, edit.body).toBe(200);
    expect(edit.body).toContain('提交前需单价大于 0 且论证说明不少于 10 字');
    const editKey = hidden(edit.body, '_idempotencyKey');
    const bad = await h.app.inject({ method: 'POST', url: `/approvals/${id}`, headers: formHeaders(engineer), payload: formBody(formFields({ expectedVersion: hidden(edit.body, 'expectedVersion'), _idempotencyKey: editKey, intent: 'submit', justification: '论证说明' })) });
    expect(bad.statusCode, bad.body).toBe(422);
    expect(bad.body).toContain('论证说明不少于 10 字');
    expect(bad.body).not.toContain('守卫未通过：submit');
    // 修正论证后重新打开编辑页（版本已变）保存并提交 → 302，pending_dept
    const edit2 = await h.app.inject({ method: 'GET', url: `/approvals/${id}/edit`, headers: sessionCookie(engineer) });
    expect(edit2.statusCode, edit2.body).toBe(200);
    const key2 = hidden(edit2.body, '_idempotencyKey');
    const good = await h.app.inject({ method: 'POST', url: `/approvals/${id}`, headers: formHeaders(engineer), payload: formBody(formFields({ expectedVersion: hidden(edit2.body, 'expectedVersion'), _idempotencyKey: key2, intent: 'submit', justification: '设备老化导致检查排队，需增配以保障临床诊疗需求。' })) });
    expect(good.statusCode, good.body).toBe(302);
    const row = await h.app.inject({ method: 'GET', url: `/api/v2/approvals/${id}`, headers: sessionCookie(engineer) });
    expect((row.json() as { data: { approval: { status: string; version: number } } }).data.approval).toMatchObject({ status: 'pending_dept' });
  });
});
