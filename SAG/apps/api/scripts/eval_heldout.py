"""Held-out evaluation runner for SAG Research Chat (`/api/v1/research-chat/stream`).

Runs the 40 held-out questions in `tests/eval/heldout_questions.yaml` through the real
FastAPI ASGI endpoint (or a live/tunneled `--base-url`) using exact Continuum BFF headers,
and writes JSONL telemetry + blindspots + answers OUTSIDE the repository (Rule 03).

Usage:
    python scripts/eval_heldout.py \\
        --out "C:/path/to/scratch/eval_runs/baseline.jsonl" \\
        [--base-url http://127.0.0.1:8001] \\
        [--sector BANKING] [--dimension future_outlook] [--limit 5]
"""

from __future__ import annotations

import argparse
import asyncio
import json
import math
import statistics
import sys
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

_HERE = Path(__file__).resolve()
_APP_ROOT = _HERE.parent.parent  # SAG/apps/api
_REPO_ROOT = _APP_ROOT.parents[2]
if str(_APP_ROOT) not in sys.path:
    sys.path.insert(0, str(_APP_ROOT))

import httpx  # noqa: E402
import yaml  # noqa: E402

from sag_api.core.config import settings  # noqa: E402

DEFAULT_FIXTURE = _APP_ROOT / "tests" / "eval" / "heldout_questions.yaml"


