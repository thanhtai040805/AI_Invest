"""Cloudflare `Code Mode`-Inspired Progressive Skill Discovery & Proof Sandbox (`sag_codemode.py`).

Design Principles (referencing `@cloudflare/codemode` Progressive Discovery + Sandbox Execution):
1. **Skills Are Analytical Proof Lenses, NEVER Sector Essay Templates**:
   Each skill defines how to test, size, bound, or connect macro/flow evidence to an emergent
   business storyline (`StoryArc`), regardless of industry cliché.
2. **Progressive Discovery (`search_skills` -> `describe_skills` -> `render_compact_sdk_header`)**:
   Instead of dumping thousands of tokens of verbose tool schemas into every prompt, the model sees
   a tiny `<2,800`-char SDK index (~650 tokens) and opens full formulas only for selected skills.
3. **Multi-Step AST-Whitelisted Execution (`execute_script`)**:
   Evaluates sequential intermediate variable assignments strictly through `FinancialCalculator`
   (100% AST whitelist, `0` `eval()`/`exec()`, `0` filesystem/network access), supports `bound_range`
   for sensitivity/range bounding when standalone net margins are undisclosed, and emits Stage-7-audited
   `[CALC-*]` traces with ticker & format provenance.
4. **Crossover Gate (`should_open_story_codemode`)**:
   Skips StoryArchitect + Code Mode overhead on greetings, clarifying questions, and trivial 1-fact lookups.
"""

from __future__ import annotations

import ast
import math
import re
import unicodedata
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, Literal

from sag_api.research.calculator import (
    SAFE_FUNCTIONS,
    CalculatorError,
    FinancialCalculator,
    FormatStyle,
    UnsafeFormulaError,
    ZeroDenominatorError,
)

_CHITCHAT_RE = re.compile(
    r"^\s*(?:chào|xin\s+chào|hello|hi|hey|cảm\s+ơn|thanks|thank\s+you|ok|oke)\b",
    re.IGNORECASE | re.UNICODE,
)
_TRIVIAL_SINGLE_FACT_RE = re.compile(
    r"^\s*(?:p/e|p/b|roe|roa|eps|vốn\s+hóa|giá\s+đóng\s+cửa|doanh\s+thu|lợi\s+nhuận)\b[^?]{0,45}\blà\s+bao\s+nhiêu\s*\??\s*$",
    re.IGNORECASE | re.UNICODE,
)


@dataclass(frozen=True, slots=True)
class ProofSkillSpec:
    skill_id: str
    title_vi: str
    compact_hint: str
    keywords: tuple[str, ...]
    detailed_guide: str


