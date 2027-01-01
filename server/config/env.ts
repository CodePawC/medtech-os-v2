import { z } from 'zod';

const booleanString = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

/**
 * 环境变量 schema：所有变量在此集中声明、带默认值与校验。
 * 真实密钥只存在于运行环境 / 未入库的 .env，日志与错误信息不输出变量值。
 */
export const envSchema = z
  .object({
    APP_ENV: z.enum(['development', 'test', 'production']).default('development'),
    APP_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    APP_HOST: z.string().min(1).default('0.0.0.0'),
    APP_BASE_URL: z.string().url().default('http://localhost:3000'),
    APP_SESSION_SECRET: z.string().min(16).default('dev-only-session-secret-change-me'),
    APP_TRUST_PROXY: booleanString.default(false),
    APP_LOG_PRETTY: booleanString.default(false),
    APP_DOCS_ENABLED: booleanString.default(true),

    DATABASE_URL: z.string().min(1),
    DATABASE_URL_OWNER: z.string().min(1).optional(),
    PG_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
    PG_CONNECTION_TIMEOUT_MS: z.coerce.number().int().min(100).max(60000).default(5000),
    PG_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(100).max(60000).default(10000),
    PG_IDLE_IN_TX_TIMEOUT_MS: z.coerce.number().int().min(100).max(600000).default(30000),
    PG_LOCK_TIMEOUT_MS: z.coerce.number().int().min(100).max(60000).default(3000),

    AUTH_LOCKOUT_MAX_FAILURES: z.coerce.number().int().min(1).max(50).default(5),
    AUTH_LOCKOUT_IP_MAX_FAILURES: z.coerce.number().int().min(1).max(1000).default(20),
    AUTH_LOCKOUT_MS: z.coerce.number().int().min(1000).max(86400000).default(900000),
    AUTH_LOCKOUT_WINDOW_MS: z.coerce.number().int().min(1000).max(86400000).default(900000),
    AUTH_SESSION_TTL_MS: z.coerce.number().int().min(60000).max(30 * 86400000).default(8 * 60 * 60 * 1000),

    REDIS_URL: z.string().optional(),
    // 仅本地/开发 compose 拼接默认 REDIS_URL 使用（带密码连接串）；应用运行期不直接读取（passthrough 允许存在）。
    REDIS_PASSWORD: z.string().optional(),
    RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(600),
    RATE_LIMIT_WINDOW: z.string().default('1 minute'),
    /** 登录接口（POST /api/v2/auth/login 与 POST /login）per-route 限流：默认 10 次/分钟（与全局 600 独立）。 */
    AUTH_LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(100000).default(10),
    AUTH_LOGIN_RATE_LIMIT_WINDOW: z.string().default('1 minute'),

    SSE_HEARTBEAT_MS: z.coerce.number().int().min(1000).max(60000).default(15000),
    SSE_MAX_CONNECTIONS: z.coerce.number().int().min(1).max(10000).default(400),
    OUTBOX_POLL_MS: z.coerce.number().int().min(100).max(60000).default(2000),
    OUTBOX_BATCH_SIZE: z.coerce.number().int().min(1).max(500).default(50),
    OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(100).default(5),
    OUTBOX_LOCK_KEY: z.coerce.number().int().min(1).default(7421001),
    OUTBOX_WORKER_ENABLED: booleanString.default(true),

    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    SHUTDOWN_GRACE_MS: z.coerce.number().int().min(100).max(60000).default(10000),

    // ---- MinIO / 对象存储（S3-e 附件适配器；未配置时附件写/下载明确 503 STORAGE_UNAVAILABLE）----
    MINIO_ENDPOINT: z.string().trim().min(1).optional(),
    MINIO_PORT: z.coerce.number().int().min(1).max(65535).default(9000),
    MINIO_USE_SSL: booleanString.default(false),
    MINIO_ACCESS_KEY: z.string().min(1).optional(),
    MINIO_SECRET_KEY: z.string().min(1).optional(),
    MINIO_BUCKET: z.string().trim().min(1).default('medtech-v2'),
    MINIO_REGION: z.string().trim().min(1).default('us-east-1'),
    MINIO_PRESIGN_EXPIRES_SECONDS: z.coerce.number().int().min(30).max(604800).default(300),

    // ---- LiveKit（S5-c 阳光议价音视频适配器；未配置时 configured=false，议价降级“仅信令议价”）----
    LIVEKIT_URL: z.string().trim().min(1).optional(),
    LIVEKIT_API_KEY: z.string().trim().min(1).optional(),
    LIVEKIT_API_SECRET: z.string().min(1).optional(),
    LIVEKIT_WEBHOOK_SECRET: z.string().min(1).optional(),
    LIVEKIT_EGRESS_ENABLED: booleanString.default(false),
    LIVEKIT_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(3600),
  })
  .passthrough();

export type AppEnv = z.infer<typeof envSchema>;
export type AppEnvInput = Record<string, string | undefined>;

export class ConfigError extends Error {
  readonly issues: Array<{ path: string; message: string }>;
  constructor(issues: Array<{ path: string; message: string }>) {
    super(`环境变量校验失败：${issues.map((i) => `${i.path} (${i.message})`).join('; ')}`);
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

/**
 * 解析环境变量。未知变量允许存在（passthrough，例如 PATH），但业务读取只经 AppEnv。
 * 错误信息只包含变量名与规则，不包含变量值，避免密钥进日志。
 */
export function loadEnv(source: AppEnvInput = process.env): AppEnv {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    throw new ConfigError(issues);
  }
  return result.data;
}

/** 从 URL 中解析出角色名（仅用于启动日志诊断，不含密码）。 */
export function dbRoleOf(url: string): string {
  try {
    return decodeURIComponent(new URL(url).username) || '(none)';
  } catch {
    return '(unparseable)';
  }
}

/** 将 PG 超时毫秒转为 ALTER ROLE / SET 使用的字符串（如 10000 -> '10s'）。 */
export function msToPgDuration(ms: number): string {
  return `${Math.round(ms / 1000)}s`;
}
