/** terminals page-model / 服务构造单元测试（纯函数，无 DB/网络）：设备/批次/变动/盘点 VM 与公共工具。 */
import { describe, it, expect } from 'vitest';
import {
  applyRawValues,
  buildDeviceDetailVm,
  buildDeviceForm,
  buildDeviceListVm,
  buildPagination,
  dash,
  deviceStatusTone,
  enumOptions,
  hiddenFields,
  listCardFromRow,
  optionsWithSelected,
  rowsOptions,
  terminalsSubnav,
} from '../../server/modules/terminals/page-model.js';
import {
  batchTone,
  buildBatchDetailVm,
  buildBatchForm,
  buildBatchListVm,
  patchIntakeRowsText,
  toBatchCard,
} from '../../server/modules/terminals/vm-batch.js';
import {
  buildChangeDetailVm,
  buildChangeForm,
  buildChangeListVm,
  changeTone,
  toChangeCard,
} from '../../server/modules/terminals/vm-change.js';
import {
  buildInventoryDetailVm,
  buildInventoryForm,
  buildInventoryListVm,
  inventoryResultTone,
  inventoryTone,
  toInventoryCard,
} from '../../server/modules/terminals/vm-inventory.js';
import { newSsrKey, TerminalsService } from '../../server/modules/terminals/service.js';
import {
  toBatchView,
  toChangeView,
  toInventoryItemView,
  toInventoryView,
  toTerminalView,
} from '../../server/modules/terminals/view-model.js';
import { BATCH_ROW, CHANGE_ROW, DEVICE_ROW, INV_ROW, ITEM_ROW, OPTIONS } from './terminals-fixtures.js';

const DEVICE = toTerminalView(DEVICE_ROW);
const BATCH = toBatchView(BATCH_ROW);
const CHANGE = toChangeView(CHANGE_ROW);
const INV = toInventoryView(INV_ROW);
const ITEM = toInventoryItemView(ITEM_ROW);

