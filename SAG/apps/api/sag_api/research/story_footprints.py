"""Zero-Token Numeric Footprints & Macro-Terrain Extractor (`story_footprints.py`).

Extracts ONLY salient structural changes, balance-sheet postures, market/capital behavior
signals, and touching macro terrain for a specific issuer (`0` LLM tokens), strictly honoring
accounting-template physics (`CORPORATE`, `BANK`, `SECURITIES`, `INSURANCE`) with zero
sector-template misapplication.
"""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

from sag_api.research.facts import FactSet, LookupStatus, Template

MACRO_LABELS_VI: dict[str, str] = {
    "usd_vnd_exchange": "Tỷ giá USD/VND",
    "vninbr_interbank_rate": "Lãi suất liên ngân hàng (VNINBR)",
    "vnintr_interest_rate": "Lãi suất điều hành/huy động",
    "refinancing_rate": "Lãi suất tái cấp vốn SBV",
    "discount_rate": "Lãi suất chiết khấu SBV",
    "lending_rate_12m_big4": "Lãi vay thương mại 12T nhóm Big4",
    "lending_rate_12m_commercial": "Lãi vay thương mại 12T NHTM",
    "cpi": "Lạm phát CPI YoY",
    "oil_price_brent": "Giá dầu Brent",
    "gold_price_vnd": "Giá vàng quy đổi VND",
    "usd_10y_yield": "Lợi suất TPCP Mỹ 10Y",
    "usd_index": "Chỉ số sức mạnh đồng USD (DXY)",
}


@dataclass
class CompanyFootprintBundle:
    ticker: str
    template: str
    footprint_lines: list[str] = field(default_factory=list)
    macro_terrain_lines: list[str] = field(default_factory=list)
    suggested_skills: list[str] = field(default_factory=list)
    verified_variables: dict[str, float] = field(default_factory=dict)
    calc_traces: list[dict[str, Any]] = field(default_factory=list)

    def render_for_architect(self) -> str:
        parts: list[str] = []
        if self.footprint_lines:
            parts.append(f"[{self.ticker} · Dấu chân Chuyển dịch Số & Hành vi Vốn ({self.template})]:")
            parts.extend(f"  - {ln}" for ln in self.footprint_lines)
        if self.macro_terrain_lines:
            parts.append(f"[{self.ticker} · Địa hình Vĩ mô Tiếp xúc PIT]:")
            parts.extend(f"  - {ln}" for ln in self.macro_terrain_lines)
        return "\n".join(parts)


def _fmt_bn(val_vnd: float) -> str:
    return f"{val_vnd / 1e9:,.1f} tỷ đồng"


def _add_skill(skills: list[str], skill_id: str) -> None:
    if skill_id and skill_id not in skills:
        skills.append(skill_id)


def _latest_q_or_fy(fs: FactSet, ticker: str, item_id: str) -> tuple[float | None, str]:
    lq = fs.latest_period(ticker, "Q")
    if lq is not None:
        r = fs.get(ticker, item_id, "Q", lq[0], lq[1])
        if r.status is LookupStatus.OK and r.fact is not None and math.isfinite(r.fact.value):
            return float(r.fact.value), r.fact.period_label
    lfy = fs.latest_period(ticker, "FY")
    if lfy is not None:
        r = fs.get(ticker, item_id, "FY", lfy[0], 0)
        if r.status is LookupStatus.OK and r.fact is not None and math.isfinite(r.fact.value):
            return float(r.fact.value), r.fact.period_label
    return None, "-"


