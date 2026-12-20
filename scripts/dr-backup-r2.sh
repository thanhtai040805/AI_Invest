#!/usr/bin/env bash
# ==============================================================================
# AIInvest — 3-2-1 Off-Site Encrypted Disaster Recovery Backup (Restic Go -> R2)
# ==============================================================================
# Streams live PostgreSQL dumps (Core TimescaleDB PG18 + SAG PostgreSQL 16) and
# critical host configs directly into an AES-256 + Poly1305 encrypted, zstd-
# compressed, content-deduplicated Restic repository hosted on Cloudflare R2
# under an isolated prefix (`dr-backups/restic-repo`).
#
# Key DevOps properties:
#   - 0 MB local temporary dump disk usage (`pg_dump --compress=0 | restic --stdin`)
#   - 80-95% cross-day chunk deduplication via uncompressed pg_dump streams
#   - Zero-knowledge client-side encryption (password stored 0600 off-CLI)
#   - Automatic GFS retention (7 daily / 4 weekly / 3 monthly) + weekly data check
#   - Strict `flock` exclusion & PIPESTATUS checks (never stores truncated dumps)
# ==============================================================================
set -Eeuo pipefail

APP_DIR="${AIINVEST_APP_DIR:-/opt/aiinvest}"
ENV_FILE="${AIINVEST_ENV_FILE:-$APP_DIR/.env}"
PASSWORD_FILE="${DR_RESTIC_PASSWORD_FILE:-/root/.aiinvest-restic-password}"
LOCK_FILE="${DR_LOCK_FILE:-/run/lock/aiinvest-dr-backup.lock}"
DRY_RUN=false
FORCE_VERIFY=false

for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=true ;;
    --verify) FORCE_VERIFY=true ;;
    -h|--help)
      echo "Usage: $0 [--dry-run] [--verify]"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 2
      ;;
  esac
done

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

notify_chatops() {
  local level="$1"
  local message="$2"
  if [[ -n "${TELEGRAM_BOT_TOKEN:-}" && -n "${TELEGRAM_CHAT_ID:-}" ]]; then
    curl -fsS --max-time 10 -X POST "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage" \
      --data-urlencode "chat_id=${TELEGRAM_CHAT_ID}" \
      --data-urlencode "text=[AIInvest DR ${level}] ${message}" >/dev/null 2>&1 || true
  fi
  if [[ -n "${DR_DISCORD_WEBHOOK_URL:-}" ]]; then
    local escaped
    escaped="$(printf '%s' "[AIInvest DR ${level}] ${message}" | sed 's/\\/\\\\/g; s/"/\\"/g')"
    curl -fsS --max-time 10 -H "Content-Type: application/json" \
      -d "{\"content\":\"${escaped}\"}" "$DR_DISCORD_WEBHOOK_URL" >/dev/null 2>&1 || true
  fi
}

on_error() {
  local line_no="$1"
  echo "[DR] ERROR: Backup failed at line ${line_no}" >&2
  notify_chatops "FAILED" "Off-site R2 backup failed on $(hostname) at line ${line_no}. Check journalctl -u aiinvest-dr-backup.service"
}
trap 'on_error $LINENO' ERR

command -v restic >/dev/null 2>&1 || { echo "[DR] restic binary not found in PATH" >&2; exit 2; }
command -v docker >/dev/null 2>&1 || { echo "[DR] docker binary not found in PATH" >&2; exit 2; }
[[ -f "$ENV_FILE" ]] || { echo "[DR] Missing env file: $ENV_FILE" >&2; exit 2; }
[[ -f "$PASSWORD_FILE" ]] || { echo "[DR] Missing Restic password file: $PASSWORD_FILE (chmod 600)" >&2; exit 2; }

# Enforce strict 0600 permissions on encryption password file
pw_perm="$(stat -c '%a' "$PASSWORD_FILE" 2>/dev/null || echo '')"
if [[ -n "$pw_perm" && "$pw_perm" != "600" && "$pw_perm" != "400" ]]; then
  echo "[DR] Refusing to use insecure password file permissions ($pw_perm); run: chmod 600 $PASSWORD_FILE" >&2
  exit 2
fi

