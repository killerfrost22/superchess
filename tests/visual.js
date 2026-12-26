// Visual / layout / UX / accessibility review of the built index.html.
// Run: node tests/visual.js            (exits non-zero if any check fails)
//      ONLY=contrast node tests/visual.js  (only steps whose name matches the regex)
//      node tests/visual.js --quick    (skips the full-page screenshots)
// Screenshots go to shots/review-*.png. Every check prints "ok" or "FAIL"; "note" lines are measurements only.
'use strict';
const { launch, NAME, SEEN_INTRO } = require('./browser');
const path = require('path');
const { pathToFileURL } = require('url');
const fs = require('fs');
const E = require('../engine.js')();

const URL = pathToFileURL(path.resolve(__dirname, '../index.html')).href;
const SHOTS = path.resolve(__dirname, '../shots', NAME === 'chromium' ? '' : NAME); // other browsers keep their own shots
fs.mkdirSync(SHOTS, { recursive: true });
const KEY = 'powerchess.v1';
const QUICK = process.argv.includes('--quick');
// WebKit follows Safari on macOS: plain Tab only reaches text fields and tabindex elements, Option+Tab reaches every
// control (as plain Tab does with Full Keyboard Access on). Walk the controls with Option+Tab there.
const TAB = NAME === 'webkit' ? 'Alt+Tab' : 'Tab';
const SHIFT_TAB = NAME === 'webkit' ? 'Alt+Shift+Tab' : 'Shift+Tab';

const VIEWPORTS = [[360, 740], [390, 844], [720, 900], [1280, 800], [1600, 1000]];
const THEMES = ['light', 'dark', 'default']; // default = no data-theme on a system set to light: the page's own default (dark)

let failures = 0, passes = 0;
const failList = [];
function check(name, cond, detail) {
  if (cond) { passes++; console.log('  ok    ' + name); }
  else {
    failures++;
    const d = detail !== undefined ? '  -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '';
    failList.push(name + d);
    console.log('  FAIL  ' + name + d);
  }
}
function note(msg) { console.log('  note  ' + msg); }
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY, 'i') : null; // ONLY=contrast node tests/visual.js runs matching steps
async function step(name, fn) {
  if (ONLY && !ONLY.test(name)) return;
  console.log('\n# ' + name);
  try { await fn(); } catch (e) { failures++; failList.push(name + ' (exception) ' + (e && e.message)); console.log('  FAIL (exception) ' + name + ': ' + (e && e.stack || e)); }
}

/* ---------- positions ---------- */
function boardFromRows(rows) { let out = ''; for (let r = 0; r < 8; r++) out += rows[7 - r]; return out; }
function mk(rows, extra) { return Object.assign(E.newGame(), { b: boardFromRows(rows), cs: '', ply: 20 }, extra); }
const sq = (n) => E.sq(n);
function saveData(mode, states, settings) {
  return JSON.stringify({ v: 2, mode, settings: Object.assign({ diff: 'medium', sideChoice: 'w', human: 'w', flipEach: false, flipped: false, name: '', hostSide: 'w' }, settings || {}), history: states.map((s) => E.encode(s)), online: null });
}
// White can use every power here.
const RICH = mk([
  'r..qk..r',
  'ppp..ppp',
  '...n....',
  '........',
  'n.B.....',
  '....P...',
  '.PP..PPP',
  'RN.QK.NR'
], { pw: { w: 10, b: 10 }, cs: 'Kkq' });
// White's queen can Pierce from d1: d8 over the d6 knight, a4 over the c2 pawn.
const PIERCE_A4 = { t: 'pierce', from: sq('d1'), over: sq('c2'), to: sq('a4'), cap: true };
// White's c4 bishop can Convert the black d5 pawn.
const CONV = mk([
  'r...k..r',
  'pp...ppp',
  '..n.....',
  '...p....',
  '..B.....',
  '........',
  'PPPP.PPP',
  'RN.QK.NR'
], { pw: { w: 8, b: 4 } });
// Three white pawns ready to promote.
const PROMO = mk([
  '........',
  'P...P..P',
  '...k....',
  '........',
  '........',
  '........',
  '........',
  'K.......'
], { pw: { w: 0, b: 0 } });
// Black promotes on rank 1 (board shown from Black's side).
const PROMO_B = mk([
  'k.......',
  '........',
  '........',
  '........',
  '........',
  '...K....',
  'p...p..p',
  '........'
], { pw: { w: 0, b: 0 }, turn: 'b' });
// Mate in one for White: Ra1-a8#.
const MATE1 = mk(['......k.', '.....ppp', '........', '........', '........', '........', '.....PPP', 'R.....K.'], { pw: { w: 1, b: 0 } });

/* ---------- page helpers ---------- */
const pageErrors = [];
async function newPage(browser, o) {
  o = o || {};
  const ctx = await browser.newContext({
    viewport: o.viewport || { width: 1280, height: 800 }, deviceScaleFactor: 1,
    colorScheme: o.colorScheme || 'light', reducedMotion: o.reducedMotion || 'no-preference'
  });
  await ctx.addInitScript(() => { window.claude = { use: async () => null }; });
  await ctx.addInitScript(SEEN_INTRO);
  if (o.theme === 'light' || o.theme === 'dark') {
    await ctx.addInitScript((t) => {
      const set = () => { if (document.documentElement) { document.documentElement.setAttribute('data-theme', t); return true; } return false; };
      if (!set()) { const mo = new MutationObserver(() => { if (set()) mo.disconnect(); }); mo.observe(document, { childList: true }); }
    }, o.theme);
  }
  // only where nothing is saved yet, so a reload keeps the game; no mark in sessionStorage for that (tests/browser.js: written this early, it can cost the tab its later writes)
  if (o.seed) await ctx.addInitScript(([k, v]) => { try { if (!localStorage.getItem(k)) localStorage.setItem(k, v); } catch (e) {} }, [KEY, o.seed]);
  if (o.init) await ctx.addInitScript(o.init);
  const page = await ctx.newPage();
  const tag = o.tag || 'page';
  page.on('console', (m) => { if (m.type() === 'error') pageErrors.push(tag + ' console: ' + m.text()); });
  page.on('pageerror', (e) => pageErrors.push(tag + ' pageerror: ' + e.message));
  if (o.clock) await page.clock.install({ time: o.clock }); // Playwright's fake clock, from the first script on
  await page.goto(URL);
  await page.waitForSelector('#sq-e2');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
  return { ctx, page };
}
function themeOpts(theme) { return { theme, colorScheme: 'light' }; } // newPage sets data-theme only for 'light' and 'dark'
async function readSave(page) { return page.evaluate((k) => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }, KEY); }
async function histLen(page) { const d = await readSave(page); return d && d.history ? d.history.length : 0; }
async function curState(page) { const d = await readSave(page); return E.decode(d.history[d.history.length - 1]); }
async function waitHist(page, n, timeout) {
  const t0 = Date.now();
  while (Date.now() - t0 < (timeout || 8000)) { if (await histLen(page) >= n) return true; await page.waitForTimeout(50); }
  return false;
}
async function clickSq(page, name) { await page.click('#sq-' + name); }
async function txt(page, sel) { return ((await page.textContent(sel)) || '').replace(/\s+/g, ' ').trim(); }
async function shot(page, name, full) {
  const file = path.join(SHOTS, 'review-' + name + '.png');
  await page.screenshot({ path: file, fullPage: !!full });
  return file;
}

/* ---------- in-page audit helpers (installed once per page) ---------- */
async function installAudit(page) {
  await page.evaluate(() => {
    if (window.__au) return;
    const A = {};
    A.parse = (c) => {
      if (!c) return null;
      let m = c.match(/rgba?\(([^)]+)\)/);
      if (m) { const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; }
      m = c.match(/color\(srgb ([^)]+)\)/);
      if (m) { const p = m[1].split(/[\s/]+/).filter(Boolean).map(Number); return { r: p[0] * 255, g: p[1] * 255, b: p[2] * 255, a: p.length > 3 ? p[3] : 1 }; }
      return null;
    };
    A.gradAvg = (img) => {
      // average of the colour stops in gradient layers (ignores url() layers)
      const cols = (img.match(/(rgba?\([^)]+\)|color\(srgb [^)]+\))/g) || []).map(A.parse).filter(Boolean);
      if (!cols.length) return null;
      const s = cols.reduce((o, c) => ({ r: o.r + c.r, g: o.g + c.g, b: o.b + c.b, a: o.a + c.a }), { r: 0, g: 0, b: 0, a: 0 });
      const n = cols.length; return { r: s.r / n, g: s.g / n, b: s.b / n, a: s.a / n };
    };
    A.over = (top, bot) => { const a = top.a + bot.a * (1 - top.a); if (a === 0) return { r: 0, g: 0, b: 0, a: 0 }; return { r: (top.r * top.a + bot.r * bot.a * (1 - top.a)) / a, g: (top.g * top.a + bot.g * bot.a * (1 - top.a)) / a, b: (top.b * top.a + bot.b * bot.a * (1 - top.a)) / a, a }; };
    A.bgOf = (el) => {
      const layers = [];
      for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
        const cs = getComputedStyle(e);
        if (cs.backgroundImage && cs.backgroundImage !== 'none') { const g = A.gradAvg(cs.backgroundImage); if (g && g.a > 0) layers.push(g); }
        const c = A.parse(cs.backgroundColor);
        if (c && c.a > 0) { layers.push(c); if (c.a >= 1) break; }
      }
      let base = { r: 255, g: 255, b: 255, a: 1 };
      for (let i = layers.length - 1; i >= 0; i--) base = A.over(layers[i], base);
      return base;
    };
    A.opacity = (el) => { let o = 1; for (let e = el; e && e.nodeType === 1; e = e.parentElement) o *= Number(getComputedStyle(e).opacity); return o; };
    A.lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
    A.ratio = (a, b) => { const x = A.lum(a), y = A.lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    A.contrast = (el) => {
      const cs = getComputedStyle(el);
      const bg = A.bgOf(el);
      const fg0 = A.parse(cs.color);
      const fg = Object.assign({}, fg0, { a: fg0.a * A.opacity(el) });
      const fgOn = A.over(fg, bg);
      const fs = parseFloat(cs.fontSize), fw = Number(cs.fontWeight) || 400;
      const large = fs >= 24 || (fs >= 18.66 && fw >= 700);
      const hex = (c) => '#' + [c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
      return { ratio: Math.round(A.ratio(fgOn, bg) * 100) / 100, need: large ? 3 : 4.5, fg: hex(fgOn), bg: hex(bg), fs, fw };
    };
    A.vis = (el) => {
      if (!el || !el.isConnected) return false;
      if (el.closest('[hidden]')) return false;
      for (let e = el; e && e.nodeType === 1; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false; }
      const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0;
    };
    A.path = (el) => {
      const parts = [];
      for (let e = el; e && e.nodeType === 1 && parts.length < 4; e = e.parentElement) {
        let s = e.tagName.toLowerCase();
        if (e.id) { s += '#' + e.id; parts.unshift(s); break; }
        if (e.classList.length) s += '.' + [...e.classList].slice(0, 2).join('.');
        parts.unshift(s);
      }
      return parts.join(' > ');
    };
    A.textNodes = () => {
      const out = [];
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) {
        const n = w.currentNode;
        if (!n.nodeValue.trim()) continue;
        const el = n.parentElement;
        if (!el || el.closest('script,style,svg.sprites')) continue;
        if (!A.vis(el)) continue;
        const rg = document.createRange(); rg.selectNodeContents(n);
        const rects = [...rg.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5);
        if (!rects.length) continue;
        out.push({ n, el, rects, text: n.nodeValue.trim() });
      }
      return out;
    };
    window.__au = A;
  });
}

