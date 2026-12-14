// Just In Case: the screens. Plain words on screen; never "encrypt" and the like.
// Built from DOM nodes with textContent only (no HTML strings from user data).

import {
  createVault, sealVault, sealVault2, openVault, openInner, rekeyVault, readVault, encodePayload, decodePayload,
  passwordHint, VaultError, randomBytes, b64encode
} from './core.js';
import {
  createStore, readPageParts, embeddedVaultText, downloadFile, StoreError, readPageText, MAX_PAGE_BYTES
} from './storage.js';
import {
  ALL_PARTS, ABOUT, STEPS, STEPS_NOTE, emptyData, normalizeData, isEarlierShape, checklist, rowId,
  matchRanges, matches, searchNotebook, nextPart, WALK_SCREENS, setAsideRows, applyWalkthrough, skipWalkthrough, dropMark,
  own, MAX_ATTACHED_BYTES, roomToAttach, cleanFileName,
  splitSealed, outerAgrees, mergeSealed, entryHoldsSealed, aboutPlace, cardPlace, filePlace, RK_PLACE,
  paperChoices, paperModel, IN_LOCKED_WORDS
} from './notebook.js';

const HASH = new URLSearchParams(location.hash.slice(1));
const IDLE_SECONDS = Math.max(1, Math.min(300, parseInt(HASH.get('idle') || '300', 10) || 300));
const PARTS = readPageParts();
const APP = document.getElementById('app');
// Spell check and autocorrect off for the whole page, once: every field inherits it. A browser's
// cloud spell check would send what is typed (passwords, account numbers) to the browser's maker.
APP.setAttribute('spellcheck', 'false');
APP.setAttribute('autocorrect', 'off');

const S = {
  // #route=download in the page address makes it save by download even where it could save
  // straight to the file (the browser test uses it: headless Chromium has no file box).
  forceDownload: HASH.get('route') === 'download',
  store: null,
  vaultText: null,      // the locked notebook as last opened or saved
  pendingText: null,    // a locked copy of changes not yet saved, made when it locked itself
  session: null,
  data: null,
  files: null,
  dirty: false,
  idleTimer: null,
  urls: [],
  // What is being changed: a card's id, 'new:<part key>', 'text:start' / 'text:wishes', or 'about'.
  editing: null,
  // The open form's values while the same page is drawn again (a Save, a backup, a notice): only
  // in memory, and dropped when the change is finished, cancelled, thrown away, or the page locks.
  draft: null,
  preset: null,         // the kind a new card starts with, when it was added from the checklist
  attachTo: null,       // the document whose "Attach a copy" opened the file box
  page: 'part',         // the page of the main screen: 'part' (one part of the notebook), 'checklist' or 'steps'
  part: 'start',        // the part on screen when page is 'part'
  menuOpen: false,      // the menu of the parts, on a narrow screen (where it folds away)
  lastQuery: null,      // the search a result was opened from, for "Back to the search results"
  said: null,           // the notice last read out (see say())
  confirmDelete: null,
  query: '',            // the search box
  lastSave: null,
  notice: null,
  rkPending: null,      // the new recovery key, only while its first-run page is on screen
  // A password change in progress: { session (the new keys), stage: 'key' | 'saving' | 'confirm', text }.
  // Offered only when nothing is unsaved; S.session switches to the new keys only once the
  // notebook is saved with them, so a locked unsaved copy is always sealed like the file on the drive.
  change: null,
  changeNote: null,     // { before, after }: what to say on the unlock screen and after unlocking, about a change
  changeNotice: null,   // the notice on screen, when it is about a password change (carried over a lock)
  // While the page waits on something (a save, a seal, an unlock, new keys, a file being read),
  // busy is above 0: a lock asked for meanwhile is held in lockAsked and runs once the wait is
  // over, the screen takes no input, and leaving the page warns. See held().
  busy: 0,
  lockAsked: null,
  wantFocus: null,
  view: 0,              // counts every screen drawn
  // Step 6b, bringing in a notebook from an older copy (see renderBringIn):
  bringView: 0,         // the S.view of the "bring in" screen now on screen (0 when it is not)
  pick: 0,              // counts the files picked there; only the latest pick's read may act
  // The notebook open (or locked) here was brought in from another file and is not saved from this
  // page yet: { keep: its locked contents as read }, until the first Save succeeds.
  broughtIn: null,
  pendingFailed: false, // an unlock of the locked unsaved copy has failed at least once
  formIdleTimer: null,
  // Step 6c, the opening walkthrough while it is on screen: { answers (a copy: nothing reaches S.data
  // until "That is right"), step (0 the first screen, 1 to 9 the questions, 10 the result), auto (shown
  // after a new notebook was made), seen (the screens already answered, or "Not sure") }. Only in
  // memory: a lock, an unlock or another notebook drops it, and with it only the unfinished answers.
  walk: null,
  openAside: new Set(), // the parts whose "Set aside" rows are shown on the checklist
  // File format version 2 (step 6e), while the inner lock is closed: the sealed places that hold a
  // value (from the outer part's `has`), so the page can say "Locked" without holding the value.
  // null when the inner lock is open, for a version 1 notebook, and when nothing is unlocked.
  lockedHas: null,
  // Step 6f, the "Print a paper copy" page's choices, only in memory: { all (with everything), ticked
  // (the keys of the parts to print), understood (the tick box of "with everything") }. null off that
  // page and once the notebook locks.
  paper: null
};

// ---- The inner lock (file format version 2). A version 1 notebook has none: everything is open.
function isV2() { return !!S.session && S.session.header.version === 2; }
function innerClosed() { return isV2() && !S.session.innerKey; }
function lockedSet() { return innerClosed() ? S.lockedHas : null; }
// True when, with the inner lock closed, the sealed place holds a value (which is not in the page).
function lockedHolds(place) { return innerClosed() && !!S.lockedHas && S.lockedHas.has(place); }

// ---------------------------------------------------------------------------
// Small helpers.
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props) {
    for (const k of Object.keys(props)) {
      const v = props[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, String(v));
    }
  }
  for (const c of kids.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
  return el;
}

// Every screen is drawn here. A screen with no <main> of its own (all but the main screen) is put
// in one, so every screen has a main landmark. The focus goes to the screen's one h1 (a caller may
// then move it on, deliberately), and the window title says which screen it is.
function show(...nodes) {
  clearSheet();
  S.view++;
  S.bringView = 0;
  for (const u of S.urls) URL.revokeObjectURL(u);
  S.urls = [];
  const list = nodes.filter((n) => n != null && n !== false);
  const hasMain = list.some((n) => n.tagName === 'MAIN' || !!n.querySelector('main'));
  APP.replaceChildren(...(hasMain ? list : [h('main', { id: 'main', tabindex: '-1' }, list)]));
  const head = APP.querySelector('h1');
  if (head) { head.setAttribute('tabindex', '-1'); focusEl(head); }
  setTitle(head ? head.textContent : '');
  window.scrollTo(0, 0);
}

function setTitle(name) {
  document.title = name && name !== 'Just In Case' ? name + ' - Just In Case' : 'Just In Case';
}

