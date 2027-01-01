/**
 * RBAC 权限矩阵：固定资产台账（P5 fixed-assets）探针路径 / 载荷 / SKIP_ALLOW 适配。
 * 独立文件，保持 tests/integration/rbac-matrix.test.ts ≤400 行门禁。
 * 原则：路径参数用合法格式但不存在于库中的 ID（FA/FAC/FAI/FIM/FAR + 20 个 0；itemId 用 999999999）；
 * API 写路由给空体 `{}` → zod 400；SSR 表单 POST 给 JSON 体 → 415（鉴权之后、业务之前，不写库、不返回 ≥500）。
 */
const FA_PROBE_ID = 'FA-00000000000000000000';
const FAC_PROBE_ID = 'FAC-00000000000000000000';
const FAI_PROBE_ID = 'FAI-00000000000000000000';
const FIM_PROBE_ID = 'FIM-00000000000000000000';
const FAR_PROBE_ID = 'FAR-00000000000000000000';

const FAX_ID: Record<string, string> = {
  '/api/v2/fixed-assets/changes': FAC_PROBE_ID,
  '/fixed-assets/changes': FAC_PROBE_ID,
  '/api/v2/fixed-assets/inventories': FAI_PROBE_ID,
  '/fixed-assets/inventories': FAI_PROBE_ID,
  '/api/v2/fixed-assets/import-batches': FIM_PROBE_ID,
  '/fixed-assets/import-batches': FIM_PROBE_ID,
  '/api/v2/fixed-assets/reconciliations': FAR_PROBE_ID,
  '/fixed-assets/reconciliations': FAR_PROBE_ID,
  '/api/v2/fixed-assets': FA_PROBE_ID,
  '/fixed-assets': FA_PROBE_ID,
};

export function fixedAssetsConcretePath(path: string): string | undefined {
  if (!path.startsWith('/api/v2/fixed-assets') && !path.startsWith('/fixed-assets')) return undefined;
  if (!path.includes(':id') && !path.includes(':itemId')) return path;
  for (const [prefix, id] of Object.entries(FAX_ID).sort(([a], [b]) => b.length - a.length)) {
    if (path === prefix || path.startsWith(`${prefix}/`)) {
      return path
        .replace(`${prefix}/:id`, `${prefix}/${id}`)
        .replace(':itemId', '999999999')
        .replace(':id', id);
    }
  }
  return path.replace(':itemId', '999999999').replace(':id', FA_PROBE_ID);
}

export function fixedAssetsProbePayload(method: string, path: string, role: string | null): unknown | undefined {
  if (method !== 'POST' && method !== 'PUT') return undefined;
  if (!path.startsWith('/api/v2/fixed-assets') && !path.startsWith('/fixed-assets')) return undefined;
  // SSR 表单 POST：非 urlencoded 触发 415（鉴权之后、业务之前，不写库）
  if (!path.startsWith('/api/')) return { _probe: role ?? 'anon' };
  // API：空体触发 zod 400（不写库）
  return {};
}

/** 无（fixed-assets 写 API 以空体 400 / SSR 非表单 415 通过 allow 循环；无需跳过）。 */
export const FIXED_ASSETS_SKIP_ALLOW: readonly string[] = [];
