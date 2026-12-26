/* Online play with game options (SPEC §4 protocol v:7, MODES.md D, E and F): the Create box's options and the guest taking
   them with the game, clocks over the wire (`clk`, signed with the rest), the increment, a reload that continues the
   clocks, a time-out called by the mover's own page, Claim the win (only once the opponent has left and more than 5 s
   late; the page it was made against agrees, also when it left while waiting), a false claim refused, crossings with
   time-outs and claims, and New game keeping the options with a fresh shuffle while an invalid new game is refused; the
   power draft over the wire (pre-game drafts, signed picks, the host's build and the guest's checks of it, Rematch keeping
   the picks, Re-draft, crossings, a reload, saved games alone); King of the hill, Three-check and Atomic over the wire (the
   guest taking the option, a king reaching the hill, a third check or a blown-up king on both pages, Rematch keeping it, a
   new game without it refused).
   Two pages share one browser context (tests/mock-claude.js: the live room and saved games over BroadcastChannel) and
   Playwright's clock, so minutes pass in a moment; a scripted seat (tests/seats.js) stands in for a friend where a test
   needs one that never answers by itself.
   Usage: node tests/online-modes.js      ONLY=clocks,claim to run some cases. Exit code 0 = every check passed. */
'use strict';
const { chromium } = require('playwright');
const path = require('path');
const { pathToFileURL } = require('url');
const { subtle } = globalThis.crypto;
const E = require('../engine.js')();
const { MOCK_CLAUDE } = require('./mock-claude.js');
const { SEEN_INTRO } = require('./browser');
const { seat, signedPc, signedDoc, sigText, pageSeat, PROTO } = require('./seats');

const PAGE = pathToFileURL(path.resolve(process.env.PAGE || path.resolve(__dirname, '../index.html'))).href;
const ONLY = (process.env.ONLY || '').split(',').filter(Boolean);
const T0 = Date.UTC(2026, 0, 1, 12);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const KEY = 'powerchess.v1';

/* ---------------- harness ---------------- */
const results = [];
let scen = '';
function check(name, ok, detail) {
  results.push({ scen, name, ok: !!ok });
  console.log((ok ? '  PASS ' : '  FAIL ') + name + (!ok && detail !== undefined ? '  -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''));
  return !!ok;
}
function watchErrors(page, tag, sink) {
  page.on('pageerror', (e) => sink.push(tag + ' pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') sink.push(tag + ' console: ' + m.text()); });
}
async function until(page, fn, arg, ms) {
  try { await page.waitForFunction(fn, arg, { timeout: ms || 5000, polling: 50 }); return true; } catch (e) { return false; }
}
const txt = (page, sel) => page.evaluate((s) => { const el = document.querySelector(s); return el ? el.textContent.replace(/\s+/g, ' ').trim() : null; }, sel);
const status = async (page) => (await txt(page, '#st-msg')) + ' | ' + (await txt(page, '#st-sub'));
const stMsg = (page) => txt(page, '#st-msg');
const modeLabel = (page) => txt(page, '#mode-label');
const bottomSide = (page) => page.evaluate(() => document.getElementById('panel-bottom').dataset.side);
const mine = async (page) => ((await page.evaluate(() => window.__mock.mine())) || {}).pc || {};
/* this tab's game: its states, decoded */
const states = async (page) => (await page.evaluate((k) => JSON.parse(sessionStorage.getItem(k)), KEY)).history.map((x) => E.decode(x));
const last = async (page) => { const h = await states(page); return h[h.length - 1]; };
/* a side's clock as the page shows it: seconds left (from "4:59" or "0:09.7"), running, its text */
const clockOf = (page, side) => page.evaluate((sd) => {
  const c = document.querySelector('.panel[data-side=' + sd + '] .clock'), t = c.querySelector('.ct').textContent, m = t.split(':');
  return { t, secs: Number(m[0]) * 60 + Number(m[1]), run: c.classList.contains('run'), hidden: c.hidden };
}, side);
const near = (x, want, tol) => Math.abs(x - want) <= tol;
/* the page's text for ms left (as the page writes it) */
const shown = (ms) => ms < 10000 ? '0:0' + (Math.floor(ms / 100) / 10).toFixed(1) : Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0');
function act(state, t, from, to) {
  const f = E.sq(from), x = E.sq(to);
  const a = E.legalActions(state).find((y) => y.t === t && y.from === f && (y.to === x || y.target === x));
  if (!a) throw new Error('test bug: no legal ' + t + ' ' + from + '-' + to);
  return a;
}
async function clickMove(page, from, to) { await page.click('#sq-' + from); await page.click('#sq-' + to); }
async function waitBoard(page, b, ms) {
  return until(page, (want) => {
    const L = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k' };
    let s = '';
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
      const el = document.getElementById('sq-' + 'abcdefgh'[f] + (r + 1));
      if (!el) return false;
      const part = el.getAttribute('aria-label').split(', ')[1];
      if (part === 'empty') s += '.'; else { const [c, p] = part.split(' '); s += c === 'white' ? L[p].toUpperCase() : L[p]; }
    }
    return s === want;
  }, b, ms || 6000);
}
/* P plays a move; Q (optional) must see it. Returns the new state. */
async function mv(P, Q, exp, from, to, L) {
  const next = E.apply(exp, act(exp, 'move', from, to));
  await P.waitForSelector('#sq-' + from + '.own', { timeout: 6000 });
  await clickMove(P, from, to);
  if (Q) check(L + ': ' + from + '-' + to + ' reaches the other page', await waitBoard(Q, next.b), await status(Q));
  return next;
}
async function openOnline(page) {
  if (await page.evaluate(() => document.getElementById('dlg-mode').hidden)) await page.click('#btn-mode');
  await page.click('#mo-online');
}
/* Create with the given options in the Create box (o: { surge, shuffle, draft, hill, check3, atomic, clock: 'off' | '3+2' | '5+3' | '10+5' }) */
async function create(page, name, o) {
  await openOnline(page);
  await until(page, () => !/connecting/.test(document.getElementById('on-conn').textContent), null, 4000);
  await page.fill('#opt-name', name);
  for (const [id, on] of [['#opt-surge', !!o.surge], ['#opt-shuffle', !!o.shuffle], ['#opt-draft', !!o.draft], ['#opt-hill', !!o.hill], ['#opt-check3', !!o.check3],
    ['#opt-atomic', !!o.atomic]]) {
    if ((await page.isChecked(id)) !== on) await page.click(id);
  }
  await page.click('#game-opts label:has(input[name=clock][value="' + (o.clock || 'off') + '"])');
  await page.click('#on-create');
  const ok = await until(page, () => !document.getElementById('on-live').hidden, null, 8000);
  const code = ok ? await txt(page, '#on-code') : '';
  await page.click('#on-done');
  return code;
}
async function join(page, name, code) {
  await openOnline(page);
  await page.fill('#opt-name', name);
  await page.fill('#opt-code', code);
  await page.click('#on-join');
}
const seated = (page, opp) => until(page, (n) => document.getElementById('dlg-mode').hidden && document.querySelector('#panel-top .pn').textContent === n &&
  /^(Waiting for|Your move)/.test(document.getElementById('st-msg').textContent), opp, 8000);
async function noErrors(errs, pages, L) {
  const handler = [];
  for (const p of pages) { try { handler.push(...await p.evaluate(() => (window.__mock ? window.__mock.handlerErrors : []))); } catch (e) { /* gone */ } }
  check(L + ': no page/console errors', errs.length === 0, errs.slice(0, 4));
  check(L + ': no exceptions in room/db callbacks', handler.length === 0, handler.slice(0, 2));
}
/* does pc carry a valid signature of its seat over the current protocol's signed text? */
async function verifies(code, pc) {
  try {
    const k = await subtle.importKey('raw', Buffer.from(pc.key, 'base64url'), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, k, Buffer.from(pc.sig, 'base64url'),
      Buffer.from(sigText(code, pc.role, pc.side, pc.g, pc.s, pc.opp, pc.st, pc.clk, PROTO, pc), 'utf8'));
  } catch (e) { return false; }
}
/* the start of game g of a code, as both pages make it (SPEC §4) */
const startOf = (code, g, o) => E.newGame(Object.assign({}, o, { seed: code + '/' + g }));
const OPTS = { surge: true, shuffle: true, clock: { base: 300, inc: 3 } };

let browser;
const contexts = [];
async function context() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  contexts.push(ctx);
  await ctx.addInitScript(SEEN_INTRO);
  await ctx.addInitScript({ content: MOCK_CLAUDE });
  await ctx.clock.install({ time: T0 }); // the pages' time: it flows, and the test jumps it forward
  return ctx;
}
async function page(ctx, tag, errs, q) {
  const p = await ctx.newPage();
  watchErrors(p, tag, errs);
  await p.goto(PAGE + '?' + (q || 'room=1&db=1'));
  return p;
}
async function closeAll() { while (contexts.length) { const c = contexts.pop(); try { await c.close(); } catch (e) { /* closed */ } } }

/* ======================================================================
   1. Options and clocks: the Create box, the guest taking the options, clocks published and shown, the increment, reloads,
      the mover's own time-out, New game with a fresh shuffle, invalid new games refused, a false claim refused, and
      Claim the win against a friend who left during their turn or while waiting
   ====================================================================== */
async function waitingHost() {
  const L = 'waiting host', errs = [], ctx = await context();
  const A = await page(ctx, 'host', errs), B = await page(ctx, 'local', errs), C = await page(ctx, 'guest', errs);
  await openOnline(A);
  await A.click('#on-form label:has(input[name=hostside][value=b])');
  const code = await create(A, 'Ada', { clock: '3+2' });
  check(L + ': starts waiting as Black', await bottomSide(A) === 'b' && (await stMsg(A)).includes(code), await status(A));

  // A passive clock restore in the host's tab must not publish a new save over B's game.
  await B.click('#btn-mode'); await B.click('#mo-local'); await B.click('#start-local');
  await clickMove(B, 'e2', 'e4');
  const localBoard = (await last(B)).b;
  await B.close();
  await A.reload(); await A.waitForSelector('#sq-e2');
  const fresh = await page(ctx, 'new tab', errs);
  check(L + ': a fresh tab resumes the other game after e4', (await modeLabel(fresh)) === 'Two players' && (await last(fresh)).b === localBoard, await status(fresh));
  await fresh.close();

  await A.click('#btn-new'); await A.click('#dc-ok');
  const start = startOf(code, 2, { clock: { base: 180, inc: 2 } });
  check(L + ': New game changes sides without inventing a guest', await onG(A, 2) && (await bottomSide(A)) === 'w' && (await stMsg(A)).includes(code), await status(A));
  const exp = await mv(A, null, start, 'e2', 'e4', L);
  await A.reload(); await A.waitForSelector('#sq-e2');
  await ctx.clock.fastForward(186000);
  const black = await clockOf(A, 'b');
  check(L + ': the code stays up, no clock runs and there is no claim after 3:06', (await stMsg(A)).includes(code) &&
    black.t === '3:00' && !black.run && !(await A.isVisible('#btn-claim')), [await status(A), black]);
  await join(C, 'Bo', code);
  check(L + ': the guest takes Black after e4', await seated(C, 'Ada') && (await last(C)).b === exp.b && await bottomSide(C) === 'b', await status(C));
  const left = await C.evaluate((k) => JSON.parse(sessionStorage.getItem(k)).clock.b, KEY);
  check(L + ': Black starts with the full three minutes', left === 180000 && (await clockOf(C, 'b')).run, left);
  await C.click('#btn-mode');
  await ctx.clock.fastForward(5000);
  const still = await clockOf(C, 'b');
  check(L + ': online clocks keep running with the menu open', still.run && still.secs <= 175 && still.secs >= 172, still);
  await noErrors(errs, [A, C], L);
  await closeAll();
}

