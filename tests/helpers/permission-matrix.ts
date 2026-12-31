import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  PERMISSIONS,
  PUBLIC_PERMISSION,
  ROLE_CATALOG,
  ROLE_PERMISSION_SEED,
  ROLE_CODES,
  type RoleCode,
} from '../../server/shared/rbac.js';
export { PERMISSIONS, PUBLIC_PERMISSION, ROLE_CATALOG, ROLE_PERMISSION_SEED };
export { ROLE_CODES };

/** 权限矩阵基线（蓝图 §2.4 / 门禁 5）：每个 API 接口 × 每个角色（admin/auditor/engineer/viewer）+ 匿名 的允许/拒绝期望。
 * 与 tests/integration/rbac-matrix.test.ts（真实会话 + DB 种子）共用本表；单测断言本表与路由源码 config.permission 一致，防止新增接口未登记矩阵或声明漂移。 */
export type Expected = 'allow' | 'deny';
export type Subject = 'anonymous' | RoleCode;

export interface MatrixEndpoint {
  readonly method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  readonly path: string;
  readonly permission: string;
  readonly requiresSession: boolean;
  readonly expected: Record<Subject, Expected>;
}

export const ALL_ROLES = ROLE_CATALOG.map((r) => r.code);

function byPermission(permission: string, publicRoute = false): Record<Subject, Expected> {
  const out = { anonymous: publicRoute ? 'allow' : 'deny' } as Record<Subject, Expected>;
  for (const role of ALL_ROLES) out[role] = publicRoute || ROLE_PERMISSION_SEED[role].includes(permission as never) ? 'allow' : 'deny';
  return out;
}

/** 紧凑声明多条同权限/同会话/同期望的路由（保持矩阵单文件 ≤400 行）。 */
function eps(permission: string, requiresSession: boolean, expected: Record<Subject, Expected>, items: ReadonlyArray<string>): MatrixEndpoint[] {
  return items.map((it) => {
    const sp = it.indexOf(' ');
    return { method: it.slice(0, sp) as MatrixEndpoint['method'], path: it.slice(sp + 1), permission, requiresSession, expected };
  });
}

