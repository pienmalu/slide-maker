#!/usr/bin/env node
// deck-check — step through an HTML slide deck in headless Chrome, screenshot every frame,
// build contact sheets, and flag mechanical problems before a human reviews the deck.
//
// Usage: node deck-check.mjs <deck.html | URL> [options]   (run with --help for the options)
// Requires Node 22+ (built-in WebSocket/fetch) and Chrome or Chromium. No npm dependencies.
// Exit codes: 0 = no error-level findings, 1 = error-level findings, 2 = usage or runtime failure.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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
  frame-count       error  the deck does not state its frames (<html data-frame data-frames>), or states a
                           different number than the key presses walked through
  text-overlap      error  text runs of different elements overlap
  off-screen        error  text runs outside the viewport
  broken-image      error  <img> that failed to load
  unknown-icon      error  an icon name that is not in runtime/icons.js
  external-url      error  something loaded from another site (fonts, scripts, images must be local)
  theme-var         error  no theme is loaded, or the theme lacks a variable that themes/default defines
  page-number       error  a slide other than the cover shows no page number, or the deck has no slides
                           (<main class="deck"> with one <section> per slide)
  raw-color         warn   a color value written in the deck instead of a theme variable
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

const KINDS = { 'frame-count': 'error', 'text-overlap': 'error', 'off-screen': 'error', 'broken-image': 'error', 'unknown-icon': 'error',
  'external-url': 'error', 'theme-var': 'error', 'page-number': 'error', 'raw-color': 'warn', 'small-text': 'warn', 'thin-weight': 'warn',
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

/* the variables every theme has to define: the ones the skill's themes/default/theme.css sets on :root */
const THEME_VARS = (() => {
  const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../themes/default/theme.css');
  if (!fs.existsSync(file)) return [];
  const root = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').match(/:root\s*\{([^}]*)\}/);
  return root ? [...new Set([...root[1].matchAll(/(--[\w-]+)\s*:/g)].map(m => m[1]))] : [];
})();

/* in page: findings for the current frame */
const MEASURE = `(() => {
  const scale = innerWidth / 1920, out = [];
  const JP = /[\\u3040-\\u30ff\\u4e00-\\u9fff]/;
  // a fully transparent color: rgba(r, g, b, 0) or color(... / 0). Opaque black, rgb(0, 0, 0), also ends in ", 0)".
  const clear = c => /^rgba\\(.*,\\s*0\\)$|\\/\\s*0\\)$/.test(c);
  const isCode = el => !!el.closest(${JSON.stringify(CODE_SEL)});
  const runs = [], tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = tw.nextNode())) {
    const t = n.data.trim(), el = n.parentElement;
    if (!t || !el || el.closest('script,style,noscript,template,[aria-hidden=true],[data-check-ignore]')) continue;
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const cs = getComputedStyle(el);
    if (+cs.opacity < 0.05 || clear(cs.color)) continue;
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

  // icons: a name that is not in the table, or <sm-icon> without runtime/icons.js
  for (const el of document.querySelectorAll('[data-icon-missing]')) out.push(['unknown-icon', el.getAttribute('name') || el.getAttribute('data-icon') || '(no name)']);
  if (document.querySelector('sm-icon:not(:defined)')) out.push(['unknown-icon', '<sm-icon> is used but runtime/icons.js is not loaded']);

  // theme: every variable of the default theme has to resolve on :root
  const vars = ${JSON.stringify(THEME_VARS)}, root = getComputedStyle(document.documentElement);
  const missing = vars.filter(v => !root.getPropertyValue(v).trim());
  if (vars.length && missing.length === vars.length) out.push(['theme-var', 'no theme is loaded (link themes/<name>/theme.css)']);
  else for (const v of missing) out.push(['theme-var', 'the theme does not define ' + v]);

  // page number: the theme draws it as generated content on the slide (a counter or a digit in ::before / ::after).
  // The cover, the first slide, has none. Text nodes do not include it, so the checks above never see it.
  const slides = [...document.querySelectorAll('.deck > section')];
  const numbered = el => ['::before', '::after'].some(p => {
    const s = getComputedStyle(el, p);
    return /counter\\(|[0-9]/.test(s.content) && s.display !== 'none' && s.visibility === 'visible' && +s.opacity > 0.05 && !clear(s.color) && parseFloat(s.fontSize) > 0;
  });
  if (!slides.length) out.push(['page-number', 'no slides to number: write each slide as a <section> in <main class="deck">']);
  slides.forEach((s, i) => {
    if (i && s.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !numbered(s)) out.push(['page-number', 'slide ' + (i + 1) + ' shows no page number']);
  });

  // colors written in the deck itself: <style> in the page, style="", and SVG color attributes
  const COLOR = /#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\\b|\\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)\\(/i;
  const KEEP = new Set(['currentcolor', 'transparent', 'inherit', 'initial', 'unset', 'revert', 'none']);
  const isRaw = v => !/url\\(/i.test(v) && (COLOR.test(v) || v.split(/[\\s,()\\/]+/).some(t => /^[a-z]+$/i.test(t) && !KEEP.has(t.toLowerCase()) && CSS.supports('color', t)));
  const colorish = /color|fill|stroke|background|border|outline|shadow|^--/;
  const raw = new Set();
  const scan = (style, where) => { for (const prop of style) { const v = style.getPropertyValue(prop); if (colorish.test(prop) && isRaw(v)) raw.add(where + ' { ' + prop + ': ' + v.trim().slice(0, 40) + ' }'); } };
  const rules = list => { for (const r of list) { if (r.style) scan(r.style, (r.selectorText || r.cssText.split('{')[0]).trim().slice(0, 40)); if (r.cssRules) rules(r.cssRules); } };
  for (const st of document.querySelectorAll('style:not([data-check-ignore])')) if (st.sheet) rules(st.sheet.cssRules);
  for (const el of document.querySelectorAll('.deck [style], body [style]')) if (!el.closest('[data-check-ignore]')) scan(el.style, '<' + el.localName + ' style>');
  for (const a of ['fill', 'stroke', 'stop-color', 'flood-color', 'color', 'bgcolor'])
    for (const el of document.querySelectorAll('[' + a + ']')) { const v = el.getAttribute(a); if (!el.closest('[data-check-ignore]') && isRaw(v)) raw.add('<' + el.localName + ' ' + a + '="' + v.slice(0, 40) + '">'); }
  for (const r of raw) out.push(['raw-color', r]);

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
    const { frames: walked, declared, first, capped } = await walk(deck, {
      max: MAX,
      onPress: MID == null ? null : async n => { await sleep(MID); if (SHOTS) await screenshot(name('mid', n)); },
      onFrame: async n => {
        await screenshot(name('frame', n));
        frames.push(name('frame', n));
        for (const [kind, msg] of JSON.parse(await evaluate(MEASURE))) if (!IGNORE.has(kind)) findings.push({ frame: n, kind, level: KINDS[kind], msg });
      },
    });

    const extra = (kind, msg) => { if (!IGNORE.has(kind)) findings.push({ frame: 1, kind, level: KINDS[kind], msg }); };
    if (declared == null) extra('frame-count', 'the deck does not state its frames: set data-frame and data-frames on <html> (runtime/deck.js does)');
    else if (first !== 1) extra('frame-count', `the deck opens on frame ${first}, not 1`);
    else if (!capped && walked !== declared) extra('frame-count', `the key presses walked through ${walked} frames, the deck states ${declared}`);
    const home = /^https?:/.test(url) ? new URL(url).origin : null;
    for (const u of new Set(deck.requests)) if (/^https?:/.test(u) && new URL(u).origin !== home) extra('external-url', u.slice(0, 100));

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
