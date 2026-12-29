#!/usr/bin/env bash
# MEDTECH OS v2 每日备份脚本占位（蓝图 §2.7：每日 pg_dump + MinIO 快照，保留 30 天）。
# 部署资产：由用户本人在部署机 crontab/定时任务中执行；AI 会话不登录生产服务器、不持有生产凭据。
# 凭据只从部署机环境变量/.env 读取（不入库、不打印到日志）：
#   DATABASE_URL_OWNER / PGHOST / PGPORT / PGDATABASE / PGUSER / PGPASSWORD
#   MINIO_ALIAS（mc 已配置的别名，默认 medtech）/ MINIO_BUCKET（默认 medtech-v2）
#   BACKUP_DIR（默认 /opt/medtech-os-v2/backups）/ BACKUP_RETENTION_DAYS（默认 30）
# 说明：本脚本不包含真实密钥；未配置 MinIO 时仅做 PG 备份并打印提示（不失败）。
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/opt/medtech-os-v2/backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
MINIO_ALIAS="${MINIO_ALIAS:-medtech}"
MINIO_BUCKET="${MINIO_BUCKET:-medtech-v2}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DB_NAME="${PGDATABASE:-medtech_v2}"

umask 077
mkdir -p "${BACKUP_DIR}"
cd "${BACKUP_DIR}"

log() { printf '[%s] %s\n' "$(date -u +%FT%TZ)" "$*"; }

# 1) PostgreSQL 逻辑备份（custom 格式，便于 pg_restore；不落明文口令）
DUMP_FILE="${BACKUP_DIR}/${DB_NAME}_${STAMP}.dump"
if [ -n "${DATABASE_URL_OWNER:-}" ]; then
  log "pg_dump -> ${DUMP_FILE}"
  pg_dump --format=custom --no-owner --no-privileges --dbname="${DATABASE_URL_OWNER}" --file="${DUMP_FILE}"
elif [ -n "${PGHOST:-}" ]; then
  log "pg_dump -> ${DUMP_FILE}"
  pg_dump --format=custom --no-owner --no-privileges --file="${DUMP_FILE}" "${DB_NAME}"
else
  log "ERROR: 未设置 DATABASE_URL_OWNER 或 PGHOST；中止" >&2
  exit 1
fi
chmod 600 "${DUMP_FILE}"

# 2) MinIO 快照占位（mc mirror；未安装/未配置别名时跳过）
if command -v mc >/dev/null 2>&1 && mc alias list "${MINIO_ALIAS}" >/dev/null 2>&1; then
  log "mc mirror ${MINIO_ALIAS}/${MINIO_BUCKET} -> ${BACKUP_DIR}/minio-${STAMP}/"
  mkdir -p "${BACKUP_DIR}/minio-${STAMP}"
  mc mirror --quiet "${MINIO_ALIAS}/${MINIO_BUCKET}" "${BACKUP_DIR}/minio-${STAMP}/"
else
  log "SKIP: mc 未安装或未配置别名 ${MINIO_ALIAS}（MinIO 快照跳过；部署机配置后启用）"
fi

# 3) 清理超过保留期的备份（默认 30 天）
find "${BACKUP_DIR}" -maxdepth 1 -name "${DB_NAME}_*.dump" -mtime "+${RETENTION_DAYS}" -print -delete
find "${BACKUP_DIR}" -maxdepth 1 -type d -name "minio-*" -mtime "+${RETENTION_DAYS}" -print -exec rm -rf {} +

log "backup done (retention ${RETENTION_DAYS}d)"
