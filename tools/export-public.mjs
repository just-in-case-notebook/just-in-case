// Writes the public copy of this project: a plain folder with no git history, which becomes the
// public repository.
//   node tools/export-public.mjs --org <github-org> --date <YYYY-MM-DD> --out <dir>
//        [--compare <folder of the copy published before>] [--report-only] [--allow-uncommitted]
//
// What goes out is decided in one way only: the allowlist below (which folders and files may
// travel) applied to Git's own list of tracked files (`git ls-files`). A file Git does not track is
// never in the list, so it is never copied; the folder is not walked. The source folder must be in
// a git work tree, and the command line refuses when a tracked file differs from its commit
// (unless --allow-uncommitted, for a trial run).
//
// The word scan that runs on the copy is a second check, and a modest one: it catches a private
// word (a name, an address, a server path) left in by accident. It does not, and cannot, stop text
// that someone disguised on purpose. So before anything is published a person reads the lists of
// new and changed files that --compare prints against the copy published last time.
//
// --report-only writes the copy even when the scan has hits, and prints them. The out folder must
// not exist yet, or be empty. No npm dependencies.

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, readdirSync, lstatSync, existsSync, copyFileSync, mkdtempSync, rmSync, rmdirSync, renameSync, chmodSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve, relative, sep } from 'node:path';
import { buildSite, checkOrg, longDate, parseArgs, assertPlain, transformHtml, BLANK_NAME, DEFAULT_ROOT } from './build-site.mjs';

// ---- The allowlist -------------------------------------------------------------------------
// Whole folders copied with everything in them (a symlink inside stops the export).
export const COPY_DIRS = ['src', 'tools', 'tests', 'site', 'public'];
// Files inside those folders that stay home.
export const LEFT_OUT = ['site/CLAIMS.md'];
export const COPY_FILES = ['package.json'];
// dist/: only the two built files.
export const DIST_FILES = [BLANK_NAME, 'READ ME FIRST.txt'];
// [from, to]: design notes that are meant to be public.
export const DESIGN_FILES = [
  ['docs/crypto-design.md', 'design/crypto-design.md'],
  ['docs/executor-checklist.md', 'design/executor-checklist.md'],
  ['docs/walkthrough-quiz.md', 'design/walkthrough-quiz.md']
];
// The repository's own front pages, from public/ (the {{ORG}} placeholder is filled in).
export const FRONT_FILES = ['README.md', 'LICENSE', 'SECURITY.md'];
// Belt and braces: whatever happens above, none of these may be in the result, at any depth
// (each is a run of path segments found starting at any segment).
export const NEVER = ['builds', '.git', '.worktrees', 'AGENTS.md', 'docs/decisions', 'docs/trial-screens', 'docs/trial-findings.md',
  'docs/format-v2-design.md'];
export const NEVER_PREFIX = ['docs/product-page-'];

// ---- The scan ------------------------------------------------------------------------------
// The words are written in pieces so this file does not trip its own scan.
const j = (...p) => p.join('');
export const FORBIDDEN = [
  { name: 'claude-site', re: new RegExp(j('claude', '\\.ai'), 'i') },
  { name: 'session-id', re: new RegExp(j('session', '_')) },
  { name: 'role-word', re: new RegExp('\\b' + j('Ow', 'ner') + '\\b') },
  { name: 'role-word', re: new RegExp('\\b' + j('Dir', 'ector') + '\\b') },
  { name: 'personal-name', re: new RegExp(j('Elea', 'nor'), 'i') },
  { name: 'personal-name', re: new RegExp(j('kl', 'ong'), 'i') },
  { name: 'personal-name', re: new RegExp('\\b' + j('K', 'J') + '\\b') },
  { name: 'server-path', re: new RegExp(j('/mnt', '/user')) },
  { name: 'server-path', re: new RegExp(j('/work', 'space')) },
  { name: 'attribution', re: new RegExp(j('Co-Authored', '-By'), 'i') }
];
// Anything shaped like an address (or an "@" and a domain) is a hit, except these named forms.
export const EMAIL_RE = /[A-Za-z0-9._%+-]*@[A-Za-z0-9-]+(?:\.[A-Za-z][A-Za-z0-9-]*)+/g;
export const EMAIL_ALLOWED = [
  /@example\.(?:com|org|net|invalid)$/i, // the reserved example domains, for made-up addresses
  /@[A-Za-z0-9.-]+\.invalid$/i           // the reserved ".invalid" top-level domain (RFC 2606): never a real address
];

