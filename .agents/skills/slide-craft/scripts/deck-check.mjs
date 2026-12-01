#!/usr/bin/env node
// deck-check — step through an HTML slide deck in headless Chrome, screenshot every frame,
// build contact sheets, and flag mechanical problems before a human reviews the deck.
//
// Usage: node deck-check.mjs <deck.html | URL> [options]   (run with --help for the options)
// Requires Node 22+ (built-in WebSocket/fetch) and Chrome or Chromium. No npm dependencies.
// Exit codes: 0 = no error-level findings, 1 = error-level findings, 2 = usage or runtime failure.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const HELP = `deck-check: screenshot every frame of an HTML deck and flag layout/typography problems

usage: node deck-check.mjs <deck.html | URL> [options]

  --out DIR         output directory (default ./deck-check-out; old frame/sheet files are replaced)
  --size WxH        viewport size (default 1920x1080; e.g. 390x844 for a phone in portrait)
  --key KEY         key that advances one step (default ArrowRight; e.g. " " or PageDown)
  --wait MS         minimum settle time after each key press (default 150)
  --settle MS       maximum settle time; waits for animations and layout to stop (default 2500)
  --mid MS          also capture mid-<n>.png MS after each key press, to catch mid-transition glitches
  --max N           stop after N frames (default 300)
  --min-font PX     smallest allowed text size, in px of a 1920-wide stage (default 24)
  --code SEL        elements where monospace and code notation are expected
                    (default "pre,code,kbd,samp,.code,[class*=code]")
  --ignore KINDS    comma-separated checks to skip (see below)
  --error KINDS     comma-separated checks to treat as errors instead of warnings
  --no-shots        keep only the contact sheets, not the per-frame PNGs
  -h, --help        show this help

checks (default level):
  text-overlap      error  text runs of different elements overlap
  off-screen        error  text runs outside the viewport
  broken-image      error  <img> that failed to load
  small-text        warn   text below --min-font
  thin-weight       warn   font-weight below 400
  mono-outside-code warn   monospace font on Japanese/prose text outside --code elements
  space-jp-digit    warn   space between Japanese and a digit ("5 件")
  fullwidth-paren   warn   full-width parentheses （ ） outside code

