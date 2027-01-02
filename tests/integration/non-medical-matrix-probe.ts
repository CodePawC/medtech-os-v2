/**
 * RBAC 权限矩阵探针：非医设备台账（P3：设备/入库批次/变动单/盘点）的 concretePath / payloadFor 分支。
 * 仅返回合法格式但不存在于库中的 ID 与合法形状的探针载荷；鉴权先于业务 400/404/422，不产生写入。
 */
const NME_ID = 'NME-00000000000000000000';
const NEB_ID = 'NEB-00000000000000000000';
const NEC_ID = 'NEC-00000000000000000000';
const NEI_ID = 'NEI-00000000000000000000';

export function nonMedicalConcretePath(path: string): string | null {
  if (!path.includes('non-medical-equipment')) return null;
  let p = path;
  if (p.includes('/intake-batches/:id')) p = p.replace('/intake-batches/:id', `/intake-batches/${NEB_ID}`);
  if (p.includes('/changes/:id')) p = p.replace('/changes/:id', `/changes/${NEC_ID}`);
  if (p.includes('/inventories/:id/items/:itemId')) p = p.replace('/inventories/:id/items/:itemId', `/inventories/${NEI_ID}/items/1`);
  if (p.includes('/inventories/:id')) p = p.replace('/inventories/:id', `/inventories/${NEI_ID}`);
  if (p.includes('/non-medical-equipment/:id')) p = p.replace('/non-medical-equipment/:id', `/non-medical-equipment/${NME_ID}`);
  return p;
}

export function nonMedicalPayloadFor(path: string, role: string | null): unknown | null {
  const key = `matrix-${role ?? 'anon'}`;
  if (!path.includes('non-medical-equipment')) return null;
  // ---- API 写载荷（合法形状；不存在 ID / 唯一冲突 → 404/422/409，<500） ----
  if (path === '/api/v2/non-medical-equipment') {
    return {
      assetCode: `NME-PROBE-${role ?? 'anon'}`,
      name: '权限矩阵探针非医设备',
      categoryId: 'nm_hvac',
      status: 'in_stock',
      _idempotencyKey: key,
    };
  }
  if (path === '/api/v2/non-medical-equipment/:id') {
    return {
      expectedVersion: 1,
      name: '权限矩阵探针非医设备',
      categoryId: 'nm_hvac',
      status: 'in_stock',
      _idempotencyKey: key,
    };
  }
  if (path === '/api/v2/non-medical-equipment/:id/status') {
    return { expectedVersion: 1, status: 'in_use', comment: '探针', _idempotencyKey: key };
  }
  if (path === '/api/v2/non-medical-equipment/intake-batches') {
    return { batchNo: `NEB-PROBE-${role ?? 'anon'}`, intakeDate: '2027-01-01', remark: '探针批次', _idempotencyKey: key };
  }
  if (path === '/api/v2/non-medical-equipment/intake-batches/:id/complete' || path === '/api/v2/non-medical-equipment/intake-batches/:id/cancel') {
    return { expectedVersion: 1, comment: '探针', _idempotencyKey: key };
  }
  if (path === '/api/v2/non-medical-equipment/intake-batches/:id/intake') {
    return {
      rows: [{ assetCode: `NME-PROBE-${role ?? 'anon'}`, name: '权限矩阵探针非医设备', categoryId: 'nm_hvac' }],
      expectedVersion: 1,
      _idempotencyKey: key,
    };
  }
  if (path === '/api/v2/non-medical-equipment/changes') {
    return { equipmentId: NME_ID, changeType: 'repair', reason: '权限矩阵探针变动', _idempotencyKey: key };
  }
  if (
    path === '/api/v2/non-medical-equipment/changes/:id/approve' ||
    path === '/api/v2/non-medical-equipment/changes/:id/reject' ||
    path === '/api/v2/non-medical-equipment/changes/:id/cancel'
  ) {
    return { expectedVersion: 1, decisionComment: '探针', _idempotencyKey: key };
  }
  if (path === '/api/v2/non-medical-equipment/inventories') {
    return { title: '权限矩阵探针盘点单', remark: '探针盘点', _idempotencyKey: key };
  }
  if (
    path === '/api/v2/non-medical-equipment/inventories/:id/start' ||
    path === '/api/v2/non-medical-equipment/inventories/:id/complete' ||
    path === '/api/v2/non-medical-equipment/inventories/:id/cancel'
  ) {
    return { expectedVersion: 1, comment: '探针', _idempotencyKey: key };
  }
  if (path === '/api/v2/non-medical-equipment/inventories/:id/items/:itemId') {
    return { result: 'matched', actualLocation: '探针位置', remark: '探针登记', _idempotencyKey: key };
  }
  // ---- SSR 表单 POST 载荷（合法表单形状） ----
  if (path === '/non-medical-equipment') {
    return {
      assetCode: `NME-PROBE-${role ?? 'anon'}`,
      name: '权限矩阵探针非医设备',
      categoryId: 'nm_hvac',
      status: 'in_stock',
      _idempotencyKey: key,
    };
  }
  if (path === '/non-medical-equipment/:id') {
    return {
      expectedVersion: '1',
      name: '权限矩阵探针非医设备',
      categoryId: 'nm_hvac',
      status: 'in_stock',
      _idempotencyKey: key,
    };
  }
  if (path === '/non-medical-equipment/:id/status') {
    return { expectedVersion: '1', status: 'in_use', comment: '探针', _idempotencyKey: key };
  }
  if (path === '/non-medical-equipment/intake-batches') {
    return { batchNo: `NEB-PROBE-${role ?? 'anon'}`, intakeDate: '2027-01-01', remark: '探针批次', _idempotencyKey: key };
  }
  if (path === '/non-medical-equipment/intake-batches/:id/complete' || path === '/non-medical-equipment/intake-batches/:id/cancel') {
    return { expectedVersion: '1', comment: '探针', _idempotencyKey: key };
  }
  if (path === '/non-medical-equipment/changes') {
    return { equipmentId: NME_ID, changeType: 'repair', reason: '权限矩阵探针变动', _idempotencyKey: key };
  }
  if (
    path === '/non-medical-equipment/changes/:id/approve' ||
    path === '/non-medical-equipment/changes/:id/reject' ||
    path === '/non-medical-equipment/changes/:id/cancel'
  ) {
    return { expectedVersion: '1', decisionComment: '探针', _idempotencyKey: key };
  }
  if (path === '/non-medical-equipment/inventories') {
    return { title: '权限矩阵探针盘点单', remark: '探针盘点', _idempotencyKey: key };
  }
  if (
    path === '/non-medical-equipment/inventories/:id/start' ||
    path === '/non-medical-equipment/inventories/:id/complete' ||
    path === '/non-medical-equipment/inventories/:id/cancel'
  ) {
    return { expectedVersion: '1', comment: '探针', _idempotencyKey: key };
  }
  if (path === '/non-medical-equipment/inventories/:id/items/:itemId') {
    return { result: 'matched', actualLocation: '探针位置', remark: '探针登记', _idempotencyKey: key };
  }
  return null;
}
