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
  type HistoryItem,
  type DepreciationItem,
} from './fixed-assets-fixture.js';

/**
 * fixed-assets API 集成测试（卡片 / 状态 / 折旧）：真实 PG app 角色 + buildApp + 会话。
 * 覆盖自动卡片编号、重复编号 409、设备不存在 422、履历 create、编辑乐观锁/净值不得为负、状态变更（处置终态只读）、
 * 月度折旧（直线法/双倍余额递减/期间唯一 409/早于启用月 422/已提足 422/详情联动）、幂等重放、RBAC 403、列表筛选。
 */
let c: FixedAssetsCtx;
let h: FixedAssetsCtx['h'];
let admin: string;
let auditor: string;
let engineer: string;
let viewer: string;
let call: FixedAssetsCtx['call'];
let createCard: FixedAssetsCtx['createCard'];

beforeAll(async () => {
  c = await setupFixedAssets();
  h = c.h;
  admin = c.admin;
  auditor = c.auditor;
  engineer = c.engineer;
  viewer = c.viewer;
  call = c.call;
  createCard = c.createCard;
});

afterAll(async () => {
  await cleanupFixedAssets(h.pool);
  await h.close();
});

describe('fixed-assets API：卡片（自动编号/唯一/设备/履历/编辑/状态/只读）', () => {
  it('新建：cardNo 留空自动生成、重复 409、设备不存在 422、履历 create、审计/outbox 同事务', async () => {
    const auto = await createCard({ cardNo: '', name: uniq('自动编号资产'), originalValue: '1000.00' });
    expect(auto.id).toMatch(/^FA-[A-Za-z0-9_-]{6,64}$/);
    expect(auto.cardNo).toBe(auto.id.replace(/-/g, '').slice(0, 32));
    expect(auto.cardNo).toMatch(/^[A-Za-z0-9][A-Za-z0-9_-]{1,63}$/);
    expect(auto).toMatchObject({ category: 'medical_equipment', originalValue: '1000.00', residualRate: '5.00', usefulLifeYears: 5, depreciationMethod: 'straight_line', accumulatedDepreciation: '0.00', netBookValue: '1000.00', startDate: '2026-01-01', status: 'in_use', statusLabel: '在用', version: 1, entryCount: 0, lastPeriod: null });
    const hist = await call<{ items: HistoryItem[] }>('GET', `/api/v2/fixed-assets/${auto.id}/history`, viewer);
    expect(hist.statusCode).toBe(200);
    expect(hist.body.data!.items).toHaveLength(1);
    expect(hist.body.data!.items[0]).toMatchObject({ assetId: auto.id, assetVersion: 1, action: 'create', actionLabel: '新建', fromStatus: null, toStatus: 'in_use', operatorId: 'USR-T-ENG', comment: '新建固定资产卡片' });
    expect(await auditCount(h.pool, `entity = 'finance_fixed_asset' AND entity_id = $1 AND action = 'fixed_asset.create' AND entity_version = 1`, [auto.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_fixed_asset' AND entity_id = $1 AND event_type = 'fixed_asset.created'`, [auto.id])).toBe(1);
    // 重复卡片编号 409
    const cardNo = uniqCode('FAD');
    await createCard({ cardNo, name: uniq('重复测试') });
    const dup = await call('POST', '/api/v2/fixed-assets', admin, { cardNo, name: '重复卡片', startDate: '2026-01-01' });
    expect(dup.statusCode).toBe(409);
    expect(dup.body.error).toMatchObject({ code: ERROR_CODES.CONFLICT, message: '固定资产卡片编号已存在' });
    expect(dup.body.error?.details).toMatchObject({ field: 'cardNo' });
    // 设备不存在 422
    const badEq = await call('POST', '/api/v2/fixed-assets', admin, { cardNo: uniqCode('FAE'), name: '设备不存在', startDate: '2026-01-01', equipmentId: 'EQ-00000000000000000000' });
    expect(badEq.statusCode).toBe(422);
    expect(badEq.body.error?.message).toBe('关联设备不存在');
    // 非法入参 400（cardNo 格式 / 金额 3 位小数 / 日期不存在 / 未知字段）
    expect((await call('POST', '/api/v2/fixed-assets', admin, { name: 'x', startDate: '2026-01-01', cardNo: 'A' })).statusCode).toBe(400);
    expect((await call('POST', '/api/v2/fixed-assets', admin, { name: 'x', startDate: '2026-01-01', originalValue: '1.234' })).statusCode).toBe(400);
    expect((await call('POST', '/api/v2/fixed-assets', admin, { name: 'x', startDate: '2026-02-30' })).statusCode).toBe(400);
    expect((await call('POST', '/api/v2/fixed-assets', admin, { name: 'x', startDate: '2026-01-01', extra: 1 })).statusCode).toBe(400);
    // 不存在 404
    const nf = await call('GET', '/api/v2/fixed-assets/FA-00000000000000000000', admin);
    expect(nf.statusCode).toBe(404);
    expect(nf.body.error?.code).toBe(ERROR_CODES.FINANCE_ASSET_NOT_FOUND);
  });

  it('编辑：乐观锁 409、状态变更履历、原值不得低于累计折旧 422、处置后只读 422、状态命令终态校验', async () => {
    const cardNo = uniqCode('FAU');
    const asset = await createCard({ cardNo, name: uniq('编辑资产'), originalValue: '150000.00', usefulLifeYears: 10, usingDepartment: '影像科', responsiblePerson: '王工' });
    // 编辑（名称/备注/原值/科室）：version 1 → 2，履历 action=update
    const upd = await call<{ item: FixedAssetItem }>('PUT', `/api/v2/fixed-assets/${asset.id}`, engineer, { expectedVersion: 1, cardNo, name: '编辑资产（修订）', category: 'medical_equipment', originalValue: '180000.00', residualRate: '5.00', usefulLifeYears: 10, depreciationMethod: 'straight_line', startDate: '2026-01-01', usingDepartment: '影像科', responsiblePerson: '李工', status: 'in_use', remark: '调值' });
    expect(upd.statusCode, JSON.stringify(upd.body)).toBe(200);
    expect(upd.body.data!.item).toMatchObject({ name: '编辑资产（修订）', originalValue: '180000.00', netBookValue: '180000.00', responsiblePerson: '李工', status: 'in_use', version: 2, remark: '调值' });
    expect(await auditCount(h.pool, `entity = 'finance_fixed_asset' AND entity_id = $1 AND action = 'fixed_asset.update' AND entity_version = 2`, [asset.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_fixed_asset' AND entity_id = $1 AND event_type = 'fixed_asset.updated' AND entity_version = 2`, [asset.id])).toBe(1);
    // 乐观锁冲突 409 VERSION_CONFLICT
    const stale = await call('PUT', `/api/v2/fixed-assets/${asset.id}`, admin, { expectedVersion: 1, cardNo, name: '旧版本', startDate: '2026-01-01' });
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error?.code).toBe(ERROR_CODES.VERSION_CONFLICT);
    // 编辑中变更状态 → 履历 status_change / 审计 fixed_asset.status / outbox status_changed
    const stUpd = await call<{ item: FixedAssetItem }>('PUT', `/api/v2/fixed-assets/${asset.id}`, admin, { expectedVersion: 2, cardNo, name: '编辑资产（修订）', startDate: '2026-01-01', originalValue: '180000.00', status: 'idle' });
    expect(stUpd.statusCode).toBe(200);
    expect(stUpd.body.data!.item).toMatchObject({ status: 'idle', version: 3 });
    expect(await auditCount(h.pool, `entity = 'finance_fixed_asset' AND entity_id = $1 AND action = 'fixed_asset.status' AND entity_version = 3`, [asset.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_fixed_asset' AND entity_id = $1 AND event_type = 'fixed_asset.status_changed' AND entity_version = 3`, [asset.id])).toBe(1);
    let hist = await call<{ items: HistoryItem[] }>('GET', `/api/v2/fixed-assets/${asset.id}/history`, admin);
    expect(hist.body.data!.items.map((x) => [x.assetVersion, x.action, x.fromStatus, x.toStatus])).toEqual([[1, 'create', null, 'in_use'], [2, 'update', 'in_use', 'in_use'], [3, 'status_change', 'in_use', 'idle']]);
    // 状态命令：同状态 422；idle → in_use 成功（version 4）
    const same = await call('POST', `/api/v2/fixed-assets/${asset.id}/status`, engineer, { expectedVersion: 3, status: 'idle' });
    expect(same.statusCode).toBe(422);
    expect(same.body.error?.message).toContain('固定资产已处于「idle」状态');
    const toUse = await call<{ item: FixedAssetItem }>('POST', `/api/v2/fixed-assets/${asset.id}/status`, engineer, { expectedVersion: 3, status: 'in_use', comment: '恢复使用' });
    expect(toUse.statusCode).toBe(200);
    expect(toUse.body.data!.item).toMatchObject({ status: 'in_use', version: 4 });
    // 计提一次后下调原值低于累计折旧 → 422 净值不能为负
    const acc = await call<{ item: DepreciationItem }>('POST', `/api/v2/fixed-assets/${asset.id}/depreciate`, admin, { period: '2026-01', note: '首月' });
    expect(acc.statusCode).toBe(200);
    const lower = await call('PUT', `/api/v2/fixed-assets/${asset.id}`, admin, { expectedVersion: 5, cardNo, name: '调低原值', startDate: '2026-01-01', originalValue: '1.00' });
    expect(lower.statusCode).toBe(422);
    expect(lower.body.error?.message).toBe('原值不得低于累计折旧（净值不能为负）');
    // 状态命令处置 → 履历 disposal + 终态只读
    const disposed = await call<{ item: FixedAssetItem }>('POST', `/api/v2/fixed-assets/${asset.id}/status`, admin, { expectedVersion: 5, status: 'disposed', comment: '报废处置' });
    expect(disposed.statusCode).toBe(200);
    expect(disposed.body.data!.item).toMatchObject({ status: 'disposed', statusLabel: '已处置', version: 6 });
    hist = await call<{ items: HistoryItem[] }>('GET', `/api/v2/fixed-assets/${asset.id}/history`, admin);
    expect(hist.body.data!.items.at(-1)).toMatchObject({ assetVersion: 6, action: 'disposal', fromStatus: 'in_use', toStatus: 'disposed', comment: '报废处置' });
    const editDisposed = await call('PUT', `/api/v2/fixed-assets/${asset.id}`, admin, { expectedVersion: 6, cardNo, name: '处置后编辑', startDate: '2026-01-01' });
    expect(editDisposed.statusCode).toBe(422);
    expect(editDisposed.body.error?.message).toBe('已处置固定资产为只读，不可编辑');
    const statusDisposed = await call('POST', `/api/v2/fixed-assets/${asset.id}/status`, admin, { expectedVersion: 6, status: 'idle' });
    expect(statusDisposed.statusCode).toBe(422);
    expect(statusDisposed.body.error?.message).toBe('已处置固定资产为终态，不可变更状态');
    const accDisposed = await call('POST', `/api/v2/fixed-assets/${asset.id}/depreciate`, admin, { period: '2026-02' });
    expect(accDisposed.statusCode).toBe(422);
    expect(accDisposed.body.error?.message).toBe('已处置固定资产不可计提折旧');
    // 列表筛选 + 分页 + 非法枚举 400
    const list = await call<{ items: FixedAssetItem[] }>('GET', `/api/v2/fixed-assets?q=${encodeURIComponent(cardNo)}&category=medical_equipment&status=disposed&page=1&pageSize=10`, viewer);
    expect(list.statusCode).toBe(200);
    expect(list.body.data!.items.map((i) => i.id)).toEqual([asset.id]);
    expect((list.body as unknown as { meta: { page: number; pageSize: number; total: number } }).meta).toEqual({ page: 1, pageSize: 10, total: 1 });
    expect((await call('GET', '/api/v2/fixed-assets?category=bogus', admin)).statusCode).toBe(400);
    expect((await call('GET', '/api/v2/fixed-assets?pageSize=101', admin)).statusCode).toBe(400);
  });
});

describe('fixed-assets API：折旧计提（整分计算/唯一/早于启用月/提足/双倍余额/明细）', () => {
  it('直线法 950.00 / 重复 409 / 早于启用月 422 / 详情 entries / 折旧列表 / 提足 422 / 双倍余额 2000.00', async () => {
    // 120000 原值，残值率 5% → 应计 114000；10 年 120 个月 → 月折旧 950.00
    const asset = await createCard({ name: uniq('折旧资产'), originalValue: '120000.00', residualRate: '5.00', usefulLifeYears: 10, startDate: '2026-01-01' });
    const d1 = await call<{ item: DepreciationItem }>('POST', `/api/v2/fixed-assets/${asset.id}/depreciate`, engineer, { period: '2026-01', note: '1 月计提' });
    expect(d1.statusCode, JSON.stringify(d1.body)).toBe(200);
    expect(d1.body.data!.item.id).toMatch(/^DPR-[A-Za-z0-9_-]{6,64}$/);
    expect(d1.body.data!.item).toMatchObject({ assetId: asset.id, assetName: asset.name, assetCardNo: asset.cardNo, period: '2026-01', method: 'straight_line', methodLabel: '年限平均法', amount: '950.00', accumulatedAfter: '950.00', netValueAfter: '119050.00', note: '1 月计提', createdBy: 'USR-T-ENG', version: 1 });
    expect(await auditCount(h.pool, `entity = 'finance_depreciation_entry' AND entity_id = $1 AND action = 'fixed_asset.depreciation.accrue' AND entity_version = 1`, [d1.body.data!.item.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_depreciation_entry' AND entity_id = $1 AND event_type = 'fixed_asset.depreciation.accrued'`, [d1.body.data!.item.id])).toBe(1);
    // 同期间重复 409
    const dup = await call('POST', `/api/v2/fixed-assets/${asset.id}/depreciate`, admin, { period: '2026-01' });
    expect(dup.statusCode).toBe(409);
    expect(dup.body.error).toMatchObject({ code: ERROR_CODES.CONFLICT, message: '该资产在此期间已计提折旧' });
    // 早于启用月 422
    const early = await call('POST', `/api/v2/fixed-assets/${asset.id}/depreciate`, admin, { period: '2025-12' });
    expect(early.statusCode).toBe(422);
    expect(early.body.error?.message).toBe('计提期间不得早于资产启用月份（2026-01）');
    // 第二期：累计 1900.00，净值 118100.00，资产 version=3（新建 1 + 首期 1 + 第二期 1）
    const d2 = await call<{ item: DepreciationItem }>('POST', `/api/v2/fixed-assets/${asset.id}/depreciate`, admin, { period: '2026-02' });
    expect(d2.statusCode).toBe(200);
    expect(d2.body.data!.item).toMatchObject({ period: '2026-02', amount: '950.00', accumulatedAfter: '1900.00', netValueAfter: '118100.00' });
    // 详情 { item, entries }（期间倒序）
    const detail = await call<{ item: FixedAssetItem; entries: DepreciationItem[] }>('GET', `/api/v2/fixed-assets/${asset.id}`, viewer);
    expect(detail.statusCode).toBe(200);
    expect(detail.body.data!.item).toMatchObject({ accumulatedDepreciation: '1900.00', netBookValue: '118100.00', version: 3, entryCount: 2, lastPeriod: '2026-02' });
    expect(detail.body.data!.entries.map((e) => e.period)).toEqual(['2026-02', '2026-01']);
    // 折旧明细列表
    const deps = await call<{ items: DepreciationItem[] }>('GET', `/api/v2/fixed-assets/${asset.id}/depreciations`, auditor);
    expect(deps.statusCode).toBe(200);
    expect(deps.body.data!.items.map((e) => e.id)).toEqual([d2.body.data!.item.id, d1.body.data!.item.id]);
    expect((deps.body as unknown as { meta: { page: number; pageSize: number; total: number } }).meta).toEqual({ page: 1, pageSize: 2, total: 2 });
    // 履历包含 depreciation 记录（asset_version = 新版本）
    const hist = await call<{ items: HistoryItem[] }>('GET', `/api/v2/fixed-assets/${asset.id}/history`, admin);
    expect(hist.body.data!.items.map((x) => [x.assetVersion, x.action])).toEqual([[1, 'create'], [2, 'depreciation'], [3, 'depreciation']]);
    expect(hist.body.data!.items[1]).toMatchObject({ fromStatus: 'in_use', toStatus: 'in_use', comment: '计提 2026-01 折旧 950.00 元' });
    // 已提足：原值 1200、残值率 0、1 年（12 个月）→ 月折旧 100；提满 12 期后第 13 期 422
    const small = await createCard({ name: uniq('小额资产'), originalValue: '1200.00', residualRate: '0', usefulLifeYears: 1, startDate: '2026-01-01' });
    for (let m = 1; m <= 12; m += 1) {
      const r = await call('POST', `/api/v2/fixed-assets/${small.id}/depreciate`, admin, { period: `2026-${String(m).padStart(2, '0')}` });
      expect(r.statusCode, `month ${m}`).toBe(200);
    }
    const fullDetail = await call<{ item: FixedAssetItem }>('GET', `/api/v2/fixed-assets/${small.id}`, admin);
    expect(fullDetail.body.data!.item).toMatchObject({ accumulatedDepreciation: '1200.00', netBookValue: '0.00', version: 13, entryCount: 12 });
    const over = await call('POST', `/api/v2/fixed-assets/${small.id}/depreciate`, admin, { period: '2027-01' });
    expect(over.statusCode).toBe(422);
    expect(over.body.error?.message).toBe('该资产已提足折旧，无需继续计提');
    // 双倍余额递减法：首月 = 120000×2/120 = 2000.00
    const ddb = await createCard({ name: uniq('双倍余额资产'), originalValue: '120000.00', residualRate: '5.00', usefulLifeYears: 10, depreciationMethod: 'double_declining', startDate: '2026-01-01' });
    const ddbEntry = await call<{ item: DepreciationItem }>('POST', `/api/v2/fixed-assets/${ddb.id}/depreciate`, admin, { period: '2026-01' });
    expect(ddbEntry.statusCode).toBe(200);
    expect(ddbEntry.body.data!.item).toMatchObject({ method: 'double_declining', methodLabel: '双倍余额递减法', amount: '2000.00', accumulatedAfter: '2000.00', netValueAfter: '118000.00' });
    // 不存在资产 404；非法期间 400
    const nf = await call('POST', '/api/v2/fixed-assets/FA-00000000000000000000/depreciate', admin, { period: '2026-01' });
    expect(nf.statusCode).toBe(404);
    expect(nf.body.error?.code).toBe(ERROR_CODES.FINANCE_ASSET_NOT_FOUND);
    expect((await call('POST', `/api/v2/fixed-assets/${asset.id}/depreciate`, admin, { period: '2026-13' })).statusCode).toBe(400);
    expect((await call('GET', '/api/v2/fixed-assets/FA-00000000000000000000/depreciations', admin)).body.error?.code).toBe(ERROR_CODES.FINANCE_ASSET_NOT_FOUND);
  });

  it('幂等重放：同 key 同 payload 返回首次结果并标记 Idempotency-Replayed；同 key 不同 payload 409；RBAC 只读角色写入 403', async () => {
    const idem = `fa-idem-${uniqCode('K')}`;
    const body = { cardNo: uniqCode('FAI'), name: uniq('幂等资产'), startDate: '2026-01-01' };
    const first = await call<{ item: FixedAssetItem }>('POST', '/api/v2/fixed-assets', engineer, body, { 'idempotency-key': idem });
    expect(first.statusCode).toBe(200);
    expect(first.headers['idempotency-replayed']).toBe('false');
    const again = await call<{ item: FixedAssetItem }>('POST', '/api/v2/fixed-assets', engineer, body, { 'idempotency-key': idem });
    expect(again.statusCode).toBe(200);
    expect(again.headers['idempotency-replayed']).toBe('true');
    expect(again.body.data!.item.id).toBe(first.body.data!.item.id);
    const mismatch = await call('POST', '/api/v2/fixed-assets', engineer, { ...body, name: '不同内容' }, { 'idempotency-key': idem });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.body.error?.code).toBe(ERROR_CODES.IDEMPOTENCY_MISMATCH);
    // RBAC：viewer / auditor 无 fixed_asset:write
    expect((await call('POST', '/api/v2/fixed-assets', viewer, { name: 'x', startDate: '2026-01-01' })).statusCode).toBe(403);
    expect((await call('POST', '/api/v2/fixed-assets', auditor, { name: 'x', startDate: '2026-01-01' })).statusCode).toBe(403);
    expect((await call('PUT', `/api/v2/fixed-assets/${first.body.data!.item.id}`, viewer, { expectedVersion: 1, cardNo: body.cardNo, name: 'x', startDate: '2026-01-01' })).statusCode).toBe(403);
    expect((await call('POST', `/api/v2/fixed-assets/${first.body.data!.item.id}/status`, viewer, { expectedVersion: 1, status: 'idle' })).statusCode).toBe(403);
    expect((await call('POST', `/api/v2/fixed-assets/${first.body.data!.item.id}/depreciate`, viewer, { period: '2026-01' })).statusCode).toBe(403);
    // viewer 可读
    expect((await call('GET', `/api/v2/fixed-assets/${first.body.data!.item.id}`, viewer)).statusCode).toBe(200);
    expect((await call('GET', `/api/v2/fixed-assets/${first.body.data!.item.id}/history`, viewer)).statusCode).toBe(200);
  });
});
