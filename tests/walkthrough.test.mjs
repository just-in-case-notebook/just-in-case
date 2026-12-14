// Tests of the opening walkthrough's rules in src/notebook.js (step 6c): the nine screens and their
// facts, which facts each checklist row needs, what is set aside, and how the answers and the
// walkthrough's own "none" marks are stored. All against docs/walkthrough-quiz.md, word for word.
// All contents are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import {
  ALL_PARTS, CATCH_ALL, WALK_SCREENS, WALK_FACTS, ROW_FACTS, emptyData, normalizeData, normalizeWalkthrough, checklist, nextPart,
  setAsideRows, applyWalkthrough, skipWalkthrough, dropMark, rowId
} from '../src/notebook.js';
import { sealVault, openVault, encodePayload, decodePayload, readVault } from '../src/core.js';
// Step 6e: this build makes only version 2 notebooks; a version 1 notebook is made by the build before it.
import { createV1 as createVault } from './lib/v1.mjs';

const DOC = readFileSync(new URL(existsSync(new URL('../docs/walkthrough-quiz.md', import.meta.url)) ? '../docs/walkthrough-quiz.md' : '../design/walkthrough-quiz.md', import.meta.url), 'utf8'); // in the public copy this note is design/walkthrough-quiz.md
const words = (t) => t.replace(/\s+/g, ' ').trim();
const section = (title) => DOC.split('\n## ' + title)[1].split('\n## ')[0];

// "## The nine screens and their facts": each numbered item's title, whether it is "(pick one)",
// its facts (label `key`) and any choice with no key.
function docScreens() {
  const block = section('The nine screens and their facts');
  const items = block.split(/\n(?=\d+\. \*\*)/).filter((x) => /^\d+\. \*\*/.test(x));
  return items.map((item) => {
    const m = words(item).match(/^\d+\. \*\*(.+?)\*\*( \(pick one\))? — (.*)$/);
    const facts = [], keyless = [];
    for (const piece of m[3].split(' · ')) {
      const f = piece.match(/^(.*?) `(\w+)`/);
      if (f) facts.push({ key: f[2], label: f[1] });
      else keyless.push(piece.replace(/\.$/, ''));
    }
    return { title: m[1], pick: !!m[2], facts, keyless };
  });
}

// "## Which facts each checklist row needs": part title -> { row label -> facts }, or for "Pets (the
// whole part)" the facts of the whole part.
function docRowMap() {
  const block = section('Which facts each checklist row needs');
  const paras = block.split(/\n\s*\n/).map(words).filter((p) => / — /.test(p));
  const out = {};
  for (const p of paras) {
    const [head, body] = p.split(' — ');
    const items = body.replace(/\.$/, '').split(' · ');
    if (/\(the whole part\)/.test(head)) { out[head.replace(/ \(the whole part\)$/, '')] = items[0].split(', '); continue; }
    out[head] = Object.fromEntries(items.map((it) => {
      const at = it.lastIndexOf(': ');
      return [it.slice(0, at), it.slice(at + 2).split(', ')];
    }));
  }
  return out;
}

const partByTitle = (t) => ALL_PARTS.find((p) => p.title === t);
// Every fact answered no, except those given.
const allNo = (but = {}) => Object.assign(Object.fromEntries(WALK_FACTS.map((k) => [k, 'no'])), but);

