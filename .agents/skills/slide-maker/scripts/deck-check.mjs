#!/usr/bin/env node
// deck-check — step through an HTML slide deck in headless Chrome, screenshot every frame,
// build contact sheets, and flag mechanical problems before a human reviews the deck.
//
// Usage: node deck-check.mjs <deck.html | URL> [options]   (run with --help for the options)
// Requires Node 22+ (built-in WebSocket/fetch) and Chrome or Chromium. No npm dependencies.
// Exit codes: 0 = no error-level findings, 1 = error-level findings, 2 = usage or runtime failure.
import fs from 'node:fs';
import path from 'node:path';
import { deckUrl, openDeck, sleep, walk } from './lib/stepper.mjs';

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
try { url = deckUrl(target); } catch (e) { die(e.message); }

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

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of fs.readdirSync(OUT)) if (/^(frame|mid|sheet)-\d+\.(png|html)$|^report\.(txt|json)$/.test(f)) fs.rmSync(path.join(OUT, f));
  const deck = await openDeck(url, { width: W, height: H, key: KEY, wait: WAIT, settle: SETTLE });
  const { evaluate, navigate, screenshot } = deck;
  try {
    const frames = [], findings = [];
    const name = (kind, n) => path.join(OUT, `${kind}-${String(n).padStart(3, '0')}.png`);
    const { capped } = await walk(deck, {
      max: MAX,
      onPress: MID == null ? null : async n => { await sleep(MID); if (SHOTS) await screenshot(name('mid', n)); },
      onFrame: async n => {
        await screenshot(name('frame', n));
        frames.push(name('frame', n));
        for (const [kind, msg] of JSON.parse(await evaluate(MEASURE))) if (!IGNORE.has(kind)) findings.push({ frame: n, kind, level: KINDS[kind], msg });
      },
    });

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
    if (capped) console.error(`deck-check: stopped at ${MAX} frames, but the deck goes on (raise --max)`);
    if (frames.length === 1) console.error('deck-check: only one frame; does the deck advance on ' + JSON.stringify(KEY) + '? (try --key)');
    process.exitCode = findings.some(f => f.level === 'error') ? 1 : 0;
  } finally { await deck.close(); }
}
main().catch(e => { console.error('deck-check: ' + e.message); process.exit(2); });
