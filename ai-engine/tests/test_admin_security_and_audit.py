"""4-Layer Seam & Adversarial Tests for AI Engine Admin HMAC Actor Signature & Audit Ledger."""

from __future__ import annotations

import hashlib
import hmac
import time
import uuid

import httpx
import pytest

from app.eval.audit_trail import AuditTrailEngine
from app.infrastructure.monitoring.monitoring import monitoring_svc
from app.main import app


def _make_actor_headers(
    secret: str,
    actor_id: str = "usr-quant-01",
    role: str = "QUANT_OPS",
    action: str = "QUANT_TRIGGER_DAILY_PIPELINE",
    ts: int | None = None,
    jti: str | None = None,
) -> dict[str, str]:
    issued = ts if ts is not None else int(time.time())
    nonce = jti or str(uuid.uuid4())
    context = f"{actor_id}|{role}|{action}|{issued}|{nonce}"
    sig = hmac.new(secret.encode("utf-8"), context.encode("utf-8"), hashlib.sha256).hexdigest()
    return {
        "X-Admin-Token": secret,
        "X-Admin-Actor-Context": context,
        "X-Admin-Actor-Signature": sig,
    }


@pytest.mark.asyncio
async def test_admin_asgi_accepts_valid_hmac_actor_and_rejects_replay_or_tamper(monkeypatch):
    secret = "prod-grade-ai-engine-hmac-secret-32b"
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("AI_ENGINE_ADMIN_TOKEN", secret)

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        # 1. Missing X-Admin-Token in production -> 401
        r_unauth = await client.get("/api/admin/jobs")
        assert r_unauth.status_code == 401

        # 2. Valid HMAC actor signature on Dry-Run pipeline trigger -> 200 + echoes actor_id
        fixed_jti = f"jti-{uuid.uuid4()}"
        headers = _make_actor_headers(secret, actor_id="admin-lead-99", jti=fixed_jti)
        r_ok = await client.post("/api/admin/daily-pipeline/trigger?dry_run=true", headers=headers)
        assert r_ok.status_code == 200
        body = r_ok.json()
        assert body["dry_run"] is True
        assert body["actor_id"] == "admin-lead-99"

        # 3. Replaying exact same jti -> 409 Conflict
        r_replay = await client.post("/api/admin/daily-pipeline/trigger?dry_run=true", headers=headers)
        assert r_replay.status_code == 409

        # 4. Expired timestamp (> 60s skew) -> 401
        stale_headers = _make_actor_headers(secret, ts=int(time.time()) - 180)
        r_stale = await client.get("/api/admin/jobs", headers=stale_headers)
        assert r_stale.status_code == 401

        # 5. Tampered signature -> 401
        bad_headers = _make_actor_headers(secret)
        bad_headers["X-Admin-Actor-Signature"] = "0" * 64
        r_bad = await client.get("/api/admin/jobs", headers=bad_headers)
        assert r_bad.status_code == 401


def test_audit_trail_marks_degraded_and_alerts_when_db_unavailable(monkeypatch):
    import app.infrastructure.database.pg_pool as pg_pool

    def _broken_conn():
        raise RuntimeError("simulated_pg_outage")

    monkeypatch.setattr(pg_pool, "get_conn", _broken_conn)
    monitoring_svc.clear_alerts()

    engine = AuditTrailEngine(db_url="postgresql://invalid:5432/none")
    assert engine.degraded is False

    h = engine.log_event("admin:test", "TEST_EVENT", {"k": "v"})
    assert len(h) == 64
    assert engine.degraded is True
    assert engine.degraded_in_memory_count == 1
    assert "simulated_pg_outage" in (engine.last_persistence_error or "")

    recent_crit = monitoring_svc.get_recent(limit=5, severity="CRITICAL", source="audit_trail")
    assert len(recent_crit) >= 1