Mark intentional overlaps or backdrops with the attribute data-check-ignore.
Outputs: <out>/report.txt, <out>/report.json, <out>/sheet-N.png (16 frames each), <out>/frame-NNN.png.
Chrome is found via $CHROME, then google-chrome, google-chrome-stable, chromium, chromium-browser, or the macOS app.`;

const argv = process.argv.slice(2);
if (!argv.length || argv.includes('-h') || argv.includes('--help')) { console.log(HELP); process.exit(argv.length ? 0 : 2); }
const VALUED = new Set(['--out', '--size', '--key', '--wait', '--settle', '--mid', '--max', '--min-font', '--code', '--ignore', '--error']);
const opts = {}, positional = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (VALUED.has(a)) { if (i + 1 >= argv.length) die(`${a} needs a value`); opts[a.slice(2)] = argv[++i]; }
  else if (a === '--no-shots') opts['no-shots'] = true;
  else if (a.startsWith('--')) die(`unknown option ${a} (see --help)`);
  else positional.push(a);
}
if (positional.length !== 1) die('give exactly one deck file or URL (see --help)');
function die(msg) { console.error('deck-check: ' + msg); process.exit(2); }
const num = (k, d) => { const v = opts[k] == null ? d : Number(opts[k]); if (!Number.isFinite(v) || v < 0) die(`--${k} must be a non-negative number`); return v; };

const KINDS = { 'text-overlap': 'error', 'off-screen': 'error', 'broken-image': 'error', 'small-text': 'warn', 'thin-weight': 'warn',
  'mono-outside-code': 'warn', 'space-jp-digit': 'warn', 'fullwidth-paren': 'warn' };
const list = s => (s || '').split(',').map(x => x.trim()).filter(Boolean);
for (const k of [...list(opts.ignore), ...list(opts.error)]) if (!KINDS[k]) die(`unknown check "${k}"`);
for (const k of list(opts.error)) KINDS[k] = 'error';
const IGNORE = new Set(list(opts.ignore));

const target = positional[0];
const OUT = path.resolve(opts.out || 'deck-check-out');
const size = (opts.size || '1920x1080').match(/^(\d+)x(\d+)$/) || die('--size must look like 1920x1080');
const [W, H] = [+size[1], +size[2]];
const KEY = opts.key || 'ArrowRight';
const WAIT = num('wait', 150), SETTLE = Math.max(num('settle', 2500), WAIT), MID = opts.mid == null ? null : num('mid'), MAX = num('max', 300) || 300;
const MIN_FONT = num('min-font', 24);
const CODE_SEL = opts.code || 'pre,code,kbd,samp,.code,[class*=code]';
const SHOTS = !opts['no-shots'];
let url;
if (/^(https?|file):/.test(target)) url = target;
else { if (!fs.existsSync(target)) die(`no such file: ${target}`); url = 'file://' + path.resolve(target); }

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const names = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) for (const n of names) {
    const p = path.join(dir, n); try { fs.accessSync(p, fs.constants.X_OK); return p; } catch {}
  }
  for (const p of ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']) if (fs.existsSync(p)) return p;
  die('Chrome/Chromium not found; set CHROME=/path/to/chrome');
}

const KEYCODES = { ArrowRight: [39, 'ArrowRight'], ArrowDown: [40, 'ArrowDown'], PageDown: [34, 'PageDown'], ' ': [32, 'Space'], Enter: [13, 'Enter'] };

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

const BUSY = `document.getAnimations().some(a => a.playState === 'running' && a.effect && a.effect.getComputedTiming().endTime !== Infinity)`;

/* in page: findings for the current frame */
const MEASURE = `(() => {
  const scale = innerWidth / 1920, out = [];
  const JP = /[\\u3040-\\u30ff\\u4e00-\\u9fff]/;
  const isCode = el => !!el.closest(${JSON.stringify(CODE_SEL)});
  const runs = [], tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = tw.nextNode())) {
    const t = n.data.trim(), el = n.parentElement;
    if (!t || !el || el.closest('script,style,noscript,template,[aria-hidden=true],[data-check-ignore]')) continue;
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const cs = getComputedStyle(el);
    if (+cs.opacity < 0.05 || cs.color.endsWith(', 0)')) continue;
    const r = document.createRange(); r.selectNodeContents(n);
    const rects = [...r.getClientRects()].filter(b => b.width > 0.5 && b.height > 0.5);
    if (!rects.length) continue;
    const snip = t.replace(/\\s+/g, ' ').slice(0, 40), code = isCode(el);
    const px = parseFloat(cs.fontSize) / scale, fw = +cs.fontWeight;
    if (px < ${MIN_FONT}) out.push(['small-text', Math.round(px) + 'px: ' + snip]);
    if (fw < 400) out.push(['thin-weight', fw + ': ' + snip]);
    if (!code && JP.test(t) && /mono|courier|consolas|menlo|monaco|monaspace|code/i.test(cs.fontFamily)) out.push(['mono-outside-code', snip]);
    if (!code && /[\\u3040-\\u30ff\\u4e00-\\u9fff][ \\u3000]+[0-9]|[0-9][ \\u3000]+[\\u3040-\\u30ff\\u4e00-\\u9fff]/.test(n.data)) out.push(['space-jp-digit', snip]);
    if (!code && /[（）]/.test(n.data)) out.push(['fullwidth-paren', snip]);
    if (rects.some(b => b.right > innerWidth + 1 || b.bottom > innerHeight + 1 || b.left < -1 || b.top < -1)) out.push(['off-screen', snip]);
    runs.push({ el, rects, snip });
  }
  for (let i = 0; i < runs.length; i++) for (let j = i + 1; j < runs.length; j++) {
    const a = runs[i], b = runs[j];
    if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el)) continue;
    let hit = 0;
    for (const p of a.rects) for (const q of b.rects) {
      const ix = Math.min(p.right, q.right) - Math.max(p.left, q.left), iy = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top);
      if (ix > 2 && iy > 2) hit = Math.max(hit, ix * iy / Math.min(p.width * p.height, q.width * q.height));
    }
    if (hit > 0.15) out.push(['text-overlap', '"' + a.snip + '" x "' + b.snip + '"']);
  }
  const broken = [...document.images].filter(i => i.complete && !i.naturalWidth && i.checkVisibility()).map(i => ['broken-image', (i.currentSrc || i.src).slice(0, 80)]);
  return JSON.stringify([...out, ...broken]);
})()`;

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of fs.readdirSync(OUT)) if (/^(frame|mid|sheet)-\d+\.(png|html)$|^report\.(txt|json)$/.test(f)) fs.rmSync(path.join(OUT, f));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-check-'));
  const chrome = spawn(findChrome(), ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
    `--window-size=${W},${H}`, '--force-device-scale-factor=1', '--allow-file-access-from-files', '--remote-debugging-port=0',
    `--user-data-dir=${tmp}`, 'about:blank'], { stdio: 'ignore' });
  let ws;
  const cleanup = () => { try { ws?.close(); } catch {} chrome.kill(); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); };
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
    let id = 0, loadFired = false;
    const waiting = new Map();
    ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
      else if (m.method === 'Page.loadEventFired') loadFired = true;
    };
    const cdp = (method, params = {}) => new Promise((res, rej) => {
      const me = ++id;
      const timer = setTimeout(() => { waiting.delete(me); rej(new Error(method + ' timed out')); }, 60000);
      waiting.set(me, m => { clearTimeout(timer); m.error ? rej(new Error(method + ': ' + m.error.message)) : res(m.result); });
      ws.send(JSON.stringify({ id: me, method, params }));
    });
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
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
    };
    // wait until no finite animation runs and the layout signature holds still, within [WAIT, SETTLE]
    const settle = async () => {
      const start = Date.now();
      await sleep(WAIT);
      let last = await evaluate(SIGNATURE);
      while (Date.now() - start < SETTLE) {
        await sleep(100);
        const sig = await evaluate(SIGNATURE);
        if (sig === last && !(await evaluate(BUSY))) return sig;
        last = sig;
      }
      return last;
    };
    const press = async () => {
      const [code, name] = KEYCODES[KEY] || [KEY.length === 1 ? KEY.toUpperCase().charCodeAt(0) : 0, KEY];
      for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: KEY, code: name, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code });
    };

    await cdp('Page.enable');
    await cdp('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: W < H });
    await navigate(url);
    await evaluate('document.fonts.ready.then(() => true)');
    await evaluate('window.focus(), document.body && document.body.focus && document.body.focus(), true');

    const frames = [], findings = [];
    let prev = await settle(), stuck = 0;
    for (let n = 1; n <= MAX; ) {
      if (frames.length) {
        await press();
        if (MID != null) { await sleep(MID); if (SHOTS) await screenshot(path.join(OUT, `mid-${String(n).padStart(3, '0')}.png`)); }
        const sig = await settle();
        if (sig === prev) { if (++stuck >= 2) break; continue; }   // two presses without change: end of deck
        stuck = 0; prev = sig;
      }
      const file = path.join(OUT, `frame-${String(n).padStart(3, '0')}.png`);
      await screenshot(file);
      frames.push(file);
      for (const [kind, msg] of JSON.parse(await evaluate(MEASURE))) if (!IGNORE.has(kind)) findings.push({ frame: n, kind, level: KINDS[kind], msg });
      n++;
    }

    // contact sheets: 4x4 per image, so one image read reviews 16 frames
    const per = 16, cols = 4, tw = 480, th = Math.round(tw * H / W), sheets = [];
    for (let s = 0; s * per < frames.length; s++) {
      const part = frames.slice(s * per, (s + 1) * per);
      const html = path.join(OUT, `sheet-${s + 1}.html`);
      fs.writeFileSync(html, `<!doctype html><meta charset=utf-8><style>
