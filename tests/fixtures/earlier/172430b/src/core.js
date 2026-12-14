// Just In Case: the locked-notebook format and its crypto.
// This one file is used twice: imported by the tests under Node, and inlined into
// "Open Just In Case.html" by tools/build.mjs (which drops the word "export").
// It uses only WebCrypto (crypto.subtle / crypto.getRandomValues), present in every
// current browser on a file:// page and in Node 20+. See docs/crypto-design.md.

export const FORMAT = 'just-in-case-vault';
export const VERSION = 1;
export const PASSWORD_KDF = 'PBKDF2-SHA-256';
export const RECOVERY_KDF = 'HKDF-SHA-256';
// 2,000,000 for new notebooks (the Director's ruling on the 2026-12-12 security review;
// OWASP's 600,000 is a server floor, and this notebook can spend a third of a second).
// Stored in each file: older files keep their own count until their next password change.
export const DEFAULT_PBKDF2_ITERATIONS = 2000000;
export const MIN_PASSWORD_CHARS = 12;
// Accepted range when reading a file (guards against nonsense, not attacks: an altered
// count changes the key and the authenticated header, so the file will not open).
export const MIN_PBKDF2_ITERATIONS = 1000;
export const MAX_PBKDF2_ITERATIONS = 20000000;
export const SALT_BYTES = 16;
export const NONCE_BYTES = 12;
export const KEY_BYTES = 32;
export const RECOVERY_INFO = 'just-in-case v1 recovery key';

const subtle = globalThis.crypto.subtle;

// ---------------------------------------------------------------------------
// Errors. The words are what the person on screen reads.
export const MESSAGES = {
  unlock: 'That did not unlock the notebook. Please check what you typed and try again.',
  typo: 'This recovery key has a typing mistake in it. Check each group against the printed page.',
  length: 'A recovery key has 28 letters and numbers, in 7 groups of 4. Check that none are missing or extra.',
  notvault: 'This is not a Just In Case notebook file.',
  damaged: 'This notebook file is damaged or incomplete. Try your backup copy.',
  newer: 'This notebook was made by a newer version of Just In Case. Open it with the "Open Just In Case" file that came with it.',
  weakpw: 'Please choose a different password: at least 12 characters, and not one that is easy to guess.'
};

export class VaultError extends Error {
  constructor(code) {
    super(MESSAGES[code] || MESSAGES.damaged);
    this.name = 'VaultError';
    this.code = code;
  }
}

// ---------------------------------------------------------------------------
// Bytes, base64 (strict) and canonical JSON.
export function utf8(s) { return new TextEncoder().encode(s); }
export function fromUtf8(b) { return new TextDecoder('utf-8', { fatal: true }).decode(b); }

export function randomBytes(n) {
  const b = new Uint8Array(n);
  globalThis.crypto.getRandomValues(b);
  return b;
}

export function b64encode(bytes) {
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  }
  return btoa(s);
}

const B64VAL = new Int16Array(128).fill(-1);
'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'.split('').forEach((c, i) => { B64VAL[c.charCodeAt(0)] = i; });

// Rejects anything that is not the one canonical encoding, so that changing any
// character of a stored value always changes the bytes it stands for. Checks only, without
// decoding (readVault checks the contents this way; openVault decodes them once). Returns the
// number of bytes the text stands for.
export function b64check(s) {
  if (typeof s !== 'string' || s.length % 4 !== 0) throw new VaultError('damaged');
  let pad = 0;
  if (s.endsWith('==')) pad = 2; else if (s.endsWith('=')) pad = 1;
  const end = s.length - pad;
  for (let i = 0; i < end; i++) {
    const c = s.charCodeAt(i);
    if (c >= 128 || B64VAL[c] < 0) throw new VaultError('damaged');
  }
  if (pad === 2 && (B64VAL[s.charCodeAt(end - 1)] & 0x0f) !== 0) throw new VaultError('damaged');
  if (pad === 1 && (B64VAL[s.charCodeAt(end - 1)] & 0x03) !== 0) throw new VaultError('damaged');
  return (s.length / 4) * 3 - pad;
}

