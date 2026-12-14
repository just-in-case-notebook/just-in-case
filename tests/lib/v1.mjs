// Version 1 notebooks for the tests (step 6e). From file format version 2 on, this build never
// makes a version 1 notebook: it only opens and saves them. Tests that need a version 1 file make it
// with src/core.js of the build before version 2 (172430b, the step 6d audit fixes), the last build
// that made them, exactly as that build did; this build then opens it and seals it again (as the page
// does on Save). All passwords and contents are made up.
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { frozen, V1_COMMIT } from './earlier.mjs';

export { V1_COMMIT };
const dir = mkdtempSync(join(tmpdir(), 'jic-v1core-'));
writeFileSync(join(dir, 'core.mjs'), frozen(V1_COMMIT, 'src/core.js'));
export const v1core = await import(pathToFileURL(join(dir, 'core.mjs')).href);
rmSync(dir, { recursive: true, force: true }); // imported: the module is in memory now

// A version 1 notebook made by the previous build: { session, recoveryKey } as its createVault gave
// them. Its session seals with this build's sealVault (version 1) exactly as with its own.
export function createV1(password, opts) {
  return v1core.createVault(password, opts);
}
