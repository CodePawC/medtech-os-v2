/**
 * ApprovalService.list 权限守卫单测（纯内存，无 DB / 无网络）：
 * - service 公开入口被首页工作台等跨模块直接调用时，缺 approval:read 必须抛 403 FORBIDDEN（与路由层 config.permission 一致）；
 * - 无权限 / 匿名 principal 在触达数据库之前即被拒绝（空 pool 也不会落到 503）；
 * - 有 approval:read 的 principal 通过守卫进入查询（空 pool 落到既有 503 SERVICE_UNAVAILABLE，证明守卫已放行）。
 */
import { describe, it, expect } from 'vitest';
import type pg from 'pg';
import { ApprovalService } from '../../server/modules/approvals/service.js';
import type { ListApprovalsQuery } from '../../server/modules/approvals/schema.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import { PERMISSIONS } from '../../server/shared/rbac.js';
import type { RequestPrincipal } from '../../server/shared/request-auth.js';

function principal(permissions: readonly string[], userId = 'USR-UNIT-LIST'): RequestPrincipal {
  return {
    userId,
    role: 'viewer',
    roles: ['viewer'],
    permissions,
    sessionId: 'SES-UNIT-LIST',
    username: 'unit_list',
    displayName: '单测用户',
    mustChangePassword: false,
  };
}

const QUERY: ListApprovalsQuery = { tab: 'all', page: 1, pageSize: 20 };

/** 不连接任何数据库的 service（pool 为空：一旦越过守卫就会抛 503）。 */
function serviceWithoutDb(): ApprovalService {
  return new ApprovalService({ pool: undefined as unknown as pg.Pool, storageConfigured: false });
}

describe('ApprovalService.list 权限守卫（approval:read）', () => {
  it('无 approval:read 权限：抛 403 FORBIDDEN，details.requiredPermission=approval:read，不触达数据库', async () => {
    const svc = serviceWithoutDb();
    const denied = principal([PERMISSIONS.AUTH_PROFILE_READ, PERMISSIONS.NOTICE_READ, PERMISSIONS.EQUIPMENT_READ]);
    await expect(svc.list(denied, QUERY)).rejects.toMatchObject({
      code: ERROR_CODES.FORBIDDEN,
      status: 403,
      details: { requiredPermission: PERMISSIONS.APPROVAL_READ },
    });
  });

  it('匿名 principal（无 userId、空权限）同样 403 FORBIDDEN', async () => {
    const svc = serviceWithoutDb();
    await expect(svc.list(principal([], ''), QUERY)).rejects.toMatchObject({
      code: ERROR_CODES.FORBIDDEN,
      status: 403,
      details: { requiredPermission: PERMISSIONS.APPROVAL_READ },
    });
  });

  it('有 approval:read：通过守卫进入查询（空 pool 落到既有 503 SERVICE_UNAVAILABLE，而非 403）', async () => {
    const svc = serviceWithoutDb();
    await expect(svc.list(principal([PERMISSIONS.APPROVAL_READ]), QUERY)).rejects.toMatchObject({
      code: ERROR_CODES.SERVICE_UNAVAILABLE,
      status: 503,
    });
  });
});