test('step 6c item 1: the nine screens, their titles, their tick boxes and fact keys are word for word those of docs/walkthrough-quiz.md', () => {
  const doc = docScreens();
  assert.equal(doc.length, 9);
  assert.equal(WALK_SCREENS.length, 9);
  assert.deepEqual(WALK_SCREENS.map((s) => s.title), doc.map((d) => d.title));
  for (let i = 0; i < 9; i++) {
    assert.deepEqual(WALK_SCREENS[i].facts.map((f) => [f.key, f.label]), doc[i].facts.map((f) => [f.key, f.label]), doc[i].title);
    assert.equal(!!WALK_SCREENS[i].pick, doc[i].pick, doc[i].title + ': pick one');
  }
  // The page's wording for the walkthrough's own buttons and lines (followed by src/app.js).
  for (const s of ['"Start" and "Skip, show me everything"', '"Not sure,\n  ask me later"', '"Step 3 of 9"', '"These apply to you"', '"You said you do not have these"',
    '"Change an answer" and "That is right"', '"Set aside: N kinds you\n    said you do not have"', '"Not for you"', '"Change my answers"', '"Narrow it down: answer a few questions"']) {
    assert.ok(words(DOC).includes(words(s)), 'the page says ' + s);
  }
  const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  for (const s of ['\'Start\'', '\'Skip, show me everything\'', '\'Not sure, ask me later\'', '\'Step \' + n + \' of \'', '\'These apply to you\'', '\'You said you do not have these\'',
    '\'Change an answer\'', '\'That is right\'', '\'Set aside: \' + what', 'kinds you said you do not have', '\'Not for you\'', '\'Change my answers\'',
    '\'Narrow it down: answer a few questions\'', '\'Tick what you have\'', '\'A few questions first\'', '\'About three minutes. They let the notebook leave out what you do not have.\'']) {
    assert.ok(app.includes(s), 'src/app.js uses ' + s);
  }
});

test('step 6c item 1: every fact key in the page is on exactly one screen, and so it is in the code', () => {
  const docKeys = docScreens().flatMap((d) => d.facts.map((f) => f.key));
  assert.equal(new Set(docKeys).size, docKeys.length, 'no fact key on two screens of the page');
  assert.equal(new Set(WALK_FACTS).size, WALK_FACTS.length, 'no fact key on two screens of the code');
  assert.deepEqual(WALK_FACTS, docKeys);
  // Every backticked word of the page's screen list is one of them (nothing missed by the parser).
  const ticked = [...section('The nine screens and their facts').matchAll(/`(\w+)`/g)].map((m) => m[1]);
  assert.deepEqual(ticked, docKeys);
  assert.equal(WALK_FACTS.length, 61);
});

test('step 6c item 1: "Where you live" is one choice of three: own (ownsHome), rent (rents), or neither (both no)', () => {
  const home = WALK_SCREENS.find((s) => s.title === 'Where you live');
  const doc = docScreens().find((d) => d.title === 'Where you live');
  assert.equal(home.pick, true);
  assert.deepEqual(home.facts.map((f) => f.key), ['ownsHome', 'rents']);
  assert.deepEqual(doc.keyless, ['neither (I live with family or in a care home)']);
  assert.equal(home.neither, doc.keyless[0]);
  // "neither" answers both no: the rows that need only those two facts are set aside.
  const d = emptyData();
  const rows = setAsideRows({ ownsHome: 'no', rents: 'no' }, d);
  assert.deepEqual(rows.filter((id) => ROW_FACTS[id].every((f) => f === 'ownsHome' || f === 'rents')), ['debts/Home equity loan', 'insurance/Renters', 'property/Main home']);
  // Own: the renting rows only; rent: the owning rows only (with the other facts answered no).
  assert.ok(setAsideRows(allNo({ ownsHome: 'yes' }), d).includes('insurance/Renters'));
  assert.ok(!setAsideRows(allNo({ ownsHome: 'yes' }), d).includes('property/Main home'));
  assert.ok(setAsideRows(allNo({ rents: 'yes' }), d).includes('property/Main home'));
  assert.ok(!setAsideRows(allNo({ rents: 'yes' }), d).includes('insurance/Renters'));
});

test('step 6c item 1: the car-loan question is asked whatever the vehicle answer (the page sets no condition); a mortgage is not asked', () => {
  const owe = WALK_SCREENS.find((s) => s.title === 'Money you owe');
  assert.ok(owe.facts.some((f) => f.key === 'carLoan'));
  assert.ok(!WALK_FACTS.some((k) => /mortgage/i.test(k)));
  assert.match(section('The nine screens and their facts'), /A mortgage is not asked/);
  const d = emptyData();
  assert.ok(setAsideRows(allNo({ vehicle: 'yes' }), d).includes('debts/Car loan'), 'a car, no car loan: set aside');
  assert.ok(!setAsideRows(allNo({ carLoan: 'yes' }), d).includes('debts/Car loan'), 'no car, a car loan: kept');
  assert.deepEqual(ROW_FACTS['debts/Mortgage'], ['ownsHome', 'otherProperty'], 'the mortgage follows from owning a home or other property');
});

