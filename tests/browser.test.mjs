// A real browser run of dist/"Just In Case (blank copy).html" from a file:// path, in headless
// Chromium driven over the DevTools protocol (tests/lib/cdp.mjs, no npm).
// Headless Chromium has no file picker, so the save route covered here is mostly the DOWNLOAD
// route (the page is opened with #route=download, which makes it save by download). The direct
// route (File System Access API) is driven with a stand-in for the file box (installDrive).
// Screenshots go to docs/trial-screens/ when JIC_SCREENS=1, else to a temporary folder.
// All names and passwords are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, copyFileSync, readFileSync, writeFileSync, rmSync, statSync, openSync, ftruncateSync, closeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createHash, randomBytes } from 'node:crypto';
import { Browser } from './lib/cdp.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const core = await import(pathToFileURL(join(ROOT, 'src', 'core.js')).href);
const pageMod = await import(pathToFileURL(join(ROOT, 'src', 'page.js')).href);
const nbMod = await import(pathToFileURL(join(ROOT, 'src', 'notebook.js')).href);
const step3Mod = await import(pathToFileURL(join(ROOT, 'tests', 'fixtures', 'step3-notebook.js')).href);
const { STEP3_RAW, STEP3_EXPECT } = await import(pathToFileURL(join(ROOT, 'tests', 'fixtures', 'step3-sample.mjs')).href);
const step5Mod = await import(pathToFileURL(join(ROOT, 'tests', 'fixtures', 'step5-notebook.js')).href);
const { STEP5_RAW, STEP5_TICKS_AS_KEYS, STEP6_NEW_FIELDS } = await import(pathToFileURL(join(ROOT, 'tests', 'fixtures', 'step5-sample.mjs')).href);
const earlier = await import(pathToFileURL(join(ROOT, 'tests', 'lib', 'earlier.mjs')).href);
// Step 6e: this build makes version 2 notebooks. A version 1 notebook is made by the build before it
// (tests/lib/v1.mjs); a version 2 one in Node by tests/lib/v2.mjs (scrypt at its lowest N, 32768; the
// notebooks the page itself makes use the real N, 131072).
const { createV1, v1core, V1_COMMIT } = await import(pathToFileURL(join(ROOT, 'tests', 'lib', 'v1.mjs')).href);
const { newV2, sealOpen } = await import(pathToFileURL(join(ROOT, 'tests', 'lib', 'v2.mjs')).href);
const CHROME = process.env.CHROME_PATH || '/usr/bin/chromium';
// JIC_DIST runs the same test against another build (for example the pre-fix page);
// JIC_ONLY (a regular expression) runs only the subtests whose names match.
const DIST_HTML = process.env.JIC_DIST || join(ROOT, 'dist', 'Just In Case (blank copy).html');
const BLANK_NAME = 'Just In Case (blank copy).html'; // the built blank page (step 6b item 4)
const NOTEBOOK_NAME = 'Open Just In Case.html';      // a notebook is always saved under this name
const ONLY = process.env.JIC_ONLY ? new RegExp(process.env.JIC_ONLY) : null;
const PW = 'purple elephant tuesday morning';
const PW2 = 'quiet violin orchard lantern';
const EXAMPLE_PW = 'correct horse battery staple'; // the example shown on screen, which is itself refused
const UNLOCK_MSG = 'That did not unlock the notebook. Please check what you typed and try again.';
const DAMAGED_MSG = 'This notebook file is damaged or incomplete. Try your backup copy.';
const SIZES = [[1280, 800], [390, 844]];
const sha = (b) => createHash('sha256').update(b).digest('hex');
const J = JSON.stringify;
const log = (s) => console.log('# ' + s);
// The main screen is up (whichever part is on it).
const MAIN_UP = "!!document.getElementById('parts-menu')";

