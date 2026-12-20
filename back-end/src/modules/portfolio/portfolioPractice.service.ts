import { Prisma } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../../config/database';
import { notificationsService } from '../notifications/notifications.service';

export interface PersonalCharterDto {
  styleTarget: 'T_PLUS' | 'SWING' | 'POSITION';
  favoriteSectors: string[];
  maxPosWeightPct: number;
  maxStopLossPct: number;
}

export const DEFAULT_PERSONAL_CHARTER: PersonalCharterDto = {
  styleTarget: 'SWING',
  favoriteSectors: ['NGAN_HANG', 'CHUNG_KHOAN', 'CONG_NGHE'],
  maxPosWeightPct: 25,
  maxStopLossPct: 7,
};

const VN_DIVIDEND_CASH_TAX_RATE = 0.05; // 5% PIT on cash dividends in Vietnam

export function normalizePersonalCharter(raw: unknown): PersonalCharterDto {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_PERSONAL_CHARTER };
  }
  const obj = raw as Record<string, unknown>;
  const styleTarget =
    obj.styleTarget === 'T_PLUS' || obj.styleTarget === 'SWING' || obj.styleTarget === 'POSITION'
      ? obj.styleTarget
      : DEFAULT_PERSONAL_CHARTER.styleTarget;
  const favoriteSectors = Array.isArray(obj.favoriteSectors)
    ? Array.from(
        new Set(
          obj.favoriteSectors
            .map((s) => String(s || '').trim().toUpperCase().slice(0, 40))
            .filter(Boolean),
        ),
      ).slice(0, 3)
    : DEFAULT_PERSONAL_CHARTER.favoriteSectors;
  const rawWeight = Number(obj.maxPosWeightPct);
  const maxPosWeightPct =
    Number.isFinite(rawWeight) && rawWeight >= 5 && rawWeight <= 100
      ? Math.round(rawWeight)
      : DEFAULT_PERSONAL_CHARTER.maxPosWeightPct;
  const rawStop = Number(obj.maxStopLossPct);
  const maxStopLossPct =
    Number.isFinite(rawStop) && rawStop >= 2 && rawStop <= 35
      ? Math.round(rawStop)
      : DEFAULT_PERSONAL_CHARTER.maxStopLossPct;
  return { styleTarget, favoriteSectors, maxPosWeightPct, maxStopLossPct };
}

export async function getPersonalCharter(userId: string): Promise<{
  charter: PersonalCharterDto;
  isCustom: boolean;
}> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { personalCharter: true },
  });
  const isCustom = Boolean(user?.personalCharter && typeof user.personalCharter === 'object');
  return {
    charter: normalizePersonalCharter(user?.personalCharter),
    isCustom,
  };
}

export async function savePersonalCharter(
  userId: string,
  input: Partial<PersonalCharterDto>,
): Promise<PersonalCharterDto> {
  const normalized = normalizePersonalCharter(input);
  await prisma.user.update({
    where: { id: userId },
    data: { personalCharter: normalized as unknown as Prisma.InputJsonValue },
  });
  return normalized;
}

export interface DividendPayoutDto {
  id: string;
  symbol: string;
  actionDate: string;
  actionType: string;
  sharesHeld: number;
  cashAmountVnd: number;
  bonusShares: number;
  note: string | null;
  paidAt: string;
}

function serializeDividend(row: {
  id: string;
  symbol: string;
  actionDate: Date;
  actionType: string;
  sharesHeld: number;
  cashAmountVnd: Decimal;
  bonusShares: number;
  note: string | null;
  paidAt: Date;
}): DividendPayoutDto {
  return {
    id: row.id,
    symbol: row.symbol,
    actionDate: row.actionDate.toISOString().slice(0, 10),
    actionType: row.actionType,
    sharesHeld: row.sharesHeld,
    cashAmountVnd: Number(row.cashAmountVnd),
    bonusShares: row.bonusShares,
    note: row.note,
    paidAt: row.paidAt.toISOString(),
  };
}