export function b64decode(s) {
  b64check(s);
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Canonical JSON: sorted keys, no spaces, integers only. Used for the stored file and
// for the authenticated header, so the bytes checked are exactly the bytes stored.
export function canon(v) {
  if (v === null || typeof v === 'boolean') return JSON.stringify(v);
  if (typeof v === 'number') {
    if (!Number.isSafeInteger(v)) throw new VaultError('damaged');
    return String(v);
  }
  if (typeof v === 'string') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (typeof v === 'object') {
    return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
  }
  throw new VaultError('damaged');
}

// ---------------------------------------------------------------------------
// Recovery key: 26 random characters (130 bits) plus 2 check characters, shown as
// 7 groups of 4. Alphabet: Crockford base32 (no I, L, O, U). The two check characters
// are syndromes over GF(32), which catch any one or two wrong characters, including
// two neighbours typed the wrong way round. See docs/crypto-design.md.
export const RK_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const RK_DATA_CHARS = 26;
export const RK_TOTAL_CHARS = 28;

const GF_EXP = new Uint8Array(62);
const GF_LOG = new Int16Array(32).fill(-1);
(function () {
  let x = 1;
  for (let i = 0; i < 31; i++) {
    GF_EXP[i] = x; GF_EXP[i + 31] = x; GF_LOG[x] = i;
    x <<= 1;
    if (x & 32) x ^= 37; // x^5 + x^2 + 1, primitive
  }
})();
function gfMul(a, b) { return (a === 0 || b === 0) ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]]; }

export function recoveryCheck(values) {
  let s1 = 0, s2 = 0;
  for (let k = 0; k < values.length; k++) {
    const i = k + 1;
    s1 ^= gfMul(values[k], GF_EXP[i % 31]);
    s2 ^= gfMul(values[k], GF_EXP[(2 * i) % 31]);
  }
  return [s1, s2];
}

export function formatRecoveryKey(chars28) {
  const g = [];
  for (let i = 0; i < chars28.length; i += 4) g.push(chars28.slice(i, i + 4));
  return g.join(' ');
}

export function generateRecoveryKey() {
  const r = randomBytes(RK_DATA_CHARS);
  const vals = Array.from(r, (b) => b & 31); // 256 is a multiple of 32: uniform
  const chk = recoveryCheck(vals);
  return formatRecoveryKey(vals.concat(chk).map((v) => RK_ALPHABET[v]).join(''));
}

// Returns the 26 data characters in canonical form, or throws 'length' / 'typo'.
// Runs before any key derivation, so a typo is reported at once.
export function parseRecoveryKey(input) {
  const s = String(input).toUpperCase().replace(/[\s\-_.]/g, '')
    .replace(/O/g, '0').replace(/[IL]/g, '1');
  if (s.length !== RK_TOTAL_CHARS) throw new VaultError('length');
  const vals = [];
  for (const c of s) {
    const v = RK_ALPHABET.indexOf(c);
    if (v < 0) throw new VaultError('typo');
    vals.push(v);
  }
  const chk = recoveryCheck(vals.slice(0, RK_DATA_CHARS));
  if (chk[0] !== vals[26] || chk[1] !== vals[27]) throw new VaultError('typo');
  return s.slice(0, RK_DATA_CHARS);
}

// ---------------------------------------------------------------------------
// Password rules and hint, in plain words. Every rule is applied to the NFC-normalised
// password, the same string the key is made from. ok: false means refused.
// The rules: not spaces alone; no space at the start or end (it cannot be seen on a written
// note); at least 12 characters; not the example shown on screen; not digits alone;
// not one to three characters (spaces included) repeated; not a well-known password, not the notebook's own
// obvious names ("justincase" with any digits, spaces or marks), not a keyboard or alphabet run;
// not a near copy of the example; not one word with only digits or marks around it; not a
// well-known password in look-alike spelling; not one word repeated.
// Accepted passwords are never called "good" for their length alone: level 3 needs four or more
// different words of three or more letters each; anything else accepted is level 2.
// These rules gate only NEW passwords (newKeys); unlocking never looks at them.
export const EXAMPLE_PASSWORD = 'correct horse battery staple';
const ADVICE = 'Four or more ordinary words, with spaces, make a good password. Make up your own: the well-known example "' + EXAMPLE_PASSWORD + '" is refused.';
const COMMON = ['password', 'password1', 'password12', 'password123', 'password1234', 'passwordpassword', '123456789012', 'qwertyuiop', 'qwerty123456', 'iloveyou', 'iloveyouiloveyou',
  'letmein', 'letmeinplease', 'baseball', 'football', 'sunshine', 'welcome', 'welcometothejungle', 'trustno1', 'princess', 'dragon', 'monkey', 'starwars', 'whatever', 'changeme',
  'myvoiceismypassword', 'opensesame', 'thequickbrownfox', 'thequickbrownfoxjumpsoverthelazydog', 'onetwothreefour'];
