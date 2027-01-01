import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHarness, login, type TestHarness } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import {
  API_BASE,
  countRows,
  createEquipment,
  getJson,
  itemOf,
  nextCode,
  postJson,
  putJson,
  setupMasterData,
  type EquipmentItem,
  type InventoryDetailItem,
  type InventoryItem,
  type NmeTestContext,
} from './non-medical-equipment-fixture.js';

/**
 * non-medical-equipment 集成测试（盘点单 / 盘点明细）：
 * 1) 新建盘点（draft；departmentId 可空=全部未处置设备）；列表筛选/分页；详情含 items；404/400；
 * 2) start：draft→in_progress 快照生成 items（department_id 空=全部未处置设备；按科室过滤；expected_department_id=设备当前 department_id；
 *    result=pending；retired/disposed 不入快照；已有 items 跳过）；非 draft 422；版本冲突 409；
 * 3) 明细登记：仅 in_progress；写 checked_by/checked_at；item 不存在/不属于该盘点 404；未知字段 400；
 * 4) complete：in_progress→completed，写 completed_by/completed_at；不自动改设备；差异写审计与 diff_detected outbox；非 in_progress 422；
 * 5) cancel：draft/in_progress 可取消；completed/cancelled 422；
 * 6) 权限：viewer/auditor 写 403；匿名 401。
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

const INVS = `${API_BASE}/inventories`;

async function createInventory(overrides: Record<string, unknown> = {}, idem?: string): Promise<InventoryItem> {
  const body = { title: '2027 一季度非医设备盘点', remark: '季度盘点', ...overrides };
  return itemOf<InventoryItem>(await postJson(h, INVS, ctx.engineer, body, idem), 'createInventory');
}

async function inventoryDetail(id: string): Promise<InventoryDetailItem> {
  return itemOf<InventoryDetailItem>(await getJson(h, `${INVS}/${id}`, ctx.viewer), 'inventoryDetail');
}

/** 每个涉及精确计数的盘点用例使用独立科室，避免同文件前面用例留下的设备进入快照。 */
async function freshDep(label: string): Promise<string> {
  const res = await postJson(h, '/api/v2/master-data/departments', ctx.admin, { code: nextCode('NMD'), name: `盘点隔离科室-${label}` });
  expect(res.statusCode, res.body).toBe(200);
  return (res.json() as { data: { item: { id: string } } }).data.item.id;
}

