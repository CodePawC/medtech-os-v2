/**
 * fixed-assets SSR 页面依赖约定：页面服务 + 可选环境信息（env 默认取 app.env）。
 */
import type { AppEnv } from '../../config/env.js';
import type { FixedAssetsPageService } from './page-service.js';

export interface FixedAssetsPagesDeps {
  readonly pagesService: FixedAssetsPageService;
  readonly env?: Pick<AppEnv, 'APP_ENV'>;
}