const OBVIOUS = ['justincase', 'justincasenotebook', 'justincasepassword', 'notebook', 'mynotebook', 'password', 'passwords', 'mypassword', 'thepassword', 'secret', 'mysecret',
  'letmein', 'welcome', 'qwerty', 'iloveyou', 'correcthorsebatterystaple', 'vault', 'myvault', 'flashdrive'];
const RUNS = ['qwertyuiopasdfghjklzxcvbnm', 'abcdefghijklmnopqrstuvwxyz', '01234567890', '1qaz2wsx3edc4rfv5tgb6yhn7ujm8ik9ol0p'];
// Pieces of the on-screen example: a password holding one of them (spaces removed) is a near copy.
const EXAMPLE_PIECES = ['correcthorse', 'horsebattery', 'batterystap'];
// Look-alike spellings, read back as letters (1 is tried both as l and as i).
const LOOKALIKE = { '0': 'o', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's', '!': 'i' };
function isRun(s) {
  return s.length >= 4 && RUNS.some((r) => r.includes(s) || r.split('').reverse().join('').includes(s));
}
// Leading and trailing digits and marks (anything that is not a letter) taken off.
const stripEnds = (s) => s.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
const lettersOnly = (s) => s.replace(/[^\p{L}]/gu, '');
// Every reading of a look-alike spelling: folded then stripped, and stripped then folded (so
// "P@ssw0rd1234!" reads "password"), with 1 as l and as i; what is left is letters only.
function lookalikeReadings(lower) {
  const out = new Set();
  for (const one of ['l', 'i']) {
    const fold = (s) => s.replace(/[013457@$!]/g, (c) => (c === '1' ? one : LOOKALIKE[c]));
    out.add(lettersOnly(stripEnds(fold(lower))));
    out.add(lettersOnly(fold(stripEnds(lower))));
  }
  return out;
}
export function passwordHint(pw) {
  const p = String(pw || '').normalize('NFC');
  const n = [...p].length;
  const lower = p.toLowerCase();
  const squeezed = lower.replace(/\s+/g, '');
  const letters = lettersOnly(lower);
  const words = lower.split(/\s+/).filter(Boolean);
  const no = (text) => ({ level: 0, ok: false, text });
  // Every rule sees the NFC string as typed, spaces included; the squeezed form (spaces
  // removed) is only an extra check, never the only one.
  if (n === 0) return no('Choose a password of at least ' + MIN_PASSWORD_CHARS + ' characters. ' + ADVICE);
  if (p.trim() === '') return no('Spaces alone are not a password. ' + ADVICE);
  if (p.trim() !== p) return no('Please do not start or end the password with a space: nobody can see it on a written note. Spaces between words are fine.');
  if (squeezed === EXAMPLE_PASSWORD.replace(/ /g, '')) return no('That is the example from this page, so it is too easy to guess. Please make up your own four or more words.');
  if (n < MIN_PASSWORD_CHARS) return no('Too short. Use at least ' + MIN_PASSWORD_CHARS + ' characters. ' + ADVICE);
  if (/^\d+$/.test(lower) || /^\d+$/.test(squeezed)) return no('Numbers alone, such as a date or a phone number, are too easy to guess. ' + ADVICE);
  if (/^([^]{1,3})\1+$/u.test(lower) || /^(.{1,3})\1+$/u.test(squeezed)) return no('The same letters over and over are too easy to guess. ' + ADVICE);
  if (COMMON.includes(squeezed) || OBVIOUS.includes(letters) || isRun(squeezed)) return no('This one is too easy to guess: it is among the first passwords anyone would try. ' + ADVICE);
  if (EXAMPLE_PIECES.some((x) => squeezed.includes(x))) return no('That is too close to the example from this page, so it is too easy to guess. Please make up your own four or more words.');
  if (/^\p{L}{1,12}$/u.test(stripEnds(lower))) return no('One word with numbers or marks around it is among the first things a guesser tries, so it is too easy to guess. ' + ADVICE);
  if ([...lookalikeReadings(lower)].some((r) => COMMON.includes(r) || OBVIOUS.includes(r))) return no('This one is too easy to guess: it is a well-known password with a few letters changed or numbers and marks added, which guessers try early. ' + ADVICE);
  if (words.length >= 2 && words.every((w) => w === words[0])) return no('The same word over and over is too easy to guess. ' + ADVICE);
  const different = new Set(words.filter((w) => lettersOnly(w).length >= 3));
  if (different.size >= 4) return { level: 3, ok: true, text: 'Good: four or more different words.' };
  return { level: 2, ok: true, text: 'Long enough. Four or more unrelated words would be harder to guess.' };
}

