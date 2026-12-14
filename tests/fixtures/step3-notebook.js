// What the notebook holds, section by section, and the plain rules for reading it back
// and searching it. No screen code here, so the tests can run it in Node.
//
// The notebook's contents are the `data` object inside the locked payload (src/core.js,
// encodePayload). File format version 1 is unchanged: these sections are optional keys of
// that object. A notebook saved by the trial build holds only `people` and `attachments`;
// normalizeData gives it every other section, empty.
//   start:       text   "Start here": what to do in the first days
//   people:      cards  { id, name, role, phone, address, notes }
//   money:       cards  { id, kind, institution, number, paid, notes }
//   online:      cards  { id, site, user, password, second, notes }
//   home:        cards  { id, item, details, notes }
//   attachments: list   { id, name, type, size, added, where }   (the bytes are the payload's files)
//   wishes:      text   funeral plans, notes to the family

export const MONEY_KINDS = ['Bank account', 'Credit or debit card', 'Loan or mortgage', 'Investment', 'Pension',
  'Insurance', 'Bill paid regularly', 'Other'];

// Each card section: its key in `data`, the prefix of its form's element ids, and its fields.
// The first field is the card's title and the only one a card must have.
// A field marked secret is never searched and is hidden on screen until "Show" is pressed.
export const CARD_SECTIONS = [
  { key: 'people', prefix: 'p', title: 'People', cardClass: 'person',
    intro: 'Family, doctor, lawyer, and anyone else who should be called.',
    add: 'Add a person', empty: 'No one added yet.', one: 'this person', untitled: '(no name)',
    addForm: 'Add a person', editForm: 'Change this person',
    fields: [
      { name: 'name', label: 'Name', short: 'Name' },
      { name: 'role', label: 'Who they are (for example: daughter, doctor, lawyer)', short: 'Who they are' },
      { name: 'phone', label: 'Phone', short: 'Phone', type: 'tel' },
      { name: 'address', label: 'Address', short: 'Address', multi: true },
      { name: 'notes', label: 'Notes', short: 'Notes', multi: true }
    ] },
  { key: 'money', prefix: 'm', title: 'Money and accounts', cardClass: 'money',
    intro: 'Bank accounts, cards, loans, investments, pensions, insurance and bills that are paid regularly.',
    add: 'Add an account', empty: 'No accounts added yet.', one: 'this account', untitled: '(no name)',
    addForm: 'Add an account', editForm: 'Change this account',
    fields: [
      { name: 'institution', label: 'Bank or company', short: 'Bank or company' },
      { name: 'kind', label: 'What it is', short: 'What it is', choices: MONEY_KINDS },
      { name: 'number', label: 'Account or policy number', short: 'Account number' },
      { name: 'paid', label: 'How it is paid (for example: from the Example Bank account on the 1st of each month)', short: 'How it is paid', multi: true },
      { name: 'notes', label: 'Notes', short: 'Notes', multi: true }
    ] },
  { key: 'online', prefix: 'o', title: 'Online accounts', cardClass: 'online',
    intro: 'Websites and apps: email, shopping, banking apps, social media.',
    add: 'Add an online account', empty: 'No online accounts added yet.', one: 'this online account', untitled: '(no name)',
    addForm: 'Add an online account', editForm: 'Change this online account',
    fields: [
      { name: 'site', label: 'Website or app', short: 'Website or app' },
      { name: 'user', label: 'User name or email', short: 'User name' },
      { name: 'password', label: 'Password', short: 'Password', secret: true },
      { name: 'second', label: 'Second sign-in step (for example: a code sent to a phone, an app, or backup codes and where they are)', short: 'Second sign-in step', multi: true },
      { name: 'notes', label: 'Notes', short: 'Notes', multi: true }
    ] },
  { key: 'home', prefix: 'hp', title: 'Home and practical', cardClass: 'home',
    intro: 'Electricity, water, vehicles, keys, the safe, storage, pets, and subscriptions to cancel.',
    add: 'Add an item', empty: 'Nothing added yet.', one: 'this item', untitled: '(no name)',
    addForm: 'Add an item', editForm: 'Change this item',
    fields: [
      { name: 'item', label: 'What it is (for example: electricity, the car, spare keys, the cat)', short: 'What it is' },
      { name: 'details', label: 'Details', short: 'Details', multi: true },
      { name: 'notes', label: 'Notes', short: 'Notes', multi: true }
    ] }
];

export const TEXT_SECTIONS = {
  start: { key: 'start', title: 'Start here', intro: 'What to do in the first days: who to tell, and what must not lapse.',
    label: 'Start here', empty: 'Nothing written yet.' },
  wishes: { key: 'wishes', title: 'Wishes', intro: 'Funeral plans, and anything to say to the family.',
    label: 'Wishes', empty: 'Nothing written yet.' }
};

const str = (v) => (typeof v === 'string' ? v : '');
const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : []);

export function emptyData() {
  return normalizeData({}, () => '');
}

// The data object as the page works with it: every section present and of the right kind.
// Anything else in the object (a key this version does not know, the locked copy's _rk) is left
// out. newId() gives an id to a card that has none, so it can still be changed or deleted.
export function normalizeData(raw, newId) {
  const d = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const out = { start: str(d.start) };
  for (const s of CARD_SECTIONS) {
    out[s.key] = list(d[s.key]).map((c) => {
      const card = Object.assign({}, c, { id: typeof c.id === 'string' && c.id ? c.id : newId() });
      for (const f of s.fields) card[f.name] = str(c[f.name]);
      return card;
    });
  }
  out.attachments = list(d.attachments).map((a) => Object.assign({}, a, {
    name: str(a.name), type: str(a.type), added: str(a.added), where: str(a.where),
    size: Number.isSafeInteger(a.size) && a.size >= 0 ? a.size : 0
  }));
  out.wishes = str(d.wishes);
  return out;
}

// Where a word is found in a text: [start, end] pairs, not overlapping, capital or small
// letters alike. The search is the whole of what was typed, spaces at its ends dropped.
export function matchRanges(text, query) {
  const q = String(query || '').trim();
  const t = str(text);
  if (!q || !t) return [];
  const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
  const out = [];
  let m;
  while ((m = re.exec(t)) !== null) {
    if (m[0].length === 0) { re.lastIndex++; continue; }
    out.push([m.index, m.index + m[0].length]);
  }
  return out;
}

export function matches(text, query) {
  return matchRanges(text, query).length > 0;
}

export function cardMatches(section, card, query) {
  return section.fields.some((f) => !f.secret && matches(card[f.name], query));
}

export function documentMatches(doc, query) {
  return matches(doc.name, query) || matches(doc.where, query);
}

// What a search finds in the whole notebook: for each section, the ids of the cards found
// (or, for a text section, whether its text matches), and the total count.
export function searchNotebook(data, query) {
  const found = { count: 0 };
  for (const k of Object.keys(TEXT_SECTIONS)) {
    found[k] = matches(data[k], query);
    if (found[k]) found.count++;
  }
  for (const s of CARD_SECTIONS) {
    found[s.key] = data[s.key].filter((c) => cardMatches(s, c, query)).map((c) => c.id);
    found.count += found[s.key].length;
  }
  found.attachments = data.attachments.filter((a) => documentMatches(a, query)).map((a) => a.id);
  found.count += found.attachments.length;
  return found;
}
