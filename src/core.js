// Just In Case: the locked-notebook format and its crypto.
// This one file is used twice: imported by the tests under Node, and inlined into
// "Open Just In Case.html" by tools/build.mjs (which drops the word "export").
// It uses only WebCrypto (crypto.subtle / crypto.getRandomValues), present in every
// current browser on a file:// page and in Node 20+, and a plain-JavaScript scrypt (below).
// See docs/crypto-design.md.
//
// Two file format versions are read. Version 1 (PBKDF2, one data key) is opened and saved as it
// always was, and is never made new. Version 2 (step 6e: scrypt, and an inner lock for the
// sensitive entries, under a second data key) is what every new notebook and every password
// change makes.

export const FORMAT = 'just-in-case-vault';
export const VERSION = 2;          // the newest version this code reads and writes
export const PASSWORD_KDF = 'PBKDF2-SHA-256';   // version 1
export const RECOVERY_KDF = 'HKDF-SHA-256';
export const PASSWORD_KDF_V2 = 'scrypt';        // version 2 (RFC 7914)
// Version 1: 2,000,000 for notebooks made from 2026-12-12 until version 2. Stored in each file.
export const DEFAULT_PBKDF2_ITERATIONS = 2000000;
export const MIN_PASSWORD_CHARS = 12;
// Version 1: accepted range when reading a file (guards against nonsense, not attacks: an altered
// count changes the key and the authenticated header, so the file will not open).
export const MIN_PBKDF2_ITERATIONS = 1000;
export const MAX_PBKDF2_ITERATIONS = 20000000;
// Version 2: scrypt N = 131072, r = 8, p = 1 for new notebooks (128 MB of memory per try).
// Reading accepts N a power of two from 32768 to 262144, r exactly 8 and p exactly 1, so a hostile
// file can ask for at most 256 MB; anything else is refused before any memory is taken.
export const SCRYPT_N = 131072;
export const SCRYPT_R = 8;
export const SCRYPT_P = 1;
export const MIN_SCRYPT_N = 32768;
export const MAX_SCRYPT_N = 262144;
export const SALT_BYTES = 16;
export const NONCE_BYTES = 12;
export const KEY_BYTES = 32;
export const RECOVERY_INFO = 'just-in-case v1 recovery key';
export const TIERS = ['outer', 'inner'];
const V2_PASSWORD_INFO = 'just-in-case v2 password ';  // + tier
const V2_RECOVERY_INFO = 'just-in-case v2 recovery ';  // + tier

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
  weakpw: 'Please choose a different password: at least 12 characters, and not one that is easy to guess.',
  // Version 2: a wrong password or recovery key typed to open the sensitive entries (the inner lock).
  inner: 'That did not open the sensitive entries. Please check what you typed and try again.',
  // The scrypt step could not have its memory (src/core.js, scrypt).
  memory: 'This computer does not have enough free memory to open the notebook (it needs about 130 MB). Close other programs or browser tabs and try again.'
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
// scrypt (RFC 7914), for version 2. WebCrypto has no scrypt, so it is written here: the two
// PBKDF2-HMAC-SHA-256 steps (one iteration each) go through WebCrypto; ROMix, BlockMix and
// Salsa20/8 are plain 32-bit arithmetic on typed arrays. Checked in tests/core.test.mjs against
// the RFC's long vectors and Node's own crypto.scryptSync.
// In the page it gives way to the event loop (an await on a zero timer) every SCRYPT_YIELD_BLOCKS
// BlockMix calls, so the screen does not freeze and the "busy" state stays honest. Its working
// arrays are zeroed when it is done (whether it worked or not). If the memory cannot be had it
// throws VaultError('memory'), whose words the person reads.
export const SCRYPT_YIELD_BLOCKS = 4096;
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function salsa8(B, x) { // B: 16 words, changed in place; x: 16 words of scratch
  for (let i = 0; i < 16; i++) x[i] = B[i];
  let x0 = x[0], x1 = x[1], x2 = x[2], x3 = x[3], x4 = x[4], x5 = x[5], x6 = x[6], x7 = x[7],
    x8 = x[8], x9 = x[9], x10 = x[10], x11 = x[11], x12 = x[12], x13 = x[13], x14 = x[14], x15 = x[15], u;
  for (let i = 0; i < 4; i++) {
    u = x0 + x12 | 0; x4 ^= u << 7 | u >>> 25; u = x4 + x0 | 0; x8 ^= u << 9 | u >>> 23; u = x8 + x4 | 0; x12 ^= u << 13 | u >>> 19; u = x12 + x8 | 0; x0 ^= u << 18 | u >>> 14;
    u = x5 + x1 | 0; x9 ^= u << 7 | u >>> 25; u = x9 + x5 | 0; x13 ^= u << 9 | u >>> 23; u = x13 + x9 | 0; x1 ^= u << 13 | u >>> 19; u = x1 + x13 | 0; x5 ^= u << 18 | u >>> 14;
    u = x10 + x6 | 0; x14 ^= u << 7 | u >>> 25; u = x14 + x10 | 0; x2 ^= u << 9 | u >>> 23; u = x2 + x14 | 0; x6 ^= u << 13 | u >>> 19; u = x6 + x2 | 0; x10 ^= u << 18 | u >>> 14;
    u = x15 + x11 | 0; x3 ^= u << 7 | u >>> 25; u = x3 + x15 | 0; x7 ^= u << 9 | u >>> 23; u = x7 + x3 | 0; x11 ^= u << 13 | u >>> 19; u = x11 + x7 | 0; x15 ^= u << 18 | u >>> 14;
    u = x0 + x3 | 0; x1 ^= u << 7 | u >>> 25; u = x1 + x0 | 0; x2 ^= u << 9 | u >>> 23; u = x2 + x1 | 0; x3 ^= u << 13 | u >>> 19; u = x3 + x2 | 0; x0 ^= u << 18 | u >>> 14;
    u = x5 + x4 | 0; x6 ^= u << 7 | u >>> 25; u = x6 + x5 | 0; x7 ^= u << 9 | u >>> 23; u = x7 + x6 | 0; x4 ^= u << 13 | u >>> 19; u = x4 + x7 | 0; x5 ^= u << 18 | u >>> 14;
    u = x10 + x9 | 0; x11 ^= u << 7 | u >>> 25; u = x11 + x10 | 0; x8 ^= u << 9 | u >>> 23; u = x8 + x11 | 0; x9 ^= u << 13 | u >>> 19; u = x9 + x8 | 0; x10 ^= u << 18 | u >>> 14;
    u = x15 + x14 | 0; x12 ^= u << 7 | u >>> 25; u = x12 + x15 | 0; x13 ^= u << 9 | u >>> 23; u = x13 + x12 | 0; x14 ^= u << 13 | u >>> 19; u = x14 + x13 | 0; x15 ^= u << 18 | u >>> 14;
  }
  B[0] += x0; B[1] += x1; B[2] += x2; B[3] += x3; B[4] += x4; B[5] += x5; B[6] += x6; B[7] += x7;
  B[8] += x8; B[9] += x9; B[10] += x10; B[11] += x11; B[12] += x12; B[13] += x13; B[14] += x14; B[15] += x15;
  for (let i = 0; i < 16; i++) x[i] = 0;
}