// ---------------------------------------------------------------------------
// Key derivation and wrapping. Every key made here is non-extractable, except the
// data key for the moment it is wrapped (WebCrypto requires that to wrap it).
const AES = { name: 'AES-GCM', length: 256 };

async function derivePasswordKek(password, params) {
  const pwBytes = utf8(String(password).normalize('NFC'));
  try {
    const base = await subtle.importKey('raw', pwBytes, 'PBKDF2', false, ['deriveKey']);
    return await subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt: b64decode(params.salt), iterations: params.iterations },
      base, AES, false, ['wrapKey', 'unwrapKey']);
  } finally {
    pwBytes.fill(0);
  }
}

async function deriveRecoveryKek(dataChars, params) {
  const kb = utf8(dataChars);
  try {
    const base = await subtle.importKey('raw', kb, 'HKDF', false, ['deriveKey']);
    return await subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: b64decode(params.salt), info: utf8(RECOVERY_INFO) },
      base, AES, false, ['wrapKey', 'unwrapKey']);
  } finally {
    kb.fill(0);
  }
}

function wrapAad(header, slot) {
  return utf8(canon({ format: header.format, version: header.version, vaultId: header.vaultId, slot, kdf: header.kdf[slot] }));
}

function contentAad(header) {
  return utf8(canon(header)); // header = the whole file except "content"
}

async function wrapInto(header, slot, dataKey, kek) {
  const nonce = randomBytes(NONCE_BYTES);
  const ct = new Uint8Array(await subtle.wrapKey('raw', dataKey, kek, { name: 'AES-GCM', iv: nonce, additionalData: wrapAad(header, slot) }));
  header.wraps[slot] = { nonce: b64encode(nonce), ct: b64encode(ct) };
}

async function unwrapFrom(header, slot, kek, extractable) {
  const w = header.wraps[slot];
  try {
    return await subtle.unwrapKey('raw', b64decode(w.ct), kek,
      { name: 'AES-GCM', iv: b64decode(w.nonce), additionalData: wrapAad(header, slot) },
      AES, extractable, ['encrypt', 'decrypt']);
  } catch (e) {
    if (e instanceof VaultError) throw e;
    throw new VaultError('unlock');
  }
}

function newPasswordParams(iterations) {
  return { name: PASSWORD_KDF, iterations, salt: b64encode(randomBytes(SALT_BYTES)) };
}

// ---------------------------------------------------------------------------
// The public operations.