/** 每个接口的期望（API + SSR 页面）。顺序与 OpenAPI paths 对应。 */
export const PERMISSION_MATRIX: readonly MatrixEndpoint[] = [
  { method: 'GET', path: '/api/health', permission: PUBLIC_PERMISSION, requiresSession: false, expected: byPermission(PUBLIC_PERMISSION, true) },
  { method: 'GET', path: '/', permission: PUBLIC_PERMISSION, requiresSession: false, expected: byPermission(PUBLIC_PERMISSION, true) },
  { method: 'GET', path: '/login', permission: PUBLIC_PERMISSION, requiresSession: false, expected: byPermission(PUBLIC_PERMISSION, true) },
  { method: 'POST', path: '/login', permission: PUBLIC_PERMISSION, requiresSession: false, expected: byPermission(PUBLIC_PERMISSION, true) },
  { method: 'GET', path: '/api/v2/events', permission: PERMISSIONS.EVENTS_READ, requiresSession: true, expected: byPermission(PERMISSIONS.EVENTS_READ) },
  { method: 'POST', path: '/api/v2/auth/login', permission: PUBLIC_PERMISSION, requiresSession: false, expected: byPermission(PUBLIC_PERMISSION, true) },
  { method: 'POST', path: '/api/v2/auth/logout', permission: PERMISSIONS.AUTH_LOGOUT, requiresSession: true, expected: byPermission(PERMISSIONS.AUTH_LOGOUT) },
  { method: 'GET', path: '/api/v2/auth/me', permission: PERMISSIONS.AUTH_PROFILE_READ, requiresSession: true, expected: byPermission(PERMISSIONS.AUTH_PROFILE_READ) },
  { method: 'POST', path: '/api/v2/auth/change-password', permission: PERMISSIONS.AUTH_CHANGE_PASSWORD, requiresSession: true, expected: byPermission(PERMISSIONS.AUTH_CHANGE_PASSWORD) },
  { method: 'POST', path: '/api/v2/auth/rotate', permission: PERMISSIONS.AUTH_SESSIONS_ROTATE, requiresSession: true, expected: byPermission(PERMISSIONS.AUTH_SESSIONS_ROTATE) },
  { method: 'GET', path: '/api/v2/auth/sessions', permission: PERMISSIONS.AUTH_SESSIONS_READ, requiresSession: true, expected: byPermission(PERMISSIONS.AUTH_SESSIONS_READ) },
  { method: 'DELETE', path: '/api/v2/auth/sessions/:id', permission: PERMISSIONS.AUTH_SESSIONS_REVOKE, requiresSession: true, expected: byPermission(PERMISSIONS.AUTH_SESSIONS_REVOKE) },
  { method: 'GET', path: '/api/v2/users', permission: PERMISSIONS.USERS_READ, requiresSession: true, expected: byPermission(PERMISSIONS.USERS_READ) },
  { method: 'GET', path: '/api/v2/users/:id', permission: PERMISSIONS.USERS_READ, requiresSession: true, expected: byPermission(PERMISSIONS.USERS_READ) },
  { method: 'GET', path: '/users', permission: PERMISSIONS.USERS_READ, requiresSession: true, expected: byPermission(PERMISSIONS.USERS_READ) },
  // ---- 用户管理（S2 最小闭环）：角色分配 + 创建/重置口令/启停（写接口仅 admin）----
  ...eps(PERMISSIONS.USERS_WRITE, true, byPermission(PERMISSIONS.USERS_WRITE), ['PUT /api/v2/users/:id/roles', 'POST /api/v2/users', 'POST /api/v2/users/:id/reset-password', 'POST /api/v2/users/:id/activate', 'POST /api/v2/users/:id/deactivate', 'POST /users', 'POST /users/:id/reset-password', 'POST /users/:id/activate', 'POST /users/:id/deactivate']),
  { method: 'GET', path: '/api/v2/roles', permission: PERMISSIONS.ROLES_READ, requiresSession: true, expected: byPermission(PERMISSIONS.ROLES_READ) },
  { method: 'PUT', path: '/api/v2/roles/:code/permissions', permission: PERMISSIONS.ROLES_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.ROLES_WRITE) },
  { method: 'GET', path: '/api/v2/permissions', permission: PERMISSIONS.ROLES_READ, requiresSession: true, expected: byPermission(PERMISSIONS.ROLES_READ) },
  { method: 'GET', path: '/api/v2/audit-logs', permission: PERMISSIONS.AUDIT_READ, requiresSession: true, expected: byPermission(PERMISSIONS.AUDIT_READ) },
  { method: 'GET', path: '/change-password', permission: PERMISSIONS.AUTH_CHANGE_PASSWORD, requiresSession: true, expected: byPermission(PERMISSIONS.AUTH_CHANGE_PASSWORD) },
  { method: 'POST', path: '/change-password', permission: PERMISSIONS.AUTH_CHANGE_PASSWORD, requiresSession: true, expected: byPermission(PERMISSIONS.AUTH_CHANGE_PASSWORD) },
  { method: 'POST', path: '/logout', permission: PERMISSIONS.AUTH_LOGOUT, requiresSession: true, expected: byPermission(PERMISSIONS.AUTH_LOGOUT) },
  // ---- 审批（S2-b）：API ----
  { method: 'GET', path: '/api/v2/approvals', permission: PERMISSIONS.APPROVAL_READ, requiresSession: true, expected: byPermission(PERMISSIONS.APPROVAL_READ) },
  { method: 'POST', path: '/api/v2/approvals', permission: PERMISSIONS.APPROVAL_CREATE, requiresSession: true, expected: byPermission(PERMISSIONS.APPROVAL_CREATE) },
  { method: 'GET', path: '/api/v2/approvals/:id', permission: PERMISSIONS.APPROVAL_READ, requiresSession: true, expected: byPermission(PERMISSIONS.APPROVAL_READ) },
  { method: 'PUT', path: '/api/v2/approvals/:id', permission: PERMISSIONS.APPROVAL_CREATE, requiresSession: true, expected: byPermission(PERMISSIONS.APPROVAL_CREATE) },
  { method: 'POST', path: '/api/v2/approvals/:id/submit', permission: PERMISSIONS.APPROVAL_CREATE, requiresSession: true, expected: byPermission(PERMISSIONS.APPROVAL_CREATE) },
  { method: 'POST', path: '/api/v2/approvals/:id/decisions', permission: PERMISSIONS.APPROVAL_DECIDE, requiresSession: true, expected: byPermission(PERMISSIONS.APPROVAL_DECIDE) },
  { method: 'POST', path: '/api/v2/approvals/:id/archive', permission: PERMISSIONS.APPROVAL_ARCHIVE, requiresSession: true, expected: byPermission(PERMISSIONS.APPROVAL_ARCHIVE) },
  { method: 'POST', path: '/api/v2/approvals/:id/attachments', permission: PERMISSIONS.APPROVAL_CREATE, requiresSession: true, expected: byPermission(PERMISSIONS.APPROVAL_CREATE) },
  { method: 'GET', path: '/api/v2/approvals/:id/attachments/:attachmentId/download', permission: PERMISSIONS.APPROVAL_READ, requiresSession: true, expected: byPermission(PERMISSIONS.APPROVAL_READ) },
  // ---- 审批（S2-b）：SSR 页面 ----
  { method: 'GET', path: '/approvals', permission: PERMISSIONS.APPROVAL_READ, requiresSession: true, expected: byPermission(PERMISSIONS.APPROVAL_READ) },
  { method: 'GET', path: '/approvals/new', permission: PERMISSIONS.APPROVAL_CREATE, requiresSession: true, expected: byPermission(PERMISSIONS.APPROVAL_CREATE) },
  { method: 'POST', path: '/approvals', permission: PERMISSIONS.APPROVAL_CREATE, requiresSession: true, expected: byPermission(PERMISSIONS.APPROVAL_CREATE) },
  { method: 'GET', path: '/approvals/:id', permission: PERMISSIONS.APPROVAL_READ, requiresSession: true, expected: byPermission(PERMISSIONS.APPROVAL_READ) },
  { method: 'GET', path: '/approvals/:id/edit', permission: PERMISSIONS.APPROVAL_CREATE, requiresSession: true, expected: byPermission(PERMISSIONS.APPROVAL_CREATE) },
  { method: 'POST', path: '/approvals/:id', permission: PERMISSIONS.APPROVAL_CREATE, requiresSession: true, expected: byPermission(PERMISSIONS.APPROVAL_CREATE) },
  { method: 'GET', path: '/approvals/:id/print', permission: PERMISSIONS.APPROVAL_READ, requiresSession: true, expected: byPermission(PERMISSIONS.APPROVAL_READ) },
  { method: 'GET', path: '/approvals/:id/decide', permission: PERMISSIONS.APPROVAL_DECIDE, requiresSession: true, expected: byPermission(PERMISSIONS.APPROVAL_DECIDE) },
  { method: 'POST', path: '/approvals/:id/decisions', permission: PERMISSIONS.APPROVAL_DECIDE, requiresSession: true, expected: byPermission(PERMISSIONS.APPROVAL_DECIDE) },
  { method: 'POST', path: '/approvals/:id/submit', permission: PERMISSIONS.APPROVAL_CREATE, requiresSession: true, expected: byPermission(PERMISSIONS.APPROVAL_CREATE) },
  { method: 'POST', path: '/approvals/:id/archive', permission: PERMISSIONS.APPROVAL_ARCHIVE, requiresSession: true, expected: byPermission(PERMISSIONS.APPROVAL_ARCHIVE) },
  // ---- 设备台账（S3-a）：API ----
  { method: 'GET', path: '/api/v2/equipment', permission: PERMISSIONS.EQUIPMENT_READ, requiresSession: true, expected: byPermission(PERMISSIONS.EQUIPMENT_READ) },
  { method: 'POST', path: '/api/v2/equipment', permission: PERMISSIONS.EQUIPMENT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.EQUIPMENT_WRITE) },
  { method: 'GET', path: '/api/v2/equipment/:id', permission: PERMISSIONS.EQUIPMENT_READ, requiresSession: true, expected: byPermission(PERMISSIONS.EQUIPMENT_READ) },
  { method: 'PUT', path: '/api/v2/equipment/:id', permission: PERMISSIONS.EQUIPMENT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.EQUIPMENT_WRITE) },
  { method: 'GET', path: '/api/v2/equipment/:id/history', permission: PERMISSIONS.EQUIPMENT_READ, requiresSession: true, expected: byPermission(PERMISSIONS.EQUIPMENT_READ) },
  // ---- 设备台账（S3-a）：SSR 页面 ----
  { method: 'GET', path: '/equipment', permission: PERMISSIONS.EQUIPMENT_READ, requiresSession: true, expected: byPermission(PERMISSIONS.EQUIPMENT_READ) },
  { method: 'GET', path: '/equipment/new', permission: PERMISSIONS.EQUIPMENT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.EQUIPMENT_WRITE) },
  { method: 'POST', path: '/equipment', permission: PERMISSIONS.EQUIPMENT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.EQUIPMENT_WRITE) },
  { method: 'GET', path: '/equipment/:id', permission: PERMISSIONS.EQUIPMENT_READ, requiresSession: true, expected: byPermission(PERMISSIONS.EQUIPMENT_READ) },
  { method: 'GET', path: '/equipment/:id/edit', permission: PERMISSIONS.EQUIPMENT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.EQUIPMENT_WRITE) },
  { method: 'POST', path: '/equipment/:id', permission: PERMISSIONS.EQUIPMENT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.EQUIPMENT_WRITE) },
  // ---- 基础档案（S3-a）：API ----
  { method: 'GET', path: '/api/v2/master-data/departments', permission: PERMISSIONS.MASTER_READ, requiresSession: true, expected: byPermission(PERMISSIONS.MASTER_READ) },
  { method: 'POST', path: '/api/v2/master-data/departments', permission: PERMISSIONS.MASTER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.MASTER_WRITE) },
  { method: 'PUT', path: '/api/v2/master-data/departments/:id', permission: PERMISSIONS.MASTER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.MASTER_WRITE) },
  { method: 'GET', path: '/api/v2/master-data/staff', permission: PERMISSIONS.MASTER_READ, requiresSession: true, expected: byPermission(PERMISSIONS.MASTER_READ) },
  { method: 'POST', path: '/api/v2/master-data/staff', permission: PERMISSIONS.MASTER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.MASTER_WRITE) },
  { method: 'PUT', path: '/api/v2/master-data/staff/:id', permission: PERMISSIONS.MASTER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.MASTER_WRITE) },
  { method: 'GET', path: '/api/v2/master-data/suppliers', permission: PERMISSIONS.MASTER_READ, requiresSession: true, expected: byPermission(PERMISSIONS.MASTER_READ) },
  { method: 'POST', path: '/api/v2/master-data/suppliers', permission: PERMISSIONS.MASTER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.MASTER_WRITE) },
  { method: 'PUT', path: '/api/v2/master-data/suppliers/:id', permission: PERMISSIONS.MASTER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.MASTER_WRITE) },
  { method: 'GET', path: '/api/v2/master-data/dictionaries', permission: PERMISSIONS.MASTER_READ, requiresSession: true, expected: byPermission(PERMISSIONS.MASTER_READ) },
  { method: 'POST', path: '/api/v2/master-data/dictionaries', permission: PERMISSIONS.MASTER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.MASTER_WRITE) },
  { method: 'PUT', path: '/api/v2/master-data/dictionaries/:category/:code', permission: PERMISSIONS.MASTER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.MASTER_WRITE) },
  { method: 'GET', path: '/api/v2/master-data/equipment-categories', permission: PERMISSIONS.MASTER_READ, requiresSession: true, expected: byPermission(PERMISSIONS.MASTER_READ) },
  { method: 'POST', path: '/api/v2/master-data/equipment-categories', permission: PERMISSIONS.MASTER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.MASTER_WRITE) },
  { method: 'PUT', path: '/api/v2/master-data/equipment-categories/:id', permission: PERMISSIONS.MASTER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.MASTER_WRITE) },
  // ---- 基础档案（S3-a）：SSR 页面 ----
  { method: 'GET', path: '/master-data', permission: PERMISSIONS.MASTER_READ, requiresSession: true, expected: byPermission(PERMISSIONS.MASTER_READ) },
  { method: 'POST', path: '/master-data/:tab', permission: PERMISSIONS.MASTER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.MASTER_WRITE) },
  { method: 'POST', path: '/master-data/:tab/:id', permission: PERMISSIONS.MASTER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.MASTER_WRITE) },
  { method: 'POST', path: '/master-data/:tab/:id/deactivate', permission: PERMISSIONS.MASTER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.MASTER_WRITE) },
  // ---- 通知公告（S3-d）：API ----
  { method: 'GET', path: '/api/v2/notices', permission: PERMISSIONS.NOTICE_READ, requiresSession: true, expected: byPermission(PERMISSIONS.NOTICE_READ) },
  { method: 'GET', path: '/api/v2/notices/unread-count', permission: PERMISSIONS.NOTICE_READ, requiresSession: true, expected: byPermission(PERMISSIONS.NOTICE_READ) },
  { method: 'GET', path: '/api/v2/notices/:id', permission: PERMISSIONS.NOTICE_READ, requiresSession: true, expected: byPermission(PERMISSIONS.NOTICE_READ) },
  { method: 'POST', path: '/api/v2/notices', permission: PERMISSIONS.NOTICE_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.NOTICE_WRITE) },
  { method: 'PUT', path: '/api/v2/notices/:id', permission: PERMISSIONS.NOTICE_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.NOTICE_WRITE) },
  { method: 'POST', path: '/api/v2/notices/:id/publish', permission: PERMISSIONS.NOTICE_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.NOTICE_WRITE) },
  { method: 'POST', path: '/api/v2/notices/:id/archive', permission: PERMISSIONS.NOTICE_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.NOTICE_WRITE) },
  { method: 'POST', path: '/api/v2/notices/:id/read', permission: PERMISSIONS.NOTICE_READ, requiresSession: true, expected: byPermission(PERMISSIONS.NOTICE_READ) },
  // ---- 通知公告（S3-d）：SSR 页面 ----
  { method: 'GET', path: '/notices', permission: PERMISSIONS.NOTICE_READ, requiresSession: true, expected: byPermission(PERMISSIONS.NOTICE_READ) },
  { method: 'GET', path: '/notices/new', permission: PERMISSIONS.NOTICE_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.NOTICE_WRITE) },
  { method: 'POST', path: '/notices', permission: PERMISSIONS.NOTICE_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.NOTICE_WRITE) },
  { method: 'GET', path: '/notices/:id', permission: PERMISSIONS.NOTICE_READ, requiresSession: true, expected: byPermission(PERMISSIONS.NOTICE_READ) },
  { method: 'GET', path: '/notices/:id/edit', permission: PERMISSIONS.NOTICE_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.NOTICE_WRITE) },
  { method: 'POST', path: '/notices/:id', permission: PERMISSIONS.NOTICE_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.NOTICE_WRITE) },
  { method: 'POST', path: '/notices/:id/publish', permission: PERMISSIONS.NOTICE_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.NOTICE_WRITE) },
  { method: 'POST', path: '/notices/:id/archive', permission: PERMISSIONS.NOTICE_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.NOTICE_WRITE) },
  { method: 'POST', path: '/notices/:id/read', permission: PERMISSIONS.NOTICE_READ, requiresSession: true, expected: byPermission(PERMISSIONS.NOTICE_READ) },
  // ---- 工单（S3-b）：API ----
  { method: 'GET', path: '/api/v2/workorders', permission: PERMISSIONS.WORKORDER_READ, requiresSession: true, expected: byPermission(PERMISSIONS.WORKORDER_READ) },
  { method: 'POST', path: '/api/v2/workorders', permission: PERMISSIONS.WORKORDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.WORKORDER_WRITE) },
  { method: 'GET', path: '/api/v2/workorders/:id', permission: PERMISSIONS.WORKORDER_READ, requiresSession: true, expected: byPermission(PERMISSIONS.WORKORDER_READ) },
  { method: 'PUT', path: '/api/v2/workorders/:id', permission: PERMISSIONS.WORKORDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.WORKORDER_WRITE) },
  { method: 'GET', path: '/api/v2/workorders/:id/history', permission: PERMISSIONS.WORKORDER_READ, requiresSession: true, expected: byPermission(PERMISSIONS.WORKORDER_READ) },
  { method: 'POST', path: '/api/v2/workorders/:id/dispatch', permission: PERMISSIONS.WORKORDER_DISPATCH, requiresSession: true, expected: byPermission(PERMISSIONS.WORKORDER_DISPATCH) },
  { method: 'POST', path: '/api/v2/workorders/:id/accept', permission: PERMISSIONS.WORKORDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.WORKORDER_WRITE) },
  { method: 'POST', path: '/api/v2/workorders/:id/arrive', permission: PERMISSIONS.WORKORDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.WORKORDER_WRITE) },
  { method: 'POST', path: '/api/v2/workorders/:id/complete', permission: PERMISSIONS.WORKORDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.WORKORDER_WRITE) },
  { method: 'POST', path: '/api/v2/workorders/:id/clinical-accept', permission: PERMISSIONS.WORKORDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.WORKORDER_WRITE) },
  { method: 'POST', path: '/api/v2/workorders/:id/close', permission: PERMISSIONS.WORKORDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.WORKORDER_WRITE) },
  { method: 'POST', path: '/api/v2/workorders/:id/cancel', permission: PERMISSIONS.WORKORDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.WORKORDER_WRITE) },
  // ---- 工单（S3-b）：SSR 页面 ----
  { method: 'GET', path: '/workorders', permission: PERMISSIONS.WORKORDER_READ, requiresSession: true, expected: byPermission(PERMISSIONS.WORKORDER_READ) },
  { method: 'GET', path: '/workorders/new', permission: PERMISSIONS.WORKORDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.WORKORDER_WRITE) },
  { method: 'POST', path: '/workorders', permission: PERMISSIONS.WORKORDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.WORKORDER_WRITE) },
  { method: 'GET', path: '/workorders/:id', permission: PERMISSIONS.WORKORDER_READ, requiresSession: true, expected: byPermission(PERMISSIONS.WORKORDER_READ) },
  { method: 'GET', path: '/workorders/:id/edit', permission: PERMISSIONS.WORKORDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.WORKORDER_WRITE) },
  { method: 'POST', path: '/workorders/:id', permission: PERMISSIONS.WORKORDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.WORKORDER_WRITE) },
  { method: 'POST', path: '/workorders/:id/dispatch', permission: PERMISSIONS.WORKORDER_DISPATCH, requiresSession: true, expected: byPermission(PERMISSIONS.WORKORDER_DISPATCH) },
  { method: 'POST', path: '/workorders/:id/accept', permission: PERMISSIONS.WORKORDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.WORKORDER_WRITE) },
  { method: 'POST', path: '/workorders/:id/arrive', permission: PERMISSIONS.WORKORDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.WORKORDER_WRITE) },
  { method: 'POST', path: '/workorders/:id/complete', permission: PERMISSIONS.WORKORDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.WORKORDER_WRITE) },
  { method: 'POST', path: '/workorders/:id/clinical-accept', permission: PERMISSIONS.WORKORDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.WORKORDER_WRITE) },
  { method: 'POST', path: '/workorders/:id/close', permission: PERMISSIONS.WORKORDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.WORKORDER_WRITE) },
  { method: 'POST', path: '/workorders/:id/cancel', permission: PERMISSIONS.WORKORDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.WORKORDER_WRITE) },
  // ---- 通用附件（S3-e）：API ----
  { method: 'POST', path: '/api/v2/attachments', permission: PERMISSIONS.ATTACHMENT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.ATTACHMENT_WRITE) },
  { method: 'GET', path: '/api/v2/attachments/:id', permission: PERMISSIONS.ATTACHMENT_READ, requiresSession: true, expected: byPermission(PERMISSIONS.ATTACHMENT_READ) },
  { method: 'GET', path: '/api/v2/attachments/:id/download', permission: PERMISSIONS.ATTACHMENT_READ, requiresSession: true, expected: byPermission(PERMISSIONS.ATTACHMENT_READ) },
  { method: 'DELETE', path: '/api/v2/attachments/:id', permission: PERMISSIONS.ATTACHMENT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.ATTACHMENT_WRITE) },
  // ---- 项目台账 / 重点项目监控（S5-b）：API ----
  { method: 'GET', path: '/api/v2/projects', permission: PERMISSIONS.PROJECT_READ, requiresSession: true, expected: byPermission(PERMISSIONS.PROJECT_READ) },
  { method: 'GET', path: '/api/v2/projects/key-projects', permission: PERMISSIONS.PROJECT_READ, requiresSession: true, expected: byPermission(PERMISSIONS.PROJECT_READ) },
  { method: 'POST', path: '/api/v2/projects', permission: PERMISSIONS.PROJECT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.PROJECT_WRITE) },
  { method: 'GET', path: '/api/v2/projects/:id', permission: PERMISSIONS.PROJECT_READ, requiresSession: true, expected: byPermission(PERMISSIONS.PROJECT_READ) },
  { method: 'PUT', path: '/api/v2/projects/:id', permission: PERMISSIONS.PROJECT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.PROJECT_WRITE) },
  { method: 'POST', path: '/api/v2/projects/:id/status', permission: PERMISSIONS.PROJECT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.PROJECT_WRITE) },
  { method: 'POST', path: '/api/v2/projects/:id/milestones', permission: PERMISSIONS.PROJECT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.PROJECT_WRITE) },
  { method: 'PUT', path: '/api/v2/projects/:id/milestones/:milestoneId', permission: PERMISSIONS.PROJECT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.PROJECT_WRITE) },
  { method: 'POST', path: '/api/v2/projects/:id/weekly-reports', permission: PERMISSIONS.PROJECT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.PROJECT_WRITE) },
  // ---- 招标项目（S5-b）：API ----
  { method: 'GET', path: '/api/v2/tenders', permission: PERMISSIONS.TENDER_READ, requiresSession: true, expected: byPermission(PERMISSIONS.TENDER_READ) },
  { method: 'POST', path: '/api/v2/tenders', permission: PERMISSIONS.TENDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.TENDER_WRITE) },
  { method: 'GET', path: '/api/v2/tenders/:id', permission: PERMISSIONS.TENDER_READ, requiresSession: true, expected: byPermission(PERMISSIONS.TENDER_READ) },
  { method: 'PUT', path: '/api/v2/tenders/:id', permission: PERMISSIONS.TENDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.TENDER_WRITE) },
  { method: 'POST', path: '/api/v2/tenders/:id/action', permission: PERMISSIONS.TENDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.TENDER_WRITE) },
  { method: 'POST', path: '/api/v2/tenders/:id/bidders', permission: PERMISSIONS.TENDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.TENDER_WRITE) },
  { method: 'PUT', path: '/api/v2/tenders/:id/bidders/:bidderId', permission: PERMISSIONS.TENDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.TENDER_WRITE) },
  // ---- 项目台账 / 重点项目监控（S5-b）：SSR 页面 ----
  { method: 'GET', path: '/projects', permission: PERMISSIONS.PROJECT_READ, requiresSession: true, expected: byPermission(PERMISSIONS.PROJECT_READ) },
  { method: 'GET', path: '/projects/new', permission: PERMISSIONS.PROJECT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.PROJECT_WRITE) },
  { method: 'POST', path: '/projects', permission: PERMISSIONS.PROJECT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.PROJECT_WRITE) },
  { method: 'GET', path: '/projects/:id', permission: PERMISSIONS.PROJECT_READ, requiresSession: true, expected: byPermission(PERMISSIONS.PROJECT_READ) },
  { method: 'GET', path: '/projects/:id/edit', permission: PERMISSIONS.PROJECT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.PROJECT_WRITE) },
  { method: 'POST', path: '/projects/:id', permission: PERMISSIONS.PROJECT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.PROJECT_WRITE) },
  { method: 'POST', path: '/projects/:id/status', permission: PERMISSIONS.PROJECT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.PROJECT_WRITE) },
  { method: 'POST', path: '/projects/:id/milestones', permission: PERMISSIONS.PROJECT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.PROJECT_WRITE) },
  { method: 'POST', path: '/projects/:id/milestones/:milestoneId', permission: PERMISSIONS.PROJECT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.PROJECT_WRITE) },
  { method: 'POST', path: '/projects/:id/weekly-reports', permission: PERMISSIONS.PROJECT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.PROJECT_WRITE) },
  { method: 'GET', path: '/key-projects', permission: PERMISSIONS.PROJECT_READ, requiresSession: true, expected: byPermission(PERMISSIONS.PROJECT_READ) },
  // ---- 招标项目（S5-b）：SSR 页面 ----
  { method: 'GET', path: '/tenders', permission: PERMISSIONS.TENDER_READ, requiresSession: true, expected: byPermission(PERMISSIONS.TENDER_READ) },
  { method: 'GET', path: '/tenders/new', permission: PERMISSIONS.TENDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.TENDER_WRITE) },
  { method: 'POST', path: '/tenders', permission: PERMISSIONS.TENDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.TENDER_WRITE) },
  { method: 'GET', path: '/tenders/:id', permission: PERMISSIONS.TENDER_READ, requiresSession: true, expected: byPermission(PERMISSIONS.TENDER_READ) },
  { method: 'GET', path: '/tenders/:id/edit', permission: PERMISSIONS.TENDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.TENDER_WRITE) },
  { method: 'POST', path: '/tenders/:id', permission: PERMISSIONS.TENDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.TENDER_WRITE) },
  { method: 'POST', path: '/tenders/:id/action', permission: PERMISSIONS.TENDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.TENDER_WRITE) },
  { method: 'POST', path: '/tenders/:id/bidders', permission: PERMISSIONS.TENDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.TENDER_WRITE) },
  { method: 'POST', path: '/tenders/:id/bidders/:bidderId', permission: PERMISSIONS.TENDER_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.TENDER_WRITE) },
  // ---- 移动巡检 + 风险待办（S5-a）：API ----
  { method: 'GET', path: '/api/v2/inspections/plans', permission: PERMISSIONS.INSPECTION_READ, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_READ) },
  { method: 'POST', path: '/api/v2/inspections/plans', permission: PERMISSIONS.INSPECTION_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_WRITE) },
  { method: 'GET', path: '/api/v2/inspections/plans/:id', permission: PERMISSIONS.INSPECTION_READ, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_READ) },
  { method: 'PUT', path: '/api/v2/inspections/plans/:id', permission: PERMISSIONS.INSPECTION_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_WRITE) },
  { method: 'POST', path: '/api/v2/inspections/plans/:id/status', permission: PERMISSIONS.INSPECTION_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_WRITE) },
  { method: 'GET', path: '/api/v2/inspections/tasks', permission: PERMISSIONS.INSPECTION_READ, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_READ) },
  { method: 'POST', path: '/api/v2/inspections/tasks', permission: PERMISSIONS.INSPECTION_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_WRITE) },
  { method: 'GET', path: '/api/v2/inspections/tasks/:id', permission: PERMISSIONS.INSPECTION_READ, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_READ) },
  { method: 'POST', path: '/api/v2/inspections/tasks/:id/start', permission: PERMISSIONS.INSPECTION_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_WRITE) },
  { method: 'POST', path: '/api/v2/inspections/tasks/:id/complete', permission: PERMISSIONS.INSPECTION_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_WRITE) },
  { method: 'POST', path: '/api/v2/inspections/tasks/:id/cancel', permission: PERMISSIONS.INSPECTION_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_WRITE) },
  { method: 'GET', path: '/api/v2/inspection-risks', permission: PERMISSIONS.INSPECTION_READ, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_READ) },
  { method: 'POST', path: '/api/v2/inspection-risks', permission: PERMISSIONS.INSPECTION_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_WRITE) },
  { method: 'GET', path: '/api/v2/inspection-risks/:id', permission: PERMISSIONS.INSPECTION_READ, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_READ) },
  { method: 'GET', path: '/api/v2/inspection-risks/:id/logs', permission: PERMISSIONS.INSPECTION_READ, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_READ) },
  { method: 'POST', path: '/api/v2/inspection-risks/:id/start', permission: PERMISSIONS.INSPECTION_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_WRITE) },
  { method: 'POST', path: '/api/v2/inspection-risks/:id/rectify', permission: PERMISSIONS.INSPECTION_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_WRITE) },
  { method: 'POST', path: '/api/v2/inspection-risks/:id/verify', permission: PERMISSIONS.INSPECTION_VERIFY, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_VERIFY) },
  { method: 'POST', path: '/api/v2/inspection-risks/:id/close', permission: PERMISSIONS.INSPECTION_VERIFY, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_VERIFY) },
  // ---- 移动巡检 + 风险待办（S5-a）：SSR 页面 ----
  { method: 'GET', path: '/inspections', permission: PERMISSIONS.INSPECTION_READ, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_READ) },
  { method: 'GET', path: '/inspections/tasks', permission: PERMISSIONS.INSPECTION_READ, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_READ) },
  { method: 'GET', path: '/inspections/tasks/new', permission: PERMISSIONS.INSPECTION_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_WRITE) },
  { method: 'POST', path: '/inspections/tasks', permission: PERMISSIONS.INSPECTION_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_WRITE) },
  { method: 'GET', path: '/inspections/tasks/:id', permission: PERMISSIONS.INSPECTION_READ, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_READ) },
  { method: 'POST', path: '/inspections/tasks/:id/start', permission: PERMISSIONS.INSPECTION_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_WRITE) },
  { method: 'POST', path: '/inspections/tasks/:id/complete', permission: PERMISSIONS.INSPECTION_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_WRITE) },
  { method: 'POST', path: '/inspections/tasks/:id/cancel', permission: PERMISSIONS.INSPECTION_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_WRITE) },
  { method: 'GET', path: '/inspections/plans', permission: PERMISSIONS.INSPECTION_READ, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_READ) },
  { method: 'GET', path: '/inspections/plans/new', permission: PERMISSIONS.INSPECTION_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_WRITE) },
  { method: 'POST', path: '/inspections/plans', permission: PERMISSIONS.INSPECTION_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_WRITE) },
  { method: 'GET', path: '/inspections/plans/:id', permission: PERMISSIONS.INSPECTION_READ, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_READ) },
  { method: 'GET', path: '/inspections/plans/:id/edit', permission: PERMISSIONS.INSPECTION_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_WRITE) },
  { method: 'POST', path: '/inspections/plans/:id', permission: PERMISSIONS.INSPECTION_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_WRITE) },
  { method: 'POST', path: '/inspections/plans/:id/status', permission: PERMISSIONS.INSPECTION_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_WRITE) },
  { method: 'GET', path: '/inspection-risks', permission: PERMISSIONS.INSPECTION_READ, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_READ) },
  { method: 'GET', path: '/inspection-risks/new', permission: PERMISSIONS.INSPECTION_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_WRITE) },
  { method: 'POST', path: '/inspection-risks', permission: PERMISSIONS.INSPECTION_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_WRITE) },
  { method: 'GET', path: '/inspection-risks/:id', permission: PERMISSIONS.INSPECTION_READ, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_READ) },
  { method: 'POST', path: '/inspection-risks/:id/start', permission: PERMISSIONS.INSPECTION_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_WRITE) },
  { method: 'POST', path: '/inspection-risks/:id/rectify', permission: PERMISSIONS.INSPECTION_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_WRITE) },
  { method: 'POST', path: '/inspection-risks/:id/verify', permission: PERMISSIONS.INSPECTION_VERIFY, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_VERIFY) },
  { method: 'POST', path: '/inspection-risks/:id/close', permission: PERMISSIONS.INSPECTION_VERIFY, requiresSession: true, expected: byPermission(PERMISSIONS.INSPECTION_VERIFY) },
  // ---- 阳光议价（S5-c）：API ----
  { method: 'GET', path: '/api/v2/negotiations', permission: PERMISSIONS.NEGOTIATION_READ, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_READ) },
  { method: 'POST', path: '/api/v2/negotiations', permission: PERMISSIONS.NEGOTIATION_CREATE, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_CREATE) },
  { method: 'GET', path: '/api/v2/negotiations/:id', permission: PERMISSIONS.NEGOTIATION_READ, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_READ) },
  { method: 'PUT', path: '/api/v2/negotiations/:id', permission: PERMISSIONS.NEGOTIATION_CREATE, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_CREATE) },
  { method: 'POST', path: '/api/v2/negotiations/:id/register', permission: PERMISSIONS.NEGOTIATION_READ, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_READ) },
  { method: 'POST', path: '/api/v2/negotiations/:id/admit', permission: PERMISSIONS.NEGOTIATION_HOST, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_HOST) },
  { method: 'POST', path: '/api/v2/negotiations/:id/mute', permission: PERMISSIONS.NEGOTIATION_HOST, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_HOST) },
  { method: 'POST', path: '/api/v2/negotiations/:id/open-round', permission: PERMISSIONS.NEGOTIATION_HOST, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_HOST) },
  { method: 'POST', path: '/api/v2/negotiations/:id/close-round', permission: PERMISSIONS.NEGOTIATION_HOST, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_HOST) },
  { method: 'POST', path: '/api/v2/negotiations/:id/pause', permission: PERMISSIONS.NEGOTIATION_HOST, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_HOST) },
  { method: 'POST', path: '/api/v2/negotiations/:id/resume', permission: PERMISSIONS.NEGOTIATION_HOST, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_HOST) },
  { method: 'POST', path: '/api/v2/negotiations/:id/quote', permission: PERMISSIONS.NEGOTIATION_QUOTE, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_QUOTE) },
  { method: 'POST', path: '/api/v2/negotiations/:id/quote-return', permission: PERMISSIONS.NEGOTIATION_HOST, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_HOST) },
  { method: 'POST', path: '/api/v2/negotiations/:id/signoff', permission: PERMISSIONS.NEGOTIATION_SIGNOFF, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_SIGNOFF) },
  { method: 'POST', path: '/api/v2/negotiations/:id/end', permission: PERMISSIONS.NEGOTIATION_HOST, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_HOST) },
  { method: 'POST', path: '/api/v2/negotiations/:id/archive', permission: PERMISSIONS.NEGOTIATION_ARCHIVE, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_ARCHIVE) },
  { method: 'POST', path: '/api/v2/negotiations/:id/livekit-token', permission: PERMISSIONS.NEGOTIATION_READ, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_READ) },
  { method: 'POST', path: '/api/v2/negotiations/:id/recording-start', permission: PERMISSIONS.NEGOTIATION_HOST, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_HOST) },
  { method: 'POST', path: '/api/v2/negotiations/:id/recording-stop', permission: PERMISSIONS.NEGOTIATION_HOST, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_HOST) },
  { method: 'POST', path: '/api/v2/negotiations/livekit/webhook', permission: PUBLIC_PERMISSION, requiresSession: false, expected: byPermission(PUBLIC_PERMISSION, true) },
  // ---- 阳光议价（S5-c）：SSR 页面 ----
  { method: 'GET', path: '/negotiations', permission: PERMISSIONS.NEGOTIATION_READ, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_READ) },
  { method: 'GET', path: '/negotiations/new', permission: PERMISSIONS.NEGOTIATION_CREATE, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_CREATE) },
  { method: 'POST', path: '/negotiations', permission: PERMISSIONS.NEGOTIATION_CREATE, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_CREATE) },
  { method: 'GET', path: '/negotiations/:id', permission: PERMISSIONS.NEGOTIATION_READ, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_READ) },
  { method: 'GET', path: '/negotiations/:id/room', permission: PERMISSIONS.NEGOTIATION_READ, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_READ) },
  { method: 'GET', path: '/negotiations/:id/edit', permission: PERMISSIONS.NEGOTIATION_CREATE, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_CREATE) },
  { method: 'POST', path: '/negotiations/:id', permission: PERMISSIONS.NEGOTIATION_CREATE, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_CREATE) },
  { method: 'POST', path: '/negotiations/:id/register', permission: PERMISSIONS.NEGOTIATION_READ, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_READ) },
  { method: 'POST', path: '/negotiations/:id/admit', permission: PERMISSIONS.NEGOTIATION_HOST, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_HOST) },
  { method: 'POST', path: '/negotiations/:id/mute', permission: PERMISSIONS.NEGOTIATION_HOST, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_HOST) },
  { method: 'POST', path: '/negotiations/:id/open-round', permission: PERMISSIONS.NEGOTIATION_HOST, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_HOST) },
  { method: 'POST', path: '/negotiations/:id/close-round', permission: PERMISSIONS.NEGOTIATION_HOST, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_HOST) },
  { method: 'POST', path: '/negotiations/:id/pause', permission: PERMISSIONS.NEGOTIATION_HOST, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_HOST) },
  { method: 'POST', path: '/negotiations/:id/resume', permission: PERMISSIONS.NEGOTIATION_HOST, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_HOST) },
  { method: 'POST', path: '/negotiations/:id/quote', permission: PERMISSIONS.NEGOTIATION_QUOTE, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_QUOTE) },
  { method: 'POST', path: '/negotiations/:id/quote-return', permission: PERMISSIONS.NEGOTIATION_HOST, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_HOST) },
  { method: 'POST', path: '/negotiations/:id/signoff', permission: PERMISSIONS.NEGOTIATION_SIGNOFF, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_SIGNOFF) },
  { method: 'POST', path: '/negotiations/:id/end', permission: PERMISSIONS.NEGOTIATION_HOST, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_HOST) },
  { method: 'POST', path: '/negotiations/:id/archive', permission: PERMISSIONS.NEGOTIATION_ARCHIVE, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_ARCHIVE) },
  { method: 'POST', path: '/negotiations/:id/recording-start', permission: PERMISSIONS.NEGOTIATION_HOST, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_HOST) },
  { method: 'POST', path: '/negotiations/:id/recording-stop', permission: PERMISSIONS.NEGOTIATION_HOST, requiresSession: true, expected: byPermission(PERMISSIONS.NEGOTIATION_HOST) },
  // ---- 门户与供应商协同（S5 P1 portal）：公开门户 API（无需登录，只读）----
  ...eps(PUBLIC_PERMISSION, false, byPermission(PUBLIC_PERMISSION, true), ['GET /api/v2/public/contents', 'GET /api/v2/public/contents/:slug', 'GET /api/v2/public/announcements', 'GET /api/v2/public/announcements/:id', 'GET /api/v2/public/contacts']),
  // ---- 门户与供应商协同（S5 P1 portal）：院内管理 API ----
  ...eps(PERMISSIONS.PORTAL_READ, true, byPermission(PERMISSIONS.PORTAL_READ), ['GET /api/v2/portal/contents', 'GET /api/v2/portal/contents/:id', 'GET /api/v2/portal/announcements', 'GET /api/v2/portal/announcements/:id', 'GET /api/v2/portal/contacts', 'GET /api/v2/portal/suppliers', 'GET /api/v2/portal/suppliers/:id', 'GET /api/v2/portal/qualifications', 'GET /api/v2/portal/qualifications/reminders', 'GET /api/v2/portal/orders', 'GET /api/v2/portal/contracts', 'GET /api/v2/portal/invoices', 'GET /api/v2/portal/messages', 'GET /api/v2/portal/feedback']),
  ...eps(PERMISSIONS.PORTAL_WRITE, true, byPermission(PERMISSIONS.PORTAL_WRITE), ['POST /api/v2/portal/contents', 'PUT /api/v2/portal/contents/:id', 'POST /api/v2/portal/contents/:id/publish', 'POST /api/v2/portal/announcements', 'PUT /api/v2/portal/announcements/:id', 'POST /api/v2/portal/announcements/:id/publish', 'POST /api/v2/portal/announcements/:id/archive', 'POST /api/v2/portal/contacts', 'POST /api/v2/portal/suppliers', 'POST /api/v2/portal/suppliers/:id/accounts', 'POST /api/v2/portal/qualifications', 'POST /api/v2/portal/orders', 'POST /api/v2/portal/orders/:id/transition', 'POST /api/v2/portal/contracts', 'POST /api/v2/portal/invoices', 'POST /api/v2/portal/invoices/:id/transition', 'POST /api/v2/portal/messages/:id/replies', 'POST /api/v2/portal/feedback/:id/actions']),
  // ---- 门户与供应商协同（S5 P1 portal）：供应商自助 API（仅本企业，服务端身份隔离）----
  ...eps(PERMISSIONS.PORTAL_SUPPLIER, true, byPermission(PERMISSIONS.PORTAL_SUPPLIER), ['GET /api/v2/portal/supplier/me', 'GET /api/v2/portal/supplier/profile', 'GET /api/v2/portal/supplier/announcements', 'GET /api/v2/portal/supplier/qualifications', 'POST /api/v2/portal/supplier/qualifications', 'GET /api/v2/portal/supplier/orders', 'POST /api/v2/portal/supplier/orders/:id/transition', 'GET /api/v2/portal/supplier/contracts', 'GET /api/v2/portal/supplier/invoices', 'POST /api/v2/portal/supplier/invoices', 'GET /api/v2/portal/supplier/messages', 'POST /api/v2/portal/supplier/messages', 'POST /api/v2/portal/supplier/messages/:id/replies', 'GET /api/v2/portal/supplier/feedback', 'POST /api/v2/portal/supplier/feedback']),
  // ---- 门户与供应商协同（S5 P1 portal）：公开门户 SSR（无需登录，只读）----
  ...eps(PUBLIC_PERMISSION, false, byPermission(PUBLIC_PERMISSION, true), ['GET /portal/public', 'GET /portal/public/contents/:slug', 'GET /portal/public/announcements', 'GET /portal/public/announcements/:id']),
  // ---- 门户与供应商协同（S5 P1 portal）：院内管理 SSR ----
  ...eps(PERMISSIONS.PORTAL_READ, true, byPermission(PERMISSIONS.PORTAL_READ), ['GET /portal', 'GET /portal/announcements', 'GET /portal/contacts', 'GET /portal/suppliers', 'GET /portal/suppliers/:id']),
  ...eps(PERMISSIONS.PORTAL_WRITE, true, byPermission(PERMISSIONS.PORTAL_WRITE), ['GET /portal/contents/new', 'GET /portal/contents/:id/edit', 'POST /portal/contents', 'POST /portal/contents/:id', 'POST /portal/contents/:id/publish', 'GET /portal/announcements/new', 'GET /portal/announcements/:id/edit', 'POST /portal/announcements', 'POST /portal/announcements/:id', 'POST /portal/announcements/:id/publish', 'POST /portal/announcements/:id/archive', 'POST /portal/contacts', 'POST /portal/suppliers', 'POST /portal/suppliers/:id/accounts', 'POST /portal/suppliers/:id/qualifications', 'POST /portal/suppliers/:id/orders', 'POST /portal/suppliers/:id/contracts', 'POST /portal/suppliers/:id/invoices', 'POST /portal/suppliers/:id/messages', 'POST /portal/orders/:id/transition', 'POST /portal/invoices/:id/transition', 'POST /portal/messages/:id/replies', 'POST /portal/feedback/:id/actions']),
  // ---- 门户与供应商协同（S5 P1 portal）：供应商自助 SSR（仅本企业，服务端身份隔离）----
  ...eps(PERMISSIONS.PORTAL_SUPPLIER, true, byPermission(PERMISSIONS.PORTAL_SUPPLIER), ['GET /portal/supplier', 'GET /portal/supplier/profile', 'POST /portal/supplier/qualifications', 'GET /portal/supplier/orders', 'POST /portal/supplier/orders/:id/transition', 'GET /portal/supplier/contracts', 'POST /portal/supplier/invoices', 'GET /portal/supplier/messages', 'POST /portal/supplier/messages', 'GET /portal/supplier/messages/:id', 'POST /portal/supplier/messages/:id/replies', 'POST /portal/supplier/feedback']),
  // ---- 财务（S5-b）：API ----
  ...eps(PERMISSIONS.FINANCE_READ, true, byPermission(PERMISSIONS.FINANCE_READ), ['GET /api/v2/finance/contracts', 'GET /api/v2/finance/contracts/:id', 'GET /api/v2/finance/invoices', 'GET /api/v2/finance/invoices/:id', 'GET /api/v2/finance/budgets', 'GET /api/v2/finance/budgets/:id', 'GET /api/v2/finance/fixed-assets', 'GET /api/v2/finance/fixed-assets/:id', 'GET /api/v2/finance/depreciation', 'GET /api/v2/finance/depreciation/:id']),
  ...eps(PERMISSIONS.FINANCE_WRITE, true, byPermission(PERMISSIONS.FINANCE_WRITE), ['POST /api/v2/finance/contracts', 'PUT /api/v2/finance/contracts/:id', 'POST /api/v2/finance/contracts/:id/status', 'POST /api/v2/finance/contracts/:id/changes', 'POST /api/v2/finance/invoices', 'PUT /api/v2/finance/invoices/:id', 'POST /api/v2/finance/invoices/:id/status', 'POST /api/v2/finance/budgets', 'PUT /api/v2/finance/budgets/:id', 'POST /api/v2/finance/budgets/:id/status', 'POST /api/v2/finance/budgets/:id/executions', 'POST /api/v2/finance/fixed-assets', 'PUT /api/v2/finance/fixed-assets/:id', 'POST /api/v2/finance/depreciation']),
  // ---- 财务（S5-b）：SSR 页面 ----
  ...eps(PERMISSIONS.FINANCE_READ, true, byPermission(PERMISSIONS.FINANCE_READ), ['GET /finance', 'GET /finance/contracts', 'GET /finance/contracts/:id', 'GET /finance/invoices', 'GET /finance/invoices/:id', 'GET /finance/budgets', 'GET /finance/budgets/:id', 'GET /finance/fixed-assets', 'GET /finance/fixed-assets/:id', 'GET /finance/depreciation']),
  ...eps(PERMISSIONS.FINANCE_WRITE, true, byPermission(PERMISSIONS.FINANCE_WRITE), ['GET /finance/contracts/new', 'POST /finance/contracts', 'GET /finance/contracts/:id/edit', 'POST /finance/contracts/:id', 'POST /finance/contracts/:id/status', 'POST /finance/contracts/:id/changes', 'GET /finance/invoices/new', 'POST /finance/invoices', 'GET /finance/invoices/:id/edit', 'POST /finance/invoices/:id', 'POST /finance/invoices/:id/status', 'GET /finance/budgets/new', 'POST /finance/budgets', 'GET /finance/budgets/:id/edit', 'POST /finance/budgets/:id', 'POST /finance/budgets/:id/status', 'POST /finance/budgets/:id/executions', 'GET /finance/fixed-assets/new', 'POST /finance/fixed-assets', 'GET /finance/fixed-assets/:id/edit', 'POST /finance/fixed-assets/:id', 'POST /finance/depreciation']),
  // ---- 报修积分（S5 P1 repair-incentive）：API ----
  ...eps(PERMISSIONS.INCENTIVE_READ, true, byPermission(PERMISSIONS.INCENTIVE_READ), ['GET /api/v2/repair-incentive/rules', 'GET /api/v2/repair-incentive/rules/:id', 'GET /api/v2/repair-incentive/points', 'GET /api/v2/repair-incentive/points/ledger', 'GET /api/v2/repair-incentive/points/ledger/:id', 'GET /api/v2/repair-incentive/rewards', 'GET /api/v2/repair-incentive/rewards/:id', 'GET /api/v2/repair-incentive/redemptions', 'GET /api/v2/repair-incentive/redemptions/:id', 'GET /api/v2/repair-incentive/leaderboard']),
  ...eps(PERMISSIONS.INCENTIVE_WRITE, true, byPermission(PERMISSIONS.INCENTIVE_WRITE), ['POST /api/v2/repair-incentive/rules', 'PUT /api/v2/repair-incentive/rules/:id', 'POST /api/v2/repair-incentive/rules/:id/toggle', 'POST /api/v2/repair-incentive/points/award', 'POST /api/v2/repair-incentive/points/adjust', 'POST /api/v2/repair-incentive/rewards', 'PUT /api/v2/repair-incentive/rewards/:id', 'POST /api/v2/repair-incentive/rewards/:id/toggle']),
  ...eps(PERMISSIONS.INCENTIVE_REDEEM, true, byPermission(PERMISSIONS.INCENTIVE_REDEEM), ['POST /api/v2/repair-incentive/redemptions']),
  ...eps(PERMISSIONS.INCENTIVE_MANAGE, true, byPermission(PERMISSIONS.INCENTIVE_MANAGE), ['POST /api/v2/repair-incentive/redemptions/:id/action']),
  // ---- 报修积分（S5 P1 repair-incentive）：SSR 页面 ----
  ...eps(PERMISSIONS.INCENTIVE_READ, true, byPermission(PERMISSIONS.INCENTIVE_READ), ['GET /incentive', 'GET /incentive/rules', 'GET /incentive/rules/:id', 'GET /incentive/points', 'GET /incentive/points/ledger', 'GET /incentive/points/ledger/:id', 'GET /incentive/rewards', 'GET /incentive/rewards/:id', 'GET /incentive/redemptions', 'GET /incentive/redemptions/:id', 'GET /incentive/leaderboard']),
  ...eps(PERMISSIONS.INCENTIVE_WRITE, true, byPermission(PERMISSIONS.INCENTIVE_WRITE), ['GET /incentive/rules/new', 'POST /incentive/rules', 'GET /incentive/rules/:id/edit', 'POST /incentive/rules/:id', 'POST /incentive/rules/:id/toggle', 'GET /incentive/points/award', 'POST /incentive/points/award', 'GET /incentive/points/adjust', 'POST /incentive/points/adjust', 'GET /incentive/rewards/new', 'POST /incentive/rewards', 'GET /incentive/rewards/:id/edit', 'POST /incentive/rewards/:id', 'POST /incentive/rewards/:id/toggle']),
  ...eps(PERMISSIONS.INCENTIVE_REDEEM, true, byPermission(PERMISSIONS.INCENTIVE_REDEEM), ['GET /incentive/rewards/:id/redeem', 'POST /incentive/redemptions']),
  ...eps(PERMISSIONS.INCENTIVE_MANAGE, true, byPermission(PERMISSIONS.INCENTIVE_MANAGE), ['POST /incentive/redemptions/:id/action']),
  // ---- 设备全生命周期（S5-a lifecycle）：API（49 条）----
  ...eps(PERMISSIONS.LIFECYCLE_READ, true, byPermission(PERMISSIONS.LIFECYCLE_READ), ['GET /api/v2/lifecycle/maintenance/plans', 'GET /api/v2/lifecycle/maintenance/plans/:id', 'GET /api/v2/lifecycle/maintenance/records', 'GET /api/v2/lifecycle/maintenance/records/:id', 'GET /api/v2/lifecycle/mandatory', 'GET /api/v2/lifecycle/mandatory/:id', 'GET /api/v2/lifecycle/instruments', 'GET /api/v2/lifecycle/instruments/:id', 'GET /api/v2/lifecycle/instruments/:id/calibrations', 'GET /api/v2/lifecycle/scrap', 'GET /api/v2/lifecycle/scrap/:id', 'GET /api/v2/lifecycle/loans', 'GET /api/v2/lifecycle/loans/:id', 'GET /api/v2/lifecycle/loans/:id/events', 'GET /api/v2/lifecycle/spare-parts', 'GET /api/v2/lifecycle/spare-parts/:id', 'GET /api/v2/lifecycle/spare-parts/:id/movements', 'GET /api/v2/lifecycle/spare-parts-movements']),
  ...eps(PERMISSIONS.LIFECYCLE_WRITE, true, byPermission(PERMISSIONS.LIFECYCLE_WRITE), ['POST /api/v2/lifecycle/maintenance/plans', 'PUT /api/v2/lifecycle/maintenance/plans/:id', 'POST /api/v2/lifecycle/maintenance/plans/:id/status', 'POST /api/v2/lifecycle/maintenance/records', 'POST /api/v2/lifecycle/maintenance/records/:id/cancel', 'POST /api/v2/lifecycle/mandatory', 'PUT /api/v2/lifecycle/mandatory/:id', 'POST /api/v2/lifecycle/mandatory/:id/record', 'POST /api/v2/lifecycle/mandatory/:id/overdue', 'POST /api/v2/lifecycle/mandatory/:id/suspend', 'POST /api/v2/lifecycle/mandatory/:id/resume', 'POST /api/v2/lifecycle/instruments', 'PUT /api/v2/lifecycle/instruments/:id', 'POST /api/v2/lifecycle/instruments/:id/status', 'POST /api/v2/lifecycle/instruments/:id/calibrations', 'POST /api/v2/lifecycle/scrap', 'PUT /api/v2/lifecycle/scrap/:id', 'POST /api/v2/lifecycle/scrap/:id/submit', 'POST /api/v2/lifecycle/scrap/:id/approve', 'POST /api/v2/lifecycle/scrap/:id/reject', 'POST /api/v2/lifecycle/scrap/:id/dispose', 'POST /api/v2/lifecycle/loans', 'POST /api/v2/lifecycle/loans/:id/approve', 'POST /api/v2/lifecycle/loans/:id/cancel', 'POST /api/v2/lifecycle/loans/:id/loan', 'POST /api/v2/lifecycle/loans/:id/return', 'POST /api/v2/lifecycle/loans/:id/extend', 'POST /api/v2/lifecycle/spare-parts', 'PUT /api/v2/lifecycle/spare-parts/:id', 'POST /api/v2/lifecycle/spare-parts/:id/status', 'POST /api/v2/lifecycle/spare-parts/:id/movements']),
  // ---- 设备全生命周期（S5-a lifecycle）：SSR 页面（58 条）----
  ...eps(PERMISSIONS.LIFECYCLE_READ, true, byPermission(PERMISSIONS.LIFECYCLE_READ), ['GET /lifecycle', 'GET /lifecycle/maintenance', 'GET /lifecycle/maintenance/records', 'GET /lifecycle/maintenance/records/:id', 'GET /lifecycle/maintenance/:id', 'GET /lifecycle/mandatory', 'GET /lifecycle/mandatory/:id', 'GET /lifecycle/instruments', 'GET /lifecycle/instruments/:id', 'GET /lifecycle/scrap', 'GET /lifecycle/scrap/:id', 'GET /lifecycle/loans', 'GET /lifecycle/loans/:id', 'GET /lifecycle/spare-parts', 'GET /lifecycle/spare-parts/:id']),
  ...eps(PERMISSIONS.LIFECYCLE_WRITE, true, byPermission(PERMISSIONS.LIFECYCLE_WRITE), ['GET /lifecycle/maintenance/new', 'POST /lifecycle/maintenance/new', 'GET /lifecycle/maintenance/:id/edit', 'POST /lifecycle/maintenance/:id/edit', 'POST /lifecycle/maintenance/:id/status', 'GET /lifecycle/maintenance/records/new', 'POST /lifecycle/maintenance/records/new', 'POST /lifecycle/maintenance/records/:id/cancel', 'GET /lifecycle/mandatory/new', 'POST /lifecycle/mandatory/new', 'GET /lifecycle/mandatory/:id/edit', 'POST /lifecycle/mandatory/:id/edit', 'POST /lifecycle/mandatory/:id/record', 'POST /lifecycle/mandatory/:id/overdue', 'POST /lifecycle/mandatory/:id/suspend', 'POST /lifecycle/mandatory/:id/resume', 'GET /lifecycle/instruments/new', 'POST /lifecycle/instruments/new', 'GET /lifecycle/instruments/:id/edit', 'POST /lifecycle/instruments/:id/edit', 'POST /lifecycle/instruments/:id/status', 'POST /lifecycle/instruments/:id/calibrations', 'GET /lifecycle/scrap/new', 'POST /lifecycle/scrap/new', 'GET /lifecycle/scrap/:id/edit', 'POST /lifecycle/scrap/:id/edit', 'POST /lifecycle/scrap/:id/submit', 'POST /lifecycle/scrap/:id/approve', 'POST /lifecycle/scrap/:id/reject', 'POST /lifecycle/scrap/:id/dispose', 'GET /lifecycle/loans/new', 'POST /lifecycle/loans/new', 'POST /lifecycle/loans/:id/approve', 'POST /lifecycle/loans/:id/cancel', 'POST /lifecycle/loans/:id/loan', 'POST /lifecycle/loans/:id/return', 'POST /lifecycle/loans/:id/extend', 'GET /lifecycle/spare-parts/new', 'POST /lifecycle/spare-parts/new', 'GET /lifecycle/spare-parts/:id/edit', 'POST /lifecycle/spare-parts/:id/edit', 'POST /lifecycle/spare-parts/:id/status', 'POST /lifecycle/spare-parts/:id/movements']),
];

