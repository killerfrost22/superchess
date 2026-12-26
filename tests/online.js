/* Online play (SPEC §4) + state persistence (SPEC §3: localStorage, hot reload) review test.
   Runs the built index.html from file:// in Chromium with a mock window.claude room backed by BroadcastChannel.
   Usage: node tests/online.js        (exit code 0 = all checks passed, 1 = failures)
   Set ONLY=1,3 to run selected scenarios. SHOTS=1 writes screenshots to tests/shots/. */
'use strict';
const { chromium } = require('playwright');
const { SEEN_INTRO } = require('./browser');
const path = require('path');
const { pathToFileURL } = require('url');
const fs = require('fs');
const PowerChess = require('../engine.js');
const E = PowerChess();
const { seat, signedPc, PROTO } = require('./seats');

const URL = pathToFileURL(path.resolve(process.env.PAGE || path.resolve(__dirname, '../index.html'))).href; // PAGE=/abs/other.html to test a patched build
const KEY = 'powerchess.v1';
const ONLY = (process.env.ONLY || '').split(',').filter(Boolean).map(Number);
const SHOTS = !!process.env.SHOTS;
const SHOTDIR = path.resolve(__dirname, 'shots');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- tiny harness ---------------- */
const results = [];
let scen = '';
function check(name, ok, detail) {
  results.push({ scen, name, ok: !!ok, detail });
  console.log((ok ? '  PASS ' : '  FAIL ') + name + (!ok && detail !== undefined ? '  -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''));
  return !!ok;
}

/* ---------------- mock room (SPEC §4 contract) ---------------- */
const MOCK_ROOM = `(() => {
  const ME = 'peer-' + Math.random().toString(36).slice(2, 10);
  const ch = new BroadcastChannel('mockroom');
  const others = new Map();
  let mine = {}; let myAt = Date.now();
  const peerCbs = []; const connCbs = [];
  let conn = true;
  const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
  const entry = (id, presence, at, isMe) => ({ peer: id, by: null, isMe: !!isMe, sameTab: !!isMe, kind: 'viewer', guest: false, presence: clone(presence), updatedAt: at });
  const list = () => [entry(ME, mine, myAt, true)].concat([...others].map(([id, o]) => entry(id, o.presence, o.updatedAt, false)));
  const M = window.__mock = { me: ME, uses: 0, seen: [], handlerErrors: [], published: [] };
  function emit(joined, left, updated) {
    const peers = list();
    for (const fn of peerCbs.slice()) {
      try { fn({ peers, joined, left, updated }); } catch (e) { M.handlerErrors.push(String(e && e.stack || e)); console.error('onPeers handler threw: ' + e); }
    }
  }
  function upsert(id, presence, at) {
    const had = others.has(id);
    others.set(id, { presence: clone(presence), updatedAt: at || Date.now() });
    M.seen.push({ id, presence: clone(presence) });
    const e = entry(id, presence, at || Date.now(), false);
    emit(had ? [] : [e], [], had ? [e] : []);
  }
  function drop(id) {
    if (!others.has(id)) return;
    const o = others.get(id); others.delete(id);
    emit([], [entry(id, o.presence, o.updatedAt, false)], []);
  }
  ch.onmessage = (ev) => {
    const d = ev.data || {};
    if (d.from === ME) return;
    if (d.type === 'hello') { ch.postMessage({ type: 'state', from: ME, presence: mine, at: myAt }); upsert(d.from, d.presence || {}, d.at); }
    else if (d.type === 'state') upsert(d.from, d.presence, d.at);
    else if (d.type === 'bye') drop(d.from);
  };
  ch.postMessage({ type: 'hello', from: ME, presence: mine, at: myAt });
  window.addEventListener('pagehide', () => { try { ch.postMessage({ type: 'bye', from: ME }); } catch (e) {} });
  const room = {
    presence(patch) {
      M.published.push(clone(patch));
      return new Promise((res) => setTimeout(() => {
        const next = Object.assign({}, mine);
        for (const k of Object.keys(patch || {})) { if (patch[k] === null || patch[k] === undefined) delete next[k]; else next[k] = clone(patch[k]); }
        mine = next; myAt = Date.now();
        ch.postMessage({ type: 'state', from: ME, presence: mine, at: myAt });
        emit([], [], [entry(ME, mine, myAt, true)]);
        res();
      }, 5));
    },
    peers() { return list(); },
    onPeers(fn) {
      peerCbs.push(fn);
      setTimeout(() => { const peers = list(); try { fn({ peers, joined: peers.slice(), left: [], updated: [] }); } catch (e) { M.handlerErrors.push(String(e)); console.error('onPeers handler threw: ' + e); } }, 0);
      return () => { const i = peerCbs.indexOf(fn); if (i >= 0) peerCbs.splice(i, 1); };
    },
    connected() { return conn; },
    onConnection(fn) { connCbs.push(fn); return () => { const i = connCbs.indexOf(fn); if (i >= 0) connCbs.splice(i, 1); }; }
  };
  M.mine = () => clone(mine);
  M.peersNow = () => list();
  M.inject = (id, presence) => { ch.postMessage({ type: 'state', from: id, presence, at: Date.now() }); upsert(id, presence, Date.now()); };
  M.remove = (id) => { ch.postMessage({ type: 'bye', from: id }); drop(id); };
  M.setConnected = (v) => { conn = !!v; for (const f of connCbs.slice()) { try { f(conn); } catch (e) {} } };
  window.claude = Object.assign(window.claude || {}, { use: async (cap) => { M.uses++; await new Promise((r) => setTimeout(r, 30)); return cap === 'room' ? room : null; } });
})();`;

/* ---------------- page helpers ---------------- */
function watchErrors(page, tag, sink) {
  page.on('pageerror', (e) => sink.push(tag + ' pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') sink.push(tag + ' console: ' + m.text()); });
}
async function until(page, fn, arg, ms) {
  try { await page.waitForFunction(fn, arg, { timeout: ms || 5000, polling: 50 }); return true; } catch (e) { return false; }
}
const statusOf = (page) => page.evaluate(() => ({ msg: document.getElementById('st-msg').textContent, sub: document.getElementById('st-sub').textContent, again: !document.getElementById('btn-again').hidden ? document.getElementById('btn-again').textContent : '' }));
const statusLine = async (page) => { const s = await statusOf(page); return s.msg + ' | ' + s.sub; };
const panelNames = (page) => page.evaluate(() => ({
  top: document.querySelector('#panel-top .pn').textContent, topSide: document.getElementById('panel-top').dataset.side,
  bottom: document.querySelector('#panel-bottom .pn').textContent, bottomSide: document.getElementById('panel-bottom').dataset.side,
  orient: document.getElementById('board').dataset.orient
}));
const logText = (page) => page.evaluate(() => [...document.querySelectorAll('#moves li')].map((li) => li.textContent).join(' / '));
const powerLog = (page) => page.evaluate(() => [...document.querySelectorAll('#moves .mv.pw')].map((e) => e.textContent));
const modeLabel = (page) => page.textContent('#mode-label');
async function pageBoard(page) {
  return page.evaluate(() => {
    const L = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k' };
    let b = '';
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
      const el = document.getElementById('sq-' + 'abcdefgh'[f] + (r + 1));
      if (!el) return null;
      const part = el.getAttribute('aria-label').split(', ')[1];
      if (part === 'empty') b += '.';
      else { const [c, p] = part.split(' '); b += c === 'white' ? L[p].toUpperCase() : L[p]; }
    }
    return b;
  });
}
const sqLabel = (page, n) => page.getAttribute('#sq-' + n, 'aria-label');
async function waitBoard(page, b, ms) {
  const ok = await until(page, (want) => {
    const L = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k' };
    let s = '';
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
      const el = document.getElementById('sq-' + 'abcdefgh'[f] + (r + 1));
      if (!el) return false;
      const part = el.getAttribute('aria-label').split(', ')[1];
      if (part === 'empty') s += '.'; else { const [c, p] = part.split(' '); s += c === 'white' ? L[p].toUpperCase() : L[p]; }
    }
    return s === want;
  }, b, ms || 5000);
  return ok;
}
function findAction(state, t, from, to) {
  const f = E.sq(from), x = E.sq(to);
  return E.legalActions(state).find((a) => a.t === t && a.from === f && (a.to === x || a.target === x) && (!a.promo || a.promo === 'Q')) || null;
}
async function clickMove(page, from, to) { await page.click('#sq-' + from); await page.click('#sq-' + to); }
async function usePower(page, from, target) {
  await page.click('#sq-' + from);
  await page.click('#btn-use');
  await page.click('#sq-' + target);
}
async function createGame(A, name, replace = false) {
  await A.click('#btn-mode');
  await A.click('#mo-online');
  await A.fill('#opt-name', name);
  await A.click('#on-create');
  if (replace) await A.click('#dc-ok');
  await A.waitForSelector('#on-live', { state: 'visible', timeout: 5000 });
  const code = (await A.textContent('#on-code')).trim();
  const msg = await A.textContent('#on-msg');
  await A.click('#on-done');
  return { code, msg };
}
async function joinGame(B, name, code) {
  await B.click('#btn-mode');
  await B.click('#mo-online');
  await B.fill('#opt-name', name);
  await B.fill('#opt-code', code);
  await B.click('#on-join');
}
async function shot(page, name) { if (SHOTS) { fs.mkdirSync(SHOTDIR, { recursive: true }); await page.screenshot({ path: path.join(SHOTDIR, name) }); } }
async function lsData(page) { return page.evaluate((k) => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }, KEY); }

