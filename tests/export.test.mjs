// Tests of the public export tool: the scanner on small made-up files, and the allowlist on a made-up
// project folder. They do not test that today's tree is clean (it is not, yet: see --report-only).
// Node standard library only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { utimesSync, mkdtempSync, statSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync, cpSync, symlinkSync, lstatSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanText, scanTree, exportPublic, listFiles, formatHits, assertNothingForbidden, uncommittedSources, selectSources, compareCopies, formatComparison } from '../tools/export-public.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TOOL = join(ROOT, 'tools', 'export-public.mjs');
const ORG = 'just-in-case-notebook';
const DATE = '2026-12-13';
// The two tests that export the real tree need the home project (its docs/ notes): an exported
// copy is not that project, so they are skipped there.
const HOME = existsSync(join(ROOT, 'docs', 'crypto-design.md')) && existsSync(join(ROOT, 'AGENTS.md'));
const NOT_HOME = HOME ? false : 'this is the public copy, not the home project: there is nothing to export from';
const temps = [];
function tempDir() { const d = mkdtempSync(join(tmpdir(), 'jic-export-')); temps.push(d); return d; }
test.after(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });
// The forbidden words are written in pieces so this file stays clean under its own scan.
const j = (...p) => p.join('');
// A made-up source tree is a temporary git repository (the export reads Git's list of tracked
// files). No global git configuration is needed or changed: the identity and the other settings
// are on the command, and the repository variables of the environment are dropped.
function gitEnv() { const e = { ...process.env }; for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete e[k]; return e; }
function git(dir, ...a) {
  return spawnSync('git', ['-C', dir, '-c', 'user.name=Example', '-c', 'user.email=example@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...a], { encoding: 'utf8', env: gitEnv() });
}
// Make (or update) the repository so that everything in the folder is tracked and committed.
function commitAll(dir) {
  if (!existsSync(join(dir, '.git')) && git(dir, 'init', '-q').status !== 0) return false;
  return git(dir, 'add', '-f', '.').status === 0 && git(dir, 'commit', '-q', '--allow-empty', '-m', 'made up').status === 0;
}
const NO_GIT = (() => { const d = mkdtempSync(join(tmpdir(), 'jic-gitprobe-')); temps.push(d); writeFileSync(join(d, 'a.txt'), 'a\n'); return commitAll(d) ? false : 'git cannot be used here (no git program, or it cannot make a repository)'; })();
// A test that needs a temporary git repository.
function gtest(name, fn) { test(name, { skip: NO_GIT }, fn); }
function put(root, rel, text) { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); }

// ---- the scanner ------------------------------------------------------------------------------
const CASES = [
  ['an address', 'Write to someone@' + 'real-company.com for help.', 'email'],
  ['an at-sign and a domain', 'ask @' + 'github.com about it', 'email'],
  ['the AI site', 'see https://' + j('claude', '.ai') + '/code/x', 'claude-site'],
  ['a session link', 'link: ' + j('session', '_') + '01ABC', 'session-id'],
  ['the owner role', 'the ' + j('Ow', 'ner') + ' picked it', 'role-word'],
  ['the director role', 'the ' + j('Dir', 'ector') + "'s ruling", 'role-word'],
  ['a first name', 'told ' + j('Elea', 'nor') + ' first', 'personal-name'],
  ['a username, any case', 'by ' + j('Kl', 'ong'), 'personal-name'],
  ['initials', 'asked ' + j('K', 'J') + ' today', 'personal-name'],
  ['a server path', 'cp x ' + j('/mnt', '/user') + '/projects', 'server-path'],
  ['a workspace path', 'in ' + j('/work', 'space') + '/.env', 'server-path'],
  ['an attribution line', j('Co-Authored', '-By') + ': Someone', 'attribution'],
  ['an attribution line in other case', j('co-authored', '-by') + ': Someone', 'attribution']
];
for (const [what, line, rule] of CASES) {
  test('the scan catches ' + what, () => {
    const hits = scanText('x.md', 'first line\nsecond line\n' + line + '\nfourth line');
    assert.equal(hits.length, 1, JSON.stringify(hits));
    assert.equal(hits[0].file, 'x.md');
    assert.equal(hits[0].line, 3);
    assert.equal(hits[0].rule, rule);
    assert.ok(hits[0].text.length > 0);
  });
}

test('the scan lets clean text pass, including look-alikes and the named exceptions', () => {
  const clean = [
    'The owner of the notebook picks a password. Owners of homes tick "I own my home".',
    'A directory, a directive and a directorate are not roles. KJs and OKJ are not initials.',
    'A session of work; no underscore here. A workspace is not a path.',
    'Made up: ada@example.com, sam@example.org, x@example.invalid, noreply@example.com',
    '@media print { } and @types/node and the @param tag, with no domain after them',
    'Version 2.5 of the file; see https://github.com/some-org/just-in-case for the code.'
  ].join('\n');
  assert.deepEqual(scanText('clean.md', clean), []);
});

test('the scan reports each hit with its file and line, in a whole folder', () => {
  const d = tempDir();
  put(d, 'a/one.md', 'ok\nok\nthe ' + j('Ow', 'ner') + ' said so\n');
  put(d, 'b/two.js', '// fine\n// ' + j('/mnt', '/user') + '/x and ' + j('Elea', 'nor') + '\n');
  put(d, 'c/clean.txt', 'nothing to see\n');
  const { hits } = scanTree(d);
  assert.deepEqual(hits.map(h => h.file + ':' + h.line + ':' + h.rule).sort(),
    ['a/one.md:3:role-word', 'b/two.js:2:personal-name', 'b/two.js:2:server-path']);
  assert.equal(scanTree(d).skipped, undefined, 'no file is ever skipped');
});

test('finding 1: a file the scan cannot read as text is refused, never skipped (a NUL anywhere, a wrong extension, bytes that are not UTF-8)', () => {
  const hidden = j('Elea', 'nor') + ' ' + j('/mnt', '/user') + '/secret';
  const cases = [
    ['a NUL first, then text', 'c/bin.txt', Buffer.concat([Buffer.from([0]), Buffer.from(hidden)]), /NUL/],
    ['a NUL after 8 KB', 'c/late.js', Buffer.concat([Buffer.from('x'.repeat(9000)), Buffer.from([0]), Buffer.from(hidden)]), /NUL/],
    ['UTF-16 text', 'c/wide.md', Buffer.from(hidden, 'utf16le'), /NUL/],
    ['bytes that are not UTF-8', 'c/bad.js', Buffer.from([0x61, 0xff, 0xfe, 0x62]), /UTF-8/],
    ['an extension not allowed', 'c/pic.png', Buffer.from('plain text but a png name'), /not an allowed text file/],
    ['no extension', 'c/Makefile', Buffer.from('all:\n'), /not an allowed text file/]
  ];
  for (const [what, rel, buf, msg] of cases) {
    const d = tempDir();
    mkdirSync(join(d, 'c'));
    writeFileSync(join(d, rel), buf);
    assert.throws(() => scanTree(d), (e) => msg.test(e.message) && e.message.includes(rel), what);
  }
});

gtest('finding 1, through the tool: a file that is not plain text stops the export, naming it, and nothing is written; LICENSE and .nojekyll are the only extension-less files', () => {
  const hidden = j('Elea', 'nor') + ' ' + j('/mnt', '/user') + '/secret';
  const root = makeRoot();
  writeFileSync(join(root, 'src', 'notes.txt'), Buffer.concat([Buffer.from([0]), Buffer.from(hidden)]));
  const out = join(tempDir(), 'p');
  const r = run(root, out);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /src\/notes\.txt/);
  assert.ok(!existsSync(out));
  // LICENSE by name and the generated docs/.nojekyll are the only extension-less files
  const ok = join(tempDir(), 'p');
  assert.equal(run(makeRoot(), ok).status, 0);
  assert.ok(existsSync(join(ok, 'LICENSE')) && existsSync(join(ok, 'public', 'LICENSE')) && existsSync(join(ok, 'docs', '.nojekyll')));
});

