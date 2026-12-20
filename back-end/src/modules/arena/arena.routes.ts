import { Router, Response, NextFunction } from 'express';
import { z } from 'zod';
import { authMiddleware, optionalAuth, AuthRequest } from '../../middleware/auth';
import {
  getArenaLeaderboard,
  getArenaProfile,
  getHeadToHeadComparison,
  lookupVerifiedPositionForSymbol,
  updateArenaPrivacy,
  type ArenaPeriod,
} from './arena.service';

const router = Router();

const periodSchema = z.enum(['30d', '90d', 'all']).optional().default('all');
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
    const limit = limitSchema.parse(req.query.limit);
    const data = await getArenaLeaderboard({
      period,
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
    const data = await getHeadToHeadComparison(req.userId!, period);
    res.json(data);
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: 'Tham số so kè không hợp lệ.' });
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
