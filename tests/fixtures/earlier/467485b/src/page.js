// Assembles the whole "Open Just In Case.html" from its parts. Used by tools/build.mjs
// to make dist/, and by the page itself when it saves a new copy of itself with the
// locked notebook inside. Same function, so the bytes come out the same.
// Note: this file is inlined into a <script>, so it must never spell the closing
// script tag or an HTML comment opener literally; they are built from pieces.

export const VAULT_ELEMENT_ID = 'jic-vault';
const LT = '<';

export function assemblePage(parts, vaultText) {
  const vault = vaultText == null ? 'null' : String(vaultText);
  if (vault.indexOf(LT) !== -1) throw new Error('vault text must not contain "<"');
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta http-equiv="Content-Security-Policy" content="' + parts.csp + '">',
    '<meta name="referrer" content="no-referrer">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>Just In Case</title>',
    '<style id="jic-style">' + parts.css + LT + '/style>',
    '</head>',
    '<body>',
    '<noscript><p>Just In Case needs JavaScript, which this browser has turned off. Please open this file in Chrome, Edge or Safari with JavaScript on.</p></noscript>',
    // The screens are drawn into #app; each has its own <main> (src/app.js, show()), and the main
    // screen its header, menu, main and footer as landmarks side by side.
    '<div id="app"></div>',
    '<script type="application/json" id="' + VAULT_ELEMENT_ID + '">' + vault + LT + '/script>',
    '<script id="jic-app">' + parts.js + LT + '/script>',
    LT + '/body>',
    LT + '/html>',
    ''
  ].join('\n');
}
