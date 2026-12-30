/**
 * workorders 页面视图模型单元测试（page-model 纯函数）：行/筛选/分页/表单/详情 VM 各权限状态。不访问 DB / 网络。
 */
import { describe, it, expect } from 'vitest';
import {
  WORKORDER_PRIORITIES,
  WORKORDER_STATUSES,
} from '../../server/modules/workorders/constants.js';
import { toWorkorderHistoryItem, toWorkorderView } from '../../server/modules/workorders/view-model.js';
import {
  buildWorkorderDetailVm,
  buildWorkorderFilterSelects,
  buildWorkorderForm,
  buildWorkorderPagination,
  toWorkorderRowVm,
} from '../../server/modules/workorders/page-model.js';
import type { WorkorderHistoryRow, WorkorderRow } from '../../server/modules/workorders/repository.js';
import type { WorkorderView } from '../../server/modules/workorders/schema.js';

const CREATED = new Date('2026-01-02T03:04:05Z'); // Asia/Shanghai 2026-01-02 11:04

function row(overrides: Partial<WorkorderRow> = {}): WorkorderRow {
  return {
    id: 'WO-ABCDEF1234567890ABCD',
    equipment_id: 'EQ-ABCDEF123456',
    equipment_name: 'DR 主机',
    equipment_asset_code: 'EQ-DR-001',
    reporter_id: 'USR-T-ADMIN',
    reporter_name: 'it_admin',
    department: '影像科',
    contact_phone: '13800000000',
    title: 'DR 球管无法曝光',
    description: '第一行\n第二行',
    priority: 'high',
    status: 'pending_dispatch',
    assigned_to: null,
    assigned_to_name: '',
    dispatch_note: '',
    dispatched_at: null,
    accepted_at: null,
    arrived_at: null,
    completed_at: null,
    completion_note: '',
    clinically_accepted_at: null,
    clinical_note: '',
    closed_at: null,
    cancelled_at: null,
    cancel_reason: '',
    version: 1,
    created_at: CREATED,
    updated_at: CREATED,
    ...overrides,
  };
}

function view(overrides: Partial<WorkorderView> = {}): WorkorderView {
  return { ...toWorkorderView(row()), ...overrides };
}

const HISTORY_ROW: WorkorderHistoryRow = {
  id: '1',
  workorder_id: 'WO-ABCDEF1234567890ABCD',
  workorder_version: 1,
  action: 'create',
  from_status: null,
  to_status: 'pending_dispatch',
  operator_id: 'USR-T-ADMIN',
  operator_name: 'it_admin',
  comment: 'DR 球管无法曝光',
  decided_at: CREATED,
  created_at: CREATED,
  updated_at: CREATED,
};

const KEYS = {
  dispatchKey: 'dk',
  acceptKey: 'ak',
  arriveKey: 'rvk',
  completeKey: 'ck',
  clinicalKey: 'clk',
  closeKey: 'clk2',
  cancelKey: 'cnk',
};

