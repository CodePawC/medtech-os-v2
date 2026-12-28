import Fastify from 'fastify';
import { serializerCompiler, validatorCompiler, type ZodTypeProvider } from '@fastify/type-provider-zod';
import fastifyCookie from '@fastify/cookie';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import fastifyView from '@fastify/view';
import fastifySwagger from '@fastify/swagger';
import fastifySwaggerUi from '@fastify/swagger-ui';
import { Eta } from 'eta';
import type { AppEnv } from './config/env.js';
import type { Logger } from './shared/logger.js';
import { ERROR_CODES } from './shared/errors.js';
import type { Envelope } from './shared/response.js';
import { DOCS_PATH, HEALTH_PATH, SSE_PATH } from './config/constants.js';
import { EventBus } from './kernel/event-bus.js';
import { registerHealthRoutes } from './modules/health/routes.js';
import { registerHomeRoutes } from './modules/home/routes.js';
import { registerEventsRoutes } from './modules/events/routes.js';
import { assertDatabase } from './modules/health/service.js';
import type { AppInstance } from './shared/types.js';
import { PUBLIC_DIR, VIEWS_DIR } from './paths.js';
import { registerSecurity } from './security.js';
import { registerErrorHandlers } from './error-handler.js';

export { PUBLIC_DIR, VIEWS_DIR };
export type { AppInstance };

export interface BuildAppOptions {
  readonly env: AppEnv;
  readonly logger: Logger;
  /** DB 探测注入（测试可替换）；默认使用 app.pg 执行 SELECT 1。 */
  readonly dbProbe?: () => Promise<void>;
  readonly eventBus?: EventBus;
}

/** 限流：Redis 不可用时进程内降级（S1 进程内存储；S2 接 Redis 适配器）。 */
async function registerRateLimit(app: AppInstance, env: AppEnv): Promise<void> {
  await app.register(fastifyRateLimit, {
    global: true,
    max: env.RATE_LIMIT_MAX,
    timeWindow: env.RATE_LIMIT_WINDOW,
    allowList: (req) => req.url.startsWith('/public/') || req.url.startsWith('/healthz'),
    errorResponseBuilder: () => ({ success: false, error: { code: ERROR_CODES.RATE_LIMITED, message: '请求过于频繁，请稍后再试' } }),
  });
}

/** OpenAPI 3.1（内网可访问；S1 最小：/api/health、/api/v2/events）。 */
async function registerDocs(app: AppInstance): Promise<void> {
  await app.register(fastifySwagger, {
    openapi: {
      openapi: '3.1.0',
      info: { title: 'MEDTECH OS v2 API', version: '0.1.0', description: 'S1 骨架契约（内网文档）' },
    },
  });
  await app.register(fastifySwaggerUi, { routePrefix: DOCS_PATH.replace(/^\//, '') });
}

/**
 * 组装 Fastify 实例并注册模块（≤150 行，蓝图 §2.2）。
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
  await registerSecurity(app as unknown as AppInstance, env);

  await app.register(fastifyCookie, { secret: env.APP_SESSION_SECRET });
  await registerRateLimit(app as unknown as AppInstance, env);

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
  registerErrorHandlers(instance);

  if (env.APP_DOCS_ENABLED) await registerDocs(instance);

  const dbProbe = opts.dbProbe ?? (async () => { await assertDatabase(instance.pg); });
  await registerHealthRoutes(instance, { dbProbe });
  await registerHomeRoutes(instance);
  await registerEventsRoutes(instance, { eventBus, env });
  return instance;
}

export type { Envelope };
export { HEALTH_PATH, SSE_PATH };