let browser;
async function newCtx(init, opts) {
  const ctx = await browser.newContext(Object.assign({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 }, opts || {}));
  for (const s of [].concat(init || [])) await ctx.addInitScript({ content: s });
  await ctx.addInitScript(SEEN_INTRO);
  return ctx;
}
async function pair(errs) {
  const ctx = await newCtx(MOCK_ROOM);
  const A = await ctx.newPage(); watchErrors(A, 'A', errs);
  const B = await ctx.newPage(); watchErrors(B, 'B', errs);
  await A.goto(URL); await B.goto(URL);
  return { ctx, A, B };
}
async function setupGame(errs) {
  const { ctx, A, B } = await pair(errs);
  const { code } = await createGame(A, 'Ada');
  await joinGame(B, 'Bo', code.toLowerCase());
  const joined = await until(B, () => /Waiting for Ada/.test(document.getElementById('st-msg').textContent), null, 5000);
  return { ctx, A, B, code, joined };
}

/* ======================================================================
   Scenario 1: full online flow between two pages
   ====================================================================== */
async function scenario1() {
  const errs = [];
  const { ctx, A, B } = await pair(errs);
  let exp = E.newGame();

  // --- create ---
  const { code, msg } = await createGame(A, 'Ada');
  check('create: code is 4 letters from ABCDEFGHJKMNPQRSTUVWXYZ', /^[ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/.test(code), code);
  check('create: dialog says "Share code XXXX — waiting for your friend"', msg === 'Share code ' + code + ' — waiting for your friend', msg);
  const hostPc = (await A.evaluate(() => window.__mock.mine())).pc || {};
  check('create: host presence pc {v:' + PROTO + ', code, role:host, side:w, name:Ada, g:1, s:0, key, sig} (no clk: an untimed game)',
    hostPc.v === PROTO && hostPc.code === code && hostPc.role === 'host' && hostPc.side === 'w' && hostPc.name === 'Ada' && hostPc.g === 1 && hostPc.s === 0 &&
    typeof hostPc.key === 'string' && typeof hostPc.sig === 'string' && hostPc.opp === '' && !('clk' in hostPc), hostPc);
  let hostSt = null; try { hostSt = E.decode(hostPc.st); } catch (e) { /* */ }
  check('create: host presence st decodes to a new game', hostSt && hostSt.b === E.newGame().b && hostSt.ply === 0, hostPc.st && hostPc.st.slice(0, 80));
  check('create: status line shows the share code', /Share code\s*[A-Z]{4}\s*— waiting for your friend/.test(await statusLine(A)), await statusLine(A));
  check('create: header mode label "Online · CODE"', (await modeLabel(A)).trim() === 'Online · ' + code, await modeLabel(A));

  // --- join (lowercase code accepted) ---
  await joinGame(B, 'Bo', code.toLowerCase());
  const joined = await until(B, () => document.getElementById('dlg-mode').hidden && /Waiting for Ada/.test(document.getElementById('st-msg').textContent), null, 5000);
  check('join: guest dialog closes and status says "Waiting for Ada"', joined, await statusLine(B));
  const guestFirst = (await A.evaluate(() => window.__mock.seen.map((x) => x.presence && x.presence.pc).filter(Boolean)))[0] || {};
  check('join: guest first presence is {v:' + PROTO + ', code, role:guest, name:Bo, g:0, s:0, key} (no side/st)',
    guestFirst.v === PROTO && guestFirst.code === code && guestFirst.role === 'guest' && guestFirst.name === 'Bo' && guestFirst.g === 0 && guestFirst.s === 0 && typeof guestFirst.key === 'string' && !('st' in guestFirst), guestFirst);
  await until(A, () => /Playing Bo \(online\)/.test(document.getElementById('st-sub').textContent), null, 3000);
  check('join: host status "Your move" + "Playing Bo (online)"', /^Your move \| Playing Bo \(online\)$/.test(await statusLine(A)), await statusLine(A));
  check('join: guest sub-status "Playing Ada (online)"', /Playing Ada \(online\)/.test(await statusLine(B)), await statusLine(B));
  const pa = await panelNames(A), pb = await panelNames(B);
  check('join: host panels show Ada (white, bottom) vs Bo (black, top)', pa.bottom === 'Ada' && pa.bottomSide === 'w' && pa.top === 'Bo' && pa.topSide === 'b' && pa.orient === 'w', pa);
  check('join: guest panels show Bo (black, bottom) vs Ada (white, top), board flipped', pb.bottom === 'Bo' && pb.bottomSide === 'b' && pb.top === 'Ada' && pb.topSide === 'w' && pb.orient === 'b', pb);
  const guestPc = (await B.evaluate(() => window.__mock.mine())).pc || {};
  check('join: guest presence now has side b, same g/s/st as host', guestPc.side === 'b' && guestPc.g === 1 && guestPc.s === 0 && guestPc.st === hostPc.st, guestPc);
  check('join: Undo hidden in online mode', await A.isHidden('#btn-undo') && await B.isHidden('#btn-undo'));
  await shot(B, 'online-guest-joined.png');

  // --- A: e2-e4 ---
  let a = findAction(exp, 'move', 'e2', 'e4'); exp = E.apply(exp, a);
  await clickMove(A, 'e2', 'e4');
  check('move: B sees e2-e4', await waitBoard(B, exp.b), await pageBoard(B));
  check('move: B status "Your move"', await until(B, () => document.getElementById('st-msg').textContent === 'Your move', null, 3000), await statusLine(B));
  check('move: B log shows "1. e4"', /1\.\s*e4/.test(await logText(B)), await logText(B));
  check('move: host presence s=1', ((await A.evaluate(() => window.__mock.mine())).pc || {}).s === 1);

  // --- B: d7-d6 ---
  a = findAction(exp, 'move', 'd7', 'd6'); exp = E.apply(exp, a);
  await clickMove(B, 'd7', 'd6');
  check('reply: A sees d7-d6', await waitBoard(A, exp.b), await pageBoard(A));
  check('reply: A log "1. e4 d6"', /1\.\s*e4\s*d6/.test(await logText(A)), await logText(A));

  // --- A: Charge e4-e6 (power) ---
  a = findAction(exp, 'charge', 'e4', 'e6');
  check('charge: engine agrees Charge e4-e6 is legal', !!a);
  exp = E.apply(exp, a);
  await A.click('#sq-e4');
  const useLbl = (await A.textContent('#btn-use-lbl')).trim();
  check('charge: power card button reads "Use Charge (1)"', useLbl === 'Use Charge (1)', useLbl);
  await A.click('#btn-use');
  const fxSeen = B.waitForFunction(() => !!document.querySelector('#fx .fx-trail'), null, { timeout: 4000, polling: 'raf' }).then(() => true, () => false);
  await A.click('#sq-e6');
  check('charge: B shows the Charge streak effect (#fx .fx-trail)', await fxSeen);
  check('charge: B board matches after Charge', await waitBoard(B, exp.b), await pageBoard(B));
  const bPow = await powerLog(B);
  check('charge: B log has a power entry "Charge e4–e6"', bPow.some((t) => /Charge e4–e6/.test(t)), bPow);
  check('charge: B shows White power 1 in its top panel', (await B.textContent('#panel-top .pv')).trim() === String(exp.pw.w), await B.textContent('#panel-top .pv'));

  // --- B: Ng8-f6 ---
  a = findAction(exp, 'move', 'g8', 'f6'); exp = E.apply(exp, a);
  await clickMove(B, 'g8', 'f6');
  check('B Nf6: A sees it', await waitBoard(A, exp.b), await pageBoard(A));

  // --- B clicks during A's turn: nothing happens ---
  const beforeB = await pageBoard(B);
  const bPub0 = await B.evaluate(() => window.__mock.published.length);
  await B.click('#sq-e7');
  const sel = await B.evaluate(() => !!document.querySelector('#bg .sel, #bg .psel'));
  check('out of turn: B click selects nothing', !sel);
  check('out of turn: B flashes "Waiting for Ada"', (await B.textContent('#st-msg')) === 'Waiting for Ada', await B.textContent('#st-msg'));
  await B.click('#sq-e5');
  await B.click('#sq-c8'); await B.click('#sq-h3');
  await wait(300);
  check('out of turn: B board unchanged and nothing published', (await pageBoard(B)) === beforeB && (await B.evaluate(() => window.__mock.published.length)) === bPub0);
  check('out of turn: B board has the locked class', await B.evaluate(() => document.getElementById('board').classList.contains('locked')));
  check('out of turn: A unaffected', (await pageBoard(A)) === exp.b);

  // --- A: Nf3 (White saves power for a Pierce later) ---
  a = findAction(exp, 'move', 'g1', 'f3'); exp = E.apply(exp, a);
  await clickMove(A, 'g1', 'f3');
  check('A Nf3: B sees it', await waitBoard(B, exp.b), await pageBoard(B));

  // --- Reconnecting indicator ---
  await B.evaluate(() => window.__mock.setConnected(false));
  check('connection: "Reconnecting…" after >2s disconnected', await until(B, () => /Reconnecting…/.test(document.getElementById('st-msg').textContent + document.getElementById('st-sub').textContent), null, 4500), await statusLine(B));
  await B.evaluate(() => window.__mock.setConnected(true));
  check('connection: "Reconnecting…" clears', await until(B, () => !/Reconnecting/.test(document.getElementById('st-msg').textContent + document.getElementById('st-sub').textContent), null, 3000), await statusLine(B));

  // --- B: Bc8-d7 (next to White's e6 pawn), capturing B's OWN saved game synchronously (before A's save overwrites the shared localStorage) ---
  a = findAction(exp, 'move', 'c8', 'd7'); exp = E.apply(exp, a);
  const bOwnSave = await B.evaluate((k) => { document.getElementById('sq-c8').click(); document.getElementById('sq-d7').click(); return localStorage.getItem(k); }, KEY);
  check('B Bd7: A sees it', await waitBoard(A, exp.b), await pageBoard(A));
  const bSaved = JSON.parse(bOwnSave || 'null');
  check('persist: B saved {mode:online, online:{code, role:guest, side:b, g:1}} after its move',
    bSaved && bSaved.mode === 'online' && bSaved.online && bSaved.online.code === code && bSaved.online.role === 'guest' && bSaved.online.side === 'b' && bSaved.online.g === 1, bSaved && bSaved.online);

  // --- B leaves; A sees "Bo left"; A moves while B is away ---
  await B.goto('about:blank');
  check('leave: A knows moves will wait until Bo returns', await until(A, () => /Bo left the live room — moves wait here until they return/.test(document.getElementById('st-sub').textContent), null, 4000), await statusLine(A));
  a = findAction(exp, 'move', 'b1', 'c3'); exp = E.apply(exp, a);
  await clickMove(A, 'b1', 'c3');
  check('leave: A can still move while B is away', (await pageBoard(A)) === exp.b);

  // --- B comes back (with its own storage, as on a separate device/profile) and resyncs from A's presence ---
  await B.addInitScript({ content: `try { if (location.protocol === 'file:' && !sessionStorage.getItem('__restoredB')) { sessionStorage.setItem('__restoredB', '1'); localStorage.setItem(${JSON.stringify(KEY)}, ${JSON.stringify(bOwnSave)}); } } catch (e) {}` });
  await B.goto(URL);
  check('reload: B resyncs A\'s move made while it was away', await waitBoard(B, exp.b, 6000), await pageBoard(B));
  check('reload: B status "Your move" / "Playing Ada (online)"', await until(B, () => document.getElementById('st-msg').textContent === 'Your move' && /Playing Ada \(online\)/.test(document.getElementById('st-sub').textContent), null, 4000), await statusLine(B));
  const pb2 = await panelNames(B);
  check('reload: B still Bo/black vs Ada', pb2.bottom === 'Bo' && pb2.bottomSide === 'b' && pb2.top === 'Ada', pb2);
  check('reload: B log continues with "Nc3"', /Nc3/.test(await logText(B)), await logText(B));
  check('reload: A shows "Playing Bo (online)" again', await until(A, () => /Playing Bo \(online\)/.test(document.getElementById('st-sub').textContent), null, 4000), await statusLine(A));
  // B, after the reload, converts White's e6 pawn with the d7 bishop (Black has exactly 4 power); A sees it
  a = findAction(exp, 'convert', 'd7', 'e6');
  check('convert: engine agrees Convert Bd7->e6 is legal for Black (4 power)', !!a && exp.pw.b === 4, exp.pw);
  exp = E.apply(exp, a);
  const cvSeen = A.waitForFunction(() => !!document.querySelector('#fx .fx-cv'), null, { timeout: 4000, polling: 'raf' }).then(() => true, () => false);
  await usePower(B, 'd7', 'e6');
  check('convert: A shows the Convert ring (#fx .fx-cv)', await cvSeen);
  check('reload: B can act after resync and A sees the converted pawn', await waitBoard(A, exp.b), await pageBoard(A));
  check('convert: A square e6 now holds a black pawn', /^e6, black pawn/.test(await sqLabel(A, 'e6')), await sqLabel(A, 'e6'));
  const aPow = await powerLog(A);
  check('convert: A log has "Convert Bd7→e6"', aPow.some((t) => /Convert Bd7→e6/.test(t)), aPow);
  check('convert: A status names it ("Bo played Convert Bd7→e6")', await until(A, () => /Bo played Convert Bd7→e6/.test(document.getElementById('st-sub').textContent), null, 3000), await statusLine(A));

  // --- A: Pierce Qd1 over the d2 pawn onto the d6 pawn; B sees the lance ---
  a = findAction(exp, 'pierce', 'd1', 'd6');
  check('pierce: engine agrees Pierce Qd1×d6 over d2 is legal', !!a && a.over === E.sq('d2'), a);
  exp = E.apply(exp, a);
  const lanceSeen = B.waitForFunction(() => !!document.querySelector('#fx .fx-lance'), null, { timeout: 4000, polling: 'raf' }).then(() => true, () => false);
  await A.click('#sq-d1');
  await A.click('#btn-use');
  await A.hover('#sq-d6');
  check('pierce: A marks the screen d2 while aiming at d6', await A.evaluate(() => { const cells = [...document.querySelectorAll('#hit .sq')]; const i = cells.findIndex((c) => c.id === 'sq-d2'); return document.querySelectorAll('#bg i')[i].classList.contains('scr'); }));
  await A.click('#sq-d6');
  check('pierce: B shows the Pierce lance (#fx .fx-lance)', await lanceSeen);
  check('pierce: B board matches after Pierce', await waitBoard(B, exp.b), await pageBoard(B));
  const bPow2 = await powerLog(B);
  check('pierce: B log has "Pierce Qd1×d6"', bPow2.some((t) => /Pierce Qd1×d6/.test(t)), bPow2);
  check('pierce: B shows White power ' + exp.pw.w, (await B.textContent('#panel-top .pv')).trim() === String(exp.pw.w), await B.textContent('#panel-top .pv'));
  await shot(B, 'online-guest-after-pierce.png');

  // --- A moves, then B resigns (on B's turn is not required: resign allowed any time) ---
  await B.click('#btn-resign');
  await B.click('#dc-ok');
  check('resign: B shows "You resigned — Ada wins"', await until(B, () => document.getElementById('st-msg').textContent === 'You resigned — Ada wins', null, 3000), await statusLine(B));
  check('resign: A shows "Bo resigned — you win"', await until(A, () => document.getElementById('st-msg').textContent === 'Bo resigned — you win', null, 4000), await statusLine(A));
  const sa = await statusOf(A), sb = await statusOf(B);
  check('resign: both show a Rematch button', sa.again === 'Rematch' && sb.again === 'Rematch', { A: sa.again, B: sb.again });
  check('resign: result 1–0 on both', /Result 1–0/.test(sa.sub) && /Result 1–0/.test(sb.sub), { A: sa.sub, B: sb.sub });
  check('resign: A board is locked after the game ends', await A.evaluate(() => document.getElementById('board').classList.contains('locked')));

  // --- Rematch: sender swaps side; receiver takes the other side ---
  await A.click('#btn-again');
  const reB = await until(B, () => document.getElementById('st-msg').textContent === 'Your move' && document.getElementById('panel-bottom').dataset.side === 'w', null, 4000);
  check('rematch: B becomes White and it is B\'s move', reB, await statusLine(B));
  const ra = await panelNames(A), rb = await panelNames(B);
  check('rematch: A is now Black (bottom panel b, board flipped)', ra.bottomSide === 'b' && ra.orient === 'b', ra);
  check('rematch: B is now White (bottom panel w, board not flipped)', rb.bottomSide === 'w' && rb.orient === 'w', rb);
  check('rematch: A status "Waiting for Bo"', (await A.textContent('#st-msg')) === 'Waiting for Bo', await statusLine(A));
  const rpc = (await A.evaluate(() => window.__mock.mine())).pc || {};
  check('rematch: sender presence g=2, s=0, side=b', rpc.g === 2 && rpc.s === 0 && rpc.side === 'b', rpc);
  check('rematch: both boards back to the start', (await pageBoard(A)) === E.newGame().b && (await pageBoard(B)) === E.newGame().b);
  let r = E.newGame();
  r = E.apply(r, findAction(r, 'move', 'e2', 'e4'));
  await clickMove(B, 'e2', 'e4');
  check('rematch: B (White) moves e4 and A sees it', await waitBoard(A, r.b), await pageBoard(A));
  check('rematch: A log restarted "1. e4"', /^1\.\s*e4/.test(await logText(A)), await logText(A));
  await shot(A, 'online-host-rematch.png');

  check('no page/console errors in scenario 1', errs.length === 0, errs.slice(0, 5));
  check('no onPeers handler exceptions', (await A.evaluate(() => window.__mock.handlerErrors.length)) === 0 && (await B.evaluate(() => window.__mock.handlerErrors.length)) === 0);
  await ctx.close();
}

/* ======================================================================
   Scenario 2: two tabs of one browser (SPEC: "another tab of the same person counts, for testing")
   share localStorage; reloading one tab must not take the other tab's seat.
   ====================================================================== */
async function scenario2() {
  const errs = [];
  const { ctx, A, B, joined } = await setupGame(errs);
  check('setup: B joined', joined);
  let exp = E.newGame();
  exp = E.apply(exp, findAction(exp, 'move', 'e2', 'e4'));
  await clickMove(A, 'e2', 'e4');
  await waitBoard(B, exp.b);
  exp = E.apply(exp, findAction(exp, 'move', 'e7', 'e5'));
  await clickMove(B, 'e7', 'e5');
  await waitBoard(A, exp.b);
  await wait(200);
  const shared = await lsData(A);
  check('setup: shared localStorage now holds the HOST seat (A adopted last)', shared && shared.online && shared.online.role === 'host', shared && shared.online);
  // Plain reload of tab B (no storage tricks)
  await B.reload();
  await wait(1500);
  const pb = await panelNames(B);
  const pbPc = (await B.evaluate(() => window.__mock.mine())).pc || {};
  check('same-browser reload: B keeps its own seat (guest, Black, name Bo)', pbPc.role === 'guest' && pbPc.side === 'b' && pb.bottomSide === 'b' && pb.bottom === 'Bo',
    { presence: { role: pbPc.role, side: pbPc.side, name: pbPc.name }, panels: pb });
  check('same-browser reload: A still sees its opponent ("Playing Bo (online)")', /Playing Bo \(online\)/.test(await statusLine(A)), await statusLine(A));
  check('same-browser reload: B shows "Waiting for Ada"/"Playing Ada (online)"', /Playing Ada \(online\)/.test(await statusLine(B)), await statusLine(B));
  await shot(B, 'online-same-browser-reload-B.png');
  check('no page/console errors in scenario 2', errs.length === 0, errs.slice(0, 5));
  await ctx.close();
}

/* ======================================================================
   Scenario 3: garbage presence from a third peer with the same code
   ====================================================================== */
async function scenario3() {
  const errs = [];
  const { ctx, A, B, code, joined } = await setupGame(errs);
  check('setup: B joined', joined);
  const huge = '<img src=x onerror="window.__pwned=1">' + 'W'.repeat(200000);
  const garbage = [
    ['evil-host', { pc: { v: PROTO, code, role: 'host', side: 'w', name: huge, g: 99, s: 99, st: '<script>window.__pwned=1</script>' } }],
    ['evil-guest', { pc: { v: PROTO, code, role: 'guest', side: 'b', name: '<b onmouseover=alert(1)>Mallory</b>', g: 99, s: 99, st: '{"b":"garbage"}' } }],
    ['evil-2kings', { pc: { v: PROTO, code, role: 'guest', side: 'b', name: ['x'], g: '7', s: null, st: JSON.stringify(Object.assign(E.newGame(), { b: 'KK' + E.newGame().b.slice(2) })) } }],
    ['evil-str', { pc: '<script>window.__pwned=1</script>' }],
    ['evil-null', null],
    ['evil-num', { pc: { v: PROTO, code, role: 'host', st: 12345, g: 1e9, s: -1, side: 'x', name: 42 } }],
    ['evil-v1', { pc: { v: 1, code, role: 'host', side: 'w', name: 'Old', g: 500, s: 0, st: E.encode(E.newGame()) } }],
    ['evil-v4', { pc: { v: 4, code, role: 'guest', side: 'b', name: 'New', g: 500, s: 9, st: E.encode(E.newGame()) } }]
  ];
  for (const [id, pres] of garbage) {
    await A.evaluate(([i, p]) => window.__mock.inject(i, p), [id, pres]);
  }
  await wait(600);
  check('garbage: nothing executed / injected (no __pwned, no <img src=x>)', !(await A.evaluate(() => window.__pwned)) && !(await B.evaluate(() => window.__pwned)) &&
    (await A.evaluate(() => !document.querySelector('img[src="x"], b[onmouseover]'))) && (await B.evaluate(() => !document.querySelector('img[src="x"], b[onmouseover]'))));
  const na = await panelNames(A), nb = await panelNames(B);
  check('garbage: A still shows opponent name "Bo"', na.top === 'Bo', na.top.slice(0, 40));
  check('garbage: B still shows opponent name "Ada"', nb.top === 'Ada', nb.top.slice(0, 40));
  check('garbage: displayed names never exceed 24 chars', na.top.length <= 24 && nb.top.length <= 24, [na.top.length, nb.top.length]);
  check('garbage: B status still "Playing Ada (online)"', /Playing Ada \(online\)/.test(await statusLine(B)), (await statusLine(B)).slice(0, 120));
  // The real game must keep syncing while the garbage peers are present.
  let exp = E.newGame();
  exp = E.apply(exp, findAction(exp, 'move', 'e2', 'e4'));
  await clickMove(A, 'e2', 'e4');
  check('garbage: B still receives A\'s move e2-e4', await waitBoard(B, exp.b, 3000), await pageBoard(B));
  if ((await pageBoard(B)) === exp.b) {
    exp = E.apply(exp, findAction(exp, 'move', 'c7', 'c5'));
    await clickMove(B, 'c7', 'c5');
    check('garbage: A still receives B\'s move c7-c5', await waitBoard(A, exp.b, 3000), await pageBoard(A));
  }
  await shot(B, 'online-garbage-B.png');
  // remove the garbage, then make sure the real pair is fine
  for (const [id] of garbage) await A.evaluate((i) => window.__mock.remove(i), id);
  await wait(300);
  check('no page/console errors in scenario 3', errs.length === 0, errs.slice(0, 5));
  check('no onPeers handler exceptions with garbage', (await A.evaluate(() => window.__mock.handlerErrors.length)) === 0 && (await B.evaluate(() => window.__mock.handlerErrors.length)) === 0,
    [await A.evaluate(() => window.__mock.handlerErrors.slice(0, 2)), await B.evaluate(() => window.__mock.handlerErrors.slice(0, 2))]);
  await ctx.close();
}

/* ======================================================================
   Scenario 4: localStorage persistence vs bot (3 moves, reload, restored; reload mid-think)
   ====================================================================== */
const PREF = ['e2e4', 'd2d4', 'g1f3', 'b1c3', 'f1c4', 'c2c3', 'e2e3', 'd2d3', 'a2a3', 'h2h3', 'g2g3', 'b2b3'];
async function humanMove(page) {
  const d = await lsData(page);
  const s = d && Array.isArray(d.history) && d.history.length ? E.decode(d.history[d.history.length - 1]) : E.newGame();
  const legal = E.legalActions(s).filter((a) => a.t === 'move');
  for (const m of PREF) {
    const a = legal.find((x) => x.from === E.sq(m.slice(0, 2)) && x.to === E.sq(m.slice(2)));
    if (a) { await clickMove(page, m.slice(0, 2), m.slice(2)); return m; }
  }
  const a = legal[0];
  await clickMove(page, E.name(a.from), E.name(a.to));
  return E.name(a.from) + E.name(a.to);
}
const histLen = (page) => page.evaluate((k) => { try { return JSON.parse(localStorage.getItem(k)).history.length; } catch (e) { return -1; } }, KEY);
async function scenario4() {
  const errs = [];
  const ctx = await newCtx([]);
  const P = await ctx.newPage(); watchErrors(P, 'P', errs);
  await P.goto(URL);
  check('bot: default mode is Medium bot', (await modeLabel(P)).trim() === 'Medium bot', await modeLabel(P));
  const played = [];
  for (let i = 0; i < 3; i++) {
    await until(P, () => /^(Check — y|Y)our move$/.test(document.getElementById('st-msg').textContent), null, 8000);
    played.push(await humanMove(P));
    const n = 1 + (i + 1) * 2;
    await until(P, (k) => { try { return JSON.parse(localStorage.getItem(k[0])).history.length === k[1]; } catch (e) { return false; } }, [KEY, n], 10000);
  }
  // the Medium bot plays with unseeded noise: its reply may give check ("Check — your move")
  await until(P, () => /^(Check — y|Y)our move$/.test(document.getElementById('st-msg').textContent), null, 8000);
  const saved = await lsData(P);
  check('bot: saved {mode, settings, history} with 7 states after 3 moves + 3 replies', saved && saved.mode === 'bot' && saved.settings && saved.history.length === 7, saved && { mode: saved.mode, n: saved.history.length });
  const last = E.decode(saved.history[6]);
  const logBefore = await logText(P);
  await P.reload();
  await until(P, () => document.getElementById('st-msg').textContent.length > 0, null, 3000);
  check('bot reload: board restored', await waitBoard(P, last.b, 3000), await pageBoard(P));
  check('bot reload: move log restored', (await logText(P)) === logBefore, [logBefore, await logText(P)]);
  check('bot reload: status says it is your move, mode label kept', /^(Check — y|Y)our move$/.test(await P.textContent('#st-msg')) && (await modeLabel(P)).trim() === 'Medium bot', await statusLine(P));
  check('bot reload: power meters restored', (await P.textContent('#panel-bottom .pv')).trim() === String(last.pw.w) && (await P.textContent('#panel-top .pv')).trim() === String(last.pw.b));
  check('bot reload: Undo enabled', await P.isEnabled('#btn-undo'));
  // Reload while the bot is thinking: the bot must still answer after reload.
  played.push(await humanMove(P));
  await until(P, () => /thinking/.test(document.getElementById('st-msg').textContent), null, 2000);
  const nMid = await histLen(P);
  await P.reload();
  check('bot mid-think reload: bot answers after reload', await until(P, (k) => { try { return JSON.parse(localStorage.getItem(k[0])).history.length === k[1] + 1 && /^(Check — y|Y)our move$/.test(document.getElementById('st-msg').textContent); } catch (e) { return false; } }, [KEY, nMid], 10000), { nMid, now: await histLen(P), st: await statusLine(P) });
  // Undo after reload goes back to the previous human turn
  const nU = await histLen(P);
  await P.click('#btn-undo');
  check('bot reload: Undo after reload takes back 2 plies', (await histLen(P)) === nU - 2, [nU, await histLen(P)]);
  // Settings persist: Flip
  await P.click('#btn-flip');
  await P.reload();
  check('bot reload: flipped board setting persisted', (await panelNames(P)).orient === 'b');
  check('no page/console errors in scenario 4', errs.length === 0, errs.slice(0, 5));
  await ctx.close();
}

/* ======================================================================
   Scenario 5: localStorage that throws
   ====================================================================== */
async function scenario5() {
  for (const [label, init] of [
    ['Storage methods throw', `(() => { for (const m of ['getItem', 'setItem', 'removeItem', 'clear', 'key']) Storage.prototype[m] = function () { throw new DOMException('blocked', 'SecurityError'); }; })();`],
    ['window.localStorage getter throws', `(() => { const g = () => { throw new DOMException('The document is sandboxed', 'SecurityError'); }; try { Object.defineProperty(window, 'localStorage', { configurable: true, get: g }); } catch (e) { Object.defineProperty(Window.prototype, 'localStorage', { configurable: true, get: g }); } })();`]
  ]) {
    const errs = [];
    const ctx = await newCtx([init, MOCK_ROOM]);
    const P = await ctx.newPage(); watchErrors(P, 'P', errs);
    await P.goto(URL);
    const pre = await P.evaluate(() => { try { localStorage.setItem('a', 'b'); return 'no-throw'; } catch (e) { return 'throws'; } });
    check(label + ': precondition (storage really throws)', pre === 'throws', pre);
    check(label + ': page boots with a playable board', (await P.textContent('#st-msg')) === 'Your move' && (await pageBoard(P)) === E.newGame().b, await statusLine(P));
    await clickMove(P, 'e2', 'e4');
    check(label + ': human move + bot reply work', await until(P, () => document.getElementById('st-msg').textContent === 'Your move' && document.querySelectorAll('#moves .mv').length === 2 && !/…/.test(document.querySelector('#moves li').textContent), null, 8000), await logText(P));
    // online still works without storage (create a game)
    const { code } = await createGame(P, 'Ada', true);
    check(label + ': online Create still works', /^[A-Z]{4}$/.test(code), code);
    await P.reload();
    const msgAfter = await P.textContent('#st-msg');
    check(label + ': reload boots without a crash (board drawn, status shown)', msgAfter.length > 0 && (await pageBoard(P)) === E.newGame().b, await statusLine(P));
    check(label + ': no page/console errors', errs.length === 0, errs.slice(0, 5));
    await ctx.close();
  }
}

/* ======================================================================
   Scenario 6: window.claude.hot snapshot / ready
   ====================================================================== */
function hotInit(data, withReady) {
  return `(() => {
    const data = ${JSON.stringify(data === undefined ? null : data)};
    window.__hot = { readyCalls: 0, snapFns: [] };
    window.claude = Object.assign(window.claude || {}, { hot: {
      data: data === null ? undefined : data,
      snapshot(fn) { window.__hot.snapFns.push(fn); }
      ${withReady ? `, ready(cb) { window.__hot.readyCalls++; setTimeout(() => cb(data === null ? {} : data), 20); }` : ''}
    } });
  })();`;
}
async function scenario6() {
  const errs = [];
  // first life: play vs bot, flip the board
  const ctx1 = await newCtx(hotInit(undefined, true));
  const P = await ctx1.newPage(); watchErrors(P, 'P1', errs);
  await P.goto(URL);
  await until(P, () => document.getElementById('st-msg').textContent === 'Your move', null, 4000);
  check('hot: ready(start) called exactly once', (await P.evaluate(() => window.__hot.readyCalls)) === 1);
  check('hot: snapshot(fn) registered', (await P.evaluate(() => window.__hot.snapFns.length)) >= 1);
  await clickMove(P, 'e2', 'e4');
  await until(P, () => document.getElementById('st-msg').textContent === 'Your move' && document.querySelectorAll('#moves .mv').length === 2 && !/…/.test(document.querySelector('#moves li').textContent), null, 8000);
  await P.click('#btn-flip');
  const snap = await P.evaluate(() => {
    const v = window.__hot.snapFns[window.__hot.snapFns.length - 1]();
    const bad = [];
    (function walk(x, p) {
      if (x === null || typeof x === 'string' || typeof x === 'boolean') return;
      if (typeof x === 'number') { if (!Number.isFinite(x)) bad.push(p + ': non-finite'); return; }
      if (Array.isArray(x)) { x.forEach((y, i) => walk(y, p + '[' + i + ']')); return; }
      if (typeof x === 'object' && Object.getPrototypeOf(x) === Object.prototype) { for (const k of Object.keys(x)) { if (x[k] === undefined) continue; walk(x[k], p + '.' + k); } return; }
      bad.push(p + ': ' + typeof x);
    })(v, '$');
    return { json: JSON.stringify(v), bad, same: JSON.stringify(JSON.parse(JSON.stringify(v))) === JSON.stringify(v) };
  });
  check('hot: snapshot returns plain JSON (no functions/classes/non-finite)', snap.bad.length === 0 && snap.same, snap.bad);
  const data = JSON.parse(snap.json);
  check('hot: snapshot has mode, settings, history (3 states)', data.mode === 'bot' && data.settings && Array.isArray(data.history) && data.history.length === 3, { mode: data.mode, n: data.history && data.history.length });
  check('hot: snapshot reflects the latest settings (flipped)', data.settings && data.settings.flipped === true);
  check('hot: snapshot is under the encode budget per state', data.history.every((h) => h.length < 1500));
  const lastB = E.decode(data.history[data.history.length - 1]).b;
  const logBefore = await logText(P);
  await ctx1.close();

  // second life: fresh storage, hot.ready(start) hands the snapshot back
  const ctx2 = await newCtx(hotInit(data, true));
  const Q = await ctx2.newPage(); watchErrors(Q, 'P2', errs);
  await Q.goto(URL);
  check('hot ready: board restored from hot data (fresh storage)', await waitBoard(Q, lastB, 3000), await pageBoard(Q));
  check('hot ready: log restored', (await logText(Q)) === logBefore, [logBefore, await logText(Q)]);
  check('hot ready: flipped orientation restored', (await panelNames(Q)).orient === 'b');
  check('hot ready: snapshot registered again after restore', (await Q.evaluate(() => window.__hot.snapFns.length)) >= 1);
  const again = await Q.evaluate(() => window.__hot.snapFns[window.__hot.snapFns.length - 1]());
  check('hot ready: re-snapshot equals the restored data', JSON.stringify(again.history) === JSON.stringify(data.history), again.history && again.history.length);
  await Q.click('#btn-mode');
  await Q.click('#mo-story');
  await Q.click('#sy-p-revive');
  const tutorial = await Q.evaluate(() => window.__hot.snapFns.at(-1)());
  await ctx2.close();

  // A tutorial has no move history of its own. Its snapshot is still the current game.
  const ctxStory = await newCtx(hotInit(tutorial, true));
  const T = await ctxStory.newPage(); watchErrors(T, 'tutorial', errs);
  await T.goto(URL);
  check('hot ready: the tutorial resumes at the chosen part', await until(T, () => document.getElementById('sy-k').textContent === 'Part 3 of 10'));
  await T.click('#sy-skip');
  check('hot ready: Skip restores the game behind the tutorial', await waitBoard(T, lastB) && (await logText(T)) === logBefore && (await panelNames(T)).orient === 'b');
  await ctxStory.close();

  // third life: no ready(), only hot.data -> start(hot.data)
  const ctx3 = await newCtx(hotInit(data, false));
  const R = await ctx3.newPage(); watchErrors(R, 'P3', errs);
  await R.goto(URL);
  check('hot data (no ready): board restored via start(hot.data)', await waitBoard(R, lastB, 3000), await pageBoard(R));
  await ctx3.close();

  // fourth life: online seat through hot data reconnects to the room
  const ctx4 = await newCtx([MOCK_ROOM]);
  const H = await ctx4.newPage(); watchErrors(H, 'H', errs);
  await H.goto(URL);
  const { code } = await createGame(H, 'Ada');
  const hd = await H.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
  await ctx4.close();
  const ctx5 = await newCtx([MOCK_ROOM, hotInit(hd, true)]);
  const H2 = await ctx5.newPage(); watchErrors(H2, 'H2', errs);
  await H2.goto(URL);
  await wait(500);
  const pc = (await H2.evaluate(() => window.__mock.mine())).pc || {};
  check('hot ready (online): host seat restored and re-published', pc.code === code && pc.role === 'host' && pc.side === 'w' && pc.g === 1, pc);
  check('hot ready (online): status shows the share code again', /Share code\s*[A-Z]{4}/.test(await statusLine(H2)), await statusLine(H2));
  await ctx5.close();
  check('no page/console errors in scenario 6', errs.length === 0, errs.slice(0, 5));
}

/* ======================================================================
   Scenario 7: window.claude missing / room unavailable
   ====================================================================== */
async function scenario7() {
  // ONLINE-FIX.md: no claude.use at all (a local file) says "works on the published page"; a platform that gives this viewer
  // neither the room nor the db says how to get access (sign in, invite by name, reload).
  const FILE_TXT = /Online play works on the published page/;
  const NONE_TXT = /Your view can't reach other players\. Sign in to Claude and open the page from an invite sent to you by name \(a public link can't play online\), then reload\./;
  const variants = [
    ['window.claude undefined', [], FILE_TXT],
    ['window.claude = {} (no use)', ['window.claude = {};'], FILE_TXT],
    ['claude.use resolves null', ['window.claude = { use: async () => null };'], NONE_TXT],
    ['claude.use rejects', ['window.claude = { use: () => Promise.reject(new Error("no room")) };'], NONE_TXT],
    ['claude.use throws', ['window.claude = { use: () => { throw new Error("nope"); } };'], NONE_TXT]
  ];
  for (const [label, init, want] of variants) {
    const errs = [];
    const ctx = await newCtx(init);
    const P = await ctx.newPage(); watchErrors(P, 'P', errs);
    await P.goto(URL);
    await P.click('#btn-mode');
    await P.click('#mo-online');
    const shown = await until(P, () => !document.getElementById('on-unavail').hidden, null, 2000);
    const txt = (await P.textContent('#on-unavail')).trim();
    check(label + ': online pane says ' + (want === FILE_TXT ? '"Online play works on the published page"' : 'how to get access'), shown && want.test(txt), txt);
    check(label + ': Create and Join disabled', (await P.isDisabled('#on-create')) && (await P.isDisabled('#on-join')));
    check(label + ': name and code omitted when online play is unavailable', await P.isHidden('#opt-name') && await P.isHidden('#opt-code'));
    await P.keyboard.press('Escape');
    check(label + ': game kept (still Medium bot, not online)', (await modeLabel(P)).trim() === 'Medium bot' && (await P.textContent('#st-msg')) === 'Your move', [await modeLabel(P), await statusLine(P)]);
    await clickMove(P, 'e2', 'e4');
    check(label + ': bot game still plays', await until(P, () => document.querySelectorAll('#moves .mv').length === 2 && !/…/.test(document.querySelector('#moves li').textContent), null, 8000));
    check(label + ': no page/console errors', errs.length === 0, errs.slice(0, 5));
    await ctx.close();
  }
  // A saved online game opened where online is unavailable: explain and keep everything else working
  const errs = [];
  const seat = { v: 1, mode: 'online', settings: { name: 'Ada' }, history: [E.encode(E.newGame())], online: { code: 'KXQM', role: 'host', side: 'w', g: 1, s: 0 } };
  const ctx = await newCtx([`try { if (!sessionStorage.getItem('x')) { sessionStorage.setItem('x', '1'); localStorage.setItem(${JSON.stringify(KEY)}, ${JSON.stringify(JSON.stringify(seat))}); } } catch (e) {}`]);
  const P = await ctx.newPage(); watchErrors(P, 'P', errs);
  await P.goto(URL);
  await wait(800);
  const locked = await P.evaluate(() => document.getElementById('board').classList.contains('locked'));
  check('saved online game + no claude: board is locked (no room)', locked);
  check('saved online game + no claude: status explains "Online play works on the published page" (not "Share code … make your first move")',
    /Online play works on the published page/.test(await statusLine(P)), await statusLine(P));
  await P.click('#sq-e2');
  check('saved online game + no claude: tapping the board explains it', /Online play works on the published page/.test(await P.textContent('#st-msg')), await statusLine(P));
  await P.click('#btn-mode'); await P.click('#mo-bot'); await P.click('#start-bot');
  await wait(1900); // let the 1.7s flash from the tap above expire
  check('saved online game + no claude: can switch back to the bot', (await modeLabel(P)).trim() === 'Medium bot' && (await P.textContent('#st-msg')) === 'Your move', await statusLine(P));
  check('saved online game + no claude: no errors', errs.length === 0, errs.slice(0, 5));
  await ctx.close();
}

