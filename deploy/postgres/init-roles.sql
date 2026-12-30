-- MEDTECH OS v2 角色初始化 SQL（部署模板；口令只通过 psql -v 传入，本文件不含真实密钥）。
-- 目标：独立角色 medtech_v2_owner（迁移/DDL）与 medtech_v2_app（仅 DML + 三个超时）。
-- 用法（由用户本人在部署机执行；口令从部署机 .env 读取后经 -v 传入，不要写进本文件或 shell 历史）：
--   psql -v ON_ERROR_STOP=1 -U postgres -d medtech_v2 -v owner_password="'强口令'" -v app_password="'强口令'" -f deploy/postgres/init-roles.sql
-- 说明：psql 的 :'var' 会按 SQL 字符串字面量转义并自动加单引号，所以 -v 传入的值要按 SQL 字面量写法带单引号（如示例中的 '强口令'）；
--   值里的单引号按 SQL 规则写成两个单引号（如 'a''b'）。不要在 :'var' 上再套 format('%L')，否则会被二次转义。
-- 注意：psql 变量替换不会在 DO $$ ... $$ 块内展开，所以第 1 节不使用 DO 块，改用 \gexec 生成 CREATE ROLE 实现幂等（角色已存在则跳过，不覆盖既有口令）。
\set ON_ERROR_STOP on

-- 1) 角色（幂等：已存在则跳过创建；如需重置口令，请另行以超级用户执行 ALTER ROLE ... PASSWORD ...）
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', 'medtech_v2_owner', :'owner_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'medtech_v2_owner')
\gexec
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', 'medtech_v2_app', :'app_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'medtech_v2_app')
\gexec

-- 2) 角色属性：均非超级用户；app 不可建库/建角色/复制
ALTER ROLE medtech_v2_owner NOSUPERUSER NOCREATEDB NOCREATEROLE;
ALTER ROLE medtech_v2_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION;

-- 3) app 角色级超时（s1-gates §2）
ALTER ROLE medtech_v2_app SET statement_timeout = '10s';
ALTER ROLE medtech_v2_app SET idle_in_transaction_session_timeout = '30s';
ALTER ROLE medtech_v2_app SET lock_timeout = '3s';

-- 4) 库与 schema 归属 owner；app 仅连接 + schema USAGE（无 CREATE）
-- 以下语句需以 postgres 超级用户在目标库内执行（medtech_v2 由用户本人先建库）；仅作参考，本文件默认不执行：
--   ALTER DATABASE medtech_v2 OWNER TO medtech_v2_owner;
--   REVOKE CREATE ON SCHEMA public FROM PUBLIC;
--   REVOKE ALL ON DATABASE medtech_v2 FROM PUBLIC;
--   GRANT CONNECT, TEMPORARY ON DATABASE medtech_v2 TO medtech_v2_app;
--   GRANT CONNECT, CREATE, TEMPORARY ON DATABASE medtech_v2 TO medtech_v2_owner;
--   ALTER SCHEMA public OWNER TO medtech_v2_owner;
--   GRANT USAGE ON SCHEMA public TO medtech_v2_app;

-- 5) 迁移后（以 owner 执行）：
-- 说明：迁移后 GRANT 已由部署流程执行（owner 跑完迁移后执行 grantAppDml / 等价 GRANT 语句），以下仅作参考、默认不执行：
--   GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO medtech_v2_app;
--   GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO medtech_v2_app;
--   ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO medtech_v2_app;
--   ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO medtech_v2_app;
