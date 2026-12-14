// Tests of the real crypto and format code (src/core.js, the same file inlined into the page).
// All passwords and contents here are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EARLIER, earlierBuild } from './lib/earlier.mjs';
// Step 6e: createVault makes version 2 notebooks. The version 1 tests below make their notebook with
// the build before version 2 (tests/lib/v1.mjs) and open and seal it with this build, as the page does.
import { createV1 } from './lib/v1.mjs';
import { V2FAST, sealOpen } from './lib/v2.mjs';
// JIC_SRC points the tests at another copy of src/ (for example the pre-fix trial code).
const SRC = process.env.JIC_SRC ? pathToFileURL(process.env.JIC_SRC.replace(/\/?$/, '/')).href : new URL('../src/', import.meta.url).href;
const {
  createVault, sealVault, openVault, changePassword, readVault, encodePayload, decodePayload,
  parseRecoveryKey, generateRecoveryKey, formatRecoveryKey, recoveryCheck, passwordHint,
  b64decode, b64encode, b64check, canon, VaultError, MESSAGES, RK_ALPHABET, DEFAULT_PBKDF2_ITERATIONS, VERSION, FORMAT
} = await import(SRC + 'core.js');

const PW = 'purple elephant tuesday morning';
const PW2 = 'quiet violin orchard lantern';
const FAST = { iterations: 1000 }; // low count for speed; the count is read from the file
const sample = () => encodePayload(
  { people: [{ id: 'p1', name: 'Ada Example', role: 'Daughter (made up)', phone: '555-0100' }], attachments: [{ id: 'f1', name: 'example.txt' }] },
  [{ id: 'f1', bytes: new TextEncoder().encode('Example Bank, account 0000 (made up)') }]);

async function rejects(p, code) {
  try { await p; } catch (e) {
    assert.ok(e instanceof VaultError, 'expected a VaultError, got ' + e);
    if (code) assert.equal(e.code, code);
    return e;
  }
  assert.fail('expected a failure');
}

async function make(opts = FAST) {
  const { session, recoveryKey } = await createV1(PW, opts);
  const text = await sealVault(session, sample());
  return { session, recoveryKey, text };
}

test('round trip: create, lock, unlock with the password (default iteration count; version 1, made by the build before version 2)', async () => {
  const t0 = performance.now();
  const { session, recoveryKey } = await createV1(PW);
  const text = await sealVault(session, sample());
  const t1 = performance.now();
  assert.equal(readVault(text).header.kdf.password.iterations, DEFAULT_PBKDF2_ITERATIONS);
  const { payload } = await openVault(text, { password: PW });
  const t2 = performance.now();
  assert.deepEqual(payload, sample());
  const { data, files } = decodePayload(payload);
  assert.equal(data.people[0].name, 'Ada Example');
  assert.equal(new TextDecoder().decode(files[0].bytes), 'Example Bank, account 0000 (made up)');
  assert.match(recoveryKey, /^([0-9A-Z]{4} ){6}[0-9A-Z]{4}$/);
  console.log('# node: create+seal ' + Math.round(t1 - t0) + ' ms, unlock ' + Math.round(t2 - t1) + ' ms at ' + DEFAULT_PBKDF2_ITERATIONS + ' iterations');
});

test('unlock with the recovery key', async () => {
  const { recoveryKey, text } = await make();
  const { payload, session } = await openVault(text, { recoveryKey });
  assert.deepEqual(payload, sample());
  assert.equal(session.unlockSlot, 'recovery');
});

test('wrong password and wrong recovery key fail with the same plain error', async () => {
  const { text } = await make();
  const a = await rejects(openVault(text, { password: 'wrong horse battery staple' }), 'unlock');
  const b = await rejects(openVault(text, { recoveryKey: generateRecoveryKey() }), 'unlock');
  const c = await rejects(openVault(text, { password: '' }), 'unlock');
  assert.equal(a.message, b.message);
  assert.equal(a.message, c.message);
  assert.equal(a.message, MESSAGES.unlock);
  assert.doesNotMatch(a.message, /encrypt|decrypt|kdf|key derivation|tag|gcm|aes/i);
});

function mutate(text, fn) {
  const f = JSON.parse(text);
  fn(f);
  return canon(f);
}
function flipB64(s, index = 0, bit = 1) {
  const b = b64decode(s);
  b[index % b.length] ^= bit;
  return b64encode(b);
}