/* ======================================================================
   Scenario 8: host plays Black, unknown code, name change, corrupt saved data
   ====================================================================== */
async function scenario8() {
  const errs = [];
  const { ctx, A, B } = await pair(errs);
  // host picks Black
  await A.click('#btn-mode'); await A.click('#mo-online');
  await A.fill('#opt-name', 'Ada');
  await A.check('input[name=hostside][value=b]');
  await A.click('#on-create');
  await A.waitForSelector('#on-live', { state: 'visible', timeout: 5000 });
  const code = (await A.textContent('#on-code')).trim();
  await A.click('#on-done');
  check('host Black: status says friend plays White and moves first', /Your friend plays White and moves first/.test(await statusLine(A)), await statusLine(A));
  check('host Black: board flipped for host', (await panelNames(A)).orient === 'b');
  // B first tries a code nobody has
  await joinGame(B, 'Bo', 'ZZZZ');
  await wait(400);
  check('unknown code: dialog shows the live pane with "Looking for game ZZZZ…"', /Looking for game ZZZZ…/.test(await B.textContent('#on-msg')), await B.textContent('#on-msg'));
  await B.click('#on-done');
  check('unknown code: guest sees "Looking for game ZZZZ…"', /Looking for game ZZZZ…/.test(await statusLine(B)), await statusLine(B));
  check('unknown code: after ~9s "No game ZZZZ yet"', await until(B, () => /No game ZZZZ yet/.test(document.getElementById('st-msg').textContent + document.getElementById('st-sub').textContent), null, 11000), await statusLine(B));
  await B.click('#sq-e2');
  check('unknown code: tapping the board says "Waiting to join the game"', (await B.textContent('#st-msg')) === 'Waiting to join the game', await statusLine(B));
  check('unknown code: A did not pair with the ZZZZ guest', /waiting for your friend/.test(await statusLine(A)), await statusLine(A));
  // leave and join the real code
  await B.click('#btn-mode');
  await B.click('#on-leave');
  await B.click('#mo-online');
  await B.fill('#opt-name', 'Bo');
  await B.fill('#opt-code', code);
  await B.click('#on-join');
  check('host Black: guest becomes White and moves first', await until(B, () => document.getElementById('st-msg').textContent === 'Your move' && document.getElementById('panel-bottom').dataset.side === 'w', null, 5000), await statusLine(B));
  let exp = E.newGame();
  exp = E.apply(exp, findAction(exp, 'move', 'd2', 'd4'));
  await clickMove(B, 'd2', 'd4');
  check('host Black: A sees White\'s d4', await waitBoard(A, exp.b), await pageBoard(A));
  // a peer (valid game data) publishes an HTML-ish, over-long name: shown as text, max 24 chars
  await B.evaluate(async () => { const r = await window.claude.use('room'); const pc = window.__mock.mine().pc; pc.name = 'Bo <i>the</i> Bold and very long name indeed'; await r.presence({ pc }); });
  const want = 'Bo <i>the</i> Bold and v';
  check('rename: A shows the new name as plain text, max 24 chars', await until(A, (w) => document.querySelector('#panel-top .pn').textContent === w, want, 3000), await A.textContent('#panel-top .pn'));
  check('rename: no <i> element created on A', await A.evaluate(() => !document.querySelector('#panel-top .pn i, #status i')));
  check('no page/console errors in scenario 8', errs.length === 0, errs.slice(0, 5));
  await ctx.close();

  // corrupt saved data falls back to a fresh game without errors
  const bad = [
    '{{{not json',
    JSON.stringify({ mode: 'bot', history: ['garbage'] }),
    JSON.stringify({ mode: 'bot', history: [JSON.stringify(Object.assign(E.newGame(), { b: 'KK' + E.newGame().b.slice(2) }))] }),
    JSON.stringify({ mode: 'online', history: [E.encode(E.newGame())], online: { code: '<scr', role: 'host', side: 'w', g: 1, s: 0 } }),
    JSON.stringify({ mode: 'bot', settings: { name: '<img src=x onerror=window.__pwned=1>', diff: '__proto__' }, history: [E.encode(E.newGame())] }),
    JSON.stringify(null),
    JSON.stringify({ mode: 'bot', history: 'abc' })
  ];
  const errs2 = [];
  for (const raw of bad) {
    const c = await newCtx([`try { if (!sessionStorage.getItem('x')) { sessionStorage.setItem('x', '1'); localStorage.setItem(${JSON.stringify(KEY)}, ${JSON.stringify(raw)}); } } catch (e) {}`]);
    const P = await c.newPage(); watchErrors(P, 'P', errs2);
    await P.goto(URL);
    const okBoard = (await pageBoard(P)) === E.newGame().b && (await P.textContent('#st-msg')) === 'Your move';
    check('corrupt save ' + raw.slice(0, 40) + ': fresh playable game', okBoard && !(await P.evaluate(() => window.__pwned)), await statusLine(P));
    await c.close();
  }
  check('corrupt saves: no page/console errors', errs2.length === 0, errs2.slice(0, 5));
}

