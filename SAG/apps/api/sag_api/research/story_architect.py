"""Template-Free Bespoke Story-Path Architect (`story_architect.py`).

Synthesizes each company's unique causal storyline graph (`StoryMap`) bottom-up from the
cross-pollination of:
1. `Chronological Story Canvas` (multi-period executive Q&A, BCTN strategy & structural notes), and
2. `Numeric Footprints & Macro Terrain` (`story_footprints.py`).

Anti-Overfitting Invariant:
- NEVER forces a fixed 4-step plot template (no mandatory 'ceiling -> pilot -> pivot -> chessboard').
- A single-asset cash-cow utility (`NT2`), a risk-disciplined bank (`ACB`), a cyclical refiner (`BSR`),
  a global B2B tech integrator (`FPT`), and a multi-chain retailer (`MWG`) each emerge with their
  own organic `StoryArc` node sequence (`2..5` nodes) and only populate `portfolio_role_map` when
  multiple distinct business engines/JVs actually coexist.
"""

from __future__ import annotations

import json
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, Literal

StoryNodeKind = Literal[
    "ORIGIN_CONTEXT",
    "ENABLER_PROOF",
    "ACTIVE_THRUST",
    "HORIZON_PAYOFF",
    "FRICTION_BOUNDARY",
]

VALID_STORY_NODE_KINDS: frozenset[str] = frozenset(
    {
        "ORIGIN_CONTEXT",
        "ENABLER_PROOF",
        "ACTIVE_THRUST",
        "HORIZON_PAYOFF",
        "FRICTION_BOUNDARY",
    }
)

_THINK_TAG_RE = re.compile(r"<think>.*?</think>", re.IGNORECASE | re.DOTALL)
_JSON_FENCE_RE = re.compile(r"^```(?:json)?\s*|\s*```$", re.IGNORECASE)
_UNBADGED_STORY_METRIC_RE = re.compile(
    r"(?:~|\b)?[+-]?\d+(?:[.,]\d+)*(?:\s*[–\-~]\s*[+-]?\d+(?:[.,]\d+)*)?\s*"
    r"(?:%|bps|điểm(?:\s+cơ\s+bản|\s+phần\s+trăm)?|tỷ(?:\s*đồng|\s*USD|\s*đô)?|"
    r"triệu(?:\s*đồng|\s*USD|\s*đô)?|nghìn\s*tỷ|USD|đô|đồng/cổ\s+phiếu|đ/cp|cửa\s+hàng|lần|x)(?![a-zA-ZÀ-ỹ])",
    re.IGNORECASE | re.UNICODE,
)


def _scrub_unbadged_story_nums(text: str) -> str:
    return _UNBADGED_STORY_METRIC_RE.sub("[số liệu đối chiếu tại thẻ kiểm chứng]", text or "")


@dataclass(frozen=True, slots=True)
class StoryNode:
    kind: StoryNodeKind
    summary: str


@dataclass(frozen=True, slots=True)
class StoryArc:
    arc_id: str
    title: str
    nodes: tuple[StoryNode, ...]
    proof_skills: tuple[str, ...] = ()
    doc_probes: tuple[str, ...] = ()

    def render_chain(self) -> str:
        chain_txt = " -> ".join(f"[{n.kind}] {n.summary}" for n in self.nodes)
        return f"• ({self.arc_id}) {self.title}\n  Mạch nhân quả: {chain_txt}"


@dataclass(frozen=True, slots=True)
class PortfolioRoleItem:
    unit: str
    role: str
    horizon: str


