import crypto from 'crypto';
import { Response, NextFunction } from 'express';
import prisma from '../../config/database';
import { config } from '../../config';
import {
  canonicalJsonSha256,
  hashClientIp,
  hashUserAgent,
} from './admin.crypto';
import { adminSessionService } from './adminSession.service';
import {
  AdminPermission,
  AdminRequest,
  hasAdminPermission,
  isAdminRole,
} from './admin.types';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function allowedOriginsSet(): Set<string> {
  const items = config.corsOrigin
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return new Set(items);
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function requireAdminSession(
  req: AdminRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const sid = adminSessionService.readSessionIdFromRequest(req);
    if (!sid) {
      res.status(401).json({
        code: 'ADMIN_SESSION_REQUIRED',
        error: 'Phiên quản trị không tồn tại hoặc đã hết hạn. Vui lòng xác thực lại bằng MFA.',
      });
      return;
    }

    const ipHash = hashClientIp(req.ip);
    const uaHash = hashUserAgent(req.headers['user-agent']);
    const session = await adminSessionService.getAndTouchSession(sid, ipHash, uaHash);

    if (!session) {
      adminSessionService.clearSessionCookies(res);
      res.status(401).json({
        code: 'ADMIN_SESSION_EXPIRED_OR_MISMATCH',
        error: 'Phiên quản trị đã hết thời gian nhàn rỗi (10 phút) hoặc thay đổi dấu vân tay mạng.',
      });
      return;
    }

    // Double-Defense CSRF Protection on every state-mutating request
    if (MUTATING_METHODS.has(req.method.toUpperCase())) {
      const origin = req.headers.origin;
      if (origin && !allowedOriginsSet().has(origin)) {
        res.status(403).json({
          code: 'ADMIN_CSRF_ORIGIN_DENIED',
          error: 'Origin không được phép thực hiện thao tác quản trị.',
        });
        return;
      }

      const providedCsrf = req.header('x-admin-csrf');
      if (!providedCsrf || !timingSafeStringEqual(providedCsrf, session.csrfToken)) {
        res.status(403).json({
          code: 'ADMIN_CSRF_TOKEN_INVALID',
          error: 'Thiếu hoặc sai mã bảo vệ chống giả mạo yêu cầu (X-Admin-CSRF).',
        });
        return;
      }
    }

    // Live DB status & role re-verification so suspended/demoted admins lose access in 0ms
    const liveUser = await prisma.user.findUnique({
      where: { id: session.userId },
      select: { id: true, role: true, status: true },
    });

    if (!liveUser || liveUser.status !== 'ACTIVE' || !isAdminRole(liveUser.role)) {
      await adminSessionService.revokeSession(session.sessionId, session.userId);
      adminSessionService.clearSessionCookies(res);
      res.status(403).json({
        code: 'ADMIN_PRIVILEGE_REVOKED',
        error: 'Tài khoản quản trị đã bị thu hồi quyền hoặc khóa trạng thái.',
      });
      return;
    }

    session.role = liveUser.role;
    req.adminSession = session;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireAdminPermission(permission: AdminPermission) {
  return (req: AdminRequest, res: Response, next: NextFunction): void => {
    const session = req.adminSession;
    if (!session) {
      res.status(401).json({ code: 'ADMIN_SESSION_REQUIRED', error: 'Unauthorized admin session' });
      return;
    }
    if (!hasAdminPermission(session.role, permission)) {
      res.status(403).json({
        code: 'ADMIN_INSUFFICIENT_PERMISSION',
        error: `Vai trò ${session.role} không có quyền '${permission}'.`,
        requiredPermission: permission,
      });
      return;
    }
    next();
  };
}

export function requireStepUpSudo(
  actionType: string,
  payloadSelector: (req: AdminRequest) => unknown = (req) => req.body ?? {},
) {
  return async (req: AdminRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const session = req.adminSession;
      if (!session) {
        res.status(401).json({ code: 'ADMIN_SESSION_REQUIRED', error: 'Unauthorized admin session' });
        return;
      }

      const stepUpToken = req.header('x-admin-stepup-token');
      const expectedPayloadSha256 = canonicalJsonSha256(payloadSelector(req));

      if (!stepUpToken) {
        res.status(428).json({
          code: 'STEP_UP_SUDO_REQUIRED',
          error: 'Thao tác nhạy cảm Tier-2 yêu cầu xác thực lại MFA (Step-Up Sudo 180s).',
          actionType,
          payloadSha256: expectedPayloadSha256,
        });
        return;
      }

      const valid = await adminSessionService.consumeStepUpGrant({
        token: stepUpToken,
        sessionId: session.sessionId,
        userId: session.userId,
        expectedActionType: actionType,
        expectedPayloadSha256,
      });

      if (!valid) {
        res.status(403).json({
          code: 'STEP_UP_SUDO_INVALID_OR_EXPIRED',
          error: 'Mã xác thực Step-Up Sudo không khớp với nội dung lệnh hoặc đã hết hạn (180s).',
          actionType,
          payloadSha256: expectedPayloadSha256,
        });
        return;
      }

      req.stepUpVerified = true;
      next();
    } catch (err) {
      next(err);
    }
  };
}
