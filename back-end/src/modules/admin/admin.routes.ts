import bcrypt from 'bcryptjs';
import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import prisma from '../../config/database';
import { config } from '../../config';
import { adminAuthLimiter, adminStepUpLimiter } from '../../middleware/rateLimiter';
import { extractClientIp } from '../../middleware/gcraEngine';
import {
  buildTotpOtpAuthUri,
  canonicalJsonSha256,
  decryptTotpSecret,
  encryptTotpSecret,
  generateTotpSecretBase32,
  hashClientIp,
  hashUserAgent,
  maskEmail,
  spkiBase64UrlToPem,
  verifyTotpCode,
  verifyWebAuthnAssertion,
} from './admin.crypto';
import {
  requireAdminPermission,
  requireAdminSession,
  requireStepUpSudo,
} from './adminAuth.middleware';
import { adminControlService } from './adminControl.service';
import { adminDeepOpsService } from './adminDeepOps.service';
import { adminFinOpsService } from './adminFinops.service';
import { adminLedgerService } from './adminLedger.service';
import { adminSessionService } from './adminSession.service';
import { trafficRadarService } from './trafficRadar.service';
import { ipBlockService } from './ipBlock.service';
import { adminDataQualityService } from './dataQuality.service';
import { BillingServiceError, billingService } from '../billing/billing.service';
import { getCommunityDeskMetrics, reviewCommunityPost } from '../community/communityStream.service';
import {
  ADMIN_ROLES,
  AdminRequest,
  ROLE_PERMISSIONS,
  hasAdminPermission,
  isAdminRole,
} from './admin.types';

const router = Router();

const loginChallengeSchema = z
  .object({
    email: z.string().trim().email(),
    password: z.string().min(1).max(256),
  })
  .strict();

const totpVerifySchema = z
  .object({
    challengeId: z.string().uuid(),
    code: z.string().trim().regex(/^\d{6}$/),
  })
  .strict();

const webauthnAssertionSchema = z
  .object({
    challengeId: z.string().uuid(),
    credentialId: z.string().min(8).max(1024),
    clientDataJSON: z.string().min(16).max(8192),
    authenticatorData: z.string().min(16).max(8192),
    signature: z.string().min(16).max(8192),
  })
  .strict();

const webauthnRegisterSchema = z
  .object({
    challengeId: z.string().uuid(),
    label: z.string().trim().min(2).max(100),
    credentialId: z.string().min(8).max(1024),
    publicKeySpki: z.string().min(24).max(8192),
    coseAlgorithm: z.union([z.literal(-7), z.literal(-8), z.literal(-257)]),
    transports: z.array(z.string().max(32)).max(6).optional(),
  })
  .strict();

const totpActivateSchema = z
  .object({
    secretBase32: z.string().trim().min(16).max(128),
    code: z.string().trim().regex(/^\d{6}$/),
    label: z.string().trim().min(2).max(100).optional(),
  })
  .strict();

const stepUpChallengeSchema = z
  .object({
    actionType: z.string().trim().min(3).max(64),
    payload: z.unknown().optional(),
  })
  .strict();

const stepUpVerifySchema = z
  .object({
    challengeId: z.string().uuid(),
    method: z.enum(['TOTP', 'WEBAUTHN']),
    code: z.string().trim().regex(/^\d{6}$/).optional(),
    credentialId: z.string().min(8).max(1024).optional(),
    clientDataJSON: z.string().min(16).max(8192).optional(),
    authenticatorData: z.string().min(16).max(8192).optional(),
    signature: z.string().min(16).max(8192).optional(),
  })
  .strict();

const triggerDaemonSchema = z
  .object({
    daemon: z.enum(['daily-pipeline', 'daily-etl', 'eod-pipeline', 'backfill']),
    targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    force: z.boolean().optional(),
    dryRun: z.boolean().optional(),
  })
  .strict();

const createApprovalSchema = z
  .object({
    actionType: z.enum([
      'RISK_LIMIT_UPDATE',
      'GOVERNANCE_RULE_UPDATE',
      'STOCK_STATUS_UPDATE',
      'FINOPS_BUDGET_UPDATE',
    ]),
    targetResource: z.string().trim().min(1).max(128),
    reason: z.string().trim().min(8).max(1000),
    payloadAfter: z.record(z.string(), z.unknown()),
  })
  .strict();

const resolveApprovalSchema = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT']),
    checkerReason: z.string().trim().min(6).max(1000),
  })
  .strict();

const curatorTriageSchema = z
  .object({
    messageId: z.string().uuid(),
    verdict: z.enum(['PASS', 'NEEDS_FIX', 'FAIL']),
    citationOk: z.boolean(),
    tableCalcOk: z.boolean(),
    graphContextOk: z.boolean(),
    hallucinationFlag: z.boolean(),
    notes: z.string().max(2000).optional(),
  })
  .strict();

const outboxDrainSchema = z
  .object({
    limit: z.number().int().min(1).max(100).optional(),
  })
  .strict();

const unmaskPiiSchema = z
  .object({
    reason: z.string().trim().min(8).max(500),
  })
  .strict();

const updateUserSchema = z
  .object({
    displayName: z.string().trim().min(1).max(120).optional(),
    role: z.enum(['USER', ...ADMIN_ROLES]).optional(),
    status: z.enum(['ACTIVE', 'SUSPENDED', 'LOCKED']).optional(),
    aiDailyTokenQuota: z.number().int().min(0).max(50_000_000).optional(),
    revokeSessions: z.boolean().optional(),
    reason: z.string().trim().min(6).max(500),
  })
  .strict();

const createUserSchema = z
  .object({
    email: z.string().trim().email(),
    displayName: z.string().trim().min(1).max(120),
    password: z.string().min(8).max(128),
    role: z.enum(['USER', ...ADMIN_ROLES]),
    status: z.enum(['ACTIVE', 'SUSPENDED', 'LOCKED']).default('ACTIVE'),
    cashBalance: z.number().min(0).max(1_000_000_000_000).default(1_000_000_000),
    aiDailyTokenQuota: z.number().int().min(0).max(50_000_000).default(250_000),
    enrollInitialTotp: z.boolean().optional(),
    reason: z.string().trim().min(6).max(500),
  })
  .strict();

const resetPasswordSchema = z
  .object({
    newPassword: z.string().min(8).max(128).optional(),
    reason: z.string().trim().min(6).max(500),
  })
  .strict();

const adjustCashSchema = z
  .object({
    mode: z.enum(['ADD', 'SUBTRACT', 'SET']),
    amountVnd: z.number().min(0).max(1_000_000_000_000),
    reason: z.string().trim().min(6).max(500),
  })
  .strict();

const revokeSessionsSchema = z
  .object({
    refreshTokenId: z.string().uuid().optional(),
    reason: z.string().trim().min(4).max(500),
  })
  .strict();

const reasonOnlySchema = z
  .object({
    reason: z.string().trim().min(6).max(500),
  })
  .strict();

const directGovernanceRuleSchema = z
  .object({
    isActive: z.boolean().optional(),
    parameters: z.record(z.string(), z.unknown()).optional(),
    reason: z.string().trim().min(6).max(500),
  })
  .strict();

const directRiskLimitSchema = z
  .object({
    maxSingleStockPct: z.number().min(0.5).max(100),
    maxSectorPct: z.number().min(1).max(100),
    hardStopLossPct: z.number().min(0.5).max(30),
    reason: z.string().trim().min(6).max(500),
  })
  .strict();

const stockUniversePatchSchema = z
  .object({
    tradingStatus: z.enum(['NORMAL', 'RESTRICTED', 'HALTED', 'BLACKLISTED']).optional(),
    universeGroup: z.enum(['A', 'B', 'C']).optional(),
    reason: z.string().trim().min(6).max(500),
  })
  .strict();

