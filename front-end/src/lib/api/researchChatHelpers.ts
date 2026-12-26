export type SseStageName =
  | "routing"
  | "retrieval"
  | "graph_hop"
  | "table_hydration"
  | "calculator"
  | "synthesis"
  | "verification"

export type SseStageStatus = "idle" | "running" | "done" | "error"

export interface ResearchCitation {
  citation_id: string
  n?: number
  ticker?: string
  doc_id?: string
  document_version_id?: string
  sub_doc_slot: string
  page: number
  published_date?: string
  quote: string
  quote_hash?: string
  verified: boolean
  evidence_origin?: "PRIMARY" | "CROSS_REF"
  rejection_reason?: string | null
}

export interface HydratedTableRow {
  label?: string
  values?: Array<string | number | null>
  cells?: Array<string | number | null>
}

export type ResearchChatMode = "GENERAL" | "MOAT"
export type MemoryMode = "auto" | "read_only" | "incognito"

export interface RecalledMemoryItem {
  badge_id: string
  memory_id: string
  memory_type: string
  pit_sensitivity?: string
  content_text: string
  tickers?: string[]
  source_authority?: string
  source_as_of_date?: string | null
  staleness_status: "FRESH" | "STALE_NEW_FILING" | "STALE_RESTATED" | string
  staleness_reason?: string | null
  pinned_by_user?: boolean
  score?: number
  origin_session_id?: string | null
}

export interface LinkedSessionItem {
  badge_id: string
  episode_id: string
  session_id: string
  session_title?: string | null
  episode_summary: string
  tickers?: string[]
  macro_factors?: string[]
  sectors?: string[]
  relation_type?: string
  link_score?: number
  source_as_of_date?: string | null
  staleness_status: "FRESH" | "STALE_NEW_FILING" | "STALE_RESTATED" | string
  staleness_reason?: string | null
}

export interface UserMemoryItem {
  memory_id: string
  scope: string
  memory_type: string
  pit_sensitivity: string
  canonical_slot_key?: string | null
  content_text: string
  structured_payload?: Record<string, unknown>
  tickers: string[]
  bound_doc_version_ids?: string[]
  confidence: number
  source_authority: string
  origin_episode_id?: string | null
  origin_session_id?: string | null
  source_as_of_date: string
  is_backtest_sandbox: boolean
  valid_from: string
  valid_to: string
  tx_from: string
  tx_to: string
  supersedes_memory_id?: string | null
  staleness_status: "FRESH" | "STALE_NEW_FILING" | "STALE_RESTATED" | string
  staleness_reason?: string | null
  reinforcement_count: number
  pinned_by_user: boolean
  qdrant_sync_status?: string
  sync_version?: number
  created_at: string
  updated_at: string
}

export interface UserMemoryListResponse {
  total: number
  items: UserMemoryItem[]
}

export interface RelatedSessionsResponse {
  session_id: string
  episode_id?: string | null
  staleness_status: string
  staleness_reason?: string | null
  related_sessions: LinkedSessionItem[]
}

export interface UserMemoryClearResponse {
  retracted_memories: number
  deleted_episodes: number
  closed_edges: number
}

export interface DeleteResearchSessionResponse {
  deleted: boolean
  sessionId: string
  outboxId?: string
  cascadeStatus?: "SENT" | "PENDING" | string
}

export interface HydratedTable {
  table_id: string
  title: string
  sub_doc_slot?: string
  page_from?: number
  page_to?: number
  currency?: string
  unit_raw?: string
  unit?: string
  unit_multiplier?: number
  verification_status: "VERIFIED" | "PARTIAL" | "TABLE_UNVERIFIED" | string
  sanity_error_ratio?: number | null
  headers: string[][] | string[]
  rows: Array<HydratedTableRow | Array<string | number | null>>
  column_roles?: string[]
  amount_col_indices?: number[]
  footnotes_text?: string | null
}

export interface CalculatorTraceInputRecord {
  value: number | string
  unit?: string
  table_id?: string
  row?: string
  source?: string
  name?: string
}

export interface CalculatorTrace {
  calc_id: string
  formula: string
  description?: string
  label?: string
  inputs: Record<string, CalculatorTraceInputRecord> | Array<CalculatorTraceInputRecord & { name: string }>
  result?: number | null
  formatted: string
}

export interface ScenarioAssumption {
  name: string
  value: number
  rationale: string
}

export interface ScenarioTrace {
  scen_id: string
  ticker?: string | null
  formula: string
  description?: string
  inputs: Record<string, CalculatorTraceInputRecord> | Array<CalculatorTraceInputRecord & { name: string }>
  assumptions: ScenarioAssumption[]
  result?: number | null
  formatted: string
  format_style?: string | null
}

export interface GraphHop {
  layer?: "MACRO" | "VALUE_CHAIN" | "TRUE_PEER" | string
  src_label?: string
  from?: string
  relation_type?: string
  relation?: string
  dst_label?: string
  to?: string
  beta?: number | null
  p_value?: number | null
  fdr_q_value?: number | null
  tercile_stable?: boolean | null
  similarity?: number | null
  verification_tier?: string
  tier?: string
  effective_from?: string
}

export interface DiscrepancyAlert {
  alert_id?: string
  type?: string
  severity?: "HIGH" | "MEDIUM" | "LOW" | string
  metric?: string
  narrative_claim?: string
  audited_value?: string
  delta_pct?: number | null
  summary?: string
  citations?: string[]
}

export interface DeclaredBlindspot {
  code: string
  reason: string
  scope?: string
}

export interface ScreeningResultRow {
  ticker: string
  company_name?: string | null
  sector?: string | null
  fiscal_year?: number | null
  pe?: number | null
  pb?: number | null
  roe?: number | null
  roa?: number | null
  gross_margin?: number | null
  net_margin?: number | null
  debt_to_equity?: number | null
  liabilities_to_equity?: number | null
  revenue_yoy?: number | null
  source_kind?: string | null
  valid_from?: string | null
  [key: string]: unknown
}

export interface ToolTraceItem {
  tool: string
  duration_ms?: number
  matched_count?: number
  returned_count?: number
  recall_count?: number
  crag_grade?: string | null
  tickers?: string[]
  queries?: string[]
  [key: string]: unknown
}

export interface SelectedDocumentPreview {
  citation_id: string
  ticker: string
  sub_doc_slot: string
  page: number
  fiscal_year?: number | null
  heading?: string
  score?: number
  evidence_origin?: "PRIMARY" | "CROSS_REF" | string
  table_id?: string | null
}

export interface HydratedTablePreview {
  table_id: string
  ticker?: string
  title: string
  sub_doc_slot?: string
  page?: number
  verification_status: string
  rows_count?: number
  unit_raw?: string
}

export interface KgHopPreview {
  layer: string
  src_label: string
  relation_type: string
  dst_label: string
  beta?: number | null
  verification_tier?: string
}

export interface CalcResultPreview {
  calc_id: string
  formula: string
  description?: string
  formatted: string
}

export interface ScreeningPreviewRow {
  ticker: string
  sector?: string
  fiscal_year?: number | null
  pe?: number | null
  pb?: number | null
  roe?: number | null
  gross_margin?: number | null
  net_margin?: number | null
}

