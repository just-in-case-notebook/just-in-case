// Step 6e in Node: file format version 2 (scrypt, and the inner lock for the sensitive entries),
// as designed in docs/crypto-design.md ("File format version 2"). One named test per item of the
// design's "What the tests must prove" that needs no browser, and the build's own extra items. The
// page itself (DOM, accessibility tree, search, print sheet, the locked unsaved copy, the earlier
// pages) is in tests/browser.test.mjs.
// scrypt runs at N = 32768 (TEST_N, the lowest a file may have) except where a test says it uses
// the real N = 131072. All names, numbers, passwords and documents are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scryptSync, createHash, randomBytes as nodeRandom } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as core from '../src/core.js';
import * as nb from '../src/notebook.js';
import { EARLIER, earlierBuild } from './lib/earlier.mjs';
import { v1core, V1_COMMIT } from './lib/v1.mjs';
import { TEST_N, V2FAST, sealOpen, newV2 } from './lib/v2.mjs';

const {
  scrypt, createVault, rekeyVault, changePassword, sealVault, sealVault2, openVault, openInner, readVault, canon,
  b64decode, b64encode, VaultError, MESSAGES, encodePayload, decodePayload, decodeOuter, sealedTagOf
} = core;
const PW = 'walnut orbit candle fern';
const PW2 = 'quiet violin orchard lantern';
const WRONG = 'walnut orbit candle ferns';
const enc = new TextEncoder();
const hex = (b) => Buffer.from(b).toString('hex');

// A made-up notebook with every sealed field filled somewhere, an empty sealed field, and one
// attached copy (sealed) beside a document with none.
const COPY = enc.encode('A made-up will for the test, nothing real.');
const DATA = {
  about: { name: 'Ada Example', born: '1950-01-01', ssn: '000-00-0000 (made up)' },
  people: [{ id: 'p1', category: 'Child', name: 'Bea Example', phone: '555-0100' }],
  money: [{ id: 'm1', category: 'Checking account', institution: 'Example Bank', account: 'EB-0000-1111 (made up)', notes: 'Joint with Bea Example' }],
  debts: [{ id: 'd1', category: 'Car loan', payee: 'Example Auto Finance', account: 'EAF-0000 (made up)' }],
  insurance: [{ id: 'i1', category: 'Life', company: 'Example Life', policy: 'POL-0000-EX (made up)' }],
  property: [{ id: 'h1', category: 'Main home', what: '1 Example Lane', access: 'Spare key under the made-up flowerpot' }],
  utilities: [{ id: 'u1', category: 'Electricity', company: 'Example Power', account: 'EP-0000 (made up)' }],
  online: [
    { id: 'o1', category: 'Email', site: 'Example Mail', user: 'ada@example.com', password: 'pebble harbour lantern (made up)', second: 'Codes on the made-up phone' },
    { id: 'o2', category: 'Shopping', site: 'Example Shop', user: 'ada', password: '' }
  ],
  attachments: [
    { id: 'f1', category: 'Will', name: 'example-will.txt', where: 'A made-up drawer', type: 'text/plain', size: COPY.length, added: '2026-12-13' },
    { id: 'f2', category: 'Deed', name: 'Deed (no copy)', where: 'Example Bank box' }
  ]
};
const FILES = () => new Map([['f1', COPY]]);
const SEALED_VALUES = ['000-00-0000 (made up)', 'EB-0000-1111 (made up)', 'EAF-0000 (made up)', 'POL-0000-EX (made up)',
  'Spare key under the made-up flowerpot', 'EP-0000 (made up)', 'pebble harbour lantern (made up)', 'Codes on the made-up phone', 'A made-up will for the test'];
const EXPECT_HAS = ['about/ssn', 'money/m1/account', 'debts/d1/account', 'insurance/i1/policy', 'property/h1/access', 'utilities/u1/account',
  'online/o1/password', 'online/o1/second', 'attachments/f1/file'];

async function rejects(p, code) {
  try { await p; } catch (e) {
    assert.ok(e instanceof VaultError, 'expected a VaultError, got ' + e);
    if (code) assert.equal(e.code, code, e.message);
    return e;
  }
  assert.fail('expected a failure');
}
function mutate(text, fn) { const f = JSON.parse(text); fn(f); return canon(f); }
function flipB64(s, index = 0, bit = 1) { const b = b64decode(s); b[index % b.length] ^= bit; return b64encode(b); }
// The notebook as the page holds it once both parts are open.
async function openWhole(text, secret, innerSecret = secret) {
  const o = await openVault(text, secret);
  const data = nb.normalizeData(o.outer.data);
  const inner = await openInner(o.session, innerSecret);
  const m = nb.mergeSealed(data, new Map(), o.outer.has, inner);
  return { opened: o, inner, data: m.data, files: m.files };
}
const fresh = () => newV2(PW, DATA, FILES());

