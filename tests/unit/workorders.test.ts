/**
 * workorders 纯函数单元测试（契约/状态机/视图模型）：状态机/常量/定义一致性、zod 契约（.strict() / 校验规则）、
 * view-model（时间/标签/色调/行→视图）。不访问 DB / 网络。
 */
import { describe, it, expect } from 'vitest';
import {
  WORKORDER_ACTION_LABELS,
  WORKORDER_COMMANDS,
  WORKORDER_ENTITY,
  WORKORDER_ERROR_CODES,
  WORKORDER_HISTORY_ACTIONS,
  WORKORDER_ID_PREFIX,
  WORKORDER_PRIORITIES,
  WORKORDER_PRIORITY_LABELS,
  WORKORDER_STATUSES,
  WORKORDER_STATUS_LABELS,
  WORKORDER_TRANSITIONS,
  type WorkorderStatus,
} from '../../server/modules/workorders/constants.js';
import {
  acceptWorkorderBodySchema,
  arriveWorkorderBodySchema,
  cancelWorkorderBodySchema,
  clinicalAcceptWorkorderBodySchema,
  closeWorkorderBodySchema,
  completeWorkorderBodySchema,
  createWorkorderBodySchema,
  dispatchWorkorderBodySchema,
  emptyQuerySchema,
  listWorkordersQuerySchema,
  updateWorkorderBodySchema,
  workorderActionFormSchema,
  workorderCancelFormSchema,
  workorderClinicalFormSchema,
  workorderCompleteFormSchema,
  workorderDispatchFormSchema,
  workorderFormSchema,
  workorderHistoryItemSchema,
  workorderIdParamSchema,
  workorderListPageQuerySchema,
  workorderViewSchema,
} from '../../server/modules/workorders/schema.js';
import {
  actionLabel,
  formatDateTime,
  priorityLabel,
  priorityTone,
  statusLabel,
  statusTone,
  toWorkorderHistoryItem,
  toWorkorderView,
} from '../../server/modules/workorders/view-model.js';
import type { WorkorderHistoryRow, WorkorderRow } from '../../server/modules/workorders/repository.js';
import type { WorkorderView } from '../../server/modules/workorders/schema.js';
import { ERROR_CODES } from '../../server/shared/errors.js';

const CREATED = new Date('2026-01-02T03:04:05Z'); // Asia/Shanghai 2026-01-02 11:04
const DISPATCHED = new Date('2026-01-03T01:30:00Z'); // Asia/Shanghai 2026-01-03 09:30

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

