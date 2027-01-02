/**
 * 台账公共层（P8-1）CSV 行构建/截断/响应头约定单元测试：
 * 列顺序、中文/BOM/CRLF/公式注入由 shared/csv 负责、10000 上限边界、X-Export-Truncated 约定、下载头合并。
 * 不访问 DB / 网络。
 */
import { describe, it, expect } from 'vitest';
import {
  LEDGER_EXPORT_LIMIT,
  LEDGER_EXPORT_TRUNCATED_HEADER,
  LEDGER_EXPORT_TRUNCATED_VALUE,
  buildLedgerCsv,
  buildLedgerCsvDownloadHeaders,
  buildLedgerCsvResponseMeta,
  truncateLedgerRows,
} from '../../server/shared/ledger/index.js';
import { toCsv } from '../../server/shared/csv.js';

const COLUMNS = [
  { key: 'assetCode', header: '资产编码' },
  { key: 'name', header: '名称' },
  { key: 'amount', header: '原值' },
];

describe('ledger/csv：truncateLedgerRows', () => {
  it('LEDGER_EXPORT_LIMIT=10000；未超限不截断并返回副本', () => {
    expect(LEDGER_EXPORT_LIMIT).toBe(10000);
    const rows = ['a', 'b', 'c'];
    const out = truncateLedgerRows(rows);
    expect(out).toEqual({ rows: ['a', 'b', 'c'], truncated: false, total: 3 });
    expect(out.rows).not.toBe(rows);
  });

  it('边界：恰好 10000 不截断；10001 截断为 10000 且 truncated=true、total=10001', () => {
    const atLimit = Array.from({ length: 10000 }, (_, i) => i);
    const ok = truncateLedgerRows(atLimit);
    expect(ok.truncated).toBe(false);
    expect(ok.rows).toHaveLength(10000);
    expect(ok.total).toBe(10000);

    const over = Array.from({ length: 10001 }, (_, i) => i);
    const cut = truncateLedgerRows(over);
    expect(cut.truncated).toBe(true);
    expect(cut.rows).toHaveLength(10000);
    expect(cut.total).toBe(10001);
    expect(cut.rows[0]).toBe(0);
    expect(cut.rows[9999]).toBe(9999);
  });

  it('自定义 limit 生效；空列表/limit=0 边界安全', () => {
    expect(truncateLedgerRows([1, 2, 3], 2)).toEqual({ rows: [1, 2], truncated: true, total: 3 });
    expect(truncateLedgerRows([1, 2], 2)).toEqual({ rows: [1, 2], truncated: false, total: 2 });
    expect(truncateLedgerRows([], 10)).toEqual({ rows: [], truncated: false, total: 0 });
    expect(truncateLedgerRows([1, 2], 0)).toEqual({ rows: [], truncated: true, total: 2 });
    expect(truncateLedgerRows([1, 2], -5)).toEqual({ rows: [], truncated: true, total: 2 });
    expect(truncateLedgerRows([1, 2], 1.9)).toEqual({ rows: [1], truncated: true, total: 2 });
  });
});

describe('ledger/csv：buildLedgerCsv', () => {
  it('按列顺序取行对象字段并调用 toCsv（UTF-8 BOM + CRLF + 始终双引号）', () => {
    const csv = buildLedgerCsv(COLUMNS, [
      { name: '彩超', assetCode: 'EQ-1', amount: '120000.50' },
      { assetCode: 'EQ-2', name: 'CT', amount: '880000.00', extra: '忽略' },
    ]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toBe('\uFEFF"资产编码","名称","原值"\r\n"EQ-1","彩超","120000.50"\r\n"EQ-2","CT","880000.00"\r\n');
    // 与直接调用 shared/csv.toCsv 结果一致（不重新实现转义/BOM）
    expect(csv).toBe(toCsv(['资产编码', '名称', '原值'], [['EQ-1', '彩超', '120000.50'], ['EQ-2', 'CT', '880000.00']]));
  });

  it('缺失字段输出空串；公式注入清洗与引号转义由 shared/csv 负责', () => {
    const csv = buildLedgerCsv(COLUMNS, [
      { assetCode: '=SUM(A1:A2)', name: '含"引号",逗号' },
      { assetCode: 'EQ-3', name: '多行\n名称', amount: '-1' },
    ]);
    expect(csv).toBe(
      '\uFEFF"资产编码","名称","原值"\r\n' +
        '"\'=SUM(A1:A2)","含""引号"",逗号",""\r\n' +
        '"EQ-3","多行 名称","\'-1"\r\n',
    );
    // 字符串 "-1" 视为公式前缀加单引号；number -1 不加
    const numeric = buildLedgerCsv([{ key: 'v', header: '值' }], [{ v: -1 }]);
    expect(numeric).toBe('\uFEFF"值"\r\n"-1"\r\n');
  });

  it('空行只输出表头；空列定义输出空表头行', () => {
    expect(buildLedgerCsv(COLUMNS, [])).toBe('\uFEFF"资产编码","名称","原值"\r\n');
    expect(buildLedgerCsv([], [])).toBe('\uFEFF\r\n');
  });

  it('截断后构建：行数与 truncated/total 一致', () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({ assetCode: `EQ-${i}`, name: `设备 ${i}`, amount: '1.00' }));
    const cut = truncateLedgerRows(rows, 3);
    expect(cut.truncated).toBe(true);
    expect(cut.total).toBe(5);
    const csv = buildLedgerCsv(COLUMNS, cut.rows);
    expect(csv.split('\r\n').filter((l) => l.length > 0)).toHaveLength(4);
    expect(csv).not.toContain('EQ-3');
  });
});

describe('ledger/csv：X-Export-Truncated 约定', () => {
  it('响应头常量与 equipment 既有口径一致（X-Export-Truncated: true）', () => {
    expect(LEDGER_EXPORT_TRUNCATED_HEADER).toBe('X-Export-Truncated');
    expect(LEDGER_EXPORT_TRUNCATED_VALUE).toBe('true');
  });

  it('buildLedgerCsvResponseMeta：截断返回 { X-Export-Truncated: true }，否则空对象', () => {
    expect(buildLedgerCsvResponseMeta(true)).toEqual({ 'X-Export-Truncated': 'true' });
    expect(buildLedgerCsvResponseMeta(false)).toEqual({});
  });

  it('buildLedgerCsvDownloadHeaders：合并 csvDownloadHeaders + 截断头，不覆盖安全头', () => {
    const plain = buildLedgerCsvDownloadHeaders('医械台账-20260102-1015.csv', false);
    expect(plain['Content-Type']).toBe('text/csv; charset=utf-8');
    expect(plain['Cache-Control']).toBe('no-store');
    expect(plain['X-Content-Type-Options']).toBe('nosniff');
    expect(plain['Content-Disposition']).toContain('attachment; filename="');
    expect(plain['X-Export-Truncated']).toBeUndefined();
    const truncated = buildLedgerCsvDownloadHeaders('固定资产台账-20260102-1015.csv', true);
    expect(truncated['X-Export-Truncated']).toBe('true');
    expect(truncated['Content-Type']).toBe('text/csv; charset=utf-8');
    expect(truncated['Content-Disposition']).toContain(encodeURIComponent('固定资产台账-20260102-1015.csv'));
  });
});
