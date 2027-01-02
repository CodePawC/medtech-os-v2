import { HTTP_STATUS } from '../config/constants.js';

/** 全局错误码登记（每个模块的 schema.ts 需在此风格下集中声明；全局唯一）。 */
export const ERROR_CODES = {
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  NOT_FOUND: 'NOT_FOUND',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  CONFLICT: 'CONFLICT',
  VERSION_CONFLICT: 'VERSION_CONFLICT',
  IDEMPOTENCY_MISMATCH: 'IDEMPOTENCY_MISMATCH',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
  DB_UNAVAILABLE: 'DB_UNAVAILABLE',
  STATE_INVALID_TRANSITION: 'STATE_INVALID_TRANSITION',
  STATE_FORBIDDEN_ROLE: 'STATE_FORBIDDEN_ROLE',
  STATE_GUARD_FAILED: 'STATE_GUARD_FAILED',
  // S2-b approvals 模块错误码
  APPROVAL_NOT_FOUND: 'APPROVAL_NOT_FOUND',
  // S3-a master-data / equipment 模块错误码
  MASTER_RECORD_NOT_FOUND: 'MASTER_RECORD_NOT_FOUND',
  EQUIPMENT_NOT_FOUND: 'EQUIPMENT_NOT_FOUND',
  /** @deprecated 0016 起 equipment 表不再有 asset_kind 只读视图；错误码保留以兼容旧契约。 */
  EQUIPMENT_READONLY_ASSET: 'EQUIPMENT_READONLY_ASSET',
  // S3-d notices 模块错误码
  NOTICE_NOT_FOUND: 'NOTICE_NOT_FOUND',
  // S5 P1 portal 模块错误码
  PORTAL_NOT_FOUND: 'PORTAL_NOT_FOUND',
  PORTAL_SUPPLIER_UNBOUND: 'PORTAL_SUPPLIER_UNBOUND',
  PORTAL_DUPLICATE: 'PORTAL_DUPLICATE',
  PORTAL_SUPPLIER_SUSPENDED: 'PORTAL_SUPPLIER_SUSPENDED',
  // S3-e attachments 模块错误码
  ATTACHMENT_NOT_FOUND: 'ATTACHMENT_NOT_FOUND',
  ATTACHMENT_TOO_LARGE: 'ATTACHMENT_TOO_LARGE',
  ATTACHMENT_TYPE_NOT_ALLOWED: 'ATTACHMENT_TYPE_NOT_ALLOWED',
  STORAGE_UNAVAILABLE: 'STORAGE_UNAVAILABLE',
  // S5-c negotiation 模块错误码
  NEGOTIATION_NOT_FOUND: 'NEGOTIATION_NOT_FOUND',
  NEGOTIATION_QUOTE_NOT_FOUND: 'NEGOTIATION_QUOTE_NOT_FOUND',
  ARCHIVED_READONLY: 'ARCHIVED_READONLY',
  LIVEKIT_NOT_CONFIGURED: 'LIVEKIT_NOT_CONFIGURED',
  RECORDING_UNAVAILABLE: 'RECORDING_UNAVAILABLE',
  // S3-b workorders 模块错误码
  WORKORDER_NOT_FOUND: 'WORKORDER_NOT_FOUND',
  // S5-a inspections 模块错误码
  INSPECTION_TASK_NOT_FOUND: 'INSPECTION_TASK_NOT_FOUND',
  INSPECTION_PLAN_NOT_FOUND: 'INSPECTION_PLAN_NOT_FOUND',
  INSPECTION_RISK_NOT_FOUND: 'INSPECTION_RISK_NOT_FOUND',
  // S5-a lifecycle 模块错误码
  LIFECYCLE_RECORD_NOT_FOUND: 'LIFECYCLE_RECORD_NOT_FOUND',
  LIFECYCLE_STOCK_INSUFFICIENT: 'LIFECYCLE_STOCK_INSUFFICIENT',
  // S5-b projects 模块错误码
  PROJECT_NOT_FOUND: 'PROJECT_NOT_FOUND',
  PROJECT_MILESTONE_NOT_FOUND: 'PROJECT_MILESTONE_NOT_FOUND',
  TENDER_NOT_FOUND: 'TENDER_NOT_FOUND',
  TENDER_BIDDER_NOT_FOUND: 'TENDER_BIDDER_NOT_FOUND',
  // S5-b finance 模块错误码
  FINANCE_CONTRACT_NOT_FOUND: 'FINANCE_CONTRACT_NOT_FOUND',
  FINANCE_CONTRACT_CHANGE_NOT_FOUND: 'FINANCE_CONTRACT_CHANGE_NOT_FOUND',
  FINANCE_INVOICE_NOT_FOUND: 'FINANCE_INVOICE_NOT_FOUND',
  FINANCE_BUDGET_NOT_FOUND: 'FINANCE_BUDGET_NOT_FOUND',
  FINANCE_ASSET_NOT_FOUND: 'FINANCE_ASSET_NOT_FOUND',
  FINANCE_DEPRECIATION_NOT_FOUND: 'FINANCE_DEPRECIATION_NOT_FOUND',
  // S5 P1 repair-incentive 模块错误码
  INCENTIVE_NOT_FOUND: 'INCENTIVE_NOT_FOUND',
  INCENTIVE_RULE_NOT_FOUND: 'INCENTIVE_RULE_NOT_FOUND',
  INCENTIVE_REWARD_NOT_FOUND: 'INCENTIVE_REWARD_NOT_FOUND',
  INCENTIVE_REDEMPTION_NOT_FOUND: 'INCENTIVE_REDEMPTION_NOT_FOUND',
  INCENTIVE_INSUFFICIENT_POINTS: 'INCENTIVE_INSUFFICIENT_POINTS',
  INCENTIVE_OUT_OF_STOCK: 'INCENTIVE_OUT_OF_STOCK',
  INCENTIVE_DUPLICATE: 'INCENTIVE_DUPLICATE',
  // 0016 asset ledgers（四类台账独立建表）错误码
  LEDGER_INVALID_STATE: 'LEDGER_INVALID_STATE',
  MEDICAL_EQUIPMENT_BATCH_NOT_FOUND: 'MEDICAL_EQUIPMENT_BATCH_NOT_FOUND',
  NON_MEDICAL_EQUIPMENT_NOT_FOUND: 'NON_MEDICAL_EQUIPMENT_NOT_FOUND',
  NON_MEDICAL_EQUIPMENT_CHANGE_NOT_FOUND: 'NON_MEDICAL_EQUIPMENT_CHANGE_NOT_FOUND',
  NON_MEDICAL_EQUIPMENT_INVENTORY_NOT_FOUND: 'NON_MEDICAL_EQUIPMENT_INVENTORY_NOT_FOUND',
  NON_MEDICAL_EQUIPMENT_BATCH_NOT_FOUND: 'NON_MEDICAL_EQUIPMENT_BATCH_NOT_FOUND',
  TERMINAL_NOT_FOUND: 'TERMINAL_NOT_FOUND',
  TERMINAL_CHANGE_NOT_FOUND: 'TERMINAL_CHANGE_NOT_FOUND',
  TERMINAL_INVENTORY_NOT_FOUND: 'TERMINAL_INVENTORY_NOT_FOUND',
  TERMINAL_BATCH_NOT_FOUND: 'TERMINAL_BATCH_NOT_FOUND',
  FIXED_ASSET_CHANGE_NOT_FOUND: 'FIXED_ASSET_CHANGE_NOT_FOUND',
  FIXED_ASSET_INVENTORY_NOT_FOUND: 'FIXED_ASSET_INVENTORY_NOT_FOUND',
  FIXED_ASSET_IMPORT_BATCH_NOT_FOUND: 'FIXED_ASSET_IMPORT_BATCH_NOT_FOUND',
  FIXED_ASSET_RECONCILIATION_NOT_FOUND: 'FIXED_ASSET_RECONCILIATION_NOT_FOUND',
  // P8-1 shared ledger（台账公共层：表格/批量/导出）错误码
  LEDGER_BATCH_EMPTY: 'LEDGER_BATCH_EMPTY',
  LEDGER_BATCH_LIMIT: 'LEDGER_BATCH_LIMIT',
  LEDGER_BATCH_PARTIAL: 'LEDGER_BATCH_PARTIAL',
  // S2 auth 模块错误码（与 server/modules/auth/schema.ts 的 AUTH_ERROR_CODES 保持一致，全局唯一）
  AUTH_INVALID_CREDENTIALS: 'AUTH_INVALID_CREDENTIALS',
  AUTH_ACCOUNT_LOCKED: 'AUTH_ACCOUNT_LOCKED',
  AUTH_ACCOUNT_DISABLED: 'AUTH_ACCOUNT_DISABLED',
  AUTH_SESSION_INVALID: 'AUTH_SESSION_INVALID',
  AUTH_PASSWORD_CHANGE_REQUIRED: 'AUTH_PASSWORD_CHANGE_REQUIRED',
  AUTH_WEAK_PASSWORD: 'AUTH_WEAK_PASSWORD',
  AUTH_PASSWORD_REUSE: 'AUTH_PASSWORD_REUSE',
  AUTH_CSRF_FAILED: 'AUTH_CSRF_FAILED',
  AUTH_SESSION_NOT_FOUND: 'AUTH_SESSION_NOT_FOUND',
  AUTH_USER_NOT_FOUND: 'AUTH_USER_NOT_FOUND',
  AUTH_ROLE_NOT_FOUND: 'AUTH_ROLE_NOT_FOUND',
  AUTH_PERMISSION_NOT_FOUND: 'AUTH_PERMISSION_NOT_FOUND',
} as const;
export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export interface ErrorBody {
  code: string;
  message: string;
  details?: unknown;
}

