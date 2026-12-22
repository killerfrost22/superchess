// Draws the app icons from the game's own art: the white king and the crest's bolt on the crest's crimson and brass.
//   build/icon.png      1024 px, the tile fills the picture: Windows and Linux
//   build/icon-mac.png  1024 px, the tile on Apple's icon grid (824 px, centred): macOS
// electron-builder makes the .ico and .icns from them. Run again after changing the pieces: npm run make-icon
'use strict';
const fs = require('fs');
const path = require('path');
// Reuse the root's Playwright, as test.js does.
const { chromium } = require(path.resolve(__dirname, '../../node_modules/playwright'));

const OUT = path.resolve(__dirname, '../build');
const SIZE = 1024;
const ui = fs.readFileSync(path.resolve(__dirname, '../../ui.html'), 'utf8');
const sprites = /<svg class="sprites"[\s\S]*?<\/svg>/.exec(ui);
if (!sprites || !sprites[0].includes('id="p-wK"')) {
  console.error('make-icon: ui.html has no sprite sheet with the white king (#p-wK)');
  process.exit(1);
}

const page = (tile) => `<!doctype html><style>body{margin:0}.sprites{position:absolute;width:0;height:0}</style>${sprites[0]}
<svg id="icon" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">
  <defs>
    <radialGradient id="ic-tile" cx=".4" cy=".28" r=".95"><stop offset="0" stop-color="#a1283d"/><stop offset=".55" stop-color="#6e0f1f"/><stop offset="1" stop-color="#36060f"/></radialGradient>
    <linearGradient id="ic-brass" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f4de9c"/><stop offset=".5" stop-color="#b48b2e"/><stop offset="1" stop-color="#e3c374"/></linearGradient>
    <radialGradient id="ic-glow"><stop offset="0" stop-color="#46e0ee" stop-opacity=".7"/><stop offset=".55" stop-color="#46e0ee" stop-opacity=".22"/><stop offset="1" stop-color="#46e0ee" stop-opacity="0"/></radialGradient>
    <linearGradient id="ic-bolt" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c9f9fd"/><stop offset=".5" stop-color="#46e0ee"/><stop offset="1" stop-color="#14b8c8"/></linearGradient>
  </defs>
  <g transform="translate(${(SIZE - tile) / 2} ${(SIZE - tile) / 2}) scale(${tile / SIZE})">
    <rect width="1024" height="1024" rx="230" fill="url(#ic-tile)"/>
    <rect x="35" y="35" width="954" height="954" rx="197" fill="none" stroke="url(#ic-brass)" stroke-width="30"/>
    <circle cx="470" cy="500" r="440" fill="url(#ic-glow)"/>
    <use href="#p-wK" x="8" y="48" width="920" height="920"/>
    <path transform="translate(432 292) scale(15)" d="M26.8 9.2 15.4 26.4h7.4L20.4 38.8l12.4-18.1h-7.6z" fill="url(#ic-bolt)" stroke="#04262a" stroke-width="1.7" stroke-linejoin="round" paint-order="stroke"/>
  </g>
</svg>`;

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const p = await browser.newPage({ viewport: { width: SIZE, height: SIZE }, deviceScaleFactor: 1 });
  for (const [file, tile] of [['icon.png', SIZE], ['icon-mac.png', 824]]) {
    await p.setContent(page(tile));
    await p.locator('#icon').screenshot({ path: path.join(OUT, file), omitBackground: true });
    console.log('make-icon: wrote build/' + file);
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
