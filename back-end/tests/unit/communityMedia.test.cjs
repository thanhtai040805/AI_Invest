const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const {
  detectSafeImageMagicBytes,
  decodeBase64ImageDataUrl,
  isValidCommunityMediaKey,
  saveCommunityImage,
  readCommunityImage,
} = require('../../dist/modules/community/communityMedia.service');

// Minimal valid 1x1 PNG binary
const VALID_PNG_BUF = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

const VALID_JPEG_BUF = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16, 0x11)]);
const VALID_WEBP_BUF = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0x10, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP'),
  Buffer.alloc(8, 0x22),
]);

test('detectSafeImageMagicBytes accepts JPEG/PNG/WebP and rejects MP4/WebM/SVG/HTML', () => {
  assert.deepEqual(detectSafeImageMagicBytes(VALID_PNG_BUF), { mime: 'image/png', ext: 'png' });
  assert.deepEqual(detectSafeImageMagicBytes(VALID_JPEG_BUF), { mime: 'image/jpeg', ext: 'jpg' });
  assert.deepEqual(detectSafeImageMagicBytes(VALID_WEBP_BUF), { mime: 'image/webp', ext: 'webp' });

  // MP4 ftyp header
  const mp4Buf = Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(8)]);
  assert.equal(detectSafeImageMagicBytes(mp4Buf), null);

  // WebM EBML header
  const webmBuf = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81]);
  assert.equal(detectSafeImageMagicBytes(webmBuf), null);

  // SVG / HTML XSS payloads
  assert.equal(detectSafeImageMagicBytes(Buffer.from('<svg onload="alert(1)"></svg>')), null);
  assert.equal(detectSafeImageMagicBytes(Buffer.from('<!DOCTYPE html><script>alert(1)</script>')), null);
  assert.equal(detectSafeImageMagicBytes(Buffer.from('short')), null);
});

test('decodeBase64ImageDataUrl explicitly rejects video data URLs and oversized payloads', () => {
  assert.throws(
    () => decodeBase64ImageDataUrl('data:video/mp4;base64,AAAAIGZ0eXBpc29t'),
    (err) => err?.code === 'VIDEO_NOT_SUPPORTED' && err?.statusCode === 400,
  );

  // > 4 MB payload
  const hugeBase64 = Buffer.alloc(4 * 1024 * 1024 + 8192, 0x41).toString('base64');
  assert.throws(
    () => decodeBase64ImageDataUrl(`data:image/png;base64,${hugeBase64}`),
    (err) => err?.code === 'IMAGE_TOO_LARGE' && err?.statusCode === 413,
  );
});

test('isValidCommunityMediaKey prevents path traversal and invalid extensions', () => {
  assert.equal(
    isValidCommunityMediaKey('2026-12/550e8400-e29b-41d4-a716-446655440000.webp'),
    true,
  );
  assert.equal(isValidCommunityMediaKey('../etc/passwd'), false);
  assert.equal(isValidCommunityMediaKey('2026-12/550e8400-e29b-41d4-a716-446655440000.mp4'), false);
  assert.equal(isValidCommunityMediaKey('2026-12/550e8400-e29b-41d4-a716-446655440000.svg'), false);
  assert.equal(isValidCommunityMediaKey('2026-12/../../secret.png'), false);
});

test('saveCommunityImage & readCommunityImage round-trip cleanly on local disk and reject spoofed PNGs', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aiinvest-media-'));
  const prevDir = process.env.COMMUNITY_MEDIA_DIR;
  const prevR2 = process.env.R2_ENDPOINT_URL;
  process.env.COMMUNITY_MEDIA_DIR = tmpDir;
  delete process.env.R2_ENDPOINT_URL;

  try {
    const saved = await saveCommunityImage({
      dataUrl: `data:image/png;base64,${VALID_PNG_BUF.toString('base64')}`,
      width: 1,
      height: 1,
    });
    assert.equal(saved.mime, 'image/png');
    assert.equal(saved.storage, 'local');
    assert.ok(saved.url.startsWith('/api/v1/community/media/'));
    assert.ok(isValidCommunityMediaKey(saved.key));

    const loaded = await readCommunityImage(saved.key);
    assert.ok(loaded);
    assert.equal(loaded.contentType, 'image/png');
    assert.equal(loaded.buffer.equals(VALID_PNG_BUF), true);

    // Spoofed Content-Type: claims image/png, actually contains <svg>
    const svgBase64 = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString(
      'base64',
    );
    await assert.rejects(
      () => saveCommunityImage({ dataUrl: `data:image/png;base64,${svgBase64}` }),
      (err) => err?.code === 'UNSUPPORTED_MEDIA_TYPE' && err?.statusCode === 400,
    );
  } finally {
    if (prevDir === undefined) delete process.env.COMMUNITY_MEDIA_DIR;
    else process.env.COMMUNITY_MEDIA_DIR = prevDir;
    if (prevR2 !== undefined) process.env.R2_ENDPOINT_URL = prevR2;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
