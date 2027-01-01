/**
 * RBAC 权限矩阵探针：医械入库批次（P6）的 concretePath / payloadFor 分支。
 * 仅返回合法格式但不存在于库中的 ID 与合法形状的探针载荷；鉴权先于业务 400/404/422，不产生写入。
 */
const MEB_ID = 'MEB-00000000000000000000';

export function equipmentBatchConcretePath(path: string): string | null {
  if (!path.includes('/equipment/intake-batches/:id')) return null;
  return path
    .replace('/api/v2/equipment/intake-batches/:id', `/api/v2/equipment/intake-batches/${MEB_ID}`)
    .replace('/equipment/intake-batches/:id', `/equipment/intake-batches/${MEB_ID}`);
}

export function equipmentBatchPayloadFor(path: string, role: string | null): unknown | null {
  const key = `matrix-${role ?? 'anon'}`;
  // API 写载荷（合法 JSON；ID 不存在 → 404/422，不写库）
  if (path === '/api/v2/equipment/intake-batches') {
    return { intakeDate: '2026-01-02', remark: '权限矩阵探针批次', _idempotencyKey: key };
  }
  if (path === '/api/v2/equipment/intake-batches/:id/complete' || path === '/api/v2/equipment/intake-batches/:id/cancel') {
    return { expectedVersion: 1, comment: '权限矩阵探针', _idempotencyKey: key };
  }
  if (path === '/api/v2/equipment/intake-batches/:id/intake') {
    return {
      rows: [{ assetCode: `MATRIX-${role ?? 'anon'}`, name: '权限矩阵探针设备', categoryId: 'imaging' }],
      expectedVersion: 1,
      _idempotencyKey: key,
    };
  }
  // SSR 入库批次表单 POST（urlencoded；不存在批次 → 404/422 渲染页，不写库；新建表单需写库，故不提供载荷）
  if (path === '/equipment/intake-batches/:id/complete' || path === '/equipment/intake-batches/:id/cancel') {
    return { expectedVersion: '1', comment: '权限矩阵探针', _idempotencyKey: key };
  }
  if (path === '/equipment/intake-batches/:id/intake') {
    return { rowsText: `MATRIX-${role ?? 'anon'}, 权限矩阵探针设备, imaging`, expectedVersion: '1', _idempotencyKey: key };
  }
  return null;
}
