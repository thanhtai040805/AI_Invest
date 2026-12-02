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