// ---- the export tool, on a made-up project ----------------------------------------------------
function makeRoot() {
  const r = tempDir();
  cpSync(join(ROOT, 'site'), join(r, 'site'), { recursive: true });
  cpSync(join(ROOT, 'public'), join(r, 'public'), { recursive: true });
  put(r, 'src/app.js', '// the app\n');
  put(r, 'tools/build.mjs', '// the build\n');
  put(r, 'tests/core.test.mjs', '// a test\n');
  put(r, 'tests/fixtures/sample.json', '{"made":"up"}\n');
  put(r, 'package.json', '{"name":"just-in-case","private":true}\n');
  put(r, 'dist/Just In Case (blank copy).html', '<!DOCTYPE html><title>blank</title>\n');
  put(r, 'dist/READ ME FIRST.txt', 'read me\n');
  put(r, 'dist/Open Just In Case.html', 'an old file that must not travel\n');
  put(r, 'docs/crypto-design.md', '# design\n');
  put(r, 'docs/executor-checklist.md', '# checklist\n');
  put(r, 'docs/walkthrough-quiz.md', '# quiz\n');
  // everything below must never reach the export
  put(r, 'builds/BUILD_PLAN.md', 'plan\n');
  put(r, 'builds/owed.json', '{}\n');
  put(r, 'docs/decisions/2026-12-13-x.md', 'decision\n');
  put(r, 'docs/trial-screens/a.png', 'png\n');
  put(r, 'docs/trial-findings.md', 'findings\n');
  put(r, 'docs/product-page-2026-12-12.md', 'product\n');
  put(r, 'docs/format-v2-design.md', 'v2\n');
  put(r, 'AGENTS.md', 'agents\n');
  put(r, '.worktrees/step7/x.txt', 'wt\n');
  put(r, 'tests/node_modules/pkg/index.js', 'nm\n');
  put(r, 'notes.txt', 'stray file at the top\n');
  put(r, 'secrets/.env', 'X=1\n');
  return r;
}
// Runs the command line. A made-up tree is committed first (as a real tree would be), unless raw.
function run(root, out, extra = [], raw = false) {
  if (root !== ROOT && !raw) assert.ok(commitAll(root), 'the made-up tree is committed');
  if (root === ROOT) extra = [...extra, '--allow-uncommitted']; // the real tree may be mid-edit while its tests run
  return spawnSync(process.execPath, [TOOL, '--root', root, '--org', ORG, '--date', DATE, '--out', out, ...extra], { encoding: 'utf8', env: gitEnv() });
}

