import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { auditCount, outboxCount } from './auth-fixture.js';
import { setupLifecycle, uniq, type LifecycleCtx } from './lifecycle-fixture.js';

/**
 * S5-a lifecycle SSR 页面与表单集成测试（一）：/lifecycle 工作台、维保计划/记录页面。
 * 真实 PG + buildApp + Eta 模板；写请求经 runCommand 同事务写审计/outbox；viewer 无新建入口；CSRF Origin、415、400 回显、409/422 错误页、403 越权、404；模板无内联脚本/样式。
 */

let c: LifecycleCtx;
let h: LifecycleCtx['h'];
let admin: string;
let auditor: string;
let engineer: string;
let viewer: string;
let createPlan: LifecycleCtx['createPlan'];
let formHeaders: LifecycleCtx['formHeaders'];
let postForm: LifecycleCtx['postForm'];
let getPage: LifecycleCtx['getPage'];

beforeAll(async () => {
  c = await setupLifecycle();
  h = c.h;
  admin = c.admin;
  auditor = c.auditor;
  engineer = c.engineer;
  viewer = c.viewer;
  createPlan = c.createPlan;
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

describe('lifecycle SSR：工作台与维保页面', () => {
  it('GET /lifecycle：工作台渲染（统计/分区入口/近期计划/按权限显示新建入口）；viewer 无新建入口；匿名 302；无内联脚本/样式', async () => {
    const plan = await createPlan({ name: uniq('工作台计划') });
    const res = await getPage(admin, '/lifecycle');
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('设备全生命周期');
    expect(res.body).toContain('/public/css/lifecycle.css');
    expect(res.body).toContain('/public/css/tokens.css');
    expect(res.body).toContain('维保计划');
    expect(res.body).toContain('强制检定');
    expect(res.body).toContain('计量器具');
    expect(res.body).toContain('报废处置');
    expect(res.body).toContain('应急调配');
    expect(res.body).toContain('备件库存');
    expect(res.body).toContain('href="/lifecycle/maintenance/new"');
    expect(res.body).toContain('href="/lifecycle/maintenance/records/new"');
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
    expectCleanHtml(res.body);

    const viewerRes = await getPage(viewer, '/lifecycle');
    expect(viewerRes.statusCode).toBe(200);
    expect(viewerRes.body).not.toContain('href="/lifecycle/maintenance/new"');
    expect(viewerRes.body).not.toContain('href="/lifecycle/maintenance/records/new"');
    expectCleanHtml(viewerRes.body);

    const anon = await getPage(null, '/lifecycle');
    expect(anon.statusCode).toBe(302);
    expect(anon.location).toBe('/login?next=%2Flifecycle');
    expect(plan.id).toMatch(/^MP-/);
  });

  it('维保计划：列表（筛选 q/status）→ 新建表单 GET → POST 创建（302 详情，审计/outbox）→ 详情 → 编辑 → 启停；400 回显 / 403 / 415 / 409 错误页', async () => {
    const tag = uniq('SSR维保');
    const list = await getPage(viewer, `/lifecycle/maintenance?q=${encodeURIComponent(tag)}`);
    expect(list.statusCode).toBe(200);
    expect(list.body).toContain('维保计划');
    expect(list.body).not.toContain('href="/lifecycle/maintenance/new"');
    expectCleanHtml(list.body);

    const newPage = await getPage(engineer, '/lifecycle/maintenance/new');
    expect(newPage.statusCode).toBe(200);
    expect(newPage.body).toContain('新建维保计划');
    expect(newPage.body).toContain('action="/lifecycle/maintenance/new"');
    expectCleanHtml(newPage.body);

    // POST 创建：表单字段（无 expectedVersion；equipmentId/name/frequency）
    const body = `name=${encodeURIComponent(tag)}&equipmentId=${c.equipmentId}&supplierId=${c.supplierId}&frequency=quarterly&nextDueDate=2027-03-31&description=${encodeURIComponent('SSR 表单创建')}`;
    const created = await postForm(engineer, '/lifecycle/maintenance/new', body);
    expect(created.statusCode).toBe(302);
    expect(created.location).toMatch(/^\/lifecycle\/maintenance\/MP-[a-f0-9]{20}$/);
    const id = created.location!.split('/').pop()!;
    expect(await auditCount(h.pool, `entity = 'lifecycle_maintenance_plan' AND entity_id = $1 AND action = 'lifecycle.maintenance_plan_create'`, [id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'lifecycle_maintenance_plan' AND entity_id = $1 AND event_type = 'lifecycle.maintenance_plan.created'`, [id])).toBe(1);

    const detail = await getPage(viewer, `/lifecycle/maintenance/${id}`);
    expect(detail.statusCode).toBe(200);
    expect(detail.body).toContain(tag);
    expect(detail.body).toContain('每季度');
    expect(detail.body).toContain('SSR 表单创建');
    expect(detail.body).not.toContain(`href="/lifecycle/maintenance/${id}/edit"`);
    expectCleanHtml(detail.body);

    // 详情列表可见
    const listed = await getPage(viewer, `/lifecycle/maintenance?q=${encodeURIComponent(tag)}&status=active`);
    expect(listed.body).toContain(tag);
    expect(listed.body).toContain(`href="/lifecycle/maintenance/${id}"`);

    // 编辑表单 GET/POST（expectedVersion=1 → 2）
    const editPage = await getPage(engineer, `/lifecycle/maintenance/${id}/edit`);
    expect(editPage.statusCode).toBe(200);
    expect(editPage.body).toContain('action="/lifecycle/maintenance/' + id + '/edit"');
    expectCleanHtml(editPage.body);
    const edited = await postForm(engineer, `/lifecycle/maintenance/${id}/edit`, `expectedVersion=1&name=${encodeURIComponent(tag + '-改')}&equipmentId=${c.equipmentId}&frequency=annual&nextDueDate=2028-01-31&description=改`);
    expect(edited.statusCode).toBe(302);
    expect(edited.location).toBe(`/lifecycle/maintenance/${id}`);
    expect(await auditCount(h.pool, `entity = 'lifecycle_maintenance_plan' AND entity_id = $1 AND action = 'lifecycle.maintenance_plan_update' AND entity_version = 2`, [id])).toBe(1);

    // 旧版本编辑 → 409 错误页（not-found 模板）
    const stale = await postForm(engineer, `/lifecycle/maintenance/${id}/edit`, `expectedVersion=1&name=${encodeURIComponent('旧')}&equipmentId=${c.equipmentId}&frequency=annual`);
    expect(stale.statusCode).toBe(409);
    expect(stale.body).toContain('版本冲突');

    // 停用 → 启用
    const off = await postForm(engineer, `/lifecycle/maintenance/${id}/status`, 'expectedVersion=2&status=inactive');
    expect(off.statusCode).toBe(302);
    expect(await outboxCount(h.pool, `entity = 'lifecycle_maintenance_plan' AND entity_id = $1 AND event_type = 'lifecycle.maintenance_plan.deactivated'`, [id])).toBe(1);
    const on = await postForm(engineer, `/lifecycle/maintenance/${id}/status`, 'expectedVersion=3&status=active');
    expect(on.statusCode).toBe(302);

    // 400 回显（缺必填）
    const bad = await postForm(engineer, '/lifecycle/maintenance/new', 'name=&equipmentId=');
    expect(bad.statusCode).toBe(400);
    expect(bad.body).toContain('form-error');
    // 415 非表单
    const noForm = await h.app.inject({ method: 'POST', url: '/lifecycle/maintenance/new', headers: { ...formHeaders(engineer), 'content-type': 'application/json' }, payload: {} });
    expect(noForm.statusCode).toBe(415);
    // 403 越权（viewer 提交）
    const denied = await postForm(viewer, '/lifecycle/maintenance/new', body);
    expect(denied.statusCode).toBe(403);
    // CSRF：缺 Origin → 403
    const noOrigin = await h.app.inject({ method: 'POST', url: '/lifecycle/maintenance/new', headers: { cookie: formHeaders(engineer).cookie, 'content-type': 'application/x-www-form-urlencoded' }, payload: body });
    expect(noOrigin.statusCode).toBe(403);
    // 匿名 GET 302 / 匿名 POST 401
    expect((await getPage(null, '/lifecycle/maintenance')).statusCode).toBe(302);
    expect((await postForm('', '/lifecycle/maintenance/new', body)).statusCode).toBe(401);
    // 404
    const nf = await getPage(admin, '/lifecycle/maintenance/MP-00000000000000000000');
    expect(nf.statusCode).toBe(404);
    // auditor 可读不可写
    expect((await getPage(auditor, '/lifecycle/maintenance')).statusCode).toBe(200);
    expect((await postForm(auditor, '/lifecycle/maintenance/new', body)).statusCode).toBe(403);
  });

  it('维保记录：列表 → 新建（POST 302）→ 详情 → 作废表单；错误回显', async () => {
    const plan = await createPlan({ name: uniq('记录表单计划'), frequency: 'monthly' });
    const newPage = await getPage(engineer, `/lifecycle/maintenance/records/new?planId=${plan.id}`);
    expect(newPage.statusCode).toBe(200);
    expect(newPage.body).toContain('action="/lifecycle/maintenance/records/new"');
    expectCleanHtml(newPage.body);
    const created = await postForm(engineer, '/lifecycle/maintenance/records/new', `planId=${plan.id}&equipmentId=${c.equipmentId}&maintenanceType=preventive&performedOn=2026-04-10&performedByName=${encodeURIComponent('李工')}&cost=200&summary=${encodeURIComponent('季度保养')}`);
    expect(created.statusCode).toBe(302);
    expect(created.location).toMatch(/^\/lifecycle\/maintenance\/records\/MR-[a-f0-9]{20}$/);
    const id = created.location!.split('/').pop()!;
    const detail = await getPage(viewer, `/lifecycle/maintenance/records/${id}`);
    expect(detail.statusCode).toBe(200);
    expect(detail.body).toContain('季度保养');
    expect(detail.body).toContain('200.00');
    expect(detail.body).not.toContain(`action="/lifecycle/maintenance/records/${id}/cancel"`);
    expectCleanHtml(detail.body);

    const cancel = await postForm(engineer, `/lifecycle/maintenance/records/${id}/cancel`, 'expectedVersion=1&note=' + encodeURIComponent('重复登记'));
    expect(cancel.statusCode).toBe(302);
    expect(cancel.location).toBe(`/lifecycle/maintenance/records/${id}`);
    expect(await outboxCount(h.pool, `entity = 'lifecycle_maintenance_record' AND entity_id = $1 AND event_type = 'lifecycle.maintenance_record.cancelled'`, [id])).toBe(1);
    // 已作废再作废 → 422 错误页（缺必填 note 先 400，带 note 走业务 422）
    const again = await postForm(engineer, `/lifecycle/maintenance/records/${id}/cancel`, 'expectedVersion=2&note=' + encodeURIComponent('重复作废'));
    expect(again.statusCode).toBe(422);
    expect(again.body).toContain('仅已完成维保记录可作废');
    const list = await getPage(viewer, `/lifecycle/maintenance/records?q=${encodeURIComponent('季度保养')}`);
    expect(list.statusCode).toBe(200);
    expect(list.body).toContain('季度保养');
    expectCleanHtml(list.body);
  });
});
