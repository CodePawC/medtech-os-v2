import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { sessionCookie, auditCount, outboxCount } from './auth-fixture.js';
import {
  setupInspections,
  uniqueName,
  futureDue,
  type InspectionsCtx,
  type TaskItem,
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


describe('inspections SSR 工作台与任务列表', () => {
  it('GET /inspections：工作台渲染（统计/我的任务/待处理风险/快捷入口按权限）；导航显示「巡检」；未登录 302 /login?next=…；无内联脚本/样式', async () => {
    const tag = uniqueName('工作台任务');
    const task = await createTask({ title: tag, assigneeId: c.adminUserId });
    const risk = await createRisk({ title: uniqueName('工作台风险') });

    const res = await getPage(admin, '/inspections');
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('巡检工作台');
    expect(res.body).toContain('我的待执行任务');
    expect(res.body).toContain('待处理风险');
    expect(res.body).toContain('超期未闭环风险');
    expect(res.body).toContain('启用巡检计划');
    expect(res.body).toContain('/public/css/inspections.css');
    expect(res.body).toContain('/public/css/tokens.css');
    expect(res.body).toContain('href="/inspections"');
    expect(res.body).toContain('<span>巡检管理</span>');
    expect(res.body).toContain('href="/lifecycle"');
    expect(res.body).toContain('<span>生命周期</span>');
    expect(res.body).toContain('href="/projects"');
    expect(res.body).toContain('<span>项目台账</span>');
    expect(res.body).toContain('href="/negotiations"');
    expect(res.body).toContain('<span>阳光议价</span>');
    expect(res.body).toContain('href="/portal/public"');
    expect(res.body).toContain('<span>公开门户</span>');
    expect(res.body).toContain('href="/finance"');
    expect(res.body).toContain('<span>财务管理</span>');
    expect(res.body).toContain('href="/incentive"');
    expect(res.body).toContain('<span>报修积分</span>');
    expect(res.body).toContain(tag);
    expect(res.body).toContain(`href="/inspections/tasks/${task.id}"`);
    expect(res.body).toContain(risk.title);
    expect(res.body).toContain(`href="/inspection-risks/${risk.id}"`);
    expect(res.body).toContain('href="/inspections/tasks/new"');
    expect(res.body).toContain('href="/inspection-risks/new"');
    expectCleanHtml(res.body);

    const viewerRes = await getPage(viewer, '/inspections');
    expect(viewerRes.statusCode).toBe(200);
    expect(viewerRes.body).not.toContain('href="/inspections/tasks/new"');
    expect(viewerRes.body).not.toContain('href="/inspection-risks/new"');
    expectCleanHtml(viewerRes.body);

    const anon = await getPage(null, '/inspections');
    expect(anon.statusCode).toBe(302);
    expect(anon.location).toBe('/login?next=%2Finspections');
  });

  it('GET /inspections/tasks：列表渲染（筛选 q/status/mine + 分页）；viewer 无新建入口；非法筛选 400；未登录 302', async () => {
    const tag = uniqueName('SSR任务');
    const mine = await createTask({ title: `${tag}-甲`, assigneeId: c.adminUserId });
    const other = await createTask({ title: `${tag}-乙` });
    await c.startTask(other.id, 1, engineer);

    const res = await getPage(admin, `/inspections/tasks?q=${encodeURIComponent(tag)}`);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('巡检任务');
    expect(res.body).toContain('新建巡检任务');
    expect(res.body).toContain('href="/inspections/tasks/new"');
    expect(res.body).toContain(mine.title);
    expect(res.body).toContain(other.title);
    expect(res.body).toContain('待执行');
    expect(res.body).toContain('执行中');
    expect(res.body).toContain(`href="/inspections/tasks/${mine.id}"`);
    expect(res.body).toContain('第 1 / 1 页（共 2 条）');
    expectCleanHtml(res.body);

    // status 筛选
    const byStatus = await getPage(admin, `/inspections/tasks?q=${encodeURIComponent(tag)}&status=in_progress`);
    expect(byStatus.statusCode).toBe(200);
    expect(byStatus.body).toContain(other.title);
    expect(byStatus.body).not.toContain(mine.title);
    // mine=1 仅当前用户任务
    const byMine = await getPage(admin, `/inspections/tasks?q=${encodeURIComponent(tag)}&mine=1`);
    expect(byMine.statusCode).toBe(200);
    expect(byMine.body).toContain(mine.title);
    expect(byMine.body).not.toContain(other.title);
    // 非法筛选参数 → 400
    expect((await getPage(admin, '/inspections/tasks?status=bogus')).statusCode).toBe(400);

    // viewer 只读：无新建入口
    const viewerRes = await getPage(viewer, `/inspections/tasks?q=${encodeURIComponent(tag)}`);
    expect(viewerRes.statusCode).toBe(200);
    expect(viewerRes.body).toContain(mine.title);
    expect(viewerRes.body).not.toContain('href="/inspections/tasks/new"');
    expectCleanHtml(viewerRes.body);

    const anon = await getPage(null, '/inspections/tasks');
    expect(anon.statusCode).toBe(302);
    expect(anon.location).toBe('/login?next=%2Finspections%2Ftasks');
  });

  it('GET /inspections/tasks/new：admin/engineer 200 表单（设备/巡检人/计划下拉、幂等键）；viewer 403；未登录 302', async () => {
    const page = await getPage(admin, '/inspections/tasks/new');
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('新建巡检任务');
    expect(page.body).toContain('name="equipmentId"');
    expect(page.body).toContain('巡检夹具 DR 主机');
    expect(page.body).toContain('name="assigneeId"');
    expect(page.body).toContain('name="planId"');
    expect(page.body).toContain('name="title"');
    expect(page.body).toContain('name="dueAt"');
    expect(page.body).toContain('name="itemsText"');
    expect(page.body).toContain('name="_idempotencyKey"');
    expect(page.body).toContain('action="/inspections/tasks"');
    expect(page.body).toContain('创建任务');
    expectCleanHtml(page.body);
    expect((await getPage(engineer, '/inspections/tasks/new')).statusCode).toBe(200);
    expect((await getPage(viewer, '/inspections/tasks/new')).statusCode).toBe(403);
    const anon = await getPage(null, '/inspections/tasks/new');
    expect(anon.statusCode).toBe(302);
    expect(anon.location).toBe('/login?next=%2Finspections%2Ftasks%2Fnew');
  });

  it('POST /inspections/tasks：CSRF 缺失 403；非表单 415；校验失败 400 回显；成功 302 详情（同事务审计/outbox）；同幂等键重放不重复创建；viewer 403', async () => {
    const noCsrf = await h.app.inject({
      method: 'POST',
      url: '/inspections/tasks',
      headers: { cookie: sessionCookie(admin).cookie, 'content-type': 'application/x-www-form-urlencoded' },
      payload: `equipmentId=${c.equipmentId}&assigneeId=${c.engineerUserId}&title=x&dueAt=${encodeURIComponent(futureDue())}`,
    });
    expect(noCsrf.statusCode).toBe(403);
    const notForm = await h.app.inject({ method: 'POST', url: '/inspections/tasks', headers: { ...formHeaders(admin), 'content-type': 'application/json' }, payload: { title: 'x' } });
    expect(notForm.statusCode).toBe(415);
    const invalid = await postForm(admin, '/inspections/tasks', `equipmentId=${c.equipmentId}&assigneeId=${c.engineerUserId}&title=&dueAt=bad-date`);
    expect(invalid.statusCode).toBe(400);
    expect(invalid.body).toContain('请检查必填项与格式');
    expect(invalid.body).toContain('新建巡检任务');
    expectCleanHtml(invalid.body);

    const title = uniqueName('SSR表单任务');
    const key = `ssr-it-task-${Date.now()}`;
    const due = encodeURIComponent(futureDue());
    const body = `equipmentId=${c.equipmentId}&assigneeId=${c.engineerUserId}&title=${encodeURIComponent(title)}&dueAt=${due}&itemsText=${encodeURIComponent('外观检查\n电源检查')}&_idempotencyKey=${key}`;
    const ok = await postForm(engineer, '/inspections/tasks', body);
    expect(ok.statusCode, ok.body).toBe(302);
    const loc = ok.location ?? '';
    expect(loc).toMatch(/^\/inspections\/tasks\/IT-[A-Za-z0-9_-]+$/);
    const id = loc.slice('/inspections/tasks/'.length);
    const detail = await call<{ item: TaskItem }>('GET', `/api/v2/inspections/tasks/${id}`, admin);
    expect(detail.statusCode).toBe(200);
    expect(detail.body.data!.item).toMatchObject({ title, assigneeId: c.engineerUserId, status: 'pending', version: 1 });
    expect(detail.body.data!.item.items.map((i) => i.label)).toEqual(['外观检查', '电源检查']);
    expect(await auditCount(h.pool, `entity = 'inspection_task' AND entity_id = $1 AND action = 'inspections.task_create'`, [id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'inspection_task' AND entity_id = $1 AND event_type = 'inspection_task.created'`, [id])).toBe(1);

    const replay = await postForm(engineer, '/inspections/tasks', body);
    expect(replay.statusCode).toBe(302);
    expect(replay.location).toBe(loc);
    expect(await auditCount(h.pool, `entity = 'inspection_task' AND entity_id = $1 AND action = 'inspections.task_create'`, [id])).toBe(1);

    expect((await postForm(viewer, '/inspections/tasks', `equipmentId=${c.equipmentId}&assigneeId=${c.engineerUserId}&title=x&dueAt=${due}`)).statusCode).toBe(403);
  });
});

describe('inspections SSR 任务执行页与流转表单（手机卡片化）', () => {
  it('执行页：待执行显示开始/取消表单；开始 → 执行中显示完成表单（巡检项单选 + 扫码 inputmode/autofocus + 总结）与取消；完成 → 只读；viewer 只读；404', async () => {
    const task = await createTask({ title: uniqueName('SSR执行任务') });
    const id = task.id;

    const pending = await getPage(engineer, `/inspections/tasks/${id}`);
    expect(pending.statusCode).toBe(200);
    expect(pending.body).toContain(task.title);
    expect(pending.body).toContain('巡检任务');
    expect(pending.body).toContain('版本 v1');
    expect(pending.body).toContain(`action="/inspections/tasks/${id}/start"`);
    expect(pending.body).toContain(`action="/inspections/tasks/${id}/cancel"`);
    expect(pending.body).not.toContain(`action="/inspections/tasks/${id}/complete"`);
    expect(pending.body).toContain('/public/css/inspections.css');
    expectCleanHtml(pending.body);

    // viewer 只读：无任何动作表单
    const viewerPage = await getPage(viewer, `/inspections/tasks/${id}`);
    expect(viewerPage.statusCode).toBe(200);
    expect(viewerPage.body).toContain('仅可查看');
    expect(viewerPage.body).not.toContain(`action="/inspections/tasks/${id}/start"`);
    expect(viewerPage.body).not.toContain(`action="/inspections/tasks/${id}/cancel"`);
    expectCleanHtml(viewerPage.body);

    // 开始表单：非表单 415；viewer 403；校验失败 400；成功 302
    const notForm = await h.app.inject({ method: 'POST', url: `/inspections/tasks/${id}/start`, headers: { ...formHeaders(engineer), 'content-type': 'application/json' }, payload: {} });
    expect(notForm.statusCode).toBe(415);
    expect((await postForm(viewer, `/inspections/tasks/${id}/start`, 'expectedVersion=1')).statusCode).toBe(403);
    const badStart = await postForm(engineer, `/inspections/tasks/${id}/start`, 'expectedVersion=');
    expect(badStart.statusCode).toBe(400);
    expect(badStart.body).toContain('开始巡检失败');
    const started = await postForm(engineer, `/inspections/tasks/${id}/start`, `expectedVersion=1&_idempotencyKey=ssr-start-${Date.now()}`);
    expect(started.statusCode, started.body).toBe(302);
    expect(started.location).toBe(`/inspections/tasks/${id}`);

    // 执行中详情：完成表单（巡检项结果单选、备注、扫码输入框、总结、幂等键）+ 取消表单
    const inProg = await getPage(engineer, `/inspections/tasks/${id}`);
    expect(inProg.statusCode).toBe(200);
    expect(inProg.body).toContain('执行中');
    expect(inProg.body).toContain(`action="/inspections/tasks/${id}/complete"`);
    expect(inProg.body).toContain('name="result_1"');
    expect(inProg.body).toContain('name="result_2"');
    expect(inProg.body).toContain('name="note_1"');
    expect(inProg.body).toContain('name="summary"');
    expect(inProg.body).toContain('inputmode="numeric"');
    expect(inProg.body).toContain('autofocus');
    expect(inProg.body).toContain('id="task-scan-code"');
    expect(inProg.body).toContain(`action="/inspections/tasks/${id}/cancel"`);
    expect(inProg.body).not.toContain(`action="/inspections/tasks/${id}/start"`);
    expect(inProg.body).toContain('外观与附件完整');
    expectCleanHtml(inProg.body);

    // 完成校验失败：缺结果 → 400 错误页；必检项标 na → 422 错误页
    const noResult = await postForm(engineer, `/inspections/tasks/${id}/complete`, 'expectedVersion=2&summary=x');
    expect(noResult.statusCode).toBe(400);
    expect(noResult.body).toContain('完成巡检失败');
    const na = await postForm(engineer, `/inspections/tasks/${id}/complete`, `expectedVersion=2&result_1=na&result_2=ok&summary=x&_idempotencyKey=ssr-na-${Date.now()}`);
    expect(na.statusCode).toBe(422);
    expect(na.body).toContain('不可标记为不适用');
    // 旧版本 → 409 错误页
    const stale = await postForm(engineer, `/inspections/tasks/${id}/complete`, `expectedVersion=1&result_1=ok&result_2=ok&summary=x`);
    expect(stale.statusCode).toBe(409);
    expect(stale.body).toContain('版本冲突');

    // 正常完成 → 302
    const done = await postForm(
      engineer,
      `/inspections/tasks/${id}/complete`,
      `expectedVersion=2&result_1=ok&note_1=${encodeURIComponent('外观完好')}&result_2=abnormal&note_2=${encodeURIComponent('线缆破损')}&summary=${encodeURIComponent('发现线缆破损')}&_idempotencyKey=ssr-complete-${Date.now()}`,
    );
    expect(done.statusCode, done.body).toBe(302);
    expect(done.location).toBe(`/inspections/tasks/${id}`);
    const api = await call<{ item: TaskItem }>('GET', `/api/v2/inspections/tasks/${id}`, admin);
    expect(api.body.data!.item).toMatchObject({ status: 'completed', summary: '发现线缆破损', version: 3 });
    expect(api.body.data!.item.items.map((i) => [i.result, i.note])).toEqual([['ok', '外观完好'], ['abnormal', '线缆破损']]);

    // 完成后详情：只读提示，无任何动作表单，显示巡检项结果与总结
    const final = await getPage(engineer, `/inspections/tasks/${id}`);
    expect(final.statusCode).toBe(200);
    expect(final.body).toContain('巡检任务已完成，只读。');
    expect(final.body).toContain('版本 v3');
    expect(final.body).toContain('发现线缆破损');
    expect(final.body).toContain('线缆破损');
    expect(final.body).toContain('异常');
    for (const suffix of ['start', 'complete', 'cancel']) {
      expect(final.body).not.toContain(`action="/inspections/tasks/${id}/${suffix}"`);
    }
    expectCleanHtml(final.body);

    // 终态后再提交开始/取消 → 422
    const again = await postForm(engineer, `/inspections/tasks/${id}/start`, 'expectedVersion=3');
    expect(again.statusCode).toBe(422);
    expect(again.body).toContain('开始巡检失败');

    // 不存在任务 → 404 页面
    const nf = await getPage(admin, '/inspections/tasks/IT-00000000000000000000');
    expect(nf.statusCode).toBe(404);
    expect(nf.body).toContain('巡检任务不存在');
  });

  it('取消表单：原因为空 400；成功 302 详情只读并显示原因；旧版本 409', async () => {
    const task = await createTask({ title: uniqueName('SSR取消任务') });
    const id = task.id;
    const empty = await postForm(engineer, `/inspections/tasks/${id}/cancel`, 'expectedVersion=1&cancelReason=');
    expect(empty.statusCode).toBe(400);
    expect(empty.body).toContain('取消任务失败');
    const stale = await postForm(engineer, `/inspections/tasks/${id}/cancel`, `expectedVersion=9&cancelReason=${encodeURIComponent('旧版本')}`);
    expect(stale.statusCode).toBe(409);
    expect(stale.body).toContain('版本冲突');
    const ok = await postForm(engineer, `/inspections/tasks/${id}/cancel`, `expectedVersion=1&cancelReason=${encodeURIComponent('计划调整')}&_idempotencyKey=ssr-cancel-${Date.now()}`);
    expect(ok.statusCode, ok.body).toBe(302);
    expect(ok.location).toBe(`/inspections/tasks/${id}`);
    const detail = await getPage(engineer, `/inspections/tasks/${id}`);
    expect(detail.statusCode).toBe(200);
    expect(detail.body).toContain('巡检任务已取消，只读。');
    expect(detail.body).toContain('计划调整');
    expect(detail.body).not.toContain(`action="/inspections/tasks/${id}/cancel"`);
    expectCleanHtml(detail.body);
  });
});

