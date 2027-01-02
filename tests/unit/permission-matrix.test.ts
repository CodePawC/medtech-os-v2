import { describe, it, expect } from 'vitest';
import {
  PERMISSION_MATRIX,
  PERMISSIONS,
  PUBLIC_PERMISSION,
  ROLE_PERMISSION_SEED,
  ROLE_CODES,
  scanRouteDeclarations,
  ALL_ROLES,
} from '../helpers/permission-matrix.js';

describe('权限矩阵基线（每接口 × 每角色允许/拒绝）', () => {
  it('矩阵覆盖所有路由声明（方法 + 路径一一对应，无遗漏、无多余；含 withTypeProvider 路由）', () => {
    const declared = scanRouteDeclarations().map((d) => `${d.method} ${d.path}`).sort();
    const matrix = PERMISSION_MATRIX.map((e) => `${e.method} ${e.path}`).sort();
    expect(declared).toEqual(matrix);
    // 防回归：health/home/events 使用 app.withTypeProvider<ZodTypeProvider>().get(...)，扫描正则必须覆盖
    expect(declared).toContain('GET /api/health');
    expect(declared).toContain('GET /');
    expect(declared).toContain('GET /api/v2/events');
    expect(declared).toHaveLength(751);
  });

  it('每个路由源码声明的 permission 与矩阵一致', () => {
    const declared = new Map(scanRouteDeclarations().map((d) => [`${d.method} ${d.path}`, d.permission]));
    for (const ep of PERMISSION_MATRIX) {
      expect(declared.get(`${ep.method} ${ep.path}`), `${ep.method} ${ep.path}`).toBe(ep.permission);
    }
  });

  it('每接口 × 每角色期望：匿名仅 public 允许；非 public 需会话；角色期望与 ROLE_PERMISSION_SEED 一致', () => {
    for (const ep of PERMISSION_MATRIX) {
      const label = `${ep.method} ${ep.path}`;
      if (ep.permission === PUBLIC_PERMISSION) {
        expect(ep.requiresSession, label).toBe(false);
        expect(ep.expected.anonymous, label).toBe('allow');
        for (const role of ALL_ROLES) expect(ep.expected[role], label).toBe('allow');
      } else {
        expect(ep.requiresSession, label).toBe(true);
        expect(ep.expected.anonymous, label).toBe('deny');
        for (const role of ALL_ROLES) {
          const shouldAllow = (ROLE_PERMISSION_SEED[role] as readonly string[]).includes(ep.permission);
          expect(ep.expected[role], `${label} as ${role}`).toBe(shouldAllow ? 'allow' : 'deny');
        }
      }
      expect(Object.keys(ep.expected).sort()).toEqual(['admin', 'anonymous', 'auditor', 'engineer', 'viewer'].sort());
    }
  });

  it('矩阵规模：751 条路由 × 5 主体（匿名 + 4 角色）；角色权限边界符合蓝图', () => {
    expect(PERMISSION_MATRIX).toHaveLength(751);
    const find = (method: string, path: string) => PERMISSION_MATRIX.find((e) => e.method === method && e.path === path)!;
    expect(find('GET', '/api/v2/users').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'deny', viewer: 'deny' });
    expect(find('PUT', '/api/v2/users/:id/roles').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'deny', viewer: 'deny' });
    // 用户管理最小闭环：写接口（建号/重置口令/启停 + SSR 表单）仅 admin；GET /users 与用户只读一致（admin/auditor）
    expect(find('POST', '/api/v2/users').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'deny', viewer: 'deny' });
    expect(find('POST', '/users').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'deny', viewer: 'deny' });
    expect(find('POST', '/api/v2/users/:id/deactivate').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'deny', viewer: 'deny' });
    expect(find('POST', '/users/:id/reset-password').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'deny', viewer: 'deny' });
    expect(find('GET', '/users').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'deny', viewer: 'deny' });
    expect(find('GET', '/api/v2/audit-logs').expected).toMatchObject({ admin: 'allow', auditor: 'allow', engineer: 'deny', viewer: 'deny' });
    expect(find('PUT', '/api/v2/roles/:code/permissions').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'deny', viewer: 'deny' });
    expect(find('GET', '/api/v2/roles').expected).toMatchObject({ admin: 'allow', auditor: 'allow', engineer: 'deny', viewer: 'deny' });
    expect(find('GET', '/api/v2/events').expected).toMatchObject({ admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/api/v2/auth/me').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    // S3-a：master:write 仅 admin；master:read 四角色均可；equipment:write 仅 admin/engineer；equipment:read 四角色均可
    expect(find('POST', '/api/v2/master-data/departments').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'deny', viewer: 'deny' });
    expect(find('PUT', '/api/v2/master-data/dictionaries/:category/:code').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'deny', viewer: 'deny' });
    expect(find('POST', '/master-data/:tab/:id/deactivate').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'deny', viewer: 'deny' });
    expect(find('GET', '/api/v2/master-data/departments').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/master-data').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('POST', '/api/v2/equipment').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('PUT', '/api/v2/equipment/:id').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('GET', '/api/v2/equipment/:id/history').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/equipment/:id/edit').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    // P3：非医设备台账（non_medical_equipment:write 仅 admin/engineer；non_medical_equipment:read 四角色均可）
    expect(find('POST', '/api/v2/non-medical-equipment').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('PUT', '/api/v2/non-medical-equipment/:id').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/non-medical-equipment/inventories/:id/start').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('GET', '/api/v2/non-medical-equipment').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/api/v2/non-medical-equipment/export').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/api/v2/non-medical-equipment/:id/history').expected).toMatchObject({ admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/non-medical-equipment').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/non-medical-equipment/new').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    // S3-d：notice:write 仅 admin；notice:read 四角色均可（含标记已读）
    expect(find('POST', '/api/v2/notices').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'deny', viewer: 'deny' });
    expect(find('PUT', '/api/v2/notices/:id').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'deny', viewer: 'deny' });
    expect(find('POST', '/api/v2/notices/:id/publish').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'deny', viewer: 'deny' });
    expect(find('POST', '/api/v2/notices/:id/archive').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'deny', viewer: 'deny' });
    expect(find('POST', '/notices/:id/publish').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'deny', viewer: 'deny' });
    expect(find('GET', '/notices/new').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'deny', viewer: 'deny' });
    expect(find('GET', '/api/v2/notices').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/api/v2/notices/unread-count').expected).toMatchObject({ admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('POST', '/api/v2/notices/:id/read').expected).toMatchObject({ admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/notices').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('POST', '/notices/:id/read').expected).toMatchObject({ admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    // S3-b：workorder:dispatch 给 admin/engineer；workorder:write 给 admin/engineer；workorder:read 四角色均可
    expect(find('POST', '/api/v2/workorders').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/workorders/:id/dispatch').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/workorders/:id/dispatch').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/workorders/:id/accept').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/workorders/:id/clinical-accept').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/workorders/:id/close').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('GET', '/api/v2/workorders').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/api/v2/workorders/:id/history').expected).toMatchObject({ admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/workorders').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/workorders/new').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    // S3-c：审批 6 类沿用 approval:read/create/decide/archive（打印页 approval:read；归档仅 admin）
    expect(find('GET', '/approvals/:id/print').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('POST', '/api/v2/approvals').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/approvals/:id/decisions').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/approvals/:id/archive').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'deny', viewer: 'deny' });
    // S3-e：attachment:write 给 admin/engineer；attachment:read 四角色均可
    expect(find('POST', '/api/v2/attachments').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('DELETE', '/api/v2/attachments/:id').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('GET', '/api/v2/attachments/:id').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/api/v2/attachments/:id/download').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    // S5-b：project:read/tender:read 四角色均可；project:write/tender:write 给 admin/engineer（auditor/viewer 只读）
    expect(find('GET', '/api/v2/projects').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/api/v2/projects/key-projects').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('POST', '/api/v2/projects').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('PUT', '/api/v2/projects/:id').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/projects/:id/status').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/projects/:id/milestones').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/projects/:id/weekly-reports').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('GET', '/api/v2/projects/:id').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('POST', '/projects').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/projects/:id/status').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('GET', '/projects/new').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('GET', '/projects').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/key-projects').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/api/v2/tenders').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('POST', '/api/v2/tenders').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/tenders/:id/action').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/tenders/:id/bidders').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/tenders/:id/action').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('GET', '/tenders/new').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('GET', '/tenders').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    // S5-a：inspection:read 四角色均可；inspection:write 给 admin/engineer；inspection:verify（风险验证/关闭）仅 admin
    expect(find('GET', '/api/v2/inspections/plans').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('POST', '/api/v2/inspections/plans').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/inspections/tasks').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/inspections/tasks/:id/complete').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/inspection-risks/:id/verify').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'deny', viewer: 'deny' });
    expect(find('POST', '/api/v2/inspection-risks/:id/close').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'deny', viewer: 'deny' });
    expect(find('POST', '/inspection-risks/:id/verify').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'deny', viewer: 'deny' });
    expect(find('GET', '/inspections/tasks/:id').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/inspections/tasks/new').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    // S5 P1 portal：公开门户 API/SSR 匿名可读；portal:read 四角色均可；portal:write 仅 admin；portal:supplier 仅 admin/engineer（供应商身份绑定）
    expect(find('GET', '/api/v2/public/contents').expected).toMatchObject({ anonymous: 'allow', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/api/v2/public/announcements').expected).toMatchObject({ anonymous: 'allow', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/api/v2/public/contacts').expected).toMatchObject({ anonymous: 'allow', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/portal/public').expected).toMatchObject({ anonymous: 'allow', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/portal/public/announcements/:id').expected).toMatchObject({ anonymous: 'allow', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/api/v2/portal/contents').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/portal').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/api/v2/portal/suppliers/:id').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('POST', '/api/v2/portal/contents').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'deny', viewer: 'deny' });
    expect(find('PUT', '/api/v2/portal/announcements/:id').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'deny', viewer: 'deny' });
    expect(find('POST', '/api/v2/portal/suppliers').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'deny', viewer: 'deny' });
    expect(find('POST', '/api/v2/portal/orders/:id/transition').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'deny', viewer: 'deny' });
    expect(find('POST', '/portal/suppliers/:id/accounts').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'deny', viewer: 'deny' });
    expect(find('GET', '/portal/contents/new').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'deny', viewer: 'deny' });
    expect(find('GET', '/api/v2/portal/supplier/me').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/portal/supplier/orders/:id/transition').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/portal/supplier/invoices').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('GET', '/portal/supplier').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/portal/supplier/qualifications').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    // S5-b：finance:read 四角色均可；finance:write 给 admin/engineer（auditor/viewer 只读）
    expect(find('GET', '/api/v2/finance/contracts').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('POST', '/api/v2/finance/contracts').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/finance/invoices/:id/status').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/finance/budgets/:id/executions').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/finance/depreciation').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('GET', '/api/v2/finance/fixed-assets/:id').expected).toMatchObject({ admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/finance').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/finance/contracts/new').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/finance/depreciation').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    // S5 P1 repair-incentive：incentive:read 四角色均可；write 给 admin/engineer；redeem 给 admin/engineer；manage 仅 admin
    expect(find('GET', '/api/v2/repair-incentive/leaderboard').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('POST', '/api/v2/repair-incentive/rules').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/repair-incentive/points/award').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/repair-incentive/redemptions').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/repair-incentive/redemptions/:id/action').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'deny', viewer: 'deny' });
    expect(find('GET', '/incentive').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/incentive/rules/new').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('GET', '/incentive/rewards/:id/redeem').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/incentive/redemptions/:id/action').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'deny', viewer: 'deny' });
    // S5-a lifecycle：lifecycle:read 四角色均可；lifecycle:write 给 admin/engineer（auditor/viewer 只读）
    expect(find('GET', '/lifecycle').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/api/v2/lifecycle/maintenance/plans').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/api/v2/lifecycle/spare-parts-movements').expected).toMatchObject({ admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('POST', '/api/v2/lifecycle/maintenance/plans').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/lifecycle/scrap/:id/approve').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/lifecycle/loans/:id/approve').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('GET', '/lifecycle/spare-parts/new').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/lifecycle/mandatory/:id/record').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    // 0016 终端台账：terminal:read 四角色均可；terminal:write 给 admin/engineer（auditor/viewer 只读）
    expect(find('GET', '/api/v2/terminals').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/api/v2/terminals/:id/history').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('POST', '/api/v2/terminals').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('PUT', '/api/v2/terminals/:id').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/terminals/:id/status').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/terminals/intake-batches/:id/complete').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/terminals/changes/:id/approve').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('PUT', '/api/v2/terminals/inventories/:id/items/:itemId').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('GET', '/terminals').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/terminals/new').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('GET', '/terminals/changes/new').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/terminals/inventories/:id/items/:itemId').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    // P5 固定资产台账：fixed_asset:read 四角色均可；fixed_asset:write 给 admin/engineer（auditor/viewer 只读）
    expect(find('GET', '/fixed-assets').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/api/v2/fixed-assets').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/api/v2/fixed-assets/:id/history').expected).toMatchObject({ admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('POST', '/api/v2/fixed-assets').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/fixed-assets/:id/depreciate').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/api/v2/fixed-assets/depreciations/batch').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('GET', '/fixed-assets/depreciation/batch').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('POST', '/fixed-assets/depreciation/batch').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('GET', '/api/v2/fixed-assets/export').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('GET', '/api/v2/fixed-assets/reconciliations/:id/export').expected).toMatchObject({ anonymous: 'deny', admin: 'allow', auditor: 'allow', engineer: 'allow', viewer: 'allow' });
    expect(find('POST', '/api/v2/fixed-assets/changes/:id/approve').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('POST', '/fixed-assets').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
    expect(find('GET', '/fixed-assets/changes/new').expected).toMatchObject({ admin: 'allow', auditor: 'deny', engineer: 'allow', viewer: 'deny' });
  });

  it('管理员拥有全部权限点；非管理员角色不能写入用户/角色/审计（只读边界）', () => {
    expect([...ROLE_PERMISSION_SEED[ROLE_CODES.ADMIN]].sort()).toEqual(Object.values(PERMISSIONS).sort());
    for (const role of [ROLE_CODES.AUDITOR, ROLE_CODES.ENGINEER, ROLE_CODES.VIEWER] as const) {
      expect(ROLE_PERMISSION_SEED[role]).not.toContain(PERMISSIONS.USERS_WRITE);
      expect(ROLE_PERMISSION_SEED[role]).not.toContain(PERMISSIONS.ROLES_WRITE);
      expect(ROLE_PERMISSION_SEED[role]).not.toContain(PERMISSIONS.AUTH_SESSIONS_REVOKE_ANY);
    }
  });
});
