/**
 * 权限矩阵分片：终端台账（电脑 / PDA 终端设备 + 验收入库批次 + 变动单 + 盘点单）。
 * 与 permission-matrix.ts 合并导出 PERMISSION_MATRIX；拆分保持单文件 ≤400 行（check-lines）。
 */
import { PERMISSIONS } from '../../server/shared/rbac.js';
import { byPermission, eps, type MatrixEndpoint } from './permission-matrix-base.js';

export const TERMINALS_MATRIX: readonly MatrixEndpoint[] = [
  // ---- 终端台账：API（26 条：设备 7 + 批次 6 + 变动单 6 + 盘点 7）----
  ...eps(PERMISSIONS.TERMINAL_READ, true, byPermission(PERMISSIONS.TERMINAL_READ), [
    'GET /api/v2/terminals',
    'GET /api/v2/terminals/export',
    'GET /api/v2/terminals/:id',
    'GET /api/v2/terminals/:id/history',
    'GET /api/v2/terminals/intake-batches',
    'GET /api/v2/terminals/intake-batches/:id',
    'GET /api/v2/terminals/changes',
    'GET /api/v2/terminals/changes/:id',
    'GET /api/v2/terminals/inventories',
    'GET /api/v2/terminals/inventories/:id',
  ]),
  ...eps(PERMISSIONS.TERMINAL_WRITE, true, byPermission(PERMISSIONS.TERMINAL_WRITE), [
    'POST /api/v2/terminals',
    'PUT /api/v2/terminals/:id',
    'POST /api/v2/terminals/:id/status',
    'POST /api/v2/terminals/intake-batches',
    'POST /api/v2/terminals/intake-batches/:id/complete',
    'POST /api/v2/terminals/intake-batches/:id/cancel',
    'POST /api/v2/terminals/intake-batches/:id/intake',
    'POST /api/v2/terminals/changes',
    'POST /api/v2/terminals/changes/:id/approve',
    'POST /api/v2/terminals/changes/:id/reject',
    'POST /api/v2/terminals/changes/:id/cancel',
    'POST /api/v2/terminals/inventories',
    'POST /api/v2/terminals/inventories/:id/start',
    'PUT /api/v2/terminals/inventories/:id/items/:itemId',
    'POST /api/v2/terminals/inventories/:id/complete',
    'POST /api/v2/terminals/inventories/:id/cancel',
  ]),
  // ---- 终端台账：SSR 页面（29 条：设备 7 + 批次 7 + 变动单 7 + 盘点 8）----
  ...eps(PERMISSIONS.TERMINAL_READ, true, byPermission(PERMISSIONS.TERMINAL_READ), [
    'GET /terminals',
    'GET /terminals/:id',
    'GET /terminals/intake-batches',
    'GET /terminals/intake-batches/:id',
    'GET /terminals/changes',
    'GET /terminals/changes/:id',
    'GET /terminals/inventories',
    'GET /terminals/inventories/:id',
  ]),
  ...eps(PERMISSIONS.TERMINAL_WRITE, true, byPermission(PERMISSIONS.TERMINAL_WRITE), [
    'GET /terminals/new',
    'POST /terminals',
    'GET /terminals/:id/edit',
    'POST /terminals/:id',
    'POST /terminals/:id/status',
    'GET /terminals/intake-batches/new',
    'POST /terminals/intake-batches',
    'POST /terminals/intake-batches/:id/complete',
    'POST /terminals/intake-batches/:id/cancel',
    'POST /terminals/intake-batches/:id/intake',
    'GET /terminals/changes/new',
    'POST /terminals/changes',
    'POST /terminals/changes/:id/approve',
    'POST /terminals/changes/:id/reject',
    'POST /terminals/changes/:id/cancel',
    'GET /terminals/inventories/new',
    'POST /terminals/inventories',
    'POST /terminals/inventories/:id/start',
    'POST /terminals/inventories/:id/items/:itemId',
    'POST /terminals/inventories/:id/complete',
    'POST /terminals/inventories/:id/cancel',
  ]),
];
