// Builds dist/ from src/: one self-contained blank page, "Just In Case (blank copy).html" (all
// CSS and JS inline, a strict Content-Security-Policy with hashes of the inline script and
// style), and "READ ME FIRST.txt". No npm dependencies. Run: node tools/build.mjs
// The blank page is named apart from a filled one (step 6b): a notebook is always saved as
// "Open Just In Case.html" (src/storage.js, PAGE_FILE_NAME), so a freshly downloaded blank copy
// can never silently replace a notebook of the same name.
// The modules in src/ are ES modules so the tests can import them; here their
// import lines and "export" keywords are removed and they are joined into one script.

import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import { assemblePage } from '../src/page.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const MODULE_ORDER = ['core.js', 'page.js', 'storage.js', 'notebook.js', 'app.js'];
export const HTML_NAME = 'Just In Case (blank copy).html';
// The name the blank page had before step 6b; removed from dist/ if it is still there.
export const OLD_HTML_NAME = 'Open Just In Case.html';
export const README_NAME = 'READ ME FIRST.txt';

export function stripModule(src, name) {
  let out = src.replace(/^import\s*\{[^}]*\}\s*from\s*'\.\/[a-z]+\.js';[ \t]*$/gm, '');
  out = out.replace(/^export (?=(?:async\s+)?function\b|const\b|class\b|let\b)/gm, '');
  if (/^\s*(import|export)\b/m.test(out)) throw new Error(name + ': an import or export the build cannot strip');
  return out;
}

export function sha256b64(text) {
  return createHash('sha256').update(text, 'utf8').digest('base64');
}

export function makeCsp(js, css) {
  return [
    "default-src 'none'",
    "script-src 'sha256-" + sha256b64(js) + "'",
    "style-src 'sha256-" + sha256b64(css) + "'",
    'img-src blob:',
    "connect-src 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "base-uri 'none'",
    "form-action 'none'"
  ].join('; ');
}

// Step 6f: the first lines of the script. A browser too old for the page keeps the plain paragraph
// in the page's HTML ("This notebook needs a newer web browser...") and nothing else runs; any other
// browser has the paragraph removed here, before anything is drawn. Old syntax only (var), and the
// ids are those of src/page.js.
export const START_CHECK = [
  "var jicOld = document.getElementById('jic-old-browser');",
  'var jicOk = false;',
  'try {',
  '  jicOk = !!(window.crypto && crypto.subtle && typeof crypto.getRandomValues === \'function\' && typeof TextEncoder === \'function\' &&',
  '    typeof Uint32Array === \'function\' && typeof Promise === \'function\' && typeof Blob === \'function\' && window.URL &&',
  '    typeof URL.createObjectURL === \'function\' && typeof Object.hasOwn === \'function\' && \'inert\' in HTMLElement.prototype);',
  '} catch (e) { jicOk = false; }',
  'if (!jicOk) return;',
  'if (jicOld && jicOld.parentNode) jicOld.parentNode.removeChild(jicOld);',
  ''
].join('\n');

export function buildParts(root = ROOT) {
  const mods = MODULE_ORDER.map((m) => '// ---- src/' + m + '\n' + stripModule(readFileSync(join(root, 'src', m), 'utf8'), m));
  const js = "\n(function () {\n'use strict';\n" + START_CHECK + mods.join('\n') + '\n})();\n';
  const css = '\n' + readFileSync(join(root, 'src', 'style.css'), 'utf8');
  if (/<\/script|<!--/i.test(js)) throw new Error('the inline script contains "</script" or "<!--"');
  if (/<\/style/i.test(css)) throw new Error('the inline style contains "</style"');
  new vm.Script(js, { filename: HTML_NAME }); // syntax check
  return { js, css, csp: makeCsp(js, css) };
}

export function buildHtml(root = ROOT) {
  return assemblePage(buildParts(root), null);
}

export function buildReadme(root = ROOT) {
  return readFileSync(join(root, 'src', 'readme.txt'), 'utf8').replace(/\r?\n/g, '\r\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dist = join(ROOT, 'dist');
  mkdirSync(dist, { recursive: true });
  const html = buildHtml();
  rmSync(join(dist, OLD_HTML_NAME), { force: true });
  writeFileSync(join(dist, HTML_NAME), html);
  writeFileSync(join(dist, README_NAME), buildReadme());
  console.log('wrote dist/' + HTML_NAME + ' (' + Buffer.byteLength(html, 'utf8') + ' bytes) and dist/' + README_NAME);
}
