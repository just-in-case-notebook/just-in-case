// Tests of src/notebook.js: the parts a notebook holds, reading back a notebook saved by an
// earlier build (the trial, step 3 at 045214b and step 5 at 3df71f9), the checklist, and the
// search. All contents are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import {
  CARD_SECTIONS, TEXT_SECTIONS, ALL_PARTS, ABOUT, STEPS, STEP5_KEYS, STEPS_NOTE, MONEY_KIND_MAP, emptyData, normalizeData, normalizeSteps,
  isEarlierShape, checklist, CATCH_ALL, matchRanges, matches, cardMatches, searchNotebook
} from '../src/notebook.js';
// The step-3 module exactly as it was at 045214b (git show 045214b:src/notebook.js): what a
// notebook saved by step 3 holds is what its normalizeData gave the page.
import * as step3 from './fixtures/step3-notebook.js';
import { STEP3_RAW, STEP3_EXPECT } from './fixtures/step3-sample.mjs';
// The step-5 module exactly as it was at 3df71f9 (git show 3df71f9:src/notebook.js).
import * as step5 from './fixtures/step5-notebook.js';
import { STEP5_RAW, STEP5_TICKS_AS_KEYS, STEP6_NEW_FIELDS } from './fixtures/step5-sample.mjs';
import { openVault, decodePayload, sealVault, encodePayload, readVault } from '../src/core.js';
// Step 6e: this build makes only version 2 notebooks; a version 1 notebook is made by the build before it.
import { createV1 as createVault } from './lib/v1.mjs';

const KEYS = ['start', 'about', 'people', 'money', 'debts', 'insurance', 'income', 'property', 'utilities', 'online', 'attachments', 'pets', 'wishes', 'none', 'steps'];
const DOC_ALL = readFileSync(new URL(existsSync(new URL('../docs/executor-checklist.md', import.meta.url)) ? '../docs/executor-checklist.md' : '../design/executor-checklist.md', import.meta.url), 'utf8'); // in the public copy this note is design/executor-checklist.md
// The step-5 page of docs/executor-checklist.md, and its "Step 6 additions" (2026-12-13).
const [DOC, DOC6] = DOC_ALL.split('\n# Step 6 additions');
const words = (t) => t.replace(/\s+/g, ' ').trim();