PROOF_SKILLS_REGISTRY: dict[str, ProofSkillSpec] = {
    "guidance_runrate_proof": ProofSkillSpec(
        skill_id="guidance_runrate_proof",
        title_vi="Kiểm chứng tiến độ kế hoạch ĐHĐCĐ & nhịp chạy thực tế",
        compact_hint="Đo % hoàn thành kế hoạch năm (9T/YTD vs KH ĐHĐCĐ) và tốc độ cần đạt ở phần còn lại.",
        keywords=("ke hoach", "dhcd", "runrate", "tien do", "hoan thanh", "muc tieu", "guidance"),
        detailed_guide=(
            "Skill `guidance_runrate_proof`: Đối chiếu KQKD lũy kế thực tế với kế hoạch ĐHĐCĐ.\n"
            "- Công thức mẫu: `safe_div(ytd_actual_vnd, annual_plan_vnd)` (format_style='percent') và "
            "`safe_div(max(annual_plan_vnd - ytd_actual_vnd, 0), remaining_quarters)`.\n"
            "- Dùng kết quả để chứng minh câu chuyện tăng trưởng đang đi nhanh hơn hay chậm hơn lời hứa của BLĐ."
        ),
    ),
    "portfolio_role_and_jv_sizing": ProofSkillSpec(
        skill_id="portfolio_role_and_jv_sizing",
        title_vi="Đo quy mô quy thuộc & ranh giới pháp nhân công ty con / liên doanh",
        compact_hint=(
            "Phân biệt liên doanh (<50% sở hữu, phương pháp vốn chủ) với công ty con hợp nhất 100%; không tự đặt biên lợi nhuận khi khuyết số."
        ),
        keywords=("lien doanh", "lien ket", "so huu", "ty trong", "dong gop", "loi nhuan", "jv", "stake"),
        detailed_guide=(
            "Skill `portfolio_role_and_jv_sizing`: Tránh đánh đồng 100% doanh thu liên doanh "
            "với lợi nhuận thuộc cổ đông mẹ.\n"
            "- Liên doanh (<50% sở hữu) hạch toán theo phương pháp vốn chủ sở hữu: chỉ ghi nhận tỷ lệ % lợi nhuận/lỗ "
            "vào dòng Lãi/lỗ liên doanh liên kết, KHÔNG hợp nhất doanh thu.\n"
            "- Quy đổi quy mô quy thuộc khi đủ đầu vào nguồn: `jv_rev_usd * fx_usd_vnd * parent_stake`.\n"
            "- QUY TẮC D1: TUYỆT ĐỐI KHÔNG tự chọn biên lợi nhuận giả định khi doanh nghiệp "
            "không công bố biên ròng riêng; chỉ dùng biên do nguồn SAG hoặc người dùng cung cấp tường minh, "
            "hoặc tính ngưỡng lợi nhuận/biên cần đạt từ các đầu vào có nguồn và nêu rõ biến còn thiếu."
        ),
    ),
    "consolidation_scope_bridge": ProofSkillSpec(
        skill_id="consolidation_scope_bridge",
        title_vi="Bóc tách ảo ảnh thêm/ngừng hợp nhất sang tăng trưởng tương đương",
        compact_hint="Tách biến động bề mặt do thay đổi phạm vi hợp nhất khỏi tốc độ tăng trưởng thật của mảng lõi.",
        keywords=("hop nhat", "ngung hop nhat", "thoai von", "chuyen giao", "ao anh", "like for like"),
        detailed_guide=(
            "Skill `consolidation_scope_bridge`: Giải thích phân kỳ khi doanh thu báo cáo giảm/tăng đột biến "
            "do thay đổi hợp nhất.\n"
            "- Công thức mẫu: `safe_div(reported_rev_cur - deconsolidated_unit_rev, "
            "reported_rev_prev - deconsolidated_unit_rev_prev) - 1`.\n"
            "- Chỉ rõ phần lợi nhuận chuyển từ dòng hợp nhất sang dòng Lãi công ty liên kết."
        ),
    ),
    "macro_terrain_transmission": ProofSkillSpec(
        skill_id="macro_terrain_transmission",
        title_vi="Đo kênh truyền dẫn Vĩ mô (lãi suất, tỷ giá, CPI, giá hàng hóa) vào doanh nghiệp",
        compact_hint="Tính độ nhạy tiền ròng / nợ vay ngắn hạn với lãi suất liên NH (VNINBR) và tác động tỷ giá/CPI.",
        keywords=("vi mo", "lai suat", "ty gia", "cpi", "lam phat", "gia dau", "gia vang", "tien rong", "no vay"),
        detailed_guide=(
            "Skill `macro_terrain_transmission`: Gắn biến số Vĩ mô làm địa hình thuận gió / ngược gió cho câu chuyện.\n"
            "- Tác động thay đổi 100 bps lãi suất lên vị thế tiền ròng/nợ ròng: "
            "`(net_cash_vnd * 0.01) / max(abs(fy_latest_npat_vnd), 1)`.\n"
            "- Đặt trong bối cảnh `macro_vninbr_interbank_rate`, `macro_usd_vnd_exchange`, "
            "`macro_cpi` để mài sắc luận điểm."
        ),
    ),
    "cyclical_margin_position": ProofSkillSpec(
        skill_id="cyclical_margin_position",
        title_vi="Định vị biên lợi nhuận trên chu kỳ hàng hóa & chống bẫy P/E đỉnh chu kỳ",
        compact_hint="So sánh biên gộp hiện tại với trung bình chu kỳ và đối chiếu phân vị P/E 5 năm.",
        keywords=("chu ky", "bien gop", "hang hoa", "dau khi", "thep", "hoa chat", "phan bon", "dinh chu ky"),
        detailed_guide=(
            "Skill `cyclical_margin_position`: Kiểm tra xem biên gộp hiện tại đang ở vùng mở rộng "
            "đỉnh chu kỳ hay đáy phục hồi.\n"
            "- Công thức mẫu: `bps_diff(latest_gross_margin, cycle_avg_gross_margin)` kết hợp `pe_5y_pctile`."
        ),
    ),
    "backlog_presales_visibility": ProofSkillSpec(
        skill_id="backlog_presales_visibility",
        title_vi="Đo độ phủ Người mua trả tiền trước / Backlog so với doanh thu & nợ ngắn hạn",
        compact_hint=(
            "Tính số quý doanh thu được bảo chứng bởi khoản Người mua trả tiền trước (`customer_advances_vnd`)."
        ),
        keywords=("nguoi mua tra tien truoc", "backlog", "presales", "ban giao", "do dang", "bat dong san", "xay dung"),
        detailed_guide=(
            "Skill `backlog_presales_visibility`: Đo lượng 'của để dành' sắp hạch toán thành doanh thu.\n"
            "- Công thức mẫu: `safe_div(customer_advances_vnd, latest_q_revenue_vnd)` (số quý doanh thu tương đương)."
        ),
    ),
    "bank_funding_and_asset_quality": ProofSkillSpec(
        skill_id="bank_funding_and_asset_quality",
        title_vi="Kiểm chứng câu chuyện Ngân hàng: Phễu vốn rẻ CASA – NIM – Bộ đệm nợ xấu",
        compact_hint="Đặt câu chuyện tăng trưởng tín dụng/CASA cạnh NIM, tỷ lệ nợ xấu NPL và bộ đệm LLR.",
        keywords=("ngan hang", "casa", "nim", "no xau", "npl", "llr", "tin dung", "chi phi von"),
        detailed_guide=(
            "Skill `bank_funding_and_asset_quality`: Đối chứng câu chuyện ngân hàng với kỷ luật bảng cân đối.\n"
            "- Kiểm tra sức chống chịu: `llr_coverage` vs `npl_ratio` và chênh lệch `nim` "
            "trong môi trường `macro_vninbr_interbank_rate`."
        ),
    ),
    "financial_float_and_market_beta": ProofSkillSpec(
        skill_id="financial_float_and_market_beta",
        title_vi="Kiểm chứng câu chuyện Chứng khoán / Bảo hiểm: Float đầu tư & Beta thanh khoản",
        compact_hint="Đo đòn bẩy danh mục tự doanh/margin hoặc float phí bảo hiểm trên vốn chủ và Beta thị trường.",
        keywords=("chung khoan", "margin", "tu doanh", "bao hiem", "float", "beta", "thanh khoan"),
        detailed_guide=(
            "Skill `financial_float_and_market_beta`: Đánh giá độ nhạy lợi nhuận định chế tài chính "
            "theo thanh khoản & lãi suất."
        ),
    ),
    "capital_and_smart_money_check": ProofSkillSpec(
        skill_id="capital_and_smart_money_check",
        title_vi="Đối chứng câu chuyện BLĐ với Dòng tiền Khối ngoại, Nội bộ, Cổ tức & Định giá 5Y",
        compact_hint=(
            "Kiểm tra tỷ suất cổ tức tiền mặt thật vs pha loãng, dòng vốn ngoại 20D/room và phân vị P/E 5 năm."
        ),
        keywords=("khoi ngoai", "room", "noi bo", "co tuc", "pha loang", "dinh gia", "phan vi", "smart money"),
        detailed_guide=(
            "Skill `capital_and_smart_money_check`: Xem hành động tiền thật có đồng thuận với câu chuyện "
            "hay đang tạo chiết khấu định giá.\n"
            "- Kiểm tra `foreign_net_20d_vnd`, `foreign_ownership_pct`, `cash_dividend_yield_12m`, "
            "`pe_5y_pctile`, `beta_1y`."
        ),
    ),
}


