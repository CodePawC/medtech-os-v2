/**
 * equipment 入库批次 SSR 页面视图模型单元测试（P6）：
 * page-model-batch（toBatchRowVm / buildBatchFilterSelects / buildBatchPagination / buildBatchFormVm /
 * buildBatchActions / buildBatchIntakeForm / buildBatchDetailVm / patchIntakeRowsText / summarizeIntakeRows）与
 * page-model 批次扩展（筛选项 batchOptions / 分页 intakeBatchId / 表单下拉 / 详情链接）。不访问 DB / 网络。
 */
import { describe, it, expect } from 'vitest';
import { parseIntakeRows } from '../../server/modules/equipment/schema-batch.js';
import { toBatchView, toEquipmentView } from '../../server/modules/equipment/view-model.js';
import {
  batchStatusToneOf,
  buildBatchActions,
  buildBatchDetailVm,
  buildBatchFilterSelects,
  buildBatchFormVm,
  buildBatchIntakeForm,
  buildBatchPagination,
  patchIntakeRowsText,
  summarizeIntakeRows,
  toBatchRowVm,
} from '../../server/modules/equipment/page-model-batch.js';
import {
  buildEquipmentDetailVm,
  buildEquipmentForm,
  buildEquipmentPagination,
  buildFilterSelects,
  toEquipmentRowVm,
} from '../../server/modules/equipment/page-model.js';
import type { BatchRow } from '../../server/modules/equipment/repository-batch.js';
import type { BatchView } from '../../server/modules/equipment/schema-batch.js';
import type { EquipmentRow } from '../../server/modules/equipment/repository.js';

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

const EQ_ROW: EquipmentRow = {
  id: 'EQ-ABCDEF1234567890ABCD',
  asset_code: 'EQ-DR-001',
  name: 'DR 主机',
  category_id: 'imaging',
  category_name: '影像设备',
  department_id: null,
  department_name: null,
  supplier_id: null,
  supplier_name: null,
  responsible_staff_id: null,
  responsible_staff_name: null,
  model: 'X-100',
  serial_no: '',
  manufacturer: '',
  status: 'in_stock',
  location: '',
  purchase_amount: '120000.50',
  purchased_at: null,
  warranty_until: null,
  intake_batch_id: BATCH_ROW.id,
  intake_batch_no: BATCH_ROW.batch_no,
  remark: '',
  version: 1,
  created_at: NOW,
  updated_at: NOW,
};

const OPTS = {
  departments: [{ id: 'DEP-ABCDEF123456', name: '影像科' }],
  suppliers: [{ id: 'SUP-ABCDEF123456', name: '某医疗设备公司' }],
};

