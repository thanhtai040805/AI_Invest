import { Prisma } from '@prisma/client';
import prisma from '../../config/database';
import { socketService } from '../../services/socket.service';
import { syncPendingDividendsForUser } from '../portfolio/portfolioPractice.service';

export type NotificationCategory = 'TRADE' | 'COMMUNITY' | 'BILLING' | 'SYSTEM';

export const NOTIFICATION_CATEGORIES: ReadonlySet<NotificationCategory> = new Set([
  'TRADE',
  'COMMUNITY',
  'BILLING',
  'SYSTEM',
]);

export interface NotificationDto {
  id: string;
  userId: string;
  category: NotificationCategory;
  type: string;
  title: string;
  body: string;
  link: string | null;
  symbol: string | null;
  metadata: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string;
}

export interface CreateNotificationInput {
  userId: string;
  category: NotificationCategory;
  type: string;
  title: string;
  body: string;
  link?: string | null;
  symbol?: string | null;
  dedupeKey?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface ListNotificationsResult {
  items: NotificationDto[];
  unreadCount: number;
  categoryCounts: Record<'ALL' | NotificationCategory, number>;
  nextCursor: string | null;
}

export class NotificationError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function sanitizeNotificationLink(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null;
  return trimmed.slice(0, 240);
}

export function normalizeNotificationSymbol(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const clean = raw.trim().toUpperCase();
  if (!/^[A-Z0-9.-]{2,12}$/.test(clean)) return null;
  return clean;
}

export function computeHoseT25UnlockAt(executedAt: Date): Date {
  // Convert to ICT (+07:00) calendar date, advance 2 weekdays (T+2), unlock at 13:00 ICT (06:00 UTC)
  const ictMs = executedAt.getTime() + 7 * 3_600_000;
  const d = new Date(ictMs);
  let y = d.getUTCFullYear();
  let m = d.getUTCMonth();
  let day = d.getUTCDate();
  let added = 0;
  while (added < 2) {
    const next = new Date(Date.UTC(y, m, day + 1));
    y = next.getUTCFullYear();
    m = next.getUTCMonth();
    day = next.getUTCDate();
    const dow = next.getUTCDay();
    if (dow !== 0 && dow !== 6) added++;
  }
  // 13:00 ICT === 06:00 UTC on T+2
  return new Date(Date.UTC(y, m, day, 6, 0, 0, 0));
}

function serializeNotification(row: {
  id: string;
  userId: string;
  category: string;
  type: string;
  title: string;
  body: string;
  link: string | null;
  symbol: string | null;
  metadata: unknown;
  readAt: Date | null;
  createdAt: Date;
}): NotificationDto {
  const cat = NOTIFICATION_CATEGORIES.has(row.category as NotificationCategory)
    ? (row.category as NotificationCategory)
    : 'SYSTEM';
  const meta =
    row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
      ? (row.metadata as Record<string, unknown>)
      : null;
  return {
    id: row.id,
    userId: row.userId,
    category: cat,
    type: row.type,
    title: row.title,
    body: row.body,
    link: row.link,
    symbol: row.symbol,
    metadata: meta,
    readAt: row.readAt ? row.readAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

function formatVndInteger(n: number): string {
  return Math.round(n).toLocaleString('vi-VN');
}

function formatShortDateVi(dateStr: string): string {
  const [y, m, d] = dateStr.slice(0, 10).split('-');
  if (!y || !m || !d) return dateStr;
  return `${d}/${m}/${y}`;
}

export class NotificationsService {
  private readonly db: typeof prisma;
  private readonly emitFn: (userId: string, payload: NotificationDto) => void;
  private readonly syncThrottle = new Map<string, number>();
  private readonly dividendSyncThrottle = new Map<string, number>();
  private readonly inFlightSyncs = new Set<string>();
  private latestWarRoomCache: { date: string; regime: string; fetchedAt: number } | null = null;

  constructor(deps?: {
    db?: typeof prisma;
    emitFn?: (userId: string, payload: NotificationDto) => void;
  }) {
    this.db = deps?.db ?? prisma;
    this.emitFn =
      deps?.emitFn ??
      ((userId, payload) => {
        socketService.emitNotification(userId, payload);
      });
  }

  private hasNotificationDelegate(): boolean {
    return typeof (this.db as unknown as { notification?: { create?: unknown } }).notification?.create === 'function';
  }

  async createNotification(
    input: CreateNotificationInput,
  ): Promise<{ created: boolean; notification: NotificationDto | null }> {
    if (!input.userId || !this.hasNotificationDelegate()) {
      return { created: false, notification: null };
    }
    const category: NotificationCategory = NOTIFICATION_CATEGORIES.has(input.category)
      ? input.category
      : 'SYSTEM';
    const title = String(input.title || '').trim().slice(0, 180);
    const body = String(input.body || '').trim().slice(0, 500);
    if (!title || !body) {
      return { created: false, notification: null };
    }
    const dedupeKey = input.dedupeKey ? String(input.dedupeKey).trim().slice(0, 128) : null;
    const link = sanitizeNotificationLink(input.link);
    const symbol = normalizeNotificationSymbol(input.symbol);

    // Fast indexed pre-check avoids Prisma P2002 stderr error spam on idempotent derived syncs
    if (
      dedupeKey &&
      typeof (this.db as unknown as { notification?: { findUnique?: Function } }).notification
        ?.findUnique === 'function'
    ) {
      try {
        const existing = await this.db.notification.findUnique({
          where: { userId_dedupeKey: { userId: input.userId, dedupeKey } },
          select: { id: true },
        });
        if (existing) {
          return { created: false, notification: null };
        }
      } catch {
        // Fall through to unique-constraint create guard
      }
    }

    try {
      const row = await this.db.notification.create({
        data: {
          userId: input.userId,
          category,
          type: String(input.type || 'SYSTEM').trim().slice(0, 48),
          title,
          body,
          link,
          symbol,
          dedupeKey,
          metadata: (input.metadata ?? undefined) as Prisma.InputJsonValue | undefined,
        },
      });
      const dto = serializeNotification(row);
      try {
        this.emitFn(input.userId, dto);
      } catch {
        // Non-fatal socket emit failure
      }
      return { created: true, notification: dto };
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code === 'P2002') {
        return { created: false, notification: null };
      }
      console.warn('[Notifications] createNotification failed:', (err as Error)?.message || err);
      return { created: false, notification: null };
    }
  }

  /**
   * Non-blocking fire-and-forget wrapper for event producers (orders, community, billing).
   */
  notifyAsync(input: CreateNotificationInput): void {
    void this.createNotification(input).catch(() => {});
  }

  async notifyOrderEvent(params: {
    userId: string;
    orderId: string;
    symbol: string;
    side: 'BUY' | 'SELL' | string;
    status: string;
    filledQuantity: number;
    totalQuantity: number;
    avgPrice: number;
  }): Promise<void> {
    const sym = params.symbol.toUpperCase();
    const sideVi = params.side.toUpperCase() === 'BUY' ? 'Mua' : 'Bán';
    const status = params.status.toUpperCase();

    if (status === 'FILLED') {
      await this.createNotification({
        userId: params.userId,
        category: 'TRADE',
        type: 'ORDER_FILLED',
        title: `Khớp lệnh ${sideVi} ${sym}`,
        body: `Đã khớp đủ ${formatVndInteger(params.filledQuantity)} CP ${sym} giá TB ${formatVndInteger(params.avgPrice)} ₫.`,
        link: `/trade?symbol=${encodeURIComponent(sym)}`,
        symbol: sym,
        dedupeKey: `order_filled:${params.orderId}`,
        metadata: {
          orderId: params.orderId,
          side: params.side,
          filledQuantity: params.filledQuantity,
          avgPrice: params.avgPrice,
        },
      });
    } else if (status === 'PARTIALLY_FILLED' && params.filledQuantity > 0) {
      await this.createNotification({
        userId: params.userId,
        category: 'TRADE',
        type: 'ORDER_PARTIAL',
        title: `Khớp một phần lệnh ${sideVi} ${sym}`,
        body: `Đã khớp ${formatVndInteger(params.filledQuantity)}/${formatVndInteger(params.totalQuantity)} CP ${sym} giá TB ${formatVndInteger(params.avgPrice)} ₫.`,
        link: `/trade?symbol=${encodeURIComponent(sym)}`,
        symbol: sym,
        dedupeKey: `order_partial:${params.orderId}:${params.filledQuantity}`,
        metadata: {
          orderId: params.orderId,
          side: params.side,
          filledQuantity: params.filledQuantity,
          totalQuantity: params.totalQuantity,
        },
      });
    } else if (status === 'CANCELLED') {
      await this.createNotification({
        userId: params.userId,
        category: 'TRADE',
        type: 'ORDER_CANCELLED',
        title: `Đã hủy lệnh ${sideVi} ${sym}`,
        body: `Lệnh ${sideVi} ${formatVndInteger(params.totalQuantity)} CP ${sym} đã được hủy và giải tỏa ký quỹ.`,
        link: `/trade?symbol=${encodeURIComponent(sym)}`,
        symbol: sym,
        dedupeKey: `order_cancelled:${params.orderId}`,
        metadata: { orderId: params.orderId },
      });
    }
  }

  private async getLatestWarRoomInfo(): Promise<{ date: string; regime: string } | null> {
    const nowMs = Date.now();
    if (this.latestWarRoomCache && nowMs - this.latestWarRoomCache.fetchedAt < 5 * 60_000) {
      return { date: this.latestWarRoomCache.date, regime: this.latestWarRoomCache.regime };
    }
    try {
      const delegate = (this.db as unknown as { market_regimes?: { findFirst?: Function } }).market_regimes;
      if (typeof delegate?.findFirst !== 'function') return null;
      const latest = await this.db.market_regimes.findFirst({
        orderBy: { date: 'desc' },
        select: { date: true, current_regime: true },
      });
      if (!latest?.date) return null;
      const dateStr = new Date(latest.date).toISOString().slice(0, 10);
      const regime = String(latest.current_regime || 'NEUTRAL');
      this.latestWarRoomCache = { date: dateStr, regime, fetchedAt: nowMs };
      return { date: dateStr, regime };
    } catch {
      return null;
    }
  }

  /**
   * Idempotently derives T+2.5 settlement, billing expiry, War Room, and auto HOSE dividends in parallel.
   * Throttled per user with bounded LRU maps & in-flight deduplication so cold & warm loads stay fast.
   */
  async syncDerivedNotifications(userId: string, now: Date = new Date()): Promise<void> {
    if (!this.hasNotificationDelegate()) return;
    if (this.inFlightSyncs.has(userId)) return;
    const last = this.syncThrottle.get(userId) ?? 0;
    if (now.getTime() - last < 60_000) return;

    this.inFlightSyncs.add(userId);
    this.syncThrottle.set(userId, now.getTime());
    if (this.syncThrottle.size > 2000) {
      const oldestKey = this.syncThrottle.keys().next().value;
      if (oldestKey) this.syncThrottle.delete(oldestKey);
    }

    try {
      const shouldSyncDividends =
        this.db === prisma &&
        now.getTime() - (this.dividendSyncThrottle.get(userId) ?? 0) >= 6 * 3_600_000;
      if (shouldSyncDividends) {
        this.dividendSyncThrottle.set(userId, now.getTime());
        if (this.dividendSyncThrottle.size > 2000) {
          const oldestDiv = this.dividendSyncThrottle.keys().next().value;
          if (oldestDiv) this.dividendSyncThrottle.delete(oldestDiv);
        }
      }

      await Promise.allSettled([
        // 1. T+2.5 settlement notices for recently filled BUY orders still held
        (async () => {
          const tenDaysAgo = new Date(now.getTime() - 10 * 86_400_000);
          const [recentBuys, positions] = await Promise.all([
            this.db.order.findMany({
              where: {
                userId,
                side: 'BUY',
                status: { in: ['FILLED', 'PARTIALLY_FILLED'] },
                createdAt: { gte: tenDaysAgo },
              },
              orderBy: { createdAt: 'desc' },
              take: 15,
              select: { id: true, symbol: true, quantity: true, createdAt: true },
            }),
            this.db.position.findMany({
              where: { userId, quantity: { gt: 0 } },
              select: { symbol: true },
            }),
          ]);
          const heldSet = new Set(positions.map((p) => p.symbol.toUpperCase()));
          for (const ord of recentBuys) {
            const sym = ord.symbol.toUpperCase();
            if (!heldSet.has(sym)) continue;
            const unlockAt = computeHoseT25UnlockAt(ord.createdAt);
            if (now.getTime() >= unlockAt.getTime() && now.getTime() - unlockAt.getTime() <= 7 * 86_400_000) {
              await this.createNotification({
                userId,
                category: 'TRADE',
                type: 'T2_SETTLED',
                title: `Cổ phiếu ${sym} đã về tài khoản (T+2.5)`,
                body: `${formatVndInteger(ord.quantity)} CP ${sym} đã hoàn tất thanh toán T+2.5 và sẵn sàng đặt lệnh bán.`,
                link: '/portfolio',
                symbol: sym,
                dedupeKey: `t2_settled:${ord.id}`,
              });
            }
          }
        })(),

        // 2. Billing expiry reminder (<= 72h remaining on paid subscription)
        (async () => {
          const subDelegate = (this.db as unknown as { userSubscription?: { findFirst?: Function } }).userSubscription;
          if (typeof subDelegate?.findFirst !== 'function') return;
          const soon = new Date(now.getTime() + 3 * 86_400_000);
          const expiringSub = await this.db.userSubscription.findFirst({
            where: {
              userId,
              status: 'ACTIVE',
              planCode: { not: 'FREE' },
              currentPeriodEnd: { gt: now, lte: soon },
            },
            orderBy: { currentPeriodEnd: 'desc' },
            select: { id: true, planCode: true, currentPeriodEnd: true },
          });
          if (expiringSub) {
            const daysLeft = Math.max(
              1,
              Math.ceil((expiringSub.currentPeriodEnd.getTime() - now.getTime()) / 86_400_000),
            );
            await this.createNotification({
              userId,
              category: 'BILLING',
              type: 'BILLING_EXPIRING',
              title: `Gói ${expiringSub.planCode} sắp hết hạn (còn ${daysLeft} ngày)`,
              body: `Gia hạn sớm gói ${expiringSub.planCode} để giữ nguyên hạn mức AI tuần và không bị gián đoạn phân tích.`,
              link: '/billing',
              dedupeKey: `billing_expiring:${expiringSub.id}`,
            });
          }
        })(),

        // 3. Latest AI War Room session update
        (async () => {
          const warRoom = await this.getLatestWarRoomInfo();
          if (!warRoom) return;
          const regimeMap: Record<string, string> = {
            BULL_TREND: 'Xu hướng tăng',
            ACCUMULATION: 'Tích lũy',
            SIDEWAYS: 'Đi ngang phân hóa',
            HIGH_VOLATILITY: 'Biến động cao',
            BEAR_TREND: 'Phòng thủ / Giảm',
            CRISIS: 'Cảnh báo rủi ro cao',
          };
          const regimeVi = regimeMap[warRoom.regime.toUpperCase()] ?? warRoom.regime;
          await this.createNotification({
            userId,
            category: 'SYSTEM',
            type: 'WAR_ROOM_UPDATE',
            title: `AI War Room phiên ${formatShortDateVi(warRoom.date)} đã sẵn sàng`,
            body: `12 AI Agents đã cập nhật pha thị trường (${regimeVi}), bộ lọc cổ phiếu và danh mục mẫu HOSE.`,
            link: `/agent?date=${warRoom.date}`,
            dedupeKey: `war_room:${warRoom.date}`,
          });
        })(),

        // 4. Auto HOSE Dividends payout check (at most once per 6 hours per user)
        shouldSyncDividends ? syncPendingDividendsForUser(userId).catch(() => null) : Promise.resolve(null),
      ]);
    } finally {
      this.inFlightSyncs.delete(userId);
    }
  }

  /**
   * Non-blocking deferred trigger for derived notifications — yields the DB pool to the active HTTP read first
   * so GET /unread-count and GET /list stay sub-15ms even on cold start.
   * Any newly created notifications push immediately to the user via Socket.IO `notification:new`.
   */
  syncDerivedNotificationsBackground(userId: string): void {
    const last = this.syncThrottle.get(userId) ?? 0;
    if (Date.now() - last < 60_000 || this.inFlightSyncs.has(userId)) return;
    const timer = setTimeout(() => {
      void this.syncDerivedNotifications(userId).catch(() => {});
    }, 120);
    if (typeof timer.unref === 'function') timer.unref();
  }

  async getUnreadSummary(userId: string): Promise<{
    unreadCount: number;
    categoryCounts: Record<'ALL' | NotificationCategory, number>;
  }> {
    const empty: Record<'ALL' | NotificationCategory, number> = {
      ALL: 0,
      TRADE: 0,
      COMMUNITY: 0,
      BILLING: 0,
      SYSTEM: 0,
    };
    if (!this.hasNotificationDelegate()) {
      return { unreadCount: 0, categoryCounts: empty };
    }
    const grouped = await this.db.notification.groupBy({
      by: ['category'],
      where: { userId, readAt: null },
      _count: { _all: true },
    });
    let total = 0;
    for (const row of grouped) {
      const count = Number(row._count._all ?? 0);
      total += count;
      if (NOTIFICATION_CATEGORIES.has(row.category as NotificationCategory)) {
        empty[row.category as NotificationCategory] = count;
      }
    }
    empty.ALL = total;
    return { unreadCount: total, categoryCounts: empty };
  }

  async listForUser(
    userId: string,
    params?: {
      category?: string;
      unreadOnly?: boolean;
      limit?: number;
      cursor?: string;
    },
  ): Promise<ListNotificationsResult> {
    // Non-blocking derived sync so opening the Bell popover renders immediately (<15ms cold)
    this.syncDerivedNotificationsBackground(userId);

    const limit = Math.min(50, Math.max(1, Number(params?.limit ?? 25) || 25));
    const rawCat = String(params?.category || 'ALL').toUpperCase();
    const where: Prisma.NotificationWhereInput = { userId };
    if (rawCat !== 'ALL' && NOTIFICATION_CATEGORIES.has(rawCat as NotificationCategory)) {
      where.category = rawCat;
    }
    if (params?.unreadOnly) {
      where.readAt = null;
    }

    let cursorDate: Date | null = null;
    if (params?.cursor) {
      const parsed = new Date(params.cursor);
      if (!Number.isNaN(parsed.getTime())) {
        cursorDate = parsed;
        where.createdAt = { lt: cursorDate };
      }
    }

    const [rows, summary] = await Promise.all([
      this.db.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
      }),
      this.getUnreadSummary(userId),
    ]);

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore && sliced.length > 0 ? sliced[sliced.length - 1].createdAt.toISOString() : null;

    return {
      items: sliced.map(serializeNotification),
      unreadCount: summary.unreadCount,
      categoryCounts: summary.categoryCounts,
      nextCursor,
    };
  }

