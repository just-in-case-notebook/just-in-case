// Step 6f, the paper copy, in Node (no browser): the sheet's description (src/notebook.js paperModel)
// and the built page's plain paragraph. The page's own screens are tested in tests/browser.test.mjs.
// Items 1 to 5 and 8 of "What the tests must prove" in docs/paper-copy-and-keeping-safe.md.
// Which fields are sensitive comes only from the `sealed: true` flags (eachSealedSlot): no field name is
// listed here. Every name and value is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  CARD_SECTIONS, ALL_PARTS, normalizeData, eachSealedSlot, splitSealed, paperChoices, paperModel, IN_LOCKED_WORDS, RK_PLACE,
  sealedFields, ABOUT, PAPER_MISSING, PAPER_STEPS
} from '../src/notebook.js';
import { buildHtml, START_CHECK } from '../tools/build.mjs';
import { OLD_BROWSER_ID, OLD_BROWSER_WORDS } from '../src/page.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATE = '2026-12-13';
const secretOf = (place) => 'SECRET<' + place + '>';
const COPY_BYTES = new TextEncoder().encode('ATTACHED-COPY-BYTES-9917');

// A notebook with, in every part that has sealed fields, one entry holding every sealed value and one
// holding none; a document with an attached copy and one without; About me with its sealed values.
function made() {
  const raw = { about: {}, start: 'Call Ada Example first.', wishes: 'A quiet funeral.' };
  const files = new Map();
  for (const sec of CARD_SECTIONS) {
    const title = sec.fields[0].name;
    const withAll = { id: sec.key + '-1', [title]: 'Full ' + sec.key, notes: 'Notes of ' + sec.key };
    const empty = { id: sec.key + '-2', [title]: 'Empty ' + sec.key };
    if (sec.categories) { withAll.category = sec.categories[0]; empty.category = sec.categories[0]; }
    for (const f of sealedFields(sec)) withAll[f.name] = secretOf(sec.key + '/' + withAll.id + '/' + f.name);
    if (sec.files) { withAll.where = 'With the lawyer, Sam Sample'; files.set(withAll.id, COPY_BYTES); }
    raw[sec.key] = [withAll, empty];
  }
  const data = normalizeData(raw);
  data.about.name = 'Grace Example';
  eachSealedSlot(data, (place, kind, sec, entry, f) => { if (kind === 'about') entry[f.name] = secretOf(place); });
  data.steps = ['death-certificates'];
  return { data, files };
}
const ALL = (data) => new Set(paperChoices(data, null).map((c) => c.key));

// The three states of a notebook: version 1 (every value in the page), version 2 with the inner lock
// closed (the values are in the inner part: the page has the outer data and the list `has`), and
// version 2 with it open (every value in the page again).
function states() {
  const { data, files } = made();
  const split = splitSealed(data, files);
  return {
    'version 1': { data, files, has: null },
    'version 2, inner lock closed': { data: normalizeData(split.data), files: new Map(), has: new Set(split.inner.has) },
    'version 2, inner lock open': { data, files, has: null }
  };
}
const sealedValues = () => {
  const { data, files } = made();
  const out = [];
  eachSealedSlot(data, (place, kind, sec, entry, f) => { if (kind !== 'file' && entry[f.name] !== '') out.push([place, entry[f.name]]); });
  return { out, files };
};
const textOf = (m) => JSON.stringify(m);

test('step 6f item 1: without passwords and numbers, no sealed value and no attached byte is anywhere in the sheet, in a version 1 notebook, a version 2 one with the inner lock closed, and one with it open', () => {
  const { out } = sealedValues();
  assert.ok(out.length >= 8, 'the sample holds sealed values to look for: ' + out.length);
  for (const [name, st] of Object.entries(states())) {
    const m = paperModel(st.data, st.files, st.has, { all: false, include: ALL(st.data), date: DATE });
    const all = textOf(m);
    for (const [place, v] of out) assert.ok(!all.includes(v), name + ': found ' + place);
    assert.ok(!all.includes('ATTACHED-COPY-BYTES') && !all.includes('SECRET<'), name);
    assert.ok(!all.includes(String(COPY_BYTES)), name + ': the bytes as numbers');
    assert.equal(m.all, false);
  }
});