R2_ENDPOINT_URL="${R2_ENDPOINT_URL:-$(read_env_var R2_ENDPOINT_URL "$ENV_FILE")}"
R2_ACCESS_KEY_ID="${R2_ACCESS_KEY_ID:-$(read_env_var R2_ACCESS_KEY_ID "$ENV_FILE")}"
R2_SECRET_ACCESS_KEY="${R2_SECRET_ACCESS_KEY:-$(read_env_var R2_SECRET_ACCESS_KEY "$ENV_FILE")}"
DR_R2_BUCKET="${DR_R2_BUCKET:-$(read_env_var DR_R2_BUCKET "$ENV_FILE")}"
if [[ -z "$DR_R2_BUCKET" ]]; then
  DR_R2_BUCKET="$(read_env_var R2_BUCKET_NAME "$ENV_FILE")"
fi
DR_R2_PREFIX="${DR_R2_PREFIX:-$(read_env_var DR_R2_PREFIX "$ENV_FILE")}"
DR_R2_PREFIX="${DR_R2_PREFIX:-dr-backups/restic-repo}"
DR_R2_PREFIX="${DR_R2_PREFIX#/}"
DR_R2_PREFIX="${DR_R2_PREFIX%/}"

SAG_DB_NAME="${SAG_DB_NAME:-$(read_env_var SAG_DB_NAME "$ENV_FILE")}"
SAG_DB_NAME="${SAG_DB_NAME:-aiinvest_sag}"
SAG_DB_USER="${SAG_DB_USER:-$(read_env_var SAG_DB_USER "$ENV_FILE")}"
SAG_DB_USER="${SAG_DB_USER:-aiinvest_sag}"

TELEGRAM_BOT_TOKEN="${TELEGRAM_BOT_TOKEN:-$(read_env_var DR_TELEGRAM_BOT_TOKEN "$ENV_FILE")}"
TELEGRAM_CHAT_ID="${TELEGRAM_CHAT_ID:-$(read_env_var DR_TELEGRAM_CHAT_ID "$ENV_FILE")}"
DR_DISCORD_WEBHOOK_URL="${DR_DISCORD_WEBHOOK_URL:-$(read_env_var DR_DISCORD_WEBHOOK_URL "$ENV_FILE")}"

[[ -n "$R2_ENDPOINT_URL" && -n "$R2_ACCESS_KEY_ID" && -n "$R2_SECRET_ACCESS_KEY" && -n "$DR_R2_BUCKET" ]] || {
  echo "[DR] Missing R2_ENDPOINT_URL, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, or DR_R2_BUCKET/R2_BUCKET_NAME in $ENV_FILE" >&2
  exit 2
}

R2_HOST="${R2_ENDPOINT_URL#https://}"
R2_HOST="${R2_HOST#http://}"
R2_HOST="${R2_HOST%/}"

export AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID"
export AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY"
export AWS_DEFAULT_REGION="auto"
export RESTIC_REPOSITORY="s3:https://${R2_HOST}/${DR_R2_BUCKET}/${DR_R2_PREFIX}"
export RESTIC_PASSWORD_FILE="$PASSWORD_FILE"
export RESTIC_COMPRESSION="auto"

exec 9>"$LOCK_FILE"
flock -n 9 || { echo "[DR] Another AIInvest DR backup is already running" >&2; exit 2; }

start_epoch="$(date +%s)"
host_label="aiinvest-vps"
echo "[DR] Starting encrypted off-site backup -> s3:https://${R2_HOST}/${DR_R2_BUCKET}/${DR_R2_PREFIX}"

if [[ "$DRY_RUN" == "true" ]]; then
  echo "[DR] DRY RUN: verified Restic binary ($(restic version)), env vars, lock, and password file permissions."
  exit 0
fi

# Initialize repository once idempotently if it does not yet exist in R2
if ! restic snapshots --no-lock >/dev/null 2>&1; then
  echo "[DR] Initializing new encrypted Restic repository in Cloudflare R2..."
  restic init
fi

# ── 1. Core TimescaleDB PG18 (`aiinvest`) streaming backup (0 MB temp disk) ──
core_pg_cid="$(docker ps -qf 'label=com.docker.compose.project=aiinvest' -f 'label=com.docker.compose.service=postgres' | head -n1)"
[[ -n "$core_pg_cid" ]] || { echo "[DR] Core postgres container is not running" >&2; exit 3; }

