// Writes the earlier builds the tests read (the list is FROZEN in tests/lib/earlier.mjs) to
// tests/fixtures/earlier/<commit>/<path>: the exact bytes of `git show <commit>:<path>`.
// The public copy has no git history, so its tests read these files instead of git.
//   node tools/freeze-earlier.mjs
// Run it in the home repository only (it needs the commits). No npm dependencies.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { FROZEN, ROOT, frozenFile } from '../tests/lib/earlier.mjs';

let total = 0;
for (const { commit, path } of FROZEN) {
  const bytes = execFileSync('git', ['show', commit + ':' + path], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 });
  const f = frozenFile(commit, path);
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, bytes);
  total += bytes.length;
  console.log(commit + ':' + path + ' ' + bytes.length + ' bytes');
}
console.log(FROZEN.length + ' files, ' + total + ' bytes');
