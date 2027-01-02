/**
 * fixed-assets CSV 导出纯函数单元测试（表头/行映射 / schema / 对账明细行 / shared/csv 集成）。
 * 不访问 DB / 网络；CSV 工具本身的行为由 tests/unit/csv.test.ts 覆盖，这里验证本模块的列口径与布局。
 */
import { describe, it, expect } from 'vitest';
import {
  ASSET_CSV_HEADERS,
  RECONCILIATION_DETAIL_HEADERS,
  RECONCILIATION_SUMMARY_HEADERS,
  assetCsvRow,
  isIncludedInLedger,
  reconciliationCardDetail,
  reconciliationSummaryCells,
} from '../../server/modules/fixed-assets/view-model-csv.js';
import { exportAssetsQuerySchema } from '../../server/modules/fixed-assets/schema.js';
import { toCsv, csvDownloadHeaders, csvFilename } from '../../server/shared/csv.js';
import type { AssetRow } from '../../server/modules/fixed-assets/repository-cards.js';
import type { ReconciliationCardRow } from '../../server/modules/fixed-assets/repository-cards-options.js';

const NOW = new Date('2026-01-02T03:04:05Z'); // Asia/Shanghai 11:04

function assetRow(overrides: Partial<AssetRow> = {}): AssetRow {
  return {
    id: 'FA-ABCDEF1234567890ABCD',
    card_no: 'FA-2026-001',
    name: '彩色多普勒超声诊断仪',
    category: 'medical_equipment',
    original_value: '120000.00',
    residual_rate: '5.00',
    useful_life_years: 10,
    depreciation_method: 'straight_line',
    accumulated_depreciation: '950.00',
    net_book_value: '119050.00',
    start_date: '2026-01-01',
    using_department: '超声科',
    responsible_person: '王工',
    equipment_id: null,
    equipment_name: null,
    status: 'in_use',
    remark: '备注"含引号"',
    created_by: 'USR-T-ADMIN',
    created_by_name: '系统管理员',
    version: 2,
    entry_count: 1,
    last_period: '2026-01',
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function cardRow(overrides: Partial<ReconciliationCardRow> = {}): ReconciliationCardRow {
  return {
    id: 'FA-ABCDEF1234567890ABCD',
    card_no: 'FA-2026-001',
    name: '彩超',
    category: 'medical_equipment',
    status: 'in_use',
    start_date: '2026-01-01',
    original_value: '10000.00',
    accumulated_depreciation: '79.17',
    net_book_value: '9920.83',
    period_accumulated: '79.17',
    ...overrides,
  };
}

describe('fixed-assets CSV 导出：schema / 表头 / 行映射 / 对账明细', () => {
  it('exportAssetsQuerySchema：q/category/status/usingDepartment，不分页（page/pageSize 等未知字段 strict 拒绝），空对象通过', () => {
    expect(exportAssetsQuerySchema.parse({})).toEqual({});
    expect(exportAssetsQuerySchema.parse({ q: ' 超声 ', category: 'vehicle', status: 'disposed', usingDepartment: ' 超声科 ' })).toEqual({
      q: '超声',
      category: 'vehicle',
      status: 'disposed',
      usingDepartment: '超声科',
    });
    expect(exportAssetsQuerySchema.safeParse({ page: 2 }).success).toBe(false);
    expect(exportAssetsQuerySchema.safeParse({ pageSize: 10 }).success).toBe(false);
    expect(exportAssetsQuerySchema.safeParse({ status: 'bad' }).success).toBe(false);
    expect(exportAssetsQuerySchema.safeParse({ category: 'bad' }).success).toBe(false);
    expect(exportAssetsQuerySchema.safeParse({ extra: '1' }).success).toBe(false);
    expect(exportAssetsQuerySchema.safeParse({ q: 'x'.repeat(101) }).success).toBe(false);
  });

  it('ASSET_CSV_HEADERS 18 列固定顺序；assetCsvRow 映射（金额原样、日期 YYYY-MM-DD、时间 Asia/Shanghai、标签中文、关联设备空串）', () => {
    expect(ASSET_CSV_HEADERS).toHaveLength(18);
    expect(ASSET_CSV_HEADERS).toEqual([
      '卡片编号', '名称', '资产分类', '状态', '原值', '残值率', '使用年限', '折旧方法', '累计折旧', '账面净值',
      '启用日期', '使用科室', '责任人', '关联设备编号', '关联设备名称', '备注', '创建时间', '更新时间',
    ]);
    const row = assetCsvRow(assetRow());
    expect(row).toHaveLength(18);
    expect(row).toEqual([
      'FA-2026-001', '彩色多普勒超声诊断仪', '医疗设备', '在用', '120000.00', '5.00', 10, '年限平均法', '950.00', '119050.00',
      '2026-01-01', '超声科', '王工', '', '', '备注"含引号"', '2026-01-02 11:04', '2026-01-02 11:04',
    ]);
    // 启用日期为 Date（node-pg date 反序列化）时也输出 YYYY-MM-DD；关联设备有值输出编号/名称；双倍余额递减法
    const dated = assetCsvRow(assetRow({
      start_date: new Date('2025-12-31T16:00:00Z'),
      equipment_id: 'EQ-00000000000000000001',
      equipment_name: 'CT 主机',
      category: 'general_equipment',
      status: 'pending_scrap',
      depreciation_method: 'double_declining',
    }));
    expect(dated[10]).toBe('2026-01-01');
    expect(dated.slice(13, 15)).toEqual(['EQ-00000000000000000001', 'CT 主机']);
    expect(dated[2]).toBe('通用设备');
    expect(dated[3]).toBe('待报废');
    expect(dated[7]).toBe('双倍余额递减法');
  });

  it('toCsv + assetCsvRow：BOM + CRLF、公式注入前置单引号、引号转义、换行折叠；下载头文件名 fixed-assets-YYYYMMDD-HHmm.csv', () => {
    const body = toCsv(ASSET_CSV_HEADERS, [
      assetCsvRow(assetRow({ name: '=1+1', remark: '@SUM(A1:A2)\n第二行', responsible_person: '-王"工', using_department: '+科室' })),
    ]);
    expect(body.startsWith('\uFEFF')).toBe(true);
    expect(body.endsWith('\r\n')).toBe(true);
    const lines = body.slice(1).split('\r\n');
    expect(lines).toHaveLength(3); // 表头 + 1 行 + 末尾空串
    expect(lines[0]).toBe(ASSET_CSV_HEADERS.map((h) => `"${h}"`).join(','));
    expect(lines[1]).toContain('"\'=1+1"');
    expect(lines[1]).toContain('"\'@SUM(A1:A2) 第二行"');
    expect(lines[1]).toContain('"\'-王""工"');
    expect(lines[1]).toContain('"\'+科室"');
    expect(toCsv(ASSET_CSV_HEADERS, [])).toBe(`\uFEFF${ASSET_CSV_HEADERS.map((h) => `"${h}"`).join(',')}\r\n`);

    const headers = csvDownloadHeaders(csvFilename('fixed-assets', NOW));
    expect(headers).toEqual({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="fixed-assets-20260102-1104.csv"; filename*=UTF-8\'\'fixed-assets-20260102-1104.csv',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    const recHeaders = csvDownloadHeaders(csvFilename('fixed-asset-reconciliation', NOW));
    expect(recHeaders['Content-Disposition']).toBe(
      'attachment; filename="fixed-asset-reconciliation-20260102-1104.csv"; filename*=UTF-8\'\'fixed-asset-reconciliation-20260102-1104.csv',
    );
  });

  it('对账明细表头两段各 11 列；isIncludedInLedger：start_date <= 期末 且 未处置', () => {
    expect(RECONCILIATION_SUMMARY_HEADERS).toHaveLength(11);
    expect(RECONCILIATION_DETAIL_HEADERS).toHaveLength(11);
    expect(RECONCILIATION_DETAIL_HEADERS).toEqual([
      '卡片编号', '名称', '分类', '状态', '启用日期', '原值', '累计折旧', '账面净值', '是否纳入台账口径', '财务口径期末净值', '差异',
    ]);
    expect(isIncludedInLedger('2026-01-01', 'in_use', '2026-01-31')).toBe(true);
    expect(isIncludedInLedger('2026-01-31', 'idle', '2026-01-31')).toBe(true);
    expect(isIncludedInLedger('2026-02-01', 'in_use', '2026-01-31')).toBe(false);
    expect(isIncludedInLedger('2026-01-01', 'disposed', '2026-01-31')).toBe(false);
    expect(isIncludedInLedger('2026-01-01T00:00:00.000Z', 'pending_scrap', '2026-01-31')).toBe(true);
  });

  it('reconciliationCardDetail：纳入/未纳入行 + 财务口径期末净值（单卡下限 0）+ 差异 = 账面净值 − 财务口径', () => {
    const d = reconciliationCardDetail(cardRow(), '2026-01-31');
    expect(d.included).toBe(true);
    expect(d).toMatchObject({ originalCents: 1000000, financeNbvCents: 992083, differenceCents: 992083 - 992083 });
    expect(d.row).toEqual(['FA-2026-001', '彩超', '医疗设备', '在用', '2026-01-01', '10000.00', '79.17', '9920.83', '是', '9920.83', '0.00']);

    // 未纳入（启用晚于期末 / 已处置）：仍输出行，「是否纳入台账口径」= 否；差异照常计算
    const late = reconciliationCardDetail(cardRow({ start_date: '2026-02-15', status: 'idle', original_value: '500.00', accumulated_depreciation: '0.00', net_book_value: '500.00', period_accumulated: '0.00' }), '2026-01-31');
    expect(late.included).toBe(false);
    expect(late.row.slice(8)).toEqual(['否', '500.00', '0.00']);
    const disposed = reconciliationCardDetail(cardRow({ status: 'disposed' }), '2026-01-31');
    expect(disposed.included).toBe(false);
    expect(disposed.row[8]).toBe('否');

    // 财务口径单卡下限 0：截至对账期间累计折旧超过原值（账面净值已为 0 或更早提足）→ 财务口径 0，差异 = 账面净值
    const overAcc = reconciliationCardDetail(cardRow({ original_value: '100.00', accumulated_depreciation: '100.00', net_book_value: '0.00', period_accumulated: '120.00' }), '2026-01-31');
    expect(overAcc.financeNbvCents).toBe(0);
    expect(overAcc.row[9]).toBe('0.00');
    expect(overAcc.row[10]).toBe('0.00');
    // 账面净值与财务口径存在差异（如拆分/合并改原值后账面净值与折旧明细还原不一致）
    const diff = reconciliationCardDetail(cardRow({ original_value: '10000.00', accumulated_depreciation: '500.00', net_book_value: '9500.00', period_accumulated: '79.17' }), '2026-01-31');
    expect(diff.row[9]).toBe('9920.83');
    expect(diff.row[10]).toBe('-420.83');
  });

  it('reconciliationSummaryCells：11 列对账单信息 + 汇总；两段 toCsv 拼接仅在文件首位出现一次 BOM', () => {
    const cells = reconciliationSummaryCells(
      { id: 'FAR-00000000000000000001', title: '2026-01 对账', period: '2026-01', status: 'unbalanced' },
      { ledgerCount: 2, ledgerTotal: '10100.00', financeCount: 2, financeTotal: '10020.83', difference: '79.17', periodEnd: '2026-01-31' },
      NOW,
    );
    expect(cells).toHaveLength(11);
    expect(cells).toEqual(['FAR-00000000000000000001', '2026-01 对账', '2026-01', '不平衡', '2026-01-31', 2, '10100.00', 2, '10020.83', '79.17', '2026-01-02 11:04']);
    const summaryCsv = toCsv(RECONCILIATION_SUMMARY_HEADERS, [cells]);
    const detailCsv = toCsv(RECONCILIATION_DETAIL_HEADERS, [reconciliationCardDetail(cardRow(), '2026-01-31').row]).slice(1);
    const body = `${summaryCsv}${detailCsv}`;
    expect(body.indexOf('\uFEFF')).toBe(0);
    expect(body.split('\uFEFF')).toHaveLength(2);
    expect(body.endsWith('\r\n')).toBe(true);
    const lines = body.slice(1).split('\r\n').filter((l) => l.length > 0);
    expect(lines).toHaveLength(4); // 汇总表头 + 汇总行 + 明细表头 + 明细行
    expect(lines[0]).toBe(RECONCILIATION_SUMMARY_HEADERS.map((h) => `"${h}"`).join(','));
    expect(lines[1]).toContain('"FAR-00000000000000000001"');
    expect(lines[2]).toBe(RECONCILIATION_DETAIL_HEADERS.map((h) => `"${h}"`).join(','));
    expect(lines[3]).toContain('"是"');
  });
});
