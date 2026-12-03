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
const counted = path.join(here, 'fixture-counted.html');
const hasChrome = !!process.env.CHROME || ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']
  .some(n => (process.env.PATH || '').split(path.delimiter).some(d => fs.existsSync(path.join(d, n))))
  || fs.existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');

const run = (...args) => runOn(fixture, ...args);
const runOn = (deck, ...args) => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-check-test-'));
  const r = spawnSync(process.execPath, [script, deck, '--out', out, ...args], { encoding: 'utf8', timeout: 120000 });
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
  assert.ok(r.report.findings.some(f => f.kind === 'small-text' && f.msg.includes('黒の小さな注釈')), 'opaque black text is checked');
  assert.deepEqual(at(r.report, 'thin-weight'), [3]);
  assert.deepEqual(at(r.report, 'off-screen'), [3]);
  assert.deepEqual(at(r.report, 'space-jp-digit'), [4], 'code is exempt');
  assert.deepEqual(at(r.report, 'fullwidth-paren'), [4], 'code is exempt');
  assert.deepEqual(at(r.report, 'mono-outside-code'), [4]);
  assert.deepEqual(at(r.report, 'frame-count'), [1], 'this deck does not state its frames');
  assert.deepEqual(at(r.report, 'theme-var'), [1, 2, 3, 4, 5, 6], 'this deck loads no theme');
  assert.deepEqual(at(r.report, 'page-number'), [1, 2, 3, 4, 5, 6], 'this deck has no <main class="deck">');
  assert.ok(r.report.findings.some(f => f.kind === 'raw-color' && f.msg.includes('.hl')), 'colors written in the deck');
  assert.ok(fs.existsSync(path.join(r.out, 'sheet-1.png')));
  assert.ok(fs.existsSync(path.join(r.out, 'frame-006.png')));
  fs.rmSync(r.out, { recursive: true, force: true });
});

test('counts frames by the counter the deck states', { skip: !hasChrome && 'no Chrome' }, () => {
  const r = runOn(counted);
  assert.equal(r.status, 1, r.stderr);
  assert.equal(r.report.frames, 3, 'a fill-only change is a frame when the counter moves');
  assert.deepEqual(at(r.report, 'frame-count'), []);
  assert.deepEqual(at(r.report, 'theme-var'), []);
  assert.deepEqual(at(r.report, 'raw-color'), []);
  assert.ok(r.report.findings.some(f => f.kind === 'unknown-icon' && f.msg === 'no-such-icon'));
  assert.ok(r.report.findings.some(f => f.kind === 'external-url' && f.msg.includes('example.invalid')));
  const lie = runOn('file://' + counted + '?lie');
  assert.ok(lie.report.findings.some(f => f.kind === 'frame-count' && f.msg.includes('3 frames') && f.msg.includes('states 5')), lie.stdout);
  for (const d of [r.out, lie.out]) fs.rmSync(d, { recursive: true, force: true });
});

test('every slide but the cover needs a page number', { skip: !hasChrome && 'no Chrome' }, () => {
  const r = runOn(path.join(here, 'fixture-pages.html'));
  assert.equal(r.status, 1, r.stderr);
  assert.equal(r.report.frames, 4);
  assert.deepEqual(at(r.report, 'page-number'), [3, 4], 'the cover needs none, slide 2 has one from the theme');
  assert.deepEqual(r.report.findings.filter(f => f.kind !== 'page-number'), []);
  const off = runOn(path.join(here, 'fixture-pages.html'), '--ignore', 'page-number');
  assert.equal(off.status, 0, off.stdout + off.stderr);
  for (const d of [r.out, off.out]) fs.rmSync(d, { recursive: true, force: true });
});

test('--ignore, --error and --no-shots', { skip: !hasChrome && 'no Chrome' }, () => {
  const r = run('--ignore', 'text-overlap,off-screen,frame-count,theme-var', '--error', 'fullwidth-paren', '--no-shots');
  assert.equal(r.status, 1, 'fullwidth-paren promoted to error');
  assert.deepEqual(at(r.report, 'text-overlap'), []);
  assert.equal(r.report.findings.find(f => f.kind === 'fullwidth-paren').level, 'error');
  assert.ok(!fs.existsSync(path.join(r.out, 'frame-001.png')));
  assert.ok(fs.existsSync(path.join(r.out, 'sheet-1.png')));
  const clean = run('--ignore', 'text-overlap,off-screen,small-text,thin-weight,space-jp-digit,fullwidth-paren,mono-outside-code,frame-count,theme-var,page-number,raw-color');
  assert.equal(clean.status, 0, clean.stdout + clean.stderr);
  for (const d of [r.out, clean.out]) fs.rmSync(d, { recursive: true, force: true });
});