// Files frozen from git history (tests/fixtures/earlier/) must stay byte-identical to it, and an
// old page's script is covered by its own CSP hash, so they cannot be reworded: the house role
// words (the rules named role-word) are not looked for there. Every other rule still applies, and
// no other folder is exempt.
export const FROZEN_PREFIX = 'tests/fixtures/earlier/';
export const FROZEN_EXEMPT_RULES = ['role-word'];

function excerpt(line, at, len) {
  const start = Math.max(0, at - 50);
  const s = line.slice(start, start + 160);
  return (start > 0 ? '...' : '') + s.trim() + (start + 160 < line.length ? '...' : '');
}

// Every rule over the lines of one text: [{ file, line, rule, text, match }].
function scanLines(file, text, firstLine = 1) {
  const hits = [];
  const exempt = file.startsWith(FROZEN_PREFIX);
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const { name, re } of FORBIDDEN) {
      if (exempt && FROZEN_EXEMPT_RULES.includes(name)) continue;
      const m = re.exec(line);
      if (m) hits.push({ file, line: i + firstLine, rule: name, text: excerpt(line, m.index), match: m[0] });
    }
    for (const m of line.matchAll(EMAIL_RE)) {
      if (EMAIL_ALLOWED.some(a => a.test(m[0]))) continue;
      hits.push({ file, line: i + firstLine, rule: 'email', text: excerpt(line, m.index), match: m[0] });
    }
  }
  return hits;
}

// Hits in one text: [{ file, line, rule, text }]. Line numbers start at 1 (0 where it cannot be
// told). A .html or .md file is read three ways, and every rule runs over each: the text as it is;
// the text with character references decoded (so attribute values and "&#69leanor" are covered);
// and the text with every tag removed entirely, then decoded (so a word a tag splits is joined).
// A hit the plain text already showed is not reported twice.
export function scanText(file, text) {
  const hits = scanLines(file, text);
  if (/\.(?:html?|md)$/i.test(file)) {
    const seen = new Set(hits.map(h => h.line + '|' + h.rule + '|' + h.match));
    const starts = [0];
    for (const m of text.matchAll(/\n/g)) starts.push(m.index + 1);
    const lineOf = (off) => {
      if (off === undefined) return 0;
      let lo = 0, hi = starts.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= off) lo = mid; else hi = mid - 1; }
      return lo + 1;
    };
    for (const stripTags of [false, true]) {
      const { text: t, map } = transformHtml(text, { stripTags });
      let offset = 0;
      for (const line of t.split('\n')) {
        for (const h of scanLines(file, line)) {
          // where in the original this match began
          const at = offset + Math.max(0, line.indexOf(h.match));
          const real = { ...h, line: lineOf(map[at]) };
          const key = real.line + '|' + real.rule + '|' + real.match;
          if (!seen.has(key)) { seen.add(key); hits.push(real); }
        }
        offset += line.length + 1;
      }
    }
  }
  return hits.map(({ file, line, rule, text }) => ({ file, line, rule, text }));
}