// ---------------------------------------------------------------------------
// Design item 1: scrypt.
test('step 6e design 1: scrypt gives the three long test vectors of RFC 7914 (the fourth, N = 1048576, needs 1 GB and is not run)', async () => {
  const vectors = [
    ['', '', 16, 1, 1, '77d6576238657b203b19ca42c18a0497f16b4844e3074ae8dfdffa3fede21442fcd0069ded0948f8326a753a0fc81f17e8d3e0fb2e0d3628cf35e20c38d18906'],
    ['password', 'NaCl', 1024, 8, 16, 'fdbabe1c9d3472007856e7190d01e9fe7c6ad7cbc8237830e77376634b3731622eaf30d92e22a3886ff109279d9830dac727afb94a83ee6d8360cbdfa2cc0640'],
    ['pleaseletmein', 'SodiumChloride', 16384, 8, 1, '7023bdcb3afd7348461c06cd81fd38ebfda8fbba904f8e3ea9b543f6545da1f2d5432955613f0fcf62d49705242a9af9e61e85dc0d651e40dfcf017b45575887']
  ];
  for (const [pw, salt, N, r, p, want] of vectors) {
    assert.equal(hex(await scrypt(enc.encode(pw), enc.encode(salt), N, r, p, 64)), want, 'N=' + N + ' r=' + r + ' p=' + p);
  }
});

test('step 6e design 1: scrypt on random inputs gives the same bytes as Node\'s own crypto.scryptSync (N = 131072, r = 8, p = 1 among them)', async () => {
  const cases = [[16, 1, 1, 16], [1024, 8, 2, 32], [32768, 8, 1, 32], [2048, 3, 3, 47], [131072, 8, 1, 32]];
  for (const [N, r, p, len] of cases) {
    const pw = nodeRandom(1 + (N % 40)), salt = nodeRandom(16);
    const got = await scrypt(new Uint8Array(pw), new Uint8Array(salt), N, r, p, len);
    const want = scryptSync(pw, salt, len, { N, r, p, maxmem: 1 << 30 });
    assert.equal(hex(got), want.toString('hex'), 'N=' + N + ' r=' + r + ' p=' + p);
  }
  // The password step of a version 2 notebook: scrypt of the UTF-8 of the NFC password.
  const salt = nodeRandom(16);
  const nfd = 'café crème every sunday'.normalize('NFD');
  assert.equal(hex(await scrypt(enc.encode(nfd.normalize('NFC')), new Uint8Array(salt), TEST_N, 8, 1, 32)),
    scryptSync(Buffer.from(nfd.normalize('NFC'), 'utf8'), salt, 32, { N: TEST_N, r: 8, p: 1, maxmem: 1 << 30 }).toString('hex'));
});

test('step 6e: scrypt\'s giving way to the event loop does not change its output, and does give way', async () => {
  const pw = enc.encode('pleaseletmein'), salt = enc.encode('SodiumChloride');
  const want = hex(await scrypt(pw, salt, 1024, 8, 1, 64, { yieldEvery: Infinity }));
  for (const every of [1, 7, 100, core.SCRYPT_YIELD_BLOCKS]) assert.equal(hex(await scrypt(pw, salt, 1024, 8, 1, 64, { yieldEvery: every })), want, 'every ' + every);
  // A zero timer that keeps setting itself runs between the blocks while scrypt works.
  const count = async (opts) => {
    let n = 0, on = true;
    const spin = () => { if (!on) return; n++; setTimeout(spin, 0); };
    setTimeout(spin, 0);
    await scrypt(pw, salt, TEST_N, 8, 1, 32, opts);
    on = false;
    return n;
  };
  const withYields = await count({});
  const without = await count({ yieldEvery: Infinity });
  assert.ok(withYields >= (2 * TEST_N) / core.SCRYPT_YIELD_BLOCKS - 2, 'the page gets a turn every ' + core.SCRYPT_YIELD_BLOCKS + ' blocks (' + withYields + ' turns)');
  assert.ok(withYields > without + 5, 'without the yields it barely gets a turn (' + without + ' against ' + withYields + ')');
});

test('step 6e: memory scrypt cannot have gives the plain sentence, never a programming error', async () => {
  const e = await rejects(scrypt(enc.encode('x'), enc.encode('y'), 2 ** 31, 8, 1, 32), 'memory');
  assert.equal(e.message, 'This computer does not have enough free memory to open the notebook (it needs about 130 MB). Close other programs or browser tabs and try again.');
  assert.equal(MESSAGES.memory, e.message);
});

