/**
 * 权限矩阵分片：设备资产台账（S3-a 设备台账 / 0016 医械台账）、终端台账（P4）与非医设备台账（P3：设备/入库批次/变动单/盘点）。
 * 与 permission-matrix.ts 合并导出 PERMISSION_MATRIX；拆分保持单文件 ≤400 行（check-lines）。
 */
import { PERMISSIONS } from '../../server/shared/rbac.js';
import { byPermission, eps, type MatrixEndpoint } from './permission-matrix-base.js';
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
  // ---- 医械入库批次（P6）：API ----
  { method: 'GET', path: '/api/v2/equipment/intake-batches', permission: PERMISSIONS.EQUIPMENT_READ, requiresSession: true, expected: byPermission(PERMISSIONS.EQUIPMENT_READ) },
  { method: 'POST', path: '/api/v2/equipment/intake-batches', permission: PERMISSIONS.EQUIPMENT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.EQUIPMENT_WRITE) },
  { method: 'GET', path: '/api/v2/equipment/intake-batches/:id', permission: PERMISSIONS.EQUIPMENT_READ, requiresSession: true, expected: byPermission(PERMISSIONS.EQUIPMENT_READ) },
  { method: 'POST', path: '/api/v2/equipment/intake-batches/:id/complete', permission: PERMISSIONS.EQUIPMENT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.EQUIPMENT_WRITE) },
  { method: 'POST', path: '/api/v2/equipment/intake-batches/:id/cancel', permission: PERMISSIONS.EQUIPMENT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.EQUIPMENT_WRITE) },
  { method: 'POST', path: '/api/v2/equipment/intake-batches/:id/intake', permission: PERMISSIONS.EQUIPMENT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.EQUIPMENT_WRITE) },
  // ---- 医械入库批次（P6）：SSR 页面 ----
  { method: 'GET', path: '/equipment/intake-batches', permission: PERMISSIONS.EQUIPMENT_READ, requiresSession: true, expected: byPermission(PERMISSIONS.EQUIPMENT_READ) },
  { method: 'GET', path: '/equipment/intake-batches/new', permission: PERMISSIONS.EQUIPMENT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.EQUIPMENT_WRITE) },
  { method: 'POST', path: '/equipment/intake-batches', permission: PERMISSIONS.EQUIPMENT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.EQUIPMENT_WRITE) },
  { method: 'GET', path: '/equipment/intake-batches/:id', permission: PERMISSIONS.EQUIPMENT_READ, requiresSession: true, expected: byPermission(PERMISSIONS.EQUIPMENT_READ) },
  { method: 'POST', path: '/equipment/intake-batches/:id/complete', permission: PERMISSIONS.EQUIPMENT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.EQUIPMENT_WRITE) },
  { method: 'POST', path: '/equipment/intake-batches/:id/cancel', permission: PERMISSIONS.EQUIPMENT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.EQUIPMENT_WRITE) },
  { method: 'POST', path: '/equipment/intake-batches/:id/intake', permission: PERMISSIONS.EQUIPMENT_WRITE, requiresSession: true, expected: byPermission(PERMISSIONS.EQUIPMENT_WRITE) },
  // ---- 终端台账（0016 terminal_devices 等 7 表）：API 24 + SSR 28 = 52 ----
  ...TERMINALS_MATRIX,

  // ---- 非医设备台账（P3）：API 读（NON_MEDICAL_EQUIPMENT_READ：admin/auditor/engineer/viewer） ----
  ...eps(PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ, true, byPermission(PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ), [
    'GET /api/v2/non-medical-equipment',
    'GET /api/v2/non-medical-equipment/:id',
    'GET /api/v2/non-medical-equipment/:id/history',
    'GET /api/v2/non-medical-equipment/intake-batches',
    'GET /api/v2/non-medical-equipment/intake-batches/:id',
    'GET /api/v2/non-medical-equipment/changes',
    'GET /api/v2/non-medical-equipment/changes/:id',
    'GET /api/v2/non-medical-equipment/inventories',
    'GET /api/v2/non-medical-equipment/inventories/:id',
  ]),
  // ---- 非医设备台账（P3）：API 写（NON_MEDICAL_EQUIPMENT_WRITE：admin/engineer） ----
  ...eps(PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE, true, byPermission(PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE), [
    'POST /api/v2/non-medical-equipment',
    'PUT /api/v2/non-medical-equipment/:id',
    'POST /api/v2/non-medical-equipment/:id/status',
    'POST /api/v2/non-medical-equipment/intake-batches',
    'POST /api/v2/non-medical-equipment/intake-batches/:id/complete',
    'POST /api/v2/non-medical-equipment/intake-batches/:id/cancel',
    'POST /api/v2/non-medical-equipment/changes',
    'POST /api/v2/non-medical-equipment/changes/:id/approve',
    'POST /api/v2/non-medical-equipment/changes/:id/reject',
    'POST /api/v2/non-medical-equipment/changes/:id/cancel',
    'POST /api/v2/non-medical-equipment/inventories',
    'POST /api/v2/non-medical-equipment/inventories/:id/start',
    'PUT /api/v2/non-medical-equipment/inventories/:id/items/:itemId',
    'POST /api/v2/non-medical-equipment/inventories/:id/complete',
    'POST /api/v2/non-medical-equipment/inventories/:id/cancel',
  ]),

  // ---- 非医设备台账（P3）：SSR 页面 读（NON_MEDICAL_EQUIPMENT_READ） ----
  ...eps(PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ, true, byPermission(PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ), [
    'GET /non-medical-equipment',
    'GET /non-medical-equipment/:id',
    'GET /non-medical-equipment/intake-batches',
    'GET /non-medical-equipment/intake-batches/:id',
    'GET /non-medical-equipment/changes',
    'GET /non-medical-equipment/changes/:id',
    'GET /non-medical-equipment/inventories',
    'GET /non-medical-equipment/inventories/:id',
  ]),
  // ---- 非医设备台账（P3）：SSR 页面 写（NON_MEDICAL_EQUIPMENT_WRITE） ----
  ...eps(PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE, true, byPermission(PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE), [
    'GET /non-medical-equipment/new',
    'POST /non-medical-equipment',
    'GET /non-medical-equipment/:id/edit',
    'POST /non-medical-equipment/:id',
    'POST /non-medical-equipment/:id/status',
    'GET /non-medical-equipment/intake-batches/new',
    'POST /non-medical-equipment/intake-batches',
    'POST /non-medical-equipment/intake-batches/:id/complete',
    'POST /non-medical-equipment/intake-batches/:id/cancel',
    'GET /non-medical-equipment/changes/new',
    'POST /non-medical-equipment/changes',
    'POST /non-medical-equipment/changes/:id/approve',
    'POST /non-medical-equipment/changes/:id/reject',
    'POST /non-medical-equipment/changes/:id/cancel',
    'GET /non-medical-equipment/inventories/new',
    'POST /non-medical-equipment/inventories',
    'POST /non-medical-equipment/inventories/:id/start',
    'POST /non-medical-equipment/inventories/:id/items/:itemId',
    'POST /non-medical-equipment/inventories/:id/complete',
    'POST /non-medical-equipment/inventories/:id/cancel',
  ]),
];