async function clocks() {
  const L = 'clocks';
  const errs = [];
  const ctx = await context();
  const A = await page(ctx, 'A', errs), B = await page(ctx, 'B', errs);

  // --- the Create box ---
  await openOnline(A);
  check(L + ': the game options show in the Create a game box, before Create game', await A.evaluate(() => {
    const o = document.getElementById('game-opts'), c = document.getElementById('on-create');
    return c.parentNode.contains(o) && !!(o.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING) && !!o.offsetParent;
  }));
  check(L + ': Power Surge, Shuffle start, Power draft and Clock are there', await A.isVisible('#opt-surge') && await A.isVisible('#opt-shuffle') &&
    await A.isVisible('#opt-draft') && await A.isVisible('#game-opts input[name=clock][value="5+3"]'));
  await A.keyboard.press('Escape');
  const code = await create(A, 'Ada', { surge: true, shuffle: true, clock: '5+3' });
  check(L + ': host created a code', /^[A-Z]{4}$/.test(code), code);
  const s1 = startOf(code, 1, OPTS);
  let pa = await mine(A);
  check(L + ': host presence: v:' + PROTO + ', the game is the start of the code\'s game 1 with Surge, Shuffle and 5+3',
    pa.v === PROTO && pa.st === E.encode(s1) && E.isStart(s1) && s1.b.slice(0, 8) !== 'RNBQKBNR', { v: pa.v, st: pa.st && pa.st.slice(0, 90) });
  check(L + ': host presence: clk {w: 300000, b: 300000}, signed with the rest', pa.clk && pa.clk.w === 300000 && pa.clk.b === 300000 && await verifies(code, pa), pa.clk);
  check(L + ': a forged clk breaks the signature', !(await verifies(code, Object.assign({}, pa, { clk: { w: 300000, b: 299000 } }))));
  check(L + ': header "Online · ' + code + ' · Surge · Shuffle · 5+3"', (await modeLabel(A)) === 'Online · ' + code + ' · Surge · Shuffle · 5+3', await modeLabel(A));
  const c0 = [await clockOf(A, 'w'), await clockOf(A, 'b')];
  check(L + ': both clocks show 5:00, neither running', c0.every((c) => c.t === '5:00' && !c.run && !c.hidden), c0);
  await ctx.clock.fastForward(20000);
  check(L + ': no clock runs while the host waits for a friend', (await clockOf(A, 'w')).t === '5:00', await clockOf(A, 'w'));

  // --- the guest takes the options with the game ---
  await join(B, 'Bo', code);
  check(L + ': guest seated', await seated(B, 'Ada'), await status(B));
  check(L + ': the guest holds the host\'s game, options and all', E.encode(await last(B)) === E.encode(s1), (await last(B)).opt);
  check(L + ': the guest\'s header shows them', (await modeLabel(B)) === 'Online · ' + code + ' · Surge · Shuffle · 5+3', await modeLabel(B));
  check(L + ': Power Surge: both meters start at 1', s1.pw.w === 1 && s1.pw.b === 1 && (await txt(B, '#panel-top .pv')) === '1');
  await until(A, () => /Playing Bo/.test(document.getElementById('st-sub').textContent), null, 4000);
  await ctx.clock.fastForward(15000);
  check(L + ': White\'s first move is not timed: 5:00 on both pages after 15 s', (await clockOf(A, 'w')).t === '5:00' && (await clockOf(B, 'w')).t === '5:00' &&
    !(await clockOf(B, 'w')).run, [await clockOf(A, 'w'), await clockOf(B, 'w')]);
  const doc0 = await A.evaluate((c) => window.__mock.dbPeek('games/' + c), code);
  check(L + ': the saved game: v:' + PROTO + ' with clk', doc0 && doc0.v === PROTO && doc0.clk && doc0.clk.w === 300000 && doc0.clk.b === 300000, doc0 && { v: doc0.v, clk: doc0.clk });

  // --- the first move: the increment, and Black's clock starts ---
  let exp = await mv(A, B, s1, 'e2', 'e4', L);
  pa = await mine(A);
  check(L + ': White gets the increment: clk {w: 303000, b: 300000}', pa.clk && pa.clk.w === 303000 && pa.clk.b === 300000 && pa.s === 1, pa.clk);
  check(L + ': the guest shows White 5:03, and its own clock running', await until(B, () => document.querySelector('.panel[data-side=b] .clock').classList.contains('run'), null, 3000) &&
    (await clockOf(B, 'w')).t === '5:03', [await clockOf(B, 'w'), await clockOf(B, 'b')]);
  check(L + ': the host shows Black\'s clock running from its own move', (await clockOf(A, 'b')).run && !(await clockOf(A, 'w')).run);
  await ctx.clock.fastForward(20000);
  const b20 = [await clockOf(A, 'b'), await clockOf(B, 'b')];
  check(L + ': 20 s later both pages show Black near 4:40', b20.every((c) => near(c.secs, 280, 1.5)), b20);

  // --- Black moves: its own measure goes out with the move, and the host shows exactly that ---
  exp = await mv(B, A, exp, 'e7', 'e5', L);
  const pb = await mine(B);
  check(L + ': Black publishes its time left plus the increment (about 283 s)', pb.clk && near(pb.clk.b / 1000, 283, 1.5) && pb.clk.w === 303000 && pb.s === 2, pb.clk);
  check(L + ': …signed', await verifies(code, pb));
  check(L + ': the host shows Black\'s clock as published: ' + shown(pb.clk.b), await until(A, (t) => document.querySelector('.panel[data-side=b] .clock .ct').textContent === t, shown(pb.clk.b), 3000),
    await clockOf(A, 'b'));
  check(L + ': White\'s clock runs again on both pages', (await clockOf(A, 'w')).run && await until(B, () => document.querySelector('.panel[data-side=w] .clock').classList.contains('run'), null, 3000));

  // --- reloads continue the clocks ---
  await ctx.clock.fastForward(10000);
  const before = (await clockOf(A, 'w')).secs;
  await A.reload(); await A.waitForSelector('#sq-e2');
  const afterA = await clockOf(A, 'w');
  check(L + ': the mover reloads: its clock goes on from where it was (about ' + before + ' s), still running', near(afterA.secs, before, 1.5) && afterA.run && before < 296, [before, afterA]);
  await B.reload(); await B.waitForSelector('#sq-e2');
  const afterB = await clockOf(B, 'w');
  check(L + ': the waiting page reloads: White\'s clock still counts from White\'s turn', near(afterB.secs, before, 2) && afterB.run, [before, afterB]);
  check(L + ': …and its own is as it was', (await clockOf(B, 'b')).t === shown(pb.clk.b), await clockOf(B, 'b'));
  await seated(A, 'Bo'); await seated(B, 'Ada');

  // --- the mover's own page calls its time-out; both pages agree ---
  const left = (await clockOf(A, 'w')).secs;
  await ctx.clock.fastForward((left + 1.5) * 1000);
  check(L + ': the host ran out of time: "You ran out of time — Bo wins"', await until(A, () => document.getElementById('st-msg').textContent === 'You ran out of time — Bo wins', null, 4000), await status(A));
  check(L + ': the guest agrees: "Ada ran out of time — you win"', await until(B, () => document.getElementById('st-msg').textContent === 'Ada ran out of time — you win', null, 4000), await status(B));
  await until(A, () => window.__mock.mine().pc.s === 3, null, 3000);
  pa = await mine(A);
  const out = E.decode(pa.st);
  check(L + ': the time-out goes out as the next update: s 3, end time, clk.w 0', pa.s === 3 && out.end && out.end.reason === 'time' && out.end.result === '0-1' && pa.clk.w === 0, { s: pa.s, end: out.end, clk: pa.clk });
  check(L + ': both pages hold the same state', E.encode(await last(B)) === pa.st);

  // --- New game: the same options, a fresh shuffle, sides swapped ---
  await B.click('#btn-again');
  const s2 = startOf(code, 2, OPTS);
  check(L + ': Rematch: the host takes game 2, the start both pages make (same options, its own shuffle)', await until(A, (b) => {
    const st = JSON.parse(sessionStorage.getItem('powerchess.v1'));
    return st.online.g === 2 && st.history.length === 1;
  }, null, 5000) && E.encode(await last(A)) === E.encode(s2) && E.isStart(s2), (await last(A)).b);
  check(L + ': …a shuffle of its own', s2.b.slice(0, 8) !== s1.b.slice(0, 8) || startOf(code, 2, OPTS).b === s1.b);
  check(L + ': …the options kept', JSON.stringify((await last(A)).opt) === JSON.stringify(s1.opt) && (await modeLabel(A)) === 'Online · ' + code + ' · Surge · Shuffle · 5+3', await modeLabel(A));
  check(L + ': …sides swapped (the host plays Black) and both clocks full again', (await bottomSide(A)) === 'b' && (await clockOf(A, 'w')).t === '5:00' && (await clockOf(A, 'b')).t === '5:00');

  // --- invalid new games are refused, even signed with the friend's own key ---
  const bk = await seat((await pageSeat(B)).priv), ak = (await pageSeat(A)).key;
  const forge = (st, s, extra) => signedPc(bk, Object.assign({ code, role: 'guest', side: 'b', name: 'Bo', g: 3, s: s || 0, st: E.encode(st), opp: ak, clk: { w: 300000, b: 300000 } }, extra || {}));
  const s3 = startOf(code, 3, OPTS);
  const wrong = [
    ['other options (no Surge)', startOf(code, 3, { shuffle: true, clock: { base: 300, inc: 3 } })],
    ['the old Surge meters', { ...s3, pw: { w: 3, b: 3 } }],
    ['another clock (3+2)', startOf(code, 3, { surge: true, shuffle: true, clock: { base: 180, inc: 2 } }), { clk: { w: 180000, b: 180000 } }],
    ['not a start', E.apply(s3, act(s3, 'move', 'e2', 'e4'))],
    ['a shuffle that isn\'t game 3\'s', (() => { for (let i = 0; ; i++) { const x = E.newGame(Object.assign({ seed: 'x' + i }, OPTS)); if (x.b !== s3.b) return x; } })()]
  ];
  for (const [what, st, extra] of wrong) {
    await A.evaluate((p) => window.__mock.injectHere('forger', p), await forge(st, 0, extra));
    await wait(500);
    check(L + ': a new game with ' + what + ' is refused', (await pageSeat(A)).g === 2 && E.encode(await last(A)) === E.encode(s2), (await pageSeat(A)).g);
  }
  // the one both pages would start is taken (so the checks above refuse for the right reason), and the guest's page follows
  await A.evaluate((p) => window.__mock.injectHere('forger', p), await forge(s3));
  check(L + ': game 3 as both pages start it is taken', await until(A, () => JSON.parse(sessionStorage.getItem('powerchess.v1')).online.g === 3, null, 4000) &&
    E.encode(await last(A)) === E.encode(s3) && (await bottomSide(A)) === 'w', (await pageSeat(A)).g);
  await A.evaluate(() => window.__mock.removeHere('forger'));
  check(L + ': …and the guest\'s page follows the host to it', await until(B, () => JSON.parse(sessionStorage.getItem('powerchess.v1')).online.g === 3, null, 5000) &&
    E.encode(await last(B)) === E.encode(s3));

  // --- a false claim: the friend's key, but this page's clock isn't out ---
  exp = await mv(A, B, s3, 'e2', 'e4', L + ' g3');
  exp = await mv(B, A, exp, 'e7', 'e5', L + ' g3');
  await until(A, () => document.getElementById('st-msg').textContent === 'Your move', null, 3000);
  const claim = E.flag(exp, 'w');
  await A.evaluate((p) => window.__mock.injectHere('forger', p), await forge(claim, 3, { side: 'b', clk: { w: 0, b: 290000 } }));
  await wait(600);
  check(L + ': a claim against a page whose clock isn\'t out is refused', (await pageSeat(A)).s === 2 && !(await last(A)).end && (await stMsg(A)) === 'Your move', await status(A));
  await A.evaluate(() => window.__mock.removeHere('forger'));

  // --- Claim the win: the friend left during their own turn ---
  exp = await mv(A, B, exp, 'd2', 'd4', L + ' g3');
  await B.goto('about:blank');
  check(L + ': the host sees Bo leave', await until(A, () => /Bo left the live room/.test(document.getElementById('st-sub').textContent), null, 4000), await status(A));
  const bl = (await clockOf(A, 'b')).secs;
  await ctx.clock.fastForward((bl + 3) * 1000);
  check(L + ': Black\'s clock reads 0:00.0, but 3 s late is too soon to claim', (await clockOf(A, 'b')).t === '0:00.0' && await A.isHidden('#btn-claim') && (await stMsg(A)) === 'Waiting for Bo',
    [await clockOf(A, 'b'), await status(A)]);
  await ctx.clock.fastForward(3000);
  check(L + ': more than 5 s late, with Bo gone: "Claim the win"', await until(A, () => !document.getElementById('btn-claim').hidden, null, 3000) &&
    (await status(A)) === 'Bo\'s time ran out | Claim the win, or wait for Bo to come back', await status(A));
  await A.click('#btn-claim');
  check(L + ': claimed: "Bo ran out of time — you win"', await until(A, () => document.getElementById('st-msg').textContent === 'Bo ran out of time — you win', null, 3000), await status(A));
  await until(A, () => window.__mock.mine().pc.s === 4, null, 3000);
  pa = await mine(A);
  check(L + ': the claim goes out as the next update, Black\'s clock at 0', pa.s === 4 && pa.clk.b === 0 && E.decode(pa.st).end.reason === 'time' && await verifies(code, pa), { s: pa.s, clk: pa.clk });
  await B.goto(PAGE + '?room=1&db=1');
  check(L + ': Bo comes back and agrees: "You ran out of time — Ada wins"', await until(B, () => document.getElementById('st-msg').textContent === 'You ran out of time — Ada wins', null, 6000), await status(B));
  check(L + ': …the same state on both pages', E.encode(await last(B)) === pa.st);

  // --- Claim the win against a friend who left while waiting: their page takes it when it comes back ---
  await A.click('#btn-again'); // game 4: Bo is White
  check(L + ': game 4 starts on both pages', await until(B, () => JSON.parse(sessionStorage.getItem('powerchess.v1')).online.g === 4, null, 5000));
  const s4 = startOf(code, 4, OPTS);
  exp = await mv(B, A, s4, 'e2', 'e4', L + ' g4');
  exp = await mv(A, B, exp, 'e7', 'e5', L + ' g4');
  await A.goto('about:blank'); // Ada leaves while Bo thinks
  await ctx.clock.fastForward(4000);
  exp = await mv(B, null, exp, 'd2', 'd4', L + ' g4');
  const al = (await clockOf(B, 'b')).secs;
  await ctx.clock.fastForward((al + 6) * 1000);
  check(L + ': Bo may claim the win', await until(B, () => !document.getElementById('btn-claim').hidden, null, 3000), await status(B));
  await B.click('#btn-claim');
  check(L + ': Bo: "Ada ran out of time — you win"', await until(B, () => document.getElementById('st-msg').textContent === 'Ada ran out of time — you win', null, 3000), await status(B));
  await until(B, () => window.__mock.mine().pc.s === 4, null, 3000);
  await A.goto(PAGE + '?room=1&db=1');
  check(L + ': Ada comes back to Bo\'s move and the claim, and agrees: "You ran out of time — Bo wins"',
    await until(A, () => document.getElementById('st-msg').textContent === 'You ran out of time — Bo wins', null, 6000), await status(A));
  check(L + ': …Bo\'s move is in her log, and both pages hold the same state', /d4/.test(await txt(A, '#moves')) && E.encode(await last(A)) === (await mine(B)).st, await txt(A, '#moves'));
  await noErrors(errs, [A, B], L);
  await closeAll();
}

