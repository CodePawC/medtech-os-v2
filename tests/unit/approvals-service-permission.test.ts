/**
 * approvals service 公开入口兜底鉴权单元测试（不访问 DB）：
 * ApprovalService.list 在查询前校验 approval:read，缺权限抛 403 FORBIDDEN；
 * 匿名（无 userId）同样被拒绝；有权限的 principal 才会进入查询路径（此处用未就绪 pool 验证已越过鉴权）。
 */
import { describe, it, expect } from 'vitest';
import { ApprovalService } from '../../server/modules/approvals/service.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import { PERMISSIONS, ROLE_PERMISSION_SEED, ANONYMOUS, type Principal } from '../../server/shared/rbac.js';
import type { RequestPrincipal } from '../../server/shared/request-auth.js';
import type { ListApprovalsQuery } from '../../server/modules/approvals/schema.js';

function principalOf(permissions: readonly string[]): RequestPrincipal {
  const p: Principal = { userId: 'USR-T-UNIT', role: 'engineer', permissions: permissions as Principal['permissions'] };
  return { ...p, sessionId: 'SES-UNIT', username: 'unit', displayName: '单测用户', mustChangePassword: false };
}

const QUERY: ListApprovalsQuery = { tab: 'all', page: 1, pageSize: 20 };

describe('ApprovalService.list 权限兜底（service 公开入口不依赖路由守卫）', () => {
  it('无 approval:read 的 principal → 403 FORBIDDEN（不访问 DB）', async () => {
    const svc = new ApprovalService({ pool: undefined as unknown as import('pg').Pool });
    const noRead = principalOf(ROLE_PERMISSION_SEED.viewer.filter((k) => k !== PERMISSIONS.APPROVAL_READ));
    expect(noRead.permissions).not.toContain(PERMISSIONS.APPROVAL_READ);
    await expect(svc.list(noRead, QUERY)).rejects.toMatchObject({
      code: ERROR_CODES.FORBIDDEN,
      status: 403,
      details: { requiredPermission: PERMISSIONS.APPROVAL_READ },
    });
    // 权限列表为空（含匿名）同样拒绝
    await expect(svc.list(principalOf([]), QUERY)).rejects.toMatchObject({ code: ERROR_CODES.FORBIDDEN, status: 403 });
    await expect(svc.list({ ...ANONYMOUS, sessionId: 'SES-UNIT', username: 'anon', displayName: '匿名', mustChangePassword: false } as RequestPrincipal, QUERY)).rejects.toMatchObject({
      code: ERROR_CODES.FORBIDDEN,
      status: 403,
    });
  });

  it('四角色种子均含 approval:read；有权限的 principal 越过鉴权进入查询（未就绪 DB → 503 而非 403）', async () => {
    const svc = new ApprovalService({ pool: undefined as unknown as import('pg').Pool });
    for (const role of ['admin', 'auditor', 'engineer', 'viewer'] as const) {
      expect(ROLE_PERMISSION_SEED[role]).toContain(PERMISSIONS.APPROVAL_READ);
      const p = principalOf(ROLE_PERMISSION_SEED[role]);
      await expect(svc.list(p, QUERY)).rejects.toMatchObject({ code: ERROR_CODES.SERVICE_UNAVAILABLE, status: 503 });
    }
  });
});
