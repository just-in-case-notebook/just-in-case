// What the notebook holds, part by part, and the plain rules for reading it back, searching it
// and counting the checklist. No screen code here, so the tests can run it in Node.
// The parts, their dropdown categories and their fields follow docs/executor-checklist.md word for word.
//
// The notebook's contents are the `data` object inside the locked payload (src/core.js,
// encodePayload). File format version 1 is unchanged: these parts are optional keys of that object.
//   start:       text   "Start here": what to do in the first days
//   people:      cards  { id, category, name, role, phone, email, address, notes }
//   money:       cards  { id, category, institution, account, holders, access, notes }
//   debts:       cards  { id, category, payee, account, due, from, notes }
//   insurance:   cards  { id, category, company, policy, covers, agent, beneficiary, premium, notes }
//   income:      cards  { id, category, source, arrives, contact, notes }
//   property:    cards  { id, category, what, paperwork, loan, access, notes }
//   utilities:   cards  { id, category, company, account, contact, from, keep, notes }
//   online:      cards  { id, category, site, user, password, second, action, notes }
//   attachments: cards  { id, category, name, where, notes, type, size, added }  "Documents"
//                       (an attached copy's bytes are the payload file with the same id; a
//                       document may have none)
//   pets:        cards  { id, name, kind, vet, care, who, notes }
//   wishes:      text   funeral or memorial, burial or cremation, notes to the family
//   none:        list of checklist rows the owner marked "none" ("money/Annuity", "pets")
//   steps:       list of the executor's first steps ticked (1 to 11)
//
// A notebook saved by step 3 (045214b) held start, people, money { institution, kind, number,
// paid, notes }, online, home { item, details, notes }, attachments and wishes. normalizeData
// moves every value of it into this shape (see migrateMoney and the table in the step 5 report);
// nothing is dropped: a value with no field of its own goes into the entry's notes, labelled.

const NOTES = { name: 'notes', label: 'Notes', short: 'Notes', multi: true };