/* ======================================================================
   2. A scripted friend who never answers by itself: no claim while they are in the live room, however late; then the
      crossings with time-outs and claims (a claim gives way to the friend's move; their own time-out beats a resignation)
   ====================================================================== */
async function claim() {
  const L = 'claim';
  const errs = [];
  const ctx = await context();
  const A = await page(ctx, 'A', errs);
  const code = await create(A, 'Ada', { clock: '3+2' });
  const OPT = { clock: { base: 180, inc: 2 } };
  const s1 = startOf(code, 1, OPT);
  check(L + ': a timed game without other options: no shuffle, the standard start', E.encode(await last(A)) === E.encode(s1) && s1.b.slice(0, 8) === 'RNBQKBNR');
  const gil = await seat(), ak = (await pageSeat(A)).key;
  const pub = (st, s, clk) => signedPc(gil, { code, role: 'guest', side: 'b', name: 'Gil', g: 1, s, st: E.encode(st), opp: ak, clk });
  await A.evaluate((p) => window.__mock.inject('gil', p), { pc: { v: PROTO, code, role: 'guest', name: 'Gil', key: gil.key, g: 0, s: 0 } });
  await A.evaluate((p) => window.__mock.inject('gil', p), await pub(s1, 0, { w: 180000, b: 180000 }));
  check(L + ': Gil is seated', await until(A, () => /Playing Gil \(online\)/.test(document.getElementById('st-sub').textContent), null, 4000), await status(A));
  let exp = await mv(A, null, s1, 'e2', 'e4', L);
  const a1 = (await mine(A)).clk;
  await A.evaluate((p) => window.__mock.inject('gil', p), await pub(exp, 1, a1)); // Gil's page took the move
  await ctx.clock.fastForward(180000 + 8000);
  check(L + ': Gil\'s time is 8 s out, but Gil is in the live room: no claim, "Waiting for Gil"', (await clockOf(A, 'b')).t === '0:00.0' && await A.isHidden('#btn-claim') &&
    (await stMsg(A)) === 'Waiting for Gil', await status(A));
  await A.evaluate(() => window.__mock.remove('gil'));
  check(L + ': Gil leaves: Claim the win at once', await until(A, () => !document.getElementById('btn-claim').hidden, null, 3000), await status(A));
  await A.click('#btn-claim');
  check(L + ': claimed', await until(A, () => document.getElementById('st-msg').textContent === 'Gil ran out of time — you win', null, 3000), await status(A));
  // Gil's page moved in time by its own clock, and the move crosses the claim: the claim gives way
  const e5 = E.apply(exp, act(exp, 'move', 'e7', 'e5'));
  await A.evaluate((p) => window.__mock.inject('gil', p), await pub(e5, 2, { w: a1.w, b: 150000 }));
  check(L + ': Gil\'s move that crossed the claim stands: "Your move"', await until(A, () => document.getElementById('st-msg').textContent === 'Your move', null, 4000) &&
    E.encode(await last(A)) === E.encode(e5), await status(A));
  check(L + ': the note says why', (await txt(A, '#st-sub')).startsWith('Your claim of the win wasn\'t played — it crossed with Gil\'s move'), await txt(A, '#st-sub'));
  check(L + ': Gil\'s clock as Gil gave it: 2:30', (await clockOf(A, 'b')).t === '2:30' && (await clockOf(A, 'w')).run, [await clockOf(A, 'b'), await clockOf(A, 'w')]);
  // Ada moves; Ada resigns while Gil's own page calls Gil's time-out: the time-out stands
  exp = await mv(A, null, e5, 'g1', 'f3', L);
  const a2 = (await mine(A)).clk;
  await A.evaluate((p) => window.__mock.inject('gil', p), await pub(exp, 3, a2));
  await A.click('#btn-resign'); await A.click('#dc-ok');
  check(L + ': Ada resigned', await until(A, () => document.getElementById('st-msg').textContent === 'You resigned — Gil wins', null, 3000), await status(A));
  await A.evaluate((p) => window.__mock.inject('gil', p), await pub(E.flag(exp, 'b'), 4, { w: a2.w, b: 0 }));
  check(L + ': Gil\'s own time-out that crossed the resignation stands: "Gil ran out of time — you win"',
    await until(A, () => document.getElementById('st-msg').textContent === 'Gil ran out of time — you win', null, 4000), await status(A));
  check(L + ': the note says why', (await txt(A, '#st-sub')).startsWith('Your resignation wasn\'t played — it crossed with Gil\'s clock running out'), await txt(A, '#st-sub'));
  check(L + ': …and Ada now holds Gil\'s state', E.encode(await last(A)) === E.encode(E.flag(exp, 'b')));
  await noErrors(errs, [A], L);
  await closeAll();
}

