#!/usr/bin/env bash
set -euo pipefail

# scripts/backup-d1.sh
# Cloudflare D1 Database Backup Automation Script
# Project: reset-antigravity.com

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
BACKUP_DIR="${ROOT_DIR}/backups"
TIMESTAMP="$(date -u +"%Y%m%d_%H%M%SZ")"
DATABASE_NAME="${1:-antigravity-resets-db}"
BACKUP_FILE="${BACKUP_DIR}/d1_backup_${DATABASE_NAME}_${TIMESTAMP}.sql"

mkdir -p "${BACKUP_DIR}"

echo "=========================================================="
echo "[D1 Backup] Starting export for database: ${DATABASE_NAME}"
echo "[D1 Backup] Target destination: ${BACKUP_FILE}"
echo "=========================================================="

# Check if wrangler is available
if ! command -v npx >/dev/null 2>&1; then
  echo "[Error] npx is required to run wrangler. Please ensure Node.js / npm is installed."
  exit 1
fi

echo "[D1 Backup] Executing: npx wrangler d1 export ${DATABASE_NAME} --output=${BACKUP_FILE}"

if npx wrangler d1 export "${DATABASE_NAME}" --output="${BACKUP_FILE}"; then
  FILE_SIZE="$(du -h "${BACKUP_FILE}" | cut -f1)"
  echo "----------------------------------------------------------"
  echo "[D1 Backup] Export successful!"
  echo "[D1 Backup] Snapshot size: ${FILE_SIZE}"
  echo "[D1 Backup] Saved at: ${BACKUP_FILE}"
  echo "----------------------------------------------------------"
else
  echo "[Warning] Remote D1 export exited with status $?. If running in local offline dev, this is expected until cloud resources are provisioned."
fi

# Retain the last 14 backups and purge older ones
find "${BACKUP_DIR}" -type f -name "d1_backup_*.sql" -mtime +14 -exec rm -f {} + 2>/dev/null || true
echo "[D1 Backup] Retention cleanup completed (keeping last 14 days)."