export interface ResearchActivityItem {
  id: string
  call_id?: string
  type: "routing" | "thought" | "tool_call" | "verification" | string
  turn?: number
  kind?: "plan" | "reasoning" | "verdict_card" | "escalation" | "verification_repair" | "verification" | string
  verdict_status?: "CONFIRMED" | "REFUTED" | "PARTIAL" | "NO_DATA" | string
  is_premise?: boolean
  period?: string | null
  claim_statement?: string
  badges?: string[]
  escalated?: boolean
  title?: string
  text?: string
  append?: boolean
  tool?: string
  label?: string
  stage?: SseStageName | string
  status?: "running" | "done" | "error"
  route_intent?: string | null
  budget_tier?: string | null
  tickers?: string[]
  queries?: string[]
  sub_doc_slots?: string[]
  args_preview?: string
  duration_ms?: number
  summary?: string
  crag_grade?: string | null
  reranker_model?: string | null
  recall_count?: number | null
  returned_count?: number | null
  selected_documents?: SelectedDocumentPreview[]
  hydrated_tables?: HydratedTablePreview[]
  kg_hops?: KgHopPreview[]
  calc_result?: CalcResultPreview | null
  calc_results?: CalcResultPreview[]
  screening_preview?: ScreeningPreviewRow[]
  error?: string | null
  verified_citations?: number
  rejected_citations?: number
  unsupported_numeric_claims?: number
  timestamp_ms?: number
  completed_at_ms?: number
}

export interface ResearchBriefClaimSummary {
  id: string
  statement: string
  evidence?: string[]
  period?: string | null
  depends_on?: string[]
}

export interface ResearchBriefSummary {
  user_concern?: string
  answer_shape?: string
  entities?: {
    tickers?: string[]
    anchor_ticker?: string | null
    candidate_search?: Record<string, unknown> | null
  }
  premises_to_check?: ResearchBriefClaimSummary[]
  claims?: ResearchBriefClaimSummary[]
  ambiguities?: string[]
  assumptions?: string[]
  needs_clarification?: boolean
  budget_tier?: string
}

export interface VerdictCardSummary {
  claim_id: string
  is_premise?: boolean
  statement: string
  period?: string | null
  status: "CONFIRMED" | "REFUTED" | "PARTIAL" | "NO_DATA" | string
  summary_lines?: string[]
  badges?: string[]
  escalation_query?: string | null
  escalated?: boolean
}

export interface ResearchTelemetry {
  routing_slot?: string
  route_intent?: string | null
  route_domain_class?: string | null
  route_budget_tier?: string | null
  route_confidence?: number | null
  playbook_id?: string | null
  playbook_mode?: string | null
  prefetched_tools?: string[]
  exposed_tools?: string[]
  eval_eligible?: boolean
  quarantined_future_turns?: number
  retrieval_mode?: string
  reranker_provider?: string | null
  reranker_model?: string | null
  crag_grade?: string | null
  agent_turns?: number
  tool_calls_count?: number
  primary_section_count?: number
  cross_ref_section_count?: number
  leiden_nodes_visited?: number
  hipporag_hops?: number
  rejected_citations_count?: number
  unsupported_numeric_claims_count?: number
  hallucinated_citation_ids_count?: number
  hallucinated_memory_ids_count?: number
  user_memory_mode?: string
  memory_recall_need?: string
  recalled_memory_count?: number
  llm_model?: string | null
  embedding_model?: string | null
  input_tokens?: number
  cached_tokens?: number
  output_tokens?: number
  reasoning_tokens?: number
  cost_usd?: number
  thinking_duration_ms?: number | null
  latency_ms?: number
}

export interface ResearchChatMetadata {
  mode?: string
  chat_mode?: ResearchChatMode
  route_intent?: string | null
  eval_eligible?: boolean
  primary_ticker?: string
  expanded_tickers?: string[]
  resolved_query?: string
  sub_queries?: string[]
  as_of_date?: string
  enable_kg?: boolean
  citations?: ResearchCitation[]
  rejected_citations?: ResearchCitation[]
  hydrated_tables?: HydratedTable[]
  screening_results?: ScreeningResultRow[]
  tool_traces?: ToolTraceItem[]
  activity_log?: ResearchActivityItem[]
  research_brief?: ResearchBriefSummary | null
  verdict_cards?: VerdictCardSummary[]
  calculator_traces?: CalculatorTrace[]
  scenario_traces?: ScenarioTrace[]
  graph_hops?: GraphHop[]
  discrepancy_alerts?: DiscrepancyAlert[]
  declared_blindspots?: Array<DeclaredBlindspot | string>
  recalled_memories?: RecalledMemoryItem[]
  linked_sessions?: LinkedSessionItem[]
  portfolio_snapshot_used?: boolean
  follow_up_suggestions?: string[]
  telemetry?: ResearchTelemetry
}

export interface ParsedSseFrame {
  event: string
  data: string
}

/**
 * Stateful SSE parser that handles chunked UTF-8 text split across network boundaries,
 * CRLF or LF line endings, and multi-line `data:` blocks.
 */
export function createSseParser() {
  let buffer = ""

  const parseBlock = (block: string): ParsedSseFrame | null => {
    const trimmed = block.trim()
    if (!trimmed) return null
    let eventName = "message"
    const dataLines: string[] = []
    for (const rawLine of block.split(/\r?\n/)) {
      if (!rawLine || rawLine.startsWith(":")) continue
      const colonIdx = rawLine.indexOf(":")
      const field = colonIdx === -1 ? rawLine : rawLine.slice(0, colonIdx)
      let value = colonIdx === -1 ? "" : rawLine.slice(colonIdx + 1)
      if (value.startsWith(" ")) value = value.slice(1)
      if (field === "event") {
        eventName = value.trim() || "message"
      } else if (field === "data") {
        dataLines.push(value)
      }
    }
    if (dataLines.length === 0) return null
    return { event: eventName, data: dataLines.join("\n") }
  }

  return {
    push(chunk: string): ParsedSseFrame[] {
      buffer += chunk.replace(/\r\n/g, "\n").replace(/\r/g, "\n")
      const frames: ParsedSseFrame[] = []
      let boundary = buffer.indexOf("\n\n")
      while (boundary !== -1) {
        const block = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)
        const parsed = parseBlock(block)
        if (parsed) frames.push(parsed)
        boundary = buffer.indexOf("\n\n")
      }
      return frames
    },
    flush(): ParsedSseFrame[] {
      const remaining = buffer
      buffer = ""
      const parsed = parseBlock(remaining)
      return parsed ? [parsed] : []
    },
  }
}

export function normalizeDeclaredBlindspots(
  raw: ResearchChatMetadata["declared_blindspots"],
): DeclaredBlindspot[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map((item): DeclaredBlindspot | null => {
      if (typeof item === "string") {
        const clean = item.trim()
        return clean ? { code: "INSUFFICIENT_EVIDENCE", reason: clean } : null
      }
      if (item && typeof item === "object") {
        const reason = String(item.reason ?? "").trim()
        if (!reason) return null
        return {
          code: String(item.code ?? "INSUFFICIENT_EVIDENCE"),
          reason,
          scope: item.scope ? String(item.scope) : undefined,
        }
      }
      return null
    })
    .filter((item): item is DeclaredBlindspot => item !== null)
}

export function normalizeCalculatorInputs(
  inputs: CalculatorTrace["inputs"],
): Array<CalculatorTraceInputRecord & { name: string }> {
  if (Array.isArray(inputs)) {
    return inputs.map((entry, idx) => ({
      name: entry.name || `input_${idx + 1}`,
      value: entry.value,
      unit: entry.unit,
      table_id: entry.table_id,
      row: entry.row,
      source: entry.source,
    }))
  }
  if (inputs && typeof inputs === "object") {
    return Object.entries(inputs).map(([name, rec]) => ({
      name,
      value: rec?.value ?? "—",
      unit: rec?.unit,
      table_id: rec?.table_id,
      row: rec?.row,
      source: rec?.source,
    }))
  }
  return []
}

/**
 * Coalesce appended `reasoning` chunks and merge `running` -> `done` tool/card updates in-place
 * by `call_id || id` so neither live `done` payloads nor reloaded PostgreSQL sessions ever display
 * duplicate entries or stuck spinners.
 */