test('a flipped byte in ciphertext, nonce, salt or header fails, by either way in, with the exact expected result', async () => {
  const { recoveryKey, text } = await make();
  // [change, expected code]: everything only the crypto can catch is 'unlock' (the
  // wrong-password sentence); visible breakage without any secret has its own code.
  const cases = {
    'content ciphertext (first byte)': [(f) => { f.content.ct = flipB64(f.content.ct, 0); }, 'unlock'],
    'content ciphertext (last byte, the tag)': [(f) => { f.content.ct = flipB64(f.content.ct, b64decode(f.content.ct).length - 1, 0x80); }, 'unlock'],
    'content nonce': [(f) => { f.content.nonce = flipB64(f.content.nonce, 5); }, 'unlock'],
    'password wrap ciphertext': [(f) => { f.wraps.password.ct = flipB64(f.wraps.password.ct, 3); }, 'unlock'],
    'password wrap nonce': [(f) => { f.wraps.password.nonce = flipB64(f.wraps.password.nonce, 0); }, 'unlock'],
    'recovery wrap ciphertext': [(f) => { f.wraps.recovery.ct = flipB64(f.wraps.recovery.ct, 40); }, 'unlock'],
    'recovery wrap nonce': [(f) => { f.wraps.recovery.nonce = flipB64(f.wraps.recovery.nonce, 11); }, 'unlock'],
    'password salt': [(f) => { f.kdf.password.salt = flipB64(f.kdf.password.salt, 7); }, 'unlock'],
    'recovery salt': [(f) => { f.kdf.recovery.salt = flipB64(f.kdf.recovery.salt, 2); }, 'unlock'],
    'iteration count': [(f) => { f.kdf.password.iterations += 1; }, 'unlock'],
    'vault id': [(f) => { f.vaultId = flipB64(f.vaultId, 9); }, 'unlock'],
    'version': [(f) => { f.version = 0; }, 'damaged'],
    'format name': [(f) => { f.format = 'just-in-case-vaulT'; }, 'notvault'],
    'kdf name': [(f) => { f.kdf.recovery.name = 'HKDF-SHA-512'; }, 'damaged'],
    'an added header field': [(f) => { f.note = 'x'; }, 'damaged']
  };
  for (const [name, [fn, want]] of Object.entries(cases)) {
    const bad = mutate(text, fn);
    assert.notEqual(bad, text, name);
    for (const secret of [{ password: PW }, { recoveryKey }]) {
      const e = await rejects(openVault(bad, secret));
      assert.equal(e.code, want, name + ' via ' + Object.keys(secret)[0]);
      assert.equal(e.message, MESSAGES[want], name);
    }
  }
});

test('changing any single character anywhere in the stored file stops it opening', async () => {
  const { recoveryKey, text } = await make();
  let checked = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    for (const x of [1, 32]) {
      const bad = text.slice(0, i) + String.fromCharCode(c ^ x) + text.slice(i + 1);
      const secret = (i + x) % 2 ? { password: PW } : { recoveryKey };
      let opened = false;
      try { await openVault(bad, secret); opened = true; } catch (e) { assert.ok(e instanceof VaultError, 'non-plain error at ' + i + ': ' + e); }
      assert.equal(opened, false, 'opened after changing character ' + i + ' (' + JSON.stringify(text[i]) + ')');
      checked++;
    }
  }
  console.log('# changed ' + checked + ' characters one at a time over a ' + text.length + '-character file: none opened');
});

// Step 6e: a password change now makes version 2 keys (the old notebook here is version 1), so the
// changed notebook is sealed with sealVault2; what it proves is unchanged.
const SAMPLE_DATA = { people: [{ id: 'p1', name: 'Ada Example', role: 'Daughter (made up)', phone: '555-0100' }], attachments: [{ id: 'f1', name: 'example.txt' }] };
const outerName = (opened) => opened.outer.data.people[0].name;
test('password change: a new password, a new recovery key and fresh salts; the old password and old key stop working', async () => {
  const { session, recoveryKey, text } = await make();
  const { recoveryKey: rk2 } = await changePassword(session, PW2, V2FAST);
  const text2 = await sealOpen(session, SAMPLE_DATA);
  await rejects(openVault(text2, { password: PW }), 'unlock');
  await rejects(openVault(text2, { recoveryKey }), 'unlock');
  assert.equal(outerName(await openVault(text2, { password: PW2 })), 'Ada Example');
  assert.equal(outerName(await openVault(text2, { recoveryKey: rk2 })), 'Ada Example');
  const h1 = readVault(text).header, h2 = readVault(text2).header;
  assert.notEqual(h2.kdf.password.salt, h1.kdf.password.salt, 'new password salt');
  assert.notEqual(h2.kdf.recovery.salt, h1.kdf.recovery.salt, 'new recovery salt');
  assert.notEqual(h2.wraps.inner.recovery.ct, h1.wraps.recovery.ct, 'new recovery wrap');
  assert.equal(h2.version, 2, 'a password change moves the notebook to version 2');
  assert.equal(h2.vaultId, h1.vaultId);
  // the old file still opens with the old secrets: old copies must be replaced (the screen says so)
  assert.deepEqual((await openVault(text, { password: PW })).payload, sample());
});

