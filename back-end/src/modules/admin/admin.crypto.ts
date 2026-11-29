import crypto from 'crypto';
import { config } from '../../config';
import { AdminRole } from './admin.types';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function maskEmail(email: string): string {
  const clean = email.trim().toLowerCase();
  const atIdx = clean.indexOf('@');
  if (atIdx <= 0) return '***';
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  const visiblePrefix = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
  return `${visiblePrefix}***@${domain}`;
}

export function hashClientIp(ip: string | undefined): string {
  const normalized = (ip ?? '0.0.0.0').trim().replace(/^::ffff:/, '');
  return crypto
    .createHmac('sha256', config.jwt.accessSecret)
    .update(`ip:${normalized}`)
    .digest('hex');
}

export function hashUserAgent(ua: string | undefined): string {
  return crypto
    .createHmac('sha256', config.jwt.accessSecret)
    .update(`ua:${(ua ?? 'unknown').trim().slice(0, 256)}`)
    .digest('hex');
}

function isPrismaNullSentinel(value: object): boolean {
  const ctorName = (value as { constructor?: { name?: string } }).constructor?.name;
  return ctorName === 'DbNull' || ctorName === 'JsonNull' || ctorName === 'AnyNull';
}

function sortDeep(value: unknown): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map(sortDeep);
  }
  if (typeof value === 'object') {
    if (isPrismaNullSentinel(value)) {
      return null;
    }
    const maybeJson = value as { toJSON?: () => unknown };
    if (typeof maybeJson.toJSON === 'function') {
      return sortDeep(maybeJson.toJSON());
    }
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const sorted: Record<string, unknown> = {};
    for (const [k, v] of entries) {
      sorted[k] = sortDeep(v);
    }
    return sorted;
  }
  return value;
}

export function canonicalJsonStringify(value: unknown): string {
  return JSON.stringify(sortDeep(value ?? {}));
}

export function canonicalJsonSha256(value: unknown): string {
  return crypto.createHash('sha256').update(canonicalJsonStringify(value), 'utf8').digest('hex');
}

function deriveMfaAesKey(): Buffer {
  return Buffer.from(
    crypto.hkdfSync(
      'sha256',
      Buffer.from(config.adminMfaEncryptionKey, 'utf8'),
      Buffer.from('aiinvest-sovereign-admin-mfa-salt-v1', 'utf8'),
      Buffer.from('aes-256-gcm-totp', 'utf8'),
      32,
    ),
  );
}

export function encryptTotpSecret(secretBase32: string): {
  ciphertext: string;
  iv: string;
  authTag: string;
} {
  const key = deriveMfaAesKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(secretBase32, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ciphertext: encrypted.toString('base64url'),
    iv: iv.toString('base64url'),
    authTag: authTag.toString('base64url'),
  };
}

export function decryptTotpSecret(payload: {
  ciphertext: string;
  iv: string;
  authTag: string;
}): string {
  const key = deriveMfaAesKey();
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(payload.iv, 'base64url'),
  );
  decipher.setAuthTag(Buffer.from(payload.authTag, 'base64url'));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, 'base64url')),
    decipher.final(),
  ]);
  return plain.toString('utf8');
}