export function deduplicateActivityLog(
  rawItems?: ResearchActivityItem[] | null,
): ResearchActivityItem[] {
  if (!Array.isArray(rawItems) || rawItems.length === 0) return []
  const result: ResearchActivityItem[] = []
  const indexByKey = new Map<string, number>()

  for (const item of rawItems) {
    if (!item || typeof item !== "object") continue
    const key = String(item.call_id || item.id || "").trim()
    if (!key) {
      result.push({ ...item, append: false })
      continue
    }

    const existingIdx = indexByKey.get(key)
    if (existingIdx !== undefined) {
      const prev = result[existingIdx]
      if (item.append) {
        result[existingIdx] = {
          ...prev,
          text: `${prev.text ?? ""}${item.text ?? ""}`,
          completed_at_ms: item.timestamp_ms ?? item.completed_at_ms ?? prev.completed_at_ms,
          append: false,
        }
      } else {
        result[existingIdx] = {
          ...prev,
          ...item,
          tool: item.tool ?? prev.tool,
          label: item.label ?? prev.label,
          tickers:
            Array.isArray(item.tickers) && item.tickers.length > 0 ? item.tickers : prev.tickers,
          queries:
            Array.isArray(item.queries) && item.queries.length > 0 ? item.queries : prev.queries,
          sub_doc_slots:
            Array.isArray(item.sub_doc_slots) && item.sub_doc_slots.length > 0
              ? item.sub_doc_slots
              : prev.sub_doc_slots,
          calc_results:
            Array.isArray(item.calc_results) && item.calc_results.length > 0
              ? item.calc_results
              : prev.calc_results,
          args_preview: item.args_preview ?? prev.args_preview,
          timestamp_ms: prev.timestamp_ms ?? item.timestamp_ms,
          append: false,
        }
      }
    } else {
      indexByKey.set(key, result.length)
      result.push({ ...item, append: false })
    }
  }
  return result
}

/**
 * Reconstruct a structured activity timeline from persisted metadata.
 * Prefers `metadata.activity_log` emitted by SAG v2 (deduplicated & coalesced); gracefully degrades to
 * `tool_traces` + `citations` for historical messages saved before live activity logging was added.
 */
export function resolveActivityLogFromMetadata(
  meta?: ResearchChatMetadata | null,
): ResearchActivityItem[] {
  if (!meta) return []
  if (Array.isArray(meta.activity_log) && meta.activity_log.length > 0) {
    return deduplicateActivityLog(meta.activity_log)
  }
  const items: ResearchActivityItem[] = []
  const tel = meta.telemetry ?? {}
  if (meta.route_intent || tel.route_intent) {
    items.push({
      id: "fallback-routing",
      type: "routing",
      turn: 0,
      title: "Định tuyến Tier-0",
      text: `Ý định: ${meta.route_intent || tel.route_intent} · Ngân sách: ${tel.route_budget_tier || "standard"} · PIT: ${meta.as_of_date || "—"}`,
      status: "done",
    })
  }
  const traces = Array.isArray(meta.tool_traces) ? meta.tool_traces : []
  traces.forEach((tr, idx) => {
    items.push({
      id: `fallback-tool-${idx}`,
      call_id: `fallback-tool-${idx}`,
      type: "tool_call",
      tool: tr.tool,
      label: tr.tool,
      status: "done",
      tickers: Array.isArray(tr.tickers) ? tr.tickers : [],
      queries: Array.isArray(tr.queries) ? tr.queries : [],
      crag_grade: tr.crag_grade ?? null,
      recall_count: tr.recall_count ?? null,
      returned_count: tr.returned_count ?? null,
      duration_ms: tr.duration_ms,
      summary:
        tr.tool === "search_corporate_filings"
          ? `Chọn lọc ${tr.returned_count ?? 0}/${tr.recall_count ?? tr.returned_count ?? 0} đoạn${tr.crag_grade ? ` · CRAG ${tr.crag_grade}` : ""}`
          : `${tr.returned_count ?? tr.matched_count ?? 0} kết quả`,
    })
  })
  const cits = Array.isArray(meta.citations) ? meta.citations : []
  if (cits.length > 0) {
    const verified = cits.filter((c) => c.verified).length
    items.push({
      id: "fallback-verification",
      type: "verification",
      title: "Kiểm chứng Quote Hash & Số học (Stage 7)",
      text: `${verified}/${cits.length} trích dẫn khớp gốc · ${tel.unsupported_numeric_claims_count ?? 0} số liệu chưa khớp`,
      verified_citations: verified,
      rejected_citations: Array.isArray(meta.rejected_citations) ? meta.rejected_citations.length : 0,
      unsupported_numeric_claims: tel.unsupported_numeric_claims_count ?? 0,
      status: "done",
    })
  }
  return items
}

const INTERNAL_REASONING_LINE_RE =
  /^(?:\s*[-•*]?\s*Budget\s*tier\s*:.*|(?:Tôi\s+(?:cần|sẽ)\s+)?(?:xuất\s+ra|tạo(?:\s+một)?)\s+JSON[^.\n]*\.?)$/i

const INLINE_ENUM_REPLACEMENTS: ReadonlyArray<readonly [RegExp, string]> = [
  [/(?:Tôi\s+(?:cần|sẽ)\s+)?xuất\s+ra\s+JSON[^.\n]*\.?\s*/gi, ""],
  [/(?:Tôi\s+(?:cần|sẽ)\s+)?tạo\s+(?:một\s+)?JSON[^.\n]*\.?\s*/gi, ""],
  [/\bverdict_with_reasons\b/gi, "đánh giá kèm luận cứ"],
  [/\bhealth_check\b/gi, "kiểm tra sức khỏe tài chính"],
  [/\bdirect_fact\b/gi, "tra cứu trực tiếp"],
  [/\bcandidate_ranking\b/gi, "sàng lọc ứng viên"],
  [/\bpeer_head_to_head\b/gi, "so sánh cùng ngành"],
  [/\bpremise_audit_and_explanation\b/gi, "kiểm chứng giả định"],
  [/\bpremises_to_check\b/gi, "kiểm chứng giả định"],
  [/\buser_concern\b/gi, "mối quan tâm cốt lõi"],
  [/\banswer_shape\b/gi, "cách tiếp cận trả lời"],
  [/\bneeds_clarification\s*(?::\s*(?:true|false))?/gi, "trạng thái cần làm rõ"],
  [/\bclarification_needed\b/gi, "làm rõ nhu cầu"],
  [/\bclarifying_question\b/gi, "câu hỏi làm rõ"],
  [/\bcandidate_search\b/gi, "sàng lọc toàn sàn"],
  [/\bbudget_tier\b/gi, "mức độ phân tích"],
  [/\bpremises\b/gi, "giả định"],
  [/\bentities\b/gi, "đối tượng phân tích"],
  [/\bclaims\b/gi, "luận điểm"],
  [/\bevidence\b/gi, "dữ liệu đối chiếu"],
  [/\bJSON\b/g, "khung phân tích"],
  [/\bStory-First\b/gi, "kể câu chuyện doanh nghiệp"],
  [/\bCORE_FINANCIAL_SNAPSHOT\b/gi, "dữ liệu tài chính chuẩn hóa"],
  [/\bSTORY_SPINE_LEADS\b/gi, "điểm nhấn hỏi đáp ĐHĐCĐ và chiến lược"],
  [/\bMACRO_AND_MARKET_CONTEXT\b/gi, "bối cảnh vĩ mô và tín hiệu thị trường"],
  [/`?get_macro_context`?/gi, "đối chiếu bối cảnh vĩ mô và dòng tiền thị trường"],
  [/<\/?FOLLOW_UPS>|\bFOLLOW_UPS\b/gi, "gợi ý đào sâu tiếp theo"],
  [/\bENTERPRISE_UNDERSTANDING\b/gi, "hồ sơ doanh nghiệp đã tổng hợp"],
  [/\bON_DESK_EVIDENCE\b/gi, "dữ liệu hiện có"],
  [/\bWORKING_STATE\b/gi, "tiến độ đối chiếu"],
  [/\bBCTC_AUDITED\b/g, "BCTC kiểm toán"],
  [/\bQUARTER_NOTES\b/g, "Thuyết minh quý"],
  [/\bBCTN_CORE\b/g, "Báo cáo thường niên"],
  [/\bBCTN_PR\b/g, "Báo cáo thường niên"],
  [/\bAGM_TARGETS\b/g, "Tài liệu ĐHĐCĐ"],
  [/`?search_corporate_filings`?/gi, "tra cứu báo cáo và thuyết minh"],
  [/`?hydrate_financial_tables`?/gi, "đọc bảng số liệu BCTC"],
  [/`?check_plan_vs_actual`?/gi, "đối chiếu kế hoạch ĐHĐCĐ"],
  [/`?run_grounded_calc`?/gi, "tính toán kiểm chứng"],
  [/`?load_analysis_method`?/gi, "đối chiếu phương pháp phân tích"],
  [/`?get_financial_statements`?/gi, "đối chiếu BCTC"],
  [/`?get_sector_kpis`?/gi, "đối chiếu chỉ số ngành"],
  [/`?scan_financial_risks`?/gi, "rà soát rủi ro tài chính"],
  [/`?compare_peers`?/gi, "so sánh cùng ngành"],
  [/`?query_knowledge_graph`?/gi, "đối chiếu chuỗi giá trị và đối thủ"],
  [/`?screen_financial_universe`?/gi, "sàng lọc doanh nghiệp toàn sàn"],
  [/`?recall_session_memory`?/gi, "xem lại trao đổi trước đó"],
  [/khuôn mẫu (?:báo cáo )?(?:giáo khoa )?7 mục/gi, "bố cục cứng nhắc"],
]

