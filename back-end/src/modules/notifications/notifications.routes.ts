import { Router, Response, NextFunction } from 'express';
import { z } from 'zod';
import { authMiddleware, AuthRequest } from '../../middleware/auth';
import { NotificationError, notificationsService } from './notifications.service';

const router = Router();
router.use(authMiddleware);

const listQuerySchema = z.object({
  category: z.enum(['ALL', 'TRADE', 'COMMUNITY', 'BILLING', 'SYSTEM']).optional().default('ALL'),
  unreadOnly: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => v === true || v === 'true' || v === '1'),
  limit: z.coerce.number().int().min(1).max(50).optional().default(25),
  cursor: z.string().trim().max(64).optional(),
});

const readAllBodySchema = z.object({
  category: z.enum(['ALL', 'TRADE', 'COMMUNITY', 'BILLING', 'SYSTEM']).optional().default('ALL'),
});

const idParamSchema = z.string().uuid('Mã thông báo không hợp lệ.');

function handleNotificationError(err: unknown, res: Response, next: NextFunction) {
  if (err instanceof NotificationError) {
    return res.status(err.status).json({ error: err.message, code: err.code });
  }
  if (err instanceof z.ZodError) {
    return res.status(400).json({
      error: err.issues[0]?.message || 'Tham số thông báo không hợp lệ.',
      code: 'VALIDATION_ERROR',
    });
  }
  return next(err);
}

router.get('/', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const query = listQuerySchema.parse(req.query);
    const data = await notificationsService.listForUser(req.userId!, query);
    res.json(data);
  } catch (err) {
    handleNotificationError(err, res, next);
  }
});

router.get('/unread-count', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    await notificationsService.syncDerivedNotifications(req.userId!).catch(() => {});
    const summary = await notificationsService.getUnreadSummary(req.userId!);
    res.json(summary);
  } catch (err) {
    handleNotificationError(err, res, next);
  }
});

router.patch('/:id/read', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const id = idParamSchema.parse(req.params.id);
    const result = await notificationsService.markRead(req.userId!, id);
    res.json({ success: true, id, ...result });
  } catch (err) {
    handleNotificationError(err, res, next);
  }
});

router.post('/read-all', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const body = readAllBodySchema.parse(req.body ?? {});
    const result = await notificationsService.markAllRead(req.userId!, body.category);
    res.json({ success: true, ...result });
  } catch (err) {
    handleNotificationError(err, res, next);
  }
});

router.delete('/:id', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const id = idParamSchema.parse(req.params.id);
    const result = await notificationsService.deleteNotification(req.userId!, id);
    res.json({ success: true, id, ...result });
  } catch (err) {
    handleNotificationError(err, res, next);
  }
});

export default router;