describe('workorders 常量与状态机：七态链 + cancelled；标签/命令/动作完整', () => {
  it('每个枚举值都有非空中文标签；命令名与实体名固定', () => {
    for (const p of WORKORDER_PRIORITIES) expect(WORKORDER_PRIORITY_LABELS[p]).toBeTruthy();
    for (const s of WORKORDER_STATUSES) expect(WORKORDER_STATUS_LABELS[s]).toBeTruthy();
    for (const a of WORKORDER_HISTORY_ACTIONS) expect(WORKORDER_ACTION_LABELS[a]).toBeTruthy();
    expect(WORKORDER_COMMANDS).toEqual({
      CREATE: 'workorders.create',
      UPDATE: 'workorders.update',
      DISPATCH: 'workorders.dispatch',
      ACCEPT: 'workorders.accept',
      ARRIVE: 'workorders.arrive',
      COMPLETE: 'workorders.complete',
      CLINICAL_ACCEPT: 'workorders.clinical_accept',
      CLOSE: 'workorders.close',
      CANCEL: 'workorders.cancel',
    });
    expect(WORKORDER_ENTITY).toBe('workorder');
    expect(WORKORDER_ID_PREFIX).toBe('WO-');
    expect(WORKORDER_ERROR_CODES.WORKORDER_NOT_FOUND).toBe('WORKORDER_NOT_FOUND');
    expect(ERROR_CODES.WORKORDER_NOT_FOUND).toBe('WORKORDER_NOT_FOUND');
  });

  it('状态机主链线性：pending_dispatch → dispatched → accepted → arrived → completed → clinically_accepted → closed；closed/cancelled 终态', () => {
    expect(WORKORDER_STATUSES).toEqual([
      'pending_dispatch',
      'dispatched',
      'accepted',
      'arrived',
      'completed',
      'clinically_accepted',
      'closed',
      'cancelled',
    ]);
    const chain: WorkorderStatus[] = ['pending_dispatch', 'dispatched', 'accepted', 'arrived', 'completed', 'clinically_accepted', 'closed'];
    for (let i = 0; i < chain.length - 1; i += 1) {
      expect(WORKORDER_TRANSITIONS[chain[i]!]).toContain(chain[i + 1]);
    }
    expect(WORKORDER_TRANSITIONS.closed).toEqual([]);
    expect(WORKORDER_TRANSITIONS.cancelled).toEqual([]);
  });

  it('取消仅允许待派工/已派工/已接单/已到场；已完成/已验收/已关闭/已取消不可取消', () => {
    for (const s of ['pending_dispatch', 'dispatched', 'accepted', 'arrived'] as const) {
      expect(WORKORDER_TRANSITIONS[s]).toContain('cancelled');
    }
    for (const s of ['completed', 'clinically_accepted', 'closed', 'cancelled'] as const) {
      expect(WORKORDER_TRANSITIONS[s]).not.toContain('cancelled');
    }
    expect(WORKORDER_TRANSITIONS.pending_dispatch).toEqual(['dispatched', 'cancelled']);
    expect(WORKORDER_TRANSITIONS.completed).toEqual(['clinically_accepted']);
    expect(WORKORDER_TRANSITIONS.clinically_accepted).toEqual(['closed']);
  });
});

