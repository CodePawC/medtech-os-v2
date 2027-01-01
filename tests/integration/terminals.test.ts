import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { sessionCookie, auditCount, authHeaders } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import { setupTerminalsFixture, type TerminalsFixture, type DeviceItem } from './terminals-fixture.js';

/**
 * P4 terminals 集成测试（真实 PG app 角色 + buildApp + 会话）——设备台账：
 * 1) 创建（履历 create v1 + 审计/outbox 同事务）、详情、列表筛选/分页、编辑（update）、状态变更（status_change）；
 *    每步同事务写履历，每设备版本恰好一条（0016 UNIQUE）；
 * 2) 乐观锁 409 VERSION_CONFLICT、并发双更新 [200,409]、disposed 设备不可再状态变更；
 * 3) 幂等重放（replayed=true）+ 同 key 不同载荷 409 IDEMPOTENCY_MISMATCH；
 * 4) 约束与校验：asset_code 唯一 409、非终端分类/不存在分类 422、外键不存在 422、保修早于采购 422、未知字段/IP/MAC 400、404/400；
 * 5) 权限：terminal:read 四角色可读；terminal:write 仅 admin/engineer；auditor/viewer 写 403；未登录 401。
 */

let f: TerminalsFixture;

beforeAll(async () => {
  f = await setupTerminalsFixture();
});

afterAll(async () => {
  await f.h.close();
});