@dataclass(frozen=True, slots=True)
class StoryMap:
    tickers: tuple[str, ...]
    core_thesis: str
    story_arcs: tuple[StoryArc, ...]
    portfolio_role_map: tuple[PortfolioRoleItem, ...] = ()
    codemode_steps: tuple[dict[str, Any], ...] = field(default_factory=tuple)

    def render_for_synthesis(self) -> str:
        lines: list[str] = [
            "Lưu ý kỷ luật: Khung dưới đây chỉ định hướng cấu trúc mạch câu chuyện & phân vai các mảng; "
            "MỌI con số cụ thể đưa vào câu trả lời BẮT BUỘC lấy từ `<VERIFIED_CLAIM_CARDS>` kèm mã `[CALC-*]`/`[C#]`!",
            f"- Luận đề trung tâm của doanh nghiệp: {_scrub_unbadged_story_nums(self.core_thesis)}",
            "- Các mạch câu chuyện tự sinh từ dữ liệu chữ & số:",
        ]
        for arc in self.story_arcs:
            lines.append(_scrub_unbadged_story_nums(arc.render_chain()))
        if self.portfolio_role_map:
            lines.append("- Bản đồ phân vai & chân trời thời gian giữa các mảng/đơn vị (tránh nhập nhằng vai trò):")
            for r in self.portfolio_role_map:
                lines.append(
                    f"  * {_scrub_unbadged_story_nums(r.unit)}: "
                    f"{_scrub_unbadged_story_nums(r.role)} [Khung thời gian: {r.horizon}]"
                )
        return "\n".join(lines)

    def to_dict(self) -> dict[str, Any]:
        return {
            "tickers": list(self.tickers),
            "core_thesis": self.core_thesis,
            "story_arcs": [
                {
                    "arc_id": a.arc_id,
                    "title": a.title,
                    "nodes": [{"kind": n.kind, "summary": n.summary} for n in a.nodes],
                    "proof_skills": list(a.proof_skills),
                    "doc_probes": list(a.doc_probes),
                }
                for a in self.story_arcs
            ],
            "portfolio_role_map": [
                {"unit": r.unit, "role": r.role, "horizon": r.horizon} for r in self.portfolio_role_map
            ],
            "codemode_steps": [dict(st) for st in self.codemode_steps],
        }


STORY_ARCHITECT_SYSTEM_PROMPT = (
    "Bạn là Kiến trúc sư Giải mã Câu chuyện Doanh nghiệp (Principal Business-Story Strategist) của AIInvest.\n"
    "Nhiệm vụ: Đọc tổng thể Mặt phẳng Văn bản Xuyên kỳ (BCTN, Thảo luận ĐHĐCĐ, Thuyết minh) kết hợp với "
    "Dấu chân Chuyển dịch Số & Vĩ mô để TỰ NỐI CÁC MẢNH GHÉP RỜI RẠC thành con đường câu chuyện "
    "thật sự của riêng doanh nghiệp đó.\n\n"
    "NGUYÊN TẮC TƯ DUY CỐT LÕI (CHỐNG LIỆT KÊ & CHỐNG OVERFITTING):\n"
    "1. KHÔNG TÓM TẮT RỜI RẠC TỪNG ĐOẠN VĂN HAY TỪNG CHỈ SỐ: Hãy hỏi 'Sự kiện ở trang/kỳ A liên hệ nhân–quả "
    "gì với nước cờ ở trang/kỳ B và dấu chân biến động trên con số C?'. Nối các bước chuyển tiếp theo đúng "
    "trình tự vận động thực tế.\n"
    "2. TUYỆT ĐỐI KHÔNG ÉP KHUÔN CỐT TRUYỆN MẪU: Mỗi doanh nghiệp có bản chất khác hẳn nhau:\n"
    "   - Nếu là tập đoàn đa chuỗi/đa mảng đang chuyển giao thế hệ tăng trưởng, hãy chỉ rõ mạch tiến hóa của "
    "từng mũi nhọn và lập `portfolio_role_map` phân định rạch ròi mảng nào nuôi dòng tiền hiện tại, mảng nào "
    "bứt phá lợi nhuận trung hạn, mảng nào là hạt giống mở không gian dài hạn.\n"
    "   - Nếu là doanh nghiệp đơn tài sản / thu hoạch cổ tức / chu kỳ hàng hóa / ngân hàng phòng thủ / tái cơ "
    "cấu nợ, chỉ dựng ĐÚNG 1–2 mạch câu chuyện phản ánh đúng vật lý kinh doanh của nó (để "
    "`portfolio_role_map: []`, tuyệt đối không bịa ra 'bước thử nghiệm' hay 'bàn cờ đa mảng' khi dữ liệu "
    "không có).\n"
    "3. CON SỐ & VĨ MÔ ĐÓNG VAI KIỂM CHỨNG VÀ LÀM SẮC NÉT CÂU CHUYỆN:\n"
    "   - Chọn `proof_skills` (từ danh mục SDK) và có thể viết `codemode_steps` (các công thức tính trên biến "
    "có sẵn để đo quy mô, tiến độ hoàn thành kế hoạch, quy đổi tỷ lệ sở hữu liên doanh, hoặc chặn biên khi "
    "thiếu biên ròng riêng lẻ) nhằm chứng minh từng câu chuyện đã hiện lên kết quả thật đến đâu và đang "
    "thuận gió hay ngược gió Vĩ mô.\n\n"
    "Xuất ra ĐÚNG MỘT JSON hợp lệ theo cấu trúc:\n"
    "{\n"
    '  "core_thesis": "1-2 câu đúc kết sắc bén câu chuyện lớn nhất đang định hình doanh nghiệp",\n'
    '  "story_arcs": [\n'
    "    {\n"
    '      "arc_id": "S1",\n'
    '      "title": "Tên mạch câu chuyện cụ thể gắn với hành động thật của doanh nghiệp",\n'
    '      "nodes": [\n'
    '        {"kind": "ORIGIN_CONTEXT | ENABLER_PROOF | ACTIVE_THRUST | HORIZON_PAYOFF | FRICTION_BOUNDARY", '
    '"summary": "mắt xích cụ thể"}\n'
    "      ],\n"
    '      "proof_skills": ["tên_skill_kiểm_chứng"],\n'
    '      "doc_probes": ["doc:AGM_TARGETS|cụm truy vấn ngắn nếu cần khoan thêm chi tiết bị khuyết"]\n'
    "    }\n"
    "  ],\n"
    '  "portfolio_role_map": [\n'
    '    {"unit": "Tên mảng/công ty con/liên doanh", "role": "Vai trò thực chất", "horizon": "Ngắn/Trung/Dài hạn"}\n'
    "  ],\n"
    '  "codemode_steps": [\n'
    '    {"var": "ten_bien", "formula": "bieu_thuc_toan_an_toan", '
    '"description": "mô tả ý nghĩa phục vụ câu chuyện", "format_style": "percent|ratio|number"}\n'
    "  ]\n"
    "}"
)


