"""TDD tests for P4: DNSE TradeExtra active order-flow accumulation and 42-session buyforce."""

from __future__ import annotations

from datetime import date
from types import SimpleNamespace

import pytest

from app.domain.services.quant.order_flow import (
    BUYFORCE_ORDER_FLOW_MIN_SESSIONS,
    OrderFlowAccumulator,
    classify_order_flow_side,
    compute_buyforce_42d,
)
from app.infrastructure.external_api.dnse import stream_hub


def test_classify_order_flow_side_handles_dnse_int_and_string_codes():
    assert classify_order_flow_side(1) == "buy"
    assert classify_order_flow_side("BUY") == "buy"
    assert classify_order_flow_side("B") == "buy"
    assert classify_order_flow_side(2) == "sell"
    assert classify_order_flow_side("SELL") == "sell"
    assert classify_order_flow_side("S") == "sell"
    assert classify_order_flow_side(0) == "unknown"
    assert classify_order_flow_side(None) == "unknown"
    assert classify_order_flow_side("") == "unknown"


def test_compute_buyforce_42d_enforces_42_session_gate_and_allows_over_100pct():
    assert BUYFORCE_ORDER_FLOW_MIN_SESSIONS == 42

    # 41 sessions -> NOT mature yet, stays on OHLC estimate
    immature = compute_buyforce_42d(
        [{"buy_active_vol": 150_000, "sell_active_vol": 100_000}] * 41
    )
    assert immature["mature"] is False
    assert immature["method"] == "ohlc_bvc_mfi_estimate"
    assert immature["buyforce_42d"] is None
    assert immature["sessions_available"] == 41

    # 42 sessions -> mature, ratio = 150 / 100 * 100 = 150.0% (> 100% scale preserved!)
    mature = compute_buyforce_42d(
        [{"buy_active_vol": 150_000, "sell_active_vol": 100_000}] * 42
    )
    assert mature["mature"] is True
    assert mature["method"] == "order_flow_42d"
    assert mature["buyforce_42d"] == pytest.approx(150.0, abs=1e-6)
    assert mature["sessions_available"] == 42


def test_order_flow_accumulator_and_stream_hub_trade_extra_integration(monkeypatch):
    acc = OrderFlowAccumulator()
    d = date(2026, 12, 2)
    assert acc.record("TCB", 10_000, 21_200.0, 1, d) == "buy"
    assert acc.record("TCB", 4_000, 21_150.0, 2, d) == "sell"
    assert acc.record("TCB", 2_000, 21_200.0, 0, d) == "unknown"

    sess_d, rows = acc.snapshot_rows()
    assert sess_d == d
    assert rows == [("TCB", d, 10_000, 4_000, 2_000, 212_000_000.0, 84_600_000.0, "dnse_trade_extra")]

    # Verify DnseStreamHub._on_trade_extra reads `quantity` and `side` from DNSE TradeExtra
    hub = stream_hub.DnseStreamHub()
    monkeypatch.setattr(stream_hub, "set_cache", lambda *a, **kw: None)
    monkeypatch.setattr(stream_hub, "push_to_list", lambda *a, **kw: None)
    monkeypatch.setattr(stream_hub, "publish_json", lambda *a, **kw: None)
    hub._on_trade_extra(SimpleNamespace(
        symbol="TCB",
        price=21.2,
        quantity=5_000,
        side=1,
        time="2026-12-02 10:15:00.000",
        receivedAt=1796181300.0,
    ))
    _, hub_rows = hub._order_flow.snapshot_rows()
    assert len(hub_rows) == 1
    assert hub_rows[0][0] == "TCB"
    assert hub_rows[0][2] == 5_000  # buy_active_vol
    assert hub_rows[0][3] == 0      # sell_active_vol


