// Builds the public website from site/ into a folder. Plain HTML and CSS: no script, no web font,
// no image, nothing from elsewhere. Deterministic: the same inputs give the same bytes (the date
// comes from --date, never from the clock).
//   node tools/build-site.mjs --org <github-org> --date <YYYY-MM-DD> --out <dir>
// It also copies the blank notebook from dist/ under a URL-safe name, with its SHA-256 and size
// written into the pages and into SHA256SUMS.txt. No npm dependencies.

import { readFileSync, writeFileSync, mkdirSync, lstatSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve, sep } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = join(HERE, '..');
export const BLANK_NAME = 'Just In Case (blank copy).html';
export const BLANK_SITE_NAME = 'just-in-case-blank-copy.html';
// Pages in navigation order; "nav: null" means a page that is not in the menu.
export const PAGES = [
  { file: 'index.html', nav: 'Home' },
  { file: 'start.html', nav: 'Getting started' },
  { file: 'safe.html', nav: 'Keeping it safe' },
  { file: 'privacy.html', nav: 'Privacy' },
  { file: '404.html', nav: null }
];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// The Content-Security-Policy every written page carries, exactly.
export const SITE_CSP = "default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'";
// The only https:// addresses a written page or the stylesheet may hold (the one rule; the build
// and tests/site.test.mjs both use it).
export function allowedAddresses(org) {
  return [
    new RegExp('^https://github\\.com/' + org.replace(/[^A-Za-z0-9-]/g, '') + '/just-in-case(/security)?$'),
    /^https:\/\/docs\.github\.com\/en\/site-policy\/privacy-policies\/github-general-privacy-statement$/
  ];
}

// A path read from a root must not run through a symbolic link: lstat every prefix of it.
export function assertPlain(root, rel) {
  let p = root;
  for (const seg of rel.split('/')) {
    p = join(p, seg);
    if (lstatSync(p).isSymbolicLink()) throw new Error('a symbolic link is not allowed: ' + p.slice(root.length + 1).split(sep).join('/'));
  }
}

// What a browser makes of a text: character references decoded (numeric, decimal and hex, with or
// without the closing semicolon as HTML allows; and the named ones below), and, with stripTags,
// every tag removed entirely (newlines inside it too) so a word a tag splits is joined. Returns the
// new text and, for each of its characters, the offset in the original it came from (so a hit can
// be given its true line). The one copy of this rule: the site check and the export scan use it.
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', commat: '@', period: '.' };
export function transformHtml(raw, { stripTags = false } = {}) {
  const parts = [];
  const map = [];
  const ref = /&(?:#([0-9]+);?|#[xX]([0-9a-fA-F]+);?|([A-Za-z]+);)/y;
  const tag = /<[A-Za-z\/!?][^>]*>/y;
  const push = (str, at) => { parts.push(str); for (let i = 0; i < str.length; i++) map.push(at); };
  let plain = 0;
  let p = 0;
  while (p < raw.length) {
    const c = raw[p];
    if (c === '<' && stripTags) {
      tag.lastIndex = p;
      const m = tag.exec(raw);
      if (m) { p += m[0].length; continue; }
    }
    if (c === '&') {
      ref.lastIndex = p;
      const m = ref.exec(raw);
      if (m) {
        let out = null;
        if (m[3]) out = Object.prototype.hasOwnProperty.call(NAMED, m[3]) ? NAMED[m[3]] : null;
        else {
          const n = m[1] ? parseInt(m[1], 10) : parseInt(m[2], 16);
          if (n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff)) out = String.fromCodePoint(n);
        }
        if (out !== null) { push(out, p); p += m[0].length; continue; }
      }
    }
    push(c, p);
    p++;
  }
  return { text: parts.join(''), map };
}

// A page may point only at: an allowed https address, or a local reference (#name, or a file of
// the site itself with an optional #name).
// A local reference is "#name", or exactly one of the files the build writes, with an optional "#name".
// Not ".", not "..", not any other name.
const FRAGMENT = /^#[A-Za-z0-9_-]*$/;
export function siteFileNames() { return [...PAGES.map(p => p.file), 'style.css', BLANK_SITE_NAME]; }
export function isLocalReference(v) {
  if (FRAGMENT.test(v)) return true;
  const i = v.indexOf('#');
  const name = i < 0 ? v : v.slice(0, i);
  const frag = i < 0 ? '' : v.slice(i);
  return siteFileNames().includes(name) && (frag === '' || FRAGMENT.test(frag));
}
const URL_ATTRS = 'href|src|srcset|action|formaction|poster|data|ping|cite|manifest|background|xlink:href';

