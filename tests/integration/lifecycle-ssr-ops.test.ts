import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { auditCount } from './auth-fixture.js';
import { setupLifecycle, uniq, uniqCode, type LifecycleCtx } from './lifecycle-fixture.js';

/**
 * S5-a lifecycle SSR 页面与表单集成测试（二）：强检、计量器具/校准、报废、借用/调配页面。
 * 真实 PG + buildApp + Eta 模板；写请求经 runCommand 同事务写审计/outbox；CSRF Origin、415、400 回显、409/422 错误页、403 越权、404；模板无内联脚本/样式。
 */

let c: LifecycleCtx;
let h: LifecycleCtx['h'];
let admin: string;
let engineer: string;
let viewer: string;
let call: LifecycleCtx['call'];
let postForm: LifecycleCtx['postForm'];
let getPage: LifecycleCtx['getPage'];

beforeAll(async () => {
  c = await setupLifecycle();
  h = c.h;
  admin = c.admin;
  engineer = c.engineer;
  viewer = c.viewer;
  call = c.call;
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

describe('lifecycle SSR：强检与计量页面', () => {
  it('强检：列表 → 新建 POST → 详情 → 登记检定 POST → 停用/恢复/超期；编辑；错误页', async () => {
    const tag = uniq('SSR强检');
    const list = await getPage(viewer, '/lifecycle/mandatory');
    expect(list.statusCode).toBe(200);
    expect(list.body).toContain('强制检定');
    expectCleanHtml(list.body);
    const created = await postForm(engineer, '/lifecycle/mandatory/new', `equipmentId=${c.equipmentId}&inspectionType=${encodeURIComponent(tag)}&cycleMonths=6&certificateNo=&agencyName=${encodeURIComponent('市特检院')}&note=`);
    expect(created.statusCode).toBe(302);
    expect(created.location).toMatch(/^\/lifecycle\/mandatory\/SI-[a-f0-9]{20}$/);
    const id = created.location!.split('/').pop()!;
    expect(await auditCount(h.pool, `entity = 'lifecycle_mandatory_inspection' AND entity_id = $1 AND action = 'lifecycle.mandatory_create'`, [id])).toBe(1);

    const detail = await getPage(engineer, `/lifecycle/mandatory/${id}`);
    expect(detail.statusCode).toBe(200);
    expect(detail.body).toContain(tag);
    expect(detail.body).toContain('登记检定');
    expectCleanHtml(detail.body);

    const rec = await postForm(engineer, `/lifecycle/mandatory/${id}/record`, 'expectedVersion=1&inspectedOn=2026-01-31&result=passed&certificateNo=CERT-001&agencyName=' + encodeURIComponent('市特检院') + '&note=' + encodeURIComponent('合格'));
    expect(rec.statusCode).toBe(302);
    expect(rec.location).toBe(`/lifecycle/mandatory/${id}`);
    const after = await call<{ item: { status: string; nextDueOn: string } }>('GET', `/api/v2/lifecycle/mandatory/${id}`, viewer);
    expect(after.body.data!.item).toMatchObject({ status: 'certified', nextDueOn: '2026-07-31' });

    const sus = await postForm(engineer, `/lifecycle/mandatory/${id}/suspend`, 'expectedVersion=2&note=' + encodeURIComponent('封存'));
    expect(sus.statusCode).toBe(302);
    const res = await postForm(engineer, `/lifecycle/mandatory/${id}/resume`, 'expectedVersion=3');
    expect(res.statusCode).toBe(302);
    const od = await postForm(engineer, `/lifecycle/mandatory/${id}/overdue`, 'expectedVersion=4');
    expect(od.statusCode).toBe(302);
    // 旧版本 → 409
    const stale = await postForm(engineer, `/lifecycle/mandatory/${id}/overdue`, 'expectedVersion=1');
    expect(stale.statusCode).toBe(409);

    const edit = await getPage(engineer, `/lifecycle/mandatory/${id}/edit`);
    expect(edit.statusCode).toBe(200);
    expect(edit.body).toContain('action="/lifecycle/mandatory/' + id + '/edit"');
    // 编辑：表单不含 status（状态经动作流转）；仅改周期与日期
    const edited = await postForm(engineer, `/lifecycle/mandatory/${id}/edit`, `expectedVersion=5&equipmentId=${c.equipmentId}&inspectionType=${encodeURIComponent(tag)}&cycleMonths=12&lastInspectedOn=2026-01-31&nextDueOn=2027-01-31&certificateNo=CERT-002&agencyName=${encodeURIComponent('市特检院')}&note=`);
    expect(edited.statusCode, edited.body.slice(0, 200)).toBe(302);
    expect(edited.location).toBe(`/lifecycle/mandatory/${id}`);
    const listQ = await getPage(viewer, `/lifecycle/mandatory?q=${encodeURIComponent(tag)}&status=overdue`);
    expect(listQ.body).toContain(tag);
    expect((await getPage(admin, '/lifecycle/mandatory/SI-00000000000000000000')).statusCode).toBe(404);
  });

  it('计量器具：列表 → 新建 POST → 详情 → 校准登记 POST → 启停 → 编辑；错误页', async () => {
    const code = uniqCode('MI');
    const tag = uniq('SSR计量');
    const list = await getPage(viewer, '/lifecycle/instruments');
    expect(list.statusCode).toBe(200);
    expect(list.body).toContain('计量器具');
    expectCleanHtml(list.body);
    const created = await postForm(engineer, '/lifecycle/instruments/new', `code=${code}&name=${encodeURIComponent(tag)}&equipmentId=${c.equipmentId}&departmentId=${c.departmentId}&model=HEM-100&rangeText=0-300&accuracyClass=${encodeURIComponent('±3')}&calibrationCycleMonths=12&note=`);
    expect(created.statusCode).toBe(302);
    expect(created.location).toMatch(/^\/lifecycle\/instruments\/MI-[a-f0-9]{20}$/);
    const id = created.location!.split('/').pop()!;
    const detail = await getPage(engineer, `/lifecycle/instruments/${id}`);
    expect(detail.statusCode).toBe(200);
    expect(detail.body).toContain(tag);
    expect(detail.body).toContain('登记校准记录');
    expectCleanHtml(detail.body);

    const cal = await postForm(engineer, `/lifecycle/instruments/${id}/calibrations`, 'calibratedOn=2026-01-31&result=adjusted&certificateNo=CAL-001&agencyName=' + encodeURIComponent('计量院') + '&cost=88.5&calibratedByName=' + encodeURIComponent('王工') + '&note=');
    expect(cal.statusCode).toBe(302);
    expect(cal.location).toMatch(new RegExp(`^/lifecycle/instruments/${id}\\?calibration=CR-[a-f0-9]{20}$`));
    expect(await auditCount(h.pool, `entity = 'lifecycle_calibration_record' AND action = 'lifecycle.calibration_create' AND entity_id IN (SELECT id FROM lifecycle_calibration_records WHERE instrument_id = $1)`, [id])).toBe(1);
    const after = await call<{ item: { lastCalibratedOn: string; nextDueOn: string; version: number } }>('GET', `/api/v2/lifecycle/instruments/${id}`, viewer);
    expect(after.body.data!.item).toMatchObject({ lastCalibratedOn: '2026-01-31', nextDueOn: '2027-01-31', version: 2 });

    const off = await postForm(engineer, `/lifecycle/instruments/${id}/status`, 'expectedVersion=2&status=retired');
    expect(off.statusCode).toBe(302);
    const on = await postForm(engineer, `/lifecycle/instruments/${id}/status`, 'expectedVersion=3&status=active');
    expect(on.statusCode).toBe(302);
    const edit = await getPage(engineer, `/lifecycle/instruments/${id}/edit`);
    expect(edit.statusCode).toBe(200);
    const edited = await postForm(engineer, `/lifecycle/instruments/${id}/edit`, `expectedVersion=4&code=${code}&name=${encodeURIComponent(tag + '-改')}&equipmentId=${c.equipmentId}&departmentId=${c.departmentId}&calibrationCycleMonths=6&note=`);
    expect(edited.statusCode).toBe(302);
    const listQ = await getPage(viewer, `/lifecycle/instruments?q=${encodeURIComponent(code)}&status=active`);
    expect(listQ.body).toContain(tag + '-改');
    // 重复编码 → 422 错误页（withPgErrors 23505 → 编码已存在 field=code）
    const dup = await postForm(engineer, '/lifecycle/instruments/new', `code=${code}&name=${encodeURIComponent('重复')}`);
    expect(dup.statusCode).toBe(422);
    expect(dup.body).toContain('已存在');
  });
});
