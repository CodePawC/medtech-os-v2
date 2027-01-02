import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { auditCount, outboxCount } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import {
  setupFixedAssets,
  cleanupFixedAssets,
  uniq,
  type FixedAssetsCtx,
  type FixedAssetItem,
  type ChangeItem,
  type HistoryItem,
} from './fixed-assets-fixture.js';

/**
 * fixed-assets API 集成测试（变更申请）：发起（pending + 卡片 version+1 + 履历 change）、七种类型审批执行
 * （transfer/dispose/revalue/append/adjust/split/merge）、驳回/撤销、非 pending 422、404/400、乐观锁、幂等、RBAC。
 * 履历 (asset_id, asset_version) 唯一：发起/审批/拆分目标/合并目标均推进对应卡片版本并记在新版本上。
 */
let c: FixedAssetsCtx;
let h: FixedAssetsCtx['h'];
let admin: string;
let engineer: string;
let viewer: string;
let call: FixedAssetsCtx['call'];
let createCard: FixedAssetsCtx['createCard'];
let createChange: FixedAssetsCtx['createChange'];

beforeAll(async () => {
  c = await setupFixedAssets();
  h = c.h;
  admin = c.admin;
  engineer = c.engineer;
  viewer = c.viewer;
  call = c.call;
  createCard = c.createCard;
  createChange = c.createChange;
});

afterAll(async () => {
  await cleanupFixedAssets(h.pool);
  await h.close();
});

async function historyOf(assetId: string): Promise<HistoryItem[]> {
  const res = await call<{ items: HistoryItem[] }>('GET', `/api/v2/fixed-assets/${assetId}/history`, viewer);
  expect(res.statusCode).toBe(200);
  return res.body.data!.items;
}

async function assetOf(assetId: string): Promise<FixedAssetItem> {
  const res = await call<{ item: FixedAssetItem }>('GET', `/api/v2/fixed-assets/${assetId}`, viewer);
  expect(res.statusCode).toBe(200);
  return res.body.data!.item;
}

