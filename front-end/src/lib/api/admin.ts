import { API_BASE } from "./client"

export type AdminRole =
  | "AUDITOR_RO"
  | "SUPPORT_MOD"
  | "RESEARCH_CURATOR"
  | "QUANT_OPS"
  | "SUPER_ADMIN"

export interface AdminSessionInfo {
  userId: string
  emailMask: string
  displayName: string | null
  role: AdminRole
  mfaMethod: "WEBAUTHN" | "TOTP"
  permissions: string[]
  csrfToken: string
  expiresAtMs: number
  idleTimeoutSeconds?: number
}

export interface AdminCredentialSummary {
  id: string
  type: "WEBAUTHN" | "TOTP"
  label: string
  lastUsedAt: string | null
  createdAt: string
}

export interface AdminApiError {
  code: string
  message: string
  status: number
  actionType?: string
  payloadSha256?: string
}

export interface LoginChallengeResponse {
  challengeId: string
  webauthnChallenge: string
  rpId: string
  availableMethods: Array<"WEBAUTHN" | "TOTP">
  allowCredentials: Array<{ id: string; type: "public-key"; transports?: string[] }>
  expiresInSeconds: number
}

export interface ExecutiveOverviewResponse {
  timestamp: string
  takeaway: string
  kpis: {
    bffP95Ms: number
    bffP50Ms: number
    bffP99Ms: number
    pgLatencyMs: number
    pgBufferHitPct?: number
    pgDbSizeGb?: number
    pgTotalRows?: number
    pgActiveBackends?: number
    redisUtilizationPct: number
    redisUsedMb: number
    redisMaxMb: number
    redisConnected: boolean
    todayAiCostUsd: number
    dailyAiBudgetUsd: number
    cacheHitRatioPct: number
    latestLedgerBlockId: number
    latestLedgerHash: string
    quantAuditBlocks?: number
    totalUsers?: number
    totalOrders?: number
    openPositions?: number
    pendingApprovals: number
    pendingOutbox: number
    socketConnections: number
  }
  pgInternals?: {
    activeBackends: number
    commits: number
    rollbacks: number
    commitSuccessPct: number
    bufferCacheHitPct: number
    dbSizeBytes: number
    dbSizeGb: number
    totalTrackedRows: number
    topTables: Array<{
      tableName: string
      sizeBytes: number
      sizeMb: number
      liveRows: number
    }>
  }
  bctcPipeline?: {
    totalRecords: number
    ocrCompleted: number
    sagActive: number
    ocrCoveragePct: number
  }
  platformPulseSeries?: Array<{
    date: string
    ordersCount: number
    grossOrderVnd: number
    aiWorkloadsCount: number
  }>
  recentAuditEvents?: Array<{
    id: number
    createdAt: string
    actorEmailMask: string
    actorRole: string
    action: string
    tier: string
    currentHash: string
  }>
  latencySeries: Array<{
    hour: string
    timestampMs: number
    p50: number
    p95: number
    p99: number
    requests: number
    errors5xx: number
    rateLimited429?: number
  }>
  rateLimit?: {
    mode: "enforce" | "shadow"
    algorithm: string
    backend: "redis" | "local"
    totalBlocked429: number
    totalShadowBlocked: number
    byPolicy: Array<{
      policy: string
      blocked: number
      shadowBlocked: number
      concurrencyBlocked: number
      lastEventAt: string | null
    }>
    recentEvents: Array<{
      timestamp: string
      policy: string
      keyPreview: string
      shadowOnly: boolean
      backend: "redis" | "local"
      reason: "GCRA" | "CONCURRENCY" | "SOCKET"
    }>
  }
  services: Array<{
    name: string
    zone: string
    latencyMs: number | null
    detail: string
    status: "good" | "warn" | "crit" | "degraded"
  }>
  aiEngineHealth: Record<string, unknown> | null
  featureFlags: RuntimeFeatureFlags
}

export interface RuntimeFeatureFlags {
  maintenanceBanner: string | null
  researchChatThinkingEnabled: boolean
  researchMaxConcurrency: number
  finopsDailyBudgetUsd: number
  newRegistrationsEnabled: boolean
  updatedAt: string
  updatedBy: string
}

export interface ApprovalRequestItem {
  id: string
  actionType: string
  targetResource: string
  reason: string
  payloadBefore: Record<string, unknown> | null
  payloadAfter: Record<string, unknown>
  payloadSha256: string
  status: string
  makerId: string
  makerEmailMask: string
  makerRole: string
  checkerEmailMask: string | null
  checkerReason: string | null
  expiresAt: string
  resolvedAt: string | null
  createdAt: string
}

export interface QuantSnapshotResponse {
  daemons: {
    dailyPipeline: Record<string, unknown> | null
    dailyEtl: Record<string, unknown> | null
    eodLearning: Record<string, unknown> | null
    jobs: Array<Record<string, unknown>>
  }
  fundAccount: {
    accountId: string
    cashBalance: number
    totalNav: number
    peakNav: number
    drawdownTier: string
    updatedAt: string | null
  } | null
  latestRisk: {
    date: string
    es975: number
    garchCashTarget: number
    drawdownTier: string
    maxDrawdownFromPeak: number
    cdcActive: boolean
  } | null
  riskLimits: Array<{
    limitType: string
    maxSingleStockPct: number
    maxSectorPct: number
    hardStopLossPct: number
    updatedAt: string | null
  }>
  governanceRules: Array<{
    ruleId: string
    ruleName: string
    ruleCategory: string
    isActive: boolean
    parameters: unknown
  }>
  factorIc: Array<{
    date: string
    factorName: string
    rolling20dIc: number
    rolling60dIc: number
    cdcDecayFlag: boolean
  }>
  violations: Array<{
    reportId: string
    timestamp: string | null
    ticker: string | null
    issuingAgent: string
    violatedRule: string
    riskLevel: string
    reason: string
    resolutionStatus: string | null
  }>
  cioResolutions?: Array<{
    resolutionId: string
    ticker: string | null
    finalResolution: string
    debateSummary: string
    decisionHash: string | null
    governanceCosign: boolean
    createdAt: string | null
  }>
  stopLosses?: Array<{
    eventId: string
    ticker: string
    triggeredPrice: number
    lossPctNav: number
    triggeredAt: string | null
  }>
  slippage?: Array<{
    id: number
    ticker: string
    date: string
    bucket: string
    actualBps: number
    expectedBps: number
    mode: string
  }>
  approvals: ApprovalRequestItem[]
  deep?: {
    multiAgentAccountId: string
    agentAuditBlocksCount: number
    agents: Array<{
      key: string
      code: string
      name: string
      layer: "SURVEILLANCE" | "ALPHA_RESEARCH" | "CIO_ALLOCATION" | "EXECUTION_GOV"
      table: string
      hasTicker: boolean
      mission: string
      totalRuns: number
      latestAt: string | null
    }>
    latestRegime: {
      date: string
      currentRegime: string
      vixVnAnalog: number | null
      breadthAboveMa50Pct: number | null
      hmmPosteriors: unknown
    } | null
    anomalies: Array<{
      id: number
      date: string
      anomalyType: string
      severity: string
      description: string
    }>
    fundAccounts: Array<{
      accountId: string
      isPrimaryMultiAgent: boolean
      cashBalance: number
      totalNav: number
      peakNav: number
      drawdownPct: number
      drawdownTier: string
      updatedAt: string | null
    }>
    navHistory: Array<{
      date: string
      totalNav: number
      cashBalance: number
    }>
    theses: Array<{
      thesisId: string
      ticker: string
      status: string
      catalystType: string | null
      catalystDescription: string | null
      timelineMonths: number | null
      entryPrice: number | null
      targetPrice: number | null
      confirmingSignals: unknown
      invalidationConditions: unknown
      preMortemScenarios: unknown
      createdAt: string | null
      counterVerdict: {
        ctsScore: number
        verdict: string
        ruleOfThreePassed: boolean
        holes: unknown
        executionConstraints: unknown
        rationale: string | null
        evaluatedAt: string | null
      } | null
    }>
    cioDirectives: Array<{
      directiveId: string
      policyVersion: string
      status: string
      macroRegime: string
      riskAppetite: string
      strategicCashTargetPct: number
      sectorTilt: unknown
      rationale: string
      effectiveFrom: string
      decisionHash: string | null
    }>
    recentDecisions: Array<{
      decisionId: string
      date: string
      ticker: string
      action: string
      targetShares: number
      allocatedWeightPct: number
      rationale: string
    }>
    campaigns: Array<{
      campaignId: string
      ticker: string
      direction: string
      finalTargetWeight: number
      currentWeight: number
      targetShares: number
      accumulatedShares: number
      status: string
      updatedAt: string | null
    }>
    rlWeights: Array<{
      regime: string
      f1Value: number
      f2Quality: number
      f3Momentum: number
      f4Earnings: number
      f5Flow: number
      f6Technical: number
      learningEpoch: number
    }>
    kellyMatrix: Array<{
      regime: string
      convictionTier: string
      winRateP: number
      payoffRatioB: number
      sampleCount: number
    }>
    jobStates: Array<{
      jobName: string
      status: string
      startedAt: string | null
      completedAt: string | null
      error: string | null
      metadata: unknown
    }>
    universeSummary: {
      total: number
      group_a: number
      group_b: number
      group_c: number
      halted_or_restricted: number
      beneish_pass: number
      beneish_warn_fail: number
    }
  } | null
}