/**
 * Strip leaked internal prompt/JSON schema lines from model `<think>` reasoning text
 * so Brokers only read natural Vietnamese equity-research reasoning.
 */
export function cleanVisibleReasoningText(raw?: string | null): string {
  if (!raw) return ""
  let normalized = raw
  for (const [pattern, replacement] of INLINE_ENUM_REPLACEMENTS) {
    normalized = normalized.replace(pattern, replacement)
  }
  const keptLines = normalized
    .split(/\r?\n/)
    .filter((line) => !INTERNAL_REASONING_LINE_RE.test(line))
  return keptLines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

export function humanizeActivityTitle(rawTitle?: string | null): string {
  if (!rawTitle) return ""
  let clean = rawTitle
    .replace(/Kiểm chứng Quote Hash\s*&\s*Số học\s*\(Stage\s*7\)/gi, "Đối chiếu chéo số liệu & nguồn trích dẫn")
    .replace(/Hiệu đính câu bị gắn cờ kiểm toán\s*\(Stage\s*7\)/gi, "Rà soát & chuẩn hóa độ chính xác số liệu")
    .replace(/Định vị ứng viên toàn sàn\s*\(0\s*LLM\s*token\)/gi, "Sàng lọc doanh nghiệp toàn sàn")
    .replace(/Khóa phạm vi đối tượng\s*&\s*Point-in-Time/gi, "Xác định doanh nghiệp & kỳ dữ liệu")
    .replace(/Phân tích câu hỏi\s*&\s*thiết kế đề bài/gi, "Xác định trọng tâm phân tích")
    .replace(/^Lượt\s+\d+\s*·\s*/i, "")
    .replace(/^Suy luận (?:nội bộ|mô hình)\s*·\s*Lượt\s+\d+$/i, "Suy luận phân tích")
    .replace(/^Kế hoạch gọi công cụ\s*·\s*Lượt\s+\d+$/i, "Xác định dữ liệu cần đối chiếu")
    .replace(/\s*\[(?:P|K)\d+(?:-hop2)?\]\s*(?:·\s*(?:CONFIRMED|REFUTED|PARTIAL|NO_DATA))?/gi, "")
    .replace(/\s*\((?:P|K)\d+(?:-hop2)?\)/gi, "")
    .replace(/\s*\(0\s*LLM\s*token\)/gi, "")
    .replace(/\s*\(Stage\s*7\)/gi, "")
    .trim()
  if (/^Kiểm chứng Stage\s*7$/i.test(clean)) {
    clean = "Đối chiếu chéo số liệu & nguồn trích dẫn"
  }
  return clean
}

const RAW_TOOL_STATUS_TITLE_RE =
  /^([a-z0-9_]+)\s*\((FOUND|NOT_FOUND|LOADED|EXECUTED|TOOL_ERROR)\)\s*$/i

const TOOL_NATURAL_TITLES: Record<string, string> = {
  search_corporate_filings: "Đọc thuyết minh và báo cáo công bố",
  search_disclosures: "Đọc thuyết minh và báo cáo công bố",
  hydrate_financial_tables: "Xem bảng số liệu BCTC",
  load_analysis_method: "Xác định góc độ phân tích chuyên sâu",
  run_grounded_calc: "Tính toán và kiểm chứng chỉ tiêu",
  run_financial_calculator: "Tính toán chỉ tiêu tài chính",
  query_knowledge_graph: "Đối chiếu chuỗi giá trị và ngành",
  screen_financial_universe: "Rà soát mặt bằng doanh nghiệp trên sàn",
  recall_session_memory: "Xem lại nội dung đã trao đổi trước đó",
  get_financial_statements: "Đối chiếu báo cáo tài chính",
  get_sector_kpis: "Đối chiếu chỉ số đặc thù ngành",
  scan_financial_risks: "Rà soát các dấu hiệu rủi ro tài chính",
  compare_peers: "So sánh với doanh nghiệp cùng ngành",
  get_macro_context: "Đối chiếu bối cảnh vĩ mô và dòng tiền thị trường",
  check_plan_vs_actual: "Đối chiếu kế hoạch và thực hiện",
}

const METHOD_NATURAL_TITLES: Record<string, [string, string]> = {
  business_model_and_unit_economics: [
    "Phân tích mô hình kinh doanh và cơ chế chi phí",
    "Tách riêng hiệu quả cửa hàng cũ với phần mở mới và đánh giá khả năng truyền dẫn chi phí.",
  ],
  growth_contribution_vs_share: [
    "Tách tỷ trọng hiện tại khỏi đóng góp tăng trưởng",
    "Đối chiếu mức tăng tuyệt đối của từng mảng so với tổng mức tăng thay vì chỉ nhìn tỷ trọng cuối kỳ.",
  ],
  mix_shift_margin: [
    "Kiểm tra tác động cơ cấu lên biên lợi nhuận",
    "Phân biệt phần biên cải thiện do thay đổi tỷ trọng mảng với diễn biến biên nội tại từng mảng.",
  ],
  organic_vs_acquisition_bridge: [
    "Tách tăng trưởng nội tại khỏi yếu tố M&A",
    "Loại trừ phần doanh thu mới hợp nhất hoặc thoái vốn để nhìn đúng tăng trưởng lõi.",
  ],
  oneoff_tax_and_period_boundary: [
    "Tách khoản bất thường đúng kỳ và ranh giới thuế",
    "Giữ chặt ranh giới kỳ kế toán và cơ sở thuế khi tách lợi nhuận lõi.",
  ],
  cfo_vs_npat_quality: [
    "Đánh giá chất lượng lợi nhuận và dòng tiền kinh doanh",
    "Đối chiếu dòng tiền hoạt động với lợi nhuận sau thuế qua biến động vốn lưu động.",
  ],
  capex_cycle_and_depreciation: [
    "Đánh giá chu kỳ đầu tư XDCB, khấu hao và nhu cầu vốn",
    "Đặt tiến độ mở rộng cạnh tổng vốn đầu tư và thời điểm ghi nhận khấu hao, chi phí lãi vay.",
  ],
  jv_ownership_and_breakeven: [
    "Xác định ranh giới hạch toán liên doanh so với công ty con",
    "Phân biệt phần lãi ghi nhận theo tỷ lệ sở hữu dưới 50% với kết quả hợp nhất toàn phần.",
  ],
  debt_leverage_and_coverage: [
    "Rà soát cơ cấu nợ vay, tiền ròng và khả năng trả lãi",
    "Tách nợ ngắn hạn, dài hạn và đối chiếu lượng tiền nắm giữ cùng áp lực chi phí lãi vay.",
  ],
  conditional_threshold_and_comparison: [
    "Chuẩn hóa mặt bằng so sánh và điều kiện cần đạt",
    "Đảm bảo cùng kỳ, cùng mẫu số và chỉ rõ ngưỡng cần đạt khi còn biến chưa công bố.",
  ],
}

const SLOT_CLEAN_REPLACEMENTS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bBCTC_AUDITED\b/g, "BCTC kiểm toán"],
  [/\bQUARTER_NOTES\b/g, "Thuyết minh quý"],
  [/\bBCTN_CORE\b/g, "Báo cáo thường niên"],
  [/\bBCTN_PR\b/g, "Báo cáo thường niên"],
  [/\bAGM_TARGETS\b/g, "Tài liệu ĐHĐCĐ"],
]

