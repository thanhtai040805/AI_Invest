import crypto from 'crypto';

export type PlanCode = 'FREE' | 'PRO' | 'PREMIUM';

export type CtaSceneKey =
  | 'GOLDEN_MORNING_SKY'
  | 'CERULEAN_NOON_SKY'
  | 'AMBER_SUNSET_SKY'
  | 'VELVET_STARLIGHT_NIGHT'
  | 'MISTY_RAIN_GLASS'
  | 'FESTIVE_ROYAL_GLASS'
  | 'MINERAL_FROST_GLASS'
  | 'CHAMPAGNE_DUSK_GLASS'
  | 'OBSIDIAN_AURA_GLASS'
  | 'EMERALD_ACCUMULATION_GLASS';

export type SeasonKey = 'SPRING' | 'SUMMER' | 'AUTUMN' | 'WINTER';

export type SurplusBand = 'NONE' | 'SELF_SERVICE_EXTEND' | 'HIGH_VALUE_LOCKED';

export interface EffectiveTokenInput {
  promptTokens: number;
  cachedTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
}

export interface IctWeekWindowInfo {
  weekKeyIct: string;
  weekStartsAtIso: string;
  nextResetAtIso: string;
  secondsUntilReset: number;
  ictHour: number;
  ictMonth: number;
}

export interface PlanPricingShape {
  code: string;
  displayName: string;
  listPriceVnd: number;
  salePriceVnd: number | null;
  campaignLabel: string | null;
  campaignEndsAt: Date | string | null;
  weeklyTokenQuota: number;
  cycleDiscountsJson: unknown;
}

export interface ActiveSubscriptionShape {
  planCode: string;
  paidAmountVnd: number;
  cycleMonths: number;
  startedAt: Date | string;
  currentPeriodEnd: Date | string;
}

export interface CouponShape {
  id: string;
  code: string;
  discountType: string;
  discountValue: number;
  maxDiscountVnd: number | null;
  applicablePlans: string[];
  applicableCycles: number[];
  maxRedemptions: number | null;
  usedCount: number;
  reservedCount: number;
  maxPerUser: number;
  allowStackWithCampaign: boolean;
  startsAt: Date | string;
  expiresAt: Date | string | null;
  isActive: boolean;
}

export interface CheckoutQuoteResult {
  planCode: string;
  cycleMonths: number;
  listAmountVnd: number;
  campaignActive: boolean;
  campaignLabel: string | null;
  campaignDiscountVnd: number;
  cycleDiscountPct: number;
  cycleDiscountVnd: number;
  priceAfterCampaignAndCycleVnd: number;
  prorationCreditVnd: number;
  couponValid: boolean;
  couponRejectionCode: string | null;
  couponRejectionMessage: string | null;
  couponDiscountVnd: number;
  finalAmountVnd: number;
  isInstantZeroActivation: boolean;
}

// Crockford Base32 without 0, O, 1, I, L to prevent human/OCR transfer typos
const CROCKFORD_SAFE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
const ICT_OFFSET_MS = 7 * 3_600_000;

export function computeEffectiveTokens(input: EffectiveTokenInput): number {
  const prompt = Math.max(0, Math.floor(input.promptTokens || 0));
  const cached = Math.max(0, Math.min(prompt, Math.floor(input.cachedTokens || 0)));
  const uncachedPrompt = Math.max(0, prompt - cached);
  const completion = Math.max(0, Math.floor(input.completionTokens || 0));
  const reasoning = Math.max(0, Math.floor(input.reasoningTokens || 0));

  return Math.max(
    0,
    uncachedPrompt + Math.ceil(0.2 * cached) + 2 * (completion + reasoning),
  );
}

export function computeTokenMeterPct(usedEffectiveTokens: number, weeklyQuotaTokens: number): number {
  if (weeklyQuotaTokens <= 0) return 100;
  const used = Math.max(0, usedEffectiveTokens);
  if (used >= weeklyQuotaTokens) return 100;
  const raw = (used / weeklyQuotaTokens) * 100;
  if (raw > 0 && raw < 0.1) return 0.1;
  return Math.min(99.9, Math.round(raw * 10) / 10);
}

