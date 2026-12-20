# AIInvest — Zero-Downtime Rollout & Lean Rust/Go Observability Architecture

This runbook documents the production rollout architecture (Module 4) and the lean Rust/Go observability stack (Module 5) designed for AIInvest's single-VPS footprint (`2 vCPU / 5.8 GiB RAM`).

## 1. Zero-Downtime Rolling Surge (`maxSurge=1, maxUnavailable=0`)

Instead of recreating `backend` and `frontend` in-place (which causes 502/503 outages while Node.js/Next.js boots), `scripts/deploy-vps.sh` performs a Kubernetes-style rolling surge directly on Docker Compose + hardened Nginx (`11 MiB` RAM):

```mermaid
flowchart LR
  CF["Cloudflare Edge"] --> NGX["Nginx 1.30 (11 MiB)\nproxy_next_upstream failover"]
  NGX -->|1. Live traffic| OLD["backend vOld (Healthy)"]
  NGX -.->|3. nginx -s reload| NEW["backend vNew (/api/ready = 200)"]
  OLD -->|4. SIGTERM -> /api/ready=503\nConnection: close + 2s drain| DRAIN["Graceful Exit\n(0 dropped requests)"]
  NEW -->|5. Final nginx -s reload| LIVE["100% Traffic on vNew"]
```

### Liveness vs Readiness Probes
- **Liveness (`GET /api/health`)**: Confirms the Node.js event loop is alive.
- **Readiness (`GET /api/ready`)**: Returns `200 { status: "ready", checks: { postgres: "ok" } }` only when PostgreSQL responds to a fast `SELECT 1` AND the process is not draining. On `SIGTERM`/`SIGINT`, it immediately flips to `503 { status: "draining" }` and adds `Connection: close` so Nginx keepalive connections drain cleanly before `server.close()` and `prisma.$disconnect()`.
- **Nginx Safety**: `proxy_next_upstream error timeout invalid_header http_502 http_503 http_504` automatically fails over idempotent requests during container swap while intentionally omitting `non_idempotent` so `POST` orders or billing webhooks are never replayed.
- **Nginx Zero-Restart**: `rollout_nginx_safely` compares the running container's image ID against the target release image ID and executes `nginx -t && nginx -s reload` instead of restarting Nginx whenever the Nginx image itself did not change.

---

## 2. Lean Rust & Go Observability Stack (`--profile observability`)

Traditional JVM/Node observability stacks (ELK + Prometheus + Grafana + Jaeger) consume `4–8 GiB RAM`. AIInvest uses an opt-in **100% Rust & Go** stack (`~261 MB` total images, `~180–300 MiB` active RAM, strict 7-day retention, **0 public ports**):

```mermaid
flowchart LR
  BE["aiinvest-backend\nOpenTelemetry SDK (OTLP/HTTP)\nStructured JSON Logs (trace_id)"] -->|OTLP Traces & Metrics| O2["OpenObserve v1.2.0 (Rust)\n127.0.0.1:5080 | mem 512m | 7d retention"]
  SOCK["/var/run/docker.sock:ro"] --> VEC["Vector 0.64 (Rust)\nVRL JSON Parser + gzip batch"]
  VEC -->|HTTP JSON gzip| O2
  SOCK --> BA["Beszel Agent 0.21.2 (Go)\nUnix Socket: /beszel_socket/beszel.sock"]
  BA -->|Zero open ports| BH["Beszel Hub 0.21.2 (Go)\n127.0.0.1:8090 | CPU/RAM/Disk Alerts"]
```

### Enabling on the VPS (Opt-In)
1. Append observability settings to `/opt/aiinvest/.env` (use a strong password for `OPENOBSERVE_ROOT_PASSWORD`):
   ```bash
   LOG_FORMAT=json
   OPENOBSERVE_ROOT_EMAIL=admin@aiinvest.local
   OPENOBSERVE_ROOT_PASSWORD=<strong-random-password>
   OPENOBSERVE_RETENTION_DAYS=7
   # Generate Basic token: printf '%s:%s' "$OPENOBSERVE_ROOT_EMAIL" "$OPENOBSERVE_ROOT_PASSWORD" | base64 -w0
   OTEL_EXPORTER_OTLP_ENDPOINT=http://openobserve:5080/api/default
   OTEL_EXPORTER_OTLP_HEADERS=Authorization=Basic <base64_email_password>
   ```
2. Start the opt-in observability profile (without touching live Postgres/Redis):
   ```bash
   cd /opt/aiinvest
   docker compose --env-file .env --profile research --profile observability \
     -f docker-compose.yml -f docker-compose.prod-vps.yml -f docker-compose.observability.yml \
     up -d openobserve vector beszel beszel-agent
   ```
3. Access both dashboards privately from your laptop via SSH local port-forwarding (never expose `5080` or `8090` on the public firewall):
   ```bash
   ssh -N -L 5080:127.0.0.1:5080 -L 8090:127.0.0.1:8090 root@180.93.125.46
   ```
   - **OpenObserve (Logs, Metrics, Distributed Traces):** `http://127.0.0.1:5080`
   - **Beszel (Host CPU/RAM/Disk & Docker Containers + Telegram/Discord Alerts):** `http://127.0.0.1:8090` (When adding the local host in Beszel UI, set **Host/IP** to `/beszel_socket/beszel.sock`, paste the generated public key into `BESZEL_AGENT_KEY` in `/opt/aiinvest/.env`, and recreate `beszel-agent`).

---

## 3. Safe VPS Disk Hygiene (`journald` Cap)

To prevent uncapped systemd logs from consuming VPS root disk space (observed at `578 MB` during audit), cap `journald` safely to `150 MB`:

```bash
mkdir -p /etc/systemd/journald.conf.d
printf '[Journal]\nSystemMaxUse=150M\nMaxRetentionSec=14day\n' > /etc/systemd/journald.conf.d/aiinvest-size.conf
systemctl restart systemd-journald
journalctl --vacuum-size=150M
```
