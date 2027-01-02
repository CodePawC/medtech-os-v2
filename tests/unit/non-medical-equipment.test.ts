/**
 * non-medical-equipment 纯函数单元测试：view-model 格式化、page-model / page-model-lists / page-model-forms /
 * page-model-detail 派生数据与幂等 key 传递、状态机流转校验。不访问 DB / 网络。
 */
import { describe, it, expect } from 'vitest';
import {
  batchStatusLabel,
  changeStatusLabel,
  changeTypeLabel,
  formatAmount,
  formatDate,
  formatDateTime,
  formatMoney,
  historyActionLabel,
  inventoryResultLabel,
  inventoryStatusLabel,
  shanghaiToday,
  statusLabel,
  toBatchView,
  toChangeView,
  toEquipmentView,
  toHistoryView,
  toInventoryItemView,
  toInventoryView,
} from '../../server/modules/non-medical-equipment/view-model.js';
import {
  buildBatchFilterSelects,
  buildChangeFilterSelects,
  buildEquipmentFilterSelects,
  buildInventoryFilterSelects,
  buildNmePagination,
  buildNmeTabs,
  fld,
  selectOptions,
  withAllOption,
  withAllRows,
  withEmptyOption,
  withEmptyRows,
} from '../../server/modules/non-medical-equipment/page-model.js';
import {
  batchStatusTone,
  changeStatusTone,
  equipmentStatusTone,
  inventoryResultTone,
  inventoryStatusTone,
  toBatchRowVm,
  toChangeRowVm,
  toEquipmentRowVm,
  toInventoryItemRowVm,
  toInventoryRowVm,
} from '../../server/modules/non-medical-equipment/page-model-lists.js';
import {
  buildBatchForm,
  buildChangeForm,
  buildEquipmentForm,
  buildInventoryForm,
  buildInventoryItemCheckForm,
} from '../../server/modules/non-medical-equipment/page-model-forms.js';
import {
  buildBatchDetailVm,
  buildChangeDetailVm,
  buildEquipmentDetailVm,
  buildInventoryDetailVm,
} from '../../server/modules/non-medical-equipment/page-model-detail.js';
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
  NOW,
  OPTIONS,
  PURCHASED,
  SUP,
} from './non-medical-fixtures.js';
describe('non-medical-equipment view-model：时间/金额/文案/视图映射', () => {
  it('formatDateTime / formatDate 固定 Asia/Shanghai；空值与非法值返回空串；shanghaiToday 为 YYYY-MM-DD', () => {
    expect(formatDateTime(NOW)).toBe('2026-01-02 11:04');
    expect(formatDate(NOW)).toBe('2026-01-02');
    expect(formatDate(PURCHASED)).toBe('2025-06-01');
    expect(formatDate(null)).toBe('');
    expect(formatDateTime('bad')).toBe('');
    expect(shanghaiToday()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('formatMoney：两位小数 + ¥，空值返回空串；formatAmount：两位小数、空值 0.00', () => {
    expect(formatMoney('56000.5')).toBe('¥56000.50');
    expect(formatMoney('0')).toBe('¥0.00');
    expect(formatMoney(null)).toBe('');
    expect(formatMoney('')).toBe('');
    expect(formatMoney('abc')).toBe('abc');
    expect(formatAmount('56000.5')).toBe('56000.50');
    expect(formatAmount(null)).toBe('0.00');
    expect(formatAmount('abc')).toBe('abc');
  });

  it('状态/类型/动作/结果文案；未知值原样返回', () => {
    expect(statusLabel('in_stock')).toBe('在库');
    expect(statusLabel('under_repair')).toBe('维修中');
    expect(statusLabel('disposed')).toBe('已处置');
    expect(statusLabel('x')).toBe('x');
    expect(historyActionLabel('create')).toBe('新增入库');
    expect(historyActionLabel('change')).toBe('变动审批');
    expect(historyActionLabel('x')).toBe('x');
    expect(batchStatusLabel('completed')).toBe('已完成');
    expect(changeTypeLabel('transfer')).toBe('科室调拨');
    expect(changeStatusLabel('pending')).toBe('待审批');
    expect(inventoryStatusLabel('in_progress')).toBe('盘点中');
    expect(inventoryResultLabel('mismatch')).toBe('位置不符');
    expect(inventoryResultLabel('x')).toBe('x');
  });

  it('toEquipmentView：camelCase 输出、日期 YYYY-MM-DD、金额字符串保留、可空字段', () => {
    const v = toEquipmentView(EQ_ROW);
    expect(v).toMatchObject({
      id: EQ,
      assetCode: 'NME-HVAC-001',
      name: '中央空调主机',
      categoryId: 'nm_hvac',
      categoryName: '空调通风',
      departmentName: '后勤保障科',
      supplierName: '某机电设备公司',
      responsibleStaffName: '王五',
      status: 'in_use',
      statusLabel: '在用',
      purchaseAmount: '56000.50',
      purchasedAt: '2025-06-01',
      warrantyUntil: '2027-06-01',
      intakeBatchId: BATCH,
      intakeBatchNo: 'NEB-2027-001',
      version: 3,
      createdAt: '2026-01-02 11:04',
    });
    const empty = toEquipmentView({ ...EQ_ROW, department_id: null, department_name: undefined, supplier_id: null, supplier_name: undefined, responsible_staff_id: null, responsible_staff_name: undefined, purchase_amount: null, purchased_at: null, warranty_until: null, intake_batch_id: null, intake_batch_no: undefined });
    expect(empty).toMatchObject({ departmentId: null, departmentName: null, supplierId: null, supplierName: null, responsibleStaffId: null, responsibleStaffName: null, purchaseAmount: null, purchasedAt: null, warrantyUntil: null, intakeBatchId: null, intakeBatchNo: null });
    expect(toEquipmentView({ ...EQ_ROW, category_name: undefined }).categoryName).toBe('nm_hvac');
  });

  it('toHistoryView：动作/状态文案、数字 id、列名 non_medical_equipment_id 映射 equipmentId', () => {
    expect(toHistoryView(HISTORY_ROW)).toEqual({
      id: 1,
      equipmentId: EQ,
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
    expect(toHistoryView({ ...HISTORY_ROW, action: 'status_change', from_status: 'in_stock', to_status: 'in_use' })).toMatchObject({
      actionLabel: '状态变更',
      fromStatusLabel: '在库',
      toStatusLabel: '在用',
    });
  });

  it('toBatchView / toChangeView / toInventoryView / toInventoryItemView：字段映射与空值', () => {
    expect(toBatchView(BATCH_ROW)).toMatchObject({ id: BATCH, batchNo: 'NEB-2027-001', intakeDate: '2027-01-05', itemCount: 2, totalAmount: '108000.00', status: 'draft', statusLabel: '草稿', createdByName: 'it_engineer', version: 1 });
    expect(toBatchView({ ...BATCH_ROW, supplier_id: null, supplier_name: undefined, department_id: null, department_name: undefined, created_by_name: undefined })).toMatchObject({ supplierName: null, departmentName: null, createdByName: null });

    expect(toChangeView(CHANGE_ROW)).toMatchObject({ id: 'NEC-ABCDEF123456', equipmentAssetCode: 'NME-HVAC-001', equipmentName: '中央空调主机', changeType: 'transfer', changeTypeLabel: '科室调拨', status: 'pending', statusLabel: '待审批', fromDepartmentName: '后勤保障科', toDepartmentName: '设备科', decidedBy: null, decidedAt: null, decisionComment: '' });
    expect(toChangeView({ ...CHANGE_ROW, equipment_asset_code: undefined, equipment_name: undefined, from_department_name: undefined, to_department_name: undefined, requested_by_name: undefined })).toMatchObject({ equipmentAssetCode: '', equipmentName: '', fromDepartmentName: null, toDepartmentName: null, requestedByName: null });

    expect(toInventoryView(INV_ROW)).toMatchObject({ id: 'NEI-ABCDEF123456', title: '2027 一季度非医设备盘点', status: 'in_progress', statusLabel: '盘点中', itemCount: 3, pendingCount: 1, matchedCount: 1, mismatchCount: 1, missingCount: 0, surplusCount: 0, version: 2, completedBy: null, completedAt: null });
    expect(toInventoryView({ ...INV_ROW, item_count: undefined, pending_count: undefined, matched_count: undefined, mismatch_count: undefined, missing_count: undefined, surplus_count: undefined, department_name: undefined, completed_at: NOW, completed_by: 'USR-T-ADM', completed_by_name: undefined })).toMatchObject({ itemCount: 0, pendingCount: 0, mismatchCount: 0, departmentName: null, completedAt: '2026-01-02 11:04', completedBy: 'USR-T-ADM', completedByName: null });

    expect(toInventoryItemView(ITEM_ROW)).toEqual({
      id: 7,
      inventoryId: 'NEI-ABCDEF123456',
      equipmentId: EQ,
      equipmentAssetCode: 'NME-HVAC-001',
      equipmentName: '中央空调主机',
      expectedDepartmentId: DEP,
      expectedDepartmentName: '后勤保障科',
      actualLocation: '门诊楼 B1',
      result: 'mismatch',
      resultLabel: '位置不符',
      checkedBy: 'USR-T-ENG',
      checkedByName: 'it_engineer',
      checkedAt: '2026-01-02 11:04',
      remark: '位置已变',
    });
    expect(toInventoryItemView({ ...ITEM_ROW, equipment_asset_code: undefined, equipment_name: undefined, expected_department_id: null, expected_department_name: undefined, checked_by: null, checked_by_name: undefined, checked_at: null })).toMatchObject({ equipmentAssetCode: '', equipmentName: '', expectedDepartmentId: null, expectedDepartmentName: null, checkedBy: null, checkedByName: null, checkedAt: null });
  });
});
describe('non-medical-equipment page-model：色调 / 列表行 / 分页 / 下拉 / 表单 / 详情 VM', () => {
  it('四域状态色调：仅使用 tokens.css 既有 badge-ok/warn/danger/muted 语义', () => {
    expect(equipmentStatusTone('in_stock')).toBe('ok');
    expect(equipmentStatusTone('in_use')).toBe('ok');
    expect(equipmentStatusTone('idle')).toBe('muted');
    expect(equipmentStatusTone('under_repair')).toBe('warn');
    expect(equipmentStatusTone('borrowed')).toBe('warn');
    expect(equipmentStatusTone('retired')).toBe('muted');
    expect(equipmentStatusTone('disposed')).toBe('muted');
    expect(batchStatusTone('completed')).toBe('ok');
    expect(batchStatusTone('draft')).toBe('warn');
    expect(batchStatusTone('cancelled')).toBe('muted');
    expect(changeStatusTone('approved')).toBe('ok');
    expect(changeStatusTone('pending')).toBe('warn');
    expect(changeStatusTone('rejected')).toBe('danger');
    expect(changeStatusTone('cancelled')).toBe('muted');
    expect(inventoryStatusTone('completed')).toBe('ok');
    expect(inventoryStatusTone('in_progress')).toBe('warn');
    expect(inventoryStatusTone('draft')).toBe('muted');
    expect(inventoryResultTone('matched')).toBe('ok');
    expect(inventoryResultTone('missing')).toBe('danger');
    expect(inventoryResultTone('mismatch')).toBe('warn');
    expect(inventoryResultTone('surplus')).toBe('warn');
    expect(inventoryResultTone('pending')).toBe('muted');
  });

  it('buildNmeTabs：四个标签页固定顺序与 href / active 标记', () => {
    const tabs = buildNmeTabs('changes');
    expect(tabs.map((t) => t.key)).toEqual(['equipment', 'batches', 'changes', 'inventories']);
    expect(tabs.map((t) => t.active)).toEqual([false, false, true, false]);
    expect(tabs.map((t) => t.href)).toEqual(['/non-medical-equipment', '/non-medical-equipment/intake-batches', '/non-medical-equipment/changes', '/non-medical-equipment/inventories']);
  });

  it('列表行 VM：设备/批次/变动单/盘点/明细（含空值兜底与详情链接）', () => {
    const eq = toEquipmentRowVm(toEquipmentView(EQ_ROW));
    expect(eq).toMatchObject({ detailHref: `/non-medical-equipment/${EQ}`, editHref: `/non-medical-equipment/${EQ}/edit`, statusTone: 'ok', departmentName: '后勤保障科', location: '门诊楼 B1', model: 'HV-200', version: 3 });
    expect(toEquipmentRowVm(toEquipmentView({ ...EQ_ROW, department_id: null, department_name: undefined, location: '', model: '' }))).toMatchObject({ departmentName: '—', location: '—', model: '—' });

    expect(toBatchRowVm(toBatchView(BATCH_ROW))).toMatchObject({ batchNo: 'NEB-2027-001', statusTone: 'warn', supplierName: '某机电设备公司', departmentName: '后勤保障科', itemCount: 2, totalAmountLabel: '¥108000.00', detailHref: `/non-medical-equipment/intake-batches/${BATCH}` });
    expect(toBatchRowVm(toBatchView({ ...BATCH_ROW, supplier_id: null, supplier_name: undefined, department_id: null, department_name: undefined, total_amount: '0' }))).toMatchObject({ supplierName: '—', departmentName: '—', totalAmountLabel: '¥0.00' });

    const ch = toChangeRowVm(toChangeView(CHANGE_ROW));
    expect(ch).toMatchObject({ equipmentLabel: 'NME-HVAC-001 · 中央空调主机', changeTypeLabel: '科室调拨', statusLabel: '待审批', statusTone: 'warn', fromLabel: '后勤保障科', toLabel: '设备科', requestedByName: 'it_engineer', detailHref: '/non-medical-equipment/changes/NEC-ABCDEF123456' });
    expect(toChangeRowVm(toChangeView({ ...CHANGE_ROW, equipment_asset_code: '', equipment_name: '', from_department_name: null, from_department_id: null, from_staff_name: '王五', to_department_name: null, to_staff_name: null, requested_by_name: undefined }))).toMatchObject({ equipmentLabel: EQ, fromLabel: '王五', toLabel: '—', requestedByName: 'USR-T-ENG' });

    const inv = toInventoryRowVm(toInventoryView(INV_ROW));
    expect(inv).toMatchObject({ title: '2027 一季度非医设备盘点', statusTone: 'warn', departmentName: '后勤保障科', itemCount: 3, pendingCount: 1, diffCount: 1, startedByName: 'it_engineer', detailHref: '/non-medical-equipment/inventories/NEI-ABCDEF123456' });
    expect(toInventoryRowVm(toInventoryView({ ...INV_ROW, department_id: null, department_name: undefined, started_by_name: undefined }))).toMatchObject({ departmentName: '全部未处置设备', startedByName: 'USR-T-ENG' });

    const it = toInventoryItemRowVm(toInventoryItemView(ITEM_ROW));
    expect(it).toMatchObject({ equipmentLabel: 'NME-HVAC-001 · 中央空调主机', expectedDepartmentName: '后勤保障科', actualLocation: '门诊楼 B1', resultLabel: '位置不符', resultTone: 'warn', checkedByName: 'it_engineer', equipmentHref: `/non-medical-equipment/${EQ}` });
    expect(toInventoryItemRowVm(toInventoryItemView({ ...ITEM_ROW, equipment_asset_code: '', equipment_name: '', expected_department_name: null, actual_location: '', checked_by_name: null, checked_at: null, remark: '' }))).toMatchObject({ equipmentLabel: EQ, expectedDepartmentName: '—', actualLocation: '—', checkedByName: '—', checkedAt: '—', remark: '—' });
  });

  it('buildNmePagination：保留筛选条件、边界页与空参', () => {
    const p = buildNmePagination({ basePath: '/non-medical-equipment', params: { q: '空调', categoryId: 'nm_hvac', departmentId: '', status: undefined }, page: 2, pageSize: 20, total: 45 });
    expect(p).toMatchObject({ page: 2, pageSize: 20, totalPages: 3, total: 45, hasPrev: true, hasNext: true });
    expect(p.prevHref).toBe('/non-medical-equipment?q=%E7%A9%BA%E8%B0%83&categoryId=nm_hvac&page=1');
    expect(p.nextHref).toBe('/non-medical-equipment?q=%E7%A9%BA%E8%B0%83&categoryId=nm_hvac&page=3');
    const one = buildNmePagination({ basePath: '/non-medical-equipment/inventories', params: {}, page: 1, pageSize: 20, total: 0 });
    expect(one).toMatchObject({ totalPages: 1, hasPrev: false, hasNext: false, prevHref: '/non-medical-equipment/inventories?page=1', nextHref: '/non-medical-equipment/inventories?page=1' });
  });

  it('下拉原语与四域筛选下拉：全部分类/科室/状态 + 选中项', () => {
    expect(fld('name', '名称', 'text', 'v')).toMatchObject({ name: 'name', type: 'text', value: 'v', required: false, readOnly: false, maxLength: 0, options: [] });
    expect(selectOptions(['a', 'b'], { a: '甲' }, 'b')).toEqual([{ value: 'a', label: '甲', selected: false }, { value: 'b', label: 'b', selected: true }]);
    expect(withAllOption('全部', undefined, ['a'], { a: '甲' })).toEqual([{ value: '', label: '全部', selected: true }, { value: 'a', label: '甲', selected: false }]);
    expect(withEmptyOption('未选', '', [{ value: 'a', label: '甲' }])).toEqual([{ value: '', label: '未选', selected: true }, { value: 'a', label: '甲', selected: false }]);
    expect(withAllRows('全部', 'a', [{ id: 'a', name: '甲' }])).toEqual([{ value: '', label: '全部', selected: false }, { value: 'a', label: '甲', selected: true }]);
    expect(withEmptyRows('未选', 'a', [{ id: 'a', name: '甲' }])).toEqual([{ value: '', label: '未选', selected: false }, { value: 'a', label: '甲', selected: true }]);

    const e = buildEquipmentFilterSelects({ categoryId: 'nm_hvac', status: 'in_use' }, OPTIONS);
    expect(e.categoryOptions).toEqual([{ value: '', label: '全部分类', selected: false }, { value: 'nm_hvac', label: '空调通风', selected: true }]);
    expect(e.departmentOptions[0]).toEqual({ value: '', label: '全部科室', selected: true });
    expect(e.statusOptions.find((o) => o.value === 'in_use')).toEqual({ value: 'in_use', label: '在用', selected: true });
    expect(e.statusOptions).toHaveLength(8);
    const b = buildBatchFilterSelects({ supplierId: SUP, status: 'draft' }, OPTIONS);
    expect(b.statusOptions).toHaveLength(4);
    expect(b.supplierOptions.find((o) => o.value === SUP)?.selected).toBe(true);
    const c = buildChangeFilterSelects({ equipmentId: EQ, changeType: 'repair' }, OPTIONS);
    expect(c.typeOptions).toHaveLength(7);
    expect(c.statusOptions).toHaveLength(5);
    expect(c.equipmentOptions.find((o) => o.value === EQ)?.selected).toBe(true);
    const i = buildInventoryFilterSelects({ status: 'in_progress' }, OPTIONS);
    expect(i.statusOptions).toHaveLength(5);
    expect(i.departmentOptions.find((o) => o.value === DEP)?.selected).toBe(false);
  });
});

describe('non-medical-equipment page-model-forms：表单 VM 与幂等 key', () => {
  it('设备表单：新增无 comment/expectedVersion；编辑 assetCode 只读并带 expectedVersion/comment', () => {
    const c = buildEquipmentForm('create', null, OPTIONS, 'k-new');
    expect(c).toMatchObject({ mode: 'create', action: '/non-medical-equipment', expectedVersion: null, idempotencyKey: 'k-new', submitLabel: '新增设备', cancelHref: '/non-medical-equipment' });
    expect(c.fields.map((f) => f.name)).toEqual(['assetCode', 'name', 'categoryId', 'departmentId', 'supplierId', 'responsibleStaffId', 'intakeBatchId', 'status', 'model', 'serialNo', 'manufacturer', 'location', 'purchaseAmount', 'purchasedAt', 'warrantyUntil', 'remark']);
    expect(c.fields[0]).toMatchObject({ name: 'assetCode', required: true, readOnly: false, maxLength: 64 });
    expect(c.fields.find((f) => f.name === 'status')?.value).toBe('in_stock');
    expect(c.fields.find((f) => f.name === 'categoryId')?.options).toEqual([{ value: '', label: '请选择分类', selected: true }, { value: 'nm_hvac', label: '空调通风', selected: false }]);

    const e = buildEquipmentForm('edit', toEquipmentView(EQ_ROW), OPTIONS, 'k-edit');
    expect(e).toMatchObject({ mode: 'edit', title: '编辑设备：中央空调主机', action: `/non-medical-equipment/${EQ}`, expectedVersion: 3, idempotencyKey: 'k-edit', submitLabel: '保存修改', cancelHref: `/non-medical-equipment/${EQ}` });
    expect(e.fields.find((f) => f.name === 'assetCode')).toMatchObject({ value: 'NME-HVAC-001', readOnly: true });
    expect(e.fields.find((f) => f.name === 'comment')).toMatchObject({ type: 'textarea', value: '', maxLength: 2000 });
    expect(e.fields.find((f) => f.name === 'departmentId')?.options.find((o) => o.value === DEP)?.selected).toBe(true);
    expect(e.fields.find((f) => f.name === 'intakeBatchId')?.options.find((o) => o.value === BATCH)?.selected).toBe(true);
  });

  it('批次/变动单/盘点表单与盘点明细登记表单：默认值与动作地址', () => {
    const b = buildBatchForm(null, OPTIONS, 'k-b', '2027-01-02');
    expect(b).toMatchObject({ mode: 'create', action: '/non-medical-equipment/intake-batches', expectedVersion: null, submitLabel: '创建批次', cancelHref: '/non-medical-equipment/intake-batches' });
    expect(b.fields.find((f) => f.name === 'intakeDate')).toMatchObject({ value: '2027-01-02', required: true });
    expect(b.fields.find((f) => f.name === 'supplierId')?.options[0]).toEqual({ value: '', label: '未指定供应商', selected: true });

    const ch = buildChangeForm(OPTIONS, 'k-c');
    expect(ch).toMatchObject({ action: '/non-medical-equipment/changes', submitLabel: '提交变动单', cancelHref: '/non-medical-equipment/changes' });
    expect(ch.fields.find((f) => f.name === 'changeType')).toMatchObject({ value: 'transfer', required: true });
    expect(ch.fields.find((f) => f.name === 'changeType')?.options).toHaveLength(6);
    expect(ch.fields.find((f) => f.name === 'equipmentId')?.options[0]?.selected).toBe(true);

    const inv = buildInventoryForm(OPTIONS, 'k-i');
    expect(inv).toMatchObject({ action: '/non-medical-equipment/inventories', submitLabel: '创建盘点单' });
    expect(inv.fields.find((f) => f.name === 'departmentId')?.options[0]).toEqual({ value: '', label: '全部未处置设备', selected: true });

    const itemForm = buildInventoryItemCheckForm('NEI-ABCDEF123456', toInventoryItemView(ITEM_ROW), 'k-item');
    expect(itemForm).toMatchObject({ action: '/non-medical-equipment/inventories/NEI-ABCDEF123456/items/7', submitLabel: '保存登记', idempotencyKey: 'k-item' });
    expect(itemForm.fields.map((f) => f.name)).toEqual(['result', 'actualLocation', 'remark']);
    expect(itemForm.fields[0]!.options.find((o) => o.value === 'mismatch')?.selected).toBe(true);
  });
});

describe('non-medical-equipment page-model-detail：详情 VM 与权限/状态预计算', () => {
  it('设备详情：可写时给 editHref/状态表单，只读时提示且隐藏编辑；金额标签空值为空串', () => {
    const tabs = buildNmeTabs('equipment');
    const w = buildEquipmentDetailVm(toEquipmentView(EQ_ROW), [toHistoryView(HISTORY_ROW)], true, tabs, 'k-st');
    expect(w).toMatchObject({ statusTone: 'ok', canWrite: true, editHref: `/non-medical-equipment/${EQ}/edit`, backHref: '/non-medical-equipment', purchaseAmountLabel: '¥56000.50', readOnlyNotice: null });
    expect(w.statusForm).toMatchObject({ action: `/non-medical-equipment/${EQ}/status`, idempotencyKey: 'k-st', submitLabel: '提交状态变更' });
    expect(w.statusForm.fields.map((f) => f.name)).toEqual(['status', 'comment']);
    expect(w.statusForm.fields[0]!.options.find((o) => o.value === 'in_use')?.selected).toBe(true);

    const ro = buildEquipmentDetailVm(toEquipmentView({ ...EQ_ROW, purchase_amount: null }), [], false, tabs, 'k-ro');
    expect(ro).toMatchObject({ canWrite: false, editHref: null, purchaseAmountLabel: '', readOnlyNotice: '当前账号仅有只读权限，不能编辑设备或变更状态。' });
  });

  it('批次详情：仅 draft 可完成/取消与批量入库；完成后只读提示；总金额兜底 ¥0.00', () => {
    const tabs = buildNmeTabs('batches');
    const keys = { completeKey: 'kc', cancelKey: 'kx', intakeKey: 'ki' };
    const draft = buildBatchDetailVm(toBatchView(BATCH_ROW), [toEquipmentView(EQ_ROW)], true, keys, tabs);
    expect(draft).toMatchObject({ statusTone: 'warn', canComplete: true, canCancel: true, completeKey: 'kc', cancelKey: 'kx', totalAmountLabel: '¥108000.00', readOnlyNotice: null, showIntakeForm: true, intakeError: null });
    expect(draft.intakeForm).toMatchObject({
      action: `/non-medical-equipment/intake-batches/${BATCH_ROW.id}/intake`,
      expectedVersion: 1,
      idempotencyKey: 'ki-intake',
      rowsText: '',
      rowsTextLabel: '设备清单（每行一台设备，英文逗号分隔）',
      submitLabel: '批量入库',
    });
    expect(draft.intakeForm!.hint).toContain('必填列：资产编码, 设备名称, 设备分类编码');
    expect(draft.intakeForm!.placeholder).toContain('NME-HVAC-101, 中央空调主机, nm_hvac');
    expect(draft.intakeForm!.columnHint).toContain('一行失败整批回滚');
    expect(draft.itemRows).toHaveLength(1);
    expect(draft.itemRows[0]!.detailHref).toBe(`/non-medical-equipment/${EQ}`);

    const done = buildBatchDetailVm(toBatchView({ ...BATCH_ROW, status: 'completed', total_amount: '0' }), [], true, keys, tabs);
    expect(done).toMatchObject({ statusTone: 'ok', canComplete: false, canCancel: false, totalAmountLabel: '¥0.00', readOnlyNotice: '批次已完成或已取消，不可再操作。', showIntakeForm: false, intakeForm: null });
    const ro = buildBatchDetailVm(toBatchView(BATCH_ROW), [], false, keys, tabs);
    expect(ro).toMatchObject({ canComplete: false, canCancel: false, readOnlyNotice: null, showIntakeForm: false, intakeForm: null });
  });

  it('变动单详情：仅 pending 可决策；from/to 标签与设备链接预计算', () => {
    const tabs = buildNmeTabs('changes');
    const keys = { approveKey: 'ka', rejectKey: 'kr', cancelKey: 'kc', approveNoteKey: 'kan', rejectNoteKey: 'krn' };
    const p = buildChangeDetailVm(toChangeView(CHANGE_ROW), true, keys, tabs);
    expect(p).toMatchObject({ statusTone: 'warn', canWrite: true, canDecide: true, ...keys, equipmentHref: `/non-medical-equipment/${EQ}`, equipmentLabel: 'NME-HVAC-001 · 中央空调主机', fromLabel: '后勤保障科', toLabel: '设备科', readOnlyNotice: null });
    const done = buildChangeDetailVm(toChangeView({ ...CHANGE_ROW, status: 'rejected', to_department_name: null, from_staff_name: null, from_department_name: null }), true, keys, tabs);
    expect(done).toMatchObject({ statusTone: 'danger', canDecide: false, fromLabel: '—', toLabel: '—', readOnlyNotice: '变动单已处理完毕，不可再决策。' });
    const ro = buildChangeDetailVm(toChangeView({ ...CHANGE_ROW, equipment_asset_code: '', equipment_name: '', from_department_name: null, from_staff_name: '王五', to_staff_name: null, to_department_name: null }), false, keys, tabs);
    expect(ro).toMatchObject({ canDecide: false, equipmentLabel: EQ, fromLabel: '王五', toLabel: '—', readOnlyNotice: null });
  });

  it('盘点详情：按状态预计算 canStart/canComplete/canCancel/canCheck 与差异数；明细行表单绑定各自 key', () => {
    const tabs = buildNmeTabs('inventories');
    const keys = { startKey: 'ks', completeKey: 'kc', cancelKey: 'kx', itemKeys: ['k-item-0'] };
    const ip = buildInventoryDetailVm(toInventoryView(INV_ROW), [toInventoryItemView(ITEM_ROW)], true, keys, tabs);
    expect(ip).toMatchObject({ statusTone: 'warn', canStart: false, canComplete: true, canCancel: true, canCheck: true, startKey: 'ks', completeKey: 'kc', cancelKey: 'kx', diffCount: 1, readOnlyNotice: null });
    expect(ip.items).toHaveLength(1);
    expect(ip.itemForms[0]).toMatchObject({ itemId: 7, action: `/non-medical-equipment/inventories/${INV_ROW.id}/items/7`, idempotencyKey: 'k-item-0' });

    const draft = buildInventoryDetailVm(toInventoryView({ ...INV_ROW, status: 'draft', mismatch_count: 0, missing_count: 2, surplus_count: 0 }), [], true, { ...keys, itemKeys: [] }, tabs);
    expect(draft).toMatchObject({ statusTone: 'muted', canStart: true, canComplete: false, canCancel: true, canCheck: false, diffCount: 2, readOnlyNotice: null });
    const done = buildInventoryDetailVm(toInventoryView({ ...INV_ROW, status: 'completed' }), [], true, { ...keys, itemKeys: [] }, tabs);
    expect(done).toMatchObject({ statusTone: 'ok', canStart: false, canComplete: false, canCancel: false, canCheck: false, readOnlyNotice: '盘点单已结束，仅可查看明细。' });
    const ro = buildInventoryDetailVm(toInventoryView(INV_ROW), [toInventoryItemView(ITEM_ROW)], false, { ...keys, itemKeys: [] }, tabs);
    expect(ro).toMatchObject({ canWrite: false, canStart: false, canComplete: false, canCancel: false, canCheck: false, readOnlyNotice: null });
    expect(ro.itemForms[0]!.idempotencyKey).toBe('');
  });
});
