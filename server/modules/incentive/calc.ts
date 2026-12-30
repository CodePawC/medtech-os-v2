/**
 * incentive 纯函数计算（无 SQL、无 IO，整数积分运算禁止浮点）：
 * 时间/日期格式化（Asia/Shanghai 固定 +08:00）、兑换总积分、账户余额变动、月度上限校验、
 * 榜单周期范围、兑换状态机转换表与展示辅助。
 */
import type { RedemptionAction, RedemptionStatus } from './constants.js';

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;

/** 时间格式化为 Asia/Shanghai 的 YYYY-MM-DD HH:mm（无夏令时，固定 +08:00）。 */
export function formatDateTime(value: Date | string | null | undefined): string {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const shifted = new Date(d.getTime() + SHANGHAI_OFFSET_MS);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${p(shifted.getUTCMonth() + 1)}-${p(shifted.getUTCDate())} ${p(shifted.getUTCHours())}:${p(shifted.getUTCMinutes())}`;
}

/** Asia/Shanghai 当日日期 YYYY-MM-DD。 */
export function shanghaiToday(now: Date = new Date()): string {
  const shifted = new Date(now.getTime() + SHANGHAI_OFFSET_MS);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${p(shifted.getUTCMonth() + 1)}-${p(shifted.getUTCDate())}`;
}

/** 积分整数校验：必须是有限整数且落在 [min, max]。 */
export function isIntInRange(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}

// ---- 兑换总积分 ----

/** 兑换总积分 = 单价 × 数量（整数运算；参数非法或越界返回 null）。 */
export function totalPoints(pointsCost: number, quantity: number): number | null {
  if (!Number.isInteger(pointsCost) || pointsCost <= 0 || pointsCost > 1000000) return null;
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) return null;
  const total = pointsCost * quantity;
  if (!Number.isSafeInteger(total) || total <= 0) return null;
  // 单笔流水积分范围 -1000000..1000000（与 incentive_ledger_points_range 一致）
  if (total > 1000000) return null;
  return total;
}

// ---- 账户余额变动 ----

export interface BalanceChange {
  readonly balance: number;
  readonly totalEarned: number;
  readonly totalSpent: number;
}

export interface BalanceChangeResult {
  readonly ok: boolean;
  readonly change: BalanceChange;
  readonly reason: string;
}

function failChange(balance: number, totalEarned: number, totalSpent: number, reason: string): BalanceChangeResult {
  return { ok: false, change: { balance, totalEarned, totalSpent }, reason };
}

/** 积分获得（earn，正分）：余额与累计获得同步增加。 */
export function applyEarn(current: BalanceChange, points: number): BalanceChangeResult {
  if (!Number.isInteger(points) || points <= 0) return failChange(current.balance, current.totalEarned, current.totalSpent, '获得积分必须为正整数');
  return {
    ok: true,
    change: { balance: current.balance + points, totalEarned: current.totalEarned + points, totalSpent: current.totalSpent },
    reason: '',
  };
}

/** 兑换扣减（redeem，负分）：余额不足返回 ok:false；余额与累计消耗同步变化。 */
export function applyRedeem(current: BalanceChange, pointsCost: number, quantity: number): BalanceChangeResult {
  const total = totalPoints(pointsCost, quantity);
  if (total === null) return failChange(current.balance, current.totalEarned, current.totalSpent, '兑换积分计算不合法');
  if (current.balance < total) return failChange(current.balance, current.totalEarned, current.totalSpent, '积分余额不足');
  return {
    ok: true,
    change: { balance: current.balance - total, totalEarned: current.totalEarned, totalSpent: current.totalSpent + total },
    reason: '',
  };
}

/** 兑换退回（refund，正分）：余额增加、累计消耗回退。 */
export function applyRefund(current: BalanceChange, points: number): BalanceChangeResult {
  if (!Number.isInteger(points) || points <= 0) return failChange(current.balance, current.totalEarned, current.totalSpent, '退回积分必须为正整数');
  if (current.totalSpent < points) return failChange(current.balance, current.totalEarned, current.totalSpent, '累计消耗不足以退回');
  return {
    ok: true,
    change: { balance: current.balance + points, totalEarned: current.totalEarned, totalSpent: current.totalSpent - points },
    reason: '',
  };
}