// Each card part: its key in `data`, the prefix of its form's element ids, its dropdown
// categories (if any) and its fields. The first field is the entry's name: the card's title and
// the only field an entry must have. A field marked secret is never searched and is hidden on
// screen until "Show" is pressed.
export const CARD_SECTIONS = [
  { key: 'people', prefix: 'p', title: 'People', cardClass: 'person', addId: 'add-person',
    intro: 'Family, the executor, the doctor, the lawyer, and anyone else who should be called.',
    add: 'Add a person', empty: 'No one added yet.', one: 'this person', untitled: '(no name)',
    addForm: 'Add a person', editForm: 'Change this person', categoryLabel: 'Kind of contact',
    categories: ['Spouse or partner', 'Child', 'Other family', 'Executor', 'Backup executor', 'Power of attorney (money)',
      'Power of attorney (health)', 'Guardian for children or pets', 'Doctor', 'Lawyer', 'Accountant or tax preparer',
      'Financial adviser', 'Insurance agent', 'Employer or HR', 'Clergy', 'Friend or neighbour', 'Other'],
    fields: [
      { name: 'name', label: 'Name', short: 'Name' },
      { name: 'role', label: 'Who they are', short: 'Who they are' },
      { name: 'phone', label: 'Phone', short: 'Phone', type: 'tel' },
      { name: 'email', label: 'Email', short: 'Email', type: 'email' },
      { name: 'address', label: 'Address', short: 'Address', multi: true },
      NOTES
    ] },
  { key: 'money', prefix: 'm', title: 'Money', cardClass: 'money', addId: 'add-money',
    intro: 'Bank accounts, cards, investments, retirement accounts, pensions, and money owed to the owner.',
    add: 'Add an account', empty: 'No accounts added yet.', one: 'this account', untitled: '(no name)',
    addForm: 'Add an account', editForm: 'Change this account', categoryLabel: 'Kind',
    categories: ['Checking account', 'Savings account', 'Certificate of deposit', 'Credit card', 'Investment or brokerage account',
      'Retirement account (401(k), IRA)', 'Pension', 'Annuity', 'Cryptocurrency', 'Safe deposit box', 'Money owed to the owner', 'Other'],
    fields: [
      { name: 'institution', label: 'Institution', short: 'Institution' },
      { name: 'account', label: 'Account (last four digits are enough)', short: 'Account' },
      { name: 'holders', label: 'Who else is on it, or the beneficiary', short: 'Who else is on it, or the beneficiary' },
      { name: 'access', label: 'How it is reached (online, branch, adviser)', short: 'How it is reached' },
      NOTES
    ] },
  { key: 'debts', prefix: 'db', title: 'Debts and regular bills', cardClass: 'debt', addId: 'add-debts',
    intro: 'Loans, the mortgage, property tax and other bills that come regularly.',
    add: 'Add a debt or bill', empty: 'No debts or bills added yet.', one: 'this debt or bill', untitled: '(no name)',
    addForm: 'Add a debt or bill', editForm: 'Change this debt or bill', categoryLabel: 'Kind',
    categories: ['Mortgage', 'Home equity loan', 'Car loan', 'Student loan', 'Personal loan', 'Medical bills', 'Property tax',
      'Other regular bill'],
    fields: [
      { name: 'payee', label: 'Lender or payee', short: 'Lender or payee' },
      { name: 'account', label: 'Account', short: 'Account' },
      { name: 'due', label: 'Amount and when due', short: 'Amount and when due' },
      { name: 'from', label: 'Paid automatically from (which account)', short: 'Paid automatically from' },
      NOTES
    ] },
  { key: 'insurance', prefix: 'in', title: 'Insurance', cardClass: 'insurance', addId: 'add-insurance',
    intro: 'Life, home, car, health and every other policy.',
    add: 'Add a policy', empty: 'No policies added yet.', one: 'this policy', untitled: '(no name)',
    addForm: 'Add a policy', editForm: 'Change this policy', categoryLabel: 'Kind',
    categories: ['Life', 'Home', 'Renters', 'Auto', 'Umbrella', 'Health', 'Medicare or supplement', 'Long-term care', 'Disability',
      'Pet', 'Other'],
    fields: [
      { name: 'company', label: 'Company', short: 'Company' },
      { name: 'policy', label: 'Policy number', short: 'Policy number' },
      { name: 'covers', label: 'What it covers', short: 'What it covers', multi: true },
      { name: 'agent', label: 'Agent or phone', short: 'Agent or phone' },
      { name: 'beneficiary', label: 'Beneficiary', short: 'Beneficiary' },
      { name: 'premium', label: 'Premium and how it is paid', short: 'Premium and how it is paid', multi: true },
      NOTES
    ] },
  { key: 'income', prefix: 'ic', title: 'Income and benefits', cardClass: 'income', addId: 'add-income',
    intro: 'Money that comes in. Social Security must be told of a death; payments for the month of death are usually returned.',
    add: 'Add income', empty: 'No income added yet.', one: 'this income', untitled: '(no name)',
    addForm: 'Add income', editForm: 'Change this income', categoryLabel: 'Kind',
    categories: ['Social Security', 'Pension payments', 'Veterans benefits', 'Employer pay or final paycheck', 'Rental income',
      'Other income'],
    fields: [
      { name: 'source', label: 'From', short: 'From' },
      { name: 'arrives', label: 'How it arrives (which account)', short: 'How it arrives' },
      { name: 'contact', label: 'Contact', short: 'Contact' },
      NOTES
    ] },
  { key: 'property', prefix: 'hp', title: 'Home and property', cardClass: 'property', addId: 'add-property',
    intro: 'The home, land, vehicles, valuables, and anything else owned.',
    add: 'Add property', empty: 'No property added yet.', one: 'this property', untitled: '(no name)',
    addForm: 'Add property', editForm: 'Change this property', categoryLabel: 'Kind',
    categories: ['Main home', 'Other property or land', 'Vehicle', 'Boat or recreational vehicle', 'Storage unit',
      'Valuables (jewellery, art, collections)', 'Firearms', 'Business interest', 'Other'],
    fields: [
      { name: 'what', label: 'What and where', short: 'What and where' },
      { name: 'paperwork', label: 'Deed, title or paperwork kept at', short: 'Deed, title or paperwork kept at' },
      { name: 'loan', label: 'Loan on it (if any)', short: 'Loan on it' },
      { name: 'access', label: 'Keys or access', short: 'Keys or access' },
      NOTES
    ] },
  { key: 'utilities', prefix: 'u', title: 'Utilities and services', cardClass: 'utility', addId: 'add-utilities',
    intro: 'Electricity, water, phones, internet, and the people who help around the home.',
    add: 'Add a utility or service', empty: 'No utilities or services added yet.', one: 'this utility or service', untitled: '(no name)',
    addForm: 'Add a utility or service', editForm: 'Change this utility or service', categoryLabel: 'Kind',
    categories: ['Electricity', 'Gas', 'Water and sewer', 'Trash and recycling', 'Internet', 'TV', 'Mobile phone', 'Home phone',
      'Home security or alarm', 'Lawn or snow', 'Cleaning or home help', 'Other service'],
    fields: [
      { name: 'company', label: 'Company', short: 'Company' },
      { name: 'account', label: 'Account number', short: 'Account number' },
      { name: 'contact', label: 'Phone or website', short: 'Phone or website' },
      { name: 'from', label: 'Paid automatically from', short: 'Paid automatically from' },
      { name: 'keep', label: 'Cancel or keep', short: 'Cancel or keep' },
      NOTES
    ] },
  { key: 'online', prefix: 'o', title: 'Online accounts and devices', cardClass: 'online', addId: 'add-online',
    intro: 'Email, the phone and computer, shopping, social media, streaming and other accounts.',
    add: 'Add an account or device', empty: 'No online accounts or devices added yet.', one: 'this account', untitled: '(no name)',
    addForm: 'Add an account or device', editForm: 'Change this account or device', categoryLabel: 'Kind',
    categories: ['Email', 'Phone (device passcode)', 'Computer', 'Password manager', 'Cloud storage and photos', 'Social media',
      'Shopping', 'Streaming or subscription', 'Other online account'],
    fields: [
      { name: 'site', label: 'Site or device', short: 'Site or device' },
      { name: 'user', label: 'User name', short: 'User name' },
      { name: 'password', label: 'Password', short: 'Password', secret: true },
      { name: 'second', label: 'Second sign-in step', short: 'Second sign-in step', multi: true },
      { name: 'action', label: 'What to do with it (keep, close, memorialize, download photos first)', short: 'What to do with it' },
      NOTES
    ] },
  { key: 'attachments', prefix: 'doc', title: 'Documents', cardClass: 'doc', addId: 'add-doc', listId: 'doc-list', files: true,
    intro: 'The will, powers of attorney, certificates and other papers: where each original is kept, and a copy if you like. Copies are locked inside the notebook with everything else.',
    add: 'Add a document without a copy', empty: 'No documents added yet.', one: 'this document', untitled: '(no name)',
    addForm: 'Add a document', editForm: 'Change this document', categoryLabel: 'Kind',
    categories: ['Will', 'Trust', 'Power of attorney (money)', 'Power of attorney (health) or advance directive',
      'Birth certificate', 'Marriage certificate', 'Divorce papers', 'Military discharge (DD-214)', 'Deed', 'Vehicle title',
      'Insurance policy', 'Tax return', 'Prenuptial agreement', 'Funeral pre-arrangement', 'Other'],
    fields: [
      { name: 'name', label: 'Name of the document', short: 'Name' },
      { name: 'where', label: 'Where the original is kept', short: 'Where the original is kept', multi: true },
      NOTES
    ] },
  { key: 'pets', prefix: 'pet', title: 'Pets', cardClass: 'pet', addId: 'add-pets',
    intro: 'Each animal, who looks after it, and what it needs.',
    add: 'Add a pet', empty: 'No pets added yet.', one: 'this pet', untitled: '(no name)',
    addForm: 'Add a pet', editForm: 'Change this pet',
    fields: [
      { name: 'name', label: 'Name', short: 'Name' },
      { name: 'kind', label: 'Kind', short: 'Kind' },
      { name: 'vet', label: 'Vet', short: 'Vet' },
      { name: 'care', label: 'Food and medicines', short: 'Food and medicines', multi: true },
      { name: 'who', label: 'Who takes them', short: 'Who takes them' },
      NOTES
    ] }
];