describe('workorders page-model：行/筛选/分页/表单/详情 VM 纯函数', () => {
  it('toWorkorderRowVm：编辑入口按 canWrite 与待派工状态预计算；空科室/未派工回退', () => {
    const pending = toWorkorderRowVm(view(), true);
    expect(pending).toMatchObject({
      id: 'WO-ABCDEF1234567890ABCD', title: 'DR 球管无法曝光', equipmentName: 'DR 主机', equipmentAssetCode: 'EQ-DR-001',
      department: '影像科', reporterName: 'it_admin', priorityLabel: '高', priorityTone: 'warn', statusLabel: '待派工', statusTone: 'warn',
      assignedToName: '未派工', updatedAt: '2026-01-02 11:04', detailHref: '/workorders/WO-ABCDEF1234567890ABCD', editHref: '/workorders/WO-ABCDEF1234567890ABCD/edit',
    });
    expect(toWorkorderRowVm(view(), false).editHref).toBeNull();
    const dispatched = toWorkorderRowVm(view({ status: 'dispatched', department: '', assignedToName: 'it_engineer' }), true);
    expect(dispatched).toMatchObject({ editHref: null, department: '—', assignedToName: 'it_engineer', statusTone: 'warn' });
    expect(toWorkorderRowVm(view({ status: 'closed' }), true)).toMatchObject({ editHref: null, statusTone: 'ok' });
  });

  it('buildWorkorderFilterSelects：全部 + 八状态/四优先级；选中项与筛选值一致', () => {
    const s = buildWorkorderFilterSelects({ status: 'dispatched', priority: 'urgent' });
    expect(s.statusOptions[0]).toEqual({ value: '', label: '全部状态', selected: false });
    expect(s.statusOptions).toHaveLength(1 + WORKORDER_STATUSES.length);
    expect(s.statusOptions.find((o) => o.selected)).toEqual({ value: 'dispatched', label: '已派工', selected: true });
    expect(s.priorityOptions[0]).toEqual({ value: '', label: '全部优先级', selected: false });
    expect(s.priorityOptions).toHaveLength(1 + WORKORDER_PRIORITIES.length);
    expect(s.priorityOptions.find((o) => o.selected)).toEqual({ value: 'urgent', label: '紧急', selected: true });
    const empty = buildWorkorderFilterSelects({});
    expect(empty.statusOptions[0]).toMatchObject({ value: '', selected: true });
    expect(empty.priorityOptions[0]).toMatchObject({ value: '', selected: true });
  });

  it('buildWorkorderPagination：总页数/上下页链接保留筛选参数；边界页', () => {
    const p = buildWorkorderPagination({ q: '球管', status: 'pending_dispatch', priority: 'high', page: 2, pageSize: 10, total: 25 });
    expect(p).toMatchObject({ page: 2, pageSize: 10, totalPages: 3, total: 25, hasPrev: true, hasNext: true });
    expect(p.prevHref).toContain('q=%E7%90%83%E7%AE%A1');
    expect(p.prevHref).toContain('status=pending_dispatch');
    expect(p.prevHref).toContain('priority=high');
    expect(p.prevHref).toContain('page=1');
    expect(p.nextHref).toContain('page=3');
    const single = buildWorkorderPagination({ page: 1, pageSize: 20, total: 0 });
    expect(single).toMatchObject({ totalPages: 1, hasPrev: false, hasNext: false });
    expect(single.nextHref).toBe('/workorders?page=1');
  });

  it('buildWorkorderForm：新建默认值（首个设备/普通优先级）；编辑回填 expectedVersion/action/选中项', () => {
    const options = [
      { value: 'EQ-1', label: 'EQ-001 · DR 主机' },
      { value: 'EQ-2', label: 'EQ-002 · CT 主机' },
    ];
    const create = buildWorkorderForm('create', null, 'key-1', options);
    expect(create).toMatchObject({
      mode: 'create', title: '新建报修工单', action: '/workorders', expectedVersion: null, idempotencyKey: 'key-1',
      submitLabel: '提交报修', cancelHref: '/workorders', emptyEquipment: false,
    });
    const cf = Object.fromEntries(create.fields.map((f) => [f.name, f]));
    expect(Object.keys(cf)).toEqual(['equipmentId', 'title', 'department', 'contactPhone', 'priority', 'description']);
    expect(cf.equipmentId).toMatchObject({ type: 'select', value: 'EQ-1', required: true });
    expect(cf.equipmentId?.options.find((o) => o.selected)?.value).toBe('EQ-1');
    expect(cf.priority?.options.find((o) => o.selected)?.value).toBe('normal');
    expect(cf.title).toMatchObject({ type: 'text', value: '', required: true, maxLength: 200 });
    expect(cf.description).toMatchObject({ type: 'textarea', value: '', required: true, maxLength: 5000 });
    expect(cf.department).toMatchObject({ maxLength: 100 });
    expect(cf.contactPhone).toMatchObject({ type: 'tel', maxLength: 40 });

    const noEquip = buildWorkorderForm('create', null, 'key-0', []);
    expect(noEquip.emptyEquipment).toBe(true);
    expect(noEquip.fields.find((f) => f.name === 'equipmentId')?.value).toBe('');
    expect(noEquip.fields.find((f) => f.name === 'equipmentId')?.hint).toContain('暂无设备台账记录');

    const edit = buildWorkorderForm('edit', view({ title: 'DR 故障', priority: 'urgent', equipmentId: 'EQ-2', department: '影像科', contactPhone: '138' }), 'key-2', options);
    expect(edit).toMatchObject({
      mode: 'edit', title: '编辑工单：DR 故障', action: '/workorders/WO-ABCDEF1234567890ABCD', expectedVersion: 1,
      idempotencyKey: 'key-2', submitLabel: '保存修改', cancelHref: '/workorders/WO-ABCDEF1234567890ABCD',
    });
    const ef = Object.fromEntries(edit.fields.map((f) => [f.name, f]));
    expect(ef.equipmentId?.options.find((o) => o.selected)?.value).toBe('EQ-2');
    expect(ef.priority?.options.find((o) => o.selected)?.value).toBe('urgent');
    expect(ef.title?.value).toBe('DR 故障');
    expect(ef.department?.value).toBe('影像科');
  });

  it('buildWorkorderDetailVm：按权限与状态预计算可执行动作；终态只读提示；取消/编辑仅限状态', () => {
    const assignees = [{ id: 'USR-T-ENG', name: 'it_engineer' }];
    const pendingAdmin = buildWorkorderDetailVm(view(), { canWrite: true, canDispatch: true }, assignees, KEYS, []);
    expect(pendingAdmin).toMatchObject({
      canWrite: true, canDispatch: true, canAccept: false, canArrive: false, canComplete: false, canClinicalAccept: false, canClose: false,
      canCancel: true, canEdit: true, editHref: '/workorders/WO-ABCDEF1234567890ABCD/edit', backHref: '/workorders', readOnlyNotice: null,
      priorityTone: 'warn', statusTone: 'warn', dispatchKey: 'dk', acceptKey: 'ak', arriveKey: 'rvk', completeKey: 'ck',
      clinicalKey: 'clk', closeKey: 'clk2', cancelKey: 'cnk',
    });
    expect(pendingAdmin.assigneeOptions).toEqual([{ value: 'USR-T-ENG', label: 'it_engineer', selected: false }]);

    const pendingViewer = buildWorkorderDetailVm(view(), { canWrite: false, canDispatch: false }, assignees, KEYS, []);
    expect(pendingViewer).toMatchObject({ canDispatch: false, canCancel: false, canEdit: false, editHref: null });

    const pendingNoDispatch = buildWorkorderDetailVm(view(), { canWrite: true, canDispatch: false }, assignees, KEYS, []);
    expect(pendingNoDispatch).toMatchObject({ canDispatch: false, canEdit: true, canCancel: true });

    const dispatched = buildWorkorderDetailVm(view({ status: 'dispatched', assignedTo: 'USR-T-ENG' }), { canWrite: true, canDispatch: true }, assignees, KEYS, []);
    expect(dispatched).toMatchObject({ canDispatch: false, canAccept: true, canArrive: false, canCancel: true, canEdit: false, editHref: null });
    expect(dispatched.assigneeOptions[0]).toMatchObject({ selected: true });

    const accepted = buildWorkorderDetailVm(view({ status: 'accepted' }), { canWrite: true, canDispatch: false }, [], KEYS, []);
    expect(accepted).toMatchObject({ canAccept: false, canArrive: true, canCancel: true });
    const arrived = buildWorkorderDetailVm(view({ status: 'arrived' }), { canWrite: true, canDispatch: false }, [], KEYS, []);
    expect(arrived).toMatchObject({ canArrive: false, canComplete: true, canCancel: true });
    const completed = buildWorkorderDetailVm(view({ status: 'completed' }), { canWrite: true, canDispatch: false }, [], KEYS, []);
    expect(completed).toMatchObject({ canComplete: false, canClinicalAccept: true, canCancel: false });
    const clinical = buildWorkorderDetailVm(view({ status: 'clinically_accepted' }), { canWrite: true, canDispatch: false }, [], KEYS, []);
    expect(clinical).toMatchObject({ canClinicalAccept: false, canClose: true, canCancel: false, statusTone: 'ok' });

    const closed = buildWorkorderDetailVm(view({ status: 'closed' }), { canWrite: true, canDispatch: true }, [], KEYS, []);
    expect(closed).toMatchObject({ canClose: false, canCancel: false, canEdit: false, editHref: null, statusTone: 'ok' });
    expect(closed.readOnlyNotice).toContain('已关闭');
    const cancelled = buildWorkorderDetailVm(view({ status: 'cancelled' }), { canWrite: true, canDispatch: true }, [], KEYS, []);
    expect(cancelled).toMatchObject({ canCancel: false, canEdit: false, editHref: null, statusTone: 'muted' });
    expect(cancelled.readOnlyNotice).toContain('已取消');

    const hist = [toWorkorderHistoryItem(HISTORY_ROW)];
    expect(buildWorkorderDetailVm(view(), { canWrite: true, canDispatch: true }, assignees, KEYS, hist).history).toEqual(hist);
  });
});