describe('terminals page-model：公共工具与 tone', () => {
  it('hiddenFields / buildPagination / terminalsSubnav / dash / optionsWithSelected', () => {
    expect(hiddenFields(null, '')).toEqual([]);
    expect(hiddenFields(2, 'k1')).toEqual([
      { name: 'expectedVersion', value: '2' },
      { name: '_idempotencyKey', value: 'k1' },
    ]);
    expect(hiddenFields(1, '', [{ name: 'x', value: 'y' }])).toEqual([
      { name: 'x', value: 'y' },
      { name: 'expectedVersion', value: '1' },
    ]);

    const pg1 = buildPagination('/terminals', { q: 'PC', status: '' }, 1, 2, 5);
    expect(pg1).toMatchObject({ page: 1, pageSize: 2, totalPages: 3, total: 5, hasPrev: false, hasNext: true });
    expect(pg1.prevHref).toBe('/terminals?q=PC&page=1');
    expect(pg1.nextHref).toBe('/terminals?q=PC&page=2');
    const pg2 = buildPagination('/terminals', { q: undefined, deviceType: 'pda' }, 3, 2, 5);
    expect(pg2).toMatchObject({ hasPrev: true, hasNext: false });
    expect(pg2.nextHref).toBe('/terminals?deviceType=pda&page=3');
    expect(buildPagination('/x', {}, 1, 20, 0)).toMatchObject({ totalPages: 1, hasPrev: false, hasNext: false });

    const nav = terminalsSubnav('batches');
    expect(nav.map((n) => n.href)).toEqual(['/terminals', '/terminals/intake-batches', '/terminals/changes', '/terminals/inventories']);
    expect(nav.filter((n) => n.current).map((n) => n.label)).toEqual(['验收入库批次']);

    expect(dash('x')).toBe('x');
    expect(dash('')).toBe('—');
    expect(dash(null)).toBe('—');
    expect(dash(undefined)).toBe('—');

    expect(optionsWithSelected([{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], 'b')).toEqual([
      { value: 'a', label: 'A', selected: false },
      { value: 'b', label: 'B', selected: true },
    ]);
  });

  it('enumOptions / rowsOptions：空标签项、选中标记与回退文案', () => {
    const en = enumOptions(['a', 'b'], { a: '甲' }, 'b', '全部');
    expect(en).toEqual([
      { value: '', label: '全部', selected: false },
      { value: 'a', label: '甲', selected: false },
      { value: 'b', label: 'b', selected: true },
    ]);
    expect(enumOptions(['a'], {}, '')[0]).toEqual({ value: 'a', label: 'a', selected: false });

    const rows = rowsOptions(OPTIONS.departments, 'DEP-ABCDEF123456', '未指定');
    expect(rows).toEqual([
      { value: '', label: '未指定', selected: false },
      { value: 'DEP-ABCDEF123456', label: '影像科', selected: true },
    ]);
    expect(rowsOptions(OPTIONS.departments, '', '')[0]!.value).toBe('DEP-ABCDEF123456');
    expect(rowsOptions(OPTIONS.categories, 'nope', '请选择')[0]).toEqual({ value: '', label: '请选择', selected: false });
  });

  it('tone 函数：设备/批次/变动/盘点/盘点结果', () => {
    expect(deviceStatusTone('in_stock')).toBe('ok');
    expect(deviceStatusTone('in_use')).toBe('ok');
    expect(deviceStatusTone('under_repair')).toBe('warn');
    expect(deviceStatusTone('borrowed')).toBe('warn');
    expect(deviceStatusTone('retired')).toBe('muted');
    expect(batchTone('completed')).toBe('ok');
    expect(batchTone('draft')).toBe('warn');
    expect(batchTone('cancelled')).toBe('muted');
    expect(changeTone('approved')).toBe('ok');
    expect(changeTone('pending')).toBe('warn');
    expect(changeTone('rejected')).toBe('danger');
    expect(changeTone('cancelled')).toBe('muted');
    expect(inventoryTone('completed')).toBe('ok');
    expect(inventoryTone('in_progress')).toBe('warn');
    expect(inventoryTone('draft')).toBe('warn');
    expect(inventoryTone('cancelled')).toBe('muted');
    expect(inventoryResultTone('matched')).toBe('ok');
    expect(inventoryResultTone('missing')).toBe('danger');
    expect(inventoryResultTone('mismatch')).toBe('warn');
    expect(inventoryResultTone('surplus')).toBe('warn');
    expect(inventoryResultTone('pending')).toBe('muted');
  });
});

describe('terminals page-model：设备子域', () => {
  it('buildDeviceListVm：canWrite 控制 createHref；筛选 5 项；卡片与分页', () => {
    const w = buildDeviceListVm({
      rows: [DEVICE],
      total: 21,
      filter: { q: 'PC', deviceType: 'desktop', categoryId: 'term_desktop', departmentId: 'DEP-ABCDEF123456', status: 'in_use' },
      page: 2,
      pageSize: 20,
      opts: OPTIONS,
      canWrite: true,
      principalName: 'it_engineer',
    });
    expect(w.createHref).toBe('/terminals/new');
    expect(w.heading).toBe('终端台账');
    expect(w.lead).toContain('共 21 条');
    expect(w.summary).toBeUndefined();
    expect(w.extraLinks).toEqual([
      { href: '/api/v2/terminals/export?q=PC&deviceType=desktop&categoryId=term_desktop&departmentId=DEP-ABCDEF123456&status=in_use', label: '导出 CSV' },
    ]);
    expect(w.filters.map((f) => f.name)).toEqual(['q', 'deviceType', 'categoryId', 'departmentId', 'status']);
    expect(w.filters[0]).toMatchObject({ value: 'PC', type: 'search' });
    expect(w.filters[1]!.options.find((o) => o.selected)?.value).toBe('desktop');
    expect(w.filters[2]!.options.find((o) => o.selected)?.value).toBe('term_desktop');
    expect(w.filters[3]!.options.find((o) => o.selected)?.value).toBe('DEP-ABCDEF123456');
    expect(w.filters[4]!.options.find((o) => o.selected)?.value).toBe('in_use');
    expect(w.subnav.find((n) => n.current)?.href).toBe('/terminals');
    expect(w.cards).toHaveLength(1);
    expect(w.cards[0]).toMatchObject({ href: `/terminals/${DEVICE.id}`, title: '影像科工作站', editHref: `/terminals/${DEVICE.id}/edit` });
    expect(w.pagination).toMatchObject({ page: 2, hasPrev: true, hasNext: false, total: 21 });
    expect(w.pagination.prevHref).toContain('status=in_use');
    expect(w.pagination.prevHref).toContain('page=1');

    const r = buildDeviceListVm({ rows: [], total: 0, filter: {}, page: 1, pageSize: 20, opts: OPTIONS, canWrite: false, principalName: 'it_viewer' });
    expect(r.createHref).toBe('');
    expect(r.extraLinks).toEqual([{ href: '/api/v2/terminals/export', label: '导出 CSV' }]);
    expect(r.cards).toEqual([]);
    expect(r.filters[1]!.options[0]).toMatchObject({ value: '', label: '全部类型', selected: true });
    expect(listCardFromRow({ ...DEVICE, departmentName: null, responsibleStaffName: null, ipAddress: '', location: '' }).kv[1]!.value).toBe('—');
  });

  it('buildDeviceForm：create / edit 只读 assetCode、隐藏字段与追加 comment', () => {
    const create = buildDeviceForm('create', null, OPTIONS, 'k-create');
    expect(create).toMatchObject({ title: '新增终端设备', action: '/terminals', submitLabel: '新增终端设备', cancelHref: '/terminals' });
    expect(create.hiddenFields).toEqual([{ name: '_idempotencyKey', value: 'k-create' }]);
    const cAsset = create.fields.find((f) => f.name === 'assetCode');
    expect(cAsset).toMatchObject({ value: '', required: true, readOnly: false });
    expect(create.fields.some((f) => f.name === 'comment')).toBe(false);
    expect(create.fields.find((f) => f.name === 'deviceType')?.value).toBe('other');
    expect(create.fields.find((f) => f.name === 'status')?.value).toBe('in_stock');
    expect(create.fields.find((f) => f.name === 'intakeBatchId')?.options.map((o) => o.value)).toEqual(['', 'TEB-ABCDEF12345678901234']);

    const edit = buildDeviceForm('edit', DEVICE, OPTIONS, 'k-edit');
    expect(edit).toMatchObject({ title: '编辑终端设备：影像科工作站', action: `/terminals/${DEVICE.id}`, submitLabel: '保存修改', cancelHref: `/terminals/${DEVICE.id}` });
    expect(edit.hiddenFields).toEqual([
      { name: 'expectedVersion', value: '2' },
      { name: '_idempotencyKey', value: 'k-edit' },
    ]);
    expect(edit.fields.find((f) => f.name === 'assetCode')).toMatchObject({ value: 'TRM-PC-001', readOnly: true });
    expect(edit.fields.find((f) => f.name === 'comment')).toMatchObject({ value: '', type: 'textarea' });
    expect(edit.fields.find((f) => f.name === 'departmentId')?.options.find((o) => o.selected)?.value).toBe('DEP-ABCDEF123456');
    // 传入 mode=edit 但无记录时退化为 create
    expect(buildDeviceForm('edit', null, OPTIONS, 'k').title).toBe('新增终端设备');
  });

  it('buildDeviceDetailVm：canWrite 控制动作/编辑链接/只读提示；履历 section 行', () => {
    const history = [{
      id: 1, terminalDeviceId: DEVICE.id, deviceVersion: 1, action: 'create', actionLabel: '新增入库',
      fromStatus: null, fromStatusLabel: '', toStatus: 'in_stock', toStatusLabel: '在库',
      operatorId: 'USR-T-ENG', operatorName: 'it_engineer', comment: '入库', decidedAt: '2026-01-02 11:04',
    }];
    const w = buildDeviceDetailVm({ device: DEVICE, history, canWrite: true, amountLabel: '¥5200.00', key: 'k1' });
    expect(w.heading).toBe('影像科工作站');
    expect(w.lead).toContain('资产编码 TRM-PC-001');
    expect(w.lead).toContain('版本 v2');
    expect(w.readOnlyNotice).toBe('');
    expect(w.editHref).toBe(`/terminals/${DEVICE.id}/edit`);
    expect(w.actions).toHaveLength(1);
    expect(w.actions[0]).toMatchObject({ key: 'status', action: `/terminals/${DEVICE.id}/status`, submitLabel: '提交状态变更' });
    expect(w.actions[0]!.hiddenFields[0]).toEqual({ name: 'expectedVersion', value: '2' });
    expect(w.links.map((l) => l.href)).toContain(`/terminals/intake-batches/${DEVICE.intakeBatchId}`);
    expect(w.links.map((l) => l.href)).toContain(`/terminals/changes/new?deviceId=${DEVICE.id}`);
    expect(w.sections[0]!.title).toBe('设备履历（1）');
    expect(w.sections[0]!.rows[0]!.cells).toEqual(['2026-01-02 11:04', '新增入库', '在库', 'v1', 'it_engineer', '入库']);
    expect(w.kv.find((k) => k.label === '采购金额')?.value).toBe('¥5200.00');

    const ro = buildDeviceDetailVm({ device: { ...DEVICE, intakeBatchId: null, intakeBatchNo: null }, history: [], canWrite: false, amountLabel: '', key: 'k2' });
    expect(ro.readOnlyNotice).toContain('只读权限');
    expect(ro.actions).toEqual([]);
    expect(ro.editHref).toBeNull();
    expect(ro.links.map((l) => l.href)).not.toContain('/terminals/intake-batches/null');
    expect(ro.kv.find((k) => k.label === '采购金额')?.value).toBe('—');
    expect(ro.sections[0]!.rows).toEqual([]);
  });
});

describe('terminals page-model：批次 / 变动单 / 盘点单子域', () => {
  it('批次：列表/表单/详情（draft+canWrite 两动作；completed 无动作；只读提示）', () => {
    const list = buildBatchListVm({ rows: [BATCH], total: 1, filter: { q: 'TEB', status: 'draft' }, page: 1, pageSize: 20, canWrite: true, principalName: 'it_engineer' });
    expect(list.createHref).toBe('/terminals/intake-batches/new');
    expect(list.filters.map((f) => f.name)).toEqual(['q', 'status']);
    expect(list.cards[0]).toMatchObject({ href: `/terminals/intake-batches/${BATCH.id}`, title: 'TEB-2025-001', editHref: null });
    expect(toBatchCard(BATCH).kv.find((k) => k.label === '金额合计')?.value).toBe('10400.00');
    expect(buildBatchListVm({ rows: [], total: 0, filter: {}, page: 1, pageSize: 20, canWrite: false, principalName: 'v' }).createHref).toBe('');

    const form = buildBatchForm({ departments: OPTIONS.departments, suppliers: OPTIONS.suppliers }, 'kb');
    expect(form).toMatchObject({ title: '新建验收入库批次', action: '/terminals/intake-batches', submitLabel: '创建批次' });
    expect(form.fields.map((f) => f.name)).toEqual(['batchNo', 'intakeDate', 'supplierId', 'departmentId', 'remark']);
    expect(form.hiddenFields).toEqual([{ name: '_idempotencyKey', value: 'kb' }]);

    const devices = [{ id: DEVICE.id, assetCode: 'TRM-PC-001', name: '影像科工作站', statusLabel: '在用', deviceTypeLabel: '台式电脑' }];
    const detail = buildBatchDetailVm({ batch: BATCH, devices, canWrite: true, key: 'k1' });
    expect(detail.heading).toBe('TEB-2025-001');
    expect(detail.actions.map((a) => a.key)).toEqual(['complete', 'cancel']);
    expect(detail.actions[0]!.action).toBe(`/terminals/intake-batches/${BATCH.id}/complete`);
    expect(detail.actions[1]).toMatchObject({ danger: true, action: `/terminals/intake-batches/${BATCH.id}/cancel` });
    expect(detail.sections[0]).toMatchObject({ title: '关联设备（1）', columns: ['资产编码', '设备名称', '类型', '状态'] });
    expect(detail.sections[0]!.rows[0]!.cells).toEqual(['TRM-PC-001', '影像科工作站', '台式电脑', '在用']);
    expect(detail.readOnlyNotice).toBe('');

    const completed = buildBatchDetailVm({ batch: { ...BATCH, status: 'completed' }, devices: [], canWrite: true, key: 'k2' });
    expect(completed.actions).toEqual([]);
    expect(completed.sections[0]).toMatchObject({ title: '关联设备（0）', emptyText: '暂无关联设备。' });
    const ro = buildBatchDetailVm({ batch: BATCH, devices: [], canWrite: false, key: 'k3' });
    expect(ro.actions).toEqual([]);
    expect(ro.readOnlyNotice).toContain('只读权限');
    expect(ro.intakeForm).toBeNull();
  });

  it('buildDeviceListVm 合计条与 buildBatchDetailVm 批量入库表单：仅草稿+可写展示；回填 rowsText 保留其他字段', () => {
    const w = buildDeviceListVm({ rows: [DEVICE], total: 3, filter: { status: 'in_use', q: '' }, page: 1, pageSize: 20, opts: OPTIONS, canWrite: false, principalName: 'it_viewer', summary: { total: 3, activeCount: 2, totalAmount: '15600.5' } });
    expect(w.summary).toEqual({ total: 3, activeCount: 2, totalAmountLabel: '¥15600.50', text: '共 3 条 · 采购金额合计 ¥15600.50' });
    expect(w.extraLinks[0]?.href).toBe('/api/v2/terminals/export?status=in_use');
    expect(buildDeviceListVm({ rows: [], total: 0, filter: {}, page: 1, pageSize: 20, opts: OPTIONS, canWrite: false, principalName: 'v', summary: { total: 0, activeCount: 0, totalAmount: '0' } }).summary?.text).toBe('共 0 条 · 采购金额合计 ¥0.00');
    const detail = buildBatchDetailVm({ batch: BATCH, devices: [], canWrite: true, key: 'k-intake' });
    expect(detail.intakeForm).toMatchObject({ action: `/terminals/intake-batches/${BATCH.id}/intake`, expectedVersion: BATCH.version, idempotencyKey: 'k-intake-intake', rowsText: '', submitLabel: '批量入库' });
    expect(detail.intakeForm?.columnHint).toContain('资产编码, 设备名称, 设备分类编码, 设备类型, 主机名, IP 地址, MAC 地址, 操作系统, 规格, 型号, 序列号, 生产厂家, 采购金额, 采购日期, 保修截止日期, 存放位置, 备注');
    expect(detail.intakeForm?.hint).toContain('设备类型');
    expect(patchIntakeRowsText(detail.intakeForm, 'TRM-1, PC, term_desktop')).toMatchObject({ rowsText: 'TRM-1, PC, term_desktop', expectedVersion: BATCH.version });
    expect(patchIntakeRowsText(detail.intakeForm, 123)).toBe(detail.intakeForm);
    expect(patchIntakeRowsText(null, 'x')).toBeNull();
    expect(buildBatchDetailVm({ batch: { ...BATCH, status: 'completed' }, devices: [], canWrite: true, key: 'k4' }).intakeForm).toBeNull();
    expect(buildBatchDetailVm({ batch: BATCH, devices: [], canWrite: false, key: 'k5' }).intakeForm).toBeNull();
  });

  it('变动单：列表/表单（预选设备）/详情（pending+canWrite 三动作；approved 无动作）', () => {
    const list = buildChangeListVm({ rows: [CHANGE], total: 1, filter: { q: '', changeType: 'transfer', status: 'pending' }, page: 1, pageSize: 20, canWrite: true, principalName: 'it_engineer' });
    expect(list.createHref).toBe('/terminals/changes/new');
    expect(list.filters.map((f) => f.name)).toEqual(['q', 'changeType', 'status']);
    expect(list.cards[0]).toMatchObject({ href: `/terminals/changes/${CHANGE.id}`, title: '科室调拨 · 影像科工作站', editHref: null });
    expect(toChangeCard(CHANGE).badges).toEqual(['TRM-PC-001', '科室调拨']);
    expect(buildChangeListVm({ rows: [], total: 0, filter: {}, page: 1, pageSize: 20, canWrite: false, principalName: 'v' }).createHref).toBe('');

    const form = buildChangeForm({ departments: OPTIONS.departments, staff: OPTIONS.staff, devices: OPTIONS.devices, preselectDeviceId: DEVICE.id }, 'kc');
    expect(form).toMatchObject({ title: '发起变动单', action: '/terminals/changes', submitLabel: '提交变动单' });
    expect(form.fields.map((f) => f.name)).toEqual(['deviceId', 'changeType', 'toDepartmentId', 'toStaffId', 'reason']);
    expect(form.fields[0]!.options).toEqual([{ value: DEVICE.id, label: 'TRM-PC-001 · 影像科工作站', selected: true }]);
    expect(form.fields[1]!.value).toBe('transfer');
    expect(buildChangeForm({ departments: [], staff: [], devices: OPTIONS.devices }, 'kc2').fields[0]!.options[0]!.selected).toBe(false);

    const detail = buildChangeDetailVm({ change: CHANGE, canWrite: true, key: 'k1' });
    expect(detail.heading).toBe('科室调拨 · 影像科工作站');
    expect(detail.lead).toContain('TRM-PC-001');
    expect(detail.actions.map((a) => a.key)).toEqual(['approve', 'reject', 'cancel']);
    expect(detail.actions.map((a) => a.action)).toEqual([
      `/terminals/changes/${CHANGE.id}/approve`,
      `/terminals/changes/${CHANGE.id}/reject`,
      `/terminals/changes/${CHANGE.id}/cancel`,
    ]);
    expect(detail.actions.map((a) => a.submitLabel)).toEqual(['批准', '驳回', '取消变动单']);
    expect(detail.actions[0]!.fields[0]).toMatchObject({ name: 'comment', type: 'textarea' });
    expect(detail.actions[0]!.hiddenFields[0]).toEqual({ name: 'expectedVersion', value: '1' });
    expect(detail.links).toEqual([{ href: `/terminals/${DEVICE.id}`, label: '查看设备', primary: false }]);
    expect(detail.kv.find((k) => k.label === '审批意见')?.value).toBe('—');
    expect(detail.readOnlyNotice).toBe('');

    expect(buildChangeDetailVm({ change: { ...CHANGE, status: 'approved' }, canWrite: true, key: 'k2' }).actions).toEqual([]);
    const ro = buildChangeDetailVm({ change: CHANGE, canWrite: false, key: 'k3' });
    expect(ro.actions).toEqual([]);
    expect(ro.readOnlyNotice).toContain('只读权限');
  });

  it('盘点单：列表/表单/详情（draft→start/cancel；in_progress→complete/cancel+明细可编辑；completed 无动作）', () => {
    const list = buildInventoryListVm({ rows: [INV], total: 1, filter: { q: '盘点', status: 'in_progress', departmentId: '' }, page: 1, pageSize: 20, departments: OPTIONS.departments, canWrite: true, principalName: 'it_engineer' });
    expect(list.createHref).toBe('/terminals/inventories/new');
    expect(list.filters.map((f) => f.name)).toEqual(['q', 'status', 'departmentId']);
    expect(list.cards[0]).toMatchObject({ href: `/terminals/inventories/${INV.id}`, title: '2027Q1 终端盘点', editHref: null });
    expect(list.cards[0]!.badges).toEqual(['盘点 1/3']);
    expect(toInventoryCard(INV).kv.find((k) => k.label === '账实相符')?.value).toBe('1');
    expect(buildInventoryListVm({ rows: [], total: 0, filter: {}, page: 1, pageSize: 20, departments: [], canWrite: false, principalName: 'v' }).createHref).toBe('');

    const form = buildInventoryForm({ departments: OPTIONS.departments }, 'ki');
    expect(form).toMatchObject({ title: '新建盘点单', action: '/terminals/inventories', submitLabel: '创建盘点单' });
    expect(form.fields.map((f) => f.name)).toEqual(['title', 'departmentId', 'remark']);
    expect(form.hiddenFields).toEqual([{ name: '_idempotencyKey', value: 'ki' }]);

    const progress = buildInventoryDetailVm({ inventory: INV, items: [ITEM], canWrite: true, key: 'k1' });
    expect(progress.heading).toBe('2027Q1 终端盘点');
    expect(progress.actions.map((a) => a.key)).toEqual(['complete', 'cancel']);
    expect(progress.actions[0]!.action).toBe(`/terminals/inventories/${INV.id}/complete`);
    expect(progress.items[0]).toMatchObject({ canEdit: true, updateAction: `/terminals/inventories/${INV.id}/items/10`, resultTone: 'ok' });
    expect(progress.items[0]!.resultOptions.find((o) => o.selected)?.value).toBe('matched');
    expect(progress.sections[0]!.rows[0]!.cells).toEqual(['TRM-PC-001', '影像科工作站', '台式电脑', '影像科', '影像科 1 室', '账实相符', 'it_engineer', '—']);
    expect(progress.itemsTitle).toContain('已盘 1 / 共 3');
    expect(progress.readOnlyNotice).toBe('');

    const draft = buildInventoryDetailVm({ inventory: { ...INV, status: 'draft', itemTotal: 0, itemChecked: 0 }, items: [], canWrite: true, key: 'k2' });
    expect(draft.actions.map((a) => a.key)).toEqual(['start', 'cancel']);
    expect(draft.actions[0]!.action).toBe(`/terminals/inventories/${INV.id}/start`);
    expect(draft.itemsEmptyText).toBe('尚未开始盘点（开始盘点后生成明细）。');
    expect(draft.sections[0]!.emptyText).toBe('尚未开始盘点（开始盘点后生成明细）。');

    const completed = buildInventoryDetailVm({ inventory: { ...INV, status: 'completed' }, items: [ITEM], canWrite: true, key: 'k3' });
    expect(completed.actions).toEqual([]);
    expect(completed.items[0]!.canEdit).toBe(false);

    const ro = buildInventoryDetailVm({ inventory: INV, items: [ITEM], canWrite: false, key: 'k4' });
    expect(ro.actions).toEqual([]);
    expect(ro.items[0]!.canEdit).toBe(false);
    expect(ro.readOnlyNotice).toBe('当前账号为只读权限，不能开始/登记/完成盘点。');
  });
});

describe('terminals page-model：applyRawValues 与 TerminalsService 构造', () => {
  it('applyRawValues：保留只读字段、回填文本/选择项并同步 selected；非对象/非字符串忽略', () => {
    const form = buildDeviceForm('edit', DEVICE, OPTIONS, 'k');
    const next = applyRawValues(form, { assetCode: 'HACK', name: ' 新名称 ', status: 'under_repair', purchaseAmount: 123, unknown: 'x' });
    expect(next.fields.find((f) => f.name === 'assetCode')?.value).toBe('TRM-PC-001');
    expect(next.fields.find((f) => f.name === 'name')?.value).toBe(' 新名称 ');
    expect(next.fields.find((f) => f.name === 'status')?.value).toBe('under_repair');
    expect(next.fields.find((f) => f.name === 'status')?.options.find((o) => o.selected)?.value).toBe('under_repair');
    expect(next.fields.find((f) => f.name === 'purchaseAmount')?.value).toBe('5200.00');
    expect(next.hiddenFields).toEqual(form.hiddenFields);
    expect(applyRawValues(form, null).fields).toEqual(form.fields);
    expect(applyRawValues(form, 'raw').fields).toEqual(form.fields);
  });

  it('TerminalsService 构造不访问 DB；db() 在 pool 缺失时抛 SERVICE_UNAVAILABLE；newSsrKey 前缀 ssr-', () => {
    const svc = new TerminalsService({ pool: undefined as never });
    expect(svc).toBeInstanceOf(TerminalsService);
    let caught: unknown;
    try {
      svc.db();
    } catch (err) {
      caught = err;
    }
    expect(caught).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    const k1 = newSsrKey();
    const k2 = newSsrKey();
    expect(k1).toMatch(/^ssr-[0-9a-f-]{36}$/);
    expect(k1).not.toBe(k2);
  });
});