// The parts of the step-5 page: heading, dropdown categories (split on " · "), steps.
function docParts() {
  const out = [];
  for (const block of DOC.split(/\n## /).slice(1)) {
    const title = block.split('\n')[0].replace(/^\d+\.\s*/, '').replace(/\s*\(.*\)\s*$/, '');
    const m = block.match(/Dropdown:([\s\S]*?)\.\n/);
    out.push({ title, categories: m ? m[1].replace(/\s+/g, ' ').trim().split(' · ') : null });
  }
  return out;
}

// The "Added dropdown categories" of the step-6 additions: part title -> the categories added.
function docAddedCategories() {
  const block = DOC6.split('## Added dropdown categories')[1].split('\n## ')[0];
  const out = {};
  for (const m of block.matchAll(/^- ([^:]+): ([\s\S]*?)\.(?=\n- |\n*$)/gm)) out[m[1]] = words(m[2]).split(' · ');
  return out;
}

test('step 5 item 1 and step 6 item 1: the parts and their dropdown categories are word for word those of docs/executor-checklist.md: step 5\'s, About me after Start here, and step 6\'s added categories, each before its part\'s catch-all', () => {
  const doc = docParts().filter((p) => !/first steps/.test(p.title));
  assert.equal(doc.length, 12);
  const titles = doc.map((p) => p.title);
  assert.deepEqual(ALL_PARTS.map((p) => p.title), [titles[0], 'About me', ...titles.slice(1)]);
  const added = docAddedCategories();
  assert.deepEqual(Object.keys(added), ['People', 'Money', 'Debts and regular bills', 'Insurance', 'Income and benefits', 'Home and property',
    'Online accounts and devices', 'Documents']);
  assert.equal(Object.values(added).flat().length, 29);
  for (const d of doc) {
    const part = ALL_PARTS.find((p) => p.title === d.title);
    assert.ok(part, 'part ' + d.title);
    if (!d.categories) { assert.equal(part.section.categories, undefined, d.title); continue; }
    const step5Cats = step5.ALL_PARTS.find((p) => p.title === d.title).section.categories;
    assert.deepEqual(step5Cats, d.categories, d.title + ': the step-5 module has the step-5 page\'s categories');
    // Additive: step 5's in step 5's order, then step 6's in the page's order, before the catch-all at the end.
    const last = d.categories[d.categories.length - 1];
    assert.ok(CATCH_ALL.has(last), d.title + ' ends with a catch-all');
    assert.deepEqual(part.section.categories, [...d.categories.slice(0, -1), ...(added[d.title] || []), last], d.title + ': categories');
  }
  assert.deepEqual(ALL_PARTS.map((p) => p.key), ['start', 'about', 'people', 'money', 'debts', 'insurance', 'income', 'property', 'utilities', 'online', 'attachments', 'pets', 'wishes']);
});

test('step 6 item 1: About me is one record, with the fields of the page word for word; its Social Security number is secret', () => {
  const block = DOC6.split('## New part, placed after "Start here": About me')[1].split('\n## ')[0];
  assert.match(block, /one record, not a list/);
  const fields = words(block.match(/Fields: ([\s\S]*?)\.\n/)[1]).split(' · ').map((f) => f.replace(/ \(hidden until Show.*\)$/, ''));
  const cap = (t) => t[0].toUpperCase() + t.slice(1);
  assert.deepEqual(ABOUT.fields.map((f) => f.label), fields.map(cap));
  assert.deepEqual(ABOUT.fields.filter((f) => f.secret).map((f) => f.name), ['ssn']);
  assert.equal(ABOUT.fields.find((f) => f.secret).label, 'Social Security number');
  assert.equal(ABOUT.intro, words(block.split('\n')[1]));
  const part = ALL_PARTS[1];
  assert.deepEqual([part.key, part.record, part.text], ['about', true, false]);
  assert.deepEqual(emptyData().about, Object.fromEntries(ABOUT.fields.map((f) => [f.name, ''])), 'an empty record, not a list');
});

test('step 6 item 1: the added fields and the two hints, word for word', () => {
  const block = DOC6.split('## Added fields')[1].split('\n## ')[0];
  const quoted = (line) => [...line.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  const lines = Object.fromEntries(block.split('\n- ').slice(1).map((l) => [l.split(':')[0], words(l)]));
  const sec = (k) => CARD_SECTIONS.find((s) => s.key === k);
  const labels = (k) => sec(k).fields.map((f) => f.label);
  assert.ok(quoted(lines.Money).every((q) => labels('money').includes(q)), 'Money: ' + quoted(lines.Money));
  assert.deepEqual(quoted(lines['Home and property']).filter((q) => labels('property').includes(q)), quoted(lines['Home and property']));
  const pets = quoted(lines.Pets).filter((q) => q !== 'food and medicines');
  assert.equal(pets.length, 4);
  assert.deepEqual(pets.filter((q) => labels('pets').includes(q)), pets, 'Pets: the four new fields');
  assert.ok(labels('pets').includes('Food and medicines'), 'the step-5 field stays as it is');
  const [credit, creditHint] = quoted(lines['Documents, hint under "Credit report"']);
  assert.equal(sec('attachments').categoryHints[credit], creditHint);
  const owed = lines['Money owed to the owner (hint)'];
  assert.equal(sec('money').categoryHints['Money owed to the owner'], quoted(owed)[0]);
  // Every hint is for a category of its part.
  for (const s of CARD_SECTIONS) for (const k of Object.keys(s.categoryHints || {})) assert.ok(s.categories.includes(k), s.key + ': ' + k);
});

test('step 5 item 1 and step 6 item 1: each part\'s fields as the checklist lists them (step 6\'s added before Notes); the first field is the entry\'s name; only the password and the Social Security number are secret', () => {
  const labels = Object.fromEntries(CARD_SECTIONS.map((s) => [s.key, s.fields.map((f) => f.label)]));
  assert.deepEqual(labels, {
    people: ['Name', 'Who they are', 'Phone', 'Email', 'Address', 'Notes'],
    money: ['Institution', 'Account (last four digits are enough)', 'Who else is on it, or the beneficiary', 'How it is reached (online, branch, adviser)',
      'Other people allowed to use it (authorized users)', 'Notes'],
    debts: ['Lender or payee', 'Account', 'Amount and when due', 'Paid automatically from (which account)', 'Notes'],
    insurance: ['Company', 'Policy number', 'What it covers', 'Agent or phone', 'Beneficiary', 'Premium and how it is paid', 'Notes'],
    income: ['From', 'How it arrives (which account)', 'Contact', 'Notes'],
    property: ['What and where', 'Deed, title or paperwork kept at', 'Loan on it (if any)', 'Keys or access', 'About what it is worth', 'Who should have it', 'Notes'],
    utilities: ['Company', 'Account number', 'Phone or website', 'Paid automatically from', 'Cancel or keep', 'Notes'],
    online: ['Site or device', 'User name', 'Password', 'Second sign-in step', 'What to do with it (keep, close, memorialize, download photos first)', 'Notes'],
    attachments: ['Name of the document', 'Where the original is kept', 'Notes'],
    pets: ['Name', 'Kind', 'Vet', 'Food and medicines', 'Medicines and allergies', 'Vaccines and medical history', 'Who takes them', 'Backup carer',
      'Money set aside for their care', 'Notes']
  });
  assert.deepEqual(ALL_PARTS.filter((p) => !p.text).flatMap((p) => p.section.fields.filter((x) => x.secret).map((x) => p.key + '.' + x.name)), ['about.ssn', 'online.password']);
  // Additive: every step-5 field is still there, under the same name and label.
  for (const s5 of step5.CARD_SECTIONS) {
    const s6 = CARD_SECTIONS.find((s) => s.key === s5.key);
    // Step 6e adds the keys `sealed` and (on Notes) `innerHint` to some fields: every key a step-5 field had
    // is still there with the same value, and nothing else of it changed.
    for (const f of s5.fields) {
      const now = s6.fields.find((x) => x.name === f.name);
      assert.ok(now, s5.key + '.' + f.name);
      for (const k of Object.keys(f)) assert.deepEqual(now[k], f[k], s5.key + '.' + f.name + '.' + k);
      for (const k of Object.keys(now)) if (!(k in f)) assert.ok(k === 'sealed' || k === 'innerHint', s5.key + '.' + f.name + ': only step 6e keys are new (' + k + ')');
    }
    assert.deepEqual([s6.prefix, s6.addId, s6.categoryLabel, s6.title], [s5.prefix, s5.addId, s5.categoryLabel, s5.title]);
  }
  assert.equal(CARD_SECTIONS.find((s) => s.key === 'pets').categories, undefined, 'Pets has no dropdown');
  assert.match(CARD_SECTIONS.find((s) => s.key === 'income').intro, /Social Security must be told of a death; payments for the month of death are usually returned\./);
  assert.equal(TEXT_SECTIONS.wishes.intro, 'Funeral or memorial, burial or cremation, organ donation, obituary, notes to the family.');
  assert.deepEqual(Object.keys(emptyData()), KEYS);
  assert.deepEqual(emptyData(), { start: '', about: Object.fromEntries(ABOUT.fields.map((f) => [f.name, ''])), people: [], money: [], debts: [], insurance: [], income: [], property: [], utilities: [], online: [],
    attachments: [], pets: [], wishes: '', none: [], steps: [] });
});

test('step 6 item 1: the executor\'s first steps are the twenty of the revised list, word for word, each with its own fixed key; the note says "Written for the United States."', () => {
  const block = DOC6.split('## The executor\'s first steps: the revised list')[1].split('\n## ')[0];
  const steps = [...block.matchAll(/^\d+\. ([\s\S]*?)(?=\n\d+\. |\n\n)/gm)].map((m) => words(m[1]).replace(/^\(new\) /, ''));
  assert.equal(steps.length, 20);
  assert.deepEqual(STEPS.map((s) => s.text), steps);
  assert.equal(new Set(STEPS.map((s) => s.key)).size, 20, 'every key is different');
  for (const s of STEPS) assert.match(s.key, /^[a-z]+(-[a-z]+)*$/, 'a key is plain words, never a number: ' + s.key);
  assert.match(STEPS_NOTE, /general guidance, not legal advice/);
  assert.match(STEPS_NOTE, /differ from state to state/);
  assert.match(STEPS_NOTE, /Written for the United States\.$/);
});

test('step 6 item 2: step 5\'s eleven step numbers map to the keys of the same eleven sentences, now at 1, 3, 4, 5, 7, 9, 10, 11, 14, 18 and 20', () => {
  const old = DOC.split('## The executor\'s first steps')[1];
  const oldSteps = [...old.matchAll(/^\d+\. (.*)$/gm)].map((m) => m[1]);
  assert.deepEqual(step5.STEPS, oldSteps, 'the step-5 module has the step-5 page\'s steps');
  assert.equal(STEP5_KEYS.length, 11);
  for (let n = 1; n <= 11; n++) {
    const key = STEP5_KEYS[n - 1];
    const now = STEPS.find((s) => s.key === key);
    assert.equal(now.text, step5.STEPS[n - 1], 'step-5 number ' + n + ' keeps its sentence');
    assert.deepEqual(normalizeSteps([n]), [key]);
  }
  assert.deepEqual(STEP5_KEYS.map((k) => STEPS.findIndex((s) => s.key === k) + 1), [1, 3, 4, 5, 7, 9, 10, 11, 14, 18, 20]);
});

test('step 6 item 2: ticks are stored as keys; a step-5 list of numbers is told apart by its kind (integers) and mapped; a list already of keys is never re-read as numbers; the mapping is deterministic and idempotent', () => {
  // step 5: numbers -> keys, in the order of the list
  assert.deepEqual(normalizeSteps([11, 1, 5]), ['death-certificates', 'banks', 'distribute']);
  // step 6: keys stay keys (not read as positions), whatever their place in the list
  const keys = ['obituary', 'medicare', 'claim-benefits', 'letters', 'safe-deposit-box', 'creditors', 'end-contracts', 'unclaimed-property', 'estate-diary'];
  assert.deepEqual(normalizeSteps(keys), keys, 'the nine new steps, kept as they are');
  assert.deepEqual(normalizeSteps(['distribute', 'death-certificates']), ['death-certificates', 'distribute']);
  const all = STEPS.map((s) => s.key);
  assert.deepEqual(normalizeSteps(all), all);
  // idempotent: what is saved (keys) opens the same, however many times
  for (const x of [[1, 2, 3], [11], keys, all, [2, 'medicare']]) {
    const once = normalizeSteps(x);
    assert.deepEqual(normalizeSteps(once), once);
    assert.deepEqual(normalizeSteps(JSON.parse(JSON.stringify(once))), once);
    assert.ok(once.every((k) => typeof k === 'string'), 'saved as keys only');
  }
  // anything else is dropped: numbers past step 5's eleven, non-integers, unknown keys, digit strings
  assert.deepEqual(normalizeSteps([0, 12, 20, 2.5, -1, '4', '', 'not-a-step', null, {}, ['banks']]), []);
  assert.deepEqual(normalizeSteps('banks'), []);
  assert.deepEqual(normalizeSteps(undefined), []);
});

test('step 5 item 2: the checklist counts every category as filled in, marked "none" or not done; something written beats "none"', () => {
  const empty = checklist(emptyData());
  const cats = CARD_SECTIONS.reduce((n, s) => n + (s.categories ? s.categories.filter((c) => !CATCH_ALL.has(c)).length : 1), 0) + 2;
  assert.equal(cats, 122, 'the catch-all "Other" choices are not checklist rows (step 5\'s 93 and step 6\'s 29 added categories)');
  const withAbout = cats + 1; // About me is one row
  assert.equal(empty.total, withAbout);
  assert.ok(checklist(emptyData()).parts.every((p) => p.rows.every((r) => !CATCH_ALL.has(r.category || ''))));
  assert.deepEqual([empty.filled, empty.none, empty.todo, empty.done], [0, 0, withAbout, 0]);
  const d = normalizeData({
    start: 'Call Ada Example first.',
    money: [{ id: 'm1', category: 'Pension', institution: 'Example Pension Fund' }, { id: 'm2', category: 'Pension', institution: 'Second Example Fund' },
      { id: 'm3', category: '', institution: 'Unsorted Example Bank' }],
    pets: [],
    none: ['money/Annuity', 'money/Pension', 'pets', 'wishes', 'money/Not a category']
  });
  const c = checklist(d);
  const money = c.parts.find((p) => p.key === 'money');
  const row = (p, id) => c.parts.find((x) => x.key === p).rows.find((r) => r.id === id);
  assert.equal(row('money', 'money/Pension').state, 'filled', 'written beats "none"');
  assert.equal(row('money', 'money/Pension').filled, 2);
  assert.equal(row('money', 'money/Annuity').state, 'none');
  assert.equal(row('money', 'money/Checking account').state, 'todo');
  assert.equal(money.unsorted, 1, 'an entry with no kind chosen is counted apart');
  assert.deepEqual([money.filled, money.none, money.todo, money.total], [1, 1, 13, 15]);
  assert.equal(row('start', 'start').state, 'filled');
  assert.equal(row('pets', 'pets').state, 'none');
  assert.equal(row('wishes', 'wishes').state, 'none');
  assert.deepEqual([c.filled, c.none, c.done, c.todo], [2, 3, 5, withAbout - 5]);
  assert.deepEqual(c.parts.map((p) => p.key), ALL_PARTS.map((p) => p.key));
});

test('step 5 items 2 and 3: "none" marks and ticked steps are kept (step-5 numbers as the keys of their sentences); anything else in them is dropped', () => {
  const d = normalizeData({ none: ['money/Annuity', 7, '', 'money/Annuity', 'pets'], steps: [3, 1, 3, 0, 12, 2.5, '4', 11] });
  assert.deepEqual(d.none, ['money/Annuity', 'pets']);
  assert.deepEqual(d.steps, ['death-certificates', 'secure-property', 'distribute']);
  assert.deepEqual(normalizeData(d), d);
});

test('step 6 item 1: About me is one row of the checklist, filled in when any field has something; nobody can mark it "none"', () => {
  const row = (d) => checklist(normalizeData(d)).parts.find((p) => p.key === 'about').rows;
  assert.deepEqual(row({}).map((r) => [r.id, r.label, r.state, r.noNone]), [['about', 'About me', 'todo', true]]);
  for (const f of ABOUT.fields) assert.equal(row({ about: { [f.name]: 'x' } })[0].state, 'filled', f.name);
  assert.equal(row({ none: ['about'] })[0].state, 'todo', 'a "none" mark does not count for About me');
  assert.equal(checklist(emptyData()).parts[1].key, 'about');
  // The rows with a hint carry it.
  const doc = checklist(emptyData()).parts.find((p) => p.key === 'attachments').rows.find((r) => r.category === 'Credit report');
  assert.match(doc.hint, /^A copy from each of Equifax, Experian and TransUnion/);
});

test('step 6 item 1: About me: every field a string, a secret kept exactly as typed, other keys kept, anything else read as empty', () => {
  const d = normalizeData({ about: { name: 'Ada Example', ssn: ' 000-00-0000 ', born: 5, extra: 'kept' } });
  assert.equal(d.about.name, 'Ada Example');
  assert.equal(d.about.ssn, ' 000-00-0000 ', 'spaces kept');
  assert.equal(d.about.born, '');
  assert.equal(d.about.extra, 'kept');
  assert.deepEqual(normalizeData({ about: ['x'] }).about, emptyData().about);
  assert.deepEqual(normalizeData({ about: 'Ada' }).about, emptyData().about);
  assert.deepEqual(normalizeData(d), d);
});

test('step 3 item 5 (kept): a notebook saved by the trial build opens with every new part empty and nothing it had lost', async () => {
  const fx = JSON.parse(readFileSync(new URL('./fixtures/trial-600k.json', import.meta.url), 'utf8'));
  const { data } = decodePayload((await openVault(fx.text, { password: fx.password })).payload);
  assert.deepEqual(Object.keys(data), ['people', 'attachments']);
  assert.equal(isEarlierShape(data), true);
  const d = normalizeData(data);
  assert.deepEqual(Object.keys(d), KEYS);
  assert.deepEqual(d.people, [{ id: 'p1', category: 'Other', name: 'Ada Example', role: 'Daughter (made up)', phone: '555-0100', email: '', address: '', notes: '' }]);
  for (const k of KEYS.filter((x) => x !== 'people')) assert.deepEqual(d[k], emptyData()[k], k);
  const att = { id: 'f1', name: 'example.pdf', type: 'application/pdf', size: 12, added: '2026-12-01' };
  assert.deepEqual(normalizeData({ people: [], attachments: [att] }).attachments, [Object.assign({}, att, { category: 'Other', where: '', notes: '' })]);
});

test('step 3 item 5 (kept): saving keeps file format version 1 (same header, data keys added inside the payload)', async () => {
  const { session } = await createVault('purple elephant tuesday morning', { iterations: 1000 });
  const d = emptyData();
  d.money.push({ id: 'm1', category: 'Checking account', institution: 'Example Bank', account: '7890', holders: '', access: '', users: '', notes: '' });
  d.none.push('pets');
  d.steps.push('obituary');
  const v = await sealVault(session, encodePayload(d, []));
  assert.equal(readVault(v).header.version, 1);
  const back = decodePayload((await openVault(v, { password: 'purple elephant tuesday morning' })).payload).data;
  assert.deepEqual(normalizeData(back), d, 'reads back the same');
  assert.equal(isEarlierShape(back), false);
});

test('step 3 item 5 (kept): what the page will not take from a file is dropped or made safe; an entry with no id gets one from its part and place', () => {
  const d = normalizeData({ people: 'x', money: [null, 5, [], { category: 'Other', institution: 7 }, { id: '', category: 'Other', institution: 'Example Bank', extra: 'kept' }],
    online: [{ id: 'o1', category: 'Email', site: 'Example Mail', password: { not: 'a string' } }], start: 3, wishes: ['x'], _rk: 'ABCD', unknown: 1,
    attachments: [{ id: 'f1', category: 'Will', name: 9, size: -1 }], pets: [{ name: 'Example Cat', id: 'pets-1' }, { name: 'Example Dog' }] });
  assert.deepEqual(Object.keys(d), KEYS, 'only the known parts; never _rk');
  assert.deepEqual(d.people, []);
  assert.equal(d.money.length, 2);
  assert.equal(d.money[0].institution, '');
  assert.deepEqual(d.money.map((c) => c.id), ['money-1', 'money-2']);
  assert.equal(d.money[1].extra, 'kept', 'other fields of an entry are kept');
  assert.equal(d.online[0].password, '');
  assert.deepEqual(d.pets.map((c) => c.id), ['pets-1', 'pets-2'], 'a made id never repeats one already there');
  assert.deepEqual([d.start, d.wishes], ['', '']);
  assert.deepEqual(d.attachments, [{ id: 'f1', category: 'Will', name: '', where: '', notes: '', type: '', added: '', size: 0 }]);
  assert.deepEqual(normalizeData(null), emptyData());
  assert.deepEqual(normalizeData({ money: [{ institution: 'Example Bank' }] }), normalizeData({ money: [{ institution: 'Example Bank' }] }), 'the same file opens the same way twice');
});

test('step 5 item 4: a step-3 notebook with every field filled is moved, field by field, into the new parts with nothing lost (Node, normalizeData)', () => {
  // What the step-3 page held and saved: its own normalizeData of the raw data.
  const old = step3.normalizeData(STEP3_RAW, () => 'unused');
  assert.deepEqual(Object.keys(old), ['start', 'people', 'money', 'online', 'home', 'attachments', 'wishes'], 'the step-3 shape');
  for (const k of ['people', 'money', 'online', 'home']) {
    const sec = step3.CARD_SECTIONS.find((s) => s.key === k);
    for (const c of old[k]) for (const f of sec.fields) assert.ok(c[f.name] !== '' || (k === 'money' && f.name === 'kind' && c.id === 'm9'), 'made-up value in every field: ' + k + '.' + f.name);
  }
  assert.equal(isEarlierShape(old), true);
  const d = normalizeData(old);
  assert.equal(isEarlierShape(d), false);
  assert.equal(d.start, old.start);
  assert.equal(d.wishes, old.wishes);
  const want = emptyData();
  want.start = old.start; want.wishes = old.wishes;
  for (const k of ['people', 'money', 'online', 'home', 'attachments']) {
    for (const c of old[k]) { const e = STEP3_EXPECT[k](c); want[e.part].push(e.card); }
  }
  assert.deepEqual(d, want, 'every step-3 value is in its new place');
  // The table of money kinds, as the code has it.
  assert.deepEqual(Object.fromEntries(Object.entries(MONEY_KIND_MAP).map(([k, v]) => [k, v.part + ' / ' + v.category])), {
    'Bank account': 'money / Other', 'Credit or debit card': 'money / Other', 'Loan or mortgage': 'debts / Other regular bill',
    'Investment': 'money / Investment or brokerage account', 'Pension': 'money / Pension', 'Insurance': 'insurance / Other',
    'Bill paid regularly': 'debts / Other regular bill', 'Other': 'money / Other', '': 'money / Other'
  });
  // Nothing lost: every non-empty step-3 string is found, whole, in some value of the new data.
  const all = JSON.stringify(d);
  const strings = [];
  const walk = (v) => { if (typeof v === 'string') { if (v) strings.push(v); } else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
  walk(old);
  for (const s of strings) assert.ok(all.includes(JSON.stringify(s).slice(1, -1)), 'kept: ' + s);
  // The password is kept exactly, spaces included, and stays out of the search.
  assert.equal(d.online[0].password, ' made-up pass 7731 ');
  assert.equal(searchNotebook(d, 'made-up pass').count, 0);
});

test('step 5 item 4: the move is deterministic and idempotent: opening twice, or opening what was saved, gives the same data', () => {
  const old = step3.normalizeData(STEP3_RAW, () => 'unused');
  const once = normalizeData(old);
  assert.deepEqual(normalizeData(old), once, 'the same input gives the same output');
  assert.deepEqual(normalizeData(once), once, 'normalizing again changes nothing');
  assert.deepEqual(normalizeData(JSON.parse(JSON.stringify(once))), once, 'what is saved (JSON) opens the same');
  assert.deepEqual(normalizeData(STEP3_RAW), once, 'the raw step-3 data and what the step-3 page made of it open the same');
});

test('step 3 item 3 (kept): matchRanges: capital or small letters alike, every place, the words as typed, special characters taken literally', () => {
  assert.deepEqual(matchRanges('Example Bank and example bank', 'EXAMPLE bank'), [[0, 12], [17, 29]]);
  assert.deepEqual(matchRanges('Ada Example', '  ada  '), [[0, 3]], 'spaces around the search are dropped');
  assert.deepEqual(matchRanges('anything', ''), []);
  assert.deepEqual(matchRanges('anything', '   '), []);
  assert.deepEqual(matchRanges('', 'x'), []);
  assert.deepEqual(matchRanges(undefined, 'x'), []);
  assert.deepEqual(matchRanges('Costs $5.00 (each)', '$5.00 (e'), [[6, 14]]);
  assert.deepEqual(matchRanges('a.b axb', 'a.b'), [[0, 3]], 'a dot is a dot');
  assert.deepEqual(matchRanges('ÉCOLE école', 'école'), [[0, 5], [6, 11]]);
  assert.deepEqual(matchRanges('aaaa', 'aa'), [[0, 2], [2, 4]]);
  assert.equal(matches('Sample Insurance Co', 'insurance'), true);
  assert.equal(matches('Sample Insurance Co', 'insurer'), false);
});

test('step 5 item 6: searchNotebook looks in every part, kinds and documents included, never in passwords', () => {
  const d = normalizeData({
    start: 'Call Ada Example first.',
    people: [{ id: 'p1', category: 'Child', name: 'Ada Example', phone: '555-0100' }],
    money: [{ id: 'm1', category: 'Checking account', institution: 'Example Bank', notes: 'Pension paid in.' }],
    debts: [{ id: 'd1', category: 'Mortgage', payee: 'Example Home Loans', from: 'Example Bank' }],
    insurance: [{ id: 'i1', category: 'Life', company: 'Sample Life Co', beneficiary: 'Ada Example' }],
    income: [{ id: 'c1', category: 'Social Security', source: 'Example Agency' }],
    property: [{ id: 'h1', category: 'Vehicle', what: 'The car', access: 'Spare keys next door' }],
    utilities: [{ id: 'u1', category: 'Electricity', company: 'Example Power' }],
    online: [{ id: 'o1', category: 'Email', site: 'Example Mail', user: 'ada.example', password: 'secret-pension-word' }],
    attachments: [{ id: 'f1', category: 'Will', name: 'example-will.pdf', where: 'With the lawyer' }, { id: 'f2', category: 'Other', name: 'photo.png', where: '', notes: 'Taken in 2001' }],
    pets: [{ id: 't1', name: 'Example Cat', who: 'Ada Example' }],
    wishes: 'A quiet funeral.'
  });
  const r = searchNotebook(d, 'ADA');
  assert.deepEqual({ start: r.start, people: r.people, insurance: r.insurance, online: r.online, pets: r.pets, money: r.money, count: r.count },
    { start: true, people: ['p1'], insurance: ['i1'], online: ['o1'], pets: ['t1'], money: [], count: 5 });
  assert.deepEqual(searchNotebook(d, 'pension').money, ['m1']);
  assert.deepEqual(searchNotebook(d, 'pension').online, [], 'the password is not searched');
  assert.equal(searchNotebook(d, 'secret-pension-word').count, 0);
  assert.deepEqual(searchNotebook(d, 'lawyer').attachments, ['f1'], 'where the original is kept');
  assert.deepEqual(searchNotebook(d, 'PHOTO').attachments, ['f2'], 'document names');
  assert.deepEqual(searchNotebook(d, '2001').attachments, ['f2'], 'document notes');
  assert.deepEqual(searchNotebook(d, 'mortgage').debts, ['d1'], 'the kind is searched');
  assert.deepEqual(searchNotebook(d, 'social security').income, ['c1']);
  assert.equal(searchNotebook(d, 'funeral').wishes, true);
  assert.equal(searchNotebook(d, 'example bank').count, 2, 'Money and Debts');
  assert.equal(cardMatches(CARD_SECTIONS.find((s) => s.key === 'online'), d.online[0], 'secret'), false);
});

test('step 6 item 1: searchNotebook looks in About me, but never in its Social Security number', () => {
  const d = normalizeData({ about: { name: 'Ada Example', birthplace: 'Sampletown', ssn: '000-12-3456', military: 'Example Navy, 1970 to 1974' } });
  assert.equal(searchNotebook(d, 'sampletown').about, true);
  assert.equal(searchNotebook(d, 'navy').about, true);
  assert.equal(searchNotebook(d, 'ADA').count, 1);
  assert.equal(searchNotebook(d, '000-12-3456').about, false, 'the Social Security number is never searched');
  assert.equal(searchNotebook(d, '3456').count, 0);
});

test('step 6 item 2: a step-5 notebook with every part filled opens with every entry in the same part and category, every value kept, every "none" mark kept, and every tick on the same sentence (Node, normalizeData)', () => {
  const old = step5.normalizeData(STEP5_RAW);
  assert.deepEqual(old.steps, [1, 2, 5, 9, 11], 'the step-5 shape: ticks as numbers');
  assert.equal(isEarlierShape(old), false, 'nothing to rearrange: no "earlier version" note');
  for (const s of step5.CARD_SECTIONS) {
    assert.ok(old[s.key].length > 0, s.key + ' has an entry');
    for (const c of old[s.key]) for (const f of s.fields) assert.notEqual(c[f.name], '', 'made-up value in every field: ' + s.key + '.' + f.name);
  }
  const d = normalizeData(old);
  assert.deepEqual(Object.keys(d), KEYS);
  assert.equal(d.start, old.start);
  assert.equal(d.wishes, old.wishes);
  assert.deepEqual(d.about, emptyData().about, 'About me starts empty');
  for (const s of step5.CARD_SECTIONS) {
    assert.deepEqual(d[s.key].map((c) => c.id), old[s.key].map((c) => c.id), s.key + ': the same entries, in the same order');
    d[s.key].forEach((c, i) => {
      const was = old[s.key][i];
      const added = Object.fromEntries((STEP6_NEW_FIELDS[s.key] || []).map((f) => [f, '']));
      assert.deepEqual(c, Object.assign({}, was, added), s.key + '/' + c.id + ': every value as it was; only step 6\'s new fields, empty');
    });
  }
  assert.equal(d.online[0].password, ' made-up pass 7731 ', 'the password exactly, spaces kept');
  assert.deepEqual(d.none, old.none, 'every "none" mark kept');
  const c5 = step5.checklist(old), c6 = checklist(d);
  for (const p of c5.parts) for (const r of p.rows) {
    const now = c6.parts.find((x) => x.key === p.key).rows.find((x) => x.id === r.id);
    assert.equal(now.state, r.state, 'checklist row ' + r.id + ' in the same state');
  }
  assert.deepEqual(d.steps, STEP5_TICKS_AS_KEYS, 'every tick on the same sentence');
  assert.deepEqual(d.steps.map((k) => STEPS.find((s) => s.key === k).text), old.steps.map((n) => step5.STEPS[n - 1]));
  // deterministic and idempotent; what is saved opens the same
  assert.deepEqual(normalizeData(old), d);
  assert.deepEqual(normalizeData(d), d);
  assert.deepEqual(normalizeData(JSON.parse(JSON.stringify(d))), d);
  assert.deepEqual(normalizeData(STEP5_RAW), d, 'the raw data and what the step-5 page made of it open the same');
});
