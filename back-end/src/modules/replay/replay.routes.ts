import { Router, Response, NextFunction } from 'express';
import { z } from 'zod';
import { authMiddleware, optionalAuth, AuthRequest } from '../../middleware/auth';
import {
  completeReplaySession,
  getReplayHistory,
  getReplayLeaderboard,
  ReplayError,
  startReplaySession,
  type ReplayScenarioMode,
} from './replay.service';

const router = Router();

const startSessionSchema = z.object({
  mode: z.enum(['RANDOM', 'CRASH_2022', 'BULL_2023', 'CONSOLIDATION_2024', 'CUSTOM']).optional().default('RANDOM'),
  barsToPlay: z.coerce.number().int().min(30).max(90).optional().default(60),
  symbol: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9.-]{2,12}$/)
    .optional(),
});

const completeSessionSchema = z.object({
  sessionToken: z.string().min(20).max(4096),
  trades: z
    .array(
      z.object({
        barIndex: z.coerce.number().int().min(0).max(500),
        side: z.enum(['BUY', 'SELL']),
        quantity: z.coerce.number().int().min(100).max(50_000_000),
      }),
    )
    .max(200),
});

function handleReplayError(err: unknown, res: Response, next: NextFunction) {
  if (err instanceof ReplayError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  if (err instanceof z.ZodError) {
    res.status(400).json({ error: err.issues[0]?.message || 'Tham số phòng tập không hợp lệ.' });
    return;
  }
  next(err);
}

router.post('/session', authMiddleware, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const body = startSessionSchema.parse(req.body ?? {});
    const session = await startReplaySession({
      userId: req.userId!,
      mode: body.mode as ReplayScenarioMode,
      barsToPlay: body.barsToPlay,
      symbol: body.symbol,
    });
    res.status(201).json(session);
  } catch (err) {
    handleReplayError(err, res, next);
  }
});

router.post('/complete', authMiddleware, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const body = completeSessionSchema.parse(req.body ?? {});
    const result = await completeReplaySession({
      userId: req.userId!,
      sessionToken: body.sessionToken,
      trades: body.trades,
    });
    res.status(201).json(result);
  } catch (err) {
    handleReplayError(err, res, next);
  }
});

router.get('/history', authMiddleware, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    res.json(await getReplayHistory(req.userId!));
  } catch (err) {
    handleReplayError(err, res, next);
  }
});

router.get('/leaderboard', optionalAuth, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const limit = Math.min(50, Math.max(5, Number(req.query.limit ?? 20) || 20));
    res.json(await getReplayLeaderboard(limit));
  } catch (err) {
    handleReplayError(err, res, next);
  }
});

export default router;
