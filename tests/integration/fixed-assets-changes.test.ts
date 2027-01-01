import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { auditCount, outboxCount } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import {
  setupFixedAssets,
  cleanupFixedAssets,
  uniq,
  uniqCode,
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
let auditor: string;
let engineer: string;
let viewer: string;
let call: FixedAssetsCtx['call'];
let createCard: FixedAssetsCtx['createCard'];
let createChange: FixedAssetsCtx['createChange'];

beforeAll(async () => {
  c = await setupFixedAssets();
  h = c.h;
  admin = c.admin;
  auditor = c.auditor;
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
    const noTarget = await call('POST', '/api/v2/fixed-assets/changes', engineer, { assetId: asset.id, changeType: 'split', reason: 'x' });
    expect(noTarget.statusCode).toBe(422);
    expect(noTarget.body.error?.message).toBe('拆分/合并变更必须指定目标资产');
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

describe('fixed-assets API：拆分 / 合并 / 驳回 / 撤销 / 幂等 / RBAC', () => {
  it('split：目标卡片写 split 履历并推进目标版本、源卡片写 split 履历、累计拆分额 ≤ 原值；merge 双方写 merge 履历', async () => {
    const source = await createCard({ name: uniq('拆分源'), originalValue: '10000.00' });
    const target = await createCard({ name: uniq('拆分目标'), originalValue: '1000.00' });
    const split = await createChange({ assetId: source.id, changeType: 'split', targetAssetId: target.id, amount: '4000.00', reason: '拆分' });
    const ap = await call('POST', `/api/v2/fixed-assets/changes/${split.id}/approve`, admin, { comment: '同意拆分' });
    expect(ap.statusCode, JSON.stringify(ap.body)).toBe(200);
    // 源卡片：发起 version 1→2，审批 2→3；原值/累计折旧不变
    const src = await assetOf(source.id);
    expect(src).toMatchObject({ originalValue: '10000.00', accumulatedDepreciation: '0.00', netBookValue: '10000.00', version: 3 });
    // 目标卡片：仅写履历并推进版本 1→2
    const tgt = await assetOf(target.id);
    expect(tgt).toMatchObject({ originalValue: '1000.00', version: 2 });
    const tgtHist = await historyOf(target.id);
    expect(tgtHist.map((x) => [x.assetVersion, x.action])).toEqual([[1, 'create'], [2, 'split']]);
    expect(tgtHist[1]).toMatchObject({ fromStatus: 'in_use', toStatus: 'in_use', operatorId: 'USR-T-ADMIN', comment: `由资产 ${source.cardNo} 拆分并入 4000.00 元（申请 ${split.id}）` });
    const srcHist = await historyOf(source.id);
    expect(srcHist.at(-1)).toMatchObject({ assetVersion: 3, action: 'split', comment: `拆分至 ${target.cardNo}，金额 4000.00 元（申请 ${split.id}）` });
    expect(await auditCount(h.pool, `entity = 'finance_fixed_asset' AND entity_id = $1 AND action = 'fixed_asset_change.applied' AND entity_version = 3 AND detail->>'changeType' = 'split'`, [source.id])).toBe(1);
    // 累计拆分超过原值 422：4000 + 7000 > 10000
    const over = await createChange({ assetId: source.id, changeType: 'split', targetAssetId: target.id, amount: '7000.00', reason: '超限' });
    const apOver = await call('POST', `/api/v2/fixed-assets/changes/${over.id}/approve`, admin, {});
    expect(apOver.statusCode).toBe(422);
    expect(apOver.body.error?.message).toBe('拆分金额合计不得超过资产原值');
    // 拆分金额必须 > 0
    const zero = await createChange({ assetId: source.id, changeType: 'split', targetAssetId: target.id, amount: '0', reason: '零拆分' });
    const apZero = await call('POST', `/api/v2/fixed-assets/changes/${zero.id}/approve`, admin, {});
    expect(apZero.statusCode).toBe(422);
    expect(apZero.body.error?.message).toBe('拆分金额必须大于 0');
    // merge：双方履历 merge，不改原值/累计折旧
    const merger = await createCard({ name: uniq('合并源'), originalValue: '6000.00' });
    const merged = await createCard({ name: uniq('合并目标'), originalValue: '3000.00' });
    const merge = await createChange({ assetId: merger.id, changeType: 'merge', targetAssetId: merged.id, amount: '6000.00', reason: '合并' });
    const apMerge = await call('POST', `/api/v2/fixed-assets/changes/${merge.id}/approve`, admin, {});
    expect(apMerge.statusCode, JSON.stringify(apMerge.body)).toBe(200);
    expect(await assetOf(merger.id)).toMatchObject({ originalValue: '6000.00', version: 3 });
    expect(await assetOf(merged.id)).toMatchObject({ originalValue: '3000.00', version: 2 });
    const mergedHist = await historyOf(merged.id);
    expect(mergedHist.map((x) => [x.assetVersion, x.action])).toEqual([[1, 'create'], [2, 'merge']]);
    expect(mergedHist[1]?.comment).toBe(`由资产 ${merger.cardNo} 合并并入（金额 6000.00 元，申请 ${merge.id}）`);
    const mergerHist = await historyOf(merger.id);
    expect(mergerHist.at(-1)).toMatchObject({ assetVersion: 3, action: 'merge', comment: `合并至 ${merged.cardNo}，金额 6000.00 元（申请 ${merge.id}）` });
    // 审批时目标卡片已被删除（FK target_asset_id ON DELETE SET NULL）→ 422 合并变更缺少目标资产
    const orphan = await createCard({ name: uniq('孤立目标') });
    const orphanCh = await createChange({ assetId: merger.id, changeType: 'merge', targetAssetId: orphan.id, amount: '1.00', reason: '目标将删除' });
    await h.pool.query('DELETE FROM finance_fixed_assets WHERE id = $1', [orphan.id]);
    const apOrphan = await call('POST', `/api/v2/fixed-assets/changes/${orphanCh.id}/approve`, admin, {});
    expect(apOrphan.statusCode).toBe(422);
    expect(apOrphan.body.error?.message).toBe('合并变更缺少目标资产');
    // 失败审批后申请仍 pending、源卡片版本不变
    const orphanStill = await call<{ item: ChangeItem }>('GET', `/api/v2/fixed-assets/changes/${orphanCh.id}`, viewer);
    expect(orphanStill.body.data!.item).toMatchObject({ status: 'pending', version: 1 });
    expect((await assetOf(merger.id)).version).toBe(4);
  });

  it('驳回 / 撤销：仅 pending；驳回写 decided_by/at + 审计/outbox；撤销不写 decided_by；已决策再操作 422；乐观锁冲突 409', async () => {
    const asset = await createCard({ name: uniq('决策资产'), originalValue: '5000.00' });
    const rej = await createChange({ assetId: asset.id, changeType: 'transfer', toDepartment: 'A', reason: '驳回测试' });
    const apRej = await call<{ item: ChangeItem }>('POST', `/api/v2/fixed-assets/changes/${rej.id}/reject`, admin, { expectedVersion: 1, comment: '理由不足' });
    expect(apRej.statusCode, JSON.stringify(apRej.body)).toBe(200);
    expect(apRej.body.data!.item).toMatchObject({ status: 'rejected', statusLabel: '已驳回', decidedBy: 'USR-T-ADMIN', decisionComment: '理由不足', version: 2 });
    expect(apRej.body.data!.item.decidedAt).not.toBe('');
    expect(await auditCount(h.pool, `entity = 'finance_fixed_asset_change' AND entity_id = $1 AND action = 'fixed_asset_change.reject' AND entity_version = 2`, [rej.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_fixed_asset_change' AND entity_id = $1 AND event_type = 'fixed_asset_change.rejected'`, [rej.id])).toBe(1);
    const again = await call('POST', `/api/v2/fixed-assets/changes/${rej.id}/approve`, admin, {});
    expect(again.statusCode).toBe(422);
    expect(again.body.error?.message).toBe('仅待审批的变更申请可批准');
    const rejAgain = await call('POST', `/api/v2/fixed-assets/changes/${rej.id}/reject`, admin, {});
    expect(rejAgain.statusCode).toBe(422);
    expect(rejAgain.body.error?.message).toBe('仅待审批的变更申请可驳回');
    // 撤销
    const can = await createChange({ assetId: asset.id, changeType: 'transfer', toDepartment: 'B', reason: '撤销测试' });
    const apCan = await call<{ item: ChangeItem }>('POST', `/api/v2/fixed-assets/changes/${can.id}/cancel`, engineer, { comment: '不需要了' });
    expect(apCan.statusCode, JSON.stringify(apCan.body)).toBe(200);
    expect(apCan.body.data!.item).toMatchObject({ status: 'cancelled', statusLabel: '已撤销', decidedBy: null, decisionComment: '不需要了', version: 2 });
    expect(await auditCount(h.pool, `entity = 'finance_fixed_asset_change' AND entity_id = $1 AND action = 'fixed_asset_change.cancel' AND entity_version = 2`, [can.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_fixed_asset_change' AND entity_id = $1 AND event_type = 'fixed_asset_change.cancelled'`, [can.id])).toBe(1);
    const canAgain = await call('POST', `/api/v2/fixed-assets/changes/${can.id}/cancel`, admin, {});
    expect(canAgain.statusCode).toBe(422);
    expect(canAgain.body.error?.message).toBe('仅待审批的变更申请可撤销');
    // 乐观锁：expectedVersion 不匹配 409 VERSION_CONFLICT；不存在 404
    const lock = await createChange({ assetId: asset.id, changeType: 'transfer', toDepartment: 'C', reason: '锁' });
    const stale = await call('POST', `/api/v2/fixed-assets/changes/${lock.id}/approve`, admin, { expectedVersion: 99 });
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error?.code).toBe(ERROR_CODES.VERSION_CONFLICT);
    const nf = await call('POST', '/api/v2/fixed-assets/changes/FAC-00000000000000000000/approve', admin, {});
    expect(nf.statusCode).toBe(404);
    expect(nf.body.error?.code).toBe(ERROR_CODES.FIXED_ASSET_CHANGE_NOT_FOUND);
    // 撤销/驳回不推进卡片版本（仅发起时推进）：资产当前版本 = 1 建卡 + 3 次发起 = 4
    expect((await assetOf(asset.id)).version).toBe(4);
  });

  it('幂等重放与 RBAC：同 key 同 payload 重放首次结果；同 key 不同 payload 409；只读角色写 403、可读 200', async () => {
    const asset = await createCard({ name: uniq('幂等变更资产'), originalValue: '9000.00' });
    const idem = `fa-chg-${uniqCode('K')}`;
    const body = { assetId: asset.id, changeType: 'transfer', toDepartment: 'D', reason: '幂等' };
    const first = await call<{ item: ChangeItem }>('POST', '/api/v2/fixed-assets/changes', engineer, body, { 'idempotency-key': idem });
    expect(first.statusCode, JSON.stringify(first.body)).toBe(200);
    expect(first.headers['idempotency-replayed']).toBe('false');
    const again = await call<{ item: ChangeItem }>('POST', '/api/v2/fixed-assets/changes', engineer, body, { 'idempotency-key': idem });
    expect(again.statusCode).toBe(200);
    expect(again.headers['idempotency-replayed']).toBe('true');
    expect(again.body.data!.item.id).toBe(first.body.data!.item.id);
    // 重放不重复推进卡片版本：建卡 1 + 发起 1 = 2
    expect((await assetOf(asset.id)).version).toBe(2);
    const mismatch = await call('POST', '/api/v2/fixed-assets/changes', engineer, { ...body, reason: '不同' }, { 'idempotency-key': idem });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.body.error?.code).toBe(ERROR_CODES.IDEMPOTENCY_MISMATCH);
    // 审批幂等
    const apIdem = `fa-apv-${uniqCode('K')}`;
    const apBody = { comment: '幂等批准' };
    const ap1 = await call<{ item: ChangeItem }>('POST', `/api/v2/fixed-assets/changes/${first.body.data!.item.id}/approve`, admin, apBody, { 'idempotency-key': apIdem });
    expect(ap1.statusCode, JSON.stringify(ap1.body)).toBe(200);
    expect(ap1.headers['idempotency-replayed']).toBe('false');
    const ap2 = await call<{ item: ChangeItem }>('POST', `/api/v2/fixed-assets/changes/${first.body.data!.item.id}/approve`, admin, apBody, { 'idempotency-key': apIdem });
    expect(ap2.statusCode).toBe(200);
    expect(ap2.headers['idempotency-replayed']).toBe('true');
    expect(ap2.body.data!.item).toMatchObject({ id: first.body.data!.item.id, status: 'approved', version: 2 });
    // RBAC：viewer/auditor 写入 403；可读
    const ch = await createChange({ assetId: asset.id, changeType: 'transfer', toDepartment: 'E', reason: 'rbac' });
    expect((await call('POST', '/api/v2/fixed-assets/changes', viewer, { assetId: asset.id, changeType: 'transfer', reason: 'x' })).statusCode).toBe(403);
    expect((await call('POST', '/api/v2/fixed-assets/changes', auditor, { assetId: asset.id, changeType: 'transfer', reason: 'x' })).statusCode).toBe(403);
    expect((await call('POST', `/api/v2/fixed-assets/changes/${ch.id}/approve`, viewer, {})).statusCode).toBe(403);
    expect((await call('POST', `/api/v2/fixed-assets/changes/${ch.id}/reject`, auditor, {})).statusCode).toBe(403);
    expect((await call('POST', `/api/v2/fixed-assets/changes/${ch.id}/cancel`, viewer, {})).statusCode).toBe(403);
    expect((await call('GET', '/api/v2/fixed-assets/changes', viewer)).statusCode).toBe(200);
    expect((await call('GET', `/api/v2/fixed-assets/changes/${ch.id}`, auditor)).statusCode).toBe(200);
    // 非法枚举查询 400；不存在路径参数格式非法 400
    expect((await call('GET', '/api/v2/fixed-assets/changes?status=bogus', admin)).statusCode).toBe(400);
    expect((await call('GET', '/api/v2/fixed-assets/changes/BAD-ID', admin)).statusCode).toBe(400);
  });
});