// BlockMix on X (32r words), the result back in X; Y (32r words), T and x (16 words) are scratch.
function blockMix(X, Y, r, T, x) {
  const n = 2 * r;
  for (let i = 0; i < 16; i++) T[i] = X[(n - 1) * 16 + i];
  for (let i = 0; i < n; i++) {
    const o = i * 16;
    for (let j = 0; j < 16; j++) T[j] ^= X[o + j];
    salsa8(T, x);
    const d = (i >> 1) * 16 + ((i & 1) ? r * 16 : 0);
    for (let j = 0; j < 16; j++) Y[d + j] = T[j];
  }
  X.set(Y);
}

// scrypt(password bytes, salt bytes, N, r, p, dkLen) -> dkLen bytes. N a power of two above 1.
// opts.yieldEvery (tests only) changes how often it gives way; the output never depends on it.
export async function scrypt(password, salt, N, r, p, dkLen, opts = {}) {
  if (!Number.isSafeInteger(N) || N < 2 || (N & (N - 1)) !== 0 || !Number.isSafeInteger(r) || r < 1 || !Number.isSafeInteger(p) || p < 1) {
    throw new VaultError('damaged');
  }
  const every = opts.yieldEvery || SCRYPT_YIELD_BLOCKS;
  const w = 32 * r;           // words in one block of 128r bytes
  const blen = 128 * r;
  let V = null, B = null, W = null, Y = null;
  const T = new Uint32Array(16), x = new Uint32Array(16);
  try {
    // The big array first, so that a computer short of memory fails before any other work.
    try {
      V = new Uint32Array(N * w);
      B = new Uint8Array(p * blen);
      W = new Uint32Array(w);
      Y = new Uint32Array(w);
    } catch (e) {
      throw new VaultError('memory');
    }
    const key = await subtle.importKey('raw', password, 'PBKDF2', false, ['deriveBits']);
    const first = new Uint8Array(await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 1 }, key, p * blen * 8));
    B.set(first);
    first.fill(0);
    const dv = new DataView(B.buffer);
    let n = 0;
    for (let i = 0; i < p; i++) {
      for (let k = 0; k < w; k++) W[k] = dv.getUint32(i * blen + k * 4, true);
      for (let j = 0; j < N; j++) {
        V.set(W, j * w);
        blockMix(W, Y, r, T, x);
        if (++n % every === 0) await tick();
      }
      for (let j = 0; j < N; j++) {
        const at = (W[w - 16] & (N - 1)) * w;
        for (let k = 0; k < w; k++) W[k] ^= V[at + k];
        blockMix(W, Y, r, T, x);
        if (++n % every === 0) await tick();
      }
      for (let k = 0; k < w; k++) dv.setUint32(i * blen + k * 4, W[k], true);
    }
    return new Uint8Array(await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: B, iterations: 1 }, key, dkLen * 8));
  } finally {
    // Zeroed whether it worked or not; then let go.
    if (V) V.fill(0);
    if (B) B.fill(0);
    if (W) W.fill(0);
    if (Y) Y.fill(0);
    T.fill(0); x.fill(0);
    V = B = W = Y = null;
  }
}

