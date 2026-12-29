// 集成环境：默认使用 app 角色连接本地/CI 临时 PG（DATABASE_URL）；缺失时给出明确提示。
process.env.APP_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
process.env.APP_SESSION_SECRET ??= 'integration-test-session-secret-32b';
process.env.OUTBOX_WORKER_ENABLED = 'false';
process.env.DATABASE_URL ??= 'postgres://medtech_v2_app:app_local_dev@localhost:55432/medtech_v2_test';
process.env.DATABASE_URL_OWNER ??= 'postgres://medtech_v2_owner:owner_local_dev@localhost:55432/medtech_v2_test';