// One polite live region, outside the screens (so it is not drawn again with them): saves, locks,
// notices and changes are read out by a screen reader. Never a password or other secret.
const LIVE = h('div', { id: 'announce', class: 'visually-hidden', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
document.body.append(LIVE);
// The cover (step 6d): a lock asked for while the page waits on something (held()) is held back, but
// the notebook is hidden at once, from the eye and from the accessibility tree (APP.hidden), and
// this one sentence is shown and read out in its place until the wait ends and the lock runs.
const COVER_TEXT = 'Locking as soon as the file box is answered or the work in progress is finished.';
const COVER = h('div', { id: 'lock-cover', class: 'lock-cover', hidden: true, tabindex: '-1' },
  h('p', { id: 'lock-cover-text', class: 'notice', text: COVER_TEXT }));
document.body.append(COVER);
function cover() {
  if (!COVER.hidden) return;
  APP.hidden = true;
  COVER.hidden = false;
  setTitle(''); // the window title no longer names the part on screen
  COVER.focus();
  say(COVER_TEXT);
}
function uncover() {
  if (COVER.hidden) return;
  COVER.hidden = true;
  APP.hidden = false;
}

let sayTimer = null;
function say(text) {
  clearTimeout(sayTimer);
  LIVE.textContent = '';
  // Emptied first and filled a moment later, so the same words said twice are read twice.
  if (text) sayTimer = setTimeout(() => { LIVE.textContent = text; }, 60);
}

// A control's hints and errors, tied to it so a screen reader reads them with it.
function describedBy(el, ...ids) {
  const now = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
  for (const id of ids) if (now.indexOf(id) < 0) now.push(id);
  if (now.length) el.setAttribute('aria-describedby', now.join(' '));
}
function setError(err, text, input) {
  err.textContent = text;
  if (input) { input.setAttribute('aria-invalid', 'true'); describedBy(input, err.id); }
}
function clearError(err, ...inputs) {
  err.textContent = '';
  for (const i of inputs) i.removeAttribute('aria-invalid');
}

// Focus now, or when the page takes input again (nothing can take focus while APP is inert).
function focusEl(el) {
  S.wantFocus = el;
  if (!APP.inert) el.focus();
}

// Every wait in the page goes through here. A lock asked for during the wait (idle, hidden,
// the Lock button) does not run in the middle of it: it runs once, after the wait and what
// follows it (the new session, the saved text, the message) have all been set together.
async function held(fn) {
  S.busy++;
  APP.inert = true;
  try {
    return await fn();
  } finally {
    S.busy--;
    if (!S.busy) {
      APP.inert = false;
      uncover(); // the lock below draws its own screen at once (nothing in between is drawn)
      if (S.wantFocus && S.wantFocus.isConnected) S.wantFocus.focus();
      const reason = S.lockAsked;
      S.lockAsked = null;
      if (reason) lock(reason);
    }
  }
}

function setChangeNotice(text) { S.notice = text; S.changeNotice = text; }

function field(id, label, input, hint) {
  const wrap = h('div', { class: 'field' },
    h('label', { for: id, text: label }),
    hint ? h('p', { class: 'hint', id: id + '-hint', text: hint }) : null,
    input);
  const control = input.id === id ? input : input.querySelector('[id="' + id + '"]');
  if (hint && control) describedBy(control, id + '-hint');
  return wrap;
}

function today() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

// The date as it is written on paper: "December 13, 2026" (the notebook is written for the United States).
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function longDate() {
  const d = new Date();
  return MONTHS[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear();
}

function timeNow() {
  return new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function sizeText(n) {
  if (n < 1024) return n + ' bytes';
  if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB';
  return (n / (1024 * 1024)).toFixed(1) + ' MB';
}

function makeStore() {
  S.store = createStore({ parts: PARTS, forceDownload: S.forceDownload });
}

function routeLine() {
  return h('p', { id: 'route', class: 'route', 'data-route': S.store.route }, S.store.describe());
}

// ---------------------------------------------------------------------------
// Start (no notebook yet in this file): the built page, "Just In Case (blank copy).html", always
// opens here. A page that holds a notebook never shows this screen; it opens on the unlock screen.
const BROWSERS_LINE = 'Works in Chrome, Edge, Brave, Firefox and Safari from spring 2023 or later, on a Mac or a Windows PC. It is not made for phones.';
function renderStart() {
  makeStore();
  show(
    h('h1', { text: 'Just In Case' }),
    h('p', { class: 'lead', text: 'A locked notebook for the things your family would need to know if you could not tell them.' }),
    h('p', { id: 'start-empty', class: 'keep', text: 'This is an empty copy of Just In Case. There is no notebook in this file.' }),
    h('p', { id: 'start-which', text: 'Starting for the first time? Press "Start a new notebook". Already have a notebook in an older copy, or in a backup copy? Press "I already have a notebook" to bring it into this newer copy.' }),
    h('p', { id: 'start-expected', class: 'hint', text: 'If you expected to see your notebook here, this is not the right file: your notebook is in "Open Just In Case" on the flash drive that holds it.' }),
    h('p', { id: 'start-browsers', class: 'hint', text: BROWSERS_LINE }),
    h('div', { class: 'actions' },
      h('button', { type: 'button', id: 'start-new', class: 'primary', onclick: renderCreate, text: 'Start a new notebook' }),
      h('button', { type: 'button', id: 'start-bring', onclick: () => renderBringIn(), text: 'I already have a notebook' })),
    routeLine());
}

// ---------------------------------------------------------------------------
// Bring in a notebook from an older copy (step 6b). The page reads the file the person picks as
// text, takes out ONLY the locked contents by the strict rules of src/storage.js (readPageText,
// then readVault), and shows the usual unlock screen. The picked file is hostile text: nothing of
// it is ever put into the page, parsed as HTML or run, and it is never changed. Its size is
// checked before it is read.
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

function renderBringIn(error) {
  makeStore();
  const input = h('input', { type: 'file', id: 'bring-file', accept: '.html,.htm,text/html' });
  const err = h('p', { id: 'bring-error', class: 'error', role: 'alert' });
  const status = h('p', { id: 'bring-status', class: 'hint', 'aria-live': 'polite' });
  if (error) setError(err, error, input);
  input.addEventListener('change', () => {
    const f = input.files && input.files[0];
    input.value = '';
    if (f) bringIn(f, token, status); else bringRefused(token, BRING.cancelled);
  });
  input.addEventListener('cancel', () => bringRefused(token, BRING.cancelled));
  show(
    h('h1', { text: 'Bring in the notebook you already have' }),
    h('p', { text: 'Choose your older "Open Just In Case" file: the one on the flash drive, or a backup copy. This copy takes the locked notebook out of it. Then you unlock it with its password or its recovery key, as usual.' }),
    h('p', { class: 'keep', id: 'bring-unchanged', text: 'The file you choose is only read. It is not changed.' }),
    field('bring-file', 'Your older "Open Just In Case" file', input,
      'It is usually named "Open Just In Case". A backup copy is named like "Open Just In Case (backup 2026-12-01)".'),
    err,
    status,
    h('div', { class: 'actions' },
      h('button', { type: 'button', id: 'bring-back', onclick: () => renderStart(), text: 'Back' })),
    routeLine());
  const token = S.view;
  S.bringView = token;
  if (error) focusEl(input);
}

// A read on the "bring in" screen acts only if, when it lands, the page is still on the very screen
// the file was picked on (token = S.view then), with no notebook open or waiting to be unlocked, no
// locked copy, no first run and no change; and (pick) only if no later file was picked meanwhile.
function stillOnBring(token) {
  return S.view === token && S.bringView === token && !S.session && !S.vaultText && !S.pendingText && !S.rkPending && !S.change;
}

function bringRefused(token, text) {
  if (S.busy || !stillOnBring(token)) return;
  renderBringIn(text);
}

async function bringIn(file, token, status) {
  if (!stillOnBring(token)) return;
  const pick = ++S.pick;
  const current = () => pick === S.pick && stillOnBring(token);
  // Refused by its size alone, before anything of it is read.
  if (!(file.size <= MAX_PAGE_BYTES)) { renderBringIn(BRING.toolarge); return; }
  status.textContent = 'Reading the file. This can take a few seconds.';
  await held(async () => {
    let text;
    try {
      text = await file.text();
    } catch (e) {
      if (current()) renderBringIn(BRING.unreadable);
      return;
    }
    if (!current()) return; // the page moved on, or another file was picked: change nothing, draw nothing
    const found = readPageText(text);
    text = null;
    let problem = BRING[found.kind] || null;
    if (!problem) {
      try { readVault(found.vault); } catch (e) { problem = e instanceof VaultError && e.code === 'newer' ? BRING.newer : BRING.damaged; }
    }
    if (problem) { renderBringIn(problem); return; }
    forgetNotebook();
    S.vaultText = found.vault;
    S.pendingText = null;
    S.broughtIn = { keep: found.vault };
    renderUnlock();
  });
}

// Forget everything about the notebook that was open before (another one is being made or brought in).
function forgetNotebook() {
  S.change = null; S.changeNote = null; S.changeNotice = null; S.pendingFailed = false; S.rkPending = null;
  S.lastSave = null; S.notice = null; S.editing = null; S.draft = null; S.confirmDelete = null; S.query = '';
  S.page = 'part'; S.part = ALL_PARTS[0].key; S.menuOpen = false; S.lastQuery = null; S.said = null; S.preset = null; S.attachTo = null;
  S.broughtIn = null; S.walk = null; S.openAside = new Set(); S.lockedHas = null;
}

// ---------------------------------------------------------------------------
// First run: choose a password.
const REMEMBER_LINE = 'If the browser offers to remember this password, choose "Never": anyone at this computer could then open the notebook.';
function renderCreate() {
  // autocomplete off (step 6d): the browser is not invited to remember the notebook's password.
  const pw1 = h('input', { type: 'password', id: 'pw1', autocomplete: 'off', 'aria-describedby': 'pw-hint pw-remember' });
  const pw2 = h('input', { type: 'password', id: 'pw2', autocomplete: 'off' });
  const hint = h('p', { id: 'pw-hint', class: 'hint', 'aria-live': 'polite', text: passwordHint('').text });
  const err = h('p', { id: 'create-error', class: 'error', role: 'alert' });
  const btn = h('button', { type: 'submit', id: 'create-continue', class: 'primary', text: 'Continue' });
  pw1.addEventListener('input', () => { hint.textContent = passwordHint(pw1.value).text; clearError(err, pw1, pw2); });
  pw2.addEventListener('input', () => { clearError(err, pw1, pw2); });
  const showBox = h('input', { type: 'checkbox', id: 'show-pw', onchange: (e) => { pw1.type = pw2.type = e.target.checked ? 'text' : 'password'; } });
  const form = h('form', { novalidate: true },
    field('pw1', 'Choose a password', pw1),
    hint,
    field('pw2', 'Type the same password again', pw2),
    h('div', { class: 'choice' }, showBox, h('label', { for: 'show-pw', text: 'Show what I typed' })),
    h('p', { id: 'pw-remember', class: 'hint', text: REMEMBER_LINE }),
    err,
    h('div', { class: 'actions' }, btn,
      h('button', { type: 'button', onclick: () => renderStart(), text: 'Back' })));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (S.busy) return;
    const a = pw1.value, b = pw2.value;
    const rule = passwordHint(a);
    if (!rule.ok) { setError(err, rule.text, pw1); pw1.focus(); return; }
    if (a !== b) { setError(err, 'The two passwords are not the same. Please type them again.', pw2); pw2.value = ''; pw2.focus(); return; }
    pw1.value = ''; pw2.value = '';
    btn.disabled = true;
    clearError(err, pw1, pw2);
    hint.textContent = 'Setting up. This takes a few seconds.';
    await held(async () => {
      try {
        const { session, recoveryKey } = await createVault(a);
        forgetNotebook();
        S.session = session; // a new notebook (file format version 2) starts with its inner lock open
        S.data = emptyData();
        S.files = new Map();
        S.dirty = true;
        S.vaultText = null;
        S.pendingText = null;
        makeStore();
        startIdle();
        renderRecoveryKey(recoveryKey);
      } catch (ex) {
        btn.disabled = false;
        setError(err, ex instanceof VaultError ? ex.message : 'Something went wrong. Please try again.');
      }
    });
  });
  show(
    h('h1', { text: 'Choose a password' }),
    h('p', { text: 'This password unlocks the notebook. Pick something you will remember, at least 12 characters long.' }),
    form);
  pw1.focus();
  startFormIdle();
}

// ---------------------------------------------------------------------------
// The recovery key, shown once, with a Print button. With newSession, this is the new key
// of a password change: ticking "I have printed" lets the person save the notebook at once
// with the new keys, by the same Save; nothing changes unless that save succeeds.
const CHANGE_DONE = 'The password is changed and saved. The old recovery key page no longer works: destroy it now and keep the new one with the will and POA papers. ' +
  'Older backup copies still open with the old password and old key: replace each with a fresh backup.';
const changeVoid = (why) => why + ' Nothing was changed: the old password and the old recovery key still work, and the new recovery key opens nothing. If you printed the new key page, destroy it.';
// Download route: the new copy in Downloads opens with the new keys, so the new key page is
// never called useless while that copy may exist; it is deleted before the new page is destroyed.
const IN_DOWNLOADS = 'The new copy already in your Downloads folder opens with the NEW password and the NEW recovery key. Delete it now, before you destroy the printed new key page.';
const CHANGE_NOT_COPIED = 'The new copy was not put on the flash drive, so nothing was changed there: the old password and the old recovery key still work. ' + IN_DOWNLOADS;
const CHANGE_UNSURE = 'The page locked before you said the new copy is on the flash drive. If you did not put it there, the flash drive still opens with the old password and the old recovery key. ' +
  'The new copy in your Downloads folder opens with the NEW password and the NEW recovery key: delete it, and only then destroy the printed new key page. ' +
  'If you did put it there, the flash drive now opens only with the new password and the new recovery key: close this page and open the notebook from the flash drive again.';
const CHANGE_DONE_LOCKED = 'The password was changed and saved before the page locked. Unlock with the new password or the new recovery key.';

function renderRecoveryKey(key, newSession) {
  const change = !!newSession;
  if (change && S.dirty) { S.notice = SAVE_FIRST; renderMain('save'); return; }
  const groups = key.split(' ');
  const done = h('input', { type: 'checkbox', id: 'rk-done' });
  const cont = h('button', { type: 'button', id: 'rk-continue', class: 'primary', disabled: true, text: change ? 'Save the notebook now with the new password' : 'Continue' });
  // Coming back from "Keeping it safe" draws this page again for the same change.
  const record = change ? (S.change && S.change.session === newSession && S.change.stage === 'key' ? S.change : (S.change = { session: newSession, stage: 'key' })) : null;
  if (!change) S.rkPending = key;
  done.addEventListener('change', () => { cont.disabled = !done.checked; });
  cont.addEventListener('click', () => {
    if (change) { finishChange(record); return; }
    S.rkPending = null;
    openWalk(true); // a new notebook: the walkthrough comes next (step 6c)
  });
  const cancel = change
    ? h('button', { type: 'button', id: 'rk-cancel', text: 'Cancel: keep the old password and recovery key', onclick: () => {
      S.change = null;
      setChangeNotice(changeVoid('The password change was cancelled.'));
      renderMain('change-pw');
    } })
    : null;
  show(
    h('div', { class: 'print-sheet', id: 'rk-sheet' },
      h('h1', { text: change ? 'Your new recovery key' : 'Your recovery key' }),
      h('p', { class: 'print-only', text: 'Just In Case: recovery key' }),
      // Printed: never tells anyone to destroy anything (the old page stays valid until the save).
      change ? h('p', { class: 'keep', id: 'rk-replaces', text: 'This replaces any earlier recovery key page once the notebook has been saved with the new password.' }) : null,
      h('p', { text: 'If the password is ever forgotten, this key unlocks the notebook instead.' }),
      h('p', { class: 'rk', id: 'rk', 'aria-label': 'Recovery key: ' + groups.map((g) => g.split('').join(' ')).join(', ') },
        groups.map((g) => h('span', { class: 'rk-group', text: g }))),
      h('p', { class: 'keep', text: 'Keep this page with the will and POA papers' }),
      h('p', { text: 'Anyone who has this key can unlock the notebook, so keep it as safe as the will itself.' }),
      h('p', { class: 'print-only', text: 'Whose notebook: ______________________    Made on: ' + today() }),
      h('p', { class: 'print-only', text: 'To use it: plug in the flash drive, double-click "Open Just In Case", choose "Use the recovery key", and type the key. Capital or small letters both work.' })),
    change ? h('div', { class: 'notice no-print', id: 'rk-change-notes' },
      h('p', { text: 'This is the NEW recovery key. The old password and the old recovery key still work until the notebook is saved, and this new key opens nothing until then. Keep the old recovery key page for now.' }),
      h('p', { text: 'Print this page now. Then tick the box and press "Save the notebook now with the new password".' +
        (S.store.direct ? '' : ' This browser saves by download, so you will then copy the new file onto the flash drive.') })) : null,
    h('div', { class: 'actions no-print' },
      h('button', { type: 'button', id: 'rk-print', onclick: () => window.print(), text: 'Print this page' }),
      h('button', { type: 'button', id: 'rk-safe', class: 'small', text: 'Read: ' + SAFE_TITLE, onclick: () => renderSafe(() => { renderRecoveryKey(key, newSession); focusEl(document.getElementById('rk-safe')); }, 'Back to the recovery key') })),
    h('div', { class: 'choice no-print' }, done, h('label', { for: 'rk-done', text: 'I have printed this page or written the key down' })),
    h('div', { class: 'actions no-print' }, cont, cancel));
}

// The save that finishes a password change: the same Save, with the new keys. Only when it
// succeeds (and, by download, once the person says the copy is on the flash drive) does the
// page switch to the new keys. It runs held: a lock asked for meanwhile waits for the outcome.
async function finishChange(change) {
  if (S.busy || S.change !== change || change.stage !== 'key' || !S.session) return;
  // The new keys are always version 2 with the inner lock open, so this seal takes every sealed value
  // from the page. The change is offered only when they are all there (a version 1 notebook, or the
  // inner lock open); checked again here, so that no later change to the page can seal an empty
  // inner part over a person's passwords (review of step 6e).
  let input = null;
  try {
    if (innerClosed()) throw new Error('the inner lock is closed');
    input = currentPayload(change.session);
  } catch (e) {
    S.change = null;
    setChangeNotice(changeVoid('The new password could not be saved.'));
    renderMain('change-pw');
    return;
  }
  change.stage = 'saving';
  show(h('h1', { text: 'Saving with the new password' }),
    h('p', { id: 'change-status', 'aria-live': 'polite', text: 'Saving. This takes a few seconds. Keep the old recovery key page until this is done.' }));
  await held(async () => {
    let text = null, r = null, failure = null;
    try {
      text = await sealWith(change.session, input);
      r = await S.store.save(text, change.session.header.vaultId);
    } catch (ex) {
      failure = ex instanceof StoreError ? ex.message : 'Saving did not work.';
    }
    if (failure || r.route === 'cancelled') {
      S.change = null;
      setChangeNotice(changeVoid(failure || 'Saving was cancelled, so the new password was not saved.'));
      renderMain('change-pw');
      return;
    }
    if (r.route === 'direct') { applyChange(change, text, 'Saved to "' + r.name + '" at ' + timeNow() + '.'); return; }
    change.stage = 'confirm';
    change.text = text;
    renderCopyToDrive(change);
  });
}

// The one place the page takes up the new keys: the session, the saved text and the message together.
function applyChange(change, text, lastSave) {
  S.vaultText = text;
  S.session = change.session;
  S.lockedHas = null; // the new keys: version 2, the inner lock open
  S.lastSave = lastSave;
  S.change = null;
  S.dirty = false;
  S.changeNote = null;
  setChangeNotice(CHANGE_DONE);
  renderMain('save');
}

// Download route: the new file is in Downloads, not yet on the flash drive. The change holds
// only once the person says it is there.
function renderCopyToDrive(change) {
  const name = S.store.fileName;
  const done = h('input', { type: 'checkbox', id: 'copy-done' });
  const ok = h('button', { type: 'button', id: 'copy-confirm', class: 'primary', disabled: true, text: 'Done',
    onclick: () => { if (S.change === change) applyChange(change, change.text, 'Saved with the new password at ' + timeNow() + ' (by download).'); } });
  done.addEventListener('change', () => { ok.disabled = !done.checked; });
  show(h('h1', { text: 'Put the new copy on the flash drive' }),
    h('p', { text: 'Your browser has put a new copy named "' + name + '" in your Downloads folder. (It may add a number, like "' + name.replace(/(\.[a-z]+)$/, ' (1)$1') + '".) Copy it onto the flash drive in place of the old one.' }),
    h('p', { text: 'Until you do, the flash drive still opens only with the old password and the old recovery key. Keep the old recovery key page until then.' }),
    h('div', { class: 'choice' }, done, h('label', { for: 'copy-done', text: 'I have put the new copy on the flash drive in place of the old one' })),
    h('div', { class: 'actions' }, ok,
      h('button', { type: 'button', id: 'copy-not-done', text: 'I could not do it: keep the old password', onclick: () => {
        if (S.change !== change) return;
        S.change = null;
        setChangeNotice(CHANGE_NOT_COPIED);
        renderMain('change-pw');
      } })));
}

// ---------------------------------------------------------------------------
// Unlock.
// The locked copy is always sealed with the keys of the notebook last opened or saved here
// (a password change takes hold only by saving), so its password or its recovery key opens it.
function pendingHelp() {
  return 'The changes that are not saved yet are still here, locked. The password or the recovery key that was in use when the page locked opens them.' +
    ' The saved notebook on the flash drive was not opened.';
}

function renderUnlock(message, useKey, opts = {}) {
  makeStore();
  const err = h('p', { id: 'unlock-error', class: 'error', role: 'alert', text: opts.error || '' });
  const status = h('p', { id: 'unlock-status', class: 'hint', 'aria-live': 'polite' });
  const input = useKey
    ? h('input', { type: 'text', id: 'unlock-key', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'characters', class: 'mono' })
    : h('input', { type: 'password', id: 'unlock-pw', autocomplete: 'off' });
  if (opts.error) setError(err, opts.error, input);
  const btn = h('button', { type: 'submit', id: 'unlock-btn', class: 'primary', text: 'Unlock' });
  const form = h('form', { novalidate: true },
    useKey
      ? field('unlock-key', 'Recovery key', input, 'Type the 28 letters and numbers from the printed page. Spaces and small letters are fine.')
      : field('unlock-pw', 'Password', input),
    err, status,
    h('div', { class: 'actions' }, btn,
      h('button', { type: 'button', id: 'toggle-key', onclick: () => renderUnlock(message, !useKey),
        text: useKey ? 'Use the password instead' : 'Use the recovery key' })));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (S.busy) return;
    const value = input.value;
    if (!value) { setError(err, useKey ? 'Please type the recovery key.' : 'Please type the password.', input); return; }
    btn.disabled = true;
    clearError(err, input);
    status.textContent = 'Unlocking. This takes a few seconds.';
    const secret = useKey ? { recoveryKey: value } : { password: value };
    input.value = ''; // never left on screen, whether it works or not
    await held(async () => {
      try {
        await unlockWith(secret);
      } catch (ex) {
        const text = ex instanceof VaultError ? ex.message : 'That did not unlock the notebook. Please check what you typed and try again.';
        if (S.pendingText) {
          // Never fall back to the saved file: keep the locked unsaved copy and say so.
          S.pendingFailed = true;
          renderUnlock(message, useKey, { error: text });
          return;
        }
        btn.disabled = false;
        status.textContent = '';
        setError(err, text, input);
        focusEl(input);
      }
    });
  });
  let discard = null;
  if (S.pendingText && S.pendingFailed) {
    const what = !S.vaultText ? 'Discard the unsaved notebook and start again'
      : S.broughtIn ? 'Discard the unsaved changes and open the notebook from the file you chose'
        : 'Discard the unsaved changes and open the saved notebook';
    discard = opts.confirmDiscard
      ? h('div', { class: 'notice', id: 'discard-box' },
        h('p', { text: 'This throws away every change made since the last Save' + (S.vaultText ? '' : ' (the notebook was never saved)') + '. It cannot be undone.' }),
        h('div', { class: 'actions' },
          h('button', { type: 'button', id: 'discard-confirm', class: 'danger', text: 'Yes, discard the unsaved changes', onclick: () => {
            S.pendingText = null; S.pendingFailed = false;
            if (S.vaultText) renderUnlock(S.broughtIn ? 'The unsaved changes were thrown away. Unlock the notebook from the file you chose.' : 'The unsaved changes were thrown away. Unlock the saved notebook.');
            else renderStart();
          } }),
          h('button', { type: 'button', id: 'discard-keep', text: 'Keep them', onclick: () => renderUnlock(message, useKey) })))
      : h('div', { class: 'actions' }, h('button', { type: 'button', id: 'discard-pending', class: 'danger', text: what,
        onclick: () => renderUnlock(message, useKey, { confirmDiscard: true }) }));
  }
  // A notebook brought in from another file and not unlocked yet: a way back to choose another file.
  const other = S.broughtIn && !S.pendingText
    ? h('div', { class: 'actions' }, h('button', { type: 'button', id: 'bring-other', text: 'Choose a different file', onclick: () => {
      if (S.busy || S.session || S.pendingText) return;
      S.vaultText = null; S.broughtIn = null;
      renderBringIn();
    } }))
    : null;
  show(
    h('h1', { text: 'This notebook is locked' }),
    S.broughtIn ? h('p', { class: 'notice', id: 'bring-note', text: 'This is the notebook from the file you chose. Unlock it with its password or its recovery key. The file you chose is not changed.' }) : null,
    message ? h('p', { class: 'notice', id: 'lock-reason', text: message }) : null,
    S.changeNote && S.changeNote.before ? h('p', { class: 'notice', id: 'change-note', text: S.changeNote.before }) : null,
    S.pendingText && !S.pendingFailed ? h('p', { class: 'notice', id: 'pending-note', text: 'Changes that were not saved yet are kept, locked, until this page is closed. Unlock to save them.' }) : null,
    S.pendingText && S.pendingFailed ? h('p', { class: 'notice', id: 'pending-help', text: pendingHelp() }) : null,
    form,
    discard,
    other,
    routeLine());
  focusEl(opts.confirmDiscard ? document.getElementById('discard-keep') : input);
  startFormIdle();
}

