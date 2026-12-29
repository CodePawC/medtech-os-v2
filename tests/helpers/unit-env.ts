// 单测环境：不连接真实数据库，仅提供最小占位（loadEnv 需要 DATABASE_URL）。
process.env.APP_ENV = 'test';
process.env.DATABASE_URL ??= 'postgres://medtech_v2_app:unit_test@localhost:5432/medtech_v2_unit';
process.env.LOG_LEVEL = 'silent';
process.env.APP_SESSION_SECRET ??= 'unit-test-session-secret-32bytes';
process.env.OUTBOX_WORKER_ENABLED = 'false';
