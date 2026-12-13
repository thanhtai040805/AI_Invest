/**
 * F4: L4 Institutional Structured Weekly & Event-Driven Digests
 * Rendered deterministically by code from live PostgreSQL tables:
 * - FOREIGN_FLOW (Fri 16:00 ICT): Sector Rotation + Foreign Flow + Domestic-Foreign Divergence + Macro
 * - INSIDER_DIGEST (Sat 09:30 ICT): Completed Insider Trades (ESOP/Cluster, Plan %, Exit %, 52W) + Upcoming Plans Radar
 * - DIVIDEND_CALENDAR (Sun 19:00 ICT): Cash Dividend + Stock Dividend + Rights + Last Cum-Date + Dividend-Trap Filter
 * - EARNINGS_RADAR (Wed 20:00 ICT, Event-Driven >=10 filings/7d): Quality Beat vs Earnings-Quality Divergence (FCF/Beneish)
 *
 * STRICT Q9 BOUNDARY: Never reads AI War Room tables or logs.
 * The LLM NEVER edits or recomputes table rows — it only writes verified intro, question & poll options.
 */

import prisma from '../../config/database';
import {
  xkiroCommunityLlmService,
  type XkiroCommunityLlmService,
} from '../../services/xkiroCommunityLlm.service';
import { ratioDecimalToPct } from './communityEngagement.service';
import {
  createFactsBuilder,
  formatVnDecimal,
  formatVnInteger,
  formatVnSignedPct,
  type FactItem,
} from './ai/factsPacket';
import {
  communityDigestIntroPromptV1,
  type DigestKind,
} from './ai/prompts/digestIntro.v1';
import { stripFactTagsForDisplay, verifyAiText } from './ai/verifier';

export interface InsiderTradeRowInput {
  symbol: string;
  traderName: string;
  traderPosition: string;
  relatedManPosition?: string | null;
  tradeType: string;
  quantity: number;
  closeVnd: number;
  tradeDate?: string | null;
  beforeVolume?: number | null;
  afterVolume?: number | null;
  ownershipPct?: number | null;
  planBuyVolume?: number | null;
  planSellVolume?: number | null;
  close52wHigh?: number | null;
  pe?: number | null;
}

export interface UpcomingInsiderPlanInput {
  symbol: string;
  traderName: string;
  traderPosition: string;
  tradeType: 'BUY' | 'SELL';
  planVolume: number;
  closeVnd: number;
  planEndDate: string;
}

export interface InsiderDigestContext {
  periodLabel?: string;
  upcomingPlans?: UpcomingInsiderPlanInput[];
}

export interface DividendRowInput {
  symbol: string;
  actionType: string;
  valueVnd?: number | null;
  ratioPct?: number | null;
  closeVnd: number;
  actionDate?: string | null;
  recordDate: string;
  isVn30?: boolean;
  ret20dPct?: number | null;
  fcfYieldPct?: number | null;
  debtEquity?: number | null;
  roePct?: number | null;
  pe?: number | null;
}

export interface DividendDigestContext {
  periodLabel?: string;
}

export interface ForeignFlowRowInput {
  symbol: string;
  net5dBil: number;
  avg20dBil: number;
  buyDays5d?: number | null;
  sellDays5d?: number | null;
  maxSingleDaySharePct?: number | null;
  liquiditySharePct?: number | null;
  priceRet5dPct?: number | null;
  ownershipPct?: number | null;
  industry?: string | null;
}

export interface SectorRotationRowInput {
  industry: string;
  ret5dPct: number;
  stockCount: number;
}

export interface ForeignMarketContext {
  periodLabel?: string;
  vniClose?: number | null;
  vniRet5dPct?: number | null;
  breadthAboveMa50Pct?: number | null;
  usdVnd?: number | null;
  dxy?: number | null;
  topSectors?: SectorRotationRowInput[];
  bottomSectors?: SectorRotationRowInput[];
}

export interface EarningsRadarRowInput {
  symbol: string;
  industry?: string | null;
  publishedDate: string;
  ratioDate: string;
  yoyRevenuePct: number | null;
  yoyEarningsPct: number | null;
  roePct: number | null;
  grossMarginPct: number | null;
  pe: number | null;
  fcfYieldPct: number | null;
  debtEquity: number | null;
  beneishStatus?: string | null;
  beneishMScore?: number | null;
  marketCapBil?: number | null;
}

export interface EarningsRadarContext {
  periodLabel?: string;
  totalPublishedCount?: number;
}

export interface BuiltDigestTable {
  digestType: DigestKind;
  headline: string;
  periodLabel?: string;
  sourceNote?: string;
  symbols: string[];
  markdownTable: string;
  facts: FactItem[];
  rowCount: number;
  fallbackPollOptions?: string[];
}

export interface QueryDigestOptions {
  lookbackDays?: number;
  allowStaleForEval?: boolean;
  minPublishedCount?: number;
}

const POLL_ADVICE_BLOCK_RE = /\b(mua ngay|nên mua|nên bán|bán ngay|chắc chắn|x2|x3|full margin|all-in)\b/i;

