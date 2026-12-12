// Throwaway generator: writes the piece sprite <svg> block into ui.html between markers.
const fs = require('fs');
const FILE = require('path').join(__dirname, '..', 'ui.html');

const BASE = 'M23 85.5C21.3 85.5 20.6 84.4 21 82.9L22.2 78.6C22.7 76.9 24 76 25.8 76H74.2C76 76 77.3 76.9 77.8 78.6L79 82.9C79.4 84.4 78.7 85.5 77 85.5Z';
const RING = 'M28.5 77C28.5 73.4 31.2 71 34.6 71H65.4C68.8 71 71.5 73.4 71.5 77Z';
const COLLAR = 'M36.2 52.6C36.2 49.6 38.5 47.9 41.8 47.9H58.2C61.5 47.9 63.8 49.6 63.8 52.6S61.5 57.2 58.2 57.2H41.8C38.5 57.2 36.2 55.6 36.2 52.6Z';
const ROYAL_BODY = 'M33 72C35.6 64.2 40 58 41.4 52H58.6C60 58 64.4 64.2 67 72Z';
function circle(cx, cy, r) { return `M${cx - r} ${cy}A${r} ${r} 0 1 1 ${cx + r} ${cy}A${r} ${r} 0 1 1 ${cx - r} ${cy}Z`; }

const PIECES = {
  P: {
    parts: [
      'M25 85.5C23.4 85.5 22.7 84.4 23.1 82.9L24.2 78.7C24.7 77 26 76 27.8 76H72.2C74 76 75.3 77 75.8 78.7L76.9 82.9C77.3 84.4 76.6 85.5 75 85.5Z',
      'M31 77C32.4 67.4 37.4 59.8 43.4 54.6H56.6C62.6 59.8 67.6 67.4 69 77Z',
      'M36.4 55.3C36.4 52.1 38.9 50.3 42.4 50.3H57.6C61.1 50.3 63.6 52.1 63.6 55.3S61.1 59.8 57.6 59.8H42.4C38.9 59.8 36.4 58.4 36.4 55.3Z',
      circle(50, 37.4, 13.6)
    ],
    details: ''
  },
  N: {
    parts: [
      BASE,
      RING,
      'M33.2 72C32.6 64.2 35.6 58.4 41.8 53.4C36.4 55.4 30.4 58.6 25.4 59.2C20.4 59.8 16.2 56.4 16.6 51.8C16.9 48.2 19.6 45.8 22.8 43.1C27.9 38.6 31.4 32.1 35.4 25.6L37 14.6L43.2 21L46.8 13.8L50.6 21.4C62.6 22.6 71.6 32.2 73.2 46.2C74.4 56.2 71.8 64.4 70.6 72Z'
    ],
    details: '<path d="M29.6 34.4C31.1 32.2 34.2 31.6 36.4 32.8C34.6 34.9 31.8 35.5 29.6 34.4Z" fill="currentColor" stroke-width="1.6"/>' +
      '<path d="M19.4 50.6C20.4 49.5 22.2 49.6 22.8 50.9" fill="none"/>' +
      '<path d="M41.8 53.4C43.2 47.6 41.4 43.2 37.4 40.4" fill="none"/>' +
      '<path d="M50.4 22.6C61.2 25.6 67.4 34.8 67.8 46.6C68.2 55.8 66 63.8 65.2 70.6" fill="none"/>' +
      '<path d="M56.6 25.8L60.8 23.4M62.4 30.6L67.2 28.8M65.8 37L70.8 36M67.6 44L72.4 44M67.6 51.4L72.6 52.6M66.8 58.8L71.4 60.6" fill="none"/>'
  },
  B: {
    parts: [
      BASE,
      RING,
      'M34 72.4C36.6 66 41 61 43 56.4H57C59 61 63.4 66 66 72.4Z',
      'M50 17.6C58.6 24 66.6 33.6 66.6 42.6C66.6 50.2 59.6 54.6 50 54.6C40.4 54.6 33.4 50.2 33.4 42.6C33.4 33.6 41.4 24 50 17.6Z',
      circle(50, 14.4, 4.8),
      'M37.4 56.6C37.4 53.6 39.7 52 43 52H57C60.3 52 62.6 53.6 62.6 56.6S60.3 61.2 57 61.2H43C39.7 61.2 37.4 59.6 37.4 56.6Z'
    ],
    details: '<path d="M57.8 27.2L48.6 41" fill="none" stroke-width="3.4"/>'
  },
  R: {
    parts: [
      BASE,
      RING,
      'M33.6 72L36.2 41.5H63.8L66.4 72Z',
      'M30.8 43.6C30.8 41 32.6 39.4 35.2 39.4H64.8C67.4 39.4 69.2 41 69.2 43.6Z',
      'M28.4 40.4V21.4C28.4 20.3 29.3 19.4 30.4 19.4H37C38.1 19.4 39 20.3 39 21.4V26.2H44.7V21.4C44.7 20.3 45.6 19.4 46.7 19.4H53.3C54.4 19.4 55.3 20.3 55.3 21.4V26.2H61V21.4C61 20.3 61.9 19.4 63 19.4H69.6C70.7 19.4 71.6 20.3 71.6 21.4V40.4Z'
    ],
    details: '<path d="M35.6 53.4H64.4M34.8 63.2H65.2M50 43.8V53.4M42.6 53.4V63.2M57.4 53.4V63.2M50 63.2V71" fill="none" stroke-width="1.8"/>' +
      '<path d="M28.6 32.6H71.4" fill="none" stroke-width="1.8"/>'
  },
  Q: {
    parts: [
      BASE,
      RING,
      ROYAL_BODY,
      'M35 52.4L23.6 24.6L36.4 37.6L37.8 18.6L45.4 34.6L50 14.6L54.6 34.6L62.2 18.6L63.6 37.6L76.4 24.6L65 52.4Z',
      [circle(23.6, 24.6, 3.7), circle(37.8, 18.6, 3.7), circle(50, 14.6, 3.9), circle(62.2, 18.6, 3.7), circle(76.4, 24.6, 3.7)].join(''),
      COLLAR
    ],
    details: '<path d="M34 45.6C44.4 43 55.6 43 66 45.6" fill="none" stroke-width="2"/>'
  },
  K: {
    parts: [
      BASE,
      RING,
      ROYAL_BODY,
      'M47.2 36V21H42V15.4H47.2V9.2H52.8V15.4H58V21H52.8V36Z',
      'M34.6 52.4C30.4 45 29.4 36.4 34.4 31.8C38.8 27.8 45.4 29.2 50 34.8C54.6 29.2 61.2 27.8 65.6 31.8C70.6 36.4 69.6 45 65.4 52.4Z',
      COLLAR
    ],
    details: '<path d="M34 45.6C44.4 43 55.6 43 66 45.6M50 35.4V44" fill="none" stroke-width="2"/>'
  }
};

