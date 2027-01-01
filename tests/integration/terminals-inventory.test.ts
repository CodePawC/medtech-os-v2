import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { sessionCookie, auditCount, outboxCount, authHeaders } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import { setupTerminalsFixture, type TerminalsFixture } from './terminals-fixture.js';

/**
 * P4 terminals 集成测试（真实 PG app 角色 + buildApp + 会话）——盘点单：
 * create（draft，department 空=全部未处置设备）→ start 生成明细（仅未处置设备，expected_department_id=设备当前科室，result=pending，已有明细跳过）
 * → 登记明细（仅 in_progress）→ complete（写 completed_by/completed_at）→ completed 不可取消；draft/in_progress 可取消；
 * 审计/outbox terminal_inventory.*；幂等 start 重放；列表筛选/404/400/422。
 */

let f: TerminalsFixture;

beforeAll(async () => {
  f = await setupTerminalsFixture();
});

afterAll(async () => {
  await f.h.close();
});

describe('terminals 集成：盘点单', () => {
  it('盘点单：create → start 生成明细（仅未处置设备，department 过滤）→ 登记明细（仅 in_progress）→ complete（写 completed_by/at）→ completed 不可取消；draft/in_progress 可取消', async () => {
    // 独立科室隔离盘点范围（避免受其他用例设备影响）
    const suffix = Date.now().toString(36).toUpperCase();
    const invDep = await f.h.app.inject({ method: 'POST', url: '/api/v2/master-data/departments', headers: authHeaders(f.admin), payload: { code: `TIV${suffix}`, name: '终端盘点科室' } });
    const invDepId = (invDep.json() as { data: { item: { id: string } } }).data.item.id;
    const dA = await f.createDeviceOk(f.engineer, f.createBody({ departmentId: invDepId, status: 'in_use' }));
    const dB = await f.createDeviceOk(f.engineer, f.createBody({ departmentId: invDepId, status: 'in_stock' }));
    await f.createDeviceOk(f.engineer, f.createBody({ departmentId: invDepId, status: 'retired' }));
    await f.createDeviceOk(f.engineer, f.createBody({ departmentId: invDepId, status: 'disposed' }));

    // create（draft）
    const created = await f.h.app.inject({
      method: 'POST',
      url: '/api/v2/terminals/inventories',
      headers: authHeaders(f.engineer),
      payload: { title: '2027Q1 终端盘点', departmentId: invDepId, remark: '季度盘点' },
    });
    expect(created.statusCode, created.body).toBe(200);
    const inv = (created.json() as { data: { item: Record<string, unknown> } }).data.item as { id: string; title: string; departmentId: string; departmentName: string; status: string; statusLabel: string; itemTotal: number; itemChecked: number; version: number };
    expect(inv.id).toMatch(/^TEI-[A-Za-z0-9]{20}$/);
    expect(inv).toMatchObject({ title: '2027Q1 终端盘点', departmentId: invDepId, departmentName: '终端盘点科室', status: 'draft', statusLabel: '草稿', itemTotal: 0, itemChecked: 0, version: 1 });

    // draft 状态不可 complete
    const completeDraft = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/inventories/${inv.id}/complete`, headers: authHeaders(f.engineer), payload: { expectedVersion: 1 } });
    expect(completeDraft.statusCode).toBe(422);
    expect(completeDraft.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });

    // start：生成明细（未处置设备 2 台；retired/disposed 不入）
    const start = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/inventories/${inv.id}/start`, headers: authHeaders(f.engineer), payload: { expectedVersion: 1 } });
    expect(start.statusCode, start.body).toBe(200);
    expect((start.json() as { data: { item: { status: string; statusLabel: string; version: number } } }).data.item).toMatchObject({ status: 'in_progress', statusLabel: '盘点中', version: 2 });
    // 非 draft 再 start 422
    const reStart = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/inventories/${inv.id}/start`, headers: authHeaders(f.engineer), payload: { expectedVersion: 2 } });
    expect(reStart.statusCode).toBe(422);

    // 详情含 2 条明细，expected_department_id=设备当前科室，result=pending
    const detail = await f.h.app.inject({ method: 'GET', url: `/api/v2/terminals/inventories/${inv.id}`, headers: sessionCookie(f.viewer) });
    expect(detail.statusCode, detail.body).toBe(200);
    const invDetail = (detail.json() as { data: { item: { itemTotal: number; itemChecked: number; items: Array<{ id: number; deviceId: string; deviceAssetCode: string; deviceName: string; deviceTypeLabel: string; expectedDepartmentId: string; expectedDepartmentName: string; result: string; resultLabel: string; actualLocation: string; checkedBy: string | null }> } } }).data.item;
    expect(invDetail.itemTotal).toBe(2);
    expect(invDetail.itemChecked).toBe(0);
    expect(invDetail.items).toHaveLength(2);
    expect(invDetail.items.map((x) => x.deviceId).sort()).toEqual([dA.id, dB.id].sort());
    for (const it of invDetail.items) {
      expect(it).toMatchObject({ expectedDepartmentId: invDepId, expectedDepartmentName: '终端盘点科室', result: 'pending', resultLabel: '待盘点', actualLocation: '', checkedBy: null });
      expect(it.deviceTypeLabel).toBe('台式电脑');
      expect(it.id).toBeGreaterThan(0);
    }
    const itemA = invDetail.items.find((x) => x.deviceId === dA.id)!;
    const itemB = invDetail.items.find((x) => x.deviceId === dB.id)!;

    // 登记明细：matched（带实际位置）
    const upd1 = await f.h.app.inject({ method: 'PUT', url: `/api/v2/terminals/inventories/${inv.id}/items/${itemA.id}`, headers: authHeaders(f.engineer), payload: { result: 'matched', actualLocation: '盘点科室 1 室', remark: '在位' } });
    expect(upd1.statusCode, upd1.body).toBe(200);
    const upd1Item = (upd1.json() as { data: { item: { version: number; itemChecked: number; itemMatched: number; items: Array<{ id: number; result: string; resultLabel: string; actualLocation: string; checkedBy: string; checkedByName: string; checkedAt: string; remark: string }> } } }).data.item;
    expect(upd1Item).toMatchObject({ version: 3, itemChecked: 1, itemMatched: 1 });
    const rowA = upd1Item.items.find((x) => x.id === itemA.id)!;
    expect(rowA).toMatchObject({ result: 'matched', resultLabel: '账实相符', actualLocation: '盘点科室 1 室', checkedBy: 'USR-T-ENG', checkedByName: 'it_engineer', remark: '在位' });
    expect(rowA.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);

    // 登记明细：missing（第 2 条）
    const upd2 = await f.h.app.inject({ method: 'PUT', url: `/api/v2/terminals/inventories/${inv.id}/items/${itemB.id}`, headers: authHeaders(f.engineer), payload: { result: 'missing', remark: '未找到' } });
    expect(upd2.statusCode, upd2.body).toBe(200);
    const upd2Item = (upd2.json() as { data: { item: { version: number; itemChecked: number; itemMissing: number } } }).data.item;
    expect(upd2Item).toMatchObject({ version: 4, itemChecked: 2, itemMissing: 1 });

    // 明细不存在 → 404；非法 result → 400
    const badItem = await f.h.app.inject({ method: 'PUT', url: `/api/v2/terminals/inventories/${inv.id}/items/999999999`, headers: authHeaders(f.engineer), payload: { result: 'matched' } });
    expect(badItem.statusCode).toBe(404);
    expect(badItem.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.TERMINAL_INVENTORY_NOT_FOUND } });
    const badResult = await f.h.app.inject({ method: 'PUT', url: `/api/v2/terminals/inventories/${inv.id}/items/${itemA.id}`, headers: authHeaders(f.engineer), payload: { result: 'ok' } });
    expect(badResult.statusCode).toBe(400);
    const badItemId = await f.h.app.inject({ method: 'PUT', url: `/api/v2/terminals/inventories/${inv.id}/items/abc`, headers: authHeaders(f.engineer), payload: { result: 'matched' } });
    expect(badItemId.statusCode).toBe(400);

    // complete：completed_by/completed_at 写入
    const complete = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/inventories/${inv.id}/complete`, headers: authHeaders(f.engineer), payload: { expectedVersion: 4 } });
    expect(complete.statusCode, complete.body).toBe(200);
    const done = (complete.json() as { data: { item: { status: string; statusLabel: string; completedBy: string; completedByName: string; completedAt: string; itemChecked: number; itemMatched: number; itemMissing: number; version: number } } }).data.item;
    expect(done).toMatchObject({ status: 'completed', statusLabel: '已完成', completedBy: 'USR-T-ENG', completedByName: 'it_engineer', itemChecked: 2, itemMatched: 1, itemMissing: 1, version: 5 });
    expect(done.completedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);

    // completed 后不可再登记/完成/取消
    const updDone = await f.h.app.inject({ method: 'PUT', url: `/api/v2/terminals/inventories/${inv.id}/items/${itemA.id}`, headers: authHeaders(f.engineer), payload: { result: 'mismatch' } });
    expect(updDone.statusCode).toBe(422);
    expect(updDone.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });
    const completeAgain = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/inventories/${inv.id}/complete`, headers: authHeaders(f.engineer), payload: { expectedVersion: 5 } });
    expect(completeAgain.statusCode).toBe(422);
    const cancelDone = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/inventories/${inv.id}/cancel`, headers: authHeaders(f.engineer), payload: { expectedVersion: 5 } });
    expect(cancelDone.statusCode).toBe(422);
    expect(cancelDone.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });

    // 审计/outbox
    const audits = await f.h.pool.query(`SELECT action FROM audit_logs WHERE entity = 'terminal_inventory' AND entity_id = $1 ORDER BY id`, [inv.id]);
    expect(audits.rows.map((r) => r.action)).toEqual([
      'terminal_inventory.create',
      'terminal_inventory.start',
      'terminal_inventory.update_item',
      'terminal_inventory.update_item',
      'terminal_inventory.complete',
    ]);
    const outbox = await f.h.pool.query(`SELECT event_type FROM outbox_events WHERE entity = 'terminal_inventory' AND entity_id = $1 ORDER BY id`, [inv.id]);
    expect(outbox.rows.map((r) => r.event_type)).toEqual([
      'terminal_inventory.created',
      'terminal_inventory.started',
      'terminal_inventory.item_updated',
      'terminal_inventory.item_updated',
      'terminal_inventory.completed',
    ]);

    // draft 可直接 cancel；in_progress 可 cancel
    const inv2 = await f.h.app.inject({ method: 'POST', url: '/api/v2/terminals/inventories', headers: authHeaders(f.engineer), payload: { title: '草稿盘点', departmentId: invDepId } });
    const inv2Id = (inv2.json() as { data: { item: { id: string } } }).data.item.id;
    const cancelDraft = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/inventories/${inv2Id}/cancel`, headers: authHeaders(f.engineer), payload: { expectedVersion: 1 } });
    expect(cancelDraft.statusCode, cancelDraft.body).toBe(200);
    expect((cancelDraft.json() as { data: { item: { status: string; version: number } } }).data.item).toMatchObject({ status: 'cancelled', version: 2 });

    const inv3 = await f.h.app.inject({ method: 'POST', url: '/api/v2/terminals/inventories', headers: authHeaders(f.engineer), payload: { title: '进行中盘点', departmentId: invDepId } });
    const inv3Id = (inv3.json() as { data: { item: { id: string } } }).data.item.id;
    expect((await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/inventories/${inv3Id}/start`, headers: authHeaders(f.engineer), payload: { expectedVersion: 1 } })).statusCode).toBe(200);
    const cancelProgress = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/inventories/${inv3Id}/cancel`, headers: authHeaders(f.engineer), payload: { expectedVersion: 2 } });
    expect(cancelProgress.statusCode, cancelProgress.body).toBe(200);
    expect((cancelProgress.json() as { data: { item: { status: string } } }).data.item.status).toBe('cancelled');

    // 全量盘点（departmentId 空）：start 后明细包含未处置设备（至少包含本用例 dA/dB；retired/disposed 不入）
    const invAll = await f.h.app.inject({ method: 'POST', url: '/api/v2/terminals/inventories', headers: authHeaders(f.engineer), payload: { title: '全部终端盘点' } });
    expect(invAll.statusCode, invAll.body).toBe(200);
    const invAllItem = (invAll.json() as { data: { item: { id: string; departmentId: string | null } } }).data.item;
    expect(invAllItem.departmentId).toBeNull();
    const startAll = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/inventories/${invAllItem.id}/start`, headers: authHeaders(f.engineer), payload: { expectedVersion: 1 } });
    expect(startAll.statusCode, startAll.body).toBe(200);
    const allDetail = await f.h.app.inject({ method: 'GET', url: `/api/v2/terminals/inventories/${invAllItem.id}`, headers: sessionCookie(f.viewer) });
    const allItems = (allDetail.json() as { data: { item: { items: Array<{ deviceId: string }> } } }).data.item.items;
    const allIds = allItems.map((x) => x.deviceId);
    expect(allIds).toEqual(expect.arrayContaining([dA.id, dB.id]));
    const disposedCount = await f.h.pool.query(`SELECT count(*)::int AS c FROM terminal_inventory_items it JOIN terminal_devices t ON t.id = it.device_id WHERE it.inventory_id = $1 AND t.status IN ('retired', 'disposed')`, [invAllItem.id]);
    expect(disposedCount.rows[0].c).toBe(0);

    // 幂等：start 重放（同 key）
    const inv4 = await f.h.app.inject({ method: 'POST', url: '/api/v2/terminals/inventories', headers: authHeaders(f.engineer), payload: { title: '幂等盘点', departmentId: invDepId } });
    const inv4Id = (inv4.json() as { data: { item: { id: string } } }).data.item.id;
    const skey = `it-inv-start-${Date.now()}`;
    const st1 = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/inventories/${inv4Id}/start`, headers: authHeaders(f.engineer, { 'idempotency-key': skey }), payload: { expectedVersion: 1 } });
    expect(st1.statusCode, st1.body).toBe(200);
    const st2 = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/inventories/${inv4Id}/start`, headers: authHeaders(f.engineer, { 'idempotency-key': skey }), payload: { expectedVersion: 1 } });
    expect(st2.statusCode).toBe(200);
    expect(st2.headers['idempotency-replayed']).toBe('true');
    const stAudit = await auditCount(f.h.pool, `entity = 'terminal_inventory' AND entity_id = $1 AND action = 'terminal_inventory.start'`, [inv4Id]);
    expect(stAudit).toBe(1);
    const stOutbox = await outboxCount(f.h.pool, `entity = 'terminal_inventory' AND entity_id = $1 AND event_type = 'terminal_inventory.started'`, [inv4Id]);
    expect(stOutbox).toBe(1);

    // 列表筛选 + 404/400/422
    const list = await f.h.app.inject({ method: 'GET', url: `/api/v2/terminals/inventories?departmentId=${invDepId}&status=completed&q=${encodeURIComponent('2027Q1')}`, headers: sessionCookie(f.viewer) });
    expect(list.statusCode).toBe(200);
    expect((list.json() as { meta: { total: number } }).meta.total).toBe(1);
    const missing = await f.h.app.inject({ method: 'GET', url: '/api/v2/terminals/inventories/TEI-00000000000000000000', headers: sessionCookie(f.viewer) });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.TERMINAL_INVENTORY_NOT_FOUND } });
    const missingStart = await f.h.app.inject({ method: 'POST', url: '/api/v2/terminals/inventories/TEI-00000000000000000000/start', headers: authHeaders(f.engineer), payload: { expectedVersion: 1 } });
    expect(missingStart.statusCode).toBe(404);
    const badTitle = await f.h.app.inject({ method: 'POST', url: '/api/v2/terminals/inventories', headers: authHeaders(f.engineer), payload: { title: '' } });
    expect(badTitle.statusCode).toBe(400);
    const badDept = await f.h.app.inject({ method: 'POST', url: '/api/v2/terminals/inventories', headers: authHeaders(f.engineer), payload: { title: '坏科室', departmentId: 'DEP-00000000000000000000' } });
    expect(badDept.statusCode).toBe(422);
  });
});
