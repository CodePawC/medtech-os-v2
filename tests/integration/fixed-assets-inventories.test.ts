import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { auditCount, outboxCount } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import {
  setupFixedAssets,
  cleanupFixedAssets,
  uniq,
  uniqCode,
  type FixedAssetsCtx,
  type InventoryItem,
  type InventoryItemRowItem,
} from './fixed-assets-fixture.js';

/**
 * fixed-assets API 集成测试（盘点单）：新建（draft）、开始盘点（draft→in_progress；快照全部未处置卡片，
 * expected_department=使用科室、result=pending；重复开始 422）、登记明细（仅盘点中；zod 400 非法结果）、
 * 完成（全部明细须已登记，pending>0 422；写 completed_by/at）、取消（draft/in_progress）、乐观锁、幂等、RBAC。
 * 注意：快照范围是全库未处置卡片，测试通过「明细按 assetId 查找」而非绝对数量断言。
 */
let c: FixedAssetsCtx;
let h: FixedAssetsCtx['h'];
let admin: string;
let auditor: string;
let engineer: string;
let viewer: string;
let call: FixedAssetsCtx['call'];
let createCard: FixedAssetsCtx['createCard'];
let createInventory: FixedAssetsCtx['createInventory'];

beforeAll(async () => {
  c = await setupFixedAssets();
  h = c.h;
  admin = c.admin;
  auditor = c.auditor;
  engineer = c.engineer;
  viewer = c.viewer;
  call = c.call;
  createCard = c.createCard;
  createInventory = c.createInventory;
});

afterAll(async () => {
  await cleanupFixedAssets(h.pool);
  await h.close();
});

interface InventoryDetail {
  item: InventoryItem;
  items: InventoryItemRowItem[];
}

async function detailOf(id: string): Promise<InventoryDetail> {
  const res = await call<InventoryDetail>('GET', `/api/v2/fixed-assets/inventories/${id}`, viewer);
  expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
  return res.body.data!;
}

