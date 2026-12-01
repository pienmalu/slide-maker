#!/usr/bin/env node
// export — write every frame of an HTML deck to a PDF and a PPTX: one frame, one page.
// It walks the deck exactly as deck-check does (lib/stepper.mjs), so the frames that were checked are the pages.
// Each frame is captured after it has stopped moving. Nothing in between is exported, and the PPTX has no animations.
//
// Usage: node export.mjs <deck.html | URL> [options]   (run with --help for the options)
// Requires Node 22+ and Chrome or Chromium. No npm dependencies.
// Exit codes: 0 = written, 1 = the deck cannot be exported as it is (nothing is written), 2 = usage or runtime failure.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deckUrl, openDeck, walk } from './lib/stepper.mjs';
import { writeImagePdf } from './lib/pdf.mjs';
import { writeImagePptx } from './lib/pptx.mjs';

const HELP = `export: write every frame of an HTML deck to a PDF and a PPTX, one frame per page

usage: node export.mjs <deck.html | URL> [options]

  --out DIR         output directory (default: out/ next to the deck; ./out for a URL)
  --name NAME       file name without extension (default: the deck's folder name for deck.html or index.html,
                    otherwise the deck's file name)
  --pdf             write only the PDF
  --pptx            write only the PPTX
  --scale N         image pixels per CSS pixel (default 2: a 1920x1080 stage becomes 3840x2160)
  --size WxH        stage size (default 1920x1080)
  --key KEY         key that advances one frame (default ArrowRight)
  --wait MS         minimum settle time after each key press (default 150)
  --settle MS       maximum settle time; waits for animations and layout to stop (default 2500)
  --max N           give up when the deck has more than N frames (default 300)
  -h, --help        show this help

Every page is an image of one frame, so text in the PDF and the PPTX cannot be selected or edited.
The deck has to state its frames on <html data-frame data-frames> (runtime/deck.js does). If the frames walked
do not match the number it states, nothing is written.
Chrome is found via $CHROME, then google-chrome, google-chrome-stable, chromium, chromium-browser, or the macOS app.`;

const argv = process.argv.slice(2);
if (!argv.length || argv.includes('-h') || argv.includes('--help')) { console.log(HELP); process.exit(argv.length ? 0 : 2); }
const VALUED = new Set(['--out', '--name', '--scale', '--size', '--key', '--wait', '--settle', '--max']);
const opts = {}, positional = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (VALUED.has(a)) { if (i + 1 >= argv.length) die(`${a} needs a value`); opts[a.slice(2)] = argv[++i]; }
  else if (a === '--pdf' || a === '--pptx') opts[a.slice(2)] = true;
  else if (a.startsWith('--')) die(`unknown option ${a} (see --help)`);
  else positional.push(a);
}
if (positional.length !== 1) die('give exactly one deck file or URL (see --help)');
function die(msg) { console.error('export: ' + msg); process.exit(2); }
const num = (k, d) => { const v = opts[k] == null ? d : Number(opts[k]); if (!Number.isFinite(v) || v <= 0) die(`--${k} must be a positive number`); return v; };

const target = positional[0];
let url;
try { url = deckUrl(target); } catch (e) { die(e.message); }
const size = (opts.size || '1920x1080').match(/^(\d+)x(\d+)$/) || die('--size must look like 1920x1080');
const [W, H] = [+size[1], +size[2]];
const SCALE = num('scale', 2), MAX = num('max', 300);
const local = url.startsWith('file:') ? fileURLToPath(new URL(url.replace(/[?#].*$/, ''))) : null;
const OUT = path.resolve(opts.out || (local ? path.join(path.dirname(local), 'out') : 'out'));
const base = local ? path.basename(local, path.extname(local)) : 'deck';
const NAME = opts.name || (local && /^(deck|index)$/.test(base) ? path.basename(path.dirname(local)) : base);
const kinds = opts.pdf || opts.pptx ? ['pdf', 'pptx'].filter(k => opts[k]) : ['pdf', 'pptx'];

async function main() {
  const deck = await openDeck(url, { width: W, height: H, scale: SCALE, key: opts.key || 'ArrowRight', wait: num('wait', 150), settle: num('settle', 2500) });
  try {
    const pngs = [];
    const { frames, declared, first, capped } = await walk(deck, { max: MAX, onFrame: async () => { pngs.push(await deck.screenshot()); } });
    // refuse() leaves through the finally below, so Chrome is closed before the process ends
    const refuse = msg => { throw Object.assign(new Error(msg + ' Nothing written.'), { exit: 1 }); };
    if (declared == null) refuse('the deck does not state its frames: set data-frame and data-frames on <html> (runtime/deck.js does).');
    if (first !== 1) refuse(`the deck opens on frame ${first}, not 1.`);
    if (capped) refuse(`the deck has more than ${MAX} frames (raise --max).`);
    if (frames !== declared) refuse(`the key presses walked through ${frames} frames, but the deck states ${declared}.`);

    const title = await deck.evaluate('document.title');
    fs.mkdirSync(OUT, { recursive: true });
    const written = [];
    if (kinds.includes('pdf')) {
      const file = path.join(OUT, NAME + '.pdf');
      writeImagePdf(file, pngs, { pageWidth: 960, pageHeight: 960 * H / W, title });
      written.push(`${path.relative(process.cwd(), file)} (${frames} pages)`);
    }
    if (kinds.includes('pptx')) {
      const file = path.join(OUT, NAME + '.pptx');
      writeImagePptx(file, pngs, { width: W, height: H, title });
      written.push(`${path.relative(process.cwd(), file)} (${frames} slides)`);
    }
    console.log(`export: ${frames} frames at ${W * SCALE}x${H * SCALE} from ${url}\n` + written.map(w => '  ' + w).join('\n'));
  } finally { await deck.close(); }
}
main().catch(e => { console.error('export: ' + e.message); process.exit(e.exit || 2); });