// ---------------------------------------------------------------------------
// Key derivation and wrapping. Every key made here is non-extractable, except a data key for
// the moment it is wrapped (WebCrypto requires that to wrap it).
const AES = { name: 'AES-GCM', length: 256 };

// Version 1.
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

// Version 2. The password's master key: scrypt over the UTF-8 of the NFC password, imported at
// once as a non-extractable HKDF key; the 32 bytes are zeroed. Callers make from it only the
// KEKs they need and drop it straight after.
async function passwordMasterV2(password, params) {
  const pwBytes = utf8(String(password).normalize('NFC'));
  let master = null;
  try {
    master = await scrypt(pwBytes, b64decode(params.salt), params.N, params.r, params.p, KEY_BYTES);
    return await subtle.importKey('raw', master, 'HKDF', false, ['deriveKey']);
  } finally {
    pwBytes.fill(0);
    if (master) master.fill(0);
  }
}

async function recoveryBaseV2(dataChars) {
  const kb = utf8(dataChars);
  try {
    return await subtle.importKey('raw', kb, 'HKDF', false, ['deriveKey']);
  } finally {
    kb.fill(0);
  }
}

// KEK(tier) for a slot: HKDF-SHA-256 from the master (password, salt = the scrypt salt) or from
// the 26 recovery characters (salt = kdf.recovery.salt), info naming the version, slot and tier.
function kekV2(base, slot, params, tier) {
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: b64decode(params.salt), info: utf8((slot === 'password' ? V2_PASSWORD_INFO : V2_RECOVERY_INFO) + tier) },
    base, AES, false, ['wrapKey', 'unwrapKey']);
}