test('step 6c item 2: every row named in the page\'s map exists in the checklist word for word, and ROW_FACTS is that map exactly', () => {
  const map = docRowMap();
  assert.deepEqual(Object.keys(map), ['People', 'Money', 'Debts and regular bills', 'Insurance', 'Income and benefits', 'Home and property',
    'Utilities and services', 'Online accounts and devices', 'Documents', 'Pets']);
  const fromDoc = {};
  for (const [title, rows] of Object.entries(map)) {
    const part = partByTitle(title);
    assert.ok(part, 'a part named ' + title);
    if (Array.isArray(rows)) {
      assert.equal(part.section.categories, undefined, title + ' is one row');
      fromDoc[rowId(part.key)] = rows;
      continue;
    }
    for (const [label, facts] of Object.entries(rows)) {
      assert.ok(part.section.categories.includes(label), title + ': the checklist has a row "' + label + '"');
      assert.ok(!CATCH_ALL.has(label), title + ': ' + label + ' is a real row, not a catch-all');
      fromDoc[rowId(part.key, label)] = facts;
    }
  }
  assert.deepEqual(ROW_FACTS, fromDoc);
  assert.equal(Object.keys(ROW_FACTS).length, 86);
  // Every row id is a row of the checklist.
  const rows = new Set(checklist(emptyData()).parts.flatMap((p) => p.rows.map((r) => r.id)));
  for (const id of Object.keys(ROW_FACTS)) assert.ok(rows.has(id), id);
});

test('step 6c item 2: every fact a row needs is asked on a screen, and every fact asked decides at least one row', () => {
  const used = new Set(Object.values(ROW_FACTS).flat());
  for (const k of used) assert.ok(WALK_FACTS.includes(k), 'asked: ' + k);
  for (const k of WALK_FACTS) assert.ok(used.has(k), 'used by a row: ' + k);
});

test('step 6c item 2: what the page always keeps has no facts, so no answers set it aside', () => {
  const block = words(section('Which facts each checklist row needs').split('Always kept, whatever the answers:')[1]);
  for (const s of ['Start here, About me, Wishes', 'executor and backup executor', 'health insurance', 'birth certificate']) assert.ok(block.includes(s), s);
  const always = ['start', 'about', 'wishes', 'people/Executor', 'people/Backup executor', 'people/Doctor', 'people/Lawyer', 'people/Accountant or tax preparer',
    'people/Insurance agent', 'people/Other family', 'people/Clergy', 'people/Friend or neighbour', 'people/Beneficiary or heir', 'people/Funeral home',
    'money/Checking account', 'money/Savings account', 'money/Certificate of deposit', 'money/Credit card', 'debts/Membership or contract to cancel',
    'insurance/Health', 'utilities/Electricity', 'utilities/Water and sewer', 'utilities/Trash and recycling', 'utilities/Internet', 'utilities/Mobile phone',
    'online/Email', 'online/Phone (device passcode)', 'online/Computer', 'online/Shopping', 'online/Streaming or subscription',
    'attachments/Birth certificate', 'attachments/Insurance policy', 'attachments/Tax return', 'attachments/Driver\'s licence or state ID',
    'attachments/Passport', 'attachments/Social Security card', 'attachments/Credit report'];
  const rows = new Set(checklist(emptyData()).parts.flatMap((p) => p.rows.map((r) => r.id)));
  for (const id of always) {
    assert.ok(rows.has(id), 'a row: ' + id);
    assert.equal(ROW_FACTS[id], undefined, 'always kept: ' + id);
  }
  // Every row is either in the map or always kept: the two lists together are the whole checklist.
  assert.equal(always.length + Object.keys(ROW_FACTS).length, rows.size);
  const aside = new Set(setAsideRows(allNo(), emptyData()));
  for (const id of always) assert.ok(!aside.has(id), 'every answer no still keeps ' + id);
});