const moderateContentSchema = z
  .object({
    targetType: z.enum(['post', 'comment']),
    targetId: z.string().uuid(),
    reason: z.string().trim().min(6).max(500),
  })
  .strict();

const featureFlagsPatchSchema = z
  .object({
    maintenanceBanner: z.string().max(280).nullable().optional(),
    researchChatThinkingEnabled: z.boolean().optional(),
    researchMaxConcurrency: z.number().int().min(1).max(32).optional(),
    finopsDailyBudgetUsd: z.number().min(1).max(10_000).optional(),
    newRegistrationsEnabled: z.boolean().optional(),
  })
  .strict();

const blockIpSchema = z
  .object({
    ipHash: z.string().trim().regex(/^[a-f0-9]{64}$/i).optional(),
    rawIp: z.string().trim().min(3).max(64).optional(),
    ipMasked: z.string().trim().max(48).optional(),
    country: z.string().trim().max(8).optional(),
    countryName: z.string().trim().max(64).optional(),
    durationMinutes: z.union([
      z.literal(15),
      z.literal(60),
      z.literal(1440),
      z.literal(10080),
    ]),
    reason: z.string().trim().min(4).max(300),
  })
  .strict();

function allowedOriginsList(): string[] {
  return config.corsOrigin
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function forwardRouteError(err: unknown, res: Response, next: NextFunction): void {
  const e = err as { name?: string; issues?: unknown; statusCode?: number; code?: string; message?: string };
  if (e?.name === 'ZodError') {
    res.status(400).json({ code: 'VALIDATION_ERROR', error: 'Dữ liệu đầu vào không hợp lệ.', details: e.issues });
    return;
  }
  if (typeof e?.statusCode === 'number') {
    res.status(e.statusCode).json({ code: e.code ?? 'ADMIN_ERROR', error: e.message ?? 'Admin error' });
    return;
  }
  next(err);
}

async function verifyUserMfaAssertion(params: {
  userId: string;
  expectedChallenge: string;
  method: 'TOTP' | 'WEBAUTHN';
  code?: string;
  credentialId?: string;
  clientDataJSON?: string;
  authenticatorData?: string;
  signature?: string;
}): Promise<{ credentialId: string }> {
  if (params.method === 'TOTP') {
    if (!params.code) {
      throw Object.assign(new Error('Thiếu mã xác thực TOTP 6 chữ số.'), {
        statusCode: 400,
        code: 'TOTP_CODE_REQUIRED',
      });
    }
    const creds = await prisma.adminCredential.findMany({
      where: { userId: params.userId, credentialType: 'TOTP', isActive: true },
    });
    if (creds.length === 0) {
      throw Object.assign(new Error('Chưa đăng ký thiết bị TOTP cho tài khoản quản trị này.'), {
        statusCode: 403,
        code: 'TOTP_NOT_ENROLLED',
      });
    }

    for (const cred of creds) {
      if (!cred.totpCiphertext || !cred.totpIv || !cred.totpAuthTag) continue;
      const secret = decryptTotpSecret({
        ciphertext: cred.totpCiphertext,
        iv: cred.totpIv,
        authTag: cred.totpAuthTag,
      });
      if (verifyTotpCode(secret, params.code)) {
        await prisma.adminCredential.update({
          where: { id: cred.id },
          data: { lastUsedAt: new Date(), signCount: { increment: 1 } },
        });
        return { credentialId: cred.id };
      }
    }

    throw Object.assign(new Error('Mã xác thực TOTP không chính xác hoặc đã hết hạn.'), {
      statusCode: 401,
      code: 'INVALID_TOTP_CODE',
    });
  }

  if (!params.credentialId || !params.clientDataJSON || !params.authenticatorData || !params.signature) {
    throw Object.assign(new Error('Thiếu dữ liệu chữ ký khóa bảo mật WebAuthn FIDO2.'), {
      statusCode: 400,
      code: 'WEBAUTHN_FIELDS_REQUIRED',
    });
  }

  const cred = await prisma.adminCredential.findFirst({
    where: {
      userId: params.userId,
      credentialType: 'WEBAUTHN',
      credentialId: params.credentialId,
      isActive: true,
    },
  });

  if (!cred || !cred.publicKeyPem || cred.coseAlgorithm === null) {
    throw Object.assign(new Error('Khóa bảo mật WebAuthn không tồn tại hoặc đã bị thu hồi.'), {
      statusCode: 401,
      code: 'WEBAUTHN_CREDENTIAL_NOT_FOUND',
    });
  }

  try {
    const verified = verifyWebAuthnAssertion({
      expectedChallenge: params.expectedChallenge,
      expectedOriginList: allowedOriginsList(),
      expectedRpId: config.adminWebauthnRpId,
      publicKeyPem: cred.publicKeyPem,
      coseAlgorithm: cred.coseAlgorithm,
      previousSignCount: cred.signCount,
      clientDataJSONBase64Url: params.clientDataJSON,
      authenticatorDataBase64Url: params.authenticatorData,
      signatureBase64Url: params.signature,
    });

    await prisma.adminCredential.update({
      where: { id: cred.id },
      data: { signCount: verified.newSignCount, lastUsedAt: new Date() },
    });

    return { credentialId: cred.credentialId ?? cred.id };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'WEBAUTHN_FAILED';
    throw Object.assign(new Error(`Xác thực khóa WebAuthn thất bại: ${msg}`), {
      statusCode: 401,
      code: msg,
    });
  }
}

// ── 1. Zero-Trust Admin Authentication & MFA Endpoints ─────────────────────

router.post('/auth/challenge', adminAuthLimiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = loginChallengeSchema.parse(req.body);
    const email = parsed.email.toLowerCase();
    const ipHash = hashClientIp(req.ip);
    const uaHash = hashUserAgent(req.headers['user-agent']);

    const user = await prisma.user.findUnique({
      where: { email },
      include: {
        adminCredentials: {
          where: { isActive: true },
          select: { credentialType: true, credentialId: true, transports: true, label: true },
        },
      },
    });

    const passwordValid = user ? await bcrypt.compare(parsed.password, user.passwordHash) : false;
    if (!user || !passwordValid) {
      await adminLedgerService.appendLog({
        actorId: user?.id ?? null,
        actorEmailMask: maskEmail(email),
        actorRole: user?.role ?? 'UNKNOWN',
        ipHash,
        action: 'ADMIN_AUTH_PASSWORD_FAILED',
        tier: 'READ',
        targetType: 'admin_auth',
        targetId: maskEmail(email),
      });
      res.status(401).json({ code: 'INVALID_CREDENTIALS', error: 'Email hoặc mật khẩu không hợp lệ.' });
      return;
    }

    if (user.status !== 'ACTIVE' || !isAdminRole(user.role)) {
      await adminLedgerService.appendLog({
        actorId: user.id,
        actorEmailMask: maskEmail(user.email),
        actorRole: user.role,
        ipHash,
        action: 'ADMIN_AUTH_DENIED_NON_ADMIN_OR_LOCKED',
        tier: 'READ',
        targetType: 'admin_auth',
        targetId: user.id,
      });
      res.status(403).json({
        code: 'ADMIN_ACCESS_FORBIDDEN',
        error: 'Tài khoản không có quyền truy cập Control Plane hoặc đang bị khóa.',
      });
      return;
    }

    if (user.adminCredentials.length === 0) {
      res.status(403).json({
        code: 'ADMIN_MFA_NOT_ENROLLED',
        error: 'Tài khoản quản trị bắt buộc phải kích hoạt MFA (WebAuthn Passkey hoặc TOTP) qua CLI admin:bootstrap trước khi đăng nhập.',
      });
      return;
    }

    const challenge = await adminSessionService.createMfaChallenge({
      userId: user.id,
      email: user.email,
      displayName: user.displayName,
      role: user.role,
      purpose: 'LOGIN',
      ipHash,
      uaHash,
    });

    const methods = Array.from(new Set(user.adminCredentials.map((c) => c.credentialType)));
    const allowCredentials = user.adminCredentials
      .filter((c) => c.credentialType === 'WEBAUTHN' && c.credentialId)
      .map((c) => ({
        id: c.credentialId!,
        type: 'public-key' as const,
        transports: c.transports,
      }));

    res.json({
      challengeId: challenge.challengeId,
      webauthnChallenge: challenge.webauthnChallenge,
      rpId: config.adminWebauthnRpId,
      availableMethods: methods,
      allowCredentials,
      expiresInSeconds: 300,
    });
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.post('/auth/verify-totp', adminAuthLimiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = totpVerifySchema.parse(req.body);
    const ipHash = hashClientIp(req.ip);
    const uaHash = hashUserAgent(req.headers['user-agent']);

    const challenge = await adminSessionService.consumeMfaChallenge(parsed.challengeId);
    if (!challenge || challenge.purpose !== 'LOGIN' || challenge.ipHash !== ipHash) {
      res.status(401).json({
        code: 'MFA_CHALLENGE_EXPIRED',
        error: 'Phiên thử thách MFA đã hết hạn hoặc sai lệch địa chỉ mạng. Vui lòng đăng nhập lại.',
      });
      return;
    }

    const verified = await verifyUserMfaAssertion({
      userId: challenge.userId,
      expectedChallenge: challenge.webauthnChallenge,
      method: 'TOTP',
      code: parsed.code,
    });

    const session = await adminSessionService.createSession({
      userId: challenge.userId,
      emailMask: maskEmail(challenge.email),
      displayName: challenge.displayName,
      role: challenge.role,
      ipHash,
      uaHash,
      mfaMethod: 'TOTP',
      credentialId: verified.credentialId,
    });

    await prisma.user.update({
      where: { id: challenge.userId },
      data: { lastLoginAt: new Date() },
    });

    await adminLedgerService.appendLog({
      actorId: session.userId,
      actorEmailMask: session.emailMask,
      actorRole: session.role,
      ipHash,
      action: 'ADMIN_LOGIN_SUCCESS',
      tier: 'READ',
      targetType: 'admin_session',
      targetId: session.sessionId.slice(0, 12),
      diffSummary: { mfaMethod: 'TOTP', storeMode: adminSessionService.storeMode },
    });

    adminSessionService.setSessionCookie(req, res, session.sessionId);
    res.json({
      session: {
        userId: session.userId,
        emailMask: session.emailMask,
        displayName: session.displayName,
        role: session.role,
        mfaMethod: session.mfaMethod,
        permissions: ROLE_PERMISSIONS[session.role],
        csrfToken: session.csrfToken,
        expiresAtMs: session.expiresAtMs,
      },
    });
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.post('/auth/verify-webauthn', adminAuthLimiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = webauthnAssertionSchema.parse(req.body);
    const ipHash = hashClientIp(req.ip);
    const uaHash = hashUserAgent(req.headers['user-agent']);

    const challenge = await adminSessionService.consumeMfaChallenge(parsed.challengeId);
    if (!challenge || challenge.purpose !== 'LOGIN' || challenge.ipHash !== ipHash) {
      res.status(401).json({
        code: 'MFA_CHALLENGE_EXPIRED',
        error: 'Phiên thử thách WebAuthn đã hết hạn. Vui lòng thử lại.',
      });
      return;
    }

    const verified = await verifyUserMfaAssertion({
      userId: challenge.userId,
      expectedChallenge: challenge.webauthnChallenge,
      method: 'WEBAUTHN',
      credentialId: parsed.credentialId,
      clientDataJSON: parsed.clientDataJSON,
      authenticatorData: parsed.authenticatorData,
      signature: parsed.signature,
    });

    const session = await adminSessionService.createSession({
      userId: challenge.userId,
      emailMask: maskEmail(challenge.email),
      displayName: challenge.displayName,
      role: challenge.role,
      ipHash,
      uaHash,
      mfaMethod: 'WEBAUTHN',
      credentialId: verified.credentialId,
    });

    await prisma.user.update({
      where: { id: challenge.userId },
      data: { lastLoginAt: new Date() },
    });

    await adminLedgerService.appendLog({
      actorId: session.userId,
      actorEmailMask: session.emailMask,
      actorRole: session.role,
      ipHash,
      action: 'ADMIN_LOGIN_SUCCESS',
      tier: 'READ',
      targetType: 'admin_session',
      targetId: session.sessionId.slice(0, 12),
      diffSummary: { mfaMethod: 'WEBAUTHN', storeMode: adminSessionService.storeMode },
    });

    adminSessionService.setSessionCookie(req, res, session.sessionId);
    res.json({
      session: {
        userId: session.userId,
        emailMask: session.emailMask,
        displayName: session.displayName,
        role: session.role,
        mfaMethod: session.mfaMethod,
        permissions: ROLE_PERMISSIONS[session.role],
        csrfToken: session.csrfToken,
        expiresAtMs: session.expiresAtMs,
      },
    });
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

// ── All Routes Below Require Active Zero-Trust Admin Session + CSRF ────────
router.use(requireAdminSession);

router.get('/auth/session', async (req: AdminRequest, res: Response) => {
  const session = req.adminSession!;
  const credentials = await prisma.adminCredential.findMany({
    where: { userId: session.userId, isActive: true },
    select: { id: true, credentialType: true, label: true, lastUsedAt: true, createdAt: true },
  });

  res.json({
    session: {
      userId: session.userId,
      emailMask: session.emailMask,
      displayName: session.displayName,
      role: session.role,
      mfaMethod: session.mfaMethod,
      permissions: ROLE_PERMISSIONS[session.role],
      csrfToken: session.csrfToken,
      expiresAtMs: session.expiresAtMs,
      idleTimeoutSeconds: 600,
    },
    credentials: credentials.map((c) => ({
      id: c.id,
      type: c.credentialType,
      label: c.label,
      lastUsedAt: c.lastUsedAt?.toISOString() ?? null,
      createdAt: c.createdAt.toISOString(),
    })),
  });
});

router.post('/auth/logout', async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const session = req.adminSession!;
    await adminSessionService.revokeSession(session.sessionId, session.userId);
    adminSessionService.clearSessionCookies(res);
    await adminLedgerService.appendLog({
      actorId: session.userId,
      actorEmailMask: session.emailMask,
      actorRole: session.role,
      ipHash: session.ipHash,
      action: 'ADMIN_LOGOUT',
      tier: 'READ',
      targetType: 'admin_session',
      targetId: session.sessionId.slice(0, 12),
    });
    res.status(204).send();
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

// Self-service Passkey (WebAuthn) & Backup TOTP Enrollment for Logged-in Admins
router.post('/auth/mfa/webauthn-enroll-challenge', async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const session = req.adminSession!;
    const user = await prisma.user.findUnique({
      where: { id: session.userId },
      select: { email: true, displayName: true },
    });
    if (!user) {
      res.status(404).json({ code: 'USER_NOT_FOUND', error: 'User not found' });
      return;
    }
    const chal = await adminSessionService.createMfaChallenge({
      userId: session.userId,
      email: user.email,
      displayName: user.displayName,
      role: session.role,
      purpose: 'WEBAUTHN_ENROLL',
      ipHash: session.ipHash,
      uaHash: session.uaHash,
    });
    res.json({
      challengeId: chal.challengeId,
      webauthnChallenge: chal.webauthnChallenge,
      rpId: config.adminWebauthnRpId,
      rpName: 'AIInvest Sovereign Control Plane',
      user: {
        id: Buffer.from(session.userId, 'utf8').toString('base64url'),
        name: user.email,
        displayName: user.displayName || user.email,
      },
    });
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.post('/auth/mfa/webauthn-register', async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const session = req.adminSession!;
    const parsed = webauthnRegisterSchema.parse(req.body);
    const chal = await adminSessionService.consumeMfaChallenge(parsed.challengeId);
    if (!chal || chal.purpose !== 'WEBAUTHN_ENROLL' || chal.userId !== session.userId) {
      res.status(401).json({ code: 'ENROLL_CHALLENGE_EXPIRED', error: 'Phiên đăng ký khóa bảo mật đã hết hạn.' });
      return;
    }

    const publicKeyPem = spkiBase64UrlToPem(parsed.publicKeySpki);
    const created = await prisma.adminCredential.create({
      data: {
        userId: session.userId,
        credentialType: 'WEBAUTHN',
        label: parsed.label,
        credentialId: parsed.credentialId,
        publicKeyPem,
        coseAlgorithm: parsed.coseAlgorithm,
        transports: parsed.transports ?? [],
      },
    });

    await adminLedgerService.appendLog({
      actorId: session.userId,
      actorEmailMask: session.emailMask,
      actorRole: session.role,
      ipHash: session.ipHash,
      action: 'ADMIN_WEBAUTHN_PASSKEY_ENROLLED',
      tier: 'TIER_1',
      targetType: 'admin_credentials',
      targetId: created.id,
      diffSummary: { label: parsed.label, coseAlgorithm: parsed.coseAlgorithm },
    });

    res.status(201).json({ id: created.id, label: created.label, type: created.credentialType });
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.post('/auth/mfa/totp-generate', async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const session = req.adminSession!;
    const user = await prisma.user.findUnique({ where: { id: session.userId }, select: { email: true } });
    if (!user) {
      res.status(404).json({ code: 'USER_NOT_FOUND', error: 'User not found' });
      return;
    }
    const secretBase32 = generateTotpSecretBase32();
    const otpauthUri = buildTotpOtpAuthUri(user.email, secretBase32);
    res.json({ secretBase32, otpauthUri });
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.post('/auth/mfa/totp-activate', async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const session = req.adminSession!;
    const parsed = totpActivateSchema.parse(req.body);
    if (!verifyTotpCode(parsed.secretBase32, parsed.code)) {
      res.status(400).json({ code: 'INVALID_TOTP_CODE', error: 'Mã xác minh TOTP không khớp với khóa bí mật.' });
      return;
    }
    const encrypted = encryptTotpSecret(parsed.secretBase32);
    const created = await prisma.adminCredential.create({
      data: {
        userId: session.userId,
        credentialType: 'TOTP',
        label: parsed.label ?? 'Authenticator Backup TOTP',
        totpCiphertext: encrypted.ciphertext,
        totpIv: encrypted.iv,
        totpAuthTag: encrypted.authTag,
      },
    });
    await adminLedgerService.appendLog({
      actorId: session.userId,
      actorEmailMask: session.emailMask,
      actorRole: session.role,
      ipHash: session.ipHash,
      action: 'ADMIN_TOTP_BACKUP_ENROLLED',
      tier: 'TIER_1',
      targetType: 'admin_credentials',
      targetId: created.id,
      diffSummary: { label: created.label },
    });
    res.status(201).json({ id: created.id, label: created.label, type: created.credentialType });
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

// Step-Up Cryptographic Sudo (180s Single-Use Payload-Bound Token)
router.post('/auth/step-up/challenge', adminStepUpLimiter, async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const session = req.adminSession!;
    const parsed = stepUpChallengeSchema.parse(req.body);
    const payloadSha256 = canonicalJsonSha256(parsed.payload ?? {});

    const user = await prisma.user.findUnique({
      where: { id: session.userId },
      include: {
        adminCredentials: {
          where: { isActive: true },
          select: { credentialType: true, credentialId: true, transports: true },
        },
      },
    });
    if (!user) {
      res.status(404).json({ code: 'USER_NOT_FOUND', error: 'User not found' });
      return;
    }

    const chal = await adminSessionService.createMfaChallenge({
      userId: session.userId,
      email: user.email,
      displayName: user.displayName,
      role: session.role,
      purpose: 'STEP_UP',
      actionType: parsed.actionType,
      payloadSha256,
      ipHash: session.ipHash,
      uaHash: session.uaHash,
    });

    res.json({
      challengeId: chal.challengeId,
      webauthnChallenge: chal.webauthnChallenge,
      rpId: config.adminWebauthnRpId,
      actionType: parsed.actionType,
      payloadSha256,
      availableMethods: Array.from(new Set(user.adminCredentials.map((c) => c.credentialType))),
      allowCredentials: user.adminCredentials
        .filter((c) => c.credentialType === 'WEBAUTHN' && c.credentialId)
        .map((c) => ({ id: c.credentialId!, type: 'public-key' as const, transports: c.transports })),
    });
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.post('/auth/step-up/verify', adminStepUpLimiter, async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const session = req.adminSession!;
    const parsed = stepUpVerifySchema.parse(req.body);
    const chal = await adminSessionService.consumeMfaChallenge(parsed.challengeId);
    if (
      !chal ||
      chal.purpose !== 'STEP_UP' ||
      chal.userId !== session.userId ||
      !chal.actionType ||
      !chal.payloadSha256
    ) {
      res.status(401).json({ code: 'STEP_UP_CHALLENGE_EXPIRED', error: 'Thử thách Step-Up đã hết hạn.' });
      return;
    }

    await verifyUserMfaAssertion({
      userId: session.userId,
      expectedChallenge: chal.webauthnChallenge,
      method: parsed.method,
      code: parsed.code,
      credentialId: parsed.credentialId,
      clientDataJSON: parsed.clientDataJSON,
      authenticatorData: parsed.authenticatorData,
      signature: parsed.signature,
    });

    const grant = await adminSessionService.issueStepUpGrant({
      sessionId: session.sessionId,
      userId: session.userId,
      actionType: chal.actionType,
      payloadSha256: chal.payloadSha256,
    });

    res.json({
      stepUpToken: grant.token,
      actionType: grant.actionType,
      payloadSha256: grant.payloadSha256,
      expiresAtMs: grant.expiresAtMs,
      ttlSeconds: 180,
    });
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

// ── 2. Pillar 1: Executive NOC & Multiplexed SSE Delta Telemetry ───────────

router.get('/overview', requireAdminPermission('telemetry:read'), async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const data = await adminControlService.getExecutiveOverview(req.adminSession!);
    res.json(data);
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.get('/data-quality', requireAdminPermission('telemetry:read'), async (_req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    res.json(await adminDataQualityService.getSnapshot());
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.get('/traffic/radar', requireAdminPermission('telemetry:read'), async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const daysRaw = Number(req.query.days ?? 7);
    const days = Number.isFinite(daysRaw) ? daysRaw : 7;
    const filterRaw = String(req.query.filter ?? 'ALL').toUpperCase();
    const filter = (['ALL', 'USER', 'GUEST', 'BOT_PROBE', 'FRICTION'].includes(filterRaw)
      ? filterRaw
      : 'ALL') as 'ALL' | 'USER' | 'GUEST' | 'BOT_PROBE' | 'FRICTION';
    const country = typeof req.query.country === 'string' ? req.query.country : undefined;
    const snapshot = await trafficRadarService.getRadarSnapshot({
      days,
      filter,
      country,
      currentAdminIp: extractClientIp(req),
      canReadIam: hasAdminPermission(req.adminSession!.role, 'iam:read'),
    });
    res.json(snapshot);
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.get('/traffic/blocked-ips', requireAdminPermission('telemetry:read'), async (_req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const activeBans = await ipBlockService.listActiveBans();
    res.json({ activeBans });
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.post('/traffic/block-ip', requireAdminPermission('iam:manage_user'), async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const session = req.adminSession!;
    const parsed = blockIpSchema.parse(req.body);
    const blocked = await ipBlockService.blockIp({
      ...parsed,
      actorEmailMask: session.emailMask,
      actorRole: session.role,
      actorSessionIpHash: session.ipHash,
      actorRequestIp: extractClientIp(req),
    });

    await adminLedgerService.appendLog({
      actorId: session.userId,
      actorEmailMask: session.emailMask,
      actorRole: session.role,
      ipHash: session.ipHash,
      action: 'TRAFFIC_IP_TEMP_BLOCKED',
      tier: 'TIER_1',
      targetType: 'ip_block',
      targetId: blocked.ipHash.slice(0, 16),
      diffSummary: {
        ipMasked: blocked.ipMasked,
        country: blocked.country,
        durationMinutes: blocked.durationMinutes,
        reason: blocked.reason,
        expiresAt: blocked.expiresAt,
      },
    });

    const activeBans = await ipBlockService.listActiveBans();
    res.status(201).json({ blocked, activeBans });
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.delete('/traffic/block-ip/:ipHash', requireAdminPermission('iam:manage_user'), async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const session = req.adminSession!;
    const ipHash = String(req.params.ipHash ?? '').trim();
    const result = await ipBlockService.unblockIp(ipHash);

    await adminLedgerService.appendLog({
      actorId: session.userId,
      actorEmailMask: session.emailMask,
      actorRole: session.role,
      ipHash: session.ipHash,
      action: 'TRAFFIC_IP_UNBLOCKED',
      tier: 'TIER_1',
      targetType: 'ip_block',
      targetId: ipHash.slice(0, 16),
      diffSummary: {
        removed: result.removed,
        ipMasked: result.record?.ipMasked ?? null,
        country: result.record?.country ?? null,
      },
    });

    const activeBans = await ipBlockService.listActiveBans();
    res.json({ removed: result.removed, activeBans });
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.get('/traffic/user-journey/:userId', requireAdminPermission('iam:read'), async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const userId = String(req.params.userId ?? '').trim();
    if (!userId) {
      res.status(400).json({ code: 'INVALID_USER_ID', error: 'Thiếu mã người dùng.' });
      return;
    }
    const daysRaw = Number(req.query.days ?? 14);
    const journey = await trafficRadarService.getUserJourney(userId, Number.isFinite(daysRaw) ? daysRaw : 14);
    if (!journey) {
      res.status(404).json({ code: 'USER_NOT_FOUND', error: 'Không tìm thấy người dùng.' });
      return;
    }
    res.json(journey);
  } catch (err) {
    next(err);
  }
});

router.get('/telemetry/stream', requireAdminPermission('telemetry:read'), async (req: AdminRequest, res: Response) => {
  const session = req.adminSession!;
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  let closed = false;
  let lastPayloadHash = '';

  const pushDelta = async () => {
    if (closed) return;
    try {
      const overview = await adminControlService.getExecutiveOverview(session);
      const compact = {
        timestamp: overview.timestamp,
        takeaway: overview.takeaway,
        kpis: overview.kpis,
        services: overview.services,
      };
      const nextHash = canonicalJsonSha256({ kpis: overview.kpis, services: overview.services });
      if (nextHash !== lastPayloadHash) {
        lastPayloadHash = nextHash;
        res.write(`event: telemetry\ndata: ${JSON.stringify(compact)}\n\n`);
      } else {
        res.write(`: heartbeat ${Date.now()}\n\n`);
      }
    } catch {
      if (!closed) {
        res.write(`event: degraded\ndata: {"status":"telemetry_degraded"}\n\n`);
      }
    }
  };

  void pushDelta();
  const timer = setInterval(() => {
    void pushDelta();
  }, 3000);

  req.on('close', () => {
    closed = true;
    clearInterval(timer);
  });
});

// ── 3. Pillar 2: 12-Agent Quant Orchestration & Maker-Checker Gate ─────────

router.get('/quant', requireAdminPermission('quant:read'), async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const [base, deep] = await Promise.all([
      adminControlService.getQuantOrchestrationSnapshot(req.adminSession!),
      adminDeepOpsService.getDeep12AgentsSnapshot(),
    ]);
    res.json({ ...base, deep });
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.get('/quant/agent-logs/:agentKey', requireAdminPermission('quant:read'), async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const limit = req.query.limit ? Number(req.query.limit) : 25;
    const ticker = typeof req.query.ticker === 'string' ? req.query.ticker : undefined;
    res.json(await adminDeepOpsService.getAgentExecutionLogs(String(req.params.agentKey), limit, ticker));
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.patch(
  '/quant/governance-rules/:ruleId',
  requireAdminPermission('quant:approve_rule'),
  requireStepUpSudo('QUANT_DIRECT_RULE_UPDATE', (req) => ({
    ruleId: req.params.ruleId,
    ...(req.body ?? {}),
  })),
  async (req: AdminRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = directGovernanceRuleSchema.parse(req.body);
      res.json(
        await adminDeepOpsService.updateGovernanceRuleDirect(
          req.adminSession!,
          req.adminSession!.ipHash,
          String(req.params.ruleId),
          parsed,
        ),
      );
    } catch (err) {
      forwardRouteError(err, res, next);
    }
  },
);

router.patch(
  '/quant/risk-limits/:limitType',
  requireAdminPermission('quant:approve_rule'),
  requireStepUpSudo('QUANT_DIRECT_RISK_LIMIT', (req) => ({
    limitType: req.params.limitType,
    ...(req.body ?? {}),
  })),
  async (req: AdminRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = directRiskLimitSchema.parse(req.body);
      res.json(
        await adminDeepOpsService.updateRiskLimitDirect(
          req.adminSession!,
          req.adminSession!.ipHash,
          String(req.params.limitType),
          parsed,
        ),
      );
    } catch (err) {
      forwardRouteError(err, res, next);
    }
  },
);

router.get('/quant/universe', requireAdminPermission('quant:read'), async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    res.json(
      await adminDeepOpsService.listUniverseStocks({
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        universeGroup: typeof req.query.universeGroup === 'string' ? req.query.universeGroup : undefined,
        tradingStatus: typeof req.query.tradingStatus === 'string' ? req.query.tradingStatus : undefined,
        beneishStatus: typeof req.query.beneishStatus === 'string' ? req.query.beneishStatus : undefined,
        limit: req.query.limit ? Number(req.query.limit) : 60,
      }),
    );
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.patch(
  '/quant/universe/:symbol',
  requireAdminPermission('quant:approve_rule'),
  requireStepUpSudo('QUANT_STOCK_UNIVERSE_OVERRIDE', (req) => ({
    symbol: req.params.symbol,
    ...(req.body ?? {}),
  })),
  async (req: AdminRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = stockUniversePatchSchema.parse(req.body);
      res.json(
        await adminDeepOpsService.updateStockUniverseControl(
          req.adminSession!,
          req.adminSession!.ipHash,
          String(req.params.symbol),
          parsed,
        ),
      );
    } catch (err) {
      forwardRouteError(err, res, next);
    }
  },
);

router.post('/quant/trigger-dry-run', requireAdminPermission('quant:trigger'), async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = triggerDaemonSchema.parse({ ...req.body, dryRun: true });
    const result = await adminControlService.triggerQuantDaemon(
      req.adminSession!,
      req.adminSession!.ipHash,
      { ...parsed, dryRun: true },
    );
    res.json(result);
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.post(
  '/quant/trigger',
  requireAdminPermission('quant:trigger'),
  requireStepUpSudo('QUANT_DAEMON_TRIGGER', (req) => req.body ?? {}),
  async (req: AdminRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = triggerDaemonSchema.parse({ ...req.body, dryRun: false });
      const result = await adminControlService.triggerQuantDaemon(
        req.adminSession!,
        req.adminSession!.ipHash,
        { ...parsed, dryRun: false },
      );
      res.json(result);
    } catch (err) {
      forwardRouteError(err, res, next);
    }
  },
);

router.post('/approvals', requireAdminPermission('quant:propose_rule'), async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = createApprovalSchema.parse(req.body);
    const created = await adminControlService.createApprovalRequest(
      req.adminSession!,
      req.adminSession!.ipHash,
      parsed,
    );
    res.status(201).json(created);
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.post(
  '/approvals/:id/resolve',
  requireAdminPermission('quant:approve_rule'),
  requireStepUpSudo('FOUR_EYES_RESOLVE', (req) => ({ id: req.params.id, ...(req.body ?? {}) })),
  async (req: AdminRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = resolveApprovalSchema.parse(req.body);
      const resolved = await adminControlService.resolveApprovalRequest(
        req.adminSession!,
        req.adminSession!.ipHash,
        {
          requestId: String(req.params.id),
          decision: parsed.decision,
          checkerReason: parsed.checkerReason,
        },
      );
      res.json(resolved);
    } catch (err) {
      forwardRouteError(err, res, next);
    }
  },
);

// ── 4. Pillar 3: SAG v2 Exit Gate G1–G5, Triage & BCTC Coverage ────────────

router.get('/sag', requireAdminPermission('sag:read'), async (_req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    res.json(await adminControlService.getSagQualityAndBctcSnapshot());
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.post('/sag/triage-feedback', requireAdminPermission('sag:triage'), async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = curatorTriageSchema.parse(req.body);
    const result = await adminControlService.submitCuratorTriageVerdict(
      req.adminSession!,
      req.adminSession!.ipHash,
      parsed,
    );
    res.json(result);
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.post(
  '/sag/outbox-drain',
  requireAdminPermission('sag:outbox_drain'),
  requireStepUpSudo('SAG_OUTBOX_DRAIN', (req) => req.body ?? {}),
  async (req: AdminRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = outboxDrainSchema.parse(req.body ?? {});
      const result = await adminControlService.drainSagCascadeOutbox(
        req.adminSession!,
        req.adminSession!.ipHash,
        parsed.limit ?? 25,
      );
      res.json(result);
    } catch (err) {
      forwardRouteError(err, res, next);
    }
  },
);

// ── 5. Pillar 4: FinOps & Token Economics ──────────────────────────────────

router.get('/finops', requireAdminPermission('finops:read'), async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const days = req.query.days ? Number(req.query.days) : 7;
    const flags = await adminControlService.getFeatureFlags();
    res.json(await adminFinOpsService.getFinOpsSummary(days, flags.finopsDailyBudgetUsd));
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.get('/tokens/analytics', requireAdminPermission('finops:read'), async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const flags = await adminControlService.getFeatureFlags();
    const rawSource = typeof req.query.source === 'string' ? req.query.source : 'ALL';
    const validSources = ['ALL', 'EXACT_ONLY', 'RESEARCH_CHAT', 'QUANT_AGENTS', 'MINERU_OCR'] as const;
    const source = (validSources as readonly string[]).includes(rawSource)
      ? (rawSource as (typeof validSources)[number])
      : 'ALL';

    const data = await adminDeepOpsService.getDeepTokenAnalytics({
      startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
      endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      selectedDate: typeof req.query.selectedDate === 'string' ? req.query.selectedDate : undefined,
      userId: typeof req.query.userId === 'string' ? req.query.userId : undefined,
      source,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      dailyBudgetUsd: flags.finopsDailyBudgetUsd,
    });
    res.json(data);
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.get('/orders/accounts', requireAdminPermission('oms:read'), async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const rawKind = typeof req.query.kind === 'string' ? req.query.kind.toUpperCase() : 'ALL';
    const validKinds = ['ALL', 'WITH_ORDERS', 'INVESTOR', 'SYSTEM'] as const;
    const kind = (validKinds as readonly string[]).includes(rawKind)
      ? (rawKind as (typeof validKinds)[number])
      : 'ALL';
    const data = await adminDeepOpsService.searchOrderBookAccounts({
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      kind,
      limit: req.query.limit ? Number(req.query.limit) : 35,
    });
    res.json(data);
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.get('/orders/analytics', requireAdminPermission('oms:read'), async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const rawSide = typeof req.query.side === 'string' ? req.query.side.toUpperCase() : 'ALL';
    const side = rawSide === 'BUY' || rawSide === 'SELL' ? rawSide : 'ALL';
    const data = await adminDeepOpsService.getDeepOrdersAnalytics({
      userId: typeof req.query.userId === 'string' ? req.query.userId : undefined,
      accountSearch: typeof req.query.accountSearch === 'string' ? req.query.accountSearch : undefined,
      startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
      endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      selectedDate: typeof req.query.selectedDate === 'string' ? req.query.selectedDate : undefined,
      symbol: typeof req.query.symbol === 'string' ? req.query.symbol : undefined,
      side,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
    });
    res.json(data);
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

// ── 6. Pillar 5: IAM PII-Masked Users, OMS Reconciliation & Moderation ─────

router.get('/users', requireAdminPermission('iam:read'), async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const accountKindRaw = typeof req.query.accountKind === 'string' ? req.query.accountKind : 'all';
    const accountKind =
      accountKindRaw === 'human' || accountKindRaw === 'system_replay' ? accountKindRaw : 'all';
    const data = await adminDeepOpsService.listUsersEnhanced({
      limit: req.query.limit ? Number(req.query.limit) : 50,
      cursorCreatedAt: typeof req.query.cursorCreatedAt === 'string' ? req.query.cursorCreatedAt : undefined,
      cursorId: typeof req.query.cursorId === 'string' ? req.query.cursorId : undefined,
      roleFilter: typeof req.query.role === 'string' ? req.query.role : undefined,
      statusFilter: typeof req.query.status === 'string' ? req.query.status : undefined,
      accountKind,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
    });
    res.json(data);
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.post(
  '/users',
  requireAdminPermission('iam:manage_user'),
  requireStepUpSudo('IAM_USER_CREATE', (req) => ({
    email: req.body?.email,
    role: req.body?.role,
    cashBalance: req.body?.cashBalance,
    aiDailyTokenQuota: req.body?.aiDailyTokenQuota,
  })),
  async (req: AdminRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = createUserSchema.parse(req.body);
      const created = await adminDeepOpsService.createUserAccount(
        req.adminSession!,
        req.adminSession!.ipHash,
        parsed,
      );
      res.status(201).json(created);
    } catch (err) {
      forwardRouteError(err, res, next);
    }
  },
);

router.get('/users/:id/detail', requireAdminPermission('iam:read'), async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    res.json(await adminDeepOpsService.getUser360Dossier(String(req.params.id)));
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.post('/users/:id/unmask-pii', requireAdminPermission('iam:unmask_pii'), async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = unmaskPiiSchema.parse(req.body);
    const data = await adminControlService.unmaskUserPii(
      req.adminSession!,
      req.adminSession!.ipHash,
      String(req.params.id),
      parsed.reason,
    );
    res.json(data);
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.patch(
  '/users/:id',
  requireAdminPermission('iam:manage_user'),
  requireStepUpSudo('IAM_USER_UPDATE', (req) => ({ id: req.params.id, ...(req.body ?? {}) })),
  async (req: AdminRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = updateUserSchema.parse(req.body);
      const updated = await adminDeepOpsService.updateUserExtended(
        req.adminSession!,
        req.adminSession!.ipHash,
        String(req.params.id),
        parsed,
      );
      res.json(updated);
    } catch (err) {
      forwardRouteError(err, res, next);
    }
  },
);

router.post(
  '/users/:id/reset-password',
  requireAdminPermission('iam:manage_user'),
  requireStepUpSudo('IAM_USER_RESET_PASSWORD', (req) => ({
    id: req.params.id,
    reason: req.body?.reason ?? '',
  })),
  async (req: AdminRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = resetPasswordSchema.parse(req.body);
      res.json(
        await adminDeepOpsService.resetUserPassword(
          req.adminSession!,
          req.adminSession!.ipHash,
          String(req.params.id),
          parsed,
        ),
      );
    } catch (err) {
      forwardRouteError(err, res, next);
    }
  },
);

router.post(
  '/users/:id/adjust-cash',
  requireAdminPermission('iam:manage_user'),
  requireStepUpSudo('IAM_USER_ADJUST_CASH', (req) => ({
    id: req.params.id,
    ...(req.body ?? {}),
  })),
  async (req: AdminRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = adjustCashSchema.parse(req.body);
      res.json(
        await adminDeepOpsService.adjustUserCashBalance(
          req.adminSession!,
          req.adminSession!.ipHash,
          String(req.params.id),
          parsed,
        ),
      );
    } catch (err) {
      forwardRouteError(err, res, next);
    }
  },
);

router.post('/users/:id/revoke-sessions', requireAdminPermission('iam:manage_user'), async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = revokeSessionsSchema.parse(req.body);
    res.json(
      await adminDeepOpsService.revokeUserSessions(
        req.adminSession!,
        req.adminSession!.ipHash,
        String(req.params.id),
        parsed,
      ),
    );
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.delete(
  '/users/:id/mfa/:credId',
  requireAdminPermission('iam:manage_user'),
  requireStepUpSudo('IAM_USER_REVOKE_MFA', (req) => ({
    id: req.params.id,
    credId: req.params.credId,
    ...(req.body ?? {}),
  })),
  async (req: AdminRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = reasonOnlySchema.parse(req.body);
      res.json(
        await adminDeepOpsService.revokeUserMfaCredential(
          req.adminSession!,
          req.adminSession!.ipHash,
          String(req.params.id),
          String(req.params.credId),
          parsed.reason,
        ),
      );
    } catch (err) {
      forwardRouteError(err, res, next);
    }
  },
);

router.delete(
  '/users/:id',
  requireAdminPermission('iam:manage_user'),
  requireStepUpSudo('IAM_USER_DELETE', (req) => ({
    id: req.params.id,
    ...(req.body ?? {}),
  })),
  async (req: AdminRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = reasonOnlySchema.parse(req.body);
      res.json(
        await adminDeepOpsService.deleteEmptyUserAccount(
          req.adminSession!,
          req.adminSession!.ipHash,
          String(req.params.id),
          parsed.reason,
        ),
      );
    } catch (err) {
      forwardRouteError(err, res, next);
    }
  },
);

router.post(
  '/orders/:orderId/cancel',
  requireAdminPermission('iam:manage_user'),
  requireStepUpSudo('OMS_ADMIN_CANCEL_ORDER', (req) => ({
    orderId: req.params.orderId,
    ...(req.body ?? {}),
  })),
  async (req: AdminRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = reasonOnlySchema.parse(req.body);
      res.json(
        await adminDeepOpsService.cancelOrderAsAdmin(
          req.adminSession!,
          req.adminSession!.ipHash,
          String(req.params.orderId),
          parsed.reason,
        ),
      );
    } catch (err) {
      forwardRouteError(err, res, next);
    }
  },
);

router.get('/oms-moderation', requireAdminPermission('oms:read'), async (_req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    res.json(await adminControlService.getOmsAndModerationSnapshot());
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.post('/community/remove', requireAdminPermission('community:moderate'), async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = moderateContentSchema.parse(req.body);
    res.json(
      await adminControlService.deleteCommunityContent(
        req.adminSession!,
        req.adminSession!.ipHash,
        parsed,
      ),
    );
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

// ── 7. Pillar 6 & 7: Immutable SHA-256 Security Ledger & Feature Flags ─────

router.get('/security/ledger', requireAdminPermission('audit:read'), async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const [logs, activeSessions] = await Promise.all([
      adminLedgerService.listLogsKeyset({
        limit: req.query.limit ? Number(req.query.limit) : 40,
        cursorCreatedAt: typeof req.query.cursorCreatedAt === 'string' ? req.query.cursorCreatedAt : undefined,
        cursorId: req.query.cursorId ? Number(req.query.cursorId) : undefined,
        action: typeof req.query.action === 'string' ? req.query.action : undefined,
      }),
      adminSessionService.listActiveAdminSessions(),
    ]);
    res.json({
      ...logs,
      activeSessions,
      sessionStoreMode: adminSessionService.storeMode,
    });
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.post('/security/verify-chains', requireAdminPermission('audit:verify'), async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    res.json(await adminControlService.verifyBothLedgers(req.adminSession!));
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.get('/feature-flags', requireAdminPermission('telemetry:read'), async (_req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    res.json(await adminControlService.getFeatureFlags());
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

router.patch('/feature-flags', requireAdminPermission('flags:manage'), async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = featureFlagsPatchSchema.parse(req.body);
    res.json(
      await adminControlService.updateFeatureFlags(
        req.adminSession!,
        req.adminSession!.ipHash,
        parsed,
      ),
    );
  } catch (err) {
    forwardRouteError(err, res, next);
  }
});

// ── 8. Pillar 8: Revenue, Unit Economics, Live Plan & CTA Studio, Coupons & Reconciliation ──

const adminUpdatePlanSchema = z
  .object({
    displayName: z.string().trim().min(2).max(64).optional(),
    tagline: z.string().trim().max(200).optional(),
    badgeLabel: z.string().trim().max(48).nullable().optional(),
    listPriceVnd: z.number().int().min(0).max(50_000_000).optional(),
    salePriceVnd: z.number().int().min(0).max(50_000_000).nullable().optional(),
    campaignLabel: z.string().trim().max(96).nullable().optional(),
    campaignEndsAtIso: z.string().datetime().nullable().optional(),
    ctaThemeOverride: z.string().trim().max(48).nullable().optional(),
    weeklyTokenQuota: z.number().int().min(10_000).max(200_000_000).optional(),
    cycleDiscounts: z
      .object({
        '1': z.number().int().min(0).max(80).optional(),
        '3': z.number().int().min(0).max(80).optional(),
        '12': z.number().int().min(0).max(80).optional(),
      })
      .optional(),
  })
  .strict();

const adminCouponUpsertSchema = z
  .object({
    id: z.string().uuid().optional(),
    code: z.string().trim().min(3).max(40),
    description: z.string().trim().max(200).optional(),
    discountType: z.enum(['PERCENTAGE', 'FIXED_VND']),
    discountValue: z.number().int().min(1).max(50_000_000),
    maxDiscountVnd: z.number().int().min(0).max(50_000_000).nullable().optional(),
    applicablePlans: z.array(z.enum(['PRO', 'PREMIUM'])).min(1).optional(),
    applicableCycles: z.array(z.union([z.literal(1), z.literal(3), z.literal(12)])).min(1).optional(),
    maxRedemptions: z.number().int().min(1).max(1_000_000).nullable().optional(),
    maxPerUser: z.number().int().min(1).max(100).optional(),
    allowStackWithCampaign: z.boolean().optional(),
    startsAtIso: z.string().datetime().optional(),
    expiresAtIso: z.string().datetime().nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

const adminReconcileActionSchema = z
  .object({
    action: z.enum([
      'MANUAL_SETTLE_ORDER',
      'MARK_SURPLUS_REFUNDED',
      'FULL_ORDER_REFUND',
      'RESET_USER_WEEKLY_METER',
    ]),
    orderCode: z.string().trim().max(24).optional(),
    orphanWebhookId: z.string().uuid().optional(),
    targetUserId: z.string().uuid().optional(),
    reason: z.string().trim().min(6).max(500),
  })
  .strict();

router.get('/revenue/dashboard', requireAdminPermission('finops:read'), async (req: AdminRequest, res: Response, next: NextFunction) => {
  try {
    const days = req.query.days ? Number(req.query.days) : 30;
    const planFilter = typeof req.query.plan === 'string' ? req.query.plan : 'ALL';
    const usdVndRate = req.query.usdVndRate ? Number(req.query.usdVndRate) : undefined;
    const snapshot = await billingService.getAdminRevenueDashboard({
      days,
      planFilter,
      usdVndRate,
    });
    res.json(snapshot);
  } catch (err) {
    if (err instanceof BillingServiceError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    forwardRouteError(err, res, next);
  }
});

router.patch(
  '/revenue/plans/:code',
  requireAdminPermission('finops:quota'),
  requireStepUpSudo('BILLING_PLAN_UPDATE', (req) => ({
    code: String(req.params.code ?? '').toUpperCase(),
    listPriceVnd: req.body?.listPriceVnd,
    salePriceVnd: req.body?.salePriceVnd,
    weeklyTokenQuota: req.body?.weeklyTokenQuota,
    ctaThemeOverride: req.body?.ctaThemeOverride,
  })),
  async (req: AdminRequest, res: Response, next: NextFunction) => {
    try {
      const code = String(req.params.code ?? '').trim().toUpperCase();
      const parsed = adminUpdatePlanSchema.parse(req.body);
      const { before, after } = await billingService.adminUpdatePlan({ code, ...parsed });
      const sess = req.adminSession!;
      await adminLedgerService.appendLog({
        actorId: sess.userId,
        actorEmailMask: sess.emailMask,
        actorRole: sess.role,
        ipHash: sess.ipHash,
        action: 'BILLING_PLAN_UPDATE',
        tier: 'TIER_2_SUDO',
        targetType: 'BILLING_PLAN',
        targetId: code,
        stepUpVerified: true,
        diffSummary: {
          before: {
            listPriceVnd: before.listPriceVnd,
            salePriceVnd: before.salePriceVnd,
            weeklyTokenQuota: before.weeklyTokenQuota,
            ctaThemeOverride: before.ctaThemeOverride,
          },
          after: {
            listPriceVnd: after.listPriceVnd,
            salePriceVnd: after.salePriceVnd,
            weeklyTokenQuota: after.weeklyTokenQuota,
            ctaThemeOverride: after.ctaThemeOverride,
          },
        },
      });
      res.json({ plan: after });
    } catch (err) {
      if (err instanceof BillingServiceError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      forwardRouteError(err, res, next);
    }
  },
);

router.post(
  '/revenue/coupons',
  requireAdminPermission('finops:quota'),
  requireStepUpSudo('BILLING_COUPON_UPSERT', (req) => ({
    code: String(req.body?.code ?? '').trim().toUpperCase(),
    discountType: req.body?.discountType,
    discountValue: req.body?.discountValue,
    isActive: req.body?.isActive ?? true,
  })),
  async (req: AdminRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = adminCouponUpsertSchema.parse(req.body);
      const { before, after } = await billingService.adminUpsertCoupon(parsed);
      const sess = req.adminSession!;
      await adminLedgerService.appendLog({
        actorId: sess.userId,
        actorEmailMask: sess.emailMask,
        actorRole: sess.role,
        ipHash: sess.ipHash,
        action: 'BILLING_COUPON_UPSERT',
        tier: 'TIER_2_SUDO',
        targetType: 'BILLING_COUPON',
        targetId: after.code,
        stepUpVerified: true,
        diffSummary: {
          before: before
            ? {
                discountType: before.discountType,
                discountValue: before.discountValue,
                isActive: before.isActive,
                maxRedemptions: before.maxRedemptions,
              }
            : null,
          after: {
            discountType: after.discountType,
            discountValue: after.discountValue,
            isActive: after.isActive,
            maxRedemptions: after.maxRedemptions,
          },
        },
      });
      res.status(before ? 200 : 201).json({ coupon: after });
    } catch (err) {
      if (err instanceof BillingServiceError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      forwardRouteError(err, res, next);
    }
  },
);

router.post(
  '/revenue/reconcile',
  requireAdminPermission('finops:quota'),
  requireStepUpSudo('BILLING_RECONCILE_ACTION', (req) => ({
    action: req.body?.action,
    orderCode: req.body?.orderCode ?? null,
    targetUserId: req.body?.targetUserId ?? null,
  })),
  async (req: AdminRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = adminReconcileActionSchema.parse(req.body);
      const { before, after } = await billingService.adminExecuteReconciliation(parsed);
      const sess = req.adminSession!;
      await adminLedgerService.appendLog({
        actorId: sess.userId,
        actorEmailMask: sess.emailMask,
        actorRole: sess.role,
        ipHash: sess.ipHash,
        action: `BILLING_${parsed.action}`,
        tier: 'TIER_2_SUDO',
        targetType: parsed.orderCode ? 'BILLING_ORDER' : 'WEEKLY_TOKEN_WINDOW',
        targetId: parsed.orderCode ?? parsed.targetUserId ?? null,
        stepUpVerified: true,
        diffSummary: {
          reason: parsed.reason,
          orphanWebhookId: parsed.orphanWebhookId ?? null,
          beforeStatus: before && 'status' in before ? before.status : null,
          afterStatus: after && 'status' in after ? after.status : 'RESET_0',
        },
      });
      res.json({ ok: true, result: after });
    } catch (err) {
      if (err instanceof BillingServiceError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      forwardRouteError(err, res, next);
    }
  },
);

router.get(
  '/community/desk-metrics',
  requireAdminPermission('community:moderate'),
  async (_req: AdminRequest, res: Response, next: NextFunction) => {
    try {
      const metrics = await getCommunityDeskMetrics();
      res.json(metrics);
    } catch (err) {
      forwardRouteError(err, res, next);
    }
  },
);

router.post(
  '/community/posts/:id/review',
  requireAdminPermission('community:moderate'),
  async (req: AdminRequest, res: Response, next: NextFunction) => {
    try {
      const postId = String(req.params.id || '').trim();
      const action = req.body?.action === 'APPROVE' ? 'APPROVE' : req.body?.action === 'REJECT' ? 'REJECT' : null;
      if (!postId || !action) {
        res.status(400).json({ error: 'Invalid post review payload.' });
        return;
      }
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 300) : undefined;
      const result = await reviewCommunityPost({
        adminUserId: req.adminSession!.userId,
        postId,
        action,
        reason,
      });
      res.json(result);
    } catch (err) {
      forwardRouteError(err, res, next);
    }
  },
);

export default router;
