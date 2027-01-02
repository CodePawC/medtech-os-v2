/**
 * non-medical-equipment zod 契约单元测试：API 请求 schema 的 .strict() / 默认值 / 非法值拒绝，
 * SSR 表单 schema 空串归一、视图 schema 输出形状校验。不访问 DB / 网络。
 */
import { describe, it, expect } from 'vitest';
import {
  batchActionBodySchema,
  batchIdParamSchema,
  changeDecisionBodySchema,
  changeIdParamSchema,
  createBatchBodySchema,
  createChangeBodySchema,
  createEquipmentBodySchema,
  createInventoryBodySchema,
  equipmentIdParamSchema,
  equipmentStatusBodySchema,
  inventoryActionBodySchema,
  inventoryIdParamSchema,
  inventoryItemParamSchema,
  inventoryItemUpdateBodySchema,
  listBatchesQuerySchema,
  listChangesQuerySchema,
  listEquipmentQuerySchema,
  listInventoriesQuerySchema,
  updateEquipmentBodySchema,
} from '../../server/modules/non-medical-equipment/schema.js';
import {
  batchListPageQuerySchema,
  batchFormSchema,
  batchIntakeFormSchema,
  equipmentFormSchema,
  equipmentListPageQuerySchema,
  equipmentStatusFormSchema,
  inventoryItemFormSchema,
  inventoryListPageQuerySchema,
  inventoryFormSchema,
} from '../../server/modules/non-medical-equipment/schema-forms.js';
import {
  INTAKE_MAX_ROWS,
  intakeBatchBodySchema,
  intakeRowSchema,
  parseIntakeRows,
  validateIntakeRows,
} from '../../server/modules/non-medical-equipment/schema-intake.js';
import {
  batchResponseSchema,
  batchViewSchema,
  changeResponseSchema,
  changeViewSchema,
  equipmentHistoryItemSchema,
  equipmentHistoryResponseSchema,
  equipmentListResponseSchema,
  equipmentResponseSchema,
  equipmentViewSchema,
  inventoryDetailResponseSchema,
  inventoryItemResponseSchema,
  inventoryItemViewSchema,
  inventoryListResponseSchema,
  inventoryResponseSchema,
  inventoryViewSchema,
} from '../../server/modules/non-medical-equipment/schema-views.js';
import {
  toBatchView,
  toChangeView,
  toEquipmentView,
  toHistoryView,
  toInventoryItemView,
  toInventoryView,
} from '../../server/modules/non-medical-equipment/view-model.js';
import {
  assertStatusTransition,
} from '../../server/modules/non-medical-equipment/commands-equipment.js';
import { AppError, ERROR_CODES } from '../../server/shared/errors.js';
import {
  BATCH,
  BATCH_ROW,
  CHANGE_ROW,
  DEP,
  EQ,
  EQ_ROW,
  HISTORY_ROW,
  INV_ROW,
  ITEM_ROW,
  STF,
  SUP,
} from './non-medical-fixtures.js';
describe('non-medical-equipment schema：.strict() 与字段校验', () => {
  it('创建设备：合法载荷通过并补默认值；未知字段/格式非法被拒绝；采购/保修日期可选', () => {
    const ok = createEquipmentBodySchema.parse({ assetCode: 'NME-HVAC-001', name: ' 中央空调主机 ', categoryId: 'nm_hvac' });
    expect(ok).toMatchObject({
      assetCode: 'NME-HVAC-001',
      name: '中央空调主机',
      categoryId: 'nm_hvac',
      status: 'in_stock',
      model: '',
      remark: '',
      departmentId: null,
      supplierId: null,
      responsibleStaffId: null,
      purchaseAmount: null,
      purchasedAt: null,
      warrantyUntil: null,
      intakeBatchId: null,
    });
    expect(createEquipmentBodySchema.safeParse({ assetCode: 'NME-HVAC-001', name: '空调', categoryId: 'nm_hvac', extra: 1 }).success).toBe(false);
    expect(createEquipmentBodySchema.safeParse({ assetCode: 'x', name: '空调', categoryId: 'nm_hvac' }).success).toBe(false);
    expect(createEquipmentBodySchema.safeParse({ assetCode: 'NME HVAC', name: '空调', categoryId: 'nm_hvac' }).success).toBe(false);
    expect(createEquipmentBodySchema.safeParse({ assetCode: 'NME-HVAC-001', name: '空调', categoryId: 'Bad' }).success).toBe(false);
    expect(createEquipmentBodySchema.safeParse({ assetCode: 'NME-HVAC-001', name: '空调', categoryId: 'nm_hvac', purchaseAmount: '1.234' }).success).toBe(false);
    expect(createEquipmentBodySchema.safeParse({ assetCode: 'NME-HVAC-001', name: '空调', categoryId: 'nm_hvac', purchasedAt: '2025/01/01' }).success).toBe(false);
    expect(createEquipmentBodySchema.safeParse({ assetCode: 'NME-HVAC-001', name: '空调', categoryId: 'nm_hvac', status: 'lost' }).success).toBe(false);
    expect(createEquipmentBodySchema.safeParse({ assetCode: 'NME-HVAC-001', name: '空调', categoryId: 'nm_hvac', departmentId: 'DEP-1' }).success).toBe(false);
    expect(
      createEquipmentBodySchema.parse({
        assetCode: 'NME-HVAC-001',
        name: '空调',
        categoryId: 'nm_hvac',
        departmentId: DEP,
        supplierId: SUP,
        responsibleStaffId: STF,
        intakeBatchId: BATCH,
        purchaseAmount: '56000.50',
        purchasedAt: '2025-06-01',
        warrantyUntil: '2027-06-01',
      }),
    ).toMatchObject({ departmentId: DEP, supplierId: SUP, responsibleStaffId: STF, intakeBatchId: BATCH, purchaseAmount: '56000.50', purchasedAt: '2025-06-01', warrantyUntil: '2027-06-01' });
    expect(createEquipmentBodySchema.parse({ assetCode: 'NME-HVAC-001', name: '空调', categoryId: 'nm_hvac', departmentId: '', intakeBatchId: null })).toMatchObject({ departmentId: null, intakeBatchId: null });
  });

  it('更新/状态变更：expectedVersion 必填正整数；comment 可选；未知字段拒绝', () => {
    expect(updateEquipmentBodySchema.safeParse({ name: '空调', categoryId: 'nm_hvac' }).success).toBe(false);
    expect(updateEquipmentBodySchema.safeParse({ expectedVersion: 0, name: '空调', categoryId: 'nm_hvac' }).success).toBe(false);
    expect(updateEquipmentBodySchema.parse({ expectedVersion: 3, name: '空调', categoryId: 'nm_hvac', status: 'under_repair' })).toMatchObject({ expectedVersion: 3, status: 'under_repair', comment: '' });
    expect(updateEquipmentBodySchema.safeParse({ expectedVersion: 3, name: '空调', categoryId: 'nm_hvac', x: 1 }).success).toBe(false);
    expect(updateEquipmentBodySchema.parse({ expectedVersion: '3', name: '空调', categoryId: 'nm_hvac' }).expectedVersion).toBe(3);
    expect(equipmentStatusBodySchema.safeParse({ status: 'in_use' }).success).toBe(false);
    expect(equipmentStatusBodySchema.parse({ status: 'in_use', expectedVersion: 2 })).toMatchObject({ status: 'in_use', expectedVersion: 2, comment: '' });
    expect(equipmentStatusBodySchema.safeParse({ status: 'lost', expectedVersion: 2 }).success).toBe(false);
  });

  it('设备列表查询：q/categoryId/departmentId/status + 分页；空串 ID 归一 undefined；未知参数拒绝', () => {
    expect(listEquipmentQuerySchema.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(
      listEquipmentQuerySchema.parse({ q: '空调', categoryId: 'nm_hvac', departmentId: DEP, status: 'in_use', page: '2', pageSize: '10' }),
    ).toMatchObject({ q: '空调', categoryId: 'nm_hvac', departmentId: DEP, status: 'in_use', page: 2, pageSize: 10 });
    expect(listEquipmentQuerySchema.parse({ departmentId: '' }).departmentId).toBeUndefined();
    expect(listEquipmentQuerySchema.safeParse({ status: 'lost' }).success).toBe(false);
    expect(listEquipmentQuerySchema.safeParse({ pageSize: '101' }).success).toBe(false);
    expect(listEquipmentQuerySchema.safeParse({ foo: 'bar' }).success).toBe(false);
  });

  it('批次契约：创建/动作/列表/路径参数', () => {
    const ok = createBatchBodySchema.parse({ batchNo: ' NEB-2027-001 ', intakeDate: '2027-01-05' });
    expect(ok).toMatchObject({ batchNo: 'NEB-2027-001', intakeDate: '2027-01-05', remark: '', supplierId: null, departmentId: null });
    expect(createBatchBodySchema.safeParse({ batchNo: '', intakeDate: '2027-01-05' }).success).toBe(false);
    expect(createBatchBodySchema.safeParse({ batchNo: 'B1', intakeDate: '2027-02-30' }).success).toBe(false);
    expect(createBatchBodySchema.safeParse({ batchNo: 'B1', intakeDate: '2027-01-05', extra: 1 }).success).toBe(false);
    expect(batchActionBodySchema.parse({ expectedVersion: '1' })).toMatchObject({ expectedVersion: 1, comment: '' });
    expect(batchActionBodySchema.safeParse({ expectedVersion: 0 }).success).toBe(false);
    expect(listBatchesQuerySchema.parse({ status: 'draft', supplierId: SUP, departmentId: DEP })).toMatchObject({ status: 'draft', supplierId: SUP, departmentId: DEP, page: 1, pageSize: 20 });
    expect(listBatchesQuerySchema.safeParse({ status: 'done' }).success).toBe(false);
    expect(batchIdParamSchema.safeParse({ id: BATCH }).success).toBe(true);
    expect(batchIdParamSchema.safeParse({ id: EQ }).success).toBe(false);
  });

  it('变动单契约：创建（transfer/assign 前置由命令校验）/决策/列表/路径参数', () => {
    const ok = createChangeBodySchema.parse({ equipmentId: EQ, changeType: 'repair', reason: ' 故障送修 ' });
    expect(ok).toMatchObject({ equipmentId: EQ, changeType: 'repair', reason: '故障送修', toDepartmentId: null, toStaffId: null });
    expect(createChangeBodySchema.safeParse({ equipmentId: EQ, changeType: 'move', reason: 'x' }).success).toBe(false);
    expect(createChangeBodySchema.safeParse({ equipmentId: EQ, changeType: 'repair', reason: '' }).success).toBe(false);
    expect(createChangeBodySchema.safeParse({ equipmentId: 'NEB-ABCDEF123456', changeType: 'repair', reason: 'x' }).success).toBe(false);
    expect(createChangeBodySchema.parse({ equipmentId: EQ, changeType: 'transfer', toDepartmentId: DEP, reason: '调拨' }).toDepartmentId).toBe(DEP);
    expect(changeDecisionBodySchema.parse({ expectedVersion: 1 })).toMatchObject({ expectedVersion: 1, decisionComment: '' });
    expect(changeDecisionBodySchema.safeParse({ expectedVersion: 1, decisionComment: 'x'.repeat(1001) }).success).toBe(false);
    expect(listChangesQuerySchema.parse({ equipmentId: EQ, changeType: 'transfer', status: 'pending' })).toMatchObject({ equipmentId: EQ, changeType: 'transfer', status: 'pending', page: 1 });
    expect(listChangesQuerySchema.safeParse({ status: 'done' }).success).toBe(false);
    expect(changeIdParamSchema.safeParse({ id: 'NEC-ABCDEF123456' }).success).toBe(true);
    expect(changeIdParamSchema.safeParse({ id: EQ }).success).toBe(false);
  });

  it('盘点契约：创建/动作/明细登记/列表/路径参数（itemId 强制为正整数）', () => {
    expect(createInventoryBodySchema.parse({ title: ' 一季度盘点 ', remark: '备注' })).toMatchObject({ title: '一季度盘点', remark: '备注', departmentId: null });
    expect(createInventoryBodySchema.safeParse({ title: '' }).success).toBe(false);
    expect(createInventoryBodySchema.safeParse({ title: '盘点', foo: 1 }).success).toBe(false);
    expect(inventoryActionBodySchema.parse({ expectedVersion: 1 })).toMatchObject({ expectedVersion: 1, comment: '' });
    expect(inventoryItemUpdateBodySchema.parse({ result: 'matched' })).toMatchObject({ result: 'matched', actualLocation: '', remark: '' });
    expect(inventoryItemUpdateBodySchema.safeParse({ result: 'ok' }).success).toBe(false);
    expect(inventoryItemUpdateBodySchema.safeParse({ result: 'matched', extra: 1 }).success).toBe(false);
    expect(listInventoriesQuerySchema.parse({ status: 'in_progress', departmentId: DEP })).toMatchObject({ status: 'in_progress', departmentId: DEP, page: 1, pageSize: 20 });
    expect(listInventoriesQuerySchema.safeParse({ status: 'done' }).success).toBe(false);
    expect(inventoryIdParamSchema.safeParse({ id: 'NEI-ABCDEF123456' }).success).toBe(true);
    expect(inventoryIdParamSchema.safeParse({ id: 'NEB-ABCDEF123456' }).success).toBe(false);
    expect(inventoryItemParamSchema.parse({ id: 'NEI-ABCDEF123456', itemId: '7' })).toEqual({ id: 'NEI-ABCDEF123456', itemId: 7 });
    expect(inventoryItemParamSchema.safeParse({ id: 'NEI-ABCDEF123456', itemId: 0 }).success).toBe(false);
    expect(equipmentIdParamSchema.safeParse({ id: EQ }).success).toBe(true);
    expect(equipmentIdParamSchema.safeParse({ id: 'EQ-ABCDEF123456' }).success).toBe(false);
  });

  it('SSR 表单 schema：空串默认值、expectedVersion 可空、未知字段拒绝、列表查询空串归一', () => {
    const parsed = equipmentFormSchema.parse({
      assetCode: 'NME-HVAC-002',
      name: '配电柜',
      categoryId: 'nm_power',
      departmentId: '',
      supplierId: '',
      responsibleStaffId: '',
      purchaseAmount: '',
      purchasedAt: '',
      warrantyUntil: '',
      intakeBatchId: '',
      _idempotencyKey: 'ssr-1',
    });
    expect(parsed).toMatchObject({
      assetCode: 'NME-HVAC-002',
      departmentId: '',
      purchaseAmount: '',
      purchasedAt: '',
      status: 'in_stock',
      _idempotencyKey: 'ssr-1',
    });
    expect(parsed.expectedVersion).toBeUndefined();
    expect(equipmentFormSchema.safeParse({ assetCode: 'NME-HVAC-002', name: '配电柜', categoryId: 'nm_power', purchaseAmount: '1.234' }).success).toBe(false);
    expect(equipmentFormSchema.safeParse({ assetCode: 'NME-HVAC-002', name: '配电柜', categoryId: 'nm_power', foo: 1 }).success).toBe(false);
    expect(equipmentFormSchema.parse({ assetCode: 'NME-HVAC-002', name: '配电柜', categoryId: 'nm_power', _idempotencyKey: '' })._idempotencyKey).toBeUndefined();

    expect(equipmentStatusFormSchema.parse({ status: 'in_use', expectedVersion: '2', comment: '' })).toMatchObject({ status: 'in_use', expectedVersion: 2, comment: '' });
    expect(equipmentStatusFormSchema.safeParse({ status: 'in_use' }).success).toBe(false);

    expect(batchFormSchema.parse({ batchNo: 'NEB-2027-001', supplierId: '', departmentId: '', intakeDate: '2027-01-05', _idempotencyKey: 'k' })).toMatchObject({ supplierId: '', departmentId: '', _idempotencyKey: 'k' });
    expect(batchFormSchema.safeParse({ batchNo: 'NEB-2027-001', intakeDate: 'bad' }).success).toBe(false);

    expect(inventoryFormSchema.parse({ title: '盘点一', departmentId: '', remark: '' })).toMatchObject({ title: '盘点一', departmentId: '', remark: '' });
    expect(inventoryItemFormSchema.parse({ result: 'pending', actualLocation: '', remark: '' })).toMatchObject({ result: 'pending', actualLocation: '', remark: '' });
    expect(inventoryItemFormSchema.safeParse({ result: 'x' }).success).toBe(false);

    expect(equipmentListPageQuerySchema.parse({ q: '', page: '', status: '' })).toEqual({ page: 1, pageSize: 20 });
    expect(equipmentListPageQuerySchema.parse({ status: 'in_use', q: '空调' })).toEqual({ status: 'in_use', q: '空调', page: 1, pageSize: 20 });
    expect(equipmentListPageQuerySchema.safeParse({ status: 'lost' }).success).toBe(false);
    expect(batchListPageQuerySchema.parse({ status: '', supplierId: '' })).toEqual({ page: 1, pageSize: 20 });
    expect(inventoryListPageQuerySchema.parse({ departmentId: '', status: 'draft' })).toEqual({ status: 'draft', page: 1, pageSize: 20 });
    expect(batchIntakeFormSchema.parse({ rowsText: 'NME-HVAC-001, 空调, nm_hvac', expectedVersion: '2', _idempotencyKey: 'k' })).toEqual({
      rowsText: 'NME-HVAC-001, 空调, nm_hvac',
      expectedVersion: 2,
      _idempotencyKey: 'k',
    });
    expect(batchIntakeFormSchema.parse({ rowsText: 'x', expectedVersion: '1' }).rowsText).toBe('x');
    expect(batchIntakeFormSchema.parse({ rowsText: 'x', expectedVersion: '1' })._idempotencyKey).toBeUndefined();
    expect(batchIntakeFormSchema.safeParse({ rowsText: 'x' }).success).toBe(false);
    expect(batchIntakeFormSchema.safeParse({ rowsText: 'x', expectedVersion: '0' }).success).toBe(false);
    expect(batchIntakeFormSchema.safeParse({ rowsText: 'x', expectedVersion: '1', extra: 1 }).success).toBe(false);
  });

  it('批量入库契约：单行默认值/.strict()/未知字段拒绝；rows 1–200、expectedVersion 必填；文本解析与逐行校验', () => {
    const row = intakeRowSchema.parse({ assetCode: 'NME-HVAC-101', name: ' 中央空调主机 ', categoryId: 'nm_hvac' });
    expect(row).toMatchObject({
      assetCode: 'NME-HVAC-101',
      name: '中央空调主机',
      categoryId: 'nm_hvac',
      departmentId: null,
      supplierId: null,
      responsibleStaffId: null,
      model: '',
      serialNo: '',
      manufacturer: '',
      status: 'in_stock',
      location: '',
      purchaseAmount: null,
      purchasedAt: null,
      warrantyUntil: null,
      remark: '',
    });
    expect(intakeRowSchema.safeParse({ assetCode: 'NME-HVAC-101', name: '空调', categoryId: 'nm_hvac', intakeBatchId: BATCH }).success).toBe(false);
    expect(intakeRowSchema.safeParse({ assetCode: 'NME-HVAC-101', name: '空调', categoryId: 'nm_hvac', extra: 1 }).success).toBe(false);
    expect(intakeRowSchema.safeParse({ assetCode: 'x', name: '空调', categoryId: 'nm_hvac' }).success).toBe(false);
    expect(intakeRowSchema.safeParse({ assetCode: 'NME-HVAC-101', name: '', categoryId: 'nm_hvac' }).success).toBe(false);
    expect(intakeRowSchema.safeParse({ assetCode: 'NME-HVAC-101', name: '空调', categoryId: 'nm_hvac', purchaseAmount: '1.234' }).success).toBe(false);
    expect(intakeRowSchema.safeParse({ assetCode: 'NME-HVAC-101', name: '空调', categoryId: 'nm_hvac', purchasedAt: '2025/01/01' }).success).toBe(false);
    expect(intakeRowSchema.safeParse({ assetCode: 'NME-HVAC-101', name: '空调', categoryId: 'nm_hvac', status: 'lost' }).success).toBe(false);
    expect(intakeRowSchema.parse({ assetCode: 'NME-HVAC-101', name: '空调', categoryId: 'nm_hvac', departmentId: DEP, supplierId: SUP, responsibleStaffId: STF, purchaseAmount: '120000.50', purchasedAt: '2026-01-02', warrantyUntil: '2028-01-02', status: 'in_use' })).toMatchObject({
      departmentId: DEP,
      supplierId: SUP,
      responsibleStaffId: STF,
      purchaseAmount: '120000.50',
      purchasedAt: '2026-01-02',
      warrantyUntil: '2028-01-02',
      status: 'in_use',
    });

    const body = intakeBatchBodySchema.parse({ rows: [{ assetCode: 'NME-HVAC-101', name: '空调', categoryId: 'nm_hvac' }], expectedVersion: '1' });
    expect(body.expectedVersion).toBe(1);
    expect(body.rows).toHaveLength(1);
    expect(intakeBatchBodySchema.safeParse({ rows: [], expectedVersion: 1 }).success).toBe(false);
    expect(intakeBatchBodySchema.safeParse({ rows: [{ assetCode: 'NME-HVAC-101', name: '空调', categoryId: 'nm_hvac' }] }).success).toBe(false);
    expect(intakeBatchBodySchema.safeParse({ rows: [{ assetCode: 'NME-HVAC-101', name: '空调', categoryId: 'nm_hvac' }], expectedVersion: 1, extra: 1 }).success).toBe(false);
    const tooMany = Array.from({ length: INTAKE_MAX_ROWS + 1 }, (_, i) => ({ assetCode: `NME-HVAC-${100 + i}`, name: '空调', categoryId: 'nm_hvac' }));
    expect(intakeBatchBodySchema.safeParse({ rows: tooMany, expectedVersion: 1 }).success).toBe(false);

    const parsed = parseIntakeRows('NME-HVAC-101, 中央空调主机, nm_hvac, KFR-120, 120000.50, SN-1, 2026-01-02, 2028-01-02, 门诊楼 B1, 首批\n\nNME-PWR-102，配电柜，nm_power，GGD-1，88000.00');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.rows).toHaveLength(2);
      expect(parsed.rows[0]).toMatchObject({ assetCode: 'NME-HVAC-101', name: '中央空调主机', categoryId: 'nm_hvac', model: 'KFR-120', purchaseAmount: '120000.50', serialNo: 'SN-1', purchasedAt: '2026-01-02', warrantyUntil: '2028-01-02', location: '门诊楼 B1', remark: '首批', status: 'in_stock' });
      expect(parsed.rows[1]).toMatchObject({ assetCode: 'NME-PWR-102', name: '配电柜', categoryId: 'nm_power', model: 'GGD-1', purchaseAmount: '88000.00', serialNo: '', remark: '' });
    }
    const empty = parseIntakeRows('  \n ');
    expect(empty).toEqual({ ok: false, errors: [{ line: 0, field: 'rows', message: '请至少填写一行设备（每行：资产编码, 设备名称, 设备分类编码, 规格型号, 采购金额）' }] });
    const badLine = parseIntakeRows('NME-HVAC-101, 中央空调主机, nm_hvac\n, 缺编码, nm_hvac\nbad, , Bad');
    expect(badLine.ok).toBe(false);
    if (!badLine.ok) {
      expect(badLine.errors.map((e) => e.line)).toContain(2);
      expect(badLine.errors.some((e) => e.field === 'name')).toBe(true);
      expect(badLine.errors.some((e) => e.field === 'assetCode')).toBe(true);
    }
    const tooManyCols = parseIntakeRows('a, b, c, d, e, f, g, h, i, j, k');
    expect(tooManyCols.ok).toBe(false);
    if (!tooManyCols.ok) expect(tooManyCols.errors[0]).toMatchObject({ line: 1, field: 'line' });

    expect(validateIntakeRows([{ assetCode: 'NME-HVAC-101', name: '空调', categoryId: 'nm_hvac' }])).toEqual([]);
    const rowErrors = validateIntakeRows([{ assetCode: 'NME-HVAC-101', name: '空调', categoryId: 'nm_hvac' }, { assetCode: 'NME-HVAC-102', name: '', categoryId: 'nm_hvac', extra: 1 }]);
    expect(rowErrors.length).toBeGreaterThan(0);
    expect(rowErrors.every((e) => e.line === 2)).toBe(true);
  });

  it('视图 schema：输出形状可被 zod 校验（设备/履历/批次/变动单/盘点/明细响应信封）', () => {
    const eq = toEquipmentView(EQ_ROW);
    expect(equipmentViewSchema.safeParse(eq).success).toBe(true);
    expect(equipmentResponseSchema.safeParse({ success: true, data: { item: eq } }).success).toBe(true);
    expect(equipmentListResponseSchema.safeParse({ success: true, data: { items: [eq] }, meta: { page: 1, pageSize: 20, total: 1 } }).success).toBe(true);
    const hist = toHistoryView(HISTORY_ROW);
    expect(equipmentHistoryItemSchema.safeParse(hist).success).toBe(true);
    expect(equipmentHistoryResponseSchema.safeParse({ success: true, data: { items: [hist] }, meta: { page: 1, pageSize: 1, total: 1 } }).success).toBe(true);
    const b = toBatchView(BATCH_ROW);
    expect(batchViewSchema.safeParse(b).success).toBe(true);
    expect(batchResponseSchema.safeParse({ success: true, data: { item: b } }).success).toBe(true);
    const c = toChangeView(CHANGE_ROW);
    expect(changeViewSchema.safeParse(c).success).toBe(true);
    expect(changeResponseSchema.safeParse({ success: true, data: { item: c } }).success).toBe(true);
    const inv = toInventoryView(INV_ROW);
    expect(inventoryViewSchema.safeParse(inv).success).toBe(true);
    expect(inventoryResponseSchema.safeParse({ success: true, data: { item: inv } }).success).toBe(true);
    expect(inventoryListResponseSchema.safeParse({ success: true, data: { items: [inv] }, meta: { page: 1, pageSize: 20, total: 1 } }).success).toBe(true);
    const it = toInventoryItemView(ITEM_ROW);
    expect(inventoryItemViewSchema.safeParse(it).success).toBe(true);
    expect(inventoryItemResponseSchema.safeParse({ success: true, data: { item: it } }).success).toBe(true);
    expect(inventoryDetailResponseSchema.safeParse({ success: true, data: { item: { ...inv, items: [it] } } }).success).toBe(true);
  });
});