describe('batch page-model：列表/表单/详情 VM 纯函数', () => {
  it('batchStatusToneOf：draft → info、completed → ok、cancelled/未知 → muted', () => {
    expect(batchStatusToneOf('draft')).toBe('info');
    expect(batchStatusToneOf('completed')).toBe('ok');
    expect(batchStatusToneOf('cancelled')).toBe('muted');
    expect(batchStatusToneOf('other')).toBe('muted');
  });

  it('toBatchRowVm：状态色调、合计金额标签、详情链接', () => {
    const row = toBatchRowVm(BATCH, '¥240000.50');
    expect(row).toMatchObject({
      batchNo: 'MEB-20260102-ABC123',
      intakeDate: '2026-01-02',
      supplierName: '某医疗设备公司',
      departmentName: '影像科',
      itemCount: 2,
      totalAmountLabel: '¥240000.50',
      statusLabel: '草稿',
      statusTone: 'info',
      detailHref: `/equipment/intake-batches/${BATCH.id}`,
    });
    expect(toBatchRowVm({ ...BATCH, supplierName: null, departmentName: null }, '¥0.00')).toMatchObject({ supplierName: '—', departmentName: '—' });
    expect(toBatchRowVm({ ...BATCH, status: 'completed' }, '¥0.00').statusTone).toBe('ok');
    expect(toBatchRowVm({ ...BATCH, status: 'cancelled' }, '¥0.00').statusTone).toBe('muted');
  });

  it('buildBatchFilterSelects / buildBatchPagination：全部状态 + 选中项；保留 q/status', () => {
    expect(buildBatchFilterSelects({}).statusOptions).toEqual([
      { value: '', label: '全部状态', selected: true },
      { value: 'draft', label: '草稿', selected: false },
      { value: 'completed', label: '已完成', selected: false },
      { value: 'cancelled', label: '已取消', selected: false },
    ]);
    expect(buildBatchFilterSelects({ status: 'draft' }).statusOptions.find((o) => o.value === 'draft')).toEqual({ value: 'draft', label: '草稿', selected: true });
    const p = buildBatchPagination({ q: 'MEB', status: 'draft', page: 2, pageSize: 20, total: 45 });
    expect(p).toMatchObject({ page: 2, totalPages: 3, total: 45, hasPrev: true, hasNext: true });
    expect(p.prevHref).toBe('/equipment/intake-batches?q=MEB&status=draft&page=1');
    expect(p.nextHref).toBe('/equipment/intake-batches?q=MEB&status=draft&page=3');
    const one = buildBatchPagination({ page: 1, pageSize: 20, total: 0 });
    expect(one).toMatchObject({ totalPages: 1, hasPrev: false, hasNext: false, nextHref: '/equipment/intake-batches?page=1' });
  });

  it('buildBatchFormVm：批次号/入库日期/供应商/科室/备注 字段与下拉选项', () => {
    const form = buildBatchFormVm(OPTS, 'ssr-b1');
    expect(form).toMatchObject({
      mode: 'create',
      title: '新建入库批次',
      action: '/equipment/intake-batches',
      expectedVersion: null,
      idempotencyKey: 'ssr-b1',
      cancelHref: '/equipment/intake-batches',
    });
    expect(form.fields.map((f) => f.name)).toEqual(['batchNo', 'intakeDate', 'supplierId', 'departmentId', 'remark']);
    expect(form.fields.find((f) => f.name === 'intakeDate')).toMatchObject({ type: 'date', required: true });
    expect(form.fields.find((f) => f.name === 'supplierId')?.options).toEqual([
      { value: '', label: '未指定供应商', selected: true },
      { value: 'SUP-ABCDEF123456', label: '某医疗设备公司', selected: false },
    ]);
    expect(form.fields.find((f) => f.name === 'departmentId')?.options[0]).toEqual({ value: '', label: '未指定科室', selected: true });
    expect(form.fields.find((f) => f.name === 'remark')).toMatchObject({ type: 'textarea', maxLength: 2000 });
  });

  it('buildBatchActions / buildBatchIntakeForm：仅草稿且可写时出现', () => {
    expect(buildBatchActions(BATCH, true, 'seed')).toEqual([
      { action: 'complete', label: '完成批次', primary: true, key: 'seed-complete' },
      { action: 'cancel', label: '取消批次', primary: false, key: 'seed-cancel' },
    ]);
    expect(buildBatchActions(BATCH, false, 'seed')).toEqual([]);
    expect(buildBatchActions({ ...BATCH, status: 'completed' }, true, 'seed')).toEqual([]);
    const intake = buildBatchIntakeForm(BATCH, true, 'seed');
    expect(intake).toMatchObject({
      action: `/equipment/intake-batches/${BATCH.id}/intake`,
      expectedVersion: 1,
      idempotencyKey: 'seed-intake',
      rowsText: '',
    });
    expect(buildBatchIntakeForm(BATCH, false, 'seed')).toBeNull();
    expect(buildBatchIntakeForm({ ...BATCH, status: 'cancelled' }, true, 'seed')).toBeNull();
  });

  it('buildBatchDetailVm：草稿可写有动作与入库表单；非草稿/只读无动作；patchIntakeRowsText 回填', () => {
    const equipment = [toEquipmentRowVm(toEquipmentView(EQ_ROW))];
    const draft = buildBatchDetailVm({ batch: BATCH, equipment, canWrite: true, totalAmountLabel: '¥240000.50', keySeed: 'seed' });
    expect(draft).toMatchObject({
      statusTone: 'info',
      totalAmountLabel: '¥240000.50',
      equipmentCount: 1,
      canWrite: true,
      isDraft: true,
      showIntakeForm: true,
      backHref: '/equipment/intake-batches',
      equipmentListHref: `/equipment?intakeBatchId=${encodeURIComponent(BATCH.id)}`,
    });
    expect(draft.statusActions).toHaveLength(2);
    expect(draft.intakeForm).not.toBeNull();

    const readonly = buildBatchDetailVm({ batch: BATCH, equipment: [], canWrite: false, totalAmountLabel: '¥0.00', keySeed: 'seed' });
    expect(readonly).toMatchObject({ showIntakeForm: false, intakeForm: null, equipmentCount: 0 });
    expect(readonly.statusActions).toEqual([]);

    const done = buildBatchDetailVm({ batch: { ...BATCH, status: 'completed', statusLabel: '已完成' }, equipment, canWrite: true, totalAmountLabel: '¥240000.50', keySeed: 'seed' });
    expect(done).toMatchObject({ statusTone: 'ok', isDraft: false, showIntakeForm: false, intakeForm: null });
    expect(done.statusActions).toEqual([]);

    const patched = patchIntakeRowsText(draft.intakeForm, 'EQ-1, DR, imaging');
    expect(patched?.rowsText).toBe('EQ-1, DR, imaging');
    expect(patchIntakeRowsText(draft.intakeForm, 123)).toBe(draft.intakeForm);
    expect(patchIntakeRowsText(null, 'x')).toBeNull();
  });

  it('summarizeIntakeRows：行号 + 资产编码/名称摘要', () => {
    const res = parseIntakeRows('EQ-DR-401, DR 主机, imaging\nEQ-CT-402, CT 主机, imaging');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(summarizeIntakeRows(res.rows)).toEqual(['第 1 行：EQ-DR-401 DR 主机', '第 2 行：EQ-CT-402 CT 主机']);
  });
});