test('step 6c item 2: the rule: set aside only when EVERY listed fact is no; one fact not answered, or yes, keeps the row; a row with an entry is never set aside', () => {
  const d = emptyData();
  // All no: exactly the mapped rows.
  assert.deepEqual(setAsideRows(allNo(), d), Object.keys(ROW_FACTS));
  // Nothing answered: nothing.
  assert.deepEqual(setAsideRows({}, d), []);
  assert.deepEqual(setAsideRows(null, d), []);
  // A row of several facts: kept while any one is yes or not answered.
  const lease = 'debts/Lease or rental agreement'; // rents, vehicle, otherProperty
  assert.ok(setAsideRows(allNo(), d).includes(lease));
  for (const f of ['rents', 'vehicle', 'otherProperty']) {
    assert.ok(!setAsideRows(allNo({ [f]: 'yes' }), d).includes(lease), f + ' yes keeps it');
    const a = allNo(); delete a[f];
    assert.ok(!setAsideRows(a, d).includes(lease), f + ' not answered keeps it');
  }
  // An entry in the row: never set aside (a kind of card, and the one-row part Pets).
  const filled = normalizeData({ money: [{ id: 'm1', category: 'Pension', institution: 'Example Pension Fund' }], pets: [{ id: 'p1', name: 'Example Cat' }] });
  const rows = setAsideRows(allNo(), filled);
  assert.ok(!rows.includes('money/Pension'));
  assert.ok(!rows.includes('pets'));
  assert.ok(rows.includes('money/Annuity'));
  // Only 'no' counts as no.
  assert.deepEqual(setAsideRows({ annuity: false, crypto: 0, pension: 'No' }, d), []);
});

test('step 6c items 2 and 4: "That is right" marks the rows; a hand-set mark is never added, removed or changed; changing an answer takes the walkthrough\'s mark off, and puts it back', () => {
  // The owner had marked Annuity "none" by hand, and an unknown old mark is kept as it is.
  const d0 = normalizeData({ none: ['money/Annuity', 'money/Some old row'] });
  const answers = { annuity: 'no', crypto: 'no', pension: 'no', pets: 'yes' };
  const d1 = applyWalkthrough(d0, answers);
  assert.deepEqual(d1.walkthrough, { state: 'finished', answers: { pets: 'yes', pension: 'no', annuity: 'no', crypto: 'no' } });
  assert.deepEqual(d1.walkthroughNone, ['money/Pension', 'income/Pension payments', 'money/Cryptocurrency'].sort((a, b) => Object.keys(ROW_FACTS).indexOf(a) - Object.keys(ROW_FACTS).indexOf(b)));
  assert.ok(!d1.walkthroughNone.includes('money/Annuity'), 'the hand-set mark is not taken over');
  assert.deepEqual(d1.none.slice(0, 2), ['money/Annuity', 'money/Some old row'], 'hand-set marks kept, first, unchanged');
  assert.deepEqual(new Set(d1.none), new Set(['money/Annuity', 'money/Some old row', ...d1.walkthroughNone]));
  assert.deepEqual(normalizeData(d1), d1, 'what "That is right" gives is already normal');
  assert.deepEqual(d0.none, ['money/Annuity', 'money/Some old row'], 'the input is not changed (pure)');
  // Pension answered yes now: its two rows come back; Annuity answered yes: the hand-set mark stays.
  const d2 = applyWalkthrough(d1, Object.assign({}, answers, { pension: 'yes', annuity: 'yes' }));
  assert.deepEqual(d2.walkthroughNone, ['money/Cryptocurrency']);
  assert.ok(d2.none.includes('money/Annuity'), 'a hand-set mark is never removed');
  assert.ok(!d2.none.includes('money/Pension') && !d2.none.includes('income/Pension payments'));
  // And back to no: the marks are put back, as the walkthrough's.
  const d3 = applyWalkthrough(d2, answers);
  assert.deepEqual(d3.walkthroughNone, d1.walkthroughNone);
  assert.deepEqual(new Set(d3.none), new Set(d1.none));
  // Not sure (not answered) brings a row back too: "ask me later" keeps it.
  const d4 = applyWalkthrough(d3, { annuity: 'no', crypto: 'no', pets: 'yes' });
  assert.ok(!d4.none.includes('money/Pension'));
  // An entry written meanwhile: its mark is not put back, and taken off if it was the walkthrough's.
  const d5 = normalizeData(Object.assign({}, d3, { money: [{ id: 'c1', category: 'Cryptocurrency', institution: 'Example Coin Wallet' }] }));
  const d6 = applyWalkthrough(d5, answers);
  assert.ok(!d6.walkthroughNone.includes('money/Cryptocurrency'));
  assert.ok(!d6.none.includes('money/Cryptocurrency'));
});

