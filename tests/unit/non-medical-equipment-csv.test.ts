/**
 * non-medical-equipment CSV 导出纯函数单元测试：表头/行映射 + shared/csv 清洗与拼装。
 * 不访问 DB / 网络；CSV 工具本身的行为由 tests/unit/csv.test.ts 覆盖，这里验证本模块的列口径与集成方式。
 */
import { describe, it, expect } from 'vitest';
import { EQUIPMENT_CSV_HEADERS, equipmentCsvRow } from '../../server/modules/non-medical-equipment/view-model.js';
import { toCsv, csvDownloadHeaders, csvFilename } from '../../server/shared/csv.js';
import { EQ_ROW, NOW } from './non-medical-fixtures.js';

describe('non-medical-equipment CSV 导出：表头/行映射 + shared/csv 清洗与拼装', () => {
  it('EQUIPMENT_CSV_HEADERS 18 列固定顺序；equipmentCsvRow 映射（日期 YYYY-MM-DD、状态中文、空值空串、版本数字）', () => {
    expect(EQUIPMENT_CSV_HEADERS).toHaveLength(18);
    expect(EQUIPMENT_CSV_HEADERS).toEqual([
      '资产编码', '设备名称', '设备分类', '使用科室', '供应商', '责任人', '规格型号', '序列号', '生产厂家', '状态', '存放位置', '采购金额', '采购日期', '保修截止日期', '入库批次号', '备注', '版本', '更新时间',
    ]);
    const row = equipmentCsvRow(EQ_ROW);
    expect(row).toHaveLength(EQUIPMENT_CSV_HEADERS.length);
    expect(row).toEqual([
      'NME-HVAC-001', '中央空调主机', '空调通风', '后勤保障科', '某机电设备公司', '王五', 'HV-200', 'SN-001', '某厂家', '在用', '门诊楼 B1', '56000.50', '2025-06-01', '2027-06-01', 'NEB-2027-001', '首批入库', 3, '2026-01-02 11:04',
    ]);
    // 空值：可空外键/金额/日期/批次/备注 → ''；分类名缺失回落 category_id
    const empty = equipmentCsvRow({
      ...EQ_ROW,
      category_name: undefined,
      department_id: null,
      department_name: undefined,
      supplier_id: null,
      supplier_name: undefined,
      responsible_staff_id: null,
      responsible_staff_name: undefined,
      purchase_amount: null,
      purchased_at: null,
      warranty_until: null,
      intake_batch_id: null,
      intake_batch_no: undefined,
      remark: '',
      status: 'under_repair',
    });
    expect(empty).toEqual(['NME-HVAC-001', '中央空调主机', 'nm_hvac', '', '', '', 'HV-200', 'SN-001', '某厂家', '维修中', '门诊楼 B1', '', '', '', '', '', 3, '2026-01-02 11:04']);
  });

  it('toCsv + equipmentCsvRow：BOM + CRLF、表头/行始终双引号、公式注入前置单引号、引号转义、换行折叠', () => {
    const body = toCsv(EQUIPMENT_CSV_HEADERS, [
      equipmentCsvRow({ ...EQ_ROW, name: '=1+1', remark: '@SUM(A1:A2)\n第二行', manufacturer: '厂家"引号"', serial_no: '-2+3', model: '+cmd' }),
    ]);
    expect(body.startsWith('\uFEFF')).toBe(true);
    expect(body.endsWith('\r\n')).toBe(true);
    const lines = body.slice(1).split('\r\n');
    expect(lines).toHaveLength(3); // 表头 + 1 行 + 末尾空串
    expect(lines[0]).toBe(EQUIPMENT_CSV_HEADERS.map((h) => `"${h}"`).join(','));
    expect(lines[1]).toContain('"\'=1+1"');
    expect(lines[1]).toContain('"\'@SUM(A1:A2) 第二行"');
    expect(lines[1]).toContain('"厂家""引号"""');
    expect(lines[1]).toContain('"\'-2+3"');
    expect(lines[1]).toContain('"\'+cmd"');

    const headers = csvDownloadHeaders(csvFilename('non-medical-equipment', NOW));
    expect(headers).toEqual({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="non-medical-equipment-20260102-1104.csv"; filename*=UTF-8\'\'non-medical-equipment-20260102-1104.csv',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
  });
});
