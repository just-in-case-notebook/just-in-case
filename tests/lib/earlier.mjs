// Real page files of the earlier builds, for "an earlier notebook opens" (step 6b item 3).
// Each earlier build's blank page is taken, exactly as that build put it in dist/, from the frozen
// copy under tests/fixtures/earlier/<commit>/<path> (written by tools/freeze-earlier.mjs from
// `git show <commit>:<path>`, so the tests need no git history: the public copy has none), and a
// filled notebook file is made from it exactly as that build saved one: that build's own
// src/page.js (assemblePage) and src/core.js (createVault at its default iterations, encodePayload,
// sealVault), on the page's own parts (what its readPageParts read: the CSP, the style, the script).
// All data is made up (tests/fixtures/step3-sample.mjs, step5-sample.mjs and the trial shape below).
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const FROZEN_DIR = join(ROOT, 'tests', 'fixtures', 'earlier');

export const EARLIER = [
  { key: 'trial', label: 'the trial', commit: 'fdc88aa' },
  { key: 'step3', label: 'step 3', commit: '045214b' },
  { key: 'step5', label: 'step 5', commit: '3df71f9' },
  { key: 'step6', label: 'step 6', commit: '2eb4881' }
];

// The builds after step 6 and before file format version 2 (each one a blank copy the project sent
// out): their notebooks are version 1 in today's shape, in a page file that build saved.
export const LATER = [
  { key: 'step6b', label: 'step 6b', commit: 'de0bd76' },
  { key: 'step6c', label: 'step 6c', commit: '467485b' },
  { key: 'step6d', label: 'step 6d', commit: '5910d2a' }
];

// The blank page each earlier build shipped had this name in dist/ (from step 6b on, the second).
export const EARLIER_DIST_NAME = 'Open Just In Case.html';
export const BLANK_DIST_NAME = 'Just In Case (blank copy).html';

// The build before file format version 2 (172430b, the step 6d audit fixes): the last one that made
// version 1 notebooks (tests/lib/v1.mjs).
export const V1_COMMIT = '172430b';

// Every (commit, path) the tests read from an earlier build. The freeze script writes these, the
// tests read these, and tests/earlier-frozen.test.mjs compares them with git. One place.
export const FROZEN = [
  ...EARLIER.flatMap((b) => [
    { commit: b.commit, path: 'src/page.js' },
    { commit: b.commit, path: 'src/core.js' },
    { commit: b.commit, path: 'dist/' + EARLIER_DIST_NAME }
  ]),
  ...LATER.flatMap((b) => [
    { commit: b.commit, path: 'src/page.js' },
    { commit: b.commit, path: 'src/core.js' },
    { commit: b.commit, path: 'src/notebook.js' },
    { commit: b.commit, path: 'dist/' + BLANK_DIST_NAME }
  ]),
  { commit: V1_COMMIT, path: 'src/core.js' },
  { commit: V1_COMMIT, path: 'dist/' + BLANK_DIST_NAME }
];

export function frozenFile(commit, path) {
  return join(FROZEN_DIR, commit, ...path.split('/'));
}

// The exact bytes of `git show <commit>:<path>`, read from the frozen copy. No git is used.
export function frozen(commit, path) {
  const f = frozenFile(commit, path);
  if (!existsSync(f)) throw new Error('missing frozen file ' + f + ' (' + commit + ':' + path + '): run `node tools/freeze-earlier.mjs`');
  return readFileSync(f);
}

// What the page reads from itself before it saves (src/storage.js, readPageParts), done on the text.
export function partsOfPage(text) {
  return {
    csp: text.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/)[1],
    css: text.match(/<style id="jic-style">([\s\S]*?)<\/style>/)[1],
    js: text.match(/<script id="jic-app">([\s\S]*?)<\/script>/)[1]
  };
}

// One earlier build: its blank page (text), its parts, and its own assemblePage and core.
export async function earlierBuild(commit, dir) {
  const d = join(dir, 'build-' + commit);
  mkdirSync(d, { recursive: true });
  for (const m of ['page.js', 'core.js']) writeFileSync(join(d, m.replace('.js', '.mjs')), frozen(commit, 'src/' + m));
  const page = await import(pathToFileURL(join(d, 'page.mjs')).href);
  const core = await import(pathToFileURL(join(d, 'core.mjs')).href);
  const later = LATER.some((b) => b.commit === commit);
  const blank = frozen(commit, 'dist/' + (later ? BLANK_DIST_NAME : EARLIER_DIST_NAME)).toString('utf8');
  const parts = partsOfPage(blank);
  // That build's own src/notebook.js, loaded only when asked for (the trial build had none).
  const notebook = () => {
    writeFileSync(join(d, 'notebook.mjs'), frozen(commit, 'src/notebook.js'));
    return import(pathToFileURL(join(d, 'notebook.mjs')).href);
  };
  return { commit, blank, parts, assemblePage: page.assemblePage, core, notebook };
}

// A filled notebook file as that build saved it. Returns its text, the recovery key and the vault.
export async function filledPage(build, password, data, files) {
  const { session, recoveryKey } = await build.core.createVault(password);
  const vault = await build.core.sealVault(session, build.core.encodePayload(data, files));
  return { text: build.assemblePage(build.parts, vault), recoveryKey, vault };
}

// A notebook in the trial build's shape (fdc88aa: only people and attachments; a person had a
// name, who they are and a phone; a document its name, type, size and the date it was added).
export const TRIAL_NOTE = Buffer.from('A made-up example note for the test.');
export const TRIAL_DATA = {
  people: [
    { id: 't1', name: 'Tess Example', role: 'Sister (made up)', phone: '555-0111' },
    { id: 't2', name: 'Dr. Tom Sample', role: 'Doctor (made up)', phone: '555-0112' }
  ],
  attachments: [{ id: 'f1', name: 'example-note.txt', type: 'text/plain', size: TRIAL_NOTE.length, added: '2026-12-01' }]
};