describe('non-medical-equipment 状态机：assertStatusTransition', () => {
  it('在库/在用/闲置/维修中/借出可互转并退役/处置；退役仅可处置；处置为终态', () => {
    expect(() => assertStatusTransition('in_stock', 'in_use')).not.toThrow();
    expect(() => assertStatusTransition('in_use', 'under_repair')).not.toThrow();
    expect(() => assertStatusTransition('borrowed', 'retired')).not.toThrow();
    expect(() => assertStatusTransition('under_repair', 'disposed')).not.toThrow();
    expect(() => assertStatusTransition('retired', 'disposed')).not.toThrow();
    expect(() => assertStatusTransition('in_stock', 'in_stock')).toThrow(AppError);
    expect(() => assertStatusTransition('retired', 'in_use')).toThrow(AppError);
    expect(() => assertStatusTransition('disposed', 'in_stock')).toThrow(AppError);
    expect(() => assertStatusTransition('unknown', 'in_stock')).toThrow(AppError);
    try {
      assertStatusTransition('retired', 'in_use');
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      const e = err as AppError;
      expect(e.code).toBe(ERROR_CODES.LEDGER_INVALID_STATE);
      expect(e.status).toBe(422);
      expect(e.details).toMatchObject({ fromStatus: 'retired', toStatus: 'in_use' });
    }
  });
});
