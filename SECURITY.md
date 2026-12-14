# Security policy

## Reporting a problem

Please report a security problem **privately**. On this repository's page on GitHub, open the **Security** tab and
choose **Report a vulnerability**. That opens a private advisory that only the maintainers can see.
(https://github.com/just-in-case-notebook/just-in-case/security)

Please do not open a public issue or post details until a fix is out.

Put made-up data in your report. Never send real passwords, recovery keys, notebooks or personal details.

## What is in scope

- A way to read, change or open a locked notebook without the password or the recovery key.
- A way to make a notebook open with wrong contents, or to damage one without the page saying so.
- The notebook page sending anything to anywhere (it must make no network request at all).
- A password, recovery key or sensitive entry appearing where the page says it will not: the screen, a file
  name, a log.
- A mistake in `design/crypto-design.md`, or a place where the code does not do what it says.
- The website (`docs/`): any script, cookie or outside request on it, or a page that makes a false claim about the
  notebook's safety.
- The build: the blank copy on the website differing from what `node tools/build.mjs` produces from the code.

## What is out of scope

- A computer that is already infected, or a browser with a harmful add-on, on the machine where the notebook is open.
- Someone who can already write to the flash drive replacing the page with a look-alike. The lock protects what is
  written in the notebook, not the page around it (see the limits below).
- A weak or guessable password the person chose, or a recovery key or flash drive that was left where others could
  take it.
- Old copies of a notebook still opening with the old password after a password change.
- Loss of both the password and the recovery key. There is no back door, by design.
- Problems in the browser, the operating system or GitHub Pages themselves, unless this project's code makes them
  worse.
- Attacks that need the person to ignore the page's own warnings.

## The honest limits

- No professional security firm has audited this project. It has been reviewed by automated reviewers and is checked
  by its own tests.
- A web page cannot wipe its own memory, cannot vouch for itself, and relies on the browser's WebCrypto and security
  features. `design/crypto-design.md` lists every limit it knows, under "What a browser page cannot promise".
- The fingerprint shown on the website next to the download catches a damaged download, not a taken-over site.
  Building the blank copy yourself from this code and comparing is the stronger check.
- There is no warranty (see `LICENSE`).

## Response

This is a small volunteer project. We will read every report, answer as soon as we can, and credit you in the fix if
you wish. We cannot promise a time.