function normalizeCloseVnd(raw: number | null | undefined): number {
  const n = Number(raw ?? 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n < 1000 ? n * 1000 : n;
}

function toIsoDate(val: Date | string | null | undefined): string {
  if (!val) return '';
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

export function formatDdMm(isoDate: string): string {
  const m = (isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate || '';
  return `${m[3]}/${m[2]}`;
}

export function formatPeriodRange(startIso?: string | null, endIso?: string | null): string | undefined {
  const s = startIso ? formatDdMm(startIso) : '';
  const e = endIso ? formatDdMm(endIso) : '';
  if (s && e) return s === e ? e : `${s} – ${e}`;
  return e || s || undefined;
}

/**
 * Computes the last Vietnam trading day strictly BEFORE `isoDate` (skipping Sat/Sun).
 * Given ex-dividend date (action_date / GDKHQ), returns the final day investors must buy to receive rights.
 */
export function previousVnTradingDay(isoDate: string): string {
  const m = (isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  d.setUTCDate(d.getUTCDate() - 1);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) {
    d.setUTCDate(d.getUTCDate() - 1);
  }
  return d.toISOString().slice(0, 10);
}

function positionWeight(pos: string): number {
  const lower = (pos || '').toLowerCase();
  if (lower.includes('chủ tịch') || lower.includes('tổng giám đốc') || lower.includes('tgđ')) return 3;
  if (lower.includes('phó tổng') || lower.includes('hđqt') || lower.includes('giám đốc tài chính')) return 2;
  return 1;
}

function isInstitutionalTrader(name: string): boolean {
  return /(công ty|ctcp|tnhh|quỹ|tập đoàn|ngân hàng|tổng công ty|investment|fund|capital|holdings)/i.test(
    name || '',
  );
}

function truncateCell(s: string, maxLen = 36): string {
  const clean = (s || '').replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trim()}…`;
}

function sanitizePollOptions(raw: string[] | undefined, fallback: string[] = []): string[] {
  const clean = Array.from(
    new Set(
      (raw ?? [])
        .map((o) => o.replace(/\s+/g, ' ').trim().slice(0, 56))
        .filter((o) => o.length >= 2 && !POLL_ADVICE_BLOCK_RE.test(o)),
    ),
  ).slice(0, 3);
  if (clean.length >= 2) return clean;
  return fallback.slice(0, 3);
}

/**
 * Pure builder #1: Institutional Weekly Insider Trading Digest
 * - Enforces |net value| >= minNetBilVnd (default 5B VND), top 5 buy & top 5 sell.
 * - Detects same-day executive clusters (>= 3 buyers on same date -> ESOP/restructuring flag),
 *   plan completion %, full/heavy exits (after_volume), institutional vs executive role,
 *   52W high discount, and optional Upcoming Registered Plans Radar.
 */
export function buildInsiderDigestTable(
  rows: InsiderTradeRowInput[],
  minNetBilVnd = 5,
  context: InsiderDigestContext = {},
): BuiltDigestTable | null {
  const bySymbol = new Map<
    string,
    {
      symbol: string;
      netShares: number;
      netBilVnd: number;
      leadTrader: string;
      leadPosition: string;
      leadWeight: number;
      leadIsRelated: boolean;
      leadIsOrg: boolean;
      txCount: number;
      buyTradersByDate: Map<string, Set<string>>;
      planTotal: number;
      executedWithPlan: number;
      maxExitPct: number | null;
      fullExit: boolean;
      closeVnd: number;
      close52wHigh: number | null;
      pe: number | null;
      minDate: string;
      maxDate: string;
    }
  >();

  for (const r of rows) {
    if (!r.symbol || !Number.isFinite(r.quantity) || r.quantity <= 0 || r.closeVnd <= 0) continue;
    const sym = r.symbol.toUpperCase();
    const tUpper = (r.tradeType || '').toUpperCase();
    const isBuy = tUpper.includes('BUY') || tUpper.includes('MUA');
    const isSell = tUpper.includes('SELL') || tUpper.includes('BÁN') || tUpper.includes('BAN');
    if (!isBuy && !isSell) continue;

    const signedShares = isBuy ? r.quantity : -r.quantity;
    const signedBil = (signedShares * r.closeVnd) / 1e9;
    const isRelated = Boolean(r.relatedManPosition && r.relatedManPosition.trim());
    const isOrg = isInstitutionalTrader(r.traderName);
    const posLabel = isRelated
      ? `NLQ ${r.relatedManPosition!.trim()}`
      : r.traderPosition?.trim() || (isOrg ? 'Tổ chức nội bộ' : 'Người nội bộ');
    const w = isOrg ? 2 : positionWeight(posLabel);
    const dt = (r.tradeDate || '').slice(0, 10);

    const planVol = isBuy ? Number(r.planBuyVolume ?? 0) : Number(r.planSellVolume ?? 0);
    const beforeVol = r.beforeVolume != null ? Number(r.beforeVolume) : null;
    const afterVol = r.afterVolume != null ? Number(r.afterVolume) : null;
    const exitPct =
      isSell && beforeVol != null && beforeVol > 0 ? Math.min(100, (r.quantity / beforeVol) * 100) : null;
    const isFullExit = Boolean(isSell && beforeVol != null && beforeVol > 0 && afterVol === 0);

    let existing = bySymbol.get(sym);
    if (!existing) {
      existing = {
        symbol: sym,
        netShares: signedShares,
        netBilVnd: signedBil,
        leadTrader: r.traderName || 'Người nội bộ',
        leadPosition: posLabel,
        leadWeight: w,
        leadIsRelated: isRelated,
        leadIsOrg: isOrg,
        txCount: 1,
        buyTradersByDate: new Map(),
        planTotal: planVol > 0 ? planVol : 0,
        executedWithPlan: planVol > 0 ? r.quantity : 0,
        maxExitPct: exitPct,
        fullExit: isFullExit,
        closeVnd: r.closeVnd,
        close52wHigh: r.close52wHigh ?? null,
        pe: r.pe ?? null,
        minDate: dt,
        maxDate: dt,
      };
      bySymbol.set(sym, existing);
    } else {
      existing.netShares += signedShares;
      existing.netBilVnd += signedBil;
      existing.txCount += 1;
      if (planVol > 0) {
        existing.planTotal += planVol;
        existing.executedWithPlan += r.quantity;
      }
      if (exitPct != null && (existing.maxExitPct == null || exitPct > existing.maxExitPct)) {
        existing.maxExitPct = exitPct;
      }
      if (isFullExit) existing.fullExit = true;
      if (dt) {
        if (!existing.minDate || dt < existing.minDate) existing.minDate = dt;
        if (!existing.maxDate || dt > existing.maxDate) existing.maxDate = dt;
      }
      if (w > existing.leadWeight) {
        existing.leadTrader = r.traderName || existing.leadTrader;
        existing.leadPosition = posLabel;
        existing.leadWeight = w;
        existing.leadIsRelated = isRelated;
        existing.leadIsOrg = isOrg;
      }
    }

    if (isBuy && dt) {
      const set = existing.buyTradersByDate.get(dt) ?? new Set<string>();
      set.add((r.traderName || 'unknown').toLowerCase());
      existing.buyTradersByDate.set(dt, set);
    }
  }

  const qualifying = Array.from(bySymbol.values()).filter(
    (x) => Math.abs(x.netBilVnd) >= minNetBilVnd,
  );
  if (qualifying.length === 0) return null;

  const topBuys = qualifying
    .filter((x) => x.netBilVnd > 0)
    .sort((a, b) => b.netBilVnd - a.netBilVnd || b.leadWeight - a.leadWeight)
    .slice(0, 5);
  const topSells = qualifying
    .filter((x) => x.netBilVnd < 0)
    .sort((a, b) => a.netBilVnd - b.netBilVnd || b.leadWeight - a.leadWeight)
    .slice(0, 5);
  const combined = [...topBuys, ...topSells];

  let globalMinDate = '';
  let globalMaxDate = '';
  let esopClusterCount = 0;
  let fullExitCount = 0;

  const enrichedRows = combined.map((row) => {
    if (row.minDate && (!globalMinDate || row.minDate < globalMinDate)) globalMinDate = row.minDate;
    if (row.maxDate && (!globalMaxDate || row.maxDate > globalMaxDate)) globalMaxDate = row.maxDate;

    let maxSameDayBuyers = 0;
    for (const s of row.buyTradersByDate.values()) {
      if (s.size > maxSameDayBuyers) maxSameDayBuyers = s.size;
    }
    const isBuy = row.netShares > 0;
    const isEsopCluster = isBuy && maxSameDayBuyers >= 3;
    if (isEsopCluster) esopClusterCount += 1;
    if (!isBuy && (row.fullExit || (row.maxExitPct != null && row.maxExitPct >= 80))) {
      fullExitCount += 1;
    }

    let natureLabel: string;
    if (isEsopCluster) {
      natureLabel = `Mua · Cụm ${maxSameDayBuyers} người (Nghi ESOP)`;
    } else if (isBuy && row.leadIsOrg) {
      natureLabel = 'Mua · Tổ chức nội bộ';
    } else if (isBuy && row.leadWeight >= 2 && !row.leadIsRelated) {
      natureLabel = 'Mua · Lãnh đạo trực tiếp';
    } else if (isBuy) {
      natureLabel = 'Mua · Nội bộ / NLQ';
    } else if (row.fullExit) {
      natureLabel = 'Bán · Thoái sạch';
    } else if (row.maxExitPct != null && row.maxExitPct >= 80) {
      natureLabel = `Bán · Thoái ${Math.round(row.maxExitPct)}%`;
    } else if (row.maxExitPct != null && row.maxExitPct <= 15) {
      natureLabel = 'Bán · Tỷ trọng nhỏ';
    } else if (row.leadIsOrg) {
      natureLabel = 'Bán · Tổ chức cơ cấu';
    } else {
      natureLabel = 'Bán · Nội bộ / NLQ';
    }

    const detailParts: string[] = [];
    if (row.planTotal > 0) {
      const pct = Math.min(100, Math.round((row.executedWithPlan / row.planTotal) * 100));
      detailParts.push(`Khớp ${pct}% KH`);
    }
    if (row.close52wHigh != null && row.close52wHigh > row.closeVnd && row.close52wHigh <= row.closeVnd * 4.5) {
      const disc = ((row.closeVnd - row.close52wHigh) / row.close52wHigh) * 100;
      if (disc <= -5 && disc >= -75) {
        detailParts.push(`${formatVnDecimal(disc, 0)}% đỉnh 52T`);
      }
    } else if (row.pe != null && row.pe > 0 && row.pe < 120) {
      detailParts.push(`P/E ${formatVnDecimal(row.pe, 1)}x`);
    }

    return {
      ...row,
      isBuy,
      isEsopCluster,
      natureLabel,
      contextCol: detailParts.length > 0 ? detailParts.join(' · ') : '—',
    };
  });

  const upcomingQualifying = (context.upcomingPlans ?? [])
    .map((u) => ({
      ...u,
      symbol: u.symbol.toUpperCase(),
      estBilVnd: (u.planVolume * u.closeVnd) / 1e9,
    }))
    .filter((u) => u.planVolume > 0 && u.estBilVnd >= minNetBilVnd)
    .sort((a, b) => b.estBilVnd - a.estBilVnd)
    .slice(0, 5);

  const fb = createFactsBuilder();
  fb.add({
    label: 'Số mã đạt ngưỡng giao dịch nội bộ nổi bật',
    numericValue: enrichedRows.length,
    displayValue: `${enrichedRows.length} mã`,
    source: 'insider_trades',
  });
  const totalBuyBil = topBuys.reduce((s, r) => s + r.netBilVnd, 0);
  const totalSellBil = Math.abs(topSells.reduce((s, r) => s + r.netBilVnd, 0));
  if (totalBuyBil > 0) {
    fb.add({
      label: 'Tổng giá trị mua ròng nhóm dẫn đầu',
      numericValue: Number(totalBuyBil.toFixed(1)),
      displayValue: `${formatVnDecimal(totalBuyBil, 1)} tỷ đ`,
      unit: 'tỷ VND',
      source: 'insider_trades',
    });
  }
  if (totalSellBil > 0) {
    fb.add({
      label: 'Tổng giá trị bán ròng nhóm dẫn đầu',
      numericValue: Number(totalSellBil.toFixed(1)),
      displayValue: `${formatVnDecimal(totalSellBil, 1)} tỷ đ`,
      unit: 'tỷ VND',
      source: 'insider_trades',
    });
  }
  if (esopClusterCount > 0) {
    fb.add({
      label: 'Số mã có cụm mua đồng loạt (nghi ESOP/cơ cấu)',
      numericValue: esopClusterCount,
      displayValue: `${esopClusterCount} mã`,
      source: 'insider_trades',
    });
  }
  if (fullExitCount > 0) {
    fb.add({
      label: 'Số thương vụ thoái sạch hoặc >80% lượng nắm giữ',
      numericValue: fullExitCount,
      displayValue: `${fullExitCount} mã`,
      source: 'insider_trades',
    });
  }

  const header =
    '| Mã | Đại diện & vai trò | Chiều & tính chất | KL ròng | Ước tính (tỷ đ) | Khớp KH / Vị thế |\n|---|---|---|---:|---:|---|';
  const bodyLines = enrichedRows.map((row) => {
    const qty = formatVnInteger(Math.abs(row.netShares));
    const val = formatVnDecimal(Math.abs(row.netBilVnd), 1);
    fb.add({
      label: `${row.symbol} ${row.isBuy ? 'mua' : 'bán'} ròng nội bộ (${row.natureLabel})`,
      numericValue: Number(Math.abs(row.netBilVnd).toFixed(1)),
      displayValue: `${val} tỷ đ`,
      unit: 'tỷ VND',
      source: 'insider_trades',
    });
    const who = `${truncateCell(row.leadTrader, 28)} (${truncateCell(row.leadPosition, 20)})`;
    return `| $${row.symbol} | ${who} | ${row.natureLabel} | ${qty} | ${val} | ${row.contextCol} |`;
  });

  let markdownTable = `${header}\n${bodyLines.join('\n')}`;

  if (upcomingQualifying.length > 0) {
    fb.add({
      label: 'Số kế hoạch đăng ký giao dịch lớn sắp tới hạn',
      numericValue: upcomingQualifying.length,
      displayValue: `${upcomingQualifying.length} kế hoạch`,
      source: 'insider_trades plan',
    });
    const uHead =
      '| Mã | Người đăng ký | Chiều ĐK | KL đăng ký | Ước tính (tỷ đ) | Hạn thực hiện |\n|---|---|---|---:|---:|---|';
    const uRows = upcomingQualifying.map((u) => {
      const dir = u.tradeType === 'BUY' ? 'ĐK Mua' : 'ĐK Bán';
      const val = formatVnDecimal(u.estBilVnd, 1);
      return `| $${u.symbol} | ${truncateCell(u.traderName, 26)} | ${dir} | ${formatVnInteger(u.planVolume)} | ${val} | ${formatDdMm(u.planEndDate)} |`;
    });
    markdownTable += `\n\n### Radar đăng ký sắp giao dịch\n${uHead}\n${uRows.join('\n')}`;
  }

  const periodLabel = context.periodLabel || formatPeriodRange(globalMinDate, globalMaxDate);
  const allSyms = Array.from(
    new Set([...enrichedRows.map((r) => r.symbol), ...upcomingQualifying.map((u) => u.symbol)]),
  );

  const fallbackPollOptions: string[] = [];
  if (topBuys[0]) fallbackPollOptions.push(`Tin lực mua nội bộ tại $${topBuys[0].symbol}`);
  if (topSells[0]) fallbackPollOptions.push(`Thận trọng áp lực bán ở $${topSells[0].symbol}`);
  fallbackPollOptions.push('Cần kiểm chứng thêm BCTC & định giá');

  return {
    digestType: 'INSIDER_DIGEST',
    headline: 'Soi giao dịch nội bộ: Tiền thật, cơ cấu & radar sắp tới',
    periodLabel,
    sourceNote: 'CafeF · Bảng insider_trades',
    symbols: allSyms,
    markdownTable,
    facts: fb.build(),
    rowCount: enrichedRows.length,
    fallbackPollOptions: fallbackPollOptions.slice(0, 3),
  };
}

/**
 * Pure builder #2: Upcoming Rights & Dividend-Trap Filter
 * - Supports DIVIDEND (cash VND), STOCK_DIVIDEND (ratio %), and RIGHTS (dilution ratio %).
 * - Fixes legacy STOCK_DIVIDEND VND formatting bug.
 * - Computes last cum-dividend trading day (GDKHQ - 1), 20-session pre-ex run-up, and FCF/D/E/ROE health tag.
 */
export function buildDividendCalendarTable(
  rows: DividendRowInput[],
  minYieldPct = 2.0,
  context: DividendDigestContext = {},
): BuiltDigestTable | null {
  const normalized = rows
    .map((r) => {
      const sym = (r.symbol || '').toUpperCase();
      const type = (r.actionType || 'DIVIDEND').toUpperCase();
      const valueVnd = Number(r.valueVnd ?? 0);
      const ratioPct =
        r.ratioPct != null && Number.isFinite(r.ratioPct) && r.ratioPct > 0
          ? r.ratioPct
          : null;
      const yieldPct =
        type === 'DIVIDEND' && r.closeVnd > 0 && valueVnd > 0
          ? Number(((valueVnd / r.closeVnd) * 100).toFixed(1))
          : null;

      // Exact last day to buy to receive rights:
      // action_date in corporate_actions is GDKHQ (ex-date), so buy strictly 1 trading day before action_date.
      const exDate = r.actionDate || (r.recordDate ? previousVnTradingDay(r.recordDate) : '');
      const lastCumDate = exDate ? previousVnTradingDay(exDate) : r.recordDate;

      let healthTag = 'Trung tính';
      if (type === 'RIGHTS') {
        healthTag = 'Pha loãng quyền mua';
      } else if (r.ret20dPct != null && r.ret20dPct >= 15) {
        healthTag = `Đã chạy nóng ${formatVnSignedPct(r.ret20dPct, 1)}`;
      } else if (
        type === 'DIVIDEND' &&
        ((r.fcfYieldPct != null && r.fcfYieldPct < 0) ||
          (r.debtEquity != null && r.debtEquity > 2.5))
      ) {
        healthTag = 'Lưu ý FCF âm / Nợ cao';
      } else if (
        type === 'DIVIDEND' &&
        r.fcfYieldPct != null &&
        r.fcfYieldPct > 0 &&
        (r.debtEquity == null || r.debtEquity <= 1.8) &&
        (r.roePct == null || r.roePct >= 10)
      ) {
        healthTag = 'Dòng tiền khỏe';
      } else if (type === 'STOCK_DIVIDEND') {
        healthTag = 'Chia CP tăng vốn';
      }

      const sortScore =
        type === 'DIVIDEND'
          ? (yieldPct ?? 0) * 10 + (r.isVn30 ? 5 : 0)
          : type === 'RIGHTS'
            ? (ratioPct ?? 0) * 0.4 + (r.isVn30 ? 15 : 5)
            : (ratioPct ?? 0) * 0.35 + (r.isVn30 ? 10 : 0);

      return {
        ...r,
        symbol: sym,
        actionType: type,
        valueVnd,
        ratioPct,
        yieldPct,
        lastCumDate,
        healthTag,
        sortScore,
      };
    })
    .filter((r) => {
      if (!r.symbol || !r.recordDate) return false;
      if (r.actionType === 'DIVIDEND') {
        return (r.yieldPct ?? 0) >= minYieldPct || Boolean(r.isVn30);
      }
      if (r.actionType === 'STOCK_DIVIDEND' || r.actionType === 'RIGHTS') {
        return (r.ratioPct ?? 0) >= 10 || Boolean(r.isVn30);
      }
      return false;
    })
    .sort((a, b) => b.sortScore - a.sortScore);

  const cashPool = normalized
    .filter((r) => r.actionType === 'DIVIDEND')
    .sort((a, b) => b.sortScore - a.sortScore);
  const nonCashPool = normalized
    .filter((r) => r.actionType === 'RIGHTS' || r.actionType === 'STOCK_DIVIDEND')
    .sort((a, b) => {
      const aRights = a.actionType === 'RIGHTS' ? 1 : 0;
      const bRights = b.actionType === 'RIGHTS' ? 1 : 0;
      if (aRights !== bRights) return bRights - aRights;
      return b.sortScore - a.sortScore;
    });
  const selectedNonCash = nonCashPool.slice(0, 2);
  const selectedCash = cashPool.slice(0, 10 - selectedNonCash.length);
  const selected = [...selectedCash, ...selectedNonCash].sort((a, b) => b.sortScore - a.sortScore);

  if (selected.length === 0) return null;

  const cashList = selected.filter((r) => r.actionType === 'DIVIDEND');
  const rightsList = selected.filter((r) => r.actionType === 'RIGHTS');
  const healthyCount = selected.filter((r) => r.healthTag === 'Dòng tiền khỏe').length;
  const cautionCount = selected.filter(
    (r) =>
      r.healthTag.startsWith('Lưu ý') ||
      r.healthTag.startsWith('Đã chạy nóng') ||
      r.healthTag === 'Pha loãng quyền mua',
  ).length;
  const neutralCount = Math.max(0, selected.length - healthyCount - cautionCount);

  const fb = createFactsBuilder();
  fb.add({
    label: 'Tổng số sự kiện chốt quyền đáng chú ý trong bảng',
    numericValue: selected.length,
    displayValue: `${selected.length} mã`,
    source: 'corporate_actions',
  });
  if (cashList.length > 0) {
    const topCash = cashList.slice().sort((a, b) => (b.yieldPct ?? 0) - (a.yieldPct ?? 0))[0];
    if (topCash?.yieldPct != null) {
      fb.add({
        label: `Tỉ suất cổ tức tiền mặt cao nhất (${topCash.symbol})`,
        numericValue: topCash.yieldPct,
        displayValue: `${formatVnDecimal(topCash.yieldPct, 1)}%`,
        unit: '%',
        source: 'corporate_actions',
      });
    }
  }
  if (rightsList.length > 0) {
    fb.add({
      label: 'Số doanh nghiệp phát hành quyền mua pha loãng',
      numericValue: rightsList.length,
      displayValue: `${rightsList.length} mã`,
      source: 'corporate_actions',
    });
  }
  if (healthyCount > 0) {
    fb.add({
      label: 'Số mã đạt chuẩn dòng tiền khỏe (FCF dương, nợ kiểm soát)',
      numericValue: healthyCount,
      displayValue: `${healthyCount} mã`,
      source: 'financial_ratios',
    });
  }
  if (cautionCount > 0) {
    fb.add({
      label: 'Số mã bị gắn cờ rủi ro (chạy nóng / FCF âm / pha loãng)',
      numericValue: cautionCount,
      displayValue: `${cautionCount} mã`,
      source: 'financial_ratios + market_data_daily',
    });
  }
  if (neutralCount > 0) {
    fb.add({
      label: 'Số mã còn lại ở trạng thái sức khỏe tài chính trung tính',
      numericValue: neutralCount,
      displayValue: `${neutralCount} mã`,
      source: 'financial_ratios',
    });
  }

  const dates = selected.map((r) => r.recordDate).filter(Boolean).sort();
  const periodLabel = context.periodLabel || formatPeriodRange(dates[0], dates[dates.length - 1]);

  const header =
    '| Mã | Loại quyền | Mức chia / Tỉ lệ | Mua cuối (GDKHQ-1) | Giá 20p | Sức khỏe TC |\n|---|---|---:|---|---:|---|';
  const bodyLines = selected.map((r) => {
    let typeLabel = 'Tiền mặt';
    let payoutLabel = `${formatVnInteger(r.valueVnd)} đ (${formatVnDecimal(r.yieldPct ?? 0, 1)}%)`;
    if (r.actionType === 'STOCK_DIVIDEND') {
      typeLabel = 'CP thưởng';
      payoutLabel = `Tỉ lệ ${formatVnDecimal(r.ratioPct ?? 0, 1)}%`;
    } else if (r.actionType === 'RIGHTS') {
      typeLabel = 'Quyền mua';
      payoutLabel = `Pha loãng ${formatVnDecimal(r.ratioPct ?? 0, 1)}%`;
    }
    const ret20Str = r.ret20dPct != null ? formatVnSignedPct(r.ret20dPct, 1) : '—';
    const buyDeadline = formatDdMm(r.lastCumDate || r.recordDate);
    return `| $${r.symbol} | ${typeLabel} | ${payoutLabel} | ${buyDeadline} | ${ret20Str} | ${r.healthTag} |`;
  });

  const topSym = selected[0]?.symbol;
  const fallbackPollOptions = [
    topSym ? `Lăn chốt nhận quyền $${topSym}` : 'Giữ lăn chốt nhận cổ tức tiền mặt',
    'Chốt trước GDKHQ tránh điều chỉnh giá',
    'Chỉ chọn mã FCF dương, bỏ qua quyền mua',
  ];

  return {
    digestType: 'DIVIDEND_CALENDAR',
    headline: 'Lịch chốt quyền & lọc "bẫy cổ tức" tuần tới',
    periodLabel,
    sourceNote: 'corporate_actions · financial_ratios',
    symbols: Array.from(new Set(selected.map((r) => r.symbol))),
    markdownTable: `${header}\n${bodyLines.join('\n')}`,
    facts: fb.build(),
    rowCount: selected.length,
    fallbackPollOptions,
  };
}

/**
 * Pure builder #3: Weekly Flow & Sector Rotation Digest
 * - Enforces |net5d| >= minAbsNetBil (default 30B VND).
 * - Adds 5-session consistency streak, % of 5d liquidity, 5d stock return,
 *   Domestic-Foreign Divergence detection, and optional Sector Rotation secondary table.
 */
export function buildForeignFlowDigestTable(
  rows: ForeignFlowRowInput[],
  minAbsNetBil = 30,
  context: ForeignMarketContext = {},
): BuiltDigestTable | null {
  const qualifying = rows
    .map((r) => ({ ...r, symbol: r.symbol.toUpperCase() }))
    .filter((r) => Math.abs(r.net5dBil) >= minAbsNetBil);
  if (qualifying.length === 0) return null;

  const topBuys = qualifying
    .filter((r) => r.net5dBil > 0)
    .sort((a, b) => b.net5dBil - a.net5dBil)
    .slice(0, 5);
  const topSells = qualifying
    .filter((r) => r.net5dBil < 0)
    .sort((a, b) => a.net5dBil - b.net5dBil)
    .slice(0, 5);
  const combined = [...topBuys, ...topSells];

  let divergenceAbsorbCount = 0;
  const enriched = combined.map((r) => {
    const isBuy = r.net5dBil > 0;
    const streak = isBuy ? r.buyDays5d : r.sellDays5d;
    const dirStreak =
      streak != null
        ? `${isBuy ? 'Mua' : 'Bán'} ${streak}/5p`
        : isBuy
          ? 'Mua ròng'
          : 'Bán ròng';

    let signal = 'Trung tính';
    if (!isBuy && r.net5dBil <= -50 && r.priceRet5dPct != null && r.priceRet5dPct >= 1.5) {
      signal = 'Nội hấp thụ (Phân kỳ)';
      divergenceAbsorbCount += 1;
    } else if (isBuy && r.net5dBil >= 50 && r.priceRet5dPct != null && r.priceRet5dPct <= -1.5) {
      signal = 'Nội chốt lời (Phân kỳ)';
    } else if (r.maxSingleDaySharePct != null && r.maxSingleDaySharePct >= 80) {
      signal = 'Đột biến 1 phiên (ETF/TT)';
    } else if (isBuy && (r.buyDays5d ?? 0) >= 4) {
      signal = `Gom bền bỉ ${r.buyDays5d}/5p`;
    } else if (!isBuy && (r.sellDays5d ?? 0) >= 4) {
      signal = `Xả bền bỉ ${r.sellDays5d}/5p`;
    }

    return { ...r, isBuy, dirStreak, signal };
  });

  const fb = createFactsBuilder();
  if (context.vniRet5dPct != null) {
    fb.add({
      label: 'Diễn biến VN-Index 5 phiên',
      numericValue: Number(context.vniRet5dPct.toFixed(2)),
      displayValue: formatVnSignedPct(context.vniRet5dPct, 2),
      unit: '%',
      source: 'market_data_daily',
    });
  }
  if (context.breadthAboveMa50Pct != null) {
    fb.add({
      label: 'Tỉ lệ cổ phiếu trên MA50',
      numericValue: Number(context.breadthAboveMa50Pct.toFixed(1)),
      displayValue: `${formatVnDecimal(context.breadthAboveMa50Pct, 1)}%`,
      unit: '%',
      source: 'market_data_daily',
    });
  }
  const sumBuy = topBuys.reduce((s, r) => s + r.net5dBil, 0);
  const sumSell = Math.abs(topSells.reduce((s, r) => s + r.net5dBil, 0));
  if (sumBuy > 0) {
    fb.add({
      label: 'Tổng mua ròng khối ngoại nhóm dẫn đầu (5 phiên)',
      numericValue: Number(sumBuy.toFixed(1)),
      displayValue: `${formatVnDecimal(sumBuy, 1)} tỷ đ`,
      unit: 'tỷ VND',
      source: 'foreign_flow 5 phiên',
    });
  }
  if (sumSell > 0) {
    fb.add({
      label: 'Tổng bán ròng khối ngoại nhóm dẫn đầu (5 phiên)',
      numericValue: Number(sumSell.toFixed(1)),
      displayValue: `${formatVnDecimal(sumSell, 1)} tỷ đ`,
      unit: 'tỷ VND',
      source: 'foreign_flow 5 phiên',
    });
  }
  if (divergenceAbsorbCount > 0) {
    fb.add({
      label: 'Số mã phân kỳ nội hấp thụ (ngoại bán ròng nhưng giá tăng)',
      numericValue: divergenceAbsorbCount,
      displayValue: `${divergenceAbsorbCount} mã`,
      source: 'foreign_flow + market_data_daily',
    });
  }
  if (context.usdVnd != null && context.usdVnd > 0) {
    fb.add({
      label: 'Tỉ giá USD/VND tham chiếu',
      numericValue: Math.round(context.usdVnd),
      displayValue: `${formatVnInteger(context.usdVnd)} đ`,
      unit: 'VND/USD',
      source: 'macro_indicators',
    });
  }

  const highlightRows = Array.from(
    new Map(
      [
        ...enriched.filter((r) => r.isBuy).slice(0, 2),
        ...enriched.filter((r) => !r.isBuy).slice(0, 2),
        ...enriched.filter((r) => r.signal.includes('Nội hấp thụ')).slice(0, 2),
        ...enriched.filter((r) => r.signal.includes('Nội chốt lời')).slice(0, 1),
      ].map((r) => [r.symbol, r]),
    ).values(),
  );
  for (const r of highlightRows) {
    const retNote = r.priceRet5dPct != null ? `, giá 5p ${formatVnSignedPct(r.priceRet5dPct, 1)}` : '';
    fb.add({
      label: `${r.symbol} ${r.isBuy ? 'khối ngoại mua ròng' : 'khối ngoại bán ròng'} 5 phiên (${r.signal})`,
      numericValue: Number(Math.abs(r.net5dBil).toFixed(1)),
      displayValue: `${formatVnDecimal(Math.abs(r.net5dBil), 1)} tỷ đ${retNote}`,
      unit: 'tỷ VND',
      source: 'foreign_flow 5 phiên',
    });
  }

  const hasEnrichedCols = enriched.some(
    (r) => r.liquiditySharePct != null || r.priceRet5dPct != null || r.buyDays5d != null,
  );

  let markdownTable: string;
  if (hasEnrichedCols) {
    const header =
      '| Mã | Chiều & chuỗi | Ròng 5p (tỷ đ) | % GTGD 5p | Giá 5p | Tín hiệu |\n|---|---|---:|---:|---:|---|';
    const bodyLines = enriched.map((r) => {
      const netStr = `${r.net5dBil > 0 ? '+' : ''}${formatVnDecimal(r.net5dBil, 1)}`;
      const liqStr =
        r.liquiditySharePct != null ? `${formatVnDecimal(r.liquiditySharePct, 1)}%` : '—';
      const retStr = r.priceRet5dPct != null ? formatVnSignedPct(r.priceRet5dPct, 1) : '—';
      return `| $${r.symbol} | ${r.dirStreak} | ${netStr} | ${liqStr} | ${retStr} | ${r.signal} |`;
    });
    markdownTable = `${header}\n${bodyLines.join('\n')}`;
  } else {
    const header =
      '| Mã | Chiều 5 phiên | Ròng 5 phiên (tỷ đ) | TB 20 phiên / tuần (tỷ đ) |\n|---|---|---:|---:|';
    const bodyLines = enriched.map((r) => {
      const dir = r.net5dBil > 0 ? 'Mua ròng' : 'Bán ròng';
      return `| $${r.symbol} | ${dir} | ${r.net5dBil > 0 ? '+' : ''}${formatVnDecimal(r.net5dBil, 1)} | ${r.avg20dBil > 0 ? '+' : ''}${formatVnDecimal(r.avg20dBil, 1)} |`;
    });
    markdownTable = `${header}\n${bodyLines.join('\n')}`;
  }

  const sectorRows = [
    ...(context.topSectors ?? []).slice(0, 3).map((s) => ({
      ...s,
      tier:
        s.ret5dPct > 0
          ? 'Dẫn sóng'
          : context.vniRet5dPct != null && s.ret5dPct > context.vniRet5dPct
            ? 'Giữ nhịp tốt hơn VNI'
            : 'Kháng giảm',
    })),
    ...(context.bottomSectors ?? []).slice(0, 3).map((s) => ({
      ...s,
      tier: s.ret5dPct < 0 ? 'Tụt hậu' : 'Yếu hơn thị trường',
    })),
  ];
  if (sectorRows.length > 0) {
    const topSec = context.topSectors?.[0];
    if (topSec) {
      fb.add({
        label: `Nhóm ngành dẫn đầu tuần (${topSec.industry})`,
        numericValue: Number(topSec.ret5dPct.toFixed(1)),
        displayValue: formatVnSignedPct(topSec.ret5dPct, 1),
        unit: '%',
        source: 'market_data_daily',
      });
    }
    const botSec = context.bottomSectors?.[0];
    if (botSec) {
      fb.add({
        label: `Nhóm ngành giảm sâu nhất tuần (${botSec.industry})`,
        numericValue: Number(botSec.ret5dPct.toFixed(1)),
        displayValue: formatVnSignedPct(botSec.ret5dPct, 1),
        unit: '%',
        source: 'market_data_daily',
      });
    }
    const sHead = '| Nhóm ngành | Diễn biến 5p | Số mã | Vị thế |\n|---|---:|---:|---|';
    const sBody = sectorRows.map(
      (s) =>
        `| ${truncateCell(s.industry, 24)} | ${formatVnSignedPct(s.ret5dPct, 1)} | ${s.stockCount} | ${s.tier} |`,
    );
    markdownTable += `\n\n### Xoay tua Nhóm ngành nổi bật (5 phiên)\n${sHead}\n${sBody.join('\n')}`;
  }

  const fallbackPollOptions =
    context.topSectors && context.topSectors.length >= 2
      ? [
          `${truncateCell(context.topSectors[0].industry, 32)} tiếp tục dẫn sóng`,
          `${truncateCell(context.topSectors[1].industry, 32)} hút tiền xoay tua`,
          'Tiền xoay về nhóm phòng thủ / cổ tức',
        ]
      : [
          'Lực cầu nội đủ sức cân khối ngoại',
          'Áp lực bán ròng ngoại sẽ kìm chỉ số',
          'Thị trường đi ngang chờ vĩ mô mới',
        ];

  return {
    digestType: 'FOREIGN_FLOW',
    headline: 'Dòng tiền tuần: Sóng ngành, khối ngoại & phân kỳ nội–ngoại',
    periodLabel: context.periodLabel,
    sourceNote: 'foreign_flow · market_data_daily · macro',
    symbols: enriched.map((r) => r.symbol),
    markdownTable,
    facts: fb.build(),
    rowCount: enriched.length,
    fallbackPollOptions: fallbackPollOptions.slice(0, 3),
  };
}

/**
 * Pure builder #4 (Event-Driven): Earnings Season Quality Radar
 * - Activates ONLY when >= minPublishedCount (default 10) distinct filings published in window.
 * - Splits into Quality Beat (Revenue + Earnings + ROE + Positive FCF + Beneish PASS)
 *   vs Earnings-Quality Watch (Beneish FAIL or profit surge without revenue/FCF support).
 */
export function buildEarningsRadarTable(
  rows: EarningsRadarRowInput[],
  minPublishedCount = 10,
  context: EarningsRadarContext = {},
): BuiltDigestTable | null {
  const totalPublished = context.totalPublishedCount ?? rows.length;
  if (totalPublished < minPublishedCount || rows.length === 0) return null;

  const normalized = rows
    .filter((r) => r.symbol && r.yoyEarningsPct != null)
    .map((r) => ({
      ...r,
      symbol: r.symbol.toUpperCase(),
      beneishUpper: (r.beneishStatus || '').toUpperCase(),
    }));

  const allQualityBeats = normalized.filter(
    (r) =>
      (r.yoyRevenuePct ?? -999) >= 15 &&
      (r.yoyRevenuePct ?? 0) <= 350 && // exclude tiny-base statistical distortions
      (r.yoyEarningsPct ?? -999) >= 20 &&
      (r.yoyEarningsPct ?? 0) <= 500 &&
      (r.roePct ?? 0) >= 12 &&
      (r.fcfYieldPct == null || r.fcfYieldPct > 0) &&
      r.beneishUpper !== 'FAIL',
  );
  // Rank by balanced quality compounder score (revenue + earnings capped + ROE + market cap scale)
  const qualityScore = (r: (typeof normalized)[number]) =>
    Math.min(r.yoyEarningsPct ?? 0, 120) +
    Math.min(r.yoyRevenuePct ?? 0, 100) +
    Math.min(r.roePct ?? 0, 35) * 2.5 +
    (r.marketCapBil != null && r.marketCapBil > 0 ? Math.log10(Math.max(10, r.marketCapBil)) * 22 : 0);

  const qualityBeats = allQualityBeats
    .slice()
    .sort((a, b) => qualityScore(b) - qualityScore(a))
    .slice(0, 5);

  const beatSet = new Set(qualityBeats.map((r) => r.symbol));
  const allQualityWatches = normalized.filter((r) => {
    if (beatSet.has(r.symbol)) return false;
    if (r.beneishUpper === 'FAIL') return true;
    const hugeProfit = (r.yoyEarningsPct ?? 0) >= 25;
    const weakRev = r.yoyRevenuePct != null && r.yoyRevenuePct < 0;
    const negFcf = r.fcfYieldPct != null && r.fcfYieldPct < -5;
    return hugeProfit && (weakRev || negFcf);
  });
  const qualityWatches = allQualityWatches
    .slice()
    .sort((a, b) => {
      const aFail = a.beneishUpper === 'FAIL' ? 1 : 0;
      const bFail = b.beneishUpper === 'FAIL' ? 1 : 0;
      if (aFail !== bFail) return bFail - aFail;
      const aCap = a.marketCapBil ?? 0;
      const bCap = b.marketCapBil ?? 0;
      if (aCap !== bCap) return bCap - aCap;
      return (b.yoyEarningsPct ?? 0) - (a.yoyEarningsPct ?? 0);
    })
    .slice(0, 4);

  if (qualityBeats.length === 0 && qualityWatches.length === 0) return null;

  const fb = createFactsBuilder();
  fb.add({
    label: 'Số doanh nghiệp mới cập nhật BCTC quý trong kỳ',
    numericValue: totalPublished,
    displayValue: `${totalPublished} doanh nghiệp`,
    source: 'financial_ratios',
  });
  fb.add({
    label: 'Tổng số mã đạt chuẩn Tăng trưởng thực chất (bảng trích Top 5)',
    numericValue: allQualityBeats.length,
    displayValue: `${allQualityBeats.length} mã`,
    source: 'financial_ratios + beneish_results',
  });
  fb.add({
    label: 'Tổng số mã vào diện Cảnh báo chất lượng lợi nhuận (bảng trích Top 4)',
    numericValue: allQualityWatches.length,
    displayValue: `${allQualityWatches.length} mã`,
    source: 'financial_ratios + beneish_results',
  });

  if (qualityBeats[0] && qualityBeats[0].yoyEarningsPct != null) {
    fb.add({
      label: `LNST YoY nổi bật nhóm thực chất (${qualityBeats[0].symbol})`,
      numericValue: Number(qualityBeats[0].yoyEarningsPct.toFixed(1)),
      displayValue: formatVnSignedPct(qualityBeats[0].yoyEarningsPct, 1),
      unit: '%',
      source: 'financial_ratios',
    });
  }
  if (qualityWatches[0] && qualityWatches[0].yoyEarningsPct != null) {
    fb.add({
      label: `LNST YoY nhóm cần soi chất lượng (${qualityWatches[0].symbol})`,
      numericValue: Number(qualityWatches[0].yoyEarningsPct.toFixed(1)),
      displayValue: formatVnSignedPct(qualityWatches[0].yoyEarningsPct, 1),
      unit: '%',
      source: 'financial_ratios',
    });
  }

  const fmtRow = (r: (typeof normalized)[number], isWatch: boolean) => {
    const revStr = r.yoyRevenuePct != null ? formatVnSignedPct(r.yoyRevenuePct, 1) : '—';
    const earnStr = r.yoyEarningsPct != null ? formatVnSignedPct(r.yoyEarningsPct, 1) : '—';
    const roeStr = r.roePct != null ? `${formatVnDecimal(r.roePct, 1)}%` : '—';
    const peStr = r.pe != null && r.pe > 0 && r.pe < 200 ? `${formatVnDecimal(r.pe, 1)}x` : '—';
    let qualityTag = 'Dòng tiền khỏe';
    if (isWatch) {
      if (r.beneishUpper === 'FAIL') qualityTag = 'Cảnh báo Beneish';
      else if (r.yoyRevenuePct != null && r.yoyRevenuePct < 0 && r.fcfYieldPct != null && r.fcfYieldPct < 0) {
        qualityTag = 'DT giảm · FCF âm';
      } else if (r.yoyRevenuePct != null && r.yoyRevenuePct < 0) {
        qualityTag = 'LN tăng nhưng DT giảm';
      } else {
        qualityTag = 'Lưu ý FCF âm sâu';
      }
    } else if (r.fcfYieldPct != null && r.fcfYieldPct > 0) {
      qualityTag = `FCF +${formatVnDecimal(r.fcfYieldPct, 1)}%`;
    }
    return `| $${r.symbol} | ${revStr} | ${earnStr} | ${roeStr} | ${peStr} | ${qualityTag} |`;
  };

  const head = '| Mã | DT YoY | LNST YoY | ROE | P/E | Chất lượng LN |\n|---|---:|---:|---:|---:|---|';
  const sections: string[] = [];
  if (qualityBeats.length > 0) {
    sections.push(
      `### Tăng trưởng thực chất (DT · LNST · Dòng tiền đồng pha)\n${head}\n${qualityBeats.map((r) => fmtRow(r, false)).join('\n')}`,
    );
  }
  if (qualityWatches.length > 0) {
    sections.push(
      `### Cảnh báo chất lượng lợi nhuận (Lệch pha DT/FCF hoặc Beneish)\n${head}\n${qualityWatches.map((r) => fmtRow(r, true)).join('\n')}`,
    );
  }

  const dates = normalized.map((r) => r.publishedDate).filter(Boolean).sort();
  const periodLabel = context.periodLabel || formatPeriodRange(dates[0], dates[dates.length - 1]);
  const allSyms = Array.from(new Set([...qualityBeats, ...qualityWatches].map((r) => r.symbol)));

  const fallbackPollOptions = [
    'Ưu tiên nhóm tăng trưởng kèm FCF dương',
    'Soi kỹ nhóm LN đột biến nhưng DT giảm',
    'Chờ BCTC kiểm toán mới kết luận',
  ];

  return {
    digestType: 'EARNINGS_RADAR',
    headline: 'Radar mùa BCTC: Tăng trưởng thực chất vs cảnh báo chất lượng',
    periodLabel,
    sourceNote: 'financial_ratios · beneish_results',
    symbols: allSyms,
    markdownTable: sections.join('\n\n'),
    facts: fb.build(),
    rowCount: qualityBeats.length + qualityWatches.length,
    fallbackPollOptions,
  };
}

export async function queryDigestTableFromDb(
  kind: DigestKind,
  lookbackOrOptions?: number | QueryDigestOptions,
): Promise<BuiltDigestTable | null> {
  const opts: QueryDigestOptions =
    typeof lookbackOrOptions === 'number'
      ? { lookbackDays: lookbackOrOptions, allowStaleForEval: lookbackOrOptions > 10 }
      : lookbackOrOptions ?? {};

  if (kind === 'INSIDER_DIGEST') {
    const days = opts.lookbackDays ?? 7;
    const latestItRows = await prisma.$queryRaw<Array<{ max_dt: Date | null }>>`
      SELECT MAX(trade_date) AS max_dt FROM insider_trades
    `.catch(() => []);
    const latestItDate = latestItRows[0]?.max_dt ?? null;
    if (!latestItDate) return null;

    const itAgeDays = (Date.now() - new Date(latestItDate).getTime()) / (24 * 60 * 60 * 1000);
    if (!opts.allowStaleForEval && itAgeDays > Math.max(days, 10)) {
      return null;
    }
    const anchorIso = opts.allowStaleForEval ? toIsoDate(latestItDate) : toIsoDate(new Date());

    const [rows, upcomingRows] = await Promise.all([
      prisma.$queryRaw<
        Array<{
          symbol: string;
          trade_date: Date | null;
          trader_name: string | null;
          trader_position: string | null;
          related_man_position: string | null;
          trade_type: string | null;
          quantity: bigint | number | null;
          before_volume: bigint | number | null;
          after_volume: bigint | number | null;
          ownership_pct: number | null;
          plan_buy_volume: bigint | number | null;
          plan_sell_volume: bigint | number | null;
          close_unadj: number | null;
          close_adj: number | null;
          high_52w: number | null;
          pe: number | null;
        }>
      >`
        SELECT it.symbol, it.trade_date, it.trader_name, it.trader_position, it.related_man_position,
               it.trade_type, it.quantity, it.before_volume, it.after_volume, it.ownership_pct,
               it.plan_buy_volume, it.plan_sell_volume,
               md.close_unadj, md.close_adj, hi.high_52w, fr.pe
        FROM insider_trades it
        LEFT JOIN LATERAL (
          SELECT close_unadj, close_adj FROM market_data_daily m
          WHERE m.ticker = it.symbol ORDER BY m.date DESC LIMIT 1
        ) md ON true
        LEFT JOIN LATERAL (
          SELECT MAX(m2.close_adj) AS high_52w
          FROM market_data_daily m2
          WHERE m2.ticker = it.symbol AND m2.date >= (${anchorIso}::date - INTERVAL '365 days')
            AND m2.close_adj IS NOT NULL AND m2.close_adj > 0
        ) hi ON true
        LEFT JOIN LATERAL (
          SELECT pe FROM financial_ratios f
          WHERE f.symbol = it.symbol AND f.frequency = 'quarterly'
          ORDER BY f.ratio_date DESC LIMIT 1
        ) fr ON true
        WHERE it.trade_date >= (${anchorIso}::date - (${days} * INTERVAL '1 day'))
          AND it.trade_date <= ${anchorIso}::date
          AND it.quantity IS NOT NULL AND it.quantity > 0
        ORDER BY it.trade_date DESC
        LIMIT 250
      `.catch(() => []),
      prisma.$queryRaw<
        Array<{
          symbol: string;
          trader_name: string | null;
          trader_position: string | null;
          quantity: bigint | number | null;
          plan_buy_volume: bigint | number | null;
          plan_sell_volume: bigint | number | null;
          plan_end_date: Date | null;
          close_unadj: number | null;
          close_adj: number | null;
        }>
      >`
        SELECT it.symbol, it.trader_name, it.trader_position, it.quantity,
               it.plan_buy_volume, it.plan_sell_volume, it.plan_end_date,
               md.close_unadj, md.close_adj
        FROM insider_trades it
        LEFT JOIN LATERAL (
          SELECT close_unadj, close_adj FROM market_data_daily m
          WHERE m.ticker = it.symbol ORDER BY m.date DESC LIMIT 1
        ) md ON true
        WHERE it.plan_end_date >= ${anchorIso}::date
          AND it.plan_end_date <= (${anchorIso}::date + INTERVAL '21 days')
          AND GREATEST(COALESCE(it.plan_buy_volume, 0), COALESCE(it.plan_sell_volume, 0)) > COALESCE(it.quantity, 0)
        ORDER BY it.plan_end_date ASC
        LIMIT 40
      `.catch(() => []),
    ]);

    const mapped: InsiderTradeRowInput[] = rows
      .map((r) => {
        const latestAdj = normalizeCloseVnd(r.close_adj ?? r.close_unadj);
        const rawHighAdj = r.high_52w != null ? normalizeCloseVnd(r.high_52w) : null;
        const closeVnd = normalizeCloseVnd(r.close_unadj ?? r.close_adj);
        // Scale 52W adjusted high cleanly into the same unit ratio as closeVnd
        const close52wHigh =
          rawHighAdj != null && latestAdj > 0 && closeVnd > 0
            ? (rawHighAdj / latestAdj) * closeVnd
            : null;
        return {
          symbol: r.symbol,
          tradeDate: toIsoDate(r.trade_date),
          traderName: r.trader_name || 'Người nội bộ',
          traderPosition: r.trader_position || 'Người nội bộ',
          relatedManPosition: r.related_man_position,
          tradeType: r.trade_type || '',
          quantity: Number(r.quantity ?? 0),
          beforeVolume: r.before_volume != null ? Number(r.before_volume) : null,
          afterVolume: r.after_volume != null ? Number(r.after_volume) : null,
          ownershipPct: r.ownership_pct != null ? Number(r.ownership_pct) : null,
          planBuyVolume: r.plan_buy_volume != null ? Number(r.plan_buy_volume) : null,
          planSellVolume: r.plan_sell_volume != null ? Number(r.plan_sell_volume) : null,
          closeVnd,
          close52wHigh,
          pe: r.pe != null ? Number(r.pe) : null,
        };
      })
      .filter((r) => r.closeVnd > 0);

    const upcomingPlans: UpcomingInsiderPlanInput[] = upcomingRows
      .map((u) => {
        const buyVol = Number(u.plan_buy_volume ?? 0);
        const sellVol = Number(u.plan_sell_volume ?? 0);
        const doneVol = Number(u.quantity ?? 0);
        const isBuy = buyVol >= sellVol;
        const remainingVol = Math.max(0, (isBuy ? buyVol : sellVol) - doneVol);
        return {
          symbol: u.symbol,
          traderName: u.trader_name || 'Người nội bộ',
          traderPosition: u.trader_position || 'Người nội bộ',
          tradeType: (isBuy ? 'BUY' : 'SELL') as 'BUY' | 'SELL',
          planVolume: remainingVol,
          closeVnd: normalizeCloseVnd(u.close_unadj ?? u.close_adj),
          planEndDate: toIsoDate(u.plan_end_date),
        };
      })
      .filter((u) => u.planVolume > 0 && u.closeVnd > 0 && Boolean(u.planEndDate));

    return buildInsiderDigestTable(mapped, 5, { upcomingPlans });
  }

  if (kind === 'DIVIDEND_CALENDAR') {
    const horizonDays = opts.lookbackDays ?? 7;
    const rows = await prisma.$queryRaw<
      Array<{
        symbol: string;
        action_type: string;
        value: number | null;
        ratio: number | null;
        action_date: Date | null;
        record_date: Date | null;
        close_unadj: number | null;
        close_adj: number | null;
        ret20d_pct: number | null;
        fcf_yield: number | null;
        debt_equity: number | null;
        roe: number | null;
        pe: number | null;
        universe_group: string | null;
      }>
    >`
      SELECT ca.symbol, ca.action_type, ca.value, ca.ratio, ca.action_date, ca.record_date,
             md.close_unadj, md.close_adj,
             CASE WHEN md20.close_adj > 0 AND md.close_adj > 0
                  THEN ((md.close_adj - md20.close_adj) / md20.close_adj) * 100
                  ELSE NULL END AS ret20d_pct,
             fr.fcf_yield, fr.debt_equity, fr.roe, fr.pe,
             s.universe_group
      FROM corporate_actions ca
      LEFT JOIN stocks s ON s.symbol = ca.symbol
      LEFT JOIN LATERAL (
        SELECT close_unadj, close_adj FROM market_data_daily m
        WHERE m.ticker = ca.symbol ORDER BY m.date DESC LIMIT 1
      ) md ON true
      LEFT JOIN LATERAL (
        SELECT close_adj FROM market_data_daily m2
        WHERE m2.ticker = ca.symbol ORDER BY m2.date DESC OFFSET 20 LIMIT 1
      ) md20 ON true
      LEFT JOIN LATERAL (
        SELECT fcf_yield, debt_equity, roe, pe FROM financial_ratios f
        WHERE f.symbol = ca.symbol AND f.frequency = 'quarterly'
        ORDER BY f.ratio_date DESC LIMIT 1
      ) fr ON true
      WHERE ca.record_date >= CURRENT_DATE - (${opts.allowStaleForEval ? horizonDays : 0} * INTERVAL '1 day')
        AND ca.record_date <= CURRENT_DATE + (${horizonDays} * INTERVAL '1 day')
        AND ca.action_type IN ('DIVIDEND', 'STOCK_DIVIDEND', 'RIGHTS')
        AND (
          (ca.action_type = 'DIVIDEND' AND ca.value IS NOT NULL AND ca.value > 0)
          OR (ca.action_type IN ('STOCK_DIVIDEND', 'RIGHTS') AND ca.ratio IS NOT NULL AND ca.ratio > 0)
        )
      ORDER BY ca.record_date ASC
      LIMIT 100
    `.catch(() => []);

    const mapped: DividendRowInput[] = rows
      .map((r) => {
        const rawRatio = r.ratio != null ? Number(r.ratio) : null;
        const ratioPct =
          rawRatio != null && rawRatio > 0
            ? rawRatio <= 5
              ? Number((rawRatio * 100).toFixed(1))
              : Number(rawRatio.toFixed(1))
            : null;
        return {
          symbol: r.symbol,
          actionType: r.action_type,
          valueVnd: r.value != null ? Number(r.value) : null,
          ratioPct,
          closeVnd: normalizeCloseVnd(r.close_unadj ?? r.close_adj),
          actionDate: toIsoDate(r.action_date),
          recordDate: toIsoDate(r.record_date),
          isVn30: (r.universe_group || '').toUpperCase().includes('VN30'),
          ret20dPct: r.ret20d_pct != null ? Number(r.ret20d_pct) : null,
          fcfYieldPct: ratioDecimalToPct(r.fcf_yield),
          debtEquity: r.debt_equity != null ? Number(r.debt_equity) : null,
          roePct: ratioDecimalToPct(r.roe),
          pe: r.pe != null ? Number(r.pe) : null,
        };
      })
      .filter((r) => r.closeVnd > 0 && Boolean(r.recordDate));

    return buildDividendCalendarTable(mapped, 2.0);
  }

  if (kind === 'EARNINGS_RADAR') {
    const days = opts.lookbackDays ?? 7;
    const minPub = opts.minPublishedCount ?? 10;

    // Anchor relative to latest published_date when allowStaleForEval is explicitly requested;
    // otherwise strictly require fresh filings published within the last `days` calendar days.
    const latestAnchorRows = await prisma.$queryRaw<Array<{ max_pub: Date | null }>>`
      SELECT MAX(published_date) AS max_pub FROM financial_ratios WHERE frequency = 'quarterly'
    `.catch(() => []);
    const maxPub = latestAnchorRows[0]?.max_pub ?? null;
    if (!maxPub) return null;

    const ageDays = (Date.now() - new Date(maxPub).getTime()) / (24 * 60 * 60 * 1000);
    if (!opts.allowStaleForEval && ageDays > Math.max(days, 10)) {
      return null;
    }

    const anchorIso = opts.allowStaleForEval ? toIsoDate(maxPub) : toIsoDate(new Date());
    const rows = await prisma.$queryRaw<
      Array<{
        symbol: string;
        industry: string | null;
        published_date: Date | null;
        ratio_date: Date | null;
        yoy_revenue_growth: number | null;
        yoy_earnings_growth: number | null;
        roe: number | null;
        gross_margin: number | null;
        pe: number | null;
        fcf_yield: number | null;
        debt_equity: number | null;
        beneish_status: string | null;
        beneish_m_score: number | null;
        market_cap: number | null;
      }>
    >`
      WITH latest_pub AS (
        SELECT DISTINCT ON (f.symbol)
               f.symbol, f.published_date, f.ratio_date,
               f.yoy_revenue_growth, f.yoy_earnings_growth, f.roe,
               f.gross_margin, f.pe, f.fcf_yield, f.debt_equity
        FROM financial_ratios f
        WHERE f.frequency = 'quarterly'
          AND f.published_date IS NOT NULL
          AND f.published_date >= (${anchorIso}::date - (${days} * INTERVAL '1 day'))
          AND f.published_date <= ${anchorIso}::date
        ORDER BY f.symbol, f.published_date DESC, f.ratio_date DESC
      )
      SELECT lp.symbol, s.industry, lp.published_date, lp.ratio_date,
             lp.yoy_revenue_growth, lp.yoy_earnings_growth, lp.roe,
             lp.gross_margin, lp.pe, lp.fcf_yield, lp.debt_equity,
             COALESCE(b.status, s.beneish_status) AS beneish_status,
             b.m_score AS beneish_m_score,
             COALESCE(s.market_cap::double precision, md.market_cap) AS market_cap
      FROM latest_pub lp
      LEFT JOIN stocks s ON s.symbol = lp.symbol
      LEFT JOIN LATERAL (
        SELECT status, m_score FROM beneish_results br
        WHERE br.ticker = lp.symbol ORDER BY br.quarter_date DESC LIMIT 1
      ) b ON true
      LEFT JOIN LATERAL (
        SELECT market_cap FROM market_data_daily m
        WHERE m.ticker = lp.symbol AND m.market_cap IS NOT NULL AND m.market_cap > 0
        ORDER BY m.date DESC LIMIT 1
      ) md ON true
      WHERE lp.yoy_earnings_growth IS NOT NULL
      ORDER BY COALESCE(s.market_cap::double precision, md.market_cap, 0) DESC
      LIMIT 450
    `.catch(() => []);

    const mapped: EarningsRadarRowInput[] = rows
      .filter((r) => r.market_cap == null || Number(r.market_cap) >= 1_500e9) // institutional investable universe >= 1.5T VND
      .map((r) => ({
        symbol: r.symbol,
        industry: r.industry,
        publishedDate: toIsoDate(r.published_date),
        ratioDate: toIsoDate(r.ratio_date),
        yoyRevenuePct: ratioDecimalToPct(r.yoy_revenue_growth),
        yoyEarningsPct: ratioDecimalToPct(r.yoy_earnings_growth),
        roePct: ratioDecimalToPct(r.roe),
        grossMarginPct: ratioDecimalToPct(r.gross_margin),
        pe: r.pe != null ? Number(r.pe) : null,
        fcfYieldPct: ratioDecimalToPct(r.fcf_yield),
        debtEquity: r.debt_equity != null ? Number(r.debt_equity) : null,
        beneishStatus: r.beneish_status,
        beneishMScore: r.beneish_m_score != null ? Number(r.beneish_m_score) : null,
        marketCapBil: r.market_cap != null ? Number(r.market_cap) / 1e9 : null,
      }));

    return buildEarningsRadarTable(mapped, minPub, {
      totalPublishedCount: rows.length,
    });
  }

  // FOREIGN_FLOW (Friday Weekly Market Flow + Sector Rotation + Divergence)
  const latestFfRows = await prisma.$queryRaw<Array<{ max_dt: Date | null }>>`
    SELECT MAX(trade_date) AS max_dt FROM foreign_flow
  `.catch(() => []);
  const latestFfDate = latestFfRows[0]?.max_dt ?? null;
  if (!latestFfDate) return null;

  const ffAgeDays = (Date.now() - new Date(latestFfDate).getTime()) / (24 * 60 * 60 * 1000);
  if (!opts.allowStaleForEval && ffAgeDays > 10) {
    return null;
  }
  const ffAnchorIso = toIsoDate(latestFfDate);

  const [ffRows, vniRows, sectorRows, breadthRows, macroRows] = await Promise.all([
    prisma.$queryRaw<
      Array<{
        symbol: string;
        industry: string | null;
        net5d_bil: number | null;
        avg20d_bil: number | null;
        buy_days_5d: number | null;
        sell_days_5d: number | null;
        max_single_share: number | null;
        latest_own_pct: number | null;
        min_5d_dt: Date | null;
        max_5d_dt: Date | null;
        price_ret5d_pct: number | null;
        traded_val5d_bil: number | null;
      }>
    >`
      WITH ranked AS (
        SELECT ff.symbol, ff.trade_date, ff.net_value, ff.ownership_pct,
               ROW_NUMBER() OVER (PARTITION BY ff.symbol ORDER BY ff.trade_date DESC) AS rn
        FROM foreign_flow ff
        WHERE ff.trade_date >= (${ffAnchorIso}::date - INTERVAL '45 days')
          AND ff.trade_date <= ${ffAnchorIso}::date
          AND ff.net_value IS NOT NULL
      ),
      agg AS (
        SELECT symbol,
               SUM(CASE WHEN rn <= 5 THEN net_value ELSE 0 END) / 1e9 AS net5d_bil,
               (SUM(CASE WHEN rn <= 20 THEN net_value ELSE 0 END) / 4.0) / 1e9 AS avg20d_bil,
               COUNT(*) FILTER (WHERE rn <= 5 AND net_value > 0)::int AS buy_days_5d,
               COUNT(*) FILTER (WHERE rn <= 5 AND net_value < 0)::int AS sell_days_5d,
               CASE WHEN ABS(SUM(CASE WHEN rn <= 5 THEN net_value ELSE 0 END)) > 0
                    THEN (MAX(CASE WHEN rn <= 5 THEN ABS(net_value) ELSE 0 END)
                          / ABS(SUM(CASE WHEN rn <= 5 THEN net_value ELSE 0 END))) * 100
                    ELSE NULL END AS max_single_share,
               MAX(CASE WHEN rn = 1 THEN ownership_pct END) AS latest_own_pct,
               MIN(CASE WHEN rn <= 5 THEN trade_date END) AS min_5d_dt,
               MAX(CASE WHEN rn <= 5 THEN trade_date END) AS max_5d_dt
        FROM ranked
        WHERE rn <= 20
        GROUP BY symbol
        HAVING ABS(SUM(CASE WHEN rn <= 5 THEN net_value ELSE 0 END) / 1e9) >= 30
      ),
      px AS (
        SELECT m.ticker, m.date, m.close_adj, m.close_unadj, m.volume_total,
               ROW_NUMBER() OVER (PARTITION BY m.ticker ORDER BY m.date DESC) AS rn
        FROM market_data_daily m
        WHERE m.ticker IN (SELECT symbol FROM agg)
          AND m.date <= ${ffAnchorIso}::date
          AND m.date >= (${ffAnchorIso}::date - INTERVAL '20 days')
      ),
      px_agg AS (
        SELECT ticker,
               CASE WHEN MAX(CASE WHEN rn = 6 THEN close_adj END) > 0
                    THEN ((MAX(CASE WHEN rn = 1 THEN close_adj END) - MAX(CASE WHEN rn = 6 THEN close_adj END))
                          / MAX(CASE WHEN rn = 6 THEN close_adj END)) * 100
                    ELSE NULL END AS price_ret5d_pct,
               SUM(CASE WHEN rn <= 5 THEN
                     COALESCE(volume_total, 0) *
                     CASE WHEN COALESCE(close_unadj, close_adj, 0) < 1000
                          THEN COALESCE(close_unadj, close_adj, 0) * 1000
                          ELSE COALESCE(close_unadj, close_adj, 0) END
                   ELSE 0 END) / 1e9 AS traded_val5d_bil
        FROM px
        WHERE rn <= 6
        GROUP BY ticker
      )
      SELECT a.symbol, s.industry, a.net5d_bil, a.avg20d_bil, a.buy_days_5d, a.sell_days_5d,
             a.max_single_share, a.latest_own_pct, a.min_5d_dt, a.max_5d_dt,
             p.price_ret5d_pct, p.traded_val5d_bil
      FROM agg a
      LEFT JOIN stocks s ON s.symbol = a.symbol
      LEFT JOIN px_agg p ON p.ticker = a.symbol
    `.catch(() => []),

    prisma.$queryRaw<Array<{ date: Date | null; close_adj: number | null; rn: number }>>`
      SELECT date, close_adj, ROW_NUMBER() OVER (ORDER BY date DESC)::int AS rn
      FROM market_data_daily
      WHERE ticker = 'VNINDEX' AND date <= ${ffAnchorIso}::date
      ORDER BY date DESC
      LIMIT 6
    `.catch(() => []),

    prisma.$queryRaw<Array<{ industry: string; ret5d_pct: number | null; stock_count: number }>>`
      WITH px AS (
        SELECT m.ticker, m.close_adj,
               ROW_NUMBER() OVER (PARTITION BY m.ticker ORDER BY m.date DESC) AS rn
        FROM market_data_daily m
        WHERE m.date <= ${ffAnchorIso}::date AND m.date >= (${ffAnchorIso}::date - INTERVAL '20 days')
      ),
      rets AS (
        SELECT ticker,
               CASE WHEN MAX(CASE WHEN rn = 6 THEN close_adj END) > 0
                    THEN ((MAX(CASE WHEN rn = 1 THEN close_adj END) - MAX(CASE WHEN rn = 6 THEN close_adj END))
                          / MAX(CASE WHEN rn = 6 THEN close_adj END)) * 100
                    ELSE NULL END AS ret5d
        FROM px WHERE rn <= 6 GROUP BY ticker
      )
      SELECT s.industry, AVG(r.ret5d) AS ret5d_pct, COUNT(*)::int AS stock_count
      FROM rets r
      JOIN stocks s ON s.symbol = r.ticker
      WHERE r.ret5d IS NOT NULL AND s.industry IS NOT NULL AND s.industry <> ''
        AND ABS(r.ret5d) < 40
      GROUP BY s.industry
      HAVING COUNT(*) >= 5
      ORDER BY AVG(r.ret5d) DESC
    `.catch(() => []),

    prisma.$queryRaw<Array<{ above_pct: number | null }>>`
      WITH px AS (
        SELECT ticker, close_adj,
               ROW_NUMBER() OVER (PARTITION BY ticker ORDER BY date DESC) AS rn
        FROM market_data_daily
        WHERE date <= ${ffAnchorIso}::date AND date >= (${ffAnchorIso}::date - INTERVAL '100 days')
          AND ticker <> 'VNINDEX'
      ),
      ma AS (
        SELECT ticker,
               MAX(CASE WHEN rn = 1 THEN close_adj END) AS latest_close,
               AVG(CASE WHEN rn <= 50 THEN close_adj END) AS ma50,
               COUNT(*) FILTER (WHERE rn <= 50) AS cnt
        FROM px WHERE rn <= 50 GROUP BY ticker
      )
      SELECT CASE WHEN COUNT(*) > 0
                  THEN (COUNT(*) FILTER (WHERE latest_close > ma50)::float / COUNT(*)::float) * 100
                  ELSE NULL END AS above_pct
      FROM ma WHERE cnt >= 30 AND latest_close > 0 AND ma50 > 0
    `.catch(() => []),

    prisma.$queryRaw<Array<{ indicator_name: string; value: number }>>`
      SELECT DISTINCT ON (indicator_name) indicator_name, value
      FROM macro_indicators
      WHERE indicator_name IN ('usd_vnd_exchange', 'usd_index')
        AND indicator_date <= ${ffAnchorIso}::date
      ORDER BY indicator_name, indicator_date DESC
    `.catch(() => []),
  ]);

  const vniLatest = vniRows.find((r) => r.rn === 1)?.close_adj ?? null;
  const vniPrev5 = vniRows.find((r) => r.rn === 6)?.close_adj ?? null;
  const vniRet5dPct =
    vniLatest != null && vniPrev5 != null && vniPrev5 > 0
      ? ((vniLatest - vniPrev5) / vniPrev5) * 100
      : null;

  const macroMap = new Map(macroRows.map((m) => [m.indicator_name, Number(m.value)]));
  const validSectors: SectorRotationRowInput[] = sectorRows
    .filter((s) => s.ret5d_pct != null)
    .map((s) => ({
      industry: s.industry,
      ret5dPct: Number(s.ret5d_pct),
      stockCount: Number(s.stock_count),
    }));
  const topSectors = validSectors.slice(0, 3);
  const bottomSectors = validSectors.length >= 6 ? validSectors.slice(-3).reverse() : [];

  const vniStart5 = toIsoDate(vniRows.find((r) => r.rn === 5)?.date);
  const vniEnd5 = toIsoDate(vniRows.find((r) => r.rn === 1)?.date) || ffAnchorIso;
  const minDt = vniStart5 || ffRows.map((r) => toIsoDate(r.min_5d_dt)).filter(Boolean).sort()[0];
  const maxDt = vniEnd5;

  return buildForeignFlowDigestTable(
    ffRows.map((r) => {
      const net = Number(r.net5d_bil ?? 0);
      const tv = r.traded_val5d_bil != null ? Number(r.traded_val5d_bil) : null;
      const liqShare =
        tv != null && tv > 0 ? Math.min(100, Number(((Math.abs(net) / tv) * 100).toFixed(1))) : null;
      return {
        symbol: r.symbol,
        industry: r.industry,
        net5dBil: net,
        avg20dBil: Number(r.avg20d_bil ?? 0),
        buyDays5d: r.buy_days_5d != null ? Number(r.buy_days_5d) : null,
        sellDays5d: r.sell_days_5d != null ? Number(r.sell_days_5d) : null,
        maxSingleDaySharePct: r.max_single_share != null ? Number(r.max_single_share) : null,
        liquiditySharePct: liqShare,
        priceRet5dPct: r.price_ret5d_pct != null ? Number(r.price_ret5d_pct) : null,
        ownershipPct: r.latest_own_pct != null ? Number(r.latest_own_pct) : null,
      };
    }),
    30,
    {
      periodLabel: formatPeriodRange(minDt, maxDt),
      vniClose: vniLatest,
      vniRet5dPct,
      breadthAboveMa50Pct:
        breadthRows[0]?.above_pct != null ? Number(breadthRows[0].above_pct) : null,
      usdVnd: macroMap.get('usd_vnd_exchange') ?? null,
      dxy: macroMap.get('usd_index') ?? null,
      topSectors,
      bottomSectors,
    },
  );
}

export async function generateVerifiedDigestPost(
  table: BuiltDigestTable,
  options: { llmService?: XkiroCommunityLlmService } = {},
): Promise<
  | {
      ok: true;
      displayContent: string;
      intro: string;
      question: string;
      keyPattern: string;
      counterLens: string;
      pollOptions: string[];
      markdownTable: string;
      factsUsed: string[];
      tokensUsed: number;
      model: string;
      providerSlot: string;
      promptVersion: string;
    }
  | { ok: false; skipReason: string; tokensUsed: number }
> {
  const llm = options.llmService ?? xkiroCommunityLlmService;
  const factsSummary = table.facts.map((f) => `${f.id} | ${f.label} | ${f.displayValue}`).join('\n');
  let tokensUsed = 0;
  let revisionFeedback: string[] | undefined;

  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await llm.completeJson({
      route: communityDigestIntroPromptV1.route,
      budgetPurpose: 'ai_post',
      system: communityDigestIntroPromptV1.system,
      user: communityDigestIntroPromptV1.buildUser({
        digestType: table.digestType,
        periodLabel: table.periodLabel,
        markdownTable: table.markdownTable,
        factsSummary,
        revisionFeedback,
      }),
      schema: communityDigestIntroPromptV1.schema,
      maxTokens: communityDigestIntroPromptV1.maxTokens,
      temperature: attempt === 0 ? communityDigestIntroPromptV1.temperature : 0.25,
      ticker: table.symbols[0] ?? 'GENERAL',
    });

    if (!res.ok) {
      return { ok: false, skipReason: `DIGEST_INTRO_${res.reason}`, tokensUsed };
    }
    tokensUsed += res.usage.promptTokens + res.usage.completionTokens;

    const combinedText = `${res.data.intro}\n${res.data.question}`;
    const ver = verifyAiText(combinedText, {
      facts: table.facts,
      allowedSymbols: table.symbols,
      minWords: 15,
      maxWords: 220,
      requireSingleClosingQuestion: true,
    });

    if (ver.ok) {
      const cleanIntro = stripFactTagsForDisplay(res.data.intro);
      const cleanQuestion = stripFactTagsForDisplay(res.data.question);
      const pollOptions = sanitizePollOptions(res.data.pollOptions, table.fallbackPollOptions);
      return {
        ok: true,
        displayContent: `${cleanIntro}\n\n${table.markdownTable}\n\n${cleanQuestion}`,
        intro: cleanIntro,
        question: cleanQuestion,
        keyPattern: stripFactTagsForDisplay(res.data.key_pattern || ''),
        counterLens: stripFactTagsForDisplay(res.data.counter_lens || ''),
        pollOptions,
        markdownTable: table.markdownTable,
        factsUsed: ver.factsUsed,
        tokensUsed,
        model: res.model,
        providerSlot: res.providerSlot,
        promptVersion: communityDigestIntroPromptV1.promptTag,
      };
    }

    if (attempt === 0) {
      revisionFeedback = ver.failures.map((f) => `[${f.code}] ${f.detail}`);
    } else {
      return {
        ok: false,
        skipReason: `DIGEST_VERIFICATION_FAILED:${ver.failures[0]?.code ?? 'UNKNOWN'}`,
        tokensUsed,
      };
    }
  }

  return { ok: false, skipReason: 'DIGEST_GENERATION_EXHAUSTED', tokensUsed };
}