/* ======================================================================
   Scenario 9: a friend on another version of the page is never adopted (SPEC §4)
   ====================================================================== */
const MISMATCH = 'Your friend is on a different version of the page — both of you reload it';
async function scenario9() {
  const errs = [];
  const { ctx, A, B } = await pair(errs);
  const { code } = await createGame(A, 'Ada');
  // an old (rules v1) page joins the host's code
  await A.evaluate((c) => window.__mock.inject('old-guest', { pc: { v: 1, code: c, role: 'guest', name: 'Old Bo', g: 0, s: 0 } }), code);
  check('host + v1 guest: status says "' + MISMATCH + '"', await until(A, (m) => document.getElementById('st-msg').textContent === m, MISMATCH, 3000), await statusLine(A));
  check('host + v1 guest: not paired (no opponent name, board untouched)', (await panelNames(A)).top !== 'Old Bo' && (await pageBoard(A)) === E.newGame().b, await panelNames(A));
  await A.click('#btn-mode');
  check('host + v1 guest: the online dialog says it too', (await A.textContent('#on-msg')).trim() === MISMATCH, await A.textContent('#on-msg'));
  await A.keyboard.press('Escape');
  await A.evaluate(() => window.__mock.remove('old-guest'));
  check('host: once the old page leaves, back to "Share code … waiting"', await until(A, () => /Share code\s*[A-Z]{4}\s*— waiting for your friend/.test(document.getElementById('st-msg').textContent), null, 3000), await statusLine(A));

  // the guest side: a code held only by an old host, then by a newer one; neither is adopted
  await joinGame(B, 'Bo', 'KXQM');
  let old = E.newGame();
  old = E.apply(old, findAction(old, 'move', 'e2', 'e4'));
  await B.evaluate((st) => window.__mock.inject('old-host', { pc: { v: 1, code: 'KXQM', role: 'host', side: 'w', name: 'Old Ada', g: 3, s: 5, st } }), E.encode(old));
  check('guest + v1 host: status says "' + MISMATCH + '"', await until(B, (m) => document.getElementById('st-msg').textContent === m, MISMATCH, 3000), await statusLine(B));
  check('guest + v1 host: the open dialog says it too', await until(B, (m) => document.getElementById('on-msg').textContent === m, MISMATCH, 2000), await B.textContent('#on-msg'));
  await until(B, () => !!window.__mock.mine().pc, null, 2000); // Join makes the seat's keys first, then announces itself
  const bPc = (await B.evaluate(() => window.__mock.mine())).pc || {};
  check('guest + v1 host: not seated, nothing adopted', !bPc.side && !('st' in bPc) && bPc.v === PROTO && (await pageBoard(B)) === E.newGame().b, bPc);
  await wait(9500);
  check('guest + v1 host: still the version message (not "No game found")', (await B.textContent('#st-msg')) === MISMATCH, await statusLine(B));
  await B.evaluate(() => window.__mock.remove('old-host'));
  await B.evaluate((st) => window.__mock.inject('v3-host', { pc: { v: 3, code: 'KXQM', role: 'host', side: 'b', name: 'Rules v2', g: 1, s: 0, st } }), E.encode(E.newGame()));
  check('guest + v3 host (rules v2 page): same message, not adopted', await until(B, (m) => document.getElementById('st-msg').textContent === m, MISMATCH, 3000) && !((await B.evaluate(() => window.__mock.mine())).pc || {}).side, await statusLine(B));
  await B.evaluate(() => window.__mock.remove('v3-host'));
  // Even a signed game with the same wire format is incompatible if the opening rules differ.
  for (const v of [5, 6]) {
    const name = 'Ada v' + v;
    const host = await signedPc(await seat(), { v, code: 'KXQM', role: 'host', side: 'w', name, g: 1, s: 0, st: E.encode(E.newGame()) });
    await B.evaluate((p) => window.__mock.inject('previous-host', p), host);
    check('guest + signed v:' + v + ' host: same message, not seated', await until(B, (m) => document.getElementById('st-msg').textContent === m, MISMATCH, 3000) &&
      !((await B.evaluate(() => window.__mock.mine())).pc || {}).side && (await panelNames(B)).top !== name, await statusLine(B));
    await B.evaluate(() => window.__mock.remove('previous-host'));
  }
  // a host on that code (a seat that signs, like a page) whose game just ended in stalemate: adopted, and stalemate reads as
  // a win for White
  const smB = '.'.repeat(64).split(''); smB[E.sq('h8')] = 'k'; smB[E.sq('g6')] = 'K'; smB[E.sq('f7')] = 'Q';
  const stale = Object.assign(E.newGame(), { b: smB.join(''), cs: '', ply: 30, turn: 'b', pw: { w: 1, b: 2 } });
  check('engine: the injected game is a stalemate win for White', E.status(stale).reason === 'stalemate' && E.status(stale).result === '1-0', E.status(stale));
  const eve = await signedPc(await seat(), { code: 'KXQM', role: 'host', side: 'w', name: 'Eve', g: 1, s: 9, st: E.encode(stale) });
  await B.evaluate((p) => window.__mock.inject('eve-host', p), eve);
  check('online stalemate: "Stalemate — Eve wins" for the stalemated guest', await until(B, () => document.getElementById('st-msg').textContent === 'Stalemate — Eve wins', null, 3000), await statusLine(B));
  check('online stalemate: sub says White wins, 1–0', /Black has no legal action left, so White wins · Result 1–0/.test(await B.textContent('#st-sub')), await B.textContent('#st-sub'));
  await B.evaluate(() => window.__mock.remove('eve-host'));
  await B.click('#btn-mode');
  // now the guest joins the real (v2) host and they pair as usual
  await B.click('#on-leave');
  await B.click('#mo-online');
  await B.fill('#opt-name', 'Bo');
  await B.fill('#opt-code', code);
  await B.click('#on-join');
  check('guest + host pair normally afterwards', await until(B, () => /Waiting for Ada/.test(document.getElementById('st-msg').textContent), null, 5000), await statusLine(B));
  check('…and the host shows "Playing Bo (online)"', await until(A, () => /Playing Bo \(online\)/.test(document.getElementById('st-sub').textContent), null, 3000), await statusLine(A));
  check('no page/console errors in scenario 9', errs.length === 0, errs.slice(0, 5));
  check('no onPeers handler exceptions in scenario 9', (await A.evaluate(() => window.__mock.handlerErrors.length)) === 0 && (await B.evaluate(() => window.__mock.handlerErrors.length)) === 0);
  await ctx.close();
}

