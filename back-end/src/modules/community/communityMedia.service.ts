/**
 * Community Image Media Storage Service (Zero Video, Strict Magic-Byte Validation).
 *
 * Accepts ONLY JPEG, PNG, and WebP images (<= 4 MB). Strictly rejects video containers
 * (MP4/WebM/MOV/AVI), SVG, HTML, and arbitrary binaries to keep server load light and
 * prevent stored XSS.
 *
 * Storage backend:
 * - Cloudflare R2 via native Node crypto AWS Signature V4 (0 external deps) when R2_* env vars are set
 * - Automatic local disk fallback (.data/community-media) when running local dev without R2 credentials
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { CommunityError } from './communityEngagement.service';

export const MAX_COMMUNITY_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB hard cap per image

export type SupportedImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

export interface DetectedImageType {
  mime: SupportedImageMime;
  ext: 'jpg' | 'png' | 'webp';
}

export interface StoredCommunityImage {
  key: string;
  url: string;
  mime: SupportedImageMime;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  storage: 'r2' | 'local';
}

const SAFE_MEDIA_KEY_RE = /^(\d{4}-\d{2})\/([a-f0-9-]{36})\.(jpg|png|webp)$/;

/**
 * Inspects actual leading binary magic bytes — never trusts client Content-Type or extension.
 * Rejects MP4/WebM/MOV/GIF/SVG/HTML cleanly.
 */
export function detectSafeImageMagicBytes(buf: Buffer): DetectedImageType | null {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: 'png' };
  }

  // WebP: "RIFF" <4 bytes> "WEBP"
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }

  return null;
}

export function isValidCommunityMediaKey(key: string): boolean {
  return SAFE_MEDIA_KEY_RE.test((key || '').trim());
}

export function decodeBase64ImageDataUrl(rawInput: string): Buffer {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) {
    throw new CommunityError(400, 'EMPTY_IMAGE', 'Dữ liệu ảnh không được để trống.');
  }

  // Explicit friendly error if client attempts to send video data URL
  if (/^data:video\//i.test(trimmed)) {
    throw new CommunityError(
      400,
      'VIDEO_NOT_SUPPORTED',
      'Hiện hệ thống chỉ hỗ trợ tải ảnh (JPEG, PNG, WebP) và không hỗ trợ video để giữ máy chủ nhẹ mượt.',
    );
  }

  const base64Part = trimmed.includes(',') ? trimmed.slice(trimmed.indexOf(',') + 1) : trimmed;
  const approxBytes = Math.floor((base64Part.length * 3) / 4);
  if (approxBytes > MAX_COMMUNITY_IMAGE_BYTES + 4096) {
    throw new CommunityError(
      413,
      'IMAGE_TOO_LARGE',
      'Ảnh vượt quá dung lượng tối đa 4 MB. Vui lòng chọn ảnh nhẹ hơn.',
    );
  }

  const buf = Buffer.from(base64Part, 'base64');
  if (buf.length === 0) {
    throw new CommunityError(400, 'INVALID_BASE64', 'Không thể đọc dữ liệu ảnh đã gửi.');
  }
  if (buf.length > MAX_COMMUNITY_IMAGE_BYTES) {
    throw new CommunityError(
      413,
      'IMAGE_TOO_LARGE',
      'Ảnh vượt quá dung lượng tối đa 4 MB. Vui lòng chọn ảnh nhẹ hơn.',
    );
  }
  return buf;
}