def _fold_ascii(text: str) -> str:
    s = unicodedata.normalize("NFD", str(text or "")).replace("đ", "d").replace("Đ", "d")
    return re.sub(r"\s+", " ", s.encode("ascii", "ignore").decode("ascii").lower()).strip()


def should_open_story_codemode(
    *,
    query: str,
    answer_shape: str = "",
    has_tickers: bool = True,
) -> bool:
    """Cloudflare-style Crossover Gate: skip StoryArchitect + Code Mode on trivial / non-story turns."""
    q_clean = (query or "").strip()
    if not q_clean or _CHITCHAT_RE.search(q_clean):
        return False
    shape = (answer_shape or "").strip().lower()
    if shape in {"clarification_needed", "direct_fact", "unsupported_or_out_of_scope"}:
        return False
    if _TRIVIAL_SINGLE_FACT_RE.search(q_clean):
        return False
    if shape in {
        "verdict_with_reasons",
        "health_check",
        "premise_audit_and_explanation",
        "peer_head_to_head",
        "sector_pulse",
        "market_outlook",
        "candidate_shortlist",
    }:
        return True
    return bool(has_tickers and len(q_clean.split()) >= 4)


def _extract_referenced_names(formula: str) -> list[str]:
    try:
        tree = ast.parse(formula.strip(), mode="eval")
    except SyntaxError as exc:
        raise UnsafeFormulaError(f"Invalid formula syntax: {exc}") from exc
    names: list[str] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Name):
            ident = node.id
            if ident.startswith("_"):
                raise UnsafeFormulaError(f"Disallowed dunder/private identifier: {ident}")
            if ident not in SAFE_FUNCTIONS and ident not in names:
                names.append(ident)
    return names