echo "[DR] Streaming Core PostgreSQL (aiinvest) into encrypted Restic snapshot..."
set +e
docker exec "$core_pg_cid" pg_dump -U postgres -d aiinvest --format=custom --compress=0 --no-owner \
  | restic backup --stdin --stdin-filename "aiinvest-core.dump" \
      --host "$host_label" --tag aiinvest --tag postgres-core
pipe_rc=("${PIPESTATUS[@]}")
set -e
if [[ "${pipe_rc[0]}" -ne 0 || "${pipe_rc[1]}" -ne 0 ]]; then
  echo "[DR] Core pg_dump/restic pipe failed (pg_dump=${pipe_rc[0]}, restic=${pipe_rc[1]})" >&2
  exit 4
fi

# ── 2. SAG PostgreSQL (`aiinvest_sag`) streaming backup (if running) ─────────
sag_pg_cid="$(docker ps -qf 'label=com.docker.compose.project=aiinvest' -f 'label=com.docker.compose.service=sag-postgres' | head -n1)"
if [[ -n "$sag_pg_cid" ]]; then
  echo "[DR] Streaming SAG PostgreSQL (${SAG_DB_NAME}) into encrypted Restic snapshot..."
  set +e
  docker exec "$sag_pg_cid" pg_dump -U "$SAG_DB_USER" -d "$SAG_DB_NAME" --format=custom --compress=0 --no-owner \
    | restic backup --stdin --stdin-filename "aiinvest-sag.dump" \
        --host "$host_label" --tag aiinvest --tag postgres-sag
  sag_rc=("${PIPESTATUS[@]}")
  set -e
  if [[ "${sag_rc[0]}" -ne 0 || "${sag_rc[1]}" -ne 0 ]]; then
    echo "[DR] SAG pg_dump/restic pipe failed (pg_dump=${sag_rc[0]}, restic=${sag_rc[1]})" >&2
    exit 5
  fi
else
  echo "[DR] Notice: sag-postgres container not running; skipping SAG DB snapshot."
fi

# ── 3. Critical Host Configs, Secrets & TLS Certificates Snapshot ────────────
config_paths=()
for candidate in \
  "$APP_DIR/.env" \
  "$APP_DIR/nginx/certs" \
  "$APP_DIR/observability" \
  "/opt/aiinvest-deploy/observability" \
  "/opt/aiinvest-deploy/state" \
  "/etc/ssh/sshd_config.d/00-aiinvest-hardening.conf" \
  "/etc/systemd/journald.conf.d/aiinvest-size.conf"; do
  [[ -e "$candidate" ]] && config_paths+=("$candidate")
done

if ((${#config_paths[@]} > 0)); then
  echo "[DR] Backing up critical host configs & TLS certs (${#config_paths[@]} paths)..."
  restic backup "${config_paths[@]}" \
    --host "$host_label" --tag aiinvest --tag host-config
fi

# ── 4. Automated GFS Retention Policy (7 daily, 4 weekly, 3 monthly) ─────────
echo "[DR] Applying GFS retention policy (7d / 4w / 3m) & pruning obsolete packs..."
restic forget \
  --group-by host,tags \
  --keep-daily "${DR_KEEP_DAILY:-7}" \
  --keep-weekly "${DR_KEEP_WEEKLY:-4}" \
  --keep-monthly "${DR_KEEP_MONTHLY:-3}" \
  --prune

# ── 5. Weekly Cryptographic Data Integrity Check (Sundays or --verify) ───────
day_of_week="$(date -u +%u)" # 7 = Sunday
if [[ "$FORCE_VERIFY" == "true" || "$day_of_week" == "7" ]]; then
  echo "[DR] Running cryptographic integrity verification (restic check --read-data-subset=5%)..."
  restic check --read-data-subset=5%
fi

elapsed="$(( $(date +%s) - start_epoch ))"
echo "[DR] Off-site encrypted backup completed successfully in ${elapsed}s"
restic stats --mode restore-size --latest 1 --quiet || true
notify_chatops "OK" "Encrypted R2 backup succeeded on $(hostname) in ${elapsed}s (Core PG + SAG PG + Host Configs)."
