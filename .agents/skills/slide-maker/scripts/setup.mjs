#!/usr/bin/env node
// setup — put what a deck links to (runtime/ and themes/default/) into the directory where decks are made.
//
// Usage: node setup.mjs <dir>
//
// A deck is a plain file:// page, so it can only reach these files by a relative path: decks/<name>/deck.html links
// ../../runtime/ and ../../themes/<name>/. This copies them from the skill into <dir>, and can be run again after the
// skill is updated. runtime/ is replaced. themes/default/ is copied when it is missing and is otherwise left alone,
// as are the themes made with theme.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const die = msg => { console.error('setup: ' + msg); process.exit(2); };

const args = process.argv.slice(2);
if (args.length !== 1 || args[0].startsWith('-')) die('usage: node setup.mjs <dir>');
const home = path.resolve(args[0]);

const real = p => { try { return fs.realpathSync(p); } catch { return null; } };
const same = (a, b) => fs.readdirSync(a).every(f => {
  const x = path.join(a, f), y = path.join(b, f);
  return fs.existsSync(y) && fs.statSync(x).isFile() && fs.readFileSync(x).equals(fs.readFileSync(y));
});
const lines = [];

const runtimeFrom = path.join(SKILL, 'runtime'), runtimeTo = path.join(home, 'runtime');
if (!fs.existsSync(path.join(runtimeFrom, 'deck.js'))) die(`no runtime at ${runtimeFrom}`);
if (real(runtimeTo) === real(runtimeFrom)) lines.push('runtime/         is the skill\'s own');
else {
  const had = fs.existsSync(runtimeTo);
  const stale = had && !same(runtimeFrom, runtimeTo);
  fs.cpSync(runtimeFrom, runtimeTo, { recursive: true });
  lines.push(`runtime/         ${!had ? 'copied' : stale ? 'updated' : 'up to date'}`);
}

const themeFrom = path.join(SKILL, 'themes', 'default'), themeTo = path.join(home, 'themes', 'default');
if (real(themeTo) === real(themeFrom)) lines.push('themes/default/  is the skill\'s own');
else if (!fs.existsSync(themeTo)) {
  fs.cpSync(themeFrom, themeTo, { recursive: true });
  lines.push('themes/default/  copied');
} else lines.push(`themes/default/  ${same(themeFrom, themeTo) ? 'up to date' : 'differs from the skill\'s; left as it is (delete it and run setup again to take the skill\'s)'}`);

fs.mkdirSync(path.join(home, 'decks'), { recursive: true });
console.log(`setup: ${path.relative(process.cwd(), home) || '.'}\n  ${lines.join('\n  ')}`);
