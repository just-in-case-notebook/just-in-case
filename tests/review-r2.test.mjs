// Tests for the second security review (Grok, round 2, on 7b682c3), core part.
// Written before the fixes; JIC_SRC points them at another copy of src/ (for example 4a0830d's).
// All passwords and contents are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

const SRC = process.env.JIC_SRC ? pathToFileURL(process.env.JIC_SRC.replace(/\/?$/, '/')).href : new URL('../src/', import.meta.url).href;
const { createVault, sealVault, openVault, changePassword, readVault, encodePayload, passwordHint, b64decode, canon, VaultError } = await import(SRC + 'core.js');
// Step 6e: createVault makes version 2. The version 1 notebooks these findings were about are made by
// the build before version 2 (tests/lib/v1.mjs); a password change now gives version 2 keys.
const { createV1 } = await import('./lib/v1.mjs');
const { sealOpen, V2FAST } = await import('./lib/v2.mjs');

const PW = 'purple elephant tuesday morning';
const FAST = { iterations: 1000 };
const enc = (s) => new TextEncoder().encode(s);
const payload = () => encodePayload({ people: [{ id: 'p1', name: 'Ada Example' }], attachments: [] }, []);
async function code(p) {
  try { await p; } catch (e) { return e instanceof VaultError ? e.code : 'other:' + e; }
  return 'accepted';
}

// MAJOR 1 and MINOR 6: each class refused by the hint (ok === false) AND by createVault and by the change path (weakpw).
const REFUSED = {
  'twelve spaces': ' '.repeat(12),
  'twelve tabs': '\t'.repeat(12),
  'whitespace only, mixed': ' \t   \t  \t 　  ',
  'spaces and one letter': '           a',
  'a repeat of "a " (letters and spaces)': 'a a a a a a a a ',
  'a repeat of " ab"': ' ab ab ab ab',
  'digits only': '123456789012',
  'digits with spaces': '1234 5678 9012',
  'one repeated character': 'aaaaaaaaaaaa',
  'an obvious name, 18 letters': 'justincasenotebook',
  'an obvious name with digits': 'justincase2026',
  'leading space': ' purple elephant tuesday',
  'trailing space': 'purple elephant tuesday ',
  'trailing tab': 'purple elephant tuesday\t'
};

for (const [name, pw] of Object.entries(REFUSED)) {
  test('r2 MAJOR 1 / MINOR 6: refused: ' + name, async () => {
    assert.equal(passwordHint(pw).ok, false, 'hint must refuse ' + JSON.stringify(pw));
    assert.equal(await code(createVault(pw, FAST)), 'weakpw', 'createVault must refuse');
    const { session } = await createVault(PW, FAST);
    assert.equal(await code(changePassword(session, pw, FAST)), 'weakpw', 'the change path must refuse');
  });
}

test('r2 MAJOR 1: the plain sentences for whitespace say what is wrong', () => {
  assert.match(passwordHint(' '.repeat(12)).text, /spaces/i);
  assert.match(passwordHint(' purple elephant tuesday').text, /start or end/i);
  assert.equal(passwordHint('purple elephant tuesday').ok, true, 'spaces inside are fine');
});

// MINOR 4: the transplant test in review-r1 pins the code only; this one pins the sentence too.
test('r2 MINOR 4: a recovery wrap and salt transplanted from another notebook give code "unlock" and the wrong-password sentence', async () => {
  const { MESSAGES } = await import(SRC + 'core.js');
  const a = await createV1(PW, FAST);
  const b = await createV1(PW, FAST);
  const fa = JSON.parse(await sealVault(a.session, payload()));
  const fb = JSON.parse(await sealVault(b.session, payload()));
  fa.wraps.recovery = fb.wraps.recovery;
  fa.kdf.recovery = fb.kdf.recovery;
  const spliced = canon(fa);
  for (const secret of [{ recoveryKey: b.recoveryKey }, { recoveryKey: a.recoveryKey }, { password: PW }]) {
    let err = null;
    try { await openVault(spliced, secret); } catch (e) { err = e; }
    assert.ok(err instanceof VaultError);
    assert.equal(err.code, 'unlock');
    assert.equal(err.message, MESSAGES.unlock);
  }
});

// MINOR 5: the pre-change data key must not decrypt the file saved after the change.
test('r2 MINOR 5: the pre-change data key does not decrypt the new file (rotation, not re-wrapping)', async () => {
  const { session } = await createV1(PW, FAST);
  const oldDataKey = session.dataKey; // non-extractable, usable for decrypt
  await changePassword(session, 'quiet violin orchard lantern', V2FAST);
  const v2 = await sealOpen(session, { people: [{ id: 'p1', name: 'Ada Example' }], attachments: [] });
  const { header, content, sealed } = readVault(v2);
  // Version 2: neither part opens with the old data key (additional data "outer\n" / "inner\n" + header).
  await assert.rejects(crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64decode(content.nonce), additionalData: enc('outer\n' + canon(header)) }, oldDataKey, b64decode(content.ct)));
  await assert.rejects(crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64decode(sealed.nonce), additionalData: enc('inner\n' + canon(header)) }, oldDataKey, b64decode(sealed.ct)));
  assert.equal((await openVault(v2, { password: 'quiet violin orchard lantern' })).outer.data.people[0].name, 'Ada Example');
});