def test_order_flow_flush_uses_additive_delta_survives_restart_and_preserves_on_error(monkeypatch):
    from app.domain.services.quant import order_flow as of_mod
    from app.infrastructure.database import connection as db_conn_mod

    flushes: list[tuple[str, list[tuple]]] = []
    should_fail = {"commit": False}

    class _FakeCur:
        def close(self):
            pass

    class _FakeConn:
        def cursor(self):
            return _FakeCur()

        def commit(self):
            if should_fail["commit"]:
                raise RuntimeError("db timeout")

        def rollback(self):
            pass

        def close(self):
            pass

    def _fake_exec_values(cur, sql, rows, template=None, page_size=500):
        flushes.append((sql, list(rows)))

    monkeypatch.setattr(db_conn_mod, "get_raw_connection", lambda: _FakeConn())
    monkeypatch.setattr(of_mod, "execute_values", _fake_exec_values)

    d = date(2026, 12, 2)
    acc1 = OrderFlowAccumulator()
    acc1.record("TCB", 10_000, 21_000.0, 1, d)
    assert acc1.flush_to_db() == 1
    assert len(flushes) == 1
    sql1, rows1 = flushes[0]
    assert "GREATEST(" not in sql1
    assert "daily_order_flow.buy_active_vol + EXCLUDED.buy_active_vol" in sql1
    assert rows1[0][2] == 10_000  # first delta

    # Second flush after +3,000 shares sends ONLY delta (3,000), not cumulative 13,000
    acc1.record("TCB", 3_000, 21_100.0, 1, d)
    assert acc1.flush_to_db() == 1
    assert flushes[1][1][0][2] == 3_000

    # No new ticks -> no DB write
    assert acc1.flush_to_db() == 0
    assert len(flushes) == 2

    # Simulate commit failure -> unflushed delta MUST be preserved and retried on next flush
    acc1.record("TCB", 2_000, 21_200.0, 1, d)
    should_fail["commit"] = True
    with pytest.raises(RuntimeError, match="db timeout"):
        acc1.flush_to_db()
    should_fail["commit"] = False
    assert acc1.flush_to_db() == 1
    assert flushes[-1][1][0][2] == 2_000

    # Simulate process restart (fresh accumulator) -> sends 4,000 delta which DB adds to prior 15,000
    acc2 = OrderFlowAccumulator()
    acc2.record("TCB", 4_000, 21_300.0, 1, d)
    assert acc2.flush_to_db() == 1
    assert flushes[-1][1][0][2] == 4_000


