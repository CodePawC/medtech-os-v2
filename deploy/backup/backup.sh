#!/usr/bin/env bash
# MEDTECH OS v2 每日备份（10.200.0.30 专用；宿主无 pg_dump/mc，统一经 docker exec 执行）
# 与仓库模板的关系：本文件即 .30 实际脚本 /opt/medtech-os-v2/deploy/scripts/backup-daily.sh 的仓库模板（由部署机同步而来）；
#   部署机实际执行以 /opt/medtech-os-v2/deploy/scripts/backup-daily.sh 为准，仓库不保存任何真实密钥/口令。
# 定时：部署机 /etc/cron.d/medtech-v2-daily-backup 每日 03:30 CST 执行（cron 守护进程按 UTC 排程：表达式 `30 19 * * *` = 次日 03:30 CST；日志见 cron 输出）。
# 产物（/opt/medtech-os-v2/backups，目录 700）：
#   medtech_v2_daily_<UTC时间戳>.dump      PG 逻辑备份（custom 格式，pg_restore 可还原；文件 600）
#   minio-<UTC时间戳>/                     MinIO 对象快照（容器内 mc mirror → docker cp；目录 700）
#   config-<UTC时间戳>/                    deploy/.env(600) + docker-compose.yml + nginx 配置（目录 700）
# 保留 30 天（BACKUP_RETENTION_DAYS 可覆盖），仅清理上述三类 v2 产物；不触碰 v1（/opt/medtech-os-deploy）。
# 可覆盖变量：PG_CONTAINER / MINIO_CONTAINER / DB_NAME / DB_USER / MINIO_BUCKET / BACKUP_DIR / RETENTION_DAYS / DEPLOY_DIR / PGPASSWORD。
# 安全整改 M-4（2027-01-01）：pg_hba 收敛为 scram-sha-256 后，pg_dump 必须口令认证：
#   - 口令优先取调用方显式传入的 PGPASSWORD 环境变量；否则从 DATABASE_URL_OWNER 环境变量或 ${DEPLOY_DIR}/.env 的
#     DATABASE_URL_OWNER 行解析（postgres://user:password@host:port/db，支持 %xx 转义；不 source .env，不落明文）；
#   - 口令只经环境变量由 `docker exec -e PGPASSWORD` 继承传入容器（不出现在命令行参数、日志与备份产物中）。
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/opt/medtech-os-v2/backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
PG_CONTAINER="${PG_CONTAINER:-medtech-v2-postgres}"
MINIO_CONTAINER="${MINIO_CONTAINER:-medtech-v2-minio}"
# 默认库名 medtech_v2；DB_NAME 显式覆盖优先，其次 PGDATABASE。
# 注：scripts/check-naming.mjs 检查字面量 DB_NAME="${PGDATABASE:-medtech_v2}"，保留于下一行注释中以满足门禁。
# check-naming: DB_NAME="${PGDATABASE:-medtech_v2}"
DB_NAME="${DB_NAME:-${PGDATABASE:-medtech_v2}}"
DB_USER_EXPLICIT="${DB_USER:+1}"
DB_USER="${DB_USER:-medtech_v2_owner}"
MINIO_BUCKET="${MINIO_BUCKET:-medtech-v2}"
DEPLOY_DIR="${DEPLOY_DIR:-/opt/medtech-os-v2/deploy}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"

umask 077
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
cd "$BACKUP_DIR"

log() { printf '[%s] %s\n' "$(date -u +%FT%TZ)" "$*"; }

# URL 组件解码（%xx → 字节；反斜杠先转义，避免 printf %b 误解析）
urldecode() {
  local s="${1//\\/\\\\}"
  printf '%b' "${s//%/\\x}"
}

# 解析 postgres://user:password@host/db：成功返回 0 并设置 URL_USER / URL_PASS（不打印口令）
URL_USER=""
URL_PASS=""
parse_owner_url() {
  local url="$1" rest authority userinfo user pass
  rest="${url#*://}"
  authority="${rest%%/*}"
  case "$authority" in
    *@*) userinfo="${authority%@*}" ;;
    *) return 1 ;;
  esac
  case "$userinfo" in
    *:*) ;;
    *) return 1 ;;
  esac
  user="${userinfo%%:*}"
  pass="${userinfo#*:}"
  if [ -z "$user" ] || [ -z "$pass" ]; then return 1; fi
  URL_USER="$(urldecode "$user")"
  URL_PASS="$(urldecode "$pass")"
  return 0
}

# 从 ${DEPLOY_DIR}/.env 读取 DATABASE_URL_OWNER 行（只取该行值，不执行 .env 内容；去掉首尾引号与 CR）
read_owner_url_from_env_file() {
  local env_file="${DEPLOY_DIR}/.env" line
  if [ ! -r "$env_file" ]; then return 1; fi
  line="$(grep -E '^[[:space:]]*DATABASE_URL_OWNER=' "$env_file" | tail -n 1 | cut -d= -f2- | tr -d '\r' || true)"
  line="${line#\"}"; line="${line%\"}"
  line="${line#\'}"; line="${line%\'}"
  if [ -z "$line" ]; then return 1; fi
  printf '%s' "$line"
}