def _extract_json_dict(raw_text: str) -> dict[str, Any] | None:
    cleaned = _THINK_TAG_RE.sub("", raw_text or "").strip()
    cleaned = _JSON_FENCE_RE.sub("", cleaned).strip()
    candidates = [cleaned]
    if "{" in cleaned and "}" in cleaned:
        candidates.append(cleaned[cleaned.find("{") : cleaned.rfind("}") + 1])
    for cand in candidates:
        if not cand:
            continue
        try:
            parsed = json.loads(cand)
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            continue
    return None


def parse_and_validate_story_map(
    raw: Mapping[str, Any] | str,
    *,
    tickers: Sequence[str],
) -> StoryMap:
    """Deterministically validate & sanitize a `StoryMap` (`0` LLM tokens, never forces artificial steps)."""
    norm_tks = tuple(dict.fromkeys(str(t).strip().upper() for t in tickers if t and str(t).strip()))
    obj: Mapping[str, Any] | None = raw if isinstance(raw, Mapping) else _extract_json_dict(str(raw))
    if not obj:
        return StoryMap(tickers=norm_tks, core_thesis="", story_arcs=())

    thesis = str(obj.get("core_thesis") or "").strip()[:600]
    arcs: list[StoryArc] = []
    for idx, raw_arc in enumerate((obj.get("story_arcs") or ())[:4], start=1):
        if not isinstance(raw_arc, Mapping):
            continue
        title = str(raw_arc.get("title") or "").strip()[:240]
        nodes: list[StoryNode] = []
        for rn in (raw_arc.get("nodes") or ())[:5]:
            if not isinstance(rn, Mapping):
                continue
            k_raw = str(rn.get("kind") or "ACTIVE_THRUST").strip().upper()
            kind: StoryNodeKind = k_raw if k_raw in VALID_STORY_NODE_KINDS else "ACTIVE_THRUST"  # type: ignore[assignment]
            summ = str(rn.get("summary") or "").strip()[:320]
            if summ:
                nodes.append(StoryNode(kind=kind, summary=summ))
        if not title and not nodes:
            continue
        if not title and nodes:
            title = nodes[0].summary[:120]
        skills = tuple(dict.fromkeys(str(s).strip() for s in (raw_arc.get("proof_skills") or ()) if str(s).strip()))[:4]
        probes = tuple(
            dict.fromkeys(str(p).strip()[:160] for p in (raw_arc.get("doc_probes") or ()) if str(p).strip())
        )[:2]
        arcs.append(
            StoryArc(
                arc_id=str(raw_arc.get("arc_id") or f"S{idx}")[:12],
                title=title,
                nodes=tuple(nodes),
                proof_skills=skills,
                doc_probes=probes,
            )
        )

    roles: list[PortfolioRoleItem] = []
    for rr in (obj.get("portfolio_role_map") or ())[:6]:
        if not isinstance(rr, Mapping):
            continue
        u = str(rr.get("unit") or "").strip()[:100]
        role = str(rr.get("role") or "").strip()[:220]
        hor = str(rr.get("horizon") or "").strip()[:80]
        if u and role:
            roles.append(PortfolioRoleItem(unit=u, role=role, horizon=hor or "Trung - dài hạn"))

    cm_steps: list[dict[str, Any]] = []
    for st in (obj.get("codemode_steps") or ())[:6]:
        if isinstance(st, Mapping) and st.get("formula") and st.get("var"):
            cm_steps.append(
                {
                    "var": str(st["var"]).strip()[:48],
                    "formula": str(st["formula"]).strip()[:200],
                    "description": str(st.get("description") or st["var"]).strip()[:200],
                    "format_style": str(st.get("format_style") or "number").strip().lower(),
                }
            )

    return StoryMap(
        tickers=norm_tks,
        core_thesis=thesis,
        story_arcs=tuple(arcs),
        portfolio_role_map=tuple(roles),
        codemode_steps=tuple(cm_steps),
    )


