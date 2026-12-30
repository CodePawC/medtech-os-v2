/**
 * S5-a lifecycle API 集成测试（一）：维保计划/记录、强检、计量器具/校准。
 * 真实 PG app 角色 + buildApp + 会话；每步同事务写 audit + outbox；版本冲突 409、非法流转 422、404/400/422。
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { auditCount, outboxCount } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import {
  setupLifecycle,
  uniq,
  type LifecycleCtx,
  type MaintenancePlanItem,
  type MaintenanceRecordItem,
  type MandatoryItem,
  type InstrumentItem,
  type CalibrationItem,
} from './lifecycle-fixture.js';

let c: LifecycleCtx;
let h: LifecycleCtx['h'];
let admin: string;
let engineer: string;
let viewer: string;
let call: LifecycleCtx['call'];
let createPlan: LifecycleCtx['createPlan'];
let createMandatory: LifecycleCtx['createMandatory'];
let createInstrument: LifecycleCtx['createInstrument'];

beforeAll(async () => {
  c = await setupLifecycle();
  h = c.h;
  admin = c.admin;
  engineer = c.engineer;
  viewer = c.viewer;
  call = c.call;
  createPlan = c.createPlan;
  createMandatory = c.createMandatory;
  createInstrument = c.createInstrument;
});

afterAll(async () => {
  await h.close();
});

describe('lifecycle API：维保计划与记录', () => {
  it('维保计划：创建（version=1 active；审计/outbox）→ 编辑（409 旧版本）→ 停用 → 启用；列表筛选', async () => {
    const name = uniq('维保计划');
    const beforeAudit = await auditCount(h.pool, `entity = 'lifecycle_maintenance_plan' AND action = 'lifecycle.maintenance_plan_create'`, []);
    const beforeOutbox = await outboxCount(h.pool, `entity = 'lifecycle_maintenance_plan' AND event_type = 'lifecycle.maintenance_plan.created'`, []);
    const plan = await createPlan({ name, frequency: 'monthly', nextDueDate: '2027-01-31', description: ' 月度维保 ' });
    expect(plan).toMatchObject({
      name, equipmentId: c.equipmentId, equipmentName: '生命周期夹具 DR 主机', supplierId: c.supplierId, supplierName: '生命周期测试供应商',
      frequency: 'monthly', frequencyLabel: '每月', nextDueDate: '2027-01-31', description: '月度维保', status: 'active', statusLabel: '启用', version: 1,
    });
    expect(plan.overdue).toBe(false);
    expect(plan.id).toMatch(/^MP-[a-f0-9]{20}$/);
    expect(plan.createdAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(await auditCount(h.pool, `entity = 'lifecycle_maintenance_plan' AND entity_id = $1 AND action = 'lifecycle.maintenance_plan_create' AND entity_version = 1`, [plan.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'lifecycle_maintenance_plan' AND entity_id = $1 AND event_type = 'lifecycle.maintenance_plan.created' AND entity_version = 1`, [plan.id])).toBe(1);
    expect(await auditCount(h.pool, `entity = 'lifecycle_maintenance_plan' AND action = 'lifecycle.maintenance_plan_create'`, [])).toBe(beforeAudit + 1);
    expect(await outboxCount(h.pool, `entity = 'lifecycle_maintenance_plan' AND event_type = 'lifecycle.maintenance_plan.created'`, [])).toBe(beforeOutbox + 1);

    const detail = await call<{ item: MaintenancePlanItem }>('GET', `/api/v2/lifecycle/maintenance/plans/${plan.id}`, viewer);
    expect(detail.statusCode).toBe(200);
    expect(detail.body.data!.item).toMatchObject({ id: plan.id, name, version: 1 });

    const list = await call<{ items: MaintenancePlanItem[] }>('GET', `/api/v2/lifecycle/maintenance/plans?q=${encodeURIComponent(name)}&status=active&frequency=monthly&equipmentId=${c.equipmentId}`, viewer);
    expect(list.statusCode).toBe(200);
    expect(list.body.data!.items.map((i) => i.id)).toEqual([plan.id]);
    expect(list.body.meta).toMatchObject({ page: 1, pageSize: 20, total: 1 });
    const none = await call<{ items: MaintenancePlanItem[] }>('GET', `/api/v2/lifecycle/maintenance/plans?q=${encodeURIComponent(name)}&status=inactive`, viewer);
    expect(none.body.data!.items).toEqual([]);

    const upd = await call<{ item: MaintenancePlanItem }>('PUT', `/api/v2/lifecycle/maintenance/plans/${plan.id}`, engineer, {
      expectedVersion: 1, name: `${name}-改`, equipmentId: c.equipment2Id, frequency: 'annual', nextDueDate: '2028-02-29', description: '改为年度',
    });
    expect(upd.statusCode, JSON.stringify(upd.body)).toBe(200);
    expect(upd.body.data!.item).toMatchObject({ name: `${name}-改`, equipmentId: c.equipment2Id, supplierId: null, frequency: 'annual', frequencyLabel: '每年', nextDueDate: '2028-02-29', description: '改为年度', version: 2 });
    expect(await auditCount(h.pool, `entity = 'lifecycle_maintenance_plan' AND entity_id = $1 AND action = 'lifecycle.maintenance_plan_update' AND entity_version = 2`, [plan.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'lifecycle_maintenance_plan' AND entity_id = $1 AND event_type = 'lifecycle.maintenance_plan.updated' AND entity_version = 2`, [plan.id])).toBe(1);

    const stale = await call('PUT', `/api/v2/lifecycle/maintenance/plans/${plan.id}`, engineer, { expectedVersion: 1, name: '旧', equipmentId: c.equipmentId });
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error!.code).toBe(ERROR_CODES.VERSION_CONFLICT);

    const off = await call<{ item: MaintenancePlanItem }>('POST', `/api/v2/lifecycle/maintenance/plans/${plan.id}/status`, engineer, { expectedVersion: 2, status: 'inactive' });
    expect(off.statusCode, JSON.stringify(off.body)).toBe(200);
    expect(off.body.data!.item).toMatchObject({ status: 'inactive', statusLabel: '停用', version: 3 });
    expect(await outboxCount(h.pool, `entity = 'lifecycle_maintenance_plan' AND entity_id = $1 AND event_type = 'lifecycle.maintenance_plan.deactivated' AND entity_version = 3`, [plan.id])).toBe(1);
    // 同状态重复设置 → 422 STATE_INVALID_TRANSITION
    const same = await call('POST', `/api/v2/lifecycle/maintenance/plans/${plan.id}/status`, engineer, { expectedVersion: 3, status: 'inactive' });
    expect(same.statusCode).toBe(422);
    expect(same.body.error!.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
    const on = await call<{ item: MaintenancePlanItem }>('POST', `/api/v2/lifecycle/maintenance/plans/${plan.id}/status`, admin, { expectedVersion: 3, status: 'active' });
    expect(on.statusCode).toBe(200);
    expect(on.body.data!.item).toMatchObject({ status: 'active', version: 4 });
  });

  it('维保计划校验/错误：未知字段 400、404、FK 不存在 422 field=equipmentId/supplierId', async () => {
    const extra = await call('POST', '/api/v2/lifecycle/maintenance/plans', admin, { name: 'x', equipmentId: c.equipmentId, extra: 1 });
    expect(extra.statusCode).toBe(400);
    const bad = await call('POST', '/api/v2/lifecycle/maintenance/plans', admin, { name: '', equipmentId: c.equipmentId });
    expect(bad.statusCode).toBe(400);
    const nf = await call('GET', '/api/v2/lifecycle/maintenance/plans/MP-00000000000000000000', admin);
    expect(nf.statusCode).toBe(404);
    expect(nf.body.error!.code).toBe(ERROR_CODES.LIFECYCLE_RECORD_NOT_FOUND);
    const nfPut = await call('PUT', '/api/v2/lifecycle/maintenance/plans/MP-00000000000000000000', admin, { expectedVersion: 1, name: 'x', equipmentId: c.equipmentId });
    expect(nfPut.statusCode).toBe(404);
    const badEq = await call('POST', '/api/v2/lifecycle/maintenance/plans', admin, { name: 'x', equipmentId: 'EQ-NOT-EXIST-000001' });
    expect(badEq.statusCode).toBe(422);
    expect(badEq.body.error!.details).toMatchObject({ field: 'equipmentId' });
    const badSup = await call('POST', '/api/v2/lifecycle/maintenance/plans', admin, { name: 'x', equipmentId: c.equipmentId, supplierId: 'SUP-NOT-EXIST-000001' });
    expect(badSup.statusCode).toBe(422);
    expect(badSup.body.error!.details).toMatchObject({ field: 'supplierId' });
    const badId = await call('GET', '/api/v2/lifecycle/maintenance/plans/MP-bad', admin);
    expect(badId.statusCode).toBe(400);
  });

  it('维保记录：登记（completed；关联计划后更新计划下次到期日）；作废（completed → cancelled，再作废 422）；筛选', async () => {
    const plan = await createPlan({ name: uniq('记录计划'), frequency: 'monthly', nextDueDate: '2027-01-15' });
    const before = await outboxCount(h.pool, `entity = 'lifecycle_maintenance_record' AND event_type = 'lifecycle.maintenance_record.created'`, []);
    const rec = await call<{ item: MaintenanceRecordItem }>('POST', '/api/v2/lifecycle/maintenance/records', engineer, {
      planId: plan.id, equipmentId: c.equipmentId, maintenanceType: 'corrective', performedOn: '2026-03-10', performedByName: ' 李工 ', cost: 1250.5, summary: ' 更换球管 ',
    });
    expect(rec.statusCode, JSON.stringify(rec.body)).toBe(200);
    const item = rec.body.data!.item;
    expect(item).toMatchObject({
      planId: plan.id, planName: plan.name, equipmentId: c.equipmentId, maintenanceType: 'corrective', maintenanceTypeLabel: '故障维修',
      performedOn: '2026-03-10', performedByName: '李工', cost: '1250.50', summary: '更换球管', status: 'completed', statusLabel: '已完成', version: 1,
    });
    expect(item.id).toMatch(/^MR-[a-f0-9]{20}$/);
    expect(await auditCount(h.pool, `entity = 'lifecycle_maintenance_record' AND entity_id = $1 AND action = 'lifecycle.maintenance_record_create' AND entity_version = 1`, [item.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'lifecycle_maintenance_record' AND entity_id = $1 AND event_type = 'lifecycle.maintenance_record.created'`, [item.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'lifecycle_maintenance_record' AND event_type = 'lifecycle.maintenance_record.created'`, [])).toBe(before + 1);
    // 计划下次到期日 = performedOn + 1 个月（2026-04-10）
    const planAfter = await call<{ item: MaintenancePlanItem }>('GET', `/api/v2/lifecycle/maintenance/plans/${plan.id}`, admin);
    expect(planAfter.body.data!.item.nextDueDate).toBe('2026-04-10');

    const list = await call<{ items: MaintenanceRecordItem[] }>('GET', `/api/v2/lifecycle/maintenance/records?planId=${plan.id}&status=completed&q=${encodeURIComponent('球管')}`, viewer);
    expect(list.statusCode).toBe(200);
    expect(list.body.data!.items.map((i) => i.id)).toEqual([item.id]);

    const cancelled = await call<{ item: MaintenanceRecordItem }>('POST', `/api/v2/lifecycle/maintenance/records/${item.id}/cancel`, engineer, { expectedVersion: 1, note: '重复登记' });
    expect(cancelled.statusCode, JSON.stringify(cancelled.body)).toBe(200);
    expect(cancelled.body.data!.item).toMatchObject({ status: 'cancelled', statusLabel: '已作废', version: 2 });
    expect(await auditCount(h.pool, `entity = 'lifecycle_maintenance_record' AND entity_id = $1 AND action = 'lifecycle.maintenance_record_cancel' AND entity_version = 2`, [item.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'lifecycle_maintenance_record' AND entity_id = $1 AND event_type = 'lifecycle.maintenance_record.cancelled'`, [item.id])).toBe(1);
    const again = await call('POST', `/api/v2/lifecycle/maintenance/records/${item.id}/cancel`, engineer, { expectedVersion: 2 });
    expect(again.statusCode).toBe(422);
    expect(again.body.error!.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);

    // 无计划记录 + FK planId 不存在 422
    const noPlan = await call<{ item: MaintenanceRecordItem }>('POST', '/api/v2/lifecycle/maintenance/records', engineer, { equipmentId: c.equipmentId, performedOn: '2026-03-11' });
    expect(noPlan.statusCode).toBe(200);
    expect(noPlan.body.data!.item).toMatchObject({ planId: null, planName: '', maintenanceType: 'preventive', cost: '0.00', status: 'completed' });
    const badPlan = await call('POST', '/api/v2/lifecycle/maintenance/records', engineer, { equipmentId: c.equipmentId, performedOn: '2026-03-11', planId: 'MP-00000000000000000000' });
    expect(badPlan.statusCode).toBe(422);
    expect(badPlan.body.error!.details).toMatchObject({ field: 'planId' });
    const badCost = await call('POST', '/api/v2/lifecycle/maintenance/records', engineer, { equipmentId: c.equipmentId, performedOn: '2026-03-11', cost: '-1' });
    expect(badCost.statusCode).toBe(400);
  });
});

describe('lifecycle API：强检与计量', () => {
  it('强检：创建 → 登记检定（按周期算下次到期）→ 标记超期 → 恢复？→ 停用 → 恢复计划；非法动作 422', async () => {
    const m = await createMandatory({ inspectionType: uniq('压力容器'), cycleMonths: 6 });
    expect(m).toMatchObject({ status: 'planned', statusLabel: '计划中', result: 'pending', resultLabel: '待检定', cycleMonths: 6, overdue: false, version: 1 });
    expect(m.id).toMatch(/^SI-[a-f0-9]{20}$/);
    expect(await auditCount(h.pool, `entity = 'lifecycle_mandatory_inspection' AND entity_id = $1 AND action = 'lifecycle.mandatory_create'`, [m.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'lifecycle_mandatory_inspection' AND entity_id = $1 AND event_type = 'lifecycle.mandatory_inspection.created'`, [m.id])).toBe(1);

    // 登记检定：2026-01-31 + 6 个月 → 2026-07-31
    const rec = await call<{ item: MandatoryItem }>('POST', `/api/v2/lifecycle/mandatory/${m.id}/record`, engineer, {
      expectedVersion: 1, inspectedOn: '2026-01-31', result: 'passed', certificateNo: 'CERT-001', agencyName: '市特检院', note: '合格',
    });
    expect(rec.statusCode, JSON.stringify(rec.body)).toBe(200);
    expect(rec.body.data!.item).toMatchObject({
      status: 'certified', statusLabel: '已检定', result: 'passed', resultLabel: '合格', lastInspectedOn: '2026-01-31', nextDueOn: '2026-07-31',
      certificateNo: 'CERT-001', agencyName: '市特检院', note: '合格', version: 2,
    });
    expect(await auditCount(h.pool, `entity = 'lifecycle_mandatory_inspection' AND entity_id = $1 AND action = 'lifecycle.mandatory_record' AND entity_version = 2`, [m.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'lifecycle_mandatory_inspection' AND entity_id = $1 AND event_type = 'lifecycle.mandatory_inspection.certified' AND entity_version = 2`, [m.id])).toBe(1);

    // 停用（certified → suspended）
    const sus = await call<{ item: MandatoryItem }>('POST', `/api/v2/lifecycle/mandatory/${m.id}/suspend`, engineer, { expectedVersion: 2, note: '设备封存' });
    expect(sus.statusCode, JSON.stringify(sus.body)).toBe(200);
    expect(sus.body.data!.item).toMatchObject({ status: 'suspended', statusLabel: '已停用', version: 3 });
    // suspended 不可登记检定/标记超期 → 422
    for (const [suffix, body] of [['record', { expectedVersion: 3, inspectedOn: '2026-02-01', result: 'passed' }], ['overdue', { expectedVersion: 3 }]] as const) {
      const bad = await call('POST', `/api/v2/lifecycle/mandatory/${m.id}/${suffix}`, engineer, body);
      expect(bad.statusCode, suffix).toBe(422);
      expect(bad.body.error!.code, suffix).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
    }
    // 恢复计划（suspended → planned）
    const res = await call<{ item: MandatoryItem }>('POST', `/api/v2/lifecycle/mandatory/${m.id}/resume`, engineer, { expectedVersion: 3 });
    expect(res.statusCode).toBe(200);
    expect(res.body.data!.item).toMatchObject({ status: 'planned', version: 4 });
    // 标记超期（planned → overdue）
    const od = await call<{ item: MandatoryItem }>('POST', `/api/v2/lifecycle/mandatory/${m.id}/overdue`, engineer, { expectedVersion: 4 });
    expect(od.statusCode).toBe(200);
    expect(od.body.data!.item).toMatchObject({ status: 'overdue', statusLabel: '已超期', version: 5 });
    // 已超期再标记超期 → 422
    const od2 = await call('POST', `/api/v2/lifecycle/mandatory/${m.id}/overdue`, engineer, { expectedVersion: 5 });
    expect(od2.statusCode).toBe(422);
    // 编辑（同状态 overdue 合法；跨状态按 TRANSITIONS：overdue → certified 合法）
    const upd = await call<{ item: MandatoryItem }>('PUT', `/api/v2/lifecycle/mandatory/${m.id}`, engineer, {
      expectedVersion: 5, equipmentId: c.equipmentId, inspectionType: '压力容器定期检验', cycleMonths: 12, status: 'certified', result: 'failed', lastInspectedOn: '2026-01-31', nextDueOn: '2027-01-31',
    });
    expect(upd.statusCode, JSON.stringify(upd.body)).toBe(200);
    expect(upd.body.data!.item).toMatchObject({ status: 'certified', result: 'failed', resultLabel: '不合格', cycleMonths: 12, version: 6 });
    // 编辑非法跨状态：certified → planned → 422
    const badUpd = await call('PUT', `/api/v2/lifecycle/mandatory/${m.id}`, engineer, {
      expectedVersion: 6, equipmentId: c.equipmentId, inspectionType: 'x', status: 'planned',
    });
    expect(badUpd.statusCode).toBe(422);
    expect(badUpd.body.error!.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
    // 旧版本 409
    const stale = await call('POST', `/api/v2/lifecycle/mandatory/${m.id}/suspend`, engineer, { expectedVersion: 1 });
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error!.code).toBe(ERROR_CODES.VERSION_CONFLICT);
  });

  it('强检校验/列表/404：日期先后 400、未知字段 400、筛选、不存在 404', async () => {
    const bad = await call('POST', '/api/v2/lifecycle/mandatory', admin, { equipmentId: c.equipmentId, inspectionType: 'x', lastInspectedOn: '2026-06-01', nextDueOn: '2026-05-01' });
    expect(bad.statusCode).toBe(400);
    const extra = await call('POST', '/api/v2/lifecycle/mandatory', admin, { equipmentId: c.equipmentId, inspectionType: 'x', extra: 1 });
    expect(extra.statusCode).toBe(400);
    const nf = await call('GET', '/api/v2/lifecycle/mandatory/SI-00000000000000000000', admin);
    expect(nf.statusCode).toBe(404);
    expect(nf.body.error!.code).toBe(ERROR_CODES.LIFECYCLE_RECORD_NOT_FOUND);
    const nfAct = await call('POST', '/api/v2/lifecycle/mandatory/SI-00000000000000000000/suspend', admin, { expectedVersion: 1 });
    expect(nfAct.statusCode).toBe(404);
    const type = uniq('强检筛选');
    const m = await createMandatory({ inspectionType: type, nextDueOn: '2020-01-01' });
    // 超期由 nextDueOn < 今天 推导（planned 且未停用）
    expect(m.overdue).toBe(true);
    const list = await call<{ items: MandatoryItem[] }>('GET', `/api/v2/lifecycle/mandatory?q=${encodeURIComponent(type)}&status=planned&equipmentId=${c.equipmentId}`, viewer);
    expect(list.statusCode).toBe(200);
    expect(list.body.data!.items.map((i) => i.id)).toEqual([m.id]);
  });

  it('计量器具：创建（code 唯一）→ 校准登记（同步 last/next 到期）→ 停用/启用；校准列表分页；错误', async () => {
    const code = uniq('MI').slice(0, 28);
    const inst = await createInstrument({ code, name: '电子血压计', model: 'HEM-100', rangeText: '0-300mmHg', accuracyClass: '±3mmHg', calibrationCycleMonths: 12 });
    expect(inst).toMatchObject({
      code, name: '电子血压计', equipmentId: c.equipmentId, departmentId: c.departmentId, model: 'HEM-100', rangeText: '0-300mmHg', accuracyClass: '±3mmHg',
      calibrationCycleMonths: 12, lastCalibratedOn: null, nextDueOn: null, status: 'active', statusLabel: '在用', overdue: false, version: 1,
    });
    expect(inst.id).toMatch(/^MI-[a-f0-9]{20}$/);
    expect(await auditCount(h.pool, `entity = 'lifecycle_measuring_instrument' AND entity_id = $1 AND action = 'lifecycle.instrument_create'`, [inst.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'lifecycle_measuring_instrument' AND entity_id = $1 AND event_type = 'lifecycle.measuring_instrument.created'`, [inst.id])).toBe(1);

    const cal = await call<{ item: CalibrationItem }>('POST', `/api/v2/lifecycle/instruments/${inst.id}/calibrations`, engineer, {
      calibratedOn: '2026-01-31', result: 'adjusted', certificateNo: 'CAL-001', agencyName: '计量院', cost: 88.5, calibratedByName: '王工', note: '调整',
    });
    expect(cal.statusCode, JSON.stringify(cal.body)).toBe(200);
    expect(cal.body.data!.item).toMatchObject({
      instrumentId: inst.id, calibratedOn: '2026-01-31', result: 'adjusted', resultLabel: '调整后合格', certificateNo: 'CAL-001', agencyName: '计量院',
      cost: '88.50', calibratedByName: '王工', note: '调整', version: 1,
    });
    expect(cal.body.data!.item.id).toMatch(/^CR-[a-f0-9]{20}$/);
    expect(await auditCount(h.pool, `entity = 'lifecycle_calibration_record' AND entity_id = $1 AND action = 'lifecycle.calibration_create'`, [cal.body.data!.item.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'lifecycle_calibration_record' AND entity_id = $1 AND event_type = 'lifecycle.calibration_record.created'`, [cal.body.data!.item.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'lifecycle_measuring_instrument' AND entity_id = $1 AND event_type = 'lifecycle.measuring_instrument.calibrated'`, [inst.id])).toBe(1);

    // 器具同步 last/next 到期（2026-01-31 + 12 → 2027-01-31；version 1 → 2）
    const after = await call<{ item: InstrumentItem }>('GET', `/api/v2/lifecycle/instruments/${inst.id}`, viewer);
    expect(after.body.data!.item).toMatchObject({ lastCalibratedOn: '2026-01-31', nextDueOn: '2027-01-31', version: 2 });

    const cals = await call<{ items: CalibrationItem[] }>('GET', `/api/v2/lifecycle/instruments/${inst.id}/calibrations?page=1&pageSize=10`, viewer);
    expect(cals.statusCode).toBe(200);
    expect(cals.body.data!.items.map((i) => i.id)).toEqual([cal.body.data!.item.id]);
    expect(cals.body.meta).toMatchObject({ page: 1, pageSize: 10, total: 1 });

    // 停用（active → retired）→ 启用
    const off = await call<{ item: InstrumentItem }>('POST', `/api/v2/lifecycle/instruments/${inst.id}/status`, engineer, { expectedVersion: 2, status: 'retired' });
    expect(off.statusCode).toBe(200);
    expect(off.body.data!.item).toMatchObject({ status: 'retired', statusLabel: '停用', version: 3 });
    const same = await call('POST', `/api/v2/lifecycle/instruments/${inst.id}/status`, engineer, { expectedVersion: 3, status: 'retired' });
    expect(same.statusCode).toBe(422);
    const on = await call<{ item: InstrumentItem }>('POST', `/api/v2/lifecycle/instruments/${inst.id}/status`, engineer, { expectedVersion: 3, status: 'active' });
    expect(on.statusCode).toBe(200);
    expect(on.body.data!.item).toMatchObject({ status: 'active', version: 4 });

    // 编辑（expectedVersion 乐观锁）
    const upd = await call<{ item: InstrumentItem }>('PUT', `/api/v2/lifecycle/instruments/${inst.id}`, engineer, {
      expectedVersion: 4, code, name: '电子血压计-改', equipmentId: c.equipment2Id, departmentId: c.department2Id, calibrationCycleMonths: 6, status: 'active',
    });
    expect(upd.statusCode, JSON.stringify(upd.body)).toBe(200);
    expect(upd.body.data!.item).toMatchObject({ name: '电子血压计-改', equipmentId: c.equipment2Id, departmentId: c.department2Id, calibrationCycleMonths: 6, version: 5 });

    // code 唯一 422（withPgErrors 23505 → 编码已存在 field=code）
    const dup = await call('POST', '/api/v2/lifecycle/instruments', engineer, { code, name: '重复编码' });
    expect(dup.statusCode).toBe(422);
    expect(dup.body.error!.details).toMatchObject({ field: 'code' });
    // 校准目标不存在 404；日期先后 400；列表筛选
    const nf = await call('POST', '/api/v2/lifecycle/instruments/MI-00000000000000000000/calibrations', engineer, { calibratedOn: '2026-03-01' });
    expect(nf.statusCode).toBe(404);
    expect(nf.body.error!.code).toBe(ERROR_CODES.LIFECYCLE_RECORD_NOT_FOUND);
    const badDate = await call('POST', `/api/v2/lifecycle/instruments/${inst.id}/calibrations`, engineer, { calibratedOn: '2026-02-30' });
    expect(badDate.statusCode).toBe(400);
    const list = await call<{ items: InstrumentItem[] }>('GET', `/api/v2/lifecycle/instruments?q=${encodeURIComponent(code)}&status=active&departmentId=${c.department2Id}`, viewer);
    expect(list.statusCode).toBe(200);
    expect(list.body.data!.items.map((i) => i.id)).toEqual([inst.id]);
  });
});
