// Step 6d in Node: the whole-file security audit's fixes that need no browser (builds/BUILD_PLAN.md,
// step 6d). Malformed notebooks (C1), the limit on attached copies (F1), the Save target checked by
// size before it is read (F2) and the cleaned file name of "Save a copy" (F3). The password rules
// and the base64 check (A, B) are in tests/core.test.mjs; the page itself in tests/browser.test.mjs.
// JIC_SRC points the tests at another copy of src/ (for example the pre-fix code).
// All data, names and passwords are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.JIC_SRC ? pathToFileURL(process.env.JIC_SRC.replace(/\/?$/, '/')).href : new URL('../src/', import.meta.url).href;
const nb = await import(SRC + 'notebook.js');
const storage = await import(SRC + 'storage.js');
const core = await import(SRC + 'core.js');
const { partsOfPage } = await import('./lib/earlier.mjs');
const { HTML_NAME } = await import('../tools/build.mjs');
const { newV2 } = await import('./lib/v2.mjs');

const PW = 'purple elephant tuesday morning';
const POISON = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf', '__defineGetter__'];

// ---- C1: a key that comes from notebook data never finds a member of Object.prototype.
test('step 6d C1: "__proto__", "constructor", "toString" and "hasOwnProperty" as kinds, categories, ids, step keys and fact keys: normalizeData does not throw, and nothing odd comes out', () => {
  for (const k of POISON) {
    const raw = JSON.parse(JSON.stringify({
      // step 3's money cards (no category): the kind goes through MONEY_KIND_MAP
      money: [{ institution: 'Example Bank', kind: k }, { id: k, category: k, institution: 'Example Credit Union' }],
      people: [{ id: k, category: k, name: 'Ada Example' }],
      online: [{ id: k + '-2', category: k, site: 'Example Mail' }],
      attachments: [{ id: k + '-3', category: k, name: 'example.pdf', size: 10 }],
      home: [{ item: 'Example cottage', details: k }],
      steps: [k, 'obituary'],
      none: [k, 'money/' + k, 'pets'],
      walkthrough: { state: 'finished', answers: { [k]: 'yes', pets: 'no' } },
      walkthroughNone: [k, 'pets']
    }));
    const d = nb.normalizeData(raw);
    // The step-3 card with this kind: Money, "Other", the old wording kept in the notes.
    const old = d.money.find((c) => c.institution === 'Example Bank');
    assert.ok(old, k + ': the step-3 card is kept');
    assert.equal(old.category, 'Other', k);
    assert.equal(old.notes, 'Was listed as: ' + k, k);
    // Categories and ids are kept as plain strings; nothing is looked up from Object.prototype.
    assert.equal(d.people[0].id, k);
    assert.equal(d.people[0].category, k);
    assert.equal(d.money.find((c) => c.institution === 'Example Credit Union').category, k);
    assert.deepEqual(d.steps, ['obituary'], k + ': an unknown step key is dropped');
    assert.deepEqual(d.walkthrough.answers, { pets: 'no' }, k + ': an unknown fact key is dropped');
    assert.deepEqual(d.walkthroughNone, ['pets'], k);
    for (const c of [...d.people, ...d.money, ...d.online, ...d.attachments, ...d.property]) {
      assert.equal(Object.getPrototypeOf(c), Object.prototype, k + ': an entry is a plain object');
      for (const v of Object.values(c)) assert.ok(typeof v === 'string' || typeof v === 'number', k + ': every value is plain: ' + typeof v);
    }
    // Reading twice changes nothing, and the rest of the notebook code takes it.
    assert.deepEqual(nb.normalizeData(JSON.parse(JSON.stringify(d))), d, k + ': reading twice changes nothing');
    const list = nb.checklist(d);
    assert.ok(Number.isInteger(list.done) && Number.isInteger(list.total), k);
    for (const p of list.parts) for (const r of p.rows) assert.ok(r.hint === undefined || typeof r.hint === 'string', k + ': a hint is text');
    assert.ok(Array.isArray(nb.setAsideRows({ [k]: 'no' }, d)), k);
    const applied = nb.applyWalkthrough(d, JSON.parse('{"' + k + '":"no","pets":"no"}'));
    assert.ok(applied.walkthroughNone.every((id) => typeof id === 'string'), k);
    assert.equal(typeof nb.searchNotebook(d, k).count, 'number', k);
    nb.nextPart(d);
    nb.isEarlierShape(raw);
  }
  // A step-3 money card's kind from Object.prototype went straight to the lookup before: pinned here.
  assert.doesNotThrow(() => nb.normalizeData({ money: [{ institution: 'x', kind: '__proto__' }] }));
});