// What may be in the export: a file with one of these extensions, or exactly LICENSE, or the
// generated docs/.nojekyll. Anything else, or a file that is not plain UTF-8 text (a NUL byte
// anywhere, or bytes that are not valid UTF-8), stops the export: no file is ever left unscanned.
export const TEXT_EXTENSIONS = ['.html', '.js', '.mjs', '.md', '.txt', '.css', '.json'];
export const TEXT_NAMES = ['LICENSE', 'docs/.nojekyll']; // LICENSE by its file name anywhere (public/LICENSE too), .nojekyll only at docs/.nojekyll
const UTF8 = new TextDecoder('utf-8', { fatal: true });
export function readExportedText(rel, buf) {
  const okName = rel === 'docs/.nojekyll' || rel.split('/').pop() === 'LICENSE' || TEXT_EXTENSIONS.some(e => rel.toLowerCase().endsWith(e));
  if (!okName) throw new Error('export: a file that is not an allowed text file is in the result: ' + rel);
  if (buf.includes(0)) throw new Error('export: a file holds a NUL byte, so it cannot be scanned as text: ' + rel);
  try { return UTF8.decode(buf); } catch { throw new Error('export: a file is not valid UTF-8 text: ' + rel); }
}

export function listFiles(dir, base = dir) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    const st = lstatSync(p);
    if (st.isDirectory()) out.push(...listFiles(p, base));
    else out.push(relative(base, p).split(sep).join('/'));
  }
  return out;
}

export function scanTree(dir) {
  const hits = [];
  for (const rel of listFiles(dir)) hits.push(...scanText(rel, readExportedText(rel, readFileSync(join(dir, rel)))));
  return { hits };
}

// ---- The export ----------------------------------------------------------------------------
function checkOutEmpty(out) {
  if (existsSync(out)) {
    if (!lstatSync(out).isDirectory()) throw new Error('--out exists and is not a folder');
    if (readdirSync(out).length) throw new Error('--out must not exist yet, or be empty: ' + out);
  }
}

export function assertNothingForbidden(outDir) {
  for (const rel of listFiles(outDir)) {
    const parts = rel.split('/');
    for (let i = 0; i < parts.length; i++) {
      const tail = parts.slice(i);
      for (const never of NEVER) {
        const np = never.split('/');
        if (np.every((seg, k) => tail[k] === seg)) throw new Error('export: forbidden path in the result: ' + rel);
      }
      for (const pre of NEVER_PREFIX) if (tail.join('/').startsWith(pre)) throw new Error('export: forbidden path in the result: ' + rel);
    }
  }
}

// ---- What Git tracks ----------------------------------------------------------------------
// Every source path the export reads.
export function sourcePaths() {
  return [...COPY_DIRS, ...COPY_FILES, ...DIST_FILES.map(f => 'dist/' + f), ...DESIGN_FILES.map(d => d[0])];
}

// The one place git is run. The environment cannot point it at another repository (GIT_DIR,
// GIT_WORK_TREE, GIT_INDEX_FILE are removed), and no program named in the repository's own
// configuration or hooks is run (core.fsmonitor off, hooks path /dev/null).
export function runGit(root, args) {
  const env = { ...process.env };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[k];
  return spawnSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-C', root, ...args], { encoding: 'utf8', env, maxBuffer: 256 * 1024 * 1024 });
}
function unreadable(root, why) {
  return Object.assign(new Error('git could not be read in ' + root + ' (' + why + '), so there is no list of tracked files to work from'), { gitUnreadable: true });
}
const firstLine = (r) => (r.error ? r.error.message : (r.stderr || 'unexpected answer')).trim().split('\n')[0];
// true inside a git work tree, false only when git itself says it is not one; any other failure throws.
function insideWorkTree(root) {
  const r = runGit(root, ['rev-parse', '--is-inside-work-tree']);
  if (r.error) throw unreadable(root, r.error.message);
  if (r.status === 0 && r.stdout.trim() === 'true') return true;
  if (r.status === 0 && r.stdout.trim() === 'false') return false;
  if (r.status !== 0 && /not a git repository/i.test(r.stderr)) return false;
  throw unreadable(root, firstLine(r));
}
// Never copied, whatever git says: a name beginning with a dot, node_modules, and what stays home.
const neverCopied = (f) => f.split('/').some(seg => seg.startsWith('.') || seg === 'node_modules') || LEFT_OUT.includes(f);

