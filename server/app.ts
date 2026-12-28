import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { serializerCompiler, validatorCompiler, type ZodTypeProvider } from '@fastify/type-provider-zod';
import fastifyCookie from '@fastify/cookie';
import fastifyHelmet from '@fastify/helmet';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import fastifyView from '@fastify/view';
import fastifySwagger from '@fastify/swagger';
import fastifySwaggerUi from '@fastify/swagger-ui';
import { Eta } from 'eta';
import type { AppEnv } from './config/env.js';
import type { Logger } from './shared/logger.js';
import { pickLogMeta } from './shared/logger.js';
import { AppError, ERROR_CODES } from './shared/errors.js';
import { fail, type Envelope } from './shared/response.js';
import { DOCS_PATH, HEALTH_PATH, SSE_PATH } from './config/constants.js';
import { EventBus } from './kernel/event-bus.js';
import { registerHealthRoutes } from './modules/health/routes.js';
import { registerHomeRoutes } from './modules/home/routes.js';
import { registerEventsRoutes } from './modules/events/routes.js';
import { registerNotFoundHandler } from './shared/http.js';
import { assertDatabase } from './modules/health/service.js';
import type { AppInstance } from './shared/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
/**
 * 仓库根解析：
 * - 源码运行（server/app.ts）：__dirname = <root>/server → .. = 仓库根
 * - 构建产物（dist/server/app.js）：__dirname = <root>/dist/server → ../.. = 仓库根
 * 通过探测 dist 目录特征判断，避免两种运行方式路径错位。
 */
const isDistBuild = __dirname.replace(/\\/g, '/').includes('/dist/');
const ROOT = isDistBuild ? path.resolve(__dirname, '..', '..') : path.resolve(__dirname, '..');
export const PUBLIC_DIR = path.join(ROOT, 'public');
export const VIEWS_DIR = path.join(ROOT, isDistBuild ? 'dist/server/views' : 'server/views');

export type { AppInstance };

export interface BuildAppOptions {
  readonly env: AppEnv;
  readonly logger: Logger;
  /** DB 探测注入（测试可替换）；默认使用 app.pg 执行 SELECT 1。 */
  readonly dbProbe?: () => Promise<void>;
  readonly eventBus?: EventBus;
}

/**
 * 组装 Fastify 实例并注册模块（≤150 行）。
 * 启动/运行期不 import 迁移模块；数据库连接由调用方（server.ts）注入到 app.pg。
 */
export async function buildApp(opts: BuildAppOptions): Promise<AppInstance> {
  const { env, logger } = opts;
  const app = Fastify({
    loggerInstance: logger,
    trustProxy: env.APP_TRUST_PROXY,
    bodyLimit: 1024 * 1024,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  // 安全头：CSP 不含 unsafe-inline / unsafe-eval（见 s1-gates §3）
  await app.register(fastifyHelmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'"],
        fontSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: null,
      },
    },
    crossOriginEmbedderPolicy: false,
    // 不注入 upgrade-insecure-requests（纯内网 HTTP 本地开发；生产由 nginx 负责 HSTS/HTTPS）
    hsts: env.APP_ENV === 'production' ? { maxAge: 31536000, includeSubDomains: false } : false,
    xFrameOptions: { action: 'deny' },
    referrerPolicy: { policy: 'no-referrer' },
  });
  // 统一补充 Permissions-Policy（蓝图 §2.5）
  app.addHook('onSend', async (_req, reply) => {
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  });

  await app.register(fastifyCookie, { secret: env.APP_SESSION_SECRET });
  // 限流：Redis 不可用时进程内降级（S1 进程内存储；S2 接 Redis 适配器）
  await app.register(fastifyRateLimit, {
    global: true,
    max: env.RATE_LIMIT_MAX,
    timeWindow: env.RATE_LIMIT_WINDOW,
    allowList: (req) => req.url.startsWith('/public/') || req.url.startsWith('/healthz'),
    errorResponseBuilder: () => ({ success: false, error: { code: ERROR_CODES.RATE_LIMITED, message: '请求过于频繁，请稍后再试' } }),
  });

  await app.register(fastifyStatic, {
    root: PUBLIC_DIR,
    prefix: '/public/',
    decorateReply: true,
    cacheControl: true,
    maxAge: env.APP_ENV === 'production' ? '30d' : 0,
  });

  await app.register(fastifyView, {
    engine: { eta: new Eta() },
    root: VIEWS_DIR,
    viewExt: 'eta',
    production: env.APP_ENV === 'production',
  });

  const eventBus = opts.eventBus ?? new EventBus({ maxConnections: env.SSE_MAX_CONNECTIONS, logger });
  const instance = app as unknown as AppInstance;
  instance.decorate('eventBus', eventBus);
  instance.decorate('env', env);

  // 统一错误处理：AppError → 统一失败包；校验错误 → 400；未知错误不泄露堆栈
  instance.setErrorHandler((err, req, reply) => {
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

  // OpenAPI 3.1（内网可访问；S1 最小：/api/health、/api/v2/events）
  if (env.APP_DOCS_ENABLED) {
    await instance.register(fastifySwagger, {
      openapi: {
        openapi: '3.1.0',
        info: { title: 'MEDTECH OS v2 API', version: '0.1.0', description: 'S1 骨架契约（内网文档）' },
      },
    });
    await instance.register(fastifySwaggerUi, { routePrefix: DOCS_PATH.replace(/^\//, '') });
  }

  const dbProbe = opts.dbProbe ?? (async () => { await assertDatabase(instance.pg); });
  await registerHealthRoutes(instance, { dbProbe });
  await registerHomeRoutes(instance);
  await registerEventsRoutes(instance, { eventBus, env });
  return instance;
}

export type { Envelope };
export { HEALTH_PATH, SSE_PATH };