describe('equipment page-model 批次扩展：筛选项/分页/表单/详情链接', () => {
  const EQ_OPTS = {
    categories: [{ id: 'imaging', name: '影像设备' }],
    departments: [{ id: 'DEP-ABCDEF123456', name: '影像科' }],
    suppliers: [{ id: 'SUP-ABCDEF123456', name: '某医疗设备公司' }],
    staff: [{ id: 'STF-ABCDEF123456', name: '李四' }],
    batches: [
      { id: BATCH.id, name: 'MEB-20260102-ABC123（草稿）' },
      { id: 'MEB-ZZZZZZ123456', name: 'MEB-20260101-ZZZZZZ（已完成）' },
    ],
  };

  it('buildFilterSelects：batchOptions 全部批次 + 选中项；无 batches 时只有全部批次', () => {
    const s = buildFilterSelects({ intakeBatchId: 'MEB-ZZZZZZ123456' }, EQ_OPTS);
    expect(s.batchOptions).toEqual([
      { value: '', label: '全部批次', selected: false },
      { value: BATCH.id, label: 'MEB-20260102-ABC123（草稿）', selected: false },
      { value: 'MEB-ZZZZZZ123456', label: 'MEB-20260101-ZZZZZZ（已完成）', selected: true },
    ]);
    expect(buildFilterSelects({}, { ...EQ_OPTS, batches: undefined }).batchOptions).toEqual([{ value: '', label: '全部批次', selected: true }]);
  });

  it('buildEquipmentPagination：intakeBatchId 仅存在时追加到链接', () => {
    const p = buildEquipmentPagination({ q: 'DR', intakeBatchId: BATCH.id, page: 1, pageSize: 20, total: 40 });
    expect(p.nextHref).toBe(`/equipment?q=DR&intakeBatchId=${encodeURIComponent(BATCH.id)}&page=2`);
    expect(buildEquipmentPagination({ page: 1, pageSize: 20, total: 0 }).nextHref).toBe('/equipment?page=1');
  });

  it('buildEquipmentForm：intakeBatchId 下拉（新增默认未关联；编辑回显当前批次）', () => {
    const create = buildEquipmentForm('create', null, EQ_OPTS, 'k1');
    const batchField = create.fields.find((f) => f.name === 'intakeBatchId');
    expect(batchField).toMatchObject({ type: 'select', value: '' });
    expect(batchField?.options[0]).toEqual({ value: '', label: '未关联入库批次', selected: true });
    expect(batchField?.options).toHaveLength(3);
    const edit = buildEquipmentForm('edit', toEquipmentView(EQ_ROW), EQ_OPTS, 'k2');
    expect(edit.fields.find((f) => f.name === 'intakeBatchId')?.value).toBe(BATCH.id);
    expect(edit.fields.find((f) => f.name === 'intakeBatchId')?.options.find((o) => o.value === BATCH.id)?.selected).toBe(true);
    // 字段顺序：入库批次在保修截止之后、备注之前
    const names = edit.fields.map((f) => f.name);
    expect(names.indexOf('intakeBatchId')).toBeGreaterThan(names.indexOf('warrantyUntil'));
    expect(names.indexOf('intakeBatchId')).toBeLessThan(names.indexOf('remark'));
  });

  it('buildEquipmentDetailVm：intakeBatchHref 仅在关联批次时给出；toEquipmentRowVm 带出批次字段', () => {
    const v = toEquipmentView(EQ_ROW);
    expect(v).toMatchObject({ intakeBatchId: BATCH.id, intakeBatchNo: BATCH_ROW.batch_no });
    expect(buildEquipmentDetailVm(v, [], true, '').intakeBatchHref).toBe(`/equipment/intake-batches/${BATCH.id}`);
    const unlinked = toEquipmentView({ ...EQ_ROW, intake_batch_id: null, intake_batch_no: null });
    expect(unlinked).toMatchObject({ intakeBatchId: null, intakeBatchNo: null });
    expect(buildEquipmentDetailVm(unlinked, [], true, '').intakeBatchHref).toBeNull();
    expect(buildEquipmentDetailVm(unlinked, [], false, '').labelHref).toBe(`/equipment/${EQ_ROW.id}/label`);
    expect(toEquipmentRowVm(v)).toMatchObject({ detailHref: `/equipment/${EQ_ROW.id}` });
  });
});