describe('non-medical-equipment 集成：盘点单与盘点明细', () => {
  it('新建盘点 → 列表筛选/分页 → 详情（items 为空）→ 审计/outbox；未知字段/标题空 400；404', async () => {
    const title = nextCode('盘点');
    const created = await postJson(h, INVS, ctx.engineer, { title, departmentId: ctx.depId, remark: '季度盘点' });
    expect(created.statusCode, created.body).toBe(200);
    const inv = itemOf<InventoryItem>(created);
    expect(inv.id).toMatch(/^NEI-[A-Za-z0-9]{20}$/);
    expect(inv).toMatchObject({
      title,
      departmentId: ctx.depId,
      departmentName: '非医测试科室A',
      status: 'draft',
      statusLabel: '草稿',
      startedBy: 'USR-T-ENG',
      completedBy: null,
      completedAt: null,
      itemCount: 0,
      pendingCount: 0,
      matchedCount: 0,
      mismatchCount: 0,
      missingCount: 0,
      surplusCount: 0,
      version: 1,
    });

    const detail = await inventoryDetail(inv.id);
    expect(detail).toMatchObject({ id: inv.id, items: [] });

    const list = await getJson(h, `${INVS}?q=${encodeURIComponent(title)}&status=draft&departmentId=${ctx.depId}&page=1&pageSize=5`, ctx.viewer);
    expect(list.statusCode).toBe(200);
    const lb = list.json() as { data: { items: InventoryItem[] }; meta: { page: number; pageSize: number; total: number } };
    expect(lb.meta).toEqual({ page: 1, pageSize: 5, total: 1 });
    expect(lb.data.items[0]?.id).toBe(inv.id);

    const audits = await h.pool.query(`SELECT action, entity FROM audit_logs WHERE entity_id = $1 ORDER BY id`, [inv.id]);
    expect(audits.rows).toEqual([{ action: 'non_medical_equipment_inventory.create', entity: 'non_medical_equipment_inventory' }]);
    const outbox = await h.pool.query(`SELECT event_type, entity FROM outbox_events WHERE entity_id = $1 ORDER BY id`, [inv.id]);
    expect(outbox.rows).toEqual([{ event_type: 'non_medical_equipment_inventory.created', entity: 'non_medical_equipment_inventory' }]);

    expect((await postJson(h, INVS, ctx.engineer, { title: '' })).statusCode).toBe(400);
    expect((await postJson(h, INVS, ctx.engineer, { title: '盘点', extra: 1 })).statusCode).toBe(400);
    expect((await postJson(h, INVS, ctx.engineer, { title: '盘点', departmentId: 'DEP-00000000000000000000' })).statusCode).toBe(422);

    const missing = await getJson(h, `${INVS}/NEI-00000000000000000000`, ctx.viewer);
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.NON_MEDICAL_EQUIPMENT_INVENTORY_NOT_FOUND } });
    const missingStart = await postJson(h, `${INVS}/NEI-00000000000000000000/start`, ctx.engineer, { expectedVersion: 1 });
    expect(missingStart.statusCode).toBe(404);
  });

  it('start 快照：按科室过滤 + expected_department_id=设备当前科室 + pending；retired/disposed 不入快照；仅 draft 可开始；已有 items 跳过', async () => {
    // 科室 A 的设备：3 台未处置 + 1 台 retired + 1 台 disposed
    const a1 = await createEquipment(ctx, { departmentId: ctx.depId, name: 'A 在库空调' });
    const a2 = await createEquipment(ctx, { departmentId: ctx.depId, name: 'A 在用配电柜', categoryId: 'nm_power' });
    const a3 = await createEquipment(ctx, { departmentId: ctx.depId, name: 'A 闲置电梯', categoryId: 'nm_elevator', status: 'idle' });
    const retired = await createEquipment(ctx, { departmentId: ctx.depId, status: 'retired', name: 'A 已报废' });
    const disposed = await createEquipment(ctx, { departmentId: ctx.depId, status: 'disposed', name: 'A 已处置' });
    // 科室 B 的设备：不进入按科室 A 的盘点
    const b1 = await createEquipment(ctx, { departmentId: ctx.depId2, name: 'B 在库设备' });
    // 无科室设备：仅进入全部未处置盘点
    const noDep = await createEquipment(ctx, { departmentId: null, name: '无科室设备' });

    const inv = await createInventory({ departmentId: ctx.depId });
    const stale = await postJson(h, `${INVS}/${inv.id}/start`, ctx.engineer, { expectedVersion: 99 });
    expect(stale.statusCode).toBe(409);

    const started = await postJson(h, `${INVS}/${inv.id}/start`, ctx.engineer, { expectedVersion: 1, comment: '开始盘点' });
    expect(started.statusCode, started.body).toBe(200);
    const s = itemOf<InventoryItem>(started);
    expect(s).toMatchObject({ status: 'in_progress', statusLabel: '盘点中', version: 2, itemCount: 3, pendingCount: 3, matchedCount: 0, mismatchCount: 0 });

    const d = await inventoryDetail(inv.id);
    expect(d.items).toHaveLength(3);
    const ids = d.items.map((it) => it.equipmentId).sort();
    expect(ids).toEqual([a1.id, a2.id, a3.id].sort());
    for (const it of d.items) {
      expect(it).toMatchObject({ inventoryId: inv.id, expectedDepartmentId: ctx.depId, expectedDepartmentName: '非医测试科室A', result: 'pending', resultLabel: '待盘', actualLocation: '', checkedBy: null, checkedAt: null });
      expect(Number.isInteger(it.id)).toBe(true);
    }
    expect(d.items.some((it) => it.equipmentId === retired.id || it.equipmentId === disposed.id || it.equipmentId === b1.id || it.equipmentId === noDep.id)).toBe(false);

    // 非 draft 再 start 422；版本冲突
    const again = await postJson(h, `${INVS}/${inv.id}/start`, ctx.engineer, { expectedVersion: 2 });
    expect(again.statusCode).toBe(422);
    expect(again.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });

    // 已有 items 跳过：手工给 draft 盘点预插一条明细，start 只补充剩余未处置设备
    const inv2 = await createInventory({ title: '全部未处置设备盘点', departmentId: null });
    const pre = await h.pool.query(
      `INSERT INTO non_medical_equipment_inventory_items (inventory_id, equipment_id, expected_department_id, result) VALUES ($1, $2, $3, 'pending') RETURNING id`,
      [inv2.id, a1.id, ctx.depId],
    );
    const preId = Number((pre.rows[0] as { id: string }).id);
    const start2 = await postJson(h, `${INVS}/${inv2.id}/start`, ctx.engineer, { expectedVersion: 1 });
    expect(start2.statusCode, start2.body).toBe(200);
    const d2 = await inventoryDetail(inv2.id);
    // 全部未处置 = a1,a2,a3,b1,noDep（不含 retired/disposed）；a1 已预插被跳过 → 共 5 条，预插 id 保留
    expect(d2.itemCount).toBe(5);
    expect(d2.items.filter((it) => it.equipmentId === a1.id)).toHaveLength(1);
    expect(d2.items.find((it) => it.equipmentId === a1.id)?.id).toBe(preId);
    expect(d2.items.find((it) => it.equipmentId === noDep.id)).toMatchObject({ expectedDepartmentId: null, expectedDepartmentName: null, result: 'pending' });
    expect(d2.items.find((it) => it.equipmentId === b1.id)).toMatchObject({ expectedDepartmentId: ctx.depId2 });
    const audits = await h.pool.query(`SELECT action, entity_version FROM audit_logs WHERE entity = 'non_medical_equipment_inventory' AND entity_id = $1 ORDER BY id`, [inv2.id]);
    expect(audits.rows).toEqual([
      { action: 'non_medical_equipment_inventory.create', entity_version: 1 },
      { action: 'non_medical_equipment_inventory.start', entity_version: 2 },
    ]);
  });

  it('明细登记：仅 in_progress 可登记；写 checked_by/checked_at；统计计数随登记变化；item 不属于该盘点 404；非法结果 400', async () => {
    const dep = await freshDep('明细登记');
    const eq1 = await createEquipment(ctx, { departmentId: dep });
    const eq2 = await createEquipment(ctx, { departmentId: dep });
    const eq3 = await createEquipment(ctx, { departmentId: dep });
    const inv = await createInventory({ departmentId: dep });

    // draft 阶段登记 → 422
    const draftItems = await h.pool.query(`SELECT id FROM non_medical_equipment_inventory_items WHERE inventory_id = $1`, [inv.id]);
    expect(draftItems.rows).toHaveLength(0);

    await postJson(h, `${INVS}/${inv.id}/start`, ctx.engineer, { expectedVersion: 1 });
    const d = await inventoryDetail(inv.id);
    const it1 = d.items.find((x) => x.equipmentId === eq1.id)!;
    const it2 = d.items.find((x) => x.equipmentId === eq2.id)!;
    const it3 = d.items.find((x) => x.equipmentId === eq3.id)!;

    const r1 = await putJson(h, `${INVS}/${inv.id}/items/${it1.id}`, ctx.engineer, { result: 'matched', actualLocation: '门诊楼 B1', remark: '相符' });
    expect(r1.statusCode, r1.body).toBe(200);
    const v1 = itemOf<InventoryDetailItem['items'][number]>(r1);
    expect(v1).toMatchObject({ id: it1.id, result: 'matched', resultLabel: '相符', actualLocation: '门诊楼 B1', remark: '相符', checkedBy: 'USR-T-ENG', checkedByName: 'it_engineer' });
    expect(v1.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);

    const r2 = await putJson(h, `${INVS}/${inv.id}/items/${it2.id}`, ctx.engineer, { result: 'mismatch', actualLocation: '住院楼 2F', remark: '位置已变' });
    expect(r2.statusCode, r2.body).toBe(200);
    const r3 = await putJson(h, `${INVS}/${inv.id}/items/${it3.id}`, ctx.engineer, { result: 'missing', remark: '未找到' });
    expect(r3.statusCode, r3.body).toBe(200);

    const after = await inventoryDetail(inv.id);
    expect(after).toMatchObject({ itemCount: 3, pendingCount: 0, matchedCount: 1, mismatchCount: 1, missingCount: 1, surplusCount: 0 });

    // 审计/outbox（entity_version=盘点单当前 version）
    const audits = await h.pool.query(`SELECT action, entity_version FROM audit_logs WHERE entity = 'non_medical_equipment_inventory' AND entity_id = $1 ORDER BY id`, [inv.id]);
    expect(audits.rows.map((r) => r.action)).toEqual([
      'non_medical_equipment_inventory.create',
      'non_medical_equipment_inventory.start',
      'non_medical_equipment_inventory.check',
      'non_medical_equipment_inventory.check',
      'non_medical_equipment_inventory.check',
    ]);
    const outbox = await h.pool.query(`SELECT event_type FROM outbox_events WHERE entity = 'non_medical_equipment_inventory' AND entity_id = $1 ORDER BY id`, [inv.id]);
    expect(outbox.rows.map((r) => r.event_type)).toEqual([
      'non_medical_equipment_inventory.created',
      'non_medical_equipment_inventory.started',
      'non_medical_equipment_inventory.checked',
      'non_medical_equipment_inventory.checked',
      'non_medical_equipment_inventory.checked',
    ]);

    // 非法结果 400；未知字段 400；item 不属于该盘点 / 不存在 404；itemId 非正整数 400
    expect((await putJson(h, `${INVS}/${inv.id}/items/${it1.id}`, ctx.engineer, { result: 'ok' })).statusCode).toBe(400);
    expect((await putJson(h, `${INVS}/${inv.id}/items/${it1.id}`, ctx.engineer, { result: 'matched', extra: 1 })).statusCode).toBe(400);
    expect((await putJson(h, `${INVS}/${inv.id}/items/99999999`, ctx.engineer, { result: 'matched' })).statusCode).toBe(404);
    expect((await putJson(h, `${INVS}/${inv.id}/items/abc`, ctx.engineer, { result: 'matched' })).statusCode).toBe(400);
    const other = await createInventory({ departmentId: dep });
    await postJson(h, `${INVS}/${other.id}/start`, ctx.engineer, { expectedVersion: 1 });
    const otherItems = (await inventoryDetail(other.id)).items;
    const cross = await putJson(h, `${INVS}/${other.id}/items/${it1.id}`, ctx.engineer, { result: 'matched' });
    expect(cross.statusCode).toBe(404);
    expect(otherItems.length).toBeGreaterThan(0);
  });

  it('complete：in_progress→completed 写 completed_by/completed_at；不自动改设备；差异写 diff_detected outbox；draft/已完成 422；cancel 规则', async () => {
    const dep = await freshDep('完成');
    const eq1 = await createEquipment(ctx, { departmentId: dep, status: 'in_use', location: '原位置' });
    const eq2 = await createEquipment(ctx, { departmentId: dep, status: 'in_stock' });
    const inv = await createInventory({ departmentId: dep });

    // draft 直接 complete → 422
    const early = await postJson(h, `${INVS}/${inv.id}/complete`, ctx.engineer, { expectedVersion: 1 });
    expect(early.statusCode).toBe(422);
    expect(early.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });

    await postJson(h, `${INVS}/${inv.id}/start`, ctx.engineer, { expectedVersion: 1 });
    const items = (await inventoryDetail(inv.id)).items;
    const it1 = items.find((x) => x.equipmentId === eq1.id)!;
    await putJson(h, `${INVS}/${inv.id}/items/${it1.id}`, ctx.engineer, { result: 'mismatch', actualLocation: '新位置' });

    const stale = await postJson(h, `${INVS}/${inv.id}/complete`, ctx.engineer, { expectedVersion: 1 });
    expect(stale.statusCode).toBe(409);

    const done = await postJson(h, `${INVS}/${inv.id}/complete`, ctx.engineer, { expectedVersion: 2, comment: '盘点结束' });
    expect(done.statusCode, done.body).toBe(200);
    const d = itemOf<InventoryItem>(done);
    expect(d).toMatchObject({ status: 'completed', statusLabel: '已完成', completedBy: 'USR-T-ENG', completedByName: 'it_engineer', version: 3, itemCount: 2, pendingCount: 1, mismatchCount: 1 });
    expect(d.completedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    const raw = await h.pool.query('SELECT completed_by, completed_at FROM non_medical_equipment_inventories WHERE id = $1', [inv.id]);
    expect(raw.rows[0].completed_by).toBe('USR-T-ENG');
    expect(raw.rows[0].completed_at).toBeInstanceOf(Date);

    // 不自动改设备主表
    const eqAfter = itemOf<EquipmentItem>(await getJson(h, `${API_BASE}/${eq1.id}`, ctx.viewer));
    expect(eqAfter).toMatchObject({ version: 1, status: 'in_use', location: '原位置', departmentId: dep });
    expect(await countRows(h.pool, `SELECT count(*)::int AS c FROM non_medical_equipment_history WHERE non_medical_equipment_id = $1`, [eq1.id])).toBe(1);
    expect(await countRows(h.pool, `SELECT count(*)::int AS c FROM non_medical_equipment_history WHERE non_medical_equipment_id = $1`, [eq2.id])).toBe(1);

    const audits = await h.pool.query(`SELECT action, entity_version FROM audit_logs WHERE entity = 'non_medical_equipment_inventory' AND entity_id = $1 ORDER BY id`, [inv.id]);
    expect(audits.rows.map((r) => r.action)).toEqual([
      'non_medical_equipment_inventory.create',
      'non_medical_equipment_inventory.start',
      'non_medical_equipment_inventory.check',
      'non_medical_equipment_inventory.complete',
    ]);
    const outbox = await h.pool.query(`SELECT event_type FROM outbox_events WHERE entity = 'non_medical_equipment_inventory' AND entity_id = $1 ORDER BY id`, [inv.id]);
    expect(outbox.rows.map((r) => r.event_type)).toEqual([
      'non_medical_equipment_inventory.created',
      'non_medical_equipment_inventory.started',
      'non_medical_equipment_inventory.checked',
      'non_medical_equipment_inventory.completed',
      'non_medical_equipment_inventory.diff_detected',
    ]);

    // 完成后：明细登记 422；再 complete 422；cancel 422
    const checkDone = await putJson(h, `${INVS}/${inv.id}/items/${it1.id}`, ctx.engineer, { result: 'matched' });
    expect(checkDone.statusCode).toBe(422);
    expect(checkDone.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });
    const completeAgain = await postJson(h, `${INVS}/${inv.id}/complete`, ctx.engineer, { expectedVersion: 3 });
    expect(completeAgain.statusCode).toBe(422);
    const cancelDone = await postJson(h, `${INVS}/${inv.id}/cancel`, ctx.engineer, { expectedVersion: 3 });
    expect(cancelDone.statusCode).toBe(422);
    expect(cancelDone.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });

    // cancel：draft 可取消；in_progress 可取消（无差异时不写 diff_detected）
    const draftInv = await createInventory({ departmentId: dep });
    const c1 = await postJson(h, `${INVS}/${draftInv.id}/cancel`, ctx.engineer, { expectedVersion: 1, comment: '取消草稿' });
    expect(c1.statusCode, c1.body).toBe(200);
    expect(itemOf<InventoryItem>(c1)).toMatchObject({ status: 'cancelled', statusLabel: '已取消', version: 2 });

    const progInv = await createInventory({ departmentId: dep });
    await postJson(h, `${INVS}/${progInv.id}/start`, ctx.engineer, { expectedVersion: 1 });
    const items2 = (await inventoryDetail(progInv.id)).items;
    for (const it of items2) {
      const r = await putJson(h, `${INVS}/${progInv.id}/items/${it.id}`, ctx.engineer, { result: 'matched' });
      expect(r.statusCode, r.body).toBe(200);
    }
    const c2 = await postJson(h, `${INVS}/${progInv.id}/cancel`, ctx.engineer, { expectedVersion: 2 });
    expect(c2.statusCode, c2.body).toBe(200);
    expect(itemOf<InventoryItem>(c2)).toMatchObject({ status: 'cancelled', version: 3 });
    const checkCancelled = await putJson(h, `${INVS}/${progInv.id}/items/${items2[0]!.id}`, ctx.engineer, { result: 'matched' });
    expect(checkCancelled.statusCode).toBe(422);
  });

  it('无差异完成：只写 completed outbox，不写 diff_detected', async () => {
    const dep = await freshDep('无差异');
    await createEquipment(ctx, { departmentId: dep });
    const inv = await createInventory({ departmentId: dep });
    await postJson(h, `${INVS}/${inv.id}/start`, ctx.engineer, { expectedVersion: 1 });
    const items = (await inventoryDetail(inv.id)).items;
    expect(items.length).toBeGreaterThan(0);
    for (const it of items) {
      const r = await putJson(h, `${INVS}/${inv.id}/items/${it.id}`, ctx.engineer, { result: 'matched' });
      expect(r.statusCode, r.body).toBe(200);
    }
    const done = await postJson(h, `${INVS}/${inv.id}/complete`, ctx.engineer, { expectedVersion: 2 });
    expect(done.statusCode, done.body).toBe(200);
    const outbox = await h.pool.query(`SELECT event_type FROM outbox_events WHERE entity = 'non_medical_equipment_inventory' AND entity_id = $1 ORDER BY id`, [inv.id]);
    expect(outbox.rows.map((r) => r.event_type)).toEqual([
      'non_medical_equipment_inventory.created',
      'non_medical_equipment_inventory.started',
      'non_medical_equipment_inventory.checked',
      'non_medical_equipment_inventory.completed',
    ]);
  });

  it('权限：viewer/auditor 可读盘点、写 403；匿名 401', async () => {
    expect((await h.app.inject({ method: 'GET', url: INVS })).statusCode).toBe(401);
    for (const token of [ctx.admin, ctx.auditor, ctx.engineer, ctx.viewer]) {
      expect((await getJson(h, INVS, token)).statusCode).toBe(200);
    }
    for (const token of [ctx.auditor, ctx.viewer]) {
      const res = await postJson(h, INVS, token, { title: '越权盘点' });
      expect(res.statusCode).toBe(403);
    }
    const inv = await createInventory();
    for (const token of [ctx.auditor, ctx.viewer]) {
      const res = await postJson(h, `${INVS}/${inv.id}/start`, token, { expectedVersion: 1 });
      expect(res.statusCode).toBe(403);
    }
  });
});