test('step 6e design 1 and extra: a hostile file with scrypt N, r or p out of range is refused as "damaged" before any memory is taken', async () => {
  const { text, recoveryKey } = await fresh();
  // Counts every large word array made while the file is read and opened (scrypt's one big array).
  const Real = globalThis.Uint32Array;
  let big = 0;
  globalThis.Uint32Array = new Proxy(Real, { construct(t, args) { if (typeof args[0] === 'number' && args[0] >= 1 << 20) big++; return Reflect.construct(t, args); } });
  try {
    const bad = {
      'N 16384 (below 32768)': (f) => { f.kdf.password.N = 16384; },
      'N 524288 (above 262144)': (f) => { f.kdf.password.N = 524288; },
      'N 2^30': (f) => { f.kdf.password.N = 2 ** 30; },
      'N 2^31': (f) => { f.kdf.password.N = 2 ** 31; },
      'N 131071 (not a power of two)': (f) => { f.kdf.password.N = 131071; },
      'N 98304 (not a power of two)': (f) => { f.kdf.password.N = 98304; },
      'N as text': (f) => { f.kdf.password.N = '131072'; },
      'r 1': (f) => { f.kdf.password.r = 1; },
      'r 16': (f) => { f.kdf.password.r = 16; },
      'r 1000000': (f) => { f.kdf.password.r = 1000000; },
      'p 2': (f) => { f.kdf.password.p = 2; },
      'p 0': (f) => { f.kdf.password.p = 0; },
      'name scrypt2': (f) => { f.kdf.password.name = 'scrypt2'; },
      'name PBKDF2 in a version 2 file': (f) => { f.kdf.password.name = 'PBKDF2-SHA-256'; },
      'an extra parameter': (f) => { f.kdf.password.maxmem = 1; }
    };
    for (const [name, fn] of Object.entries(bad)) {
      const t = mutate(text, fn);
      assert.throws(() => readVault(t), (e) => e instanceof VaultError && e.code === 'damaged', name + ': readVault, with no secret');
      const t0 = performance.now();
      await rejects(openVault(t, { password: PW }), 'damaged');
      await rejects(openVault(t, { recoveryKey }), 'damaged');
      assert.ok(performance.now() - t0 < 1000, name + ': refused at once');
    }
    assert.equal(big, 0, 'no large array was made for any of them');
    // The control: an intact file takes scrypt's one array (32768 x 256 words), once.
    await openVault(text, { password: PW });
    assert.equal(big, 1);
  } finally {
    globalThis.Uint32Array = Real;
  }
  // The accepted range itself: 32768 and 262144 are read; createVault refuses to make a file outside it.
  for (const N of [32768, 65536, 131072, 262144]) assert.equal(readVault(mutate(text, (f) => { f.kdf.password.N = N; })).header.kdf.password.N, N);
  for (const N of [16384, 524288, 100000]) await rejects(createVault(PW, { N }), 'damaged');
});

// ---------------------------------------------------------------------------
// Design item 2: round trips, both parts.
test('step 6e design 2: a version 2 file round-trips by the password and by the recovery key, both parts, in any pairing', async () => {
  const { text, recoveryKey, session } = await fresh();
  assert.equal(session.innerKey.extractable, false, 'a new notebook starts with its inner lock open');
  const want = nb.normalizeData(DATA);
  for (const [outerS, innerS] of [[{ password: PW }, { password: PW }], [{ recoveryKey }, { recoveryKey }], [{ password: PW }, { recoveryKey }], [{ recoveryKey: recoveryKey.toLowerCase() }, { password: PW }]]) {
    const w = await openWhole(text, outerS, innerS);
    assert.deepEqual(w.data, want, Object.keys(outerS)[0] + ' then ' + Object.keys(innerS)[0]);
    assert.deepEqual([...w.files.keys()], ['f1']);
    assert.deepEqual(Buffer.from(w.files.get('f1')), Buffer.from(COPY));
    assert.equal(w.opened.session.unlockSlot, Object.keys(outerS)[0] === 'password' ? 'password' : 'recovery');
  }
  const h = readVault(text).header;
  assert.deepEqual(Object.keys(JSON.parse(text)).sort(), ['content', 'format', 'kdf', 'sealed', 'vaultId', 'version', 'wraps']);
  assert.equal(h.version, 2);
  assert.deepEqual([h.kdf.password.name, h.kdf.password.N, h.kdf.password.r, h.kdf.password.p], ['scrypt', TEST_N, 8, 1]);
  assert.deepEqual(Object.keys(h.wraps).sort(), ['inner', 'outer']);
});

test('step 6e: round trip at the real parameters (scrypt N = 131072, r = 8, p = 1): what createVault makes by default', async () => {
  const t0 = performance.now();
  const { session, recoveryKey } = await createVault(PW);
  const text = await sealOpen(session, DATA, FILES());
  const t1 = performance.now();
  assert.deepEqual(readVault(text).header.kdf.password, Object.assign({ name: 'scrypt', N: 131072, r: 8, p: 1 }, { salt: readVault(text).header.kdf.password.salt }));
  const w = await openWhole(text, { password: PW }, { recoveryKey });
  const t2 = performance.now();
  assert.deepEqual(w.data, nb.normalizeData(DATA));
  console.log('# node: create+seal ' + Math.round(t1 - t0) + ' ms; outer unlock and inner unlock ' + Math.round(t2 - t1) + ' ms, at N = 131072');
});

// ---------------------------------------------------------------------------
// Design item 3: changes and swaps.
test('step 6e design 3: every single-character change of a version 2 file is refused (damaged, not a notebook, newer) or fails to unlock', async () => {
  const { text, recoveryKey } = await fresh();
  const f = JSON.parse(text);
  // Where the password's own parameters sit: those characters are also tried with the password
  // (every other change alters the header or a part, which both secrets see alike, since the outer
  // part's additional data is the whole header and the outer part names the inner one by its hash).
  const pwStart = text.indexOf('"password":{"N"'), pwEnd = text.indexOf('}', pwStart);
  let checked = 0, byPassword = 0;
  const codes = {};
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    for (const x of [1, 32]) {
      const bad = text.slice(0, i) + String.fromCharCode(c ^ x) + text.slice(i + 1);
      const secrets = [{ recoveryKey }];
      if ((i >= pwStart && i <= pwEnd) || (i * 7 + x) % 97 === 0) secrets.push({ password: PW });
      for (const secret of secrets) {
        let opened = false;
        try { await openVault(bad, secret); opened = true; } catch (e) {
          assert.ok(e instanceof VaultError, 'non-plain error at ' + i + ': ' + e);
          assert.ok(['damaged', 'notvault', 'newer', 'unlock'].includes(e.code), 'code ' + e.code + ' at ' + i);
          codes[e.code] = (codes[e.code] || 0) + 1;
        }
        assert.equal(opened, false, 'opened after changing character ' + i + ' (' + JSON.stringify(text[i]) + ')');
        if (secret.password) byPassword++;
      }
      checked++;
    }
  }
  assert.ok(byPassword > 60, 'the password was tried ' + byPassword + ' times');
  console.log('# version 2: changed ' + checked + ' characters one at a time over a ' + text.length + '-character file (' + byPassword + ' also with the password): none opened; ' + JSON.stringify(codes));
  assert.ok(f.sealed && f.content);
});

