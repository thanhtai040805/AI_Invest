# AIInvest — Disaster Recovery (3-2-1 Off-Site R2) & Reproducible VPS IaC

This runbook documents **Module 6** of AIInvest's DevOps architecture: automated zero-knowledge encrypted backups to **Cloudflare R2** using **Restic (Go)** and bare-metal VPS provisioning via idempotent shell IaC.

## 1. Recovery Objectives & 3-2-1 Backup Topology

- **RPO (Recovery Point Objective):** `<= 24 hours` (daily automated encrypted snapshots at `03:15 ICT / 20:15 UTC`, plus pre-migration local dumps on every schema deploy).
- **RTO (Recovery Time Objective):** `<= 15–20 minutes` on a fresh Ubuntu 24.04 VPS using `scripts/provision-vps.sh` + `scripts/dr-restore.sh`.
- **Idle Resource Cost:** **`0 MiB RAM`** (driven by native Linux `systemd` timer, not a resident daemon).

```mermaid
flowchart LR
  TIMER["systemd timer\n03:15 ICT daily (0 MB idle)"] --> SCRIPT["dr-backup-r2.sh\nNice=10 | IO best-effort | flock"]
  PG1["Core TimescaleDB PG18\npg_dump --compress=0"] -->|stdin stream 0MB temp| RESTIC["Restic v0.20.0 (Go)\nAES-256 + Poly1305 + zstd\n80-95% chunk dedup"]
  PG2["SAG PostgreSQL 16\npg_dump --compress=0"] -->|stdin stream 0MB temp| RESTIC
  CFG[".env + TLS certs +\nSSH hardening + Observability"] --> RESTIC
  RESTIC -->|HTTPS S3 API| R2["Cloudflare R2\ns3://.../dr-backups/restic-repo\nGFS: 7d / 4w / 3m + weekly check"]
```

> [!CAUTION]
> **Store Your Restic Encryption Password Off-VPS!**
> Restic encrypts every byte client-side with `/root/.aiinvest-restic-password` (`chmod 600`). Save a copy of that password in your personal Password Manager (1Password / Bitwarden / offline encrypted vault). If the VPS is destroyed and you lose that password, **Cloudflare R2 data cannot be decrypted by anyone**.

---

## 2. Day-2 Operations & Monthly Restore Drills

| Operation | Command (on VPS as `root`) |
|---|---|
| List all encrypted R2 snapshots | `/usr/local/sbin/aiinvest-dr-restore.sh list` |
| Run an on-demand backup + integrity check | `/usr/local/sbin/aiinvest-dr-backup-r2.sh --verify` |
| **Non-destructive Restore Drill** (decrypts latest DB dump & validates `pg_restore --list` without touching PROD!) | `/usr/local/sbin/aiinvest-dr-restore.sh verify` |
| Check next scheduled timer run & logs | `systemctl list-timers aiinvest-dr-backup.timer` / `journalctl -u aiinvest-dr-backup.service -n 50` |
| Audit VPS provisioning compliance (read-only) | `bash scripts/provision-vps.sh --check` |

---

## 3. Bare-Metal Disaster Rebuild (If VPS Is Destroyed)

1. Provision a fresh **Ubuntu 24.04 LTS** VPS (`>= 2 vCPU / 6 GiB RAM / 40+ GB NVMe`) with your ED25519 SSH key.
2. Clone the repo & run idempotent IaC provisioning:
   ```bash
   git clone https://github.com/thanhtai040805/AI_Invest.git /opt/aiinvest
   bash /opt/aiinvest/scripts/provision-vps.sh --apply
   ```
3. Place your saved Restic password in `/root/.aiinvest-restic-password` (`chmod 600`) and bootstrap R2 credentials temporarily in env vars (`R2_ENDPOINT_URL`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `DR_R2_BUCKET`).
4. Extract encrypted `.env`, TLS certs, and Observability configs from R2:
   ```bash
   /usr/local/sbin/aiinvest-dr-restore.sh restore-config latest /tmp/dr-recovered
   cp -a /tmp/dr-recovered/opt/aiinvest/.env /opt/aiinvest/.env && chmod 600 /opt/aiinvest/.env
   cp -a /tmp/dr-recovered/opt/aiinvest/nginx/certs /opt/aiinvest/nginx/
   ```
5. Start persistence containers (`postgres`, `redis`, `rabbitmq`, `sag-postgres`, `sag-qdrant`), then restore both databases directly from Cloudflare R2:
   ```bash
   /usr/local/sbin/aiinvest-dr-restore.sh restore-core latest --confirm-overwrite-aiinvest
   /usr/local/sbin/aiinvest-dr-restore.sh restore-sag  latest --confirm-overwrite-sag
   ```
6. Trigger the `Deploy to VPS` GitHub Actions workflow on the latest verified `main` SHA, point DNS A record to the new VPS IP, and connect Tailscale (`tailscale up --ssh=false --accept-dns=false`).