function cleanSystemFragments(raw?: string | null): string {
  if (!raw) return ""
  let text = String(raw).trim()
  for (const [re, rep] of SLOT_CLEAN_REPLACEMENTS) {
    text = text.replace(re, rep)
  }
  text = text
    .replace(/\s*\(\d+\s*VAS\s*\+\s*\d+\s*ngữ nghĩa\)/gi, "")
    .replace(/\bloại\s+BS\b/gi, "Bảng cân đối kế toán")
    .replace(/\bloại\s+IS\b/gi, "Báo cáo kết quả kinh doanh")
    .replace(/\bloại\s+CF\b/gi, "Báo cáo lưu chuyển tiền tệ")
    .replace(/\bloại\s+NOTES\b/gi, "Bảng thuyết minh")
    .replace(/\bFY(\d{4})\b/g, "năm $1")
    .replace(/\bNOT_FOUND\s*·\s*/gi, "")
    .replace(/\s*·\s*CRAG\s+(?:CORRECT|AMBIGUOUS|INCORRECT)/gi, "")
    .replace(/\s*·\s*(?:Hybrid RRF|[a-zA-Z0-9._-]*reranker[a-zA-Z0-9._-]*)/gi, "")
    .replace(/\s*\(\[CALC-\*\]\s*đã khóa sổ PIT\)/gi, "")
    .replace(/\b2D\s*\(\d+\s*VERIFIED\)/gi, "BCTC")
    .replace(/Nạp thẻ phương pháp phân tích Nhóm C/gi, "Xác định góc độ phân tích chuyên sâu")
    .replace(/Hộp tính toán GroundedCodeMode v2(?:\s*\([^)]*\))?/gi, "Tính toán và kiểm chứng chỉ tiêu")
    .replace(/^Mã\s+([A-Z0-9,\s]+)\s*·\s*/u, "")
    .trim()
  return text
}

function normalizeToolActivityItem(item: ResearchActivityItem): ResearchActivityItem | null {
  const titleMatch = item.title ? RAW_TOOL_STATUS_TITLE_RE.exec(item.title.trim()) : null
  const inferredTool = (item.tool || titleMatch?.[1] || "").trim()
  const inferredOutcome = titleMatch?.[2]?.toUpperCase() || ""

  const rawText = (item.text || "").trim()
  const rawMethodKey =
    inferredTool === "load_analysis_method"
      ? Object.keys(METHOD_NATURAL_TITLES).find((k) => rawText.includes(k))
      : undefined

  let label = cleanSystemFragments(item.label ? humanizeActivityTitle(item.label) : "")
  if (!label || /^[a-z0-9_]+$/i.test(label)) {
    if (rawMethodKey) {
      label = METHOD_NATURAL_TITLES[rawMethodKey][0]
    } else if (inferredTool && TOOL_NATURAL_TITLES[inferredTool]) {
      const tkSuffix =
        Array.isArray(item.tickers) && item.tickers.length > 0
          ? ` của ${item.tickers.slice(0, 3).join(", ")}`
          : ""
      label = `${TOOL_NATURAL_TITLES[inferredTool]}${
        inferredTool === "screen_financial_universe" || inferredTool === "recall_session_memory"
          ? ""
          : tkSuffix
      }`
    } else if (item.title && !titleMatch) {
      label = cleanSystemFragments(humanizeActivityTitle(item.title))
    }
  }

  let argsPreview = cleanSystemFragments(item.args_preview)
  if (!argsPreview && rawMethodKey) {
    argsPreview = METHOD_NATURAL_TITLES[rawMethodKey][1]
  } else if (!argsPreview && rawText && rawText !== inferredTool && !/^[a-z0-9_]+$/i.test(rawText)) {
    argsPreview = cleanSystemFragments(rawText)
  }

  // Extract inline ticker hint ("Mã MWG") into the heading instead of showing a bare ticker line
  const bareTickerMatch = /^Mã\s+([A-Z0-9,\s]{2,20})$/u.exec(argsPreview)
  if (bareTickerMatch) {
    const tkText = bareTickerMatch[1].trim()
    if (label && !label.includes(tkText)) {
      label = `${label} của ${tkText}`
    }
    argsPreview = ""
  }

  // Promote legacy financial statement kind ("Báo cáo kết quả kinh doanh · năm 2025") into the step title
  if (inferredTool === "hydrate_financial_tables" && argsPreview) {
    const stmtMatch =
      /^(Bảng cân đối kế toán|Báo cáo kết quả kinh doanh|Báo cáo lưu chuyển tiền tệ|Bảng thuyết minh)(?:\s*·\s*(.+))?$/u.exec(
        argsPreview,
      )
    if (stmtMatch) {
      const stmtTitle = stmtMatch[1]
      const periodPart = stmtMatch[2]?.trim()
      label = periodPart ? `Xem ${stmtTitle} (${periodPart})` : `Xem ${stmtTitle}`
      argsPreview = ""
    } else if (/^năm\s+\d{4}$/i.test(argsPreview)) {
      label = `${label} (${argsPreview})`
      argsPreview = ""
    }
  }

  let summary = cleanSystemFragments(item.summary)
  if (!summary && inferredOutcome) {
    if (inferredOutcome === "NOT_FOUND") {
      summary = "Chưa có dữ liệu tách riêng cho nội dung này trong các báo cáo đã công bố."
    } else if (inferredOutcome === "TOOL_ERROR") {
      summary = "Không thể truy xuất dữ liệu cho bước này ở thời điểm hiện tại."
    } else if (inferredTool === "search_corporate_filings" || inferredTool === "search_disclosures") {
      summary = "Đã tìm thấy các đoạn thuyết minh liên quan trong báo cáo."
    } else if (inferredTool === "hydrate_financial_tables") {
      summary = "Đã mở bảng số liệu BCTC để đối chiếu."
    } else if (inferredTool === "run_grounded_calc" || inferredTool === "run_financial_calculator") {
      summary = "Đã hoàn tất phép tính kiểm chứng từ số liệu báo cáo."
    }
  }

  const hasEvidence =
    (Array.isArray(item.selected_documents) && item.selected_documents.length > 0) ||
    (Array.isArray(item.hydrated_tables) && item.hydrated_tables.length > 0) ||
    Boolean(item.calc_result?.calc_id) ||
    (Array.isArray(item.calc_results) && item.calc_results.length > 0) ||
    (Array.isArray(item.kg_hops) && item.kg_hops.length > 0) ||
    (Array.isArray(item.screening_preview) && item.screening_preview.length > 0)

  if (!label && !argsPreview && !summary && !hasEvidence) {
    return null
  }

  return {
    ...item,
    ...(inferredTool ? { tool: inferredTool } : {}),
    label: label || "Tra cứu và đối chiếu dữ liệu",
    args_preview: argsPreview || undefined,
    summary: summary || undefined,
  }
}

