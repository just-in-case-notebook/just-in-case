// Tests for the security review of the trial (Grok, 2026-12-12, run 2), one block per finding.
// Each was written before its fix. To run them against other code (for example the pre-fix
// trial copy), set JIC_SRC to a folder holding core.js, page.js and storage.js.
// All passwords, keys and contents here are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const SRC = process.env.JIC_SRC ? pathToFileURL(process.env.JIC_SRC.replace(/\/?$/, '/')).href : new URL('../src/', import.meta.url).href;
const core = await import(SRC + 'core.js');
const page = await import(SRC + 'page.js');
const storage = await import(SRC + 'storage.js');
const { createVault, sealVault, openVault, changePassword, readVault, encodePayload, passwordHint, b64decode, canon, VaultError, MESSAGES } = core;
// Step 6e: createVault makes version 2. The version 1 notebooks these findings were about are made by
// the build before version 2 (tests/lib/v1.mjs); a password change now gives version 2 keys.
const { createV1 } = await import('./lib/v1.mjs');
const { sealOpen, V2FAST } = await import('./lib/v2.mjs');
const PAYLOAD_DATA = { people: [{ id: 'p1', name: 'Ada Example' }], attachments: [] };
const outerPeople = (opened) => opened.outer.data.people;

const PW = 'purple elephant tuesday morning';
const PW2 = 'quiet violin orchard lantern';
const FAST = { iterations: 1000 };
const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/trial-600k.json', import.meta.url), 'utf8'));
const enc = (s) => new TextEncoder().encode(s);
const payload = () => encodePayload({ people: [{ id: 'p1', name: 'Ada Example' }], attachments: [] }, []);

async function code(p) {
  try { await p; } catch (e) { return e instanceof VaultError ? e.code : 'other:' + e; }
  return 'opened';
}

// An independent re-implementation of "unwrap the password slot", returning the raw data
// key as an extractable key, to play the attacker who keeps an old copy and the old password.
async function oldDataKey(text, password) {
  const { header } = readVault(text);
  const p = header.kdf.password;
  const base = await crypto.subtle.importKey('raw', enc(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  const kek = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: b64decode(p.salt), iterations: p.iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['unwrapKey']);
  const w = header.wraps.password;
  const aad = enc(canon({ format: header.format, version: header.version, vaultId: header.vaultId, slot: 'password', kdf: p }));
  return crypto.subtle.unwrapKey('raw', b64decode(w.ct), kek, { name: 'AES-GCM', iv: b64decode(w.nonce), additionalData: aad }, { name: 'AES-GCM', length: 256 }, true, ['decrypt']);
}
async function decryptWith(text, dk) {
  const { header, content } = readVault(text);
  // Version 2's outer part has "outer\n" before the header in its additional data (step 6e).
  const aad = header.version === 2 ? 'outer\n' + canon(header) : canon(header);
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64decode(content.nonce), additionalData: enc(aad) }, dk, b64decode(content.ct));
}

// ---- Finding 2 (MAJOR): a password change must rotate the data key and issue a new recovery key.
for (const via of ['password', 'recovery key']) {
  test('finding 2: after a password change (unlocked by ' + via + ') the old data key, old password and old recovery key do not open the new file; the new ones do', async () => {
    const { session: s0, recoveryKey: rk1 } = await createV1(PW, FAST);
    const v1 = await sealVault(s0, payload());
    const { session } = await openVault(v1, via === 'password' ? { password: PW } : { recoveryKey: rk1 });
    const r = await changePassword(session, PW2, V2FAST);
    const v2 = await sealOpen(session, PAYLOAD_DATA);
    const dk1 = await oldDataKey(v1, PW);
    await assert.rejects(decryptWith(v2, dk1), 'the old data key must not decrypt the new file');
    assert.ok(r && typeof r.recoveryKey === 'string', 'a new recovery key is issued');
    const rk2 = r.recoveryKey;
    assert.notEqual(rk2, rk1);
    assert.equal(await code(openVault(v2, { password: PW })), 'unlock');
    assert.equal(await code(openVault(v2, { recoveryKey: rk1 })), 'unlock');
    assert.equal(outerPeople(await openVault(v2, { password: PW2 }))[0].name, 'Ada Example');
    assert.equal(outerPeople(await openVault(v2, { recoveryKey: rk2 }))[0].name, 'Ada Example');
    assert.equal(readVault(v2).header.vaultId, readVault(v1).header.vaultId, 'same notebook, so Save may replace its own file');
    assert.equal(session.dataKey.extractable, false);
  });
}

