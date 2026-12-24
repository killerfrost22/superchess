/* Online play on the LIVE GitHub Pages deployment (https://killerfrost22.github.io/superchess/) through the real relay over
   the public MQTT brokers (SPEC §4 "Relay"). Opt-in: it needs the network and public brokers, so `npm test` does NOT run it.

   - First compares the deployed index.html with the local build (sha-256) and probes each relay broker from Node (MQTT
     CONNECT over a WebSocket), so a stale deployment or a broker outage is reported before any page is opened.
   - The host plays in Chromium, the guest in WebKit, a third viewer in another Chromium context: separate storage each.
   - A game: create, join with the code, moves and two powers (Charge, Leap) both ways; after every action both pages hold
     the same saved game (`powerchess.v1`) and board; the side not to move can't act; the guest reloads mid-game and keeps
     its seat; a third page with the code only watches; a resignation shows the same result on both pages; a rematch
     swaps the colours exactly once. Prints the delay of every action from one page to the other (median and max).

   Usage: node tests/live-relay.js      (LIVE_URL=... to point it at another http(s) copy of the page)
   Exit code 0 = all checks passed, 1 = a check failed, 2 = environment failure (site or every broker unreachable). */
'use strict';
const playwright = require('playwright');
const { SEEN_INTRO } = require('./browser');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const PowerChess = require('../engine.js');

