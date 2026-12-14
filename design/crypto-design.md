# Just In Case: how the notebook is locked (file format versions 2 and 1)

Code: `src/core.js` (the same file runs in the page and in the tests), the sealed fields in `src/notebook.js`, the
inner lock's screens in `src/app.js`. Every notebook made by this build, and every notebook whose password is changed
in it, is **file format version 2** (step 6e, first section). A **version 1** notebook, made by an earlier build, is
still read and written exactly as before until its password is changed; the second section, kept as it was written
for the builds before step 6e, describes it.

## File format version 2 (step 6e)

Built on branch `feat/step6e-format-v2` from the design of 2026-12-13 (the project's pick "Ask again",
`docs/decisions/2026-12-13-copies-inner-lock-friendly-compatible.md`). Every new notebook, and every notebook whose
password is changed, is version 2. A version 1 notebook opens and saves exactly as before (the rest of this note
below this section) until its next "Change password".

### In plain words

Two things change for a notebook made from now on.

1. **Guessing the password from a copy costs far more.** A copy of the file on a computer or in cloud storage must
   be treated as in a stranger's hands, with all the time in the world. The only thing between them and the
   contents is how many passwords they can try. Version 1 makes each try slow. Version 2 also makes each try need
   128 MB of memory (the scrypt method, a public standard, RFC 7914), which is what makes guessing on graphics
   cards and purpose-built machines expensive. A weak password can still be guessed; a long made-up one cannot.
2. **An inner lock for the sensitive entries.** Opening the notebook shows names, phones, addresses, which bank,
   and where papers are kept. Passwords, second sign-in steps, account and policy numbers, "keys or access", the
   Social Security number and the attached copies of documents stay locked until the same password, or the same
   recovery key, is typed again. There is nothing extra to remember. Against a stolen copy both parts are exactly
   as strong as the one password; the inner lock protects against someone at the open screen, and means looking
   up a phone number never puts a password on the screen or in the computer's memory.

A version 1 notebook opens and saves exactly as before. It becomes version 2 at its next "Change password", which
already makes new keys and prints a new recovery key.

### What is sealed (the inner part)

A field is sealed when its definition in `src/notebook.js` says `sealed: true`; the attached copies' bytes are sealed
by `files: { sealed: true }` on Documents. These flags are the only list: the split, the merge, the checks, the
screens, search and print all read them (`sealedFields`, `filesSealed`, `eachSealedSlot`). Test: "step 6e requirement
4: the sealed fields are exactly the design's table …" (`tests/format-v2.test.mjs`).

| Part | Field |
|---|---|
| About me | Social Security number |
| Money | Account |
| Debts and regular bills | Account |
| Insurance | Policy number |
| Home and property | Keys or access |
| Utilities and services | Account number |
| Online accounts and devices | Password, Second sign-in step |
| Documents | the attached copy itself (its bytes); its name, where the original is kept, its kind, size, type and date are not sealed |

Everything else is the outer part, Notes included. In a version 2 notebook every Notes box says: "Notes are not behind
the inner lock; put numbers and passwords in their own boxes."

### The file

Canonical JSON as in version 1 (sorted keys, no spaces, strict base64, exact key sets, the text must equal its own
canonical form). A made-up example, shown on several lines (stored on one):

```
{"content":{"ct":"<base64>","nonce":"<base64, 12 bytes>"},
 "format":"just-in-case-vault",
 "kdf":{"password":{"N":131072,"name":"scrypt","p":1,"r":8,"salt":"<base64, 16 bytes>"},
        "recovery":{"name":"HKDF-SHA-256","salt":"<base64, 16 bytes>"}},
 "sealed":{"ct":"<base64>","nonce":"<base64, 12 bytes>"},
 "vaultId":"<base64, 16 bytes>",
 "version":2,
 "wraps":{"inner":{"password":{"ct":"<base64, 48 bytes>","nonce":"<base64, 12 bytes>"},
                   "recovery":{"ct":"<base64, 48 bytes>","nonce":"<base64, 12 bytes>"}},
          "outer":{"password":{"ct":"<base64, 48 bytes>","nonce":"<base64, 12 bytes>"},
                   "recovery":{"ct":"<base64, 48 bytes>","nonce":"<base64, 12 bytes>"}}}}
```

`content` is the outer part, `sealed` the inner part. "The header" is the file without `content` and `sealed`. It
sits in the page exactly as a version 1 notebook does (`<script type="application/json" id="jic-vault">`), and
`readPageText` reads it the same way.

### Keys

| Part | Choice |
|---|---|
| Data keys | Two: the outer data key and the inner data key, each a 256-bit AES-GCM key from `crypto.subtle.generateKey`; both new at every password change |
| Wrapping | Each data key wrapped twice (password, recovery): four wraps. `subtle.wrapKey('raw', …, AES-GCM)`, a random 96-bit nonce per wrap |
| Password master key | `scrypt(UTF-8 of the NFC password, salt, N, r, p, 32 bytes)`, imported at once as a non-extractable HKDF key; the 32 bytes are zeroed |
| Password KEK | `HKDF-SHA-256(master, salt = the same scrypt salt, info = "just-in-case v2 password " + tier)`, tier `outer` or `inner`: a non-extractable AES-256-GCM key, usages `wrapKey`/`unwrapKey` |
| Recovery KEK | `HKDF-SHA-256(the 26 data characters, salt = kdf.recovery.salt, info = "just-in-case v2 recovery " + tier)`, as above. The recovery key's form is unchanged |
| scrypt | N = 131072, r = 8, p = 1 for new notebooks (128 MB); a password change never lowers N (`rekeyVault`) |

At **creation and at a password change** (`newKeys` in `src/core.js`) one scrypt run makes the master key, from which
both password KEKs are made; the recovery base makes both recovery KEKs; each data key is wrapped twice; then a
non-extractable copy of each is unwrapped for the session and the extractable ones are dropped. The new session holds
both data keys: **a new notebook starts with its inner lock open.**

At an **unlock** (`openVault`) only the KEK asked for is made: the outer KEK of the slot used. The master key object
lives inside one call (`oneKekV2`) and is gone when it returns; the KEK is not kept either.

**scrypt** is written in plain JavaScript in `src/core.js` (`scrypt`, exported so the tests check it directly;
WebCrypto has none). The two PBKDF2-HMAC-SHA-256 steps go through WebCrypto with one iteration; ROMix, BlockMix and
Salsa20/8 are plain 32-bit arithmetic on typed arrays. It gives way to the page every 4096 BlockMix calls
(`SCRYPT_YIELD_BLOCKS`; an `await` on a zero timer), 64 times in a run at N = 131072, so the screen does not freeze
and the "busy" state stays honest; the output does not depend on it (test). Its working arrays are zeroed when it
ends, whether it worked or not. The one large array (128 MB at N = 131072) is made first; if the browser cannot give
it, the page says "This computer does not have enough free memory to open the notebook (it needs about 130 MB).
Close other programs or browser tabs and try again." and nothing is changed (`VaultError('memory')`).

Measured on this server: Node 20: a new notebook made and sealed at the real parameters 0.75 to 1.0 s, and an outer unlock
plus an inner unlock 0.76 to 0.93 s. In headless Chromium on the same server
(`tests/browser.test.mjs`, "step 6e: scrypt (N = 131072) in this Chromium …"): an unlock 0.95 s, during which the page
had 70 turns for other work, and opening the inner lock 0.95 s; with a 20 MB attached copy, 1.1 s and 1.3 s. An older laptop will be several times slower;
the page says "This takes a few seconds."