def build_fallback_story_map(
    *,
    tickers: Sequence[str],
    structural_pointers: Sequence[Any] = (),
    footprints: Sequence[Any] = (),
) -> StoryMap:
    """Zero-token deterministic StoryMap distilled organically from `StructuralPointer`s + `Footprints`."""
    norm_tks = tuple(dict.fromkeys(str(t).strip().upper() for t in tickers if t and str(t).strip()))
    arcs: list[StoryArc] = []
    skills_union: list[str] = []
    for fp in footprints:
        for sk in getattr(fp, "suggested_skills", ()) or ():
            if sk and sk not in skills_union:
                skills_union.append(str(sk))

    for tk in norm_tks[:3]:
        tk_ptrs = [p for p in structural_pointers if str(getattr(p, "ticker", "")).upper() == tk]
        tk_fp = next((f for f in footprints if str(getattr(f, "ticker", "")).upper() == tk), None)
        nodes: list[StoryNode] = []
        for p in tk_ptrs[:3]:
            slot = str(getattr(p, "sub_doc_slot", "")).upper()
            kind: StoryNodeKind = (
                "ORIGIN_CONTEXT"
                if slot in {"BCTN_CORE", "BCTC_AUDITED"}
                else ("HORIZON_PAYOFF" if slot == "AGM_TARGETS" else "ACTIVE_THRUST")
            )
            exc = str(getattr(p, "excerpt", "") or "").strip()
            if exc:
                nodes.append(StoryNode(kind=kind, summary=exc[:240]))
        if tk_fp is not None:
            for fl in (getattr(tk_fp, "footprint_lines", ()) or ())[:2]:
                nodes.append(StoryNode(kind="ENABLER_PROOF", summary=str(fl)[:240]))
            for ml in (getattr(tk_fp, "macro_terrain_lines", ()) or ())[:1]:
                nodes.append(StoryNode(kind="FRICTION_BOUNDARY", summary=str(ml)[:240]))
        if nodes:
            arcs.append(
                StoryArc(
                    arc_id=f"S{len(arcs) + 1}",
                    title=f"Mạch vận động kinh doanh & tài chính trọng tâm của {tk}",
                    nodes=tuple(nodes[:4]),
                    proof_skills=tuple(skills_union[:3]),
                )
            )

    thesis = (
        f"Kết nối xuyên kỳ giữa chuyển động thực địa và cấu trúc tài chính – vĩ mô của {', '.join(norm_tks)}."
        if norm_tks
        else ""
    )
    return StoryMap(
        tickers=norm_tks,
        core_thesis=thesis,
        story_arcs=tuple(arcs),
        portfolio_role_map=(),
    )


