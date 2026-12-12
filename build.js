#!/usr/bin/env node
// Build: inline engine.js into ui.html at the /*__ENGINE__*/ marker and write index.html.
'use strict';
const fs = require('fs');
const path = require('path');

const dir = __dirname;
const MARKER = '/*__ENGINE__*/';

const ui = fs.readFileSync(path.join(dir, 'ui.html'), 'utf8');
const engineSrc = fs.readFileSync(path.join(dir, 'engine.js'), 'utf8');

const count = ui.split(MARKER).length - 1;
if (count !== 1) {
  console.error(`build: expected exactly one ${MARKER} marker in ui.html, found ${count}`);
  process.exit(1);
}

// Drop the CommonJS export line(s); the page uses PowerChess directly.
let engine = engineSrc
  .split(/\r?\n/)
  .filter((line) => !/\bmodule\.exports\b/.test(line))
  .join('\n')
  .trim();

if (!/function\s+PowerChess\s*\(/.test(engine)) {
  console.error('build: engine.js does not define function PowerChess()');
  process.exit(1);
}

// Never let engine text close the inline <script> early.
engine = engine.replace(/<\/(script)/gi, '<\\/$1');
if (engine.includes('<!--')) console.warn('build: warning, engine.js contains "<!--"; check the inline script still parses');

// Function replacement so "$" sequences in the engine are not treated as patterns.
const out = ui.replace(MARKER, () => engine);
const target = path.join(dir, 'index.html');
fs.writeFileSync(target, out);

const bytes = Buffer.byteLength(out, 'utf8');
console.log(`index.html written: ${bytes} bytes (${(bytes / 1024).toFixed(1)} KiB)`);