/**
 * Returns true only when an activity log contains genuine analytical/evidence work
 * (tool execution, verdict cards, citations, tables, calculator traces, KG hops, or screening).
 * Pure greetings or 0-tool clarification turns return false so no empty `Đã suy luận` box is shown.
 */
export function hasSubstantiveResearchActivity(items: ResearchActivityItem[]): boolean {
  if (!Array.isArray(items) || items.length === 0) return false
  return items.some((item) => {
    if (item.type === "tool_call") return true
    if (
      item.kind === "verdict_card" ||
      item.kind === "escalation" ||
      item.kind === "verification_repair"
    ) {
      return true
    }
    if (Array.isArray(item.screening_preview) && item.screening_preview.length > 0) return true
    if (Array.isArray(item.selected_documents) && item.selected_documents.length > 0) return true
    if (Array.isArray(item.hydrated_tables) && item.hydrated_tables.length > 0) return true
    if (item.calc_result?.calc_id) return true
    if (Array.isArray(item.calc_results) && item.calc_results.length > 0) return true
    if (Array.isArray(item.kg_hops) && item.kg_hops.length > 0) return true
    if (
      item.type === "verification" &&
      ((item.verified_citations ?? 0) > 0 ||
        (item.rejected_citations ?? 0) > 0 ||
        (item.unsupported_numeric_claims ?? 0) > 0)
    ) {
      return true
    }
    return false
  })
}

/**
 * Filter out internal system plumbing (`routing`, `verification_repair`, raw Stage-7 telemetry rows)
 * and normalize tool/reasoning entries into a calm, natural analytical flow for investors.
 */
export function filterBrokerActivityItems(items: ResearchActivityItem[]): ResearchActivityItem[] {
  if (!Array.isArray(items) || items.length === 0) return []
  const out: ResearchActivityItem[] = []
  for (const item of items) {
    if (item.type === "routing") continue
    if (item.type === "verification") continue
    if (item.kind === "verification_repair") continue
    if (item.id === "brief-1" && (item.text ?? "").includes("Cần làm rõ tiêu chí")) continue

    if (item.type === "tool_call") {
      const normalized = normalizeToolActivityItem(item)
      if (normalized) out.push(normalized)
      continue
    }

    const nextTitle = item.title ? humanizeActivityTitle(item.title) : item.title
    const nextLabel = item.label ? humanizeActivityTitle(item.label) : item.label
    const nextText =
      item.type === "thought" && item.kind === "reasoning"
        ? cleanVisibleReasoningText(item.text)
        : item.text?.replace(/\s*\[(?:P|K)\d+\]\s*/g, " ").trim() ?? item.text

    out.push({
      ...item,
      ...(nextTitle !== undefined ? { title: nextTitle } : {}),
      ...(nextLabel !== undefined ? { label: nextLabel } : {}),
      ...(nextText !== undefined ? { text: nextText } : {}),
    })
  }
  return out
}

