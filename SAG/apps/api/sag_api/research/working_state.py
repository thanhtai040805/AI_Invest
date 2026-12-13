"""Live Metacognitive Working State & Verified Enterprise Understanding Store (`working_state.py`).

Implements two distinct, first-class memory structures for `Unified Adaptive Brain v1.0` (`ARCH_U+`):
1. `LiveWorkingState` (Intra-turn metacognitive ledger — Python-updated after every tool call, 0 LLM tokens):
   Tracks the 5 live self-awareness slots across every round of the active turn:
   - `obligations`: clauses owed to the verbatim user query (`OPEN` | `ANSWERED` | `INSUFFICIENT_DATA` | `CLARIFICATION_NEEDED`)
   - `origin_registry`: provenance tags (`DATA_PIT` | `CALC` | `AI_HYPOTHESIS` | `USER_PREMISE` | `REFUTED`)
   - `actions_and_limits`: exact tool execution log (`FOUND` | `NOT_FOUND` | `TOOL_ERROR` | `PIT_FILTERED` | `LOADED` | `EXECUTED`)
   - `answer_delta`: concise deltas describing how new evidence confirmed, narrowed, or reversed a claim
   - `prior_claims_under_review`: prior-turn claims challenged by the user or contradicted by fresh evidence
2. `EnterpriseUnderstandingWorkspace` (Cross-turn verified knowledge stored inside `story_workspace`, 0 DB migration):
   Persisted ONLY AFTER Step 6 verification passes (`schema_version="eu_v1"`), keeping 4 cleanly separated buckets:
   - `verified_facts_and_calcs`
   - `verified_findings` (with anchor excerpts & citation IDs supporting passive highlight follow-up `E4.3`)
   - `conditional_or_open_gaps`
   - `refuted_or_corrected_claims` (prevents refuted claims from resurrecting in later turns, `E3.1-E3.3`)
   - `user_corrections`
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, Literal

ObligationStatus = Literal["OPEN", "ANSWERED", "INSUFFICIENT_DATA", "CLARIFICATION_NEEDED"]
ClaimOrigin = Literal["DATA_PIT", "CALC", "AI_HYPOTHESIS", "USER_PREMISE", "REFUTED"]
ActionStatus = Literal["FOUND", "NOT_FOUND", "TOOL_ERROR", "PIT_FILTERED", "LOADED", "EXECUTED"]
PriorReviewStatus = Literal["UNDER_REVIEW", "UPHELD", "CORRECTED", "REFUTED", "SCOPE_CHANGED"]

EU_SCHEMA_VERSION = "eu_v1"


@dataclass
class ObligationItem:
    id: str
    clause: str
    status: ObligationStatus = "OPEN"
    evidence_refs: list[str] = field(default_factory=list)
    note: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "clause": self.clause,
            "status": self.status,
            "evidence_refs": list(self.evidence_refs),
            "note": self.note,
        }


@dataclass
class TaggedClaim:
    claim: str
    origin: ClaimOrigin
    source_refs: list[str] = field(default_factory=list)
    conditions: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "claim": self.claim,
            "origin": self.origin,
            "source_refs": list(self.source_refs),
            "conditions": self.conditions,
        }


@dataclass
class ActionRecord:
    round_no: int
    tool_name: str
    target: str
    status: ActionStatus
    summary: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "round_no": self.round_no,
            "tool_name": self.tool_name,
            "target": self.target,
            "status": self.status,
            "summary": self.summary,
        }


@dataclass
class PriorClaimReview:
    prior_claim: str
    status: PriorReviewStatus = "UNDER_REVIEW"
    basis: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "prior_claim": self.prior_claim,
            "status": self.status,
            "basis": self.basis,
        }


@dataclass
class LiveWorkingState:
    """Intra-turn metacognitive ledger updated deterministically by Python after each tool batch."""

    original_query: str
    ticker_scope: list[str] = field(default_factory=list)
    as_of_date: str = ""
    obligations: list[ObligationItem] = field(default_factory=list)
    origin_registry: list[TaggedClaim] = field(default_factory=list)
    actions_and_limits: list[ActionRecord] = field(default_factory=list)
    answer_delta: list[str] = field(default_factory=list)
    prior_claims_under_review: list[PriorClaimReview] = field(default_factory=list)

    def add_obligation(self, clause: str, *, status: ObligationStatus = "OPEN") -> ObligationItem:
        clean = " ".join(str(clause or "").split()).strip()
        item = ObligationItem(id=f"OB-{len(self.obligations) + 1}", clause=clean, status=status)
        self.obligations.append(item)
        return item

    def update_obligation(
        self,
        obligation_id: str,
        *,
        status: ObligationStatus,
        evidence_refs: Sequence[str] = (),
        note: str = "",
    ) -> None:
        for ob in self.obligations:
            if ob.id == obligation_id:
                ob.status = status
                for ref in evidence_refs:
                    if ref and ref not in ob.evidence_refs:
                        ob.evidence_refs.append(ref)
                if note:
                    ob.note = note[:240]
                return

    def register_claim(
        self,
        claim: str,
        *,
        origin: ClaimOrigin,
        source_refs: Sequence[str] = (),
        conditions: str = "",
    ) -> None:
        clean = " ".join(str(claim or "").split()).strip()[:260]
        if not clean:
            return
        self.origin_registry.append(
            TaggedClaim(
                claim=clean,
                origin=origin,
                source_refs=[str(r) for r in source_refs if str(r).strip()],
                conditions=conditions[:220],
            )
        )
        if len(self.origin_registry) > 16:
            self.origin_registry = self.origin_registry[-16:]

    def record_action(
        self,
        *,
        round_no: int,
        tool_name: str,
        target: str,
        status: ActionStatus,
        summary: str = "",
    ) -> None:
        self.actions_and_limits.append(
            ActionRecord(
                round_no=int(round_no),
                tool_name=str(tool_name),
                target=str(target)[:100],
                status=status,
                summary=" ".join(str(summary or "").split())[:200],
            )
        )
        if len(self.actions_and_limits) > 16:
            self.actions_and_limits = self.actions_and_limits[-16:]

    def record_delta(self, delta_note: str) -> None:
        clean = " ".join(str(delta_note or "").split()).strip()[:240]
        if clean and clean not in self.answer_delta:
            self.answer_delta.append(clean)
            if len(self.answer_delta) > 8:
                self.answer_delta = self.answer_delta[-8:]

    def flag_prior_claim(
        self,
        prior_claim: str,
        *,
        status: PriorReviewStatus = "UNDER_REVIEW",
        basis: str = "",
    ) -> None:
        clean = " ".join(str(prior_claim or "").split()).strip()[:240]
        if not clean:
            return
        for existing in self.prior_claims_under_review:
            if existing.prior_claim == clean:
                existing.status = status
                if basis:
                    existing.basis = basis[:220]
                return
        self.prior_claims_under_review.append(
            PriorClaimReview(prior_claim=clean, status=status, basis=basis[:220])
        )

    def has_contradiction_or_review(self) -> bool:
        return bool(
            self.prior_claims_under_review
            or any(c.origin == "REFUTED" for c in self.origin_registry)
        )

    def render_compact_block(self, *, max_chars: int = 1200) -> str:
        """Render a concise <WORKING_STATE> snapshot (~250 tokens max) for the next round."""
        lines: list[str] = ["<WORKING_STATE>"]
        if self.obligations:
            ob_parts = [
                f"{ob.id} [{ob.status}]: {ob.clause}" + (f" ({ob.note})" if ob.note else "")
                for ob in self.obligations[:5]
            ]
            lines.append("1. Nghĩa vụ với câu hỏi gốc: " + " | ".join(ob_parts))
        if self.origin_registry:
            orig_parts = [
                f"[{c.origin}] {c.claim}" + (f" ({','.join(c.source_refs)})" if c.source_refs else "")
                for c in self.origin_registry[-6:]
            ]
            lines.append("2. Xuất xứ căn cứ/tiền đề: " + " ; ".join(orig_parts))
        if self.actions_and_limits:
            act_parts = [
                f"R{a.round_no}:{a.tool_name}({a.target})->{a.status}"
                + (f"[{a.summary[:80]}]" if a.summary else "")
                for a in self.actions_and_limits[-6:]
            ]
            lines.append("3. Đã kiểm & giới hạn: " + " ; ".join(act_parts))
        if self.answer_delta:
            lines.append("4. Thay đổi đối với đáp án: " + " ; ".join(self.answer_delta[-4:]))
        if self.prior_claims_under_review:
            pr_parts = [
                f"[{p.status}] {p.prior_claim}" + (f" — {p.basis}" if p.basis else "")
                for p in self.prior_claims_under_review[:4]
            ]
            lines.append("5. Nhận định cũ đang kiểm lại: " + " ; ".join(pr_parts))
        lines.append("</WORKING_STATE>")
        rendered = "\n".join(lines)
        if len(rendered) > max_chars:
            return rendered[: max_chars - 20].rstrip() + "\n</WORKING_STATE>"
        return rendered

    def to_dict(self) -> dict[str, Any]:
        return {
            "original_query": self.original_query,
            "ticker_scope": list(self.ticker_scope),
            "as_of_date": self.as_of_date,
            "obligations": [o.to_dict() for o in self.obligations],
            "origin_registry": [c.to_dict() for c in self.origin_registry],
            "actions_and_limits": [a.to_dict() for a in self.actions_and_limits],
            "answer_delta": list(self.answer_delta),
            "prior_claims_under_review": [p.to_dict() for p in self.prior_claims_under_review],
        }


@dataclass
class EnterpriseUnderstandingWorkspace:
    """Verified cross-turn enterprise knowledge stored inside `story_workspace` (0 DB migrations).

    Committed ONLY after Step 6 verification passes so unverified drafts or canceled turns
    never pollute future turns.
    """

    schema_version: str = EU_SCHEMA_VERSION
    ticker: str = ""
    as_of_date: str = ""
    period_scope: str = ""
    verified_facts_and_calcs: list[dict[str, Any]] = field(default_factory=list)
    verified_findings: list[dict[str, Any]] = field(default_factory=list)
    conditional_or_open_gaps: list[dict[str, Any]] = field(default_factory=list)
    refuted_or_corrected_claims: list[dict[str, Any]] = field(default_factory=list)
    user_corrections: list[str] = field(default_factory=list)
    # Backward-compatible mirror fields for legacy inspectors expecting SessionStoryWorkspace keys
    turn_count: int = 1
    last_answer_excerpt: str = ""

    def record_verified_fact_or_calc(
        self,
        *,
        ref_id: str,
        summary: str,
        formula: str = "",
        formatted: str = "",
        period: str = "",
        scope: str = "",
    ) -> None:
        entry = {
            "id": str(ref_id),
            "summary": " ".join(str(summary or "").split())[:220],
            "formula": str(formula)[:180],
            "formatted": str(formatted)[:60],
            "period": str(period)[:40],
            "scope": str(scope)[:80],
        }
        # Deduplicate by ref_id + summary
        self.verified_facts_and_calcs = [
            x for x in self.verified_facts_and_calcs if not (x.get("id") == entry["id"] and x.get("summary") == entry["summary"])
        ]
        self.verified_facts_and_calcs.append(entry)
        if len(self.verified_facts_and_calcs) > 16:
            self.verified_facts_and_calcs = self.verified_facts_and_calcs[-16:]

    def record_verified_finding(
        self,
        *,
        claim: str,
        citation_ids: Sequence[str] = (),
        conditions: str = "",
        anchor_excerpt: str = "",
    ) -> None:
        clean = " ".join(str(claim or "").split())[:280]
        if not clean:
            return
        self.verified_findings.append(
            {
                "claim": clean,
                "citation_ids": [str(c) for c in citation_ids if str(c).strip()][:8],
                "conditions": " ".join(str(conditions or "").split())[:200],
                "anchor_excerpt": " ".join(str(anchor_excerpt or "").split())[:240],
            }
        )
        if len(self.verified_findings) > 10:
            self.verified_findings = self.verified_findings[-10:]

    def record_gap(self, *, gap: str, impact: str = "", source_status: str = "NOT_DISCLOSED") -> None:
        clean = " ".join(str(gap or "").split())[:220]
        if not clean:
            return
        self.conditional_or_open_gaps = [
            g for g in self.conditional_or_open_gaps if g.get("gap") != clean
        ]
        self.conditional_or_open_gaps.append(
            {"gap": clean, "impact": impact[:180], "status": source_status}
        )
        if len(self.conditional_or_open_gaps) > 8:
            self.conditional_or_open_gaps = self.conditional_or_open_gaps[-8:]

    def record_refuted_or_corrected(self, *, old_claim: str, reason: str, replacement: str = "") -> None:
        clean_old = " ".join(str(old_claim or "").split())[:220]
        if not clean_old:
            return
        # Remove superseded wording from verified_findings so old mistakes cannot resurrect!
        self.verified_findings = [
            f for f in self.verified_findings if clean_old.lower() not in str(f.get("claim", "")).lower()
        ]
        self.refuted_or_corrected_claims = [
            r for r in self.refuted_or_corrected_claims if r.get("old_claim") != clean_old
        ]
        self.refuted_or_corrected_claims.append(
            {
                "old_claim": clean_old,
                "reason": " ".join(str(reason or "").split())[:220],
                "replacement": " ".join(str(replacement or "").split())[:220],
            }
        )
        if len(self.refuted_or_corrected_claims) > 8:
            self.refuted_or_corrected_claims = self.refuted_or_corrected_claims[-8:]

    def to_story_workspace_dict(self) -> dict[str, Any]:
        """Serialize into `story_workspace` JSON compatible with backend `ChatHistoryMessage` (0 migration)."""
        return {
            "schema_version": self.schema_version,
            "ticker": self.ticker,
            "as_of_date": self.as_of_date,
            "period_scope": self.period_scope,
            "turn_count": self.turn_count,
            "verified_facts_and_calcs": list(self.verified_facts_and_calcs),
            "verified_findings": list(self.verified_findings),
            "conditional_or_open_gaps": list(self.conditional_or_open_gaps),
            "refuted_or_corrected_claims": list(self.refuted_or_corrected_claims),
            "user_corrections": list(self.user_corrections[-6:]),
            "last_answer_excerpt": self.last_answer_excerpt[:400],
            # Legacy-friendly keys so existing UI/inspector readers degrade gracefully
            "key_facts": [
                f"[{x.get('id', '')}] {x.get('summary', '')}: {x.get('formatted', '')}".strip(": ")
                for x in self.verified_facts_and_calcs[-8:]
            ],
            "open_threads": [g.get("gap", "") for g in self.conditional_or_open_gaps[-5:] if g.get("gap")],
        }

    @classmethod
    def from_story_workspace_dict(
        cls,
        raw: Mapping[str, Any] | None,
        *,
        fallback_ticker: str = "",
        fallback_as_of_date: str = "",
    ) -> EnterpriseUnderstandingWorkspace:
        if not isinstance(raw, Mapping):
            return cls(ticker=fallback_ticker.upper(), as_of_date=fallback_as_of_date)

        # Native eu_v1 payload
        if str(raw.get("schema_version") or "") == EU_SCHEMA_VERSION:
            return cls(
                schema_version=EU_SCHEMA_VERSION,
                ticker=str(raw.get("ticker") or fallback_ticker).strip().upper(),
                as_of_date=str(raw.get("as_of_date") or fallback_as_of_date).strip(),
                period_scope=str(raw.get("period_scope") or "").strip(),
                verified_facts_and_calcs=[
                    dict(x) for x in (raw.get("verified_facts_and_calcs") or []) if isinstance(x, Mapping)
                ][-16:],
                verified_findings=[
                    dict(x) for x in (raw.get("verified_findings") or []) if isinstance(x, Mapping)
                ][-10:],
                conditional_or_open_gaps=[
                    dict(x) for x in (raw.get("conditional_or_open_gaps") or []) if isinstance(x, Mapping)
                ][-8:],
                refuted_or_corrected_claims=[
                    dict(x) for x in (raw.get("refuted_or_corrected_claims") or []) if isinstance(x, Mapping)
                ][-8:],
                user_corrections=[str(x) for x in (raw.get("user_corrections") or []) if str(x).strip()][-6:],
                turn_count=max(1, int(raw.get("turn_count") or 1)),
                last_answer_excerpt=str(raw.get("last_answer_excerpt") or "")[:400],
            )

        # Graceful upgrade from legacy SessionStoryWorkspace dict
        ws = cls(
            schema_version=EU_SCHEMA_VERSION,
            ticker=str(raw.get("ticker") or fallback_ticker).strip().upper(),
            as_of_date=str(raw.get("as_of_date") or fallback_as_of_date).strip(),
            turn_count=max(1, int(raw.get("turn_count") or 1)),
        )
        for fact in (raw.get("key_facts") or [])[:8]:
            if str(fact).strip():
                ws.record_verified_fact_or_calc(ref_id="PRIOR", summary=str(fact))
        for gap in (raw.get("open_threads") or [])[:5]:
            if str(gap).strip():
                ws.record_gap(gap=str(gap), source_status="OPEN_FROM_PRIOR_TURN")
        for arc in (raw.get("active_arcs") or [])[:4]:
            if isinstance(arc, Mapping) and str(arc.get("headline") or "").strip():
                ws.record_verified_finding(
                    claim=str(arc.get("headline") or ""),
                    conditions="Nhận định từ workspace phiên cũ — cần kiểm lại nếu bị phản biện hoặc có dữ kiện mới.",
                )
        return ws

    def render_prompt_block(
        self,
        *,
        selected_excerpt: Mapping[str, Any] | None = None,
        max_chars: int = 2400,
    ) -> str:
        """Render clean structured <ENTERPRISE_UNDERSTANDING> block (no raw 420-char truncation!)."""
        lines: list[str] = [
            f'<ENTERPRISE_UNDERSTANDING ticker="{self.ticker or "*"}" as_of="{self.as_of_date or "latest"}" schema="{self.schema_version}">'
        ]
        if self.refuted_or_corrected_claims:
            lines.append("## Đã bác bỏ / Đính chính (KHÔNG lặp lại nhận định cũ này):")
            for r in self.refuted_or_corrected_claims[-4:]:
                rep = f" -> Chuẩn hóa: {r['replacement']}" if r.get("replacement") else ""
                lines.append(f"- [ĐÃ BÁC BỎ] \"{r.get('old_claim', '')}\" (Lý do: {r.get('reason', '')}){rep}")

        if self.verified_facts_and_calcs:
            lines.append("## Dữ kiện & Phép tính đã kiểm chứng từ lượt trước:")
            for f in self.verified_facts_and_calcs[-8:]:
                val_part = f": {f['formatted']}" if f.get("formatted") else ""
                fm_part = f" [công thức: {f['formula']}]" if f.get("formula") else ""
                lines.append(f"- [{f.get('id', 'CALC')}] {f.get('summary', '')}{val_part}{fm_part}")

        if self.verified_findings:
            lines.append("## Nhận định đã kiểm (tách rõ điều kiện):")
            for fd in self.verified_findings[-5:]:
                cits = "".join(f"[{c}]" for c in (fd.get("citation_ids") or []))
                cond = f" | Điều kiện/Giới hạn: {fd['conditions']}" if fd.get("conditions") else ""
                lines.append(f"- {fd.get('claim', '')} {cits}{cond}".strip())

        if self.conditional_or_open_gaps:
            lines.append("## Khoảng trống dữ liệu / Nhận định có điều kiện:")
            for g in self.conditional_or_open_gaps[-5:]:
                imp = f" (Ảnh hưởng: {g['impact']})" if g.get("impact") else ""
                lines.append(f"- [{g.get('status', 'GAP')}] {g.get('gap', '')}{imp}")

        if self.user_corrections:
            lines.append("## Sửa đổi / Lưu ý từ nhà đầu tư:")
            for uc in self.user_corrections[-3:]:
                lines.append(f"- {uc}")

        if selected_excerpt and str(selected_excerpt.get("text") or "").strip():
            sel_text = " ".join(str(selected_excerpt.get("text") or "").split())[:500]
            sel_cits = [str(c) for c in (selected_excerpt.get("citation_ids") or []) if str(c).strip()]
            sel_calcs = [str(c) for c in (selected_excerpt.get("calc_ids") or []) if str(c).strip()]
            lines.append("<SELECTED_EXCERPT>")
            lines.append(f"- Đoạn người dùng bôi đen để hỏi sâu: \"{sel_text}\"")
            if sel_cits or sel_calcs:
                lines.append(f"- Mã căn cứ gắn với đoạn chọn: {', '.join([*sel_cits, *sel_calcs])}")
            lines.append(
                "- Quy tắc E4.3: Trả lời trực tiếp vào ĐÚNG đoạn bôi đen (mở nguồn, công thức, cơ chế và điều kiện của đúng ý này); KHÔNG lặp lại toàn bài."
            )
            lines.append("</SELECTED_EXCERPT>")

        lines.append("</ENTERPRISE_UNDERSTANDING>")
        out = "\n".join(lines)
        if len(out) > max_chars:
            return out[: max_chars - 30].rstrip() + "\n</ENTERPRISE_UNDERSTANDING>"
        return out
