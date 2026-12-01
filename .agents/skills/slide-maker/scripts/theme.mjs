#!/usr/bin/env node
// theme — start a theme of your own by copying themes/default.
//
// Usage: node theme.mjs new <name>
//
// The copy lands in themes/<name>/, which git ignores (only themes/default is tracked). Change the variables at the
// top of its theme.css first; deck-check reports any variable of the default theme that a theme no longer defines.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const die = msg => { console.error('theme: ' + msg); process.exit(2); };

const [cmd, name, ...rest] = process.argv.slice(2);
if (cmd !== 'new' || !name || rest.length) die('usage: node theme.mjs new <name>');
if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) die(`"${name}" is not a theme name: use lowercase letters, digits and hyphens`);

const from = path.join(ROOT, 'themes', 'default'), to = path.join(ROOT, 'themes', name);
if (!fs.existsSync(path.join(from, 'theme.css'))) die(`no default theme at ${from}`);
if (fs.existsSync(to)) { console.error(`theme: themes/${name} already exists; nothing changed`); process.exit(1); }

fs.cpSync(from, to, { recursive: true });
console.log(`theme: themes/${name}/ created from themes/default/
  theme.css   change the variables at the top first
  STYLE.md    preferences that are not variables
use it in a deck:  <link rel="stylesheet" href="../../themes/${name}/theme.css">`);
