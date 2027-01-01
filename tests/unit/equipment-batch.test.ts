/**
 * equipment 入库批次纯函数单元测试（P6）：zod 契约（schema-batch）、批量入库文本解析（parseIntakeRows / validateIntakeRows）、
 * 视图模型（toBatchView / batchStatusLabel / batchStatusTone）。不访问 DB / 网络。
 * SSR 页面视图模型（page-model-batch / page-model 批次扩展）见 equipment-batch-page.test.ts。
 */
import { describe, it, expect } from 'vitest';
import {
  INTAKE_MAX_ROWS,
  batchActionFormSchema,
  batchFormSchema,
  batchIdParamSchema,
  batchIntakeFormSchema,
  batchListPageQuerySchema,
  batchListQuerySchema,
  batchViewSchema,
  cancelBatchBodySchema,
  completeBatchBodySchema,
  createBatchBodySchema,
  intakeBatchBodySchema,
  intakeRowSchema,
  parseIntakeRows,
  validateIntakeRows,
} from '../../server/modules/equipment/schema-batch.js';
import {
  batchStatusLabel,
  batchStatusTone,
  toBatchView,
} from '../../server/modules/equipment/view-model.js';
import type { BatchRow } from '../../server/modules/equipment/repository-batch.js';
import type { BatchView } from '../../server/modules/equipment/schema-batch.js';

const NOW = new Date('2026-01-02T03:04:05Z');

const BATCH_ROW: BatchRow = {
  id: 'MEB-ABCDEF1234567890ABCD',
  batch_no: 'MEB-20260102-ABC123',
  supplier_id: 'SUP-ABCDEF123456',
  supplier_name: '某医疗设备公司',
  department_id: 'DEP-ABCDEF123456',
  department_name: '影像科',
  intake_date: '2026-01-02',
  item_count: 2,
  total_amount: '240000.50',
  status: 'draft',
  remark: '首批入库',
  created_by: 'USR-T-ADMIN',
  created_by_name: 'it_admin',
  version: 1,
  created_at: NOW,
  updated_at: NOW,
};

const BATCH: BatchView = toBatchView(BATCH_ROW);