// A complete new set of keys for one notebook: a new data key, a new password wrap, a new
// recovery key and its wrap, all with fresh salts. Used for a new notebook and for every
// password change (so a password change also rotates the data key and the recovery key).
async function newKeys(password, iterations, vaultId) {
  if (!passwordHint(password).ok) throw new VaultError('weakpw');
  const recoveryKey = generateRecoveryKey();
  const header = {
    format: FORMAT,
    version: VERSION,
    vaultId,
    kdf: {
      password: newPasswordParams(iterations),
      recovery: { name: RECOVERY_KDF, salt: b64encode(randomBytes(SALT_BYTES)) }
    },
    wraps: {}
  };
  const pKek = await derivePasswordKek(password, header.kdf.password);
  const rKek = await deriveRecoveryKek(parseRecoveryKey(recoveryKey), header.kdf.recovery);
  let dk = await subtle.generateKey(AES, true, ['encrypt', 'decrypt']);
  await wrapInto(header, 'password', dk, pKek);
  await wrapInto(header, 'recovery', dk, rKek);
  dk = null;
  // The session's data key is a non-extractable copy, unwrapped from the password slot.
  const dataKey = await unwrapFrom(header, 'password', pKek, false);
  return { session: { header, dataKey, unlockSlot: 'password', unlockKek: pKek }, recoveryKey };
}

// A new notebook: returns the unlocked session and the recovery key to show once.
export async function createVault(password, opts = {}) {
  return newKeys(password, opts.iterations || DEFAULT_PBKDF2_ITERATIONS, b64encode(randomBytes(16)));
}

// A password change, without touching the given session: returns a NEW session (new data
// key, new password, new recovery key; same notebook id) and the new recovery key to show.
// Nothing old is reused, so an old copy of the file and the old password, or the old
// recovery key, open nothing saved after the change. The contents are locked under the
// new data key at the next sealVault. The count is never lowered, and is at least the default.
export async function rekeyVault(session, newPassword, opts = {}) {
  const iterations = opts.iterations || Math.max(DEFAULT_PBKDF2_ITERATIONS, session.header.kdf.password.iterations);
  return newKeys(newPassword, iterations, session.header.vaultId);
}

// Locks the given contents (bytes) into a file text. A fresh random nonce every time.
export async function sealVault(session, payload) {
  const header = session.header;
  const nonce = randomBytes(NONCE_BYTES);
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: contentAad(header) }, session.dataKey, payload));
  return canon(Object.assign({}, header, { content: { nonce: b64encode(nonce), ct: b64encode(ct) } }));
}

function exactKeys(o, keys) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
  const k = Object.keys(o).sort();
  const want = keys.slice().sort();
  return k.length === want.length && k.every((x, i) => x === want[i]);
}

function checkB64Len(s, n) {
  if (b64decode(s).length !== n) throw new VaultError('damaged');
}

// Reads and checks the outside of a file without any secret. Version and KDF
// parameters come from here, never from constants.
export function readVault(text) {
  let f;
  try {
    f = JSON.parse(String(text));
  } catch (e) {
    throw new VaultError('notvault');
  }
  if (!f || typeof f !== 'object' || f.format !== FORMAT) throw new VaultError('notvault');
  if (!Number.isSafeInteger(f.version)) throw new VaultError('damaged');
  if (f.version > VERSION) throw new VaultError('newer');
  if (f.version !== VERSION) throw new VaultError('damaged');
  // The stored text must be exactly its canonical form: no trim, so even a newline or a
  // space before or after it makes the file "damaged". Saves never write one.
  if (canon(f) !== String(text)) throw new VaultError('damaged');
  if (!exactKeys(f, ['format', 'version', 'vaultId', 'kdf', 'wraps', 'content'])) throw new VaultError('damaged');
  if (!exactKeys(f.kdf, ['password', 'recovery']) || !exactKeys(f.wraps, ['password', 'recovery'])) throw new VaultError('damaged');
  const p = f.kdf.password, r = f.kdf.recovery;
  if (!exactKeys(p, ['name', 'iterations', 'salt']) || p.name !== PASSWORD_KDF) throw new VaultError('damaged');
  if (!Number.isSafeInteger(p.iterations) || p.iterations < MIN_PBKDF2_ITERATIONS || p.iterations > MAX_PBKDF2_ITERATIONS) throw new VaultError('damaged');
  if (!exactKeys(r, ['name', 'salt']) || r.name !== RECOVERY_KDF) throw new VaultError('damaged');
  checkB64Len(f.vaultId, 16);
  checkB64Len(p.salt, SALT_BYTES);
  checkB64Len(r.salt, SALT_BYTES);
  for (const slot of ['password', 'recovery']) {
    const w = f.wraps[slot];
    if (!exactKeys(w, ['nonce', 'ct'])) throw new VaultError('damaged');
    checkB64Len(w.nonce, NONCE_BYTES);
    checkB64Len(w.ct, KEY_BYTES + 16);
  }
  if (!exactKeys(f.content, ['nonce', 'ct'])) throw new VaultError('damaged');
  checkB64Len(f.content.nonce, NONCE_BYTES);
  if (typeof f.content.ct !== 'string' || f.content.ct.length < 24) throw new VaultError('damaged');
  b64check(f.content.ct); // canonical like every other field (checked here, decoded once in openVault)
  const content = f.content;
  delete f.content;
  return { header: f, content };
}

