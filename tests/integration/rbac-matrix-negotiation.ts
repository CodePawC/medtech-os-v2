/**
 * RBAC 权限矩阵：阳光议价（S5-c）探针路径 / 载荷 / SKIP_ALLOW 适配。
 * 独立文件，保持 tests/integration/rbac-matrix.test.ts ≤400 行门禁。
 * 原则：路径用合法格式但不存在于库中的 ID（NEG/NQ/NRC），载荷为合法形状探针；
 * 鉴权先于业务 404/400/415，allow 循环不产生真实写入、不返回 ≥500。
 */
export function negotiationConcretePath(path: string): string | undefined {
  if (!path.startsWith('/api/v2/negotiations/:id') && !path.startsWith('/negotiations/:id')) return undefined;
  return path
    .replace('/api/v2/negotiations/:id', '/api/v2/negotiations/NEG-00000000000000000000')
    .replace('/negotiations/:id', '/negotiations/NEG-00000000000000000000');
}

export function negotiationProbePayload(method: string, path: string, role: string | null): unknown | undefined {
  if (method !== 'POST' && method !== 'PUT') return undefined;
  const key = `matrix-${role ?? 'anon'}`;
  const base = path.startsWith('/api/v2/') ? '/api/v2' : '';
  // 创建：title 为空 → zod 400（不写库）；SSR 表单 POST 非 urlencoded → 415
  if (path === `${base}/negotiations`) return { title: '', description: '', _idempotencyKey: key };
  if (path === `${base}/negotiations/:id`) return { expectedVersion: 1, title: '权限矩阵探针议价', description: '', _idempotencyKey: key };
  if (!path.includes('/negotiations/:id/')) return undefined;
  if (path.endsWith('/quote')) return { expectedVersion: 1, amount: '100.00', note: '', _idempotencyKey: key };
  if (path.endsWith('/quote-return')) return { expectedVersion: 1, quoteId: 'NQ-00000000000000000000', reason: '', _idempotencyKey: key };
  if (path.endsWith('/signoff')) return { expectedVersion: 1, decision: 'agree', comment: '', _idempotencyKey: key };
  if (path.endsWith('/recording-stop')) return { expectedVersion: 1, recordingId: 'NRC-00000000000000000000', _idempotencyKey: key };
  if (path.endsWith('/register')) return { expectedVersion: 1, role: 'member', _idempotencyKey: key };
  if (path.endsWith('/admit')) return { expectedVersion: 1, userId: 'USR-T-VIEW', _idempotencyKey: key };
  if (path.endsWith('/mute')) return { expectedVersion: 1, userId: 'USR-T-VIEW', muted: true, _idempotencyKey: key };
  if (path.endsWith('/livekit-token')) return {};
  return { expectedVersion: 1, _idempotencyKey: key };
}

/** Webhook 未配置 LiveKit 时返回 503（公开路由，签名保护），allow 循环跳过（由 negotiation 集成测试单独覆盖）。 */
export const NEGOTIATION_SKIP_ALLOW: readonly string[] = ['POST /api/v2/negotiations/livekit/webhook'];