def _extract_formula_constants(formula: str) -> list[float]:
    try:
        tree = ast.parse(formula.strip(), mode="eval")
    except SyntaxError:
        return []
    consts: list[float] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)) and not isinstance(node.value, bool):
            fv = float(node.value)
            if fv not in consts:
                consts.append(fv)
    return consts


def _infer_input_unit(var_name: str, val: float) -> str:
    low = var_name.lower()
    if low.endswith("_bps"):
        return "BPS"
    if any(
        tok in low for tok in ("stake", "pct", "ratio", "margin", "share", "yield", "roe", "roa", "nim", "casa", "npl")
    ) or (0.0 < abs(val) <= 1.0):
        return "RATIO"
    if low.endswith(("_pe", "_pb", "_mult")):
        return "X"
    return "VND" if low.endswith("_vnd") else "NUMBER"


@dataclass
class CodeModeExecutionResult:
    ticker: str
    values: dict[str, float] = field(default_factory=dict)
    calc_traces: list[dict[str, Any]] = field(default_factory=list)
    scenario_traces: list[dict[str, Any]] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)


_STANDARD_MATH_CONSTANTS: frozenset[float] = frozenset({0.0, 1.0, 0.01, 100.0, 10000.0})
_RATIO_FUNCTION_NAMES: frozenset[str] = frozenset(
    {"safe_div", "strict_div", "yoy", "pct_change", "cagr", "margin", "roe", "roa", "casa_ratio", "npl_ratio"}
)


