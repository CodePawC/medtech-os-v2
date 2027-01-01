import Fastify from 'fastify';
import { serializerCompiler, validatorCompiler, type ZodTypeProvider } from '@fastify/type-provider-zod';
import fastifyCookie from '@fastify/cookie';
import type { AppEnv } from './config/env.js';
import type { Logger } from './shared/logger.js';
import type { Envelope } from './shared/response.js';
import { HEALTH_PATH, SSE_PATH } from './config/constants.js';
import { EventBus } from './kernel/event-bus.js';
import { registerHealthRoutes } from './modules/health/routes.js';
import { registerHomeRoutes } from './modules/home/routes.js';
import { registerEventsRoutes } from './modules/events/routes.js';
import { registerAuthRoutes } from './modules/auth/routes.js';
import { registerRbacRoutes } from './modules/auth/rbac.routes.js';
import { registerAuthPages } from './modules/auth/pages.js';
import { registerUsersPages } from './modules/auth/users-pages.js';
import { registerAuthGuard } from './modules/auth/guard.js';
import { registerNavLocals } from './shared/nav.js';
import { registerApprovalModule } from './modules/approvals/index.js';
import { registerMasterDataModule } from './modules/master-data/index.js';
import { registerEquipmentModule } from './modules/equipment/index.js';
import { registerNonMedicalEquipmentModule } from './modules/non-medical-equipment/index.js';
import { registerNoticesModule } from './modules/notices/index.js';
import { registerAttachmentsModule } from './modules/attachments/index.js';
import { registerPortalModule } from './modules/portal/index.js';
import { registerWorkordersModule } from './modules/workorders/index.js';
import { registerInspectionsModule } from './modules/inspections/index.js';
import { registerProjectsModule } from './modules/projects/index.js';
import { registerNegotiationModule } from './modules/negotiation/index.js';
import { registerFinanceModule } from './modules/finance/index.js';
import { registerIncentiveModule } from './modules/incentive/index.js';
import { registerLifecycleModule } from './modules/lifecycle/index.js';
import { registerTerminalsModule } from './modules/terminals/index.js';
import { registerFixedAssetsModule } from './modules/fixed-assets/index.js';
import { registerMultipart } from './modules/attachments/plugin.js';
import { configureStorageFromEnv, type ObjectStorageAdapter } from './adapters/minio/index.js';
import { AuthService } from './modules/auth/service.js';
import { RbacService } from './modules/auth/rbac.service.js';
import { assertDatabase } from './modules/health/service.js';
import type { AppInstance } from './shared/types.js';
import { PUBLIC_DIR, VIEWS_DIR } from './paths.js';
import { registerSecurity } from './security.js';
import { registerErrorHandlers } from './error-handler.js';
import { registerRateLimit } from './rate-limit.js';
import type { RedisAdapter } from './db/redis.js';
import { registerDocs, registerFormBodyParser, resolveRedis, registerStaticAndViews } from './app-plugins.js';

export { PUBLIC_DIR, VIEWS_DIR };
export type { AppInstance };

export interface BuildAppOptions {
  readonly env: AppEnv;
  readonly logger: Logger;
  /** DB 探测注入（测试可替换）；默认使用 app.pg 执行 SELECT 1。 */
  readonly dbProbe?: () => Promise<void>;
  readonly eventBus?: EventBus;
  /** 测试可注入认证服务（默认基于 opts.pool 创建真实 AuthService）。 */
  readonly authService?: AuthService;
  /** 测试可注入 RBAC 服务。 */
  readonly rbacService?: RbacService;
  /** 测试可注入 pg 池（默认使用 buildApp 后 decorate 的 app.pg）。 */
  readonly pool?: import('pg').Pool;
  /** 测试可注入 Redis 适配器；默认按 env.REDIS_URL 创建（未配置则 null，全部走进程内降级）。 */
  readonly redis?: RedisAdapter | null;
  /** 测试/装配可注入附件存储适配器；默认按 env.MINIO_* 装配（未配置时附件接口 503 STORAGE_UNAVAILABLE）。 */
  readonly storage?: ObjectStorageAdapter;
}

/**
 * 组装 Fastify 实例并注册模块（≤150 行，蓝图 §2.2）。
 * 启动/运行期不 import 迁移模块；数据库连接由调用方（server.ts）注入到 app.pg。
 * Redis：REDIS_URL 已配置时懒连接（不阻塞启动），不可用时限流/登录锁定自动降级进程内。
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
  const instance = app as unknown as AppInstance;
  await registerSecurity(instance, env);

  await app.register(fastifyCookie, { secret: env.APP_SESSION_SECRET });
  const storage = opts.storage ?? configureStorageFromEnv(env);
  await registerMultipart(instance);
  registerFormBodyParser(instance);

  const redis = resolveRedis(instance, env, opts.redis);
  await registerRateLimit(instance, env, redis);
  await registerStaticAndViews(instance, env);

  const eventBus = opts.eventBus ?? new EventBus({ maxConnections: env.SSE_MAX_CONNECTIONS, logger });
  instance.decorate('eventBus', eventBus);
  instance.decorate('env', env);
  registerErrorHandlers(instance);

  if (env.APP_DOCS_ENABLED) await registerDocs(instance);

  // S2：认证/RBAC 服务（pg 在 buildApp 返回后由 server.ts decorate；服务持有 Pool 引用）
  const authService = opts.authService ?? new AuthService({ pool: opts.pool as import('pg').Pool, env, redis });
  const rbacService = opts.rbacService ?? new RbacService({ pool: opts.pool as import('pg').Pool });
  registerAuthGuard(instance, { getAuthService: () => authService });
  registerNavLocals(instance);
  const dbProbe = opts.dbProbe ?? (async () => { await assertDatabase(instance.pg); });
  await registerHealthRoutes(instance, { dbProbe });
  await registerEventsRoutes(instance, { eventBus, env });
  await registerAuthRoutes(instance, { authService, env });
  await registerRbacRoutes(instance, { rbacService });
  await registerUsersPages(instance, { rbacService, env });
  await registerAuthPages(instance, { authService });
  const approvalService = await registerApprovalModule(instance, { pool: opts.pool, eventBus });
  await registerMasterDataModule(instance, { pool: opts.pool, eventBus });
  await registerEquipmentModule(instance, { pool: opts.pool, eventBus });
  await registerNonMedicalEquipmentModule(instance, { pool: opts.pool, eventBus });
  const noticesService = await registerNoticesModule(instance, { pool: opts.pool, eventBus });
  const workordersService = await registerWorkordersModule(instance, { pool: opts.pool, eventBus });
  await registerInspectionsModule(instance, { pool: opts.pool, eventBus });
  await registerProjectsModule(instance, { pool: opts.pool, eventBus });
  await registerFinanceModule(instance, { pool: opts.pool, eventBus });
  await registerLifecycleModule(instance, { pool: opts.pool, eventBus });
  await registerTerminalsModule(instance, { pool: opts.pool, eventBus });
  await registerFixedAssetsModule(instance, { pool: opts.pool, eventBus });
  await registerAttachmentsModule(instance, { pool: opts.pool, eventBus, storage });
  await registerNegotiationModule(instance, { pool: opts.pool, eventBus });
  await registerPortalModule(instance, { pool: opts.pool, eventBus });
  await registerIncentiveModule(instance, { pool: opts.pool, eventBus });
  await registerHomeRoutes(instance, { approvalService, noticesService, workordersService });
  return instance;
}

export { HEALTH_PATH, SSE_PATH, type Envelope };