// With a locked unsaved copy, only that copy is tried: a failure is a failure, and the
// saved file is never opened in its place (that would silently drop the unsaved changes).
// All or nothing (step 6d): everything that reads the opened contents (decodePayload, normalizeData,
// the files, the locked copy's recovery key) runs BEFORE anything of the page's state is changed. If
// any of it fails, nothing of the session is kept: the error is "damaged", and the unlock screen
// stays as it was, usable.
// File format version 2: openVault opens the outer part only. The sealed values stay locked (the
// session holds no key from which they could be opened) until the person types the secret again
// (askInner). One exception: a locked unsaved copy made while a new notebook's recovery key was not
// yet confirmed as printed carries that key in its inner part (RK_PLACE), and is opened whole, with
// the secret just typed, so the key page can come back.
async function unlockWith(secret) {
  const fromPending = !!S.pendingText;
  const opened = await openVault(fromPending ? S.pendingText : S.vaultText, secret);
  if (opened.session.header.version === 2) return unlockedV2(opened, fromPending, secret);
  let data, files, earlier, rk;
  try {
    ({ data, files } = decodePayload(opened.payload));
    // Every part is optional: one missing from the file opens empty, and a notebook saved by an
    // earlier build (step 3, or the trial) is sorted into the new parts with nothing dropped
    // (src/notebook.js, normalizeData). The file format is unchanged (version 1).
    earlier = isEarlierShape(data);
    files = new Map(files.map((f) => [f.id, f.bytes]));
    // A recovery key waiting to be printed belongs to one notebook: it comes back only from that
    // notebook's own locked copy (_rk), never carried over from anything shown before.
    const kept = data && typeof data === 'object' ? own(data, '_rk') : undefined;
    rk = fromPending && typeof kept === 'string' ? kept : null;
    data = normalizeData(data);
  } catch (e) {
    opened.session.dataKey = null; opened.session.unlockKek = null;
    throw new VaultError('damaged');
  }
  unlocked(opened.session, data, files, earlier, rk, fromPending);
}

async function unlockedV2(opened, fromPending, secret) {
  const session = opened.session;
  let data, files = new Map(), rk = null, earlier;
  try {
    earlier = isEarlierShape(opened.outer.data);
    data = normalizeData(opened.outer.data);
    if (!outerAgrees(data, opened.outer.has, fromPending)) throw new Error('the two parts do not agree');
  } catch (e) {
    session.dataKey = null;
    throw new VaultError('damaged');
  }
  if (fromPending && opened.outer.has.indexOf(RK_PLACE) >= 0) {
    let inner;
    try {
      inner = await openInner(session, secret);
    } catch (e) {
      session.dataKey = null;
      throw e instanceof VaultError && e.code !== 'inner' ? e : new VaultError('damaged');
    }
    try {
      ({ data, files, rk } = mergeSealed(data, files, opened.outer.has, inner));
    } catch (e) {
      session.dataKey = null;
      throw new VaultError('damaged');
    }
    session.innerKey = inner.innerKey;
  }
  unlocked(session, data, files, earlier, rk, fromPending);
}

// The one place an unlock changes the page's state (after everything it read has been checked).
function unlocked(session, data, files, earlier, rk, fromPending) {
  S.session = session;
  S.lockedHas = session.header.version === 2 && !session.innerKey ? new Set(session.has) : null;
  S.rkPending = null;
  S.change = null;
  S.data = data;
  S.files = files;
  // Brought in from another file: nothing of it is in this page until it is saved.
  S.dirty = fromPending || !!S.broughtIn;
  S.pendingText = null;
  S.pendingFailed = false;
  S.editing = null; S.draft = null;
  S.confirmDelete = null;
  S.query = '';
  S.page = 'part'; S.part = ALL_PARTS[0].key; S.menuOpen = false; S.lastQuery = null; S.preset = null; S.attachTo = null;
  S.walk = null; S.openAside = new Set();
  clearTimeout(S.formIdleTimer);
  const notes = [];
  if (fromPending) notes.push('Your changes that were not saved yet are back. Remember to press Save.');
  if (earlier) notes.push(EARLIER_NOTE);
  const changeAfter = S.changeNote && S.changeNote.after;
  if (changeAfter) notes.push(changeAfter);
  S.changeNote = null;
  if (session.unlockSlot === 'recovery') notes.push('You unlocked this with the recovery key. You can choose a new password with "Change password"' + (S.dirty ? ', after pressing Save.' : '.'));
  S.notice = notes.join(' ') || null;
  S.changeNotice = changeAfter ? S.notice : null;
  startIdle();
  if (rk) {
    renderRecoveryKey(rk); // never part of S.data (normalizeData leaves it out)
    return;
  }
  renderMain();
  if (S.broughtIn) say((S.notice ? S.notice + ' ' : '') + BROUGHT_LINE);
}

// ---------------------------------------------------------------------------
// Main screen: a skip link; the header (the one h1, the toolbar, what was last saved, any notice);
// the menu of the parts; and in <main> the search box and one page: one part of the notebook (with
// Previous and Next at its foot), the search results, the checklist, or the executor's first steps.
// The footer says how this browser saves.
function markDirty() { S.dirty = true; }
const SAVE_FIRST = 'Press Save first. The password can be changed only when everything is saved.';
const EARLIER_NOTE = 'This notebook was written with an earlier version of Just In Case. Everything in it is kept, now sorted into the new parts. ' +
  'Entries whose kind could not be told are under "Other", with the old wording in their notes. Nothing on the flash drive changes until you press Save.';

function newId() { return b64encode(randomBytes(9)).replace(/[+/]/g, 'x'); }

function saveStateLine() {
  let text;
  if (S.broughtIn) text = 'Not saved in this newer copy yet.';
  else if (S.dirty) text = 'You have changes that are not saved yet.';
  else if (S.lastSave) text = S.lastSave;
  else text = 'No changes since it was unlocked.';
  return h('p', { id: 'save-state', class: S.dirty ? 'unsaved' : 'saved', text });
}

function partIndex(key) { return ALL_PARTS.findIndex((p) => p.key === key); }
function partOf(key) { return ALL_PARTS[partIndex(key)] || ALL_PARTS[0]; }

// The name of what is on screen: the window title and the narrow menu's "You are in".
function viewName() {
  if (searching()) return 'Search results';
  if (S.page === 'checklist') return 'Checklist';
  if (S.page === 'steps') return 'First steps';
  if (S.page === 'safe') return SAFE_TITLE;
  return partOf(S.part).title;
}

function renderMain(focusId) {
  keepDraft();
  const toolbar = h('div', { class: 'toolbar', role: 'group', 'aria-label': 'Notebook' },
    h('button', { type: 'button', id: 'save', class: 'primary', onclick: doSave, text: 'Save' }),
    h('button', { type: 'button', id: 'lock', onclick: () => lock('manual'), text: 'Lock' }),
    h('button', { type: 'button', id: 'backup', onclick: doBackup, text: 'Make a backup copy' }),
    h('button', { type: 'button', id: 'print-all', onclick: () => leave(renderPrint), text: 'Print a paper copy' }),
    // Changing the password is offered only when everything is saved.
    S.dirty
      ? h('button', { type: 'button', id: 'change-pw', 'data-state': 'save-first', text: 'Change password: press Save first',
        onclick: () => { S.notice = SAVE_FIRST; S.said = null; renderMain('save'); } })
      // With the inner lock closed it asks for the password again first: both data keys are made
      // new, so every sealed value must be in the page to be locked again.
      : h('button', { type: 'button', id: 'change-pw', text: 'Change password', onclick: () => leave(() => {
        if (!innerClosed()) { renderChangePassword(); return; }
        renderMain('change-pw');
        askInner('change-pw', () => { renderChangePassword(); const pw1 = document.getElementById('new-pw1'); if (pw1) focusEl(pw1); }, 'Changing the password locks everything again with new keys, so the sensitive entries must be shown first.');
      }) }));
  const list = checklist(S.data, lockedSet());
  show(
    h('a', { href: '#main', class: 'skip', id: 'skip', text: 'Skip to the main content', onclick: (e) => {
      e.preventDefault(); // the page address is left as it is
      const m = document.getElementById('main');
      if (m) focusEl(m);
    } }),
    h('header', { class: 'top', id: 'top' },
      h('h1', { text: 'Just In Case' }),
      h('p', { class: 'status', text: 'Unlocked. It locks itself after 5 minutes untouched.' }),
      innerStateLine(),
      toolbar,
      saveStateLine(),
      S.broughtIn ? h('p', { class: 'notice keep', id: 'brought-in', text: BROUGHT_LINE }) : null,
      S.notice ? h('div', { class: 'notice', id: 'notice' }, S.notice.split('\n').map((l) => h('p', { text: l }))) : null),
    h('div', { class: 'layout' },
      partsMenu(list),
      h('main', { id: 'main', tabindex: '-1' },
        searchBox(),
        h('div', { class: 'content', id: 'content' }, pageBody(list)))),
    h('footer', { class: 'foot' }, routeLine()));
  setTitle(viewName());
  // A notice is read out once, when it first appears.
  if (S.notice && S.notice !== S.said) say(S.notice);
  S.said = S.notice;
  if (focusId) { const el = document.getElementById(focusId); if (el) focusEl(el); }
}

// The line near the top that says which state the inner lock is in (file format version 2), or, for
// a version 1 notebook, that it has the earlier lock and how to give it the new one.
const V1_LINE = 'This notebook has the earlier lock and works as before. "Change password" gives it the stronger lock, and an inner lock for sensitive entries.';
const INNER_OPEN_LINE = 'Sensitive entries are open until you lock the notebook.';
const INNER_LOCKED_LINE = 'Sensitive entries are locked: passwords, account numbers, the Social Security number and attached copies.';
function innerStateLine() {
  if (!isV2()) return h('p', { class: 'inner-state', id: 'inner-state', tabindex: '-1', text: V1_LINE });
  if (!innerClosed()) return h('p', { class: 'inner-state inner-open', id: 'inner-state', tabindex: '-1', text: INNER_OPEN_LINE });
  return h('div', { class: 'inner-state-box', id: 'inner-state-box' },
    // On a phone the list after the colon is out of sight (still read out), so the part starts on the first screen.
    h('p', { class: 'inner-state inner-locked', id: 'inner-state', tabindex: '-1' },
      INNER_LOCKED_LINE.slice(0, INNER_LOCKED_LINE.indexOf(':') + 1),
      h('span', { class: 'inner-detail', text: INNER_LOCKED_LINE.slice(INNER_LOCKED_LINE.indexOf(':') + 1) })),
    h('div', { class: 'actions' }, innerButton('inner-open-top', null, 'inner-state')));
}

// ---- "Show sensitive entries": the one button, offered wherever the inner lock is needed. It
// opens one small form in place, under the button ("Type your password again", with "Use the
// recovery key instead"). It is a group of controls, not a <form>, because it may open inside a
// change form. When the sealed values are in, the page is drawn again and the focus goes back to
// where the person was (then: the id to focus, or a function that draws the screen and focuses).
const INNER_BUTTON = 'Show sensitive entries';
function innerButton(id, what, then, why) {
  return h('button', { type: 'button', id, class: 'small inner-open-btn', 'aria-label': what ? INNER_BUTTON + ': ' + what : null, text: INNER_BUTTON,
    onclick: () => askInner(id, then, why) });
}

function closeInnerAsk() {
  const old = document.getElementById('inner-ask');
  if (!old) return;
  const from = document.getElementById(old.dataset.from);
  old.remove();
  if (from) from.hidden = false;
}

function askInner(fromId, then, why) {
  if (S.busy || !innerClosed()) return;
  const btn = document.getElementById(fromId);
  if (!btn) return;
  closeInnerAsk();
  const box = h('div', { class: 'inner-ask', id: 'inner-ask', role: 'group', 'aria-labelledby': 'inner-ask-label', 'data-from': fromId });
  const draw = (useKey) => {
    const input = useKey
      ? h('input', { type: 'text', id: 'inner-key', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'characters', class: 'mono', 'aria-describedby': 'inner-ask-hint' })
      : h('input', { type: 'password', id: 'inner-pw', autocomplete: 'off', 'aria-describedby': 'inner-ask-hint' });
    const err = h('p', { class: 'error', role: 'alert', id: 'inner-ask-error' });
    const status = h('p', { class: 'hint', id: 'inner-ask-status', 'aria-live': 'polite' });
    const go = h('button', { type: 'button', id: 'inner-go', class: 'primary', text: INNER_BUTTON });
    const submit = async () => {
      if (S.busy) return;
      const value = input.value;
      if (!value) { setError(err, useKey ? 'Please type the recovery key.' : 'Please type the password.', input); input.focus(); return; }
      input.value = ''; // never left on screen, whether it works or not
      clearError(err, input);
      go.disabled = true;
      status.textContent = 'Opening the sensitive entries. This takes a few seconds.';
      await held(async () => {
        try {
          await openInnerWith(useKey ? { recoveryKey: value } : { password: value });
        } catch (ex) {
          go.disabled = false;
          status.textContent = '';
          setError(err, ex instanceof VaultError ? ex.message : 'That did not open the sensitive entries. Please check what you typed and try again.', input);
          focusEl(input);
          return;
        }
        if (typeof then === 'function') then(); else renderMain(then || null);
        say(INNER_OPEN_LINE);
      });
    };
    go.addEventListener('click', submit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
    box.replaceChildren(
      h('div', { class: 'field' },
        h('label', { for: input.id, id: 'inner-ask-label', text: useKey ? 'Type your recovery key' : 'Type your password again' }),
        h('p', { class: 'hint', id: 'inner-ask-hint', text: (why ? why + ' ' : '') + (useKey
          ? 'The 28 letters and numbers from the printed page. The sensitive entries stay open until the notebook locks.'
          : 'The same password that unlocked the notebook. The sensitive entries stay open until the notebook locks.') }),
        input),
      err, status,
      h('div', { class: 'actions' }, go,
        h('button', { type: 'button', id: 'inner-switch', text: useKey ? 'Use the password instead' : 'Use the recovery key instead', onclick: () => { if (!S.busy) draw(!useKey); } }),
        h('button', { type: 'button', id: 'inner-cancel', text: 'Cancel', onclick: () => {
          if (S.busy) return;
          closeInnerAsk();
          const back = document.getElementById(fromId);
          if (back) focusEl(back);
        } })));
    focusEl(input);
  };
  btn.hidden = true;
  (btn.closest('p, .actions, .toolbar, .field') || btn).after(box);
  draw(false);
}

// Opens the inner part with the secret typed again and merges the sealed values into the open
// notebook, all or nothing: nothing of the page changes unless every value was read and placed.
async function openInnerWith(secret) {
  const session = S.session;
  const r = await openInner(session, secret);
  let merged;
  try {
    merged = mergeSealed(S.data, S.files, session.has, r);
  } catch (e) {
    throw new VaultError('damaged');
  }
  session.innerKey = r.innerKey;
  S.data = merged.data;
  S.files = merged.files;
  S.lockedHas = null;
}

function pageBody(list) {
  if (searching()) return [resultsView()];
  if (S.page === 'checklist') return [checklistView(list)];
  if (S.page === 'steps') return [stepsView()];
  if (S.page === 'safe') return [safeView()];
  return partView();
}

// ---- An open form, and moving away from it. A form's values are kept when the same page is drawn
// again (keepDraft). Moving to another part, page or form while a form holds changes asks first
// (leave): the form stays on screen with what was typed, and a box above it offers "Go back to the
// change" or "Throw the change away". A form with nothing changed is simply closed.
const ORIG = new WeakMap(); // form -> its values when it was opened

function openForm() { return APP.querySelector('form[data-editing]'); }

function readForm(f) {
  const out = {};
  for (const el of f.querySelectorAll('[data-name]')) out[el.dataset.name] = el.value;
  return out;
}

function sameValues(a, b) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) if ((a[k] || '') !== (b[k] || '')) return false;
  return true;
}

function formChanged() {
  const f = openForm();
  return !!f && ORIG.has(f) && !sameValues(readForm(f), ORIG.get(f));
}

function keepDraft() {
  const f = openForm();
  if (!f || !S.editing || f.dataset.editing !== S.editing) return;
  S.draft = { what: S.editing, values: readForm(f) };
}

function draftFor(what) { return S.draft && S.draft.what === what ? S.draft.values : null; }

function closeEdit() { S.editing = null; S.draft = null; S.preset = null; S.confirmDelete = null; }