/* ======================================================================
   3. The power draft online (MODES.md F): pre-game drafts, picks published signed with ready, the host building the game,
      the guest's checks of that build, Rematch keeping each player's picks, Re-draft, a reload in a draft, and a draft
      through saved games alone
   ====================================================================== */
const POWER_ID = { P: ['charge', 'sidestep'], N: ['leap', 'step'], B: ['convert', 'phase'], R: ['cannon', 'vault'], Q: ['pierce', 'rampage'], K: ['revive', 'blink'] };
/* in the open draft panel: Standard set, then each B of the picks (P N B R Q K), then Ready */
async function choose(page, picks) {
  await page.waitForSelector('#dlg-draft', { state: 'visible', timeout: 5000 });
  await page.click('#dd-std');
  for (let i = 0; i < 6; i++) if (picks[i] === 'B') await page.click('#dlg-draft label:has(#dr-' + POWER_ID['PNBRQK'[i]][1] + ')');
  await page.click('#dd-go');
}
const onG = (page, g) => until(page, (n) => JSON.parse(sessionStorage.getItem('powerchess.v1')).online.g === n, g, 6000);
const withPw = (st, pw) => E.decode(Object.assign(JSON.parse(E.encode(st)), { opt: Object.assign({}, st.opt, { pw }) }));
async function draft() {
  const L = 'draft';
  const errs = [];
  const ctx = await context();
  const A = await page(ctx, 'A', errs), B = await page(ctx, 'B', errs);
  const OPT = { shuffle: true, clock: { base: 300, inc: 3 } };
  const code = await create(A, 'Ada', { shuffle: true, draft: true, clock: '5+3' });
  const d1 = startOf(code, 1, OPT);
  let pa = await mine(A);
  check(L + ': the host publishes a draft: pre, game 1\'s start with no powers chosen, signed', pa.pre === true && !('ready' in pa) && !('dr' in pa) && pa.g === 1 && pa.s === 0 &&
    pa.st === E.encode(d1) && !d1.opt.pw && await verifies(code, pa), { pre: pa.pre, g: pa.g, st: pa.st && pa.st.slice(0, 60) });
  check(L + ': while it waits for a friend: "You can choose your powers meanwhile", with Choose your powers',
    (await txt(A, '#st-sub')).startsWith('You can choose your powers meanwhile') && await A.isVisible('#btn-draft'), await status(A));
  check(L + ': no action and no New game or Resign in a draft', await A.isDisabled('#btn-new') && await A.isDisabled('#btn-resign'));
  check(L + ': the header says Draft from the draft on: "Online · ' + code + ' · Shuffle · Draft · 5+3"', (await modeLabel(A)) === 'Online · ' + code + ' · Shuffle · Draft · 5+3', await modeLabel(A));
  await A.click('#sq-e2');
  check(L + ': the board says to choose first', (await stMsg(A)) === 'Choose your powers first', await stMsg(A));
  await A.click('#btn-draft');
  check(L + ': the panel online: "Choose your powers", Ready, the friend picks on their own screen', (await txt(A, '#dd-title')) === 'Choose your powers' && (await txt(A, '#dd-go')) === 'Ready' &&
    (await txt(A, '#dd-lead')) === 'For each piece, take its standard power or the draft one. Your friend picks on their own screen; the game starts once you have both chosen.', await txt(A, '#dd-lead'));
  await choose(A, 'BBAAAA');
  await until(A, () => window.__mock.mine().pc.ready === true, null, 3000);
  pa = await mine(A);
  check(L + ': Ready publishes the picks: dr "BBAAAA", ready, signed with them', pa.pre === true && pa.ready === true && pa.dr === 'BBAAAA' && await verifies(code, pa) &&
    !(await verifies(code, Object.assign({}, pa, { dr: 'BBAAAB' }))), { ready: pa.ready, dr: pa.dr });
  check(L + ': "Your powers are chosen", and no button any more', (await txt(A, '#st-sub')).startsWith('Your powers are chosen') && await A.isHidden('#btn-draft'), await status(A));

  // --- the guest joins the draft and its panel opens ---
  await join(B, 'Bo', code);
  check(L + ': the guest joins into the draft: its panel opens', await until(B, () => !document.getElementById('dlg-draft').hidden, null, 8000) &&
    (await txt(B, '#dd-lead')).endsWith('Ada picks on their own screen; the game starts once you have both chosen.'), await txt(B, '#dd-lead'));
  check(L + ': the guest holds the draft (Black, game 1\'s start)', E.encode(await last(B)) === E.encode(d1) && (await bottomSide(B)) === 'b');
  check(L + ': …and sees Ada has chosen', /Ada has chosen/.test(await txt(B, '#st-sub')), await status(B));
  await choose(B, 'AAABAB');
  const g2 = withPw(d1, { w: 'BBAAAA', b: 'AAABAB' });
  check(L + ': both ready: the host builds game 2 from the draft\'s start and both picks', await onG(A, 2) && E.encode(await last(A)) === E.encode(g2) && E.isStart(g2), (await last(A)).opt);
  check(L + ': the guest takes it', await onG(B, 2) && E.encode(await last(B)) === E.encode(g2));
  check(L + ': both say "You have both chosen — the game starts"', (await txt(A, '#st-sub')).startsWith('You have both chosen — the game starts') &&
    (await txt(B, '#st-sub')).startsWith('You have both chosen — the game starts'), [await status(A), await status(B)]);
  check(L + ': the panels show the picks: White "Draft: Sidestep, Step", Black "Draft: Vault, Blink"', (await txt(B, '#panel-top .picks')) === 'Draft: Sidestep, Step' &&
    (await txt(B, '#panel-bottom .picks')) === 'Draft: Vault, Blink', [await txt(B, '#panel-top .picks'), await txt(B, '#panel-bottom .picks')]);
  check(L + ': the header: "Online · ' + code + ' · Shuffle · Draft · 5+3"', (await modeLabel(B)) === 'Online · ' + code + ' · Shuffle · Draft · 5+3', await modeLabel(B));
  pa = await mine(A);
  check(L + ': the game\'s publication has no draft fields', !('pre' in pa) && !('dr' in pa) && !('ready' in pa) && await verifies(code, pa));
  await mv(A, B, g2, 'e2', 'e4', L);
  await B.click('#btn-resign'); await B.click('#dc-ok');
  check(L + ': game over: Rematch and Re-draft on both pages', await until(A, () => !document.getElementById('btn-redraft').hidden && !document.getElementById('btn-again').hidden, null, 4000) &&
    await B.isVisible('#btn-redraft'), await status(A));

  // --- Rematch: each player keeps their picks, on the side they play now ---
  await B.click('#btn-again');
  const g3 = startOf(code, 3, Object.assign({ pw: { w: 'AAABAB', b: 'BBAAAA' } }, OPT));
  check(L + ': Rematch: game 3 with Bo (now White) on Vault, Blink and Ada (Black) on Sidestep, Step', await onG(A, 3) && E.encode(await last(A)) === E.encode(g3) &&
    E.encode(await last(B)) === E.encode(g3) && (await bottomSide(A)) === 'b', (await last(A)).opt);
  check(L + ': no draft before it', await A.isHidden('#dlg-draft') && await B.isHidden('#dlg-draft') && (await stMsg(B)) === 'Your move', await status(B));
  await A.click('#btn-resign'); await A.click('#dc-ok');
  await until(B, () => !document.getElementById('btn-redraft').hidden, null, 4000);

  // --- Re-draft: a new draft; the presser's panel opens, the friend gets the button ---
  await A.click('#btn-redraft');
  const d4 = startOf(code, 4, OPT);
  check(L + ': Re-draft: the presser holds draft 4 (pre, its start, Ada White now) and picks', await A.isVisible('#dlg-draft') && E.encode(await last(A)) === E.encode(d4) &&
    (await pageSeat(A)).pre === true && (await bottomSide(A)) === 'w');
  check(L + ': the friend: "A new draft started — you play Black now", Choose your powers', await onG(B, 4) &&
    await until(B, () => /^A new draft started — you play Black now/.test(document.getElementById('st-sub').textContent), null, 3000) && await B.isVisible('#btn-draft') &&
    (await stMsg(B)) === 'Choose your powers', await status(B));
  await A.click('#dd-cancel'); // Ada thinks it over
  check(L + ': Cancel leaves Ada in the draft with the button', (await stMsg(A)) === 'Choose your powers' && await A.isVisible('#btn-draft'), await status(A));
  await B.click('#btn-draft');
  await choose(B, 'BAAAAA');
  check(L + ': Bo is ready: "Waiting for Ada to choose"', await until(B, () => document.getElementById('st-msg').textContent === 'Waiting for Ada to choose', null, 3000), await status(B));
  // a reload in the draft keeps it
  await B.reload(); await B.waitForSelector('#sq-e2');
  check(L + ': after a reload Bo still waits, ready', await until(B, () => document.getElementById('st-msg').textContent === 'Waiting for Ada to choose', null, 5000) &&
    (await pageSeat(B)).ready === true && (await pageSeat(B)).dr === 'BAAAAA', await status(B));

  // --- builds the guest refuses, signed with the host's own key (seen by the guest only) ---
  const hk = await seat((await pageSeat(A)).priv), bk = (await pageSeat(B)).key;
  const forge = async (st, extra) => signedPc(hk, Object.assign({ code, role: 'host', side: 'w', name: 'Ada', g: 5, s: 0, st: E.encode(st), opp: bk, clk: { w: 300000, b: 300000 } }, extra || {}));
  // a later game's start with another shuffle: two games of a code can share one, and game 5 built from it would then be right
  const other = (() => { for (let g = 5; ; g++) { const x = startOf(code, g, OPT); if (x.b !== d4.b) return x; } })();
  const bad = [
    ['Bo\'s picks changed', withPw(d4, { w: 'BBBBBB', b: 'ABAAAA' })],
    ['not the draft\'s start', E.apply(withPw(d4, { w: 'AAAAAA', b: 'BAAAAA' }), act(withPw(d4, { w: 'AAAAAA', b: 'BAAAAA' }), 'move', 'e2', 'e4'))],
    ['another shuffle', withPw(other, { w: 'AAAAAA', b: 'BAAAAA' })],
    ['a draft that isn\'t a start', E.apply(d4, act(d4, 'move', 'd2', 'd4')), { g: 4, pre: true }]
  ];
  for (const [what, st, extra] of bad) {
    await B.evaluate((p) => window.__mock.injectHere('forger', p), await forge(st, extra));
    await wait(500);
    check(L + ': a build with ' + what + ' is refused', (await pageSeat(B)).g === 4 && (await pageSeat(B)).pre === true && E.encode(await last(B)) === E.encode(d4), (await pageSeat(B)).g);
  }
  await B.evaluate(() => window.__mock.removeHere('forger'));
  await A.click('#btn-draft');
  await choose(A, 'AAAAAB');
  const g5 = withPw(d4, { w: 'AAAAAB', b: 'BAAAAA' });
  check(L + ': Ada ready: game 5 built and taken by both', await onG(B, 5) && E.encode(await last(B)) === E.encode(g5) && E.encode(await last(A)) === E.encode(g5), (await last(B)).opt);
  await mv(A, B, g5, 'd2', 'd4', L + ' g5');
  // a Re-draft and a Rematch started at once: the host's stands (here the host's draft over the guest's game)
  await B.click('#btn-resign'); await B.click('#dc-ok');
  await until(A, () => !document.getElementById('btn-redraft').hidden, null, 4000);
  await A.click('#btn-redraft');
  await A.click('#dd-cancel');
  const gk = await seat((await pageSeat(B)).priv), ak = (await pageSeat(A)).key;
  const g6 = startOf(code, 6, Object.assign({ pw: { w: 'BAAAAA', b: 'AAAAAB' } }, OPT));
  await A.evaluate(async (p) => window.__mock.injectHere('crossing', p), await signedPc(gk, { code, role: 'guest', side: 'w', name: 'Bo', g: 6, s: 0, st: E.encode(g6), opp: ak, clk: { w: 300000, b: 300000 } }));
  await wait(500);
  check(L + ': the host keeps its draft over a game 6 the guest started at the same time', (await pageSeat(A)).g === 6 && (await pageSeat(A)).pre === true &&
    E.encode(await last(A)) === E.encode(startOf(code, 6, OPT)), (await pageSeat(A)));
  check(L + ': …and the guest takes the host\'s draft', await until(B, () => JSON.parse(sessionStorage.getItem('powerchess.v1')).online.pre === true, null, 4000) && (await pageSeat(B)).g === 6);
  await A.evaluate(() => window.__mock.removeHere('crossing'));
  await noErrors(errs, [A, B], L);
  await closeAll();
}