def _select_relevant_macro_keys(
    template: Template,
    industry_low: str,
    macro_summary: Mapping[str, Mapping[str, Any]],
) -> list[str]:
    ordered: list[str] = []
    if template is Template.BANK:
        ordered.extend(["vninbr_interbank_rate", "refinancing_rate", "lending_rate_12m_big4", "usd_vnd_exchange"])
    elif template in {Template.SECURITIES, Template.INSURANCE}:
        ordered.extend(["vninbr_interbank_rate", "refinancing_rate", "usd_10y_yield", "cpi"])
    else:
        if any(k in industry_low for k in ("dầu", "khí", "hóa chất", "phân bón", "vận tải", "điện")):
            ordered.extend(["oil_price_brent", "usd_vnd_exchange", "vninbr_interbank_rate"])
        elif any(k in industry_low for k in ("vàng", "trang sức")):
            ordered.extend(["gold_price_vnd", "cpi", "usd_vnd_exchange"])
        elif any(k in industry_low for k in ("bán lẻ", "tiêu dùng", "thực phẩm", "dược")):
            ordered.extend(["cpi", "vninbr_interbank_rate", "lending_rate_12m_commercial", "usd_vnd_exchange"])
        elif any(k in industry_low for k in ("công nghệ", "phần mềm", "xuất khẩu", "thép", "dệt", "thủy sản")):
            ordered.extend(["usd_vnd_exchange", "usd_index", "usd_10y_yield", "vninbr_interbank_rate"])
        else:
            ordered.extend(["vninbr_interbank_rate", "lending_rate_12m_commercial", "usd_vnd_exchange", "cpi"])
    present = [k for k in ordered if k in macro_summary]
    if not present:
        present = [k for k in ("vninbr_interbank_rate", "usd_vnd_exchange", "cpi") if k in macro_summary]
    return list(dict.fromkeys(present))[:4]


