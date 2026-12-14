// A notebook as saved by step 3 (045214b), every field filled with made-up values, and where
// step 5 puts each of its values. Used by tests/notebook.test.mjs and tests/browser.test.mjs.
export const STEP3_RAW = {
  start: 'Call Ada Example first.\nThe car insurance renews in March.',
  people: [
    { id: 'p1', name: 'Ada Example', role: 'Daughter (made up)', phone: '555-0100', address: '1 Example Street\nSampletown', notes: 'Has a spare key.' },
    { id: 'p2', name: 'Dr. Sam Sample', role: 'Doctor (made up)', phone: '555-0101', address: '2 Clinic Road', notes: 'Appointments on Tuesdays.' }
  ],
  money: [
    { id: 'm1', institution: 'Example Bank', kind: 'Bank account', number: '12-34-56 7890', paid: 'Salary and pension are paid in here.', notes: 'Joint with Ada.' },
    { id: 'm2', institution: 'Example Card Co', kind: 'Credit or debit card', number: 'XXXX 1111', paid: 'Paid in full from Example Bank each month.', notes: 'Card in the desk drawer.' },
    { id: 'm3', institution: 'Example Home Loans', kind: 'Loan or mortgage', number: 'LN-0001-EX', paid: 'From Example Bank on the 1st.', notes: 'Ends in 2031.' },
    { id: 'm4', institution: 'Example Investments', kind: 'Investment', number: 'INV-2222', paid: 'Nothing paid in now.', notes: 'Statements by post.' },
    { id: 'm5', institution: 'Example Pension Fund', kind: 'Pension', number: 'PEN-3333', paid: 'Paid out monthly to Example Bank.', notes: 'Ask about the widow\'s pension.' },
    { id: 'm6', institution: 'Sample Insurance Co', kind: 'Insurance', number: 'POL-0000-EX', paid: 'Yearly from Example Bank in March.', notes: 'Car insurance.' },
    { id: 'm7', institution: 'Example Water', kind: 'Bill paid regularly', number: 'W-4444', paid: 'Direct debit monthly.', notes: 'Meter in the garden.' },
    { id: 'm8', institution: 'Example Club', kind: 'Other', number: 'CLUB-5', paid: 'Yearly by cheque.', notes: 'Membership.' },
    { id: 'm9', institution: 'Example Credit Union', kind: '', number: 'CU-6', paid: 'Nothing.', notes: 'Kind not chosen.' },
    { id: 'm10', institution: 'Example Odd Account', kind: 'Premium bonds', number: 'PB-7', paid: 'None.', notes: 'A kind written by hand.' }
  ],
  online: [
    { id: 'o1', site: 'Example Mail', user: 'ada.example', password: ' made-up pass 7731 ', second: 'A code is sent to the phone.', notes: 'Main email.' }
  ],
  home: [
    { id: 'h1', item: 'Electricity', details: 'Example Power. The meter is in the garage.', notes: 'Paid monthly.' },
    { id: 'h2', item: 'Spare keys', details: 'With Ada Example next door.', notes: 'The blue key is for the shed.' }
  ],
  attachments: [
    { id: 'f1', name: 'example-photo.png', type: 'image/png', size: 70, added: '2026-12-01', where: 'The photo album on the top shelf.' },
    { id: 'f2', name: 'example-will.pdf', type: 'application/pdf', size: 45, added: '2026-12-02', where: 'With the lawyer, Sam Sample.' }
  ],
  wishes: 'A quiet funeral. Play the example song.'
};

// Where each step-3 value goes: [step-3 part, id, field] -> [new part, field, the new value].
// (Step 6 added fields to Money and to Home and property; a step-3 entry gets each, empty.)
export const STEP3_EXPECT = {
  people: (c) => ({ part: 'people', card: { id: c.id, category: 'Other', name: c.name, role: c.role, phone: c.phone, email: '', address: c.address, notes: c.notes } }),
  online: (c) => ({ part: 'online', card: { id: c.id, category: 'Other online account', site: c.site, user: c.user, password: c.password, second: c.second, action: '', notes: c.notes } }),
  home: (c) => ({ part: 'property', card: { id: c.id, category: 'Other', what: c.item, paperwork: '', loan: '', access: '', worth: '', heir: '', notes: 'Details: ' + c.details + '\n' + c.notes } }),
  attachments: (c) => ({ part: 'attachments', card: { id: c.id, category: 'Other', name: c.name, where: c.where, notes: '', type: c.type, size: c.size, added: c.added } }),
  money: (c) => {
    const listed = (c.kind && c.kind !== 'Pension' && c.kind !== 'Other') ? 'Was listed as: ' + c.kind + '\n' : '';
    switch (c.kind) {
      case 'Loan or mortgage': case 'Bill paid regularly':
        return { part: 'debts', card: { id: c.id, category: 'Other regular bill', payee: c.institution, account: c.number, due: '', from: c.paid, notes: listed + c.notes } };
      case 'Insurance':
        return { part: 'insurance', card: { id: c.id, category: 'Other', company: c.institution, policy: c.number, covers: '', agent: '', beneficiary: '', premium: c.paid, notes: listed + c.notes } };
      default:
        return { part: 'money', card: { id: c.id, category: { Investment: 'Investment or brokerage account', Pension: 'Pension' }[c.kind] || 'Other',
          institution: c.institution, account: c.number, holders: '', access: '', users: '', notes: listed + 'How it is paid: ' + c.paid + '\n' + c.notes } };
    }
  }
};

