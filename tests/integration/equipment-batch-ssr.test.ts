import { describe, it, expect, beforeAll } from 'vitest';
import { setupBatchSuite, noInline, type BatchCtx } from './equipment-batch-fixture.js';
import { authHeaders, sessionCookie } from './auth-fixture.js';

/**
 * P6 入库批次 SSR 集成测试（真实 PG + buildApp + Eta 模板）：
 * /equipment/intake-batches 列表/新建/详情、表单 POST 302 与错误回显（400/409/422）、415 非表单、CSRF 403、404 页面、只读角色 403/无写入口；
 * /equipment 批次入口与筛选下拉；/equipment/:id 显示批次链接；/equipment/new 与编辑表单提供草稿批次下拉（编辑保留当前非草稿批次选项）；无内联脚本/样式。
 */
const ctx = setupBatchSuite();
let h: BatchCtx['h'];
let admin: string;
let auditor: string;
let engineer: string;
let viewer: string;
let depId: string;
let supId: string;
let uniq: BatchCtx['uniq'];
let api: BatchCtx['api'];
let createBatch: BatchCtx['createBatch'];
let createEquipment: BatchCtx['createEquipment'];
let postForm: BatchCtx['postForm'];
let getPage: BatchCtx['getPage'];
const NO_INLINE = noInline;

beforeAll(() => {
  ({
    h,
    admin,
    auditor,
    engineer,
    viewer,
    depId,
    supId,
    uniq,
    api,
    createBatch,
    createEquipment,
    postForm,
    getPage,
  } = ctx());
});