test('rekeyVault leaves the session it was given untouched (the page applies it only after the new notebook is saved)', async () => {
  const core = await import(SRC + 'core.js');
  const { session, text } = await make();
  const before = JSON.stringify(session.header);
  const r = await core.rekeyVault(session, PW2, FAST);
  assert.equal(JSON.stringify(session.header), before);
  // (Comparing the two CryptoKey objects proves nothing; the rotation itself is pinned by
  // decrypting with the old data key in tests/review-r1.test.mjs and tests/review-r2.test.mjs.)
  assert.equal(r.session.header.vaultId, readVault(text).header.vaultId);
  const t1 = await sealVault(session, sample());
  assert.deepEqual((await openVault(t1, { password: PW })).payload, sample(), 'the old session still seals under the old password');
});

test('two saves never reuse a nonce', async () => {
  const { session, text } = await make();
  const seen = new Set();
  const h = readVault(text).header;
  seen.add(h.wraps.password.nonce);
  seen.add(h.wraps.recovery.nonce);
  const t1 = await sealVault(session, sample());
  const t2 = await sealVault(session, sample());
  assert.notEqual(readVault(t1).content.nonce, readVault(t2).content.nonce);
  assert.notEqual(readVault(t1).content.ct, readVault(t2).content.ct);
  for (let i = 0; i < 500; i++) {
    const n = readVault(await sealVault(session, sample())).content.nonce;
    assert.ok(!seen.has(n), 'nonce reused');
    seen.add(n);
  }
});

test('a recovery-key typo is caught by the check characters before any unlocking work', async () => {
  const key = generateRecoveryKey();
  const flat = key.replace(/ /g, '');
  assert.equal(parseRecoveryKey(key), flat.slice(0, 26));
  // every single wrong character at every position
  for (let i = 0; i < flat.length; i++) {
    for (const c of RK_ALPHABET) {
      if (c === flat[i]) continue;
      const bad = flat.slice(0, i) + c + flat.slice(i + 1);
      assert.throws(() => parseRecoveryKey(bad), (e) => e.code === 'typo', 'position ' + i + ' -> ' + c);
    }
  }
  // every swap of two neighbours that differ
  for (let i = 0; i + 1 < flat.length; i++) {
    if (flat[i] === flat[i + 1]) continue;
    const bad = flat.slice(0, i) + flat[i + 1] + flat[i] + flat.slice(i + 2);
    assert.throws(() => parseRecoveryKey(bad), (e) => e.code === 'typo', 'swap at ' + i);
  }
  // random pairs of wrong characters
  for (let n = 0; n < 5000; n++) {
    const a = Math.floor(Math.random() * 28);
    let b = Math.floor(Math.random() * 27); if (b >= a) b++;
    const s = flat.split('');
    s[a] = RK_ALPHABET[(RK_ALPHABET.indexOf(s[a]) + 1 + Math.floor(Math.random() * 31)) % 32];
    s[b] = RK_ALPHABET[(RK_ALPHABET.indexOf(s[b]) + 1 + Math.floor(Math.random() * 31)) % 32];
    assert.throws(() => parseRecoveryKey(s.join('')), (e) => e.code === 'typo');
  }
  // missing or extra characters
  assert.throws(() => parseRecoveryKey(flat.slice(1)), (e) => e.code === 'length');
  assert.throws(() => parseRecoveryKey(flat + '0'), (e) => e.code === 'length');
  // the check comes first: a typo is reported even with no file to read at all
  const typo = flat.slice(0, 3) + (flat[3] === 'A' ? 'B' : 'A') + flat.slice(4);
  await rejects(openVault('not a file', { recoveryKey: typo }), 'typo');
  // kind input: small letters, dashes, O for 0, I or L for 1
  assert.equal(parseRecoveryKey(key.toLowerCase().replace(/ /g, '-')), flat.slice(0, 26));
  const vals = Array(26).fill(0); vals[0] = 1;
  const chk = recoveryCheck(vals);
  const withOnes = vals.concat(chk).map((v) => RK_ALPHABET[v]).join('');
  assert.equal(parseRecoveryKey(withOnes.replace(/0/g, 'O').replace('1', 'l')), withOnes.slice(0, 26));
  assert.equal(formatRecoveryKey(flat), key);
  assert.equal(new Set(Array.from({ length: 50 }, generateRecoveryKey)).size, 50);
});