/* A promotion choice cannot cross a change of game, even if the side to move is still White. */
async function scenario10() {
  const errs = [];
  const { ctx, A, B } = await pair(errs);
  const openChoice = async (black) => {
    for (const [p, from, to] of [[A, 'a2', 'a4'], [black, 'b7', 'b5'], [A, 'a4', 'b5'], [black, 'b8', 'c6'], [A, 'b5', 'b6'], [black, 'a7', 'a6']]) {
      await p.waitForSelector('#sq-' + from + '.own');
      await clickMove(p, from, to);
    }
    await A.waitForSelector('#sq-b6.own');
    await usePower(A, 'b6', 'b8');
    await A.waitForSelector('#promo-Q');
  };
  await A.click('#btn-mode'); await A.click('#mo-local'); await A.click('#start-local');
  await openChoice(A);
  const { code } = await createGame(A, 'Ada', true);
  check('creating an online game discards the old promotion', await A.isHidden('#promo') && (await pageBoard(A)) === E.newGame().b);
  await joinGame(B, 'Bo', code);
  await B.waitForSelector('#dlg-mode', { state: 'hidden' });
  await openChoice(B);
  await A.click('#btn-mode'); await A.click('#on-leave');
  check('the host is warned that only this browser can come back to the seat', /host seat\. You can come back to it from this browser/.test(await A.textContent('#dc-text')));
  await A.click('#dc-cancel');
  check('Keep playing retains the pending choice', await A.isVisible('#promo-Q'));
  await A.click('#btn-new'); await A.click('#dc-ok');
  check('the new game closes the picker and gives White to the guest', await A.isHidden('#promo') && await waitBoard(B, E.newGame().b) && (await panelNames(B)).bottomSide === 'w');
  await clickMove(B, 'e2', 'e4');
  const start = E.newGame();
  check('only the guest’s first move is on the new board', await waitBoard(A, E.apply(start, findAction(start, 'move', 'e2', 'e4')).b));
  check('no page/console errors in scenario 10', errs.length === 0, errs.slice(0, 5));
  await ctx.close();
}