const E = PowerChess();
const LIVE = process.env.LIVE_URL || 'https://killerfrost22.github.io/superchess/';
const LOCAL = path.resolve(__dirname, '../index.html');
const HOP = 20000; // one message from one page to the other through a public broker
const SUFFIX = crypto.randomBytes(3).toString('hex');
const HN = 'QA-' + SUFFIX + '-H', GN = 'QA-' + SUFFIX + '-G', WN = 'QA-' + SUFFIX + '-W'; // host, guest, watcher
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/* ---------------- harness ---------------- */
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  console.log((ok ? '  PASS ' : '  FAIL ') + name + (!ok && detail !== undefined ? '  -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''));
  return !!ok;
}
const info = (s) => console.log('  .... ' + s);
async function until(page, fn, arg, ms) {
  try { await page.waitForFunction(fn, arg, { timeout: ms || HOP, polling: 50 }); return true; } catch (e) { return false; }
}
const txt = (page, sel) => page.evaluate((s) => { const el = document.querySelector(s); return el ? el.textContent.replace(/\s+/g, ' ').trim() : null; }, sel);
const statusLine = async (page) => (await txt(page, '#st-msg')) + ' | ' + (await txt(page, '#st-sub'));
const stMsg = (page) => txt(page, '#st-msg');
const bottomSide = (page) => page.evaluate(() => document.getElementById('panel-bottom').dataset.side);
// the board as the 64-character engine string, read from the squares' aria-labels ("e4, white knight")
function boardIn() {
  const L = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k' };
  let s = '';
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    const el = document.getElementById('sq-' + 'abcdefgh'[f] + (r + 1));
    if (!el) return null;
    const part = el.getAttribute('aria-label').split(', ')[1];
    if (part === 'empty') s += '.'; else { const [c, p] = part.split(' '); s += c === 'white' ? L[p].toUpperCase() : L[p]; }
  }
  return s;
}
const pageBoard = (page) => page.evaluate(boardIn);
// resolves with the page's own clock (Date.now()) when its board first shows `want`, or 0 after `ms`
async function boardAt(page, want, ms) {
  try {
    const h = await page.waitForFunction(new Function('want', 'const b = (' + boardIn.toString() + ')(); return b === want && Date.now();'), want, { timeout: ms || HOP, polling: 25 });
    return await h.jsonValue();
  } catch (e) { return 0; }
}
// the game this tab saved (sessionStorage `powerchess.v1`, the copy a reload resumes from)
const savedGame = (page) => page.evaluate(() => {
  try {
    const d = JSON.parse(sessionStorage.getItem('powerchess.v1'));
    const o = d.online || {};
    return { mode: d.mode, st: d.history[d.history.length - 1], code: o.code, role: o.role, side: o.side, g: o.g, s: o.s, key: o.key };
  } catch (e) { return null; }
});
const pane = (page) => page.evaluate(() => {
  const t = (id) => { const el = document.getElementById(id); return el ? el.textContent.replace(/\s+/g, ' ').trim() : ''; };
  return { room: t('on-room'), roomErr: t('on-room-err'), db: t('on-db'), dbErr: t('on-db-err'), msg: t('on-msg'), err: t('on-err'), wait: t('on-wait') };
});
async function diag(label, pages) {
  console.log('  ---- diagnostics: ' + label);
  for (const [tag, p] of pages) {
    try {
      const pn = await pane(p);
      console.log('       ' + tag + ' status: ' + (await statusLine(p)));
      console.log('       ' + tag + ' live room: ' + pn.room + (pn.roomErr ? ' (' + pn.roomErr + ')' : '') + ' · saved games: ' + pn.db + (pn.dbErr ? ' (' + pn.dbErr + ')' : '') +
        (pn.err ? ' · error: ' + pn.err : '') + (pn.wait ? ' · ' + pn.wait : ''));
    } catch (e) { console.log('       ' + tag + ': page unreadable: ' + e.message); }
  }
  for (const [tag, list] of Object.entries(consoleLog)) for (const l of list.slice(-4)) console.log('       ' + tag + ' console: ' + l);
}
const pageErrors = {}, consoleLog = {};
function watch(page, tag) {
  pageErrors[tag] = pageErrors[tag] || []; consoleLog[tag] = consoleLog[tag] || [];
  page.on('pageerror', (e) => pageErrors[tag].push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') consoleLog[tag].push(m.text()); });
}
function act(state, t, from, to) {
  const f = E.sq(from), x = E.sq(to);
  const a = E.legalActions(state).find((y) => y.t === t && y.from === f && (y.to === x || y.target === x));
  if (!a) throw new Error('test bug: no legal ' + t + ' ' + from + '-' + to);
  return a;
}
const canon = (enc) => { try { return JSON.stringify(E.decode(enc)); } catch (e) { return 'undecodable'; } };
const brief = (s) => s && { b: s.b, turn: s.turn, pw: s.pw, ply: s.ply, end: s.end };
async function openOnline(page) {
  if (await page.evaluate(() => document.getElementById('dlg-mode').hidden)) await page.click('#btn-mode');
  await page.click('#mo-online');
}

/* ---------------- before any page: the deployed build and the brokers ---------------- */
async function fetchLive() {
  const ctl = new AbortController();
  const tm = setTimeout(() => ctl.abort(), 30000);
  try {
    const r = await fetch(LIVE, { cache: 'no-store', signal: ctl.signal });
    return { status: r.status, body: Buffer.from(await r.arrayBuffer()) };
  } finally { clearTimeout(tm); }
}
// the page's own RELAY list: [{ url, user, pass }]
function relayOf(html) {
  const m = /const RELAY = \[([\s\S]*?)\];/.exec(html);
  if (!m) return [];
  return [...m[1].matchAll(/\{\s*url:\s*'([^']+)'(?:,\s*user:\s*'([^']*)',\s*pass:\s*'([^']*)')?/g)].map((x) => ({ url: x[1], user: x[2], pass: x[3] }));
}
// MQTT 3.1.1 CONNECT over a WebSocket; resolves { ok, ms, why }
function probe(b, ms) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    let done = false, ws;
    const end = (ok, why) => { if (done) return; done = true; clearTimeout(tm); try { ws.close(); } catch (e) { /* closed */ } resolve({ ok, ms: Date.now() - t0, why }); };
    const tm = setTimeout(() => end(false, 'no CONNACK within ' + ms / 1000 + ' s'), ms);
    const utf = (s) => { const x = Buffer.from(s, 'utf8'); return Buffer.concat([Buffer.from([x.length >> 8, x.length & 255]), x]); };
    const body = Buffer.concat([utf('MQTT'), Buffer.from([4, 2 | (b.user ? 0xc0 : 0), 0, 30]), utf('pcqa' + SUFFIX + Math.random().toString(36).slice(2, 8)),
      ...(b.user ? [utf(b.user), utf(b.pass || '')] : [])]);
    const pkt = Buffer.concat([Buffer.from([0x10, body.length]), body]);
    try { ws = new WebSocket(b.url, 'mqtt'); } catch (e) { end(false, e.message); return; }
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => ws.send(pkt);
    ws.onmessage = (ev) => {
      const d = new Uint8Array(ev.data);
      if (d[0] === 0x20) end(d[3] === 0, d[3] === 0 ? '' : 'CONNACK refused, return code ' + d[3]);
    };
    ws.onerror = (ev) => end(false, 'WebSocket error' + (ev && ev.message ? ': ' + ev.message : ''));
    ws.onclose = (ev) => end(false, 'closed before CONNACK (code ' + ev.code + ')');
  });
}