// ---- Finding 3 (MAJOR): weak passwords refused; 2,000,000 iterations by default.
const REFUSED = ['password1', '12345678', 'aaaaaaaa', 'aaaaaaaaaaaaaaaa', 'abcabcabcabc', 'correct horse battery staple',
  'Correct Horse Battery Staple', 'justincase', 'Just In Case 2026', 'justincase!!!!', 'qwertyuiopasdf', '1234567890123',
  '202612121955', 'mnbvcxzlkjhgf', 'abcdefghijklm', 'violinorcha'];
test('finding 3: weak and short passwords are refused, by the hint and by createVault and changePassword', async () => {
  for (const p of REFUSED) {
    assert.equal(passwordHint(p).ok, false, 'hint should refuse ' + JSON.stringify(p));
    assert.equal(await code(createVault(p, FAST)), 'weakpw', 'createVault should refuse ' + JSON.stringify(p));
  }
  const { session } = await createVault(PW, FAST);
  assert.equal(await code(changePassword(session, 'password1', FAST)), 'weakpw');
  for (const p of [PW, PW2, 'quiet violin']) assert.equal(passwordHint(p).ok, true, p);
  assert.match(passwordHint('').text, /four or more ordinary words/i);
  assert.match(passwordHint('').text, /correct horse battery staple/, 'the example is shown, and is itself refused');
});

// Step 6e changed this on purpose: new notebooks are version 2, with scrypt (N = 131072, r = 8, p = 1)
// in place of PBKDF2. Version 1's count of 2,000,000 is still what the build before made (checked here
// with that build's own code) and is still read from each version 1 file.
test('finding 3: new notebooks use scrypt at N = 131072 (version 2); version 1 notebooks were made at 2,000,000 iterations', async () => {
  assert.equal(core.DEFAULT_PBKDF2_ITERATIONS, 2000000);
  const t0 = performance.now();
  const { session } = await createVault(PW);
  const v = await sealOpen(session, PAYLOAD_DATA);
  const t1 = performance.now();
  assert.deepEqual(readVault(v).header.kdf.password, Object.assign({ name: 'scrypt', N: 131072, r: 8, p: 1 }, { salt: readVault(v).header.kdf.password.salt }));
  await openVault(v, { password: PW });
  console.log('# node: create+seal ' + Math.round(t1 - t0) + ' ms, unlock ' + Math.round(performance.now() - t1) + ' ms with scrypt N = 131072');
  const old = await createV1(PW);
  assert.equal(readVault(await sealVault(old.session, payload())).header.kdf.password.iterations, 2000000);
});

test('finding 3: a 600,000-iteration notebook made by the trial still opens, and is raised on its next password change', async () => {
  assert.equal(readVault(FIXTURE.text).header.kdf.password.iterations, 600000);
  const a = await openVault(FIXTURE.text, { password: FIXTURE.password }); // a password the new rules refuse still opens
  assert.ok(new TextDecoder().decode(a.payload).includes('Ada Example'));
  await openVault(FIXTURE.text, { recoveryKey: FIXTURE.recoveryKey });
  // Step 6e: its next password change makes it version 2, with scrypt at N = 131072.
  await changePassword(a.session, PW2);
  const v2 = await sealOpen(a.session, core.decodePayload(a.payload).data);
  assert.equal(readVault(v2).header.kdf.password.N, 131072);
  assert.equal(readVault(v2).header.version, 2);
});

// ---- Finding 4 (MINOR): rules apply to the NFC-normalised password.
test('finding 4: length is counted after NFC normalisation', async () => {
  const p = 'áéíóúý'; // 12 code points as typed, 6 after NFC (each vowel + combining acute composes)
  assert.equal([...p].length, 12);
  assert.equal([...p.normalize('NFC')].length, 6);
  assert.equal(passwordHint(p).ok, false);
  assert.equal(await code(createVault(p, FAST)), 'weakpw');
  const q = 'café crème brûlée'; // composed; 16 code points
  assert.equal(passwordHint(q.normalize('NFD')).ok, true);
});

