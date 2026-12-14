# Just In Case

A locked notebook on a flash drive, for the people who would have to step in for you. It is one HTML file that opens
with a double-click in a web browser, with no server and no network. It holds what a caregiver, heir or executor
would need: who to call, where the papers are, which bills are paid and how. It is locked with a password and a
printed recovery key.

Free and open source under the MIT licence. Written for the United States.

**Website and download:** https://just-in-case-notebook.github.io/just-in-case/ (the same files are in the `docs/` folder here).

## What it is not

- Not legal advice, and not a replacement for a will or a lawyer.
- Not audited by a professional security firm. It has been reviewed by automated reviewers and is checked by the
  tests in `tests/`.
- No warranty (see `LICENSE`). If both the password and the recovery key are lost, nobody can open a notebook.

Read `docs/safe.html` (or the "Keeping it safe" page of the website) and `design/crypto-design.md` for what the lock
protects against and what it cannot.

## What is in this repository

| Folder or file | What it is |
|---|---|
| `src/` | The notebook's source: plain HTML, CSS and JavaScript. No dependencies. |
| `dist/` | The built blank notebook (`Just In Case (blank copy).html`) and a short read-me for the flash drive. |
| `tools/build.mjs` | Builds `dist/` from `src/`. |
| `tools/build-site.mjs`, `site/` | Builds the website (plain HTML and CSS, no scripts) into `docs/`. |
| `tools/export-public.mjs`, `public/` | Writes the tree that became this repository. |
| `tests/` | The tests. |
| `design/` | How the lock works, the checklist behind the notebook, the opening questions. |
| `docs/` | The built website, served by GitHub Pages. |

## Build and test

You need Node 20 or later. There is nothing to install.

```
node tools/build.mjs
node --test tests/
```

Some tests open earlier builds of the page to check that their notebooks still open. Those builds are kept as
files in `tests/fixtures/earlier/`, so the tests need no git history.

The browser test needs Chromium (`/usr/bin/chromium`, or set `CHROME_PATH`). The page makes no network requests and
has a strict Content-Security-Policy.

## Check your download

Anyone can build the blank notebook from this code and compare it with the one on the website: run
`node tools/build.mjs` and compare `dist/Just In Case (blank copy).html` with the download, for example with
`shasum -a 256` on a Mac or `certutil -hashfile <file> SHA256` on Windows.

## Reporting a security problem

Please do not open a public issue. See `SECURITY.md`.

## Rule for contributors

No real data, ever: no real names, accounts, passwords, documents or recovery keys, in code, tests, fixtures,
screenshots or issues. Everything is plainly made up ("Example Bank", "Ada Example", "correct horse battery staple").
No npm dependencies and no external requests.