test('step 6d C1: a field named "__proto__" in an entry or in About me does not change what the entry is', () => {
  const raw = JSON.parse('{"people":[{"id":"p1","name":"Ada Example","__proto__":{"name":"Injected","role":"Injected"}}],' +
    '"money":[{"institution":"Example Bank","kind":"Pension","__proto__":{"category":"Injected"}}],' +
    '"home":[{"item":"Example cottage","__proto__":{"what":"Injected"}}],' +
    '"about":{"name":"Ada Example","__proto__":{"ssn":"000-00-0000"}}}');
  const d = nb.normalizeData(raw);
  const p = d.people[0];
  assert.equal(Object.getPrototypeOf(p), Object.prototype);
  assert.equal(p.name, 'Ada Example');
  assert.equal(p.role, '');
  assert.equal(Object.getPrototypeOf(d.money[0]), Object.prototype);
  assert.equal(d.money[0].category, 'Pension');
  assert.equal(d.property[0].what, 'Example cottage');
  assert.equal(Object.getPrototypeOf(d.about), Object.prototype);
  assert.equal(d.about.ssn, '', 'nothing comes in by way of the prototype');
  assert.equal(JSON.stringify(d).includes('Injected'), false);
});

// ---- F1: the limit on attached copies.
test('step 6d F1: attached copies may hold 200 MB in all; the check takes the size alone (nothing is read)', () => {
  assert.equal(nb.MAX_ATTACHED_BYTES, 200 * 1024 * 1024);
  const M = nb.MAX_ATTACHED_BYTES;
  assert.equal(nb.roomToAttach(0, M), true, 'exactly the limit');
  assert.equal(nb.roomToAttach(0, M + 1), false);
  assert.equal(nb.roomToAttach(M - 1000, 1000), true);
  assert.equal(nb.roomToAttach(M - 1000, 1001), false, 'the copies already held count');
  for (const bad of [undefined, NaN, -1, 1.5, Infinity, '10']) assert.equal(nb.roomToAttach(0, bad), false, 'size ' + String(bad));
  // The page checks before it reads: in src/app.js the check comes before arrayBuffer().
  const app = readFileSync(join(ROOT, 'src', 'app.js'), 'utf8');
  const fn = app.slice(app.indexOf('async function onAttach'), app.indexOf('function currentPayload'));
  assert.ok(fn.indexOf('roomToAttach(') > 0 && fn.indexOf('roomToAttach(') < fn.indexOf('arrayBuffer()'), 'the size is checked before the file is read');
});

// ---- F2: a direct Save checks the chosen file's size before reading it.
test('step 6d F2: a Save target larger than MAX_PAGE_BYTES is refused as "not ours" before any of it is read, and nothing is written', async () => {
  const blank = readFileSync(join(ROOT, 'dist', HTML_NAME), 'utf8');
  const parts = partsOfPage(blank);
  // Step 6e: a notebook made by this build is version 2 (tests/lib/v2.mjs).
  const { session, text: vault } = await newV2(PW, { people: [{ id: 'p1', name: 'Ada Example' }], attachments: [] });
  const drive = { reads: 0, writes: 0 };
  const huge = (size) => {
    globalThis.window = {
      isSecureContext: true,
      showSaveFilePicker: async () => ({
        name: 'Open Just In Case.html',
        // A blank page's text, but a size larger than any page this tool writes.
        getFile: async () => ({ size, text: async () => { drive.reads++; return blank; } }),
        createWritable: async () => ({ write: async () => {}, close: async () => { drive.writes++; } })
      })
    };
    return storage.createStore({ parts, forceDownload: false });
  };
  try {
    const store = huge(storage.MAX_PAGE_BYTES + 1);
    await assert.rejects(store.save(vault, session.header.vaultId, null), (e) => e instanceof storage.StoreError && e.code === 'notours');
    assert.equal(drive.reads, 0, 'the file was not read');
    assert.equal(drive.writes, 0, 'nothing was written');
    // At the limit it is read and, being a blank page, written as before.
    const ok = huge(storage.MAX_PAGE_BYTES);
    const r = await ok.save(vault, session.header.vaultId, null);
    assert.equal(r.route, 'direct');
    assert.equal(drive.reads, 1);
    assert.equal(drive.writes, 1);
  } finally {
    delete globalThis.window;
  }
});

// ---- F3: "Save a copy to this computer" cleans the file name.
test('step 6d F3: the file name of a saved copy has no control or direction characters; an empty result is "document"', () => {
  const cases = [
    ['Will (example).pdf', 'Will (example).pdf'],
    ['Example‮fdp.exe', 'Examplefdp.exe'],
    ['‎‏A‪‫‬‭‮B⁦⁧⁨⁩C', 'ABC'],
    ['bad\u0000name\u0007\u001f\u007f\u0085\u009f.txt', 'badname.txt'],
    ['line\nbreak\ttab.txt', 'linebreaktab.txt'],
    ['‮⁦', 'document'],
    ['', 'document'],
    ['   ', 'document'],
    [undefined, 'document'],
    ['café notes.txt', 'café notes.txt']
  ];
  for (const [given, want] of cases) assert.equal(nb.cleanFileName(given), want, JSON.stringify(given));
  const app = readFileSync(join(ROOT, 'src', 'app.js'), 'utf8');
  assert.match(app, /const name = cleanFileName\(c\.name\);[^\n]*\n\s*downloadFile\(bytes, name,/, 'the page saves the copy under the cleaned name');
});