test('format version and KDF parameters are read from the file, not assumed', async () => {
  const { session, recoveryKey } = await createV1(PW, { iterations: 1234 });
  const text = await sealVault(session, sample());
  const { header } = readVault(text);
  assert.equal(header.format, FORMAT);
  assert.equal(header.version, 1); // step 6e: VERSION (the newest) is 2; this notebook is version 1
  assert.equal(header.kdf.password.name, 'PBKDF2-SHA-256');
  assert.equal(header.kdf.password.iterations, 1234);
  assert.notEqual(DEFAULT_PBKDF2_ITERATIONS, 1234);
  assert.deepEqual((await openVault(text, { password: PW })).payload, sample());
  assert.deepEqual((await openVault(text, { recoveryKey })).payload, sample());
  // a newer version is refused with its own plain sentence
  await rejects(openVault(mutate(text, (f) => { f.version = VERSION + 1; }), { password: PW }), 'newer');
  // an unknown KDF name is refused, not guessed
  await rejects(openVault(mutate(text, (f) => { f.kdf.password.name = 'PBKDF2-SHA-1'; }), { password: PW }), 'damaged');
  // a count outside the accepted range is refused before any work
  await rejects(openVault(mutate(text, (f) => { f.kdf.password.iterations = 999999999; }), { password: PW }), 'damaged');
  // a password change gives at least the current default: from step 6e, version 2 with scrypt at N = 131072
  const s2 = (await openVault(text, { password: PW })).session;
  await changePassword(s2, PW2);
  const kdf2 = readVault(await sealOpen(s2, SAMPLE_DATA)).header.kdf.password;
  assert.deepEqual([kdf2.name, kdf2.N, kdf2.r, kdf2.p], ['scrypt', 131072, 8, 1]);
});

test('keys held while unlocked are non-extractable', async () => {
  const { session, recoveryKey, text } = await make();
  assert.equal(session.dataKey.extractable, false);
  assert.equal(session.unlockKek.extractable, false);
  for (const secret of [{ password: PW }, { recoveryKey }]) {
    const s = (await openVault(text, secret)).session;
    assert.equal(s.dataKey.extractable, false);
    assert.equal(s.unlockKek.extractable, false);
    await assert.rejects(crypto.subtle.exportKey('raw', s.dataKey));
  }
  // Step 6e: after a change the session is version 2: it holds two data keys and no unlock key at all.
  await changePassword(session, PW2, V2FAST);
  assert.equal(session.unlockKek, undefined);
  assert.equal(session.dataKey.extractable, false);
  assert.equal(session.innerKey.extractable, false);
  await assert.rejects(crypto.subtle.exportKey('raw', session.dataKey));
  await assert.rejects(crypto.subtle.exportKey('raw', session.innerKey));
});

test('a password typed with accents opens on Mac and Windows alike (Unicode NFC)', async () => {
  const composed = 'café au lait every sunday';
  const decomposed = 'café au lait every sunday';
  const { session } = await createV1(composed, FAST);
  const text = await sealVault(session, sample());
  assert.deepEqual((await openVault(text, { password: decomposed })).payload, sample());
});

test('short passwords are refused at creation and at change', async () => {
  await rejects(createVault('short', FAST), 'weakpw');
  await rejects(createVault('elevenchars', FAST), 'weakpw');
  const { session } = await make();
  await rejects(changePassword(session, '1234567', FAST), 'weakpw');
  assert.equal(MESSAGES.weakpw, 'Please choose a different password: at least 12 characters, and not one that is easy to guess.');
});

