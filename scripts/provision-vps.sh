#!/usr/bin/env bash
# ==============================================================================
# AIInvest — Reproducible Ubuntu 24.04 VPS Provisioning Script (Lightweight IaC)
# ==============================================================================
# Idempotently hardens and prepares a fresh Ubuntu 24.04 LTS server to run the
# complete AIInvest production stack (Modules 1-6):
#   1. Systemd journald 150M disk cap
#   2. Hardened OpenSSH (`00-aiinvest-hardening.conf` — verified via `sshd -t`)
#   3. UFW firewall (default deny incoming, SSH 22/tcp only; Nginx uses Docker)
#   4. Docker Engine + Docker Compose v2/v5 plugin
#   5. Tailscale (Go — zero-trust private mesh for Observability dashboards)
#   6. Restic v0.20.0 (Go — SHA256-verified static binary for R2 DR backups)
#   7. Systemd daily DR backup timer (`aiinvest-dr-backup.timer`)
#   8. Directory skeleton (`/opt/aiinvest`, `/opt/aiinvest-deploy`, backups)
#
# Usage:
#   sudo bash scripts/provision-vps.sh --check   # Read-only compliance audit
#   sudo bash scripts/provision-vps.sh --apply   # Idempotent provisioning
# ==============================================================================
set -Eeuo pipefail

MODE="${1:---check}"
RESTIC_VERSION="0.20.0"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

if [[ "$MODE" != "--check" && "$MODE" != "--apply" ]]; then
  echo "Usage: $0 [--check | --apply]" >&2
  exit 2
fi

check_step() {
  local label="$1"
  shift
  if "$@" >/dev/null 2>&1; then
    printf '  [OK]   %s\n' "$label"
  else
    printf '  [MISS] %s\n' "$label"
  fi
}

if [[ "$MODE" == "--check" ]]; then
  echo "=== AIInvest VPS Provisioning Compliance Check (Read-Only) ==="
  check_step "journald 150M cap (/etc/systemd/journald.conf.d/aiinvest-size.conf)" test -f /etc/systemd/journald.conf.d/aiinvest-size.conf
  check_step "SSH hardening (/etc/ssh/sshd_config.d/00-aiinvest-hardening.conf)" test -f /etc/ssh/sshd_config.d/00-aiinvest-hardening.conf
  check_step "UFW active" bash -c "ufw status 2>/dev/null | grep -q 'Status: active'"
  check_step "Docker Engine installed" command -v docker
  check_step "Docker Compose plugin installed" docker compose version
  check_step "Tailscale (Go) installed" command -v tailscale
  check_step "Restic (Go) installed" command -v restic
  check_step "DR backup script installed (/usr/local/sbin/aiinvest-dr-backup-r2.sh)" test -x /usr/local/sbin/aiinvest-dr-backup-r2.sh
  check_step "DR restore script installed (/usr/local/sbin/aiinvest-dr-restore.sh)" test -x /usr/local/sbin/aiinvest-dr-restore.sh
  check_step "DR systemd timer enabled (aiinvest-dr-backup.timer)" systemctl is-enabled aiinvest-dr-backup.timer
  check_step "Restic password file locked 0600 (/root/.aiinvest-restic-password)" bash -c "test -f /root/.aiinvest-restic-password && [[ \"\$(stat -c '%a' /root/.aiinvest-restic-password)\" == '600' ]]"
  exit 0
fi

[[ "$(id -u)" -eq 0 ]] || { echo "Run with sudo/root for --apply" >&2; exit 2; }

echo "=== 1/7 Configuring systemd journald 150M disk cap ==="
mkdir -p /etc/systemd/journald.conf.d
cat >/etc/systemd/journald.conf.d/aiinvest-size.conf <<'EOF'
[Journal]
SystemMaxUse=150M
MaxRetentionSec=14day
EOF
systemctl restart systemd-journald
journalctl --vacuum-size=150M >/dev/null || true

