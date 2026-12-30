import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { auditCount, outboxCount } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import {
  setupFinance,
  uniq,
  uniqCode,
  type FinanceCtx,
  type AssetItem,
  type DepreciationItem,
} from './finance-fixture.js';

/**
 * S5-b finance 固定资产与折旧 API 集成测试（真实 PG app 角色 + buildApp + 会话）：
 * 固定资产卡片编号唯一 409、设备存在性 422、净值 = 原值 - 累计折旧、处置只读 422、列表筛选；
 * 折旧月度计提（直线法/双倍余额递减法）、同资产同期间 409、早于启用月 422、已提足 422、资产详情含明细与版本联动。
 */
let c: FinanceCtx;
let h: FinanceCtx['h'];
let admin: string;
let auditor: string;
let engineer: string;
let viewer: string;
let call: FinanceCtx['call'];
let createAsset: FinanceCtx['createAsset'];

beforeAll(async () => {
  c = await setupFinance();
  h = c.h;
  admin = c.admin;
  auditor = c.auditor;
  engineer = c.engineer;
  viewer = c.viewer;
  call = c.call;
  createAsset = c.createAsset;
});

afterAll(async () => {
  await h.close();
});

describe('finance API：固定资产（编号唯一/设备校验/净值/处置只读/列表筛选）', () => {
  it('固定资产：FA- 卡片编号唯一 409、设备存在性 422、净值=原值-累计折旧、处置只读 422、列表筛选', async () => {
    const cardNo = uniqCode('FA');
    const asset = await createAsset({ cardNo, name: uniq('CT 机'), category: 'medical_equipment', originalValue: '120000.00', residualRate: '5.00', usefulLifeYears: 10, depreciationMethod: 'straight_line', startDate: '2026-01-01', usingDepartment: '影像科', responsiblePerson: '王工' });
    expect(asset.id).toMatch(/^FA-[A-Za-z0-9_-]{6,64}$/);
    expect(asset).toMatchObject({ cardNo, name: asset.name, category: 'medical_equipment', categoryLabel: '医疗设备', originalValue: '120000.00', residualRate: '5.00', usefulLifeYears: 10, depreciationMethod: 'straight_line', depreciationMethodLabel: '年限平均法', accumulatedDepreciation: '0.00', netBookValue: '120000.00', startDate: '2026-01-01', usingDepartment: '影像科', responsiblePerson: '王工', equipmentId: null, status: 'in_use', statusLabel: '在用', version: 1, entryCount: 0, lastPeriod: null });
    expect(await auditCount(h.pool, `entity = 'finance_fixed_asset' AND entity_id = $1 AND action = 'finance.asset.create' AND entity_version = 1`, [asset.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_fixed_asset' AND entity_id = $1 AND event_type = 'finance.asset.created'`, [asset.id])).toBe(1);
    // 重复卡片编号 409
    const dup = await call('POST', '/api/v2/finance/fixed-assets', admin, { cardNo, name: '重复卡片', startDate: '2026-01-01' });
    expect(dup.statusCode).toBe(409);
    expect(dup.body.error?.message).toContain('固定资产卡片编号已存在');
    // 关联设备不存在 422
    const badEq = await call('POST', '/api/v2/finance/fixed-assets', admin, { cardNo: uniqCode('FA'), name: '设备不存在', startDate: '2026-01-01', equipmentId: 'EQ-00000000000000000000' });
    expect(badEq.statusCode).toBe(422);
    expect(badEq.body.error?.message).toContain('关联设备不存在');
    // 编辑：乐观锁 + 原值调整后净值同步 + 设备不存在 422
    const upd = await call<{ item: AssetItem }>('PUT', `/api/v2/finance/fixed-assets/${asset.id}`, engineer, { expectedVersion: 1, cardNo, name: 'CT 机（更新）', category: 'medical_equipment', originalValue: '150000.00', residualRate: '5.00', usefulLifeYears: 10, depreciationMethod: 'straight_line', startDate: '2026-01-01', usingDepartment: '影像科', responsiblePerson: '王工', status: 'in_use', remark: '调值' });
    expect(upd.statusCode).toBe(200);
    expect(upd.body.data!.item).toMatchObject({ name: 'CT 机（更新）', originalValue: '150000.00', netBookValue: '150000.00', version: 2, remark: '调值' });
    const stale = await call('PUT', `/api/v2/finance/fixed-assets/${asset.id}`, admin, { expectedVersion: 1, cardNo, name: '旧版本', startDate: '2026-01-01' });
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error?.code).toBe(ERROR_CODES.VERSION_CONFLICT);
    const badEqUpd = await call('PUT', `/api/v2/finance/fixed-assets/${asset.id}`, admin, { expectedVersion: 2, cardNo, name: 'x', startDate: '2026-01-01', equipmentId: 'EQ-00000000000000000000' });
    expect(badEqUpd.statusCode).toBe(422);
    // 原值低于累计折旧（先计提一次再下调原值）→ 422
    const acc = await call<{ item: DepreciationItem }>('POST', '/api/v2/finance/depreciation', admin, { assetId: asset.id, period: '2026-01', note: '首月' });
    expect(acc.statusCode).toBe(200);
    const lower = await call('PUT', `/api/v2/finance/fixed-assets/${asset.id}`, admin, { expectedVersion: 3, cardNo, name: '调低原值', startDate: '2026-01-01', originalValue: '1.00' });
    expect(lower.statusCode).toBe(422);
    expect(lower.body.error?.message).toContain('净值不能为负');
    // 处置后只读：编辑 422、计提 422
    const disposed = await call<{ item: AssetItem }>('PUT', `/api/v2/finance/fixed-assets/${asset.id}`, admin, { expectedVersion: 3, cardNo, name: 'CT 机（更新）', startDate: '2026-01-01', originalValue: '150000.00', status: 'disposed' });
    expect(disposed.statusCode).toBe(200);
    expect(disposed.body.data!.item).toMatchObject({ status: 'disposed', statusLabel: '已处置', version: 4 });
    const editDisposed = await call('PUT', `/api/v2/finance/fixed-assets/${asset.id}`, admin, { expectedVersion: 4, cardNo, name: '处置后编辑', startDate: '2026-01-01' });
    expect(editDisposed.statusCode).toBe(422);
    expect(editDisposed.body.error?.message).toContain('已处置固定资产为只读');
    const accDisposed = await call('POST', '/api/v2/finance/depreciation', admin, { assetId: asset.id, period: '2026-02' });
    expect(accDisposed.statusCode).toBe(422);
    // 列表筛选 + 分页
    const list = await call<{ items: AssetItem[] }>('GET', `/api/v2/finance/fixed-assets?q=${encodeURIComponent(cardNo)}&category=medical_equipment&status=disposed&page=1&pageSize=10`, viewer);
    expect(list.statusCode).toBe(200);
    expect(list.body.data!.items.map((i) => i.id)).toEqual([asset.id]);
    expect((list.body as unknown as { meta: { page: number; pageSize: number; total: number } }).meta).toEqual({ page: 1, pageSize: 10, total: 1 });
    expect((await call('GET', '/api/v2/finance/fixed-assets?category=bogus', admin)).statusCode).toBe(400);
    expect((await call('GET', '/api/v2/finance/fixed-assets/FA-00000000000000000000', admin)).body.error?.code).toBe(ERROR_CODES.FINANCE_ASSET_NOT_FOUND);
  });

});

describe('finance API：折旧计提（整分计算/唯一/早于启用月/提足/双倍余额/详情联动）', () => {
  it('折旧计提：DPR- 明细、直线法整分计算、同资产同期间 409、早于启用月 422、已提足 422、资产详情含明细与版本联动', async () => {
    // 120000 原值，残值率 5% → 应计 114000；10 年 120 个月 → 月折旧 950.00
    const asset = await createAsset({ name: uniq('折旧资产'), originalValue: '120000.00', residualRate: '5.00', usefulLifeYears: 10, startDate: '2026-01-01' });
    const d1 = await call<{ item: DepreciationItem }>('POST', '/api/v2/finance/depreciation', engineer, { assetId: asset.id, period: '2026-01', note: '1 月计提' });
    expect(d1.statusCode).toBe(200);
    expect(d1.body.data!.item.id).toMatch(/^DPR-[A-Za-z0-9_-]{6,64}$/);
    expect(d1.body.data!.item).toMatchObject({ assetId: asset.id, assetName: asset.name, assetCardNo: asset.cardNo, period: '2026-01', method: 'straight_line', methodLabel: '年限平均法', amount: '950.00', accumulatedAfter: '950.00', netValueAfter: '119050.00', note: '1 月计提', createdBy: 'USR-T-ENG', version: 1 });
    expect(await auditCount(h.pool, `entity = 'finance_depreciation_entry' AND entity_id = $1 AND action = 'finance.depreciation.accrue' AND entity_version = 1`, [d1.body.data!.item.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_depreciation_entry' AND entity_id = $1 AND event_type = 'finance.depreciation.accrued'`, [d1.body.data!.item.id])).toBe(1);
    // 同期间重复 409
    const dup = await call('POST', '/api/v2/finance/depreciation', admin, { assetId: asset.id, period: '2026-01' });
    expect(dup.statusCode).toBe(409);
    expect(dup.body.error?.code).toBe(ERROR_CODES.CONFLICT);
    expect(dup.body.error?.message).toContain('已计提折旧');
    // 早于启用月 422
    const early = await call('POST', '/api/v2/finance/depreciation', admin, { assetId: asset.id, period: '2025-12' });
    expect(early.statusCode).toBe(422);
    expect(early.body.error?.message).toContain('不得早于资产启用月份');
    // 第二期：累计 1900.00，净值 118100.00，资产 version=2
    const d2 = await call<{ item: DepreciationItem }>('POST', '/api/v2/finance/depreciation', admin, { assetId: asset.id, period: '2026-02' });
    expect(d2.body.data!.item).toMatchObject({ period: '2026-02', amount: '950.00', accumulatedAfter: '1900.00', netValueAfter: '118100.00' });
    // 资产详情 { item, entries }
    const detail = await call<{ item: AssetItem; entries: DepreciationItem[] }>('GET', `/api/v2/finance/fixed-assets/${asset.id}`, viewer);
    expect(detail.statusCode).toBe(200);
    expect(detail.body.data!.item).toMatchObject({ accumulatedDepreciation: '1900.00', netBookValue: '118100.00', version: 3, entryCount: 2, lastPeriod: '2026-02' });
    expect(detail.body.data!.entries.map((e) => e.period)).toEqual(['2026-02', '2026-01']);
    // 折旧列表/详情筛选
    const list = await call<{ items: DepreciationItem[] }>('GET', `/api/v2/finance/depreciation?assetId=${asset.id}&period=2026-01&page=1&pageSize=10`, auditor);
    expect(list.statusCode).toBe(200);
    expect(list.body.data!.items.map((e) => e.id)).toEqual([d1.body.data!.item.id]);
    expect((list.body as unknown as { meta: { page: number; pageSize: number; total: number } }).meta).toEqual({ page: 1, pageSize: 10, total: 1 });
    const one = await call<{ item: DepreciationItem }>('GET', `/api/v2/finance/depreciation/${d1.body.data!.item.id}`, admin);
    expect(one.statusCode).toBe(200);
    expect(one.body.data!.item).toMatchObject({ id: d1.body.data!.item.id, period: '2026-01' });
    expect((await call('GET', '/api/v2/finance/depreciation/DPR-00000000000000000000', admin)).body.error?.code).toBe(ERROR_CODES.FINANCE_DEPRECIATION_NOT_FOUND);
    expect((await call('GET', '/api/v2/finance/depreciation?period=2026-13', admin)).statusCode).toBe(400);
    // 已提足：原值 1200、残值率 0、1 年（12 个月）→ 月折旧 100；提满 12 期后第 13 期 422
    const small = await createAsset({ name: uniq('小额资产'), originalValue: '1200.00', residualRate: '0', usefulLifeYears: 1, startDate: '2026-01-01' });
    for (let m = 1; m <= 12; m += 1) {
      const r = await call('POST', '/api/v2/finance/depreciation', admin, { assetId: small.id, period: `2026-${String(m).padStart(2, '0')}` });
      expect(r.statusCode, `month ${m}`).toBe(200);
    }
    const fullDetail = await call<{ item: AssetItem }>('GET', `/api/v2/finance/fixed-assets/${small.id}`, admin);
    expect(fullDetail.body.data!.item).toMatchObject({ accumulatedDepreciation: '1200.00', netBookValue: '0.00', version: 13, entryCount: 12 });
    const over = await call('POST', '/api/v2/finance/depreciation', admin, { assetId: small.id, period: '2027-01' });
    expect(over.statusCode).toBe(422);
    expect(over.body.error?.message).toContain('已提足折旧');
    // 双倍余额递减法：首月 = 120000×2/120 = 2000.00
    const ddb = await createAsset({ name: uniq('双倍余额资产'), originalValue: '120000.00', residualRate: '5.00', usefulLifeYears: 10, depreciationMethod: 'double_declining', startDate: '2026-01-01' });
    const ddbEntry = await call<{ item: DepreciationItem }>('POST', '/api/v2/finance/depreciation', admin, { assetId: ddb.id, period: '2026-01' });
    expect(ddbEntry.statusCode).toBe(200);
    expect(ddbEntry.body.data!.item).toMatchObject({ method: 'double_declining', methodLabel: '双倍余额递减法', amount: '2000.00', accumulatedAfter: '2000.00', netValueAfter: '118000.00' });
    // 不存在资产 404
    const nf = await call('POST', '/api/v2/finance/depreciation', admin, { assetId: 'FA-00000000000000000000', period: '2026-01' });
    expect(nf.statusCode).toBe(404);
    expect(nf.body.error?.code).toBe(ERROR_CODES.FINANCE_ASSET_NOT_FOUND);
  });
});
