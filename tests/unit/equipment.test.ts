/**
 * equipment 纯函数单元测试：zod 契约（.strict() / 校验规则）与 view-model / page-model 派生数据。
 * 不访问 DB / 网络。
 */
import { describe, it, expect } from 'vitest';
import {
  createEquipmentBodySchema,
  equipmentFormSchema,
  equipmentIdParamSchema,
  equipmentListPageQuerySchema,
  equipmentViewSchema,
  equipmentHistoryItemSchema,
  listEquipmentQuerySchema,
  updateEquipmentBodySchema,
} from '../../server/modules/equipment/schema.js';
import {
  assetKindLabel,
  formatDate,
  formatDateTime,
  formatMoney,
  historyActionLabel,
  isReadOnlyKind,
  statusLabel,
  toEquipmentView,
  toHistoryView,
} from '../../server/modules/equipment/view-model.js';
import {
  buildEquipmentDetailVm,
  buildEquipmentForm,
  buildEquipmentPagination,
  buildFilterSelects,
  buildKindTabs,
  toEquipmentRowVm,
} from '../../server/modules/equipment/page-model.js';
import type { EquipmentHistoryRow, EquipmentRow } from '../../server/modules/equipment/repository.js';

const NOW = new Date('2026-01-02T03:04:05Z');
const PURCHASED = new Date('2025-06-01T00:00:00Z');

const ROW: EquipmentRow = {
  id: 'EQ-ABCDEF123456',
  asset_code: 'EQ-DR-001',
  name: 'DR 主机',
  asset_kind: 'medical',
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
  purchased_at: PURCHASED,
  warranty_until: new Date('2027-06-01T00:00:00Z'),
  remark: '',
  version: 3,
  created_at: NOW,
  updated_at: NOW,
};

const HISTORY_ROW: EquipmentHistoryRow = {
  id: '1',
  equipment_id: 'EQ-ABCDEF123456',
  equipment_version: 1,
  action: 'create',
  from_status: null,
  to_status: 'in_stock',
  operator_id: 'USR-T-ENG',
  operator_name: 'it_engineer',
  comment: '入库',
  decided_at: NOW,
  created_at: NOW,
  updated_at: NOW,
};

const OPTIONS = {
  categories: [{ id: 'imaging', name: '影像设备' }],
  departments: [{ id: 'DEP-ABCDEF123456', name: '影像科' }],
  suppliers: [{ id: 'SUP-ABCDEF123456', name: '某医疗设备公司' }],
  staff: [{ id: 'STF-ABCDEF123456', name: '李四' }],
};