/**
 * Resolves ISO week anchored strictly to Monday 00:00:00 Asia/Ho_Chi_Minh (UTC+7).
 */
export function resolveIctWeekWindow(now: Date = new Date()): IctWeekWindowInfo {
  const ictShifted = new Date(now.getTime() + ICT_OFFSET_MS);
  const ictYear = ictShifted.getUTCFullYear();
  const ictMonth = ictShifted.getUTCMonth() + 1;
  const ictDate = ictShifted.getUTCDate();
  const ictHour = ictShifted.getUTCHours();
  const ictDayOfWeek = ictShifted.getUTCDay(); // 0 = Sunday, 1 = Monday .. 6 = Saturday
  const daysSinceMonday = (ictDayOfWeek + 6) % 7;

  const mondayIctShiftedMs = Date.UTC(ictYear, ictMonth - 1, ictDate - daysSinceMonday, 0, 0, 0, 0);
  const nextMondayIctShiftedMs = mondayIctShiftedMs + 7 * 86_400_000;

  const weekStartsAtUtc = new Date(mondayIctShiftedMs - ICT_OFFSET_MS);
  const nextResetAtUtc = new Date(nextMondayIctShiftedMs - ICT_OFFSET_MS);

  // ISO-8601 week number calculation on the ICT calendar date
  const isoTarget = new Date(Date.UTC(ictYear, ictMonth - 1, ictDate));
  const dayNr = (isoTarget.getUTCDay() + 6) % 7;
  isoTarget.setUTCDate(isoTarget.getUTCDate() - dayNr + 3);
  const firstThursday = new Date(Date.UTC(isoTarget.getUTCFullYear(), 0, 4));
  const firstDayNr = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDayNr + 3);
  const weekNo = 1 + Math.round((isoTarget.getTime() - firstThursday.getTime()) / 604_800_000);
  const isoWeekYear = isoTarget.getUTCFullYear();

  const weekKeyIct = `${isoWeekYear}-W${String(weekNo).padStart(2, '0')}`;
  const secondsUntilReset = Math.max(1, Math.ceil((nextResetAtUtc.getTime() - now.getTime()) / 1000));

  return {
    weekKeyIct,
    weekStartsAtIso: weekStartsAtUtc.toISOString(),
    nextResetAtIso: nextResetAtUtc.toISOString(),
    secondsUntilReset,
    ictHour,
    ictMonth,
  };
}

export function generateCrockfordOrderCode(prefix = 'AII', randomBytes: Buffer = crypto.randomBytes(8)): string {
  let body = '';
  for (let i = 0; i < 7; i += 1) {
    const idx = randomBytes[i % randomBytes.length]! % CROCKFORD_SAFE_ALPHABET.length;
    body += CROCKFORD_SAFE_ALPHABET[idx];
  }
  return `${prefix.toUpperCase()}${body}`;
}

/**
 * Extracts AIInvest order codes (e.g. AIIK7M9P2X) from noisy Vietnamese bank descriptions
 * such as "MBVCB.7281992.09122.AII K7M9P2X.CT tu 0123456789 NGUYEN VAN A".
 */
export function extractOrderCodeFromTransferContent(rawContent: string | null | undefined): string | null {
  if (!rawContent || typeof rawContent !== 'string') return null;
  const upper = rawContent.toUpperCase();

  // Match AII followed by optional separator and 6-8 alphanumeric chars
  const regex = /(?:^|[^A-Z0-9])AII[\s\-_.:]*([A-Z0-9]{6,8})(?=$|[^A-Z0-9])/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(upper)) !== null) {
    const rawSuffix = match[1]!;
    // Normalize common human lookalike typos if customer typed manually:
    // Note: Crockford safe set excludes 0,O,1,I,L; only accept if all chars are in safe set
    // or map clean unambiguous lookalikes when needed.
    const cleaned = rawSuffix.trim();
    if (/^[23456789ABCDEFGHJKMNPQRSTVWXYZ]{6,8}$/.test(cleaned)) {
      return `AII${cleaned}`;
    }
  }

  // Fallback for concatenated bank strings where bank stripped spaces directly before/after AII
  const compactMatch = upper.replace(/[\s\-_.]/g, '').match(/AII([23456789ABCDEFGHJKMNPQRSTVWXYZ]{7})/);
  if (compactMatch) {
    return `AII${compactMatch[1]}`;
  }
  return null;
}