export interface SagSnapshotResponse {
  targetPilotSessions: number
  evaluatedSessions: number
  eligibleTurns: number
  gates: Array<{
    id: string
    label: string
    valuePct: number | null
    targetPct: number
    comparator: string
    status: "PASS" | "FAIL" | "UNMEASURED"
  }>
  pilotSlots: Array<{
    slot: number
    sessionId: string | null
    status: "PASS" | "WARN" | "FAIL" | "PENDING"
  }>
  triageQueue: Array<{
    messageId: string
    sessionId: string
    sessionTitle: string | null
    userEmailMask: string
    createdAt: string
    ticker: string | null
    answerPreview: string
    flags: string[]
    humanVerdict: string | null
    citationCount: number
  }>
  bctcMatrix: Array<{
    ticker: string
    periods: Array<{
      period: string
      scope: string
      ocrStatus: string
      r2MdUploaded: boolean
      activeForSag: boolean
      auditOpinion: string | null
    }>
  }>
  outbox: {
    pendingCount: number
    stuckRetryCount: number
    items: Array<{
      id: string
      sessionId: string
      reason: string
      attempts: number
      lastError: string | null
      createdAt: string
    }>
  }
}

export interface FinOpsSummaryResponse {
  windowDays: number
  dailyBudgetUsd: number
  todayCostUsd: number
  budgetUtilizationPct: number
  totalCostUsd: number
  totalPromptTokens: number
  totalCachedTokens: number
  totalCompletionTokens: number
  totalReasoningTokens: number
  totalOcrPages: number
  cacheHitRatioPct: number
  totalCalls: number
  modelBreakdown: Array<{
    model: string
    costUsd: number
    sharePct: number
    tokens: number
    calls: number
  }>
  dailySeries: Array<{
    date: string
    costUsd: number
    tokens: number
    cachedTokens: number
  }>
  topConsumers: Array<{
    userId: string
    emailMask: string
    role: string
    tokens: number
    costUsd: number
    quota: number
  }>
}

export interface DeepTokenAnalyticsResponse {
  filters: {
    startDate: string
    endDate: string
    selectedDate: string | null
    userId: string
    source: "ALL" | "EXACT_ONLY" | "RESEARCH_CHAT" | "QUANT_AGENTS" | "MINERU_OCR"
    todayIct: string
  }
  kpis: {
    dailyBudgetUsd: number
    todayCostUsd: number
    budgetUtilizationPct: number
    focusTotalTokens: number
    focusExactTokens: number
    focusPromptTokens: number
    focusCachedTokens: number
    focusCompletionTokens: number
    focusReasoningTokens: number
    focusOcrPages: number
    focusCostUsd: number
    focusCalls: number
    cacheHitRatioPct: number
    activeConsumersCount: number
  }
  calendarDays: Array<{
    date: string
    totalTokens: number
    promptTokens: number
    cachedTokens: number
    completionTokens: number
    reasoningTokens: number
    ocrPages: number
    costUsd: number
    calls: number
    exactCalls: number
    activeUsers: number
  }>
  dailySeries: Array<{
    date: string
    uncachedPromptTokens: number
    cachedTokens: number
    completionTokens: number
    reasoningTokens: number
    totalTokens: number
    costUsd: number
    calls: number
    ocrPages: number
  }>
  hourlyDistribution: Array<{
    hour: number
    label: string
    tokens: number
    calls: number
    costUsd: number
  }>
  tokenHeatmap?: {
    dates: string[]
    dayHourRows: Array<{
      date: string
      hours: number[]
      totalTokens: number
      calls: number
    }>
    userDayRows: Array<{
      userId: string
      displayName: string
      emailMask: string
      totalTokens: number
      dayCells: Array<{
        date: string
        tokens: number
        calls: number
      }>
    }>
  }
  userBreakdown: Array<{
    userId: string
    displayName: string
    emailMask: string
    role: string
    status: string
    accountType: "MULTI_AGENT_FUND" | "SYSTEM_REPLAY" | "INVESTOR"
    quotaTokens: number
    usedTokensToday: number
    quotaUtilizationPct: number
    periodTokens: number
    periodPromptTokens: number
    periodCachedTokens: number
    periodCompletionTokens: number
    periodReasoningTokens: number
    periodOcrPages: number
    periodCostUsd: number
    shareTokensPct: number
    calls: number
    modelsUsed: string[]
    workflowsUsed: string[]
    topTickers: string[]
    lastActiveAt: string | null
  }>
  modelBreakdown: Array<{
    model: string
    provider: string
    tokens: number
    promptTokens: number
    cachedTokens: number
    completionTokens: number
    costUsd: number
    sharePct: number
    tokenSharePct?: number
    calls: number
    avgLatencyMs: number
  }>
  workflowBreakdown: Array<{
    workflow: string
    precision: string
    tokens: number
    costUsd: number
    sharePct: number
    tokenSharePct?: number
    calls: number
  }>
  logs: Array<{
    id: string
    timestampIso: string
    dateIct: string
    hourIct: number
    userId: string
    userDisplayName: string
    userEmailMask: string
    userRole: string
    sourceCategory: "LEDGER" | "RESEARCH_CHAT" | "QUANT_AGENTS" | "MINERU_OCR"
    precision: "EXACT_LEDGER" | "EXACT_TELEMETRY" | "AGENT_PAYLOAD_EST" | "OCR_PIPELINE"
    workflow: string
    model: string
    provider: string
    ticker: string | null
    promptTokens: number
    cachedTokens: number
    completionTokens: number
    reasoningTokens: number
    totalTokens: number
    ocrPages: number
    latencyMs: number
    costUsd: number
    note: string | null
  }>
}

