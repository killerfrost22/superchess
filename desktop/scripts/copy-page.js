// Builds the page with the root build.js (engine.js inlined into ui.html), then copies index.html to app/index.html,
// the file the desktop shell loads. The build is deterministic, so on an up-to-date checkout index.html stays the same.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '../..');
const DEST = path.resolve(__dirname, '../app/index.html');

try {
  execFileSync(process.execPath, [path.join(ROOT, 'build.js')], { stdio: 'inherit' });
} catch (e) {
  console.error('copy-page: the root build failed (see above)');
  process.exit(1);
}
fs.mkdirSync(path.dirname(DEST), { recursive: true });
fs.copyFileSync(path.join(ROOT, 'index.html'), DEST);
console.log('copy-page: copied index.html to app/index.html');
