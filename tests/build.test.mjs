// Tests of the built page: self-contained, no fetchable URL, strict CSP, same code as src/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { buildHtml, buildReadme, buildParts, stripModule, sha256b64, HTML_NAME, README_NAME } from '../tools/build.mjs';
import { assemblePage } from '../src/page.js';
// Step 6e: a notebook made by this build is version 2 (tests/lib/v2.mjs).
import { newV2 } from './lib/v2.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'dist', HTML_NAME), 'utf8');

// What the page reads from itself at start-up (storage.js readPageParts), done on the text.
function partsOf(text) {
  const csp = text.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/)[1];
  const css = text.match(/<style id="jic-style">([\s\S]*?)<\/style>/)[1];
  const js = text.match(/<script id="jic-app">([\s\S]*?)<\/script>/)[1];
  const vault = text.match(/<script type="application\/json" id="jic-vault">([\s\S]*?)<\/script>/)[1];
  return { csp, css, js, vault };
}

test('dist/ is up to date with src/', () => {
  assert.equal(html, buildHtml(), 'run: node tools/build.mjs');
  assert.equal(readFileSync(join(ROOT, 'dist', README_NAME), 'utf8'), buildReadme());
});

test('the built page holds no http:/https: URL and no external src or href', () => {
  assert.equal((html.match(/https?:/gi) || []).length, 0, 'an http(s): string is present');
  assert.doesNotMatch(html, /\b(?:wss?|ftp):\/\//i);
  assert.doesNotMatch(html, /["'(=\s]\/\/[a-z0-9-]+\.[a-z]/i, 'a protocol-relative URL');
  // markup outside the inline script and style: no src= or href= at all
  const markup = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  assert.doesNotMatch(markup, /\s(?:src|href|action|srcset|poster|data)\s*=/i);
  assert.doesNotMatch(markup, /<(?:link|iframe|object|embed|base|img|audio|video|source)\b/i);
  const { js, css } = partsOf(html);
  assert.doesNotMatch(css, /url\(|@import/i, 'CSS that could load something');
  for (const api of ['fetch(', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'importScripts', 'new Worker', 'import(', 'eval(', 'new Function', 'location.href =', 'window.open']) {
    assert.ok(!js.includes(api), 'script uses ' + api);
  }
});

test('the Content-Security-Policy is present and strict, and its hashes match the inline code', () => {
  const { csp, css, js } = partsOf(html);
  const d = Object.fromEntries(csp.split(';').map((s) => s.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
  assert.deepEqual(d['default-src'], ["'none'"]);
  assert.deepEqual(d['connect-src'], ["'none'"]);
  assert.deepEqual(d['object-src'], ["'none'"]);
  assert.deepEqual(d['base-uri'], ["'none'"]);
  assert.deepEqual(d['form-action'], ["'none'"]);
  assert.deepEqual(d['script-src'], ["'sha256-" + sha256b64(js) + "'"]);
  assert.deepEqual(d['style-src'], ["'sha256-" + sha256b64(css) + "'"]);
  assert.deepEqual(d['img-src'], ['blob:']);
  assert.doesNotMatch(csp, /unsafe|\*|https?:|data:/);
  // the CSP meta comes before any style or script
  assert.ok(html.indexOf('Content-Security-Policy') < html.indexOf('<style'));
  // exactly one executable script and one style element
  // (counted at line starts: page.js itself spells these tags inside its strings)
  assert.equal((html.match(/^<script\b/gm) || []).length, 2);
  assert.equal((html.match(/^<script type="application\/json"/gm) || []).length, 1);
  assert.equal((html.match(/^<style\b/gm) || []).length, 1);
  assert.equal(html.split('\n').filter((l) => /^<\/script>$|<\/script>$/.test(l)).length, 2);
  assert.doesNotMatch(html, /\sstyle\s*=|\son[a-z]+\s*=\s*["']/i, 'inline style or handler attribute');
});

test('the page runs the very same crypto code the tests use', () => {
  const { js } = partsOf(html);
  for (const m of ['core.js', 'page.js', 'storage.js', 'notebook.js', 'app.js']) {
    const stripped = stripModule(readFileSync(join(ROOT, 'src', m), 'utf8'), m);
    assert.ok(js.includes(stripped), m + ' is inlined unchanged');
  }
});

test('a saved page is the same file with only the notebook block changed', async () => {
  const parts = partsOf(html);
  assert.equal(parts.vault, 'null');
  assert.equal(assemblePage(parts, null), html, 'the page rebuilt from its own parts is byte-identical');
  const { text: vault } = await newV2('purple elephant tuesday morning', { people: [], attachments: [] });
  const saved = assemblePage(parts, vault);
  const p2 = partsOf(saved);
  assert.equal(p2.vault, vault);
  assert.equal(p2.js, parts.js);
  assert.equal(p2.css, parts.css);
  assert.equal(p2.csp, parts.csp);
  assert.equal(saved.replace(vault, 'null'), html);
  assert.equal(assemblePage(p2, vault), saved, 'saving again from a saved page is stable');
  assert.throws(() => assemblePage(parts, 'x<y'));
});

test('build parts are well formed', () => {
  const p = buildParts();
  assert.doesNotMatch(p.js, /<\/script|<!--/i);
  assert.match(p.js, /^\n\(function \(\) \{\n'use strict';/);
});

test('READ ME FIRST.txt is at most seven short plain lines (six, and the supported-browsers sentence of step 6f) and says which file is which (step 6b item 4)', () => {
  const lines = readFileSync(join(ROOT, 'dist', README_NAME), 'utf8').split('\r\n').filter((l) => l.trim());
  assert.ok(lines.length <= 7, lines.length + ' lines');
  for (const l of lines) assert.ok(l.length <= 170, 'a short line: ' + l);
  assert.match(lines[1], /The notebook is in "Open Just In Case"\. Double-click it/);
  assert.match(lines[2], /password, or the printed recovery key/);
  assert.match(lines[3], /^"Just In Case \(blank copy\)" is empty\./);
  assert.match(lines[3], /Never copy it over "Open Just In Case"\./);
});

test('step 3 item 6 and step 6b item 4: READ ME FIRST.txt names only the two page files', () => {
  const readme = readFileSync(join(ROOT, 'dist', README_NAME), 'utf8');
  assert.doesNotMatch(readme, /justincase|vault|\.html|\.txt/i, 'no other file is named');
  const quoted = readme.match(/"[^"]*"/g) || [];
  assert.deepEqual([...new Set(quoted)], ['"Just In Case"', '"Open Just In Case"', '"Just In Case (blank copy)"'], 'the only quoted names are the notebook\'s and the two page files\'');
  assert.match(readme, /Double-click it/);
});

test('step 6b item 4: dist/ holds the blank page as "Just In Case (blank copy).html" and no "Open Just In Case.html"; a notebook is still saved as "Open Just In Case.html"', async () => {
  assert.equal(HTML_NAME, 'Just In Case (blank copy).html');
  assert.deepEqual(readdirSync(join(ROOT, 'dist')).sort(), ['Just In Case (blank copy).html', 'READ ME FIRST.txt']);
  const storage = readFileSync(join(ROOT, 'src', 'storage.js'), 'utf8');
  assert.match(storage, /export const PAGE_FILE_NAME = 'Open Just In Case\.html';/, 'the name a notebook is saved under (direct save\'s suggested name and the download name)');
  assert.match(storage, /const fileName = PAGE_FILE_NAME;/);
  assert.equal(partsOf(html).vault, 'null', 'the blank copy holds no notebook');
});

test('step 3 item 1: the built page has no layout B and no trial box', () => {
  const { js } = partsOf(html);
  // (Step 6b reads a picked page file through a plain file box; still no open box, no drop and no layout B.)
  for (const s of ['vault.justincase', '.justincase', 'separate', 'trialBox', 'Trial setting', 'showOpenFilePicker', 'getAsFileSystemHandle', 'mode-separate', 'force-download']) {
    assert.ok(!js.includes(s), 'the page still has ' + JSON.stringify(s));
  }
});

test('no jargon on screen: the page text never says encrypt, decrypt or KDF', () => {
  const { js } = partsOf(html);
  const app = readFileSync(join(ROOT, 'src', 'app.js'), 'utf8') + readFileSync(join(ROOT, 'src', 'storage.js'), 'utf8');
  // every quoted string in the UI code
  const strings = app.match(/'(?:[^'\\]|\\.)*'/g) || [];
  for (const s of strings) assert.doesNotMatch(s, /encrypt|decrypt|\bkdf\b|cipher|pbkdf|aes/i, s);
  const core = readFileSync(join(ROOT, 'src', 'core.js'), 'utf8');
  const msgs = core.slice(core.indexOf('export const MESSAGES'), core.indexOf('export class VaultError'));
  assert.doesNotMatch(msgs, /encrypt|decrypt|\bkdf\b|cipher/i);
  assert.ok(js.length > 0);
});
