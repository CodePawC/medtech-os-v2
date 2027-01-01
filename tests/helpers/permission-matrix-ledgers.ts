/**
 * 权限矩阵分片：设备资产台账（S3-a 设备台账 / 0016 医械台账）。
 * 与 permission-matrix.ts 合并导出 PERMISSION_MATRIX；拆分保持单文件 ≤400 行（check-lines）。
 */
import { PERMISSIONS } from '../../server/shared/rbac.js';
import { byPermission, type MatrixEndpoint } from './permission-matrix-base.js';
import { TERMINALS_MATRIX } from './permission-matrix-terminals.js';

export const LEDGER_MATRIX: readonly MatrixEndpoint[] = [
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
  // ---- 终端台账（0016 terminal_devices 等 7 表）：API 24 + SSR 28 = 52 ----
  ...TERMINALS_MATRIX,
];
