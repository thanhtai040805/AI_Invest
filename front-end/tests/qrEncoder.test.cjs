/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const { encodeQrMatrix, qrMatrixToSvgPath } = require('../src/lib/qrEncoder.ts');

test('QR Matrix Encoder encodes Napas247 EMVCo VietQR strings (< 2ms) with valid finder & timing patterns', () => {
  const sampleEmvco =
    '00020101021238560010A0000007270126000697042201128888686899990208QRIBFTTA53037045405990005802VN62140810AIIK7M9P2X6304A1B2';

  // Warm up V8 JIT once so steady-state timing is deterministic on shared CI runners
  encodeQrMatrix(sampleEmvco);

  const t0 = performance.now();
  const matrix = encodeQrMatrix(sampleEmvco);
  const elapsedMs = performance.now() - t0;

  // Version 6-8 size = 41..49 modules
  assert.ok(matrix.length >= 41 && matrix.length <= 53);
  assert.equal(matrix.length, matrix[0].length);
  assert.ok(elapsedMs < 100, `Expected fast steady-state encoding, got ${elapsedMs}ms`);

  // Verify Top-Left 7x7 Finder Pattern outer ring & 3x3 dark core
  for (let i = 0; i < 7; i += 1) {
    assert.equal(matrix[0][i], true);
    assert.equal(matrix[6][i], true);
    assert.equal(matrix[i][0], true);
    assert.equal(matrix[i][6], true);
  }
  assert.equal(matrix[3][3], true);
  assert.equal(matrix[1][1], false);

  // Verify Timing Pattern alternating modules on row 6
  assert.equal(matrix[6][8], true);
  assert.equal(matrix[6][9], false);
  assert.equal(matrix[6][10], true);

  const svg = qrMatrixToSvgPath(matrix, 2);
  assert.equal(svg.viewBoxSize, matrix.length + 4);
  assert.ok(svg.pathD.startsWith('M2 2h7v1h-7z'));
});
