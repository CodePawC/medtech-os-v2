/**
 * fixed-assets 纯函数计算（无 SQL、无 IO，整数分运算禁止浮点）：
 * 时间/日期格式化（Asia/Shanghai 固定 +08:00）、金额分转换、月度折旧计提（与 finance/calc.ts 同口径）、期间期末日期。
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

/** Asia/Shanghai 当日日期 YYYY-MM-DD。 */
export function shanghaiToday(now: Date = new Date()): string {
  const shifted = new Date(now.getTime() + SHANGHAI_OFFSET_MS);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${p(shifted.getUTCMonth() + 1)}-${p(shifted.getUTCDate())}`;
}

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

/** 百分比字符串（0..100，最多 2 位小数）→ 万分比整数（如 '13.00' → 1300）。 */
function rateToHundredths(rate: string): number {
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(rate.trim());
  if (!m) return Number.NaN;
  const intPart = Number(m[1]);
  const frac = (m[2] ?? '').padEnd(2, '0');
  return intPart * 100 + Number(frac);
}

/** 期间 YYYY-MM → 期末日期 YYYY-MM-DD（纯函数，UTC 计算避免时区偏移）。 */
export function periodEndDate(period: string): string {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(period.trim());
  if (!m) return '';
  const year = Number(m[1]);
  const month = Number(m[2]);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${m[1]}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
}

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
 * 月度折旧计提（纯函数，整数分；与 finance/calc.ts computeMonthlyDepreciation 完全同口径）：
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