describe('batch schema：批次契约（.strict() 与字段校验）', () => {
  it('新建批次：batchNo 可省略或空串；intakeDate 必填 YYYY-MM-DD；未知字段/坏格式拒绝', () => {
    expect(createBatchBodySchema.parse({ intakeDate: '2026-01-02' })).toMatchObject({ intakeDate: '2026-01-02', remark: '' });
    expect(createBatchBodySchema.parse({ batchNo: '', intakeDate: '2026-01-02' }).batchNo).toBe('');
    expect(createBatchBodySchema.parse({ batchNo: 'MEB-2026-01', intakeDate: '2026-01-02', supplierId: 'SUP-ABCDEF', departmentId: 'DEP-ABCDEF' })).toMatchObject({
      batchNo: 'MEB-2026-01',
      supplierId: 'SUP-ABCDEF',
      departmentId: 'DEP-ABCDEF',
    });
    expect(createBatchBodySchema.safeParse({}).success).toBe(false);
    expect(createBatchBodySchema.safeParse({ intakeDate: '2026/01/02' }).success).toBe(false);
    expect(createBatchBodySchema.safeParse({ intakeDate: '2026-01-02', batchNo: 'bad batch' }).success).toBe(false);
    expect(createBatchBodySchema.safeParse({ intakeDate: '2026-01-02', extra: 1 }).success).toBe(false);
    expect(createBatchBodySchema.safeParse({ intakeDate: '2026-01-02', supplierId: 'DEP-ABCDEF' }).success).toBe(false);
  });

  it('批次列表查询/路径参数：q/status/分页；ID 必须 MEB- 前缀', () => {
    expect(batchListQuerySchema.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(batchListQuerySchema.parse({ q: ' MEB ', status: 'completed', page: '2', pageSize: '10' })).toMatchObject({
      q: 'MEB',
      status: 'completed',
      page: 2,
      pageSize: 10,
    });
    expect(batchListQuerySchema.safeParse({ status: 'draft_x' }).success).toBe(false);
    expect(batchListQuerySchema.safeParse({ pageSize: '101' }).success).toBe(false);
    expect(batchListQuerySchema.safeParse({ foo: 1 }).success).toBe(false);
    expect(batchIdParamSchema.safeParse({ id: 'MEB-ABCDEF123456' }).success).toBe(true);
    expect(batchIdParamSchema.safeParse({ id: 'EQ-ABCDEF123456' }).success).toBe(false);
  });

  it('完成/取消请求体：expectedVersion 必填正整数；comment 可选；未知字段拒绝', () => {
    for (const schema of [completeBatchBodySchema, cancelBatchBodySchema]) {
      expect(schema.parse({ expectedVersion: 1 })).toEqual({ expectedVersion: 1, comment: '' });
      expect(schema.safeParse({ expectedVersion: 0 }).success).toBe(false);
      expect(schema.safeParse({}).success).toBe(false);
      expect(schema.safeParse({ expectedVersion: 1, extra: true }).success).toBe(false);
    }
    expect(completeBatchBodySchema.parse({ expectedVersion: '2', comment: ' 完成 ', _idempotencyKey: 'k1' })).toMatchObject({ expectedVersion: 2, comment: '完成' });
  });

  it('批量入库请求体：rows 至少 1 行最多 200 行；单行必填 assetCode/name/categoryId，其余默认', () => {
    const body = intakeBatchBodySchema.parse({
      expectedVersion: 1,
      rows: [{ assetCode: 'EQ-DR-001', name: ' DR 主机 ', categoryId: 'imaging' }],
    });
    expect(body.rows[0]).toMatchObject({
      assetCode: 'EQ-DR-001',
      name: 'DR 主机',
      categoryId: 'imaging',
      status: 'in_stock',
      model: '',
      serialNo: '',
      manufacturer: '',
      location: '',
      remark: '',
    });
    expect(intakeBatchBodySchema.safeParse({ expectedVersion: 1, rows: [] }).success).toBe(false);
    expect(intakeBatchBodySchema.safeParse({ expectedVersion: 1 }).success).toBe(false);
    expect(intakeBatchBodySchema.safeParse({ expectedVersion: 1, rows: [{ assetCode: 'EQ-DR-001', name: 'DR', categoryId: 'Bad' }] }).success).toBe(false);
    expect(intakeBatchBodySchema.safeParse({ expectedVersion: 1, rows: [{ assetCode: 'EQ-DR-001', name: 'DR', categoryId: 'imaging', x: 1 }] }).success).toBe(false);
    const many = Array.from({ length: 201 }, (_, i) => ({ assetCode: `EQ-${i}`, name: 'DR', categoryId: 'imaging' }));
    expect(intakeBatchBodySchema.safeParse({ expectedVersion: 1, rows: many }).success).toBe(false);
    expect(intakeRowSchema.safeParse({ assetCode: 'EQ-DR-001', name: 'DR', categoryId: 'imaging', purchaseAmount: '1.234' }).success).toBe(false);
  });

  it('批次视图 schema：toBatchView 输出可被校验', () => {
    expect(batchViewSchema.safeParse(BATCH).success).toBe(true);
    expect(BATCH).toMatchObject({ batchNo: 'MEB-20260102-ABC123', status: 'draft', statusLabel: '草稿', totalAmount: '240000.50' });
  });

  it('SSR 页面查询/表单 schema：空串丢弃与默认值、未知字段拒绝', () => {
    expect(batchListPageQuerySchema.parse({ q: '', status: '', page: '' })).toEqual({ page: 1, pageSize: 20 });
    expect(batchListPageQuerySchema.parse({ status: 'draft', page: '2' })).toEqual({ status: 'draft', page: 2, pageSize: 20 });
    expect(batchListPageQuerySchema.safeParse({ status: 'nope' }).success).toBe(false);
    expect(batchFormSchema.parse({ intakeDate: '2026-01-02' })).toMatchObject({
      batchNo: '',
      intakeDate: '2026-01-02',
      supplierId: '',
      departmentId: '',
      remark: '',
      rowsText: '',
    });
    expect(batchFormSchema.safeParse({ intakeDate: '2026-01-02', foo: 1 }).success).toBe(false);
    expect(batchActionFormSchema.parse({ expectedVersion: '3' })).toEqual({ expectedVersion: 3, comment: '' });
    expect(batchActionFormSchema.safeParse({}).success).toBe(false);
    expect(batchIntakeFormSchema.parse({ rowsText: 'EQ-1, DR, imaging', expectedVersion: 2 })).toMatchObject({ expectedVersion: 2 });
    expect(batchIntakeFormSchema.safeParse({ rowsText: 'x' }).success).toBe(false);
  });
});

describe('parseIntakeRows / validateIntakeRows：批量入库文本解析', () => {
  it('逐行解析（英文/中文逗号、空行忽略、可选列按位置映射）', () => {
    const text = [
      'EQ-DR-101, DR 主机, imaging, X-100, 120000.50, SN-1, 2025-06-01, 2027-06-01, 影像科 1 室, 备注一',
      '',
      '  EQ-CT-102，CT 主机，imaging，CT-200，   ',
      'EQ-LAB-103, 生化仪, lab',
    ].join('\r\n');
    const res = parseIntakeRows(text);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.rows).toHaveLength(3);
    expect(res.rows[0]).toMatchObject({
      assetCode: 'EQ-DR-101',
      name: 'DR 主机',
      categoryId: 'imaging',
      model: 'X-100',
      purchaseAmount: '120000.50',
      serialNo: 'SN-1',
      purchasedAt: '2025-06-01',
      warrantyUntil: '2027-06-01',
      location: '影像科 1 室',
      remark: '备注一',
      status: 'in_stock',
    });
    expect(res.rows[1]).toMatchObject({ assetCode: 'EQ-CT-102', name: 'CT 主机', model: 'CT-200', purchaseAmount: '', serialNo: '' });
    expect(res.rows[2]).toMatchObject({ assetCode: 'EQ-LAB-103', name: '生化仪', categoryId: 'lab', model: '', purchaseAmount: '' });
  });

  it('空文本与空白行：返回 rows 错误（line=0）', () => {
    const res = parseIntakeRows('  \n\n  ');
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.errors[0]).toMatchObject({ line: 0, field: 'rows' });
  });

  it('任一行失败返回逐行错误（含行号/字段），不返回 rows', () => {
    const res = parseIntakeRows(
      ['EQ-DR-201, DR 主机, imaging', 'EQ-CT-202, , imaging', 'x, CT, Bad', 'EQ-MR-203, MR, imaging, M-1, 1.234'].join('\n'),
    );
    expect(res.ok).toBe(false);
    if (res.ok) return;
    const fields = res.errors.map((e) => `${e.line}:${e.field}`);
    expect(fields).toContain('2:name');
    expect(fields).toContain('3:assetCode');
    expect(fields).toContain('3:categoryId');
    expect(fields).toContain('4:purchaseAmount');
    expect(res).not.toHaveProperty('rows');
  });

  it('列数超过上限（10 列）与超过最大行数（200 行）被拒绝', () => {
    const tooManyCols = parseIntakeRows('EQ-1, DR, imaging, M, 10, SN, 2025-01-01, 2026-01-01, 位置, 备注, 多一列');
    expect(tooManyCols.ok).toBe(false);
    if (!tooManyCols.ok) expect(tooManyCols.errors[0]).toMatchObject({ line: 1, field: 'line' });

    const lines = Array.from({ length: INTAKE_MAX_ROWS + 1 }, (_, i) => `EQ-${1000 + i}, 设备${i}, imaging`);
    const tooMany = parseIntakeRows(lines.join('\n'));
    expect(tooMany.ok).toBe(false);
    if (!tooMany.ok) expect(tooMany.errors[0]).toMatchObject({ line: INTAKE_MAX_ROWS + 1, field: 'rows' });
  });

  it('validateIntakeRows：API rows 数组逐行校验返回 {line, field}', () => {
    expect(validateIntakeRows([{ assetCode: 'EQ-DR-301', name: 'DR', categoryId: 'imaging' }])).toEqual([]);
    const errs = validateIntakeRows([
      { assetCode: 'EQ-DR-301', name: 'DR', categoryId: 'imaging' },
      { assetCode: 'EQ-DR-302', name: '', categoryId: 'imaging' },
      { assetCode: 'EQ-DR-303', name: 'CT', categoryId: 'imaging', purchaseAmount: '1.234' },
    ]);
    expect(errs.map((e) => `${e.line}:${e.field}`)).toEqual(['2:name', '3:purchaseAmount']);
  });
});

