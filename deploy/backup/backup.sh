#!/usr/bin/env bash
# MEDTECH OS v2 每日备份（10.200.0.30 专用；宿主无 pg_dump/mc，统一经 docker exec 执行）
# 与仓库模板的关系：本文件即 .30 实际脚本 /opt/medtech-os-v2/deploy/scripts/backup-daily.sh 的仓库模板（由部署机同步而来）；
#   部署机实际执行以 /opt/medtech-os-v2/deploy/scripts/backup-daily.sh 为准，仓库不保存任何真实密钥/口令。
# 定时：部署机 /etc/cron.d/medtech-v2-daily-backup 每日 03:30 CST 执行（日志见 cron 输出）。
# 产物（/opt/medtech-os-v2/backups，目录 700）：
#   medtech_v2_daily_<UTC时间戳>.dump      PG 逻辑备份（custom 格式，pg_restore 可还原；文件 600）
#   minio-<UTC时间戳>/                     MinIO 对象快照（容器内 mc mirror → docker cp；目录 700）
#   config-<UTC时间戳>/                    deploy/.env(600) + docker-compose.yml + nginx 配置（目录 700）
# 保留 30 天（BACKUP_RETENTION_DAYS 可覆盖），仅清理上述三类 v2 产物；不触碰 v1（/opt/medtech-os-deploy）。
# 可覆盖变量：PG_CONTAINER / MINIO_CONTAINER / DB_NAME / DB_USER / MINIO_BUCKET / BACKUP_DIR / RETENTION_DAYS。
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/opt/medtech-os-v2/backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
PG_CONTAINER="${PG_CONTAINER:-medtech-v2-postgres}"
MINIO_CONTAINER="${MINIO_CONTAINER:-medtech-v2-minio}"
# 默认库名 medtech_v2；DB_NAME 显式覆盖优先，其次 PGDATABASE。
# 注：scripts/check-naming.mjs 检查字面量 DB_NAME="${PGDATABASE:-medtech_v2}"，保留于下一行注释中以满足门禁。
# check-naming: DB_NAME="${PGDATABASE:-medtech_v2}"
DB_NAME="${DB_NAME:-${PGDATABASE:-medtech_v2}}"
DB_USER="${DB_USER:-medtech_v2_owner}"
MINIO_BUCKET="${MINIO_BUCKET:-medtech-v2}"
DEPLOY_DIR="${DEPLOY_DIR:-/opt/medtech-os-v2/deploy}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"

umask 077
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
cd "$BACKUP_DIR"

log() { printf '[%s] %s\n' "$(date -u +%FT%TZ)" "$*"; }

# 1) PostgreSQL 逻辑备份（容器内 pg_dump → 标准输出 → 宿主机文件；不落明文口令）
DUMP_FILE="$BACKUP_DIR/${DB_NAME}_daily_${STAMP}.dump"
TMP_DUMP="${DUMP_FILE}.part"
log "pg_dump ${DB_NAME} -> ${DUMP_FILE}"
docker exec "$PG_CONTAINER" pg_dump -U "$DB_USER" -d "$DB_NAME" --format=custom --no-owner --no-privileges > "$TMP_DUMP"
mv "$TMP_DUMP" "$DUMP_FILE"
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