body{margin:0;background:#777;font:600 18px system-ui,sans-serif;display:grid;grid-template-columns:repeat(${cols},${tw}px);gap:8px;padding:8px;width:max-content}
figure{margin:0;position:relative}img{width:${tw}px;height:${th}px;display:block;background:#fff}
figcaption{position:absolute;left:4px;top:4px;background:#000c;color:#fff;padding:1px 6px;border-radius:4px}</style>
${part.map((p, i) => `<figure><img src="${path.basename(p)}"><figcaption>${s * per + i + 1}</figcaption></figure>`).join('')}`);
      await navigate('file://' + html);
      const rows = Math.ceil(part.length / cols);
      const sheet = path.join(OUT, `sheet-${s + 1}.png`);
      await screenshot(sheet, { x: 0, y: 0, width: Math.min(part.length, cols) * (tw + 8) + 8, height: rows * (th + 8) + 8, scale: 1 });
      fs.rmSync(html);
      sheets.push(sheet);
    }
    if (!SHOTS) for (const f of frames) fs.rmSync(f);

    // report: grouped by check, identical messages folded with their frame numbers
    const lines = [`deck-check: ${frames.length} frames at ${W}x${H} from ${url}`];
    const kinds = Object.keys(KINDS).filter(k => findings.some(f => f.kind === k)).sort((a, b) => (KINDS[a] === 'error' ? 0 : 1) - (KINDS[b] === 'error' ? 0 : 1));
    for (const k of kinds) {
      const byMsg = new Map();
      for (const f of findings.filter(x => x.kind === k)) byMsg.set(f.msg, [...new Set([...(byMsg.get(f.msg) || []), f.frame])]);
      lines.push(`${KINDS[k].toUpperCase()} ${k}: ${byMsg.size}`);
      for (const [msg, fr] of [...byMsg].slice(0, 12)) lines.push(`  frame ${fr.join(',')}: ${msg}`);
      if (byMsg.size > 12) lines.push(`  ... and ${byMsg.size - 12} more (report.json has all)`);
    }
    if (!kinds.length) lines.push('no findings');
    lines.push(`contact sheets: ${sheets.map(s => path.relative(process.cwd(), s)).join(' ')}`);
    fs.writeFileSync(path.join(OUT, 'report.txt'), lines.join('\n') + '\n');
    fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ url, size: [W, H], frames: frames.length, sheets, findings }, null, 2));
    console.log(lines.join('\n'));
    if (frames.length === 1) console.error('deck-check: only one frame; does the deck advance on ' + JSON.stringify(KEY) + '? (try --key)');
    process.exitCode = findings.some(f => f.level === 'error') ? 1 : 0;
  } finally { cleanup(); }
}
main().catch(e => { console.error('deck-check: ' + e.message); process.exit(2); });