function leave(go) {
  if (S.busy) return;
  if (!formChanged()) { closeEdit(); go(); return; }
  const f = openForm();
  const old = document.getElementById('leave-box');
  if (old) old.remove();
  const back = h('button', { type: 'button', id: 'leave-back', class: 'primary', text: 'Go back to the change' });
  const drop = h('button', { type: 'button', id: 'leave-discard', class: 'danger', text: 'Throw the change away' });
  const box = h('div', { class: 'notice', id: 'leave-box', role: 'group', 'aria-labelledby': 'leave-text' },
    h('p', { id: 'leave-text', class: 'keep', text: 'This change is not finished. What you typed below is not in the notebook yet.' }),
    h('p', { text: 'Go back to it and press the button at its foot to keep it, or throw it away.' }),
    h('div', { class: 'actions' }, back, drop));
  back.addEventListener('click', () => {
    box.remove();
    const first = f.querySelector('[data-name]');
    if (first) focusEl(first);
  });
  drop.addEventListener('click', () => { closeEdit(); go(); });
  f.before(box);
  focusEl(back);
  say('This change is not finished. Go back to it, or throw it away.');
}

// Start a change (a card's id, 'new:<part>', 'text:<part>', 'about'), with a kind chosen in advance for a new card.
function startEdit(what, focusId, preset) {
  leave(() => {
    S.editing = what;
    S.preset = preset || null;
    renderMain(focusId);
  });
}

function stopEdit(focusId) {
  closeEdit();
  renderMain(focusId);
}

// ---- The menu of the parts: where you are (aria-current), and how much of each part's checklist
// is done, in words as well as by the round mark. On a narrow screen it folds away behind a
// "Parts of the notebook" button, so the page itself starts on the first screen.
const STATE_WORDS = { filled: 'Filled in', none: 'Marked "none"', todo: 'Not done yet' };

function partState(p) {
  if (p.notForYou) return 'Set aside';
  if (p.total === 1 && p.rows.length === 1) return STATE_WORDS[p.rows[0].state];
  return (p.filled + p.none) + ' of ' + p.total + ' done';
}

// The menu line that opens the walkthrough: "Change my answers" once it was finished, otherwise (an
// earlier notebook, or one where it was skipped) the offer to narrow the notebook down.
function walkLine() {
  const done = S.data.walkthrough && S.data.walkthrough.state === 'finished';
  return h('div', { class: 'menu-walk' },
    h('button', { type: 'button', id: 'go-walk', class: 'small', text: done ? 'Change my answers' : 'Narrow it down: answer a few questions',
      onclick: () => leave(() => openWalk(false)) }));
}

function stateClass(done, total) { return done === total ? 'done' : done ? 'some' : 'todo'; }

function isCurrent(key) {
  if (searching()) return false;
  if (key === 'checklist' || key === 'steps' || key === 'safe') return S.page === key;
  return S.page === 'part' && S.part === key;
}

function partsMenu(list) {
  const item = (id, key, label, state, cls, onclick) => h('li', null,
    h('button', { type: 'button', id, class: 'menu-item state-' + cls, 'aria-current': isCurrent(key) ? 'page' : null, 'aria-label': label + ', ' + state, onclick },
      h('span', { class: 'menu-mark', 'aria-hidden': 'true' }),
      h('span', { class: 'menu-label', text: label }),
      h('span', { class: 'menu-state', text: state })));
  const partItem = (p) => item('go-' + p.key, p.key, p.title, partState(p), stateClass(p.filled + p.none, p.total), () => goPart(p.key));
  const notForYou = list.parts.filter((p) => p.notForYou);
  const toggle = h('button', { type: 'button', id: 'menu-toggle', class: 'menu-toggle', 'aria-expanded': S.menuOpen ? 'true' : 'false', 'aria-controls': 'menu-body',
    'aria-label': 'Parts of the notebook, You are in: ' + viewName() },
    h('span', { class: 'menu-toggle-label', text: 'Parts of the notebook' }),
    h('span', { class: 'menu-toggle-where', text: 'You are in: ' + viewName() }));
  const nav = h('nav', { class: 'menu' + (S.menuOpen ? ' open' : ''), id: 'parts-menu', 'aria-label': 'Parts of the notebook' },
    toggle,
    h('div', { class: 'menu-body', id: 'menu-body' },
      h('p', { class: 'menu-head', text: 'For the executor' }),
      h('ul', null,
        item('go-checklist', 'checklist', 'Checklist', list.done + ' of ' + list.total + ' done', stateClass(list.done, list.total), () => goPage('checklist')),
        item('go-steps', 'steps', 'First steps', S.data.steps.length + ' of ' + STEPS.length + ' ticked', stateClass(S.data.steps.length, STEPS.length), () => goPage('steps'))),
      h('p', { class: 'menu-head', text: 'The notebook' }),
      h('ul', null, list.parts.filter((p) => !p.notForYou).map(partItem)),
      // A part whose every kind was set aside by the walkthrough: at the end, still reachable.
      notForYou.length ? [h('p', { class: 'menu-head', id: 'menu-not-for-you', text: 'Not for you' }), h('ul', { id: 'menu-aside' }, notForYou.map(partItem))] : null,
      walkLine(),
      // Step 6f: words only, last, under its own small heading.
      h('p', { class: 'menu-head', text: 'Help' }),
      h('ul', null, h('li', null,
        h('button', { type: 'button', id: 'go-safe', class: 'menu-item menu-plain', 'aria-current': isCurrent('safe') ? 'page' : null, onclick: () => goPage('safe') },
          h('span', { class: 'menu-label', text: SAFE_TITLE }))))));
  toggle.addEventListener('click', () => {
    S.menuOpen = !S.menuOpen;
    nav.classList.toggle('open', S.menuOpen);
    toggle.setAttribute('aria-expanded', S.menuOpen ? 'true' : 'false');
  });
  return nav;
}

function redrawMenu() {
  const nav = document.getElementById('parts-menu');
  if (nav) nav.replaceWith(partsMenu(checklist(S.data, lockedSet())));
}

function goPage(page) {
  leave(() => {
    S.page = page; S.query = ''; S.lastQuery = null; S.menuOpen = false;
    renderMain(page + '-h');
  });
}

// Show one part of the notebook, with its heading focused (or, given focusId, that element: an
// entry opened from the search results).
function goPart(key, focusId) {
  leave(() => {
    S.page = 'part'; S.part = key; S.query = ''; S.lastQuery = null; S.menuOpen = false;
    renderMain(focusId || key + '-h');
  });
}

// ---- One part on screen, with Previous and Next at its foot.
function partView() {
  const p = partOf(S.part);
  const i = partIndex(p.key);
  const prev = ALL_PARTS[i - 1], next = ALL_PARTS[i + 1];
  const step = (id, cls, word, to) => h('button', { type: 'button', id, class: 'part-step ' + cls, onclick: () => goPart(to.key) },
    h('span', { class: 'part-step-word', text: word + ': ' }), h('span', { class: 'part-step-to', text: to.title }));
  return [
    S.lastQuery ? h('div', { class: 'actions back-results' },
      h('button', { type: 'button', id: 'back-results', onclick: backToResults, text: 'Back to the search results for "' + S.lastQuery.trim() + '"' })) : null,
    i === 0 && S.data.walkthrough ? nextCard() : null,
    p.text ? textSection(p.section) : p.record ? aboutSection() : cardSection(p.section),
    h('nav', { class: 'part-nav', id: 'part-nav', 'aria-label': 'Previous and next part' },
      prev ? step('prev-part', 'prev', 'Previous', prev) : null,
      next ? step('next-part', 'next', 'Next', next) : null)
  ];
}

// ---- The "Next:" card (step 6c), on the notebook's first screen once the walkthrough was finished or
// skipped: the first part with something that applies and is not done yet, and a button to go there.
function nextCard() {
  const key = nextPart(S.data, lockedSet());
  const p = key ? checklist(S.data, lockedSet()).parts.find((x) => x.key === key) : null;
  return h('section', { class: 'next-card', id: 'next-card', 'aria-labelledby': 'next-card-h' },
    h('h2', { id: 'next-card-h', tabindex: '-1', text: p ? 'Next: ' + p.title : 'Next: nothing left to do' }),
    p ? h('p', { id: 'next-card-text', text: p.todo === 1 ? '1 thing is not done yet in ' + p.title + '.' : p.todo + ' things are not done yet in ' + p.title + '.' })
      : h('p', { id: 'next-card-text', text: 'Every part that applies is filled in or marked "none".' }),
    p ? h('div', { class: 'actions' }, h('button', { type: 'button', id: 'next-go', class: 'primary', text: 'Go to ' + p.title,
      // Start here is the first screen itself: the button goes to its "Write here".
      onclick: () => goPart(key, key === ALL_PARTS[0].key ? 'write-' + key : null) })) : null);
}

// The kinds of a part the walkthrough set aside, in words, for whoever reads the part.
function asideNote(key) {
  const p = checklist(S.data, lockedSet()).parts.find((x) => x.key === key);
  const rows = p ? p.rows.filter((r) => r.aside) : [];
  if (!rows.length) return null;
  return h('p', { class: 'hint aside-note', id: 'aside-note-' + key, text: p.notForYou && rows.length === 1 && !rows[0].category
    ? 'Set aside: the owner said there is none.'
    : 'Set aside (the owner said there is none): ' + rows.map((r) => r.label).join(', ') + '.' });
}

// ---- The checklist: every kind of thing an executor needs to know, as filled in, marked
// "none" by the owner, or not done yet; a summary count at the top.
function checklistView(list) {
  let n = 0;
  const row = (p, r) => {
    const i = ++n;
    const part = ALL_PARTS.find((x) => x.key === p.key);
    const actions = [];
    if (r.state !== 'filled') {
      const verb = part.text ? 'Write it' : part.record ? 'Fill it in' : 'Add one';
      actions.push(h('button', { type: 'button', class: 'small add-row', id: 'addrow-' + i, 'aria-label': verb + ': ' + r.label,
        text: verb, onclick: () => addFromChecklist(part, r) }));
      if (!r.noNone) {
        actions.push(h('button', { type: 'button', class: 'small none-row', id: 'none-' + i, 'aria-pressed': r.state === 'none' ? 'true' : 'false',
          'aria-label': (r.state === 'none' ? 'Undo "none": ' : 'There is none: ') + r.label,
          text: r.state === 'none' ? 'Undo "none"' : 'There is none', onclick: () => toggleNone(r.id, 'none-' + i) }));
      }
    }
    return h('li', { class: 'check-row state-' + r.state, 'data-row': r.id, id: 'row-' + i },
      h('span', { class: 'check-mark', 'aria-hidden': 'true' }),
      h('span', { class: 'check-label', text: r.label }),
      h('span', { class: 'check-state', text: STATE_WORDS[r.state] + (r.filled > 1 ? ' (' + r.filled + ')' : '') }),
      r.hint ? h('span', { class: 'check-hint', text: r.hint }) : null,
      actions.length ? h('span', { class: 'check-actions' }, actions) : null);
  };
  return h('section', { id: 'checklist', 'aria-labelledby': 'checklist-h' },
    h('h2', { id: 'checklist-h', tabindex: '-1', text: 'Checklist' }),
    h('p', { text: 'Everything an executor needs to know, part by part. Each kind of thing is either filled in, or marked "none" by the owner so nobody goes looking for it.' }),
    h('div', { class: 'summary', id: 'checklist-summary' },
      h('p', { class: 'summary-big', id: 'checklist-done', text: list.done + ' of ' + list.total + ' done' }),
      h('progress', { max: String(list.total), value: String(list.done), 'aria-labelledby': 'checklist-done' }),
      h('p', { id: 'checklist-counts', text: 'Filled in: ' + list.filled + '. Marked "none": ' + list.none + '. Not done yet: ' + list.todo + '.' +
        (list.aside ? ' Set aside: ' + list.aside + '.' : '') })),
    list.parts.map((p) => {
      const shown = p.rows.filter((r) => !r.aside);
      return h('section', { class: 'check-part', id: 'check-' + p.key, 'aria-labelledby': 'check-' + p.key + '-h' },
        h('h3', { id: 'check-' + p.key + '-h' }, p.title, h('span', { class: 'check-count', text: ' ' + (p.notForYou ? 'Set aside' : (p.filled + p.none) + ' of ' + p.total + ' done') })),
        p.unsorted ? h('p', { class: 'hint', id: 'unsorted-' + p.key, text: (p.unsorted === 1 ? '1 entry has' : p.unsorted + ' entries have') + ' no kind chosen yet. Choose one with Edit in ' + p.title + '.' }) : null,
        shown.length ? h('ul', { class: 'check-rows' }, shown.map((r) => row(p, r))) : null,
        p.aside ? asideFold(p, p.rows.filter((r) => r.aside).map((r) => row(p, r))) : null);
    }));
}

// The rows the walkthrough set aside in one part, folded under one line with a Show button. Each row,
// once shown, says "Marked "none"" and can be undone or filled in like any other.
function asideFold(p, rows) {
  const open = S.openAside.has(p.key);
  const listId = 'aside-list-' + p.key;
  const n = rows.length;
  const what = n === 1 ? '1 kind you said you do not have' : n + ' kinds you said you do not have';
  const name = (verb) => verb + ' the ' + (n === 1 ? 'kind' : n + ' kinds') + ' set aside in ' + p.title;
  const list = h('ul', { class: 'check-rows aside-rows', id: listId, hidden: !open }, rows);
  const btn = h('button', { type: 'button', class: 'small', id: 'aside-show-' + p.key, 'aria-expanded': open ? 'true' : 'false', 'aria-controls': listId,
    'aria-label': name(open ? 'Hide' : 'Show'), text: open ? 'Hide' : 'Show' });
  btn.addEventListener('click', () => {
    const now = !S.openAside.has(p.key);
    if (now) S.openAside.add(p.key); else S.openAside.delete(p.key);
    list.hidden = !now;
    btn.textContent = now ? 'Hide' : 'Show';
    btn.setAttribute('aria-expanded', now ? 'true' : 'false');
    btn.setAttribute('aria-label', name(now ? 'Hide' : 'Show'));
  });
  return h('div', { class: 'aside-fold', id: 'aside-' + p.key },
    h('p', { class: 'aside-line' }, h('span', { id: 'aside-text-' + p.key, text: 'Set aside: ' + what }), ' ', btn),
    list);
}

// A mark taken off (something written in its row) also stops counting as the walkthrough's mark.
function clearNone(id) {
  if (S.data.none.indexOf(id) < 0) return;
  S.data = dropMark(S.data, id);
  markDirty();
}

// A mark set here is the owner's own (hand-set); undoing any mark takes it off the walkthrough's list too.
function toggleNone(id, focusId) {
  S.data = S.data.none.indexOf(id) >= 0 ? dropMark(S.data, id) : Object.assign({}, S.data, { none: S.data.none.concat([id]) });
  markDirty();
  renderMain(focusId);
}

// From the checklist (no form can be open there): that part, with its form open.
function addFromChecklist(part, r) {
  S.page = 'part'; S.part = part.key; S.lastQuery = null;
  if (part.text) startEdit('text:' + part.key, part.key + '-input');
  else if (part.record) startEdit('about', part.section.prefix + '-' + part.section.fields[0].name);
  else startEdit('new:' + part.key, part.section.prefix + '-' + part.section.fields[0].name, r.category);
}

// ---- The executor's first steps: a list to tick off; the ticks are saved with the notebook, each
// as its step's fixed key (src/notebook.js, STEPS).
function stepsView() {
  const on = new Set(S.data.steps);
  return h('section', { id: 'steps', 'aria-labelledby': 'steps-h' },
    h('h2', { id: 'steps-h', tabindex: '-1', text: 'The executor\'s first steps' }),
    h('p', { text: 'A plain list for whoever looks after things. Tick each step when it is done; the ticks are kept in the notebook when it is saved.' }),
    h('p', { class: 'notice', id: 'steps-note', text: STEPS_NOTE }),
    h('ol', { class: 'steps', id: 'steps-list' }, STEPS.map((s) => {
      const box = h('input', { type: 'checkbox', id: 'step-' + s.key, checked: on.has(s.key) });
      box.addEventListener('change', () => tickStep(s.key, box.checked));
      return h('li', { class: 'step' }, box, h('label', { for: 'step-' + s.key, text: s.text }));
    })));
}

function tickStep(key, on) {
  const set = new Set(S.data.steps);
  if (on) set.add(key); else set.delete(key);
  S.data.steps = STEPS.filter((s) => set.has(s.key)).map((s) => s.key);
  markDirty();
  renderMain('step-' + key);
}

// ---- Search: what is typed in the box is looked for in every part, capital or small letters
// alike. While something is typed, the page shows the results, grouped by part; each takes you to
// its part with the focus on the entry. Emptying the box shows again the page you were on.
// Secrets (passwords, the Social Security number) are never searched. While a change is open the
// box waits.
function searching() { return S.query.trim() !== ''; }

// A text with every place the search word is found wrapped in <mark>.
function marked(text) {
  const t = String(text);
  if (!searching()) return [t];
  const out = [];
  let at = 0;
  for (const [a, b] of matchRanges(t, S.query)) {
    if (a > at) out.push(t.slice(at, a));
    out.push(h('mark', { text: t.slice(a, b) }));
    at = b;
  }
  if (at < t.length) out.push(t.slice(at));
  return out;
}