export const TEXT_SECTIONS = {
  start: { key: 'start', title: 'Start here',
    intro: 'What to do in the first days, in the owner\'s words: who to tell first, what must not lapse, where the papers are.',
    label: 'Start here', empty: 'Nothing written yet.' },
  wishes: { key: 'wishes', title: 'Wishes',
    intro: 'Funeral or memorial, burial or cremation, organ donation, obituary, notes to the family.',
    label: 'Wishes', empty: 'Nothing written yet.' }
};

// Every part in the order the notebook shows them.
export const ALL_PARTS = [
  { key: 'start', title: TEXT_SECTIONS.start.title, text: true, section: TEXT_SECTIONS.start },
  ...CARD_SECTIONS.map((s) => ({ key: s.key, title: s.title, text: false, section: s })),
  { key: 'wishes', title: TEXT_SECTIONS.wishes.title, text: true, section: TEXT_SECTIONS.wishes }
];

export const STEPS = [
  'Get at least ten certified copies of the death certificate (the funeral home usually orders them).',
  'Find the will and any trust; call the lawyer named under People.',
  'Secure the home, vehicles and valuables; keep insurance paid.',
  'Tell Social Security and any pension; return payments not due.',
  'Tell the banks, card companies and investment firms; ask what each needs.',
  'Forward the mail; keep paying the bills that keep the home safe (utilities, insurance, mortgage).',
  'Make a list of everything owned and owed, using this notebook.',
  'Ask the lawyer whether probate is needed and how to open an estate bank account.',
  'Tell the three credit bureaus and close credit cards and online accounts.',
  'File the final tax return and any estate return; keep records of every payment made for the estate.',
  'Pay debts before giving anything away; then distribute as the will says.'
];
export const STEPS_NOTE = 'This list is general guidance, not legal advice. Rules differ from state to state: ask a lawyer what applies here.';

