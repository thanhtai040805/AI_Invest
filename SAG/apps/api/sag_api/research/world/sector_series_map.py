"""Pure Sector-Level Knowledge Map: `stocks.sector` (18 ICB groups + UNKNOWN) -> World-Data Hub series.

Zero ticker hardcoding: every listed issuer inherits present-horizon macro, commodity, HS2 trade-flow,
policy-event, and approximate industry-spread context strictly from its canonical sector.
"""

from __future__ import annotations

from dataclasses import dataclass

CORE_VN_MACRO_SERIES: tuple[str, ...] = (
    "vn_gdp_yoy",
    "vn_inflation_yoy",
    "vninbr_interbank_rate",
    "refinancing_rate",
    "usd_vnd_exchange",
    "vn_10y_gov_yield",
    "usd_10y_yield",
    "usd_index",
)


@dataclass(frozen=True, slots=True)
class SpreadFormulaSpec:
    """Generic industry-approximate margin spread proxy (explicitly labeled approximate)."""

    spread_id: str
    label_vi: str
    required_symbols: tuple[str, ...]
    formula_expr: str
    unit: str
    caveat_vi: str = "Xấp xỉ cấp ngành từ giá giao ngay/kỳ hạn chuẩn, không thay thế giá vốn thực tế doanh nghiệp."


@dataclass(frozen=True, slots=True)
class SectorSeriesSpec:
    sector: str
    display_vi: str
    commodities: tuple[str, ...]
    macro_indicators: tuple[str, ...]
    hs_codes: tuple[str, ...]
    forecast_countries: tuple[str, ...] = ("VNM", "CHN", "USA")
    spread_formulas: tuple[SpreadFormulaSpec, ...] = ()


ALL_CANONICAL_SECTORS: frozenset[str] = frozenset(
    {
        "BANKS",
        "FINANCIAL_SERVICES",
        "REAL_ESTATE",
        "CONSTRUCTION",
        "CONSTRUCTION_MATERIALS",
        "BASIC_RESOURCES",
        "CHEMICALS",
        "OIL_GAS",
        "FOOD_BEVERAGE",
        "TECHNOLOGY",
        "INDUSTRIAL_GOODS",
        "TRANSPORTATION",
        "RETAIL_TRADE",
        "HEALTHCARE",
        "UTILITIES",
        "AGRICULTURE",
        "CONSUMER_SERVICES",
        "OTHER_INDUSTRIALS",
    }
)

_STEEL_SPREAD = SpreadFormulaSpec(
    spread_id="steel_bof_hrc_spread",
    label_vi="Spread thép HRC − 1,6×Quặng sắt − 0,5×Than cốc (xấp xỉ ngành)",
    required_symbols=("HC0", "I0", "JM0"),
    formula_expr="HC0 - 1.6 * I0 - 0.5 * JM0",
    unit="CNY/mt",
)

_REBAR_SPREAD = SpreadFormulaSpec(
    spread_id="steel_rebar_spread",
    label_vi="Spread thép xây dựng RB0 − 1,6×Quặng sắt − 0,5×Than cốc (xấp xỉ ngành)",
    required_symbols=("RB0", "I0", "JM0"),
    formula_expr="RB0 - 1.6 * I0 - 0.5 * JM0",
    unit="CNY/mt",
)

_GLASS_SODA_SPREAD = SpreadFormulaSpec(
    spread_id="glass_soda_ash_spread",
    label_vi="Spread kính nổi FG0 − 0,2×Soda Ash SA0 (xấp xỉ ngành)",
    required_symbols=("FG0", "SA0"),
    formula_expr="FG0 - 0.2 * SA0",
    unit="CNY/mt",
)

_HOG_FEED_RATIO = SpreadFormulaSpec(
    spread_id="hog_to_corn_ratio",
    label_vi="Tỷ lệ giá heo hơi / ngô CBOT (xấp xỉ áp lực thức ăn chăn nuôi)",
    required_symbols=("LH0", "CBOT:ZC1!"),
    formula_expr="LH0 / CBOT:ZC1!",
    unit="ratio",
)