describe('batch view-model：状态文案/色调与行 → 视图', () => {
  it('batchStatusLabel / batchStatusTone', () => {
    expect(batchStatusLabel('draft')).toBe('草稿');
    expect(batchStatusLabel('completed')).toBe('已完成');
    expect(batchStatusLabel('cancelled')).toBe('已取消');
    expect(batchStatusLabel('x')).toBe('x');
    expect(batchStatusTone('draft')).toBe('info');
    expect(batchStatusTone('completed')).toBe('ok');
    expect(batchStatusTone('cancelled')).toBe('muted');
  });

  it('toBatchView：camelCase 输出、日期/金额字符串、供应商/科室/创建人名称可空', () => {
    const v = toBatchView(BATCH_ROW);
    expect(v).toMatchObject({
      id: BATCH_ROW.id,
      batchNo: 'MEB-20260102-ABC123',
      intakeDate: '2026-01-02',
      supplierId: 'SUP-ABCDEF123456',
      supplierName: '某医疗设备公司',
      departmentName: '影像科',
      itemCount: 2,
      totalAmount: '240000.50',
      status: 'draft',
      statusLabel: '草稿',
      createdBy: 'USR-T-ADMIN',
      createdByName: 'it_admin',
      version: 1,
      createdAt: '2026-01-02 11:04',
    });
    const empty = toBatchView({
      ...BATCH_ROW,
      supplier_id: null,
      supplier_name: undefined,
      department_id: null,
      department_name: undefined,
      created_by_name: undefined,
    });
    expect(empty).toMatchObject({ supplierId: null, supplierName: null, departmentId: null, departmentName: null, createdByName: '' });
    expect(toBatchView({ ...BATCH_ROW, intake_date: '2026-02-03' }).intakeDate).toBe('2026-02-03');
  });
});

