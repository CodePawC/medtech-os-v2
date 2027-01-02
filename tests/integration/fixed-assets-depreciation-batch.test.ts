import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { auditCount, outboxCount } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import {
  setupFixedAssets,
  cleanupFixedAssets,
  uniq,
  type FixedAssetsCtx,
  type FixedAssetItem,
  type HistoryItem,
  type DepreciationItem,
} from './fixed-assets-fixture.js';

/**
 * fixed-assets API + SSR 集成测试（批量计提折旧，P7-D）：
 * POST /api/v2/fixed-assets/depreciations/batch：锁定全部未处置卡片，逐卡计提或跳过（期间早于启用月份 / 本期已计提 / 已提足折旧），
 * 单事务全部成功或全部回滚；逐卡折旧记录 + 卡片累计折旧/净值/version + 履历 depreciation + 审计/outbox；批次审计/outbox；
 * 幂等重放原样返回；RBAC 403；非法入参 400。
 * SSR：GET/POST /fixed-assets/depreciation/batch（表单默认当月、成功渲染结果页、校验失败 400 回显、非表单 415、只读角色 403、未登录 302）。
 */
let c: FixedAssetsCtx;
let h: FixedAssetsCtx['h'];
let admin: string;
let auditor: string;
let engineer: string;
let viewer: string;
let call: FixedAssetsCtx['call'];
let createCard: FixedAssetsCtx['createCard'];
let postForm: FixedAssetsCtx['postForm'];
let getPage: FixedAssetsCtx['getPage'];

interface BatchItem {
  assetId: string;
  cardNo: string;
  name: string;
  outcome: string;
  reason: string;
  amount: string;
  accumulatedAfter: string;
  netValueAfter: string;
}
interface BatchResult {
  period: string;
  total: number;
  accrued: number;
  skipped: number;
  items: BatchItem[];
}

beforeAll(async () => {
  c = await setupFixedAssets();
  h = c.h;
  admin = c.admin;
  auditor = c.auditor;
  engineer = c.engineer;
  viewer = c.viewer;
  call = c.call;
  createCard = c.createCard;
  postForm = c.postForm;
  getPage = c.getPage;
});

afterAll(async () => {
  await cleanupFixedAssets(h.pool);
  await h.close();
});

async function assetOf(assetId: string): Promise<FixedAssetItem> {
  const res = await call<{ item: FixedAssetItem }>('GET', `/api/v2/fixed-assets/${assetId}`, viewer);
  expect(res.statusCode).toBe(200);
  return res.body.data!.item;
}

async function historyOf(assetId: string): Promise<HistoryItem[]> {
  const res = await call<{ items: HistoryItem[] }>('GET', `/api/v2/fixed-assets/${assetId}/history`, viewer);
  expect(res.statusCode).toBe(200);
  return res.body.data!.items;
}