// With the inner lock closed the sealed values are not in the page, so the search cannot see them,
// and it says so.
const SEARCH_LOCKED = ' Sensitive entries are locked, so they were not searched.';
function searchStatusText() {
  if (S.editing) return 'Finish or cancel the change below before searching.';
  if (!searching()) return '';
  const found = searchNotebook(S.data, S.query);
  const n = found.count;
  const locked = innerClosed() ? SEARCH_LOCKED : '';
  if (!n) return 'Nothing in the notebook matches "' + S.query.trim() + '". Try another word, or clear the search to go back.' + locked;
  const parts = ALL_PARTS.filter((p) => (Array.isArray(found[p.key]) ? found[p.key].length : found[p.key])).length;
  return (n === 1 ? 'Found in 1 place.' : 'Found in ' + n + ' places, in ' + parts + (parts === 1 ? ' part.' : ' parts.')) + ' Choose one to go to it.' + locked;
}

function searchBox() {
  const status = h('p', { id: 'search-status', class: 'hint', 'aria-live': 'polite', text: searchStatusText() });
  const input = h('input', { type: 'search', id: 'search', value: S.query, autocomplete: 'off', spellcheck: 'false',
    'aria-describedby': 'search-hint search-status', disabled: !!S.editing });
  const clear = h('button', { type: 'button', id: 'search-clear', hidden: !searching(), text: 'Clear the search' });
  const refresh = () => {
    const box = document.getElementById('content');
    if (box) box.replaceChildren(...pageBody(checklist(S.data, lockedSet())).filter((x) => x != null));
    status.textContent = searchStatusText();
    clear.hidden = !searching();
    redrawMenu();
    setTitle(viewName());
  };
  input.addEventListener('input', () => { S.query = input.value; S.lastQuery = null; refresh(); });
  clear.addEventListener('click', () => { S.query = ''; input.value = ''; refresh(); input.focus(); });
  return h('div', { class: 'search', role: 'search' },
    h('label', { for: 'search', text: 'Find in the notebook' }),
    h('p', { class: 'hint', id: 'search-hint', text: 'Type a word, such as a name, a bank or a website.' }),
    h('div', { class: 'search-row' }, input, clear),
    status);
}

// The results, part by part, in the order of the parts.
function resultsView() {
  const found = searchNotebook(S.data, S.query);
  const groups = [];
  for (const p of ALL_PARTS) {
    let items = [];
    if (p.text) { if (found[p.key]) items = [textResult(p)]; }
    else if (p.record) { if (found[p.key]) items = [aboutResult(p)]; }
    else items = found[p.key].map((id) => cardResult(p, S.data[p.key].find((c) => c.id === id)));
    if (!items.length) continue;
    groups.push(h('section', { class: 'result-part', id: 'res-' + p.key, 'aria-labelledby': 'res-' + p.key + '-h' },
      h('h3', { id: 'res-' + p.key + '-h' }, h('span', { class: 'result-part-title', text: p.title }),
        h('span', { class: 'check-count', text: ' (' + items.length + ' found)' })),
      h('ul', { class: 'results' }, items)));
  }
  return h('section', { id: 'results', 'aria-labelledby': 'results-h' },
    h('h2', { id: 'results-h', tabindex: '-1', text: 'Search results' }),
    groups.length ? groups : h('p', { class: 'hint', id: 'no-results', text: 'Nothing found.' }));
}

function resultButton(id, title, p, focusId) {
  const words = 'Go to it in ' + p.title;
  return h('div', { class: 'actions' }, h('button', { type: 'button', class: 'small', id, 'aria-label': words + ': ' + title, text: words,
    onclick: () => {
      // No form is open while searching (the box waits while one is), so nothing is lost here.
      S.lastQuery = S.query; S.query = ''; S.page = 'part'; S.part = p.key; S.menuOpen = false;
      renderMain(focusId);
    } }));
}

function resultLine(f, value) {
  return h('p', { class: f.multi ? 'pre' : null }, h('span', { class: 'k', text: f.short + ': ' }), marked(value));
}

function textResult(p) {
  const lines = S.data[p.key].split('\n').filter((l) => matches(l, S.query));
  return h('li', { class: 'result card' },
    h('h4', { text: p.title }),
    lines.map((l) => h('p', { class: 'pre' }, marked(l))),
    resultButton('goto-' + p.key, p.title, p, p.key + '-text'));
}

function aboutResult(p) {
  const a = S.data.about;
  return h('li', { class: 'result card' },
    h('h4', null, marked(a.name || p.title)),
    ABOUT.fields.slice(1).filter((f) => !f.secret && matches(a[f.name], S.query)).map((f) => resultLine(f, a[f.name])),
    resultButton('goto-about', a.name || p.title, p, 'about-record'));
}

function cardResult(p, c) {
  const sec = p.section;
  const title = c[sec.fields[0].name] || sec.untitled;
  return h('li', { class: 'result card' },
    h('h4', null, marked(title)),
    sec.categories && c.category ? h('p', { class: 'kind' }, h('span', { class: 'k', text: sec.categoryLabel + ': ' }), marked(c.category)) : null,
    sec.fields.slice(1).filter((f) => !f.secret && matches(c[f.name], S.query)).map((f) => resultLine(f, c[f.name])),
    resultButton('goto-' + c.id, title, p, 'entry-' + c.id));
}

function backToResults() {
  leave(() => {
    S.query = S.lastQuery || ''; S.lastQuery = null;
    renderMain('search');
  });
}

// ---- Start here and Wishes: one free text each.
function textSection(t) {
  const value = S.data[t.key];
  const what = 'text:' + t.key;
  let body;
  if (S.editing === what) {
    const area = h('textarea', { id: t.key + '-input', rows: '8', 'data-name': 'text' });
    const d = draftFor(what);
    area.value = d ? d.text : value;
    const form = h('form', { class: 'text-form', novalidate: true, 'aria-label': t.title, 'data-editing': what },
      field(t.key + '-input', t.label, area),
      h('div', { class: 'actions' },
        h('button', { type: 'submit', id: t.key + '-done', class: 'primary', text: 'Done' }),
        h('button', { type: 'button', id: t.key + '-cancel', onclick: () => stopEdit('write-' + t.key), text: 'Cancel' })));
    ORIG.set(form, { text: value });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const next = area.value.trim();
      if (next !== S.data[t.key]) { S.data[t.key] = next; markDirty(); }
      if (next) clearNone(rowId(t.key));
      stopEdit('write-' + t.key);
      say(t.title + ' is changed.');
    });
    body = form;
  } else {
    body = [
      value ? h('p', { class: 'pre textblock', id: t.key + '-text', tabindex: '-1' }, value) : h('p', { class: 'hint', id: t.key + '-text', tabindex: '-1', text: t.empty }),
      h('div', { class: 'actions' },
        h('button', { type: 'button', id: 'write-' + t.key, text: value ? 'Change what is written' : 'Write here',
          onclick: () => startEdit(what, t.key + '-input') }))
    ];
  }
  return h('section', { 'aria-labelledby': t.key + '-h', id: t.key + '-section', class: 'part' },
    h('h2', { id: t.key + '-h', tabindex: '-1', text: t.title }),
    h('p', { class: 'intro', text: t.intro }),
    body);
}

// ---- A line of an entry or of About me. A secret one is hidden until "Show" is pressed.
function secretLine(f, value, key, whose) {
  const hidden = '•'.repeat(8);
  const span = h('span', { class: 'secret mono', id: 'secret-' + key, text: hidden });
  const spoken = f.spoken || f.short.toLowerCase();
  const name = (verb) => verb + ' the ' + spoken + (whose ? ' for ' + whose : '');
  const btn = h('button', { type: 'button', class: 'small', id: 'reveal-' + key, 'aria-label': name('Show'), 'aria-controls': 'secret-' + key, text: 'Show' });
  btn.addEventListener('click', () => {
    const showing = span.textContent !== hidden;
    span.textContent = showing ? hidden : value;
    btn.textContent = showing ? 'Show' : 'Hide';
    btn.setAttribute('aria-label', name(showing ? 'Show' : 'Hide'));
  });
  return h('p', { class: 'secret-line' }, h('span', { class: 'k', text: f.short + ': ' }), span, ' ', btn);
}

// A sealed field with the inner lock closed: "Locked" and the one button, or "Not written". Its
// line has an id, so the focus can come back to it once the values are shown.
function lockedLine(f, place, lineId, whose) {
  const holds = lockedHolds(place);
  const spoken = f.spoken || f.short.toLowerCase();
  return h('p', { class: 'sealed-line', id: lineId, tabindex: '-1' },
    h('span', { class: 'k', text: f.short + ': ' }),
    h('span', { class: holds ? 'locked-word' : 'hint', text: holds ? 'Locked' : 'Not written' }),
    holds ? [' ', innerButton('io-' + lineId, 'the ' + spoken + (whose ? ' for ' + whose : ''), lineId)] : null);
}

// The fields an entry shows: those with something written, and, with the inner lock closed, every
// sealed field (as "Locked" or "Not written").
function shownField(f, value) { return !!value || (!!f.sealed && innerClosed()); }

function cardLine(sec, f, c) {
  const whose = c[sec.fields[0].name] || sec.one;
  const lineId = 'sl-' + c.id + '-' + f.name;
  if (f.sealed && innerClosed()) return lockedLine(f, cardPlace(sec, c.id, f.name), lineId, whose);
  const line = f.secret ? secretLine(f, c[f.name], c.id, whose)
    : h('p', { class: f.multi ? 'pre' : null }, h('span', { class: 'k', text: f.short + ': ' }), c[f.name]);
  if (f.sealed) { line.id = lineId; line.tabIndex = -1; }
  return line;
}

// ---- About me: one record, not a list.
function aboutSection() {
  const a = S.data.about;
  const sec = ABOUT;
  let body;
  if (S.editing === 'about') {
    body = h('div', { class: 'card editing' }, aboutForm());
  } else {
    const any = sec.fields.some((f) => a[f.name] || (f.sealed && lockedHolds(aboutPlace(f))));
    const filled = sec.fields.filter((f) => shownField(f, a[f.name]));
    const line = (f) => {
      const lineId = 'sl-about-' + f.name;
      if (f.sealed && innerClosed()) return lockedLine(f, aboutPlace(f), lineId, null);
      const el = f.secret ? secretLine(f, a[f.name], 'about-' + f.name, null)
        : h('p', { class: f.multi ? 'pre' : null }, h('span', { class: 'k', text: f.short + ': ' }), a[f.name]);
      if (f.sealed) { el.id = lineId; el.tabIndex = -1; }
      return el;
    };
    body = [
      any
        ? h('div', { class: 'card record', id: 'about-record', tabindex: '-1' }, filled.map(line))
        : h('p', { class: 'hint', id: 'about-record', tabindex: '-1', text: sec.empty }),
      h('div', { class: 'actions' },
        h('button', { type: 'button', id: 'edit-about', text: any ? sec.change : sec.fill,
          onclick: () => startEdit('about', sec.prefix + '-' + sec.fields[0].name) }))
    ];
  }
  return h('section', { 'aria-labelledby': 'about-h', id: 'about-section', class: 'part' },
    h('h2', { id: 'about-h', tabindex: '-1', text: sec.title }),
    h('p', { class: 'intro', text: sec.intro }),
    body);
}

function aboutForm() {
  const sec = ABOUT;
  const a = S.data.about;
  const orig = {};
  for (const f of sec.fields) orig[f.name] = a[f.name] || '';
  const { rows, inputs } = formFields(sec, Object.assign({}, orig, draftFor('about')), (f) => aboutPlace(f));
  const form = h('form', { class: 'about-form card-form', novalidate: true, 'aria-label': sec.form, 'data-editing': 'about' },
    rows,
    h('div', { class: 'actions' },
      h('button', { type: 'submit', id: sec.prefix + '-done', class: 'primary', text: 'Done' }),
      h('button', { type: 'button', id: sec.prefix + '-cancel', onclick: () => stopEdit('edit-about'), text: 'Cancel' })));
  ORIG.set(form, orig);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const rec = Object.assign({}, a);
    // A secret is kept exactly as typed.
    // A sealed field with the inner lock closed has no box: its value is kept as it is.
    for (const f of sec.fields) if (inputs[f.name]) rec[f.name] = f.secret ? inputs[f.name].value : inputs[f.name].value.trim();
    const changed = sec.fields.some((f) => rec[f.name] !== a[f.name]);
    if (changed) { S.data.about = rec; markDirty(); }
    stopEdit('edit-about');
    say(changed ? 'About me is changed.' : 'Nothing was changed.');
  });
  return form;
}

// ---- Documents: an attached copy is optional. Its bytes are the payload file with the entry's id.
function isPrintableImage(a) { return /^image\/(png|jpeg|gif|webp)$/.test(a.type || ''); }

// With the inner lock closed an attached copy's bytes are not in the page: the outer part says it
// is there (has), and its size and date are not sealed.
function docLines(c, sec) {
  const locked = !S.files.has(c.id) && lockedHolds(filePlace(sec, c.id));
  const has = S.files.has(c.id) || locked;
  return [
    h('p', { class: 'hint', id: 'copy-text-' + c.id, text: has ? 'Copy attached: ' + sizeText(c.size) + (c.added ? ', added ' + c.added : '') + (locked ? ' (locked)' : '') : 'No copy attached.' }),
    c.where ? null : h('p', { class: 'hint', id: 'where-text-' + c.id, text: 'Where the original is kept: not written down yet.' })
  ];
}

const ATTACH_WHY = 'Attached copies are behind the inner lock, so the sensitive entries must be shown first. Then attach the copy.';
function docActions(c, card, sec) {
  const bytes = S.files.get(c.id);
  if (!bytes && lockedHolds(filePlace(sec, c.id))) {
    return [innerButton('io-copy-' + c.id, 'the copy of ' + (c.name || 'this document'), 'open-' + c.id)];
  }
  if (!bytes) {
    return [h('button', { type: 'button', id: 'attach-to-' + c.id, text: 'Attach a copy', 'aria-label': 'Attach a copy of ' + (c.name || 'this document'), onclick: () => {
      if (innerClosed()) { askInner('attach-to-' + c.id, 'attach-to-' + c.id, ATTACH_WHY); return; }
      S.attachTo = c.id;
      document.getElementById('attach-file').click();
    } })];
  }
  const out = [];
  if (isPrintableImage(c)) {
    out.push(h('button', { type: 'button', id: 'show-' + c.id, 'aria-label': 'Show the picture of ' + (c.name || 'this document'), onclick: () => {
      const url = URL.createObjectURL(new Blob([bytes], { type: c.type }));
      S.urls.push(url);
      card.append(h('img', { src: url, alt: c.name, class: 'preview' }));
    }, text: 'Show' }));
  }
  out.push(h('button', { type: 'button', id: 'open-' + c.id, 'aria-label': 'Save a copy to this computer: ' + (c.name || 'this document'), onclick: () => {
    const name = cleanFileName(c.name); // no control or direction characters in the file name (step 6d)
    downloadFile(bytes, name, c.type || 'application/octet-stream');
    S.notice = 'A copy of "' + name + '" is now in your Downloads folder, not locked. On a shared computer, delete it when you are done.';
    renderMain('open-' + c.id);
  }, text: 'Save a copy to this computer' }));
  return out;
}