// The checks on what was written: one list of problems, each naming the page. Throws in the build.
// Every page: one exact CSP, no http://, https:// only from the allowlist, no <script>, <iframe>,
// no <link> but the local stylesheet, no src or srcset pointing off-site. The stylesheet loads nothing.
export function siteProblems(dir, org, files = PAGES.map(p => p.file)) {
  const bad = [];
  const ok = allowedAddresses(org);
  const addresses = (name, t) => {
    if (/http:\/\//i.test(t)) bad.push(name + ': has an http:// address');
    for (const m of t.matchAll(/https:\/\/[^\s"'<>)]+/g)) if (!ok.some(a => a.test(m[0]))) bad.push(name + ': an address outside the allowlist: ' + m[0]);
  };
  const allowedTarget = (v) => ok.some(a => a.test(v)) || isLocalReference(v);
  for (const name of files) {
    // after character references are decoded: what the browser reads
    const h = transformHtml(readFileSync(join(dir, name), 'utf8')).text;
    const csps = h.match(/<meta\b[^>]*http-equiv\s*=\s*["']?content-security-policy[^>]*>/ig) || [];
    if (csps.length !== 1 || csps[0] !== '<meta http-equiv="Content-Security-Policy" content="' + SITE_CSP + '">') bad.push(name + ': needs exactly one Content-Security-Policy meta with the specified value');
    for (const m of h.matchAll(/<meta\b[^>]*\bhttp-equiv\b[^>]*>/gi)) {
      if (/http-equiv\s*=\s*["']?\s*refresh/i.test(m[0])) bad.push(name + ': has a <meta http-equiv="refresh": ' + m[0]);
      else if (!/http-equiv\s*=\s*["']?content-security-policy/i.test(m[0])) bad.push(name + ': has a <meta http-equiv> that is not the Content-Security-Policy: ' + m[0]);
    }
    addresses(name, h);
    if (/<script/i.test(h)) bad.push(name + ': has a <script');
    if (/<iframe/i.test(h)) bad.push(name + ': has an <iframe');
    // a page carries no style of its own: the one stylesheet is the only style
    if (/<style\b/i.test(h)) bad.push(name + ': has a <style element');
    if (/<[A-Za-z][^>]*\sstyle\s*=/i.test(h)) bad.push(name + ': has a style= attribute');
    if (/url\(|@import|@font-face/i.test(h)) bad.push(name + ': has url(, @import or @font-face in the page');
    for (const m of h.matchAll(/<link\b[^>]*>/gi)) if (m[0] !== '<link rel="stylesheet" href="style.css">') bad.push(name + ': a <link> that is not the local stylesheet: ' + m[0]);
    for (const m of h.matchAll(/\s(src|srcset)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
      const v = (m[2] ?? m[3] ?? m[4]).trim();
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(v) || /(?:^|,)\s*(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(v)) bad.push(name + ': ' + m[1] + ' points off-site: ' + v);
    }
    // every place a tag can point: an allowlist of targets
    for (const t of h.matchAll(/<[A-Za-z][^>]*>/g)) {
      for (const a of t[0].matchAll(new RegExp('[\\s/"\']((?:' + URL_ATTRS + '))\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'gi'))) {
        const v = (a[2] ?? a[3] ?? a[4]).trim();
        const values = a[1].toLowerCase() === 'srcset' ? v.split(',').map(x => x.trim().split(/\s+/)[0]) : [v];
        for (const x of values) if (!allowedTarget(x)) bad.push(name + ': ' + a[1].toLowerCase() + ' points somewhere not allowed: ' + x);
      }
    }
  }
  const css = readFileSync(join(dir, 'style.css'), 'utf8');
  if (/url\(|@import|@font-face/i.test(css)) bad.push('style.css: loads something (url(, @import or @font-face)');
  addresses('style.css', css);
  return bad;
}
// The notebook file as the site serves it, checked after it is written: byte for byte the blank copy
// the build read, no claim wrapper, and no web address in it at all. (It has its own CSP; it is not
// held to the pages'.)
export function assertBlankCopyClean(outDir, blank) {
  const f = join(outDir, BLANK_SITE_NAME);
  const got = readFileSync(f);
  if (!got.equals(blank)) throw new Error(BLANK_SITE_NAME + ': the served notebook file is not byte for byte the blank copy that was read');
  const t = got.toString('utf8');
  if (/data-step/i.test(t)) throw new Error(BLANK_SITE_NAME + ': the served notebook file holds a claim wrapper (data-step)');
  const m = /https?:\/\/[^\s"'<>)]*/i.exec(t);
  if (m) throw new Error(BLANK_SITE_NAME + ': the served notebook file holds a web address: ' + m[0]);
  // An address without its scheme (//host/...) in an attribute that loads or links is a web address too.
  const rel = new RegExp('<[^>]*[\\s/"\'](?:' + URL_ATTRS + ')\\s*=\\s*["\']?\\s*//[^\\s"\'<>]*', 'i').exec(t);
  if (rel) throw new Error(BLANK_SITE_NAME + ': the served notebook file holds a web address without its scheme: ' + rel[0].slice(-80));
}
export function assertSiteClean(dir, org, files) {
  const bad = siteProblems(dir, org, files);
  if (bad.length) throw new Error('the built site is not clean:\n' + bad.join('\n'));
}

export function checkOrg(org) {
  if (typeof org !== 'string' || !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(org)) {
    throw new Error('--org must be a GitHub organization name (letters, digits and single hyphens)');
  }
  return org;
}

export function longDate(date) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || '');
  if (!m) throw new Error('--date must look like 2026-12-13');
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) throw new Error('--date is not a real date');
  return MONTHS[+m[2] - 1] + ' ' + (+m[3]) + ', ' + m[1];
}

function escapeAttr(s) { return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); }
function escapeText(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;'); }

function fill(text, values, where) {
  return text.replace(/\{\{([A-Z_0-9]+)\}\}/g, (all, key) => {
    if (!Object.prototype.hasOwnProperty.call(values, key)) throw new Error(where + ': unknown placeholder ' + all);
    return values[key];
  });
}

// A page source: "title: ..." and "description: ..." lines, a blank line, then the main content.
export function readPageSource(text, name) {
  const i = text.indexOf('\n\n');
  if (i < 0) throw new Error(name + ': no blank line after the header lines');
  const head = {};
  for (const line of text.slice(0, i).split('\n')) {
    const m = /^(title|description):\s*(.+)$/.exec(line);
    if (!m) throw new Error(name + ': bad header line: ' + line);
    head[m[1]] = m[2];
  }
  if (!head.title || !head.description) throw new Error(name + ': needs a title and a description');
  return { title: head.title, description: head.description, content: text.slice(i + 2).replace(/\s+$/, '') };
}

// The lead's pre-publication check marks sentences that depend on unmerged features with
// <span data-step="6e">...</span>. A public build (stripClaims) removes the wrapper and keeps the words.
export function stripClaimSpans(html) {
  return html.replace(/<span data-step="[^"]*">([\s\S]*?)<\/span>/gi, '$1');
}

export function buildSite({ root = DEFAULT_ROOT, org, date, out, stripClaims = false }) {
  checkOrg(org);
  const dateLong = longDate(date);
  if (!out) throw new Error('--out is required');
  const outDir = resolve(out);
  const siteDir = join(root, 'site');
  for (const rel of ['dist/' + BLANK_NAME, 'site/template.html', 'site/style.css', ...PAGES.map(p => 'site/pages/' + p.file)]) assertPlain(root, rel);
  const blank = readFileSync(join(root, 'dist', BLANK_NAME));
  const sha = createHash('sha256').update(blank).digest('hex');
  const repoUrl = 'https://github.com/' + org + '/just-in-case';
  const values = {
    ORG: org, DATE: date, DATE_LONG: dateLong, REPO_URL: repoUrl, SHA256: sha,
    SIZE_BYTES: blank.length.toLocaleString('en-US'), SIZE_KB: String(Math.round(blank.length / 1000))
  };
  const template = readFileSync(join(siteDir, 'template.html'), 'utf8');
  mkdirSync(outDir, { recursive: true });
  const written = [];
  for (const p of PAGES) {
    const src = readPageSource(readFileSync(join(siteDir, 'pages', p.file), 'utf8'), p.file);
    const nav = PAGES.filter(q => q.nav).map(q =>
      '<li><a href="' + q.file + '"' + (q.file === p.file ? ' aria-current="page"' : '') + '>' + q.nav + '</a></li>').join('\n');
    const content = fill(src.content, values, p.file);
    let html = fill(template, Object.assign({}, values, {
      TITLE: escapeText(src.title), DESCRIPTION: escapeAttr(src.description), NAV: nav, CONTENT: content
    }), 'template for ' + p.file);
    if (stripClaims) {
      html = stripClaimSpans(html);
      if (/data-step/i.test(html)) throw new Error(p.file + ': a claim wrapper is still in the page after stripping (data-step)');
    }
    writeFileSync(join(outDir, p.file), html + '\n');
    written.push(p.file);
  }
  writeFileSync(join(outDir, 'style.css'), readFileSync(join(siteDir, 'style.css')));
  writeFileSync(join(outDir, BLANK_SITE_NAME), blank);
  writeFileSync(join(outDir, 'SHA256SUMS.txt'), sha + '  ' + BLANK_SITE_NAME + '\n');
  written.push('style.css', BLANK_SITE_NAME, 'SHA256SUMS.txt');
  assertSiteClean(outDir, org);
  assertBlankCopyClean(outDir, blank);
  return { files: written, sha256: sha, size: blank.length, outDir };
}

export function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new Error('unexpected argument: ' + a);
    const key = a.slice(2);
    if (key === 'report-only' || key === 'strip-claims' || key === 'allow-uncommitted') { args[key] = true; continue; }
    if (i + 1 >= argv.length) throw new Error(a + ' needs a value');
    args[key] = argv[++i];
  }
  return args;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const r = buildSite({ org: args.org, date: args.date, out: args.out, stripClaims: !!args['strip-claims'] });
    console.log('Built ' + r.files.length + ' files into ' + r.outDir + ' (blank copy ' + r.size + ' bytes, sha256 ' + r.sha256 + ')');
  } catch (e) {
    console.error('build-site: ' + e.message);
    process.exit(1);
  }
}
