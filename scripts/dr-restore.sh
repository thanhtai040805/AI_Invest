#!/usr/bin/env bash
# ==============================================================================
# AIInvest — Disaster Recovery Inspection, Drill Verification & Restore Utility
# ==============================================================================
# Usage:
#   dr-restore.sh list
#   dr-restore.sh verify
#   dr-restore.sh restore-core <snapshot_id|latest> --confirm-overwrite-aiinvest
#   dr-restore.sh restore-sag  <snapshot_id|latest> --confirm-overwrite-sag
#   dr-restore.sh restore-config <snapshot_id|latest> <target_directory>
# ==============================================================================
set -Eeuo pipefail

APP_DIR="${AIINVEST_APP_DIR:-/opt/aiinvest}"
ENV_FILE="${AIINVEST_ENV_FILE:-$APP_DIR/.env}"
PASSWORD_FILE="${DR_RESTIC_PASSWORD_FILE:-/root/.aiinvest-restic-password}"

read_env_var() {
  local key="$1"
  local file="$2"
  [[ -f "$file" ]] || return 0
  awk -F= -v k="$key" '
    $0 ~ "^[[:space:]]*" k "=" {
      sub("^[[:space:]]*" k "=", "", $0)
      gsub(/\r$/, "", $0)
      val = $0
    }
    END { print val }
  ' "$file"
}

usage() {
  cat <<'EOF'
AIInvest Disaster Recovery Utility (Restic -> Cloudflare R2)

Commands:
  list                                                    List encrypted R2 snapshots
  verify                                                  Verify repo integrity + decrypt latest Core PG TOC (read-only drill)
  restore-core <id|latest> --confirm-overwrite-aiinvest   Restore Core TimescaleDB `aiinvest` from R2 snapshot
  restore-sag  <id|latest> --confirm-overwrite-sag        Restore SAG PostgreSQL `aiinvest_sag` from R2 snapshot
  restore-config <id|latest> <target_dir>                 Extract encrypted host configs & TLS certs into <target_dir>
EOF
}

cmd="${1:-}"
[[ -n "$cmd" && "$cmd" != "-h" && "$cmd" != "--help" ]] || { usage; exit 0; }
shift

command -v restic >/dev/null 2>&1 || { echo "[DR] restic binary not found" >&2; exit 2; }
[[ -f "$ENV_FILE" ]] || { echo "[DR] Missing env file: $ENV_FILE" >&2; exit 2; }
[[ -f "$PASSWORD_FILE" ]] || { echo "[DR] Missing Restic password file: $PASSWORD_FILE" >&2; exit 2; }

R2_ENDPOINT_URL="${R2_ENDPOINT_URL:-$(read_env_var R2_ENDPOINT_URL "$ENV_FILE")}"
R2_ACCESS_KEY_ID="${R2_ACCESS_KEY_ID:-$(read_env_var R2_ACCESS_KEY_ID "$ENV_FILE")}"
R2_SECRET_ACCESS_KEY="${R2_SECRET_ACCESS_KEY:-$(read_env_var R2_SECRET_ACCESS_KEY "$ENV_FILE")}"
DR_R2_BUCKET="${DR_R2_BUCKET:-$(read_env_var DR_R2_BUCKET "$ENV_FILE")}"
[[ -n "$DR_R2_BUCKET" ]] || DR_R2_BUCKET="$(read_env_var R2_BUCKET_NAME "$ENV_FILE")"
DR_R2_PREFIX="${DR_R2_PREFIX:-$(read_env_var DR_R2_PREFIX "$ENV_FILE")}"
DR_R2_PREFIX="${DR_R2_PREFIX:-dr-backups/restic-repo}"
DR_R2_PREFIX="${DR_R2_PREFIX#/}"
DR_R2_PREFIX="${DR_R2_PREFIX%/}"

SAG_DB_NAME="${SAG_DB_NAME:-$(read_env_var SAG_DB_NAME "$ENV_FILE")}"
SAG_DB_NAME="${SAG_DB_NAME:-aiinvest_sag}"
SAG_DB_USER="${SAG_DB_USER:-$(read_env_var SAG_DB_USER "$ENV_FILE")}"
SAG_DB_USER="${SAG_DB_USER:-aiinvest_sag}"

R2_HOST="${R2_ENDPOINT_URL#https://}"
R2_HOST="${R2_HOST#http://}"
R2_HOST="${R2_HOST%/}"

export AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID"
export AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY"
export AWS_DEFAULT_REGION="auto"
export RESTIC_REPOSITORY="s3:https://${R2_HOST}/${DR_R2_BUCKET}/${DR_R2_PREFIX}"
export RESTIC_PASSWORD_FILE="$PASSWORD_FILE"

