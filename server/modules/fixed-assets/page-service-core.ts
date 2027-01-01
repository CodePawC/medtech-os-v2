/**
 * fixed-assets SSR 页面服务基类（从 page-service.ts 拆出，保持单文件 ≤400 行）：
 * 构造依赖、写权限判断、关联下拉数据加载（资产/设备）与公共错误构造。
 */
import type pg from 'pg';
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { hasPermission, PERMISSIONS } from '../../shared/rbac.js';
import * as optRepo from './repository-cards-options.js';
import type { FixedAssetsService } from './service.js';
import type { OptionPair } from './page-model-forms.js';

export function badRequest(message: string): AppError {
  return new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, message);
}

export function readonlyError(message: string): AppError {
  return new AppError(ERROR_CODES.STATE_INVALID_TRANSITION, HTTP_STATUS.unprocessable, message);
}

export class FixedAssetsPageCore {
  constructor(
    protected readonly svc: FixedAssetsService,
    protected readonly pool: pg.Pool,
  ) {}

  protected canWriteFixedAssets(principal: RequestPrincipal): boolean {
    return hasPermission(principal, PERMISSIONS.FIXED_ASSET_WRITE);
  }

  /** 未处置固定资产选项（变更申请/目标资产/筛选）。 */
  protected async assetOptions(): Promise<OptionPair[]> {
    const rows = await optRepo.listAssetOptions(this.pool);
    return rows.map((r) => ({ value: r.id, label: `${r.cardNo} · ${r.name}` }));
  }

  protected async allAssetOptions(): Promise<OptionPair[]> {
    const rows = await optRepo.listAllAssetOptions(this.pool);
    return rows.map((r) => ({ value: r.id, label: `${r.cardNo} · ${r.name}` }));
  }

  protected async equipmentOptions(): Promise<OptionPair[]> {
    const rows = await optRepo.listEquipmentOptions(this.pool);
    return rows.map((r) => ({ value: r.id, label: `${r.code} · ${r.name}` }));
  }
}
