/**
 * 公共 CSV 导出纯函数单元测试（P7）：公式注入清洗 / 引号转义 / BOM + CRLF / 下载响应头 / 文件名。
 * 不访问 DB / 网络。
 */
import { describe, it, expect } from 'vitest';
import {
  sanitizeCell,
  csvCell,
  toCsv,
  csvDownloadHeaders,
  csvFilename,
  FORMULA_PREFIX_RE,
  type CsvCell,
} from '../../server/shared/csv.js';

describe('csv：sanitizeCell 单元格清洗', () => {
  it('null/undefined → 空串；boolean → true/false', () => {
    expect(sanitizeCell(null)).toBe('');
    expect(sanitizeCell(undefined)).toBe('');
    expect(sanitizeCell(true)).toBe('true');
    expect(sanitizeCell(false)).toBe('false');
  });

  it('number：常规数值 String(v)；NaN/Infinity/-Infinity → 0', () => {
    expect(sanitizeCell(0)).toBe('0');
    expect(sanitizeCell(-12.5)).toBe('-12.5');
    expect(sanitizeCell(1e21)).toBe('1e+21');
    expect(sanitizeCell(Number.NaN)).toBe('0');
    expect(sanitizeCell(Number.POSITIVE_INFINITY)).toBe('0');
    expect(sanitizeCell(Number.NEGATIVE_INFINITY)).toBe('0');
  });

  it('string：换行折叠为空格并 trim；trim 后只剩空白符开头不再保留 \\t/\\r（按先 replace+trim 后判前缀口径）', () => {
    expect(sanitizeCell('  hello  ')).toBe('hello');
    expect(sanitizeCell('a\nb')).toBe('a b');
    expect(sanitizeCell('a\r\nb')).toBe('a b');
    expect(sanitizeCell('a\nb\nc')).toBe('a b c');
    expect(sanitizeCell('\n  x  \r\n')).toBe('x');
    expect(sanitizeCell('')).toBe('');
    // trim 会去掉首尾 \t/\r，故实际不会被 FORMULA_PREFIX_RE 命中（正则保留 \t\r 与 v1 一致作防御）
    expect(sanitizeCell('\tx')).toBe('x');
    expect(sanitizeCell('\rx')).toBe('x');
  });

  it('公式注入清洗：以 = + - @ 开头（trim 后判定）前置单引号', () => {
    expect(sanitizeCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(sanitizeCell('+1+1')).toBe("'+1+1");
    expect(sanitizeCell('-1')).toBe("'-1");
    expect(sanitizeCell('@cmd')).toBe("'@cmd");
    // 前置空白被 trim 后仍按首字符判定
    expect(sanitizeCell('  =1')).toBe("'=1");
    // 非首字符不触发
    expect(sanitizeCell('a=b')).toBe('a=b');
    expect(sanitizeCell('1+1')).toBe('1+1');
    // 负数 number 不按字符串判定，直接输出
    expect(sanitizeCell(-5)).toBe('-5');
    // 正则口径覆盖 \t/\r（导出常量确保与 v1 一致）
    expect(FORMULA_PREFIX_RE.source).toBe('^[=+\\-@\\t\\r]');
  });
});

describe('csv：csvCell 与 toCsv 拼装', () => {
  it('csvCell 始终双引号包裹，内部引号转义为 ""', () => {
    expect(csvCell('a')).toBe('"a"');
    expect(csvCell('a"b')).toBe('"a""b"');
    expect(csvCell('""')).toBe('""""""');
    expect(csvCell(null)).toBe('""');
    expect(csvCell(12)).toBe('"12"');
    expect(csvCell(false)).toBe('"false"');
    expect(csvCell('=1+1')).toBe(`"'=1+1"`);
  });

  it('toCsv：UTF-8 BOM 前缀 + 表头 + 数据行，每行 CRLF 结尾，逗号连接', () => {
    const out = toCsv(['编号', '名称', '金额'], [['EQ-1', '彩超', 12.5], ['EQ-2', 'CT', 'x,y']]);
    expect(out.startsWith('\uFEFF')).toBe(true);
    expect(out).toBe('\uFEFF"编号","名称","金额"\r\n"EQ-1","彩超","12.5"\r\n"EQ-2","CT","x,y"\r\n');
    // BOM 只出现一次且在首位
    expect(out.indexOf('\uFEFF')).toBe(0);
    expect(out.split('\uFEFF')).toHaveLength(2);
    // 每行都以 \r\n 结尾（含最后一行）
    expect(out.endsWith('\r\n')).toBe(true);
    expect(out.split('\r\n').filter((l) => l.length > 0)).toHaveLength(3);
  });

  it('toCsv：列数不足按空串补齐；多余列按原样追加输出', () => {
    const short = toCsv(['a', 'b', 'c'], [['x']]);
    expect(short).toBe('\uFEFF"a","b","c"\r\n"x","",""\r\n');
    const extra = toCsv(['a'], [['x', 'y', 'z']]);
    expect(extra).toBe('\uFEFF"a"\r\n"x","y","z"\r\n');
  });

  it('toCsv：空行列表只输出表头；空表头/空行也保持 CRLF', () => {
    expect(toCsv(['a'], [])).toBe('\uFEFF"a"\r\n');
    expect(toCsv([], [])).toBe('\uFEFF\r\n');
    expect(toCsv(['a'], [[]])).toBe('\uFEFF"a"\r\n""\r\n');
  });

  it('toCsv：单元格按 sanitizeCell 清洗（换行折叠、公式前缀、非有限数）', () => {
    const cells: CsvCell[] = ['line1\nline2', '=HYPERLINK("x")', Number.NaN, null, true];
    expect(toCsv(['c1', 'c2', 'c3', 'c4', 'c5'], [cells])).toBe(
      '\uFEFF"c1","c2","c3","c4","c5"\r\n"line1 line2","\'=HYPERLINK(""x"")","0","","true"\r\n',
    );
  });
});

describe('csv：csvDownloadHeaders 与 csvFilename', () => {
  it('csvDownloadHeaders：text/csv; charset=utf-8 + attachment 双文件名 + no-store + nosniff', () => {
    const h = csvDownloadHeaders('医械台账-20260102-1015.csv');
    expect(h['Content-Type']).toBe('text/csv; charset=utf-8');
    expect(h['Cache-Control']).toBe('no-store');
    expect(h['X-Content-Type-Options']).toBe('nosniff');
    expect(h['Content-Disposition']).toContain('attachment; filename="');
    expect(h['Content-Disposition']).toContain(`filename*=UTF-8''${encodeURIComponent('医械台账-20260102-1015.csv')}`);
    // 路径穿越/响应头注入被净化
    const bad = csvDownloadHeaders('../../evil"\r\nX-Injected: 1.csv');
    expect(bad['Content-Disposition']).not.toMatch(/[\r\n]/);
    expect(bad['Content-Disposition']).not.toContain('..');
  });

  it('csvFilename：前缀 + Asia/Shanghai 时间戳 YYYYMMDD-HHmm.csv', () => {
    // UTC 2026-01-02T02:15:00Z → 上海 10:15
    expect(csvFilename('medical-equipment', new Date('2026-01-02T02:15:00Z'))).toBe('medical-equipment-20260102-1015.csv');
    // UTC 2026-12-31T16:05:00Z → 上海 2027-01-01 00:05（跨年跨日）
    expect(csvFilename('nme', new Date('2026-12-31T16:05:00Z'))).toBe('nme-20270101-0005.csv');
    // 默认参数可用（当前时间）
    expect(csvFilename('terminals')).toMatch(/^terminals-\d{8}-\d{4}\.csv$/);
  });
});
