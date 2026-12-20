import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { authMiddleware, AuthRequest } from '../../middleware/auth';
import prisma from '../../config/database';
import {
  BUILTIN_SCREENER_PRESETS,
  getScreenerUniverse,
  screenStocksDirect,
} from './screener.service';

const router = Router();

const filterSchema = z.object({
  exchange: z.string().optional(),
  peMin: z.number().optional(),
  peMax: z.number().optional(),
  pbMin: z.number().optional(),
  pbMax: z.number().optional(),
  roeMin: z.number().optional(),
  roeMax: z.number().optional(),
  rsiMin: z.number().optional(),
  rsiMax: z.number().optional(),
  deMin: z.number().optional(),
  deMax: z.number().optional(),
  marketCapMin: z.number().optional(),
  marketCapMax: z.number().optional(),
  volumeMin: z.number().optional(),
  sort: z.string().optional(),
  sortDir: z.enum(['asc', 'desc']).optional(),
  limit: z.number().optional(),
  offset: z.number().optional(),
});

const universeQuerySchema = z.object({
  exchange: z.string().trim().min(1).max(16).optional(),
});

const presetSchema = z.object({
  name: z.string().min(1),
  filters: filterSchema,
});

async function handle(
  req: Request,
  res: Response,
  next: NextFunction,
  fn: () => Promise<unknown>,
): Promise<void> {
  try {
    res.json(await fn());
  } catch (err) {
    next(err);
  }
}

router.get('/presets/builtin', (_req, res) => {
  res.json(BUILTIN_SCREENER_PRESETS);
});

router.get('/universe', (req, res, next) => {
  res.setHeader('Content-Signal', 'search=yes, ai-input=yes, ai-train=no');
  const parsed = universeQuerySchema.safeParse({
    exchange: typeof req.query.exchange === 'string' ? req.query.exchange : undefined,
  });
  const exchange = parsed.success ? parsed.data.exchange : undefined;
  return handle(req, res, next, () => getScreenerUniverse(exchange));
});

router.post('/filter', (req, res, next) => {
  const filters = filterSchema.parse(req.body);
  return handle(req, res, next, () => screenStocksDirect(filters));
});

router.get('/presets', authMiddleware, async (req: AuthRequest, res, next) => {
  try {
    const presets = await prisma.screenerPreset.findMany({
      where: { userId: req.userId! },
      orderBy: { createdAt: 'desc' },
    });
    res.json(presets);
  } catch (err) {
    next(err);
  }
});

router.post('/presets', authMiddleware, async (req: AuthRequest, res, next) => {
  try {
    const { name, filters } = presetSchema.parse(req.body);
    const preset = await prisma.screenerPreset.create({
      data: { userId: req.userId!, name, filters },
    });
    res.status(201).json(preset);
  } catch (err) {
    next(err);
  }
});

router.delete('/presets/:id', authMiddleware, async (req: AuthRequest, res, next) => {
  try {
    await prisma.screenerPreset.deleteMany({
      where: { id: req.params.id, userId: req.userId! },
    });
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

export default router;
