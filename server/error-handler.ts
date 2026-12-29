import { AppError, ERROR_CODES } from './shared/errors.js';
import { fail } from './shared/response.js';
import { pickLogMeta } from './shared/logger.js';
import { registerNotFoundHandler } from './shared/http.js';
import type { AppInstance } from './shared/types.js';

/** 统一错误处理：AppError → 统一失败包；校验错误 → 400；未知错误不泄露堆栈（蓝图 §2.4）。 */
export function registerErrorHandlers(instance: AppInstance): void {
  instance.setErrorHandler((err, req, reply) => {
    // 错误响应一律禁止缓存（含 SSR 400/401/403/422 守卫/校验错误）。
    reply.header('Cache-Control', 'no-store');
    if (err instanceof AppError) {
      return reply.status(err.status).send(fail(err.toBody()));
    }
    const e = err as { validation?: unknown; statusCode?: number; code?: string; message?: string };
    if (e.validation) {
      return reply.status(400).send(fail({ code: ERROR_CODES.VALIDATION_ERROR, message: '请求参数校验失败', details: e.validation }));
    }
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) {
      return reply.status(e.statusCode).send(fail({ code: e.code ?? ERROR_CODES.VALIDATION_ERROR, message: e.message ?? '请求错误' }));
    }
    req.log.error(pickLogMeta({ method: req.method, url: req.url, code: e.code }), `unhandled error: ${e.message ?? 'unknown'}`);
    return reply.status(500).send(fail({ code: ERROR_CODES.INTERNAL_ERROR, message: '服务器内部错误' }));
  });
  instance.setNotFoundHandler(registerNotFoundHandler);
}
