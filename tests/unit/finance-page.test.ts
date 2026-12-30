/**
 * finance SSR 视图模型单元测试（纯函数，无 DB）：标签页/分页/下拉、列表行、表单、详情页动作与只读态、
 * 筛选下拉。与 finance.test.ts（schema/calc/view-model）互补。
 */
import { describe, it, expect } from 'vitest';
import {
  buildFinancePagination,
  buildFinanceTabs,
  fld,
  moneyLabel,
  selectOptions,
  withAllOption,
  withEmptyOption,
} from '../../server/modules/finance/page-model.js';
import {
  toAssetRowVm,
  toBudgetRowVm,
  toContractChangeRowVm,
  toContractRowVm,
  toDepreciationRowVm,
  toInvoiceRowVm,
} from '../../server/modules/finance/page-model-lists.js';
import {
  buildAssetFilterSelects,
  buildAssetForm,
  buildBudgetExecutionForm,
  buildBudgetFilterSelects,
  buildBudgetForm,
  buildContractChangeForm,
  buildContractFilterSelects,
  buildContractForm,
  buildDepreciationFilterSelects,
  buildDepreciationForm,
  buildInvoiceFilterSelects,
  buildInvoiceForm,
} from '../../server/modules/finance/page-model-forms.js';
import { toAssetView, toBudgetView, toContractChangeView, toContractView, toDepreciationView, toInvoiceView } from '../../server/modules/finance/view-model.js';
import { TODAY, bdgRow, ccRow, ctRow, dprRow, faRow, invRow } from './finance-fixture.js';

describe('finance page-model 公共原语', () => {
  it('buildFinanceTabs：6 个标签页，当前页 active 唯一', () => {
    const tabs = buildFinanceTabs('budgets');
    expect(tabs.map((t) => t.key)).toEqual(['home', 'contracts', 'invoices', 'budgets', 'assets', 'depreciation']);
    expect(tabs.filter((t) => t.active).map((t) => t.key)).toEqual(['budgets']);
    expect(tabs.find((t) => t.key === 'home')?.href).toBe('/finance');
    expect(tabs.find((t) => t.key === 'assets')?.href).toBe('/finance/fixed-assets');
  });

  it('fld / selectOptions / withAllOption / withEmptyOption / moneyLabel', () => {
    const f = fld('name', '名称', 'text', 'v', { required: true, maxLength: 10 });
    expect(f).toEqual({ name: 'name', label: '名称', type: 'text', value: 'v', required: true, maxLength: 10, placeholder: '', hint: '', options: [] });
    expect(fld('x', 'X', 'select', '').required).toBe(false);
    const opts = selectOptions(['a', 'b'], { a: '甲' }, 'b');
    expect(opts).toEqual([{ value: 'a', label: '甲', selected: false }, { value: 'b', label: 'b', selected: true }]);
    const all = withAllOption('全部', undefined, ['a'], { a: '甲' });
    expect(all[0]).toEqual({ value: '', label: '全部', selected: true });
    expect(withAllOption('全部', 'a', ['a'], { a: '甲' })[1]?.selected).toBe(true);
    const empty = withEmptyOption('不关联', '', [{ value: 'P1', label: '项目一' }]);
    expect(empty[0]).toEqual({ value: '', label: '不关联', selected: true });
    expect(empty[1]?.selected).toBe(false);
    expect(withEmptyOption('不关联', 'P1', [{ value: 'P1', label: '项目一' }])[1]?.selected).toBe(true);
    expect(moneyLabel('12.50')).toBe('¥12.50');
  });

  it('buildFinancePagination：保留非空筛选参数、页码边界、上一页/下一页链接', () => {
    const p1 = buildFinancePagination({ basePath: '/finance/contracts', params: { q: '影像', status: 'active', contractType: '' }, page: 1, pageSize: 20, total: 45 });
    expect(p1).toMatchObject({ totalPages: 3, total: 45, hasPrev: false, hasNext: true });
    expect(p1.prevHref).toBe('/finance/contracts?q=%E5%BD%B1%E5%83%8F&status=active&page=1');
    expect(p1.nextHref).toBe('/finance/contracts?q=%E5%BD%B1%E5%83%8F&status=active&page=2');
    const p3 = buildFinancePagination({ basePath: '/finance/invoices', params: {}, page: 3, pageSize: 20, total: 45 });
    expect(p3).toMatchObject({ totalPages: 3, hasPrev: true, hasNext: false });
    expect(p3.nextHref).toBe('/finance/invoices?page=3');
    expect(buildFinancePagination({ basePath: '/x', params: {}, page: 1, pageSize: 20, total: 0 })).toMatchObject({ totalPages: 1, hasNext: false, prevHref: '/x?page=1' });
  });
});

