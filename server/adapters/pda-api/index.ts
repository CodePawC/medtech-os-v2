/** PDA API 兼容适配器公开入口（S1 占位）：24 个 /api/... 接口兼容层，S3 起逐步接入。 */

export interface PdaApiAdapter {
  readonly configured: boolean;
  readonly compatibilityRoutes: readonly string[];
}

export const pdaApiAdapter: PdaApiAdapter = {
  configured: false,
  compatibilityRoutes: ['/api/auth/login', '/api/equipment', '/api/work-orders', '/api/approvals'],
};