/**
 * CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF) required by EMVCo / Napas247 VietQR Tag 63.
 */
export function crc16CcittFalse(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i += 1) {
    crc ^= (payload.charCodeAt(i) & 0xff) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function emvTlv(tag: string, value: string): string {
  const len = Buffer.byteLength(value, 'utf8');
  return `${tag}${String(len).padStart(2, '0')}${value}`;
}

/**
 * Builds an official Napas247 EMVCo Dynamic VietQR payload string in < 0.2ms with zero external calls.
 */
export function buildVietQrEmvcoPayload(params: {
  bankBin: string;
  accountNumber: string;
  amountVnd: number;
  transferContent: string;
}): string {
  const bin = params.bankBin.replace(/\D/g, '') || '970422';
  const acct = params.accountNumber.trim().replace(/[^A-Za-z0-9]/g, '');
  const amount = Math.max(0, Math.round(params.amountVnd));
  const cleanPurpose = params.transferContent
    .trim()
    .replace(/[^A-Za-z0-9 ]/g, '')
    .slice(0, 25);

  const beneficiarySub = emvTlv('00', bin) + emvTlv('01', acct);
  const napasMerchantInfo =
    emvTlv('00', 'A000000727') +
    emvTlv('01', beneficiarySub) +
    emvTlv('02', 'QRIBFTTA');

  let root =
    emvTlv('00', '01') +
    emvTlv('01', amount > 0 ? '12' : '11') +
    emvTlv('38', napasMerchantInfo) +
    emvTlv('53', '704');

  if (amount > 0) {
    root += emvTlv('54', String(amount));
  }

  root += emvTlv('58', 'VN');

  if (cleanPurpose) {
    root += emvTlv('62', emvTlv('08', cleanPurpose));
  }

  const preCrc = `${root}6304`;
  return `${preCrc}${crc16CcittFalse(preCrc)}`;
}

export function parseCycleDiscountPct(cycleDiscountsJson: unknown, cycleMonths: number): number {
  if (!cycleDiscountsJson || typeof cycleDiscountsJson !== 'object' || Array.isArray(cycleDiscountsJson)) {
    if (cycleMonths === 3) return 10;
    if (cycleMonths === 12) return 20;
    return 0;
  }
  const rec = cycleDiscountsJson as Record<string, unknown>;
  const val = Number(rec[String(cycleMonths)] ?? 0);
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(80, Math.round(val)));
}

export function isPlanCampaignActive(plan: PlanPricingShape, now: Date = new Date()): boolean {
  if (plan.salePriceVnd === null || plan.salePriceVnd === undefined) return false;
  if (plan.salePriceVnd < 0 || plan.salePriceVnd >= plan.listPriceVnd) return false;
  if (!plan.campaignEndsAt) return true;
  const ends = plan.campaignEndsAt instanceof Date ? plan.campaignEndsAt : new Date(plan.campaignEndsAt);
  if (Number.isNaN(ends.getTime())) return false;
  return now.getTime() < ends.getTime();
}

const PLAN_RANK: Record<string, number> = {
  FREE: 0,
  PRO: 1,
  PREMIUM: 2,
};

/**
 * Anti-Arbitrage Proration Law (Spec v2.1 Case #10):
 * Credits ONLY based on actual money paid on the current active subscription,
 * bounded by BOTH remaining time ratio AND remaining estimated period token ratio.
 */
