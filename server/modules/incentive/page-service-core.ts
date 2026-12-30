/**
 * incentive SSR 页面服务基类（从 page-service.ts 拆出，保持单文件 ≤400 行）：
 * 构造依赖、写/兑换/管理权限判断、关联下拉数据加载（用户/科室/规则/商品）与公共错误构造。
 */
import type pg from 'pg';
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { hasPermission, PERMISSIONS } from '../../shared/rbac.js';
import * as repo from './repository.js';
import * as rRepo from './repository-rewards.js';
import type { IncentiveService } from './service.js';
import type { OptionPair } from './page-model.js';

export function badRequest(message: string): AppError {
  return new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, message);
}

export function readonlyError(message: string): AppError {
  return new AppError(ERROR_CODES.STATE_INVALID_TRANSITION, HTTP_STATUS.unprocessable, message);
}

export class IncentivePageCore {
  constructor(
    protected readonly svc: IncentiveService,
    protected readonly pool: pg.Pool,
  ) {}

  protected canWriteIncentive(principal: RequestPrincipal): boolean {
    return hasPermission(principal, PERMISSIONS.INCENTIVE_WRITE);
  }

  protected canRedeemIncentive(principal: RequestPrincipal): boolean {
    return hasPermission(principal, PERMISSIONS.INCENTIVE_REDEEM);
  }

  protected canManageIncentive(principal: RequestPrincipal): boolean {
    return hasPermission(principal, PERMISSIONS.INCENTIVE_MANAGE);
  }

  protected async userOptions(): Promise<OptionPair[]> {
    const rows = await repo.listUserOptions(this.pool);
    return rows.map((r) => ({ value: r.id, label: `${r.displayName}（${r.username}）` }));
  }

  protected async departmentOptions(): Promise<OptionPair[]> {
    const rows = await repo.listDepartmentOptions(this.pool);
    return rows.map((r) => ({ value: r.id, label: `${r.code} · ${r.name}` }));
  }

  protected async ruleOptions(): Promise<OptionPair[]> {
    const rows = await repo.listActiveRules(this.pool);
    return rows.map((r) => ({ value: r.id, label: `${r.name}（${r.points} 分）` }));
  }

  protected async rewardOptions(): Promise<OptionPair[]> {
    const rows = await rRepo.listRewards(this.pool, { limit: 200, offset: 0 });
    return rows.rows.map((r) => ({ value: r.id, label: `${r.name}（${r.points_cost} 分）` }));
  }
}