// The files to copy: git's tracked files under the source paths, kept by the allowlist.
// Returns { files: [{ from, to }], leftOut } where leftOut counts untracked or ignored files under the
// source paths that were therefore not copied. Throws when root is not in a git work tree.
export function selectSources(root) {
  if (!insideWorkTree(root)) throw new Error('export: ' + root + ' is not inside a git work tree: the export is made only from the files git tracks, so it cannot run here. Nothing was written');
  const paths = sourcePaths();
  const ls = runGit(root, ['ls-files', '-z', '--', ...paths]);
  if (ls.error || ls.status !== 0) throw unreadable(root, firstLine(ls));
  const tracked = ls.stdout.split('\0').filter(Boolean);
  const files = [];
  for (const rel of tracked) {
    if (neverCopied(rel)) continue;
    if (COPY_DIRS.includes(rel)) { assertPlain(root, rel); throw new Error('export: a tracked file stands where the folder ' + rel + ' belongs'); }
    let to = null;
    if (COPY_DIRS.some(d => rel.startsWith(d + '/')) || COPY_FILES.includes(rel) || DIST_FILES.some(f => rel === 'dist/' + f)) to = rel;
    else { const d = DESIGN_FILES.find(x => x[0] === rel); if (d) to = d[1]; }
    if (to !== null) files.push({ from: rel, to });
  }
  const have = new Set(files.map(f => f.from));
  for (const need of [...COPY_FILES, ...DIST_FILES.map(f => 'dist/' + f), ...DESIGN_FILES.map(d => d[0]), ...FRONT_FILES.map(f => 'public/' + f)]) {
    if (!have.has(need)) {
      try { assertPlain(root, need); } catch (e) { if (/symbolic link/.test(e.message)) throw e; } // a linked folder is named as such
      throw new Error('export: a file the export needs is not tracked by git: ' + need);
    }
  }
  const oth = runGit(root, ['ls-files', '-z', '--others', '--', ...paths]);
  if (oth.error || oth.status !== 0) throw unreadable(root, firstLine(oth));
  const leftOut = oth.stdout.split('\0').filter(f => f && !neverCopied(f)).length;
  return { files, leftOut };
}

// Everything is written into a fresh folder next to --out and moved to --out only when the scan is
// clean (or with reportOnly). On a hit without reportOnly, or on any error, that folder is removed
// and --out is left as it was (absent, or empty): nothing usable is left behind.
export function exportPublic({ root = DEFAULT_ROOT, org, date, out, reportOnly = false }) {
  checkOrg(org); longDate(date);
  if (!out) throw new Error('--out is required');
  const outDir = resolve(out);
  checkOutEmpty(outDir);
  const { files: sources, leftOut } = selectSources(root);
  mkdirSync(dirname(outDir), { recursive: true });
  const tmp = mkdtempSync(join(dirname(outDir), '.export-partial-'));
  try {
    for (const { from, to } of sources) {
      assertPlain(root, from); // every prefix, and the file itself, must not be a symbolic link
      mkdirSync(dirname(join(tmp, to)), { recursive: true });
      copyFileSync(join(root, from), join(tmp, to));
    }
    for (const f of FRONT_FILES) {
      const text = readFileSync(join(tmp, 'public', f), 'utf8').replace(/\{\{ORG\}\}/g, org);
      if (/\{\{[A-Z_]+\}\}/.test(text)) throw new Error('export: unfilled placeholder in public/' + f);
      writeFileSync(join(tmp, f), text);
    }
    // GitHub Pages serves the repository's docs/ folder: the built site, and no Jekyll. The site is
    // built from the copy just made (its site/ and dist/), which was lstat-checked on the way in.
    buildSite({ root: tmp, org, date, out: join(tmp, 'docs'), stripClaims: true });
    writeFileSync(join(tmp, 'docs', '.nojekyll'), '');
    assertNothingForbidden(tmp);
    const { hits } = scanTree(tmp);
    if (hits.length && !reportOnly) {
      rmSync(tmp, { recursive: true, force: true });
      return { outDir, written: false, files: [], hits, leftOut };
    }
    chmodSync(tmp, 0o755);
    if (existsSync(outDir)) rmdirSync(outDir);
    renameSync(tmp, outDir);
    return { outDir, written: true, files: listFiles(outDir), hits, leftOut };
  } catch (e) {
    rmSync(tmp, { recursive: true, force: true });
    e.message += ' (nothing was written)';
    throw e;
  }
}