def _is_already_scaled_times_100(formula: str) -> bool:
    try:
        tree = ast.parse(formula.strip(), mode="eval")
    except SyntaxError:
        return False
    body = tree.body
    if isinstance(body, ast.BinOp) and isinstance(body.op, ast.Mult):
        for side in (body.left, body.right):
            if isinstance(side, ast.Constant) and side.value in (100, 100.0):
                return True
    return False


def _has_division_or_ratio_call(formula: str) -> bool:
    try:
        tree = ast.parse(formula.strip(), mode="eval")
    except SyntaxError:
        return False
    for node in ast.walk(tree):
        if isinstance(node, ast.Div):
            return True
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in _RATIO_FUNCTION_NAMES:
            return True
    return False


def _matches_grounded_pool(val: float, grounded_pool: Sequence[float]) -> bool:
    if val in _STANDARD_MATH_CONSTANTS:
        return True
    for g in grounded_pool:
        if g == 0:
            continue
        for scale in (1.0, 0.01, 100.0, 1e-9, 1e9):
            scaled = g * scale
            if abs(val - scaled) / max(abs(scaled), 1e-12) <= 0.003:
                return True
    return False


def _check_zero_two_arg_safe_div(
    formula: str,
    calc: FinancialCalculator,
    cur_vars: Mapping[str, float],
) -> bool:
    """Detect 2-arg `safe_div(num, denom)` where `denom == 0` (when no explicit default was given)."""
    try:
        tree = ast.parse(formula.strip(), mode="eval")
    except SyntaxError:
        return False
    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "safe_div":
            if len(node.args) == 2:
                denom_src = ast.unparse(node.args[1])
                try:
                    ref_names = _extract_referenced_names(denom_src)
                    denom_inputs = {nm: cur_vars[nm] for nm in ref_names if nm in cur_vars}
                    if len(denom_inputs) != len(ref_names):
                        continue
                    tr = calc.evaluate(
                        formula=denom_src,
                        inputs=denom_inputs,
                        description="zero_denom_probe",
                        calc_id="PROBE",
                        format_style="number",
                        allow_mixed_currencies=True,
                    )
                    if abs(tr.result) < 1e-12:
                        return True
                except CalculatorError:
                    continue
    return False


