import { describe, it, expect } from 'vitest';
import {
  PERMISSIONS,
  PERMISSION_CATALOG,
  ROLE_CATALOG,
  ROLE_CODES,
  ROLE_PERMISSION_SEED,
  PUBLIC_PERMISSION,
  ANONYMOUS,
  hasPermission,
  requirePermission,
  assertPermission,
  can,
  permissionsForRoles,
} from '../../server/shared/rbac.js';
import { ERROR_CODES } from '../../server/shared/errors.js';

describe('shared/rbac 权限点目录与角色映射', () => {
  it('权限点 key 全局唯一，格式为 module:action（或 module:sub:action）', () => {
    const keys = PERMISSION_CATALOG.map((p) => p.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.length).toBe(58);
    for (const k of keys) expect(k).toMatch(/^[a-z][a-z0-9_-]*(:[a-z][a-z0-9_-]*)+$/);
    for (const p of PERMISSION_CATALOG) expect(p.description.length).toBeGreaterThan(0);
  });

  it('角色目录：admin/auditor/engineer/viewer；admin 拥有全部权限点', () => {
    expect(ROLE_CATALOG.map((r) => r.code)).toEqual(['admin', 'auditor', 'engineer', 'viewer']);
    expect(ROLE_CODES).toEqual({ ADMIN: 'admin', AUDITOR: 'auditor', ENGINEER: 'engineer', VIEWER: 'viewer' });
    expect([...ROLE_PERMISSION_SEED.admin].sort()).toEqual(PERMISSION_CATALOG.map((p) => p.key).sort());
    for (const role of ROLE_CATALOG) {
      const perms = ROLE_PERMISSION_SEED[role.code];
      expect(perms.length, `${role.code} 应有权限点`).toBeGreaterThan(0);
      for (const p of perms) expect(PERMISSION_CATALOG.map((x) => x.key)).toContain(p);
    }
  });

  it('角色权限边界：auditor 只读（含 audit:read/users:read），engineer 有 workorder:dispatch 无 users:write，viewer 只读业务', () => {
    expect(ROLE_PERMISSION_SEED.auditor).toContain(PERMISSIONS.AUDIT_READ);
    expect(ROLE_PERMISSION_SEED.auditor).not.toContain(PERMISSIONS.USERS_WRITE);
    expect(ROLE_PERMISSION_SEED.auditor).not.toContain(PERMISSIONS.WORKORDER_DISPATCH);
    expect(ROLE_PERMISSION_SEED.engineer).toContain(PERMISSIONS.WORKORDER_DISPATCH);
    expect(ROLE_PERMISSION_SEED.engineer).not.toContain(PERMISSIONS.USERS_WRITE);
    expect(ROLE_PERMISSION_SEED.viewer).toContain(PERMISSIONS.EQUIPMENT_READ);
    expect(ROLE_PERMISSION_SEED.viewer).not.toContain(PERMISSIONS.EQUIPMENT_WRITE);
    expect(ROLE_PERMISSION_SEED.viewer).not.toContain(PERMISSIONS.ROLES_WRITE);
    // S3-a：master:read 给 auditor/engineer/viewer；master:write 仅 admin
    for (const role of ['auditor', 'engineer', 'viewer'] as const) {
      expect(ROLE_PERMISSION_SEED[role]).toContain(PERMISSIONS.MASTER_READ);
      expect(ROLE_PERMISSION_SEED[role]).not.toContain(PERMISSIONS.MASTER_WRITE);
    }
    expect(ROLE_PERMISSION_SEED.admin).toContain(PERMISSIONS.MASTER_WRITE);
    // S3-d：notice:read 给 auditor/engineer/viewer；notice:write 仅 admin
    for (const role of ['auditor', 'engineer', 'viewer'] as const) {
      expect(ROLE_PERMISSION_SEED[role]).toContain(PERMISSIONS.NOTICE_READ);
      expect(ROLE_PERMISSION_SEED[role]).not.toContain(PERMISSIONS.NOTICE_WRITE);
    }
    expect(ROLE_PERMISSION_SEED.admin).toContain(PERMISSIONS.NOTICE_WRITE);
    expect(ROLE_PERMISSION_SEED.admin).toContain(PERMISSIONS.NOTICE_READ);
    // S3-e：attachment:read 给 auditor/engineer/viewer；attachment:write 给 admin/engineer
    for (const role of ['auditor', 'engineer', 'viewer'] as const) {
      expect(ROLE_PERMISSION_SEED[role]).toContain(PERMISSIONS.ATTACHMENT_READ);
    }
    for (const role of ['auditor', 'viewer'] as const) {
      expect(ROLE_PERMISSION_SEED[role]).not.toContain(PERMISSIONS.ATTACHMENT_WRITE);
    }
    expect(ROLE_PERMISSION_SEED.engineer).toContain(PERMISSIONS.ATTACHMENT_WRITE);
    expect(ROLE_PERMISSION_SEED.admin).toContain(PERMISSIONS.ATTACHMENT_WRITE);
    expect(ROLE_PERMISSION_SEED.admin).toContain(PERMISSIONS.ATTACHMENT_READ);
    // S5-b：project:read/tender:read 给 auditor/engineer/viewer；project:write/tender:write 给 admin/engineer
    for (const role of ['auditor', 'engineer', 'viewer'] as const) {
      expect(ROLE_PERMISSION_SEED[role]).toContain(PERMISSIONS.PROJECT_READ);
      expect(ROLE_PERMISSION_SEED[role]).toContain(PERMISSIONS.TENDER_READ);
    }
    for (const role of ['auditor', 'viewer'] as const) {
      expect(ROLE_PERMISSION_SEED[role]).not.toContain(PERMISSIONS.PROJECT_WRITE);
      expect(ROLE_PERMISSION_SEED[role]).not.toContain(PERMISSIONS.TENDER_WRITE);
    }
    for (const role of ['admin', 'engineer'] as const) {
      expect(ROLE_PERMISSION_SEED[role]).toContain(PERMISSIONS.PROJECT_WRITE);
      expect(ROLE_PERMISSION_SEED[role]).toContain(PERMISSIONS.TENDER_WRITE);
    }
    // S5-a：inspection:read/lifecycle:read 四角色均可；inspection:write/lifecycle:write 给 admin/engineer；inspection:verify 仅 admin
    for (const role of ['auditor', 'engineer', 'viewer'] as const) {
      expect(ROLE_PERMISSION_SEED[role]).toContain(PERMISSIONS.INSPECTION_READ);
      expect(ROLE_PERMISSION_SEED[role]).toContain(PERMISSIONS.LIFECYCLE_READ);
      expect(ROLE_PERMISSION_SEED[role]).not.toContain(PERMISSIONS.INSPECTION_VERIFY);
    }
    for (const role of ['auditor', 'viewer'] as const) {
      expect(ROLE_PERMISSION_SEED[role]).not.toContain(PERMISSIONS.INSPECTION_WRITE);
      expect(ROLE_PERMISSION_SEED[role]).not.toContain(PERMISSIONS.LIFECYCLE_WRITE);
    }
    expect(ROLE_PERMISSION_SEED.engineer).toContain(PERMISSIONS.INSPECTION_WRITE);
    expect(ROLE_PERMISSION_SEED.engineer).toContain(PERMISSIONS.LIFECYCLE_WRITE);
    expect(ROLE_PERMISSION_SEED.engineer).not.toContain(PERMISSIONS.INSPECTION_VERIFY);
    expect(ROLE_PERMISSION_SEED.admin).toContain(PERMISSIONS.INSPECTION_VERIFY);
    expect(ROLE_PERMISSION_SEED.admin).toContain(PERMISSIONS.LIFECYCLE_WRITE);
    // S5-c：negotiation:read 给 auditor/engineer/viewer；写/主持/会签仅 admin+engineer；archive 仅 admin
    for (const role of ['auditor', 'engineer', 'viewer'] as const) {
      expect(ROLE_PERMISSION_SEED[role]).toContain(PERMISSIONS.NEGOTIATION_READ);
    }
    for (const role of ['auditor', 'viewer'] as const) {
      expect(ROLE_PERMISSION_SEED[role]).not.toContain(PERMISSIONS.NEGOTIATION_CREATE);
      expect(ROLE_PERMISSION_SEED[role]).not.toContain(PERMISSIONS.NEGOTIATION_QUOTE);
      expect(ROLE_PERMISSION_SEED[role]).not.toContain(PERMISSIONS.NEGOTIATION_HOST);
      expect(ROLE_PERMISSION_SEED[role]).not.toContain(PERMISSIONS.NEGOTIATION_SIGNOFF);
      expect(ROLE_PERMISSION_SEED[role]).not.toContain(PERMISSIONS.NEGOTIATION_ARCHIVE);
    }
    for (const perm of [
      PERMISSIONS.NEGOTIATION_READ,
      PERMISSIONS.NEGOTIATION_CREATE,
      PERMISSIONS.NEGOTIATION_QUOTE,
      PERMISSIONS.NEGOTIATION_HOST,
      PERMISSIONS.NEGOTIATION_SIGNOFF,
    ] as const) {
      expect(ROLE_PERMISSION_SEED.engineer).toContain(perm);
    }
    expect(ROLE_PERMISSION_SEED.engineer).not.toContain(PERMISSIONS.NEGOTIATION_ARCHIVE);
    expect(ROLE_PERMISSION_SEED.admin).toContain(PERMISSIONS.NEGOTIATION_ARCHIVE);
    expect(ROLE_PERMISSION_SEED.admin).toContain(PERMISSIONS.NEGOTIATION_READ);
    // S5 P1 portal：portal:read 给 auditor/engineer/viewer；portal:write 仅 admin；portal:supplier 给 admin/engineer
    for (const role of ['auditor', 'engineer', 'viewer'] as const) {
      expect(ROLE_PERMISSION_SEED[role]).toContain(PERMISSIONS.PORTAL_READ);
      expect(ROLE_PERMISSION_SEED[role]).not.toContain(PERMISSIONS.PORTAL_WRITE);
    }
    for (const role of ['auditor', 'viewer'] as const) {
      expect(ROLE_PERMISSION_SEED[role]).not.toContain(PERMISSIONS.PORTAL_SUPPLIER);
    }
    expect(ROLE_PERMISSION_SEED.engineer).toContain(PERMISSIONS.PORTAL_SUPPLIER);
    expect(ROLE_PERMISSION_SEED.admin).toContain(PERMISSIONS.PORTAL_WRITE);
    expect(ROLE_PERMISSION_SEED.admin).toContain(PERMISSIONS.PORTAL_SUPPLIER);
    expect(Object.values(ROLE_PERMISSION_SEED).reduce((n, p) => n + p.length, 0)).toBe(154);
    // S5-b：finance:read 四角色均可；finance:write 给 admin/engineer（auditor/viewer 只读）
    for (const role of ['auditor', 'engineer', 'viewer'] as const) {
      expect(ROLE_PERMISSION_SEED[role]).toContain(PERMISSIONS.FINANCE_READ);
    }
    for (const role of ['auditor', 'viewer'] as const) {
      expect(ROLE_PERMISSION_SEED[role]).not.toContain(PERMISSIONS.FINANCE_WRITE);
    }
    for (const role of ['admin', 'engineer'] as const) {
      expect(ROLE_PERMISSION_SEED[role]).toContain(PERMISSIONS.FINANCE_WRITE);
    }
    // S5 P1 repair-incentive：incentive:read 四角色均可；write/redeem 给 admin/engineer；manage 仅 admin
    for (const role of ['auditor', 'engineer', 'viewer'] as const) {
      expect(ROLE_PERMISSION_SEED[role]).toContain(PERMISSIONS.INCENTIVE_READ);
      expect(ROLE_PERMISSION_SEED[role]).not.toContain(PERMISSIONS.INCENTIVE_MANAGE);
    }
    for (const role of ['auditor', 'viewer'] as const) {
      expect(ROLE_PERMISSION_SEED[role]).not.toContain(PERMISSIONS.INCENTIVE_WRITE);
      expect(ROLE_PERMISSION_SEED[role]).not.toContain(PERMISSIONS.INCENTIVE_REDEEM);
    }
    for (const role of ['admin', 'engineer'] as const) {
      expect(ROLE_PERMISSION_SEED[role]).toContain(PERMISSIONS.INCENTIVE_WRITE);
      expect(ROLE_PERMISSION_SEED[role]).toContain(PERMISSIONS.INCENTIVE_REDEEM);
    }
    expect(ROLE_PERMISSION_SEED.admin).toContain(PERMISSIONS.INCENTIVE_MANAGE);
    expect(ROLE_PERMISSION_SEED.engineer).not.toContain(PERMISSIONS.INCENTIVE_MANAGE);
    // 0016 asset ledgers：non_medical_equipment/terminal/fixed_asset 的 read 四角色均可；write 仅 admin/engineer
    for (const role of ['auditor', 'engineer', 'viewer'] as const) {
      expect(ROLE_PERMISSION_SEED[role]).toContain(PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ);
      expect(ROLE_PERMISSION_SEED[role]).toContain(PERMISSIONS.TERMINAL_READ);
      expect(ROLE_PERMISSION_SEED[role]).toContain(PERMISSIONS.FIXED_ASSET_READ);
    }
    for (const role of ['auditor', 'viewer'] as const) {
      expect(ROLE_PERMISSION_SEED[role]).not.toContain(PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE);
      expect(ROLE_PERMISSION_SEED[role]).not.toContain(PERMISSIONS.TERMINAL_WRITE);
      expect(ROLE_PERMISSION_SEED[role]).not.toContain(PERMISSIONS.FIXED_ASSET_WRITE);
    }
    for (const role of ['admin', 'engineer'] as const) {
      expect(ROLE_PERMISSION_SEED[role]).toContain(PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE);
      expect(ROLE_PERMISSION_SEED[role]).toContain(PERMISSIONS.TERMINAL_WRITE);
      expect(ROLE_PERMISSION_SEED[role]).toContain(PERMISSIONS.FIXED_ASSET_WRITE);
    }
    expect(ROLE_PERMISSION_SEED.admin).toContain(PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ);
    expect(ROLE_PERMISSION_SEED.admin).toContain(PERMISSIONS.TERMINAL_READ);
    expect(ROLE_PERMISSION_SEED.admin).toContain(PERMISSIONS.FIXED_ASSET_READ);
  });

  it('hasPermission / requirePermission / assertPermission / can：匿名 401、缺权限 403', () => {
    const viewer = { userId: 'u1', role: 'viewer', permissions: ROLE_PERMISSION_SEED.viewer };
    expect(hasPermission(viewer, PERMISSIONS.EQUIPMENT_READ)).toBe(true);
    expect(hasPermission(viewer, PERMISSIONS.EQUIPMENT_WRITE)).toBe(false);
    expect(hasPermission(ANONYMOUS, PERMISSIONS.EQUIPMENT_READ)).toBe(false);
    expect(can(viewer, PERMISSIONS.EQUIPMENT_READ)).toBe(true);
    expect(can(viewer, PERMISSIONS.EQUIPMENT_WRITE)).toBe(false);
    expect(assertPermission(viewer, PERMISSIONS.EQUIPMENT_READ)).toBe(true);
    expect(() => requirePermission(ANONYMOUS, PERMISSIONS.EQUIPMENT_READ)).toThrowError(
      expect.objectContaining({ code: ERROR_CODES.UNAUTHORIZED, status: 401 }),
    );
    expect(() => requirePermission(viewer, PERMISSIONS.EQUIPMENT_WRITE)).toThrowError(
      expect.objectContaining({ code: ERROR_CODES.FORBIDDEN, status: 403 }),
    );
  });

  it('permissionsForRoles 合并多角色权限并去重；未知角色忽略', () => {
    const merged = permissionsForRoles(['viewer', 'engineer', 'viewer', 'nope']);
    expect(new Set(merged).size).toBe(merged.length);
    expect(merged).toEqual(expect.arrayContaining([PERMISSIONS.EQUIPMENT_WRITE, PERMISSIONS.WORKORDER_DISPATCH, PERMISSIONS.EQUIPMENT_READ]));
    expect(permissionsForRoles(['nope'])).toEqual([]);
  });

  it('PUBLIC_PERMISSION 为哨兵值 public，不在权限点目录内', () => {
    expect(PUBLIC_PERMISSION).toBe('public');
    expect(PERMISSION_CATALOG.map((p) => p.key)).not.toContain(PUBLIC_PERMISSION);
  });
});
