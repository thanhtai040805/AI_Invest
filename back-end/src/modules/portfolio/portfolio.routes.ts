import { Router, Response, NextFunction } from 'express';
import { z } from 'zod';
import { authMiddleware, AuthRequest } from '../../middleware/auth';
import { orderWriteLimiter } from '../../middleware/rateLimiter';
import * as portfolioService from '../../services/portfolio.service';
import * as portfolioPractice from './portfolioPractice.service';

const router = Router();
router.use(authMiddleware);

router.get('/snapshot', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try { res.json(await portfolioService.getSnapshot(req.userId!)); } catch (err) { next(err); }
});

const orderSchema = z.object({
  symbol: z.string().trim().regex(/^[A-Za-z0-9.-]{1,16}$/).transform((value) => value.toUpperCase()),
  side: z.enum(['BUY', 'SELL']),
  orderType: z.enum(['LO', 'MP', 'ATO', 'ATC']).default('LO'),
  price: z.number().finite().positive().optional(),
  quantity: z.number().int().positive().multipleOf(100).max(5_000_000),
}).superRefine((order, ctx) => {
  if (order.orderType === 'LO' && order.price == null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['price'], message: 'Limit price is required' });
  }
});

const amendOrderSchema = z.object({
  price: z.number().finite().positive().optional(),
  quantity: z.number().int().positive().multipleOf(100).max(5_000_000).optional(),
}).refine((val) => val.price != null || val.quantity != null, {
  message: 'Cần cung cấp giá mới hoặc khối lượng mới để sửa lệnh.',
});

router.get('/summary', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    res.json(await portfolioService.getSummary(req.userId!));
  } catch (err) {
    next(err);
  }
});

router.get('/positions', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    res.json(await portfolioService.getPositions(req.userId!));
  } catch (err) {
    next(err);
  }
});

router.get('/engine-stats', async (_req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    res.json(await portfolioService.getEngineStats());
  } catch (err) {
    next(err);
  }
});

router.post('/order', orderWriteLimiter, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const body = orderSchema.parse(req.body);
    const order = await portfolioService.placeOrder(req.userId!, body);
    res.status(201).json(order);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Order failed';
    if (err instanceof portfolioService.PortfolioError) {
      res.status(400).json({ error: message });
      return;
    }
    next(err);
  }
});

router.patch('/order/:id', orderWriteLimiter, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const patch = amendOrderSchema.parse(req.body);
    const updated = await portfolioService.amendOrder(req.userId!, String(req.params.id), patch);
    res.json(updated);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Amend order failed';
    if (err instanceof portfolioService.PortfolioError) {
      res.status(400).json({ error: message });
      return;
    }
    next(err);
  }
});

router.delete('/order/:id', orderWriteLimiter, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const cancelled = await portfolioService.cancelOrder(req.userId!, String(req.params.id));
    res.json(cancelled);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Cancel order failed';
    if (err instanceof portfolioService.PortfolioError) {
      res.status(400).json({ error: message });
      return;
    }
    next(err);
  }
});

router.get('/orders', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    res.json(await portfolioService.getOrders(req.userId!));
  } catch (err) {
    next(err);
  }
});

router.get('/performance', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    res.json(await portfolioService.getPerformance(req.userId!));
  } catch (err) {
    next(err);
  }
});

router.get('/risk-metrics', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    res.json(await portfolioService.getRiskMetrics(req.userId!));
  } catch (err) {
    next(err);
  }
});

const charterSchema = z.object({
  styleTarget: z.enum(['T_PLUS', 'SWING', 'POSITION']),
  favoriteSectors: z.array(z.string().trim().min(1).max(40)).max(3),
  maxPosWeightPct: z.coerce.number().int().min(5).max(100),
  maxStopLossPct: z.coerce.number().int().min(2).max(35),
});

const resetAccountSchema = z.object({
  label: z.string().trim().max(80).optional(),
});

router.get('/charter', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    res.json(await portfolioPractice.getPersonalCharter(req.userId!));
  } catch (err) {
    next(err);
  }
});

router.put('/charter', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const body = charterSchema.parse(req.body ?? {});
    const charter = await portfolioPractice.savePersonalCharter(req.userId!, body);
    res.json({ charter, isCustom: true });
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: err.issues[0]?.message || 'Kỷ luật rủi ro không hợp lệ.' });
      return;
    }
    next(err);
  }
});

router.get('/archives', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    res.json({ archives: await portfolioPractice.listResetArchives(req.userId!) });
  } catch (err) {
    next(err);
  }
});

router.post('/reset', orderWriteLimiter, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const body = resetAccountSchema.parse(req.body ?? {});
    const result = await portfolioPractice.resetVirtualAccount(req.userId!, body);
    res.status(201).json(result);
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: err.issues[0]?.message || 'Tham số làm mới tài khoản không hợp lệ.' });
      return;
    }
    next(err);
  }
});

router.get('/dividends', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    res.json(await portfolioPractice.listDividendPayouts(req.userId!));
  } catch (err) {
    next(err);
  }
});

router.post('/dividends/sync', orderWriteLimiter, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const result = await portfolioPractice.syncPendingDividendsForUser(req.userId!);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

export default router;
