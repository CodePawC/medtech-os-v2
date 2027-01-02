/**
 * app.ts 装配 helper（抽离插件注册逻辑，保持 server/app.ts ≤150 行，为 S5 并行模块腾出行数余量）：
 * - OpenAPI 文档（fastifySwagger + Swagger UI）
 * - SSR 表单 application/x-www-form-urlencoded 解析
 * - Redis 适配器生命周期（懒连接 + onClose 关闭；仅未注入时接管）
 * - 静态资源与 Eta 视图注册
 * 仅做插件注册，不改变 app.ts 中调用顺序与行为。
 */
import fastifyStatic from '@fastify/static';
import fastifyView from '@fastify/view';
import fastifySwagger from '@fastify/swagger';
import fastifySwaggerUi from '@fastify/swagger-ui';
import { Eta } from 'eta';
import type { AppEnv } from './config/env.js';
import { DOCS_PATH } from './config/constants.js';
import type { AppInstance } from './shared/types.js';
import { PUBLIC_DIR, VIEWS_DIR } from './paths.js';
import { createRedisAdapter, closeRedisAdapter, type RedisAdapter } from './db/redis.js';

/** OpenAPI 3.1（内网可访问；S2：auth/RBAC/audit 契约 + 权限矩阵基线）。 */
export async function registerDocs(app: AppInstance): Promise<void> {
  await app.register(fastifySwagger, {
    openapi: {
      openapi: '3.1.0',
      info: { title: 'MEDTECH OS v2 API', version: '0.21.0', description: 'S2 auth/RBAC/audit + S2-b approvals + S3-a master-data/equipment + S3-b workorders + S3-d notices + S3-e attachments + S5-a inspections + S5-a lifecycle（维保/强检/计量/报废/应急调配/备件库存） + S5-b projects/key-projects/tenders + S5-b finance（合同/发票/预算/固定资产/折旧） + S5-c negotiation + S5 P1 portal + S5 P1 repair-incentive（积分规则/账户/榜单/兑换） + 0016 asset ledgers（医械/非医/终端/固定资产台账） + 终端台账（电脑/PDA 终端设备/验收入库批次/变动单/盘点单/批量入库/列表合计/CSV 导出） + 非医设备台账（设备/入库批次/变动单/盘点/批量入库/列表合计/CSV 导出） + 医械入库批次 + P5 固定资产台账（卡片/履历/变动单/盘点/导入批次/对账） + 医械 CSV 导出/二维码标牌 + P7-D 固定资产台账增强（拆分/合并分摊原值守恒、导入仅按卡片号合并、批量折旧、列表汇总条） 契约（内网文档）' },
    },
  });
  await app.register(fastifySwaggerUi, { routePrefix: DOCS_PATH.replace(/^\//, '') });
}

/** SSR 表单（application/x-www-form-urlencoded）：解析为扁平键值对象，未知字段由 zod .strict() 拒绝。 */
export function registerFormBodyParser(app: AppInstance): void {
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => {
    try {
      done(null, Object.fromEntries(new URLSearchParams(body as string)));
    } catch (err) {
      done(err as Error, undefined);
    }
  });
}

/**
 * Redis 适配器解析：测试注入优先（注入时不由 app 关闭）；未注入时按 env.REDIS_URL 懒连接并在 onClose 关闭。
 * REDIS_URL 未配置则返回 null，限流/登录锁定全部走进程内降级。
 */
export function resolveRedis(app: AppInstance, env: AppEnv, injected: RedisAdapter | null | undefined): RedisAdapter | null {
  const redis = injected !== undefined ? injected : createRedisAdapter(env.REDIS_URL);
  if (injected === undefined && redis) {
    app.addHook('onClose', async () => {
      await closeRedisAdapter(redis);
    });
  }
  return redis;
}

/** 静态资源（/public/，生产 30d 缓存）与 Eta 视图引擎。 */
export async function registerStaticAndViews(app: AppInstance, env: AppEnv): Promise<void> {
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
}