case "$cmd" in
  list)
    restic snapshots --compact
    ;;

  verify)
    echo "[DR Verify] 1/2 Checking Restic repository structure & 5% random pack checksums..."
    restic check --read-data-subset=5%

    core_pg_cid="$(docker ps -qf 'label=com.docker.compose.project=aiinvest' -f 'label=com.docker.compose.service=postgres' | head -n1)"
    [[ -n "$core_pg_cid" ]] || { echo "[DR Verify] Core postgres container not running to validate pg_restore TOC" >&2; exit 3; }

    echo "[DR Verify] 2/2 Streaming latest encrypted Core PG snapshot from R2 into pg_restore --list (zero writes)..."
    toc_tmp="$(mktemp)"
    trap 'rm -f "${toc_tmp:-}"' RETURN
    set +e
    restic dump --no-lock --tag postgres-core latest /aiinvest-core.dump \
      | docker exec -i "$core_pg_cid" pg_restore --list >"$toc_tmp"
    pipe_rc=("${PIPESTATUS[@]}")
    set -e
    # pg_restore --list closes stdin as soon as the header TOC is read, so restic dump normally exits 141 (SIGPIPE).
    if [[ "${pipe_rc[1]}" -ne 0 || ( "${pipe_rc[0]}" -ne 0 && "${pipe_rc[0]}" -ne 141 ) ]]; then
      echo "[DR Verify] FAILED (restic_rc=${pipe_rc[0]}, pg_restore_rc=${pipe_rc[1]})" >&2
      exit 4
    fi
    toc_lines="$(wc -l <"$toc_tmp" | tr -d ' ')"
    [[ "$toc_lines" -gt 20 ]] || { echo "[DR Verify] Unexpectedly short pg_restore TOC (${toc_lines} lines)" >&2; exit 4; }
    echo "[DR Verify] PASS — Decrypted & validated PostgreSQL archive TOC (${toc_lines} lines) from Cloudflare R2 with zero writes to PROD!"
    ;;

  restore-core)
    snap="${1:-}"
    confirm="${2:-}"
    if [[ -z "$snap" || "$confirm" != "--confirm-overwrite-aiinvest" ]]; then
      echo "[DR Restore] Refusing destructive restore without explicit confirmation flag:" >&2
      echo "  $0 restore-core <snapshot_id|latest> --confirm-overwrite-aiinvest" >&2
      exit 2
    fi
    core_pg_cid="$(docker ps -qf 'label=com.docker.compose.project=aiinvest' -f 'label=com.docker.compose.service=postgres' | head -n1)"
    [[ -n "$core_pg_cid" ]] || { echo "[DR Restore] Core postgres container is not running" >&2; exit 3; }
    echo "[DR Restore] Streaming snapshot '$snap' -> Core PostgreSQL (aiinvest)..."
    restic dump --tag postgres-core "$snap" /aiinvest-core.dump \
      | docker exec -i "$core_pg_cid" pg_restore -U postgres -d aiinvest --clean --if-exists --no-owner --no-privileges
    echo "[DR Restore] Core PostgreSQL restore complete."
    ;;

  restore-sag)
    snap="${1:-}"
    confirm="${2:-}"
    if [[ -z "$snap" || "$confirm" != "--confirm-overwrite-sag" ]]; then
      echo "[DR Restore] Refusing destructive restore without explicit confirmation flag:" >&2
      echo "  $0 restore-sag <snapshot_id|latest> --confirm-overwrite-sag" >&2
      exit 2
    fi
    sag_pg_cid="$(docker ps -qf 'label=com.docker.compose.project=aiinvest' -f 'label=com.docker.compose.service=sag-postgres' | head -n1)"
    [[ -n "$sag_pg_cid" ]] || { echo "[DR Restore] SAG postgres container is not running" >&2; exit 3; }
    echo "[DR Restore] Streaming snapshot '$snap' -> SAG PostgreSQL (${SAG_DB_NAME})..."
    restic dump --tag postgres-sag "$snap" /aiinvest-sag.dump \
      | docker exec -i "$sag_pg_cid" pg_restore -U "$SAG_DB_USER" -d "$SAG_DB_NAME" --clean --if-exists --no-owner --no-privileges
    echo "[DR Restore] SAG PostgreSQL restore complete."
    ;;

  restore-config)
    snap="${1:-}"
    target_dir="${2:-}"
    [[ -n "$snap" && -n "$target_dir" ]] || {
      echo "Usage: $0 restore-config <snapshot_id|latest> <target_dir>" >&2
      exit 2
    }
    mkdir -p "$target_dir"
    chmod 700 "$target_dir"
    echo "[DR Restore] Extracting encrypted host configs from snapshot '$snap' into '$target_dir'..."
    restic restore "$snap" --tag host-config --target "$target_dir"
    echo "[DR Restore] Config extraction complete (permissions locked 700 on $target_dir)."
    ;;

  *)
    echo "Unknown command: $cmd" >&2
    usage >&2
    exit 2
    ;;
esac
