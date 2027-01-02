import { describe, it, expect } from 'vitest';
import {
  LABEL_PAYLOAD_MAX_BYTES,
  LABEL_PRINT_HINT,
  LABEL_QR_ECC,
  LABEL_TITLE,
  buildEquipmentLabelVm,
  buildLabelPayload,
} from '../../server/modules/equipment/page-model-label.js';
import { buildExportHref, buildEquipmentDetailVm, toEquipmentRowVm } from '../../server/modules/equipment/page-model.js';
import { EQUIPMENT_CSV_HEADERS, equipmentCsvRow, exportEquipmentQuerySchema } from '../../server/modules/equipment/schema-export.js';
import { EXPORT_ROW_LIMIT } from '../../server/modules/equipment/repository-export.js';
import { toEquipmentView } from '../../server/modules/equipment/view-model.js';
import { dataCapacityBytes } from '../../server/shared/qr-ecc.js';
import { encodeQr, qrToSvg, utf8Bytes } from '../../server/shared/qr.js';
import { csvDownloadHeaders, csvFilename, toCsv } from '../../server/shared/csv.js';
import type { EquipmentRow } from '../../server/modules/equipment/repository.js';

const NOW = new Date('2026-01-02T03:04:00Z');

const ROW: EquipmentRow = {
  id: 'EQ-ABCDEF12345678901234',
  asset_code: 'EQ-DR-001',
  name: 'DR 主机',
  category_id: 'imaging',
  category_name: '影像设备',
  department_id: 'DEP-ABCDEF123456',
  department_name: '影像科',
  supplier_id: 'SUP-ABCDEF123456',
  supplier_name: '某医疗设备公司',
  responsible_staff_id: 'STF-ABCDEF123456',
  responsible_staff_name: '李四',
  model: 'X-100',
  serial_no: 'SN-001',
  manufacturer: '某厂家',
  status: 'in_use',
  location: '影像科 1 室',
  purchase_amount: '120000.00',
  purchased_at: new Date('2025-06-01T00:00:00Z'),
  warranty_until: new Date('2027-06-01T00:00:00Z'),
  intake_batch_id: 'MEB-ABCDEF123456',
  intake_batch_no: 'MEB-20260102-ABC123',
  remark: '首次入库',
  version: 3,
  created_at: new Date('2026-01-02T02:00:00Z'),
  updated_at: new Date('2026-01-02T03:00:00Z'),
};