test('step 6e design 3: swapping the outer and inner wraps, or the password and recovery wraps, fails; a wrap cannot move to the other tier or slot', async () => {
  const { text, recoveryKey } = await fresh();
  const secrets = [{ password: PW }, { recoveryKey }];
  const swaps = {
    'outer and inner wraps': (f) => { const t = f.wraps.outer; f.wraps.outer = f.wraps.inner; f.wraps.inner = t; },
    'outer password and recovery wraps': (f) => { const t = f.wraps.outer.password; f.wraps.outer.password = f.wraps.outer.recovery; f.wraps.outer.recovery = t; },
    'inner password and recovery wraps': (f) => { const t = f.wraps.inner.password; f.wraps.inner.password = f.wraps.inner.recovery; f.wraps.inner.recovery = t; },
    'inner password wrap into the outer password slot': (f) => { f.wraps.outer.password = f.wraps.inner.password; }
  };
  for (const [name, fn] of Object.entries(swaps)) {
    for (const s of secrets) await rejects(openVault(mutate(text, fn), s), 'unlock');
  }
  // The inner wraps are also bound by their own additional data (tier and slot): with the outer part
  // open, a session whose header has them swapped does not open the inner part.
  for (const s of secrets) {
    for (const name of ['inner password and recovery wraps', 'outer and inner wraps']) {
      const o = await openVault(text, s);
      swaps[name](o.session.header);
      await rejects(openInner(o.session, s), 'inner');
    }
  }
});

test('step 6e design 3: the sealed block of an older save under a newer outer part is "damaged"; so is another notebook\'s', async () => {
  const { session, text: older } = await fresh();
  const changed = JSON.parse(JSON.stringify(DATA));
  changed.online[0].password = 'a newer made-up password';
  const newer = await sealOpen(session, changed, FILES());
  const spliced = mutate(newer, (f) => { f.sealed = JSON.parse(older).sealed; });
  // The inner part is genuine (same header, same inner key): only the tag tells it is the wrong one.
  await rejects(openVault(spliced, { password: PW }), 'damaged');
  // And openInner checks it again: a session holding the older block under the newer outer part.
  const o = await openVault(newer, { password: PW });
  o.session.sealed = JSON.parse(older).sealed;
  await rejects(openInner(o.session, { password: PW }), 'damaged');
  // Another notebook's inner part.
  const other = await newV2(PW, DATA, FILES());
  await rejects(openVault(mutate(newer, (f) => { f.sealed = JSON.parse(other.text).sealed; }), { password: PW }), 'damaged');
});

// ---------------------------------------------------------------------------
// Design item 4 (Node part): nothing sealed after an outer unlock; no key for the inner part.
test('step 6e design 4: after an outer unlock the notebook data holds no sealed value; the outer part, decrypted, holds none either', async () => {
  const { text, recoveryKey } = await fresh();
  for (const secret of [{ password: PW }, { recoveryKey }]) {
    const o = await openVault(text, secret);
    const outerText = new TextDecoder().decode(o.payload);
    const dataText = JSON.stringify(nb.normalizeData(o.outer.data));
    for (const v of SEALED_VALUES) {
      assert.ok(!outerText.includes(v), 'the outer part holds ' + v);
      assert.ok(!dataText.includes(v), 'the notebook data holds ' + v);
    }
    assert.deepEqual(o.outer.has, EXPECT_HAS, 'only the places that hold a value are listed');
    assert.ok(nb.outerAgrees(nb.normalizeData(o.outer.data), o.outer.has, false));
    assert.ok(dataText.includes('Example Bank') && dataText.includes('Bea Example') && dataText.includes('example-will.txt'), 'the outer part is all there');
  }
});

