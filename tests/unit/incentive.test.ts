import { describe, it, expect } from 'vitest';
import {
  applyAdjust,
  applyEarn,
  applyRedeem,
  applyRefund,
  availableActions,
  canTransition,
  exceedsMonthlyCap,
  formatDateTime,
  isAccountConsistent,
  isIntInRange,
  periodRange,
  pointsLabel,
  rankLabel,
  REDEMPTION_TRANSITIONS,
  shanghaiToday,
  signedPointsLabel,
  totalPoints,
  yearRange,
} from '../../server/modules/incentive/calc.js';
import {
  LEDGER_ENTRY_TYPE_LABELS,
  REDEMPTION_STATUS_LABELS,
  REWARD_CATEGORY_LABELS,
  RULE_CATEGORY_LABELS,
} from '../../server/modules/incentive/constants.js';

describe('incentive 纯函数计算（整数积分，禁止浮点）', () => {
  it('totalPoints：单价 × 数量整数运算；非法/越界返回 null', () => {
    expect(totalPoints(100, 1)).toBe(100);
    expect(totalPoints(250, 4)).toBe(1000);
    expect(totalPoints(0, 1)).toBeNull();
    expect(totalPoints(100, 0)).toBeNull();
    expect(totalPoints(100, 11)).toBeNull();
    expect(totalPoints(12.5, 2)).toBeNull();
    expect(totalPoints(1000000, 2)).toBeNull();
    expect(totalPoints(100, 1.5)).toBeNull();
  });

  it('applyEarn / applyRedeem / applyRefund / applyAdjust 保持恒等式 total_earned = balance + total_spent', () => {
    const zero = { balance: 0, totalEarned: 0, totalSpent: 0 };
    const e1 = applyEarn(zero, 500);
    expect(e1).toMatchObject({ ok: true, change: { balance: 500, totalEarned: 500, totalSpent: 0 } });
    expect(isAccountConsistent(e1.change)).toBe(true);
    expect(applyEarn(zero, 0).ok).toBe(false);
    expect(applyEarn(zero, -5).ok).toBe(false);

    const r1 = applyRedeem(e1.change, 100, 3);
    expect(r1).toMatchObject({ ok: true, change: { balance: 200, totalEarned: 500, totalSpent: 300 } });
    expect(isAccountConsistent(r1.change)).toBe(true);
    const r2 = applyRedeem(e1.change, 100, 6);
    expect(r2.ok).toBe(false);
    expect(r2.reason).toContain('余额不足');
    expect(isAccountConsistent(r2.change)).toBe(true);

    const f1 = applyRefund(r1.change, 300);
    expect(f1).toMatchObject({ ok: true, change: { balance: 500, totalEarned: 500, totalSpent: 0 } });
    expect(isAccountConsistent(f1.change)).toBe(true);
    expect(applyRefund({ balance: 10, totalEarned: 10, totalSpent: 0 }, 5).ok).toBe(false);

    const a1 = applyAdjust(r1.change, 50);
    expect(a1).toMatchObject({ ok: true, change: { balance: 250, totalEarned: 550, totalSpent: 300 } });
    expect(isAccountConsistent(a1.change)).toBe(true);
    const a2 = applyAdjust(r1.change, -80);
    expect(a2).toMatchObject({ ok: true, change: { balance: 120, totalEarned: 500, totalSpent: 380 } });
    expect(isAccountConsistent(a2.change)).toBe(true);
    expect(applyAdjust(r1.change, -201).ok).toBe(false);
    expect(applyAdjust(r1.change, 0).ok).toBe(false);
  });

  it('exceedsMonthlyCap：空上限不限；当月已发 + 本次超过上限为 true', () => {
    expect(exceedsMonthlyCap(100, 10, null)).toBe(false);
    expect(exceedsMonthlyCap(90, 10, 100)).toBe(false);
    expect(exceedsMonthlyCap(91, 10, 100)).toBe(true);
  });

  it('periodRange / yearRange：合法周期转换为 [from, to) 日期范围；非法返回 null', () => {
    expect(periodRange('2026-01')).toEqual({ from: '2026-01-01', to: '2026-02-01' });
    expect(periodRange('2026-12')).toEqual({ from: '2026-12-01', to: '2027-01-01' });
    expect(periodRange('2026-13')).toBeNull();
    expect(periodRange('2026-1')).toBeNull();
    expect(periodRange('bogus')).toBeNull();
    expect(yearRange(2026)).toEqual({ from: '2026-01-01', to: '2027-01-01' });
    expect(yearRange(1999)).toBeNull();
    expect(yearRange(2026.5)).toBeNull();
  });

  it('兑换状态机：仅合法转换；驳回/取消退款；终态无可用动作', () => {
    expect(Object.keys(REDEMPTION_TRANSITIONS).sort()).toEqual(['approve', 'cancel', 'issue', 'reject', 'verify']);
    expect(REDEMPTION_TRANSITIONS.reject.refunds).toBe(true);
    expect(REDEMPTION_TRANSITIONS.cancel.refunds).toBe(true);
    expect(REDEMPTION_TRANSITIONS.approve.refunds).toBe(false);
    expect(canTransition('pending_review', 'approve')).toBe(true);
    expect(canTransition('pending_review', 'reject')).toBe(true);
    expect(canTransition('pending_review', 'cancel')).toBe(true);
    expect(canTransition('pending_review', 'issue')).toBe(false);
    expect(canTransition('approved', 'issue')).toBe(true);
    expect(canTransition('approved', 'cancel')).toBe(true);
    expect(canTransition('approved', 'reject')).toBe(false);
    expect(canTransition('issued', 'verify')).toBe(true);
    expect(canTransition('issued', 'cancel')).toBe(false);
    expect(canTransition('verified', 'verify')).toBe(false);
    expect(canTransition('rejected', 'approve')).toBe(false);
    expect(canTransition('cancelled', 'approve')).toBe(false);
    expect(availableActions('pending_review').sort()).toEqual(['approve', 'cancel', 'reject']);
    expect(availableActions('approved').sort()).toEqual(['cancel', 'issue']);
    expect(availableActions('issued')).toEqual(['verify']);
    expect(availableActions('verified')).toEqual([]);
    expect(availableActions('rejected')).toEqual([]);
    expect(availableActions('cancelled')).toEqual([]);
  });

  it('展示辅助：积分千分位/正负号/名次/日期（Asia/Shanghai 固定 +08:00）', () => {
    expect(pointsLabel(0)).toBe('0');
    expect(pointsLabel(1234567)).toBe('1,234,567');
    expect(pointsLabel(-2500)).toBe('-2,500');
    expect(signedPointsLabel(30)).toBe('+30');
    expect(signedPointsLabel(-30)).toBe('-30');
    expect(rankLabel(1)).toContain('第 1 名');
    expect(rankLabel(2)).toContain('第 2 名');
    expect(rankLabel(3)).toContain('第 3 名');
    expect(rankLabel(9)).toBe('第 9 名');
    expect(formatDateTime('2026-03-10T16:30:00.000Z')).toBe('2026-03-11 00:30');
    expect(formatDateTime(null)).toBe('');
    expect(formatDateTime('not-a-date')).toBe('');
    expect(shanghaiToday(new Date('2026-03-10T16:30:00.000Z'))).toBe('2026-03-11');
    expect(shanghaiToday(new Date('2026-03-10T15:59:00.000Z'))).toBe('2026-03-10');
    expect(isIntInRange(10, 1, 100)).toBe(true);
    expect(isIntInRange(0, 1, 100)).toBe(false);
    expect(isIntInRange(1.5, 1, 100)).toBe(false);
  });

  it('常量文案覆盖全部枚举值（规则/商品分类、流水类型、兑换状态）', () => {
    for (const c of ['repair', 'inspection', 'project', 'other']) expect(RULE_CATEGORY_LABELS[c as keyof typeof RULE_CATEGORY_LABELS]).toBeTruthy();
    for (const c of ['daily', 'office', 'equipment', 'voucher', 'other']) expect(REWARD_CATEGORY_LABELS[c as keyof typeof REWARD_CATEGORY_LABELS]).toBeTruthy();
    for (const c of ['earn', 'redeem', 'refund', 'adjust']) expect(LEDGER_ENTRY_TYPE_LABELS[c as keyof typeof LEDGER_ENTRY_TYPE_LABELS]).toBeTruthy();
    for (const c of ['pending_review', 'approved', 'issued', 'verified', 'rejected', 'cancelled']) expect(REDEMPTION_STATUS_LABELS[c as keyof typeof REDEMPTION_STATUS_LABELS]).toBeTruthy();
  });
});