/* ======================================================================
   Scenario 11: the Tutorial button over an online game nobody has moved in yet
   ====================================================================== */
async function scenario11() {
  const errs = [];
  const { ctx, A, B } = await pair(errs);
  const { code } = await createGame(A, 'Ada');
  const own = () => A.evaluate((k) => JSON.parse(sessionStorage.getItem(k)), KEY); // (both pages share localStorage)
  await A.click('#btn-learn');
  check('a host waiting for a friend is asked before the tutorial takes the game\'s place', await A.isVisible('#dlg-confirm') && await A.isHidden('#story') && (await A.textContent('#dc-title')) === 'Leave game ' + code + '?');
  await A.click('#dc-cancel');
  check('Keep playing keeps the code up', /Share code/.test(await statusLine(A)) && (await own()).online.code === code);
  await joinGame(B, 'Bo', code);
  check('so the friend can still join', await until(A, () => /Playing Bo \(online\)/.test(document.getElementById('st-sub').textContent), null, 5000), await statusLine(A));
  await A.click('#btn-learn');
  check('asked again with a friend there and no move made', await A.isVisible('#dlg-confirm') && await A.isHidden('#story'));
  await A.click('#dc-ok');
  check('Start the tutorial leaves the game and opens part 1', await A.isVisible('#story') && await A.isHidden('#dlg-mode') && (await own()).mode === 'story' && (await own()).story.kept === null);
  check('no page/console errors in scenario 11', errs.length === 0, errs.slice(0, 5));
  await ctx.close();
}