/* the draft through saved games alone (no live room): the saved game holds one seat's picks at a time */
async function draftDoc() {
  const L = 'draft (saved games only)';
  const errs = [];
  const ctx = await context();
  const A = await page(ctx, 'A', errs, 'db=1'), B = await page(ctx, 'B', errs, 'db=1');
  const code = await create(A, 'Ada', { draft: true });
  await join(B, 'Bo', code);
  check(L + ': the guest joins into the draft', await until(B, () => !document.getElementById('dlg-draft').hidden, null, 8000), await status(B));
  await choose(B, 'ABABAB');
  await wait(400);
  await A.click('#btn-draft');
  await choose(A, 'BABABA');
  const g2 = withPw(startOf(code, 1, {}), { w: 'BABABA', b: 'ABABAB' });
  check(L + ': both picks meet in the saved game: game 2 built and taken', await onG(B, 2) && E.encode(await last(B)) === E.encode(g2) && E.encode(await last(A)) === E.encode(g2),
    [await status(A), await status(B)]);
  // a ready guest's last write of the draft may land after the host's game 2, which the host then writes again: the saved
  // game settles on game 2
  const settled = await until(A, (c) => { const d = window.__mock.dbPeek('games/' + c); return !!d && d.g === 2 && !('pre' in d) && !('dr' in d); }, code, 8000);
  const d = await A.evaluate((c) => window.__mock.dbPeek('games/' + c), code);
  check(L + ': the saved game settles on game 2, no draft fields', settled && d.st === E.encode(g2), d && { g: d.g, pre: d.pre });
  await mv(A, B, g2, 'e2', 'e4', L);
  await noErrors(errs, [A, B], L);
  await closeAll();
}

/* a scripted host: a build with other picks than it published is refused; its Re-draft that crossed the guest's Rematch
   stands even after the guest's first move */
async function draftCross() {
  const L = 'draft crossings';
  const errs = [];
  const ctx = await context();
  const B = await page(ctx, 'B', errs);
  const code = 'KXQM', h = await seat();
  const pub = (st, g, s, extra) => signedPc(h, Object.assign({ code, role: 'host', name: 'Hal', side: 'w', g, s, st: E.encode(st), opp: bk }, extra || {}));
  let bk = '';
  const d1 = startOf(code, 1, {});
  await openOnline(B); // the live room opens with the online pane
  await until(B, () => typeof window.__mock.inject === 'function', null, 4000);
  await B.evaluate((p) => window.__mock.inject('hal', p), await pub(d1, 1, 0, { pre: true, ready: true, dr: 'BAAAAA' }));
  await join(B, 'Bo', code);
  check(L + ': the guest is seated into Hal\'s draft and picks', await until(B, () => !document.getElementById('dlg-draft').hidden, null, 8000) && /Hal has chosen/.test(await txt(B, '#st-sub')),
    await status(B));
  await choose(B, 'AAAAAB');
  await until(B, () => window.__mock.mine().pc.ready === true, null, 3000);
  bk = (await pageSeat(B)).key;
  check(L + ': "Waiting for Hal to start the game"', (await stMsg(B)) === 'Waiting for Hal to start the game', await status(B));
  // a build with other picks for Hal than Hal published: refused
  await B.evaluate(async (p) => window.__mock.inject('hal', p), await pub(withPw(d1, { w: 'BBBBBB', b: 'AAAAAB' }), 2, 0));
  await wait(500);
  check(L + ': a build with other picks than the host published is refused', (await pageSeat(B)).g === 1 && (await pageSeat(B)).pre === true, await pageSeat(B));
  const g2 = withPw(d1, { w: 'BAAAAA', b: 'AAAAAB' });
  await B.evaluate(async (p) => window.__mock.inject('hal', p), await pub(g2, 2, 0));
  check(L + ': the right build is taken', await onG(B, 2) && E.encode(await last(B)) === E.encode(g2));
  const e4 = E.apply(g2, act(g2, 'move', 'e2', 'e4'));
  await B.evaluate(async (p) => window.__mock.inject('hal', p), await pub(e4, 2, 1));
  await waitBoard(B, e4.b);
  await B.click('#btn-resign'); await B.click('#dc-ok');
  await until(B, () => !document.getElementById('btn-again').hidden, null, 3000);
  // Bo presses Rematch (game 3: Bo White, picks kept) and moves; Hal's Re-draft for game 3 arrives: it stands
  await B.click('#btn-again');
  const g3 = startOf(code, 3, { pw: { w: 'AAAAAB', b: 'BAAAAA' } });
  check(L + ': Bo\'s Rematch: game 3, Bo White with his picks', await onG(B, 3) && E.encode(await last(B)) === E.encode(g3) && (await bottomSide(B)) === 'w');
  await mv(B, null, g3, 'e2', 'e4', L);
  await B.evaluate(async (p) => window.__mock.inject('hal', p), await pub(startOf(code, 3, {}), 3, 0, { pre: true, side: 'b' }));
  check(L + ': Hal\'s Re-draft that crossed it stands, after Bo\'s move too', await until(B, () => JSON.parse(sessionStorage.getItem('powerchess.v1')).online.pre === true, null, 4000) &&
    (await pageSeat(B)).g === 3 && (await pageSeat(B)).s === 0 && E.encode(await last(B)) === E.encode(startOf(code, 3, {})), await pageSeat(B));
  check(L + ': "A new draft started — you play White now"', (await txt(B, '#st-sub')).startsWith('A new draft started — you play White now') && (await stMsg(B)) === 'Choose your powers',
    await status(B));
  await noErrors(errs, [B], L);
  await closeAll();
}

/* ======================================================================
   4. A cheating friend (a security review of v:5): scripted seats that sign their updates and lie with them
   ====================================================================== */
