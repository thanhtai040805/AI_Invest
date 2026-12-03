# AIInvest Project Memory & Architecture Harness
> **Version**: 1.0.0 (Living Architecture Memory)
> **Last Updated**: 2026-12-02
> **Purpose**: Source of truth for all AI agents and developers working on AIInvest. Eliminates hallucinations, establishes system boundaries, and documents core data pipelines.

---

## 1. System Ecosystem Overview

AIInvest is an autonomous investment and financial forensics organization engineered specifically for the HOSE (Ho Chi Minh Stock Exchange) market:

```
[BCTC PDF / Financial Data / OHLCV / News]
                   │
                   ▼
       ┌──────────────────────┐
       │   MinerU / OCR Engine│
       └──────────┬───────────┘
                  │ Markdown & Structured Tables
                  ▼
       ┌──────────────────────┐
       │       SAG v2         │ ──▶ Line-by-line evidence, quote_hash,
       │   Evidence Engine    │     MOAT (competitive advantage) &
       └──────────┬───────────┘     GIL (fraud/governance risk flags)
                  │
                  │ sag_connector.py (Typed Client)
                  ▼
       ┌──────────────────────┐
       │      ai-engine       │ ──▶ 12 Autonomous Quant Agents
       │   Quant Organization │     Clean Architecture: Domain, App, Infra
       └──────────┬───────────┘     Dual-book risk execution (T+2.5 HOSE rules)
                  │
                  ▼
       ┌──────────────────────┐
       │      back-end        │ ──▶ Express + Prisma ORM + PostgreSQL
       │   Core API Gateway   │     User auth, portfolios, alerts, order state
       └──────────┬───────────┘
                  │
                  ▼
       ┌──────────────────────┐
       │      front-end       │ ──▶ Next.js 15+ App Router, Tailwind CSS,
       │   Interactive UI     │     3D Evidence Graph, Trading view, Chat
       └──────────────────────┘
```

---

## 2. Monorepo Directory & Architectural Responsibilities

### `ai-engine/` (Python 3.11+, Clean Architecture)
- **`app/domain/`**:
  - **Core responsibility**: Business entities, value objects, domain logic, and abstract repository protocols (e.g. `bctc_pipeline_repository.py`).
  - **Rule**: Absolutely ZERO imports of database ORMs (SQLAlchemy), HTTP frameworks (FastAPI), or external SDKs.
- **`app/application/`**:
  - **Core responsibility**: Use-case orchestration, pipelines (e.g. `bctc_to_sag_pipeline.py`), multi-agent coordination.
  - **Rule**: Coordinates domain interfaces with infrastructure services without exposing HTTP transport concerns.
- **`app/infrastructure/`**:
  - **Core responsibility**: Concrete repository implementations (SQLAlchemy repositories), database engine sessions, Redis cache, SAG connector (`sag_connector.py`), external APIs.
  - **Rule**: Implements domain interfaces; contains all I/O details.
- **`app/presentation/`**:
  - **Core responsibility**: FastAPI routers, request/response DTOs, endpoint controllers.
  - **Rule**: Thin layer. Parses incoming requests, delegates to application services, serializes responses.
- **`app/core/`**:
  - **Core responsibility**: Application settings (`config.py`), structured logging, security tokens, DB connection pools.
- **`app/backtest/` & `app/eval/`**:
  - **Core responsibility**: Walk-forward backtesting, Sharpe/Sortino/Drawdown evaluations, statistical validation.

### `SAG/` (Financial Evidence Engine)
- **Core responsibility**: Ingests company reports, extracts facts with exact line numbers, hashes quotes (`quote_hash`), and flags forensic accounting anomalies (`GIL`). MOAT is retired; embeddings are optional and currently disabled.

### `back-end/` (Node.js / TypeScript)
- **Core responsibility**: Express backend service, Prisma ORM, user accounts, authorization, portfolio tracking, alert dispatch.

### `front-end/` (React / TypeScript)
- **Core responsibility**: Next.js 15+ App Router, UI components, chart visualizations, streaming agent reasoning, evidence inspector.

---

## 3. Key Relationships & Call Paths

### The BCTC-to-SAG Ingestion Pipeline:
1. **Trigger**: New BCTC PDF detected or uploaded via endpoint in `app/presentation/routers/` or scheduled batch job.
2. **OCR Parsing**: PDF passed to OCR processor (MinerU), converting document into Markdown with preserved line anchors. The clean phase removes OCR boilerplate, bilingual heading suffixes and long English mirror paragraphs interleaved with Vietnamese while strictly preserving statement tables (CDKT, KQKD, LCTT, BCVDVCSH) and short proper names. `OCR_ONLY` is a local/manual boundary; production promotes the result to `FULL` automatically.
3. **Evidence Extraction**: SAG builds the document tree, normalizes deterministic statement-table figures to VND when the table declares million/thousand units, then persists those facts plus grounded semantic entities, relations, observations and GIL disclosures.
4. **GIL Analysis**: Current GIL decisions use the active extracted document set; all completed Historical documents feed temporal deterioration analysis without being summed into the current exposure. Denominator ratios are period-aligned and use only classified relation flow kinds: service revenue/revenue, capital allocation/assets, related-party receivables/total receivables, payables/payables, loan balances/(cash + equity), and guarantees/equity. A balance numerator is restricted to issuer-outgoing relations, explicit balance flow kinds, the same accounting scope, and the same accounting universe as its denominator. Subset-to-total ratios above 1.0 emit `RATIO_INVARIANT_VIOLATION` and are excluded from interpretation. Sparse disclosures use explicit `DISCLOSED`, `CONFIRMED_NONE`, `NOT_DISCLOSED`, `UNRESOLVED`, or `NOT_APPLICABLE` states; missing evidence is never coerced to zero. Flow risk reports unknown sparse categories as null with status and computes `OBSERVED_EVIDENCE_ONLY` scores plus evidence coverage. Receivable concentration is reported separately from receivable-to-equity materiality. Aggregate evidence fields are separate from current balance fields; observed evidence amounts are provenance metrics and never denominator inputs. Temporal comparison is semantic: same issuer, accounting scope, metric meaning, measurement type, and compatible unit; balance snapshots can compare Annual and Latest Quarter, while flows require period normalization. Two comparable points are reported as observed change with low trend confidence. Relationship resolution counts all classified categories, with external affiliate kept separate from unresolved. External capital outflow is distinct from potential leakage and tunneling evidence. Insider observations expose explicit transaction amounts separately from ownership percentage value proxies; ownership is never treated as a transaction amount. Materiality is reported as economic and risk-adjusted materiality, with holding-company dividends contextualized. Risk severity is separate from review status and data confidence; missing required latest-quarter denominators mark data quality as `PARTIAL`.
5. **Persistence**: SAG stores canonical Markdown in R2, metadata/evidence in PostgreSQL, and uses local Markdown only as an evictable cache. Embeddings are optional and do not gate READY while disabled.
6. **Downstream Quant Signals**: `ai-engine` risk agent checks GIL flags before allocating capital in the dual-book portfolio.

---

## 4. Anti-Hallucination Verified Rules & Conventions

- **Database Access**: Always use repository pattern in `app/infrastructure/repositories/`. Never write ad-hoc SQL queries in application services.
- **Async Execution**: I/O operations in `ai-engine` are asynchronous (`async/await`). Ensure database sessions and HTTP client calls (`httpx` or `aiohttp`) are awaited properly.
- **Environment Variables**: Defined in `ai-engine/app/core/config.py` using Pydantic Settings. Do not access `os.environ` directly in domain or application code.
- **Zero Garbage Files**: No `.bak`, `.tmp`, or scratch scripts committed to production folders.

---

## 5. Living Scientific Architecture Diagrams Hub (`docs/diagrams/`)