// One KEK, for one slot and one tier, from the secret typed (the only work a version 2 unlock does
// with the secret). The master key object is local to this call and dropped when it returns.
async function oneKekV2(header, slot, secretValue, tier) {
  const params = header.kdf[slot];
  const base = slot === 'password' ? await passwordMasterV2(secretValue, params) : await recoveryBaseV2(secretValue);
  return kekV2(base, slot, params, tier);
}

function wrapAadV2(header, tier, slot) {
  return utf8(canon({ format: header.format, version: header.version, vaultId: header.vaultId, tier, slot, kdf: header.kdf[slot] }));
}

async function unwrapV2(header, tier, slot, kek, wrongCode) {
  const w = header.wraps[tier][slot];
  try {
    return await subtle.unwrapKey('raw', b64decode(w.ct), kek,
      { name: 'AES-GCM', iv: b64decode(w.nonce), additionalData: wrapAadV2(header, tier, slot) },
      AES, false, ['encrypt', 'decrypt']);
  } catch (e) {
    if (e instanceof VaultError) throw e;
    throw new VaultError(wrongCode);
  }
}

// The additional data of each part: the tier's name, a newline, and the header (the file
// without "content" and "sealed").
function partAadV2(header, tier) {
  return utf8(tier + '\n' + canon(header));
}

// The outer part names the inner part it belongs to: SHA-256 over the stored strings
// sealed.nonce + "." + sealed.ct, in base64.
export async function sealedTagOf(sealed) {
  return b64encode(new Uint8Array(await subtle.digest('SHA-256', utf8(sealed.nonce + '.' + sealed.ct))));
}

// ---------------------------------------------------------------------------
// The public operations.

// A complete new set of version 2 keys for one notebook: two data keys (outer and inner), each
// wrapped by the password and by a new recovery key, all with fresh salts. Used for a new notebook
// and for every password change (so a password change also replaces both data keys and the
// recovery key, and moves a version 1 notebook to version 2). One scrypt run makes both password
// KEKs; the master key is dropped when this returns. The session starts with the inner lock open.
async function newKeys(password, vaultId, N) {
  if (!passwordHint(password).ok) throw new VaultError('weakpw');
  if (!Number.isSafeInteger(N) || N < MIN_SCRYPT_N || N > MAX_SCRYPT_N || (N & (N - 1)) !== 0) throw new VaultError('damaged');
  const recoveryKey = generateRecoveryKey();
  const header = {
    format: FORMAT,
    version: 2,
    vaultId,
    kdf: {
      password: { name: PASSWORD_KDF_V2, N, r: SCRYPT_R, p: SCRYPT_P, salt: b64encode(randomBytes(SALT_BYTES)) },
      recovery: { name: RECOVERY_KDF, salt: b64encode(randomBytes(SALT_BYTES)) }
    },
    wraps: { outer: {}, inner: {} }
  };
  const bases = {
    password: await passwordMasterV2(password, header.kdf.password),
    recovery: await recoveryBaseV2(parseRecoveryKey(recoveryKey))
  };
  const keys = {};
  for (const tier of TIERS) {
    const keks = {};
    let dk = await subtle.generateKey(AES, true, ['encrypt', 'decrypt']);
    for (const slot of ['password', 'recovery']) {
      keks[slot] = await kekV2(bases[slot], slot, header.kdf[slot], tier);
      const nonce = randomBytes(NONCE_BYTES);
      const ct = new Uint8Array(await subtle.wrapKey('raw', dk, keks[slot], { name: 'AES-GCM', iv: nonce, additionalData: wrapAadV2(header, tier, slot) }));
      header.wraps[tier][slot] = { nonce: b64encode(nonce), ct: b64encode(ct) };
    }
    dk = null;
    // The session's data key is a non-extractable copy, unwrapped from the password slot.
    keys[tier] = await unwrapV2(header, tier, 'password', keks.password, 'unlock');
  }
  bases.password = null; bases.recovery = null; // the master key and the recovery base are dropped here
  return {
    session: { header, dataKey: keys.outer, innerKey: keys.inner, sealed: null, sealedTag: null, has: [], unlockSlot: 'password' },
    recoveryKey
  };
}

