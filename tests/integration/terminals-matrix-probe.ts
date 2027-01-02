/**
 * RBAC 权限矩阵探针：终端台账（P4 terminal-devices-ledger）的 concretePath / payloadFor 分支。
 * 仅返回合法格式但不存在于库中的 ID 与合法形状的探针载荷；鉴权先于业务 400/404/422，不产生写入。
 */
export function terminalsConcretePath(path: string): string | null {
  const isApi = path.startsWith('/api/v2/terminals');
  const isPage = path === '/terminals' || path.startsWith('/terminals/');
  if (!isApi && !isPage) return null;
  let p = path;
  if (p.includes('/items/:itemId')) p = p.replace('/items/:itemId', '/items/1');
  if (p.includes('/intake-batches/:id')) p = p.replace('/intake-batches/:id', '/intake-batches/TEB-00000000000000000000');
  if (p.includes('/changes/:id')) p = p.replace('/changes/:id', '/changes/TEC-00000000000000000000');
  if (p.includes('/inventories/:id')) p = p.replace('/inventories/:id', '/inventories/TEI-00000000000000000000');
  if (p.includes('/:id')) p = p.replace('/:id', '/TRM-00000000000000000000');
  return p;
}

export function terminalsPayloadFor(method: string, path: string, role: string | null): unknown | null {
  if (method !== 'POST' && method !== 'PUT') return null;
  const isApi = path.startsWith('/api/v2/terminals');
  const isPage = path === '/terminals' || path.startsWith('/terminals/');
  if (!isApi && !isPage) return null;
  // SSR 表单 POST：返回 null 走默认 {}（JSON）→ 页面处理器返回 415（<500），不写库
  if (isPage) return null;
  const key = `matrix-${role ?? 'anon'}`;
  if (path === '/api/v2/terminals') {
    // 不存在的终端分类 → 422 VALIDATION_ERROR（不落库）
    return { assetCode: `PROBE-${role ?? 'anon'}`, name: '权限矩阵探针终端', categoryId: 'term_probe', _idempotencyKey: key };
  }
  if (path === '/api/v2/terminals/:id') {
    return { expectedVersion: 1, name: '权限矩阵探针终端', categoryId: 'term_desktop', _idempotencyKey: key };
  }
  if (path === '/api/v2/terminals/:id/status') {
    return { expectedVersion: 1, status: 'in_use', comment: '探针状态变更', _idempotencyKey: key };
  }
  if (path === '/api/v2/terminals/intake-batches') {
    // 不存在的供应商 → 422（不落库）
    return { batchNo: `PROBE-${role ?? 'anon'}`, supplierId: 'SUP-00000000000000000000', intakeDate: '2027-01-01', _idempotencyKey: key };
  }
  if (path === '/api/v2/terminals/intake-batches/:id/complete' || path === '/api/v2/terminals/intake-batches/:id/cancel') {
    return { expectedVersion: 1, _idempotencyKey: key };
  }
  if (path === '/api/v2/terminals/intake-batches/:id/intake') {
    // 不存在批次 → 404（权限先于业务；不落库）
    return { rows: [{ assetCode: `PROBE-${role ?? 'anon'}`, name: '权限矩阵探针终端', categoryId: 'term_probe' }], expectedVersion: 1, _idempotencyKey: key };
  }
  if (path === '/api/v2/terminals/changes') {
    return { deviceId: 'TRM-00000000000000000000', changeType: 'transfer', toDepartmentId: 'DEP-00000000000000000000', reason: '权限矩阵探针变动', _idempotencyKey: key };
  }
  if (path === '/api/v2/terminals/changes/:id/approve' || path === '/api/v2/terminals/changes/:id/reject' || path === '/api/v2/terminals/changes/:id/cancel') {
    return { expectedVersion: 1, comment: '权限矩阵探针审批', _idempotencyKey: key };
  }
  if (path === '/api/v2/terminals/inventories') {
    // 不存在的盘点科室 → 422（不落库）
    return { title: '权限矩阵探针盘点', departmentId: 'DEP-00000000000000000000', _idempotencyKey: key };
  }
  if (path === '/api/v2/terminals/inventories/:id/start' || path === '/api/v2/terminals/inventories/:id/complete' || path === '/api/v2/terminals/inventories/:id/cancel') {
    return { expectedVersion: 1, _idempotencyKey: key };
  }
  if (path === '/api/v2/terminals/inventories/:id/items/:itemId') {
    return { result: 'matched', actualLocation: '探针位置', remark: '探针登记', _idempotencyKey: key };
  }
  return {};
}