/* host page A created with o; a scripted guest Gil seated in it. pub(st, s, clk, extra) signs Gil's game update. */
async function withGil(o, L, errs, q) {
  const ctx = await context();
  const A = await page(ctx, 'A', errs, q);
  const code = await create(A, 'Ada', o);
  const gil = await seat(), ak = (await pageSeat(A)).key;
  const pub = (st, s, clk, extra) => signedPc(gil, Object.assign({ code, role: 'guest', side: 'b', name: 'Gil', g: 1, s, st: E.encode(st), opp: ak }, clk ? { clk } : {}, extra || {}));
  const say = async (p) => A.evaluate((x) => window.__mock.inject('gil', x), p);
  await say({ pc: { v: PROTO, code, role: 'guest', name: 'Gil', key: gil.key, g: 0, s: 0 } });
  await say(await pub(await last(A), 0, o.clock ? { w: 180000, b: 180000 } : null));
  check(L + ': Gil is seated', await until(A, () => /Playing Gil \(online\)/.test(document.getElementById('st-sub').textContent), null, 4000), await status(A));
  return { ctx, A, code, gil, ak, pub, say };
}
/* the host leaves its game and takes its seat back with the code (Join, from this browser's ring) */
async function leaveAndBack(A, code) {
  await openOnline(A);
  await A.click('#on-leave');
  if (await A.isVisible('#dlg-confirm')) await A.click('#dc-ok');
  await join(A, 'Ada', code);
  await until(A, () => !!JSON.parse(sessionStorage.getItem('powerchess.v1')).online, null, 3000);
}
const C32 = { clock: { base: 180, inc: 2 } };
async function security() {
  const errs = [];
  // each part on its own: one that fails doesn't stop the others
  const part = async (L, fn) => { try { await fn(L); } catch (e) { check(L + ': ran to completion', false, String(e && e.stack || e).split('\n')[0]); } await closeAll(); };
  await part('action and claim at once', async (L) => {
    // 1. Gil idles on his own turn for all of Ada's time, then sends his move and a claim on her time together, with a
    //    clock that says he took no time over the move: a page that is open takes the move alone, and its clock starts then
    const { A, pub, say } = await withGil({ clock: '3+2' }, L, errs);
    let exp = await mv(A, null, await last(A), 'e2', 'e4', L);
    const a1 = (await mine(A)).clk;
    await say(await pub(exp, 1, a1));
    await A.clock.fastForward(190000);
    const e5 = E.apply(exp, act(exp, 'move', 'e7', 'e5'));
    await say(await pub(E.flag(e5, 'w'), 3, { w: 0, b: a1.b + 2000 }));
    check(L + ': the page takes Gil\'s move alone: "Your move", at s 2', await until(A, () => document.getElementById('st-msg').textContent === 'Your move', null, 4000) &&
      (await pageSeat(A)).s === 2 && E.encode(await last(A)) === E.encode(e5), await status(A));
    check(L + ': …and its own clock starts now, from 3:02', near((await clockOf(A, 'w')).secs, 182, 1.5) && (await clockOf(A, 'w')).run, await clockOf(A, 'w'));
    // Ada's move crosses the claim: play goes on
    exp = await mv(A, null, e5, 'g1', 'f3', L);
    check(L + ': Ada\'s next move stands (s 3)', (await pageSeat(A)).s === 3 && !(await last(A)).end, await status(A));
    await closeAll();
  });
  await part('first move and claim, reopened', async (L) => {
    // 1b. at the game's first action no clock runs: a guest page reopened from its save that finds White's first move and a
    //     claim on its time takes the move alone, however long it was closed
    const ctx = await context();
    const B = await page(ctx, 'B', errs);
    const code = 'KXQM', h = await seat();
    await openOnline(B);
    await until(B, () => typeof window.__mock.inject === 'function', null, 4000);
    const s1 = startOf(code, 1, C32);
    const hal = (st, s, clk) => signedPc(h, { code, role: 'host', name: 'Hal', side: 'w', g: 1, s, st: E.encode(st), clk, opp: bk });
    let bk = '';
    await B.evaluate((p) => window.__mock.inject('hal', p), await hal(s1, 0, { w: 180000, b: 180000 }));
    await join(B, 'Bo', code);
    check(L + ': Bo is seated', await until(B, () => document.getElementById('st-msg').textContent === 'Waiting for Hal', null, 6000), await status(B));
    bk = (await pageSeat(B)).key;
    await B.evaluate(() => window.__mock.remove('hal'));
    await B.goto('about:blank');
    await ctx.clock.fastForward(200000);
    await B.goto(PAGE + '?room=1&db=1');
    await B.waitForSelector('#sq-e2');
    await until(B, () => typeof window.__mock.inject === 'function', null, 4000);
    const nf3 = E.apply(s1, act(s1, 'move', 'g1', 'f3'));
    await B.evaluate((p) => window.__mock.inject('hal', p), await hal(E.flag(nf3, 'b'), 2, { w: 182000, b: 0 }));
    check(L + ': Bo takes Nf3 alone: "Your move", s 1, his clock full', await until(B, () => document.getElementById('st-msg').textContent === 'Your move', null, 6000) &&
      (await pageSeat(B)).s === 1 && near((await clockOf(B, 'b')).secs, 180, 1.5), [await status(B), await clockOf(B, 'b')]);
    await closeAll();
  });
  await part('a copied key', async (L) => {
    // 2. anyone can publish Gil's public key as an unseated guest: that doesn't make Gil here, or rename him
    const { A, code, gil, pub, say } = await withGil({ clock: '3+2' }, L, errs);
    const exp = await mv(A, null, await last(A), 'e2', 'e4', L);
    await say(await pub(exp, 1, (await mine(A)).clk));
    await A.evaluate(() => window.__mock.remove('gil'));
    await A.clock.fastForward(190000);
    check(L + ': Gil left and is out of time: Claim the win', await until(A, () => !document.getElementById('btn-claim').hidden, null, 3000), await status(A));
    await A.evaluate((p) => window.__mock.inject('mallory', p), { pc: { v: PROTO, code, role: 'guest', key: gil.key, g: 0, s: 0, name: 'Mallory' } });
    await wait(600);
    check(L + ': an unsigned presence with Gil\'s key changes nothing: still Claim the win, still "Gil"', await A.isVisible('#btn-claim') &&
      (await status(A)).startsWith('Gil\'s time ran out') && (await txt(A, '#panel-top .pn')) === 'Gil', [await status(A), await txt(A, '#panel-top .pn')]);
    await closeAll();
  });
  await part('a move that crosses a claim', async (L) => {
    // 3. Gil's move crosses Ada's claim and gives Gil a day on his clock: he gets what he had plus the increment
    const { A, pub, say } = await withGil({ clock: '3+2' }, L, errs);
    const exp = await mv(A, null, await last(A), 'e2', 'e4', L);
    const a1 = (await mine(A)).clk;
    await say(await pub(exp, 1, a1));
    await A.evaluate(() => window.__mock.remove('gil'));
    await A.clock.fastForward(190000);
    await until(A, () => !document.getElementById('btn-claim').hidden, null, 3000);
    await A.click('#btn-claim');
    await until(A, () => document.getElementById('st-msg').textContent === 'Gil ran out of time — you win', null, 3000);
    const e5 = E.apply(exp, act(exp, 'move', 'e7', 'e5'));
    await say(await pub(e5, 2, { w: a1.w, b: 86400000 }));
    check(L + ': the move stands, Gil\'s clock held to 3:02', await until(A, () => document.getElementById('st-msg').textContent === 'Your move', null, 4000) &&
      (await clockOf(A, 'b')).t === '3:02', await clockOf(A, 'b'));
    await closeAll();
  });
  await part('a host coming back', async (L) => {
    // 4. a host that never saw a guest comes back: it times its own side itself, not from the guest's clock
    const ctx = await context();
    const A = await page(ctx, 'A', errs, 'room=1'); // the live room only: its own saved game would seat it first
    const code = await create(A, 'Ada', { clock: '3+2' });
    const ak = (await pageSeat(A)).key, gil = await seat();
    await leaveAndBack(A, code);
    const s1 = startOf(code, 1, C32), e4 = E.apply(s1, act(s1, 'move', 'e2', 'e4')), e5 = E.apply(e4, act(e4, 'move', 'e7', 'e5'));
    const pub = (st, s, clk, o) => signedPc(gil, Object.assign({ code, role: 'guest', side: 'b', name: 'Gil', g: 1, s, st: E.encode(st), opp: ak, clk }, o || {}));
    // a game with other options than the ring kept: refused
    const sur = startOf(code, 1, { surge: true, clock: { base: 180, inc: 2 } });
    await A.evaluate((p) => window.__mock.inject('gil', p), await pub(sur, 0, { w: 180000, b: 180000 }));
    await wait(700);
    check(L + ': a game with other options than the ring kept is refused', !(await pageSeat(A)).side, await pageSeat(A));
    await A.evaluate(async (p) => window.__mock.inject('gil', p), await pub(e5, 2, { w: 0, b: 182000 }));
    check(L + ': Ada takes Gil\'s game (her e4, his e5): "Your move"', await until(A, () => document.getElementById('st-msg').textContent === 'Your move', null, 5000), await status(A));
    check(L + ': her clock is hers: from 3:02 (the start plus her first move\'s increment), running', near((await clockOf(A, 'w')).secs, 182, 1.5) && (await clockOf(A, 'w')).run, await clockOf(A, 'w'));
    await closeAll();
  });
  await part('a seat taken back', async (L) => {
    // 4b. a seat taken back through the ring, its friend locked: the friend's game must have the code's options
    const { A, code, pub, say } = await withGil({ clock: '3+2' }, L, errs, 'room=1');
    // the ring has locked Gil; he leaves the room, so his game 1 isn't there to take when Ada comes back
    check(L + ': the ring locks Gil', await until(A, (c) => { try { return !!JSON.parse(localStorage.getItem('powerchess.seats'))[c].opp; } catch (e) { return false; } }, code, 4000));
    await A.evaluate(() => window.__mock.remove('gil'));
    await leaveAndBack(A, code);
    await say(await pub(startOf(code, 2, { surge: true, clock: { base: 180, inc: 2 } }), 0, { w: 180000, b: 180000 }, { g: 2, side: 'w' }));
    await wait(700);
    check(L + ': a game with other options is refused', !(await pageSeat(A)).side, await pageSeat(A));
    const g2 = startOf(code, 2, C32);
    await say(await pub(g2, 0, { w: 180000, b: 180000 }, { g: 2, side: 'w' }));
    check(L + ': the code\'s next game is taken', await until(A, () => JSON.parse(sessionStorage.getItem('powerchess.v1')).online.g === 2, null, 4000) &&
      E.encode(await last(A)) === E.encode(g2));
    await closeAll();
  });
  await part('the clock of a seat taken back', async (L) => {
    // 4c. Ada thinks for a minute, leaves and comes back with the code to the same position: her clock has run all the while
    const { A, code, pub, say } = await withGil({ clock: '3+2' }, L, errs);
    const exp = await mv(A, null, await last(A), 'e2', 'e4', L), e5 = E.apply(exp, act(exp, 'move', 'e7', 'e5'));
    await say(await pub(e5, 2, { w: 182000, b: 182000 }));
    check(L + ': her move, from 3:02', await until(A, () => document.getElementById('st-msg').textContent === 'Your move', null, 4000) &&
      near((await clockOf(A, 'w')).secs, 182, 1.5), await clockOf(A, 'w'));
    await A.clock.fastForward(60000);
    await leaveAndBack(A, code);
    check(L + ': back on her move, the minute still spent', await until(A, () => document.getElementById('st-msg').textContent === 'Your move', null, 5000) &&
      near((await clockOf(A, 'w')).secs, 121, 4) && (await clockOf(A, 'w')).run, [await status(A), await clockOf(A, 'w')]);
    // away for longer than she had left: her time has run out when she comes back, as after a reload
    await openOnline(A);
    await A.click('#on-leave');
    if (await A.isVisible('#dlg-confirm')) await A.click('#dc-ok');
    await A.clock.fastForward(130000);
    await join(A, 'Ada', code);
    check(L + ': back after her time ran out: Gil wins', await until(A, () => document.getElementById('st-msg').textContent === 'You ran out of time — Gil wins', null, 6000), await status(A));
    await closeAll();
  });
  await part('drafts only in drafted codes', async (L) => {
    // 6. a code made without the draft has no drafts; a drafted code starts with its draft
    const { A, code, pub, say } = await withGil({}, L, errs);
    await say(await pub(startOf(code, 2, {}), 0, null, { g: 2, side: 'w', pre: true }));
    await wait(700);
    check(L + ': a draft from the friend in a code without the draft is refused', (await pageSeat(A)).g === 1 && !(await pageSeat(A)).pre, await pageSeat(A));
    await closeAll();
    const ctx = await context();
    const H = await page(ctx, 'A', errs, 'room=1');
    const dcode = await create(H, 'Ada', { draft: true });
    const hk = (await pageSeat(H)).key, gil = await seat();
    await leaveAndBack(H, dcode);
    const gp = (st, o) => signedPc(gil, Object.assign({ code: dcode, role: 'guest', side: 'b', name: 'Gil', g: 1, s: 0, st: E.encode(st), opp: hk }, o || {}));
    await H.evaluate(async (p) => window.__mock.inject('gil', p), await gp(startOf(dcode, 1, {})));
    await wait(700);
    check(L + ': a host coming back to its drafted code refuses a game 1 that isn\'t the draft', !(await pageSeat(H)).side, await pageSeat(H));
    await H.evaluate(async (p) => window.__mock.inject('gil', p), await gp(startOf(dcode, 1, {}), { pre: true }));
    check(L + ': …and takes the draft', await until(H, () => JSON.parse(sessionStorage.getItem('powerchess.v1')).online.pre === true, null, 4000));
    await closeAll();
  });
  await part('clocks', async (L) => {
    // 7. only the page's preset clocks come from another page
    const ctx = await context();
    const B = await page(ctx, 'B', errs);
    await openOnline(B);
    await until(B, () => typeof window.__mock.inject === 'function', null, 4000);
    const h = await seat(), long = E.newGame({ clock: { base: 36000, inc: 600 }, seed: 'KXQM/1' });
    await B.evaluate(async (p) => window.__mock.inject('hal', p), await signedPc(h, { code: 'KXQM', role: 'host', name: 'Hal', side: 'w', g: 1, s: 0, st: E.encode(long), clk: { w: 36e6, b: 36e6 } }));
    await join(B, 'Bo', 'KXQM');
    await wait(1500);
    check(L + ': a ten-hour clock (not a preset) is refused', !(await pageSeat(B)).side, await pageSeat(B));
    await closeAll();
  });
  await part('a long partition', async (L) => {
    // 8. Ada claims while she can't see Gil, who meanwhile moved and claimed (or resigned): her claim gives way to his move,
    //    then his next update is judged from there
    for (const second of ['claim', 'resign']) {
      const { A, pub, say } = await withGil({ clock: '3+2' }, L + ' (' + second + ')', errs);
      const exp = await mv(A, null, await last(A), 'e2', 'e4', L);
      const a1 = (await mine(A)).clk;
      await say(await pub(exp, 1, a1));
      await A.evaluate(() => window.__mock.remove('gil'));
      await A.clock.fastForward(190000);
      await until(A, () => !document.getElementById('btn-claim').hidden, null, 3000);
      await A.click('#btn-claim');
      await until(A, () => document.getElementById('st-msg').textContent === 'Gil ran out of time — you win', null, 3000);
      const e5 = E.apply(exp, act(exp, 'move', 'e7', 'e5'));
      await say(await pub(second === 'claim' ? E.flag(e5, 'w') : E.resign(e5, 'b'), 3, { w: 0, b: a1.b + 2000 }));
      if (second === 'claim') {
        check(L + ': her claim gives way to his move, and his claim isn\'t due: "Your move"', await until(A, () => document.getElementById('st-msg').textContent === 'Your move', null, 4000) &&
          (await pageSeat(A)).s === 2 && E.encode(await last(A)) === E.encode(e5), await status(A));
        check(L + ': the note says so', (await txt(A, '#st-sub')).startsWith('Your claim of the win wasn\'t played — it crossed with Gil\'s move'), await txt(A, '#st-sub'));
      } else {
        check(L + ': her claim gives way to his move, then his resignation stands', await until(A, () => document.getElementById('st-msg').textContent === 'Gil resigned — you win', null, 4000) &&
          (await pageSeat(A)).s === 3, await status(A));
      }
      await closeAll();
    }
  });
  await noErrors(errs, [], 'security');
}
/* 5. a Re-draft and Ready on the guest's page cross the host's Rematch; and a same-g saved game the page refuses is written
   over once, not for good */