test('step 6e design 4 and requirement 3: the session after an outer unlock has no inner key and nothing from which the inner part could be opened; openInner needs the secret again', async () => {
  const { text, recoveryKey } = await fresh();
  for (const secret of [{ password: PW }, { recoveryKey }]) {
    const { session } = await openVault(text, secret);
    assert.deepEqual(Object.keys(session).sort(), ['dataKey', 'has', 'header', 'innerKey', 'sealed', 'sealedTag', 'unlockSlot']);
    assert.equal(session.innerKey, null);
    assert.equal(session.unlockKek, undefined, 'no unlock key is kept (version 1 kept one)');
    // The only key held is the outer data key: non-extractable, for encrypt and decrypt only.
    const keys = [];
    const walk = (v) => { if (v instanceof CryptoKey) keys.push(v); else if (v && typeof v === 'object') for (const k of Object.keys(v)) walk(v[k]); };
    walk(session);
    assert.deepEqual(keys, [session.dataKey]);
    assert.equal(session.dataKey.extractable, false);
    assert.deepEqual([...session.dataKey.usages].sort(), ['decrypt', 'encrypt']);
    await assert.rejects(crypto.subtle.exportKey('raw', session.dataKey));
    // It cannot open an inner wrap, as a key or as a decryption.
    const w = session.header.wraps.inner.password;
    await assert.rejects(crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64decode(w.nonce) }, session.dataKey, b64decode(w.ct)));
    await assert.rejects(crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64decode(session.sealed.nonce), additionalData: enc.encode('inner\n' + canon(session.header)) }, session.dataKey, b64decode(session.sealed.ct)));
    // Without the secret, or with a wrong one, openInner opens nothing.
    for (const s of [undefined, {}, { password: '' }, { password: WRONG }]) await rejects(openInner(session, s), 'inner');
    // With it, it opens, and leaves the session as it was (the page sets innerKey itself).
    const r = await openInner(session, secret);
    assert.equal(r.innerKey.extractable, false);
    assert.equal(session.innerKey, null);
  }
});

// ---------------------------------------------------------------------------
// Design item 5 and the extras: saves with the inner lock closed.
test('step 6e design 5: a save with the inner lock closed writes the stored sealed block and the inner wraps back byte for byte; the file reopens with every sealed value', async () => {
  const { text } = await fresh();
  const o = await openVault(text, { password: PW });
  const data = nb.normalizeData(o.outer.data);
  data.people.push({ id: 'p2', category: 'Friend or neighbour', name: 'Cy Example', role: '', phone: '555-0101', email: '', address: '', notes: '' });
  data.money[0].notes = 'Changed with the inner lock closed';
  const { data: outer, inner } = nb.splitSealed(data, new Map());
  assert.deepEqual(inner.has, [], 'nothing sealed is in the page');
  const saved = await sealVault2(o.session, outer, null);
  const a = JSON.parse(text), b = JSON.parse(saved);
  assert.equal(canon(b.sealed), canon(a.sealed), 'the sealed block, byte for byte');
  assert.equal(canon(b.wraps.inner), canon(a.wraps.inner), 'the inner wraps, byte for byte');
  assert.equal(canon(readVault(saved).header), canon(readVault(text).header), 'the whole header');
  assert.notEqual(b.content.ct, a.content.ct, 'a new outer part');
  assert.notEqual(b.content.nonce, a.content.nonce);
  const w = await openWhole(saved, { password: PW });
  assert.equal(w.data.people[1].name, 'Cy Example');
  assert.equal(w.data.money[0].notes, 'Changed with the inner lock closed');
  assert.equal(w.data.online[0].password, DATA.online[0].password);
  assert.equal(w.data.about.ssn, DATA.about.ssn);
  assert.deepEqual(Buffer.from(w.files.get('f1')), Buffer.from(COPY));
  // The outer part names the same inner part, and still lists every place that holds a value.
  assert.deepEqual(w.opened.outer.has, EXPECT_HAS);
});

test('step 6e: a version 2 file whose inner lock is never opened, saved ten times, still opens its inner part with every value', async () => {
  const made = await fresh();
  let text = made.text;
  const first = JSON.parse(text);
  for (let n = 1; n <= 10; n++) {
    const o = await openVault(text, n % 2 ? { password: PW } : { recoveryKey: made.recoveryKey });
    const data = nb.normalizeData(o.outer.data);
    data.start = 'Saved ' + n + ' times with the inner lock closed.';
    text = await sealVault2(o.session, nb.splitSealed(data, new Map()).data, null);
  }
  const last = JSON.parse(text);
  assert.equal(canon(last.sealed), canon(first.sealed));
  assert.equal(canon(last.wraps), canon(first.wraps));
  const w = await openWhole(text, { password: PW });
  assert.equal(w.data.start, 'Saved 10 times with the inner lock closed.');
  const want = nb.normalizeData(DATA);
  want.start = w.data.start;
  assert.deepEqual(w.data, want, 'every value, sealed and not');
  assert.deepEqual(Buffer.from(w.files.get('f1')), Buffer.from(COPY));
});

test('step 6e requirement 5: the sealedTag is SHA-256 of sealed.nonce + "." + sealed.ct, and the has list names exactly the sealed places that hold a value, in the notebook\'s order', async () => {
  const { text } = await fresh();
  const f = JSON.parse(text);
  const o = await openVault(text, { password: PW });
  const outer = decodeOuter(o.payload);
  assert.deepEqual(Object.keys(JSON.parse(new TextDecoder().decode(o.payload.subarray(4)))).sort(), ['data', 'has', 'sealedTag', 'v']);
  assert.equal(outer.sealedTag, createHash('sha256').update(f.sealed.nonce + '.' + f.sealed.ct, 'utf8').digest('base64'));
  assert.equal(await sealedTagOf(f.sealed), outer.sealedTag);
  assert.deepEqual(outer.has, EXPECT_HAS);
  // The outer part carries no file bytes: its JSON is the whole of it.
  const n = new DataView(o.payload.buffer, o.payload.byteOffset).getUint32(0);
  assert.equal(o.payload.length, 4 + n);
  // The inner part: {v: 2, fields, files} and the copy's bytes after it.
  const inner = await openInner(o.session, { password: PW });
  assert.deepEqual(inner.fields.map((x) => x[0]), EXPECT_HAS.filter((p) => !p.endsWith('/file')));
  assert.deepEqual(inner.files.map((x) => x.id), ['f1']);
});