export interface DeepOrdersAnalyticsResponse {
  filters: {
    userId: string
    defaultBotUserId?: string
    totalSystemUsers?: number
    totalSystemOrders?: number
    startDate: string
    endDate: string
    selectedDate: string | null
    symbol: string
    side: "ALL" | "BUY" | "SELL"
    status: string
    todayIct: string
  }
  kpis: {
    totalOrders: number
    filledOrders: number
    cancelledOrders: number
    openOrders: number
    fillRatePct: number
    grossBuyVnd: number
    grossSellVnd: number
    netFlowVnd: number
    totalVolumeShares: number
    totalBrokerageFeeVnd: number
    totalTransferTaxVnd: number
    avgOrderValueVnd: number
    avgSlippageBps: number
    uniqueTickersCount: number
  }
  usersWithTrading: Array<{
    userId: string
    displayName: string
    emailMask: string
    role: string
    status: string
    accountType: "MULTI_AGENT_FUND" | "SYSTEM_REPLAY" | "INVESTOR"
    cashBalance: number
    winRate: number
    ordersCount: number
    filledCount: number
    cancelledCount: number
    openCount: number
    buyValueVnd: number
    sellValueVnd: number
    feesAndTaxesVnd: number
    uniqueTickersCount: number
    topTickers: string[]
    lastOrderAt: string | null
  }>
  calendarDays: Array<{
    date: string
    orderCount: number
    buyCount: number
    sellCount: number
    grossValueVnd: number
    buyValueVnd: number
    sellValueVnd: number
  }>
  dailyOrderFlow: Array<{
    date: string
    buyValueVnd: number
    sellValueVnd: number
    netFlowVnd: number
    cumulativeNetFlowVnd: number
    buyOrders: number
    sellOrders: number
    filledOrders: number
    cancelledOrders: number
    feesAndTaxesVnd: number
  }>
  topTickers: Array<{
    symbol: string
    orderCount: number
    buyOrders: number
    sellOrders: number
    buyShares: number
    sellShares: number
    buyValueVnd: number
    sellValueVnd: number
    totalValueVnd: number
    avgSlippageBps: number
    feesAndTaxesVnd: number
  }>
  statusBreakdown: Array<{
    status: string
    count: number
    sharePct: number
    valueVnd: number
  }>
  orderTypeBreakdown: Array<{
    orderType: string
    count: number
    sharePct: number
    valueVnd: number
  }>
  sessionBreakdown: Array<{
    sessionLabel: string
    count: number
    buyCount: number
    sellCount: number
    valueVnd: number
  }>
  orderSizeTiers?: Array<{
    tierKey: string
    label: string
    buyCount: number
    sellCount: number
    totalCount: number
    buyValueVnd: number
    sellValueVnd: number
    totalValueVnd: number
    sharePct: number
  }>
  portfolioSnapshot: {
    positions: Array<{
      id: string
      userId: string
      symbol: string
      sector: string
      quantity: number
      avgPrice: number
      refPrice: number
      marketValue: number
      unrealizedPnl: number
      unrealizedPnlPct: number
    }>
    navHistory: Array<{
      date: string
      totalNav: number
      cashBalance: number
    }>
  }
  orders: Array<{
    id: string
    userId: string
    userDisplayName: string
    userEmailMask: string
    userAccountType: "MULTI_AGENT_FUND" | "SYSTEM_REPLAY" | "INVESTOR"
    symbol: string
    side: "BUY" | "SELL"
    orderType: string
    quantity: number
    orderPrice: number | null
    executedPrice: number | null
    targetPrice: number | null
    grossValueVnd: number
    brokerageFeeVnd: number
    transferTaxVnd: number
    cashDeltaVnd: number
    slippageBps: number
    executionMode: string | null
    status: string
    isFilled: boolean
    createdAt: string
    executedAt: string | null
    dateIct: string
    hourIct: number
    sessionLabel: string
    decisionContext: Record<string, unknown> | null
  }>
}

export interface UserActivityAnalytics {
  dateColumns: string[]
  todayIct: string
  activeTodayUsers: number
  activeLast7dUsers: number
  totalSessions35d: number
  totalEstimatedMinutes35d: number
  systemHourlyProfile: number[]
  userRows: Array<{
    userId: string
    displayName: string
    emailMask: string
    role: string
    accountType: "MULTI_AGENT_FUND" | "SYSTEM_REPLAY" | "INVESTOR"
    activeDays35d: number
    totalEvents35d: number
    totalMinutes35d: number
    lastSeenAt: string | null
    hourlyProfile: number[]
    cells: Array<{
      date: string
      events: number
      minutes: number
    }>
  }>
}

export interface AdminUserSummaryKpis {
  totalUsers: number
  activeUsers: number
  suspendedOrLockedUsers: number
  adminCount: number
  totalCashBalanceVnd: number
  totalOrdersCount: number
  totalPositionsCount: number
  activeRefreshTokens: number
  activeTodayUsers?: number
  activeLast7dUsers?: number
  totalSessions35d?: number
  totalEstimatedMinutes35d?: number
}

export interface AdminUserItem {
  id: string
  emailMask: string
  displayName: string | null
  role: string
  status: string
  accountType?: "MULTI_AGENT_FUND" | "SYSTEM_REPLAY" | "INVESTOR"
  aiDailyTokenQuota: number
  usedTokensToday: number
  cashBalance: number
  winRate?: number
  mfaMethods: string[]
  ordersCount: number
  positionsCount: number
  sessionsCount: number
  watchlistsCount?: number
  alertsCount?: number
  postsCount?: number
  activeRefreshTokensCount?: number
  activeDays35d?: number
  estimatedOnlineMinutes35d?: number
  lastSeenAt?: string | null
  lastLoginAt: string | null
  createdAt: string
}

export interface User360DossierResponse {
  profile: {
    id: string
    emailMask: string
    displayName: string | null
    role: string
    status: string
    isMultiAgentFund: boolean
    cashBalance: number
    positionsMarketValue: number
    estimatedTotalEquity: number
    winRate: number
    aiDailyTokenQuota: number
    usedTokensToday: number
    lifetimeAiCalls: number
    lifetimeAiCostUsd: number
    createdAt: string
    lastLoginAt: string | null
  }
  portfolioAccount: {
    accountId: string
    cashBalance: number
    totalNav: number
    peakNav: number
    drawdownTier: string
    updatedAt: string | null
  } | null
  navHistory: Array<{ date: string; totalNav: number; cashBalance: number }>
  positions: Array<{
    id: string
    symbol: string
    stockName: string
    sector: string | null
    quantity: number
    avgPrice: number
    refPrice: number
    peakPrice: number
    marketValue: number
    unrealizedPnl: number
    unrealizedPnlPct: number
    openedAt: string
  }>
  orders: Array<{
    id: string
    symbol: string
    side: string
    orderType: string
    price: number | null
    quantity: number
    status: string
    createdAt: string
  }>
  watchlists: Array<{ id: string; name: string; symbols: string[]; createdAt: string }>
  alerts: Array<{
    id: string
    symbol: string
    condition: string
    targetValue: number
    isActive: boolean
    triggeredAt: string | null
    createdAt: string
  }>
  sessions: {
    totalActiveRefreshTokens: number
    items: Array<{ id: string; tokenIdPrefix: string; createdAt: string; expiresAt: string }>
  }
  mfaCredentials: Array<{
    id: string
    credentialType: string
    label: string
    signCount: number
    isActive: boolean
    lastUsedAt: string | null
    createdAt: string
  }>
  chatSessions: Array<{
    id: string
    title: string
    messagesCount: number
    lastMessagePreview: string | null
    createdAt: string
  }>
  aiUsage: Array<{
    id: string
    workflow: string
    model: string
    ticker: string | null
    promptTokens: number
    cachedTokens: number
    completionTokens: number
    estimatedCostUsd: number
    latencyMs: number
    createdAt: string
  }>
  community: {
    posts: Array<{
      id: string
      content: string
      taggedSymbols: string[]
      likesCount: number
      commentsCount: number
      createdAt: string
    }>
    comments: Array<{ id: string; postId: string; content: string; createdAt: string }>
  }
  auditHistory: Array<{
    id: number
    createdAt: string
    actorEmailMask: string
    actorRole: string
    action: string
    tier: string
    diffSummary: Record<string, unknown> | null
    currentHash: string
  }>
}

