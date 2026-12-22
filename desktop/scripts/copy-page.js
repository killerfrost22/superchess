// Builds the page with the root build.js (engine.js inlined into ui.html), then writes app/index.html, the file the
// desktop shell loads, and copies the bundled fonts to app/fonts/, the icon to app/icon.png and engine.js to app/ (for the
// achievements, steam/). The desktop copy loads its fonts from fonts/fonts.css instead of Google Fonts and drops the
// preconnect links, so the app makes no network request. If the page's font lines change, this fails instead of quietly
// letting the network back in. The root index.html stays untouched.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '../..');
const APP = path.resolve(__dirname, '../app');
const DEST = path.join(APP, 'index.html');
const FONTS_SRC = path.resolve(__dirname, '../fonts');
const FONTS_DEST = path.join(APP, 'fonts');
const GOOGLE_CSS = 'https://fonts.googleapis.com/css2?family=Alegreya+Sans:wght@400;500;700&family=Cinzel:wght@700&display=swap';
// [exact text in the built page, replacement]; each must occur exactly once. (The links leave a blank line behind.)
const EDITS = [
  ['<link rel="preconnect" href="https://fonts.googleapis.com">', ''],
  ['<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>', ''],
  ["fonts.href = '" + GOOGLE_CSS + "';", "fonts.href = 'fonts/fonts.css';"],
];

function fail(msg) {
  console.error('copy-page: ' + msg);
  process.exit(1);
}

try {
  execFileSync(process.execPath, [path.join(ROOT, 'build.js')], { stdio: 'inherit' });
} catch (e) {
  fail('the root build failed (see above)');
}

let html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
for (const [from, to] of EDITS) {
  const n = html.split(from).length - 1;
  if (n !== 1) fail('expected exactly one ' + JSON.stringify(from) + ' in index.html, found ' + n + '; update EDITS for the page change');
  html = html.replace(from, () => to);
}
const left = /fonts\.(googleapis|gstatic)\.com/.exec(html);
if (left) fail('index.html still mentions ' + left[0] + ' after the font edits; update EDITS for the page change');

const fontFiles = fs.readdirSync(FONTS_SRC).filter((f) => /\.woff2$|^fonts\.css$|^OFL-.*\.txt$/.test(f));
if (!fontFiles.includes('fonts.css') || !fontFiles.some((f) => f.endsWith('.woff2'))) fail('desktop/fonts/ has no fonts.css or woff2 files');

fs.mkdirSync(APP, { recursive: true });
fs.writeFileSync(DEST, html);
fs.rmSync(FONTS_DEST, { recursive: true, force: true });
fs.mkdirSync(FONTS_DEST);
for (const f of fontFiles) fs.copyFileSync(path.join(FONTS_SRC, f), path.join(FONTS_DEST, f));
fs.copyFileSync(path.resolve(__dirname, '../build/icon.png'), path.join(APP, 'icon.png'));
fs.copyFileSync(path.join(ROOT, 'engine.js'), path.join(APP, 'engine.js'));
console.log('copy-page: wrote app/index.html (bundled fonts, no preconnect) and copied ' + fontFiles.length + ' font files to app/fonts/');