// ---------------------------------------------------------------------------
// Errors for each tier.
test('step 6e: wrong-secret and damaged-file errors are the right ones for each tier', async () => {
  const { text, recoveryKey } = await fresh();
  const other = core.generateRecoveryKey();
  // Outer: a wrong secret is "unlock"; a typo in the key is "typo" before any work.
  for (const s of [{ password: WRONG }, { recoveryKey: other }, { password: '' }]) {
    const e = await rejects(openVault(text, s), 'unlock');
    assert.equal(e.message, MESSAGES.unlock);
  }
  const typo = recoveryKey.replace(/^(.)/, (c) => (c === 'A' ? 'B' : 'A'));
  await rejects(openVault(text, { recoveryKey: typo }), 'typo');
  // Inner: a wrong secret has its own sentence; a typo is "typo".
  const o = await openVault(text, { password: PW });
  for (const s of [{ password: WRONG }, { recoveryKey: other }]) {
    const e = await rejects(openInner(o.session, s), 'inner');
    assert.equal(e.message, 'That did not open the sensitive entries. Please check what you typed and try again.');
  }
  await rejects(openInner(o.session, { recoveryKey: typo }), 'typo');
  // Damaged, visibly (no secret needed): a character of either part that is not base64.
  for (const part of ['content', 'sealed']) {
    const bad = mutate(text, (f) => { f[part].ct = f[part].ct.slice(0, 10) + '*' + f[part].ct.slice(11); });
    for (const s of [{ password: PW }, { recoveryKey }, { password: WRONG }]) await rejects(openVault(bad, s), 'damaged');
  }
  // Damaged inner part (a byte of it changed): "damaged" with the right secret, "unlock" with a wrong one.
  const flipped = mutate(text, (f) => { f.sealed.ct = flipB64(f.sealed.ct, 3); });
  await rejects(openVault(flipped, { password: PW }), 'damaged');
  await rejects(openVault(flipped, { password: WRONG }), 'unlock');
  // An inner part that is damaged although its tag matches (as if the tag were made over damaged
  // bytes): the inner key unwraps, so the secret was right: "damaged", never "wrong password".
  const o2 = await openVault(text, { password: PW });
  o2.session.sealed = { nonce: o2.session.sealed.nonce, ct: flipB64(o2.session.sealed.ct, 5) };
  o2.session.sealedTag = await sealedTagOf(o2.session.sealed);
  await rejects(openInner(o2.session, { password: PW }), 'damaged');
  // A version 1 session has no inner part.
  const { session: s1 } = await v1core.createVault(PW, { iterations: 1000 });
  await rejects(openInner(s1, { password: PW }), 'damaged');
});

// ---------------------------------------------------------------------------
// The sealed list, and the two parts put together again.
test('step 6e requirement 4: the sealed fields are exactly the design\'s table, marked sealed: true in src/notebook.js; attached copies\' bytes are sealed, a document\'s name and "where" are not', () => {
  const sealed = nb.ALL_PARTS.filter((p) => !p.text).flatMap((p) => p.section.fields.filter((f) => f.sealed).map((f) => p.title + ': ' + f.label));
  assert.deepEqual(sealed, [
    'About me: Social Security number',
    'Money: Account (last four digits are enough)',
    'Debts and regular bills: Account',
    'Insurance: Policy number',
    'Home and property: Keys or access',
    'Utilities and services: Account number',
    'Online accounts and devices: Password',
    'Online accounts and devices: Second sign-in step'
  ]);
  const docs = nb.CARD_SECTIONS.find((s) => s.key === 'attachments');
  assert.equal(nb.filesSealed(docs), true);
  assert.deepEqual(nb.CARD_SECTIONS.filter(nb.filesSealed).map((s) => s.key), ['attachments']);
  assert.deepEqual(nb.sealedFields(docs), [], 'name, where and notes are not sealed');
  // Every Notes box carries the hint.
  for (const p of nb.ALL_PARTS.filter((x) => !x.text)) {
    const notes = p.section.fields.find((f) => f.name === 'notes');
    assert.equal(notes.innerHint, 'Notes are not behind the inner lock; put numbers and passwords in their own boxes.', p.key);
  }
});