async function redraftCross() {
  const L = 'Re-draft crossing Rematch';
  const errs = [];
  const ctx = await context();
  const B = await page(ctx, 'B', errs);
  const code = 'KXQM', h = await seat();
  let bk = '';
  const pub = (st, g, s, extra) => signedPc(h, Object.assign({ code, role: 'host', name: 'Hal', side: 'w', g, s, st: E.encode(st), opp: bk }, extra || {}));
  const say = async (p) => B.evaluate((x) => window.__mock.inject('hal', x), p);
  await openOnline(B);
  await until(B, () => typeof window.__mock.inject === 'function', null, 4000);
  const d1 = startOf(code, 1, {});
  await say(await pub(d1, 1, 0, { pre: true, ready: true, dr: 'BAAAAA' }));
  await join(B, 'Bo', code);
  await choose(B, 'AAAAAB');
  await until(B, () => window.__mock.mine().pc.ready === true, null, 3000);
  bk = (await pageSeat(B)).key;
  const g2 = withPw(d1, { w: 'BAAAAA', b: 'AAAAAB' });
  await say(await pub(g2, 2, 0));
  check(L + ': game 2 built', await onG(B, 2));
  await B.click('#btn-resign'); await B.click('#dc-ok');
  await until(B, () => !document.getElementById('btn-redraft').hidden, null, 3000);
  await B.click('#btn-redraft');
  await choose(B, 'BBBBBB'); // new picks, Ready
  await until(B, () => window.__mock.mine().pc.ready === true, null, 3000);
  // Hal's Rematch (game 3 with the picks they played game 2 with, sides swapped) arrives late: the host's stands
  const g3 = startOf(code, 3, { pw: { w: 'AAAAAB', b: 'BAAAAA' } });
  await say(await pub(g3, 3, 0, { side: 'b' }));
  check(L + ': the guest takes the host\'s Rematch over its own Re-draft', await until(B, () => !JSON.parse(sessionStorage.getItem('powerchess.v1')).online.pre, null, 4000) &&
    E.encode(await last(B)) === E.encode(g3) && (await bottomSide(B)) === 'w', await pageSeat(B));
  // a same-g saved game of Hal's that the page refuses (another shuffle of game 3): written over once, not each time it is back
  const other3 = (() => { for (let i = 0; ; i++) { const x = E.newGame({ seed: 'z' + i, shuffle: true }); if (x.b !== g3.b) return x; } })();
  const doc = await signedDoc(h, { code, g: 3, s: 0, st: E.encode(other3), by: 'host', opp: bk, host: { name: 'Hal', side: 'b', key: h.key }, guest: { name: 'Bo', key: bk }, t: Date.now() });
  const writes = () => B.evaluate((c) => window.__mock.writes.filter((w) => w.path === 'games/' + c && w.op === 'set').length, code);
  await wait(500);
  let n0 = await writes();
  await B.evaluate(([c, d]) => window.__mock.dbPut('games/' + c, d), [code, doc]);
  await wait(600);
  const n1 = await writes();
  await B.evaluate(([c, d]) => window.__mock.dbPut('games/' + c, d), [code, doc]);
  await wait(600);
  const n2 = await writes();
  check(L + ': the refused same-g saved game is written over once, and not again when it comes back', n1 === n0 + 1 && n2 === n1, [n0, n1, n2]);
  await noErrors(errs, [B], L);
  await closeAll();
}

/* ======================================================================
   King of the hill between two pages: the switch in the Create box, the guest taking the option, a king reaching the hill
   ending the game on both pages, Rematch keeping it, and a new game without it refused
   ====================================================================== */
async function hill() {
  const L = 'hill';
  const errs = [];
  const ctx = await context();
  const A = await page(ctx, 'A', errs), B = await page(ctx, 'B', errs);
  await openOnline(A);
  check(L + ': the King of the hill switch is in the Create a game box', await A.isVisible('#opt-hill') &&
    await A.evaluate(() => document.getElementById('on-create').parentNode.contains(document.getElementById('opt-hill'))));
  await A.keyboard.press('Escape');
  const code = await create(A, 'Ada', { hill: true });
  const s1 = startOf(code, 1, { hill: true });
  const pa = await mine(A);
  check(L + ': the host publishes game 1 with the hill, signed', pa.st === E.encode(s1) && s1.opt.hill === true && await verifies(code, pa), pa.st && pa.st.slice(-90));
  check(L + ': header "Online · ' + code + ' · Hill"', (await modeLabel(A)) === 'Online · ' + code + ' · Hill', await modeLabel(A));
  await join(B, 'Bo', code);
  check(L + ': guest seated', await seated(B, 'Ada'), await status(B));
  check(L + ': the guest holds the host\'s game with the hill, its header and frame show it', E.encode(await last(B)) === E.encode(s1) &&
    (await modeLabel(B)) === 'Online · ' + code + ' · Hill' && await B.evaluate(() => !document.getElementById('hill').hidden), await modeLabel(B));
  // 1. e3 e6 2. Ke2 Ke7 3. Kd3 Kd6 4. Kd4
  let exp = s1;
  for (const [P, Q, from, to] of [[A, B, 'e2', 'e3'], [B, A, 'e7', 'e6'], [A, B, 'e1', 'e2'], [B, A, 'e8', 'e7'], [A, B, 'e2', 'd3'], [B, A, 'e7', 'd6'],
    [A, B, 'd3', 'd4']]) exp = await mv(P, Q, exp, from, to, L);
  check(L + ': Ada\'s king reaches d4: "King of the hill — you win" / "— Ada wins"', E.status(exp).reason === 'hill' &&
    await until(A, () => document.getElementById('st-msg').textContent === 'King of the hill — you win', null, 4000) &&
    await until(B, () => document.getElementById('st-msg').textContent === 'King of the hill — Ada wins', null, 4000), [await status(A), await status(B)]);
  check(L + ': both pages hold that state', E.encode(await last(A)) === E.encode(exp) && E.encode(await last(B)) === E.encode(exp));
  // Rematch: game 2, sides swapped, still King of the hill
  await B.click('#btn-again');
  const s2 = startOf(code, 2, { hill: true });
  check(L + ': Rematch: game 2 with the hill on both pages', await onG(A, 2) && await onG(B, 2) && E.encode(await last(A)) === E.encode(s2) &&
    E.encode(await last(B)) === E.encode(s2) && (await bottomSide(A)) === 'b', (await last(A)).opt);
  // a new game without the hill, signed with the friend's own key, is refused; the one both pages would start is taken
  // (after a move: an unshuffled game's start is the same state in every game, so before one game 3 would look like game 2)
  await mv(B, A, s2, 'e2', 'e4', L + ' g2');
  const bk = await seat((await pageSeat(B)).priv), ak = (await pageSeat(A)).key;
  const g3 = async (st) => signedPc(bk, { code, role: 'guest', side: 'b', name: 'Bo', g: 3, s: 0, st: E.encode(st), opp: ak });
  await A.evaluate((p) => window.__mock.injectHere('forger', p), await g3(startOf(code, 3, {})));
  await wait(500);
  check(L + ': a new game without the hill is refused', (await pageSeat(A)).g === 2 && (await pageSeat(A)).s === 1, (await pageSeat(A)).g);
  await A.evaluate((p) => window.__mock.injectHere('forger', p), await g3(startOf(code, 3, { hill: true })));
  check(L + ': game 3 with the hill is taken', await onG(A, 3) && E.encode(await last(A)) === E.encode(startOf(code, 3, { hill: true })), (await pageSeat(A)).g);
  await A.evaluate(() => window.__mock.removeHere('forger'));
  await noErrors(errs, [A, B], L);
  await closeAll();
}

/* ======================================================================
   Three-check between two pages: the switch in the Create box, the guest taking the option, the checks counted and shown
   on both pages, a third check ending the game on both, Rematch keeping it, and a new game without it refused
   ====================================================================== */