// ---------------------------------------------------------------------------
// Reading a notebook back, including one saved by step 3.

// Step 3's money kinds, and where each goes. A kind that clearly fits a new category goes there;
// any other goes to "Other" of the part it belongs to. Whenever the new kind is not word for word
// the old one, the old wording is kept in the notes ("Was listed as: ..."), so nothing is
// guessed silently and nothing is lost.
export const MONEY_KIND_MAP = {
  'Bank account': { part: 'money', category: 'Other' },
  'Credit or debit card': { part: 'money', category: 'Other' },
  'Loan or mortgage': { part: 'debts', category: 'Other regular bill' },
  'Investment': { part: 'money', category: 'Investment or brokerage account' },
  'Pension': { part: 'money', category: 'Pension' },
  'Insurance': { part: 'insurance', category: 'Other' },
  'Bill paid regularly': { part: 'debts', category: 'Other regular bill' },
  'Other': { part: 'money', category: 'Other' },
  '': { part: 'money', category: 'Other' }
};
// The category a step-3 card of these parts gets (step 3 had no categories).
const EARLIER_CATEGORY = { people: 'Other', online: 'Other online account', attachments: 'Other' };

const str = (v) => (typeof v === 'string' ? v : '');
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v) => (Array.isArray(v) ? v.filter(isObj) : []);
const joinNotes = (...lines) => lines.filter((l) => l !== '').join('\n');
const isEarlierCard = (c) => typeof c.category !== 'string';

// A step-3 money card: { institution, kind, number, paid, notes } -> its new part and card.
export function migrateMoney(c) {
  const kind = str(c.kind);
  const to = MONEY_KIND_MAP[kind] || { part: 'money', category: 'Other' };
  const card = Object.assign({}, c);
  delete card.kind; delete card.number; delete card.paid;
  const listed = kind && kind !== to.category ? 'Was listed as: ' + kind : '';
  const inst = str(c.institution), num = str(c.number), paid = str(c.paid), notes = str(c.notes);
  card.category = to.category;
  if (to.part === 'debts') {
    delete card.institution;
    Object.assign(card, { payee: inst, account: num, from: paid, notes: joinNotes(listed, notes) });
  } else if (to.part === 'insurance') {
    delete card.institution;
    Object.assign(card, { company: inst, policy: num, premium: paid, notes: joinNotes(listed, notes) });
  } else {
    Object.assign(card, { institution: inst, account: num, notes: joinNotes(listed, paid ? 'How it is paid: ' + paid : '', notes) });
  }
  return { part: to.part, card };
}

// A step-3 home card: { item, details, notes } -> a Home and property card, kind "Other".
export function migrateHome(c) {
  const card = Object.assign({}, c);
  delete card.item; delete card.details;
  const details = str(c.details);
  card.category = 'Other';
  card.what = str(c.item);
  card.notes = joinNotes(details ? 'Details: ' + details : '', str(c.notes));
  return card;
}

// True when the notebook was saved by an earlier build (step 3 or the trial): opening it
// rearranges it, and the page says so.
export function isEarlierShape(raw) {
  const d = isObj(raw) ? raw : {};
  if (list(d.home).length) return true;
  return ['people', 'money', 'online', 'attachments'].some((k) => list(d[k]).some(isEarlierCard));
}

export function emptyData() {
  return normalizeData({});
}

