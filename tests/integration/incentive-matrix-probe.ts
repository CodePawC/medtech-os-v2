/**
 * RBAC 权限矩阵探针：报修积分（S5 P1 repair-incentive）的 concretePath / payloadFor 分支。
 * 仅返回合法格式但不存在于库中的 ID 与合法形状的探针载荷；鉴权先于业务 400/404，不产生写入。
 */
export function incentiveConcretePath(path: string): string | null {
  if (!path.includes('/incentive/')) return null;
  let p = path;
  if (p.includes('/rules/:id')) p = p.replace('/rules/:id', '/rules/IRL-00000000000000000000');
  if (p.includes('/rewards/:id')) p = p.replace('/rewards/:id', '/rewards/IRW-00000000000000000000');
  if (p.includes('/redemptions/:id')) p = p.replace('/redemptions/:id', '/redemptions/IRD-00000000000000000000');
  if (p.includes('/points/ledger/:id')) p = p.replace('/points/ledger/:id', '/points/ledger/ILD-00000000000000000000');
  return p;
}

export function incentivePayloadFor(path: string, role: string | null): unknown | null {
  const key = `matrix-${role ?? 'anon'}`;
  if (!path.includes('incentive') && !path.includes('/incentive')) return null;
  if (path === '/api/v2/repair-incentive/rules' || path === '/incentive/rules') {
    return { code: `probe_${role ?? 'anon'}`, name: '权限矩阵探针规则', category: 'repair', points: 10, maxPerMonth: 100, description: '探针规则', isActive: true, _idempotencyKey: key };
  }
  if (path === '/api/v2/repair-incentive/rules/:id' || path === '/incentive/rules/:id') {
    return { expectedVersion: 1, code: `probe_${role ?? 'anon'}`, name: '权限矩阵探针规则', category: 'repair', points: 10, maxPerMonth: 100, description: '探针规则', _idempotencyKey: key };
  }
  if (path === '/api/v2/repair-incentive/rules/:id/toggle' || path === '/incentive/rules/:id/toggle') {
    return { expectedVersion: 1, _idempotencyKey: key };
  }
  if (path === '/api/v2/repair-incentive/points/award' || path === '/incentive/points/award') {
    return { userId: 'USR-00000000000000000000', points: 10, sourceType: 'manual', sourceId: '', occurredOn: '', note: '探针发放', _idempotencyKey: key };
  }
  if (path === '/api/v2/repair-incentive/points/adjust' || path === '/incentive/points/adjust') {
    return { userId: 'USR-00000000000000000000', points: 10, occurredOn: '', note: '探针调整', _idempotencyKey: key };
  }
  if (path === '/api/v2/repair-incentive/rewards' || path === '/incentive/rewards') {
    return { code: `PRB${role ?? 'anon'}`, name: '权限矩阵探针商品', category: 'daily', pointsCost: 100, stock: 5, description: '探针商品', isActive: true, _idempotencyKey: key };
  }
  if (path === '/api/v2/repair-incentive/rewards/:id' || path === '/incentive/rewards/:id') {
    return { expectedVersion: 1, code: `PRB${role ?? 'anon'}`, name: '权限矩阵探针商品', category: 'daily', pointsCost: 100, stock: 5, description: '探针商品', _idempotencyKey: key };
  }
  if (path === '/api/v2/repair-incentive/rewards/:id/toggle' || path === '/incentive/rewards/:id/toggle') {
    return { expectedVersion: 1, _idempotencyKey: key };
  }
  if (path === '/api/v2/repair-incentive/redemptions' || path === '/incentive/redemptions') {
    return { rewardId: 'IRW-00000000000000000000', quantity: 1, remark: '探针兑换', _idempotencyKey: key };
  }
  if (path === '/api/v2/repair-incentive/redemptions/:id/action' || path === '/incentive/redemptions/:id/action') {
    return { action: 'approve', expectedVersion: 1, reviewNote: '探针审核', _idempotencyKey: key };
  }
  if (path.endsWith('/rules/:id') || path.endsWith('/rewards/:id')) return { _probe: '1' };
  return null;
}