test('contents with attached files round-trip; a cut-short file is reported as damaged', async () => {
  const big = new Uint8Array(300000).map((_, i) => (i * 7) & 255);
  const p = encodePayload({ people: [], attachments: [] }, [{ id: 'a', bytes: big }, { id: 'b', bytes: new Uint8Array(0) }]);
  const d = decodePayload(p);
  assert.deepEqual(d.files[0].bytes, big);
  assert.equal(d.files[1].bytes.length, 0);
  assert.throws(() => decodePayload(p.subarray(0, p.length - 1)), (e) => e.code === 'damaged');
  const { text } = await make();
  await rejects(openVault(text.slice(0, -40), { password: PW }));
  await rejects(openVault('{"hello":1}', { password: PW }), 'notvault');
  await rejects(openVault('<html>', { password: PW }), 'notvault');
});

test('stored base64 must be in its one canonical form', () => {
  assert.deepEqual(b64decode('AA=='), new Uint8Array([0]));
  assert.throws(() => b64decode('AB=='), VaultError);
  assert.throws(() => b64decode('AAB='), VaultError);
  assert.throws(() => b64decode('AA'), VaultError);
  assert.throws(() => b64decode('A A='), VaultError);
  const r = crypto.getRandomValues(new Uint8Array(1000));
  assert.deepEqual(b64decode(b64encode(r)), r);
});

test('the password hint speaks plainly', () => {
  assert.equal(passwordHint('').ok, false);
  assert.equal(passwordHint('abc').ok, false);
  assert.equal(passwordHint('password').ok, false);
  assert.equal(passwordHint('abcdefghijkl').ok, false, 'an alphabet run');
  assert.equal(passwordHint('quiet violin').level, 2);
  assert.equal(passwordHint(PW).level, 3);
  assert.match(passwordHint('abc').text, /at least 12 characters/);
  assert.match(passwordHint('correct horse battery staple').text, /example/);
  for (const s of ['', 'abc', 'password', 'justincase2026', '123456789012', 'aaaaaaaaaaaa', PW]) {
    assert.doesNotMatch(passwordHint(s).text, /entropy|encrypt|kdf|bits|invalid|error/i);
  }
});

// ---- Step 6d item A: the password rules (they gate only new passwords; unlocking never looks at them).
const GOOD_TEXT = 'Good: four or more different words.';
const LONG_TEXT = 'Long enough. Four or more unrelated words would be harder to guess.';
test('step 6d A: refused and accepted passwords, each with its plain sentence; never "Good" for length alone', () => {
  // [password, the words the refusal must say]
  const refused = [
    ['Summer2024!!!', /^One word with numbers or marks around it is among the first things a guesser tries/],
    ['Dragon2024!!!!', /^One word with numbers or marks around it is among the first things a guesser tries/],
    ['P@ssw0rd1234!', /too easy to guess: it is a well-known password with a few letters changed/],
    ['Passw0rd!!!!!', /too easy to guess: it is a well-known password with a few letters changed/],
    ['hello hello hello hello', /^The same word over and over is too easy to guess/],
    ['Hello HELLO hello', /^The same word over and over is too easy to guess/],
    ['correct horse battery', /^That is too close to the example from this page/],
    ['my correcthorse forever', /^That is too close to the example from this page/],
    ['horse battery seventeen', /^That is too close to the example from this page/],
    ['battery stapler kitchen', /^That is too close to the example from this page/]
  ];
  for (const [pw, says] of refused) {
    const r = passwordHint(pw);
    assert.equal(r.ok, false, pw + ' is refused');
    assert.equal(r.level, 0, pw);
    assert.match(r.text, says, pw);
    assert.match(r.text, /too easy to guess/, pw + ': the same family of messages');
    assert.doesNotMatch(r.text, /entropy|encrypt|kdf|bits|invalid|error/i, pw);
  }
  // [password, level]
  const accepted = [
    ['xqzvbnwrtplkjh', 2],            // 14 random letters: one run, but longer than 12, so not "one word"
    // No short list can catch every weak password: a name, a year and three letters passes the rules.
    // It is accepted, but only as "long enough", never as "good".
    ['jennifer1985abc', 2],
    ['quiet violin', 2],
    ['walnut orbit candle fern', 3],
    ['purple elephant tuesday morning', 3],
    ['quiet violin orchard lantern', 3]
  ];
  for (const [pw, level] of accepted) {
    const r = passwordHint(pw);
    assert.equal(r.ok, true, pw + ' is accepted: ' + r.text);
    assert.equal(r.level, level, pw);
    assert.equal(r.text, level === 3 ? GOOD_TEXT : LONG_TEXT, pw);
  }
  // Length alone is never "Good." or "Strong.": a long single word of random letters stays level 2.
  assert.equal(passwordHint('xqzvbnwrtplkjhmdfgsxqzvbnwrtplkjhmdfgs').level, 2);
  // Four words, but not four DIFFERENT words of three or more letters: level 2.
  assert.equal(passwordHint('walnut walnut orbit candle').level, 2);
  assert.equal(passwordHint('walnut orbit candle at by').level, 2);
  for (const pw of ['', 'abc', 'Summer2024!!!', PW, 'jennifer1985abc']) assert.doesNotMatch(passwordHint(pw).text, /^(Good|Strong)\.$/);
});

