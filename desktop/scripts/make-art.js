// Draws the pictures the builds and Steam need from the game's own art in ui.html: the pieces, the crest and its bolt.
//   build/icon.png, build/icon-mac.png   the app icon, 1024 px. The Mac one keeps to Apple's icon grid (824 px, centred).
//                                        electron-builder makes the .ico and .icns from them.
//   dist/steam/achievements/<ID>.png     one per achievement, 256 px, and <ID>_locked.png in grey for before it is earned
// The icons are committed. Run again after changing the pieces: npm run make-art
'use strict';
const fs = require('fs');
const path = require('path');
// Reuse the root's Playwright, as test.js does.
const { chromium } = require(path.resolve(__dirname, '../../node_modules/playwright'));
const { LIST } = require('../steam/achievements.js');

const DESKTOP = path.resolve(__dirname, '..');
const ui = fs.readFileSync(path.resolve(DESKTOP, '../ui.html'), 'utf8');
const sprites = (ui.match(/<svg class="sprites"[\s\S]*?<\/svg>/g) || []).join('');
if (!['p-wK', 'p-bK', 'i-crest'].every((id) => sprites.includes('id="' + id + '"'))) {
  console.error('make-art: the sprite sheets in ui.html lack a king or the crest');
  process.exit(1);
}

/* ---------- parts, on a 1024 px tile ---------- */
const POWER = '#46e0ee', BRASS = '#ecd394';
const piece = (id, x, y, size) => `<use href="#p-${id}" x="${x}" y="${y}" width="${size}" height="${size}"/>`;
const standing = (id) => piece(id, 8, 48, 920);
const fallen = (id) => `<g transform="rotate(90 512 512)">${piece(id, 92, 72, 840)}</g>`;
const bolt = (fill = 'url(#art-bolt)') => `<path transform="translate(432 292) scale(15)" d="M26.8 9.2 15.4 26.4h7.4L20.4 38.8l12.4-18.1h-7.6z" fill="${fill}" stroke="#04262a" stroke-width="1.7" stroke-linejoin="round" paint-order="stroke"/>`;
const pips = (n) => Array.from({ length: n }, (_, i) => `<circle cx="${512 + (i - (n - 1) / 2) * 120}" cy="868" r="38" fill="url(#art-brass)" stroke="#2c050c" stroke-width="8"/>`).join('');

// each achievement's picture and the colour of the glow behind it
const ART = {
  WIN_BOT: [fallen('bK') + pips(1), BRASS],
  WIN_MEDIUM: [fallen('bK') + pips(2), BRASS],
  WIN_HARD: [fallen('bK') + pips(3), BRASS],
  WIN_NO_POWERS: [standing('wK') + bolt('#8d8d8d') + '<path d="M648 452 908 852" stroke="#ecd394" stroke-width="40" stroke-linecap="round"/>', BRASS],
  WIN_POWER_MATE: [fallen('bK') + bolt(), POWER],
  WIN_STALEMATE: [piece('bK', 152, 152, 720) + '<rect x="182" y="152" width="660" height="720" rx="56" fill="none" stroke="url(#art-brass)" stroke-width="40"/>', BRASS],
  USE_CHARGE: [standing('wP') + bolt(), POWER],
  USE_LEAP: [standing('wN') + bolt(), POWER],
  USE_CONVERT: [standing('wB') + bolt(), POWER],
  USE_CANNON: [standing('wR') + bolt(), POWER],
  USE_PIERCE: [standing('wQ') + bolt(), POWER],
  USE_REVIVE: [standing('wK') + bolt(), POWER],
  USE_ALL: [`<use href="#i-crest" x="152" y="152" width="720" height="720" style="color:${POWER}"/>`, POWER],
  TWO_PLAYERS: [piece('wK', 40, 212, 600) + piece('bK', 384, 212, 600), BRASS],
};

// `size` px wide picture with a tile of `tile` px (of 1024) in its middle
const html = ([art, glow], size, tile = 1024, locked = false) => `<!doctype html><style>body{margin:0}.sprites{position:absolute;width:0;height:0}</style>${sprites}
<svg id="art" width="${size}" height="${size}" viewBox="0 0 1024 1024"${locked ? ' style="filter:grayscale(1) brightness(.6)"' : ''}>
  <defs>
    <radialGradient id="art-tile" cx=".4" cy=".28" r=".95"><stop offset="0" stop-color="#a1283d"/><stop offset=".55" stop-color="#6e0f1f"/><stop offset="1" stop-color="#36060f"/></radialGradient>
    <linearGradient id="art-brass" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f4de9c"/><stop offset=".5" stop-color="#b48b2e"/><stop offset="1" stop-color="#e3c374"/></linearGradient>
    <radialGradient id="art-glow"><stop offset="0" stop-color="${glow}" stop-opacity=".7"/><stop offset=".55" stop-color="${glow}" stop-opacity=".22"/><stop offset="1" stop-color="${glow}" stop-opacity="0"/></radialGradient>
    <linearGradient id="art-bolt" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c9f9fd"/><stop offset=".5" stop-color="#46e0ee"/><stop offset="1" stop-color="#14b8c8"/></linearGradient>
  </defs>
  <g transform="translate(${(1024 - tile) / 2} ${(1024 - tile) / 2}) scale(${tile / 1024})">
    <rect width="1024" height="1024" rx="230" fill="url(#art-tile)"/>
    <rect x="35" y="35" width="954" height="954" rx="197" fill="none" stroke="url(#art-brass)" stroke-width="30"/>
    <circle cx="490" cy="510" r="440" fill="url(#art-glow)"/>
    ${art}
  </g>
</svg>`;

(async () => {
  const icon = [standing('wK') + bolt(), POWER];
  const jobs = [['build/icon.png', html(icon, 1024)], ['build/icon-mac.png', html(icon, 1024, 824)]];
  for (const { id } of LIST) {
    if (!ART[id]) throw new Error('no picture for the achievement ' + id);
    jobs.push([`dist/steam/achievements/${id}.png`, html(ART[id], 256)], [`dist/steam/achievements/${id}_locked.png`, html(ART[id], 256, 1024, true)]);
  }
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1024, height: 1024 }, deviceScaleFactor: 1 });
  for (const [file, content] of jobs) {
    const to = path.join(DESKTOP, file);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    await page.setContent(content);
    await page.locator('#art').screenshot({ path: to, omitBackground: true });
  }
  await browser.close();
  console.log('make-art: wrote the app icons to build/ and ' + LIST.length + ' achievement pictures, each with a locked one, to dist/steam/achievements/');
})().catch((e) => { console.error(e); process.exit(1); });