test('step 6e: splitSealed and mergeSealed put the notebook back exactly; parts that do not agree are refused', () => {
  const data = nb.normalizeData(DATA);
  const { data: outer, inner } = nb.splitSealed(data, FILES());
  assert.notEqual(outer, data);
  assert.equal(data.online[0].password, DATA.online[0].password, 'the notebook given is not changed');
  assert.equal(outer.online[0].password, '');
  assert.deepEqual(inner.has, EXPECT_HAS);
  const m = nb.mergeSealed(outer, new Map(), inner.has, inner);
  assert.deepEqual(m.data, data);
  assert.deepEqual([...m.files.keys()], ['f1']);
  assert.equal(m.rk, null);
  const bad = (fn) => { const i = JSON.parse(JSON.stringify({ has: inner.has, fields: inner.fields })); i.files = [{ id: 'f1', bytes: COPY }]; fn(i); return () => nb.mergeSealed(outer, new Map(), i.has, i); };
  assert.throws(bad((i) => { i.fields.push(['online/o2/password', 'not listed']); }), /bad/, 'a value the outer part did not list');
  assert.throws(bad((i) => { i.fields.pop(); }), /bad/, 'a listed value missing');
  assert.throws(bad((i) => { i.fields[0][1] = ''; }), /bad/, 'an empty value');
  assert.throws(bad((i) => { i.fields.push(i.fields[0]); }), /bad/, 'a value twice');
  assert.throws(bad((i) => { i.files = []; }), /bad/, 'a listed copy missing');
  assert.throws(bad((i) => { i.files.push({ id: 'f2', bytes: COPY }); }), /bad/, 'a copy not listed');
  assert.throws(bad((i) => { i.has = i.has.concat(['online/nobody/password']); }), /bad/, 'a place with no slot');
  // The outer part as the writer leaves it, and nothing else.
  assert.equal(nb.outerAgrees(outer, inner.has, false), true);
  assert.equal(nb.outerAgrees(data, inner.has, false), false, 'a sealed value in the outer part');
  assert.equal(nb.outerAgrees(outer, inner.has.concat(['online/nobody/password']), false), false);
  assert.equal(nb.outerAgrees(outer, inner.has.concat([inner.has[0]]), false), false, 'a place twice');
  assert.equal(nb.outerAgrees(outer, inner.has.concat([nb.RK_PLACE]), false), false, 'the locked copy\'s recovery key, in a file');
  assert.equal(nb.outerAgrees(outer, inner.has.concat([nb.RK_PLACE]), true), true, 'the locked copy\'s recovery key, in the locked copy');
  // Places are only compared as strings: an id such as "__proto__" or one holding "/" is a place like any other.
  const odd = nb.normalizeData({ online: [{ id: '__proto__', category: 'Email', site: 'Example Mail', password: 'made-up one' }, { id: 'a/b', category: 'Email', site: 'Example Mail 2', password: 'made-up two' }] });
  const s = nb.splitSealed(odd, new Map());
  assert.deepEqual(s.inner.has, ['online/__proto__/password', 'online/a/b/password']);
  assert.deepEqual(nb.mergeSealed(s.data, new Map(), s.inner.has, s.inner).data, odd);
  assert.equal(({}).polluted, undefined);
  // Two entries of one part with the same id cannot be sealed apart: refused, never mixed up.
  assert.throws(() => nb.splitSealed(nb.normalizeData({ online: [{ id: 'x', site: 'A', password: '1' }, { id: 'x', site: 'B', password: '2' }] }), new Map()), /share the id/);
});

