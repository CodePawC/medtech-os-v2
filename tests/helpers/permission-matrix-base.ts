import {
  ROLE_CATALOG,
  ROLE_PERMISSION_SEED,
  type RoleCode,
} from '../../server/shared/rbac.js';

/** 权限矩阵基线与类型（permission-matrix.ts / permission-matrix-ledgers.ts 共用；拆分保持单文件 ≤400 行）。 */
export type Expected = 'allow' | 'deny';
export type Subject = 'anonymous' | RoleCode;

export interface MatrixEndpoint {
  readonly method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  readonly path: string;
  readonly permission: string;
  readonly requiresSession: boolean;
  readonly expected: Record<Subject, Expected>;
}

export const ALL_ROLES = ROLE_CATALOG.map((r) => r.code);

export function byPermission(permission: string, publicRoute = false): Record<Subject, Expected> {
  const out = { anonymous: publicRoute ? 'allow' : 'deny' } as Record<Subject, Expected>;
  for (const role of ALL_ROLES) out[role] = publicRoute || ROLE_PERMISSION_SEED[role].includes(permission as never) ? 'allow' : 'deny';
  return out;
}

/** 紧凑声明多条同权限/同会话/同期望的路由。 */
export function eps(permission: string, requiresSession: boolean, expected: Record<Subject, Expected>, items: ReadonlyArray<string>): MatrixEndpoint[] {
  return items.map((it) => {
    const sp = it.indexOf(' ');
    return { method: it.slice(0, sp) as MatrixEndpoint['method'], path: it.slice(sp + 1), permission, requiresSession, expected };
  });
}