// ---- The card parts (People to Pets, Documents among them): lists of entries.
function cardSection(sec) {
  const items = S.data[sec.key];
  const titleField = sec.fields[0].name;
  const focusTitle = sec.prefix + '-' + titleField;
  const list = h('ul', { class: 'cards', id: sec.listId || sec.key + '-list' });
  for (const c of items) {
    if (S.editing === c.id) { list.append(h('li', { class: 'card editing', 'data-id': c.id }, cardForm(sec, c))); continue; }
    const name = c[titleField] || sec.one;
    const actions = S.confirmDelete === c.id
      ? [h('button', { type: 'button', class: 'danger', id: 'confirm-del-' + c.id, onclick: () => deleteCard(sec, c.id), text: 'Yes, delete ' + name }),
        h('button', { type: 'button', id: 'keep-' + c.id, onclick: () => { S.confirmDelete = null; renderMain('del-' + c.id); }, text: 'Keep', 'aria-label': 'Keep ' + name })]
      : [h('button', { type: 'button', id: 'edit-' + c.id, onclick: () => startEdit(c.id, focusTitle), text: 'Edit', 'aria-label': 'Edit ' + name }),
        h('button', { type: 'button', class: 'danger', id: 'del-' + c.id, onclick: () => {
          // An entry holding a sealed value is deleted only with the inner lock open (its value is in
          // the inner part, which a save with the lock closed writes back as it is).
          if (innerClosed() && entryHoldsSealed(sec, c, S.files, S.lockedHas)) {
            askInner('del-' + c.id, 'del-' + c.id, 'This entry holds sensitive entries, so they must be shown before it can be deleted.');
            return;
          }
          S.confirmDelete = c.id; renderMain('confirm-del-' + c.id);
        }, text: 'Delete', 'aria-label': 'Delete ' + name })];
    const card = h('li', { class: 'card ' + sec.cardClass, 'data-id': c.id, id: 'entry-' + c.id, tabindex: '-1' },
      h('h3', { text: c[titleField] || sec.untitled }),
      sec.categories && c.category ? h('p', { class: 'kind' }, h('span', { class: 'k', text: sec.categoryLabel + ': ' }), c.category) : null,
      sec.fields.slice(1).filter((f) => shownField(f, c[f.name])).map((f) => cardLine(sec, f, c)),
      sec.files ? docLines(c, sec) : null);
    card.append(h('div', { class: 'actions' }, sec.files && S.confirmDelete !== c.id ? docActions(c, card, sec) : null, actions));
    list.append(card);
  }
  const fileBox = sec.files ? h('input', { type: 'file', id: 'attach-file', class: 'visually-hidden', tabindex: '-1', 'aria-hidden': 'true', onchange: onAttach }) : null;
  return h('section', { 'aria-labelledby': sec.key + '-h', id: sec.key + '-section', class: 'part' },
    h('h2', { id: sec.key + '-h', tabindex: '-1', text: sec.title }),
    h('p', { class: 'intro', text: sec.intro }),
    asideNote(sec.key),
    items.length ? list : h('p', { class: 'hint', text: sec.empty }),
    fileBox,
    S.editing === 'new:' + sec.key ? h('div', { class: 'card editing' }, cardForm(sec, null))
      : h('div', { class: 'actions' },
        sec.files ? h('button', { type: 'button', id: 'attach', onclick: () => {
          if (innerClosed()) { askInner('attach', 'attach', ATTACH_WHY); return; }
          S.attachTo = null; fileBox.click();
        }, text: 'Attach a document' }) : null,
        h('button', { type: 'button', id: sec.addId, onclick: () => startEdit('new:' + sec.key, focusTitle), text: sec.add })));
}

// The inputs of a form, started with the given values: the kind (a dropdown, with the hint of the
// kind chosen under it, read out when it changes), then each field. A secret field is masked, in
// the form too, until its "Show" is pressed. With the inner lock closed a sealed field has no box:
// it says "Locked" or "Not written" and offers the one button (writing in it needs the inner lock
// open). placeOf(f) is the field's sealed place (null for an entry not added yet).
function formFields(sec, start, placeOf) {
  const inputs = {};
  const rows = [];
  if (sec.categories) {
    const id = sec.prefix + '-category';
    const now = start.category || '';
    const opts = [''].concat(sec.categories);
    if (now && opts.indexOf(now) < 0) opts.push(now); // a kind this version does not list is kept as it is
    const kind = h('select', { id, 'data-name': 'category' }, opts.map((o) => h('option', { value: o, text: o || '(choose one)' })));
    kind.value = now;
    inputs.category = kind;
    const hints = sec.categoryHints;
    if (hints) {
      // own(): a stored kind such as "constructor" finds no hint (never an Object.prototype member).
      const hint = h('p', { class: 'hint', id: id + '-hint', 'aria-live': 'polite', text: own(hints, now) || '' });
      kind.addEventListener('change', () => { hint.textContent = own(hints, kind.value) || ''; });
      describedBy(kind, id + '-hint');
      rows.push(h('div', { class: 'field' }, h('label', { for: id, text: sec.categoryLabel }), kind, hint));
    } else {
      rows.push(field(id, sec.categoryLabel, kind));
    }
  }
  for (const f of sec.fields) {
    const id = sec.prefix + '-' + f.name;
    const v = start[f.name] || '';
    let el;
    if (f.sealed && innerClosed()) {
      const place = placeOf ? placeOf(f) : null;
      const holds = !!place && lockedHolds(place);
      const spoken = f.spoken || f.short.toLowerCase();
      rows.push(h('div', { class: 'field sealed-field', id: id + '-locked', tabindex: '-1' },
        h('p', { class: 'field-name', text: f.label }),
        h('p', { class: 'sealed-line' }, h('span', { class: holds ? 'locked-word' : 'hint', text: holds ? 'Locked' : 'Not written' }), ' ',
          innerButton(id + '-open', (holds ? 'the ' : 'to write the ') + spoken, id))));
      continue;
    }
    if (f.multi) {
      el = h('textarea', { id, rows: '3', 'data-name': f.name });
      el.value = v;
      if (f.innerHint && isV2()) { inputs[f.name] = el; rows.push(field(id, f.label, el, f.innerHint)); continue; }
    } else if (f.secret) {
      // The value is set as a property, never as an attribute, so a secret is not in the page's markup.
      el = h('input', { type: 'password', id, autocomplete: 'off', spellcheck: 'false', 'data-name': f.name });
      el.value = v;
      const spoken = f.spoken || f.short.toLowerCase();
      const btn = h('button', { type: 'button', class: 'small', id: id + '-show', 'aria-controls': id, 'aria-label': 'Show the ' + spoken, text: 'Show' });
      btn.addEventListener('click', () => {
        const showing = el.type === 'text';
        el.type = showing ? 'password' : 'text';
        btn.textContent = showing ? 'Show' : 'Hide';
        btn.setAttribute('aria-label', (showing ? 'Show' : 'Hide') + ' the ' + spoken);
      });
      inputs[f.name] = el;
      rows.push(field(id, f.label, h('span', { class: 'secret-input' }, el, ' ', btn)));
      continue;
    } else {
      el = h('input', { type: f.type || 'text', id, autocomplete: 'off', 'data-name': f.name });
      el.value = v;
    }
    inputs[f.name] = el;
    rows.push(field(id, f.label, el));
  }
  return { rows, inputs };
}

function cardForm(sec, c) {
  const what = c ? c.id : 'new:' + sec.key;
  const orig = {};
  if (sec.categories) orig.category = c ? c.category : (S.preset || '');
  for (const f of sec.fields) orig[f.name] = c ? (c[f.name] || '') : '';
  const { rows, inputs } = formFields(sec, Object.assign({}, orig, draftFor(what)), c ? (f) => cardPlace(sec, c.id, f.name) : null);
  const titleField = sec.fields[0];
  const err = h('p', { class: 'error', role: 'alert', id: sec.prefix + '-error' });
  const form = h('form', { class: sec.key + '-form card-form', novalidate: true, 'aria-label': c ? sec.editForm : sec.addForm, 'data-editing': what },
    rows,
    err,
    h('div', { class: 'actions' },
      h('button', { type: 'submit', id: sec.prefix + '-done', class: 'primary', text: c ? 'Done' : 'Add to the list' }),
      h('button', { type: 'button', id: sec.prefix + '-cancel', onclick: () => stopEdit(c ? 'edit-' + c.id : sec.addId), text: 'Cancel' })));
  ORIG.set(form, orig);
  inputs[titleField.name].addEventListener('input', () => clearError(err, inputs[titleField.name]));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const rec = Object.assign({}, c || {}, { id: c ? c.id : newId() });
    if (inputs.category) rec.category = inputs.category.value;
    // A secret is kept exactly as typed: a space can be part of a password.
    for (const f of sec.fields) {
      // A sealed field with the inner lock closed has no box: its value is kept as it is (empty for a new entry).
      if (!inputs[f.name]) { if (typeof rec[f.name] !== 'string') rec[f.name] = ''; continue; }
      rec[f.name] = f.secret ? inputs[f.name].value : inputs[f.name].value.trim();
    }
    if (sec.files && !c) Object.assign(rec, { type: '', size: 0, added: '' });
    if (!rec[titleField.name]) { setError(err, 'Please fill in "' + titleField.label + '".', inputs[titleField.name]); inputs[titleField.name].focus(); return; }
    clearNone(rowId(sec.key, sec.categories ? rec.category : null)); // written down now, so no longer "none"
    if (c) S.data[sec.key] = S.data[sec.key].map((x) => (x.id === c.id ? rec : x));
    else S.data[sec.key].push(rec);
    markDirty();
    stopEdit('edit-' + rec.id);
    say(c ? rec[titleField.name] + ' is changed.' : rec[titleField.name] + ' is added to ' + sec.title + '.');
  });
  return form;
}

function deleteCard(sec, id) {
  const gone = S.data[sec.key].find((x) => x.id === id);
  if (gone && innerClosed() && entryHoldsSealed(sec, gone, S.files, S.lockedHas)) return; // asked for first (above)
  S.data[sec.key] = S.data[sec.key].filter((x) => x.id !== id);
  if (sec.files) S.files.delete(id);
  S.confirmDelete = null;
  markDirty();
  renderMain(sec.addId);
  say((gone && gone[sec.fields[0].name] || 'The entry') + ' is deleted.');
}

// ---- Print a paper copy (step 6f; the words are in docs/paper-copy-and-keeping-safe.md). A page of
// choices inside the notebook: what to put on the paper (without passwords and numbers, or with
// everything), and which parts. No print box opens until the page's own Print button is pressed.
// The sheet (the paper itself) is built only then, from paperModel() in src/notebook.js, which reads
// a sensitive value only for "with everything"; it is emptied after the printing (afterprint), when
// the page locks, and when the screen is left (show()).
const PRINTED_LINE = 'Printed. Write on the cover where you are keeping it, and tell your executor.';
const UNDERSTAND_LINE = 'I understand: anyone who finds this paper can use every password on it.';

function renderPrint() {
  if (!S.session || S.busy) return;
  S.paper = null; // a fresh page: recommended and every part chosen to begin with
  drawPrint();
}

// True when Print may be pressed, and what is in the way.
function paperReady() {
  const P = S.paper;
  if (!P.ticked.size) return { ok: false };
  if (P.all && innerClosed()) return { ok: false, why: 'To print passwords and numbers, show the sensitive entries first.' };
  if (P.all && !P.understood) return { ok: false, why: 'To print everything, tick the box above.' };
  return { ok: true };
}

// The print screen itself; also drawn from inside the inner lock's wait (held), once the sensitive
// entries are in, which is why the busy check is in renderPrint only.
function drawPrint(focusId) {
  closeEdit();
  if (!S.paper) S.paper = { all: false, ticked: new Set(paperChoices(S.data, lockedSet()).map((c) => c.key)), understood: false };
  const P = S.paper;
  const choices = paperChoices(S.data, lockedSet());
  const refresh = () => {
    const r = paperReady();
    go.disabled = !r.ok;
    withBox.hidden = !P.all;
    noneLine.hidden = P.ticked.size > 0;
    why.textContent = P.ticked.size ? (r.why || '') : '';
    why.hidden = !why.textContent;
  };
  const radio = (id, all, label, hint) => {
    const input = h('input', { type: 'radio', id, name: 'print-what', 'aria-describedby': id + '-hint', checked: P.all === all ? true : null });
    input.addEventListener('change', () => { if (input.checked) { P.all = all; refresh(); } });
    return h('div', { class: 'choice-block' },
      h('div', { class: 'choice' }, input, h('label', { for: id, text: label })),
      h('p', { class: 'hint choice-hint', id: id + '-hint', text: hint }));
  };
  const understand = h('input', { type: 'checkbox', id: 'print-understand', checked: P.understood ? true : null });
  understand.addEventListener('change', () => { P.understood = understand.checked; refresh(); });
  const withBox = h('div', { class: 'notice', id: 'print-with-box', hidden: !P.all },
    innerClosed()
      ? h('div', { id: 'print-locked-note' },
        h('p', { class: 'keep', text: 'The sensitive entries are locked. To print passwords and numbers, show them first.' }),
        h('div', { class: 'actions' }, innerButton('print-inner', 'to print passwords and numbers', () => { drawPrint('print-understand'); })))
      : null,
    h('div', { class: 'choice' }, understand, h('label', { for: 'print-understand', text: UNDERSTAND_LINE })));
  const partBoxes = choices.map((c) => {
    const box = h('input', { type: 'checkbox', id: 'pp-' + c.key, checked: P.ticked.has(c.key) ? true : null });
    box.addEventListener('change', () => {
      if (box.checked) P.ticked.add(c.key); else P.ticked.delete(c.key);
      refresh();
      if (!P.ticked.size) say(NONE_TICKED);
    });
    return h('div', { class: 'choice' }, box, h('label', { for: 'pp-' + c.key, text: c.title }));
  });
  const tickAll = (on) => {
    P.ticked = new Set(on ? choices.map((c) => c.key) : []);
    for (const c of choices) document.getElementById('pp-' + c.key).checked = on;
    refresh();
    if (!on) say(NONE_TICKED);
  };
  const noneLine = h('p', { class: 'error-line', id: 'print-none-line', text: NONE_TICKED });
  const why = h('p', { class: 'hint', id: 'print-why' });
  const go = h('button', { type: 'button', id: 'print-go', class: 'primary', text: 'Print', onclick: doPrint });
  show(
    h('div', { class: 'no-print', id: 'print-page' },
      h('h1', { text: 'Print a paper copy' }),
      h('p', { text: 'Paper helps when the notebook cannot be opened: no computer to hand, a lost password, a drive that fails. Paper also has no lock. Anyone who picks it up can read it. Choose what goes on it.' }),
      h('fieldset', { class: 'walk-set', id: 'print-what' },
        h('legend', { text: 'What to put on the paper' }),
        radio('print-without', false, 'Without passwords and numbers (recommended)',
          'Leaves out passwords, second sign-in steps, account and policy numbers, keys and access, and the Social Security number. The paper shows that each one exists and says it is in the locked notebook. Keep this paper with the will.'),
        radio('print-with', true, 'With everything',
          'Puts every password and number on the paper. Keep this paper in a safe or with your lawyer, never in a drawer and never with the flash drive.'),
        withBox),
      h('fieldset', { class: 'walk-set', id: 'print-parts' },
        h('legend', { text: 'Which parts to include' }),
        h('p', { class: 'hint', text: 'Leave out a part by unticking it.' }),
        h('div', { class: 'actions' },
          h('button', { type: 'button', id: 'print-tick-all', class: 'small', text: 'Tick all', onclick: () => tickAll(true) }),
          h('button', { type: 'button', id: 'print-untick-all', class: 'small', text: 'Untick all', onclick: () => tickAll(false) })),
        partBoxes,
        noneLine),
      h('h2', { text: 'What is always true' }),
      h('ul', { id: 'print-always' },
        h('li', { text: 'Notes are printed as you wrote them. If you typed a password into a Notes box, it will be on the paper.' }),
        h('li', { text: 'Attached copies of documents are not printed. The paper lists their names and where the originals are kept.' }),
        h('li', { text: 'The recovery key is never printed here. It has its own sheet.' })),
      h('h2', { text: 'Before you print' }),
      h('ul', { id: 'print-before' },
        h('li', { text: 'Use your own printer. A shared printer keeps a queue, may keep a copy, and leaves pages in the tray.' }),
        h('li', { text: '"Save as PDF" in the print box makes an unlocked file on this computer. If you do that, delete the file when you are done and empty the trash.' }),
        h('li', { text: 'Take every page from the printer. Shred the old paper copy when you print a new one.' })),
      h('p', null, h('button', { type: 'button', id: 'print-safe', class: 'small', text: 'Read: ' + SAFE_TITLE, onclick: () => renderSafe(() => drawPrint('print-safe'), 'Back to Print a paper copy') })),
      why,
      h('div', { class: 'actions' }, go,
        h('button', { type: 'button', id: 'print-back', onclick: () => { S.paper = null; renderMain('print-all'); }, text: 'Back to the notebook' })),
      h('p', { class: 'keep', id: 'print-done', hidden: true })));
  refresh();
  if (focusId) { const el = document.getElementById(focusId); if (el) focusEl(el); }
}
const NONE_TICKED = 'Tick at least one part.';

// Build the sheet and open the print box. The sheet is in the page only from here to the end of the printing.
function doPrint() {
  const P = S.paper;
  if (!S.session || S.busy || !P || !paperReady().ok) return;
  clearSheet();
  let model;
  try {
    model = paperModel(S.data, S.files, lockedSet(), { all: P.all, include: P.ticked, date: longDate() });
  } catch (e) {
    say('The paper copy could not be made. Nothing was printed.');
    return;
  }
  const done = document.getElementById('print-done');
  if (done) { done.hidden = true; done.textContent = ''; }
  document.getElementById('main').append(paperSheet(model));
  // The sheet never outlives a printing that did not happen (review of step 6f). If the print box
  // cannot be opened, the sheet goes at once. If the browser opened it without saying so (no
  // beforeprint, so nothing will say the printing ended and step 6d's timer was never set), the
  // sheet goes after the same time allowed, 2 minutes.
  let failed = false;
  try { window.print(); } catch (e) { failed = true; }
  if (failed) {
    clearSheet();
    say(PRINT_FAILED);
    const note = document.getElementById('print-done');
    if (note) { note.textContent = PRINT_FAILED; note.hidden = false; }
    return;
  }
  if (!printing && document.getElementById('print-sheet')) sheetTimer = setTimeout(() => clearSheet(), PRINT_GRACE_MS);
}
const PRINT_FAILED = 'The print box could not be opened, so nothing was printed.';
let sheetTimer = null;

