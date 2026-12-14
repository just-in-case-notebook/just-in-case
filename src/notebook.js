// What the notebook holds, part by part, and the plain rules for reading it back, searching it
// and counting the checklist. No screen code here, so the tests can run it in Node.
// The parts, their dropdown categories and their fields follow docs/executor-checklist.md word for word.
//
// The notebook's contents are the `data` object inside the locked payload (src/core.js,
// encodePayload). File format version 1 is unchanged: these parts are optional keys of that object.
//   start:       text   "Start here": what to do in the first days
//   about:       record { name, othernames, born, birthplace, ssn, marital, father, mother, military,
//                       citizenship, employer, notes }  "About me" (step 6): one record, not a list
//   people:      cards  { id, category, name, role, phone, email, address, notes }
//   money:       cards  { id, category, institution, account, holders, access, users, notes }
//   debts:       cards  { id, category, payee, account, due, from, notes }
//   insurance:   cards  { id, category, company, policy, covers, agent, beneficiary, premium, notes }
//   income:      cards  { id, category, source, arrives, contact, notes }
//   property:    cards  { id, category, what, paperwork, loan, access, worth, heir, notes }
//   utilities:   cards  { id, category, company, account, contact, from, keep, notes }
//   online:      cards  { id, category, site, user, password, second, action, notes }
//   attachments: cards  { id, category, name, where, notes, type, size, added }  "Documents"
//                       (an attached copy's bytes are the payload file with the same id; a
//                       document may have none)
//   pets:        cards  { id, name, kind, vet, care, medicines, history, who, backup, fund, notes }
//   wishes:      text   funeral or memorial, burial or cremation, notes to the family
//   none:        list of checklist rows the owner marked "none" ("money/Annuity", "pets")
//   steps:       list of the KEYS of the executor's first steps ticked ("death-certificates", ...),
//                in the order of the list
//   walkthrough: { state: 'finished' | 'skipped', answers: { <fact key>: 'yes' | 'no' } }  the opening
//                walkthrough (step 6c); a fact not in answers was not answered. Optional: absent in a
//                notebook where it was never finished or skipped.
//   walkthroughNone: list of the rows of `none` that the walkthrough set (never a hand-set mark);
//                present exactly when `walkthrough` is. A hand-set mark is in `none` and not here.
//
// Step 6 (2026-12-13) only ADDS: the About me record, categories (each placed before its part's
// catch-all), fields, and nine first steps. Nothing is renamed or removed. A notebook saved by
// step 5 (3df71f9) held `steps` as the NUMBERS 1 to 11 of its eleven steps; a notebook saved from
// step 6 on holds them as KEYS (strings). The two are told apart by the kind of each item: an
// integer is a step-5 number and is read as the key of the same sentence (STEP5_KEYS); a string
// is a key. No build ever saved a string there before step 6, and step 6 never saves a number, so
// a notebook already in the new form is never read as numbers (normalizeSteps).
//
// A notebook saved by step 3 (045214b) held start, people, money { institution, kind, number,
// paid, notes }, online, home { item, details, notes }, attachments and wishes. normalizeData
// moves every value of it into this shape (see migrateMoney and the table in the step 5 report);
// nothing is dropped: a value with no field of its own goes into the entry's notes, labelled.

// innerHint: shown under every Notes box of a version 2 notebook (the design of format version 2).
const NOTES = { name: 'notes', label: 'Notes', short: 'Notes', multi: true,
  innerHint: 'Notes are not behind the inner lock; put numbers and passwords in their own boxes.' };

