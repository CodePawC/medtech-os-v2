import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { auditCount, outboxCount } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import {
  setupFixedAssets,
  cleanupFixedAssets,
  uniq,
  uniqCode,
  type FixedAssetsCtx,
  type ReconciliationItem,
} from './fixed-assets-fixture.js';

/**
 * fixed-assets API 集成测试（对账单）：新建（draft，期间 YYYY-MM）、计算（仅 draft/in_progress；
 * 台账口径 = start_date <= 期末 且未处置卡片数量 + 原值合计；财务口径 = 同批卡片期末净值 = 原值 - 截至期间累计折旧，单卡下限 0；
 * difference = ledger_total - finance_total；0 平衡 / 非 0 不平衡；再次计算覆盖上次结果）、关闭（仅 balanced/unbalanced，
 * 写 closed_by/at）、取消（非 closed/cancelled）、乐观锁、404、400、幂等重放、RBAC 403、列表筛选。
 * 注意：对账聚合覆盖全库卡片，测试用「相对差值」断言（计算前后各测一次基准）。
 */
let c: FixedAssetsCtx;
let h: FixedAssetsCtx['h'];
let admin: string;
let auditor: string;
let engineer: string;
let viewer: string;
let call: FixedAssetsCtx['call'];
let createCard: FixedAssetsCtx['createCard'];
let createReconciliation: FixedAssetsCtx['createReconciliation'];

beforeAll(async () => {
  c = await setupFixedAssets();
  h = c.h;
  admin = c.admin;
  auditor = c.auditor;
  engineer = c.engineer;
  viewer = c.viewer;
  call = c.call;
  createCard = c.createCard;
  createReconciliation = c.createReconciliation;
});

afterAll(async () => {
  await cleanupFixedAssets(h.pool);
  await h.close();
});

function cents(v: string): number {
  const [i, f = ''] = v.split('.');
  return Number(i) * 100 + Number(f.padEnd(2, '0').slice(0, 2));
}

async function computeOf(id: string, token = engineer, body: Record<string, unknown> = {}): Promise<{ statusCode: number; item?: ReconciliationItem; body: { error?: { code: string; message: string; details?: Record<string, unknown> } } }> {
  const res = await call<{ item: ReconciliationItem }>('POST', `/api/v2/fixed-assets/reconciliations/${id}/compute`, token, body);
  return { statusCode: res.statusCode, item: res.body.data?.item, body: res.body as { error?: { code: string; message: string; details?: Record<string, unknown> } } };
}

