import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHarness, login, type TestHarness } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import {
  API_BASE,
  createEquipment,
  getJson,
  itemOf,
  nextCode,
  postJson,
  setupMasterData,
  type BatchItem,
  type EquipmentItem,
  type NmeTestContext,
} from './non-medical-equipment-fixture.js';

/**
 * non-medical-equipment 集成测试（批量入库 POST /api/v2/non-medical-equipment/intake-batches/:id/intake）：
 * 1) 成功：单事务整批写设备（intakeBatchId 关联）+ 履历 create（comment=入库批次 <batchNo>）+ 设备审计/outbox +
 *    批次聚合 item_count/total_amount/version + 批次审计/outbox；Idempotency-Key 重放不重复写；
 * 2) 原子性：任一行失败（重复资产编码 / 分类不存在 / 分类非 non_medical / 分类停用 / 保修早于采购 / 坏 FK）→ 422 含行号与字段，
 *    零部分数据（设备/履历/审计/outbox 计数不变），批次版本与聚合不变；
 * 3) 校验/状态：rows 空或坏行 400；不存在批次 404；过期版本 409；非 draft（completed/cancelled）422 LEDGER_INVALID_STATE；
 * 4) 权限：viewer/auditor 403，匿名 401；设备列表合计条（equipmentSummary 口径：q/categoryId/departmentId/status）。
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

const BATCHES = `${API_BASE}/intake-batches`;

function batchBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    batchNo: nextCode('NEB'),
    supplierId: ctx.supId,
    departmentId: ctx.depId,
    intakeDate: '2027-01-05',
    remark: '批量入库测试批次',
    ...overrides,
  };
}

async function createBatch(overrides: Record<string, unknown> = {}): Promise<BatchItem> {
  return itemOf<BatchItem>(await postJson(h, BATCHES, ctx.engineer, batchBody(overrides)), 'createBatch');
}

function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { assetCode: nextCode('NME'), name: '批量空调主机', categoryId: 'nm_hvac', ...overrides };
}

async function intake(batchId: string, token: string, payload: Record<string, unknown>, idem?: string) {
  return postJson(h, `${BATCHES}/${batchId}/intake`, token, payload, idem);
}

async function counts() {
  const res = await h.pool.query(
    `SELECT (SELECT count(*)::int FROM non_medical_equipment) AS e,
            (SELECT count(*)::int FROM non_medical_equipment_history) AS h,
            (SELECT count(*)::int FROM audit_logs WHERE entity = 'non_medical_equipment') AS a,
            (SELECT count(*)::int FROM outbox_events WHERE entity = 'non_medical_equipment') AS o`,
  );
  return res.rows[0] as { e: number; h: number; a: number; o: number };
}

describe('non-medical-equipment 集成：批量入库', () => {
  it('成功：逐台写设备 + 履历 create + 批次聚合 + 审计/outbox 同事务；设备列表/详情带出批次；幂等重放不重复写', async () => {
    const batch = await createBatch();
    const code1 = nextCode('NME-B1');
    const code2 = nextCode('NME-B2');
    const idem = `nme-intake-${Date.now()}`;
    const res = await intake(batch.id, ctx.engineer, {
      expectedVersion: 1,
      rows: [
        { assetCode: code1, name: '批量暖通 1', categoryId: 'nm_hvac', model: 'KFR-120', purchaseAmount: '100.10', departmentId: ctx.depId, supplierId: ctx.supId, responsibleStaffId: ctx.staffId, serialNo: 'SN-B1', manufacturer: '机电厂', purchasedAt: '2026-01-02', warrantyUntil: '2028-01-02', location: '门诊楼 B1', remark: '批量备注 1' },
        { assetCode: code2, name: '批量强电 2', categoryId: 'nm_power', purchaseAmount: '200.20', status: 'in_use', serialNo: 'SN-B2', location: '住院楼 2F' },
      ],
    }, idem);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['idempotency-replayed']).toBe('false');
    expect(itemOf<BatchItem>(res)).toMatchObject({ itemCount: 2, totalAmount: '300.30', status: 'draft', version: 2 });

    // 幂等重放：同 Idempotency-Key 同载荷返回首次结果，不重复写设备
    const replay = await intake(batch.id, ctx.engineer, {
      expectedVersion: 1,
      rows: [
        { assetCode: code1, name: '批量暖通 1', categoryId: 'nm_hvac', model: 'KFR-120', purchaseAmount: '100.10', departmentId: ctx.depId, supplierId: ctx.supId, responsibleStaffId: ctx.staffId, serialNo: 'SN-B1', manufacturer: '机电厂', purchasedAt: '2026-01-02', warrantyUntil: '2028-01-02', location: '门诊楼 B1', remark: '批量备注 1' },
        { assetCode: code2, name: '批量强电 2', categoryId: 'nm_power', purchaseAmount: '200.20', status: 'in_use', serialNo: 'SN-B2', location: '住院楼 2F' },
      ],
    }, idem);
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.headers['idempotency-replayed']).toBe('true');
    expect(itemOf<BatchItem>(replay)).toMatchObject({ itemCount: 2, totalAmount: '300.30', version: 2 });

    const list = await getJson(h, `${API_BASE}?q=${encodeURIComponent(code1)}`, ctx.viewer);
    expect(list.statusCode).toBe(200);
    const items = (list.json() as { data: { items: EquipmentItem[] } }).data.items;
    const e1 = items.find((e) => e.assetCode === code1)!;
    expect(e1).toMatchObject({
      name: '批量暖通 1',
      categoryId: 'nm_hvac',
      departmentId: ctx.depId,
      supplierId: ctx.supId,
      responsibleStaffId: ctx.staffId,
      model: 'KFR-120',
      purchaseAmount: '100.10',
      serialNo: 'SN-B1',
      manufacturer: '机电厂',
      status: 'in_stock',
      location: '门诊楼 B1',
      remark: '批量备注 1',
      intakeBatchId: batch.id,
      intakeBatchNo: batch.batchNo,
      version: 1,
    });
    expect(e1.purchasedAt?.slice(0, 10)).toBe('2026-01-02');
    expect(e1.warrantyUntil?.slice(0, 10)).toBe('2028-01-02');

    const list2 = await getJson(h, `${API_BASE}?q=${encodeURIComponent(code2)}`, ctx.viewer);
    const e2 = (list2.json() as { data: { items: EquipmentItem[] } }).data.items.find((e) => e.assetCode === code2)!;
    expect(e2).toMatchObject({ name: '批量强电 2', categoryId: 'nm_power', purchaseAmount: '200.20', status: 'in_use', intakeBatchId: batch.id, intakeBatchNo: batch.batchNo });

    const detail = await getJson(h, `${BATCHES}/${batch.id}`, ctx.viewer);
    expect(itemOf<BatchItem>(detail)).toMatchObject({ itemCount: 2, totalAmount: '300.30', version: 2, status: 'draft' });

    const hist = await h.pool.query(`SELECT equipment_version, action, from_status, to_status, operator_id, comment FROM non_medical_equipment_history WHERE non_medical_equipment_id = $1`, [e1.id]);
    expect(hist.rows).toEqual([{ equipment_version: 1, action: 'create', from_status: null, to_status: 'in_stock', operator_id: 'USR-T-ENG', comment: `入库批次 ${batch.batchNo}` }]);
    const hist2 = await h.pool.query(`SELECT action, to_status, comment FROM non_medical_equipment_history WHERE non_medical_equipment_id = $1`, [e2.id]);
    expect(hist2.rows).toEqual([{ action: 'create', to_status: 'in_use', comment: `入库批次 ${batch.batchNo}` }]);

    const auditEq = await h.pool.query(`SELECT action, entity, entity_version, summary, detail FROM audit_logs WHERE entity = 'non_medical_equipment' AND entity_id = $1`, [e1.id]);
    expect(auditEq.rows).toEqual([
      { action: 'non_medical_equipment.create', entity: 'non_medical_equipment', entity_version: 1, summary: '批量入库新增非医设备', detail: { assetCode: code1, status: 'in_stock', intakeBatchId: batch.id, batchNo: batch.batchNo } },
    ]);
    const outboxEq = await h.pool.query(`SELECT event_type, entity_version, event_data FROM outbox_events WHERE entity = 'non_medical_equipment' AND entity_id = $1`, [e1.id]);
    expect(outboxEq.rows).toEqual([
      { event_type: 'non_medical_equipment.created', entity_version: 1, event_data: { assetCode: code1, status: 'in_stock', intakeBatchId: batch.id } },
    ]);

    const auditBatch = await h.pool.query(`SELECT action, entity_version, detail FROM audit_logs WHERE entity = 'non_medical_equipment_batch' AND entity_id = $1 ORDER BY id`, [batch.id]);
    expect(auditBatch.rows).toEqual([
      { action: 'non_medical_equipment_batch.create', entity_version: 1, detail: { batchNo: batch.batchNo, intakeDate: '2027-01-05' } },
      { action: 'non_medical_equipment_batch.intake', entity_version: 2, detail: { batchNo: batch.batchNo, count: 2, itemCount: 2, totalAmount: '300.30' } },
    ]);
    const outboxBatch = await h.pool.query(`SELECT event_type, entity_version, event_data FROM outbox_events WHERE entity = 'non_medical_equipment_batch' AND entity_id = $1 ORDER BY id`, [batch.id]);
    expect(outboxBatch.rows).toEqual([
      { event_type: 'non_medical_equipment_batch.created', entity_version: 1, event_data: { batchNo: batch.batchNo, status: 'draft' } },
      { event_type: 'non_medical_equipment_batch.intake', entity_version: 2, event_data: { batchNo: batch.batchNo, count: 2, itemCount: 2, totalAmount: '300.30' } },
    ]);
  });

  it('原子性：第 2 行失败（重复编码 / 分类不存在 / 非非医分类 / 分类停用 / 保修早于采购 / 坏 FK）→ 422 {row,field}，零部分数据，批次版本与聚合不变', async () => {
    const batch = await createBatch();
    const existing = await createEquipment(ctx);
    const existingCode = existing.assetCode;

    // 临时停用分类用于验证「分类已停用」（结束恢复）
    await h.pool.query(`UPDATE asset_categories SET is_active = false WHERE id = 'nm_water'`);
    try {
      const before = await counts();
      const freshCode = nextCode('NME-ATOM');
      const cases: Array<{ label: string; rows: Record<string, unknown>[]; row: number; field: string; message: string }> = [
        { label: '重复编码（库内已有）', rows: [row({ assetCode: freshCode }), row({ assetCode: existingCode })], row: 2, field: 'assetCode', message: '资产编码已存在' },
        { label: '批内重复编码', rows: [row({ assetCode: freshCode }), row({ assetCode: freshCode })], row: 2, field: 'assetCode', message: '资产编码已存在' },
        { label: '分类不存在', rows: [row({ assetCode: freshCode }), row({ assetCode: nextCode('NME-ATOM'), categoryId: 'no_such_cat' })], row: 2, field: 'categoryId', message: '设备分类不存在' },
        { label: '分类不属于非医', rows: [row({ assetCode: freshCode }), row({ assetCode: nextCode('NME-ATOM'), categoryId: 'imaging' })], row: 2, field: 'categoryId', message: '设备分类不属于非医设备台账' },
        { label: '分类已停用', rows: [row({ assetCode: freshCode }), row({ assetCode: nextCode('NME-ATOM'), categoryId: 'nm_water' })], row: 2, field: 'categoryId', message: '设备分类已停用' },
        { label: '保修早于采购', rows: [row({ assetCode: freshCode }), row({ assetCode: nextCode('NME-ATOM'), purchasedAt: '2026-01-01', warrantyUntil: '2025-01-01' })], row: 2, field: 'warrantyUntil', message: '保修截止日期不能早于采购日期' },
        { label: '使用科室不存在', rows: [row({ assetCode: freshCode }), row({ assetCode: nextCode('NME-ATOM'), departmentId: 'DEP-00000000000000000000' })], row: 2, field: 'departmentId', message: '使用科室不存在' },
        { label: '供应商不存在', rows: [row({ assetCode: freshCode }), row({ assetCode: nextCode('NME-ATOM'), supplierId: 'SUP-00000000000000000000' })], row: 2, field: 'supplierId', message: '供应商不存在' },
        { label: '责任人不存在', rows: [row({ assetCode: freshCode }), row({ assetCode: nextCode('NME-ATOM'), responsibleStaffId: 'STF-00000000000000000000' })], row: 2, field: 'responsibleStaffId', message: '责任人不存在' },
      ];
      for (const c of cases) {
        const res = await intake(batch.id, ctx.engineer, { expectedVersion: 1, rows: c.rows });
        expect(res.statusCode, `${c.label}: ${res.body}`).toBe(422);
        expect(res.json(), c.label).toMatchObject({ success: false, error: { code: ERROR_CODES.VALIDATION_ERROR, details: { row: c.row, field: c.field } } });
        expect((res.json() as { error: { message: string } }).error.message, c.label).toContain(`第 ${c.row} 行：${c.message}`);
      }
      const after = await counts();
      expect(after).toEqual(before);
      expect((await h.pool.query(`SELECT count(*)::int AS c FROM non_medical_equipment WHERE asset_code = $1`, [freshCode])).rows[0].c).toBe(0);
      const b = itemOf<BatchItem>(await getJson(h, `${BATCHES}/${batch.id}`, ctx.viewer));
      expect(b).toMatchObject({ itemCount: 0, totalAmount: '0.00', version: 1, status: 'draft' });
      const batchAudits = await h.pool.query(`SELECT action FROM audit_logs WHERE entity = 'non_medical_equipment_batch' AND entity_id = $1 ORDER BY id`, [batch.id]);
      expect(batchAudits.rows.map((r) => r.action)).toEqual(['non_medical_equipment_batch.create']);
    } finally {
      await h.pool.query(`UPDATE asset_categories SET is_active = true WHERE id = 'nm_water'`);
    }
  });

  it('校验/状态：rows 空/超 200/未知字段/坏行 400；不存在批次 404；过期版本 409；非 draft（completed/cancelled）422 LEDGER_INVALID_STATE', async () => {
    const batch = await createBatch();
    expect((await intake(batch.id, ctx.admin, { expectedVersion: 1, rows: [] })).statusCode).toBe(400);
    expect((await intake(batch.id, ctx.admin, { expectedVersion: 1, rows: [row({ extra: 1 })] })).statusCode).toBe(400);
    expect((await intake(batch.id, ctx.admin, { expectedVersion: 1, rows: [row({ assetCode: 'x' })] })).statusCode).toBe(400);
    expect((await intake(batch.id, ctx.admin, { expectedVersion: 1, rows: [row({ name: '' })] })).statusCode).toBe(400);
    expect((await intake(batch.id, ctx.admin, { expectedVersion: 1, rows: [row({ intakeBatchId: batch.id })] })).statusCode).toBe(400);
    expect((await intake(batch.id, ctx.admin, { expectedVersion: 1, rows: [row()], extra: 1 })).statusCode).toBe(400);
    const tooMany = Array.from({ length: 201 }, () => row());
    expect((await intake(batch.id, ctx.admin, { expectedVersion: 1, rows: tooMany })).statusCode).toBe(400);

    const missing = await intake('NEB-00000000000000000000', ctx.admin, { expectedVersion: 1, rows: [row()] });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.NON_MEDICAL_EQUIPMENT_BATCH_NOT_FOUND } });

    const stale = await intake(batch.id, ctx.admin, { expectedVersion: 9, rows: [row()] });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VERSION_CONFLICT } });

    // 已完成批次不可批量入库
    const doneBatch = await createBatch();
    expect((await postJson(h, `${BATCHES}/${doneBatch.id}/complete`, ctx.engineer, { expectedVersion: 1 })).statusCode).toBe(200);
    const doneRes = await intake(doneBatch.id, ctx.engineer, { expectedVersion: 2, rows: [row()] });
    expect(doneRes.statusCode).toBe(422);
    expect(doneRes.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });
    expect((doneRes.json() as { error: { message: string } }).error.message).toContain('不可批量入库');

    // 已取消批次不可批量入库
    const cancelled = await createBatch();
    expect((await postJson(h, `${BATCHES}/${cancelled.id}/cancel`, ctx.engineer, { expectedVersion: 1 })).statusCode).toBe(200);
    const cancelRes = await intake(cancelled.id, ctx.engineer, { expectedVersion: 2, rows: [row()] });
    expect(cancelRes.statusCode).toBe(422);
    expect(cancelRes.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });
  });

  it('二次批量入库累加：同草稿批次再入库 1 台 → item_count/total_amount 重算累加，version+1；无金额设备按 0 计', async () => {
    const batch = await createBatch();
    const first = await intake(batch.id, ctx.engineer, {
      expectedVersion: 1,
      rows: [row({ purchaseAmount: '1000.00' }), row({ purchaseAmount: null })],
    });
    expect(first.statusCode, first.body).toBe(200);
    expect(itemOf<BatchItem>(first)).toMatchObject({ itemCount: 2, totalAmount: '1000.00', version: 2 });

    const second = await intake(batch.id, ctx.engineer, {
      expectedVersion: 2,
      rows: [row({ purchaseAmount: '500.50' })],
    });
    expect(second.statusCode, second.body).toBe(200);
    expect(itemOf<BatchItem>(second)).toMatchObject({ itemCount: 3, totalAmount: '1500.50', version: 3, status: 'draft' });

    // 显式传空串可选字段归一 null
    const third = await intake(batch.id, ctx.engineer, {
      expectedVersion: 3,
      rows: [row({ purchaseAmount: '', departmentId: '', supplierId: null, purchasedAt: null, warrantyUntil: '' })],
    });
    expect(third.statusCode, third.body).toBe(200);
    expect(itemOf<BatchItem>(third)).toMatchObject({ itemCount: 4, totalAmount: '1500.50', version: 4 });
  });

  it('权限：viewer/auditor 不可写（403），匿名 401；可读角色详情/列表 200', async () => {
    const batch = await createBatch();
    expect((await h.app.inject({ method: 'POST', url: `${BATCHES}/${batch.id}/intake`, payload: { expectedVersion: 1, rows: [row()] } })).statusCode).toBe(401);
    for (const token of [ctx.auditor, ctx.viewer]) {
      const res = await intake(batch.id, token, { expectedVersion: 1, rows: [row()] });
      expect(res.statusCode).toBe(403);
    }
    expect(itemOf<BatchItem>(await getJson(h, `${BATCHES}/${batch.id}`, ctx.viewer))).toMatchObject({ itemCount: 0, version: 1 });
  });
});
