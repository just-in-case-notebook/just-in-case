// Static checks of the public website: build it into a temp folder and look at the files.
// No browser is used here (see the report: a real browser would add rendering, overflow at 320 px,
// focus order and screen reader checks). Node standard library only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, cpSync, readdirSync, existsSync, rmSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanTree } from '../tools/export-public.mjs';
import { SITE_CSP, allowedAddresses, siteProblems, assertSiteClean, assertBlankCopyClean, isLocalReference, buildSite } from '../tools/build-site.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ORG = 'just-in-case-notebook';
const DATE = '2026-12-13';
const PAGES = ['index.html', 'start.html', 'safe.html', 'privacy.html', '404.html'];
const BLANK = join(ROOT, 'dist', 'Just In Case (blank copy).html');
const CSS_TEXT = readFileSync(join(ROOT, 'site', 'style.css'), 'utf8');

const temps = [];
function tempDir() { const d = mkdtempSync(join(tmpdir(), 'jic-site-')); temps.push(d); return d; }
function build(out, extra = []) {
  return execFileSync(process.execPath, [join(ROOT, 'tools', 'build-site.mjs'), '--org', ORG, '--date', DATE, '--out', out, ...extra], { encoding: 'utf8' });
}
const OUT = tempDir();
build(OUT);
test.after(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });

const page = name => readFileSync(join(OUT, name), 'utf8');
const textOf = html => html.replace(/<(script|style)[\s\S]*?<\/\1>/g, '').replace(/<[^>]*>/g, ' ')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
const allFiles = dir => readdirSync(dir).sort();

test('the build writes the five pages, the stylesheet, the download and the checksum file', () => {
  assert.deepEqual(allFiles(OUT), ['404.html', 'SHA256SUMS.txt', 'index.html', 'just-in-case-blank-copy.html', 'privacy.html', 'safe.html', 'start.html', 'style.css']);
});

test('the build refuses a bad organization name or date', () => {
  for (const args of [['--org', 'bad name!', '--date', DATE], ['--org', ORG, '--date', '2026-13-40'], ['--org', ORG, '--date', 'today'], ['--date', DATE]]) {
    assert.throws(() => execFileSync(process.execPath, [join(ROOT, 'tools', 'build-site.mjs'), ...args, '--out', join(tempDir(), 'x')], { stdio: 'pipe' }));
  }
});

for (const name of PAGES) {
  test('page structure: ' + name, () => {
    const h = page(name);
    assert.equal((h.match(/<h1[\s>]/g) || []).length, 1, 'exactly one h1');
    assert.match(h, /^<!DOCTYPE html>\n<html lang="en">/);
    assert.match(h, /<title>[^<]+<\/title>/);
    assert.deepEqual(siteProblems(OUT, ORG, [name]).filter(x => /Content-Security-Policy/.test(x)), [], 'one CSP, exactly as specified (the build\'s own check)');
    assert.ok(h.includes('<meta name="referrer" content="no-referrer">'));
    assert.match(h, /<meta name="viewport" content="width=device-width, initial-scale=1">/);
    // the skip link comes first and its target exists
    const body = h.slice(h.indexOf('<body>'));
    const skip = /^<body>\s*<a class="skip" href="#([^"]+)">Skip to content<\/a>/.exec(body);
    assert.ok(skip, 'a skip link is the first thing in the body');
    assert.ok(h.includes('id="' + skip[1] + '"'), 'the skip link target exists');
    // landmarks, once each
    for (const tag of ['header', 'main', 'footer']) assert.equal((h.match(new RegExp('<' + tag + '[\\s>]', 'g')) || []).length, 1, tag);
    assert.match(h, /<nav aria-label="Main">/);
    assert.ok(h.indexOf('<header') < h.indexOf('<main') && h.indexOf('<main') < h.indexOf('<footer'));
    // headings never skip a level
    let last = 0;
    for (const m of h.matchAll(/<h([1-6])[\s>]/g)) { assert.ok(+m[1] <= last + 1, 'heading level jump in ' + name); last = +m[1]; }
  });
}

