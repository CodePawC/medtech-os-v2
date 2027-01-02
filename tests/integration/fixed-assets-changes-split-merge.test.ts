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

describe('fixed-assets API：拆分 / 合并（0020 分摊原值守恒）/ 驳回 / 撤销 / 幂等 / RBAC', () => {
  it('split 指定目标：源卡原值 -= amount、目标 += amount（守恒）、双履历；累计拆分 ≤ 原值；拆分后原值 ≥ 累计折旧；金额 <= 0 422', async () => {
    const source = await createCard({ name: uniq('拆分源'), originalValue: '10000.00' });
    const target = await createCard({ name: uniq('拆分目标'), originalValue: '1000.00' });
    const split = await createChange({ assetId: source.id, changeType: 'split', targetAssetId: target.id, amount: '4000.00', reason: '拆分' });
    expect(split).toMatchObject({ amount: '4000.00', allocatedAmount: '4000.00', allocationRatio: '40.00' });
    const ap = await call<{ item: ChangeItem }>('POST', `/api/v2/fixed-assets/changes/${split.id}/approve`, admin, { comment: '同意拆分' });
    expect(ap.statusCode, JSON.stringify(ap.body)).toBe(200);
    expect(ap.body.data!.item).toMatchObject({ allocatedAmount: '4000.00', allocationRatio: '40.00' });
    // 源卡片：发起 version 1→2，审批 2→3；原值 10000 - 4000 = 6000，净值 = 新原值 - 累计折旧
    const src = await assetOf(source.id);
    expect(src).toMatchObject({ originalValue: '6000.00', accumulatedDepreciation: '0.00', netBookValue: '6000.00', version: 3 });
    // 目标卡片：原值 1000 + 4000 = 5000，净值同步；仅写履历并推进版本 1→2
    const tgt = await assetOf(target.id);
    expect(tgt).toMatchObject({ originalValue: '5000.00', accumulatedDepreciation: '0.00', netBookValue: '5000.00', version: 2 });
    // 守恒：源卡减少 4000 = 目标卡增加 4000
    expect((10000 - Number(src.originalValue)).toFixed(2)).toBe((Number(tgt.originalValue) - 1000).toFixed(2));
    const tgtHist = await historyOf(target.id);
    expect(tgtHist.map((x) => [x.assetVersion, x.action])).toEqual([[1, 'create'], [2, 'split']]);
    expect(tgtHist[1]).toMatchObject({ fromStatus: 'in_use', toStatus: 'in_use', operatorId: 'USR-T-ADMIN', comment: `由资产 ${source.cardNo} 拆分并入 4000.00 元（申请 ${split.id}）` });
    const srcHist = await historyOf(source.id);
    expect(srcHist.at(-1)).toMatchObject({ assetVersion: 3, action: 'split', comment: `拆分至 ${target.cardNo}，金额 4000.00 元（申请 ${split.id}）` });
    expect(await auditCount(h.pool, `entity = 'finance_fixed_asset' AND entity_id = $1 AND action = 'fixed_asset_change.applied' AND entity_version = 3 AND detail->>'changeType' = 'split'`, [source.id])).toBe(1);
    // 累计拆分超过源卡原值 422（发起层即拒绝，分摊比例上限 100%）：源卡原值现 6000，再拆 7000 > 6000
    const over = await call('POST', '/api/v2/fixed-assets/changes', engineer, { assetId: source.id, changeType: 'split', targetAssetId: target.id, amount: '7000.00', reason: '超限' });
    expect(over.statusCode).toBe(422);
    expect(over.body.error?.message).toBe('拆分金额合计不得超过资产原值');
    // 拆分金额必须 > 0（发起与审批两层）
    const zeroPost = await call('POST', '/api/v2/fixed-assets/changes', engineer, { assetId: source.id, changeType: 'split', targetAssetId: target.id, amount: '0', reason: '零拆分' });
    expect(zeroPost.statusCode).toBe(422);
    expect(zeroPost.body.error?.message).toBe('拆分金额必须大于 0');
    // 直接写入非法 0 金额的待审批申请绕过发起校验 → 审批时仍 422
    await h.pool.query(
      `INSERT INTO finance_fixed_asset_changes (id, asset_id, target_asset_id, change_type, from_department, to_department, from_person, to_person, amount, reason, status, requested_by, version)
       VALUES ($1, $2, $3, 'split', '', '', '', '', 0, '零拆分', 'pending', $4, 1)`,
      [`FAC-${uniqCode('ZERO')}`, source.id, target.id, 'USR-T-ENG'],
    );
    const zeroRow = await h.pool.query<{ id: string }>(`SELECT id FROM finance_fixed_asset_changes WHERE reason = '零拆分' AND asset_id = $1`, [source.id]);
    const zeroId = zeroRow.rows[0]!.id;
    const apZero = await call('POST', `/api/v2/fixed-assets/changes/${zeroId}/approve`, admin, {});
    expect(apZero.statusCode).toBe(422);
    expect(apZero.body.error?.message).toBe('拆分金额必须大于 0');
    // 拆分后原值不得低于累计折旧：source 已计折旧 5000（原值 6000），再拆 2000 < 5000 → 422
    const dep = await call('POST', `/api/v2/fixed-assets/${source.id}/depreciate`, admin, { period: '2026-01' });
    expect(dep.statusCode, JSON.stringify(dep.body)).toBe(200);
    const lowAsset = await createCard({ name: uniq('折旧后拆分'), originalValue: '8000.00', residualRate: '5.00', startDate: '2026-01-01' });
    const d1 = await call('POST', `/api/v2/fixed-assets/${lowAsset.id}/depreciate`, admin, { period: '2026-01' });
    expect(d1.statusCode).toBe(200);
    const accAfter = (await assetOf(lowAsset.id)).accumulatedDepreciation;
    expect(Number(accAfter)).toBeGreaterThan(0);
    // 拆 7900 使剩余原值 100 < 已计提累计折旧
    const lowSplit = await createChange({ assetId: lowAsset.id, changeType: 'split', targetAssetId: target.id, amount: '7900.00', reason: '低于累计折旧' });
    const apLow = await call('POST', `/api/v2/fixed-assets/changes/${lowSplit.id}/approve`, admin, {});
    expect(apLow.statusCode).toBe(422);
    expect(apLow.body.error?.message).toBe('拆分后原值不得低于累计折旧');
    // 目标资产已处置 → 发起 422
    const disposedTarget = await createCard({ name: uniq('已处置目标'), status: 'disposed' });
    const badTgt = await call('POST', '/api/v2/fixed-assets/changes', engineer, { assetId: lowAsset.id, changeType: 'split', targetAssetId: disposedTarget.id, amount: '100.00', reason: '目标已处置' });
    expect(badTgt.statusCode).toBe(422);
    expect(badTgt.body.error?.message).toBe('目标资产已处置，不可作为变更目标');
  });

  it('split 不指定目标：批准时自动生成子卡（-S1 卡号、继承字段、原值=amount、净值=amount、in_use），回写 target_asset_id 并写子卡 split 履历', async () => {
    const source = await createCard({ name: uniq('无目标拆分源'), originalValue: '12000.00', residualRate: '5.00', usefulLifeYears: 8, depreciationMethod: 'straight_line', startDate: '2026-02-01', usingDepartment: '影像科', responsiblePerson: '王工' });
    const ch = await createChange({ assetId: source.id, changeType: 'split', amount: '3000.00', reason: '自动子卡' });
    expect(ch).toMatchObject({ targetAssetId: null, amount: '3000.00', allocatedAmount: '3000.00', allocationRatio: '25.00' });
    const ap = await call<{ item: ChangeItem }>('POST', `/api/v2/fixed-assets/changes/${ch.id}/approve`, admin, { comment: '同意' });
    expect(ap.statusCode, JSON.stringify(ap.body)).toBe(200);
    const approved = ap.body.data!.item;
    expect(approved.targetAssetId).toMatch(/^FA-[A-Za-z0-9_-]{6,64}$/);
    expect(approved.targetCardNo).toBe(`${source.cardNo}-S1`);
    const child = await assetOf(approved.targetAssetId!);
    expect(child).toMatchObject({
      cardNo: `${source.cardNo}-S1`,
      name: `${source.name}（拆分）`,
      category: source.category,
      originalValue: '3000.00',
      residualRate: '5.00',
      usefulLifeYears: 8,
      depreciationMethod: 'straight_line',
      startDate: '2026-02-01',
      usingDepartment: '影像科',
      responsiblePerson: '王工',
      accumulatedDepreciation: '0.00',
      netBookValue: '3000.00',
      equipmentId: null,
      equipmentName: null,
      status: 'in_use',
      remark: `由 ${source.cardNo} 拆分生成（申请 ${ch.id}）`,
      createdBy: 'USR-T-ADMIN',
      version: 1,
    });
    const childHist = await historyOf(child.id);
    expect(childHist).toHaveLength(1);
    expect(childHist[0]).toMatchObject({ assetVersion: 1, action: 'split', fromStatus: null, toStatus: 'in_use', operatorId: 'USR-T-ADMIN', comment: `由资产 ${source.cardNo} 拆分生成，原值 3000.00 元（申请 ${ch.id}）` });
    const src = await assetOf(source.id);
    expect(src).toMatchObject({ originalValue: '9000.00', accumulatedDepreciation: '0.00', netBookValue: '9000.00', version: 3 });
    expect(await auditCount(h.pool, `entity = 'finance_fixed_asset' AND entity_id = $1 AND action = 'fixed_asset_change.applied' AND entity_version = 3 AND detail->>'createdTargetAssetId' = $2`, [source.id, child.id])).toBe(1);
    // 第二次无目标拆分：生成 -S2 子卡
    const ch2 = await createChange({ assetId: source.id, changeType: 'split', amount: '1000.00', reason: '再次拆分' });
    expect(ch2.allocationRatio).toBe('11.11');
    const ap2 = await call<{ item: ChangeItem }>('POST', `/api/v2/fixed-assets/changes/${ch2.id}/approve`, admin, {});
    expect(ap2.statusCode, JSON.stringify(ap2.body)).toBe(200);
    expect(ap2.body.data!.item.targetCardNo).toBe(`${source.cardNo}-S2`);
    expect((await assetOf(source.id)).originalValue).toBe('8000.00');
  });

  it('merge：目标卡原值/累计折旧 += 源卡、源卡归零并 disposed（单条 UPDATE 版本+1）；双方 merge 履历；整卡合并金额须为源卡原值或留空；404/422', async () => {
    const merger = await createCard({ name: uniq('合并源'), originalValue: '6000.00' });
    const merged = await createCard({ name: uniq('合并目标'), originalValue: '3000.00' });
    // 两边先各计提一个月产生累计折旧，验证累计折旧并入
    expect((await call('POST', `/api/v2/fixed-assets/${merger.id}/depreciate`, admin, { period: '2026-01' })).statusCode).toBe(200);
    expect((await call('POST', `/api/v2/fixed-assets/${merged.id}/depreciate`, admin, { period: '2026-01' })).statusCode).toBe(200);
    const srcBefore = await assetOf(merger.id);
    const tgtBefore = await assetOf(merged.id);
    const srcAcc = srcBefore.accumulatedDepreciation;
    const tgtAcc = tgtBefore.accumulatedDepreciation;
    expect(Number(srcAcc)).toBeGreaterThan(0);
    expect(Number(tgtAcc)).toBeGreaterThan(0);
    // 金额留空（0）→ 落源卡原值；allocatedAmount = 源卡原值；allocationRatio = 100.00
    const merge = await createChange({ assetId: merger.id, changeType: 'merge', targetAssetId: merged.id, reason: '合并' });
    expect(merge).toMatchObject({ amount: '6000.00', allocatedAmount: '6000.00', allocationRatio: '100.00' });
    const apMerge = await call('POST', `/api/v2/fixed-assets/changes/${merge.id}/approve`, admin, {});
    expect(apMerge.statusCode, JSON.stringify(apMerge.body)).toBe(200);
    const mergedAfter = await assetOf(merged.id);
    const expOriginal = (Number(tgtBefore.originalValue) + Number(srcBefore.originalValue)).toFixed(2);
    const expAcc = (Number(tgtAcc) + Number(srcAcc)).toFixed(2);
    const expNbv = (Number(expOriginal) - Number(expAcc)).toFixed(2);
    expect(mergedAfter).toMatchObject({ originalValue: expOriginal, accumulatedDepreciation: expAcc, netBookValue: expNbv });
    expect(Number(mergedAfter.netBookValue)).toBeGreaterThanOrEqual(0);
    const mergedHist = await historyOf(merged.id);
    expect(mergedHist.at(-1)).toMatchObject({ assetVersion: mergedAfter.version, action: 'merge', fromStatus: 'in_use', toStatus: 'in_use', comment: `由 ${merger.cardNo} 合并并入原值 ${srcBefore.originalValue}、累计折旧 ${srcAcc}（申请 ${merge.id}）` });
    // 源卡：原值/累计折旧/净值归零 + disposed，版本只推进一次（发起 +1，审批 +1）
    const srcAfter = await assetOf(merger.id);
    expect(srcAfter).toMatchObject({ originalValue: '0.00', accumulatedDepreciation: '0.00', netBookValue: '0.00', status: 'disposed', statusLabel: '已处置' });
    expect(srcAfter.version).toBe(srcBefore.version + 2);
    const mergerHist = await historyOf(merger.id);
    expect(mergerHist.at(-1)).toMatchObject({ assetVersion: srcAfter.version, action: 'merge', fromStatus: 'in_use', toStatus: 'disposed', comment: `合并至 ${merged.cardNo}（申请 ${merge.id}）` });
    expect(await auditCount(h.pool, `entity = 'finance_fixed_asset' AND entity_id = $1 AND action = 'fixed_asset_change.applied' AND detail->>'changeType' = 'merge' AND detail->>'sourceOriginal' = $2`, [merger.id, srcBefore.originalValue])).toBe(1);
    // 合并金额非源卡原值 422
    const merger2 = await createCard({ name: uniq('合并源2'), originalValue: '5000.00' });
    const badAmt = await call('POST', '/api/v2/fixed-assets/changes', engineer, { assetId: merger2.id, changeType: 'merge', targetAssetId: merged.id, amount: '1.00', reason: '错金额' });
    expect(badAmt.statusCode).toBe(422);
    expect(badAmt.body.error?.message).toBe('合并为整卡合并，金额须为源卡原值或留空');
    // allocatedAmount 与源卡原值不等 422
    const badAlloc = await call('POST', '/api/v2/fixed-assets/changes', engineer, { assetId: merger2.id, changeType: 'merge', targetAssetId: merged.id, amount: '5000.00', allocatedAmount: '4000.00', reason: '错分摊' });
    expect(badAlloc.statusCode).toBe(422);
    expect(badAlloc.body.error?.message).toBe('合并分摊金额须等于源卡原值');
    // allocationRatio 非 100 422
    const badRatio = await call('POST', '/api/v2/fixed-assets/changes', engineer, { assetId: merger2.id, changeType: 'merge', targetAssetId: merged.id, amount: '5000.00', allocationRatio: '50.00', reason: '错比例' });
    expect(badRatio.statusCode).toBe(422);
    expect(badRatio.body.error?.message).toBe('整卡合并的分摊比例应为 100.00%');
    // 审批时目标卡片已被删除（FK target_asset_id ON DELETE SET NULL）→ 422 合并变更缺少目标资产
    const orphan = await createCard({ name: uniq('孤立目标') });
    const orphanCh = await createChange({ assetId: merger2.id, changeType: 'merge', targetAssetId: orphan.id, reason: '目标将删除' });
    await h.pool.query('DELETE FROM finance_fixed_assets WHERE id = $1', [orphan.id]);
    const apOrphan = await call('POST', `/api/v2/fixed-assets/changes/${orphanCh.id}/approve`, admin, {});
    expect(apOrphan.statusCode).toBe(422);
    expect(apOrphan.body.error?.message).toBe('合并变更缺少目标资产');
    // 失败审批后申请仍 pending、源卡片版本不变（发起 +1：建卡 1→2）
    const orphanStill = await call<{ item: ChangeItem }>('GET', `/api/v2/fixed-assets/changes/${orphanCh.id}`, viewer);
    expect(orphanStill.body.data!.item).toMatchObject({ status: 'pending', version: 1 });
    expect((await assetOf(merger2.id)).version).toBe(2);
    // 审批前目标被处置 → 422（发起时目标仍在用；处置后审批拒绝）
    const merger3 = await createCard({ name: uniq('合并源3'), originalValue: '2000.00', residualRate: '0' });
    const soonDisposed = await createCard({ name: uniq('待处置目标'), originalValue: '1000.00', residualRate: '0' });
    const ch3 = await createChange({ assetId: merger3.id, changeType: 'merge', targetAssetId: soonDisposed.id, reason: '目标将处置' });
    const dispCh = await createChange({ assetId: soonDisposed.id, changeType: 'dispose', reason: '处置' });
    expect((await call('POST', `/api/v2/fixed-assets/changes/${dispCh.id}/approve`, admin, {})).statusCode).toBe(200);
    const ap3 = await call('POST', `/api/v2/fixed-assets/changes/${ch3.id}/approve`, admin, {});
    expect(ap3.statusCode).toBe(422);
    expect(ap3.body.error?.message).toBe('目标资产已处置，不可作为变更目标');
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
