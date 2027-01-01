import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { sessionCookie, auditCount, outboxCount } from './auth-fixture.js';
import { setupWorkorders, uniqueTitle, type WorkordersCtx, type WorkorderItem } from './workorders-fixture.js';

/**
 * S3-b workorders SSR 页面与表单集成测试（真实 PG + buildApp + Eta 模板）：
 * /workorders 列表（筛选/分页/新建入口按权限）、/workorders/new、/workorders/:id、/workorders/:id/edit、
 * 表单 POST（CSRF Origin、415、400 回显、409/422 错误页）；派工/接单/到场/完工/临床验收/关闭/取消表单；
 * 写操作经 runCommand 同事务写历史/审计/outbox；首页工作台工单入口与总数；模板无内联脚本/样式/hx-on。
 */

let c: WorkordersCtx;
let h: WorkordersCtx['h'];
let admin: string;
let engineer: string;
let viewer: string;
let call: WorkordersCtx['call'];
let createWorkorder: WorkordersCtx['createWorkorder'];
let advance: WorkordersCtx['advance'];
let formHeaders: WorkordersCtx['formHeaders'];
let postForm: WorkordersCtx['postForm'];
let getPage: WorkordersCtx['getPage'];

beforeAll(async () => {
  c = await setupWorkorders();
  h = c.h;
  admin = c.admin;
  engineer = c.engineer;
  viewer = c.viewer;
  call = c.call;
  createWorkorder = c.createWorkorder;
  advance = c.advance;
  formHeaders = c.formHeaders;
  postForm = c.postForm;
  getPage = c.getPage;
});

afterAll(async () => {
  await h.close();
});

