/** inspections 单测共享夹具行数据（view-model/page-model 测试共用）。 */
import type { PlanItemRow, PlanRow, TaskItemRow, TaskRow } from '../../server/modules/inspections/repository.js';
import type { RiskLogRow, RiskRow } from '../../server/modules/inspections/risk-repository.js';

export const CREATED = new Date('2026-01-02T03:04:05Z'); // Asia/Shanghai 2026-01-02 11:04
export const DUE = new Date('2026-01-05T10:00:00Z'); // Asia/Shanghai 2026-01-05 18:00

export function planRow(overrides: Partial<PlanRow> = {}): PlanRow {
  return {
    id: 'IP-ABCDEF1234567890ABCD',
    name: 'DR 月度巡检计划',
    equipment_id: 'EQ-ABCDEF123456',
    equipment_name: 'DR 主机',
    equipment_asset_code: 'EQ-DR-001',
    department_id: 'DEP-0001',
    department_name: '影像科',
    frequency: 'monthly',
    description: '每月一次例行巡检',
    status: 'active',
    created_by: 'USR-T-ADMIN',
    version: 1,
    created_at: CREATED,
    updated_at: CREATED,
    ...overrides,
  };
}

export function planItems(): PlanItemRow[] {
  return [
    { id: '1', plan_id: 'IP-ABCDEF1234567890ABCD', seq: 1, label: '外观与附件完整', required_item: true },
    { id: '2', plan_id: 'IP-ABCDEF1234567890ABCD', seq: 2, label: '电源与线缆正常', required_item: false },
  ];
}

export function taskRow(overrides: Partial<TaskRow> = {}): TaskRow {
  return {
    id: 'IT-ABCDEF1234567890ABCD',
    plan_id: 'IP-ABCDEF1234567890ABCD',
    plan_name: 'DR 月度巡检计划',
    equipment_id: 'EQ-ABCDEF123456',
    equipment_name: 'DR 主机',
    equipment_asset_code: 'EQ-DR-001',
    department_id: 'DEP-0001',
    department_name: '影像科',
    assignee_id: 'USR-T-ENG',
    assignee_name: 'it_engineer',
    title: '影像科 DR 月度巡检',
    due_at: DUE,
    status: 'pending',
    started_at: null,
    completed_at: null,
    cancelled_at: null,
    cancel_reason: '',
    summary: '',
    created_by: 'USR-T-ADMIN',
    version: 1,
    created_at: CREATED,
    updated_at: CREATED,
    ...overrides,
  };
}

export function taskItems(): TaskItemRow[] {
  return [
    { id: '1', task_id: 'IT-ABCDEF1234567890ABCD', seq: 1, label: '外观与附件完整', required_item: true, result: null, note: '' },
    { id: '2', task_id: 'IT-ABCDEF1234567890ABCD', seq: 2, label: '电源与线缆正常', required_item: false, result: null, note: '' },
  ];
}

export function riskRow(overrides: Partial<RiskRow> = {}): RiskRow {
  return {
    id: 'IR-ABCDEF1234567890ABCD',
    task_id: 'IT-ABCDEF1234567890ABCD',
    equipment_id: 'EQ-ABCDEF123456',
    equipment_name: 'DR 主机',
    equipment_asset_code: 'EQ-DR-001',
    department_id: 'DEP-0001',
    department_name: '影像科',
    title: '球管温度异常偏高',
    description: '巡检发现球管表面温度超过阈值',
    severity: 'high',
    status: 'open',
    assignee_id: 'USR-T-ENG',
    assignee_name: 'it_engineer',
    due_at: DUE,
    processing_at: null,
    processing_note: '',
    rectified_at: null,
    rectification_note: '',
    rectified_by: null,
    rectified_by_name: '',
    verified_at: null,
    verified_by: null,
    verified_by_name: '',
    verify_note: '',
    closed_at: null,
    created_by: 'USR-T-ADMIN',
    version: 1,
    created_at: CREATED,
    updated_at: CREATED,
    ...overrides,
  };
}

export const RISK_LOG_ROW: RiskLogRow = {
  id: '1',
  risk_id: 'IR-ABCDEF1234567890ABCD',
  risk_version: 1,
  action: 'create',
  from_status: null,
  to_status: 'open',
  operator_id: 'USR-T-ADMIN',
  operator_name: 'it_admin',
  comment: '球管温度异常偏高',
  decided_at: CREATED,
  created_at: CREATED,
  updated_at: CREATED,
};
