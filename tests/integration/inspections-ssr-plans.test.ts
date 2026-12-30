import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { sessionCookie, auditCount, outboxCount } from './auth-fixture.js';
import {
  setupInspections,
  uniqueName,
  futureDue,
  type InspectionsCtx,
  type PlanItemView,
  type TaskItem,
  type RiskItem,
} from './inspections-fixture.js';

/**
 * S5-a inspections SSR 页面与表单集成测试（真实 PG + buildApp + Eta 模板）：
 * /inspections 工作台、/inspections/tasks 列表（mine/status 筛选 + 分页）、新建任务、执行页（手机卡片化、PDA 扫码输入框）、
 * 开始/完成/取消表单；/inspections/plans 列表/新建/详情/编辑/启停；/inspection-risks 列表/登记/详情/处理/整改/验证/关闭；
 * CSRF Origin、415、400 回显、409/422 错误页、403 越权、404；写操作经 runCommand 同事务写审计/outbox；模板无内联脚本/样式/hx-on。
 */

let c: InspectionsCtx;
let h: InspectionsCtx['h'];
let admin: string;
let engineer: string;
let viewer: string;
let call: InspectionsCtx['call'];
let createPlan: InspectionsCtx['createPlan'];
let createTask: InspectionsCtx['createTask'];
let createRisk: InspectionsCtx['createRisk'];
let formHeaders: InspectionsCtx['formHeaders'];
let postForm: InspectionsCtx['postForm'];
let getPage: InspectionsCtx['getPage'];