/** 从路由源码提取 `app.<method>('<path>', { config: { permission: <expr> ...` 声明。 */
export function scanRouteDeclarations(): Array<{ method: string; path: string; permission: string; file: string }> {
  const out: Array<{ method: string; path: string; permission: string; file: string }> = [];
  const walk = (dir: string): string[] => {
    const files: string[] = [];
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) files.push(...walk(p));
      else if (name.endsWith('.ts')) files.push(p);
    }
    return files;
  };
  for (const file of walk('server/modules')) {
    const src = readFileSync(file, 'utf8');
    // 路径常量（const base = `${API_PREFIX}/...`）与 for (const x of [...] as const) 循环展开，覆盖生命周期路由写法
    const consts = new Map<string, string>([...src.matchAll(/const\s+(\w+)\s*=\s*`([^`]+)`/g)].map((c): [string, string] => [c[1]!, c[2]!.replace(/\$\{API_PREFIX\}/g, '/api/v2')]));
    const loops = new Map<string, string[]>([...src.matchAll(/for\s*\(const\s+(\w+)\s+of\s*\[([^\]]+)\]\s*as\s+const\)/g)].map((l): [string, string[]] => [l[1]!, [...l[2]!.matchAll(/'([^']+)'/g)].map((q) => q[1]!)]));
    // 路由调用：app.get / typed.get / app.withTypeProvider<...>().get（路径为字符串、模板字符串或已知路径常量）
    const re = /\.(get|post|put|patch|delete|head|options)\(\s*(`[^`]+`|'[^']+'|HEALTH_PATH|SSE_PATH|[A-Za-z_$][\w$]*)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src)) !== null) {
      const method = m[1]!.toUpperCase();
      let rawPath = m[2]!;
      if (rawPath.startsWith('`')) {
        rawPath = rawPath.slice(1, -1).replace(/\$\{API_PREFIX\}/g, '/api/v2').replace(/\$\{SSE_PATH\}/g, '/api/v2/events').replace(/\$\{HEALTH_PATH\}/g, '/api/health');
        rawPath = rawPath.replace(/\$\{(\w+)\}/g, (s, n: string) => consts.get(n) ?? s);
      } else if (rawPath.startsWith("'")) {
        rawPath = rawPath.slice(1, -1);
      } else if (rawPath === 'HEALTH_PATH') {
        rawPath = '/api/health';
      } else if (rawPath === 'SSE_PATH') {
        rawPath = '/api/v2/events';
      } else if (consts.has(rawPath)) {
        rawPath = consts.get(rawPath)!;
      } else {
        continue;
      }
      // 取调用参数中第一个 config: { ... } 块
      const rest = src.slice(m.index, m.index + 900);
      const cfgIdx = rest.indexOf('config:');
      if (cfgIdx < 0) continue;
      const after = rest.slice(cfgIdx);
      const permMatch = /permission:\s*([A-Za-z0-9_.'"]+)/.exec(after);
      if (!permMatch) continue;
      let perm = permMatch[1]!;
      if (perm.startsWith("'") || perm.startsWith('"')) perm = perm.slice(1, -1);
      else if (perm.startsWith('PERMISSIONS.')) {
        const key = perm.slice('PERMISSIONS.'.length) as keyof typeof PERMISSIONS;
        perm = PERMISSIONS[key] ?? perm;
      } else if (perm === 'PUBLIC_PERMISSION') perm = PUBLIC_PERMISSION;
      let paths = [rawPath];
      for (const [name, vals] of loops) {
        const token = `\${${name}}`;
        if (paths.some((p) => p.includes(token))) paths = paths.flatMap((p) => vals.map((v) => p.replace(token, v)));
      }
      for (const path of paths) out.push({ method, path, permission: perm, file });
    }
  }
  return out;
}