// Opens a file with { password } or { recoveryKey }. Every wrong secret and every
// altered byte that gets past the outside checks gives the same 'unlock' error; a file
// visibly broken without any secret gives its own error ('damaged'), never 'unlock'.
export async function openVault(text, secret) {
  let dataChars = null;
  if (secret && secret.recoveryKey !== undefined) dataChars = parseRecoveryKey(secret.recoveryKey); // typo check first
  const { header, content } = readVault(text);
  let slot, kek;
  if (dataChars !== null) {
    slot = 'recovery';
    kek = await deriveRecoveryKek(dataChars, header.kdf.recovery);
  } else {
    slot = 'password';
    kek = await derivePasswordKek(secret ? secret.password : '', header.kdf.password);
  }
  const dataKey = await unwrapFrom(header, slot, kek, false);
  // Decoded outside the try below: a VaultError here ('damaged') is never relabelled 'unlock'.
  const iv = b64decode(content.nonce), ct = b64decode(content.ct);
  let payload;
  try {
    payload = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv, additionalData: contentAad(header) }, dataKey, ct));
  } catch (e) {
    throw new VaultError('unlock');
  }
  return { session: { header, dataKey, unlockSlot: slot, unlockKek: kek }, payload };
}

// rekeyVault, applied to the session in place. Returns { recoveryKey } (the new one).
// The page uses rekeyVault, so the change only takes hold once the new key is printed.
export async function changePassword(session, newPassword, opts = {}) {
  const r = await rekeyVault(session, newPassword, opts);
  Object.assign(session, r.session);
  return { recoveryKey: r.recoveryKey };
}

// ---------------------------------------------------------------------------
// The contents inside the lock: one JSON part (people, notes, the list of attached
// files) followed by the attached files' bytes, so files are not inflated by base64
// twice. Layout: 4-byte big-endian JSON length, JSON (UTF-8), then each file in order.
export function encodePayload(data, files) {
  const list = files.map((f) => ({ id: f.id, length: f.bytes.length }));
  const json = utf8(JSON.stringify({ v: 1, data, files: list }));
  let total = 4 + json.length;
  for (const f of files) total += f.bytes.length;
  const out = new Uint8Array(total);
  new DataView(out.buffer).setUint32(0, json.length);
  out.set(json, 4);
  let off = 4 + json.length;
  for (const f of files) { out.set(f.bytes, off); off += f.bytes.length; }
  return out;
}

export function decodePayload(bytes) {
  try {
    const n = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
    const j = JSON.parse(fromUtf8(bytes.subarray(4, 4 + n)));
    if (!j || j.v !== 1 || !Array.isArray(j.files)) throw new Error('bad');
    let off = 4 + n;
    const files = [];
    for (const f of j.files) {
      if (!Number.isSafeInteger(f.length) || f.length < 0 || off + f.length > bytes.length) throw new Error('bad');
      files.push({ id: f.id, bytes: bytes.subarray(off, off + f.length) });
      off += f.length;
    }
    if (off !== bytes.length) throw new Error('bad');
    return { data: j.data, files };
  } catch (e) {
    throw new VaultError('damaged');
  }
}