test('step 6c item 2: Skip applies nothing: no mark set, the hand-set marks as they were, the walkthrough remembered as skipped', () => {
  const d0 = normalizeData({ none: ['pets'] });
  const d1 = skipWalkthrough(d0);
  assert.deepEqual(d1.none, ['pets']);
  assert.deepEqual(d1.walkthroughNone, []);
  assert.deepEqual(d1.walkthrough, { state: 'skipped', answers: {} });
  assert.deepEqual(normalizeData(d1), d1);
  assert.equal(checklist(d1).aside, 0);
});

test('step 6c item 3 (Node): a mark taken off (an entry written, or Undo) stops counting as the walkthrough\'s; marking by hand never makes it the walkthrough\'s', () => {
  const d1 = applyWalkthrough(emptyData(), { annuity: 'no' });
  assert.deepEqual(d1.walkthroughNone, ['money/Annuity']);
  const d2 = dropMark(d1, 'money/Annuity');
  assert.deepEqual([d2.none, d2.walkthroughNone], [[], []]);
  const d3 = dropMark(normalizeData({ none: ['pets'] }), 'pets');
  assert.deepEqual(d3.none, []);
  assert.equal('walkthroughNone' in d3, false, 'a notebook without the walkthrough keys does not gain them');
});

test('step 6c item 3 (Node): the checklist counts only rows that apply; set-aside rows are told apart; a part with every row set aside is "not for you"; the Next part is the first with something not done', () => {
  const d = applyWalkthrough(emptyData(), allNo({ spouse: 'yes', children: 'yes' }));
  const list = checklist(d);
  const pets = list.parts.find((p) => p.key === 'pets');
  assert.deepEqual([pets.notForYou, pets.total, pets.aside, pets.todo], [true, 0, 1, 0]);
  const money = list.parts.find((p) => p.key === 'money');
  assert.deepEqual([money.notForYou, money.total, money.aside], [false, 4, 11], 'Money: checking, savings, CD, credit card apply');
  assert.equal(list.aside, d.walkthroughNone.length);
  assert.equal(list.total + list.aside, checklist(emptyData()).total);
  assert.equal(list.none, 0, 'set-aside rows are not counted as done or not done');
  // A hand-set mark still counts as done (as before step 6c).
  const hand = normalizeData(Object.assign({}, d, { none: d.none.concat(['money/Checking account']) }));
  assert.equal(checklist(hand).none, 1);
  // No walkthrough: nothing is set aside, every count as before.
  const old = normalizeData({ none: ['money/Annuity', 'pets'] });
  const ol = checklist(old);
  assert.deepEqual([ol.aside, ol.parts.some((p) => p.notForYou), ol.none], [0, false, 2]);
  // Next: Start here first; then the first part with a row that applies and is not done.
  assert.equal(nextPart(d), 'start');
  const written = normalizeData(Object.assign({}, d, { start: 'Call Ada Example first.', about: { name: 'Ada Example' } }));
  assert.equal(nextPart(written), 'people');
  // Everything done: no Next part.
  const all = checklist(written);
  const marks = all.parts.flatMap((p) => p.rows.filter((r) => r.state === 'todo').map((r) => r.id));
  assert.equal(nextPart(normalizeData(Object.assign({}, written, { none: written.none.concat(marks.filter((id) => id !== 'about')), about: { name: 'Ada Example' } }))), null);
});

