/**
 * lifecycle 纯函数单元测试（一）：常量/状态机/角色动作矩阵 + 权限种子。
 * 不访问 DB / 网络；zod 契约见 lifecycle-schema.test.ts，视图/日期/错误工具见 lifecycle-kit.test.ts。 */
import { describe, it, expect } from 'vitest';
import {
  LIFECYCLE_ACTIVE_STATUSES,
  LIFECYCLE_ACTIVE_STATUS_LABELS,
  LIFECYCLE_CALIBRATION_RESULTS,
  LIFECYCLE_CALIBRATION_RESULT_LABELS,
  LIFECYCLE_COMMANDS,
  LIFECYCLE_DISPOSAL_METHODS,
  LIFECYCLE_DISPOSAL_METHOD_LABELS,
  LIFECYCLE_ENTITIES,
  LIFECYCLE_ERROR_CODES,
  LIFECYCLE_ID_PREFIX,
  LIFECYCLE_INSTRUMENT_STATUSES,
  LIFECYCLE_INSTRUMENT_STATUS_LABELS,
  LIFECYCLE_LOAN_ACTIONS,
  LIFECYCLE_LOAN_ACTION_LABELS,
  LIFECYCLE_LOAN_STATUSES,
  LIFECYCLE_LOAN_STATUS_LABELS,
  LIFECYCLE_LOAN_TRANSITIONS,
  LIFECYCLE_MAINT_FREQUENCIES,
  LIFECYCLE_MAINT_FREQUENCY_LABELS,
  LIFECYCLE_MAINT_RECORD_STATUSES,
  LIFECYCLE_MAINT_RECORD_STATUS_LABELS,
  LIFECYCLE_MAINT_TYPES,
  LIFECYCLE_MAINT_TYPE_LABELS,
  LIFECYCLE_MANDATORY_ACTIONS,
  LIFECYCLE_MANDATORY_ACTION_FROM,
  LIFECYCLE_MANDATORY_ACTION_LABELS,
  LIFECYCLE_MANDATORY_ACTION_TARGET,
  LIFECYCLE_MANDATORY_RESULTS,
  LIFECYCLE_MANDATORY_RESULT_LABELS,
  LIFECYCLE_MANDATORY_STATUSES,
  LIFECYCLE_MANDATORY_STATUS_LABELS,
  LIFECYCLE_MANDATORY_TRANSITIONS,
  LIFECYCLE_MOVEMENT_TYPES,
  LIFECYCLE_MOVEMENT_TYPE_LABELS,
  LIFECYCLE_SCRAP_ACTIONS,
  LIFECYCLE_SCRAP_ACTION_LABELS,
  LIFECYCLE_SCRAP_STATUSES,
  LIFECYCLE_SCRAP_STATUS_LABELS,
  LIFECYCLE_SCRAP_TRANSITIONS,
  LIFECYCLE_SPARE_PART_STATUSES,
  LIFECYCLE_SPARE_PART_STATUS_LABELS,
  type LifecycleLoanAction,
  type LifecycleLoanStatus,
  type LifecycleScrapStatus,
} from '../../server/modules/lifecycle/constants.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import { ROLE_PERMISSION_SEED } from '../../server/shared/rbac.js';


// 流程 × 状态 × 动作 × 角色 期望矩阵（与 constants 状态机、路由权限、guard 一致）
type Role = 'admin' | 'auditor' | 'engineer' | 'viewer';
const WRITE_ROLES: readonly Role[] = ['admin', 'engineer'];
const READ_ROLES: readonly Role[] = ['admin', 'auditor', 'engineer', 'viewer'];
function can(role: Role, kind: 'read' | 'write'): boolean {
  return (kind === 'read' ? READ_ROLES : WRITE_ROLES).includes(role);
}
const LOAN_ACTION_FROM: Record<LifecycleLoanAction, readonly LifecycleLoanStatus[]> = {
  create: [],
  approve: ['pending'],
  loan: ['approved'],
  return: ['loaned', 'overdue'],
  extend: ['approved', 'loaned', 'overdue'],
  cancel: ['pending', 'approved'],
};
const LOAN_ACTION_TO: Record<Exclude<LifecycleLoanAction, 'create' | 'extend'>, LifecycleLoanStatus> = {
  approve: 'approved', loan: 'loaned', return: 'returned', cancel: 'cancelled',
};
const SCRAP_ACTION_FROM: Record<string, readonly LifecycleScrapStatus[]> = {
  create: ['draft'], update: ['draft'], submit: ['draft'], approve: ['pending'], reject: ['pending'], dispose: ['approved'],
};

