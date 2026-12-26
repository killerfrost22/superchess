#!/usr/bin/env node
// Build: inline engine.js and finish3d.js into ui.html at the /*__ENGINE__*/ and /*__FINISH3D__*/ markers and write index.html.
'use strict';
const fs = require('fs');
const path = require('path');

const dir = __dirname;
// each script, its marker in ui.html and the one function it must define
const PARTS = [
  { file: 'engine.js', marker: '/*__ENGINE__*/', name: 'PowerChess' },
  { file: 'finish3d.js', marker: '/*__FINISH3D__*/', name: 'Finish3D' },
];

// Match the scripts' LF below even when Git checked out the template with CRLF on Windows.
let out = fs.readFileSync(path.join(dir, 'ui.html'), 'utf8').replace(/\r\n/g, '\n');
for (const { file, marker, name } of PARTS) {
  const count = out.split(marker).length - 1;
  if (count !== 1) {
    console.error(`build: expected exactly one ${marker} marker in ui.html, found ${count}`);
    process.exit(1);
  }

  // Drop the CommonJS export line(s); the page uses the function directly.
  let src = fs.readFileSync(path.join(dir, file), 'utf8')
    .split(/\r?\n/)
    .filter((line) => !/\bmodule\.exports\b/.test(line))
    .join('\n')
    .trim();

  if (!new RegExp(`function\\s+${name}\\s*\\(`).test(src)) {
    console.error(`build: ${file} does not define function ${name}()`);
    process.exit(1);
  }

  // Never let the script's text close the inline <script> early.
  src = src.replace(/<\/(script)/gi, '<\\/$1');
  if (src.includes('<!--')) console.warn(`build: warning, ${file} contains "<!--"; check the inline script still parses`);

  // Function replacement so "$" sequences in the script are not treated as patterns.
  out = out.replace(marker, () => src);
}
const target = path.join(dir, 'index.html');
fs.writeFileSync(target, out);

const bytes = Buffer.byteLength(out, 'utf8');
console.log(`index.html written: ${bytes} bytes (${(bytes / 1024).toFixed(1)} KiB)`);