def test_order_flow_side_diagnostic_matrix_classifies_aggressor_and_flushes_redis_delta(monkeypatch):
    acc = OrderFlowAccumulator()
    d = date(2026, 12, 2)

    # Normal book: bid 21,150 / ask 21,200
    acc.record("TCB", 1_000, 21_200.0, 1, d, best_bid=21_150.0, best_ask=21_200.0)  # buy|buy
    acc.record("TCB", 2_000, 21_150.0, 2, d, best_bid=21_150.0, best_ask=21_200.0)  # sell|sell
    acc.record("TCB", 500, 21_150.0, 1, d, best_bid=21_150.0, best_ask=21_200.0)    # buy|sell (disagree)
    acc.record("TCB", 300, 21_175.0, 1, d, best_bid=21_150.0, best_ask=21_200.0)    # buy|mid
    # Locked/crossed auction book -> ambiguous, not miscounted as buy/sell aggressor
    acc.record("TCB", 900, 21_200.0, 1, d, best_bid=21_200.0, best_ask=21_200.0)    # buy|ambiguous

    ops: list[tuple] = []

    class _FakePipe:
        def hincrby(self, key, field, amount):
            ops.append(("hincrby", key, field, amount))

        def expire(self, key, ttl):
            ops.append(("expire", key, ttl))

        def execute(self):
            ops.append(("execute",))

    class _FakeRedis:
        def pipeline(self):
            return _FakePipe()

    flushed_fields = acc.flush_side_diag_to_redis(redis_client=_FakeRedis())
    assert flushed_fields == 5
    hincrs = {(item[1], item[2]): item[3] for item in ops if item[0] == "hincrby"}
    assert hincrs[("order_flow:side_diag:2026-12-02", "buy|buy")] == 1_000
    assert hincrs[("order_flow:side_diag:2026-12-02", "sell|sell")] == 2_000
    assert hincrs[("order_flow:side_diag:2026-12-02", "buy|sell")] == 500
    assert hincrs[("order_flow:side_diag:2026-12-02", "buy|mid")] == 300
    assert hincrs[("order_flow:side_diag:2026-12-02", "buy|ambiguous")] == 900
    assert ("expire", "order_flow:side_diag:2026-12-02", 14 * 86400) in ops

    # No new ticks -> second flush is a no-op
    ops.clear()
    assert acc.flush_side_diag_to_redis(redis_client=_FakeRedis()) == 0
    assert ops == []

    # Integration with DnseStreamHub._on_trade_extra using cached _orderbooks
    hub = stream_hub.DnseStreamHub()
    hub._orderbooks["TCB"] = {
        "bids": [{"price": 21_100.0, "volume": 5000}, {"price": 21_150.0, "volume": 1000}],
        "asks": [{"price": 21_250.0, "volume": 3000}, {"price": 21_200.0, "volume": 2000}],
    }
    monkeypatch.setattr(stream_hub, "set_cache", lambda *a, **kw: None)
    monkeypatch.setattr(stream_hub, "push_to_list", lambda *a, **kw: None)
    monkeypatch.setattr(stream_hub, "publish_json", lambda *a, **kw: None)
    hub._on_trade_extra(SimpleNamespace(
        symbol="TCB",
        price=21.2,
        quantity=1_500,
        side=1,
        time="2026-12-02 10:15:00.000",
        receivedAt=1796181300.0,
    ))
    ops.clear()
    hub._order_flow.flush_side_diag_to_redis(redis_client=_FakeRedis())
    hub_hincrs = {(item[1], item[2]): item[3] for item in ops if item[0] == "hincrby"}
    assert hub_hincrs[("order_flow:side_diag:2026-12-02", "buy|buy")] == 1_500


def test_order_flow_ignores_stale_prior_date_ticks_and_prevents_aba_negative_deltas(monkeypatch):
    from app.domain.services.quant import order_flow as of_mod
    from app.infrastructure.database import connection as db_conn_mod

    acc = OrderFlowAccumulator()
    today = date(2026, 12, 2)
    yesterday = date(2026, 12, 1)

    acc.record("TCB", 1_000, 21_000.0, 1, today, best_bid=20_950.0, best_ask=21_000.0)
    # Stale out-of-order tick from yesterday must NOT wipe today's intraday buckets
    assert acc.record("TCB", 500, 20_800.0, 2, yesterday) == "unknown"
    sess_d, snap = acc.snapshot_rows()
    assert sess_d == today
    assert snap[0][2] == 1_000  # today's buy_active_vol preserved

    # Simulate ABA race: during flush_to_db commit, another thread clears and records a smaller same-date tick
    flushed_batches: list[list[tuple]] = []

    class _FakeCur:
        def close(self):
            pass

    class _FakeConn:
        def cursor(self):
            return _FakeCur()

        def commit(self):
            if len(flushed_batches) == 1:
                acc.clear()
                acc.record("TCB", 200, 21_000.0, 1, today)
                acc.record("TCB", 50, 20_950.0, 2, today)

        def rollback(self):
            pass

        def close(self):
            pass

    monkeypatch.setattr(db_conn_mod, "get_raw_connection", lambda: _FakeConn())
    monkeypatch.setattr(of_mod, "execute_values", lambda cur, sql, rows, **kw: flushed_batches.append(list(rows)))

    assert acc.flush_to_db() == 1
    assert flushed_batches[0][0][2] == 1_000

    # Next flush must emit positive deltas (200 buy, 50 sell) — NEVER negative (-800)!
    assert acc.flush_to_db() == 1
    second_row = flushed_batches[1][0]
    assert second_row[2] == 200
    assert second_row[3] == 50
    assert second_row[5] == pytest.approx(200 * 21_000.0)
    assert second_row[6] == pytest.approx(50 * 20_950.0)