export function computeAntiArbitrageProration(params: {
  activeSub: ActiveSubscriptionShape | null;
  targetPlanCode: string;
  currentWeekUsedTokens: number;
  currentPlanWeeklyQuota: number;
  now?: Date;
}): number {
  const { activeSub, targetPlanCode, currentWeekUsedTokens, currentPlanWeeklyQuota } = params;
  const now = params.now ?? new Date();
  if (!activeSub) return 0;

  const currentRank = PLAN_RANK[activeSub.planCode.toUpperCase()] ?? 0;
  const targetRank = PLAN_RANK[targetPlanCode.toUpperCase()] ?? 0;
  // Proration applies strictly on mid-cycle tier upgrades (e.g. PRO -> PREMIUM)
  if (targetRank <= currentRank) return 0;
  if (activeSub.paidAmountVnd <= 0) return 0;

  const startedAt = activeSub.startedAt instanceof Date ? activeSub.startedAt : new Date(activeSub.startedAt);
  const periodEnd =
    activeSub.currentPeriodEnd instanceof Date ? activeSub.currentPeriodEnd : new Date(activeSub.currentPeriodEnd);

  const totalPeriodMs = periodEnd.getTime() - startedAt.getTime();
  const remainingMs = periodEnd.getTime() - now.getTime();
  if (totalPeriodMs <= 0 || remainingMs <= 0) return 0;

  const timeRatio = Math.max(0, Math.min(1, remainingMs / totalPeriodMs));

  const weeksInCycle = Math.max(1, (activeSub.cycleMonths || 1) * 4.33);
  const estimatedCycleQuota = Math.max(1, currentPlanWeeklyQuota * weeksInCycle);
  const remainingQuotaRatio = Math.max(
    0,
    Math.min(1, 1 - Math.max(0, currentWeekUsedTokens) / estimatedCycleQuota),
  );

  const fairRatio = Math.min(timeRatio, remainingQuotaRatio);
  return Math.max(0, Math.floor(activeSub.paidAmountVnd * fairRatio));
}

