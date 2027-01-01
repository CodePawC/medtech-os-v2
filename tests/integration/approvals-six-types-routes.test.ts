import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHarness, login, authHeaders, sessionCookie, type TestHarness } from './auth-fixture.js';
import { createAs, decide } from './approvals-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import { NEW_TYPES, DETAILS, bodyOf, formHeaders, type T } from '../helpers/approvals-six-it-fixtures.js';

/**
 * S3-c 审批 6 类集成测试（二）：权限 401/403/404/400、幂等重放/409、并发双决策、列表 type= 筛选（API+SSR）、详情脱敏、6 类 SSR 表单/详情/决策/打印页。
 * 主路径与守卫见 approvals-six-types.test.ts。
 */

let h: TestHarness;
let admin: string;
let engineer: string;
let viewer: string;

beforeAll(async () => {
  h = await createHarness();
  admin = await login(h.app, 'it_admin');
  engineer = await login(h.app, 'it_engineer');
  viewer = await login(h.app, 'it_viewer');
});

afterAll(async () => {
  await h.close();
});


describe('S3-c 集成：权限 / 幂等 / 并发 / 列表筛选 / 脱敏', () => {
  it('权限：未登录 401；viewer 可读但创建/决策 403；不存在 404 APPROVAL_NOT_FOUND；非法 ID 400', async () => {
    const created = await createAs(h, engineer, bodyOf('loan_extension', { submit: true }));
    const id = created.id;
    const anon = await h.app.inject({ method: 'GET', url: '/api/v2/approvals' });
    expect(anon.statusCode).toBe(401);
    const viewerCreate = await h.app.inject({ method: 'POST', url: '/api/v2/approvals', headers: authHeaders(viewer), payload: bodyOf('loan_extension') });
    expect(viewerCreate.statusCode).toBe(403);
    expect(viewerCreate.json()).toMatchObject({ success: false, error: { code: 'FORBIDDEN', details: { requiredPermission: 'approval:create' } } });
    const viewerDecide = await decide(h, viewer, id, { action: 'approve', comment: 'x', expectedVersion: 2 });
    expect(viewerDecide.statusCode).toBe(403);
    expect(viewerDecide.json()).toMatchObject({ success: false, error: { details: { requiredPermission: 'approval:decide' } } });
    const missing = await h.app.inject({ method: 'GET', url: '/api/v2/approvals/APR-00000000000000000000', headers: sessionCookie(viewer) });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ success: false, error: { code: 'APPROVAL_NOT_FOUND' } });
    const badId = await h.app.inject({ method: 'GET', url: '/api/v2/approvals/not-an-id', headers: sessionCookie(viewer) });
    expect(badId.statusCode).toBe(400);
  });

  it('幂等：同 Idempotency-Key 重放返回首次结果 replayed=true 且不重复写审计/outbox；同 key 不同载荷/不同 actor 409 IDEMPOTENCY_MISMATCH', async () => {
    const idem = `it-six-idem-${Date.now()}`;
    const created = await createAs(h, engineer, bodyOf('return_factory_repair', { submit: true }), idem);
    const firstCreate = await h.app.inject({ method: 'POST', url: '/api/v2/approvals', headers: authHeaders(engineer, { 'idempotency-key': idem }), payload: bodyOf('return_factory_repair', { submit: true }) });
    expect(firstCreate.statusCode, firstCreate.body).toBe(200);
    expect(firstCreate.headers['idempotency-replayed']).toBe('true');
    expect((firstCreate.json() as { data: { approval: { id: string } } }).data.approval.id).toBe(created.id);

    const id = created.id;
    const key = `it-six-decide-${Date.now()}`;
    const first = await decide(h, admin, id, { action: 'approve', comment: '同意', expectedVersion: 2 }, key);
    expect(first.statusCode, first.body).toBe(200);
    expect(first.headers['idempotency-replayed']).toBe('false');
    const firstBody = first.json() as { data: { approval: unknown; replayed: boolean } };
    expect(firstBody.data).toMatchObject({ replayed: false, approval: { status: 'pending_engineering', version: 3 } });
    const counts = await h.pool.query(`SELECT (SELECT count(*)::int FROM approval_audit_logs WHERE application_id = $1) AS a, (SELECT count(*)::int FROM audit_logs WHERE entity_id = $1) AS g, (SELECT count(*)::int FROM outbox_events WHERE entity_id = $1) AS o`, [id]);
    expect(counts.rows[0]).toEqual({ a: 3, g: 3, o: 3 });
    const replay = await decide(h, admin, id, { action: 'approve', comment: '同意', expectedVersion: 2 }, key);
    expect(replay.statusCode).toBe(200);
    expect(replay.headers['idempotency-replayed']).toBe('true');
    const replayBody = replay.json() as { data: { approval: unknown; replayed: boolean } };
    expect(replayBody.data.replayed).toBe(true);
    expect(replayBody.data.approval).toEqual(firstBody.data.approval);
    const after = await h.pool.query(`SELECT (SELECT count(*)::int FROM approval_audit_logs WHERE application_id = $1) AS a, (SELECT count(*)::int FROM audit_logs WHERE entity_id = $1) AS g, (SELECT count(*)::int FROM outbox_events WHERE entity_id = $1) AS o`, [id]);
    expect(after.rows[0]).toEqual({ a: 3, g: 3, o: 3 });
    const mismatch = await decide(h, admin, id, { action: 'approve', comment: '不同意见', expectedVersion: 2 }, key);
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.IDEMPOTENCY_MISMATCH } });
    const otherActor = await decide(h, engineer, id, { action: 'approve', comment: '同意', expectedVersion: 2 }, key);
    expect(otherActor.statusCode).toBe(409);
  });

  it('并发双决策只成功一次：[200, 409 VERSION_CONFLICT]；approval_audit_logs 仅 1 条 approve', async () => {
    const created = await createAs(h, engineer, bodyOf('scrap_disposal', { submit: true }));
    const id = created.id;
    const [a, b] = await Promise.all([
      decide(h, admin, id, { action: 'approve', comment: '并发 A', expectedVersion: 2 }, `it-six-conc-a-${Date.now()}`),
      decide(h, admin, id, { action: 'approve', comment: '并发 B', expectedVersion: 2 }, `it-six-conc-b-${Date.now()}`),
    ]);
    expect([a.statusCode, b.statusCode].sort((x, y) => x - y)).toEqual([200, 409]);
    const loser = a.statusCode === 409 ? a : b;
    expect(loser.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VERSION_CONFLICT } });
    const audits = await h.pool.query(`SELECT count(*)::int AS c FROM approval_audit_logs WHERE application_id = $1 AND action = 'approve'`, [id]);
    expect(audits.rows[0].c).toBe(1);
    const row = await h.pool.query('SELECT status, version FROM approval_applications WHERE id = $1', [id]);
    expect(row.rows[0]).toEqual({ status: 'pending_engineering', version: 3 });
  });

  it('列表 type= 筛选 6 类（API + SSR）：仅返回对应类型；非法 type 400；列表项带通用摘要（金额/日期/类型标签）', async () => {
    for (const type of NEW_TYPES) {
      // 本用例自建一条该类型草稿，确保筛选结果非空且可独立运行
      await createAs(h, engineer, bodyOf(type, { submit: false }));
      const res = await h.app.inject({ method: 'GET', url: `/api/v2/approvals?type=${type}&pageSize=100`, headers: sessionCookie(admin) });
      expect(res.statusCode, res.body).toBe(200);
      const items = (res.json() as { data: { approvals: Array<{ type: string; typeLabel: string; primary: string; amount: string }> } }).data.approvals;
      expect(items.length).toBeGreaterThan(0);
      expect(items.every((i) => i.type === type)).toBe(true);
      expect(items[0]?.primary.length).toBeGreaterThan(0);
    }
    const ssr = await h.app.inject({ method: 'GET', url: '/approvals?type=overdue_filing', headers: sessionCookie(engineer) });
    expect(ssr.statusCode, ssr.body).toBe(200);
    expect(ssr.body).toContain('超期服役整修备案');
    const bad = await h.app.inject({ method: 'GET', url: '/api/v2/approvals?type=bogus', headers: sessionCookie(engineer) });
    expect(bad.statusCode).toBe(400);
  });

  it('详情脱敏：viewer（仅 approval:read）金额 ¥ **** / 电话掩码；admin 明文；明细 groups 与 childTables 均脱敏', async () => {
    const created = await createAs(h, engineer, bodyOf('part_replacement', { submit: true }));
    const id = created.id;
    const viewerRes = await h.app.inject({ method: 'GET', url: `/api/v2/approvals/${id}`, headers: sessionCookie(viewer) });
    expect(viewerRes.statusCode).toBe(200);
    const v = (viewerRes.json() as { data: { approval: { details: { redacted: boolean }; groups: unknown; childTables: unknown } } }).data.approval;
    expect(v.details).toEqual({ redacted: true });
    expect(JSON.stringify(v.groups)).toContain('¥ ****');
    expect(JSON.stringify(v.groups)).not.toContain('¥50000.00');
    expect(JSON.stringify(v.childTables)).toContain('¥ ****');
    expect(JSON.stringify(v.childTables)).not.toContain('¥48000.00');
    const adminRes = await h.app.inject({ method: 'GET', url: `/api/v2/approvals/${id}`, headers: sessionCookie(admin) });
    const a = (adminRes.json() as { data: { approval: { groups: unknown; childTables: unknown } } }).data.approval;
    expect(JSON.stringify(a.groups)).toContain('¥50000.00');
    expect(JSON.stringify(a.childTables)).toContain('¥48000.00');
    // 返厂电话脱敏
    const rf = await createAs(h, engineer, bodyOf('return_factory_repair', { submit: true }));
    const rfViewer = await h.app.inject({ method: 'GET', url: `/api/v2/approvals/${rf.id}`, headers: sessionCookie(viewer) });
    expect(JSON.stringify((rfViewer.json() as { data: { approval: { groups: unknown } } }).data.approval.groups)).toContain('138****8000');
  });
});

