# MEDTECH OS v2 角色初始化 SQL（部署模板；口令只通过 psql -v 传入，本文件不含真实密钥）。
-- 目标：独立角色 medtech_v2_owner（迁移/DDL）与 medtech_v2_app（仅 DML + 三个超时）；
--       引导超级用户 medtech_v2_bootstrap 初始化完成后 NOLOGIN 化（M-4）。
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

-- 6) 引导超级用户 medtech_v2_bootstrap 收口（M-4，需以超级用户执行；本文件默认不执行，改为部署机上手动执行并核对）：
--    初始化阶段用 bootstrap 角色建库/建角色；完成后必须停止其登录并移除 .env 中 bootstrap 口令，日常运维改用 postgres 本机 unix socket：
--   ALTER ROLE medtech_v2_bootstrap NOLOGIN;
--   -- 确认已无 LOGIN 超级用户残留（除 postgres 外应为空）：
--   SELECT rolname FROM pg_roles WHERE rolsuper AND rolcanlogin ORDER BY 1;
--   -- 如 bootstrap 角色不再需要，可直接删除（可选，二选一）：
--   -- DROP ROLE medtech_v2_bootstrap;
--   注：已停用的旧超级用户（如 medtech_v2_bootstrap_old）应保持 NOLOGIN 或 DROP；不得再保留任何可登录的非 postgres 超级用户。

-- 7) pg_hba.conf 收敛为 scram-sha-256（M-4，需在部署机 /opt/medtech-os-v2/postgres 数据目录/pg_hba.conf 修改后
--    `docker exec medtech-v2-postgres pg_ctl reload` 或 SELECT pg_reload_conf()；本文件不直接修改 pg_hba）：
--    默认官方镜像 pg_hba 为 local/127.0.0.1/::1 全部 trust + 末行 host all all all scram-sha-256，容器内任意进程可免密登录超级用户。
--    收敛为（按此顺序，trust 仅保留给本地 socket 的 postgres 运维，其余全部 scram-sha-256）：
--      local   all   postgres                trust
--      local   all   all                     scram-sha-256
--      host    all   all   127.0.0.1/32      scram-sha-256
--      host    all   all   ::1/128           scram-sha-256
--      host    all   all   all               scram-sha-256
--    说明：容器内所有 TCP 连接（含 backup.sh 的 `docker exec ... pg_dump -h 127.0.0.1`）以及 local 非 postgres 角色都必须提供口令：
--      - 备份脚本 backup.sh 通过 PGPASSWORD 环境变量认证（从部署机 deploy/.env 的 DATABASE_URL_OWNER 解析或调用方显式传入 PGPASSWORD，不落明文到命令行/日志）；
--      - healthcheck 的 pg_isready 仅探活不认证，不受影响；
--      - 部署机 .env 的 DATABASE_URL_OWNER 含 owner 口令，必须 600 权限且不入库、不入日志/PR。
