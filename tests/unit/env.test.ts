import { describe, it, expect } from 'vitest';
import { loadEnv, envSchema, ConfigError, dbRoleOf, msToPgDuration } from '../../server/config/env.js';

const minimal = { DATABASE_URL: 'postgres://medtech_v2_app:secret@localhost:5432/medtech_v2' };

describe('config/env', () => {
  it('最小环境变量可解析，默认值符合蓝图（max 10 / 5s / 心跳 15s / 超时）', () => {
    const env = loadEnv(minimal);
    expect(env.APP_ENV).toBe('development');
    expect(env.APP_PORT).toBe(3000);
    expect(env.PG_POOL_MAX).toBe(10);
    expect(env.PG_CONNECTION_TIMEOUT_MS).toBe(5000);
    expect(env.PG_STATEMENT_TIMEOUT_MS).toBe(10000);
    expect(env.PG_IDLE_IN_TX_TIMEOUT_MS).toBe(30000);
    expect(env.PG_LOCK_TIMEOUT_MS).toBe(3000);
    expect(env.SSE_HEARTBEAT_MS).toBe(15000);
    expect(env.OUTBOX_POLL_MS).toBe(2000);
    expect(env.OUTBOX_MAX_ATTEMPTS).toBe(5);
    expect(env.SSE_MAX_CONNECTIONS).toBe(400);
    // S3-e MinIO/对象存储默认值（未配置 endpoint/密钥 → 适配器 configured=false，明确降级）
    expect(env.MINIO_ENDPOINT).toBeUndefined();
    expect(env.MINIO_PORT).toBe(9000);
    expect(env.MINIO_USE_SSL).toBe(false);
    expect(env.MINIO_ACCESS_KEY).toBeUndefined();
    expect(env.MINIO_SECRET_KEY).toBeUndefined();
    expect(env.MINIO_BUCKET).toBe('medtech-v2');
    expect(env.MINIO_REGION).toBe('us-east-1');
    expect(env.MINIO_PRESIGN_EXPIRES_SECONDS).toBe(300);
    // S5-c LiveKit 默认值（未配置 URL/密钥 → 适配器 configured=false，议价降级“仅信令议价”）
    expect(env.LIVEKIT_URL).toBeUndefined();
    expect(env.LIVEKIT_API_KEY).toBeUndefined();
    expect(env.LIVEKIT_API_SECRET).toBeUndefined();
    expect(env.LIVEKIT_WEBHOOK_SECRET).toBeUndefined();
    expect(env.LIVEKIT_EGRESS_ENABLED).toBe(false);
    expect(env.LIVEKIT_TOKEN_TTL_SECONDS).toBe(3600);
    // 认证加固：IP 维度锁定阈值与登录路由级限流默认值
    expect(env.AUTH_LOCKOUT_MAX_FAILURES).toBe(5);
    expect(env.AUTH_LOCKOUT_IP_MAX_FAILURES).toBe(20);
    expect(env.AUTH_LOGIN_RATE_LIMIT_MAX).toBe(10);
    expect(env.AUTH_LOGIN_RATE_LIMIT_WINDOW).toBe('1 minute');
  });

  it('缺少 DATABASE_URL 抛 ConfigError 且错误信息不含变量值', () => {
    let err: unknown;
    try {
      loadEnv({ APP_ENV: 'production' });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ConfigError);
    expect((err as ConfigError).issues.some((i) => i.path === 'DATABASE_URL')).toBe(true);
    expect((err as Error).message).not.toContain('postgres://');
  });

  it('非法枚举/端口/布尔值被拒绝', () => {
    expect(envSchema.safeParse({ ...minimal, APP_ENV: 'staging' }).success).toBe(false);
    expect(envSchema.safeParse({ ...minimal, APP_PORT: '70000' }).success).toBe(false);
    expect(envSchema.safeParse({ ...minimal, APP_TRUST_PROXY: 'yes' }).success).toBe(false);
    expect(envSchema.safeParse({ ...minimal, LOG_LEVEL: 'verbose' }).success).toBe(false);
    expect(envSchema.safeParse({ ...minimal, PG_POOL_MAX: '0' }).success).toBe(false);
    // 认证加固：IP 锁定阈值与登录限流阈值非法值被拒绝
    expect(envSchema.safeParse({ ...minimal, AUTH_LOCKOUT_IP_MAX_FAILURES: '0' }).success).toBe(false);
    expect(envSchema.safeParse({ ...minimal, AUTH_LOCKOUT_IP_MAX_FAILURES: '1001' }).success).toBe(false);
    expect(envSchema.safeParse({ ...minimal, AUTH_LOGIN_RATE_LIMIT_MAX: '0' }).success).toBe(false);
    expect(envSchema.safeParse({ ...minimal, AUTH_LOGIN_RATE_LIMIT_MAX: '100001' }).success).toBe(false);
  });

  it('布尔字符串转换 true/false/1/0', () => {
    expect(loadEnv({ ...minimal, APP_TRUST_PROXY: 'true' }).APP_TRUST_PROXY).toBe(true);
    expect(loadEnv({ ...minimal, APP_TRUST_PROXY: '1' }).APP_TRUST_PROXY).toBe(true);
    expect(loadEnv({ ...minimal, APP_TRUST_PROXY: '0' }).APP_TRUST_PROXY).toBe(false);
  });

  it('dbRoleOf 只返回角色名，不泄露密码', () => {
    expect(dbRoleOf('postgres://medtech_v2_app:super-secret@db:5432/x')).toBe('medtech_v2_app');
    expect(dbRoleOf('not a url')).toBe('(unparseable)');
    expect(dbRoleOf('postgres://localhost/x')).toBe('(none)');
  });

  it('msToPgDuration 转为 PG 时长字符串', () => {
    expect(msToPgDuration(10000)).toBe('10s');
    expect(msToPgDuration(30000)).toBe('30s');
    expect(msToPgDuration(3000)).toBe('3s');
  });
});