// ---- The check before a real export (command line only) ----------------------------------------
// What a list of tracked files cannot show: a tracked source file whose working copy differs from
// the commit, or that is marked assume-unchanged or skip-worktree. Untracked and ignored files are
// not here: they are never copied. Null where git says there is no work tree.
//
// No git command here reads a working file (so no clean or smudge filter, and no other program the
// repository's configuration names, can run), and none writes the index: staged differences come from
// `git diff-index --cached`; for the working files, the tool hashes each file's bytes itself and
// compares with the blob id git holds in the index (`git ls-files -s`). One consequence: a setting that
// converts line endings or applies a filter on checkout can make a clean checkout hash differently
// from the index, so it shows as "modified" and the export refuses, plainly. A file touched but with the
// same bytes is not reported.
function blobId(bytes, hexLength) {
  const algo = hexLength === 64 ? 'sha256' : 'sha1';
  return createHash(algo).update(Buffer.concat([Buffer.from('blob ' + bytes.length + '\0'), bytes])).digest('hex');
}
export function uncommittedSources(root) {
  if (!insideWorkTree(root)) return null;
  const paths = sourcePaths();
  const out = [];
  const di = runGit(root, ['diff-index', '--cached', '--name-only', '-z', 'HEAD', '--', ...paths]);
  if (di.error || di.status !== 0) throw unreadable(root, firstLine(di));
  for (const f of di.stdout.split('\0')) if (f && !neverCopied(f)) out.push('staged ' + f);
  const ls = runGit(root, ['ls-files', '-s', '-z', '--', ...paths]);
  if (ls.error || ls.status !== 0) throw unreadable(root, firstLine(ls));
  for (const e of ls.stdout.split('\0')) {
    const m = /^([0-7]{6}) ([0-9a-f]{40,64}) ([0-3])\t([\s\S]*)$/.exec(e);
    if (!m) continue;
    const [, mode, id, stage, f] = m;
    if (neverCopied(f)) continue;
    if (stage !== '0') { out.push('unmerged ' + f); continue; }
    let st;
    try { st = lstatSync(join(root, f)); } catch { out.push('missing ' + f); continue; }
    if (st.isSymbolicLink() || mode === '120000') { out.push('symbolic link ' + f); continue; }
    if (!st.isFile() || mode === '160000') { out.push('not a regular file ' + f); continue; }
    if (blobId(readFileSync(join(root, f)), id.length) !== id) out.push('modified ' + f);
  }
  const lv = runGit(root, ['ls-files', '-v', '-z', '--', ...paths]);
  if (lv.error || lv.status !== 0) throw unreadable(root, firstLine(lv));
  for (const e of lv.stdout.split('\0')) {
    const m = /^([a-zS]) ([\s\S]*)$/.exec(e); // lower case: assume-unchanged; S: skip-worktree
    if (m && !neverCopied(m[2])) out.push((m[1] === 'S' ? 'skip-worktree ' : 'assume-unchanged ') + m[2]);
  }
  return out;
}