describe('equipment 标牌载荷与 VM（P7-E 纯函数）', () => {
  it('载荷格式 ID:<id>|SN:<serialNo>|DEPT:<departmentName>；空序列号/科室用 - 占位', () => {
    expect(buildLabelPayload(toEquipmentView(ROW))).toBe('ID:EQ-ABCDEF12345678901234|SN:SN-001|DEPT:影像科');
    const empty = toEquipmentView({ ...ROW, serial_no: '', department_name: null });
    expect(buildLabelPayload(empty)).toBe('ID:EQ-ABCDEF12345678901234|SN:-|DEPT:-');
  });

  it('容量上限 = dataCapacityBytes(10, M) = 213 字节；超限回退短载荷 ID:<id>', () => {
    expect(LABEL_QR_ECC).toBe('M');
    expect(LABEL_PAYLOAD_MAX_BYTES).toBe(213);
    expect(dataCapacityBytes(10, 'M')).toBe(213);
    const base = toEquipmentView(ROW);
    // 刚好 213 字节：保留完整载荷（中文每字 3 字节）
    const prefixBytes = utf8Bytes(`ID:${base.id}|SN:|DEPT:`).length;
    const serial = 'S'.repeat(40);
    const dept = '科'.repeat(Math.floor((LABEL_PAYLOAD_MAX_BYTES - prefixBytes - serial.length) / 3));
    const exact = buildLabelPayload({ ...base, serialNo: serial, departmentName: dept });
    expect(utf8Bytes(exact).length).toBeLessThanOrEqual(213);
    expect(exact.startsWith(`ID:${base.id}|SN:${serial}|DEPT:`)).toBe(true);
    // 再 +1 个汉字（3 字节）超限 → 回退 ID:<id>
    const over = buildLabelPayload({ ...base, serialNo: serial, departmentName: `${dept}科` });
    expect(utf8Bytes(`ID:${base.id}|SN:${serial}|DEPT:${dept}科`).length).toBeGreaterThan(213);
    expect(over).toBe(`ID:${base.id}`);
    // 极端长序列号 + 长科室名回退
    expect(buildLabelPayload({ ...base, serialNo: 'S'.repeat(500), departmentName: '超长科室'.repeat(50) })).toBe(`ID:${base.id}`);
    // 回退载荷可被 M 级编码（v10 以内）
    expect(() => encodeQr(`ID:${base.id}`, { ecc: 'M' })).not.toThrow();
  });

  it('buildEquipmentLabelVm：字段齐全、backHref 指向详情、printedAtLabel 为 Asia/Shanghai 时间', () => {
    const equipment = toEquipmentView(ROW);
    const payload = buildLabelPayload(equipment);
    const svg = qrToSvg(payload, { ecc: 'M', margin: 4, title: '设备二维码' });
    const vm = buildEquipmentLabelVm(equipment, svg, payload, `/equipment/${equipment.id}`, NOW);
    expect(vm).toMatchObject({
      equipment,
      qrSvg: svg,
      payload,
      labelTitle: LABEL_TITLE,
      backHref: '/equipment/EQ-ABCDEF12345678901234',
      printHint: LABEL_PRINT_HINT,
      printedAtLabel: '2026-01-02 11:04',
    });
    expect(LABEL_TITLE).toBe('医疗设备资产标牌');
    // 不传 now 时也能生成非空时间文案
    expect(buildEquipmentLabelVm(equipment, svg, payload, vm.backHref).printedAtLabel).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  });

  it('qrToSvg：含 <svg/<path/viewBox，无内联 style/脚本/事件属性；payload 正确编码', () => {
    const payload = buildLabelPayload(toEquipmentView(ROW));
    const svg = qrToSvg(payload, { ecc: 'M', margin: 4, title: '设备二维码' });
    expect(svg).toContain('<svg');
    expect(svg).toContain('<path');
    expect(svg).toContain('viewBox="0 0 ');
    expect(svg).toContain('<title>设备二维码</title>');
    expect(svg).toContain('role="img"');
    expect(svg).not.toMatch(/\sstyle\s*=/i);
    expect(svg).not.toMatch(/<script/i);
    expect(svg).not.toMatch(/\son[a-z]+\s*=/i);
    // 同一载荷编码结果确定；矩阵版本 ≤ 10
    expect(encodeQr(payload, { ecc: 'M' }).version).toBeLessThanOrEqual(10);
    expect(qrToSvg(payload, { ecc: 'M', margin: 4, title: '设备二维码' })).toBe(svg);
  });

  it('buildEquipmentDetailVm 含 labelHref（与 canWrite 无关）', () => {
    const equipment = toEquipmentView(ROW);
    expect(buildEquipmentDetailVm(equipment, [], false, '').labelHref).toBe(`/equipment/${equipment.id}/label`);
    expect(buildEquipmentDetailVm(equipment, [], true, '').labelHref).toBe(`/equipment/${equipment.id}/label`);
  });
});