export function encodeBase32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function decodeBase32(encoded: string): Buffer {
  const clean = encoded.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpSecretBase32(): string {
  return encodeBase32(crypto.randomBytes(20));
}

export function buildTotpOtpAuthUri(email: string, secretBase32: string): string {
  const issuer = encodeURIComponent('AIInvest Sovereign Admin');
  const label = encodeURIComponent(`AIInvest Admin:${email}`);
  return `otpauth://totp/${label}?secret=${secretBase32}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
}

export function computeTotpCode(secretBase32: string, timestampMs = Date.now(), stepSeconds = 30): string {
  const key = decodeBase32(secretBase32);
  const counter = Math.floor(timestampMs / 1000 / stepSeconds);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter), 0);

  const digest = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(
  secretBase32: string,
  submittedCode: string,
  timestampMs = Date.now(),
  windowSteps = 1,
): boolean {
  const clean = submittedCode.trim();
  if (!/^\d{6}$/.test(clean)) return false;
  const submittedBuf = Buffer.from(clean, 'utf8');
  for (let w = -windowSteps; w <= windowSteps; w++) {
    const candidate = computeTotpCode(secretBase32, timestampMs + w * 30_000);
    const candidateBuf = Buffer.from(candidate, 'utf8');
    if (
      submittedBuf.length === candidateBuf.length &&
      crypto.timingSafeEqual(submittedBuf, candidateBuf)
    ) {
      return true;
    }
  }
  return false;
}

export function spkiBase64UrlToPem(spkiBase64Url: string): string {
  const der = Buffer.from(spkiBase64Url, 'base64url');
  // Validate key parses cleanly in Node's native OpenSSL crypto engine
  const keyObj = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
  return keyObj.export({ format: 'pem', type: 'spki' }) as string;
}

export interface VerifiedWebAuthnAssertion {
  newSignCount: number;
  userVerified: boolean;
}

export function verifyWebAuthnAssertion(params: {
  expectedChallenge: string;
  expectedOriginList: string[];
  expectedRpId: string;
  publicKeyPem: string;
  coseAlgorithm: number;
  previousSignCount: number;
  clientDataJSONBase64Url: string;
  authenticatorDataBase64Url: string;
  signatureBase64Url: string;
}): VerifiedWebAuthnAssertion {
  const clientDataBytes = Buffer.from(params.clientDataJSONBase64Url, 'base64url');
  const clientData = JSON.parse(clientDataBytes.toString('utf8')) as {
    type?: string;
    challenge?: string;
    origin?: string;
  };

  if (clientData.type !== 'webauthn.get') {
    throw new Error('WEBAUTHN_INVALID_TYPE');
  }
  if (clientData.challenge !== params.expectedChallenge) {
    throw new Error('WEBAUTHN_CHALLENGE_MISMATCH');
  }
  if (!clientData.origin || !params.expectedOriginList.includes(clientData.origin)) {
    throw new Error('WEBAUTHN_ORIGIN_MISMATCH');
  }

  const authData = Buffer.from(params.authenticatorDataBase64Url, 'base64url');
  if (authData.length < 37) {
    throw new Error('WEBAUTHN_AUTHDATA_TOO_SHORT');
  }

  const rpIdHash = authData.subarray(0, 32);
  const expectedRpIdHash = crypto.createHash('sha256').update(params.expectedRpId, 'utf8').digest();
  if (!crypto.timingSafeEqual(rpIdHash, expectedRpIdHash)) {
    throw new Error('WEBAUTHN_RP_ID_MISMATCH');
  }

  const flags = authData[32];
  const userPresent = (flags & 0x01) !== 0;
  const userVerified = (flags & 0x04) !== 0;
  if (!userPresent) {
    throw new Error('WEBAUTHN_USER_NOT_PRESENT');
  }

  const signCount = authData.readUInt32BE(33);
  if (params.previousSignCount > 0 && signCount <= params.previousSignCount) {
    throw new Error('WEBAUTHN_CLONED_AUTHENTICATOR');
  }

  const clientDataHash = crypto.createHash('sha256').update(clientDataBytes).digest();
  const signedData = Buffer.concat([authData, clientDataHash]);
  const signature = Buffer.from(params.signatureBase64Url, 'base64url');
  const pubKey = crypto.createPublicKey(params.publicKeyPem);

  // COSE Algorithm -8 = EdDSA (null digest in Node crypto.verify); -7 = ES256; -257 = RS256
  const digestAlg = params.coseAlgorithm === -8 ? null : 'sha256';
  const ok = crypto.verify(digestAlg, signedData, pubKey, signature);
  if (!ok) {
    throw new Error('WEBAUTHN_BAD_SIGNATURE');
  }

  return {
    newSignCount: signCount,
    userVerified,
  };
}

export function buildAiEngineActorHeaders(
  actorId: string,
  actorRole: AdminRole,
  action: string,
): Record<string, string> {
  const ts = Math.floor(Date.now() / 1000);
  const jti = crypto.randomUUID();
  const context = `${actorId}|${actorRole}|${action}|${ts}|${jti}`;
  const signature = crypto
    .createHmac('sha256', config.aiEngineAdminToken)
    .update(context, 'utf8')
    .digest('hex');

  return {
    'X-Admin-Token': config.aiEngineAdminToken,
    'X-Admin-Actor-Context': context,
    'X-Admin-Actor-Signature': signature,
  };
}

export function parseCookiesHeader(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const rawKey = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!rawKey) continue;
    try {
      out[rawKey] = decodeURIComponent(rawVal);
    } catch {
      out[rawKey] = rawVal;
    }
  }
  return out;
}