// ---- Finding 6 (MINOR): every crypto flip gives exactly the wrong-password result; a transplanted wrap too.
test('finding 6: crypto flips give code "unlock" and the very same sentence as a wrong password', async () => {
  const { session, recoveryKey } = await createV1(PW, FAST);
  const text = await sealVault(session, payload());
  let wrong;
  try { await openVault(text, { password: 'purple elephant tuesday evening' }); } catch (e) { wrong = e; }
  assert.equal(wrong.code, 'unlock');
  const flip = (s, i, bit = 1) => { const b = b64decode(s); b[i % b.length] ^= bit; return core.b64encode(b); };
  const cases = {
    'content ct': (f) => { f.content.ct = flip(f.content.ct, 0); },
    'content tag': (f) => { f.content.ct = flip(f.content.ct, b64decode(f.content.ct).length - 1, 0x80); },
    'content nonce': (f) => { f.content.nonce = flip(f.content.nonce, 5); },
    'password wrap ct': (f) => { f.wraps.password.ct = flip(f.wraps.password.ct, 3); },
    'password wrap nonce': (f) => { f.wraps.password.nonce = flip(f.wraps.password.nonce, 0); },
    'recovery wrap ct': (f) => { f.wraps.recovery.ct = flip(f.wraps.recovery.ct, 40); },
    'recovery wrap nonce': (f) => { f.wraps.recovery.nonce = flip(f.wraps.recovery.nonce, 11); },
    'password salt': (f) => { f.kdf.password.salt = flip(f.kdf.password.salt, 7); },
    'recovery salt': (f) => { f.kdf.recovery.salt = flip(f.kdf.recovery.salt, 2); },
    'iteration count +1': (f) => { f.kdf.password.iterations += 1; },
    'vault id': (f) => { f.vaultId = flip(f.vaultId, 9); }
  };
  for (const [name, fn] of Object.entries(cases)) {
    const f = JSON.parse(text); fn(f); const bad = canon(f);
    for (const secret of [{ password: PW }, { recoveryKey }]) {
      let err = null;
      try { await openVault(bad, secret); } catch (e) { err = e; }
      assert.ok(err instanceof VaultError, name);
      assert.equal(err.code, 'unlock', name + ' via ' + Object.keys(secret)[0]);
      assert.equal(err.message, wrong.message, name);
    }
  }
  assert.equal(wrong.message, MESSAGES.unlock);
});

test('finding 6: a recovery wrap, nonce and salt transplanted from another notebook give "unlock"', async () => {
  const a = await createV1(PW, FAST);
  const b = await createV1(PW, FAST);
  const ta = await sealVault(a.session, payload());
  const tb = await sealVault(b.session, payload());
  const fa = JSON.parse(ta), fb = JSON.parse(tb);
  fa.wraps.recovery = fb.wraps.recovery;
  fa.kdf.recovery = fb.kdf.recovery;
  const spliced = canon(fa);
  assert.equal(await code(openVault(spliced, { recoveryKey: b.recoveryKey })), 'unlock', 'B\'s recovery key on A with B\'s wrap');
  assert.equal(await code(openVault(spliced, { recoveryKey: a.recoveryKey })), 'unlock');
  assert.equal(await code(openVault(spliced, { password: PW })), 'unlock', 'the header change also breaks the contents');
});

// ---- Finding 7 (NIT): no trim. A trailing newline (or any surrounding space) is "damaged", for A and B.
test('finding 7: surrounding whitespace makes a stored notebook "damaged" (variant B file)', async () => {
  const { session } = await createV1(PW, FAST);
  const text = await sealVault(session, payload());
  assert.ok(!/\s$/.test(text) && !/^\s/.test(text), 'a save never writes surrounding whitespace');
  for (const bad of [text + '\n', text + '\r\n', '\n' + text, ' ' + text, text + ' ']) {
    assert.throws(() => readVault(bad), (e) => e.code === 'damaged', JSON.stringify(bad.slice(-2)));
    assert.equal(await code(openVault(bad, { password: PW })), 'damaged');
  }
});

test('finding 7: variant A: a newline inside the page\'s notebook block is "damaged"; the page save writes none', async () => {
  const { session } = await createV1(PW, FAST);
  const vault = await sealVault(session, payload());
  const parts = { csp: "default-src 'none'", css: 'body{}', js: 'void 0;' };
  const html = page.assemblePage(parts, vault);
  assert.ok(html.includes('id="jic-vault">' + vault + '<' + '/script>'), 'the block holds exactly the notebook');
  assert.equal(storage.vaultFromPageText(html), vault);
  const withNl = html.replace(vault + '<', vault + '\n<');
  assert.equal(storage.vaultFromPageText(withNl), vault + '\n', 'the block is read as it is, not trimmed');
  assert.throws(() => readVault(storage.vaultFromPageText(withNl)), (e) => e.code === 'damaged');
  assert.equal(storage.vaultFromPageText(page.assemblePage(parts, null)), null);
});