describe('finance page-model 列表行视图模型', () => {
  it('toContractRowVm：可写/只读/归档/到期预警/项目与周期展示', () => {
    const v = toContractView(ctRow({ end_date: '2026-07-10', project_id: 'PRJ-ABCDEF123456', project_name: '影像设备更新项目', change_count: 2, invoice_count: 1, invoiced_total: '5000.00' }), TODAY);
    const vm = toContractRowVm(v, true);
    expect(vm).toMatchObject({
      id: 'CT-ABCDEF1234567890ABCD',
      typeLabel: '设备采购',
      amountLabel: '¥1200000.00',
      statusLabel: '履行中',
      statusTone: 'info',
      expiryLabel: '即将到期',
      expiryTone: 'warn',
      hasExpiry: true,
      projectLabel: '影像设备更新项目',
      periodLabel: '2026-01-01 至 2026-07-10',
      invoiceSummary: '已关联发票 1 张 · 已开票 ¥5000.00 · 变更 2 条',
      detailHref: '/finance/contracts/CT-ABCDEF1234567890ABCD',
      editHref: '/finance/contracts/CT-ABCDEF1234567890ABCD/edit',
    });
    const plain = toContractRowVm(toContractView(ctRow({ project_id: 'PRJ-ABCDEF123456', project_name: null, end_date: null }), TODAY), false);
    expect(plain).toMatchObject({ projectLabel: 'PRJ-ABCDEF123456', periodLabel: '2026-01-01 至 —', hasExpiry: false, expiryTone: 'muted', editHref: null });
    const archived = toContractRowVm(toContractView(ctRow({ status: 'archived' }), TODAY), true);
    expect(archived).toMatchObject({ statusTone: 'muted', statusLabel: '已归档', editHref: null });
    expect(toContractRowVm(toContractView(ctRow({ project_id: null, end_date: '2026-06-01' }), TODAY), true)).toMatchObject({ projectLabel: '—', expiryTone: 'danger', expiryLabel: '已到期' });
  });

  it('toContractChangeRowVm：正负金额前缀、字段映射', () => {
    const pos = toContractChangeRowVm(toContractChangeView(ccRow()));
    expect(pos).toMatchObject({ changeTypeLabel: '金额变更', changeDate: '2026-03-01', amountDeltaLabel: '+¥10000.00', reason: '追加设备配置', createdByName: '工程师', createdAt: '2026-01-02 11:04' });
    expect(toContractChangeRowVm(toContractChangeView(ccRow({ amount_delta: '-500.00' }))).amountDeltaLabel).toBe('-¥500.00');
  });

  it('toInvoiceRowVm：方向/合同/税额/状态/编辑入口', () => {
    const v = toInvoiceView(invRow({ contract_id: 'CT-ABCDEF123456', contract_code: 'CT-2026-001', contract_name: '影像设备采购合同' }));
    const vm = toInvoiceRowVm(v, true);
    expect(vm).toMatchObject({
      directionLabel: '开具发票（销项）',
      invoiceNo: 'INV-2026-0001',
      title: '设备采购款',
      contractLabel: 'CT-2026-001 · 影像设备采购合同',
      exclTaxLabel: '¥1000.00',
      taxLabel: '税额 ¥130.00（13.00%）',
      totalLabel: '¥1130.00',
      issueDate: '2026-03-10',
      statusLabel: '待核验',
      statusTone: 'warn',
      detailHref: '/finance/invoices/INV-ABCDEF1234567890ABCD',
      editHref: '/finance/invoices/INV-ABCDEF1234567890ABCD/edit',
    });
    expect(toInvoiceRowVm(toInvoiceView(invRow({ title: '', contract_code: null })), false)).toMatchObject({ title: '—', contractLabel: '未关联合同', editHref: null });
    expect(toInvoiceRowVm(toInvoiceView(invRow({ status: 'paid_archived' })), true).editHref).toBeNull();
  });

  it('toBudgetRowVm：执行率/超支/状态/编辑入口', () => {
    const vm = toBudgetRowVm(toBudgetView(bdgRow({ project_id: 'PRJ-ABCDEF123456', project_name: '影像设备更新项目' })), true);
    expect(vm).toMatchObject({
      code: 'BDG-2026-001',
      yearLabel: '2026 年度',
      department: '设备科',
      projectLabel: '影像设备更新项目',
      categoryLabel: '设备购置',
      amountLabel: '¥1000000.00',
      executedLabel: '¥250000.00',
      remainingLabel: '¥750000.00',
      percentLabel: '25%',
      overspend: false,
      overspendLabel: '',
      statusLabel: '执行中',
      statusTone: 'info',
      detailHref: '/finance/budgets/BDG-ABCDEF1234567890ABCD',
      editHref: '/finance/budgets/BDG-ABCDEF1234567890ABCD/edit',
    });
    const over = toBudgetRowVm(toBudgetView(bdgRow({ amount: '100.00', executed_amount: '125.50', department: '', project_id: 'PRJ-1', project_name: null, status: 'closed' })), true);
    expect(over).toMatchObject({ department: '—', projectLabel: 'PRJ-1', remainingLabel: '¥-25.50', percentLabel: '126%', overspend: true, overspendLabel: '超支 25.50', editHref: null, statusTone: 'muted' });
    expect(toBudgetRowVm(toBudgetView(bdgRow({ project_id: null })), false).editHref).toBeNull();
  });

  it('toAssetRowVm：金额/方法/使用信息/最近计提/处置只读', () => {
    const vm = toAssetRowVm(toAssetView(faRow({ equipment_id: 'EQ-00000001', equipment_name: 'DR 主机', entry_count: 3, last_period: '2026-03' })), true);
    expect(vm).toMatchObject({
      cardNo: 'FA-2026-001',
      categoryLabel: '医疗设备',
      originalLabel: '¥10000.00',
      accumulatedLabel: '¥0.00',
      netLabel: '¥10000.00',
      methodLabel: '年限平均法',
      lifeLabel: '5 年 · 残值率 5.00%',
      usingLabel: '超声科 · 王工',
      responsiblePerson: '王工',
      statusLabel: '在用',
      statusTone: 'ok',
      lastPeriodLabel: '最近计提 2026-03（3 期）',
      detailHref: '/finance/fixed-assets/FA-ABCDEF1234567890ABCD',
      editHref: '/finance/fixed-assets/FA-ABCDEF1234567890ABCD/edit',
    });
    const idle = toAssetRowVm(toAssetView(faRow({ using_department: '', responsible_person: '', last_period: null, status: 'disposed' })), true);
    expect(idle).toMatchObject({ usingLabel: '— · —', responsiblePerson: '—', lastPeriodLabel: '尚未计提折旧', statusTone: 'muted', editHref: null });
  });

  it('toDepreciationRowVm：资产标签/金额/链接', () => {
    const vm = toDepreciationRowVm(toDepreciationView(dprRow()));
    expect(vm).toMatchObject({
      id: 'DPR-ABCDEF1234567890ABCD',
      period: '2026-01',
      assetLabel: 'FA-2026-001 · 彩色多普勒超声诊断仪',
      assetId: 'FA-ABCDEF1234567890ABCD',
      methodLabel: '年限平均法',
      amountLabel: '¥158.33',
      accumulatedLabel: '¥158.33',
      netLabel: '¥9841.67',
      createdByName: '系统管理员',
      createdAt: '2026-01-02 11:04',
      assetHref: '/finance/fixed-assets/FA-ABCDEF1234567890ABCD',
    });
    expect(toDepreciationRowVm(toDepreciationView(dprRow({ asset_card_no: null, asset_name: null }))).assetLabel).toBe('— · FA-ABCDEF1234567890ABCD');
  });
});

