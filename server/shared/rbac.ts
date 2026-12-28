/** RBAC 骨架：以权限点为中心；S1 仅提供类型与检查纯函数，角色-权限映射入库留待 S2。 */

export type PermissionKey = string;

export interface Principal {
  userId: string;
  role: string;
  permissions: readonly PermissionKey[];
}

export const ANONYMOUS: Principal = { userId: '', role: 'anonymous', permissions: [] };

export function hasPermission(principal: Principal, permission: PermissionKey): boolean {
  return principal.permissions.includes(permission);
}

export function assertPermission(principal: Principal, permission: PermissionKey): boolean {
  return hasPermission(principal, permission);
}