const FOLLOW_UP_HEADING_RE =
  /(?:^|\n)(?:---\s*\n+)?(?:#{2,4}\s*|\*\*)(?:Hướng đào sâu tiếp theo|Gợi ý (?:đào sâu|câu hỏi) tiếp theo|Bạn có thể hỏi tiếp)(?:\*\*)?\s*:?\s*\n([\s\S]+?)$/i

/**
 * Extract a trailing `### Hướng đào sâu tiếp theo` bullet list from an assistant markdown response
 * so the UI can render crisp one-click follow-up buttons while keeping the main analysis clean.
 */
export function extractFollowUpSuggestions(markdown: string): {
  body: string
  suggestions: string[]
} {
  if (!markdown || !markdown.trim()) {
    return { body: markdown || "", suggestions: [] }
  }
  const match = FOLLOW_UP_HEADING_RE.exec(markdown)
  if (!match || match.index == null) {
    return { body: markdown, suggestions: [] }
  }
  const tailLines = match[1]
    .split(/\r?\n/)
    .map((ln) => ln.trim())
    .filter(Boolean)

  const suggestions: string[] = []
  for (const ln of tailLines) {
    // Stop if another heading starts after the list
    if (/^#{1,4}\s+/.test(ln)) {
      return { body: markdown, suggestions: [] }
    }
    const bullet = /^(?:[-•*]|\d+[.)])\s+(.+)$/.exec(ln)
    if (!bullet) continue
    const cleanPrompt = bullet[1]
      .replace(/\*\*/g, "")
      .replace(/`?\[(C\d+|CALC-\d+|SCEN-\d+|TBL:[^\]]+|SCR:[^\]]+|KG:[^\]]+|MEM:[^\]]+)\]`?/gi, "")
      .replace(/\(\s*\)/g, "")
      .replace(/^["“”'‘’]+|["“”'‘’]+$/g, "")
      .replace(/\s+/g, " ")
      .trim()
    if (cleanPrompt.length >= 12 && cleanPrompt.length <= 240) {
      suggestions.push(cleanPrompt)
    }
    if (suggestions.length >= 4) break
  }

  if (suggestions.length === 0) {
    return { body: markdown, suggestions: [] }
  }

  const body = markdown.slice(0, match.index).replace(/\n---\s*$/, "").trimEnd()
  return { body, suggestions }
}

const CALC_METRIC_LABELS_VI: Record<string, string> = {
  // Corporate IS / BS / CF
  gpm: "Biên lợi nhuận gộp (GPM)",
  npm: "Biên lợi nhuận ròng (NPM)",
  rev_yoy: "Tăng trưởng Doanh thu YoY",
  npat_yoy: "Tăng trưởng LNST YoY",
  nim_proxy: "NIM proxy (NII×4/Tổng TS)",
  cir: "CIR (Chi phí HĐ/TOI)",
  credit_cost: "Chi phí tín dụng",
  nii_yoy: "Tăng trưởng NII YoY",
  revenue_net: "Doanh thu thuần",
  gross_profit: "Lợi nhuận gộp",
  operating_profit: "LN từ HĐKD",
  pbt: "LN trước thuế",
  npat: "LN sau thuế",
  npat_parent: "LNST công ty mẹ",
  selling_expenses: "Chi phí bán hàng",
  admin_expenses: "Chi phí QLDN",
  financial_income: "Doanh thu tài chính",
  financial_expenses: "Chi phí tài chính",
  interest_expense: "Chi phí lãi vay",
  cash_and_equivalents: "Tiền & TĐ tiền",
  st_investments: "Đầu tư TC ngắn hạn",
  st_receivables: "Phải thu ngắn hạn",
  inventory: "Hàng tồn kho",
  total_assets: "Tổng tài sản",
  total_liabilities: "Tổng nợ phải trả",
  st_borrowings: "Vay ngắn hạn",
  lt_borrowings: "Vay dài hạn",
  total_debt: "Tổng nợ vay",
  net_debt: "Nợ vay ròng",
  advances_from_customers: "Người mua trả tiền trước",
  equity: "Vốn chủ sở hữu",
  cfo: "Dòng tiền HĐKD (CFO)",
  capex: "Chi tiêu vốn (CapEx)",
  // Bank
  nii: "Thu nhập lãi thuần (NII)",
  net_fee_income: "Lãi thuần dịch vụ",
  toi: "Tổng thu nhập HĐ (TOI)",
  opex: "Chi phí hoạt động",
  ppop: "LN trước dự phòng (PPOP)",
  credit_provision_expense: "Chi phí dự phòng RRTD",
  customer_loans_gross: "Cho vay khách hàng",
  loan_loss_reserve: "Dự phòng rủi ro cho vay",
  customer_deposits: "Tiền gửi khách hàng",
  valuable_papers_issued: "Giấy tờ có giá phát hành",
  // Securities
  brokerage_revenue: "Doanh thu môi giới",
  margin_lending_income: "Lãi cho vay margin",
  fvtpl_gains: "Lãi tài sản FVTPL",
  fvtpl_losses: "Lỗ tài sản FVTPL",
  margin_loans: "Dư nợ cho vay margin",
  fvtpl_assets: "Tài sản tài chính FVTPL",
  htm_assets: "Đầu tư giữ đến đáo hạn (HTM)",
  afs_assets: "Tài sản sẵn sàng để bán (AFS)",
  // Insurance
  gross_written_premium: "Doanh thu phí BH gốc",
  net_premium: "Doanh thu phí BH thuần",
  insurance_claims: "Chi bồi thường BH",
  insurance_gross_profit: "LN gộp hoạt động BH",
  financial_activity_profit: "LN hoạt động tài chính",
  technical_reserves: "Dự phòng nghiệp vụ BH",
  // Macro & market signals
  vninbr_interbank_rate: "VNIBOR 1T",
  vnintr_interest_rate: "Lãi suất điều hành",
  sbv_refinancing_rate: "Lãi suất tái cấp vốn SBV",
  sbv_discount_rate: "Lãi suất chiết khấu SBV",
  lending_rate_12m_big4: "Lãi vay 12T (Big4)",
  lending_rate_12m_commercial: "Lãi vay 12T (NHTM)",
  usd_vnd_exchange: "Tỷ giá USD/VND",
  cpi: "Lạm phát CPI",
  oil_price_brent: "Giá dầu Brent",
  usd_10y_yield: "Lợi suất TPCP Mỹ 10Y",
  dxy_index: "Chỉ số DXY",
  vix: "Chỉ số biến động VIX",
  gold_price_vnd: "Giá vàng trong nước",
  vnindex_close: "VN-Index",
  vnindex_ret_1m: "VN-Index (1 tháng)",
  vnindex_ret_3m: "VN-Index (3 tháng)",
  breadth_ma50_pct: "Độ rộng trên MA50",
  foreign_net_5d_bn: "Khối ngoại 5 phiên",
  foreign_net_20d_bn: "Khối ngoại 20 phiên",
  latest_price_vnd: "Giá đóng cửa gần nhất",
  pe_5y_pctile: "Phân vị P/E 5 năm",
  pe_5y_median: "Trung vị P/E 5 năm",
  pb_5y_pctile: "Phân vị P/B 5 năm",
  pb_5y_median: "Trung vị P/B 5 năm",
  foreign_ownership_pct: "Tỷ lệ sở hữu ngoại",
  foreign_room_remaining: "Room ngoại còn lại",
  insider_net_shares_6m: "Nội bộ giao dịch ròng 6T",
  cash_dividend_12m_vnd: "Cổ tức tiền mặt 12T",
  cash_dividend_yield_pct: "Tỷ suất cổ tức 12T",
  stock_dilution_2y_pct: "Pha loãng cổ phiếu 2N",
  beta_1y: "Beta 1 năm",
  max_drawdown_1y_pct: "Mức sụt giảm tối đa 1N",
}

const CALC_METRIC_ORDER: string[] = [
  "revenue_net",
  "nii",
  "net_fee_income",
  "toi",
  "gross_written_premium",
  "net_premium",
  "gross_profit",
  "operating_profit",
  "opex",
  "ppop",
  "credit_provision_expense",
  "pbt",
  "npat",
  "npat_parent",
  "cash_and_equivalents",
  "st_investments",
  "st_receivables",
  "inventory",
  "customer_loans_gross",
  "loan_loss_reserve",
  "margin_loans",
  "fvtpl_assets",
  "htm_assets",
  "afs_assets",
  "total_assets",
  "st_borrowings",
  "lt_borrowings",
  "customer_deposits",
  "valuable_papers_issued",
  "advances_from_customers",
  "technical_reserves",
  "total_liabilities",
  "equity",
  "cfo",
  "capex",
]

const FACT_SHEET_KEY_RE = /^([a-z0-9_]+)@((?:Q[1-4]\/\d{4}|FY\d{4}|TTM|[0-9]+T\d{4}))$/i
const ROLE_PREFIX_RE = /^(cur|prev|base|target|num|den|a|b):(.+)$/i

function sortPeriodLabels(periods: string[]): string[] {
  const rank = (p: string): number => {
    const qm = /^Q([1-4])\/(\d{4})$/i.exec(p)
    if (qm) return Number(qm[2]) * 100 + Number(qm[1]) * 10
    const ym = /^FY(\d{4})$/i.exec(p)
    if (ym) return Number(ym[1]) * 100 + 50
    const tm = /^(\d+)T(\d{4})$/i.exec(p)
    if (tm) return Number(tm[2]) * 100 + Number(tm[1])
    if (p.toUpperCase() === "TTM") return 999999
    return 0
  }
  return [...periods].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
}

export function cleanCalcDescription(description?: string, label?: string): string {
  const raw = (description || label || "Số liệu đối chiếu").trim()
  return raw
    .replace(/\(\s*Core\s+PG\s*,\s*/gi, "(BCTC chuẩn hóa · ")
    .replace(/\bCore\s+PG\b/gi, "BCTC chuẩn hóa")
    .replace(/\s+/g, " ")
    .trim()
}

export function getCalcSourceBanner(formula?: string): {
  isInternalCode: boolean
  label: string | null
} {
  const f = (formula || "").trim()
  if (!f) return { isInternalCode: true, label: null }
  if (f === "fact_sheet" || f === "fact_sheet_slice") {
    return { isInternalCode: true, label: "Dữ liệu BCTC chuẩn hóa theo kỳ" }
  }
  if (f === "quarterly_derived_series" || f === "quarterly_bank_derived_series") {
    return { isInternalCode: true, label: "Chuỗi tỷ số biên lợi nhuận & tăng trưởng dẫn xuất theo quý" }
  }
  if (f.startsWith("CORE_DB:macro_indicators")) {
    return { isInternalCode: true, label: "Dữ liệu vĩ mô & chế độ thị trường PIT" }
  }
  if (f.startsWith("CORE_DB:market_signals")) {
    return { isInternalCode: true, label: "Tín hiệu định giá lịch sử 5 năm, khối ngoại & nội bộ" }
  }
  if (f.startsWith("CORE_DB:")) {
    return { isInternalCode: true, label: "Dữ liệu định lượng chuẩn hóa PIT" }
  }
  return { isInternalCode: false, label: null }
}

export function formatCalcMetricName(metricKey: string): string {
  const key = metricKey.trim().toLowerCase()
  if (CALC_METRIC_LABELS_VI[key]) return CALC_METRIC_LABELS_VI[key]
  const chgMatch = /^(.+?)_change_(1m|3m|1y)_pct(_bps)?$/i.exec(key)
  if (chgMatch) {
    const baseLabel = CALC_METRIC_LABELS_VI[chgMatch[1]] || chgMatch[1].replace(/_/g, " ")
    const horizon = chgMatch[2] === "1m" ? "1T" : chgMatch[2] === "3m" ? "3T" : "1N"
    return `${baseLabel} (biến động ${horizon}${chgMatch[3] ? ", bps" : ""})`
  }
  return metricKey.replace(/_/g, " ").trim()
}

export function formatCalcInputLabel(rawName: string): string {
  let name = rawName.trim()
  let roleSuffix = ""
  const roleMatch = ROLE_PREFIX_RE.exec(name)
  if (roleMatch) {
    const role = roleMatch[1].toLowerCase()
    name = roleMatch[2]
    if (role === "prev") roleSuffix = " (kỳ trước)"
    else if (role === "cur") roleSuffix = " (kỳ này)"
  }
  const atIdx = name.indexOf("@")
  if (atIdx > 0) {
    const metric = name.slice(0, atIdx)
    const period = name.slice(atIdx + 1)
    return `${formatCalcMetricName(metric)} · ${period}${roleSuffix}`
  }
  return `${formatCalcMetricName(name)}${roleSuffix}`
}

export function formatCalcInputValue(
  value: number | string | null | undefined,
  options?: { unit?: string; name?: string; scaleVndToBillion?: boolean },
): { display: string; fullTitle?: string } {
  if (value === null || value === undefined || value === "") return { display: "—" }
  if (typeof value !== "number") return { display: String(value) }
  if (!Number.isFinite(value)) return { display: "—" }

  const unit = String(options?.unit || "").trim()
  const unitLow = unit.toLowerCase()
  const nameLow = String(options?.name || "").toLowerCase()
  const absVal = Math.abs(value)

  if (unitLow === "bps" || nameLow.endsWith("_bps")) {
    return { display: `${Math.round(value).toLocaleString("vi-VN")} bps` }
  }
  if (unitLow === "%" || unitLow === "pct") {
    return {
      display: `${value.toLocaleString("vi-VN", { maximumFractionDigits: 2 })}%`,
    }
  }
  if (unit === "RATIO") {
    return {
      display: `${(value * 100).toLocaleString("vi-VN", { maximumFractionDigits: 2 })}%`,
    }
  }
  if (unitLow === "x" || unitLow === "multiple") {
    return {
      display: `${value.toLocaleString("vi-VN", { maximumFractionDigits: 2 })}x`,
    }
  }
  if (unit === "DAYS") {
    return { display: `${Math.round(value).toLocaleString("vi-VN")} ngày` }
  }
  if (unit === "SHARES" || nameLow.includes("shares")) {
    return { display: `${Math.round(value).toLocaleString("vi-VN")} cp` }
  }
  if (unit === "VND_PER_SHARE") {
    return { display: `${Math.round(value).toLocaleString("vi-VN")} đ/cp` }
  }
  if (nameLow.endsWith("_bn")) {
    return { display: `${value.toLocaleString("vi-VN", { maximumFractionDigits: 1 })} tỷ` }
  }
  if (nameLow === "gold_price_vnd") {
    return { display: `${value.toLocaleString("vi-VN", { maximumFractionDigits: 2 })} tr/lượng` }
  }

  const isMonetaryVnd =
    options?.scaleVndToBillion ||
    unit === "VND" ||
    (!unit && absVal >= 1e9)
  if (isMonetaryVnd && (absVal >= 1e9 || (options?.scaleVndToBillion && value === 0))) {
    if (value === 0) return { display: "0", fullTitle: "0 VND" }
    const bn = value / 1e9
    const fmtBn = bn.toLocaleString("vi-VN", { maximumFractionDigits: 1 })
    const fullTitle = `${Math.round(value).toLocaleString("vi-VN")} VND`
    return {
      display: options?.scaleVndToBillion ? fmtBn : `${fmtBn} tỷ`,
      fullTitle,
    }
  }

  if (unit === "VND" && (nameLow.includes("price") || nameLow.includes("dividend") || nameLow.includes("usd_vnd"))) {
    return { display: `${Math.round(value).toLocaleString("vi-VN")} VND` }
  }

  return {
    display: value.toLocaleString("vi-VN", { maximumFractionDigits: 2 }),
  }
}

export interface PivotedFactSheetMatrix {
  periods: string[]
  unitLabel: string | null
  scaleVndToBillion: boolean
  rows: Array<{
    metricKey: string
    label: string
    cells: Record<string, { display: string; fullTitle?: string }>
  }>
}

export function pivotFactSheetInputs(
  inputs: Array<CalculatorTraceInputRecord & { name: string }>,
  formula?: string,
): PivotedFactSheetMatrix | null {
  if (!Array.isArray(inputs) || inputs.length === 0) return null
  const parsed: Array<{
    metricKey: string
    period: string
    value: number | string
    unit?: string
  }> = []

  for (const inp of inputs) {
    const m = FACT_SHEET_KEY_RE.exec(inp.name.trim())
    if (!m) continue
    parsed.push({
      metricKey: m[1].toLowerCase(),
      period: m[2].toUpperCase(),
      value: inp.value,
      unit: inp.unit,
    })
  }

  const isExplicitFactSheet =
    formula === "fact_sheet" ||
    formula === "fact_sheet_slice" ||
    formula === "quarterly_derived_series" ||
    formula === "quarterly_bank_derived_series"
  if (!isExplicitFactSheet && (parsed.length < 4 || parsed.length / inputs.length < 0.8)) {
    return null
  }
  if (parsed.length === 0) return null

  const periodSet = new Set<string>()
  const metricSet = new Set<string>()
  let vndCount = 0
  let largeNumCount = 0
  for (const p of parsed) {
    periodSet.add(p.period)
    metricSet.add(p.metricKey)
    if (p.unit === "VND") vndCount += 1
    if (typeof p.value === "number" && Math.abs(p.value) >= 1e9) largeNumCount += 1
  }

  const periods = sortPeriodLabels(Array.from(periodSet))
  const scaleVndToBillion = vndCount > 0 || largeNumCount >= Math.max(2, Math.floor(parsed.length * 0.4))
  const unitLabel = scaleVndToBillion ? "Đơn vị: tỷ đồng" : null

  const orderIndex = new Map(CALC_METRIC_ORDER.map((k, i) => [k, i]))
  const metrics = Array.from(metricSet).sort((a, b) => {
    const ia = orderIndex.get(a) ?? 999
    const ib = orderIndex.get(b) ?? 999
    return ia !== ib ? ia - ib : a.localeCompare(b)
  })

  const cellMap = new Map<string, Record<string, { display: string; fullTitle?: string }>>()
  for (const p of parsed) {
    let rowCells = cellMap.get(p.metricKey)
    if (!rowCells) {
      rowCells = {}
      cellMap.set(p.metricKey, rowCells)
    }
    rowCells[p.period] = formatCalcInputValue(p.value, {
      unit: p.unit,
      name: p.metricKey,
      scaleVndToBillion,
    })
  }

  return {
    periods,
    unitLabel,
    scaleVndToBillion,
    rows: metrics.map((metricKey) => ({
      metricKey,
      label: formatCalcMetricName(metricKey),
      cells: cellMap.get(metricKey) ?? {},
    })),
  }
}

export function splitCalcSummaryItems(formatted?: string): string[] {
  const raw = (formatted || "").trim()
  if (!raw || raw.length <= 36) return []
  const parts = raw
    .split(/\s*(?:\||;)\s*/)
    .map((s) => s.trim())
    .filter(Boolean)
  return parts.length >= 2 || raw.length > 64 ? parts : []
}
