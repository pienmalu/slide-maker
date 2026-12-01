// stepper — open an HTML deck in headless Chrome and walk it frame by frame.
// deck-check and export both use this, so the frames that were checked are the frames that get exported.
// What a deck has to do: advance one frame on a key press, stop at the last frame, and say which frame it is on
// with <html data-frame="4" data-frames="15"> (runtime/deck.js does this).
// Requires Node 22+ (built-in WebSocket/fetch) and Chrome or Chromium. No npm dependencies.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

export const sleep = ms => new Promise(r => setTimeout(r, ms));

export function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const names = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) for (const n of names) {
    const p = path.join(dir, n); try { fs.accessSync(p, fs.constants.X_OK); return p; } catch {}
  }
  for (const p of ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']) if (fs.existsSync(p)) return p;
  throw new Error('Chrome/Chromium not found; set CHROME=/path/to/chrome');
}

export function deckUrl(target) {
  if (/^(https?|file):/.test(target)) return target;
  if (!fs.existsSync(target)) throw new Error(`no such file: ${target}`);
  return 'file://' + path.resolve(target);
}

const KEYCODES = { ArrowRight: [39, 'ArrowRight'], ArrowDown: [40, 'ArrowDown'], PageDown: [34, 'PageDown'], ' ': [32, 'Space'], Enter: [13, 'Enter'],
  ArrowLeft: [37, 'ArrowLeft'], ArrowUp: [38, 'ArrowUp'], PageUp: [33, 'PageUp'], Home: [36, 'Home'], End: [35, 'End'], Backspace: [8, 'Backspace'] };

/* in page: a signature of everything visible (positions, opacity, colors), to tell frames apart
   and to know when the layout has stopped moving. Canvas pixels are not included on purpose. */
const SIGNATURE = `(() => {
  let h = 0, n = 0;
  const add = s => { for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; };
  for (const el of document.body.querySelectorAll('*')) {
    if (++n > 5000) break;
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const r = el.getBoundingClientRect(); if (!r.width && !r.height) continue;
    const cs = getComputedStyle(el);
    add(el.tagName + Math.round(r.left) + ',' + Math.round(r.top) + ',' + Math.round(r.width) + ',' + Math.round(r.height)
      + cs.opacity.slice(0, 4) + cs.color + cs.backgroundColor + (el.childElementCount ? '' : el.textContent.slice(0, 40)));
  }
  return String(h);
})()`;

/* in page: [frame, frames] as the deck states them, or null */
const COUNTER = `(() => {
  const d = document.documentElement.dataset, f = Number(d.frame), t = Number(d.frames);
  return Number.isInteger(f) && Number.isInteger(t) && f > 0 && t > 0 ? [f, t] : null;
})()`;

const BUSY = `document.getAnimations().some(a => a.playState === 'running' && a.effect && a.effect.getComputedTiming().endTime !== Infinity)`;

/* Start Chrome, open the deck, and return the handles the callers need. Call close() when done.
   fileAccess: false starts Chrome the way a person opens a file, without --allow-file-access-from-files. */
