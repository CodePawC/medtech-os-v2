
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ERROR_CODES } from '../../server/shared/errors.js';
import {
  setupIncentive,
  uniq,
  uniqRuleCode,
  auditCount,
  outboxCount,
  type IncentiveCtx,
  type RuleItem,
  type LedgerItem,
  type RewardItem,
  type RedemptionItem,
  type LeaderboardData,
} from './incentive-fixture.js';

/**
 * S5 P1 repair-incentive API 集成测试（兑换申请 / 榜单 / 并发 / 权限；真实 PG app 角色 + buildApp + 会话）：
 * 1) 兑换申请：提交扣分扣库存、余额不足/库存不足/下架拒绝、审核状态机、驳回/取消退分退库存、重复退回拒绝；
 * 2) 幂等键重放（Idempotency-Replayed）与不同载荷 409；
 * 3) 榜单：个人/科室 × 月度/年度服务端聚合、周期筛选、分页、无敏感信息；
 * 4) 并发：同一商品库存 1 多人同时兑换仅 1 成功（无超兑）；同一账户并发扣分不透支；同一兑换单并发审核仅 1 成功；
 * 5) 权限：auditor/viewer 只读 403、engineer 审核动作 403、未登录 401。
 * 规则/发放/调整/商品维护见 incentive.test.ts；SSR 页面见 incentive-ssr.test.ts；权限矩阵见 rbac-matrix-incentive.test.ts。
 */
let c: IncentiveCtx;
let h: IncentiveCtx['h'];
let admin: string;
let auditor: string;
let engineer: string;
let viewer: string;
let call: IncentiveCtx['call'];
let createRule: IncentiveCtx['createRule'];
let createReward: IncentiveCtx['createReward'];
let award: IncentiveCtx['award'];

beforeAll(async () => {
  c = await setupIncentive();
  h = c.h;
  admin = c.admin;
  auditor = c.auditor;
  engineer = c.engineer;
  viewer = c.viewer;
  call = c.call;
  createRule = c.createRule;
  createReward = c.createReward;
  award = c.award;
});

afterAll(async () => {
  await h.close();
});