describe('terminals 集成：设备台账 CRUD + 履历同事务 + 约束/权限', () => {
  it('engineer 创建终端设备 → 详情 → 列表筛选/分页 → 编辑 → 状态变更：每步同事务写履历 + 审计 + outbox', async () => {
    const code = f.assetCode();
    const created = await f.createDevice(
      f.engineer,
      f.createBody({ assetCode: code, name: 'CT 工作站', hostname: 'CT-WS-01', macAddress: 'aa:bb:cc:dd:ee:ff' }),
    );
    expect(created.statusCode, created.body).toBe(200);
    expect(created.headers['idempotency-replayed']).toBe('false');
    const item = (created.json() as { data: { item: DeviceItem } }).data.item;
    expect(item.id).toMatch(/^TRM-[A-Za-z0-9]{20}$/);
    expect(item).toMatchObject({
      assetCode: code,
      name: 'CT 工作站',
      categoryId: 'term_desktop',
      categoryName: '台式电脑',
      departmentId: f.depId,
      departmentName: '终端测试科室',
      supplierName: '终端测试供应商',
      responsibleStaffId: f.staffId,
      responsibleStaffName: '终端责任人',
      deviceType: 'desktop',
      deviceTypeLabel: '台式电脑',
      hostname: 'ct-ws-01',
      ipAddress: '192.168.1.10',
      macAddress: 'AA:BB:CC:DD:EE:FF',
      status: 'in_stock',
      statusLabel: '在库',
      purchaseAmount: '5200.00',
      purchasedAt: '2025-06-01',
      warrantyUntil: '2028-06-01',
      intakeBatchId: null,
      intakeBatchNo: null,
      version: 1,
    });

    // 详情（viewer 可读）
    const detail = await f.h.app.inject({ method: 'GET', url: `/api/v2/terminals/${item.id}`, headers: sessionCookie(f.viewer) });
    expect(detail.statusCode).toBe(200);
    expect((detail.json() as { data: { item: DeviceItem } }).data.item).toMatchObject({ id: item.id, assetCode: code });

    // 履历 v1：create / null → in_stock
    const h1 = await f.h.app.inject({ method: 'GET', url: `/api/v2/terminals/${item.id}/history`, headers: sessionCookie(f.auditor) });
    expect(h1.statusCode).toBe(200);
    const hist1 = h1.json() as {
      data: { items: Array<{ id: number; action: string; actionLabel: string; fromStatus: string | null; fromStatusLabel: string; toStatus: string; toStatusLabel: string; deviceVersion: number; operatorId: string; operatorName: string; comment: string; decidedAt: string }> };
      meta: { total: number };
    };
    expect(hist1.meta.total).toBe(1);
    expect(hist1.data.items[0]).toMatchObject({
      action: 'create',
      actionLabel: '新增入库',
      fromStatus: null,
      fromStatusLabel: '',
      toStatus: 'in_stock',
      toStatusLabel: '在库',
      deviceVersion: 1,
      operatorId: 'USR-T-ENG',
      operatorName: 'it_engineer',
      comment: '首次入库',
    });
    expect(hist1.data.items[0]?.id).toBeGreaterThan(0);
    expect(hist1.data.items[0]?.decidedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);

    // 列表筛选：q + deviceType + categoryId + departmentId + status + 分页 meta.total
    const list = await f.h.app.inject({
      method: 'GET',
      url: `/api/v2/terminals?q=${encodeURIComponent(code)}&deviceType=desktop&categoryId=term_desktop&departmentId=${f.depId}&status=in_stock&page=1&pageSize=5`,
      headers: sessionCookie(f.viewer),
    });
    expect(list.statusCode, list.body).toBe(200);
    const listBody = list.json() as { data: { items: Array<{ id: string }> }; meta: { page: number; pageSize: number; total: number } };
    expect(listBody.meta).toEqual({ page: 1, pageSize: 5, total: 1 });
    expect(listBody.data.items[0]?.id).toBe(item.id);

    // 编辑信息（非状态变更）：action=update，version 2
    const upd = await f.h.app.inject({
      method: 'PUT',
      url: `/api/v2/terminals/${item.id}`,
      headers: authHeaders(f.engineer),
      payload: f.updateBody(item, { name: 'CT 工作站（更新）', location: '影像科 2 室', comment: '调整位置' }),
    });
    expect(upd.statusCode, upd.body).toBe(200);
    const v2 = (upd.json() as { data: { item: DeviceItem } }).data.item;
    expect(v2).toMatchObject({ version: 2, name: 'CT 工作站（更新）', location: '影像科 2 室', status: 'in_stock' });

    // 状态变更 in_stock → in_use：action=status_change，version 3
    const upd2 = await f.h.app.inject({
      method: 'PUT',
      url: `/api/v2/terminals/${item.id}`,
      headers: authHeaders(f.engineer),
      payload: f.updateBody(v2, { status: 'in_use', comment: '投入使用' }),
    });
    expect(upd2.statusCode, upd2.body).toBe(200);
    expect((upd2.json() as { data: { item: DeviceItem } }).data.item).toMatchObject({ version: 3, status: 'in_use', statusLabel: '在用' });

    // 状态变更接口 POST /:id/status（in_use → idle）：action=status_change，version 4
    const st = await f.h.app.inject({
      method: 'POST',
      url: `/api/v2/terminals/${item.id}/status`,
      headers: authHeaders(f.engineer),
      payload: { expectedVersion: 3, status: 'idle', comment: '暂时闲置' },
    });
    expect(st.statusCode, st.body).toBe(200);
    expect((st.json() as { data: { item: DeviceItem } }).data.item).toMatchObject({ version: 4, status: 'idle', statusLabel: '闲置' });

    // 履历 4 条，每版本一条
    const h4 = await f.h.app.inject({ method: 'GET', url: `/api/v2/terminals/${item.id}/history`, headers: sessionCookie(f.viewer) });
    const hist4 = (h4.json() as { data: { items: Array<{ action: string; fromStatus: string | null; toStatus: string; deviceVersion: number; comment: string }> } }).data.items;
    expect(hist4.map((x) => x.deviceVersion)).toEqual([1, 2, 3, 4]);
    expect(hist4.map((x) => x.action)).toEqual(['create', 'update', 'status_change', 'status_change']);
    expect(hist4[1]).toMatchObject({ fromStatus: 'in_stock', toStatus: 'in_stock', comment: '调整位置' });
    expect(hist4[2]).toMatchObject({ fromStatus: 'in_stock', toStatus: 'in_use', comment: '投入使用' });
    expect(hist4[3]).toMatchObject({ fromStatus: 'in_use', toStatus: 'idle', comment: '暂时闲置' });

    // 审计/outbox 同事务
    const audits = await f.h.pool.query(`SELECT action, entity_version FROM audit_logs WHERE entity = 'terminal_device' AND entity_id = $1 ORDER BY id`, [item.id]);
    expect(audits.rows.map((r) => r.action)).toEqual(['terminal.create', 'terminal.update', 'terminal.status_change', 'terminal.status_change']);
    expect(audits.rows.map((r) => r.entity_version)).toEqual([1, 2, 3, 4]);
    const outbox = await f.h.pool.query(`SELECT event_type, entity_version FROM outbox_events WHERE entity = 'terminal_device' AND entity_id = $1 ORDER BY id`, [item.id]);
    expect(outbox.rows.map((r) => r.event_type)).toEqual(['terminal.created', 'terminal.updated', 'terminal.status_changed', 'terminal.status_changed']);
    expect(outbox.rows.map((r) => r.entity_version)).toEqual([1, 2, 3, 4]);
    const histRows = await f.h.pool.query(`SELECT device_version, action FROM terminal_devices_history WHERE terminal_device_id = $1 ORDER BY device_version`, [item.id]);
    expect(histRows.rows).toEqual([
      { device_version: 1, action: 'create' },
      { device_version: 2, action: 'update' },
      { device_version: 3, action: 'status_change' },
      { device_version: 4, action: 'status_change' },
    ]);
  });

  it('乐观锁：过期 expectedVersion 409 VERSION_CONFLICT（不写履历/审计/outbox）；并发双更新只成功一次；disposed 设备不可再状态变更', async () => {
    const item = await f.createDeviceOk(f.engineer);
    const headers = authHeaders(f.engineer);
    const first = await f.h.app.inject({ method: 'PUT', url: `/api/v2/terminals/${item.id}`, headers, payload: f.updateBody(item, { name: '第一次更新' }) });
    expect(first.statusCode, first.body).toBe(200);
    const stale = await f.h.app.inject({ method: 'PUT', url: `/api/v2/terminals/${item.id}`, headers, payload: f.updateBody(item, { name: '过期更新' }) });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VERSION_CONFLICT } });
    const cnt = await f.h.pool.query(`SELECT count(*)::int AS c FROM terminal_devices_history WHERE terminal_device_id = $1`, [item.id]);
    expect(cnt.rows[0].c).toBe(2);
    const staleStatus = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/${item.id}/status`, headers, payload: { expectedVersion: 1, status: 'in_use', comment: '过期状态' } });
    expect(staleStatus.statusCode).toBe(409);
    expect(staleStatus.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VERSION_CONFLICT } });

    const item2 = await f.createDeviceOk(f.engineer);
    const adminHeaders = authHeaders(f.admin);
    const [a, b] = await Promise.all([
      f.h.app.inject({ method: 'PUT', url: `/api/v2/terminals/${item2.id}`, headers, payload: f.updateBody(item2, { name: '并发 A' }) }),
      f.h.app.inject({ method: 'PUT', url: `/api/v2/terminals/${item2.id}`, headers: adminHeaders, payload: f.updateBody(item2, { name: '并发 B' }) }),
    ]);
    expect([a.statusCode, b.statusCode].sort((x, y) => x - y)).toEqual([200, 409]);
    const row = await f.h.pool.query('SELECT version FROM terminal_devices WHERE id = $1', [item2.id]);
    expect(row.rows[0].version).toBe(2);
    const hc = await f.h.pool.query('SELECT count(*)::int AS c FROM terminal_devices_history WHERE terminal_device_id = $1', [item2.id]);
    expect(hc.rows[0].c).toBe(2);

    // disposed 设备不可再状态变更
    const disposed = await f.createDeviceOk(f.engineer, f.createBody({ status: 'disposed' }));
    const st = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/${disposed.id}/status`, headers, payload: { expectedVersion: 1, status: 'in_stock', comment: '恢复' } });
    expect(st.statusCode).toBe(422);
    expect(st.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });
  });

  it('幂等：同 Idempotency-Key 创建重放返回首次结果（replayed=true），不重复写设备/履历/审计/outbox；同 key 不同载荷 409 IDEMPOTENCY_MISMATCH', async () => {
    const key = `it-trm-idem-${Date.now()}`;
    const body = f.createBody();
    const first = await f.createDevice(f.engineer, body, key);
    expect(first.statusCode, first.body).toBe(200);
    expect(first.headers['idempotency-replayed']).toBe('false');
    const id = (first.json() as { data: { item: { id: string } } }).data.item.id;
    const countSql = `SELECT (SELECT count(*)::int FROM terminal_devices WHERE id = $1) AS d, (SELECT count(*)::int FROM terminal_devices_history WHERE terminal_device_id = $1) AS h, (SELECT count(*)::int FROM audit_logs WHERE entity_id = $1) AS a, (SELECT count(*)::int FROM outbox_events WHERE entity_id = $1) AS o`;
    expect((await f.h.pool.query(countSql, [id])).rows[0]).toEqual({ d: 1, h: 1, a: 1, o: 1 });

    const second = await f.createDevice(f.engineer, body, key);
    expect(second.statusCode).toBe(200);
    expect(second.headers['idempotency-replayed']).toBe('true');
    expect((second.json() as { data: { item: { id: string } } }).data.item.id).toBe(id);
    expect((await f.h.pool.query(countSql, [id])).rows[0]).toEqual({ d: 1, h: 1, a: 1, o: 1 });

    const mismatch = await f.createDevice(f.engineer, { ...body, name: '不同名称' }, key);
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.IDEMPOTENCY_MISMATCH } });

    // 状态变更接口幂等重放（同 key 同载荷只写一次履历）
    const dev = await f.createDeviceOk(f.engineer);
    const skey = `it-trm-status-${Date.now()}`;
    const statusHeaders = authHeaders(f.engineer, { 'idempotency-key': skey });
    const s1 = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/${dev.id}/status`, headers: statusHeaders, payload: { expectedVersion: 1, status: 'in_use', comment: '投入' } });
    expect(s1.statusCode, s1.body).toBe(200);
    expect(s1.headers['idempotency-replayed']).toBe('false');
    const s2 = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/${dev.id}/status`, headers: statusHeaders, payload: { expectedVersion: 1, status: 'in_use', comment: '投入' } });
    expect(s2.statusCode).toBe(200);
    expect(s2.headers['idempotency-replayed']).toBe('true');
    const sc = await f.h.pool.query('SELECT count(*)::int AS c FROM terminal_devices_history WHERE terminal_device_id = $1', [dev.id]);
    expect(sc.rows[0].c).toBe(2);
  });

  it('约束与校验：asset_code 唯一 409；分类须为终端分类/不存在 422；外键不存在 422；保修早于采购 422；未知字段/金额/日期/IP/MAC 400；404/400', async () => {
    const body = f.createBody();
    const created = await f.createDevice(f.engineer, body);
    expect(created.statusCode, created.body).toBe(200);
    const createdItem = (created.json() as { data: { item: DeviceItem } }).data.item;
    const dup = await f.createDevice(f.engineer, { ...body, name: '重复编码' });
    expect(dup.statusCode).toBe(409);
    expect(dup.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.CONFLICT } });

    // 非终端台账分类（imaging 为医械分类）→ 422；不存在的分类 → 422；错误字段 field=categoryId
    const nonTerminal = await f.createDevice(f.engineer, f.createBody({ categoryId: 'imaging' }));
    expect(nonTerminal.statusCode).toBe(422);
    expect(nonTerminal.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VALIDATION_ERROR, details: { field: 'categoryId' } } });
    const badCat = await f.createDevice(f.engineer, f.createBody({ categoryId: 'no_such_cat' }));
    expect(badCat.statusCode).toBe(422);
    expect(badCat.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VALIDATION_ERROR, details: { field: 'categoryId' } } });

    // 外键不存在 422
    for (const field of ['departmentId', 'supplierId', 'responsibleStaffId']) {
      const value = field === 'departmentId' ? 'DEP-00000000000000000000' : field === 'supplierId' ? 'SUP-00000000000000000000' : 'STF-00000000000000000000';
      const res = await f.createDevice(f.engineer, f.createBody({ [field]: value }));
      expect(res.statusCode, `${field}: ${res.body}`).toBe(422);
      expect(res.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VALIDATION_ERROR } });
    }
    const badBatch = await f.createDevice(f.engineer, f.createBody({ intakeBatchId: 'TEB-00000000000000000000' }));
    expect(badBatch.statusCode).toBe(422);
    expect(badBatch.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VALIDATION_ERROR, details: { field: 'intakeBatchId' } } });

    // 保修截止早于采购日期 → PG CHECK 422
    const badWarranty = await f.createDevice(f.engineer, f.createBody({ purchasedAt: '2026-01-01', warrantyUntil: '2025-01-01' }));
    expect(badWarranty.statusCode).toBe(422);
    expect(badWarranty.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VALIDATION_ERROR } });

    // .strict() 未知字段 400；金额/日期/IP/MAC/分类格式 400；空串 IP/MAC 允许
    expect((await f.createDevice(f.engineer, f.createBody({ extra: 1 }))).statusCode).toBe(400);
    expect((await f.createDevice(f.engineer, f.createBody({ purchaseAmount: '1.234' }))).statusCode).toBe(400);
    expect((await f.createDevice(f.engineer, f.createBody({ purchasedAt: '2026/01/01' }))).statusCode).toBe(400);
    expect((await f.createDevice(f.engineer, f.createBody({ ipAddress: '999.1.1.1' }))).statusCode).toBe(400);
    expect((await f.createDevice(f.engineer, f.createBody({ ipAddress: '1.2.3' }))).statusCode).toBe(400);
    expect((await f.createDevice(f.engineer, f.createBody({ macAddress: '00-1A-2B-3C-4D-5E' }))).statusCode).toBe(400);
    expect((await f.createDevice(f.engineer, f.createBody({ assetCode: 'x' }))).statusCode).toBe(400);
    expect((await f.createDevice(f.engineer, f.createBody({ categoryId: 'Bad' }))).statusCode).toBe(400);
    expect((await f.createDevice(f.engineer, f.createBody({ deviceType: 'server' }))).statusCode).toBe(400);
    expect((await f.createDevice(f.engineer, f.createBody({ status: 'lost' }))).statusCode).toBe(400);
    const blankNet = await f.createDevice(f.engineer, f.createBody({ ipAddress: '', macAddress: '', hostname: '' }));
    expect(blankNet.statusCode, blankNet.body).toBe(200);
    expect((blankNet.json() as { data: { item: DeviceItem } }).data.item).toMatchObject({ ipAddress: '', macAddress: '', hostname: '' });

    // 404 / 400
    const missing = await f.h.app.inject({ method: 'GET', url: '/api/v2/terminals/TRM-00000000000000000000', headers: sessionCookie(f.viewer) });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.TERMINAL_NOT_FOUND } });
    const missingHist = await f.h.app.inject({ method: 'GET', url: '/api/v2/terminals/TRM-00000000000000000000/history', headers: sessionCookie(f.viewer) });
    expect(missingHist.statusCode).toBe(404);
    const badId = await f.h.app.inject({ method: 'GET', url: '/api/v2/terminals/not-an-id', headers: sessionCookie(f.viewer) });
    expect(badId.statusCode).toBe(400);
    const headers = authHeaders(f.engineer);
    const putMissing = await f.h.app.inject({ method: 'PUT', url: '/api/v2/terminals/TRM-00000000000000000000', headers, payload: f.updateBody(createdItem) });
    expect(putMissing.statusCode).toBe(404);
    expect(putMissing.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.TERMINAL_NOT_FOUND } });
    const putUnknown = await f.h.app.inject({ method: 'PUT', url: `/api/v2/terminals/${createdItem.id}`, headers, payload: { ...f.updateBody(createdItem), extra: 1 } });
    expect(putUnknown.statusCode).toBe(400);
    expect(await auditCount(f.h.pool, `entity = 'terminal_device' AND entity_id = $1`, [createdItem.id])).toBe(1);
  });

  it('权限：terminal:read 四角色可读；terminal:write 仅 admin/engineer；auditor/viewer 写 403；未登录 401', async () => {
    const anon = await f.h.app.inject({ method: 'GET', url: '/api/v2/terminals' });
    expect(anon.statusCode).toBe(401);
    const paths = ['/api/v2/terminals', '/api/v2/terminals/intake-batches', '/api/v2/terminals/changes', '/api/v2/terminals/inventories'];
    for (const token of [f.admin, f.auditor, f.engineer, f.viewer]) {
      for (const url of paths) {
        expect((await f.h.app.inject({ method: 'GET', url, headers: sessionCookie(token) })).statusCode, url).toBe(200);
      }
    }
    for (const token of [f.auditor, f.viewer]) {
      const res = await f.createDevice(token, f.createBody());
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ success: false, error: { code: 'FORBIDDEN', details: { requiredPermission: 'terminal:write' } } });
      const headers = authHeaders(token);
      const b = await f.h.app.inject({ method: 'POST', url: '/api/v2/terminals/intake-batches', headers, payload: { batchNo: `TEB-NO-${Date.now()}`, intakeDate: '2026-01-01' } });
      expect(b.statusCode).toBe(403);
      expect(b.json()).toMatchObject({ success: false, error: { details: { requiredPermission: 'terminal:write' } } });
      const c = await f.h.app.inject({ method: 'POST', url: '/api/v2/terminals/changes', headers, payload: { deviceId: 'TRM-00000000000000000000', changeType: 'repair', reason: '无权限' } });
      expect(c.statusCode).toBe(403);
      const i = await f.h.app.inject({ method: 'POST', url: '/api/v2/terminals/inventories', headers, payload: { title: '无权限盘点' } });
      expect(i.statusCode).toBe(403);
    }
    // admin 也可写
    const adm = await f.createDevice(f.admin, f.createBody());
    expect(adm.statusCode, adm.body).toBe(200);
    // SSR 页面：四角色可读列表；写页面/表单仅 admin/engineer
    for (const token of [f.admin, f.auditor, f.engineer, f.viewer]) {
      const page = await f.h.app.inject({ method: 'GET', url: '/terminals', headers: sessionCookie(token) });
      expect(page.statusCode, '/terminals').toBe(200);
    }
    const viewerNew = await f.h.app.inject({ method: 'GET', url: '/terminals/new', headers: sessionCookie(f.viewer) });
    expect(viewerNew.statusCode).toBe(403);
    const engNew = await f.h.app.inject({ method: 'GET', url: '/terminals/new', headers: sessionCookie(f.engineer) });
    expect(engNew.statusCode).toBe(200);
  });
});
