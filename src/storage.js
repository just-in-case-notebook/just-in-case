// Where the locked notebook lives: inside "Open Just In Case.html" itself (layout A, the
// project's pick of 2026-12-12); saving rewrites the whole file. It saves by one of two routes:
//   direct:   the File System Access API (Chrome, Edge): the person picks the file once per
//             session, then Save writes straight back to it.
//   download: everything else: the browser puts a new copy in Downloads, and the person
//             copies it onto the flash drive in place of the old one.
// The store interface: { direct, route, fileName, describe(), fileContents(text),
//   save(text, vaultId, keep) -> {route, name}, backup(text, date) -> name }.
//   keep (step 6b): the locked contents of the older file a notebook was brought in from, or
//   null. A direct save never writes over a file holding exactly those contents.
// Reading a page file's text (its own Save target, or an older copy picked on the start screen,
// step 6b): readPageText, with the same strict rules for both.

import { assemblePage, VAULT_ELEMENT_ID } from './page.js';
import { readVault } from './core.js';

export const STORE_MESSAGES = {
  notours: 'That file is not "Open Just In Case.html". Nothing was saved. Press Save again and choose Open Just In Case.html on the flash drive.',
  different: 'That file holds a different notebook (perhaps another person\'s). Nothing was saved. Press Save again and choose this notebook\'s own file.',
  denied: 'The browser was not allowed to change that file. Nothing was saved.',
  older: 'That is the older copy your notebook was brought in from, so it was left as it is. Nothing was saved. Press Save again and save the new copy under another name or in another folder. Check that the new copy opens; only then replace or delete the older one.'
};

export class StoreError extends Error {
  constructor(code) { super(STORE_MESSAGES[code]); this.name = 'StoreError'; this.code = code; }
}

export function canSaveDirect() {
  return !!window.isSecureContext && typeof window.showSaveFilePicker === 'function';
}

export function downloadFile(content, name, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.hidden = true;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 120000);
}

// The page's own parts, read once at start-up: exact text of the CSP, style and script.
export function readPageParts() {
  return {
    csp: document.querySelector('meta[http-equiv="Content-Security-Policy"]').getAttribute('content'),
    css: document.getElementById('jic-style').textContent,
    js: document.getElementById('jic-app').textContent
  };
}

export function embeddedVaultText() {
  const el = document.getElementById(VAULT_ELEMENT_ID);
  // Read exactly as stored, no trim: a notebook with anything around it is "damaged".
  const t = el ? el.textContent : 'null';
  return t === 'null' ? null : t;
}

// The largest page file that is read at all. A page that this tool saved is one JavaScript
// string, so it can never be longer than the longest string a browser holds (2^29 - 24
// characters in Chrome and Edge, less in some others); the file is refused by its size, before
// anything of it is read.
export const MAX_PAGE_BYTES = 536870912;

// How every build so far writes the locked notebook into the page (src/page.js, assemblePage):
// the block, the notebook (or null), then straight away the end of the block and the page's script.
const BLOCK_OPEN = '<script type="application/json" id="' + VAULT_ELEMENT_ID + '">';
const BLOCK_CLOSE = '</' + 'script>\n<script id="jic-app">';

// Reads the locked notebook out of the text of a Just In Case page file, by plain string rules
// only: the text is never parsed as HTML, put into the page or run. Returns
//   { kind: 'notours' }   no notebook block: not a Just In Case page file
//   { kind: 'damaged' }   a block, but not exactly as a save writes it (two blocks, no end, or
//                         anything but the page's own script straight after it)
//   { kind: 'blank' }     an empty page (the block holds null)
//   { kind: 'vault', vault }  the locked contents, exactly as stored (no trim; readVault checks them)
export function readPageText(text) {
  if (typeof text !== 'string') return { kind: 'notours' };
  const i = text.indexOf(BLOCK_OPEN);
  if (i < 0) return { kind: 'notours' };
  if (text.indexOf(BLOCK_OPEN, i + 1) >= 0) return { kind: 'damaged' };
  const start = i + BLOCK_OPEN.length;
  const end = text.indexOf('<', start);
  if (end < 0 || !text.startsWith(BLOCK_CLOSE, end)) return { kind: 'damaged' };
  const v = text.slice(start, end);
  return v === 'null' ? { kind: 'blank' } : { kind: 'vault', vault: v };
}