test('step 6f item 2: "In the locked notebook" appears exactly for the sealed fields that hold a value, and an empty one prints nothing, in all three states', () => {
  for (const [name, st] of Object.entries(states())) {
    // What holds a value, from the flags alone, in the notebook with everything in it.
    const whole = made();
    let expected = 0;
    eachSealedSlot(whole.data, (place, kind, sec, entry, f) => { if (kind === 'file' ? whole.files.has(entry.id) : entry[f.name] !== '') expected++; });
    assert.ok(expected > 0);
    const m = paperModel(st.data, st.files, st.has, { all: false, include: ALL(st.data), date: DATE });
    const lines = [];
    for (const p of m.parts) for (const e of (p.entries || [])) for (const l of e.lines) lines.push(l);
    const locked = lines.filter((l) => l.locked);
    assert.equal(locked.length, expected, name + ': one "In the locked notebook" per value held');
    assert.equal(IN_LOCKED_WORDS, 'In the locked notebook');
    // The labels are those of the sealed fields (and the attached copy), nothing else; an entry holding
    // none has no line for any of them.
    const labels = new Set(['Attached copy']);
    for (const f of sealedFields(ABOUT)) labels.add(f.short);
    for (const sec of CARD_SECTIONS) for (const f of sealedFields(sec)) labels.add(f.short);
    for (const l of locked) assert.ok(labels.has(l.label), name + ': ' + l.label);
    for (const p of m.parts) for (const e of (p.entries || [])) if (e.title && e.title.startsWith('Empty ')) {
      assert.deepEqual(e.lines.filter((l) => labels.has(l.label)), [], name + ': ' + e.title + ' prints no line for a sealed field');
    }
  }
});

test('step 6f item 3: with everything, the model refuses while the inner lock is closed; with it open (or version 1) every value is on the sheet, in a fixed-width type, and nothing says "In the locked notebook"', () => {
  const sts = states();
  assert.throws(() => paperModel(sts['version 2, inner lock closed'].data, new Map(), sts['version 2, inner lock closed'].has, { all: true, include: ALL(sts['version 2, inner lock closed'].data), date: DATE }));
  const { out } = sealedValues();
  for (const name of ['version 1', 'version 2, inner lock open']) {
    const st = sts[name];
    const m = paperModel(st.data, st.files, st.has, { all: true, include: ALL(st.data), date: DATE });
    const values = new Map();
    for (const p of m.parts) for (const e of (p.entries || [])) for (const l of e.lines) if (l.value !== undefined) values.set(l.value, l);
    for (const [place, v] of out) { assert.ok(values.has(v), name + ': ' + place); assert.equal(values.get(v).mono, true, name + ': fixed-width ' + place); }
    assert.ok(!textOf(m).includes(IN_LOCKED_WORDS), name);
    assert.ok(!textOf(m).includes('ATTACHED-COPY-BYTES'), name + ': an attached copy is never printed');
    assert.equal(m.all, true);
  }
});

test('step 6f item 4: unticked parts are absent from the sheet and named on the cover; the boxes are the parts that hold anything, then "What is still missing" and "First steps for the executor"', () => {
  const { data, files } = made();
  const choices = paperChoices(data, null);
  assert.deepEqual(choices.slice(-2), [PAPER_MISSING, PAPER_STEPS]);
  assert.deepEqual(choices.slice(0, -2).map((c) => c.key), ALL_PARTS.map((p) => p.key), 'every part holds something here, in the notebook\'s order');
  // A part that holds nothing has no box.
  const sparse = normalizeData({ start: 'Only this.' });
  assert.deepEqual(paperChoices(sparse, null).map((c) => c.key), ['start', 'missing', 'steps']);
  const left = new Set(choices.map((c) => c.key));
  left.delete('money'); left.delete('missing'); left.delete('steps');
  const m = paperModel(data, files, null, { all: false, include: left, date: DATE });
  assert.ok(!m.parts.some((p) => p.key === 'money'));
  assert.equal(m.steps, null);
  assert.equal(m.missing, null);
  assert.deepEqual(m.cover.leftOut, ['Money', 'What is still missing', 'First steps for the executor']);
  assert.ok(!textOf(m).includes('Full money') && !textOf(m).includes('Empty money'), 'an unticked part\'s entries are not on the sheet');
  // Nothing left out: nothing named.
  assert.deepEqual(paperModel(data, files, null, { all: false, include: ALL(data), date: DATE }).cover.leftOut, []);
});