export interface UniverseStockItem {
  symbol: string
  name: string
  exchange: string
  sector: string
  marketCap: number | null
  refPrice: number | null
  universeGroup: string
  tradingStatus: string
  beneishStatus: string
  beneishScore: number | null
  auditOpinion: string
  updatedAt: string
}

export interface AuditBlockItem {
  id: number
  createdAt: string
  actorId: string | null
  actorEmailMask: string
  actorRole: string
  action: string
  tier: string
  targetType: string
  targetId: string | null
  stepUpVerified: boolean
  approvalId: string | null
  diffSummary: Record<string, unknown> | null
  previousHash: string
  currentHash: string
}

export interface SecurityLedgerResponse {
  items: AuditBlockItem[]
  nextCursor: { createdAt: string; id: number } | null
  activeSessions: Array<{
    sessionId: string
    userId: string
    emailMask: string
    role: AdminRole
    mfaMethod: string
    lastActiveAtMs: number
    expiresAtMs: number
  }>
  sessionStoreMode: "redis" | "memory_degraded"
}

// Ephemeral in-memory CSRF token ONLY — Zero localStorage usage for Admin Security
let memoryCsrfToken: string | null = null

export function setAdminCsrfToken(token: string | null) {
  memoryCsrfToken = token
}

async function adminFetch<T>(
  path: string,
  init: RequestInit & { stepUpToken?: string } = {},
): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase()
  const headers = new Headers(init.headers ?? {})
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json")
  }
  if (memoryCsrfToken && method !== "GET" && method !== "HEAD") {
    headers.set("X-Admin-CSRF", memoryCsrfToken)
  }
  if (init.stepUpToken) {
    headers.set("X-Admin-StepUp-Token", init.stepUpToken)
  }

  const res = await fetch(`${API_BASE}/admin${path}`, {
    ...init,
    method,
    headers,
    credentials: "include",
    cache: "no-store",
  })

  if (res.status === 204) {
    return undefined as T
  }

  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) {
    const err: AdminApiError = {
      code: String(payload.code ?? `HTTP_${res.status}`),
      message: String(payload.error ?? payload.message ?? "Yêu cầu quản trị thất bại."),
      status: res.status,
      actionType: typeof payload.actionType === "string" ? payload.actionType : undefined,
      payloadSha256: typeof payload.payloadSha256 === "string" ? payload.payloadSha256 : undefined,
    }
    throw err
  }
  return payload as T
}

// ── Browser WebAuthn Base64URL Helpers ─────────────────────────────────────

export function bufferToBase64Url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  let binary = ""
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

export function base64UrlToUint8Array(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4)
  const b64 = (base64url + pad).replace(/-/g, "+").replace(/_/g, "/")
  const raw = atob(b64)
  const buf = new ArrayBuffer(raw.length)
  const out = new Uint8Array(buf)
  for (let i = 0; i < raw.length; i++) {
    out[i] = raw.charCodeAt(i)
  }
  return out
}

export async function signBrowserWebAuthnAssertion(params: {
  webauthnChallenge: string
  rpId: string
  allowCredentials: Array<{ id: string; type: "public-key"; transports?: string[] }>
}): Promise<{
  credentialId: string
  clientDataJSON: string
  authenticatorData: string
  signature: string
}> {
  if (typeof window === "undefined" || !window.PublicKeyCredential) {
    throw new Error("Trình duyệt hiện tại không hỗ trợ khóa bảo mật WebAuthn / Passkey.")
  }

  const cred = (await navigator.credentials.get({
    publicKey: {
      challenge: base64UrlToUint8Array(params.webauthnChallenge),
      rpId: params.rpId,
      userVerification: "preferred",
      timeout: 60_000,
      allowCredentials: params.allowCredentials.map((c) => ({
        id: base64UrlToUint8Array(c.id),
        type: "public-key",
        transports: c.transports as AuthenticatorTransport[] | undefined,
      })),
    },
  })) as PublicKeyCredential | null

  if (!cred) {
    throw new Error("Đã hủy xác thực khóa bảo mật WebAuthn.")
  }

  const assertion = cred.response as AuthenticatorAssertionResponse
  return {
    credentialId: bufferToBase64Url(cred.rawId),
    clientDataJSON: bufferToBase64Url(assertion.clientDataJSON),
    authenticatorData: bufferToBase64Url(assertion.authenticatorData),
    signature: bufferToBase64Url(assertion.signature),
  }
}

