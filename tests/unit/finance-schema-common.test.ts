/**
 * finance 公共规则单元测试（schema-common）：金额/税率/日期/期间/编号/ID 前缀/空串丢弃。
 * 与 finance.test.ts（常量/API schema/calc/view-model）互补；不访问 DB / 网络。
 */
import { describe, it, expect } from 'vitest';
import {
  DATE_RE,
  MONEY_RE,
  PERIOD_RE,
  SIGNED_MONEY_RE,
  cardNoSchema,
  codeSchema,
  dateSchema,
  dropEmptyStrings,
  emptyQuerySchema,
  idRefSchema,
  moneyDefaultZero,
  moneySchema,
  optionalDate,
  optionalIdRef,
  optionalMoney,
  optionalQueryIdRef,
  periodSchema,
  residualRateSchema,
  signedMoneySchema,
  taxRateSchema,
} from '../../server/modules/finance/schema-common.js';

describe('schema-common：金额/税率/日期/期间/编号公共规则', () => {
  it('金额字符串：最多 12 位整数 + 2 位小数；可负金额；拒绝科学计数/3 位小数/空串', () => {
    expect(MONEY_RE.test('0')).toBe(true);
    expect(MONEY_RE.test('1200000.50')).toBe(true);
    expect(MONEY_RE.test('-1')).toBe(false);
    expect(MONEY_RE.test('1e3')).toBe(false);
    expect(MONEY_RE.test('1.234')).toBe(false);
    expect(MONEY_RE.test('')).toBe(false);
    expect(moneySchema.parse(' 88.00 ')).toBe('88.00');
    expect(moneySchema.safeParse('1.234').success).toBe(false);
    expect(SIGNED_MONEY_RE.test('-5000.00')).toBe(true);
    expect(SIGNED_MONEY_RE.test('+5')).toBe(false);
    expect(signedMoneySchema.parse(' -5000.5 ')).toBe('-5000.5');
    expect(signedMoneySchema.safeParse('abc').success).toBe(false);
    expect(optionalMoney.parse(undefined)).toBeNull();
    expect(optionalMoney.parse('')).toBeNull();
    expect(optionalMoney.parse('12.5')).toBe('12.5');
    expect(optionalMoney.safeParse('-1').success).toBe(false);
    expect(moneyDefaultZero.parse(undefined)).toBe('0');
    expect(moneyDefaultZero.parse('')).toBe('0');
    expect(moneyDefaultZero.parse('9.99')).toBe('9.99');
    expect(taxRateSchema.parse(undefined)).toBe('0');
    expect(taxRateSchema.parse('13')).toBe('13');
    expect(taxRateSchema.safeParse('100.01').success).toBe(false);
    expect(residualRateSchema.parse(undefined)).toBe('5.00');
    expect(residualRateSchema.parse('')).toBe('5.00');
    expect(residualRateSchema.safeParse('101').success).toBe(false);
  });

  it('日期 YYYY-MM-DD 且为真实日历日期；空值归一化为 null；期间 YYYY-MM', () => {
    expect(DATE_RE.test('2026-02-28')).toBe(true);
    expect(dateSchema.parse('2026-02-28')).toBe('2026-02-28');
    expect(dateSchema.safeParse('2026-02-30').success).toBe(false);
    expect(dateSchema.safeParse('2026-13-01').success).toBe(false);
    expect(dateSchema.safeParse('2026/01/01').success).toBe(false);
    expect(dateSchema.safeParse('2026-00-10').success).toBe(false);
    expect(optionalDate.parse(undefined)).toBeNull();
    expect(optionalDate.parse('')).toBeNull();
    expect(optionalDate.parse('2026-03-01')).toBe('2026-03-01');
    expect(PERIOD_RE.test('2026-12')).toBe(true);
    expect(PERIOD_RE.test('2026-13')).toBe(false);
    expect(PERIOD_RE.test('2026-1')).toBe(false);
    expect(periodSchema.parse('2026-01')).toBe('2026-01');
    expect(periodSchema.safeParse('2026-00').success).toBe(false);
  });

  it('编号 ID 前缀/长度校验；code/cardNo；dropEmptyStrings；emptyQuerySchema', () => {
    expect(idRefSchema('CT').parse('CT-ABCDEF123456')).toBe('CT-ABCDEF123456');
    expect(idRefSchema('CT').safeParse('INV-ABCDEF123456').success).toBe(false);
    expect(idRefSchema('CT').safeParse('CT-12345').success).toBe(false);
    expect(optionalIdRef('PRJ').parse('')).toBeNull();
    expect(optionalIdRef('PRJ').parse(undefined)).toBeNull();
    expect(optionalIdRef('PRJ').parse('PRJ-00000001')).toBe('PRJ-00000001');
    expect(optionalQueryIdRef('CT').parse('')).toBeUndefined();
    expect(optionalQueryIdRef('CT').parse('CT-00000001')).toBe('CT-00000001');
    expect(optionalQueryIdRef('CT').safeParse('INV-00000001').success).toBe(false);
    expect(codeSchema.safeParse('A1').success).toBe(true);
    expect(codeSchema.safeParse('A').success).toBe(false);
    expect(codeSchema.safeParse('-BAD').success).toBe(false);
    expect(codeSchema.safeParse('x'.repeat(33)).success).toBe(false);
    expect(cardNoSchema.safeParse('FA_2026-001').success).toBe(true);
    expect(cardNoSchema.safeParse('x'.repeat(65)).success).toBe(false);
    expect(dropEmptyStrings({ a: '', b: '1', c: '' })).toEqual({ b: '1' });
    expect(dropEmptyStrings(null)).toBeNull();
    expect(emptyQuerySchema.safeParse({ x: '1' }).success).toBe(false);
  });
});
