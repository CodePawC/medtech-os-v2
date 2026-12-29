-- MEDTECH OS v2 角色初始化 SQL（占位；部署时由用户本人执行，替换口令占位符）。
-- 目标：独立角色 medtech_v2_owner（迁移/DDL）与 medtech_v2_app（仅 DML + 三个超时）。
-- 注意：本文件不含真实密钥；执行前把 <CHANGE_ME> 替换为部署机 .env 中的强口令。
-- 用法（由用户本人在部署机执行）：
--   psql -v ON_ERROR_STOP=1 -U postgres -d medtech_v2 -f deploy/postgres/init-roles.sql

-- 1) 角色（若已存在则跳过创建，口令另行 ALTER ROLE）
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'medtech_v2_owner') THEN
    CREATE ROLE medtech_v2_owner LOGIN PASSWORD '<CHANGE_ME>';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'medtech_v2_app') THEN
    CREATE ROLE medtech_v2_app LOGIN PASSWORD '<CHANGE_ME>';
  END IF;
END
$$;

-- 2) 角色属性：均非超级用户；app 不可建库/建角色/复制
ALTER ROLE medtech_v2_owner NOSUPERUSER NOCREATEDB NOCREATEROLE;
ALTER ROLE medtech_v2_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION;

-- 3) app 角色级超时（s1-gates §2）
ALTER ROLE medtech_v2_app SET statement_timeout = '10s';
ALTER ROLE medtech_v2_app SET idle_in_transaction_session_timeout = '30s';
ALTER ROLE medtech_v2_app SET lock_timeout = '3s';

-- 4) 库与 schema 归属 owner；app 仅连接 + schema USAGE（无 CREATE）
-- 以下语句需以 postgres 超级用户在目标库内执行（medtech_v2 由用户本人先建库）：
--   ALTER DATABASE medtech_v2 OWNER TO medtech_v2_owner;
--   REVOKE CREATE ON SCHEMA public FROM PUBLIC;
--   REVOKE ALL ON DATABASE medtech_v2 FROM PUBLIC;
--   GRANT CONNECT, TEMPORARY ON DATABASE medtech_v2 TO medtech_v2_app;
--   GRANT CONNECT, CREATE, TEMPORARY ON DATABASE medtech_v2 TO medtech_v2_owner;
--   ALTER SCHEMA public OWNER TO medtech_v2_owner;
--   GRANT USAGE ON SCHEMA public TO medtech_v2_app;

-- 5) 迁移后（以 owner 执行）：
--   GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO medtech_v2_app;
--   GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO medtech_v2_app;
--   ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO medtech_v2_app;
--   ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO medtech_v2_app;