gtest('the export is an allowlist: the right files are there and the forbidden ones are not', () => {
  const root = makeRoot();
  const out = join(tempDir(), 'pub');
  const r = run(root, out);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const files = listFiles(out);
  for (const f of ['src/app.js', 'tools/build.mjs', 'tests/core.test.mjs', 'tests/fixtures/sample.json', 'package.json', 'dist/Just In Case (blank copy).html', 'dist/READ ME FIRST.txt',
    'design/crypto-design.md', 'design/executor-checklist.md', 'design/walkthrough-quiz.md', 'README.md', 'LICENSE', 'SECURITY.md',
    'docs/index.html', 'docs/start.html', 'docs/safe.html', 'docs/privacy.html', 'docs/404.html', 'docs/style.css', 'docs/just-in-case-blank-copy.html', 'docs/SHA256SUMS.txt', 'docs/.nojekyll'])
    assert.ok(files.includes(f), 'missing from the export: ' + f);
  const top = readdirSync(out).sort();
  assert.deepEqual(top, ['LICENSE', 'README.md', 'SECURITY.md', 'design', 'dist', 'docs', 'package.json', 'public', 'site', 'src', 'tests', 'tools']);
  for (const bad of ['builds', 'docs/decisions', 'docs/trial-screens', 'docs/trial-findings.md', 'docs/product-page-2026-12-12.md', 'docs/format-v2-design.md', 'docs/crypto-design.md',
    'docs/executor-checklist.md', 'docs/walkthrough-quiz.md', 'AGENTS.md', '.worktrees', '.git', 'tools/.git', 'tests/node_modules', 'notes.txt', 'secrets', 'site/CLAIMS.md', 'dist/Open Just In Case.html'])
    assert.ok(!existsSync(join(out, bad)), 'must not be exported: ' + bad);
  assert.ok(!files.some(f => f.split('/').includes('.git') || f.startsWith('builds/') || f.startsWith('.worktrees/')));
});

gtest('docs/ is the built site plus an empty .nojekyll, with no claim wrappers', () => {
  const root = makeRoot();
  const out = join(tempDir(), 'pub');
  assert.equal(run(root, out).status, 0);
  assert.equal(readFileSync(join(out, 'docs', '.nojekyll'), 'utf8'), '');
  assert.deepEqual(readdirSync(join(out, 'docs')).sort(), ['.nojekyll', '404.html', 'SHA256SUMS.txt', 'index.html', 'just-in-case-blank-copy.html', 'privacy.html', 'safe.html', 'start.html', 'style.css']);
  for (const p of ['index.html', 'start.html', 'safe.html']) assert.doesNotMatch(readFileSync(join(out, 'docs', p), 'utf8'), /data-step/);
  assert.ok(readFileSync(join(out, 'docs', 'index.html'), 'utf8').includes('https://github.com/' + ORG + '/just-in-case'));
  // the site's copy of the notebook is the dist file
  assert.equal(readFileSync(join(out, 'docs', 'just-in-case-blank-copy.html'), 'utf8'), readFileSync(join(out, 'dist', 'Just In Case (blank copy).html'), 'utf8'));
});