describe('incentive API：兑换申请主链路（扣分扣库存 / 审核状态机 / 退分退库存 / 幂等）', () => {
  it('提交兑换：扣积分+扣库存+redeem 负分流水；审核 approve→issue→verify；非法转换 422；旧版本 409', async () => {
    const reward = await createReward({ pointsCost: 100, stock: 5, name: uniq('兑换商品A') });
    await award({ userId: 'USR-T-ENG', points: 300, note: '兑换测试初始分' });
    const beforeAudit = await auditCount(h.pool, `entity = 'incentive_redemption' AND action = 'incentive.redemption.create'`, []);
    const created = await call<{ item: RedemptionItem }>('POST', '/api/v2/repair-incentive/redemptions', engineer, { rewardId: reward.id, quantity: 2, remark: '我要兑换' });
    expect(created.statusCode, JSON.stringify(created.body)).toBe(200);
    const item = created.body.data!.item;
    expect(item.id).toMatch(/^IRD-[A-Za-z0-9_-]{6,64}$/);
    expect(item).toMatchObject({ rewardId: reward.id, rewardName: reward.name, userId: 'USR-T-ENG', userName: 'it_engineer', pointsCost: 100, quantity: 2, totalPoints: 200, status: 'pending_review', statusLabel: '待审核', remark: '我要兑换', version: 1, reviewedBy: null, issuedBy: null, verifiedBy: null, cancelledBy: null });
    expect(await auditCount(h.pool, `entity = 'incentive_redemption' AND entity_id = $1 AND action = 'incentive.redemption.create' AND entity_version = 1`, [item.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'incentive_redemption' AND entity_id = $1 AND event_type = 'incentive.redemption.created'`, [item.id])).toBe(1);
    expect(await auditCount(h.pool, `entity = 'incentive_redemption' AND action = 'incentive.redemption.create'`, [])).toBe(beforeAudit + 1);
    // 商品库存 5-2=3，已兑换 2
    const rw = await call<{ item: RewardItem }>('GET', `/api/v2/repair-incentive/rewards/${reward.id}`, viewer);
    expect(rw.body.data!.item).toMatchObject({ stock: 3, redeemedCount: 2 });
    // 账户余额 300-200=100，累计消耗 200
    const acct = await h.pool.query<{ balance: number; total_earned: number; total_spent: number }>(`SELECT balance, total_earned, total_spent FROM incentive_accounts WHERE user_id = 'USR-T-ENG'`);
    const before = acct.rows[0]!;
    expect(before.balance).toBeGreaterThanOrEqual(100);
    expect(before.total_earned).toBe(before.balance + before.total_spent);
    // redeem 流水为负分且关联兑换单
    const ledger = await call<{ items: LedgerItem[] }>('GET', `/api/v2/repair-incentive/points/ledger?userId=USR-T-ENG&entryType=redeem`, auditor);
    const redeemRow = ledger.body.data!.items.find((l) => l.redemptionId === item.id);
    expect(redeemRow).toMatchObject({ entryType: 'redeem', points: -200, sourceType: 'redemption', sourceId: item.id, redemptionId: item.id });
    // 详情
    const detail = await call<{ item: RedemptionItem }>('GET', `/api/v2/repair-incentive/redemptions/${item.id}`, viewer);
    expect(detail.body.data!.item).toMatchObject({ id: item.id, status: 'pending_review', totalPoints: 200 });
    // 列表筛选（status/rewardId/mine）
    const list = await call<{ items: RedemptionItem[] }>('GET', `/api/v2/repair-incentive/redemptions?status=pending_review&rewardId=${reward.id}&mine=true`, engineer);
    expect(list.body.data!.items.map((i) => i.id)).toEqual([item.id]);
    const listMine = await call<{ items: RedemptionItem[] }>('GET', `/api/v2/repair-incentive/redemptions?mine=true&pageSize=100`, viewer);
    expect(listMine.body.data!.items.every((i) => i.userId === 'USR-T-VIEW')).toBe(true);
    // 非法转换：pending_review 不可 issue/verify → 422
    const badIssue = await call('POST', `/api/v2/repair-incentive/redemptions/${item.id}/action`, admin, { action: 'issue', expectedVersion: 1 });
    expect(badIssue.statusCode).toBe(422);
    expect(badIssue.body.error?.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
    // 旧版本 409
    const stale = await call('POST', `/api/v2/repair-incentive/redemptions/${item.id}/action`, admin, { action: 'approve', expectedVersion: 9 });
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error?.code).toBe(ERROR_CODES.VERSION_CONFLICT);
    // approve → approved v2
    const ap = await call<{ item: RedemptionItem }>('POST', `/api/v2/repair-incentive/redemptions/${item.id}/action`, admin, { action: 'approve', expectedVersion: 1, reviewNote: '审核通过' });
    expect(ap.statusCode).toBe(200);
    expect(ap.body.data!.item).toMatchObject({ status: 'approved', statusLabel: '已通过', reviewNote: '审核通过', reviewedBy: 'USR-T-ADMIN', reviewedByName: 'it_admin', version: 2 });
    expect(ap.body.data!.item.reviewedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(await auditCount(h.pool, `entity = 'incentive_redemption' AND entity_id = $1 AND action = 'incentive.redemption.approve' AND entity_version = 2`, [item.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'incentive_redemption' AND entity_id = $1 AND event_type = 'incentive.redemption.approved' AND entity_version = 2`, [item.id])).toBe(1);
    // approved 不可 reject → 422
    expect((await call('POST', `/api/v2/repair-incentive/redemptions/${item.id}/action`, admin, { action: 'reject', expectedVersion: 2 })).statusCode).toBe(422);
    // issue → issued v3
    const is = await call<{ item: RedemptionItem }>('POST', `/api/v2/repair-incentive/redemptions/${item.id}/action`, admin, { action: 'issue', expectedVersion: 2 });
    expect(is.body.data!.item).toMatchObject({ status: 'issued', statusLabel: '已发放', issuedBy: 'USR-T-ADMIN', version: 3 });
    // verify → verified v4
    const vf = await call<{ item: RedemptionItem }>('POST', `/api/v2/repair-incentive/redemptions/${item.id}/action`, admin, { action: 'verify', expectedVersion: 3 });
    expect(vf.body.data!.item).toMatchObject({ status: 'verified', statusLabel: '已核销', verifiedBy: 'USR-T-ADMIN', version: 4 });
    // 终态无动作
    expect((await call('POST', `/api/v2/repair-incentive/redemptions/${item.id}/action`, admin, { action: 'cancel', expectedVersion: 4 })).statusCode).toBe(422);
  });

  it('驳回/取消退回积分与库存（refund 流水唯一）；重复退回不可能；余额不足/库存不足/下架/数量越界拒绝', async () => {
    const reward = await createReward({ pointsCost: 50, stock: 2, name: uniq('兑换商品B') });
    // 初始分：管理员 100 分（独立验证其账户恒等）
    await award({ userId: 'USR-T-ADMIN', points: 100, note: '管理员初始分' });
    const c1 = await call<{ item: RedemptionItem }>('POST', '/api/v2/repair-incentive/redemptions', admin, { rewardId: reward.id, quantity: 1, remark: '管理员兑换' });
    expect(c1.statusCode, JSON.stringify(c1.body)).toBe(200);
    const r1 = c1.body.data!.item;
    // 库存 2-1=1；账户 100-50=50
    let rw = await call<{ item: RewardItem }>('GET', `/api/v2/repair-incentive/rewards/${reward.id}`, viewer);
    expect(rw.body.data!.item).toMatchObject({ stock: 1, redeemedCount: 1 });
    let acct = await h.pool.query<{ balance: number; total_earned: number; total_spent: number }>(`SELECT balance, total_earned, total_spent FROM incentive_accounts WHERE user_id = 'USR-T-ADMIN'`);
    expect(acct.rows[0]).toMatchObject({ balance: 50, total_earned: 100, total_spent: 50 });
    // reject → rejected + 退分退库存
    const rej = await call<{ item: RedemptionItem }>('POST', `/api/v2/repair-incentive/redemptions/${r1.id}/action`, admin, { action: 'reject', expectedVersion: 1, reviewNote: '不符合条件' });
    expect(rej.statusCode).toBe(200);
    expect(rej.body.data!.item).toMatchObject({ status: 'rejected', statusLabel: '已驳回', reviewNote: '不符合条件', version: 2 });
    rw = await call<{ item: RewardItem }>('GET', `/api/v2/repair-incentive/rewards/${reward.id}`, viewer);
    expect(rw.body.data!.item).toMatchObject({ stock: 2, redeemedCount: 0 });
    acct = await h.pool.query<{ balance: number; total_earned: number; total_spent: number }>(`SELECT balance, total_earned, total_spent FROM incentive_accounts WHERE user_id = 'USR-T-ADMIN'`);
    expect(acct.rows[0]).toMatchObject({ balance: 100, total_earned: 100, total_spent: 0 });
    const refunds = await call<{ items: LedgerItem[] }>('GET', `/api/v2/repair-incentive/points/ledger?userId=USR-T-ADMIN&entryType=refund`, auditor);
    const refund = refunds.body.data!.items.find((l) => l.redemptionId === r1.id);
    expect(refund).toMatchObject({ entryType: 'refund', points: 50, sourceType: 'redemption', sourceId: r1.id, redemptionId: r1.id, balanceAfter: 100 });
    expect(await outboxCount(h.pool, `entity = 'incentive_redemption' AND entity_id = $1 AND event_type = 'incentive.redemption.rejected'`, [r1.id])).toBe(1);
    // 再次驳回/取消 → 422（终态）
    expect((await call('POST', `/api/v2/repair-incentive/redemptions/${r1.id}/action`, admin, { action: 'cancel', expectedVersion: 2 })).statusCode).toBe(422);
    // 取消（approved → cancelled 退分退库存）
    const c2 = await call<{ item: RedemptionItem }>('POST', '/api/v2/repair-incentive/redemptions', engineer, { rewardId: reward.id, quantity: 2, remark: '取消测试' });
    expect(c2.statusCode).toBe(200);
    const r2 = c2.body.data!.item;
    // 此时 engineer 余额需要 ≥100
    rw = await call<{ item: RewardItem }>('GET', `/api/v2/repair-incentive/rewards/${reward.id}`, viewer);
    expect(rw.body.data!.item).toMatchObject({ stock: 0, redeemedCount: 2 });
    const ap2 = await call<{ item: RedemptionItem }>('POST', `/api/v2/repair-incentive/redemptions/${r2.id}/action`, admin, { action: 'approve', expectedVersion: 1 });
    expect(ap2.statusCode).toBe(200);
    const can2 = await call<{ item: RedemptionItem }>('POST', `/api/v2/repair-incentive/redemptions/${r2.id}/action`, admin, { action: 'cancel', expectedVersion: 2 });
    expect(can2.statusCode).toBe(200);
    expect(can2.body.data!.item).toMatchObject({ status: 'cancelled', statusLabel: '已取消', cancelledBy: 'USR-T-ADMIN', version: 3 });
    rw = await call<{ item: RewardItem }>('GET', `/api/v2/repair-incentive/rewards/${reward.id}`, viewer);
    expect(rw.body.data!.item).toMatchObject({ stock: 2, redeemedCount: 0 });
    expect(await outboxCount(h.pool, `entity = 'incentive_redemption' AND entity_id = $1 AND event_type = 'incentive.redemption.cancelled'`, [r2.id])).toBe(1);
    // 库存不足：stock=2，quantity=3 → 422 INCENTIVE_OUT_OF_STOCK
    const oos = await call('POST', '/api/v2/repair-incentive/redemptions', admin, { rewardId: reward.id, quantity: 3 });
    expect(oos.statusCode).toBe(422);
    expect(oos.body.error?.code).toBe(ERROR_CODES.INCENTIVE_OUT_OF_STOCK);
    // 数量越界 400
    expect((await call('POST', '/api/v2/repair-incentive/redemptions', admin, { rewardId: reward.id, quantity: 11 })).statusCode).toBe(400);
    expect((await call('POST', '/api/v2/repair-incentive/redemptions', admin, { rewardId: reward.id, quantity: 0 })).statusCode).toBe(400);
    // 下架商品不可兑换（使用当前版本号）
    const curVersion = rw.body.data!.item.version;
    const off = await call('POST', `/api/v2/repair-incentive/rewards/${reward.id}/toggle`, admin, { expectedVersion: curVersion });
    expect(off.statusCode).toBe(200);
    const inactive = await call('POST', '/api/v2/repair-incentive/redemptions', admin, { rewardId: reward.id, quantity: 1 });
    expect(inactive.statusCode).toBe(422);
    expect(inactive.body.error?.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
    // 余额不足：engineer 余额远小于 1000000，创建 1000000 分商品兑换 → 422 INCENTIVE_INSUFFICIENT_POINTS
    const expensive = await createReward({ pointsCost: 1000000, stock: 5, name: uniq('高价商品') });
    const poor = await call('POST', '/api/v2/repair-incentive/redemptions', engineer, { rewardId: expensive.id, quantity: 1 });
    expect(poor.statusCode).toBe(422);
    expect(poor.body.error?.code).toBe(ERROR_CODES.INCENTIVE_INSUFFICIENT_POINTS);
    // 不存在的商品 404 / 非法 ID 400 / 不存在的兑换单 404
    expect((await call('POST', '/api/v2/repair-incentive/redemptions', admin, { rewardId: 'IRW-00000000000000000000', quantity: 1 })).statusCode).toBe(404);
    expect((await call('POST', '/api/v2/repair-incentive/redemptions', admin, { rewardId: 'NOPE', quantity: 1 })).statusCode).toBe(400);
    const nf = await call('GET', '/api/v2/repair-incentive/redemptions/IRD-00000000000000000000', admin);
    expect(nf.statusCode).toBe(404);
    expect(nf.body.error?.code).toBe(ERROR_CODES.INCENTIVE_REDEMPTION_NOT_FOUND);
  });

  it('幂等键重放：同 Idempotency-Key 同载荷返回同一结果（Idempotency-Replayed: true）；不同载荷 409 IDEMPOTENCY_MISMATCH', async () => {
    const idem = uniq('idem-rule');
    const body = { code: uniqRuleCode('idem_rule'), name: '幂等规则', category: 'repair', points: 15 };
    const first = await call<{ item: RuleItem }>('POST', '/api/v2/repair-incentive/rules', admin, body, { 'idempotency-key': idem });
    expect(first.statusCode).toBe(200);
    expect(first.headers['idempotency-replayed']).toBe('false');
    const replay = await call<{ item: RuleItem }>('POST', '/api/v2/repair-incentive/rules', admin, body, { 'idempotency-key': idem });
    expect(replay.statusCode).toBe(200);
    expect(replay.headers['idempotency-replayed']).toBe('true');
    expect(replay.body.data!.item.id).toBe(first.body.data!.item.id);
    const mismatch = await call('POST', '/api/v2/repair-incentive/rules', admin, { ...body, name: '不同载荷' }, { 'idempotency-key': idem });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.body.error?.code).toBe(ERROR_CODES.IDEMPOTENCY_MISMATCH);
    // 兑换提交幂等：同 key 重放不重复扣分扣库存
    const reward = await createReward({ pointsCost: 10, stock: 5, name: uniq('幂等商品') });
    const ridem = uniq('idem-redeem');
    const rbody = { rewardId: reward.id, quantity: 1, remark: '幂等兑换' };
    const r1 = await call<{ item: RedemptionItem }>('POST', '/api/v2/repair-incentive/redemptions', admin, rbody, { 'idempotency-key': ridem });
    expect(r1.statusCode).toBe(200);
    const r2 = await call<{ item: RedemptionItem }>('POST', '/api/v2/repair-incentive/redemptions', admin, rbody, { 'idempotency-key': ridem });
    expect(r2.statusCode).toBe(200);
    expect(r2.headers['idempotency-replayed']).toBe('true');
    expect(r2.body.data!.item.id).toBe(r1.body.data!.item.id);
    const rw = await call<{ item: RewardItem }>('GET', `/api/v2/repair-incentive/rewards/${reward.id}`, viewer);
    expect(rw.body.data!.item).toMatchObject({ stock: 4, redeemedCount: 1 });
  });
});

describe('incentive API：榜单（个人/科室 × 月度/年度 服务端聚合）', () => {
  it('个人榜/科室榜按周期聚合 earn 流水、名次连续、分页 meta；periodKey 筛选；非法周期 400；无敏感字段', async () => {
    // 独立周期 2025-06，避免与其它用例数据混在一起
    const rule = await createRule({ points: 70, name: uniq('榜单规则') });
    await award({ userId: 'USR-T-ENG', ruleId: rule.id, sourceType: 'workorder', sourceId: uniq('WO-B1'), occurredOn: '2025-06-05', note: '榜单数据1' });
    await award({ userId: 'USR-T-ADMIN', ruleId: rule.id, sourceType: 'workorder', sourceId: uniq('WO-B2'), occurredOn: '2025-06-10', note: '榜单数据2' });
    await award({ userId: 'USR-T-ADMIN', ruleId: rule.id, sourceType: 'workorder', sourceId: uniq('WO-B3'), occurredOn: '2025-06-11', note: '榜单数据3' });
    // 周期外（2025-07）不应计入 2025-06
    await award({ userId: 'USR-T-VIEW', ruleId: rule.id, sourceType: 'workorder', sourceId: uniq('WO-B4'), occurredOn: '2025-07-01', note: '周期外' });
    const personal = await call<LeaderboardData>('GET', '/api/v2/repair-incentive/leaderboard?scope=personal&period=month&periodKey=2025-06&page=1&pageSize=10', viewer);
    expect(personal.statusCode, JSON.stringify(personal.body)).toBe(200);
    const pd = personal.body.data!;
    expect(pd).toMatchObject({ scope: 'personal', scopeLabel: '个人榜', period: 'month', periodLabel: '月度榜', periodKey: '2025-06', from: '2025-06-01', to: '2025-07-01' });
    expect(pd.items.map((i) => [i.rank, i.subjectId, i.totalPoints, i.entryCount])).toEqual([
      [1, 'USR-T-ADMIN', 140, 2],
      [2, 'USR-T-ENG', 70, 1],
    ]);
    expect((personal.body as unknown as { meta: { page: number; pageSize: number; total: number } }).meta).toEqual({ page: 1, pageSize: 10, total: 2 });
    // 无敏感字段
    const keys = Object.keys(pd.items[0]!);
    expect(keys.sort()).toEqual(['departmentId', 'departmentName', 'entryCount', 'rank', 'subjectId', 'subjectName', 'totalPoints']);
    expect(JSON.stringify(pd)).not.toMatch(/password|phone|email|mobile/i);
    // 分页：pageSize=1 → 两条两页，名次连续 1、2
    const p1 = await call<LeaderboardData>('GET', '/api/v2/repair-incentive/leaderboard?scope=personal&period=month&periodKey=2025-06&page=1&pageSize=1', auditor);
    const p2 = await call<LeaderboardData>('GET', '/api/v2/repair-incentive/leaderboard?scope=personal&period=month&periodKey=2025-06&page=2&pageSize=1', auditor);
    expect(p1.body.data!.items.map((i) => [i.rank, i.subjectId])).toEqual([[1, 'USR-T-ADMIN']]);
    expect(p2.body.data!.items.map((i) => [i.rank, i.subjectId])).toEqual([[2, 'USR-T-ENG']]);
    // 科室榜（测试用户未分配科室 → 归入未分配科室；同科室聚合）
    const dept = await call<LeaderboardData>('GET', '/api/v2/repair-incentive/leaderboard?scope=department&period=month&periodKey=2025-06', viewer);
    expect(dept.statusCode).toBe(200);
    expect(dept.body.data!.scope).toBe('department');
    expect(dept.body.data!.items[0]).toMatchObject({ rank: 1, subjectId: '', subjectName: '未分配科室', totalPoints: 210, entryCount: 3 });
    // 年度榜：2025 年包含 6 月与 7 月
    const yearly = await call<LeaderboardData>('GET', '/api/v2/repair-incentive/leaderboard?scope=personal&period=year&periodKey=2025&pageSize=10', viewer);
    expect(yearly.statusCode).toBe(200);
    expect(yearly.body.data!).toMatchObject({ period: 'year', periodLabel: '年度榜', periodKey: '2025', from: '2025-01-01', to: '2026-01-01' });
    expect(yearly.body.data!.items.map((i) => [i.subjectId, i.totalPoints])).toEqual([
      ['USR-T-ADMIN', 140],
      ['USR-T-ENG', 70],
      ['USR-T-VIEW', 70],
    ]);
    // 非法周期 400（schema 校验）/ 非法 scope 400
    expect((await call('GET', '/api/v2/repair-incentive/leaderboard?period=month&periodKey=2025-13', admin)).statusCode).toBe(400);
    expect((await call('GET', '/api/v2/repair-incentive/leaderboard?scope=bogus', admin)).statusCode).toBe(400);
  });
});

describe('incentive API：并发（防超兑 / 防透支 / 防重复审核）', () => {
  it('库存 1 同一商品 3 个并发兑换请求仅 1 成功（无超兑，库存不为负）；余额仅够 1 件时并发 3 单仅 1 成功', async () => {
    const reward = await createReward({ pointsCost: 10, stock: 1, name: uniq('并发库存1') });
    await award({ userId: 'USR-T-ADMIN', points: 1000, note: '并发测试分' });
    await award({ userId: 'USR-T-AUD', points: 1000, note: '并发测试分2' });
    await award({ userId: 'USR-T-VIEW', points: 1000, note: '并发测试分3' });
    const tokens = [admin, engineer, engineer];
    const results = await Promise.all(
      tokens.map((t, i) => call('POST', '/api/v2/repair-incentive/redemptions', t, { rewardId: reward.id, quantity: 1, remark: `并发${i}` })),
    );
    const ok = results.filter((r) => r.statusCode === 200);
    const oos = results.filter((r) => r.statusCode === 422 && r.body.error?.code === ERROR_CODES.INCENTIVE_OUT_OF_STOCK);
    expect(ok).toHaveLength(1);
    expect(oos).toHaveLength(2);
    const rw = await call<{ item: RewardItem }>('GET', `/api/v2/repair-incentive/rewards/${reward.id}`, viewer);
    expect(rw.body.data!.item).toMatchObject({ stock: 0, redeemedCount: 1 });
    const rows = await h.pool.query<{ c: string }>(`SELECT count(*)::text AS c FROM incentive_redemptions WHERE reward_id = $1`, [reward.id]);
    expect(Number(rows.rows[0]?.c)).toBe(1);

    // 余额仅够 1 件：it_engineer 余额固定为 100（先调平），商品 stock=5 单价 100 → 3 并发仅 1 成功
    const cur = await h.pool.query<{ balance: number }>(`SELECT balance FROM incentive_accounts WHERE user_id = 'USR-T-ENG'`);
    const bal = Number(cur.rows[0]?.balance ?? 0);
    if (bal !== 100) await call('POST', '/api/v2/repair-incentive/points/adjust', admin, { userId: 'USR-T-ENG', points: 100 - bal, note: '并发调平' });
    const pricey = await createReward({ pointsCost: 100, stock: 5, name: uniq('并发余额100') });
    const engResults = await Promise.all([
      call('POST', '/api/v2/repair-incentive/redemptions', engineer, { rewardId: pricey.id, quantity: 1 }),
      call('POST', '/api/v2/repair-incentive/redemptions', engineer, { rewardId: pricey.id, quantity: 1 }),
      call('POST', '/api/v2/repair-incentive/redemptions', engineer, { rewardId: pricey.id, quantity: 1 }),
    ]);
    const engOk = engResults.filter((r) => r.statusCode === 200);
    const ins = engResults.filter((r) => r.statusCode === 422 && r.body.error?.code === ERROR_CODES.INCENTIVE_INSUFFICIENT_POINTS);
    expect(engOk).toHaveLength(1);
    expect(ins).toHaveLength(2);
    const acct = await h.pool.query<{ balance: number; total_earned: number; total_spent: number }>(`SELECT balance, total_earned, total_spent FROM incentive_accounts WHERE user_id = 'USR-T-ENG'`);
    expect(acct.rows[0]!.balance).toBeGreaterThanOrEqual(0);
    expect(acct.rows[0]!.total_earned).toBe(acct.rows[0]!.balance + acct.rows[0]!.total_spent);
    const rw2 = await call<{ item: RewardItem }>('GET', `/api/v2/repair-incentive/rewards/${pricey.id}`, viewer);
    expect(rw2.body.data!.item).toMatchObject({ stock: 4, redeemedCount: 1 });
  });

  it('同一兑换单并发审核仅 1 成功（其余 409 VERSION_CONFLICT）；并发驳回/取消不会重复退分', async () => {
    const reward = await createReward({ pointsCost: 20, stock: 5, name: uniq('并发审核') });
    await award({ userId: 'USR-T-ENG', points: 200, note: '并发审核分' });
    const created = await call<{ item: RedemptionItem }>('POST', '/api/v2/repair-incentive/redemptions', engineer, { rewardId: reward.id, quantity: 1, remark: '并发审核' });
    expect(created.statusCode, JSON.stringify(created.body)).toBe(200);
    const rid = created.body.data!.item.id;
    const results = await Promise.all([
      call<{ item: RedemptionItem }>('POST', `/api/v2/repair-incentive/redemptions/${rid}/action`, admin, { action: 'approve', expectedVersion: 1, reviewNote: '并发1' }),
      call<{ item: RedemptionItem }>('POST', `/api/v2/repair-incentive/redemptions/${rid}/action`, admin, { action: 'approve', expectedVersion: 1, reviewNote: '并发2' }),
      call<{ item: RedemptionItem }>('POST', `/api/v2/repair-incentive/redemptions/${rid}/action`, admin, { action: 'reject', expectedVersion: 1, reviewNote: '并发3' }),
    ]);
    const ok = results.filter((r) => r.statusCode === 200);
    const conflict = results.filter((r) => r.statusCode === 409 && r.body.error?.code === ERROR_CODES.VERSION_CONFLICT);
    expect(ok).toHaveLength(1);
    expect(conflict).toHaveLength(2);
    const row = await h.pool.query<{ status: string; version: number }>(`SELECT status, version FROM incentive_redemptions WHERE id = $1`, [rid]);
    expect(row.rows[0]).toEqual({ status: ok[0]!.body.data!.item.status, version: 2 });
    // 无论 approve 或 reject，退分流水至多 1 条
    const refunds = await h.pool.query<{ c: string }>(`SELECT count(*)::text AS c FROM incentive_ledger WHERE redemption_id = $1 AND entry_type = 'refund'`, [rid]);
    expect(Number(refunds.rows[0]?.c)).toBeLessThanOrEqual(1);
  });
});

describe('incentive API：权限（只读角色写 403 / 未登录 401）', () => {
  it('auditor/viewer 写接口 403 FORBIDDEN；engineer 审核动作 403；未登录 401 AUTH_SESSION_INVALID；只读角色列表/详情 200', async () => {
    const rule = await createRule({ name: uniq('权限规则') });
    const reward = await createReward({ pointsCost: 10, stock: 2, name: uniq('权限商品') });
    for (const token of [auditor, viewer]) {
      const res = await call('POST', '/api/v2/repair-incentive/rules', token, { code: uniqRuleCode('denied'), name: '无权限', points: 10 });
      expect(res.statusCode).toBe(403);
      expect(res.body.error?.code).toBe(ERROR_CODES.FORBIDDEN);
      expect(res.body.error?.details?.requiredPermission).toBe('incentive:write');
      const res2 = await call('POST', '/api/v2/repair-incentive/redemptions', token, { rewardId: reward.id, quantity: 1 });
      expect(res2.statusCode).toBe(403);
      expect(res2.body.error?.details?.requiredPermission).toBe('incentive:redeem');
    }
    const engAction = await call('POST', '/api/v2/repair-incentive/redemptions/IRD-00000000000000000000/action', engineer, { action: 'approve', expectedVersion: 1 });
    expect(engAction.statusCode).toBe(403);
    expect(engAction.body.error?.details?.requiredPermission).toBe('incentive:manage');
    const anon = await call('GET', '/api/v2/repair-incentive/rules', null);
    expect(anon.statusCode).toBe(401);
    expect(anon.body.error?.code).toBe('AUTH_SESSION_INVALID');
    const anonPost = await call('POST', '/api/v2/repair-incentive/rules', null, { code: uniqRuleCode('anon'), name: '匿名', points: 10 });
    expect(anonPost.statusCode).toBe(401);
    const read = await call<{ items: RuleItem[] }>('GET', `/api/v2/repair-incentive/rules?q=${encodeURIComponent(rule.code)}`, viewer);
    expect(read.statusCode).toBe(200);
    expect(read.body.data!.items.map((i) => i.id)).toContain(rule.id);
  });
});
