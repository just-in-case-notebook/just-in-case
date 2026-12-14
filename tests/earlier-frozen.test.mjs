// The frozen earlier builds (tests/fixtures/earlier/) are the bytes git holds. In the home
// repository every one is compared with `git show`; in the public copy (no history) the
// comparison is skipped, and the tests read the frozen files as they are.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { FROZEN, ROOT, frozen, frozenFile, V1_COMMIT, EARLIER, LATER } from './lib/earlier.mjs';

function gitHas(commit) {
  try { execFileSync('git', ['cat-file', '-e', commit + '^{commit}'], { cwd: ROOT, stdio: 'ignore' }); return true; } catch { return false; }
}
const home = FROZEN.every((f) => gitHas(f.commit));
const SKIP = home ? false : 'these commits are not in this repository (the public copy has no history): the fixtures are used as they are';

test('the list covers every earlier build the tests name', () => {
  const commits = new Set(FROZEN.map((f) => f.commit));
  for (const b of [...EARLIER, ...LATER]) assert.ok(commits.has(b.commit), b.commit);
  assert.ok(commits.has(V1_COMMIT));
  assert.equal(new Set(FROZEN.map((f) => f.commit + ':' + f.path)).size, FROZEN.length, 'no pair twice');
});

test('every listed fixture exists and frozen() reads it', () => {
  for (const { commit, path } of FROZEN) assert.deepEqual(frozen(commit, path), readFileSync(frozenFile(commit, path)));
});

test('a missing fixture names the file and says how to make it', () => {
  assert.throws(() => frozen('0000000', 'src/nothing.js'), (e) => /0000000/.test(e.message) && /nothing\.js/.test(e.message) && /node tools\/freeze-earlier\.mjs/.test(e.message));
});

test('every fixture is byte for byte `git show <commit>:<path>`', { skip: SKIP }, () => {
  let compared = 0;
  for (const { commit, path } of FROZEN) {
    const fromGit = execFileSync('git', ['show', commit + ':' + path], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 });
    assert.ok(fromGit.equals(frozen(commit, path)), commit + ':' + path + ' differs from git; run node tools/freeze-earlier.mjs');
    compared++;
  }
  assert.equal(compared, FROZEN.length);
});

test('in the home repository the comparison runs, it is not skipped', () => {
  const inGit = (() => { try { return execFileSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() === 'true'; } catch { return false; } })();
  if (inGit && gitHas(V1_COMMIT)) assert.equal(home, true, 'git has the commits, so the comparison must run');
  else assert.equal(SKIP === false, false, 'no history here: the comparison is skipped with a reason');
});
