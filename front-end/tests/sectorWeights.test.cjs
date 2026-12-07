const test = require('node:test');
const assert = require('node:assert/strict');
const {
  sectorWeights,
  formatSectorName,
  classifyVnTheme,
  SECTOR_COLOR_PALETTE,
} = require('../src/lib/sector-weights.ts');

test('partial capital data uses stock counts for every sector, with a total of 100%', () => {
  const sectors = [
    { weight: 58000000000000, count: 27, marketCapCount: 1 },
    { weight: 0, count: 23, marketCapCount: 0 },
    { weight: 0, count: 60, marketCapCount: 0 },
  ];
  const result = sectorWeights(sectors);
  assert.equal(result.weightByCount, true);
  assert.deepEqual(result.weights, sectors.map((sector) => sector.count / 110 * 100));
  assert(Math.abs(result.weights.reduce((sum, weight) => sum + weight, 0) - 100) < 1e-10);
  assert.equal(sectorWeights([{ weight: 100, count: 2, marketCapCount: 1 }, { weight: 50, count: 1, marketCapCount: 1 }]).weightByCount, true);
  assert.equal(sectorWeights([{ weight: 100, count: 2 }, { weight: 50, count: 1 }]).weightByCount, true);
  assert.equal(sectorWeights([{ weight: 100, count: 2, marketCapCount: 3 }, { weight: 50, count: 1, marketCapCount: 1 }]).weightByCount, true);
});

test('complete capital data uses the same percentages for REST and realtime payloads', () => {
  const rest = [{ market_cap: 60, count: 3, market_cap_count: 3 }, { market_cap: 40, count: 2, market_cap_count: 2 }];
  const live = [{ weight: 60, count: 3, marketCapCount: 3 }, { weight: 40, count: 2, marketCapCount: 2 }];
  assert.deepEqual(sectorWeights(rest), { weights: [60, 40], weightByCount: false });
  assert.deepEqual(sectorWeights(live), sectorWeights(rest));
  assert.deepEqual(sectorWeights([{ market_cap: 0, weight: 60, count: 3, marketCapCount: 3 }, { market_cap: 0, weight: 40, count: 2, marketCapCount: 2 }]), sectorWeights(rest));
  assert.deepEqual(sectorWeights([{ weight: NaN, count: 1 }, { weight: Infinity, count: 3 }]).weights, [25, 75]);
  assert.deepEqual(sectorWeights([]).weights, []);
});

test('formatSectorName maps ICB sector codes to Vietnamese sector labels', () => {
  assert.equal(formatSectorName('BANKS'), 'Ngân hàng');
  assert.equal(formatSectorName('FINANCIAL_SERVICES'), 'Chứng khoán');
  assert.equal(formatSectorName('REAL_ESTATE'), 'Bất động sản');
  assert.equal(formatSectorName('CONSTRUCTION_MATERIALS'), 'Vật liệu xây dựng');
  assert.equal(formatSectorName('DAU_KHI'), 'Dầu khí');
  assert.equal(formatSectorName('DIEN_NUOC'), 'Điện & Nước');
  assert.equal(formatSectorName('BDS_KCN'), 'BĐS Khu công nghiệp');
  assert.equal(formatSectorName('Unknown Sector'), 'Unknown Sector');
});

test('classifyVnTheme maps stock symbols and ICB codes into the unified 22 VN themes', () => {
  assert.equal(classifyVnTheme('SIP', 'UTILITIES'), 'BDS_KCN');
  assert.equal(classifyVnTheme('HPG', 'BASIC_RESOURCES'), 'THEP');
  assert.equal(classifyVnTheme('VHC', 'AGRICULTURE'), 'THUY_SAN');
  assert.equal(classifyVnTheme('GAS', 'UTILITIES'), 'DAU_KHI');
  assert.equal(classifyVnTheme('BWE', 'UTILITIES'), 'DIEN_NUOC');
  assert.equal(classifyVnTheme('MBB', 'BANKS'), 'NGAN_HANG');
  assert.equal(classifyVnTheme('PNJ', 'INDUSTRIAL_GOODS'), 'BAN_LE');
  assert.equal(classifyVnTheme('DAU_KHI', 'DAU_KHI'), 'DAU_KHI');
});

test('SECTOR_COLOR_PALETTE provides 22 muted mineral colors with >= 3:1 contrast on white', () => {
  assert.ok(SECTOR_COLOR_PALETTE.length >= 22);
  const toLin = (c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const lum = (hex) => {
    const h = hex.replace('#', '');
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    return 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
  };
  for (const hex of SECTOR_COLOR_PALETTE) {
    const ratio = 1.05 / (lum(hex) + 0.05);
    assert.ok(ratio >= 3.0, `Expected ${hex} to have >= 3.0:1 contrast on #ffffff, got ${ratio.toFixed(2)}`);
  }
});