/** 人工调整（adjust，可正可负）：正分计入累计获得，负分计入累计消耗；结果不得为负。 */
export function applyAdjust(current: BalanceChange, points: number): BalanceChangeResult {
  if (!Number.isInteger(points) || points === 0) return failChange(current.balance, current.totalEarned, current.totalSpent, '调整积分必须为非零整数');
  const nextBalance = current.balance + points;
  if (nextBalance < 0) return failChange(current.balance, current.totalEarned, current.totalSpent, '调整后余额不得为负');
  return {
    ok: true,
    change: {
      balance: nextBalance,
      totalEarned: current.totalEarned + (points > 0 ? points : 0),
      totalSpent: current.totalSpent + (points < 0 ? -points : 0),
    },
    reason: '',
  };
}

/** 账户恒等式校验：total_earned = balance + total_spent 且各项非负。 */
export function isAccountConsistent(c: BalanceChange): boolean {
  return c.balance >= 0 && c.totalEarned >= 0 && c.totalSpent >= 0 && c.totalEarned === c.balance + c.totalSpent;
}

// ---- 月度上限 ----

/** 月度发放上限校验：maxPerMonth 为空表示不限；当月已发 + 本次发放不得超过上限。 */
export function exceedsMonthlyCap(alreadyEarnedThisMonth: number, pointsToAward: number, maxPerMonth: number | null): boolean {
  if (maxPerMonth === null || maxPerMonth === undefined) return false;
  return alreadyEarnedThisMonth + pointsToAward > maxPerMonth;
}

// ---- 榜单周期范围 ----

export interface PeriodRange {
  /** 包含起始日期 YYYY-MM-DD。 */
  readonly from: string;
  /** 不包含结束日期 YYYY-MM-DD（次月/次年首日）。 */
  readonly to: string;
}

/** 把 period（YYYY-MM）转换为 [from, to) 日期范围（用于流水 occurred_on 过滤）。 */
export function periodRange(period: string): PeriodRange | null {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(period);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return { from: `${year}-${String(month).padStart(2, '0')}-01`, to: `${nextYear}-${String(nextMonth).padStart(2, '0')}-01` };
}

/** 把年度（YYYY）转换为 [from, to) 日期范围。 */
export function yearRange(year: number): PeriodRange | null {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return null;
  return { from: `${year}-01-01`, to: `${year + 1}-01-01` };
}

// ---- 兑换状态机 ----

export interface RedemptionTransition {
  readonly from: readonly RedemptionStatus[];
  readonly to: RedemptionStatus;
  readonly label: string;
  /** 是否退回积分与库存（驳回/取消）。 */
  readonly refunds: boolean;
}

export const REDEMPTION_TRANSITIONS: Record<RedemptionAction, RedemptionTransition> = {
  approve: { from: ['pending_review'], to: 'approved', label: '审核通过', refunds: false },
  reject: { from: ['pending_review'], to: 'rejected', label: '驳回申请', refunds: true },
  issue: { from: ['approved'], to: 'issued', label: '确认发放', refunds: false },
  verify: { from: ['issued'], to: 'verified', label: '核销确认', refunds: false },
  cancel: { from: ['pending_review', 'approved'], to: 'cancelled', label: '取消申请', refunds: true },
};

/** 判断某动作在当前状态下是否合法。 */
export function canTransition(status: string, action: RedemptionAction): boolean {
  const rule = REDEMPTION_TRANSITIONS[action];
  return rule.from.includes(status as RedemptionStatus);
}

/** 当前状态下可执行的动作列表（用于详情页动作按钮预计算）。 */
export function availableActions(status: string): RedemptionAction[] {
  const out: RedemptionAction[] = [];
  for (const action of Object.keys(REDEMPTION_TRANSITIONS) as RedemptionAction[]) {
    if (REDEMPTION_TRANSITIONS[action].from.includes(status as RedemptionStatus)) out.push(action);
  }
  return out;
}

// ---- 积分/数量展示 ----

/** 积分展示：正数带 + 号（流水/调整），负数原样。 */
export function signedPointsLabel(points: number): string {
  return points > 0 ? `+${points}` : String(points);
}

/** 积分余额展示（千分位整数）。 */
export function pointsLabel(points: number): string {
  const neg = points < 0;
  const digits = String(Math.abs(Math.trunc(points)));
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}${grouped}`;
}

/** 榜单名次展示（前三名带奖牌标记）。 */
export function rankLabel(rank: number): string {
  if (rank === 1) return '🥇 第 1 名';
  if (rank === 2) return '🥈 第 2 名';
  if (rank === 3) return '🥉 第 3 名';
  return `第 ${rank} 名`;
}