// A new notebook (version 2): returns the unlocked session, its inner lock open, and the recovery
// key to show once. opts.N (tests only) sets scrypt's N, within the limits files are read with.
export async function createVault(password, opts = {}) {
  return newKeys(password, b64encode(randomBytes(16)), opts.N || SCRYPT_N);
}

// A password change, without touching the given session: returns a NEW version 2 session (new data
// keys, new password, new recovery key; same notebook id) and the new recovery key to show, for a
// version 1 or a version 2 session alike. Nothing old is reused, so an old copy of the file and the
// old password, or the old recovery key, open nothing saved after the change. The contents are
// locked under the new keys at the next sealVault2, which needs every sealed value (the page asks
// for the inner lock to be open first). scrypt's N is never lowered, and is at least the default.
export async function rekeyVault(session, newPassword, opts = {}) {
  const old = session.header.version === 2 ? session.header.kdf.password.N : 0;
  return newKeys(newPassword, session.header.vaultId, opts.N || Math.max(SCRYPT_N, old));
}

// Version 1 only: locks the given contents (bytes) into a file text. A fresh random nonce every time.
export async function sealVault(session, payload) {
  const header = session.header;
  if (header.version !== 1) throw new Error('sealVault seals version 1 notebooks; use sealVault2');
  const nonce = randomBytes(NONCE_BYTES);
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: contentAad(header) }, session.dataKey, payload));
  return canon(Object.assign({}, header, { content: { nonce: b64encode(nonce), ct: b64encode(ct) } }));
}

// Version 2: locks a notebook into a file text.
//   data:  the notebook without the sealed fields' values (the outer part's JSON `data`).
//   inner: { has, fields, files } (has: the sealed places that hold a value; fields: [[place,
//          value], ...]; files: [{ id, bytes }]) when the inner lock is open: both parts are sealed
//          afresh. null when it is closed: the stored `sealed` block (session.sealed) is written back
//          byte for byte, with the stored `has`, and only a new outer part is sealed. The inner wraps
//          are in the header, which no save changes.
// With the inner lock open it also sets session.sealed, .sealedTag and .has to what it wrote.
export async function sealVault2(session, data, inner) {
  const header = session.header;
  if (header.version !== 2) throw new Error('sealVault2 seals version 2 notebooks');
  let sealed, has;
  if (inner) {
    if (!session.innerKey) throw new Error('the inner lock is closed');
    const innerBytes = pack({ v: 2, fields: inner.fields, files: inner.files.map((f) => ({ id: f.id, length: f.bytes.length })) }, inner.files);
    const nonce = randomBytes(NONCE_BYTES);
    try {
      const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: partAadV2(header, 'inner') }, session.innerKey, innerBytes));
      sealed = { nonce: b64encode(nonce), ct: b64encode(ct) };
    } finally {
      innerBytes.fill(0);
    }
    has = inner.has.slice();
    // The session's stored copy of the inner part is kept current (review of step 6e): it is the
    // part a later save with the inner lock closed would write back. Today no session goes from
    // open to closed (the inner lock closes only with the notebook's lock, which drops the session),
    // so this is a second guard, not a path in use.
    session.sealed = sealed;
    session.sealedTag = await sealedTagOf(sealed);
    session.has = has;
  } else {
    if (!session.sealed) throw new Error('no stored inner part');
    sealed = session.sealed;
    has = session.has;
  }
  const sealedTag = await sealedTagOf(sealed);
  const outerBytes = pack({ v: 2, data, sealedTag, has }, []);
  const nonce = randomBytes(NONCE_BYTES);
  let ct;
  try {
    ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: partAadV2(header, 'outer') }, session.dataKey, outerBytes));
  } finally {
    outerBytes.fill(0);
  }
  return canon(Object.assign({}, header, { content: { nonce: b64encode(nonce), ct: b64encode(ct) }, sealed }));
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

function checkWrap(w) {
  if (!exactKeys(w, ['nonce', 'ct'])) throw new VaultError('damaged');
  checkB64Len(w.nonce, NONCE_BYTES);
  checkB64Len(w.ct, KEY_BYTES + 16);
}

