/**
 * 金额与日期公共工具（纯函数；definitions/* 与 view-model 共用；本目录豁免行数门禁）。
 * 金额统一按“分”整数运算，输出 NUMERIC(14,2) 字符串；不使用浮点累加。
 */
import { z } from 'zod';

export const MAX_MONEY_CENTS = 99_999_999_999_999; // NUMERIC(14,2) 上限 999999999999.99

/** 金额字符串/数字 → 分（拒绝超过 2 位小数与超范围值；整数运算避免浮点误差）。 */
export function parseMoneyToCents(raw: string | number, label = '金额'): number {
  const s = typeof raw === 'number' ? String(raw) : raw.trim();
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(s)) {
    throw new Error(`${label}格式不正确（最多 12 位整数、2 位小数）`);
  }
  const [intPart = '0', fracPart = ''] = s.split('.');
  const cents = Number(intPart) * 100 + Number(`${fracPart}00`.slice(0, 2));
  if (!Number.isSafeInteger(cents) || cents > MAX_MONEY_CENTS) throw new Error(`${label}超出允许范围`);
  return cents;
}

/** 分 → 两位小数字符串（NUMERIC(14,2) 入参）。 */
export function formatCents(cents: number): string {
  const whole = Math.floor(cents / 100);
  const frac = cents % 100;
  return `${whole}.${String(frac).padStart(2, '0')}`;
}

export function toCentsSafe(raw: unknown): number {
  if (raw === null || raw === undefined || raw === '') return 0;
  try {
    return parseMoneyToCents(typeof raw === 'number' ? raw : String(raw), '金额');
  } catch {
    return 0;
  }
}

/** 金额显示（两位小数；空值返回空串）。 */
export function formatMoneyNumber(raw: unknown): string {
  if (raw === null || raw === undefined || raw === '') return '';
  const n = Number(raw);
  if (!Number.isFinite(n)) return String(raw);
  return n.toFixed(2);
}

/** 金额 schema：字符串/数字 → 去空格字符串；最多 12 位整数 + 2 位小数。 */
export const moneyStringSchema = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((s) => /^\d{1,12}(\.\d{1,2})?$/.test(s), '金额格式不正确（最多 12 位整数、2 位小数）');

/** 可空金额（空串归一化为空串）。 */
export const optionalMoneyStringSchema = z
  .union([z.string(), z.number(), z.null()])
  .transform((v) => (v === null ? '' : String(v).trim()))
  .refine((s) => s === '' || /^\d{1,12}(\.\d{1,2})?$/.test(s), '金额格式不正确（最多 12 位整数、2 位小数）');

/** 日期 schema：空串或 YYYY-MM-DD 且日期有效。 */
export const dateStringSchema = z
  .string()
  .trim()
  .refine((s) => s === '' || (/^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))), '日期格式应为 YYYY-MM-DD');

/** 可选数字（空串视为未填）。 */
export function optionalNumberSchema(min: number, max: number) {
  return z.union([z.coerce.number().min(min).max(max), z.literal('')]).optional();
}

/** 可选数字（空串/空白串/null/缺省 → 默认值；显式 0 仍按 min 校验，不落入 default）。 */
export function blankDefaultNumberSchema(min: number, max: number, fallback: number, integer = true) {
  let num = z.coerce.number().min(min).max(max);
  if (integer) num = z.coerce.number().int().min(min).max(max);
  return z.preprocess((v) => (v === null || v === undefined || (typeof v === 'string' && v.trim() === '') ? undefined : v), num.default(fallback));
}

export function normOptionalMoney(raw: string, label: string): string | null {
  return raw === '' ? null : formatCents(parseMoneyToCents(raw, label));
}

export function normRequiredMoney(raw: string, label: string): string {
  return formatCents(parseMoneyToCents(raw, label));
}
