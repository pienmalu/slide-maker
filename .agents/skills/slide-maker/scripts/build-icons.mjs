#!/usr/bin/env node
// build-icons — make runtime/icons.js (icon name -> SVG contents) from the Lucide package on npm.
//
// Usage: node build-icons.mjs                      fetch lucide-static@VERSION from the npm registry
//        node build-icons.mjs lucide-static-x.tgz  use a tarball that is already on disk
//
// To move to another Lucide version, change VERSION, INTEGRITY and COUNT together, run this, and review a deck that uses icons.
// Requires Node 22+. No npm dependencies.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const PACKAGE = 'lucide-static';
const VERSION = '1.73.0';
const INTEGRITY = 'sha512-/FfzdRThAPnDVMk643pzENqYUnxudEON/fyOdh31ZiPiw/seE9VoYeIJPRDTCLDNtnF+5pK6CNwf6IkQMfrJ5w==';   // dist.integrity on the npm registry
const COUNT = 2055;   // icons in that version; a different number means the package is not what we expect

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');   // the skill directory
const die = msg => { console.error('build-icons: ' + msg); process.exit(2); };

async function tarball() {
  let tgz;
  if (process.argv[2]) tgz = fs.readFileSync(process.argv[2]);
  else {
    const url = `https://registry.npmjs.org/${PACKAGE}/-/${PACKAGE}-${VERSION}.tgz`;
    const r = await fetch(url).catch(e => die(`cannot fetch ${url}: ${e.cause?.message || e.message}\n  download it yourself and pass the .tgz as the argument`));
    if (!r.ok) die(`cannot fetch ${url}: ${r.status}`);
    tgz = Buffer.from(await r.arrayBuffer());
  }
  if ('sha512-' + crypto.createHash('sha512').update(tgz).digest('base64') !== INTEGRITY) die(`the tarball is not ${PACKAGE}@${VERSION} (integrity mismatch)`);
  return tgz;
}

/* files in a .tgz, as [name, Buffer] */
function* untar(tgz) {
  const buf = zlib.gunzipSync(tgz);
  for (let p = 0; p + 512 <= buf.length; ) {
    const head = buf.subarray(p, p + 512);
    if (head.every(b => b === 0)) break;
    const str = (a, n) => head.subarray(a, a + n).toString('utf8').replace(/\0.*$/s, '');
    const size = parseInt(str(124, 12).trim() || '0', 8);
    const name = (str(345, 155) ? str(345, 155) + '/' : '') + str(0, 100);
    if (head[156] === 0 || head[156] === 48) yield [name, buf.subarray(p + 512, p + 512 + size)];
    p += 512 + Math.ceil(size / 512) * 512;
  }
}

// icons/ also holds old alias names (2,359 files in 1.73.0). tags.json lists the current names, and those are what we keep.
const files = {};
let license = null, version = null, current = null;
for (const [name, data] of untar(await tarball())) {
  if (name === 'package/LICENSE') license = data.toString('utf8');
  else if (name === 'package/package.json') version = JSON.parse(data.toString('utf8')).version;
  else if (name === 'package/tags.json') current = Object.keys(JSON.parse(data.toString('utf8')));
  else {
    const m = name.match(/^package\/icons\/([a-z0-9-]+)\.svg$/);
    if (!m) continue;
    const svg = data.toString('utf8').match(/<svg[^>]*>([\s\S]*)<\/svg>/);
    if (!svg) die(`${name} is not an SVG`);
    files[m[1]] = svg[1].replace(/\s*\n\s*/g, '').trim();
  }
}
if (version !== VERSION) die(`the package is version ${version}, expected ${VERSION}`);
if (!license) die('the package has no LICENSE');
if (!current) die('the package has no tags.json');
const names = current.sort();
if (names.length !== COUNT) die(`found ${names.length} icons, expected ${COUNT}`);
const icons = {};
for (const n of names) { if (!files[n]) die(`no SVG for ${n}`); icons[n] = files[n]; }

/* what runs in the deck: <sm-icon name="..."> in HTML, <g data-icon="..."> inside an inline <svg> */
const RUNTIME = `
  const ATTRS = { fill: 'none', stroke: 'currentColor', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
  const attrs = Object.entries(ATTRS).map(([k, v]) => k + '="' + v + '"').join(' ');
  const style = document.createElement('style');
  style.setAttribute('data-check-ignore', '');
  style.textContent = 'sm-icon{display:inline-block;flex:none;width:1em;height:1em;vertical-align:-.125em}'
    + 'sm-icon>svg{display:block;width:100%;height:100%}'
    + 'sm-icon>svg,svg [data-icon]{stroke-width:var(--icon-stroke,2)}'
    + 'sm-icon[data-icon-missing]{outline:2px dashed #c00}';
  document.head.append(style);

  customElements.define('sm-icon', class extends HTMLElement {
    static observedAttributes = ['name'];
    connectedCallback() { this.render(); }
    attributeChangedCallback() { if (this.isConnected) this.render(); }
    render() {
      const inner = T[this.getAttribute('name')];
      this.toggleAttribute('data-icon-missing', inner == null);
      this.setAttribute('aria-hidden', 'true');
      this.innerHTML = inner == null ? '' : '<svg viewBox="0 0 24 24" ' + attrs + '>' + inner + '</svg>';
    }
  });

  /* inside an inline <svg>: <g data-icon="server" transform="translate(40 40) scale(3)"></g> draws the icon in a 24x24 box */
  const apply = (root = document) => {
    for (const g of root.querySelectorAll('svg [data-icon]')) {
      const inner = T[g.dataset.icon];
      g.toggleAttribute('data-icon-missing', inner == null);
      if (inner == null) continue;
      for (const [k, v] of Object.entries(ATTRS)) if (!g.hasAttribute(k)) g.setAttribute(k, v);
      g.innerHTML = inner;
    }
  };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', () => apply()); else apply();
  window.smIcons = { table: T, apply };
`;

const out = `/*! ${PACKAGE} ${version} (https://lucide.dev), ${names.length} icons.
 * Generated by build-icons.mjs. Do not edit.
 * One icon per line below, so a name can be found with:  grep -o '^"[^"]*cloud[^"]*"' runtime/icons.js
 *
${license.trim().split('\n').map(l => (' * ' + l).trimEnd()).join('\n')}
 */
(() => {
const T = {
${names.map(n => JSON.stringify(n) + ':' + JSON.stringify(icons[n])).join(',\n')}
};
${RUNTIME}})();
`;
fs.mkdirSync(path.join(ROOT, 'runtime'), { recursive: true });
fs.mkdirSync(path.join(ROOT, 'licenses'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'runtime', 'icons.js'), out);
fs.writeFileSync(path.join(ROOT, 'licenses', 'lucide.txt'), license);
console.log(`build-icons: ${names.length} icons from ${PACKAGE} ${version} -> runtime/icons.js (${Math.round(out.length / 1024)} KB), licenses/lucide.txt`);