/* ---------------- the online game ---------------- */
const lat = []; // { what, ms }
let H, G, W, code = '';
let exp = E.newGame(), S = 0, GAME = 1; // the expected state, the action counter s and the game counter g

// one action on `actor` (the other page must follow): kind 'move' | a power; returns true when the other page shows it
async function step(label, actor, recv, kind, from, to) {
  const a = act(exp, kind, from, to);
  const next = E.apply(exp, a);
  const seen = boardAt(recv.page, next.b, HOP);
  let t0;
  if (kind === 'move') { await actor.page.click('#sq-' + from); t0 = Date.now(); await actor.page.click('#sq-' + to); } else {
    await actor.page.click('#sq-' + from);
    await actor.page.click('#btn-use');
    t0 = Date.now();
    await actor.page.click('#sq-' + to);
  }
  const t1 = await seen;
  exp = next; S += 1;
  const what = label + ' (' + actor.br + ' → ' + recv.br + ')';
  if (!check(label + ': ' + recv.tag + ' sees it within ' + HOP / 1000 + ' s', t1 > 0, await pageBoard(recv.page))) {
    await diag(label, [[actor.tag, actor.page], [recv.tag, recv.page]]);
    return false;
  }
  lat.push({ what, ms: Math.max(0, t1 - t0) });
  info('delay ' + what + ': ' + Math.max(0, t1 - t0) + ' ms');
  await agree(label);
  check(label + ': ' + recv.tag + ' "Your move", ' + actor.tag + ' "Waiting for ' + recv.name + '"',
    await until(recv.page, () => /^(Check — your move|Your move)$/.test(document.getElementById('st-msg').textContent), null, 5000) &&
    await until(actor.page, (n) => document.getElementById('st-msg').textContent === 'Waiting for ' + n, recv.name, 5000),
    [await statusLine(recv.page), await statusLine(actor.page)]);
  return true;
}
// both pages hold the same saved game and board, equal to the expected one
async function agree(label) {
  // the actor saves at once, the other page as it adopts: give both a moment to reach s
  await until(H.page, (s) => { try { return JSON.parse(sessionStorage.getItem('powerchess.v1')).online.s === s; } catch (e) { return false; } }, S, 5000);
  await until(G.page, (s) => { try { return JSON.parse(sessionStorage.getItem('powerchess.v1')).online.s === s; } catch (e) { return false; } }, S, 5000);
  const h = await savedGame(H.page), g = await savedGame(G.page);
  const ok = h && g && h.mode === 'online' && g.mode === 'online' && h.code === code && g.code === code && h.g === GAME && g.g === GAME &&
    h.s === S && g.s === S && h.role === 'host' && g.role === 'guest' && h.side && g.side && h.side !== g.side && canon(h.st) === canon(g.st);
  check(label + ': both pages saved the same game (code, g:' + GAME + ', s:' + S + ', state; opposite sides)', ok,
    [h && { g: h.g, s: h.s, side: h.side }, g && { g: g.g, s: g.s, side: g.side }, h && canon(h.st) === canon(g && g.st)]);
  const sv = h && E.decode(h.st);
  check(label + ': the saved state is the expected one (board, turn, power, ply, result)',
    !!sv && JSON.stringify(brief(sv)) === JSON.stringify(brief(exp)), [brief(sv), brief(exp)]);
  const bh = await pageBoard(H.page), bg = await pageBoard(G.page);
  check(label + ': both boards show it', bh === exp.b && bg === exp.b, [bh, bg]);
}
// the page not to move clicks one of its pieces and a legal-looking square: nothing happens on either page
async function cantAct(label, idle, other, from, to) {
  const before = [await savedGame(idle.page), await savedGame(other.page)];
  await idle.page.click('#sq-' + from);
  const fl = await idle.page.evaluate(() => { const m = document.getElementById('st-msg'); return m.classList.contains('flash') ? m.textContent : ''; });
  await idle.page.click('#sq-' + to);
  check(label + ': ' + idle.tag + ' (' + idle.br + ') clicking ' + from + '-' + to + ' out of turn is told "Waiting for ' + other.name + '"', fl === 'Waiting for ' + other.name, fl);
  await wait(2500);
  const after = [await savedGame(idle.page), await savedGame(other.page)];
  check(label + ': … and neither board nor saved game changes', (await pageBoard(idle.page)) === exp.b && (await pageBoard(other.page)) === exp.b &&
    after.every((x, i) => x && before[i] && x.s === before[i].s && x.st === before[i].st), after.map((x) => x && x.s));
}

