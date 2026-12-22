// Makes the pictures for the Steam store page and library in dist/steam/store/ (STORE.md says where each one goes): the
// capsules and library pictures from the game's own art (art.js), and the screenshots from the game itself.
// Run: npm run make-store   (it refreshes app/ first)
'use strict';
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { chromium, POWER, piece, standing, bolt, tile, defs, html } = require('./art.js');
const E = require('../../engine.js')();
const { build } = require('../package.json');

const DESKTOP = path.resolve(__dirname, '..');
const OUT = path.join(DESKTOP, 'dist/steam/store');

/* ---------- title ---------- */
const WORDS = build.productName.toUpperCase().split(' ');
const CSS = `@font-face{font-family:Cinzel;font-weight:700;src:url(data:font/woff2;base64,${fs.readFileSync(path.join(DESKTOP, 'fonts/cinzel-700-latin.woff2'), 'base64')})}`;
let ink = []; // how far each word's letters reach from its starting point, at 1000 px (measured in the browser)

// The logo: one word a line in the game's heading font, every line `width` px wide, the top left at x, y.
function title(x, y, width) {
  const gap = .06 * width;
  let lines = '', top = y;
  for (const { word, left, right, up, down } of ink) {
    const size = width / (left + right) * 1000, base = top + up * size / 1000;
    lines += `<text x="${x + left * size / 1000}" y="${base}" font-size="${size}" stroke-width="${.06 * size}">${word}</text>`;
    top = base + down * size / 1000 + gap;
  }
  return {
    height: top - gap - y,
    svg: `<filter id="st-shadow" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="${.01 * width}" stdDeviation="${.016 * width}" flood-color="#000" flood-opacity=".7"/></filter>
  <linearGradient id="st-title" x1="0" y1="0" x2="0" y2="1"><stop offset=".2" stop-color="#fff3c8"/><stop offset=".45" stop-color="#ecd394"/><stop offset=".74" stop-color="#cfa145"/></linearGradient>
  <g id="title" font-family="Cinzel" font-weight="700" fill="url(#st-title)" stroke="#1c0408" stroke-linejoin="round" paint-order="stroke" filter="url(#st-shadow)">${lines}</g>`,
  };
}

/* ---------- scene ---------- */
const BOX = 1.35; // a piece's picture is this many squares wide
const FEET = .866; // and stands this far down in it
const back = (i) => 'RNBQKBNR'[i + 4] || 'NBR'[((i % 3) + 3) % 3]; // Black's back row, going on past the corners