// The sheet is emptied and removed: after the printing (printEnded), when the screen changes (show),
// on lock (the screen is cleared) and when the page is left. printed: say the line that follows a print.
function clearSheet(printed) {
  clearTimeout(sheetTimer); sheetTimer = null;
  const sheet = document.getElementById('print-sheet');
  if (!sheet) return;
  sheet.replaceChildren();
  sheet.remove();
  const done = document.getElementById('print-done');
  if (printed && done && S.session) { done.textContent = PRINTED_LINE; done.hidden = false; say(PRINTED_LINE); }
}

// The paper: the cover sheet, the first steps, each part on a page of its own, what is still missing.
function paperSheet(m) {
  const p = (cls, ...kids) => h('p', { class: cls || null }, kids);
  const lineOf = (l) => {
    if (l.locked) return p(null, l.label + ': ', h('strong', { class: 'print-locked', text: IN_LOCKED_WORDS }));
    return p(l.multi ? 'pre' : null, l.label + ': ', l.mono ? h('code', { class: 'print-value' + (l.multi ? ' pre' : ''), text: l.value }) : l.value);
  };
  const part = (id, title, ...kids) => h('section', { class: 'print-section', id: 'print-' + id },
    h('h2', { text: title }), p('print-date', 'Printed ' + m.date), kids);
  const rule = (label) => h('div', { class: 'print-rule' }, h('p', { text: label }), h('div', { class: 'print-blank' }));
  const cover = h('section', { class: 'print-cover', id: 'print-cover' },
    h('h1', { text: 'Just In Case: paper copy' }),
    m.cover.owner ? p('keep', 'Whose notebook: ' + m.cover.owner) : null,
    p('keep', 'Printed on ' + m.date),
    m.all
      ? p(null, 'This copy ', h('strong', { text: 'contains passwords and numbers' }), '. Keep it locked away. Shred it when it is replaced.')
      : p(null, 'Passwords and numbers are ', h('strong', { text: 'left out' }), ' of this copy. They are in the locked notebook, which opens with the password or the printed recovery key.'),
    m.cover.leftOut.length ? p(null, 'Parts left out: ' + m.cover.leftOut.join(', ')) : null,
    p(null, 'The notebook on the flash drive is the up-to-date copy. This paper is as it was on the date above.'),
    rule('Where the flash drive is kept'), rule('Where the recovery key is kept'), rule('Who to call first'));
  return h('div', { class: 'print-sheet print-all print-only', id: 'print-sheet' },
    cover,
    m.steps ? part('steps', PAPER_STEPS_TITLE, p(null, STEPS_NOTE),
      h('ol', { class: 'print-steps' }, m.steps.map((s) => h('li', { text: (s.done ? '[x] ' : '[ ] ') + s.text })))) : null,
    m.parts.map((x) => part(x.key, x.title,
      x.text !== undefined ? (x.text ? p('pre', x.text) : p('hint', 'Nothing written.'))
        : x.entries.length ? h('ul', { class: 'cards' }, x.entries.map((e) => h('li', { class: 'card' }, e.title ? h('h3', { text: e.title }) : null, e.lines.map(lineOf))))
          : p('hint', 'Nothing in this part.'),
      x.notes.map((n) => p('print-none', n)))),
    m.missing ? part('missing', PAPER_MISSING_TITLE,
      m.missing.length ? m.missing.map((x) => h('div', { class: 'card' }, h('h3', { text: x.title }), h('ul', null, x.labels.map((l) => h('li', { text: l })))))
        : p(null, 'Nothing is missing: every part that applies is filled in or marked "none".')) : null);
}
const PAPER_STEPS_TITLE = 'First steps for the executor';
const PAPER_MISSING_TITLE = 'What is still missing';

// ---- "Keeping it safe" (step 6f): words only; a page of the notebook (menu, under "Help"), and a
// screen of its own where the recovery key sheet, the password change and the print page link to it
// (back: what to draw again when "Back" is pressed).
const SAFE_TITLE = 'Keeping it safe';
function safeSections() {
  const inner = isV2()
    ? 'Passwords, account numbers and the like stay locked when the notebook opens, until you type your password again. That keeps them off the screen when you only came to look up a phone number. It is the same password: someone who knows it can open both.'
    : V1_LINE;
  return [
    { title: 'The one rule', paras: ['Never keep the recovery key in the same place as the flash drive. Whoever finds both can open the notebook.'] },
    { title: 'Where to keep things', list: [
      'The flash drive: somewhere safe from fire and theft, such as a home safe.',
      'The recovery key (the printed sheet): with the will and the power of attorney papers, or with your lawyer.',
      'A paper copy without passwords: with the will. A paper copy with passwords: in a safe or with your lawyer.',
      'A spare: copy "Open Just In Case" onto a second flash drive and keep it in another building.',
      'Tell your executor where each of these is. A short letter works. Do not write the password in the letter.'] },
    { title: 'Your password', paras: ['Four or more unrelated words. Never a name, a date, an address or anything on your social media. Do not let a browser or a password manager on a shared computer remember it: answer Never when it offers.'] },
    { title: 'Sensitive entries', paras: [inner] },
    { title: 'Copies on a computer or in cloud storage', paras: ['A copy of the notebook file on a computer, in email or in cloud storage is only as safe as the password. Treat such a copy as if a stranger had it and could try passwords for years. Best: keep the notebook only on flash drives. If you do keep a copy elsewhere, use a long password of unrelated words, and remember that copy when you change the password.'] },
    { title: 'After you change the password', paras: ['Older copies of the file still open with the old password and the old recovery key, for ever. Replace every spare with the new file, destroy the old recovery key sheet, and print the new one.'] },
    { title: 'Paper', paras: ['Paper has no lock. Print without passwords unless you have a safe place for the paper. Use your own printer, take every page, and shred the old copy when you print a new one. "Save as PDF" makes an unlocked file: delete it afterwards.'] },
    { title: 'The computer you use', paras: ['Use a computer you trust. A virus or a program that records typing can see everything while the notebook is open, and no lock can stop that. Lock the notebook when you step away; it also locks itself after five minutes untouched and when its window is hidden.'] },
    { title: 'Only use your own copy of the page', paras: ['Someone who can change the file on the drive could swap the page for a look-alike that keeps your password. Keep the drive where the will is kept, and take a new blank copy only from the project\'s own website.'] },
    { title: 'If both the password and the recovery key are lost', paras: ['Nobody can open the notebook, not even the people who made it. That is what makes it safe. Keep the recovery key sheet.'] },
    { title: 'Keep it up to date', paras: ['Open the notebook once or twice a year, and after any big change: a new bank, a move, a new phone. An out-of-date notebook is the commonest way these fail.'] }
  ];
}
// top: the heading level of the page's own title ('h1' on a screen of its own, else 'h2').
function safeBody(top) {
  const sub = top === 'h1' ? 'h2' : 'h3';
  return safeSections().map((s, i) => h('section', { class: 'safe-part', id: 'safe-' + i, 'aria-labelledby': 'safe-' + i + '-h' },
    h(sub, { id: 'safe-' + i + '-h', text: s.title }),
    s.paras ? s.paras.map((t) => h('p', { text: t })) : null,
    s.list ? h('ul', null, s.list.map((t) => h('li', { text: t }))) : null));
}
function safeView() {
  return h('section', { id: 'safe', 'aria-labelledby': 'safe-h' },
    h('h2', { id: 'safe-h', tabindex: '-1', text: SAFE_TITLE }),
    safeBody('h2'));
}
function renderSafe(back, backLabel) {
  if (!S.session) return;
  show(h('h1', { text: SAFE_TITLE }),
    ...safeBody('h1'),
    h('div', { class: 'actions' }, h('button', { type: 'button', id: 'safe-back', class: 'primary', text: backLabel, onclick: () => back() })));
}

// A file chosen in the file box: a copy for the document whose "Attach a copy" was pressed, or
// else a new document named after the file.
const TOO_LARGE = 'That file was not attached: the copies attached to this notebook can hold ' + Math.round(MAX_ATTACHED_BYTES / (1024 * 1024)) + ' MB in all, and it would go over that. ' +
  'Keep the original somewhere safe instead, and write down in the notebook where it is kept (Add a document without a copy).';
async function onAttach(e) {
  const f = e.target.files[0];
  e.target.value = '';
  const target = S.attachTo;
  S.attachTo = null;
  if (!f || !S.session || S.busy || innerClosed()) return;
  // The limit on attached copies (step 6d), checked by the file's size before any of it is read.
  let held0 = 0;
  for (const b of S.files.values()) held0 += b.length;
  if (!roomToAttach(held0, f.size)) {
    S.notice = TOO_LARGE;
    renderMain(target ? 'attach-to-' + target : 'attach');
    return;
  }
  await held(async () => {
    const bytes = new Uint8Array(await f.arrayBuffer());
    const meta = { type: f.type || '', size: bytes.length, added: today() };
    const doc = target ? S.data.attachments.find((a) => a.id === target && !S.files.has(a.id)) : null;
    let focus = 'attach';
    if (doc) {
      S.files.set(doc.id, bytes);
      S.data.attachments = S.data.attachments.map((a) => (a.id === doc.id ? Object.assign({}, a, meta) : a));
      focus = 'open-' + doc.id;
    } else {
      const id = newId();
      S.files.set(id, bytes);
      S.data.attachments.push(Object.assign({ id, category: '', name: f.name, where: '', notes: '' }, meta));
    }
    markDirty();
    S.notice = null;
    renderMain(focus);
  });
}

// What a seal of the notebook needs, taken from the page at once (lock() empties the page before its
// seal runs). rk: a recovery key waiting to be printed, carried only in a locked unsaved copy.
//   Version 1: the one payload (bytes), exactly as before step 6e.
//   Version 2, inner lock open: the outer data with every sealed value taken out, and the inner part.
//   Version 2, inner lock closed: the outer data only; sealVault2 writes the stored inner part back.
function currentPayload(session, rk) {
  const files = S.data.attachments.filter((a) => S.files.has(a.id)).map((a) => ({ id: a.id, bytes: S.files.get(a.id) }));
  if (session.header.version === 1) return { v1: encodePayload(rk ? Object.assign({}, S.data, { _rk: rk }) : S.data, files) };
  if (session.innerKey) {
    const { data, inner } = splitSealed(S.data, S.files);
    if (rk) { inner.has.push(RK_PLACE); inner.fields.push([RK_PLACE, rk]); }
    return { data, inner };
  }
  const { data, inner } = splitSealed(S.data, S.files);
  // Nothing sealed can be written while the inner lock is closed; if something were, refuse to save
  // rather than drop it.
  if (inner.has.length) throw new Error('a sealed value was written while the inner lock was closed');
  return { data, inner: null };
}

async function sealWith(session, input) {
  if (input.v1) {
    try { return await sealVault(session, input.v1); } finally { input.v1.fill(0); }
  }
  return sealVault2(session, input.data, input.inner);
}

async function doSave() {
  if (!S.session || S.busy) return;
  const btn = document.getElementById('save');
  if (btn) btn.disabled = true;
  await held(async () => {
    try {
      const text = await sealWith(S.session, currentPayload(S.session));
      // A notebook brought in from an older file: never written over that file (store.save, keep).
      const brought = S.broughtIn;
      const r = await S.store.save(text, S.session.header.vaultId, brought ? brought.keep : null);
      if (r.route === 'cancelled') { S.notice = 'Nothing was saved.'; renderMain('save'); return; }
      S.vaultText = text;
      S.dirty = false;
      S.broughtIn = null;
      S.changeNote = null; S.changeNotice = null; // nothing said about an earlier change outlives a Save
      const named = 'Your browser has put a new copy named "' + S.store.fileName + '" in your Downloads folder. (It may add a number, like "' +
        S.store.fileName.replace(/(\.[a-z]+)$/, ' (1)$1') + '".)';
      if (r.route === 'direct') {
        S.lastSave = 'Saved to "' + r.name + '" at ' + timeNow() + '.';
        S.notice = brought ? 'Your notebook is now in this newer copy, saved as "' + r.name + '". Check that it opens: close this page, double-click that file and unlock it. Only then replace or delete the old one.' : null;
      } else {
        S.lastSave = 'Saved a new copy to your Downloads folder at ' + timeNow() + '.';
        S.notice = brought
          ? named + '\nCheck that it opens: double-click it and unlock it. Only then put it on the flash drive in place of the old one, or delete the old one.'
          : named + '\nCopy it onto the flash drive in place of the old one. Until you do, the flash drive still has the old copy.';
      }
      S.said = S.notice; // read out below, with what was saved
      renderMain('save');
      say(S.lastSave + (S.notice ? ' ' + S.notice.replace('\n', ' ') : ''));
    } catch (ex) {
      S.notice = (ex instanceof StoreError) ? ex.message : 'Saving did not work. Nothing was changed on the flash drive.';
      renderMain('save');
    }
  });
}

const BACKUP_FAILED = 'The backup copy could not be made, so nothing was put in your Downloads folder. Your notebook is as it was. Please try again.';
async function doBackup() {
  if (!S.session || S.busy) return;
  await held(async () => {
    try {
      const text = await sealWith(S.session, currentPayload(S.session));
      const name = S.store.backup(text, today());
      S.notice = 'A backup copy named "' + name + '" is in your Downloads folder. Copy it onto a second flash drive and keep that drive in another place. It unlocks with the same password or recovery key.';
    } catch (ex) {
      // Said plainly (step 6d), never a silent failure.
      S.notice = BACKUP_FAILED;
    }
    renderMain('backup');
  });
}

function renderChangePassword() {
  if (!S.session) return;
  if (S.dirty) { S.notice = SAVE_FIRST; renderMain('save'); return; }
  if (innerClosed()) { renderMain('change-pw'); return; } // the button asks for the password again first
  const pw1 = h('input', { type: 'password', id: 'new-pw1', autocomplete: 'off' });
  const pw2 = h('input', { type: 'password', id: 'new-pw2', autocomplete: 'off' });
  const hint = h('p', { class: 'hint', id: 'new-pw-hint', 'aria-live': 'polite', text: passwordHint('').text });
  const err = h('p', { class: 'error', role: 'alert', id: 'change-error' });
  pw1.addEventListener('input', () => { hint.textContent = passwordHint(pw1.value).text; clearError(err, pw1, pw2); });
  pw2.addEventListener('input', () => { clearError(err, pw1, pw2); });
  describedBy(pw1, 'new-pw-hint', 'new-pw-remember');
  const btn = h('button', { type: 'submit', id: 'change-do', class: 'primary', text: 'Change password' });
  const form = h('form', { novalidate: true },
    field('new-pw1', 'New password', pw1), hint,
    field('new-pw2', 'Type the new password again', pw2),
    h('p', { id: 'new-pw-remember', class: 'hint', text: REMEMBER_LINE }), err,
    h('div', { class: 'actions' }, btn, h('button', { type: 'button', onclick: () => renderMain('change-pw'), text: 'Cancel' })));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (S.busy) return;
    const a = pw1.value, b = pw2.value;
    const rule = passwordHint(a);
    if (!rule.ok) { setError(err, rule.text, pw1); pw1.focus(); return; }
    if (a !== b) { setError(err, 'The two passwords are not the same. Please type them again.', pw2); pw2.value = ''; pw2.focus(); return; }
    pw1.value = ''; pw2.value = '';
    btn.disabled = true;
    clearError(err, pw1, pw2);
    hint.textContent = 'Changing the password. This takes a few seconds.';
    await held(async () => {
      try {
        const { session, recoveryKey } = await rekeyVault(S.session, a);
        renderRecoveryKey(recoveryKey, session); // a lock asked for meanwhile comes now, and drops the change
      } catch (ex) {
        btn.disabled = false;
        setError(err, ex instanceof VaultError ? ex.message : 'Something went wrong. Nothing was changed.');
      }
    });
  });
  show(h('h1', { text: 'Change password' }),
    h('p', { text: 'Choosing a new password also makes a new recovery key, which you print next. Then the notebook is saved straight away with the new password. Until that save, the old password and the old recovery key page still work.' }),
    h('p', null, h('button', { type: 'button', id: 'change-safe', class: 'small', text: 'Read: ' + SAFE_TITLE, onclick: () => renderSafe(() => { renderChangePassword(); focusEl(document.getElementById('change-safe')); }, 'Back to Change password') })),
    isV2() ? null : h('p', { id: 'change-v1-note', text: 'This also gives the notebook the stronger lock, and an inner lock for sensitive entries: passwords, account numbers, the Social Security number and attached copies then stay locked until the same password or recovery key is typed again.' }),
    form);
  pw1.focus();
}

