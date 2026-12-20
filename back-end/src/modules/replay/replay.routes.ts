import { Router, Response, NextFunction } from 'express';
import { z } from 'zod';
import { authMiddleware, optionalAuth, AuthRequest } from '../../middleware/auth';
import {
  forfeitReplaySession,
  getActiveReplaySession,
  getReplayEntitlements,
  getReplayHistory,
  getReplayLeaderboard,
  placeReplayOrder,
  ReplayError,
  startReplaySession,
  stepReplaySession,
  updateReplaySltp,
  type ReplayScenarioMode,
} from './replay.service';

const router = Router();

const startSessionSchema = z.object({
  mode: z.enum(['RANDOM', 'CRASH_2022', 'BULL_2023', 'CONSOLIDATION_2024']).optional().default('RANDOM'),
  barsToPlay: z.coerce.number().int().min(40).max(90).optional(),
  sectorFilter: z.string().trim().max(60).optional().nullable(),
});

const sessionIdParamSchema = z.string().uuid();

const orderSchema = z.object({
  side: z.enum(['BUY', 'SELL']),
  quantity: z.coerce.number().int().min(100).max(50_000_000),
});

const sltpSchema = z.object({
  stopLossPrice: z.coerce.number().min(0).max(10_000_000).nullable().optional().default(null),
  takeProfitPrice: z.coerce.number().min(0).max(10_000_000).nullable().optional().default(null),
});

const stepSchema = z.object({
  steps: z.coerce.number().int().min(1).max(5).optional().default(1),
});

function handleReplayError(err: unknown, res: Response, next: NextFunction) {
  if (err instanceof ReplayError) {
    res.status(err.status).json({
      error: err.message,
      code: err.code,
      ...(err.meta ? { meta: err.meta } : {}),
    });
    return;
  }
  if (err instanceof z.ZodError) {
    res.status(400).json({ error: err.issues[0]?.message || 'Tham số phòng tập không hợp lệ.' });
    return;
  }
  next(err);
}

router.get('/entitlements', authMiddleware, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    res.json(await getReplayEntitlements(req.userId!));
  } catch (err) {
    handleReplayError(err, res, next);
  }
});

router.get('/active', authMiddleware, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    res.json(await getActiveReplaySession(req.userId!));
  } catch (err) {
    handleReplayError(err, res, next);
  }
});

router.post('/session', authMiddleware, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const body = startSessionSchema.parse(req.body ?? {});
    const result = await startReplaySession({
      userId: req.userId!,
      mode: body.mode as ReplayScenarioMode,
      barsToPlay: body.barsToPlay,
      sectorFilter: body.sectorFilter ?? null,
    });
    res.status(201).json(result);
  } catch (err) {
    handleReplayError(err, res, next);
  }
});

router.post('/session/:sessionId/order', authMiddleware, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const sessionId = sessionIdParamSchema.parse(req.params.sessionId);
    const body = orderSchema.parse(req.body ?? {});
    const result = await placeReplayOrder({
      userId: req.userId!,
      sessionId,
      side: body.side,
      quantity: body.quantity,
    });
    res.status(201).json(result);
  } catch (err) {
    handleReplayError(err, res, next);
  }
});

router.put('/session/:sessionId/sltp', authMiddleware, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const sessionId = sessionIdParamSchema.parse(req.params.sessionId);
    const body = sltpSchema.parse(req.body ?? {});
    const result = await updateReplaySltp({
      userId: req.userId!,
      sessionId,
      stopLossPrice: body.stopLossPrice && body.stopLossPrice > 0 ? body.stopLossPrice : null,
      takeProfitPrice: body.takeProfitPrice && body.takeProfitPrice > 0 ? body.takeProfitPrice : null,
    });
    res.json(result);
  } catch (err) {
    handleReplayError(err, res, next);
  }
});

router.post('/session/:sessionId/step', authMiddleware, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const sessionId = sessionIdParamSchema.parse(req.params.sessionId);
    const body = stepSchema.parse(req.body ?? {});
    const result = await stepReplaySession({
      userId: req.userId!,
      sessionId,
      steps: body.steps,
    });
    res.json(result);
  } catch (err) {
    handleReplayError(err, res, next);
  }
});

router.post('/session/:sessionId/forfeit', authMiddleware, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const sessionId = sessionIdParamSchema.parse(req.params.sessionId);
    const result = await forfeitReplaySession({
      userId: req.userId!,
      sessionId,
    });
    res.json(result);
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
