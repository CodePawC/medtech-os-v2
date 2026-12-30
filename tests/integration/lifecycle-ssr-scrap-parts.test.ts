import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { auditCount, outboxCount } from './auth-fixture.js';
import { setupLifecycle, uniq, uniqCode, type LifecycleCtx, type ScrapItem, type LoanItem, type SparePartItem } from './lifecycle-fixture.js';

/**
 * S5-a lifecycle SSR 页面与表单集成测试（三）：报废、借用/调配、备件库存页面。
 * 真实 PG + buildApp + Eta 模板；写请求经 runCommand 同事务写审计/outbox；CSRF Origin、415、400 回显、409/422 错误页、403 越权、404；模板无内联脚本/样式。
 */

let c: LifecycleCtx;
let h: LifecycleCtx['h'];
let admin: string;
let engineer: string;
let viewer: string;
let call: LifecycleCtx['call'];
let createScrap: LifecycleCtx['createScrap'];
let createLoan: LifecycleCtx['createLoan'];
let postForm: LifecycleCtx['postForm'];
let getPage: LifecycleCtx['getPage'];

beforeAll(async () => {
  c = await setupLifecycle();
  h = c.h;
  admin = c.admin;
  engineer = c.engineer;
  viewer = c.viewer;
  call = c.call;
  createScrap = c.createScrap;
  createLoan = c.createLoan;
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

describe('lifecycle SSR：报废、调配、备件页面', () => {
  it('报废：新建 POST → 详情 → 编辑 → 提交 → 批准 → 处置（生成 SD- 处置单）；驳回表单；错误页', async () => {
    const tag = uniq('SSR报废');
    const list = await getPage(viewer, '/lifecycle/scrap');
    expect(list.statusCode).toBe(200);
    expect(list.body).toContain('报废处置');
    expectCleanHtml(list.body);
    const created = await postForm(engineer, '/lifecycle/scrap/new', `equipmentId=${c.equipmentId}&reason=${encodeURIComponent(tag)}&appraisalNote=${encodeURIComponent('评估')}&salvageValue=500&suggestedMethod=sale`);
    expect(created.statusCode).toBe(302);
    expect(created.location).toMatch(/^\/lifecycle\/scrap\/SR-[a-f0-9]{20}$/);
    const id = created.location!.split('/').pop()!;
    const detail = await getPage(engineer, `/lifecycle/scrap/${id}`);
    expect(detail.statusCode).toBe(200);
    expect(detail.body).toContain(tag);
    expect(detail.body).toContain('提交审批');
    expectCleanHtml(detail.body);

    const edit = await postForm(engineer, `/lifecycle/scrap/${id}/edit`, `expectedVersion=1&equipmentId=${c.equipmentId}&reason=${encodeURIComponent(tag + '-改')}&appraisalNote=${encodeURIComponent('评估-改')}&salvageValue=800&suggestedMethod=donate`);
    expect(edit.statusCode).toBe(302);
    const submit = await postForm(engineer, `/lifecycle/scrap/${id}/submit`, 'expectedVersion=2&approvalId=APR-ABCDEF123456');
    expect(submit.statusCode).toBe(302);
    expect(await outboxCount(h.pool, `entity = 'lifecycle_scrap_request' AND entity_id = $1 AND event_type = 'lifecycle.scrap_request.submitted'`, [id])).toBe(1);

    // 驳回缺原因 → 400 错误页；批准
    const badReject = await postForm(engineer, `/lifecycle/scrap/${id}/reject`, 'expectedVersion=3&note=');
    expect(badReject.statusCode).toBe(400);
    const approve = await postForm(engineer, `/lifecycle/scrap/${id}/approve`, 'expectedVersion=3&note=' + encodeURIComponent('同意报废'));
    expect(approve.statusCode).toBe(302);
    expect(await outboxCount(h.pool, `entity = 'lifecycle_scrap_request' AND entity_id = $1 AND event_type = 'lifecycle.scrap_request.approved'`, [id])).toBe(1);

    const dispose = await postForm(engineer, `/lifecycle/scrap/${id}/dispose`, 'expectedVersion=4&disposedOn=2026-03-15&disposalMethod=sale&salvageIncome=660.5&handledByName=' + encodeURIComponent('处置公司') + '&remark=' + encodeURIComponent('残值出售'));
    expect(dispose.statusCode).toBe(302);
    expect(dispose.location).toBe(`/lifecycle/scrap/${id}`);
    expect(await outboxCount(h.pool, `event_type = 'lifecycle.scrap_disposal.created' AND entity_id IN (SELECT id FROM lifecycle_scrap_disposals WHERE scrap_request_id = $1)`, [id])).toBe(1);
    const after = await call<{ item: ScrapItem }>('GET', `/api/v2/lifecycle/scrap/${id}`, viewer);
    expect(after.body.data!.item).toMatchObject({ status: 'disposed' });
    expect(after.body.data!.item.disposal).toMatchObject({ salvageIncome: '660.50' });
    const detail2 = await getPage(viewer, `/lifecycle/scrap/${id}`);
    expect(detail2.body).toContain('已处置');
    expect(detail2.body).toContain('660.50');
    // 终态再处置 → 422 错误页
    const again = await postForm(engineer, `/lifecycle/scrap/${id}/dispose`, 'expectedVersion=5&disposedOn=2026-03-16');
    expect(again.statusCode).toBe(422);

    // 驳回链路
    const s2 = await createScrap();
    await postForm(engineer, `/lifecycle/scrap/${s2.id}/submit`, 'expectedVersion=1');
    const rej = await postForm(engineer, `/lifecycle/scrap/${s2.id}/reject`, 'expectedVersion=2&note=' + encodeURIComponent('依据不足'));
    expect(rej.statusCode).toBe(302);
    expect((await call<{ item: ScrapItem }>('GET', `/api/v2/lifecycle/scrap/${s2.id}`, viewer)).body.data!.item.status).toBe('rejected');
    const listQ = await getPage(viewer, `/lifecycle/scrap?q=${encodeURIComponent(tag)}&status=disposed`);
    expect(listQ.body).toContain(tag + '-改');
  });

  it('借用/调配：新建 POST → 详情 → 批准/借出/延期/归还/取消表单 → 流转日志页；错误页', async () => {
    const tag = uniq('SSR调配');
    const list = await getPage(viewer, '/lifecycle/loans');
    expect(list.statusCode).toBe(200);
    expect(list.body).toContain('应急调配');
    expectCleanHtml(list.body);
    const created = await postForm(engineer, '/lifecycle/loans/new', `equipmentId=${c.equipmentId}&fromDepartmentId=${c.departmentId}&toDepartmentId=${c.department2Id}&borrowerName=${encodeURIComponent('张三')}&borrowerPhone=13800000000&reason=${encodeURIComponent(tag)}&loanedOn=2026-03-01&dueOn=2026-03-10&approvalId=APR-LOAN00000001`);
    expect(created.statusCode).toBe(302);
    expect(created.location).toMatch(/^\/lifecycle\/loans\/LN-[a-f0-9]{20}$/);
    const id = created.location!.split('/').pop()!;
    const detail = await getPage(engineer, `/lifecycle/loans/${id}`);
    expect(detail.statusCode).toBe(200);
    expect(detail.body).toContain(tag);
    expect(detail.body).toContain('批准借用');
    expectCleanHtml(detail.body);

    expect((await postForm(engineer, `/lifecycle/loans/${id}/approve`, 'expectedVersion=1&note=' + encodeURIComponent('同意'))).statusCode).toBe(302);
    expect((await postForm(engineer, `/lifecycle/loans/${id}/loan`, 'expectedVersion=2&loanedOn=2026-03-02&note=' + encodeURIComponent('已借出'))).statusCode).toBe(302);
    expect((await postForm(engineer, `/lifecycle/loans/${id}/extend`, 'expectedVersion=3&dueOn=2026-03-20&approvalId=APR-EXTEND000001&note=' + encodeURIComponent('延期'))).statusCode).toBe(302);
    // 延期到期日早于当前 → 422 错误页
    const badExt = await postForm(engineer, `/lifecycle/loans/${id}/extend`, 'expectedVersion=4&dueOn=2026-03-15');
    expect(badExt.statusCode).toBe(422);
    expect(badExt.body).toContain('不得早于当前到期日');
    expect((await postForm(engineer, `/lifecycle/loans/${id}/return`, 'expectedVersion=4&returnedOn=2026-03-18&note=' + encodeURIComponent('归还'))).statusCode).toBe(302);
    expect(await outboxCount(h.pool, `entity = 'lifecycle_loan' AND entity_id = $1 AND event_type = 'lifecycle.loan.returned'`, [id])).toBe(1);
    // 流转日志内嵌在详情页（无独立 /events 页面）→ 404
    expect((await getPage(viewer, `/lifecycle/loans/${id}/events`)).statusCode).toBe(404);
    const detail2 = await getPage(viewer, `/lifecycle/loans/${id}`);
    expect(detail2.body).toContain('已归还');
    expect(detail2.body).toContain('流转日志');
    expect(detail2.body).toContain('批准借用');
    expect(detail2.body).toContain('归还入库');
    expect(detail2.body).not.toContain(`action="/lifecycle/loans/${id}/return"`);
    expectCleanHtml(detail2.body);

    // 取消链路
    const l2 = await createLoan();
    const cancel = await postForm(engineer, `/lifecycle/loans/${l2.id}/cancel`, 'expectedVersion=1&note=' + encodeURIComponent('不需要'));
    expect(cancel.statusCode).toBe(302);
    expect((await call<{ item: LoanItem }>('GET', `/api/v2/lifecycle/loans/${l2.id}`, viewer)).body.data!.item.status).toBe('cancelled');
    const listQ = await getPage(viewer, `/lifecycle/loans?q=${encodeURIComponent(tag)}&status=returned`);
    expect(listQ.body).toContain(tag);
  });

  it('备件库存：列表 → 新建 POST → 详情 → 入库/出库/盘点表单 → 库存不足 422 错误页 → 编辑/启停；编码重复 409', async () => {
    const code = uniqCode('PT');
    const tag = uniq('SSR备件');
    const list = await getPage(viewer, '/lifecycle/spare-parts');
    expect(list.statusCode).toBe(200);
    expect(list.body).toContain('备件库存');
    expectCleanHtml(list.body);
    const created = await postForm(engineer, '/lifecycle/spare-parts/new', `code=${code}&name=${encodeURIComponent(tag)}&specification=DURA&unit=${encodeURIComponent('个')}&category=${encodeURIComponent('影像')}&safetyStock=2&unitPrice=50000&location=A-01&note=`);
    expect(created.statusCode).toBe(302);
    expect(created.location).toMatch(/^\/lifecycle\/spare-parts\/SP-[a-f0-9]{20}$/);
    const id = created.location!.split('/').pop()!;
    const detail = await getPage(engineer, `/lifecycle/spare-parts/${id}`);
    expect(detail.statusCode).toBe(200);
    expect(detail.body).toContain(tag);
    expect(detail.body).toContain('入库');
    expectCleanHtml(detail.body);

    const in1 = await postForm(engineer, `/lifecycle/spare-parts/${id}/movements`, 'expectedVersion=1&movementType=in&quantity=5&refType=purchase&refId=PO-001&remark=' + encodeURIComponent('采购入库'));
    expect(in1.statusCode).toBe(302);
    expect(in1.location).toMatch(/^\/lifecycle\/spare-parts\/SP-[a-f0-9]{20}\?movement=\d+$/);
    expect(await auditCount(h.pool, `entity = 'lifecycle_spare_part_movement' AND action = 'lifecycle.spare_part_movement' AND entity_id IN (SELECT id::text FROM lifecycle_spare_part_movements WHERE part_id = $1)`, [id])).toBe(1);

    const out1 = await postForm(engineer, `/lifecycle/spare-parts/${id}/movements`, 'expectedVersion=2&movementType=out&quantity=2&refType=&refId=&remark=');
    expect(out1.statusCode).toBe(302);
    // 库存不足（3 出 10）→ 422 错误页
    const short = await postForm(engineer, `/lifecycle/spare-parts/${id}/movements`, 'expectedVersion=3&movementType=out&quantity=10&refType=&refId=&remark=');
    expect(short.statusCode).toBe(422);
    expect(short.body).toContain('库存不足');
    // 盘点调整
    const adj = await postForm(engineer, `/lifecycle/spare-parts/${id}/movements`, 'expectedVersion=3&movementType=adjust&quantity=4&refType=&refId=&remark=' + encodeURIComponent('盘盈'));
    expect(adj.statusCode).toBe(302);
    const after = await call<{ item: SparePartItem }>('GET', `/api/v2/lifecycle/spare-parts/${id}`, viewer);
    expect(after.body.data!.item).toMatchObject({ quantity: 4, stockVersion: 4, lowStock: false });
    // 旧库存版本 → 409 错误页
    const stale = await postForm(engineer, `/lifecycle/spare-parts/${id}/movements`, 'expectedVersion=1&movementType=in&quantity=1');
    expect(stale.statusCode).toBe(409);

    const detail2 = await getPage(viewer, `/lifecycle/spare-parts/${id}`);
    expect(detail2.body).toContain('盘点调整');
    expect(detail2.body).not.toContain(`action="/lifecycle/spare-parts/${id}/movements"`);
    const edit = await getPage(engineer, `/lifecycle/spare-parts/${id}/edit`);
    expect(edit.statusCode).toBe(200);
    const edited = await postForm(engineer, `/lifecycle/spare-parts/${id}/edit`, `expectedVersion=1&code=${code}&name=${encodeURIComponent(tag + '-改')}&specification=DURA&unit=${encodeURIComponent('个')}&category=${encodeURIComponent('影像')}&safetyStock=1&unitPrice=48000&location=B-02&note=`);
    expect(edited.statusCode).toBe(302);
    const off = await postForm(engineer, `/lifecycle/spare-parts/${id}/status`, 'expectedVersion=2&status=inactive');
    expect(off.statusCode).toBe(302);
    const listQ = await getPage(viewer, `/lifecycle/spare-parts?q=${encodeURIComponent(code)}&status=inactive`);
    expect(listQ.body).toContain(tag + '-改');
    // 重复编码 → 409 错误页
    const dup = await postForm(engineer, '/lifecycle/spare-parts/new', `code=${code}&name=${encodeURIComponent('重复')}`);
    expect(dup.statusCode).toBe(409);
    expect(dup.body).toContain('已存在');
    // 全局流水页不存在（仅 API /spare-parts-movements；页面层只按备件查看流水）→ 404
    expect((await getPage(viewer, '/lifecycle/spare-parts-movements')).statusCode).toBe(404);
    // 404
    expect((await getPage(admin, '/lifecycle/spare-parts/SP-00000000000000000000')).statusCode).toBe(404);
  });
});
