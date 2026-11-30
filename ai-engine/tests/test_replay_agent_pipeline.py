from datetime import date, datetime
from unittest.mock import MagicMock
from zoneinfo import ZoneInfo

import experiments.replay_agent_pipeline as replay
from experiments.replay_agent_pipeline import fill_pending, ReplayAudit


def test_fill_pending_executes_order(monkeypatch):
    mock_repo = MagicMock()
    mock_repo.record_replay_execution.return_value = {
        "executed_price": 50000.0,
        "shares": 100,
    }
    monkeypatch.setattr(replay, "quote_history", lambda *_: [{
        "time": datetime(2026, 9, 23, 9, 15, 1, tzinfo=ZoneInfo("Asia/Ho_Chi_Minh")),
        "bid": [],
        "offer": [{"price": 50.0, "qtty": 100}],
    }])
    bars = {"FPT": {"price": 50000.0, "source": "DNSE_1M_OPEN"}}
    pending = [{"symbol": "FPT", "side": "BUY", "quantity": 100}]
    fills_log = []

    remaining = fill_pending(
        day=date(2026, 9, 23),
        bars=bars,
        pending_orders=pending,
        repository=mock_repo,
        account_id="test_acc",
        mark_as_of=date(2026, 9, 22),
        fills_log=fills_log,
    )

    assert remaining == []
    assert len(fills_log) == 1
    assert fills_log[0]["symbol"] == "FPT"
    assert fills_log[0]["price"] == 50000.0
    mock_repo.record_replay_execution.assert_called_once()


def test_replay_audit_logs_event():
    audit = ReplayAudit()
    evt_id = audit.log_event("agent_test", "TEST_EVENT", {"foo": "bar"})
    assert evt_id is not None
    assert audit.last_hash == evt_id
    assert len(audit.events) == 1
    valid, count, err = audit.verify_full_chain()
    assert valid is True
    assert count == 1
    assert err is None


def test_replay_window_defaults_from_2026_08_12_to_latest_completed_session(monkeypatch):
    import pytest

    vn = ZoneInfo("Asia/Ho_Chi_Minh")
    # Before 15:00 close -> yesterday; at/after 15:00 close -> today
    assert replay.default_replay_end_date(datetime(2026, 11, 30, 14, 30, tzinfo=vn)) == date(2026, 11, 29)
    assert replay.default_replay_end_date(datetime(2026, 11, 30, 21, 15, tzinfo=vn)) == date(2026, 11, 30)

    sample_75 = [date(2026, 8, 12)] + [date(2026, 9, 1) for _ in range(73)] + [date(2026, 11, 30)]
    monkeypatch.setattr(replay, "market_dates_between", lambda s, e: sample_75 if s == date(2026, 8, 12) else [s, e])
    monkeypatch.setattr(replay, "market_dates", lambda e, n: sample_75[-n:])

    # Default (no --start, no --days): runs full 75-session window from 2026-08-12 to end_date
    days_default = replay.resolve_replay_days(end_date=date(2026, 11, 30))
    assert len(days_default) == 75
    assert days_default[0] == date(2026, 8, 12)
    assert days_default[-1] == date(2026, 11, 30)

    # Explicit --days still works
    assert len(replay.resolve_replay_days(end_date=date(2026, 11, 30), days_count=44)) == 44

    # Dates strictly before 2026-08-12 fail closed
    with pytest.raises(ValueError, match="2026-08-12"):
        replay.resolve_replay_days(end_date=date(2026, 11, 30), start_str="2026-08-11")