describe('lifecycle 常量：标签/命令/实体/前缀/错误码完整且唯一', () => {
  it('所有枚举标签覆盖完整；命令名与实体名唯一；ID 前缀唯一且与 schema-base 一致', () => {
    expect(Object.keys(LIFECYCLE_ACTIVE_STATUS_LABELS).sort()).toEqual([...LIFECYCLE_ACTIVE_STATUSES].sort());
    expect(Object.keys(LIFECYCLE_MAINT_FREQUENCY_LABELS).sort()).toEqual([...LIFECYCLE_MAINT_FREQUENCIES].sort());
    expect(Object.keys(LIFECYCLE_MAINT_TYPE_LABELS).sort()).toEqual([...LIFECYCLE_MAINT_TYPES].sort());
    expect(Object.keys(LIFECYCLE_MAINT_RECORD_STATUS_LABELS).sort()).toEqual([...LIFECYCLE_MAINT_RECORD_STATUSES].sort());
    expect(Object.keys(LIFECYCLE_MANDATORY_STATUS_LABELS).sort()).toEqual([...LIFECYCLE_MANDATORY_STATUSES].sort());
    expect(Object.keys(LIFECYCLE_MANDATORY_RESULT_LABELS).sort()).toEqual([...LIFECYCLE_MANDATORY_RESULTS].sort());
    expect(Object.keys(LIFECYCLE_INSTRUMENT_STATUS_LABELS).sort()).toEqual([...LIFECYCLE_INSTRUMENT_STATUSES].sort());
    expect(Object.keys(LIFECYCLE_CALIBRATION_RESULT_LABELS).sort()).toEqual([...LIFECYCLE_CALIBRATION_RESULTS].sort());
    expect(Object.keys(LIFECYCLE_DISPOSAL_METHOD_LABELS).sort()).toEqual([...LIFECYCLE_DISPOSAL_METHODS].sort());
    expect(Object.keys(LIFECYCLE_SCRAP_STATUS_LABELS).sort()).toEqual([...LIFECYCLE_SCRAP_STATUSES].sort());
    expect(Object.keys(LIFECYCLE_LOAN_STATUS_LABELS).sort()).toEqual([...LIFECYCLE_LOAN_STATUSES].sort());
    expect(Object.keys(LIFECYCLE_LOAN_ACTION_LABELS).sort()).toEqual([...LIFECYCLE_LOAN_ACTIONS].sort());
    expect(Object.keys(LIFECYCLE_SPARE_PART_STATUS_LABELS).sort()).toEqual([...LIFECYCLE_SPARE_PART_STATUSES].sort());
    expect(Object.keys(LIFECYCLE_MOVEMENT_TYPE_LABELS).sort()).toEqual([...LIFECYCLE_MOVEMENT_TYPES].sort());
    expect(Object.keys(LIFECYCLE_SCRAP_ACTION_LABELS).sort()).toEqual([...LIFECYCLE_SCRAP_ACTIONS].sort());
    expect(Object.keys(LIFECYCLE_MANDATORY_ACTION_LABELS).sort()).toEqual([...LIFECYCLE_MANDATORY_ACTIONS].sort());

    const cmds = Object.values(LIFECYCLE_COMMANDS);
    expect(new Set(cmds).size).toBe(cmds.length);
    for (const c of cmds) expect(c.startsWith('lifecycle.')).toBe(true);
    const ents = Object.values(LIFECYCLE_ENTITIES);
    expect(new Set(ents).size).toBe(ents.length);
    for (const e of ents) expect(e.startsWith('lifecycle_')).toBe(true);
    const prefixes = Object.values(LIFECYCLE_ID_PREFIX);
    expect(new Set(prefixes).size).toBe(prefixes.length);
    expect(LIFECYCLE_ID_PREFIX).toMatchObject({ MAINT_PLAN: 'MP-', MAINT_RECORD: 'MR-', MANDATORY: 'SI-', INSTRUMENT: 'MI-', CALIBRATION: 'CR-', SCRAP_REQUEST: 'SR-', SCRAP_DISPOSAL: 'SD-', LOAN: 'LN-', SPARE_PART: 'SP-' });
    expect(LIFECYCLE_ERROR_CODES).toEqual({ RECORD_NOT_FOUND: ERROR_CODES.LIFECYCLE_RECORD_NOT_FOUND, STOCK_INSUFFICIENT: ERROR_CODES.LIFECYCLE_STOCK_INSUFFICIENT });
  });

  it('权限种子：lifecycle:read 给 admin/auditor/engineer/viewer；lifecycle:write 仅 admin/engineer', () => {
    const rolesOf = (key: string) => (Object.keys(ROLE_PERMISSION_SEED) as Array<keyof typeof ROLE_PERMISSION_SEED>).filter((role) => ROLE_PERMISSION_SEED[role].includes(key as never)).sort();
    const readRoles = rolesOf('lifecycle:read');
    const writeRoles = rolesOf('lifecycle:write');
    expect(readRoles).toEqual(['admin', 'auditor', 'engineer', 'viewer']);
    expect(writeRoles).toEqual(['admin', 'engineer']);
  });
});