beforeAll(async () => {
  c = await setupInspections();
  h = c.h;
  admin = c.admin;
  engineer = c.engineer;
  viewer = c.viewer;
  call = c.call;
  createPlan = c.createPlan;
  createTask = c.createTask;
  createRisk = c.createRisk;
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


describe('inspections SSR 巡检计划（列表/新建/编辑/详情/启停）', () => {
  it('列表与新建：/inspections/plans 筛选 + 新建入口按权限；/inspections/plans/new 表单；POST 创建 302 详情；viewer 403', async () => {
    const tag = uniqueName('SSR计划');
    const plan = await createPlan({ name: `${tag}-甲`, frequency: 'daily' });
    const plan2 = await createPlan({ name: `${tag}-乙`, frequency: 'quarterly' });

    const list = await getPage(admin, `/inspections/plans?q=${encodeURIComponent(tag)}`);
    expect(list.statusCode).toBe(200);
    expect(list.body).toContain('巡检计划');
    expect(list.body).toContain('href="/inspections/plans/new"');
    expect(list.body).toContain(plan.name);
    expect(list.body).toContain(plan2.name);
    expect(list.body).toContain('每日');
    expect(list.body).toContain('每季度');
    expect(list.body).toContain(`href="/inspections/plans/${plan.id}"`);
    expect(list.body).toContain(`href="/inspections/plans/${plan.id}/edit"`);
    expect(list.body).toContain('第 1 / 1 页（共 2 条）');
    expectCleanHtml(list.body);
    const byFreq = await getPage(admin, `/inspections/plans?q=${encodeURIComponent(tag)}&frequency=daily`);
    expect(byFreq.body).toContain(plan.name);
    expect(byFreq.body).not.toContain(plan2.name);
    expect((await getPage(admin, '/inspections/plans?status=bogus')).statusCode).toBe(400);

    const viewerList = await getPage(viewer, `/inspections/plans?q=${encodeURIComponent(tag)}`);
    expect(viewerList.statusCode).toBe(200);
    expect(viewerList.body).not.toContain('href="/inspections/plans/new"');
    expect(viewerList.body).not.toContain(`href="/inspections/plans/${plan.id}/edit"`);
    expectCleanHtml(viewerList.body);

    const form = await getPage(engineer, '/inspections/plans/new');
    expect(form.statusCode).toBe(200);
    expect(form.body).toContain('新建巡检计划');
    expect(form.body).toContain('name="equipmentId"');
    expect(form.body).toContain('name="frequency"');
    expect(form.body).toContain('name="itemsText"');
    expect(form.body).toContain('name="_idempotencyKey"');
    expect(form.body).toContain('action="/inspections/plans"');
    expectCleanHtml(form.body);
    expect((await getPage(viewer, '/inspections/plans/new')).statusCode).toBe(403);

    // 非表单 415；校验失败 400 回显；成功 302 详情
    const notForm = await h.app.inject({ method: 'POST', url: '/inspections/plans', headers: { ...formHeaders(admin), 'content-type': 'application/json' }, payload: {} });
    expect(notForm.statusCode).toBe(415);
    const invalid = await postForm(admin, '/inspections/plans', `name=${encodeURIComponent('计划')}&equipmentId=${c.equipmentId}&itemsText=${encodeURIComponent('  ')}`);
    expect(invalid.statusCode).toBe(400);
    expect(invalid.body).toContain('请检查必填项与格式');
    const name = uniqueName('SSR表单计划');
    const key = `ssr-it-plan-${Date.now()}`;
    const body = `name=${encodeURIComponent(name)}&equipmentId=${c.equipmentId}&frequency=weekly&description=${encodeURIComponent('SSR 计划说明')}&itemsText=${encodeURIComponent('外观检查\n电源检查\n运行状态')}&_idempotencyKey=${key}`;
    const ok = await postForm(admin, '/inspections/plans', body);
    expect(ok.statusCode, ok.body).toBe(302);
    const loc = ok.location ?? '';
    expect(loc).toMatch(/^\/inspections\/plans\/IP-[A-Za-z0-9_-]+$/);
    const id = loc.slice('/inspections/plans/'.length);
    const api = await call<{ item: PlanItemView }>('GET', `/api/v2/inspections/plans/${id}`, admin);
    expect(api.body.data!.item).toMatchObject({ name, frequency: 'weekly', description: 'SSR 计划说明', status: 'active', version: 1 });
    expect(api.body.data!.item.items.map((i) => i.label)).toEqual(['外观检查', '电源检查', '运行状态']);
    // 同幂等键重放 → 302 同一详情，不重复创建
    const replay = await postForm(admin, '/inspections/plans', body);
    expect(replay.statusCode).toBe(302);
    expect(replay.location).toBe(loc);
    expect(await auditCount(h.pool, `entity = 'inspection_plan' AND entity_id = $1 AND action = 'inspections.plan_create'`, [id])).toBe(1);
    expect((await postForm(viewer, '/inspections/plans', body)).statusCode).toBe(403);
  });

  it('详情/编辑/启停：详情按权限渲染编辑/启停/生成任务入口；编辑回填并保存（旧版本 409）；启停 302；viewer 只读；404', async () => {
    const plan = await createPlan({ name: uniqueName('SSR详情计划') });
    const id = plan.id;

    const detail = await getPage(admin, `/inspections/plans/${id}`);
    expect(detail.statusCode).toBe(200);
    expect(detail.body).toContain(plan.name);
    expect(detail.body).toContain('版本 v1');
    expect(detail.body).toContain('编辑计划');
    expect(detail.body).toContain(`href="/inspections/plans/${id}/edit"`);
    expect(detail.body).toContain(`href="/inspections/tasks/new?planId=${id}"`);
    expect(detail.body).toContain(`action="/inspections/plans/${id}/status"`);
    expect(detail.body).toContain('停用计划');
    expect(detail.body).toContain('外观与附件完整');
    expectCleanHtml(detail.body);

    const viewerDetail = await getPage(viewer, `/inspections/plans/${id}`);
    expect(viewerDetail.statusCode).toBe(200);
    expect(viewerDetail.body).toContain('仅可查看');
    expect(viewerDetail.body).not.toContain('编辑计划');
    expect(viewerDetail.body).not.toContain(`href="/inspections/plans/${id}/edit"`);
    expect(viewerDetail.body).not.toContain(`action="/inspections/plans/${id}/status"`);
    expectCleanHtml(viewerDetail.body);

    // 编辑页：回填 expectedVersion=1 与名称；viewer 403；生成任务入口预设计划
    const edit = await getPage(admin, `/inspections/plans/${id}/edit`);
    expect(edit.statusCode).toBe(200);
    expect(edit.body).toContain('编辑巡检计划');
    expect(edit.body).toContain('name="expectedVersion" value="1"');
    expect(edit.body).toContain(plan.name);
    expect(edit.body).toContain(`action="/inspections/plans/${id}"`);
    expectCleanHtml(edit.body);
    expect((await getPage(viewer, `/inspections/plans/${id}/edit`)).statusCode).toBe(403);
    const newTaskPreset = await getPage(admin, `/inspections/tasks/new?planId=${id}`);
    expect(newTaskPreset.statusCode).toBe(200);
    expect(newTaskPreset.body).toContain(plan.name);

    // 保存修改（expectedVersion=1 → 2）
    const newName = `${plan.name}-改`;
    const saved = await postForm(admin, `/inspections/plans/${id}`, `expectedVersion=1&name=${encodeURIComponent(newName)}&equipmentId=${c.equipment2Id}&frequency=daily&description=${encodeURIComponent('改后说明')}&itemsText=${encodeURIComponent('新项一\n新项二')}&_idempotencyKey=ssr-edit-plan-${Date.now()}`);
    expect(saved.statusCode, saved.body).toBe(302);
    expect(saved.location).toBe(`/inspections/plans/${id}`);
    const after = await call<{ item: PlanItemView }>('GET', `/api/v2/inspections/plans/${id}`, admin);
    expect(after.body.data!.item).toMatchObject({ name: newName, equipmentId: c.equipment2Id, frequency: 'daily', description: '改后说明', version: 2 });
    expect(after.body.data!.item.items.map((i) => i.label)).toEqual(['新项一', '新项二']);

    // 旧版本保存 → 409 错误页
    const stale = await postForm(admin, `/inspections/plans/${id}`, `expectedVersion=1&name=${encodeURIComponent('旧版本')}&equipmentId=${c.equipmentId}&itemsText=${encodeURIComponent('项')}`);
    expect(stale.statusCode).toBe(409);
    expect(stale.body).toContain('版本冲突');
    // 非表单编辑 POST → 415
    const notForm = await h.app.inject({ method: 'POST', url: `/inspections/plans/${id}`, headers: { ...formHeaders(admin), 'content-type': 'application/json' }, payload: {} });
    expect(notForm.statusCode).toBe(415);

    // 停用（expectedVersion=2 → 3）：详情不再显示生成任务入口
    const off = await postForm(engineer, `/inspections/plans/${id}/status`, `expectedVersion=2&status=inactive&_idempotencyKey=ssr-plan-status-${Date.now()}`);
    expect(off.statusCode, off.body).toBe(302);
    expect(off.location).toBe(`/inspections/plans/${id}`);
    const offDetail = await getPage(admin, `/inspections/plans/${id}`);
    expect(offDetail.statusCode).toBe(200);
    expect(offDetail.body).toContain('停用');
    expect(offDetail.body).toContain('启用计划');
    expect(offDetail.body).not.toContain(`href="/inspections/tasks/new?planId=${id}"`);
    expect((await postForm(viewer, `/inspections/plans/${id}/status`, 'expectedVersion=3&status=active')).statusCode).toBe(403);
    // 不存在计划 → 404 页面
    const nf = await getPage(admin, '/inspections/plans/IP-00000000000000000000');
    expect(nf.statusCode).toBe(404);
    expect(nf.body).toContain('巡检计划不存在');
    const nfEdit = await getPage(admin, '/inspections/plans/IP-00000000000000000000/edit');
    expect(nfEdit.statusCode).toBe(404);
  });
});

describe('inspections SSR 风险待办（登记/处理/整改/验证/关闭 + 流转日志）', () => {
  it('列表与登记：/inspection-risks 筛选（状态/等级/超期）；/inspection-risks/new 表单；POST 创建 302 详情；viewer 403；匿名 302', async () => {
    const tag = uniqueName('SSR风险');
    const open = await createRisk({ title: `${tag}-甲`, severity: 'high' });
    const overdue = await createRisk({ title: `${tag}-乙`, severity: 'low', dueAt: new Date(Date.now() - 3600 * 1000).toISOString() });

    const list = await getPage(admin, `/inspection-risks?q=${encodeURIComponent(tag)}`);
    expect(list.statusCode).toBe(200);
    expect(list.body).toContain('风险待办');
    expect(list.body).toContain('登记风险待办');
    expect(list.body).toContain('href="/inspection-risks/new"');
    expect(list.body).toContain(open.title);
    expect(list.body).toContain(overdue.title);
    expect(list.body).toContain('待处理');
    expect(list.body).toContain('已超期');
    expect(list.body).toContain(`href="/inspection-risks/${open.id}"`);
    expectCleanHtml(list.body);
    const overdueOnly = await getPage(admin, `/inspection-risks?q=${encodeURIComponent(tag)}&overdue=1`);
    expect(overdueOnly.statusCode).toBe(200);
    expect(overdueOnly.body).toContain(overdue.title);
    expect(overdueOnly.body).not.toContain(open.title);
    const bySev = await getPage(admin, `/inspection-risks?q=${encodeURIComponent(tag)}&severity=low`);
    expect(bySev.body).toContain(overdue.title);
    expect(bySev.body).not.toContain(open.title);
    expect((await getPage(admin, '/inspection-risks?severity=fatal')).statusCode).toBe(400);

    const viewerList = await getPage(viewer, `/inspection-risks?q=${encodeURIComponent(tag)}`);
    expect(viewerList.statusCode).toBe(200);
    expect(viewerList.body).not.toContain('href="/inspection-risks/new"');
    expectCleanHtml(viewerList.body);
    const anon = await getPage(null, '/inspection-risks');
    expect(anon.statusCode).toBe(302);
    expect(anon.location).toBe('/login?next=%2Finspection-risks');

    // 登记表单（含 taskId 预设隐藏字段）
    const task = await createTask({ title: uniqueName('风险来源任务') });
    const form = await getPage(engineer, `/inspection-risks/new?taskId=${task.id}&equipmentId=${c.equipmentId}&title=${encodeURIComponent('预设风险')}`);
    expect(form.statusCode).toBe(200);
    expect(form.body).toContain('登记风险待办');
    expect(form.body).toContain('name="equipmentId"');
    expect(form.body).toContain('name="severity"');
    expect(form.body).toContain('name="assigneeId"');
    expect(form.body).toContain('name="dueAt"');
    expect(form.body).toContain(`name="taskId" value="${task.id}"`);
    expect(form.body).toContain('预设风险');
    expect(form.body).toContain('action="/inspection-risks"');
    expectCleanHtml(form.body);
    expect((await getPage(viewer, '/inspection-risks/new')).statusCode).toBe(403);

    // 非表单 415；校验失败 400 回显；成功 302 详情
    const notForm = await h.app.inject({ method: 'POST', url: '/inspection-risks', headers: { ...formHeaders(admin), 'content-type': 'application/json' }, payload: {} });
    expect(notForm.statusCode).toBe(415);
    const invalid = await postForm(admin, '/inspection-risks', `equipmentId=${c.equipmentId}&title=&assigneeId=${c.engineerUserId}`);
    expect(invalid.statusCode).toBe(400);
    expect(invalid.body).toContain('请检查必填项与格式');
    const title = uniqueName('SSR表单风险');
    const ok = await postForm(
      admin,
      '/inspection-risks',
      `equipmentId=${c.equipmentId}&taskId=${task.id}&title=${encodeURIComponent(title)}&severity=critical&assigneeId=${c.engineerUserId}&description=${encodeURIComponent('SSR 登记风险描述')}&_idempotencyKey=ssr-it-risk-${Date.now()}`,
    );
    expect(ok.statusCode, ok.body).toBe(302);
    const loc = ok.location ?? '';
    expect(loc).toMatch(/^\/inspection-risks\/IR-[A-Za-z0-9_-]+$/);
    const id = loc.slice('/inspection-risks/'.length);
    const api = await call<{ item: RiskItem }>('GET', `/api/v2/inspection-risks/${id}`, admin);
    expect(api.body.data!.item).toMatchObject({ title, taskId: task.id, severity: 'critical', status: 'open', version: 1 });
    expect(await auditCount(h.pool, `entity = 'inspection_risk' AND entity_id = $1 AND action = 'inspections.risk_create'`, [id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'inspection_risk' AND entity_id = $1 AND event_type = 'inspection_risk.created'`, [id])).toBe(1);
    expect((await postForm(viewer, '/inspection-risks', `equipmentId=${c.equipmentId}&title=x&assigneeId=${c.engineerUserId}`)).statusCode).toBe(403);
  });

  it('详情与闭环表单：engineer 开始/整改；admin 验证/关闭；engineer 验证 403；viewer 只读；流转日志 5 条；旧版本 409；404', async () => {
    const risk = await createRisk({ title: uniqueName('SSR闭环风险') });
    const id = risk.id;

    // 待处理详情：engineer 可见开始处理 + 登记整改；不可见验证/关闭
    const p1 = await getPage(engineer, `/inspection-risks/${id}`);
    expect(p1.statusCode).toBe(200);
    expect(p1.body).toContain(risk.title);
    expect(p1.body).toContain('版本 v1');
    expect(p1.body).toContain(`action="/inspection-risks/${id}/start"`);
    expect(p1.body).toContain(`action="/inspection-risks/${id}/rectify"`);
    expect(p1.body).not.toContain(`action="/inspection-risks/${id}/verify"`);
    expect(p1.body).not.toContain(`action="/inspection-risks/${id}/close"`);
    expect(p1.body).toContain('流转日志（1）');
    expect(p1.body).toContain('登记风险');
    expectCleanHtml(p1.body);

    // viewer 只读提示
    const pv = await getPage(viewer, `/inspection-risks/${id}`);
    expect(pv.statusCode).toBe(200);
    expect(pv.body).toContain('仅可查看');
    expect(pv.body).not.toContain(`action="/inspection-risks/${id}/start"`);
    expect(pv.body).not.toContain(`action="/inspection-risks/${id}/rectify"`);
    expectCleanHtml(pv.body);

    // 开始处理：非表单 415；viewer 403；成功 302
    const notForm = await h.app.inject({ method: 'POST', url: `/inspection-risks/${id}/start`, headers: { ...formHeaders(engineer), 'content-type': 'application/json' }, payload: {} });
    expect(notForm.statusCode).toBe(415);
    expect((await postForm(viewer, `/inspection-risks/${id}/start`, 'expectedVersion=1')).statusCode).toBe(403);
    const started = await postForm(engineer, `/inspection-risks/${id}/start`, `expectedVersion=1&note=${encodeURIComponent('已安排处理')}&_idempotencyKey=ssr-risk-start-${Date.now()}`);
    expect(started.statusCode, started.body).toBe(302);
    expect(started.location).toBe(`/inspection-risks/${id}`);

    // 处理中详情：engineer 可见登记整改；无开始
    const p2 = await getPage(engineer, `/inspection-risks/${id}`);
    expect(p2.body).toContain('处理中');
    expect(p2.body).toContain(`action="/inspection-risks/${id}/rectify"`);
    expect(p2.body).not.toContain(`action="/inspection-risks/${id}/start"`);
    expect(p2.body).toContain('流转日志（2）');

    // 整改说明为空 → 400；成功整改 302
    const badRect = await postForm(engineer, `/inspection-risks/${id}/rectify`, 'expectedVersion=2&rectificationNote=');
    expect(badRect.statusCode).toBe(400);
    expect(badRect.body).toContain('登记整改失败');
    const rect = await postForm(engineer, `/inspection-risks/${id}/rectify`, `expectedVersion=2&rectificationNote=${encodeURIComponent('更换部件并测试正常')}&_idempotencyKey=ssr-risk-rectify-${Date.now()}`);
    expect(rect.statusCode, rect.body).toBe(302);

    // 已整改：engineer 无验证/关闭入口；admin 可见验证表单；engineer 提交验证 403
    const p3eng = await getPage(engineer, `/inspection-risks/${id}`);
    expect(p3eng.statusCode).toBe(200);
    expect(p3eng.body).toContain('已整改');
    expect(p3eng.body).not.toContain(`action="/inspection-risks/${id}/verify"`);
    expect(p3eng.body).not.toContain(`action="/inspection-risks/${id}/close"`);
    const p3adm = await getPage(admin, `/inspection-risks/${id}`);
    expect(p3adm.statusCode).toBe(200);
    expect(p3adm.body).toContain(`action="/inspection-risks/${id}/verify"`);
    expect(p3adm.body).not.toContain(`action="/inspection-risks/${id}/close"`);
    expect((await postForm(engineer, `/inspection-risks/${id}/verify`, 'expectedVersion=3')).statusCode).toBe(403);

    // 旧版本验证 → 409 错误页
    const stale = await postForm(admin, `/inspection-risks/${id}/verify`, 'expectedVersion=1&note=旧版本');
    expect(stale.statusCode).toBe(409);
    expect(stale.body).toContain('版本冲突');
    // 验证成功 → 302
    const verified = await postForm(admin, `/inspection-risks/${id}/verify`, `expectedVersion=3&note=${encodeURIComponent('复查合格')}&_idempotencyKey=ssr-risk-verify-${Date.now()}`);
    expect(verified.statusCode, verified.body).toBe(302);

    // 已验证：admin 可见关闭表单，无验证表单；engineer 无任何动作
    const p4adm = await getPage(admin, `/inspection-risks/${id}`);
    expect(p4adm.body).toContain('已验证');
    expect(p4adm.body).toContain(`action="/inspection-risks/${id}/close"`);
    expect(p4adm.body).not.toContain(`action="/inspection-risks/${id}/verify"`);
    const p4eng = await getPage(engineer, `/inspection-risks/${id}`);
    expect(p4eng.body).not.toContain(`action="/inspection-risks/${id}/close"`);
    expect(p4eng.body).not.toContain(`action="/inspection-risks/${id}/verify"`);
    expect((await postForm(engineer, `/inspection-risks/${id}/close`, 'expectedVersion=4')).statusCode).toBe(403);

    // 关闭成功 → 302；终态只读，日志 5 条
    const closed = await postForm(admin, `/inspection-risks/${id}/close`, `expectedVersion=4&note=${encodeURIComponent('闭环归档')}&_idempotencyKey=ssr-risk-close-${Date.now()}`);
    expect(closed.statusCode, closed.body).toBe(302);
    expect(closed.location).toBe(`/inspection-risks/${id}`);
    const final = await getPage(admin, `/inspection-risks/${id}`);
    expect(final.statusCode).toBe(200);
    expect(final.body).toContain('风险待办已关闭，只读。');
    expect(final.body).toContain('版本 v5');
    expect(final.body).toContain('流转日志（5）');
    expect(final.body).toContain('复查合格');
    expect(final.body).toContain('闭环归档');
    expect(final.body).not.toContain(`action="/inspection-risks/${id}/start"`);
    expect(final.body).not.toContain(`action="/inspection-risks/${id}/rectify"`);
    expect(final.body).not.toContain(`action="/inspection-risks/${id}/verify"`);
    expect(final.body).not.toContain(`action="/inspection-risks/${id}/close"`);
    expectCleanHtml(final.body);

    // 终态再提交关闭 → 422 错误页
    const again = await postForm(admin, `/inspection-risks/${id}/close`, 'expectedVersion=5');
    expect(again.statusCode).toBe(422);
    expect(again.body).toContain('关闭失败');

    // 数据侧：流转日志 5 条 + 审计/outbox 各 5 条
    const logs = await c.riskLogs(id, admin);
    expect(logs.map((l) => l.action)).toEqual(['create', 'start', 'rectify', 'verify', 'close']);
    expect(await auditCount(h.pool, `entity = 'inspection_risk' AND entity_id = $1`, [id])).toBe(5);
    expect(await outboxCount(h.pool, `entity = 'inspection_risk' AND entity_id = $1`, [id])).toBe(5);

    // 不存在风险 → 404 页面
    const nf = await getPage(admin, '/inspection-risks/IR-00000000000000000000');
    expect(nf.statusCode).toBe(404);
    expect(nf.body).toContain('风险待办不存在');
  });
});
