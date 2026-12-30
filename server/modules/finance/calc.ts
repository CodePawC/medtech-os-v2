/**
 * finance 纯函数计算（无 SQL、无 IO，整数分运算禁止浮点）：时间/日期格式化（Asia/Shanghai 固定 +08:00）、
 * 合同到期预警、预算执行与超支预警、发票价税计算/校验、月度折旧计提（年限平均法/双倍余额递减法）。
 */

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

/** Asia/Shanghai 当日日期 YYYY-MM-DD（用于到期/超期判断）。 */
export function shanghaiToday(now: Date = new Date()): string {
  const shifted = new Date(now.getTime() + SHANGHAI_OFFSET_MS);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${p(shifted.getUTCMonth() + 1)}-${p(shifted.getUTCDate())}`;
}

// ---- 金额（整数分运算，禁止浮点） ----

/** 金额字符串 → 整数分（支持负数，最多 2 位小数）。非法返回 NaN。 */
export function moneyToCents(v: string): number {
  const m = /^(-?)(\d{1,12})(?:\.(\d{1,2}))?$/.exec(v.trim());
  if (!m) return Number.NaN;
  const sign = m[1] === '-' ? -1 : 1;
  const intPart = Number(m[2]);
  const frac = (m[3] ?? '').padEnd(2, '0');
  return sign * (intPart * 100 + Number(frac));
}

/** 整数分 → 金额字符串（两位小数，负号保留）。 */
export function centsToMoney(cents: number): string {
  const neg = cents < 0;
  const abs = Math.abs(Math.trunc(cents));
  const intPart = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${neg ? '-' : ''}${intPart}.${frac}`;
}

/** 百分比字符串（0..100，最多 2 位小数）→ 万分比整数（如 '13.00' → 1300 表示 13.00% = 1300/10000）。 */
function rateToHundredths(rate: string): number {
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(rate.trim());
  if (!m) return Number.NaN;
  const intPart = Number(m[1]);
  const frac = (m[2] ?? '').padEnd(2, '0');
  return intPart * 100 + Number(frac);
}

// ---- 合同到期预警 ----

export interface ExpiryWarning {
  readonly level: 'none' | 'info' | 'warn' | 'danger';
  readonly label: string;
  readonly reason: string;
  readonly daysToExpiry: number | null;
}

function daysBetween(fromDate: string, toDate: string): number {
  const [fy, fm, fd] = fromDate.split('-').map(Number);
  const [ty, tm, td] = toDate.split('-').map(Number);
  const a = Date.UTC(fy ?? 1970, (fm ?? 1) - 1, fd ?? 1);
  const b = Date.UTC(ty ?? 1970, (tm ?? 1) - 1, td ?? 1);
  return Math.round((b - a) / 86400000);
}

/**
 * 合同到期预警（纯函数）：已归档/无结束日期 → 正常；已过期 → 告警；窗口内（默认 30 天）→ 预警；否则正常。
 * 返回 daysToExpiry：结束日期 - 今天（负数=已过期）。
 */
export function computeContractExpiry(endDate: string | null, status: string, today: string, windowDays = 30): ExpiryWarning {
  if (status === 'archived' || !endDate) return { level: 'none', label: '正常', reason: '', daysToExpiry: null };
  const days = daysBetween(today, endDate);
  if (days < 0) return { level: 'danger', label: '已到期', reason: `合同已于 ${endDate} 到期（超期 ${-days} 天）`, daysToExpiry: days };
  if (days === 0) return { level: 'danger', label: '今日到期', reason: `合同于今日（${endDate}）到期`, daysToExpiry: 0 };
  if (days <= windowDays) return { level: 'warn', label: '即将到期', reason: `合同将于 ${days} 天后（${endDate}）到期`, daysToExpiry: days };
  return { level: 'none', label: '正常', reason: '', daysToExpiry: days };
}

// ---- 预算执行 ----

export interface BudgetExecution {
  readonly remainingAmount: string;
  readonly executionPercent: number;
  readonly overspend: boolean;
  readonly overspendAmount: string;
  readonly overspendLabel: string;
  readonly tone: 'ok' | 'warn' | 'danger' | 'muted' | 'info';
}

/** 执行率四舍五入（整数运算避免浮点误差：如 125.50% 不得因 1.255*100 精度误差舍成 125）。 */
function percentRounded(executed: number, budget: number): number {
  const num = BigInt(Math.trunc(executed)) * 100n;
  const den = BigInt(Math.trunc(budget));
  return Number((num * 2n + den) / (den * 2n));
}

/** 预算执行计算（纯函数）：剩余 = 预算 - 已执行（可为负）；执行率百分比四舍五入；已执行 > 预算 → 超支预警。 */
export function computeBudgetExecution(amount: string, executedAmount: string): BudgetExecution {
  const budget = moneyToCents(amount);
  const executed = moneyToCents(executedAmount);
  const safeBudget = Number.isFinite(budget) ? budget : 0;
  const safeExecuted = Number.isFinite(executed) ? executed : 0;
  const remaining = safeBudget - safeExecuted;
  const percent = safeBudget > 0 ? percentRounded(safeExecuted, safeBudget) : safeExecuted > 0 ? 100 : 0;
  const overspend = safeExecuted > safeBudget;
  return {
    remainingAmount: centsToMoney(remaining),
    executionPercent: percent,
    overspend,
    overspendAmount: overspend ? centsToMoney(safeExecuted - safeBudget) : '0.00',
    overspendLabel: overspend ? `超支 ${centsToMoney(safeExecuted - safeBudget)}` : '',
    tone: overspend ? 'danger' : percent >= 90 ? 'warn' : percent >= 50 ? 'info' : 'ok',
  };
}

