"""P4 L1 Tests: Sector-to-Series World-Data Map coverage & zero ticker hardcoding."""

from __future__ import annotations

import re

from sag_api.research.market_pulse import SECTOR_DISPLAY_VI
from sag_api.research.world.sector_series_map import (
    ALL_CANONICAL_SECTORS,
    CORE_VN_MACRO_SERIES,
    SECTOR_SERIES_MAP,
    resolve_sector_series,
)


def test_l1_all_18_canonical_sectors_and_unknown_are_mapped() -> None:
    assert len(ALL_CANONICAL_SECTORS) == 18
    assert set(SECTOR_DISPLAY_VI.keys()) == ALL_CANONICAL_SECTORS
    for sector in ALL_CANONICAL_SECTORS:
        assert sector in SECTOR_SERIES_MAP, f"Missing sector mapping for {sector}"
        spec = resolve_sector_series(sector)
        assert spec.sector == sector
        assert len(spec.macro_indicators) >= 3

    # Unknown / missing sector -> macro-only fallback (no commodities, no HS codes)
    for raw in (None, "", "UNKNOWN", "NON_EXISTENT_SECTOR"):
        unk = resolve_sector_series(raw)
        assert unk.sector == "UNKNOWN"
        assert unk.commodities == ()
        assert unk.hs_codes == ()
        assert unk.macro_indicators == CORE_VN_MACRO_SERIES


def test_l1_sector_series_map_has_expected_industry_mappings_and_zero_tickers() -> None:
    basic = resolve_sector_series("BASIC_RESOURCES")
    for sym in ("HC0", "RB0", "I0", "JM0", "SGX:FEF1!"):
        assert sym in basic.commodities
    assert "72" in basic.hs_codes and "73" in basic.hs_codes
    assert len(basic.spread_formulas) >= 1
    assert "xấp xỉ" in basic.spread_formulas[0].caveat_vi.lower()

    agri = resolve_sector_series("AGRICULTURE")
    for sym in ("CBOT:ZC1!", "CBOT:ZS1!", "LH0"):
        assert sym in agri.commodities
    assert "03" in agri.hs_codes

    # Enforce zero ticker keys in SECTOR_SERIES_MAP (pure sector-level knowledge!)
    ticker_re = re.compile(r"^[A-Z]{3}$")
    for key in SECTOR_SERIES_MAP:
        assert not ticker_re.match(key), f"Ticker-level key {key!r} forbidden in SECTOR_SERIES_MAP"
