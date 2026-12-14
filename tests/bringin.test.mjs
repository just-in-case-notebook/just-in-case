// Step 6b in Node: reading the locked notebook out of a picked page file (src/storage.js,
// readPageText and vaultFromPageText), the size cap, and the store never writing over the older
// file a notebook was brought in from. The browser route is in tests/browser.test.mjs.
// All data, names and passwords are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPageText, vaultFromPageText, MAX_PAGE_BYTES, createStore, StoreError, STORE_MESSAGES } from '../src/storage.js';
import { assemblePage } from '../src/page.js';
import { readVault } from '../src/core.js';
// Step 6e: a notebook made by this build is version 2 (tests/lib/v2.mjs).
import { newV2, sealOpen } from './lib/v2.mjs';
import { EARLIER, earlierBuild, partsOfPage } from './lib/earlier.mjs';
import { HTML_NAME } from '../tools/build.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PW = 'purple elephant tuesday morning';
const BLANK = readFileSync(join(ROOT, 'dist', HTML_NAME), 'utf8');
const PARTS = partsOfPage(BLANK);

async function aVault(name = 'Ada Example') {
  const { session, text: vault } = await newV2(PW, { people: [{ id: 'p1', name }], attachments: [] });
  return { session, vault };
}

test('step 6b item 3: each earlier build\'s blank page (from git) is rebuilt byte for byte from its own parts by its own assemblePage, and its notebook is read out of a filled page exactly', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jic-earlier-'));
  try {
    for (const e of EARLIER) {
      const b = await earlierBuild(e.commit, dir);
      assert.equal(b.assemblePage(b.parts, null), b.blank, e.label + ': the parts are exactly what the page reads from itself');
      assert.deepEqual(readPageText(b.blank), { kind: 'blank' }, e.label + ': its blank page');
      const { session } = await b.core.createVault(PW, { iterations: 1000 });
      const vault = await b.core.sealVault(session, b.core.encodePayload({ people: [{ id: 'p1', name: 'Ada Example' }], attachments: [] }, []));
      const filled = b.assemblePage(b.parts, vault);
      assert.deepEqual(readPageText(filled), { kind: 'vault', vault }, e.label + ': its filled page');
      assert.equal(vaultFromPageText(filled), vault);
      assert.equal(readVault(vault).header.version, 1);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('step 6b item 2: readPageText reads by plain string rules: not ours, damaged and blank are told apart; the stored text is taken exactly, no trim', async () => {
  const { vault } = await aVault();
  const filled = assemblePage(PARTS, vault);
  assert.deepEqual(readPageText(filled), { kind: 'vault', vault });
  assert.deepEqual(readPageText(BLANK), { kind: 'blank' });
  // Not a Just In Case page at all.
  for (const t of ['', 'hello', '<!DOCTYPE html><html><body><p>A made-up page.</p></body></html>', vault, '\u0000\u0001ÿ binary', 'id="jic-vault">' + vault + '<']) {
    assert.deepEqual(readPageText(t), { kind: 'notours' }, JSON.stringify(t.slice(0, 40)));
  }
  assert.deepEqual(readPageText(null), { kind: 'notours' });
  assert.deepEqual(readPageText(new Uint8Array(4)), { kind: 'notours' });
  const open = '<script type="application/json" id="jic-vault">';
  // A block, but not as a save writes it.
  const damaged = {
    'two blocks': open + 'null</script>\n' + filled,
    'a decoy block in a comment first': '<!-- ' + open + vault + '</script>\n<script id="jic-app"> -->' + filled,
    'no end': filled.slice(0, filled.indexOf(vault) + 100),
    'markup inside the block': filled.replace(vault, '<img src=x>' + vault),
    'not the page script after it': filled.replace('</script>\n<script id="jic-app">', '</script>\n<script>'),
    'a script after it, not the page script': filled.replace(vault + '</script>', vault + '</script><script>')
  };
  for (const [what, t] of Object.entries(damaged)) assert.deepEqual(readPageText(t), { kind: 'damaged' }, what);
  // Taken exactly as stored: a newline inside the block comes out with it (and readVault then calls it damaged).
  const nl = filled.replace(vault, vault + '\n');
  assert.deepEqual(readPageText(nl), { kind: 'vault', vault: vault + '\n' });
  assert.throws(() => readVault(vault + '\n'), (e) => e.code === 'damaged');
  // vaultFromPageText keeps its old answers: undefined (not ours or damaged), null (blank), the text.
  assert.equal(vaultFromPageText('hello'), undefined);
  assert.equal(vaultFromPageText(damaged['two blocks']), undefined);
  assert.equal(vaultFromPageText(BLANK), null);
});

test('step 6b item 2: the size cap is the longest page the page itself could ever save (2^29 bytes)', () => {
  assert.equal(MAX_PAGE_BYTES, 2 ** 29);
});

test('step 6b item 2: a huge odd text fails cleanly (plain indexOf scans, nothing quadratic, nothing parsed)', { timeout: 600000 }, () => {
  const big = 'x'.repeat(50 * 1024 * 1024);
  assert.deepEqual(readPageText(big), { kind: 'notours' });
  assert.deepEqual(readPageText('<script type="application/json" id="jic-vault">' + big), { kind: 'damaged' });
  assert.deepEqual(readPageText('<script type="application/json" id="jic-vault">' + big + '</script>\n<script id="jic-app">'), { kind: 'vault', vault: big });
  assert.throws(() => readVault(big), (e) => e.code === 'notvault');
});

// A stand-in for the direct route (the File System Access API) in Node.
function directStore(fileText) {
  const drive = { text: fileText, writes: 0 };
  globalThis.window = {
    isSecureContext: true,
    showSaveFilePicker: async () => ({
      name: 'Open Just In Case.html',
      getFile: async () => ({ text: async () => drive.text }),
      createWritable: async () => { let buf = ''; return { write: async (c) => { buf += c; }, close: async () => { drive.text = buf; drive.writes++; } }; }
    })
  };
  return { drive, store: createStore({ parts: PARTS, forceDownload: false }) };
}

test('step 6b item 1: a direct save never writes over the older file the notebook was brought in from (keep); every other target is as before', async () => {
  try {
    const { session, vault } = await aVault();
    const older = assemblePage(PARTS, vault);
    const id = session.header.vaultId;
    const next = await sealOpen(session, { people: [{ id: 'p1', name: 'Ada Example' }, { id: 'p2', name: 'Bea Example' }], attachments: [] });
    // The older file itself: refused, nothing written.
    let s = directStore(older);
    await assert.rejects(s.store.save(next, id, vault), (e) => e instanceof StoreError && e.code === 'older' && e.message === STORE_MESSAGES.older);
    assert.equal(s.drive.text, older);
    assert.equal(s.drive.writes, 0);
    // A new empty file, and a blank page such as "Just In Case (blank copy).html": written (the check goes by content, not by name).
    for (const target of ['', BLANK]) {
      s = directStore(target);
      const r = await s.store.save(next, id, vault);
      assert.equal(r.route, 'direct');
      assert.equal(vaultFromPageText(s.drive.text), next);
    }
    // Without keep (an ordinary save), the same file is written as before.
    s = directStore(older);
    await s.store.save(next, id, null);
    assert.equal(vaultFromPageText(s.drive.text), next);
    // Another notebook is still refused as "different", and a damaged page as "not ours".
    const other = await aVault('Cy Example');
    s = directStore(assemblePage(PARTS, other.vault));
    await assert.rejects(s.store.save(next, id, vault), (e) => e.code === 'different');
    s = directStore('<script type="application/json" id="jic-vault">null</script>\n' + older);
    await assert.rejects(s.store.save(next, id, vault), (e) => e.code === 'notours');
  } finally {
    delete globalThis.window;
  }
});