export async function createBrowserWebAuthnPasskey(params: {
  webauthnChallenge: string
  rpId: string
  rpName: string
  user: { id: string; name: string; displayName: string }
}): Promise<{
  credentialId: string
  publicKeySpki: string
  coseAlgorithm: -7 | -8 | -257
  transports: string[]
}> {
  if (typeof window === "undefined" || !window.PublicKeyCredential) {
    throw new Error("Trình duyệt hiện tại không hỗ trợ tạo Passkey WebAuthn.")
  }

  const created = (await navigator.credentials.create({
    publicKey: {
      challenge: base64UrlToUint8Array(params.webauthnChallenge),
      rp: { id: params.rpId, name: params.rpName },
      user: {
        id: base64UrlToUint8Array(params.user.id),
        name: params.user.name,
        displayName: params.user.displayName,
      },
      pubKeyCredParams: [
        { type: "public-key", alg: -7 },
        { type: "public-key", alg: -8 },
        { type: "public-key", alg: -257 },
      ],
      authenticatorSelection: {
        userVerification: "preferred",
        residentKey: "preferred",
      },
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null

  if (!created) {
    throw new Error("Đã hủy đăng ký khóa bảo mật.")
  }

  const att = created.response as AuthenticatorAttestationResponse & {
    getPublicKey?: () => ArrayBuffer | null
    getPublicKeyAlgorithm?: () => number
    getTransports?: () => string[]
  }
  const spki = att.getPublicKey?.()
  const alg = att.getPublicKeyAlgorithm?.() ?? -7
  if (!spki || (alg !== -7 && alg !== -8 && alg !== -257)) {
    throw new Error("Trình duyệt không xuất được khóa công khai SPKI chuẩn WebAuthn Level 3.")
  }

  return {
    credentialId: bufferToBase64Url(created.rawId),
    publicKeySpki: bufferToBase64Url(spki),
    coseAlgorithm: alg,
    transports: att.getTransports?.() ?? [],
  }
}

// ── Typed Sovereign Admin API Client ───────────────────────────────────────

export const adminApi = {
  challengeLogin: (email: string, password: string) =>
    adminFetch<LoginChallengeResponse>("/auth/challenge", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  verifyTotpLogin: async (challengeId: string, code: string) => {
    const data = await adminFetch<{ session: AdminSessionInfo }>("/auth/verify-totp", {
      method: "POST",
      body: JSON.stringify({ challengeId, code }),
    })
    setAdminCsrfToken(data.session.csrfToken)
    return data.session
  },

  verifyWebAuthnLogin: async (payload: {
    challengeId: string
    credentialId: string
    clientDataJSON: string
    authenticatorData: string
    signature: string
  }) => {
    const data = await adminFetch<{ session: AdminSessionInfo }>("/auth/verify-webauthn", {
      method: "POST",
      body: JSON.stringify(payload),
    })
    setAdminCsrfToken(data.session.csrfToken)
    return data.session
  },

  getSession: async () => {
    const data = await adminFetch<{
      session: AdminSessionInfo
      credentials: AdminCredentialSummary[]
    }>("/auth/session")
    setAdminCsrfToken(data.session.csrfToken)
    return data
  },

  logout: async () => {
    await adminFetch<void>("/auth/logout", { method: "POST" })
    setAdminCsrfToken(null)
  },

  enrollWebAuthnChallenge: () =>
    adminFetch<{
      challengeId: string
      webauthnChallenge: string
      rpId: string
      rpName: string
      user: { id: string; name: string; displayName: string }
    }>("/auth/mfa/webauthn-enroll-challenge", { method: "POST" }),

  registerWebAuthnPasskey: (body: {
    challengeId: string
    label: string
    credentialId: string
    publicKeySpki: string
    coseAlgorithm: -7 | -8 | -257
    transports?: string[]
  }) =>
    adminFetch<{ id: string; label: string; type: string }>("/auth/mfa/webauthn-register", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  generateTotpSetup: () =>
    adminFetch<{ secretBase32: string; otpauthUri: string }>("/auth/mfa/totp-generate", {
      method: "POST",
    }),

  activateTotpSetup: (secretBase32: string, code: string, label?: string) =>
    adminFetch<{ id: string; label: string; type: string }>("/auth/mfa/totp-activate", {
      method: "POST",
      body: JSON.stringify({ secretBase32, code, label }),
    }),

  requestStepUpChallenge: (actionType: string, payload: unknown) =>
    adminFetch<{
      challengeId: string
      webauthnChallenge: string
      rpId: string
      actionType: string
      payloadSha256: string
      availableMethods: Array<"WEBAUTHN" | "TOTP">
      allowCredentials: Array<{ id: string; type: "public-key"; transports?: string[] }>
    }>("/auth/step-up/challenge", {
      method: "POST",
      body: JSON.stringify({ actionType, payload }),
    }),

  verifyStepUp: (body: {
    challengeId: string
    method: "TOTP" | "WEBAUTHN"
    code?: string
    credentialId?: string
    clientDataJSON?: string
    authenticatorData?: string
    signature?: string
  }) =>
    adminFetch<{ stepUpToken: string; expiresAtMs: number }>("/auth/step-up/verify", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  getOverview: () => adminFetch<ExecutiveOverviewResponse>("/overview"),
  getQuant: () => adminFetch<QuantSnapshotResponse>("/quant"),

  triggerQuantDryRun: (daemon: "daily-pipeline" | "daily-etl" | "eod-pipeline" | "backfill", targetDate?: string) =>
    adminFetch<Record<string, unknown>>("/quant/trigger-dry-run", {
      method: "POST",
      body: JSON.stringify({ daemon, ...(targetDate ? { targetDate } : {}) }),
    }),

  triggerQuantLive: (
    body: { daemon: "daily-pipeline" | "daily-etl" | "eod-pipeline" | "backfill"; targetDate?: string; force?: boolean },
    stepUpToken: string,
  ) =>
    adminFetch<Record<string, unknown>>("/quant/trigger", {
      method: "POST",
      body: JSON.stringify(body),
      stepUpToken,
    }),

  proposeApproval: (body: {
    actionType: "RISK_LIMIT_UPDATE" | "GOVERNANCE_RULE_UPDATE" | "STOCK_STATUS_UPDATE" | "FINOPS_BUDGET_UPDATE"
    targetResource: string
    reason: string
    payloadAfter: Record<string, unknown>
  }) =>
    adminFetch<ApprovalRequestItem>("/approvals", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  resolveApproval: (
    requestId: string,
    body: { decision: "APPROVE" | "REJECT"; checkerReason: string },
    stepUpToken: string,
  ) =>
    adminFetch<ApprovalRequestItem>(`/approvals/${encodeURIComponent(requestId)}/resolve`, {
      method: "POST",
      body: JSON.stringify(body),
      stepUpToken,
    }),

  getSag: () => adminFetch<SagSnapshotResponse>("/sag"),

  submitSagTriage: (body: {
    messageId: string
    verdict: "PASS" | "NEEDS_FIX" | "FAIL"
    citationOk: boolean
    tableCalcOk: boolean
    graphContextOk: boolean
    hallucinationFlag: boolean
    notes?: string
  }) =>
    adminFetch<Record<string, unknown>>("/sag/triage-feedback", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  drainSagOutbox: (limit: number, stepUpToken: string) =>
    adminFetch<{ processed: number; sent: number; failed: number; adminLedgerBlockId: number }>(
      "/sag/outbox-drain",
      {
        method: "POST",
        body: JSON.stringify({ limit }),
        stepUpToken,
      },
    ),

  getFinOps: (days = 7) => adminFetch<FinOpsSummaryResponse>(`/finops?days=${days}`),

  getTokenAnalytics: (params?: {
    startDate?: string
    endDate?: string
    selectedDate?: string | null
    userId?: string
    source?: "ALL" | "EXACT_ONLY" | "RESEARCH_CHAT" | "QUANT_AGENTS" | "MINERU_OCR"
    search?: string
  }) => {
    const qs = new URLSearchParams()
    if (params?.startDate) qs.set("startDate", params.startDate)
    if (params?.endDate) qs.set("endDate", params.endDate)
    if (params?.selectedDate) qs.set("selectedDate", params.selectedDate)
    if (params?.userId && params.userId !== "ALL") qs.set("userId", params.userId)
    if (params?.source) qs.set("source", params.source)
    if (params?.search?.trim()) qs.set("search", params.search.trim())
    const suffix = qs.toString() ? `?${qs.toString()}` : ""
    return adminFetch<DeepTokenAnalyticsResponse>(`/tokens/analytics${suffix}`)
  },

  searchOrderAccounts: (params?: {
    search?: string
    kind?: "ALL" | "WITH_ORDERS" | "INVESTOR" | "SYSTEM"
    limit?: number
  }) => {
    const qs = new URLSearchParams()
    if (params?.search?.trim()) qs.set("search", params.search.trim())
    if (params?.kind && params.kind !== "ALL") qs.set("kind", params.kind)
    if (params?.limit) qs.set("limit", String(params.limit))
    const suffix = qs.toString() ? `?${qs.toString()}` : ""
    return adminFetch<{
      items: Array<{
        userId: string
        displayName: string
        emailMask: string
        role: string
        status: string
        accountType: "MULTI_AGENT_FUND" | "SYSTEM_REPLAY" | "INVESTOR"
        cashBalance: number
        winRate: number
        ordersCount: number
        positionsCount: number
      }>
    }>(`/orders/accounts${suffix}`)
  },

  getOrdersAnalytics: (params?: {
    userId?: string
    accountSearch?: string
    startDate?: string
    endDate?: string
    selectedDate?: string | null
    symbol?: string
    side?: "ALL" | "BUY" | "SELL"
    status?: string
  }) => {
    const qs = new URLSearchParams()
    if (params?.userId) qs.set("userId", params.userId)
    if (params?.accountSearch?.trim()) qs.set("accountSearch", params.accountSearch.trim())
    if (params?.startDate) qs.set("startDate", params.startDate)
    if (params?.endDate) qs.set("endDate", params.endDate)
    if (params?.selectedDate) qs.set("selectedDate", params.selectedDate)
    if (params?.symbol?.trim()) qs.set("symbol", params.symbol.trim().toUpperCase())
    if (params?.side && params.side !== "ALL") qs.set("side", params.side)
    if (params?.status && params.status !== "ALL") qs.set("status", params.status)
    const suffix = qs.toString() ? `?${qs.toString()}` : ""
    return adminFetch<DeepOrdersAnalyticsResponse>(`/orders/analytics${suffix}`)
  },

  getAgentLogs: (agentKey: string, limit = 25, ticker?: string) => {
    const qs = new URLSearchParams({ limit: String(limit) })
    if (ticker?.trim()) qs.set("ticker", ticker.trim().toUpperCase())
    return adminFetch<{
      agent: { key: string; code: string; name: string; table: string; mission: string }
      items: Array<Record<string, unknown>>
    }>(`/quant/agent-logs/${encodeURIComponent(agentKey)}?${qs.toString()}`)
  },

  updateGovernanceRuleDirect: (
    ruleId: string,
    body: { isActive?: boolean; parameters?: Record<string, unknown>; reason: string },
    stepUpToken: string,
  ) =>
    adminFetch<Record<string, unknown>>(`/quant/governance-rules/${encodeURIComponent(ruleId)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
      stepUpToken,
    }),

  updateRiskLimitDirect: (
    limitType: string,
    body: { maxSingleStockPct: number; maxSectorPct: number; hardStopLossPct: number; reason: string },
    stepUpToken: string,
  ) =>
    adminFetch<Record<string, unknown>>(`/quant/risk-limits/${encodeURIComponent(limitType)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
      stepUpToken,
    }),

  listUniverseStocks: (params?: {
    search?: string
    universeGroup?: string
    tradingStatus?: string
    beneishStatus?: string
    limit?: number
  }) => {
    const qs = new URLSearchParams()
    if (params?.search) qs.set("search", params.search)
    if (params?.universeGroup) qs.set("universeGroup", params.universeGroup)
    if (params?.tradingStatus) qs.set("tradingStatus", params.tradingStatus)
    if (params?.beneishStatus) qs.set("beneishStatus", params.beneishStatus)
    if (params?.limit) qs.set("limit", String(params.limit))
    const suffix = qs.toString() ? `?${qs.toString()}` : ""
    return adminFetch<{ items: UniverseStockItem[] }>(`/quant/universe${suffix}`)
  },

  updateUniverseStock: (
    symbol: string,
    body: {
      tradingStatus?: "NORMAL" | "RESTRICTED" | "HALTED" | "BLACKLISTED"
      universeGroup?: "A" | "B" | "C"
      reason: string
    },
    stepUpToken: string,
  ) =>
    adminFetch<{ symbol: string; tradingStatus: string; universeGroup: string }>(
      `/quant/universe/${encodeURIComponent(symbol)}`,
      {
        method: "PATCH",
        body: JSON.stringify(body),
        stepUpToken,
      },
    ),

  listUsers: (params?: {
    role?: string
    status?: string
    accountKind?: "all" | "human" | "system_replay"
    search?: string
    cursorCreatedAt?: string
    cursorId?: string
    limit?: number
  }) => {
    const qs = new URLSearchParams()
    if (params?.role) qs.set("role", params.role)
    if (params?.status) qs.set("status", params.status)
    if (params?.accountKind) qs.set("accountKind", params.accountKind)
    if (params?.search) qs.set("search", params.search)
    if (params?.cursorCreatedAt) qs.set("cursorCreatedAt", params.cursorCreatedAt)
    if (params?.cursorId) qs.set("cursorId", params.cursorId)
    if (params?.limit) qs.set("limit", String(params.limit))
    const suffix = qs.toString() ? `?${qs.toString()}` : ""
    return adminFetch<{
      summary?: AdminUserSummaryKpis
      activityAnalytics?: UserActivityAnalytics
      items: AdminUserItem[]
      nextCursor: { createdAt: string; id: string } | null
    }>(`/users${suffix}`)
  },

  createUser: (
    body: {
      email: string
      displayName: string
      password: string
      role: string
      status: "ACTIVE" | "SUSPENDED" | "LOCKED"
      cashBalance: number
      aiDailyTokenQuota: number
      enrollInitialTotp?: boolean
      reason: string
    },
    stepUpToken: string,
  ) =>
    adminFetch<{
      id: string
      emailMask: string
      displayName: string | null
      role: string
      status: string
      cashBalance: number
      aiDailyTokenQuota: number
      totpSecretBase32: string | null
      otpauthUri: string | null
    }>("/users", {
      method: "POST",
      body: JSON.stringify(body),
      stepUpToken,
    }),

  getUserDetail: (userId: string) =>
    adminFetch<User360DossierResponse>(`/users/${encodeURIComponent(userId)}/detail`),

  unmaskUserPii: (userId: string, reason: string) =>
    adminFetch<{ userId: string; email: string; displayName: string | null; remainingHourlyUnmasks: number }>(
      `/users/${encodeURIComponent(userId)}/unmask-pii`,
      {
        method: "POST",
        body: JSON.stringify({ reason }),
      },
    ),

  updateUser: (
    userId: string,
    body: {
      displayName?: string
      role?: string
      status?: string
      aiDailyTokenQuota?: number
      revokeSessions?: boolean
      reason: string
    },
    stepUpToken: string,
  ) =>
    adminFetch<Record<string, unknown>>(`/users/${encodeURIComponent(userId)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
      stepUpToken,
    }),

  resetUserPassword: (userId: string, body: { newPassword?: string; reason: string }, stepUpToken: string) =>
    adminFetch<{ userId: string; emailMask: string; temporaryPassword: string | null; sessionsRevoked: boolean }>(
      `/users/${encodeURIComponent(userId)}/reset-password`,
      {
        method: "POST",
        body: JSON.stringify(body),
        stepUpToken,
      },
    ),

  adjustUserCash: (
    userId: string,
    body: { mode: "ADD" | "SUBTRACT" | "SET"; amountVnd: number; reason: string },
    stepUpToken: string,
  ) =>
    adminFetch<{ userId: string; beforeCashVnd: number; afterCashVnd: number; deltaVnd: number }>(
      `/users/${encodeURIComponent(userId)}/adjust-cash`,
      {
        method: "POST",
        body: JSON.stringify(body),
        stepUpToken,
      },
    ),

  revokeUserSessions: (userId: string, body: { refreshTokenId?: string; reason: string }) =>
    adminFetch<{ revokedCount: number }>(`/users/${encodeURIComponent(userId)}/revoke-sessions`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  revokeUserMfa: (userId: string, credId: string, reason: string, stepUpToken: string) =>
    adminFetch<{ revoked: boolean; credentialId: string }>(
      `/users/${encodeURIComponent(userId)}/mfa/${encodeURIComponent(credId)}`,
      {
        method: "DELETE",
        body: JSON.stringify({ reason }),
        stepUpToken,
      },
    ),

  deleteUser: (userId: string, reason: string, stepUpToken: string) =>
    adminFetch<{ deleted: boolean; userId: string }>(`/users/${encodeURIComponent(userId)}`, {
      method: "DELETE",
      body: JSON.stringify({ reason }),
      stepUpToken,
    }),

  cancelOrder: (orderId: string, reason: string, stepUpToken: string) =>
    adminFetch<{ cancelled: boolean; orderId: string; symbol: string }>(
      `/orders/${encodeURIComponent(orderId)}/cancel`,
      {
        method: "POST",
        body: JSON.stringify({ reason }),
        stepUpToken,
      },
    ),

  getOmsModeration: () =>
    adminFetch<{
      cashReconciliation: {
        negativeCashAnomaliesCount: number
        anomalies: Array<{ userId: string; emailMask: string; cashBalance: number }>
      }
      recentOrders: Array<{
        id: string
        userEmailMask: string
        symbol: string
        side: string
        orderType: string
        price: number | null
        quantity: number
        status: string
        createdAt: string
      }>
      communityPosts: Array<{
        id: string
        authorMask: string
        authorName: string | null
        content: string
        taggedSymbols: string[]
        likesCount: number
        commentsCount: number
        createdAt: string
      }>
      communityComments: Array<{
        id: string
        postId: string
        authorMask: string
        content: string
        createdAt: string
      }>
    }>("/oms-moderation"),

  removeCommunityContent: (targetType: "post" | "comment", targetId: string, reason: string) =>
    adminFetch<{ deleted: boolean; ledgerBlockId: number }>("/community/remove", {
      method: "POST",
      body: JSON.stringify({ targetType, targetId, reason }),
    }),

  getSecurityLedger: (params?: { cursorCreatedAt?: string; cursorId?: number; action?: string }) => {
    const qs = new URLSearchParams()
    if (params?.cursorCreatedAt) qs.set("cursorCreatedAt", params.cursorCreatedAt)
    if (params?.cursorId !== undefined) qs.set("cursorId", String(params.cursorId))
    if (params?.action) qs.set("action", params.action)
    const suffix = qs.toString() ? `?${qs.toString()}` : ""
    return adminFetch<SecurityLedgerResponse>(`/security/ledger${suffix}`)
  },

  verifyCryptographicChains: () =>
    adminFetch<{
      verifiedAt: string
      adminControlLedger: {
        isValid: boolean
        recordsChecked: number
        headHash: string
        tamperedBlockId: number | null
        error: string | null
      }
      aiEngineQuantLedger: Record<string, unknown>
    }>("/security/verify-chains", { method: "POST" }),

  updateFeatureFlags: (patch: Partial<RuntimeFeatureFlags>) =>
    adminFetch<RuntimeFeatureFlags>("/feature-flags", {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  getTrafficRadar: (params?: {
    days?: number
    filter?: "ALL" | "USER" | "GUEST" | "BOT_PROBE" | "FRICTION"
    country?: string
  }) => {
    const qs = new URLSearchParams()
    if (params?.days) qs.set("days", String(params.days))
    if (params?.filter) qs.set("filter", params.filter)
    if (params?.country && params.country !== "ALL") qs.set("country", params.country)
    const suffix = qs.toString() ? `?${qs.toString()}` : ""
    return adminFetch<TrafficRadarSnapshot>(`/traffic/radar${suffix}`)
  },

  getUserJourney: (userId: string, days = 14) =>
    adminFetch<UserJourneyResponse>(`/traffic/user-journey/${encodeURIComponent(userId)}?days=${days}`),

  getBlockedIps: () =>
    adminFetch<{ activeBans: BlockedIpItem[] }>("/traffic/blocked-ips"),

  blockTrafficIp: (body: {
    ipHash?: string
    rawIp?: string
    ipMasked?: string
    country?: string
    countryName?: string
    durationMinutes: 15 | 60 | 1440 | 10080
    reason: string
  }) =>
    adminFetch<{ blocked: BlockedIpItem; activeBans: BlockedIpItem[] }>("/traffic/block-ip", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  unblockTrafficIp: (ipHash: string) =>
    adminFetch<{ removed: boolean; activeBans: BlockedIpItem[] }>(
      `/traffic/block-ip/${encodeURIComponent(ipHash)}`,
      { method: "DELETE" },
    ),

  getDataQuality: () => adminFetch<AdminDataQualitySnapshot>("/data-quality"),

  getRevenueDashboard: (params?: { days?: number; plan?: string; usdVndRate?: number }) => {
    const qs = new URLSearchParams()
    if (params?.days) qs.set("days", String(params.days))
    if (params?.plan && params.plan !== "ALL") qs.set("plan", params.plan)
    if (params?.usdVndRate) qs.set("usdVndRate", String(params.usdVndRate))
    const suffix = qs.toString() ? `?${qs.toString()}` : ""
    return adminFetch<AdminRevenueDashboardResponse>(`/revenue/dashboard${suffix}`)
  },

  updateBillingPlan: (
    code: string,
    body: {
      displayName?: string
      tagline?: string
      badgeLabel?: string | null
      listPriceVnd?: number
      salePriceVnd?: number | null
      campaignLabel?: string | null
      campaignEndsAtIso?: string | null
      ctaThemeOverride?: string | null
      weeklyTokenQuota?: number
      cycleDiscounts?: { "1"?: number; "3"?: number; "12"?: number }
    },
    stepUpToken: string,
  ) =>
    adminFetch<{ plan: Record<string, unknown> }>(`/revenue/plans/${encodeURIComponent(code)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
      stepUpToken,
    }),

  upsertBillingCoupon: (
    body: {
      id?: string
      code: string
      description?: string
      discountType: "PERCENTAGE" | "FIXED_VND"
      discountValue: number
      maxDiscountVnd?: number | null
      applicablePlans?: Array<"PRO" | "PREMIUM">
      applicableCycles?: Array<1 | 3 | 12>
      maxRedemptions?: number | null
      maxPerUser?: number
      allowStackWithCampaign?: boolean
      expiresAtIso?: string | null
      isActive?: boolean
    },
    stepUpToken: string,
  ) =>
    adminFetch<{ coupon: Record<string, unknown> }>("/revenue/coupons", {
      method: "POST",
      body: JSON.stringify(body),
      stepUpToken,
    }),

  executeBillingReconcile: (
    body: {
      action:
        | "MANUAL_SETTLE_ORDER"
        | "MARK_SURPLUS_REFUNDED"
        | "FULL_ORDER_REFUND"
        | "RESET_USER_WEEKLY_METER"
      orderCode?: string
      orphanWebhookId?: string
      targetUserId?: string
      reason: string
    },
    stepUpToken: string,
  ) =>
    adminFetch<{ ok: boolean; result: Record<string, unknown> }>("/revenue/reconcile", {
      method: "POST",
      body: JSON.stringify(body),
      stepUpToken,
    }),
}

export interface AdminRevenueDashboardResponse {
  windowDays: number
  usdVndRate: number
  kpis: {
    netCollectedRevenueVnd: number
    refundedVnd: number
    revenueGrowthPct: number
    newSubRevenueVnd: number
    upgradeRevenueVnd: number
    totalAiCostUsd: number
    totalAiCostVnd: number
    paidUsersAiCostVnd: number
    freeUsersAiCostVnd: number
    grossProfitVnd: number
    grossMarginPct: number
    mrrVnd: number
    arrVnd: number
    paidSubscribersCount: number
    proSubscribers: number
    premiumSubscribers: number
    totalUsersCount: number
    freeToPaidConversionPct: number
    churnRatePct: number
    promoBurnTotalVnd: number
    campaignSubsidyVnd: number
    couponSubsidyVnd: number
    couponDrivenNetRevenueVnd: number
    attentionItemsCount: number
    wastedAiCostVnd: number
    wasteRatioPct: number
  }
  mrrWaterfall: {
    openingMrrVnd: number
    newMrrVnd: number
    expansionMrrVnd: number
    churnedMrrVnd: number
    closingMrrVnd: number
  }
  dailySeries: Array<{
    date: string
    netRevenueVnd: number
    aiCogsVnd: number
    grossProfitVnd: number
    grossMarginPct: number | null
  }>
  subscriberEconomics: Array<{
    userId: string
    displayName: string
    emailMask: string
    planCode: string
    cycleMonths: number
    monthlyRevenueVnd: number
    aiCogsVnd: number
    netProfitVnd: number
    marginPct: number
    lowMarginAlert: boolean
    weekUsedPct: number
    weekUsedTokens: number
    weekQuotaTokens: number
    periodEndIso: string
  }>
  funnel: {
    stages: Array<{ key: string; label: string; count: number }>
    p50UnlockSeconds: number | null
    p95UnlockSeconds: number | null
  }
  plans: Array<{
    code: string
    displayName: string
    tagline: string
    badgeLabel: string | null
    listPriceVnd: number
    salePriceVnd: number | null
    campaignLabel: string | null
    campaignEndsAtIso: string | null
    campaignActiveNow: boolean
    ctaThemeOverride: string | null
    weeklyTokenQuota: number
    cycleDiscounts: { "1": number; "3": number; "12": number }
    worstCaseMonthlyCogsVnd: number
    updatedAtIso: string
  }>
  coupons: Array<{
    id: string
    code: string
    description: string
    discountType: "PERCENTAGE" | "FIXED_VND"
    discountValue: number
    maxDiscountVnd: number | null
    applicablePlans: string[]
    applicableCycles: number[]
    maxRedemptions: number | null
    usedCount: number
    reservedCount: number
    maxPerUser: number
    allowStackWithCampaign: boolean
    startsAtIso: string
    expiresAtIso: string | null
    isActive: boolean
  }>
  recentOrders: Array<{
    id: string
    orderCode: string
    userId: string
    userDisplayName: string
    userEmailMask: string
    planCode: string
    cycleMonths: number
    listAmountVnd: number
    campaignDiscountVnd: number
    prorationCreditVnd: number
    couponDiscountVnd: number
    couponCodeSnapshot: string | null
    finalAmountVnd: number
    paidAmountVnd: number
    surplusVnd: number
    surplusBand: string
    surplusStatus: string
    refundBankInfo: unknown
    status: string
    gatewayProvider: string
    createdAtIso: string
    paidAtIso: string | null
  }>
  orphanWebhooks: Array<{
    id: string
    provider: string
    gatewayTxId: string
    orderCode: string | null
    amountVnd: number
    rawTransferContent: string
    processStatus: string
    receivedAtIso: string
  }>
}

export interface AdminDataQualityMetric {
  key: string
  label: string
  covered: number
  total: number
  coverage: number
  status: "healthy" | "warning" | "critical"
  asOf: string | null
  detail: string
}

export interface AdminDataQualitySnapshot {
  overallStatus: "healthy" | "warning" | "critical"
  thresholdPct: number
  generatedAt: string
  latestTradingDate: string | null
  alerts: string[]
  metrics: AdminDataQualityMetric[]
}

export interface BlockedIpItem {
  ipHash: string
  ipMasked: string
  country: string
  countryName: string
  reason: string
  blockedBy: string
  blockedByRole: string
  blockedAt: string
  expiresAt: string
  durationMinutes: 15 | 60 | 1440 | 10080
  blockedHits: number
  remainingSeconds: number
}

export interface TrafficCohortSummary {
  totalRegistered: number
  newUsersPeriod: number
  guestSessionsEstimate: number
  activatedCount: number
  activationRatePct: number
  aiAdoptionOfActivePct: number
  tiers: Array<{
    key: "order" | "research" | "active" | "dormant"
    label: string
    shortLabel: string
    count: number
    sharePct: number
  }>
}

export interface TrafficGlobeMarker {
  code: string
  name: string
  cityLabel: string
  lat: number
  lng: number
  hits: number
  onlineCount: number
  botHits: number
  tone: "cobalt" | "emerald" | "crimson"
  size: number
}

export interface TrafficRadarSnapshot {
  timestamp: string
  windowDays: number
  kpis: {
    onlineNow: number
    onlineAuthenticated: number
    socketConnections: number
    totalHitsPeriod: number
    humanHitsPeriod: number
    botProbesPeriod: number
    countriesCount: number
    frictionEventsPeriod: number
    blockedIpsCount?: number
  }
  globeMarkers: TrafficGlobeMarker[]
  countries: Array<{
    code: string
    name: string
    pop: string | null
    cityLabel: string
    lat: number
    lng: number
    hits: number
    sharePct: number
    onlineCount: number
    botHits: number
    tone: "cobalt" | "emerald" | "crimson"
  }>
  onlineSessions: Array<{
    key: string
    userId: string | null
    displayName: string
    emailMask: string | null
    role: string | null
    country: string
    countryName: string
    cityLabel: string
    device: "DESKTOP" | "MOBILE" | "TABLET" | "BOT"
    browser: string
    currentRoute: string
    currentLabel: string
    activeTicker: string | null
    hits: number
    activeMinutes: number
    lastSeenIso: string
  }>
  cohortSummary?: TrafficCohortSummary
  funnel: Array<{
    stage: string
    count: number
    key: string
    note?: string
  }>
  blockedIps?: BlockedIpItem[]
  trafficClassBreakdown: Array<{ key: string; label: string; count: number }>
  deviceBreakdown: Array<{ key: string; count: number }>
  browserBreakdown: Array<{ key: string; count: number }>
  hotTickers: Array<{ key: string; count: number }>
  topFeatures: Array<{ key: string; count: number }>
  frictionAlerts: Array<{ kind: string; path: string; count: number }>
  recentKnocks: Array<{
    id: string
    timestamp: string
    method: string
    path: string
    label: string
    statusCode: number
    durationMs: number
    country: string
    countryName: string
    pop: string | null
    cityLabel: string
    ipMasked: string
    ipHash: string
    isLoopback?: boolean
    isBlocked?: boolean
    isCurrentAdminIp?: boolean
    cfRay: string | null
    device: "DESKTOP" | "MOBILE" | "TABLET" | "BOT"
    browser: string
    trafficClass: "USER" | "GUEST" | "BOT_PROBE"
    userId: string | null
    userDisplayName: string | null
    userEmailMask: string | null
    ticker: string | null
    isFriction: boolean
    isSuspicious: boolean
    suspiciousReason: string | null
  }>
  selectableUsers: Array<{
    id: string
    displayName: string
    emailMask: string
    role: string
    lastLoginAt: string | null
  }>
  storageGuard: {
    ringBufferUsed: number
    ringBufferCap: number
    ringBufferRamKb: number
    rollupRows: number
    userEventRows: number
    estimatedDbKb: number
    retentionDays: number
    hourlyCapPerUser: number
    totalObservedSinceBoot: number
  }
}

export interface UserJourneyResponse {
  user: {
    id: string
    displayName: string
    emailMask: string
    role: string
    status: string
    lastLoginAt: string | null
    createdAt: string
  }
  windowDays: number
  stats: {
    totalActions: number
    activeDaysCount: number
    ordersCount: number
    aiRunsCount: number
  }
  favoriteTickers: Array<{ ticker: string; count: number }>
  timeline: Array<{
    id: string
    timestamp: string
    category: "NAV" | "TICKER" | "ORDER" | "AI" | "AUTH"
    label: string
    route: string | null
    ticker: string | null
    country: string | null
    device: string | null
  }>
}

export function subscribeAdminTelemetryStream(
  onDelta: (delta: Pick<ExecutiveOverviewResponse, "timestamp" | "takeaway" | "kpis" | "services">) => void,
  onStatusChange?: (connected: boolean) => void,
): () => void {
  if (typeof window === "undefined") return () => {}

  let es: EventSource | null = null
  let disposed = false

  const connect = () => {
    if (disposed || es || document.visibilityState === "hidden") return
    es = new EventSource(`${API_BASE}/admin/telemetry/stream`, { withCredentials: true })
    es.onopen = () => onStatusChange?.(true)
    es.onerror = () => onStatusChange?.(false)
    es.addEventListener("telemetry", (ev: MessageEvent) => {
      try {
        onDelta(JSON.parse(ev.data))
      } catch {
        // ignore malformed frame
      }
    })
  }

  const disconnect = () => {
    if (es) {
      es.close()
      es = null
      onStatusChange?.(false)
    }
  }

  const onVisibility = () => {
    if (document.visibilityState === "hidden") {
      disconnect()
    } else {
      connect()
    }
  }

  connect()
  document.addEventListener("visibilitychange", onVisibility)
  return () => {
    disposed = true
    document.removeEventListener("visibilitychange", onVisibility)
    disconnect()
  }
}