// Black's army across the board against the light, seen from behind the white king. The king stands at `feet` on a square
// that looks `square` px wide, `near` squares from the viewer; everything else gets its place and size from that. `beside`
// are white pieces on his row, `lit` the glowing squares, [right, away] from him. `dark` keeps a side calm for the title:
// [side, how far it is dark, where that ends], as parts of the picture. `king` false leaves him out.
function scene({ w, h, horizon, square, feet: [kx, ky], near = 1.6, beside = [], lit = LEAP, dark, king = true }) {
  const far = (j) => near / (near + j); // how much smaller things look j squares beyond the king
  const at = (i, j) => [kx + i * square * far(j), horizon + (ky - horizon) * far(j)];
  const cell = (i, j) => [[-.5, -.5], [.5, -.5], [.5, .5], [-.5, .5]].map(([a, b]) => at(i + a, j + b).map((v) => v.toFixed(1)).join()).join(' ');
  const on = (id, i, j) => { const [x, y] = at(i, j), box = BOX * square * far(j); return piece(id, x - box / 2, y - FEET * box, box); };
  const across = (j) => Math.ceil(Math.max(kx, w - kx) / (square * far(j))) + 1; // squares from the king to the picture's edge

  let floor = '', army = '';
  for (let j = -1; j < 15; j++) for (let i = -across(j + .5); i <= across(j + .5); i++) floor += `<polygon points="${cell(i, j)}" fill="${(i + j) & 1 ? '#96704a' : '#40190f'}"/>`;
  for (const [j, id] of [[5, back], [4, () => 'P']]) for (let i = -across(j); i <= across(j); i++) army += on('b' + id(i), i, j);
  const glowing = lit.map(([i, j]) => `<polygon points="${cell(i, j)}"/>`).join('');
  const box = BOX * square, s = box / 920;
  return `${defs()}<defs>
    <radialGradient id="st-sky" gradientUnits="userSpaceOnUse" cx="${kx}" cy="${horizon}" r="${.8 * w}"><stop offset="0" stop-color="#a1283d"/><stop offset=".5" stop-color="#4b0814"/><stop offset="1" stop-color="#1a0308"/></radialGradient>
    <radialGradient id="st-dawn"><stop offset="0" stop-color="#ff9a6a"/><stop offset=".45" stop-color="#e0604a" stop-opacity=".75"/><stop offset="1" stop-color="#a1283d" stop-opacity="0"/></radialGradient>
    <linearGradient id="st-haze" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5a0d1a" stop-opacity=".95"/><stop offset=".2" stop-color="#3a0810" stop-opacity=".6"/><stop offset=".65" stop-color="#1a0308" stop-opacity=".25"/></linearGradient>
    <radialGradient id="st-edges" gradientUnits="userSpaceOnUse" cx="${kx}" cy="${.55 * h}" r="${.85 * w}"><stop offset=".4" stop-color="#0d0104" stop-opacity="0"/><stop offset="1" stop-color="#0d0104" stop-opacity=".85"/></radialGradient>
    ${dark ? `<linearGradient id="st-dark" x1="0" y1="0" ${dark[0] === 'top' ? 'x2="0" y2="1"' : 'x2="1" y2="0"'}><stop offset="0" stop-color="#1a0308" stop-opacity=".9"/><stop offset="${dark[1]}" stop-color="#1a0308" stop-opacity=".78"/><stop offset="${dark[2]}" stop-color="#1a0308" stop-opacity="0"/></linearGradient>` : ''}
    <filter id="st-blur" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${.05 * square}"/></filter>
    <filter id="st-spark" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="14"/></filter>
    <filter id="st-shade"><feColorMatrix values=".3 0 0 0 0  0 .22 0 0 0  0 0 .24 0 0  0 0 0 1 0"/></filter>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#st-sky)"/>
  <ellipse cx="${kx}" cy="${horizon}" rx="${.95 * w}" ry="${.3 * h}" fill="url(#st-dawn)"/>
  <rect y="${horizon}" width="${w}" height="${h - horizon}" fill="#6b4530"/>${floor}
  <rect y="${horizon}" width="${w}" height="${h - horizon}" fill="url(#st-haze)"/>
  <g fill="${POWER}" fill-opacity=".8" filter="url(#st-blur)">${glowing}</g>
  <g fill="${POWER}" fill-opacity=".45" stroke="#c9f9fd" stroke-opacity=".9" stroke-width="${.012 * square}">${glowing}</g>
  <g filter="url(#st-shade)">${army}</g>${beside.map(([id, i]) => on(id, i, 0)).join('')}
  <rect width="${w}" height="${h}" fill="url(#st-edges)"/>${dark ? `<rect width="${w}" height="${h}" fill="url(#st-dark)"/>` : ''}
  ${king ? `<circle cx="${kx + 22 * s}" cy="${ky - 335 * s}" r="${440 * s}" fill="url(#art-glow)"/>
  <g transform="translate(${kx - 468 * s} ${ky - (48 + FEET * 920) * s}) scale(${s})">${standing('wK')}<g filter="url(#st-spark)">${bolt(POWER)}</g>${bolt()}</g>` : ''}`;
}
// The king with his bolt reaches from 248 to the left of his feet to 456 to the right (at 920 px): how far to shift him so
// that both together stand in the middle.
const LEAN = 104 / 920, SPAN = 704 / 920;
// the squares a knight's jump from the king and a few beyond, glowing as the game marks a power's targets
const LEAP = [[-2, 1], [2, 1], [-1, 2], [1, 2], [0, 3], [-3, 3], [3, 3]];

/* ---------- pictures ---------- */
// title on the left, king on the right
function wide(w, h) {
  const width = .5 * w, t = title(.052 * w, 0, width);
  const lit = LEAP.filter(([i]) => i > 0); // none behind the title
  return scene({ w, h, horizon: .37 * h, square: .66 * h, feet: [.72 * w, .94 * h], lit, dark: ['left', .54, .74] }) + title(.052 * w, (h - t.height) / 2, width).svg;
}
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
  const show = async (svg) => { await page.setContent(html(svg, CSS)); await page.evaluate(() => document.fonts.load('700 100px Cinzel')); };
  await show('');
  ink = await page.evaluate((words) => {
    const c = document.createElement('canvas').getContext('2d');
    c.font = '700 1000px Cinzel';
    return words.map((word) => { const m = c.measureText(word); return { word, left: m.actualBoundingBoxLeft, right: m.actualBoundingBoxRight, up: m.actualBoundingBoxAscent, down: m.actualBoundingBoxDescent }; });
  }, WORDS);
  for (const [file, w, height, draw] of PICTURES) {
    const h = height || Math.ceil(title(28, 28, w - 56).height + 56);
    await page.setViewportSize({ width: w, height: h });
    await show(`<svg id="art" style="display:block" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${draw(w, h)}</svg>`);
    await page.screenshot({ path: path.join(OUT, file), omitBackground: CLEAR.includes(file), ...(file.endsWith('.jpg') && { quality: 95 }) });
  }
  await page.close();
}

