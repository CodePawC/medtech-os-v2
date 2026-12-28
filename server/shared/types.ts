import type { FastifyBaseLogger, FastifyInstance, RawReplyDefaultExpression, RawRequestDefaultExpression, RawServerDefault } from 'fastify';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type pg from 'pg';
import type { AppEnv } from '../config/env.js';
import type { EventBus } from '../kernel/event-bus.js';

/** 统一 Fastify 实例类型：Zod 类型提供器 + pino 日志。 */
export type AppServer = FastifyInstance<
  RawServerDefault,
  RawRequestDefaultExpression,
  RawReplyDefaultExpression,
  FastifyBaseLogger,
  ZodTypeProvider
>;

/** 组装后的应用实例：附带 pg 连接池、事件总线与环境配置。 */
export interface AppInstance extends AppServer {
  pg: pg.Pool;
  eventBus: EventBus;
  env: AppEnv;
}
