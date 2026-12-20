import { Router, Response, NextFunction } from 'express';
import { z } from 'zod';
import { authMiddleware, optionalAuth, AuthRequest } from '../../middleware/auth';
import {
  getArenaLeaderboard,
  getArenaProfile,
  getHeadToHeadComparison,
  getRivalInsight,
  lookupVerifiedPositionForSymbol,
  updateArenaPrivacy,
  type ArenaPeriod,
  type ArenaSortBy,
} from './arena.service';

const router = Router();

const periodSchema = z.enum(['30d', '90d', 'all']).optional().default('all');
const sortBySchema = z.enum(['return', 'risk', 'drawdown']).optional().default('return');
const limitSchema = z.coerce.number().int().min(5).max(50).optional().default(30);
const privacySchema = z.object({ arenaPublic: z.boolean() });
const symbolSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9.-]{2,12}$/)
  .transform((s) => s.toUpperCase());

router.get('/leaderboard', optionalAuth, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const period = periodSchema.parse(req.query.period) as ArenaPeriod;
    const sortBy = sortBySchema.parse(req.query.sortBy) as ArenaSortBy;
    const limit = limitSchema.parse(req.query.limit);
    const data = await getArenaLeaderboard({
      period,
      sortBy,
      limit,
      viewerUserId: req.userId ?? null,
    });
    res.json(data);
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: 'Tham số bảng xếp hạng không hợp lệ.' });
      return;
    }
    next(err);
  }
});

router.get('/head-to-head', authMiddleware, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const period = periodSchema.parse(req.query.period) as ArenaPeriod;
    const opponentId = typeof req.query.opponentId === 'string' ? req.query.opponentId.trim() : null;
    const data = await getHeadToHeadComparison(req.userId!, period, opponentId);
    res.json(data);
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: 'Tham số so kè không hợp lệ.' });
      return;
    }
    next(err);
  }
});

router.get('/rival/:targetId', optionalAuth, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const targetId = String(req.params.targetId || '').trim();
    const period = periodSchema.parse(req.query.period) as ArenaPeriod;
    if (!targetId) {
      res.status(400).json({ error: 'Thiếu mã đối thủ cần soi danh mục.' });
      return;
    }
    const data = await getRivalInsight(targetId, req.userId ?? null, period);
    if (!data) {
      res.status(404).json({ error: 'Không tìm thấy đối thủ công khai trong Đấu trường.' });
      return;
    }
    res.json(data);
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: 'Tham số soi danh mục không hợp lệ.' });
      return;
    }
    next(err);
  }
});

router.patch('/privacy', authMiddleware, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const body = privacySchema.parse(req.body ?? {});
    const result = await updateArenaPrivacy(req.userId!, body.arenaPublic);
    res.json(result);
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: 'Cài đặt quyền riêng tư không hợp lệ.' });
      return;
    }
    next(err);
  }
});

router.get('/profile/:userId', optionalAuth, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const targetUserId = String(req.params.userId || '').trim();
    if (!targetUserId) {
      res.status(400).json({ error: 'Thiếu mã thành viên.' });
      return;
    }
    const data = await getArenaProfile(targetUserId, req.userId ?? null);
    res.json(data);
  } catch (err) {
    next(err);
  }
});

router.get('/verified-position/:symbol', authMiddleware, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const symbol = symbolSchema.parse(req.params.symbol);
    const verifiedPosition = await lookupVerifiedPositionForSymbol(req.userId!, symbol);
    res.json({ symbol, verifiedPosition });
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: 'Mã cổ phiếu không hợp lệ.' });
      return;
    }
    next(err);
  }
});

export default router;
