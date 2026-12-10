/**
 * F4: L4 Structured Weekly Digests rendered deterministically by code from DB tables
 * (insider_trades, corporate_actions, foreign_flow) + verified 2-sentence LLM intro & question.
 * The LLM NEVER edits or recomputes table rows.
 */

import prisma from '../../config/database';
import {
  xkiroCommunityLlmService,
  type XkiroCommunityLlmService,
} from '../../services/xkiroCommunityLlm.service';
import {
  createFactsBuilder,
  formatVnDecimal,
  formatVnInteger,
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
}

export interface DividendRowInput {
  symbol: string;
  actionType: string;
  valueVnd: number;
  closeVnd: number;
  recordDate: string;
  isVn30?: boolean;
}

export interface ForeignFlowRowInput {
  symbol: string;
  net5dBil: number;
  avg20dBil: number;
}

export interface BuiltDigestTable {
  digestType: DigestKind;
  headline: string;
  symbols: string[];
  markdownTable: string;
  facts: FactItem[];
  rowCount: number;
}

function positionWeight(pos: string): number {
  const lower = (pos || '').toLowerCase();
  if (lower.includes('chủ tịch') || lower.includes('tổng giám đốc') || lower.includes('tgđ')) return 3;
  if (lower.includes('phó tổng') || lower.includes('hđqt')) return 2;
  return 1;
}

/**
 * Pure builder: Weekly Insider Trading Digest (threshold: |net value| >= 5B VND, top 5 buy & top 5 sell).
 */
