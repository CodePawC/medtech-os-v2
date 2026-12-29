import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHarness, login, authHeaders, sessionCookie, type TestHarness } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';

/**
 * S3-a equipment 集成测试（真实 PG app 角色 + buildApp + 会话）：
 * 1) 医械 CRUD：创建（同事务写履历 create v1 + 审计/outbox）、详情、列表筛选（q/分类/科室/状态/资产类型 + 分页 meta.total）；
 * 2) 更新 + 状态变更（expectedVersion 乐观锁；履历 update / status_change 同事务；每版本一条唯一）；
 * 3) 过期版本 409 VERSION_CONFLICT；幂等键重放返回首次结果且不重复写履历/审计/outbox；同 key 不同载荷 409 IDEMPOTENCY_MISMATCH；
 * 4) 非医疗设备/固定资产只读：写接口仅接受 asset_kind='medical'，非医/固定资产 422 EQUIPMENT_READONLY_ASSET（直接造库内只读记录验证详情/历史只读与更新 422）；
 * 5) 资产编码唯一 409；外键不存在 422；非法分类 422；保修截止早于采购日期 422（PG CHECK）；404/400；
 * 6) 权限：equipment:read 所有角色，equipment:write 仅 admin/engineer；未登录 401。
 */

let h: TestHarness;
let admin: string;
let auditor: string;
let engineer: string;
let viewer: string;
let depId: string;
let supId: string;
let staffId: string;

beforeAll(async () => {
  h = await createHarness();
  admin = await login(h.app, 'it_admin');
  auditor = await login(h.app, 'it_auditor');
  engineer = await login(h.app, 'it_engineer');
  viewer = await login(h.app, 'it_viewer');
  const dep = await h.app.inject({ method: 'POST', url: '/api/v2/master-data/departments', headers: authHeaders(admin), payload: { code: `EQD${Date.now().toString(36)}`.toUpperCase(), name: '设备测试科室' } });
  depId = (dep.json() as { data: { item: { id: string } } }).data.item.id;
  const sup = await h.app.inject({ method: 'POST', url: '/api/v2/master-data/suppliers', headers: authHeaders(admin), payload: { code: `EQS${Date.now().toString(36)}`.toUpperCase(), name: '设备测试供应商' } });
  supId = (sup.json() as { data: { item: { id: string } } }).data.item.id;
  const stf = await h.app.inject({ method: 'POST', url: '/api/v2/master-data/staff', headers: authHeaders(admin), payload: { employeeNo: `EE${Date.now().toString(36)}`.toUpperCase(), name: '设备责任人', departmentId: depId } });
  staffId = (stf.json() as { data: { item: { id: string } } }).data.item.id;
});

afterAll(async () => {
  await h.close();
});