// Extracts the locked notebook from the text of an "Open Just In Case.html" file.
// Returns undefined if the text is not such a file (or its block is damaged), null if it holds no notebook.
export function vaultFromPageText(text) {
  const r = readPageText(text);
  return r.kind === 'vault' ? r.vault : r.kind === 'blank' ? null : undefined;
}

function vaultIdOf(vaultText) {
  try { return readVault(vaultText).header.vaultId; } catch (e) { return undefined; }
}

// Refuses to overwrite a file that is not ours or holds a different notebook, and (keep) the
// older file a notebook was brought in from. It goes by what is in the file, never by its name:
// a new empty file and a blank page (such as "Just In Case (blank copy).html") are both accepted.
function checkTarget(existing, vaultId, keep) {
  if (existing.length === 0) return null;
  const v = vaultFromPageText(existing);
  if (v === undefined) return 'notours';
  if (v === null) return null;
  if (keep && v === keep) return 'older';
  const id = vaultIdOf(v);
  if (id === undefined) return 'notours';
  return id === vaultId ? null : 'different';
}

export const PAGE_FILE_NAME = 'Open Just In Case.html';

export function createStore(opts) {
  const direct = !opts.forceDownload && canSaveDirect();
  const fileName = PAGE_FILE_NAME;
  const mime = 'text/html';
  const types = [{ description: 'Just In Case', accept: { 'text/html': ['.html'] } }];
  let handle = null;
  return {
    direct,
    fileName,
    route: direct ? 'direct' : 'download',
    describe() {
      if (direct) {
        return 'Saving: this browser saves straight back to ' + fileName + ' on the flash drive. ' +
          (handle ? 'It will save to the file "' + handle.name + '".' : 'The first time you press Save, choose ' + fileName + ' on the flash drive.');
      }
      return 'Saving: this browser cannot change files on the flash drive by itself. Save puts a new copy of ' +
        fileName + ' in your Downloads folder. You then copy it onto the flash drive in place of the old one.';
    },
    fileContents(vaultText) { return assemblePage(opts.parts, vaultText); },
    async save(vaultText, vaultId, keep) {
      const contents = this.fileContents(vaultText);
      if (!direct) {
        downloadFile(contents, fileName, mime);
        return { route: 'download', name: fileName };
      }
      if (!handle) {
        try {
          handle = await window.showSaveFilePicker({ suggestedName: fileName, types, id: 'just-in-case' });
        } catch (e) {
          if (e && e.name === 'AbortError') return { route: 'cancelled' };
          throw e;
        }
      }
      if (typeof handle.requestPermission === 'function') {
        const p = await handle.requestPermission({ mode: 'readwrite' });
        if (p !== 'granted') { handle = null; throw new StoreError('denied'); }
      }
      // The chosen file is checked by its size before any of it is read (step 6d): no page this
      // tool wrote can be larger than MAX_PAGE_BYTES, so a larger one is not ours.
      const file = await handle.getFile();
      if (file.size > MAX_PAGE_BYTES) { handle = null; throw new StoreError('notours'); }
      const existing = await file.text();
      const problem = checkTarget(existing, vaultId, keep || null);
      if (problem) { handle = null; throw new StoreError(problem); }
      const w = await handle.createWritable();
      await w.write(contents);
      await w.close();
      return { route: 'direct', name: handle.name };
    },
    backup(vaultText, dateStr) {
      const name = 'Open Just In Case (backup ' + dateStr + ').html';
      downloadFile(this.fileContents(vaultText), name, mime);
      return name;
    }
  };
}
