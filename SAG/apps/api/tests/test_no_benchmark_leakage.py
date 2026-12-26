"""Layer 1 Guardrail: Prevent benchmark-answer literals and ticker examples from leaking into production code.

Scans every Python source file under `SAG/apps/api/sag_api/` (excluding `tests/`) and fails if any
banned benchmark-specific entity, answer phrase, calibrated experiment tag, or concrete ticker
prompt example is present.

Created in P0 (expected Red until P1 cleans all production leaks -> K1 = 0).
"""

from __future__ import annotations

import re
from pathlib import Path

import yaml

SAG_API_ROOT = Path(__file__).resolve().parents[1] / "sag_api"
HELDOUT_FIXTURE = Path(__file__).resolve().parent / "eval" / "heldout_questions.yaml"

# Match both literal whitespace and regex `\s+` tokens used inside pattern definitions.
_WS = r"(?:\s+|\\s[+*?]?)"

BANNED_PRODUCTION_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("toshikazu", re.compile(r"toshikazu", re.IGNORECASE)),
    ("masterise", re.compile(r"masterise", re.IGNORECASE)),
    ("yeah1", re.compile(r"yeah1", re.IGNORECASE)),
    ("xmainframe", re.compile(r"xmainframe", re.IGNORECASE)),
    ("beerich", re.compile(r"beerich", re.IGNORECASE)),
    ("fornix", re.compile(r"fornix", re.IGNORECASE)),
    ("erablue", re.compile(r"erablue", re.IGNORECASE)),
    ("long_chau", re.compile(rf"long{_WS}ch[aâ]u", re.IGNORECASE)),
    ("bach_hoa_xanh", re.compile(rf"b[aá]ch{_WS}h[oó]a{_WS}xanh", re.IGNORECASE)),
    ("acb_insurance", re.compile(rf"acb{_WS}insurance", re.IGNORECASE)),
    ("cong_van_so_1906", re.compile(rf"c[oô]ng{_WS}v[aă]n.*1906", re.IGNORECASE)),
    ("hardcoded_margin_2_5_4_5", re.compile(r"2[,.]5%\s*[–—-]\s*4[,.]5%")),
    ("hpg_s2_benchmark", re.compile(r"\bHPG\s+S2\b", re.IGNORECASE)),
    ("mwg_erablue_benchmark", re.compile(r"\bMWG\s+EraBlue\b", re.IGNORECASE)),
    ("pilot_24_benchmark", re.compile(r"\bPILOT_24\b", re.IGNORECASE)),
    ("experiment_e4b", re.compile(r"\bE4b\b", re.IGNORECASE)),
    (
        "hardcoded_fpt_retail_brand_regex",
        re.compile(r"FPT\\s\+\(\?:Long|FPT\s+(?:Long\s+Châu|Shop|Retail)", re.IGNORECASE),
    ),
)

BANNED_PROMPT_TICKER_EXAMPLES: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("prompt_example_phan_tich_mwg", re.compile(r"Phân tích\s+MWG", re.IGNORECASE)),
    ("prompt_example_tim_hieu_hpg", re.compile(r"Tìm hiểu\s+HPG", re.IGNORECASE)),
)


def _iter_production_python_files() -> list[Path]:
    return sorted(
        p
        for p in SAG_API_ROOT.rglob("*.py")
        if "__pycache__" not in p.parts and "tests" not in p.parts
    )


def test_zero_benchmark_answer_literals_in_production_code() -> None:
    violations: list[str] = []
    for path in _iter_production_python_files():
        rel = path.relative_to(SAG_API_ROOT.parent).as_posix()
        for line_no, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            for label, pattern in BANNED_PRODUCTION_PATTERNS:
                if pattern.search(line):
                    violations.append(f"{rel}:{line_no} [{label}] -> {line.strip()[:120]}")
    assert not violations, (
        f"Found {len(violations)} benchmark-answer literal leak(s) in production sag_api/ code:\n"
        + "\n".join(violations)
    )


def test_zero_concrete_ticker_examples_in_prompts() -> None:
    violations: list[str] = []
    research_dir = SAG_API_ROOT / "research"
    for path in sorted(research_dir.rglob("*.py")):
        if "__pycache__" in path.parts:
            continue
        rel = path.relative_to(SAG_API_ROOT.parent).as_posix()
        for line_no, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            for label, pattern in BANNED_PROMPT_TICKER_EXAMPLES:
                if pattern.search(line):
                    violations.append(f"{rel}:{line_no} [{label}] -> {line.strip()[:120]}")
    assert not violations, (
        f"Found {len(violations)} concrete ticker prompt example(s) in sag_api/research/:\n"
        + "\n".join(violations)
    )


def test_heldout_eval_fixture_structure_and_isolation() -> None:
    """Validate the 40-question held-out suite stays clean, balanced, and answer-free."""
    raw = yaml.safe_load(HELDOUT_FIXTURE.read_text(encoding="utf-8"))
    questions = raw["questions"]
    assert len(questions) == 40

    old_benchmark_tickers = {"FPT", "TCB", "FRT", "MWG", "HPG", "ACB"}
    seen_ids: set[str] = set()
    sectors: dict[str, set[str]] = {}
    for q in questions:
        qid = q["id"]
        assert qid not in seen_ids, f"Duplicate held-out question id: {qid}"
        seen_ids.add(qid)
        assert q["ticker"] not in old_benchmark_tickers, (
            f"Held-out question {qid} uses legacy benchmark ticker {q['ticker']}"
        )
        assert "answer" not in q and "expected_answer" not in q, (
            f"Held-out question {qid} must store grading criteria only, never answers"
        )
        assert q.get("grading_criteria") and len(q["grading_criteria"]) >= 3
        sectors.setdefault(q["sector"], set()).add(q["dimension"])

    assert len(sectors) == 10
    expected_dims = {"past_lookup", "causal_attribution", "present_context", "future_outlook"}
    for sec, dims in sectors.items():
        assert dims == expected_dims, f"Sector {sec} missing dimensions: {expected_dims - dims}"