gtest('the front pages: MIT licence with the project line, the organization filled in, no placeholder left', () => {
  const root = makeRoot();
  const out = join(tempDir(), 'pub');
  assert.equal(run(root, out).status, 0);
  const lic = readFileSync(join(out, 'LICENSE'), 'utf8');
  assert.match(lic, /^MIT License\n\nCopyright \(c\) 2026 The Just In Case project contributors\n/);
  assert.match(lic, /THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND/);
  for (const f of ['README.md', 'SECURITY.md', 'LICENSE']) assert.doesNotMatch(readFileSync(join(out, f), 'utf8'), /\{\{/);
  assert.ok(readFileSync(join(out, 'README.md'), 'utf8').includes('https://' + ORG + '.github.io/just-in-case/'));
  const sec = readFileSync(join(out, 'SECURITY.md'), 'utf8');
  for (const w of ['Report a vulnerability', 'What is in scope', 'What is out of scope', 'The honest limits', 'No professional security firm has audited']) assert.ok(sec.includes(w), w);
});

gtest('a clean project exports with exit 0; a dirty one fails with exit 1 and lists file and line; --report-only lists and exits 0', () => {
  const clean = makeRoot();
  const r1 = run(clean, join(tempDir(), 'p'));
  assert.equal(r1.status, 0);
  assert.match(r1.stdout, /Scan clean/);

  const dirty = makeRoot();
  put(dirty, 'src/app.js', '// fine\n// the ' + j('Ow', 'ner') + ' wanted this\n');
  put(dirty, 'docs/crypto-design.md', '# design\n\nSee ' + j('claude', '.ai') + '/x\n');
  const r2 = run(dirty, join(tempDir(), 'p'));
  assert.equal(r2.status, 1);
  assert.match(r2.stdout, /NOT CLEAN: 2 hit/);
  assert.match(r2.stdout, /^src\/app\.js:2: \[role-word\]/m);
  assert.match(r2.stdout, /^design\/crypto-design\.md:3: \[claude-site\]/m);
  assert.match(r2.stderr, /nothing was written/);

  const r3 = run(dirty, join(tempDir(), 'p'), ['--report-only']);
  assert.equal(r3.status, 0);
  assert.match(r3.stdout, /REPORT ONLY: 2 hit/);
  assert.match(r3.stdout, /^src\/app\.js:2: \[role-word\]/m);
});

gtest('the scan looks at the built site and the front pages too, not only the copied folders', () => {
  const dirty = makeRoot();
  put(dirty, 'site/pages/privacy.html', readFileSync(join(ROOT, 'site', 'pages', 'privacy.html'), 'utf8') + '\n<p>Mail me@' + 'private-person.com</p>\n');
  put(dirty, 'public/SECURITY.md', readFileSync(join(ROOT, 'public', 'SECURITY.md'), 'utf8') + '\n' + j('Elea', 'nor') + '\n');
  const r = run(dirty, join(tempDir(), 'p'), ['--report-only']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^docs\/privacy\.html:\d+: \[email\]/m);
  assert.match(r.stdout, /^SECURITY\.md:\d+: \[personal-name\]/m);
});

gtest('the export refuses a folder that is not empty, a symbolic link, and a bad organization or date', () => {
  const root = makeRoot();
  const full = tempDir();
  put(full, 'keep.txt', 'already here\n');
  const r = run(root, full);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /empty/);
  assert.equal(readFileSync(join(full, 'keep.txt'), 'utf8'), 'already here\n');

  const linked = makeRoot();
  symlinkSync('/etc/hostname', join(linked, 'src', 'link.txt'));
  assert.ok(lstatSync(join(linked, 'src', 'link.txt')).isSymbolicLink());
  const r2 = run(linked, join(tempDir(), 'p'));
  assert.equal(r2.status, 1);
  assert.match(r2.stderr, /symbolic link/);

  assert.equal(run(root, join(tempDir(), 'p1'), ['--org', 'x']).status, 0); // a later --org wins over the earlier one
  assert.throws(() => exportPublic({ root, org: 'bad org', date: DATE, out: join(tempDir(), 'p2') }));
  assert.throws(() => exportPublic({ root, org: ORG, date: '2026-02-31', out: join(tempDir(), 'p3') }));
});

test('on the real tree the export runs and reports; it is not asked to be clean', { skip: NOT_HOME || NO_GIT }, () => {
  const out = join(tempDir(), 'pub');
  const r = run(ROOT, out, ['--report-only']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Exported \d+ files/);
  for (const bad of ['builds', 'docs/decisions', 'docs/trial-screens', 'docs/trial-findings.md', 'AGENTS.md', '.worktrees', '.git', 'docs/format-v2-design.md'])
    assert.ok(!existsSync(join(out, bad)), 'must not be exported: ' + bad);
  assert.ok(existsSync(join(out, 'docs', 'index.html')));
  assert.ok(existsSync(join(out, 'dist', 'Just In Case (blank copy).html')));
});

// ---- the frozen earlier builds (tests/fixtures/earlier/) -----------------------------------------
const FZ = 'tests/fixtures/earlier/172430b/src/core.js';
test('under the frozen folder the role words pass; anywhere else they still fail', () => {
  const words = 'the ' + j('Ow', 'ner') + ' and the ' + j('Dir', 'ector') + ' said so';
  assert.deepEqual(scanText(FZ, words), []);
  assert.deepEqual(scanText('tests/fixtures/earlier/5910d2a/dist/Just In Case (blank copy).html', words), []);
  for (const f of ['src/core.js', 'tests/fixtures/step3-notebook.js', 'tests/fixtures/earlier', 'tests/fixtures/earlierx/a.js', 'docs/tests/fixtures/earlier/a.js', 'tests/earlier/a.js', 'x/' + FZ]) {
    const hits = scanText(f, words);
    assert.deepEqual(hits.map((h) => h.rule), ['role-word', 'role-word'], f);
  }
});

test('under the frozen folder every other rule still applies', () => {
  for (const [what, line, rule] of CASES.filter((c) => c[2] !== 'role-word')) {
    const hits = scanText(FZ, 'a\n' + line + '\nb');
    assert.deepEqual(hits.map((h) => [h.file, h.line, h.rule]), [[FZ, 2, rule]], what);
  }
});

test('a role word and a server path on one line under the frozen folder: only the path is reported', () => {
  const hits = scanText(FZ, 'the ' + j('Ow', 'ner') + ' kept it in ' + j('/mnt', '/user') + '/x');
  assert.deepEqual(hits.map((h) => h.rule), ['server-path']);
});

test('the frozen earlier builds in the real tree pass the whole scan (role words aside, nothing else in them)', () => {
  const { hits } = scanTree(join(ROOT, 'tests', 'fixtures', 'earlier'));
  assert.deepEqual(hits.filter((h) => h.rule !== 'role-word'), [], formatHits(hits));
});

// ---- the point: the exported copy's own tests pass with no git -------------------------------------
// Not run inside itself: the exported copy is not the home project, so it skips (NOT_HOME).
test('an exported copy passes its own Node tests with no git reachable (the browser test aside)', { skip: NOT_HOME || NO_GIT, timeout: 900000 }, () => {
  const out = join(tempDir(), 'pub');
  const r = run(ROOT, out, []);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Scan clean/);
  const files = readdirSync(join(out, 'tests')).filter((f) => f.endsWith('.test.mjs') && f !== 'browser.test.mjs').sort();
  assert.ok(files.length >= 10, files.join());
  // No git is reachable for the copy: it sits in a temporary folder outside any repository, with
  // GIT_CEILING_DIRECTORIES set, and GIT_DIR names nothing. (The export tool's own git calls drop
  // GIT_DIR on purpose, so it is the folder's place, not that variable, that keeps them from a repository.)
  const env = Object.assign({}, process.env, { GIT_DIR: join(out, 'no-such-git-dir'), GIT_CEILING_DIRECTORIES: dirname(out) });
  delete env.NODE_TEST_CONTEXT;
  const c = spawnSync(process.execPath, ['--test', ...files.map((f) => join('tests', f))], { cwd: out, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  assert.equal(c.status, 0, (c.stdout || '').split('\n').filter((l) => /^not ok|^# (tests|pass|fail|skipped)|Error/.test(l)).join('\n') + (c.stderr || '').slice(0, 2000));
  assert.match(c.stdout, /^# fail 0$/m);
});

// ---- review round 1 ---------------------------------------------------------------------------------
function noPartial(dir) { return !readdirSync(dir).some(n => n.startsWith('.export-partial-')); }

gtest('finding 2: a symbolic link anywhere on a copied path stops the export, whatever folder it is', () => {
  const outside = tempDir();
  put(outside, 'Just In Case (blank copy).html', '<!DOCTYPE html><title>outside</title>\n');
  put(outside, 'READ ME FIRST.txt', 'outside\n');
  put(outside, 'a.js', '// outside\n');
  const cases = [['src', outside], ['tools', outside], ['tests', outside], ['site', outside], ['public', outside], ['dist', outside], ['docs', outside], ['src/sub', outside], ['site/pages', outside]];
  for (const [rel, target] of cases) {
    const root = makeRoot();
    if (rel === 'src/sub' || rel === 'site/pages') rmSync(join(root, rel), { recursive: true, force: true });
    else rmSync(join(root, rel), { recursive: true, force: true });
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    symlinkSync(target, join(root, rel));
    const parent = tempDir();
    const r = run(root, join(parent, 'p'));
    assert.equal(r.status, 1, rel + ': ' + r.stdout);
    assert.match(r.stderr, /symbolic link/, rel);
    assert.ok(!existsSync(join(parent, 'p')) && noPartial(parent), rel + ': nothing written');
  }
});

gtest('finding 2: the site is built from the checked copy, not from the source folder', () => {
  const root = makeRoot();
  const parent = tempDir();
  const r = run(root, join(parent, 'p'));
  assert.equal(r.status, 0, r.stderr);
  // the built download is the copied dist file, byte for byte
  assert.equal(readFileSync(join(parent, 'p', 'docs', 'just-in-case-blank-copy.html'), 'utf8'), readFileSync(join(root, 'dist', 'Just In Case (blank copy).html'), 'utf8'));
});

gtest('finding 3: a failed export leaves nothing usable: not on a hit, not on an error, and an empty --out stays empty', () => {
  const dirty = makeRoot();
  put(dirty, 'src/app.js', '// the ' + j('Ow', 'ner') + ' wanted this\n');
  const parent = tempDir();
  const r = run(dirty, join(parent, 'p'));
  assert.equal(r.status, 1);
  assert.match(r.stdout + r.stderr, /nothing was written/i);
  assert.deepEqual(readdirSync(parent), [], 'neither --out nor a partial folder is left');
  // an existing empty --out stays empty
  const empty = join(tempDir(), 'e');
  mkdirSync(empty);
  const r2 = run(dirty, empty);
  assert.equal(r2.status, 1);
  assert.deepEqual(readdirSync(empty), []);
  // an error part-way (a forbidden path found after the copy) leaves nothing either
  const bad = makeRoot();
  put(bad, 'site/AGENTS.md', 'x\n');
  const p3 = tempDir();
  const r3 = run(bad, join(p3, 'p'));
  assert.equal(r3.status, 1);
  assert.match(r3.stderr, /forbidden path/);
  assert.match(r3.stderr, /nothing was written/);
  assert.deepEqual(readdirSync(p3), []);
  // --report-only still writes the folder
  const p4 = tempDir();
  assert.equal(run(dirty, join(p4, 'p'), ['--report-only']).status, 0);
  assert.ok(existsSync(join(p4, 'p', 'src', 'app.js')) && noPartial(p4));
  // and a clean export lands in an existing empty --out
  const e2 = join(tempDir(), 'e');
  mkdirSync(e2);
  assert.equal(run(makeRoot(), e2).status, 0);
  assert.ok(existsSync(join(e2, 'README.md')));
});

gtest('finding 4: a name beginning with a dot is never copied; node_modules neither; docs/.nojekyll is still written', () => {
  const root = makeRoot();
  put(root, 'src/.env', 'API_TOKEN=x\n');
  put(root, 'public/.npmrc', 'x\n');
  put(root, 'tools/.github/workflows/ci.yml', 'x\n');
  put(root, 'site/.secret', 'x\n');
  put(root, 'tests/.hidden/a.js', '// x\n');
  const out = join(tempDir(), 'p');
  assert.equal(run(root, out).status, 0);
  const files = listFiles(out);
  assert.deepEqual(files.filter(f => f.split('/').some(seg => seg.startsWith('.') && f !== 'docs/.nojekyll')), []);
  assert.ok(files.includes('docs/.nojekyll'));
  assert.ok(!files.some(f => f.includes('node_modules')));
});

gtest('finding 6, through the tool: the forbidden paths are refused at any depth', () => {
  for (const rel of ['site/docs/decisions/x.md', 'public/docs/trial-screens/a.md', 'tools/a/docs/trial-findings.md', 'src/docs/format-v2-design.md', 'site/docs/product-page-2026-12-12.md', 'tests/x/builds/y.md', 'src/AGENTS.md']) {
    const root = makeRoot();
    put(root, rel, 'x\n');
    const parent = tempDir();
    const r = run(root, join(parent, 'p'));
    assert.equal(r.status, 1, rel);
    assert.match(r.stderr, /forbidden path/, rel);
    assert.deepEqual(readdirSync(parent), [], rel);
  }
});

test('finding 6: assertNothingForbidden refuses them at any depth, and lets other names pass', () => {
  const d = tempDir();
  put(d, 'a/b/docs/decisions/c.md', 'x\n');
  assert.throws(() => assertNothingForbidden(d), /forbidden path/);
  const fine = tempDir();
  put(fine, 'docs/decision/c.md', 'x\n');
  put(fine, 'docs/design/c.md', 'x\n');
  assertNothingForbidden(fine);
});

test('finding 8: an address is a hit unless it is at a reserved example domain; "noreply" gets no exception', () => {
  const nr = 'noreply@';
  assert.deepEqual(scanText('x.md', nr + 'anthropic.com').map(h => h.rule), ['email']);
  assert.deepEqual(scanText('x.md', nr + 'internal.corp.test').map(h => h.rule), ['email']);
  assert.deepEqual(scanText('x.md', nr + 'example.com and ada@example.org and x@sample.invalid'), []);
});

test('finding 9: in an html file a name or address split by a tag or written as character references is found, once, with its line', () => {
  const html = (body) => '<!DOCTYPE html>\n<p>fine</p>\n' + body + '\n';
  const split = scanText('docs/p.html', html(j('Elea', '<span>nor</span>') + ' ok'));
  assert.deepEqual(split.map(h => [h.line, h.rule]), [[3, 'personal-name']]);
  const refs = [
    'me&#64;' + 'private-person.com', 'me&#x40;' + 'private-person.com', 'me&commat;' + 'private-person.com', 'me&#X40;' + 'private-person.com'
  ];
  for (const t of refs) assert.deepEqual(scanText('docs/p.html', html('<p>' + t + '</p>')).map(h => [h.line, h.rule]), [[3, 'email']], t);
  assert.deepEqual(scanText('docs/p.html', html(j('/mnt', '/user') + '&period;x')).map(h => [h.line, h.rule]), [[3, 'server-path']]);
  assert.deepEqual(scanText('docs/p.html', html('&#' + j('69') + ';' + 'leanor')).map(h => h.rule), ['personal-name']);
  // not reported twice when the plain text shows it too
  assert.equal(scanText('docs/p.html', html('<b>' + j('Elea', 'nor') + '</b>')).length, 1);
  // a non-html file is not decoded
  assert.deepEqual(scanText('src/p.js', 'me&#64;' + 'private-person.com'), []);
  // the exemption of the frozen folder covers this pass too, and only the role words
  const words = j('Ow', '<i>ner</i>') + ' and ' + j('Dir', '&#101;ctor');
  assert.deepEqual(scanText('tests/fixtures/earlier/a/x.html', html(words)), []);
  assert.deepEqual(scanText('docs/x.html', html(words)).map(h => h.rule), ['role-word', 'role-word']);
  assert.deepEqual(scanText('tests/fixtures/earlier/a/x.html', html(j('Elea', '<i>nor</i>'))).map(h => h.rule), ['personal-name']);
});

// ---- review round 2 ----------------------------------------------------------------------------------
test('round 2 A: a name or address hidden by a reference without a semicolon, an attribute value or a tag with a line break is found, on its true line', () => {
  const pre = '<!DOCTYPE html>\n<p>fine</p>\n';
  const cases = [
    ['decimal, no semicolon, inside', 'docs/p.html', j('Elea', '&#110', 'or'), 'personal-name', 3],
    ['decimal, no semicolon, first', 'docs/p.html', j('&#69', 'leanor'), 'personal-name', 3],
    ['an address with &#64 and no semicolon', 'docs/p.html', 'alice&#64' + 'real-company.test', 'email', 3],
    ['hex, no semicolon', 'docs/p.html', 'alice&#x40' + 'real-company.test', 'email', 3],
    ['a tag with a line break inside', 'docs/p.html', j('Elea', '<span\n>', 'nor</span>'), 'personal-name', 3],
    ['an attribute value', 'docs/p.html', j('<p title="&#69;', 'leanor">x</p>'), 'personal-name', 3],
    ['a README.md', 'README.md', j('&#69;', 'leanor'), 'personal-name', 3],
    ['a SECURITY.md with a tag between', 'SECURITY.md', j('Ow', '<b>ner</b>'), 'role-word', 3]
  ];
  for (const [what, file, body, rule, line] of cases) {
    const hits = scanText(file, pre + body + '\nlast\n');
    assert.deepEqual(hits.map(h => [h.line, h.rule]), [[line, rule]], what);
  }
  // not for other kinds of file, and a word a tag does not split is reported once
  assert.deepEqual(scanText('src/a.js', j('&#69;', 'leanor')), []);
  assert.equal(scanText('README.md', j('Elea', 'nor')).length, 1);
  // the frozen folder: role words are exempt in these passes too, nothing else
  assert.deepEqual(scanText('tests/fixtures/earlier/a/x.html', j('Ow', '&#110', 'er')), []);
  assert.deepEqual(scanText('tests/fixtures/earlier/a/x.html', j('&#69', 'leanor')).map(h => h.rule), ['personal-name']);
});

// ---- the list of files comes from git ----------------------------------------------------------------
// A tracked made-up tree, so that a later change can be left uncommitted.
function gitRoot() { const r = makeRoot(); assert.ok(commitAll(r)); return r; }
const names = (out) => listFiles(out);

gtest('item F: an untracked or ignored file under a source folder is never copied, the export goes ahead, and one line says how many were left out', () => {
  const r = gitRoot();
  put(r, 'src/untracked.md', 'backup phrase: river stone lamp\n');
  put(r, 'src/private.md', 'ignored one\n');
  put(r, '.gitignore', 'src/private.md\n');
  const out = join(tempDir(), 'p');
  const res = run(r, out, [], true);
  assert.equal(res.status, 0, res.stderr);
  assert.ok(!names(out).includes('src/untracked.md') && !names(out).includes('src/private.md'));
  assert.ok(names(out).includes('src/app.js'));
  assert.match(res.stdout, /2 untracked or ignored file\(s\) under the source paths were left out/);
  // nothing left out: no such line
  const r2 = gitRoot();
  assert.doesNotMatch(run(r2, join(tempDir(), 'q'), [], true).stdout, /left out/);
});

gtest('item F: a tracked source file that differs from its commit is refused and named (unless --allow-uncommitted); so is an assume-unchanged one', () => {
  const r = gitRoot();
  put(r, 'src/app.js', '// changed after the commit\n');
  const o = join(tempDir(), 'p');
  const bad = run(r, o, [], true);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /src\/app\.js/);
  assert.match(bad.stderr, /commit them first/);
  assert.ok(!existsSync(o));
  const warn = run(r, o, ['--allow-uncommitted'], true);
  assert.equal(warn.status, 0, warn.stderr);
  assert.match(warn.stderr, /WARNING/);
  assert.equal(readFileSync(join(o, 'src', 'app.js'), 'utf8'), '// changed after the commit\n');
  for (const [flag, word] of [['--assume-unchanged', 'assume-unchanged'], ['--skip-worktree', 'skip-worktree']]) {
    const q = gitRoot();
    assert.equal(git(q, 'update-index', flag, 'src/app.js').status, 0);
    put(q, 'src/app.js', '// changed behind git\n');
    const res = run(q, join(tempDir(), 'p'), [], true);
    assert.equal(res.status, 1, word);
    assert.match(res.stderr, new RegExp(word + ' src/app\\.js'));
    assert.deepEqual(uncommittedSources(q), ['modified src/app.js', word + ' src/app.js']);
  }
});

gtest('item F: a folder that is not in a git work tree is refused: there is no walking of folders', () => {
  const r = makeRoot(); // plain files, no repository
  assert.equal(uncommittedSources(r), null);
  assert.throws(() => selectSources(r), /not inside a git work tree/);
  const o = join(tempDir(), 'p');
  const res = run(r, o, [], true);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /not inside a git work tree/);
  assert.match(res.stderr, /Nothing was written/);
  assert.ok(!existsSync(o));
  assert.throws(() => exportPublic({ root: r, org: ORG, date: DATE, out: o }), /not inside a git work tree/);
});

gtest('item F: only tracked files on the allowlist are copied; a tracked symbolic link, a tracked file that is not tracked at all but needed, and a tracked dot-file each behave as said', () => {
  const r = gitRoot();
  const sel = selectSources(r);
  assert.ok(sel.files.every(f => !f.from.split('/').some(x => x.startsWith('.') || x === 'node_modules')));
  assert.ok(!sel.files.some(f => /^(builds|docs\/decisions)\//.test(f.from) || f.from === 'AGENTS.md' || f.from === 'notes.txt'));
  assert.ok(sel.files.some(f => f.from === 'docs/crypto-design.md' && f.to === 'design/crypto-design.md'));
  // a needed file that git does not track
  const m = gitRoot();
  assert.equal(git(m, 'rm', '-q', '--cached', 'package.json').status, 0);
  assert.throws(() => selectSources(m), /not tracked by git: package\.json/);
  // a tracked symbolic link stops the export
  const l = makeRoot();
  symlinkSync('/etc/hostname', join(l, 'src', 'link.txt'));
  assert.ok(commitAll(l));
  assert.throws(() => exportPublic({ root: l, org: ORG, date: DATE, out: join(tempDir(), 'p') }), /symbolic link/);
});

gtest('item D: when git cannot answer, the command line refuses; only "not a repository" is not a refusal of its own kind', () => {
  // a repository git cannot read (a version it does not know): not a "not a git repository" answer
  const r = gitRoot();
  const cfg = join(r, '.git', 'config');
  writeFileSync(cfg, readFileSync(cfg, 'utf8').replace(/repositoryformatversion\s*=\s*\d+/, 'repositoryformatversion = 99'));
  for (const extra of [[], ['--allow-uncommitted']]) {
    const o = join(tempDir(), 'p');
    const bad = run(r, o, extra, true);
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /could not be read/);
    assert.ok(!existsSync(o));
  }
  assert.throws(() => uncommittedSources(r), (e) => e.gitUnreadable === true);
  assert.throws(() => selectSources(r), (e) => e.gitUnreadable === true);
});

test('item D: git that cannot be started is a refusal (nothing written, even with --allow-uncommitted)', () => {
  const root = tempDir();
  const env = { ...process.env, PATH: '' };
  for (const extra of [[], ['--allow-uncommitted']]) {
    const out = join(tempDir(), 'p');
    const bad = spawnSync(process.execPath, [TOOL, '--root', root, '--org', ORG, '--date', DATE, '--out', out, ...extra], { encoding: 'utf8', env });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /could not be read/);
    assert.match(bad.stderr, /Nothing was written/);
    assert.ok(!existsSync(out));
  }
});

gtest('item E: git is run clean: another repository named by GIT_DIR is not consulted, and a command in the repository\'s own configuration is not run', () => {
  const r = gitRoot();
  const marker = join(tempDir(), 'ran');
  const cfg = join(r, '.git', 'config');
  writeFileSync(cfg, readFileSync(cfg, 'utf8') + '[core]\n\tfsmonitor = touch ' + marker + '\n');
  const other = gitRoot();
  put(other, 'src/app.js', '// dirty elsewhere\n');
  const env = { ...process.env, GIT_DIR: join(other, '.git'), GIT_WORK_TREE: other };
  const res = spawnSync(process.execPath, [TOOL, '--root', r, '--org', ORG, '--date', DATE, '--out', join(tempDir(), 'p')], { encoding: 'utf8', env });
  assert.equal(res.status, 0, res.stderr);
  assert.doesNotMatch(res.stderr, /src\/app\.js/, 'the status of the repository named by GIT_DIR was not used');
  assert.ok(!existsSync(marker), 'core.fsmonitor was not run');
  assert.deepEqual(uncommittedSources(r), []);
});

// ---- --compare ----------------------------------------------------------------------------------------
test('item G: compareCopies and its listing: new, changed and removed files, sorted, with a count line; a top-level .git is skipped; the earlier folder is only read', () => {
  const a = tempDir(), b = tempDir();
  put(a, 'same.md', 's\n'); put(a, 'changed.md', 'new\n'); put(a, 'z-new.md', 'n\n'); put(a, 'a-new.md', 'n\n');
  put(b, 'same.md', 's\n'); put(b, 'changed.md', 'old\n'); put(b, 'gone.md', 'g\n'); put(b, '.git/HEAD', 'ref\n'); put(b, 'sub/.git/x', 'x\n');
  const before = listFiles(b).map(f => [f, readFileSync(join(b, f), 'utf8')]);
  const c = compareCopies(a, b);
  assert.deepEqual(c, { added: ['a-new.md', 'z-new.md'], changed: ['changed.md'], removed: ['gone.md', 'sub/.git/x'], same: 1 });
  assert.equal(formatComparison(c), 'New files (2)\na-new.md\nz-new.md\n\nChanged files (1)\nchanged.md\n\nRemoved files (2)\ngone.md\nsub/.git/x\n\n2 new, 1 changed, 2 removed, 1 unchanged.');
  assert.deepEqual(listFiles(b).map(f => [f, readFileSync(join(b, f), 'utf8')]), before, 'nothing written or deleted in the earlier folder');
});

gtest('item G: --compare prints the three lists after a successful export; without it, every file is listed as new; the earlier folder must not be --out or inside it', () => {
  const r = gitRoot();
  const first = join(tempDir(), 'first');
  const r1 = run(r, first);
  assert.equal(r1.status, 0, r1.stderr);
  assert.match(r1.stdout, /No earlier copy given: all \d+ files are new\.\n/);
  const listed = r1.stdout.split('No earlier copy given')[1].split('\n').slice(1).filter(Boolean);
  assert.deepEqual(listed, listFiles(first), 'the full sorted list');
  // change one file, add one, drop one; export again against the first copy
  put(r, 'src/app.js', '// a changed app\n');
  put(r, 'src/extra.js', '// extra\n');
  assert.equal(git(r, 'rm', '-q', 'tools/build.mjs').status, 0);
  const second = join(tempDir(), 'second');
  const r2 = run(r, second, ['--compare', first]);
  assert.equal(r2.status, 0, r2.stderr);
  assert.match(r2.stdout, /New files \(1\)\nsrc\/extra\.js\n/);
  assert.match(r2.stdout, /Changed files \(1\)\nsrc\/app\.js\n/);
  assert.match(r2.stdout, /Removed files \(1\)\ntools\/build\.mjs\n/);
  assert.match(r2.stdout, /1 new, 1 changed, 1 removed, \d+ unchanged\./);
  assert.ok(existsSync(join(first, 'tools', 'build.mjs')), 'the earlier folder was not touched');
  // a compare folder that is --out, or inside it, is refused before anything is written
  const outX = join(tempDir(), 'o');
  mkdirSync(outX);
  const same = run(r, outX, ['--compare', outX]);
  assert.equal(same.status, 1);
  assert.match(same.stderr, /--compare must not be --out or inside it/);
  const inside = run(r, outX, ['--compare', join(outX, 'docs')]);
  assert.equal(inside.status, 1);
  assert.match(inside.stderr, /--compare must not be --out or inside it/);
  assert.deepEqual(readdirSync(outX), []);
});

// ---- round 3: the differs-from-commit check reads no working file through git ------------------------
gtest('round 3 item 2: a file only touched (same bytes) is not reported, and the index is byte for byte the same after the command line ran', () => {
  const r = gitRoot();
  const index = () => readFileSync(join(r, '.git', 'index'));
  const before = index();
  const when = new Date(Date.now() + 3600 * 1000);
  utimesSync(join(r, 'src', 'app.js'), when, when);
  assert.deepEqual(uncommittedSources(r), []);
  const res = run(r, join(tempDir(), 'p'), [], true);
  assert.equal(res.status, 0, res.stderr);
  assert.ok(index().equals(before), 'the index is byte for byte the same');
  // refusing leaves it alone too
  put(r, 'src/app.js', '// changed\n');
  const bad = run(r, join(tempDir(), 'q'), [], true);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /modified src\/app\.js/);
  assert.ok(index().equals(before));
});

gtest('round 3 item 2: a modified, a staged, a missing and a linked tracked file are each reported by name', () => {
  const r = gitRoot();
  put(r, 'src/app.js', '// changed\n');
  rmSync(join(r, 'tools', 'build.mjs'));
  rmSync(join(r, 'tests', 'core.test.mjs'));
  symlinkSync('/etc/hostname', join(r, 'tests', 'core.test.mjs'));
  put(r, 'package.json', '{"name":"staged"}\n');
  assert.equal(git(r, 'add', 'package.json').status, 0);
  put(r, 'package.json', '{"name":"staged"}\n'); // staged, working copy equal to the index
  const got = uncommittedSources(r);
  assert.deepEqual(got.sort(), ['modified src/app.js', 'missing tools/build.mjs', 'symbolic link tests/core.test.mjs', 'staged package.json'].sort());
});

gtest('round 3 item 2: a clean filter named in the repository\'s configuration is never run by the check or the export, with a modified and with an unmodified tree', () => {
  for (const modify of [false, true]) {
    const r = makeRoot();
    put(r, '.gitattributes', '* filter=trap\n');
    assert.ok(commitAll(r));
    const marker = join(tempDir(), 'trap-ran');
    const cfg = join(r, '.git', 'config');
    writeFileSync(cfg, readFileSync(cfg, 'utf8') + '[filter "trap"]\n\tclean = touch ' + marker + '\n\tsmudge = touch ' + marker + '\n');
    if (modify) put(r, 'src/app.js', '// changed\n');
    const o = join(tempDir(), 'p');
    const res = run(r, o, modify ? ['--allow-uncommitted'] : [], true);
    assert.equal(res.status, 0, res.stderr);
    assert.ok(!existsSync(marker), 'the filter did not run (modified: ' + modify + ')');
    uncommittedSources(r);
    assert.ok(!existsSync(marker));
  }
});