async function check3() {
  const L = 'check3';
  const errs = [];
  const ctx = await context();
  const A = await page(ctx, 'A', errs), B = await page(ctx, 'B', errs);
  await openOnline(A);
  check(L + ': the Three-check switch is in the Create a game box', await A.isVisible('#opt-check3') &&
    await A.evaluate(() => document.getElementById('on-create').parentNode.contains(document.getElementById('opt-check3'))));
  await A.keyboard.press('Escape');
  const code = await create(A, 'Ada', { check3: true });
  const s1 = startOf(code, 1, { check3: true });
  const pa = await mine(A);
  check(L + ': the host publishes game 1 with Three-check, signed', pa.st === E.encode(s1) && s1.opt.check3 === true && await verifies(code, pa), pa.st && pa.st.slice(-90));
  check(L + ': header "Online · ' + code + ' · 3-check"', (await modeLabel(A)) === 'Online · ' + code + ' · 3-check', await modeLabel(A));
  await join(B, 'Bo', code);
  check(L + ': guest seated', await seated(B, 'Ada'), await status(B));
  check(L + ': the guest holds the host\'s game with Three-check, its header and both panels\' marks show it', E.encode(await last(B)) === E.encode(s1) &&
    (await modeLabel(B)) === 'Online · ' + code + ' · 3-check' && (await B.$$eval('.caps .chk', (e) => e.length)) === 2, await modeLabel(B));
  const given = (P) => P.evaluate(() => document.querySelector('.panel[data-side=w] .chk').getAttribute('aria-label'));
  // 1. e4 e5 2. Qh5 Nc6 3. Qxf7+
  let exp = s1;
  for (const [P, Q, from, to] of [[A, B, 'e2', 'e4'], [B, A, 'e7', 'e5'], [A, B, 'd1', 'h5'], [B, A, 'b8', 'c6'], [A, B, 'h5', 'f7']]) exp = await mv(P, Q, exp, from, to, L);
  check(L + ': Qxf7+ is Ada\'s first check: Bo reads "First check — your move", both pages count it', exp.chk.w === 1 &&
    await until(B, () => /^First check — your move/.test(document.getElementById('st-msg').textContent), null, 4000) &&
    (await given(A)) === 'White has given 1 of 3 checks' && (await given(B)) === 'White has given 1 of 3 checks', [await status(B), await given(A), await given(B)]);
  // 3... Kxf7 4. Bc4+ d5 5. Bxd5+
  for (const [P, Q, from, to] of [[B, A, 'e8', 'f7'], [A, B, 'f1', 'c4'], [B, A, 'd7', 'd5'], [A, B, 'c4', 'd5']]) exp = await mv(P, Q, exp, from, to, L);
  check(L + ': Bxd5+, Ada\'s third check: "Third check — you win" / "— Ada wins"', E.status(exp).reason === 'checks' &&
    await until(A, () => document.getElementById('st-msg').textContent === 'Third check — you win', null, 4000) &&
    await until(B, () => document.getElementById('st-msg').textContent === 'Third check — Ada wins', null, 4000), [await status(A), await status(B)]);
  check(L + ': both pages hold that state, three checks given', E.encode(await last(A)) === E.encode(exp) && E.encode(await last(B)) === E.encode(exp) &&
    (await given(B)) === 'White has given 3 of 3 checks');
  // Rematch: game 2, sides swapped, still Three-check
  await B.click('#btn-again');
  const s2 = startOf(code, 2, { check3: true });
  check(L + ': Rematch: game 2 with Three-check on both pages, no checks given', await onG(A, 2) && await onG(B, 2) && E.encode(await last(A)) === E.encode(s2) &&
    E.encode(await last(B)) === E.encode(s2) && (await bottomSide(A)) === 'b' && (await given(A)) === 'White has given 0 of 3 checks', (await last(A)).opt);
  // a new game without Three-check, signed with the friend's own key, is refused; the one both pages would start is taken
  // (after a move: an unshuffled game's start is the same state in every game, so before one game 3 would look like game 2)
  await mv(B, A, s2, 'e2', 'e4', L + ' g2');
  const bk = await seat((await pageSeat(B)).priv), ak = (await pageSeat(A)).key;
  const g3 = async (st) => signedPc(bk, { code, role: 'guest', side: 'b', name: 'Bo', g: 3, s: 0, st: E.encode(st), opp: ak });
  await A.evaluate((p) => window.__mock.injectHere('forger', p), await g3(startOf(code, 3, {})));
  await wait(500);
  check(L + ': a new game without Three-check is refused', (await pageSeat(A)).g === 2 && (await pageSeat(A)).s === 1, (await pageSeat(A)).g);
  await A.evaluate((p) => window.__mock.injectHere('forger', p), await g3(startOf(code, 3, { check3: true })));
  check(L + ': game 3 with Three-check is taken', await onG(A, 3) && E.encode(await last(A)) === E.encode(startOf(code, 3, { check3: true })), (await pageSeat(A)).g);
  await A.evaluate(() => window.__mock.removeHere('forger'));
  await noErrors(errs, [A, B], L);
  await closeAll();
}

/* ======================================================================
   Atomic between two pages: the switch in the Create box, the guest taking the option, a blast that takes the other king
   ending the game on both pages (with the same board and captures), Rematch keeping it, and a new game without it refused
   ====================================================================== */
async function atomic() {
  const L = 'atomic';
  const errs = [];
  const ctx = await context();
  const A = await page(ctx, 'A', errs), B = await page(ctx, 'B', errs);
  await openOnline(A);
  check(L + ': the Atomic switch is in the Create a game box', await A.isVisible('#opt-atomic') &&
    await A.evaluate(() => document.getElementById('on-create').parentNode.contains(document.getElementById('opt-atomic'))));
  await A.keyboard.press('Escape');
  const code = await create(A, 'Ada', { atomic: true });
  const s1 = startOf(code, 1, { atomic: true });
  const pa = await mine(A);
  check(L + ': the host publishes game 1 with Atomic, signed', pa.st === E.encode(s1) && s1.opt.atomic === true && await verifies(code, pa), pa.st && pa.st.slice(-90));
  check(L + ': header "Online · ' + code + ' · Atomic"', (await modeLabel(A)) === 'Online · ' + code + ' · Atomic', await modeLabel(A));
  await join(B, 'Bo', code);
  check(L + ': guest seated', await seated(B, 'Ada'), await status(B));
  check(L + ': the guest holds the host\'s game with Atomic, and its header shows it', E.encode(await last(B)) === E.encode(s1) &&
    (await modeLabel(B)) === 'Online · ' + code + ' · Atomic', await modeLabel(B));
  // 1. Nf3 a6 2. Ng5 a5 3. Nxf7: the blast on f7 takes the black king
  let exp = s1;
  for (const [P, Q, from, to] of [[A, B, 'g1', 'f3'], [B, A, 'a7', 'a6'], [A, B, 'f3', 'g5'], [B, A, 'a6', 'a5'], [A, B, 'g5', 'f7']]) exp = await mv(P, Q, exp, from, to, L);
  check(L + ': Nxf7 blows up the black king: "King blown up — you win" / "— Ada wins"', E.status(exp).reason === 'explosion' && !exp.b.includes('k') &&
    await until(A, () => document.getElementById('st-msg').textContent === 'King blown up — you win', null, 4000) &&
    await until(B, () => document.getElementById('st-msg').textContent === 'King blown up — Ada wins', null, 4000), [await status(A), await status(B)]);
  check(L + ': both pages hold that state, the blast\'s captures too', E.encode(await last(A)) === E.encode(exp) && E.encode(await last(B)) === E.encode(exp) &&
    exp.caps.w === 'pbn' && exp.caps.b === 'N', exp.caps);
  // Rematch: game 2, sides swapped, still Atomic
  await B.click('#btn-again');
  const s2 = startOf(code, 2, { atomic: true });
  check(L + ': Rematch: game 2 with Atomic on both pages', await onG(A, 2) && await onG(B, 2) && E.encode(await last(A)) === E.encode(s2) &&
    E.encode(await last(B)) === E.encode(s2) && (await bottomSide(A)) === 'b', (await last(A)).opt);
  // a new game without Atomic, signed with the friend's own key, is refused; the one both pages would start is taken
  // (after a move: an unshuffled game's start is the same state in every game, so before one game 3 would look like game 2)
  await mv(B, A, s2, 'e2', 'e4', L + ' g2');
  const bk = await seat((await pageSeat(B)).priv), ak = (await pageSeat(A)).key;
  const g3 = async (st) => signedPc(bk, { code, role: 'guest', side: 'b', name: 'Bo', g: 3, s: 0, st: E.encode(st), opp: ak });
  await A.evaluate((p) => window.__mock.injectHere('forger', p), await g3(startOf(code, 3, {})));
  await wait(500);
  check(L + ': a new game without Atomic is refused', (await pageSeat(A)).g === 2 && (await pageSeat(A)).s === 1, (await pageSeat(A)).g);
  await A.evaluate((p) => window.__mock.injectHere('forger', p), await g3(startOf(code, 3, { atomic: true })));
  check(L + ': game 3 with Atomic is taken', await onG(A, 3) && E.encode(await last(A)) === E.encode(startOf(code, 3, { atomic: true })), (await pageSeat(A)).g);
  await A.evaluate(() => window.__mock.removeHere('forger'));
  await noErrors(errs, [A, B], L);
  await closeAll();
}

/* ---------------- main ---------------- */
(async () => {
  const t0 = Date.now();
  browser = await chromium.launch();
  const all = [['waiting', 'Reloading while waiting for a guest', waitingHost], ['clocks', 'Options and clocks between two pages', clocks],
    ['claim', 'Claims and crossings with a scripted friend', claim],
    ['draft', 'The power draft online', draft], ['draftdoc', 'The power draft through saved games only', draftDoc],
    ['draftcross', 'Draft crossings with a scripted host', draftCross], ['security', 'A cheating friend', security],
    ['redraftcross', 'Re-draft crossing a Rematch', redraftCross], ['hill', 'King of the hill online', hill], ['check3', 'Three-check online', check3],
    ['atomic', 'Atomic online', atomic]];
  for (const [id, name, fn] of all) {
    if (ONLY.length && !ONLY.includes(id)) continue;
    scen = name;
    console.log('\n== ' + name);
    try { await fn(); } catch (e) { check('case ran to completion', false, String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')); await closeAll(); }
  }
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log('\n' + (results.length - failed.length) + ' passed, ' + failed.length + ' failed (' + ((Date.now() - t0) / 1000).toFixed(1) + 's)');
  if (failed.length) { console.log('Failures:'); for (const f of failed) console.log('  [' + f.scen + '] ' + f.name); }
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
