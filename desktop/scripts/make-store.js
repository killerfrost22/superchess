// Makes the pictures for the Steam store page and library in dist/steam/store/ (STORE.md says where each one goes): the
// capsules and library pictures from the game's own art (art.js), and the screenshots from the game itself.
// Run: npm run make-store   (it refreshes app/ first)
'use strict';
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { chromium, standing, bolt, tile, defs, html, TITLE_CSS, measureTitle, title, scene, wide, BOX, LEAN, SPAN, LEAP } = require('./art.js');
const { save } = require('./games.js');

const DESKTOP = path.resolve(__dirname, '..');
const OUT = path.join(DESKTOP, 'dist/steam/store');

/* ---------- pictures ---------- */
// title above, king below
function tall(w, h) {
  const t = title(.08 * w, .05 * h, .84 * w), feet = .945 * h;
  const box = Math.min((feet - .05 * h - t.height - .045 * h) / .774, .9 * w / SPAN);
  return scene({ w, h, horizon: .5 * h, square: box / BOX, feet: [.5 * w - LEAN * box, feet], dark: ['top', .4, .56] }) + t.svg;
}
// No words, the king in the part Steam never cuts off, and the left kept calm for the logo.
const hero = (w, h) => scene({
  w, h, horizon: .4 * h, square: .478 * h, feet: [.5 * w - LEAN * BOX * .478 * h, .847 * h],
  beside: [['wB', 1], ['wN', 2], ['wR', 3]], lit: LEAP.filter(([i]) => i > -1), dark: ['left', .3, .5],
});
const backdrop = (w, h) => scene({ w, h, horizon: .4 * h, square: .6 * h, feet: [.5 * w, .94 * h], king: false }) + `<rect width="${w}" height="${h}" fill="#1a0308" fill-opacity=".55"/>`;
// Steam shows this one as small as 120 by 45: bolt and title, as large as they go
function small(w, h) {
  const t1 = title(0, 0, 1), width = .95 * w / (1.04 + t1.height * 17.4 / 29.6), t = title(0, 0, width), k = t.height / 29.6;
  const x = .025 * w, y = (h - t.height) / 2;
  return `${defs()}<radialGradient id="st-velvet" cx=".35" cy=".2" r="1"><stop offset="0" stop-color="#7d1527"/><stop offset=".55" stop-color="#4b0814"/><stop offset="1" stop-color="#24040b"/></radialGradient>
  <rect width="${w}" height="${h}" fill="url(#st-velvet)"/>
  <path transform="translate(${x - 15.4 * k} ${y - 9.2 * k}) scale(${k})" d="M26.8 9.2 15.4 26.4h7.4L20.4 38.8l12.4-18.1h-7.6z" fill="url(#art-bolt)" stroke="#04262a" stroke-width="1.4" stroke-linejoin="round" paint-order="stroke"/>
  ${title(.975 * w - width, y, width).svg}`;
}
const icon = (corner) => (w, h) => `${defs()}<g transform="scale(${w / 1024} ${h / 1024})">${tile(standing('wK') + bolt(), corner)}</g>`;

// [file, width, height, picture]; no height: as tall as the title. Sizes: https://partner.steamgames.com/doc/store/assets
const PICTURES = [
  ['header_capsule.png', 920, 430, wide],
  ['small_capsule.png', 462, 174, small],
  ['main_capsule.png', 1232, 706, wide],
  ['vertical_capsule.png', 748, 896, tall],
  ['page_background.png', 1438, 810, backdrop],
  ['library_capsule.png', 600, 900, tall],
  ['library_header.png', 920, 430, wide],
  ['library_hero.png', 3840, 1240, hero],
  ['library_logo.png', 1280, 0, (w) => title(28, 28, w - 56).svg],
  ['shortcut_icon.png', 512, 512, icon()],
  ['app_icon.jpg', 184, 184, icon(0)],
];
const CLEAR = ['library_logo.png', 'shortcut_icon.png']; // see-through where nothing is drawn

async function drawPictures(browser) {
  const page = await browser.newPage();
  const show = async (svg) => { await page.setContent(html(svg, TITLE_CSS)); await page.evaluate(() => document.fonts.load('700 100px Cinzel')); };
  await measureTitle(page);
  for (const [file, w, height, draw] of PICTURES) {
    const h = height || Math.ceil(title(28, 28, w - 56).height + 56);
    await page.setViewportSize({ width: w, height: h });
    await show(`<svg id="art" style="display:block" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${draw(w, h)}</svg>`);
    await page.screenshot({ path: path.join(OUT, file), omitBackground: CLEAR.includes(file), ...(file.endsWith('.jpg') && { quality: 95 }) });
  }
  await page.close();
}

/* ---------- screenshots ---------- */
// What to click in each game (games.js). `at`: catch the power's effect this many ms after the last click.
const SHOTS = {
  '1_leap': { game: 'leap', click: ['#sq-d4', '#btn-use'] },
  '2_cannon': { game: 'cannon', level: 'medium', click: ['#sq-e3', '#btn-use', '#sq-e7'], at: 200 },
  '3_pierce': { game: 'pierce', click: ['#sq-e4', '#btn-use', '#sq-e8'], at: 300 },
  '4_checkmate': { game: 'mate', level: 'medium' },
  '5_convert': { game: 'convert', click: ['#sq-c4', '#btn-use'] },
  '6_revive': { game: 'revive', click: ['#sq-d2', '#btn-use'] },
  '7_two_players': { game: 'friends', mode: 'local', theme: 'light', click: ['#sq-e4'] },
};

// 1920 by 1080, drawn a quarter larger than normal so the words stay readable in the store.
async function takeShot(browser, file, { game, mode = 'bot', level = 'hard', theme = '', click = [], at }) {
  const ctx = await browser.newContext({ viewport: { width: 1536, height: 864 }, deviceScaleFactor: 1.25 });
  const page = await ctx.newPage();
  await page.clock.install();
  // the game and theme where the page saves them, and the tab marked as having shown the opening titles
  await page.addInitScript(([g, t]) => { localStorage.setItem('powerchess.v1', g); if (t) localStorage.setItem('powerchess.theme', t); sessionStorage.setItem('powerchess.intro', '1'); }, [save(game, { mode, level }), theme]);
  await page.goto(pathToFileURL(path.join(DESKTOP, 'app/index.html')).href + '?shell=desktop');
  await page.waitForFunction(() => document.fonts.size > 0);
  await page.evaluate(() => document.fonts.ready);
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  for (const c of click) await page.click(c);
  if (at) await page.clock.runFor(at); else await page.mouse.move(4, 500);
  await page.evaluate((ms) => {
    for (const a of document.getAnimations()) {
      if (ms || a.effect.getComputedTiming().endTime === Infinity) { a.pause(); a.currentTime = ms || 0; } else a.finish();
    }
  }, at);
  await page.screenshot({ path: path.join(OUT, 'screenshots', file + '.png') });
  await ctx.close();
}

(async () => {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
  const browser = await chromium.launch();
  await drawPictures(browser);
  for (const [file, shot] of Object.entries(SHOTS)) await takeShot(browser, file, shot);
  await browser.close();
  console.log('make-store: wrote ' + PICTURES.length + ' pictures to dist/steam/store/ and ' + Object.keys(SHOTS).length + ' screenshots to dist/steam/store/screenshots/');
})().catch((e) => { console.error(e); process.exit(1); });