export async function listDividendPayouts(userId: string): Promise<{
  items: DividendPayoutDto[];
  totalCashVnd: number;
  totalBonusShares: number;
}> {
  const rows = await prisma.portfolioDividendPayout.findMany({
    where: { userId },
    orderBy: [{ actionDate: 'desc' }, { paidAt: 'desc' }],
    take: 50,
  });
  const items = rows.map(serializeDividend);
  const totalCashVnd = items.reduce((s, x) => s + x.cashAmountVnd, 0);
  const totalBonusShares = items.reduce((s, x) => s + x.bonusShares, 0);
  return { items, totalCashVnd, totalBonusShares };
}

export function computeDividendEntitlement(params: {
  sharesHeld: number;
  actionType: string;
  value?: number | null;
  ratio?: number | null;
}): { cashAmountVnd: number; bonusShares: number } {
  const shares = Math.max(0, Math.floor(params.sharesHeld));
  if (shares <= 0) return { cashAmountVnd: 0, bonusShares: 0 };
  const typeUpper = String(params.actionType || '').toUpperCase();
  let cashAmountVnd = 0;
  let bonusShares = 0;

  if (
    typeUpper.includes('CASH') ||
    typeUpper.includes('DIVIDEND') ||
    typeUpper.includes('TIEN')
  ) {
    const perShare = Number(params.value ?? 0);
    if (Number.isFinite(perShare) && perShare > 0) {
      // Values < 100 in some feeds represent % of 10,000 VND par value; >= 100 are raw VND/share
      const vndPerShare = perShare < 100 ? perShare * 100 : perShare;
      cashAmountVnd = Math.round(shares * vndPerShare * (1 - VN_DIVIDEND_CASH_TAX_RATE));
    }
  }

  if (
    typeUpper.includes('STOCK') ||
    typeUpper.includes('BONUS') ||
    typeUpper.includes('SPLIT') ||
    typeUpper.includes('CO_PHIEU')
  ) {
    const rawRatio = Number(params.ratio ?? 0);
    if (Number.isFinite(rawRatio) && rawRatio > 0) {
      // ratio can be decimal (e.g. 0.15 for 15%) or percentage (> 1, e.g. 15 -> 15%)
      const factor = rawRatio > 1 ? rawRatio / 100 : rawRatio;
      bonusShares = Math.floor(shares * factor);
    }
  }

  return { cashAmountVnd, bonusShares };
}

/**
 * Credits eligible HOSE cash & stock dividends from `corporate_actions` for currently held positions.
 * Strictly idempotent via `uq_portfolio_dividend_payout`.
 */
