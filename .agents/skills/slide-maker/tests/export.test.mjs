// node --test tests/*.test.mjs   (needs Chrome or Chromium; skipped when none is found)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pngToRgbStream } from '../scripts/lib/pdf.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here, '..', 'scripts', 'export.mjs');
const counted = path.join(here, 'fixture-counted.html');   // states 3 frames; with ?lie it states 5
const uncounted = path.join(here, 'fixture-deck.html');     // states nothing
const hasChrome = !!process.env.CHROME || ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']
  .some(n => (process.env.PATH || '').split(path.delimiter).some(d => fs.existsSync(path.join(d, n))))
  || fs.existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');

const run = (deck, ...args) => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'export-test-'));
  const r = spawnSync(process.execPath, [script, deck, '--out', out, ...args], { encoding: 'utf8', timeout: 120000 });
  return { ...r, out, files: fs.readdirSync(out).sort() };
};
/* names of the entries in a ZIP, read from its central directory */
const zipNames = buf => {
  const names = [];
  for (let p = buf.readUInt32LE(buf.length - 6), n = buf.readUInt16LE(buf.length - 12); n > 0; n--) {
    const len = buf.readUInt16LE(p + 28);
    names.push(buf.toString('utf8', p + 46, p + 46 + len));
    p += 46 + len + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return names;
};

test('usage errors exit 2', () => {
  assert.equal(spawnSync(process.execPath, [script], { encoding: 'utf8' }).status, 2);
  assert.equal(spawnSync(process.execPath, [script, counted, '--bogus'], { encoding: 'utf8' }).status, 2);
  assert.equal(spawnSync(process.execPath, [script, 'missing.html'], { encoding: 'utf8' }).status, 2);
});

test('one frame, one page: in the PDF and in the PPTX', { skip: !hasChrome && 'no Chrome' }, () => {
  const r = run(counted, '--name', 'talk', '--scale', '1');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.files, ['talk.pdf', 'talk.pptx']);
  const pdf = fs.readFileSync(path.join(r.out, 'talk.pdf')).toString('latin1');
  assert.match(pdf, /\/Type \/Pages \/Count 3 /);
  assert.equal(pdf.match(/\/Subtype \/Image \/Width 1920 \/Height 1080 /g).length, 3);
  const names = zipNames(fs.readFileSync(path.join(r.out, 'talk.pptx')));
  assert.deepEqual(names.filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)), ['ppt/slides/slide1.xml', 'ppt/slides/slide2.xml', 'ppt/slides/slide3.xml']);
  assert.equal(names.filter(n => /^ppt\/media\/image\d+\.png$/.test(n)).length, 3);
  fs.rmSync(r.out, { recursive: true, force: true });
});

test('--pdf writes only the PDF', { skip: !hasChrome && 'no Chrome' }, () => {
  const r = run(counted, '--pdf', '--scale', '1');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.files, ['fixture-counted.pdf']);
  fs.rmSync(r.out, { recursive: true, force: true });
});

test('writes nothing when the frames do not add up', { skip: !hasChrome && 'no Chrome' }, () => {
  const silent = run(uncounted);
  assert.equal(silent.status, 1, silent.stderr);
  assert.match(silent.stderr, /does not state its frames/);
  assert.deepEqual(silent.files, []);
  const lie = run('file://' + counted + '?lie');
  assert.equal(lie.status, 1, lie.stderr);
  assert.match(lie.stderr, /3 frames, but the deck states 5/);
  assert.deepEqual(lie.files, []);
  for (const d of [silent.out, lie.out]) fs.rmSync(d, { recursive: true, force: true });
});

test('a PNG with alpha is flattened onto white', () => {
  // 2x2 RGBA: opaque red, half-transparent black / fully transparent, opaque blue
  const rows = Buffer.from([0, 255, 0, 0, 255, 0, 0, 0, 128, 0, 9, 9, 9, 0, 0, 0, 255, 255]);
  const chunk = (kind, body) => { const b = Buffer.alloc(12 + body.length); b.writeUInt32BE(body.length, 0); b.write(kind, 4, 'latin1'); body.copy(b, 8); return b; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4); ihdr[8] = 8; ihdr[9] = 6;
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
  const { width, height, data } = pngToRgbStream(png);
  assert.deepEqual([width, height], [2, 2]);
  const f = zlib.inflateSync(data), px = [];   // rows are filtered "Up": add the row above
  for (let y = 0; y < 2; y++) { assert.equal(f[y * 7], 2); for (let x = 0; x < 6; x++) px.push((f[y * 7 + 1 + x] + (y ? px[x] : 0)) & 255); }
  assert.deepEqual(px, [255, 0, 0, 127, 127, 127, 255, 255, 255, 0, 0, 255]);
});