function checkPart(c) {
  if (!exactKeys(c, ['nonce', 'ct'])) throw new VaultError('damaged');
  checkB64Len(c.nonce, NONCE_BYTES);
  if (typeof c.ct !== 'string' || c.ct.length < 24) throw new VaultError('damaged');
  b64check(c.ct); // canonical like every other field (checked here, decoded once when opened)
}

// Reads and checks the outside of a file without any secret. Version and KDF
// parameters come from here, never from constants. Returns { header, content } for version 1 and
// { header, content, sealed } for version 2; the header is the file without its parts.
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
  if (f.version !== 1 && f.version !== 2) throw new VaultError('damaged');
  // The stored text must be exactly its canonical form: no trim, so even a newline or a
  // space before or after it makes the file "damaged". Saves never write one.
  if (canon(f) !== String(text)) throw new VaultError('damaged');
  if (f.version === 2) return readVaultV2(f);
  if (!exactKeys(f, ['format', 'version', 'vaultId', 'kdf', 'wraps', 'content'])) throw new VaultError('damaged');
  if (!exactKeys(f.kdf, ['password', 'recovery']) || !exactKeys(f.wraps, ['password', 'recovery'])) throw new VaultError('damaged');
  const p = f.kdf.password, r = f.kdf.recovery;
  if (!exactKeys(p, ['name', 'iterations', 'salt']) || p.name !== PASSWORD_KDF) throw new VaultError('damaged');
  if (!Number.isSafeInteger(p.iterations) || p.iterations < MIN_PBKDF2_ITERATIONS || p.iterations > MAX_PBKDF2_ITERATIONS) throw new VaultError('damaged');
  if (!exactKeys(r, ['name', 'salt']) || r.name !== RECOVERY_KDF) throw new VaultError('damaged');
  checkB64Len(f.vaultId, 16);
  checkB64Len(p.salt, SALT_BYTES);
  checkB64Len(r.salt, SALT_BYTES);
  for (const slot of ['password', 'recovery']) checkWrap(f.wraps[slot]);
  checkPart(f.content);
  const content = f.content;
  delete f.content;
  return { header: f, content };
}

// Version 2's outside. scrypt's parameters are checked here, before any memory is taken: N a power
// of two from 32768 to 262144, r exactly 8, p exactly 1 (at most 256 MB for a hostile file).
function readVaultV2(f) {
  if (!exactKeys(f, ['format', 'version', 'vaultId', 'kdf', 'wraps', 'content', 'sealed'])) throw new VaultError('damaged');
  if (!exactKeys(f.kdf, ['password', 'recovery']) || !exactKeys(f.wraps, TIERS)) throw new VaultError('damaged');
  const p = f.kdf.password, r = f.kdf.recovery;
  if (!exactKeys(p, ['name', 'N', 'r', 'p', 'salt']) || p.name !== PASSWORD_KDF_V2) throw new VaultError('damaged');
  if (!Number.isSafeInteger(p.N) || p.N < MIN_SCRYPT_N || p.N > MAX_SCRYPT_N || (p.N & (p.N - 1)) !== 0) throw new VaultError('damaged');
  if (p.r !== SCRYPT_R || p.p !== SCRYPT_P) throw new VaultError('damaged');
  if (!exactKeys(r, ['name', 'salt']) || r.name !== RECOVERY_KDF) throw new VaultError('damaged');
  checkB64Len(f.vaultId, 16);
  checkB64Len(p.salt, SALT_BYTES);
  checkB64Len(r.salt, SALT_BYTES);
  for (const tier of TIERS) {
    if (!exactKeys(f.wraps[tier], ['password', 'recovery'])) throw new VaultError('damaged');
    for (const slot of ['password', 'recovery']) checkWrap(f.wraps[tier][slot]);
  }
  checkPart(f.content);
  checkPart(f.sealed);
  const content = f.content, sealed = f.sealed;
  delete f.content;
  delete f.sealed;
  return { header: f, content, sealed };
}

