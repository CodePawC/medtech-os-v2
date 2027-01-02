import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHarness, login, type TestHarness } from './auth-fixture.js';
import {
  authHeaders,
  createEquipment,
  getJson,
  nextCode,
  setupMasterData,
  type EquipmentItem,
  type NmeTestContext,
} from './non-medical-equipment-fixture.js';
import { API_BASE } from './non-medical-equipment-fixture.js';

/**
 * non-medical-equipment SSR 流程集成测试（批次 / 变动单 / 盘点单）：
 * 1) 入库批次：新建表单 302 → 详情 200 → 完成 302（重算数量/金额）；已挂设备取消 422 提示页；校验失败 400 回填；
 * 2) 变动单：新建表单 302 → 详情 200 → 批准 302（设备同事务改科室+版本+履历 change）；已决策再批准 422 提示页；驳回 302；
 * 3) 盘点单：新建表单 302 → 详情 200 → 开始 302（生成明细表单）→ 明细登记 302 → 完成 302；完成后登记/完成 422 提示页；
 * 4) 所有写页面 viewer 403；列表页显示新建记录。
 */

let h: TestHarness;
let ctx: NmeTestContext;

beforeAll(async () => {
  h = await createHarness();
  const admin = await login(h.app, 'it_admin');
  const auditor = await login(h.app, 'it_auditor');
  const engineer = await login(h.app, 'it_engineer');
  const viewer = await login(h.app, 'it_viewer');
  ctx = await setupMasterData(h, { admin, auditor, engineer, viewer });
});

afterAll(async () => {
  await h.close();
});

const ORIGIN = 'http://localhost:80';
const BASE = '/non-medical-equipment';
const BATCHES = `${BASE}/intake-batches`;
const CHANGES = `${BASE}/changes`;
const INVS = `${BASE}/inventories`;

function htmlHeaders(token: string): Record<string, string> {
  return { cookie: `session=${token}`, accept: 'text/html,application/xhtml+xml' };
}

async function getPage(url: string, token: string) {
  return h.app.inject({ method: 'GET', url, headers: htmlHeaders(token) });
}

