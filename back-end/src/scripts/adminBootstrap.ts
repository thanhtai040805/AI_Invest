/**
 * One-time Sovereign Super-Admin Bootstrap CLI
 *
 * Usage inside PROD backend container:
 *   npm run admin:bootstrap -- --email=admin@aiinvest.vn --role=SUPER_ADMIN
 *
 * Usage in local dev (without build):
 *   npm run admin:bootstrap:dev -- --email=admin@aiinvest.vn --role=SUPER_ADMIN
 *
 * Never exposes a public HTTP endpoint for privilege escalation.
 * Enrolls an encrypted AES-256-GCM TOTP credential if the account has 0 active MFA credentials,
 * prints the Base32 secret + otpauth:// URI to stdout once, and writes an immutable SHA-256 block.
 */

import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import prisma from '../config/database';
import {
  buildTotpOtpAuthUri,
  encryptTotpSecret,
  generateTotpSecretBase32,
  hashClientIp,
  maskEmail,
} from '../modules/admin/admin.crypto';
import { adminLedgerService } from '../modules/admin/adminLedger.service';
import { ADMIN_ROLES, AdminRole, isAdminRole } from '../modules/admin/admin.types';

function parseArg(flag: string): string | undefined {
  const prefix = `--${flag}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length).trim() : undefined;
}

async function main(): Promise<void> {
  const emailRaw = parseArg('email');
  const roleRaw = (parseArg('role') ?? 'SUPER_ADMIN').toUpperCase();
  const passwordRaw = parseArg('password');
  const displayName = parseArg('name') ?? 'Sovereign Super Admin';

  if (!emailRaw || !emailRaw.includes('@')) {
    console.error('Usage: npm run admin:bootstrap -- --email=<admin@domain.com> [--role=SUPER_ADMIN] [--password=...]');
    process.exit(1);
  }
  if (!isAdminRole(roleRaw)) {
    console.error(`Invalid admin role '${roleRaw}'. Valid roles: ${ADMIN_ROLES.join(', ')}`);
    process.exit(1);
  }

  const email = emailRaw.toLowerCase();
  const role: AdminRole = roleRaw;

  let user = await prisma.user.findUnique({
    where: { email },
    include: { adminCredentials: { where: { isActive: true } } },
  });

  let generatedInitialPassword: string | null = null;
  if (!user) {
    generatedInitialPassword = passwordRaw ?? crypto.randomBytes(18).toString('base64url');
    const passwordHash = await bcrypt.hash(generatedInitialPassword, 12);
    user = await prisma.user.create({
      data: {
        email,
        passwordHash,
        displayName,
        role,
        status: 'ACTIVE',
        aiDailyTokenQuota: 2_000_000,
      },
      include: { adminCredentials: { where: { isActive: true } } },
    });
  } else {
    user = await prisma.user.update({
      where: { id: user.id },
      data: {
        role,
        status: 'ACTIVE',
        ...(passwordRaw ? { passwordHash: await bcrypt.hash(passwordRaw, 12) } : {}),
      },
      include: { adminCredentials: { where: { isActive: true } } },
    });
  }

  let totpSecretBase32: string | null = null;
  let otpauthUri: string | null = null;
  if (user.adminCredentials.length === 0) {
    totpSecretBase32 = generateTotpSecretBase32();
    otpauthUri = buildTotpOtpAuthUri(user.email, totpSecretBase32);
    const enc = encryptTotpSecret(totpSecretBase32);
    await prisma.adminCredential.create({
      data: {
        userId: user.id,
        credentialType: 'TOTP',
        label: 'Bootstrap CLI Authenticator TOTP',
        totpCiphertext: enc.ciphertext,
        totpIv: enc.iv,
        totpAuthTag: enc.authTag,
      },
    });
  }

  const block = await adminLedgerService.appendLog({
    actorId: user.id,
    actorEmailMask: maskEmail(user.email),
    actorRole: role,
    ipHash: hashClientIp('127.0.0.1'),
    action: 'ADMIN_BOOTSTRAP_PROVISIONED',
    tier: 'TIER_3_FOUR_EYES',
    targetType: 'users',
    targetId: user.id,
    stepUpVerified: true,
    diffSummary: {
      role,
      enrolledInitialTotp: Boolean(totpSecretBase32),
    },
  });

  console.log('\n=== AIInvest Sovereign Admin Bootstrap Completed ===');
  console.log(`User ID        : ${user.id}`);
  console.log(`Email          : ${user.email}`);
  console.log(`Assigned Role  : ${role}`);
  console.log(`Ledger Block   : #${block.id} (${block.currentHash})`);
  if (generatedInitialPassword && !passwordRaw) {
    console.log(`Temp Password  : ${generatedInitialPassword}  (Store immediately & rotate!)`);
  }
  if (totpSecretBase32 && otpauthUri) {
    console.log(`TOTP Secret    : ${totpSecretBase32}`);
    console.log(`OTPAuth URI    : ${otpauthUri}`);
    console.log('(After first TOTP login, enroll your hardware WebAuthn Passkey in Security Center.)');
  }
  console.log('====================================================\n');
}

main()
  .catch((err) => {
    console.error('[admin:bootstrap] Failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