describe('equipment schema：.strict() 与字段校验', () => {
  it('创建设备：合法载荷通过并补默认值；未知字段被 .strict() 拒绝；编码/分类/金额/日期非法被拒绝', () => {
    const ok = createEquipmentBodySchema.parse({ assetCode: 'EQ-DR-001', name: ' DR 主机 ', categoryId: 'imaging' });
    expect(ok).toMatchObject({
      assetCode: 'EQ-DR-001',
      name: 'DR 主机',
      assetKind: 'medical',
      categoryId: 'imaging',
      status: 'in_stock',
      model: '',
      remark: '',
    });
    expect(createEquipmentBodySchema.safeParse({ assetCode: 'EQ-DR-001', name: 'DR', categoryId: 'imaging', extra: 1 }).success).toBe(false);
    expect(createEquipmentBodySchema.safeParse({ assetCode: 'x', name: 'DR', categoryId: 'imaging' }).success).toBe(false);
    expect(createEquipmentBodySchema.safeParse({ assetCode: 'EQ DR', name: 'DR', categoryId: 'imaging' }).success).toBe(false);
    expect(createEquipmentBodySchema.safeParse({ assetCode: 'EQ-DR-001', name: 'DR', categoryId: 'Bad' }).success).toBe(false);
    expect(createEquipmentBodySchema.safeParse({ assetCode: 'EQ-DR-001', name: 'DR', categoryId: 'imaging', purchaseAmount: '1.234' }).success).toBe(false);
    expect(createEquipmentBodySchema.safeParse({ assetCode: 'EQ-DR-001', name: 'DR', categoryId: 'imaging', purchasedAt: '2025/01/01' }).success).toBe(false);
    expect(createEquipmentBodySchema.safeParse({ assetCode: 'EQ-DR-001', name: 'DR', categoryId: 'imaging', assetKind: 'other' }).success).toBe(false);
    expect(createEquipmentBodySchema.safeParse({ assetCode: 'EQ-DR-001', name: 'DR', categoryId: 'imaging', status: 'lost' }).success).toBe(false);
    expect(
      createEquipmentBodySchema.parse({
        assetCode: 'EQ-DR-001',
        name: 'DR',
        categoryId: 'imaging',
        purchaseAmount: '120000.00',
        purchasedAt: '2025-06-01',
        warrantyUntil: '2027-06-01',
        assetKind: 'non_medical',
      }),
    ).toMatchObject({ assetKind: 'non_medical', purchaseAmount: '120000.00' });
  });

  it('更新设备：expectedVersion 必填正整数；comment 可选；未知字段拒绝', () => {
    expect(updateEquipmentBodySchema.safeParse({ name: 'DR', categoryId: 'imaging' }).success).toBe(false);
    expect(updateEquipmentBodySchema.safeParse({ expectedVersion: 0, name: 'DR', categoryId: 'imaging' }).success).toBe(false);
    expect(updateEquipmentBodySchema.parse({ expectedVersion: 3, name: 'DR', categoryId: 'imaging', status: 'under_repair' })).toMatchObject({
      expectedVersion: 3,
      status: 'under_repair',
      comment: '',
    });
    expect(updateEquipmentBodySchema.safeParse({ expectedVersion: 3, name: 'DR', categoryId: 'imaging', x: 1 }).success).toBe(false);
  });

  it('列表查询：q/categoryId/departmentId/status/assetKind 筛选 + 分页；未知参数拒绝', () => {
    expect(listEquipmentQuerySchema.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(
      listEquipmentQuerySchema.parse({
        q: 'DR',
        categoryId: 'imaging',
        departmentId: 'DEP-ABCDEF',
        status: 'in_use',
        assetKind: 'fixed_asset',
        page: '2',
        pageSize: '10',
      }),
    ).toMatchObject({ q: 'DR', categoryId: 'imaging', departmentId: 'DEP-ABCDEF', status: 'in_use', assetKind: 'fixed_asset', page: 2, pageSize: 10 });
    expect(listEquipmentQuerySchema.safeParse({ assetKind: 'other' }).success).toBe(false);
    expect(listEquipmentQuerySchema.safeParse({ status: 'lost' }).success).toBe(false);
    expect(listEquipmentQuerySchema.safeParse({ pageSize: '101' }).success).toBe(false);
    expect(listEquipmentQuerySchema.safeParse({ foo: 'bar' }).success).toBe(false);
  });

  it('路径参数：设备 ID 必须 EQ- 前缀；SSR 列表查询 kind 默认 medical 且空串归一化', () => {
    expect(equipmentIdParamSchema.safeParse({ id: 'EQ-ABCDEF123456' }).success).toBe(true);
    expect(equipmentIdParamSchema.safeParse({ id: 'DEP-ABCDEF123456' }).success).toBe(false);
    expect(equipmentListPageQuerySchema.parse({ kind: '', q: '', page: '' })).toEqual({ kind: 'medical', page: 1, pageSize: 20 });
    expect(equipmentListPageQuerySchema.parse({ kind: 'fixed_asset', status: 'retired' })).toMatchObject({ kind: 'fixed_asset', status: 'retired' });
    expect(equipmentListPageQuerySchema.safeParse({ kind: 'bad' }).success).toBe(false);
  });

  it('SSR 表单 schema：空串默认值、expectedVersion 可空、未知字段拒绝', () => {
    const parsed = equipmentFormSchema.parse({
      assetCode: 'EQ-DR-002',
      name: 'CT',
      categoryId: 'imaging',
      departmentId: '',
      supplierId: '',
      responsibleStaffId: '',
      purchaseAmount: '',
      purchasedAt: '',
      warrantyUntil: '',
      _idempotencyKey: 'ssr-1',
    });
    expect(parsed).toMatchObject({
      assetCode: 'EQ-DR-002',
      departmentId: '',
      purchaseAmount: '',
      purchasedAt: '',
      status: 'in_stock',
      _idempotencyKey: 'ssr-1',
    });
    expect(parsed.expectedVersion).toBeUndefined();
    expect(equipmentFormSchema.safeParse({ assetCode: 'EQ-DR-002', name: 'CT', categoryId: 'imaging', purchaseAmount: '1.234' }).success).toBe(false);
    expect(equipmentFormSchema.safeParse({ assetCode: 'EQ-DR-002', name: 'CT', categoryId: 'imaging', foo: 1 }).success).toBe(false);
  });

  it('视图 schema：输出形状可被 zod 校验', () => {
    const v = toEquipmentView(ROW);
    expect(equipmentViewSchema.safeParse(v).success).toBe(true);
    expect(equipmentHistoryItemSchema.safeParse(toHistoryView(HISTORY_ROW)).success).toBe(true);
  });
});

describe('equipment view-model：时间/金额/文案/只读判定', () => {
  it('formatDateTime / formatDate 固定 Asia/Shanghai；空值与非法值返回空串', () => {
    expect(formatDateTime(NOW)).toBe('2026-01-02 11:04');
    expect(formatDate(NOW)).toBe('2026-01-02');
    expect(formatDate(PURCHASED)).toBe('2025-06-01');
    expect(formatDate(null)).toBe('');
    expect(formatDateTime('bad')).toBe('');
  });

  it('formatMoney：两位小数 + ¥；空值返回空串；非数字原样返回', () => {
    expect(formatMoney('120000.00')).toBe('¥120000.00');
    expect(formatMoney('12.5')).toBe('¥12.50');
    expect(formatMoney(null)).toBe('');
    expect(formatMoney('')).toBe('');
    expect(formatMoney('abc')).toBe('abc');
  });

  it('标签与只读：assetKindLabel/statusLabel/historyActionLabel；仅 medical 可写', () => {
    expect(assetKindLabel('medical')).toBe('医疗设备');
    expect(assetKindLabel('non_medical')).toBe('非医疗设备');
    expect(assetKindLabel('fixed_asset')).toBe('固定资产');
    expect(assetKindLabel('unknown')).toBe('unknown');
    expect(statusLabel('in_stock')).toBe('在库');
    expect(statusLabel('under_repair')).toBe('维修中');
    expect(statusLabel('x')).toBe('x');
    expect(historyActionLabel('create')).toBe('新增入库');
    expect(historyActionLabel('status_change')).toBe('状态变更');
    expect(historyActionLabel('x')).toBe('x');
    expect(isReadOnlyKind('medical')).toBe(false);
    expect(isReadOnlyKind('non_medical')).toBe(true);
    expect(isReadOnlyKind('fixed_asset')).toBe(true);
  });

  it('toEquipmentView：camelCase 输出、只读标记、日期 YYYY-MM-DD、金额字符串保留', () => {
    const v = toEquipmentView(ROW);
    expect(v).toMatchObject({
      id: 'EQ-ABCDEF123456',
      assetCode: 'EQ-DR-001',
      assetKind: 'medical',
      assetKindLabel: '医疗设备',
      categoryName: '影像设备',
      departmentName: '影像科',
      supplierName: '某医疗设备公司',
      responsibleStaffName: '李四',
      status: 'in_use',
      statusLabel: '在用',
      purchaseAmount: '120000.00',
      purchasedAt: '2025-06-01',
      warrantyUntil: '2027-06-01',
      version: 3,
      readOnly: false,
      createdAt: '2026-01-02 11:04',
    });
    const fixed = toEquipmentView({ ...ROW, asset_kind: 'fixed_asset', department_id: null, department_name: undefined, purchase_amount: null, purchased_at: null, warranty_until: null });
    expect(fixed).toMatchObject({ assetKindLabel: '固定资产', readOnly: true, departmentId: null, departmentName: null, purchaseAmount: null, purchasedAt: null, warrantyUntil: null });
  });

  it('toHistoryView：动作/状态文案、数字 id、时间格式化', () => {
    expect(toHistoryView(HISTORY_ROW)).toEqual({
      id: 1,
      equipmentId: 'EQ-ABCDEF123456',
      equipmentVersion: 1,
      action: 'create',
      actionLabel: '新增入库',
      fromStatus: null,
      fromStatusLabel: '',
      toStatus: 'in_stock',
      toStatusLabel: '在库',
      operatorId: 'USR-T-ENG',
      operatorName: 'it_engineer',
      comment: '入库',
      decidedAt: '2026-01-02 11:04',
    });
  });
});

describe('equipment page-model：列表/详情/表单 VM 纯函数', () => {
  it('buildKindTabs：三类资产类型，当前类型 active', () => {
    const tabs = buildKindTabs('fixed_asset');
    expect(tabs.map((t) => t.key)).toEqual(['medical', 'non_medical', 'fixed_asset']);
    expect(tabs.filter((t) => t.active).map((t) => t.key)).toEqual(['fixed_asset']);
    expect(tabs.find((t) => t.key === 'non_medical')).toMatchObject({ label: '非医疗设备', href: '/equipment?kind=non_medical' });
  });

  it('toEquipmentRowVm：只读资产 editHref 为 null；状态色调', () => {
    const row = toEquipmentRowVm(toEquipmentView(ROW));
    expect(row).toMatchObject({ detailHref: '/equipment/EQ-ABCDEF123456', editHref: '/equipment/EQ-ABCDEF123456/edit', statusTone: 'ok', kindLabel: '医疗设备' });
    const ro = toEquipmentRowVm(toEquipmentView({ ...ROW, asset_kind: 'non_medical', status: 'under_repair' }));
    expect(ro).toMatchObject({ editHref: null, readOnly: true, statusTone: 'warn', kindLabel: '非医疗设备' });
    expect(toEquipmentRowVm(toEquipmentView({ ...ROW, status: 'retired' })).statusTone).toBe('muted');
  });

  it('buildEquipmentPagination：保留 kind 与筛选条件；边界页', () => {
    const p = buildEquipmentPagination({ kind: 'medical', q: 'DR', categoryId: 'imaging', departmentId: 'DEP-ABCDEF', status: 'in_use', page: 2, pageSize: 20, total: 45 });
    expect(p).toMatchObject({ page: 2, totalPages: 3, total: 45, hasPrev: true, hasNext: true });
    expect(p.prevHref).toBe('/equipment?kind=medical&q=DR&categoryId=imaging&departmentId=DEP-ABCDEF&status=in_use&page=1');
    expect(p.nextHref).toBe('/equipment?kind=medical&q=DR&categoryId=imaging&departmentId=DEP-ABCDEF&status=in_use&page=3');
    const one = buildEquipmentPagination({ kind: 'non_medical', page: 1, pageSize: 20, total: 0 });
    expect(one).toMatchObject({ totalPages: 1, hasPrev: false, hasNext: false });
    expect(one.nextHref).toBe('/equipment?kind=non_medical&page=1');
  });

  it('buildFilterSelects：全部分类/科室/状态 + 选中项', () => {
    const s = buildFilterSelects({ kind: 'medical', categoryId: 'imaging', status: 'in_use' }, OPTIONS);
    expect(s.categoryOptions).toEqual([
      { value: '', label: '全部分类', selected: false },
      { value: 'imaging', label: '影像设备', selected: true },
    ]);
    expect(s.departmentOptions[0]).toEqual({ value: '', label: '全部科室', selected: true });
    expect(s.statusOptions.find((o) => o.value === 'in_use')).toEqual({ value: 'in_use', label: '在用', selected: true });
    expect(s.statusOptions).toHaveLength(6);
  });

  it('buildEquipmentForm：新增（无 expectedVersion/comment）与编辑（含 expectedVersion/comment，assetCode 只读）', () => {
    const create = buildEquipmentForm('create', null, OPTIONS, 'ssr-k1');
    expect(create).toMatchObject({ mode: 'create', action: '/equipment', expectedVersion: null, idempotencyKey: 'ssr-k1', cancelHref: '/equipment' });
    expect(create.fields.find((f) => f.name === 'assetCode')).toMatchObject({ readOnly: false, required: true });
    expect(create.fields.some((f) => f.name === 'comment')).toBe(false);
    expect(create.fields.find((f) => f.name === 'categoryId')?.options).toEqual(
      expect.arrayContaining([{ value: 'imaging', label: '影像设备', selected: false }]),
    );
    const edit = buildEquipmentForm('edit', toEquipmentView(ROW), OPTIONS, 'ssr-k2');
    expect(edit).toMatchObject({ mode: 'edit', action: '/equipment/EQ-ABCDEF123456', expectedVersion: 3, cancelHref: '/equipment/EQ-ABCDEF123456' });
    expect(edit.fields.find((f) => f.name === 'assetCode')).toMatchObject({ value: 'EQ-DR-001', readOnly: true });
    expect(edit.fields.find((f) => f.name === 'status')).toMatchObject({ value: 'in_use' });
    expect(edit.fields.some((f) => f.name === 'comment')).toBe(true);
  });

  it('buildEquipmentDetailVm：可写/只读的编辑链接与提示', () => {
    const v = toEquipmentView(ROW);
    const h = [toHistoryView(HISTORY_ROW)];
    const writable = buildEquipmentDetailVm(v, h, true, '¥120000.00');
    expect(writable).toMatchObject({ editHref: '/equipment/EQ-ABCDEF123456/edit', readOnlyNotice: null, purchaseAmountLabel: '¥120000.00', backHref: '/equipment?kind=medical' });
    expect(buildEquipmentDetailVm(v, h, false, '¥120000.00').editHref).toBeNull();
    const ro = buildEquipmentDetailVm(toEquipmentView({ ...ROW, asset_kind: 'fixed_asset' }), [], true, '');
    expect(ro.editHref).toBeNull();
    expect(ro.readOnlyNotice).toContain('只读视图');
    expect(ro.backHref).toBe('/equipment?kind=fixed_asset');
  });
});