echo "=== 2/7 Hardening OpenSSH (key-only, AllowTcpForwarding no, post-quantum KEX) ==="
if [[ ! -f /etc/ssh/sshd_config.d/00-aiinvest-hardening.conf ]]; then
  cat >/etc/ssh/sshd_config.d/00-aiinvest-hardening.conf <<'EOF'
# AIInvest SSH hardening (IaC managed). First-match wins: must sort before 50-cloud-init.conf.
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
AuthenticationMethods publickey
PubkeyAuthentication yes
MaxAuthTries 3
LoginGraceTime 30
MaxStartups 10:30:60
X11Forwarding no
AllowAgentForwarding no
AllowTcpForwarding no
PermitTunnel no
ClientAliveInterval 300
ClientAliveCountMax 2
KexAlgorithms sntrup761x25519-sha512@openssh.com,curve25519-sha256,curve25519-sha256@libssh.org
MACs hmac-sha2-512-etm@openssh.com,hmac-sha2-256-etm@openssh.com,umac-128-etm@openssh.com
LogLevel VERBOSE
EOF
  sshd -t
  systemctl reload ssh || systemctl reload sshd
else
  echo "  Keeping existing /etc/ssh/sshd_config.d/00-aiinvest-hardening.conf"
fi

echo "=== 3/7 Ensuring base packages, UFW firewall & fail2ban ==="
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq ca-certificates curl gnupg bzip2 ufw fail2ban jq python3
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw allow 22/tcp comment 'SSH (key-only + fail2ban)' >/dev/null
ufw --force enable >/dev/null
systemctl enable --now fail2ban >/dev/null

echo "=== 4/7 Ensuring Docker Engine & Compose plugin ==="
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker >/dev/null

echo "=== 5/7 Ensuring Tailscale (Go) ==="
if ! command -v tailscale >/dev/null 2>&1; then
  curl -fsSL https://tailscale.com/install.sh | sh
fi
systemctl enable --now tailscaled >/dev/null

echo "=== 6/7 Installing SHA256-verified Restic v${RESTIC_VERSION} (Go) ==="
installed_restic="$(restic version 2>/dev/null | awk '{print $2}' || true)"
if [[ "$installed_restic" != "$RESTIC_VERSION" ]]; then
  tmp_dir="$(mktemp -d)"
  trap 'rm -rf "$tmp_dir"' EXIT
  archive="restic_${RESTIC_VERSION}_linux_amd64.bz2"
  base_url="https://github.com/restic/restic/releases/download/v${RESTIC_VERSION}"
  curl -fsSL "${base_url}/${archive}" -o "${tmp_dir}/${archive}"
  curl -fsSL "${base_url}/SHA256SUMS" -o "${tmp_dir}/SHA256SUMS"
  (cd "$tmp_dir" && grep " ${archive}\$" SHA256SUMS | sha256sum -c -)
  bunzip2 -c "${tmp_dir}/${archive}" >"${tmp_dir}/restic"
  install -m 0755 "${tmp_dir}/restic" /usr/local/bin/restic
  rm -rf "$tmp_dir"
  trap - EXIT
fi
restic version

echo "=== 7/7 Installing DR scripts, systemd daily timer & directory skeleton ==="
mkdir -p /opt/aiinvest /opt/aiinvest-deploy/{releases,state,observability} /opt/aiinvest-backups
chmod 700 /opt/aiinvest-backups /opt/aiinvest-deploy/state

install -m 0750 "$REPO_ROOT/scripts/dr-backup-r2.sh" /usr/local/sbin/aiinvest-dr-backup-r2.sh
install -m 0750 "$REPO_ROOT/scripts/dr-restore.sh" /usr/local/sbin/aiinvest-dr-restore.sh
install -m 0644 "$REPO_ROOT/infra/systemd/aiinvest-dr-backup.service" /etc/systemd/system/aiinvest-dr-backup.service
install -m 0644 "$REPO_ROOT/infra/systemd/aiinvest-dr-backup.timer" /etc/systemd/system/aiinvest-dr-backup.timer

systemctl daemon-reload
systemctl enable --now aiinvest-dr-backup.timer

echo "=== Provisioning complete! ==="
systemctl list-timers --no-pager aiinvest-dr-backup.timer || true