// Each card part: its key in `data`, the prefix of its form's element ids, its dropdown
// categories (if any) and its fields. The first field is the entry's name: the card's title and
// the only field an entry must have. A field marked secret is never searched and is hidden on
// screen until "Show" is pressed. A field's `spoken` name, where it has one, is what a screen
// reader hears on its Show button ("Show the Social Security number"); otherwise its short name
// in small letters.
// A field marked `sealed: true` is behind the inner lock of a version 2 notebook (file format
// version 2, docs/crypto-design.md): its value is kept in the inner part, and is in the page only
// once the same password or recovery key has been typed again. Documents' `files: { sealed: true }`
// does the same for the attached copies' bytes (a document's name and where the original is kept
// are not sealed). These flags are the one list of what is sealed: everything below and in
// src/app.js is driven from them (sealedFields, eachSealedSlot).
export const CARD_SECTIONS = [
  { key: 'people', prefix: 'p', title: 'People', cardClass: 'person', addId: 'add-person',
    intro: 'Family, the executor, the doctor, the lawyer, and anyone else who should be called.',
    add: 'Add a person', empty: 'No one added yet.', one: 'this person', untitled: '(no name)',
    addForm: 'Add a person', editForm: 'Change this person', categoryLabel: 'Kind of contact',
    categories: ['Spouse or partner', 'Child', 'Other family', 'Executor', 'Backup executor', 'Power of attorney (money)',
      'Power of attorney (health)', 'Guardian for children or pets', 'Doctor', 'Lawyer', 'Accountant or tax preparer',
      'Financial adviser', 'Insurance agent', 'Employer or HR', 'Clergy', 'Friend or neighbour',
      'Beneficiary or heir', 'Funeral home', 'Someone who owes me money', 'Other'],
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
      'Retirement account (401(k), IRA)', 'Pension', 'Annuity', 'Cryptocurrency', 'Safe deposit box', 'Money owed to the owner',
      'Health savings account (HSA)', 'Savings bonds or stock certificates on paper', 'Rewards points or airline miles', 'Cash kept at home', 'Other'],
    categoryHints: { 'Money owed to the owner': 'Say who owes it, how to reach them and what was agreed.' },
    fields: [
      { name: 'institution', label: 'Institution', short: 'Institution' },
      { name: 'account', label: 'Account (last four digits are enough)', short: 'Account', sealed: true },
      { name: 'holders', label: 'Who else is on it, or the beneficiary', short: 'Who else is on it, or the beneficiary' },
      { name: 'access', label: 'How it is reached (online, branch, adviser)', short: 'How it is reached' },
      { name: 'users', label: 'Other people allowed to use it (authorized users)', short: 'Other people allowed to use it' },
      NOTES
    ] },
  { key: 'debts', prefix: 'db', title: 'Debts and regular bills', cardClass: 'debt', addId: 'add-debts',
    intro: 'Loans, the mortgage, property tax and other bills that come regularly.',
    add: 'Add a debt or bill', empty: 'No debts or bills added yet.', one: 'this debt or bill', untitled: '(no name)',
    addForm: 'Add a debt or bill', editForm: 'Change this debt or bill', categoryLabel: 'Kind',
    categories: ['Mortgage', 'Home equity loan', 'Car loan', 'Student loan', 'Personal loan', 'Medical bills', 'Property tax',
      'Lease or rental agreement', 'Membership or contract to cancel', 'Money owed to a person', 'Other regular bill'],
    fields: [
      { name: 'payee', label: 'Lender or payee', short: 'Lender or payee' },
      { name: 'account', label: 'Account', short: 'Account', sealed: true },
      { name: 'due', label: 'Amount and when due', short: 'Amount and when due' },
      { name: 'from', label: 'Paid automatically from (which account)', short: 'Paid automatically from' },
      NOTES
    ] },
  { key: 'insurance', prefix: 'in', title: 'Insurance', cardClass: 'insurance', addId: 'add-insurance',
    intro: 'Life, home, car, health and every other policy.',
    add: 'Add a policy', empty: 'No policies added yet.', one: 'this policy', untitled: '(no name)',
    addForm: 'Add a policy', editForm: 'Change this policy', categoryLabel: 'Kind',
    categories: ['Life', 'Home', 'Renters', 'Auto', 'Umbrella', 'Health', 'Medicare or supplement', 'Long-term care', 'Disability',
      'Pet', 'Travel or accident', 'Burial or funeral', 'Other'],
    fields: [
      { name: 'company', label: 'Company', short: 'Company' },
      { name: 'policy', label: 'Policy number', short: 'Policy number', sealed: true },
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
      'Union, fraternal or association benefit', 'Employer benefits (life insurance, retirement plan)', 'Royalties', 'Other income'],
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
      'Valuables (jewellery, art, collections)', 'Firearms', 'Business interest', 'Rental property', 'Timeshare', 'Burial plot', 'Other'],
    fields: [
      { name: 'what', label: 'What and where', short: 'What and where' },
      { name: 'paperwork', label: 'Deed, title or paperwork kept at', short: 'Deed, title or paperwork kept at' },
      { name: 'loan', label: 'Loan on it (if any)', short: 'Loan on it' },
      { name: 'access', label: 'Keys or access', short: 'Keys or access', sealed: true },
      { name: 'worth', label: 'About what it is worth', short: 'About what it is worth' },
      { name: 'heir', label: 'Who should have it', short: 'Who should have it' },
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
      { name: 'account', label: 'Account number', short: 'Account number', sealed: true },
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
      'Shopping', 'Streaming or subscription', 'Authenticator app or security key', 'Website or domain name I own', 'Other online account'],
    fields: [
      { name: 'site', label: 'Site or device', short: 'Site or device' },
      { name: 'user', label: 'User name', short: 'User name' },
      { name: 'password', label: 'Password', short: 'Password', secret: true, sealed: true },
      { name: 'second', label: 'Second sign-in step', short: 'Second sign-in step', multi: true, sealed: true },
      { name: 'action', label: 'What to do with it (keep, close, memorialize, download photos first)', short: 'What to do with it' },
      NOTES
    ] },
  { key: 'attachments', prefix: 'doc', title: 'Documents', cardClass: 'doc', addId: 'add-doc', listId: 'doc-list', files: { sealed: true },
    intro: 'The will, powers of attorney, certificates and other papers: where each original is kept, and a copy if you like. Copies are locked inside the notebook with everything else.',
    add: 'Add a document without a copy', empty: 'No documents added yet.', one: 'this document', untitled: '(no name)',
    addForm: 'Add a document', editForm: 'Change this document', categoryLabel: 'Kind',
    categories: ['Will', 'Trust', 'Power of attorney (money)', 'Power of attorney (health) or advance directive',
      'Birth certificate', 'Marriage certificate', 'Divorce papers', 'Military discharge (DD-214)', 'Deed', 'Vehicle title',
      'Insurance policy', 'Tax return', 'Prenuptial agreement', 'Funeral pre-arrangement',
      'Driver\'s licence or state ID', 'Passport', 'Social Security card', 'Military ID', 'Credit report',
      'Citizenship or naturalization papers', 'Lease', 'Loan papers', 'Business papers', 'Other'],
    categoryHints: { 'Credit report': 'A copy from each of Equifax, Experian and TransUnion shows your heirs which accounts are really yours.' },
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
      { name: 'medicines', label: 'Medicines and allergies', short: 'Medicines and allergies', multi: true },
      { name: 'history', label: 'Vaccines and medical history', short: 'Vaccines and medical history', multi: true },
      { name: 'who', label: 'Who takes them', short: 'Who takes them' },
      { name: 'backup', label: 'Backup carer', short: 'Backup carer' },
      { name: 'fund', label: 'Money set aside for their care', short: 'Money set aside for their care' },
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

// About me (step 6): one record, not a list. What a funeral home, a death certificate and most forms
// ask for. The Social Security number is secret: hidden on screen until Show, never searched, saved
// exactly as typed, and printed only by "Print a paper copy" with everything.
export const ABOUT = { key: 'about', prefix: 'ab', title: 'About me',
  intro: 'What a funeral home, a death certificate and most forms ask for.',
  empty: 'Nothing written yet.', fill: 'Fill this in', change: 'Change these details', form: 'About me',
  fields: [
    { name: 'name', label: 'Full legal name', short: 'Full legal name' },
    { name: 'othernames', label: 'Other names used (maiden, former)', short: 'Other names used' },
    { name: 'born', label: 'Date of birth', short: 'Date of birth' },
    { name: 'birthplace', label: 'Place of birth', short: 'Place of birth' },
    { name: 'ssn', label: 'Social Security number', short: 'Social Security number', spoken: 'Social Security number', secret: true, sealed: true },
    { name: 'marital', label: 'Marital status and spouse\'s full name', short: 'Marital status and spouse\'s full name' },
    { name: 'father', label: 'Father\'s full name', short: 'Father\'s full name' },
    { name: 'mother', label: 'Mother\'s full name, with her maiden name', short: 'Mother\'s full name, with her maiden name' },
    { name: 'military', label: 'Military service (branch, dates, discharge)', short: 'Military service', multi: true },
    { name: 'citizenship', label: 'Citizenship', short: 'Citizenship' },
    { name: 'employer', label: 'Employer or last employer', short: 'Employer or last employer' },
    NOTES
  ] };

// Every part in the order the notebook shows them.
export const ALL_PARTS = [
  { key: 'start', title: TEXT_SECTIONS.start.title, text: true, section: TEXT_SECTIONS.start },
  { key: 'about', title: ABOUT.title, text: false, record: true, section: ABOUT },
  ...CARD_SECTIONS.map((s) => ({ key: s.key, title: s.title, text: false, section: s })),
  { key: 'wishes', title: TEXT_SECTIONS.wishes.title, text: true, section: TEXT_SECTIONS.wishes }
];

// The executor's first steps (step 6: twenty). Each has a fixed key: a tick is saved as the key, so
// it stays on the same sentence however the list grows. Keys are never reused or changed.
export const STEPS = [
  { key: 'death-certificates', text: 'Get at least ten certified copies of the death certificate (the funeral home usually orders them).' },
  { key: 'obituary', text: 'Keep dated copies of the obituary or newspaper notice; some companies ask for them as further proof.' },
  { key: 'will-and-lawyer', text: 'Find the will and any trust; call the lawyer named under People.' },
  { key: 'secure-property', text: 'Secure the home, vehicles and valuables; keep insurance paid.' },
  { key: 'social-security', text: 'Tell Social Security and any pension; return payments not due.' },
  { key: 'medicare', text: 'Tell Medicare and any other health insurer.' },
  { key: 'banks', text: 'Tell the banks, card companies and investment firms; ask what each needs.' },
  { key: 'claim-benefits', text: 'Claim what is owed to the estate or the family: life insurance, veterans\' burial and survivor benefits, and benefits from an employer, union or association.' },
  { key: 'mail-and-bills', text: 'Forward the mail; keep paying the bills that keep the home safe (utilities, insurance, mortgage).' },
  { key: 'inventory', text: 'Make a list of everything owned and owed, using this notebook.' },
  { key: 'probate', text: 'Ask the lawyer whether probate is needed and how to open an estate bank account.' },
  { key: 'letters', text: 'If probate is needed, the court gives the executor a paper proving they may act (often called letters testamentary). Banks and others will ask for it.' },
  { key: 'safe-deposit-box', text: 'Open the safe deposit box, if there is one. The bank will usually ask for a death certificate, proof you are the executor and photo ID.' },
  { key: 'credit-bureaus', text: 'Tell the three credit bureaus and close credit cards and online accounts.' },
  { key: 'creditors', text: 'Tell the people and companies owed money; check each bill is real before paying it.' },
  { key: 'end-contracts', text: 'End leases, memberships and subscriptions that are no longer needed.' },
  { key: 'unclaimed-property', text: 'Look for forgotten money: each state keeps an unclaimed property list that can be searched free. Look again after a few months.' },
  { key: 'tax-returns', text: 'File the final tax return and any estate return; keep records of every payment made for the estate.' },
  { key: 'estate-diary', text: 'Keep a diary of the time you spend and what you did for the estate.' },
  { key: 'distribute', text: 'Pay debts before giving anything away; then distribute as the will says.' }
];
// Step 5 saved a tick as the number (1 to 11) of its step in its own eleven-step list. These are
// the keys of the same eleven sentences, in step 5's order (now at 1, 3, 4, 5, 7, 9, 10, 11, 14,
// 18 and 20). Fixed for ever: it describes notebooks already saved.
export const STEP5_KEYS = ['death-certificates', 'will-and-lawyer', 'secure-property', 'social-security', 'banks', 'mail-and-bills',
  'inventory', 'probate', 'credit-bureaus', 'tax-returns', 'distribute'];
export const STEPS_NOTE = 'This list is general guidance, not legal advice. Rules differ from state to state: ask a lawyer what applies here. Written for the United States.';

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
// Every lookup by a key that comes from notebook data goes through own(): a stored kind such as
// "__proto__", "constructor" or "toString" must never find a member of Object.prototype.
export const own = (o, k) => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
// A copy of an entry's own fields. A field named "__proto__" (JSON.parse makes it an ordinary own
// field) is left out: copied by Object.assign it would set the copy's prototype instead.
const copy = (o) => {
  const out = {};
  for (const k of Object.keys(o)) if (k !== '__proto__') out[k] = o[k];
  return out;
};
const list = (v) => (Array.isArray(v) ? v.filter(isObj) : []);
const joinNotes = (...lines) => lines.filter((l) => l !== '').join('\n');
const isEarlierCard = (c) => typeof own(c, 'category') !== 'string';

// A step-3 money card: { institution, kind, number, paid, notes } -> its new part and card.
export function migrateMoney(c) {
  const kind = str(own(c, 'kind'));
  const to = own(MONEY_KIND_MAP, kind) || { part: 'money', category: 'Other' };
  const card = copy(c);
  delete card.kind; delete card.number; delete card.paid;
  const listed = kind && kind !== to.category ? 'Was listed as: ' + kind : '';
  const inst = str(own(c, 'institution')), num = str(own(c, 'number')), paid = str(own(c, 'paid')), notes = str(own(c, 'notes'));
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
  const card = copy(c);
  delete card.item; delete card.details;
  const details = str(own(c, 'details'));
  card.category = 'Other';
  card.what = str(own(c, 'item'));
  card.notes = joinNotes(details ? 'Details: ' + details : '', str(own(c, 'notes')));
  return card;
}

// True when the notebook was saved by an earlier build (step 3 or the trial): opening it
// rearranges it, and the page says so.
export function isEarlierShape(raw) {
  const d = isObj(raw) ? raw : {};
  if (list(d.home).length) return true;
  return ['people', 'money', 'online', 'attachments'].some((k) => list(d[k]).some(isEarlierCard));
}

// The ticked steps as this version keeps them: the keys, in the order of the list, each once. An
// integer is a step-5 number (1 to 11) and becomes the key of the same sentence; a string is a key
// and is kept if this version knows it. Anything else is dropped. normalizeSteps(normalizeSteps(x))
// equals normalizeSteps(x), because the output holds only known keys (strings).
export function normalizeSteps(v) {
  if (!Array.isArray(v)) return [];
  const known = new Set(STEPS.map((s) => s.key));
  const on = new Set();
  for (const x of v) {
    if (Number.isInteger(x) && x >= 1 && x <= STEP5_KEYS.length) on.add(STEP5_KEYS[x - 1]);
    else if (typeof x === 'string' && known.has(x)) on.add(x);
  }
  return STEPS.filter((s) => on.has(s.key)).map((s) => s.key);
}

// The About me record: every field a string (a secret one exactly as it was, never trimmed); other
// keys of the record are kept, as they are on a card.
export function normalizeAbout(v) {
  const a = isObj(v) ? v : {};
  const out = copy(a);
  for (const f of ABOUT.fields) out[f.name] = str(own(a, f.name));
  return out;
}

// True when the About me record has something written in any field. has (optional, a Set): the
// sealed places that hold a value while the inner lock is closed (their values are not in about).
export function aboutFilled(about, has) {
  return ABOUT.fields.some((f) => str((about || {})[f.name]) !== '' || (!!has && !!f.sealed && has.has(aboutPlace(f))));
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
    src[k] = src[k].map((c) => (isEarlierCard(c) ? Object.assign(copy(c), { category: EARLIER_CATEGORY[k] }) : c));
  }
  const taken = new Set();
  for (const s of CARD_SECTIONS) for (const c of src[s.key]) { const id = own(c, 'id'); if (typeof id === 'string' && id) taken.add(id); }
  const out = { start: str(d.start), about: normalizeAbout(d.about) };
  for (const s of CARD_SECTIONS) {
    out[s.key] = src[s.key].map((c, i) => {
      const given = own(c, 'id');
      let id = typeof given === 'string' && given ? given : '';
      for (let n = i + 1; !id; n++) if (!taken.has(s.key + '-' + n)) { id = s.key + '-' + n; taken.add(id); }
      const card = Object.assign(copy(c), { id });
      if (s.categories) card.category = str(own(c, 'category'));
      for (const f of s.fields) card[f.name] = str(own(c, f.name));
      if (s.files) {
        card.type = str(own(c, 'type')); card.added = str(own(c, 'added'));
        const size = own(c, 'size');
        card.size = Number.isSafeInteger(size) && size >= 0 ? size : 0;
      }
      return card;
    });
  }
  out.wishes = str(d.wishes);
  out.none = Array.isArray(d.none) ? [...new Set(d.none.filter((x) => typeof x === 'string' && x))] : [];
  out.steps = normalizeSteps(d.steps);
  // Step 6c: both keys or neither. A notebook without them opens as before, with everything showing.
  const walk = normalizeWalkthrough(d.walkthrough);
  if (walk) {
    out.walkthrough = walk;
    out.walkthroughNone = normalizeWalkMarks(d.walkthroughNone, out.none);
  }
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

// A row the walkthrough marked "none" (and that holds no entry) is "set aside": it is not counted
// and the checklist folds it away. A part whose every row is set aside is "not for you".
// has (optional): as for aboutFilled.
export function checklist(data, has) {
  const none = new Set(data.none || []);
  const walked = new Set(data.walkthroughNone || []);
  const parts = ALL_PARTS.map((p) => {
    const rows = [];
    let unsorted = 0;
    if (p.text) {
      rows.push({ id: rowId(p.key), label: p.title, filled: data[p.key] !== '' ? 1 : 0 });
    } else if (p.record) {
      // Nobody can say "none" to About me: it is about the owner, who always exists.
      rows.push({ id: rowId(p.key), label: p.title, filled: aboutFilled(data[p.key], has) ? 1 : 0, noNone: true });
    } else if (p.section.categories) {
      const cards = data[p.key];
      const hints = p.section.categoryHints || {};
      for (const c of p.section.categories) {
        if (!CATCH_ALL.has(c)) rows.push({ id: rowId(p.key, c), label: c, category: c, hint: own(hints, c) || '', filled: cards.filter((x) => x.category === c).length });
      }
      unsorted = cards.filter((x) => p.section.categories.indexOf(x.category) < 0).length;
    } else {
      rows.push({ id: rowId(p.key), label: p.title, filled: data[p.key].length });
    }
    for (const r of rows) {
      r.state = r.filled ? 'filled' : none.has(r.id) && !r.noNone ? 'none' : 'todo';
      r.aside = r.state === 'none' && walked.has(r.id);
    }
    const shown = rows.filter((r) => !r.aside);
    const count = (st) => shown.filter((r) => r.state === st).length;
    return { key: p.key, title: p.title, rows, unsorted, filled: count('filled'), none: count('none'), todo: count('todo'), total: shown.length,
      aside: rows.length - shown.length, notForYou: rows.length > 0 && shown.length === 0 };
  });
  const sum = (k) => parts.reduce((a, p) => a + p[k], 0);
  return { parts, filled: sum('filled'), none: sum('none'), todo: sum('todo'), total: sum('total'), aside: sum('aside'), done: sum('filled') + sum('none') };
}

// The first part, in the order of the notebook, with a row that applies and is not done yet; null
// when there is none. The "Next:" card names it.
export function nextPart(data, has) {
  const p = checklist(data, has).parts.find((x) => x.todo > 0);
  return p ? p.key : null;
}

// ---------------------------------------------------------------------------
// The opening walkthrough (step 6c), word for word from docs/walkthrough-quiz.md: nine screens, each
// tick box one fact (yes or no), and for each checklist row the facts that make it relevant. A row
// is set aside only when EVERY fact it lists was answered no; a fact not answered keeps the row; a
// row with no facts (not in ROW_FACTS) is always kept; a row that holds an entry is never set aside;
// a hand-set "none" mark is never added, removed or changed by the walkthrough.
const fact = (key, label) => ({ key, label });
export const WALK_SCREENS = [
  { key: 'family', title: 'Your family', facts: [fact('spouse', 'a husband, wife or partner'), fact('children', 'children'), fact('pets', 'pets')] },
  // One choice of three: "neither" answers both facts no.
  { key: 'home', title: 'Where you live', pick: true, neither: 'neither (I live with family or in a care home)',
    facts: [fact('ownsHome', 'I own my home'), fact('rents', 'I rent')] },
  { key: 'own', title: 'Things you own', facts: [fact('vehicle', 'a car or other vehicle'), fact('boat', 'a boat, camper or RV'),
    fact('otherProperty', 'other property, land, a rental or a timeshare'), fact('storage', 'a storage unit'), fact('safeBox', 'a safe deposit box'),
    fact('valuables', 'jewellery, art or collections worth something'), fact('firearms', 'firearms'), fact('business', 'a business, or part of one'),
    fact('burialPlot', 'a burial plot already bought')] },
  { key: 'money', title: 'Money', facts: [fact('investments', 'investments or a brokerage account'),
    fact('retirement', 'a retirement account such as a 401(k) or IRA'), fact('pension', 'a pension'), fact('annuity', 'an annuity'),
    fact('hsa', 'a health savings account'), fact('bonds', 'savings bonds or paper stock certificates'), fact('crypto', 'cryptocurrency'),
    fact('points', 'rewards points or airline miles worth keeping'), fact('cashHome', 'cash kept at home'), fact('owedToMe', 'someone owes me money')] },
  // The car loan is asked whatever the vehicle answer; a mortgage is not asked.
  { key: 'owe', title: 'Money you owe', facts: [fact('carLoan', 'a car loan'), fact('studentLoan', 'a student loan'), fact('personalLoan', 'a personal loan'),
    fact('medicalBills', 'medical bills being paid off'), fact('owesPerson', 'money owed to a person')] },
  { key: 'insurance', title: 'Insurance', facts: [fact('lifeIns', 'life insurance'), fact('medicare', 'Medicare'), fact('ltc', 'long-term care'),
    fact('disability', 'disability'), fact('umbrella', 'an umbrella policy'), fact('travelIns', 'travel or accident'), fact('burialIns', 'burial or funeral insurance')] },
  { key: 'work', title: 'Work, service and income', facts: [fact('working', 'I am still working'), fact('military', 'I served in the military'),
    fact('socialSecurity', 'I receive Social Security'), fact('union', 'I belong to a union, lodge or association that pays benefits'),
    fact('royalties', 'I earn royalties')] },
  { key: 'papers', title: 'Papers', facts: [fact('will', 'a will'), fact('trust', 'a trust'), fact('poaMoney', 'a power of attorney for money'),
    fact('poaHealth', 'a power of attorney for health, or an advance directive'), fact('divorced', 'I have been divorced'), fact('widowed', 'I have been widowed'),
    fact('prenup', 'a prenuptial agreement'), fact('funeralPre', 'a funeral already arranged or paid for'),
    fact('naturalized', 'I became a citizen by naturalization')] },
  { key: 'online', title: 'Online and at home', facts: [fact('passwordManager', 'a password manager'), fact('socialMedia', 'social media'),
    fact('cloud', 'photos or files kept online'), fact('authenticator', 'an authenticator app or security key'),
    fact('domain', 'a website or domain name of my own'), fact('gas', 'gas service'), fact('homePhone', 'a home phone line'),
    fact('tv', 'cable or satellite TV'), fact('alarm', 'a home alarm'), fact('lawn', 'lawn or snow service'), fact('cleaning', 'cleaning or home help')] }
];
export const WALK_FACTS = WALK_SCREENS.flatMap((s) => s.facts.map((f) => f.key));

// Each part's rows and the facts each needs (a part without categories, Pets, is one row: its
// facts are given as a list). A row not listed is always kept.
const WALK_MAP = {
  people: { 'Spouse or partner': ['spouse'], 'Child': ['children'], 'Guardian for children or pets': ['children', 'pets'],
    'Employer or HR': ['working'], 'Financial adviser': ['investments', 'retirement'], 'Power of attorney (money)': ['poaMoney'],
    'Power of attorney (health)': ['poaHealth'], 'Someone who owes me money': ['owedToMe'] },
  money: { 'Investment or brokerage account': ['investments'], 'Retirement account (401(k), IRA)': ['retirement'], 'Pension': ['pension'],
    'Annuity': ['annuity'], 'Cryptocurrency': ['crypto'], 'Safe deposit box': ['safeBox'], 'Money owed to the owner': ['owedToMe'],
    'Health savings account (HSA)': ['hsa'], 'Savings bonds or stock certificates on paper': ['bonds'],
    'Rewards points or airline miles': ['points'], 'Cash kept at home': ['cashHome'] },
  debts: { 'Mortgage': ['ownsHome', 'otherProperty'], 'Home equity loan': ['ownsHome'], 'Car loan': ['carLoan'], 'Student loan': ['studentLoan'],
    'Personal loan': ['personalLoan'], 'Medical bills': ['medicalBills'], 'Property tax': ['ownsHome', 'otherProperty'],
    'Lease or rental agreement': ['rents', 'vehicle', 'otherProperty'], 'Money owed to a person': ['owesPerson'] },
  insurance: { 'Life': ['lifeIns'], 'Home': ['ownsHome', 'otherProperty'], 'Renters': ['rents'], 'Auto': ['vehicle', 'boat'], 'Umbrella': ['umbrella'],
    'Medicare or supplement': ['medicare'], 'Long-term care': ['ltc'], 'Disability': ['disability'], 'Pet': ['pets'],
    'Travel or accident': ['travelIns'], 'Burial or funeral': ['burialIns'] },
  income: { 'Social Security': ['socialSecurity'], 'Pension payments': ['pension'], 'Veterans benefits': ['military'],
    'Employer pay or final paycheck': ['working'], 'Rental income': ['otherProperty'], 'Union, fraternal or association benefit': ['union'],
    'Employer benefits (life insurance, retirement plan)': ['working', 'pension', 'retirement'], 'Royalties': ['royalties'] },
  property: { 'Main home': ['ownsHome'], 'Other property or land': ['otherProperty'], 'Vehicle': ['vehicle'], 'Boat or recreational vehicle': ['boat'],
    'Storage unit': ['storage'], 'Valuables (jewellery, art, collections)': ['valuables'], 'Firearms': ['firearms'], 'Business interest': ['business'],
    'Rental property': ['otherProperty'], 'Timeshare': ['otherProperty'], 'Burial plot': ['burialPlot'] },
  utilities: { 'Gas': ['gas'], 'TV': ['tv'], 'Home phone': ['homePhone'], 'Home security or alarm': ['alarm'], 'Lawn or snow': ['lawn'],
    'Cleaning or home help': ['cleaning'] },
  online: { 'Password manager': ['passwordManager'], 'Cloud storage and photos': ['cloud'], 'Social media': ['socialMedia'],
    'Authenticator app or security key': ['authenticator'], 'Website or domain name I own': ['domain'] },
  attachments: { 'Will': ['will'], 'Trust': ['trust'], 'Power of attorney (money)': ['poaMoney'],
    'Power of attorney (health) or advance directive': ['poaHealth'], 'Marriage certificate': ['spouse', 'divorced', 'widowed'], 'Divorce papers': ['divorced'],
    'Military discharge (DD-214)': ['military'], 'Military ID': ['military'], 'Deed': ['ownsHome', 'otherProperty'], 'Vehicle title': ['vehicle', 'boat'],
    'Prenuptial agreement': ['prenup'], 'Funeral pre-arrangement': ['funeralPre'], 'Citizenship or naturalization papers': ['naturalized'],
    'Lease': ['rents', 'otherProperty'], 'Loan papers': ['carLoan', 'studentLoan', 'personalLoan', 'ownsHome', 'otherProperty', 'owedToMe'],
    'Business papers': ['business'] },
  pets: ['pets']
};
// Row id -> the facts it needs, in the order of the checklist.
export const ROW_FACTS = (() => {
  const out = {};
  for (const p of ALL_PARTS) {
    const m = WALK_MAP[p.key];
    if (!m) continue;
    if (Array.isArray(m)) { out[rowId(p.key)] = m.slice(); continue; }
    for (const c of p.section.categories) if (m[c]) out[rowId(p.key, c)] = m[c].slice();
  }
  return out;
})();

// The stored answers: only known facts, each 'yes' or 'no' (a fact not answered is absent), in the
// order of the screens; the state 'finished' or 'skipped'. Anything else gives null (no walkthrough).
export function normalizeWalkthrough(v) {
  if (!isObj(v) || (v.state !== 'finished' && v.state !== 'skipped')) return null;
  const a = isObj(v.answers) ? v.answers : {};
  const answers = {};
  for (const k of WALK_FACTS) { const v = own(a, k); if (v === 'yes' || v === 'no') answers[k] = v; }
  return { state: v.state, answers };
}

// The walkthrough's own marks: each once, only rows that exist and have facts, only marks that are
// in `none`; in the order of the checklist.
function normalizeWalkMarks(v, none) {
  const given = new Set(Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
  const inNone = new Set(none);
  return Object.keys(ROW_FACTS).filter((id) => given.has(id) && inNone.has(id));
}

// The rows the answers set aside (pure): every fact the row lists answered no, and nothing written
// in the row. In the order of the checklist. A hand-set "none" row may be among them; it stays the
// owner's own mark (applyWalkthrough).
export function setAsideRows(answers, data) {
  const a = isObj(answers) ? answers : {};
  const out = [];
  for (const p of checklist(data).parts) {
    for (const r of p.rows) {
      const facts = own(ROW_FACTS, r.id);
      if (!facts || !facts.length || r.filled) continue;
      if (facts.every((f) => own(a, f) === 'no')) out.push(r.id);
    }
  }
  return out;
}

// "That is right" (pure): the answers are kept as finished; each mark the walkthrough set earlier
// that no longer qualifies is taken off; each row that now qualifies and is not already marked is
// marked, and remembered as the walkthrough's. A hand-set mark is never added, removed or changed.
export function applyWalkthrough(data, answers) {
  const walk = normalizeWalkthrough({ state: 'finished', answers });
  const before = new Set(data.walkthroughNone || []);
  const hand = data.none.filter((id) => !before.has(id));
  const handSet = new Set(hand);
  const marks = setAsideRows(walk.answers, data).filter((id) => !handSet.has(id));
  return Object.assign({}, data, { none: hand.concat(marks), walkthrough: walk, walkthroughNone: marks });
}

// "Skip, show me everything" (pure): nothing is set aside; the walkthrough is remembered as skipped.
export function skipWalkthrough(data) {
  const prev = normalizeWalkthrough(data.walkthrough);
  return Object.assign({}, data, { walkthrough: { state: 'skipped', answers: prev ? prev.answers : {} },
    walkthroughNone: normalizeWalkMarks(data.walkthroughNone, data.none) });
}

// A "none" mark taken off (an entry written in its row, or "Undo" pressed): off the walkthrough's
// list too, so it no longer counts as the walkthrough's mark.
export function dropMark(data, id) {
  const out = Object.assign({}, data, { none: data.none.filter((x) => x !== id) });
  if (Array.isArray(data.walkthroughNone)) out.walkthroughNone = data.walkthroughNone.filter((x) => x !== id);
  return out;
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

// The About me record matches on any field but the secret one.
export function aboutMatches(about, query) {
  return ABOUT.fields.some((f) => !f.secret && matches((about || {})[f.name], query));
}

// An entry matches on its kind or any field but a secret one.
export function cardMatches(section, card, query) {
  return (!!section.categories && matches(card.category, query)) || section.fields.some((f) => !f.secret && matches(card[f.name], query));
}

// What a search finds in the whole notebook: for each part, the ids of the entries found
// (or, for a text part or About me, whether it matches), and the total count.
export function searchNotebook(data, query) {
  const found = { count: 0 };
  found.about = aboutMatches(data.about, query);
  if (found.about) found.count++;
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

// ---------------------------------------------------------------------------
// Attached copies of documents (step 6d).

// The most the attached copies may hold, all together: 200 MB. A file is checked by its size
// before any of it is read; past this, the page asks the person to keep the original elsewhere
// and write down where it is.
export const MAX_ATTACHED_BYTES = 200 * 1024 * 1024;

// True when a file of newSize bytes may be attached beside copies already holding heldBytes.
// Anything that is not a plain size (missing, negative, not a number) is refused.
export function roomToAttach(heldBytes, newSize) {
  return Number.isSafeInteger(heldBytes) && Number.isSafeInteger(newSize) && heldBytes >= 0 && newSize >= 0 &&
    heldBytes + newSize <= MAX_ATTACHED_BYTES;
}

// The file name "Save a copy to this computer" gives a document: control characters and the
// characters that turn the direction of text around (U+200E, U+200F, U+202A to U+202E, U+2066 to
// U+2069; they can make "fdp.exe" look like "exe.pdf") are taken out, spaces at the ends dropped;
// nothing left gives "document".
export function cleanFileName(name) {
  const s = str(name).replace(/[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g, '').trim();
  return s || 'document';
}

// ---------------------------------------------------------------------------
// The inner lock (file format version 2, step 6e). Driven only by the `sealed: true` flags above.
// A sealed "place" names one sealed value: "about/<field>" ("about/ssn"), "<part>/<entry id>/<field>"
// ("online/<id>/password"), or "attachments/<entry id>/file" for an attached copy's bytes. Places
// and ids come from the file: they are only ever Map keys, Set members and string comparisons here,
// never property names looked up on an object.

export const sealedFields = (sec) => sec.fields.filter((f) => f.sealed);
export const filesSealed = (sec) => !!(sec.files && sec.files.sealed);
export const aboutPlace = (f) => ABOUT.key + '/' + f.name;
export const cardPlace = (sec, id, name) => sec.key + '/' + id + '/' + name;
export const filePlace = (sec, id) => sec.key + '/' + id + '/file';
// The page's own pseudo-place for a recovery key waiting to be printed, carried only inside the
// inner part of the locked unsaved copy (memory only; never in a saved file).
export const RK_PLACE = '_rk';

// Every sealed slot the notebook has room for, in a fixed order (About me, then each card part in
// the order of the notebook, each entry in order, its sealed fields, then its attached copy):
// fn(place, kind, sec, entry, field), kind 'about', 'field' or 'file'.
export function eachSealedSlot(data, fn) {
  for (const f of sealedFields(ABOUT)) fn(aboutPlace(f), 'about', ABOUT, data.about, f);
  for (const sec of CARD_SECTIONS) {
    const fields = sealedFields(sec);
    const files = filesSealed(sec);
    if (!fields.length && !files) continue;
    for (const c of data[sec.key]) {
      for (const f of fields) fn(cardPlace(sec, c.id, f.name), 'field', sec, c, f);
      if (files) fn(filePlace(sec, c.id), 'file', sec, c, null);
    }
  }
}

// True when an entry (a card of sec) holds a sealed value: in the open notebook (data and files),
// or, with the inner lock closed, by the outer part's list of places that hold one (has, a Set).
export function entryHoldsSealed(sec, c, files, has) {
  for (const f of sealedFields(sec)) if (str(c[f.name]) !== '' || (has && has.has(cardPlace(sec, c.id, f.name)))) return true;
  if (filesSealed(sec) && ((files && files.has(c.id)) || (has && has.has(filePlace(sec, c.id))))) return true;
  return false;
}

// The notebook split for sealing (file format version 2): the outer part's data (every sealed
// field emptied; the data object given is not changed) and the inner part { has, fields, files }.
// files: the attached copies' bytes by entry id (a Map); a copy whose entry is gone is left out,
// as in version 1. Throws if two slots would have the same place (two entries of one part with the
// same id): no build makes such a notebook, and sealing it could not keep the values apart.
export function splitSealed(data, files) {
  const out = Object.assign({}, data, { about: copy(data.about) });
  for (const sec of CARD_SECTIONS) if (sealedFields(sec).length || filesSealed(sec)) out[sec.key] = data[sec.key].map(copy);
  const byId = new Map();
  for (const sec of CARD_SECTIONS) byId.set(sec.key, new Map(out[sec.key].map((c) => [c.id, c])));
  const has = [], fields = [], list = [], seen = new Set();
  eachSealedSlot(data, (place, kind, sec, entry, f) => {
    if (seen.has(place)) throw new Error('two entries share the id of ' + sec.key + ' entry');
    seen.add(place);
    if (kind === 'file') {
      if (files && files.has(entry.id)) { has.push(place); list.push({ id: entry.id, bytes: files.get(entry.id) }); }
      return;
    }
    const v = str(entry[f.name]);
    const target = kind === 'about' ? out.about : byId.get(sec.key).get(entry.id);
    target[f.name] = '';
    if (v !== '') { has.push(place); fields.push([place, v]); }
  });
  return { data: out, inner: { has, fields, files: list } };
}

// True when the outer data of a version 2 notebook is as the writer leaves it: every sealed field
// empty, and every place in has a slot this notebook has, each once (RK_PLACE too when allowRk:
// the locked unsaved copy). Checked when the outer part is opened; false means "damaged".
export function outerAgrees(data, has, allowRk) {
  const slots = new Set();
  let empty = true;
  eachSealedSlot(data, (place, kind, sec, entry, f) => {
    slots.add(place);
    if (kind !== 'file' && str(entry[f.name]) !== '') empty = false;
  });
  if (!empty) return false;
  const seen = new Set();
  for (const p of has) {
    if (typeof p !== 'string' || seen.has(p)) return false;
    seen.add(p);
    if (!slots.has(p) && !(allowRk && p === RK_PLACE)) return false;
  }
  return true;
}

// The inner part merged into the open notebook: returns { data, files, rk } (new objects; the
// ones given are not changed). The inner part must hold exactly the places the outer part said
// hold a value (has), each value not empty, each file once; otherwise it throws ("damaged"). A
// place in has whose slot is gone throws too: the page never deletes an entry that holds a sealed
// value while the inner lock is closed, so that would be a value lost.
export function mergeSealed(data, files, has, inner) {
  const want = new Set(has);
  const values = new Map();
  for (const [place, value] of inner.fields) {
    if (!want.has(place) || values.has(place) || value === '') throw new Error('bad');
    values.set(place, value);
  }
  const bytes = new Map();
  for (const f of inner.files) {
    if (typeof f.id !== 'string' || bytes.has(f.id)) throw new Error('bad');
    bytes.set(f.id, f.bytes);
  }
  const out = Object.assign({}, data, { about: copy(data.about) });
  for (const sec of CARD_SECTIONS) if (sealedFields(sec).length || filesSealed(sec)) out[sec.key] = data[sec.key].map(copy);
  const filesOut = new Map(files);
  const used = new Set();
  eachSealedSlot(out, (place, kind, sec, entry, f) => {
    if (kind === 'file') {
      const id = entry.id;
      if (want.has(place)) {
        if (!bytes.has(id)) throw new Error('bad');
        filesOut.set(id, bytes.get(id));
        used.add(place);
      }
      return;
    }
    if (values.has(place)) { entry[f.name] = values.get(place); used.add(place); }
  });
  for (const id of bytes.keys()) if (!want.has(filePlace(CARD_SECTIONS.find(filesSealed), id))) throw new Error('bad');
  const rk = values.has(RK_PLACE) ? values.get(RK_PLACE) : null;
  if (rk !== null) used.add(RK_PLACE);
  // Every place the outer part named was found (a missing one would be a value lost).
  for (const p of want) if (!used.has(p)) throw new Error('bad');
  return { data: out, files: filesOut, rk };
}

// ---------------------------------------------------------------------------
// The paper copy (step 6f; docs/paper-copy-and-keeping-safe.md). Pure: it turns the notebook into
// a plain description of the sheet, and the page (src/app.js) draws that. A sensitive value (a
// field marked `sealed: true`, or an attached copy) is read ONLY when the copy is "with
// everything"; a copy that leaves them out never touches the values, only whether one is held
// (the entry's own text, or, with the inner lock closed, the outer part's list `has`). Attached
// copies are never printed, in either kind: a document is listed by its name and where the
// original is kept.
export const IN_LOCKED_WORDS = 'In the locked notebook';
export const PAPER_MISSING = { key: 'missing', title: 'What is still missing' };
export const PAPER_STEPS = { key: 'steps', title: 'First steps for the executor' };

// The tick boxes of the print page: one per part of the notebook that holds anything, in the
// notebook's order, then "What is still missing" and "First steps for the executor". has: as for
// aboutFilled (null when nothing is locked).
export function paperChoices(data, has) {
  const marked = new Set([...(data.none || []), ...(data.walkthroughNone || [])]);
  const marks = (key) => [...marked].some((id) => id === key || id.startsWith(key + '/'));
  const out = [];
  for (const p of ALL_PARTS) {
    const holds = p.text ? data[p.key] !== '' : p.record ? aboutFilled(data[p.key], has) : data[p.key].length > 0;
    if (holds || marks(p.key)) out.push({ key: p.key, title: p.title });
  }
  out.push(PAPER_MISSING, PAPER_STEPS);
  return out;
}

// The sheet. opts: { all: true for "with everything", include: Set of the keys of paperChoices
// ticked, date }. has: the places that hold a value while the inner lock is closed, or null.
// "With everything" cannot be made while the inner lock is closed: the values are not in the page.
export function paperModel(data, files, has, opts) {
  const all = !!opts.all;
  if (all && has) throw new Error('the inner lock is closed');
  const choices = paperChoices(data, has);
  const included = (k) => opts.include.has(k);
  const leftOut = choices.filter((c) => !included(c.key)).map((c) => c.title);
  const walked = new Set(data.walkthroughNone || []);
  const none = new Set((data.none || []).filter((id) => !walked.has(id)));
  // A sensitive line: with everything, the value in full (never empty); otherwise only that it exists.
  const line = (label, value, held, multi) => {
    if (all) return value !== '' ? { label, value, mono: true, multi: !!multi } : null;
    return held ? { label, locked: true } : null;
  };
  const plain = (f, v) => (v !== '' ? { label: f.short, value: v, multi: !!f.multi } : null);
  const fieldLine = (f, v, place) => (f.sealed ? line(f.short, str(v), str(v) !== '' || (!!has && has.has(place)), f.multi) : plain(f, str(v)));
  const noneNote = (sec) => {
    const marks = sec.categories ? sec.categories.filter((c) => none.has(rowId(sec.key, c)) && !data[sec.key].some((x) => x.category === c))
      : (none.has(rowId(sec.key)) && !data[sec.key].length ? ['none at all'] : []);
    return marks.length ? 'Marked "none" by the owner: ' + marks.join(', ') + '.' : null;
  };
  const asideNote = (sec) => {
    const marks = sec.categories ? sec.categories.filter((c) => walked.has(rowId(sec.key, c)) && !data[sec.key].some((x) => x.category === c))
      : (walked.has(rowId(sec.key)) && !data[sec.key].length ? [sec.title] : []);
    return marks.length ? 'None: ' + marks.join(', ') + (marks.length === 1 ? '. The owner said there is none.' : '. The owner said there is none of these.') : null;
  };
  const partOf = (p) => {
    if (p.text) return { key: p.key, title: p.title, text: data[p.key], notes: data[p.key] === '' && none.has(rowId(p.key)) ? ['Marked "none" by the owner.'] : [] };
    if (p.record) {
      const lines = ABOUT.fields.map((f) => fieldLine(f, data.about[f.name], aboutPlace(f))).filter(Boolean);
      return { key: p.key, title: p.title, entries: lines.length ? [{ title: null, lines }] : [], notes: [] };
    }
    const sec = p.section;
    const entries = data[sec.key].map((c) => {
      const lines = [];
      if (sec.categories && c.category) lines.push({ label: sec.categoryLabel, value: c.category });
      for (const f of sec.fields.slice(1)) {
        if (sec.files && f.name === 'where') continue;
        const l = fieldLine(f, c[f.name], cardPlace(sec, c.id, f.name));
        if (l) lines.push(l);
      }
      if (sec.files) {
        lines.push({ label: 'Where the original is kept', value: str(c.where) || 'not written down.', multi: true });
        const held = (!!files && files.has(c.id)) || (!!has && has.has(filePlace(sec, c.id)));
        if (held) lines.push(all ? { label: 'Attached copy', value: 'kept in the notebook, not printed here' } : { label: 'Attached copy', locked: true });
      }
      return { title: str(c[sec.fields[0].name]) || sec.untitled, lines };
    });
    return { key: p.key, title: p.title, entries, notes: [noneNote(sec), asideNote(sec)].filter(Boolean) };
  };
  const ticked = new Set(data.steps || []);
  const list = checklist(data, has);
  return {
    all,
    date: opts.date,
    cover: { owner: str(data.about && data.about.name), leftOut },
    steps: included('steps') ? STEPS.map((s) => ({ text: s.text, done: ticked.has(s.key) })) : null,
    parts: ALL_PARTS.filter((p) => included(p.key) && choices.some((c) => c.key === p.key)).map(partOf),
    missing: included('missing') ? list.parts.map((p) => ({ title: p.title, labels: p.rows.filter((r) => r.state === 'todo' && !r.aside).map((r) => r.label) })).filter((p) => p.labels.length) : null
  };
}
