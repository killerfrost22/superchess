// What the pictures are drawn from (make-art.js, make-store.js, make-trailer.js): the game's own pieces and crest in
// ui.html, the app icon's tile, colours and bolt, and the store's title and scene.
'use strict';
const fs = require('fs');
const path = require('path');
// Reuse the root's Playwright, as test.js does.
const { chromium } = require(path.resolve(__dirname, '../../node_modules/playwright'));
const { build } = require('../package.json');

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

/* ---------- title ---------- */
const WORDS = build.productName.toUpperCase().split(' ');
// the game's heading font, for the pages that show the title: html(svg, TITLE_CSS)
const TITLE_CSS = `@font-face{font-family:Cinzel;font-weight:700;src:url(data:font/woff2;base64,${fs.readFileSync(path.resolve(__dirname, '../fonts/cinzel-700-latin.woff2'), 'base64')})}`;
let ink = []; // how far each word's letters reach from its starting point, at 1000 px (measured in the browser)

// Measures the title's letters on `page`; title() needs this first.
async function measureTitle(page) {
  await page.setContent(html('', TITLE_CSS));
  await page.evaluate(() => document.fonts.load('700 100px Cinzel'));
  ink = await page.evaluate((words) => {
    const c = document.createElement('canvas').getContext('2d');
    c.font = '700 1000px Cinzel';
    return words.map((word) => { const m = c.measureText(word); return { word, left: m.actualBoundingBoxLeft, right: m.actualBoundingBoxRight, up: m.actualBoundingBoxAscent, down: m.actualBoundingBoxDescent }; });
  }, WORDS);
}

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

// Title on the left, king on the right. `line`, if any, goes under the title in the same letters, smaller.
function wide(w, h, line = '') {
  const width = .5 * w, t = title(.052 * w, 0, width), size = .066 * h, gap = .05 * h;
  const lit = LEAP.filter(([i]) => i > 0); // none behind the title
  const top = (h - t.height - (line ? gap + size : 0)) / 2;
  return scene({ w, h, horizon: .37 * h, square: .66 * h, feet: [.72 * w, .94 * h], lit, dark: ['left', .54, .74] }) + title(.052 * w, top, width).svg +
    (line ? `<text x="${.052 * w}" y="${top + t.height + gap + .7 * size}" font-family="Cinzel" font-weight="700" font-size="${size}" letter-spacing="${.04 * size}" fill="${BRASS}" filter="url(#st-shadow)">${line}</text>` : '');
}

module.exports = { chromium, POWER, BRASS, piece, standing, bolt, tile, defs, html, TITLE_CSS, measureTitle, title, scene, wide, BOX, LEAN, SPAN, LEAP };