// ---- Comparing with the copy published before ---------------------------------------------------
// Only reads the earlier folder. A top-level .git there is not part of the copy.
export function compareCopies(newDir, oldDir) {
  const mine = new Set(listFiles(newDir));
  const theirs = new Set(listFiles(oldDir).filter(f => f !== '.git' && !f.startsWith('.git/')));
  const added = [], changed = [], removed = [];
  let same = 0;
  for (const f of [...mine].sort()) {
    if (!theirs.has(f)) added.push(f);
    else if (readFileSync(join(newDir, f)).equals(readFileSync(join(oldDir, f)))) same++;
    else changed.push(f);
  }
  for (const f of [...theirs].sort()) if (!mine.has(f)) removed.push(f);
  return { added, changed, removed, same };
}
export function formatComparison(c) {
  const sec = (title, list) => title + ' (' + list.length + ')\n' + list.map(f => f).join('\n') + (list.length ? '\n' : '');
  return sec('New files', c.added) + '\n' + sec('Changed files', c.changed) + '\n' + sec('Removed files', c.removed) + '\n' +
    c.added.length + ' new, ' + c.changed.length + ' changed, ' + c.removed.length + ' removed, ' + c.same + ' unchanged.';
}
// The compare folder must be a different place from --out and not inside it.
export function checkCompareFolder(compare, out) {
  const rel = relative(out, compare);
  if (rel === '' || (!rel.startsWith('..') && !rel.startsWith(sep) && rel !== '..' && !/^[A-Za-z]:/.test(rel))) throw new Error('--compare must not be --out or inside it: ' + compare);
  if (!existsSync(compare) || !lstatSync(compare).isDirectory()) throw new Error('--compare is not a folder: ' + compare);
}

export function formatHits(hits) {
  return hits.map(h => h.file + ':' + h.line + ': [' + h.rule + '] ' + h.text).join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const root = args.root ? resolve(args.root) : DEFAULT_ROOT;
    const compare = args.compare ? resolve(args.compare) : null;
    if (compare && args.out) checkCompareFolder(compare, resolve(args.out));
    let dirty = null;
    try { dirty = uncommittedSources(root); } catch (e) {
      if (!e.gitUnreadable) throw e;
      console.error('export-public: ' + e.message + '. Nothing was written.');
      process.exit(1);
    }
    if (dirty && dirty.length) {
      const list = dirty.join('\n');
      if (!args['allow-uncommitted']) {
        console.error('export-public: these tracked source files differ from their commit or are not plain files; commit them first (or pass --allow-uncommitted for a trial run). Nothing was written.\n' + list);
        process.exit(1);
      }
      console.error('export-public: WARNING, exporting tracked files that differ from their commit:\n' + list);
    }
    const reportOnly = !!args['report-only'];
    const r = exportPublic({ root, org: args.org, date: args.date, out: args.out, reportOnly });
    if (r.written) console.log('Exported ' + r.files.length + ' files to ' + r.outDir);
    else console.log('Nothing was written to ' + r.outDir + ': the scan found hits.');
    if (r.leftOut) console.log(r.leftOut + ' untracked or ignored file(s) under the source paths were left out (git does not track them, so they are never copied).');
    if (r.hits.length) {
      console.log((reportOnly ? 'REPORT ONLY: ' : 'NOT CLEAN: ') + r.hits.length + ' hit(s) in the exported text:');
      console.log(formatHits(r.hits));
      if (!reportOnly) { console.error('export-public: the scan found things that must not be published; nothing was written'); process.exit(1); }
    } else console.log('Scan clean: no forbidden text found.');
    if (r.written) {
      if (compare) console.log('\nCompared with ' + compare + ':\n' + formatComparison(compareCopies(r.outDir, compare)));
      else console.log('\nNo earlier copy given: all ' + r.files.length + ' files are new.\n' + r.files.join('\n'));
    }
  } catch (e) {
    console.error('export-public: ' + e.message);
    process.exit(1);
  }
}
