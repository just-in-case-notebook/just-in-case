// Version 2 notebooks for the tests (step 6e), made by this build's own src/core.js and
// src/notebook.js exactly as the page makes them. TEST_N = 32768 is scrypt's lowest N a file may
// have, to keep the tests quick; the real N (131072) is exercised by the tests that call
// createVault without it ("round trip ... real scrypt parameters" in tests/core.test.mjs, the
// password-change tests, and every notebook made in tests/browser.test.mjs, where the page uses
// its own default). All passwords and contents are made up.
import { createVault, sealVault2 } from '../../src/core.js';
import { splitSealed, normalizeData } from '../../src/notebook.js';

export const TEST_N = 32768;
export const V2FAST = { N: TEST_N };

// Seals a notebook (data as the page holds it, files a Map of entry id -> bytes) with the inner lock
// open: both parts sealed, the sealed values in the inner part.
export function sealOpen(session, data, files = new Map()) {
  const { data: outer, inner } = splitSealed(normalizeData(data), files);
  return sealVault2(session, outer, inner);
}

// A new version 2 notebook holding data: { session, recoveryKey, text }.
export async function newV2(password, data, files = new Map(), opts = V2FAST) {
  const { session, recoveryKey } = await createVault(password, opts);
  const text = await sealOpen(session, data, files);
  return { session, recoveryKey, text };
}