// ---------------------------------------------------------------------------
// The opening walkthrough (step 6c; content in docs/walkthrough-quiz.md). Shown by itself only right
// after a new notebook is made (after the recovery key page); otherwise only from the menu. Nothing
// reaches the notebook until "That is right" on the result screen; Skip applies nothing. Each screen
// is a fieldset with a legend, real tick boxes (or, for "Where you live", radio buttons) with labels;
// the heading, which says "Step 3 of 9", gets the focus on every step.
const READY = 'Your notebook is ready. Nothing is on the flash drive until you press Save.';
const WALK_STEPS = WALK_SCREENS.length;
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);

function openWalk(auto) {
  if (!S.session) return;
  const before = S.data.walkthrough;
  const earlier = !!before && before.state === 'finished';
  S.walk = { answers: Object.assign({}, before ? before.answers : {}), step: 0, auto, earlier,
    seen: new Set(earlier ? WALK_SCREENS.map((x, i) => i + 1) : []) };
  renderWalk();
}

function walkTo(step) {
  if (!S.walk || !S.session || S.busy) return;
  S.walk.step = step;
  renderWalk();
}

function renderWalk() {
  const w = S.walk;
  if (!w || !S.session) return;
  if (w.step === 0) return walkIntro(w);
  if (w.step > WALK_STEPS) return walkResult(w);
  return walkScreen(w, w.step);
}

function walkIntro(w) {
  show(
    h('h1', { id: 'walk-h', text: 'A few questions first' }),
    h('p', { class: 'lead', id: 'walk-lead', text: 'About three minutes. They let the notebook leave out what you do not have.' }),
    w.earlier ? h('p', { id: 'walk-earlier', text: 'Your earlier answers are filled in. Change any that are no longer right.' }) : null,
    h('p', { class: 'hint', id: 'walk-nothing-yet', text: 'Nothing is left out until you have seen the result and pressed "That is right". Every kind can still be added at any time.' }),
    h('div', { class: 'actions' },
      h('button', { type: 'button', id: 'walk-start', class: 'primary', text: 'Start', onclick: () => walkTo(1) }),
      w.auto
        ? h('button', { type: 'button', id: 'walk-skip', text: 'Skip, show me everything', onclick: walkSkip })
        : h('button', { type: 'button', id: 'walk-cancel', text: 'Back to the notebook', onclick: walkCancel })));
}

function walkHeading(text, n) {
  // The step line is a line of its own on screen; the name a screen reader reads is one plain phrase.
  return h('h1', { id: 'walk-h', 'aria-label': n ? 'Step ' + n + ' of ' + WALK_STEPS + ': ' + text : null },
    n ? h('span', { class: 'walk-step', id: 'walk-step', text: 'Step ' + n + ' of ' + WALK_STEPS }) : null,
    n ? h('span', { class: 'visually-hidden', text: ': ' }) : null,
    h('span', { class: 'walk-title', text }));
}

function walkScreen(w, n) {
  const sc = WALK_SCREENS[n - 1];
  const a = w.answers;
  const unanswered = sc.facts.every((f) => own(a, f.key) === undefined);
  const boxes = [];
  let choices;
  if (sc.pick) {
    const [own, rent] = sc.facts.map((f) => f.key);
    const now = a[own] === 'yes' ? own : a[rent] === 'yes' ? rent : a[own] === 'no' && a[rent] === 'no' ? 'neither' : null;
    const opts = sc.facts.map((f) => [f.key, f.label]).concat([['neither', sc.neither]]);
    choices = opts.map(([k, label]) => {
      const r = h('input', { type: 'radio', name: 'walk-' + sc.key, id: 'wf-' + k, value: k, checked: now === k });
      boxes.push(r);
      return h('div', { class: 'choice' }, r, h('label', { for: 'wf-' + k, text: cap(label) }));
    });
  } else {
    choices = sc.facts.map((f) => {
      const b = h('input', { type: 'checkbox', id: 'wf-' + f.key, 'data-fact': f.key, checked: a[f.key] === 'yes' });
      boxes.push(b);
      return h('div', { class: 'choice' }, b, h('label', { for: 'wf-' + f.key, text: cap(f.label) }));
    });
  }
  const record = () => {
    if (sc.pick) {
      const [own, rent] = sc.facts.map((f) => f.key);
      const picked = boxes.find((r) => r.checked);
      if (!picked) { delete a[own]; delete a[rent]; } // nothing picked: not answered
      else { a[own] = picked.value === own ? 'yes' : 'no'; a[rent] = picked.value === rent ? 'yes' : 'no'; }
    } else {
      for (const b of boxes) a[b.dataset.fact] = b.checked ? 'yes' : 'no';
    }
  };
  const form = h('form', { id: 'walk-form', novalidate: true },
    h('fieldset', { class: 'walk-set', id: 'walk-set' },
      h('legend', { id: 'walk-legend', text: sc.pick ? 'Pick one' : 'Tick what you have' }),
      unanswered && w.seen.has(n) ? h('p', { class: 'hint', id: 'walk-left', text: 'Left as "Not sure" for now: these kinds stay in the notebook.' }) : null,
      choices),
    h('div', { class: 'actions walk-actions' },
      h('button', { type: 'button', id: 'walk-back', text: 'Back', onclick: () => walkTo(n - 1) }),
      h('button', { type: 'submit', id: 'walk-next', class: 'primary', text: 'Next' }),
      h('button', { type: 'button', id: 'walk-notsure', text: 'Not sure, ask me later', onclick: () => {
        if (!S.walk) return;
        for (const f of sc.facts) delete a[f.key]; // leaves this screen's kinds as they are: kept
        w.seen.add(n);
        walkTo(n + 1);
      } })));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!S.walk) return;
    record();
    w.seen.add(n);
    walkTo(n + 1);
  });
  show(
    walkHeading(sc.title, n),
    h('p', { class: 'hint', id: 'walk-why', text: 'Leave a box empty for what you do not have. If you are not sure, press "Not sure, ask me later".' }),
    form);
}

// The result, before anything is applied: what applies, and what would be set aside.
function walkResult(w) {
  const aside = new Set(setAsideRows(w.answers, S.data));
  const list = checklist(S.data, lockedSet());
  const kept = [], gone = [];
  for (const p of list.parts) {
    const keep = p.rows.filter((r) => !aside.has(r.id));
    const drop = p.rows.filter((r) => aside.has(r.id));
    const words = (rows) => (rows.length === 1 && rows[0].label === p.title ? '' : ': ' + rows.map((r) => r.label).join(', '));
    if (keep.length) kept.push(h('li', null, h('span', { class: 'walk-part', text: p.title }), words(keep)));
    if (drop.length) gone.push(h('li', null, h('span', { class: 'walk-part', text: p.title }), words(drop)));
  }
  show(
    walkHeading('Is this right?'),
    h('p', { id: 'walk-result-lead', text: 'Nothing has changed yet. Press "That is right" to set aside what you said you do not have. Anything set aside can be added back at any time.' }),
    h('section', { id: 'walk-keep', 'aria-labelledby': 'walk-keep-h' },
      h('h2', { id: 'walk-keep-h', text: 'These apply to you' }),
      h('ul', { class: 'walk-list', id: 'walk-keep-list' }, kept)),
    h('section', { id: 'walk-gone', 'aria-labelledby': 'walk-gone-h' },
      h('h2', { id: 'walk-gone-h', text: 'You said you do not have these' }),
      gone.length ? h('ul', { class: 'walk-list', id: 'walk-gone-list' }, gone)
        : h('p', { class: 'hint', id: 'walk-gone-none', text: 'Nothing: every kind stays in the notebook.' })),
    h('div', { class: 'actions' },
      h('button', { type: 'button', id: 'walk-change', text: 'Change an answer', onclick: () => walkTo(1) }),
      h('button', { type: 'button', id: 'walk-apply', class: 'primary', text: 'That is right', onclick: walkApply })));
}

function walkDone(notice, focusId) {
  S.walk = null;
  closeEdit();
  S.page = 'part'; S.part = ALL_PARTS[0].key; S.query = ''; S.lastQuery = null; S.menuOpen = false;
  S.notice = notice;
  renderMain(focusId);
}

// "That is right": the only place the walkthrough changes the notebook.
function walkApply() {
  const w = S.walk;
  if (!w || !S.session || S.busy) return;
  S.data = applyWalkthrough(S.data, w.answers);
  markDirty();
  const n = S.data.walkthroughNone.length;
  const what = n === 0 ? 'Nothing is set aside.'
    : (n === 1 ? '1 kind is' : n + ' kinds are') + ' set aside, marked "none": you said you do not have them. They are folded away on the checklist, and can be added back at any time.';
  walkDone((w.auto ? READY + ' ' : '') + what, 'next-card-h');
}

// "Skip, show me everything": nothing is set aside.
function walkSkip() {
  const w = S.walk;
  if (!w || !S.session || S.busy) return;
  S.data = skipWalkthrough(S.data);
  markDirty();
  walkDone(READY, null);
}

// Opened from the menu and left: nothing changes.
function walkCancel() {
  if (!S.walk || !S.session || S.busy) return;
  walkDone(null, 'go-walk');
}

// ---------------------------------------------------------------------------
// Locking: by hand, after 5 minutes untouched, and when the page is hidden.
function startIdle() {
  clearTimeout(S.idleTimer);
  S.idleTimer = setTimeout(() => lock('idle'), IDLE_SECONDS * 1000);
}

// With nothing unlocked, idle time still empties any password or recovery-key box on
// screen (unlock, first run), so nothing typed is left for the next person to see.
const SECRET_FIELDS = ['pw1', 'pw2', 'unlock-pw', 'unlock-key', 'new-pw1', 'new-pw2', 'inner-pw', 'inner-key'];
function clearSecretFields() {
  for (const id of SECRET_FIELDS) {
    const el = document.getElementById(id);
    if (el && el.value) { el.value = ''; el.dispatchEvent(new Event('input')); }
  }
}
function startFormIdle() {
  clearTimeout(S.formIdleTimer);
  S.formIdleTimer = setTimeout(clearSecretFields, IDLE_SECONDS * 1000);
}

function onActivity() { if (S.session) startIdle(); else startFormIdle(); }

async function lock(reason) {
  // While the page waits on something, the lock is held back and runs once the wait is over
  // (held()). So no unlock form is ever shown while a save, a seal or an unlock is in flight.
  // The screen is covered at once (step 6d): nothing of the notebook stays readable while the lock waits.
  if (S.busy) { S.lockAsked = S.lockAsked || reason; if (S.session) cover(); return; }
  if (!S.session) return;
  const session = S.session;
  const wasDirty = S.dirty, data = S.data, files0 = S.files, rk = S.rkPending;
  const where = { page: S.page, part: S.part }; // put back, with the rest, if the changes cannot be locked away
  const dirty = S.dirty || !!S.rkPending;
  // A message about a password change still on screen is said again on the lock screen and after
  // unlocking. A change not yet saved is dropped: the notebook keeps its old password and old
  // recovery key. (A change cannot be in the middle of its save here: that is a held wait.)
  let note = null;
  if (S.notice && S.notice === S.changeNotice) note = { before: S.notice === CHANGE_DONE ? CHANGE_DONE_LOCKED : null, after: S.notice };
  if (S.change) {
    const c = S.change;
    S.change = null;
    if (c.stage === 'key') note = { before: null, after: changeVoid('The page locked before the new password was saved.') };
    else if (c.stage === 'confirm') note = { before: CHANGE_UNSURE, after: CHANGE_UNSURE };
  }
  if (note) S.changeNote = note;
  S.changeNotice = null;
  S.pendingFailed = false;
  let input = null;
  if (dirty) {
    // A recovery key not yet confirmed as printed is carried inside the locked copy
    // (never into a saved file), so it can be shown again after unlocking. In a version 2 notebook
    // it goes in the inner part (a new notebook's inner lock is open), never in the outer part.
    // The locked copy is a whole file text: with the inner lock open both parts are sealed afresh;
    // with it closed the stored inner part is carried over as it is.
    try {
      input = currentPayload(session, S.rkPending);
    } catch (ex) {
      S.notice = 'The page could not lock your unsaved changes away, so it stayed unlocked. Press Save, then Lock.';
      startIdle();
      renderMain('save');
      return;
    }
  }
  // Clear the screen and the unlocked state at once, before anything else (a paper copy's sheet first).
  clearSheet();
  APP.replaceChildren();
  for (const u of S.urls) URL.revokeObjectURL(u);
  S.urls = [];
  S.paper = null;
  S.session = null; S.data = null; S.files = null; S.dirty = false; S.editing = null; S.draft = null; S.confirmDelete = null; S.notice = null; S.rkPending = null; S.query = '';
  S.lockedHas = null;
  S.page = 'part'; S.part = ALL_PARTS[0].key; S.menuOpen = false; S.lastQuery = null; S.said = null; S.preset = null; S.attachTo = null;
  // A walkthrough on screen is dropped: its unfinished answers were never in S.data, so the locked
  // copy holds the notebook exactly as it was before the walkthrough opened (step 6c).
  S.walk = null; S.openAside = new Set();
  say('');
  clearTimeout(S.idleTimer);
  const msg = reason === 'idle' ? 'Locked because nothing was touched for 5 minutes.'
    : reason === 'hidden' ? 'Locked because the page was hidden or another window was brought to the front.'
      : 'Locked.';
  if (dirty) {
    // Until the seal is done the unsaved changes exist nowhere else: it is a held wait, so
    // beforeunload warns.
    try {
      S.pendingText = await held(() => sealWith(session, input));
    } catch (ex) {
      // Could not seal: put the unlocked state back rather than lose the changes.
      S.session = session; S.data = data; S.files = files0; S.dirty = wasDirty;
      S.lockedHas = session.header.version === 2 && !session.innerKey ? new Set(session.has) : null;
      S.page = where.page; S.part = where.part;
      S.changeNote = null;
      S.notice = 'The page could not lock your unsaved changes away, so it stayed unlocked. Press Save, then Lock.';
      startIdle();
      if (rk) renderRecoveryKey(rk); else renderMain('save');
      return;
    }
  }
  // Every key of the notebook is let go here: the data key, the inner data key (version 2: the inner
  // lock closes with the notebook) and the version 1 unlock key.
  session.dataKey = null; session.unlockKek = null; session.innerKey = null;
  if (S.vaultText === null && S.pendingText === null) { renderStart(); return; }
  renderUnlock(msg);
  say(msg);
}

for (const ev of ['keydown', 'pointerdown', 'pointermove', 'wheel', 'touchstart', 'input']) {
  document.addEventListener(ev, onActivity, { passive: true, capture: true });
}
// "Show what I typed" goes back to hidden when the page is hidden while nothing is unlocked (step 6d).
// What was typed stays in the boxes (a person may switch windows to read a note); idle time still
// empties them (startFormIdle).
function remaskTyped() {
  const box = document.getElementById('show-pw');
  if (!box || !box.checked) return;
  box.checked = false;
  for (const id of ['pw1', 'pw2']) { const el = document.getElementById(id); if (el) el.type = 'password'; }
}
// Printing (step 6d): some browsers hide the page while the print box is open. Between beforeprint
// and afterprint, and for at most 2 minutes after beforeprint (in case afterprint never comes), a
// hidden page does not lock. When the printing ends, or the 2 minutes run out, a page that is still
// hidden locks at once (a timer, not a later event: a page that stays hidden sends no more events).
// The idle lock and the Lock button are unaffected.
const PRINT_GRACE_MS = Math.max(1, Math.min(120, parseInt(HASH.get('printgrace') || '120', 10) || 120)) * 1000;
let printing = false, printTimer = null;
function printEnded() {
  clearSheet(true);
  printing = false;
  clearTimeout(printTimer); printTimer = null;
  if (document.visibilityState === 'hidden') lock('hidden');
}
window.addEventListener('beforeprint', () => {
  printing = true;
  clearTimeout(printTimer);
  printTimer = setTimeout(printEnded, PRINT_GRACE_MS);
});
window.addEventListener('afterprint', printEnded);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'hidden') return;
  if (!S.session) remaskTyped();
  if (!printing) lock('hidden');
});
window.addEventListener('pagehide', () => { clearSheet(); if (!S.session) remaskTyped(); lock('hidden'); });
window.addEventListener('beforeunload', (e) => {
  // busy: any save, seal, unlock or file read in flight (one flag for all of them).
  if (S.dirty || S.pendingText || S.busy || S.change) { e.preventDefault(); e.returnValue = ''; }
});

// ---------------------------------------------------------------------------
// Start-up.
(function start() {
  const embedded = embeddedVaultText();
  if (embedded) {
    S.vaultText = embedded;
    renderUnlock();
  } else {
    renderStart();
  }
})();