test('step 6d A: the rules gate only new passwords: a notebook made by an earlier build with a password the new rules refuse still opens with it, and saves again', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jic-oldpw-'));
  try {
    const b = await earlierBuild(EARLIER.find((e) => e.key === 'step6').commit, dir);
    for (const old of ['Summer2024!!!', 'P@ssw0rd1234!', 'hello hello hello hello']) {
      assert.equal(b.core.passwordHint(old).ok, true, old + ' was accepted by the step-6 build');
      assert.equal(passwordHint(old).ok, false, old + ' is refused now');
      const { session } = await b.core.createVault(old, FAST);
      const text = await b.core.sealVault(session, sample());
      const opened = await openVault(text, { password: old });
      assert.deepEqual(opened.payload, sample(), old + ' still opens its notebook');
      const again = await sealVault(opened.session, sample());
      assert.deepEqual((await b.core.openVault(again, { password: old })).payload, sample(), 'saved by this build, opened by the step-6 build');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- Step 6d item B: content.ct is checked as canonical base64 in readVault, and a VaultError while
// decoding is never relabelled 'unlock'.
test('step 6d B: a character of content.ct changed to "*" is "damaged" by either way in, not "wrong password"; a wrong password on an intact file is still "unlock"', async () => {
  const { recoveryKey, text } = await make();
  const f = JSON.parse(text);
  const at = 10;
  f.content.ct = f.content.ct.slice(0, at) + '*' + f.content.ct.slice(at + 1);
  const bad = canon(f);
  assert.throws(() => readVault(bad), (e) => e instanceof VaultError && e.code === 'damaged', 'readVault checks it without any secret');
  for (const secret of [{ password: PW }, { recoveryKey }, { password: 'wrong horse battery staple' }]) {
    const e = await rejects(openVault(bad, secret));
    assert.equal(e.code, 'damaged', Object.keys(secret)[0]);
    assert.equal(e.message, MESSAGES.damaged);
  }
  // Non-canonical base64 in content.ct (unused bits set in the last character before "="): damaged too.
  const g = JSON.parse(text);
  if (!g.content.ct.endsWith('=')) g.content.ct = b64encode(b64decode(g.content.ct).subarray(1)); // make it padded
  const end = g.content.ct.replace(/=+$/, '');
  const pad = g.content.ct.length - end.length;
  const last = end[end.length - 1];
  const alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  g.content.ct = end.slice(0, -1) + alpha[alpha.indexOf(last) | 1] + '='.repeat(pad);
  assert.throws(() => readVault(canon(g)), (e) => e.code === 'damaged', 'non-canonical padding');
  // The intact file: a wrong password is still 'unlock', the right one opens.
  await rejects(openVault(text, { password: 'wrong horse battery staple' }), 'unlock');
  assert.deepEqual((await openVault(text, { password: PW })).payload, sample());
});

test('step 6d B: b64check is the one validation b64decode uses, and it gives the byte length without decoding', () => {
  for (const n of [0, 1, 2, 3, 16, 48, 1000]) {
    const s = b64encode(crypto.getRandomValues(new Uint8Array(n)));
    assert.equal(b64check(s), n);
  }
  for (const s of ['AB==', 'AAB=', 'AA', 'A A=', 'AA*A', 'AAAA\n']) {
    assert.throws(() => b64check(s), (e) => e.code === 'damaged', JSON.stringify(s));
    assert.throws(() => b64decode(s), (e) => e.code === 'damaged', JSON.stringify(s));
  }
});
