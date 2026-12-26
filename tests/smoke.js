// End-to-end smoke test for the built index.html (engine + UI together).
// Run: node tests/smoke.js   (exits non-zero on any failure)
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
// WebKit follows Safari on macOS: plain Tab only reaches text fields and tabindex elements, Option+Tab reaches every
// control (as plain Tab does with Full Keyboard Access on). Walk the controls with Option+Tab there.
const TAB = NAME === 'webkit' ? 'Alt+Tab' : 'Tab';
const STUB = () => { window.claude = { use: async (n) => null }; };

let failures = 0, passes = 0;
function check(name, cond, detail) {
  if (cond) { passes++; console.log('  ok   ' + name); }
  else { failures++; console.log('  FAIL ' + name + (detail !== undefined ? '  -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
async function step(name, fn) {
  console.log('\n# ' + name);
  try { await fn(); } catch (e) { failures++; console.log('  FAIL (exception) ' + name + ': ' + (e && e.stack || e)); }
}

/* ---------- position helpers ---------- */
// rows from rank 8 down to rank 1
function boardFromRows(rows) { let out = ''; for (let r = 0; r < 8; r++) out += rows[7 - r]; return out; }
function mk(rows, extra) { return Object.assign(E.newGame(), { b: boardFromRows(rows), cs: '', ply: 20 }, extra); }
const sq = (n) => E.sq(n);
function saveData(mode, states, settings) {
  return JSON.stringify({ v: 2, mode, settings: Object.assign({ diff: 'medium', sideChoice: 'w', human: 'w', flipEach: false, flipped: false }, settings || {}), history: states.map((s) => E.encode(s)), online: null });
}
// One rich position where White can use all six powers.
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
// White's c4 bishop touches the black d5 pawn diagonally: Convert d5 is the only Convert.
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
// White has a full meter and has lost a knight and a bishop (in Black's captures): Revive onto f1 or e2, next to the king.
const REV = mk([
  'r...k..r',
  'ppp..ppp',
  '...n....',
  '........',
  '........',
  '....P...',
  'PPPP.PPP',
  'R.BQK..R'
], { pw: { w: 10, b: 10 }, caps: { w: '', b: 'NB' } });
// A v1 save (rules version 1): a local game with Ward and Freeze in its history, saved right after a Freeze.
const V1_SAVE = JSON.stringify(require('./fixtures/v1-save.json'));

/* ---------- page helpers ---------- */
const errors = [];
async function newPage(browser, opts) {
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 1280, height: 800 }, deviceScaleFactor: 1, reducedMotion: opts.reducedMotion || 'no-preference' });
  await ctx.addInitScript(SEEN_INTRO);
  if (opts.stub !== false) await ctx.addInitScript(STUB);
  if (opts.theme) await ctx.addInitScript((t) => {
    const set = () => { if (document.documentElement) { document.documentElement.setAttribute('data-theme', t); return true; } return false; };
    if (!set()) { const mo = new MutationObserver(() => { if (set()) mo.disconnect(); }); mo.observe(document, { childList: true }); }
  }, opts.theme);
  const page = await ctx.newPage();
  const tag = opts.tag || 'page';
  page.on('console', (m) => { if (m.type() === 'error') errors.push(tag + ' console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push(tag + ' pageerror: ' + e.message));
  await page.goto(URL + (opts.query || ''));
  await page.waitForSelector('#sq-e2');
  return { ctx, page };
}
async function readSave(page) { return page.evaluate((k) => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }, KEY); }
async function histLen(page) { const d = await readSave(page); return d && d.history ? d.history.length : 0; }
async function curState(page) { const d = await readSave(page); return E.decode(d.history[d.history.length - 1]); }
async function seed(page, data) {
  await page.evaluate(([k, v]) => { sessionStorage.removeItem(k); localStorage.setItem(k, v); }, [KEY, data]);
  await page.reload();
  await page.waitForSelector('#sq-e2');
  await page.waitForTimeout(150);
}
async function clickSq(page, name) { await page.click('#sq-' + name); }
async function waitFor(page, fn, arg, timeout) { await page.waitForFunction(fn, arg, { timeout: timeout || 8000 }); }
async function waitHist(page, n, timeout) {
  const t0 = Date.now();
  while (Date.now() - t0 < (timeout || 8000)) { if (await histLen(page) >= n) return true; await page.waitForTimeout(60); }
  return false;
}
// Board as the screen shows it: aria-labels of the square buttons + positions of visible piece sprites.
async function screenBoard(page) {
  return page.evaluate(() => {
    const out = { labels: {}, sprites: {}, extra: [] };
    const cells = [...document.querySelectorAll('#hit .sq')];
    const rects = cells.map((c) => [c.id.slice(3), c.getBoundingClientRect()]);
    for (const c of cells) out.labels[c.id.slice(3)] = c.getAttribute('aria-label');
    for (const pc of document.querySelectorAll('#pieces .pc')) {
      if (pc.classList.contains('gone')) continue;
      const r = pc.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const hit = rects.find(([, q]) => cx > q.left && cx < q.right && cy > q.top && cy < q.bottom);
      const href = pc.querySelector('.art use').getAttribute('href');
      if (!hit) { out.extra.push(href); continue; }
      if (out.sprites[hit[0]]) out.extra.push(hit[0] + ' dup ' + href);
      out.sprites[hit[0]] = href;
    }
    return out;
  });
}
const PN = { P: 'pawn', N: 'knight', B: 'bishop', R: 'rook', Q: 'queen', K: 'king' };
async function checkScreenMatches(page, s, label) {
  await page.waitForTimeout(650); // let slides / fades finish
  const sb = await screenBoard(page);
  const bad = [];
  for (let i = 0; i < 64; i++) {
    const n = E.name(i), p = s.b[i];
    const lab = sb.labels[n] || '';
    if (p === '.') {
      if (!/^\w\d, empty/.test(lab)) bad.push(n + ' label ' + lab);
      if (sb.sprites[n]) bad.push(n + ' has sprite ' + sb.sprites[n]);
    } else {
      const col = p === p.toUpperCase() ? 'white' : 'black';
      if (!lab.startsWith(n + ', ' + col + ' ' + PN[p.toUpperCase()])) bad.push(n + ' label ' + lab);
      const want = '#p-' + (col === 'white' ? 'w' : 'b') + p.toUpperCase();
      if (sb.sprites[n] !== want) bad.push(n + ' sprite ' + sb.sprites[n] + ' want ' + want);
    }
  }
  if (sb.extra.length) bad.push('stray sprites ' + sb.extra.join(','));
  check(label + ': screen matches board', bad.length === 0, bad.slice(0, 6).join('; '));
}
async function text(page, sel) { return (await page.textContent(sel)).replace(/\s+/g, ' ').trim(); }
async function visible(page, sel) { return page.isVisible(sel); }
async function classes(page, sel) { return page.getAttribute(sel, 'class'); }
async function selectedSq(page) { return page.$$eval('#hit .sq', (els) => els.filter((e) => /selected/.test(e.getAttribute('aria-label'))).map((e) => e.id.slice(3))); }
async function ptTargets(page) { return page.$$eval('#hit .sq.pt', (els) => els.map((e) => e.id.slice(3)).sort()); }

/* ---------- contrast ---------- */
async function contrastReport(page, selectors) {
  return page.evaluate((sels) => {
    const OVER = { '#files span': '--crimson-hi', '#ranks span': '--crimson-hi' };
    function probe(v, host) { const d = document.createElement('div'); d.style.backgroundColor = 'var(' + v + ')'; host.appendChild(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c; }
    function parse(c) {
      const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null;
      const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
      return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
    }
    function lum(c) { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); }
    function bgOf(el) {
      const stack = [];
      for (let e = el; e; e = e.parentElement) {
        const c = parse(getComputedStyle(e).backgroundColor);
        if (c && c.a > 0) { stack.push(c); if (c.a >= 1) break; }
      }
      let base = { r: 255, g: 255, b: 255 };
      for (let i = stack.length - 1; i >= 0; i--) { const c = stack[i]; base = { r: c.r * c.a + base.r * (1 - c.a), g: c.g * c.a + base.g * (1 - c.a), b: c.b * c.a + base.b * (1 - c.a) }; }
      return base;
    }
    const out = [];
    for (const s of sels) {
      const el = document.querySelector(s);
      if (!el || !el.offsetParent && getComputedStyle(el).position !== 'fixed') { out.push({ s, missing: true }); continue; }
      const cs = getComputedStyle(el);
      const fg = parse(cs.color), bg = OVER[s] ? parse(probe(OVER[s], el.parentElement)) : bgOf(el);
      const L1 = lum(fg), L2 = lum(bg);
      const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
      const size = parseFloat(cs.fontSize), w = Number(cs.fontWeight);
      out.push({ s, ratio: Math.round(ratio * 100) / 100, large: size >= 24 || (size >= 18.6 && w >= 700), fg: cs.color, size });
    }
    return out;
  }, selectors);
}

/* ================= main ================= */
(async () => {
  const browser = await launch();
  console.log('browser: ' + NAME);

  /* ---------- 1. default load, first move, bot reply ---------- */
  await step('Load: fresh game vs Medium bot, e2-e4 by clicks, bot replies', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'default' });
    check('mode label is Medium bot', (await text(page, '#mode-label')) === 'Medium bot', await text(page, '#mode-label'));
    check('status says Your move', (await text(page, '#st-msg')) === 'Your move', await text(page, '#st-msg'));
    check('bottom panel is You / White', (await text(page, '#panel-bottom .pn')) === 'You' && (await text(page, '#panel-bottom .ps')) === 'White');
    check('top panel is Medium bot', (await text(page, '#panel-top .pn')) === 'Medium bot');
    check('board oriented for White', (await page.getAttribute('#board', 'data-orient')) === 'w');
    await checkScreenMatches(page, E.newGame(), 'start');
    check('32 piece sprites', (await page.$$eval('#pieces .pc', (e) => e.length)) === 32);
    check('white power meter shows 1', (await text(page, '#panel-bottom .pv')) === '1');
    check('black power meter shows 1', (await text(page, '#panel-top .pv')) === '1');
    check('first turn: the hint says how power is earned', (await text(page, '#pc-hint')) === 'Select a piece to play. Each normal move earns 1 power, a capture 1 more.', await text(page, '#pc-hint'));
    await clickSq(page, 'e2');
    check('e2 selected', /selected/.test(await page.getAttribute('#sq-e2', 'aria-label')));
    check('e4 shows legal-move dot', /\bmv\b/.test(await classes(page, '#sq-e4')));
    check('e3 shows legal-move dot', /\bmv\b/.test(await classes(page, '#sq-e3')));
    check('Powers card shows Charge for the pawn', (await text(page, '#pp-name')) === 'Charge');
    await clickSq(page, 'e4');
    check('history has 2 states after e4', await waitHist(page, 2));
    let s = await curState(page);
    check('e4 has white pawn, e2 empty', s.b[sq('e4')] === 'P' && s.b[sq('e2')] === '.');
    check('e4 (a normal move) earns White 1 power, Black gains none', s.pw.w === 2 && s.pw.b === 1, s.pw);
    check('bot thinking shown', await visible(page, '#panel-top .thinking') || (await histLen(page)) >= 3);
    check('board locked while bot thinks', /locked/.test(await classes(page, '#board')) || (await histLen(page)) >= 3);
    check('bot replied', await waitHist(page, 3, 6000));
    await waitFor(page, () => document.getElementById('st-msg').textContent === 'Your move');
    check('after the first turns the hint is the usual one', (await text(page, '#pc-hint')) === 'Select a piece to play or a power below to read its rule.', await text(page, '#pc-hint'));
    const d = await readSave(page);
    const s1 = E.decode(d.history[1]), s2 = E.decode(d.history[2]);
    const legal = E.legalActions(s1).some((a) => E.encode(E.apply(s1, a)) === d.history[2]);
    check('bot reply is a legal action', legal);
    check('thinking indicator gone', !(await visible(page, '#panel-top .thinking')));
    check('meters show the engine power after the bot reply', (await text(page, '#panel-bottom .pv')) === String(s2.pw.w) && (await text(page, '#panel-top .pv')) === String(s2.pw.b) && s2.pw.w === 2, s2.pw);
    await checkScreenMatches(page, s2, 'after bot reply');
    const log = await page.$$eval('#moves li', (els) => els.map((e) => e.textContent));
    check('move log row 1 has e4 and a black move', log.length === 1 && /^1\.e4\S+/.test(log[0].replace(/\s+/g, '')), log);
    await page.click('#btn-mode'); await page.click('#mo-local'); await page.click('#start-local');
    check('replacing a live game offers Keep playing first', await page.evaluate(() => document.activeElement.id === 'dc-cancel'));
    await page.click('#dc-cancel');
    await page.reload();
    check('Keep playing preserves bot mode, moves and Undo through reload',
      (await text(page, '#mode-label')) === 'Medium bot' && await page.isEnabled('#btn-undo') &&
      (await text(page, '#moves')) === log.join('') && /white pawn/.test(await page.getAttribute('#sq-e4', 'aria-label')));

    /* ---------- select each piece type ---------- */
    console.log('\n# Powers card for each piece type');
    // Play into a position where every piece is selectable: just inspect start-ish position after e4
    const expect = { e4: ['Charge', 'pawn'], b1: ['Leap', 'knight'], f1: ['Convert', 'bishop'], a1: ['Cannon', 'rook'], d1: ['Pierce', 'queen'], e1: ['Revive', 'king'] };
    for (const [n, [pw, pn]] of Object.entries(expect)) {
      await clickSq(page, n);
      const name = await text(page, '#pp-name');
      const kicker = await text(page, '#pp-kicker');
      const btn = await text(page, '#btn-use-lbl');
      const cost = E.COST[{ Charge: 'charge', Leap: 'leap', Convert: 'convert', Cannon: 'cannon', Pierce: 'pierce', Revive: 'revive' }[pw]];
      const pips = await page.$$eval('#pp-pips i', (e) => e.length);
      check(n + ' (' + pn + ') card shows ' + pw, name === pw && kicker.includes(pn) && btn === 'Use ' + pw + ' (' + cost + ')' && pips === cost, { name, kicker, btn, pips });
      const why = await text(page, '#pp-why');
      const disabled = await page.isDisabled('#btn-use');
      check(n + ' use button state has a reason when disabled', !disabled || why.length > 5, { disabled, why });
      if (pw === 'Revive') check('Revive (cost 10) disabled at low power, saying how power is earned', disabled && why === 'Not enough power: need 10, have 2. Each normal move earns 1 power, a capture 1 more.' && pips === 10 && (await page.getAttribute('#pp-pips', 'aria-label')) === 'Costs 10 power', { disabled, why, pips });
      await clickSq(page, n); // deselect
    }
    check('idle card after deselect', await visible(page, '#pc-idle') && !(await visible(page, '#pc-piece')));

    /* ---------- undo vs bot ---------- */
    console.log('\n# Undo vs bot');
    await page.click('#btn-undo');
    await page.waitForTimeout(200);
    check('undo goes back to your previous turn (1 state)', (await histLen(page)) === 1, await histLen(page));
    s = await curState(page);
    check('undo restored start position', s.b === E.newGame().b && s.turn === 'w');
    await checkScreenMatches(page, s, 'after undo');
    check('undo now disabled', await page.isDisabled('#btn-undo'));

    /* ---------- flip ---------- */
    console.log('\n# Flip');
    const boardBox = await page.locator('#board').boundingBox();
    await page.click('#btn-flip');
    check('board flipped to black orientation', (await page.getAttribute('#board', 'data-orient')) === 'b');
    const e2b = await page.locator('#sq-e2').boundingBox();
    check('e2 now in top half', e2b.y + e2b.height / 2 < boardBox.y + boardBox.height / 2);
    const files = await page.$$eval('#files span', (e) => e.map((x) => x.textContent).join(''));
    check('file labels reversed', files === 'hgfedcba', files);
    await checkScreenMatches(page, s, 'flipped');
    check('bottom panel shows Black side after flip', (await text(page, '#panel-bottom .ps')) === 'Black');
    await page.click('#btn-flip');
    check('board flipped back', (await page.getAttribute('#board', 'data-orient')) === 'w');

    /* ---------- resign + play again ---------- */
    console.log('\n# Resign and Play again');
    await clickSq(page, 'd2'); await clickSq(page, 'd4');
    await waitHist(page, 3);
    await waitFor(page, () => document.getElementById('st-msg').textContent === 'Your move');
    await page.click('#btn-resign');
    check('confirm dialog open', await visible(page, '#dlg-confirm'));
    check('confirm dialog has focus inside', await page.evaluate(() => document.getElementById('dlg-confirm').contains(document.activeElement)));
    await page.click('#dc-ok');
    check('confirm dialog closed', !(await visible(page, '#dlg-confirm')));
    const msg = await text(page, '#st-msg');
    check('status shows resignation', /You resigned/.test(msg) && /bot wins/.test(msg), msg);
    check('Play again visible', await visible(page, '#btn-again'));
    check('resign button disabled after game over', await page.isDisabled('#btn-resign'));
    s = await curState(page);
    check('engine state has end resign', s.end && s.end.reason === 'resign' && s.end.result === '0-1');
    check('log shows result', /0–1/.test(await text(page, '#moves')));
    await clickSq(page, 'e2');
    check('clicking board after game over flashes', /over/i.test(await text(page, '#st-msg')));
    await page.click('#btn-again');
    await page.waitForTimeout(200);
    check('new game after Play again', (await histLen(page)) === 1 && (await text(page, '#st-msg')) === 'Your move');
    check('Play again hidden', !(await visible(page, '#btn-again')));
    await checkScreenMatches(page, E.newGame(), 'after play again');

    /* ---------- mode dialog: two players ---------- */
    console.log('\n# Mode dialog: Two players, then Hard bot');
    await page.click('#btn-mode');
    check('mode dialog open', await visible(page, '#dlg-mode'));
    await page.keyboard.press('Escape');
    check('Esc closes mode dialog', !(await visible(page, '#dlg-mode')));
    await page.click('#btn-mode');
    await page.click('#mo-local');
    check('local pane shown', await visible(page, '#pane-local') && !(await visible(page, '#pane-bot')));
    await page.click('#start-local');
    check('dialog closed', !(await visible(page, '#dlg-mode')));
    check('mode label Two players', (await text(page, '#mode-label')) === 'Two players');
    check('status White to move', (await text(page, '#st-msg')) === 'White to move', await text(page, '#st-msg'));
    await clickSq(page, 'e2'); await clickSq(page, 'e4');
    await clickSq(page, 'e7'); await clickSq(page, 'e5');
    await page.waitForTimeout(900);
    check('two local moves, no bot reply', (await histLen(page)) === 3, await histLen(page));
    s = await curState(page);
    check('local: e4 and e5 played', s.b[sq('e4')] === 'P' && s.b[sq('e5')] === 'p' && s.turn === 'w');
    await page.click('#btn-undo');
    check('local undo takes back one action', (await histLen(page)) === 2);
    await clickSq(page, 'e7'); await clickSq(page, 'e5');
    // drag with the mouse: onto a square that is no target keeps the piece selected, onto a target plays it
    const centre = async (n) => { const b = await page.locator('#sq-' + n).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
    const dragSq = async (a, b) => {
      await page.mouse.move(...await centre(a)); await page.mouse.down();
      await page.mouse.move(...await centre(b), { steps: 5 }); await page.mouse.up();
    };
    const knightAt = (sq) => page.evaluate((name) => {
      const box = document.getElementById('sq-' + name).getBoundingClientRect();
      return [...document.querySelectorAll('#pieces .pc')].some((p) => {
        if (p.querySelector('use').getAttribute('href') !== '#p-wN') return false;
        const r = p.getBoundingClientRect();
        return Math.abs(r.x - box.x) < 2 && Math.abs(r.y - box.y) < 2;
      });
    }, sq);
    await page.mouse.move(...await centre('g1')); await page.mouse.down();
    await page.mouse.move(...await centre('g4'), { steps: 5 });
    check('the knight follows the mouse before release without playing a move', await knightAt('g4') && !await knightAt('g1') && (await histLen(page)) === 3);
    await page.mouse.up();
    await page.waitForFunction(() => !document.getElementById('pieces').getAnimations({ subtree: true }).length);
    check('an invalid drop returns the knight to g1', await knightAt('g1'));
    check('mouse drag onto a non-target: no move, the knight stays selected', (await histLen(page)) === 3 && (await selectedSq(page)).join() === 'g1', await selectedSq(page));
    // a drag of 8px or more is no click, even when it ends back on the piece's own square
    const [kx, ky] = await centre('g1');
    await page.mouse.move(kx - 10, ky); await page.mouse.down();
    await page.mouse.move(kx + 10, ky, { steps: 4 }); await page.mouse.up();
    check('a 20px drag of the selected knight back onto g1: it stays selected', (await histLen(page)) === 3 && (await selectedSq(page)).join() === 'g1', await selectedSq(page));
    await dragSq('g1', 'f3');
    check('mouse drag g1 to f3 plays Nf3', (await histLen(page)) === 4 && (await curState(page)).b[sq('f3')] === 'N', await histLen(page));
    await dragSq('b8', 'c6');
    check('mouse drag b8 to c6 plays Nc6 with nothing selected first', (await histLen(page)) === 5 && (await curState(page)).b[sq('c6')] === 'n', await histLen(page));
    await page.click('#btn-undo'); await page.click('#btn-undo');
    check('a plain click still selects and a second click still deselects', await (async () => {
      await clickSq(page, 'g1'); const on = (await selectedSq(page)).join() === 'g1';
      await clickSq(page, 'g1'); return on && (await selectedSq(page)).length === 0;
    })());
    // selecting can move the board (short landscape screens): a click whose release lands on a target is still a click
    const [gx, gy] = await centre('g1'), side = (await page.locator('#sq-g1').boundingBox()).width;
    await page.mouse.move(gx, gy); await page.mouse.down();
    await page.evaluate((s) => { document.getElementById('board').style.transform = 'translate(' + s + 'px,' + 2 * s + 'px)'; }, side);
    const under = await page.evaluate(([x, y]) => document.elementFromPoint(x, y).id, [gx, gy]);
    await page.mouse.up();
    await page.evaluate(() => { document.getElementById('board').style.transform = ''; });
    check('a click on g1 released over f3 (the board moved under it) plays nothing and keeps g1 selected', under === 'sq-f3' && (await histLen(page)) === 3 && (await selectedSq(page)).join() === 'g1', { under, hist: await histLen(page), sel: await selectedSq(page) });
    await clickSq(page, 'g1');
    // a drag let go off the board is over: a later press elsewhere and release on f3 plays nothing
    const off = await page.locator('#pc-hint').boundingBox();
    await page.mouse.move(gx, gy); await page.mouse.down();
    await page.mouse.move(off.x + 4, off.y + off.height / 2, { steps: 5 }); await page.mouse.up();
    await page.mouse.down();
    await page.mouse.move(...await centre('f3'), { steps: 5 }); await page.mouse.up();
    check('a drag dropped off the board does not play on a later release over f3', (await histLen(page)) === 3, await histLen(page));
    await page.keyboard.press('Escape');
    if ((await selectedSq(page)).length) await clickSq(page, (await selectedSq(page))[0]);
    // a pen on a touchscreen sends the release to the square it pressed: the drop still counts where the pen is
    await page.evaluate(([a, b]) => {
      const g1 = document.getElementById('sq-g1');
      const ev = (type, [x, y]) => new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: 'pen', pointerId: 7, isPrimary: true, button: 0, clientX: x, clientY: y });
      g1.dispatchEvent(ev('pointerdown', a));
      g1.dispatchEvent(ev('pointerup', b));
    }, [[gx, gy], await centre('f3')]);
    check('a pen drag g1 to f3, its release sent to g1, plays Nf3', (await histLen(page)) === 4 && (await curState(page)).b[sq('f3')] === 'N', await histLen(page));
    await page.click('#btn-undo');

    await page.click('#btn-mode');
    await page.click('#mo-bot');
    await page.click('#pane-bot label:has(input[value=hard])');
    await page.click('#start-bot');
    await page.click('#dc-ok');
    check('mode label Hard bot', (await text(page, '#mode-label')) === 'Hard bot', await text(page, '#mode-label'));
    check('fresh game for Hard bot', (await histLen(page)) === 1);
    check('top panel is Hard bot', (await text(page, '#panel-top .pn')) === 'Hard bot');
    await clickSq(page, 'g1'); await clickSq(page, 'f3');
    check('Hard bot replied', await waitHist(page, 3, 8000));
    await waitFor(page, () => document.getElementById('st-msg').textContent === 'Your move');
    const dd = await readSave(page);
    check('saved settings diff hard', dd.settings.diff === 'hard' && dd.mode === 'bot');
    await checkScreenMatches(page, await curState(page), 'hard bot reply');
    // Hard's noise: fresh games open differently (without noise it played 1.Nc3 every time)
    await page.click('#btn-mode');
    await page.click('#pane-bot label:has(input[name=side][value=b])');
    await page.click('#start-bot');
    await page.click('#dc-ok');
    const openings = new Set();
    for (let g = 0; g < 8; g++) {
      if (g) { await page.click('#btn-new'); await page.click('#dc-ok'); }
      await waitHist(page, 2, 8000);
      openings.add((await readSave(page)).history[1]);
    }
    check('Hard as White opens differently over 8 new games', openings.size >= 2, openings.size);

    /* ---------- play as Black ---------- */
    console.log('\n# Play as Black vs Easy');
    await page.click('#btn-mode');
    await page.click('#pane-bot label:has(input[value=easy])');
    await page.click('#pane-bot label:has(input[name=side][value=b])');
    await page.click('#start-bot');
    await page.click('#dc-ok');
    check('board oriented for Black', (await page.getAttribute('#board', 'data-orient')) === 'b');
    check('bot (White) moves first', await waitHist(page, 2, 6000));
    await waitFor(page, () => document.getElementById('st-msg').textContent === 'Your move');
    s = await curState(page);
    check('now Black to move', s.turn === 'b');
    await clickSq(page, 'e7'); await clickSq(page, 'e5');
    check('Easy bot replied to Black', await waitHist(page, 4, 6000));
    await checkScreenMatches(page, await curState(page), 'play as black');
    await ctx.close();
  });

  /* ---------- 2. powers through the UI ---------- */
  await step('Powers: Charge, Convert, Leap, Cannon, Pierce, Revive via the UI', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'powers' });
    const data = saveData('local', [RICH]);
    const before = RICH;

    // Charge
    await seed(page, data);
    await checkScreenMatches(page, RICH, 'rich seed');
    await clickSq(page, 'e3');
    check('Charge button enabled', !(await page.isDisabled('#btn-use')) && (await text(page, '#btn-use-lbl')) === 'Use Charge (1)');
    await page.click('#btn-use');
    check('Charge targets = e5', JSON.stringify(await ptTargets(page)) === '["e5"]', await ptTargets(page));
    check('Cancel shown while targeting', await visible(page, '#btn-cancel'));
    await page.keyboard.press('Escape');
    check('Esc leaves targeting', (await ptTargets(page)).length === 0);
    check('Esc keeps the piece selected', /selected/.test(await page.getAttribute('#sq-e3', 'aria-label')));
    await page.click('#btn-use');
    await clickSq(page, 'e3');
    check('tapping the piece again leaves targeting', (await ptTargets(page)).length === 0);
    await page.click('#btn-use');
    await clickSq(page, 'e5');
    let s = await curState(page);
    check('Charge: pawn e3 -> e5', s.b[sq('e5')] === 'P' && s.b[sq('e3')] === '.' && s.b[sq('e4')] === '.');
    check('Charge: cost 1 power', s.pw.w === before.pw.w - 1, s.pw);
    check('Charge: en passant square e4', s.ep === sq('e4'));
    check('Charge: half-move clock reset', s.half === 0);
    check('Charge logged in accent', /Charge e3–e5/.test(await text(page, '#moves')) && (await page.$$eval('#moves .mv.pw', (e) => e.length)) === 1);
    await checkScreenMatches(page, s, 'after charge');

    // Convert: the d5 pawn becomes White's, in place; the bishop stays; no capture bonus; clock reset
    await seed(page, saveData('local', [CONV]));
    await clickSq(page, 'c4');
    check('Convert card', (await text(page, '#pp-name')) === 'Convert' && (await text(page, '#btn-use-lbl')) === 'Use Convert (4)', await text(page, '#btn-use-lbl'));
    check('Convert rule text comes from the engine', (await text(page, '#pp-text')) === E.POWERS.find((x) => x.t === 'convert').text);
    await page.click('#btn-use');
    check('Convert target d5 only', JSON.stringify(await ptTargets(page)) === '["d5"]', await ptTargets(page));
    check('d5 drawn as a cyan ring (piece target)', /\bpto\b/.test(await classes(page, '#sq-d5')));
    check('d5 announced as a Convert target', /^d5, black pawn, Convert target/.test(await page.getAttribute('#sq-d5', 'aria-label')), await page.getAttribute('#sq-d5', 'aria-label'));
    check('targeting hint has no Ward wording', !/itself counts|warded|frozen/i.test((await text(page, '#pp-why')) + ' ' + (await text(page, '#st-sub'))), await text(page, '#pp-why'));
    await clickSq(page, 'd5');
    s = await curState(page);
    check('Convert: d5 is now a white pawn, bishop stays on c4', s.b[sq('d5')] === 'P' && s.b[sq('c4')] === 'B' && s.turn === 'b', s.b);
    check('Convert: cost 4, no capture bonus', s.pw.w === CONV.pw.w - 4, s.pw);
    check('Convert: not a capture, but resets the clock', s.caps.w === '' && s.half === 0, { caps: s.caps, half: s.half });
    check('Convert logged in accent', /Convert Bc4→d5/.test(await text(page, '#moves')) && (await page.$$eval('#moves .mv.pw', (e) => e.length)) === 1, await text(page, '#moves'));
    check('Convert: d5 label says white pawn', /^d5, white pawn/.test(await page.getAttribute('#sq-d5', 'aria-label')));
    check('Convert: bishop and pawn squares tinted as the last action', await page.evaluate(() => {
      const cells = [...document.querySelectorAll('#hit .sq')]; const bg = [...document.querySelectorAll('#bg i')];
      const at = (n) => bg[cells.findIndex((c) => c.id === 'sq-' + n)].classList.contains('last');
      return at('c4') && at('d5');
    }));
    await checkScreenMatches(page, s, 'after convert');
    // the converted pawn now moves as White's pawn: Black plays, then White pushes or captures with it
    await clickSq(page, 'h7'); await clickSq(page, 'h6');
    await clickSq(page, 'd5');
    check('converted pawn moves up the board for White (d6 dot)', /\bmv\b/.test(await classes(page, '#sq-d6')), await classes(page, '#sq-d6'));
    check('converted pawn captures diagonally forward (c6 ring)', /\bcap\b/.test(await classes(page, '#sq-c6')), await classes(page, '#sq-c6'));
    await clickSq(page, 'c6');
    s = await curState(page);
    check('converted pawn took the knight on c6', s.b[sq('c6')] === 'P' && s.caps.w === 'n', s.caps);

    // Leap
    await seed(page, data);
    await clickSq(page, 'b1');
    check('Leap card', (await text(page, '#pp-name')) === 'Leap' && !(await page.isDisabled('#btn-use')));
    await page.click('#btn-use');
    const lt = await ptTargets(page);
    const expectLeap = [...new Set(E.actionsFrom(RICH, sq('b1')).filter((a) => a.t === 'leap').map((a) => E.name(a.to)))].sort();
    check('Leap targets match engine', JSON.stringify(lt) === JSON.stringify(expectLeap), { lt, expectLeap });
    check('a4 is a capture target', /pto/.test(await classes(page, '#sq-a4')));
    await clickSq(page, 'a4');
    s = await curState(page);
    check('Leap: knight b1 -> a4 capturing', s.b[sq('a4')] === 'N' && s.b[sq('b1')] === '.' && s.last.t === 'leap' && s.last.mid === sq('c3'));
    check('Leap: cost 2, +1 for capture', s.pw.w === 9, s.pw);
    check('Leap: capture recorded', s.caps.w === 'n', s.caps);
    check('Leap logged', /Leap Nb1–c3×a4/.test(await text(page, '#moves')), await text(page, '#moves'));
    check('captured knight shown in panel', (await page.$$eval('#panel-bottom .caps svg', (e) => e.length)) === 1);
    await checkScreenMatches(page, s, 'after leap');

    // Cannon
    await seed(page, data);
    await clickSq(page, 'a1');
    check('Cannon card', (await text(page, '#pp-name')) === 'Cannon' && (await text(page, '#btn-use-lbl')) === 'Use Cannon (4)');
    await page.click('#btn-use');
    check('Cannon target a4', JSON.stringify(await ptTargets(page)) === '["a4"]', await ptTargets(page));
    await clickSq(page, 'a4');
    s = await curState(page);
    check('Cannon: a4 destroyed, rook stays a1', s.b[sq('a4')] === '.' && s.b[sq('a1')] === 'R');
    check('Cannon: cost 4, +1 capture', s.pw.w === 7, s.pw);
    check('Cannon: capture recorded, clock reset', s.caps.w === 'n' && s.half === 0);
    check('Cannon logged', /Cannon Ra1×a4/.test(await text(page, '#moves')));
    await checkScreenMatches(page, s, 'after cannon');

    // Pierce: over one screen piece (either colour) onto the next enemy beyond it
    await seed(page, data);
    await clickSq(page, 'd1');
    check('Pierce card', (await text(page, '#pp-name')) === 'Pierce' && (await text(page, '#btn-use-lbl')) === 'Use Pierce (3)', await text(page, '#btn-use-lbl'));
    await page.click('#btn-use');
    const expectPierce = E.actionsFrom(RICH, sq('d1')).filter((a) => a.t === 'pierce').map((a) => E.name(a.to)).sort();
    check('Pierce targets a4 and d8 (engine agrees)', JSON.stringify(await ptTargets(page)) === '["a4","d8"]' && JSON.stringify(expectPierce) === '["a4","d8"]', { ui: await ptTargets(page), engine: expectPierce });
    check('d8 label names the screen square', /^d8, black queen, Pierce target, jumping over d6/.test(await page.getAttribute('#sq-d8', 'aria-label')), await page.getAttribute('#sq-d8', 'aria-label'));
    const screenOf = () => page.evaluate(() => {
      const cells = [...document.querySelectorAll('#hit .sq')]; const bg = [...document.querySelectorAll('#bg i')];
      return bg.map((b, i) => (b.classList.contains('scr') ? cells[i].id.slice(3) : '')).filter(Boolean);
    });
    check('no screen marked before aiming', (await screenOf()).length === 0);
    await page.hover('#sq-d8');
    check('hovering d8 marks its screen d6', JSON.stringify(await screenOf()) === '["d6"]', await screenOf());
    await page.hover('#sq-a4');
    check('hovering a4 marks its screen c2', JSON.stringify(await screenOf()) === '["c2"]', await screenOf());
    await page.mouse.move(2, 2);
    check('leaving the board clears the screen mark', (await screenOf()).length === 0, await screenOf());
    await page.focus('#sq-d8');
    check('focusing d8 (keyboard) marks d6', JSON.stringify(await screenOf()) === '["d6"]', await screenOf());
    await clickSq(page, 'd8');
    s = await curState(page);
    check('Pierce: queen d1 -> d8 over the d6 knight', s.b[sq('d8')] === 'Q' && s.b[sq('d1')] === '.' && s.b[sq('d6')] === 'n' && s.last.t === 'pierce' && s.last.over === sq('d6'), s.last);
    check('Pierce: cost 3, +1 for the capture', s.pw.w === 8, s.pw);
    check('Pierce: capture recorded, clock reset', s.caps.w === 'q' && s.half === 0, { caps: s.caps, half: s.half });
    check('Pierce logged', /Pierce Qd1×d8/.test(await text(page, '#moves')), await text(page, '#moves'));
    check('screen mark gone after firing', (await screenOf()).length === 0);
    await checkScreenMatches(page, s, 'after pierce');

    // Revive: a full meter but nothing captured yet, then a king hemmed in by its own pieces
    await seed(page, data);
    await clickSq(page, 'e1');
    check('Revive card, full meter but no piece lost: disabled with its reason',
      (await text(page, '#pp-name')) === 'Revive' && (await text(page, '#btn-use-lbl')) === 'Use Revive (10)' && await page.isDisabled('#btn-use') &&
      (await text(page, '#pp-why')) === 'None of your knights, bishops, rooks or queens has been captured.', await text(page, '#pp-why'));
    await seed(page, saveData('local', [Object.assign(E.newGame(), { pw: { w: 10, b: 1 }, caps: { w: '', b: 'R' } })]));
    await clickSq(page, 'e1');
    check('Revive with no empty square next to the king: says so', await page.isDisabled('#btn-use') && (await text(page, '#pp-why')) === 'There is no empty square next to your king.', await text(page, '#pp-why'));

    // Revive: brings back the knight or bishop the position picks, on an empty square next to the king
    await seed(page, saveData('local', [REV]));
    await clickSq(page, 'e1');
    check('Revive card ready', (await text(page, '#pp-name')) === 'Revive' && (await text(page, '#btn-use-lbl')) === 'Use Revive (10)' && !(await page.isDisabled('#btn-use')) && (await text(page, '#pp-why')) === '2 targets available.', await text(page, '#pp-why'));
    await page.click('#btn-use');
    check('Revive targets e2 f1, cyan (empty squares next to the king)', JSON.stringify(await ptTargets(page)) === '["e2","f1"]', await ptTargets(page));
    check('f1 announced as a Revive target', /^f1, empty, Revive target/.test(await page.getAttribute('#sq-f1', 'aria-label')), await page.getAttribute('#sq-f1', 'aria-label'));
    const capsBefore = await page.$$eval('#panel-top .caps svg', (e) => e.length);
    const rv = E.legalActions(REV).find((a) => a.t === 'revive' && a.to === sq('f1'));
    await clickSq(page, 'f1');
    s = await curState(page);
    check('Revive: the picked piece stands on f1, king stays on e1', s.b[sq('f1')] === rv.piece && s.b[sq('e1')] === 'K' && s.last.t === 'revive' && s.turn === 'b', { f1: s.b[sq('f1')], want: rv.piece });
    check('Revive: spends the whole meter', s.pw.w === 0 && (await text(page, '#panel-bottom .pv')) === '0', s.pw);
    check('Revive: taken off Black\'s captures', s.caps.b === 'NB'.replace(rv.piece, '') && (await page.$$eval('#panel-top .caps svg', (e) => e.length)) === capsBefore - 1, { caps: s.caps, capsBefore });
    check('Revive logged in accent', new RegExp('Revive Ke1→' + rv.piece + 'f1').test(await text(page, '#moves')) && (await page.$$eval('#moves .mv.pw', (e) => e.length)) === 1, await text(page, '#moves'));
    await checkScreenMatches(page, s, 'after revive');
    await ctx.close();
  });

  /* ---------- 3. powers vs the bot ---------- */
  await step('Convert and Pierce vs the bot; the bot\'s powers are announced', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'botpowers' });
    for (const [label, data, from, to, t] of [['Convert', saveData('bot', [CONV], { diff: 'medium' }), 'c4', 'd5', 'convert'], ['Pierce', saveData('bot', [RICH], { diff: 'medium' }), 'd1', 'a4', 'pierce']]) {
      await seed(page, data);
      await clickSq(page, from); await page.click('#btn-use'); await clickSq(page, to);
      check(label + ' vs bot: bot replied', await waitHist(page, 3, 6000));
      const d = await readSave(page);
      const s1 = E.decode(d.history[1]);
      const s2 = E.decode(d.history[2]);
      check(label + ' vs bot: power applied', s1.last.t === t, s1.last);
      check(label + ' vs bot: bot action legal', E.legalActions(s1).some((a) => E.encode(E.apply(s1, a)) === d.history[2]));
      await waitFor(page, () => document.getElementById('st-msg').textContent.startsWith('Your move') || document.getElementById('st-msg').textContent.startsWith('Check'));
      const said = 'Medium bot played ' + E.notation(s1, s2.last);
      check(label + ' vs bot: status names the bot\'s reply (' + said + ')', (await text(page, '#st-sub')) === said, await text(page, '#st-sub'));
      await checkScreenMatches(page, s2, 'bot after ' + label);
    }
    // the bot (Black) converts / pierces: the status line names the power
    const B0 = mk(['r...k..r', 'pppp.ppp', '..n.....', '..b.....', '...P....', '..N.....', 'PPP..PPP', 'R..QK..R'], { pw: { w: 3, b: 6 }, turn: 'b' });
    const bConv = E.actionsFrom(B0, sq('c5')).find((a) => a.t === 'convert' && a.target === sq('d4'));
    const B1 = E.apply(B0, bConv);
    await seed(page, saveData('bot', [B0, B1], { diff: 'medium' }));
    check('bot Convert announced: "Medium bot played Convert Bc5→d4"', (await text(page, '#st-sub')) === 'Medium bot played Convert Bc5→d4', await text(page, '#st-sub'));
    check('bot Convert: d4 shows a black pawn', /^d4, black pawn/.test(await page.getAttribute('#sq-d4', 'aria-label')));
    const P0 = mk(['r..qk..r', 'ppp..ppp', '........', '........', '........', '...p....', 'PP.P.PPP', 'RNBQKBNR'], { pw: { w: 2, b: 5 }, turn: 'b', cs: 'KQkq' });
    const bPierce = E.actionsFrom(P0, sq('d8')).find((a) => a.t === 'pierce');
    check('engine has a black Pierce from d8', !!bPierce, E.actionsFrom(P0, sq('d8')).filter((a) => a.t !== 'move'));
    if (bPierce) {
      const P1 = E.apply(P0, bPierce);
      await seed(page, saveData('bot', [P0, P1], { diff: 'medium' }));
      const want = 'Medium bot played ' + E.notation(P0, bPierce);
      check('bot Pierce announced: "' + want + '"', (await text(page, '#st-sub')) === want && /Pierce Qd8×/.test(want), await text(page, '#st-sub'));
    }
    await ctx.close();
  });

  /* ---------- 4. promotion ---------- */
  await step('Promotion picker', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'promo' });
    const P = mk(['.......k', 'p...P...', '........', '........', '........', '........', 'P.......', '....K...'], { pw: { w: 2, b: 2 } });
    await seed(page, saveData('local', [P]));
    await clickSq(page, 'e7'); await clickSq(page, 'e8');
    check('picker visible', await visible(page, '#promo'));
    check('4 choices', (await page.$$eval('#promo-row button', (e) => e.length)) === 4);
    check('focus on first choice', await page.evaluate(() => document.activeElement && document.activeElement.id === 'promo-Q'));
    const box = await page.locator('#promo-card').boundingBox(), bb = await page.locator('#board').boundingBox();
    check('picker inside the board', box.x >= bb.x - 1 && box.y >= bb.y - 1 && box.x + box.width <= bb.x + bb.width + 1 && box.y + box.height <= bb.y + bb.height + 1, { box, bb });
    await page.keyboard.press('Escape');
    check('Esc closes picker without moving', !(await visible(page, '#promo')) && (await histLen(page)) === 1);
    check('pawn still selected after Esc', /selected/.test(await page.getAttribute('#sq-e7', 'aria-label')));
    await clickSq(page, 'e8');
    check('picker reopens', await visible(page, '#promo'));
    await page.click('#promo-N');
    const s = await curState(page);
    check('e8 is a white knight', s.b[sq('e8')] === 'N' && s.b[sq('e7')] === '.');
    check('log shows e8=N', /e8=N/.test(await text(page, '#moves')));
    check('picker closed', !(await visible(page, '#promo')));
    await checkScreenMatches(page, s, 'after promotion');
    await ctx.close();
  });

  await step('Promotion picker opened just before the board turns (Flip board each turn)', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'promo-flip' });
    const P = mk(['....k...', '........', '........', '........', '........', '........', '.p......', '....K..R'], { pw: { w: 0, b: 0 } });
    await seed(page, saveData('local', [P], { flipEach: true }));
    await clickSq(page, 'h1'); await clickSq(page, 'h2'); // White: Rh2, and the board turns 750 ms later
    await clickSq(page, 'b2'); await clickSq(page, 'b1'); // Black at once: b1 opens the picker before the turn
    await page.focus('#promo-N'); // a keyboard player moves on to the knight meanwhile
    const turned = await page.waitForFunction(() => document.getElementById('board').dataset.orient === 'b', null, { timeout: 3000 }).then(() => true, () => false);
    check('the board turned to Black with the picker open', turned && await visible(page, '#promo'));
    // the picker sits next to its square: just above or just below it, across its column
    const by = await page.evaluate(() => {
      const r = document.getElementById('sq-b1').getBoundingClientRect(), c = document.getElementById('promo-card').getBoundingClientRect();
      const gap = c.top >= r.bottom ? c.top - r.bottom : r.top - c.bottom;
      return { gap: Math.round(gap), across: c.left < r.right && c.right > r.left };
    });
    check('the picker still sits by b1 after the turn', by.gap >= 0 && by.gap <= 12 && by.across, by);
    check('focus stays on the knight', await page.evaluate(() => document.activeElement && document.activeElement.id === 'promo-N'));
    await ctx.close();
  });

  await step('A flash from one game doesn\'t show in the next', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'flash-new' });
    // a bot whose Worker never answers keeps thinking over its first move (until its time-out), however fast the machine
    await ctx.addInitScript(() => { window.Worker = class { postMessage() {} terminate() {} }; });
    await seed(page, saveData('bot', [E.newGame()], { diff: 'hard', human: 'b', sideChoice: 'b' }));
    await clickSq(page, 'e2'); // while the bot thinks over its first move
    check('a click while the bot thinks: "Wait — the bot is thinking"', (await text(page, '#st-msg')) === 'Wait — the bot is thinking', await text(page, '#st-msg'));
    await page.click('#btn-mode'); await page.click('#mo-local'); await page.click('#start-local');
    check('a new two-player game reads "White to move" at once', (await text(page, '#st-msg')) === 'White to move', await text(page, '#st-msg'));
    await ctx.close();
  });

  await step('Charge promotion: one destination, four choices, Cancel spends nothing', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'charge-cancel' });
    await page.click('#btn-mode'); await page.click('#mo-local'); await page.click('#start-local');
    for (const move of ['a2a4', 'b7b5', 'a4b5', 'b8c6', 'b5b6', 'a7a6']) {
      await clickSq(page, move.slice(0, 2)); await clickSq(page, move.slice(2));
    }
    check('captured pawn and material lead have separate labels',
      await page.getByRole('img', { name: 'Captured one black pawn' }).isVisible() &&
      await page.getByRole('img', { name: 'White material lead: 1 point' }).isVisible());
    const before = await readSave(page), log = await text(page, '#moves'), power = await text(page, '#panel-bottom .pv');
    await clickSq(page, 'b6');
    check('only b8 counts as a target', (await text(page, '#pp-why')) === '1 target available.');
    await page.click('#btn-use'); await clickSq(page, 'b8');
    check('all four promotion choices are offered', (await page.locator('#promo-row button:visible').count()) === 4);
    await page.click('#btn-cancel');
    check('Cancel removes the picker and returns to the pawn', await page.isHidden('#promo') &&
      await page.evaluate(() => document.activeElement.id === 'sq-b6') && /white pawn, selected/.test(await page.getAttribute('#sq-b6', 'aria-label')));
    check('Cancel keeps White to move with the same power, log and saved history', (await text(page, '#st-msg')) === 'White to move' &&
      (await text(page, '#panel-bottom .pv')) === power && (await text(page, '#moves')) === log &&
      JSON.stringify((await readSave(page)).history) === JSON.stringify(before.history));
    await ctx.close();
  });

  await step('Promotion with motion: an Undo before the queen lands puts the rook and the pawn back', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'promo-undo' });
    await page.click('#btn-mode'); await page.click('#mo-local'); await page.click('#start-local');
    for (const move of ['a2a4', 'b7b5', 'a4b5', 'b8c6', 'b5b6', 'a7a6', 'b6b7', 'h7h6']) {
      await clickSq(page, move.slice(0, 2)); await clickSq(page, move.slice(2));
    }
    await clickSq(page, 'b7'); await clickSq(page, 'a8');
    check('bxa8 opens the picker', await visible(page, '#promo'));
    // the queen, then Undo in the same task: the queen's sprite, due 170 ms into the slide, can't have landed yet
    await page.evaluate(() => { document.getElementById('promo-Q').click(); document.getElementById('btn-undo').click(); });
    let s = await curState(page);
    check('Undo took bxa8=Q back', (await histLen(page)) === 9 && s.b[sq('a8')] === 'r' && s.b[sq('b7')] === 'P', s.b);
    await checkScreenMatches(page, s, 'after bxa8=Q taken back at once (black rook on a8, white pawn on b7)');
    await clickSq(page, 'b7'); await clickSq(page, 'a8');
    await page.click('#promo-Q');
    s = await curState(page);
    check('bxa8=Q played', s.b[sq('a8')] === 'Q' && s.b[sq('b7')] === '.', s.b);
    await checkScreenMatches(page, s, 'after bxa8=Q (white queen on a8)');
    await ctx.close();
  });

  /* ---------- 4b. Charge edge cases ---------- */
  await step('Charge promotes; a charged pawn can be taken en passant; Leap and Cannon vs the bot', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'charge2' });
    const CP = mk(['.......k', 'p.......', '....P...', '........', '........', '........', 'P.......', '....K...'], { pw: { w: 3, b: 2 } });
    await seed(page, saveData('local', [CP]));
    await clickSq(page, 'e6'); await page.click('#btn-use');
    check('Charge e6 targets e8', JSON.stringify(await ptTargets(page)) === '["e8"]', await ptTargets(page));
    await clickSq(page, 'e8');
    check('promotion picker opens for a Charge to the last rank', await visible(page, '#promo'));
    await page.click('#promo-R');
    let s = await curState(page);
    check('Charge e6-e8=R', s.b[sq('e8')] === 'R' && s.last.t === 'charge' && s.last.promo === 'R');
    check('log shows the charge promotion', /Charge e6–e8/.test(await text(page, '#moves')), await text(page, '#moves'));
    await checkScreenMatches(page, s, 'after charge promotion');

    const EP = mk(['....k...', '........', '........', '.....p..', '........', '....P...', '........', '....K...'], { pw: { w: 3, b: 2 } });
    await seed(page, saveData('local', [EP]));
    await clickSq(page, 'e3'); await page.click('#btn-use'); await clickSq(page, 'e5');
    await clickSq(page, 'f5');
    check('en passant capture ring on e4', /\bcap\b/.test(await classes(page, '#sq-e4')), await classes(page, '#sq-e4'));
    await clickSq(page, 'e4');
    s = await curState(page);
    check('en passant removed the charged pawn', s.b[sq('e5')] === '.' && s.b[sq('e4')] === 'p' && s.caps.b === 'P', s);
    check('log shows fxe4', /fxe4/.test(await text(page, '#moves')), await text(page, '#moves'));
    await checkScreenMatches(page, s, 'after en passant');

    // Leap and Cannon in bot mode: bot answers each power with a legal action
    for (const [from, to, t] of [['b1', 'a4', 'leap'], ['a1', 'a4', 'cannon']]) {
      await seed(page, saveData('bot', [RICH], { diff: 'easy' }));
      await clickSq(page, from); await page.click('#btn-use'); await clickSq(page, to);
      check(t + ' vs bot: bot replied', await waitHist(page, 3, 6000));
      const d = await readSave(page);
      const s1 = E.decode(d.history[1]);
      check(t + ' vs bot: power applied', s1.last.t === t && s1.b[sq('a4')] !== 'n');
      check(t + ' vs bot: reply legal', E.legalActions(s1).some((a) => E.encode(E.apply(s1, a)) === d.history[2]));
      await page.waitForTimeout(400);
      await checkScreenMatches(page, E.decode(d.history[2]), t + ' vs bot');
    }
    await ctx.close();
  });

  await step('Phone: pressing Use brings the board back into view for targeting', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'phone-target', viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    await seed(page, saveData('local', [RICH]));
    await clickSq(page, 'a1');
    await page.locator('#btn-use').scrollIntoViewIfNeeded();
    // The Use button now sits on the first screen under the board; scroll down as a player reading the card's rule would,
    // so the board is partly off screen and Use has to bring it back.
    await page.evaluate(() => { const r = document.getElementById('btn-use').getBoundingClientRect(); window.scrollBy(0, Math.max(0, r.top - 40)); });
    const before = await page.evaluate(() => { const r = document.getElementById('board').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, vh: innerHeight }; });
    await page.evaluate(() => document.getElementById('btn-use').click());
    await page.waitForTimeout(250);
    const after = await page.evaluate(() => { const r = document.getElementById('board').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, vh: innerHeight }; });
    check('board was off screen before Use', before.top < 0 || before.bottom > before.vh, before);
    check('board fully in view after Use', after.top >= 0 && after.bottom <= after.vh, after);
    check('cannon target a4 visible and highlighted', JSON.stringify(await ptTargets(page)) === '["a4"]');
    await page.evaluate(() => document.getElementById('sq-a4').click());
    const s = await curState(page);
    check('cannon fired from phone flow', s.b[sq('a4')] === '.' && s.last.t === 'cannon');
    await ctx.close();
  });

  /* ---------- 5. keyboard ---------- */
  await step('Keyboard: Tab to the board, arrows, Enter', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'keys' });
    await page.evaluate(() => document.activeElement && document.activeElement.blur());
    let id = '';
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press(TAB);
      id = await page.evaluate(() => document.activeElement && document.activeElement.id);
      if (/^sq-/.test(id)) break;
    }
    check('Tab reaches the board at e2', id === 'sq-e2', id);
    check('focus ring visible on square', await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle !== 'none'));
    await page.keyboard.press('Enter');
    check('Enter selects e2', /selected/.test(await page.getAttribute('#sq-e2', 'aria-label')));
    await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp');
    id = await page.evaluate(() => document.activeElement.id);
    check('arrows move focus to e4', id === 'sq-e4', id);
    await page.keyboard.press('ArrowLeft');
    check('ArrowLeft to d4', (await page.evaluate(() => document.activeElement.id)) === 'sq-d4');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    let s = await curState(page);
    check('Enter on e4 plays e2-e4', s.b[sq('e4')] === 'P' && (await histLen(page)) >= 2);
    await waitHist(page, 3, 6000);
    await waitFor(page, () => document.getElementById('st-msg').textContent === 'Your move');
    id = await page.evaluate(() => document.activeElement && document.activeElement.id);
    check('focus still on the board after bot reply', /^sq-/.test(id), id);
    await page.keyboard.press('Escape');
    // Space selects too
    await page.focus('#sq-g1');
    await page.keyboard.press(' ');
    check('Space selects g1', /selected/.test(await page.getAttribute('#sq-g1', 'aria-label')));
    await page.keyboard.press('Escape');
    check('Esc deselects', !/selected/.test(await page.getAttribute('#sq-g1', 'aria-label')));
    // dialog focus trap
    // WebKit (like Safari on macOS) doesn't focus a button on click, so a mouse-opened dialog has no button to return
    // focus to: open it from the keyboard there, as a keyboard user does.
    if (NAME === 'chromium') await page.click('#btn-mode');
    else { await page.focus('#btn-mode'); await page.keyboard.press('Enter'); }
    for (let i = 0; i < 25; i++) await page.keyboard.press(TAB);
    check('focus trapped in mode dialog', await page.evaluate(() => document.getElementById('dlg-mode').contains(document.activeElement)),
      await page.evaluate(() => document.activeElement && (document.activeElement.id || document.activeElement.tagName)));
    await page.keyboard.press('Escape');
    check('focus returns to mode button', (await page.evaluate(() => document.activeElement.id)) === 'btn-mode');
    if (NAME === 'webkit') {
      // Safari's default keyboard mode: plain Tab skips buttons, so the trap must move focus itself (SPEC §3: focus-trapped).
      await page.keyboard.press('Enter');
      await page.waitForSelector('#dlg-mode:not([hidden])');
      const out = [];
      for (let i = 0; i < 4; i++) { await page.keyboard.press('Tab'); out.push(await page.evaluate(() => { const a = document.activeElement; return (a && a.id || a.tagName) + (document.getElementById('dlg-mode').contains(a) ? '' : ' (outside)'); })); }
      check('Safari default Tab (no Full Keyboard Access) stays inside the mode dialog', out.every((s) => !/outside/.test(s)), out.join(' > '));
      await page.keyboard.press('Escape');
    }
    await ctx.close();
  });

  /* ---------- 6. persistence ---------- */
  await step('Reload restores the game', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'reload' });
    await clickSq(page, 'd2'); await clickSq(page, 'd4');
    await waitHist(page, 3, 6000);
    await waitFor(page, () => document.getElementById('st-msg').textContent === 'Your move');
    const before = await readSave(page);
    await page.reload(); await page.waitForSelector('#sq-e2'); await page.waitForTimeout(300);
    const after = await readSave(page);
    check('history kept', after.history.length === before.history.length && after.history[2] === before.history[2]);
    await checkScreenMatches(page, E.decode(after.history[after.history.length - 1]), 'after reload');
    check('log restored', (await page.$$eval('#moves li', (e) => e.length)) === 1);
    await ctx.close();
  });

  await step('Two local tabs keep separate lines and a new tab takes the latest save', async () => {
    const { ctx, page: A } = await newPage(browser, { tag: 'branches' });
    await A.click('#btn-mode'); await A.click('#mo-local'); await A.click('#start-local');
    await clickSq(A, 'e2'); await clickSq(A, 'e4');
    const B = await ctx.newPage(); await B.goto(URL);
    await clickSq(A, 'd7'); await clickSq(A, 'd5');
    await B.reload();
    check('a passive tab keeps its position before its first move', (await text(B, '#st-msg')) === 'Black to move');
    await clickSq(B, 'c7'); await clickSq(B, 'c5');
    await A.reload(); await B.reload();
    const C = await ctx.newPage(); await C.goto(URL);
    for (const [p, line] of [[A, 'd5'], [B, 'c5'], [C, 'c5']]) {
      check((p === A ? 'A' : p === B ? 'B' : 'fresh tab') + ' resumes 1. e4 ' + line,
        (await text(p, '#moves')).replace(/\s/g, '') === '1.e4' + line && /black pawn/.test(await p.getAttribute('#sq-' + line, 'aria-label')));
    }
    await A.click('#btn-undo'); await A.click('#btn-resign'); await A.click('#dc-ok');
    check('Black resigning after e4 does not advance the counter', (await text(A, '#log-meta')) === 'Move 1' && /Black resigned/.test(await text(A, '#moves')));
    await ctx.close();
  });

  /* ---------- 7. window.claude undefined ---------- */
  await step('No window.claude: page works, online pane says unavailable', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'noclaude', stub: false });
    check('window.claude undefined', await page.evaluate(() => typeof window.claude === 'undefined'));
    await clickSq(page, 'e2'); await clickSq(page, 'e4');
    check('bot replied', await waitHist(page, 3, 6000));
    await page.click('#btn-mode');
    check('the online choice names the published page', /Requires the published page/.test(await text(page, '#mo-online')), await text(page, '#mo-online'));
    await page.click('#mo-online');
    check('online unavailable note', await visible(page, '#on-unavail') && /published page/.test(await text(page, '#on-unavail')));
    check('no unusable name or code fields', await page.isHidden('#opt-name') && await page.isHidden('#opt-code'));
    check('Create disabled', await page.isDisabled('#on-create'));
    check('Join disabled', await page.isDisabled('#on-join'));
    await page.keyboard.press('Escape');
    check('game untouched', (await histLen(page)) === 3);
    await ctx.close();
  });

  await step('Desktop shell (file:// with ?shell=desktop): online choice and note name the desktop version', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'desktop', stub: false, query: '?shell=desktop' });
    await page.click('#btn-mode');
    check('the online choice says "Not in the desktop version yet."', (await text(page, '#online-hint')) === 'Not in the desktop version yet.', await text(page, '#online-hint'));
    await page.click('#mo-online');
    check('the online note says "Online play isn\'t in the desktop version yet."', await visible(page, '#on-unavail') && (await text(page, '#on-unavail')) === 'Online play isn\'t in the desktop version yet.', await text(page, '#on-unavail'));
    check('Create and Join disabled', (await page.isDisabled('#on-create')) && (await page.isDisabled('#on-join')));
    check('the dialog has "Quit Super Chess"', await visible(page, '#dm-quit') && (await text(page, '#dm-quit')) === 'Quit Super Chess');
    check('the footer does not offer online play', !/online/i.test(await text(page, '.foot')), await text(page, '.foot'));
    await page.keyboard.press('Escape');
    await ctx.close();
    const web = await newPage(browser, { tag: 'web-quit', stub: false });
    await web.page.click('#btn-mode');
    check('without shell=desktop: no Quit button, and the footer mentions online play', !(await visible(web.page, '#dm-quit')) && /online/.test(await text(web.page, '.foot')));
    await web.ctx.close();
  });

  await step('claude.use returns null: online pane explains access, game kept', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'nullroom' });
    await clickSq(page, 'e2'); await clickSq(page, 'e4');
    await waitHist(page, 3, 6000);
    await waitFor(page, () => document.getElementById('st-msg').textContent === 'Your move');
    await page.click('#btn-mode');
    await page.click('#mo-online');
    await page.waitForTimeout(200);
    const unavail = await visible(page, '#on-unavail');
    const createDisabled = await page.isDisabled('#on-create');
    if (!createDisabled) {
      await page.fill('#opt-name', 'Ada');
      await page.click('#on-create');
      await page.waitForTimeout(300);
    }
    const msg = await text(page, '#st-msg');
    // ONLINE-FIX.md: the platform is there but gave this viewer no room and no db -> say how to get access
    check('unavailable note shown', (await visible(page, '#on-unavail')) && /Your view can't reach other players\. Sign in to Claude/.test(await text(page, '#on-unavail')), { unavail, createDisabled, msg });
    check('no share code offered', !(await visible(page, '#on-live')) && !/Share code/.test(msg), msg);
    check('current bot game kept', (await histLen(page)) === 3, await histLen(page));
    await page.keyboard.press('Escape');
    check('still in bot mode', (await text(page, '#mode-label')) === 'Medium bot', await text(page, '#mode-label'));
    await ctx.close();
  });

  /* ---------- 7b. game end states ---------- */
  await step('Checkmate by the player, check glow, material draw', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'ends' });
    const M = mk(['......k.', '.....ppp', '........', '........', '........', '........', '.....PPP', 'R.....K.'], { pw: { w: 1, b: 0 } });
    await seed(page, saveData('bot', [M]));
    await clickSq(page, 'a1'); await clickSq(page, 'a8');
    await page.waitForTimeout(900);
    const s = await curState(page);
    check('no bot move after mate', (await histLen(page)) === 2);
    check('engine says checkmate', E.status(s).reason === 'checkmate');
    check('status: Checkmate, you win', /Checkmate/.test(await text(page, '#st-msg')) && /you win/.test(await text(page, '#st-msg')), await text(page, '#st-msg'));
    check('mated king glows', /\bchk\b/.test(await page.$eval('#bg', (bg) => [...bg.children].map((c) => c.className).join(' '))));
    check('log ends with Ra8#', /Ra8#/.test(await text(page, '#moves')), await text(page, '#moves'));
    check('Play again visible', await visible(page, '#btn-again'));
    check('board locked', /locked/.test(await classes(page, '#board')));

    const C = mk(['....k...', '........', '........', '........', '....R...', '........', '........', '....K...'], { turn: 'b', pw: { w: 3, b: 4 } });
    await seed(page, saveData('local', [C]));
    check('check status in local mode', /check/.test(await text(page, '#st-msg')), await text(page, '#st-msg'));
    check('checked king glows', /\bchk\b/.test(await page.$eval('#bg', (bg) => [...bg.children].map((c) => c.className).join(' '))));

    const D = mk(['....k...', '........', '........', '........', '........', '........', '........', '..B.K...'], { pw: { w: 3, b: 4 }, turn: 'b' });
    await seed(page, saveData('bot', [D], { human: 'w' }));
    await page.waitForTimeout(800);
    check('material draw shown', /not enough material/.test(await text(page, '#st-msg')), await text(page, '#st-msg'));
    check('bot does not move in a drawn position', (await histLen(page)) === 1);

    // rules v2: stalemate is a WIN for the side that delivers it (Qf5-f7 leaves the h8 king no legal action)
    const SM = mk(['.......k', '........', '......K.', '.....Q..', '........', '........', '........', '........'], { pw: { w: 2, b: 3 } });
    const smAfter = E.apply(SM, E.actionsFrom(SM, sq('f5')).find((a) => a.t === 'move' && a.to === sq('f7')));
    check('engine: Qf7 is stalemate, a win for White', E.status(smAfter).reason === 'stalemate' && E.status(smAfter).result === '1-0', E.status(smAfter));
    await seed(page, saveData('local', [SM]));
    await clickSq(page, 'f5'); await clickSq(page, 'f7');
    check('local stalemate banner: "Stalemate — White wins"', (await text(page, '#st-msg')) === 'Stalemate — White wins', await text(page, '#st-msg'));
    check('local stalemate: result 1–0 and why', /Black has no legal action left/.test(await text(page, '#st-sub')) && /Result 1–0/.test(await text(page, '#st-sub')), await text(page, '#st-sub'));
    check('local stalemate: status styled as game over, Play again shown', /\bover\b/.test(await classes(page, '#status')) && await visible(page, '#btn-again'));
    check('local stalemate: log result row', /1–0 · Stalemate — White wins/.test(await text(page, '#moves')), await text(page, '#moves'));
    check('no "draw" wording for stalemate', !/draw/i.test((await text(page, '#status')) + (await text(page, '#moves'))));
    await seed(page, saveData('bot', [SM], { human: 'w' }));
    await clickSq(page, 'f5'); await clickSq(page, 'f7');
    await page.waitForTimeout(700);
    check('bot stalemate: "Stalemate — you win"', (await text(page, '#st-msg')) === 'Stalemate — you win', await text(page, '#st-msg'));
    check('bot stalemate: sub says White wins, 1–0', /so White wins/.test(await text(page, '#st-sub')) && /Result 1–0/.test(await text(page, '#st-sub')), await text(page, '#st-sub'));
    check('bot does not move after stalemate', (await histLen(page)) === 2);
    // the bot stalemates you (you play Black): the bot wins
    const SMB = mk(['........', '........', '........', '........', '.....q..', '......k.', '........', '.......K'], { pw: { w: 3, b: 2 }, turn: 'b' });
    const smb1 = E.apply(SMB, E.actionsFrom(SMB, sq('f4')).find((a) => a.t === 'move' && a.to === sq('f2')));
    check('engine: ...Qf2 stalemates White, a win for Black', E.status(smb1).reason === 'stalemate' && E.status(smb1).result === '0-1', E.status(smb1));
    await seed(page, saveData('bot', [SMB, smb1], { human: 'w' }));
    check('bot delivered stalemate: "Stalemate — Medium bot wins"', (await text(page, '#st-msg')) === 'Stalemate — Medium bot wins', await text(page, '#st-msg'));
    check('…and the sub line says Black wins, 0–1', /White has no legal action left, so Black wins · Result 0–1/.test(await text(page, '#st-sub')), await text(page, '#st-sub'));
    await ctx.close();
  });

  /* ---------- 7c. saves from rules version 1 ---------- */
  await step('A v1 saved game (Ward / Freeze history, frozen piece) loads without errors', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'legacy' });
    const v1 = JSON.parse(V1_SAVE);
    const lastV1 = JSON.parse(v1.history[v1.history.length - 1]);
    check('fixture is a real v1 mid-game save (frozen f6, Freeze last)', lastV1.frz.length === 1 && lastV1.last.t === 'freeze' && v1.history.some((h) => JSON.parse(h).wd.length), lastV1);
    await seed(page, V1_SAVE);
    check('legacy: two-player mode and settings kept', (await text(page, '#mode-label')) === 'Two players', await text(page, '#mode-label'));
    check('legacy: whole history kept', (await histLen(page)) === v1.history.length, await histLen(page));
    const st = E.decode(v1.history[v1.history.length - 1]);
    check('legacy: engine decode clears frz / wd', st.frz.length === 0 && st.wd.length === 0);
    await checkScreenMatches(page, st, 'legacy save');
    const log = await text(page, '#moves');
    check('legacy: log shows the old Ward and Freeze entries', /Ward Bc4→e4/.test(log) && /Freeze Qf3→f6/.test(log), log);
    check('legacy: status reads normally', (await text(page, '#st-msg')) === 'Black to move', await text(page, '#st-msg'));
    check('legacy: no frozen / warded marks anywhere', await page.evaluate(() => !document.querySelector('.frozen, .warded, .ward, .frost') &&
      ![...document.querySelectorAll('#hit .sq')].some((b) => /frozen|warded/.test(b.getAttribute('aria-label')))));
    // the once-frozen f6 knight moves freely now (frz cleared)
    await clickSq(page, 'f6');
    check('legacy: f6 knight has moves', (await page.$$eval('#hit .sq.mv, #hit .sq.cap', (e) => e.length)) > 0);
    await clickSq(page, 'f6');
    await clickSq(page, 'h7'); await clickSq(page, 'h6');
    const d = await readSave(page);
    check('legacy: playing on saves a v2 snapshot with the history extended', d.v === 2 && d.history.length === v1.history.length + 1 && d.settings.name === 'Ada' && d.settings.flipEach === true, { v: d.v, n: d.history.length, settings: d.settings });
    await page.click('#btn-undo');
    check('legacy: undo goes back into the v1 history', (await histLen(page)) === v1.history.length);
    // a v1 save the current engine cannot read (one bad state) starts a fresh game, keeps mode and settings, never throws
    const bad = JSON.parse(V1_SAVE);
    const h5 = JSON.parse(bad.history[5]); h5.last = { t: 'teleport', from: 1, target: 2 }; bad.history[5] = JSON.stringify(h5);
    await seed(page, JSON.stringify(bad));
    check('unreadable v1 save: fresh game, same mode', (await text(page, '#mode-label')) === 'Two players' && (await text(page, '#st-msg')) === 'White to move', await text(page, '#st-msg'));
    await checkScreenMatches(page, E.newGame(), 'fresh game after an unreadable save');
    await clickSq(page, 'e2'); await clickSq(page, 'e4');
    const d2 = await readSave(page);
    check('unreadable v1 save: settings kept', d2.settings.name === 'Ada' && d2.settings.diff === 'hard' && d2.settings.flipEach === true, d2.settings);
    await ctx.close();
  });

  /* ---------- 7d. no rules-v1 traces on the page ---------- */
  await step('No Ward / Freeze traces; power texts come from the engine', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'v2text' });
    const body = await page.evaluate(() => document.body.innerText);
    check('page text never mentions Ward / Freeze / frozen', !/\bward(ed)?\b|freez|frozen/i.test(body), (body.match(/.{0,30}(\bward(ed)?\b|freez|frozen).{0,30}/i) || [''])[0]);
    check('no ward / frost symbols left', await page.evaluate(() => !document.getElementById('fx-ward') && !document.getElementById('fx-frost')));
    const cards = await page.$$eval('#pgrid .pcard', (els) => els.map((e) => [e.querySelector('h3').textContent, e.querySelector('p').textContent]));
    check('guide cards = engine POWERS (names and rules)', JSON.stringify(cards) === JSON.stringify(E.POWERS.filter((x) => x.std).map((x) => [x.name, x.text])), cards);
    const win = await text(page, '#ex-win ul');
    check('Winning card: checkmate wins, stalemate wins, draws only by 50 moves / material', /Checkmate wins/.test(win) && /no legal action/.test(win) && /stalemate is a win/i.test(win) && /50 moves/.test(win) && !/frozen/i.test(win), win);
    check('Power meter card names Pierce among the captures', /Leap, Cannon or Pierce/.test(await text(page, '#ex-capture')), await text(page, '#ex-capture'));
    await ctx.close();
  });

  /* ---------- 8. layout + themes + screenshots ---------- */
  await step('Layout: no sideways scroll, screenshots, dark contrast', async () => {
    for (const [w, h] of [[360, 740], [390, 844], [700, 900], [1280, 800]]) {
      for (const theme of ['light', 'dark']) {
        const { ctx, page } = await newPage(browser, { viewport: { width: w, height: h }, theme, tag: 'layout' + w + theme });
        const r = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth, bw: document.body.scrollWidth }));
        check(w + 'px ' + theme + ': no horizontal scroll', r.sw <= r.iw && r.bw <= r.iw, r);
        const b = await page.locator('#board').boundingBox();
        check(w + 'px ' + theme + ': board fully on screen horizontally and square', b.x >= 0 && b.x + b.width <= w + 0.5 && Math.abs(b.width - b.height) < 2, b);
        await page.click('#btn-mode');
        const r2 = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth }));
        const dlg = await page.locator('#dlg-mode .dialog').boundingBox();
        check(w + 'px ' + theme + ': dialog fits', r2.sw <= r2.iw && dlg.x >= 0 && dlg.x + dlg.width <= w + 0.5, { r2, dlg });
        await page.keyboard.press('Escape');
        if (w === 1280 && theme === 'light') {
          await clickSq(page, 'e2'); await clickSq(page, 'e4');
          await waitHist(page, 3, 6000);
          await waitFor(page, () => document.getElementById('st-msg').textContent === 'Your move');
          await clickSq(page, 'b1');
          await page.waitForTimeout(400);
          await page.screenshot({ path: path.join(SHOTS, 'integ-1280-light.png') });
          await page.screenshot({ path: path.join(SHOTS, 'integ-1280-light-full.png'), fullPage: true });
          const big = Math.max(...await page.$$eval('#board', (e) => e.map((x) => x.getBoundingClientRect().width)));
          check('1280: board is the main picture (>= 60% of viewport height)', big >= 800 * 0.6, big);
        }
        if (w === 390 && theme === 'dark') {
          await page.screenshot({ path: path.join(SHOTS, 'integ-390-dark.png'), fullPage: true });
          await page.screenshot({ path: path.join(SHOTS, 'integ-390-dark-top.png') });
        }
        if (theme === 'dark' && (w === 390 || w === 1280)) {
          const isDark = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
          check(w + ' dark: ground is dark', /rgb\(20, 10, 13\)/.test(isDark), isDark);
          await clickSq(page, 'e2');
          const rep = await contrastReport(page, ['.brand h1', '#mode-label', '#panel-bottom .pn', '#panel-bottom .ps', '#panel-top .pn', '#panel-bottom .caps .none', '#st-msg', '#st-sub', '#powers-h', '#pp-kicker', '#pp-name', '#pp-text', '#pp-why', '#btn-use-lbl', '#log-h', '#log-empty', '#guide-h', '.guide-head p', '.pcard h3', '.pcard .pc-kind', '.pcard p', '.ex h3', '.ex li', '.foot', '#files span', '#ranks span']);
          for (const x of rep) {
            if (x.missing) { console.log('    (not visible) ' + x.s); continue; }
            const need = x.large ? 3 : 4.5;
            check(w + ' dark contrast ' + x.s + ' ' + x.ratio, x.ratio >= need, x);
          }
        }
        if (theme === 'light' && w === 390) {
          await clickSq(page, 'e2');
          const rep = await contrastReport(page, ['.brand h1', '#panel-bottom .pn', '#panel-bottom .ps', '#st-msg', '#st-sub', '#pp-kicker', '#pp-name', '#pp-text', '#pp-why', '#log-empty', '.pcard .pc-kind', '.pcard p', '.foot', '#files span']);
          for (const x of rep) { if (x.missing) continue; const need = x.large ? 3 : 4.5; check(w + ' light contrast ' + x.s + ' ' + x.ratio, x.ratio >= need, x); }
        }
        await ctx.close();
      }
    }
    // no data-theme: dark by default, even on a system set to light
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'light', deviceScaleFactor: 1 });
    await ctx.addInitScript(STUB);
    await ctx.addInitScript(SEEN_INTRO);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push('default pageerror: ' + e.message));
    await page.goto(URL); await page.waitForSelector('#sq-e2');
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    check('no data-theme gives dark ground, even with prefers-color-scheme light', /rgb\(20, 10, 13\)/.test(bg), bg);
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
    const bg2 = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    check('data-theme=light gives light ground', /rgb\(251, 247, 242\)/.test(bg2), bg2);
    await ctx.close();
  });

  await step('Theme button: light on demand, kept after a reload, over the viewer\'s theme', async () => {
    const LIGHT = 'rgb(251, 247, 242)', DARK = 'rgb(20, 10, 13)';
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'light', deviceScaleFactor: 1 });
    await ctx.addInitScript(STUB);
    await ctx.addInitScript(SEEN_INTRO);
    // the scheme on <html> when <body> first exists: a saved choice must be there before anything paints
    await ctx.addInitScript(() => {
      new MutationObserver((r, mo) => { if (document.body) { window.__schemeAtBody = document.documentElement.dataset.scheme || ''; mo.disconnect(); } }).observe(document, { childList: true, subtree: true });
    });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push('theme pageerror: ' + e.message));
    await page.goto(URL); await page.waitForSelector('#sq-e2');
    const look = () => page.evaluate(() => ({
      bg: getComputedStyle(document.body).backgroundColor, label: document.getElementById('btn-theme').getAttribute('aria-label'),
      icon: document.getElementById('theme-ic').getAttribute('href'), saved: localStorage.getItem('powerchess.theme'), scheme: document.documentElement.dataset.scheme || ''
    }));
    let v = await look();
    check('theme: dark by default (system light) and the button offers light', v.bg === DARK && v.label === 'Switch to light theme' && v.icon === '#i-sun' && v.saved === null, v);
    await page.click('#btn-theme');
    v = await look();
    check('theme: the button switches to light and saves it', v.bg === LIGHT && v.label === 'Switch to dark theme' && v.icon === '#i-moon' && v.saved === 'light', v);
    await page.reload(); await page.waitForSelector('#sq-e2');
    v = await look();
    check('theme: light is kept after a reload', v.bg === LIGHT && v.label === 'Switch to dark theme', v);
    const early = await page.evaluate(() => window.__schemeAtBody);
    check('theme: the saved choice is on <html> before <body> exists (no dark flash)', early === 'light', early);
    await page.click('#btn-theme');
    v = await look();
    check('theme: back to dark, the default, drops the saved choice', v.bg === DARK && v.saved === null && v.scheme === '', v);
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
    v = await look();
    check('theme: with no choice the page and the button follow the viewer\'s light', v.bg === LIGHT && v.label === 'Switch to dark theme', v);
    await page.click('#btn-theme');
    v = await look();
    check('theme: the player\'s dark beats the viewer\'s light and is saved', v.bg === DARK && v.saved === 'dark' && v.label === 'Switch to light theme', v);
    await page.click('#btn-theme');
    v = await look();
    check('theme: back to the viewer\'s light drops the saved choice', v.bg === LIGHT && v.saved === null && v.scheme === '', v);
    await page.evaluate(() => document.documentElement.removeAttribute('data-theme'));
    v = await look();
    check('theme: without the viewer\'s light the page and the button are dark again', v.bg === DARK && v.label === 'Switch to light theme', v);
    await ctx.close();
  });

  /* ---------- 9. sprites render ---------- */
  await step('Sprites resolve', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'sprites' });
    const missing = await page.evaluate(() => {
      const bad = [];
      for (const u of document.querySelectorAll('use')) {
        const h = u.getAttribute('href') || u.getAttribute('xlink:href');
        if (h && h.startsWith('#') && !document.getElementById(h.slice(1))) bad.push(h);
      }
      return [...new Set(bad)];
    });
    check('every <use> points at an existing symbol', missing.length === 0, missing);
    // a shared link gets an icon, a description and a preview, all from the page itself
    const head = await page.evaluate(async () => {
      const icon = document.querySelector('link[rel=icon]'), meta = (s) => (document.querySelector('meta[' + s + ']') || {}).content || '';
      let w = 0;
      if (icon) { const img = new Image(); img.src = icon.href; try { await img.decode(); w = img.naturalWidth; } catch (e) { w = -1; } }
      return { icon: icon ? icon.href.slice(0, 5) : '', w, desc: meta('name=description'), title: meta('property="og:title"'), ogDesc: meta('property="og:description"') };
    });
    check('the icon is inline and draws', head.icon === 'data:' && head.w > 0, head);
    check('description and og: preview tags', head.desc.length > 50 && head.title === 'Super Chess' && head.ogDesc === head.desc, head);
    const sizes = await page.$$eval('#pieces .pc .art', (els) => els.slice(0, 4).map((e) => { const b = e.getBBox ? e.getBBox() : null; return b ? b.width * b.height : 0; }));
    check('piece art has drawn geometry', sizes.every((v) => v > 100), sizes);
    await ctx.close();
  });

  await browser.close();
  console.log('\nconsole/page errors: ' + errors.length);
  for (const e of errors) console.log('  ' + e);
  if (errors.length) failures++;
  console.log('\n' + passes + ' passed, ' + failures + ' failed');
  process.exit(failures ? 1 : 0);
})();