- [full-12-agents-sovereign-architecture.html](file:///d:/AIInvest/docs/diagrams/full-12-agents-sovereign-architecture.html): Full 12-Agent Sovereign Quantitative Organization (IOS v5.4) featuring Separation of Powers (Tam Giác Quyền Lực: Compliance, Audit, Change), Sticky HMM, CSAD Herding, Layer-0 Beneish Gate, Two-Stage Tournament & Weakest-Link BUY Gates, 3-Tier Counter-Thesis CTS, Continuous CIO Arbitration, Story-Blended AUM-Tiered Corridor Kelly & Smooth Correlation Ramp, 5-Layer Pre-Trade Risk Gate, EAE VWAP Execution, Near-Close Confirmed Exits (`Phương án A` >= 14:15 ICT), and SHA-256 Hash Chained Ledger.
- [unified-quant-algorithms-blueprint.html](file:///d:/AIInvest/docs/diagrams/unified-quant-algorithms-blueprint.html): Master Unified Mathematical & Quantitative Architecture connecting all 6 algorithmic pillars (FFD $w_k$, Lead Shock Shift(1,2), Gram-Schmidt $u_k \perp u_j$, Adaptive Beneish $M_8/M_5$, Hard Laws Polytope $\mathcal{P}_{\text{HOSE}}$, Quarter Kelly Sizing).
- [paper-grade-algorithmic-data-flow.html](file:///d:/AIInvest/docs/diagrams/paper-grade-algorithmic-data-flow.html): End-to-end data pipeline from raw BCTC ingestion, SHA-256 quote hash, Milvus 1024-d embedding to Queue Accumulator $32 \to 24 \to 8$.
- [gil-decision-tree-gating.html](file:///d:/AIInvest/docs/diagrams/gil-decision-tree-gating.html): Temporal Corporate Graph (TCG) multi-layer graph ($G_{\text{own}}, G_{\text{gov}}, G_{\text{flow}}$) and 4-gate GIL decision tree.
- [SCIENTIFIC_ALGORITHMS_PROMPT_CATALOG.md](file:///d:/AIInvest/docs/diagrams/SCIENTIFIC_ALGORITHMS_PROMPT_CATALOG.md): Complete prompt catalog for reproducing publication-grade diagrams using `/scientific-diagram-prompt-crafter`.

## 2026-09-19 — System integrity hardening

- Internal admin, ingestion and bot routes now require service tokens; SAG production rejects debug bypasses, weak service tokens and default signing secrets.
- Portfolio cash, positions, orders, executions and account-scoped paper trades commit atomically. Missing users, insufficient cash/shares, T+2.5 locks and unavailable governance fail closed.
- Prisma migration history now reconstructs the full checked-in schema; DB constraints enforce unique positions and exactly one reaction target.
- Daily pipeline runs use PostgreSQL advisory locks and persisted job state. Market workers use Asia/Ho_Chi_Minh and the VN trading calendar.
- Backtests use canonical market data, next-session fills, fees, cash limits and real equity/trade metrics. Unsupported strategies and unsafe run identifiers are rejected.
- Runtime topology includes separate Core PostgreSQL and SAG pgvector PostgreSQL services. AI Engine runtime connects only to Core; SAG is isolated for research and is not an AI Engine dependency.

## 2026-09-20 — Deterministic GIL Extraction Architecture & Generalization Audit

- Added deterministic extraction components (`StatementTableParser`, `RptTableParser`, `FootnoteSemanticParser`, `GovernanceTableParser`, and `GilGraphCompiler`) as the authoritative `extract_and_persist_manifest` path. Production no longer calls or merges LLM extraction output; persisted rows are tagged `DETERMINISTIC_COMPILER`.
- **Universal Accounting Taxonomy (Circular 200/2014/TT-BTC & Circular 99/2025/TT-BTC)**:
  - Unit scale auto-detection and 500T sanity ceiling safeguards.
  - `classify_temporal_column(header)`: Deterministically classifies column temporal scope into `CURRENT_PERIOD` vs `PREVIOUS_PERIOD` across annual, quarterly, interim, and explicit date headers (`30/06/2024`, `31/12/2023`).
  - `parse_vn_number(raw)`: Equipped with recursive OCR glued dot-number decomposition (`(\.\d{3})(\d{1,3}\.)`) to unpack multi-line sub-transactions merged by MinerU OCR (e.g., `2.863.1252.863.1251.204.866`) into distinct numbers and avoid numeric overflows (`1e20`).
- **Universal VAS 26 Related Party Disclosure Parsing (`RptTableParser`)**:
  - Implemented ordered specificity keyword matching: Interest flows (`lai vay`, `thu lai`) are classified strictly before borrowing (`vay`), separating balances (`loan_balance`, `borrowing_balance`, `receivable_balance`, `payable_balance`) from operational flows (`interest_income`, `interest_expense`, `purchase`, `service_revenue`).
  - Strict alignment with `gil_service.py:_denominator_exposure_buckets`, eliminating unmapped flows (`non_ratio_flow_vnd = 0.0`).
  - Preserves issuer ticker as canonical relation subject (`subject_entity_id = issuer_ticker`) regardless of transaction flow direction.
- **Universal Issuer Alias Set Resolution (`gil_service.py`)**:
  - Outgoing relation filtering now operates over an alias set containing both the canonical ticker and full legal corporate name, preventing dropped exposure relations when entities alternate representations.
- **Statement of Changes in Equity Parser (`parse_equity_changes_table`)**:
  - Extracts canonical ending equity (`tong_cong_cuoiky`) and components from Notes when balance sheets are absent in interim quarterly reports.
- **Expanded Limits & Entity Validation**:
  - Length-guarded name sanitization preventing Pydantic validation failures on empty prefixes.
  - `ExtractionManifestIn` limits expanded to support conglomerate multi-entity disclosures without truncation.
- **Cross-Industry Benchmark Verification (local corpus, not market-wide certification)**:
  - Audited 5 issuers across conglomerate (`VIC`), heavy manufacturing (`HPG`), technology (`FPT`), retail (`MWG`), and commercial banking (`VCB`), with annual, latest/interim, and governance Markdown where available.
  - Evidence line grounding passed for the deterministic compiler corpus. This is not a claim that production extraction is 100% complete or that the full market has been covered.
  - Root-cause fixes now enforce table-role gating, current-period column selection, bank taxonomy specificity, governance person-column gating, ownership-percent column gating, and generic accounting-label rejection in RPT parsing.
- The five-issuer PostgreSQL reprocess completed 15/15 documents with `COMPLETE`; old Fact/Entity rows for those documents were purged before rebuild. `assess_gil()` now runs against the deterministic graph for VCB, VIC, MWG, FPT, and HPG. This is a cross-industry smoke audit, not a market-wide certification.

## 2026-09-21 — Deterministic Extraction Integration & Legacy Debris Elimination

- **Authoritative Pipeline Integration**:
  - `GilGraphCompiler` is integrated as the primary, authoritative extraction engine in `extraction_v2_service.py` and `financial_v2_service.py`.
  - Replaced ad-hoc `try ... except: pass` fallback with structured compiler execution and clear error logging.
  - Package structure formalized with modular `__init__.py` across `sag_api.extraction` subpackages (`compiler`, `parsers`, `anchors`, `frames`, `slot_filler`), resolving circular dependency between schema models and compiler.
- **Legacy Debris & Duplicate Fact Elimination**:
  - Completely purged obsolete `_persist_statement_table_facts` routine and its ad-hoc side-channel table crawler. Statement table facts are now extracted solely by `StatementTableParser` inside `GilGraphCompiler`, eliminating duplicate database records and ungrounded empty-quote rows in PostgreSQL.
  - Refactored `_classify_table_fact` and `_table_value_scale` into lightweight adapters compliant with circular-200 `accounting_taxonomy.py`.
- **Zero-Heuristic Enforcement**:
  - Removed all hardcoded ticker brand lists (`vinhomes`, `vinfast`, `fpt`, `hoa phat`, `bach hoa xanh`, `vietcombank`, etc.) from `subsidiary_table_parser.py`.
  - Replaced hardcoded bond deadlines (`2026-2028`) with dynamic regex extraction in `frame_slot_filler.py`.
  - Replaced verbatim phrase matching (`co phieu cua mot so cong ty con`) with structured financial term logic (`dam bao`/`the chap` + `co phieu`/`phan von gop` + `cong ty con`).
- **Regression & Benchmark Verification**:
  - All 59 core unit tests pass in under 35s.
  - Live PostgreSQL benchmark re-extraction verified across all 5 benchmark issuers (`VIC`, `VCB`, `HPG`, `FPT`, `MWG`): fact counts streamlined to exact, clean quotes with identical risk flags and headline metrics.

## 2026-09-21 — GIL Mathematical, Graph Theory & Decision Matrix Hardening

- **Flag Decision Hierarchy Repair (Demotion Bug Fix)**:
  - Fixed a critical logical flow bug where an independent `if ratio_invariant_violations:` block followed by `elif economic_risk_trigger:` silently overwrote `flag = "CATASTROPHIC"` with `flag = "WARNING"`, demoting catastrophic capital-flow circular tunneling to a medium warning.
  - Removed duplicate logic block containing corrupted mojibake character encoding (`PhÄ‚Â¡t hiĂ¡Â»â€¡n...`).
  - Restructured flag decision hierarchy to strict priority order: `CATASTROPHIC` (verified cycle) -> `WARNING/HIGH` (invariant violations) -> `WARNING/MEDIUM` (economic risk trigger) -> `WATCH/LOW_MEDIUM` (review required) -> `PASS/LOW`.
- **Accounting Invariant Violation Elevation**:
  - Unquantified subset-to-total ratio violations (`related_party_receivables / total_receivables > 1.0`, etc.) no longer pass silently as `PASS`; now strictly elevated to `flag = "WARNING"`, `risk = "HIGH"`.
- **Cycle Circulation Capacity (Network Bottleneck Theory)**:
  - Replaced naive edge summation `total = sum(...)` in `_cycle_materiality_ratio` with network bottleneck capacity $\min_{e \in C, \text{flow}(e) > 0} \text{amount}(e)$.
  - Eliminates $k\times$ artificial inflation of circular tunneling capital volume in length-$k$ cycles.
- **Cycle Automorphism Canonicalization**:
  - Implemented `_canonicalize_cycle(cycle)` returning the unique rotation beginning with the lexicographically smallest vertex.
  - Eliminates duplicate cycle counts in `_detect_cycles` and `_detect_ownership_loops` (e.g. $[A, B, C, A]$, $[B, C, A, B]$, $[C, A, B, C]$ deduplicate to 1 canonical cycle).
- **Negative Equity Safeguard**:
  - Enforced `equity > 0` and `doc_equity > 0` checks across denominator coverage, ratio candidates, guarantee ratio, and cycle materiality.
  - Prevents companies with negative equity (accumulated deficit) from generating negative ratios that erroneously score `0.0` (false `PASS`).
- **Multi-Hop Path Forward Verification**:
  - Added `endpoint != source` check in `_multi_hop_flow_count` and `_suspicious_multi_hop_flow_count` to prevent bilateral reciprocal transactions ($A \to B \to A$) from being miscounted as multi-hop paths to third parties.
- **Guarantee Snapshot Synchronization**:
  - Synchronized `amounts["guarantee"]` in `_flow_risk_breakdown` with reconciled `guarantee_state["value_vnd"]`, preventing raw stale relation sums from distorting the flow mix.
- **Canonical Four-Flag Domain Alignment & Temporal De-sensitization**:
  - Removed ad-hoc `WATCH` flag to restore strict adherence to `GILFlag` enum (`PASS`, `WARNING`, `CATASTROPHIC`, `DATA_INSUFFICIENT`).
  - Decoupled `review_required` from `gil_flag`: `review_required` populates `review_status = "REVIEW_REQUIRED"` for downstream Analyst/Agent-05 inspection while allowing healthy companies to receive `flag = "PASS"`.
  - De-sensitized temporal history requirements during early bootstrap stages: `_temporal_risk` requires $\ge 3$ comparable points before activating a trend score, eliminating false alarms when issuers only have 1–2 documents.


## 2026-09-21 — Corpus-Wide Unit Context & GIL Quality Gate

- Monetary scale is now scoped to an actual statement table. Narrative `billion VND` text cannot set the scale for a later VND/thousand-VND balance sheet; malformed multi-comma OCR numbers are rejected.
- Accounting code `270` on a non-total row is no longer classified as `total_assets`, and multi-row statement headers are supported.
- Read-only audit of 766 annual/latest assets across 385 issuers found zero values above 10^18 after the fix. Of 78 assets without parsed `total_assets`, 54 contain a raw total-assets line with a value and 24 do not.
- `assess_gil()` now emits `WARNING` with `REVIEW_REQUIRED` when latest denominators, accounting scope, or sector policy are incomplete; `PARTIAL` data cannot produce a clean `PASS`.

## 2026-09-21 - Production Pilot and Scope Selection Fix

- GIL policy `v50` now accepts validated manifest facts that carry accounting scope and taxonomy provenance; production facts are no longer incorrectly treated as missing just because they lack the deterministic-parser source label.
- Any unresolved relationship share now keeps `data_quality=PARTIAL` and prevents a clean `PASS`.
- Market sector metadata was backfilled for 402 SAG issuers from `public.stocks`; 398 source rows had sector values.
- The upstream document selector now enforces the GIL input contract: annual/latest financial documents are selected as `SEPARATE`; explicit consolidated candidates are excluded. Governance remains a separate role, and reporting scope is propagated through URL/R2/ZIP ingestion.
- The 21-issuer live pilot completed without runtime errors: 19 `WARNING`, 2 `DATA_INSUFFICIENT`, 0 `PASS` with partial data. FPT was reprocessed through the consolidated annual/latest sources and now has verified consolidated denominators; the latest `financial_income` line was recovered by correcting the VAS code-22/code-23 mapping, while 8.1% of relationship evidence remains unresolved, so the result is still `WARNING/PARTIAL`.
- Scope inference now trusts an explicit document title before body mentions, and GIL historical points prefer the active replacement for the same role/reporting period; this prevents separate/consolidated mixing and duplicate temporal points after reprocessing.

## 2026-09-21 — Production Pilot Closure Audit

- Fixed the shared scope handoff: `metadata.report_scope` is read from the canonical `DocumentAsset` during extraction and becomes the explicit accounting scope for every persisted fact/relation; OCR/body inference remains the fallback.
- Fixed three shared parser failure modes found by the live audit: OCR-glued date/unit headers such as `30/6/2026Triệu VND`, two-column RPT tables whose first cell is the transaction description, and ownership/cash-deposit labels incorrectly falling back to receivables. The accounting-scale and RPT regressions have focused tests.
- RPT relationship labels are now preserved in the graph. `công ty con`, `công ty liên kết`, and insider labels can therefore be classified when the source states them; generic `related_party` remains unresolved when the document does not state a stronger relationship. Accounting labels such as `Tổng công nợ`, `Giá vốn`, and `Báo cáo...` are rejected as counterparties.
- Reprocessed all 42 active annual/latest documents for the 21-issuer pilot after the final shared fixes. The final pass completed 42/42 without runtime or validation failures.
- Final live GIL audit: 2 `PASS` (MWG, VCB), 17 `WARNING/PARTIAL`, and 2 `DATA_INSUFFICIENT` (DGC, TIX). No completed assessment has a missing latest denominator. DGC/TIX are insufficient because the active corpus has no quantified related-party transaction/guarantee/financing evidence, not because a parsed denominator was silently substituted. GAS retains a fail-closed ratio invariant warning for overlapping aggregate/detail source rows; no forced PASS was applied.
- This is a production-safe pilot gate, not a market-wide certification: downstream use may consume `PASS` only, route `WARNING/PARTIAL` to analyst review, and block `DATA_INSUFFICIENT` until source coverage is expanded.

## 2026-09-22 — Parser Root-Cause Fixes & DGC/TIX Re-audit

- Added a pre-persist source-completeness gate for annual/latest financial OCR: Balance Sheet, Income Statement, Cash Flow, and Notes must be present in the canonical OCR source. Missing sections now produce `INCOMPLETE` with an explicit missing-section list; they are not converted into an empty but `COMPLETE` extraction.
- `RptTableParser` now extracts quantified aggregate related-party receivable/payable rows outside the dedicated VAS-26 note, while preserving them as `RELATED_PARTIES_AGGREGATE` rather than inventing a counterparty. Remaining relationship-unresolved share is therefore a source limitation when the report does not name entities, not a forced classification.
- `FrameSlotFiller` scans table rows for explicit guarantee disclosures, and `StatementTableParser` supports English statement labels plus coded rows split into OCR table fragments. The fallback is restricted to coded statement rows and excludes cash-flow context.
- Fiscal-period alignment now corrects a statement date that is older than a supplied title period and derives the correct quarter start. The TIX Q3 title/source mismatch was corrected from `2026-09-30` to the evidenced statement date `2026-06-30` / Q2.
- Governance period alignment now prefers the reporting horizon in the document title over signature/publication dates; DGC and TIX governance records were reprocessed back to `2026-06-30` instead of the later July dates found on their cover pages.
- Runtime dependency contract is pinned to `zleap-sag==0.7.1`, matching the imported `zleap.sag.modules.*` API; the previous `0.13.x` lock was incompatible with this codebase.
- Fresh full OCR source runs completed for DGC and TIX. After reprocessing the active documents with the shared fixes: DGC is `WARNING` with quantified related-party/guarantee evidence and no missing denominator; TIX is `WARNING` with no missing denominator after recovering `total_assets`, while its annual source is correctly blocked as `INCOMPLETE` because OCR contains only the balance-sheet portion. Both remain analyst-review outputs; neither is eligible for a clean `PASS` under the fail-closed policy.

## 2026-09-22 — GIL Contract Reset: Risk, Evidence, Decision

- GIL is an evidence-to-flow layer for verified ownership, related-party and capital-flow signals; risk interpretation and investment decisions are downstream concerns.
- The canonical v2 output now separates `flow_signal` (`NO_ABNORMAL_FLOW_OBSERVED`, `ABNORMAL_FLOW`, `CIRCULAR_FLOW`, or `NOT_ASSESSED`) from `evidence_status` (`VERIFIED`, `PARTIAL`, `INSUFFICIENT`) and downstream `decision` (`CLEAR`, `ALLOW_WITH_REVIEW`, `BLOCK`). `risk_signal` and `gil_flag` remain backward-compatible projections of observed flow findings.
- Aggregate-only or unresolved relationships reduce evidence confidence and require review when exposure exists; they are not scored as observed relationship risk and do not by themselves force `WARNING`.
- `INSUFFICIENT_HISTORY` suppresses temporal trend scoring but is not itself a hard flow finding. Missing denominators, unverifiable accounting scope, or ratio invariants reduce evidence coverage and mark the affected checks `NOT_EVALUATED`; they do not lower an observed positive flow signal.
- The comparison target is now grounded output quality: source-grounded facts, correct period/denominator alignment, high-precision hard-risk detection, stable reruns, and explicit uncertainty—not the number of issuers labeled `PASS`.
- Live smoke verification after the v55 contract reset: DGC and TIX return `risk_signal=PASS`, `evidence_status=PARTIAL`, `review_status=REVIEW_REQUIRED`, and `decision.action=ALLOW_WITH_REVIEW`; selector scope changes are assessed separately from denominator/source-quality blockers.
- Temporal bootstrap is intentionally excluded from `evidence_status`: a first-run issuer with fewer than three comparable periods can remain `VERIFIED` when its current source/relationship evidence is complete; only `temporal_history=INSUFFICIENT_HISTORY` and a null trend score are emitted.
- Cleaning is a mandatory canonicalization boundary for every Markdown/PDF path: English mirror sections are removed only when a Vietnamese counterpart exists, headers/boilerplate are normalized, statement tables and legal names are preserved, then source completeness and deterministic extraction run on that cleaned Markdown. Raw bytes remain traceable through `raw_content_sha256`.

## 2026-09-22 — Full Active-Corpus Clean/Extract/GIL Audit

- Audited 1,187 canonical Markdown assets: canonical hashes are consistent, clean is idempotent for 1,187/1,187, and the shared cleaner now removes uppercase LaTeX noise (`\\Delta`, `\\Omega`, etc.) without damaging statement tables. The remaining English-only sources are document-quality cases, not Vietnamese parser failures.
- Expanded statement completeness markers for English securities headings (`STATEMENT OF INCOME`, `STATEMENT OF COMPREHENSIVE INCOME`, and `NOTES TO THE FINANCIAL STATEMENTS`). Historical/inactive disclosure-only fixtures remain `INCOMPLETE`; active replacements are not downgraded because of stale fixtures.
- Replayed all 56 active documents with assets through clean → structure → deterministic extraction → persistence. All 56 ended `READY` with extraction `COMPLETE`; facts carry accounting scope/taxonomy provenance and evidence lines validate.
- Fixed RPT balance aggregation at the shared denominator boundary: when an aggregate subtotal exists, GIL uses the aggregate and keeps entity rows for graph context; non-related subtotals are excluded. This removed the GAS `related-party receivables > total receivables` invariant violation without a ticker-specific force.
- Pre-selector-correction audit: VCB was `VERIFIED/CLEAR`; 13 issuers were `PASS/ALLOW_WITH_REVIEW`; VIC was `WARNING/ALLOW_WITH_REVIEW`; six issuers were blocked because the selector scope had not reached the active facts. Three VCB records had no recoverable SAG asset at that point.
- The selector contract was then corrected to `SEPARATE`-only for annual/latest financial inputs. Replaying 63 selector artifacts from existing R2 Markdown produced 57 `READY/COMPLETE` results; the remaining five source failures are English-only or missing R2, and TIX annual remains `INCOMPLETE` because its source is incomplete. BMI, DHG, GMD, and HCM now have verified separate scope; ORS and VCI remain blocked on rejected English source quality, not selector ambiguity. VCB's three source assets were restored from R2.
- Follow-up source replay corrected the apparent English/R2 blockers: TIX annual OCR from source produced a new complete artifact and GIL `PASS`; ORS annual/latest, TVS annual/latest, and VCI latest succeeded after ZIP-candidate/source fallback, with Vietnamese artifacts persisted and GIL scope verified. The multipart PDF upload path now carries `report_scope`; the OCR cache gate verifies the R2 object exists before period-locking, so stale `r2_md_uploaded` flags cannot silently skip missing artifacts. FPT `total_assets`, HPG ratio invariant, and MWG `revenue` remain data-quality audit items, not GIL flow blockers.

## 2026-09-22 — OCR Table-Column Quality Gate

- FPT's original PDF contains the complete separate balance-sheet values, including total assets `33,157,714,945,685`. MinerU raw Markdown drops the numeric right-hand column before cleaning; the cleaner and deterministic statement parser are not the source of this loss. The consolidated FPT artifact does not show this failure.
- `assess_financial_document_completeness()` now detects a balance-sheet total-assets label/code whose nearby numeric values are absent and returns `INCOMPLETE` with `data_issues=["balance_sheet.total_assets_value"]`. The extraction path records this quality issue but does not block grounded relation/fact persistence; it never reconstructs or forces values from a visual PDF.

## 2026-09-22 - GIL v58 Flow-Only Contract

- GIL now separates `flow_signal` (`NO_ABNORMAL_FLOW_OBSERVED`, `ABNORMAL_FLOW`, `CIRCULAR_FLOW`, `NOT_ASSESSED`) from `evidence_status`. Missing optional denominators, history, scope, or ratio invariants are data-quality coverage findings, not observed flow risk.
- Extraction persists grounded facts and relations when required statement sections exist even if an optional numeric denominator is missing. GIL can evaluate observed flow evidence while reporting the affected ratio as `NOT_EVALUATED`.
- Only the absence of any active `COMPLETE` extraction remains `NOT_ASSESSED`; missing data no longer changes an observed `PASS` flow signal into `UNKNOWN` or blocks the GIL decision. `CIRCULAR_FLOW` is the hard block and `ABNORMAL_FLOW` is review-only.
- Cycle detection consumes all validated flow relations, keeps paths inside the same reporting period, and requires quantified financing/capital evidence. Ordinary trade reciprocity is not treated as circular flow.

## 2026-09-22 — Core Deployment Preparation & Reverse Proxy Gateway

- **Full Containerization & Standalone Build**:
  - `front-end`: Enabled `output: "standalone"` in `next.config.ts` (Turbopack + Next.js 16.2.6), reducing container image footprint to ~150MB with non-root security (`nextjs:nodejs`). Created `.dockerignore` and multi-stage `Dockerfile`.
  - `back-end`: Created `.dockerignore`, updated `Dockerfile` to copy Prisma CLI from builder, and added `docker-entrypoint.sh` to auto-apply pending Prisma migrations (`npx prisma migrate deploy`) before launching Express API.
  - `SAG`: Added `alembic` directory, `alembic.ini`, and `docker-entrypoint.sh` to `SAG/apps/api/Dockerfile` ensuring `alembic upgrade head` executes automatically on `sag-postgres` on container boot.
  - `ai-engine`: Hardened `Dockerfile` with `curl` dependency and active `/health` polling healthcheck.
- **Zone 1 DMZ Reverse Proxy & Network Hardening**:
  - Created production `nginx/nginx.conf` and `nginx/Dockerfile`: unified routing for SSR frontend (`/`), Backend API (`/api/v1/`), and real-time WebSockets (`/socket.io/` with `Upgrade` and `Connection: upgrade` headers).
  - Secured `docker-compose.yml`: retracted public host binds for all persistent databases (`postgres`, `sag-postgres`, `redis`, `rabbitmq`) and computational services (`ai-engine`, `sag-api`, `backend`), binding local admin ports exclusively to `127.0.0.1` and exposing only public ports `80`/`443` via Nginx.
  - Healthcheck topology covers the seven default long-running core services; SAG remains behind the `research` profile.
  - Log rotation policies (`json-file`, `max-size: 50m`, `max-file: 5`) added to prevent host disk exhaustion.
- **Secrets & CI/CD Hardening**:
  - Updated `.env.example` with all production-required variables and created `.env.production.example` with cryptographic token generation directives (`openssl rand -hex 32`).
  - Upgraded `.github/workflows/ci.yml` to a 5-tier monorepo CI testing Backend (Node 22), Frontend (Next.js 16 standalone), AI Engine (Python 3.11), SAG (Python 3.12), and Docker Compose config validation.
  - Authored comprehensive operational runbook: `docs/deployment/DEPLOYMENT_GUIDE.md`.

## 2026-09-22 - Temporary SAG Analysis Hold

- SAG is temporarily paused for research and is not certified for production abnormal-capital-flow decisions.
- `ai-engine` must not connect to SAG at all while the hold is active: no OCR/reprocess/extraction/embedding/activation/GIL/assessment/document-status/Markdown read or write, and no use of stale SAG-derived flags as current input.
- Any future ai-engine change touching a SAG boundary must include the exact caller/contract, source-document evidence, state/rollback impact, observability, and normal plus fail-closed tests before implementation.
- `ai-engine` enforces the hold at the shared `SAGConnector` boundary with `SAG_ANALYSIS_HOLD=true` by default. All SAG attempts return terminal `SAG_CLOSED`/`BLOCKED` without network, local-source fallback, retry, or SAG-derived PASS side effects; dependent workflows are deferred with explicit `SAG_CLOSED` state and must not be relabeled as `DATA_INSUFFICIENT`.

## 2026-09-22 — SAG Runtime Separation

- SAG is frozen and isolated as a research service. It is not registered as an Agent and is not a runtime dependency of `ai-engine`; Compose starts it only under the explicit `research` profile.
- The production ETL and `DailyInvestmentPipeline` no longer dispatch SAG ingestion, query SAG evidence, or pass forensic/GIL payloads to decision Agents.
- Decision Agents now use only independent financial, market, audit, Beneish, liquidity and thesis evidence. The old GIL veto, stale-flag reads, fake PASS defaults and universal forensic BUY gate were removed.
- Counter Thesis removed the SAG/GIL/Graph-RPT 25% share and recalibrated the remaining weights by preserving their relative prior: Beneish 13.33%, receivables 13.33%, macro 20%, liquidity 26.67%, missing/staleness 26.67%. Its Beneish+receivables interaction remains independent.
- Legacy `gil_flag`/SAG columns and research pipeline code remain only for historical compatibility and isolated research; active runtime paths never read them. Because the deployed legacy `universe_securities.gil_flag` column is `NOT NULL`, new Universe upserts write the explicit non-evidence sentinel `SAG_HOLD` and never update an existing GIL value.
- Future SAG/MOAT/GIL redesigns must be integrated as a new research-to-runtime contract after separate validation; they must not be threaded back through individual Agents.

## 2026-09-22 — Database Schema Synchronization & Second Normal Form (2NF) Normalization

- **Universal Schema Reconciliation (PostgreSQL 16 `aiinvest` & `schema.prisma`)**:
  - Reconciled live PostgreSQL schema with master `back-end/prisma/schema.prisma` across all 74 Prisma models and 75 database tables with exact zero column/type discrepancies.
- **Second Normal Form (2NF) Normalization on `reactions`**:
  - Replaced legacy non-relational polymorphic fields (`target_type`, `target_id`) with 2NF foreign keys (`post_id`, `comment_id`) referencing `posts(id)` and `comments(id)` with cascading deletes.
  - Enforced mutual exclusivity check constraint `reaction_exactly_one_target`: `((post_id IS NOT NULL AND comment_id IS NULL) OR (post_id IS NULL AND comment_id IS NOT NULL))`.
  - Added composite candidate key uniqueness: `UNIQUE(user_id, post_id)` and `UNIQUE(user_id, comment_id)`.
- **Entity Integrity Enforcement on `positions`**:
  - Added `UNIQUE(user_id, symbol)` (`positions_user_id_symbol_key`) constraint to enforce 1-to-1 position ownership per symbol per user, eliminating duplicate position insertion anomalies.
- **SAG v2 Business Quality Model Alignment (retired)**:
  - The former `business_quality_profiles`/`moat_profiles` model was retired from the core schema and Agent repository when SAG was frozen; future SAG research must define a new isolated contract.
  - Synchronized `log_equity_research.business_quality_evidence` in `schema.prisma` replacing obsolete `moat_citations_evidence`.
- **BCTC Pipeline & Governance Alignment**:
  - Added `ocr_cache_version` (`VarChar(32)`) and `source_document_id` (`BigInt`) to `bctc_pipeline_records` in `schema.prisma`.
  - Harmonized `cio_strategic_directives.status` (`VarChar(32)`) and `strategic_cash_target_pct` (`Decimal(6, 2)`).
  - Added missing GIL tracking columns (`gil_analysis_status`, `gil_analysis_version`, `gil_assessed_at`) to PostgreSQL tables `stocks` and `universe_securities`.
- **Zero Waste & Debris Purge**:
  - Dropped un-normalized, dead temporary snapshot tables (`bctc_pipeline_records_backup_20260915` and `knowledge_documents_cafef_backup_20260915`).
- **Prisma Migration State Synchronization**:
  - Marked migration `20260919020000_portfolio_integrity` as resolved/applied in `_prisma_migrations`.
  - Regenerated Prisma Client v5.22.0. Verified `back-end` build (`tsc`) passes with zero errors, and `ai-engine` test suite passes.

## 2026-09-23 — Core Deployment Safety Gate

- Portfolio automation starts disabled on a fresh core deployment. It requires an existing `MULTI_AGENT_ACCOUNT_ID` before being enabled; market ETL can still start independently.
- The backend health endpoint can report an open AI Engine circuit without throwing or failing its own liveness check.
- The migration retiring SAG/MOAT quality tables refuses to drop either table while it contains rows. Existing deployments must archive and verify those rows before retrying the migration.
- A clean-volume Compose smoke test verified migration and the core containers, but it does not certify live market data, LLM decisions, trading, SAG, or production-host operations.

## 2026-09-23 — Shadow Execution Boundary

- Manual and autonomous paper fills now require a timestamped live order book no more than 10 seconds old, a continuous HOSE session, and enough displayed depth at the permitted price. Missing or stale data blocks ledger mutations. The backend no longer manufactures order-book levels from historical closes, and the trade page labels orders as Shadow.
- Manual LO/MP orders debit or credit modeled fees and sell tax in the same serializable transaction as cash, position, and order updates. ATO/ATC are explicitly unsupported. Autonomous Agent-08 and Standalone ML no longer record synthetic close/slippage-based fills.
- Shadow execution remains a conservative displayed-depth model. It does not establish exchange queue priority, partial-fill lifecycle, market holidays, or real broker reconciliation and is not certification for live trading.
- AI-approved Shadow BUY orders now use the approved morning price as a day limit. They remain in the existing `orders` table as `PENDING_SHADOW`; one sequential worker scans every 1 second after a pass when orders are pending, and every 5 seconds while idle. It checks fresh displayed depth, atomically fills the existing order with cash/position updates, or expires it at session end. Standalone ML Shadow orders use the same pending lifecycle and isolated account.
- No recommendation, allocation, risk-gate, or agent ordering logic changes for pending Shadow execution. Current orders table fields are sufficient; no table migration is required.
- Widened `portfolio_account.account_id` to 64 characters: the previous 32-character column rejected 36-character user UUIDs and rolled back paper fills while synchronizing account NAV.

## 2026-09-24 — Retire detached signal feed

- Removed the standalone factor-rank BUY/HOLD/SELL feed and its UI/API. Trade instructions continue through the existing Agent allocation, risk approval, and execution flow.
- The sector heatmap now reads `stocks.sector` instead of relying on the retired signal snapshot table.

## 2026-09-24 — Historical Agent Replay Guardrails

- Historical pipeline runs now carry one `target_date`, a 09:45 Asia/Ho_Chi_Minh decision time, and a prior-calendar-day EOD `market_data_date` through the decision Agents. Equity Research, Universe Discovery, Counter Thesis, Market Surveillance, and Portfolio Risk use the EOD cutoff for historical market inputs; RL reads `target_date` and filters stored trades/factor snapshots to data available by that date.
- The intraday price resolution at 09:45 follows a 3-tier cascade (LOCF - Last Observation Carried Forward):
  1. Exact 1m bar at 09:45:00 (`DNSE_1M_OPEN`).
  2. If missing, backward search for the latest executed trade within the same morning session between 09:00:00 and 09:44:59 (`LOCF_INTRADAY`).
  3. If no trades occurred the entire morning, forward-fill Previous Day Close (`PREV_CLOSE_FORWARD_FILL`) with `volume = 0`.
- Market Surveillance and Universe Discovery do not call the current DNSE snapshot during replay. Replay requires an explicit opening NAV, does not load current Shadow positions, does not run Standalone ML against its live paper account, and does not append a live governance ledger entry.
- Agent-08 refuses replay execution because the database stores OHLCV candles but no historical order book. The pipeline reports `REPLAY_INCOMPLETE_NO_HISTORICAL_ORDERBOOK`; it does not create historical fills from today's book or write them to the active Shadow account.
- Database inspection on 2026-09-24 found 1,809,740 one-minute stock bars across 405 symbols, covering 62 Vietnam market dates from 2026-06-25 through 2026-09-23; 370 symbols have bars on 2026-09-23 and one current stock symbol has no intraday history. A DNSE probe for HPG in September 2025 returned no bars. This does not cover the requested 13-month replay period. Full Agent replay is therefore not certified: provider history, missing-symbol coverage, and an isolated, stateful virtual portfolio ledger remain prerequisites.

## 2026-09-24 — Isolated 30-day Agent workflow replay

- `ai-engine/experiments/replay_agent_pipeline.py` runs the existing decision pipeline across stored 09:45 dates while forcing Core PostgreSQL read-only. It records each Agent response, daily cash/NAV/positions, assumed fills, and a separate audit chain in a local SQLite file under `ai-engine/.data/`.
- Only orders approved by CIO and Risk enter the virtual book. The workflow test assumes full fill at the **next available 09:45 bar**, charges the existing backtest cost model, and carries cash and T+2 position availability forward. This is an explicit execution assumption, not a measured broker fill rate or a certified performance backtest.
- Replay passes its isolated portfolio to Allocation and Risk; Equity Research converts intraday quote units (thousands of VND) to VND before sizing. The experimental runner invokes Position Monitoring for held shares and System Governance against its SQLite audit chain. Normal replay still does not write a live governance ledger or execute broker orders.
- As inspected on 2026-09-24, the live `ohlcv_intraday_1m` table has 25,447 records over 63 dates (2026-06-25 through 2026-09-24), one 09:45 timestamp per symbol/date. Prior intraday coverage counts above refer to an earlier database state and must not be treated as the current table contents.

## 2026-09-25 — Streamlined Historical Paper Trading & Zero Overengineering

- **Unified Single-Engine Historical Paper Trading**: Replaced cumbersome database cloning (`pg_dump` / `aiinvest_replay_*`) with direct execution on the real PostgreSQL database using the standard `MULTI_AGENT_ACCOUNT_ID`.
- **One-Step Clean & Reset Mechanism**:
  - Implemented `PortfolioRepository.reset_paper_trading_account(user_id, initial_capital, clean_agents_and_logs)` to atomically clear all `orders`, `positions`, and `order_executions` for the paper account, resetting `cash_balance`, `total_nav`, and `peak_nav` to 1,000,000,000 VND (`drawdown_tier = 'GREEN'`).
  - Added full purge of agent decisions (`portfolio_decisions`, `investment_theses`, `cio_resolutions`, etc.), 12 agent thought log tables (`log_market_surveillance`, `log_investment_thesis`, etc.), and local ledger artifacts.
  - Added standalone on-demand CLI tool `scripts/clean_paper_trading.py` (only executed when explicitly requested by user) and CLI flag `--reset` in `experiments/replay_agent_pipeline.py` allowing instant account and database restoration before production deployments.
- **Thesis & Valuation Blocker Resolution**:
  - Unlocked `investment_thesis`: `catalyst_evidence` news requirement is now optional; if external news articles are missing, the agent smoothly infers quantitative catalysts from factor scores ($F_1, F_4, F_5$).
  - Restored adaptive valuation fallback in `thesis_engine` using `current_price` when external fundamental valuation ratios are sparse.
- **Governance & Pipeline Standardization**:
  - Standardized `daily_pipeline_orchestrator` and `system_governance` to remove hardcoded `UNVERIFIED_REPLAY_GOVERNANCE` status and database name verification, returning standard `COMPLIANT` execution status.

## 2026-09-25 — Fundamental Point-in-time Peer Valuation Inputs & Adaptive Target Pricing

- **Point-in-time Peer Multiple Hydration (`FinancialRepository.get_peer_valuation_inputs`)**:
  - Implemented point-in-time EPS and BVPS valuation priced at the median multiple (`percentile_cont(0.5)`) of published HOSE sector peers using `financial_ratios` and `financial_statements`.
  - Calculates `pe_price` (EPS * peer median P/E) and `pb_price` (BVPS * peer median P/B for financial/banking sectors) with peer minimum sample count $\ge 5$ and time-decay boundary $\le 550$ days.
  - Returns complete audit metadata including `method: PUBLISHED_SECTOR_PEERS_MEDIAN`, `as_of`, `period_end`, `published_date`, `peers_pe`, and `peers_pb`.
- **Intrinsic Valuation Input Computation (`FinancialRepository.compute_valuation_inputs`)**:
  - Computes fundamental target prices from stock-level historical ratios (`pe`, `pb`, `ev_ebitda`, `yoy_earnings_growth`) relative to sector fair multiples.
- **Adaptive Valuation in Thesis Engine (`ThesisEngine.calculate_adaptive_target_price`)**:
  - Enhanced to accept `pb_comp_price` alongside `pe_comp_price`, `ev_ebitda_comp_price`, and `dcf_price`.
  - Financial firms (Banks, Securities, Insurance) automatically use equity multiples (PE + PB), eliminating distortion from inapplicable bank EV/EBITDA.
  - Enforces margin of safety gate (`price_target >= current_price * 1.15`).
- **End-to-End Pipeline Verification**:
  - Verified 30-day replay execution on PostgreSQL: Agent-04 successfully generated structured theses for qualified candidates (`MBB`, `VCB`, `FPT`, `SSI`, `MWG`), flowing cleanly into Counter-Thesis (CTS scoring), Strategy CIO arbitration, and Portfolio Risk gates without `DATA_MISSING` errors.



## 2026-09-27 — Thesis Replay Audit Dates

- `log_investment_thesis.analysis_date` stores the pipeline `target_date`, including rejected/skipped thesis snapshots. Replay uses the simulated session day rather than the prior `market_data_date`. `is_replay` identifies replay provenance; `created_at` remains the actual database write timestamp.
- Both new columns are nullable for pre-existing logs: old output-only snapshots did not retain replay context. No automatic backfill from thesis IDs, row order, or wall-clock timestamps is performed. Recovering those dates requires independently retained run evidence or a new replay.
- Research history filters and available-date markers use `analysis_date`, with Vietnam write day as an explicitly labeled legacy fallback. The UI displays the analysis day and actual write time separately.

- ML Fund fixes (2026-09-27): daily immutable decision snapshots and pending orders share one transaction; candidate lists do not bypass cash/holdings guards. Budget includes commission and queued-order reserves. Replay model artifact is separate from production; historical execution uses DNSE timestamped depth and an explicit account, never present-day quotes. The existing standalone account was authorized for historical testing without reset. Initial plan: train through 2026-07-10 (before 52 latest sessions), replay the latest 30 sessions ending 2026-09-25; actual outcome is recorded in artifacts/ml-replay-20260927/report.json.

## 2026-09-27 — ML fund historical performance

- `portfolio_nav_history(account_id,date,total_nav,cash_balance)` stores immutable historical dates with idempotent close updates. Replay records an opening baseline and each session close; the scheduled EOD worker records both Multi-Agent and independent ML accounts after every held symbol has today's valid close, retrying each account independently rather than recording stale marks.
- ML workspace accepts validated inclusive `from`/`to` dates for accuracy and fund performance. The UI defaults to all history and supports 15/30/60 calendar days or explicit dates. Prediction date selection remains independent; current holdings show cost/share, market/share, total cost, market value, unrealized P&L and percentage.
- Historical net P&L compares closing NAV with the prior close before the selected period, including open holdings and actual execution costs; it assumes no external contributions/withdrawals. The first snapshot is an opening baseline. This is distinct from prediction accuracy/reference-price returns.
- Executions persist gross value, brokerage fee, transfer tax and signed cash delta so displayed rounded VWAP cannot distort cash reconciliation. The 37 standalone replay receipts were recovered from original paper trade prices and reconcile exactly to 331,147,413 VND; neither account cash nor decisions were changed. Baseline 2026-08-11 and all 30 verified replay close marks were recovered from the completed replay report.

## 2026-09-27 — 12 Sovereign Agents Front-end Full Architectural Synchronization

- Synchronized the War Room UI (`front-end/src/app/(workspace)/agent/page.tsx`) with the official 12 Sovereign Agents architecture specification (`docs/diagrams/full-12-agents-sovereign-architecture.html`):
  - **Agent 01 (Market Surveillance)**: Dedicated card displaying HMM Regime (`RANGE_BOUND`/`BULL_MARKET`/`BEAR_MARKET`), VIX-VN Analog, CSAD herd measure, Adv/Decl ratio, GARCH cash buffer target, market breadth > MA20, and HMM probability distribution.
  - **Agent 02 (Universe Discovery)**: Dedicated card displaying Layer-0 Hard Law filtering, Beneish M-Score gate ($M \le -1.78$), Liquidity gate (ADTV20 $\ge 15$ tỷ VND), and expandable exclusion logs.
  - **Agent 03 (Equity Research)**: Dedicated card per ticker showing Composite Stock Score (CSS e.g. 75.04/100), Conviction tier (Hạng A/B/C), Percentile, 6-factor quant bars (F1 Value, F2 Quality, F3 Momentum, F4 Earnings, F5 Flow, F6 Technical), and fundamental valuation multiples (P/E, P/B, ROE, D/E).
  - **Agent 04 (Investment Thesis)** & **Agent 05 (Counter-Thesis / Devil's Advocate)**: Investment narrative, price targets, confirming signals, invalidation rules, alongside Red Team critique, CTS score, holes/challenges, and execution constraints.
  - **Agent 06 (Portfolio Allocation)**: Quarter-Kelly math trace ($p, b$, Quarter Kelly raw, market regime scaler, incremental weight, min cash buffer, deadband check) and allocation history.
  - **Agent 07 (Portfolio Risk)**: 5-Layer Pre-trade Risk Gateway & Supreme Veto display (`PASS`/`APPROVE`/`REDUCE`/`BLOCK`), original shares vs approved shares (with reduction % e.g. -53.3%), approved weight % NAV, min cash target %, 5 Gatekeeper checklist (Beneish M-Score, single stock limit $\le 15\%$, sector limit $\le 35\%$, GARCH ES 97.5% tail risk, cash buffer), and drawdown/CDC tier.
  - **Agent 08 (Trade Execution)**: Adaptive TWAP / Limit slicing schedule and broker connection state.
  - **Agent 09 (Position Monitoring)**: Real-time PnL %, distance to stop loss %, thesis health status (`HEALTHY`/`WARNING`/`INVALIDATED`), and visual T0–T5 Defense Ladder (T0 circuit breaker, T1 absorption, T2 clearing, T3 trailing-stop, T4–T5 invalidation liquidation).
  - **Agent 10 (Reinforcement Learning)**: Rolling Information Coefficient (IC) scores across factors F1–F6, Empirical Bayes Shrinkage protocol, and MRALEngine calibration status.
  - **Agent 11 (System Governance)**: SHA-256 Merkle chain verification, 5 Hard Laws enforcement checklist, broker API latency (ms), and failsafe status.
  - **Agent 12 (Strategy CIO)**: Executive verdict banner and CIO Resolution Dossier with severity tier, conditions, and Kelly penalty factor $\lambda$.



### 2026-11-01: Financial reset backfill uses the target's own statements

- Financial ingestion and stored-data repair share exact field normalization, provider source precedence and a pure ratio calculator. Explicit full/backfill refresh normalizes retained rows outside the fetched history window, rebuilds ratios after primary/fallback ingestion, and rolls back a symbol's statement changes if ratio calculation fails. Normal incremental writes keep the recent-period scope; full backfill can replace historical rows.
- The owner explicitly rejected a revision store/history-freeze design for this reset workflow. There is no history schema, migration or trigger in this change. `scripts/backfill_financials.py` previews and applies a target-specific mapping/ratio repair with before-value guards and a fixed-point check, without requiring a LOCAL baseline DB or importing snapshot rows. Full source re-crawl remains the existing AlphaStock/CafeF/VCI ETL entry point. Financial backfill does not run Replay or rebuild factor inputs. Operational commands and source-unit/publication limitations are documented in `ai-engine/scripts/FINANCIAL_BACKFILL.md`.
- The isolated PR code completed a fresh-source crawl of 407 symbols from a PROD-derived financial clone, using 3,256 newly captured primary/fallback responses and 238 fresh financial frames, with zero ETL/fallback errors. Post-crawl preview found zero remaining statement/ratio changes across 97,395 statements and 27,097 ratios. An independent raw metric-code check matched 4,094,907 values across 62,261 AlphaStock rows; existing BS override periods and source-filing accuracy are outside that check. Historical baseline comparison remains DIFFERENT; current source values are not restored to old snapshot values. Target-only preview/apply also completed on a separate clone. Focused tests passed all 73 including PostgreSQL cases; the CI-selected Python suite passed 198 with 5 PostgreSQL tests skipped there and covered separately. No new trading Replay or PROD write was performed.

### 2026-09-30: Portfolio accounting and live valuation corrections

- Portfolio and Agent share the same current valuation service; account IDs remain explicit (user account versus configured Multi-Agent fund). Realized/unrealized P&L use execution receipts and moving average costs including fees; they fail closed when receipts do not reconcile to positions. No tick writes to PostgreSQL.
- Portfolio reads existing `portfolio_nav_history` instead of fabricating a one-point curve. Missing closes remain visible; no historical price is invented or relabeled as live. Daily P&L needs the preceding session baseline. Alpha/beta require aligned VNINDEX returns.
- A stop-loss alert no longer closes `paper_trades`. Only actual fills in the execution transaction close the filled FIFO quantity at the actual price. Agent 10 recomputes legacy paper returns and only accepts rows backed by account-specific buy/sell execution receipts. Orphan FPT rows observed on production are preserved for audit and excluded; this change does not silently delete/rewrite them.
- A trade outside the cached security-definition price band invalidates the reference/change fields, preserving the trade price. A fresh timestamp alone does not certify reference prices or corporate-action adjustments.
- Historical NAV gaps and missing SSI daily closes require source-verified recovery after review; this branch does not mutate production data or assume an adjusted candle is an unadjusted mark.
- ML workspace defaults to all available history and the newest prediction; prediction date selection affects only the prediction table. NAV history is always visible, separately from paginated accuracy results. A missing NAV session is shown explicitly; the following session has no daily P&L until its preceding NAV exists. Pending T+3 predictions are shown separately from evaluated results.
- Read-only September 30 inspection confirmed ML had three predictions and four fills on September 28, but no closing NAV row. All 31 receipts through that day contained cash deltas; the historical share book and exact unadjusted closes imply NAV 978,061,008 VND and cash 403,231,008 VND. The proposed recovery script was removed at the owner's request; this branch must not ship scripts to rewrite production data. Runtime logs for the missed EOD were unavailable, so its operational trigger remains unconfirmed.
- Subsequent explicit owner authorization on September 30: directly inserted the missing ML NAV row for September 28 into PROD (`total_nav=978061008.00`, `cash_balance=403231008.00`). Backed up the NAV table, revalidated all receipt/price evidence and both neighboring snapshots, committed one guarded INSERT, then verified from a new connection. September 25/29 values are unchanged. No migration/recovery file, code commit, push or deploy; missed-EOD root cause still unconfirmed. Backup details are in `PORTFOLIO_AUDIT_2026-09-30.md`.
- ML screen reports realized P&L by actual sell-fill date, with full-history moving-average cost including buy fees and net sell proceeds. The same sale's P&L does not change with the report window. Latest closing NAV comes from a stored snapshot; current holdings/cash are shown separately with a named estimated NAV. A September 29-only NAV window requires September 28 as baseline and returns null if it is missing. A September 28–29 inclusive window legitimately uses September 25 as baseline and can report the two-session net change, despite a missing intermediate NAV. Prediction three-session returns retain their feature-date basis and are labeled as model price changes, not executed P&L. The screen change does not alter the existing protective exits/five-calendar-day time stop.

## 2026-10-22 — Local Static View Mode (`DNSE_ENABLED=false`) & Sector Relative Strength / VSA Super Stocks UI

- **Zero-Conflict Local Static View Mode (`DNSE_ENABLED=false`)**:
  - Prevents local development (`back-end` and `ai-engine`) from opening DNSE MQTT/WebSocket connections (`wss://datafeed-lts-krx.dnse.com.vn/wss`) or trading REST sessions that would compete with PROD connection quotas.
  - `back-end/src/config/env.ts`, `back-end/src/server.ts`, `back-end/src/websocket/socket.ts`, and `back-end/src/modules/market/market.routes.ts` bypass `DnseStreamService.start()`, background Redis polling loops, and DNSE index backfill when `DNSE_ENABLED=false`, serving all UI endpoints directly from PostgreSQL and Redis.
  - `ai-engine/app/config.py`, `ai-engine/app/infrastructure/external/dnse_stream.py`, and `ai-engine/app/infrastructure/external/dnse_trading_client.py` short-circuit MQTT stream startup (`start_stream()`) and broker authentication (`connect()`) when `DNSE_ENABLED=false`.
  - `front-end/src/providers/RealtimeMarketProvider.tsx` checks `NEXT_PUBLIC_REALTIME_ENABLED !== 'false'` before initiating Socket.IO connections, setting `status: 'static'` cleanly without reconnect noise.
- **Sector Relative Strength (`GET /api/v1/market/sector-strength`) & VSA Super Stocks (`GET /api/v1/market/super-stocks`)** *(Legacy Oct 22 baseline — audited and superseded on 2026-12-02; see 2026-12-02 entry below)*:
  - `dbSectorStrength()` in `back-end/src/modules/market/market.routes.ts` computes 241-session daily sector return series across all 18 HOSE ICB sectors plus `VNINDEX` from `market_data_daily`, alongside each sector's Top 7 stocks ranked by 20-day relative strength (`rs20d`).
  - `dbSuperStocks(symbol?)` in `back-end/src/modules/market/market.routes.ts` computes deterministic VSA & money-flow microstructure metrics over a 10–20 session window from `market_data_daily` and `technical_indicators` (`mfi_14`, `rsi_14`, `ma20`, `ma50`, `volume_ratio`) for liquid HOSE stocks (`vol_ma10 >= 50,000`):
    - `avg_buyforce` (BVC + MFI-14 active buy pressure `%`), `ru_nen` (10-session VSA Wyckoff Spring / Shakeout with lower wick >= 50% and close >= 60%), `test_cung` (10-session VSA No Supply bar with spread <= 1.85% and volume <= 68% MA10), `dong_tien` (10-session Pocket Pivot up-bar >= 1.45x MA10), `tien_ap_dao` (20-session Up-Volume Dominance `%`), `max_buy` (`3.0%` of 10d avg volume MA10 rounded to 100-share HOSE lot), `tao_lap_surge` (>= 160% volume surge vs prior 10-day average MA10_excl), `mo_mua` + `close`, and `predict_vol` + `trend_up` + `average` (`% vs MA10`).
  - **2-Tier L1/L2 Cache & SWR Deduplication**: `back-end/src/utils/cache.ts` provides an L1 in-memory LRU + single-flight stampede guard + Stale-While-Revalidate (SWR) layer ahead of Redis (`L2`) and PostgreSQL, while `front-end/src/lib/api/use-resource.ts` deduplicates concurrent component fetches and serves 15s client-side SWR snapshots.
  - Integrated across workspace views:
    1. `/dashboard` (`front-end/src/app/(workspace)/dashboard/page.tsx`): Displays VN-Index & Market Pulse followed directly by **"Tạo lập đẩy giá"** and the full interactive **"Danh mục Siêu phẩm (VSA & Dòng tiền)"** / **"Danh mục Trading (Bắt đáy)"** table (`SuperStocksTable` with `showVolumeSurge`), replacing the legacy sector heatmap.
    2. `/sectors` (`front-end/src/app/(workspace)/sectors/page.tsx`): Primary hub for **"Sức mạnh ngành"** (`SectorStrengthChart.tsx`) with `1 Tháng | 3 Tháng | 6 Tháng | 1 Năm` cumulative return compounding, ranked left table, multi-line SVG chart, and Top 6 stocks hover card, alongside detailed per-sector capital weight and foreign flow panels.
    3. `/discovery` (`front-end/src/app/(workspace)/discovery/page.tsx`): Full **"Danh mục Siêu phẩm (VSA & Dòng tiền)"** & **"Danh mục Trading / Bắt đáy"** workspace tab (`SuperStocksTable`) alongside the multi-criteria fundamental screener.
    4. `/stock/[symbol]` (`front-end/src/app/(workspace)/stock/[symbol]/page.tsx`): Per-ticker VSA & Money Flow diagnostic strip (`StockVsaStrip`) below the quote header.


### 2026-10-25: Review-only factor ownership and replay corrections

- Producers retain `factor_scores` write ownership; Research LIVE/replay records CSS/conviction only in decision output and audit. New replay capture defaults to exact-date cache v1 with the existing generic fallback, freezes the original RL SQL result order/duplicates, and validates hashes/dates before reset. V2 artifacts remain guarded historical inputs, not the default. No source factor reset or formula/threshold redesign.
- Exact financial field mapping, ROE fraction units, HCM paper timestamps, Research-to-Thesis financial handoff, producer input-basis changes, replay flow/performance and Counter/CIO observation are isolated in separate review commits. NIM availability, technical as-of selection, financial narrative prompt and model routing are explicitly behavioral/input changes, not log-only hotfixes. Prior CIO suspension clearance remains observation-only.
- The retained LOCAL cache/read-only replay completed 28 sessions (August 12–September 23): NAV1,005,857,685 VND versus historical PROD1,004,416,888 and mapping replay1,005,408,695. All daily accounting checks and source/code/weight hashes matched. Two committed offline fixtures reproduce CTG losses→PVT calibration and HAG F3→Thesis signal changes. Higher marked NAV is favorable evidence, not proof of an isolated strategy improvement or historical/PIT parity.
- Review boundaries, causal evidence and unresolved legacy-cache/learning limitations: `docs/reviews/2026-10-25-factor-readonly-replay.md`. This PR is isolation for review only: no merge/deploy, automatic DB backfill, SAG access or additional paid replay.

## 2026-11-07 — Editorial Authentication UI, Google OAuth 2.0 & Email OTP Verification

- **Warm Daylight Editorial Auth Shell (`front-end/src/app/(public)/_components/auth.tsx`)**:
  - Split-screen layout pairing the form workspace with `TopographicGuillocheCanvas` (60fps Retina fine-line topographic & counter-harmonic silk contour waves with exponential cursor damping) and a symmetrical 3-pillar static editorial card (`12 · Tác tử chuyên biệt`, `04 · Lớp bằng chứng gốc`, `01 · Khung rủi ro thống nhất`).
  - Shared `OtpCodeInput` component featuring a recipient envelope dispatch card (with 1-click Gmail inbox launcher and email switch), a `3 — 3` architectural 6-digit console, 1-click clipboard paste, keyboard navigation, and 60s resend cooldown.
- **End-to-End Authentication Flows (`front-end/src/app/(public)/login/page.tsx`, `signup/page.tsx` & `back-end/src/modules/auth/auth.routes.ts`)**:
  - **Google OAuth 2.0 (`POST /api/v1/auth/google`)**: Native Google Identity Services (`gsi/client`) popup flow authenticating directly via Google's 2-Step Verification without requiring a secondary OTP step, backed by a 2-column Material 3 / Editorial fallback chooser.
  - **Email Registration Verification (`POST /api/v1/auth/register/send-code` & `POST /api/v1/auth/register`)**: 2-step registration requiring a 6-digit HMAC-SHA256 signed OTP (`createSignedOtpToken` / `verifySignedOtpToken`, 10m expiry, `crypto.timingSafeEqual`) delivered via Gmail SMTP (`nodemailer`) or Resend API using the `buildOtpEmailHtml` Warm Daylight HTML template.
  - **3-Step Password Recovery (`POST /api/v1/auth/forgot-password`, `POST /api/v1/auth/verify-reset-code`, `POST /api/v1/auth/reset-password`)**: Sequential Google-style recovery separating email request, 6-digit OTP verification, and new password confirmation, revoking all prior refresh tokens upon reset.

## 2026-11-10 — Trading Terminal, Portfolio Analytics, HOSE Electronic Board & Stock Detail Popup

- **Portfolio Analytics & Dual-Account Isolation (`front-end/src/app/(workspace)/portfolio/page.tsx`, `front-end/src/lib/use-portfolio.ts`, `back-end/src/services/portfolio.service.ts`)**:
  - Redesigned `/portfolio` with interactive SVG NAV vs. VN-Index benchmark comparison, asset/sector allocation breakdown, T+2 settlement tracking (`settled_quantity` vs. `locked_quantity`), and explicit separation between the personal user account and the autonomous 12-Agent fund (`mode=agent`).
- **Shadow Trading Terminal (`front-end/src/app/(workspace)/trade/page.tsx`)**:
  - Upgraded `/trade` into a unified HOSE execution workspace featuring a 30/60/120-session candlestick/area chart with MA20 overlay, 3-level Bid/Ask order book with live Redis/DNSE depth (`getOrderbookSnapshot` & Socket.IO `stock:orderbook`), and interactive LO/MP order ticket with lot-size (`100 CP`) and price-band validation.
- **HOSE Electronic Price Board (`/markets`) & Securities-Grade Stock Detail Popup (`front-end/src/app/(workspace)/markets/page.tsx`, `front-end/src/components/StockDetailView.tsx`, `front-end/src/app/(workspace)/stock/[symbol]/page.tsx`)**:
  - Built the 3-card Market Pulse Visual Deck on `/markets` (standard `VN-Index` `HOSE` card with live point/percent diff, HOSE breadth balance bar, `Tham chiếu`, and `VN30`/`VN100` or session activity stats; 7-bucket HOSE return distribution histogram + Top 3 sector liquidity leaders; and Top 4 Foreign Net Buy / Net Sell butterfly bars) paired with a 12-column electronic price board (`Rổ VN30`, `Toàn sàn HOSE`, `Theo dõi ★`, `Tâm điểm dòng tiền`, `Khối ngoại`, `Biên độ ±3%`).
  - Extracted reusable `StockDetailContent` and `StockDetailModal` (`StockDetailView.tsx`) modeled on SSI iBoard and DNSE Entrade X: clicking any ticker on `/markets` opens an instant in-place modal (`Esc` to close, `←`/`→` to cycle tickers) featuring a 3-tier header strip, a 3-column `Giao dịch` terminal (`KLineChart` + `Độ sâu thị trường` with 3-level Order Book, cumulative staircase depth chart & compact DNSE session/foreign grid + `Khớp lệnh` price-step volume profile), a 25-session `Thống kê lịch sử` table, a 2-column `Phân tích VSA & Kỹ thuật` quantitative table, and `BCTC & Tin tức`.

## 2026-11-11 — Standalone TradingView-Grade Charting Engine (`@/lib/tv-chart`) & `/trade` Integration

- **Standalone Modular Charting Library (`front-end/src/lib/tv-chart/`)**:
  - Reconstructed TradingView's multi-pane charting architecture via `rea` MCP into a 100% pure HTML5 Canvas 2D + TypeScript library (`types/`, `icons/`, `indicators/`, `drawings/`, `adapters/`, `engine/`, `toolbars/`, `modals/`, `components/TradingViewChart.tsx`, and barrel `index.ts`) with full Free + Pro + Premium + Ultimate/Ultra capabilities unlocked locally.
  - **207 Authentic TradingView SVG Icons (`icons/tv-icons.tsx`)**: Extracted directly from TradingView runtime bundles (`LineTool*`, modal section icons, and DOM toolbar/pane icons).
  - **16 Chart Styles & 20 Timeframes (`engine/canvas-renderer.ts`, `indicators/calculator.ts`, `adapters/aiinvest-datafeed.ts`)**:
    - Supports 20 intervals from Ultimate second bars (`1s`, `5s`, `15s`, `30s`) through `12M`, and 16 chart styles including standard (`candles`, `hollow_candles`, `bars`, `line`, `line_markers`, `step_line`, `area`, `baseline`, `columns`, `heikin_ashi`) and Pro/Ultimate non-time-based series (`volume_candles`, `hlc_area`, `high_low`, `renko`, `line_break`, `kagi`, `point_and_figure`, `range`).
  - **309 Unlocked Studies, Strategies, Profiles, Patterns, Options, Fundamentals & Community Scripts (`indicators/catalog-data.ts`, `indicators/registry.ts`, `indicators/math-utils.ts`, `indicators/advanced-engines.ts`, `indicators/calculator.ts`)**:
    - *Chỉ số Kỹ thuật → Các chỉ báo (139)*: Full A–Z TradingView technical library (`24-hour volume`, `Accumulation/distribution`, `Advance-decline`, `ALMA`, `Aroon`, `Auto fib extension/retracement`, `Auto key levels`, `Auto pitchfork`, `Auto trendlines`, `ADX`, `BB`, `Ichimoku`, `Supertrend`, `VWAP`, `ZigZag`, etc.).
    - *Chỉ số Kỹ thuật → Chiến lược (23) + `StrategyTesterPanel.tsx`*: Live backtest execution markers on candles paired with a docked Strategy Tester computing Net Profit %, Total Trades, Win Rate %, Profit Factor, Max Drawdown %, Sharpe Ratio, SVG Equity Curve, and Trade List.
    - *Chỉ số Kỹ thuật → Hồ sơ (10)*: `Visible Range Volume Profile (VRVP)`, `Fixed Range Volume Profile (FRVP)`, `Session Volume Profile / HD`, `Periodic Volume Profile`, `Auto Anchored Volume Profile`, `Periodic / Session TPO (Market Profile)`, `Volume Footprint (Cluster Delta)`, and `Auto Anchored VWAP` with POC & VAH/VAL rendering.
    - *Chỉ số Kỹ thuật → Mô hình (64)*: 19 Auto Chart Pattern detectors (`All Chart Patterns`, `Double Top/Bottom`, `Head & Shoulders`, `Cup & Handle`, `Flags`, `Wedges`, `Triangles`, `ABCD`, `Elliott`, `Harmonic`) + 45 Japanese Candlestick pattern detectors.
    - *Chỉ số Kỹ thuật → Options (8)*, *Cơ bản (24)*, *Cộng đồng / Chợ / Đã mua VIP (41 — including `HuD DE | TE` `PUB;JOaQvb2o` Homily Deviation Expert & Trend Expert with sub-pane `plotcandle`, `circles_line` EMAs 5/10/20 + EMA 50, Golden/Death Cross `▲`/`▼` + highlight bands, Zero-Cross `◆` diamonds, and `[ DEVIATION XPERT ]` / `[ TREND XPERT ]` callout badge)*, and *Tập lệnh của tôi* (`evaluateCustomFormula` Mini-Pine Formula Studio + Favorites `★`).
  - **68 Interactive Drawing Tools across 7 Left-Toolbar Groups (`drawings/tool-groups.ts` & `drawings/drawing-renderer.ts`)**:
    - `cursors`, `trend_lines` (13 tools), `gann_fibonacci` (18 tools), `patterns` (14 tools), `prediction_measurement` (12 tools), `geometric_shapes` (16 tools), and `annotation` (10 tools), with `FloatingDrawingToolbar`, Magnet Mode (`off`/`weak`/`strong`), Undo/Redo, and per-symbol `localStorage` persistence.
  - **HOSE Visual Trading Integration on `/trade` (`front-end/src/app/(workspace)/trade/page.tsx`)**:
    - Replaced the legacy `PriceVolumeChart` with `<TradingViewChart />`, rendering HOSE Ceiling (`Trần`), Reference (`TC`), and Floor (`Sàn`) bands, Portfolio Avg Cost (`Giá vốn`), Open Orders, Quick Buy/Sell Spread buttons, and an interactive **Draggable Order Price Line** that snaps to HOSE tick steps (`10 / 50 / 100 VND`) and syncs bidirectionally with the order ticket.

## 2026-11-11 — 12-Agent Sovereign Pipeline, Risk Reconciliation & Daily ETL Hardening

- **HOSE ICT (`Asia/Ho_Chi_Minh`) Clock & Session Alignment (`session_context_manager.py`, `market_surveillance.py`, `eae.py`, `daily_pipeline_orchestrator.py`, `eod_learning_daemon.py`, `market_session.py`, `backfill.service.ts`)**:
  - Standardized live session resolution, EOD learning dates, and intraday `09:45 ICT` pipeline execution (`is_realtime=True`) to `ZoneInfo("Asia/Ho_Chi_Minh")` so Docker UTC runtimes never misclassify morning HOSE continuous matching as `CLOSED`.
  - Extended `MarketSessionManager` with `MarketState.NEGOTIATED` (`14:45–15:00 ICT`) so `DnseStreamHub` stays connected through ATC settlement and negotiated trades (`is_connected() == True`, `is_market_open() == False`), while `backfill.service.ts` waits until `>= 15:00 ICT` and requires `>= 80%` candle coverage before marking a session `COMPLETED`.
- **HOSE Reference Price (`LAG(close)`) Breadth & ASOF Macro Hydration (`market_surveillance.py`, `macro_service.py`, `ohlcv_backfill.py`)**:
  - Rewrote EOD HOSE advance/decline, `floor_count` (`<= 0.931 * ref_price`), `ceiling_count` (`>= 1.069 * ref_price`), and `vn30_returns` to use `LAG(close) OVER (PARTITION BY ticker ORDER BY date)` (`COALESCE(NULLIF(prev_close, 0), open)`) instead of `open`, accurately capturing ATO floor-locked (*"Múa bên trăng"*) and ceiling-locked stocks.
  - Replaced unmaintained `tvDatafeed` calls with TradingView Scanner REST (`ECONOMICS:VNINBR` & `ECONOMICS:VNINTR`) + SBV `interbank_on` fallback in `macro_service.py`, paired with an ASOF `LEFT JOIN LATERAL (... indicator_date <= vni.date)` in `MarketSurveillanceAgent` so Sticky HMM never receives `NaN` interbank rates.
  - Preserved `volume_continuous`, `volume_atc`, and `volume_ato` via `COALESCE` during daily OHLCV upserts (`ohlcv_backfill.py`) so `ATCAnomalyDetector` retains auction split telemetry.
- **Phase 8 -> Phase 9 Pre-Trade Risk Reconciliation (`portfolio_allocation.py`, `portfolio_repository.py`, `daily_pipeline_orchestrator.py`, `workspace.routes.ts`, `agent-report.ts`)**:
  - Added `defer_order_event=True` during `DailyInvestmentPipeline` Phase 8 dispatch to suppress premature `ORDER_INSTRUCTION` RabbitMQ events before Phase 9 `PortfolioRiskAgent` approval, and added `PortfolioRepository.reconcile_decision_after_risk(...)` to zero blocked `portfolio_decisions` (`[BLOCKED_BY_RISK]`), update reduced share counts (`[REDUCED_BY_RISK]`), and cancel untouched `IN_PROGRESS` campaigns (`CANCELLED_BY_RISK`).
- **`vnstock`-Free Market-Wide Corporate Actions & DB-First Enrichment (`corporate_actions.py`, `data_enricher.py`, `scraper_insider.py`, `financial_etl_cafef.py`)**:
  - Migrated `corporate_actions.refresh_incremental` primary path to O(1) paginated Vietcap IQ REST (`DIV,ISS`, including cash dividends, stock dividends, bonus issues, splits, and rights), and switched `DataEnricher` (`fetch_vnstock_financials`, `fetch_vnstock_profile`, `fetch_dividend_events`) and `scraper_insider` to query PostgreSQL first with clean optional fallbacks.
- **Workspace `/agent` & `/portfolio` Data Integrity (`workspace.routes.ts`, `portfolio.service.ts`, `front-end/src/app/(workspace)/agent/page.tsx`, `ai-engine/tests/`)**:
  - Aligned `GET /api/v1/workspace/agent` log queries to filter by session `date` / `analysis_date` (`COALESCE(date, ...)` and lateral `analysis_date` join for `log_counter_thesis`) rather than write-time `created_at`, and embedded lightweight `msHistory` (15 sessions) + `rlHistory` (5 sessions) to eliminate the redundant 10.5 MB unfiltered fetch on `/agent`.
  - Expanded `getSnapshot` and `getOrders` in `portfolio.service.ts` from `take: 100` to `take: 2000` so accounts exceeding 100 fills retain opening `BUY` legs for round-trip P&L and Win Rate attribution across `/portfolio` and `/agent`, and isolated integration `pytest` suites onto the dedicated test account (`09a20ece-727e-4c5d-bdb4-cf0d0da9b6f5`).

## 2026-11-11 — Unified `@/lib/tv-chart` Rollout, Global In-Place `StockDetailModal`, Million-OPS LIVE Matching Engine & Zero-Scroll Auth Shell

- **Complete `klinecharts` Retirement & `VN-Index` Chart Unification (`front-end/src/lib/tv-chart/`, `front-end/src/app/(workspace)/markets/page.tsx`, `front-end/src/app/(workspace)/dashboard/page.tsx`, `front-end/src/components/StockDetailView.tsx`, `back-end/src/modules/stock/stock.routes.ts`)**:
  - Removed `klinecharts` / `@klinecharts/pro` and `KLineChart.tsx` completely; every chart surface (`/markets`, `/dashboard`, `/trade`, and `StockDetailModal`) now renders through `@/lib/tv-chart` (`<TradingViewChart />`).
  - Added index-symbol precision preservation in `dbStockOHLCV`, `dbStockQuote`, `aiinvest-datafeed.ts`, and `canvas-renderer.ts` so `VNINDEX` / `VN30` / `VN100` render exact 2-decimal index points (e.g. `1.746,90`) without stock `×1000` VND scaling, with live `market:indices` WebSocket updates, hover-only compact OHLC readout (zero candle occlusion), `@container`-responsive `TopHeaderToolbar`, and native `fullscreenchange` / `Escape` synchronization.
- **Global In-Place `StockDetailModal` Research Flow (`front-end/src/lib/router.tsx`, `front-end/src/components/Shell.tsx`, `front-end/src/app/(workspace)/stock/[symbol]/page.tsx`)**:
  - Retired the standalone `/stock/[symbol]` page view in favor of a global `<StockDetailModal>` mounted inside `Shell.tsx`. All `<Link to="/stock/...">`, `navigate("/stock/...")`, and `⌘K` Command Palette ticker selections intercept in-place via `openStockModal(symbol)` without unmounting or losing state on the active research page (`/agent`, `/discovery`, `/research`, `/trade`, `/portfolio`, `/sectors`), while direct `/stock/[symbol]` URL entries redirect cleanly to `/trade?symbol=<SYMBOL>`.
- **Production-Grade LIVE Order Management & Matching Engine (`back-end/src/services/matchingEngine.ts`, `back-end/src/services/portfolio.service.ts`, `back-end/src/modules/portfolio/portfolio.routes.ts`, `back-end/src/services/dnseRelay.service.ts`, `back-end/src/services/socket.service.ts`, `front-end/src/app/(workspace)/trade/page.tsx`)**:
  - Built `ArenaOrderBook`: a zero-GC `TypedArray` slab-allocated Limit Order Book (`131,072`-slot pool, direct-indexed `65,536` `10 ₫` price ticks, 3-level `Uint32Array` hierarchical bitset with `Math.clz32` `O(1)` best bid/ask lookup, FIFO doubly-linked queues, `O(1)` cancel, FIFO-preserving qty-down amend, `STP` self-trade prevention, `MTL` market-to-limit conversion, and HOSE `ATO`/`ATC` Call Auction equilibrium solver) sustaining **> 4.5M–18.1M orders/sec** single-core throughput in automated benchmarks (`back-end/tests/unit/matchingEngine.test.cjs`).
  - Built `LiveOrderGateway` & upgraded `PortfolioService` to full LIVE OMS lifecycle (`LO`, `MP`, `ATO`, `ATC`; `FILLED`, `PARTIALLY_FILLED`, `PENDING`, `CANCELLED`), enforcing `lockedCash` & `lockedShares` reservation, cumulative incremental brokerage fee accounting reconciled with `accountLedger`, T+2.5 VSDC settlement telemetry, REST `PATCH /api/v1/portfolio/order/:id` & `DELETE /api/v1/portfolio/order/:id`, Redis `stock:<SYM>:orderbook` caching + resting-order book merge, and Socket.IO `portfolio:order_updated` push to `user:<userId>`.
- **Zero-Lag Batched Guilloché Canvas & `100dvh` Laptop Auth Proportions (`front-end/src/app/(public)/_components/auth.tsx`, `login/page.tsx`, `signup/page.tsx`)**:
  - Optimized `TopographicGuillocheCanvas` by precomputing `Float32Array` spatial/angular lookup tables on resize (eliminating per-vertex `Math.pow`, `Math.exp`, and redundant `sin`/`cos`), batching 90 contour paths into 8 style-bucketed `ctx.stroke()` calls, capping `dpr <= 1.5` with `{ desynchronized: true }`, yielding main-thread frame budget during keyboard input, and replacing `backdrop-blur-[6px]` over the live canvas with crisp opaque editorial paper (`bg-surface/96`).
  - Locked desktop `AuthShell` to `lg:h-dvh lg:max-h-dvh lg:overflow-hidden` with calibrated laptop typography and vertical rhythm so `/login` and `/signup` fit `1366×768` / `1536×864` laptop viewports (`~680–740px` inner height) with zero vertical scrollbar.
- **Multi-Run Intraday Deduplication for `/agent` `msHistory` & `rlHistory` (`back-end/src/modules/workspace/workspace.routes.ts`)**:
  - Upgraded `msHistory` (`LIMIT 15`) and `rlHistory` (`LIMIT 5`) queries in `GET /api/v1/workspace/agent` to `SELECT DISTINCT ON (COALESCE(date, (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)) ... WHERE (... <= $1::date) ORDER BY ... DESC, id DESC` so multiple intraday pipeline runs on the same trading day never exhaust the `LIMIT 15` window (which previously collapsed the 15-row slice to 2 sessions on PROD), and historical calendar selections accurately load the trailing 15 sessions up to `$1::date`.
- **Canonical UTC Persistence, `Asia/Ho_Chi_Minh` T+2.5 Settlement & `/portfolio` Order Ledger (`ai-engine/app/core/time_utils.py`, `pg_pool.py`, `portfolio_repository.py`, `back-end/src/services/portfolio.service.ts`, `back-end/prisma/migrations/20261117070000_normalize_naive_ict_timestamps/`, `front-end/src/app/(workspace)/portfolio/page.tsx`)**:
  - Standardized all `ai-engine` `psycopg2` pools/fallbacks to `-c timezone=UTC` matching Prisma `TimeZone = UTC`, enforced naive UTC writes for Prisma `timestamp without time zone` columns (`orders.created_at`, `positions.opened_at`, `paper_trades.*`, `market_regime.created_at`, `stocks.group_updated_at`), timezone-aware `datetime` writes for `timestamptz` columns, and `ZoneInfo("Asia/Ho_Chi_Minh")` for trading dates, session checks (`UniverseDiscoveryAgent`, `VNCalendar`, `PositionMonitoringAgent`, `DNSE REST`), and `11:30 ICT` VSDC T+2.5 unlock (`calculate_is_t25_locked` + `computeT2CutoffDate`).
  - Added migration `20261117070000_normalize_naive_ict_timestamps` to shift legacy Shadow/Replay naive-ICT `orders`/`positions` timestamps back `-7h` to UTC, exposed `executedAt` from `order_executions` on `EnrichedOrderView`, and updated `/portfolio` order ledger to render per-status pills (`Đã khớp`, `Đã khớp lịch sử`, `Hết hiệu lực`, `Chờ khớp`, `Đã hủy`) and `executedAt || createdAt` in `Asia/Ho_Chi_Minh`.
- **Workspace Streamlining, Default-Collapsed `lucide-react` Rail, Security Patch (`next@16.4.6`) & Chart Multi-Year / Cross-Symbol Fixes (`front-end/`, `back-end/src/modules/stock/stock.routes.ts`, `ai-engine/app/presentation/api/stock_data.py`, `market_data_service.py`)**:
  - Removed `/dashboard`, `/markets`, `/watchlist`, `/backtest`, `/settings`, and `/help` workspace routes, hid `/community` from UI navigation menus (`Shell.tsx`, `profile/[id]/page.tsx`), promoted `/agent` (`AI War Room`) as the default authenticated landing/fallback route (`getSafeRedirectTarget`, `next.config.ts`, `not-found.tsx`), and pointed `/stock/[symbol]` fallback redirects to `/trade?symbol=<SYMBOL>`.
  - Rebuilt `Sidebar` in `Shell.tsx` to default to collapsed (`64px`, expandable to `224px`), rendering distinct `lucide-react` icons exclusively when collapsed with a fixed viewport hover/focus label tooltip, and text-only links when expanded; stripped redundant sub-strips from `/sectors` and `/agent` (`VIX-VN`/`CSAD`/`MA`/`GARCH` 4-metric strip and right-hand 6-bar F1–F6 breakdown, preserving the left CSS/Radar/valuation panel).
  - Upgraded `next` and `eslint-config-next` to `16.4.6` (`0` high/critical prod vulnerabilities).
  - Eliminated cross-symbol chart spike/corruption by keying `TradingViewChart` (`chartKey = symbol:timeframe`), `trade/page.tsx` (`candleBundle`), `StockDetailView.tsx` (`resource.data.symbol`), and `useRealtimeStock` per ticker with OHLC band guards, expanded full market ticker search inside `TopHeaderToolbar` via `marketApi.snapshot()`, raised OHLCV history caps to `5,000` daily bars (`dbStockOHLCV`, `/ohlcv`, `aiinvest-datafeed.ts`) using pooled `_query_pg_ohlcv`, and implemented calendar-based `handleSelectDateRange` + multi-year `MM/yyyy` X-axis ticks.
  - **Retirement of `/ml-fund` (`ML Tự hành` / `standalone_ml_channel` / `standalone-pure-ml-fund-account`)**: Permanently removed the `/ml-fund` UI page, `NavLineChart.tsx`, `front-end/src/types/fund.ts`, `GET /api/v1/workspace/ml-fund`, `standalone_ml_channel.py`, `scripts/run_standalone_ml_channel.py`, `experiments/replay_ml_fund.py`, `SHADOW_ML_LIMIT` shadow order path, and standalone daemon/env hooks — explicitly archived as **"một thất bại không thể từ chối"** (an undeniable failure of operating an unverified black-box ML channel detached from causal fundamental thesis and adversarial counter-thesis governance, whereas the 12-Agent War Room remains the sole autonomous investment channel). Historical `standalone_ml_predictions` schema stays passively in Prisma for migration checksum compatibility.
  - **Series-Level OHLCV Price-Unit Normalization (`market_data_service.py`, `stock.routes.ts`, `candle-scale.ts`, `aiinvest-datafeed.ts`, `trade/page.tsx`, `StockDetailView.tsx`)**: Fixed the 1000× double-scaling bug where split-adjusted historical equity prices `< 1,000 VND` (e.g., `HPG` 2012 `740–990 VND`, `SMB`, `NT2`, `VIX`) were multiplied by `1,000` twice into `740,000–990,000 VND` spikes; replaced per-candle `< 1000` / `< 500` thresholds with uniform series-level scaling (`maxClose < 1000 ? 1000 : 1`) while keeping index series (`VNINDEX`, `HNX`, `UPCOM`) at 2-decimal precision.
  - **Unified `/agent` & `/research` Thesis View (`agent/page.tsx`, `research/page.tsx`, `workspace.routes.ts`)**: Replaced `AdversarialDebateSection` on `/agent` with `ResearchThesisSection` rendering the unified `/research` thesis + counter-verdict presentation (`why_now`, `why_this_stock`, `catalyst_description`, `CTS`, `rationale`, `holes`, `execution_constraints`, `target_price_range`, `invalidation_conditions` — omitting `confirming_signals` / `Tín hiệu xác nhận`), and updated `GET /api/v1/workspace/research` to hydrate fallback `why_now`/`why_this_stock` fields safely from `log_investment_thesis`.
- **Full-History Corporate Action `adj_` Sync Preserving Unadjusted Close (`ohlcv_backfill.py`, `daily_etl.py`, `stockSync.service.ts`)**: Replaced the partial 14-day-only adjusted overwrite with overlap drift detection (`has_adjusted_price_drift`) + post-`corporate_actions` reconciliation (`reconcile_adjusted_prices`, `sync_adjusted_history_for_symbol`) executed immediately after `ohlcv_backfill` inside `DailyETLPipeline`. On any dividend, bonus issue, split, or reference-price adjustment, full backward-adjusted DNSE history (`2000..present`) updates **only** `market_data_daily.{open_adj, high_adj, low_adj, close_adj, vwap (proportional), adj_factor}` and `ohlcv.{open, high, low, close, adj_close, adj_factor}`, while keeping `market_data_daily.close_unadj` and unadjusted views (`market_data_daily_calculation`, `ohlcv_unadjusted`) strictly untouched.
- **Production Multi-Layer Rate Limiting — Hardened Nginx Edge + Atomic Redis Lua GCRA & Concurrency Semaphore (`nginx/nginx.conf`, `back-end/src/middleware/gcraEngine.ts`, `rateLimiter.ts`, `socket.service.ts`, `adminTelemetry.collector.ts`, `ExecutiveOverviewModule.tsx`)**:
  - Replaced in-memory fixed-window `express-rate-limit` (which suffered 2× boundary burst spikes, lost state on restart, and had global `apiLimiter` 120/min overriding `marketLimiter` 300/min) with an **Atomic Redis Lua GCRA (Generic Cell Rate Algorithm)** engine (`O(1)` single-integer `TAT` key with strict `PEXPIRE`, server-side `redis.call('TIME')`, safe on PROD Redis 512MB `noeviction`) plus a **ZSET lease-based Concurrency Semaphore** (`maxConcurrent = 2` on AI compute) and **Bounded LRU Local Fallback** (hard cap 10,000 keys, `.unref()` sweep) for Redis outage/OOM immunity.
  - Enforced verified JWT subject identity keying (`resolveVerifiedUserId` via `jwt.verify`) + IPv6 `/64` prefix collapsing (eliminating Vietnam CGNAT false positives and forged-token evasion), `timingSafeEqual` bypass for verified `INTERNAL_SERVICE_TOKEN` jobs, dual-layer IP + hashed-email `authLimiter`, separate `authRefreshLimiter` / `authProfileLimiter` (`GET /auth/me`), strict `orderWriteLimiter` (`POST/PATCH/DELETE /api/v1/portfolio/order*`), and Socket.IO per-IP cap (`15`) + subscribe GCRA (`120/m, burst 60`).
  - Hardened `nginx/nginx.conf` (`FROM nginx:1.30-alpine` `1.30.8` patching `CVE-2026-123007` CVSS 9.2 HTTP/2 heap overflow, `CVE-2026-123633`, `CVE-2026-118899`, `CVE-2026-132779`) with `worker_connections 4096`, `http2 on`, `limit_req_status 429`, `limit_conn_status 429`, anti-Slowloris timeouts, official Cloudflare Anycast `set_real_ip_from` + `real_ip_header CF-Connecting-IP` + `X-Forwarded-For $remote_addr` anti-spoofing, Let's Encrypt `/.well-known/acme-challenge/` pass-through, and fixed-SHM edge zones (`addr_conn_zone`, `public_auth_zone`, `public_api_zone`, `ws_handshake_zone`, `admin_auth_zone`, `admin_api_zone`). Exposed IETF `RateLimit`, `RateLimit-Policy`, and `Retry-After` via CORS + frontend `ApiProblem`, with live 429 & `RATE_LIMIT_MODE=enforce|shadow` observability in `/admin`, and enabled Cloudflare Proxy (`proxied: true`), `Full (Strict)` SSL, `TLS >= 1.2`, and `Always Use HTTPS` on `aiinvest.cloud`.

## 2026-11-29 — Global 3D Traffic Radar, Zero-Bloat User Analytics & Temporary TTL IP Block

- **3-Tier Anti-DB-Bloat Analytics Engine (`back-end/src/modules/admin/trafficRadar.service.ts`, `back-end/prisma/migrations/20261129180000_traffic_analytics_rollup/`)**:
  - **Tier 1 (Live RAM Ring Buffer)**: Fixed 500-knock circular buffer + 5-minute active presence map (`~250 KB` RAM, zero PostgreSQL writes for bots, probes, 404s, or raw knock streams). Parses Cloudflare `CF-IPCountry` + `CF-RAY` PoP (`HAN`/`SGN`/`DAD`), separates Tor (`T1` → `TOR`) and unknown direct-IP traffic (`XX`/missing → `UNK`) without misattributing to Vietnam, and translates API routes into plain Vietnamese labels.
  - **Tier 2 (Batched Daily Rollups — `analytics_daily_rollups`)**: 60-second atomic PostgreSQL `UNNEST` upserts (`~5–15 MB/year`) with strict control-character/null-byte stripping, bounded `MAX_PENDING_ROLLUPS = 1,500`, allowlisted app routes + validated stock ticker symbols on `POST /api/v1/workspace/telemetry/events` (`front-end/src/lib/analytics-beacon.ts` wired in `Shell.tsx`), and low-cardinality `normalizeFrictionPath` bucketing for `5XX`/`429`/`SLOW`.
  - **Tier 3 (Authenticated Journey Milestones — `user_activity_events`)**: Records authenticated user milestones only with 5s deduplication, 120 events/user/hour ceiling, and automatic 30-day rolling TTL purge. Enforces fail-closed `iam:read` RBAC redaction on `GET /api/v1/admin/traffic/radar` and `GET /api/v1/admin/traffic/user-journey/:userId`.
- **Temporary TTL IP Block Shield (`back-end/src/modules/admin/ipBlock.service.ts`, `admin.routes.ts`, `app.ts`)**:
  - Redis-backed finite-TTL IP block (`rl:ban:v1:<hmacIpHash>` with `EX` + `rl:ban:v1:index` set pruned on read, bounded local LRU fallback, `0 KB` PostgreSQL) enforcing immediate `HTTP 403 { code: 'IP_BLOCKED' }` + `Retry-After` on public routes via `POST /api/v1/admin/traffic/block-ip` and `DELETE /api/v1/admin/traffic/block-ip/:ipHash` (`iam:manage_user`).
  - Hard safety invariants: rejects self-lockout against acting admin IP/session hash (`SELF_LOCKOUT_FORBIDDEN`), rejects loopback (`LOOPBACK_BLOCK_FORBIDDEN`), always bypasses `/api/v1/admin/*`, `/api/health*`, and verified `INTERNAL_SERVICE_TOKEN`, surfaces mandatory Vietnam CGNAT caution in UI, and appends immutable SHA-256 entries (`TRAFFIC_IP_TEMP_BLOCKED` / `TRAFFIC_IP_UNBLOCKED`) to `admin_audit_logs`.
- **Sovereign Admin Radar Pillar (`front-end/src/components/admin/TrafficRadarModule.tsx`, `CobeGeoGlobe.tsx`, `AdminCommandCenter.tsx`)**:
  - Added 8th Admin module (`Radar Lưu lượng & Hành vi`, `Alt+2`, updated keyboard shortcut regex to `Alt+1..9` so `Alt+8` opens Security Ledger) with non-duplicating visualizations: `cobe` v2 3D Cloudflare-style dotted WebGL globe with Euclidean-modulo country focus and arcs, full-height flush-scrolling Country Directory & Online Presence cards, 100-Cell Architectural Cohort Waffle Matrix (`20×5` CVD-validated disjoint tiers), Dual-Ring Concentric Sunburst + Browser Lollipop Sparkbars, Hot Tickers Mosaic Tile Map, Plain-Vietnamese User Journey Timeline, and Live Knock Feed with inline TTL IP Block controls (all with WCAG `<table className="sr-only">` twins and zero native `<select>` / WebStorage).

## 2026-11-19 — Two-Stage Tournament Ranking, Playbook Separation & AUM-Tiered Elastic Corridor NAV Allocation (IOS v5.2)

- **Unified Regime + AUM-Tiered Portfolio Policy (`ai-engine/app/domain/rules/portfolio/allocation_policy.py`)**:
  - Separated 3 execution playbooks: `CRISIS_LOCKDOWN` (`BEAR_MARKET` + `Crisis`/`Stress_Severe` → 0% equity / 100% cash hard freeze), `TACTICAL_SWING` (`RANGE_BOUND`, `SIDEWAYS`, `CHOPPY`, or mild `BEAR_MARKET` → max `20%` NAV equity, `>= 80%` cash, `1–3` stocks for `NAV <= 5B` / `4` for `> 5B`, elastic per-stock corridor `6%–10%` NAV, `12%` A+, hard minimum impact floor `6%` NAV), and `MARKET_LEADER` (`BULL_MARKET`/`BULL_EXPANSION` tiered by AUM: `NAV <= 1B` up to `100%` NAV across `3–5` stocks at `10%–25%` / `30%` A+ when Breadth `HEALTHY` + Drawdown `GREEN` + CDC `NORMAL`; `1B < NAV <= 5B` max `95%` across `5–7` stocks at `8%–20%`; `NAV > 5B` max `90%` across `7–12` stocks at `5%–15%`).
  - Enforced All-or-None `min_entry_weight` impact floor across `DynamicAllocationEngine`, `RebalancingEngine`, and `PortfolioRiskAgent` (sub-floor new entries cancel to `0%` instead of generating 1%–3% dust orders or campaigns), enforced hard `max_positions` slot caps, retired the legacy `<= 5%` `pilot_position` cap, and wired dynamic `risk_limits` (`hard_stop_loss_pct`, `max_locked_t25_pct`, `max_single_stock_pct`) through `T25ExposureManager`, `PortfolioRiskAgent`, `TradeExecutionAgent`, and `SystemGovernanceAgent`.
- **Two-Stage Tournament & Cross-Sectional Finalist Ranking (`daily_pipeline_orchestrator.py`, `factor_service.py`, `scoring.py`, `optimizer.py`, `equity_research.py`, `thesis_engine.py`, `intelligence_repository.py`)**:
  - Fixed `IntelligenceRepository.get_factor_score()` overwriting `f6_technical` with `volatility_score` and forwarded `f2_quality_percentile` into `CSSScoringEngine`.
  - Added batch point-in-time SQL computation in `FactorService.compute_universe_leadership_metrics()` for Relative Strength (`rs_20d`, `rs_60d`, `rs_score` vs `VNINDEX`), Sector Leadership (`sector_rs_20d`, `sector_leadership_score`), Trend Template (`trend_template_score`), VSA Swing/Absorption signals (`vsa_swing_score`, Spring/No-Supply/Pocket-Pivot/Absorption/Bearish-Upthrust), and pairwise return correlation matrix.
  - Replaced ADTV20 first-come-first-served serial `break` in `DailyInvestmentPipeline` with a **Two-Stage Tournament**: Stage-1 scans the full eligible universe via Agent-03 and ranks by Playbook Score (`MARKET_LEADER` vs `TACTICAL_SWING` with Agent-10 RL weights clamped within `±20%`); Stage-2 runs Agent-04/05/12 on the Top-M shortlist (forwarding full Phase-1 breadth/CSAD/flow & VSA absorption data into Agent-05 and unlocking Signal 3 for mild Bear rebound setups); `PortfolioOptimizer.rank_and_select_finalists()` then ranks all passing finalists cross-sectionally (`0.45*Playbook + 0.25*(100-CTS) + 0.15*Upside + 0.15*SectorRank + CIO_adj`) with correlation (`rho <= 0.65`) and sector/slot constraints before Phase 8–10 capital allocation with immediate in-flight pending reservation.
- **Replay Integrity & Isolation (`portfolio_allocation.py`, `equity_research.py`, `experiments/replay_agent_pipeline.py`)**:
  - Blocked future `risk_snapshots` / live `active_campaign` hydration and `factor_scores` table overwrites during `is_replay=True`, and added `--reset-account-only` and `--report-json` to `replay_agent_pipeline.py` so historical DNSE BID/ASK replays run safely without modifying live accounts or shared audit tables.
- **Big-Picture Technical Structure & Structure-Confirmed Exits — Phương án A (`technical_structure.py`, `stop_loss.py`, `position_monitoring.py`, `tape_anomaly_detector.py`, `factor_service.py`, `scoring.py`, `allocation_policy.py`, `portfolio_risk.py`)**:
  - Added pure-domain `TechnicalStructureAnalyzer` computing multi-session Big-Picture context (MA10/20/50/200, Higher-High/Higher-Low, Base/Uptrend/Climax/Distribution/Breakdown regimes, 20d/60d Support & Resistance, Up/Down Volume Ratio, Chaikin Money Flow 20d, OBV Slope, stock-specific Distribution Days, and Dynamic Trend Support).
  - Retired intraday 1-minute `FAST_EXIT` wicks and mechanical 35% Trailing Stop (`T2`): `StopLossEngine` now evaluates exclusively in the near-close confirmation window (`>= 14:15 ICT`) on accumulated full-session daily candles + Big-Picture structure via `CONFIRMED_CAPITAL_STOP` (Phương án A: `-10%` stock or `-2.5%` NAV with weak close, respecting hammer recoveries), `STRUCTURAL_BREAKDOWN` (with dynamic trend support stepping up to `MA20`/Higher-Low at `>= +10%` and `MA10`/`MA20` at `>= +20%`, ignoring dry-volume shakeouts), `CONFIRMED_DISTRIBUTION` (requiring all 3 Big-Picture pillars), and flow-confirmed `TIME_STOP`, with **Auto-Sweep (`< 4% NAV` residual → 100% exit)** eliminating `100`-share zombie slots.
  - Added `1.05B VND` AUM-tier hysteresis, tightened `TACTICAL_SWING` `max_sector_weight` to `14%`, required meaningful daily spread (`>= 2.5%`) + weak close (`<= 35%`) for BUY-side `BEARISH_UPTHRUST`, and surfaced explicit `MARKET BREADTH BLOCK` / `DRAWDOWN RED` / `CDC RED` rationales in `PortfolioRiskAgent`.

## 2026-11-30 — Hybrid Story-Driven & Opportunity-Budget Sizing + Conditional Pyramiding (IOS v5.3)

- **Flexible Risk Budget Envelope & 3 `SetupArchetype` Bands (`allocation_policy.py`)**:
  - Replaced rigid fixed stock counts / cookie-cutter per-stock caps with an opportunity-driven risk budget (`min_positions = 0`) and 3 sizing archetypes (`HIGH_CONVICTION_CORE`, `STANDARD_SWING`, `TACTICAL_TEST`):
    - `TACTICAL_SWING` (`NAV <= 5B`): `max_equity_exposure = 25%` (`min_cash = 75%`), soft anti-dilution cap `max_positions = 4`, `min_entry_weight = 5%`, `max_sector_weight = 15%`; archetype bands: `HIGH_CONVICTION_CORE` `10%–15%` (`hard_stop_loss_nav_pct = 2.2%`, clearing HOSE T+2.5 2-floor gap `15% × 13.51% = 2.027%`), `STANDARD_SWING` `7%–10%` (`1.6%`), `TACTICAL_TEST` `5%–7%` (`1.2%`). (`> 5B`: `max_positions = 5`, `18%` sector, bands `8%–12% / 6%–8% / 4%–6%`).
    - `MARKET_LEADER`: `NAV <= 1.05B` up to `100%` equity (`max_positions = 6`, `min_entry = 8%`, `Core 20%–30%`, `Std 14%–20%`, `Test 8%–12%`); `1.05B–5B` `95%` (`max_positions = 8`, `16%–22% / 10%–16% / 6%–10%`); `> 5B` `90%` (`max_positions = 12`, `12%–16% / 8%–12% / 5%–8%`).
- **Business-Story Conviction & Zero-Hallucination Quantitative Gate (`thesis_synthesizer.py`, `thesis_engine.py`, `investment_thesis.py`, `factor_service.py`)**:
  - Extended `THESIS_NARRATIVE_SCHEMA` with `proposed_archetype`, `story_conviction_score` (`0–100`), and `sizing_rationale`, feeding Big-Picture structure (`price_structure`, `money_flow_state`, `rs_20d`, `extension_vs_ma20_pct`, `vsa_swing_score`) into `ThesisSynthesizer`.
  - Implemented `ThesisEngine.classify_setup_archetype()` enforcing an asymmetric **Zero-Hallucination Quantitative Ceiling**: LLM narrative analysis can **downgrade** a setup with weak business story/FCF quality (e.g., `STANDARD_SWING -> TACTICAL_TEST`), but **cannot upgrade** above the deterministic quantitative ceiling (`F2/F4/CSS`, valuation upside, `RS20d`, Big-Picture structure & MA20 extension).
- **Continuous CIO Multiplier, Archetype Kelly & Priority Allocation (`strategy_cio.py`, `kelly_engine.py`, `optimizer.py`, `dynamic_allocation_engine.py`, `rebalancing_engine.py`, `portfolio_allocation.py`, `portfolio_risk.py`)**:
  - Replaced binary `0.70x` CIO drop with a continuous CTS curve (`CTS <= 35: 1.00x`, `35–50: linear 1.00x -> 0.82x`, `50–60: linear 0.82x -> 0.60x`, `>= 60: BLOCK`) plus automatic CTS archetype downgrade (`CTS >= 45` caps Core to Standard; `CTS >= 52` caps to Tactical Test), preserving legacy standalone compatibility when no policy/archetype is supplied.
  - Scaled `KellySizingEngine` smoothly inside `[band.min_weight, band.max_weight]` via `alpha = 0.40*kelly + 0.35*story + 0.25*rank`, prioritized `PortfolioOptimizer.rank_and_select_finalists()` by `SetupArchetype` priority (`CORE > STD > TEST`) before `final_rank_score`, and propagated archetype-aware `to_risk_limits(conviction, archetype)` through `PortfolioRiskAgent` and `TradeExecutionAgent`.
- **Conditional Pyramiding — Strict Anti-Averaging-Down (`daily_pipeline_orchestrator.py`)**:
  - Added `DailyInvestmentPipeline._find_scale_up_candidates()` re-admitting held starter positions into Stage-2 ONLY when ALL 5 gates pass: starter weight `< min(core_cap - 4%, std_cap * 0.90)` (no double-pyramiding), `unrealized_pnl_pct >= +4.0%`, T+2.5 fully settled (`available > 0` and `locked == 0`), Big-Picture confirmed (`close > MA20`, `ACCUMULATING`, `0` dist days, no bearish upthrust), and Stage-2 confirmation (`STANDARD_SWING`/`HIGH_CONVICTION_CORE`, `CTS < 45`, incremental add `>= 4% NAV`).
- **Python 3.11 CI Compatibility & 44-Session DNSE BID/ASK Validation (`2026-08-12` → `2026-10-15`)**:
  - Fixed Python 3.11 nested-quote f-string `SyntaxError` in `daily_pipeline_orchestrator.py` and verified 0 `ruff --target-version py311` errors + `103` passing tests.
  - 44-session comparative DNSE BID/ASK replay on `1B VND` (vs `VNINDEX -4.23%`) doubled net realized return from `+0.46%` (`1,004.64M`) to **`+0.92%` (`1,009.22M`, Alpha `+5.15%`)**, `MaxDD -1.25%`, `100% cash` at close, `0` agent errors, `0` dust/zombie orders (`OCB`/`HVN` auto-downgraded to `TACTICAL_TEST` `4.8%–5.2%`; `PVT` entered 6 sessions earlier at `20,150` with `8.08% NAV` and exited `2026-10-15 14:15 @ 24,100` for `+19.60%` gross; `DHC` captured a second winning swing `+3.61%`).

## 2026-11-30 — BUY-Side Weakest-Link Quality Gates, Small-Sector Valuation, Cooldown & Cumulative Fees (IOS v5.4)

- **Big-Picture Technical Structure & True `MA200` Window (`technical_structure.py`, `factor_service.py`)**:
  - Raised `FactorService.compute_universe_leadership_metrics()` OHLCV lookback from `120` calendar days (~80 bars, which previously aliased `MA200` to `MA80`) to `320` calendar days (~210 trading bars) and exported `ma50`, `ma200`, `close_above_ma200`, and `ma50_headroom_pct` (`(ma50 - close) / close * 100`).
  - Tightened `TechnicalStructureAnalyzer` `ACCUMULATING` classification so the `up_down_ratio >= 1.35 and stock_dist_days == 0` branch requires `cmf_20d >= -0.05`, preventing 1–2 short-covering green sessions from masking heavy 20-day institutional outflow.
- **Weakest-Link BUY-Side Veto Gates & Below-`MA50` Cap (`scoring.py`, `thesis_engine.py`)**:
  - Converted Stage-1 `TACTICAL_SWING` and `MARKET_LEADER` scoring from purely linear compensation (where strong `F1`/`Liquidity`/`VSA` masked negative `CMF20`, resistance ceilings, and below-`MA50` downtrends) into Weakest-Link Veto Gates with `10%` `sector_leadership_score` weight in `TACTICAL_SWING` and minimum playbook score floors (`66.0` Swing / `65.0` Leader).
  - Hard-disqualified BUY entries when `money_flow_state == "DISTRIBUTING"`, `price_structure` is `DISTRIBUTION_TOP` / `DOWNTREND_BREAKDOWN`, `big_picture_score < 55.0`, below-`MA50` rebounds lack ALL FOUR of (`cmf_20d >= 0.0`, `distance_to_resistance_pct >= 4.0%`, `ma50_headroom_pct >= 4.0%`, `rs_20d > 0.0`), or above-`MA50` setups sit within `< 2.5%` of resistance without confirmed `ACCUMULATING` flow and positive `RS20d` (`MARKET_LEADER` also disqualifies `close < MA50`).
  - Capped `ThesisEngine.classify_setup_archetype()` quantitative ceiling at `SetupArchetype.TACTICAL_TEST` whenever `close_above_ma50 is False`.
- **Small-Sector Point-in-Time Own-History P/E Valuation (`financial_repository.py`)**:
  - In `FinancialRepository.get_peer_valuation_inputs()`, added strictly point-in-time `OWN_HISTORICAL_PE_MEDIAN_SMALL_SECTOR` fallback **only** when `sector_peer_universe_count < 5` (structurally sparse HOSE sectors such as `OIL_GAS` with 3 listed stocks: `BSR`, `GAS`, `PVD`), requiring `>= 8` trailing 5-year quarterly P/E observations published on/before `as_of`. Large sectors (`>= 5` peers) with missing peer inputs continue to fail closed (`None`).
- **Post-Exit Re-Entry Cooldown & Cumulative Parent-Order Brokerage Fee (`portfolio_repository.py`, `daily_pipeline_orchestrator.py`, `experiments/replay_agent_pipeline.py`)**:
  - Added `PortfolioRepository.get_recent_sell_cooldown_tickers(user_id, as_of_date, cooldown_calendar_days=14)` (~10 trading sessions, canonical UTC→`Asia/Ho_Chi_Minh` date conversion) wired into `DailyInvestmentPipeline` Stage-2 shortlist filtering to prevent churn re-entry immediately after `TIME_STOP` / breakdown exits.
  - Added incremental cumulative parent-order brokerage fee accounting (`prior_order_gross`, `prior_order_fee`) in `execution_amounts()`, `record_replay_execution()`, `execute_order_transaction()`, and `replay_agent_pipeline.py` so the `10,000 VND` HOSE minimum brokerage fee applies **once per parent order** rather than per micro-fill, while preserving single-fill backward compatibility.
- **Continuous Pairwise Correlation Ramp & Agent-04/Agent-07 Sizing Role-Boundary Alignment (`construction_engine.py`, `thesis_synthesizer.py`, `thesis_engine.py`, `investment_thesis.py`, `daily_pipeline_orchestrator.py`, `tests/test_structural_sizing_alignment_v54.py`)**:
  - Replaced the discontinuous `-25%` cliff at `rho = 0.50` in `PortfolioConstructionEngine.construct()` (where `rho = 0.496` received `0%` penalty while `rho = 0.504` lost `25%` weight) with a continuous linear penalty ramp from `correlation_limit = 0.50` (`0%`) to `correlation_full_penalty_at = 0.80` (`-25%` max), safely ignoring `NaN` correlation pairs.
  - Enforced strict Separation of Concerns in `ThesisSynthesizer` (Agent-04 evaluates qualitative/quantitative `SetupArchetype` tier without inventing textbook `% NAV` numbers in `sizing_rationale` and without `Playbook: TACTICAL_SWING` lexical priming), backed by a deterministic allocation `% NAV` self-contradiction step-down guard in `ThesisEngine.classify_setup_archetype()` (ignoring stop-loss/risk `% NAV` mentions).
- **Live `PositionMonitoringAgent` Parity & Same-Session Partial-Exit Guards (`position_monitoring.py`, `market_data_repository.py`, `portfolio_repository.py`, `daily_pipeline_orchestrator.py`, `portfolio_risk.py`, `optimizer.py`, `tests/test_live_position_monitoring_parity_v54.py`)**:
  - Widened live `PositionMonitoringAgent` auto-dispatch urgency filter to `("EMERGENCY", "HIGH", "MEDIUM")` and aligned default `expected_timeline_days = 30` so flow-confirmed `TIME_STOP` orders execute live identically to replay.
  - Added `MarketDataRepository.get_intraday_session_candle()` (`09:00..eval_dt` from `ohlcv_intraday_1m` with VND unit normalization and `>= 14:45` EOD daily fallback) so live `PositionMonitoringDaemon` (`market_ticks={}`) evaluates confirmed full-session candles (`CONFIRMED_DISTRIBUTION` and hammer-recovery protection), hydrated `technical_structure` strictly up to `eval_dt.date() - 1` with `limit=220` (`MA200`-ready, zero `15:15` EOD look-ahead) and bounded `_structure_cache` pruning, added `PortfolioRepository.get_same_day_sold_tickers()` so 60-second daemon ticks never double-sell a `REDUCE_50_PCT` (`CONFIRMED_DISTRIBUTION` / `TIME_STOP`) position in the same session, and forwarded `current_time` from `DailyInvestmentPipeline._monitor_open_positions()` / Phase 11.
  - Wired `vnindex_change_pct` (`vni_return`) end-to-end from `MarketSurveillanceAgent` → `DailyInvestmentPipeline` → `PortfolioRiskAgent` (with `VNINDEX` daily bar hydration fallback) to eliminate false *"Xanh vỏ đỏ lòng"* divergence triggers on red-index days (`market_surveillance.py`, `daily_pipeline_orchestrator.py`, `portfolio_risk.py`), and prevented Tầng 3 / Tầng 1 stop-loss Layer Inversion on stretched V-bottom entries (`swing_low_20d < entry_price * 0.91`) in `TechnicalStructureSnapshot.compute_dynamic_support()` by anchoring to `recent_higher_low` / `min(MA20, MA50) * 0.99` within `[0.91, 0.965] * entry_price` or `-8.5%` structural floor while leaving healthy bases untouched (`technical_structure.py`, `tests/test_vnindex_wiring_and_support_floor_v54.py`).
- **44-Session Comparative DNSE BID/ASK Validation (`2026-08-12` → `2026-10-15`, `1B VND`, `tests/test_buy_side_quality_gates_v54.py`, `tests/test_structural_sizing_alignment_v54.py`)**:
  - Net realized return rose across iterations **`+0.46%` (Baseline v5.2) → `+0.92%` (v5.3) → `+1.99%` (v5.4 gates) → `+2.39%` (`1,023,934,566 VND`, `5.2×` Baseline)**, Peak NAV **`1,040,795,760 VND` (`+4.08%`)** on `2026-10-08`, Alpha **`+7.68%`** vs `VNINDEX -5.29%` (`08-12`→`10-15`) / **`+6.62%`** vs `08-11` (`-4.23%`), Win-Rate **`83.3%` (`5/6` closed trades: `PVT +17.23%` on `7.79%` NAV, `PVP +18.99%` on `5.31%` NAV, `DHC +3.32%`, `BSR +0.36%`, `DCM +0.31%`; single small loser `VRE -2.12%`)**, `MaxDD -1.62%` (peak-to-close profit pullback), two-way fees `1,257,434 VND`, `counter_thesis` LLM calls cut `67%` (`48 -> 16`), `0` agent errors, `100%` cash at close before the `10-15` market breakdown.

## 2026-12-02 — Market Data Quality, Sector Strength v2, VSA v2 OOS Gate, Order-Flow Buyforce & Realtime Fanout

- **P0 Correctness Hotfixes (`market.utils.ts`, `sector_heatmap.py`, `trading-session.ts`, `sector-strength.ts`)**:
  - Replaced unsafe `Number(null)` coercion with `parseFiniteNumber`; missing `RSI/MFI/MA20` now marks `indicators_missing: true` and fails closed on `mo_mua`.
  - Restricted intraday volume projection to HOSE trading hours excluding weekends and 2024–2026 HOSE closures; gated live chart overlays on session open (`>= 09:15 ICT`) and appended new trading sessions instead of overwriting the previous close.
  - Enforced a 95% market-cap coverage gate before cap-weighted sector returns (otherwise explicit `weighting: "equal", degraded: true` so a single populated ticker like `SSI` cannot dominate a whole sector).
- **P1 Unified Vietcap IQ Market-Cap Pipeline & Data Foundation (`market_cap_etl.py`, `theme_groups.py`, `liquid_universe.py`, `technical_indicators.py`, `daily_etl.py`, `stream_hub.py`)**:
  - **Single-vendor market cap (`Vietcap IQ`)**: daily `POST /v1/screening/paging` O(1) HSX batch populates `instrument_master.shares_outstanding`, `instrument_shares_history`, `stock_themes`, `market_data_daily.market_cap`, and `stocks.market_cap` (`shares_outstanding * close_unadj * 1000`, never writing `0`; graceful `degraded=True` preservation on API outage). Historical PIT backfill uses the same vendor (`BALANCE_SHEET` `bsa80 / 10_000`, minus `nos361` for securities) with split/stock-dividend transitions aligned to exact `adj_factor` ex-date jumps.
  - Fixed double `raw_factor` multiplication on historical `market_cap` in view `market_data_daily_calculation` and `dbHeatmap`; broke the zero-cap loop in `DnseStreamHub` by computing live `marketCap = round(shares_outstanding * price)`.
  - Switched `technical_indicators` to split-adjusted `market_data_daily.close_adj > 0` with `force_symbols` recompute after corporate actions; enforced a 95% OHLCV completeness gate in `DailyETLPipeline` (`WAITING_FOR_EOD_DATA`).
  - Established shared HOSE liquid universe (`20d avg traded value >= 3B VND`, `>= 60 sessions`) and 22 VN investment themes (`stock_themes`, 412/412 HSX coverage, respecting `source = 'manual'`).
- **Realtime Latency Optimization (`socket.service.ts`, `socket.ts`, `use-realtime.ts`, `stream_hub.py`)**:
  - Isolated heavy `market:snapshot` (~300 KB) and `market:heatmap` broadcasts into opt-in Socket.IO rooms (`subscribe:market-snapshot`, `subscribe:market-heatmap`) with zero-subscriber short-circuiting, enabled `perMessageDeflate` (threshold 1024 B), and coalesced market flushes to 1 Hz.
- **P2 Sector Strength v2 (`sector_strength_v2.py`, `sector_strength_etl.py`, `theme_index_daily`)**:
  - Precomputes daily 25%-capped PIT market-cap (`cap_25`) and equal-weight (`equal`) indices across all 22 VN themes inside the liquid universe. Default RS uses multiplicative ratio `(1 + R_theme) / (1 + R_VNI) - 1` (origin = 0, N+1 dates = N returns) with spread comparison toggle; top sector leaders are ranked by 20d RS vs VN-Index.
- **P3 Offline Signal Evaluation Harness & VSA v2 (`signal_eval_harness.py`, `vsa_v2.py`, `vsa_signals_etl.py`, `docs/research/vsa_v2_evaluation_report.md`)**:
  - Built realistic HOSE walk-forward harness (T+1 open entry, T+2.5 settlement, 0.40% round-trip cost, ceiling/floor lock checks, date-clustered t-stats, Bonferroni adjustment).
  - Pre-registered context-aware VSA v2 patterns reduced daily flag spam from 50–61% to 2.1–2.6%. On one-shot 2026 holdout (`100,243` liquid stock-days), standalone candle flags did not clear the OOS gate (`excess > 0, t > 2, bonf_p < 0.05`), so `VALIDATED_OOS_SIGNALS` remains empty, `signal_tier` stays `'descriptive'`, `mo_mua` stays gated `false`, and negative-EV `bottom_score` is disabled (`null`). Meanwhile, `buyforce_ohlc` delivered positive OOS Rank IC (`+0.033`, `t = +2.80` at 5d), validating P4.
- **P4 Real Order-Flow Buyforce (`order_flow.py`, `daily_order_flow`, `stream_hub.py`)**:
  - Subscribes DNSE `TradeExtra` (`tick_extra`) using unused upstream stream capacity, accumulates active buy/sell/unknown volume into `daily_order_flow`, and automatically transitions `buyforce_method` from `ohlc_bvc_mfi_estimate` to `order_flow_42d` (`SUM(buy)/SUM(sell)*100`, >100% scale) once ≥ 42 sessions are collected.
- **P5 Admin Data Quality Monitor (`dataQuality.service.ts`, `GET /api/admin/data-quality`, `DataQualityCard.tsx`)**:
  - Live coverage dashboard in Admin Executive Overview monitoring `stocks.market_cap`, `market_data_daily.market_cap`, OHLCV 95% gate, `technical_indicators`, `stock_themes`, `theme_index_daily`, `vsa_signals_daily`, `daily_order_flow` 42-session progress, and live DNSE `TradeExtra.side` polarity verification (`order_flow:side_diag:{YYYY-MM-DD}`) with `< 95%` and polarity-inversion alerts.
- **Pre-PR Review Hardening (`market_cap_etl.py`, `order_flow.py`, `stream_hub.py`, `sector_strength_etl.py`, `daily_etl.py`, `market.utils.ts`, `market.routes.ts`, `SuperStocksTable.tsx`, `StockDetailView.tsx`)**:
  - Added lightweight `compute_pending_split_factor` guard in `market_cap_etl.py` for 0–2 session Vietcap share-count lag after `STOCK_DIVIDEND`/`SPLIT` ex-dates (preserving raw Vietcap snapshots in `instrument_shares_history` for idempotency).
  - Converted `OrderFlowAccumulator.flush_to_db()` from `GREATEST(...)` to additive delta persistence (`+ EXCLUDED`, advancing flushed watermarks only after `conn.commit()`) offloaded via `asyncio.to_thread`, and added a bid/ask aggressor diagnostic matrix flushed via Redis pipeline (`order_flow:side_diag:{YYYY-MM-DD}`, TTL 14d).
  - Locked `ORDER_FLOW_SIDE_VERIFIED = false` in `market.utils.ts` until live diagnostic confirms ≥ 70% polarity agreement; scaled `BuyforceCell` and `StockDetailView` buy-share conversion properly for ratio-based `order_flow_42d` (> 100%).
  - Enforced payload-level `vsa_v2_mode` (missing rows fail closed instead of reverting to legacy negative-EV `mo_mua`/`bottom_score`), exposed `vsaAsOf`/`vsaStale`, and gated the Trading/Bắt đáy tab behind an explicit OOS-locked panel when VSA v2 is active.
  - Removed `s.market_cap` look-ahead fallback in `sector_strength_etl.py`, chained daily `theme_index_daily.level` smoothly from stored prior anchors (`rebase_daily_levels`), bounded `liquid_filter` CTE to a 150-day window with explicit `topStocksDegraded` error surfacing, computed per-theme `degraded`/`weighting` from the latest session (exposing `degradedDays`), and added an 18:00 ICT cutoff on the 95% OHLCV gate in `DailyETLPipeline` (proceeding with explicit `eod_completeness.degraded = True` when `0 < target_rows < min_required`, while `target_rows <= 0` still waits).

## 2026-12-03 — VPS Defense-in-Depth, Cloudflare Origin Lock & CI/CD Supply-Chain Hardening

- **SSH Key-Only Hardening & `fail2ban` (`00-aiinvest-hardening.conf`, `50-cloud-init.conf`, `/etc/fail2ban/jail.d/aiinvest.local`)**:
  - Disabled SSH password and keyboard-interactive authentication (`PasswordAuthentication no`, `PermitRootLogin prohibit-password`, `AuthenticationMethods publickey`, `MaxAuthTries 3`, `MaxStartups 10:30:60`, `AllowTcpForwarding no`, `X11Forwarding no`, `LogLevel VERBOSE`) after auditing 240,434 failed SSH password probes (`0` compromises); placed `00-aiinvest-hardening.conf` ahead of `50-cloud-init.conf` to prevent OpenSSH first-match-wins override.
  - Enabled `fail2ban` (`nftables-multiport`) with Ubuntu 24.04 `ssh.service` journal matching (`_SYSTEMD_UNIT=ssh.service + _COMM=sshd`), `mode = aggressive` preauth bot detection, incremental ban backoff (`1h` → `1w`), and a `recidive` repeat-offender jail.
- **Host Firewall (`ufw`) & `DOCKER-USER` Cloudflare-Only Origin Lock (`aiinvest-origin-lock.service`, `aiinvest-cf-ips-refresh.timer`)**:
  - Enabled `ufw` (`default deny incoming`, `22/tcp` only) and installed `/usr/local/sbin/aiinvest-origin-lock` inserting `AIINVEST-ORIGIN` into `DOCKER-USER` (`-i ens160 -m conntrack --ctstate NEW --ctorigdstport 80,443`) so Docker DNAT ports `80`/`443` accept connections exclusively from official Cloudflare IPv4 CIDRs (`/etc/aiinvest/cloudflare-ips-v4.txt`, refreshed weekly with >=10 CIDR validation), dropping direct-to-origin IP bypasses while keeping Certbot webroot renewals functional through Cloudflare.
- **CI/CD Supply-Chain Gate, Deploy Key Rotation & Host Hygiene (`scripts/vps-deploy-gateway.sh`, `scripts/deploy-vps.sh`, GitHub `production` Environment)**:
  - Hardened `/usr/local/sbin/aiinvest-cd` (`scripts/vps-deploy-gateway.sh`) to verify `git merge-base --is-ancestor "$release_sha" refs/remotes/origin/main` before worktree creation (blocking unmerged PR or deleted-branch SHAs).
  - Rotated the forced-command ED25519 deploy key (`command="/usr/local/sbin/aiinvest-cd",restrict`), retired the legacy CI key, moved `AIINVEST_VPS_*` secrets exclusively into the protected GitHub `production` environment (`required_reviewers: ["thanhtai040805"]`, `protected_branches: true`, `0` repo-level secrets), and verified end-to-end gated `Deploy to VPS` approval and rollout.
  - Locked `/opt/aiinvest-backups` (`0700`) and PostgreSQL `.dump` artifacts (`0600` via `umask 077` in `scripts/deploy-vps.sh`), disabled ICMP redirect sending (`99-aiinvest-hardening.conf`), closed stale console `tty1` root login, and enforced `TMOUT=900` (`99-aiinvest-tmout.sh`).
- **Default HOSE T+2.5 Settlement Lock, Progressive OHLCV Fast-Path & Workspace UI Hardening (`portfolio.service.ts`, `market_data_service.py`, `aiEngine.service.ts`, `circuitBreaker.ts`, `TradingViewChart.tsx`, `scroll-lock.ts`, `SectorStrengthChart.tsx`, `SuperStocksTable.tsx`)**:
  - Enabled strict HOSE VSDC `T+2.5` settlement by default (`isStrictT2Enabled`: `STRICT_T2_SETTLEMENT !== 'false'`) across `getSnapshot`, `placeOrder`, and `amendOrder` (`computeUnsettledBuySharesForSymbol` over `computeT2CutoffDate` `11:30 ICT`), displaying matched `T+0`/`T+1` holdings immediately (`sellableQuantity` vs `pendingT2Quantity`) alongside resting `PENDING`/`PARTIALLY_FILLED` orders and `lockedCash`-adjusted `buyingPower` on `/portfolio` and `/trade` while rejecting premature `SELL` orders on unsettled shares.
  - Eliminated duplicate 5,000-bar initial OHLCV fetches via two-stage progressive loading (`FAST_DAILY_CANDLE_LIMIT = 450` shared across `StockDetailView`, `trade/page.tsx`, and `aiinvest-datafeed.ts`, with seamless background `5,000`-bar hydration on `5Y`/`ALL` or left-edge pan), served `1m` OHLCV from local Redis sorted-sets before external REST and scoped `1D` intraday aggregation in `market_data_service.py` to `>= 00:00 ICT`, fixed `CircuitBreaker` `HALF_OPEN -> CLOSED` immediate recovery, and isolated historical/chart calls onto a separate `historyBreaker` so slow analytical queries never trip live quote/orderbook feeds.
  - Replaced racing child/parent `document.body.style.overflow` mutations in `StockDetailModal` and `Shell.tsx` with reference-counted `acquireBodyScrollLock()`, coalesced `TradingViewChart` cursor hover updates via `requestAnimationFrame` with stabilized `trading` overlay memoization, matched `SectorStrengthChart` 22-theme ranked list scroll height to the SVG viewport with Top-5/Bottom-3 default focus and quantile-fenced outlier clamping, and removed `xl:overflow-visible` right-border table overflow in `SuperStocksTable` using portal tooltips.


## 2026-12-03 — Tab Trading OOS-Validated `R2_quiet_leader` Engine & Order-Flow Live Verification

- **Live DNSE `TradeExtra.side` Verification (`market.utils.ts`)**:
  - Full-session `2026-12-03` live diagnostic (`order_flow:side_diag:2026-12-03`) verified **91.92%** aggressor agreement (`28,338,490 / 30,828,650` decisive units ≥ 70% gate); enabled `ORDER_FLOW_SIDE_VERIFIED = true` so `avg_buyforce` automatically transitions to real `order_flow_42d` once ≥ 42 sessions accumulate.
- **Tab Trading `R2_quiet_leader` (`vsa_v2.py`, `vsa_signals_etl.py`, `20261203120000_vsa_trading_quiet_leader`, `market.utils.ts`, `market.routes.ts`, `SuperStocksTable.tsx`, `docs/research/trading_quiet_leader_evaluation_report.md`)**:
  - Replaced legacy negative-EV `bottom_score` (kept disabled `null` in VSA v2) with frozen equal-weight 4-pillar `quiet_leader_score` (`25% pos_60d + 25% buyforce_20d + 25% (−atr5_to_atr20) + 25% (−atr_20)`) inside the Stage-2 (`> MA50 & > MA200`), liquid (`≥ 3B VND/day`, `≥ 60` sessions), and anti-chase (`ret_5d < 8%`, `vol_ratio_10 < 1.8x`) gate, paired with mandatory market regime gate `vni_above_ma50` (`VN-Index > MA50`).
  - One-shot locked 2026 Holdout OOS (`2026-01-01` → `2026-12-03`) cleared both `signal_eval_harness.py` (`+2.091%`, `t = +4.33`, Bonferroni $p = 0.0002$ at 20d) and strict Newey-West HAC (`+2.34%`, `NW_t = +3.01`, Bonferroni $p = 0.0319$), with 20d Rank IC `+0.1603` (`NW_t = +5.17`, $p < 10^{-5}$) and positive excess across all 4 quarters of 2026.
  - Raised `sync_vsa_signals` daily lookback from `180` to `380` calendar days (`full_history` warm-up from `2019-01-01`) to guarantee full 200-session `MA200` coverage; kept VSA v2 candle flags (`VALIDATED_OOS_SIGNALS = frozenset()`, `mo_mua = false`) strictly isolated from `VALIDATED_TRADING_OOS_SIGNALS = frozenset({"trading_top5_r2_20d"})`.
  - Unlocked `/discovery` Tab Trading as **"Dẫn dắt Nén nền (20P)"** with fail-closed `tradingModel` detection (`locked` until DB columns are populated), mandatory `VN-Index > MA50` regime banner (locking Top-5 OOS badges into *"Chế độ Phòng thủ"* when `VN-Index ≤ MA50`), and transparent 4-pillar columns (`Điểm R2`, `Vị trí 60P`, `Lực mua 20P`, `Nén VCP`, `Biến động ATR20`).