def extract_numeric_footprints(
    fs: FactSet | None,
    ticker: str,
    *,
    industry: str = "",
    market_signals: Mapping[str, Any] | None = None,
    macro_summary: Mapping[str, Mapping[str, Any]] | None = None,
    market_regime: Mapping[str, Any] | None = None,
    segment_drivers: Sequence[Mapping[str, Any]] = (),
    note_breakdowns: Sequence[Mapping[str, Any]] = (),
) -> CompanyFootprintBundle:
    """Extract bespoke numeric footprints, clean macro terrain, sandbox variables & skill hints (`0` LLM)."""
    tk = ticker.strip().upper()
    tmpl = fs.templates.get(tk, Template.CORPORATE) if fs is not None else Template.CORPORATE
    bundle = CompanyFootprintBundle(ticker=tk, template=tmpl.value)
    msig = dict(market_signals or {})
    mac = dict(macro_summary or {})
    ind_low = (industry or "").strip().lower()

    # ── 1. Template-Specific Accounting & Structural Footprints ───────────────
    if fs is not None and tk in fs.templates:
        if tmpl is Template.BANK:
            _add_skill(bundle.suggested_skills, "bank_funding_and_asset_quality")
            nim_v, nim_p = _latest_q_or_fy(fs, tk, "vr_nim")
            casa_v, _ = _latest_q_or_fy(fs, tk, "vr_casa_ratio")
            npl_v, _ = _latest_q_or_fy(fs, tk, "vr_npl_ratio")
            llr_v, _ = _latest_q_or_fy(fs, tk, "vr_npl_coverage")
            roe_v, _ = _latest_q_or_fy(fs, tk, "vr_roe")
            bank_bits: list[str] = []
            if nim_v is not None:
                bundle.verified_variables["nim"] = nim_v
                bank_bits.append(f"NIM {nim_v * 100:.2f}% ({nim_p})")
            if casa_v is not None:
                bundle.verified_variables["casa_ratio"] = casa_v
                bank_bits.append(f"CASA {casa_v * 100:.1f}%")
            if npl_v is not None:
                bundle.verified_variables["npl_ratio"] = npl_v
                bank_bits.append(f"NPL {npl_v * 100:.2f}%")
            if llr_v is not None:
                bundle.verified_variables["llr_coverage"] = llr_v
                bank_bits.append(f"bộ đệm LLR {llr_v * 100:.1f}%")
            if roe_v is not None:
                bundle.verified_variables["roe"] = roe_v
                bank_bits.append(f"ROE {roe_v * 100:.1f}%")
            if bank_bits:
                bundle.footprint_lines.append(
                    "Cấu trúc sinh lời & chất lượng tài sản ngân hàng: " + ", ".join(bank_bits) + "."
                )
        elif tmpl in {Template.SECURITIES, Template.INSURANCE}:
            _add_skill(bundle.suggested_skills, "financial_float_and_market_beta")
            eq_v, eq_p = _latest_q_or_fy(fs, tk, "equity")
            npat_v, _ = _latest_q_or_fy(fs, tk, "npat")
            if eq_v is not None:
                bundle.verified_variables["equity_vnd"] = eq_v
                bundle.footprint_lines.append(f"Quy mô vốn chủ sở hữu ({eq_p}): {_fmt_bn(eq_v)}.")
            if npat_v is not None:
                bundle.verified_variables["latest_npat_vnd"] = npat_v
        else:
            # CORPORATE (TT200): inspect top-line/margin trajectory, balance-sheet posture, pre-sales, associates
            q_revs = fs.series(tk, "revenue_net", "Q")
            q_gps = fs.series(tk, "gross_profit", "Q")
            q_npats = fs.series(tk, "npat", "Q")
            fy_npats = fs.series(tk, "npat", "FY")
            if fy_npats:
                bundle.verified_variables["fy_latest_npat_vnd"] = float(fy_npats[-1].value)
            if q_revs:
                cur_r = q_revs[-1]
                bundle.verified_variables["latest_q_revenue_vnd"] = float(cur_r.value)
                same_q_prev = [
                    x
                    for x in q_revs[:-1]
                    if x.fiscal_year == cur_r.fiscal_year - 1 and x.fiscal_quarter == cur_r.fiscal_quarter
                ]
                if same_q_prev and same_q_prev[-1].value > 0:
                    rev_yoy = (cur_r.value - same_q_prev[-1].value) / abs(same_q_prev[-1].value)
                    bundle.verified_variables["latest_q_rev_yoy"] = rev_yoy
                    npat_txt = ""
                    if q_npats:
                        cur_n = q_npats[-1]
                        bundle.verified_variables["latest_q_npat_vnd"] = float(cur_n.value)
                        prev_n = [
                            x
                            for x in q_npats[:-1]
                            if x.fiscal_year == cur_n.fiscal_year - 1 and x.fiscal_quarter == cur_n.fiscal_quarter
                        ]
                        if prev_n and prev_n[-1].value > 0:
                            n_yoy = (cur_n.value - prev_n[-1].value) / abs(prev_n[-1].value)
                            bundle.verified_variables["latest_q_npat_yoy"] = n_yoy
                            npat_txt = f", LNST {_fmt_bn(cur_n.value)} ({n_yoy * 100:+.1f}% YoY)"
                    bundle.footprint_lines.append(
                        f"Nhịp độ KQKD hợp nhất {cur_r.period_label}: Doanh thu {_fmt_bn(cur_r.value)} "
                        f"({rev_yoy * 100:+.1f}% YoY){npat_txt}."
                    )
                if len(q_gps) >= 2 and cur_r.value > 0:
                    gp_map = {(g.fiscal_year, g.fiscal_quarter): g.value for g in q_gps}
                    rev_map = {(r.fiscal_year, r.fiscal_quarter): r.value for r in q_revs if r.value > 0}
                    gpms = [
                        (yr, fq, gp_map[(yr, fq)] / rev_map[(yr, fq)])
                        for (yr, fq) in sorted(gp_map.keys())
                        if (yr, fq) in rev_map
                    ]
                    if len(gpms) >= 2:
                        cur_gpm = gpms[-1][2]
                        base_idx = max(0, len(gpms) - 4)
                        base_gpm = gpms[base_idx][2]
                        bps_chg = (cur_gpm - base_gpm) * 10_000
                        bundle.verified_variables["latest_gross_margin"] = cur_gpm
                        if abs(bps_chg) >= 80:
                            bundle.footprint_lines.append(
                                f"Dịch chuyển biên lợi nhuận gộp: đạt {cur_gpm * 100:.2f}% "
                                f"({bps_chg:+.0f} bps so với Q{gpms[base_idx][1]}/{gpms[base_idx][0]})."
                            )
                    if len(gpms) >= 6:
                        g_vals = [x[2] for x in gpms[-12:]]
                        g_mean = sum(g_vals) / len(g_vals)
                        if g_mean > 0.03:
                            g_std = math.sqrt(sum((v - g_mean) ** 2 for v in g_vals) / len(g_vals))
                            if g_std / g_mean >= 0.25:
                                _add_skill(bundle.suggested_skills, "cyclical_margin_position")

            # Balance-sheet liquidity vs debt posture (Net Cash Fortress vs Leveraged Working Capital vs Debt-Free)
            cash_v, bs_p = _latest_q_or_fy(fs, tk, "cash_and_equivalents")
            sti_v, _ = _latest_q_or_fy(fs, tk, "st_investments")
            std_v, _ = _latest_q_or_fy(fs, tk, "st_borrowings")
            ltd_v, _ = _latest_q_or_fy(fs, tk, "lt_borrowings")
            assets_v, _ = _latest_q_or_fy(fs, tk, "total_assets")
            adv_v, _ = _latest_q_or_fy(fs, tk, "advances_from_customers")

            liquid_cash = (cash_v or 0.0) + (sti_v or 0.0)
            total_debt = (std_v or 0.0) + (ltd_v or 0.0)
            net_cash = liquid_cash - total_debt
            bundle.verified_variables["liquid_cash_vnd"] = liquid_cash
            bundle.verified_variables["total_debt_vnd"] = total_debt
            bundle.verified_variables["net_cash_vnd"] = net_cash

            if assets_v and assets_v > 0:
                bundle.verified_variables["total_assets_vnd"] = assets_v
                if total_debt / assets_v <= 0.02 and liquid_cash > 0:
                    bundle.footprint_lines.append(
                        f"Bảng cân đối sạch nợ vay ({bs_p}): Tổng nợ vay {_fmt_bn(total_debt)}, "
                        f"tiền & ĐTTC ngắn hạn {_fmt_bn(liquid_cash)}."
                    )
                    _add_skill(bundle.suggested_skills, "capital_and_smart_money_check")
                elif net_cash > 0 and net_cash / assets_v >= 0.12:
                    bundle.footprint_lines.append(
                        f"Vị thế tiền ròng dương lớn ({bs_p}): Tiền & ĐTTC ngắn hạn {_fmt_bn(liquid_cash)} "
                        f"vượt nợ vay {_fmt_bn(total_debt)} -> thừa tiền ròng +{_fmt_bn(net_cash)}."
                    )
                    _add_skill(bundle.suggested_skills, "macro_terrain_transmission")
                elif total_debt > liquid_cash and (std_v or 0.0) / assets_v >= 0.28:
                    std_share = (std_v or 0.0) / assets_v * 100
                    bundle.footprint_lines.append(
                        f"Đòn bẩy vốn lưu động cao ({bs_p}): Vay ngắn hạn {_fmt_bn(std_v or 0.0)} "
                        f"({std_share:.1f}% tổng tài sản) so với thanh khoản sẵn có {_fmt_bn(liquid_cash)} "
                        f"(nợ ròng {_fmt_bn(total_debt - liquid_cash)})."
                    )
                    _add_skill(bundle.suggested_skills, "macro_terrain_transmission")

                if adv_v and adv_v / assets_v >= 0.08:
                    bundle.verified_variables["customer_advances_vnd"] = adv_v
                    bundle.footprint_lines.append(
                        f"Của để dành từ Người mua trả tiền trước ({bs_p}): {_fmt_bn(adv_v)} "
                        f"({adv_v / assets_v * 100:.1f}% tổng tài sản)."
                    )
                    _add_skill(bundle.suggested_skills, "backlog_presales_visibility")

    for sd in segment_drivers[:3]:
        sline = str(sd.get("summary_line") or "").strip()
        if sline:
            bundle.footprint_lines.append(sline)
        if sd.get("kind") == "segment_scope_shift":
            _add_skill(bundle.suggested_skills, "consolidation_scope_bridge")
            _add_skill(bundle.suggested_skills, "portfolio_role_and_jv_sizing")

    for nb in note_breakdowns[:2]:
        nline = str(nb.get("summary_line") or "").strip()
        if nline:
            bundle.footprint_lines.append(nline)
        if nb.get("kind") == "associates_rollforward":
            _add_skill(bundle.suggested_skills, "portfolio_role_and_jv_sizing")

    # ── 2. Market Behavior, Ownership, Dividends & Valuation Band ────────────
    if msig:
        f_own = msig.get("foreign_ownership_pct")
        f_room = msig.get("foreign_room_remaining")
        f_n20 = msig.get("foreign_net_20d_vnd")
        f_bits: list[str] = []
        if isinstance(f_own, (int, float)):
            bundle.verified_variables["foreign_ownership_pct"] = float(f_own) / 100.0
            room_note = (
                " (KÍN ROOM NGOẠI)" if (f_room is not None and float(f_room) <= 1000) or float(f_own) >= 48.8 else ""
            )
            f_bits.append(f"sở hữu ngoại {float(f_own):.2f}%{room_note}")
        if isinstance(f_n20, (int, float)) and abs(float(f_n20)) >= 10e9:
            bundle.verified_variables["foreign_net_20d_vnd"] = float(f_n20)
            act = "mua ròng" if float(f_n20) > 0 else "bán ròng"
            f_bits.append(f"20 phiên gần nhất khối ngoại {act} {_fmt_bn(abs(float(f_n20)))}")
        if f_bits:
            bundle.footprint_lines.append("Động thái khối ngoại: " + ", ".join(f_bits) + ".")
            _add_skill(bundle.suggested_skills, "capital_and_smart_money_check")

        ins_buy = int(msig.get("insider_buy_events_6m") or 0)
        ins_sell = int(msig.get("insider_sell_events_6m") or 0)
        ins_net = msig.get("insider_net_shares_6m")
        if (ins_buy or ins_sell) and isinstance(ins_net, (int, float)):
            bundle.verified_variables["insider_net_shares_6m"] = float(ins_net)
            bundle.footprint_lines.append(
                f"Giao dịch nội bộ 6 tháng qua: {ins_buy} lượt mua / {ins_sell} lượt bán "
                f"(ròng {float(ins_net):+,.0f} cp)."
            )

        cdiv = msig.get("cash_dividend_12m_vnd")
        cyield = msig.get("cash_dividend_yield_12m")
        sdiv = msig.get("stock_dilution_ratio_2y")
        div_bits: list[str] = []
        if isinstance(cdiv, (int, float)) and cdiv > 0:
            bundle.verified_variables["cash_dividend_12m_vnd"] = float(cdiv)
            y_txt = f" (~{float(cyield) * 100:.2f}% thị giá)" if isinstance(cyield, (int, float)) else ""
            div_bits.append(f"cổ tức tiền mặt 12T đạt {float(cdiv):,.0f} đ/cp{y_txt}")
        if isinstance(sdiv, (int, float)) and sdiv > 0:
            bundle.verified_variables["stock_dilution_ratio_2y"] = float(sdiv)
            div_bits.append(f"cổ phiếu thưởng/cổ tức CP 2 năm tổng tỷ lệ {float(sdiv) * 100:.1f}%")
        if div_bits:
            bundle.footprint_lines.append("Chính sách phân phối vốn thực tế: " + ", ".join(div_bits) + ".")

        pe_pct = msig.get("pe_5y_pctile")
        pe_med = msig.get("pe_5y_median")
        beta_v = msig.get("beta_1y")
        vol_v = msig.get("volatility_1y")
        val_bits: list[str] = []
        if isinstance(pe_pct, (int, float)) and isinstance(pe_med, (int, float)):
            bundle.verified_variables["pe_5y_pctile"] = float(pe_pct)
            bundle.verified_variables["pe_5y_median"] = float(pe_med)
            val_bits.append(
                f"P/E ở phân vị thứ {float(pe_pct) * 100:.0f}% của dải 5 năm (trung vị 5Y: {float(pe_med):.1f}x)"
            )
        if isinstance(beta_v, (int, float)):
            bundle.verified_variables["beta_1y"] = float(beta_v)
            val_bits.append(f"Beta 1Y = {float(beta_v):.2f}")
        if isinstance(vol_v, (int, float)):
            bundle.verified_variables["volatility_1y"] = float(vol_v)
            val_bits.append(f"độ biến động giá 1Y = {float(vol_v) * 100:.1f}%/năm")
        if val_bits:
            bundle.footprint_lines.append("Định vị lịch sử & rủi ro giá thực tế: " + ", ".join(val_bits) + ".")

        # Register verified market-signal & balance-sheet posture trace so Stage 7 audits every number on K_PROOF!
        msig_inputs: dict[str, dict[str, Any]] = {}
        for k_var in (
            "liquid_cash_vnd",
            "total_debt_vnd",
            "net_cash_vnd",
            "customer_advances_vnd",
            "foreign_ownership_pct",
            "foreign_net_20d_vnd",
            "insider_net_shares_6m",
            "cash_dividend_12m_vnd",
            "stock_dilution_ratio_2y",
            "pe_5y_pctile",
            "pe_5y_median",
            "beta_1y",
            "volatility_1y",
        ):
            if k_var in bundle.verified_variables:
                if k_var in {"foreign_ownership_pct", "stock_dilution_ratio_2y", "pe_5y_pctile", "volatility_1y"}:
                    u_tag = "RATIO"
                elif k_var.endswith("_vnd"):
                    u_tag = "VND"
                elif k_var in {"pe_5y_median", "beta_1y"}:
                    u_tag = "X"
                else:
                    u_tag = "SHARES"
                msig_inputs[k_var] = {"value": bundle.verified_variables[k_var], "unit": u_tag}
        if ins_buy or ins_sell:
            msig_inputs["insider_buy_events_6m"] = {"value": float(ins_buy), "unit": "COUNT"}
            msig_inputs["insider_sell_events_6m"] = {"value": float(ins_sell), "unit": "COUNT"}
        if isinstance(cyield, (int, float)):
            bundle.verified_variables["cash_dividend_yield_12m"] = float(cyield)
            msig_inputs["cash_dividend_yield_12m"] = {"value": float(cyield), "unit": "RATIO"}
        if isinstance(msig.get("max_drawdown_1y"), (int, float)):
            mdd = float(msig["max_drawdown_1y"])
            bundle.verified_variables["max_drawdown_1y"] = mdd
            msig_inputs["max_drawdown_1y"] = {"value": mdd, "unit": "RATIO"}
        if msig_inputs:
            bundle.calc_traces.append(
                {
                    "formula": "pit_market_and_capital_signals",
                    "description": f"Tín hiệu dòng vốn ngoại, cổ tức, định vị 5Y & độ biến động giá PIT của {tk}",
                    "inputs": msig_inputs,
                    "result": msig_inputs[next(iter(msig_inputs))]["value"],
                    "formatted": "",
                    "ticker": tk,
                    "format_style": "number",
                    "source": "CORE_MARKET_SIGNALS_PIT",
                }
            )

    # ── 3. Touching PIT Macro Terrain & Audited Trace ─────────────────────────
    rel_keys = _select_relevant_macro_keys(tmpl, ind_low, mac)
    mac_inputs: dict[str, dict[str, Any]] = {}
    for mk in rel_keys:
        entry = mac.get(mk)
        if not isinstance(entry, Mapping) or not isinstance(entry.get("latest"), (int, float)):
            continue
        lv = float(entry["latest"])
        unit_s = str(entry.get("unit") or "").strip()
        is_pct_var = unit_s.startswith("%") or mk.endswith(("_rate", "_yield", "cpi"))
        bundle.verified_variables[f"macro_{mk}"] = lv / 100.0 if is_pct_var else lv
        mac_inputs[mk] = {"value": lv / 100.0 if is_pct_var else lv, "unit": "RATIO" if is_pct_var else "NUMBER"}

        lbl = MACRO_LABELS_VI.get(mk, mk)
        c3 = entry.get("change_3m_pct")
        c1 = entry.get("change_1m_pct")
        delta_txt = ""
        if isinstance(c3, (int, float)):
            mac_inputs[f"{mk}_chg_3m"] = {"value": float(c3), "unit": "RATIO"}
            delta_txt = f" ({float(c3) * 100:+.1f}% 3M)"
        elif isinstance(c1, (int, float)):
            mac_inputs[f"{mk}_chg_1m"] = {"value": float(c1), "unit": "RATIO"}
            delta_txt = f" ({float(c1) * 100:+.1f}% 1M)"
        disp_val = (
            f"{lv / 1e6:,.2f} triệu VND/lượng" if mk == "gold_price_vnd" and lv > 1e6 else f"{lv:,.2f} {unit_s}".strip()
        )
        bundle.macro_terrain_lines.append(f"{lbl}: {disp_val}{delta_txt}")

    if isinstance(market_regime, Mapping) and market_regime.get("current_regime"):
        reg_lbl = str(market_regime["current_regime"])
        b_ma50 = market_regime.get("breadth_above_ma50_pct")
        b_txt = f", độ rộng trên MA50 = {float(b_ma50):.1f}%" if isinstance(b_ma50, (int, float)) else ""
        bundle.macro_terrain_lines.append(f"Trạng thái thị trường chung (HMM): {reg_lbl}{b_txt}")
        if isinstance(b_ma50, (int, float)):
            mac_inputs["breadth_above_ma50_pct"] = {"value": float(b_ma50) / 100.0, "unit": "RATIO"}

    if mac_inputs:
        _add_skill(bundle.suggested_skills, "macro_terrain_transmission")
        bundle.calc_traces.append(
            {
                "formula": "pit_macro_terrain_snapshot",
                "description": f"Địa hình vĩ mô PIT tiếp xúc trực tiếp với {tk}",
                "inputs": mac_inputs,
                "result": mac_inputs[next(iter(mac_inputs))]["value"],
                "formatted": "",
                "ticker": tk,
                "format_style": "number",
                "source": "CORE_MACRO_PIT",
            }
        )

    _add_skill(bundle.suggested_skills, "guidance_runrate_proof")
    return bundle
