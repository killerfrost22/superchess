// Draws the app icon and the achievement pictures from the game's own art (art.js).
//   build/icon.png, build/icon-mac.png   the app icon, 1024 px. The Mac one keeps to Apple's icon grid (824 px, centred).
//                                        electron-builder makes the .ico and .icns from them.
//   dist/steam/achievements/<ID>.png     one per achievement, 256 px, and <ID>_locked.png in grey for before it is earned
// The icons are committed. Run again after changing the pieces: npm run make-art
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium, POWER, BRASS, piece, standing, bolt, tile, defs, html } = require('./art.js');
const { LIST } = require('../steam/achievements.js');

const DESKTOP = path.resolve(__dirname, '..');
const fallen = (id) => `<g transform="rotate(90 512 512)">${piece(id, 92, 72, 840)}</g>`;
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

// A `size` px wide picture with a tile of `side` px (of 1024) in its middle.
const picture = ([art, glow], size, side = 1024, locked = false) => html(`
<svg id="art" width="${size}" height="${size}" viewBox="0 0 1024 1024"${locked ? ' style="filter:grayscale(1) brightness(.6)"' : ''}>
  ${defs(glow)}
  <g transform="translate(${(1024 - side) / 2} ${(1024 - side) / 2}) scale(${side / 1024})">
    ${tile(art)}
  </g>
</svg>`);

(async () => {
  const icon = [standing('wK') + bolt(), POWER];
  const jobs = [['build/icon.png', picture(icon, 1024)], ['build/icon-mac.png', picture(icon, 1024, 824)]];
  for (const { id } of LIST) {
    if (!ART[id]) throw new Error('no picture for the achievement ' + id);
    jobs.push([`dist/steam/achievements/${id}.png`, picture(ART[id], 256)], [`dist/steam/achievements/${id}_locked.png`, picture(ART[id], 256, 1024, true)]);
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