describe('workorders schema：查询/参数/请求体校验（.strict()）', () => {
  it('listWorkordersQuerySchema：默认 page=1/pageSize=20；筛选与范围校验；未知字段拒绝', () => {
    expect(listWorkordersQuerySchema.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(
      listWorkordersQuerySchema.parse({ q: ' 球管 ', status: 'pending_dispatch', priority: 'urgent', equipmentId: 'EQ-ABCDEF123456', assignedTo: 'USR-T-ENG', page: '2', pageSize: '10' }),
    ).toMatchObject({ q: '球管', status: 'pending_dispatch', priority: 'urgent', equipmentId: 'EQ-ABCDEF123456', assignedTo: 'USR-T-ENG', page: 2, pageSize: 10 });
    expect(listWorkordersQuerySchema.safeParse({ status: 'deleted' }).success).toBe(false);
    expect(listWorkordersQuerySchema.safeParse({ priority: 'fatal' }).success).toBe(false);
    expect(listWorkordersQuerySchema.safeParse({ page: 0 }).success).toBe(false);
    expect(listWorkordersQuerySchema.safeParse({ pageSize: 101 }).success).toBe(false);
    expect(listWorkordersQuerySchema.safeParse({ q: 'x'.repeat(101) }).success).toBe(false);
    expect(listWorkordersQuerySchema.safeParse({ extra: '1' }).success).toBe(false);
    expect(emptyQuerySchema.safeParse({}).success).toBe(true);
    expect(emptyQuerySchema.safeParse({ a: '1' }).success).toBe(false);
  });

  it('workorderIdParamSchema：仅接受 WO- 前缀 + 6–64 位字母数字下划线连字符', () => {
    expect(workorderIdParamSchema.parse({ id: 'WO-ABCDEF123456' })).toEqual({ id: 'WO-ABCDEF123456' });
    expect(workorderIdParamSchema.safeParse({ id: 'WO-12345' }).success).toBe(false);
    expect(workorderIdParamSchema.safeParse({ id: 'NT-ABCDEF123456' }).success).toBe(false);
    expect(workorderIdParamSchema.safeParse({ id: 'WO-ABCDEF123456', extra: '1' }).success).toBe(false);
    expect(workorderIdParamSchema.safeParse({ id: 'WO-BAD$ID123456' }).success).toBe(false);
  });

  it('createWorkorderBodySchema：必填设备/标题/描述 + 默认优先级/空串；未知字段拒绝；长度与枚举校验', () => {
    const parsed = createWorkorderBodySchema.parse({ equipmentId: ' EQ-ABCDEF123456 ', title: ' 标题 ', description: ' 描述 ' });
    expect(parsed).toMatchObject({ equipmentId: 'EQ-ABCDEF123456', title: '标题', description: '描述', department: '', contactPhone: '', priority: 'normal' });
    expect(createWorkorderBodySchema.parse({ equipmentId: 'EQ-1', title: 't', description: 'd', priority: 'urgent', _idempotencyKey: 'k-1' })).toMatchObject({ priority: 'urgent', _idempotencyKey: 'k-1' });
    expect(createWorkorderBodySchema.safeParse({ equipmentId: 'EQ-1', title: '', description: 'd' }).success).toBe(false);
    expect(createWorkorderBodySchema.safeParse({ equipmentId: 'EQ-1', title: 't', description: '' }).success).toBe(false);
    expect(createWorkorderBodySchema.safeParse({ equipmentId: '', title: 't', description: 'd' }).success).toBe(false);
    expect(createWorkorderBodySchema.safeParse({ equipmentId: 'EQ-1', title: 'x'.repeat(201), description: 'd' }).success).toBe(false);
    expect(createWorkorderBodySchema.safeParse({ equipmentId: 'EQ-1', title: 't', description: 'x'.repeat(5001) }).success).toBe(false);
    expect(createWorkorderBodySchema.safeParse({ equipmentId: 'EQ-1', title: 't', description: 'd', department: 'x'.repeat(101) }).success).toBe(false);
    expect(createWorkorderBodySchema.safeParse({ equipmentId: 'EQ-1', title: 't', description: 'd', contactPhone: 'x'.repeat(41) }).success).toBe(false);
    expect(createWorkorderBodySchema.safeParse({ equipmentId: 'EQ-1', title: 't', description: 'd', priority: 'bad' }).success).toBe(false);
    expect(createWorkorderBodySchema.safeParse({ equipmentId: 'EQ-1', title: 't', description: 'd', extra: true }).success).toBe(false);
  });

  it('updateWorkorderBodySchema：必须带 expectedVersion（coerce 正整数）；其余同创建字段', () => {
    const base = { equipmentId: 'EQ-1', title: 't', description: 'd' };
    expect(updateWorkorderBodySchema.safeParse(base).success).toBe(false);
    expect(updateWorkorderBodySchema.safeParse({ ...base, expectedVersion: 0 }).success).toBe(false);
    expect(updateWorkorderBodySchema.parse({ ...base, expectedVersion: '3' }).expectedVersion).toBe(3);
    expect(updateWorkorderBodySchema.safeParse({ ...base, expectedVersion: 1, extra: 'x' }).success).toBe(false);
  });

  it('流转请求体：dispatch/accept/arrive/complete/clinicalAccept/close/cancel 校验', () => {
    expect(dispatchWorkorderBodySchema.parse({ expectedVersion: 1, assignedTo: 'USR-T-ENG' })).toEqual({ expectedVersion: 1, assignedTo: 'USR-T-ENG', dispatchNote: '' });
    expect(dispatchWorkorderBodySchema.safeParse({ expectedVersion: 1, assignedTo: '' }).success).toBe(false);
    expect(dispatchWorkorderBodySchema.safeParse({ expectedVersion: 1 }).success).toBe(false);
    expect(dispatchWorkorderBodySchema.safeParse({ expectedVersion: 1, assignedTo: 'u', dispatchNote: 'x'.repeat(2001) }).success).toBe(false);
    expect(dispatchWorkorderBodySchema.safeParse({ expectedVersion: 1, assignedTo: 'u', extra: 1 }).success).toBe(false);

    expect(acceptWorkorderBodySchema.parse({ expectedVersion: 2 })).toEqual({ expectedVersion: 2 });
    expect(arriveWorkorderBodySchema.parse({ expectedVersion: 2 })).toEqual({ expectedVersion: 2 });
    expect(closeWorkorderBodySchema.parse({ expectedVersion: 2 })).toEqual({ expectedVersion: 2 });
    expect(acceptWorkorderBodySchema.safeParse({ expectedVersion: 0 }).success).toBe(false);
    expect(arriveWorkorderBodySchema.safeParse({ expectedVersion: 2, extra: 1 }).success).toBe(false);
    expect(closeWorkorderBodySchema.safeParse({}).success).toBe(false);

    expect(completeWorkorderBodySchema.parse({ expectedVersion: 1 })).toEqual({ expectedVersion: 1, completionNote: '' });
    expect(completeWorkorderBodySchema.safeParse({ expectedVersion: 1, completionNote: 'x'.repeat(2001) }).success).toBe(false);
    expect(clinicalAcceptWorkorderBodySchema.parse({ expectedVersion: 1 })).toEqual({ expectedVersion: 1, clinicalNote: '' });
    expect(clinicalAcceptWorkorderBodySchema.safeParse({ expectedVersion: 1, clinicalNote: 'x'.repeat(2001) }).success).toBe(false);
    expect(cancelWorkorderBodySchema.parse({ expectedVersion: 1, cancelReason: ' 信息有误 ' })).toMatchObject({ expectedVersion: 1, cancelReason: '信息有误' });
    expect(cancelWorkorderBodySchema.safeParse({ expectedVersion: 1, cancelReason: '' }).success).toBe(false);
    expect(cancelWorkorderBodySchema.safeParse({ expectedVersion: 1, cancelReason: 'x'.repeat(501) }).success).toBe(false);
    expect(cancelWorkorderBodySchema.safeParse({ expectedVersion: 1, cancelReason: 'ok', extra: 1 }).success).toBe(false);
  });

  it('视图 schema：WorkorderView 与历史项输出形状可被 zod 校验', () => {
    expect(workorderViewSchema.safeParse(view()).success).toBe(true);
    expect(workorderHistoryItemSchema.safeParse(toWorkorderHistoryItem(HISTORY_ROW)).success).toBe(true);
    expect(Object.keys(workorderViewSchema.parse(view())).sort()).toEqual(
      [
        'id', 'equipmentId', 'equipmentName', 'equipmentAssetCode', 'reporterId', 'reporterName', 'department', 'contactPhone',
        'title', 'description', 'priority', 'priorityLabel', 'status', 'statusLabel', 'assignedTo', 'assignedToName',
        'dispatchNote', 'dispatchedAt', 'acceptedAt', 'arrivedAt', 'completedAt', 'completionNote', 'clinicallyAcceptedAt',
        'clinicalNote', 'closedAt', 'cancelledAt', 'cancelReason', 'version', 'createdAt', 'updatedAt',
      ].sort(),
    );
  });
});

describe('workorders schema：SSR 页面查询/表单', () => {
  it('workorderListPageQuerySchema：空串被丢弃后使用默认值；非法枚举拒绝', () => {
    expect(workorderListPageQuerySchema.parse({ q: '', status: '', priority: '', page: '', pageSize: '' })).toEqual({ page: 1, pageSize: 20 });
    expect(workorderListPageQuerySchema.parse({ status: 'dispatched', priority: 'high', q: ' DR ', page: '2' })).toMatchObject({ status: 'dispatched', priority: 'high', q: 'DR', page: 2 });
    expect(workorderListPageQuerySchema.safeParse({ status: 'bogus' }).success).toBe(false);
    expect(workorderListPageQuerySchema.safeParse({ extra: 'x' }).success).toBe(false);
  });

  it('workorderFormSchema：必填/默认值 + expectedVersion/_idempotencyKey 可选 + 未知字段拒绝', () => {
    const base = { equipmentId: 'EQ-1', title: '标题', description: '描述' };
    const parsed = workorderFormSchema.parse({ ...base, department: '', contactPhone: '', _idempotencyKey: 'ssr-1' });
    expect(parsed).toMatchObject({ equipmentId: 'EQ-1', title: '标题', description: '描述', department: '', contactPhone: '', priority: 'normal', _idempotencyKey: 'ssr-1' });
    expect(parsed.expectedVersion).toBeUndefined();
    expect(workorderFormSchema.parse({ ...base, expectedVersion: '4', priority: 'low' }).expectedVersion).toBe(4);
    expect(workorderFormSchema.safeParse({ ...base, extra: 'x' }).success).toBe(false);
    expect(workorderFormSchema.safeParse({ ...base, title: '' }).success).toBe(false);
    expect(workorderFormSchema.safeParse({ ...base, expectedVersion: 0 }).success).toBe(false);
  });

  it('流转表单 schema：action/dispatch/complete/clinical/cancel', () => {
    expect(workorderActionFormSchema.parse({ expectedVersion: '2', _idempotencyKey: 'k' })).toEqual({ expectedVersion: 2, _idempotencyKey: 'k' });
    expect(workorderActionFormSchema.safeParse({ expectedVersion: 0 }).success).toBe(false);
    expect(workorderActionFormSchema.safeParse({}).success).toBe(false);
    expect(workorderActionFormSchema.safeParse({ expectedVersion: 1, extra: 'x' }).success).toBe(false);
    expect(workorderDispatchFormSchema.parse({ expectedVersion: '1', assignedTo: 'USR-1' })).toEqual({ expectedVersion: 1, assignedTo: 'USR-1', dispatchNote: '' });
    expect(workorderDispatchFormSchema.safeParse({ expectedVersion: 1, assignedTo: '' }).success).toBe(false);
    expect(workorderCompleteFormSchema.parse({ expectedVersion: '1', completionNote: '修好' })).toMatchObject({ expectedVersion: 1, completionNote: '修好' });
    expect(workorderCompleteFormSchema.safeParse({ expectedVersion: 1, completionNote: 'x'.repeat(2001) }).success).toBe(false);
    expect(workorderClinicalFormSchema.parse({ expectedVersion: '1' })).toEqual({ expectedVersion: 1, clinicalNote: '' });
    expect(workorderCancelFormSchema.parse({ expectedVersion: '1', cancelReason: '误报' })).toMatchObject({ expectedVersion: 1, cancelReason: '误报' });
    expect(workorderCancelFormSchema.safeParse({ expectedVersion: 1, cancelReason: '' }).success).toBe(false);
  });
});

describe('workorders view-model：时间格式/标签/色调/行→视图', () => {
  it('formatDateTime：Asia/Shanghai 固定 +08:00；空值/非法值返回空串', () => {
    expect(formatDateTime(CREATED)).toBe('2026-01-02 11:04');
    expect(formatDateTime('2026-01-02T03:04:05Z')).toBe('2026-01-02 11:04');
    expect(formatDateTime('2026-01-02T11:04:05+08:00')).toBe('2026-01-02 11:04');
    expect(formatDateTime(null)).toBe('');
    expect(formatDateTime(undefined)).toBe('');
    expect(formatDateTime('not-a-date')).toBe('');
  });

  it('标签：未知值回退原值；动作/状态/优先级中文标签', () => {
    expect(priorityLabel('urgent')).toBe('紧急');
    expect(priorityLabel('weird')).toBe('weird');
    expect(statusLabel('clinically_accepted')).toBe('临床已验收');
    expect(statusLabel('weird')).toBe('weird');
    expect(actionLabel('clinical_accept')).toBe('临床验收');
    expect(actionLabel('weird')).toBe('weird');
  });

  it('色调：priorityTone urgent→danger/high→warn/其余 muted；statusTone 终态 ok/muted、进行中 ok/warn', () => {
    expect(priorityTone('urgent')).toBe('danger');
    expect(priorityTone('high')).toBe('warn');
    expect(priorityTone('normal')).toBe('muted');
    expect(priorityTone('low')).toBe('muted');
    expect(priorityTone('weird')).toBe('muted');
    expect(statusTone('closed')).toBe('ok');
    expect(statusTone('clinically_accepted')).toBe('ok');
    expect(statusTone('cancelled')).toBe('muted');
    expect(statusTone('completed')).toBe('ok');
    expect(statusTone('arrived')).toBe('ok');
    expect(statusTone('accepted')).toBe('ok');
    expect(statusTone('pending_dispatch')).toBe('warn');
    expect(statusTone('dispatched')).toBe('warn');
    expect(statusTone('weird')).toBe('warn');
  });

  it('toWorkorderView：行 → 视图（标签/时间格式化/可空时间/派工人为空串）', () => {
    const v = toWorkorderView(row());
    expect(v).toMatchObject({
      id: 'WO-ABCDEF1234567890ABCD', equipmentId: 'EQ-ABCDEF123456', equipmentName: 'DR 主机', equipmentAssetCode: 'EQ-DR-001',
      reporterId: 'USR-T-ADMIN', reporterName: 'it_admin', department: '影像科', contactPhone: '13800000000',
      title: 'DR 球管无法曝光', description: '第一行\n第二行', priority: 'high', priorityLabel: '高', status: 'pending_dispatch', statusLabel: '待派工',
      assignedTo: null, assignedToName: '', dispatchedAt: null, acceptedAt: null, arrivedAt: null, completedAt: null,
      clinicallyAcceptedAt: null, closedAt: null, cancelledAt: null, version: 1, createdAt: '2026-01-02 11:04', updatedAt: '2026-01-02 11:04',
    });
    const dispatched = toWorkorderView(row({ status: 'dispatched', assigned_to: 'USR-T-ENG', assigned_to_name: 'it_engineer', dispatched_at: DISPATCHED, accepted_at: DISPATCHED, arrived_at: DISPATCHED, completed_at: DISPATCHED, clinically_accepted_at: DISPATCHED, closed_at: DISPATCHED, cancelled_at: DISPATCHED }));
    expect(dispatched).toMatchObject({
      statusLabel: '已派工', assignedTo: 'USR-T-ENG', assignedToName: 'it_engineer', dispatchedAt: '2026-01-03 09:30', acceptedAt: '2026-01-03 09:30',
      arrivedAt: '2026-01-03 09:30', completedAt: '2026-01-03 09:30', clinicallyAcceptedAt: '2026-01-03 09:30', closedAt: '2026-01-03 09:30', cancelledAt: '2026-01-03 09:30',
    });
  });

  it('toWorkorderHistoryItem：动作/状态文案、数字 id 转字符串、fromStatus 空显示 —、时间格式化', () => {
    expect(toWorkorderHistoryItem(HISTORY_ROW)).toEqual({
      id: '1', workorderId: 'WO-ABCDEF1234567890ABCD', workorderVersion: 1, action: 'create', actionLabel: '报修',
      fromStatus: null, fromStatusLabel: '—', toStatus: 'pending_dispatch', toStatusLabel: '待派工',
      operatorId: 'USR-T-ADMIN', operatorName: 'it_admin', comment: 'DR 球管无法曝光', decidedAt: '2026-01-02 11:04',
    });
    const moved = toWorkorderHistoryItem({ ...HISTORY_ROW, id: '7', workorder_version: 3, action: 'dispatch', from_status: 'pending_dispatch', to_status: 'dispatched', comment: '' });
    expect(moved).toMatchObject({ id: '7', workorderVersion: 3, actionLabel: '派工', fromStatusLabel: '待派工', toStatusLabel: '已派工', comment: '' });
  });
});
