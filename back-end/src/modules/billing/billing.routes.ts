import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { authMiddleware, optionalAuth, AuthRequest } from '../../middleware/auth';
import { BillingServiceError, billingService } from './billing.service';
import {
  BillingWebhookAuthError,
  BillingWebhookIgnoredError,
  VietQrGatewayManager,
} from './vietqrGateways';

export interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

const previewCheckoutSchema = z
  .object({
    planCode: z.enum(['PRO', 'PREMIUM', 'pro', 'premium']).transform((v) => v.toUpperCase()),
    cycleMonths: z.coerce
      .number()
      .int()
      .refine((v) => v === 1 || v === 3 || v === 12, 'Chu kỳ hợp lệ là 1, 3 hoặc 12 tháng')
      .default(1),
    couponCode: z.string().trim().max(40).optional().nullable(),
  })
  .strict();

const resolveSurplusSchema = z
  .object({
    action: z.enum(['EXTEND_DAYS', 'REQUEST_REFUND']),
    refundBankName: z.string().trim().max(96).optional(),
    refundAccountNumber: z.string().trim().max(48).optional(),
    refundAccountHolder: z.string().trim().max(96).optional(),
  })
  .strict();

const funnelTrackSchema = z
  .object({
    stage: z.enum(['MODAL_OPENED', 'COUPON_APPLIED']),
    planCode: z.string().trim().max(24).optional(),
  })
  .strict();

const gatewayManager = new VietQrGatewayManager();

export function createBillingRouter(
  service = billingService,
  gwManager = gatewayManager,
): Router {
  const router = Router();

  function handleBillingError(err: unknown, res: Response, next: NextFunction): void {
    if (err instanceof BillingServiceError) {
      res.status(err.statusCode).json({
        error: err.message,
        code: err.code,
        ...(err.details ?? {}),
      });
      return;
    }
    if (err instanceof z.ZodError) {
      res.status(400).json({
        error: err.issues[0]?.message || 'Dữ liệu thanh toán không hợp lệ.',
        code: 'VALIDATION_ERROR',
      });
      return;
    }
    next(err);
  }

  // Public + Authenticated Catalog, Living Liquid-Glass CTA Atmosphere & Weekly Token Meter
  router.get('/catalog', optionalAuth, async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const data = await service.getPublicCatalogAndUserState(req.userId ?? null, req.headers);
      res.json(data);
    } catch (err) {
      handleBillingError(err, res, next);
    }
  });

  router.get('/meter', authMiddleware, async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const tokenMeter = await service.getTokenMeterSnapshot(req.userId!);
      res.json({ tokenMeter });
    } catch (err) {
      handleBillingError(err, res, next);
    }
  });

  router.post('/funnel', authMiddleware, async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const body = funnelTrackSchema.parse(req.body ?? {});
      await service.recordFunnelEvent(req.userId!, body.stage, body.planCode ?? null);
      res.json({ ok: true });
    } catch (err) {
      handleBillingError(err, res, next);
    }
  });

  router.post('/checkout/preview', authMiddleware, async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const body = previewCheckoutSchema.parse(req.body);
      const quote = await service.previewCheckout({
        userId: req.userId!,
        planCode: body.planCode,
        cycleMonths: body.cycleMonths,
        couponCode: body.couponCode,
      });
      res.json({ quote });
    } catch (err) {
      handleBillingError(err, res, next);
    }
  });

  router.post('/orders', authMiddleware, async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const body = previewCheckoutSchema.parse(req.body);
      const order = await service.createCheckoutOrder({
        userId: req.userId!,
        planCode: body.planCode,
        cycleMonths: body.cycleMonths,
        couponCode: body.couponCode,
      });
      res.status(201).json(order);
    } catch (err) {
      handleBillingError(err, res, next);
    }
  });

  router.get('/orders', authMiddleware, async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const limit = req.query.limit ? Number(req.query.limit) : 20;
      const orders = await service.listUserOrders(req.userId!, limit);
      res.json({ orders });
    } catch (err) {
      handleBillingError(err, res, next);
    }
  });

  router.get('/orders/:orderCode/status', authMiddleware, async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const orderCode = String(req.params.orderCode ?? '').trim().toUpperCase();
      const activePull = req.query.pull === '1' || req.query.pull === 'true';
      const result = await service.getOrderStatusWithOptionalActivePull({
        userId: req.userId!,
        orderCode,
        activePull,
      });
      res.json(result);
    } catch (err) {
      handleBillingError(err, res, next);
    }
  });

  router.post('/orders/:orderCode/surplus', authMiddleware, async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const orderCode = String(req.params.orderCode ?? '').trim().toUpperCase();
      const body = resolveSurplusSchema.parse(req.body);
      const result = await service.resolveCustomerSurplus({
        userId: req.userId!,
        orderCode,
        action: body.action,
        refundBankName: body.refundBankName,
        refundAccountNumber: body.refundAccountNumber,
        refundAccountHolder: body.refundAccountHolder,
      });
      res.json(result);
    } catch (err) {
      handleBillingError(err, res, next);
    }
  });

  // ── Inbound Bank / VietQR Webhooks (PayOS & SePay HMAC Verified) ─────────

  router.post('/webhooks/payos', async (req: RawBodyRequest, res: Response) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const payment = gwManager.verifyAndParsePayOsWebhook(body);
      const outcome = await service.processVerifiedPaymentEvent(payment);
      res.status(200).json({ success: true, ...outcome });
    } catch (err) {
      if (err instanceof BillingWebhookAuthError) {
        res.status(401).json({ success: false, code: err.code, error: err.message });
        return;
      }
      console.error('[BillingWebhook:PayOS] Processing error:', err);
      res.status(500).json({ success: false, code: 'WEBHOOK_INTERNAL_ERROR' });
    }
  });

  router.post('/webhooks/sepay', async (req: RawBodyRequest, res: Response) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const payment = gwManager.verifyAndParseSePayWebhook({
        headers: req.headers,
        rawBody: req.rawBody,
        body,
      });
      const outcome = await service.processVerifiedPaymentEvent(payment);
      res.status(200).json({ success: true, ...outcome });
    } catch (err) {
      if (err instanceof BillingWebhookIgnoredError) {
        res.status(200).json({ success: true, ignored: true, code: err.code });
        return;
      }
      if (err instanceof BillingWebhookAuthError) {
        res.status(401).json({ success: false, code: err.code, error: err.message });
        return;
      }
      console.error('[BillingWebhook:SePay] Processing error:', err);
      res.status(500).json({ success: false, code: 'WEBHOOK_INTERNAL_ERROR' });
    }
  });

  return router;
}

export default createBillingRouter();