describe('P6 入库批次 SSR：列表/新建/详情/表单/批量入库/设备表单与筛选', () => {
  it('GET /equipment/intake-batches：列表筛选/分页、入口链接、只读角色无新建入口、未登录 302、无内联脚本/样式', async () => {
    const b = await createBatch(admin, { batchNo: uniq('MEB-SSR'), remark: 'SSR 列表批次' });
    const page = await getPage(viewer, `/equipment/intake-batches?q=${encodeURIComponent(b.batchNo)}`);
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('id="batches-title"');
    expect(page.body).toContain('/public/css/equipment-batch.css');
    expect(page.body).toContain(b.batchNo);
    expect(page.body).toContain(`href="/equipment/intake-batches/${b.id}"`);
    expect(page.body).toContain('href="/equipment"');
    expect(page.body).not.toContain('href="/equipment/intake-batches/new"');
    NO_INLINE(page.body);

    const admPage = await getPage(admin, '/equipment/intake-batches');
    expect(admPage.statusCode).toBe(200);
    expect(admPage.body).toContain('href="/equipment/intake-batches/new"');
    expect(admPage.body).toContain('name="status"');
    const badQuery = await getPage(admin, '/equipment/intake-batches?status=nope&page=0');
    expect(badQuery.statusCode).toBe(200);

    const anon = await getPage(null, '/equipment/intake-batches');
    expect(anon.statusCode).toBe(302);
    expect(anon.location).toContain('/login');
  });

  it('GET /equipment/intake-batches/new：仅可写角色；表单字段/rowsText 文本域；只读角色 403', async () => {
    const page = await getPage(engineer, '/equipment/intake-batches/new');
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('id="batch-form-title"');
    expect(page.body).toContain('action="/equipment/intake-batches"');
    expect(page.body).toContain('name="intakeDate"');
    expect(page.body).toContain('name="rowsText"');
    expect(page.body).toContain('name="_idempotencyKey"');
    NO_INLINE(page.body);
    const ro = await getPage(viewer, '/equipment/intake-batches/new');
    expect(ro.statusCode).toBe(403);
  });

  it('POST /equipment/intake-batches：表单新建（302 详情）；带 rowsText 同请求批量入库；校验失败 400 回显；CSRF 403；非表单 415', async () => {
    const no = uniq('MEB-FORM');
    const res = await postForm(engineer, '/equipment/intake-batches', {
      batchNo: no,
      intakeDate: '2026-01-02',
      supplierId: supId,
      departmentId: depId,
      remark: 'SSR 新建',
      rowsText: '',
      _idempotencyKey: `ssr-${Date.now()}-a`,
    });
    expect(res.statusCode).toBe(302);
    expect(res.location).toMatch(/^\/equipment\/intake-batches\/MEB-/);
    const id = res.location!.split('/').pop()!;
    const detail = await getPage(engineer, res.location!);
    expect(detail.statusCode).toBe(200);
    expect(detail.body).toContain(no);
    expect(detail.body).toContain('草稿');
    expect(detail.body).toContain('批次测试供应商');
    expect(detail.body).toContain('批次测试科室');
    expect(detail.body).toContain(`action="/equipment/intake-batches/${id}/intake"`);
    expect(detail.body).toContain(`action="/equipment/intake-batches/${id}/complete"`);
    expect(detail.body).toContain(`action="/equipment/intake-batches/${id}/cancel"`);
    NO_INLINE(detail.body);

    // 新建时直接带设备清单（一行一台）→ 创建 + 批量入库 302 详情，详情出现设备
    const no2 = uniq('MEB-FORM2');
    const code = uniq('EQ-FORM');
    const res2 = await postForm(engineer, '/equipment/intake-batches', {
      batchNo: no2,
      intakeDate: '2026-01-03',
      supplierId: '',
      departmentId: '',
      remark: '',
      rowsText: `${code}, 表单批量设备, imaging, M-1, 88.80\n${uniq('EQ-FORM')}，表单批量设备二，imaging`,
      _idempotencyKey: `ssr-${Date.now()}-b`,
    });
    expect(res2.statusCode, res2.body.slice(0, 200)).toBe(302);
    const detail2 = await getPage(engineer, res2.location!);
    expect(detail2.statusCode).toBe(200);
    expect(detail2.body).toContain('表单批量设备');
    expect(detail2.body).toContain('2 台');
    expect(detail2.body).toContain('¥88.80');
    expect(detail2.body).toContain(code);

    // 校验失败 400 回显（缺 intakeDate）
    const bad = await postForm(engineer, '/equipment/intake-batches', { batchNo: '', intakeDate: '', remark: '回显备注', rowsText: 'EQ-X, 回显设备, imaging' });
    expect(bad.statusCode).toBe(400);
    expect(bad.body).toContain('回显备注');
    expect(bad.body).toContain('EQ-X, 回显设备, imaging');
    // 文本解析失败 400，且不创建批次
    const badRows = await postForm(engineer, '/equipment/intake-batches', { batchNo: uniq('MEB-BADTXT'), intakeDate: '2026-01-02', rowsText: 'bad, , Bad' });
    expect(badRows.statusCode).toBe(400);
    expect(badRows.body).toContain('第 1 行');
    // 文本解析通过但入库失败（重复资产编码）→ 422 详情页回显 intakeError + 已创建批次回填文本域
    const existingEq = await createEquipment(admin, {});
    const dupText = `${uniq('EQ-FRESH')}, 新设备, imaging\n${existingEq.body.data.item.assetCode}, 重复设备, imaging`;
    const dupNo = uniq('MEB-DUPTXT');
    const dupRes = await postForm(engineer, '/equipment/intake-batches', { batchNo: dupNo, intakeDate: '2026-01-02', rowsText: dupText });
    expect(dupRes.statusCode).toBe(422);
    expect(dupRes.body).toContain(dupNo);
    expect(dupRes.body).toContain('第 2 行');
    const cnt = await h.pool.query(`SELECT count(*)::int AS c FROM medical_equipment_intake_batches WHERE batch_no = $1`, [dupNo]);
    expect(cnt.rows[0].c).toBe(1);

    // CSRF：缺 Origin/X-Requested-With 403
    const noCsrf = await h.app.inject({ method: 'POST', url: '/equipment/intake-batches', headers: { cookie: String(sessionCookie(engineer).cookie ?? ''), 'content-type': 'application/x-www-form-urlencoded' }, payload: 'intakeDate=2026-01-02' });
    expect(noCsrf.statusCode).toBe(403);
    // 非表单提交 415
    const jsonPost = await h.app.inject({ method: 'POST', url: '/equipment/intake-batches', headers: { ...authHeaders(engineer), 'content-type': 'application/json' }, payload: { intakeDate: '2026-01-02' } });
    expect(jsonPost.statusCode).toBe(415);
  });

  it('POST 详情动作：批量入库表单（成功 302；解析失败/重复编码 422 回显 rowsText）、完成/取消表单 302 与错误回显、415、404 页面', async () => {
    const batch = await createBatch(engineer, {});
    const code = uniq('EQ-SSRIN');
    const intakeRes = await postForm(engineer, `/equipment/intake-batches/${batch.id}/intake`, {
      rowsText: `${code}, SSR 批量设备, imaging, S-1, 12.50`,
      expectedVersion: '1',
      _idempotencyKey: `ssr-intake-${Date.now()}`,
    });
    expect(intakeRes.statusCode, intakeRes.body.slice(0, 300)).toBe(302);
    expect(intakeRes.location).toBe(`/equipment/intake-batches/${batch.id}`);
    const detail = await getPage(viewer, `/equipment/intake-batches/${batch.id}`);
    expect(detail.body).toContain('SSR 批量设备');
    expect(detail.body).toContain(code);
    expect(detail.body).toContain('¥12.50');
    expect(detail.body).toContain(`href="/equipment/${(await h.pool.query(`SELECT id FROM medical_equipment WHERE asset_code = $1`, [code])).rows[0].id}"`);

    // 解析失败 400 回显文本
    const badText = await postForm(engineer, `/equipment/intake-batches/${batch.id}/intake`, { rowsText: 'bad, , Bad', expectedVersion: '2' });
    expect(badText.statusCode).toBe(400);
    expect(badText.body).toContain('第 1 行');
    expect(badText.body).toContain('bad, , Bad');
    // 重复编码（整批回滚）422 回显
    const dupText = await postForm(engineer, `/equipment/intake-batches/${batch.id}/intake`, { rowsText: `${uniq('EQ-OK')}, 好设备, imaging\n${code}, 重复设备, imaging`, expectedVersion: '2' });
    expect(dupText.statusCode).toBe(422);
    expect(dupText.body).toContain('第 2 行');
    // 缺少 expectedVersion 400
    expect((await postForm(engineer, `/equipment/intake-batches/${batch.id}/intake`, { rowsText: 'EQ-A, A, imaging' })).statusCode).toBe(400);
    // 非表单 415
    const jsonIntake = await h.app.inject({ method: 'POST', url: `/equipment/intake-batches/${batch.id}/intake`, headers: { ...authHeaders(engineer), 'content-type': 'application/json' }, payload: { rowsText: 'EQ-A, A, imaging', expectedVersion: 2 } });
    expect(jsonIntake.statusCode).toBe(415);

    // 已关联设备的批次不能取消（422 回显错误）
    const cancelRefused = await postForm(engineer, `/equipment/intake-batches/${batch.id}/cancel`, { expectedVersion: '2' });
    expect(cancelRefused.statusCode).toBe(422);
    expect(cancelRefused.body).toContain('已关联设备');

    // 完成：过期版本 409 回显；正确版本 302 后状态 completed、无入库表单/动作
    const stale = await postForm(engineer, `/equipment/intake-batches/${batch.id}/complete`, { expectedVersion: '1' });
    expect(stale.statusCode).toBe(409);
    const done = await postForm(engineer, `/equipment/intake-batches/${batch.id}/complete`, { expectedVersion: '2', comment: 'SSR 完成' });
    expect(done.statusCode).toBe(302);
    const doneDetail = await getPage(engineer, `/equipment/intake-batches/${batch.id}`);
    expect(doneDetail.body).toContain('已完成');
    expect(doneDetail.body).not.toContain(`action="/equipment/intake-batches/${batch.id}/intake"`);
    expect(doneDetail.body).not.toContain(`action="/equipment/intake-batches/${batch.id}/complete"`);
    expect(doneDetail.body).toContain('当前批次状态不可批量入库');
    // 完成后再次完成 422
    const again = await postForm(engineer, `/equipment/intake-batches/${batch.id}/complete`, { expectedVersion: '3' });
    expect(again.statusCode).toBe(422);

    // 空草稿批次可取消
    const empty = await createBatch(engineer, {});
    const cancelled = await postForm(engineer, `/equipment/intake-batches/${empty.id}/cancel`, { expectedVersion: '1' });
    expect(cancelled.statusCode).toBe(302);
    const cancelDetail = await getPage(viewer, `/equipment/intake-batches/${empty.id}`);
    expect(cancelDetail.body).toContain('已取消');

    // 只读角色 POST 403；404 页面（不存在/坏 ID）
    expect((await postForm(viewer, `/equipment/intake-batches/${empty.id}/complete`, { expectedVersion: '2' })).statusCode).toBe(403);
    expect((await postForm(auditor, '/equipment/intake-batches', { intakeDate: '2026-01-02' })).statusCode).toBe(403);
    const nf = await getPage(viewer, '/equipment/intake-batches/MEB-00000000000000000000');
    expect(nf.statusCode).toBe(404);
    expect(nf.body).toContain('入库批次不存在');
    expect((await getPage(viewer, '/equipment/intake-batches/not-an-id')).statusCode).toBe(404);
    const nfPost = await postForm(engineer, '/equipment/intake-batches/MEB-00000000000000000000/complete', { expectedVersion: '1' });
    expect(nfPost.statusCode).toBe(404);
  });

  it('/equipment 列表：入库批次入口与筛选下拉；/equipment/:id 显示批次链接；/equipment/new 与编辑表单提供草稿批次下拉（编辑保留当前非草稿批次选项）', async () => {
    const draft = await createBatch(admin, { batchNo: uniq('MEB-UI-D') });
    const doneBatch = await createBatch(admin, { batchNo: uniq('MEB-UI-C') });
    const eqDraft = await createEquipment(admin, { intakeBatchId: draft.id, name: '草稿批次设备' });
    const eqDone = await createEquipment(admin, { intakeBatchId: doneBatch.id, name: '已完成批次设备' });
    expect(eqDraft.statusCode).toBe(200);
    expect(eqDone.statusCode).toBe(200);
    const eqDoneItem = eqDone.body.data.item;
    // 完成批次（设备已关联，complete 允许；完成后设备仍保留批次关联）
    const closed = await api('POST', `/api/v2/equipment/intake-batches/${doneBatch.id}/complete`, admin, { expectedVersion: 1 });
    expect(closed.statusCode, JSON.stringify(closed.body)).toBe(200);

    // 列表：入口链接（只读角色也有）+ 批次筛选下拉 + 选中项
    const list = await getPage(viewer, `/equipment?intakeBatchId=${doneBatch.id}`);
    expect(list.statusCode).toBe(200);
    expect(list.body).toContain('href="/equipment/intake-batches"');
    expect(list.body).toContain('name="intakeBatchId"');
    expect(list.body).toContain('已完成批次设备');
    expect(list.body).not.toContain('草稿批次设备');
    expect(list.body).toContain(doneBatch.batchNo);

    // 设备详情：显示入库批次链接
    const detail = await getPage(viewer, `/equipment/${eqDoneItem.id}`);
    expect(detail.statusCode).toBe(200);
    expect(detail.body).toContain('入库批次');
    expect(detail.body).toContain(`href="/equipment/intake-batches/${doneBatch.id}"`);
    expect(detail.body).toContain(doneBatch.batchNo);

    // 新增表单：草稿批次下拉含草稿、不含已完成
    const newPage = await getPage(engineer, '/equipment/new');
    expect(newPage.statusCode).toBe(200);
    expect(newPage.body).toContain('name="intakeBatchId"');
    expect(newPage.body).toContain(`value="${draft.id}"`);
    expect(newPage.body).not.toContain(`value="${doneBatch.id}"`);
    expect(newPage.body).toContain('未关联入库批次');

    // 编辑表单：当前已完成批次追加为选项并选中
    const editDone = await getPage(engineer, `/equipment/${eqDoneItem.id}/edit`);
    expect(editDone.statusCode).toBe(200);
    expect(editDone.body).toContain(`value="${doneBatch.id}" selected`);
    expect(editDone.body).toContain('已完成');
    // 编辑表单：草稿批次设备默认选中草稿
    const editDraft = await getPage(engineer, `/equipment/${eqDraft.body.data.item.id}/edit`);
    expect(editDraft.body).toContain(`value="${draft.id}" selected`);

    // SSR 新增设备表单带 intakeBatchId → 302 详情后显示批次；提交非草稿批次 422 回显
    const code = uniq('EQ-FORMB');
    const formRes = await postForm(engineer, '/equipment', {
      assetCode: code,
      name: '表单关联批次设备',
      categoryId: 'imaging',
      departmentId: '',
      supplierId: '',
      responsibleStaffId: '',
      status: 'in_stock',
      model: '',
      serialNo: '',
      manufacturer: '',
      location: '',
      purchaseAmount: '',
      purchasedAt: '',
      warrantyUntil: '',
      intakeBatchId: draft.id,
      remark: '',
      _idempotencyKey: `ssr-eqb-${Date.now()}`,
    });
    expect(formRes.statusCode, formRes.body.slice(0, 300)).toBe(302);
    const newDetail = await getPage(engineer, formRes.location!);
    expect(newDetail.body).toContain(`href="/equipment/intake-batches/${draft.id}"`);
    expect(newDetail.body).toContain(draft.batchNo);

    const badForm = await postForm(engineer, '/equipment', {
      assetCode: uniq('EQ-FORMB2'),
      name: '表单非草稿批次',
      categoryId: 'imaging',
      intakeBatchId: doneBatch.id,
    });
    expect(badForm.statusCode).toBe(422);
    expect(badForm.body).toContain('仅草稿状态的入库批次可关联设备');
  });
});
