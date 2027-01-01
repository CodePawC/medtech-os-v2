/**
 * non-medical-equipment SSR 页面服务基类（从 service.ts 拆出，保持单文件 ≤400 行）：
 * 构造依赖、写权限判断、公共错误构造、下拉选项加载。
 */
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { hasPermission, PERMISSIONS } from '../../shared/rbac.js';
import type { NonMedicalEquipmentService } from './service.js';
import type { NmeOptionsInput } from './page-model.js';

export function badRequest(message: string): AppError {
  return new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, message);
}

export function readonlyError(message: string): AppError {
  return new AppError(ERROR_CODES.LEDGER_INVALID_STATE, HTTP_STATUS.unprocessable, message);
}

export class NmePageCore {
  constructor(protected readonly svc: NonMedicalEquipmentService) {}

  protected canWrite(principal: RequestPrincipal): boolean {
    return hasPermission(principal, PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE);
  }

  protected async options(): Promise<NmeOptionsInput> {
    return this.svc.options();
  }
}