describe('fixed-assets API：盘点单（新建 / 开始快照 / 登记明细 / 完成 / 取消）', () => {
  it('新建 draft + 审计/outbox；开始快照未处置卡片（排除已处置）；重复开始 422；未登记完不可完成 422；登记明细/完成/取消全链路', async () => {
    const live = await createCard({ name: uniq('在盘资产'), usingDepartment: '影像科', originalValue: '12000.00' });
    const disposed = await createCard({ name: uniq('已处置不盘'), status: 'disposed' });
    const inv = await createInventory({ title: uniq('年度盘点'), remark: '首次盘点' });
    expect(inv.id).toMatch(/^FAI-[A-Za-z0-9_-]{6,64}$/);
    expect(inv).toMatchObject({ title: inv.title, status: 'draft', statusLabel: '草稿', startedBy: 'USR-T-ENG', completedBy: null, completedByName: null, completedAt: '', remark: '首次盘点', itemCount: 0, checkedCount: 0, mismatchCount: 0, missingCount: 0, version: 1 });
    expect(await auditCount(h.pool, `entity = 'finance_fixed_asset_inventory' AND entity_id = $1 AND action = 'fixed_asset_inventory.create' AND entity_version = 1`, [inv.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_fixed_asset_inventory' AND entity_id = $1 AND event_type = 'fixed_asset_inventory.created'`, [inv.id])).toBe(1);
    // draft 状态不可登记明细、不可完成
    const earlyComplete = await call('POST', `/api/v2/fixed-assets/inventories/${inv.id}/complete`, engineer, {});
    expect(earlyComplete.statusCode).toBe(422);
    expect(earlyComplete.body.error?.message).toBe('仅盘点中的盘点单可完成盘点');
    // 开始盘点：draft → in_progress，version 2
    const started = await call<{ item: InventoryItem }>('POST', `/api/v2/fixed-assets/inventories/${inv.id}/start`, engineer, { expectedVersion: 1 });
    expect(started.statusCode, JSON.stringify(started.body)).toBe(200);
    expect(started.body.data!.item).toMatchObject({ id: inv.id, status: 'in_progress', statusLabel: '盘点中', version: 2 });
    expect(started.body.data!.item.itemCount).toBeGreaterThanOrEqual(1);
    expect(started.body.data!.item.checkedCount).toBe(0);
    expect(await auditCount(h.pool, `entity = 'finance_fixed_asset_inventory' AND entity_id = $1 AND action = 'fixed_asset_inventory.start' AND entity_version = 2`, [inv.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_fixed_asset_inventory' AND entity_id = $1 AND event_type = 'fixed_asset_inventory.started' AND entity_version = 2`, [inv.id])).toBe(1);
    // 详情：明细快照包含 live、不包含 disposed
    const detail = await detailOf(inv.id);
    expect(detail.item.itemCount).toBe(detail.items.length);
    const liveRow = detail.items.find((r) => r.assetId === live.id);
    expect(liveRow, '快照应包含未处置卡片').toBeDefined();
    expect(detail.items.some((r) => r.assetId === disposed.id), '快照不应包含已处置卡片').toBe(false);
    expect(liveRow).toMatchObject({ inventoryId: inv.id, assetCardNo: live.cardNo, assetName: live.name, expectedDepartment: '影像科', actualLocation: '', result: 'pending', resultLabel: '待盘点', checkedBy: null, checkedByName: null, checkedAt: '', remark: '' });
    // 重复开始 422
    const again = await call('POST', `/api/v2/fixed-assets/inventories/${inv.id}/start`, engineer, {});
    expect(again.statusCode).toBe(422);
    expect(again.body.error?.message).toBe('仅草稿状态的盘点单可开始盘点');
    // 未登记完完成 422
    const pendingComplete = await call('POST', `/api/v2/fixed-assets/inventories/${inv.id}/complete`, engineer, {});
    expect(pendingComplete.statusCode).toBe(422);
    expect(pendingComplete.body.error?.message).toBe(`仍有 ${detail.items.length} 条明细未登记盘点结果，请全部登记后再完成`);
    // 非法登记入参 400（pending 不允许 / 未知字段 / 不存在明细 404）
    expect((await call('PUT', `/api/v2/fixed-assets/inventories/${inv.id}/items/${liveRow!.id}`, engineer, { result: 'pending' })).statusCode).toBe(400);
    expect((await call('PUT', `/api/v2/fixed-assets/inventories/${inv.id}/items/${liveRow!.id}`, engineer, { result: 'matched', extra: 1 })).statusCode).toBe(400);
    const noItem = await call('PUT', `/api/v2/fixed-assets/inventories/${inv.id}/items/999999999`, engineer, { result: 'matched' });
    expect(noItem.statusCode).toBe(404);
    expect(noItem.body.error).toMatchObject({ code: ERROR_CODES.FIXED_ASSET_INVENTORY_NOT_FOUND, message: '盘点明细不存在' });
    // 登记 live 明细：mismatch + 实际位置 + 备注 + checked_by/at
    const checked = await call<{ item: InventoryItemRowItem }>('PUT', `/api/v2/fixed-assets/inventories/${inv.id}/items/${liveRow!.id}`, engineer, { result: 'mismatch', actualLocation: '门诊 3 楼', remark: '位置变更' });
    expect(checked.statusCode, JSON.stringify(checked.body)).toBe(200);
    expect(checked.body.data!.item).toMatchObject({ id: liveRow!.id, inventoryId: inv.id, assetId: live.id, result: 'mismatch', resultLabel: '不符', actualLocation: '门诊 3 楼', remark: '位置变更', checkedBy: 'USR-T-ENG', checkedByName: 'it_engineer' });
    expect(checked.body.data!.item.checkedAt).not.toBe('');
    expect(await auditCount(h.pool, `entity = 'finance_fixed_asset_inventory_item' AND entity_id = $1 AND action = 'fixed_asset_inventory.check'`, [String(liveRow!.id)])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_fixed_asset_inventory_item' AND entity_id = $1 AND event_type = 'fixed_asset_inventory.item_checked'`, [String(liveRow!.id)])).toBe(1);
    // 剩余 pending 明细逐条登记（matched / missing / surplus）
    const rest = detail.items.filter((r) => r.id !== liveRow!.id);
    for (let i = 0; i < rest.length; i += 1) {
      const r = await call('PUT', `/api/v2/fixed-assets/inventories/${inv.id}/items/${rest[i]!.id}`, admin, { result: i === 0 ? 'matched' : i === 1 ? 'missing' : 'surplus' });
      expect(r.statusCode, `item ${rest[i]!.id}`).toBe(200);
    }
    // 计数：已盘 = 全部；差异（mismatch+surplus）/ 盘亏（missing）
    const beforeDone = await detailOf(inv.id);
    expect(beforeDone.item).toMatchObject({ itemCount: detail.items.length, checkedCount: detail.items.length });
    const expectMismatch = detail.items.filter((r) => r.id === liveRow!.id).length + Math.max(0, rest.length - 2);
    expect(beforeDone.item.mismatchCount).toBe(expectMismatch);
    expect(beforeDone.item.missingCount).toBe(rest.length >= 2 ? 1 : 0);
    // 完成：in_progress → completed，写 completed_by/at，version 3
    const done = await call<{ item: InventoryItem }>('POST', `/api/v2/fixed-assets/inventories/${inv.id}/complete`, admin, { expectedVersion: 2 });
    expect(done.statusCode, JSON.stringify(done.body)).toBe(200);
    expect(done.body.data!.item).toMatchObject({ status: 'completed', statusLabel: '已完成', completedBy: 'USR-T-ADMIN', completedByName: 'it_admin', version: 3 });
    expect(done.body.data!.item.completedAt).not.toBe('');
    expect(await auditCount(h.pool, `entity = 'finance_fixed_asset_inventory' AND entity_id = $1 AND action = 'fixed_asset_inventory.complete' AND entity_version = 3`, [inv.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_fixed_asset_inventory' AND entity_id = $1 AND event_type = 'fixed_asset_inventory.completed' AND entity_version = 3`, [inv.id])).toBe(1);
    // 完成后登记/完成/取消均 422
    const afterDone = await call('PUT', `/api/v2/fixed-assets/inventories/${inv.id}/items/${liveRow!.id}`, engineer, { result: 'matched' });
    expect(afterDone.statusCode).toBe(422);
    expect(afterDone.body.error?.message).toBe('仅盘点中的盘点单可登记盘点结果');
    const doneAgain = await call('POST', `/api/v2/fixed-assets/inventories/${inv.id}/complete`, admin, {});
    expect(doneAgain.statusCode).toBe(422);
    const cancelDone = await call('POST', `/api/v2/fixed-assets/inventories/${inv.id}/cancel`, admin, {});
    expect(cancelDone.statusCode).toBe(422);
    expect(cancelDone.body.error?.message).toBe('仅草稿或盘点中的盘点单可取消');
    // 列表筛选 + 非法枚举 400
    const list = await call<{ items: InventoryItem[] }>('GET', `/api/v2/fixed-assets/inventories?q=${encodeURIComponent(inv.title)}&status=completed&page=1&pageSize=10`, viewer);
    expect(list.statusCode).toBe(200);
    expect(list.body.data!.items.map((i) => i.id)).toEqual([inv.id]);
    expect((list.body as unknown as { meta: { page: number; pageSize: number; total: number } }).meta).toEqual({ page: 1, pageSize: 10, total: 1 });
    expect((await call('GET', '/api/v2/fixed-assets/inventories?status=bogus', admin)).statusCode).toBe(400);
  });

  it('取消：draft → cancelled；in_progress → cancelled；已取消再取消 422；乐观锁 409；不存在 404；幂等重放；RBAC 403', async () => {
    // draft 直接取消
    const d = await createInventory({ title: uniq('草稿取消') });
    const c1 = await call<{ item: InventoryItem }>('POST', `/api/v2/fixed-assets/inventories/${d.id}/cancel`, engineer, { expectedVersion: 1 });
    expect(c1.statusCode, JSON.stringify(c1.body)).toBe(200);
    expect(c1.body.data!.item).toMatchObject({ status: 'cancelled', statusLabel: '已取消', completedBy: null, completedAt: '', version: 2 });
    expect(await auditCount(h.pool, `entity = 'finance_fixed_asset_inventory' AND entity_id = $1 AND action = 'fixed_asset_inventory.cancel' AND entity_version = 2`, [d.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_fixed_asset_inventory' AND entity_id = $1 AND event_type = 'fixed_asset_inventory.cancelled'`, [d.id])).toBe(1);
    const again = await call('POST', `/api/v2/fixed-assets/inventories/${d.id}/cancel`, engineer, {});
    expect(again.statusCode).toBe(422);
    expect(again.body.error?.message).toBe('仅草稿或盘点中的盘点单可取消');
    // in_progress 取消
    const p = await createInventory({ title: uniq('盘点中取消') });
    expect((await call('POST', `/api/v2/fixed-assets/inventories/${p.id}/start`, engineer, {})).statusCode).toBe(200);
    const c2 = await call<{ item: InventoryItem }>('POST', `/api/v2/fixed-assets/inventories/${p.id}/cancel`, admin, { expectedVersion: 2 });
    expect(c2.statusCode, JSON.stringify(c2.body)).toBe(200);
    expect(c2.body.data!.item).toMatchObject({ status: 'cancelled', version: 3 });
    // 乐观锁：start 的 expectedVersion 不匹配 409；complete 同样
    const lock = await createInventory({ title: uniq('锁盘点') });
    const stale = await call('POST', `/api/v2/fixed-assets/inventories/${lock.id}/start`, engineer, { expectedVersion: 9 });
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error?.code).toBe(ERROR_CODES.VERSION_CONFLICT);
    // 不存在 404（详情/开始/完成/取消/登记）
    const nf = await call('GET', '/api/v2/fixed-assets/inventories/FAI-00000000000000000000', viewer);
    expect(nf.statusCode).toBe(404);
    expect(nf.body.error).toMatchObject({ code: ERROR_CODES.FIXED_ASSET_INVENTORY_NOT_FOUND, message: '固定资产盘点单不存在' });
    expect((await call('POST', '/api/v2/fixed-assets/inventories/FAI-00000000000000000000/start', engineer, {})).statusCode).toBe(404);
    expect((await call('POST', '/api/v2/fixed-assets/inventories/FAI-00000000000000000000/cancel', engineer, {})).statusCode).toBe(404);
    // 幂等重放：新建同 key 同 payload → 同一盘点单
    const idem = `fa-inv-${uniqCode('K')}`;
    const body = { title: uniq('幂等盘点'), remark: '' };
    const first = await call<{ item: InventoryItem }>('POST', '/api/v2/fixed-assets/inventories', engineer, body, { 'idempotency-key': idem });
    expect(first.statusCode, JSON.stringify(first.body)).toBe(200);
    expect(first.headers['idempotency-replayed']).toBe('false');
    const replay = await call<{ item: InventoryItem }>('POST', '/api/v2/fixed-assets/inventories', engineer, body, { 'idempotency-key': idem });
    expect(replay.statusCode).toBe(200);
    expect(replay.headers['idempotency-replayed']).toBe('true');
    expect(replay.body.data!.item.id).toBe(first.body.data!.item.id);
    const mismatch = await call('POST', '/api/v2/fixed-assets/inventories', engineer, { ...body, remark: '不同' }, { 'idempotency-key': idem });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.body.error?.code).toBe(ERROR_CODES.IDEMPOTENCY_MISMATCH);
    // 非法入参 400（空标题 / 未知字段 / 非法 id）
    expect((await call('POST', '/api/v2/fixed-assets/inventories', engineer, { title: '' })).statusCode).toBe(400);
    expect((await call('POST', '/api/v2/fixed-assets/inventories', engineer, { title: 'x', extra: 1 })).statusCode).toBe(400);
    expect((await call('GET', '/api/v2/fixed-assets/inventories/BAD', viewer)).statusCode).toBe(400);
    // RBAC：viewer/auditor 写入 403；可读
    expect((await call('POST', '/api/v2/fixed-assets/inventories', viewer, { title: 'x' })).statusCode).toBe(403);
    expect((await call('POST', '/api/v2/fixed-assets/inventories', auditor, { title: 'x' })).statusCode).toBe(403);
    expect((await call('POST', `/api/v2/fixed-assets/inventories/${lock.id}/start`, viewer, {})).statusCode).toBe(403);
    expect((await call('POST', `/api/v2/fixed-assets/inventories/${lock.id}/cancel`, auditor, {})).statusCode).toBe(403);
    expect((await call('PUT', `/api/v2/fixed-assets/inventories/${lock.id}/items/1`, viewer, { result: 'matched' })).statusCode).toBe(403);
    expect((await call('GET', '/api/v2/fixed-assets/inventories', viewer)).statusCode).toBe(200);
    expect((await call('GET', `/api/v2/fixed-assets/inventories/${lock.id}`, auditor)).statusCode).toBe(200);
  });
});