test('the menu marks the current page and lists the four pages', () => {
  for (const name of PAGES) {
    const h = page(name);
    for (const p of PAGES.slice(0, 4)) assert.ok(h.includes('<a href="' + p + '"'), name + ' links to ' + p);
    assert.equal((h.match(/aria-current="page"/g) || []).length, name === '404.html' ? 0 : 1);
  }
  assert.match(page('safe.html'), /<a href="safe\.html" aria-current="page">/);
});

test('headings are in sentence case', () => {
  const ok = new Set(['Mac', 'Windows', 'GitHub', 'MIT', 'SHA-256', 'Just', 'In', 'Case']);
  for (const name of PAGES) {
    for (const m of page(name).matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/g)) {
      const words = textOf(m[1]).replace(/^\d+\.\s*/, '').split(' ').slice(1);
      for (const w of words) assert.ok(!/^[A-Z]/.test(w) || ok.has(w.replace(/[^A-Za-z0-9-]/g, '')), name + ': "' + textOf(m[1]) + '" has a capital on "' + w + '"');
    }
  }
});

test('no script, no inline style, no event handler, no form, no image, no embed on any page', () => {
  for (const name of PAGES) {
    const h = page(name);
    assert.doesNotMatch(h, /<script/i, name);
    assert.doesNotMatch(h, /\sstyle\s*=/i, name);
    assert.doesNotMatch(h, /<[^>]*\son[a-z]+\s*=/i, name);
    assert.doesNotMatch(h, /<(form|input|button|iframe|object|embed|img|svg|video|audio|style)[\s>]/i, name);
    assert.doesNotMatch(h, /javascript:/i, name);
    assert.doesNotMatch(h, /target\s*=/i, name + ' opens no new windows');
    const links = [...h.matchAll(/<link\b[^>]*>/g)].map(m => m[0]);
    assert.deepEqual(links, ['<link rel="stylesheet" href="style.css">'], name);
  }
  assert.doesNotMatch(CSS_TEXT, /url\(|@import|@font-face/i, 'the stylesheet loads nothing');
});

test('the build\'s own site check passes on the built site, and it is the one rule (CSP, addresses, loads)', () => {
  assert.deepEqual(siteProblems(OUT, ORG), []);
  assertSiteClean(OUT, ORG);
  assert.ok(SITE_CSP.startsWith("default-src 'none'"));
  for (const name of PAGES) assert.doesNotMatch(page(name), /(?:href|src)="\/\//i, name + ' has a protocol-relative link');
  assert.ok(allowedAddresses(ORG).length === 2);
});

function doctored(edit) {
  const d = tempDir();
  for (const f of [...PAGES, 'style.css']) writeFileSync(join(d, f), readFileSync(join(OUT, f)));
  edit(d);
  return d;
}
const CSP_TAG = '<meta http-equiv="Content-Security-Policy" content="' + SITE_CSP + '">';
const BAD_SITE = [
  ['a missing CSP', 'index.html', (h) => h.replace(CSP_TAG, ''), /index\.html: needs exactly one Content-Security-Policy/],
  ['a doubled CSP', 'start.html', (h) => h.replace(CSP_TAG, CSP_TAG + CSP_TAG), /start\.html: needs exactly one/],
  ['a changed CSP', 'safe.html', (h) => h.replace("default-src 'none'", "default-src *"), /safe\.html: needs exactly one/],
  ['an http address', 'privacy.html', (h) => h.replace('</main>', '<p>http://example.com</p></main>'), /privacy\.html: has an http:\/\//],
  ['an https address off the list', 'index.html', (h) => h.replace('</main>', '<p>https://evil.example/a</p></main>'), /index\.html: an address outside the allowlist: https:\/\/evil\.example\/a/],
  ['a script', 'index.html', (h) => h.replace('</main>', '<script>1</script></main>'), /index\.html: has a <script/],
  ['an iframe', '404.html', (h) => h.replace('</main>', '<iframe></iframe></main>'), /404\.html: has an <iframe/],
  ['another link', 'index.html', (h) => h.replace('</head>', '<link rel="icon" href="x.ico"></head>'), /index\.html: a <link>/],
  ['an off-site src', 'index.html', (h) => h.replace('</main>', '<img src="//evil.example/a.png"></main>'), /index\.html: src points off-site/],
  ['an off-site srcset', 'index.html', (h) => h.replace('</main>', '<img srcset="a.png 1x, data:image/png;base64,AA 2x"></main>'), /index\.html: srcset points off-site/],
  ['a refresh to a protocol-relative address', 'index.html', (h) => h.replace('</head>', '<meta http-equiv="refresh" content="0;url=//evil.example/x"></head>'), /index\.html: has a <meta http-equiv="refresh"/],
  ['a refresh in capitals', 'index.html', (h) => h.replace('</head>', '<META HTTP-EQUIV="REFRESH" CONTENT="0;url=x.html"></head>'), /index\.html: has a <meta http-equiv="refresh"/],
  ['a refresh with an encoded colon', 'start.html', (h) => h.replace('</head>', '<meta http-equiv="refresh" content="0;url=https&#58;//evil.example/x"></head>'), /start\.html: (has a <meta http-equiv="refresh"|an address outside the allowlist: https:\/\/evil\.example)/],
  ['another http-equiv', 'safe.html', (h) => h.replace('</head>', '<meta http-equiv="set-cookie" content="a=b"></head>'), /safe\.html: has a <meta http-equiv> that is not/],
  ['a protocol-relative link', 'index.html', (h) => h.replace('</main>', '<a href="//evil.example/x">x</a></main>'), /index\.html: href points somewhere not allowed: \/\/evil\.example\/x/],
  ['a javascript link', 'index.html', (h) => h.replace('</main>', '<a href="javascript:alert(1)">x</a></main>'), /index\.html: href points somewhere not allowed: javascript:/],
  ['an upper-case https link', 'index.html', (h) => h.replace('</main>', '<a href="HTTPS://Evil.example">x</a></main>'), /index\.html: href points somewhere not allowed: HTTPS:\/\/Evil\.example/],
  ['an encoded javascript link', 'index.html', (h) => h.replace('</main>', '<a href="java&#115;cript:alert(1)">x</a></main>'), /href points somewhere not allowed: javascript:/],
  ['a link with a path', 'index.html', (h) => h.replace('</main>', '<a href="a/b.html">x</a></main>'), /href points somewhere not allowed: a\/b\.html/],
  ['an unquoted formaction', 'index.html', (h) => h.replace('</main>', '<button formaction=//evil.example/x>x</button></main>'), /formaction points somewhere not allowed/],
  ['a mailto link', 'index.html', (h) => h.replace('</main>', '<a href="mailto:a@example.com">x</a></main>'), /href points somewhere not allowed: mailto:/],
  ['a link to ..', 'index.html', (h) => h.replace('</main>', '<a href="..">x</a></main>'), /index\.html: href points somewhere not allowed: \.\./],
  ['a link to ..#readme', 'index.html', (h) => h.replace('</main>', '<a href="..#readme">x</a></main>'), /href points somewhere not allowed: \.\.#readme/],
  ['a link to .', 'index.html', (h) => h.replace('</main>', '<a href=".">x</a></main>'), /href points somewhere not allowed: \./],
  ['a link to a page the site does not have', 'index.html', (h) => h.replace('</main>', '<a href="nosuchpage.html">x</a></main>'), /href points somewhere not allowed: nosuchpage\.html/],
  ['a style element', 'index.html', (h) => h.replace('</head>', '<style>body{}</style></head>'), /index\.html: has a <style element/],
  ['a style attribute', 'start.html', (h) => h.replace('</main>', '<p style="color:red">x</p></main>'), /start\.html: has a style= attribute/],
  ['url( in a page', 'safe.html', (h) => h.replace('</main>', '<p>background: url(x)</p></main>'), /safe\.html: has url\(, @import or @font-face in the page/],
  ['@import in a page', 'safe.html', (h) => h.replace('</main>', '<p>@import</p></main>'), /safe\.html: has url\(, @import/],
  ['@font-face in a page', 'safe.html', (h) => h.replace('</main>', '<p>@font-face</p></main>'), /safe\.html: has url\(, @import/],
  ['a stylesheet url(', 'style.css', (c) => c + '\nbody { background: url(x.png) }\n', /style\.css: loads something/],
  ['a stylesheet import', 'style.css', (c) => c + '\n@import "x.css";\n', /style\.css: loads something/],
  ['a stylesheet font-face', 'style.css', (c) => c + '\n@font-face { font-family: x }\n', /style\.css: loads something/]
];
for (const [what, file, edit, msg] of BAD_SITE) {
  test('the site check refuses ' + what + ', naming the page', () => {
    const d = doctored((dir) => writeFileSync(join(dir, file), edit(readFileSync(join(dir, file), 'utf8'))));
    const bad = siteProblems(d, ORG);
    assert.ok(bad.some(b => msg.test(b)), JSON.stringify(bad));
    assert.throws(() => assertSiteClean(d, ORG), msg);
  });
}

test('the build itself throws on a bad page: a made-up site with a script in a page', () => {
  const r = tempDir();
  cpSync(join(ROOT, 'site'), join(r, 'site'), { recursive: true });
  mkdirSync(join(r, 'dist'));
  cpSync(BLANK, join(r, 'dist', 'Just In Case (blank copy).html'));
  const f = join(r, 'site', 'pages', 'index.html');
  writeFileSync(f, readFileSync(f, 'utf8') + '\n<script src="https://evil.example/a.js"></script>\n');
  assert.throws(() => buildSite({ root: r, org: ORG, date: DATE, out: join(tempDir(), 'o') }), /index\.html: has a <script/);
});

test('a public build removes every claim wrapper, and throws if the text data-step is still in a page after stripping', () => {
  const r = tempDir();
  cpSync(join(ROOT, 'site'), join(r, 'site'), { recursive: true });
  mkdirSync(join(r, 'dist'));
  cpSync(BLANK, join(r, 'dist', 'Just In Case (blank copy).html'));
  const f = join(r, 'site', 'pages', 'start.html');
  const src = readFileSync(f, 'utf8');
  writeFileSync(f, src + '\n<p><span data-step="6e">A plain wrapper.</span></p>\n');
  const o1 = join(tempDir(), 'o');
  buildSite({ root: r, org: ORG, date: DATE, out: o1, stripClaims: true });
  assert.doesNotMatch(readFileSync(join(o1, 'start.html'), 'utf8'), /data-step/);
  assert.match(readFileSync(join(o1, 'start.html'), 'utf8'), /A plain wrapper\./);
  writeFileSync(f, src + '\n<p><span class="c" data-step="6e">Another shape.</span></p>\n');
  assert.throws(() => buildSite({ root: r, org: ORG, date: DATE, out: join(tempDir(), 'o2'), stripClaims: true }), /start\.html.*data-step/);
  buildSite({ root: r, org: ORG, date: DATE, out: join(tempDir(), 'o3') }); // a build that keeps the wrappers is not asked
});

test('every relative link, stylesheet and download resolves to a built file, and every #fragment to an id', () => {
  const ids = {};
  for (const name of PAGES) ids[name] = new Set([...page(name).matchAll(/\sid="([^"]+)"/g)].map(m => m[1]));
  let count = 0;
  for (const name of PAGES) {
    for (const m of page(name).matchAll(/\s(?:href|src)="([^"]*)"/g)) {
      const u = m[1];
      if (/^https:/.test(u)) continue;
      count++;
      assert.doesNotMatch(u, /^[a-z]+:/i, name + ': only relative and https links: ' + u);
      assert.ok(!u.startsWith('/'), name + ': link must be relative: ' + u);
      const [file, frag] = u.split('#');
      const target = file === '' ? name : file;
      assert.ok(existsSync(join(OUT, target)), name + ' links to a missing file: ' + u);
      if (frag !== undefined) { assert.ok(ids[target], name + ': a fragment into a non-page: ' + u); assert.ok(ids[target].has(frag), name + ': missing id ' + frag + ' in ' + target); }
    }
  }
  assert.ok(count > 30);
});

test('link text makes sense out of context', () => {
  const bad = /^(here|click here|this|link|read more|more|this page|this link)$/i;
  for (const name of PAGES) {
    const seen = new Map();
    for (const m of page(name).matchAll(/<a\b([^>]*)href="([^"]*)"([^>]*)>([\s\S]*?)<\/a>/g)) {
      const t = textOf(m[4]);
      assert.ok(t.length >= 4, name + ': empty or tiny link text for ' + m[2]);
      assert.doesNotMatch(t, bad, name);
      if (seen.has(t)) assert.equal(seen.get(t), m[2], name + ': the link text "' + t + '" goes to two places');
      seen.set(t, m[2]);
    }
  }
});

test('the download is the blank notebook, byte for byte, with the right fingerprint and size on the page', () => {
  const dist = readFileSync(BLANK);
  const served = readFileSync(join(OUT, 'just-in-case-blank-copy.html'));
  assert.ok(dist.equals(served), 'bytes equal dist/Just In Case (blank copy).html');
  const sha = createHash('sha256').update(dist).digest('hex');
  const index = page('index.html');
  assert.ok(index.includes('<a class="button" href="just-in-case-blank-copy.html" download="Just In Case (blank copy).html">'));
  assert.ok(index.includes('<code class="hash">' + sha + '</code>'), 'fingerprint on the home page');
  assert.ok(index.includes(dist.length.toLocaleString('en-US') + ' bytes'), 'exact size on the home page');
  assert.ok(index.includes('(' + Math.round(dist.length / 1000) + ' KB)'));
  assert.ok(index.includes('December 13, 2026'), 'the date comes from --date');
  assert.equal(readFileSync(join(OUT, 'SHA256SUMS.txt'), 'utf8'), sha + '  just-in-case-blank-copy.html\n');
  assert.equal(createHash('sha256').update(served).digest('hex'), sha);
  assert.equal(statSync(join(OUT, 'just-in-case-blank-copy.html')).size, dist.length);
});

test('two builds give identical bytes, and only --date changes the dates', () => {
  const a = tempDir(), b = tempDir(), c = tempDir();
  build(a); build(b);
  assert.deepEqual(allFiles(a), allFiles(b));
  for (const f of allFiles(a)) assert.ok(readFileSync(join(a, f)).equals(readFileSync(join(b, f))), f + ' differs between two builds');
  execFileSync(process.execPath, [join(ROOT, 'tools', 'build-site.mjs'), '--org', ORG, '--date', '2027-01-02', '--out', c]);
  assert.ok(readFileSync(join(c, 'index.html'), 'utf8').includes('January 2, 2027'));
  assert.ok(!readFileSync(join(c, 'index.html'), 'utf8').includes('December 13, 2026'));
});

test('a public build removes the claim wrappers and keeps the words', () => {
  const d = tempDir();
  build(d, ['--strip-claims']);
  for (const name of PAGES) assert.doesNotMatch(readFileSync(join(d, name), 'utf8'), /data-step/, name);
  assert.equal(textOf(readFileSync(join(d, 'safe.html'), 'utf8')), textOf(page('safe.html')));
});

// ---- colours ----------------------------------------------------------------------------------
function rootVars(css) {
  const m = /:root\s*\{([^}]*)\}/.exec(css);
  const v = {};
  for (const d of m[1].matchAll(/--([a-z-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)) v[d[1]] = d[2];
  return v;
}
const lum = hex => {
  const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(x => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('contrast: every text colour on every background it sits on is at least 4.5 to 1 (3 to 1 for the focus ring)', () => {
  const v = rootVars(CSS_TEXT);
  const text = ['ink', 'muted', 'accent'];
  const backs = ['bg', 'surface', 'accent-soft', 'warm', 'white'];
  for (const t of text) for (const b of backs) assert.ok(ratio(v[t], v[b]) >= 4.5, t + ' on ' + b + ' = ' + ratio(v[t], v[b]).toFixed(2));
  // white text on the accent (buttons, the skip link, the step numbers)
  assert.ok(ratio(v.white, v.accent) >= 4.5, 'white on accent = ' + ratio(v.white, v.accent).toFixed(2));
  // the current-page marker and the focus ring are not text: 3 to 1 against what they sit on
  for (const b of ['bg', 'surface', 'accent-soft', 'warm']) assert.ok(ratio(v.focus, v[b]) >= 3, 'focus ring on ' + b + ' = ' + ratio(v.focus, v[b]).toFixed(2));
  // every colour the stylesheet uses for text is one of the checked ones
  const fg = new Set(), bgs = new Set();
  for (const m of CSS_TEXT.matchAll(/(^|[;{\s])color\s*:\s*([^;}]+)[;}]/g)) fg.add(m[2].trim());
  for (const m of CSS_TEXT.matchAll(/background(?:-color)?\s*:\s*([^;}]+)[;}]/g)) bgs.add(m[1].trim());
  const okText = new Set(['var(--ink)', 'var(--muted)', 'var(--accent)', 'var(--white)', '#000000', 'Canvas', 'ButtonText', 'CanvasText']);
  for (const c of fg) assert.ok(okText.has(c) || c === 'inherit', 'a text colour that is not checked: ' + c);
  const okBack = new Set(['var(--bg)', 'var(--surface)', 'var(--accent-soft)', 'var(--warm)', 'var(--accent)', 'var(--white)', 'transparent', '#ffffff', 'CanvasText', 'Canvas']);
  for (const c of bgs) assert.ok(okBack.has(c), 'a background that is not checked: ' + c);
  // the headings: green on the page background is large text, and passes the stricter 4.5 anyway
  assert.ok(ratio(v.accent, v.bg) >= 4.5);
});

test('the stylesheet: 18px or larger text, 44px targets, focus ring, reduced motion, forced colours, print, narrow screens', () => {
  assert.match(CSS_TEXT, /html\s*\{\s*font-size:\s*20px;/);
  assert.match(CSS_TEXT, /@media \(max-width: 480px\)\s*\{\s*html\s*\{\s*font-size:\s*18px;/);
  for (const m of CSS_TEXT.matchAll(/font-size:\s*([\d.]+)(rem|px|pt)/g)) {
    if (m[2] === 'rem') assert.ok(+m[1] >= 1, 'font-size below 1rem: ' + m[0]);
    if (m[2] === 'px') assert.ok(+m[1] >= 18, 'font-size below 18px: ' + m[0]);
  }
  assert.match(CSS_TEXT, /:focus-visible\s*\{[^}]*outline:\s*4px solid/);
  const noRing = [...CSS_TEXT.matchAll(/([^{}]+)\{[^{}]*outline:\s*(?:none|0)\b[^{}]*\}/g)].map(m => m[1].trim());
  assert.deepEqual(noRing, ['main:focus'], 'only the skip link target (not a control) loses its ring');
  assert.match(CSS_TEXT, /\.button\s*\{[^}]*min-height:\s*3rem/);
  assert.match(CSS_TEXT, /\.nav a\s*\{[^}]*min-height:\s*44px/);
  assert.match(CSS_TEXT, /\.skip\s*\{[^}]*min-height:\s*44px/);
  assert.match(CSS_TEXT, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(CSS_TEXT, /@media \(forced-colors: active\)/);
  assert.match(CSS_TEXT, /@media print/);
  assert.match(CSS_TEXT, /\.skip:focus\s*\{\s*top:/);
  assert.match(CSS_TEXT, /overflow-wrap:\s*anywhere/);
  assert.doesNotMatch(CSS_TEXT, /[^-]width:\s*\d{3,}px/, 'no fixed width that could force sideways scrolling at 320px');
  assert.doesNotMatch(CSS_TEXT, /min-width:\s*(\d{3,}px|[2-9]\d+rem)/);
  assert.match(CSS_TEXT, /\.page\s*\{[^}]*max-width:/);
});

// ---- what the pages must say ------------------------------------------------------------------
test('the home page: two-sentence summary, who it is for, five steps, the download, and three honest boxes', () => {
  const h = page('index.html');
  const lead = /<p class="lead">([\s\S]*?)<\/p>/.exec(h)[1];
  assert.equal(textOf(lead).split(/(?<=\.)\s+/).length, 2, 'the opening is two sentences');
  assert.match(h, /<h2 id="who">Who it is for<\/h2>/);
  for (const w of ['caregiver', 'heir', 'executor']) assert.ok(h.includes(w), w);
  const steps = /<ol class="steps">([\s\S]*?)<\/ol>/.exec(h)[1];
  assert.equal((steps.match(/<li>/g) || []).length, 5);
  for (const w of ['Download the blank copy', 'flash drive', 'recovery key', 'few questions', 'executor where the drive and the key are']) assert.ok(steps.includes(w), w);
  for (const t of ['Free and open', 'Nothing leaves your computer', 'What it is not']) assert.match(h, new RegExp('<h3 id="[a-z-]+">' + t + '</h3>'));
  assert.ok(h.includes('href="https://github.com/' + ORG + '/just-in-case"'));
  const t = textOf(h);
  for (const w of ['MIT licence', 'one file', 'never connects to anything', 'only the place where the blank copy is fetched', 'not legal advice', 'United States',
    'No professional security firm has audited it', 'automated reviewers', 'no warranty']) assert.ok(new RegExp(w, 'i').test(t), 'home page says: ' + w);
});

test('getting started covers every topic the brief lists', () => {
  const t = textOf(page('start.html'));
  for (const w of ['flash drive', 'Double-click', 'four or more words', 'recovery key', 'Keep the paper apart from the flash drive', 'opening questions', 'Fill it in',
    'Firefox, Safari', 'Chrome and Edge', 'straight into it', 'Downloads', 'second flash drive', 'I already have a notebook', 'Brave version 102', 'Firefox version 112', 'Safari version 15.5',
    'Mac or a Windows PC', 'not meant for phones']) assert.ok(t.includes(w), 'start page says: ' + w);
});

test('keeping it safe covers every limit, the paper copy, the fingerprint check and how to report', () => {
  const h = page('safe.html');
  const t = textOf(h);
  for (const w of ['already infected', 'look-alike', 'Old copies after a password change', 'remember the password', 'Cloud spell check', 'full key', 'Memory that is not wiped',
    'The browser itself', 'guessable', 'Losing both secrets', 'inner lock', 'only as safe as the password', 'Shared printers', 'Save as PDF', 'unlocked file', 'Reprint and shred',
    'in the same place as the flash drive', 'shasum -a 256', 'certutil -hashfile', 'SHA256', 'does not catch a site that someone has taken over', 'Security tab', 'private advisory',
    'with the will', 'safe or with your lawyer']) assert.ok(t.includes(w), 'safe page says: ' + w);
  assert.ok(h.includes('href="https://github.com/' + ORG + '/just-in-case/security"'));
});

test('privacy and 404', () => {
  const t = textOf(page('privacy.html'));
  for (const w of ['no cookies', 'no scripts', 'GitHub Pages', 'IP address', 'sends nothing anywhere']) assert.ok(new RegExp(w, 'i').test(t), w);
  assert.ok(page('privacy.html').includes('https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement'));
  const h = page('404.html');
  assert.ok(h.includes('<a href="index.html">'));
  assert.match(textOf(h), /Page not found/);
});

test('no person is named anywhere on the site, and nothing the public export forbids is in it', () => {
  const d = tempDir();
  build(d, ['--strip-claims']);
  const { hits } = scanTree(d);
  assert.deepEqual(hits.filter(h => h.file !== 'just-in-case-blank-copy.html'), []);
});

// ---- the claims list --------------------------------------------------------------------------
const CLAIMS = join(ROOT, 'site', 'CLAIMS.md');
test('CLAIMS.md lists exactly the sentences that depend on unmerged features, and each is on its page', { skip: !existsSync(CLAIMS) && 'CLAIMS.md is not part of the public export' }, () => {
  // The list may be empty (it is, since steps 6d, 6e and 6f were merged and their sentences released).
  const lines = readFileSync(CLAIMS, 'utf8').split('\n').filter(l => l.startsWith('- '));
  const listed = new Set();
  for (const l of lines) {
    const m = /^- (\S+\.html) — (.+) — depends on step (6[a-f]|\d+[a-z]?)$/.exec(l);
    assert.ok(m, 'bad CLAIMS line: ' + l);
    assert.ok(PAGES.includes(m[1]), 'unknown page ' + m[1]);
    assert.ok(textOf(page(m[1])).includes(m[2]), m[1] + ' does not contain: ' + m[2]);
    listed.add(m[1] + '|' + m[2] + '|' + m[3]);
  }
  assert.equal(listed.size, lines.length, 'no line twice');
  const wrapped = new Set();
  for (const name of PAGES) {
    for (const m of page(name).matchAll(/<span data-step="([^"]*)">([\s\S]*?)<\/span>/g)) wrapped.add(name + '|' + textOf(m[2]) + '|' + m[1]);
  }
  assert.deepEqual([...wrapped].sort(), [...listed].sort(), 'CLAIMS.md and the marked sentences differ');
});

test('round 2 C: a claim wrapper whose attribute name is in capitals is stripped, and one in any other shape stops the public build', () => {
  const r = tempDir();
  cpSync(join(ROOT, 'site'), join(r, 'site'), { recursive: true });
  mkdirSync(join(r, 'dist'));
  cpSync(BLANK, join(r, 'dist', 'Just In Case (blank copy).html'));
  const f = join(r, 'site', 'pages', 'start.html');
  const src = readFileSync(f, 'utf8');
  writeFileSync(f, src + '\n<p><span DATA-STEP="6e">Capital letters.</span></p>\n');
  const o = join(tempDir(), 'o');
  buildSite({ root: r, org: ORG, date: DATE, out: o, stripClaims: true });
  assert.doesNotMatch(readFileSync(join(o, 'start.html'), 'utf8'), /data-step/i);
  assert.match(readFileSync(join(o, 'start.html'), 'utf8'), /Capital letters\./);
  writeFileSync(f, src + '\n<p><span class="c" DATA-Step="6e">Other shape.</span></p>\n');
  assert.throws(() => buildSite({ root: r, org: ORG, date: DATE, out: join(tempDir(), 'o2'), stripClaims: true }), /start\.html.*data-step/);
});

test('round 2 B: the real site passes the target allowlist (every link is local or an allowed https address)', () => {
  assert.deepEqual(siteProblems(OUT, ORG).filter(x => /points somewhere not allowed|refresh|http-equiv/.test(x)), []);
});

test('round 3 item 1: a local reference is a #fragment or exactly a file the site writes, with an optional #fragment', () => {
  for (const ok of ['#top', '#', 'index.html', 'safe.html#keeping', 'style.css', 'just-in-case-blank-copy.html', '404.html']) assert.equal(isLocalReference(ok), true, ok);
  for (const bad of ['..', '..#x', '.', '', 'nosuchpage.html', 'index.html#a b', 'a/b.html', 'INDEX.HTML', 'index.html#x#y', '../index.html']) assert.equal(isLocalReference(bad), false, bad);
  assert.deepEqual(siteProblems(OUT, ORG), []);
});

function siteRoot() {
  const r = tempDir();
  cpSync(join(ROOT, 'site'), join(r, 'site'), { recursive: true });
  mkdirSync(join(r, 'dist'));
  return r;
}
test('round 3 item 5: the served notebook file must be byte for byte the blank copy and hold no claim wrapper and no web address; the real one passes', () => {
  // the real one passes (built in OUT), and the check is the build's own
  assertBlankCopyClean(OUT, readFileSync(BLANK));
  for (const [what, extra, msg] of [
    ['a claim wrapper', '<span data-step="6e">x</span>', /claim wrapper/],
    ['a claim wrapper in capitals', '<span DATA-STEP="6e">x</span>', /claim wrapper/],
    ['a script from the web', '<script src="https://cdn.example/lib.js"></script>', /web address/],
    ['an http address', '<a href="http://example.com">x</a>', /web address/],
    ['a script from an address without its scheme', '<script src="//cdn.example/lib.js"></script>', /web address without its scheme/],
    ['a link to an address without its scheme', "<a href='//cdn.example/a'>docs</a>", /web address without its scheme/]
  ]) {
    const r = siteRoot();
    writeFileSync(join(r, 'dist', 'Just In Case (blank copy).html'), readFileSync(BLANK, 'utf8') + '\n' + extra + '\n');
    assert.throws(() => buildSite({ root: r, org: ORG, date: DATE, out: join(tempDir(), 'o') }), (e) => msg.test(e.message) && e.message.includes('just-in-case-blank-copy.html'), what);
  }
  // not byte for byte
  const d = tempDir();
  writeFileSync(join(d, 'just-in-case-blank-copy.html'), 'other');
  assert.throws(() => assertBlankCopyClean(d, Buffer.from('blank')), /not byte for byte/);
});