async function postForm(url: string, token: string, fields: Record<string, string>) {
  return h.app.inject({
    method: 'POST',
    url,
    headers: { cookie: `session=${token}`, origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded', accept: 'text/html' },
    payload: new URLSearchParams(fields).toString(),
  });
}

function idFrom(res: { statusCode: number; headers: Record<string, unknown>; body: string }, prefix: string): string {
  expect(res.statusCode, res.body).toBe(302);
  const loc = String(res.headers.location ?? '');
  expect(loc.startsWith(prefix), loc).toBe(true);
  return loc.slice(loc.lastIndexOf('/') + 1);
}

describe('non-medical-equipment SSR：入库批次流程', () => {
  it('新建批次 302 → 详情 → 挂设备后 complete 302 重算数量/金额；非草稿 complete 422；viewer 403；校验失败 400 回填', async () => {
    const batchNo = nextCode('NEB');
    const created = await postForm(BATCHES, ctx.engineer, {
      batchNo,
      supplierId: ctx.supId,
      departmentId: ctx.depId,
      intakeDate: '2027-01-10',
      remark: 'SSR 批次备注',
      _idempotencyKey: '',
    });
    const id = idFrom(created, `${BATCHES}/NEB-`);
    const detailUrl = `${BATCHES}/${id}`;

    const detail = await getPage(detailUrl, ctx.engineer);
    expect(detail.statusCode, detail.body).toBe(200);
    expect(detail.body).toContain(batchNo);
    expect(detail.body).toContain('草稿');
    expect(detail.body).toContain('完成批次');
    expect(detail.body).toContain('取消批次');
    expect(detail.body).toContain(`action="${detailUrl}/complete"`);
    // 草稿批次展示批量入库表单（可写角色）；只读角色不展示表单
    expect(detail.body).toContain(`action="${detailUrl}/intake"`);
    expect(detail.body).toContain('name="rowsText"');

    // viewer 详情只读：无完成/取消/批量入库表单
    const viewerDetail = await getPage(detailUrl, ctx.viewer);
    expect(viewerDetail.statusCode).toBe(200);
    expect(viewerDetail.body).not.toContain(`action="${detailUrl}/complete"`);
    expect(viewerDetail.body).not.toContain(`action="${detailUrl}/intake"`);

    // 挂两台设备（API 创建），complete 重算 2 台 / 金额合计
    const e1 = await createEquipment(ctx, { intakeBatchId: id, purchaseAmount: '10000.00' });
    const e2 = await createEquipment(ctx, { intakeBatchId: id, purchaseAmount: '2500.50' });
    expect(e1.intakeBatchId).toBe(id);

    const withItems = await getPage(detailUrl, ctx.engineer);
    expect(withItems.body).toContain(e1.assetCode);
    expect(withItems.body).toContain(e2.assetCode);

    // 已挂设备取消 → 422 提示页
    const badCancel = await postForm(`${detailUrl}/cancel`, ctx.engineer, { expectedVersion: '1', comment: '', _idempotencyKey: '' });
    expect(badCancel.statusCode, badCancel.body).toBe(422);
    expect(badCancel.headers['content-type']).toContain('text/html');

    const done = await postForm(`${detailUrl}/complete`, ctx.engineer, { expectedVersion: '1', comment: 'SSR 验收完成', _idempotencyKey: '' });
    expect(done.statusCode, done.body).toBe(302);
    expect(done.headers.location).toBe(detailUrl);
    const after = await getPage(detailUrl, ctx.engineer);
    expect(after.body).toContain('已完成');
    expect(after.body).toContain('版本 v2');
    expect(after.body).not.toContain(`action="${detailUrl}/complete"`);

    const list = await getPage(`${BATCHES}?q=${encodeURIComponent(batchNo)}&status=completed`, ctx.viewer);
    expect(list.statusCode).toBe(200);
    expect(list.body).toContain(batchNo);
    expect(list.body).toContain('已完成');

    // 非草稿再完成 422；viewer 写 403；校验失败 400 同页回填
    const again = await postForm(`${detailUrl}/complete`, ctx.engineer, { expectedVersion: '2', comment: '', _idempotencyKey: '' });
    expect(again.statusCode, again.body).toBe(422);
    expect((await postForm(BATCHES, ctx.viewer, { batchNo: nextCode('NEB'), supplierId: '', departmentId: '', intakeDate: '2027-01-10', remark: '', _idempotencyKey: '' })).statusCode).toBe(403);
    const badForm = await postForm(BATCHES, ctx.engineer, { batchNo: '', supplierId: '', departmentId: '', intakeDate: 'bad-date', remark: '', _idempotencyKey: '' });
    expect(badForm.statusCode, badForm.body).toBe(400);
    expect(badForm.body).toContain('form-error');
    expect(badForm.body).toContain('新建入库批次');
  });

  it('批次详情批量入库表单：成功 302 写设备/履历/批次聚合；解析失败 400 与重复编码 422 回显 rowsText；缺版本 400；非表单 415；viewer 403；已完成批次无表单', async () => {
    const batchNo = nextCode('NEB');
    const created = await postForm(BATCHES, ctx.engineer, {
      batchNo,
      supplierId: ctx.supId,
      departmentId: ctx.depId,
      intakeDate: '2027-01-11',
      remark: 'SSR 批量入库批次',
      _idempotencyKey: '',
    });
    const id = idFrom(created, `${BATCHES}/NEB-`);
    const detailUrl = `${BATCHES}/${id}`;
    const code1 = nextCode('NME');
    const code2 = nextCode('NME');

    const intake = await postForm(`${detailUrl}/intake`, ctx.engineer, {
      rowsText: `${code1}, SSR 批量空调主机, nm_hvac, KFR-120, 120000.50, SN-SSR-1, 2026-01-02, 2028-01-02, 门诊楼 B1, 首批\n${code2}，SSR 批量配电柜，nm_power，GGD-1，88000.00`,
      expectedVersion: '1',
      _idempotencyKey: `ssr-nme-intake-${Date.now()}`,
    });
    expect(intake.statusCode, intake.body.slice(0, 400)).toBe(302);
    expect(intake.headers.location).toBe(detailUrl);

    const detail = await getPage(detailUrl, ctx.viewer);
    expect(detail.statusCode, detail.body).toBe(200);
    expect(detail.body).toContain(code1);
    expect(detail.body).toContain(code2);
    expect(detail.body).toContain('SSR 批量空调主机');
    expect(detail.body).toContain('SSR 批量配电柜');
    expect(detail.body).toContain('版本 v2');
    // 2 台设备 + 合计 ¥208000.50（详情页批次信息与已挂设备表）
    expect(detail.body).toContain('208000.50');
    expect(detail.body).toContain('已挂设备（2）');

    const eqRow = await h.pool.query(`SELECT id, intake_batch_id, purchase_amount::text AS amount, status, version FROM non_medical_equipment WHERE asset_code = $1`, [code1]);
    expect(eqRow.rows[0]).toMatchObject({ intake_batch_id: id, amount: '120000.50', status: 'in_stock', version: 1 });
    const hist = await h.pool.query(`SELECT action, equipment_version, from_status, to_status, comment FROM non_medical_equipment_history WHERE non_medical_equipment_id = $1`, [eqRow.rows[0].id]);
    expect(hist.rows).toEqual([{ action: 'create', equipment_version: 1, from_status: null, to_status: 'in_stock', comment: `入库批次 ${batchNo}` }]);
    const auditBatch = await h.pool.query(`SELECT action, entity_version FROM audit_logs WHERE entity = 'non_medical_equipment_batch' AND entity_id = $1 ORDER BY id`, [id]);
    expect(auditBatch.rows).toEqual([
      { action: 'non_medical_equipment_batch.create', entity_version: 1 },
      { action: 'non_medical_equipment_batch.intake', entity_version: 2 },
    ]);

    // 解析失败 400：回显 rowsText + 行号
    const badText = await postForm(`${detailUrl}/intake`, ctx.engineer, { rowsText: 'bad, , Bad', expectedVersion: '2', _idempotencyKey: '' });
    expect(badText.statusCode, badText.body).toBe(400);
    expect(badText.headers['content-type']).toContain('text/html');
    expect(badText.body).toContain('form-error');
    expect(badText.body).toContain('第 1 行');
    expect(badText.body).toContain('bad, , Bad');

    // 重复编码（第 2 行）整批回滚 422：回显 rowsText，第 1 行未落库
    const freshCode = nextCode('NME');
    const dupText = `${freshCode}, 好设备, nm_hvac\n${code1}, 重复设备, nm_hvac`;
    const dup = await postForm(`${detailUrl}/intake`, ctx.engineer, { rowsText: dupText, expectedVersion: '2', _idempotencyKey: '' });
    expect(dup.statusCode, dup.body).toBe(422);
    expect(dup.body).toContain('form-error');
    expect(dup.body).toContain('第 2 行');
    expect(dup.body).toContain(code1);
    const cnt = await h.pool.query(`SELECT count(*)::int AS c FROM non_medical_equipment WHERE asset_code = $1`, [freshCode]);
    expect(cnt.rows[0].c).toBe(0);
    const stillV2 = await h.pool.query(`SELECT version, item_count FROM non_medical_equipment_intake_batches WHERE id = $1`, [id]);
    expect(stillV2.rows[0]).toEqual({ version: 2, item_count: 2 });

    // 缺少 expectedVersion 400 回显
    const noVer = await postForm(`${detailUrl}/intake`, ctx.engineer, { rowsText: `${nextCode('NME')}, 设备, nm_hvac` });
    expect(noVer.statusCode, noVer.body).toBe(400);
    expect(noVer.body).toContain('form-error');
    expect(noVer.body).toContain('expectedVersion');

    // 非表单 415；viewer 403；不存在批次 POST → 404 提示页
    const jsonIntake = await h.app.inject({ method: 'POST', url: `${detailUrl}/intake`, headers: { ...authHeaders(ctx.engineer), 'content-type': 'application/json' }, payload: { rowsText: `${nextCode('NME')}, A, nm_hvac`, expectedVersion: 2 } });
    expect(jsonIntake.statusCode).toBe(415);
    expect(jsonIntake.headers['content-type']).toContain('text/plain');
    expect((await postForm(`${detailUrl}/intake`, ctx.viewer, { rowsText: `${nextCode('NME')}, 设备, nm_hvac`, expectedVersion: '2' })).statusCode).toBe(403);
    const nf = await postForm(`${BATCHES}/NEB-00000000000000000000/intake`, ctx.engineer, { rowsText: `${nextCode('NME')}, 设备, nm_hvac`, expectedVersion: '1' });
    expect(nf.statusCode, nf.body).toBe(404);
    expect(nf.headers['content-type']).toContain('text/html');

    // 完成批次后：无批量入库表单，显示不可入库提示
    const done = await postForm(`${detailUrl}/complete`, ctx.engineer, { expectedVersion: '2', comment: 'SSR 完成', _idempotencyKey: '' });
    expect(done.statusCode, done.body).toBe(302);
    const doneDetail = await getPage(detailUrl, ctx.engineer);
    expect(doneDetail.statusCode).toBe(200);
    expect(doneDetail.body).not.toContain(`action="${detailUrl}/intake"`);
    expect(doneDetail.body).toContain('当前批次状态不可批量入库');
  });
});

describe('non-medical-equipment SSR：变动单流程', () => {
  it('新建变动单 302 → 详情 → 批准 302 同事务改设备并写履历；已审批再决策 422；驳回 302；viewer 403', async () => {
    const eq = await createEquipment(ctx, { departmentId: ctx.depId });
    const created = await postForm(CHANGES, ctx.engineer, {
      equipmentId: eq.id,
      changeType: 'transfer',
      toDepartmentId: ctx.depId2,
      toStaffId: '',
      reason: 'SSR 科室调拨',
      _idempotencyKey: '',
    });
    const id = idFrom(created, `${CHANGES}/NEC-`);
    const detailUrl = `${CHANGES}/${id}`;

    const detail = await getPage(detailUrl, ctx.engineer);
    expect(detail.statusCode, detail.body).toBe(200);
    expect(detail.body).toContain('待审批');
    expect(detail.body).toContain('SSR 科室调拨');
    expect(detail.body).toContain(`action="${detailUrl}/approve"`);
    expect(detail.body).toContain(`action="${detailUrl}/reject"`);
    expect(detail.body).toContain(`action="${detailUrl}/cancel"`);

    const viewerDetail = await getPage(detailUrl, ctx.viewer);
    expect(viewerDetail.statusCode).toBe(200);
    expect(viewerDetail.body).not.toContain(`action="${detailUrl}/approve"`);

    const approved = await postForm(`${detailUrl}/approve`, ctx.engineer, { expectedVersion: '1', decisionComment: 'SSR 同意', _idempotencyKey: '' });
    expect(approved.statusCode, approved.body).toBe(302);
    expect(approved.headers.location).toBe(detailUrl);
    const after = await getPage(detailUrl, ctx.engineer);
    expect(after.body).toContain('已批准');
    expect(after.body).toContain('SSR 同意');
    expect(after.body).toContain('非医测试科室B');
    expect(after.body).not.toContain(`action="${detailUrl}/approve"`);

    // 设备同事务更新 + 履历 change
    const eqAfter = (await getJson(h, `${API_BASE}/${eq.id}`, ctx.viewer)).json() as { data: { item: EquipmentItem } };
    expect(eqAfter.data.item).toMatchObject({ version: 2, departmentId: ctx.depId2 });
    const eqDetailPage = await getPage(`${BASE}/${eq.id}`, ctx.engineer);
    expect(eqDetailPage.body).toContain('设备履历（2）');
    expect(eqDetailPage.body).toContain(`变动单 ${id} 审批通过：SSR 同意`);

    // 已决策再批准/驳回 → 422 提示页
    const again = await postForm(`${detailUrl}/approve`, ctx.engineer, { expectedVersion: '2', decisionComment: '', _idempotencyKey: '' });
    expect(again.statusCode, again.body).toBe(422);
    expect(again.headers['content-type']).toContain('text/html');

    // 第二张变动单驳回
    const eq2 = await createEquipment(ctx, { departmentId: ctx.depId });
    const c2 = await postForm(CHANGES, ctx.engineer, { equipmentId: eq2.id, changeType: 'repair', toDepartmentId: '', toStaffId: '', reason: 'SSR 送修', _idempotencyKey: '' });
    const id2 = idFrom(c2, `${CHANGES}/NEC-`);
    const rejected = await postForm(`${CHANGES}/${id2}/reject`, ctx.engineer, { expectedVersion: '1', decisionComment: 'SSR 驳回理由', _idempotencyKey: '' });
    expect(rejected.statusCode, rejected.body).toBe(302);
    const rejPage = await getPage(`${CHANGES}/${id2}`, ctx.engineer);
    expect(rejPage.body).toContain('已驳回');
    expect(rejPage.body).toContain('SSR 驳回理由');
    // 设备未被改动
    expect(((await getJson(h, `${API_BASE}/${eq2.id}`, ctx.viewer)).json() as { data: { item: EquipmentItem } }).data.item.version).toBe(1);

    // viewer 写 403；校验失败 400 回填
    const viewerPost = await postForm(CHANGES, ctx.viewer, { equipmentId: eq2.id, changeType: 'repair', toDepartmentId: '', toStaffId: '', reason: 'x', _idempotencyKey: '' });
    expect(viewerPost.statusCode).toBe(403);
    const badForm = await postForm(CHANGES, ctx.engineer, { equipmentId: eq2.id, changeType: 'transfer', toDepartmentId: '', toStaffId: '', reason: '', _idempotencyKey: '' });
    expect(badForm.statusCode, badForm.body).toBe(400);
    expect(badForm.body).toContain('form-error');

    const list = await getPage(`${CHANGES}?equipmentId=${eq.id}`, ctx.viewer);
    expect(list.statusCode).toBe(200);
    expect(list.body).toContain('科室调拨');
  });
});

describe('non-medical-equipment SSR：盘点单流程', () => {
  it('新建盘点 302 → 详情 → 开始 302 生成明细表单 → 明细登记 302 → 完成 302；完成后登记/完成 422；viewer 403', async () => {
    // 独立科室避免同文件前面用例设备进入快照
    const depRes = await h.app.inject({ method: 'POST', url: '/api/v2/master-data/departments', headers: { cookie: `session=${ctx.admin}`, 'x-requested-with': 'XMLHttpRequest', 'content-type': 'application/json' }, payload: { code: nextCode('SSD'), name: 'SSR 盘点科室' } });
    expect(depRes.statusCode, depRes.body).toBe(200);
    const dep = (depRes.json() as { data: { item: { id: string } } }).data.item.id;
    const eq = await createEquipment(ctx, { departmentId: dep, name: 'SSR 盘点设备' });

    const created = await postForm(INVS, ctx.engineer, { title: 'SSR 一季度盘点', departmentId: dep, remark: 'SSR 盘点备注', _idempotencyKey: '' });
    const id = idFrom(created, `${INVS}/NEI-`);
    const detailUrl = `${INVS}/${id}`;

    const draftDetail = await getPage(detailUrl, ctx.engineer);
    expect(draftDetail.statusCode, draftDetail.body).toBe(200);
    expect(draftDetail.body).toContain('SSR 一季度盘点');
    expect(draftDetail.body).toContain('草稿');
    expect(draftDetail.body).toContain('开始盘点');
    expect(draftDetail.body).toContain(`action="${detailUrl}/start"`);
    expect(draftDetail.body).not.toContain('明细登记');

    // viewer 只读：无开始表单
    const viewerDetail = await getPage(detailUrl, ctx.viewer);
    expect(viewerDetail.statusCode).toBe(200);
    expect(viewerDetail.body).not.toContain(`action="${detailUrl}/start"`);

    // 开始盘点 → 302
    const started = await postForm(`${detailUrl}/start`, ctx.engineer, { expectedVersion: '1', comment: '', _idempotencyKey: '' });
    expect(started.statusCode, started.body).toBe(302);
    expect(started.headers.location).toBe(detailUrl);
    const prog = await getPage(detailUrl, ctx.engineer);
    expect(prog.body).toContain('盘点中');
    expect(prog.body).toContain('版本 v2');
    expect(prog.body).toContain('SSR 盘点设备');
    expect(prog.body).toContain('明细登记');
    const itemMatch = prog.body.match(new RegExp(`action="${detailUrl}/items/(\\d+)"`));
    expect(itemMatch, prog.body).not.toBeNull();
    const itemId = itemMatch![1]!;

    // 明细登记（相符）→ 302
    const checked = await postForm(`${detailUrl}/items/${itemId}`, ctx.engineer, { result: 'matched', actualLocation: 'SSR 位置', remark: 'SSR 相符', _idempotencyKey: '' });
    expect(checked.statusCode, checked.body).toBe(302);
    expect(checked.headers.location).toBe(detailUrl);
    const afterCheck = await getPage(detailUrl, ctx.engineer);
    expect(afterCheck.body).toContain('相符');
    expect(afterCheck.body).toContain('SSR 位置');
    expect(afterCheck.body).toContain('完成盘点');

    // 完成盘点 → 302；完成后无登记/完成/取消表单，有只读提示
    const completed = await postForm(`${detailUrl}/complete`, ctx.engineer, { expectedVersion: '2', comment: 'SSR 完成', _idempotencyKey: '' });
    expect(completed.statusCode, completed.body).toBe(302);
    const done = await getPage(detailUrl, ctx.engineer);
    expect(done.body).toContain('已完成');
    expect(done.body).toContain('版本 v3');
    expect(done.body).toContain('盘点单已结束，仅可查看明细。');
    expect(done.body).not.toContain('明细登记');
    expect(done.body).not.toContain(`action="${detailUrl}/complete"`);

    // 完成后：登记明细 422 提示页；再完成 422；取消 422
    const badCheck = await postForm(`${detailUrl}/items/${itemId}`, ctx.engineer, { result: 'missing', actualLocation: '', remark: '', _idempotencyKey: '' });
    expect(badCheck.statusCode, badCheck.body).toBe(422);
    expect(badCheck.headers['content-type']).toContain('text/html');
    const badComplete = await postForm(`${detailUrl}/complete`, ctx.engineer, { expectedVersion: '3', comment: '', _idempotencyKey: '' });
    expect(badComplete.statusCode, badComplete.body).toBe(422);
    const badCancel = await postForm(`${detailUrl}/cancel`, ctx.engineer, { expectedVersion: '3', comment: '', _idempotencyKey: '' });
    expect(badCancel.statusCode, badCancel.body).toBe(422);

    // 设备台账未被盘点自动改动
    const eqAfter = ((await getJson(h, `${API_BASE}/${eq.id}`, ctx.viewer)).json() as { data: { item: EquipmentItem } }).data.item;
    expect(eqAfter).toMatchObject({ version: 1, departmentId: dep });

    // viewer 写 403；标题空 400 回填
    expect((await postForm(INVS, ctx.viewer, { title: 'x', departmentId: '', remark: '', _idempotencyKey: '' })).statusCode).toBe(403);
    const badForm = await postForm(INVS, ctx.engineer, { title: '', departmentId: '', remark: '', _idempotencyKey: '' });
    expect(badForm.statusCode, badForm.body).toBe(400);
    expect(badForm.body).toContain('form-error');

    const list = await getPage(`${INVS}?q=${encodeURIComponent('SSR 一季度盘点')}`, ctx.viewer);
    expect(list.statusCode).toBe(200);
    expect(list.body).toContain('SSR 一季度盘点');
  });
});