// The data object as the page works with it: every part present and of the right kind, an
// earlier notebook's entries moved into the new parts. The same input always gives the same
// output, and normalizeData(normalizeData(x)) equals normalizeData(x). Anything else in the
// object (a key this version does not know, the locked copy's _rk) is left out; other fields of
// an entry are kept. An entry with no id gets one made from its part and place.
export function normalizeData(raw) {
  const d = isObj(raw) ? raw : {};
  const src = {};
  for (const s of CARD_SECTIONS) src[s.key] = list(d[s.key]);
  // Step 3's money cards go to Money, Debts or Insurance; its home cards to Home and property.
  const money = [];
  for (const c of src.money) {
    if (!isEarlierCard(c)) { money.push(c); continue; }
    const m = migrateMoney(c);
    if (m.part === 'money') money.push(m.card); else src[m.part] = src[m.part].concat([m.card]);
  }
  src.money = money;
  src.property = src.property.concat(list(d.home).map(migrateHome));
  for (const k of Object.keys(EARLIER_CATEGORY)) {
    src[k] = src[k].map((c) => (isEarlierCard(c) ? Object.assign({}, c, { category: EARLIER_CATEGORY[k] }) : c));
  }
  const taken = new Set();
  for (const s of CARD_SECTIONS) for (const c of src[s.key]) if (typeof c.id === 'string' && c.id) taken.add(c.id);
  const out = { start: str(d.start) };
  for (const s of CARD_SECTIONS) {
    out[s.key] = src[s.key].map((c, i) => {
      let id = typeof c.id === 'string' && c.id ? c.id : '';
      for (let n = i + 1; !id; n++) if (!taken.has(s.key + '-' + n)) { id = s.key + '-' + n; taken.add(id); }
      const card = Object.assign({}, c, { id });
      if (s.categories) card.category = str(c.category);
      for (const f of s.fields) card[f.name] = str(c[f.name]);
      if (s.files) {
        card.type = str(c.type); card.added = str(c.added);
        card.size = Number.isSafeInteger(c.size) && c.size >= 0 ? c.size : 0;
      }
      return card;
    });
  }
  out.wishes = str(d.wishes);
  out.none = Array.isArray(d.none) ? [...new Set(d.none.filter((x) => typeof x === 'string' && x))] : [];
  out.steps = Array.isArray(d.steps)
    ? [...new Set(d.steps.filter((n) => Number.isInteger(n) && n >= 1 && n <= STEPS.length))].sort((a, b) => a - b) : [];
  return out;
}

// ---------------------------------------------------------------------------
// The checklist: every category of every part (a part without categories is one row) is
// filled in, marked "none" by the owner, or not done yet. Something written always counts as
// filled in, even where "none" was marked before.
export function rowId(key, category) { return category == null ? key : key + '/' + category; }

// Catch-all choices in a dropdown: an entry may use them, but they are not rows of the checklist, because
// nobody can say "none" to "Other" (found 2026-12-12: the 102-row list asked about each "Other").
export const CATCH_ALL = new Set(['Other', 'Other regular bill', 'Other income', 'Other service', 'Other online account']);

export function checklist(data) {
  const none = new Set(data.none || []);
  const parts = ALL_PARTS.map((p) => {
    const rows = [];
    let unsorted = 0;
    if (p.text) {
      rows.push({ id: rowId(p.key), label: p.title, filled: data[p.key] !== '' ? 1 : 0 });
    } else if (p.section.categories) {
      const cards = data[p.key];
      for (const c of p.section.categories) if (!CATCH_ALL.has(c)) rows.push({ id: rowId(p.key, c), label: c, category: c, filled: cards.filter((x) => x.category === c).length });
      unsorted = cards.filter((x) => p.section.categories.indexOf(x.category) < 0).length;
    } else {
      rows.push({ id: rowId(p.key), label: p.title, filled: data[p.key].length });
    }
    for (const r of rows) r.state = r.filled ? 'filled' : none.has(r.id) ? 'none' : 'todo';
    const count = (st) => rows.filter((r) => r.state === st).length;
    return { key: p.key, title: p.title, rows, unsorted, filled: count('filled'), none: count('none'), todo: count('todo'), total: rows.length };
  });
  const sum = (k) => parts.reduce((a, p) => a + p[k], 0);
  return { parts, filled: sum('filled'), none: sum('none'), todo: sum('todo'), total: sum('total'), done: sum('filled') + sum('none') };
}

// ---------------------------------------------------------------------------
// Search.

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

// An entry matches on its kind or any field but a secret one.
export function cardMatches(section, card, query) {
  return (!!section.categories && matches(card.category, query)) || section.fields.some((f) => !f.secret && matches(card[f.name], query));
}

// What a search finds in the whole notebook: for each part, the ids of the entries found
// (or, for a text part, whether its text matches), and the total count.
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
  return found;
}