export function evaluatePricingAndCoupon(params: {
  plan: PlanPricingShape;
  cycleMonths: number;
  activeSub: ActiveSubscriptionShape | null;
  currentWeekUsedTokens: number;
  currentPlanWeeklyQuota: number;
  coupon: CouponShape | null;
  couponRequestedCode?: string | null;
  userRedemptionCount?: number;
  now?: Date;
}): CheckoutQuoteResult {
  const now = params.now ?? new Date();
  const cycleMonths = [1, 3, 12].includes(params.cycleMonths) ? params.cycleMonths : 1;
  const planCode = params.plan.code.toUpperCase();

  const listAmountVnd = Math.max(0, params.plan.listPriceVnd * cycleMonths);
  const campaignActive = isPlanCampaignActive(params.plan, now);
  const monthlyEffectiveBase = campaignActive ? (params.plan.salePriceVnd ?? params.plan.listPriceVnd) : params.plan.listPriceVnd;
  const afterCampaignVnd = Math.max(0, monthlyEffectiveBase * cycleMonths);
  const campaignDiscountVnd = Math.max(0, listAmountVnd - afterCampaignVnd);

  const cycleDiscountPct = parseCycleDiscountPct(params.plan.cycleDiscountsJson, cycleMonths);
  const cycleDiscountVnd = Math.floor((afterCampaignVnd * cycleDiscountPct) / 100);
  const priceAfterCampaignAndCycleVnd = Math.max(0, afterCampaignVnd - cycleDiscountVnd);

  const prorationCreditVnd = Math.min(
    priceAfterCampaignAndCycleVnd,
    computeAntiArbitrageProration({
      activeSub: params.activeSub,
      targetPlanCode: planCode,
      currentWeekUsedTokens: params.currentWeekUsedTokens,
      currentPlanWeeklyQuota: params.currentPlanWeeklyQuota,
      now,
    }),
  );

  const subtotalBeforeCoupon = Math.max(0, priceAfterCampaignAndCycleVnd - prorationCreditVnd);

  let couponValid = false;
  let couponRejectionCode: string | null = null;
  let couponRejectionMessage: string | null = null;
  let couponDiscountVnd = 0;

  const requestedCode = (params.couponRequestedCode ?? '').trim().toUpperCase();
  if (requestedCode) {
    const c = params.coupon;
    if (!c || !c.isActive) {
      couponRejectionCode = 'COUPON_NOT_FOUND';
      couponRejectionMessage = 'Mã ưu đãi không tồn tại hoặc đã tạm dừng.';
    } else {
      const startsAt = c.startsAt instanceof Date ? c.startsAt : new Date(c.startsAt);
      const expiresAt = c.expiresAt ? (c.expiresAt instanceof Date ? c.expiresAt : new Date(c.expiresAt)) : null;

      if (now.getTime() < startsAt.getTime()) {
        couponRejectionCode = 'COUPON_NOT_STARTED';
        couponRejectionMessage = 'Mã ưu đãi chưa đến thời gian mở.';
      } else if (expiresAt && now.getTime() >= expiresAt.getTime()) {
        couponRejectionCode = 'COUPON_EXPIRED';
        couponRejectionMessage = 'Mã ưu đãi đã hết thời hạn sử dụng.';
      } else if (
        Array.isArray(c.applicablePlans) &&
        c.applicablePlans.length > 0 &&
        !c.applicablePlans.map((p) => p.toUpperCase()).includes(planCode)
      ) {
        couponRejectionCode = 'COUPON_PLAN_MISMATCH';
        couponRejectionMessage = `Mã ưu đãi chỉ áp dụng cho gói ${c.applicablePlans.join(', ')}.`;
      } else if (
        Array.isArray(c.applicableCycles) &&
        c.applicableCycles.length > 0 &&
        !c.applicableCycles.includes(cycleMonths)
      ) {
        couponRejectionCode = 'COUPON_CYCLE_MISMATCH';
        couponRejectionMessage = `Mã ưu đãi áp dụng cho chu kỳ ${c.applicableCycles.join('/')} tháng.`;
      } else if (
        c.maxRedemptions !== null &&
        c.maxRedemptions !== undefined &&
        c.usedCount + c.reservedCount >= c.maxRedemptions
      ) {
        couponRejectionCode = 'COUPON_QUOTA_EXHAUSTED';
        couponRejectionMessage = 'Mã ưu đãi đã hết lượt sử dụng.';
      } else if ((params.userRedemptionCount ?? 0) >= Math.max(1, c.maxPerUser)) {
        couponRejectionCode = 'COUPON_USER_LIMIT_REACHED';
        couponRejectionMessage = 'Bạn đã sử dụng hết số lượt cho phép của mã này.';
      } else if (campaignActive && !c.allowStackWithCampaign) {
        // Compare whether coupon on listPrice beats campaign discount; pick best deal or inform cleanly
        const baseWithoutCampaign = Math.max(
          0,
          listAmountVnd - Math.floor((listAmountVnd * cycleDiscountPct) / 100) - prorationCreditVnd,
        );
        const rawCouponOnList = computeRawCouponDiscount(c, baseWithoutCampaign);
        const priceWithCouponOnly = Math.max(0, baseWithoutCampaign - rawCouponOnList);
        if (priceWithCouponOnly < subtotalBeforeCoupon) {
          couponValid = true;
          // Net extra savings beyond already-applied campaign discount
          couponDiscountVnd = subtotalBeforeCoupon - priceWithCouponOnly;
        } else {
          couponRejectionCode = 'CAMPAIGN_ALREADY_BETTER';
          couponRejectionMessage = 'Giá ưu đãi chiến dịch hiện tại đã tốt hơn mã giảm giá này.';
        }
      } else {
        couponValid = true;
        couponDiscountVnd = Math.min(subtotalBeforeCoupon, computeRawCouponDiscount(c, subtotalBeforeCoupon));
      }
    }
  }

  const finalAmountVnd = Math.max(0, subtotalBeforeCoupon - couponDiscountVnd);

  return {
    planCode,
    cycleMonths,
    listAmountVnd,
    campaignActive,
    campaignLabel: campaignActive ? params.plan.campaignLabel : null,
    campaignDiscountVnd,
    cycleDiscountPct,
    cycleDiscountVnd,
    priceAfterCampaignAndCycleVnd,
    prorationCreditVnd,
    couponValid,
    couponRejectionCode,
    couponRejectionMessage,
    couponDiscountVnd,
    finalAmountVnd,
    isInstantZeroActivation: planCode !== 'FREE' && finalAmountVnd === 0,
  };
}