async def discover_bespoke_story_map(
    *,
    query: str,
    tickers: Sequence[str],
    model: Any,
    structural_pointers: Sequence[Any] = (),
    subsidiary_lines: Sequence[str] = (),
    footprints: Sequence[Any] = (),
    compact_sdk_header: str = "",
    prior_workspace_summary: str = "",
) -> tuple[StoryMap, Any]:
    """Run Bespoke Story-Path Architect over `(Chronological Story Canvas + Numeric Footprints)`."""
    from sag_agent.types import AgentMessage, CancellationToken, ModelRequest, Usage

    norm_tks = tuple(dict.fromkeys(str(t).strip().upper() for t in tickers if t and str(t).strip()))
    fallback = build_fallback_story_map(
        tickers=norm_tks,
        structural_pointers=structural_pointers,
        footprints=footprints,
    )
    if not norm_tks or model is None:
        return fallback, Usage()

    prompt_parts: list[str] = [
        f"Mã trọng tâm: {', '.join(norm_tks)}",
        f"Câu hỏi nhà đầu tư: {query.strip()}",
    ]
    if prior_workspace_summary:
        prompt_parts.append(f"\n[Bản đồ câu chuyện đã xác lập ở lượt trước trong phiên]:\n{prior_workspace_summary}")
    if subsidiary_lines:
        prompt_parts.append("\n[Hệ sinh thái công ty con, liên doanh, đối thủ & độ nhạy vĩ mô]:")
        prompt_parts.extend(f"- {ln}" for ln in subsidiary_lines[:6])
    for fp in footprints:
        rendered_fp = fp.render_for_architect() if hasattr(fp, "render_for_architect") else ""
        if rendered_fp:
            prompt_parts.append("\n" + rendered_fp)
    if structural_pointers:
        prompt_parts.append("\n[Mặt phẳng Văn bản Xuyên Thời Gian (Chronological Story Canvas)]:")
        for p in structural_pointers[:12]:
            prompt_parts.append(
                f"- [{getattr(p, 'ticker', '')} · {getattr(p, 'sub_doc_slot', '')} tr.{getattr(p, 'page_from', 1)}] "
                f"{getattr(p, 'excerpt', '')}"
            )
    if compact_sdk_header:
        prompt_parts.append("\n" + compact_sdk_header)

    req = ModelRequest(
        messages=(
            AgentMessage(role="system", content=STORY_ARCHITECT_SYSTEM_PROMPT),
            AgentMessage(role="user", content="\n".join(prompt_parts)),
        ),
        tools=(),
        turn=1,
        metadata={},
    )
    in_tok = out_tok = cached_tok = reas_tok = 0
    chunks: list[str] = []
    try:
        async for chunk in model.stream_turn(req, CancellationToken()):
            if chunk.usage is not None:
                in_tok = max(in_tok, chunk.usage.input_tokens)
                out_tok = max(out_tok, chunk.usage.output_tokens)
                cached_tok = max(cached_tok, chunk.usage.cached_tokens)
                reas_tok = max(reas_tok, chunk.usage.reasoning_tokens)
            if chunk.text_delta:
                chunks.append(chunk.text_delta)
    except Exception:  # noqa: BLE001
        return fallback, Usage()

    usage = Usage(
        input_tokens=in_tok,
        output_tokens=out_tok,
        cached_tokens=cached_tok,
        reasoning_tokens=reas_tok,
    )
    parsed = parse_and_validate_story_map("".join(chunks), tickers=norm_tks)
    if not parsed.story_arcs:
        return fallback, usage
    return parsed, usage
