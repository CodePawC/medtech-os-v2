import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHarness, login, type TestHarness } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import {
  API_BASE,
  countRows,
  createEquipment,
  getJson,
  itemOf,
  postJson,
  setupMasterData,
  type ChangeItem,
  type EquipmentItem,
  type NmeTestContext,
} from './non-medical-equipment-fixture.js';

/**
 * non-medical-equipment 集成测试（设备变动单）：
 * 1) 新建变动单（pending；transfer/assign 必填目标；设备不存在 404；类型非法 400）；列表筛选/分页；详情 404；
 * 2) approve：六种类型（transfer/assign/return/repair/scrap/dispose）同事务执行设备字段变更 + 设备 version+1 +
 *    履历 action='change' + 审计/outbox；仅 pending 可批准；
 * 3) reject / cancel：仅 pending；记录 decided_by/decided_at/decision_comment；已决策 422；
 * 4) 审批时状态机/目标校验失败（retired 不可送修；重复 repair 422）不落任何变更。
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

const CHANGES = `${API_BASE}/changes`;

async function createChange(overrides: Record<string, unknown>, idem?: string): Promise<ChangeItem> {
  const body = { reason: '变动原因', ...overrides };
  return itemOf<ChangeItem>(await postJson(h, CHANGES, ctx.engineer, body, idem), 'createChange');
}

async function decide(id: string, action: 'approve' | 'reject' | 'cancel', payload: Record<string, unknown>) {
  return postJson(h, `${CHANGES}/${id}/${action}`, ctx.engineer, payload);
}

async function eqDetail(id: string): Promise<EquipmentItem> {
  return itemOf<EquipmentItem>(await getJson(h, `${API_BASE}/${id}`, ctx.viewer));
}

async function eqHistory(id: string) {
  const res = await getJson(h, `${API_BASE}/${id}/history`, ctx.viewer);
  expect(res.statusCode, res.body).toBe(200);
  return (res.json() as { data: { items: Array<{ action: string; equipmentVersion: number; fromStatus: string | null; toStatus: string; comment: string; operatorId: string }> } }).data.items;
}

describe('non-medical-equipment 集成：设备变动单', () => {
  it('创建变动单（pending）→ 详情 → 列表筛选/分页 → 审计/outbox；校验与 404/400', async () => {
    const eq = await createEquipment(ctx);
    const created = await postJson(h, CHANGES, ctx.engineer, { equipmentId: eq.id, changeType: 'transfer', toDepartmentId: ctx.depId2, reason: ' 科室调整 ' });
    expect(created.statusCode, created.body).toBe(200);
    const c = itemOf<ChangeItem>(created);
    expect(c.id).toMatch(/^NEC-[A-Za-z0-9]{20}$/);
    expect(c).toMatchObject({
      equipmentId: eq.id,
      equipmentAssetCode: eq.assetCode,
      equipmentName: eq.name,
      changeType: 'transfer',
      changeTypeLabel: '科室调拨',
      fromDepartmentId: ctx.depId,
      fromDepartmentName: '非医测试科室A',
      toDepartmentId: ctx.depId2,
      toDepartmentName: '非医测试科室B',
      fromStaffId: ctx.staffId,
      reason: '科室调整',
      status: 'pending',
      statusLabel: '待审批',
      requestedBy: 'USR-T-ENG',
      decidedBy: null,
      decidedAt: null,
      decisionComment: '',
      version: 1,
    });

    expect(itemOf<ChangeItem>(await getJson(h, `${CHANGES}/${c.id}`, ctx.viewer))).toMatchObject({ id: c.id, status: 'pending' });

    const list = await getJson(h, `${CHANGES}?q=${encodeURIComponent(eq.assetCode)}&equipmentId=${eq.id}&changeType=transfer&status=pending&page=1&pageSize=5`, ctx.viewer);
    expect(list.statusCode).toBe(200);
    const lb = list.json() as { data: { items: ChangeItem[] }; meta: { page: number; pageSize: number; total: number } };
    expect(lb.meta).toEqual({ page: 1, pageSize: 5, total: 1 });
    expect(lb.data.items[0]?.id).toBe(c.id);

    const audits = await h.pool.query(`SELECT action, entity FROM audit_logs WHERE entity_id = $1 ORDER BY id`, [c.id]);
    expect(audits.rows).toEqual([{ action: 'non_medical_equipment_change.create', entity: 'non_medical_equipment_change' }]);
    const outbox = await h.pool.query(`SELECT event_type, entity FROM outbox_events WHERE entity_id = $1 ORDER BY id`, [c.id]);
    expect(outbox.rows).toEqual([{ event_type: 'non_medical_equipment_change.created', entity: 'non_medical_equipment_change' }]);

    // 校验：transfer 缺 toDepartmentId / assign 缺 toStaffId → 422；未知类型/未知字段 400；设备不存在 404
    const noDep = await postJson(h, CHANGES, ctx.engineer, { equipmentId: eq.id, changeType: 'transfer', reason: '调拨' });
    expect(noDep.statusCode).toBe(422);
    expect(noDep.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VALIDATION_ERROR, details: { field: 'toDepartmentId' } } });
    const noStaff = await postJson(h, CHANGES, ctx.engineer, { equipmentId: eq.id, changeType: 'assign', reason: '指派' });
    expect(noStaff.statusCode).toBe(422);
    expect(noStaff.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VALIDATION_ERROR, details: { field: 'toStaffId' } } });
    expect((await postJson(h, CHANGES, ctx.engineer, { equipmentId: eq.id, changeType: 'move', reason: 'x' })).statusCode).toBe(400);
    expect((await postJson(h, CHANGES, ctx.engineer, { equipmentId: eq.id, changeType: 'repair', reason: 'x', extra: 1 })).statusCode).toBe(400);
    expect((await postJson(h, CHANGES, ctx.engineer, { equipmentId: eq.id, changeType: 'repair', reason: '' })).statusCode).toBe(400);
    const missingEq = await postJson(h, CHANGES, ctx.engineer, { equipmentId: 'NME-00000000000000000000', changeType: 'repair', reason: '送修' });
    expect(missingEq.statusCode).toBe(404);
    expect(missingEq.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.NON_MEDICAL_EQUIPMENT_NOT_FOUND } });

    const missing = await getJson(h, `${CHANGES}/NEC-00000000000000000000`, ctx.viewer);
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.NON_MEDICAL_EQUIPMENT_CHANGE_NOT_FOUND } });
  });

  it('approve transfer：改 department_id，设备 version+1，履历 action=change，审计/outbox；变动单 approved', async () => {
    const eq = await createEquipment(ctx);
    const c = await createChange({ equipmentId: eq.id, changeType: 'transfer', toDepartmentId: ctx.depId2, reason: '科室调整' });
    const res = await decide(c.id, 'approve', { expectedVersion: 1, decisionComment: '同意调拨' });
    expect(res.statusCode, res.body).toBe(200);
    const after = itemOf<ChangeItem>(res);
    expect(after).toMatchObject({ status: 'approved', statusLabel: '已批准', decidedBy: 'USR-T-ENG', decisionComment: '同意调拨', version: 2 });
    expect(after.decidedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);

    const eq2 = await eqDetail(eq.id);
    expect(eq2).toMatchObject({ version: 2, status: 'in_stock', departmentId: ctx.depId2, departmentName: '非医测试科室B', responsibleStaffId: ctx.staffId });

    const hist = await eqHistory(eq.id);
    expect(hist).toHaveLength(2);
    expect(hist[1]).toMatchObject({ action: 'change', equipmentVersion: 2, fromStatus: 'in_stock', toStatus: 'in_stock', operatorId: 'USR-T-ENG' });
    expect(hist[1]?.comment).toBe(`变动单 ${c.id} 审批通过：同意调拨`);

    const audits = await h.pool.query(`SELECT action, entity, entity_version FROM audit_logs WHERE entity_id IN ($1, $2) ORDER BY id`, [c.id, eq.id]);
    expect(audits.rows).toEqual([
      { action: 'non_medical_equipment.create', entity: 'non_medical_equipment', entity_version: 1 },
      { action: 'non_medical_equipment_change.create', entity: 'non_medical_equipment_change', entity_version: 1 },
      { action: 'non_medical_equipment_change.approve', entity: 'non_medical_equipment_change', entity_version: 2 },
    ]);
    const outbox = await h.pool.query(`SELECT event_type, entity, entity_id FROM outbox_events WHERE entity_id IN ($1, $2) ORDER BY id`, [c.id, eq.id]);
    expect(outbox.rows).toEqual([
      { event_type: 'non_medical_equipment.created', entity: 'non_medical_equipment', entity_id: eq.id },
      { event_type: 'non_medical_equipment_change.created', entity: 'non_medical_equipment_change', entity_id: c.id },
      { event_type: 'non_medical_equipment_change.approved', entity: 'non_medical_equipment_change', entity_id: c.id },
      { event_type: 'non_medical_equipment.changed', entity: 'non_medical_equipment', entity_id: eq.id },
    ]);
  });

  it('approve assign / return / repair / scrap / dispose：各自效果与状态机', async () => {
    // assign：改 responsible_staff_id
    const eqA = await createEquipment(ctx);
    const cA = await createChange({ equipmentId: eqA.id, changeType: 'assign', toStaffId: ctx.staffId2, reason: '更换责任人' });
    expect(itemOf<ChangeItem>(await decide(cA.id, 'approve', { expectedVersion: 1 }))).toMatchObject({ status: 'approved', decidedBy: 'USR-T-ENG' });
    expect(await eqDetail(eqA.id)).toMatchObject({ version: 2, responsibleStaffId: ctx.staffId2, responsibleStaffName: '非医责任人乙', departmentId: ctx.depId, status: 'in_stock' });

    // return：清 department/staff
    const eqR = await createEquipment(ctx);
    const cR = await createChange({ equipmentId: eqR.id, changeType: 'return', reason: '退库归还' });
    expect(itemOf<ChangeItem>(await decide(cR.id, 'approve', { expectedVersion: 1 }))).toMatchObject({ status: 'approved' });
    expect(await eqDetail(eqR.id)).toMatchObject({ version: 2, departmentId: null, departmentName: null, responsibleStaffId: null, responsibleStaffName: null, status: 'in_stock' });
    const histR = await eqHistory(eqR.id);
    expect(histR[1]?.comment).toBe(`变动单 ${cR.id} 审批通过：退库归还`);

    // repair → under_repair
    const eqF = await createEquipment(ctx);
    const cF = await createChange({ equipmentId: eqF.id, changeType: 'repair', reason: '故障送修' });
    expect(itemOf<ChangeItem>(await decide(cF.id, 'approve', { expectedVersion: 1 }))).toMatchObject({ status: 'approved' });
    expect(await eqDetail(eqF.id)).toMatchObject({ version: 2, status: 'under_repair', statusLabel: '维修中' });
    const histF = await eqHistory(eqF.id);
    expect(histF[1]).toMatchObject({ action: 'change', fromStatus: 'in_stock', toStatus: 'under_repair' });

    // repair 重复（设备已处于 under_repair）→ 审批 422 LEDGER_INVALID_STATE，不写设备履历
    const cF2 = await createChange({ equipmentId: eqF.id, changeType: 'repair', reason: '再次送修' });
    const dupRepair = await decide(cF2.id, 'approve', { expectedVersion: 1 });
    expect(dupRepair.statusCode).toBe(422);
    expect(dupRepair.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });
    expect(await eqDetail(eqF.id)).toMatchObject({ version: 2, status: 'under_repair' });
    expect(await eqHistory(eqF.id)).toHaveLength(2);
    expect(itemOf<ChangeItem>(await getJson(h, `${CHANGES}/${cF2.id}`, ctx.viewer))).toMatchObject({ status: 'pending', version: 1 });

    // scrap → retired；retired 不可 repair（422）；retired 可 dispose → disposed
    const eqS = await createEquipment(ctx);
    const cS = await createChange({ equipmentId: eqS.id, changeType: 'scrap', reason: '报废' });
    expect(itemOf<ChangeItem>(await decide(cS.id, 'approve', { expectedVersion: 1 }))).toMatchObject({ status: 'approved' });
    expect(await eqDetail(eqS.id)).toMatchObject({ version: 2, status: 'retired', statusLabel: '已报废' });
    const cRepairRetired = await createChange({ equipmentId: eqS.id, changeType: 'repair', reason: '送修' });
    const badRepair = await decide(cRepairRetired.id, 'approve', { expectedVersion: 1 });
    expect(badRepair.statusCode).toBe(422);
    expect(badRepair.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });
    const cDisp = await createChange({ equipmentId: eqS.id, changeType: 'dispose', reason: '处置' });
    expect(itemOf<ChangeItem>(await decide(cDisp.id, 'approve', { expectedVersion: 1 }))).toMatchObject({ status: 'approved' });
    expect(await eqDetail(eqS.id)).toMatchObject({ version: 3, status: 'disposed', statusLabel: '已处置' });
    const histS = await eqHistory(eqS.id);
    expect(histS.map((x) => x.action)).toEqual(['create', 'change', 'change']);
    expect(histS.map((x) => x.toStatus)).toEqual(['in_stock', 'retired', 'disposed']);
  });

  it('reject / cancel：仅 pending 可决策；记录 decided_by/decided_at/decision_comment；已决策再决策 422；版本冲突 409', async () => {
    const eq = await createEquipment(ctx);
    const c1 = await createChange({ equipmentId: eq.id, changeType: 'repair', reason: '送修1' });
    const rej = await decide(c1.id, 'reject', { expectedVersion: 1, decisionComment: '资料不全' });
    expect(rej.statusCode, rej.body).toBe(200);
    expect(itemOf<ChangeItem>(rej)).toMatchObject({ status: 'rejected', statusLabel: '已驳回', decidedBy: 'USR-T-ENG', decisionComment: '资料不全', version: 2 });

    const audits = await h.pool.query(`SELECT action, entity_version FROM audit_logs WHERE entity = 'non_medical_equipment_change' AND entity_id = $1 ORDER BY id`, [c1.id]);
    expect(audits.rows).toEqual([
      { action: 'non_medical_equipment_change.create', entity_version: 1 },
      { action: 'non_medical_equipment_change.reject', entity_version: 2 },
    ]);
    const outbox = await h.pool.query(`SELECT event_type FROM outbox_events WHERE entity = 'non_medical_equipment_change' AND entity_id = $1 ORDER BY id`, [c1.id]);
    expect(outbox.rows.map((r) => r.event_type)).toEqual(['non_medical_equipment_change.created', 'non_medical_equipment_change.rejected']);

    for (const action of ['approve', 'reject', 'cancel'] as const) {
      const again = await decide(c1.id, action, { expectedVersion: 2 });
      expect(again.statusCode, action).toBe(422);
      expect(again.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });
    }
    // 设备未被改动、无 change 履历
    expect(await eqDetail(eq.id)).toMatchObject({ version: 1, status: 'in_stock' });
    expect(await eqHistory(eq.id)).toHaveLength(1);

    const c2 = await createChange({ equipmentId: eq.id, changeType: 'repair', reason: '送修2' });
    const stale = await decide(c2.id, 'approve', { expectedVersion: 9 });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VERSION_CONFLICT } });

    const cancel = await decide(c2.id, 'cancel', { expectedVersion: 1, decisionComment: '申请人撤回' });
    expect(cancel.statusCode, cancel.body).toBe(200);
    expect(itemOf<ChangeItem>(cancel)).toMatchObject({ status: 'cancelled', statusLabel: '已取消', decidedBy: 'USR-T-ENG', decisionComment: '申请人撤回', version: 2 });
    const outbox2 = await h.pool.query(`SELECT event_type FROM outbox_events WHERE entity = 'non_medical_equipment_change' AND entity_id = $1 ORDER BY id`, [c2.id]);
    expect(outbox2.rows.map((r) => r.event_type)).toEqual(['non_medical_equipment_change.created', 'non_medical_equipment_change.cancelled']);

    const missing = await decide('NEC-00000000000000000000', 'approve', { expectedVersion: 1 });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.NON_MEDICAL_EQUIPMENT_CHANGE_NOT_FOUND } });
    expect(await countRows(h.pool, `SELECT count(*)::int AS c FROM non_medical_equipment_history WHERE non_medical_equipment_id = $1 AND action = 'change'`, [eq.id])).toBe(0);
  });

  it('权限：viewer/auditor 可读变动单、写 403；匿名 401', async () => {
    expect((await h.app.inject({ method: 'GET', url: CHANGES })).statusCode).toBe(401);
    for (const token of [ctx.admin, ctx.auditor, ctx.engineer, ctx.viewer]) {
      expect((await getJson(h, CHANGES, token)).statusCode).toBe(200);
    }
    const eq = await createEquipment(ctx);
    for (const token of [ctx.auditor, ctx.viewer]) {
      const res = await postJson(h, CHANGES, token, { equipmentId: eq.id, changeType: 'repair', reason: 'x' });
      expect(res.statusCode).toBe(403);
    }
    const c = await createChange({ equipmentId: eq.id, changeType: 'repair', reason: '权限测试' });
    for (const token of [ctx.auditor, ctx.viewer]) {
      const res = await postJson(h, `${CHANGES}/${c.id}/approve`, token, { expectedVersion: 1 });
      expect(res.statusCode).toBe(403);
    }
  });
});