**Reading a file**: `kdf.password` must be exactly `{name, N, r, p, salt}` with `name` `scrypt`, `N` an integer
power of two from 32768 to 262144, `r` exactly 8 and `p` exactly 1; anything else is "damaged" in `readVault`, before
any key work and before any memory is taken (test: "a hostile file with scrypt N, r or p out of range is refused as
"damaged" before any memory is taken", which counts the large arrays made). So a hostile file can ask for at most
256 MB. `createVault` refuses to make a file outside the same limits.

### What is authenticated

- **Each wrap**, additional data: `canon({format, version, vaultId, tier, slot, kdf: kdf[slot]})`. A wrap cannot be
  moved to the other tier, the other slot, another notebook or other parameters.
- **The outer part**, additional data: `"outer\n" + canon(header)`. **The inner part**: `"inner\n" + canon(header)`.
  The header holds all four wraps and the scrypt parameters, so any change to them stops the outer part opening.
- **The two parts belong together.** The outer part's JSON carries `sealedTag`: the SHA-256 of the UTF-8 of
  `sealed.nonce + "." + sealed.ct` (the stored strings), in base64. It is checked **when the outer part is opened**
  (so a changed, swapped or older `sealed` block makes the whole file "damaged" at once) and again **when the inner
  part is opened**. The inner part of an older copy cannot be put under a newer outer part.
- Not authenticated, as in version 1: the page around the notebook. No rollback detection: a whole older genuine
  file opens as it was.

Tests: "every single-character change of a version 2 file is refused … or fails to unlock" (every character changed
two ways and tried with the recovery key; the password's own parameters, and a sample of the rest, also with the
password), "swapping the outer and inner wraps, or the password and recovery wraps, fails …", "the sealed block of an
older save under a newer outer part is "damaged" …".

### The two parts

- **Outer part**: the version 1 layout (4-byte big-endian length, then UTF-8 JSON) holding exactly
  `{v: 2, data, sealedTag, has}` and nothing after it (no file bytes). `data` is the notebook with every sealed
  field's value emptied (`""`). `has` lists the sealed places that hold a value, in the notebook's order, so the open
  notebook can say "a password is written here" without holding it.
- **Places**: `"about/<field>"` (`"about/ssn"`), `"<part>/<entry id>/<field>"` (`"online/<id>/password"`), and
  `"attachments/<entry id>/file"` for an attached copy. They come from the file and are only ever Map keys, Set
  members and string comparisons; an id such as `__proto__` or one holding `/` is a place like any other (test).
- **Inner part**: the same layout holding exactly `{v: 2, fields: [[place, value], ...], files: [{id, length}]}`
  followed by the files' bytes, as version 1's one payload.
- **The two must agree**, or the file is "damaged": when the outer part is opened, every sealed field of `data` must
  be empty and every place in `has` must be a slot the notebook has, each once (`outerAgrees`); when the inner part is
  opened, it must hold exactly the places `has` lists, each value not empty, each file once (`mergeSealed`). Two
  entries of one part with the same id cannot be sealed apart; no build makes such a notebook, and `splitSealed`
  refuses rather than mix them up.
- **A save with the inner lock open** seals both parts afresh (`sealVault2(session, data, inner)`). **A save with it
  closed** writes the stored `sealed` block back byte for byte, with the stored `has`, and seals a new outer part
  (`sealVault2(session, data, null)`); the inner wraps are in the header, which no save changes. While the lock is
  closed nothing sealed can be written (the page offers no box for it), and the page refuses to save rather than drop
  a sealed value if one ever were (`currentPayload`). Tests: "a save with the inner lock closed writes the stored
  sealed block and the inner wraps back byte for byte …", "… saved ten times, still opens its inner part with every
  value".
- **The stored inner part is kept current** (review of step 6e). A seal with the inner lock open sets the session's
  `sealed`, `sealedTag` and `has` to what it wrote, so the part a closed save writes back is always the newest one
  sealed. No session goes from open to closed today (the inner lock closes only with the notebook's lock, which
  drops the session; the next unlock reads the page's newest text), so this is a second guard. In the same way the
  save that finishes a password change refuses to run unless every sealed value is in the page (`finishChange`):
  the new keys always seal both parts, and an inner lock still closed would seal an empty inner part. Tests: "a seal
  with the inner lock open keeps the session's stored inner part current …" and, in the browser, "a sealed value
  changed and saved is the one a later save with the inner lock closed keeps …".

### The session

`{ header, dataKey, innerKey, sealed, sealedTag, has, unlockSlot }`. `dataKey` is the outer data key; `innerKey` is
the inner data key or `null`; `sealed`, `sealedTag` and `has` are the stored inner part (ciphertext), the outer part's
tag and its list, kept for saves with the inner lock closed. Opening with the password or the recovery key gives the
outer data key only: **after an outer unlock the page holds no key or key material from which the inner part could be
opened** (no master key, no KEK, no inner key, no secret; the comment at `oneKekV2` and `openOuterV2` says so; test:
"the session after an outer unlock has no inner key and nothing from which the inner part could be opened; openInner
needs the secret again", which also tries the outer data key on the inner wrap and on the inner part).

`openInner(session, secret)` runs the key step again for the inner tier, unwraps the inner data key, checks the tag,
opens the inner part and returns `{ innerKey, fields, files }` **without changing the session**: the page merges the
values into the open notebook and only then sets `session.innerKey` (all or nothing, `openInnerWith` in
`src/app.js`). Its errors: a wrong password or recovery key, "That did not open the sensitive entries. Please check
what you typed and try again." (`inner`); a typing mistake in the key, the usual `typo`; an inner part that does not
open with the right key, or does not agree with the outer part, "damaged".

(The design named it `openInner(session, fileText, secret)`. The built one reads the stored inner part from the
session instead of a file text: after unlocking a locked unsaved copy, or after a Save, the file text the page last
opened can hold a different inner part than the outer part on screen names, and the session's is always the right
one.)

- A new notebook starts with the inner lock open (its keys were just made).
- The inner lock closes when the notebook locks: by hand, after 5 minutes untouched, when the page is hidden. There is
  no separate "close" button; Lock is the button. `lock()` drops `dataKey`, `innerKey` and (version 1) `unlockKek`.
- **The locked unsaved copy** kept in memory at a lock is a whole version 2 file text: with the inner lock open both
  parts are sealed afresh; with it closed the stored inner part is carried over. A new notebook's recovery key not yet
  confirmed as printed goes into the copy's **inner** part, as the place `_rk` (`RK_PLACE`; never in a saved file, and
  "damaged" in one), never into the outer part. Unlocking such a copy opens both parts at once with the secret just
  typed, so the key page can come back; every other unlock opens the outer part only.
- **"Change password" needs the inner lock open**, because both data keys are made new and both parts are sealed
  again; with it closed, the button first opens the "type your password again" form. Its words then say why.
- A version 1 session has no inner lock; everything is open, as before. Its "Change password" makes a version 2
  header; the save that finishes the change splits the notebook.

### What the person sees

- **A line near the top** says which state it is in: "Sensitive entries are locked: passwords, account numbers, the
  Social Security number and attached copies." with the button, or "Sensitive entries are open until you lock the
  notebook." A version 1 notebook shows instead: 'This notebook has the earlier lock and works as before. "Change
  password" gives it the stronger lock, and an inner lock for sensitive entries.' The change-password screen of a
  version 1 notebook says what the change gives it.
- With the inner lock closed, **each sealed field with a value shows "Locked" and one button, "Show sensitive
  entries"** (its name for a screen reader adds what it is for: "Show sensitive entries: the password for Example
  Mail"). A sealed field with no value says **"Not written"**. An attached copy says "Copy attached: 2.0 MB, added …
  (locked)" with the same button.
- The button opens **one small form in place**, under it: "Type your password again" (a password box), with "Use the
  recovery key instead" (which turns it into "Type your recovery key"), "Show sensitive entries" and Cancel. Enter in
  the box presses "Show sensitive entries". It is a group of controls named by its label, not a `<form>`, because it
  can open inside a change form. The box is emptied as soon as it is read; a wrong secret is shown as an alert tied to
  the box, which keeps the focus; Cancel puts the focus back on the button. When the sealed values are in, the screen
  is drawn again and **the focus goes back to where the person was**: the line of the field they opened (now showing
  its value, or its masked password with Show), the same button's place (Delete, Attach a copy, Attach a document,
  the copy's "Save a copy"), the field's box in a change form, "Print now" on the print screen, the first box of the
  change-password screen. "Sensitive entries are open until you lock the notebook." is read out.
- The same button is offered **wherever the inner lock is needed**: writing in a sealed field (the change form shows
  the field as "Locked" or "Not written" with the button instead of a box; what was typed in the other boxes is kept
  when the values come in), attaching a document or a copy, opening a copy, deleting an entry that holds a sealed
  value, printing the sealed values, changing the password. Where the reason is not plain the form says it in one
  sentence ("This entry holds sensitive entries, so they must be shown before it can be deleted.").
- **Search** looks only in what is open: with the inner lock closed it says "Sensitive entries are locked, so they
  were not searched." Passwords and the Social Security number are never searched, as before.
- **"Print a paper copy"** (step 6f, `docs/paper-copy-and-keeping-safe.md`) leaves passwords and numbers out by
  default: each sealed value that is held prints as "In the locked notebook" (an attached copy: "Attached copy: In the
  locked notebook"), read from the outer part's `has` while the inner lock is closed, so nothing is unlocked to print
  it. "With everything" needs the inner lock open and a tick box. Attached copies are never printed.
- The checklist counts About me as filled in when its only value is a sealed one that is locked.

### What is not in the page while the inner lock is closed

No sealed value is in `S.data` (the fields are empty), `S.files` (no sealed copy), the DOM, the accessibility tree,
the search results, the print sheet, the window title, the live region, or the outer part of the locked unsaved copy.
Tests: "step 6e design 4 …" in `tests/format-v2.test.mjs` (the notebook data and the outer part) and in
`tests/browser.test.mjs` (the page: its text and markup, the accessibility tree, the search, the print sheet, the
title, the live region and the locked copy's outer part, opened with its outer key).

### Version 1, and the page before version 2

A version 1 notebook opens, shows everything, saves as version 1 with the same header and contents as the build
before (test: "version 1 notebooks made by each earlier build … open, are saved as version 1 byte-compatible, and
after a password change are version 2 with every value in place"), and has no inner lock. The page of the build
before version 2 (172430b) opening a version 2 notebook says "This notebook was made by a newer version of Just In
Case. Open it with the "Open Just In Case" file that came with it." (its own `readVault`: `version` above 1); bringing
one in there says the same in its own words.

### Limits of version 2

- **The inner lock is a second step, not a second secret.** Whoever knows the password (or holds the recovery key)
  opens both parts. Against a stolen copy both parts are exactly as strong as the password.
- **What the open notebook shows without the inner lock**: everything but the sealed values, including which entries
  hold a sealed value (`has`), the size, type and date of each attached copy, and Notes. Notes are not sealed, and
  the forms say so.
- **What anyone can see without a secret** (as version 1, plus): scrypt's N, and the size of each part, so roughly
  how much is sealed (attached copies are in the inner part).
- **Memory**: the inner lock keeps the sealed values out of the page until it is opened; once opened they are in the
  page's memory until it locks, and the same limits as version 1 apply ("What a browser page cannot promise").
- **scrypt in JavaScript** runs on the page's one thread: it gives way between blocks, so the screen stays drawn and
  the cover works, but a click lands only between blocks (the page is inert while it runs anyway).

## File format version 1 (notebooks made before step 6e)

Everything in this section describes version 1. This build still opens a version 1 notebook with it, shows
everything (it has no inner lock), saves it as version 1 with the same header and contents, and turns it into
version 2 only through "Change password". Where this section says "the file format is unchanged", it means version 1
then. The waits table and the reviewer list below also cover version 2 (marked "step 6e").

Status: trial build, revised 2026-12-12 after the second security review (branch `fix/simplify-password-change`,
the project's pick "Simplify, then fix", `docs/decisions/2026-12-12-password-change-is-one-step-finished-by-saving.md`).
Code: `src/core.js` (the same file runs in the page and in the tests).
**The file format is unchanged by this round: still version 1, with the same header fields.** Round one changed how
keys are made and when (a password change replaces every key), the password rules, the default iteration count and
stricter reading. Round two makes a password change one step finished by saving (below), closes the whitespace hole
in the password rules, and keeps leaving the page guarded while a lock is still sealing unsaved changes.
Step 6d (2026-12-13, the whole-file security audit's fixes) changes no part of the file format either: a notebook
saved by it opens in the build before it, and the reverse. It changes the password rules for new passwords, checks
the locked contents' base64 in `readVault` like every other field, and corrects what this note promised (below).

### In plain words

- When a notebook is made, the page makes a long random **data key**. Everything in the notebook (people, notes,
  attached documents) is locked with that data key.
- The data key itself is then locked twice and both copies are stored in the file: once with a key made from the
  **password**, once with a key made from the **recovery key**. Either one can unlock the data key, and so the notebook.
- Making a key from a password is deliberately slow: about a third of a second here. That **raises the price of each
  guess** for someone who has stolen the flash drive. It does **not** make a short or common password safe: with
  unlimited time and graphics cards, a thief works through the passwords people actually use, and a common one falls
  quickly whatever the slow step costs. That is why the page refuses short and common passwords (below). The recovery
  key is already a long random value, so it does not need the slow step.
- Every save locks the contents afresh with a new random number, and the outside of the locked notebook (version,
  settings and both locked copies of the data key) is sealed together with the contents: change any character of the
  locked notebook (the one line of JSON inside the page, below), or add anything before or after it, and it will not
  open. **Only that locked notebook is checked.** The page around it (its script, its style and its security rule,
  the CSP) is not, and cannot be by any check stored in the same file: whoever can change the page can change the
  check too. A page someone has altered can look the same and keep the password when it is typed (see "A file someone
  has changed" under "What a browser page cannot promise").
- **Changing the password replaces every key**: a new data key, a new password copy, and a **new recovery key**, which
  the page shows and prints exactly as on the first day. Nothing saved after the change opens with the old password or
  the old recovery key. Copies saved *before* the change (backups, the old file on the drive until it is replaced) still
  open with the old password and the old key, so the screen says to replace them with a fresh backup.
- There is no back door. Lose both the password and the recovery key and the contents are gone.

### Exact parameters

| Part | Choice |
|---|---|
| Data key | 256-bit AES key from `crypto.subtle.generateKey({name:'AES-GCM', length:256})`; a new one at every password change |
| Contents | AES-256-GCM, 128-bit tag, **fresh random 96-bit nonce from `crypto.getRandomValues` on every save** |
| Contents additional data | UTF-8 of the canonical JSON of the whole file *except* `content`: `format`, `version`, `vaultId`, `kdf`, `wraps` |
| Password key | PBKDF2-HMAC-SHA-256 through WebCrypto, **2,000,000 iterations for new notebooks**, 128-bit random salt, a new salt at every password change. Output: AES-256-GCM key, non-extractable, usages `wrapKey`/`unwrapKey` |
| Password text | Unicode NFC-normalised first; every rule below applies to that normalised string, the same one the key is made from. Then UTF-8. Not trimmed |
| Password rules | Exactly as below ("The password rules"). Applied only to a **new** password; unlocking never looks at them |
| Recovery key | 26 random Crockford-base32 characters (130 bits) + 2 check characters, shown as 7 groups of 4; a new one at every password change |
| Recovery wrapping key | HKDF-SHA-256, input = the 26 data characters (UTF-8, canonical form), 128-bit random salt (new at every password change), info `just-in-case v1 recovery key`. Output as for the password key |
| Wrapping | `subtle.wrapKey('raw', dataKey, kek, AES-GCM)`, random 96-bit nonce per wrap, additional data = canonical JSON of `{format, version, vaultId, slot, kdf: kdf[slot]}` (slot = `password` or `recovery`) |
| Vault id | 128 random bits, made once and **kept** across password changes: it binds the wraps to this notebook and lets Save refuse to overwrite a different notebook's file |

#### The password rules

The rules are applied by `passwordHint` in `src/core.js`; `createVault` and every password change refuse a password it
refuses (`weakpw`), so the page cannot be talked past them. They apply only to **new** passwords: a notebook made under
older rules still opens with its password (tests open such notebooks: one made by the trial's own code, and, from step
6d, notebooks made by the step-6 build with `Summer2024!!!`, `P@ssw0rd1234!` and `hello hello hello hello`, which the
rules now refuse).

Every rule runs on the NFC string **as typed, spaces included**; "squeezed" below is that string in small letters with
every run of whitespace removed, "letters" is it in small letters with everything but letters (Unicode `\p{L}`) removed,
and "words" are its whitespace-separated pieces in small letters. In this order, the first that applies refuses it:

1. Empty; spaces alone (any whitespace: twelve spaces or twelve tabs); a space at the start or end (nobody can see it
   on a written note; spaces between words are fine).
2. Squeezed, it is the example shown on screen ("correct horse battery staple").
3. Fewer than **12 characters**.
4. Digits alone (with or without spaces).
5. One to three characters repeated, spaces included (`aaaa…`, `abcabc…`, `a a a …`).
6. A short list of well-known passwords (squeezed, exactly); the notebook's obvious names (letters: "justincase",
   "notebook", "password", "vault", …, so "Just In Case 2026" is refused); keyboard and alphabet runs (`qwertyuiop…`,
   `abcdefgh…`, `1qaz2wsx…`, forwards or backwards).
7. **A near copy of the example** (step 6d): squeezed, it contains `correcthorse`, `horsebattery` or `batterystap`.
8. **One word with only digits or marks around it** (step 6d): with every leading and trailing character that is not a
   letter removed, what is left is a single run of letters of 12 or fewer (`Summer2024!!!`, `Dragon2024!!!!`; a run of
   13 or more random letters is not refused by this rule). Its sentence: one word with numbers or marks around it is
   among the first things a guesser tries.
9. **A look-alike spelling** of a password in either list (step 6d): `0→o, 1→l` (and, as a second try, `1→i`), `3→e,
   4→a, 5→s, 7→t, @→a, $→s, !→i`; leading and trailing characters that are not letters removed; then every remaining
   character that is not a letter dropped. Both orders are tried (fold then strip, and strip then fold, so the trailing
   `1234!` of `P@ssw0rd1234!` is stripped as digits, not read as letters). Refused when any reading is in either list
   (`P@ssw0rd1234!`, `Passw0rd!!!!!`).
10. **One word repeated** (step 6d): two or more words, all the same, capital or small letters alike
    (`hello hello hello hello`).

What an accepted password is called (step 6d: **never "Good." or "Strong." for its length alone**): level 3, "Good: four
or more different words.", when it has at least four *different* words that each hold three or more letters; otherwise
level 2, "Long enough. Four or more unrelated words would be harder to guess." No short list catches every weak
password: `jennifer1985abc` passes the rules, and is only "long enough". The refusals all say "too easy to guess" in
plain words, with the advice to use four or more ordinary words.

**Iteration count.** New notebooks use **2,000,000** (the project's ruling on the review; OWASP's PBKDF2-HMAC-SHA256
figure of 600,000 is a floor for servers that must answer many logins, and this notebook can afford far more for a
single unlock). The count is stored in each file and read from it, so older notebooks keep opening; a password change
raises a lower count to at least the current default and never lowers it. Measured here:

| | PBKDF2 alone | Whole unlock (press Enter until People shows) |
|---|---|---|
| Headless Chromium 149, this server, 2,000,000 | 315 to 319 ms | 333 to 334 ms (348 to 350 ms with a 2 MB document, 537 to 544 ms with 20 MB) |
| Headless Chromium 149, this server, 600,000 (for comparison) | 94 to 97 ms | |
| Node 20, this server, 2,000,000 | | 583 to 601 ms |

That is under the 0.6 s line set for Chromium here. An older laptop will be several times slower: perhaps one to two
seconds, which the page covers with "Unlocking. This takes a few seconds."

What the count buys, honestly: the reviewer estimates on the order of 10^4 guesses a second on one recent high-end
graphics card at 600,000 iterations; at 2,000,000 that is roughly 3 × 10^3 a second per card. That still exhausts a
list of a few million common passwords within hours on one card, so the count alone does not protect a common
password. The protection is the two together: the rules keep the password out of the attacker's first lists, and the
count makes every further guess expensive. A password of four or more made-up ordinary words is far beyond reach either
way.

**Argon2id, a later option.** Argon2id is "memory-hard": each guess needs a large block of memory as well as time,
which makes graphics cards and custom chips far less effective than against PBKDF2. It would be the first choice in an
installed program. In this page it would cost: (1) a WebAssembly build of Argon2 vendored into the HTML, with its
licence, which is more code to review and trust; and (2) a change to the page's security rule (the CSP) to allow
`'wasm-unsafe-eval'`, which loosens the one wall that stops the page running anything it was not built with. No
browser's WebCrypto offers Argon2 today as far as I know. If Chrome, Edge and Safari ship it, it becomes a small change:
the file already names its KDF (`kdf.password.name`), so a later version can add `"Argon2id"` with its own parameters
and still open version 1 files. Until then PBKDF2 with a high count plus the password rules is the trade made.

**Why the recovery key does not use the slow step.** 130 random bits cannot be guessed whatever the speed (2^129
tries on average). The reviewer agreed HKDF is the right function here.

### The recovery key

- Alphabet: Crockford base32, `0123456789ABCDEFGHJKMNPQRSTVWXYZ` (no I, L, O or U). When typed, small letters are
  accepted, spaces and dashes are ignored, O is read as 0, and I or L as 1.
- 26 data characters, each from `getRandomValues(...) & 31` (256 is a multiple of 32, so each is uniform): 130 bits.
- 2 check characters: with the characters as numbers v1..v26 in GF(32) (field polynomial x^5 + x^2 + 1, α = x),
  c1 = Σ vi·α^i and c2 = Σ vi·α^(2i). Any one or two wrong characters, including two neighbours typed the wrong way
  round, give a mismatch. A missing or extra character fails the length check. All of this happens **before** any key
  is made, so a typing mistake is reported at once.
- The recovery-key box on the unlock screen is emptied after every failed try, and any password or key box left on an
  unlock or first-run screen is emptied after the idle time (5 minutes).
- The page shows the key once, in 7 groups of 4, with a Print button and "Keep this page with the will and POA papers".
  It is never saved in the file. On first run, if the page locks itself while the key is still on screen, the key is
  carried inside the locked copy of the unsaved notebook (memory only) and shown again after unlocking.

### Changing the password

One plain step, finished by saving. It is built so that "the password is changed here but not on the drive" cannot
exist:

1. **Offered only when everything is saved.** With unsaved changes the button reads "Change password: press Save
   first" and opens nothing. The same holds after unlocking with the recovery key (with a locked unsaved copy brought
   back, Save comes first).
2. The person types the new password twice; the rules above apply. `rekeyVault` makes a complete new set of keys (a
   new data key, a new password wrap, a new recovery key and its wrap, fresh salts, the same vault id) **without
   touching the unlocked session**. No old key is reused and none is made extractable to do it.
3. The page shows "Your new recovery key" with Print. On screen only: this is the NEW key; the old password and the
   old recovery key still work until the notebook is saved; print this page now. The **printed sheet** carries the new
   key, the date and "This replaces any earlier recovery key page once the notebook has been saved with the new
   password." It tells no one to destroy anything.
4. "I have printed this page or written the key down" enables one button, "Save the notebook now with the new
   password", which seals with the new keys and saves by the same Save as the toolbar (`S.store.save`), on either route.
5. **Only when that save succeeds does the session switch to the new keys.** Direct route: when the write to the file
   has finished. Download route: when the person ticks "I have put the new copy on the flash drive in place of the old
   one" and presses Done (or "I could not do it: keep the old password"). The screen then says: "The password is changed
   and saved. The old recovery key page no longer works: destroy it now and keep the new one with the will and POA
   papers. Older backup copies still open with the old password and old key: replace each with a fresh backup."
6. **If the save fails, is cancelled, or the page locks before the save is started** (on the new key page), the
   session never changed: the old password and old key still work and the new key opens nothing, and the screen says
   so, ending "If you printed the new key page, destroy it" (at once if still unlocked, else after unlocking).
7. **The page does not lock while that save is running** (the project's pick "Fix the timing fault"). A lock asked for
   then (idle, hidden, or the Lock button) is held back and runs once, after the save has settled and the session, the
   saved text and the message have been set together. If the save worked, the lock screen says "The password was
   changed and saved before the page locked. Unlock with the new password or the new recovery key." So no unlock can
   run during the save, and the session and the saved text never disagree. The same hold applies to every other wait
   (table below).
8. Download route: the new copy in Downloads opens with the NEW password and key, so the page never calls the new key
   useless while that copy may exist. "I could not do it" says: "The new copy already in your Downloads folder opens
   with the NEW password and the NEW recovery key. Delete it now, before you destroy the printed new key page." If the
   page locks after the download but before Done, it cannot know whether the copy reached the drive, and says both
   cases plainly, with the same order: delete the Downloads copy, then destroy the new page.

Because the session only ever holds the keys of the notebook last opened or saved, a locked unsaved copy (below) is
always sealed with those keys, and its password **or** its recovery key opens it.

Tests take the old data key out of the old file with the old password and show it does not open the new file, and
that the old recovery key is refused on it (`tests/review-r1.test.mjs`, `tests/review-r2.test.mjs`).

### The file

The locked notebook is one line of canonical JSON (keys sorted, no spaces, integers only):

```
{"content":{"ct":"<base64>","nonce":"<base64, 12 bytes>"},
 "format":"just-in-case-vault",
 "kdf":{"password":{"iterations":2000000,"name":"PBKDF2-SHA-256","salt":"<base64, 16 bytes>"},
        "recovery":{"name":"HKDF-SHA-256","salt":"<base64, 16 bytes>"}},
 "vaultId":"<base64, 16 bytes>",
 "version":1,
 "wraps":{"password":{"ct":"<base64, 48 bytes>","nonce":"<base64, 12 bytes>"},
          "recovery":{"ct":"<base64, 48 bytes>","nonce":"<base64, 12 bytes>"}}}
```

(shown on several lines here; stored on one). It sits inside `Open Just In Case.html` in
`<script type="application/json" id="jic-vault">`, which the browser never runs (layout A, the project's pick of
2026-12-12; the trial's layout B, a separate `vault.justincase`, was removed in step 3). The built page in `dist/` holds
`null` there and is named `Just In Case (blank copy).html` (step 6b); a notebook is always saved as
`Open Just In Case.html`, so a downloaded blank copy never carries a notebook's name.

**Reading a page file's text** (`readPageText` in `src/storage.js`; step 6b) is the same for the direct Save's check of
its target and for an older copy picked with "I already have a notebook". It is plain string work: the text is never
parsed as HTML, put into the page or run. Every build so far writes the block one way (`assemblePage` in `src/page.js`,
the same at fdc88aa, 045214b, 3df71f9 and 2eb4881): `<script type="application/json" id="jic-vault">`, the notebook
or `null`, then at once `</script>`, a newline and `<script id="jic-app">`. So: no such opening at all is "not a
Just In Case file"; two of them, no `<` after it, or anything but the page's own script straight after the first `<`
is "damaged"; `null` is an empty (blank) page; otherwise the text between is taken exactly, with no trim, and must pass
`readVault` (so a newline inside the block is "damaged" and a version above 1 is "made by a newer version"). A picked
file is refused by its size alone, before anything of it is read, above 2^29 bytes (536,870,912): the page saves
itself as one JavaScript string, and no browser holds a string that long (Chrome and Edge stop at 2^29 - 24 characters),
so no larger file can be one this tool wrote. Within the cap every step is a linear scan (`indexOf`, `JSON.parse`), so a
large odd file does not make the page loop for ever; but a file near the cap is read whole into memory (as text, and
then as the parsed notebook), and on a computer short of memory that can exhaust it, so the tab may crash rather than
fail with a sentence. The direct Save checks the size of the file chosen as its target the same way before reading it
(step 6d): above the cap it is "not ours", and nothing of it is read or written.

Reading is strict, so that every byte matters: the text must be **exactly** its own canonical form, with nothing
before or after it, not even a newline (a file with a trailing newline is "damaged"; the page's own Save, the backup
copy and the build never write one, and the page's block is read exactly as stored, without trimming). Every object
must have exactly the expected keys; base64 must be in its one canonical form; salts, nonces, the vault id and the
wrapped keys must have their exact lengths; the iteration count must be an integer from 1,000 to 20,000,000; the KDF
names must be the known ones. A `version` above 1 gets its own sentence ("made by a newer version"). The version and
KDF parameters are always read from the file and never assumed.

Inside the lock, the contents are: a 4-byte big-endian length, a UTF-8 JSON part `{v: 1, data, files}`, then each
attached file's raw bytes in order. The page lets attached copies hold **200 MB in all** (`MAX_ATTACHED_BYTES` in
`src/notebook.js`, step 6d), checked by the chosen file's size before any of it is read; past that it says so, with
the limit, and asks the person to keep the original elsewhere and write down where it is. This is a rule of the
page, not of the file format: a notebook already holding more still opens. `data` holds the notebook's parts (`src/notebook.js`), every one optional:

| Key | Part | Kind |
|---|---|---|
| `start` | Start here | text |
| `about` | About me | one record (not a list) `{name, othernames, born, birthplace, ssn, marital, father, mother, military, citizenship, employer, notes}`; `ssn` (the Social Security number) is secret like a password: hidden on screen until Show, never searched, saved exactly as typed, printed only by "Print everything" |
| `people` | People | cards `{id, category, name, role, phone, email, address, notes}` |
| `money` | Money | cards `{id, category, institution, account, holders, access, users, notes}` |
| `debts` | Debts and regular bills | cards `{id, category, payee, account, due, from, notes}` |
| `insurance` | Insurance | cards `{id, category, company, policy, covers, agent, beneficiary, premium, notes}` |
| `income` | Income and benefits | cards `{id, category, source, arrives, contact, notes}` |
| `property` | Home and property | cards `{id, category, what, paperwork, loan, access, worth, heir, notes}` |
| `utilities` | Utilities and services | cards `{id, category, company, account, contact, from, keep, notes}` |
| `online` | Online accounts and devices | cards `{id, category, site, user, password, second, action, notes}` |
| `attachments` | Documents | cards `{id, category, name, where, notes, type, size, added}`; an attached copy's bytes are the payload file with the same id (a document may have none) |
| `pets` | Pets | cards `{id, name, kind, vet, care, medicines, history, who, backup, fund, notes}` |
| `wishes` | Wishes | text |
| `none` | the checklist | list of the rows the owner marked "none" (`"money/Annuity"`, `"pets"`) |
| `steps` | the executor's first steps | list of the **keys** of the steps ticked (strings such as `"death-certificates"`, `"obituary"`), in the order of the list; step 5 saved numbers (below) |
| `walkthrough` | the opening walkthrough (step 6c) | optional: `{state, answers}`; `state` is `"finished"` or `"skipped"`; `answers` maps a fact key (`"spouse"`, `"pets"`, ...; the 60 of `WALK_FACTS`) to `"yes"` or `"no"`, and a fact not answered ("Not sure, ask me later") is absent |
| `walkthroughNone` | the opening walkthrough (step 6c) | present exactly when `walkthrough` is: the rows of `none` that the walkthrough set (`"money/Annuity"`, `"pets"`); a row in `none` and not here is a mark the owner set by hand |

Step 3 added every key of its own but `people` and `attachments`, and `where` on an attachment. Step 5 added the
parts from `debts` to `pets`, `category` on every card of a part with a dropdown, and `none` and `steps`; it
moved step 3's `home` cards to `property` and its `money` cards to `money`, `debts` or `insurance` by their
kind, with every value kept (a value with no field of its own goes into the card's notes, labelled). Neither is a
format change: the header, the version (1) and the payload layout are as before. A notebook saved by the trial build
(only `people` and `attachments`) or by step 3 opens in the new shape (`normalizeData`, the same output for the
same input every time), and is saved in it. On reading, a key this version does not know is left out, a value of
the wrong kind is read as empty, and a card with no id is given one made from its part and place. An older copy of
the page opening a step-5 notebook would not show the new parts and, if saved, drop them: use the newest page.

Step 6 (2026-12-13) only adds: the `about` record, categories (each before its part's catch-all, so no stored
category or "none" row id changes), the fields `users`, `worth`, `heir`, `medicines`, `history`, `backup` and `fund`
(an entry saved earlier gets each, empty), and nine first steps. Nothing is renamed or removed, and it is not a format
change. **Ticks are stored as keys from step 6 on.** Step 5 stored `steps` as the numbers 1 to 11 of its eleven-step
list; step 6 has twenty steps, each with a fixed key that is never reused or changed (`STEPS` in
`src/notebook.js`). The two forms are told apart by the kind of each item: an **integer** is a step-5 number and is
read as the key of the same sentence (`STEP5_KEYS`: 1 → `death-certificates`, 2 → `will-and-lawyer`, 3 →
`secure-property`, 4 → `social-security`, 5 → `banks`, 6 → `mail-and-bills`, 7 → `inventory`, 8 → `probate`, 9 →
`credit-bureaus`, 10 → `tax-returns`, 11 → `distribute`; now steps 1, 3, 4, 5, 7, 9, 10, 11, 14, 18 and 20); a
**string** is a key, kept if this version knows it. No build saved a string there before step 6 and step 6 never saves
a number, so a notebook already in the new form is never read as numbers. Anything else (a number outside 1 to 11, a
fraction, an unknown key) is dropped. The output holds only known keys, in list order, so reading is deterministic and
reading twice changes nothing (`normalizeSteps`). A step-5 page opening a step-6 notebook would drop its ticks (it
knows only numbers) and its About me: use the newest page.

Step 6c (2026-12-13) only adds the two optional keys `walkthrough` and `walkthroughNone` (above); it is not a format
change. A notebook without them (the trial, step 3, step 5, step 6, or one brought in through "I already have a
notebook") opens as before, with everything showing, and is saved without them. On reading (`normalizeData`), both
come together or not at all: a `walkthrough` whose `state` is not `"finished"` or `"skipped"` (or that is not an
object) is dropped with `walkthroughNone`, and its marks stay in `none` as plain marks. `answers` keeps only known
fact keys with the value `"yes"` or `"no"`, in the order of the screens; `walkthroughNone` keeps only rows that exist
and have facts (`ROW_FACTS`), only marks also in `none`, each once, in the order of the checklist. The output depends
only on the input, and reading twice changes nothing. The walkthrough's marks are ordinary `none` marks, so an older
page shows them as "none"; it would drop the two keys if it saved, and the marks would then count as hand-set.
The answers on screen live only in memory until "That is right": a lock in the middle of the walkthrough drops the
unfinished answers, and the locked copy holds the notebook as it was before the walkthrough opened.

### Unlocking and its errors

- A recovery key is checked for typos first. Then the outside of the file is checked. Then the wrapping key is made,
  the data key is unwrapped (non-extractable) and the contents are opened.
- A wrong password, a wrong recovery key and any change to the file that only the crypto can detect all give the same
  sentence: "That did not unlock the notebook. Please check what you typed and try again." The tests check the exact
  code and sentence for every such change, and for a recovery wrap, nonce and salt transplanted from another notebook.
  A file that is visibly broken without any secret says "damaged" or "not a Just In Case notebook file".
- The locked contents (`content.ct`) are checked as canonical base64 in `readVault`, like every other field, by the
  same check `b64decode` uses (`b64check`, which checks without decoding; `openVault` then decodes once). A `VaultError`
  while decoding is never relabelled: before step 6d, a `content.ct` with one character changed to `*` passed
  `readVault`, failed to decode after the data key was unwrapped, and was reported as a wrong password; it is now
  "damaged", by the password, the recovery key or a wrong password alike.
- **All or nothing** (step 6d). After the contents open, everything that reads them (`decodePayload`, `normalizeData`,
  the attached files, a locked copy's recovery key) runs before the page changes any of its state. If any of it fails,
  nothing of the session is kept, the screen says "damaged", and the unlock screen stays usable. Every lookup by a key
  that comes from the notebook (a kind, a category, an id, a step or fact key) is an own-property lookup (`own` in
  `src/notebook.js`), so a stored kind such as `__proto__` or `constructor` finds no member of `Object.prototype`, and a
  field named `__proto__` in an entry is left out when the entry is copied. Before step 6d a step-3 money card with the
  kind `__proto__` made `normalizeData` throw after the session was set: a half-unlocked page saying "wrong password".

### Keys and memory

- The data key held while unlocked, and both wrapping keys, are **non-extractable** CryptoKeys. WebCrypto requires a
  key to be extractable to wrap it, so a new data key is extractable only between being made and being wrapped twice
  (at first run and at a password change); a non-extractable copy is then unwrapped for use and the extractable one is
  dropped. It is never exported to bytes.
- The password: the box is emptied as soon as it is read; the UTF-8 copy is zeroed once the key is made. The
  JavaScript string itself cannot be wiped; it lingers until the browser's garbage collector reclaims it.
- Locking (by the Lock button, after **5 minutes** with no key, mouse or touch activity, and when the page is hidden or
  closed) empties the screen at once and drops the references to the data key, the contents and any picture shown.
  If there were unsaved changes they are first locked with the data key into a copy held in memory (ciphertext only).
  While that seal is running, leaving the page asks first (as with unsaved changes); if the seal fails, the page puts
  the unlocked notebook back, with its changes, and says so.
- A lock asked for while the page waits on something does not interrupt the wait; it runs as soon as the wait is over
  (next section). **The screen is covered at once** (step 6d): the notebook is hidden (`#app` gets `hidden`, so it is
  gone from the screen and from the accessibility tree), the window title names no part, and in its place one
  sentence, "Locking as soon as the file box is answered or the work in progress is finished.", takes the focus and
  is read out from the live region. When the wait ends the cover goes and the lock runs at once, drawing the lock
  screen; a wait that ends with no lock asked for changes nothing (the cover was never shown). A lock asked for while
  nothing is unlocked (the start screen, a file being brought in) covers nothing.
- **Printing** (step 6d). Some browsers hide the page while their print box is open, which would lock it and clear the
  sheet being printed (the recovery key page, "Print a paper copy"). Between `beforeprint` and `afterprint`, and for at
  most 2 minutes after `beforeprint` in case `afterprint` never comes, a hidden page does not lock. When the
  printing ends, or the 2 minutes run out, a page that is still hidden locks at once: a timer set at `beforeprint`
  does it, because a page that stays hidden sends no further event. The idle lock (5 minutes untouched) and the Lock
  button are unaffected, and closing the page (`pagehide`) still locks.
- **"Show what I typed"** (step 6d). When the page is hidden (or closed) while nothing is unlocked, a password shown as
  text by "Show what I typed" goes back to hidden and its tick box is unticked. What was typed is left in the boxes (a
  person may switch windows to read a note); the idle time (5 minutes) still empties every password and recovery-key
  box. The recovery-key box on the unlock screen is ordinary text by design and is not changed.
- **That locked unsaved copy is never given up silently.** When it exists, unlocking tries only that copy, with the
  password or the recovery key in use when the page locked. If it does not open, the page says so ("The changes that
  are not saved yet are still here, locked. The password or the recovery key that was in use when the page locked opens
  them."), keeps the copy, and does not open the saved file instead. Only
  after a failed try does it offer "Discard the unsaved changes and open the saved notebook", which needs a second,
  separate "Yes, discard the unsaved changes". The copy is lost only if the page is closed.

### What a lock does while the page waits

Every wait in `src/app.js` goes through `held()`: while it runs, `S.busy` is above 0, the page body is `inert` (no
click, key or focus reaches it), `beforeunload` warns (one flag, `S.busy`, for every save, seal, unlock and file read),
and `lock()` only records that a lock was asked for (`S.lockAsked`) and, with a notebook unlocked, covers the screen
(step 6d, above; test "step 6d E1 …"). When the last wait ends, the page takes input
again and the lock, if asked for, runs once, on whatever screen the wait left (so a lock never lands between a save and
the session it implies). The handlers also refuse to start while `S.busy` is set, so a double press does nothing more.

| Wait (`await` in `src/app.js`, and `src/storage.js` under it) | In flight | A lock (idle, hidden, Lock button) | Leaving the page | A second press | Test (`tests/browser.test.mjs`) |
|---|---|---|---|---|---|
| First run: `createVault()` (held) | making the keys (about 0.35 s) | held; runs when the new key page is up, so the unprinted key goes into the locked copy and comes back on unlocking | warns | ignored (`S.busy`, button disabled, page inert) | "r3: a lock asked for while a new notebook is being made …" |
| Unlock: `unlockWith` → `openVault()` (held) | the slow password step and opening | held; runs as soon as the notebook is open, so it locks again at once | warns | ignored (`S.busy`; Use the recovery key and Discard are inert) | "r3: a lock asked for while an unlock is running …" |
| "Save the notebook now with the new password": `finishChange` → `sealVault()`, `store.save()` (held); in `storage.js`: `showSaveFilePicker()`, `requestPermission()`, `getFile()`/`text()`, `createWritable()`, `write()`, `close()` | sealing with the new keys and writing or downloading | held; runs after the outcome: success (session = new keys, saved text, "changed and saved" said again on the lock screen), failure or cancel (old keys, "nothing was changed"), download (the copy-to-drive screen, then the lock gives the "if you did / did not" words) | warns | one save only (the button leaves the screen at once; `finishChange` refuses a change not on its key page, and `S.busy`) | "r3 BLOCKER …" (both orderings), "r2 item 3, direct route …" (double press: one write), "r2 item 3, download route …" |
| Save: `doSave` → `sealVault()`, `store.save()` (held); the same `storage.js` waits | sealing and writing or downloading | held; runs after the save, so nothing unsaved is left behind (or, if the save failed, the changes go into the locked copy) | warns | one write (button disabled, `S.busy`); edits cannot start (inert) | "r3: the ordinary direct Save holds a lock …" |
| Backup: `doBackup` → `sealVault()` (held) | sealing the backup copy | held; runs after the backup is downloaded | warns | ignored (`S.busy`) | "r3: a lock asked for while a document is being read in, or a backup made, or new keys made …"; a failure says so in the notice (step 6d): "step 6d E3 …" |
| Attach: `onAttach` → `file.arrayBuffer()` (held) | reading the document into memory | held; runs after it is added, so it goes into the locked copy | warns | the file box is inert meanwhile | same "r3: … document … backup … new keys …"; before the read, the 200 MB limit (step 6d): "step 6d F1 …" |
| Change password form: `rekeyVault()` (held) | making the new keys | held; runs when the new key page is up, and drops the change ("The page locked before the new password was saved…") | warns | ignored (`S.busy`, button disabled) | same "r3: … document … backup … new keys …" |
| Lock: `lock` → `sealVault()` (held) | sealing unsaved changes into the locked copy | a second lock does nothing (the notebook is already gone from the page) | warns (the changes exist nowhere else yet) | the screen is empty | "r2 MINOR 8 …" |
| Step 6e, version 2: "Show sensitive entries" → `askInner` → `openInnerWith` → `openInner()` (held) | the slow password step for the inner tier (or the recovery key's), unwrapping the inner data key, opening the inner part | held; runs after: the sealed values are merged into the notebook all at once or not at all, and the lock then drops them with everything else; the next unlock opens the outer part only | warns | ignored (`S.busy`, the form's button disabled, page inert) | "step 6e requirement 6: a lock asked for while the inner lock is being opened waits for it …" |
| Step 6e, version 2: Save, backup, lock and the change's save → `sealWith` → `sealVault2()` (held) | with the inner lock open, sealing both parts; with it closed, the outer part only, the stored inner part written back | as the Save, Backup, Lock and change rows above | warns | as above | "step 6e requirement 5 (download route) …", "step 6e requirement 6: the locked unsaved copy …" |

Calls started without waiting for them (`lock(...)` from the event listeners, `finishChange(...)` from its button,
`bringIn(...)` from the file box) are themselves rows of this table. Search does not wait on anything: it
filters the sections as it is typed. The print sheet is built from what is in memory when Print is pressed.

#### Reads before unlocking: "I already have a notebook" (step 6b)

The trial's start screen read a chosen or dropped `vault.justincase` (layout B); its review found that those reads ran
outside `held()` and could land over a create form or a new notebook's key page, and they were then held and checked
again when they landed (83da12f). Step 3 removed layout B and every read on the start screen with it. Step 6b brings
one read back: on the start screen of a page with no notebook, "I already have a notebook" opens its own screen ("Bring
in the notebook you already have") with a labelled file box. There is no Open box (`showOpenFilePicker`) and no drop
box. The same rules apply again:

| Wait | In flight | A lock (idle, hidden, Lock button) | Leaving the page | Another action, a second pick | Test (`tests/browser.test.mjs`) |
|---|---|---|---|---|---|
| The file box's own picker (the browser's, before `change`) | nothing: no read has started | nothing is unlocked; idle only empties password boxes (none on this screen) | no warning: nothing in flight | `cancel` (or a `change` with no file) gives "No file was chosen. …" | "step 6b item 1: each refusal …" (the cancel event) |
| Before the read: `file.size` above 2^29 bytes | nothing is read | as above | no warning | the screen is drawn again with the refusal | "step 6b item 1: each refusal …" (a sparse file: `Blob.text` never called) |
| `bringIn`: `file.text()` (held) | reading the picked file | held; nothing is unlocked on this screen, so the lock it records does nothing when it runs, and the notebook then appears on its locked screen | warns | the page is inert (Back, Start a new notebook and the file box take no click or key). Each pick has its own number (`S.pick`) and the screen it was made on (`S.view` then, `S.bringView`); when a read lands it changes nothing and draws nothing unless it is still the latest pick and the page is still on that very screen with no notebook open or waiting to be unlocked, no locked copy, no first run and no change (`stillOnBring`). So a pick made on a browser without `inert`, or set on the file box from outside, wins over an earlier one whichever read lands first, and a read that lands after Back or "Start a new notebook" is dropped. A new notebook cannot be made while a read is in flight (the create form refuses while `S.busy`) | "step 6b item 2 (late reads): while the picked file is read …" (real click refused, warns, lock asked for), "… after the person has left the screen …" (`el.click()`, as a browser without inert; create refused; late read dropped), "… a second pick …" (both landing orders) |
| Unlocking the brought-in notebook: `unlockWith` → `openVault()` (held) | as the Unlock row above | as the Unlock row above | warns | as the Unlock row above; "Choose a different file" goes back to the file box only while nothing is unlocked and there is no locked copy | "step 6b item 1: each refusal …" (wrong password, then another file) |

What is taken from the file: only the locked contents, by `readPageText` and `readVault` (above), after which the
text read is dropped. Nothing of the file, not even its name, is put into the page. The file is never written: a direct
Save after bringing in passes the contents brought in to `store.save` (`keep`), which refuses a target holding exactly
those contents ("That is the older copy your notebook was brought in from, so it was left as it is. …"); a new file,
or a blank copy, is written as usual. Until the first Save succeeds the notebook is "not saved yet" (`S.broughtIn`,
`S.dirty`): the header says "Not saved yet: this newer copy holds your notebook only after you press Save. Then check
that the new file opens, with your notebook in it, before you replace or delete the old one.", a lock keeps it as the
locked unsaved copy, and Change password waits for the Save. The Save writes this build's page with the notebook inside,
the same vault id, file format version 1 (the file format is unchanged).

The one state change after an `await` outside `held()`: `lock` itself, after its seal (`await held(…)`), drops the
keys and draws the lock screen. Nothing can act in between: the screen is already empty, there is no control and no
drop box, and a lock asked for by then finds no notebook open.

When another notebook is opened, brought in or a new one made, nothing of the previous one is carried over (`forgetNotebook`, and
`unlockWith`): the change in progress and its notes, a recovery key waiting to be printed (it comes back only from the
same notebook's own locked copy), the failed-try mark, the last-save line, the notice, the edit in progress and the
search.

### What a browser page cannot promise

- **Memory clearing.** JavaScript cannot wipe memory. Dropped values stay in the browser's memory until it is reused,
  and may be written to the computer's swap file or a crash report. Locking makes the contents unreachable by the
  page, not erased from the computer.
- **A compromised computer.** Malware, a keylogger, a screen recorder or a malicious browser extension on the computer
  where the notebook is unlocked can see the password and the contents. Nothing in a web page can stop that.
- **A file someone has changed.** The lock protects what is written in the notebook; it cannot vouch for the page
  that asks for the password. Only the locked notebook (the JSON block) is checked; the page's script, style and
  security rule around it are not, and no check kept inside the same file could be trusted. Someone who can write to the flash drive (or who hands over a look-alike file) can
  replace the page with one that looks the same and keeps the password when it is next typed. Whoever holds the drive
  holds that power, so the drive belongs where a will is kept, and a blank copy should come only from the project's
  own site.
- **Copies the person makes.** "Save a copy to this computer" on a document writes an unlocked copy to Downloads (the
  page says so). Printing goes through the computer's print queue; "Print a paper copy" with everything puts every password and
  account number on paper (the page says so and needs a tick before the print box opens, and the sheet exists only while printing). The
  saved copy's file name is cleaned (step 6d): control characters and the characters that turn text direction around
  (U+200E, U+200F, U+202A to U+202E, U+2066 to U+2069), which can make `fdp.exe` look like `exe.pdf`, are removed; an
  empty name becomes `document`.
- **The browser's own helpers.** A browser may offer to remember a typed password, and may send typed text to its
  maker's spell-check service. The page turns spell check and autocorrect off for every field (`spellcheck="false"`
  and `autocorrect="off"` once, at start-up, on `#app`, which holds every screen), and marks the notebook's own password boxes `autocomplete="off"` so the
  browser is not invited to remember them; the create and change-password forms say: If the browser offers to remember
  this password, choose "Never": anyone at this computer could then open the notebook. A browser can still offer, and
  a browser setting or extension can still send text away; the page cannot stop that. Paste is not blocked.
- **Two windows on the same notebook.** Nothing stops the same file being open in two windows. Each saves its own
  notebook; the last Save wins, and the other window's changes are not in the file.
- **No rollback detection.** An older genuine copy of the file (a backup, or the file before a later save) opens
  exactly as it was, with the password and recovery key it had then. The page cannot tell that a newer copy exists.
- **What anyone can see without a secret.** That the file is a Just In Case notebook, its size (so roughly how much is
  attached), the notebook id (the same in every copy and backup of one notebook) and the iteration count. Beyond
  that only the format version, the method names and random salts and nonces: no names and no count of entries. (The
  drive itself shows the file's name and when it was last changed.)
- **The recovery key is a full key.** It opens the notebook on its own, without the password; it is not a second
  factor. Whoever holds the printed page holds the notebook.
- **Old copies.** A copy of the file saved before a password change still opens with the old password and the old
  recovery key, forever. The page says so at the change; only replacing or destroying old copies helps.
- **The browser itself.** The page relies on the browser's WebCrypto, random numbers and CSP being correct.
- **Guessing.** The slow step and the rules make guessing costly, not impossible. A password that is personal but
  guessable (a name and a year, a pet and a street) can still fall to a determined attacker with the drive.
- **Losing both secrets.** No one can help then, by design.

### What the reviewer should look at again

1. Finding 1: `unlockWith` and `renderUnlock` in `src/app.js`: no path from a failed unlock of the locked unsaved copy
   to the saved file; the discard path needs two separate presses.
2. Finding 2 and round two: `newKeys` / `rekeyVault` / `changePassword` in `src/core.js`, and the change flow in
   `src/app.js`: `renderMain` (Save first), `renderChangePassword`, `renderRecoveryKey` with a new session,
   `finishChange`, `applyChange` (the only place the session switches to the new keys), `renderCopyToDrive`, and
   `lock` (dropping a change not yet saved, the `sealing` flag, putting the state back if the seal fails).
3. Finding 3 and 4 and round two: `passwordHint` (NFC first, every rule on the string as typed),
   `DEFAULT_PBKDF2_ITERATIONS = 2000000`.
4. Finding 5: `clearSecretFields` / `startFormIdle`, and the key box emptied on every failed try.
5. Finding 6: the flip tests now pin the exact code and sentence; the transplant test.
6. Finding 7: `readVault` compares with no trim; `embeddedVaultText` and `vaultFromPageText` read without trimming.
7. Step 6b: `readPageText` and `MAX_PAGE_BYTES` in `src/storage.js`; `renderBringIn`, `stillOnBring`, `bringIn` and
   `S.broughtIn` (with `keep` in `store.save`) in `src/app.js`.
8. Step 6d: `passwordHint` (rules 7 to 10 and the two accepted levels); `b64check` in `readVault` and the decoding moved
   out of the `try` in `openVault`; `own` and `copy` in `src/notebook.js`; `unlockWith` (all or nothing); `cover` /
   `uncover` in `lock` and `held`; `printing`, `remaskTyped` and the `visibilitychange` listener; the size checks in
   `onAttach` and `store.save`; `cleanFileName`.
9. Step 6e (file format version 2): `scrypt` (limits checked before the one large array is made; the yield; the
   zeroing; `memory`), `readVaultV2` (every limit before any key work), `newKeys` / `oneKekV2` / `openOuterV2` (no key
   material for the inner tier kept after an outer unlock), `openInner` (tag, errors), `sealVault2` (the stored inner
   part written back byte for byte) in `src/core.js`; `splitSealed`, `outerAgrees`, `mergeSealed` and the `sealed: true`
   flags in `src/notebook.js`; in `src/app.js` `unlockedV2` (the `_rk` place of a locked copy), `openInnerWith` (all or
   nothing), `currentPayload` (refuses to save rather than drop a sealed value), `lock` (drops `innerKey`), and every
   place that draws a sealed value (`lockedLine`, `formFields`, `docActions`, the print sheet, search).