function computeRawCouponDiscount(c: CouponShape, baseVnd: number): number {
  if (baseVnd <= 0) return 0;
  if (c.discountType.toUpperCase() === 'PERCENTAGE') {
    const pct = Math.max(0, Math.min(100, c.discountValue));
    let raw = Math.floor((baseVnd * pct) / 100);
    if (c.maxDiscountVnd !== null && c.maxDiscountVnd !== undefined && c.maxDiscountVnd > 0) {
      raw = Math.min(raw, c.maxDiscountVnd);
    }
    return Math.min(baseVnd, raw);
  }
  return Math.min(baseVnd, Math.max(0, c.discountValue));
}

/**
 * Smart 2-Band Surplus Resolution (Spec v2.1 Case #6):
 * - Band A (0 < surplus <= 2 * referenceCycleVnd): Customer can 1-click convert to +N days OR request refund.
 * - Band B (surplus > 2 * referenceCycleVnd, e.g. extra-zero typo 990k / 2.49M): Locks day conversion, prompts safe refund.
 */
export function classifyOverpaymentSurplus(params: {
  finalAmountVnd: number;
  totalPaidAmountVnd: number;
  referenceCycleVnd: number;
  cycleMonths: number;
}): {
  surplusVnd: number;
  surplusBand: SurplusBand;
  proRataExtendDays: number;
} {
  const surplusVnd = Math.max(0, params.totalPaidAmountVnd - params.finalAmountVnd);
  if (surplusVnd <= 0) {
    return { surplusVnd: 0, surplusBand: 'NONE', proRataExtendDays: 0 };
  }
  const refVnd = Math.max(10_000, params.referenceCycleVnd || params.finalAmountVnd || 99_000);
  const threshold = 2 * refVnd;
  if (surplusVnd <= threshold) {
    const cycleDays = Math.max(30, (params.cycleMonths || 1) * 30);
    const proRataExtendDays = Math.max(1, Math.floor((surplusVnd / refVnd) * cycleDays));
    return {
      surplusVnd,
      surplusBand: 'SELF_SERVICE_EXTEND',
      proRataExtendDays,
    };
  }
  return {
    surplusVnd,
    surplusBand: 'HIGH_VALUE_LOCKED',
    proRataExtendDays: 0,
  };
}

export function resolveSeasonForMonth(ictMonth: number): SeasonKey {
  if (ictMonth >= 1 && ictMonth <= 3) return 'SPRING';
  if (ictMonth >= 4 && ictMonth <= 6) return 'SUMMER';
  if (ictMonth >= 7 && ictMonth <= 9) return 'AUTUMN';
  return 'WINTER';
}

export interface CtaAtmosphereResolution {
  sceneKey: CtaSceneKey;
  season: SeasonKey;
  regionLabel: 'TP.HCM' | 'Hà Nội';
  isRainy: boolean;
  temperatureC: number | null;
  headlineVi: string;
  sublineVi: string;
}

const VALID_SCENE_OVERRIDES = new Set<CtaSceneKey>([
  'GOLDEN_MORNING_SKY',
  'CERULEAN_NOON_SKY',
  'AMBER_SUNSET_SKY',
  'VELVET_STARLIGHT_NIGHT',
  'MISTY_RAIN_GLASS',
  'FESTIVE_ROYAL_GLASS',
  'MINERAL_FROST_GLASS',
  'CHAMPAGNE_DUSK_GLASS',
  'OBSIDIAN_AURA_GLASS',
  'EMERALD_ACCUMULATION_GLASS',
]);