describe('equipment CSV 导出契约与映射（P7-E 纯函数）', () => {
  it('exportEquipmentQuerySchema：同列表筛选字段、无 page/pageSize、.strict() 拒绝未知字段与非法值', () => {
    expect(exportEquipmentQuerySchema.parse({ q: 'DR', categoryId: 'imaging', status: 'in_use' })).toEqual({ q: 'DR', categoryId: 'imaging', status: 'in_use' });
    expect(exportEquipmentQuerySchema.parse({})).toEqual({});
    expect(exportEquipmentQuerySchema.parse({ intakeBatchId: 'MEB-ABCDEF123456', departmentId: 'DEP-ABCDEF123456' })).toEqual({ intakeBatchId: 'MEB-ABCDEF123456', departmentId: 'DEP-ABCDEF123456' });
    expect(exportEquipmentQuerySchema.safeParse({ page: '1' }).success).toBe(false);
    expect(exportEquipmentQuerySchema.safeParse({ pageSize: '20' }).success).toBe(false);
    expect(exportEquipmentQuerySchema.safeParse({ status: 'lost' }).success).toBe(false);
    expect(exportEquipmentQuerySchema.safeParse({ categoryId: 'BAD ID' }).success).toBe(false);
    expect(exportEquipmentQuerySchema.safeParse({ unknown: 'x' }).success).toBe(false);
  });

  it('18 列顺序与表头固定；equipmentCsvRow 空值输出空串、日期 YYYY-MM-DD、金额原样', () => {
    expect(EQUIPMENT_CSV_HEADERS).toEqual([
      '资产编码', '设备名称', '设备分类', '设备状态', '使用科室', '供应商', '责任人', '规格型号', '序列号', '生产厂家', '存放位置', '采购金额', '采购日期', '保修截止', '入库批次号', '备注', '创建时间', '更新时间',
    ]);
    expect(EQUIPMENT_CSV_HEADERS).toHaveLength(18);
    const row = equipmentCsvRow(toEquipmentView(ROW));
    expect(row).toHaveLength(18);
    expect(row).toEqual([
      'EQ-DR-001', 'DR 主机', '影像设备', '在用', '影像科', '某医疗设备公司', '李四', 'X-100', 'SN-001', '某厂家', '影像科 1 室', '120000.00', '2025-06-01', '2027-06-01', 'MEB-20260102-ABC123', '首次入库', '2026-01-02 10:00', '2026-01-02 11:00',
    ]);
    const empty = equipmentCsvRow(toEquipmentView({ ...ROW, department_name: null, supplier_name: null, responsible_staff_name: null, purchase_amount: null, purchased_at: null, warranty_until: null, intake_batch_id: null, intake_batch_no: null, remark: '' }));
    expect(empty).toHaveLength(18);
    expect(empty.slice(4, 7)).toEqual(['', '', '']);
    expect(empty.slice(11, 16)).toEqual(['', '', '', '', '']);
  });

  it('toCsv：BOM + CRLF + 始终双引号；公式注入 =1+1 → \'=1+1', () => {
    const csv = toCsv(EQUIPMENT_CSV_HEADERS, [equipmentCsvRow(toEquipmentView({ ...ROW, remark: '=1+1' }))]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('\r\n');
    expect(csv.endsWith('\r\n')).toBe(true);
    expect(csv).not.toContain('"=1+1"');
    expect(csv).toContain(`"'=1+1"`);
    expect(csv.split('\r\n').filter((l) => l !== '')).toHaveLength(2);
  });

  it('csvFilename / csvDownloadHeaders：文件名带时间戳；头含 UTF-8 附件名 + no-store + nosniff', () => {
    expect(csvFilename('medical-equipment', NOW)).toBe('medical-equipment-20260102-1104.csv');
    const h = csvDownloadHeaders('medical-equipment-20260102-1104.csv');
    expect(h).toMatchObject({
      'Content-Type': 'text/csv; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    expect(h['Content-Disposition']).toContain('attachment; filename="medical-equipment-20260102-1104.csv"');
    expect(h['Content-Disposition']).toContain("filename*=UTF-8''");
  });

  it('buildExportHref：保留筛选、不带 page/pageSize；空筛选返回裸路径', () => {
    expect(buildExportHref({})).toBe('/api/v2/equipment/export');
    expect(buildExportHref({ q: '', status: undefined })).toBe('/api/v2/equipment/export');
    expect(buildExportHref({ q: 'DR', categoryId: 'imaging', departmentId: 'DEP-ABCDEF', status: 'in_use', intakeBatchId: 'MEB-ABCDEF' })).toBe(
      '/api/v2/equipment/export?q=DR&categoryId=imaging&departmentId=DEP-ABCDEF&status=in_use&intakeBatchId=MEB-ABCDEF',
    );
    expect(buildExportHref({ status: 'in_stock' })).not.toContain('page');
  });

  it('导出上限常量为 10000；toEquipmentRowVm 既有字段不受影响', () => {
    expect(EXPORT_ROW_LIMIT).toBe(10000);
    expect(toEquipmentRowVm(toEquipmentView(ROW))).toMatchObject({ detailHref: `/equipment/${ROW.id}`, editHref: `/equipment/${ROW.id}/edit` });
  });
});