describe('fixed-assets API：变更申请发起 / 审批（transfer/dispose/revalue/append/adjust）', () => {
  it('发起：pending、from_* 取卡片当前值、卡片 version+1、履历 change、审计/outbox；非法入参 400；资产 404；已处置 422', async () => {
    const asset = await createCard({ name: uniq('调拨资产'), originalValue: '10000.00', usingDepartment: '影像科', responsiblePerson: '王工' });
    const ch = await createChange({ assetId: asset.id, changeType: 'transfer', toDepartment: '骨科', toPerson: '李工', reason: '科室调整' });
    expect(ch.id).toMatch(/^FAC-[A-Za-z0-9_-]{6,64}$/);
    expect(ch).toMatchObject({ assetId: asset.id, assetCardNo: asset.cardNo, assetName: asset.name, changeType: 'transfer', changeTypeLabel: '调拨', fromDepartment: '影像科', fromPerson: '王工', toDepartment: '骨科', toPerson: '李工', amount: '0.00', reason: '科室调整', status: 'pending', statusLabel: '待审批', requestedBy: 'USR-T-ENG', decidedBy: null, decidedAt: '', decisionComment: '', version: 1 });
    // 发起不改变卡片业务字段，但推进版本并写履历 change
    const afterCreate = await assetOf(asset.id);
    expect(afterCreate).toMatchObject({ usingDepartment: '影像科', responsiblePerson: '王工', status: 'in_use', version: 2 });
    const hist = await historyOf(asset.id);
    expect(hist.map((x) => [x.assetVersion, x.action, x.fromStatus, x.toStatus])).toEqual([[1, 'create', null, 'in_use'], [2, 'change', 'in_use', 'in_use']]);
    expect(hist[1]).toMatchObject({ operatorId: 'USR-T-ENG', comment: `发起transfer变更申请 ${ch.id}：科室调整` });
    expect(await auditCount(h.pool, `entity = 'finance_fixed_asset_change' AND entity_id = $1 AND action = 'fixed_asset_change.create' AND entity_version = 1`, [ch.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_fixed_asset_change' AND entity_id = $1 AND event_type = 'fixed_asset_change.created'`, [ch.id])).toBe(1);
    // 详情 + 列表筛选
    const detail = await call<{ item: ChangeItem }>('GET', `/api/v2/fixed-assets/changes/${ch.id}`, viewer);
    expect(detail.statusCode).toBe(200);
    expect(detail.body.data!.item.id).toBe(ch.id);
    const list = await call<{ items: ChangeItem[] }>('GET', `/api/v2/fixed-assets/changes?assetId=${asset.id}&changeType=transfer&status=pending`, viewer);
    expect(list.statusCode).toBe(200);
    expect(list.body.data!.items.map((i) => i.id)).toEqual([ch.id]);
    expect((list.body as unknown as { meta: { page: number; pageSize: number; total: number } }).meta).toEqual({ page: 1, pageSize: 20, total: 1 });
    // 非法入参 400
    expect((await call('POST', '/api/v2/fixed-assets/changes', engineer, { assetId: asset.id, changeType: 'bogus', reason: 'x' })).statusCode).toBe(400);
    expect((await call('POST', '/api/v2/fixed-assets/changes', engineer, { assetId: asset.id, changeType: 'transfer', reason: '' })).statusCode).toBe(400);
    expect((await call('POST', '/api/v2/fixed-assets/changes', engineer, { assetId: asset.id, changeType: 'transfer', reason: 'x', amount: '1.234' })).statusCode).toBe(400);
    expect((await call('POST', '/api/v2/fixed-assets/changes', engineer, { assetId: asset.id, changeType: 'transfer', reason: 'x', allocationRatio: '101' })).statusCode).toBe(400);
    expect((await call('POST', '/api/v2/fixed-assets/changes', engineer, { assetId: asset.id, changeType: 'split', amount: '100', allocatedAmount: '50', reason: 'x' })).statusCode).toBe(422);
    expect((await call('POST', '/api/v2/fixed-assets/changes', engineer, { assetId: asset.id, changeType: 'split', amount: '100', allocationRatio: '0.50', reason: 'x' })).statusCode).toBe(422);
    expect((await call('POST', '/api/v2/fixed-assets/changes', engineer, { assetId: asset.id, changeType: 'transfer', reason: 'x', extra: 1 })).statusCode).toBe(400);
    // 资产不存在 404；目标资产不存在/等于源/已处置 422；split/merge 缺目标 422；不存在变更 404
    const nf = await call('POST', '/api/v2/fixed-assets/changes', engineer, { assetId: 'FA-00000000000000000000', changeType: 'transfer', reason: 'x' });
    expect(nf.statusCode).toBe(404);
    expect(nf.body.error?.code).toBe(ERROR_CODES.FINANCE_ASSET_NOT_FOUND);
    const self = await call('POST', '/api/v2/fixed-assets/changes', engineer, { assetId: asset.id, changeType: 'transfer', targetAssetId: asset.id, reason: 'x' });
    expect(self.statusCode).toBe(422);
    expect(self.body.error?.message).toBe('目标资产不能与源资产相同');
    const badTarget = await call('POST', '/api/v2/fixed-assets/changes', engineer, { assetId: asset.id, changeType: 'transfer', targetAssetId: 'FA-00000000000000000000', reason: 'x' });
    expect(badTarget.statusCode).toBe(422);
    expect(badTarget.body.error?.message).toBe('目标资产不存在');
    const noTarget = await call('POST', '/api/v2/fixed-assets/changes', engineer, { assetId: asset.id, changeType: 'merge', reason: 'x' });
    expect(noTarget.statusCode).toBe(422);
    expect(noTarget.body.error?.message).toBe('合并变更必须指定目标资产');
    // 拆分可不指定目标（批准时自动生成子卡）
    const splitAsset = await createCard({ name: uniq('待拆资产'), originalValue: '10000.00' });
    const splitNoTarget = await createChange({ assetId: splitAsset.id, changeType: 'split', amount: '1000.00', reason: '计划拆分' });
    expect(splitNoTarget).toMatchObject({ changeType: 'split', targetAssetId: null, amount: '1000.00', allocatedAmount: '1000.00', allocationRatio: '10.00' });
    await call('POST', `/api/v2/fixed-assets/changes/${splitNoTarget.id}/cancel`, engineer, {});
    const disposedAsset = await createCard({ name: uniq('已处置资产'), status: 'disposed' });
    const onDisposed = await call('POST', '/api/v2/fixed-assets/changes', engineer, { assetId: disposedAsset.id, changeType: 'transfer', reason: 'x' });
    expect(onDisposed.statusCode).toBe(422);
    expect(onDisposed.body.error?.message).toBe('已处置固定资产不可发起变更申请');
    const targetDisposed = await call('POST', '/api/v2/fixed-assets/changes', engineer, { assetId: asset.id, changeType: 'merge', targetAssetId: disposedAsset.id, reason: 'x' });
    expect(targetDisposed.statusCode).toBe(422);
    expect(targetDisposed.body.error?.message).toBe('目标资产已处置，不可作为变更目标');
    const chNf = await call('GET', '/api/v2/fixed-assets/changes/FAC-00000000000000000000', viewer);
    expect(chNf.statusCode).toBe(404);
    expect(chNf.body.error?.code).toBe(ERROR_CODES.FIXED_ASSET_CHANGE_NOT_FOUND);
  });

  it('批准 transfer / adjust / revalue / append：更新卡片字段、履历 change、审计/outbox；无字段变化也推进版本', async () => {
    const asset = await createCard({ name: uniq('审批资产'), originalValue: '20000.00', usingDepartment: '内科', responsiblePerson: '赵工' });
    // transfer：科室/责任人变更
    const transfer = await createChange({ assetId: asset.id, changeType: 'transfer', toDepartment: '外科', toPerson: '钱工', reason: '调拨' });
    const ap = await call<{ item: ChangeItem }>('POST', `/api/v2/fixed-assets/changes/${transfer.id}/approve`, admin, { expectedVersion: 1, comment: '同意' });
    expect(ap.statusCode, JSON.stringify(ap.body)).toBe(200);
    expect(ap.body.data!.item).toMatchObject({ status: 'approved', statusLabel: '已批准', decidedBy: 'USR-T-ADMIN', decisionComment: '同意', version: 2 });
    expect(ap.body.data!.item.decidedAt).not.toBe('');
    let a = await assetOf(asset.id);
    expect(a).toMatchObject({ usingDepartment: '外科', responsiblePerson: '钱工', version: 3, status: 'in_use' });
    let hist = await historyOf(asset.id);
    expect(hist.map((x) => [x.assetVersion, x.action])).toEqual([[1, 'create'], [2, 'change'], [3, 'change']]);
    expect(hist[2]).toMatchObject({ operatorId: 'USR-T-ADMIN', fromStatus: 'in_use', toStatus: 'in_use', comment: '调拨：内科 → 外科，赵工 → 钱工' });
    expect(await auditCount(h.pool, `entity = 'finance_fixed_asset_change' AND entity_id = $1 AND action = 'fixed_asset_change.approve' AND entity_version = 2`, [transfer.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_fixed_asset_change' AND entity_id = $1 AND event_type = 'fixed_asset_change.approved' AND entity_version = 2`, [transfer.id])).toBe(1);
    expect(await auditCount(h.pool, `entity = 'finance_fixed_asset' AND entity_id = $1 AND action = 'fixed_asset_change.applied' AND entity_version = 3`, [asset.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_fixed_asset' AND entity_id = $1 AND event_type = 'fixed_asset.changed' AND entity_version = 3`, [asset.id])).toBe(1);
    // adjust：无字段变化（目标与当前相同）→ 仅推进版本 + 履历 change
    const adjust = await createChange({ assetId: asset.id, changeType: 'adjust', toDepartment: '外科', toPerson: '钱工', reason: '核对信息' });
    const apAdj = await call<{ item: ChangeItem }>('POST', `/api/v2/fixed-assets/changes/${adjust.id}/approve`, admin, { comment: '' });
    expect(apAdj.statusCode, JSON.stringify(apAdj.body)).toBe(200);
    expect(apAdj.body.data!.item).toMatchObject({ status: 'approved', decidedBy: 'USR-T-ADMIN', decisionComment: '', version: 2 });
    a = await assetOf(asset.id);
    expect(a.version).toBe(5);
    hist = await historyOf(asset.id);
    expect(hist.map((x) => [x.assetVersion, x.action])).toEqual([[1, 'create'], [2, 'change'], [3, 'change'], [4, 'change'], [5, 'change']]);
    expect(hist[4]?.comment).toBe(`信息调整：科室 外科，责任人 钱工（申请 ${adjust.id}）`);
    // revalue：原值改为 amount，净值 = 原值 - 累计折旧
    const revalue = await createChange({ assetId: asset.id, changeType: 'revalue', amount: '30000.00', reason: '重估' });
    const apRev = await call('POST', `/api/v2/fixed-assets/changes/${revalue.id}/approve`, admin, {});
    expect(apRev.statusCode, JSON.stringify(apRev.body)).toBe(200);
    a = await assetOf(asset.id);
    expect(a).toMatchObject({ originalValue: '30000.00', netBookValue: '30000.00', accumulatedDepreciation: '0.00', version: 7 });
    hist = await historyOf(asset.id);
    expect(hist.at(-1)).toMatchObject({ assetVersion: 7, action: 'change', comment: `重估原值：20000.00 → 30000.00（申请 ${revalue.id}）` });
    // append：原值 += amount
    const append = await createChange({ assetId: asset.id, changeType: 'append', amount: '5000.50', reason: '追加' });
    const apApp = await call('POST', `/api/v2/fixed-assets/changes/${append.id}/approve`, admin, {});
    expect(apApp.statusCode, JSON.stringify(apApp.body)).toBe(200);
    a = await assetOf(asset.id);
    expect(a).toMatchObject({ originalValue: '35000.50', netBookValue: '35000.50', version: 9 });
    hist = await historyOf(asset.id);
    expect(hist.at(-1)).toMatchObject({ assetVersion: 9, comment: `追加原值：30000.00 → 35000.50（申请 ${append.id}）` });
    // 重估/追加金额必须 > 0（审批时校验）；重估后原值不得低于累计折旧
    const dep = await call('POST', `/api/v2/fixed-assets/${asset.id}/depreciate`, admin, { period: '2026-01' });
    expect(dep.statusCode, JSON.stringify(dep.body)).toBe(200);
    const zeroRev = await createChange({ assetId: asset.id, changeType: 'revalue', amount: '0', reason: '零重估' });
    const apZero = await call('POST', `/api/v2/fixed-assets/changes/${zeroRev.id}/approve`, admin, {});
    expect(apZero.statusCode).toBe(422);
    expect(apZero.body.error?.message).toBe('重估/追加原值金额必须大于 0');
    const lowRev = await createChange({ assetId: asset.id, changeType: 'revalue', amount: '1.00', reason: '低重估' });
    const apLow = await call('POST', `/api/v2/fixed-assets/changes/${lowRev.id}/approve`, admin, {});
    expect(apLow.statusCode).toBe(422);
    expect(apLow.body.error?.message).toBe('变更后原值不得低于累计折旧（净值不能为负）');
    // 失败的审批不落任何变更：申请仍 pending，卡片版本不变（仅发起时推进：1+5 次发起+4 次成功审批+1 次折旧 = 12）
    const still = await call<{ item: ChangeItem }>('GET', `/api/v2/fixed-assets/changes/${lowRev.id}`, viewer);
    expect(still.body.data!.item).toMatchObject({ status: 'pending', version: 1 });
    expect((await assetOf(asset.id)).version).toBe(12);
  });

  it('批准 dispose：卡片 status=disposed、履历 disposal；资产已处置后非 dispose 申请不可再执行（422）', async () => {
    const asset = await createCard({ name: uniq('处置资产'), originalValue: '8000.00' });
    const other = await createChange({ assetId: asset.id, changeType: 'transfer', toDepartment: '待定', reason: '先发起' });
    const dispose = await createChange({ assetId: asset.id, changeType: 'dispose', reason: '报废' });
    // 先处置通过
    const apDisp = await call<{ item: ChangeItem }>('POST', `/api/v2/fixed-assets/changes/${dispose.id}/approve`, admin, { comment: '同意报废' });
    expect(apDisp.statusCode, JSON.stringify(apDisp.body)).toBe(200);
    expect(apDisp.body.data!.item).toMatchObject({ status: 'approved', version: 2 });
    const a = await assetOf(asset.id);
    expect(a).toMatchObject({ status: 'disposed', statusLabel: '已处置', version: 4 });
    const hist = await historyOf(asset.id);
    expect(hist.map((x) => [x.assetVersion, x.action, x.fromStatus, x.toStatus])).toEqual([[1, 'create', null, 'in_use'], [2, 'change', 'in_use', 'in_use'], [3, 'change', 'in_use', 'in_use'], [4, 'disposal', 'in_use', 'disposed']]);
    expect(hist[3]?.comment).toBe(`处置审批通过（申请 ${dispose.id}）：同意报废`);
    expect(await outboxCount(h.pool, `entity = 'finance_fixed_asset' AND entity_id = $1 AND event_type = 'fixed_asset.changed' AND entity_version = 4`, [asset.id])).toBe(1);
    // 处置后再批准其他类型 422
    const apOther = await call('POST', `/api/v2/fixed-assets/changes/${other.id}/approve`, admin, {});
    expect(apOther.statusCode).toBe(422);
    expect(apOther.body.error?.message).toBe('资产已处置，变更申请不可再执行');
  });
});