class StoryProofCodeMode:
    """Progressive Skill Discovery + GroundedCodeMode v2 Multi-Step AST Proof Sandbox."""

    def __init__(
        self,
        *,
        ticker: str,
        variables: Mapping[str, float] | None = None,
        calc_id_offset: int = 0,
        enforce_grounded_constants: bool = True,
        reject_zero_denominator: bool = True,
    ) -> None:
        self.ticker = str(ticker or "*").strip().upper() or "*"
        self.variables: dict[str, float] = {
            str(k): float(v)
            for k, v in (variables or {}).items()
            if isinstance(k, str) and k.isidentifier() and not k.startswith("_") and isinstance(v, (int, float))
        }
        self._calc = FinancialCalculator()
        self._offset = max(0, int(calc_id_offset))
        self._enforce_grounded_constants = bool(enforce_grounded_constants)
        self._reject_zero_denominator = bool(reject_zero_denominator)

    def search_skills(self, intent: str, *, top_k: int = 4) -> list[dict[str, str]]:
        folded = _fold_ascii(intent)
        tokens = set(folded.split())
        scored: list[tuple[int, ProofSkillSpec]] = []
        for spec in PROOF_SKILLS_REGISTRY.values():
            score = 0
            for kw in spec.keywords:
                if kw in folded:
                    score += 3
                else:
                    kw_toks = set(kw.split())
                    score += len(tokens & kw_toks)
            if score > 0:
                scored.append((score, spec))
        scored.sort(key=lambda x: -x[0])
        chosen = [s for _, s in scored[: max(1, top_k)]] or list(PROOF_SKILLS_REGISTRY.values())[:2]
        return [
            {
                "skill_id": s.skill_id,
                "title": s.title_vi,
                "summary": s.compact_hint,
            }
            for s in chosen
        ]

    def describe_skills(self, skill_ids: Sequence[str]) -> str:
        blocks: list[str] = []
        for sid in skill_ids:
            spec = PROOF_SKILLS_REGISTRY.get(str(sid).strip())
            if spec is not None:
                blocks.append(f"[{spec.skill_id}] {spec.title_vi}\n{spec.detailed_guide}")
        return "\n\n".join(blocks)

    def render_compact_sdk_header(self, *, suggested_skills: Sequence[str] = ()) -> str:
        """Render lightweight Code Mode SDK index (<2,800 chars / ~650 tokens)."""
        var_preview = ", ".join(f"{k}={v:,.4g}" for k, v in list(self.variables.items())[:18]) or "(chưa nạp biến)"
        sug_set = {str(s).strip() for s in suggested_skills if str(s).strip()}
        lines: list[str] = [
            f"[StoryProofSDK · Code Mode cho {self.ticker}]",
            f"- Biến định lượng sẵn có trong Sandbox: {var_preview}",
            (
                "- Hàm toán học hợp lệ (AST Sandbox): +, -, *, /, **, min, max, abs, round, "
                "bound_range(val, low, high), safe_div(a, b), yoy(cur, prev), cagr(end, start, yrs), "
                "margin(p, r), bps_diff(new, old)."
            ),
            "- Danh mục Proof Skills (dùng để kiểm chứng & mài sắc câu chuyện, KHÔNG dùng làm sườn liệt kê):",
        ]
        for sid, spec in PROOF_SKILLS_REGISTRY.items():
            mark = " ★gợi ý" if sid in sug_set else ""
            lines.append(f"  • {sid}{mark}: {spec.compact_hint}")
        return "\n".join(lines)[:2750]

    def build_auto_proof_steps(self) -> list[dict[str, Any]]:
        """Generate deterministic baseline proof calculations from available footprints (`0` LLM tokens)."""
        steps: list[dict[str, Any]] = []
        v = self.variables
        if "net_cash_vnd" in v and "fy_latest_npat_vnd" in v and abs(v["fy_latest_npat_vnd"]) > 1e9:
            if abs(v["net_cash_vnd"]) >= 500e9:
                steps.append(
                    {
                        "var": "rate_100bps_npat_impact",
                        "formula": "safe_div(net_cash_vnd * 0.01, abs(fy_latest_npat_vnd))",
                        "description": (
                            f"Độ nhạy biến động 100 bps lãi suất trên vị thế tiền/nợ ròng "
                            f"so với LNST năm gần nhất của {self.ticker}"
                        ),
                        "format_style": "signed_percent",
                    }
                )
        if "customer_advances_vnd" in v and "latest_q_revenue_vnd" in v and v["latest_q_revenue_vnd"] > 1e9:
            steps.append(
                {
                    "var": "advances_quarter_coverage",
                    "formula": "safe_div(customer_advances_vnd, latest_q_revenue_vnd)",
                    "description": (
                        f"Độ phủ của khoản Người mua trả tiền trước tính bằng số quý doanh thu "
                        f"gần nhất của {self.ticker}"
                    ),
                    "format_style": "ratio",
                }
            )
        return steps

    def execute_script(
        self,
        steps: Sequence[Mapping[str, Any]],
        *,
        mode: Literal["fact", "scenario"] = "fact",
        assumptions: Sequence[Mapping[str, Any]] = (),
        scenario_id_offset: int = 0,
    ) -> CodeModeExecutionResult:
        """Execute up to 12 sequential steps inside GroundedCodeMode v2 AST-whitelisted sandbox.

        - `mode="fact"`: strictly grounded historical/fact calculation emitting `[CALC-n]` traces.
        - `mode="scenario"`: explicit sensitivity/scenario calculation requiring at least one declared
          assumption `{name, value, rationale}`; declared assumptions are admitted into the sandbox
          variable table and grounded constant pool, emitting `[SCEN-n]` traces while STILL blocking
          any undeclared arbitrary constant (`REJECTED_UNGROUNDED_CONSTANT`).
        """
        eff_mode: Literal["fact", "scenario"] = "scenario" if str(mode or "fact").strip().lower() == "scenario" else "fact"
        res = CodeModeExecutionResult(ticker=self.ticker, values=dict(self.variables))
        valid_styles: set[str] = {"percent", "signed_percent", "bps", "number", "ratio"}
        grounded_pool: list[float] = list(res.values.values())

        valid_assumptions: list[dict[str, Any]] = []
        assumption_names: set[str] = set()
        if eff_mode == "scenario":
            for raw_a in assumptions or ():
                if not isinstance(raw_a, Mapping):
                    continue
                a_name = str(raw_a.get("name") or "").strip()
                a_val = raw_a.get("value")
                a_rat = str(raw_a.get("rationale") or "").strip()
                if not a_name or not a_name.isidentifier() or a_name.startswith("_"):
                    res.errors.append(f"ERROR_INVALID_SCENARIO_ASSUMPTION: tên biến giả định không hợp lệ ({a_name!r}).")
                    continue
                if isinstance(a_val, bool) or not isinstance(a_val, (int, float)) or not math.isfinite(float(a_val)):
                    res.errors.append(f"ERROR_INVALID_SCENARIO_ASSUMPTION: giá trị giả định '{a_name}' phải là số hữu hạn.")
                    continue
                if not a_rat:
                    res.errors.append(f"ERROR_INVALID_SCENARIO_ASSUMPTION: giả định '{a_name}' bắt buộc có lý do (rationale).")
                    continue
                fv = float(a_val)
                valid_assumptions.append({"name": a_name, "value": fv, "rationale": a_rat})
                assumption_names.add(a_name)
                res.values[a_name] = fv
                grounded_pool.append(fv)

            if not valid_assumptions:
                res.errors.append(
                    "ERROR_MISSING_SCENARIO_ASSUMPTIONS: chế độ 'scenario' bắt buộc khai báo ít nhất 1 giả định "
                    "hợp lệ dạng {name, value, rationale}."
                )
                return res

        scen_offset = max(0, int(scenario_id_offset))

        for idx, raw_step in enumerate(steps[:12], start=1):
            if not isinstance(raw_step, Mapping):
                continue
            var_name = str(raw_step.get("var") or f"step_{idx}").strip()
            formula = str(raw_step.get("formula") or "").strip()
            desc = str(raw_step.get("description") or var_name).strip()
            raw_style = str(raw_step.get("format_style") or "number").strip().lower()
            fmt_style: FormatStyle = raw_style if raw_style in valid_styles else "number"  # type: ignore[assignment]

            if not var_name.isidentifier() or var_name.startswith("_"):
                raise UnsafeFormulaError(f"Disallowed target variable identifier: {var_name!r}")
            if not formula:
                continue

            # 1. Security gate: AST inspection raises `UnsafeFormulaError` immediately on any unsafe construct!
            ref_names = _extract_referenced_names(formula)
            step_inputs: dict[str, float] = {}
            missing = [nm for nm in ref_names if nm not in res.values]
            if missing:
                res.errors.append(f"Biến chưa có trong sandbox cho '{var_name}': {', '.join(missing)}")
                continue
            for nm in ref_names:
                step_inputs[nm] = res.values[nm]

            # 2. Grounded-constant AST gate: block ungrounded fabricated assumptions (e.g., 0.025, 4929/3)
            if self._enforce_grounded_constants:
                consts = _extract_formula_constants(formula)
                ungrounded = [c for c in consts if not _matches_grounded_pool(float(c), grounded_pool)]
                if ungrounded:
                    res.errors.append(
                        f"REJECTED_UNGROUNDED_CONSTANT ({var_name}): hằng số {ungrounded} không tồn tại trong nguồn"
                        + (" hoặc bảng giả định đã khai báo." if eff_mode == "scenario" else ".")
                    )
                    continue

            # 3. Zero-denominator explicit refusal on 2-arg safe_div (avoid misleading 0.00% on flat totals)
            if self._reject_zero_denominator and _check_zero_two_arg_safe_div(formula, self._calc, res.values):
                res.errors.append(
                    f"ERROR_ZERO_DENOMINATOR ({var_name}): mẫu số bằng 0, không xác định tỷ lệ đóng góp/tăng trưởng "
                    "(hãy tính chênh lệch tuyệt đối và dịch chuyển tỷ trọng)."
                )
                continue

            # 4. Double-percent `* 100` guard (e.g., `safe_div(a, b) * 100` with format_style='percent')
            effective_formula = formula
            if fmt_style in ("percent", "signed_percent") and _is_already_scaled_times_100(formula):
                effective_formula = f"({formula}) / 100"

            # 5. Absolute-difference percent unit guard (|x| > 1.0 with NO division -> coerce to number)
            effective_fmt: FormatStyle = fmt_style
            unit_coerced = False
            if fmt_style in ("percent", "signed_percent") and not _has_division_or_ratio_call(effective_formula):
                try:
                    probe_tr = self._calc.evaluate(
                        formula=effective_formula,
                        inputs=step_inputs,
                        description="unit_guard_probe",
                        calc_id="PROBE",
                        format_style="number",
                        allow_mixed_currencies=True,
                    )
                    if abs(probe_tr.result) > 1.0:
                        effective_fmt = "number"
                        unit_coerced = True
                except CalculatorError:
                    pass

            badge_id = (
                f"SCEN-{scen_offset + len(res.scenario_traces) + 1}"
                if eff_mode == "scenario"
                else f"CALC-{self._offset + len(res.calc_traces) + 1}"
            )
            try:
                trace = self._calc.evaluate(
                    formula=effective_formula,
                    inputs=step_inputs,
                    description=desc,
                    calc_id=badge_id,
                    format_style=effective_fmt,
                    allow_mixed_currencies=True,
                )
            except UnsafeFormulaError:
                raise
            except (ZeroDenominatorError, CalculatorError) as exc:
                res.errors.append(f"{var_name}: {exc}")
                continue

            res.values[var_name] = trace.result
            grounded_pool.append(float(trace.result))
            td = trace.to_dict()
            enriched_inputs: dict[str, dict[str, Any]] = {}
            for inp_k, inp_v in (td.get("inputs") or {}).items():
                entry = dict(inp_v) if isinstance(inp_v, Mapping) else {"value": inp_v}
                if isinstance(entry.get("value"), (int, float)):
                    entry.setdefault("unit", _infer_input_unit(str(inp_k), float(entry["value"])))
                if str(inp_k) in assumption_names:
                    entry["source"] = "SCENARIO_ASSUMPTION"
                enriched_inputs[str(inp_k)] = entry
            for c_idx, c_val in enumerate(_extract_formula_constants(formula), start=1):
                enriched_inputs[f"param_{c_idx}"] = {
                    "value": c_val,
                    "unit": "RATIO" if 0.0 < abs(c_val) <= 1.0 else "NUMBER",
                }
            td["inputs"] = enriched_inputs
            td["ticker"] = self.ticker
            td["var_name"] = var_name
            td["format_style"] = effective_fmt
            td["unit_coerced"] = unit_coerced
            td["mode"] = eff_mode

            if eff_mode == "scenario":
                td.pop("calc_id", None)
                td["scen_id"] = badge_id
                td["assumptions"] = list(valid_assumptions)
                td["source"] = "SCENARIO_SANDBOX"
                res.scenario_traces.append(td)
            else:
                td["source"] = "CODEMODE_PROOF_SANDBOX"
                res.calc_traces.append(td)

        # Only propagate grounded fact outputs back to `self.variables` (never leak scenario assumptions into fact mode!)
        if eff_mode == "fact":
            self.variables.update(res.values)
            self._offset += len(res.calc_traces)
        return res
