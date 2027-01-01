import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { sessionCookie, auditCount, authHeaders } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import { setupTerminalsFixture, type TerminalsFixture } from './terminals-fixture.js';

/**
 * P4 terminals 集成测试（真实 PG app 角色 + buildApp + 会话）——验收入库批次 + 变动单：
 * 1) 批次：创建（batch_no 唯一 409）→ 设备挂草稿批次 → complete 重算 item_count/total_amount（幂等重放）→ 已挂设备批次 cancel 422；
 *    空批次 cancel 成功；非 draft 批次不可挂设备；审计/outbox；
 * 2) 变动单：transfer/assign/return/repair/scrap/dispose 批准后执行设备变更并写履历 action='change'；
 *    reject/cancel 不改设备；非 pending 再操作 422；审计/outbox（变动单 + 设备变更）；列表筛选/详情/幂等/404/400。
 */

let f: TerminalsFixture;

beforeAll(async () => {
  f = await setupTerminalsFixture();
});

afterAll(async () => {
  await f.h.close();
});

describe('terminals 集成：入库批次 + 变动单', () => {
  it('批次：创建（batch_no 唯一 409）→ 设备挂草稿批次 → complete 重算 item_count/total_amount → 已挂设备批次 cancel 422；空批次 cancel 成功；非 draft 批次不可挂设备', async () => {
    const batchNo = `TEB-IT-${Date.now().toString(36)}`.toUpperCase();
    const created = await f.h.app.inject({
      method: 'POST',
      url: '/api/v2/terminals/intake-batches',
      headers: authHeaders(f.engineer),
      payload: { batchNo, supplierId: f.supId, departmentId: f.depId, intakeDate: '2026-01-15', remark: '首批入库' },
    });
    expect(created.statusCode, created.body).toBe(200);
    const batch = (created.json() as { data: { item: Record<string, unknown> } }).data.item as { id: string; batchNo: string; status: string; statusLabel: string; itemCount: number; totalAmount: string; supplierName: string; departmentName: string; intakeDate: string; version: number };
    expect(batch.id).toMatch(/^TEB-[A-Za-z0-9]{20}$/);
    expect(batch).toMatchObject({ batchNo, status: 'draft', statusLabel: '草稿', itemCount: 0, totalAmount: '0.00', supplierName: '终端测试供应商', departmentName: '终端测试科室', intakeDate: '2026-01-15', version: 1 });

    // 唯一冲突
    const dup = await f.h.app.inject({ method: 'POST', url: '/api/v2/terminals/intake-batches', headers: authHeaders(f.engineer), payload: { batchNo, intakeDate: '2026-01-16' } });
    expect(dup.statusCode).toBe(409);
    expect(dup.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.CONFLICT } });

    // 挂 2 台设备到草稿批次
    const d1 = await f.createDeviceOk(f.engineer, f.createBody({ intakeBatchId: batch.id, purchaseAmount: '1000.50' }));
    const d2 = await f.createDeviceOk(f.engineer, f.createBody({ intakeBatchId: batch.id, purchaseAmount: '2000.25' }));
    expect(d1).toMatchObject({ intakeBatchId: batch.id, intakeBatchNo: batchNo });
    expect(d2.intakeBatchId).toBe(batch.id);

    // 已挂设备批次 cancel → 422 LEDGER_INVALID_STATE
    const cancelAttached = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/intake-batches/${batch.id}/cancel`, headers: authHeaders(f.engineer), payload: { expectedVersion: 1 } });
    expect(cancelAttached.statusCode).toBe(422);
    expect(cancelAttached.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });

    // 过期版本 complete → 409
    const stale = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/intake-batches/${batch.id}/complete`, headers: authHeaders(f.engineer), payload: { expectedVersion: 99 } });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VERSION_CONFLICT } });

    // complete 重算汇总
    const ckey = `it-batch-complete-${Date.now()}`;
    const done = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/intake-batches/${batch.id}/complete`, headers: authHeaders(f.engineer, { 'idempotency-key': ckey }), payload: { expectedVersion: 1 } });
    expect(done.statusCode, done.body).toBe(200);
    expect(done.headers['idempotency-replayed']).toBe('false');
    const doneItem = (done.json() as { data: { item: { status: string; statusLabel: string; itemCount: number; totalAmount: string; version: number } } }).data.item;
    expect(doneItem).toMatchObject({ status: 'completed', statusLabel: '已完成', itemCount: 2, totalAmount: '3000.75', version: 2 });

    // 幂等重放
    const replay = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/intake-batches/${batch.id}/complete`, headers: authHeaders(f.engineer, { 'idempotency-key': ckey }), payload: { expectedVersion: 1 } });
    expect(replay.statusCode).toBe(200);
    expect(replay.headers['idempotency-replayed']).toBe('true');

    // 已完成批次不可再 complete / cancel；不可再挂设备
    const again = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/intake-batches/${batch.id}/complete`, headers: authHeaders(f.engineer), payload: { expectedVersion: 2 } });
    expect(again.statusCode).toBe(422);
    expect(again.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });
    const cancelDone = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/intake-batches/${batch.id}/cancel`, headers: authHeaders(f.engineer), payload: { expectedVersion: 2 } });
    expect(cancelDone.statusCode).toBe(422);
    const attachDone = await f.createDevice(f.engineer, f.createBody({ intakeBatchId: batch.id }));
    expect(attachDone.statusCode).toBe(422);
    expect(attachDone.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });

    // 批次列表/详情/筛选 + 审计/outbox
    const detail = await f.h.app.inject({ method: 'GET', url: `/api/v2/terminals/intake-batches/${batch.id}`, headers: sessionCookie(f.viewer) });
    expect(detail.statusCode).toBe(200);
    expect((detail.json() as { data: { item: { itemCount: number } } }).data.item.itemCount).toBe(2);
    const list = await f.h.app.inject({ method: 'GET', url: `/api/v2/terminals/intake-batches?q=${encodeURIComponent(batchNo)}&status=completed`, headers: sessionCookie(f.viewer) });
    expect(list.statusCode).toBe(200);
    expect((list.json() as { meta: { total: number } }).meta.total).toBe(1);
    const audits = await f.h.pool.query(`SELECT action FROM audit_logs WHERE entity = 'terminal_intake_batch' AND entity_id = $1 ORDER BY id`, [batch.id]);
    expect(audits.rows.map((r) => r.action)).toEqual(['terminal_batch.create', 'terminal_batch.complete']);
    const outbox = await f.h.pool.query(`SELECT event_type FROM outbox_events WHERE entity = 'terminal_intake_batch' AND entity_id = $1 ORDER BY id`, [batch.id]);
    expect(outbox.rows.map((r) => r.event_type)).toEqual(['terminal_batch.created', 'terminal_batch.completed']);

    // 空批次 cancel 成功
    const empty = await f.h.app.inject({ method: 'POST', url: '/api/v2/terminals/intake-batches', headers: authHeaders(f.engineer), payload: { batchNo: `TEB-EMPTY-${Date.now().toString(36)}`.toUpperCase(), intakeDate: '2026-02-01' } });
    expect(empty.statusCode, empty.body).toBe(200);
    const emptyId = (empty.json() as { data: { item: { id: string } } }).data.item.id;
    const cancelled = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/intake-batches/${emptyId}/cancel`, headers: authHeaders(f.engineer), payload: { expectedVersion: 1 } });
    expect(cancelled.statusCode, cancelled.body).toBe(200);
    expect((cancelled.json() as { data: { item: { status: string; version: number } } }).data.item).toMatchObject({ status: 'cancelled', version: 2 });

    // 404 / 400 / 422
    const missing = await f.h.app.inject({ method: 'GET', url: '/api/v2/terminals/intake-batches/TEB-00000000000000000000', headers: sessionCookie(f.viewer) });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.TERMINAL_BATCH_NOT_FOUND } });
    const missingComplete = await f.h.app.inject({ method: 'POST', url: '/api/v2/terminals/intake-batches/TEB-00000000000000000000/complete', headers: authHeaders(f.engineer), payload: { expectedVersion: 1 } });
    expect(missingComplete.statusCode).toBe(404);
    expect(missingComplete.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.TERMINAL_BATCH_NOT_FOUND } });
    const badBatchNo = await f.h.app.inject({ method: 'POST', url: '/api/v2/terminals/intake-batches', headers: authHeaders(f.engineer), payload: { batchNo: '', intakeDate: '2026-01-01' } });
    expect(badBatchNo.statusCode).toBe(400);
    const badSupplier = await f.h.app.inject({ method: 'POST', url: '/api/v2/terminals/intake-batches', headers: authHeaders(f.engineer), payload: { batchNo: `TEB-BAD-${Date.now().toString(36)}`, supplierId: 'SUP-00000000000000000000', intakeDate: '2026-01-01' } });
    expect(badSupplier.statusCode).toBe(422);
  });

  it('变动单：transfer/assign/return/repair/scrap/dispose 批准后执行设备变更并写履历 action=change；reject/cancel 不改设备；非 pending 再操作 422', async () => {
    const mkChange = async (token: string, payload: Record<string, unknown>, idem?: string) =>
      f.h.app.inject({ method: 'POST', url: '/api/v2/terminals/changes', headers: authHeaders(token, idem ? { 'idempotency-key': idem } : {}), payload });
    const approve = async (id: string, expectedVersion: number, token = f.engineer) =>
      f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/changes/${id}/approve`, headers: authHeaders(token), payload: { expectedVersion, comment: '同意执行' } });

    // transfer
    const dev = await f.createDeviceOk(f.engineer, f.createBody({ departmentId: f.depId, responsibleStaffId: f.staffId, status: 'in_use' }));
    const c1 = await mkChange(f.engineer, { deviceId: dev.id, changeType: 'transfer', toDepartmentId: f.dep2Id, reason: '科室调拨至目标科室' });
    expect(c1.statusCode, c1.body).toBe(200);
    const ch1 = (c1.json() as { data: { item: Record<string, unknown> } }).data.item as { id: string; status: string; statusLabel: string; changeType: string; changeTypeLabel: string; fromDepartmentId: string; fromDepartmentName: string; toDepartmentId: string; toDepartmentName: string; fromStaffId: string; requestedBy: string; version: number };
    expect(ch1.id).toMatch(/^TEC-[A-Za-z0-9]{20}$/);
    expect(ch1).toMatchObject({
      status: 'pending',
      statusLabel: '待审批',
      changeType: 'transfer',
      changeTypeLabel: '科室调拨',
      fromDepartmentId: f.depId,
      fromDepartmentName: '终端测试科室',
      toDepartmentId: f.dep2Id,
      toDepartmentName: '终端测试目标科室',
      fromStaffId: f.staffId,
      requestedBy: 'USR-T-ENG',
      version: 1,
    });
    const ap1 = await approve(ch1.id, 1);
    expect(ap1.statusCode, ap1.body).toBe(200);
    const ch1Done = (ap1.json() as { data: { item: { status: string; decidedBy: string; decidedByName: string; decidedAt: string; decisionComment: string; version: number } } }).data.item;
    expect(ch1Done).toMatchObject({ status: 'approved', decidedBy: 'USR-T-ENG', decidedByName: 'it_engineer', decisionComment: '同意执行', version: 2 });
    expect(ch1Done.decidedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    let d = await f.getDevice(dev.id);
    expect(d).toMatchObject({ departmentId: f.dep2Id, departmentName: '终端测试目标科室', responsibleStaffId: f.staffId, status: 'in_use', version: 2 });

    // 非 pending 再批准/驳回/取消 422
    const reApprove = await approve(ch1.id, 2);
    expect(reApprove.statusCode).toBe(422);
    expect(reApprove.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });
    const reReject = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/changes/${ch1.id}/reject`, headers: authHeaders(f.engineer), payload: { expectedVersion: 2, comment: '驳回' } });
    expect(reReject.statusCode).toBe(422);
    const reCancel = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/changes/${ch1.id}/cancel`, headers: authHeaders(f.engineer), payload: { expectedVersion: 2, comment: '取消' } });
    expect(reCancel.statusCode).toBe(422);

    // assign
    const c2 = await mkChange(f.engineer, { deviceId: dev.id, changeType: 'assign', toStaffId: f.staff2Id, reason: '指派新责任人' });
    expect(c2.statusCode, c2.body).toBe(200);
    const ch2 = (c2.json() as { data: { item: { id: string; fromStaffId: string; toStaffId: string; toStaffName: string } } }).data.item;
    expect(ch2).toMatchObject({ fromStaffId: f.staffId, toStaffId: f.staff2Id, toStaffName: '终端新责任人' });
    expect((await approve(ch2.id, 1)).statusCode).toBe(200);
    d = await f.getDevice(dev.id);
    expect(d).toMatchObject({ responsibleStaffId: f.staff2Id, responsibleStaffName: '终端新责任人', departmentId: f.dep2Id, status: 'in_use', version: 3 });

    // return：清空 department/responsible_staff
    const c3 = await mkChange(f.engineer, { deviceId: dev.id, changeType: 'return', reason: '退还仓库' });
    const ch3 = (c3.json() as { data: { item: { id: string } } }).data.item;
    expect((await approve(ch3.id, 1)).statusCode).toBe(200);
    d = await f.getDevice(dev.id);
    expect(d).toMatchObject({ departmentId: null, responsibleStaffId: null, status: 'in_use', version: 4 });

    // repair → under_repair
    const c4 = await mkChange(f.engineer, { deviceId: dev.id, changeType: 'repair', reason: '送修' });
    const ch4 = (c4.json() as { data: { item: { id: string } } }).data.item;
    expect((await approve(ch4.id, 1)).statusCode).toBe(200);
    d = await f.getDevice(dev.id);
    expect(d).toMatchObject({ status: 'under_repair', statusLabel: '维修中', version: 5 });

    // scrap → retired
    const c5 = await mkChange(f.engineer, { deviceId: dev.id, changeType: 'scrap', reason: '报废' });
    const ch5 = (c5.json() as { data: { item: { id: string } } }).data.item;
    expect((await approve(ch5.id, 1)).statusCode).toBe(200);
    d = await f.getDevice(dev.id);
    expect(d).toMatchObject({ status: 'retired', statusLabel: '已报废', version: 6 });

    // dispose → disposed（之后不可再发起变动单/状态变更）
    const c6 = await mkChange(f.engineer, { deviceId: dev.id, changeType: 'dispose', reason: '处置' });
    const ch6 = (c6.json() as { data: { item: { id: string } } }).data.item;
    expect((await approve(ch6.id, 1)).statusCode).toBe(200);
    d = await f.getDevice(dev.id);
    expect(d).toMatchObject({ status: 'disposed', statusLabel: '已处置', version: 7 });
    const afterDispose = await mkChange(f.engineer, { deviceId: dev.id, changeType: 'repair', reason: '不应允许' });
    expect(afterDispose.statusCode).toBe(422);
    expect(afterDispose.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });

    // 设备履历：create + 6 条 change，每版本一条
    const hist = await f.h.app.inject({ method: 'GET', url: `/api/v2/terminals/${dev.id}/history`, headers: sessionCookie(f.viewer) });
    const items = (hist.json() as { data: { items: Array<{ action: string; fromStatus: string | null; toStatus: string; deviceVersion: number; comment: string }> } }).data.items;
    expect(items.map((x) => x.deviceVersion)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(items.map((x) => x.action)).toEqual(['create', 'change', 'change', 'change', 'change', 'change', 'change']);
    expect(items[1]).toMatchObject({ fromStatus: 'in_use', toStatus: 'in_use', comment: '同意执行' });
    expect(items[4]).toMatchObject({ fromStatus: 'in_use', toStatus: 'under_repair' });
    expect(items[5]).toMatchObject({ fromStatus: 'under_repair', toStatus: 'retired' });
    expect(items[6]).toMatchObject({ fromStatus: 'retired', toStatus: 'disposed' });

    // 审计/outbox（变动单 + 设备变更）
    const chAudits = await f.h.pool.query(`SELECT action FROM audit_logs WHERE entity = 'terminal_change' AND action = 'terminal_change.approve' AND entity_id = ANY($1::text[]) ORDER BY id`, [[ch1.id, ch2.id, ch3.id, ch4.id, ch5.id, ch6.id]]);
    expect(chAudits.rows.map((r) => r.action)).toEqual(Array(6).fill('terminal_change.approve'));
    const devAudits = await f.h.pool.query(`SELECT action FROM audit_logs WHERE entity = 'terminal_device' AND entity_id = $1 ORDER BY id`, [dev.id]);
    expect(devAudits.rows.map((r) => r.action)).toEqual(['terminal.create', 'terminal.change.transfer', 'terminal.change.assign', 'terminal.change.return', 'terminal.change.repair', 'terminal.change.scrap', 'terminal.change.dispose']);
    const devOutbox = await f.h.pool.query(`SELECT event_type FROM outbox_events WHERE entity = 'terminal_device' AND entity_id = $1 ORDER BY id`, [dev.id]);
    expect(devOutbox.rows.map((r) => r.event_type)).toEqual(['terminal.created', 'terminal.changed', 'terminal.changed', 'terminal.changed', 'terminal.changed', 'terminal.changed', 'terminal.changed']);

    // reject / cancel 不改设备
    const dev2 = await f.createDeviceOk(f.engineer, f.createBody({ status: 'in_use' }));
    const r1 = await mkChange(f.engineer, { deviceId: dev2.id, changeType: 'repair', reason: '待驳回' });
    const rId = (r1.json() as { data: { item: { id: string } } }).data.item.id;
    const rejected = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/changes/${rId}/reject`, headers: authHeaders(f.engineer), payload: { expectedVersion: 1, comment: '材料不足' } });
    expect(rejected.statusCode, rejected.body).toBe(200);
    expect((rejected.json() as { data: { item: { status: string; statusLabel: string; decidedBy: string; decisionComment: string } } }).data.item).toMatchObject({ status: 'rejected', statusLabel: '已驳回', decidedBy: 'USR-T-ENG', decisionComment: '材料不足' });
    const c1x = await mkChange(f.engineer, { deviceId: dev2.id, changeType: 'scrap', reason: '待取消' });
    const cId = (c1x.json() as { data: { item: { id: string } } }).data.item.id;
    const cancelled = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/changes/${cId}/cancel`, headers: authHeaders(f.engineer), payload: { expectedVersion: 1, comment: '申请人撤回' } });
    expect(cancelled.statusCode, cancelled.body).toBe(200);
    expect((cancelled.json() as { data: { item: { status: string; statusLabel: string; decidedBy: string | null; decisionComment: string } } }).data.item).toMatchObject({ status: 'cancelled', statusLabel: '已取消', decidedBy: null, decisionComment: '申请人撤回' });
    const d2 = await f.getDevice(dev2.id);
    expect(d2).toMatchObject({ status: 'in_use', version: 1 });
    const d2hist = await f.h.pool.query('SELECT count(*)::int AS c FROM terminal_devices_history WHERE terminal_device_id = $1', [dev2.id]);
    expect(d2hist.rows[0].c).toBe(1);

    // 列表筛选 + 详情 + 幂等（create 重放）+ 404/400
    const list = await f.h.app.inject({ method: 'GET', url: `/api/v2/terminals/changes?deviceId=${dev.id}&changeType=transfer&status=approved`, headers: sessionCookie(f.viewer) });
    expect(list.statusCode).toBe(200);
    expect((list.json() as { meta: { total: number } }).meta.total).toBe(1);
    const detail = await f.h.app.inject({ method: 'GET', url: `/api/v2/terminals/changes/${ch1.id}`, headers: sessionCookie(f.viewer) });
    expect(detail.statusCode).toBe(200);
    expect((detail.json() as { data: { item: { id: string } } }).data.item.id).toBe(ch1.id);
    const missing = await f.h.app.inject({ method: 'GET', url: '/api/v2/terminals/changes/TEC-00000000000000000000', headers: sessionCookie(f.viewer) });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.TERMINAL_CHANGE_NOT_FOUND } });
    const missingApprove = await f.h.app.inject({ method: 'POST', url: '/api/v2/terminals/changes/TEC-00000000000000000000/approve', headers: authHeaders(f.engineer), payload: { expectedVersion: 1 } });
    expect(missingApprove.statusCode).toBe(404);
    const badDevice = await mkChange(f.engineer, { deviceId: 'TRM-00000000000000000000', changeType: 'repair', reason: '设备不存在' });
    expect(badDevice.statusCode).toBe(404);
    expect(badDevice.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.TERMINAL_NOT_FOUND } });
    const badType = await mkChange(f.engineer, { deviceId: dev2.id, changeType: 'lost', reason: '非法类型' });
    expect(badType.statusCode).toBe(400);
    const noReason = await mkChange(f.engineer, { deviceId: dev2.id, changeType: 'repair', reason: '' });
    expect(noReason.statusCode).toBe(400);
    const missingToDept = await mkChange(f.engineer, { deviceId: dev2.id, changeType: 'transfer', reason: '未指定目标科室' });
    expect(missingToDept.statusCode, missingToDept.body).toBe(200);
    const mtdId = (missingToDept.json() as { data: { item: { id: string } } }).data.item.id;
    const apprNoDept = await approve(mtdId, 1);
    expect(apprNoDept.statusCode).toBe(422);
    expect(apprNoDept.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });

    // 幂等：同 key 创建变动单重放
    const ikey = `it-change-idem-${Date.now()}`;
    const idemBody = { deviceId: dev2.id, changeType: 'return', reason: '幂等测试' };
    const i1 = await mkChange(f.engineer, idemBody, ikey);
    expect(i1.statusCode, i1.body).toBe(200);
    const i1Id = (i1.json() as { data: { item: { id: string } } }).data.item.id;
    const i2 = await mkChange(f.engineer, idemBody, ikey);
    expect(i2.statusCode).toBe(200);
    expect(i2.headers['idempotency-replayed']).toBe('true');
    expect((i2.json() as { data: { item: { id: string } } }).data.item.id).toBe(i1Id);
    expect(await auditCount(f.h.pool, `entity = 'terminal_change' AND entity_id = $1`, [i1Id])).toBe(1);
  });
});
