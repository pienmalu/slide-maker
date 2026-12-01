// node --test tests/
// setup.mjs and theme.mjs in a directory that has nothing of the skill around it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const skill = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const run = (cwd, script, ...args) => spawnSync(process.execPath, [path.join(skill, 'scripts', script), ...args], { cwd, encoding: 'utf8' });

test('setup copies the runtime and the default theme, and a second run keeps what the user changed', () => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-setup-'));
  const home = path.join(project, 'slides');
  assert.equal(run(project, 'setup.mjs', 'slides').status, 0);
  for (const f of ['runtime/deck.js', 'runtime/deck.css', 'runtime/icons.js', 'themes/default/theme.css', 'themes/default/STYLE.md'])
    assert.deepEqual(fs.readFileSync(path.join(home, f)), fs.readFileSync(path.join(skill, f)), f);
  assert.ok(fs.statSync(path.join(home, 'decks')).isDirectory());

  assert.equal(run(home, 'theme.mjs', 'new', 'mine').status, 0);
  assert.deepEqual(fs.readFileSync(path.join(home, 'themes/mine/theme.css')), fs.readFileSync(path.join(skill, 'themes/default/theme.css')));

  fs.appendFileSync(path.join(home, 'runtime/deck.css'), '/* stale */');
  fs.appendFileSync(path.join(home, 'themes/default/STYLE.md'), 'mine');
  fs.appendFileSync(path.join(home, 'themes/mine/STYLE.md'), 'mine');
  const again = run(project, 'setup.mjs', 'slides');
  assert.equal(again.status, 0);
  assert.match(again.stdout, /runtime\/ +updated/);
  assert.match(again.stdout, /themes\/default\/ +differs/);
  assert.deepEqual(fs.readFileSync(path.join(home, 'runtime/deck.css')), fs.readFileSync(path.join(skill, 'runtime/deck.css')));
  assert.match(fs.readFileSync(path.join(home, 'themes/default/STYLE.md'), 'utf8'), /mine$/);
  assert.match(fs.readFileSync(path.join(home, 'themes/mine/STYLE.md'), 'utf8'), /mine$/);
  fs.rmSync(project, { recursive: true });
});

test('theme refuses to run where setup has not been run', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-theme-'));
  assert.equal(run(dir, 'theme.mjs', 'new', 'mine').status, 2);
  assert.deepEqual(fs.readdirSync(dir), []);
  fs.rmSync(dir, { recursive: true });
});
