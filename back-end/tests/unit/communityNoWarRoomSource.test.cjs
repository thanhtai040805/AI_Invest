/**
 * Q9 Permanent Boundary Contract Test:
 * Community desk modules MUST NEVER read or import AI War Room outputs
 * (log_investment_thesis, log_equity_research, war_room, warRoom).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const COMMUNITY_DIR = path.resolve(__dirname, '../../src/modules/community');
const FORBIDDEN_PATTERNS = [
  /log_investment_thesis/i,
  /log_equity_research/i,
  /war_room/i,
  /warRoom/,
];

function listTsFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listTsFiles(full));
    else if (entry.isFile() && entry.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

test('L2 Contract (Q9): back-end/src/modules/community/** never references War Room tables or services', () => {
  const files = listTsFiles(COMMUNITY_DIR);
  assert.ok(files.length >= 10, `Expected >=10 community source files, found ${files.length}`);

  const violations = [];
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    for (const re of FORBIDDEN_PATTERNS) {
      if (re.test(content)) {
        violations.push(`${path.relative(COMMUNITY_DIR, file)} matched ${re}`);
      }
    }
  }
  assert.deepEqual(violations, [], `Q9 War Room leakage detected: ${violations.join('; ')}`);
});