test('step 6c: the stored keys: normalizeData is deterministic and idempotent, drops unknown fact keys and bad answers, and drops walkthrough marks for rows that do not exist or are not marked', () => {
  const raw = {
    none: ['money/Annuity', 'pets', 'money/No such row', 'start'],
    walkthrough: { state: 'finished', answers: { annuity: 'no', pets: 'no', madeUpFact: 'no', crypto: 'maybe', spouse: true, pension: 'yes' }, extra: 1 },
    walkthroughNone: ['pets', 'money/Annuity', 'money/Annuity', 'money/No such row', 'start', 'money/Pension', 7, null]
  };
  const d = normalizeData(raw);
  assert.deepEqual(d.walkthrough, { state: 'finished', answers: { pets: 'no', pension: 'yes', annuity: 'no' } });
  assert.deepEqual(d.walkthroughNone, ['money/Annuity', 'pets'], 'only rows with facts, marked in none, once, in checklist order');
  assert.deepEqual(d.none, ['money/Annuity', 'pets', 'money/No such row', 'start'], 'the hand-set list is read as before');
  assert.deepEqual(normalizeData(d), d, 'idempotent');
  assert.deepEqual(normalizeData(JSON.parse(JSON.stringify(raw))), d, 'deterministic');
  assert.deepEqual(Object.keys(d).slice(-2), ['walkthrough', 'walkthroughNone']);
  // A state other than finished or skipped: no walkthrough at all (both keys gone); the marks stay as plain marks.
  for (const bad of [{ state: 'half', answers: {} }, { answers: { pets: 'no' } }, 'finished', null, [], 1]) {
    const x = normalizeData({ none: ['pets'], walkthrough: bad, walkthroughNone: ['pets'] });
    assert.deepEqual([('walkthrough' in x), ('walkthroughNone' in x), x.none], [false, false, ['pets']], J(bad));
  }
  // Missing walkthroughNone with a walkthrough: an empty list.
  assert.deepEqual(normalizeData({ walkthrough: { state: 'skipped' } }).walkthroughNone, []);
  assert.deepEqual(normalizeWalkthrough({ state: 'skipped', answers: 'x' }), { state: 'skipped', answers: {} });
});
const J = JSON.stringify;

test('step 6c item 5 (Node): a notebook without the new keys (trial, step 3, step 5, step 6) opens as before: the same keys, nothing set aside', () => {
  const KEYS = ['start', 'about', 'people', 'money', 'debts', 'insurance', 'income', 'property', 'utilities', 'online', 'attachments', 'pets', 'wishes', 'none', 'steps'];
  for (const raw of [{}, { people: [{ name: 'Ada Example' }] }, { none: ['money/Annuity'], steps: [1, 2] }, { none: ['pets'], steps: ['obituary'] }]) {
    const d = normalizeData(raw);
    assert.deepEqual(Object.keys(d), KEYS);
    assert.equal(checklist(d).aside, 0);
  }
});

test('step 6c: file format version 1 is unchanged: a notebook with the walkthrough keys seals and opens with the same header, the keys inside the payload', async () => {
  const { session } = await createVault('purple elephant tuesday morning', { iterations: 1000 });
  const d = applyWalkthrough(emptyData(), allNo({ pets: 'yes' }));
  const text = await sealVault(session, encodePayload(d, []));
  assert.equal(readVault(text).header.version, 1);
  const opened = await openVault(text, { password: 'purple elephant tuesday morning' });
  const back = decodePayload(opened.payload).data;
  assert.deepEqual(normalizeData(back), d);
});
