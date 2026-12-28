import { pino, type Logger } from 'pino';
import type { AppEnv } from '../config/env.js';

/**
 * 日志脱敏：
 * 1) redact 路径列表覆盖常见敏感键（密码、令牌、Cookie、Authorization、密钥、证件号、手机号等）；
 * 2) 业务日志只记录白名单元数据（见 LOG_META_ALLOWLIST），原始 body/query 不入日志。
 */
export const REDACT_PATHS: string[] = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  '*.password',
  '*.passwordHash',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.secret',
  '*.apiKey',
  '*.apiSecret',
  '*.authorization',
  '*.cookie',
  '*.sessionSecret',
  '*.idCard',
  '*.phone',
  '*.mobile',
  '*.databaseUrl',
  '*.connectionString',
  'password',
  'token',
  'secret',
  'authorization',
  'cookie',
];

/** 允许出现在结构化业务日志中的元数据键白名单。 */
export const LOG_META_ALLOWLIST = [
  'requestId',
  'method',
  'url',
  'route',
  'statusCode',
  'responseTime',
  'userId',
  'role',
  'entity',
  'entityId',
  'action',
  'version',
  'command',
  'idempotencyKeyHash',
  'outboxEventId',
  'attempts',
  'durationMs',
  'code',
  'workerId',
] as const;
export type LogMetaKey = (typeof LOG_META_ALLOWLIST)[number];

const ALLOW = new Set<string>(LOG_META_ALLOWLIST);

/** 只保留白名单键；其余键丢弃，防止调用方误传敏感字段。 */
export function pickLogMeta(meta: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(meta)) {
    if (ALLOW.has(key)) out[key] = meta[key];
  }
  return out;
}

export interface LoggerOptions {
  level?: AppEnv['LOG_LEVEL'];
  pretty?: boolean;
  name?: string;
}

export function createLogger(opts: LoggerOptions = {}): Logger {
  const level = opts.level ?? 'info';
  const base = { name: opts.name ?? 'medtech-os-v2' };
  const redact = { paths: REDACT_PATHS, censor: '[REDACTED]' };
  if (opts.pretty) {
    return pino({ level, base, redact, transport: { target: 'pino-pretty', options: { translateTime: 'SYS:standard' } } });
  }
  return pino({ level, base, redact, timestamp: pino.stdTimeFunctions.isoTime });
}

export function loggerFromEnv(env: AppEnv): Logger {
  return createLogger({ level: env.LOG_LEVEL, pretty: env.APP_LOG_PRETTY });
}

export type { Logger };
