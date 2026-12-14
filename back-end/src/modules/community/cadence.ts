/**
 * Pure ICT posting cadence & anti-spam rules for AI Editorial Desk (Section III.1).
 * Hard laws:
 * - Quiet hours 22:00..07:00 ICT (zero automated posts)
 * - Max 5 AI posts per day (excluding weekend digests)
 * - Minimum 90 minutes spacing between AI posts
 * - Max 1 breaking-event post per day (requires score >= 0.80 & HIGH materiality)
 * - No session briefs on non-trading days (weekends / VN market holidays)
 * - Silence is a feature: if no story clears threshold, publish nothing.
 */

export type PublishWindowSlot =
  | 'PRE_OPEN'
  | 'MID_SESSION'
  | 'POST_SESSION'
  | 'BREAKING'
  | 'WEEKEND_DIGEST'
  | 'QUIET_HOURS'
  | 'NONE';

export interface CadenceState {
  now: Date;
  postsPublishedToday: number;
  breakingPostsToday: number;
  lastAiPostAt: Date | null;
  topStoryScore: number | null;
  topStoryMateriality: 'HIGH' | 'MEDIUM' | 'LOW' | null;
  topStoryAgeHours: number | null;
  vniAbsChangePct?: number | null;
  abnormalForeignFlow?: boolean;
}

export interface CadenceDecision {
  allow: boolean;
  slot: PublishWindowSlot;
  forceSessionBrief: boolean;
  reason: string;
}

const MAX_DAILY_AI_POSTS = 5;
const MIN_SPACING_MINUTES = 90;
const MAX_STORY_AGE_HOURS = 6;

// Fixed solar holidays & key Lunar/observed non-trading dates (ICT YYYY-MM-DD)
const VN_MARKET_HOLIDAYS = new Set([
  '2026-01-01',
  '2026-04-30',
  '2026-05-01',
  '2026-09-02',
  '2027-01-01',
]);

export function getIctClock(now: Date): {
  dayKey: string;
  weekday: number; // 0=Sun..6=Sat
  hour: number;
  minute: number;
  totalMinutes: number;
} {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const year = get('year');
  const month = get('month');
  const day = get('day');
  const wdStr = get('weekday');
  const hour = Number(get('hour')) % 24;
  const minute = Number(get('minute'));
  const wdMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };

  return {
    dayKey: `${year}-${month}-${day}`,
    weekday: wdMap[wdStr] ?? 0,
    hour,
    minute,
    totalMinutes: hour * 60 + minute,
  };
}

export function isVnTradingDay(now: Date): boolean {
  const clock = getIctClock(now);
  if (clock.weekday === 0 || clock.weekday === 6) return false;
  if (VN_MARKET_HOLIDAYS.has(clock.dayKey)) return false;
  return true;
}

export function evaluateCadence(state: CadenceState): CadenceDecision {
  const clock = getIctClock(state.now);

  // 1. Quiet hours: 22:00..07:00 ICT
  if (clock.hour >= 22 || clock.hour < 7) {
    return { allow: false, slot: 'QUIET_HOURS', forceSessionBrief: false, reason: 'QUIET_HOURS_ICT' };
  }

  // 2. Daily cap
  if (state.postsPublishedToday >= MAX_DAILY_AI_POSTS) {
    return { allow: false, slot: 'NONE', forceSessionBrief: false, reason: 'DAILY_CAP_REACHED' };
  }

  // 3. Minimum 90-minute spacing
  if (state.lastAiPostAt) {
    const gapMin = (state.now.getTime() - state.lastAiPostAt.getTime()) / 60_000;
    if (gapMin < MIN_SPACING_MINUTES) {
      return { allow: false, slot: 'NONE', forceSessionBrief: false, reason: 'MIN_SPACING_90M' };
    }
  }

  // 4. Story staleness check (> 6 hours cannot trigger a fresh event post)
  const freshEnough =
    state.topStoryAgeHours != null && state.topStoryAgeHours <= MAX_STORY_AGE_HOURS;
  const score = state.topStoryScore ?? 0;

  // 5. Non-trading days: skip session windows; allow breaking news only if extraordinary
  const tradingDay = isVnTradingDay(state.now);

  if (tradingDay) {
    // 07:45..09:15 PRE_OPEN window (target 08:15)
    if (clock.totalMinutes >= 7 * 60 + 45 && clock.totalMinutes <= 9 * 60 + 15) {
      if (score >= 0.5) {
        return { allow: true, slot: 'PRE_OPEN', forceSessionBrief: true, reason: 'PRE_OPEN_WINDOW' };
      }
      return { allow: false, slot: 'PRE_OPEN', forceSessionBrief: false, reason: 'NO_QUALIFYING_STORY' };
    }

    // 11:15..13:15 MID_SESSION conditional window (target 11:40..13:00)
    if (clock.totalMinutes >= 11 * 60 + 15 && clock.totalMinutes <= 13 * 60 + 15) {
      const marketTrigger =
        (state.vniAbsChangePct != null && Math.abs(state.vniAbsChangePct) >= 1.0) ||
        Boolean(state.abnormalForeignFlow);
      if ((score >= 0.65 && freshEnough) || (marketTrigger && score >= 0.5)) {
        return { allow: true, slot: 'MID_SESSION', forceSessionBrief: false, reason: 'MID_SESSION_TRIGGERED' };
      }
      return { allow: false, slot: 'MID_SESSION', forceSessionBrief: false, reason: 'MID_SESSION_QUIET' };
    }

    // 15:00..16:30 POST_SESSION window (target 15:20)
    if (clock.totalMinutes >= 15 * 60 && clock.totalMinutes <= 16 * 60 + 30) {
      if (score >= 0.5) {
        return { allow: true, slot: 'POST_SESSION', forceSessionBrief: true, reason: 'POST_SESSION_WINDOW' };
      }
      return { allow: false, slot: 'POST_SESSION', forceSessionBrief: false, reason: 'NO_QUALIFYING_STORY' };
    }
  }

  // 6. Event-driven BREAKING slot (09:00..21:00 ICT, score >= 0.80, HIGH materiality, max 1/day)
  if (clock.totalMinutes >= 9 * 60 && clock.totalMinutes <= 21 * 60) {
    if (
      state.breakingPostsToday < 1 &&
      freshEnough &&
      score >= 0.8 &&
      state.topStoryMateriality === 'HIGH'
    ) {
      return { allow: true, slot: 'BREAKING', forceSessionBrief: false, reason: 'BREAKING_HIGH_IMPACT' };
    }
  }

  return { allow: false, slot: 'NONE', forceSessionBrief: false, reason: 'OUTSIDE_WINDOW_OR_BELOW_THRESHOLD' };
}