/* ---------------- main ---------------- */
(async () => {
  const t0 = Date.now();
  browser = await chromium.launch();
  const all = [
    [1, 'Online: full two-page flow', scenario1],
    [2, 'Online: two tabs of one browser, reload one tab', scenario2],
    [3, 'Online: garbage presence from a third peer', scenario3],
    [4, 'Persistence: bot game survives reload', scenario4],
    [5, 'Persistence: localStorage throws', scenario5],
    [6, 'Persistence: claude.hot snapshot/ready', scenario6],
    [7, 'No window.claude / no room', scenario7],
    [8, 'Online: host as Black, unknown code, rename; corrupt saves', scenario8],
    [9, 'Online: a friend on another page version', scenario9],
    [10, 'Online: promotion pending across Create and New game', scenario10],
    [11, 'Online: Tutorial asks before it leaves a game', scenario11]
  ];
  for (const [n, name, fn] of all) {
    if (ONLY.length && !ONLY.includes(n)) continue;
    scen = n + '. ' + name;
    console.log('\n== ' + scen);
    try { await fn(); } catch (e) { check('scenario ran to completion', false, String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')); }
  }
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log('\n' + (results.length - failed.length) + ' passed, ' + failed.length + ' failed (' + ((Date.now() - t0) / 1000).toFixed(1) + 's)');
  if (failed.length) { console.log('Failures:'); for (const f of failed) console.log('  [' + f.scen + '] ' + f.name); }
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
