// Vietnam HOSE trading calendar & intraday session helpers (mirrors back-end/src/modules/market/market.utils.ts).
// 2024-2026 entries verified against weekdays with no VCB bar in PROD; 2027 entries are provisional.
const VN_LUNAR_HOLIDAYS = new Set<string>([
  "2024-02-08", "2024-02-09", "2024-02-12", "2024-02-13", "2024-02-14", "2024-04-18", "2024-09-03",
  "2025-01-27", "2025-01-28", "2025-01-29", "2025-01-30", "2025-01-31", "2025-04-07", "2025-05-02", "2025-09-01",
  "2026-01-02", "2026-02-16", "2026-02-17", "2026-02-18", "2026-02-19", "2026-02-20", "2026-04-27", "2026-08-31", "2026-09-01",
  "2027-02-04", "2027-02-05", "2027-02-08", "2027-02-09", "2027-02-10", "2027-04-16",
])

const VN_FIXED_HOLIDAYS = new Set<string>(["01-01", "04-30", "05-01", "09-02"])

const VN_PARTS_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Ho_Chi_Minh",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
})

export interface VnClockParts {
  dateStr: string
  monthDay: string
  weekday: string
  minutesOfDay: number
  secondsOfDay: number
}

export function getVnClockParts(date: Date): VnClockParts {
  const parts = VN_PARTS_FORMATTER.formatToParts(date)
  let year = "1970"
  let month = "01"
  let day = "01"
  let weekday = "Thu"
  let hour = 0
  let minute = 0
  let second = 0
  for (const part of parts) {
    if (part.type === "year") year = part.value
    else if (part.type === "month") month = part.value
    else if (part.type === "day") day = part.value
    else if (part.type === "weekday") weekday = part.value
    else if (part.type === "hour") hour = Number(part.value) % 24
    else if (part.type === "minute") minute = Number(part.value)
    else if (part.type === "second") second = Number(part.value)
  }
  const minutesOfDay = hour * 60 + minute
  return {
    dateStr: `${year}-${month}-${day}`,
    monthDay: `${month}-${day}`,
    weekday,
    minutesOfDay,
    secondsOfDay: minutesOfDay * 60 + second,
  }
}

export function isVnTradingDay(date: Date): boolean {
  const { dateStr, monthDay, weekday } = getVnClockParts(date)
  if (weekday === "Sat" || weekday === "Sun") return false
  if (VN_FIXED_HOLIDAYS.has(monthDay) || VN_LUNAR_HOLIDAYS.has(dateStr)) return false
  return true
}

export function formatVnDateIso(input?: string | number | Date | null): string | null {
  if (input == null) return null
  if (input instanceof Date) {
    return Number.isFinite(input.getTime()) ? getVnClockParts(input).dateStr : null
  }
  if (typeof input === "number") {
    if (!Number.isFinite(input) || input <= 0) return null
    const ms = input < 1_000_000_000_000 ? input * 1000 : input
    return getVnClockParts(new Date(ms)).dateStr
  }
  const trimmed = String(input).trim()
  if (!trimmed) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed
  const parsed = Date.parse(trimmed)
  if (!Number.isFinite(parsed)) return null
  return getVnClockParts(new Date(parsed)).dateStr
}

export interface TradingSessionState {
  isTradingDay: boolean
  isTradingSession: boolean
  /** Trading day and the ATO match (09:15 ICT) has happened, so today's prices/changes exist. */
  sessionStarted: boolean
  elapsedTradingMin: number
  projectionFactor: number
  vnDateStr: string
  countdown15m: string | null
}

export function computeTradingSession(now = new Date()): TradingSessionState {
  const parts = getVnClockParts(now)
  const tradingDay = isVnTradingDay(now)
  const vnMin = parts.minutesOfDay
  const isTradingSession = tradingDay && vnMin >= 9 * 60 && vnMin <= 14 * 60 + 45
  const sessionStarted = tradingDay && vnMin >= 9 * 60 + 15
  const elapsedTradingMin = !isTradingSession
    ? 255
    : vnMin <= 11 * 60 + 30
      ? Math.max(15, vnMin - 9 * 60)
      : vnMin < 13 * 60
        ? 150
        : Math.min(255, 150 + (vnMin - 13 * 60))
  const projectionFactor = isTradingSession ? 255 / Math.max(15, elapsedTradingMin) : 1

  let countdown15m: string | null = null
  const startSec = 9 * 3600
  const endSec = (14 * 60 + 45) * 60
  if (tradingDay && parts.secondsOfDay >= startSec && parts.secondsOfDay < endSec) {
    const elapsed = parts.secondsOfDay - startSec
    const rem = 900 - (elapsed % 900)
    const mm = Math.floor(rem / 60)
    const ss = rem % 60
    countdown15m = `${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`
  }

  return {
    isTradingDay: tradingDay,
    isTradingSession,
    sessionStarted,
    elapsedTradingMin,
    projectionFactor,
    vnDateStr: parts.dateStr,
    countdown15m,
  }
}

export interface LiveTickLike {
  source?: string | null
  stale?: boolean | null
  receivedAt?: number | string | null
  lastUpdate?: string | null
}

/** A websocket tick is usable for intraday projection only if it is live DNSE data from today's session. */
export function isFreshSessionTick(tick: LiveTickLike | null | undefined, session: TradingSessionState): boolean {
  if (!tick || !session.isTradingSession) return false
  if (tick.stale === true || tick.source !== "dnse-ws") return false
  return formatVnDateIso(tick.receivedAt ?? tick.lastUpdate ?? null) === session.vnDateStr
}

/** Live overlays may only touch today's session once the ATO match has produced today's prices. */
export function resolveLiveSessionDate(liveDate: string | null, session: TradingSessionState): string | null {
  if (!liveDate || !session.sessionStarted) return null
  return liveDate === session.vnDateStr ? liveDate : null
}