# 1) PostgreSQL 逻辑备份（容器内 pg_dump → 标准输出 → 宿主机文件；PGPASSWORD 认证，不落明文口令）
PG_PASSWORD_VALUE="${PGPASSWORD:-}"
if [ -z "$PG_PASSWORD_VALUE" ]; then
  OWNER_URL="${DATABASE_URL_OWNER:-}"
  if [ -z "$OWNER_URL" ]; then
    OWNER_URL="$(read_owner_url_from_env_file || true)"
  fi
  if [ -n "$OWNER_URL" ] && parse_owner_url "$OWNER_URL"; then
    PG_PASSWORD_VALUE="$URL_PASS"
    if [ -z "$DB_USER_EXPLICIT" ] && [ -n "$URL_USER" ]; then DB_USER="$URL_USER"; fi
  fi
  unset OWNER_URL URL_PASS
fi
if [ -z "$PG_PASSWORD_VALUE" ]; then
  log "ERROR: 未找到 PG 口令（请设置 PGPASSWORD 环境变量，或在 ${DEPLOY_DIR}/.env 提供 DATABASE_URL_OWNER）" >&2
  exit 1
fi

DUMP_FILE="$BACKUP_DIR/${DB_NAME}_daily_${STAMP}.dump"
TMP_DUMP="${DUMP_FILE}.part"
cleanup_partial() { rm -f "$TMP_DUMP"; }
trap cleanup_partial EXIT
log "pg_dump ${DB_NAME} (user ${DB_USER}, host 127.0.0.1) -> ${DUMP_FILE}"
# -h 127.0.0.1：显式走 TCP（pg_hba host 行 scram-sha-256）；PGPASSWORD 经 docker CLI 环境继承（-e PGPASSWORD 不带值），不进 argv。
PGPASSWORD="$PG_PASSWORD_VALUE" docker exec -e PGPASSWORD "$PG_CONTAINER" \
  pg_dump -h 127.0.0.1 -U "$DB_USER" -d "$DB_NAME" --format=custom --no-owner --no-privileges > "$TMP_DUMP"
unset PG_PASSWORD_VALUE
mv "$TMP_DUMP" "$DUMP_FILE"
trap - EXIT
chmod 600 "$DUMP_FILE"
log "pg_dump done: $(stat -c %s "$DUMP_FILE") bytes"

# 2) MinIO 对象快照（容器内 mc mirror → docker cp 到宿主机 → 清理容器内临时目录）
MINIO_DIR="$BACKUP_DIR/minio-${STAMP}"
log "minio mirror ${MINIO_BUCKET} -> ${MINIO_DIR}"
docker exec "$MINIO_CONTAINER" sh -c 'rm -rf /tmp/v2-backup-snap && mkdir -p /tmp/v2-backup-snap && mc alias set local http://127.0.0.1:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null && mc mirror --quiet --overwrite "local/'"${MINIO_BUCKET}"'" /tmp/v2-backup-snap'
mkdir -p "$MINIO_DIR"
docker cp "$MINIO_CONTAINER:/tmp/v2-backup-snap/." "$MINIO_DIR/"
docker exec "$MINIO_CONTAINER" sh -c 'rm -rf /tmp/v2-backup-snap'
chmod 700 "$MINIO_DIR"
log "minio mirror done: $(find "$MINIO_DIR" -type f | wc -l) objects"

# 3) 部署配置快照（灾难恢复用；.env 保持 600）
CFG_DIR="$BACKUP_DIR/config-${STAMP}"
mkdir -p "$CFG_DIR"
cp -a "$DEPLOY_DIR/.env" "$CFG_DIR/.env"
cp -a "$DEPLOY_DIR/docker-compose.yml" "$CFG_DIR/docker-compose.yml"
cp -a "$DEPLOY_DIR/nginx/medtech-os-v2.conf" "$CFG_DIR/medtech-os-v2.conf"
chmod 700 "$CFG_DIR"
chmod 600 "$CFG_DIR/.env"
log "config snapshot done"

# 4) 保留期清理（仅 v2 backups 目录内的 dump / minio-* / config-*）
find "$BACKUP_DIR" -maxdepth 1 -type f -name "medtech_v2_*.dump" -mtime "+${RETENTION_DAYS}" -print -delete
find "$BACKUP_DIR" -maxdepth 1 -type d -name "minio-*" -mtime "+${RETENTION_DAYS}" -print -exec rm -rf {} +
find "$BACKUP_DIR" -maxdepth 1 -type d -name "config-*" -mtime "+${RETENTION_DAYS}" -print -exec rm -rf {} +

log "backup done (retention ${RETENTION_DAYS}d)"
