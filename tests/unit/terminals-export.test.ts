/** terminals CSV 导出单元测试：导出查询 schema（.strict() / 不分页）+ CSV 表头/行映射 + shared/csv 清洗与下载头。 */
import { describe, it, expect } from 'vitest';
import { exportTerminalsQuerySchema } from '../../server/modules/terminals/schema.js';
import { TERMINALS_CSV_HEADERS, terminalCsvRow } from '../../server/modules/terminals/view-model.js';
import { toCsv, csvDownloadHeaders, csvFilename } from '../../server/shared/csv.js';
import { DEVICE_ROW, NOW } from './terminals-fixtures.js';

describe('terminals CSV 导出：查询契约 + 表头/行映射 + shared/csv', () => {
  it('exportTerminalsQuerySchema：与列表相同筛选字段（无 page/pageSize）；未知字段/坏值拒绝', () => {
    expect(exportTerminalsQuerySchema.parse({})).toEqual({});
    expect(exportTerminalsQuerySchema.parse({ q: ' PC ', deviceType: 'pda', categoryId: 'term_pda', departmentId: 'DEP-ABCDEF123456', status: 'in_use' })).toEqual({
      q: 'PC',
      deviceType: 'pda',
      categoryId: 'term_pda',
      departmentId: 'DEP-ABCDEF123456',
      status: 'in_use',
    });
    expect(exportTerminalsQuerySchema.safeParse({ page: 1 }).success).toBe(false);
    expect(exportTerminalsQuerySchema.safeParse({ pageSize: 20 }).success).toBe(false);
    expect(exportTerminalsQuerySchema.safeParse({ deviceType: 'server' }).success).toBe(false);
    expect(exportTerminalsQuerySchema.safeParse({ status: 'lost' }).success).toBe(false);
    expect(exportTerminalsQuerySchema.safeParse({ departmentId: 'bad' }).success).toBe(false);
    expect(exportTerminalsQuerySchema.safeParse({ extra: '1' }).success).toBe(false);
  });

  it('TERMINALS_CSV_HEADERS 24 列固定顺序；terminalCsvRow 映射（日期 YYYY-MM-DD、状态/类型中文、空值空串、版本数字）', () => {
    expect(TERMINALS_CSV_HEADERS).toHaveLength(24);
    expect(TERMINALS_CSV_HEADERS).toEqual([
      '资产编码', '设备名称', '设备分类', '设备类型', '使用科室', '供应商', '责任人', '状态', '主机名', 'IP 地址', 'MAC 地址', '操作系统', '规格', '规格型号', '序列号', '生产厂家', '存放位置', '采购金额', '采购日期', '保修截止日期', '入库批次号', '备注', '版本', '更新时间',
    ]);
    const row = terminalCsvRow(DEVICE_ROW);
    expect(row).toHaveLength(TERMINALS_CSV_HEADERS.length);
    expect(row).toEqual([
      'TRM-PC-001', '影像科工作站', '台式电脑', '台式电脑', '影像科', '某电脑公司', '李四', '在用', 'ws-001', '192.168.1.10', '00:1A:2B:3C:4D:5E', 'Windows 11', 'i7/16G/512G', 'OptiPlex 7010', 'SN-PC-001', 'Dell', '影像科 1 室', '5200.00', '2025-06-01', '2028-06-01', 'TEB-2025-001', '首次入库', 2, '2026-01-02 11:04',
    ]);
    const empty = terminalCsvRow({
      ...DEVICE_ROW,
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
      hostname: '',
      ip_address: '',
      mac_address: '',
      os_name: '',
      spec: '',
      remark: '',
      device_type: 'other',
      status: 'disposed',
    });
    expect(empty).toEqual(['TRM-PC-001', '影像科工作站', 'term_desktop', '其他终端', '', '', '', '已处置', '', '', '', '', '', 'OptiPlex 7010', 'SN-PC-001', 'Dell', '影像科 1 室', '', '', '', '', '', 2, '2026-01-02 11:04']);
  });

  it('toCsv + terminalCsvRow：BOM + CRLF、表头/行始终双引号、公式注入前置单引号、引号转义、换行折叠；文件名前缀 terminals', () => {
    const body = toCsv(TERMINALS_CSV_HEADERS, [
      terminalCsvRow({ ...DEVICE_ROW, name: '=1+1', remark: '@SUM(A1:A2)\n第二行', manufacturer: '厂家"引号"', serial_no: '-2+3', model: '+cmd' }),
    ]);
    expect(body.startsWith('\uFEFF')).toBe(true);
    expect(body.endsWith('\r\n')).toBe(true);
    const lines = body.slice(1).split('\r\n');
    expect(lines).toHaveLength(3); // 表头 + 1 行 + 末尾空串
    expect(lines[0]).toBe(TERMINALS_CSV_HEADERS.map((h) => `"${h}"`).join(','));
    expect(lines[1]).toContain('"\'=1+1"');
    expect(lines[1]).toContain('"\'@SUM(A1:A2) 第二行"');
    expect(lines[1]).toContain('"厂家""引号"""');
    expect(lines[1]).toContain('"\'-2+3"');
    expect(lines[1]).toContain('"\'+cmd"');

    const headers = csvDownloadHeaders(csvFilename('terminals', NOW));
    expect(headers).toEqual({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="terminals-20260102-1104.csv"; filename*=UTF-8\'\'terminals-20260102-1104.csv',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
  });
});
