/**
 * RBAC 权限矩阵：用户管理最小闭环（建号/重置口令/启停 API + SSR 表单）探针路径 / 载荷 / SKIP_ALLOW 适配。
 * 独立文件，保持 tests/integration/rbac-matrix-probes.ts ≤400 行门禁。
 * 写路由全部跳过 allow 循环（SKIP_ALLOW），由 tests/integration/user-admin*.test.ts 逐项验证鉴权与业务结果。
 */
const USER_PROBE_ID = 'USR-00000000000000000000';
const PROBE_PASSWORD = 'Probe#Key2026!Xy';

const USER_WRITE_ROUTES: readonly string[] = [
  'POST /api/v2/users',
  'POST /api/v2/users/:id/reset-password',
  'POST /api/v2/users/:id/activate',
  'POST /api/v2/users/:id/deactivate',
  'POST /users',
  'POST /users/:id/reset-password',
  'POST /users/:id/activate',
  'POST /users/:id/deactivate',
];

export function usersConcretePath(path: string): string | undefined {
  if (!USER_WRITE_ROUTES.slice(1).some((r) => r.slice(5) === path)) return undefined;
  return path.replace(':id', USER_PROBE_ID);
}

export function usersProbePayload(method: string, path: string, role: string | null): unknown | undefined {
  if (method !== 'POST') return undefined;
  if (path === '/api/v2/users') {
    return { username: `probe_${role ?? 'anon'}`, displayName: '权限矩阵探针用户', roleCodes: ['viewer'], password: PROBE_PASSWORD };
  }
  if (path === '/api/v2/users/:id/reset-password') return { newPassword: PROBE_PASSWORD };
  if (path === '/api/v2/users/:id/activate' || path === '/api/v2/users/:id/deactivate') return {};
  // SSR 表单路由非 urlencoded → 415（鉴权之后、业务之前，不写库）
  if (path.startsWith('/users')) return { _probe: role ?? 'anon' };
  return undefined;
}

/** 用户管理写路由：矩阵 allow 循环跳过，由 user-admin 集成测试逐项验证（避免真实建号/改密/停用夹具账号）。 */
export const USERS_SKIP_ALLOW: readonly string[] = USER_WRITE_ROUTES;