interface R2Config {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

function getR2Config(): R2Config | null {
  const endpoint = (process.env.R2_ENDPOINT_URL || '').trim().replace(/\/+$/, '');
  const bucket = (process.env.R2_BUCKET_NAME || '').trim();
  const accessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  return { endpoint, bucket, accessKeyId, secretAccessKey };
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function buildAwsV4Headers(params: {
  method: 'PUT' | 'GET';
  url: URL;
  payloadHash: string;
  contentType?: string;
  r2: R2Config;
  now?: Date;
}): Record<string, string> {
  const now = params.now ?? new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const region = 'auto';
  const service = 's3';

  const host = params.url.host;
  const canonicalUri = params.url.pathname;
  const canonicalHeadersList: Array<[string, string]> = [
    ['host', host],
    ['x-amz-content-sha256', params.payloadHash],
    ['x-amz-date', amzDate],
  ];
  if (params.contentType) {
    canonicalHeadersList.unshift(['content-type', params.contentType]);
  }
  canonicalHeadersList.sort((a, b) => a[0].localeCompare(b[0]));

  const canonicalHeaders = canonicalHeadersList.map(([k, v]) => `${k}:${v}\n`).join('');
  const signedHeaders = canonicalHeadersList.map(([k]) => k).join(';');

  const canonicalRequest = [
    params.method,
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    params.payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n');

  const kDate = hmacSha256(`AWS4${params.r2.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const headers: Record<string, string> = {
    Host: host,
    'x-amz-date': amzDate,
    'x-amz-content-sha256': params.payloadHash,
    Authorization: `AWS4-HMAC-SHA256 Credential=${params.r2.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  if (params.contentType) {
    headers['Content-Type'] = params.contentType;
  }
  return headers;
}

function getLocalMediaDir(): string {
  const custom = (process.env.COMMUNITY_MEDIA_DIR || '').trim();
  if (custom) return path.resolve(custom);
  return path.resolve(process.cwd(), '..', '.data', 'community-media');
}

async function putObjectR2(r2: R2Config, objectKey: string, buf: Buffer, contentType: string): Promise<boolean> {
  const url = new URL(`${r2.endpoint}/${r2.bucket}/${objectKey}`);
  const payloadHash = sha256Hex(buf);
  const headers = buildAwsV4Headers({
    method: 'PUT',
    url,
    payloadHash,
    contentType,
    r2,
  });
  const res = await fetch(url.toString(), {
    method: 'PUT',
    headers,
    body: buf,
    signal: AbortSignal.timeout(15_000),
  });
  return res.ok;
}

async function getObjectR2(r2: R2Config, objectKey: string): Promise<{ buffer: Buffer; contentType: string } | null> {
  const url = new URL(`${r2.endpoint}/${r2.bucket}/${objectKey}`);
  const payloadHash = sha256Hex('');
  const headers = buildAwsV4Headers({
    method: 'GET',
    url,
    payloadHash,
    r2,
  });
  const res = await fetch(url.toString(), {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return null;
  const arr = await res.arrayBuffer();
  const buf = Buffer.from(arr);
  const detected = detectSafeImageMagicBytes(buf);
  if (!detected) return null;
  return { buffer: buf, contentType: detected.mime };
}

export async function saveCommunityImage(params: {
  dataUrl: string;
  width?: number | null;
  height?: number | null;
}): Promise<StoredCommunityImage> {
  const buf = decodeBase64ImageDataUrl(params.dataUrl);
  const detected = detectSafeImageMagicBytes(buf);
  if (!detected) {
    throw new CommunityError(
      400,
      'UNSUPPORTED_MEDIA_TYPE',
      'Chỉ chấp nhận ảnh định dạng JPEG, PNG hoặc WebP (không hỗ trợ video, SVG hoặc tệp khác).',
    );
  }

  const ym = new Date().toISOString().slice(0, 7); // YYYY-MM
  const key = `${ym}/${crypto.randomUUID()}.${detected.ext}`;
  const objectKey = `community-media/${key}`;
  const publicUrl = `/api/v1/community/media/${key}`;

  const r2 = getR2Config();
  if (r2) {
    try {
      const ok = await putObjectR2(r2, objectKey, buf, detected.mime);
      if (ok) {
        return {
          key,
          url: publicUrl,
          mime: detected.mime,
          sizeBytes: buf.length,
          width: params.width ?? null,
          height: params.height ?? null,
          storage: 'r2',
        };
      }
      console.warn('[CommunityMedia] R2 PUT returned non-2xx; falling back to local disk.');
    } catch (err) {
      console.warn(
        '[CommunityMedia] R2 PUT failed; falling back to local disk:',
        err instanceof Error ? err.message : err,
      );
    }
  }

  const dir = path.join(getLocalMediaDir(), ym);
  await fs.mkdir(dir, { recursive: true });
  const filePath = path.join(getLocalMediaDir(), key);
  await fs.writeFile(filePath, buf);

  return {
    key,
    url: publicUrl,
    mime: detected.mime,
    sizeBytes: buf.length,
    width: params.width ?? null,
    height: params.height ?? null,
    storage: 'local',
  };
}

export async function readCommunityImage(
  key: string,
): Promise<{ buffer: Buffer; contentType: SupportedImageMime } | null> {
  if (!isValidCommunityMediaKey(key)) return null;

  // Prefer local disk first (fast dev hit), then R2
  const filePath = path.join(getLocalMediaDir(), key);
  try {
    const buf = await fs.readFile(filePath);
    const detected = detectSafeImageMagicBytes(buf);
    if (detected) return { buffer: buf, contentType: detected.mime };
  } catch {
    // Fall through to R2
  }

  const r2 = getR2Config();
  if (r2) {
    try {
      const hit = await getObjectR2(r2, `community-media/${key}`);
      if (hit) return { buffer: hit.buffer, contentType: hit.contentType as SupportedImageMime };
    } catch {
      return null;
    }
  }

  return null;
}