/* ---------- screenshots ---------- */
// Whole games from the first move, as the squares each action names: a move from-to, a Leap from-over-to, a Convert or a
// Cannon from-target.
const GAMES = {
  leap: 'b1c3 g8f6 leap:c3e4f6 e7f6 g1f3 b8c6 e2e4 f8d6 f1d3 leap:c6b4d3 c2d3 e8g8 f3d4 d8e8 d1c2 charge:f6f4 e1f1 b7b5 h2h4 c8a6 f1g1 a6b7 c2c3 b5b4 c3b3 a8b8',
  cannon: 'b1c3 b8c6 g1f3 leap:c6e5f3 e2f3 g8f6 f1c4 e7e5 e1g1 f8c5 f1e1 c5e7 c3b5 h8f8 c4d3 d7d6 cannon:e1e5 g7g5 b5c3 leap:f6e4c3 d2c3 h7h6 e1e3 charge:d6d4',
  pierce: 'g1f3 b8c6 e2e3 g8f6 d2d3 e7e5 b1c3 f8e7 d3d4 e8g8 f3e5 leap:f6g4e5 d4e5 e7g5 f2f4 convert:g5f4 e3f4 g5h4 e1e2 c6a5 b2b3 f8e8 d1d5 a5c6 d5e4 d7d5',
  mate: 'g1f3 g8f6 e2e3 d7d6 b1c3 b8a6 leap:c3e2d4 f6d5 c2c3 d5c3 b2c3 f7f6 f1b5 d8d7 b5d7 e8d7 leap:f3e5f7 d7e8 d1h5 revive:e8d7 leap:d4f5g7 f8g7 leap:f7g5e6',
  convert: 'g1f3 d7d5 f3g5 c8e6 b1c3 g8f6 g5e6 f7e6 d2d4 b8c6 e2e3 c6a5 f1b5 e8f7 a1b1 f7g8 revive:e1e2 c7c6 b5d3 revive:g8f7 e1g1 a5c4 e2g3 b7b5 d3c4 leap:f6e4c3',
  revive: 'g1f3 g8f6 d2d4 f6d5 d1d2 b8c6 b1a3 a8b8 h2h3 d7d6 c2c4 leap:c6e5f3 e2f3 d5f6 d2d3 f6h5 c1f4 h5f4 d3b3 a7a6 b3a4 revive:e8d7 a4b4 f4g2 e1d2 g2f4',
  friends: 'b1c3 b8c6 g1f3 g8f6 d2d3 leap:c6e5f3 e2f3 d7d6 leap:c3d5f4 leap:f6h5f4 c1f4 c8f5 d1b1 a8b8 f1e2 d6d5 e1g1 d5d4 f1d1 a7a6 revive:g1f1 e7e6 f1g3 f5g6 g3e4 f8e7 b1c1 e8d7 f4e5 f7f6',
};
// What to click in each game. `at`: catch the power's effect this many ms after the last click.
const SHOTS = {
  '1_leap': { game: 'leap', click: ['#sq-d4', '#btn-use'] },
  '2_cannon': { game: 'cannon', level: 'medium', click: ['#sq-e3', '#btn-use', '#sq-e7'], at: 200 },
  '3_pierce': { game: 'pierce', click: ['#sq-e4', '#btn-use', '#sq-e8'], at: 300 },
  '4_checkmate': { game: 'mate', level: 'medium' },
  '5_convert': { game: 'convert', click: ['#sq-c4', '#btn-use'] },
  '6_revive': { game: 'revive', click: ['#sq-d2', '#btn-use'] },
  '7_two_players': { game: 'friends', mode: 'local', theme: 'light', click: ['#sq-e4'] },
};

function play(moves) {
  const states = [E.newGame()];
  for (const m of moves.split(' ')) {
    const [t, squares] = m.includes(':') ? m.split(':') : ['move', m], sq = squares.match(/../g).map(E.sq), s = states[states.length - 1];
    const a = E.actionsFrom(s, sq[0]).find((x) => x.t === t && (x.target ?? x.to) === sq[sq.length - 1] && (t !== 'leap' || x.mid === sq[1]));
    if (!a) throw new Error('not a legal action: ' + m);
    states.push(E.apply(s, a));
  }
  return states;
}

// 1920 by 1080, drawn a quarter larger than normal so the words stay readable in the store.
async function takeShot(browser, file, { game, mode = 'bot', level = 'hard', theme = '', click = [], at }) {
  const ctx = await browser.newContext({ viewport: { width: 1536, height: 864 }, deviceScaleFactor: 1.25 });
  const page = await ctx.newPage();
  const save = JSON.stringify({ v: 2, mode, settings: { diff: level, sideChoice: 'w', human: 'w' }, history: play(GAMES[game]).map((s) => E.encode(s)), online: null });
  await page.clock.install();
  await page.addInitScript(([g, t]) => { localStorage.setItem('powerchess.v1', g); if (t) localStorage.setItem('powerchess.theme', t); }, [save, theme]);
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
