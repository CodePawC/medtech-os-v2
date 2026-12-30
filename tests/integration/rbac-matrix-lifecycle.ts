/**
 * RBAC 权限矩阵：设备全生命周期（S5-a lifecycle）探针路径 / 载荷 / SKIP_ALLOW 适配。
 * 独立文件，保持 tests/integration/rbac-matrix.test.ts ≤400 行门禁。
 * 原则：路径用合法格式但不存在于库中的 ID（MP/MR/SI/MI/SR/LN/SP），载荷为非法/空载荷触发 400（不写库）或非表单 POST → 415；
 * 鉴权先于业务校验，allow 循环不产生真实写入、不返回 ≥500。
 */
const LC_ID: Record<string, string> = {
  '/api/v2/lifecycle/maintenance/records': 'MR-00000000000000000000',
  '/lifecycle/maintenance/records': 'MR-00000000000000000000',
  '/api/v2/lifecycle/maintenance/plans': 'MP-00000000000000000000',
  '/lifecycle/maintenance': 'MP-00000000000000000000',
  '/api/v2/lifecycle/mandatory': 'SI-00000000000000000000',
  '/lifecycle/mandatory': 'SI-00000000000000000000',
  '/api/v2/lifecycle/instruments': 'MI-00000000000000000000',
  '/lifecycle/instruments': 'MI-00000000000000000000',
  '/api/v2/lifecycle/scrap': 'SR-00000000000000000000',
  '/lifecycle/scrap': 'SR-00000000000000000000',
  '/api/v2/lifecycle/loans': 'LN-00000000000000000000',
  '/lifecycle/loans': 'LN-00000000000000000000',
  '/api/v2/lifecycle/spare-parts': 'SP-00000000000000000000',
  '/lifecycle/spare-parts': 'SP-00000000000000000000',
};

export function lifecycleConcretePath(path: string): string | undefined {
  if (!path.startsWith('/api/v2/lifecycle/') && !path.startsWith('/lifecycle')) return undefined;
  if (!path.includes(':id')) return path;
  // 前缀长者优先（/lifecycle/maintenance/records/:id 先于 /lifecycle/maintenance/:id）
  for (const [prefix, id] of Object.entries(LC_ID).sort(([a], [b]) => b.length - a.length)) {
    const token = `${prefix}/:id`;
    if (path === token || path.startsWith(`${token}/`)) return path.replace(token, `${prefix}/${id}`);
  }
  return path.replace(':id', 'LC-00000000000000000000');
}

export function lifecycleProbePayload(method: string, path: string, role: string | null): unknown | undefined {
  if (method !== 'POST' && method !== 'PUT') return undefined;
  // SSR 表单 POST：非 urlencoded 触发 415（鉴权之后、业务之前，不写库）
  if (!path.startsWith('/api/')) return { _probe: role ?? 'anon' };
  // API：空体/非法体触发 zod 400（不写库）
  return {};
}

/** 无（lifecycle 写 API 以空体 400 / SSR 非表单 415 通过 allow 循环；无需跳过）。 */
export const LIFECYCLE_SKIP_ALLOW: readonly string[] = [];
