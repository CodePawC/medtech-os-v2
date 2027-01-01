#!/bin/ash
# MEDTECH OS v2 本地/开发 PG 角色初始化占位（docker-entrypoint-initdb.d，仅首次建库执行）。
# 镜像为 alpine（BusyBox ash），#!/bin/ash 支持 set -o pipefail。
# 生产环境由用户本人执行 deploy/postgres/init-roles.sql（或等价脚本）；本脚本不包含真实密钥。
# 说明：占位口令仅用于本地开发，部署时务必替换为部署机 .env 中的强口令。
# 安全整改 M-4（2027-01-01）：容器内默认角色全部 LOGIN + 密码（scram-sha-256）；不创建可登录的 bootstrap 超级用户；
#   官方 entrypoint 的 POSTGRES_USER（本地默认 medtech_v2_owner）仍为超级用户，仅用于首次建库/角色，生产按 deploy/README.md 收敛。
set -euo pipefail

OWNER_ROLE="${MEDTECH_OWNER_ROLE:-medtech_v2_owner}"
APP_ROLE="${MEDTECH_APP_ROLE:-medtech_v2_app}"
OWNER_PASSWORD="${MEDTECH_OWNER_PASSWORD:-change-me-owner}"
APP_PASSWORD="${MEDTECH_APP_PASSWORD:-change-me-app}"
DB_NAME="${POSTGRES_DB:-medtech_v2}"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$DB_NAME" <<-SQL
  DO \$\$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${OWNER_ROLE}') THEN
      CREATE ROLE "${OWNER_ROLE}" LOGIN PASSWORD '${OWNER_PASSWORD}';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${APP_ROLE}') THEN
      CREATE ROLE "${APP_ROLE}" LOGIN PASSWORD '${APP_PASSWORD}';
    END IF;
  END
  \$\$;
  ALTER ROLE "${APP_ROLE}" NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION;
  ALTER ROLE "${OWNER_ROLE}" NOSUPERUSER NOCREATEDB NOCREATEROLE;
  ALTER ROLE "${APP_ROLE}" SET statement_timeout = '10s';
  ALTER ROLE "${APP_ROLE}" SET idle_in_transaction_session_timeout = '30s';
  ALTER ROLE "${APP_ROLE}" SET lock_timeout = '3s';
  ALTER DATABASE "${DB_NAME}" OWNER TO "${OWNER_ROLE}";
  REVOKE CREATE ON SCHEMA public FROM PUBLIC;
  REVOKE ALL ON DATABASE "${DB_NAME}" FROM PUBLIC;
  GRANT CONNECT, TEMPORARY ON DATABASE "${DB_NAME}" TO "${APP_ROLE}";
  GRANT CONNECT, CREATE, TEMPORARY ON DATABASE "${DB_NAME}" TO "${OWNER_ROLE}";
  ALTER SCHEMA public OWNER TO "${OWNER_ROLE}";
  GRANT USAGE ON SCHEMA public TO "${APP_ROLE}";
SQL