/** 统一业务错误：携带 HTTP 状态与稳定错误码；不泄露堆栈。 */
export class AppError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;
  readonly expose = true;

  constructor(code: string, status: number, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    if (details !== undefined) this.details = details;
  }

  toBody(): ErrorBody {
    return this.details === undefined
      ? { code: this.code, message: this.message }
      : { code: this.code, message: this.message, details: this.details };
  }
}

export const badRequest = (code: string, message: string, details?: unknown): AppError =>
  new AppError(code, HTTP_STATUS.badRequest, message, details);
export const unauthorized = (message = '未登录或会话已失效'): AppError =>
  new AppError(ERROR_CODES.UNAUTHORIZED, HTTP_STATUS.unauthorized, message);
export const forbidden = (message = '无权限执行此操作', details?: unknown): AppError =>
  new AppError(ERROR_CODES.FORBIDDEN, HTTP_STATUS.forbidden, message, details);
export const notFound = (message = '资源不存在'): AppError =>
  new AppError(ERROR_CODES.NOT_FOUND, HTTP_STATUS.notFound, message);
export function conflict(code: string, message: string, details?: unknown): AppError {
  return new AppError(code, HTTP_STATUS.conflict, message, details);
}
export function unprocessable(code: string, message: string, details?: unknown): AppError {
  return new AppError(code, HTTP_STATUS.unprocessable, message, details);
}
export const internal = (message = '服务器内部错误'): AppError =>
  new AppError(ERROR_CODES.INTERNAL_ERROR, HTTP_STATUS.internal, message);
export function payloadTooLarge(code: string, message: string, details?: unknown): AppError {
  return new AppError(code, HTTP_STATUS.payloadTooLarge, message, details);
}
export function unsupportedMediaType(code: string, message: string, details?: unknown): AppError {
  return new AppError(code, HTTP_STATUS.unsupportedMediaType, message, details);
}
export function serviceUnavailable(
  code: string = ERROR_CODES.SERVICE_UNAVAILABLE,
  message = '服务暂不可用',
  details?: unknown,
): AppError {
  return new AppError(code, HTTP_STATUS.serviceUnavailable, message, details);
}

/** 判断是否为 pg 的唯一约束冲突（SQLSTATE 23505）。 */
export function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505';
}

/** 判断是否为 pg 的序列化/死锁冲突（可重试）。 */
export function isRetryablePgError(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return code === '40001' || code === '40P01';
}