export async function syncPendingDividendsForUser(
  userId: string,
  now: Date = new Date(),
): Promise<{
  creditedCount: number;
  creditedCashVnd: number;
  creditedBonusShares: number;
  payouts: DividendPayoutDto[];
}> {
  const positions = await prisma.position.findMany({
    where: { userId, quantity: { gt: 0 } },
    select: { id: true, symbol: true, quantity: true, avgPrice: true, openedAt: true },
  });
  if (positions.length === 0) {
    return { creditedCount: 0, creditedCashVnd: 0, creditedBonusShares: 0, payouts: [] };
  }

  const symbols = positions.map((p) => p.symbol.toUpperCase());
  const actions = await prisma.corporate_actions.findMany({
    where: {
      symbol: { in: symbols },
      action_date: { lte: now },
    },
    orderBy: { action_date: 'asc' },
  });
  if (actions.length === 0) {
    return { creditedCount: 0, creditedCashVnd: 0, creditedBonusShares: 0, payouts: [] };
  }

  const existingPayouts = await prisma.portfolioDividendPayout.findMany({
    where: { userId, symbol: { in: symbols } },
    select: { symbol: true, actionDate: true, actionType: true },
  });
  const paidKeys = new Set(
    existingPayouts.map(
      (p) => `${p.symbol.toUpperCase()}|${p.actionDate.toISOString().slice(0, 10)}|${p.actionType}`,
    ),
  );

  const posBySym = new Map(positions.map((p) => [p.symbol.toUpperCase(), p]));
  const newlyCredited: DividendPayoutDto[] = [];

  for (const act of actions) {
    const sym = act.symbol.toUpperCase();
    const pos = posBySym.get(sym);
    if (!pos) continue;
    const exDate = new Date(act.action_date);
    // Must have opened position strictly before ex-dividend date
    if (pos.openedAt.getTime() >= exDate.getTime()) continue;
    const key = `${sym}|${exDate.toISOString().slice(0, 10)}|${act.action_type}`;
    if (paidKeys.has(key)) continue;

    const entitlement = computeDividendEntitlement({
      sharesHeld: pos.quantity,
      actionType: act.action_type,
      value: act.value,
      ratio: act.ratio,
    });
    if (entitlement.cashAmountVnd <= 0 && entitlement.bonusShares <= 0) continue;

    try {
      const created = await prisma.$transaction(async (tx) => {
        const freshPos = await tx.position.findUnique({ where: { id: pos.id } });
        if (!freshPos || freshPos.quantity <= 0) return null;

        const payout = await tx.portfolioDividendPayout.create({
          data: {
            userId,
            symbol: sym,
            actionDate: exDate,
            actionType: act.action_type,
            sharesHeld: freshPos.quantity,
            cashAmountVnd: new Decimal(entitlement.cashAmountVnd),
            bonusShares: entitlement.bonusShares,
            note: act.note ? String(act.note).slice(0, 240) : null,
          },
        });

        if (entitlement.cashAmountVnd > 0) {
          await tx.user.update({
            where: { id: userId },
            data: { cashBalance: { increment: new Decimal(entitlement.cashAmountVnd) } },
          });
        }
        if (entitlement.bonusShares > 0) {
          const nextQty = freshPos.quantity + entitlement.bonusShares;
          const totalCost = Number(freshPos.avgPrice) * freshPos.quantity;
          const nextAvg = nextQty > 0 ? totalCost / nextQty : Number(freshPos.avgPrice);
          await tx.position.update({
            where: { id: freshPos.id },
            data: {
              quantity: nextQty,
              avgPrice: new Decimal(nextAvg.toFixed(2)),
            },
          });
        }
        return payout;
      });

      if (created) {
        paidKeys.add(key);
        const dto = serializeDividend(created);
        newlyCredited.push(dto);

        const parts: string[] = [];
        if (dto.cashAmountVnd > 0) parts.push(`+${dto.cashAmountVnd.toLocaleString('vi-VN')} ₫ tiền mặt (sau thuế 5%)`);
        if (dto.bonusShares > 0) parts.push(`+${dto.bonusShares.toLocaleString('vi-VN')} CP thưởng`);
        notificationsService.notifyAsync({
          userId,
          category: 'TRADE',
          type: 'DIVIDEND_PAID',
          title: `Nhận cổ tức ${sym}`,
          body: `Tài khoản ảo vừa được hạch toán ${parts.join(' và ')} từ ${dto.sharesHeld.toLocaleString('vi-VN')} CP ${sym}.`,
          link: '/portfolio',
          symbol: sym,
          dedupeKey: `dividend_paid:${dto.id}`,
        });
      }
    } catch (err: unknown) {
      if ((err as { code?: string })?.code !== 'P2002') {
        console.warn('[PortfolioDividends] failed crediting dividend:', (err as Error)?.message || err);
      }
    }
  }

  return {
    creditedCount: newlyCredited.length,
    creditedCashVnd: newlyCredited.reduce((s, p) => s + p.cashAmountVnd, 0),
    creditedBonusShares: newlyCredited.reduce((s, p) => s + p.bonusShares, 0),
    payouts: newlyCredited,
  };
}
