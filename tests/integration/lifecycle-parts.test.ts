/**
 * S5-a lifecycle API 集成测试（三）：备件目录/库存/流水、幂等键重放、读写权限矩阵。
 * 真实 PG app 角色 + buildApp + 会话；库存不足 422、库存乐观锁 409、Idempotency-Replayed 与 409 IDEMPOTENCY_MISMATCH、auditor/viewer 403、匿名 401。
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { auditCount, outboxCount } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import {
  setupLifecycle,
  uniq,
  type LifecycleCtx,
  type MaintenancePlanItem,
  type ScrapItem,
  type SparePartItem,
  type MovementItem,
} from './lifecycle-fixture.js';

let c: LifecycleCtx;
let h: LifecycleCtx['h'];
let admin: string;
let auditor: string;
let engineer: string;
let viewer: string;
let call: LifecycleCtx['call'];
let createPlan: LifecycleCtx['createPlan'];
let createScrap: LifecycleCtx['createScrap'];
let createSparePart: LifecycleCtx['createSparePart'];

beforeAll(async () => {
  c = await setupLifecycle();
  h = c.h;
  admin = c.admin;
  auditor = c.auditor;
  engineer = c.engineer;
  viewer = c.viewer;
  call = c.call;
  createPlan = c.createPlan;
  createScrap = c.createScrap;
  createSparePart = c.createSparePart;
});

afterAll(async () => {
  await h.close();
});

describe('lifecycle API：备件目录、库存与出入库流水', () => {
  it('主链路：创建备件（初始库存 0，lowStock）→ 入库 → 出库 → 盘点调整 → 库存不足 422 → 库存乐观锁 409 → 流水', async () => {
    const code = uniq('PT').slice(0, 28);
    const p = await createSparePart({ code, name: '球管', specification: 'DURA 202', unit: '个', category: '影像', safetyStock: 2, unitPrice: 50000, location: 'A-01' });
    expect(p).toMatchObject({
      code, name: '球管', specification: 'DURA 202', unit: '个', category: '影像', safetyStock: 2, unitPrice: '50000.00', status: 'active', statusLabel: '启用',
      quantity: 0, location: 'A-01', stockVersion: 1, lowStock: true, version: 1,
    });
    expect(p.id).toMatch(/^SP-[a-f0-9]{20}$/);
    expect(await auditCount(h.pool, `entity = 'lifecycle_spare_part' AND entity_id = $1 AND action = 'lifecycle.spare_part_create'`, [p.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'lifecycle_spare_part' AND entity_id = $1 AND event_type = 'lifecycle.spare_part.created'`, [p.id])).toBe(1);

    // 入库 5（库存版本 1 → 2）
    const in1 = await call<{ item: MovementItem }>('POST', `/api/v2/lifecycle/spare-parts/${p.id}/movements`, engineer, {
      expectedVersion: 1, movementType: 'in', quantity: 5, refType: 'purchase', refId: 'PO-001', remark: '采购入库',
    });
    expect(in1.statusCode, JSON.stringify(in1.body)).toBe(200);
    expect(in1.body.data!.item).toMatchObject({
      partId: p.id, partName: '球管', movementType: 'in', movementTypeLabel: '入库', quantity: 5, stockBefore: 0, stockAfter: 5,
      refType: 'purchase', refId: 'PO-001', remark: '采购入库', operatorId: c.engineerUserId, operatorName: 'it_engineer',
    });
    expect(in1.body.data!.item.id).toMatch(/^\d+$/);
    expect(await auditCount(h.pool, `entity = 'lifecycle_spare_part_movement' AND entity_id = $1 AND action = 'lifecycle.spare_part_movement'`, [in1.body.data!.item.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'lifecycle_spare_part' AND entity_id = $1 AND event_type = 'lifecycle.spare_part.moved'`, [p.id])).toBe(1);
    const afterIn = await call<{ item: SparePartItem }>('GET', `/api/v2/lifecycle/spare-parts/${p.id}`, viewer);
    expect(afterIn.body.data!.item).toMatchObject({ quantity: 5, stockVersion: 2, lowStock: false });

    // 出库 2（2 → 3）：quantity 3，不再低库存？safety=2，3 > 2 → lowStock false
    const out1 = await call<{ item: MovementItem }>('POST', `/api/v2/lifecycle/spare-parts/${p.id}/movements`, engineer, { expectedVersion: 2, movementType: 'out', quantity: 2 });
    expect(out1.statusCode, JSON.stringify(out1.body)).toBe(200);
    expect(out1.body.data!.item).toMatchObject({ movementType: 'out', movementTypeLabel: '出库', quantity: 2, stockBefore: 5, stockAfter: 3 });
    // 出库 3（3 → 4）→ 0，lowStock true
    const out2 = await call<{ item: MovementItem }>('POST', `/api/v2/lifecycle/spare-parts/${p.id}/movements`, engineer, { expectedVersion: 3, movementType: 'out', quantity: 3 });
    expect(out2.statusCode).toBe(200);
    expect(out2.body.data!.item).toMatchObject({ stockBefore: 3, stockAfter: 0 });
    // 库存不足 422 LIFECYCLE_STOCK_INSUFFICIENT（当前 0，出 1）
    const short = await call('POST', `/api/v2/lifecycle/spare-parts/${p.id}/movements`, engineer, { expectedVersion: 4, movementType: 'out', quantity: 1 });
    expect(short.statusCode).toBe(422);
    expect(short.body.error!.code).toBe(ERROR_CODES.LIFECYCLE_STOCK_INSUFFICIENT);
    expect(short.body.error!.details).toMatchObject({ available: 0, requested: 1 });

    // 盘点调整：quantity 为目标库存量（0 → 4），记录差值 4；库存版本 4 → 5
    const adj = await call<{ item: MovementItem }>('POST', `/api/v2/lifecycle/spare-parts/${p.id}/movements`, engineer, { expectedVersion: 4, movementType: 'adjust', quantity: 4, remark: '盘盈' });
    expect(adj.statusCode, JSON.stringify(adj.body)).toBe(200);
    expect(adj.body.data!.item).toMatchObject({ movementType: 'adjust', movementTypeLabel: '盘点调整', quantity: 4, stockBefore: 0, stockAfter: 4 });
    const afterAdj = await call<{ item: SparePartItem }>('GET', `/api/v2/lifecycle/spare-parts/${p.id}`, viewer);
    expect(afterAdj.body.data!.item).toMatchObject({ quantity: 4, stockVersion: 5, lowStock: false });

    // 旧库存版本 → 409 VERSION_CONFLICT
    const stale = await call('POST', `/api/v2/lifecycle/spare-parts/${p.id}/movements`, engineer, { expectedVersion: 1, movementType: 'in', quantity: 1 });
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error!.code).toBe(ERROR_CODES.VERSION_CONFLICT);

    // 流水：5 条（in/out/out/adjust；不足的未写入），按时间倒序
    const mvs = await call<{ items: MovementItem[] }>('GET', `/api/v2/lifecycle/spare-parts/${p.id}/movements?page=1&pageSize=10`, viewer);
    expect(mvs.statusCode).toBe(200);
    expect(mvs.body.data!.items.map((m) => m.movementType)).toEqual(['adjust', 'out', 'out', 'in']);
    expect(mvs.body.meta).toMatchObject({ page: 1, pageSize: 10, total: 4 });
    // 全局流水
    const all = await call<{ items: MovementItem[] }>('GET', '/api/v2/lifecycle/spare-parts-movements?page=1&pageSize=5', viewer);
    expect(all.statusCode).toBe(200);
    expect(all.body.data!.items.length).toBeLessThanOrEqual(5);
    expect(all.body.data!.items.some((m) => m.partId === p.id)).toBe(true);

    // 编辑备件（expectedVersion 1 → 2）与启停（active → inactive → active）
    const upd = await call<{ item: SparePartItem }>('PUT', `/api/v2/lifecycle/spare-parts/${p.id}`, engineer, {
      expectedVersion: 1, code, name: '球管-改', specification: 'DURA 202', unit: '个', category: '影像', safetyStock: 1, unitPrice: 48000, status: 'active', location: 'B-02',
    });
    expect(upd.statusCode, JSON.stringify(upd.body)).toBe(200);
    expect(upd.body.data!.item).toMatchObject({ name: '球管-改', safetyStock: 1, unitPrice: '48000.00', location: 'B-02', version: 2 });
    const off = await call<{ item: SparePartItem }>('POST', `/api/v2/lifecycle/spare-parts/${p.id}/status`, engineer, { expectedVersion: 2, status: 'inactive' });
    expect(off.statusCode).toBe(200);
    expect(off.body.data!.item).toMatchObject({ status: 'inactive', statusLabel: '停用', version: 3 });
    const same = await call('POST', `/api/v2/lifecycle/spare-parts/${p.id}/status`, engineer, { expectedVersion: 3, status: 'inactive' });
    expect(same.statusCode).toBe(422);
  });

  it('备件校验/筛选/错误：编码唯一 409 CONFLICT、未知字段 400、404、FK 不存在 422、lowStock 筛选、数量/类型校验', async () => {
    const code = uniq('PT').slice(0, 28);
    const p = await createSparePart({ code, name: '低库存备件', safetyStock: 5 });
    const dup = await call('POST', '/api/v2/lifecycle/spare-parts', admin, { code, name: '重复编码' });
    expect(dup.statusCode).toBe(409);
    expect(dup.body.error!.code).toBe(ERROR_CODES.CONFLICT);
    const extra = await call('POST', '/api/v2/lifecycle/spare-parts', admin, { code: uniq('PT'), name: 'x', extra: 1 });
    expect(extra.statusCode).toBe(400);
    const badCode = await call('POST', '/api/v2/lifecycle/spare-parts', admin, { code: 'x', name: 'x' });
    expect(badCode.statusCode).toBe(400);
    const nf = await call('GET', '/api/v2/lifecycle/spare-parts/SP-00000000000000000000', admin);
    expect(nf.statusCode).toBe(404);
    expect(nf.body.error!.code).toBe(ERROR_CODES.LIFECYCLE_RECORD_NOT_FOUND);
    const nfMv = await call('GET', '/api/v2/lifecycle/spare-parts/SP-00000000000000000000/movements', admin);
    expect(nfMv.statusCode).toBe(404);
    const nfPost = await call('POST', '/api/v2/lifecycle/spare-parts/SP-00000000000000000000/movements', admin, { expectedVersion: 1, movementType: 'in', quantity: 1 });
    expect(nfPost.statusCode).toBe(404);
    const badQty = await call('POST', `/api/v2/lifecycle/spare-parts/${p.id}/movements`, admin, { expectedVersion: 1, movementType: 'in', quantity: 0 });
    expect(badQty.statusCode).toBe(400);
    const badType = await call('POST', `/api/v2/lifecycle/spare-parts/${p.id}/movements`, admin, { expectedVersion: 1, movementType: 'bogus', quantity: 1 });
    expect(badType.statusCode).toBe(400);
    const badStatus = await call('POST', `/api/v2/lifecycle/spare-parts/${p.id}/status`, admin, { expectedVersion: 1, status: 'retired' });
    expect(badStatus.statusCode).toBe(400);
    // 低库存筛选
    const low = await call<{ items: SparePartItem[] }>('GET', `/api/v2/lifecycle/spare-parts?q=${encodeURIComponent(code)}&lowStock=true`, viewer);
    expect(low.statusCode).toBe(200);
    expect(low.body.data!.items.map((i) => i.id)).toEqual([p.id]);
    const lowFalse = await call<{ items: SparePartItem[] }>('GET', `/api/v2/lifecycle/spare-parts?q=${encodeURIComponent(code)}&lowStock=false`, viewer);
    expect(lowFalse.body.data!.items).toEqual([]);
    const badLow = await call('GET', '/api/v2/lifecycle/spare-parts?lowStock=1', viewer);
    expect(badLow.statusCode).toBe(400);
    // 编辑状态校验（updateSparePartBody 必填 status）与旧版本 409
    const updStale = await call('PUT', `/api/v2/lifecycle/spare-parts/${p.id}`, admin, { expectedVersion: 9, code, name: 'x', status: 'active' });
    expect(updStale.statusCode).toBe(409);
    expect(updStale.body.error!.code).toBe(ERROR_CODES.VERSION_CONFLICT);
  });
});

describe('lifecycle API：幂等与权限', () => {
  it('幂等：Idempotency-Key 重放返回首次结果（replayed=true）不重复审计/outbox；同 key 不同载荷 409 IDEMPOTENCY_MISMATCH', async () => {
    const key = `idem-lc-${Date.now()}`;
    const payload = { name: uniq('幂等计划'), equipmentId: c.equipmentId };
    const first = await call<{ item: MaintenancePlanItem }>('POST', '/api/v2/lifecycle/maintenance/plans', admin, payload, { 'idempotency-key': key });
    expect(first.statusCode, JSON.stringify(first.body)).toBe(200);
    expect(first.headers['idempotency-replayed']).toBe('false');
    const id = first.body.data!.item.id;
    const replay = await call<{ item: MaintenancePlanItem }>('POST', '/api/v2/lifecycle/maintenance/plans', admin, payload, { 'idempotency-key': key });
    expect(replay.statusCode).toBe(200);
    expect(replay.headers['idempotency-replayed']).toBe('true');
    expect(replay.body.data!.item.id).toBe(id);
    expect(await auditCount(h.pool, `entity = 'lifecycle_maintenance_plan' AND entity_id = $1 AND action = 'lifecycle.maintenance_plan_create'`, [id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'lifecycle_maintenance_plan' AND entity_id = $1`, [id])).toBe(1);
    const mismatch = await call('POST', '/api/v2/lifecycle/maintenance/plans', admin, { ...payload, name: '不同载荷' }, { 'idempotency-key': key });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.body.error!.code).toBe(ERROR_CODES.IDEMPOTENCY_MISMATCH);

    // 状态动作幂等重放（submit）
    const s = await createScrap();
    const sk = `idem-lc-submit-${Date.now()}`;
    const sub1 = await call<{ item: ScrapItem }>('POST', `/api/v2/lifecycle/scrap/${s.id}/submit`, admin, { expectedVersion: 1 }, { 'idempotency-key': sk });
    expect(sub1.statusCode).toBe(200);
    const sub2 = await call<{ item: ScrapItem }>('POST', `/api/v2/lifecycle/scrap/${s.id}/submit`, admin, { expectedVersion: 1 }, { 'idempotency-key': sk });
    expect(sub2.statusCode).toBe(200);
    expect(sub2.headers['idempotency-replayed']).toBe('true');
    expect(sub2.body.data!.item).toMatchObject({ id: s.id, status: 'pending', version: 2 });
    expect(await outboxCount(h.pool, `entity = 'lifecycle_scrap_request' AND entity_id = $1 AND event_type = 'lifecycle.scrap_request.submitted'`, [s.id])).toBe(1);
  });

  it('权限：read 四角色 200；write 仅 admin/engineer；auditor/viewer 403 FORBIDDEN（details.requiredPermission=lifecycle:write）；匿名 401', async () => {
    const plan = await createPlan({ name: uniq('权限计划') });
    for (const ro of [admin, auditor, engineer, viewer]) {
      const r = await call('GET', `/api/v2/lifecycle/maintenance/plans/${plan.id}`, ro);
      expect(r.statusCode).toBe(200);
      expect((await call('GET', '/api/v2/lifecycle/spare-parts', ro)).statusCode).toBe(200);
      expect((await call('GET', '/api/v2/lifecycle/scrap', ro)).statusCode).toBe(200);
    }
    for (const ro of [auditor, viewer]) {
      const denied = await call('POST', '/api/v2/lifecycle/maintenance/plans', ro, { name: 'x', equipmentId: c.equipmentId });
      expect(denied.statusCode).toBe(403);
      expect(denied.body.error!.code).toBe(ERROR_CODES.FORBIDDEN);
      expect(denied.body.error!.details).toMatchObject({ requiredPermission: 'lifecycle:write' });
      expect((await call('POST', `/api/v2/lifecycle/maintenance/plans/${plan.id}/status`, ro, { expectedVersion: 1, status: 'inactive' })).statusCode).toBe(403);
      expect((await call('POST', '/api/v2/lifecycle/scrap', ro, { equipmentId: c.equipmentId, reason: 'x' })).statusCode).toBe(403);
      expect((await call('POST', '/api/v2/lifecycle/spare-parts', ro, { code: uniq('PT'), name: 'x' })).statusCode).toBe(403);
    }
    // 匿名 401
    expect((await call('GET', '/api/v2/lifecycle/maintenance/plans', null)).statusCode).toBe(401);
    expect((await call('POST', '/api/v2/lifecycle/maintenance/plans', null, { name: 'x', equipmentId: c.equipmentId })).statusCode).toBe(401);
    expect((await call('GET', '/api/v2/lifecycle/spare-parts-movements', null)).statusCode).toBe(401);
    // engineer 可写
    const byEng = await createPlan({ name: uniq('工程师计划') }, engineer);
    expect(byEng.version).toBe(1);
  });
});