describe('fixed-assets API：批量计提折旧（逐卡计提/跳过、单事务、幂等、RBAC）', () => {
  it('混合结果：应计提 / 期间早于启用月份 / 本期已计提 / 已提足折旧；已处置不参与；逐卡与批次审计/outbox；重复执行全部跳过', async () => {
    // 清空其他用例遗留卡片（仅保留本用例创建的三张）
    await h.pool.query('DELETE FROM finance_fixed_asset_history');
    await h.pool.query('DELETE FROM finance_depreciation_entries');
    await h.pool.query('DELETE FROM finance_fixed_assets');
    const normal = await createCard({ name: uniq('批量正常'), originalValue: '12000.00', residualRate: '0', usefulLifeYears: 1, startDate: '2026-01-01' });
    const already = await createCard({ name: uniq('批量已计提'), originalValue: '12000.00', residualRate: '0', usefulLifeYears: 1, startDate: '2026-01-01' });
    const full = await createCard({ name: uniq('批量已提足'), originalValue: '100.00', residualRate: '0', usefulLifeYears: 1, startDate: '2026-01-01' });
    const future = await createCard({ name: uniq('批量未启用'), originalValue: '1200.00', residualRate: '0', usefulLifeYears: 1, startDate: '2026-06-01' });
    const disposed = await createCard({ name: uniq('批量已处置'), originalValue: '1200.00', residualRate: '0', usefulLifeYears: 1, startDate: '2026-01-01' });
    expect((await call('POST', `/api/v2/fixed-assets/${already.id}/depreciate`, admin, { period: '2026-02' })).statusCode).toBe(200);
    // full：一次性提足（100/12 个月 → 每月 8.33，最后一个月补足到 100.00；这里直接改累计折旧为 100 模拟已提足）
    await h.pool.query(`UPDATE finance_fixed_assets SET accumulated_depreciation = 100.00, net_book_value = 0.00 WHERE id = $1`, [full.id]);
    expect((await call('POST', `/api/v2/fixed-assets/${disposed.id}/status`, admin, { expectedVersion: 1, status: 'disposed' })).statusCode).toBe(200);

    const res = await call<{ item: BatchResult }>('POST', '/api/v2/fixed-assets/depreciations/batch', engineer, { period: '2026-02', note: '二月批量' });
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    const result = res.body.data!.item;
    expect(result.period).toBe('2026-02');
    const byId = new Map(result.items.map((i) => [i.assetId, i]));
    expect(result.items.map((i) => i.assetId)).not.toContain(disposed.id);
    expect(result.total).toBe(result.items.length);
    expect(result.accrued + result.skipped).toBe(result.total);
    // normal：应计提（12000 / 12 = 1000.00）
    expect(byId.get(normal.id)).toMatchObject({ cardNo: normal.cardNo, name: normal.name, outcome: 'accrued', reason: '', amount: '1000.00', accumulatedAfter: '1000.00', netValueAfter: '11000.00' });
    // already：本期已计提
    expect(byId.get(already.id)).toMatchObject({ outcome: 'skipped', reason: '本期已计提', amount: '0.00', accumulatedAfter: '1000.00', netValueAfter: '11000.00' });
    // full：已提足折旧
    expect(byId.get(full.id)).toMatchObject({ outcome: 'skipped', reason: '已提足折旧', amount: '0.00', accumulatedAfter: '100.00', netValueAfter: '0.00' });
    // future：期间早于启用月份
    expect(byId.get(future.id)).toMatchObject({ outcome: 'skipped', reason: '期间早于启用月份（2026-06）', amount: '0.00', accumulatedAfter: '0.00', netValueAfter: '1200.00' });
    expect(result.accrued).toBe(1);
    expect(result.skipped).toBe(3);
    // normal 卡片：累计折旧/净值/版本 + 履历 + 折旧明细
    const normalAfter = await assetOf(normal.id);
    expect(normalAfter).toMatchObject({ accumulatedDepreciation: '1000.00', netBookValue: '11000.00', version: 2, entryCount: 1, lastPeriod: '2026-02' });
    const hist = await historyOf(normal.id);
    expect(hist.map((x) => [x.assetVersion, x.action])).toEqual([[1, 'create'], [2, 'depreciation']]);
    expect(hist[1]).toMatchObject({ fromStatus: 'in_use', toStatus: 'in_use', operatorId: 'USR-T-ENG', comment: '批量计提 2026-02 折旧 1000.00 元' });
    const deps = await call<{ items: DepreciationItem[] }>('GET', `/api/v2/fixed-assets/${normal.id}/depreciations`, viewer);
    expect(deps.body.data!.items[0]).toMatchObject({ period: '2026-02', amount: '1000.00', accumulatedAfter: '1000.00', netValueAfter: '11000.00', note: '二月批量', createdBy: 'USR-T-ENG' });
    // 跳过卡片不改写
    expect(await assetOf(already.id)).toMatchObject({ version: 2, entryCount: 1 });
    expect(await assetOf(future.id)).toMatchObject({ version: 1, entryCount: 0 });
    // 审计/outbox：逐卡 accrue + 批次
    const entryId = deps.body.data!.items[0]!.id;
    expect(await auditCount(h.pool, `entity = 'finance_depreciation_entry' AND entity_id = $1 AND action = 'fixed_asset.depreciation.accrue' AND entity_version = 1`, [entryId])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_depreciation_entry' AND entity_id = $1 AND event_type = 'fixed_asset.depreciation.accrued'`, [entryId])).toBe(1);
    expect(await auditCount(h.pool, `entity = 'finance_fixed_asset' AND entity_id = '2026-02' AND action = 'fixed_asset.depreciation.batch'`, [])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_fixed_asset' AND entity_id = '2026-02' AND event_type = 'fixed_asset.depreciation.batch_accrued'`, [])).toBe(1);
    // 重复执行同期间：全部跳过（已计提 / 已提足 / 早于启用），不产生新折旧记录
    const again = await call<{ item: BatchResult }>('POST', '/api/v2/fixed-assets/depreciations/batch', admin, { period: '2026-02' });
    expect(again.statusCode, JSON.stringify(again.body)).toBe(200);
    expect(again.body.data!.item.accrued).toBe(0);
    expect(again.body.data!.item.skipped).toBe(4);
    const againById = new Map(again.body.data!.item.items.map((i) => [i.assetId, i]));
    expect(againById.get(normal.id)).toMatchObject({ outcome: 'skipped', reason: '本期已计提' });
    expect((await assetOf(normal.id)).version).toBe(2);
    // 已处置卡片被跳过/排除后版本不变（状态变更推进到 2）
    expect((await assetOf(disposed.id)).version).toBe(2);
  });

  it('幂等重放：同 key 同 payload 返回首次批次结果原样并标记 Idempotency-Replayed；同 key 不同 payload 409；非法入参 400；RBAC 403', async () => {
    const idem = `fa-batch-${uniq('K')}`;
    const body = { period: '2026-03', note: '幂等批量' };
    const first = await call<{ item: BatchResult }>('POST', '/api/v2/fixed-assets/depreciations/batch', engineer, body, { 'idempotency-key': idem });
    expect(first.statusCode, JSON.stringify(first.body)).toBe(200);
    expect(first.headers['idempotency-replayed']).toBe('false');
    const snapshot = JSON.stringify(first.body.data!.item);
    const normalId = first.body.data!.item.items.find((i) => i.outcome === 'accrued')?.assetId;
    expect(normalId).toBeDefined();
    const versionAfterFirst = (await assetOf(normalId!)).version;
    const again = await call<{ item: BatchResult }>('POST', '/api/v2/fixed-assets/depreciations/batch', engineer, body, { 'idempotency-key': idem });
    expect(again.statusCode).toBe(200);
    expect(again.headers['idempotency-replayed']).toBe('true');
    expect(JSON.stringify(again.body.data!.item)).toBe(snapshot);
    expect((await assetOf(normalId!)).version).toBe(versionAfterFirst);
    const mismatch = await call('POST', '/api/v2/fixed-assets/depreciations/batch', engineer, { period: '2026-04', note: '幂等批量' }, { 'idempotency-key': idem });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.body.error?.code).toBe(ERROR_CODES.IDEMPOTENCY_MISMATCH);
    // 非法入参 400
    expect((await call('POST', '/api/v2/fixed-assets/depreciations/batch', admin, { period: '2026-13' })).statusCode).toBe(400);
    expect((await call('POST', '/api/v2/fixed-assets/depreciations/batch', admin, {})).statusCode).toBe(400);
    expect((await call('POST', '/api/v2/fixed-assets/depreciations/batch', admin, { period: '2026-05', note: 'x'.repeat(501) })).statusCode).toBe(400);
    expect((await call('POST', '/api/v2/fixed-assets/depreciations/batch', admin, { period: '2026-05', extra: 1 })).statusCode).toBe(400);
    // RBAC：只读角色写 403；可读角色无批量读接口（404 路由不存在，不影响）
    expect((await call('POST', '/api/v2/fixed-assets/depreciations/batch', viewer, { period: '2026-05' })).statusCode).toBe(403);
    expect((await call('POST', '/api/v2/fixed-assets/depreciations/batch', auditor, { period: '2026-05' })).statusCode).toBe(403);
    // 列表仍可读
    expect((await call('GET', '/api/v2/fixed-assets', viewer)).statusCode).toBe(200);
  });
});

describe('fixed-assets SSR：批量计提折旧页面（表单 / 结果页 / 校验 / 415 / RBAC）', () => {
  it('GET 表单页（默认当月、写入口仅写角色）；POST 表单提交渲染结果页；校验失败 400 回显；非表单 415；只读角色 403；未登录 302', async () => {
    const period = '2026-07';
    const g = await getPage(engineer, '/fixed-assets/depreciation/batch');
    expect(g.statusCode).toBe(200);
    expect(g.body).toContain('批量计提折旧');
    expect(g.body).toContain('action="/fixed-assets/depreciation/batch"');
    expect(g.body).toContain('name="period"');
    expect(g.body).toContain('name="note"');
    expect(g.body).toContain('name="_idempotencyKey"');
    expect(g.body).toMatch(/<input id="f-period" name="period" type="text" value="\d{4}-\d{2}"/);
    // 只读角色也能看表单页（FIXED_ASSET_READ），但无写表单、POST 403
    const ro = await getPage(viewer, '/fixed-assets/depreciation/batch');
    expect(ro.statusCode).toBe(200);
    expect(ro.body).toContain('当前账号为只读角色');
    expect(ro.body).not.toContain('action="/fixed-assets/depreciation/batch"');
    const roPost = await postForm(viewer, '/fixed-assets/depreciation/batch', `period=${period}&note=x`);
    expect(roPost.statusCode).toBe(403);
    // 未登录 302
    const anon = await getPage(null, '/fixed-assets/depreciation/batch');
    expect(anon.statusCode).toBe(302);
    expect(anon.location).toContain('/login');
    // 非表单提交 415
    const headers415 = { ...c.formHeaders(engineer), 'content-type': 'application/json' };
    const notForm = await h.app.inject({ method: 'POST', url: '/fixed-assets/depreciation/batch', headers: headers415, payload: JSON.stringify({ period }) });
    expect(notForm.statusCode).toBe(415);
    // 校验失败 400 回显（期间格式非法）
    const bad = await postForm(engineer, '/fixed-assets/depreciation/batch', 'period=2026-13&note=x&_idempotencyKey=ssr-bad');
    expect(bad.statusCode).toBe(400);
    expect(bad.body).toContain('请填写计提期间');
    // 正常提交：渲染结果页（汇总 + 逐卡明细）
    await createCard({ name: uniq('SSR批量一'), originalValue: '12000.00', residualRate: '0', usefulLifeYears: 1, startDate: '2026-01-01' });
    await createCard({ name: uniq('SSR批量二'), originalValue: '600.00', residualRate: '0', usefulLifeYears: 1, startDate: '2026-01-01' });
    const okRes = await postForm(engineer, '/fixed-assets/depreciation/batch', `period=${period}&note=${encodeURIComponent('七月批量')}&_idempotencyKey=ssr-${uniq('k')}`);
    expect(okRes.statusCode, okRes.body.slice(0, 400)).toBe(200);
    expect(okRes.body).toContain('批量计提结果（2026-07）');
    expect(okRes.body).toContain('已计提');
    expect(okRes.body).toContain('¥1000.00');
    expect(okRes.body).toContain('¥11000.00');
    expect(okRes.body).toContain('¥50.00');
    expect(okRes.body).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
    expect(okRes.body).not.toMatch(/\sstyle\s*=\s*["']/i);
    // 列表中写入口链接（engineer 有，viewer 无）
    const listW = await getPage(engineer, '/fixed-assets');
    expect(listW.body).toContain('href="/fixed-assets/depreciation/batch"');
    expect(listW.body).toContain('批量计提折旧');
    const listR = await getPage(viewer, '/fixed-assets');
    expect(listR.body).not.toContain('href="/fixed-assets/depreciation/batch"');
  });
});