export function buildInsiderDigestTable(
  rows: InsiderTradeRowInput[],
  minNetBilVnd = 5,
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
      txCount: number;
    }
  >();

  for (const r of rows) {
    if (!r.symbol || !Number.isFinite(r.quantity) || r.quantity <= 0 || r.closeVnd <= 0) continue;
    const sym = r.symbol.toUpperCase();
    const isBuy = r.tradeType.toUpperCase().includes('BUY') || r.tradeType.toUpperCase().includes('MUA');
    const isSell = r.tradeType.toUpperCase().includes('SELL') || r.tradeType.toUpperCase().includes('BAN');
    if (!isBuy && !isSell) continue;

    const signedShares = isBuy ? r.quantity : -r.quantity;
    const signedBil = (signedShares * r.closeVnd) / 1e9;
    const posLabel = r.relatedManPosition
      ? `Người liên quan ${r.relatedManPosition}`
      : r.traderPosition || 'Người nội bộ';
    const w = positionWeight(posLabel);

    const existing = bySymbol.get(sym);
    if (!existing) {
      bySymbol.set(sym, {
        symbol: sym,
        netShares: signedShares,
        netBilVnd: signedBil,
        leadTrader: r.traderName || 'Người nội bộ',
        leadPosition: posLabel,
        leadWeight: w,
        txCount: 1,
      });
    } else {
      existing.netShares += signedShares;
      existing.netBilVnd += signedBil;
      existing.txCount += 1;
      if (w > existing.leadWeight) {
        existing.leadTrader = r.traderName || existing.leadTrader;
        existing.leadPosition = posLabel;
        existing.leadWeight = w;
      }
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

  const fb = createFactsBuilder();
  fb.add({
    label: 'Số mã đạt ngưỡng giao dịch nội bộ nổi bật',
    numericValue: combined.length,
    displayValue: `${combined.length} mã`,
    source: 'insider_trades 7 ngày',
  });
  const totalBuyBil = topBuys.reduce((s, r) => s + r.netBilVnd, 0);
  const totalSellBil = Math.abs(topSells.reduce((s, r) => s + r.netBilVnd, 0));
  if (totalBuyBil > 0) {
    fb.add({
      label: 'Tổng giá trị mua ròng nhóm dẫn đầu',
      numericValue: Number(totalBuyBil.toFixed(1)),
      displayValue: `${formatVnDecimal(totalBuyBil, 1)} tỷ đ`,
      unit: 'tỷ VND',
      source: 'insider_trades 7 ngày',
    });
  }
  if (totalSellBil > 0) {
    fb.add({
      label: 'Tổng giá trị bán ròng nhóm dẫn đầu',
      numericValue: Number(totalSellBil.toFixed(1)),
      displayValue: `${formatVnDecimal(totalSellBil, 1)} tỷ đ`,
      unit: 'tỷ VND',
      source: 'insider_trades 7 ngày',
    });
  }

  const header = '| Mã | Đại diện giao dịch | Chức vụ | Chiều | KL ròng | Ước tính (tỷ đ) |\n|---|---|---|---|---:|---:|';
  const bodyLines = combined.map((row) => {
    const dir = row.netShares > 0 ? 'Mua' : 'Bán';
    const qty = formatVnInteger(Math.abs(row.netShares));
    const val = formatVnDecimal(Math.abs(row.netBilVnd), 1);
    fb.add({
      label: `${row.symbol} ${dir.toLowerCase()} ròng nội bộ`,
      numericValue: Number(Math.abs(row.netBilVnd).toFixed(1)),
      displayValue: `${val} tỷ đ`,
      unit: 'tỷ VND',
      source: 'insider_trades',
    });
    return `| $${row.symbol} | ${row.leadTrader} | ${row.leadPosition} | ${dir} | ${qty} | ${val} |`;
  });

  return {
    digestType: 'INSIDER_DIGEST',
    headline: 'Tổng hợp giao dịch nội bộ nổi bật trong tuần',
    symbols: combined.map((r) => r.symbol),
    markdownTable: `${header}\n${bodyLines.join('\n')}`,
    facts: fb.build(),
    rowCount: combined.length,
  };
}

/**
 * Pure builder: Upcoming Dividend Calendar (record_date in next 7d, yield >= 2% or VN30).
 */
export function buildDividendCalendarTable(
  rows: DividendRowInput[],
  minYieldPct = 2.0,
): BuiltDigestTable | null {
  const enriched = rows
    .map((r) => {
      const yieldPct = r.closeVnd > 0 ? (r.valueVnd / r.closeVnd) * 100 : 0;
      return { ...r, symbol: r.symbol.toUpperCase(), yieldPct: Number(yieldPct.toFixed(1)) };
    })
    .filter((r) => r.yieldPct >= minYieldPct || r.isVn30)
    .sort((a, b) => b.yieldPct - a.yieldPct)
    .slice(0, 8);

  if (enriched.length === 0) return null;

  const fb = createFactsBuilder();
  fb.add({
    label: 'Số doanh nghiệp chốt quyền cổ tức nổi bật tuần tới',
    numericValue: enriched.length,
    displayValue: `${enriched.length} mã`,
    source: 'corporate_actions',
  });
  if (enriched[0]) {
    fb.add({
      label: `Tỉ suất cổ tức cao nhất (${enriched[0].symbol})`,
      numericValue: enriched[0].yieldPct,
      displayValue: `${formatVnDecimal(enriched[0].yieldPct, 1)}%`,
      unit: '%',
      source: 'corporate_actions',
    });
  }

  const header = '| Mã | Loại quyền | Mức chia | Tỉ suất / thị giá | Ngày ĐKCC |\n|---|---|---:|---:|---|';
  const bodyLines = enriched.map(
    (r) =>
      `| $${r.symbol} | ${r.actionType === 'STOCK_DIVIDEND' ? 'Cổ phiếu' : 'Tiền mặt'} | ${formatVnInteger(r.valueVnd)} đ | ${formatVnDecimal(r.yieldPct, 1)}% | ${r.recordDate} |`,
  );

  return {
    digestType: 'DIVIDEND_CALENDAR',
    headline: 'Lịch chốt quyền cổ tức đáng chú ý tuần tới',
    symbols: enriched.map((r) => r.symbol),
    markdownTable: `${header}\n${bodyLines.join('\n')}`,
    facts: fb.build(),
    rowCount: enriched.length,
  };
}

/**
 * Pure builder: Weekly Foreign Flow Digest (|net5d| >= 30B VND).
 */
export function buildForeignFlowDigestTable(
  rows: ForeignFlowRowInput[],
  minAbsNetBil = 30,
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

  const fb = createFactsBuilder();
  const sumBuy = topBuys.reduce((s, r) => s + r.net5dBil, 0);
  const sumSell = Math.abs(topSells.reduce((s, r) => s + r.net5dBil, 0));
  if (sumBuy > 0) {
    fb.add({
      label: 'Tổng mua ròng nhóm dẫn đầu (5 phiên)',
      numericValue: Number(sumBuy.toFixed(1)),
      displayValue: `${formatVnDecimal(sumBuy, 1)} tỷ đ`,
      unit: 'tỷ VND',
      source: 'foreign_flow 5 phiên',
    });
  }
  if (sumSell > 0) {
    fb.add({
      label: 'Tổng bán ròng nhóm dẫn đầu (5 phiên)',
      numericValue: Number(sumSell.toFixed(1)),
      displayValue: `${formatVnDecimal(sumSell, 1)} tỷ đ`,
      unit: 'tỷ VND',
      source: 'foreign_flow 5 phiên',
    });
  }

  const header = '| Mã | Chiều 5 phiên | Ròng 5 phiên (tỷ đ) | TB 20 phiên / tuần (tỷ đ) |\n|---|---|---:|---:|';
  const bodyLines = combined.map((r) => {
    const dir = r.net5dBil > 0 ? 'Mua ròng' : 'Bán ròng';
    return `| $${r.symbol} | ${dir} | ${r.net5dBil > 0 ? '+' : ''}${formatVnDecimal(r.net5dBil, 1)} | ${r.avg20dBil > 0 ? '+' : ''}${formatVnDecimal(r.avg20dBil, 1)} |`;
  });

  return {
    digestType: 'FOREIGN_FLOW',
    headline: 'Dòng vốn khối ngoại nổi bật 5 phiên vừa qua',
    symbols: combined.map((r) => r.symbol),
    markdownTable: `${header}\n${bodyLines.join('\n')}`,
    facts: fb.build(),
    rowCount: combined.length,
  };
}

export async function queryDigestTableFromDb(
  kind: DigestKind,
  lookbackDays?: number,
): Promise<BuiltDigestTable | null> {
  if (kind === 'INSIDER_DIGEST') {
    // Query latest available insider window (default 7d; falls back to lookbackDays if passed for local eval)
    const days = lookbackDays ?? 7;
    const rows = await prisma.$queryRaw<
      Array<{
        symbol: string;
        trader_name: string | null;
        trader_position: string | null;
        related_man_position: string | null;
        trade_type: string | null;
        quantity: number | null;
        close_unadj: number | null;
        close_adj: number | null;
      }>
    >`
      SELECT it.symbol, it.trader_name, it.trader_position, it.related_man_position,
             it.trade_type, it.quantity, md.close_unadj, md.close_adj
      FROM insider_trades it
      LEFT JOIN LATERAL (
        SELECT close_unadj, close_adj FROM market_data_daily m
        WHERE m.ticker = it.symbol ORDER BY m.date DESC LIMIT 1
      ) md ON true
      WHERE it.trade_date >= NOW() - (${days} * INTERVAL '1 day')
        AND it.quantity IS NOT NULL AND it.quantity > 0
      ORDER BY it.trade_date DESC
      LIMIT 200
    `.catch(() => []);

    const mapped: InsiderTradeRowInput[] = rows
      .map((r) => {
        const rawClose = Number(r.close_unadj ?? r.close_adj ?? 0);
        const closeVnd = rawClose > 0 && rawClose < 1000 ? rawClose * 1000 : rawClose;
        return {
          symbol: r.symbol,
          traderName: r.trader_name || 'Người nội bộ',
          traderPosition: r.trader_position || 'Người nội bộ',
          relatedManPosition: r.related_man_position,
          tradeType: r.trade_type || '',
          quantity: Number(r.quantity ?? 0),
          closeVnd,
        };
      })
      .filter((r) => r.closeVnd > 0);

    return buildInsiderDigestTable(mapped, 5);
  }

  if (kind === 'DIVIDEND_CALENDAR') {
    const horizonDays = lookbackDays ?? 7;
    const rows = await prisma.$queryRaw<
      Array<{
        symbol: string;
        action_type: string;
        value: number | null;
        record_date: Date | null;
        close_unadj: number | null;
        close_adj: number | null;
        universe_group: string | null;
      }>
    >`
      SELECT ca.symbol, ca.action_type, ca.value, ca.record_date,
             md.close_unadj, md.close_adj, s.universe_group
      FROM corporate_actions ca
      LEFT JOIN stocks s ON s.symbol = ca.symbol
      LEFT JOIN LATERAL (
        SELECT close_unadj, close_adj FROM market_data_daily m
        WHERE m.ticker = ca.symbol ORDER BY m.date DESC LIMIT 1
      ) md ON true
      WHERE ca.record_date >= CURRENT_DATE
        AND ca.record_date <= CURRENT_DATE + (${horizonDays} * INTERVAL '1 day')
        AND ca.action_type IN ('DIVIDEND', 'STOCK_DIVIDEND')
        AND ca.value IS NOT NULL AND ca.value > 0
      ORDER BY ca.record_date ASC
      LIMIT 80
    `.catch(() => []);

    const mapped: DividendRowInput[] = rows
      .map((r) => {
        const rawClose = Number(r.close_unadj ?? r.close_adj ?? 0);
        const closeVnd = rawClose > 0 && rawClose < 1000 ? rawClose * 1000 : rawClose;
        return {
          symbol: r.symbol,
          actionType: r.action_type,
          valueVnd: Number(r.value ?? 0),
          closeVnd,
          recordDate: r.record_date ? new Date(r.record_date).toISOString().slice(0, 10) : '',
          isVn30: (r.universe_group || '').toUpperCase().includes('VN30'),
        };
      })
      .filter((r) => r.closeVnd > 0 && r.recordDate);

    return buildDividendCalendarTable(mapped, 2.0);
  }

  // FOREIGN_FLOW
  const rows = await prisma.$queryRaw<
    Array<{ symbol: string; net5d_bil: number | null; avg20d_bil: number | null }>
  >`
    WITH ranked AS (
      SELECT symbol, net_value,
             ROW_NUMBER() OVER (PARTITION BY symbol ORDER BY trade_date DESC) AS rn
      FROM foreign_flow
      WHERE trade_date >= NOW() - INTERVAL '45 days' AND net_value IS NOT NULL
    )
    SELECT symbol,
           SUM(CASE WHEN rn <= 5 THEN net_value ELSE 0 END) / 1e9 AS net5d_bil,
           (SUM(CASE WHEN rn <= 20 THEN net_value ELSE 0 END) / 4.0) / 1e9 AS avg20d_bil
    FROM ranked
    WHERE rn <= 20
    GROUP BY symbol
    HAVING ABS(SUM(CASE WHEN rn <= 5 THEN net_value ELSE 0 END) / 1e9) >= 30
  `.catch(() => []);

  return buildForeignFlowDigestTable(
    rows.map((r) => ({
      symbol: r.symbol,
      net5dBil: Number(r.net5d_bil ?? 0),
      avg20dBil: Number(r.avg20d_bil ?? 0),
    })),
    30,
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
        markdownTable: table.markdownTable,
        factsSummary,
        revisionFeedback,
      }),
      schema: communityDigestIntroPromptV1.schema,
      maxTokens: communityDigestIntroPromptV1.maxTokens,
      temperature: communityDigestIntroPromptV1.temperature,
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
      maxWords: 110,
      requireSingleClosingQuestion: true,
    });

    if (ver.ok) {
      const cleanIntro = stripFactTagsForDisplay(res.data.intro);
      const cleanQuestion = stripFactTagsForDisplay(res.data.question);
      return {
        ok: true,
        displayContent: `${cleanIntro}\n\n${table.markdownTable}\n\n${cleanQuestion}`,
        intro: cleanIntro,
        question: cleanQuestion,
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