function expectCleanHtml(html: string): void {
  expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
  expect(html).not.toMatch(/\son[a-z]+\s*=\s*["']/i);
  expect(html).not.toMatch(/\shx-on[a-z:-]*\s*=/i);
  expect(html).not.toMatch(/\shx-vals\s*=\s*["']js:/i);
  expect(html).not.toMatch(/\sstyle\s*=\s*["']/i);
}

describe('workorders SSR 列表与新建报修表单', () => {
  it('GET /workorders：列表页渲染（标题/筛选/工单卡片/分页/新建入口按权限）；未登录 302 /login?next=…；无内联脚本/样式', async () => {
    const tag = uniqueTitle('SSR列表工单');
    const mine = await createWorkorder({ title: `${tag}-甲`, priority: 'high' });
    const other = await createWorkorder({ title: `${tag}-乙`, priority: 'low' });
    await advance(other.id, 'dispatched', 1);

    // admin：可见新建报修 + 待派工编辑入口
    const res = await getPage(admin, `/workorders?q=${encodeURIComponent(tag)}`);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<h1 id="workorders-title">工单池</h1>');
    expect(res.body).toContain('新建报修');
    expect(res.body).toContain('href="/workorders/new"');
    expect(res.body).toContain('/public/css/workorders.css');
    expect(res.body).toContain('/public/css/tokens.css');
    expect(res.body).toContain(mine.title);
    expect(res.body).toContain(other.title);
    expect(res.body).toContain('待派工');
    expect(res.body).toContain('已派工');
    expect(res.body).toContain(`href="/workorders/${mine.id}"`);
    expect(res.body).toContain(`href="/workorders/${mine.id}/edit"`);
    expect(res.body).not.toContain(`href="/workorders/${other.id}/edit"`);
    expect(res.body).toContain('第 1 / 1 页（共 2 条）');
    expect(res.body).toContain('工单');
    expectCleanHtml(res.body);

    // 筛选：status=dispatched 仅乙；priority=high 仅甲；分页 pageSize 不支持 SSR（固定 20），用筛选验证
    const byStatus = await getPage(admin, `/workorders?q=${encodeURIComponent(tag)}&status=dispatched`);
    expect(byStatus.statusCode).toBe(200);
    expect(byStatus.body).toContain(other.title);
    expect(byStatus.body).not.toContain(mine.title);
    const byPriority = await getPage(admin, `/workorders?q=${encodeURIComponent(tag)}&priority=high`);
    expect(byPriority.statusCode).toBe(200);
    expect(byPriority.body).toContain(mine.title);
    expect(byPriority.body).not.toContain(other.title);
    // 非法筛选参数（fastify schema 校验）→ 400，不 500
    const bad = await getPage(admin, '/workorders?status=bogus');
    expect(bad.statusCode).toBe(400);

    // viewer（只读）：无新建报修入口、无编辑入口，仍可见列表
    const viewerRes = await getPage(viewer, `/workorders?q=${encodeURIComponent(tag)}`);
    expect(viewerRes.statusCode).toBe(200);
    expect(viewerRes.body).toContain(mine.title);
    expect(viewerRes.body).not.toContain('href="/workorders/new"');
    expect(viewerRes.body).not.toContain(`href="/workorders/${mine.id}/edit"`);
    expectCleanHtml(viewerRes.body);

    // 未登录 → 302 /login?next=%2Fworkorders
    const anon = await getPage(null, '/workorders');
    expect(anon.statusCode).toBe(302);
    expect(anon.location).toBe('/login?next=%2Fworkorders');
  });

  it('GET /workorders/new：admin/engineer 200 表单渲染（设备下拉/幂等键/必填）；viewer 403；未登录 302', async () => {
    const page = await getPage(admin, '/workorders/new');
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('新建报修工单');
    expect(page.body).toContain('name="equipmentId"');
    expect(page.body).toContain('工单夹具 DR 主机');
    expect(page.body).toContain('name="title"');
    expect(page.body).toContain('name="description"');
    expect(page.body).toContain('name="priority"');
    expect(page.body).toContain('name="_idempotencyKey"');
    expect(page.body).toContain('action="/workorders"');
    expect(page.body).toContain('提交报修');
    expectCleanHtml(page.body);
    expect((await getPage(engineer, '/workorders/new')).statusCode).toBe(200);
    expect((await getPage(viewer, '/workorders/new')).statusCode).toBe(403);
    const anon = await getPage(null, '/workorders/new');
    expect(anon.statusCode).toBe(302);
    expect(anon.location).toBe('/login?next=%2Fworkorders%2Fnew');
  });

  it('POST /workorders：CSRF 缺失 403；非表单 415；校验失败 400 回显；成功 302 详情（同事务历史+审计+outbox）', async () => {
    // 缺少 Origin / X-Requested-With → CSRF 403
    const noCsrf = await h.app.inject({
      method: 'POST',
      url: '/workorders',
      headers: { cookie: sessionCookie(admin).cookie, 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'equipmentId=x&title=csrf%E7%BC%BA%E5%A4%B1&description=x',
    });
    expect(noCsrf.statusCode).toBe(403);
    // 非表单 Content-Type → 415
    const notForm = await h.app.inject({ method: 'POST', url: '/workorders', headers: { ...formHeaders(admin), 'content-type': 'application/json' }, payload: { title: 'x' } });
    expect(notForm.statusCode).toBe(415);
    // 校验失败 → 400 回显（回填已填值）
    const invalid = await postForm(admin, '/workorders', `equipmentId=${c.equipmentId}&title=&description=&priority=normal`);
    expect(invalid.statusCode).toBe(400);
    expect(invalid.body).toContain('请检查必填项与格式');
    expect(invalid.body).toContain('新建报修工单');
    expectCleanHtml(invalid.body);
    // 成功创建 → 302 /workorders/:id
    const title = uniqueTitle('SSR表单工单');
    const key = `ssr-it-wo-${Date.now()}`;
    const ok = await postForm(
      admin,
      '/workorders',
      `equipmentId=${c.equipmentId}&title=${encodeURIComponent(title)}&description=${encodeURIComponent('SSR 故障描述\n第二行')}&department=${encodeURIComponent('影像科')}&contactPhone=13800000000&priority=urgent&_idempotencyKey=${key}`,
    );
    expect(ok.statusCode, ok.body).toBe(302);
    const loc = ok.location ?? '';
    expect(loc).toMatch(/^\/workorders\/WO-[A-Za-z0-9_-]+$/);
    const id = loc.slice('/workorders/'.length);
    const detail = await call<{ item: WorkorderItem }>('GET', `/api/v2/workorders/${id}`, admin);
    expect(detail.statusCode).toBe(200);
    expect(detail.body.data!.item).toMatchObject({
      title,
      description: 'SSR 故障描述\n第二行',
      department: '影像科',
      contactPhone: '13800000000',
      priority: 'urgent',
      status: 'pending_dispatch',
      version: 1,
    });
    expect(await auditCount(h.pool, `entity = 'workorder' AND entity_id = $1 AND action = 'workorders.create'`, [id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'workorder' AND entity_id = $1 AND event_type = 'workorder.created'`, [id])).toBe(1);
    // 同幂等键重放（模拟刷新重复提交）→ 仍 302 同一详情，不重复创建
    const replay = await postForm(
      admin,
      '/workorders',
      `equipmentId=${c.equipmentId}&title=${encodeURIComponent(title)}&description=${encodeURIComponent('SSR 故障描述\n第二行')}&department=${encodeURIComponent('影像科')}&contactPhone=13800000000&priority=urgent&_idempotencyKey=${key}`,
    );
    expect(replay.statusCode).toBe(302);
    expect(replay.location).toBe(loc);
    expect(await auditCount(h.pool, `entity = 'workorder' AND entity_id = $1 AND action = 'workorders.create'`, [id])).toBe(1);
    // viewer 提交表单 403
    expect((await postForm(viewer, '/workorders', `equipmentId=${c.equipmentId}&title=x&description=y`)).statusCode).toBe(403);
  });
});

describe('workorders SSR 详情/编辑/流转表单', () => {
  it('详情页按权限与状态渲染动作；SSR 编辑（仅待派工；旧版本 409 错误页）；非待派工编辑页 422；不存在 404', async () => {
    const title = uniqueTitle('SSR详情工单');
    const createRes = await postForm(admin, '/workorders', `equipmentId=${c.equipmentId}&title=${encodeURIComponent(title)}&description=${encodeURIComponent('详情描述')}&_idempotencyKey=ssr-it-d-${Date.now()}`);
    expect(createRes.statusCode).toBe(302);
    const id = (createRes.location ?? '').slice('/workorders/'.length);

    // admin 待派工详情：可编辑 + 派工表单 + 取消表单；无接单/到场/完工/验收/关闭表单
    const detail = await getPage(admin, `/workorders/${id}`);
    expect(detail.statusCode).toBe(200);
    expect(detail.body).toContain(title);
    expect(detail.body).toContain('工单编号');
    expect(detail.body).toContain('版本 v1');
    expect(detail.body).toContain('编辑工单');
    expect(detail.body).toContain(`href="/workorders/${id}/edit"`);
    expect(detail.body).toContain(`action="/workorders/${id}/dispatch"`);
    expect(detail.body).toContain(`action="/workorders/${id}/cancel"`);
    expect(detail.body).not.toContain(`action="/workorders/${id}/accept"`);
    expect(detail.body).not.toContain(`action="/workorders/${id}/arrive"`);
    expect(detail.body).not.toContain(`action="/workorders/${id}/complete"`);
    expect(detail.body).not.toContain(`action="/workorders/${id}/clinical-accept"`);
    expect(detail.body).not.toContain(`action="/workorders/${id}/close"`);
    expect(detail.body).toContain('流转历史（1）');
    expect(detail.body).toContain('报修');
    expectCleanHtml(detail.body);

    // viewer 详情：只读（无编辑/派工/取消表单）
    const viewerDetail = await getPage(viewer, `/workorders/${id}`);
    expect(viewerDetail.statusCode).toBe(200);
    expect(viewerDetail.body).not.toContain('编辑工单');
    expect(viewerDetail.body).not.toContain(`action="/workorders/${id}/dispatch"`);
    expect(viewerDetail.body).not.toContain(`action="/workorders/${id}/cancel"`);

    // engineer（有 write 无 dispatch 以外的动作权限？engineer 有 dispatch）：待派工详情可见派工
    const engDetail = await getPage(engineer, `/workorders/${id}`);
    expect(engDetail.statusCode).toBe(200);
    expect(engDetail.body).toContain(`action="/workorders/${id}/dispatch"`);

    // 编辑页：admin 200；viewer 403；回填 expectedVersion
    const editPage = await getPage(admin, `/workorders/${id}/edit`);
    expect(editPage.statusCode).toBe(200);
    expect(editPage.body).toContain('编辑工单');
    expect(editPage.body).toContain(`name="expectedVersion" value="1"`);
    expect(editPage.body).toContain(`value="${title}"`);
    expectCleanHtml(editPage.body);
    expect((await getPage(viewer, `/workorders/${id}/edit`)).statusCode).toBe(403);

    // SSR 编辑保存（expectedVersion=1）→ 302 详情；字段生效 version=2
    const editRes = await postForm(admin, `/workorders/${id}`, `expectedVersion=1&equipmentId=${c.equipment2Id}&title=${encodeURIComponent(`${title}-改`)}&description=${encodeURIComponent('改后描述')}&department=${encodeURIComponent('放射科')}&contactPhone=&priority=high&_idempotencyKey=ssr-it-edit-${Date.now()}`);
    expect(editRes.statusCode, editRes.body).toBe(302);
    expect(editRes.location).toBe(`/workorders/${id}`);
    const afterEdit = await call<{ item: WorkorderItem }>('GET', `/api/v2/workorders/${id}`, admin);
    expect(afterEdit.body.data!.item).toMatchObject({ title: `${title}-改`, equipmentId: c.equipment2Id, priority: 'high', version: 2, status: 'pending_dispatch' });

    // 旧版本 SSR 编辑 → 409 渲染错误页
    const staleEdit = await postForm(admin, `/workorders/${id}`, `expectedVersion=1&equipmentId=${c.equipmentId}&title=${encodeURIComponent('旧版本')}&description=x&priority=normal`);
    expect(staleEdit.statusCode).toBe(409);
    expect(staleEdit.body).toContain('版本冲突');
    expectCleanHtml(staleEdit.body);

    // 非表单编辑 POST → 415
    const notForm = await h.app.inject({ method: 'POST', url: `/workorders/${id}`, headers: { ...formHeaders(admin), 'content-type': 'application/json' }, payload: {} });
    expect(notForm.statusCode).toBe(415);

    // 不存在工单：详情 404 页面；编辑页 404
    const ghost = 'WO-00000000000000000000';
    const nf = await getPage(admin, `/workorders/${ghost}`);
    expect(nf.statusCode).toBe(404);
    expect(nf.body).toContain('工单不存在');
    const nfEdit = await getPage(admin, `/workorders/${ghost}/edit`);
    expect(nfEdit.statusCode).toBe(404);

    // 派工后编辑页 422（仅待派工可编辑）
    const dispatchRes = await postForm(admin, `/workorders/${id}/dispatch`, `expectedVersion=2&assignedTo=${c.engineerUserId}&dispatchNote=${encodeURIComponent('SSR 派工')}&_idempotencyKey=ssr-it-disp-${Date.now()}`);
    expect(dispatchRes.statusCode, dispatchRes.body).toBe(302);
    expect(dispatchRes.location).toBe(`/workorders/${id}`);
    const afterDispatch = await call<{ item: WorkorderItem }>('GET', `/api/v2/workorders/${id}`, admin);
    expect(afterDispatch.body.data!.item).toMatchObject({ status: 'dispatched', assignedToName: 'it_engineer', dispatchNote: 'SSR 派工', version: 3 });
    const editAfterDispatch = await getPage(admin, `/workorders/${id}/edit`);
    expect(editAfterDispatch.statusCode).toBe(422);
    expect(editAfterDispatch.body).toContain('仅待派工工单可编辑');
  });

  it('SSR 流转全链：派工 → 接单 → 到场 → 完工 → 临床验收 → 关闭；每步 302 详情并同事务写历史/审计/outbox；终态只读提示', async () => {
    const w = await createWorkorder({ title: uniqueTitle('SSR流转工单') });
    const id = w.id;
    // 派工表单：参数非法 400 错误页；viewer 403；非表单 415；成功 302
    const badDispatch = await postForm(admin, `/workorders/${id}/dispatch`, 'expectedVersion=1&assignedTo=');
    expect(badDispatch.statusCode).toBe(400);
    expect(badDispatch.body).toContain('派工失败');
    expect((await postForm(viewer, `/workorders/${id}/dispatch`, `expectedVersion=1&assignedTo=${c.engineerUserId}`)).statusCode).toBe(403);
    const notForm = await h.app.inject({ method: 'POST', url: `/workorders/${id}/dispatch`, headers: { ...formHeaders(admin), 'content-type': 'application/json' }, payload: {} });
    expect(notForm.statusCode).toBe(415);
    const d = await postForm(admin, `/workorders/${id}/dispatch`, `expectedVersion=1&assignedTo=${c.engineerUserId}&dispatchNote=${encodeURIComponent('请到场')}&_idempotencyKey=ssr-flow-d-${Date.now()}`);
    expect(d.statusCode, d.body).toBe(302);
    expect(d.location).toBe(`/workorders/${id}`);

    // 已派工详情（engineer）：接单 + 取消表单；无派工/编辑
    const p2 = await getPage(engineer, `/workorders/${id}`);
    expect(p2.statusCode).toBe(200);
    expect(p2.body).toContain(`action="/workorders/${id}/accept"`);
    expect(p2.body).toContain(`action="/workorders/${id}/cancel"`);
    expect(p2.body).not.toContain(`action="/workorders/${id}/dispatch"`);
    expect(p2.body).not.toContain('编辑工单');

    // 接单
    const a = await postForm(engineer, `/workorders/${id}/accept`, `expectedVersion=2&_idempotencyKey=ssr-flow-a-${Date.now()}`);
    expect(a.statusCode, a.body).toBe(302);
    // 到场
    const r = await postForm(engineer, `/workorders/${id}/arrive`, `expectedVersion=3&_idempotencyKey=ssr-flow-r-${Date.now()}`);
    expect(r.statusCode, r.body).toBe(302);
    // 完工页可见完工表单
    const p4 = await getPage(engineer, `/workorders/${id}`);
    expect(p4.body).toContain(`action="/workorders/${id}/complete"`);
    const cp = await postForm(engineer, `/workorders/${id}/complete`, `expectedVersion=4&completionNote=${encodeURIComponent('更换配件完成')}&_idempotencyKey=ssr-flow-c-${Date.now()}`);
    expect(cp.statusCode, cp.body).toBe(302);
    // 临床验收
    const p5 = await getPage(engineer, `/workorders/${id}`);
    expect(p5.body).toContain(`action="/workorders/${id}/clinical-accept"`);
    expect(p5.body).not.toContain(`action="/workorders/${id}/cancel"`);
    const cl = await postForm(engineer, `/workorders/${id}/clinical-accept`, `expectedVersion=5&clinicalNote=${encodeURIComponent('临床验收通过')}&_idempotencyKey=ssr-flow-cl-${Date.now()}`);
    expect(cl.statusCode, cl.body).toBe(302);
    // 关闭
    const p6 = await getPage(admin, `/workorders/${id}`);
    expect(p6.body).toContain(`action="/workorders/${id}/close"`);
    const closed = await postForm(admin, `/workorders/${id}/close`, `expectedVersion=6&_idempotencyKey=ssr-flow-close-${Date.now()}`);
    expect(closed.statusCode, closed.body).toBe(302);

    // 终态详情：只读提示，无任何流转/编辑表单
    const final = await getPage(admin, `/workorders/${id}`);
    expect(final.statusCode).toBe(200);
    expect(final.body).toContain('工单已关闭，只读。');
    expect(final.body).toContain('版本 v7');
    expect(final.body).toContain('流转历史（7）');
    expect(final.body).not.toContain('编辑工单');
    for (const suffix of ['dispatch', 'accept', 'arrive', 'complete', 'clinical-accept', 'close', 'cancel']) {
      expect(final.body).not.toContain(`action="/workorders/${id}/${suffix}"`);
    }
    expectCleanHtml(final.body);

    // 终态后提交关闭表单（旧版本/非法状态）→ 422 错误页
    const again = await postForm(admin, `/workorders/${id}/close`, 'expectedVersion=7');
    expect(again.statusCode).toBe(422);
    expect(again.body).toContain('关闭失败');
    expectCleanHtml(again.body);

    // 数据侧：历史 7 条 + 审计/outbox 各 7 条
    const hist = await call<{ items: Array<{ action: string; workorderVersion: number }> }>('GET', `/api/v2/workorders/${id}/history`, admin);
    expect(hist.body.data!.items.map((x) => x.action)).toEqual(['create', 'dispatch', 'accept', 'arrive', 'complete', 'clinical_accept', 'close']);
    expect(await auditCount(h.pool, `entity = 'workorder' AND entity_id = $1`, [id])).toBe(7);
    expect(await outboxCount(h.pool, `entity = 'workorder' AND entity_id = $1`, [id])).toBe(7);
  });

  it('SSR 取消表单：待派工可取消（302，写入原因，详情只读）；取消原因为空 400；已完工不可取消 422；旧版本 409', async () => {
    const w = await createWorkorder({ title: uniqueTitle('SSR取消工单') });
    const id = w.id;
    // 取消原因为空 → 400 错误页
    const emptyReason = await postForm(engineer, `/workorders/${id}/cancel`, 'expectedVersion=1&cancelReason=');
    expect(emptyReason.statusCode).toBe(400);
    expect(emptyReason.body).toContain('取消失败');
    expectCleanHtml(emptyReason.body);
    // 旧版本 → 409 错误页
    const stale = await postForm(engineer, `/workorders/${id}/cancel`, `expectedVersion=9&cancelReason=${encodeURIComponent('旧版本')}`);
    expect(stale.statusCode).toBe(409);
    expect(stale.body).toContain('版本冲突');
    // 正常取消 → 302
    const ok = await postForm(engineer, `/workorders/${id}/cancel`, `expectedVersion=1&cancelReason=${encodeURIComponent('报修重复')}&_idempotencyKey=ssr-cancel-${Date.now()}`);
    expect(ok.statusCode, ok.body).toBe(302);
    expect(ok.location).toBe(`/workorders/${id}`);
    const detail = await getPage(engineer, `/workorders/${id}`);
    expect(detail.statusCode).toBe(200);
    expect(detail.body).toContain('工单已取消，只读。');
    expect(detail.body).toContain('报修重复');
    expect(detail.body).toContain('版本 v2');
    expect(detail.body).not.toContain(`action="/workorders/${id}/cancel"`);
    // 已取消后任何流转表单提交 → 422
    const after = await postForm(engineer, `/workorders/${id}/accept`, 'expectedVersion=2');
    expect(after.statusCode).toBe(422);
    // 已完工不可取消
    const w2 = await createWorkorder({ title: uniqueTitle('SSR完工不可取消') });
    const adv = await advance(w2.id, 'completed', 1);
    const cancelCompleted = await postForm(engineer, `/workorders/${w2.id}/cancel`, `expectedVersion=${adv.version}&cancelReason=${encodeURIComponent('太晚')}`);
    expect(cancelCompleted.statusCode).toBe(422);
    expect(cancelCompleted.body).toContain('当前状态不可取消工单');
  });

  it('首页工作台：显示工单池入口与总数（admin/engineer/viewer 有 workorder:read）；首页不再有报修入口（发起申请/报修改由列表页与 hero 动作）；导航显示「工单池」', async () => {
    const tag = uniqueTitle('首页工单');
    await createWorkorder({ title: `${tag}-1` });
    await createWorkorder({ title: `${tag}-2` });
    const eng = await getPage(engineer, '/');
    expect(eng.statusCode).toBe(200);
    expect(eng.body).toContain('工单池');
    expect(eng.body).toContain('href="/workorders"');
    expect(eng.body).not.toContain('href="/workorders/new"');
    expect(eng.body).toMatch(/工单池共 \d+ 条/);
    expect(eng.body).toContain('<span>工单池</span>');
    const viewerHome = await getPage(viewer, '/');
    expect(viewerHome.statusCode).toBe(200);
    expect(viewerHome.body).toContain('href="/workorders"');
    expect(viewerHome.body).not.toContain('href="/workorders/new"');
    expect(viewerHome.body).toContain('<span>工单池</span>');
    // 匿名首页 302 到 /login（空 body），不显示工单导航
    const anon = await h.app.inject({ method: 'GET', url: '/' });
    expect(anon.statusCode).toBe(302);
    expect(anon.headers.location).toBe('/login');
    expect(anon.body).not.toContain('href="/workorders"');
    // 首页无工单 CSS（仅工作台按需加载 approvals.css）
    expect(eng.body).not.toContain('/public/css/workorders.css');
  });
});