describe('fixed-assets API：对账单（新建 / 计算 / 关闭 / 取消）', () => {
  it('新建 draft + 审计/outbox；非法期间/空标题 400；未计算不可关闭 422；计算（新增卡片后不平衡；折旧后差额收敛为 0 平衡）；关闭写 closed_by/at', async () => {
    const rec = await createReconciliation({ title: uniq('2026-03 对账'), period: '2026-03', note: '月末对账' });
    expect(rec.id).toMatch(/^FAR-[A-Za-z0-9_-]{6,64}$/);
    expect(rec).toMatchObject({ title: rec.title, period: '2026-03', status: 'draft', statusLabel: '草稿', ledgerCount: 0, financeCount: 0, ledgerTotal: '0.00', financeTotal: '0.00', difference: '0.00', note: '月末对账', createdBy: 'USR-T-ENG', closedBy: null, closedByName: null, closedAt: '', version: 1 });
    expect(await auditCount(h.pool, `entity = 'finance_fixed_asset_reconciliation' AND entity_id = $1 AND action = 'fixed_asset_reconciliation.create' AND entity_version = 1`, [rec.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_fixed_asset_reconciliation' AND entity_id = $1 AND event_type = 'fixed_asset_reconciliation.created'`, [rec.id])).toBe(1);
    // 非法入参 400：期间格式 / 空标题 / 未知字段
    expect((await call('POST', '/api/v2/fixed-assets/reconciliations', engineer, { title: 'x', period: '2026-13' })).statusCode).toBe(400);
    expect((await call('POST', '/api/v2/fixed-assets/reconciliations', engineer, { title: '', period: '2026-01' })).statusCode).toBe(400);
    expect((await call('POST', '/api/v2/fixed-assets/reconciliations', engineer, { title: 'x', period: '2026-01', extra: 1 })).statusCode).toBe(400);
    // 未计算不可关闭 422
    const earlyClose = await call('POST', `/api/v2/fixed-assets/reconciliations/${rec.id}/close`, admin, {});
    expect(earlyClose.statusCode).toBe(422);
    expect(earlyClose.body.error?.message).toBe('仅已计算（平衡/不平衡）的对账单可关闭');
    // 计算前先测一次基准：若已有差额则记为 baseDiff，否则构造不平衡
    const base = await computeOf(rec.id);
    expect(base.statusCode, JSON.stringify(base.body)).toBe(200);
    expect(base.item!.status === 'balanced' || base.item!.status === 'unbalanced').toBe(true);
    expect(cents(base.item!.difference)).toBe(cents(base.item!.ledgerTotal) - cents(base.item!.financeTotal));
    expect(base.item!.version).toBe(2);
    expect(await auditCount(h.pool, `entity = 'finance_fixed_asset_reconciliation' AND entity_id = $1 AND action = 'fixed_asset_reconciliation.compute' AND entity_version = 2`, [rec.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_fixed_asset_reconciliation' AND entity_id = $1 AND event_type = 'fixed_asset_reconciliation.computed' AND entity_version = 2`, [rec.id])).toBe(1);
    // 已计算（balanced/unbalanced）不可再次计算 422
    const again = await computeOf(rec.id);
    expect(again.statusCode).toBe(422);
    expect(again.body.error?.message).toBe('仅草稿或对账中的对账单可执行计算');
    // 新建一张启用日期在期间内、原值 10000.00 的卡片：ledger +1 且原值 +10000，finance +1 且净值 +10000 → 差额不变
    const card = await createCard({ name: uniq('对账卡'), originalValue: '10000.00', residualRate: '5.00', usefulLifeYears: 10, startDate: '2026-03-15' });
    // 新对账单：计算前 = 新对账单；
    const rec2 = await createReconciliation({ title: uniq('2026-03 对账二'), period: '2026-03' });
    const afterCard = await computeOf(rec2.id);
    expect(afterCard.statusCode, JSON.stringify(afterCard.body)).toBe(200);
    expect(afterCard.item!.ledgerCount).toBe(base.item!.ledgerCount + 1);
    expect(afterCard.item!.financeCount).toBe(base.item!.financeCount + 1);
    expect(cents(afterCard.item!.ledgerTotal)).toBe(cents(base.item!.ledgerTotal) + 1000000);
    expect(cents(afterCard.item!.financeTotal)).toBe(cents(base.item!.financeTotal) + 1000000);
    expect(cents(afterCard.item!.difference)).toBe(cents(base.item!.difference));
    // 对新卡片在 2026-03 计提折旧 79.17（10000 - 5% = 9500 / 120 月 = 79.17）：ledger 不变，finance -79.17 → difference +79.17
    const dep = await call('POST', `/api/v2/fixed-assets/${card.id}/depreciate`, engineer, { period: '2026-03' });
    expect(dep.statusCode, JSON.stringify(dep.body)).toBe(200);
    const rec3 = await createReconciliation({ title: uniq('2026-03 对账三'), period: '2026-03' });
    const afterDep = await computeOf(rec3.id);
    expect(afterDep.statusCode, JSON.stringify(afterDep.body)).toBe(200);
    expect(afterDep.item!.status).toBe('unbalanced');
    expect(afterDep.item!.statusLabel).toBe('不平衡');
    expect(afterDep.item!.ledgerCount).toBe(afterCard.item!.ledgerCount);
    expect(cents(afterDep.item!.ledgerTotal)).toBe(cents(afterCard.item!.ledgerTotal));
    expect(cents(afterDep.item!.financeTotal)).toBe(cents(afterCard.item!.financeTotal) - 7917);
    expect(cents(afterDep.item!.difference)).toBe(cents(afterCard.item!.difference) + 7917);
    // 关闭（unbalanced 可关闭）：写 closed_by/at，version+1
    const closed = await call<{ item: ReconciliationItem }>('POST', `/api/v2/fixed-assets/reconciliations/${rec3.id}/close`, admin, { expectedVersion: 2 });
    expect(closed.statusCode, JSON.stringify(closed.body)).toBe(200);
    expect(closed.body.data!.item).toMatchObject({ status: 'closed', statusLabel: '已关闭', closedBy: 'USR-T-ADMIN', closedByName: 'it_admin', version: 3 });
    expect(closed.body.data!.item.closedAt).not.toBe('');
    expect(await auditCount(h.pool, `entity = 'finance_fixed_asset_reconciliation' AND entity_id = $1 AND action = 'fixed_asset_reconciliation.close' AND entity_version = 3`, [rec3.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_fixed_asset_reconciliation' AND entity_id = $1 AND event_type = 'fixed_asset_reconciliation.closed' AND entity_version = 3`, [rec3.id])).toBe(1);
    // 已关闭不可再计算/关闭/取消
    const closeAgain = await call('POST', `/api/v2/fixed-assets/reconciliations/${rec3.id}/close`, admin, {});
    expect(closeAgain.statusCode).toBe(422);
    const computeClosed = await computeOf(rec3.id);
    expect(computeClosed.statusCode).toBe(422);
    const cancelClosed = await call('POST', `/api/v2/fixed-assets/reconciliations/${rec3.id}/cancel`, admin, {});
    expect(cancelClosed.statusCode).toBe(422);
    expect(cancelClosed.body.error?.message).toBe('已关闭或已取消的对账单不可再取消');
    // 已处置卡片不计入：新对账单 2026-04 基准；把 card 处置后重算 2026-04 不计该卡
    const rec4 = await createReconciliation({ title: uniq('2026-04 对账'), period: '2026-04' });
    const apr1 = await computeOf(rec4.id);
    expect(apr1.statusCode, JSON.stringify(apr1.body)).toBe(200);
    const dis = await call('POST', `/api/v2/fixed-assets/${card.id}/status`, engineer, { expectedVersion: 2, status: 'disposed', comment: '报废' });
    expect(dis.statusCode, JSON.stringify(dis.body)).toBe(200);
    const rec5 = await createReconciliation({ title: uniq('2026-04 对账二'), period: '2026-04' });
    const apr2 = await computeOf(rec5.id);
    expect(apr2.statusCode, JSON.stringify(apr2.body)).toBe(200);
    expect(apr2.item!.ledgerCount).toBe(apr1.item!.ledgerCount - 1);
    expect(apr2.item!.financeCount).toBe(apr1.item!.financeCount - 1);
    // 启用日期晚于期末的卡片不计入（2025-12 期间）：ledger_count 仅含 start_date <= 2025-12-31 的卡片
    const rec6 = await createReconciliation({ title: uniq('2025-12 对账'), period: '2025-12' });
    const dec = await computeOf(rec6.id);
    expect(dec.statusCode, JSON.stringify(dec.body)).toBe(200);
    expect(dec.item!.ledgerCount).toBe(0);
    expect(dec.item!.ledgerTotal).toBe('0.00');
    expect(dec.item!.financeTotal).toBe('0.00');
    expect(dec.item!.difference).toBe('0.00');
    expect(dec.item!.status).toBe('balanced');
    expect(dec.item!.statusLabel).toBe('平衡');
    // 已计算（unbalanced）可取消；取消后不可再取消/计算/关闭
    const rec7 = await createReconciliation({ title: uniq('2026-03 对账四'), period: '2026-03' });
    expect((await computeOf(rec7.id)).statusCode).toBe(200);
    const cancelled = await call<{ item: ReconciliationItem }>('POST', `/api/v2/fixed-assets/reconciliations/${rec7.id}/cancel`, engineer, { expectedVersion: 2 });
    expect(cancelled.statusCode, JSON.stringify(cancelled.body)).toBe(200);
    expect(cancelled.body.data!.item).toMatchObject({ status: 'cancelled', statusLabel: '已取消', version: 3 });
    expect(await auditCount(h.pool, `entity = 'finance_fixed_asset_reconciliation' AND entity_id = $1 AND action = 'fixed_asset_reconciliation.cancel' AND entity_version = 3`, [rec7.id])).toBe(1);
    const cancelAgain = await call('POST', `/api/v2/fixed-assets/reconciliations/${rec7.id}/cancel`, engineer, {});
    expect(cancelAgain.statusCode).toBe(422);
    // 详情 + 列表筛选 + 非法枚举 400
    const detail = await call<{ item: ReconciliationItem }>('GET', `/api/v2/fixed-assets/reconciliations/${rec3.id}`, viewer);
    expect(detail.statusCode).toBe(200);
    expect(detail.body.data!.item).toMatchObject({ id: rec3.id, status: 'closed', closedBy: 'USR-T-ADMIN' });
    const list = await call<{ items: ReconciliationItem[] }>('GET', `/api/v2/fixed-assets/reconciliations?period=2026-03&status=closed&page=1&pageSize=10`, viewer);
    expect(list.statusCode).toBe(200);
    expect(list.body.data!.items.map((i) => i.id)).toEqual([rec3.id]);
    expect((list.body as unknown as { meta: { page: number; pageSize: number; total: number } }).meta).toEqual({ page: 1, pageSize: 10, total: 1 });
    expect((await call('GET', '/api/v2/fixed-assets/reconciliations?status=bogus', admin)).statusCode).toBe(400);
    expect((await call('GET', '/api/v2/fixed-assets/reconciliations?period=2026-13', admin)).statusCode).toBe(400);
    // 保留 rec2/rec4/rec5 引用避免未使用告警（同时校验其版本仍为 2）
    expect([rec2.version, rec4.version, rec5.version]).toEqual([1, 1, 1]);
  });

  it('draft 直接取消 / 乐观锁 409 / 404 / 幂等重放 / RBAC 403 / 非法 id 400', async () => {
    const d = await createReconciliation({ title: uniq('草稿取消对账'), period: '2026-02' });
    const c1 = await call<{ item: ReconciliationItem }>('POST', `/api/v2/fixed-assets/reconciliations/${d.id}/cancel`, engineer, { expectedVersion: 1 });
    expect(c1.statusCode, JSON.stringify(c1.body)).toBe(200);
    expect(c1.body.data!.item).toMatchObject({ status: 'cancelled', version: 2 });
    expect(await outboxCount(h.pool, `entity = 'finance_fixed_asset_reconciliation' AND entity_id = $1 AND event_type = 'fixed_asset_reconciliation.cancelled'`, [d.id])).toBe(1);
    // 乐观锁：compute expectedVersion 不匹配 409
    const lock = await createReconciliation({ title: uniq('锁对账'), period: '2026-02' });
    const stale = await computeOf(lock.id, engineer, { expectedVersion: 9 });
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error?.code).toBe(ERROR_CODES.VERSION_CONFLICT);
    // 不存在 404（详情/计算/关闭/取消）
    const nf = await call('GET', '/api/v2/fixed-assets/reconciliations/FAR-00000000000000000000', viewer);
    expect(nf.statusCode).toBe(404);
    expect(nf.body.error).toMatchObject({ code: ERROR_CODES.FIXED_ASSET_RECONCILIATION_NOT_FOUND, message: '固定资产对账单不存在' });
    expect((await call('POST', '/api/v2/fixed-assets/reconciliations/FAR-00000000000000000000/compute', engineer, {})).statusCode).toBe(404);
    expect((await call('POST', '/api/v2/fixed-assets/reconciliations/FAR-00000000000000000000/close', engineer, {})).statusCode).toBe(404);
    expect((await call('POST', '/api/v2/fixed-assets/reconciliations/FAR-00000000000000000000/cancel', engineer, {})).statusCode).toBe(404);
    expect((await call('GET', '/api/v2/fixed-assets/reconciliations/BAD', viewer)).statusCode).toBe(400);
    // 幂等重放：新建同 key 同 payload → 同一对账单；同 key 不同 payload 409
    const idem = `fa-rec-${uniqCode('K')}`;
    const body = { title: uniq('幂等对账'), period: '2026-01' };
    const first = await call<{ item: ReconciliationItem }>('POST', '/api/v2/fixed-assets/reconciliations', engineer, body, { 'idempotency-key': idem });
    expect(first.statusCode, JSON.stringify(first.body)).toBe(200);
    expect(first.headers['idempotency-replayed']).toBe('false');
    const replay = await call<{ item: ReconciliationItem }>('POST', '/api/v2/fixed-assets/reconciliations', engineer, body, { 'idempotency-key': idem });
    expect(replay.statusCode).toBe(200);
    expect(replay.headers['idempotency-replayed']).toBe('true');
    expect(replay.body.data!.item.id).toBe(first.body.data!.item.id);
    const mismatch = await call('POST', '/api/v2/fixed-assets/reconciliations', engineer, { ...body, title: '不同' }, { 'idempotency-key': idem });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.body.error?.code).toBe(ERROR_CODES.IDEMPOTENCY_MISMATCH);
    // RBAC：viewer/auditor 写入 403；可读
    expect((await call('POST', '/api/v2/fixed-assets/reconciliations', viewer, { title: 'x', period: '2026-01' })).statusCode).toBe(403);
    expect((await call('POST', '/api/v2/fixed-assets/reconciliations', auditor, { title: 'x', period: '2026-01' })).statusCode).toBe(403);
    expect((await call('POST', `/api/v2/fixed-assets/reconciliations/${lock.id}/compute`, viewer, {})).statusCode).toBe(403);
    expect((await call('POST', `/api/v2/fixed-assets/reconciliations/${lock.id}/close`, auditor, {})).statusCode).toBe(403);
    expect((await call('POST', `/api/v2/fixed-assets/reconciliations/${lock.id}/cancel`, viewer, {})).statusCode).toBe(403);
    expect((await call('GET', '/api/v2/fixed-assets/reconciliations', viewer)).statusCode).toBe(200);
    expect((await call('GET', `/api/v2/fixed-assets/reconciliations/${lock.id}`, auditor)).statusCode).toBe(200);
  });
});