const COLORS = {
  w: { fill: 'url(#pg-w)', shade: '#7d5c33', shadeOp: 0.36, light: '#ffffff', lightOp: 0.95, line: '#3b2416', detail: '#3b2416' },
  b: { fill: 'url(#pg-b)', shade: '#000000', shadeOp: 0.5, light: '#f1b27a', lightOp: 0.9, line: '#0b0706', detail: '#d29a64' }
};

let defs = '';
defs += '<linearGradient id="pg-w" gradientUnits="userSpaceOnUse" x1="24" y1="10" x2="76" y2="88"><stop offset="0" stop-color="#fffef8"/><stop offset=".5" stop-color="#f5e7c9"/><stop offset="1" stop-color="#d9bd8d"/></linearGradient>';
defs += '<linearGradient id="pg-b" gradientUnits="userSpaceOnUse" x1="24" y1="10" x2="76" y2="88"><stop offset="0" stop-color="#5a443c"/><stop offset=".45" stop-color="#2d211d"/><stop offset="1" stop-color="#130d0c"/></linearGradient>';
defs += '<radialGradient id="pg-cast"><stop offset="0" stop-color="#000" stop-opacity=".46"/><stop offset=".55" stop-color="#000" stop-opacity=".2"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>';
const MB = 'maskUnits="userSpaceOnUse" x="-10" y="-10" width="120" height="120"';
for (const [k, p] of Object.entries(PIECES)) {
  p.parts.forEach((d, i) => {
    const id = `s-${k}${i}`;
    defs += `<path id="${id}" d="${d}"/>`;
    defs += `<mask id="m-${k}${i}" ${MB}><use href="#${id}" fill="#fff"/><use href="#${id}" fill="#000" transform="translate(-5.5 -5)"/></mask>`;
    defs += `<mask id="h-${k}${i}" ${MB}><use href="#${id}" fill="#fff"/><use href="#${id}" fill="#000" transform="translate(2.8 2.8)"/></mask>`;
  });
  if (p.details) defs += `<g id="d-${k}" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2">${p.details}</g>`;
}

let symbols = '';
for (const c of ['w', 'b']) {
  const C = COLORS[c];
  for (const [k, p] of Object.entries(PIECES)) {
    let s = `<symbol id="p-${c}${k}" viewBox="0 0 100 100">`;
    s += '<ellipse cx="53" cy="86.6" rx="32" ry="5.8" fill="url(#pg-cast)"/>';
    p.parts.forEach((d, i) => {
      const id = `s-${k}${i}`;
      s += `<use href="#${id}" fill="${C.fill}"/>`;
      s += `<use href="#${id}" fill="${C.shade}" fill-opacity="${C.shadeOp}" mask="url(#m-${k}${i})"/>`;
      s += `<use href="#${id}" fill="${C.light}" fill-opacity="${C.lightOp}" mask="url(#h-${k}${i})"/>`;
      s += `<use href="#${id}" fill="none" stroke="${C.line}" stroke-width="2.6" stroke-linejoin="round"/>`;
    });
    if (p.details) s += `<use href="#d-${k}" stroke="${C.detail}" color="${C.detail}"/>`;
    s += '</symbol>';
    symbols += s;
  }
}

const block = `<!--sprites:start-->\n<svg class="sprites" aria-hidden="true" focusable="false"><defs>${defs}</defs>${symbols}</svg>\n<!--sprites:end-->`;
let html = fs.readFileSync(FILE, 'utf8');
const re = /<!--sprites:start-->[\s\S]*?<!--sprites:end-->/;
if (!re.test(html)) throw new Error('markers not found');
html = html.replace(re, block);
fs.writeFileSync(FILE, html);
console.log('sprites written:', block.length, 'bytes');