// Opens a file with { password } or { recoveryKey }. Every wrong secret and every
// altered byte that gets past the outside checks gives the same 'unlock' error; a file
// visibly broken without any secret gives its own error ('damaged'), never 'unlock'.
// Version 1: returns { session, payload } (payload: the contents' bytes, for decodePayload).
// Version 2: opens the OUTER part only, and returns { session, payload, outer: { data, has } }.
// The session holds the outer data key and nothing from which the inner part could be opened:
// no master key, no KEK, no inner key (session.innerKey is null). openInner needs the secret again.
export async function openVault(text, secret) {
  let dataChars = null;
  if (secret && secret.recoveryKey !== undefined) dataChars = parseRecoveryKey(secret.recoveryKey); // typo check first
  const { header, content, sealed } = readVault(text);
  if (header.version === 2) return openOuterV2(header, content, sealed, dataChars, secret);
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

async function openOuterV2(header, content, sealed, dataChars, secret) {
  const slot = dataChars !== null ? 'recovery' : 'password';
  // Only the outer tier's KEK is made; the master key (password) or the recovery base is local to
  // oneKekV2 and dropped when it returns, and the KEK itself is not kept in the session. So after an
  // outer unlock the page holds no key material for the inner tier: no master key, no KEK, no inner
  // data key, no secret. Opening the inner part (openInner) needs the secret typed again.
  const kek = await oneKekV2(header, slot, dataChars !== null ? dataChars : (secret ? secret.password : ''), 'outer');
  const dataKey = await unwrapV2(header, 'outer', slot, kek, 'unlock');
  const iv = b64decode(content.nonce), ct = b64decode(content.ct);
  let payload;
  try {
    payload = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv, additionalData: partAadV2(header, 'outer') }, dataKey, ct));
  } catch (e) {
    throw new VaultError('unlock');
  }
  const outer = decodeOuter(payload);
  // The two parts belong together: the stored inner part must be the one this outer part names.
  // Checked here (so a changed or swapped `sealed` block is "damaged" at once) and again in openInner.
  if (await sealedTagOf(sealed) !== outer.sealedTag) throw new VaultError('damaged');
  return {
    session: { header, dataKey, innerKey: null, sealed, sealedTag: outer.sealedTag, has: outer.has, unlockSlot: slot },
    payload,
    outer: { data: outer.data, has: outer.has }
  };
}

// Version 2: opens the inner part of an unlocked session with the secret typed again (the
// password or the recovery key, either one). Runs the key step again for the inner tier, checks
// that the stored inner part is the one the outer part names, and returns { innerKey, fields,
// files } without changing the session: the page sets session.innerKey only once everything it
// read has been merged (all or nothing). Wrong secret: 'inner'. Damaged inner part: 'damaged'.
export async function openInner(session, secret) {
  const header = session && session.header;
  if (!header || header.version !== 2 || !session.sealed) throw new VaultError('damaged');
  let dataChars = null;
  if (secret && secret.recoveryKey !== undefined) dataChars = parseRecoveryKey(secret.recoveryKey); // typo check first
  const slot = dataChars !== null ? 'recovery' : 'password';
  const kek = await oneKekV2(header, slot, dataChars !== null ? dataChars : (secret ? secret.password : ''), 'inner');
  const innerKey = await unwrapV2(header, 'inner', slot, kek, 'inner');
  if (await sealedTagOf(session.sealed) !== session.sealedTag) throw new VaultError('damaged');
  const iv = b64decode(session.sealed.nonce), ct = b64decode(session.sealed.ct);
  let bytes;
  try {
    bytes = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv, additionalData: partAadV2(header, 'inner') }, innerKey, ct));
  } catch (e) {
    // The inner key unwrapped, so the secret was right: the part itself is damaged.
    throw new VaultError('damaged');
  }
  const inner = decodeInner(bytes);
  return { innerKey, fields: inner.fields, files: inner.files };
}

// rekeyVault, applied to the session in place. Returns { recoveryKey } (the new one).
// The page uses rekeyVault, so the change only takes hold once the new key is printed.
export async function changePassword(session, newPassword, opts = {}) {
  const r = await rekeyVault(session, newPassword, opts);
  for (const k of Object.keys(session)) delete session[k];
  Object.assign(session, r.session);
  return { recoveryKey: r.recoveryKey };
}

