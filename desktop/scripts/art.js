// What the pictures are drawn from (make-art.js, make-store.js): the game's own pieces and crest in ui.html, and the app
// icon's tile, colours and bolt.
'use strict';
const fs = require('fs');
const path = require('path');
// Reuse the root's Playwright, as test.js does.
const { chromium } = require(path.resolve(__dirname, '../../node_modules/playwright'));

const ui = fs.readFileSync(path.resolve(__dirname, '../../ui.html'), 'utf8');
const sprites = (ui.match(/<svg class="sprites"[\s\S]*?<\/svg>/g) || []).join('');
if (!['p-wK', 'p-bK', 'i-crest'].every((id) => sprites.includes('id="' + id + '"'))) {
  throw new Error('the sprite sheets in ui.html lack a king or the crest');
}

const POWER = '#46e0ee', BRASS = '#ecd394';
const piece = (id, x, y, size) => `<use href="#p-${id}" x="${x}" y="${y}" width="${size}" height="${size}"/>`;

// On the 1024 px tile: a piece standing in the middle, and the bolt in front of it.
const standing = (id) => piece(id, 8, 48, 920);
const bolt = (fill = 'url(#art-bolt)') => `<path transform="translate(432 292) scale(15)" d="M26.8 9.2 15.4 26.4h7.4L20.4 38.8l12.4-18.1h-7.6z" fill="${fill}" stroke="#04262a" stroke-width="1.7" stroke-linejoin="round" paint-order="stroke"/>`;
// The tile with `art` on it. `corner` 0 fills the picture to its corners.
const tile = (art, corner = 230) => `<rect width="1024" height="1024" rx="${corner}" fill="url(#art-tile)"/>
    <rect x="35" y="35" width="954" height="954" rx="197" fill="none" stroke="url(#art-brass)" stroke-width="30"/>
    <circle cx="490" cy="510" r="440" fill="url(#art-glow)"/>
    ${art}`;

// The colours the parts above use; `glow` is the light behind the piece.
const defs = (glow = POWER) => `<defs>
    <radialGradient id="art-tile" cx=".4" cy=".28" r=".95"><stop offset="0" stop-color="#a1283d"/><stop offset=".55" stop-color="#6e0f1f"/><stop offset="1" stop-color="#36060f"/></radialGradient>
    <linearGradient id="art-brass" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f4de9c"/><stop offset=".5" stop-color="#b48b2e"/><stop offset="1" stop-color="#e3c374"/></linearGradient>
    <radialGradient id="art-glow"><stop offset="0" stop-color="${glow}" stop-opacity=".7"/><stop offset=".55" stop-color="${glow}" stop-opacity=".22"/><stop offset="1" stop-color="${glow}" stop-opacity="0"/></radialGradient>
    <linearGradient id="art-bolt" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c9f9fd"/><stop offset=".5" stop-color="#46e0ee"/><stop offset="1" stop-color="#14b8c8"/></linearGradient>
  </defs>`;
// A page showing `svg`, with the sprites it refers to.
const html = (svg, css = '') => `<!doctype html><style>body{margin:0}.sprites{position:absolute;width:0;height:0}${css}</style>${sprites}${svg}`;

module.exports = { chromium, POWER, BRASS, piece, standing, bolt, tile, defs, html };
