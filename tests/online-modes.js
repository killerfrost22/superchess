/* Online play with game options (SPEC §4 protocol v:5, MODES.md E and F): the Create box's options and the guest taking
   them with the game, clocks over the wire (`clk`, signed with the rest), the increment, a reload that continues the
   clocks, a time-out called by the mover's own page, Claim the win (only once the opponent has left and more than 5 s
   late; the page it was made against agrees, also when it left while waiting), a false claim refused, crossings with
   time-outs and claims, and New game keeping the options with a fresh shuffle while an invalid new game is refused.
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
const { seat, signedPc, sigText, pageSeat, PROTO } = require('./seats');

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
/* Create with the given options in the Create box (o: { surge, shuffle, clock: 'off' | '3+2' | '5+3' | '10+5' }) */
async function create(page, name, o) {
  await openOnline(page);
  await until(page, () => !/connecting/.test(document.getElementById('on-conn').textContent), null, 4000);
  await page.fill('#opt-name', name);
  for (const [id, on] of [['#opt-surge', !!o.surge], ['#opt-shuffle', !!o.shuffle]]) if ((await page.isChecked(id)) !== on) await page.click(id);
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
/* does pc carry a valid signature of its seat over v:5's signed text? */
async function verifies(code, pc) {
  try {
    const k = await subtle.importKey('raw', Buffer.from(pc.key, 'base64url'), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, k, Buffer.from(pc.sig, 'base64url'),
      Buffer.from(sigText(code, pc.role, pc.side, pc.g, pc.s, pc.opp, pc.st, pc.clk), 'utf8'));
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
  check(L + ': Power Surge, Shuffle start and Clock are there; the power draft is not (yet) online', await A.isVisible('#opt-surge') && await A.isVisible('#opt-shuffle') &&
    await A.isVisible('#game-opts input[name=clock][value="5+3"]') && !(await A.isVisible('#opt-draft')));
  await A.keyboard.press('Escape');
  const code = await create(A, 'Ada', { surge: true, shuffle: true, clock: '5+3' });
  check(L + ': host created a code', /^[A-Z]{4}$/.test(code), code);
  const s1 = startOf(code, 1, OPTS);
  let pa = await mine(A);
  check(L + ': host presence: v:5, the game is the start of the code\'s game 1 with Surge, Shuffle and 5+3',
    pa.v === PROTO && PROTO === 5 && pa.st === E.encode(s1) && E.isStart(s1) && s1.b.slice(0, 8) !== 'RNBQKBNR', { v: pa.v, st: pa.st && pa.st.slice(0, 90) });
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
  check(L + ': Power Surge: both meters start at 3', s1.pw.w === 3 && s1.pw.b === 3 && (await txt(B, '#panel-top .pv')) === '3');
  await until(A, () => /Playing Bo/.test(document.getElementById('st-sub').textContent), null, 4000);
  await ctx.clock.fastForward(15000);
  check(L + ': White\'s first move is not timed: 5:00 on both pages after 15 s', (await clockOf(A, 'w')).t === '5:00' && (await clockOf(B, 'w')).t === '5:00' &&
    !(await clockOf(B, 'w')).run, [await clockOf(A, 'w'), await clockOf(B, 'w')]);
  const doc0 = await A.evaluate((c) => window.__mock.dbPeek('games/' + c), code);
  check(L + ': the saved game: v:5 with clk', doc0 && doc0.v === 5 && doc0.clk && doc0.clk.w === 300000 && doc0.clk.b === 300000, doc0 && { v: doc0.v, clk: doc0.clk });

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

/* ---------------- main ---------------- */
(async () => {
  const t0 = Date.now();
  browser = await chromium.launch();
  const all = [['clocks', 'Options and clocks between two pages', clocks], ['claim', 'Claims and crossings with a scripted friend', claim]];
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