  async markRead(userId: string, notificationId: string): Promise<{ unreadCount: number }> {
    const existing = await this.db.notification.findFirst({
      where: { id: notificationId, userId },
      select: { id: true, readAt: true },
    });
    if (!existing) {
      throw new NotificationError(404, 'NOTIFICATION_NOT_FOUND', 'Không tìm thấy thông báo.');
    }
    if (!existing.readAt) {
      await this.db.notification.update({
        where: { id: existing.id },
        data: { readAt: new Date() },
      });
    }
    const summary = await this.getUnreadSummary(userId);
    return { unreadCount: summary.unreadCount };
  }

  async markAllRead(
    userId: string,
    category?: string,
  ): Promise<{ updatedCount: number; unreadCount: number }> {
    const rawCat = String(category || 'ALL').toUpperCase();
    const where: Prisma.NotificationWhereInput = { userId, readAt: null };
    if (rawCat !== 'ALL' && NOTIFICATION_CATEGORIES.has(rawCat as NotificationCategory)) {
      where.category = rawCat;
    }
    const updated = await this.db.notification.updateMany({
      where,
      data: { readAt: new Date() },
    });
    const summary = await this.getUnreadSummary(userId);
    return { updatedCount: updated.count, unreadCount: summary.unreadCount };
  }

  async deleteNotification(userId: string, notificationId: string): Promise<{ unreadCount: number }> {
    const deleted = await this.db.notification.deleteMany({
      where: { id: notificationId, userId },
    });
    if (deleted.count === 0) {
      throw new NotificationError(404, 'NOTIFICATION_NOT_FOUND', 'Không tìm thấy thông báo.');
    }
    const summary = await this.getUnreadSummary(userId);
    return { unreadCount: summary.unreadCount };
  }
}

export const notificationsService = new NotificationsService();