export async function openDeck(url, { width, height, scale = 1, key = 'ArrowRight', wait = 150, settle: settleMax = 2500, fileAccess = true }) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-check-'));
  const chrome = spawn(findChrome(), ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
    `--window-size=${width},${height}`, '--force-device-scale-factor=1', ...(fileAccess ? ['--allow-file-access-from-files'] : []), '--remote-debugging-port=0',
    `--user-data-dir=${tmp}`, 'about:blank'], { stdio: 'ignore' });
  const exited = new Promise(res => chrome.once('exit', res));
  let ws;
  const waiting = new Map();
  let id = 0, loadFired = false;
  const requests = [];   // every URL the page asked for
  const errors = [];     // uncaught exceptions and console.error calls in the page
  const cdp = (method, params = {}) => new Promise((res, rej) => {
    const me = ++id;
    const timer = setTimeout(() => { waiting.delete(me); rej(new Error(method + ' timed out')); }, 60000);
    waiting.set(me, m => { clearTimeout(timer); m.error ? rej(new Error(method + ': ' + m.error.message)) : res(m.result); });
    ws.send(JSON.stringify({ id: me, method, params }));
  });
  // Chrome keeps writing its profile for a moment after it is told to stop; wait for it to exit before removing the profile.
  const close = async () => {
    try { ws?.close(); } catch {}
    chrome.kill('SIGKILL');   // the profile is thrown away, so there is nothing to shut down cleanly
    await exited;
    for (let t = 0; ; t++) {
      try { fs.rmSync(tmp, { recursive: true, force: true }); break; } catch (e) { if (t >= 30) break; await sleep(100); }
    }
  };
  try {
    let port;
    for (let t = 0; !port; t++) {
      if (t > 300) throw new Error('Chrome did not start');
      try { port = fs.readFileSync(path.join(tmp, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { await sleep(50); }
    }
    let page;
    for (let t = 0; !page; t++) {
      if (t > 100) throw new Error('no page target in Chrome');
      try { page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(x => x.type === 'page'); } catch {}
      if (!page) await sleep(100);
    }
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('cannot connect to Chrome')); });
    ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
      else if (m.method === 'Page.loadEventFired') loadFired = true;
      else if (m.method === 'Network.requestWillBeSent') requests.push(m.params.request.url);
      else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
      else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value ?? a.description).join(' '));
    };
    const evaluate = async expression => {
      const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error('in page: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
      return r.result.value;
    };
    const navigate = async u => {
      loadFired = false;
      const r = await cdp('Page.navigate', { url: u });
      if (r.errorText) throw new Error(`cannot open ${u}: ${r.errorText}`);
      for (let t = 0; !loadFired; t++) { if (t > 600) throw new Error(`${u} did not finish loading`); await sleep(50); }
    };
    const screenshot = async (file, clip) => {
      const { data } = await cdp('Page.captureScreenshot', clip ? { format: 'png', captureBeyondViewport: true, clip } : { format: 'png' });
      if (file) fs.writeFileSync(file, Buffer.from(data, 'base64'));
      return Buffer.from(data, 'base64');
    };
    // wait until no finite animation runs and the layout signature holds still, within [wait, settleMax]
    const settle = async () => {
      const start = Date.now();
      await sleep(wait);
      let last = await evaluate(SIGNATURE);
      while (Date.now() - start < Math.max(settleMax, wait)) {
        await sleep(100);
        const sig = await evaluate(SIGNATURE);
        if (sig === last && !(await evaluate(BUSY))) return sig;
        last = sig;
      }
      return last;
    };
    const press = async (k = key) => {
      const [code, name] = KEYCODES[k] || [k.length === 1 ? k.toUpperCase().charCodeAt(0) : 0, k];
      for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: k, code: name, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code });
    };

    await cdp('Page.enable');
    await cdp('Network.enable');
    await cdp('Runtime.enable');
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: width < height });
    await navigate(url);
    await evaluate('document.fonts.ready.then(() => true)');
    await evaluate('window.focus(), document.body && document.body.focus && document.body.focus(), true');
    return { cdp, evaluate, navigate, screenshot, settle, press, close, requests, errors };
  } catch (e) { await close(); throw e; }
}

/* Walk the deck from its first frame. onFrame(n) runs on every settled frame, n counting from 1.
   onPress(n) runs right after the key press that should lead to frame n, before the deck settles.

   A new frame is one where the deck's own counter (data-frame) moved. Looks are not compared: a frame that only
   changes an SVG fill would look "the same" to the signature and would be dropped. A deck without the counter is
   still walked, by looks, so that it can be checked; `declared` is then null.
   The deck ends when two key presses in a row lead to no new frame.

   Returns { frames, declared, first, capped }: frames walked, frames the deck states, the counter on the first frame,
   and whether the deck still had another frame after `max`. */
export async function walk(deck, { max = 300, onFrame, onPress }) {
  let sig = await deck.settle(), at = await deck.evaluate(COUNTER);
  const declared = at ? at[1] : null, first = at ? at[0] : null;
  let n = 0, stuck = 0;
  for (;;) {
    if (n) {
      await deck.press();
      if (onPress) await onPress(n + 1);
      const sig2 = await deck.settle(), at2 = await deck.evaluate(COUNTER);
      const moved = declared == null ? sig2 !== sig : !!at2 && at2[0] !== at[0];
      if (!moved) { if (++stuck >= 2) return { frames: n, declared, first, capped: false }; continue; }
      stuck = 0; sig = sig2; at = at2;
      if (n >= max) return { frames: n, declared, first, capped: true };
    }
    n++;
    await onFrame(n);
  }
}