test('step 6f item 5: the recovery key is never on the sheet, and an attached document appears by its name and where the original is kept only', () => {
  const { data, files } = made();
  const key = 'ABCD EFGH JKMN PQRS TUVW XYZ2 3456'.replace(/ /g, '');
  data._rk = key; // as if one were waiting to be printed: it is never part of what the sheet reads
  for (const all of [false, true]) {
    const m = paperModel(data, files, null, { all, include: ALL(data), date: DATE });
    assert.ok(!textOf(m).includes(key), 'the recovery key (' + (all ? 'with everything' : 'without') + ')');
    assert.ok(!textOf(m).includes(RK_PLACE));
    const docs = m.parts.find((p) => p.key === 'attachments').entries;
    const withCopy = docs.find((e) => e.title === 'Full attachments');
    assert.ok(withCopy.lines.some((l) => l.label === 'Where the original is kept' && l.value === 'With the lawyer, Sam Sample'));
    assert.ok(!textOf(docs).includes('ATTACHED-COPY-BYTES') && !/[0-9]{2},[0-9]{2},[0-9]{2}/.test(textOf(docs)), 'no byte of the copy');
  }
  // With the inner lock closed the copy is only said to be in the locked notebook.
  const st = states()['version 2, inner lock closed'];
  const docs = paperModel(st.data, st.files, st.has, { all: false, include: ALL(st.data), date: DATE }).parts.find((p) => p.key === 'attachments').entries;
  assert.deepEqual(docs.find((e) => e.title === 'Full attachments').lines.filter((l) => l.locked).map((l) => l.label), ['Attached copy']);
});

test('step 6f item 8 (built file): the plain paragraph is in the HTML before the script, the same words are in a noscript block, and the script\'s first lines check the features and remove it', () => {
  const html = buildHtml();
  assert.equal(OLD_BROWSER_WORDS, 'This notebook needs a newer web browser. Open it in an up-to-date Chrome, Edge, Firefox or Safari on a Mac or a Windows PC. Nothing is wrong with your notebook.');
  const para = '<p id="' + OLD_BROWSER_ID + '">' + OLD_BROWSER_WORDS + '</p>';
  assert.ok(html.includes(para));
  assert.ok(html.indexOf(para) < html.indexOf('<script id="jic-app">'), 'in the page before the script');
  assert.ok(html.indexOf(para) > html.indexOf('<body>'));
  assert.match(html, /<noscript><p>JavaScript is switched off in this browser\. The notebook needs it to unlock\.<\/p><p>This notebook needs a newer web browser\./);
  const js = html.match(/<script id="jic-app">([\s\S]*?)<\/script>/)[1];
  assert.ok(js.startsWith("\n(function () {\n'use strict';\n" + START_CHECK), 'the check and the removal come before anything else');
  for (const need of ['crypto.subtle', 'getRandomValues', 'TextEncoder', 'Uint32Array', 'Promise', 'Blob', 'createObjectURL', 'Object.hasOwn', "'inert' in HTMLElement.prototype"]) assert.ok(START_CHECK.includes(need), need);
  // The CSP is as strict as before: script and style by hash only, nothing allowed to connect.
  const csp = html.match(/Content-Security-Policy" content="([^"]*)"/)[1];
  assert.match(csp, /^default-src 'none'; script-src 'sha256-[A-Za-z0-9+/=]+'; style-src 'sha256-[A-Za-z0-9+/=]+'; img-src blob:; connect-src 'none'; object-src 'none'; frame-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'$/);
});

test('step 6f section 4: READ ME FIRST.txt and the start screen carry the supported-browsers sentence', () => {
  const readme = readFileSync(join(ROOT, 'dist', 'READ ME FIRST.txt'), 'utf8');
  const sentence = 'Works in Chrome, Edge, Brave, Firefox and Safari from spring 2023 or later, on a Mac or a Windows PC. It is not made for phones.';
  assert.ok(readme.includes(sentence));
  assert.ok(readFileSync(join(ROOT, 'src', 'app.js'), 'utf8').includes(sentence));
});