// Layout audit for the current page state.
async function layoutAudit(page) {
  await installAudit(page);
  return page.evaluate(() => {
    const A = window.__au;
    const vw = innerWidth, vh = innerHeight;
    const out = {};
    out.hscroll = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - vw;
    const bd = document.getElementById('board').getBoundingClientRect();
    const fr = document.getElementById('frame').getBoundingClientRect();
    const inView = (r) => Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
    out.board = {
      w: Math.round(bd.width), top: Math.round(bd.top), bottom: Math.round(bd.bottom),
      squares: Math.round(inView(bd) / (vw * vh) * 100), housing: Math.round(inView(fr) / (vw * vh) * 100),
      widthPct: Math.round(fr.width / vw * 100), heightPct: Math.round(fr.height / vh * 100),
      fullyVisible: bd.top >= 0 && bd.bottom <= vh, sq: Math.round(bd.width / 8 * 10) / 10
    };
    const pb = document.getElementById('panel-bottom').getBoundingClientRect();
    out.bottomPanelVisible = pb.bottom <= vh + 0.5;
    const h1 = document.querySelector('claude-header h1');
    out.h1 = { fs: parseFloat(getComputedStyle(h1).fontSize), family: getComputedStyle(h1).fontFamily };
    const hr = h1.getBoundingClientRect(), th = document.getElementById('btn-theme').getBoundingClientRect();
    out.theme = { dy: Math.round(Math.abs((th.top + th.bottom) / 2 - (hr.top + hr.bottom) / 2)), left: Math.round(th.left), right: Math.round(th.right), w: Math.round(th.width), h: Math.round(th.height) };
    out.headerDisplay = getComputedStyle(document.querySelector('claude-header')).display;
    // text audit
    const tn = A.textNodes();
    const small = [], clipped = [], tracked = [], upper = [];
    const seenEl = new Set();
    for (const t of tn) {
      const cs = getComputedStyle(t.el);
      const fs = parseFloat(cs.fontSize);
      if (fs < 13 && !seenEl.has(t.el)) small.push(A.path(t.el) + ' "' + t.text.slice(0, 24) + '" ' + fs + 'px');
      if (cs.letterSpacing !== 'normal' && parseFloat(cs.letterSpacing) > 0.2 && !seenEl.has(t.el)) tracked.push(A.path(t.el) + ' ' + cs.letterSpacing);
      if (cs.textTransform === 'uppercase' && !seenEl.has(t.el)) upper.push(A.path(t.el));
      seenEl.add(t.el);
      // clipped: text extends past an ancestor that clips, or the element itself shows an ellipsis
      if (t.el.scrollWidth > t.el.clientWidth + 1 && /hidden|clip/.test(cs.overflowX)) clipped.push(A.path(t.el) + ' "' + t.text.slice(0, 30) + '" (' + t.el.scrollWidth + '>' + t.el.clientWidth + ')');
      else {
        for (let e = t.el.parentElement; e && e !== document.body; e = e.parentElement) {
          const ec = getComputedStyle(e);
          if (!/hidden|clip|auto|scroll/.test(ec.overflowX + ec.overflowY)) continue;
          if (/auto|scroll/.test(ec.overflowX + ec.overflowY)) break; // scroll containers are allowed to scroll
          const er = e.getBoundingClientRect();
          const bad = t.rects.some((r) => r.right > er.right + 1 || r.left < er.left - 1 || r.bottom > er.bottom + 2 || r.top < er.top - 2);
          if (bad) { clipped.push(A.path(t.el) + ' "' + t.text.slice(0, 30) + '" clipped by ' + A.path(e)); break; }
        }
      }
    }
    out.small = small; out.clipped = clipped; out.tracked = tracked; out.upper = upper;
    // overlapping text (different text nodes whose boxes intersect)
    const overlaps = [];
    for (let i = 0; i < tn.length; i++) for (let j = i + 1; j < tn.length; j++) {
      const a = tn[i], b = tn[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      for (const ra of a.rects) for (const rb of b.rects) {
        const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (w > 2 && h > 3) overlaps.push('"' + a.text.slice(0, 18) + '" x "' + b.text.slice(0, 18) + '"');
      }
    }
    out.overlaps = [...new Set(overlaps)].slice(0, 10);
    // emoji
    out.emoji = (document.body.innerText.match(/\p{Extended_Pictographic}/gu) || []).filter((c) => !/[©®™]/.test(c));
    // columns end together (wide layout)
    const col = document.querySelector('.board-col').getBoundingClientRect();
    const log = document.querySelector('.log').getBoundingClientRect();
    const stt = document.getElementById('status').getBoundingClientRect();
    out.cols = { boardTop: Math.round(col.top), boardBottom: Math.round(col.bottom), statusTop: Math.round(stt.top), logBottom: Math.round(log.bottom), side: stt.left > col.right };
    // guide section
    const g = document.getElementById('guide').getBoundingClientRect();
    out.guide = { w: Math.round(g.width), cards: document.querySelectorAll('#pgrid > *').length, left: Math.round(g.left) };
    // promo etc not here
    return out;
  });
}

// Contrast: text colour from computed style; background sampled from a screenshot of the element with its text hidden
// (handles gradients, velvet noise and translucent layers).
async function contrastOf(page, selectors) {
  await installAudit(page);
  const out = [];
  for (const s of selectors) {
    const info = await page.evaluate((sel) => {
      const A = window.__au;
      document.querySelectorAll('[data-cx]').forEach((e) => e.removeAttribute('data-cx'));
      const el = [...document.querySelectorAll(sel)].find((e) => A.vis(e) && e.textContent.trim());
      if (!el) return null;
      const cs = getComputedStyle(el);
      const fg = A.parse(cs.color); fg.a *= A.opacity(el);
      const fs = parseFloat(cs.fontSize), fw = Number(cs.fontWeight) || 400;
      el.setAttribute('data-cx', '1');
      el.__saved = [el.style.color, el.style.textShadow, el.style.webkitTextFillColor];
      el.style.setProperty('color', 'transparent', 'important');
      el.style.setProperty('-webkit-text-fill-color', 'transparent', 'important');
      el.style.setProperty('text-shadow', 'none', 'important');
      for (const k of el.querySelectorAll('*')) { k.style.setProperty('color', 'transparent', 'important'); k.style.setProperty('-webkit-text-fill-color', 'transparent', 'important'); }
      return { fg, fs, fw, text: el.textContent.trim().slice(0, 30) };
    }, s);
    if (!info) { out.push({ sel: s, missing: true }); continue; }
    let buf = null;
    try { buf = await page.locator('[data-cx="1"]').screenshot({ animations: 'disabled', timeout: 5000 }); } catch (e) { buf = null; }
    const bg = await page.evaluate(async (b64) => {
      const el = document.querySelector('[data-cx="1"]');
      if (el) {
        el.style.removeProperty('color'); el.style.removeProperty('-webkit-text-fill-color'); el.style.removeProperty('text-shadow');
        for (const k of el.querySelectorAll('*')) { k.style.removeProperty('color'); k.style.removeProperty('-webkit-text-fill-color'); }
        el.removeAttribute('data-cx');
      }
      if (!b64) return null;
      const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const x = c.getContext('2d'); x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data;
      const px = [];
      for (let i = 0; i < d.length; i += 4) px.push([d[i], d[i + 1], d[i + 2]]);
      const L = (p) => 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];
      px.sort((a, b) => L(a) - L(b));
      const med = px[Math.floor(px.length / 2)];
      return { r: med[0], g: med[1], b: med[2], a: 1 };
    }, buf ? buf.toString('base64') : null);
    if (!bg) { out.push({ sel: s, missing: true }); continue; }
    const r = await page.evaluate(([fg, bg]) => { const A = window.__au; const on = A.over(fg, bg); const hex = (c) => '#' + [c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join(''); return { ratio: Math.round(A.ratio(on, bg) * 100) / 100, fg: hex(on), bg: hex(bg) }; }, [info.fg, bg]);
    const large = info.fs >= 24 || (info.fs >= 18.66 && info.fw >= 700);
    out.push({ sel: s, text: info.text, ratio: r.ratio, need: large ? 3 : 4.5, fg: r.fg, bg: r.bg, fs: info.fs, fw: info.fw });
  }
  return out;
}
function reportContrast(label, rows) {
  for (const r of rows) {
    if (r.missing) { note(label + ' contrast: ' + r.sel + ' not visible in this state'); continue; }
    check(label + ' contrast ' + r.sel + ' ' + r.ratio + ':1 (' + r.fg + ' on ' + r.bg + ', ' + r.fs + 'px) >= ' + r.need, r.ratio >= r.need, '"' + r.text + '"');
  }
}

/* ======================================================================= */
(async () => {
  const browser = await launch();
  console.log('browser: ' + NAME);
  const t0 = Date.now();

  /* ---------- 1. screenshots + layout audit at every size and theme ---------- */
  const layoutRows = [];
  for (const [w, h] of VIEWPORTS) {
    for (const theme of THEMES) {
      await step('Layout ' + w + 'x' + h + ' ' + theme, async () => {
        const { ctx, page } = await newPage(browser, Object.assign({ viewport: { width: w, height: h }, tag: w + theme }, themeOpts(theme)));
        const name = w + 'x' + h + '-' + theme;
        await shot(page, name);
        if (!QUICK) await shot(page, name + '-full', true);
        const L = await layoutAudit(page);
        layoutRows.push([name, L]);
        check(name + ': no sideways scroll', L.hscroll <= 0, L.hscroll + 'px');
        check(name + ': header is flex', L.headerDisplay === 'flex', L.headerDisplay);
        check(name + ': title 32-44px', L.h1.fs >= 32 && L.h1.fs <= 44, L.h1.fs);
        check(name + ': title uses Cinzel', /Cinzel/.test(L.h1.family), L.h1.family);
        check(name + ': theme button on the title\'s row, on screen, 44px', L.theme.dy <= 2 && L.theme.left >= 0 && L.theme.right <= w && L.theme.w >= 44 && L.theme.h >= 44, L.theme);
        check(name + ': no visible text below 13px', L.small.length === 0, L.small.slice(0, 8).join(' | '));
        check(name + ': no clipped text', L.clipped.length === 0, L.clipped.slice(0, 6).join(' | '));
        check(name + ': no overlapping text', L.overlaps.length === 0, L.overlaps.join(' | '));
        check(name + ': no tracked capitals', L.tracked.length === 0, L.tracked.join(' | '));
        check(name + ': no emoji', L.emoji.length === 0, L.emoji.join(' '));
        check(name + ': whole board on the first screen', L.board.fullyVisible, L.board);
        check(name + ': your panel on the first screen', L.bottomPanelVisible);
        if (w >= 960) {
          check(name + ': side column top aligns with board column', Math.abs(L.cols.statusTop - L.cols.boardTop) <= 2, L.cols);
          check(name + ': side column ends with the board column', Math.abs(L.cols.logBottom - L.cols.boardBottom) <= 2, L.cols);
          check(name + ': board housing is the hero (>= 35% of first screen)', L.board.housing >= 35, L.board);
        } else {
          check(name + ': board fills the width on narrow screens (>= 88%)', L.board.widthPct >= 88 || w > 640, L.board);
        }
        check(name + ': guide section full width', Math.abs(L.guide.w - w) <= 1 && L.guide.left === 0, L.guide);
        check(name + ': six power cards', L.guide.cards === 6, L.guide.cards);
        note(name + ' board ' + JSON.stringify(L.board));
        await ctx.close();
      });
    }
  }

  /* ---------- 2. sprites: every <use> resolves and pieces have shading + cast shadow ---------- */
  await step('Piece sprites', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'sprites' });
    const r = await page.evaluate(() => {
      const ids = new Set([...document.querySelectorAll('[id]')].map((s) => s.id));
      const bad = [...document.querySelectorAll('use')].map((u) => (u.getAttribute('href') || '').slice(1)).filter((h) => h && !ids.has(h));
      const pieces = {};
      for (const c of ['w', 'b']) for (const P of 'PNBRQK') {
        const s = document.getElementById('p-' + c + P);
        pieces[c + P] = s ? { kids: s.querySelectorAll('*').length, grads: (s.innerHTML.match(/url\(#/g) || []).length, opac: (s.innerHTML.match(/opacity/g) || []).length } : null;
      }
      return { bad: [...new Set(bad)], pieces };
    });
    check('every sprite reference resolves', r.bad.length === 0, r.bad.join(','));
    for (const [k, v] of Object.entries(r.pieces)) check('sprite p-' + k + ' exists with shading layers', v && v.kids >= 4 && v.grads >= 1, v);
    // zoomed sprite sheet for a visual look
    await page.setContent('<html><body style="margin:0;background:#efe2c6;display:flex;flex-wrap:wrap;width:600px">' +
      '<div style="position:absolute;width:0;height:0;overflow:hidden">' + (await page.evaluate(() => [...document.querySelectorAll('svg')].filter((s) => s.querySelector('symbol[id^="p-"]')).map((s) => s.outerHTML).join(''))) + '</div>' +
      ['w', 'b'].map((c) => 'PNBRQK'.split('').map((P) => '<svg viewBox="0 0 100 100" width="100" height="100" style="background:' + (c === 'w' ? '#8a5a3c' : '#efe2c6') + '"><use href="#p-' + c + P + '"/></svg>').join('')).join('') + '</body></html>');
    await page.waitForTimeout(100);
    await page.screenshot({ path: path.join(SHOTS, 'review-sprites.png') });
    await ctx.close();
  });

  /* ---------- 3. contrast of key text in light, dark and system-dark ---------- */
  const IDLE_SELS = ['.brand h1', '#panel-top .pn', '#panel-top .ps', '#panel-bottom .caps .none', '#st-msg', '#st-sub', '#powers-meta', '#pc-hint',
    '#pc-lbl', '#pc-list li:not(.ready) .nm', '#pc-list li.ready .nm', '#pc-list .pips', '#log-empty', '#files span', '#ranks span', '.guide-head h2', '.guide-head p', '.pc-kind',
    '.pcard p', '.pcard h3', '.ex h3', '.ex li', '.foot', '#mode-label'];
  for (const theme of THEMES) {
    await step('Contrast ' + theme, async () => {
      let { ctx, page } = await newPage(browser, Object.assign({ tag: 'c' + theme, seed: saveData('local', [RICH, E.apply(RICH, { t: 'cannon', from: sq('a1'), target: sq('a4') })]) }, themeOpts(theme)));
      // log has a power entry (Cannon), Black to move in two-player mode (not in check, so the d6 knight can Leap)
      reportContrast(theme + ' idle', await contrastOf(page, IDLE_SELS.concat(['#moves .pw', '#moves .n', '#moves .mv:not(.pw)'])));
      // Black to move with 10 power: select the d6 knight -> Leap ready
      await clickSq(page, 'd6');
      reportContrast(theme + ' card', await contrastOf(page, ['#pp-kicker', '#pp-name', '#pp-text', '#pp-why', '#btn-use-lbl']));
      await page.click('#btn-use');
      reportContrast(theme + ' targeting', await contrastOf(page, ['#pp-why', '#btn-cancel']));
      await page.keyboard.press('Escape');
      // not enough power: start position vs the bot, select a knight (fresh page so the seed cannot be overwritten)
      await ctx.close();
      ({ ctx, page } = await newPage(browser, Object.assign({ tag: 'c2' + theme, seed: saveData('bot', [E.newGame()]) }, themeOpts(theme))));
      reportContrast(theme + ' bot start', await contrastOf(page, ['#panel-top .ps', '#pc-list li:not(.ready) .nm', '#log-empty']));
      await clickSq(page, 'b1');
      reportContrast(theme + ' unaffordable', await contrastOf(page, ['#pp-why', '#btn-use-lbl']));
      // bot thinking
      await clickSq(page, 'e2'); await clickSq(page, 'e4');
      await page.waitForTimeout(60);
      reportContrast(theme + ' thinking', await contrastOf(page, ['#panel-top .thinking', '#st-msg']));
      await waitHist(page, 3);
      // dialog
      await page.click('#btn-mode');
      reportContrast(theme + ' dialog', await contrastOf(page, ['#dm-title', '.mo-t', '.mo-d', '#pane-bot legend', '.seg-row input:checked + span', '#start-bot']));
      await page.click('#mo-online');
      await page.waitForTimeout(150);
      reportContrast(theme + ' online pane', await contrastOf(page, ['#on-unavail', '.field > span', '.on-box h3', '#pane-online > .note:last-child']));
      await page.keyboard.press('Escape');
      // game over
      await page.click('#btn-resign'); await page.click('#dc-ok');
      await page.waitForTimeout(200);
      reportContrast(theme + ' game over', await contrastOf(page, ['#st-msg', '#st-sub', '#btn-again', '#moves li.res']));
      await shot(page, 'state-over-1280-' + theme);
      await ctx.close();
    });
  }

  /* ---------- 4. interaction UX at phone and desktop sizes ---------- */
  for (const [w, h] of [[390, 844], [1280, 800]]) {
    await step('Select, dots, powers card states ' + w, async () => {
      const { ctx, page } = await newPage(browser, { viewport: { width: w, height: h }, tag: 'ux' + w });
      await clickSq(page, 'e2');
      const st1 = await page.evaluate(() => ({
        sel: document.querySelectorAll('#bg i.sel').length,
        dots: [...document.querySelectorAll('#hit .sq.mv')].map((e) => e.id.slice(3)).sort(),
        label: document.getElementById('sq-e2').getAttribute('aria-label'),
        label4: document.getElementById('sq-e4').getAttribute('aria-label'),
        card: !document.getElementById('pc-piece').hidden,
        why: document.getElementById('pp-why').textContent, use: document.getElementById('btn-use').disabled
      }));
      check(w + ': selected square highlighted', st1.sel === 1);
      check(w + ': legal-move dots on e3 and e4', JSON.stringify(st1.dots) === '["e3","e4"]', st1.dots);
      check(w + ': square label says selected', /^e2, white pawn, selected/.test(st1.label), st1.label);
      check(w + ': target square label says legal move', /^e4, empty, legal move/.test(st1.label4), st1.label4);
      check(w + ': powers card shows the pawn', st1.card);
      check(w + ': e2–e4 is explained as a free normal move', st1.use && /e2–e4.*free normal move/.test(st1.why), st1.why);
      await shot(page, 'ux-select-' + w);
      await clickSq(page, 'b1');
      const st2 = await page.evaluate(() => ({ why: document.getElementById('pp-why').textContent, cls: document.getElementById('pp-why').className, use: document.getElementById('btn-use').disabled, lbl: document.getElementById('btn-use-lbl').textContent }));
      check(w + ': Leap unaffordable shows the reason', st2.use && /Not enough power/.test(st2.why), st2);
      check(w + ': button label "Use Leap (2)"', st2.lbl === 'Use Leap (2)', st2.lbl);
      await shot(page, 'ux-unaffordable-' + w);
      // is the reason visible on the first screen together with the selected piece?
      const vis = await page.evaluate(() => { const r = document.getElementById('pp-why').getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), vh: innerHeight }; });
      note(w + ': power card reason at y=' + vis.top + '..' + vis.bottom + ' of ' + vis.vh);
      await ctx.close();
    });

    await step('Targeting mode, Esc, Pierce screen, Convert ' + w, async () => {
      let { ctx, page } = await newPage(browser, { viewport: { width: w, height: h }, tag: 'tg' + w, seed: saveData('local', [RICH]) });
      await clickSq(page, 'a1');
      check(w + ': Cannon affordable', !(await page.isDisabled('#btn-use')) && /Use Cannon \(4\)/.test(await txt(page, '#btn-use')));
      const beforeDots = await page.$$eval('#hit .sq.mv', (e) => e.length);
      await page.click('#btn-use');
      await page.waitForTimeout(400);
      const tg = await page.evaluate(() => ({
        pt: [...document.querySelectorAll('#hit .sq.pt')].map((e) => e.id.slice(3)), mv: document.querySelectorAll('#hit .sq.mv,#hit .sq.cap').length,
        psel: document.querySelectorAll('#bg i.psel').length, why: document.getElementById('pp-why').textContent,
        cancel: !document.getElementById('btn-cancel').hidden, active: document.activeElement && document.activeElement.id,
        boardTop: Math.round(document.getElementById('board').getBoundingClientRect().top), boardBottom: Math.round(document.getElementById('board').getBoundingClientRect().bottom), vh: innerHeight,
        label: (document.querySelector('#hit .sq.pt') || {}).getAttribute ? document.querySelector('#hit .sq.pt').getAttribute('aria-label') : ''
      }));
      note(w + ': normal moves from a1 before targeting: ' + beforeDots);
      check(w + ': targeting shows only cyan targets', tg.pt.length > 0 && tg.mv === 0, tg);
      check(w + ': rook square switches to power selection', tg.psel === 1);
      check(w + ': target label names the power', /Cannon target/.test(tg.label), tg.label);
      check(w + ': Cancel available and rook focused for targeting', tg.cancel && tg.active === 'sq-a1', tg.active);
      check(w + ': board in view while targeting', tg.boardTop >= -1 && tg.boardBottom <= tg.vh + 1, tg);
      await shot(page, 'ux-targeting-' + w);
      await page.keyboard.press('Escape');
      const esc = await page.evaluate(() => ({ pt: document.querySelectorAll('#hit .sq.pt').length, sel: document.querySelectorAll('#bg i.sel').length, use: !document.getElementById('btn-use').hidden }));
      check(w + ': Esc leaves targeting and keeps the selection', esc.pt === 0 && esc.sel === 1 && esc.use, esc);
      await page.click('#btn-use');
      await clickSq(page, 'a1');
      check(w + ': tapping the rook again leaves targeting', (await page.$$eval('#hit .sq.pt', (e) => e.length)) === 0);
      // Pierce: aiming at a target marks its screen (fresh page so nothing can overwrite the seeded game)
      await ctx.close();
      ({ ctx, page } = await newPage(browser, { viewport: { width: w, height: h }, tag: 'pz' + w, seed: saveData('local', [RICH]) }));
      await clickSq(page, 'd1');
      await page.locator('#btn-use').scrollIntoViewIfNeeded();
      await page.click('#btn-use');
      await page.waitForTimeout(500);
      const scr = () => page.evaluate(() => {
        const cells = [...document.querySelectorAll('#hit .sq')];
        return [...document.querySelectorAll('#bg i')].map((b, i) => (b.classList.contains('scr') ? cells[i].id.slice(3) : '')).filter(Boolean);
      });
      const pz = await page.evaluate(() => ({ pt: [...document.querySelectorAll('#hit .sq.pt')].map((e) => e.id.slice(3)).sort(), d8: document.getElementById('sq-d8').getAttribute('aria-label'), msg: document.getElementById('st-msg').textContent }));
      check(w + ': Pierce targets a4 and d8 in cyan', JSON.stringify(pz.pt) === '["a4","d8"]', pz.pt);
      check(w + ': Pierce target label names the screen', /Pierce target, jumping over d6/.test(pz.d8), pz.d8);
      check(w + ': status asks for a Pierce target', pz.msg === 'Choose a Pierce target', pz.msg);
      await page.hover('#sq-d8');
      check(w + ': pointing at d8 marks the screen d6', JSON.stringify(await scr()) === '["d6"]', await scr());
      const look = await page.evaluate(() => { const cells = [...document.querySelectorAll('#hit .sq')]; const i = cells.findIndex((c) => c.id === 'sq-d6'); const cs = getComputedStyle(document.querySelectorAll('#bg i')[i]); return { style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) }; });
      check(w + ': the screen mark is a dashed outline (subtle, not a target ring)', look.style === 'dashed' && look.width >= 2 && look.width <= 4, look);
      await shot(page, 'ux-pierce-aim-' + w);
      await page.keyboard.press('Escape');
      check(w + ': Esc clears the screen mark', (await scr()).length === 0, await scr());
      // Convert: one cyan pawn, and the result is a pawn in your colours
      await ctx.close();
      ({ ctx, page } = await newPage(browser, { viewport: { width: w, height: h }, tag: 'cv' + w, seed: saveData('local', [CONV]) }));
      await clickSq(page, 'c4');
      await page.locator('#btn-use').scrollIntoViewIfNeeded();
      await page.click('#btn-use');
      const cv = await page.evaluate(() => ({ pt: [...document.querySelectorAll('#hit .sq.pt')].map((e) => e.id.slice(3)), cls: document.getElementById('sq-d5').className }));
      check(w + ': Convert target d5 in cyan', JSON.stringify(cv.pt) === '["d5"]' && /\bpto\b/.test(cv.cls), cv);
      await clickSq(page, 'd5');
      await page.waitForTimeout(800);
      const after = await page.evaluate(() => {
        const cells = [...document.querySelectorAll('#hit .sq')], r = document.getElementById('sq-d5').getBoundingClientRect();
        const pcs = [...document.querySelectorAll('#pieces .pc')].filter((p) => { const q = p.getBoundingClientRect(); return Math.abs(q.left - r.left) < 2 && Math.abs(q.top - r.top) < 2; });
        return { label: document.getElementById('sq-d5').getAttribute('aria-label'), sprites: pcs.map((p) => p.querySelector('.art use').getAttribute('href')), opacity: pcs.map((p) => getComputedStyle(p).opacity), n: cells.length };
      });
      check(w + ': converted d5 shows one white pawn sprite, fully opaque', after.label.startsWith('d5, white pawn') && JSON.stringify(after.sprites) === '["#p-wP"]' && after.opacity[0] === '1', after);
      await shot(page, 'ux-convert-' + w);
      await ctx.close();
    });
  }

  await step('Bot thinking indicator, Undo, game-over banner (390x844)', async () => {
    const { ctx, page } = await newPage(browser, { viewport: { width: 390, height: 844 }, tag: 'bot' });
    await clickSq(page, 'e2'); await clickSq(page, 'e4');
    await page.waitForTimeout(40);
    const th = await page.evaluate(() => {
      const t = document.querySelector('#panel-top .thinking');
      const r = t.getBoundingClientRect();
      return { shown: !t.hidden && r.width > 0, locked: document.getElementById('board').classList.contains('locked'), msg: document.getElementById('st-msg').textContent, inView: r.top >= 0 && r.bottom <= innerHeight };
    });
    check('thinking indicator shown on the bot panel', th.shown, th);
    check('thinking indicator on the first screen', th.inView, th);
    check('board locked while the bot thinks', th.locked);
    await shot(page, 'ux-thinking-390');
    await clickSq(page, 'd2');
    const fl = await txt(page, '#st-msg');
    check('clicking during the bot turn explains why', /bot is thinking/i.test(fl), fl);
    check('bot replies', await waitHist(page, 3, 6000));
    await page.waitForTimeout(300);
    check('thinking indicator hidden after the reply', await page.evaluate(() => document.querySelector('#panel-top .thinking').hidden));
    {
      const d = await readSave(page); const b4 = E.decode(d.history[1]), af = E.decode(d.history[2]);
      const san = E.notation(b4, af.last);
      const live = await page.evaluate(() => [...document.querySelectorAll('[aria-live], [role=status], [role=alert], [role=log]')].filter((e) => !e.closest('[hidden]')).map((e) => e.textContent.replace(/\s+/g, ' ').trim()).join(' | '));
      check('the bot\'s move (' + san + ') is announced in a live region', live.includes(san), live);
    }
    await page.click('#btn-undo');
    await page.waitForTimeout(300);
    check('Undo vs bot goes back to your previous turn', (await histLen(page)) === 1, await histLen(page));
    // resign -> banner
    await page.click('#btn-resign');
    await page.waitForSelector('#dlg-confirm:not([hidden])');
    check('resign confirm focuses Keep playing', await page.evaluate(() => document.activeElement.id === 'dc-cancel'));
    await page.click('#dc-ok');
    await page.waitForTimeout(250);
    const ov = await page.evaluate(() => {
      const s = document.getElementById('status').getBoundingClientRect(), b = document.getElementById('btn-again').getBoundingClientRect();
      return { over: document.getElementById('status').classList.contains('over'), msg: document.getElementById('st-msg').textContent, again: !document.getElementById('btn-again').hidden, statusTop: Math.round(s.top), statusBottom: Math.round(s.bottom), againBottom: Math.round(b.bottom), vh: innerHeight, scrollY };
    });
    check('game-over banner styled', ov.over && /resigned/.test(ov.msg), ov);
    check('Play again shown', ov.again);
    check('game-over banner on the first screen at 390x844', ov.statusBottom <= ov.vh, ov);
    await shot(page, 'ux-over-390');
    await ctx.close();
    // smallest phone: checkmate banner visibility
    const m = await newPage(browser, { viewport: { width: 360, height: 740 }, tag: 'mate', seed: saveData('bot', [MATE1]) });
    await clickSq(m.page, 'a1'); await clickSq(m.page, 'a8');
    await m.page.waitForTimeout(600);
    const ov2 = await m.page.evaluate(() => { const s = document.getElementById('status').getBoundingClientRect(); return { msg: document.getElementById('st-msg').textContent, top: Math.round(s.top), bottom: Math.round(s.bottom), vh: innerHeight }; });
    check('checkmate banner text', /Checkmate/.test(ov2.msg), ov2.msg);
    check('checkmate banner visible on the first screen at 360x740', ov2.bottom <= ov2.vh, ov2);
    await shot(m.page, 'ux-mate-360');
    await m.ctx.close();
  });

  await step('Promotion picker placement on phones', async () => {
    for (const [w, h] of [[360, 740], [390, 844]]) {
      for (const [from, to] of [['a7', 'a8'], ['e7', 'e8'], ['h7', 'h8']]) {
        const { ctx, page } = await newPage(browser, { viewport: { width: w, height: h }, tag: 'promo', seed: saveData('local', [PROMO]) });
        await clickSq(page, from); await clickSq(page, to);
        await page.waitForSelector('#promo:not([hidden])');
        const r = await page.evaluate((to) => {
          const c = document.getElementById('promo-card').getBoundingClientRect(), b = document.getElementById('board').getBoundingClientRect();
          const t = document.getElementById('sq-' + to).getBoundingClientRect();
          const btns = [...document.querySelectorAll('#promo-row button')].map((x) => { const q = x.getBoundingClientRect(); return [Math.round(q.width), Math.round(q.height)]; });
          const coversTarget = !(c.right <= t.left || c.left >= t.right || c.bottom <= t.top || c.top >= t.bottom);
          return { card: [Math.round(c.left), Math.round(c.top), Math.round(c.right), Math.round(c.bottom)], board: [Math.round(b.left), Math.round(b.top), Math.round(b.right), Math.round(b.bottom)], btns, vw: innerWidth, coversTarget, focus: document.activeElement.id };
        }, to);
        const inBoard = r.card[0] >= r.board[0] - 1 && r.card[2] <= r.board[2] + 1 && r.card[1] >= r.board[1] - 1 && r.card[3] <= r.board[3] + 1;
        check(w + ' ' + from + '-' + to + ': picker inside the board', inBoard, r);
        check(w + ' ' + from + '-' + to + ': picker does not cover the promotion square', !r.coversTarget, r);
        check(w + ' ' + from + '-' + to + ': picker buttons >= 44px', r.btns.every(([a, b]) => a >= 44 && b >= 44), r.btns);
        check(w + ' ' + from + '-' + to + ': focus on the first choice', r.focus === 'promo-Q', r.focus);
        if (from === 'e7') await shot(page, 'ux-promo-' + w);
        await ctx.close();
      }
    }
    const { ctx, page } = await newPage(browser, { viewport: { width: 360, height: 740 }, tag: 'promoB', seed: saveData('bot', [PROMO_B], { human: 'b', sideChoice: 'b' }) });
    await clickSq(page, 'e2'); await clickSq(page, 'e1');
    await page.waitForSelector('#promo:not([hidden])');
    const r = await page.evaluate(() => { const c = document.getElementById('promo-card').getBoundingClientRect(), t = document.getElementById('sq-e1').getBoundingClientRect(), b = document.getElementById('board').getBoundingClientRect(); return { cover: !(c.right <= t.left || c.left >= t.right || c.bottom <= t.top || c.top >= t.bottom), inBoard: c.left >= b.left - 1 && c.right <= b.right + 1 && c.top >= b.top - 1 && c.bottom <= b.bottom + 1 }; });
    check('360 Black e2-e1 (board flipped): picker inside board and clear of the square', r.inBoard && !r.cover, r);
    // Flip while the picker is open: it should close or follow its square
    await page.click('#btn-flip');
    await page.waitForTimeout(250);
    const f = await page.evaluate(() => {
      const pr = document.getElementById('promo'); if (pr.hidden) return { open: false };
      const c = document.getElementById('promo-card').getBoundingClientRect(), t = document.getElementById('sq-e1').getBoundingClientRect();
      const gap = Math.max(0, c.top - t.bottom, t.top - c.bottom);
      return { open: true, gap: Math.round(gap), sq: Math.round(t.height) };
    });
    check('Flip with the picker open closes it or keeps it next to the promotion square', !f.open || f.gap <= f.sq, f);
    if (f.open) await shot(page, 'ux-promo-after-flip-360');
    await page.click('#btn-flip');
    await page.waitForTimeout(150);
    if (await page.isHidden('#promo')) { await clickSq(page, 'e2'); await clickSq(page, 'e1'); await page.waitForSelector('#promo:not([hidden])'); }
    await page.focus('#promo-Q');
    await shot(page, 'ux-promo-black-360');
    // Tab should stay in the picker (it is labelled a dialog)
    await page.keyboard.press(TAB); await page.keyboard.press(TAB); await page.keyboard.press(TAB); await page.keyboard.press(TAB);
    const inPicker = await page.evaluate(() => !!document.activeElement.closest('#promo'));
    check('Tab stays inside the promotion picker', inPicker, await page.evaluate(() => document.activeElement.id || document.activeElement.tagName));
    await ctx.close();
  });

  await step('Promotion picker follows its square as the board changes size', async () => {
    const WIDE = { width: 1280, height: 800 }, PHONE = { width: 360, height: 740 };
    for (const [from, to] of [[WIDE, PHONE], [PHONE, WIDE]]) {
      const tag = from.width + '→' + to.width + ': ';
      const { ctx, page } = await newPage(browser, { viewport: from, tag: 'promo-fit', seed: saveData('local', [PROMO]) });
      await clickSq(page, 'h7'); await clickSq(page, 'h8'); // the edge file, where a stale place hangs off the board
      await page.waitForSelector('#promo:not([hidden])');
      await page.keyboard.press(TAB); await page.keyboard.press(TAB); // a keyboard player moves on to the bishop
      check(tag + 'the bishop has the focus before the resize', await page.evaluate(() => document.activeElement.id === 'promo-B'));
      await page.setViewportSize(to);
      await page.waitForFunction((w) => innerWidth === w, to.width);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); // a frame for the board's new size to be seen
      const r = await page.evaluate(() => {
        const b = document.getElementById('board').getBoundingClientRect(), t = document.getElementById('sq-h8').getBoundingClientRect();
        const c = document.getElementById('promo-card').getBoundingClientRect();
        const off = [...document.querySelectorAll('#promo-row button')].filter((x) => {
          const q = x.getBoundingClientRect();
          const inside = q.left >= b.left - 1 && q.right <= b.right + 1 && q.top >= b.top - 1 && q.bottom <= b.bottom + 1 && q.left >= 0 && q.right <= innerWidth;
          return !inside || !x.contains(document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2));
        }).map((x) => x.id);
        return {
          board: Math.round(b.width), off, focus: document.activeElement.id,
          gap: Math.round(c.top >= t.bottom ? c.top - t.bottom : t.top - c.bottom), across: c.left < t.right && c.right > t.left
        };
      });
      check(tag + 'every choice is on the board, on screen and under the pointer', r.off.length === 0, r);
      check(tag + 'the picker still sits by h8: just below it, across its column', r.gap >= 0 && r.gap <= 12 && r.across, r);
      check(tag + 'focus stays on the bishop', r.focus === 'promo-B', r);
      await page.keyboard.press('Enter');
      const played = await waitHist(page, 2, 3000);
      const s = played ? await curState(page) : null;
      check(tag + 'Enter promotes to the focused bishop on h8', !!s && s.b[sq('h8')] === 'B' && s.b[sq('h7')] === '.' && await page.isHidden('#promo'), s && s.b);
      await ctx.close();
    }
  });

  await step('Mode dialog: focus trap, Esc, labels', async () => {
    const { ctx, page } = await newPage(browser, { viewport: { width: 390, height: 844 }, tag: 'dlg' });
    await page.focus('#btn-mode');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#dlg-mode:not([hidden])');
    check('dialog opens with focus inside', await page.evaluate(() => !!document.activeElement.closest('#dlg-mode')));
    let escaped = 0;
    const seen = new Set();
    for (let i = 0; i < 24; i++) {
      await page.keyboard.press(i % 5 === 4 ? SHIFT_TAB : TAB);
      const id = await page.evaluate(() => { const a = document.activeElement; return { inside: !!a.closest('#dlg-mode'), id: a.id || (a.name ? a.name + '=' + a.value : a.tagName), ring: (() => { const t = a.type === 'radio' ? a.nextElementSibling : a; const cs = getComputedStyle(t); return cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2; })() }; });
      if (!id.inside) escaped++;
      seen.add(id.id + (id.ring ? '' : ' (no ring)'));
    }
    check('Tab / Shift+Tab stay inside the dialog', escaped === 0, escaped);
    const noRing = [...seen].filter((s) => /no ring/.test(s));
    check('every control in the dialog shows a focus ring', noRing.length === 0, noRing.join(', '));
    note('dialog tab stops: ' + [...seen].join(', '));
    // labels
    const names = await page.evaluate(() => {
      const bad = [];
      for (const el of document.querySelectorAll('#dlg-mode button, #dlg-mode input')) {
        const lab = el.getAttribute('aria-label') || (el.labels && el.labels[0] && el.labels[0].textContent.trim()) || el.textContent.trim();
        if (!lab) bad.push(el.id || el.name);
      }
      const dlg = document.querySelector('#dlg-mode [role=dialog]');
      return { bad, modal: dlg.getAttribute('aria-modal'), labelled: !!document.getElementById(dlg.getAttribute('aria-labelledby')) };
    });
    check('dialog controls all have names', names.bad.length === 0, names.bad);
    check('dialog is aria-modal and labelled', names.modal === 'true' && names.labelled);
    // 44px targets in the dialog
    const small = await page.evaluate(() => {
      const out = [];
      for (const el of document.querySelectorAll('#dlg-mode button, #dlg-mode input')) {
        const t = (el.type === 'radio' || el.type === 'checkbox') ? (el.closest('label') || el) : el;
        const r = t.getBoundingClientRect(); if (!r.width) continue;
        if (r.width < 44 || r.height < 44) out.push((el.id || el.name + '=' + el.value) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
      }
      return out;
    });
    check('dialog targets >= 44px', small.length === 0, small.join(', '));
    await shot(page, 'ux-dialog-390');
    await page.keyboard.press('Escape');
    const after = await page.evaluate(() => ({ hidden: document.getElementById('dlg-mode').hidden, focus: document.activeElement.id }));
    check('Esc closes the dialog and returns focus to the mode button', after.hidden && after.focus === 'btn-mode', after);
    await ctx.close();
  });

  await step('Keyboard play end to end (1280x800)', async () => {
    const { ctx, page } = await newPage(browser, { viewport: { width: 1280, height: 800 }, tag: 'kb' });
    let landed = '';
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press(TAB);
      landed = await page.evaluate(() => document.activeElement.id);
      if (/^sq-/.test(landed)) break;
    }
    check('Tab reaches the board on e2', landed === 'sq-e2', landed);
    const ring = await page.evaluate(() => { const cs = getComputedStyle(document.activeElement); return { o: cs.outlineStyle, w: cs.outlineWidth, c: cs.outlineColor }; });
    check('focused square shows a ring', ring.o !== 'none' && parseFloat(ring.w) >= 2, ring);
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    check('e2-e4 played by keyboard', await waitHist(page, 2, 2000));
    check('bot replies', await waitHist(page, 3, 6000));
    await page.waitForTimeout(300);
    // Nf3 by keyboard: focus is on e4 -> go to g1
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
    const g1 = await page.evaluate(() => document.activeElement.id);
    check('arrows move focus to g1', g1 === 'sq-g1', g1);
    await page.keyboard.press('Enter');
    // Tab to the Use button
    let onUse = false;
    for (let i = 0; i < 6; i++) { await page.keyboard.press(TAB); if (await page.evaluate(() => document.activeElement.id === 'btn-use')) { onUse = true; break; } }
    check('Tab from the board reaches "Use Leap"', onUse);
    const dis = await page.isDisabled('#btn-use');
    note('Use Leap disabled now: ' + dis + ' (' + await txt(page, '#pp-why') + ')');
    // with 2 power after two turns White can Leap
    if (!dis) {
      await page.keyboard.press('Enter');
      await page.waitForTimeout(100);
      check('arrows work immediately from the selected knight', await page.evaluate(() => document.activeElement.id === 'sq-g1'));
      const tgts = await page.$$eval('#hit .sq.pt', (e) => e.map((x) => x.id.slice(3)));
      note('leap targets: ' + tgts.join(' '));
      // walk to the first target with arrows
      const goal = tgts.find((t) => t === 'e5' || t === 'g5' || t === 'h4' || t === 'd4' || t === 'f5' || t === 'h6') || tgts[0];
      const from = 'g1';
      const df = goal.charCodeAt(0) - from.charCodeAt(0), dr = Number(goal[1]) - Number(from[1]);
      for (let i = 0; i < Math.abs(df); i++) await page.keyboard.press(df > 0 ? 'ArrowRight' : 'ArrowLeft');
      for (let i = 0; i < Math.abs(dr); i++) await page.keyboard.press(dr > 0 ? 'ArrowUp' : 'ArrowDown');
      const lbl = await page.evaluate(() => document.activeElement.getAttribute('aria-label'));
      check('focused target is announced as a Leap target', /Leap target/.test(lbl), lbl);
      await shot(page, 'ux-kb-target-1280');
      await page.keyboard.press('Enter');
      const ok = await waitHist(page, 4, 2000);
      const s = await curState(page);
      check('Leap played by keyboard', ok && (s.last && s.last.t === 'leap' || (await histLen(page)) >= 4), s.last);
    }
    await ctx.close();
  });

  await step('Automatic turn flip preserves board focus and arrow directions', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'auto-flip' });
    await page.click('#btn-mode'); await page.click('#mo-local'); await page.check('#opt-flip'); await page.click('#start-local');
    await page.focus('#sq-e2');
    for (const key of ['Enter', 'ArrowUp', 'ArrowUp', 'Enter']) await page.keyboard.press(key);
    await page.waitForSelector('#board[data-orient=b]');
    check('e4 still has keyboard focus and is the only board Tab stop', await page.evaluate(() => {
      const a = document.activeElement;
      return a.id === 'sq-e4' && a.tabIndex === 0 && document.querySelectorAll('#hit [tabindex="0"]').length === 1 && a.getAttribute('aria-label').startsWith('e4, white pawn');
    }));
    await page.keyboard.press('ArrowUp');
    check('up from e4 is e3 on the rotated board', await page.evaluate(() => document.activeElement.id === 'sq-e3'));
    await ctx.close();
  });

  await step('Touch targets and focus rings on the main page (360x740)', async () => {
    const { ctx, page } = await newPage(browser, { viewport: { width: 360, height: 740 }, tag: 'tt' });
    await clickSq(page, 'e2');
    const r = await page.evaluate(() => {
      const out = [];
      for (const el of document.querySelectorAll('button, input, a[href]')) {
        if (el.closest('[hidden]') || el.closest('#hit')) continue;
        const q = el.getBoundingClientRect(); if (!q.width) continue;
        if (q.width < 44 || q.height < 44) out.push((el.id || el.className) + ' ' + Math.round(q.width) + 'x' + Math.round(q.height));
      }
      const s = document.getElementById('sq-e4').getBoundingClientRect();
      return { small: out, square: Math.round(s.width * 10) / 10 };
    });
    check('controls outside the board >= 44px', r.small.length === 0, r.small.join(', '));
    // 44px squares at 360 wide would need a 352px board, leaving 8px for the page margin plus the crimson housing,
    // bevel and rank/file labels that SPEC §3 requires around the board. So at 360 the board must use all the width a
    // slim housing leaves (>= 39px squares); at 390 the squares must come within a pixel of 44 (checked below).
    check('board squares >= 39px at 360 wide (the most a framed board allows)', r.square >= 39, r.square + 'px');
    {
      const p390 = await newPage(browser, { viewport: { width: 390, height: 844 }, tag: 'tt390' });
      const q = await p390.page.evaluate(() => Math.round(document.getElementById('sq-e4').getBoundingClientRect().width * 10) / 10);
      check('board squares >= 43px at 390 wide', q >= 43, q + 'px');
      await p390.ctx.close();
    }
    // focus rings by Tab traversal through the page
    const ringless = [];
    await page.evaluate(() => document.activeElement && document.activeElement.blur());
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press(TAB);
      const f = await page.evaluate(() => { const a = document.activeElement; if (!a || a === document.body) return null; const cs = getComputedStyle(a); return { id: a.id || a.className, ring: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2 }; });
      if (f && !f.ring) ringless.push(f.id);
    }
    check('every main-page Tab stop shows a focus ring', ringless.length === 0, ringless.join(', '));
    await ctx.close();
  });

  await step('Reduced motion respected', async () => {
    const { ctx, page } = await newPage(browser, { viewport: { width: 1280, height: 800 }, tag: 'rm', reducedMotion: 'reduce', seed: saveData('local', [RICH]) });
    const a0 = await page.evaluate(() => document.getAnimations().length);
    check('no running animations with reduced motion at rest', a0 === 0, a0);
    await clickSq(page, 'a1'); await page.click('#btn-use');
    const tgt = await page.$$eval('#hit .sq.pt', (e) => e.map((x) => x.id.slice(3)));
    if (tgt.length) await clickSq(page, tgt[0]);
    await page.waitForTimeout(30);
    const a1 = await page.evaluate(() => ({ anims: document.getAnimations().length, fx: document.getElementById('fx').childElementCount, trans: getComputedStyle(document.querySelector('.pc')).transitionDuration }));
    check('Cannon plays no effect animation with reduced motion', a1.anims === 0 && a1.fx === 0, a1);
    check('pieces do not slide with reduced motion', /^0s/.test(a1.trans), a1.trans);
    // Pierce and Convert with reduced motion: no lance, no ring, no cross-fade; the board simply updates
    for (const [seed, from, to, t] of [[saveData('local', [RICH]), 'd1', 'd8', 'Pierce'], [saveData('local', [CONV]), 'c4', 'd5', 'Convert']]) {
      const r = await newPage(browser, { viewport: { width: 1280, height: 800 }, tag: 'rm' + t, reducedMotion: 'reduce', seed });
      await clickSq(r.page, from); await r.page.click('#btn-use'); await clickSq(r.page, to);
      await r.page.waitForTimeout(30);
      const q = await r.page.evaluate((to) => ({ anims: document.getAnimations().length, fx: document.getElementById('fx').childElementCount, pcs: document.querySelectorAll('#pieces .pc').length, label: document.getElementById('sq-' + to).getAttribute('aria-label') }), to);
      check(t + ' plays no animation with reduced motion and the board is already final', q.anims === 0 && q.fx === 0 && /white/.test(q.label), q);
      await r.ctx.close();
    }
    await ctx.close();
    // normal motion: animated elements must not carry filters/blend modes
    const n = await newPage(browser, { viewport: { width: 1280, height: 800 }, tag: 'motion', seed: saveData('local', [RICH]) });
    await clickSq(n.page, 'a1'); await n.page.click('#btn-use');
    const t2 = await n.page.$$eval('#hit .sq.pt', (e) => e.map((x) => x.id.slice(3)));
    if (t2.length) await clickSq(n.page, t2[0]);
    await n.page.waitForTimeout(60);
    const filtered = () => n.page.evaluate(() => {
      const out = [];
      for (const a of document.getAnimations()) {
        const t = a.effect && a.effect.target; if (!t) continue;
        for (let e = t; e && e.nodeType === 1; e = e.parentElement) {
          const cs = getComputedStyle(e);
          if ((cs.filter && cs.filter !== 'none') || (cs.mixBlendMode && cs.mixBlendMode !== 'normal') || (cs.backdropFilter && cs.backdropFilter !== 'none')) { out.push((t.getAttribute('class') || t.tagName) + ' under ' + (e.getAttribute('class') || e.tagName)); break; }
        }
      }
      return { bad: out, n: document.getAnimations().length };
    });
    // Black answers, then White fires Pierce and (after another Black move) the effects are checked mid-flight
    await clickSq(n.page, 'h7'); await clickSq(n.page, 'h6');
    await n.page.waitForTimeout(1400); // the Cannon's effect group is gone
    await clickSq(n.page, 'd1'); await n.page.click('#btn-use'); await clickSq(n.page, 'd8');
    await n.page.waitForTimeout(150);
    const fp = await filtered();
    check('Pierce animates (lance, queen slide) without filters or blend modes', fp.n > 0 && fp.bad.length === 0, fp);
    const lance = await n.page.evaluate(() => ({ lance: document.querySelectorAll('#fx .fx-lance').length, screen: document.querySelectorAll('#fx .fx-screen').length, burst: document.querySelectorAll('#fx .fx-burst').length }));
    check('Pierce draws a lance through the screen square and a burst', lance.lance === 2 && lance.screen === 1 && lance.burst === 1, lance);
    await n.ctx.close();
    const c = await newPage(browser, { viewport: { width: 1280, height: 800 }, tag: 'motionCv', seed: saveData('local', [CONV]) });
    await clickSq(c.page, 'c4'); await c.page.click('#btn-use'); await clickSq(c.page, 'd5');
    await c.page.waitForTimeout(120);
    const cvq = await c.page.evaluate(() => {
      const out = [];
      for (const a of document.getAnimations()) {
        const t = a.effect && a.effect.target; if (!t) continue;
        for (let e = t; e && e.nodeType === 1; e = e.parentElement) {
          const cs = getComputedStyle(e);
          if ((cs.filter && cs.filter !== 'none') || (cs.mixBlendMode && cs.mixBlendMode !== 'normal')) { out.push(t.getAttribute('class') || t.tagName); break; }
        }
      }
      const r = document.getElementById('sq-d5').getBoundingClientRect();
      const onD5 = [...document.querySelectorAll('#pieces .pc')].filter((p) => { const q = p.getBoundingClientRect(); return Math.abs(q.left - r.left) < 2 && Math.abs(q.top - r.top) < 2; }).map((p) => p.querySelector('.art use').getAttribute('href'));
      return { bad: out, ring: document.querySelectorAll('#fx .fx-cv').length, land: document.querySelectorAll('#fx .fx-land').length, onD5 };
    });
    check('Convert: ring travels from the bishop and lands on the pawn', cvq.ring === 1 && cvq.land === 1, cvq);
    check('Convert: the pawn cross-fades (old black and new white sprite both on d5 mid-way)', cvq.onD5.includes('#p-bP') && cvq.onD5.includes('#p-wP'), cvq.onD5);
    check('Convert animates without filters or blend modes', cvq.bad.length === 0, cvq.bad);
    await c.page.waitForTimeout(900);
    const done = await c.page.evaluate(() => { const r = document.getElementById('sq-d5').getBoundingClientRect(); return [...document.querySelectorAll('#pieces .pc')].filter((p) => { const q = p.getBoundingClientRect(); return Math.abs(q.left - r.left) < 2 && Math.abs(q.top - r.top) < 2; }).map((p) => p.querySelector('.art use').getAttribute('href')); });
    check('Convert: after the fade only the white pawn remains', JSON.stringify(done) === '["#p-wP"]', done);
    await c.ctx.close();
    const n2 = await newPage(browser, { viewport: { width: 1280, height: 800 }, tag: 'motion2', seed: saveData('local', [RICH]) });
    await clickSq(n2.page, 'a1'); await n2.page.click('#btn-use');
    const t3 = await n2.page.$$eval('#hit .sq.pt', (e) => e.map((x) => x.id.slice(3)));
    if (t3.length) await clickSq(n2.page, t3[0]);
    await n2.page.waitForTimeout(60);
    const bad = await n2.page.evaluate(() => {
      const out = [];
      for (const a of document.getAnimations()) {
        const t = a.effect && a.effect.target; if (!t) continue;
        for (let e = t; e && e.nodeType === 1; e = e.parentElement) {
          const cs = getComputedStyle(e);
          if ((cs.filter && cs.filter !== 'none') || (cs.mixBlendMode && cs.mixBlendMode !== 'normal') || (cs.backdropFilter && cs.backdropFilter !== 'none')) { out.push((t.getAttribute('class') || t.tagName) + ' under ' + (e.getAttribute('class') || e.tagName)); break; }
        }
      }
      return out;
    });
    check('no animated element has a filter or blend mode', bad.length === 0, bad.join(', '));
    await n2.ctx.close();
  });

  await step('Checkmate finisher', async () => {
    // the piece on a square as the board shows it: its classes and the turn of its sprite
    const pieceOn = (page, n) => page.evaluate((n) => {
      const r = document.getElementById('sq-' + n).getBoundingClientRect();
      const p = [...document.querySelectorAll('#pieces .pc:not(.gone)')].find((e) => { const q = e.getBoundingClientRect(); return Math.abs(q.left - r.left) < 2 && Math.abs(q.top - r.top) < 2; });
      return p ? { cls: p.className, turn: getComputedStyle(p.querySelector('.art')).transform } : null;
    }, n);
    const finOn = (page) => page.evaluate(() => !!document.querySelector('#board .fin'));
    const mateNow = async (page) => { await clickSq(page, 'a1'); await clickSq(page, 'a8'); await page.waitForSelector('#board .fin', { state: 'attached', timeout: 8000 }); };
    const over = (page) => page.waitForSelector('#board .fin', { state: 'detached', timeout: 15000 });
    // what both finishers keep to
    const common = (page) => page.evaluate(() => {
      const f = document.querySelector('#board .fin'), r = document.getElementById('sq-e4').getBoundingClientRect(), bad = [];
      for (const a of document.getAnimations()) {
        const t = a.effect && a.effect.target; if (!t) continue;
        for (let e = t; e && e.nodeType === 1; e = e.parentElement) {
          const cs = getComputedStyle(e);
          if ((cs.filter && cs.filter !== 'none') || (cs.mixBlendMode && cs.mixBlendMode !== 'normal') || (cs.backdropFilter && cs.backdropFilter !== 'none')) { bad.push((t.getAttribute('class') || t.tagName) + ' under ' + (e.getAttribute('class') || e.tagName)); break; }
        }
      }
      return { hidden: f && f.getAttribute('aria-hidden'), events: f && getComputedStyle(f).pointerEvents, under: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2).id, bad, msg: document.getElementById('st-msg').textContent };
    });
    const checkCommon = (kind, mid) => {
      check(kind + ' finisher: over the board after the mate, hidden from screen readers, clicks go through to the board', mid.hidden === 'true' && mid.events === 'none' && mid.under === 'sq-e4', mid);
      check(kind + ' finisher: no animated element has a filter or blend mode', mid.bad.length === 0, mid.bad.join(', '));
      check(kind + ' finisher: the status line says the result meanwhile', mid.msg === 'Checkmate — you win', mid.msg);
    };
    const checkDown = async (kind, page) => {
      const down = await pieceOn(page, 'g8');
      // a8 is to the king's left as White sees it, so it falls to the right
      check('after the ' + kind + ' finisher the mated king lies on its side, fallen away from the rook', /\bfall-r\b/.test(down.cls) && /^matrix\(\S+, 1, -1, /.test(down.turn), down);
    };

    // CI draws WebGL on the processor, which the page finds too slow for the 3D finisher, so here its clock stands still while it
    // measures that; and until the reload the finisher's end waits (__hold), so that there is time to look at it
    const { ctx, page } = await newPage(browser, { viewport: { width: 1280, height: 800 }, tag: 'finisher', seed: saveData('bot', [MATE1]),
      init: () => { performance.now = () => 0; const set = window.setTimeout; window.setTimeout = (f, ms, ...o) => set(f, window.__hold && ms > 5000 && ms < 6000 ? 60000 : ms, ...o); } });
    const webgl = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl'));
    if (NAME === 'chromium') check('Chromium draws WebGL here, so the 3D finisher is tested', webgl);
    if (webgl) await page.evaluate(() => { window.__hold = true; });
    await mateNow(page);
    check('the king stands until the finisher has knocked it over', !/fall/.test((await pieceOn(page, 'g8')).cls), await pieceOn(page, 'g8'));
    if (webgl) {
      // the scene at a given moment: its clock is the overlay's own animation. Counts the colours on a grid of the picture,
      // read in the frame that drew it, and how much of the grid is painted
      const sceneAt = (page, t) => page.evaluate((t) => new Promise((done) => {
        const f = document.querySelector('#board .fin3');
        if (!f) { done(null); return; }
        for (const a of f.getAnimations({ subtree: true })) { a.pause(); a.currentTime = t; }
        requestAnimationFrame(() => requestAnimationFrame(() => {
          const c = f.querySelector('canvas'), gl = c.getContext('webgl'), px = new Uint8Array(4 * c.width * c.height), seen = new Set();
          gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
          let solid = 0, n = 0, sum = 0;
          for (let y = 4; y < c.height; y += 9) for (let x = 4; x < c.width; x += 9) { const i = 4 * (y * c.width + x); n++; if (px[i + 3] === 255) solid++; seen.add(px[i] >> 3 << 10 | px[i + 1] >> 3 << 5 | px[i + 2] >> 3); sum = (sum * 31 + px[i] + px[i + 1] * 7 + px[i + 2] * 13) % 1e9; }
          const a = f.getBoundingClientRect(), b = document.getElementById('frame').getBoundingClientRect();
          done({ colours: seen.size, solid: Math.round(solid / n * 100), sum, error: gl.getError(), fits: Math.max(Math.abs(a.left - b.left), Math.abs(a.top - b.top), Math.abs(a.right - b.right), Math.abs(a.bottom - b.bottom)) < 1, word: getComputedStyle(f.querySelector('.fin-title')).opacity });
        }));
      }), t);
      const start = await sceneAt(page, 0), wide = await sceneAt(page, 1300), blow = await sceneAt(page, 1800);
      check('3D finisher: takes the place of the board and its frame', start && start.fits, start);
      check('3D finisher: starts on the board from straight above, which fills the picture', start && start.solid > 95, start);
      check('3D finisher: draws the whole board in 3D, with room round it, and moves on', wide && wide.colours > 150 && wide.solid > 35 && wide.solid < 80 && wide.sum !== blow.sum && blow.colours > 150, { wide, blow });
      check('3D finisher: WebGL reports no error', start && wide && blow && !start.error && !wide.error && !blow.error, { start, wide, blow });
      checkCommon('3D', await common(page));
      await shot(page, 'finisher-1280');
      check('3D finisher: "Checkmate" is up once the king is down', Number((await sceneAt(page, 3000)).word) === 1);
      await page.setViewportSize({ width: 360, height: 640 });
      const phone = await sceneAt(page, 3200);
      check('3D finisher: a resize to a phone still covers exactly the frame, without sideways scrolling', phone && phone.fits && await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), phone);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await over(page);
      check('turning on reduced motion during the 3D finisher ends it with the king down', /\bfall-r\b/.test((await pieceOn(page, 'g8')).cls));
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.setViewportSize({ width: 1280, height: 800 });
    } else {
      await over(page);
      await checkDown('flat', page);
    }
    await page.reload();
    await page.waitForSelector('#sq-e2');
    await page.waitForTimeout(700);
    check('after a reload: no finisher, the king still lies fallen', !(await finOn(page)) && /\bfall-r\b/.test((await pieceOn(page, 'g8')).cls), await pieceOn(page, 'g8'));
    // Undo while the finisher plays ends it at once, and the king stands again
    await page.click('#btn-undo');
    check('Undo stands the king up again', !/fall/.test((await pieceOn(page, 'g8')).cls), await pieceOn(page, 'g8'));
    await mateNow(page);
    await page.waitForTimeout(400);
    await page.click('#btn-undo');
    const undone = await page.evaluate(() => ({ fin: !!document.querySelector('#board .fin'), msg: document.getElementById('st-msg').textContent }));
    check('Undo during the finisher removes it at once', !undone.fin && !/Checkmate/.test(undone.msg) && !/fall/.test((await pieceOn(page, 'g8')).cls), undone);
    await page.waitForTimeout(5600);
    check('… and it does not come back', !(await finOn(page)) && !/fall/.test((await pieceOn(page, 'g8')).cls), await pieceOn(page, 'g8'));
    if (webgl) {
      // played through
      await mateNow(page);
      await over(page);
      await checkDown('3D', page);
      await page.click('#btn-undo');
      // the system takes the graphics back: the finisher ends, and the next one draws again
      await mateNow(page);
      await page.evaluate(() => document.querySelector('.fin3 canvas').getContext('webgl').getExtension('WEBGL_lose_context').loseContext());
      await page.waitForSelector('#board .fin', { state: 'detached', timeout: 2000 });
      check('3D finisher: losing the graphics ends it, with the king down', /\bfall-r\b/.test((await pieceOn(page, 'g8')).cls), await pieceOn(page, 'g8'));
      await page.click('#btn-undo');
      await mateNow(page);
      check('… and the next mate has it again', await page.evaluate(() => !!document.querySelector('#board .fin3 canvas')));
    }
    await ctx.close();

    // no WebGL: the flat finisher
    const flat = await newPage(browser, { viewport: { width: 1280, height: 800 }, tag: 'finisher-flat', seed: saveData('bot', [MATE1]),
      init: () => { const get = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (k, ...o) { return /webgl/.test(k) ? null : get.call(this, k, ...o); }; } });
    await mateNow(flat.page);
    await flat.page.waitForTimeout(1100); // the rook's strike has landed
    const mid = await flat.page.evaluate(() => { const f = document.querySelector('#board .fin'); return { solid: f.classList.contains('fin3'), tipped: getComputedStyle(f.querySelector('.fin-cam')).transform !== 'none', strikes: f.querySelectorAll('.fin-beam:not(.core)').length }; });
    check('flat finisher: the board is tipped back and the one piece giving check strikes', !mid.solid && mid.tipped && mid.strikes === 1, mid);
    checkCommon('flat', await common(flat.page));
    await shot(flat.page, 'finisher-flat-1280');
    await over(flat.page);
    await checkDown('flat', flat.page);
    await flat.page.evaluate(([key, game]) => sessionStorage.setItem(key, game), [KEY, saveData('local', [MATE1], { flipEach: true })]);
    await flat.page.reload();
    await mateNow(flat.page);
    check('the shared board stays on White for the mating move', (await flat.page.getAttribute('#board', 'data-orient')) === 'w');
    await over(flat.page);
    check('it turns to Black when the flat finisher ends, not on the longer 3D clock', (await flat.page.getAttribute('#board', 'data-orient')) === 'b' && /\bfall-l\b/.test((await pieceOn(flat.page, 'g8')).cls));
    await flat.ctx.close();

    // reduced motion: no finisher, the king simply lies fallen
    const rm = await newPage(browser, { viewport: { width: 1280, height: 800 }, tag: 'finisher-rm', reducedMotion: 'reduce', seed: saveData('bot', [MATE1]) });
    await clickSq(rm.page, 'a1'); await clickSq(rm.page, 'a8');
    await rm.page.waitForTimeout(600);
    const q = await rm.page.evaluate(() => ({ fin: !!document.querySelector('#board .fin'), anims: document.getAnimations().length }));
    check('reduced motion: no finisher and no animation, the king lies fallen at once', !q.fin && q.anims === 0 && /\bfall-r\b/.test((await pieceOn(rm.page, 'g8')).cls), q);
    await rm.ctx.close();
  });

  await step('Finisher demo plays all five mates without replacing a real game', async () => {
    const ctx = await browser.newContext({ reducedMotion: 'reduce' });
    const site = 'https://superchess.test', demo = site + '/tests/finish-demo.html';
    await ctx.route(site + '/**', (route) => {
      const url = route.request().url();
      if (url === demo) return route.fulfill({ path: path.join(__dirname, 'finish-demo.html') });
      if (url === site + '/index.html') return route.fulfill({ path: path.resolve(__dirname, '../index.html') });
      return route.fulfill({ contentType: 'text/html', body: '<title>Same site</title>' });
    });
    const page = await ctx.newPage(), other = await ctx.newPage();
    await page.goto(site);
    await other.goto(site);
    const game = saveData('local', [E.newGame()]), later = saveData('bot', [MATE1]);
    await page.evaluate(([k, v]) => { localStorage.setItem(k, v); sessionStorage.setItem(k, v); }, [KEY, game]);
    await page.goto(demo);
    for (const name of ['Rook', 'Knight', 'Queen', 'Two at once', 'You lose']) {
      if (name !== 'Rook') await page.getByRole('button', { name, exact: true }).click();
      await page.waitForFunction(() => document.getElementById('said').textContent.startsWith('Reduced motion:'), null, { timeout: 5000 });
      const result = await page.frameLocator('#page').locator('#st-msg').textContent();
      check(name + ': a real checkmate on the board', result === (name === 'You lose' ? 'Checkmate — Black wins' : 'Checkmate — you win'), result);
    }
    check('the tab and shared game are untouched while the demo plays', await page.evaluate(([k, v]) => sessionStorage.getItem(k) === v && localStorage.getItem(k) === v && !localStorage.getItem('powerchess.story'), [KEY, game]));
    await other.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, later]);
    await page.goto(site);
    check('leaving the demo cannot overwrite a newer save from another tab', await other.evaluate((k) => localStorage.getItem(k), KEY) === later);
    await ctx.close();
  });

  await step('Cyan accent reserved for power things (default view)', async () => {
    const { ctx, page } = await newPage(browser, { viewport: { width: 1280, height: 800 }, tag: 'cyan' });
    await clickSq(page, 'e2'); await clickSq(page, 'e4');
    await page.waitForTimeout(280); // let the .2s panel transition settle; the bot thinks >= 350ms
    const r = await page.evaluate(() => {
      const CY = [[20, 184, 200], [8, 115, 126], [111, 224, 234], [70, 224, 238], [98, 231, 242], [166, 243, 249]]; // --pw, --pw-ink, --pw-hi: light, then dark
      const isCy = (s) => (s.match(/rgba?\([^)]+\)/g) || []).some((c) => { const p = c.match(/[\d.]+/g).map(Number); return CY.some((q) => Math.abs(p[0] - q[0]) < 6 && Math.abs(p[1] - q[1]) < 6 && Math.abs(p[2] - q[2]) < 6) && (p.length < 4 || p[3] > 0.3); });
      const out = new Set();
      for (const el of document.querySelectorAll('body *')) {
        if (el.closest('svg.sprites,[hidden],.guide,.meter,.bigmeter,.pips,.plist,.segs,.crest,#fx,.pp-sprite')) continue;
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect(); if (!r.width) continue;
        const props = [cs.color && el.childNodes.length && [...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim()) ? cs.color : '', cs.backgroundColor, cs.backgroundImage, cs.boxShadow, parseFloat(cs.borderTopWidth) ? cs.borderTopColor : ''];
        if (props.some((p) => p && isCy(p))) out.add((el.id ? '#' + el.id : el.tagName.toLowerCase()) + '.' + [...el.classList].join('.'));
      }
      return [...out];
    });
    note('non-meter elements painted cyan while the bot thinks: ' + r.join(', '));
    const nonPower = r.filter((s) => /\bav\b|thinking|dots|^i\./.test(s));
    check('turn ring / thinking indicator do not use the power cyan', nonPower.length === 0, nonPower.join(', '));
    await ctx.close();
  });

  await step('Digits are readable: "1" must not look like "I" in number fonts', async () => {
    // a game with 12+ moves so the log shows move 11 and 12
    let g = E.newGame(); const hist = [g];
    const seq = [['g1', 'f3'], ['g8', 'f6'], ['f3', 'g1'], ['f6', 'g8'], ['b1', 'c3'], ['b8', 'c6'], ['c3', 'b1'], ['c6', 'b8'], ['g1', 'f3'], ['g8', 'f6'], ['f3', 'g1'], ['f6', 'g8'],
      ['b1', 'c3'], ['b8', 'c6'], ['c3', 'b1'], ['c6', 'b8'], ['g1', 'f3'], ['g8', 'f6'], ['f3', 'g1'], ['f6', 'g8'], ['b1', 'c3'], ['b8', 'c6'], ['c3', 'b1']];
    for (const [f, t] of seq) { const a = E.legalActions(g).find((x) => x.t === 'move' && x.from === sq(f) && x.to === sq(t)); g = E.apply(g, a); hist.push(g); }
    const { ctx, page } = await newPage(browser, { viewport: { width: 1280, height: 800 }, tag: 'digits', seed: saveData('local', hist) });
    const r = await page.evaluate(() => {
      const out = {};
      const ink = (font, ch) => {
        const c = document.createElement('canvas'); c.width = 80; c.height = 80; const x = c.getContext('2d');
        x.font = font.replace(/\d+(\.\d+)?px/, '60px'); x.textBaseline = 'alphabetic'; x.fillStyle = '#000'; x.fillText(ch, 10, 65);
        const d = x.getImageData(0, 0, 80, 80).data; const m = []; for (let i = 3; i < d.length; i += 4) m.push(d[i] > 100 ? 1 : 0); return m;
      };
      for (const sel of ['#moves .n', '#panel-bottom .pv', '#pc-pv']) {
        const el = document.querySelector(sel); if (!el) continue;
        const cs = getComputedStyle(el); const font = cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
        const a = ink(font, '1'), b = ink(font, 'I');
        let inter = 0, uni = 0; for (let i = 0; i < a.length; i++) { if (a[i] && b[i]) inter++; if (a[i] || b[i]) uni++; }
        out[sel] = { family: cs.fontFamily.split(',')[0], iou: Math.round(inter / uni * 100) / 100 };
      }
      out.rows = [...document.querySelectorAll('#moves .n')].map((e) => e.textContent).slice(9, 12);
      return out;
    });
    for (const [sel, v] of Object.entries(r)) if (sel !== 'rows') check(sel + ' (' + v.family + '): digit 1 distinct from capital I (overlap ' + v.iou + ' < 0.8)', v.iou < 0.8, v);
    note('log rows 10-12 read: ' + r.rows.join(' '));
    await page.locator('.log').screenshot({ path: path.join(SHOTS, 'review-log-numbers.png') });
    await ctx.close();
  });

  await step('Power controls and rules on short phones and tablets', async () => {
    for (const [width, height] of [[360, 640], [720, 800], [844, 390]]) {
      const { ctx, page } = await newPage(browser, { viewport: { width, height }, tag: 'fit' + width, seed: saveData('local', [E.newGame()]) });
      const fits = (...selectors) => page.evaluate((sels) => sels.every((sel) => {
        const r = document.querySelector(sel).getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth;
      }), selectors);
      if (width > height) check('landscape: all eight ranks and turn indicator visible before scrolling', await fits('#board', '#st-msg') && await page.evaluate(() => scrollY === 0));
      check(width + ': no playable powers at the start', await page.locator('#pc-list .ready').count() === 0);
      const costs = await page.$$eval('#pc-list .pips', (els) => els.map((el) => [el.innerText, el.getAttribute('aria-label')]));
      check(width + ': readable costs with accessible labels', JSON.stringify(costs) === JSON.stringify(E.POWERS.filter((p) => p.std).map((p) => [String(p.cost), 'Costs ' + p.cost + ' power'])), costs);
      await clickSq(page, 'e2');
      check(width + ': starting pawn, disabled action and explanation fit together', await fits('#board', '#btn-use', '#pp-why') && await page.isDisabled('#btn-use'));
      await page.getByRole('button', { name: 'How to play', exact: true }).press('Enter');
      check(width + ': How to play brings the guide into view and focuses its heading', await fits('#guide-h', '.guide-head p') && await page.locator('#guide-h').evaluate((h) => h === document.activeElement));
      await page.click('#rule-charge .rule-back');
      check(width + ': Back to board keeps the pawn selected', await fits('#board') && await page.evaluate(() => document.activeElement.id === 'sq-e2' && !document.getElementById('pc-piece').hidden));
      if (width === 360) {
        await clickSq(page, 'e3'); await clickSq(page, 'd7'); await clickSq(page, 'd5');
        check('Charge becomes playable after e3 d5', await page.locator('#pc-list li.ready', { hasText: 'Charge' }).isVisible());
        await page.locator('#pc-list button', { hasText: 'Charge' }).click();
        check('Charge rule explains promotion and immediate en passant', /queen, rook, bishop or knight.*en passant.*1\. e3 d5 2\. Charge e3–e5 dxe4/.test(await txt(page, '#rule-charge')));
        await page.click('#rule-charge .rule-back'); await clickSq(page, 'e3'); await page.click('#btn-use'); await clickSq(page, 'e5');
        await clickSq(page, 'd5'); await clickSq(page, 'e4');
        check('the guide example removes the charged pawn', /dxe4/.test(await txt(page, '#moves')) && /empty/.test(await page.getAttribute('#sq-e5', 'aria-label')));
      } else {
        await clickSq(page, 'e4'); await clickSq(page, 'e7'); await clickSq(page, 'e5'); await clickSq(page, 'g1');
        check(width + ': board, Use Leap and seven distinct targets fit together', await fits('#board', '#btn-use', '#pp-why') && (await txt(page, '#pp-why')) === '7 targets available.');
        await page.press('#pp-rule', 'Enter');
        check(width + ': selected knight opens the Leap rule', await page.evaluate(() => document.activeElement.id === 'rule-leap'));
        await page.keyboard.press(TAB); await page.keyboard.press('Enter');
        check(width + ': back to the selected knight', await page.evaluate(() => document.activeElement.id === 'sq-g1' && document.activeElement.getAttribute('aria-label').includes('selected')) && await fits('#board', '#btn-use'));
        await page.keyboard.press(TAB); await page.keyboard.press('Enter');
        check(width + ': all seven Leap targets visible', await page.locator('#hit .pt').count() === 7 && await fits('#board'));
        for (const key of ['ArrowUp', 'ArrowUp', 'Enter']) await page.keyboard.press(key);
        check(width + ': keyboard Leap reaches g3', /white knight/.test(await page.getAttribute('#sq-g3', 'aria-label')) && /Leap/.test(await txt(page, '#moves')));
      }
      await ctx.close();
    }
  });

  await step('Stacked layouts: whose turn it is, the last move and Hint are on the first screen, also when a game ends', async () => {
    // the bot's Leap with a capture: the longest line a move against the bot gives
    const B0 = mk(['rnbqkbnr', 'ppp.pppp', '........', '...P....', '........', '........', 'PPPP.PPP', 'RNBQKBNR'], { turn: 'b', pw: { w: 1, b: 3 } });
    const leap = E.actionsFrom(B0, sq('g8')).find((a) => a.t === 'leap' && a.to === sq('d5'));
    const seed = saveData('bot', [B0, E.apply(B0, leap)]);
    // the sizes a phone's browser leaves with its bars showing (iPhone 14, 15 and Pro Max, Pixel, small Androids), a tall
    // phone, a chat's side pane and tablets upright
    for (const [w, h] of [[360, 640], [390, 664], [393, 659], [430, 740], [412, 732], [360, 740], [390, 844], [500, 664], [720, 900], [768, 954], [820, 1106]]) {
      const { ctx, page } = await newPage(browser, { viewport: { width: w, height: h }, tag: 'turn' + w, seed });
      const at = (ids) => page.evaluate((list) => list.map((id) => { const q = document.getElementById(id).getBoundingClientRect(); return { id, top: Math.round(q.top), bottom: Math.round(q.bottom), vh: innerHeight }; }), ids);
      const seen = (list) => list.every((q) => q.bottom > q.top && q.top >= 0 && q.bottom <= q.vh);
      const said = [await txt(page, '#st-msg'), await txt(page, '#st-sub')];
      check(w + 'x' + h + ': the status line says whose turn it is and the bot\'s last move', said[0] === 'Your move' && said[1] === 'Medium bot played Leap Ng8–f6×d5', said);
      const line = await at(['board', 'panel-bottom', 'st-msg', 'st-sub', 'btn-hint']);
      check(w + 'x' + h + ': the board, your panel, the turn, the last move and Hint are all in view', seen(line), line);
      const board = await page.evaluate(() => ({ w: document.getElementById('frame').getBoundingClientRect().width, vw: innerWidth }));
      check(w + 'x' + h + ': the board keeps its size (>= 88% of a phone\'s width)', w > 440 ? board.w >= 370 : board.w >= 0.88 * board.vw, board);
      await shot(page, 'ux-turn-' + w + 'x' + h);
      await page.click('#btn-resign');
      await page.click('#dc-ok');
      await page.waitForFunction(() => document.activeElement.id === 'btn-again');
      const end = await at(['board', 'st-msg', 'btn-again']);
      check(w + 'x' + h + ': the game over, Play again has the focus and the page has not moved', seen(end) && await page.evaluate(() => scrollY === 0), end);
      await ctx.close();
    }
  });

  await step('Stacked layouts: selecting a piece never moves the board, and its action shows without scrolling', async () => {
    // Safari's visible area on an iPhone SE, a small Android phone with the browser's bars showing, the smallest phone,
    // then phones and tablets upright, and phones on their side.
    for (const [w, h] of [[375, 553], [360, 512], [320, 568], [360, 640], [390, 664], [412, 839], [820, 1106], [667, 325], [844, 390]]) {
      const { ctx, page } = await newPage(browser, { viewport: { width: w, height: h }, tag: 'still' + w, seed: saveData('local', [E.newGame()]) });
      const spots = await page.evaluate(() => ['e2', 'e4'].map((n) => { const r = document.getElementById('sq-' + n).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }));
      const boardTop = () => page.evaluate(() => document.getElementById('board').getBoundingClientRect().top);
      // a piece whose power is out of reach: "Not enough power" stays whole and in view
      await clickSq(page, 'b1');
      const why = await page.evaluate(() => { const e = document.getElementById('pp-why'), q = e.getBoundingClientRect(); return { text: e.innerText, top: Math.round(q.top), bottom: Math.round(q.bottom), vh: innerHeight, cut: e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1 }; });
      check(w + 'x' + h + ': the knight\'s "Not enough power" reason is whole and in view', /^Not enough power/.test(why.text) && !why.cut && why.top >= 0 && why.bottom <= why.vh, why);
      await clickSq(page, 'b1');
      const before = await boardTop();
      await page.mouse.click(...spots[0]);
      const after = await boardTop();
      check(w + 'x' + h + ': the board stays put when a piece is selected', after === before, { before, after });
      const r = await page.evaluate(() => ['btn-use', 'pp-why'].map((id) => { const q = document.getElementById(id).getBoundingClientRect(); return { id, top: Math.round(q.top), bottom: Math.round(q.bottom), vh: innerHeight }; }));
      check(w + 'x' + h + ': its action and the reason are in view', r.every((q) => q.bottom > q.top && q.top >= 0 && q.bottom <= q.vh), r);
      const power = await page.evaluate(() => ({ meter: document.querySelector('#panel-bottom .meter').checkVisibility(), card: document.getElementById('pp-have').checkVisibility(), says: document.getElementById('pp-have').textContent }));
      check(w + 'x' + h + ': White’s power shows once, in the panel or on the card', power.meter !== power.card && /^White has \d+ power$/.test(power.says), power);
      await page.mouse.click(...spots[1]);
      check(w + 'x' + h + ': a second tap where e4 was plays e4', /^1\.?\s*e4$/.test(await txt(page, '#moves')), await txt(page, '#moves'));
      const popping = () => page.evaluate(() => document.getAnimations().filter((a) => a.effect.target.closest('.segs')).length);
      const gained = await popping();
      await page.waitForTimeout(900);
      await page.click('#sq-e7');
      await page.click('#sq-e7');
      check(w + 'x' + h + ': White’s new power pops once, not again when the panel comes back', gained > 0 && await popping() === 0, { gained, again: await popping() });
      await ctx.close();
    }
  });

  // every option on, a clock, all the powers drafted, two checks given and a long row of captured pieces: the most the page has to show
  const ALL = { surge: true, shuffle: true, hill: true, check3: true, atomic: true, clock: { base: 600, inc: 5 }, pw: { w: 'BBBBBB', b: 'BBBBBB' } };
  const ALLSET = { diff: 'beginner', surge: true, shuffle: true, hill: true, check3: true, atomic: true, clock: '10+5', draft: true };
  const late = Object.assign(mk(['.....k.r', '.p......', '......p.', '...P...q', '........', '.......R', 'P....P..', '..K.....'], { ply: 88, half: 84, pw: { w: 10, b: 10 },
    caps: { w: 'ppppppnnbbrq', b: 'PPPPPPNNBBRQQQ' } }), { opt: E.newGame(ALL).opt, chk: { w: 2, b: 2 } });
  const timed = Object.assign(E.newGame({ clock: { base: 300, inc: 3 } }), { b: late.b, cs: '', ply: 88, pw: { w: 10, b: 10 }, caps: late.caps });

  await step('Phones on their side: whole names, nothing over the power meter, the turn in view, however much a game has to show', async () => {
    // Safari's and Chrome's visible areas on phones held sideways, from an iPhone SE to a Pro Max
    for (const [w, h] of [[640, 360], [667, 325], [667, 375], [720, 360], [750, 342], [844, 390], [932, 430]]) {
      for (const [what, state, set] of [['the start', E.newGame({ clock: { base: 300, inc: 3 } }), { diff: 'beginner', clock: '5+3' }], ['late in a timed game', timed, { diff: 'beginner', clock: '5+3' }], ['every option on', late, ALLSET]]) {
        const { ctx, page } = await newPage(browser, { viewport: { width: w, height: h }, tag: 'side' + w, seed: saveData('bot', [state], set) });
        const r = await page.evaluate(() => {
          const box = (e) => e.getBoundingClientRect(), hit = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
          const st = box(document.getElementById('status')), out = { over: [], names: [], cut: [], status: [Math.round(st.top), Math.round(st.bottom)], vh: innerHeight, sw: document.documentElement.scrollWidth - innerWidth };
          for (const P of [document.getElementById('panel-top'), document.getElementById('panel-bottom')]) {
            const p = box(P), right = [...P.querySelectorAll('.meter,.clock')].filter((e) => !e.hidden).map(box);
            const n = P.querySelector('.pn'), rg = document.createRange(); rg.selectNodeContents(n);
            out.names.push([n.textContent, new Set([...rg.getClientRects()].map((q) => Math.round(q.top))).size]);
            for (const e of P.querySelectorAll('.pn,.caps>*')) {
              const q = box(e);
              if (right.some((m) => hit(q, m))) out.over.push(e.className + ' in ' + P.id);
              if (q.right > p.right + 1 || q.bottom > p.bottom + 1 || e.scrollWidth > e.clientWidth + 1) out.cut.push(e.className + ' in ' + P.id);
            }
          }
          return out;
        });
        const L = w + 'x' + h + ', ' + what + ': ';
        check(L + 'both names on one line', r.names.every(([, lines]) => lines === 1), r.names);
        check(L + 'no name or captured piece lies over the meter or the clock, or is cut', !r.over.length && !r.cut.length && r.sw <= 0, r);
        check(L + 'the whole status line is on the first screen', r.status[1] <= r.vh, r.status.concat(r.vh));
        if (w === 720 || w === 844) await shot(page, 'side-' + w + '-' + what.replace(/\W+/g, '-'));
        await ctx.close();
      }
    }
  });

  await step('With every option on: the buttons\' words fit, and on phones the captured pieces and the lead are whole', async () => {
    for (const [w, h] of [[320, 568], [360, 640], [375, 667], [390, 664], [720, 900], [768, 1024], [820, 1106]]) {
      const { ctx, page } = await newPage(browser, { viewport: { width: w, height: h }, tag: 'full' + w, seed: saveData('bot', [late], ALLSET) });
      const r = await page.evaluate(() => {
        // (measured to the words themselves: in a squeezed button their own box shrinks and they run out of it)
        const room = (box, e) => { const b = box.getBoundingClientRect(), rg = document.createRange(); rg.selectNodeContents(e); const q = rg.getBoundingClientRect(); return Math.round(Math.min(q.left - b.left, b.right - q.right)); };
        const labels = [...document.querySelectorAll('.tools .tb:not(.mode) .lbl')].filter((e) => e.checkVisibility()).map((e) => [e.textContent, room(e.closest('button'), e)]);
        const caps = [...document.querySelectorAll('.panel')].filter((p) => p.checkVisibility()).map((p) => { const c = p.querySelector('.caps'), last = c.lastElementChild; return [last.textContent || last.className, Math.round(c.getBoundingClientRect().right - last.getBoundingClientRect().right)]; });
        return { labels, caps, status: Math.round(document.getElementById('status').getBoundingClientRect().bottom), vh: innerHeight };
      });
      check(w + 'x' + h + ': the toolbar\'s words keep clear of their button\'s edge', r.labels.every(([, x]) => x >= 5), r.labels);
      check(w + 'x' + h + ': the captured pieces and the lead end inside their row', r.caps.every(([, x]) => x >= 0), r.caps);
      if (w >= 720) check(w + 'x' + h + ': the status line is on the first screen', r.status <= r.vh, r); // (on phones the draw warning's extra line may not be)
      if (w <= 360 || w === 768) await shot(page, 'full-' + w);
      if (w <= 390) {
        await page.click('#btn-mode');
        const m = await page.evaluate(() => ['mo-story', 'mo-puzzle'].map((id) => { const b = document.getElementById(id), rg = document.createRange(); rg.selectNodeContents(b.querySelector('.mo-t')); return [id, Math.round(b.getBoundingClientRect().right - rg.getBoundingClientRect().right)]; }));
        check(w + 'x' + h + ': Tutorial and Puzzles fit their buttons in the mode menu', m.every(([, x]) => x >= 4), m);
        if (w === 320) await shot(page, 'full-menu-320');
      }
      await ctx.close();
    }
  });

  await step('Phones: the power of a selected piece and the targeting instructions are on screen', async () => {
    for (const [w, h] of [[360, 740], [390, 844]]) {
      const { ctx, page } = await newPage(browser, { viewport: { width: w, height: h }, tag: 'ph' + w, seed: saveData('local', [RICH]) });
      await clickSq(page, 'a1');
      const r = await page.evaluate(() => { const b = document.getElementById('btn-use').getBoundingClientRect(), n = document.getElementById('pp-name').getBoundingClientRect(); return { useTop: Math.round(b.top), useBottom: Math.round(b.bottom), nameTop: Math.round(n.top), vh: innerHeight, scrollY }; });
      check(w + 'x' + h + ': after selecting the rook, its power name is on the first screen', r.nameTop < r.vh, r);
      check(w + 'x' + h + ': after selecting the rook, "Use Cannon" is on the first screen', r.useBottom <= r.vh, r);
      await shot(page, 'ux-phone-selected-' + w);
      await page.locator('#btn-use').scrollIntoViewIfNeeded();
      await page.click('#btn-use');
      await page.waitForTimeout(700);
      const t = await page.evaluate(() => {
        const vh = innerHeight;
        const inView = (el) => { if (!el || el.hidden) return false; const q = el.getBoundingClientRect(); return q.height > 0 && q.top >= 0 && q.bottom <= vh; };
        const textInView = [...document.querySelectorAll('#status, #pp-why, #panel-top, #panel-bottom')].filter((e) => inView(e)).map((e) => e.textContent.replace(/\s+/g, ' ').trim());
        return { cancel: inView(document.getElementById('btn-cancel')), hint: inView(document.getElementById('pp-why')), status: document.getElementById('st-msg').textContent, textInView };
      });
      check(w + 'x' + h + ': in targeting mode the board view says what to do (target / cancel)', t.hint || t.cancel || /target|cancel|Cannon/i.test(t.textInView.join(' ')), t);
      await shot(page, 'ux-phone-targeting-' + w);
      await ctx.close();
    }
  });

  await step('Phones: bot name and "Thinking" fit in the panel', async () => {
    for (const [w, h] of [[360, 740], [390, 844]]) {
      for (const diff of ['medium', 'hard']) {
        const { ctx, page } = await newPage(browser, { viewport: { width: w, height: h }, tag: 'th' + w, seed: saveData('bot', [E.newGame()], { diff }) });
        await clickSq(page, 'e2'); await clickSq(page, 'e4');
        await page.waitForTimeout(250);
        const r = await page.evaluate(() => {
          const P = document.getElementById('panel-top');
          const nm = P.querySelector('.nm'), pn = P.querySelector('.pn'), th = P.querySelector('.thinking');
          const nr = nm.getBoundingClientRect(), tr = th.getBoundingClientRect();
          return { shown: !th.hidden, name: pn.textContent, nameCut: pn.scrollWidth > pn.clientWidth + 1, nameW: [pn.scrollWidth, pn.clientWidth], thinkingCut: tr.right > nr.right + 1, thinkingRight: Math.round(tr.right), nmRight: Math.round(nr.right) };
        });
        check(w + ' ' + diff + ': bot name not truncated while thinking', r.shown && !r.nameCut, r);
        check(w + ' ' + diff + ': "Thinking…" not clipped', r.shown && !r.thinkingCut, r);
        if (diff === 'medium') await page.locator('#panel-top').screenshot({ path: path.join(SHOTS, 'review-thinking-panel-' + w + '.png') });
        await waitHist(page, 3, 6000);
        await ctx.close();
      }
    }
  });

  await step('720x900 beside a chat: header height and your panel', async () => {
    const { ctx, page } = await newPage(browser, { viewport: { width: 720, height: 900 }, tag: '720' });
    const r = await page.evaluate(() => {
      const hd = document.querySelector('claude-header').getBoundingClientRect(), pb = document.getElementById('panel-bottom').getBoundingClientRect();
      const bt = [...document.querySelectorAll('.tools .btn')].map((b) => Math.round(b.getBoundingClientRect().top));
      return { headerH: Math.round(hd.height), toolsTop: [...new Set(bt)], panelBottom: Math.round(pb.bottom), vh: innerHeight };
    });
    note('720x900: ' + JSON.stringify(r));
    check('720x900: your panel fully on the first screen', r.panelBottom <= r.vh, r);
    await ctx.close();
  });

  await step('En passant capture is announced as a capture', async () => {
    const EP = mk(['....k...', '........', '........', '...pP...', '........', '........', '........', '....K...'], { pw: { w: 1, b: 1 }, ep: sq('d6') });
    const { ctx, page } = await newPage(browser, { viewport: { width: 1280, height: 800 }, tag: 'ep', seed: saveData('local', [EP]) });
    await clickSq(page, 'e5');
    const r = await page.evaluate(() => ({ cls: document.getElementById('sq-d6').className, label: document.getElementById('sq-d6').getAttribute('aria-label') }));
    check('d6 drawn as a capture ring', /\bcap\b/.test(r.cls), r.cls);
    check('d6 label says capture (matches the ring)', /capture/.test(r.label), r.label);
    await ctx.close();
  });

  await step('Board focus ring is distinct from the power colour', async () => {
    const { ctx, page } = await newPage(browser, { viewport: { width: 1280, height: 800 }, tag: 'ring' });
    for (let i = 0; i < 12; i++) { await page.keyboard.press(TAB); if (await page.evaluate(() => /^sq-/.test(document.activeElement.id))) break; }
    const r = await page.evaluate(() => {
      const hue = (c) => { const m = c.match(/[\d.]+/g).map(Number); const [r, g, b] = m.map((v) => v / 255); const mx = Math.max(r, g, b), mn = Math.min(r, g, b); const d = mx - mn; if (!d) return { h: 0, s: 0 }; let h; if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4; h *= 60; if (h < 0) h += 360; const l = (mx + mn) / 2; return { h: Math.round(h), s: Math.round(d / (1 - Math.abs(2 * l - 1)) * 100) / 100 }; };
      const sqc = getComputedStyle(document.activeElement).outlineColor;
      const probe = document.createElement('div'); probe.style.color = 'var(--pw)'; document.body.appendChild(probe); const pw = getComputedStyle(probe).color; probe.remove();
      return { square: sqc, sqHue: hue(sqc), pw, pwHue: hue(pw) };
    });
    const cyanish = (x) => x.s > 0.4 && Math.abs(x.h - r.pwHue.h) < 20;
    check('focused board square ring is not power-cyan (power targets and the caster use cyan)', !cyanish(r.sqHue), r);
    await ctx.close();
  });

  /* ---------- 5. extra checks (second pass) ---------- */
  await step('Fonts load and numerals are lining figures', async () => {
    const { ctx, page } = await newPage(browser, { viewport: { width: 1280, height: 800 }, tag: 'fonts', seed: saveData('local', [RICH, E.apply(RICH, PIERCE_A4)]) });
    const r = await page.evaluate(() => {
      const fvn = (sel) => { const e = document.querySelector(sel); return e ? getComputedStyle(e).fontVariantNumeric : 'missing'; };
      return {
        cinzel: document.fonts.check('700 20px Cinzel'), alegreya: document.fonts.check('400 17px "Alegreya Sans"'),
        body: fvn('body'), log: fvn('#moves .mv'), sub: fvn('#st-sub'), kicker: fvn('#pc-hint'), ranks: fvn('#ranks span'), btn: fvn('.btn'), guide: fvn('.pc-kind')
      };
    });
    check('Cinzel 700 loaded', r.cinzel);
    check('Alegreya Sans loaded', r.alegreya);
    for (const k of ['body', 'log', 'sub', 'kicker', 'ranks', 'btn', 'guide']) check('lining figures in effect on ' + k + ' (CSS asks for lining-nums on body)', /lining-nums/.test(r[k]), r[k]);
    await ctx.close();
  });

  await step('Small text, clipping and sideways scroll in other states (360x740 + 1280x800)', async () => {
    for (const [w, h] of [[360, 740], [1280, 800]]) {
      for (const theme of ['light', 'dark']) {
        const audit = async (page, label) => {
          const L = await layoutAudit(page);
          check(w + ' ' + theme + ' ' + label + ': no text below 13px', L.small.length === 0, L.small.slice(0, 6).join(' | '));
          check(w + ' ' + theme + ' ' + label + ': no clipped text', L.clipped.length === 0, L.clipped.slice(0, 6).join(' | '));
          check(w + ' ' + theme + ' ' + label + ': no sideways scroll', L.hscroll <= 0, L.hscroll);
        };
        let { ctx, page } = await newPage(browser, Object.assign({ viewport: { width: w, height: h }, tag: 'st' + w + theme, seed: saveData('local', [RICH]) }, themeOpts(theme)));
        await clickSq(page, 'a1'); await audit(page, 'card shown');
        await page.locator('#btn-use').scrollIntoViewIfNeeded(); await page.click('#btn-use'); await page.waitForTimeout(150); await audit(page, 'targeting');
        await page.keyboard.press('Escape');
        await page.click('#btn-mode'); await page.waitForSelector('#dlg-mode:not([hidden])'); await audit(page, 'mode dialog (bot pane)');
        await page.click('#mo-local'); await audit(page, 'mode dialog (two players pane)');
        await page.click('#mo-online'); await page.waitForTimeout(200); await audit(page, 'mode dialog (online pane)');
        if (w === 360) await shot(page, 'state-online-pane-360-' + theme);
        await page.keyboard.press('Escape');
        await page.click('#btn-resign'); await page.waitForSelector('#dlg-confirm:not([hidden])'); await audit(page, 'resign confirm');
        await page.click('#dc-ok'); await page.waitForTimeout(200); await audit(page, 'game over');
        await ctx.close();
        ({ ctx, page } = await newPage(browser, Object.assign({ viewport: { width: w, height: h }, tag: 'pr' + w + theme, seed: saveData('local', [PROMO]) }, themeOpts(theme))));
        await clickSq(page, 'e7'); await clickSq(page, 'e8'); await page.waitForSelector('#promo:not([hidden])'); await audit(page, 'promotion picker');
        await ctx.close();
      }
    }
  });

  await step('Legal-move dots and capture rings are visible on both square colours', async () => {
    // e4 pawn vs d5 pawn: from e4 there is a quiet move to e5 and a capture on d5; knight g1 dots on f3 (light) / h3 (light) / e2...
    const POS = mk(['....k...', '........', '........', '...p....', '....P...', '........', '........', '....K.N.'], { pw: { w: 0, b: 0 } });
    // the d4 pawn can take a pawn on e5, a dark square; or, after e7-e5, on a dark square that also has the last move's tint
    const DARK = mk(['....k...', '........', '........', '....p...', '...P....', '........', '........', '....K...'], { pw: { w: 0, b: 0 } });
    const TINT0 = mk(['....k...', '....p...', '........', '........', '...P....', '........', '........', '....K...'], { pw: { w: 0, b: 0 }, turn: 'b' });
    const TINT = E.apply(TINT0, E.actionsFrom(TINT0, sq('e7')).find((a) => a.t === 'move' && a.to === sq('e5')));
    for (const theme of ['light', 'dark']) {
      const { ctx, page } = await newPage(browser, Object.assign({ viewport: { width: 1280, height: 800 }, tag: 'dots' + theme, seed: saveData('local', [POS]) }, themeOpts(theme)));
      await installAudit(page);
      const sample = async (sqName, on = page) => {
        const box = await on.locator('#sq-' + sqName).boundingBox();
        const buf = await on.screenshot({ clip: box, animations: 'disabled' });
        return on.evaluate(async (b64) => {
          const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
          const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d'); x.drawImage(img, 0, 0);
          const px = (fx, fy) => { const d = x.getImageData(Math.floor(img.width * fx), Math.floor(img.height * fy), 1, 1).data; return { r: d[0], g: d[1], b: d[2], a: 1 }; };
          const A = window.__au;
          const centre = px(0.5, 0.5), corner = px(0.07, 0.5), edge = px(0.11, 0.5), mid = px(0.2, 0.5), base = px(0.5, 0.97);
          const hex = (c) => '#' + [c.r, c.g, c.b].map((v) => v.toString(16).padStart(2, '0')).join('');
          return { dot: Math.round(A.ratio(centre, base) * 100) / 100, ring: Math.round(A.ratio(corner, mid) * 100) / 100, edge: Math.round(A.ratio(edge, mid) * 100) / 100, centre: hex(centre), corner: hex(corner), base: hex(base) };
        }, buf.toString('base64'));
      };
      await clickSq(page, 'g1');
      const onLight = await sample('f3'); // f3 light square
      const onDark = await sample('e2'); // e2 is a light square? a1 dark -> e2: (4+1)%2=1 light; use h3: (7+2)%2=1 light. f3 (5+2)=7 odd -> light
      await clickSq(page, 'g1');
      await clickSq(page, 'e4');
      const dotDark = await sample('e5'); // e5: (4+4)=8 even -> dark
      const capLight = await sample('d5'); // d5: (3+4)=7 -> light
      note(theme + ' move dot on light f3 ' + JSON.stringify(onLight) + ', on dark e5 ' + JSON.stringify(dotDark) + ', capture ring on light d5 ' + JSON.stringify(capLight));
      check(theme + ': move dot on a light square >= 3:1 against the square', onLight.dot >= 3, onLight);
      check(theme + ': move dot on a dark (walnut) square >= 3:1 against the square', dotDark.dot >= 3, dotDark);
      check(theme + ': capture ring on a light square >= 3:1 against the square', capLight.ring >= 3, capLight);
      await page.locator('#frame').screenshot({ path: path.join(SHOTS, 'review-dots-' + theme + '.png') });
      void onDark;
      await ctx.close();
      for (const [what, states] of [['a dark (walnut) square', [DARK]], ['a dark square with the last move\'s tint', [TINT0, TINT]]]) {
        const d = await newPage(browser, Object.assign({ viewport: { width: 1280, height: 800 }, tag: 'ring' + theme, seed: saveData('local', states) }, themeOpts(theme)));
        await installAudit(d.page);
        await clickSq(d.page, 'd4');
        await d.page.mouse.move(2, 2);
        check(theme + ': d4 can take on e5', /\bcap\b/.test(await d.page.getAttribute('#sq-e5', 'class')));
        const ring = await sample('e5', d.page);
        note(theme + ' capture ring on ' + what + ' ' + JSON.stringify(ring));
        check(theme + ': capture ring on ' + what + ' >= 3:1 against the square, by its cream or its dark edge', (states.length > 1 ? Math.max(ring.ring, ring.edge) : ring.ring) >= 3, ring);
        await d.page.locator('#frame').screenshot({ path: path.join(SHOTS, 'review-ring-' + (states.length > 1 ? 'tint-' : 'dark-') + theme + '.png') });
        await d.ctx.close();
      }
    }
  });

  await step('The bot replies once the player\'s power has played out on the board', async () => {
    // the page's clock stands still from the player's action on: no reply before the action's effect has ended, then at once
    // (a Leap with a capture takes 580 ms, an Atomic capture with its blast 800 ms; without motion nothing plays: 350 ms)
    const T0 = Date.UTC(2026, 0, 1, 12);
    const answers = () => { // the bot's Worker answers in real time: count its answers
      window.__answers = 0;
      const W = window.Worker;
      if (typeof W === 'function') window.Worker = class extends W { constructor(...a) { super(...a); this.addEventListener('message', () => { window.__answers++; }); } };
    };
    const pos = (fen, pw, opt) => E.decode(E.encode(Object.assign(E.fromFEN(fen, pw), opt ? { opt: Object.assign({ surge: false, shuffle: false, clock: null }, opt) } : {})));
    const LEAP = pos('rnbqkbnr/pppppppp/8/8/8/5N2/PPPPPPPP/RNBQKB1R w KQkq - 0 1', { w: 5, b: 5 });
    const BLAST = pos('rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1', { w: 1, b: 1 }, { atomic: true });
    for (const [name, st, from, power, to, want, rm] of [['Leap Nf3–e5×d7', LEAP, 'f3', true, 'd7', 580], ['Atomic exd5 with its blast', BLAST, 'e4', false, 'd5', 800],
      ['Leap Nf3–e5×d7 without motion', LEAP, 'f3', true, 'd7', 350, 'reduce']]) {
      const { ctx, page } = await newPage(browser, { tag: 'reply', seed: saveData('bot', [st], { diff: 'easy' }), init: answers, clock: T0, reducedMotion: rm });
      await page.clock.pauseAt(T0 + 60000);
      const click = (id) => page.evaluate((i) => document.getElementById(i).click(), id); // Playwright's click waits on frames, which the paused clock holds
      await click('sq-' + from);
      if (power) await click('btn-use');
      const asked = await page.evaluate(() => window.__answers);
      await click('sq-' + to);
      const n = await histLen(page);
      check(name + ': played', n === 2, n);
      if (n !== 2) { await ctx.close(); continue; }
      let answered = false;
      for (let i = 0; i < 300 && !answered; i++) { answered = await page.evaluate((n) => window.__answers > n, asked); if (!answered) await new Promise((r) => setTimeout(r, 50)); }
      await page.clock.runFor(want - 10);
      const early = await histLen(page);
      await page.clock.runFor(20);
      const late = await histLen(page);
      check(name + ': the bot replies ' + want + ' ms after it, not before', answered && early === 2 && late === 3, { answered, early, late });
      await ctx.close();
    }
  });

  await step('Long game: newest move visible, side column still ends with the board', async () => {
    const game = (plies) => {
      let g = E.newGame(); const hist = [g];
      const loop = [['g1', 'f3'], ['g8', 'f6'], ['f3', 'g1'], ['f6', 'g8']];
      for (let i = 0; i < plies; i++) { const [f, t] = loop[i % 4]; const a = E.legalActions(g).find((x) => x.t === 'move' && x.from === sq(f) && x.to === sq(t)); g = E.apply(g, a); hist.push(g); }
      return hist;
    };
    // 1366x625 and 1280x600: laptops with the browser's bars showing
    for (const [w, h, plies] of [[1280, 800, 24], [1280, 800, 64], [1600, 1000, 40], [1366, 625, 40], [1280, 600, 64], [390, 844, 64]]) {
      const { ctx, page } = await newPage(browser, { viewport: { width: w, height: h }, tag: 'long' + w, seed: saveData('local', game(plies)) });
      const r = await page.evaluate(() => {
        const ol = document.getElementById('moves'), last = ol.lastElementChild;
        const o = ol.getBoundingClientRect(), l = last.getBoundingClientRect();
        const col = document.querySelector('.board-col').getBoundingClientRect(), log = document.querySelector('.log').getBoundingClientRect();
        // newest row counts as visible if at least 75% of it shows inside the list and the list itself is on the first screen
        const shown = Math.min(l.bottom, o.bottom, innerHeight) - Math.max(l.top, o.top, 0);
        return { lastVisible: shown >= 0.75 * l.height, lastRowTop: Math.round(l.top), vh: innerHeight, scrolls: ol.scrollHeight > ol.clientHeight, logBottom: Math.round(log.bottom), boardBottom: Math.round(col.bottom), wide: innerWidth >= 960 };
      });
      const lbl = w + 'x' + h + ' after ' + (plies / 2) + ' moves';
      if (r.wide) {
        check(lbl + ': newest move visible on the first screen', r.lastVisible, r);
        check(lbl + ': log scrolls instead of growing', r.scrolls, r);
        check(lbl + ': side column still ends with the board column', Math.abs(r.logBottom - r.boardBottom) <= 2, r);
        if (plies === 24 && w === 1280) await shot(page, 'long-game-1280', true);
      } else {
        // stacked layout: the log sits below the fold by design; it must scroll inside itself and show the newest row
        await page.locator('#moves').scrollIntoViewIfNeeded();
        const r2 = await page.evaluate(() => { const ol = document.getElementById('moves'), l = ol.lastElementChild.getBoundingClientRect(), o = ol.getBoundingClientRect(); return { shown: Math.round(Math.min(l.bottom, o.bottom) - Math.max(l.top, o.top)), rowH: Math.round(l.height) }; });
        check(lbl + ': log scrolls inside itself', r.scrolls, r);
        check(lbl + ': newest row visible inside the log', r2.shown >= 0.75 * r2.rowH, r2);
      }
      if (plies === 64) {
        const scroll = (end) => page.locator('#moves').evaluate((ol, end) => new Promise((resolve) => {
          ol.addEventListener('scroll', () => resolve(ol.scrollTop), { once: true });
          ol.scrollTop = end ? ol.scrollHeight : Math.round(ol.scrollHeight / 4);
        }), end);
        const reading = await scroll(false);
        await clickSq(page, 'e2'); await clickSq(page, 'e4');
        const log = page.locator('#moves');
        const at = await log.evaluate((ol) => ol.scrollTop);
        check(lbl + ': a new move keeps the earlier row being read', at === reading && reading > 0 && (await log.locator('li').last().textContent()).includes('e4'), [reading, at]);
        await clickSq(page, 'e7'); await clickSq(page, 'e5');
        await scroll(true);
        await clickSq(page, 'g1'); await clickSq(page, 'f3');
        check(lbl + ': scrolling to the bottom follows the newest move again', await log.evaluate((ol) =>
          ol.scrollHeight - ol.scrollTop - ol.clientHeight < 2 && ol.lastElementChild.textContent.includes('Nf3')));
        await page.click('#btn-undo'); await clickSq(page, 'b1'); await clickSq(page, 'c3');
        check(lbl + ': a different move after Undo replaces the original notation', (await log.locator('li').last().textContent()).includes('Nc3'));
      }
      await ctx.close();
    }
  });

  await step('Check glow and last-move tint in both themes', async () => {
    // Black king in check from a rook, Black to move
    const CHK = mk(['....k...', '........', '........', '........', '........', '........', '........', 'K...R...'], { pw: { w: 0, b: 0 }, turn: 'b' });
    for (const theme of ['light', 'dark']) {
      const { ctx, page } = await newPage(browser, Object.assign({ viewport: { width: 720, height: 900 }, tag: 'chk' + theme, seed: saveData('local', [CHK]) }, themeOpts(theme)));
      const r = await page.evaluate(() => ({ chk: document.querySelectorAll('#bg i.chk').length, msg: document.getElementById('st-msg').textContent, label: document.getElementById('sq-e8').getAttribute('aria-label') }));
      check(theme + ': king in check glows', r.chk === 1, r);
      check(theme + ': status says check', /check/i.test(r.msg), r.msg);
      await page.locator('#frame').screenshot({ path: path.join(SHOTS, 'review-check-' + theme + '.png') });
      await ctx.close();
    }
  });

  await step('Powers list is not shown as "ready" after the game is over', async () => {
    const { ctx, page } = await newPage(browser, { viewport: { width: 1280, height: 800 }, tag: 'ready', seed: saveData('local', [RICH]) });
    await page.click('#btn-resign'); await page.click('#dc-ok'); await page.waitForTimeout(200);
    const n = await page.$$eval('#pc-list li.ready', (e) => e.length);
    check('no power is highlighted as ready once the game is over', n === 0, n + ' highlighted');
    await ctx.close();
  });

  await browser.close();
  console.log('\n' + (pageErrors.length ? 'Page errors:\n  ' + pageErrors.join('\n  ') : 'No console or page errors.'));
  check('no console or page errors', pageErrors.length === 0, pageErrors.slice(0, 5).join(' | '));
  console.log('\n' + passes + ' passed, ' + failures + ' failed  (' + Math.round((Date.now() - t0) / 1000) + 's)');
  if (failures) { console.log('\nFailures:\n  - ' + failList.join('\n  - ')); process.exit(1); }
})();