// ---------------------------------------------------------------------------
// Design item 6 (Node part): version 1 files made by each earlier build.
test('step 6e design 6 and requirement 1: version 1 notebooks made by each earlier build (and by ' + V1_COMMIT + ') open, are saved as version 1 byte-compatible, and after a password change are version 2 with every value in place', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jic-v1v2-'));
  try {
    const builds = [];
    for (const e of EARLIER) builds.push({ label: e.label, core: (await earlierBuild(e.commit, dir)).core });
    builds.push({ label: V1_COMMIT + ' (the build before version 2)', core: v1core });
    for (const b of builds) {
      const raw = JSON.parse(JSON.stringify(DATA));
      const files = [{ id: 'f1', bytes: COPY }];
      const { session, recoveryKey } = await b.core.createVault(PW, { iterations: 1000 });
      const v1 = await b.core.sealVault(session, b.core.encodePayload(raw, files));
      assert.equal(readVault(v1).header.version, 1, b.label);
      // Opened by this build, by password and by recovery key.
      const o = await openVault(v1, { password: PW });
      assert.equal(o.outer, undefined, b.label + ': a version 1 notebook is opened whole: no inner lock');
      await openVault(v1, { recoveryKey });
      const { data, files: back } = decodePayload(o.payload);
      // Saved as version 1 by this build: the same header, the same contents, and the earlier build opens it.
      const again = await sealVault(o.session, encodePayload(data, back));
      assert.equal(canon(readVault(again).header), canon(readVault(v1).header), b.label + ': the header is unchanged');
      const reread = await b.core.openVault(again, { password: PW });
      assert.deepEqual(Buffer.from(reread.payload), Buffer.from(o.payload), b.label + ': the contents, byte for byte, read by the earlier build');
      // "Change password": version 2, every value in place (the page normalizes, then seals both parts).
      const r = await changePassword(o.session, PW2, V2FAST);
      const page = nb.normalizeData(data);
      const v2 = await sealOpen(o.session, page, new Map(back.map((f) => [f.id, f.bytes])));
      assert.equal(readVault(v2).header.version, 2, b.label);
      assert.equal(readVault(v2).header.vaultId, readVault(v1).header.vaultId, b.label + ': the same notebook');
      for (const [outerS, innerS] of [[{ password: PW2 }, { password: PW2 }], [{ recoveryKey: r.recoveryKey }, { password: PW2 }]]) {
        const w = await openWhole(v2, outerS, innerS);
        assert.deepEqual(w.data, page, b.label + ': every value in its place');
        assert.deepEqual(Buffer.from(w.files.get('f1')), Buffer.from(COPY));
      }
      await rejects(openVault(v2, { password: PW }), 'unlock');
      await rejects(openVault(v2, { recoveryKey }), 'unlock');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('step 6e design 6: the build before version 2 (' + V1_COMMIT + ') says a version 2 file was "made by a newer version"', async () => {
  const { text } = await fresh();
  assert.throws(() => v1core.readVault(text), (e) => e.code === 'newer');
  for (const s of [{ password: PW }]) {
    let err = null;
    try { await v1core.openVault(text, s); } catch (e) { err = e; }
    assert.equal(err.code, 'newer');
    assert.match(err.message, /made by a newer version of Just In Case/);
  }
});

// ---------------------------------------------------------------------------
// Password changes from version 2.
test('step 6e: a password change of a version 2 notebook makes new keys for both tiers; scrypt\'s N is never lowered; the old secrets open nothing new', async () => {
  const { session, recoveryKey, text } = await newV2(PW, DATA, FILES(), { N: 65536 });
  const before = readVault(text).header;
  const r = await rekeyVault(session, PW2); // no N given: at least the default
  assert.equal(r.session.header.kdf.password.N, 131072, '65536 is raised to the default');
  assert.equal(r.session.header.vaultId, before.vaultId);
  assert.notEqual(r.session.header.kdf.password.salt, before.kdf.password.salt);
  assert.notEqual(r.recoveryKey, recoveryKey);
  const changed = await sealOpen(r.session, DATA, FILES());
  for (const s of [{ password: PW }, { recoveryKey }]) await rejects(openVault(changed, s), 'unlock');
  const w = await openWhole(changed, { password: PW2 }, { recoveryKey: r.recoveryKey });
  assert.deepEqual(w.data, nb.normalizeData(DATA));
  // The old inner key does not open the new inner part (both data keys are new).
  const f = JSON.parse(changed);
  await assert.rejects(crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64decode(f.sealed.nonce), additionalData: enc.encode('inner\n' + canon(readVault(changed).header)) }, session.innerKey, b64decode(f.sealed.ct)));
  // A notebook at the highest N keeps it (N is never lowered).
  const high = await rekeyVault({ header: { version: 2, vaultId: before.vaultId, kdf: { password: { N: 262144 } } } }, PW2);
  assert.equal(high.session.header.kdf.password.N, 262144);
});

test('step 6e: a version 2 seal needs what it says: the inner key to seal both parts, the stored part to seal the outer one', async () => {
  const { text } = await fresh();
  const o = await openVault(text, { password: PW });
  await assert.rejects(sealVault2(o.session, {}, { has: [], fields: [], files: [] }), /inner lock is closed/);
  const n = await createVault(PW, V2FAST);
  await assert.rejects(sealVault2(n.session, {}, null), /no stored inner part/);
  await assert.rejects(sealVault(n.session, new Uint8Array(4)), /version 1/);
});

test('step 6e review: a seal with the inner lock open keeps the session\'s stored inner part current, so a save with it closed can only write back the newest one', async () => {
  const s = await newV2(PW, DATA, new Map([['f1', COPY]]));
  const first = JSON.parse(s.text);
  assert.equal(canon(s.session.sealed), canon(first.sealed));
  assert.equal(s.session.sealedTag, await sealedTagOf(first.sealed));
  // A second open seal with a changed sealed value: the session follows it.
  const changed = JSON.parse(JSON.stringify(DATA));
  changed.online[0].password = 'a-later-made-up-password-9';
  const second = JSON.parse(await sealOpen(s.session, changed, new Map([['f1', COPY]])));
  assert.notEqual(canon(second.sealed), canon(first.sealed));
  assert.equal(canon(s.session.sealed), canon(second.sealed));
  assert.equal(s.session.sealedTag, await sealedTagOf(second.sealed));
  // The same session with the inner key gone (as no page does today): a closed seal writes the newest part.
  const closed = Object.assign({}, s.session, { innerKey: null });
  const outer = nb.splitSealed(nb.normalizeData(changed), new Map()).data;
  const third = await sealVault2(closed, outer, null);
  assert.equal(canon(JSON.parse(third).sealed), canon(second.sealed));
  const o = await openVault(third, { password: PW });
  const inner = await openInner(o.session, { password: PW });
  const merged = nb.mergeSealed(nb.normalizeData(o.outer.data), new Map(), o.outer.has, inner);
  assert.equal(merged.data.online[0].password, 'a-later-made-up-password-9');
  assert.equal(hex(merged.files.get('f1')), hex(COPY));
  // A password change's new session too: after its first seal it has the stored part.
  const r = await rekeyVault(s.session, PW2, V2FAST);
  assert.equal(r.session.sealed, null);
  const fourth = JSON.parse(await sealOpen(r.session, changed, new Map([['f1', COPY]])));
  assert.equal(canon(r.session.sealed), canon(fourth.sealed));
});