async function run(browsers) {
  const ctxH = await browsers.chromium.newContext(), ctxG = await browsers.webkit.newContext(), ctxW = await browsers.chromium.newContext();
  for (const c of [ctxH, ctxG, ctxW]) await c.addInitScript(SEEN_INTRO);
  H = { tag: 'host', name: HN, br: 'Chromium', page: await ctxH.newPage() };
  G = { tag: 'guest', name: GN, br: 'WebKit', page: await ctxG.newPage() };
  W = { tag: 'watcher', name: WN, br: 'Chromium', page: await ctxW.newPage() };
  for (const p of [H, G, W]) watch(p.page, p.tag);
  const both = () => [[H.tag, H.page], [G.tag, G.page]];

  const served = {};
  for (const p of [H, G]) {
    const r = await p.page.goto(LIVE, { timeout: 60000 });
    served[p.br] = sha(await r.body());
  }
  info('page bytes served to Chromium ' + served.Chromium.slice(0, 12) + ', WebKit ' + served.WebKit.slice(0, 12));
  check('Chromium and WebKit got the same page as the build check', served.Chromium === liveHash && served.WebKit === liveHash, served);

  /* create and join */
  await openOnline(H.page);
  await H.page.fill('#opt-name', HN);
  const tc = Date.now();
  await H.page.click('#on-create');
  const made = await until(H.page, () => !document.getElementById('on-live').hidden, null, 2 * HOP);
  code = made ? await txt(H.page, '#on-code') : '';
  if (!check('host (Chromium) creates a game with a valid code', /^[ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/.test(code), code)) { await diag('create', [[H.tag, H.page]]); return; }
  info('code ' + code + ', created in ' + (Date.now() - tc) + ' ms; host pane: ' + JSON.stringify(await pane(H.page)));
  await H.page.click('#on-done');

  await openOnline(G.page);
  await G.page.fill('#opt-name', GN);
  await G.page.fill('#opt-code', code);
  const tj = Date.now();
  await G.page.click('#on-join');
  const seated = await until(G.page, (n) => document.getElementById('dlg-mode').hidden && document.getElementById('st-msg').textContent === 'Waiting for ' + n, HN, 2 * HOP);
  if (!check('guest (WebKit) joins with the code: dialog closes, "Waiting for ' + HN + '"', seated, await statusLine(G.page))) { await diag('join', both()); return; }
  info('guest seated in ' + (Date.now() - tj) + ' ms');
  check('guest plays Black (board flipped), host White', (await bottomSide(G.page)) === 'b' && (await bottomSide(H.page)) === 'w', [await bottomSide(G.page), await bottomSide(H.page)]);
  check('host sees the guest\'s name and "Your move"', await until(H.page, (n) => document.querySelector('#panel-top .pn').textContent === n &&
    document.getElementById('st-msg').textContent === 'Your move' && document.getElementById('st-sub').textContent.startsWith('Playing ' + n + ' (online)'), GN, HOP), await statusLine(H.page));
  await agree('seated');

  /* the game: 1. e3 d6 2. Charge e3–e5 Leap Nb8×e5 3. d4 (guest reloads) Nc6 4. Leap Ng1–f3–g5 */
  if (!await step('1. e3', H, G, 'move', 'e2', 'e3')) return;
  await cantAct('1. e3', H, G, 'd2', 'd4');
  if (!await step('1... d6', G, H, 'move', 'd7', 'd6')) return;
  await cantAct('1... d6', G, H, 'e7', 'e5');
  if (!await step('2. Charge e3–e5', H, G, 'charge', 'e3', 'e5')) return;
  check('2. Charge: White paid 1 (power 1), Black has 2', exp.pw.w === 1 && exp.pw.b === 2 && (await txt(G.page, '#panel-top .pv')) === '1' && (await txt(H.page, '#panel-top .pv')) === '2',
    [await txt(G.page, '#panel-top .pv'), await txt(H.page, '#panel-top .pv')]);
  if (!await step('2... Leap Nb8×e5', G, H, 'leap', 'b8', 'e5')) return;
  check('2... Leap: Black paid 2 and gained 1 for the capture (power 1); White\'s pawn is captured on both pages',
    exp.pw.b === 1 && exp.caps.b === 'P' && (await txt(H.page, '#panel-top .pv')) === '1' && (await txt(G.page, '#panel-bottom .pv')) === '1',
    [await txt(H.page, '#panel-top .pv'), await txt(G.page, '#panel-bottom .pv')]);
  if (!await step('3. d4', H, G, 'move', 'd2', 'd4')) return;

  /* the guest reloads mid-game: same seat, same game, its move */
  const tr = Date.now();
  await G.page.reload({ timeout: 60000 });
  const back = await until(G.page, (n) => document.getElementById('panel-bottom').dataset.side === 'b' && document.getElementById('st-msg').textContent === 'Your move' &&
    document.getElementById('st-sub').textContent.startsWith('Playing ' + n), HN, 2 * HOP);
  check('guest reload: keeps its Black seat, the board and "Your move · Playing ' + HN + '"', back && (await pageBoard(G.page)) === exp.b, await statusLine(G.page));
  info('guest back in play ' + (Date.now() - tr) + ' ms after the reload');
  const gs = await savedGame(G.page);
  check('guest reload: the saved seat is still the guest of ' + code + ' at s:' + S, gs && gs.role === 'guest' && gs.code === code && gs.side === 'b' && gs.s === S && gs.g === GAME, gs && { role: gs.role, code: gs.code, side: gs.side, s: gs.s });
  if (!back) { await diag('reload', both()); return; }
  if (!await step('3... Nc6 (after the reload)', G, H, 'move', 'e5', 'c6')) return;
  if (!await step('4. Leap Ng1–f3–g5', H, G, 'leap', 'g1', 'g5')) return;

  /* a third page with the code only watches */
  await W.page.goto(LIVE, { timeout: 60000 });
  await openOnline(W.page);
  await W.page.fill('#opt-name', WN);
  await W.page.fill('#opt-code', code);
  await W.page.click('#on-join');
  const full = 'Game ' + code + ' already has two players';
  const told = await until(W.page, (m) => document.getElementById('st-msg').textContent === m, full, 2 * HOP);
  check('watcher (Chromium) entering the code is told "' + full + '"', told, await statusLine(W.page));
  if (!told) await diag('watcher', [[W.tag, W.page]]);
  if (await W.page.evaluate(() => !document.getElementById('dlg-mode').hidden)) await W.page.keyboard.press('Escape');
  const wb = await pageBoard(W.page), before = [await savedGame(H.page), await savedGame(G.page)];
  await W.page.click('#sq-e2');
  const wf = await W.page.evaluate(() => { const m = document.getElementById('st-msg'); return m.classList.contains('flash') ? m.textContent : ''; });
  await W.page.click('#sq-e4');
  await W.page.click('#sq-c7');
  await W.page.click('#sq-c5');
  check('watcher: clicking a move says "Waiting to join the game"', wf === 'Waiting to join the game', wf);
  await wait(4000);
  const ws = await savedGame(W.page);
  check('watcher: its clicks change nothing on its board, and it holds no seat', (await pageBoard(W.page)) === wb && ws && !ws.side, ws && { side: ws.side, s: ws.s });
  const after = [await savedGame(H.page), await savedGame(G.page)];
  check('watcher: the players\' boards and saved games are untouched', (await pageBoard(H.page)) === exp.b && (await pageBoard(G.page)) === exp.b &&
    after.every((x, i) => x && x.s === before[i].s && x.st === before[i].st), after.map((x) => x && x.s));
  check('watcher: the host still plays the guest (name, "Playing ' + GN + ' (online)")', (await txt(H.page, '#panel-top .pn')) === GN &&
    (await txt(H.page, '#st-sub')).startsWith('Playing ' + GN + ' (online)'), await statusLine(H.page));
  await ctxW.close();

  /* the guest resigns: both pages show the same result */
  if (!await step('4... a6', G, H, 'move', 'a7', 'a6')) return;
  const resignSeen = until(H.page, (n) => document.getElementById('st-msg').textContent === n + ' resigned — you win', GN, HOP);
  await G.page.click('#btn-resign');
  const t0 = Date.now();
  await G.page.click('#dc-ok');
  const rs = await resignSeen;
  if (rs) { lat.push({ what: 'resign (WebKit → Chromium)', ms: Date.now() - t0 }); info('delay resign (WebKit → Chromium): ' + (Date.now() - t0) + ' ms (polled from Node)'); }
  exp = E.resign(exp, 'b'); S += 1;
  check('resign: host "' + GN + ' resigned — you win", guest "You resigned — ' + HN + ' wins"', rs &&
    await until(G.page, (n) => document.getElementById('st-msg').textContent === 'You resigned — ' + n + ' wins', HN, 5000), [await statusLine(H.page), await statusLine(G.page)]);
  if (!rs) { await diag('resign', both()); return; }
  await agree('resign');
  const hEnd = E.decode((await savedGame(H.page)).st).end, gEnd = E.decode((await savedGame(G.page)).st).end;
  check('resign: both saved games end 1-0 by resignation', hEnd && gEnd && hEnd.result === '1-0' && gEnd.result === '1-0' && hEnd.reason === 'resign' && gEnd.reason === 'resign', [hEnd, gEnd]);
  check('resign: both pages offer "Rematch"', (await H.page.isVisible('#btn-again')) && (await G.page.isVisible('#btn-again')) &&
    (await txt(H.page, '#btn-again')) === 'Rematch' && (await txt(G.page, '#btn-again')) === 'Rematch');

  /* rematch from the host: the colours swap exactly once */
  const start = E.newGame().b;
  const newSeen = boardAt(G.page, start, HOP);
  const tm = Date.now();
  await H.page.click('#btn-again');
  const tn = await newSeen;
  GAME = 2; S = 0; exp = E.newGame();
  if (!check('rematch: the guest gets the new game', tn > 0, await statusLine(G.page))) { await diag('rematch', both()); return; }
  lat.push({ what: 'rematch (Chromium → WebKit)', ms: Math.max(0, tn - tm) });
  info('delay rematch (Chromium → WebKit): ' + Math.max(0, tn - tm) + ' ms');
  check('rematch: the guest plays White now, "Your move", told "A new game started — you play White now"',
    await until(G.page, () => document.getElementById('panel-bottom').dataset.side === 'w' && document.getElementById('st-msg').textContent === 'Your move' &&
      document.getElementById('st-sub').textContent.startsWith('A new game started — you play White now'), null, 5000), await statusLine(G.page));
  check('rematch: the host plays Black now, "Waiting for ' + GN + '"', (await bottomSide(H.page)) === 'b' && (await stMsg(H.page)) === 'Waiting for ' + GN, await statusLine(H.page));
  await agree('rematch');
  await wait(5000); // presence repeats and the saved game arrives again: nothing may swap the colours back
  const hs2 = await savedGame(H.page), gs2 = await savedGame(G.page);
  check('rematch: 5 s later the colours are still swapped exactly once (host b, guest w, g:2 on both)',
    hs2.side === 'b' && gs2.side === 'w' && hs2.g === 2 && gs2.g === 2 && (await bottomSide(H.page)) === 'b' && (await bottomSide(G.page)) === 'w',
    [hs2 && { side: hs2.side, g: hs2.g, s: hs2.s }, gs2 && { side: gs2.side, g: gs2.g, s: gs2.s }]);
  if (!await step('rematch 1. e4', G, H, 'move', 'e2', 'e4')) return;
  await step('rematch 1... e5', H, G, 'move', 'e7', 'e5');
}

let liveHash = '';
(async () => {
  console.log('Live relay run against ' + LIVE + ' · players ' + HN + ' (host, Chromium), ' + GN + ' (guest, WebKit), ' + WN + ' (watcher, Chromium)');
  console.log('== build check');
  let live;
  try { live = await fetchLive(); } catch (e) {
    console.log('ENVIRONMENT FAILURE: ' + LIVE + ' unreachable: ' + (e.cause && e.cause.message || e.message));
    process.exit(2);
  }
  if (live.status !== 200) { console.log('ENVIRONMENT FAILURE: ' + LIVE + ' answered HTTP ' + live.status); process.exit(2); }
  liveHash = sha(live.body);
  const local = fs.readFileSync(LOCAL), localHash = sha(local);
  info('live  index.html ' + live.body.length + ' bytes, sha256 ' + liveHash);
  info('local index.html ' + local.length + ' bytes, sha256 ' + localHash);
  check('the live site serves the same index.html as the local build', liveHash === localHash,
    'live ' + liveHash.slice(0, 12) + ' (' + live.body.length + ' B) vs local ' + localHash.slice(0, 12) + ' (' + local.length + ' B): the run tests the live build; the local checkout differs from what is deployed');

  console.log('== brokers');
  const relay = relayOf(live.body.toString('utf8'));
  if (!check('the live page lists its relay brokers', relay.length > 0, 'no RELAY list found in the live page')) process.exit(2);
  const probes = await Promise.all(relay.map((b) => probe(b, HOP)));
  relay.forEach((b, i) => info(b.url + ': ' + (probes[i].ok ? 'reachable, CONNACK in ' + probes[i].ms + ' ms' : 'UNREACHABLE: ' + probes[i].why)));
  if (!probes.some((p) => p.ok)) {
    console.log('ENVIRONMENT FAILURE: no relay broker answered from this machine, so the pages cannot meet. Not a defect of the page.');
    process.exit(2);
  }
  if (!probes.every((p) => p.ok)) info('one broker is down: the pages should still meet on the other (SPEC §4 "Relay")');

  console.log('== game');
  const browsers = {};
  try {
    browsers.chromium = await playwright.chromium.launch();
    browsers.webkit = await playwright.webkit.launch();
    await run(browsers);
  } catch (e) {
    check('no harness exception', false, String(e && e.stack || e));
    if (H && G) await diag('exception', [[H.tag, H.page], [G.tag, G.page]]);
  } finally {
    for (const [tag, errs] of Object.entries(pageErrors)) check(tag + ': no uncaught page errors', errs.length === 0, errs.slice(0, 4));
    for (const b of Object.values(browsers)) await b.close().catch(() => {});
  }

  if (lat.length) {
    const ms = lat.map((x) => x.ms).sort((a, b) => a - b);
    const med = ms.length % 2 ? ms[(ms.length - 1) / 2] : Math.round((ms[ms.length / 2 - 1] + ms[ms.length / 2]) / 2);
    const worst = lat.reduce((a, b) => (b.ms > a.ms ? b : a));
    console.log('\nDelay page to page over the live relay, ' + ms.length + ' actions: median ' + med + ' ms, max ' + worst.ms + ' ms (' + worst.what + ')');
  }
  const failed = results.filter((r) => !r.ok);
  console.log('\n' + (results.length - failed.length) + ' passed, ' + failed.length + ' failed');
  process.exit(failed.length ? 1 : 0);
})();