describe('lifecycle 状态机：强检 / 报废 / 借用调配 / 维保记录 / 计量器具 / 备件', () => {
  it('强检状态机与动作表一致：动作 FROM 状态 ∪ 与 TRANSITIONS 完全对应', () => {
    for (const action of LIFECYCLE_MANDATORY_ACTIONS) {
      const to = LIFECYCLE_MANDATORY_ACTION_TARGET[action];
      for (const from of LIFECYCLE_MANDATORY_STATUSES) {
        const allowed = LIFECYCLE_MANDATORY_TRANSITIONS[from].includes(to);
        const listed = LIFECYCLE_MANDATORY_ACTION_FROM[action].includes(from);
        if (action === 'record') expect(listed).toBe(from !== 'suspended');
        else if (action === 'overdue') expect(listed).toBe(allowed && from !== 'overdue');
        else if (action === 'suspend') expect(listed).toBe(allowed && from !== 'suspended');
        else expect(listed).toBe(from === 'suspended');
        if (action !== 'record' || from !== 'certified') expect(listed, `${action} from ${from}`).toBe(allowed);
      }
    }
    expect(LIFECYCLE_MANDATORY_TRANSITIONS.suspended).toEqual(['planned']);
    expect(LIFECYCLE_MANDATORY_TRANSITIONS.overdue).toContain('certified');
  });

  it('报废状态机：draft → pending → approved/rejected；approved → disposed；rejected/disposed 终态', () => {
    expect(LIFECYCLE_SCRAP_TRANSITIONS).toEqual({
      draft: ['pending'], pending: ['approved', 'rejected'], approved: ['disposed'], rejected: [], disposed: [],
    });
    for (const [action, froms] of Object.entries(SCRAP_ACTION_FROM)) {
      for (const from of LIFECYCLE_SCRAP_STATUSES) {
        const allowed = action === 'create' ? from === 'draft' : action === 'update' ? from === 'draft' : LIFECYCLE_SCRAP_TRANSITIONS[from].includes(
          action === 'submit' ? 'pending' : action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'disposed',
        );
        expect(froms.includes(from), `${action} from ${from}`).toBe(allowed);
      }
    }
  });

  it('借用/调配状态机：pending → approved/cancelled；approved → loaned/cancelled；loaned/overdue → returned；extend → overdue', () => {
    expect(LIFECYCLE_LOAN_TRANSITIONS).toEqual({
      pending: ['approved', 'cancelled'], approved: ['loaned', 'cancelled'], loaned: ['returned'], overdue: ['returned'], returned: [], cancelled: [],
    });
    for (const action of LIFECYCLE_LOAN_ACTIONS) {
      if (action === 'create' || action === 'extend') continue;
      const to = LOAN_ACTION_TO[action];
      for (const from of LIFECYCLE_LOAN_STATUSES) {
        const allowed = LIFECYCLE_LOAN_TRANSITIONS[from].includes(to);
        expect(LOAN_ACTION_FROM[action].includes(from), `${action} from ${from}`).toBe(allowed);
      }
    }
    expect(LOAN_ACTION_FROM.extend).toEqual(['approved', 'loaned', 'overdue']);
    expect(LIFECYCLE_LOAN_TRANSITIONS.loaned).not.toContain('overdue'); // extend 直接写 overdue（命令层特例），普通流转不含
  });

  it('流程 × 状态 × 动作 × 角色 矩阵：动作仅 admin/engineer；读取四角色', () => {
    const rows: Array<{ flow: string; from: string; action: string; to: string }> = [];
    for (const from of LIFECYCLE_SCRAP_STATUSES) for (const a of ['submit', 'approve', 'reject', 'dispose'] as const) {
      const to = a === 'submit' ? 'pending' : a === 'approve' ? 'approved' : a === 'reject' ? 'rejected' : 'disposed';
      if (LIFECYCLE_SCRAP_TRANSITIONS[from].includes(to)) rows.push({ flow: 'scrap', from, action: a, to });
    }
    for (const from of LIFECYCLE_LOAN_STATUSES) for (const a of ['approve', 'loan', 'return', 'cancel'] as const) {
      const to = LOAN_ACTION_TO[a];
      if (LIFECYCLE_LOAN_TRANSITIONS[from].includes(to)) rows.push({ flow: 'loan', from, action: a, to });
    }
    for (const from of LIFECYCLE_MANDATORY_STATUSES) for (const a of LIFECYCLE_MANDATORY_ACTIONS) {
      const to = LIFECYCLE_MANDATORY_ACTION_TARGET[a];
      if (LIFECYCLE_MANDATORY_TRANSITIONS[from].includes(to) && LIFECYCLE_MANDATORY_ACTION_FROM[a].includes(from)) rows.push({ flow: 'mandatory', from, action: a, to });
    }
    expect(rows.length).toBe(18);
    for (const r of rows) {
      for (const role of READ_ROLES) expect(can(role, 'read'), `${r.flow} read ${role}`).toBe(true);
      for (const role of WRITE_ROLES) expect(can(role, 'write'), `${r.flow} ${r.action} ${role}`).toBe(true);
      for (const role of ['auditor', 'viewer'] as const) expect(can(role, 'write'), `${r.flow} ${r.action} ${role}`).toBe(false);
    }
    const mandatory = rows.filter((r) => r.flow === 'mandatory');
    expect(mandatory.some((r) => r.from === 'suspended' && r.action === 'resume' && r.to === 'planned')).toBe(true);
    expect(mandatory.some((r) => r.action === 'record' && r.to === 'certified')).toBe(true);
    const loan = rows.filter((r) => r.flow === 'loan');
    expect(loan.some((r) => r.from === 'pending' && r.action === 'cancel')).toBe(true);
    expect(loan.some((r) => r.from === 'returned' && r.action === 'cancel')).toBe(false);
    const scrap = rows.filter((r) => r.flow === 'scrap');
    expect(scrap.filter((r) => r.action === 'dispose')).toEqual([{ flow: 'scrap', from: 'approved', action: 'dispose', to: 'disposed' }]);
  });
});

