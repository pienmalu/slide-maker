// node --test tests/   (needs Chrome or Chromium; skipped when none is found)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here, '..', 'scripts', 'deck-check.mjs');
const fixture = path.join(here, 'fixture-deck.html');
const hasChrome = !!process.env.CHROME || ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']
  .some(n => (process.env.PATH || '').split(path.delimiter).some(d => fs.existsSync(path.join(d, n))))
  || fs.existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');

const run = (...args) => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-check-test-'));
  const r = spawnSync(process.execPath, [script, fixture, '--out', out, ...args], { encoding: 'utf8', timeout: 120000 });
  const report = fs.existsSync(path.join(out, 'report.json')) ? JSON.parse(fs.readFileSync(path.join(out, 'report.json'), 'utf8')) : null;
  return { ...r, out, report };
};
const at = (report, kind) => [...new Set(report.findings.filter(f => f.kind === kind).map(f => f.frame))].sort();

test('usage errors exit 2', () => {
  assert.equal(spawnSync(process.execPath, [script], { encoding: 'utf8' }).status, 2);
  assert.equal(spawnSync(process.execPath, [script, fixture, '--bogus'], { encoding: 'utf8' }).status, 2);
  assert.equal(spawnSync(process.execPath, [script, fixture, '--ignore', 'nope'], { encoding: 'utf8' }).status, 2);
  assert.equal(spawnSync(process.execPath, [script, 'missing.html'], { encoding: 'utf8' }).status, 2);
});

test('finds every frame and the planted problems', { skip: !hasChrome && 'no Chrome' }, () => {
  const r = run();
  assert.equal(r.status, 1, r.stderr);
  assert.equal(r.report.frames, 6, 'a color-only change still counts as a frame');
  assert.deepEqual(at(r.report, 'text-overlap'), [2]);
  assert.ok(!r.report.findings.some(f => f.msg.includes('意図的な背景')), 'data-check-ignore is honored');
  assert.deepEqual(at(r.report, 'small-text'), [3]);
  assert.deepEqual(at(r.report, 'thin-weight'), [3]);
  assert.deepEqual(at(r.report, 'off-screen'), [3]);
  assert.deepEqual(at(r.report, 'space-jp-digit'), [4], 'code is exempt');
  assert.deepEqual(at(r.report, 'fullwidth-paren'), [4], 'code is exempt');
  assert.deepEqual(at(r.report, 'mono-outside-code'), [4]);
  assert.ok(fs.existsSync(path.join(r.out, 'sheet-1.png')));
  assert.ok(fs.existsSync(path.join(r.out, 'frame-006.png')));
  fs.rmSync(r.out, { recursive: true, force: true });
});

test('--ignore, --error and --no-shots', { skip: !hasChrome && 'no Chrome' }, () => {
  const r = run('--ignore', 'text-overlap,off-screen', '--error', 'fullwidth-paren', '--no-shots');
  assert.equal(r.status, 1, 'fullwidth-paren promoted to error');
  assert.deepEqual(at(r.report, 'text-overlap'), []);
  assert.equal(r.report.findings.find(f => f.kind === 'fullwidth-paren').level, 'error');
  assert.ok(!fs.existsSync(path.join(r.out, 'frame-001.png')));
  assert.ok(fs.existsSync(path.join(r.out, 'sheet-1.png')));
  const clean = run('--ignore', 'text-overlap,off-screen,small-text,thin-weight,space-jp-digit,fullwidth-paren,mono-outside-code');
  assert.equal(clean.status, 0, clean.stdout + clean.stderr);
  for (const d of [r.out, clean.out]) fs.rmSync(d, { recursive: true, force: true });
});