let seq = 0;
function assetCode(prefix = 'EQ'): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq}`.toUpperCase();
}

function createBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    assetCode: assetCode(),
    name: 'DR 主机',
    assetKind: 'medical',
    categoryId: 'imaging',
    departmentId: depId,
    supplierId: supId,
    responsibleStaffId: staffId,
    model: 'X-100',
    serialNo: 'SN-001',
    manufacturer: '某厂家',
    status: 'in_stock',
    location: '影像科 1 室',
    purchaseAmount: '120000.50',
    purchasedAt: '2025-06-01',
    warrantyUntil: '2027-06-01',
    remark: '首次入库',
    ...overrides,
  };
}

async function createEq(token: string, body: Record<string, unknown> = createBody(), idem?: string) {
  return h.app.inject({
    method: 'POST',
    url: '/api/v2/equipment',
    headers: authHeaders(token, idem ? { 'idempotency-key': idem } : {}),
    payload: body,
  });
}

function updateBody(item: { version: number; name: string; categoryId: string; status: string }, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    expectedVersion: item.version,
    name: item.name,
    categoryId: item.categoryId,
    status: item.status,
    departmentId: depId,
    supplierId: supId,
    responsibleStaffId: staffId,
    model: 'X-100',
    serialNo: 'SN-001',
    manufacturer: '某厂家',
    location: '影像科 1 室',
    purchaseAmount: '120000.50',
    purchasedAt: '2025-06-01',
    warrantyUntil: '2027-06-01',
    remark: '首次入库',
    ...overrides,
  };
}

describe('equipment 集成：医械 CRUD + 乐观锁 + 幂等 + 履历同事务 + 非医只读 + 权限', () => {
  it('engineer 创建医械 → 详情 → 列表筛选/分页 → 编辑 → 状态变更：每步同事务写履历 + 审计 + outbox', async () => {
    const code = assetCode();
    const created = await createEq(engineer, createBody({ assetCode: code, name: 'CT 主机', status: 'in_stock' }));
    expect(created.statusCode, created.body).toBe(200);
    expect(created.headers['idempotency-replayed']).toBe('false');
    const item = (created.json() as { data: { item: Record<string, unknown> } }).data.item as {
      id: string; assetCode: string; name: string; assetKind: string; assetKindLabel: string; categoryId: string; categoryName: string;
      departmentName: string; supplierName: string; responsibleStaffName: string; status: string; statusLabel: string;
      purchaseAmount: string; purchasedAt: string; warrantyUntil: string; version: number; readOnly: boolean;
    };
    expect(item.id).toMatch(/^EQ-[A-Za-z0-9]{20}$/);
    expect(item).toMatchObject({
      assetCode: code,
      name: 'CT 主机',
      assetKind: 'medical',
      assetKindLabel: '医疗设备',
      categoryName: '影像设备',
      departmentName: '设备测试科室',
      supplierName: '设备测试供应商',
      responsibleStaffName: '设备责任人',
      status: 'in_stock',
      statusLabel: '在库',
      purchaseAmount: '120000.50',
      purchasedAt: '2025-06-01',
      warrantyUntil: '2027-06-01',
      version: 1,
      readOnly: false,
    });

    // 详情（viewer 可读）
    const detail = await h.app.inject({ method: 'GET', url: `/api/v2/equipment/${item.id}`, headers: sessionCookie(viewer) });
    expect(detail.statusCode).toBe(200);
    expect((detail.json() as { data: { item: { id: string; readOnly: boolean } } }).data.item).toMatchObject({ id: item.id, readOnly: false });

    // 履历 v1：create / null → in_stock
    const h1 = await h.app.inject({ method: 'GET', url: `/api/v2/equipment/${item.id}/history`, headers: sessionCookie(auditor) });
    expect(h1.statusCode).toBe(200);
    const hist1 = h1.json() as { data: { items: Array<{ action: string; actionLabel: string; fromStatus: string | null; toStatus: string; toStatusLabel: string; equipmentVersion: number; operatorId: string; comment: string; decidedAt: string }> }; meta: { total: number } };
    expect(hist1.meta.total).toBe(1);
    expect(hist1.data.items[0]).toMatchObject({ action: 'create', actionLabel: '新增入库', fromStatus: null, fromStatusLabel: '', toStatus: 'in_stock', toStatusLabel: '在库', equipmentVersion: 1, operatorId: 'USR-T-ENG', comment: '首次入库' });
    expect(hist1.data.items[0]?.decidedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);

    // 列表筛选：q + categoryId + departmentId + status + assetKind + 分页 meta.total
    const list = await h.app.inject({
      method: 'GET',
      url: `/api/v2/equipment?q=${encodeURIComponent(code)}&categoryId=imaging&departmentId=${depId}&status=in_stock&assetKind=medical&page=1&pageSize=5`,
      headers: sessionCookie(viewer),
    });
    expect(list.statusCode).toBe(200);
    const listBody = list.json() as { data: { items: Array<{ id: string }> }; meta: { page: number; pageSize: number; total: number } };
    expect(listBody.meta).toEqual({ page: 1, pageSize: 5, total: 1 });
    expect(listBody.data.items[0]?.id).toBe(item.id);

    // 编辑信息（非状态变更）：action=update，version 2
    const upd = await h.app.inject({ method: 'PUT', url: `/api/v2/equipment/${item.id}`, headers: authHeaders(engineer), payload: updateBody(item, { name: 'CT 主机（更新）', location: '影像科 2 室', comment: '调整位置' }) });
    expect(upd.statusCode, upd.body).toBe(200);
    const v2 = (upd.json() as { data: { item: { version: number; name: string; location: string; status: string } } }).data.item;
    expect(v2).toMatchObject({ version: 2, name: 'CT 主机（更新）', location: '影像科 2 室', status: 'in_stock' });

    // 状态变更 in_stock → in_use：action=status_change，version 3
    const upd2 = await h.app.inject({ method: 'PUT', url: `/api/v2/equipment/${item.id}`, headers: authHeaders(engineer), payload: updateBody({ ...v2, categoryId: 'imaging' }, { status: 'in_use', comment: '投入使用' }) });
    expect(upd2.statusCode, upd2.body).toBe(200);
    expect((upd2.json() as { data: { item: { version: number; status: string; statusLabel: string } } }).data.item).toMatchObject({ version: 3, status: 'in_use', statusLabel: '在用' });

    // 履历 3 条，每版本一条
    const h3 = await h.app.inject({ method: 'GET', url: `/api/v2/equipment/${item.id}/history`, headers: sessionCookie(viewer) });
    const hist3 = (h3.json() as { data: { items: Array<{ action: string; fromStatus: string | null; toStatus: string; equipmentVersion: number; comment: string }> } }).data.items;
    expect(hist3.map((x) => x.equipmentVersion)).toEqual([1, 2, 3]);
    expect(hist3.map((x) => x.action)).toEqual(['create', 'update', 'status_change']);
    expect(hist3[1]).toMatchObject({ fromStatus: 'in_stock', toStatus: 'in_stock', comment: '调整位置' });
    expect(hist3[2]).toMatchObject({ fromStatus: 'in_stock', toStatus: 'in_use', comment: '投入使用' });

    // 审计/outbox 同事务
    const audits = await h.pool.query(`SELECT action, entity_version FROM audit_logs WHERE entity = 'equipment' AND entity_id = $1 ORDER BY id`, [item.id]);
    expect(audits.rows.map((r) => r.action)).toEqual(['equipment.create', 'equipment.update', 'equipment.status_change']);
    expect(audits.rows.map((r) => r.entity_version)).toEqual([1, 2, 3]);
    const outbox = await h.pool.query(`SELECT event_type, entity_version FROM outbox_events WHERE entity = 'equipment' AND entity_id = $1 ORDER BY id`, [item.id]);
    expect(outbox.rows.map((r) => r.event_type)).toEqual(['equipment.created', 'equipment.updated', 'equipment.status_changed']);
    expect(outbox.rows.map((r) => r.entity_version)).toEqual([1, 2, 3]);
    const histRows = await h.pool.query(`SELECT equipment_version, action FROM equipment_history WHERE equipment_id = $1 ORDER BY equipment_version`, [item.id]);
    expect(histRows.rows).toEqual([
      { equipment_version: 1, action: 'create' },
      { equipment_version: 2, action: 'update' },
      { equipment_version: 3, action: 'status_change' },
    ]);
  });

  it('乐观锁：过期 expectedVersion 409 VERSION_CONFLICT（不写履历/审计/outbox）；并发双更新只成功一次', async () => {
    const created = await createEq(engineer, createBody());
    const item = (created.json() as { data: { item: { id: string; version: number; name: string; categoryId: string; status: string } } }).data.item;
    const first = await h.app.inject({ method: 'PUT', url: `/api/v2/equipment/${item.id}`, headers: authHeaders(engineer), payload: updateBody(item, { name: '第一次更新' }) });
    expect(first.statusCode, first.body).toBe(200);
    const stale = await h.app.inject({ method: 'PUT', url: `/api/v2/equipment/${item.id}`, headers: authHeaders(engineer), payload: updateBody(item, { name: '过期更新' }) });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VERSION_CONFLICT } });
    const cnt = await h.pool.query(`SELECT count(*)::int AS c FROM equipment_history WHERE equipment_id = $1`, [item.id]);
    expect(cnt.rows[0].c).toBe(2);

    const created2 = await createEq(engineer, createBody());
    const item2 = (created2.json() as { data: { item: { id: string; version: number; name: string; categoryId: string; status: string } } }).data.item;
    const [a, b] = await Promise.all([
      h.app.inject({ method: 'PUT', url: `/api/v2/equipment/${item2.id}`, headers: authHeaders(engineer), payload: updateBody(item2, { name: '并发 A' }) }),
      h.app.inject({ method: 'PUT', url: `/api/v2/equipment/${item2.id}`, headers: authHeaders(admin), payload: updateBody(item2, { name: '并发 B' }) }),
    ]);
    expect([a.statusCode, b.statusCode].sort((x, y) => x - y)).toEqual([200, 409]);
    const row = await h.pool.query('SELECT version FROM equipment WHERE id = $1', [item2.id]);
    expect(row.rows[0].version).toBe(2);
    const hc = await h.pool.query('SELECT count(*)::int AS c FROM equipment_history WHERE equipment_id = $1', [item2.id]);
    expect(hc.rows[0].c).toBe(2);
  });

  it('幂等：同 Idempotency-Key 创建重放返回首次结果（replayed=true），不重复写设备/履历/审计/outbox；同 key 不同载荷 409 IDEMPOTENCY_MISMATCH', async () => {
    const key = `it-eq-idem-${Date.now()}`;
    const body = createBody();
    const first = await createEq(engineer, body, key);
    expect(first.statusCode, first.body).toBe(200);
    expect(first.headers['idempotency-replayed']).toBe('false');
    const id = (first.json() as { data: { item: { id: string } } }).data.item.id;
    const countSql = `SELECT (SELECT count(*)::int FROM equipment WHERE id = $1) AS e, (SELECT count(*)::int FROM equipment_history WHERE equipment_id = $1) AS h, (SELECT count(*)::int FROM audit_logs WHERE entity_id = $1) AS a, (SELECT count(*)::int FROM outbox_events WHERE entity_id = $1) AS o`;
    expect((await h.pool.query(countSql, [id])).rows[0]).toEqual({ e: 1, h: 1, a: 1, o: 1 });

    const second = await createEq(engineer, body, key);
    expect(second.statusCode).toBe(200);
    expect(second.headers['idempotency-replayed']).toBe('true');
    expect((second.json() as { data: { item: { id: string } } }).data.item.id).toBe(id);
    expect((await h.pool.query(countSql, [id])).rows[0]).toEqual({ e: 1, h: 1, a: 1, o: 1 });

    const mismatch = await createEq(engineer, { ...body, name: '不同名称' }, key);
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.IDEMPOTENCY_MISMATCH } });
  });

  it('非医疗/固定资产只读：创建 assetKind=non_medical/fixed_asset → 422 EQUIPMENT_READONLY_ASSET（不落库）；库内只读记录详情/履历可读但 PUT 422', async () => {
    for (const kind of ['non_medical', 'fixed_asset']) {
      const body = createBody({ assetKind: kind });
      const res = await createEq(engineer, body);
      expect(res.statusCode).toBe(422);
      expect(res.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.EQUIPMENT_READONLY_ASSET } });
      const cnt = await h.pool.query('SELECT count(*)::int AS c FROM equipment WHERE asset_code = $1', [body.assetCode]);
      expect(cnt.rows[0].c).toBe(0);
    }
    // 直接造库内非医/固定资产（模拟历史/导入数据，只读视图）
    const roIds: string[] = [];
    for (const kind of ['non_medical', 'fixed_asset']) {
      const id = `EQ-RO${kind === 'non_medical' ? 'NM' : 'FA'}${Date.now().toString(36)}${seq++}`.toUpperCase().slice(0, 26);
      const code = assetCode(kind === 'non_medical' ? 'NM' : 'FA');
      await h.pool.query(
        `INSERT INTO equipment (id, asset_code, name, asset_kind, category_id, status, version) VALUES ($1, $2, $3, $4, 'other', 'in_stock', 1)`,
        [id, code, kind === 'non_medical' ? '非医设备' : '固定资产', kind],
      );
      roIds.push(id);
      const detail = await h.app.inject({ method: 'GET', url: `/api/v2/equipment/${id}`, headers: sessionCookie(viewer) });
      expect(detail.statusCode).toBe(200);
      expect((detail.json() as { data: { item: { assetKind: string; readOnly: boolean } } }).data.item).toMatchObject({ assetKind: kind, readOnly: true });
      const hist = await h.app.inject({ method: 'GET', url: `/api/v2/equipment/${id}/history`, headers: sessionCookie(viewer) });
      expect(hist.statusCode).toBe(200);
      const put = await h.app.inject({
        method: 'PUT',
        url: `/api/v2/equipment/${id}`,
        headers: authHeaders(engineer),
        payload: updateBody({ version: 1, name: '只读', categoryId: 'other', status: 'in_stock' }, { name: '尝试修改' }),
      });
      expect(put.statusCode).toBe(422);
      expect(put.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.EQUIPMENT_READONLY_ASSET } });
    }
    // 列表按 assetKind 过滤只读视图
    const list = await h.app.inject({ method: 'GET', url: `/api/v2/equipment?assetKind=fixed_asset&pageSize=100`, headers: sessionCookie(viewer) });
    expect(list.statusCode).toBe(200);
    const items = (list.json() as { data: { items: Array<{ id: string; readOnly: boolean }> } }).data.items;
    expect(items.some((x) => x.id === roIds[1] && x.readOnly)).toBe(true);
    expect(items.every((x) => x.readOnly)).toBe(true);
  });

  it('约束与校验：资产编码唯一 409；外键/分类不存在 422；保修早于采购 422；未知字段 400；404/400', async () => {
    const body = createBody();
    const created = await createEq(engineer, body);
    expect(created.statusCode, created.body).toBe(200);
    const dup = await createEq(engineer, { ...body, name: '重复编码' });
    expect(dup.statusCode).toBe(409);
    expect(dup.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.CONFLICT } });

    const badCat = await createEq(engineer, createBody({ categoryId: 'no_such_cat' }));
    expect(badCat.statusCode).toBe(422);
    expect(badCat.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VALIDATION_ERROR, details: { field: 'categoryId' } } });
    const badDep = await createEq(engineer, createBody({ departmentId: 'DEP-00000000000000000000' }));
    expect(badDep.statusCode).toBe(422);
    const badSup = await createEq(engineer, createBody({ supplierId: 'SUP-00000000000000000000' }));
    expect(badSup.statusCode).toBe(422);
    const badStaff = await createEq(engineer, createBody({ responsibleStaffId: 'STF-00000000000000000000' }));
    expect(badStaff.statusCode).toBe(422);

    // 保修截止早于采购日期 → PG CHECK 422
    const badWarranty = await createEq(engineer, createBody({ purchasedAt: '2026-01-01', warrantyUntil: '2025-01-01' }));
    expect(badWarranty.statusCode).toBe(422);
    expect(badWarranty.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VALIDATION_ERROR } });

    // .strict() 未知字段 400；金额格式 400；日期格式 400
    expect((await createEq(engineer, createBody({ extra: 1 }))).statusCode).toBe(400);
    expect((await createEq(engineer, createBody({ purchaseAmount: '1.234' }))).statusCode).toBe(400);
    expect((await createEq(engineer, createBody({ purchasedAt: '2026/01/01' }))).statusCode).toBe(400);

    // 404 / 400
    const missing = await h.app.inject({ method: 'GET', url: '/api/v2/equipment/EQ-00000000000000000000', headers: sessionCookie(viewer) });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.EQUIPMENT_NOT_FOUND } });
    const missingHist = await h.app.inject({ method: 'GET', url: '/api/v2/equipment/EQ-00000000000000000000/history', headers: sessionCookie(viewer) });
    expect(missingHist.statusCode).toBe(404);
    const badId = await h.app.inject({ method: 'GET', url: '/api/v2/equipment/not-an-id', headers: sessionCookie(viewer) });
    expect(badId.statusCode).toBe(400);
  });

  it('权限：equipment:read 四角色可读；equipment:write 仅 admin/engineer；auditor/viewer 写 403；未登录 401', async () => {
    const anon = await h.app.inject({ method: 'GET', url: '/api/v2/equipment' });
    expect(anon.statusCode).toBe(401);
    for (const token of [admin, auditor, engineer, viewer]) {
      expect((await h.app.inject({ method: 'GET', url: '/api/v2/equipment', headers: sessionCookie(token) })).statusCode).toBe(200);
    }
    for (const token of [auditor, viewer]) {
      const res = await createEq(token, createBody());
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ success: false, error: { code: 'FORBIDDEN', details: { requiredPermission: 'equipment:write' } } });
    }
    // admin 也可写
    const adm = await createEq(admin, createBody());
    expect(adm.statusCode, adm.body).toBe(200);
  });
});
