import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHarness, login, type TestHarness } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import {
  API_BASE,
  createEquipment,
  createEquipmentBody,
  getJson,
  itemOf,
  nextCode,
  postJson,
  putJson,
  setupMasterData,
  type BatchItem,
  type NmeTestContext,
} from './non-medical-equipment-fixture.js';

/**
 * non-medical-equipment 集成测试（入库批次）：
 * 1) 新建草稿批次（batch_no 唯一 409；写审计/outbox）；列表筛选/分页；详情 404；
 * 2) 挂设备仅 draft 批次（completed/cancelled → 422 LEDGER_INVALID_STATE；不存在批次 → 422 field intakeBatchId）；
 * 3) complete 重算 item_count/total_amount 并置 completed（非 draft 422；版本冲突 409）；
 * 4) cancel 仅 draft，已挂设备 422 LEDGER_INVALID_STATE，未挂设备成功。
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
    remark: '验收入库批次',
    ...overrides,
  };
}

async function createBatch(overrides: Record<string, unknown> = {}, idem?: string): Promise<BatchItem> {
  return itemOf<BatchItem>(await postJson(h, BATCHES, ctx.engineer, batchBody(overrides), idem), 'createBatch');
}

describe('non-medical-equipment 集成：入库批次', () => {
  it('新建批次 → 详情 → 列表筛选/分页 → 审计/outbox 同事务；batch_no 唯一 409；未知字段/格式 400；404', async () => {
    const batchNo = nextCode('NEB');
    const created = await postJson(h, BATCHES, ctx.engineer, batchBody({ batchNo }));
    expect(created.statusCode, created.body).toBe(200);
    expect(created.headers['idempotency-replayed']).toBe('false');
    const b = itemOf<BatchItem>(created, 'createBatch');
    expect(b.id).toMatch(/^NEB-[A-Za-z0-9]{20}$/);
    expect(b).toMatchObject({ batchNo, supplierName: '非医测试供应商', departmentName: '非医测试科室A', intakeDate: '2027-01-05', itemCount: 0, totalAmount: '0.00', status: 'draft', statusLabel: '草稿', createdBy: 'USR-T-ENG', version: 1 });

    const detail = await getJson(h, `${BATCHES}/${b.id}`, ctx.viewer);
    expect(detail.statusCode).toBe(200);
    expect(itemOf<BatchItem>(detail)).toMatchObject({ id: b.id, batchNo });

    const list = await getJson(h, `${BATCHES}?q=${encodeURIComponent(batchNo)}&status=draft&supplierId=${ctx.supId}&departmentId=${ctx.depId}&page=1&pageSize=5`, ctx.viewer);
    expect(list.statusCode).toBe(200);
    const lb = list.json() as { data: { items: BatchItem[] }; meta: { page: number; pageSize: number; total: number } };
    expect(lb.meta).toEqual({ page: 1, pageSize: 5, total: 1 });
    expect(lb.data.items[0]?.id).toBe(b.id);

    const audits = await h.pool.query(`SELECT action, entity FROM audit_logs WHERE entity_id = $1 ORDER BY id`, [b.id]);
    expect(audits.rows).toEqual([{ action: 'non_medical_equipment_batch.create', entity: 'non_medical_equipment_batch' }]);
    const outbox = await h.pool.query(`SELECT event_type, entity FROM outbox_events WHERE entity_id = $1 ORDER BY id`, [b.id]);
    expect(outbox.rows).toEqual([{ event_type: 'non_medical_equipment_batch.created', entity: 'non_medical_equipment_batch' }]);

    const dup = await postJson(h, BATCHES, ctx.engineer, batchBody({ batchNo }));
    expect(dup.statusCode).toBe(409);
    expect(dup.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.CONFLICT } });

    expect((await postJson(h, BATCHES, ctx.engineer, batchBody({ extra: 1 }))).statusCode).toBe(400);
    expect((await postJson(h, BATCHES, ctx.engineer, batchBody({ intakeDate: '2027-02-30' }))).statusCode).toBe(400);
    expect((await postJson(h, BATCHES, ctx.engineer, batchBody({ batchNo: '' }))).statusCode).toBe(400);
    expect((await postJson(h, BATCHES, ctx.engineer, batchBody({ supplierId: 'SUP-00000000000000000000' }))).statusCode).toBe(422);
    expect((await postJson(h, BATCHES, ctx.engineer, batchBody({ departmentId: 'DEP-00000000000000000000' }))).statusCode).toBe(422);

    const missing = await getJson(h, `${BATCHES}/NEB-00000000000000000000`, ctx.viewer);
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.NON_MEDICAL_EQUIPMENT_BATCH_NOT_FOUND } });
    const missingComplete = await postJson(h, `${BATCHES}/NEB-00000000000000000000/complete`, ctx.engineer, { expectedVersion: 1 });
    expect(missingComplete.statusCode).toBe(404);
  });

  it('complete：重算 item_count/total_amount 并置 completed；仅 draft 可完成；版本冲突 409；完成后不可再挂设备（422 LEDGER_INVALID_STATE）', async () => {
    const b = await createBatch();
    const e1 = await createEquipment(ctx, { intakeBatchId: b.id, purchaseAmount: '12000.50' });
    const e2 = await createEquipment(ctx, { intakeBatchId: b.id, purchaseAmount: '8000.00' });
    const e3 = await createEquipment(ctx, { intakeBatchId: b.id, purchaseAmount: null });
    expect(e1.intakeBatchId).toBe(b.id);
    expect(e1.intakeBatchNo).toBe(b.batchNo);
    expect(e2.intakeBatchId).toBe(b.id);
    expect(e3.intakeBatchId).toBe(b.id);

    // 草稿期间 item_count 仍为 0（complete 时重算）
    expect(itemOf<BatchItem>(await getJson(h, `${BATCHES}/${b.id}`, ctx.viewer)).itemCount).toBe(0);

    const stale = await postJson(h, `${BATCHES}/${b.id}/complete`, ctx.engineer, { expectedVersion: 99 });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VERSION_CONFLICT } });

    const done = await postJson(h, `${BATCHES}/${b.id}/complete`, ctx.engineer, { expectedVersion: 1, comment: '验收完成' });
    expect(done.statusCode, done.body).toBe(200);
    const after = itemOf<BatchItem>(done);
    expect(after).toMatchObject({ status: 'completed', statusLabel: '已完成', itemCount: 3, totalAmount: '20000.50', version: 2 });

    const audits = await h.pool.query(`SELECT action, entity_version FROM audit_logs WHERE entity = 'non_medical_equipment_batch' AND entity_id = $1 ORDER BY id`, [b.id]);
    expect(audits.rows).toEqual([
      { action: 'non_medical_equipment_batch.create', entity_version: 1 },
      { action: 'non_medical_equipment_batch.complete', entity_version: 2 },
    ]);
    const outbox = await h.pool.query(`SELECT event_type, entity_version FROM outbox_events WHERE entity = 'non_medical_equipment_batch' AND entity_id = $1 ORDER BY id`, [b.id]);
    expect(outbox.rows).toEqual([
      { event_type: 'non_medical_equipment_batch.created', entity_version: 1 },
      { event_type: 'non_medical_equipment_batch.completed', entity_version: 2 },
    ]);

    // 已完成批次：再次 complete / cancel 422；挂新设备 422 LEDGER_INVALID_STATE
    const again = await postJson(h, `${BATCHES}/${b.id}/complete`, ctx.engineer, { expectedVersion: 2 });
    expect(again.statusCode).toBe(422);
    expect(again.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });
    const cancelDone = await postJson(h, `${BATCHES}/${b.id}/cancel`, ctx.engineer, { expectedVersion: 2 });
    expect(cancelDone.statusCode).toBe(422);
    expect(cancelDone.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });

    const attach = await postJson(h, API_BASE, ctx.engineer, createEquipmentBody(ctx, { intakeBatchId: b.id }));
    expect(attach.statusCode).toBe(422);
    expect(attach.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });
    const noBatch = await postJson(h, API_BASE, ctx.engineer, createEquipmentBody(ctx, { intakeBatchId: 'NEB-00000000000000000000' }));
    expect(noBatch.statusCode).toBe(422);
    expect(noBatch.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VALIDATION_ERROR, details: { field: 'intakeBatchId' } } });
  });

  it('cancel：已挂设备 422 LEDGER_INVALID_STATE；未挂设备草稿可取消；已取消批次不可再挂设备/完成', async () => {
    const withItems = await createBatch();
    await createEquipment(ctx, { intakeBatchId: withItems.id });
    const blocked = await postJson(h, `${BATCHES}/${withItems.id}/cancel`, ctx.engineer, { expectedVersion: 1 });
    expect(blocked.statusCode).toBe(422);
    expect(blocked.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });
    expect(itemOf<BatchItem>(await getJson(h, `${BATCHES}/${withItems.id}`, ctx.viewer)).status).toBe('draft');

    const empty = await createBatch();
    const okCancel = await postJson(h, `${BATCHES}/${empty.id}/cancel`, ctx.engineer, { expectedVersion: 1, comment: '不再使用' });
    expect(okCancel.statusCode, okCancel.body).toBe(200);
    expect(itemOf<BatchItem>(okCancel)).toMatchObject({ status: 'cancelled', statusLabel: '已取消', version: 2 });

    const completeCancelled = await postJson(h, `${BATCHES}/${empty.id}/complete`, ctx.engineer, { expectedVersion: 2 });
    expect(completeCancelled.statusCode).toBe(422);
    const attachCancelled = await postJson(h, API_BASE, ctx.engineer, createEquipmentBody(ctx, { intakeBatchId: empty.id }));
    expect(attachCancelled.statusCode).toBe(422);
    expect(attachCancelled.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });

    // 编辑设备换挂到已完成批次 → 422
    const other = await createEquipment(ctx);
    const upd = await putJson(h, `${API_BASE}/${other.id}`, ctx.engineer, {
      expectedVersion: 1,
      name: other.name,
      categoryId: other.categoryId,
      status: other.status,
      intakeBatchId: empty.id,
    });
    expect(upd.statusCode).toBe(422);
    expect(upd.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });
  });

  it('权限：viewer/auditor 可读批次、写 403；匿名 401', async () => {
    expect((await h.app.inject({ method: 'GET', url: BATCHES })).statusCode).toBe(401);
    for (const token of [ctx.admin, ctx.auditor, ctx.engineer, ctx.viewer]) {
      expect((await getJson(h, BATCHES, token)).statusCode).toBe(200);
    }
    for (const token of [ctx.auditor, ctx.viewer]) {
      const res = await postJson(h, BATCHES, token, batchBody());
      expect(res.statusCode).toBe(403);
    }
  });
});