export function resolveCtaAtmosphere(params: {
  ctaThemeOverride?: string | null;
  isRainy?: boolean;
  temperatureC?: number | null;
  regionLabel?: 'TP.HCM' | 'Hà Nội';
  now?: Date;
}): CtaAtmosphereResolution {
  const now = params.now ?? new Date();
  const { ictHour, ictMonth } = resolveIctWeekWindow(now);
  const ictShifted = new Date(now.getTime() + ICT_OFFSET_MS);
  const ictMinutes = ictHour * 60 + ictShifted.getUTCMinutes();
  const season = resolveSeasonForMonth(ictMonth);
  const regionLabel = params.regionLabel ?? 'TP.HCM';
  const isRainy = Boolean(params.isRainy);
  const temperatureC = typeof params.temperatureC === 'number' ? params.temperatureC : null;

  const rawOverride = (params.ctaThemeOverride ?? '').trim().toUpperCase();
  let sceneKey: CtaSceneKey;

  if (rawOverride === 'FESTIVE' || rawOverride === 'TET') {
    sceneKey = 'FESTIVE_ROYAL_GLASS';
  } else if (rawOverride === 'RAIN') {
    sceneKey = 'MISTY_RAIN_GLASS';
  } else if (VALID_SCENE_OVERRIDES.has(rawOverride as CtaSceneKey)) {
    sceneKey = rawOverride as CtaSceneKey;
  } else if (isRainy) {
    sceneKey = 'MISTY_RAIN_GLASS';
  } else if (ictMinutes >= 360 && ictMinutes < 660) {
    // 06:00 - 10:59
    sceneKey = 'GOLDEN_MORNING_SKY';
  } else if (ictMinutes >= 660 && ictMinutes < 975) {
    // 11:00 - 16:14
    sceneKey = 'CERULEAN_NOON_SKY';
  } else if (ictMinutes >= 975 && ictMinutes < 1125) {
    // 16:15 - 18:44
    sceneKey = 'AMBER_SUNSET_SKY';
  } else {
    // 18:45 - 05:59
    sceneKey = 'VELVET_STARLIGHT_NIGHT';
  }

  const copyMap: Record<CtaSceneKey, { headlineVi: string; sublineVi: string }> = {
    GOLDEN_MORNING_SKY: {
      headlineVi: 'Mở rộng năng lực nghiên cứu AIInvest',
      sublineVi: 'Đọc sâu BCTC 4 quý & danh mục không đứt mạch suốt phiên giao dịch',
    },
    CERULEAN_NOON_SKY: {
      headlineVi: 'Nâng tầm hạn mức phân tích chuyên sâu',
      sublineVi: 'Soi sâu báo cáo tài chính, lợi thế cạnh tranh & định giá liên tục',
    },
    AMBER_SUNSET_SKY: {
      headlineVi: 'Tổng kết danh mục & chuẩn bị kịch bản phiên tới',
      sublineVi: 'Mở rộng hạn mức nhiều lần để phân tích trọn danh mục không giới hạn nhịp',
    },
    VELVET_STARLIGHT_NIGHT: {
      headlineVi: 'Lọc cổ phiếu chuyên sâu không giới hạn nhịp',
      sublineVi: 'Mở rộng hạn mức nghiên cứu để duy trì mạch suy luận đa tầng liên tục',
    },
    MISTY_RAIN_GLASS: {
      headlineVi: 'Tập trung nghiên cứu sâu toàn danh mục',
      sublineVi: 'Hạn mức nghiên cứu mở rộng cho phiên phân tích BCTC & vĩ mô liền mạch',
    },
    FESTIVE_ROYAL_GLASS: {
      headlineVi: 'Ưu đãi đặc biệt mùa sự kiện',
      sublineVi: 'Mở rộng toàn diện hạn mức nghiên cứu AIInvest Pro & Premium',
    },
    MINERAL_FROST_GLASS: {
      headlineVi: 'Nâng cấp năng lực phân tích định chế',
      sublineVi: 'Hạn mức nghiên cứu lớn hơn nhiều lần cho quyết định đầu tư nhất quán',
    },
    CHAMPAGNE_DUSK_GLASS: {
      headlineVi: 'Hạn mức chuyên sâu cho nhà đầu tư tích sản',
      sublineVi: 'Phân tích BCTC đa quý, so sánh ngành và kiểm định luận điểm liền mạch',
    },
    OBSIDIAN_AURA_GLASS: {
      headlineVi: 'Năng lực nghiên cứu AI ở cường độ tối đa',
      sublineVi: 'Duy trì nhịp phân tích liên tục cho toàn bộ danh mục theo dõi của bạn',
    },
    EMERALD_ACCUMULATION_GLASS: {
      headlineVi: 'Tăng tốc nghiên cứu doanh nghiệp bền vững',
      sublineVi: 'Mở rộng hạn mức nhiều lần với thanh toán VietQR một lần, kích hoạt tức thì',
    },
  };

  return {
    sceneKey,
    season,
    regionLabel,
    isRainy,
    temperatureC,
    ...copyMap[sceneKey],
  };
}