def _percentile(values: list[float], pct: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = max(0, min(len(ordered) - 1, math.ceil((pct / 100.0) * len(ordered)) - 1))
    return float(ordered[idx])


def _load_questions(
    fixture_path: Path,
    *,
    sector: str | None = None,
    dimension: str | None = None,
    limit: int | None = None,
) -> list[dict[str, Any]]:
    raw = yaml.safe_load(fixture_path.read_text(encoding="utf-8")) or {}
    items = list(raw.get("questions") or [])
    if sector:
        sec_up = sector.strip().upper()
        items = [q for q in items if str(q.get("sector") or "").upper() == sec_up]
    if dimension:
        dim_lo = dimension.strip().lower()
        items = [q for q in items if str(q.get("dimension") or "").lower() == dim_lo]
    if limit is not None and limit > 0:
        items = items[:limit]
    return items


def _parse_sse_events(raw_body: str) -> list[tuple[str, Any]]:
    events: list[tuple[str, Any]] = []
    event_name = "message"
    data_lines: list[str] = []
    for raw_line in raw_body.splitlines():
        line = raw_line.rstrip("\r")
        if not line:
            if data_lines:
                payload_text = "\n".join(data_lines)
                try:
                    payload: Any = json.loads(payload_text)
                except json.JSONDecodeError:
                    payload = payload_text
                events.append((event_name, payload))
                event_name = "message"
                data_lines = []
            continue
        if line.startswith(":"):
            continue
        if line.startswith("event:"):
            event_name = line.split(":", 1)[1].strip() or "message"
        elif line.startswith("data:"):
            data_lines.append(line.split(":", 1)[1].lstrip())
    if data_lines:
        payload_text = "\n".join(data_lines)
        try:
            payload = json.loads(payload_text)
        except json.JSONDecodeError:
            payload = payload_text
        events.append((event_name, payload))
    return events


def _build_bff_headers(org_id: str, user_id: str) -> dict[str, str]:
    token = (settings.bff_service_token or "").strip()
    if not token:
        raise RuntimeError(
            "SAG_BFF_SERVICE_TOKEN is empty; configure it before running eval_heldout.py."
        )
    return {
        "X-SAG-BFF-Service-Token": token,
        "X-Continuum-User-Id": user_id,
        "X-Continuum-Organization-Id": org_id,
        "X-Continuum-Project-Id": "all",
        "X-Continuum-Security-Partition": "all",
        "X-Continuum-Allowed-Project-Ids": "*",
        "Content-Type": "application/json",
    }


def _extract_record(
    question: dict[str, Any],
    *,
    status_code: int,
    raw_body: str,
    elapsed_ms: float,
    error: str | None = None,
) -> dict[str, Any]:
    events = _parse_sse_events(raw_body) if raw_body else []
    deltas: list[str] = []
    stages: list[dict[str, Any]] = []
    done_payload: dict[str, Any] = {}
    stream_errors: list[Any] = []

    for evt, payload in events:
        if evt == "delta" and isinstance(payload, dict):
            deltas.append(str(payload.get("delta") or payload.get("text") or ""))
        elif evt == "stage" and isinstance(payload, dict):
            stages.append(payload)
        elif evt == "done" and isinstance(payload, dict):
            done_payload = payload
        elif evt == "error":
            stream_errors.append(payload)

    metadata = done_payload.get("metadata") if isinstance(done_payload.get("metadata"), dict) else {}
    answer = str(done_payload.get("answer") or "".join(deltas))
    telemetry = metadata.get("telemetry") if isinstance(metadata.get("telemetry"), dict) else {}
    blindspots = list(metadata.get("declared_blindspots") or [])
    follow_ups = list(metadata.get("follow_up_suggestions") or [])
    calc_traces = list(metadata.get("calculator_traces") or [])
    scenario_traces = list(metadata.get("scenario_traces") or [])

    stage7_warnings = [
        b
        for b in blindspots
        if any(
            code in str(b)
            for code in (
                "UNSUPPORTED_NUMERIC_CLAIM",
                "UNCITED_NUMERIC_CLAIM",
                "HALLUCINATED_CITATION_ID",
                "UNVERIFIED_CLAIM",
            )
        )
    ]

    input_tokens = int(telemetry.get("input_tokens") or telemetry.get("prompt_tokens") or 0)
    cached_tokens = int(telemetry.get("cached_tokens") or 0)
    cache_hit_ratio = (cached_tokens / input_tokens) if input_tokens > 0 else 0.0
    rounds_cache = list(telemetry.get("round_cache_metrics") or [])
    llm_calls = int(
        telemetry.get("llm_calls")
        or telemetry.get("agent_turns")
        or telemetry.get("llm_call_count")
        or len(rounds_cache)
        or telemetry.get("synthesis_calls")
        or 0
    )
    cost_usd = float(telemetry.get("estimated_cost_usd") or telemetry.get("cost_usd") or 0.0)

    return {
        "id": question["id"],
        "sector": question["sector"],
        "dimension": question["dimension"],
        "ticker": question["ticker"],
        "mode": question.get("mode", "GENERAL"),
        "query": question["query"],
        "grading_criteria": list(question.get("grading_criteria") or []),
        "status_code": status_code,
        "error": error or (json.dumps(stream_errors, ensure_ascii=False) if stream_errors else None),
        "elapsed_ms": round(elapsed_ms, 1),
        "telemetry": telemetry,
        "summary_metrics": {
            "input_tokens": input_tokens,
            "cached_tokens": cached_tokens,
            "cache_hit_ratio": round(cache_hit_ratio, 4),
            "llm_calls": llm_calls,
            "estimated_cost_usd": round(cost_usd, 6),
            "stage7_warning_count": len(stage7_warnings),
            "has_scenario_badge": "[SCEN-" in answer or len(scenario_traces) > 0,
            "calc_trace_count": len(calc_traces),
            "scenario_trace_count": len(scenario_traces),
            "followup_count": len(follow_ups),
        },
        "declared_blindspots": blindspots,
        "stage7_warnings": stage7_warnings,
        "follow_up_suggestions": follow_ups,
        "calculator_traces_count": len(calc_traces),
        "scenario_traces_count": len(scenario_traces),
        "stages_count": len(stages),
        "answer": answer,
        "timestamp_utc": datetime.now(UTC).isoformat(),
    }


def _summarize(records: list[dict[str, Any]]) -> dict[str, Any]:
    ok = [r for r in records if r["status_code"] == 200 and not r["error"]]
    costs = [r["summary_metrics"]["estimated_cost_usd"] for r in ok]
    caches = [r["summary_metrics"]["cache_hit_ratio"] for r in ok if r["summary_metrics"]["input_tokens"] > 0]
    calls = [float(r["summary_metrics"]["llm_calls"]) for r in ok if r["summary_metrics"]["llm_calls"] > 0]
    latencies_s = [r["elapsed_ms"] / 1000.0 for r in ok]
    stage7_flagged = sum(1 for r in ok if r["summary_metrics"]["stage7_warning_count"] > 0)
    future_rows = [r for r in ok if r["dimension"] == "future_outlook"]
    future_with_scen = sum(1 for r in future_rows if r["summary_metrics"]["has_scenario_badge"])

    return {
        "total": len(records),
        "succeeded": len(ok),
        "failed": len(records) - len(ok),
        "K5_avg_cost_usd": round(statistics.mean(costs), 6) if costs else 0.0,
        "K6_avg_cache_hit_ratio": round(statistics.mean(caches), 4) if caches else 0.0,
        "K7_p95_llm_calls": round(_percentile(calls, 95), 2) if calls else 0.0,
        "K8_p95_latency_s": round(_percentile(latencies_s, 95), 2) if latencies_s else 0.0,
        "K9_stage7_flagged_turns": stage7_flagged,
        "K12_future_scen_ratio": round(future_with_scen / len(future_rows), 4) if future_rows else 0.0,
    }


async def run_eval(
    *,
    fixture_path: Path,
    out_path: Path,
    base_url: str | None,
    org_id: str,
    user_id: str,
    as_of_date: str | None,
    sector: str | None,
    dimension: str | None,
    limit: int | None,
    timeout_s: float,
) -> dict[str, Any]:
    questions = _load_questions(fixture_path, sector=sector, dimension=dimension, limit=limit)
    headers = _build_bff_headers(org_id=org_id, user_id=user_id)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    client_kwargs: dict[str, Any] = {"timeout": httpx.Timeout(timeout_s)}
    if base_url:
        client_kwargs["base_url"] = base_url.rstrip("/")
    else:
        from sag_api.main import create_app

        app = create_app()
        client_kwargs["transport"] = httpx.ASGITransport(app=app)
        client_kwargs["base_url"] = "http://sag-eval.local"

    records: list[dict[str, Any]] = []
    async with httpx.AsyncClient(**client_kwargs) as client:
        with out_path.open("w", encoding="utf-8") as fh:
            for idx, q in enumerate(questions, 1):
                body: dict[str, Any] = {
                    "query": q["query"],
                    "ticker": q["ticker"],
                    "mode": q.get("mode", "GENERAL"),
                    "memory_mode": "incognito",
                    "session_id": f"eval-heldout-{q['id'].lower()}",
                }
                if as_of_date:
                    body["as_of_date"] = as_of_date
                t0 = time.perf_counter()
                try:
                    resp = await client.post(
                        "/api/v1/research-chat/stream",
                        headers=headers,
                        json=body,
                    )
                    elapsed_ms = (time.perf_counter() - t0) * 1000.0
                    rec = _extract_record(
                        q,
                        status_code=resp.status_code,
                        raw_body=resp.text,
                        elapsed_ms=elapsed_ms,
                    )
                except Exception as exc:
                    elapsed_ms = (time.perf_counter() - t0) * 1000.0
                    rec = _extract_record(
                        q,
                        status_code=0,
                        raw_body="",
                        elapsed_ms=elapsed_ms,
                        error=f"{type(exc).__name__}: {exc}",
                    )
                records.append(rec)
                fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
                fh.flush()
                print(
                    f"[{idx:02d}/{len(questions):02d}] {q['id']} ({q['ticker']}) "
                    f"status={rec['status_code']} ms={rec['elapsed_ms']} "
                    f"cost=${rec['summary_metrics']['estimated_cost_usd']:.5f} "
                    f"calls={rec['summary_metrics']['llm_calls']} "
                    f"cache={rec['summary_metrics']['cache_hit_ratio']:.2%}"
                )

    summary = _summarize(records)
    print("\n=== HELD-OUT EVAL SUMMARY ===")
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return summary


def _parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Run SAG held-out evaluation suite via ASGI/HTTP.")
    parser.add_argument("--fixture", type=Path, default=DEFAULT_FIXTURE)
    parser.add_argument("--out", type=Path, required=True, help="Output JSONL path (must be outside repo).")
    parser.add_argument("--allow-in-repo", action="store_true", help="Allow writing output inside repo.")
    parser.add_argument("--base-url", type=str, default=None, help="Optional live/tunneled SAG base URL.")
    parser.add_argument("--org-id", type=str, default="aiinvest-default")
    parser.add_argument("--user-id", type=str, default="eval-heldout-runner")
    parser.add_argument("--as-of-date", type=str, default=None)
    parser.add_argument("--sector", type=str, default=None)
    parser.add_argument("--dimension", type=str, default=None)
    parser.add_argument("--limit", type=int, default=None)
    parser.add_argument("--timeout", type=float, default=180.0)
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = _parse_args(argv)
    resolved_out = args.out.resolve()
    if not args.allow_in_repo:
        try:
            resolved_out.relative_to(_REPO_ROOT.resolve())
        except ValueError:
            pass
        else:
            raise SystemExit(
                f"Refusing to write eval output inside repository ({resolved_out}); "
                "pass an external scratch path (Rule 03) or --allow-in-repo."
            )
    asyncio.run(
        run_eval(
            fixture_path=args.fixture,
            out_path=resolved_out,
            base_url=args.base_url,
            org_id=args.org_id,
            user_id=args.user_id,
            as_of_date=args.as_of_date,
            sector=args.sector,
            dimension=args.dimension,
            limit=args.limit,
            timeout_s=args.timeout,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
