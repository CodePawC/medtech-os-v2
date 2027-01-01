import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHarness, login, type TestHarness } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import {
  API_BASE,
  authHeaders,
  countRows,
  createEquipment,
  createEquipmentBody,
  getJson,
  nextCode,
  postJson,
  putJson,
  setupMasterData,
  updateEquipmentBody,
  type EquipmentItem,
  type NmeTestContext,
} from './non-medical-equipment-fixture.js';

/**
 * non-medical-equipment 集成测试（真实 PG app 角色 + buildApp + 会话）：
 * 1) 设备 CRUD/乐观锁/幂等/履历同事务/审计 outbox/asset_code 唯一 409/分类 ledger_type 与启用校验；
 * 2) 入库批次：创建/列表/详情/挂设备仅 draft/complete 重算 item_count+total_amount/cancel 有设备 422；
 * 3) 变动单：创建/approve 六种类型效果+设备 version+1+history action='change'/reject/cancel/仅 pending 可决策；
 * 4) 盘点：创建/start 快照 items/明细登记仅 in_progress/complete 写 completed_by+at 不改设备/cancel；
 * 5) 权限：engineer 可写 viewer/auditor 403、匿名 401；SSR 页面 GET/POST 302/403/415/404。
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

describe('non-medical-equipment 集成：设备台账 CRUD + 乐观锁 + 幂等 + 履历同事务', () => {
  it('engineer 创建 → 详情 → 列表筛选/分页 → 编辑 → 状态变更：每步同事务写履历 + 审计 + outbox', async () => {
    const code = nextCode('NME');
    const created = await postJson(h, API_BASE, ctx.engineer, createEquipmentBody(ctx, { assetCode: code, name: '中央空调主机' }));
    expect(created.statusCode, created.body).toBe(200);
    expect(created.headers['idempotency-replayed']).toBe('false');
    const item = (created.json() as { data: { item: EquipmentItem } }).data.item;
    expect(item.id).toMatch(/^NME-[A-Za-z0-9]{20}$/);
    expect(item).toMatchObject({
      assetCode: code,
      name: '中央空调主机',
      categoryName: '空调通风',
      departmentName: '非医测试科室A',
      supplierName: '非医测试供应商',
      responsibleStaffName: '非医责任人甲',
      status: 'in_stock',
      statusLabel: '在库',
      purchaseAmount: '56000.50',
      purchasedAt: '2025-06-01',
      warrantyUntil: '2027-06-01',
      version: 1,
    });

    // 详情（viewer 可读）
    const detail = await getJson(h, `${API_BASE}/${item.id}`, ctx.viewer);
    expect(detail.statusCode).toBe(200);
    expect((detail.json() as { data: { item: EquipmentItem } }).data.item).toMatchObject({ id: item.id });

    // 履历 v1：create / null → in_stock
    const h1 = await getJson(h, `${API_BASE}/${item.id}/history`, ctx.auditor);
    expect(h1.statusCode).toBe(200);
    const hist1 = h1.json() as { data: { items: Array<{ action: string; actionLabel: string; fromStatus: string | null; toStatus: string; toStatusLabel: string; equipmentVersion: number; operatorId: string; comment: string; decidedAt: string }> }; meta: { total: number } };
    expect(hist1.meta.total).toBe(1);
    expect(hist1.data.items[0]).toMatchObject({ action: 'create', actionLabel: '新增入库', fromStatus: null, fromStatusLabel: '', toStatus: 'in_stock', toStatusLabel: '在库', equipmentVersion: 1, operatorId: 'USR-T-ENG', comment: '首次入库' });
    expect(hist1.data.items[0]?.decidedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);

    // 列表筛选：q + categoryId + departmentId + status + 分页 meta.total
    const list = await getJson(h, `${API_BASE}?q=${encodeURIComponent(code)}&categoryId=nm_hvac&departmentId=${ctx.depId}&status=in_stock&page=1&pageSize=5`, ctx.viewer);
    expect(list.statusCode).toBe(200);
    const listBody = list.json() as { data: { items: Array<{ id: string }> }; meta: { page: number; pageSize: number; total: number } };
    expect(listBody.meta).toEqual({ page: 1, pageSize: 5, total: 1 });
    expect(listBody.data.items[0]?.id).toBe(item.id);

    // 编辑信息（非状态变更）：action=update，version 2
    const upd = await putJson(h, `${API_BASE}/${item.id}`, ctx.engineer, updateEquipmentBody(item, { name: '中央空调主机（更新）', location: '门诊楼 B2', comment: '调整位置' }));
    expect(upd.statusCode, upd.body).toBe(200);
    const v2 = (upd.json() as { data: { item: EquipmentItem } }).data.item;
    expect(v2).toMatchObject({ version: 2, name: '中央空调主机（更新）', location: '门诊楼 B2', status: 'in_stock' });

    // 状态变更 in_stock → in_use：POST /:id/status，action=status_change，version 3
    const st = await postJson(h, `${API_BASE}/${item.id}/status`, ctx.engineer, { status: 'in_use', expectedVersion: 2, comment: '投入使用' });
    expect(st.statusCode, st.body).toBe(200);
    expect((st.json() as { data: { item: EquipmentItem } }).data.item).toMatchObject({ version: 3, status: 'in_use', statusLabel: '在用' });

    // 履历 3 条，每版本一条
    const h3 = await getJson(h, `${API_BASE}/${item.id}/history`, ctx.viewer);
    const hist3 = (h3.json() as { data: { items: Array<{ action: string; fromStatus: string | null; toStatus: string; equipmentVersion: number; comment: string }> } }).data.items;
    expect(hist3.map((x) => x.equipmentVersion)).toEqual([1, 2, 3]);
    expect(hist3.map((x) => x.action)).toEqual(['create', 'update', 'status_change']);
    expect(hist3[1]).toMatchObject({ fromStatus: 'in_stock', toStatus: 'in_stock', comment: '调整位置' });
    expect(hist3[2]).toMatchObject({ fromStatus: 'in_stock', toStatus: 'in_use', comment: '投入使用' });

    // 审计/outbox 同事务
    const audits = await h.pool.query(`SELECT action, entity_version FROM audit_logs WHERE entity = 'non_medical_equipment' AND entity_id = $1 ORDER BY id`, [item.id]);
    expect(audits.rows.map((r) => r.action)).toEqual(['non_medical_equipment.create', 'non_medical_equipment.update', 'non_medical_equipment.status_change']);
    expect(audits.rows.map((r) => r.entity_version)).toEqual([1, 2, 3]);
    const outbox = await h.pool.query(`SELECT event_type, entity_version FROM outbox_events WHERE entity = 'non_medical_equipment' AND entity_id = $1 ORDER BY id`, [item.id]);
    expect(outbox.rows.map((r) => r.event_type)).toEqual(['non_medical_equipment.created', 'non_medical_equipment.updated', 'non_medical_equipment.status_changed']);
    expect(outbox.rows.map((r) => r.entity_version)).toEqual([1, 2, 3]);
    const histRows = await h.pool.query(`SELECT equipment_version, action FROM non_medical_equipment_history WHERE non_medical_equipment_id = $1 ORDER BY equipment_version`, [item.id]);
    expect(histRows.rows).toEqual([
      { equipment_version: 1, action: 'create' },
      { equipment_version: 2, action: 'update' },
      { equipment_version: 3, action: 'status_change' },
    ]);
  });

  it('乐观锁：过期 expectedVersion 409 VERSION_CONFLICT（不写履历/审计/outbox）；并发双更新只成功一次', async () => {
    const item = await createEquipment(ctx);
    const first = await putJson(h, `${API_BASE}/${item.id}`, ctx.engineer, updateEquipmentBody(item, { name: '第一次更新' }));
    expect(first.statusCode, first.body).toBe(200);
    const stale = await putJson(h, `${API_BASE}/${item.id}`, ctx.engineer, updateEquipmentBody(item, { name: '过期更新' }));
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VERSION_CONFLICT } });
    expect(await countRows(h.pool, `SELECT count(*)::int AS c FROM non_medical_equipment_history WHERE non_medical_equipment_id = $1`, [item.id])).toBe(2);

    const staleStatus = await postJson(h, `${API_BASE}/${item.id}/status`, ctx.engineer, { status: 'in_use', expectedVersion: 1 });
    expect(staleStatus.statusCode).toBe(409);
    expect(staleStatus.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VERSION_CONFLICT } });

    const item2 = await createEquipment(ctx);
    const [a, b] = await Promise.all([
      putJson(h, `${API_BASE}/${item2.id}`, ctx.engineer, updateEquipmentBody(item2, { name: '并发 A' })),
      putJson(h, `${API_BASE}/${item2.id}`, ctx.admin, updateEquipmentBody(item2, { name: '并发 B' })),
    ]);
    expect([a.statusCode, b.statusCode].sort((x, y) => x - y)).toEqual([200, 409]);
    const row = await h.pool.query('SELECT version FROM non_medical_equipment WHERE id = $1', [item2.id]);
    expect(row.rows[0].version).toBe(2);
    expect(await countRows(h.pool, 'SELECT count(*)::int AS c FROM non_medical_equipment_history WHERE non_medical_equipment_id = $1', [item2.id])).toBe(2);
  });

  it('幂等：同 Idempotency-Key 创建重放返回首次结果（replayed=true），不重复写设备/履历/审计/outbox；同 key 不同载荷 409 IDEMPOTENCY_MISMATCH', async () => {
    const key = `it-nme-idem-${Date.now()}`;
    const body = createEquipmentBody(ctx);
    const first = await postJson(h, API_BASE, ctx.engineer, body, key);
    expect(first.statusCode, first.body).toBe(200);
    expect(first.headers['idempotency-replayed']).toBe('false');
    const id = (first.json() as { data: { item: { id: string } } }).data.item.id;
    const countSql = `SELECT (SELECT count(*)::int FROM non_medical_equipment WHERE id = $1) AS e, (SELECT count(*)::int FROM non_medical_equipment_history WHERE non_medical_equipment_id = $1) AS h, (SELECT count(*)::int FROM audit_logs WHERE entity_id = $1) AS a, (SELECT count(*)::int FROM outbox_events WHERE entity_id = $1) AS o`;
    expect((await h.pool.query(countSql, [id])).rows[0]).toEqual({ e: 1, h: 1, a: 1, o: 1 });

    const second = await postJson(h, API_BASE, ctx.engineer, body, key);
    expect(second.statusCode).toBe(200);
    expect(second.headers['idempotency-replayed']).toBe('true');
    expect((second.json() as { data: { item: { id: string } } }).data.item.id).toBe(id);
    expect((await h.pool.query(countSql, [id])).rows[0]).toEqual({ e: 1, h: 1, a: 1, o: 1 });

    const mismatch = await postJson(h, API_BASE, ctx.engineer, { ...body, name: '不同名称' }, key);
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.IDEMPOTENCY_MISMATCH } });

    // 状态变更幂等重放
    const sk = `it-nme-status-${Date.now()}`;
    const s1 = await postJson(h, `${API_BASE}/${id}/status`, ctx.engineer, { status: 'in_use', expectedVersion: 1 }, sk);
    expect(s1.statusCode, s1.body).toBe(200);
    const s2 = await postJson(h, `${API_BASE}/${id}/status`, ctx.engineer, { status: 'in_use', expectedVersion: 1 }, sk);
    expect(s2.statusCode).toBe(200);
    expect(s2.headers['idempotency-replayed']).toBe('true');
    expect(await countRows(h.pool, 'SELECT count(*)::int AS c FROM non_medical_equipment_history WHERE non_medical_equipment_id = $1', [id])).toBe(2);
  });

  it('约束与校验：资产编码唯一 409；分类必须 non_medical 且启用（422 field categoryId）；外键不存在 422；保修早于采购 422；未知字段/格式 400；404', async () => {
    const body = createEquipmentBody(ctx);
    const created = await postJson(h, API_BASE, ctx.engineer, body);
    expect(created.statusCode, created.body).toBe(200);
    const dup = await postJson(h, API_BASE, ctx.engineer, { ...body, name: '重复编码' });
    expect(dup.statusCode).toBe(409);
    expect(dup.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.CONFLICT } });

    // 医学分类 / 终端分类 → 422 field categoryId
    for (const badCategory of ['imaging', 'term_desktop', 'no_such_cat']) {
      const res = await postJson(h, API_BASE, ctx.engineer, createEquipmentBody(ctx, { categoryId: badCategory }));
      expect(res.statusCode, badCategory).toBe(422);
      expect(res.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VALIDATION_ERROR, details: { field: 'categoryId' } } });
    }

    // 停用分类（临时创建后停用，仅测试内使用，不落种子）
    const catId = `nm_test_${Date.now().toString(36)}`;
    const mkCat = await postJson(h, '/api/v2/master-data/asset-categories', ctx.admin, { id: catId, name: '测试停用分类', ledgerType: 'non_medical' });
    expect(mkCat.statusCode, mkCat.body).toBe(200);
    const deact = await h.app.inject({ method: 'PUT', url: `/api/v2/master-data/asset-categories/${catId}`, headers: authHeaders(ctx.admin), payload: { expectedVersion: 1, name: '测试停用分类', ledgerType: 'non_medical', isActive: false } });
    expect(deact.statusCode, deact.body).toBe(200);
    const inactive = await postJson(h, API_BASE, ctx.engineer, createEquipmentBody(ctx, { categoryId: catId }));
    expect(inactive.statusCode).toBe(422);
    expect(inactive.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VALIDATION_ERROR, details: { field: 'categoryId' } } });

    const badDep = await postJson(h, API_BASE, ctx.engineer, createEquipmentBody(ctx, { departmentId: 'DEP-00000000000000000000' }));
    expect(badDep.statusCode).toBe(422);
    const badSup = await postJson(h, API_BASE, ctx.engineer, createEquipmentBody(ctx, { supplierId: 'SUP-00000000000000000000' }));
    expect(badSup.statusCode).toBe(422);
    const badStaff = await postJson(h, API_BASE, ctx.engineer, createEquipmentBody(ctx, { responsibleStaffId: 'STF-00000000000000000000' }));
    expect(badStaff.statusCode).toBe(422);

    // 保修截止早于采购日期 → PG CHECK 422 field warrantyUntil
    const badWarranty = await postJson(h, API_BASE, ctx.engineer, createEquipmentBody(ctx, { purchasedAt: '2026-01-01', warrantyUntil: '2025-01-01' }));
    expect(badWarranty.statusCode).toBe(422);
    expect(badWarranty.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VALIDATION_ERROR, details: { field: 'warrantyUntil' } } });

    // .strict() 未知字段 400；金额格式 400；日期格式 400；资产编码格式 400
    expect((await postJson(h, API_BASE, ctx.engineer, createEquipmentBody(ctx, { extra: 1 }))).statusCode).toBe(400);
    expect((await postJson(h, API_BASE, ctx.engineer, createEquipmentBody(ctx, { purchaseAmount: '1.234' }))).statusCode).toBe(400);
    expect((await postJson(h, API_BASE, ctx.engineer, createEquipmentBody(ctx, { purchasedAt: '2026/01/01' }))).statusCode).toBe(400);
    expect((await postJson(h, API_BASE, ctx.engineer, createEquipmentBody(ctx, { assetCode: 'x' }))).statusCode).toBe(400);

    // 404 / 400
    const missing = await getJson(h, `${API_BASE}/NME-00000000000000000000`, ctx.viewer);
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.NON_MEDICAL_EQUIPMENT_NOT_FOUND } });
    const missingHist = await getJson(h, `${API_BASE}/NME-00000000000000000000/history`, ctx.viewer);
    expect(missingHist.statusCode).toBe(404);
    const missingUpd = await putJson(h, `${API_BASE}/NME-00000000000000000000`, ctx.engineer, updateEquipmentBody({ version: 1, name: 'x', categoryId: 'nm_hvac', status: 'in_stock' }));
    expect(missingUpd.statusCode).toBe(404);
    const badId = await getJson(h, `${API_BASE}/not-an-id`, ctx.viewer);
    expect(badId.statusCode).toBe(400);
  });

  it('状态机：非法流转 422 LEDGER_INVALID_STATE；retired 仅可 → disposed；disposed 终态', async () => {
    const item = await createEquipment(ctx, { status: 'in_stock' });
    const toRetired = await postJson(h, `${API_BASE}/${item.id}/status`, ctx.engineer, { status: 'retired', expectedVersion: 1 });
    expect(toRetired.statusCode, toRetired.body).toBe(200);
    expect((toRetired.json() as { data: { item: EquipmentItem } }).data.item).toMatchObject({ status: 'retired', version: 2 });

    const bad = await postJson(h, `${API_BASE}/${item.id}/status`, ctx.engineer, { status: 'in_use', expectedVersion: 2 });
    expect(bad.statusCode).toBe(422);
    expect(bad.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });

    const same = await postJson(h, `${API_BASE}/${item.id}/status`, ctx.engineer, { status: 'retired', expectedVersion: 2 });
    expect(same.statusCode).toBe(422);

    const toDisposed = await postJson(h, `${API_BASE}/${item.id}/status`, ctx.engineer, { status: 'disposed', expectedVersion: 2 });
    expect(toDisposed.statusCode, toDisposed.body).toBe(200);
    const terminal = await postJson(h, `${API_BASE}/${item.id}/status`, ctx.engineer, { status: 'in_stock', expectedVersion: 3 });
    expect(terminal.statusCode).toBe(422);
    expect(terminal.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });
    // 失败流转不写履历
    expect(await countRows(h.pool, 'SELECT count(*)::int AS c FROM non_medical_equipment_history WHERE non_medical_equipment_id = $1', [item.id])).toBe(3);
  });

  it('权限：engineer/admin 可写；auditor/viewer 写 403；四角色可读；匿名 401', async () => {
    const anon = await h.app.inject({ method: 'GET', url: API_BASE });
    expect(anon.statusCode).toBe(401);
    for (const token of [ctx.admin, ctx.auditor, ctx.engineer, ctx.viewer]) {
      expect((await getJson(h, API_BASE, token)).statusCode).toBe(200);
    }
    for (const token of [ctx.auditor, ctx.viewer]) {
      const res = await postJson(h, API_BASE, token, createEquipmentBody(ctx));
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ success: false, error: { code: 'FORBIDDEN', details: { requiredPermission: 'non_medical_equipment:write' } } });
    }
    const adm = await postJson(h, API_BASE, ctx.admin, createEquipmentBody(ctx));
    expect(adm.statusCode, adm.body).toBe(200);
  });
});