SECTOR_SERIES_MAP: dict[str, SectorSeriesSpec] = {
    "BANKS": SectorSeriesSpec(
        sector="BANKS",
        display_vi="Ngân hàng",
        commodities=("TVC:GOLD",),
        macro_indicators=(
            "vninbr_interbank_rate",
            "vnintr_interest_rate",
            "refinancing_rate",
            "vn_10y_gov_yield",
            "vn_gdp_yoy",
            "vn_inflation_yoy",
            "usd_vnd_exchange",
            "fred_fed_funds_rate",
        ),
        hs_codes=(),
        forecast_countries=("VNM", "USA", "CHN"),
    ),
    "FINANCIAL_SERVICES": SectorSeriesSpec(
        sector="FINANCIAL_SERVICES",
        display_vi="Chứng khoán & Dịch vụ Tài chính",
        commodities=(),
        macro_indicators=(
            "vninbr_interbank_rate",
            "vn_10y_gov_yield",
            "vnindex_return_1m",
            "vnindex_return_3m",
            "vnindex_return_1y",
            "vix",
            "usd_10y_yield",
            "fred_fed_funds_rate",
        ),
        hs_codes=(),
        forecast_countries=("VNM", "USA"),
    ),
    "REAL_ESTATE": SectorSeriesSpec(
        sector="REAL_ESTATE",
        display_vi="Bất động sản & BĐS Khu công nghiệp",
        commodities=("RB0", "FG0"),
        macro_indicators=(
            "vninbr_interbank_rate",
            "refinancing_rate",
            "vn_10y_gov_yield",
            "vn_fdi_usd_mn",
            "vn_gdp_yoy",
            "vn_inflation_yoy",
            "usd_vnd_exchange",
        ),
        hs_codes=("85", "84"),
        forecast_countries=("VNM", "CHN", "USA"),
    ),
    "CONSTRUCTION": SectorSeriesSpec(
        sector="CONSTRUCTION",
        display_vi="Xây dựng & Đầu tư công",
        commodities=("RB0", "HC0", "FG0", "ICEEUR:BRN1!"),
        macro_indicators=(
            "vn_gdp_yoy",
            "vn_industrial_production_yoy",
            "vn_10y_gov_yield",
            "vninbr_interbank_rate",
            "vn_fdi_usd_mn",
        ),
        hs_codes=("72", "73"),
        forecast_countries=("VNM", "CHN"),
    ),
    "CONSTRUCTION_MATERIALS": SectorSeriesSpec(
        sector="CONSTRUCTION_MATERIALS",
        display_vi="Vật liệu Xây dựng",
        commodities=("FG0", "SA0", "RB0", "HC0", "V0", "ICEEUR:BRN1!"),
        macro_indicators=(
            "vn_gdp_yoy",
            "vn_industrial_production_yoy",
            "fred_imf_coal_au_usd_mt",
            "vninbr_interbank_rate",
        ),
        hs_codes=("72", "73", "39"),
        forecast_countries=("VNM", "CHN"),
        spread_formulas=(_GLASS_SODA_SPREAD,),
    ),
    "BASIC_RESOURCES": SectorSeriesSpec(
        sector="BASIC_RESOURCES",
        display_vi="Thép & Tài nguyên Cơ bản",
        commodities=("HC0", "RB0", "I0", "JM0", "J0", "SGX:FEF1!", "COMEX:HG1!", "RU0"),
        macro_indicators=(
            "vn_exports_usd_mn",
            "vn_industrial_production_yoy",
            "fred_imf_copper_usd_mt",
            "fred_imf_coal_au_usd_mt",
            "fred_imf_rubber_usd_lb",
            "usd_vnd_exchange",
        ),
        hs_codes=("72", "73", "40"),
        forecast_countries=("VNM", "CHN", "USA", "DEU"),
        spread_formulas=(_STEEL_SPREAD, _REBAR_SPREAD),
    ),
    "CHEMICALS": SectorSeriesSpec(
        sector="CHEMICALS",
        display_vi="Hóa chất & Phân bón",
        commodities=("UR0", "V0", "SA0", "RU0", "ICEEUR:BRN1!", "NYMEX:NG1!"),
        macro_indicators=(
            "oil_price_brent",
            "fred_imf_rubber_usd_lb",
            "vn_exports_usd_mn",
            "usd_vnd_exchange",
        ),
        hs_codes=("31", "39", "40"),
        forecast_countries=("VNM", "CHN", "USA"),
    ),
    "OIL_GAS": SectorSeriesSpec(
        sector="OIL_GAS",
        display_vi="Dầu khí",
        commodities=("ICEEUR:BRN1!", "NYMEX:NG1!"),
        macro_indicators=(
            "oil_price_brent",
            "usd_vnd_exchange",
            "usd_index",
            "vn_industrial_production_yoy",
        ),
        hs_codes=("27",),
        forecast_countries=("VNM", "USA", "CHN"),
    ),
    "FOOD_BEVERAGE": SectorSeriesSpec(
        sector="FOOD_BEVERAGE",
        display_vi="Thực phẩm & Đồ uống",
        commodities=("CBOT:ZS1!", "CBOT:ZC1!", "LH0"),
        macro_indicators=(
            "vn_retail_sales_yoy",
            "vn_inflation_yoy",
            "fred_imf_sugar_usd_lb",
            "fred_imf_coffee_robusta_usd_lb",
            "fred_imf_rice_vn_th_usd_mt",
            "usd_vnd_exchange",
        ),
        hs_codes=("03", "09", "10"),
        forecast_countries=("VNM", "USA", "CHN"),
    ),
    "TECHNOLOGY": SectorSeriesSpec(
        sector="TECHNOLOGY",
        display_vi="Công nghệ & Viễn thông",
        commodities=("COMEX:HG1!",),
        macro_indicators=(
            "vn_exports_usd_mn",
            "vn_fdi_usd_mn",
            "fred_us_durable_goods_orders",
            "usd_vnd_exchange",
            "usd_10y_yield",
        ),
        hs_codes=("85", "84"),
        forecast_countries=("VNM", "USA", "CHN", "DEU"),
    ),
    "INDUSTRIAL_GOODS": SectorSeriesSpec(
        sector="INDUSTRIAL_GOODS",
        display_vi="Hàng & Thiết bị Công nghiệp",
        commodities=("COMEX:HG1!", "HC0", "V0", "SP0", "RU0"),
        macro_indicators=(
            "vn_industrial_production_yoy",
            "vn_exports_usd_mn",
            "vn_fdi_usd_mn",
            "fred_us_durable_goods_orders",
            "fred_imf_copper_usd_mt",
            "usd_vnd_exchange",
        ),
        hs_codes=("85", "84", "44", "39", "40"),
        forecast_countries=("VNM", "USA", "CHN", "DEU"),
    ),
    "TRANSPORTATION": SectorSeriesSpec(
        sector="TRANSPORTATION",
        display_vi="Vận tải, Cảng biển & Logistics",
        commodities=("ICEEUR:BRN1!",),
        macro_indicators=(
            "vn_exports_usd_mn",
            "vn_imports_usd_mn",
            "vn_trade_balance_usd_mn",
            "oil_price_brent",
            "usd_vnd_exchange",
            "fred_us_retail_inventory_sales_ratio",
        ),
        hs_codes=("85", "61", "62", "64", "72", "44"),
        forecast_countries=("VNM", "USA", "CHN"),
    ),
    "RETAIL_TRADE": SectorSeriesSpec(
        sector="RETAIL_TRADE",
        display_vi="Bán lẻ",
        commodities=("TVC:GOLD",),
        macro_indicators=(
            "vn_retail_sales_yoy",
            "vn_inflation_yoy",
            "vn_gdp_yoy",
            "vninbr_interbank_rate",
            "usd_vnd_exchange",
            "fred_us_retail_inventory_sales_ratio",
        ),
        hs_codes=("85", "61", "62", "64"),
        forecast_countries=("VNM", "USA"),
    ),
    "HEALTHCARE": SectorSeriesSpec(
        sector="HEALTHCARE",
        display_vi="Dược phẩm & Y tế",
        commodities=(),
        macro_indicators=(
            "vn_inflation_yoy",
            "vn_retail_sales_yoy",
            "vn_gdp_yoy",
            "usd_vnd_exchange",
        ),
        hs_codes=(),
        forecast_countries=("VNM",),
    ),
    "UTILITIES": SectorSeriesSpec(
        sector="UTILITIES",
        display_vi="Điện, Nước & Tiện ích",
        commodities=("NYMEX:NG1!", "ICEEUR:BRN1!"),
        macro_indicators=(
            "vn_industrial_production_yoy",
            "vn_gdp_yoy",
            "fred_imf_coal_au_usd_mt",
            "vn_10y_gov_yield",
            "usd_vnd_exchange",
        ),
        hs_codes=("27",),
        forecast_countries=("VNM",),
    ),
    "AGRICULTURE": SectorSeriesSpec(
        sector="AGRICULTURE",
        display_vi="Nông nghiệp & Thủy sản",
        commodities=("CBOT:ZC1!", "CBOT:ZS1!", "LH0", "RU0", "SP0"),
        macro_indicators=(
            "vn_exports_usd_mn",
            "fred_imf_rice_vn_th_usd_mt",
            "fred_imf_coffee_robusta_usd_lb",
            "fred_imf_sugar_usd_lb",
            "fred_imf_rubber_usd_lb",
            "usd_vnd_exchange",
        ),
        hs_codes=("03", "09", "10", "40", "44"),
        forecast_countries=("VNM", "USA", "CHN"),
        spread_formulas=(_HOG_FEED_RATIO,),
    ),
    "CONSUMER_SERVICES": SectorSeriesSpec(
        sector="CONSUMER_SERVICES",
        display_vi="Dịch vụ Tiêu dùng & Hàng không",
        commodities=("ICEEUR:BRN1!",),
        macro_indicators=(
            "vn_retail_sales_yoy",
            "vn_gdp_yoy",
            "vn_inflation_yoy",
            "oil_price_brent",
            "usd_vnd_exchange",
        ),
        hs_codes=(),
        forecast_countries=("VNM", "CHN", "USA"),
    ),
    "OTHER_INDUSTRIALS": SectorSeriesSpec(
        sector="OTHER_INDUSTRIALS",
        display_vi="Công nghiệp Đa ngành & Xuất khẩu (Dệt may / Gỗ / Da giày)",
        commodities=("SP0", "V0", "RU0", "ICEEUR:BRN1!"),
        macro_indicators=(
            "vn_exports_usd_mn",
            "vn_industrial_production_yoy",
            "fred_us_retail_inventory_sales_ratio",
            "usd_vnd_exchange",
            "vn_fdi_usd_mn",
        ),
        hs_codes=("61", "62", "64", "44", "39"),
        forecast_countries=("VNM", "USA", "CHN", "DEU"),
    ),
    "UNKNOWN": SectorSeriesSpec(
        sector="UNKNOWN",
        display_vi="Vĩ mô chung (Chưa phân ngành)",
        commodities=(),
        macro_indicators=CORE_VN_MACRO_SERIES,
        hs_codes=(),
        forecast_countries=("VNM", "USA", "CHN"),
    ),
}


def resolve_sector_series(sector: str | None) -> SectorSeriesSpec:
    """Resolve any `stocks.sector` value cleanly to its sector spec (falls back to `UNKNOWN`)."""
    norm = str(sector or "").strip().upper()
    if norm in SECTOR_SERIES_MAP:
        return SECTOR_SERIES_MAP[norm]
    return SECTOR_SERIES_MAP["UNKNOWN"]