// ---- 发票价税 ----

export interface ResolvedInvoiceAmounts {
  readonly amountExclTax: string;
  readonly taxRate: string;
  readonly taxAmount: string;
  readonly totalAmount: string;
}

export type InvoiceAmountResult =
  | { readonly ok: true; readonly amounts: ResolvedInvoiceAmounts }
  | { readonly ok: false; readonly field: 'amountExclTax' | 'taxRate' | 'taxAmount' | 'totalAmount'; readonly message: string };

/**
 * 发票价税计算/校验（纯函数，整数分）：
 * - 未提供税额（null）→ 税额 = 不含税金额 × 税率 / 100（四舍五入到分）；
 * - 未提供价税合计（null）→ 价税合计 = 不含税金额 + 税额；
 * - 已提供税额与价税合计 → 校验 价税合计 = 不含税金额 + 税额，不一致返回 ok:false。
 */
export function resolveInvoiceAmounts(input: {
  amountExclTax: string;
  taxRate: string;
  taxAmount: string | null;
  totalAmount: string | null;
}): InvoiceAmountResult {
  const excl = moneyToCents(input.amountExclTax);
  const rate = rateToHundredths(input.taxRate);
  if (!Number.isFinite(excl) || excl < 0) return { ok: false, field: 'amountExclTax', message: '不含税金额格式不正确' };
  if (!Number.isFinite(rate) || rate < 0 || rate > 10000) return { ok: false, field: 'taxRate', message: '税率应在 0–100 之间' };
  const taxCents = input.taxAmount === null ? Math.round((excl * rate) / 10000) : moneyToCents(input.taxAmount);
  if (!Number.isFinite(taxCents) || taxCents < 0) return { ok: false, field: 'taxAmount', message: '税额格式不正确' };
  const totalCents = input.totalAmount === null ? excl + taxCents : moneyToCents(input.totalAmount);
  if (!Number.isFinite(totalCents) || totalCents < 0) return { ok: false, field: 'totalAmount', message: '价税合计格式不正确' };
  if (totalCents !== excl + taxCents) {
    return { ok: false, field: 'totalAmount', message: '价税合计应等于不含税金额与税额之和' };
  }
  return {
    ok: true,
    amounts: {
      amountExclTax: centsToMoney(excl),
      taxRate: input.taxRate,
      taxAmount: centsToMoney(taxCents),
      totalAmount: centsToMoney(totalCents),
    },
  };
}

// ---- 折旧计提 ----

export interface DepreciationCalcInput {
  readonly method: string;
  readonly originalValue: string;
  readonly residualRate: string;
  readonly usefulLifeYears: number;
  readonly accumulatedDepreciation: string;
  readonly netBookValue: string;
}

export interface DepreciationCalcResult {
  readonly amount: string;
  readonly accumulatedAfter: string;
  readonly netValueAfter: string;
  readonly fullyDepreciated: boolean;
}

/**
 * 月度折旧计提（纯函数，整数分）：
 * - 应计折旧总额 = 原值 - 预计净残值（原值 × 残值率 / 100，四舍五入到分）；
 * - 年限平均法：月折旧额 = 应计折旧总额 / (使用年限 × 12)，四舍五入到分；
 * - 双倍余额递减法：月折旧额 = 期初账面净值 × 2 / (使用年限 × 12)，四舍五入到分；
 * - 本期折旧额不超过剩余应计折旧额（累计折旧不超过应计折旧总额，净值不低于净残值），已提足则本期为 0。
 */
export function computeMonthlyDepreciation(input: DepreciationCalcInput): DepreciationCalcResult {
  const original = Math.max(0, moneyToCents(input.originalValue) || 0);
  const rate = Math.max(0, Math.min(10000, rateToHundredths(input.residualRate) || 0));
  const residual = Math.round((original * rate) / 10000);
  const depreciable = Math.max(0, original - residual);
  const accumulated = Math.max(0, moneyToCents(input.accumulatedDepreciation) || 0);
  const nbvRaw = moneyToCents(input.netBookValue);
  const nbv = Number.isFinite(nbvRaw) ? Math.max(0, nbvRaw) : Math.max(0, original - accumulated);
  const remaining = Math.max(0, depreciable - accumulated);
  const months = Math.max(1, Math.trunc(input.usefulLifeYears) * 12);
  const raw = input.method === 'double_declining' ? Math.round((nbv * 2) / months) : Math.round(depreciable / months);
  const amount = Math.max(0, Math.min(remaining, raw));
  const accumulatedAfter = accumulated + amount;
  const netValueAfter = Math.max(0, original - accumulatedAfter);
  return {
    amount: centsToMoney(amount),
    accumulatedAfter: centsToMoney(accumulatedAfter),
    netValueAfter: centsToMoney(netValueAfter),
    fullyDepreciated: accumulatedAfter >= depreciable,
  };
}