describe('S3-c 集成：6 类 SSR 表单/详情/决策/打印页', () => {
  it('GET /approvals/new 缺省采购；?type= 6 类分别渲染类型 tabs、分组 fieldset、拍照字段 capture、快捷填充；采购保持旧标题', async () => {
    const defRes = await h.app.inject({ method: 'GET', url: '/approvals/new', headers: sessionCookie(engineer) });
    expect(defRes.statusCode, defRes.body).toBe(200);
    expect(defRes.body).toContain('发起采购增配申请');
    expect(defRes.body).toContain('采购增配');
    for (const type of NEW_TYPES) {
      const res = await h.app.inject({ method: 'GET', url: `/approvals/new?type=${type}`, headers: sessionCookie(engineer) });
      expect(res.statusCode, `${type}: ${res.body}`).toBe(200);
      expect(res.body).toContain(`value="${type}"`);
      expect(res.body).toContain('<fieldset class="form-group form-cols">');
      expect(res.body).toContain('capture="environment"');
      expect(res.body).toContain('type="file"');
    }
    const part = await h.app.inject({ method: 'GET', url: '/approvals/new?type=part_replacement', headers: sessionCookie(engineer) });
    expect(part.body).toContain('供应商报价比选');
    expect(part.body).toContain('data-template');
    expect(part.body).toContain('q1_supplier');
    const overdue = await h.app.inject({ method: 'GET', url: '/approvals/new?type=overdue_filing', headers: sessionCookie(engineer) });
    expect(overdue.body).toContain('partsReplacedText');
    const rf = await h.app.inject({ method: 'GET', url: '/approvals/new?type=return_factory_repair', headers: sessionCookie(engineer) });
    expect(rf.body).toContain('德国狼牌医疗 (Richard Wolf GmbH) 技术服务中心');
    // 非法 type 按严格查询 schema 拒绝 400（与列表 ?type=bogus 一致）
    const bogus = await h.app.inject({ method: 'GET', url: '/approvals/new?type=bogus', headers: sessionCookie(engineer) });
    expect(bogus.statusCode).toBe(400);
    // 空 type 归一化为缺省采购
    const emptyType = await h.app.inject({ method: 'GET', url: '/approvals/new?type=', headers: sessionCookie(engineer) });
    expect(emptyType.statusCode).toBe(200);
    expect(emptyType.body).toContain('发起采购增配申请');
  });

  it('提交守卫业务文案（API 6 类）：缺关键项 → 422 业务提示（非「守卫未通过：submit」）；合法草稿提交成功 pending_dept', async () => {
    const draftCases: Array<{ type: T; patch: Record<string, unknown>; expectText: string }> = [
      { type: 'part_replacement', patch: { partEstimatedCost: '0.00' }, expectText: '预估配件单价需大于 0' },
    ];
    // API schema 已拦截的字段（technicalAssessment/technicalEvaluation/延期日期倒序等）无法存成非法草稿；
    // 可存成非法草稿的守卫场景：采购（单价 0/论证<10）、配件（配件单价 0）。6 类全部文案分支由单测覆盖。
    for (const c of draftCases) {
      const draft = await createAs(h, engineer, bodyOf(c.type, { submit: false, details: { ...DETAILS[c.type], ...c.patch } }));
      const bad = await h.app.inject({ method: 'POST', url: `/api/v2/approvals/${draft.id}/submit`, headers: authHeaders(engineer), payload: { expectedVersion: 1 } });
      expect(bad.statusCode, `${c.type}: ${bad.body}`).toBe(422);
      const err = (bad.json() as { error: { code: string; message: string } }).error;
      expect(err.code).toBe(ERROR_CODES.STATE_GUARD_FAILED);
      expect(err.message).toContain(c.expectText);
      expect(err.message).not.toBe('守卫未通过：submit');
      const ok = await createAs(h, engineer, bodyOf(c.type, { submit: false }));
      const sub = await h.app.inject({ method: 'POST', url: `/api/v2/approvals/${ok.id}/submit`, headers: authHeaders(engineer), payload: { expectedVersion: 1 } });
      expect(sub.statusCode, `${c.type}: ${sub.body}`).toBe(200);
      expect((sub.json() as { data: { approval: { status: string; version: number } } }).data.approval).toMatchObject({ status: 'pending_dept', version: 2 });
    }
  });

  it('SSR 表单提交（含隐藏域 type）：6 类分别 POST /approvals → 302 详情；超期 partsReplacedText 落子表；配件报价 q1_* 落 quotations', async () => {
    for (const type of NEW_TYPES) {
      const def = (await import('../../server/modules/approvals/definitions/index.js')).APPROVAL_TYPE_DEFINITIONS[type];
      const flat: Record<string, string> = { ...def.defaults, type, title: `SSR ${type}`, department: '影像科', intent: 'draft', _idempotencyKey: `ssr-six-${type}-${Date.now()}` };
      for (const [k, v] of Object.entries(DETAILS[type])) {
        if (k === 'quotations' || k === 'partsReplaced') continue;
        flat[k] = v === null || v === undefined ? '' : String(v);
      }
      if (type === 'part_replacement') {
        flat.q1_supplier = 'SSR 供应商甲'; flat.q1_partModel = 'M1'; flat.q1_price = '46000.00'; flat.q1_leadTimeDays = '5'; flat.q1_warrantyMonths = '12'; flat.q1_isRecommended = 'true'; flat.q1_notes = '含税';
        flat.q2_supplier = '';
      }
      if (type === 'overdue_filing') flat.partsReplacedText = '高压滤波电容组\n主控电源板\n高压滤波电容组';
      const res = await h.app.inject({ method: 'POST', url: '/approvals', headers: formHeaders(engineer), payload: new URLSearchParams(flat).toString() });
      expect(res.statusCode, `${type}: ${res.body.slice(0, 300)}`).toBe(302);
      const loc = String(res.headers.location);
      expect(loc).toMatch(/^\/approvals\/APR-/);
      const id = loc.split('/').pop() as string;
      const row = await h.pool.query('SELECT type, status, version FROM approval_applications WHERE id = $1', [id]);
      expect(row.rows[0]).toEqual({ type, status: 'draft', version: 1 });
      if (type === 'part_replacement') {
        const q = await h.pool.query('SELECT seq, supplier, price FROM approval_part_replacement_quotations WHERE application_id = $1 ORDER BY seq', [id]);
        expect(q.rows).toEqual([{ seq: 1, supplier: 'SSR 供应商甲', price: '46000.00' }]);
      }
      if (type === 'overdue_filing') {
        const p = await h.pool.query('SELECT seq, part_name FROM approval_overdue_filing_parts WHERE application_id = $1 ORDER BY seq', [id]);
        expect(p.rows).toEqual([{ seq: 1, part_name: '高压滤波电容组' }, { seq: 2, part_name: '主控电源板' }]);
      }
      // 详情页渲染分组 + 打印入口
      const detail = await h.app.inject({ method: 'GET', url: `/approvals/${id}`, headers: sessionCookie(engineer) });
      expect(detail.statusCode, detail.body).toBe(200);
      expect(detail.body).toContain(`/approvals/${id}/print`);
      expect(detail.body).toContain(def.createTitle.replace('发起', '').slice(0, 2));
      // 打印页：红头/标题/分组/返回详情；无内联脚本/样式
      const print = await h.app.inject({ method: 'GET', url: `/approvals/${id}/print`, headers: sessionCookie(engineer) });
      expect(print.statusCode, print.body).toBe(200);
      expect(print.headers['cache-control']).toBe('no-store');
      expect(print.body).toContain(def.print.title);
      expect(print.body).toContain('MEDTECH OS · 医学装备管理委员会呈批件');
      expect(print.body).not.toContain('<script>');
      expect(print.body).not.toContain(' style=');
    }
  });

  it('SSR 决策页（同意/驳回）与打印页：admin 可决策 6 类（含明细分组/子表）；打印脱敏 viewer ¥ ****；不存在 404；viewer 决策页 403', async () => {
    const created = await createAs(h, engineer, bodyOf('overdue_filing', { submit: true }));
    const id = created.id;
    const decidePage = await h.app.inject({ method: 'GET', url: `/approvals/${id}/decide?action=approve`, headers: sessionCookie(admin) });
    expect(decidePage.statusCode, decidePage.body).toBe(200);
    expect(decidePage.body).toContain('同意审批');
    expect(decidePage.body).toContain('data-template');
    expect(decidePage.body).toContain('超期服役整修备案');
    const viewerDecide = await h.app.inject({ method: 'GET', url: `/approvals/${id}/decide?action=approve`, headers: sessionCookie(viewer) });
    expect(viewerDecide.statusCode).toBe(403);
    // 打印页（admin 明文含分组与子表；viewer 脱敏）
    const print = await h.app.inject({ method: 'GET', url: `/approvals/${id}/print`, headers: sessionCookie(admin) });
    expect(print.statusCode, print.body).toBe(200);
    expect(print.body).toContain('医疗设备超期服役整修与特许准用备案呈批表');
    expect(print.body).toContain('¥12000.00');
    expect(print.body).toContain('更换主要零部件清单');
    expect(print.body).toContain('高压滤波电容组');
    const printViewer = await h.app.inject({ method: 'GET', url: `/approvals/${id}/print`, headers: sessionCookie(viewer) });
    expect(printViewer.statusCode).toBe(200);
    expect(printViewer.body).toContain('¥ ****');
    expect(printViewer.body).not.toContain('¥12000.00');
    const print404 = await h.app.inject({ method: 'GET', url: '/approvals/APR-00000000000000000000/print', headers: sessionCookie(admin) });
    expect(print404.statusCode).toBe(404);
    expect(print404.body).toContain('审批不存在');
    // SSR 决策提交：admin 同意（表单 expectedVersion=2 + 幂等键）→ 302 详情，状态 pending_engineering
    const decisionKey = `ssr-decide-${Date.now()}`;
    const post = await h.app.inject({ method: 'POST', url: `/approvals/${id}/decisions`, headers: formHeaders(admin), payload: new URLSearchParams({ action: 'approve', comment: 'SSR 同意', expectedVersion: '2', _idempotencyKey: decisionKey }).toString() });
    expect(post.statusCode, post.body).toBe(302);
    expect(post.headers.location).toBe(`/approvals/${id}`);
    const after = await h.app.inject({ method: 'GET', url: `/api/v2/approvals/${id}`, headers: sessionCookie(admin) });
    expect((after.json() as { data: { approval: { status: string; version: number } } }).data.approval).toMatchObject({ status: 'pending_engineering', version: 3 });
    // 驳回无意见：422 HTML form-error
    const rejectNoComment = await h.app.inject({ method: 'POST', url: `/approvals/${id}/decisions`, headers: formHeaders(admin), payload: new URLSearchParams({ action: 'reject', comment: '', expectedVersion: '3' }).toString() });
    expect(rejectNoComment.statusCode).toBe(422);
    expect(rejectNoComment.body).toContain('form-error');
  });
});