test('browser trial on file:// (headless Chromium)', { skip: existsSync(CHROME) ? false : 'no Chromium at ' + CHROME, timeout: 900000 }, async (t) => {
  const tmp = mkdtempSync(join(process.env.JIC_TMP || tmpdir(), 'jic-browser-'));
  const screens = process.env.JIC_SCREENS ? join(ROOT, 'docs', 'trial-screens') : join(tmp, 'screens');
  mkdirSync(screens, { recursive: true });
  const results = { chromium: null, timings: {}, observations: {} };
  let dlCount = 0;
  const newDir = () => { const d = join(tmp, 'download-' + (++dlCount)); mkdirSync(d); return d; };
  const browser = await Browser.launch({ chrome: CHROME, userDataDir: join(tmp, 'profile') });
  results.chromium = (await browser.send('Browser.getVersion')).product;
  const page = await browser.newPage();
  const shoot = async (name) => {
    assert.doesNotMatch(await page.eval('document.body.innerText'), /\b(null|undefined|NaN)\b|\[object /, name + ': stray programming words on screen');
    await page.eval('window.scrollTo(0, 0)');
    for (const [w, h] of SIZES) await page.screenshot(join(screens, name + '-' + w + 'x' + h + '.png'), w, h);
    await page.size(1280, 800);
  };
  // The same, with the page scrolled so that an element is at the top.
  const shootAt = async (name, id) => {
    for (const [w, h] of SIZES) {
      await page.size(w, h);
      await page.eval('document.getElementById(' + JSON.stringify(id) + ').scrollIntoView({ block: "start" })');
      await page.screenshot(join(screens, name + '-' + w + 'x' + h + '.png'), w, h);
    }
    await page.size(1280, 800);
  };
  const text = () => page.eval('document.body.innerText');
  let lastPw = null; // the password of the last unlock, for the inner lock's "type your password again" (step 6e)
  const unlockPw = async (pw) => {
    lastPw = pw;
    await page.waitFor("!!document.getElementById('unlock-pw')");
    await page.eval("document.getElementById('unlock-error').textContent = ''; document.getElementById('unlock-pw').value = ''");
    const t0 = performance.now();
    await page.type('unlock-pw', pw, true);
    await page.waitFor(MAIN_UP + " || (document.getElementById('unlock-error')||{}).textContent", 60000);
    return performance.now() - t0;
  };
  const saveByDownload = async () => {
    const dl = await browser.expectDownload(newDir());
    const t0 = performance.now();
    await page.click('save');
    await page.waitFor("/Saved a new copy/.test(document.getElementById('save-state').textContent)", 120000);
    const tSealed = performance.now() - t0;
    const file = await dl.done;
    return { ...file, sealMs: tSealed, totalMs: performance.now() - t0 };
  };
  // Put the keyboard's starting point at the very top of the page (a click on its empty margin), as
  // when the page has just been opened: the next Tab goes to the first thing that takes the focus.
  const fromTop = async () => {
    await page.eval('document.activeElement && document.activeElement.blur(); window.scrollTo(0, 0)');
    for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: 2, y: 2, button: 'left', clickCount: 1 });
  };
  // Step 6e: a version 2 notebook opens with its sensitive entries locked. A test written before
  // version 2 that works with them (writes, reads or prints a password, an account number, the Social
  // Security number or an attached copy) first opens the inner lock, as a person does: the button at
  // the top, the password typed again. (The locked state itself is tested in the step 6e tests.)
  const showSensitive = async (secret = lastPw) => {
    await page.waitFor("!!document.getElementById('inner-open-top')", 10000);
    await page.click('inner-open-top');
    await page.waitFor("!!document.getElementById('inner-pw')");
    await page.type('inner-pw', secret, true);
    await page.waitFor("!document.getElementById('inner-ask')", 60000);
    assert.equal(await page.eval("document.getElementById('inner-state').textContent"), 'Sensitive entries are open until you lock the notebook.');
  };
  // "Change password" with the inner lock closed asks for the password again first (step 6e).
  const clickChangePw = async (current = lastPw) => {
    await page.click('change-pw');
    await page.waitFor("!!document.getElementById('new-pw1') || !!document.getElementById('inner-ask')");
    if (await page.eval("!!document.getElementById('inner-ask')")) {
      await page.type('inner-pw', current, true);
      await page.waitFor("!!document.getElementById('new-pw1')", 60000);
    }
  };
  const sub = (name, fn) => t.test(name, { skip: ONLY && !ONLY.test(name) ? 'not selected by JIC_ONLY' : false }, fn);
  const keyGroups = () => page.eval("[...document.querySelectorAll('.rk-group')].map(e => e.textContent).join(' ')");
  // Step 6c: a new notebook opens the walkthrough after its recovery key page. Tests about other
  // things press "Skip, show me everything" (Skip itself is tested in the step 6c tests).
  const skipWalk = async () => {
    await page.waitFor("!!document.getElementById('walk-skip')", 60000);
    await page.click('walk-skip');
    await page.waitFor(MAIN_UP);
  };
  // One part is on screen at a time: show a part (by the menu) unless it is already showing.
  const showPart = async (key) => {
    if (await page.eval('!!document.getElementById(' + J(key + '-section') + ')')) return;
    await page.click('go-' + key);
    await page.waitFor('!!document.getElementById(' + J(key + '-section') + ')');
  };
  const partText = async (key) => { await showPart(key); return page.eval("document.getElementById('content').innerText"); };
  const peopleText = () => partText('people');
  // Every part's text, one part after another (what the old one-page notebook showed at once).
  const allText = async () => {
    let out = '';
    for (const p of nbMod.ALL_PARTS) out += '\n' + await partText(p.key);
    return out;
  };
  const addPerson = async (name) => {
    await showPart('people');
    await page.click('add-person');
    await page.type('p-name', name);
    await page.click('p-done');
    await page.waitFor('document.body.innerText.includes(' + J(name) + ')');
  };
  // A new notebook (download route) on its own "flash drive": made in the blank copy, saved, and the
  // downloaded "Open Just In Case.html" put on the drive beside it, as a person does.
  let fresh = 0;
  const freshNotebook = async (label) => {
    const drive = join(tmp, 'DRIVE ' + label + ' ' + (++fresh));
    mkdirSync(drive);
    const blank = join(drive, BLANK_NAME);
    copyFileSync(DIST_HTML, blank);
    const file = join(drive, NOTEBOOK_NAME);
    const url = pathToFileURL(file).href;
    await page.goto(pathToFileURL(blank).href + '#route=download');
    await page.waitFor("!!document.getElementById('start-new')");
    await page.click('start-new');
    await page.type('pw1', PW);
    await page.type('pw2', PW, true);
    await page.waitFor("!!document.getElementById('rk')", 60000);
    const key = await keyGroups();
    await page.click('rk-done');
    await page.click('rk-continue');
    await skipWalk();
    await addPerson('Eve Example');
    const saved = await saveByDownload();
    assert.equal(saved.name, NOTEBOOK_NAME, 'a notebook made in the blank copy is saved as "Open Just In Case.html"');
    copyFileSync(saved.path, file);
    return { url, file, drive, key };
  };
  // Change the password from the main screen, up to the new recovery key page. Returns the new key.
  const toNewKeyPage = async (newPw) => {
    await clickChangePw();
    await page.type('new-pw1', newPw);
    await page.type('new-pw2', newPw, true);
    await page.waitFor("!!document.getElementById('rk')", 60000);
    return keyGroups();
  };
  // Download route: tick "I have printed", press the save button; the new file arrives and the
  // page asks the person to put it on the flash drive.
  const saveChangeByDownload = async () => {
    const dl = await browser.expectDownload(newDir());
    await page.click('rk-done');
    await page.click('rk-continue');
    const file = await dl.done;
    await page.waitFor("!!document.getElementById('copy-done')", 60000);
    return file;
  };
  // What the printer gets: the page's text under print styles.
  const printedText = async () => {
    await page.send('Emulation.setEmulatedMedia', { media: 'print' });
    const s = await page.eval('document.body.innerText');
    await page.send('Emulation.setEmulatedMedia', { media: '' });
    return s;
  };
  const noticeText = () => page.eval("(document.getElementById('notice') || {}).innerText || ''");
  // Step 6f: the print page, and the paper as the printer gets it. paperText() opens the page (from the
  // main screen) unless it is open, makes the choices, presses Print (the print box itself is stood in
  // for: window.print only counts), and returns the sheet's text under print styles; the sheet stays
  // in the page until afterprint (endPrint).
  const openPrintPage = async () => { await page.click('print-all'); await page.waitFor("!!document.getElementById('print-go')"); };
  const paperText = async ({ all = false, untick = [] } = {}) => {
    if (!(await page.eval("!!document.getElementById('print-go')"))) await openPrintPage();
    if (all) {
      await page.click('print-with');
      if (!(await page.eval("document.getElementById('print-understand').checked"))) await page.click('print-understand');
    }
    for (const k of untick) await page.click('pp-' + k);
    await page.eval("window.__prints = 0; window.print = () => { window.__prints++; };");
    await page.click('print-go');
    await page.waitFor("!!document.getElementById('print-sheet')");
    assert.equal(await page.eval('window.__prints'), 1, 'the print box was asked for once');
    return printedText();
  };
  const endPrint = () => page.eval("window.dispatchEvent(new Event('afterprint'))");
  const hideTab = async () => {
    await page.eval("Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange'));");
    await page.waitFor("!!document.getElementById('unlock-pw')");
    await page.eval('delete document.visibilityState');
  };
  // A stand-in for the "choose a file" box and the file on the drive (headless has none). The test
  // can hold a write open (window.__writeHold) to make a save take as long as it likes.
  const driveText = () => page.eval('window.__drive');
  const installDrive = (fileText, mode = 'ok') => page.eval(`window.__drive = ${J(fileText)}; window.__mode = ${J(mode)}; window.__writes = 0; window.__writing = false; window.__writeHold = null;
    window.showSaveFilePicker = async () => {
      if (window.__mode === 'cancel') throw new DOMException('The user aborted a request.', 'AbortError');
      return { name: 'Open Just In Case.html',
        getFile: async () => new File([window.__drive], 'Open Just In Case.html'),
        createWritable: async () => {
          if (window.__mode === 'fail') throw new DOMException('The flash drive was removed (made-up failure).', 'NotReadableError');
          let buf = '';
          return { write: async (c) => { window.__writing = true; if (window.__writeHold) await window.__writeHold; buf += typeof c === 'string' ? c : await new Blob([c]).text(); },
            close: async () => { window.__drive = buf; window.__writes++; window.__writing = false; } };
        } };
    };`);
  const holdWrites = () => page.eval('window.__writeHold = new Promise((r) => { window.__writeRelease = r; }); window.__writing = false;');
  const releaseWrites = () => page.eval('window.__writeRelease(); window.__writeHold = null;');
  // Ask for a lock the way the page sees a hidden tab, without waiting for any screen.
  const askHidden = () => page.eval("Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); delete document.visibilityState;");
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const warns = "(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })()";
  // A real mouse click at the middle of an element (respects inert and disabled, unlike el.click()).
  const mouseClick = async (id) => {
    const r = await page.eval('(() => { const e = document.getElementById(' + J(id) + '); if (!e) return null; e.scrollIntoView({ block: "center" }); const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()');
    if (!r) return false;
    for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 });
    return true;
  };
  // What a file on the "drive" opens with, checked in Node with the same core code.
  const vaultOf = (s) => { const m = s.match(/id="jic-vault">([^<]*)</); return m ? m[1] : s; };
  const opens = async (fileText, secret) => {
    try { await core.openVault(vaultOf(fileText), secret); return 'opened'; } catch (e) { return e.code || String(e); }
  };
  // What a saved notebook holds, read in Node with the same code (step 6e): a version 1 notebook whole
  // (decodePayload); a version 2 one with both parts opened and merged, as the page does once the
  // sealed entries are shown ({ data, files } either way).
  const readWhole = async (vault, secret) => {
    const o = await core.openVault(vault, secret);
    if (!o.outer) return core.decodePayload(o.payload);
    const data = nbMod.normalizeData(o.outer.data);
    const inner = await core.openInner(o.session, secret);
    const m = nbMod.mergeSealed(data, new Map(), o.outer.has, inner);
    return { data: m.data, files: [...m.files].map(([id, bytes]) => ({ id, bytes })) };
  };

  // A folder standing in for the flash drive, with a space in its name like real ones.
  const driveA = join(tmp, 'FLASH DRIVE A');
  const driveB = join(tmp, 'FLASH DRIVE B');
  mkdirSync(driveA); mkdirSync(driveB);
  copyFileSync(DIST_HTML, join(driveA, 'Open Just In Case.html'));
  copyFileSync(DIST_HTML, join(driveB, 'Open Just In Case.html'));
  const urlA = pathToFileURL(join(driveA, 'Open Just In Case.html')).href;
  const urlB = pathToFileURL(join(driveB, 'Open Just In Case.html')).href;
  let recoveryKey = null;

  try {
    await sub('the page loads from a file:// path and crypto.subtle is available there', async () => {
      await page.goto(urlA + '#route=download');
      const env = await page.eval("({ protocol: location.protocol, secureContext: isSecureContext, subtle: !!(window.crypto && crypto.subtle), showSaveFilePicker: typeof showSaveFilePicker, showOpenFilePicker: typeof showOpenFilePicker })");
      results.observations.environment = env;
      assert.equal(env.protocol, 'file:');
      assert.equal(env.subtle, true);
      await page.waitFor("!!document.getElementById('start-new')");
      assert.equal(await page.eval("document.getElementById('route').dataset.route"), 'download');
      log('environment on file:// ' + J(env));
      await shoot('1-first-run-start');
    });

    await sub('PBKDF2 at 600,000 and 2,000,000 iterations: time in this Chromium', async () => {
      for (const n of [600000, 2000000]) {
        const ms = await page.eval(`(async () => {
          const out = [];
          for (let i = 0; i < 3; i++) {
            const k = await crypto.subtle.importKey('raw', new TextEncoder().encode('purple elephant tuesday morning'), 'PBKDF2', false, ['deriveBits']);
            const t0 = performance.now();
            await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: crypto.getRandomValues(new Uint8Array(16)), iterations: ${n} }, k, 256);
            out.push(Math.round(performance.now() - t0));
          }
          return out;
        })()`);
        results.timings['pbkdf2_' + n + '_ms'] = ms;
        log('PBKDF2-SHA-256 ' + n + ' iterations in Chromium: ' + ms.join(', ') + ' ms');
      }
    });

    await sub('first run: choose a password, see the recovery key, reach People', async () => {
      await page.click('start-new');
      await page.waitFor("!!document.getElementById('pw1')");
      // The example shown on screen is itself refused, with a kind plain sentence.
      assert.match(await page.eval("document.getElementById('pw-hint').textContent"), /correct horse battery staple/);
      await page.type('pw1', EXAMPLE_PW);
      await page.type('pw2', EXAMPLE_PW, true);
      const refused = await page.waitFor("document.getElementById('create-error').textContent");
      assert.match(refused, /example/i);
      assert.equal(await page.eval("!!document.getElementById('rk')"), false, 'no notebook was made');
      await shoot('2b-password-refused');
      await page.eval("document.getElementById('pw1').value = ''; document.getElementById('pw2').value = ''");
      await page.type('pw1', 'Just In Case 1');
      assert.match(await page.eval("document.getElementById('pw-hint').textContent"), /easy to guess/i);
      await page.eval("document.getElementById('pw1').value = ''");
      await page.type('pw1', PW);
      await page.type('pw2', PW);
      // Step 6d: never "Strong." for length alone; four different words is "Good: four or more different words."
      assert.equal(await page.eval("document.getElementById('pw-hint').textContent"), 'Good: four or more different words.');
      assert.equal(await page.eval("document.getElementById('create-error').textContent"), '', 'the old refusal is gone once a new password is typed');
      await shoot('2-first-run-password');
      await page.key('Enter', 13); // submit from the keyboard
      await page.waitFor("!!document.getElementById('rk')", 60000);
      const groups = await page.eval("[...document.querySelectorAll('.rk-group')].map(e => e.textContent)");
      assert.equal(groups.length, 7);
      recoveryKey = groups.join(' ');
      assert.match(await text(), /Keep this page with the will and POA papers/);
      assert.ok(await page.eval("!!document.getElementById('rk-print')"));
      assert.equal(await page.eval("document.getElementById('rk-continue').disabled"), true);
      await shoot('3-recovery-key');
      await page.click('rk-done');
      await page.click('rk-continue');
      await skipWalk();
    });

    await sub('People: add, edit and delete made-up contacts', async () => {
      await showPart('people');
      const add = async (name, role, phone) => {
        await page.click('add-person');
        await page.type('p-name', name);
        await page.type('p-role', role);
        await page.type('p-phone', phone);
        await page.click('p-done');
        await page.waitFor('document.getElementById("people-list") && document.getElementById("people-list").innerText.includes(' + J(name) + ')');
      };
      await add('Ada Example', 'Daughter (made up)', '555-0100');
      await add('Dr. Sam Sample', 'Doctor (made up)', '555-0101');
      await add('Delete Me Example', 'Nobody (made up)', '555-0199');
      const ids = await page.eval("[...document.querySelectorAll('[id^=edit-]')].map(e => e.id.slice(5))");
      assert.equal(ids.length, 3);
      await page.click('edit-' + ids[1]);
      await page.eval("document.getElementById('p-phone').value = ''");
      await page.type('p-phone', '555-0102');
      await page.click('p-done');
      await page.click('del-' + ids[2]);
      await page.click('confirm-del-' + ids[2]);
      const body = await text();
      assert.match(body, /555-0102/);
      assert.doesNotMatch(body, /Delete Me Example/);
      assert.match(await page.eval("document.getElementById('save-state').textContent"), /not saved yet/);
      await shoot('4-people');
    });

    await sub('download route: Save, replace the file, reopen, unlock: the contact survived', async () => {
      const saved = await saveByDownload();
      assert.equal(saved.name, 'Open Just In Case.html');
      assert.match(await page.eval("document.getElementById('notice').innerText"), /Downloads folder[\s\S]*in place of the old one/);
      copyFileSync(saved.path, join(driveA, 'Open Just In Case.html')); // what the person does by hand
      await page.goto(urlA + '#route=download');
      await page.waitFor("!!document.getElementById('unlock-pw')");
      await shoot('5-unlock');
      await page.type('unlock-pw', 'wrong horse battery staple', true);
      const err = await page.waitFor("document.getElementById('unlock-error').textContent", 60000);
      results.observations.wrongPasswordMessage = err;
      assert.equal(err, 'That did not unlock the notebook. Please check what you typed and try again.');
      const ms = await unlockPw(PW);
      results.timings.unlock_ui_ms = Math.round(ms);
      log('unlock (type password, press Enter, the notebook shown): ' + Math.round(ms) + ' ms');
      const body = await peopleText();
      assert.match(body, /Ada Example/);
      assert.match(body, /555-0102/);
      assert.doesNotMatch(body, /Delete Me Example/);
    });

    await sub('keyboard only: Tab reaches every control on the main screen, Enter works a button', async () => {
      const tabAll = async (n) => {
        await fromTop();
        const seen = [];
        for (let i = 0; i < n; i++) {
          await page.key('Tab', 9);
          seen.push(await page.eval("document.activeElement ? (document.activeElement.id || document.activeElement.tagName) : ''"));
        }
        return seen;
      };
      await showPart('attachments');
      const docs = await tabAll(60);
      assert.ok(docs.includes('attach'), 'attach not reachable by Tab: ' + docs.join(','));
      assert.ok(!docs.includes('attach-file'), 'the hidden file box is not a Tab stop');
      await showPart('people');
      const seen = await tabAll(80);
      for (const id of ['skip', 'save', 'lock', 'backup', 'print-all', 'change-pw', 'go-checklist', 'go-steps', 'go-start', 'go-people', 'go-wishes', 'search', 'add-person', 'prev-part', 'next-part']) {
        assert.ok(seen.includes(id), id + ' not reachable by Tab: ' + seen.join(','));
      }
      assert.equal(seen[0], 'skip', 'the skip link is the first Tab stop');
      assert.ok(seen.some((s) => s.startsWith('edit-')) && seen.some((s) => s.startsWith('del-')));
      // Enter on the focused "Add a person" opens the form with the cursor in Name
      await page.eval("document.getElementById('add-person').focus()");
      await page.key('Enter', 13);
      await page.waitFor("document.activeElement && document.activeElement.id === 'p-name'");
      await page.key('Escape', 27);
      await page.click('p-cancel');
      results.observations.tabOrder = seen.slice(0, 14);
    });

    await sub('Lock clears the page; the recovery key unlocks; a typo in it is caught at once', async () => {
      await page.click('lock');
      await page.waitFor("!!document.getElementById('unlock-pw')");
      assert.doesNotMatch(await text(), /Ada Example/);
      await page.click('toggle-key');
      await page.waitFor("!!document.getElementById('unlock-key')");
      const flat = recoveryKey.replace(/ /g, '');
      const typo = flat.slice(0, 5) + (flat[5] === 'X' ? 'Y' : 'X') + flat.slice(6);
      const t0 = performance.now();
      await page.type('unlock-key', typo, true);
      const msg = await page.waitFor("document.getElementById('unlock-error').textContent");
      results.timings.recovery_typo_reported_ms = Math.round(performance.now() - t0);
      assert.match(msg, /typing mistake/);
      await page.eval("document.getElementById('unlock-key').value = ''");
      await page.type('unlock-key', recoveryKey.toLowerCase(), true);
      await page.waitFor(MAIN_UP, 60000);
      assert.match(await peopleText(), /Ada Example/);
      assert.match(await text(), /unlocked this with the recovery key/);
    });

    await sub('Change password (after unlocking with the recovery key), download route: new key page, saved at once, put on the drive; then only the new password and the new key open the saved file', async () => {
      const oldKey = recoveryKey;
      const driveFile = join(driveA, 'Open Just In Case.html');
      await clickChangePw(PW); // unlocked with the recovery key; the inner lock takes the password as well
      await page.type('new-pw1', 'password1');
      await page.type('new-pw2', 'password1', true);
      assert.match(await page.waitFor("document.getElementById('change-error').textContent"), /12 characters|easy to guess/);
      await page.eval("document.getElementById('new-pw1').value = ''; document.getElementById('new-pw2').value = ''");
      await page.type('new-pw1', PW2);
      await page.type('new-pw2', PW2, true);
      await page.waitFor("!!document.getElementById('rk')", 60000);
      const body = await text();
      assert.match(body, /Your new recovery key/);
      assert.match(body, /This replaces any earlier recovery key page once the notebook has been saved with the new password\./);
      assert.match(body, /This is the NEW recovery key/);
      assert.match(body, /old password and the old recovery key still work until the notebook is saved/);
      assert.match(body, /Keep this page with the will and POA papers/);
      assert.doesNotMatch(body, /destroy/i, 'nothing tells anyone to destroy anything before the save');
      const printed = await printedText();
      assert.match(printed, /This replaces any earlier recovery key page once the notebook has been saved with the new password\./);
      assert.match(printed, /Made on: \d{4}-\d\d-\d\d/);
      assert.doesNotMatch(printed, /destroy/i, 'the printed sheet never says destroy');
      assert.doesNotMatch(printed, /This is the NEW recovery key/, 'screen notes are not printed');
      assert.ok(await page.eval("!!document.getElementById('rk-print')"));
      assert.equal(await page.eval("document.getElementById('rk-continue').disabled"), true);
      const newKey = await keyGroups();
      assert.notEqual(newKey, oldKey);
      assert.ok(printed.includes(newKey.split(' ')[0]), 'the key is on the printed sheet');
      await shoot('6-change-password-new-key');
      await page.send('Emulation.setEmulatedMedia', { media: 'print' });
      await page.screenshot(join(screens, '6p-change-password-printed-sheet-1280x800.png'), 1280, 800);
      await page.send('Emulation.setEmulatedMedia', { media: '' });
      const before = readFileSync(driveFile, 'utf8');
      const dl = await saveChangeByDownload();
      assert.match(await text(), /Put the new copy on the flash drive/);
      assert.doesNotMatch(await text(), /password is changed and saved/i, 'not done until the copy is on the drive');
      assert.equal(await page.eval("document.getElementById('copy-confirm').disabled"), true);
      await shoot('6c-change-password-copy-to-drive');
      // The file just downloaded opens only with the new password and the new key.
      const got = readFileSync(dl.path, 'utf8');
      assert.equal(await opens(got, { password: PW }), 'unlock');
      assert.equal(await opens(got, { recoveryKey: oldKey }), 'unlock');
      assert.equal(await opens(got, { password: PW2 }), 'opened');
      assert.equal(await opens(got, { recoveryKey: newKey }), 'opened');
      assert.equal(await opens(before, { password: PW }), 'opened', 'the drive file is unchanged until copied');
      copyFileSync(dl.path, driveFile); // what the person does by hand
      await page.click('copy-done');
      await page.click('copy-confirm');
      await page.waitFor(MAIN_UP);
      const done = await noticeText();
      assert.match(done, /The password is changed and saved\. The old recovery key page no longer works: destroy it now and keep the new one with the will and POA papers\./);
      assert.match(done, /Older backup copies still open with the old password and old key: replace each with a fresh backup\./);
      assert.doesNotMatch(await page.eval("document.getElementById('save-state').textContent"), /not saved yet/);
      await shoot('6d-change-password-done');
      await page.goto(urlA + '#route=download');
      await unlockPw(PW);
      assert.equal(await page.eval("document.getElementById('unlock-error').textContent"), UNLOCK_MSG);
      await unlockPw(PW2);
      assert.match(await peopleText(), /Ada Example/);
      await page.click('lock');
      await page.waitFor("!!document.getElementById('toggle-key')");
      await page.click('toggle-key');
      await page.type('unlock-key', oldKey, true);
      assert.equal(await page.waitFor("document.getElementById('unlock-error').textContent", 60000), UNLOCK_MSG, 'the old recovery key is refused');
      await page.type('unlock-key', newKey, true);
      await page.waitFor(MAIN_UP, 60000);
      recoveryKey = newKey;
    });

    await sub('Change password, cancelled on the new recovery key page: nothing changes', async () => {
      await clickChangePw(PW2);
      await page.type('new-pw1', 'orange kettle winter harbour');
      await page.type('new-pw2', 'orange kettle winter harbour', true);
      await page.waitFor("!!document.getElementById('rk-cancel')", 60000);
      await page.click('rk-cancel');
      await page.waitFor(MAIN_UP);
      assert.match(await noticeText(), /cancelled[\s\S]*old password and the old recovery key still work[\s\S]*new recovery key opens nothing[\s\S]*If you printed the new key page, destroy it\./);
      await page.click('lock');
      await unlockPw(PW2);
      assert.ok(await page.eval(MAIN_UP), 'the password in use is still the old one');
    });

    await sub('locks when the page is hidden, and keeps unsaved changes locked until unlocked', async () => {
      await showPart('people');
      await page.click('add-person');
      await page.type('p-name', 'Ben Example');
      await page.click('p-done');
      await page.waitFor("document.body.innerText.includes('Ben Example')");
      // Headless tabs stay "visible", so the hidden state is simulated for the page's own listener.
      await page.eval("Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange'));");
      await page.waitFor("!!document.getElementById('unlock-pw')");
      await page.eval('delete document.visibilityState');
      const body = await text();
      assert.doesNotMatch(body, /Ben Example|Ada Example/);
      assert.match(body, /page was hidden/);
      assert.match(body, /not saved yet are kept, locked/);
      await shoot('7-pending-copy-locked');
      await unlockPw(PW2);
      assert.match(await peopleText(), /Ben Example/);
      assert.match(await text(), /not saved yet are back/);
      assert.match(await page.eval("document.getElementById('save-state').textContent"), /not saved yet/);
    });

    await sub('locks itself after the idle time (shortened to 2 seconds for the test)', async () => {
      await page.goto(urlA + '#route=download&idle=2');
      await unlockPw(PW2);
      await page.waitFor(MAIN_UP);
      await page.waitFor("!!document.getElementById('lock-reason')", 8000);
      assert.match(await text(), /nothing was touched/);
      assert.doesNotMatch(await text(), /Ada Example/);
    });

    for (const mb of [2, 20]) {
      await sub('attachment of ' + mb + ' MB (made-up random bytes): attach, save, reopen, unlock, open again', async () => {
        const src = join(tmp, 'example-attachment-' + mb + 'MB.bin');
        const bytes = randomBytes(mb * 1024 * 1024);
        writeFileSync(src, bytes);
        await page.goto(urlA + '#route=download');
        await unlockPw(PW2);
        await showSensitive();
        await showPart('attachments');
        // keep one attachment at a time so each size is measured alone
        while (await page.eval("!!document.querySelector('#doc-list [id^=del-]')")) {
          const id = (await page.eval("document.querySelector('#doc-list [id^=del-]').id")).slice(4);
          await page.click('del-' + id); await page.click('confirm-del-' + id);
        }
        const tA = performance.now();
        await page.setFiles('#attach-file', [src]);
        await page.waitFor("document.getElementById('doc-list') && document.getElementById('doc-list').innerText.includes('example-attachment-" + mb + "MB.bin')", 60000);
        const attachMs = performance.now() - tA;
        const saved = await saveByDownload();
        const fileSize = statSync(saved.path).size;
        copyFileSync(saved.path, join(driveA, 'Open Just In Case.html'));
        const tL = performance.now();
        await page.goto(urlA + '#route=download');
        await page.waitFor("!!document.getElementById('unlock-pw')");
        const loadMs = performance.now() - tL;
        const unlockMs = await unlockPw(PW2);
        assert.match(await partText('attachments'), new RegExp(mb + '\\.0 MB'));
        const tI = performance.now();
        await showSensitive(); // the copy's bytes are in the inner part
        const innerMs = performance.now() - tI;
        const docId = await page.eval("document.querySelector('.doc').dataset.id");
        const dl = await browser.expectDownload(newDir());
        await page.click('open-' + docId);
        const back = await dl.done;
        assert.equal(sha(readFileSync(back.path)), sha(bytes), 'the file opened again is the same bytes');
        const r = { attachMs: Math.round(attachMs), saveSealMs: Math.round(saved.sealMs), saveDownloadDoneMs: Math.round(saved.totalMs), htmlFileMB: +(fileSize / 1048576).toFixed(1), openPageMs: Math.round(loadMs), unlockMs: Math.round(unlockMs), innerUnlockMs: Math.round(innerMs) };
        results.timings['attachment_' + mb + 'MB'] = r;
        log(mb + ' MB attachment: ' + J(r));
      });
    }

    await sub('finding 1: a locked copy of unsaved changes is never dropped for the saved file', async () => {
      const nb = await freshNotebook('PENDING');
      await page.goto(nb.url + '#route=download');
      await unlockPw(PW);
      // (a) edit, lock, a wrong password, then the right one: the edit comes back
      await addPerson('Fay Example');
      await page.click('lock');
      await unlockPw('purple elephant tuesday evening');
      assert.equal(await page.eval(MAIN_UP), false);
      assert.match(await page.eval("document.getElementById('unlock-error').textContent"), new RegExp(UNLOCK_MSG.replace(/\./g, '\\.')));
      await unlockPw(PW);
      assert.ok(await page.eval(MAIN_UP));
      assert.match(await peopleText(), /Fay Example/);
      // (b) with unsaved changes no password change is offered; a wrong try keeps the locked copy,
      // whose help says the password OR the recovery key opens it; the recovery key does.
      await addPerson('Gus Example');
      assert.equal(await page.eval("document.getElementById('change-pw').textContent"), 'Change password: press Save first');
      await page.click('lock');
      await unlockPw('purple elephant tuesday evening');
      assert.equal(await page.eval(MAIN_UP), false, 'a wrong password must not open the saved file instead of the unsaved copy');
      const err = await page.eval("document.getElementById('unlock-error').textContent");
      assert.ok(err.startsWith(UNLOCK_MSG), err);
      assert.match(await text(), /changes that are not saved yet are still here/i);
      assert.match(await page.eval("document.getElementById('pending-help').textContent"), /The password or the recovery key that was in use when the page locked opens them\./);
      await shoot('8-pending-copy-wrong-password');
      await page.click('toggle-key');
      await page.waitFor("!!document.getElementById('unlock-key')");
      await page.type('unlock-key', nb.key, true);
      await page.waitFor(MAIN_UP, 60000);
      assert.match(await noticeText(), /choose a new password with "Change password", after pressing Save\./);
      assert.match(await peopleText(), /Fay Example/);
      assert.match(await peopleText(), /Gus Example/);
      assert.match(await noticeText(), /choose a new password with "Change password", after pressing Save\./);
      assert.equal(await page.eval("document.getElementById('change-pw').textContent"), 'Change password: press Save first', 'the same after a recovery-key unlock');
      // (c) the way out, confirmed separately: discard the unsaved changes and open the saved notebook
      await addPerson('Hal Example');
      await page.click('lock');
      await unlockPw('not the password at all');
      await page.click('discard-pending');
      assert.ok(await page.eval("!!document.getElementById('discard-confirm')"), 'a second, separate confirmation');
      assert.match(await text(), /cannot be undone/i);
      assert.doesNotMatch(await text(), /Hal Example/, 'still locked while asking');
      await page.click('discard-confirm');
      await unlockPw(PW); // the saved file still has the first password
      assert.ok(await page.eval(MAIN_UP));
      const body = await peopleText();
      assert.match(body, /Eve Example/);
      assert.doesNotMatch(body, /Fay Example|Gus Example|Hal Example/);
    });

    await sub('finding 5: the recovery-key box is emptied after a failed try, and idle time empties the unlock and first-run forms', async () => {
      const nb = await freshNotebook('CLEAR');
      await page.goto(nb.url + '#route=download&idle=2');
      await page.waitFor("!!document.getElementById('toggle-key')");
      await page.click('toggle-key');
      const flat = nb.key.replace(/ /g, '');
      await page.type('unlock-key', flat.slice(0, 5) + (flat[5] === 'X' ? 'Y' : 'X') + flat.slice(6), true);
      await page.waitFor("document.getElementById('unlock-error').textContent");
      assert.equal(await page.eval("document.getElementById('unlock-key').value"), '', 'cleared after a typo');
      const otherKey = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'trial-600k.json'), 'utf8')).recoveryKey; // a valid key of another (made-up) notebook
      await page.eval("document.getElementById('unlock-error').textContent = ''");
      await page.type('unlock-key', otherKey, true);
      assert.equal(await page.waitFor("document.getElementById('unlock-error').textContent", 60000), UNLOCK_MSG);
      assert.equal(await page.eval("document.getElementById('unlock-key').value"), '', 'cleared after a wrong key');
      await page.type('unlock-key', flat.slice(0, 12));
      await new Promise((r) => setTimeout(r, 3500));
      assert.equal(await page.eval("document.getElementById('unlock-key').value"), '', 'idle empties the key box');
      await page.click('toggle-key');
      await page.type('unlock-pw', 'half typed pass');
      await new Promise((r) => setTimeout(r, 3500));
      assert.equal(await page.eval("document.getElementById('unlock-pw').value"), '', 'idle empties the password box');
      const drive = join(tmp, 'DRIVE FIRSTRUN IDLE');
      mkdirSync(drive);
      copyFileSync(DIST_HTML, join(drive, 'Open Just In Case.html'));
      await page.goto(pathToFileURL(join(drive, 'Open Just In Case.html')).href + '#route=download&idle=2');
      await page.click('start-new');
      await page.type('pw1', PW);
      await page.type('pw2', PW);
      await new Promise((r) => setTimeout(r, 3500));
      assert.deepEqual(await page.eval("[document.getElementById('pw1').value, document.getElementById('pw2').value]"), ['', ''], 'idle empties the first-run boxes');
    });

    await sub('finding 7: a newline after the notebook in the page block is "damaged"; saves write none', async () => {
      const nb = await freshNotebook('NEWLINE');
      const html = readFileSync(nb.file, 'utf8');
      const m = html.match(/id="jic-vault">([^<]*)</);
      assert.ok(m && m[1].startsWith('{') && m[1].endsWith('}'), 'the saved page holds the notebook with nothing around it');
      writeFileSync(nb.file, html.replace(m[1] + '<', m[1] + '\n<'));
      await page.goto(nb.url + '#route=download');
      await unlockPw(PW);
      assert.equal(await page.eval(MAIN_UP), false);
      assert.equal(await page.eval("document.getElementById('unlock-error').textContent"), DAMAGED_MSG);
    });

    await sub('r2 item 1: Change password is offered only when everything is saved; a second change cannot be started before the first is saved', async () => {
      const nb = await freshNotebook('SAVEFIRST');
      await page.goto(nb.url + '#route=download');
      await unlockPw(PW);
      assert.equal(await page.eval("document.getElementById('change-pw').textContent"), 'Change password', 'offered when saved');
      // A change taken to its new key page and on: it is not done until saved, so the page is never
      // back on the main screen with a changed password and unsaved changes.
      await toNewKeyPage(PW2);
      assert.equal(await page.eval("!!document.getElementById('change-pw')"), false, 'no way to start another change from the key page');
      await page.click('rk-done');
      await page.click('rk-continue');
      await page.waitFor("!!document.getElementById('copy-done')", 60000);
      // The confirm screen the page really reaches: no control that starts another change.
      assert.equal(await page.eval("!!document.getElementById('change-pw') || !!document.getElementById('new-pw1') || !!document.getElementById('change-do')"), false, 'no second change control on the confirm screen');
      await page.click('copy-not-done');
      await page.waitFor(MAIN_UP);
      const notDone = await noticeText();
      assert.match(notDone, /not put on the flash drive[\s\S]*old password and the old recovery key still work/);
      assert.match(notDone, /The new copy already in your Downloads folder opens with the NEW password and the NEW recovery key\. Delete it now, before you destroy the printed new key page\./);
      assert.doesNotMatch(notDone, /opens nothing/, 'the new key opens the file in Downloads, so it must not be called useless');
      await shoot('9-change-password-not-saved');
      // Unsaved changes: the button says to press Save first and opens no form.
      await addPerson('Kit Example');
      assert.equal(await page.eval("document.getElementById('change-pw').textContent"), 'Change password: press Save first');
      await page.click('change-pw');
      assert.equal(await page.eval("!!document.getElementById('new-pw1')"), false);
      assert.match(await noticeText(), /Press Save first\. The password can be changed only when everything is saved\./);
      await shoot('10-change-password-save-first');
      const saved = await saveByDownload();
      copyFileSync(saved.path, nb.file);
      assert.equal(await page.eval("document.getElementById('change-pw').textContent"), 'Change password', 'offered again once saved');
      assert.equal(await opens(readFileSync(saved.path, 'utf8'), { password: PW }), 'opened', 'the password was not changed');
    });

    await sub('r2 item 2: the printed new-key sheet says nothing about destroying before the save', async () => {
      const nb = await freshNotebook('PRINT');
      await page.goto(nb.url + '#route=download');
      await unlockPw(PW);
      await toNewKeyPage(PW2);
      const printed = await printedText();
      assert.doesNotMatch(printed, /destroy|no longer works/i);
      assert.match(printed, /This replaces any earlier recovery key page once the notebook has been saved with the new password\./);
      await page.click('rk-cancel');
      await page.waitFor(MAIN_UP);
    });

    await sub('r2 item 3, download route: locking while the new key page is up, or before the copy is confirmed, changes nothing and says so', async () => {
      const nb = await freshNotebook('LOCKCHANGE');
      await page.goto(nb.url + '#route=download');
      await unlockPw(PW);
      const before = readFileSync(nb.file, 'utf8');
      // (a) the key page is up when the page locks
      const k1 = await toNewKeyPage(PW2);
      await hideTab();
      assert.equal(await page.eval("!!document.getElementById('change-note')"), false);
      await unlockPw(PW);
      assert.ok(await page.eval(MAIN_UP), 'the old password still opens it');
      assert.match(await noticeText(), /The page locked before the new password was saved\. Nothing was changed: the old password and the old recovery key still work, and the new recovery key opens nothing\. If you printed the new key page, destroy it\./);
      await shoot('9b-change-password-locked-before-save');
      assert.equal(readFileSync(nb.file, 'utf8'), before);
      assert.equal(await opens(before, { password: PW }), 'opened');
      assert.equal(await opens(before, { recoveryKey: nb.key }), 'opened');
      assert.equal(await opens(before, { recoveryKey: k1 }), 'unlock', 'the new key opens nothing');
      // (b) the new copy was downloaded but not yet confirmed as on the drive when the page locks
      const k2 = await toNewKeyPage(PW2);
      const dl = await saveChangeByDownload();
      await hideTab();
      const unsure = await page.eval("document.getElementById('change-note').textContent");
      assert.match(unsure, /If you did not put it there, the flash drive still opens with the old password and the old recovery key\. The new copy in your Downloads folder opens with the NEW password and the NEW recovery key: delete it, and only then destroy the printed new key page\./);
      assert.match(unsure, /If you did put it there, the flash drive now opens only with the new password and the new recovery key/);
      assert.doesNotMatch(unsure, /opens nothing/);
      await unlockPw(PW); // not copied: the page still holds the old notebook
      assert.ok(await page.eval(MAIN_UP));
      assert.match(await noticeText(), /If you did not put it there, the flash drive still opens with the old password/);
      const got = readFileSync(dl.path, 'utf8');
      assert.equal(await opens(got, { password: PW2 }), 'opened');
      assert.equal(await opens(got, { recoveryKey: k2 }), 'opened');
      assert.equal(await opens(got, { password: PW }), 'unlock');
      assert.equal(await opens(readFileSync(nb.file, 'utf8'), { password: PW }), 'opened', 'the drive file was not touched');
      assert.equal(await opens(readFileSync(nb.file, 'utf8'), { recoveryKey: k2 }), 'unlock');
    });

    await sub('r2 item 3, direct route (picker replaced by a stand-in file, as headless has none): cancelled, failed, saved, and locked during the save', async () => {
      const nb = await freshNotebook('DIRECT');
      await page.goto(nb.url);
      await unlockPw(PW);
      assert.equal(await page.eval("document.getElementById('route').dataset.route"), 'direct');
      await installDrive(readFileSync(nb.file, 'utf8'), 'cancel');
      const original = await driveText();
      for (const mode of ['cancel', 'fail']) {
        await page.eval('window.__mode = ' + J(mode));
        const k = await toNewKeyPage(PW2);
        await page.click('rk-done');
        await page.click('rk-continue');
        await page.waitFor(MAIN_UP, 60000);
        assert.match(await noticeText(), mode === 'cancel' ? /Saving was cancelled/ : /Saving did not work/);
        assert.match(await noticeText(), /Nothing was changed: the old password and the old recovery key still work, and the new recovery key opens nothing\. If you printed the new key page, destroy it\./);
        assert.equal(await page.eval('window.__writes'), 0);
        assert.equal(await driveText(), original);
        assert.equal(await opens(original, { password: PW }), 'opened', mode + ': the old password still opens the file on the drive');
        assert.equal(await opens(original, { recoveryKey: nb.key }), 'opened', mode + ': the old key too');
        assert.equal(await opens(original, { recoveryKey: k }), 'unlock', mode + ': the new key opens nothing');
        assert.equal(await page.eval("document.getElementById('change-pw').textContent"), 'Change password');
      }
      // saved
      await page.eval("window.__mode = 'ok'");
      const k3 = await toNewKeyPage(PW2);
      await page.click('rk-done');
      await page.click('rk-continue');
      await page.waitFor(MAIN_UP, 60000);
      assert.match(await noticeText(), /The password is changed and saved\./);
      assert.match(await page.eval("document.getElementById('save-state').textContent"), /^Saved to "Open Just In Case\.html"/);
      const saved = await driveText();
      assert.equal(await page.eval('window.__writes'), 1);
      assert.equal(await opens(saved, { password: PW }), 'unlock', 'the old password is refused on the saved file');
      assert.equal(await opens(saved, { recoveryKey: nb.key }), 'unlock', 'the old key is refused');
      assert.equal(await opens(saved, { password: PW2 }), 'opened');
      assert.equal(await opens(saved, { recoveryKey: k3 }), 'opened');
      await page.click('lock');
      await unlockPw(PW);
      assert.equal(await page.eval("document.getElementById('unlock-error').textContent"), UNLOCK_MSG);
      await unlockPw(PW2);
      assert.ok(await page.eval(MAIN_UP));
      // A double press of "Save the notebook now" saves once.
      const PW3 = 'orange kettle winter harbour';
      const k4 = await toNewKeyPage(PW3);
      await page.click('rk-done');
      await page.eval("{ const b = document.getElementById('rk-continue'); b.click(); b.click(); }");
      await page.waitFor(MAIN_UP, 60000);
      assert.equal(await page.eval('window.__writes'), 2, 'one write for the double press');
      assert.match(await noticeText(), /The password is changed and saved\./);
      const saved2 = await driveText();
      assert.equal(await opens(saved2, { recoveryKey: k4 }), 'opened');
      assert.equal(await opens(saved2, { recoveryKey: k3 }), 'unlock');
      assert.equal(await opens(saved2, { password: PW2 }), 'unlock');
    });

    await sub('r2 MINOR 8: while lock() is sealing, leaving the page warns; if sealing fails, the page stays unlocked with the changes', async () => {
      const nb = await freshNotebook('SEALING');
      await page.goto(nb.url + '#route=download');
      await unlockPw(PW);
      await addPerson('Ivy Example');
      await page.eval("window.__realEncrypt = crypto.subtle.encrypt.bind(crypto.subtle); window.__hold = new Promise((r) => { window.__release = r; }); crypto.subtle.encrypt = async (...a) => { await window.__hold; return window.__realEncrypt(...a); };");
      await page.click('lock');
      assert.doesNotMatch(await text(), /Ivy Example/, 'the screen is cleared at once');
      assert.equal(await page.eval(warns), true, 'closing while sealing must warn');
      await page.eval('window.__release(); delete crypto.subtle.encrypt;');
      await page.waitFor("!!document.getElementById('unlock-pw')");
      await unlockPw(PW);
      assert.match(await peopleText(), /Ivy Example/);
      // A seal that throws: nothing is lost, the page stays unlocked, on the part it was on.
      await page.eval("crypto.subtle.encrypt = async () => { throw new Error('made-up failure'); };");
      await page.click('lock');
      await page.waitFor(MAIN_UP, 10000);
      await page.eval('delete crypto.subtle.encrypt;');
      assert.ok(await page.eval("!!document.getElementById('people-section')"), 'back on People, where it was');
      assert.match(await text(), /Ivy Example/);
      assert.match(await noticeText(), /could not lock your unsaved changes away/);
      assert.match(await page.eval("document.getElementById('save-state').textContent"), /not saved yet/);
      assert.equal(await page.eval(warns), true);
      await page.click('lock');
      await page.waitFor("!!document.getElementById('unlock-pw')");
      await unlockPw(PW);
      assert.match(await peopleText(), /Ivy Example/);
    });

    // ---- Review of the simplified design (f4cd593): a lock asked for while the page waits on something.
    const screenNow = () => page.eval("document.getElementById('unlock-pw') || document.getElementById('unlock-key') ? 'lock screen' : document.getElementById('parts-menu') ? 'unlocked, notice: ' + ((document.getElementById('notice') || {}).innerText || '') : 'other: ' + document.body.innerText.slice(0, 80)");
    const holds = async (fileText, password, name) => new TextDecoder().decode((await core.openVault(vaultOf(fileText), { password })).payload).includes(name);
    for (const order of ['old password submitted before the write lands', 'unlock finished before the write lands']) {
      await sub('r3 BLOCKER: a lock asked for during the direct password-change save (' + order + ') waits for the save; then only the new credentials open the drive, also after an edit and Save', async () => {
        const nb = await freshNotebook('RACE');
        await page.goto(nb.url);
        await unlockPw(PW);
        await installDrive(readFileSync(nb.file, 'utf8'));
        const k = await toNewKeyPage(PW2);
        await holdWrites();
        await page.click('rk-done');
        await page.click('rk-continue');
        await page.waitFor('window.__writing === true', 60000);
        await askHidden();
        await sleep(200);
        const formDuringSave = await page.eval("!!document.getElementById('unlock-pw')");
        const warnsDuringSave = await page.eval(warns);
        // Someone tries the old password, the only one that opens the notebook in memory before the write.
        const tried = await page.eval('(() => { const el = document.getElementById("unlock-pw"); if (!el) return "no unlock form"; el.value = ' + J(PW) + '; el.form.requestSubmit(); return "old password submitted"; })()');
        if (order.startsWith('unlock finished')) await sleep(1500); // time for an unlock (about 0.35 s) to finish
        await releaseWrites();
        await page.waitFor('window.__writes >= 1', 60000);
        // The lock comes when the save has settled: wait for it, however long this machine takes (a fixed
        // wait here failed under load, QAQC entry 39).
        await page.waitFor("!!document.getElementById('unlock-pw') && !!document.getElementById('change-note')", 60000);
        assert.equal(await screenNow(), 'lock screen', 'the lock arrives after the save has settled');
        assert.equal(formDuringSave, false, 'no unlock form while the save is in flight');
        assert.equal(tried, 'no unlock form');
        assert.equal(warnsDuringSave, true, 'leaving the page warns while the save is in flight');
        assert.match(await page.eval("document.getElementById('change-note').textContent"), /The password was changed and saved before the page locked\. Unlock with the new password or the new recovery key\./);
        if (order.startsWith('old password')) await shoot('11-locked-after-password-saved');
        const d1 = await driveText();
        assert.equal(await opens(d1, { password: PW2 }), 'opened');
        assert.equal(await opens(d1, { recoveryKey: k }), 'opened');
        assert.equal(await opens(d1, { password: PW }), 'unlock');
        assert.equal(await opens(d1, { recoveryKey: nb.key }), 'unlock');
        await unlockPw(PW);
        assert.equal(await page.eval("document.getElementById('unlock-error').textContent"), UNLOCK_MSG, 'the old password is refused');
        await unlockPw(PW2);
        assert.ok(await page.eval(MAIN_UP));
        assert.match(await noticeText(), /The password is changed and saved\./);
        await addPerson('Lou Example');
        await page.click('save');
        await page.waitFor("/^Saved to/.test(document.getElementById('save-state').textContent)", 60000);
        const d2 = await driveText();
        assert.ok(await holds(d2, PW2, 'Lou Example'), 'the edit was saved under the new password');
        assert.equal(await opens(d2, { recoveryKey: k }), 'opened');
        assert.equal(await opens(d2, { password: PW }), 'unlock', 'the next Save keeps the new keys');
        assert.equal(await opens(d2, { recoveryKey: nb.key }), 'unlock');
        await page.click('lock');
        await page.waitFor("!!document.getElementById('unlock-pw')");
        assert.equal(await page.eval("!!document.getElementById('change-note')"), false, 'the change note does not outlive a later Save');
      });
    }

    await sub('r3: the ordinary direct Save holds a lock until it has settled; a double press saves once; nothing can be edited meanwhile', async () => {
      const nb = await freshNotebook('SAVEHOLD');
      await page.goto(nb.url);
      await unlockPw(PW);
      await installDrive(readFileSync(nb.file, 'utf8'));
      await addPerson('Max Example');
      await holdWrites();
      await page.eval("{ const b = document.getElementById('save'); b.click(); b.click(); }");
      await page.waitFor('window.__writing === true', 60000);
      assert.equal(await page.eval(warns), true, 'leaving warns during the save');
      await mouseClick('add-person');
      assert.equal(await page.eval("!!document.getElementById('p-name')"), false, 'no edit can start during the save');
      await askHidden();
      await sleep(200);
      assert.match(await screenNow(), /^unlocked/, 'the lock waits for the save');
      await releaseWrites();
      await page.waitFor("!!document.getElementById('unlock-pw')", 60000);
      assert.equal(await page.eval('window.__writes'), 1, 'one write for the double press');
      assert.equal(await page.eval("!!document.getElementById('pending-note')"), false, 'nothing unsaved was left');
      assert.ok(await holds(await driveText(), PW, 'Max Example'));
      await unlockPw(PW);
      assert.match(await peopleText(), /Max Example/);
      assert.doesNotMatch(await page.eval("document.getElementById('save-state').textContent"), /not saved yet/);
    });

    await sub('r3: a lock asked for while an unlock is running takes effect when the unlock ends; a second submit is ignored', async () => {
      const nb = await freshNotebook('UNLOCKHOLD');
      await page.goto(nb.url + '#route=download');
      await page.waitFor("!!document.getElementById('unlock-pw')");
      const before = page.exceptions.length;
      await page.eval('(() => { const el = document.getElementById("unlock-pw"); el.value = ' + J(PW) + '; el.form.requestSubmit(); el.form.requestSubmit(); })()');
      await askHidden();
      // The unlock (scrypt, a second or more, longer on a busy machine) ends, and then the lock takes
      // effect: wait for the lock's own words, never for a fixed time.
      await page.waitFor("/page was hidden/.test((document.getElementById('lock-reason') || {}).textContent || '')", 60000);
      assert.equal(await screenNow(), 'lock screen', 'it does not stay unlocked while hidden');
      assert.match(await page.eval("document.getElementById('lock-reason').textContent"), /page was hidden/);
      assert.equal(page.exceptions.length, before);
      await unlockPw(PW);
      assert.match(await peopleText(), /Eve Example/);
    });

    await sub('r3: a lock asked for while a new notebook is being made takes effect after; the unprinted key comes back on unlocking', async () => {
      const drive = join(tmp, 'DRIVE CREATEHOLD');
      mkdirSync(drive);
      copyFileSync(DIST_HTML, join(drive, 'Open Just In Case.html'));
      await page.goto(pathToFileURL(join(drive, 'Open Just In Case.html')).href + '#route=download');
      await page.click('start-new');
      await page.type('pw1', PW);
      await page.type('pw2', PW, true);
      await askHidden();
      await page.waitFor("!!document.getElementById('unlock-pw')", 60000); // the making ends, then the lock: no fixed wait
      assert.equal(await screenNow(), 'lock screen', 'the recovery key is not left on screen while hidden');
      assert.equal(await page.eval("!!document.getElementById('rk')"), false);
      await page.type('unlock-pw', PW, true); // this unlock brings back the key page, not People
      await page.waitFor("!!document.getElementById('rk')", 60000);
      await page.click('rk-done');
      await page.click('rk-continue');
      await skipWalk();
    });

    await sub('r3: a lock asked for while a document is being read in, or a backup made, or new keys made, takes effect after, with nothing lost and no script error', async () => {
      const nb = await freshNotebook('OTHERHOLDS');
      await page.goto(nb.url + '#route=download');
      await unlockPw(PW);
      await showSensitive();
      await showPart('attachments');
      const before = page.exceptions.length;
      // attach: reading the file is held open
      const src = join(tmp, 'example-held.bin');
      writeFileSync(src, randomBytes(1000));
      await page.eval('window.__abOrig = Blob.prototype.arrayBuffer; window.__abHold = new Promise((r) => { window.__abRelease = r; }); Blob.prototype.arrayBuffer = async function () { await window.__abHold; return window.__abOrig.call(this); };');
      await page.setFiles('#attach-file', [src]);
      await sleep(200);
      await askHidden();
      await sleep(200);
      assert.match(await screenNow(), /^unlocked/, 'the lock waits for the document');
      await page.eval('window.__abRelease(); Blob.prototype.arrayBuffer = window.__abOrig;');
      await page.waitFor("!!document.getElementById('unlock-pw')", 10000);
      await unlockPw(PW);
      assert.match(await partText('attachments'), /example-held\.bin/, 'the document is in the locked copy');
      const saved = await saveByDownload();
      copyFileSync(saved.path, nb.file);
      // backup: its sealing is held open
      await page.eval("window.__realEncrypt = crypto.subtle.encrypt.bind(crypto.subtle); window.__hold = new Promise((r) => { window.__release = r; }); crypto.subtle.encrypt = async (...a) => { await window.__hold; return window.__realEncrypt(...a); };");
      const dl = await browser.expectDownload(newDir());
      await page.eval("{ const b = document.getElementById('backup'); b.click(); b.click(); }");
      await askHidden();
      await sleep(200);
      assert.match(await screenNow(), /^unlocked/, 'the lock waits for the backup');
      await page.eval('window.__release(); delete crypto.subtle.encrypt;');
      const back = await dl.done;
      await page.waitFor("!!document.getElementById('unlock-pw')", 10000);
      assert.equal(await opens(readFileSync(back.path, 'utf8'), { password: PW }), 'opened');
      // new keys for a password change: the lock comes once the key page is up, and drops the change
      await unlockPw(PW);
      await clickChangePw();
      await page.type('new-pw1', PW2);
      await page.type('new-pw2', PW2, true);
      await askHidden();
      await page.waitFor("!!document.getElementById('unlock-pw')", 10000);
      await unlockPw(PW);
      assert.match(await noticeText(), /The page locked before the new password was saved\./);
      assert.equal(page.exceptions.length, before, 'no script error: ' + J(page.exceptions.slice(before)));
    });

    // ---- Step 3 and step 5: the full notebook (builds/BUILD_PLAN.md, step 3 items 1 to 5 and step 5 items 1 to 6).
    // Made-up sample data only.
    const setValue = (id, v) => page.eval('(() => { const e = document.getElementById(' + J(id) + '); e.value = ' + J(v) + '; e.dispatchEvent(new Event("input", { bubbles: true })); })()');
    const focused = () => page.eval("document.activeElement ? document.activeElement.id : ''");
    const cardIds = (key) => page.eval('[...document.querySelectorAll(' + J('#' + (key === 'attachments' ? 'doc' : key) + '-list > li[data-id]') + ')].map(e => e.dataset.id)');
    const cardText = async (id) => (await page.eval('(document.querySelector(' + J('li[data-id="' + id + '"]') + ') || {}).innerText || ""')).replace(/\n+/g, '\n');
    // Fill a card form (text boxes typed, choice boxes set) and press its Done button.
    const fillCard = async (prefix, values) => {
      for (const [k, v] of Object.entries(values)) {
        const tag = await page.eval('document.getElementById(' + J(prefix + '-' + k) + ').tagName');
        if (tag === 'SELECT') await page.eval('document.getElementById(' + J(prefix + '-' + k) + ').value = ' + J(v));
        else { await page.eval('document.getElementById(' + J(prefix + '-' + k) + ').value = ""'); await page.type(prefix + '-' + k, v); }
      }
      await page.click(prefix + '-done');
    };
    const addCard = async (addId, prefix, values) => {
      await showPart(nbMod.CARD_SECTIONS.find((x) => x.addId === addId).key);
      await page.click(addId);
      await page.waitFor('!!document.getElementById(' + J(prefix + '-done') + ')');
      await fillCard(prefix, values);
      await page.waitFor('!document.getElementById(' + J(prefix + '-done') + ')');
    };
    const writeText = async (key, value) => {
      await showPart(key);
      await page.click('write-' + key);
      await page.waitFor('document.activeElement && document.activeElement.id === ' + J(key + '-input'));
      await page.eval('document.getElementById(' + J(key + '-input') + ').value = ""');
      await page.type(key + '-input', value);
      await page.click(key + '-done');
      await page.waitFor('!document.getElementById(' + J(key + '-input') + ')');
    };
    const docId = (docName) => page.eval('[...document.querySelectorAll(".doc")].find(e => e.querySelector("h3").textContent === ' + J(docName) + ').dataset.id');
    const sayWhere = async (docName, where) => {
      const id = await docId(docName);
      await page.click('edit-' + id);
      await page.waitFor("document.activeElement && document.activeElement.id === 'doc-name'");
      await fillCard('doc', { where });
      await page.waitFor("!document.getElementById('doc-done')");
      assert.equal(await focused(), 'edit-' + id, 'focus goes back to the document\'s Edit button');
      return id;
    };
    const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    const PDF_BYTES = Buffer.from('%PDF-1.4 made-up example, not a real document');
    const SECTION_TITLES = ['Start here', 'About me', 'People', 'Money', 'Debts and regular bills', 'Insurance', 'Income and benefits', 'Home and property',
      'Utilities and services', 'Online accounts and devices', 'Documents', 'Pets', 'Wishes'];
    const DATA_KEYS = ['start', 'about', 'people', 'money', 'debts', 'insurance', 'income', 'property', 'utilities', 'online', 'attachments', 'pets', 'wishes', 'none', 'steps'];
    const menuTitles = () => page.eval("[...document.querySelectorAll('#parts-menu .menu-label')].map(e => e.textContent)");
    // The search results: the parts they are in, and the words marked in them.
    const resultTitles = () => page.eval("[...document.querySelectorAll('#results h3 .result-part-title')].map(e => e.textContent)");
    const marks = () => page.eval("[...document.querySelectorAll('#results mark')].map(e => e.textContent)");
    const MADE_UP_SSN = '000-12-3456';
    const MADE_UP_PASSWORD = 'made-up-pass-7731';
    const savedData = async (file, pw) => readWhole(vaultOf(readFileSync(file, 'utf8')), { password: pw });
    let sampleNb = null;

    await sub('step 3 item 1: layout B and the trial box are gone: no separate file, no trial setting, nothing read on the start screen; #mode=separate does nothing', async () => {
      await page.goto(urlB + '#mode=separate&route=download');
      await page.waitFor("!!document.getElementById('start-new')");
      const body = await text();
      assert.doesNotMatch(body, /justincase|trial|separate file|drag/i);
      assert.equal(await page.eval("document.querySelectorAll('input[type=file], input[type=radio], input[type=checkbox], fieldset, #drop, #open-existing, #open-file, #mode-separate, #force-download, #trial-setting').length"), 0, 'no way to open a separate file and no trial setting');
      // Step 6b added "I already have a notebook" (a page file is picked on its own screen; see the step 6b tests).
      assert.deepEqual(await page.eval("[...document.querySelectorAll('button')].map(b => b.id)"), ['start-new', 'start-bring'], 'the start screen has two buttons and reads no file itself');
      assert.equal(await page.eval("document.getElementById('route').dataset.route"), 'download');
      const nb = await freshNotebook('ITEM1');
      await page.goto(nb.url + '#mode=separate&route=download');
      await page.waitFor("!!document.getElementById('unlock-pw')");
      assert.doesNotMatch(await text(), /justincase|trial|different notebook file/i, 'unlock screen');
      await unlockPw(PW);
      assert.doesNotMatch(await text(), /justincase|trial/i, 'main screen');
      assert.equal(await page.eval("document.querySelectorAll('#trial-setting, fieldset').length"), 0);
      const saved = await saveByDownload();
      assert.equal(saved.name, 'Open Just In Case.html', 'it saves the page file, with the notebook inside');
      assert.equal(await opens(readFileSync(saved.path, 'utf8'), { password: PW }), 'opened');
    });

    await sub('step 5 item 1: every part is there, and each dropdown offers exactly the categories of docs/executor-checklist.md', async () => {
      const nb = await freshNotebook('DROPDOWNS');
      await page.goto(nb.url + '#route=download');
      await unlockPw(PW);
      await showSensitive(); // every field has its box
      assert.deepEqual(await menuTitles(), ['Checklist', 'First steps', ...SECTION_TITLES, 'Keeping it safe'], 'the menu lists every part, and then (step 6f) the words-only page under Help');
      for (const sec of nbMod.CARD_SECTIONS) {
        await showPart(sec.key);
        await page.click(sec.addId);
        await page.waitFor('!!document.getElementById(' + J(sec.prefix + '-done') + ')');
        assert.equal(await focused(), sec.prefix + '-' + sec.fields[0].name, sec.key + ': the cursor starts in the entry\'s name');
        const opts = await page.eval('(() => { const s = document.getElementById(' + J(sec.prefix + '-category') + '); return s ? [...s.options].map(o => o.textContent) : null; })()');
        assert.deepEqual(opts, sec.categories ? ['(choose one)', ...sec.categories] : null, sec.key + ': dropdown');
        const labels = await page.eval('[...document.querySelectorAll(' + J('.' + sec.key + '-form label') + ')].map(l => l.textContent)');
        assert.deepEqual(labels, (sec.categories ? [sec.categoryLabel] : []).concat(sec.fields.map((f) => f.label)), sec.key + ': field labels');
        if (sec.key === 'money') { await page.eval("document.getElementById('m-category').value = 'Checking account'"); await page.type('m-institution', 'Example Bank'); await shootAt('17-card-form', 'money-h'); }
        // Each hint of a kind shows under the dropdown when that kind is chosen, and is tied to it.
        for (const [kind, hint] of Object.entries(sec.categoryHints || {})) {
          await page.eval('(() => { const s = document.getElementById(' + J(sec.prefix + '-category') + '); s.value = ' + J(kind) + '; s.dispatchEvent(new Event("change")); })()');
          assert.equal(await page.eval('document.getElementById(' + J(sec.prefix + '-category-hint') + ').textContent'), hint);
          assert.match(await page.eval('document.getElementById(' + J(sec.prefix + '-category') + ').getAttribute("aria-describedby")'), new RegExp(sec.prefix + '-category-hint'));
        }
        await page.click(sec.prefix + '-cancel');
        assert.equal(await focused(), sec.addId);
      }
    });

    await sub('step 3 item 2 and step 5 items 1 and 6: every part works: text written; cards with a kind added, edited and deleted with a confirm; passwords hidden; documents with and without a copy; all of it survives Save and reopening', async () => {
      const nb = await freshNotebook('SECTIONS');
      await page.goto(nb.url + '#route=download');
      await unlockPw(PW);
      await showSensitive();
      for (const key of ['start', 'wishes']) { await showPart(key); assert.equal(await page.eval('document.getElementById(' + J(key + '-text') + ').textContent'), 'Nothing written yet.'); }
      assert.match(await allText(), /No accounts added yet\.[\s\S]*No online accounts or devices added yet\.[\s\S]*No documents added yet\.[\s\S]*No pets added yet\./);
      // Start here
      await writeText('start', 'Call Ada Example first.\nThe car insurance renews in March.');
      assert.equal(await focused(), 'write-start');
      assert.match(await page.eval("document.getElementById('start-text').innerText"), /Call Ada Example first\.\nThe car insurance renews in March\./);
      assert.equal(await page.eval("document.getElementById('write-start').textContent"), 'Change what is written');
      // People
      await addCard('add-person', 'p', { category: 'Child', name: 'Ada Example', role: 'Daughter (made up)', phone: '555-0100', email: 'ada@example.invalid' });
      // Money: an entry needs its name; the error is read out and tied to the field
      await showPart('money');
      await page.click('add-money');
      await page.waitFor("document.activeElement && document.activeElement.id === 'm-institution'");
      await page.type('m-account', '7890');
      await page.click('m-done');
      assert.equal(await page.eval("document.getElementById('m-error').textContent"), 'Please fill in "Institution".');
      assert.equal(await focused(), 'm-institution');
      assert.equal(await page.eval("document.getElementById('m-error').getAttribute('role')"), 'alert');
      assert.equal(await page.eval("document.getElementById('m-institution').getAttribute('aria-invalid')"), 'true');
      assert.match(await page.eval("document.getElementById('m-institution').getAttribute('aria-describedby')"), /\bm-error\b/);
      await page.click('m-cancel');
      assert.equal(await focused(), 'add-money');
      assert.deepEqual(await cardIds('money'), [], 'nothing was added');
      await addCard('add-money', 'm', { category: 'Checking account', institution: 'Example Bank', account: '7890', holders: 'Ada Example (made up)', access: 'Online and at the branch' });
      await addCard('add-money', 'm', { category: 'Savings account', institution: 'Delete Me Savings' });
      let money = await cardIds('money');
      assert.equal(money.length, 2);
      assert.equal(await focused(), 'edit-' + money[1]);
      assert.match(await cardText(money[0]), /Example Bank\nKind: Checking account\nAccount: 7890\nWho else is on it, or the beneficiary: Ada Example \(made up\)\nHow it is reached: Online and at the branch/);
      await page.click('edit-' + money[0]);
      await page.waitFor("document.activeElement && document.activeElement.id === 'm-institution'");
      assert.equal(await page.eval("document.getElementById('m-category').value"), 'Checking account', 'the form starts with what is saved');
      await fillCard('m', { account: '7891' });
      assert.equal(await focused(), 'edit-' + money[0]);
      assert.match(await cardText(money[0]), /Account: 7891/);
      await page.click('del-' + money[1]);
      assert.equal(await focused(), 'confirm-del-' + money[1]);
      assert.equal(await page.eval('document.getElementById(' + J('confirm-del-' + money[1]) + ').textContent'), 'Yes, delete Delete Me Savings');
      await page.click('keep-' + money[1]);
      assert.equal(await focused(), 'del-' + money[1]);
      assert.equal((await cardIds('money')).length, 2, 'Keep keeps it');
      await page.click('del-' + money[1]);
      await page.click('confirm-del-' + money[1]);
      assert.equal(await focused(), 'add-money');
      money = await cardIds('money');
      assert.equal(money.length, 1);
      // The name is gone from the notebook; the only place it is still said is the announcement to a
      // screen reader, which lands a moment after the delete (so this must not depend on timing).
      assert.doesNotMatch(await page.eval("document.getElementById('content').innerText"), /Delete Me Savings/);
      await page.waitFor("document.getElementById('announce').textContent === 'Delete Me Savings is deleted.'");
      // Debts, Insurance, Income, Home and property, Utilities, Pets
      await addCard('add-debts', 'db', { category: 'Mortgage', payee: 'Example Home Loans', account: 'LN-0001', due: '$900 on the 1st', from: 'Example Bank' });
      await addCard('add-insurance', 'in', { category: 'Auto', company: 'Sample Insurance Co', policy: 'POL-0000-EX', notes: 'Car insurance, renews in March, paid from Example Bank.' });
      await addCard('add-income', 'ic', { category: 'Social Security', source: 'Example Agency', arrives: 'Example Bank' });
      await addCard('add-property', 'hp', { category: 'Main home', what: 'The house at 1 Example Street', access: 'Spare keys with Ada Example next door.' });
      await addCard('add-property', 'hp', { category: 'Other', what: 'Delete Me Item' });
      let home = await cardIds('property');
      assert.equal(home.length, 2);
      await page.click('edit-' + home[0]);
      await fillCard('hp', { notes: 'The blue key is for the shed.' });
      await page.click('del-' + home[1]);
      await page.click('confirm-del-' + home[1]);
      home = await cardIds('property');
      assert.equal(home.length, 1);
      assert.match(await cardText(home[0]), /The house at 1 Example Street\nKind: Main home\nKeys or access: Spare keys with Ada Example next door\.\nNotes: The blue key is for the shed\./);
      await addCard('add-utilities', 'u', { category: 'Electricity', company: 'Example Power', keep: 'Keep until the house is sold.' });
      await addCard('add-pets', 'pet', { name: 'Example Cat', kind: 'Cat', who: 'Ada Example' });
      // Online accounts and devices: the password is hidden on screen until Show is pressed
      await addCard('add-online', 'o', { category: 'Email', site: 'Example Mail', user: 'ada.example', password: MADE_UP_PASSWORD, second: 'A code is sent to the phone.', action: 'Close after a year.' });
      await addCard('add-online', 'o', { site: 'Delete Me Shop', user: 'nobody' });
      const online = await cardIds('online');
      assert.equal(online.length, 2);
      assert.doesNotMatch(await text(), new RegExp(MADE_UP_PASSWORD), 'the password is not on screen');
      assert.match(await cardText(online[0]), /Password: •+/);
      await page.click('reveal-' + online[0]);
      assert.match(await cardText(online[0]), new RegExp('Password: ' + MADE_UP_PASSWORD));
      await page.click('reveal-' + online[0]);
      assert.doesNotMatch(await text(), new RegExp(MADE_UP_PASSWORD));
      // Review finding (gk-review 5d7d1ae, MAJOR): Edit keeps the password masked until Show;
      // (MINOR): a password is saved exactly as typed, spaces included.
      await page.click('edit-' + online[0]);
      await page.waitFor('!!document.getElementById("o-password")');
      assert.equal(await page.eval('document.getElementById("o-password").type'), 'password', 'masked in the edit form');
      await page.click('o-password-show');
      assert.equal(await page.eval('document.getElementById("o-password").type'), 'text', 'Show reveals it');
      await page.click('o-password-show');
      assert.equal(await page.eval('document.getElementById("o-password").type'), 'password', 'Hide masks it again');
      await fillCard('o', { password: ' ' + MADE_UP_PASSWORD + ' ' });
      await page.waitFor('!document.getElementById("o-done")');
      await page.click('reveal-' + online[0]);
      assert.equal(await page.eval('document.getElementById(' + J('secret-' + online[0]) + ').textContent'), ' ' + MADE_UP_PASSWORD + ' ', 'spaces kept');
      await page.click('edit-' + online[0]);
      await fillCard('o', { password: MADE_UP_PASSWORD });
      await page.waitFor('!document.getElementById("o-done")');
      await page.click('edit-' + online[1]);
      await fillCard('o', { site: 'Example Shop' });
      await page.click('del-' + online[1]);
      assert.equal(await page.eval('document.getElementById(' + J('confirm-del-' + online[1]) + ').textContent'), 'Yes, delete Example Shop');
      await page.click('confirm-del-' + online[1]);
      assert.deepEqual(await cardIds('online'), [online[0]]);
      // Documents: a picture and a PDF (made-up bytes) attached; one more written down without a copy, then given one
      await showPart('attachments');
      const photo = join(tmp, 'example-photo.png');
      writeFileSync(photo, PNG_1PX);
      const pdf = join(tmp, 'example-will.pdf');
      writeFileSync(pdf, PDF_BYTES);
      await page.setFiles('#attach-file', [photo]);
      await page.waitFor("document.getElementById('doc-list') && document.getElementById('doc-list').innerText.includes('example-photo.png')", 30000);
      await page.setFiles('#attach-file', [pdf]);
      await page.waitFor("document.getElementById('doc-list').innerText.includes('example-will.pdf')", 30000);
      assert.match(await text(), /Where the original is kept: not written down yet\./);
      const photoId = await sayWhere('example-photo.png', 'The photo album on the top shelf.');
      const pdfId = await sayWhere('example-will.pdf', 'With the lawyer, Sam Sample.');
      await page.click('edit-' + pdfId);
      await fillCard('doc', { category: 'Will' });
      assert.match(await cardText(pdfId), /example-will\.pdf\nKind: Will\nWhere the original is kept: With the lawyer, Sam Sample\.\nCopy attached: 45 bytes, added \d{4}-\d\d-\d\d/);
      await addCard('add-doc', 'doc', { category: 'Birth certificate', name: 'Birth certificate (made up)', where: 'The grey box in the hall cupboard.' });
      const certId = await docId('Birth certificate (made up)');
      assert.match(await cardText(certId), /No copy attached\./);
      assert.equal(await page.eval('!!document.getElementById(' + J('open-' + certId) + ')'), false);
      // The page opens the file box (no real one is opened here: a chooser left open in headless Chromium can hold up later pickers).
      await page.eval("document.getElementById('attach-file').click = () => { window.__fileBoxOpened = true; }");
      await page.click('attach-to-' + certId);
      assert.equal(await page.eval('window.__fileBoxOpened'), true);
      await page.setFiles('#attach-file', [pdf]);
      await page.waitFor('!!document.getElementById(' + J('open-' + certId) + ')', 30000);
      assert.match(await cardText(certId), /Copy attached: 45 bytes/);
      assert.equal((await cardIds('attachments')).length, 3, 'the copy went to the document, not a new one');
      // Wishes
      await writeText('wishes', 'A quiet funeral. Play the example song.');
      await showPart('money');
      await shoot('12-sections');
      await shootAt('12b-sections-cards', 'money-h');
      // Save, put it on the drive, reopen, unlock: everything is still there
      const saved = await saveByDownload();
      copyFileSync(saved.path, nb.file);
      await page.goto(nb.url + '#route=download');
      await unlockPw(PW);
      await showSensitive();
      const body = await allText();
      for (const s of ['Call Ada Example first.', 'Eve Example', 'Ada Example', 'Example Bank', 'Account: 7891', 'Example Home Loans', 'Sample Insurance Co', 'Example Agency',
        'The house at 1 Example Street', 'The blue key is for the shed.', 'Example Power', 'Example Mail', 'ada.example', 'Close after a year.', 'Example Cat',
        'example-photo.png', 'The photo album on the top shelf.', 'example-will.pdf', 'With the lawyer, Sam Sample.', 'Birth certificate (made up)', 'A quiet funeral.']) {
        assert.ok(body.includes(s), 'after reopening: ' + s);
      }
      for (const s of ['Delete Me Savings', 'Delete Me Shop', 'Example Shop', 'Delete Me Item']) assert.ok(!body.includes(s), 'deleted: ' + s);
      // What is inside the saved file (checked in Node with the same core code): the new parts, file format version 2 (step 6e; version 1 before).
      assert.equal(core.readVault(vaultOf(readFileSync(nb.file, 'utf8'))).header.version, 2);
      const { data, files } = await savedData(nb.file, PW);
      // Made new from step 6c on, and the walkthrough skipped: its two keys follow the step-6 keys.
      assert.deepEqual(Object.keys(data), [...DATA_KEYS, 'walkthrough', 'walkthroughNone']);
      assert.deepEqual([data.walkthrough, data.walkthroughNone], [{ state: 'skipped', answers: {} }, []]);
      assert.equal(data.online[0].password, MADE_UP_PASSWORD);
      assert.equal(data.money[0].category, 'Checking account');
      assert.equal(data.debts[0].category, 'Mortgage');
      assert.deepEqual(data.attachments.map((a) => [a.name, a.category, a.where]), [['example-photo.png', '', 'The photo album on the top shelf.'], ['example-will.pdf', 'Will', 'With the lawyer, Sam Sample.'],
        ['Birth certificate (made up)', 'Birth certificate', 'The grey box in the hall cupboard.']]);
      assert.equal(sha(files.find((f) => f.id === photoId).bytes), sha(PNG_1PX));
      assert.equal(sha(files.find((f) => f.id === certId).bytes), sha(PDF_BYTES));
      assert.deepEqual(nbMod.normalizeData(data), data, 'what the page saves is already in the new shape');
      sampleNb = nb;
    });

    await sub('step 6 item 1: About me is one record: filled in by one form; its Social Security number is masked in the form until Show, hidden on screen until Show, saved exactly as typed and never searched; one checklist row', async () => {
      assert.ok(sampleNb, 'needs the notebook made above');
      await page.goto(sampleNb.url + '#route=download');
      await unlockPw(PW);
      await showSensitive();
      await showPart('about');
      assert.equal(await page.eval("document.getElementById('about-record').textContent"), 'Nothing written yet.');
      assert.equal(await page.eval("document.querySelector('#go-about .menu-state').textContent"), 'Not done yet');
      assert.equal(await page.eval("document.querySelectorAll('#about-section .cards, #about-section [id^=add-]').length"), 0, 'one record, not a list');
      await page.click('edit-about');
      await page.waitFor("document.activeElement && document.activeElement.id === 'ab-name'");
      assert.deepEqual(await page.eval("[...document.querySelectorAll('.about-form label')].map(l => l.textContent)"), nbMod.ABOUT.fields.map((f) => f.label));
      const values = { name: 'Grace Example', othernames: 'Grace Sample (maiden name, made up)', born: '1 January 1950', birthplace: 'Sampletown',
        ssn: ' ' + MADE_UP_SSN, marital: 'Widowed; spouse Hal Example (made up)', father: 'Ivan Example', mother: 'Joan Example, born Joan Sample',
        military: 'Example Navy, 1970 to 1974, honourable discharge', citizenship: 'United States (made up)', employer: 'Example Works (retired)', notes: 'All made up.' };
      for (const [k, v] of Object.entries(values)) await setValue('ab-' + k, v);
      assert.equal(await page.eval("document.getElementById('ab-ssn').type"), 'password', 'masked in the form');
      assert.equal(await page.eval("document.getElementById('ab-ssn').getAttribute('autocomplete')"), 'off');
      await shootAt('21-about-me-form', 'about-h');
      await page.click('ab-ssn-show');
      assert.equal(await page.eval("document.getElementById('ab-ssn').type"), 'text', 'Show reveals it');
      assert.equal(await page.eval("document.getElementById('ab-ssn-show').getAttribute('aria-label')"), 'Hide the Social Security number');
      await page.click('ab-ssn-show');
      assert.equal(await page.eval("document.getElementById('ab-ssn').type"), 'password', 'Hide masks it again');
      await page.click('ab-done');
      await page.waitFor("!document.getElementById('ab-done')");
      assert.equal(await focused(), 'edit-about');
      const screen = await text();
      assert.ok(!screen.includes(MADE_UP_SSN), 'the Social Security number is not on screen');
      assert.match(await page.eval("document.getElementById('about-record').innerText"), /Full legal name: Grace Example[\s\S]*Social Security number: •+[\s\S]*Military service: Example Navy/);
      assert.equal(await page.eval("document.getElementById('reveal-about-ssn').getAttribute('aria-label')"), 'Show the Social Security number');
      await page.click('reveal-about-ssn');
      assert.equal(await page.eval("document.getElementById('secret-about-ssn').textContent"), ' ' + MADE_UP_SSN, 'shown exactly, the space kept');
      await page.click('reveal-about-ssn');
      assert.ok(!(await text()).includes(MADE_UP_SSN));
      assert.equal(await page.eval("document.querySelector('#go-about .menu-state').textContent"), 'Filled in');
      // Never searched; the other fields are.
      await setValue('search', MADE_UP_SSN);
      assert.deepEqual(await resultTitles(), []);
      await setValue('search', '3456');
      assert.deepEqual(await resultTitles(), []);
      await setValue('search', 'sampletown');
      assert.deepEqual(await resultTitles(), ['About me']);
      await page.click('search-clear');
      // One checklist row, with nothing to mark "none".
      await page.click('go-checklist');
      assert.equal(await page.eval("document.querySelector('[data-row=\"about\"]').className"), 'check-row state-filled');
      const saved = await saveByDownload();
      copyFileSync(saved.path, sampleNb.file);
      const { data } = await savedData(sampleNb.file, PW);
      assert.deepEqual(data.about, values, 'saved as typed (the secret not trimmed)');
      await page.click('go-about');
      await page.click('edit-about');
      assert.equal(await page.eval("document.getElementById('ab-ssn').value"), ' ' + MADE_UP_SSN, 'the form opens with the saved number');
      assert.equal(await page.eval("document.getElementById('app').outerHTML.includes(" + J(MADE_UP_SSN) + ")"), false, 'never in the page markup, even in the form');
      await setValue('ab-name', '');
      for (const f of nbMod.ABOUT.fields) await setValue('ab-' + f.name, '');
      await page.click('ab-done');
      await page.click('go-checklist');
      assert.equal(await page.eval("document.querySelector('[data-row=\"about\"]').className"), 'check-row state-todo');
      assert.equal(await page.eval("document.querySelectorAll('[data-row=\"about\"] .none-row').length"), 0, 'About me cannot be marked "none"');
      assert.ok(await page.eval("!!document.querySelector('[data-row=\"about\"] .add-row')"));
      await page.click('lock'); // not saved: the record above stays in the file
      await unlockPw(PW);
    });

    await sub('step 3 item 3 and step 6 item 3: the search box looks in every part, kinds and documents included, capital or small letters alike, never a secret; the results are grouped by part and each takes you to its part with the focus on the entry; an empty search goes back to the part you were on', async () => {
      assert.ok(sampleNb, 'needs the notebook made above');
      await page.goto(sampleNb.url + '#route=download');
      await unlockPw(PW);
      await showSensitive();
      await showPart('money');
      assert.equal(await page.eval("document.getElementById('search-clear').hidden"), true);
      // A word in four parts (one in its notes), typed in capitals
      await page.type('search', 'EXAMPLE BANK');
      assert.equal(await focused(), 'search', 'the cursor stays in the search box');
      assert.deepEqual(await resultTitles(), ['Money', 'Debts and regular bills', 'Insurance', 'Income and benefits'], 'grouped by part, in the order of the parts');
      assert.deepEqual(await page.eval("[...document.querySelectorAll('#results h3')].map(e => e.textContent)"), ['Money (1 found)', 'Debts and regular bills (1 found)', 'Insurance (1 found)', 'Income and benefits (1 found)']);
      assert.deepEqual(await marks(), ['Example Bank', 'Example Bank', 'Example Bank', 'Example Bank'], 'the word is marked as written');
      assert.equal(await page.eval("document.getElementById('search-status').textContent"), 'Found in 4 places, in 4 parts. Choose one to go to it.');
      assert.equal(await page.eval("document.getElementById('search-clear').hidden"), false);
      assert.equal(await page.eval("!!document.getElementById('money-section')"), false, 'the results take the place of the part');
      assert.equal(await page.eval("document.querySelectorAll('#parts-menu [aria-current]').length"), 0, 'no part is current while the results show');
      assert.equal(await page.eval('document.title'), 'Search results - Just In Case');
      await shoot('22-search-results');
      // A kind
      await setValue('search', 'mortgage');
      assert.deepEqual(await resultTitles(), ['Debts and regular bills']);
      // A word in a document's "where the original is kept" only
      await setValue('search', 'lawyer');
      assert.deepEqual(await resultTitles(), ['Documents']);
      assert.deepEqual(await page.eval("[...document.querySelectorAll('#results h4')].map(e => e.textContent)"), ['example-will.pdf']);
      // A document's name
      await setValue('search', 'Example-Photo');
      assert.deepEqual(await resultTitles(), ['Documents']);
      assert.deepEqual(await marks(), ['example-photo']);
      // A word in a free text and in a card
      await setValue('search', 'march');
      assert.deepEqual(await resultTitles(), ['Start here', 'Insurance']);
      assert.deepEqual(await marks(), ['March', 'March']);
      await setValue('search', 'ada');
      assert.deepEqual(await resultTitles(), ['Start here', 'People', 'Money', 'Home and property', 'Online accounts and devices', 'Pets']);
      await setValue('search', 'funeral');
      assert.deepEqual(await resultTitles(), ['Wishes']);
      // Secrets are never searched; nothing found says so plainly
      await setValue('search', MADE_UP_PASSWORD);
      assert.deepEqual(await resultTitles(), []);
      assert.match(await page.eval("document.getElementById('search-status').textContent"), /^Nothing in the notebook matches "made-up-pass-7731"\. Try another word, or clear the search to go back\.$/);
      await setValue('search', MADE_UP_SSN);
      assert.deepEqual(await resultTitles(), []);
      // Empty goes back to the part you were on, with nothing marked
      await setValue('search', '   ');
      assert.ok(await page.eval("!!document.getElementById('money-section')"), 'back on Money');
      assert.equal(await page.eval("!!document.getElementById('results')"), false);
      assert.equal(await page.eval("document.getElementById('go-money').getAttribute('aria-current')"), 'page');
      assert.deepEqual(await marks(), []);
      // A result takes you to its part, with the focus on the entry
      await setValue('search', 'electricity');
      assert.deepEqual(await resultTitles(), ['Utilities and services']);
      const uid = await page.eval("document.querySelector('#res-utilities [id^=goto-]').id.slice(5)");
      assert.equal(await page.eval('document.getElementById(' + J('goto-' + uid) + ').getAttribute("aria-label")'), 'Go to it in Utilities and services: Example Power');
      await page.click('goto-' + uid);
      assert.ok(await page.eval("!!document.getElementById('utilities-section')"));
      assert.equal(await focused(), 'entry-' + uid, 'the focus is on the entry');
      assert.equal(await page.eval("document.getElementById('search').value"), '');
      assert.equal(await page.eval("document.getElementById('go-utilities').getAttribute('aria-current')"), 'page');
      assert.equal(await page.eval("document.getElementById('back-results').textContent"), 'Back to the search results for "electricity"');
      await page.click('back-results');
      assert.deepEqual(await resultTitles(), ['Utilities and services']);
      assert.equal(await focused(), 'search');
      await page.click('search-clear');
      assert.ok(await page.eval("!!document.getElementById('utilities-section')"), 'back on the part last opened');
      assert.equal(await focused(), 'search');
      // A free text, and About me, are results too
      await setValue('search', 'march');
      await page.click('goto-start');
      assert.equal(await focused(), 'start-text');
      await setValue('search', 'sampletown');
      await page.click('goto-about');
      assert.equal(await focused(), 'about-record');
      // While a change is open the box waits
      await showPart('utilities');
      await page.click('edit-' + uid);
      assert.equal(await page.eval("document.getElementById('search').disabled"), true);
      assert.equal(await page.eval("document.getElementById('search-status').textContent"), 'Finish or cancel the change below before searching.');
      await page.click('u-cancel');
      assert.equal(await page.eval("document.getElementById('search').disabled"), false);
      // The menu while searching: the search is cleared and the part shown
      await setValue('search', 'electricity');
      await page.click('go-pets');
      assert.equal(await focused(), 'pets-h');
      assert.equal(await page.eval("document.getElementById('search').value"), '');
      // Locking forgets the search
      await setValue('search', 'electricity');
      await page.click('lock');
      await unlockPw(PW);
      assert.equal(await page.eval("document.getElementById('search').value"), '');
      assert.equal(await page.eval("!!document.getElementById('results')"), false);
    });

    await sub('step 5 item 2: the checklist shows every category as filled in, marked "none" or not done, with a summary count; "none" is set per category and saved', async () => {
      assert.ok(sampleNb, 'needs the notebook made above');
      await page.goto(sampleNb.url + '#route=download');
      await unlockPw(PW);
      const want = nbMod.checklist((await savedData(sampleNb.file, PW)).data);
      const rowState = (id) => page.eval('(() => { const r = document.querySelector(' + J('[data-row="' + id + '"]') + '); return r ? r.className.replace("check-row ", "") : null; })()');
      const rowButton = (id, cls) => page.eval('document.querySelector(' + J('[data-row="' + id + '"] .' + cls) + ').id');
      const menuState = (key) => page.eval('document.querySelector(' + J('#go-' + key + ' .menu-state') + ').textContent');
      assert.equal(await menuState('checklist'), want.done + ' of ' + want.total + ' done');
      assert.equal(await menuState('money'), '1 of 15 done');
      assert.equal(await menuState('pets'), 'Filled in');
      assert.equal(await menuState('start'), 'Filled in');
      await page.click('go-checklist');
      assert.equal(await focused(), 'checklist-h');
      assert.equal(await page.eval("document.getElementById('go-checklist').getAttribute('aria-current')"), 'page');
      assert.equal(await page.eval("document.getElementById('checklist-done').textContent"), want.done + ' of ' + want.total + ' done');
      assert.equal(await page.eval("document.getElementById('checklist-counts').textContent"), 'Filled in: ' + want.filled + '. Marked "none": 0. Not done yet: ' + want.todo + '.');
      assert.equal(await page.eval("document.querySelectorAll('.check-row').length"), want.total);
      assert.equal(want.total, 123);
      assert.equal(await rowState('money/Checking account'), 'state-filled');
      assert.equal(await rowState('money/Annuity'), 'state-todo');
      assert.equal(await rowState('pets'), 'state-filled');
      assert.match(await page.eval("document.getElementById('unsorted-attachments').textContent"), /^1 entry has no kind chosen yet\./);
      assert.equal(await page.eval("document.querySelectorAll('[data-row=\"money/Checking account\"] button').length"), 0, 'a filled-in row has nothing to mark');
      // Mark "none", undo it, mark it again
      await page.click(await rowButton('money/Annuity', 'none-row'));
      assert.equal(await rowState('money/Annuity'), 'state-none');
      assert.match(await page.eval("document.querySelector('[data-row=\"money/Annuity\"] .check-state').textContent"), /Marked "none"/);
      assert.equal(await page.eval("document.getElementById('checklist-done').textContent"), (want.done + 1) + ' of ' + want.total + ' done');
      assert.equal(await menuState('money'), '2 of 15 done');
      assert.match(await page.eval("document.getElementById('save-state').textContent"), /not saved yet/);
      assert.equal(await page.eval('document.activeElement.getAttribute("aria-pressed")'), 'true', 'focus stays on the button, now pressed');
      await page.click(await rowButton('money/Annuity', 'none-row'));
      assert.equal(await rowState('money/Annuity'), 'state-todo');
      await page.click(await rowButton('money/Annuity', 'none-row'));
      await shoot('15-checklist');
      await shootAt('15b-checklist-rows', 'check-money');
      // "Add one" opens that part's form with the kind already chosen; cancelled, nothing is added
      await page.click(await rowButton('debts/Car loan', 'add-row'));
      await page.waitFor("!!document.getElementById('db-category')");
      assert.equal(await page.eval("document.getElementById('db-category').value"), 'Car loan');
      assert.equal(await focused(), 'db-payee');
      await page.click('db-cancel');
      assert.equal(await page.eval("!!document.getElementById('db-category')"), false);
      // A row marked "none" and then written down is filled in, and the "none" mark goes
      await page.click('go-checklist');
      await page.click(await rowButton('debts/Car loan', 'none-row'));
      assert.equal(await rowState('debts/Car loan'), 'state-none');
      await page.click(await rowButton('debts/Car loan', 'add-row'));
      await page.waitFor("!!document.getElementById('db-category')");
      await fillCard('db', { payee: 'Example Car Finance' });
      const [carId] = (await cardIds('debts')).slice(-1);
      assert.match(await cardText(carId), /Example Car Finance\nKind: Car loan/);
      await page.click('go-checklist');
      assert.equal(await rowState('debts/Car loan'), 'state-filled');
      await page.click('go-debts');
      await page.click('del-' + carId);
      await page.click('confirm-del-' + carId);
      await page.click('go-checklist');
      assert.equal(await rowState('debts/Car loan'), 'state-todo', 'not "none" again once the entry is deleted');
      // Saved with the notebook
      const saved = await saveByDownload();
      copyFileSync(saved.path, sampleNb.file);
      const { data } = await savedData(sampleNb.file, PW);
      assert.deepEqual(data.none, ['money/Annuity']);
      await page.goto(sampleNb.url + '#route=download');
      await unlockPw(PW);
      await page.click('go-checklist');
      assert.equal(await rowState('money/Annuity'), 'state-none');
      // The print shows what was marked "none"
      assert.match(await paperText(), /Marked "none" by the owner: Annuity\./);
      await page.click('print-back');
      await page.waitFor("!!document.getElementById('checklist-h')");
      assert.equal(await focused(), 'print-all', 'back on the page it came from');
    });

    await sub('step 5 item 3 and step 6 item 1: the executor\'s first steps: the twenty to tick, with the "not legal advice" line; each tick is saved as its step\'s key', async () => {
      assert.ok(sampleNb, 'needs the notebook made above');
      await page.goto(sampleNb.url + '#route=download');
      await unlockPw(PW);
      await page.click('go-steps');
      assert.equal(await focused(), 'steps-h');
      assert.equal(await page.eval("document.getElementById('steps-note').textContent"), nbMod.STEPS_NOTE);
      assert.match(await text(), /general guidance, not legal advice[\s\S]*differ from state to state[\s\S]*Written for the United States\./);
      assert.deepEqual(await page.eval("[...document.querySelectorAll('#steps-list label')].map(e => e.textContent)"), nbMod.STEPS.map((x) => x.text));
      assert.deepEqual(await page.eval("[...document.querySelectorAll('#steps-list input')].map(e => e.id)"), nbMod.STEPS.map((x) => 'step-' + x.key));
      assert.equal(await page.eval("document.querySelectorAll('#steps-list input[type=checkbox]:checked').length"), 0);
      await page.click('step-death-certificates');
      await page.click('step-will-and-lawyer');
      assert.equal(await focused(), 'step-will-and-lawyer');
      assert.match(await page.eval("document.getElementById('save-state').textContent"), /not saved yet/);
      assert.equal(await page.eval("document.querySelector('#go-steps .menu-state').textContent"), '2 of 20 ticked');
      await shoot('16-first-steps');
      const saved = await saveByDownload();
      copyFileSync(saved.path, sampleNb.file);
      assert.deepEqual((await savedData(sampleNb.file, PW)).data.steps, ['death-certificates', 'will-and-lawyer'], 'saved as keys');
      await page.goto(sampleNb.url + '#route=download');
      await unlockPw(PW);
      await page.click('go-steps');
      assert.deepEqual(await page.eval("[...document.querySelectorAll('#steps-list input')].map(e => e.checked)"), nbMod.STEPS.map((x) => x.key === 'death-certificates' || x.key === 'will-and-lawyer'));
      await page.click('step-will-and-lawyer'); // untick
      assert.deepEqual(await page.eval("[...document.querySelectorAll('#steps-list input')].map(e => e.checked)").then((a) => a.slice(0, 3)), [true, false, false]);
      await page.click('go-start');
      await page.waitFor("!!document.getElementById('start-section')");
      await page.click('lock');
      await unlockPw(PW);
    });

    await sub('step 3 item 4 and step 5 item 6 (step 6f: "Print a paper copy"): the page of choices comes first and nothing prints until Print; with everything (after the box is ticked) it prints every part, passwords included, and the first steps; attached copies are not printed, documents are listed by name and where the original is kept', async () => {
      assert.ok(sampleNb, 'needs the notebook made above');
      await page.goto(sampleNb.url + '#route=download');
      await unlockPw(PW);
      await showSensitive();
      const before = page.exceptions.length;
      await page.eval("window.__prints = 0; window.print = () => { window.__prints++; };");
      await page.click('print-all');
      await page.waitFor("!!document.getElementById('print-go')");
      const screen = await text();
      assert.match(screen, /Paper helps when the notebook cannot be opened/);
      assert.match(screen, /Paper also has no lock\. Anyone who picks it up can read it\. Choose what goes on it\./);
      assert.ok(!screen.includes(MADE_UP_PASSWORD), 'the passwords are not shown on screen');
      assert.ok(!screen.includes(MADE_UP_SSN), 'nor the Social Security number');
      assert.equal(await page.eval('document.activeElement.tagName'), 'H1');
      assert.equal(await page.eval("!!document.getElementById('print-sheet')"), false, 'no sheet until Print');
      assert.equal(await page.eval('window.__prints'), 0, 'no print box until Print');
      await shoot('14-print-page');
      // The page's own text is not what is printed.
      const printed = await paperText({ all: true });
      assert.doesNotMatch(printed, /Back to the notebook|Tick all|Before you print|What is always true/, 'the screen part is not printed');
      assert.match(printed, /Printed on (January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, \d{4}\n/);
      assert.match(printed, /This copy contains passwords and numbers\. Keep it locked away\. Shred it when it is replaced\./);
      for (const t of SECTION_TITLES) assert.ok(printed.includes(t), 'printed part: ' + t);
      for (const s of ['Call Ada Example first.', 'Eve Example', 'Phone: 555-0100', 'Kind of contact: Child', 'Example Bank', 'Account: 7891', 'Kind: Mortgage', 'Example Mail', 'User name: ada.example',
        'Password: ' + MADE_UP_PASSWORD, 'Second sign-in step: A code is sent to the phone.', 'Example Cat', 'example-photo.png', 'Where the original is kept: The photo album on the top shelf.',
        'example-will.pdf', 'Where the original is kept: With the lawyer, Sam Sample.', 'A quiet funeral. Play the example song.',
        'First steps for the executor', nbMod.STEPS_NOTE, '[x] ' + nbMod.STEPS[0].text, '[ ] ' + nbMod.STEPS[1].text, '[x] ' + nbMod.STEPS[2].text,
        'Full legal name: Grace Example', 'Social Security number: ' + MADE_UP_SSN, 'Military service: Example Navy, 1970 to 1974, honourable discharge']) {
        assert.ok(printed.includes(s), 'printed: ' + s);
      }
      // Order on paper: the parts, in the notebook's order
      const at = SECTION_TITLES.map((t) => printed.indexOf('\n' + t + '\n'));
      assert.ok(at.every((i) => i >= 0), 'each part has its own heading on paper');
      assert.deepEqual([...at].sort((a, b) => a - b), at);
      // Attached copies are not printed (step 6f): no picture, in the markup or on paper.
      assert.equal(await page.eval("document.querySelectorAll('#print-sheet img').length"), 0);
      assert.equal(await page.eval("document.getElementById('print-sheet').innerHTML.includes('blob:')"), false);
      // Plain black on white on paper, 12 point or larger
      await page.send('Emulation.setEmulatedMedia', { media: 'print' });
      const ink = await page.eval("(() => { const s = document.getElementById('print-sheet'); return { body: getComputedStyle(document.body).backgroundColor, h2: getComputedStyle(s.querySelector('h2')).color, p: getComputedStyle(s.querySelector('.card p')).color, card: getComputedStyle(s.querySelector('.card')).backgroundColor, pt: parseFloat(getComputedStyle(s.querySelector('.card p')).fontSize) * 0.75 }; })()");
      await page.screenshot(join(screens, '14p-print-sheet-1280x800.png'), 1280, 800);
      await page.send('Emulation.setEmulatedMedia', { media: '' });
      assert.deepEqual(ink, { body: 'rgb(255, 255, 255)', h2: 'rgb(0, 0, 0)', p: 'rgb(0, 0, 0)', card: 'rgb(255, 255, 255)', pt: ink.pt });
      assert.ok(ink.pt >= 12, 'at least 12 point: ' + ink.pt);
      // Back to the notebook, focus on the button that opened it
      assert.equal(nbMod.STEPS.filter((x) => printed.includes('[x] ' + x.text)).length, 2, 'the two ticks saved');
      await page.click('print-back');
      await page.waitFor(MAIN_UP);
      assert.equal(await focused(), 'print-all');
      assert.equal(page.exceptions.length, before, 'no script error');
      // The print screen locks like any other, and the sheet goes with it
      await paperText({ all: true });
      await hideTab();
      assert.ok(!(await text()).includes('Example Bank'));
      assert.equal(await page.eval("!!document.getElementById('print-sheet')"), false);
      assert.equal(await page.eval("document.querySelectorAll('img').length"), 0, 'the pictures are gone from the page');
    });

    // AA contrast for every piece of text on screen: its colour against the first solid background behind it.
    const CONTRAST = `(() => {
        const rgb = (s) => (s.match(/[\\d.]+/g) || []).map(Number);
        const lum = (c) => { const v = c.slice(0, 3).map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
        const bad = [];
        for (const el of document.querySelectorAll('body *')) {
          if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
          const st = getComputedStyle(el);
          if (st.visibility === 'hidden' || el.getClientRects().length === 0 || el.closest('[disabled]')) continue;
          let bg = null;
          for (let a = el; a; a = a.parentElement) { const c = rgb(getComputedStyle(a).backgroundColor); if (c.length === 3 || (c.length === 4 && c[3] === 1)) { bg = c; break; } }
          bg = bg || [255, 255, 255];
          const fg = rgb(st.color), l1 = lum(fg), l2 = lum(bg);
          const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
          const large = parseFloat(st.fontSize) >= 24 || (parseFloat(st.fontSize) >= 18.66 && Number(st.fontWeight) >= 700);
          if (ratio < (large ? 3 : 4.5)) bad.push(el.tagName + '.' + el.className + ' "' + el.textContent.trim().slice(0, 30) + '" ' + ratio.toFixed(2));
        }
        return bad;
      })()`;

    await sub('step 5 item 5: the look: warm background, 18px or larger text, system fonts only, a side menu on wide screens and a top menu on narrow ones, large touch targets, a visible focus ring, AA contrast', async () => {
      assert.ok(sampleNb, 'needs the notebook made above');
      await page.goto(sampleNb.url + '#route=download');
      await unlockPw(PW);
      const look = await page.eval(`(() => {
        const cs = getComputedStyle(document.body);
        const faces = [...document.styleSheets].flatMap((s) => [...s.cssRules]).filter((r) => r.constructor.name === 'CSSFontFaceRule').length;
        return { bg: cs.backgroundColor, size: parseFloat(cs.fontSize), family: cs.fontFamily, faces, fonts: document.fonts.size };
      })()`);
      assert.equal(look.bg, 'rgb(247, 242, 234)', 'a soft warm background');
      assert.ok(look.size >= 18, 'body text ' + look.size + 'px');
      assert.match(look.family, /system-ui|Segoe UI|-apple-system/);
      assert.deepEqual([look.faces, look.fonts], [0, 0], 'no web fonts');
      const contrast = CONTRAST;
      for (const [w, hgt] of SIZES) {
        await page.size(w, hgt);
        const lay = await page.eval("(() => { const n = document.getElementById('parts-menu').getBoundingClientRect(), c = document.getElementById('content').getBoundingClientRect(); return { side: n.right <= c.left, top: n.bottom <= c.top, size: parseFloat(getComputedStyle(document.body).fontSize) }; })()");
        if (w > 900) assert.ok(lay.side, 'the menu is beside the page on a wide screen');
        else assert.ok(lay.top, 'the menu is above the page on a narrow screen');
        assert.ok(lay.size >= 18, w + 'px wide: body text ' + lay.size + 'px');
        const small = await page.eval("[...document.querySelectorAll('button, input[type=search], select')].filter((b) => b.getClientRects().length).map((b) => [b.id || b.textContent, b.getBoundingClientRect().height]).filter(([, h]) => h < 44)");
        assert.deepEqual(small, [], 'every button is at least 44px tall');
        assert.deepEqual(await page.eval(contrast), [], 'AA contrast at ' + w + 'px, notebook');
        await page.click('go-checklist');
        assert.deepEqual(await page.eval(contrast), [], 'AA contrast at ' + w + 'px, checklist');
        await page.click('go-start');
        await page.waitFor("!!document.getElementById('start-section')");
      }
      await page.size(1280, 800);
      // A visible focus ring when moving by keyboard
      await page.eval("document.getElementById('lock').focus(); document.activeElement.blur(); document.getElementById('save').focus()");
      await page.key('Tab', 9);
      const ring = await page.eval("(() => { const s = getComputedStyle(document.activeElement); return { id: document.activeElement.id, style: s.outlineStyle, width: parseFloat(s.outlineWidth), color: s.outlineColor }; })()");
      assert.equal(ring.id, 'lock');
      assert.equal(ring.style, 'solid');
      assert.ok(ring.width >= 3, 'focus ring ' + ring.width + 'px');
      // The menu jumps to a part and puts the focus on its heading
      await page.click('go-online');
      assert.equal(await focused(), 'online-h');
      await shootAt('19-menu-online', 'online-h');
      await page.size(390, 844);
      await page.click('menu-toggle');
      await page.eval("document.getElementById('parts-menu').scrollIntoView({ block: 'start' })");
      await page.screenshot(join(screens, '19-menu-open-390x844.png'), 390, 844);
      await page.click('menu-toggle');
      await page.size(1280, 800);
    });

    // ---- Step 6b: bring in a notebook from an older copy (builds/BUILD_PLAN.md, step 6b items 1 to 4).
    // Every earlier build's notebook comes in the way a person brings it: "I already have a notebook"
    // on the start screen of the blank copy, the older file picked in the file box (CDP
    // DOM.setFileInputFiles), unlocked with its password or, separately, its recovery key, checked
    // field by field in its place, saved, and the saved file opened and checked again. The older
    // file is never changed. The earlier files are real: each build's blank page from git, filled
    // the way that build saved (tests/lib/earlier.mjs); step 6's is made by driving the step-6 page.
    const earlierDir = join(tmp, 'earlier builds');
    mkdirSync(earlierDir, { recursive: true });
    const BRING = {
      notours: 'That file is not a Just In Case notebook. Choose the file named "Open Just In Case" from the flash drive that holds your notebook, or a backup copy of it.',
      blank: 'That file is an empty copy of Just In Case: there is no notebook in it. Choose the "Open Just In Case" file that holds your notebook.',
      damaged: 'That Just In Case file is damaged or incomplete, so its notebook cannot be brought in. Try a backup copy of it.',
      newer: 'That notebook was made by a newer version of Just In Case than this copy, so this copy cannot bring it in. Keep using the file it is in.',
      toolarge: 'That file is far larger than any Just In Case notebook, so it was not read. Choose the "Open Just In Case" file that holds your notebook.',
      unreadable: 'That file could not be read. Check that the flash drive is still plugged in, and try again.',
      cancelled: 'No file was chosen. When you are ready, choose your older "Open Just In Case" file, or go back.'
    };
    const BROUGHT_LINE = 'Not saved yet: this newer copy holds your notebook only after you press Save. Then check that the new file opens, with your notebook in it, before you replace or delete the old one.';
    const OLDER_MSG = 'That is the older copy your notebook was brought in from, so it was left as it is. Nothing was saved. Press Save again and save the new copy under another name or in another folder. Check that the new copy opens; only then replace or delete the older one.';
    const PARTS_NOW = earlier.partsOfPage(readFileSync(DIST_HTML, 'utf8'));
    // A blank copy on its own "flash drive", as downloaded.
    const blankCopy = (label) => {
      const drive = join(tmp, 'DRIVE ' + label + ' ' + (++fresh));
      mkdirSync(drive);
      const file = join(drive, BLANK_NAME);
      copyFileSync(DIST_HTML, file);
      return { drive, file, url: pathToFileURL(file).href };
    };
    // A made-up older notebook file of this build (low iteration count, so it opens fast), in its own folder.
    const notebookFile = async (label, name, pw) => {
      const { session, recoveryKey } = await createV1(pw, { iterations: 1000 }); // version 1 (step 6e)
      const vault = await core.sealVault(session, core.encodePayload({ people: [{ id: 'p1', name }], attachments: [] }, []));
      const dir = join(tmp, 'OLDER ' + label + ' ' + (++fresh));
      mkdirSync(dir);
      const path = join(dir, NOTEBOOK_NAME);
      writeFileSync(path, pageMod.assemblePage(PARTS_NOW, vault));
      return { path, key: recoveryKey, vault };
    };
    const oddFile = (label, name, content) => {
      const dir = join(tmp, 'ODD ' + label + ' ' + (++fresh));
      mkdirSync(dir);
      const path = join(dir, name);
      writeFileSync(path, content);
      return path;
    };
    const toBringScreen = async (url) => {
      await page.goto(url);
      await page.waitFor("!!document.getElementById('start-bring')");
      await page.click('start-bring');
      await page.waitFor("!!document.getElementById('bring-file')");
    };
    const pick = (path) => page.setFiles('#bring-file', [path]);
    const BRING_OUTCOME = "!!document.getElementById('unlock-pw') || !!document.getElementById('unlock-key') || (document.getElementById('bring-error') || {}).textContent";
    const bringError = () => page.eval("(document.getElementById('bring-error') || {}).textContent || ''");
    const unlockKey = async (key) => {
      await page.waitFor("!!document.getElementById('toggle-key')");
      if (!(await page.eval("!!document.getElementById('unlock-key')"))) {
        await page.click('toggle-key');
        await page.waitFor("!!document.getElementById('unlock-key')");
      }
      await page.type('unlock-key', key, true);
      await page.waitFor(MAIN_UP + " || (document.getElementById('unlock-error')||{}).textContent", 60000);
    };
    const which = () => page.eval("document.getElementById('unlock-pw') || document.getElementById('unlock-key') ? 'unlock' : document.getElementById('rk') ? 'key page' : document.getElementById('pw1') ? 'create form' : document.getElementById('bring-file') ? 'bring in' : document.getElementById('start-new') ? 'start' : document.getElementById('parts-menu') ? 'main' : 'other'");
    // Hold every file read (Blob.prototype.text) open, file by file, until the test lets it go.
    const holdReads = () => page.eval(`(() => {
      window.__textOrig = Blob.prototype.text; window.__gates = {}; window.__reading = []; window.__done = [];
      window.__gate = (n) => window.__gates[n] || (window.__gates[n] = (() => { let r; const p = new Promise((res) => { r = res; }); return { p, r }; })());
      Blob.prototype.text = function () { const n = this.name || ''; const self = this; window.__reading.push(n);
        return window.__gate(n).p.then(() => window.__textOrig.call(self)).then((t) => { window.__done.push(n); return t; }); };
    })()`);
    const releaseRead = (name) => page.eval('window.__gate(' + J(name) + ').r()');
    const stopHolding = () => page.eval('Blob.prototype.text = window.__textOrig');
    // The read of that file has landed and the page has dealt with it (it takes input again).
    const readSettled = (name) => page.waitFor('window.__done.includes(' + J(name) + ') && !document.getElementById("app").inert', 60000);

    // Every value of a notebook (in this build's shape), checked on screen in its place: the texts, About me,
    // every entry of every part in order with its kind and each field (a secret only after Show, exactly),
    // the attached copies, every checklist row's state (so every "none" mark) and every tick.
    const checkOnScreen = async (E, fileIds, label) => {
      for (const key of ['start', 'wishes']) {
        await showPart(key);
        assert.equal(await page.eval('document.getElementById(' + J(key + '-text') + ').innerText'), E[key] || 'Nothing written yet.', label + ': ' + key);
      }
      await showPart('about');
      const rec = await page.eval("document.getElementById('about-record').innerText");
      for (const f of nbMod.ABOUT.fields) {
        const v = E.about[f.name];
        if (!v) continue;
        if (f.secret) {
          assert.ok(!rec.includes(v), label + ': about.' + f.name + ' is hidden until Show');
          await page.click('reveal-about-' + f.name);
          assert.equal(await page.eval('document.getElementById(' + J('secret-about-' + f.name) + ').textContent'), v, label + ': about.' + f.name + ', exactly');
          await page.click('reveal-about-' + f.name);
        } else {
          for (const line of v.split('\n')) assert.ok(rec.includes(line), label + ': about.' + f.name + ': ' + line);
        }
      }
      for (const sec of nbMod.CARD_SECTIONS) {
        await showPart(sec.key);
        const ids = await page.eval('[...document.querySelectorAll(' + J('#' + sec.key + '-section li[data-id]') + ')].map(e => e.dataset.id)');
        assert.deepEqual(ids, E[sec.key].map((c) => c.id), label + ': ' + sec.key + ', the same entries in the same order');
        for (const c of E[sec.key]) {
          const shown = await cardText(c.id);
          if (sec.categories && c.category) assert.ok(shown.includes(sec.categoryLabel + ': ' + c.category), label + ': ' + c.id + ' kind ' + c.category);
          for (const fl of sec.fields) {
            if (!c[fl.name]) continue;
            if (fl.secret) {
              assert.ok(!shown.includes(c[fl.name].trim()), label + ': ' + c.id + '.' + fl.name + ' is hidden until Show');
              await page.click('reveal-' + c.id);
              assert.equal(await page.eval('document.getElementById(' + J('secret-' + c.id) + ').textContent'), c[fl.name], label + ': ' + c.id + '.' + fl.name + ', exactly');
              await page.click('reveal-' + c.id);
              continue;
            }
            for (const line of c[fl.name].split('\n')) assert.ok(shown.includes(line), label + ': ' + c.id + '.' + fl.name + ': ' + line + ' in ' + J(shown));
          }
          if (sec.files) assert.equal(await page.eval('!!document.getElementById(' + J('open-' + c.id) + ')'), fileIds.includes(c.id), label + ': ' + c.id + ', its attached copy');
        }
      }
      await page.click('go-checklist');
      await page.waitFor("!!document.getElementById('checklist')");
      for (const p of nbMod.checklist(E).parts) {
        for (const r of p.rows) assert.equal(await page.eval('document.querySelector(' + J('[data-row="' + r.id + '"]') + ').className'), 'check-row state-' + r.state, label + ': checklist row ' + r.id);
      }
      await page.click('go-steps');
      await page.waitFor("!!document.getElementById('steps-list')");
      assert.deepEqual(await page.eval("[...document.querySelectorAll('#steps-list input:checked')].map(e => e.id.slice(5))"), E.steps, label + ': the ticks');
    };

    // The route a person takes, for one older file: bring it in and unlock with the recovery key; check;
    // Save (download); the older file is unchanged; the saved file is this build's page holding the same
    // notebook, file format version 1; open it, unlock with the password, check again; save again (no
    // change); and separately bring the older file in again and unlock it with the password; check.
    const bringInAndCheck = async ({ label, file, password, recoveryKey, old, files, earlierNote, shot }) => {
      const bytesBefore = sha(readFileSync(file));
      const E = nbMod.normalizeData(old);
      const fileIds = files.map((f) => f.id);
      const oldVault = vaultOf(readFileSync(file, 'utf8'));
      // (a) the recovery key
      await toBringScreen(blankCopy(label).url + '#route=download');
      await pick(file);
      await page.waitFor(BRING_OUTCOME, 60000);
      assert.equal(await bringError(), '', label + ': brought in, no refusal');
      assert.ok(await page.eval("!!document.getElementById('bring-note')"), label + ': the unlock screen says it is the notebook from the file chosen');
      await unlockKey(recoveryKey);
      assert.ok(await page.eval(MAIN_UP), label + ': unlocked with the recovery key');
      // Step 6c: a notebook brought in never meets the walkthrough; the menu offers it in one line, and nothing is set aside.
      assert.equal(await page.eval("!!document.getElementById('walk-h') || !!document.getElementById('walk-start')"), false, label + ': no walkthrough');
      assert.equal(await page.eval("document.getElementById('go-walk').textContent"), 'Narrow it down: answer a few questions', label + ': one menu line offers it');
      assert.equal(await page.eval("!!document.getElementById('next-card') || !!document.getElementById('menu-aside')"), false, label + ': the first screen as before');
      assert.equal(await page.eval("document.getElementById('brought-in').textContent"), BROUGHT_LINE);
      assert.equal(await page.eval("document.getElementById('save-state').textContent"), 'Not saved in this newer copy yet.');
      assert.match(await noticeText(), /You unlocked this with the recovery key\. You can choose a new password with "Change password", after pressing Save\./, label + ': Change password waits for the Save');
      assert.equal(await page.eval("document.getElementById('change-pw').dataset.state"), 'save-first');
      if (earlierNote) assert.match(await noticeText(), /written with an earlier version of Just In Case\. Everything in it is kept, now sorted into the new parts\./);
      else assert.doesNotMatch(await noticeText(), /earlier version/, label + ': nothing was rearranged, so nothing is said');
      await checkOnScreen(E, fileIds, label + ' (recovery key)');
      if (shot) await shot();
      const saved = await saveByDownload();
      assert.equal(saved.name, NOTEBOOK_NAME);
      assert.match(await noticeText(), /Check that it opens: double-click it and unlock it\. Only then put it on the flash drive in place of the old one, or delete the old one\./);
      assert.equal(await page.eval("!!document.getElementById('brought-in')"), false, label + ': saved, so no longer "not saved yet"');
      assert.equal(sha(readFileSync(file)), bytesBefore, label + ': the older file is unchanged');
      const savedText = readFileSync(saved.path, 'utf8');
      const v1 = vaultOf(savedText);
      assert.equal(savedText.replace(v1, 'null'), readFileSync(DIST_HTML, 'utf8'), label + ': the saved file is this build\'s page with only the notebook in it');
      assert.equal(core.readVault(v1).header.version, 1, label + ': file format version 1');
      assert.equal(core.readVault(v1).header.vaultId, core.readVault(oldVault).header.vaultId, label + ': the same notebook (vault id)');
      const out = core.decodePayload((await core.openVault(v1, { password })).payload);
      assert.deepEqual(out.data, E, label + ': saved field by field as Node reads the older notebook');
      assert.deepEqual(out.files.map((x) => [x.id, sha(x.bytes)]), files.map((x) => [x.id, sha(x.bytes)]), label + ': the attached copies, byte for byte');
      // The saved file, opened as a person opens it.
      const drive = join(tmp, 'DRIVE ' + label + ' SAVED ' + (++fresh));
      mkdirSync(drive);
      const nf = join(drive, NOTEBOOK_NAME);
      copyFileSync(saved.path, nf);
      await page.goto(pathToFileURL(nf).href + '#route=download');
      await page.waitFor("!!document.getElementById('unlock-pw')");
      assert.equal(await page.eval("!!document.getElementById('bring-note') || !!document.getElementById('start-bring')"), false, label + ': the saved file opens on its own unlock screen, with no "I already have a notebook"');
      await unlockPw(password);
      assert.ok(await page.eval(MAIN_UP), label + ': the saved file opens with the password');
      assert.equal(await page.eval("!!document.getElementById('brought-in')"), false);
      assert.match(await page.eval("document.getElementById('save-state').textContent"), /No changes since it was unlocked/);
      assert.doesNotMatch(await noticeText(), /earlier version/);
      await checkOnScreen(E, fileIds, label + ' (saved file)');
      const again = await saveByDownload();
      const out2 = core.decodePayload((await core.openVault(vaultOf(readFileSync(again.path, 'utf8')), { password })).payload);
      assert.deepEqual(out2.data, out.data, label + ': opened and saved again, the data is identical');
      // (b) separately, the password
      await toBringScreen(blankCopy(label).url + '#route=download');
      await pick(file);
      await page.waitFor(BRING_OUTCOME, 60000);
      await unlockPw(password);
      assert.ok(await page.eval(MAIN_UP), label + ': unlocked with the password');
      assert.equal(await page.eval("document.getElementById('brought-in').textContent"), BROUGHT_LINE);
      await checkOnScreen(E, fileIds, label + ' (password)');
      assert.equal(sha(readFileSync(file)), bytesBefore, label + ': the older file is still unchanged');
      return { E, out };
    };

    await sub('step 6b item 1: the blank copy\'s start screen says it is an empty copy and offers "I already have a notebook", which explains and gives a labelled file box; a page that holds a notebook never offers it', async () => {
      const bc = blankCopy('START');
      await page.goto(bc.url + '#route=download');
      await page.waitFor("!!document.getElementById('start-bring')");
      assert.equal(await page.eval("document.getElementById('start-empty').textContent"), 'This is an empty copy of Just In Case. There is no notebook in this file.');
      assert.equal(await page.eval("document.getElementById('start-bring').textContent"), 'I already have a notebook');
      assert.equal(await page.eval("document.getElementById('start-new').textContent"), 'Start a new notebook');
      await page.click('start-bring');
      await page.waitFor("!!document.getElementById('bring-file')");
      assert.equal(await focused(), '', 'the focus is on the screen\'s heading');
      assert.equal(await page.eval("document.activeElement.tagName"), 'H1');
      const body = await text();
      assert.match(body, /Choose your older "Open Just In Case" file: the one on the flash drive, or a backup copy\./);
      assert.match(body, /The file you choose is only read\. It is not changed\./);
      assert.deepEqual(await page.eval("(() => { const i = document.getElementById('bring-file'); return [i.type, i.labels[0].textContent, i.getAttribute('aria-describedby'), i.accept]; })()"),
        ['file', 'Your older "Open Just In Case" file', 'bring-file-hint', '.html,.htm,text/html']);
      await shoot('27-bring-in');
      await page.click('bring-back');
      assert.equal(await which(), 'start');
      assert.equal(await focused(), '');
      // A page holding a notebook opens on its unlock screen; nothing there offers to bring one in.
      const nb = await freshNotebook('HOLDS');
      await page.goto(nb.url + '#route=download');
      await page.waitFor("!!document.getElementById('unlock-pw')");
      assert.equal(await page.eval("!!document.getElementById('start-bring') || !!document.getElementById('bring-file') || !!document.getElementById('bring-other') || !!document.getElementById('bring-note')"), false);
      assert.doesNotMatch(await text(), /already have a notebook|bring/i);
    });

    await sub('step 3 item 5, step 6b items 1 and 3: a notebook saved by the trial build (fdc88aa: people and a document only), in a real trial page file, comes in through "I already have a notebook": recovery key and password, every value in its place, saved as the new page, file format version 1', async () => {
      const b = await earlier.earlierBuild('fdc88aa', earlierDir);
      const files = [{ id: 'f1', bytes: new Uint8Array(earlier.TRIAL_NOTE) }];
      const made = await earlier.filledPage(b, PW2, earlier.TRIAL_DATA, files);
      const file = oddFile('TRIAL', NOTEBOOK_NAME, made.text);
      const { out } = await bringInAndCheck({ label: 'trial', file, password: PW2, recoveryKey: made.recoveryKey, old: earlier.TRIAL_DATA, files, earlierNote: true });
      assert.deepEqual(out.data.people, earlier.TRIAL_DATA.people.map((p) => Object.assign({}, p, { category: 'Other', email: '', address: '', notes: '' })), 'each person unchanged (kind "Other"; the fields the trial left out saved empty)');
      assert.deepEqual(out.data.attachments, [Object.assign({}, earlier.TRIAL_DATA.attachments[0], { category: 'Other', where: '', notes: '' })]);
      assert.deepEqual([out.data.start, out.data.wishes, out.data.money, out.data.none, out.data.steps], ['', '', [], [], []], 'the new parts empty');
    });

    await sub('step 5 item 4, step 6b items 1 and 3: a notebook saved by step 3 (045214b), every field filled, in a real step-3 page file, comes in with every value in its new part and category; saved, reopened and saved again, identical', async () => {
      const b = await earlier.earlierBuild('045214b', earlierDir);
      // The step-3 module's own normalizeData (tests/fixtures/step3-notebook.js, exactly src/notebook.js at 045214b) makes what the step-3 page saved.
      const old = step3Mod.normalizeData(STEP3_RAW, () => 'unused');
      const files = [{ id: 'f1', bytes: new Uint8Array(PNG_1PX) }, { id: 'f2', bytes: new Uint8Array(PDF_BYTES) }];
      assert.deepEqual(old.attachments.map((a) => a.size), files.map((f) => f.bytes.length));
      const made = await earlier.filledPage(b, PW2, old, files);
      const file = oddFile('STEP3', NOTEBOOK_NAME, made.text);
      // Each entry lands in its new part (STEP3_EXPECT), as Node says.
      const E = nbMod.normalizeData(old);
      for (const k of ['people', 'money', 'online', 'home', 'attachments']) {
        for (const c of old[k]) { const { part, card } = STEP3_EXPECT[k](c); assert.ok(E[part].some((x) => x.id === card.id && x.category === card.category), card.id + ' in ' + part); }
      }
      await bringInAndCheck({ label: 'step 3', file, password: PW2, recoveryKey: made.recoveryKey, old, files, earlierNote: true,
        shot: async () => { await showPart('money'); await shootAt('18-step3-notebook-opened', 'money-h'); } });
      await page.click('go-checklist');
      assert.equal(await page.eval("document.querySelector('[data-row=\"debts/Other regular bill\"]')"), null, 'a catch-all choice is not a checklist row');
    });

    await sub('step 6 item 2, step 6b items 1 and 3: a notebook saved by step 5 (3df71f9), every part filled, with "none" marks and ticks, in a real step-5 page file, comes in with every entry, value, "none" mark and tick in its place (ticks on the same sentences); saved, reopened and saved again, identical', async () => {
      const b = await earlier.earlierBuild('3df71f9', earlierDir);
      // The step-5 module's own normalizeData (tests/fixtures/step5-notebook.js, exactly src/notebook.js at 3df71f9).
      const old = step5Mod.normalizeData(STEP5_RAW);
      assert.deepEqual(old.steps, [1, 2, 5, 9, 11], 'ticks saved as step 5 saved them: numbers');
      const files = [{ id: 'f1', bytes: new Uint8Array(PDF_BYTES) }];
      const made = await earlier.filledPage(b, PW2, old, files);
      const file = oddFile('STEP5', NOTEBOOK_NAME, made.text);
      const { out } = await bringInAndCheck({ label: 'step 5', file, password: PW2, recoveryKey: made.recoveryKey, old, files, earlierNote: false,
        shot: async () => {
          await page.click('go-steps');
          const ticked = await page.eval("[...document.querySelectorAll('#steps-list input:checked')].map(e => [e.id.slice(5), e.labels[0].textContent])");
          assert.deepEqual(ticked.map((x) => x[0]), STEP5_TICKS_AS_KEYS);
          assert.deepEqual(ticked.map((x) => x[1]), old.steps.map((n) => step5Mod.STEPS[n - 1]), 'the same sentences step 5 had ticked');
          assert.equal(await page.eval("document.querySelector('#go-steps .menu-state').textContent"), '5 of 20 ticked');
          await shoot('23-step5-notebook-steps');
        } });
      assert.deepEqual(Object.keys(out.data), DATA_KEYS);
      for (const sec of step5Mod.CARD_SECTIONS) {
        out.data[sec.key].forEach((c, i) => {
          const added = Object.fromEntries((STEP6_NEW_FIELDS[sec.key] || []).map((k) => [k, '']));
          assert.deepEqual(c, Object.assign({}, old[sec.key][i], added), sec.key + '/' + c.id + ' field by field');
        });
      }
      assert.deepEqual([out.data.start, out.data.wishes, out.data.none], [old.start, old.wishes, old.none]);
      assert.deepEqual(out.data.steps, STEP5_TICKS_AS_KEYS, 'ticks saved as keys from now on');
    });

    await sub('step 6b items 1 and 3: a notebook saved by each build sent out after step 6 (step 6b de0bd76, step 6c 467485b, step 6d 5910d2a), every part filled, in that build\'s own real page file, comes in through "I already have a notebook": recovery key and password, every value in its place, saved as the new page, file format version 1', async () => {
      for (const later of earlier.LATER) {
        const b = await earlier.earlierBuild(later.commit, earlierDir);
        // That build's own normalizeData makes what its page held and saved; About me (step 6) filled too.
        const theirs = await b.notebook();
        const old = theirs.normalizeData(Object.assign({}, STEP5_RAW, { about: { name: 'Ada Example', born: '1950-01-01', ssn: '000-00-0000 (made up)' } }));
        assert.equal(old.about.ssn, '000-00-0000 (made up)');
        const files = [{ id: 'f1', bytes: new Uint8Array(PDF_BYTES) }];
        const made = await earlier.filledPage(b, PW2, old, files);
        assert.equal(core.readVault(made.vault).header.version, 1, later.label + ' saved file format version 1');
        const file = oddFile(later.key.toUpperCase(), NOTEBOOK_NAME, made.text);
        const { out } = await bringInAndCheck({ label: later.label, file, password: PW2, recoveryKey: made.recoveryKey, old, files, earlierNote: false });
        assert.equal(out.data.about.ssn, '000-00-0000 (made up)', later.label + ': a sensitive value of a version 1 notebook is kept');
        // The notebook stays version 1 in the new page, says so in one line, and has no inner lock.
        assert.equal(await page.eval("!!document.getElementById('inner-open-top')"), false, later.label + ': no inner lock on a version 1 notebook');
      }
    });

    await sub('step 6b items 1 and 3: a notebook made, filled and saved by download in the step-6 page itself (2eb4881, driven here) comes in: recovery key and password, every value in its place, saved as the new page, the older file unchanged', async () => {
      const b = await earlier.earlierBuild('2eb4881', earlierDir);
      const drive = join(tmp, 'DRIVE STEP6 OLDER');
      mkdirSync(drive);
      const older = join(drive, NOTEBOOK_NAME);
      writeFileSync(older, b.blank); // the step-6 blank page, as that build shipped it
      await page.goto(pathToFileURL(older).href + '#route=download');
      await page.waitFor("!!document.getElementById('start-new')");
      assert.equal(await page.eval("!!document.getElementById('start-bring')"), false, 'this is the step-6 page (no "I already have a notebook")');
      await page.click('start-new');
      await page.type('pw1', PW);
      await page.type('pw2', PW, true);
      await page.waitFor("!!document.getElementById('rk')", 120000);
      const key = await keyGroups();
      await page.click('rk-done');
      await page.click('rk-continue');
      await page.waitFor(MAIN_UP); // the step-6 page has no walkthrough
      await writeText('start', 'Call Ada Example first.\nThe spare key is with Bea Example.');
      await writeText('wishes', 'A quiet funeral (made up).');
      await showPart('about');
      await page.click('edit-about');
      await page.waitFor("!!document.getElementById('ab-done')");
      await fillCard('ab', { name: 'Ada Q. Example', born: '1 January 1950 (made up)', ssn: '000-12-3456', military: 'Army, 1970 to 1972 (made up)\nHonourable discharge' });
      await page.waitFor("!document.getElementById('ab-done')");
      await addCard('add-person', 'p', { category: 'Child', name: 'Bea Example', role: 'Daughter (made up)', phone: '555-0120', address: '3 Example Lane\nSampletown' });
      await addCard('add-money', 'm', { category: 'Checking account', institution: 'Example Bank', account: '7890', users: 'Bea Example' });
      await addCard('add-online', 'o', { category: 'Email', site: 'Example Mail', user: 'ada.example', password: ' made-up pass 7731 ' });
      await addCard('add-property', 'hp', { category: 'Main home', what: '1 Example Street', worth: 'About $1 (made up)', heir: 'Bea Example' });
      await addCard('add-pets', 'pet', { name: 'Example Cat', kind: 'Cat', medicines: 'None (made up)', fund: '$5 (made up)' });
      await showPart('attachments');
      const png = oddFile('STEP6 PHOTO', 'example-photo.png', PNG_1PX);
      await page.setFiles('#attach-file', [png]);
      await page.waitFor("!!document.querySelector('#doc-list li[data-id]')", 60000);
      await sayWhere('example-photo.png', 'The photo album (made up)');
      await page.click('go-checklist');
      await page.click(await page.eval("document.querySelector('[data-row=\"debts/Car loan\"] .none-row').id"));
      await page.click('go-steps');
      await page.click('step-obituary');
      await page.click('step-banks');
      const saved = await saveByDownload();
      assert.equal(saved.name, NOTEBOOK_NAME, 'the step-6 page saved it as "Open Just In Case.html"');
      copyFileSync(saved.path, older); // in place of the blank one, as a person does
      const olderText = readFileSync(older, 'utf8');
      const v0 = vaultOf(olderText);
      assert.equal(olderText.replace(v0, 'null'), b.blank, 'the file is the step-6 page with the notebook inside');
      const D = core.decodePayload((await core.openVault(v0, { password: PW })).payload);
      assert.equal(D.data.about.ssn, '000-12-3456');
      assert.equal(D.data.online[0].password, ' made-up pass 7731 ');
      assert.deepEqual(D.data.steps, ['obituary', 'banks']);
      assert.deepEqual(D.data.none, ['debts/Car loan']);
      assert.equal(D.files.length, 1);
      assert.deepEqual(nbMod.normalizeData(D.data), D.data, 'already in this build\'s shape');
      await bringInAndCheck({ label: 'step 6', file: older, password: PW, recoveryKey: key, old: D.data, files: D.files, earlierNote: false,
        shot: async () => { await showPart('start'); await shoot('28-brought-in-not-saved-yet'); } });
    });

    await sub('step 6b item 1: each refusal has its own plain sentence, shown as an alert tied to the file box (which gets the focus), and the screen stays usable: not a Just In Case file, an empty copy, damaged, made by a newer version, far too large, unreadable, a cancelled picker, a wrong password', async () => {
      const bc = blankCopy('REFUSALS');
      await toBringScreen(bc.url + '#route=download');
      const before = page.exceptions.length;
      const refused = async (expect, what) => {
        const got = await page.waitFor("(document.getElementById('bring-error') || {}).textContent", 60000);
        assert.equal(got, expect, what);
        assert.deepEqual(await page.eval("(() => { const i = document.getElementById('bring-file'), e = document.getElementById('bring-error'); return [e.getAttribute('role'), i.getAttribute('aria-invalid'), i.getAttribute('aria-describedby').split(' ').includes('bring-error'), document.activeElement === i, document.getElementById('app').inert, !!document.getElementById('unlock-pw')]; })()"),
          ['alert', 'true', true, true, false, false], what + ': an alert tied to the file box, which has the focus; the screen takes input; nothing to unlock');
      };
      const tryFile = async (path, expect, what) => {
        await page.eval("document.getElementById('bring-error').textContent = ''");
        await pick(path);
        await refused(expect, what);
      };
      const good = await notebookFile('REFUSALS', 'Ada Example', PW2);
      const goodText = readFileSync(good.path, 'utf8');
      await tryFile(oddFile('NOTOURS', 'shopping list.txt', 'Milk, eggs, bread (a made-up list).'), BRING.notours, 'a text file');
      await shoot('27b-bring-in-refused');
      await tryFile(oddFile('NOTOURS2', 'Some page.html', '<!DOCTYPE html><title>A made-up page</title><p>Not a notebook.</p>'), BRING.notours, 'another web page');
      await tryFile(oddFile('NOTOURS3', 'random.bin', randomBytes(200000)), BRING.notours, 'random bytes');
      await tryFile(oddFile('EMPTYFILE', NOTEBOOK_NAME, ''), BRING.notours, 'an empty file');
      await tryFile(oddFile('BLANK', BLANK_NAME, readFileSync(DIST_HTML)), BRING.blank, 'this build\'s blank copy');
      await tryFile(oddFile('BLANK OLD', NOTEBOOK_NAME, earlier.frozen('fdc88aa', 'dist/' + earlier.EARLIER_DIST_NAME)), BRING.blank, 'the trial\'s blank page');
      await tryFile(oddFile('CUT', NOTEBOOK_NAME, goodText.slice(0, goodText.indexOf(good.vault) + 200)), BRING.damaged, 'a file cut off in the middle of the notebook');
      await tryFile(oddFile('BROKEN', NOTEBOOK_NAME, goodText.replace(good.vault, good.vault.replace('"content":{', '"content":['))), BRING.damaged, 'a notebook that is not well formed');
      await tryFile(oddFile('NEWLINE', NOTEBOOK_NAME, goodText.replace(good.vault, good.vault + '\n')), BRING.damaged, 'a newline after the notebook');
      await tryFile(oddFile('NEWER', NOTEBOOK_NAME, goodText.replace(good.vault, good.vault.replace('"version":1', '"version":3'))), BRING.newer, 'made by a newer version');
      // Far too large: refused by its size before anything is read (a sparse file: no disk space used).
      const huge = join(tmp, 'HUGE ' + (++fresh));
      mkdirSync(huge);
      const hugePath = join(huge, NOTEBOOK_NAME);
      const fd = openSync(hugePath, 'w');
      ftruncateSync(fd, 2 ** 29 + 1);
      closeSync(fd);
      await page.eval('window.__textCalls = 0; window.__textOrig2 = Blob.prototype.text; Blob.prototype.text = function () { window.__textCalls++; return window.__textOrig2.call(this); };');
      await tryFile(hugePath, BRING.toolarge, 'far too large');
      assert.equal(await page.eval('window.__textCalls'), 0, 'nothing of it was read');
      await page.eval('Blob.prototype.text = window.__textOrig2');
      // Unreadable (the drive taken out during the read): the browser's read fails.
      await page.eval("window.__textOrig3 = Blob.prototype.text; Blob.prototype.text = () => Promise.reject(new DOMException('made-up failure', 'NotReadableError'));");
      await tryFile(good.path, BRING.unreadable, 'unreadable');
      await page.eval('Blob.prototype.text = window.__textOrig3');
      // A cancelled picker (the browser's cancel event; headless has no picker to cancel).
      await page.eval("document.getElementById('bring-error').textContent = ''; document.getElementById('bring-file').dispatchEvent(new Event('cancel'))");
      await refused(BRING.cancelled, 'a cancelled picker');
      // A wrong password: the usual sentence; "Choose a different file" goes back; another file then comes in.
      await pick(good.path);
      await page.waitFor(BRING_OUTCOME, 60000);
      await unlockPw('wrong horse battery staple');
      assert.equal(await page.eval("document.getElementById('unlock-error').textContent"), UNLOCK_MSG);
      assert.equal(await page.eval("document.getElementById('unlock-pw').getAttribute('aria-invalid')"), 'true');
      await shoot('27c-brought-in-unlock-wrong-password');
      await page.click('bring-other');
      assert.equal(await which(), 'bring in');
      const other = await notebookFile('REFUSALS2', 'Bea Example', PW);
      await pick(other.path);
      await page.waitFor(BRING_OUTCOME, 60000);
      await unlockPw(PW);
      assert.match(await peopleText(), /Bea Example/);
      assert.doesNotMatch(await peopleText(), /Ada Example/);
      // The start screen is usable after all of it.
      await toBringScreen(bc.url + '#route=download');
      await page.click('bring-back');
      await mouseClick('start-new');
      await page.waitFor("!!document.getElementById('pw1')");
      assert.equal(page.exceptions.length, before, 'no script error: ' + J(page.exceptions.slice(before)));
    });

    await sub('step 6b item 2: nothing from a hostile file reaches the page or runs: markup and scripts around a real notebook, scripts and markup inside the notebook block, and markup inside the notebook\'s own values', async () => {
      const before = page.exceptions.length, reqBefore = page.requests.length, dialogsBefore = page.dialogs.length;
      const { session } = await createV1(PW2, { iterations: 1000 }); // version 1 (step 6e)
      const evilName = '<img src=x onerror="window.__pwned=\'data\'">Hostile Example';
      const hv = await core.sealVault(session, core.encodePayload({ people: [{ id: 'h1', name: evilName }], attachments: [] }, []));
      const around = '<!DOCTYPE html><script>window.__pwned = "before"</script><img src="x" onerror="window.__pwned = \'img\'"><h1 id="evil">EVIL MARKUP</h1><iframe src="https://example.invalid/"></iframe>\n' +
        pageMod.assemblePage(PARTS_NOW, hv) + '<script>window.__pwned = "after"</script><div id="evil2">EVIL AFTER</div><style>body { display: none }</style>';
      const clean = () => page.eval("[typeof window.__pwned, document.querySelectorAll('#evil, #evil2, iframe, img, object, embed').length, document.documentElement.outerHTML.includes('EVIL'), document.documentElement.outerHTML.includes('__pwned'), getComputedStyle(document.body).display]");
      await toBringScreen(blankCopy('HOSTILE').url + '#route=download');
      await pick(oddFile('HOSTILE AROUND', NOTEBOOK_NAME, around));
      await page.waitFor(BRING_OUTCOME, 60000);
      assert.equal(await which(), 'unlock', 'the real notebook inside is brought in');
      assert.deepEqual(await clean(), ['undefined', 0, false, false, 'block'], 'nothing around it reached the page');
      await unlockPw(PW2);
      const shown = await peopleText();
      assert.ok(shown.includes(evilName), 'the value is shown as plain text');
      const c2 = await clean(); // (the value's own words are in the page now, as text)
      assert.deepEqual([c2[0], c2[1], c2[2], c2[4]], ['undefined', 0, false, 'block'], 'markup in a value is text, never an element, and never runs');
      // Scripts and markup inside the notebook block itself: refused as damaged, nothing runs.
      const inBlock = '<!DOCTYPE html>\n<script type="application/json" id="jic-vault"><script>window.__pwned = "block"</script><img src=x onerror="window.__pwned = \'blockimg\'"></script>\n<script id="jic-app">window.__pwned = "app"</script>\n';
      await toBringScreen(blankCopy('HOSTILE2').url + '#route=download');
      await pick(oddFile('HOSTILE BLOCK', NOTEBOOK_NAME, inBlock));
      assert.equal(await page.waitFor("(document.getElementById('bring-error') || {}).textContent", 60000), BRING.damaged);
      assert.deepEqual(await clean(), ['undefined', 0, false, false, 'block']);
      // A block whose JSON carries markup: damaged too.
      await page.eval("document.getElementById('bring-error').textContent = ''");
      await pick(oddFile('HOSTILE JSON', NOTEBOOK_NAME, '<script type="application/json" id="jic-vault">{"format":"just-in-case-vault","version":1,"x":"\\u003cimg src=x onerror=alert(1)\\u003e"}</script>\n<script id="jic-app"></script>'));
      assert.equal(await page.waitFor("(document.getElementById('bring-error') || {}).textContent", 60000), BRING.damaged);
      assert.deepEqual(await clean(), ['undefined', 0, false, false, 'block']);
      for (const r of page.requests.slice(reqBefore)) {
        assert.ok(/^(file|about):/.test(r.url), 'a request went out: ' + r.url);
        if (r.url.startsWith('file:')) assert.equal(r.type, 'Document', 'only pages were loaded from disk: ' + r.url);
      }
      // (Leaving the unlocked, not yet saved notebook above asks first: that is the page's own beforeunload.)
      assert.deepEqual(page.dialogs.slice(dialogsBefore).filter((d) => !d.startsWith('beforeunload')), [], 'no alert ran');
      assert.equal(page.exceptions.length, before, 'no script error: ' + J(page.exceptions.slice(before)));
    });

    await sub('step 6b item 2 (late reads): while the picked file is read the page takes no input (a real click on Back does nothing), leaving warns, a lock asked for meanwhile does nothing; then the notebook is shown locked and opens', async () => {
      const a = await notebookFile('LATE1', 'Opal Example', PW2);
      await toBringScreen(blankCopy('LATE1').url + '#route=download');
      await holdReads();
      await pick(a.path);
      await page.waitFor('window.__reading.includes(' + J(NOTEBOOK_NAME) + ')');
      assert.equal(await page.eval(warns), true, 'leaving warns while the file is read');
      assert.equal(await page.eval("document.getElementById('app').inert"), true);
      assert.equal(await page.eval("document.getElementById('bring-status').textContent"), 'Reading the file. This can take a few seconds.');
      await mouseClick('bring-back');
      assert.equal(await which(), 'bring in', 'Back cannot be pressed while the file is read');
      await askHidden(); // a lock asked for: nothing is unlocked, so it does nothing when it runs
      await releaseRead(NOTEBOOK_NAME);
      await readSettled(NOTEBOOK_NAME);
      await stopHolding();
      assert.equal(await which(), 'unlock');
      assert.ok(await page.eval("!!document.getElementById('bring-note')"));
      assert.equal(await page.eval(warns), false, 'nothing unsaved, nothing in flight');
      await unlockPw(PW2);
      assert.match(await peopleText(), /Opal Example/);
    });

    await sub('step 6b item 2 (late reads): a read that lands after the person has left the screen (a browser without inert: Back, then "Start a new notebook") changes nothing and draws nothing; no notebook can be made while it is in flight', async () => {
      const a = await notebookFile('LATE2', 'Pia Example', PW2);
      await toBringScreen(blankCopy('LATE2').url + '#route=download');
      await holdReads();
      await pick(a.path);
      await page.waitFor('window.__reading.includes(' + J(NOTEBOOK_NAME) + ')');
      await page.click('bring-back'); // el.click() is not stopped by inert: an older browser without it
      assert.equal(await which(), 'start');
      await page.click('start-new');
      assert.equal(await which(), 'create form');
      await page.eval("(() => { const a = document.getElementById('pw1'), b = document.getElementById('pw2'); a.value = b.value = " + J(PW) + "; a.form.requestSubmit(); })()");
      assert.equal(await which(), 'create form', 'no notebook is made while the read is in flight');
      await releaseRead(NOTEBOOK_NAME);
      await readSettled(NOTEBOOK_NAME);
      await stopHolding();
      assert.equal(await which(), 'create form', 'the late read did not draw over the create form');
      assert.equal(await page.eval("!!document.getElementById('bring-note')"), false);
      // The person carries on: the notebook made now is theirs, with nothing of the other file.
      await page.eval("(() => { const a = document.getElementById('pw1'), b = document.getElementById('pw2'); a.value = b.value = " + J(PW) + "; a.form.requestSubmit(); })()");
      await page.waitFor("!!document.getElementById('rk')", 120000);
      await page.click('rk-done');
      await page.click('rk-continue');
      await skipWalk();
      assert.equal(await page.eval("!!document.getElementById('brought-in')"), false);
      assert.doesNotMatch(await peopleText(), /Pia Example/);
    });

    await sub('step 6b item 2 (late reads): a second pick is never confused with the first: the latest pick wins, whichever read lands first', async () => {
      for (const order of ['later lands first', 'earlier lands first']) {
        const a = await notebookFile('PICK A', 'Ada Pick Example', PW2);
        const b = await notebookFile('PICK B', 'Bea Pick Example', PW);
        // Two different names, so each read can be held and let go on its own.
        const pa = join(dirname(a.path), 'A ' + NOTEBOOK_NAME), pb = join(dirname(b.path), 'B ' + NOTEBOOK_NAME);
        copyFileSync(a.path, pa); copyFileSync(b.path, pb);
        await toBringScreen(blankCopy('PICK').url + '#route=download');
        await holdReads();
        await pick(pa);
        await page.waitFor('window.__reading.includes(' + J('A ' + NOTEBOOK_NAME) + ')');
        await pick(pb); // the file box is inert, but the file can still be set on it from outside
        await page.waitFor('window.__reading.includes(' + J('B ' + NOTEBOOK_NAME) + ')');
        if (order === 'later lands first') {
          await releaseRead('B ' + NOTEBOOK_NAME);
          await page.waitFor("!!document.getElementById('unlock-pw')", 60000);
          await releaseRead('A ' + NOTEBOOK_NAME);
          await readSettled('A ' + NOTEBOOK_NAME);
        } else {
          await releaseRead('A ' + NOTEBOOK_NAME);
          await page.waitFor('window.__done.includes(' + J('A ' + NOTEBOOK_NAME) + ')');
          assert.equal(await page.eval("document.getElementById('app').inert && document.getElementById('bring-file') ? 'waiting' : 'moved'"), 'waiting', 'the earlier read changed nothing and drew nothing');
          await releaseRead('B ' + NOTEBOOK_NAME);
          await readSettled('B ' + NOTEBOOK_NAME);
        }
        await stopHolding();
        assert.equal(await which(), 'unlock', order);
        await unlockPw(PW);
        assert.ok(await page.eval(MAIN_UP), order + ': the later file\'s password opens it');
        const ppl = await peopleText();
        assert.match(ppl, /Bea Pick Example/, order);
        assert.doesNotMatch(ppl, /Ada Pick Example/, order);
      }
    });

    await sub('step 6b items 1 and 4: by the direct route, a brought-in notebook is never written over the older file it came from; it is saved to a new file, or over the blank copy; a new notebook made in the blank copy saves on both routes as "Open Just In Case.html"', async () => {
      const a = await notebookFile('DIRECT', 'Dee Example', PW2);
      const olderText = readFileSync(a.path, 'utf8');
      const bc = blankCopy('DIRECT');
      await toBringScreen(bc.url);
      assert.equal(await page.eval("document.getElementById('route').dataset.route"), 'direct');
      await pick(a.path);
      await page.waitFor(BRING_OUTCOME, 60000);
      await unlockPw(PW2);
      // The person picks the older file itself in the Save box: refused, left as it is.
      await installDrive(olderText);
      await page.click('save');
      await page.waitFor("!!document.getElementById('notice') && !document.getElementById('app').inert", 60000);
      assert.equal(await noticeText(), OLDER_MSG);
      assert.equal(await driveText(), olderText, 'the older file is unchanged');
      assert.equal(await page.eval('window.__writes'), 0);
      assert.equal(await page.eval("document.getElementById('brought-in').textContent"), BROUGHT_LINE, 'still not saved');
      // A new file: written.
      await installDrive('');
      await page.click('save');
      await page.waitFor("/^Saved to/.test(document.getElementById('save-state').textContent)", 60000);
      assert.match(await noticeText(), /Your notebook is now in this newer copy, saved as "Open Just In Case\.html"\. Check that it opens: close this page, double-click that file and unlock it\. Only then replace or delete the old one\./);
      assert.equal(await opens(await driveText(), { password: PW2 }), 'opened');
      assert.equal(core.readVault(vaultOf(await driveText())).header.vaultId, core.readVault(a.vault).header.vaultId);
      assert.equal(await page.eval("!!document.getElementById('brought-in')"), false);
      // Over the blank copy itself: written too (the check goes by what is in the file, not its name).
      await toBringScreen(bc.url);
      await pick(a.path);
      await page.waitFor(BRING_OUTCOME, 60000);
      await unlockPw(PW2);
      await installDrive(readFileSync(DIST_HTML, 'utf8'));
      await page.click('save');
      await page.waitFor("/^Saved to/.test(document.getElementById('save-state').textContent)", 60000);
      assert.equal(await opens(await driveText(), { password: PW2 }), 'opened');
      // A new notebook made in the blank copy, direct route: the Save box suggests "Open Just In Case.html".
      await page.goto(bc.url);
      await page.waitFor("!!document.getElementById('start-new')");
      await page.click('start-new');
      await page.type('pw1', PW);
      await page.type('pw2', PW, true);
      await page.waitFor("!!document.getElementById('rk')", 120000);
      await page.click('rk-done');
      await page.click('rk-continue');
      await skipWalk();
      await installDrive('');
      await page.eval('(() => { window.__suggested = []; const sp = window.showSaveFilePicker; window.showSaveFilePicker = (o) => { window.__suggested.push(o && o.suggestedName); return sp(o); }; })()');
      await page.click('save');
      await page.waitFor("/^Saved to/.test(document.getElementById('save-state').textContent)", 60000);
      assert.deepEqual(await page.eval('window.__suggested'), [NOTEBOOK_NAME]);
      assert.equal(await opens(await driveText(), { password: PW }), 'opened');
      // (The download route's name is checked in freshNotebook: "Open Just In Case.html".)
      assert.equal(sha(readFileSync(a.path)), sha(Buffer.from(olderText)), 'the older file on disk was never touched');
    });

    await sub('step 6 item 3: one part on screen at a time, with Previous and Next at its foot; the menu marks where you are and still shows each part\'s checklist state', async () => {
      assert.ok(sampleNb, 'needs the notebook made above');
      await page.goto(sampleNb.url + '#route=download');
      await unlockPw(PW);
      const parts = nbMod.ALL_PARTS;
      const want = nbMod.checklist((await savedData(sampleNb.file, PW)).data);
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        assert.deepEqual(await page.eval("[...document.querySelectorAll('#content section.part')].map(e => e.id)"), [p.key + '-section'], 'only ' + p.title + ' is on screen');
        assert.deepEqual(await page.eval("[...document.querySelectorAll('#parts-menu [aria-current]')].map(e => e.id + '=' + e.getAttribute('aria-current'))"), ['go-' + p.key + '=page'], 'the menu marks ' + p.title);
        assert.equal(await page.eval('document.title'), p.title + ' - Just In Case');
        assert.equal(await page.eval("document.getElementById('part-nav').getAttribute('aria-label')"), 'Previous and next part');
        assert.equal(await page.eval("(document.getElementById('prev-part') || {}).textContent || null"), i > 0 ? 'Previous: ' + parts[i - 1].title : null);
        assert.equal(await page.eval("(document.getElementById('next-part') || {}).textContent || null"), i < parts.length - 1 ? 'Next: ' + parts[i + 1].title : null);
        // Each part's checklist state, in words, in the menu.
        const row = want.parts.find((x) => x.key === p.key);
        const words = row.total === 1 ? { filled: 'Filled in', none: 'Marked "none"', todo: 'Not done yet' }[row.rows[0].state] : (row.filled + row.none) + ' of ' + row.total + ' done';
        assert.equal(await page.eval('document.querySelector(' + J('#go-' + p.key + ' .menu-state') + ').textContent'), words, p.key + ' state in the menu');
        if (p.key === 'money') await shoot('20-part-money');
        if (i < parts.length - 1) {
          await page.click('next-part');
          assert.equal(await focused(), parts[i + 1].key + '-h', 'Next puts the focus on the next part\'s heading');
        }
      }
      await page.click('prev-part');
      assert.equal(await focused(), parts[parts.length - 2].key + '-h');
      // The checklist and the first steps are marked too, and the parts are not.
      await page.click('go-checklist');
      assert.deepEqual(await page.eval("[...document.querySelectorAll('#parts-menu [aria-current]')].map(e => e.id)"), ['go-checklist']);
      await page.click('go-start');
      await page.waitFor("!!document.getElementById('start-section')");
    });

    await sub('step 6 item 3: on a narrow screen the menu folds behind a "Parts of the notebook" button, so the part starts on the first screen; it opens, says where you are, and closes when a part is chosen', async () => {
      assert.ok(sampleNb, 'needs the notebook made above');
      await page.goto(sampleNb.url + '#route=download');
      await unlockPw(PW);
      await showPart('money');
      for (const [w, hgt] of [[390, 844], [360, 740]]) {
        await page.size(w, hgt);
        await page.eval('window.scrollTo(0, 0)');
        const s = await page.eval(`(() => { const t = document.getElementById('menu-toggle'), b = document.getElementById('menu-body'), h2 = document.getElementById('money-h');
          return { toggle: t.getClientRects().length > 0, expanded: t.getAttribute('aria-expanded'), body: b.getClientRects().length > 0, where: t.textContent, h2Bottom: h2.getBoundingClientRect().bottom, height: innerHeight }; })()`);
        assert.equal(s.toggle, true, w + ': the Parts button shows');
        assert.equal(s.expanded, 'false');
        assert.equal(s.body, false, w + ': the menu is folded away');
        assert.equal(s.where, 'Parts of the notebookYou are in: Money'); // two lines on screen; its spoken name has a comma (below)
        assert.ok(s.h2Bottom <= s.height, w + 'x' + hgt + ': the part\'s heading is on the first screen (' + Math.round(s.h2Bottom) + ' of ' + s.height + ')');
      }
      await page.size(390, 844);
      await page.click('menu-toggle');
      assert.equal(await page.eval("document.getElementById('menu-toggle').getAttribute('aria-expanded')"), 'true');
      assert.equal(await page.eval("document.getElementById('menu-body').getClientRects().length > 0"), true);
      assert.equal(await page.eval("document.getElementById('go-money').getAttribute('aria-current')"), 'page');
      await page.click('go-pets');
      assert.equal(await focused(), 'pets-h');
      assert.equal(await page.eval("document.getElementById('menu-body').getClientRects().length"), 0, 'closed again');
      assert.equal(await page.eval("document.getElementById('menu-toggle').getAttribute('aria-expanded')"), 'false');
      // Wide: no Parts button; the menu is always there, beside the page.
      await page.size(1280, 800);
      assert.equal(await page.eval("document.getElementById('menu-toggle').getClientRects().length"), 0);
      assert.equal(await page.eval("document.getElementById('menu-body').getClientRects().length > 0"), true);
    });

    await sub('step 6 item 3: an open form with typed text is never thrown away by moving to another part: the page asks first and keeps what was typed; Save and other redraws keep it too; a form with nothing changed just closes', async () => {
      assert.ok(sampleNb, 'needs the notebook made above');
      await page.goto(sampleNb.url + '#route=download');
      await unlockPw(PW);
      await showPart('people');
      await page.click('add-person');
      await page.type('p-name', 'Una Example (made up)');
      await page.type('p-phone', '555-0177');
      for (const away of ['go-money', 'next-part', 'go-checklist', 'print-all', 'change-pw']) {
        await page.click(away);
        assert.ok(await page.eval("!!document.getElementById('people-section')"), away + ': still on People');
        assert.ok(await page.eval("!!document.getElementById('leave-box')"), away + ': the page asks first');
        assert.equal(await page.eval("document.querySelectorAll('#leave-box').length"), 1);
        assert.equal(await focused(), 'leave-back', away + ': the focus is on "Go back to the change"');
        assert.equal(await page.eval("document.getElementById('p-name').value"), 'Una Example (made up)', away + ': what was typed is kept');
      }
      await page.waitFor("/not finished/.test(document.getElementById('announce').textContent)");
      await shootAt('24-leave-box', 'leave-box');
      await page.click('leave-back');
      assert.equal(await page.eval("!!document.getElementById('leave-box')"), false);
      assert.equal(await focused(), 'p-category', 'back in the form, at its first field');
      assert.deepEqual(await page.eval("[document.getElementById('p-name').value, document.getElementById('p-phone').value]"), ['Una Example (made up)', '555-0177']);
      // Save (a redraw of the same page) keeps the open form and what was typed.
      const dl = await browser.expectDownload(newDir());
      await page.click('save');
      await page.waitFor("/Saved a new copy/.test(document.getElementById('save-state').textContent)", 120000);
      await dl.done;
      assert.deepEqual(await page.eval("[document.getElementById('p-name') && document.getElementById('p-name').value, document.getElementById('p-phone') && document.getElementById('p-phone').value]"), ['Una Example (made up)', '555-0177'], 'Save kept the form');
      assert.equal(await focused(), 'save');
      // Thrown away only on purpose.
      await page.click('go-money');
      await page.click('leave-discard');
      assert.ok(await page.eval("!!document.getElementById('money-section')"));
      assert.equal(await focused(), 'money-h');
      assert.doesNotMatch(await peopleText(), /Una Example/);
      // A form with nothing changed is just closed.
      await page.click('add-person');
      await page.click('go-money');
      assert.ok(await page.eval("!!document.getElementById('money-section')"), 'moved without asking');
      // Opening another form while one holds changes asks too.
      await showPart('people');
      const [first] = await cardIds('people');
      await page.click('edit-' + first);
      await setValue('p-notes', 'A change not yet finished.');
      await page.click('add-person');
      assert.ok(await page.eval("!!document.getElementById('leave-box')"));
      await page.click('leave-discard');
      assert.equal(await focused(), 'p-name', 'the new form is open');
      await page.click('p-cancel');
      assert.doesNotMatch(await peopleText(), /A change not yet finished/);
      // The lock does not depend on the part showing: unsaved changes made on one part are kept, locked, from any other.
      await addPerson('Vic Example');
      await showPart('pets');
      await page.click('lock');
      await page.waitFor("!!document.getElementById('pending-note')");
      await unlockPw(PW);
      assert.match(await peopleText(), /Vic Example/);
      assert.match(await page.eval("document.getElementById('save-state').textContent"), /not saved yet/);
    });

    // ---- Step 6c: the opening walkthrough (builds/BUILD_PLAN.md, step 6c items 1 to 5; content in
    // docs/walkthrough-quiz.md). Every expected set of rows comes from the same pure function in Node
    // (nbMod.setAsideRows), and every stored value is read back from the saved file in Node.
    const READY = 'Your notebook is ready. Nothing is on the flash drive until you press Save.';
    const walkStep = () => page.eval("(document.getElementById('walk-step') || {}).textContent || ''");
    const stepIs = (n) => n > 9 ? "!!document.getElementById('walk-apply')" : "(document.getElementById('walk-step') || {}).textContent === " + J('Step ' + n + ' of 9');
    // A new notebook made in a blank copy, up to the walkthrough's first screen.
    const newToWalk = async (label) => {
      const b = blankCopy(label);
      await page.goto(b.url + '#route=download');
      await page.waitFor("!!document.getElementById('start-new')");
      await page.click('start-new');
      await page.type('pw1', PW);
      await page.type('pw2', PW, true);
      await page.waitFor("!!document.getElementById('rk')", 120000);
      await page.click('rk-done');
      await page.click('rk-continue');
      await page.waitFor("!!document.getElementById('walk-start')", 60000);
      return b;
    };
    // On question screen n: tick exactly these facts (or pick that one choice; none for no pick), then press the button.
    const setTicks = (ticks) => page.eval(`(() => { const t = ${J(ticks)}; for (const b of document.querySelectorAll('#walk-set input')) {
      const want = b.type === 'radio' ? t.includes(b.value) : t.includes(b.dataset.fact);
      if (b.type === 'radio') { if (want && !b.checked) b.click(); else if (!want && b.checked) b.checked = false; } else if (b.checked !== want) b.click(); } })()`);
    const answer = async (n, ticks, button = 'walk-next', to = n + 1) => {
      assert.equal(await walkStep(), 'Step ' + n + ' of 9');
      if (ticks) await setTicks(ticks);
      await page.click(button);
      await page.waitFor(stepIs(to));
    };
    const ticked = () => page.eval("[...document.querySelectorAll('#walk-set input:checked')].map(b => b.dataset.fact || b.value)");
    // The answers a list of ticks per screen gives: ticked yes, not ticked no; the pick-one screen's choice.
    const answersOf = (ticks) => {
      const a = {};
      nbMod.WALK_SCREENS.forEach((s, i) => {
        if (ticks[i] === null) return; // "Not sure"
        for (const f of s.facts) a[f.key] = ticks[i].includes(f.key) ? 'yes' : 'no';
      });
      return a;
    };
    // The made-up person: rents, has children, a pet, a car (and a car loan), a pension; no investments, no spouse.
    const PERSON = [['children', 'pets'], ['rents'], ['vehicle'], ['pension'], ['carLoan'], ['lifeIns', 'medicare'], ['socialSecurity'], ['will', 'poaMoney', 'poaHealth'], ['socialMedia', 'cloud', 'tv']];
    const PERSON_ANSWERS = answersOf(PERSON);
    const ALL_ROWS = nbMod.checklist(nbMod.emptyData()).parts.flatMap((p) => p.rows.map((r) => r.id));
    // The result screen's "You said you do not have these", as Node says it should read.
    const goneLines = (rows) => nbMod.checklist(nbMod.emptyData()).parts.map((p) => {
      const drop = p.rows.filter((r) => rows.includes(r.id));
      if (!drop.length) return null;
      return p.title + (drop.length === 1 && drop[0].label === p.title ? '' : ': ' + drop.map((r) => r.label).join(', '));
    }).filter(Boolean);
    const shownRows = () => page.eval("[...document.querySelectorAll('#checklist .check-rows:not(.aside-rows) [data-row]')].map(e => e.dataset.row)");
    const asideRows = () => page.eval("[...document.querySelectorAll('#checklist .aside-rows [data-row]')].map(e => e.dataset.row)");
    const rowState = (id) => page.eval('(() => { const r = document.querySelector(' + J('#checklist [data-row="' + id + '"]') + '); return r ? r.className.replace("check-row ", "") + (r.closest(".aside-rows") ? " aside" : "") : "missing"; })()');
    const nextThrough = async (from, to) => { for (let n = from; n <= to; n++) await answer(n, null); };
    let walkNb = null;

    await sub('step 6c items 1 and 2: a new notebook opens the walkthrough after its recovery key page; a full run answering all nine screens (a made-up person who rents, has a car, a pet, a pension, no investments) sets aside exactly the rows the rule gives, only after "That is right"', async () => {
      const b = await newToWalk('WALK FULL');
      assert.equal(await focused(), 'walk-h', 'the focus is on the first screen\'s heading');
      assert.equal(await page.eval("document.getElementById('walk-h').textContent"), 'A few questions first');
      assert.equal(await page.eval("document.getElementById('walk-lead').textContent"), 'About three minutes. They let the notebook leave out what you do not have.');
      assert.deepEqual(await page.eval("[...document.querySelectorAll('#app button')].map(b => b.textContent)"), ['Start', 'Skip, show me everything']);
      await shoot('32-walk-intro');
      await page.click('walk-start');
      for (let n = 1; n <= 9; n++) {
        await page.waitFor(stepIs(n));
        const sc = nbMod.WALK_SCREENS[n - 1];
        assert.equal(await focused(), 'walk-h', 'step ' + n + ': the focus is on the heading');
        assert.equal(await page.eval("document.getElementById('walk-h').textContent"), 'Step ' + n + ' of 9: ' + sc.title, 'the heading says the step and the screen');
        assert.equal(await page.eval("document.title"), 'Step ' + n + ' of 9: ' + sc.title + ' - Just In Case');
        assert.equal(await page.eval("document.querySelector('#walk-set legend').textContent"), sc.pick ? 'Pick one' : 'Tick what you have');
        const labels = await page.eval("[...document.querySelectorAll('#walk-set label')].map(l => l.textContent)");
        const cap = (t) => t[0].toUpperCase() + t.slice(1);
        assert.deepEqual(labels, sc.facts.map((f) => cap(f.label)).concat(sc.pick ? [cap(sc.neither)] : []), 'the labels of the page, word for word');
        assert.deepEqual(await page.eval("[...document.querySelectorAll('#walk-set input')].map(i => i.type + ':' + (i.labels[0] && i.labels[0].htmlFor === i.id))"),
          labels.map(() => (sc.pick ? 'radio' : 'checkbox') + ':true'), 'real tick boxes (radio buttons on the pick-one screen), each with its label');
        assert.deepEqual(await page.eval("[...document.querySelectorAll('.walk-actions button')].map(b => b.id + ':' + b.textContent)"), ['walk-back:Back', 'walk-next:Next', 'walk-notsure:Not sure, ask me later']);
        if (n === 3) { await setTicks(PERSON[2]); await shoot('33-walk-step3'); }
        await answer(n, PERSON[n - 1]);
      }
      assert.equal(await focused(), 'walk-h');
      assert.equal(await page.eval("document.getElementById('walk-h').textContent"), 'Is this right?');
      const expected = nbMod.setAsideRows(PERSON_ANSWERS, nbMod.emptyData());
      for (const id of ['money/Investment or brokerage account', 'property/Main home', 'people/Spouse or partner', 'insurance/Home']) assert.ok(expected.includes(id), 'set aside: ' + id);
      for (const id of ['money/Pension', 'debts/Car loan', 'insurance/Auto', 'insurance/Renters', 'pets', 'insurance/Pet', 'property/Vehicle', 'debts/Lease or rental agreement']) assert.ok(!expected.includes(id), 'kept: ' + id);
      assert.deepEqual(await page.eval("[...document.querySelectorAll('#walk-gone-list > li')].map(l => l.textContent)"), goneLines(expected), 'the result lists exactly what the rule sets aside');
      assert.deepEqual(await page.eval("[...document.querySelectorAll('#app h2')].map(h => h.textContent)"), ['These apply to you', 'You said you do not have these']);
      const kept = await page.eval("document.getElementById('walk-keep-list').innerText");
      for (const s of ['Start here', 'About me', 'Wishes', 'Money: Checking account, Savings account, Certificate of deposit, Credit card, Pension', 'Pets']) assert.ok(kept.includes(s), 'applies: ' + s);
      await shoot('34-walk-result');
      await page.click('walk-apply');
      await page.waitFor(MAIN_UP);
      assert.equal(await focused(), 'next-card-h', 'the focus lands on the "Next:" card');
      assert.equal(await page.eval("document.getElementById('next-card-h').textContent"), 'Next: Start here');
      assert.equal(await page.eval("document.getElementById('next-go').textContent"), 'Go to Start here');
      assert.match(await noticeText(), new RegExp('^' + READY.replace(/\./g, '\\.') + ' ' + expected.length + ' kinds are set aside, marked "none": you said you do not have them\\.'));
      await shoot('35-walk-next-card');
      await page.click('next-go');
      assert.equal(await focused(), 'write-start', '"Go to Start here" goes to its "Write here"');
      // The checklist: only the rows that apply; the rest folded under "Set aside" with Show.
      await page.click('go-checklist');
      assert.deepEqual(await asideRows(), expected);
      assert.deepEqual(await shownRows(), ALL_ROWS.filter((id) => !expected.includes(id)));
      const applies = ALL_ROWS.length - expected.length;
      assert.equal(await page.eval("document.getElementById('checklist-done').textContent"), '0 of ' + applies + ' done');
      assert.equal(await page.eval("document.querySelector('#go-checklist .menu-state').textContent"), '0 of ' + applies + ' done');
      assert.match(await page.eval("document.getElementById('checklist-counts').textContent"), new RegExp('Set aside: ' + expected.length + '\\.$'));
      const moneyAside = expected.filter((id) => id.startsWith('money/')).length;
      assert.equal(await page.eval("document.getElementById('aside-text-money').textContent"), 'Set aside: ' + moneyAside + ' kinds you said you do not have');
      assert.equal(await page.eval("document.getElementById('aside-list-money').hidden"), true, 'folded');
      assert.equal(await page.eval("document.getElementById('aside-show-money').getAttribute('aria-expanded')"), 'false');
      await page.click('aside-show-money');
      assert.equal(await page.eval("document.getElementById('aside-list-money').hidden"), false, 'Show unfolds it');
      assert.deepEqual(await page.eval("[document.getElementById('aside-show-money').textContent, document.getElementById('aside-show-money').getAttribute('aria-expanded'), document.getElementById('aside-show-money').getAttribute('aria-label')]"),
        ['Hide', 'true', 'Hide the ' + moneyAside + ' kinds set aside in Money']);
      assert.equal(await page.eval("document.querySelector('[data-row=\"money/Annuity\"] .check-state').textContent"), 'Marked "none"', 'a set-aside row says in words that it is "none"');
      await shootAt('36-walk-checklist-narrowed', 'check-money');
      // Every dropdown still offers every kind.
      await showPart('money');
      await page.click('add-money');
      assert.deepEqual(await page.eval("[...document.getElementById('m-category').options].map(o => o.value).slice(1)"), nbMod.CARD_SECTIONS.find((s) => s.key === 'money').categories);
      await page.click('m-cancel');
      // The part itself says what is set aside, in words for whoever reads it.
      assert.equal(await page.eval("document.getElementById('aside-note-money').textContent"),
        'Set aside (the owner said there is none): ' + expected.filter((id) => id.startsWith('money/')).map((id) => id.slice(6)).join(', ') + '.');
      assert.equal(await page.eval("document.getElementById('go-walk').textContent"), 'Change my answers');
      assert.equal(await page.eval("!!document.getElementById('menu-aside')"), false, 'no part is wholly set aside for this person');
      // Print a paper copy: every part, the set-aside kinds listed as "None: ..." per part.
      const printed = await paperText();
      for (const p of nbMod.ALL_PARTS) assert.ok(printed.includes('\n' + p.title + '\n'), 'printed part: ' + p.title);
      assert.ok(printed.includes('None: ' + expected.filter((id) => id.startsWith('money/')).map((id) => id.slice(6)).join(', ') + '. The owner said there is none of these.'), 'printed: the set-aside kinds of Money');
      assert.ok(printed.includes('None: Main home, Other property or land, Boat or recreational vehicle'), 'printed: the set-aside kinds of Home and property');
      await page.click('print-back');
      await page.waitFor(MAIN_UP);
      // Save, reopen: the answers and the marks are kept; unlocking never shows the walkthrough.
      const saved = await saveByDownload();
      const file = join(b.drive, NOTEBOOK_NAME);
      copyFileSync(saved.path, file);
      const { data } = await savedData(file, PW);
      assert.deepEqual(data.walkthrough, { state: 'finished', answers: PERSON_ANSWERS });
      assert.deepEqual(data.walkthroughNone, expected);
      assert.deepEqual(data.none, expected);
      assert.deepEqual(nbMod.normalizeData(data), data);
      const url = pathToFileURL(file).href;
      await page.goto(url + '#route=download');
      await unlockPw(PW);
      assert.equal(await page.eval("!!document.getElementById('walk-h') || !!document.getElementById('walk-start')"), false, 'unlocking a notebook never shows the walkthrough');
      assert.equal(await page.eval("document.getElementById('go-walk').textContent"), 'Change my answers');
      assert.equal(await page.eval("document.getElementById('next-card-h').textContent"), 'Next: Start here');
      await page.click('go-checklist');
      assert.deepEqual(await asideRows(), expected, 'reopened: the same rows set aside');
      walkNb = { url, file, expected };
    });

    await sub('step 6c items 3 and 4: "Change my answers" opens the walkthrough with the earlier answers filled in; flipping one fact sets its rows aside (a part wholly set aside moves under "Not for you", still reachable) and back; a hand-set mark survives; an entry prevents a mark', async () => {
      assert.ok(walkNb, 'needs the notebook made above');
      await page.goto(walkNb.url + '#route=download');
      await unlockPw(PW);
      await page.click('go-checklist');
      // Two hand-set marks: one on a row the walkthrough never decides, one on a row it does (Pension, which applies).
      for (const id of ['money/Checking account', 'money/Pension']) {
        await page.click(await page.eval('document.querySelector(' + J('[data-row="' + id + '"] .none-row') + ').id'));
        assert.equal(await rowState(id), 'state-none', id + ' marked by hand');
      }
      // An entry of a set-aside kind (from its row in the fold): it is filled in, and no longer the walkthrough's mark.
      await page.click('aside-show-money');
      await page.click(await page.eval("document.querySelector('[data-row=\"money/Annuity\"] .add-row').id"));
      assert.equal(await page.eval("document.getElementById('m-category').value"), 'Annuity');
      await page.type('m-institution', 'Example Annuity Company');
      await page.click('m-done');
      await page.waitFor("!document.getElementById('m-done')");
      await page.click('go-checklist');
      assert.equal(await rowState('money/Annuity'), 'state-filled', 'written beats "none"');
      // Change my answers: the earlier answers are filled in.
      await page.click('go-walk');
      await page.waitFor("!!document.getElementById('walk-start')");
      assert.equal(await focused(), 'walk-h');
      assert.ok(await page.eval("!!document.getElementById('walk-earlier')"), 'it says the earlier answers are filled in');
      assert.deepEqual(await page.eval("[...document.querySelectorAll('#app button')].map(b => b.textContent)"), ['Start', 'Back to the notebook'], 'no Skip once a notebook is in use');
      await page.click('walk-start');
      await page.waitFor(stepIs(1));
      assert.deepEqual(await ticked(), ['children', 'pets']);
      await answer(1, ['children']); // no pets now
      assert.deepEqual(await ticked(), ['rents']);
      await nextThrough(2, 3);
      assert.deepEqual(await ticked(), ['pension']);
      await answer(4, []); // no pension now either: Pension is hand-set and must stay so
      await nextThrough(5, 9);
      const answers1 = Object.assign({}, PERSON_ANSWERS, { pets: 'no', pension: 'no' });
      const lines = await page.eval("[...document.querySelectorAll('#walk-gone-list > li')].map(l => l.textContent)");
      assert.ok(lines.includes('Pets'), 'the whole of Pets would be set aside');
      await page.click('walk-apply');
      await page.waitFor(MAIN_UP);
      // Pets: at the end of the menu under "Not for you", still reachable.
      assert.equal(await page.eval("document.getElementById('menu-not-for-you').textContent"), 'Not for you');
      assert.deepEqual(await page.eval("[...document.querySelectorAll('#menu-aside .menu-item')].map(b => b.id + ', ' + b.querySelector('.menu-state').textContent)"), ['go-pets, Set aside']);
      assert.equal(await page.eval("[...document.querySelectorAll('#parts-menu .menu-item:not(.menu-plain)')].pop().id"), 'go-pets', 'the last part in the menu (the words-only "Keeping it safe" under Help comes after the parts)');
      await page.click('go-pets');
      assert.equal(await focused(), 'pets-h');
      assert.equal(await page.eval("document.getElementById('aside-note-pets').textContent"), 'Set aside: the owner said there is none.');
      await page.click('go-checklist');
      assert.equal(await rowState('pets'), 'state-none aside');
      assert.equal(await rowState('insurance/Pet'), 'state-none aside');
      assert.equal(await rowState('money/Pension'), 'state-none', 'the hand-set mark is kept as it was: the owner\'s, not folded away');
      assert.equal(await rowState('income/Pension payments'), 'state-none aside', 'the walkthrough marks the row the owner did not');
      assert.equal(await rowState('money/Annuity'), 'state-filled', 'a row with an entry is never set aside');
      assert.equal(await rowState('money/Checking account'), 'state-none');
      assert.equal(await page.eval("document.querySelector('#check-pets-h .check-count').textContent"), ' Set aside');
      // And back: pets and the pension again.
      await page.click('go-walk');
      await page.click('walk-start');
      await page.waitFor(stepIs(1));
      assert.deepEqual(await ticked(), ['children']);
      await answer(1, ['children', 'pets']);
      await nextThrough(2, 3);
      await answer(4, ['pension']);
      await nextThrough(5, 9);
      await page.click('walk-apply');
      await page.waitFor(MAIN_UP);
      assert.equal(await page.eval("!!document.getElementById('menu-aside')"), false, 'Pets is back among the parts');
      await page.click('go-checklist');
      assert.equal(await rowState('pets'), 'state-todo');
      assert.equal(await rowState('insurance/Pet'), 'state-todo');
      assert.equal(await rowState('income/Pension payments'), 'state-todo', 'the walkthrough\'s mark comes off');
      assert.equal(await rowState('money/Pension'), 'state-none', 'the hand-set mark is never removed');
      // The entry deleted: the row is not done (its mark was dropped when it was written), never "none" again by itself.
      await showPart('money');
      const [annuityId] = await page.eval("[...document.querySelectorAll('#money-list > li[data-id]')].filter(l => l.innerText.includes('Example Annuity Company')).map(l => l.dataset.id)");
      await page.click('del-' + annuityId);
      await page.click('confirm-del-' + annuityId);
      await page.click('go-checklist');
      assert.equal(await rowState('money/Annuity'), 'state-todo');
      const saved = await saveByDownload();
      const { data } = await readWhole(vaultOf(readFileSync(saved.path, 'utf8')), { password: PW });
      const want = nbMod.setAsideRows(PERSON_ANSWERS, nbMod.normalizeData({ money: [{ id: 'x', category: 'Annuity', institution: 'x' }] }))
        .filter((id) => id !== 'money/Pension');
      assert.deepEqual(data.walkthrough, { state: 'finished', answers: PERSON_ANSWERS });
      assert.deepEqual(data.walkthroughNone, want, 'the walkthrough\'s marks: the rule, less the row with the entry at the time and the hand-set one');
      assert.ok(!data.walkthroughNone.includes('money/Annuity') && !data.walkthroughNone.includes('money/Pension'));
      assert.deepEqual(data.none.filter((id) => !data.walkthroughNone.includes(id)), ['money/Checking account', 'money/Pension'], 'the hand-set marks');
      assert.ok(answers1.pets === 'no');
    });

    await sub('step 6c item 1: "Not sure, ask me later" leaves that screen\'s kinds in; "Where you live" with nothing picked is not answered, "neither" answers both no; "Change an answer" goes back with the answers kept', async () => {
      await newToWalk('WALK NOT SURE');
      await page.click('walk-start');
      await page.waitFor(stepIs(1));
      await answer(1, null, 'walk-notsure');
      await answer(2, []); // nothing picked
      await nextThrough(3, 9);
      const notSure = Object.assign(answersOf([null, null, [], [], [], [], [], [], []]));
      assert.equal('spouse' in notSure || 'ownsHome' in notSure, false);
      let expected = nbMod.setAsideRows(notSure, nbMod.emptyData());
      for (const id of ['people/Spouse or partner', 'people/Child', 'people/Guardian for children or pets', 'pets', 'insurance/Pet', 'attachments/Marriage certificate',
        'property/Main home', 'insurance/Renters', 'debts/Home equity loan']) assert.ok(!expected.includes(id), 'kept: ' + id);
      assert.ok(expected.includes('attachments/Divorce papers'));
      assert.deepEqual(await page.eval("[...document.querySelectorAll('#walk-gone-list > li')].map(l => l.textContent)"), goneLines(expected));
      // Change an answer: back to the first screen, which says it was left as "Not sure".
      await page.click('walk-change');
      await page.waitFor(stepIs(1));
      assert.equal(await focused(), 'walk-h');
      assert.equal(await page.eval("(document.getElementById('walk-left') || {}).textContent"), 'Left as "Not sure" for now: these kinds stay in the notebook.');
      assert.deepEqual(await ticked(), []);
      await answer(1, null, 'walk-notsure');
      assert.deepEqual(await ticked(), [], 'nothing was picked');
      await answer(2, ['neither']);
      // Back keeps what was answered: neither is still picked.
      await page.click('walk-back');
      await page.waitFor(stepIs(2));
      assert.deepEqual(await ticked(), ['neither']);
      await nextThrough(2, 9);
      const withNeither = Object.assign({}, notSure, { ownsHome: 'no', rents: 'no' });
      expected = nbMod.setAsideRows(withNeither, nbMod.emptyData());
      for (const id of ['property/Main home', 'insurance/Renters', 'debts/Home equity loan']) assert.ok(expected.includes(id), 'neither: set aside ' + id);
      assert.deepEqual(await page.eval("[...document.querySelectorAll('#walk-gone-list > li')].map(l => l.textContent)"), goneLines(expected));
      await page.click('walk-apply');
      await page.waitFor(MAIN_UP);
      await page.click('go-checklist');
      assert.deepEqual(await asideRows(), expected);
      const saved = await saveByDownload();
      const { data } = await readWhole(vaultOf(readFileSync(saved.path, 'utf8')), { password: PW });
      assert.deepEqual(data.walkthrough, { state: 'finished', answers: withNeither }, 'the family facts are stored as not answered');
    });

    await sub('step 6c item 1: "Skip, show me everything" applies nothing: every kind shows, the menu offers the walkthrough, and it is never shown again on unlocking', async () => {
      const b = await newToWalk('WALK SKIP');
      await page.click('walk-skip');
      await page.waitFor(MAIN_UP);
      assert.equal(await noticeText(), READY);
      assert.equal(await page.eval("document.getElementById('go-walk').textContent"), 'Narrow it down: answer a few questions');
      assert.equal(await page.eval("document.getElementById('next-card-h').textContent"), 'Next: Start here');
      await page.click('go-checklist');
      assert.equal(await page.eval("document.querySelectorAll('.aside-fold').length"), 0, 'nothing folded away');
      assert.deepEqual(await shownRows(), ALL_ROWS);
      assert.equal(await page.eval("document.getElementById('checklist-done').textContent"), '0 of ' + ALL_ROWS.length + ' done');
      const saved = await saveByDownload();
      const file = join(b.drive, NOTEBOOK_NAME);
      copyFileSync(saved.path, file);
      const { data } = await savedData(file, PW);
      assert.deepEqual([data.walkthrough, data.walkthroughNone, data.none], [{ state: 'skipped', answers: {} }, [], []]);
      await page.goto(pathToFileURL(file).href + '#route=download');
      await unlockPw(PW);
      assert.equal(await page.eval("!!document.getElementById('walk-start')"), false);
      // The menu line opens it, with a way back that changes nothing.
      await page.click('go-walk');
      await page.waitFor("!!document.getElementById('walk-start')");
      await page.click('walk-cancel');
      await page.waitFor(MAIN_UP);
      assert.equal(await focused(), 'go-walk');
      assert.match(await page.eval("document.getElementById('save-state').textContent"), /No changes since it was unlocked/);
    });

    await sub('step 6c item 1: a lock in the middle of the walkthrough keeps the notebook and drops only the unfinished answers (nothing is applied before "That is right")', async () => {
      // A new notebook, locked on the result screen: the locked copy holds the notebook without any answer.
      await newToWalk('WALK LOCK');
      await page.click('walk-start');
      await page.waitFor(stepIs(1));
      for (let n = 1; n <= 9; n++) await answer(n, []);
      assert.ok((await page.eval("document.querySelectorAll('#walk-gone-list > li').length")) > 5, 'everything would be set aside');
      await hideTab();
      assert.ok(await page.eval("!!document.getElementById('pending-note')"), 'the new notebook is kept, locked');
      await unlockPw(PW);
      assert.equal(await page.eval("!!document.getElementById('walk-h')"), false, 'the walkthrough is not shown again');
      assert.equal(await page.eval("document.getElementById('go-walk').textContent"), 'Narrow it down: answer a few questions', 'its answers were dropped');
      assert.equal(await page.eval("!!document.getElementById('next-card')"), false);
      await page.click('go-checklist');
      assert.deepEqual(await shownRows(), ALL_ROWS, 'nothing was applied');
      // A notebook in use, with an unsaved change: a lock while the answers are being changed keeps the change and the earlier answers.
      assert.ok(walkNb, 'needs the notebook made above');
      await page.goto(walkNb.url + '#route=download');
      await unlockPw(PW);
      await addPerson('Lou Example');
      await page.click('go-walk');
      await page.click('walk-start');
      await page.waitFor(stepIs(1));
      await answer(1, ['spouse', 'children', 'pets']);
      await answer(2, ['ownsHome']);
      await page.eval("document.activeElement && document.activeElement.blur()");
      await hideTab();
      await unlockPw(PW);
      assert.match(await peopleText(), /Lou Example/, 'the unsaved change is kept');
      await page.click('go-checklist');
      assert.deepEqual(await asideRows(), walkNb.expected, 'the marks are as they were');
      await page.click('go-walk');
      await page.click('walk-start');
      await page.waitFor(stepIs(1));
      assert.deepEqual(await ticked(), ['children', 'pets'], 'the earlier answers, not the unfinished ones');
      await page.click('walk-back');
      await page.waitFor("!!document.getElementById('walk-cancel')");
      await page.click('walk-cancel');
      await page.waitFor(MAIN_UP);
    });

    await sub('step 6c item 6 (2.1.1, 2.4.3, 2.4.7, 4.1.2): the walkthrough works by keyboard alone; "Step 3 of 9" is in the heading that gets the focus; a visible focus ring', async () => {
      await newToWalk('WALK KEYS');
      const ring = () => page.eval("(() => { const s = getComputedStyle(document.activeElement); return s.outlineStyle === 'solid' && parseFloat(s.outlineWidth) >= 3; })()");
      const tabTo = async (id) => { for (let i = 0; i < 30; i++) { if (await focused() === id) return; await page.key('Tab', 9); } assert.fail('Tab never reached ' + id); };
      const space = async () => { await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' }); await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 }); };
      const arrowDown = async () => { await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 }); await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 }); };
      assert.equal(await focused(), 'walk-h');
      await page.key('Tab', 9);
      assert.equal(await focused(), 'walk-start', 'the first Tab from the heading');
      assert.ok(await ring());
      await page.key('Enter', 13);
      await page.waitFor(stepIs(1));
      assert.equal(await focused(), 'walk-h');
      await page.key('Tab', 9);
      assert.equal(await focused(), 'wf-spouse');
      assert.ok(await ring(), 'a tick box shows the focus ring');
      await page.key('Tab', 9);
      await page.key('Tab', 9);
      assert.equal(await focused(), 'wf-pets');
      await space();
      assert.deepEqual(await ticked(), ['pets'], 'Space ticks it');
      await tabTo('walk-next');
      await page.key('Enter', 13);
      await page.waitFor(stepIs(2));
      await page.key('Tab', 9);
      assert.equal(await focused(), 'wf-ownsHome', 'the radio buttons are one Tab stop');
      await arrowDown();
      assert.equal(await focused(), 'wf-rents');
      assert.deepEqual(await ticked(), ['rents'], 'the arrow keys pick');
      await tabTo('walk-next');
      assert.ok(await ring());
      await page.key('Enter', 13);
      await page.waitFor(stepIs(3));
      assert.equal(await page.eval("document.activeElement.textContent"), 'Step 3 of 9: Things you own', 'what a screen reader reads when the heading takes the focus');
      const axNodes = async () => { await page.send('Accessibility.enable'); return (await page.send('Accessibility.getFullAXTree')).nodes.filter((n) => !n.ignored); };
      const ax = (await axNodes()).find((n) => n.role && n.role.value === 'heading' && /Things you own/.test(n.name && n.name.value));
      assert.equal(ax && ax.name.value, 'Step 3 of 9: Things you own');
      const group = (await axNodes()).find((n) => n.role && n.role.value === 'group' && n.name && n.name.value === 'Tick what you have');
      assert.ok(group, 'the fieldset is a group named by its legend');
      for (let n = 3; n <= 9; n++) {
        await tabTo('walk-notsure');
        await page.key('Enter', 13);
        await page.waitFor(stepIs(n + 1));
        assert.equal(await focused(), 'walk-h');
      }
      await tabTo('walk-apply');
      assert.ok(await ring());
      await page.key('Enter', 13);
      await page.waitFor(MAIN_UP);
      assert.equal(await focused(), 'next-card-h');
      await page.key('Tab', 9);
      assert.equal(await focused(), 'next-go');
      assert.ok(await ring());
    });

    // ---- Step 6 item 4: accessibility (WCAG 2.2 AA as the yardstick), one subtest per item.
    // Every screen the page draws, visited in turn; check(name) returns what is wrong on that screen.
    let visitNb = null;
    const visitScreens = async (check) => {
      assert.ok(sampleNb, 'needs the notebook made above');
      visitNb = visitNb || await notebookFile('SCREENS', 'Vic Screens Example', PW2);
      const out = [];
      const at = async (name) => { for (const x of (await check(name)) || []) out.push(name + ': ' + x); };
      const drive = join(tmp, 'DRIVE SCREENS ' + (++fresh));
      mkdirSync(drive);
      copyFileSync(DIST_HTML, join(drive, BLANK_NAME));
      const blankUrl = pathToFileURL(join(drive, BLANK_NAME)).href + '#route=download';
      await page.goto(blankUrl);
      await page.waitFor("!!document.getElementById('start-new')");
      await at('start');
      // Step 6b: "I already have a notebook", a refusal, a brought-in notebook's unlock screen and its main screen.
      await page.click('start-bring');
      await page.waitFor("!!document.getElementById('bring-file')");
      await at('bring in');
      await page.setFiles('#bring-file', [DIST_HTML]);
      await page.waitFor("(document.getElementById('bring-error') || {}).textContent", 60000);
      await at('bring in, refused');
      await page.setFiles('#bring-file', [visitNb.path]);
      await page.waitFor("!!document.getElementById('unlock-pw')", 60000);
      await at('unlock a brought-in notebook');
      await unlockKey(visitNb.key);
      await page.waitFor(MAIN_UP);
      await at('main screen, brought in, not saved yet');
      await page.goto(blankUrl);
      await page.waitFor("!!document.getElementById('start-new')");
      await page.click('start-new');
      await page.waitFor("!!document.getElementById('pw1')");
      await page.type('pw1', 'too short');
      await page.type('pw2', 'too short', true);
      await page.waitFor("document.getElementById('create-error').textContent");
      await at('first run, with an error');
      await page.eval("document.getElementById('pw1').value = ''; document.getElementById('pw2').value = ''");
      await page.type('pw1', PW);
      await page.type('pw2', PW, true);
      await page.waitFor("!!document.getElementById('rk')", 60000);
      await at('recovery key');
      // Step 6c: the walkthrough's screens, its result, the first screen with the "Next:" card, and the
      // narrowed checklist with a set-aside list shown (every answer no, so Pets is "Not for you").
      await page.click('rk-done');
      await page.click('rk-continue');
      await page.waitFor("!!document.getElementById('walk-start')");
      await at('walkthrough: first screen');
      await page.click('walk-start');
      for (let n = 1; n <= 9; n++) {
        await page.waitFor("(document.getElementById('walk-step') || {}).textContent === " + J('Step ' + n + ' of 9'));
        if (n === 2) await page.click('wf-neither');
        await at('walkthrough: step ' + n);
        await page.click('walk-next');
      }
      await page.waitFor("!!document.getElementById('walk-apply')");
      await at('walkthrough: result');
      await page.click('walk-apply');
      await page.waitFor(MAIN_UP);
      await at('first screen with the Next card');
      await page.click('go-checklist');
      await page.click('aside-show-money');
      await at('checklist, narrowed, a set-aside list shown');
      await page.click('menu-toggle');
      await at('menu opened, with "Not for you"');
      await page.click('menu-toggle');
      await page.goto(sampleNb.url + '#route=download');
      await page.waitFor("!!document.getElementById('unlock-pw')");
      await page.type('unlock-pw', 'wrong horse battery staple', true);
      await page.waitFor("document.getElementById('unlock-error').textContent", 60000);
      await at('unlock, with an error');
      await page.click('toggle-key');
      await page.waitFor("!!document.getElementById('unlock-key')");
      await at('unlock with the recovery key');
      await page.click('toggle-key');
      await unlockPw(PW);
      for (const p of nbMod.ALL_PARTS) { await showPart(p.key); await at('part ' + p.key); }
      await showPart('about');
      await page.click('edit-about');
      await at('About me form');
      await page.click('ab-cancel');
      await showPart('online');
      await page.click('add-online');
      await at('online account form');
      await page.type('o-site', 'Example Site');
      await page.click('go-money');
      await page.waitFor("!!document.getElementById('leave-box')");
      await at('leave box');
      await page.click('leave-discard');
      await page.click('add-money');
      await page.click('m-done');
      await at('money form with an error');
      await page.click('m-cancel');
      await page.click('go-checklist');
      await at('checklist');
      await page.click('go-steps');
      await at('first steps');
      await setValue('search', 'example');
      await at('search results');
      await page.click('search-clear');
      await page.click('menu-toggle');
      await at('menu opened');
      await page.click('menu-toggle');
      await page.click('print-all');
      await page.waitFor("!!document.getElementById('print-go')");
      await at('print a paper copy, without passwords and numbers');
      await page.click('print-with');
      await at('print a paper copy, with everything, the box not ticked');
      await page.click('print-understand');
      await at('print a paper copy, with everything, the box ticked');
      await page.click('print-untick-all');
      await at('print a paper copy, nothing ticked');
      await page.click('print-back');
      await page.click('go-safe');
      await page.waitFor("!!document.getElementById('safe-h')");
      await at('keeping it safe');
      // Step 6e: the inner lock's form open (password, then recovery key, with an error), and the parts
      // with the sensitive entries shown. (The parts above were drawn with them locked; the brought-in
      // notebook above is version 1, so its main screen carries the earlier-lock line.)
      await showPart('online');
      await page.click('inner-open-top');
      await page.waitFor("!!document.getElementById('inner-ask')");
      await at('inner lock form');
      await page.type('inner-pw', 'wrong horse battery staple', true);
      await page.waitFor("(document.getElementById('inner-ask-error') || {}).textContent", 60000);
      await at('inner lock form, with an error');
      await page.click('inner-switch');
      await at('inner lock form, recovery key');
      await page.click('inner-switch');
      await page.type('inner-pw', PW, true);
      await page.waitFor("!document.getElementById('inner-ask')", 60000);
      for (const k of ['about', 'online', 'money', 'attachments']) { await showPart(k); await at('part ' + k + ', sensitive entries shown'); }
      await page.click('change-pw');
      await page.waitFor("!!document.getElementById('new-pw1')");
      await at('change password');
      await hideTab(); // this screen has no Lock button; hiding the page locks it
      await at('locked');
      return out;
    };
    const STRUCTURE = `(() => {
      const out = [];
      const vis = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
      const hs = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')].filter(vis).map((e) => +e.tagName[1]);
      const ones = hs.filter((l) => l === 1).length;
      if (ones !== 1) out.push(ones + ' h1');
      if (hs[0] !== 1) out.push('the first heading is h' + hs[0]);
      for (let i = 1; i < hs.length; i++) if (hs[i] > hs[i - 1] + 1) out.push('h' + hs[i - 1] + ' then h' + hs[i]);
      if (document.querySelectorAll('main').length !== 1) out.push(document.querySelectorAll('main').length + ' main');
      if (document.querySelector('main header, main footer, main #parts-menu, header main, nav main')) out.push('a landmark inside another');
      if (document.documentElement.lang !== 'en') out.push('lang "' + document.documentElement.lang + '"');
      if (!/^(.+ - )?Just In Case$/.test(document.title)) out.push('title "' + document.title + '"');
      return out;
    })()`;
    const axTree = async () => { await page.send('Accessibility.enable'); return (await page.send('Accessibility.getFullAXTree')).nodes.filter((n) => !n.ignored); };
    const INTERACTIVE = new Set(['button', 'checkbox', 'textbox', 'searchbox', 'combobox', 'link', 'radio', 'switch', 'slider', 'spinbutton', 'tab', 'menuitem', 'listbox', 'ListBoxOption']);
    const REFLOW = `(() => {
      const out = [];
      const W = document.documentElement.clientWidth;
      if (document.documentElement.scrollWidth > W + 1) out.push('the page is ' + document.documentElement.scrollWidth + 'px wide in ' + W);
      for (const el of document.querySelectorAll('#app *')) {
        // .inner-detail (step 6e) is hidden the same way as .visually-hidden on a phone: out of sight, still read out.
        if (el.closest('.visually-hidden, .inner-detail, .print-only, [hidden]') || !el.getClientRects().length) continue;
        const st = getComputedStyle(el);
        if (st.visibility === 'hidden') continue;
        const r = el.getBoundingClientRect();
        const name = el.tagName + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className ? '.' + el.className.split(' ').join('.') : '');
        if (r.right > W + 1 || r.left < -1) out.push('off the side: ' + name + ' ' + Math.round(r.left) + '..' + Math.round(r.right));
        if (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) continue;
        const clipX = /hidden|clip/.test(st.overflowX), clipY = /hidden|clip/.test(st.overflowY);
        if ((clipX && el.scrollWidth > el.clientWidth + 1) || (clipY && el.scrollHeight > el.clientHeight + 1)) out.push('clipped: ' + name);
        if (/auto|scroll/.test(st.overflowX) && el.scrollWidth > el.clientWidth + 1) out.push('scrolls sideways: ' + name);
      }
      return out;
    })()`;
    const TARGETS = `(() => {
      const out = [];
      for (const el of document.querySelectorAll('#app button, #app a[href], #app select, #app input, #app textarea')) {
        if (!el.getClientRects().length || el.closest('[hidden]') || el.classList.contains('visually-hidden') || getComputedStyle(el).visibility === 'hidden') continue;
        let r = el.getBoundingClientRect();
        // A tick box's (or radio button's) target is the box with its label (pressing either ticks it).
        if ((el.type === 'checkbox' || el.type === 'radio') && el.labels && el.labels[0]) { const l = el.labels[0].getBoundingClientRect(); r = { width: Math.max(r.width, l.width), height: Math.max(r.height, l.height) }; }
        if (r.width < 44 || r.height < 44) out.push((el.id || el.tagName) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
      }
      return out;
    })()`;
    const atSize = async (w, hgt, scale = 1) => page.send('Emulation.setDeviceMetricsOverride', { width: w, height: hgt, deviceScaleFactor: scale, mobile: w < 600 });

    await sub('step 6 item 4 (2.4.1): a skip link is the first Tab stop on the main screen; it shows when focused and moves the focus to the main content without changing the page address', async () => {
      await page.goto(sampleNb.url + '#route=download');
      await unlockPw(PW);
      await showPart('money');
      await fromTop();
      await page.key('Tab', 9);
      assert.equal(await focused(), 'skip');
      const r = await page.eval("(() => { const b = document.getElementById('skip').getBoundingClientRect(); return { top: b.top, h: b.height, text: document.getElementById('skip').textContent }; })()");
      assert.ok(r.top >= 0 && r.h >= 44, 'visible when focused: ' + J(r));
      assert.equal(r.text, 'Skip to the main content');
      const hash = await page.eval('location.hash');
      await page.key('Enter', 13);
      assert.equal(await focused(), 'main');
      assert.equal(await page.eval('document.activeElement.tagName'), 'MAIN');
      assert.equal(await page.eval('location.hash'), hash, 'the address (and its #route) is left as it is');
      await page.key('Tab', 9);
      assert.equal(await focused(), 'search', 'the next Tab is inside the main content');
    });

    await sub('step 6 item 4 (1.3.1, 2.4.2, 2.4.6, 3.1.1): every screen has exactly one h1, no skipped heading level, one main, lang="en" and a title; the main screen has banner, navigation, search, main and contentinfo landmarks', async () => {
      await page.size(1280, 800);
      const problems = await visitScreens(() => page.eval(STRUCTURE));
      assert.deepEqual(problems, []);
      await page.goto(sampleNb.url + '#route=download');
      await unlockPw(PW);
      const roles = new Set((await axTree()).map((n) => n.role && n.role.value));
      for (const r of ['banner', 'navigation', 'search', 'main', 'contentinfo']) assert.ok(roles.has(r), 'landmark ' + r);
      assert.deepEqual(await page.eval("[...document.querySelectorAll('nav')].map(n => n.getAttribute('aria-label'))"), ['Parts of the notebook', 'Previous and next part']);
      assert.equal(await page.eval("document.querySelector('header').parentElement.id"), 'app', 'the header is not inside main');
      assert.equal(await page.eval('document.title'), 'Start here - Just In Case');
    });

    await sub('step 6 item 4 (1.3.1, 3.3.1, 3.3.2, 4.1.2): every control on every screen has a name in the accessibility tree (Chromium, Accessibility.getFullAXTree); hints are tied with aria-describedby; errors are alerts tied to their field, which is marked invalid', async () => {
      await page.size(1280, 800);
      const HINTS = `(() => [...document.querySelectorAll('#app .hint[id]')].filter((p) => { const f = p.closest('.field'); const c = f && f.querySelector('input, select, textarea'); return f && (!c || !(c.getAttribute('aria-describedby') || '').split(' ').includes(p.id)); }).map((p) => 'hint not tied: ' + p.id))()`;
      const ERRORS = `(() => [...document.querySelectorAll('#app .error')].filter((e) => e.textContent).flatMap((e) => {
        const bad = [];
        if (e.getAttribute('role') !== 'alert') bad.push(e.id + ' is not an alert');
        const c = document.querySelector('[aria-describedby~="' + e.id + '"]');
        if (!c) bad.push(e.id + ' is tied to no field'); else if (c.getAttribute('aria-invalid') !== 'true') bad.push(e.id + ': its field is not marked invalid');
        return bad;
      }))()`;
      let errorsSeen = 0;
      const problems = await visitScreens(async (name) => {
        const nodes = await axTree();
        const unnamed = nodes.filter((n) => n.role && INTERACTIVE.has(n.role.value) && !(n.name && String(n.name.value).trim())).map((n) => 'no name: ' + n.role.value);
        const controls = nodes.filter((n) => n.role && INTERACTIVE.has(n.role.value)).length;
        errorsSeen += await page.eval("[...document.querySelectorAll('#app .error')].filter((e) => e.textContent).length");
        return [...unnamed, ...(controls ? [] : ['no controls found']), ...await page.eval(HINTS), ...await page.eval(ERRORS)];
      });
      assert.deepEqual(problems, []);
      assert.ok(errorsSeen >= 3, 'the errors (first run, unlock, a card) were on screen and checked: ' + errorsSeen);
      // A few names, as a screen reader says them.
      await page.goto(sampleNb.url + '#route=download');
      await unlockPw(PW);
      const names = Object.fromEntries((await axTree()).filter((n) => n.role && n.role.value === 'button').map((n) => [n.name.value, true]));
      const menu = await page.eval("[...document.querySelectorAll('#parts-menu .menu-item:not(.menu-plain)')].map(b => b.querySelector('.menu-label').textContent + ', ' + b.querySelector('.menu-state').textContent)");
      assert.equal(menu.length, 2 + nbMod.ALL_PARTS.length);
      for (const n of [...menu, 'Next: About me']) assert.ok(names[n], 'a button named ' + J(n) + ' in ' + J(Object.keys(names)));
      // The Parts button shows only on a narrow screen (and is in the tree only there).
      assert.equal(await page.eval("document.getElementById('menu-toggle').getAttribute('aria-label')"), 'Parts of the notebook, You are in: Start here');
      const links = (await axTree()).filter((n) => n.role && n.role.value === 'link').map((n) => n.name.value);
      assert.deepEqual(links, ['Skip to the main content']);
      assert.equal(await page.eval("document.getElementById('search').getAttribute('aria-describedby')"), 'search-hint search-status');
    });

    await sub('step 6 item 4 (4.1.3): saves, locks, notices and changes are read out from one polite live region outside the screens', async () => {
      await page.goto(sampleNb.url + '#route=download');
      await unlockPw(PW);
      assert.deepEqual(await page.eval("(() => { const l = document.getElementById('announce'); return [l.getAttribute('aria-live'), l.getAttribute('role'), l.parentElement.tagName, !!l.closest('#app')]; })()"), ['polite', 'status', 'BODY', false]);
      const heard = (re) => page.waitFor('(' + re + ').test(document.getElementById("announce").textContent)', 10000);
      await addPerson('Wyn Example');
      await heard('/Wyn Example is added to People\\./');
      const [id] = (await cardIds('people')).slice(-1);
      await page.click('del-' + id);
      await page.click('confirm-del-' + id);
      await heard('/Wyn Example is deleted\\./');
      await page.click('change-pw');
      await heard('/Press Save first/');
      await saveByDownload();
      await heard('/Saved a new copy to your Downloads folder/');
      await page.click('lock');
      await heard('/^Locked\\.$/');
      assert.equal(await page.eval("document.getElementById('announce').textContent.includes('Wyn')"), false, 'nothing of the notebook is left in it once locked');
    });

    await sub('step 6 item 4 (2.4.3, 2.4.7): the focus is moved deliberately after every redraw and is never dropped to the page body', async () => {
      await page.goto(sampleNb.url + '#route=download');
      await unlockPw(PW);
      const steps = [];
      const expect = async (what, id) => {
        const now = await page.eval("document.activeElement === document.body ? 'BODY' : (document.activeElement.id || document.activeElement.tagName)");
        steps.push(what + ' -> ' + now);
        assert.notEqual(now, 'BODY', what + ': focus dropped to the body');
        if (id) assert.equal(now, id, what);
      };
      await expect('unlocked', '');
      await page.click('go-people'); await expect('menu', 'people-h');
      await page.click('next-part'); await expect('Next', 'money-h');
      await page.click('prev-part'); await expect('Previous', 'people-h');
      await page.click('add-person'); await expect('Add', 'p-name');
      await page.click('p-done'); await expect('Done with no name: the error', 'p-name');
      await page.click('p-cancel'); await expect('Cancel', 'add-person');
      await addPerson('Xan Example');
      const [id] = (await cardIds('people')).slice(-1);
      await expect('added', 'edit-' + id);
      await page.click('edit-' + id); await expect('Edit', 'p-name');
      await page.click('p-done'); await expect('Done', 'edit-' + id);
      await page.click('del-' + id); await expect('Delete', 'confirm-del-' + id);
      await page.click('keep-' + id); await expect('Keep', 'del-' + id);
      await page.click('del-' + id); await page.click('confirm-del-' + id); await expect('deleted', 'add-person');
      await page.click('go-checklist'); await expect('checklist', 'checklist-h');
      const noneBtn = await page.eval("document.querySelector('[data-row=\"money/Annuity\"] .none-row').id");
      await page.click(noneBtn); await expect('"none"', noneBtn);
      await page.click(noneBtn); await expect('undo "none"', noneBtn);
      await page.click('go-steps'); await expect('steps', 'steps-h');
      await page.click('step-obituary'); await expect('tick', 'step-obituary');
      await page.click('step-obituary'); await expect('untick', 'step-obituary');
      await page.click('go-about'); await expect('About me', 'about-h');
      await page.click('edit-about'); await expect('About me form', 'ab-name');
      await page.click('ab-cancel'); await expect('About me cancel', 'edit-about');
      await page.click('go-start'); await page.click('write-start'); await expect('Write', 'start-input');
      await page.click('start-cancel'); await expect('Cancel writing', 'write-start');
      await saveByDownload(); await expect('Save', 'save');
      await page.click('backup'); await page.waitFor("/backup copy/.test((document.getElementById('notice') || {}).textContent || '')"); await expect('backup', 'backup');
      await page.click('print-all'); await expect('print', '');
      await page.click('print-back'); await expect('back from print', 'print-all');
      await page.type('search', 'example bank'); await expect('search', 'search');
      const g = await page.eval("document.querySelector('#results [id^=goto-]').id");
      await page.click(g); await expect('result', 'entry-' + g.slice(5));
      await page.click('back-results'); await expect('back to results', 'search');
      await page.click('search-clear'); await expect('clear', 'search');
      await page.click('lock'); await page.waitFor("!!document.getElementById('unlock-pw')"); await expect('locked', 'unlock-pw');
      log('focus after each redraw: ' + steps.join('; '));
    });

    await sub('step 6 item 4 (2.1.1, 2.4.7): everything works by keyboard alone, with a visible focus ring', async () => {
      await page.goto(sampleNb.url + '#route=download');
      await unlockPw(PW);
      const tabTo = async (id, max = 120, back = false) => {
        for (let i = 0; i < max; i++) {
          if (await focused() === id) return;
          if (back) {
            await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 8 });
            await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 8 });
          } else await page.key('Tab', 9);
        }
        assert.fail('Tab never reached ' + id);
      };
      const ring = async () => page.eval("(() => { const s = getComputedStyle(document.activeElement); return s.outlineStyle === 'solid' && parseFloat(s.outlineWidth) >= 3; })()");
      const space = async () => { await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' }); await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 }); };
      await tabTo('go-money');
      assert.ok(await ring(), 'a menu item shows the focus ring');
      await page.key('Enter', 13);
      assert.equal(await focused(), 'money-h');
      await tabTo('add-money');
      assert.ok(await ring());
      await page.key('Enter', 13);
      assert.equal(await focused(), 'm-institution', 'the form opens with the cursor in the entry\'s name');
      await page.send('Input.insertText', { text: 'Keyboard Example Bank' });
      await page.key('Enter', 13); // submits the form
      await page.waitFor("!document.getElementById('m-done')");
      assert.match(await page.eval("document.getElementById('content').innerText"), /Keyboard Example Bank/);
      assert.match(await focused(), /^edit-/);
      await tabTo('next-part');
      await page.key('Enter', 13);
      assert.equal(await focused(), 'debts-h');
      await tabTo('go-steps', 120, true);
      await page.key('Enter', 13);
      await tabTo('step-obituary');
      assert.ok(await ring(), 'a tick box shows the focus ring');
      await space();
      assert.equal(await page.eval("document.getElementById('step-obituary').checked"), true, 'Space ticks it');
      await tabTo('search', 120, true);
      await page.send('Input.insertText', { text: 'keyboard example' });
      await tabTo((await page.eval("document.querySelector('#results [id^=goto-]').id")));
      assert.ok(await ring());
      await page.key('Enter', 13);
      assert.match(await focused(), /^entry-/);
      assert.ok(await page.eval("(() => { const s = getComputedStyle(document.activeElement); return s.outlineStyle === 'solid' && parseFloat(s.outlineWidth) >= 3; })()"), 'the entry landed on is ringed');
      await tabTo('lock', 120, true);
      await page.key('Enter', 13);
      await page.waitFor("!!document.getElementById('unlock-pw')");
    });

    await sub('step 6b item 6 (2.1.1, 2.4.3, 2.4.7, 4.1.3): "I already have a notebook" works by keyboard alone, with the focus moved deliberately, a visible focus ring, and the not-saved line read out from the live region', async () => {
      const nb = await notebookFile('KEYS', 'Kim Keys Example', PW2);
      await page.goto(blankCopy('KEYS').url + '#route=download');
      await page.waitFor("!!document.getElementById('start-bring')");
      const ring = () => page.eval("(() => { const s = getComputedStyle(document.activeElement); return s.outlineStyle === 'solid' && parseFloat(s.outlineWidth) >= 3; })()");
      const tabTo = async (id) => { for (let i = 0; i < 20; i++) { if (await focused() === id) return; await page.key('Tab', 9); } assert.fail('Tab never reached ' + id); };
      const heading = () => page.eval("document.activeElement.tagName + ': ' + document.activeElement.textContent");
      await fromTop();
      await tabTo('start-bring');
      assert.ok(await ring(), '"I already have a notebook" shows the focus ring');
      await page.key('Enter', 13);
      assert.equal(await heading(), 'H1: Bring in the notebook you already have', 'the focus moves to the new screen\'s heading');
      await page.key('Tab', 9);
      assert.equal(await focused(), 'bring-file', 'the file box is the next Tab stop');
      assert.ok(await ring(), 'the file box shows the focus ring');
      await page.key('Tab', 9);
      assert.equal(await focused(), 'bring-back');
      await page.key('Enter', 13);
      assert.equal(await heading(), 'H1: Just In Case', 'Back: the focus is on the start screen\'s heading');
      await tabTo('start-bring');
      await page.key('Enter', 13);
      await page.setFiles('#bring-file', [nb.path]);
      await page.waitFor("!!document.getElementById('unlock-pw')", 60000);
      assert.equal(await focused(), 'unlock-pw', 'the focus goes to the password box');
      await tabTo('toggle-key');
      await page.key('Enter', 13);
      assert.equal(await focused(), 'unlock-key');
      await page.send('Input.insertText', { text: nb.key });
      await page.key('Enter', 13);
      await page.waitFor(MAIN_UP, 60000);
      assert.notEqual(await page.eval("document.activeElement === document.body"), true, 'the focus is not dropped to the body');
      await page.waitFor('document.getElementById("announce").textContent.includes(' + J(BROUGHT_LINE) + ')', 10000);
      assert.equal(await page.eval("!!document.getElementById('brought-in').closest('header')"), true, 'the line is in the header, on every page of the notebook');
    });

    await sub('step 6 item 4 (1.4.10): reflow at 320 CSS px wide and at 200% zoom (1280x800 at twice the size): no sideways scrolling and no clipped text on any screen', async () => {
      for (const [w, hgt, scale, label] of [[320, 640, 1, '320px'], [640, 400, 2, '200% zoom']]) {
        await atSize(w, hgt, scale);
        const problems = await visitScreens(() => page.eval(REFLOW));
        assert.deepEqual(problems, [], label);
      }
      await atSize(320, 640);
      await page.goto(sampleNb.url + '#route=download');
      await unlockPw(PW);
      await showPart('online');
      await page.eval('window.scrollTo(0, 0)');
      await page.screenshot(join(screens, '25-reflow-320x640.png'), 320, 640);
      await page.size(1280, 800);
    });

    await sub('step 6 item 4 (2.3.3): prefers-reduced-motion is honoured: nothing moves or fades', async () => {
      await page.goto(sampleNb.url + '#route=download');
      await unlockPw(PW);
      const MOTION = "[...document.querySelectorAll('*')].filter((e) => { const s = getComputedStyle(e); return s.transitionDuration.split(',').some((d) => parseFloat(d) > 0) || s.animationDuration.split(',').some((d) => parseFloat(d) > 0) || s.scrollBehavior === 'smooth'; }).length";
      assert.ok(await page.eval(MOTION) > 0, 'without the setting, buttons fade gently (so the test below means something)');
      await page.send('Emulation.setEmulatedMedia', { media: '', features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      try {
        assert.equal(await page.eval("matchMedia('(prefers-reduced-motion: reduce)').matches"), true);
        const problems = await visitScreens(async () => (await page.eval(MOTION)) ? ['something moves'] : []);
        assert.deepEqual(problems, []);
      } finally {
        await page.send('Emulation.setEmulatedMedia', { media: '', features: [] });
      }
    });

    await sub('step 6 item 4 (1.4.11, 1.4.1): with forced colours (Windows high contrast) borders, the focus ring, the current part and the state marks stay visible, and every state is also written in words', async () => {
      await page.send('Emulation.setEmulatedMedia', { media: '', features: [{ name: 'forced-colors', value: 'active' }] });
      // Tick boxes and (step 6c) radio buttons are drawn by the system itself in forced colours, with no CSS border.
      const FORCED = `(() => {
        const out = [];
        if (!matchMedia('(forced-colors: active)').matches) return ['forced colours are not on'];
        const border = (el, min) => { const s = getComputedStyle(el); return ['Top', 'Right', 'Bottom', 'Left'].some((k) => s['border' + k + 'Style'] === 'solid' && parseFloat(s['border' + k + 'Width']) >= min); };
        for (const el of document.querySelectorAll('#app button:not(.menu-item), #app input:not([type=checkbox]):not([type=radio]):not(.visually-hidden), #app select, #app textarea, #app .card')) {
          if (el.getClientRects().length && !border(el, 1)) out.push('no border: ' + (el.id || el.className));
        }
        const cur = document.querySelector('#parts-menu [aria-current=page]');
        if (cur && cur.getClientRects().length && !border(cur, 3)) out.push('the current part has no border');
        for (const m of document.querySelectorAll('.check-mark, .menu-mark')) if (m.getClientRects().length && !border(m, 2)) out.push('a state mark has no border');
        for (const s of document.querySelectorAll('.menu-state, .check-state')) if (s.getClientRects().length && !s.textContent.trim()) out.push('a state without words');
        return out;
      })()`;
      try {
        for (const [w, hgt] of SIZES) {
          await page.size(w, hgt);
          assert.deepEqual(await visitScreens(() => page.eval(FORCED)), [], w + 'px');
        }
        await page.size(1280, 800);
        await page.goto(sampleNb.url + '#route=download');
        await unlockPw(PW);
        await page.click('go-checklist');
        assert.match(await page.eval("document.getElementById('checklist').innerText"), /Filled in[\s\S]*Marked "none"[\s\S]*Not done yet/, 'states in words');
        await page.eval("document.getElementById('save').focus(); document.activeElement.blur(); document.getElementById('save').focus()");
        await page.key('Tab', 9);
        const ring = await page.eval("(() => { const s = getComputedStyle(document.activeElement); return { style: s.outlineStyle, width: parseFloat(s.outlineWidth) }; })()");
        assert.deepEqual([ring.style, ring.width >= 3], ['solid', true], 'the focus ring in forced colours');
        await page.screenshot(join(screens, '26-forced-colors-checklist-1280x800.png'), 1280, 800);
      } finally {
        await page.send('Emulation.setEmulatedMedia', { media: '', features: [] });
        await page.size(1280, 800);
      }
    });

    await sub('step 6 item 4 (2.5.5, 2.5.8): every button, link, field and tick box on every screen is at least 44 by 44 CSS px, wide and narrow', async () => {
      for (const [w, hgt] of [[1280, 800], [390, 844], [320, 640]]) {
        await page.size(w, hgt);
        assert.deepEqual(await visitScreens(() => page.eval(TARGETS)), [], w + 'px');
      }
      await page.size(1280, 800);
    });

    await sub('step 6 item 4 (1.4.3): AA contrast for every piece of text on every screen, wide and narrow', async () => {
      for (const [w, hgt] of SIZES) {
        await page.size(w, hgt);
        assert.deepEqual(await visitScreens(() => page.eval(CONTRAST)), [], w + 'px');
      }
      await page.size(1280, 800);
    });

    // ---- Step 6d: the whole-file security audit's fixes (builds/BUILD_PLAN.md, step 6d). The password
    // rules and the base64 check are in tests/core.test.mjs; the Node parts of C1 and F1 to F3 in
    // tests/audit-6d.test.mjs. Every notebook here is made up, sealed with the real core.
    const REMEMBER_LINE = 'If the browser offers to remember this password, choose "Never": anyone at this computer could then open the notebook.';
    const COVER_TEXT = 'Locking as soon as the file box is answered or the work in progress is finished.';
    const BACKUP_FAILED = 'The backup copy could not be made, so nothing was put in your Downloads folder. Your notebook is as it was. Please try again.';
    // A notebook page file holding exactly the given contents (data and files), or the given raw payload bytes.
    const customNotebook = async (label, data, files = [], rawPayload = null) => {
      const { session, recoveryKey } = await createV1(PW, { iterations: 1000 }); // version 1 (step 6e): its one payload as given
      const vault = await core.sealVault(session, rawPayload || core.encodePayload(data, files));
      const dir = join(tmp, 'CUSTOM ' + label + ' ' + (++fresh));
      mkdirSync(dir);
      const path = join(dir, NOTEBOOK_NAME);
      writeFileSync(path, pageMod.assemblePage(PARTS_NOW, vault));
      return { path, url: pathToFileURL(path).href, key: recoveryKey };
    };
    // Every node of the accessibility tree whose name holds one of the words.
    const axNamed = async (re) => (await axTree()).filter((n) => n.name && re.test(String(n.name.value))).map((n) => (n.role && n.role.value) + ': ' + n.name.value);

    await sub('step 6d D1: spell check is off for the whole page: every input and text box on every screen the accessibility sweeps visit reports spellcheck false', async () => {
      assert.equal(await page.eval("document.getElementById('app').getAttribute('spellcheck')"), 'false');
      assert.equal(await page.eval("document.getElementById('app').getAttribute('autocorrect')"), 'off');
      let seen = 0;
      const problems = await visitScreens(async () => {
        const r = await page.eval("(() => { const all = [...document.querySelectorAll('input, textarea')]; return { n: all.length, bad: all.filter((e) => e.spellcheck !== false).map((e) => (e.id || e.tagName) + ' (' + e.type + ')') }; })()");
        seen += r.n;
        return r.bad.map((x) => 'spell check on: ' + x);
      });
      assert.deepEqual(problems, []);
      assert.ok(seen > 40, 'inputs and text boxes were found and checked: ' + seen);
    });

    await sub('step 6d D2: the notebook\'s own password boxes do not invite the browser to remember the password (autocomplete off), paste still works, and the create and change forms say to answer "Never"', async () => {
      const drive = blankCopy('REMEMBER');
      await page.goto(drive.url + '#route=download');
      await page.click('start-new');
      await page.waitFor("!!document.getElementById('pw1')");
      for (const id of ['pw1', 'pw2']) assert.equal(await page.eval('document.getElementById(' + J(id) + ').getAttribute("autocomplete")'), 'off', id);
      assert.equal(await page.eval("document.getElementById('pw-remember').textContent"), REMEMBER_LINE);
      assert.equal(await page.eval("document.getElementById('pw1').getAttribute('aria-describedby')"), 'pw-hint pw-remember');
      // Paste is not blocked: no handler cancels it, and pasted text arrives.
      assert.equal(await page.eval("(() => { const e = new ClipboardEvent('paste', { bubbles: true, cancelable: true }); document.getElementById('pw1').dispatchEvent(e); return e.defaultPrevented; })()"), false);
      await page.eval("document.getElementById('pw1').focus()");
      await page.send('Input.insertText', { text: 'walnut orbit candle fern' });
      assert.equal(await page.eval("document.getElementById('pw1').value"), 'walnut orbit candle fern');
      assert.equal(await page.eval("document.getElementById('pw-hint').textContent"), 'Good: four or more different words.');
      await page.eval("document.getElementById('pw1').value = ''; document.getElementById('pw1').dispatchEvent(new Event('input'))");
      await shoot('6d-create-form-never-remember');
      // The unlock box and the change password form.
      const nb = await customNotebook('REMEMBER', { people: [{ id: 'p1', name: 'Rhea Example' }], attachments: [] });
      await page.goto(nb.url + '#route=download');
      await page.waitFor("!!document.getElementById('unlock-pw')");
      assert.equal(await page.eval("document.getElementById('unlock-pw').getAttribute('autocomplete')"), 'off');
      await unlockPw(PW);
      await page.click('change-pw');
      await page.waitFor("!!document.getElementById('new-pw1')");
      for (const id of ['new-pw1', 'new-pw2']) assert.equal(await page.eval('document.getElementById(' + J(id) + ').getAttribute("autocomplete")'), 'off', id);
      assert.equal(await page.eval("document.getElementById('new-pw-remember').textContent"), REMEMBER_LINE);
      assert.equal(await page.eval("document.getElementById('new-pw1').getAttribute('aria-describedby')"), 'new-pw-hint new-pw-remember');
      assert.equal(await page.eval("document.querySelectorAll('[autocomplete=\"current-password\"], [autocomplete=\"new-password\"]').length"), 0);
    });

    await sub('step 6d D3: leaving the page while nothing is unlocked puts a password shown by "Show what I typed" back to hidden (the box unticked); what was typed stays', async () => {
      const drive = blankCopy('REMASK');
      await page.goto(drive.url + '#route=download');
      await page.click('start-new');
      await page.waitFor("!!document.getElementById('pw1')");
      await page.type('pw1', 'walnut orbit candle fern');
      await page.type('pw2', 'walnut orbit');
      await page.click('show-pw');
      assert.deepEqual(await page.eval("['pw1', 'pw2'].map((id) => document.getElementById(id).type)"), ['text', 'text']);
      await askHidden();
      assert.deepEqual(await page.eval("['pw1', 'pw2'].map((id) => document.getElementById(id).type)"), ['password', 'password']);
      assert.equal(await page.eval("document.getElementById('show-pw').checked"), false);
      assert.deepEqual(await page.eval("['pw1', 'pw2'].map((id) => document.getElementById(id).value)"), ['walnut orbit candle fern', 'walnut orbit'], 'nothing is emptied on hide');
      // Ticked again, it shows again: the box still works.
      await page.click('show-pw');
      assert.equal(await page.eval("document.getElementById('pw1').type"), 'text');
      await page.click('show-pw');
    });

    await sub('step 6d C1 and C2: a notebook whose kinds, categories and ids are "__proto__", "constructor", "toString" and "hasOwnProperty" opens; a notebook whose contents are malformed says "damaged", keeps nothing of the session, and leaves a usable unlock screen', async () => {
      const before = page.exceptions.length;
      const poison = await customNotebook('POISON', {
        money: [{ institution: 'Example Bank', kind: '__proto__' }, { id: 'constructor', category: 'constructor', institution: 'Example Credit Union' }],
        people: [{ id: 'toString', category: 'hasOwnProperty', name: 'Pia Example' }],
        attachments: [], steps: ['__proto__', 'obituary'], none: ['constructor'],
        walkthrough: { state: 'finished', answers: { toString: 'yes', pets: 'no' } }, walkthroughNone: ['constructor']
      });
      await page.goto(poison.url + '#route=download');
      await unlockPw(PW);
      assert.ok(await page.eval(MAIN_UP), 'it opens: ' + await page.eval("(document.getElementById('unlock-error') || {}).textContent || ''"));
      assert.match(await partText('money'), /Was listed as: __proto__/);
      assert.match(await partText('people'), /Pia Example/);
      // The kind's hint in the form: a stored kind "constructor" finds no hint (not Object's code).
      await showPart('money');
      await page.click('edit-constructor');
      await page.waitFor("!!document.getElementById('m-category')");
      assert.equal(await page.eval("document.getElementById('m-category-hint').textContent"), '');
      assert.equal(await page.eval("document.getElementById('m-category').value"), 'constructor');
      await page.click('m-cancel');
      assert.equal(page.exceptions.length, before, 'no script error: ' + J(page.exceptions.slice(before)));
      // Contents that cannot be read (the right password, then a payload that is not a notebook).
      const broken = await customNotebook('MALFORMED', null, [], new Uint8Array([0, 0, 0, 200, 123, 125]));
      await page.goto(broken.url + '#route=download');
      await page.waitFor("!!document.getElementById('unlock-pw')");
      await page.type('unlock-pw', 'wrong horse battery staple', true);
      assert.equal(await page.waitFor("document.getElementById('unlock-error').textContent", 60000), UNLOCK_MSG, 'a wrong password is still "did not unlock"');
      await unlockPw(PW);
      assert.equal(await page.eval("document.getElementById('unlock-error').textContent"), DAMAGED_MSG);
      assert.equal(await page.eval(MAIN_UP), false);
      assert.equal(await page.eval("document.getElementById('unlock-btn').disabled"), false, 'the unlock button works again');
      assert.equal(await focused(), 'unlock-pw', 'the focus is back in the password box');
      assert.equal(await page.eval(warns), false, 'nothing is held: leaving does not warn');
      // Nothing of the session was kept: hiding the page finds nothing to lock (no "Locked because" screen).
      await askHidden();
      await sleep(300);
      assert.equal(await page.eval("!!document.getElementById('lock-reason')"), false, 'no half-open notebook was locked');
      assert.equal(await page.eval("document.getElementById('unlock-error').textContent"), DAMAGED_MSG);
      // The screen is usable: the recovery key gives the same plain answer, and nothing breaks.
      await unlockKey(broken.key);
      assert.equal(await page.eval("document.getElementById('unlock-error').textContent"), DAMAGED_MSG);
      assert.equal(page.exceptions.length, before, 'no script error: ' + J(page.exceptions.slice(before)));
    });

    await sub('step 6d E1: a lock asked for while a Save waits on the file box covers the screen at once (nothing of the notebook visible or in the accessibility tree, one plain sentence instead); it locks when the wait ends; a wait with no lock asked changes nothing', async () => {
      const nb = await freshNotebook('COVER');
      await page.goto(nb.url);
      await unlockPw(PW);
      await installDrive(readFileSync(nb.file, 'utf8'));
      await addPerson('Cora Example');
      // First a save with no lock asked: the cover never shows.
      await holdWrites();
      await page.click('save');
      await page.waitFor('window.__writing === true', 60000);
      assert.equal(await page.eval("document.getElementById('lock-cover').hidden"), true);
      await releaseWrites();
      await page.waitFor("/^Saved to/.test(document.getElementById('save-state').textContent)", 60000);
      assert.equal(await page.eval("document.getElementById('lock-cover').hidden"), true, 'nothing changes when no lock was asked');
      assert.equal(await page.eval("document.getElementById('app').hidden"), false);
      // Now a save held open, and a lock asked for meanwhile.
      await addPerson('Cyd Example');
      await holdWrites();
      await page.click('save');
      await page.waitFor('window.__writing === true', 60000);
      await askHidden();
      const shown = await text();
      assert.doesNotMatch(shown, /Eve Example|Cora Example|Cyd Example|Make a backup copy|Print a paper copy|Unlocked|Start here|People/, 'nothing of the notebook is visible');
      assert.equal(await page.eval('document.title'), 'Just In Case', 'the window title names no part');
      assert.match(shown, new RegExp(COVER_TEXT.replace(/[.]/g, '\\.')));
      assert.deepEqual(await axNamed(/Eve Example|Cora Example|Cyd Example|Make a backup copy|Start here|Parts of the notebook/), [], 'nothing of the notebook is in the accessibility tree');
      assert.ok((await axNamed(new RegExp(COVER_TEXT.slice(0, 30)))).length >= 1, 'the sentence is in the accessibility tree');
      assert.equal(await focused(), 'lock-cover', 'the focus is on the cover');
      assert.equal(await page.waitFor("document.getElementById('announce').textContent === " + J(COVER_TEXT) + " && document.getElementById('announce').textContent"), COVER_TEXT, 'read out from the live region');
      assert.equal(await page.eval(warns), true, 'leaving still warns: the save is in flight');
      await shoot('6d-lock-cover-waiting');
      await releaseWrites();
      await page.waitFor("!!document.getElementById('unlock-pw')", 60000);
      assert.equal(await page.eval("document.getElementById('lock-cover').hidden"), true);
      assert.equal(await page.eval("document.getElementById('app').hidden"), false);
      assert.match(await page.eval("document.getElementById('lock-reason').textContent"), /page was hidden/);
      assert.equal(await page.eval("!!document.getElementById('pending-note')"), false, 'the save finished first: nothing unsaved');
      assert.ok(await holds(await driveText(), PW, 'Cyd Example'));
      await unlockPw(PW);
      assert.match(await peopleText(), /Cyd Example/);
    });

    await sub('step 6d E2: printing is not cut off by the hidden-page lock (between beforeprint and afterprint, and for at most 2 minutes after beforeprint); the idle lock is unaffected', async () => {
      const nb = await customNotebook('PRINT', { people: [{ id: 'p1', name: 'Pru Example' }], attachments: [] });
      await page.goto(nb.url + '#route=download');
      await unlockPw(PW);
      await page.eval("window.dispatchEvent(new Event('beforeprint'))");
      await askHidden();
      await sleep(300);
      assert.ok(await page.eval(MAIN_UP), 'still unlocked while printing');
      assert.equal(await page.eval("!!document.getElementById('unlock-pw')"), false);
      await page.eval("window.dispatchEvent(new Event('afterprint'))");
      await askHidden();
      await page.waitFor("!!document.getElementById('unlock-pw')", 10000);
      assert.match(await page.eval("document.getElementById('lock-reason').textContent"), /page was hidden/);
      // The printing ends while the page is still hidden: it locks at once, with no further event.
      await unlockPw(PW);
      const stayHidden = "Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange'));";
      await page.eval("window.dispatchEvent(new Event('beforeprint'))");
      await page.eval(stayHidden);
      await sleep(300);
      assert.ok(await page.eval(MAIN_UP), 'still unlocked while printing, though hidden');
      await page.eval("window.dispatchEvent(new Event('afterprint'))");
      await page.waitFor("!!document.getElementById('unlock-pw')", 10000);
      assert.match(await page.eval("document.getElementById('lock-reason').textContent"), /page was hidden/);
      // afterprint never comes: when the time allowed runs out (2 minutes; 2 seconds here) a page that
      // is still hidden locks by itself. Nothing is sent to the page after it was hidden.
      await page.goto(nb.url + '#route=download&printgrace=2');
      await unlockPw(PW);
      await page.eval("window.dispatchEvent(new Event('beforeprint'))");
      await page.eval(stayHidden);
      await sleep(600);
      assert.ok(await page.eval(MAIN_UP), 'within the time allowed it stays unlocked');
      await page.waitFor("!!document.getElementById('unlock-pw')", 10000);
      assert.match(await page.eval("document.getElementById('lock-reason').textContent"), /page was hidden/);
      // The time allowed cannot be made longer than 2 minutes from outside.
      assert.match(readFileSync(join(ROOT, 'src', 'app.js'), 'utf8'), /PRINT_GRACE_MS = Math\.max\(1, Math\.min\(120, /);
      // The idle lock is not held back by printing.
      await page.goto(nb.url + '#route=download&idle=2');
      await unlockPw(PW);
      await page.eval("window.dispatchEvent(new Event('beforeprint'))");
      await page.waitFor("!!document.getElementById('lock-reason')", 8000);
      assert.match(await text(), /nothing was touched/);
    });

    await sub('step 6d E3: a backup that fails says so in the notice', async () => {
      const nb = await customNotebook('BACKUPFAIL', { people: [{ id: 'p1', name: 'Bo Example' }], attachments: [] });
      await page.goto(nb.url + '#route=download');
      await unlockPw(PW);
      const before = page.exceptions.length;
      await page.eval("window.__realEncrypt = crypto.subtle.encrypt; crypto.subtle.encrypt = async () => { throw new DOMException('made-up failure', 'OperationError'); };");
      await page.click('backup');
      await page.waitFor("(document.getElementById('notice') || {}).innerText", 10000);
      await page.eval('delete crypto.subtle.encrypt;');
      assert.equal(await noticeText(), BACKUP_FAILED);
      assert.equal(await focused(), 'backup');
      assert.ok(await page.eval(MAIN_UP));
      assert.equal(page.exceptions.length, before, 'no script error: ' + J(page.exceptions.slice(before)));
    });

    await sub('step 6d F1: attached copies may hold 200 MB in all, checked by the file\'s size before anything is read (a sparse file and a counted read: no 200 MB is ever allocated)', async () => {
      const nb = await customNotebook('ATTACHCAP', { people: [], attachments: [] });
      await page.goto(nb.url + '#route=download');
      await unlockPw(PW);
      await showPart('attachments');
      const small = join(tmp, 'example-small.bin');
      writeFileSync(small, randomBytes(1000));
      await page.setFiles('#attach-file', [small]);
      await page.waitFor("document.body.innerText.includes('example-small.bin')", 10000);
      // A sparse file: its size is 200 MB - 1000 + 1 bytes, so with the 1000 bytes already attached it is 1 byte over.
      const MAX = nbMod.MAX_ATTACHED_BYTES;
      assert.equal(MAX, 200 * 1024 * 1024);
      const big = join(tmp, 'example-too-large.bin');
      const fd = openSync(big, 'w');
      ftruncateSync(fd, MAX - 1000 + 1);
      closeSync(fd);
      await page.eval('window.__abReads = 0; window.__abOrig = Blob.prototype.arrayBuffer; Blob.prototype.arrayBuffer = function () { window.__abReads++; return window.__abOrig.call(this); };');
      await page.setFiles('#attach-file', [big]);
      await page.waitFor("(document.getElementById('notice') || {}).innerText", 10000);
      const said = await noticeText();
      assert.match(said, /200 MB in all/);
      assert.match(said, /Keep the original somewhere safe instead, and write down in the notebook where it is kept/);
      assert.equal(await page.eval('window.__abReads'), 0, 'the file was never read');
      assert.doesNotMatch(await partText('attachments'), /example-too-large\.bin/);
      assert.equal(await focused(), 'attach');
      await page.eval('Blob.prototype.arrayBuffer = window.__abOrig;');
      rmSync(big, { force: true });
    });

    await sub('step 6d F3: "Save a copy to this computer" gives the copy a cleaned file name (no control or direction characters)', async () => {
      const bytes = Buffer.from('%PDF-1.4 made-up example');
      const nb = await customNotebook('FILENAME', { people: [], attachments: [{ id: 'd1', category: 'Will', name: 'Ex\u0007ample‮fdp.exe', where: 'Example drawer', type: 'application/pdf', size: bytes.length, added: '2026-12-01' }] },
        [{ id: 'd1', bytes: new Uint8Array(bytes) }]);
      await page.goto(nb.url + '#route=download');
      await unlockPw(PW);
      await showPart('attachments');
      await page.eval('window.__aClick = HTMLAnchorElement.prototype.click; window.__dlNames = []; HTMLAnchorElement.prototype.click = function () { window.__dlNames.push(this.download); };');
      await page.click('open-d1');
      await page.eval('HTMLAnchorElement.prototype.click = window.__aClick;');
      assert.deepEqual(await page.eval('window.__dlNames'), ['Examplefdp.exe']);
      assert.match(await noticeText(), /^A copy of "Examplefdp\.exe" is now in your Downloads folder/);
    });

    // ---- Step 6e: file format version 2 (scrypt and the inner lock). A made-up notebook with every
    // sealed field filled somewhere, made in Node at scrypt's lowest N (the page reads N from the file);
    // the notebooks the page makes itself (above) use the real N.
    const SEALED_COPY = Buffer.from('A made-up will for the browser test, nothing real.');
    const SEALED_DATA = {
      about: { name: 'Ada Sealed Example', born: '1950-01-01', ssn: '000-77-1234' },
      people: [{ id: 'p1', category: 'Child', name: 'Bea Sealed Example', phone: '555-0177' }],
      money: [{ id: 'm1', category: 'Checking account', institution: 'Example Sealed Bank', account: 'ESB-7788-1234', notes: 'Joint with Bea Sealed Example' }],
      debts: [{ id: 'd1', category: 'Car loan', payee: 'Example Auto Finance', account: 'EAF-5566-0001' }],
      insurance: [{ id: 'i1', category: 'Life', company: 'Example Life', policy: 'POL-9911-EX' }],
      property: [{ id: 'h1', category: 'Main home', what: '1 Example Lane', access: 'Spare key under the blue flowerpot' }],
      utilities: [{ id: 'u1', category: 'Electricity', company: 'Example Power', account: 'EPW-3344-0002' }],
      online: [
        { id: 'o1', category: 'Email', site: 'Example Mail', user: 'ada@example.com', password: 'pebble-harbour-4417', second: 'Codes from the green phone' },
        { id: 'o2', category: 'Shopping', site: 'Example Shop', user: 'ada', password: '' }
      ],
      attachments: [
        { id: 'f1', category: 'Will', name: 'example-sealed-will.txt', where: 'The made-up desk drawer', type: 'text/plain', size: SEALED_COPY.length, added: '2026-12-13' },
        { id: 'f2', category: 'Deed', name: 'Deed (no copy)', where: 'Example Sealed Bank box' }
      ]
    };
    const SEALED_VALUES = ['000-77-1234', 'ESB-7788-1234', 'EAF-5566-0001', 'POL-9911-EX', 'Spare key under the blue flowerpot', 'EPW-3344-0002',
      'pebble-harbour-4417', 'Codes from the green phone', 'A made-up will for the browser'];
    const sealedFile = async (label, data = SEALED_DATA) => {
      const made = await newV2(PW, data, new Map([['f1', new Uint8Array(SEALED_COPY)]]));
      const dir = join(tmp, 'SEALED ' + label + ' ' + (++fresh));
      mkdirSync(dir);
      const path = join(dir, NOTEBOOK_NAME);
      writeFileSync(path, pageMod.assemblePage(PARTS_NOW, made.text));
      return { path, url: pathToFileURL(path).href, key: made.recoveryKey, vault: made.text };
    };
    // Everything of the page a person, a screen reader or a script could read: the markup, every
    // box's value, the window title and the live region's words.
    const pageDump = () => page.eval("document.documentElement.outerHTML + '\\n' + [...document.querySelectorAll('input, textarea, select')].map(e => e.value).join('\\n') + '\\n' + document.title + '\\n' + document.getElementById('announce').textContent");
    const axDump = async () => (await axTree()).map((n) => [n.name && n.name.value, n.value && n.value.value, n.description && n.description.value].filter(Boolean).join(' ')).join('\n');
    const innerState = () => page.eval("(document.getElementById('inner-state') || {}).textContent || ''");
    const openInnerForm = async (buttonId) => {
      await page.click(buttonId);
      await page.waitFor("!!document.getElementById('inner-ask') && document.activeElement && document.activeElement.id === 'inner-pw'");
    };
    const typeAgain = async (secret, useKey = false) => {
      if (useKey) { await page.click('inner-switch'); await page.waitFor("document.activeElement && document.activeElement.id === 'inner-key'"); }
      await page.type(useKey ? 'inner-key' : 'inner-pw', secret, true);
      try { await page.waitFor("!document.getElementById('inner-ask') || (document.getElementById('inner-ask-error') || {}).textContent", 60000); }
      catch (e) { throw new Error(e.message + '; script errors: ' + J(page.exceptions.map((x) => x.exception && x.exception.description || x.text))); }
    };
    // The plaintext of every part the page seals from now on (crypto.subtle.encrypt, watched).
    const watchSeals = () => page.eval("window.__plain = []; window.__encOrig = crypto.subtle.encrypt; crypto.subtle.encrypt = function (alg, key, data) { window.__plain.push(new TextDecoder().decode(data)); return window.__encOrig.call(this, alg, key, data); };");
    const sealsSeen = async () => { const p = await page.eval('window.__plain'); await page.eval('delete crypto.subtle.encrypt;'); return p; };

    await sub('step 6e: scrypt (N = 131072) in this Chromium: a new notebook, an unlock and an inner unlock, timed; the page stays responsive while it runs', async () => {
      // A new notebook made by the page itself uses the real N.
      const nb = await freshNotebook('SCRYPT TIME');
      const saved = readFileSync(nb.file, 'utf8');
      const kdf = core.readVault(vaultOf(saved)).header.kdf.password;
      assert.deepEqual([kdf.name, kdf.N, kdf.r, kdf.p], ['scrypt', 131072, 8, 1], 'the page makes version 2 with the real parameters');
      await page.goto(nb.url + '#route=download');
      // Zero timers keep running while the slow step works (it gives way every 4096 blocks).
      await page.eval("window.__turns = 0; window.__spin = true; (function spin() { if (!window.__spin) return; window.__turns++; setTimeout(spin, 0); })();");
      const ms = await unlockPw(PW);
      const turns = await page.eval('window.__spin = false; window.__turns');
      assert.ok(await page.eval(MAIN_UP));
      assert.ok(turns >= 30, 'the page got ' + turns + ' turns during the unlock');
      await page.waitFor("!!document.getElementById('inner-open-top')");
      const t0 = performance.now();
      await openInnerForm('inner-open-top');
      await typeAgain(PW);
      const innerMs = performance.now() - t0;
      assert.match(await innerState(), /open until you lock/);
      results.timings.v2UnlockMs = Math.round(ms);
      results.timings.v2InnerMs = Math.round(innerMs);
      log('step 6e: scrypt N = 131072 in this Chromium: unlock ' + Math.round(ms) + ' ms (' + turns + ' turns for other work meanwhile), inner unlock ' + Math.round(innerMs) + ' ms');
    });

    await sub('step 6e requirements 3 and 7, design 4: after an outer unlock no sealed value is in the notebook\'s screens, markup, boxes, accessibility tree, search, print sheet, title or live region; each shows "Locked" with "Show sensitive entries", or "Not written"; the line near the top says so', async () => {
      const nb = await sealedFile('LOCKED');
      await page.goto(nb.url + '#route=download');
      await unlockPw(PW);
      assert.equal(await innerState(), 'Sensitive entries are locked: passwords, account numbers, the Social Security number and attached copies.');
      assert.ok(await page.eval("!!document.getElementById('inner-open-top')"));
      const seen = [];
      for (const p of nbMod.ALL_PARTS) {
        await showPart(p.key);
        seen.push(await pageDump(), await axDump());
      }
      // Each sealed field: "Locked" and the one button, or "Not written".
      await showPart('online');
      assert.equal(await page.eval("document.getElementById('sl-o1-password').innerText.replace(/\\s+/g, ' ').trim()"), 'Password: Locked Show sensitive entries');
      assert.equal(await page.eval("document.getElementById('io-sl-o1-password').getAttribute('aria-label')"), 'Show sensitive entries: the password for Example Mail');
      assert.equal(await page.eval("document.getElementById('sl-o1-second').innerText.replace(/\\s+/g, ' ').trim()"), 'Second sign-in step: Locked Show sensitive entries');
      assert.equal(await page.eval("document.getElementById('sl-o2-password').innerText.replace(/\\s+/g, ' ').trim()"), 'Password: Not written');
      assert.equal(await page.eval("document.getElementById('sl-o2-second').innerText.replace(/\\s+/g, ' ').trim()"), 'Second sign-in step: Not written');
      await shootAt('6e-sealed-locked', 'online-h');
      await showPart('about');
      assert.match(await page.eval("document.getElementById('sl-about-ssn').innerText.replace(/\\s+/g, ' ')"), /^Social Security number: Locked/);
      await showPart('attachments');
      assert.match(await page.eval("document.getElementById('copy-text-f1').textContent"), /^Copy attached: .*\(locked\)$/);
      assert.ok(await page.eval("!!document.getElementById('io-copy-f1') && !document.getElementById('open-f1')"), 'the copy cannot be opened, only asked for');
      // Search: nothing sealed is found, and it says why.
      for (const v of ['ESB-7788', 'POL-9911', 'blue flowerpot', 'green phone']) {
        await setValue('search', v);
        const st = await page.eval("document.getElementById('search-status').textContent");
        assert.match(st, /^Nothing in the notebook matches/, v);
        assert.match(st, /Sensitive entries are locked, so they were not searched\.$/, v);
        seen.push(await pageDump());
      }
      await setValue('search', 'Example');
      assert.match(await page.eval("document.getElementById('search-status').textContent"), /Found in .* Sensitive entries are locked, so they were not searched\.$/);
      seen.push(await pageDump(), await axDump());
      await page.click('search-clear');
      // Print a paper copy (step 6f), without passwords and numbers: each sealed value that is held is "In the locked notebook".
      await openPrintPage();
      seen.push(await pageDump());
      const printed = await paperText();
      for (const line of ['Account: In the locked notebook', 'Policy number: In the locked notebook', 'Keys or access: In the locked notebook', 'Account number: In the locked notebook',
        'Password: In the locked notebook', 'Second sign-in step: In the locked notebook', 'Social Security number: In the locked notebook', 'Attached copy: In the locked notebook']) {
        assert.ok(printed.includes(line), 'printed: ' + line);
      }
      assert.ok(printed.includes('Example Sealed Bank') && printed.includes('Joint with Bea Sealed Example'), 'everything else is printed');
      seen.push(printed, await pageDump());
      await endPrint();
      // With everything chosen, the page offers the same button and does not print yet.
      await page.click('print-with');
      assert.ok(await page.eval("!!document.getElementById('print-inner')"));
      assert.equal(await page.eval("document.getElementById('print-go').disabled"), true);
      seen.push(await pageDump());
      await page.click('print-back');
      // The live region and the title, after a save and a lock.
      seen.push(await page.eval("document.title + ' ' + document.getElementById('announce').textContent"));
      const all = seen.join('\n');
      for (const v of SEALED_VALUES) assert.ok(!all.includes(v), 'found in the page while the inner lock is closed: ' + v);
      assert.equal(page.exceptions.length, 0, 'no script error: ' + J(page.exceptions));
    });

    await sub('step 6e requirement 7: "Show sensitive entries" opens one small form in place ("Type your password again", "Use the recovery key instead"); a wrong secret is an alert tied to the box; the right one shows the values, says so, and puts the focus back where it was; by keyboard alone', async () => {
      const nb = await sealedFile('ASK');
      await page.goto(nb.url + '#route=download');
      await unlockPw(PW);
      await showPart('online');
      // By keyboard: Tab to the button, Enter.
      await page.eval("document.getElementById('sl-o1-password').focus()");
      await page.key('Tab', 9);
      assert.equal(await focused(), 'io-sl-o1-password');
      await page.key('Enter', 13);
      await page.waitFor("!!document.getElementById('inner-ask')");
      assert.equal(await focused(), 'inner-pw', 'the focus goes into the box');
      assert.equal(await page.eval("document.querySelector('label[for=inner-pw]').textContent"), 'Type your password again');
      assert.equal(await page.eval("document.getElementById('inner-ask').getAttribute('role')"), 'group');
      assert.equal(await page.eval("document.getElementById('inner-ask').previousElementSibling.id"), 'sl-o1-password', 'opened in place, under the field');
      assert.equal(await page.eval("document.getElementById('io-sl-o1-password').hidden"), true, 'the button it came from is out of the way');
      const group = (await axTree()).find((n) => n.role && n.role.value === 'group' && n.name && n.name.value === 'Type your password again');
      assert.ok(group, 'the form is a group named by its label');
      await shootAt('6e-type-again', 'online-h');
      // A wrong password: an alert tied to the box; the box is emptied and keeps the focus.
      await typeAgain('walnut orbit candle ferns');
      assert.equal(await page.eval("document.getElementById('inner-ask-error').textContent"), 'That did not open the sensitive entries. Please check what you typed and try again.');
      assert.equal(await page.eval("document.getElementById('inner-ask-error').getAttribute('role')"), 'alert');
      assert.match(await page.eval("document.getElementById('inner-pw').getAttribute('aria-describedby')"), /inner-ask-error/);
      assert.equal(await page.eval("document.getElementById('inner-pw').value"), '');
      assert.equal(await focused(), 'inner-pw');
      // Cancel puts the focus back on the button; the recovery key works as well as the password.
      await page.click('inner-cancel');
      assert.equal(await focused(), 'io-sl-o1-password');
      assert.equal(await page.eval("!!document.getElementById('inner-ask')"), false);
      await openInnerForm('io-sl-o1-password');
      await page.click('inner-switch');
      await page.waitFor("document.activeElement && document.activeElement.id === 'inner-key'");
      assert.equal(await page.eval("document.querySelector('label[for=inner-key]').textContent"), 'Type your recovery key');
      assert.equal(await page.eval("document.getElementById('inner-switch').textContent"), 'Use the password instead');
      await page.type('inner-key', nb.key.toLowerCase(), true);
      await page.waitFor("!document.getElementById('inner-ask')", 60000);
      assert.equal(await focused(), 'sl-o1-password', 'the focus is back on the field it was opened from');
      assert.equal(await innerState(), 'Sensitive entries are open until you lock the notebook.');
      await page.waitFor("document.getElementById('announce').textContent === 'Sensitive entries are open until you lock the notebook.'");
      // The values are there: the password masked until Show, the rest shown.
      assert.match(await page.eval("document.getElementById('sl-o1-password').innerText"), /^Password: •+/);
      await page.click('reveal-o1');
      assert.match(await page.eval("document.getElementById('sl-o1-password').innerText"), /pebble-harbour-4417/);
      assert.match(await partText('online'), /Second sign-in step: Codes from the green phone/);
      await showPart('online');
      await shootAt('6e-sealed-shown', 'online-h');
      assert.match(await partText('money'), /Account: ESB-7788-1234/);
      assert.match(await partText('property'), /Keys or access: Spare key under the blue flowerpot/);
      await showPart('attachments');
      assert.ok(await page.eval("!!document.getElementById('open-f1')"));
      // Search now sees what is open (secrets never), and says nothing about a lock.
      await setValue('search', 'ESB-7788');
      assert.match(await page.eval("document.getElementById('search-status').textContent"), /^Found in 1 place\. Choose one to go to it\.$/);
      await setValue('search', 'pebble-harbour');
      assert.match(await page.eval("document.getElementById('search-status').textContent"), /^Nothing in the notebook matches/);
      await page.click('search-clear');
      // Print with everything: every sealed value is on the paper now.
      const printed = await paperText({ all: true });
      for (const v of ['ESB-7788-1234', 'POL-9911-EX', 'pebble-harbour-4417', '000-77-1234']) assert.ok(printed.includes(v), 'printed ' + v);
      assert.ok(!printed.toLowerCase().includes('in the locked notebook'));
      await page.click('print-back');
      // Lock: the inner lock closes with it; unlocking opens the outer part only.
      await page.click('lock');
      await unlockPw(PW);
      assert.match(await innerState(), /^Sensitive entries are locked/);
      assert.doesNotMatch(await pageDump(), /pebble-harbour-4417/);
      assert.equal(page.exceptions.length, 0, 'no script error: ' + J(page.exceptions));
    });

    await sub('step 6e requirement 6: a lock asked for while the inner lock is being opened waits for it (the page is held), then locks with the values dropped; the next unlock opens the outer part only', async () => {
      const nb = await sealedFile('LOCK WHILE INNER');
      await page.goto(nb.url + '#route=download');
      await unlockPw(PW);
      const before = page.exceptions.length;
      await openInnerForm('inner-open-top');
      await page.type('inner-pw', PW, true);
      await askHidden();
      assert.match(await screenNow(), /^unlocked/, 'the lock waits for the inner lock to open');
      assert.equal(await page.eval('document.body.inert || document.getElementById("app").inert'), true, 'the page takes no input meanwhile');
      await page.waitFor("!!document.getElementById('unlock-pw')", 60000);
      assert.doesNotMatch(await pageDump(), /pebble-harbour-4417|ESB-7788-1234/);
      await unlockPw(PW);
      assert.match(await innerState(), /^Sensitive entries are locked/);
      assert.doesNotMatch(await pageDump(), /pebble-harbour-4417|ESB-7788-1234/);
      assert.equal(page.exceptions.length, before, 'no script error: ' + J(page.exceptions.slice(before)));
    });

    await sub('step 6e requirement 7: the same button wherever the inner lock is needed (writing a sealed field, attaching, opening a copy, deleting an entry holding one, printing, changing the password), each time with the focus back where it was; an entry holding no sealed value is deleted as before', async () => {
      const nb = await sealedFile('WHEREVER');
      const reopen = async () => { await page.goto(nb.url + '#route=download'); await unlockPw(PW); };
      // Writing: the change form shows the sealed fields as "Locked" / "Not written" with the button; what was typed elsewhere is kept.
      await reopen();
      await showPart('online');
      await page.click('edit-o1');
      await page.waitFor("!!document.getElementById('o-site')");
      assert.equal(await page.eval("!!document.getElementById('o-password')"), false, 'no box for a sealed field while the inner lock is closed');
      assert.match(await page.eval("document.getElementById('o-password-locked').innerText"), /Password\s+Locked\s+Show sensitive entries/);
      assert.match(await page.eval("document.getElementById('o-notes-hint').textContent"), /^Notes are not behind the inner lock; put numbers and passwords in their own boxes\.$/);
      await setValue('o-user', 'ada.changed@example.com');
      await openInnerForm('o-password-open');
      await typeAgain(PW);
      assert.equal(await focused(), 'o-password', 'the focus is in the box it was opened for');
      assert.equal(await page.eval("document.getElementById('o-password').value"), 'pebble-harbour-4417');
      assert.equal(await page.eval("document.getElementById('o-user').value"), 'ada.changed@example.com', 'what was typed is kept');
      await setValue('o-password', 'a-new-made-up-pass-55');
      await page.click('o-done');
      const saved = await saveByDownload();
      const back = await readWhole(vaultOf(readFileSync(saved.path, 'utf8')), { password: PW });
      assert.equal(back.data.online[0].password, 'a-new-made-up-pass-55');
      assert.equal(back.data.online[0].user, 'ada.changed@example.com');
      assert.equal(back.data.money[0].account, 'ESB-7788-1234', 'every other sealed value kept');
      // A new entry with the inner lock closed: its sealed fields say "Not written"; it is added without them.
      await reopen();
      await showPart('online');
      await page.click('add-online');
      assert.match(await page.eval("document.getElementById('o-password-locked').innerText"), /Password\s+Not written\s+Show sensitive entries/);
      assert.equal(await page.eval("document.getElementById('o-password-open').getAttribute('aria-label')"), 'Show sensitive entries: to write the password');
      await page.type('o-site', 'Example News');
      await page.click('o-done');
      assert.match(await partText('online'), /Example News/);
      // Deleting: an entry holding a sealed value asks first; one holding none is deleted as before.
      await page.click('del-o2');
      await page.waitFor("!!document.getElementById('confirm-del-o2')");
      await page.click('confirm-del-o2');
      await page.click('del-o1');
      await page.waitFor("!!document.getElementById('inner-ask')");
      assert.match(await page.eval("document.getElementById('inner-ask-hint').textContent"), /^This entry holds sensitive entries, so they must be shown before it can be deleted\./);
      assert.equal(await page.eval("!!document.getElementById('confirm-del-o1')"), false);
      await page.type('inner-pw', PW, true);
      await page.waitFor("!document.getElementById('inner-ask')", 60000);
      assert.equal(await focused(), 'del-o1');
      await page.click('del-o1');
      await page.click('confirm-del-o1');
      assert.doesNotMatch(await partText('online'), /Example Mail/);
      // Attaching a document, and opening the attached copy.
      for (const [id, after] of [['attach', 'attach'], ['io-copy-f1', 'open-f1'], ['attach-to-f2', 'attach-to-f2']]) {
        await reopen();
        await showPart('attachments');
        await page.click(id);
        await page.waitFor("!!document.getElementById('inner-ask')");
        if (id !== 'io-copy-f1') assert.match(await page.eval("document.getElementById('inner-ask-hint').textContent"), /^Attached copies are behind the inner lock/);
        await page.type('inner-pw', PW, true);
        await page.waitFor("!document.getElementById('inner-ask')", 60000);
        assert.equal(await focused(), after, id + ': the focus is back');
      }
      // Printing the sealed values.
      await reopen();
      await openPrintPage();
      await page.click('print-with');
      await openInnerForm('print-inner');
      await typeAgain(PW);
      assert.equal(await focused(), 'print-understand', 'the focus goes to the box to tick');
      assert.equal(await page.eval("document.getElementById('print-with').checked"), true, 'the choice is kept');
      assert.ok((await paperText({ all: true })).includes('POL-9911-EX'));
      await page.click('print-back');
      // Changing the password: asked for first, with the reason; then the change screen.
      await reopen();
      await page.click('change-pw');
      await page.waitFor("!!document.getElementById('inner-ask')");
      assert.match(await page.eval("document.getElementById('inner-ask-hint').textContent"), /^Changing the password locks everything again with new keys/);
      assert.equal(await page.eval("!!document.getElementById('new-pw1')"), false);
      await page.type('inner-pw', PW, true);
      await page.waitFor("!!document.getElementById('new-pw1')", 60000);
      assert.equal(await focused(), 'new-pw1');
      assert.equal(await page.eval("!!document.getElementById('change-v1-note')"), false, 'a version 2 notebook is not told about the earlier lock');
      assert.equal(page.exceptions.length, 0, 'no script error: ' + J(page.exceptions));
    });

    await sub('step 6e requirement 5 (download route): a Save, and a backup, with the inner lock closed keep the inner part and the inner wraps byte for byte; the saved file opens with every sealed value', async () => {
      const nb = await sealedFile('CLOSED SAVE');
      await page.goto(nb.url + '#route=download');
      await unlockPw(PW);
      await addPerson('Cy Sealed Example');
      const saved = await saveByDownload();
      const a = JSON.parse(nb.vault), b = JSON.parse(vaultOf(readFileSync(saved.path, 'utf8')));
      assert.equal(core.canon(b.sealed), core.canon(a.sealed));
      assert.equal(core.canon(b.wraps), core.canon(a.wraps));
      assert.notEqual(b.content.ct, a.content.ct);
      const back = await readWhole(core.canon(b), { password: PW });
      assert.equal(back.data.people[1].name, 'Cy Sealed Example');
      for (const [k, f] of [['money', 'account'], ['insurance', 'policy'], ['online', 'password']]) assert.equal(back.data[k][0][f], SEALED_DATA[k][0][f]);
      assert.equal(back.data.about.ssn, SEALED_DATA.about.ssn);
      assert.equal(sha(back.files[0].bytes), sha(SEALED_COPY));
      const dl = await browser.expectDownload(newDir());
      await page.click('backup');
      const bk = await dl.done;
      const c = JSON.parse(vaultOf(readFileSync(bk.path, 'utf8')));
      assert.equal(core.canon(c.sealed), core.canon(a.sealed), 'the backup too');
      assert.equal((await readWhole(core.canon(c), { recoveryKey: nb.key })).data.online[0].password, 'pebble-harbour-4417');
    });

    await sub('step 6e review: a sealed value changed and saved is the one a later save with the inner lock closed keeps (edit, Save, Lock, unlock, an ordinary change, Save, Lock, unlock, show); the same through the locked unsaved copy', async () => {
      const nb = await sealedFile('SEQUENCE');
      const fileOf = (saved) => vaultOf(readFileSync(saved.path, 'utf8'));
      const pwInBox = async () => {
        await showPart('online');
        await page.click('edit-o1');
        await page.waitFor("!!document.getElementById('o-password')");
        return page.eval("document.getElementById('o-password').value");
      };
      await page.goto(nb.url + '#route=download');
      await unlockPw(PW);
      await showSensitive();
      assert.equal(await pwInBox(), 'pebble-harbour-4417');
      await setValue('o-password', 'first-made-up-change-11');
      await page.click('o-done');
      const one = fileOf(await saveByDownload());
      assert.notEqual(core.canon(JSON.parse(one).sealed), core.canon(JSON.parse(nb.vault).sealed), 'a new inner part was sealed');
      // Lock; unlock (outer only, from the page's own newest text); an ordinary change; Save.
      await page.click('lock');
      await unlockPw(PW);
      assert.match(await innerState(), /^Sensitive entries are locked/);
      await addPerson('Eve Sequence Example');
      const two = fileOf(await saveByDownload());
      assert.equal(core.canon(JSON.parse(two).sealed), core.canon(JSON.parse(one).sealed), 'the closed save writes back the NEWEST inner part, not the one the page first opened');
      const backTwo = await readWhole(two, { password: PW });
      assert.equal(backTwo.data.online[0].password, 'first-made-up-change-11');
      assert.ok(backTwo.data.people.some((p) => p.name === 'Eve Sequence Example'));
      assert.equal(backTwo.data.about.ssn, SEALED_DATA.about.ssn);
      assert.equal(sha(backTwo.files[0].bytes), sha(SEALED_COPY));
      // Lock; unlock; show: the page itself has the changed value.
      await page.click('lock');
      await unlockPw(PW);
      await showSensitive();
      assert.equal(await pwInBox(), 'first-made-up-change-11');
      // Changed again and NOT saved: the lock keeps it in the locked unsaved copy; after the unlock a
      // closed Save writes that copy's inner part.
      await setValue('o-password', 'second-made-up-change-22');
      await page.click('o-done');
      await page.click('lock');
      await page.waitFor("!!document.getElementById('pending-note')", 60000);
      await unlockPw(PW);
      assert.match(await innerState(), /^Sensitive entries are locked/);
      await addPerson('Fay Sequence Example');
      const three = fileOf(await saveByDownload());
      const backThree = await readWhole(three, { recoveryKey: nb.key });
      assert.equal(backThree.data.online[0].password, 'second-made-up-change-22');
      assert.ok(backThree.data.people.some((p) => p.name === 'Fay Sequence Example'));
      assert.equal(backThree.data.money[0].account, SEALED_DATA.money[0].account);
      assert.equal(sha(backThree.files[0].bytes), sha(SEALED_COPY));
    });

    await sub('step 6e requirement 6: the locked unsaved copy with the inner lock closed and with it open: a whole version 2 file; its outer part holds no sealed value; a new notebook\'s unprinted recovery key goes in its inner part and comes back', async () => {
      const nb = await sealedFile('PENDING');
      // Closed: the stored inner part is carried over; only the outer part is sealed.
      await page.goto(nb.url + '#route=download');
      await unlockPw(PW);
      await addPerson('Dee Pending Example');
      await watchSeals();
      await page.click('lock');
      await page.waitFor("!!document.getElementById('pending-note')", 60000);
      let seals = await sealsSeen();
      assert.equal(seals.length, 1, 'with the inner lock closed only the outer part is sealed');
      assert.ok(seals[0].includes('Dee Pending Example'));
      for (const v of SEALED_VALUES) assert.ok(!seals[0].includes(v), 'the outer part of the locked copy holds ' + v);
      await unlockPw(PW);
      assert.match(await peopleText(), /Dee Pending Example/);
      assert.match(await innerState(), /^Sensitive entries are locked/);
      await openInnerForm('inner-open-top');
      await typeAgain(PW);
      assert.match(await partText('online'), /Codes from the green phone/, 'the carried inner part opens');
      // Open: both parts sealed afresh; a sealed value changed before the lock is in the inner part only.
      await showPart('online');
      await page.click('edit-o1');
      await setValue('o-second', 'Codes from the made-up red phone');
      await page.click('o-done');
      await watchSeals();
      await page.click('lock');
      await page.waitFor("!!document.getElementById('pending-note')", 60000);
      seals = await sealsSeen();
      assert.equal(seals.length, 2, 'with the inner lock open both parts are sealed');
      const [innerPart, outerPart] = seals;
      assert.ok(innerPart.includes('Codes from the made-up red phone') && innerPart.includes('pebble-harbour-4417'));
      for (const v of SEALED_VALUES.concat(['Codes from the made-up red phone'])) assert.ok(!outerPart.includes(v), 'the outer part holds ' + v);
      await unlockKey(nb.key);
      assert.match(await innerState(), /^Sensitive entries are locked/, 'it unlocks with the inner lock closed');
      await openInnerForm('inner-open-top');
      await typeAgain(PW);
      assert.match(await partText('online'), /Codes from the made-up red phone/);
      // A new notebook locked on its recovery key page: the key is in the inner part, never the outer.
      const drive = join(tmp, 'DRIVE PENDING RK ' + (++fresh));
      mkdirSync(drive);
      copyFileSync(DIST_HTML, join(drive, BLANK_NAME));
      await page.goto(pathToFileURL(join(drive, BLANK_NAME)).href + '#route=download');
      await page.click('start-new');
      await page.type('pw1', PW);
      await page.type('pw2', PW, true);
      await page.waitFor("!!document.getElementById('rk')", 60000);
      const key = await keyGroups();
      await watchSeals();
      await hideTab();
      seals = await sealsSeen();
      assert.equal(seals.length, 2);
      assert.ok(seals[0].includes(key.replace(/ /g, '')) || seals[0].includes(key), 'the key is in the inner part');
      assert.ok(!seals[1].includes(key) && !seals[1].includes(key.replace(/ /g, '')), 'and not in the outer part');
      await page.type('unlock-pw', PW, true); // this unlock brings back the key page, not the notebook
      await page.waitFor("!!document.getElementById('rk')", 60000);
      assert.equal(await keyGroups(), key, 'the unprinted key comes back');
      assert.equal(page.exceptions.length, 0, 'no script error: ' + J(page.exceptions));
    });

    await sub('step 6e requirement 1: a version 1 notebook shows everything, with one calm line about its earlier lock and no inner lock; it saves as version 1; "Change password" makes it version 2 with every value in its place', async () => {
      const v1 = await createV1(PW, { iterations: 1000 });
      const vault = await core.sealVault(v1.session, core.encodePayload(SEALED_DATA, [{ id: 'f1', bytes: new Uint8Array(SEALED_COPY) }]));
      const dir = join(tmp, 'VERSION ONE ' + (++fresh));
      mkdirSync(dir);
      const path = join(dir, NOTEBOOK_NAME);
      writeFileSync(path, pageMod.assemblePage(PARTS_NOW, vault));
      await page.goto(pathToFileURL(path).href + '#route=download');
      await unlockPw(PW);
      assert.equal(await innerState(), 'This notebook has the earlier lock and works as before. "Change password" gives it the stronger lock, and an inner lock for sensitive entries.');
      await shoot('6e-version-1-line');
      assert.match(await partText('money'), /Account: ESB-7788-1234/);
      assert.match(await partText('online'), /Second sign-in step: Codes from the green phone/);
      await showPart('attachments');
      assert.ok(await page.eval("!!document.getElementById('open-f1')"));
      assert.equal(await page.eval("document.querySelectorAll('.inner-open-btn').length"), 0, 'no "Show sensitive entries" anywhere');
      await showPart('online');
      await page.click('edit-o1');
      assert.equal(await page.eval("document.getElementById('o-password').value"), 'pebble-harbour-4417');
      assert.equal(await page.eval("!!document.getElementById('o-notes-hint')"), false, 'no inner-lock hint on a notebook with no inner lock');
      await page.click('o-cancel');
      await addPerson('Eve Version One Example');
      const saved = await saveByDownload();
      const sv = vaultOf(readFileSync(saved.path, 'utf8'));
      assert.equal(core.canon(core.readVault(sv).header), core.canon(core.readVault(vault).header), 'saved as version 1, the same header');
      const old = await v1core.openVault(sv, { password: PW });
      assert.ok(new TextDecoder().decode(old.payload).includes('Eve Version One Example'), 'the build before version 2 opens it');
      // Change password: version 2, everything in place, the inner lock open.
      await page.click('change-pw');
      await page.waitFor("!!document.getElementById('new-pw1')");
      assert.match(await page.eval("document.getElementById('change-v1-note').textContent"), /^This also gives the notebook the stronger lock, and an inner lock for sensitive entries/);
      await page.type('new-pw1', PW2);
      await page.type('new-pw2', PW2, true);
      await page.waitFor("!!document.getElementById('rk')", 60000);
      const newKey = await keyGroups();
      const file = await saveChangeByDownload();
      await page.click('copy-done');
      await page.click('copy-confirm');
      await page.waitFor(MAIN_UP);
      assert.equal(await innerState(), 'Sensitive entries are open until you lock the notebook.');
      const v2 = vaultOf(readFileSync(file.path, 'utf8'));
      const h = core.readVault(v2).header;
      assert.equal(h.version, 2);
      assert.deepEqual([h.kdf.password.name, h.kdf.password.N], ['scrypt', 131072]);
      assert.equal(h.vaultId, core.readVault(vault).header.vaultId);
      const want = nbMod.normalizeData(core.decodePayload(old.payload).data);
      for (const secret of [{ password: PW2 }, { recoveryKey: newKey }]) {
        const back = await readWhole(v2, secret);
        assert.deepEqual(back.data, want, 'every value in its place');
        assert.equal(sha(back.files[0].bytes), sha(SEALED_COPY));
      }
      assert.equal(await opens(v2, { password: PW }), 'unlock');
      assert.equal(page.exceptions.length, 0, 'no script error: ' + J(page.exceptions));
    });

    await sub('step 6e design 6: the page of the build before version 2 (' + V1_COMMIT + ') says a version 2 notebook was "made by a newer version", opened or brought in', async () => {
      const prevBlank = earlier.frozen(V1_COMMIT, 'dist/' + BLANK_NAME).toString('utf8');
      const nb = await sealedFile('NEWER');
      const dir = join(tmp, 'PREVIOUS PAGE ' + (++fresh));
      mkdirSync(dir);
      const filled = join(dir, NOTEBOOK_NAME);
      const block = '<script type="application/json" id="jic-vault">';
      assert.ok(prevBlank.includes(block + 'null<'));
      writeFileSync(filled, prevBlank.replace(block + 'null<', block + nb.vault + '<'));
      await page.goto(pathToFileURL(filled).href + '#route=download');
      await page.waitFor("!!document.getElementById('unlock-pw')");
      await page.type('unlock-pw', PW, true);
      await page.waitFor("(document.getElementById('unlock-error') || {}).textContent", 60000);
      assert.equal(await page.eval("document.getElementById('unlock-error').textContent"), 'This notebook was made by a newer version of Just In Case. Open it with the "Open Just In Case" file that came with it.');
      const blank = join(dir, BLANK_NAME);
      writeFileSync(blank, prevBlank);
      await toBringScreen(pathToFileURL(blank).href + '#route=download');
      await pick(nb.path);
      await page.waitFor(BRING_OUTCOME, 60000);
      assert.equal(await bringError(), 'That notebook was made by a newer version of Just In Case than this copy, so this copy cannot bring it in. Keep using the file it is in.');
    });

    await sub('step 6e requirement 6: bringing in a version 2 notebook ("I already have a notebook") opens its outer part, keeps its inner part, and saves it with both', async () => {
      const nb = await sealedFile('BRING V2');
      await toBringScreen(blankCopy('BRING V2').url + '#route=download');
      await pick(nb.path);
      await page.waitFor("!!document.getElementById('unlock-pw')", 60000);
      await unlockPw(PW);
      assert.match(await innerState(), /^Sensitive entries are locked/);
      const saved = await saveByDownload();
      const b = JSON.parse(vaultOf(readFileSync(saved.path, 'utf8')));
      assert.equal(core.canon(b.sealed), core.canon(JSON.parse(nb.vault).sealed));
      assert.equal((await readWhole(core.canon(b), { password: PW })).data.insurance[0].policy, 'POL-9911-EX');
    });

    await sub('network log: zero requests beyond the page file itself; no CSP complaint; no script error', async () => {
      const schemes = {};
      for (const r of page.requests) { const s = r.url.split(':')[0]; schemes[s] = (schemes[s] || 0) + 1; }
      results.observations.requestSchemes = schemes;
      results.observations.requests = page.requests.map((r) => r.type + ' ' + r.url.replace(tmp, '<tmp>'));
      log('network events by scheme: ' + J(schemes));
      for (const r of page.requests) {
        assert.ok(/^(file|blob|about|data):/.test(r.url), 'a request went out: ' + r.url);
        if (r.url.startsWith('file:')) assert.ok(r.type === 'Document' && /\/(Open Just In Case|Just In Case \(blank copy\))\.html$/.test(decodeURIComponent(r.url.split('#')[0])), 'only the page itself is read from disk: ' + r.url);
      }
      const csp = page.logs.filter((l) => /Content Security Policy|Refused to/i.test(l.text || ''));
      assert.deepEqual(csp, [], 'CSP complaints');
      assert.deepEqual(page.exceptions, [], 'script errors');
      results.observations.dialogs = page.dialogs;
    });

    // ---- Step 6f: the paper copy, "Keeping it safe", and the browsers (docs/paper-copy-and-keeping-safe.md,
    // section 5, items 1 to 8). The notebooks are made-up (SEALED_DATA above): version 1 (everything in the
    // page), version 2 with the inner lock closed, and version 2 with it open.
    const v1File = async (label) => {
      const v1 = await createV1(PW, { iterations: 1000 });
      const vault = await core.sealVault(v1.session, core.encodePayload(SEALED_DATA, [{ id: 'f1', bytes: new Uint8Array(SEALED_COPY) }]));
      const dir = join(tmp, 'PAPER V1 ' + label + ' ' + (++fresh));
      mkdirSync(dir);
      const path = join(dir, NOTEBOOK_NAME);
      writeFileSync(path, pageMod.assemblePage(PARTS_NOW, vault));
      return { path, url: pathToFileURL(path).href };
    };
    // Open a notebook in one of its three states, on the main screen.
    const openState = async (state, label) => {
      const nb = state === 'version 1' ? await v1File(label) : await sealedFile(label);
      await page.goto(nb.url + '#route=download');
      await unlockPw(PW);
      if (state === 'version 2, inner lock open') await showSensitive();
      return nb;
    };
    const STATES = ['version 1', 'version 2, inner lock closed', 'version 2, inner lock open'];
    const IN_LOCKED_RE = /In the locked notebook/g;
    const sheetMarkup = () => page.eval("document.getElementById('print-sheet').outerHTML");
    const writePdf = async (name) => {
      const r = await page.send('Page.printToPDF', { printBackground: false, preferCSSPageSize: false });
      writeFileSync(join(screens, name), Buffer.from(r.data, 'base64'));
    };

    await sub('step 6f item 1: without passwords and numbers, no sealed value and no attached byte is anywhere in the print sheet\'s markup or text, nor in the rest of the page, for a version 1 notebook, a version 2 notebook with the inner lock closed, and one with it open', async () => {
      for (const state of STATES) {
        await openState(state, 'ITEM1');
        await openPrintPage();
        if (state === 'version 2, inner lock closed') await shoot('6f-print-without');
        const printed = await paperText();
        const markup = await sheetMarkup();
        const dump = await pageDump();
        for (const v of SEALED_VALUES) {
          assert.ok(!printed.includes(v), state + ': ' + v + ' in the sheet\'s text');
          assert.ok(!markup.includes(v), state + ': ' + v + ' in the sheet\'s markup');
          assert.ok(!dump.includes(v), state + ': ' + v + ' in the page');
        }
        assert.ok(!/<img|blob:|<code/.test(markup), state + ': no picture and no value markup');
        assert.match(printed, /Passwords and numbers are left out of this copy\. They are in the locked notebook, which opens with the password or the printed recovery key\./);
        assert.ok(printed.includes('Example Sealed Bank') && printed.includes('Example Mail'), state + ': the rest is printed');
        if (state === 'version 2, inner lock closed') await writePdf('6f-paper-copy-without.pdf');
        await endPrint();
      }
      assert.equal(page.exceptions.length, 0, 'no script error: ' + J(page.exceptions));
    });

    await sub('step 6f item 2: "In the locked notebook" appears exactly for the sealed fields that hold a value (nine here: the Social Security number, five account, policy and access numbers, the password and second step of one account, one attached copy); an empty one prints nothing; the same in all three states', async () => {
      for (const state of STATES) {
        await openState(state, 'ITEM2');
        const printed = await paperText();
        assert.equal((printed.match(IN_LOCKED_RE) || []).length, 9, state);
        for (const line of ['Social Security number: In the locked notebook', 'Account: In the locked notebook', 'Policy number: In the locked notebook', 'Keys or access: In the locked notebook',
          'Account number: In the locked notebook', 'Password: In the locked notebook', 'Second sign-in step: In the locked notebook', 'Attached copy: In the locked notebook']) {
          assert.ok(printed.includes(line), state + ': ' + line);
        }
        // Example Shop holds no password: its entry says nothing of one. A document without a copy says nothing of a copy.
        const shop = await page.eval("[...document.querySelectorAll('#print-sheet .card')].find((c) => c.innerText.includes('Example Shop')).innerText");
        assert.doesNotMatch(shop, /Password|Second sign-in|locked/i, state);
        const deed = await page.eval("[...document.querySelectorAll('#print-sheet .card')].find((c) => c.innerText.includes('Deed (no copy)')).innerText");
        assert.doesNotMatch(deed, /Attached copy|locked/i, state);
        assert.match(deed, /Where the original is kept: Example Sealed Bank box/);
        await endPrint();
      }
    });

    await sub('step 6f item 3: with everything: refused until the inner lock is open and the box is ticked; then every value is on the sheet, in a fixed-width type, and nothing says "In the locked notebook"; the choice and the tick survive showing the sensitive entries', async () => {
      await openState('version 2, inner lock closed', 'ITEM3');
      await openPrintPage();
      assert.equal(await page.eval("document.getElementById('print-without').checked"), true, 'without is chosen to begin with');
      assert.equal(await page.eval("document.getElementById('print-with-box').hidden"), true);
      assert.equal(await page.eval("document.getElementById('print-go').disabled"), false);
      await page.click('print-with');
      assert.equal(await page.eval("document.getElementById('print-with-box').hidden"), false);
      assert.equal(await page.eval("!!document.getElementById('print-inner')"), true, 'the same button as everywhere else');
      assert.equal(await page.eval("document.querySelector('label[for=print-understand]').textContent"), 'I understand: anyone who finds this paper can use every password on it.');
      assert.equal(await page.eval("document.getElementById('print-go').disabled"), true, 'refused: closed and not ticked');
      await page.click('print-understand');
      assert.equal(await page.eval("document.getElementById('print-go').disabled"), true, 'refused: closed, though ticked');
      assert.match(await page.eval("document.getElementById('print-why').textContent"), /show the sensitive entries first/);
      await shoot('6f-print-with-closed');
      await openInnerForm('print-inner');
      await typeAgain(PW);
      assert.equal(await focused(), 'print-understand');
      assert.equal(await page.eval("document.getElementById('print-with').checked && document.getElementById('print-understand').checked"), true, 'the choice and the tick are kept');
      assert.equal(await page.eval("!!document.getElementById('print-inner')"), false);
      assert.equal(await page.eval("document.getElementById('print-go').disabled"), false, 'allowed: open and ticked');
      await shoot('6f-print-with-ticked');
      await page.click('print-understand');
      assert.equal(await page.eval("document.getElementById('print-go').disabled"), true, 'refused: open, not ticked');
      await page.eval("window.__prints = 0; window.print = () => { window.__prints++; };");
      await mouseClick('print-go');
      assert.equal(await page.eval('window.__prints'), 0, 'a refused Print does nothing');
      assert.equal(await page.eval("!!document.getElementById('print-sheet')"), false);
      const printed = await paperText({ all: true });
      for (const v of SEALED_VALUES.filter((x) => !x.startsWith('A made-up will'))) assert.ok(printed.includes(v), 'on the sheet: ' + v);
      assert.doesNotMatch(printed, /In the locked notebook/);
      assert.ok(!printed.includes('A made-up will'), 'the attached copy is not printed');
      assert.match(printed, /This copy contains passwords and numbers\. Keep it locked away\. Shred it when it is replaced\./);
      const mono = await page.eval("[...document.querySelectorAll('#print-sheet code')].map((c) => c.textContent + '|' + getComputedStyle(c).fontFamily)");
      assert.ok(mono.length >= 8 && mono.every((m) => /mono|Courier|Consolas|Menlo/.test(m)), 'fixed-width: ' + J(mono));
      await writePdf('6f-paper-copy-with-everything.pdf');
      await endPrint();
      // A version 1 notebook has no inner lock: only the box.
      await openState('version 1', 'ITEM3 V1');
      await openPrintPage();
      await page.click('print-with');
      assert.equal(await page.eval("!!document.getElementById('print-inner')"), false);
      assert.equal(await page.eval("document.getElementById('print-go').disabled"), true);
      await page.click('print-understand');
      assert.equal(await page.eval("document.getElementById('print-go').disabled"), false);
    });

    await sub('step 6f item 4: unticked parts are absent from the sheet and named on the cover; nothing ticked disables Print and says "Tick at least one part."; Tick all and Untick all', async () => {
      await openState('version 2, inner lock closed', 'ITEM4');
      await openPrintPage();
      const boxes = await page.eval("[...document.querySelectorAll('#print-parts input[type=checkbox]')].map((b) => b.id + '=' + b.checked + ':' + b.labels[0].textContent)");
      assert.deepEqual(boxes.map((b) => b.split(':')[1]), [...SECTION_TITLES.filter((t) => t !== 'Documents' || true), 'What is still missing', 'First steps for the executor'].filter((t) => boxes.some((b) => b.endsWith(':' + t))), 'the notebook\'s order, then the two more');
      assert.ok(boxes.every((b) => b.includes('=true')), 'all ticked to begin with');
      assert.equal(await page.eval("document.getElementById('print-none-line').hidden"), true);
      await page.click('pp-money'); await page.click('pp-steps'); await page.click('pp-missing');
      const printed = await paperText();
      const markup = await sheetMarkup();
      assert.match(printed, /Parts left out: Money, What is still missing, First steps for the executor/);
      assert.ok(!printed.includes('Joint with Bea Sealed Example') && !markup.includes('Joint with Bea Sealed Example'), 'the Money part is absent');
      assert.ok(!printed.includes('First steps for the executor\nPrinted') && !markup.includes('print-missing') && !markup.includes('print-steps'));
      assert.ok(printed.includes('Example Mail'), 'a ticked part is there');
      // Each ticked part starts a page of its own, the cover has its own page.
      const breaks = await page.eval("(() => { const s = document.getElementById('print-sheet'); return [...s.querySelectorAll('.print-cover, .print-section')].map((e) => e.id); })()");
      assert.equal(breaks[0], 'print-cover');
      await endPrint();
      assert.match(await page.eval("document.getElementById('print-done').textContent"), /^Printed\. Write on the cover where you are keeping it, and tell your executor\.$/);
      await page.click('print-untick-all');
      assert.equal(await page.eval("document.querySelectorAll('#print-parts input:checked').length"), 0);
      assert.equal(await page.eval("document.getElementById('print-go').disabled"), true);
      assert.equal(await page.eval("document.getElementById('print-none-line').hidden"), false);
      assert.equal(await page.eval("document.getElementById('print-none-line').textContent"), 'Tick at least one part.');
      await page.eval("window.__prints = 0; window.print = () => { window.__prints++; };");
      await mouseClick('print-go');
      assert.equal(await page.eval('window.__prints + (document.getElementById("print-sheet") ? 1 : 0)'), 0);
      await shoot('6f-print-nothing-ticked');
      await page.click('print-tick-all');
      assert.equal(await page.eval("document.querySelectorAll('#print-parts input:checked').length"), boxes.length);
      assert.equal(await page.eval("document.getElementById('print-go').disabled"), false);
      // Everything ticked: nothing is "left out".
      assert.doesNotMatch(await paperText(), /Parts left out/);
      await endPrint();
    });

    await sub('step 6f item 5: the recovery key is never on the sheet (either kind); an attached document appears by its name and where the original is kept, and its bytes are not printed', async () => {
      const nb = await freshNotebook('PAPER KEY');
      await page.goto(nb.url + '#route=download');
      await unlockPw(PW);
      await showSensitive();
      for (const all of [false, true]) {
        const printed = await paperText({ all });
        const markup = await sheetMarkup();
        for (const form of [nb.key, nb.key.replace(/ /g, ''), nb.key.toLowerCase()]) assert.ok(!printed.includes(form) && !markup.includes(form), 'the recovery key (' + (all ? 'with everything' : 'without') + ')');
        for (const g of nb.key.split(' ')) assert.ok(!printed.includes(g), 'no group of the key: ' + g);
        await endPrint();
        await page.click('print-back');
      }
      const sealed = await sealedFile('ITEM5');
      await page.goto(sealed.url + '#route=download');
      await unlockPw(PW);
      await showSensitive();
      const printed = await paperText({ all: true });
      assert.match(printed, /example-sealed-will\.txt/);
      assert.match(printed, /Where the original is kept: The made-up desk drawer/);
      assert.ok(!printed.includes('A made-up will') && !(await sheetMarkup()).includes('A made-up will'));
      assert.equal(await page.eval("document.querySelectorAll('#print-sheet img, #print-sheet a, #print-sheet embed, #print-sheet object').length"), 0);
      assert.match(await page.eval("document.getElementById('print-always').innerText"), /Attached copies of documents are not printed\. The paper lists their names and where the originals are kept\.\s+The recovery key is never printed here\. It has its own sheet\./);
    });

    await sub('step 6f item 6: the sheet is emptied after printing (afterprint), on lock, and when the page is left; it exists only from Print', async () => {
      await openState('version 2, inner lock open', 'ITEM6');
      // After printing: emptied, then removed; the page says so; the print allowance (step 6d) is as before.
      await openPrintPage();
      assert.equal(await page.eval("!!document.getElementById('print-sheet')"), false, 'no sheet before Print');
      await paperText();
      await page.eval("window.__sheet = document.getElementById('print-sheet'); window.dispatchEvent(new Event('beforeprint'));");
      assert.ok((await page.eval('window.__sheet.childElementCount')) > 0);
      await endPrint();
      assert.equal(await page.eval("document.getElementById('print-sheet')"), null);
      assert.equal(await page.eval('window.__sheet.childElementCount'), 0, 'emptied');
      assert.equal(await page.eval("document.getElementById('print-done').hidden"), false);
      assert.doesNotMatch(await pageDump(), /pebble-harbour-4417|ESB-7788-1234/, 'nothing of the values left in the page');
      // Pressing Print again builds it again (a second printing).
      await paperText({ all: true });
      assert.ok((await sheetMarkup()).includes('pebble-harbour-4417'));
      // Leaving the page.
      await page.click('print-back');
      await page.waitFor(MAIN_UP);
      assert.equal(await page.eval("document.getElementById('print-sheet')"), null, 'gone when the page is left');
      await paperText({ all: true });
      await page.click('print-safe');
      await page.waitFor("!!document.getElementById('safe-back')");
      assert.equal(await page.eval("document.getElementById('print-sheet')"), null, 'gone when another screen is shown');
      // On lock: a lock asked for (hidden window), and the page leaving (pagehide).
      await page.click('safe-back');
      await page.waitFor("!!document.getElementById('print-go')");
      await paperText({ all: true });
      await askHidden();
      await page.waitFor("!!document.getElementById('unlock-pw')");
      assert.doesNotMatch(await pageDump(), /pebble-harbour-4417|ESB-7788-1234|Example Sealed Bank/);
      await unlockPw(PW);
      await showSensitive();
      await openPrintPage();
      await paperText({ all: true });
      await page.eval("window.dispatchEvent(new Event('pagehide'))");
      await page.waitFor("!!document.getElementById('unlock-pw')");
      assert.doesNotMatch(await pageDump(), /pebble-harbour-4417|ESB-7788-1234|Example Sealed Bank/);
      assert.equal(page.exceptions.length, 0, 'no script error: ' + J(page.exceptions));
    });

    const SAFE_WORDS = [
      ['The one rule', ['Never keep the recovery key in the same place as the flash drive. Whoever finds both can open the notebook.']],
      ['Where to keep things', ['The flash drive: somewhere safe from fire and theft, such as a home safe.',
        'The recovery key (the printed sheet): with the will and the power of attorney papers, or with your lawyer.',
        'A paper copy without passwords: with the will. A paper copy with passwords: in a safe or with your lawyer.',
        'A spare: copy "Open Just In Case" onto a second flash drive and keep it in another building.',
        'Tell your executor where each of these is. A short letter works. Do not write the password in the letter.']],
      ['Your password', ['Four or more unrelated words. Never a name, a date, an address or anything on your social media. Do not let a browser or a password manager on a shared computer remember it: answer Never when it offers.']],
      ['Sensitive entries', ['Passwords, account numbers and the like stay locked when the notebook opens, until you type your password again. That keeps them off the screen when you only came to look up a phone number. It is the same password: someone who knows it can open both.']],
      ['Copies on a computer or in cloud storage', ['A copy of the notebook file on a computer, in email or in cloud storage is only as safe as the password. Treat such a copy as if a stranger had it and could try passwords for years. Best: keep the notebook only on flash drives. If you do keep a copy elsewhere, use a long password of unrelated words, and remember that copy when you change the password.']],
      ['After you change the password', ['Older copies of the file still open with the old password and the old recovery key, for ever. Replace every spare with the new file, destroy the old recovery key sheet, and print the new one.']],
      ['Paper', ['Paper has no lock. Print without passwords unless you have a safe place for the paper. Use your own printer, take every page, and shred the old copy when you print a new one. "Save as PDF" makes an unlocked file: delete it afterwards.']],
      ['The computer you use', ['Use a computer you trust. A virus or a program that records typing can see everything while the notebook is open, and no lock can stop that. Lock the notebook when you step away; it also locks itself after five minutes untouched and when its window is hidden.']],
      ['Only use your own copy of the page', ['Someone who can change the file on the drive could swap the page for a look-alike that keeps your password. Keep the drive where the will is kept, and take a new blank copy only from the project\'s own website.']],
      ['If both the password and the recovery key are lost', ['Nobody can open the notebook, not even the people who made it. That is what makes it safe. Keep the recovery key sheet.']],
      ['Keep it up to date', ['Open the notebook once or twice a year, and after any big change: a new bank, a move, a new phone. An out-of-date notebook is the commonest way these fail.']]
    ];
    await sub('step 6f review: the sheet does not outlive a printing that did not happen: if the print box cannot be opened it goes at once and the page says so; if the browser never says the printing began or ended it goes when the time allowed runs out', async () => {
      const nb = await sealedFile('NOPRINT');
      await page.goto(nb.url + '#route=download&printgrace=2');
      await unlockPw(PW);
      await showSensitive();
      await openPrintPage();
      await page.click('print-with');
      await page.click('print-understand');
      // The print box cannot be opened.
      await page.eval("window.__prints = 0; window.print = () => { window.__prints++; throw new Error('no print box'); };");
      await page.click('print-go');
      await page.waitFor("!document.getElementById('print-done').hidden");
      assert.equal(await page.eval('window.__prints'), 1);
      assert.equal(await page.eval("document.getElementById('print-sheet')"), null, 'no sheet left');
      assert.equal(await page.eval("document.getElementById('print-done').textContent"), 'The print box could not be opened, so nothing was printed.');
      assert.doesNotMatch(await pageDump(), /pebble-harbour-4417|ESB-7788-1234/, 'nothing of the values left in the page');
      assert.ok(await page.eval("!!document.getElementById('print-go')"), 'the print page is still there to try again');
      // The print box opens, and the browser says nothing (no beforeprint, no afterprint): after the time allowed (2 seconds here) the sheet is gone.
      await page.eval("window.__prints = 0; window.print = () => { window.__prints++; };");
      await page.click('print-go');
      await page.waitFor("!!document.getElementById('print-sheet')");
      assert.ok((await sheetMarkup()).includes('pebble-harbour-4417'));
      assert.equal(await page.eval("document.getElementById('print-done').hidden"), true, 'the earlier line is gone');
      await page.waitFor("!document.getElementById('print-sheet')", 10000);
      assert.doesNotMatch(await pageDump(), /pebble-harbour-4417|ESB-7788-1234/);
      assert.ok(await page.eval(MAIN_UP + " || !!document.getElementById('print-go')"), 'the notebook is still open: only the sheet went');
      // A printing the browser does announce is left to afterprint: the sheet is not taken away under the print box.
      await page.eval("window.print = () => { window.__prints++; window.dispatchEvent(new Event('beforeprint')); };");
      await page.click('print-go');
      await page.waitFor("!!document.getElementById('print-sheet')");
      await sleep(600);
      assert.ok(await page.eval("!!document.getElementById('print-sheet')"), 'still there while the printing runs');
      await endPrint();
      assert.equal(await page.eval("document.getElementById('print-sheet')"), null);
      assert.equal(await page.eval("document.getElementById('print-done').textContent"), 'Printed. Write on the cover where you are keeping it, and tell your executor.');
    });

    await sub('step 6f item 7: "Keeping it safe" is in the menu, last, under "Help"; reachable with the inner lock closed; its sections and words are those of the document; linked from the print page, the recovery key sheet and "Change password"; a version 1 notebook shows the earlier-lock line in its place', async () => {
      await openState('version 2, inner lock closed', 'ITEM7');
      assert.deepEqual(await page.eval("[...document.querySelectorAll('#parts-menu .menu-head')].map((e) => e.textContent)"), ['For the executor', 'The notebook', 'Help']);
      assert.equal(await page.eval("[...document.querySelectorAll('#parts-menu .menu-item')].pop().id"), 'go-safe', 'last in the menu');
      assert.equal(await page.eval("document.getElementById('go-safe').closest('ul').previousElementSibling.textContent"), 'Help');
      assert.match(await innerState(), /^Sensitive entries are locked/);
      await page.click('go-safe');
      await page.waitFor("!!document.getElementById('safe-h')");
      assert.equal(await focused(), 'safe-h');
      assert.equal(await page.eval("document.getElementById('go-safe').getAttribute('aria-current')"), 'page');
      assert.equal(await page.eval('document.title'), 'Keeping it safe - Just In Case');
      assert.match(await innerState(), /^Sensitive entries are locked/, 'still locked: the page is words only');
      assert.equal(await page.eval("document.querySelectorAll('#safe input, #safe button, #safe textarea, #safe select').length"), 0, 'nothing to fill in');
      assert.deepEqual(await page.eval("[...document.querySelectorAll('#safe h3')].map((e) => e.textContent)"), SAFE_WORDS.map((x) => x[0]), 'the sections, in order');
      for (let i = 0; i < SAFE_WORDS.length; i++) {
        const got = await page.eval("[...document.querySelectorAll('#safe-" + i + " p, #safe-" + i + " li')].map((e) => e.textContent)");
        assert.deepEqual(got, SAFE_WORDS[i][1], SAFE_WORDS[i][0]);
      }
      await shoot('6f-keeping-it-safe');
      // Linked from the print page, with Back to where it came from.
      await page.click('print-all');
      await page.waitFor("!!document.getElementById('print-safe')");
      await page.click('print-with');
      await page.click('print-safe');
      await page.waitFor("!!document.getElementById('safe-back')");
      assert.equal(await page.eval("document.querySelector('h1').textContent"), 'Keeping it safe');
      assert.equal(await page.eval("document.getElementById('safe-back').textContent"), 'Back to Print a paper copy');
      await page.click('safe-back');
      await page.waitFor("!!document.getElementById('print-go')");
      assert.equal(await focused(), 'print-safe');
      assert.equal(await page.eval("document.getElementById('print-with').checked"), true, 'the choice is kept');
      await page.click('print-back');
      // Linked from "Change password" (the inner lock asked for first), and back.
      await clickChangePw(PW);
      assert.equal(await page.eval("!!document.getElementById('new-pw1')"), true);
      await page.click('change-safe');
      await page.waitFor("!!document.getElementById('safe-back')");
      await page.click('safe-back');
      await page.waitFor("!!document.getElementById('new-pw1')");
      assert.equal(await focused(), 'change-safe');
      // Linked from the recovery key sheet of a password change, which is not lost by looking.
      await page.type('new-pw1', PW2);
      await page.type('new-pw2', PW2, true);
      await page.waitFor("!!document.getElementById('rk')", 60000);
      const key = await keyGroups();
      await page.click('rk-done');
      await page.click('rk-safe');
      await page.waitFor("!!document.getElementById('safe-back')");
      assert.equal(await page.eval("document.getElementById('safe-back').textContent"), 'Back to the recovery key');
      await page.click('safe-back');
      await page.waitFor("!!document.getElementById('rk')");
      assert.equal(await keyGroups(), key, 'the same key');
      assert.equal(await focused(), 'rk-safe');
      assert.equal(await page.eval("document.getElementById('rk-continue').disabled"), true, 'the page was drawn again: the tick box is clear');
      await page.click('rk-cancel');
      // The recovery key sheet of a new notebook links to it too.
      const drive = join(tmp, 'DRIVE PAPER NEW ' + (++fresh));
      mkdirSync(drive);
      copyFileSync(DIST_HTML, join(drive, BLANK_NAME));
      await page.goto(pathToFileURL(join(drive, BLANK_NAME)).href + '#route=download');
      await page.waitFor("!!document.getElementById('start-new')");
      await page.click('start-new');
      await page.type('pw1', PW);
      await page.type('pw2', PW, true);
      await page.waitFor("!!document.getElementById('rk')", 60000);
      const newKey = await keyGroups();
      await page.click('rk-safe');
      await page.waitFor("!!document.getElementById('safe-back')");
      await page.click('safe-back');
      await page.waitFor("!!document.getElementById('rk')");
      assert.equal(await keyGroups(), newKey, 'the new notebook\'s key is shown again, not lost');
      // A version 1 notebook: the line from step 6e in the place of the version 2 words.
      await openState('version 1', 'ITEM7 V1');
      await page.click('go-safe');
      await page.waitFor("!!document.getElementById('safe-h')");
      assert.equal(await page.eval("document.getElementById('safe-3').querySelector('p').textContent"), 'This notebook has the earlier lock and works as before. "Change password" gives it the stronger lock, and an inner lock for sensitive entries.');
      assert.equal(page.exceptions.length, 0, 'no script error: ' + J(page.exceptions));
    });

    await sub('step 6f item 8: the plain paragraph is in the built file\'s HTML, is removed when the script runs, and stays (with nothing else on the page) when a needed feature is taken away before the script starts', async () => {
      const OLD = 'This notebook needs a newer web browser. Open it in an up-to-date Chrome, Edge, Firefox or Safari on a Mac or a Windows PC. Nothing is wrong with your notebook.';
      const file = readFileSync(DIST_HTML, 'utf8');
      assert.ok(file.includes('<p id="jic-old-browser">' + OLD + '</p>'), 'in the built file\'s HTML');
      const url = pathToFileURL(DIST_HTML).href + '#route=download';
      // The script runs: the paragraph is gone, the start screen is up, and the supported-browsers sentence is on it.
      await page.goto(url);
      await page.waitFor("!!document.getElementById('start-new')");
      assert.equal(await page.eval("document.getElementById('jic-old-browser')"), null, 'removed by the script');
      assert.ok(!(await text()).includes('needs a newer web browser'));
      assert.equal(await page.eval("document.getElementById('start-browsers').textContent"), 'Works in Chrome, Edge, Brave, Firefox and Safari from spring 2023 or later, on a Mac or a Windows PC. It is not made for phones.');
      // A needed feature taken away before the script starts: the paragraph stays, and nothing else is on the page.
      const take = {
        'Object.hasOwn': 'delete Object.hasOwn;',
        'crypto.subtle': "Object.defineProperty(Crypto.prototype, 'subtle', { get() { return undefined; } });",
        'crypto.getRandomValues': 'delete Crypto.prototype.getRandomValues;',
        'TextEncoder': 'delete window.TextEncoder;',
        'Blob': 'delete window.Blob;',
        'URL.createObjectURL': 'delete URL.createObjectURL;',
        'the inert property': 'delete HTMLElement.prototype.inert;'
      };
      let n = 0;
      for (const [what, code] of Object.entries(take)) {
        const { identifier } = await page.send('Page.addScriptToEvaluateOnNewDocument', { source: code });
        try {
          const before = page.exceptions.length;
          await page.goto(url);
          const shown = await page.eval("document.body.innerText.trim()");
          assert.equal(shown, OLD, what + ': only the paragraph');
          assert.equal(await page.eval("document.getElementById('app').childElementCount + document.querySelectorAll('button, input, h1, main').length"), 0, what + ': nothing else on the page');
          assert.equal(page.exceptions.length, before, what + ': no script error');
          if (!n++) await shoot('6f-old-browser');
        } finally {
          await page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
        }
      }
      // With scripts switched off the same words are in the noscript block, with the line about JavaScript.
      await page.send('Emulation.setScriptExecutionDisabled', { value: true });
      try {
        await page.goto(url);
        await page.send('Accessibility.enable');
        const names = (await page.send('Accessibility.getFullAXTree')).nodes.filter((x) => !x.ignored).map((x) => x.name && x.name.value).join('\n');
        assert.ok(names.includes('JavaScript is switched off in this browser. The notebook needs it to unlock.'), 'noscript words');
        assert.ok(names.includes('This notebook needs a newer web browser.'));
      } finally {
        await page.send('Emulation.setScriptExecutionDisabled', { value: false });
      }
      await page.goto(url);
      await page.waitFor("!!document.getElementById('start-new')");
    });

    await sub('the CSP really blocks a request, and a file:// page cannot read a sibling file', async () => {
      const p2 = await browser.newPage();
      await p2.goto(urlA);
      const r = await p2.eval("fetch('https://example.invalid/x').then(() => 'loaded', (e) => 'blocked: ' + e.message)");
      assert.match(r, /^blocked/);
      results.observations.cspFetch = r;
      results.observations.cspLog = p2.logs.map((l) => l.text).filter((x) => /Content Security Policy/.test(x)).slice(0, 1);
      // A probe page with no CSP at all, next to a vault.justincase.
      const probeDir = join(tmp, 'probe');
      mkdirSync(probeDir);
      writeFileSync(join(probeDir, 'vault.justincase'), 'made-up sibling file');
      writeFileSync(join(probeDir, 'probe.html'), '<!DOCTYPE html><title>probe</title><p>probe</p>');
      await p2.goto(pathToFileURL(join(probeDir, 'probe.html')).href);
      const probe = await p2.eval(`(async () => {
        const out = {};
        try { const r = await fetch('vault.justincase'); out.fetch = 'read ' + (await r.text()).length + ' chars'; } catch (e) { out.fetch = 'refused: ' + e.message; }
        out.xhr = await new Promise((res) => { try { const x = new XMLHttpRequest(); x.open('GET', 'vault.justincase'); x.onload = () => res('status ' + x.status + ', ' + (x.responseText || '').length + ' chars'); x.onerror = () => res('refused (error event)'); x.send(); } catch (e) { res('refused: ' + e.message); } });
        return out;
      })()`);
      results.observations.siblingRead = probe;
      results.observations.siblingReadConsole = p2.logs.map((l) => l.text).filter((x) => /file|CORS|origin/i.test(x)).slice(0, 3).map((x) => x.split(tmp).join('<tmp>'));
      log('sibling file read from a file:// page: ' + J(probe));
      assert.doesNotMatch(probe.fetch, /^read/);
      assert.doesNotMatch(probe.xhr, /, [1-9]\d* chars$/, 'XHR read the sibling file');
      // What the picker functions do headless (no window to show): bounded wait.
      await p2.goto(urlA);
      results.observations.headlessPicker = await p2.eval("Promise.race([showSaveFilePicker({ suggestedName: 'x.justincase' }).then(() => 'a file was chosen', (e) => e.name + ': ' + e.message), new Promise((r) => setTimeout(() => r('no answer within 3 s'), 3000))])");
      log('showSaveFilePicker in headless: ' + results.observations.headlessPicker);
    });
  } finally {
    writeFileSync(join(screens, 'measurements.json'), J(results, null, 2) + '\n');
    await browser.close();
    rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
  }
});
