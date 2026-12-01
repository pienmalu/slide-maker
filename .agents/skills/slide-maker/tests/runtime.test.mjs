// node --test tests/*.test.mjs   (needs Chrome or Chromium; skipped when none is found)
// runtime/deck.js, opened the way a person opens a deck: a plain file:// page, in a window that is not 1920x1080.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openDeck } from '../scripts/lib/stepper.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = path.join(here, 'fixture-runtime.html');   // 5 frames: 1.0 1.1 1.2 2.0 2.1
const hasChrome = !!process.env.CHROME || ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']
  .some(n => (process.env.PATH || '').split(path.delimiter).some(d => fs.existsSync(path.join(d, n))))
  || fs.existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');

test('keys, the place in the URL, and the stage size', { skip: !hasChrome && 'no Chrome' }, async () => {
  const deck = await openDeck('file://' + fixture, { width: 1280, height: 800, fileAccess: false });
  try {
    const state = async () => { await deck.settle(); return JSON.parse(await deck.evaluate(`JSON.stringify({
      frame: +document.documentElement.dataset.frame, frames: +document.documentElement.dataset.frames, hash: location.hash,
      step: document.querySelector('section.current').dataset.step, shown: !!document.querySelector('section.current [data-at].on') })`)); };
    const after = async key => { await deck.press(key); return state(); };

    assert.deepEqual(await state(), { frame: 1, frames: 5, hash: '#1', step: '0', shown: false });
    assert.deepEqual(await after('ArrowRight'), { frame: 2, frames: 5, hash: '#1.1', step: '1', shown: false });
    assert.equal((await after(' ')).hash, '#1.2');
    assert.deepEqual(await after('Enter'), { frame: 4, frames: 5, hash: '#2', step: '0', shown: false });
    assert.deepEqual(await after('PageDown'), { frame: 5, frames: 5, hash: '#2.1', step: '1', shown: true });
    assert.equal((await after('ArrowRight')).frame, 5, 'the last frame stays');
    assert.deepEqual(JSON.parse(await deck.evaluate('JSON.stringify(window.changes)')), ['1.0', '1.1', '1.2', '2.0', '2.1'], 'deck:change, once per frame');

    assert.deepEqual(await after('ArrowLeft'), { frame: 4, frames: 5, hash: '#2', step: '0', shown: false });
    assert.equal((await after('ArrowLeft')).hash, '#1.2', 'going back lands on the last step of the slide before');
    assert.equal((await after('End')).frame, 5);
    assert.equal((await after('Home')).frame, 1);

    // opening the file again at a place
    await deck.navigate('about:blank');
    await deck.navigate('file://' + fixture + '#1.2');
    assert.deepEqual(await state(), { frame: 3, frames: 5, hash: '#1.2', step: '2', shown: false });

    // a 1280x800 window: the 1920x1080 stage is scaled to 1280x720 and centered
    const box = JSON.parse(await deck.evaluate(`JSON.stringify((r => [r.left, r.top, r.width, r.height].map(Math.round))(document.querySelector('.deck').getBoundingClientRect()))`));
    assert.deepEqual(box, [0, 40, 1280, 720]);
    assert.equal(await deck.evaluate(`document.querySelectorAll('sm-icon > svg > *').length > 0`), true, 'icons draw without any Chrome flag');
    assert.deepEqual(deck.errors, [], 'no errors in the page');
  } finally { await deck.close(); }
});

test('frames that only change an SVG fill are checked and exported', { skip: !hasChrome && 'no Chrome' }, () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-test-'));
  const run = (script, ...args) => spawnSync(process.execPath, [path.join(here, '..', 'scripts', script), fixture, '--out', out, ...args], { encoding: 'utf8', timeout: 120000 });
  const check = run('deck-check.mjs', '--no-shots');
  assert.equal(check.status, 0, check.stdout + check.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'report.json'), 'utf8')).frames, 5);
  const exp = run('export.mjs', '--pdf', '--scale', '1');
  assert.equal(exp.status, 0, exp.stderr);
  assert.match(fs.readFileSync(path.join(out, 'fixture-runtime.pdf')).toString('latin1'), /\/Type \/Pages \/Count 5 /);
  fs.rmSync(out, { recursive: true, force: true });
});
