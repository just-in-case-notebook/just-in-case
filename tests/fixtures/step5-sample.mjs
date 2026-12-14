// A notebook as saved by step 5 (3df71f9): every part with at least one entry, every field of
// every part filled with made-up values, "none" marks, and ticks on the first steps (saved by
// step 5 as the numbers 1 to 11 of its eleven-step list). Pass it through the step-5 module's own
// normalizeData (tests/fixtures/step5-notebook.js, exactly src/notebook.js at 3df71f9) to get what
// the step-5 page held and saved. Used by tests/notebook.test.mjs and tests/browser.test.mjs.
export const STEP5_RAW = {
  start: 'Call Ada Example first.\nThe car insurance renews in March.',
  people: [
    { id: 'p1', category: 'Child', name: 'Ada Example', role: 'Daughter (made up)', phone: '555-0100', email: 'ada@example.invalid', address: '1 Example Street\nSampletown', notes: 'Has a spare key.' },
    { id: 'p2', category: 'Lawyer', name: 'Sam Sample', role: 'Lawyer (made up)', phone: '555-0101', email: 'sam@example.invalid', address: '2 Court Road', notes: 'Holds the will.' }
  ],
  money: [
    { id: 'm1', category: 'Checking account', institution: 'Example Bank', account: '7890', holders: 'Ada Example (made up)', access: 'Online and at the branch', notes: 'Pension paid in here.' },
    { id: 'm2', category: 'Other', institution: 'Example Odd Account', account: 'PB-7', holders: 'Nobody else', access: 'By post', notes: 'A catch-all entry.' }
  ],
  debts: [
    { id: 'd1', category: 'Mortgage', payee: 'Example Home Loans', account: 'LN-0001', due: '$900 on the 1st', from: 'Example Bank', notes: 'Ends in 2031.' }
  ],
  insurance: [
    { id: 'i1', category: 'Auto', company: 'Sample Insurance Co', policy: 'POL-0000-EX', covers: 'The car', agent: 'Pat Example, 555-0102', beneficiary: 'Ada Example', premium: 'Yearly in March\nfrom Example Bank', notes: 'Renews in March.' }
  ],
  income: [
    { id: 'c1', category: 'Social Security', source: 'Example Agency', arrives: 'Example Bank', contact: '555-0103', notes: 'Tell them of a death.' }
  ],
  property: [
    { id: 'h1', category: 'Main home', what: 'The house at 1 Example Street', paperwork: 'The grey box in the hall cupboard', loan: 'Example Home Loans', access: 'Spare keys with Ada Example next door.', notes: 'The blue key is for the shed.' }
  ],
  utilities: [
    { id: 'u1', category: 'Electricity', company: 'Example Power', account: 'EP-123', contact: 'examplepower.invalid', from: 'Example Bank', keep: 'Keep until the house is sold.', notes: 'Meter in the garage.' }
  ],
  online: [
    { id: 'o1', category: 'Email', site: 'Example Mail', user: 'ada.example', password: ' made-up pass 7731 ', second: 'A code is sent to the phone.', action: 'Close after a year.', notes: 'Main email.' }
  ],
  attachments: [
    { id: 'f1', category: 'Will', name: 'example-will.pdf', where: 'With the lawyer, Sam Sample.', notes: 'Signed in 2020.', type: 'application/pdf', size: 45, added: '2026-12-02' },
    { id: 'f2', category: 'Birth certificate', name: 'Birth certificate (made up)', where: 'The grey box in the hall cupboard.', notes: 'No copy.', type: '', size: 0, added: '' }
  ],
  pets: [
    { id: 't1', name: 'Example Cat', kind: 'Cat', vet: 'Example Vets, 555-0104', care: 'Dry food twice a day\nNo medicines', who: 'Ada Example', notes: 'Hides under the bed.' }
  ],
  wishes: 'A quiet funeral. Play the example song.',
  none: ['money/Annuity', 'debts/Car loan', 'insurance/Pet', 'utilities/Gas'],
  // Step 5's numbers: 1 death certificates, 2 the will, 5 the banks, 9 credit bureaus, 11 distribute.
  steps: [1, 2, 5, 9, 11]
};

// The ticks above as step 6 keeps them (the keys of the same sentences), in the order of the list.
export const STEP5_TICKS_AS_KEYS = ['death-certificates', 'will-and-lawyer', 'banks', 'credit-bureaus', 'distribute'];

// The fields step 6 adds to a step-5 card's part: an entry saved by step 5 gets each, empty.
export const STEP6_NEW_FIELDS = { money: ['users'], property: ['worth', 'heir'], pets: ['medicines', 'history', 'backup', 'fund'] };