// ---------------------------------------------------------------------------
// The contents inside the lock: one JSON part followed by the attached files' bytes, so files
// are not inflated by base64 twice. Layout: 4-byte big-endian JSON length, JSON (UTF-8), then
// each file in order.
//   Version 1, one part:    {v: 1, data, files: [{id, length}]} and the files.
//   Version 2, outer part:  {v: 2, data, sealedTag, has} and no files.
//   Version 2, inner part:  {v: 2, fields: [[place, value]], files: [{id, length}]} and the files.
function pack(json, files) {
  const j = utf8(JSON.stringify(json));
  let total = 4 + j.length;
  for (const f of files) total += f.bytes.length;
  const out = new Uint8Array(total);
  new DataView(out.buffer).setUint32(0, j.length);
  out.set(j, 4);
  let off = 4 + j.length;
  for (const f of files) { out.set(f.bytes, off); off += f.bytes.length; }
  j.fill(0);
  return out;
}

export function encodePayload(data, files) {
  const list = files.map((f) => ({ id: f.id, length: f.bytes.length }));
  return pack({ v: 1, data, files: list }, files);
}

// The JSON part and the bytes after it. Any fault throws (the callers turn it into 'damaged').
function unpack(bytes) {
  const n = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
  if (4 + n > bytes.length) throw new Error('bad');
  return { j: JSON.parse(fromUtf8(bytes.subarray(4, 4 + n))), off: 4 + n };
}

// The files listed in a JSON part, cut from the bytes after it; they must fill them exactly.
function cutFiles(list, bytes, off) {
  if (!Array.isArray(list)) throw new Error('bad');
  const files = [];
  for (const f of list) {
    if (!Number.isSafeInteger(f.length) || f.length < 0 || off + f.length > bytes.length) throw new Error('bad');
    files.push({ id: f.id, bytes: bytes.subarray(off, off + f.length) });
    off += f.length;
  }
  if (off !== bytes.length) throw new Error('bad');
  return files;
}

export function decodePayload(bytes) {
  try {
    const { j, off } = unpack(bytes);
    if (!j || j.v !== 1 || !Array.isArray(j.files)) throw new Error('bad');
    return { data: j.data, files: cutFiles(j.files, bytes, off) };
  } catch (e) {
    throw new VaultError('damaged');
  }
}

const isPlainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// Version 2's outer part: exactly {v: 2, data, sealedTag, has}, nothing after it.
export function decodeOuter(bytes) {
  try {
    const { j, off } = unpack(bytes);
    if (!exactKeys(j, ['v', 'data', 'sealedTag', 'has']) || j.v !== 2 || !isPlainObject(j.data)) throw new Error('bad');
    if (typeof j.sealedTag !== 'string' || b64check(j.sealedTag) !== 32) throw new Error('bad');
    if (!Array.isArray(j.has) || !j.has.every((x) => typeof x === 'string')) throw new Error('bad');
    if (off !== bytes.length) throw new Error('bad');
    return { data: j.data, sealedTag: j.sealedTag, has: j.has };
  } catch (e) {
    throw new VaultError('damaged');
  }
}

// Version 2's inner part: exactly {v: 2, fields, files}, each field a pair of strings, each file
// {id (a string), length}, the files' bytes after it.
export function decodeInner(bytes) {
  try {
    const { j, off } = unpack(bytes);
    if (!exactKeys(j, ['v', 'fields', 'files']) || j.v !== 2 || !Array.isArray(j.fields) || !Array.isArray(j.files)) throw new Error('bad');
    for (const f of j.fields) if (!Array.isArray(f) || f.length !== 2 || typeof f[0] !== 'string' || typeof f[1] !== 'string') throw new Error('bad');
    for (const f of j.files) if (!exactKeys(f, ['id', 'length']) || typeof f.id !== 'string') throw new Error('bad');
    return { fields: j.fields, files: cutFiles(j.files, bytes, off) };
  } catch (e) {
    throw new VaultError('damaged');
  }
}
