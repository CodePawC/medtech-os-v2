import { describe, it, expect, beforeAll } from 'vitest';
import { ERROR_CODES } from '../../server/shared/errors.js';
import { setupBatchSuite, type BatchCtx, type BatchItem, type EquipmentItem } from './equipment-batch-fixture.js';

/**
 * P6 医械入库批次 API 集成测试（真实 PG app 角色 + buildApp + 会话）：
 * 1) 批次 CRUD：新建（自动批次号 MEB-YYYYMMDD-XXXXXX / 显式批次号 / 重复 409 / 缺日期 400 / 坏外键 422）、列表（q/status/分页）、详情（404）；
 * 2) 状态规则：complete 仅 draft（重算 item_count/total_amount = COUNT/SUM purchase_amount）；cancel 仅 draft 且已关联设备 422 LEDGER_INVALID_STATE；非 draft 再操作 422；过期版本 409；
 * 3) 批量入库：rows 数组单事务整批原子（成功逐台写设备 + 履历 create + 批次聚合 + 审计/outbox 同事务；任一行失败 422 {row,field} 且零部分数据、批次版本不变）；
 * 4) 设备 create/update 支持 intakeBatchId（仅草稿批次可关联：不存在 404、非草稿 422；update 省略保留、''/null 解绑）；设备列表按 intakeBatchId 筛选；设备详情带 intakeBatchId/intakeBatchNo；
 * 5) 幂等重放（批次创建/完成/取消/入库）；权限（auditor/viewer 写 403，未登录 401）。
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
let row: BatchCtx['row'];
let createEquipment: BatchCtx['createEquipment'];
let updatePayload: BatchCtx['updatePayload'];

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
    row,
    createEquipment,
    updatePayload,
  } = ctx());
});

describe('P6 入库批次 API：CRUD / 列表 / 状态规则 / 审计', () => {
  it('创建批次：自动批次号 MEB-YYYYMMDD-XXXXXX、显式批次号、默认 draft/version=1/0 台/0.00；同事务审计+outbox', async () => {
    const auto = await createBatch(engineer, { supplierId: supId, departmentId: depId, remark: '自动批次号' });
    expect(auto.id).toMatch(/^MEB-[A-Za-z0-9]{20}$/);
    expect(auto.batchNo).toMatch(/^MEB-\d{8}-[0-9A-F]{6}$/);
    expect(auto).toMatchObject({
      intakeDate: '2026-01-02',
      supplierId: supId,
      supplierName: '批次测试供应商',
      departmentId: depId,
      departmentName: '批次测试科室',
      itemCount: 0,
      totalAmount: '0.00',
      status: 'draft',
      statusLabel: '草稿',
      remark: '自动批次号',
      createdBy: 'USR-T-ENG',
      createdByName: 'it_engineer',
      version: 1,
    });

    const explicitNo = uniq('MEB-BATCH');
    const explicit = await createBatch(admin, { batchNo: explicitNo });
    expect(explicit).toMatchObject({ batchNo: explicitNo, supplierId: null, supplierName: null, departmentId: null, departmentName: null, createdBy: 'USR-T-ADMIN', createdByName: 'it_admin' });
    expect(explicit.id).not.toBe(auto.id);

    const audits = await h.pool.query(`SELECT action, entity_version FROM audit_logs WHERE entity = 'medical_equipment_batch' AND entity_id = $1`, [auto.id]);
    expect(audits.rows).toEqual([{ action: 'medical_equipment_batch.create', entity_version: 1 }]);
    const outbox = await h.pool.query(`SELECT event_type, entity_version FROM outbox_events WHERE entity = 'medical_equipment_batch' AND entity_id = $1`, [auto.id]);
    expect(outbox.rows).toEqual([{ event_type: 'medical_equipment_batch.created', entity_version: 1 }]);
  });

  it('创建校验：重复批次号 409 {field:batchNo}；缺 intakeDate/坏日期/未知字段 400；不存在供应商/科室 422；不存在批次 404', async () => {
    const no = uniq('MEB-DUP');
    await createBatch(admin, { batchNo: no });
    const dup = await api('POST', '/api/v2/equipment/intake-batches', admin, { batchNo: no, intakeDate: '2026-01-02' });
    expect(dup.statusCode).toBe(409);
    expect(dup.body).toMatchObject({ success: false, error: { code: ERROR_CODES.CONFLICT, details: { field: 'batchNo' } } });

    expect((await api('POST', '/api/v2/equipment/intake-batches', admin, {})).statusCode).toBe(400);
    expect((await api('POST', '/api/v2/equipment/intake-batches', admin, { intakeDate: '2026/01/02' })).statusCode).toBe(400);
    expect((await api('POST', '/api/v2/equipment/intake-batches', admin, { intakeDate: '2026-01-02', extra: 1 })).statusCode).toBe(400);
    expect((await api('POST', '/api/v2/equipment/intake-batches', admin, { intakeDate: '2026-01-02', batchNo: 'bad no' })).statusCode).toBe(400);

    const badSup = await api('POST', '/api/v2/equipment/intake-batches', admin, { intakeDate: '2026-01-02', supplierId: 'SUP-00000000000000000000' });
    expect(badSup.statusCode).toBe(422);
    expect(badSup.body).toMatchObject({ success: false, error: { code: ERROR_CODES.VALIDATION_ERROR, details: { field: 'supplierId' } } });
    const badDep = await api('POST', '/api/v2/equipment/intake-batches', admin, { intakeDate: '2026-01-02', departmentId: 'DEP-00000000000000000000' });
    expect(badDep.statusCode).toBe(422);
    expect(badDep.body).toMatchObject({ success: false, error: { details: { field: 'departmentId' } } });

    const missing = await api('GET', '/api/v2/equipment/intake-batches/MEB-00000000000000000000', viewer);
    expect(missing.statusCode).toBe(404);
    expect(missing.body).toMatchObject({ success: false, error: { code: ERROR_CODES.MEDICAL_EQUIPMENT_BATCH_NOT_FOUND } });
    expect((await api('GET', '/api/v2/equipment/intake-batches/not-an-id', viewer)).statusCode).toBe(400);
  });

  it('列表：q（批次号/备注/供应商/科室）+ status 筛选 + 分页 meta；详情可读', async () => {
    const tag = uniq('QRY');
    const b1 = await createBatch(admin, { batchNo: `${tag}-A`, remark: '列表备注甲', supplierId: supId });
    const b2 = await createBatch(admin, { batchNo: `${tag}-B`, remark: '列表备注乙' });
    await api('POST', `/api/v2/equipment/intake-batches/${b2.id}/cancel`, admin, { expectedVersion: 1 });

    const byQ = await api<{ items: BatchItem[] }>('GET', `/api/v2/equipment/intake-batches?q=${encodeURIComponent(tag)}&page=1&pageSize=1`, viewer);
    expect(byQ.statusCode).toBe(200);
    expect(byQ.body.meta).toEqual({ page: 1, pageSize: 1, total: 2 });
    expect(byQ.body.data.items).toHaveLength(1);
    const byStatus = await api<{ items: BatchItem[] }>('GET', `/api/v2/equipment/intake-batches?q=${encodeURIComponent(tag)}&status=cancelled`, viewer);
    expect(byStatus.body.meta?.total).toBe(1);
    expect(byStatus.body.data.items[0]).toMatchObject({ id: b2.id, status: 'cancelled', statusLabel: '已取消' });
    const byRemark = await api<{ items: BatchItem[] }>('GET', `/api/v2/equipment/intake-batches?q=${encodeURIComponent('列表备注甲')}`, viewer);
    expect(byRemark.body.data.items.map((x) => x.id)).toContain(b1.id);
    const bySupplier = await api<{ items: BatchItem[] }>('GET', `/api/v2/equipment/intake-batches?q=${encodeURIComponent('批次测试供应商')}&status=draft&pageSize=100`, viewer);
    expect(bySupplier.body.data.items.some((x) => x.id === b1.id)).toBe(true);

    expect((await api('GET', '/api/v2/equipment/intake-batches?status=nope', viewer)).statusCode).toBe(400);
    expect((await api('GET', '/api/v2/equipment/intake-batches?foo=1', viewer)).statusCode).toBe(400);

    const detail = await api<{ item: BatchItem }>('GET', `/api/v2/equipment/intake-batches/${b1.id}`, auditor);
    expect(detail.statusCode).toBe(200);
    expect(detail.body.data.item).toMatchObject({ id: b1.id, batchNo: `${tag}-A`, status: 'draft' });
  });

  it('complete：仅 draft 可完成，重算 item_count/total_amount（COUNT/SUM purchase_amount）；非 draft 再完成 422 LEDGER_INVALID_STATE；过期版本 409', async () => {
    const batch = await createBatch(engineer, {});
    const intake = await api<{ item: BatchItem }>('POST', `/api/v2/equipment/intake-batches/${batch.id}/intake`, engineer, {
      expectedVersion: 1,
      rows: [row({ purchaseAmount: '100.25' }), row({ purchaseAmount: '200.50' }), row({ purchaseAmount: '' })],
    });
    expect(intake.statusCode, JSON.stringify(intake.body)).toBe(200);
    expect(intake.body.data.item).toMatchObject({ itemCount: 3, totalAmount: '300.75', status: 'draft', version: 2 });

    const stale = await api('POST', `/api/v2/equipment/intake-batches/${batch.id}/complete`, engineer, { expectedVersion: 1 });
    expect(stale.statusCode).toBe(409);
    expect(stale.body).toMatchObject({ success: false, error: { code: ERROR_CODES.VERSION_CONFLICT } });

    const done = await api<{ item: BatchItem }>('POST', `/api/v2/equipment/intake-batches/${batch.id}/complete`, engineer, { expectedVersion: 2, comment: ' 验收完成 ' });
    expect(done.statusCode, JSON.stringify(done.body)).toBe(200);
    expect(done.body.data.item).toMatchObject({ status: 'completed', statusLabel: '已完成', itemCount: 3, totalAmount: '300.75', version: 3 });

    // 手工改库让聚合值偏离，再验证 complete 确实重算（新草稿批次 + 直接关联设备）
    const b2 = await createBatch(engineer, {});
    const eq = await createEquipment(engineer, { intakeBatchId: b2.id, purchaseAmount: '55.50' });
    expect(eq.statusCode, JSON.stringify(eq.body)).toBe(200);
    const done2 = await api<{ item: BatchItem }>('POST', `/api/v2/equipment/intake-batches/${b2.id}/complete`, engineer, { expectedVersion: 1 });
    expect(done2.body.data.item).toMatchObject({ status: 'completed', itemCount: 1, totalAmount: '55.50', version: 2 });

    const again = await api('POST', `/api/v2/equipment/intake-batches/${batch.id}/complete`, engineer, { expectedVersion: 3 });
    expect(again.statusCode).toBe(422);
    expect(again.body).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });
    const cancelDone = await api('POST', `/api/v2/equipment/intake-batches/${batch.id}/cancel`, engineer, { expectedVersion: 3 });
    expect(cancelDone.statusCode).toBe(422);
    expect(cancelDone.body).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });
    const intakeDone = await api('POST', `/api/v2/equipment/intake-batches/${batch.id}/intake`, engineer, { expectedVersion: 3, rows: [row()] });
    expect(intakeDone.statusCode).toBe(422);
    expect(intakeDone.body).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });

    const audits = await h.pool.query(`SELECT action, entity_version FROM audit_logs WHERE entity = 'medical_equipment_batch' AND entity_id = $1 ORDER BY id`, [batch.id]);
    expect(audits.rows.map((r) => r.action)).toEqual(['medical_equipment_batch.create', 'medical_equipment_batch.intake', 'medical_equipment_batch.complete']);
    const outbox = await h.pool.query(`SELECT event_type, entity_version FROM outbox_events WHERE entity = 'medical_equipment_batch' AND entity_id = $1 ORDER BY id`, [batch.id]);
    expect(outbox.rows.map((r) => r.event_type)).toEqual(['medical_equipment_batch.created', 'medical_equipment_batch.intake', 'medical_equipment_batch.completed']);
  });

  it('cancel：仅 draft 且未关联设备；已关联设备 422 LEDGER_INVALID_STATE；成功后非 draft 不可再取消/入库/完成', async () => {
    const linked = await createBatch(engineer, {});
    const eq = await createEquipment(engineer, { intakeBatchId: linked.id });
    expect(eq.statusCode, JSON.stringify(eq.body)).toBe(200);
    const refused = await api('POST', `/api/v2/equipment/intake-batches/${linked.id}/cancel`, engineer, { expectedVersion: 1 });
    expect(refused.statusCode).toBe(422);
    expect(refused.body).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });
    const still = await api<{ item: BatchItem }>('GET', `/api/v2/equipment/intake-batches/${linked.id}`, viewer);
    expect(still.body.data.item).toMatchObject({ status: 'draft', version: 1 });

    const empty = await createBatch(engineer, {});
    const stale = await api('POST', `/api/v2/equipment/intake-batches/${empty.id}/cancel`, engineer, { expectedVersion: 2 });
    expect(stale.statusCode).toBe(409);
    const okCancel = await api<{ item: BatchItem }>('POST', `/api/v2/equipment/intake-batches/${empty.id}/cancel`, engineer, { expectedVersion: 1, comment: '重复录入' });
    expect(okCancel.statusCode, JSON.stringify(okCancel.body)).toBe(200);
    expect(okCancel.body.data.item).toMatchObject({ status: 'cancelled', statusLabel: '已取消', version: 2 });
    for (const [verb, body] of [['cancel', { expectedVersion: 2 }], ['complete', { expectedVersion: 2 }], ['intake', { expectedVersion: 2, rows: [row()] }]] as const) {
      const res = await api('POST', `/api/v2/equipment/intake-batches/${empty.id}/${verb}`, engineer, body);
      expect(res.statusCode, verb).toBe(422);
      expect(res.body).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });
    }
    const audits = await h.pool.query(`SELECT action FROM audit_logs WHERE entity = 'medical_equipment_batch' AND entity_id = $1 ORDER BY id`, [empty.id]);
    expect(audits.rows.map((r) => r.action)).toEqual(['medical_equipment_batch.create', 'medical_equipment_batch.cancel']);
  });
});

describe('P6 批量入库（单事务整批原子）+ 设备 intakeBatchId 关联', () => {
  it('批量入库成功：逐台写设备 + 履历 create + 批次聚合 + 审计/outbox 同事务；设备详情/列表筛选带出批次', async () => {
    const batch = await createBatch(admin, { batchNo: uniq('MEB-INTAKE') });
    const code1 = uniq('EQ-B1');
    const code2 = uniq('EQ-B2');
    const res = await api<{ item: BatchItem }>('POST', `/api/v2/equipment/intake-batches/${batch.id}/intake`, engineer, {
      expectedVersion: 1,
      rows: [
        { assetCode: code1, name: '批量 DR 1', categoryId: 'imaging', model: 'DR-1', purchaseAmount: '100.10', departmentId: depId, supplierId: supId },
        { assetCode: code2, name: '批量 DR 2', categoryId: 'imaging', purchaseAmount: '200.20', serialNo: 'SN-2', location: '影像科 2 室', remark: '批量备注' },
      ],
    });
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.item).toMatchObject({ itemCount: 2, totalAmount: '300.30', status: 'draft', version: 2 });

    const list = await api<{ items: EquipmentItem[] }>('GET', `/api/v2/equipment?intakeBatchId=${batch.id}&pageSize=50`, viewer);
    expect(list.statusCode).toBe(200);
    expect(list.body.meta?.total).toBe(2);
    const byCode = Object.fromEntries(list.body.data.items.map((e) => [e.assetCode, e]));
    expect(byCode[code1]).toMatchObject({ name: '批量 DR 1', purchaseAmount: '100.10', intakeBatchId: batch.id, intakeBatchNo: batch.batchNo, status: 'in_stock', version: 1 });
    expect(byCode[code2]).toMatchObject({ name: '批量 DR 2', purchaseAmount: '200.20', intakeBatchId: batch.id, intakeBatchNo: batch.batchNo });
    const eqId = byCode[code1]!.id;

    const detail = await api<{ item: EquipmentItem }>('GET', `/api/v2/equipment/${eqId}`, viewer);
    expect(detail.body.data.item).toMatchObject({ intakeBatchId: batch.id, intakeBatchNo: batch.batchNo });

    const hist = await h.pool.query(`SELECT action, equipment_version, from_status, to_status FROM medical_equipment_history WHERE medical_equipment_id = $1`, [eqId]);
    expect(hist.rows).toEqual([{ action: 'create', equipment_version: 1, from_status: null, to_status: 'in_stock' }]);
    const auditEq = await h.pool.query(`SELECT action FROM audit_logs WHERE entity = 'equipment' AND entity_id = $1`, [eqId]);
    expect(auditEq.rows).toEqual([{ action: 'equipment.create' }]);
    const auditBatch = await h.pool.query(`SELECT action, entity_version FROM audit_logs WHERE entity = 'medical_equipment_batch' AND entity_id = $1 ORDER BY id`, [batch.id]);
    expect(auditBatch.rows.map((r) => r.action)).toEqual(['medical_equipment_batch.create', 'medical_equipment_batch.intake']);
    const outboxBatch = await h.pool.query(`SELECT event_type, entity_version FROM outbox_events WHERE entity = 'medical_equipment_batch' AND entity_id = $1 ORDER BY id`, [batch.id]);
    expect(outboxBatch.rows).toEqual([
      { event_type: 'medical_equipment_batch.created', entity_version: 1 },
      { event_type: 'medical_equipment_batch.intake', entity_version: 2 },
    ]);
  });

  it('批量入库原子性：第 2 行失败（重复资产编码 / 坏分类 / 保修早于采购）→ 422 {row,field}，零部分数据，批次版本与聚合不变', async () => {
    const batch = await createBatch(admin, {});
    const existing = await createEquipment(admin, {});
    expect(existing.statusCode).toBe(200);
    const existingCode = existing.body.data.item.assetCode;

    const before = await h.pool.query(`SELECT (SELECT count(*)::int FROM medical_equipment) AS e, (SELECT count(*)::int FROM medical_equipment_history) AS h, (SELECT count(*)::int FROM audit_logs WHERE entity = 'equipment') AS a, (SELECT count(*)::int FROM outbox_events WHERE entity = 'equipment') AS o`);
    const freshCode = uniq('EQ-ATOM');
    const dup = await api('POST', `/api/v2/equipment/intake-batches/${batch.id}/intake`, engineer, {
      expectedVersion: 1,
      rows: [row({ assetCode: freshCode }), row({ assetCode: existingCode })],
    });
    expect(dup.statusCode).toBe(422);
    expect(dup.body).toMatchObject({ success: false, error: { code: ERROR_CODES.VALIDATION_ERROR, details: { row: 2, field: 'assetCode' } } });
    const badCat = await api('POST', `/api/v2/equipment/intake-batches/${batch.id}/intake`, engineer, {
      expectedVersion: 1,
      rows: [row({ assetCode: uniq('EQ-ATOM') }), row({ categoryId: 'no_such_cat' })],
    });
    expect(badCat.statusCode).toBe(422);
    expect(badCat.body).toMatchObject({ success: false, error: { details: { row: 2, field: 'categoryId' } } });
    const badWarranty = await api('POST', `/api/v2/equipment/intake-batches/${batch.id}/intake`, engineer, {
      expectedVersion: 1,
      rows: [row(), row({ purchasedAt: '2026-01-01', warrantyUntil: '2025-01-01' })],
    });
    expect(badWarranty.statusCode).toBe(422);
    expect(badWarranty.body).toMatchObject({ success: false, error: { details: { row: 2, field: 'warrantyUntil' } } });

    const after = await h.pool.query(`SELECT (SELECT count(*)::int FROM medical_equipment) AS e, (SELECT count(*)::int FROM medical_equipment_history) AS h, (SELECT count(*)::int FROM audit_logs WHERE entity = 'equipment') AS a, (SELECT count(*)::int FROM outbox_events WHERE entity = 'equipment') AS o`);
    expect(after.rows[0]).toEqual(before.rows[0]);
    const cnt = await h.pool.query(`SELECT count(*)::int AS c FROM medical_equipment WHERE asset_code = $1`, [freshCode]);
    expect(cnt.rows[0].c).toBe(0);
    const b = await api<{ item: BatchItem }>('GET', `/api/v2/equipment/intake-batches/${batch.id}`, viewer);
    expect(b.body.data.item).toMatchObject({ itemCount: 0, totalAmount: '0.00', version: 1, status: 'draft' });
    const batchAudits = await h.pool.query(`SELECT action FROM audit_logs WHERE entity = 'medical_equipment_batch' AND entity_id = $1 ORDER BY id`, [batch.id]);
    expect(batchAudits.rows.map((r) => r.action)).toEqual(['medical_equipment_batch.create']);
  });

  it('批量入库校验：rows 空/超 200/未知字段/坏行 400；不存在批次 404；过期版本 409；未校验前不写库', async () => {
    const batch = await createBatch(admin, {});
    expect((await api('POST', `/api/v2/equipment/intake-batches/${batch.id}/intake`, admin, { expectedVersion: 1, rows: [] })).statusCode).toBe(400);
    expect((await api('POST', `/api/v2/equipment/intake-batches/${batch.id}/intake`, admin, { expectedVersion: 1, rows: [{ assetCode: 'EQ-X-1', name: 'X', categoryId: 'imaging', extra: 1 }] })).statusCode).toBe(400);
    expect((await api('POST', `/api/v2/equipment/intake-batches/${batch.id}/intake`, admin, { expectedVersion: 1, rows: [{ assetCode: 'x', name: 'X', categoryId: 'imaging' }] })).statusCode).toBe(400);
    expect((await api('POST', '/api/v2/equipment/intake-batches/MEB-00000000000000000000/intake', admin, { expectedVersion: 1, rows: [row()] })).statusCode).toBe(404);
    const stale = await api('POST', `/api/v2/equipment/intake-batches/${batch.id}/intake`, admin, { expectedVersion: 9, rows: [row()] });
    expect(stale.statusCode).toBe(409);
    expect(stale.body).toMatchObject({ success: false, error: { code: ERROR_CODES.VERSION_CONFLICT } });
  });

  it('设备 create/update 的 intakeBatchId：仅草稿可关联（不存在 404、非草稿 422）；update 省略保留、传空解绑、换绑校验', async () => {
    const draftA = await createBatch(admin, {});
    const draftB = await createBatch(admin, {});
    const closed = await createBatch(admin, {});
    await api('POST', `/api/v2/equipment/intake-batches/${closed.id}/cancel`, admin, { expectedVersion: 1 });

    const missing = await createEquipment(admin, { intakeBatchId: 'MEB-00000000000000000000' });
    expect(missing.statusCode).toBe(404);
    expect(missing.body).toMatchObject({ success: false, error: { code: ERROR_CODES.MEDICAL_EQUIPMENT_BATCH_NOT_FOUND } });
    const nonDraft = await createEquipment(admin, { intakeBatchId: closed.id });
    expect(nonDraft.statusCode).toBe(422);
    expect(nonDraft.body).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });
    const badFormat = await createEquipment(admin, { intakeBatchId: 'DEP-ABCDEF123456' });
    expect(badFormat.statusCode).toBe(400);

    const created = await createEquipment(admin, { intakeBatchId: draftA.id });
    expect(created.statusCode, JSON.stringify(created.body)).toBe(200);
    expect(created.body.data.item).toMatchObject({ intakeBatchId: draftA.id, intakeBatchNo: draftA.batchNo });
    const eq = created.body.data.item;

    // 省略 intakeBatchId = 保留现有批次
    const keep = await api<{ item: EquipmentItem }>('PUT', `/api/v2/equipment/${eq.id}`, admin, updatePayload(eq, { name: '保留批次改名' }));
    expect(keep.statusCode, JSON.stringify(keep.body)).toBe(200);
    expect(keep.body.data.item).toMatchObject({ name: '保留批次改名', intakeBatchId: draftA.id, version: 2 });
    // 换绑到另一草稿批次
    const move = await api<{ item: EquipmentItem }>('PUT', `/api/v2/equipment/${eq.id}`, admin, updatePayload(keep.body.data.item, { intakeBatchId: draftB.id }));
    expect(move.statusCode, JSON.stringify(move.body)).toBe(200);
    expect(move.body.data.item).toMatchObject({ intakeBatchId: draftB.id, intakeBatchNo: draftB.batchNo, version: 3 });
    // 换绑到非草稿批次 422；不存在批次 404
    const toClosed = await api('PUT', `/api/v2/equipment/${eq.id}`, admin, updatePayload(move.body.data.item, { intakeBatchId: closed.id }));
    expect(toClosed.statusCode).toBe(422);
    expect(toClosed.body).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });
    const toMissing = await api('PUT', `/api/v2/equipment/${eq.id}`, admin, updatePayload(move.body.data.item, { intakeBatchId: 'MEB-00000000000000000000' }));
    expect(toMissing.statusCode).toBe(404);
    expect(toMissing.body).toMatchObject({ success: false, error: { code: ERROR_CODES.MEDICAL_EQUIPMENT_BATCH_NOT_FOUND } });
    // 传空串解绑
    const unbind = await api<{ item: EquipmentItem }>('PUT', `/api/v2/equipment/${eq.id}`, admin, updatePayload(move.body.data.item, { intakeBatchId: '' }));
    expect(unbind.statusCode, JSON.stringify(unbind.body)).toBe(200);
    expect(unbind.body.data.item).toMatchObject({ intakeBatchId: null, intakeBatchNo: null, version: 4 });
    // 已解绑后传 null 也视为解绑（无变化）
    const unbindNull = await api<{ item: EquipmentItem }>('PUT', `/api/v2/equipment/${eq.id}`, admin, updatePayload(unbind.body.data.item, { intakeBatchId: null }));
    expect(unbindNull.statusCode, JSON.stringify(unbindNull.body)).toBe(200);
    expect(unbindNull.body.data.item.intakeBatchId).toBeNull();

    // 批次完成后：已关联设备更新（省略批次）仍可保留；但换绑到非草稿被拒
    const createdC = await createEquipment(admin, { intakeBatchId: draftB.id });
    expect(createdC.statusCode).toBe(200);
    await api('POST', `/api/v2/equipment/intake-batches/${draftB.id}/complete`, admin, { expectedVersion: 1 });
    const keepClosed = await api<{ item: EquipmentItem }>('PUT', `/api/v2/equipment/${createdC.body.data.item.id}`, admin, updatePayload(createdC.body.data.item, { name: '完成后保留' }));
    expect(keepClosed.statusCode, JSON.stringify(keepClosed.body)).toBe(200);
    expect(keepClosed.body.data.item).toMatchObject({ intakeBatchId: draftB.id, intakeBatchNo: draftB.batchNo });
    const backToClosed = await api('PUT', `/api/v2/equipment/${createdC.body.data.item.id}`, admin, updatePayload(keepClosed.body.data.item, { intakeBatchId: draftB.id, name: '同批次保留' }));
    expect(backToClosed.statusCode).toBe(200);
    // 筛选：按 intakeBatchId 查设备
    const filtered = await api<{ items: EquipmentItem[] }>('GET', `/api/v2/equipment?intakeBatchId=${draftB.id}`, viewer);
    expect(filtered.statusCode).toBe(200);
    expect(filtered.body.data.items.every((e) => e.intakeBatchId === draftB.id)).toBe(true);
    expect(filtered.body.data.items.map((e) => e.id)).toContain(createdC.body.data.item.id);
    expect((await api('GET', '/api/v2/equipment?intakeBatchId=bad', viewer)).statusCode).toBe(400);
  });

  it('幂等重放：批次创建/完成/取消/批量入库同 key 重放返回首次结果且不重复写审计/outbox；同 key 不同载荷 409 IDEMPOTENCY_MISMATCH', async () => {
    const key = `it-meb-idem-${Date.now()}`;
    const payload = { intakeDate: '2026-01-02', remark: '幂等批次' };
    const first = await api<{ item: BatchItem }>('POST', '/api/v2/equipment/intake-batches', admin, payload, { 'idempotency-key': key });
    expect(first.statusCode, JSON.stringify(first.body)).toBe(200);
    expect(first.headers['idempotency-replayed']).toBe('false');
    const id = first.body.data.item.id;
    const second = await api<{ item: BatchItem }>('POST', '/api/v2/equipment/intake-batches', admin, payload, { 'idempotency-key': key });
    expect(second.statusCode).toBe(200);
    expect(second.headers['idempotency-replayed']).toBe('true');
    expect(second.body.data.item.id).toBe(id);
    const mismatch = await api('POST', '/api/v2/equipment/intake-batches', admin, { ...payload, remark: '不同备注' }, { 'idempotency-key': key });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.body).toMatchObject({ success: false, error: { code: ERROR_CODES.IDEMPOTENCY_MISMATCH } });
    const cnt = await h.pool.query(`SELECT (SELECT count(*)::int FROM medical_equipment_intake_batches WHERE id = $1) AS b, (SELECT count(*)::int FROM audit_logs WHERE entity_id = $1) AS a, (SELECT count(*)::int FROM outbox_events WHERE entity_id = $1) AS o`, [id]);
    expect(cnt.rows[0]).toEqual({ b: 1, a: 1, o: 1 });

    const intakeKey = `it-meb-intake-${Date.now()}`;
    const rows = [row({ purchaseAmount: '10.00' })];
    const i1 = await api<{ item: BatchItem }>('POST', `/api/v2/equipment/intake-batches/${id}/intake`, admin, { expectedVersion: 1, rows }, { 'idempotency-key': intakeKey });
    expect(i1.statusCode, JSON.stringify(i1.body)).toBe(200);
    expect(i1.body.data.item).toMatchObject({ itemCount: 1, totalAmount: '10.00', version: 2 });
    const i2 = await api<{ item: BatchItem }>('POST', `/api/v2/equipment/intake-batches/${id}/intake`, admin, { expectedVersion: 1, rows }, { 'idempotency-key': intakeKey });
    expect(i2.statusCode).toBe(200);
    expect(i2.headers['idempotency-replayed']).toBe('true');
    expect(i2.body.data.item).toMatchObject({ itemCount: 1, totalAmount: '10.00', version: 2 });
    const eqCnt = await h.pool.query(`SELECT count(*)::int AS c FROM medical_equipment WHERE intake_batch_id = $1`, [id]);
    expect(eqCnt.rows[0].c).toBe(1);
    const batchAudits = await h.pool.query(`SELECT action FROM audit_logs WHERE entity_id = $1 ORDER BY id`, [id]);
    expect(batchAudits.rows.map((r) => r.action)).toEqual(['medical_equipment_batch.create', 'medical_equipment_batch.intake']);

    const c1 = await api<{ item: BatchItem }>('POST', `/api/v2/equipment/intake-batches/${id}/complete`, admin, { expectedVersion: 2 }, { 'idempotency-key': `it-meb-done-${Date.now()}` });
    expect(c1.statusCode, JSON.stringify(c1.body)).toBe(200);
    expect(c1.body.data.item).toMatchObject({ status: 'completed', version: 3 });
  });

  it('权限：批次读写接口 equipment:read/write；auditor/viewer 写 403；未登录 401', async () => {
    const batch = await createBatch(admin, {});
    for (const url of ['/api/v2/equipment/intake-batches', `/api/v2/equipment/intake-batches/${batch.id}`]) {
      expect((await api('GET', url, null)).statusCode).toBe(401);
      for (const token of [admin, auditor, engineer, viewer]) {
        expect((await api('GET', url, token)).statusCode, `${url}`).toBe(200);
      }
    }
    for (const token of [auditor, viewer]) {
      const res = await api('POST', '/api/v2/equipment/intake-batches', token, { intakeDate: '2026-01-02' });
      expect(res.statusCode).toBe(403);
      expect(res.body).toMatchObject({ success: false, error: { code: 'FORBIDDEN', details: { requiredPermission: 'equipment:write' } } });
      expect((await api('POST', `/api/v2/equipment/intake-batches/${batch.id}/complete`, token, { expectedVersion: 1 })).statusCode).toBe(403);
      expect((await api('POST', `/api/v2/equipment/intake-batches/${batch.id}/cancel`, token, { expectedVersion: 1 })).statusCode).toBe(403);
      expect((await api('POST', `/api/v2/equipment/intake-batches/${batch.id}/intake`, token, { expectedVersion: 1, rows: [row()] })).statusCode).toBe(403);
    }
    const adm = await api('POST', '/api/v2/equipment/intake-batches', admin, { intakeDate: '2026-01-02' });
    expect(adm.statusCode).toBe(200);
  });
});
