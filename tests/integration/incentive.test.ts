import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ERROR_CODES } from '../../server/shared/errors.js';
import {
  setupIncentive,
  uniq,
  uniqRuleCode,
  uniqRewardCode,
  auditCount,
  outboxCount,
  type IncentiveCtx,
  type RuleItem,
  type AccountItem,
  type LedgerItem,
  type RewardItem,
} from './incentive-fixture.js';

/**
 * S5 P1 repair-incentive API 集成测试（规则 / 发放 / 调整 / 商品维护；真实 PG app 角色 + buildApp + 会话）：
 * 1) 积分规则：创建/详情/列表筛选分页/编辑乐观锁/启停/编码唯一；
 * 2) 积分发放与人工调整：账户行锁、流水只追加、来源唯一防重复、月度上限、余额恒等、负余额拒绝；
 * 3) 兑换商品：创建/详情/列表/编辑/上下架/编号唯一。
 * 兑换申请/榜单/并发/权限见 incentive-redemption.test.ts；SSR 页面见 incentive-ssr.test.ts；权限矩阵见 rbac-matrix-incentive.test.ts。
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

describe('incentive API：积分规则主链路（创建/详情/列表/编辑/启停/唯一）', () => {
  it('创建规则：IRL- 编号、version=1、同事务审计+outbox；详情/列表筛选/分页一致；重复编码 409；非法入参 400', async () => {
    const code = uniqRuleCode('repair_done');
    const name = uniq('报修完工奖励');
    const beforeAudit = await auditCount(h.pool, `entity = 'incentive_point_rule' AND action = 'incentive.rule.create'`, []);
    const beforeOutbox = await outboxCount(h.pool, `entity = 'incentive_point_rule' AND event_type = 'incentive.rule.created'`, []);
    const created = await createRule({ code, name, category: 'repair', points: 35, maxPerMonth: 500, description: '工单完工奖励' });
    expect(created.id).toMatch(/^IRL-[A-Za-z0-9_-]{6,64}$/);
    expect(created).toMatchObject({ code, name, category: 'repair', categoryLabel: '报修完工', points: 35, maxPerMonth: 500, description: '工单完工奖励', isActive: true, createdBy: 'USR-T-ADMIN', createdByName: 'it_admin', updatedBy: 'USR-T-ADMIN', version: 1 });
    expect(created.createdAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(await auditCount(h.pool, `entity = 'incentive_point_rule' AND entity_id = $1 AND action = 'incentive.rule.create' AND entity_version = 1`, [created.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'incentive_point_rule' AND entity_id = $1 AND event_type = 'incentive.rule.created' AND entity_version = 1`, [created.id])).toBe(1);
    expect(await auditCount(h.pool, `entity = 'incentive_point_rule' AND action = 'incentive.rule.create'`, [])).toBe(beforeAudit + 1);
    expect(await outboxCount(h.pool, `entity = 'incentive_point_rule' AND event_type = 'incentive.rule.created'`, [])).toBe(beforeOutbox + 1);
    // 详情（viewer 只读可见）
    const detail = await call<{ item: RuleItem }>('GET', `/api/v2/repair-incentive/rules/${created.id}`, viewer);
    expect(detail.statusCode).toBe(200);
    expect(detail.body.data!.item).toMatchObject({ id: created.id, code, name, points: 35, version: 1 });
    // 列表筛选（q 命中编号/名称/说明 + category + active）+ 分页 meta
    const list = await call<{ items: RuleItem[] }>('GET', `/api/v2/repair-incentive/rules?q=${encodeURIComponent(code)}&category=repair&active=true&page=1&pageSize=10`, auditor);
    expect(list.statusCode).toBe(200);
    expect(list.body.data!.items.map((i) => i.id)).toEqual([created.id]);
    expect((list.body as unknown as { meta: { page: number; pageSize: number; total: number } }).meta).toEqual({ page: 1, pageSize: 10, total: 1 });
    expect((await call('GET', '/api/v2/repair-incentive/rules?category=bogus', admin)).statusCode).toBe(400);
    expect((await call('GET', '/api/v2/repair-incentive/rules?page=0', admin)).statusCode).toBe(400);
    // 重复编码 409
    const dup = await call('POST', '/api/v2/repair-incentive/rules', admin, { code, name: '重复编码', category: 'repair', points: 10 });
    expect(dup.statusCode).toBe(409);
    expect(dup.body.error?.code).toBe(ERROR_CODES.CONFLICT);
    // 非法入参 400（积分非正 / 编码格式 / maxPerMonth 越界）
    expect((await call('POST', '/api/v2/repair-incentive/rules', admin, { code: uniqRuleCode(), name: '零分', points: 0 })).statusCode).toBe(400);
    expect((await call('POST', '/api/v2/repair-incentive/rules', admin, { code: 'BAD CODE', name: '坏编码', points: 10 })).statusCode).toBe(400);
    expect((await call('POST', '/api/v2/repair-incentive/rules', admin, { code: uniqRuleCode(), name: '上限越界', points: 10, maxPerMonth: 0 })).statusCode).toBe(400);
    expect((await call('POST', '/api/v2/repair-incentive/rules', admin, { code: uniqRuleCode(), name: '浮点积分', points: 10.5 })).statusCode).toBe(400);
    // 不存在 / 非法 ID → 404 / 400
    const nf = await call('GET', '/api/v2/repair-incentive/rules/IRL-00000000000000000000', admin);
    expect(nf.statusCode).toBe(404);
    expect(nf.body.error?.code).toBe(ERROR_CODES.INCENTIVE_RULE_NOT_FOUND);
    expect((await call('GET', '/api/v2/repair-incentive/rules/NOPE', admin)).statusCode).toBe(400);
  });

  it('编辑/启停规则：expectedVersion 乐观锁（旧版本 409）；编码唯一冲突 409；停用后不可用于发放（422）', async () => {
    const r1 = await createRule({ name: uniq('待编辑规则'), points: 10 });
    const r2 = await createRule({ name: uniq('占用编码规则'), points: 10 });
    const upd = await call<{ item: RuleItem }>('PUT', `/api/v2/repair-incentive/rules/${r1.id}`, engineer, {
      expectedVersion: 1, code: r1.code, name: '编辑后规则', category: 'inspection', points: 50, maxPerMonth: 200, description: '更新说明',
    });
    expect(upd.statusCode).toBe(200);
    expect(upd.body.data!.item).toMatchObject({ id: r1.id, name: '编辑后规则', category: 'inspection', categoryLabel: '巡检合格', points: 50, maxPerMonth: 200, version: 2 });
    expect(await auditCount(h.pool, `entity = 'incentive_point_rule' AND entity_id = $1 AND action = 'incentive.rule.update' AND entity_version = 2`, [r1.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'incentive_point_rule' AND entity_id = $1 AND event_type = 'incentive.rule.updated' AND entity_version = 2`, [r1.id])).toBe(1);
    const stale = await call('PUT', `/api/v2/repair-incentive/rules/${r1.id}`, admin, { expectedVersion: 1, code: r1.code, name: '旧版本', points: 10 });
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error?.code).toBe(ERROR_CODES.VERSION_CONFLICT);
    const dupCode = await call('PUT', `/api/v2/repair-incentive/rules/${r1.id}`, admin, { expectedVersion: 2, code: r2.code, name: '冲突编码', points: 10 });
    expect(dupCode.statusCode).toBe(409);
    expect(dupCode.body.error?.code).toBe(ERROR_CODES.CONFLICT);
    expect((await call('PUT', '/api/v2/repair-incentive/rules/IRL-00000000000000000000', admin, { expectedVersion: 1, code: uniqRuleCode(), name: '不存在', points: 10 })).statusCode).toBe(404);
    // 启停
    const off = await call<{ item: RuleItem }>('POST', `/api/v2/repair-incentive/rules/${r1.id}/toggle`, engineer, { expectedVersion: 2 });
    expect(off.statusCode).toBe(200);
    expect(off.body.data!.item).toMatchObject({ isActive: false, version: 3 });
    expect(await auditCount(h.pool, `entity = 'incentive_point_rule' AND entity_id = $1 AND action = 'incentive.rule.toggle' AND entity_version = 3`, [r1.id])).toBe(1);
    const staleToggle = await call('POST', `/api/v2/repair-incentive/rules/${r1.id}/toggle`, admin, { expectedVersion: 2 });
    expect(staleToggle.statusCode).toBe(409);
    // 停用规则不可发放
    const inactiveAward = await call('POST', '/api/v2/repair-incentive/points/award', admin, { userId: 'USR-T-ENG', ruleId: r1.id });
    expect(inactiveAward.statusCode).toBe(422);
    expect(inactiveAward.body.error?.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
    const on = await call<{ item: RuleItem }>('POST', `/api/v2/repair-incentive/rules/${r1.id}/toggle`, admin, { expectedVersion: 3 });
    expect(on.body.data!.item).toMatchObject({ isActive: true, version: 4 });
  });
});

describe('incentive API：积分发放 / 人工调整 / 账户 / 流水', () => {
  it('按规则发放：创建账户（IAC-）、写 earn 流水（ILD-）、账户恒等；同规则同来源重复发放 409；月度上限 422', async () => {
    const rule = await createRule({ points: 30, maxPerMonth: 50, name: uniq('月度上限规则') });
    const srcId = uniq('WO');
    const beforeAudit = await auditCount(h.pool, `entity = 'incentive_ledger' AND action = 'incentive.points.award'`, []);
    const first = await award({ userId: 'USR-T-ENG', ruleId: rule.id, sourceType: 'workorder', sourceId: srcId, occurredOn: '2026-03-10', note: '工单完工奖励' });
    expect(first.id).toMatch(/^ILD-[A-Za-z0-9_-]{6,64}$/);
    expect(first).toMatchObject({ userId: 'USR-T-ENG', userName: 'it_engineer', entryType: 'earn', entryTypeLabel: '积分获得', points: 30, signedPoints: '+30', balanceAfter: 30, sourceType: 'workorder', sourceTypeLabel: '工单完工', sourceId: srcId, ruleId: rule.id, ruleName: rule.name, operatorId: 'USR-T-ADMIN', occurredOn: '2026-03-10', note: '工单完工奖励', version: 1 });
    expect(first.accountId).toMatch(/^IAC-[A-Za-z0-9_-]{6,64}$/);
    expect(await auditCount(h.pool, `entity = 'incentive_ledger' AND entity_id = $1 AND action = 'incentive.points.award' AND entity_version = 1`, [first.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'incentive_account' AND entity_id = $1 AND event_type = 'incentive.points.awarded'`, [first.accountId])).toBe(1);
    expect(await auditCount(h.pool, `entity = 'incentive_ledger' AND action = 'incentive.points.award'`, [])).toBe(beforeAudit + 1);
    // 同来源重复发放 → 409 INCENTIVE_DUPLICATE
    const dup = await call('POST', '/api/v2/repair-incentive/points/award', admin, { userId: 'USR-T-ENG', ruleId: rule.id, sourceType: 'workorder', sourceId: srcId });
    expect(dup.statusCode).toBe(409);
    expect(dup.body.error?.code).toBe(ERROR_CODES.INCENTIVE_DUPLICATE);
    // 当月已发 30 + 本次 30 > 50 → 422 STATE_GUARD_FAILED
    const cap = await call('POST', '/api/v2/repair-incentive/points/award', admin, { userId: 'USR-T-ENG', ruleId: rule.id, sourceType: 'workorder', sourceId: uniq('WO'), occurredOn: '2026-03-20' });
    expect(cap.statusCode).toBe(422);
    expect(cap.body.error?.code).toBe(ERROR_CODES.STATE_GUARD_FAILED);
    // 次月不受上月影响
    const nextMonth = await award({ userId: 'USR-T-ENG', ruleId: rule.id, sourceType: 'workorder', sourceId: uniq('WO'), occurredOn: '2026-04-02' });
    expect(nextMonth.balanceAfter).toBe(60);
    // 账户汇总
    const acct = await call<{ items: AccountItem[] }>('GET', `/api/v2/repair-incentive/points?q=${encodeURIComponent('it_engineer')}`, viewer);
    expect(acct.statusCode).toBe(200);
    const mine = acct.body.data!.items.find((a) => a.userId === 'USR-T-ENG');
    expect(mine).toMatchObject({ id: first.accountId, userId: 'USR-T-ENG', username: 'it_engineer', displayName: 'it_engineer', balance: 60, totalEarned: 60, totalSpent: 0 });
    // 流水列表筛选 + 详情
    const ledger = await call<{ items: LedgerItem[] }>('GET', '/api/v2/repair-incentive/points/ledger?userId=USR-T-ENG&entryType=earn&from=2026-03-01&to=2026-03-31', auditor);
    expect(ledger.statusCode).toBe(200);
    expect(ledger.body.data!.items.map((i) => i.id)).toContain(first.id);
    expect(ledger.body.data!.items.every((i) => i.entryType === 'earn' && i.userId === 'USR-T-ENG')).toBe(true);
    const ld = await call<{ item: LedgerItem }>('GET', `/api/v2/repair-incentive/points/ledger/${first.id}`, viewer);
    expect(ld.body.data!.item).toMatchObject({ id: first.id, points: 30, balanceAfter: 30 });
    expect((await call('GET', '/api/v2/repair-incentive/points/ledger/ILD-00000000000000000000', admin)).statusCode).toBe(404);
    expect((await call('GET', '/api/v2/repair-incentive/points/ledger/NOPE', admin)).statusCode).toBe(400);
  });

  it('人工调整：正分计入累计获得、负分计入累计消耗；调整后余额不得为负 422；无账户 404；目标用户不存在 422', async () => {
    // 新用户 it_viewer 无账户：先发放 100
    const seed = await award({ userId: 'USR-T-VIEW', points: 100, note: '初始发放' });
    expect(seed.balanceAfter).toBe(100);
    const add = await call<{ item: LedgerItem }>('POST', '/api/v2/repair-incentive/points/adjust', engineer, { userId: 'USR-T-VIEW', points: 40, note: '追加奖励' });
    expect(add.statusCode).toBe(200);
    expect(add.body.data!.item).toMatchObject({ entryType: 'adjust', points: 40, signedPoints: '+40', balanceAfter: 140, sourceType: 'manual', operatorId: 'USR-T-ENG' });
    const sub = await call<{ item: LedgerItem }>('POST', '/api/v2/repair-incentive/points/adjust', admin, { userId: 'USR-T-VIEW', points: -50, note: '扣减' });
    expect(sub.statusCode).toBe(200);
    expect(sub.body.data!.item).toMatchObject({ entryType: 'adjust', points: -50, signedPoints: '-50', balanceAfter: 90 });
    const over = await call('POST', '/api/v2/repair-incentive/points/adjust', admin, { userId: 'USR-T-VIEW', points: -91, note: '超额扣减' });
    expect(over.statusCode).toBe(422);
    expect(over.body.error?.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    expect((await call('POST', '/api/v2/repair-incentive/points/adjust', admin, { userId: 'USR-T-VIEW', points: 0 })).statusCode).toBe(400);
    expect((await call('POST', '/api/v2/repair-incentive/points/adjust', admin, { userId: 'USR-T-AUD', points: 10 })).statusCode).toBe(404);
    const noUser = await call('POST', '/api/v2/repair-incentive/points/adjust', admin, { userId: 'USR-00000000000000000000', points: 10 });
    expect(noUser.statusCode).toBe(422);
    expect(noUser.body.error?.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    // 账户恒等：total_earned = balance + total_spent
    const acct = await h.pool.query<{ balance: number; total_earned: number; total_spent: number }>(`SELECT balance, total_earned, total_spent FROM incentive_accounts WHERE user_id = 'USR-T-VIEW'`);
    expect(acct.rows[0]).toEqual({ balance: 90, total_earned: 140, total_spent: 50 });
  });
});

describe('incentive API：兑换商品维护', () => {
  it('创建商品：IRW- 编号、version=1、审计+outbox；详情/列表筛选；编号唯一 409；编辑乐观锁；上下架', async () => {
    const code = uniqRewardCode('THERMOS');
    const created = await createReward({ code, name: uniq('保温杯'), category: 'daily', pointsCost: 120, stock: 3, description: '积分兑换保温杯' });
    expect(created.id).toMatch(/^IRW-[A-Za-z0-9_-]{6,64}$/);
    expect(created).toMatchObject({ code, category: 'daily', categoryLabel: '生活日用', pointsCost: 120, stock: 3, redeemedCount: 0, isActive: true, createdBy: 'USR-T-ADMIN', version: 1 });
    expect(await auditCount(h.pool, `entity = 'incentive_reward' AND entity_id = $1 AND action = 'incentive.reward.create' AND entity_version = 1`, [created.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'incentive_reward' AND entity_id = $1 AND event_type = 'incentive.reward.created' AND entity_version = 1`, [created.id])).toBe(1);
    const detail = await call<{ item: RewardItem }>('GET', `/api/v2/repair-incentive/rewards/${created.id}`, viewer);
    expect(detail.body.data!.item).toMatchObject({ id: created.id, code, pointsCost: 120, stock: 3 });
    const list = await call<{ items: RewardItem[] }>('GET', `/api/v2/repair-incentive/rewards?q=${encodeURIComponent(code)}&category=daily&active=true`, auditor);
    expect(list.body.data!.items.map((i) => i.id)).toEqual([created.id]);
    const dup = await call('POST', '/api/v2/repair-incentive/rewards', admin, { code, name: '重复', pointsCost: 10, stock: 1 });
    expect(dup.statusCode).toBe(409);
    expect(dup.body.error?.code).toBe(ERROR_CODES.CONFLICT);
    expect((await call('POST', '/api/v2/repair-incentive/rewards', admin, { code: uniqRewardCode(), name: '负库存', pointsCost: 10, stock: -1 })).statusCode).toBe(400);
    expect((await call('POST', '/api/v2/repair-incentive/rewards', admin, { code: uniqRewardCode(), name: '零积分', pointsCost: 0, stock: 1 })).statusCode).toBe(400);
    const upd = await call<{ item: RewardItem }>('PUT', `/api/v2/repair-incentive/rewards/${created.id}`, engineer, { expectedVersion: 1, code, name: '升级保温杯', category: 'office', pointsCost: 150, stock: 8, description: '更新说明' });
    expect(upd.statusCode).toBe(200);
    expect(upd.body.data!.item).toMatchObject({ name: '升级保温杯', category: 'office', pointsCost: 150, stock: 8, version: 2 });
    const stale = await call('PUT', `/api/v2/repair-incentive/rewards/${created.id}`, admin, { expectedVersion: 1, code, name: '旧版本', pointsCost: 10, stock: 1 });
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error?.code).toBe(ERROR_CODES.VERSION_CONFLICT);
    const off = await call<{ item: RewardItem }>('POST', `/api/v2/repair-incentive/rewards/${created.id}/toggle`, engineer, { expectedVersion: 2 });
    expect(off.body.data!.item).toMatchObject({ isActive: false, version: 3 });
    const nf = await call('GET', '/api/v2/repair-incentive/rewards/IRW-00000000000000000000', admin);
    expect(nf.statusCode).toBe(404);
    expect(nf.body.error?.code).toBe(ERROR_CODES.INCENTIVE_REWARD_NOT_FOUND);
    expect((await call('GET', '/api/v2/repair-incentive/rewards/NOPE', admin)).statusCode).toBe(400);
  });
});