describe('finance page-model 表单视图模型', () => {
  const projects = [{ value: 'PRJ-ABCDEF123456', label: '影像设备更新项目' }];

  it('buildContractForm：新建含初始状态、编辑不含且带 expectedVersion；回填字段', () => {
    const create = buildContractForm('create', null, 'key-1', projects);
    expect(create).toMatchObject({ mode: 'create', title: '新建合同', action: '/finance/contracts', expectedVersion: null, idempotencyKey: 'key-1', submitLabel: '创建合同', cancelHref: '/finance/contracts' });
    expect(create.fields.map((f) => f.name)).toEqual(['code', 'name', 'contractType', 'counterparty', 'amount', 'startDate', 'endDate', 'status', 'projectId', 'description']);
    expect(create.fields.find((f) => f.name === 'status')?.value).toBe('active');
    expect(create.fields.find((f) => f.name === 'projectId')?.options[0]).toEqual({ value: '', label: '不关联项目', selected: true });
    const rec = toContractView(ctRow({ project_id: 'PRJ-ABCDEF123456', project_name: '影像设备更新项目' }), TODAY);
    const edit = buildContractForm('edit', rec, 'key-2', projects);
    expect(edit).toMatchObject({ mode: 'edit', title: '编辑合同：影像设备采购合同', action: `/finance/contracts/${rec.id}`, expectedVersion: 1, submitLabel: '保存修改', cancelHref: `/finance/contracts/${rec.id}` });
    expect(edit.fields.map((f) => f.name)).not.toContain('status');
    expect(edit.fields.find((f) => f.name === 'code')?.value).toBe('CT-2026-001');
    expect(edit.fields.find((f) => f.name === 'projectId')?.value).toBe('PRJ-ABCDEF123456');
    expect(edit.fields.find((f) => f.name === 'projectId')?.options[1]?.selected).toBe(true);
    expect(buildContractForm('edit', null, 'k').mode).toBe('create');
  });

  it('buildInvoiceForm / buildBudgetForm：新建/编辑字段与默认值', () => {
    const contracts = [{ value: 'CT-ABCDEF123456', label: 'CT-2026-001 · 合同' }];
    const ic = buildInvoiceForm('create', null, 'k', contracts);
    expect(ic).toMatchObject({ mode: 'create', title: '登记发票', action: '/finance/invoices', expectedVersion: null });
    expect(ic.fields.map((f) => f.name)).toEqual(['direction', 'invoiceNo', 'title', 'contractId', 'amountExclTax', 'taxRate', 'taxAmount', 'totalAmount', 'issueDate', 'remark']);
    expect(ic.fields.find((f) => f.name === 'direction')?.value).toBe('issued');
    expect(ic.fields.find((f) => f.name === 'taxRate')?.value).toBe('13.00');
    const irec = toInvoiceView(invRow({ contract_id: 'CT-ABCDEF123456', contract_code: 'CT-2026-001', contract_name: '合同' }));
    const ie = buildInvoiceForm('edit', irec, 'k2', contracts);
    expect(ie).toMatchObject({ mode: 'edit', title: '编辑发票：INV-2026-0001', expectedVersion: 1 });
    expect(ie.fields.find((f) => f.name === 'contractId')?.value).toBe('CT-ABCDEF123456');
    expect(ie.fields.find((f) => f.name === 'taxAmount')?.value).toBe('130.00');

    const bc = buildBudgetForm('create', null, 'k', projects, 2027);
    expect(bc.fields.map((f) => f.name)).toEqual(['code', 'name', 'year', 'department', 'projectId', 'category', 'amount', 'status', 'remark']);
    expect(bc.fields.find((f) => f.name === 'year')?.value).toBe('2027');
    expect(bc.fields.find((f) => f.name === 'status')?.value).toBe('draft');
    const brec = toBudgetView(bdgRow({ project_id: 'PRJ-ABCDEF123456', project_name: '影像设备更新项目' }));
    const be = buildBudgetForm('edit', brec, 'k3', projects);
    expect(be).toMatchObject({ mode: 'edit', title: '编辑预算：2026 年设备购置预算', expectedVersion: 2 });
    expect(be.fields.map((f) => f.name)).not.toContain('status');
    expect(be.fields.find((f) => f.name === 'projectId')?.options[1]?.selected).toBe(true);
  });

  it('buildAssetForm：13 个字段、编辑回填与关联设备', () => {
    const eq = [{ value: 'EQ-00000001', label: 'DR 主机' }];
    const create = buildAssetForm('create', null, 'k', eq);
    expect(create.fields.map((f) => f.name)).toEqual(['cardNo', 'name', 'category', 'originalValue', 'residualRate', 'usefulLifeYears', 'depreciationMethod', 'startDate', 'usingDepartment', 'responsiblePerson', 'equipmentId', 'status', 'remark']);
    expect(create.fields.find((f) => f.name === 'category')?.value).toBe('medical_equipment');
    expect(create.fields.find((f) => f.name === 'residualRate')?.value).toBe('5.00');
    expect(create.fields.find((f) => f.name === 'usefulLifeYears')?.value).toBe('5');
    const rec = toAssetView(faRow({ equipment_id: 'EQ-00000001', equipment_name: 'DR 主机' }));
    const edit = buildAssetForm('edit', rec, 'k2', eq);
    expect(edit).toMatchObject({ mode: 'edit', title: '编辑固定资产：彩色多普勒超声诊断仪', expectedVersion: 1 });
    expect(edit.fields.find((f) => f.name === 'equipmentId')?.value).toBe('EQ-00000001');
    expect(edit.fields.find((f) => f.name === 'equipmentId')?.options[1]?.selected).toBe(true);
  });

  it('行内子表单：合同变更/预算执行/折旧计提（锁定与可选资产）', () => {
    const chg = buildContractChangeForm('CT-ABCDEF123456', 'k1', TODAY);
    expect(chg).toMatchObject({ title: '新增变更记录', action: '/finance/contracts/CT-ABCDEF123456/changes', submitLabel: '保存变更记录', cancelHref: '/finance/contracts/CT-ABCDEF123456' });
    expect(chg.fields.find((f) => f.name === 'changeDate')?.value).toBe(TODAY);
    expect(chg.fields.find((f) => f.name === 'amountDelta')?.value).toBe('0.00');
    const ex = buildBudgetExecutionForm('BDG-ABCDEF123456', 'k2');
    expect(ex).toMatchObject({ action: '/finance/budgets/BDG-ABCDEF123456/executions', submitLabel: '登记执行' });
    expect(ex.fields.map((f) => f.name)).toEqual(['amount', 'note']);
    const dLocked = buildDepreciationForm('FA-ABCDEF123456', 'k3', '2026-07', [], true);
    expect(dLocked.fields.find((f) => f.name === 'assetId')).toMatchObject({ type: 'text', value: 'FA-ABCDEF123456', required: true });
    expect(dLocked.cancelHref).toBe('/finance/fixed-assets/FA-ABCDEF123456');
    const dFree = buildDepreciationForm('', 'k4', '2026-07', [{ value: 'FA-1', label: '超声仪' }], false);
    expect(dFree.fields.find((f) => f.name === 'assetId')).toMatchObject({ type: 'select', value: '' });
    expect(dFree.fields.find((f) => f.name === 'assetId')?.options[0]?.label).toBe('请选择固定资产');
    expect(dFree.cancelHref).toBe('/finance/depreciation');
  });

  it('列表筛选下拉：全部选项与当前值选中', () => {
    const c = buildContractFilterSelects({ contractType: 'maintenance_service', status: 'active' });
    expect(c.typeOptions[0]).toEqual({ value: '', label: '全部类型', selected: false });
    expect(c.typeOptions.find((o) => o.value === 'maintenance_service')?.selected).toBe(true);
    expect(c.statusOptions.find((o) => o.value === 'active')?.selected).toBe(true);
    expect(buildContractFilterSelects({}).typeOptions[0]?.selected).toBe(true);
    const inv = buildInvoiceFilterSelects({ direction: 'received', status: 'paid_archived', contractId: 'CT-1' }, [{ value: 'CT-1', label: '合同一' }]);
    expect(inv.directionOptions.find((o) => o.value === 'received')?.selected).toBe(true);
    expect(inv.statusOptions.find((o) => o.value === 'paid_archived')?.selected).toBe(true);
    expect(inv.contractOptions[0]?.label).toBe('全部合同');
    expect(inv.contractOptions[1]).toEqual({ value: 'CT-1', label: '合同一', selected: true });
    const bud = buildBudgetFilterSelects({ category: 'equipment', status: 'draft', year: '2026' }, ['2025', '2026']);
    expect(bud.yearOptions).toEqual([
      { value: '', label: '全部年度', selected: false },
      { value: '2025', label: '2025 年', selected: false },
      { value: '2026', label: '2026 年', selected: true },
    ]);
    expect(bud.categoryOptions.find((o) => o.value === 'equipment')?.selected).toBe(true);
    expect(bud.statusOptions.find((o) => o.value === 'draft')?.selected).toBe(true);
    const asset = buildAssetFilterSelects({ category: 'vehicle', status: 'idle' });
    expect(asset.categoryOptions.find((o) => o.value === 'vehicle')?.selected).toBe(true);
    expect(asset.statusOptions.find((o) => o.value === 'idle')?.selected).toBe(true);
    const dep = buildDepreciationFilterSelects({ assetId: 'FA-1' }, [{ value: 'FA-1', label: '超声仪' }]);
    expect(dep.assetOptions[0]).toEqual({ value: '', label: '全部资产', selected: false });
    expect(dep.assetOptions[1]).toEqual({ value: 'FA-1', label: '超声仪', selected: true });
  });
});


