/* Online play from a web server (GitHub Pages): with no window.claude, an http(s) page gets the live room and saved games
   from the relay (SPEC §4 "Relay"), MQTT over WebSockets to public brokers. Each page loads the built index.html over http
   from a local server in its own browser context, and every WebSocket is routed (Playwright routeWebSocket) to in-process
   fake MQTT brokers, one per relay broker, so nothing reaches the network. The brokers answer with different delays, so
   the copies of each message arrive in a different order through each.
   Usage: node tests/online-relay.js      ONLY=play,split to run some cases. Exit code 0 = all checks passed. */
'use strict';
const { chromium } = require('playwright');
const { SEEN_INTRO } = require('./browser');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const PowerChess = require('../engine.js');

const E = PowerChess();
const FILE = path.resolve(process.env.PAGE || path.resolve(__dirname, '../index.html'));
const ONLY = (process.env.ONLY || '').split(',').filter(Boolean);
const HOSTS = ['broker.hivemq.com:8884', 'public.cloud.shiftr.io']; // the page's RELAY brokers
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- harness ---------------- */
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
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
const statusLine = async (page) => (await txt(page, '#st-msg')) + ' | ' + (await txt(page, '#st-sub'));
// an element's text if a player can see it: not hidden, rendered, and inside the window ('' otherwise)
const shown = (page, sel) => page.evaluate((s) => {
  const el = document.querySelector(s);
  if (!el || el.closest('[hidden]') || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return '';
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight ? el.textContent.replace(/\s+/g, ' ').trim() : '';
}, sel);
const hostSaid = (code) => 'You already play game ' + code + ' in another tab of this browser. The link is for your friend; if they use this browser too, they can type the code.';
// until no tab holds or asks for the seat lock `name`, as the page itself checks (seatInUse: held and pending, the exact
// name). Polled from Node: waitForFunction doesn't wait for an async predicate's promise, which is always truthy.
async function lockGone(page, name) {
  const t0 = Date.now();
  let busy = true;
  while (busy && Date.now() - t0 < 10000) {
    busy = await page.evaluate(async (n) => { const q = await navigator.locks.query(); return q.held.concat(q.pending).some((l) => l.name === n); }, name);
    if (busy) await wait(100);
  }
  return check('the dead tab\'s seat lock is let go of within 10 s', !busy);
}
// the online pane's help line, if it shows ('' when hidden)
const helpShown = (page) => page.evaluate(() => { const el = document.getElementById('on-help'); return el.closest('[hidden]') ? '' : el.textContent; });
const pane = (page) => page.evaluate(() => {
  const t = (id) => { const el = document.getElementById(id); return el ? el.textContent.replace(/\s+/g, ' ').trim() : ''; };
  return { unavail: document.getElementById('on-unavail').hidden ? '' : t('on-unavail'), msg: document.getElementById('on-live').hidden ? '' : t('on-msg'), room: t('on-room'), db: t('on-db') };
});
async function pageBoard(page) {
  return page.evaluate(() => {
    const L = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k' };
    let b = '';
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
      const el = document.getElementById('sq-' + 'abcdefgh'[f] + (r + 1));
      if (!el) return null;
      const part = el.getAttribute('aria-label').split(', ')[1];
      if (part === 'empty') b += '.'; else { const [c, p] = part.split(' '); b += c === 'white' ? L[p].toUpperCase() : L[p]; }
    }
    return b;
  });
}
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
const topName = (page) => txt(page, '#panel-top .pn');
const bottomSide = (page) => page.evaluate(() => document.getElementById('panel-bottom').dataset.side);
function act(state, t, from, to) {
  const f = E.sq(from), x = E.sq(to);
  const a = E.legalActions(state).find((y) => y.t === t && y.from === f && (y.to === x || y.target === x));
  if (!a) throw new Error('test bug: no legal ' + t + ' ' + from + '-' + to);
  return a;
}
async function clickMove(page, from, to) { await page.click('#sq-' + from); await page.click('#sq-' + to); }
async function usePower(page, from, target) { await page.click('#sq-' + from); await page.click('#btn-use'); await page.click('#sq-' + target); }
async function openOnline(page) {
  if (await page.evaluate(() => document.getElementById('dlg-mode').hidden)) await page.click('#btn-mode');
  await page.click('#mo-online');
}
async function create(A, name) {
  await openOnline(A);
  await A.fill('#opt-name', name);
  await A.click('#on-create');
  const ok = await until(A, () => !document.getElementById('on-live').hidden, null, 12000);
  return ok ? (await txt(A, '#on-code')) : '';
}
async function join(B, name, code) {
  await openOnline(B);
  await B.fill('#opt-name', name);
  await B.fill('#opt-code', code);
  await B.click('#on-join');
  return until(B, () => document.getElementById('dlg-mode').hidden && document.getElementById('st-msg').textContent === 'Waiting for Ada', null, 12000);
}
function noErrors(errs, label) { check(label + ': no page/console errors', errs.length === 0, errs.slice(0, 4)); }

/* ---------------- fake MQTT 3.1.1 brokers: exact-topic subscriptions, retained messages, QoS 0 and 1 ---------------- */
function frame(h, ...parts) {
  const body = Buffer.concat(parts.map((p) => Buffer.from(p)));
  const len = [];
  let x = body.length;
  do { let d = x % 128; x = Math.floor(x / 128); if (x) d |= 128; len.push(d); } while (x);
  return Buffer.concat([Buffer.from([h, ...len]), body]);
}
const utf = (s) => { const b = Buffer.from(s, 'utf8'); return Buffer.concat([Buffer.from([b.length >> 8, b.length & 255]), b]); };
class Broker {
  constructor(host, latency) {
    this.host = host; this.latency = latency;
    this.conns = new Set(); this.retained = new Map(); this.blocked = new Set(); this.dials = {};
  }
  attach(ws, who) {
    this.dials[who] = (this.dials[who] || 0) + 1;
    if (this.blocked.has(who)) { ws.close().catch(() => {}); return; } // out of reach for this page
    const c = { ws, who, subs: new Set(), buf: Buffer.alloc(0), open: true };
    this.conns.add(c);
    ws.onMessage((m) => { if (c.open && !c.muted) this.data(c, Buffer.isBuffer(m) ? m : Buffer.from(m)); });
    ws.onClose(() => { c.open = false; this.conns.delete(c); });
  }
  send(c, buf) { setTimeout(() => { if (c.open && !c.muted) c.ws.send(buf); }, this.latency); }
  data(c, chunk) {
    const b = Buffer.concat([c.buf, chunk]);
    let i = 0;
    for (;;) {
      let n = 0, mul = 1, j = i + 1, done = false;
      while (j < b.length && j - i <= 4) { const d = b[j++]; n += (d & 127) * mul; mul *= 128; if (d < 128) { done = true; break; } }
      if (!done || b.length - j < n) break;
      this.packet(c, b[i], b.subarray(j, j + n));
      i = j + n;
    }
    c.buf = Buffer.from(b.subarray(i));
  }
  packet(c, h, body) {
    const type = h >> 4;
    if (type === 1) this.send(c, Buffer.from([0x20, 2, 0, 0])); // CONNECT -> CONNACK
    else if (type === 8) { // SUBSCRIBE -> SUBACK, then each topic's retained message
      const topics = [];
      for (let o = 2; o < body.length;) { const l = body.readUInt16BE(o); topics.push(body.toString('utf8', o + 2, o + 2 + l)); o += 3 + l; }
      this.send(c, frame(0x90, body.subarray(0, 2), Buffer.alloc(topics.length)));
      for (const t of topics) { c.subs.add(t); if (this.retained.has(t)) this.send(c, frame(0x31, utf(t), this.retained.get(t))); }
    } else if (type === 10) { // UNSUBSCRIBE -> UNSUBACK
      for (let o = 2; o < body.length;) { const l = body.readUInt16BE(o); c.subs.delete(body.toString('utf8', o + 2, o + 2 + l)); o += 2 + l; }
      this.send(c, frame(0xb0, body.subarray(0, 2)));
    } else if (type === 3) { // PUBLISH: kept if retained, handed to every subscriber (the sender too)
      const l = body.readUInt16BE(0), t = body.toString('utf8', 2, 2 + l), qos = (h >> 1) & 3;
      let o = 2 + l;
      if (qos) { this.send(c, frame(0x40, body.subarray(o, o + 2))); o += 2; }
      const payload = Buffer.from(body.subarray(o));
      if (h & 1) { if (payload.length) this.retained.set(t, payload); else this.retained.delete(t); }
      for (const d of this.conns) if (d.subs.has(t)) this.send(d, frame(0x30, utf(t), payload));
    } else if (type === 12) this.send(c, Buffer.from([0xd0, 0])); // PINGREQ -> PINGRESP
  }
  kill(who) { for (const c of [...this.conns]) if (c.who === who) { c.open = false; this.conns.delete(c); c.ws.close().catch(() => {}); } }
  // the page's open connections go silent both ways without closing (a phone that woke up, Wi-Fi to mobile data); new ones work
  mute(who) { for (const c of this.conns) if (c.who === who) c.muted = true; }
  doc(code) {
    for (const [t, p] of this.retained) if (t.endsWith('/doc/games/' + code)) return JSON.parse(p.toString('utf8'));
    return null;
  }
  holds(who) { return [...this.conns].some((c) => c.who === who); }
}
const freshBrokers = () => new Map(HOSTS.map((h, i) => [h, new Broker(h, i ? 15 : 45)]));
const dialed = (brokers, who) => HOSTS.map((h) => brokers.get(h).dials[who] || 0);

let browser, base;
async function relayContext(who, brokers, permissions) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, permissions: permissions || [] });
  await ctx.addInitScript(SEEN_INTRO);
  await ctx.routeWebSocket(/.*/, (ws) => {
    const b = brokers.get(new URL(ws.url()).host);
    if (b) b.attach(ws, who); else ws.close().catch(() => {});
  });
  return ctx;
}
async function pair(brokers, errs) {
  const ca = await relayContext('A', brokers), cb = await relayContext('B', brokers);
  const A = await ca.newPage(); watchErrors(A, 'A', errs);
  const B = await cb.newPage(); watchErrors(B, 'B', errs);
  await A.goto(base); await B.goto(base);
  return { A, B, close: async () => { await ca.close(); await cb.close(); } };
}

/* ======================================================================
   A short game between two pages through both brokers: create, join, moves both ways and a power, the saved game
   on both brokers, the guest away and back, a resignation.
   ====================================================================== */
async function play() {
  const L = 'play', errs = [], brokers = freshBrokers();
  const { A, B, close } = await pair(brokers, errs);
  let exp = E.newGame();
  await wait(500);
  check(L + ': a page that hasn\'t opened online play connects to nothing', dialed(brokers, 'A').concat(dialed(brokers, 'B')).every((n) => n === 0), [dialed(brokers, 'A'), dialed(brokers, 'B')]);

  await A.click('#btn-mode');
  check(L + ': the online choice offers codes (no "Requires the published page.")', (await txt(A, '#online-hint')) === 'Share a 4-letter code, or join with one.', await txt(A, '#online-hint'));
  const code = await create(A, 'Ada');
  check(L + ': A created a game with a valid code', /^[ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/.test(code), code);
  if (!code) { noErrors(errs, L); await close(); return; }
  const pa = await pane(A);
  check(L + ': host pane says "Share code ' + code + ' — waiting for your friend"', pa.msg === 'Share code ' + code + ' — waiting for your friend', pa.msg);
  check(L + ': host pane: live room "connected · only you have this page open"', pa.room === 'connected · only you have this page open', pa.room);
  check(L + ': host pane: saved games "on"', pa.db === 'on', pa.db);
  check(L + ': A connected to both brokers', HOSTS.every((h) => brokers.get(h).holds('A')), dialed(brokers, 'A'));
  await A.click('#on-done');

  const seated = await join(B, 'Bo', code);
  check(L + ': B joins: dialog closes, "Waiting for Ada"', seated, await statusLine(B));
  if (!seated) { noErrors(errs, L); await close(); return; }
  check(L + ': B plays Black, board flipped', (await bottomSide(B)) === 'b');
  check(L + ': A sees Bo', await until(A, () => document.querySelector('#panel-top .pn').textContent === 'Bo', null, 6000), await topName(A));

  exp = E.apply(exp, act(exp, 'move', 'e2', 'e4'));
  await clickMove(A, 'e2', 'e4');
  check(L + ': B sees e2-e4', await waitBoard(B, exp.b), await pageBoard(B));
  check(L + ': B "Your move"', await until(B, () => document.getElementById('st-msg').textContent === 'Your move', null, 4000), await statusLine(B));
  check(L + ': A "Waiting for Bo | Playing Bo (online)"', await until(A, () => document.getElementById('st-msg').textContent === 'Waiting for Bo' && document.getElementById('st-sub').textContent.startsWith('Playing Bo (online)'), null, 4000), await statusLine(A));
  exp = E.apply(exp, act(exp, 'move', 'd7', 'd6'));
  await clickMove(B, 'd7', 'd6');
  check(L + ': A sees d7-d6', await waitBoard(A, exp.b), await pageBoard(A));
  exp = E.apply(exp, act(exp, 'charge', 'e4', 'e6'));
  await usePower(A, 'e4', 'e6');
  check(L + ': B sees the Charge e4-e6', await waitBoard(B, exp.b), await pageBoard(B));

  await B.click('#btn-mode');
  check(L + ': guest pane: live room "connected · 2 people have this page open"', await until(B, () => document.getElementById('on-room').textContent === 'connected · 2 people have this page open', null, 4000), (await pane(B)).room);
  await B.keyboard.press('Escape');
  await wait(300);
  for (const h of HOSTS) {
    const env = brokers.get(h).doc(code), d = env && env.d;
    check(L + ': ' + h + ' keeps the saved game games/' + code + ' as {d: {code, g:1, s:3, st, host Ada, guest Bo}, v, by}',
      !!d && d.code === code && d.g === 1 && d.s === 3 && E.decode(d.st).b === exp.b && d.host && d.host.name === 'Ada' &&
      d.guest && d.guest.name === 'Bo' && Number.isSafeInteger(env.v) && /^[a-z0-9]{6,16}$/.test(env.by), env && { v: env.v, by: env.by, g: d && d.g, s: d && d.s });
  }

  exp = E.apply(exp, act(exp, 'move', 'g8', 'f6'));
  await clickMove(B, 'g8', 'f6');
  check(L + ': A sees Ng8-f6', await waitBoard(A, exp.b), await pageBoard(A));

  // B goes away, A moves, B comes back: a new page load picks the game up from the relay. (Routed sockets drop what a
  // page sends while it unloads, so its 'bye' can't be seen here.)
  await B.goto('about:blank');
  exp = E.apply(exp, act(exp, 'move', 'g1', 'f3'));
  await clickMove(A, 'g1', 'f3');
  await wait(400);
  await B.goto(base);
  check(L + ': B back: resynced the move it missed', await waitBoard(B, exp.b, 12000), await pageBoard(B));
  check(L + ': B back: Black, "Your move"', await until(B, () => document.getElementById('st-msg').textContent === 'Your move' && document.getElementById('panel-bottom').dataset.side === 'b', null, 8000), await statusLine(B));
  exp = E.apply(exp, act(exp, 'move', 'b8', 'c6'));
  await clickMove(B, 'b8', 'c6');
  check(L + ': A sees Nb8-c6 after B came back', await waitBoard(A, exp.b), await pageBoard(A));

  await B.click('#btn-resign');
  await B.click('#dc-ok');
  check(L + ': A "Bo resigned — you win"', await until(A, () => document.getElementById('st-msg').textContent === 'Bo resigned — you win', null, 6000), await statusLine(A));
  noErrors(errs, L);
  await close();
}

/* ======================================================================
   The host copies an invite link; the friend opens it and finds the online pane open with the code filled in. The tab
   title says when it is your move.
   ====================================================================== */
async function invite() {
  const L = 'invite', errs = [], brokers = freshBrokers();
  const ca = await relayContext('A', brokers, ['clipboard-read', 'clipboard-write']), cb = await relayContext('B', brokers);
  const A = await ca.newPage(); watchErrors(A, 'A', errs);
  const B = await cb.newPage(); watchErrors(B, 'B', errs);
  await A.goto(base);
  await openOnline(A);
  const notice = async (p) => await p.getByRole('textbox', { name: 'Nickname (optional)' }).isVisible() &&
    (await p.getAttribute('#opt-name', 'aria-describedby')) === 'on-privacy' && await p.isVisible('#on-privacy') &&
    /Anyone can see your nickname, game code and moves on the public relays/.test(await txt(p, '#on-privacy'));
  check(L + ': the host sees who can read the game before sharing a nickname', await notice(A));
  const code = await create(A, 'Ada');
  if (!check(L + ': A creates a game', /^[A-Z]{4}$/.test(code), code)) { await ca.close(); await cb.close(); return; }
  const help = await txt(A, '#on-help');
  check(L + ': the help line gives relay advice, not claude.ai\'s ("shared with them")', help === 'Send your friend the code or the link. They can join now or later.', help);
  check(L + ': the host pane has a Copy link button', await A.evaluate(() => { const b = document.getElementById('on-copy'); return !!b && !b.closest('[hidden]') && b.getBoundingClientRect().height >= 44; }));
  await A.setViewportSize({ width: 360, height: 640 });
  const fit = await A.evaluate(() => { const r = document.getElementById('on-copy').getBoundingClientRect(); return { sw: document.documentElement.scrollWidth, left: r.left, right: r.right }; });
  check(L + ': at 360 px wide the host pane doesn\'t scroll sideways and Copy link is inside it', fit.sw <= 360 && fit.left >= 0 && fit.right <= 360, fit);
  await A.setViewportSize({ width: 1280, height: 800 });
  if (await A.$('#on-copy')) await A.click('#on-copy');
  const link = base + '?join=' + code;
  check(L + ': Copy link says it is copied', await until(A, () => document.getElementById('on-copied').textContent === 'Link copied. Send it to your friend.', null, 3000), await txt(A, '#on-copied'));
  const clip = await A.evaluate(() => navigator.clipboard.readText().catch(() => ''));
  check(L + ': the clipboard holds ' + link, clip === link, clip);
  await A.click('#on-done');
  check(L + ': A\'s tab title stays "Super Chess" while waiting for a friend', (await A.title()) === 'Super Chess', await A.title());

  await B.goto(clip || link);
  check(L + ': the link opens the online pane with the code filled in', await until(B, (c) => !document.getElementById('dlg-mode').hidden && !document.getElementById('pane-online').hidden &&
    document.getElementById('opt-code').value === c, code, 4000), await B.evaluate(() => [document.getElementById('dlg-mode').hidden, document.getElementById('pane-online').hidden, document.getElementById('opt-code').value]));
  check(L + ': the address loses ?join (a reload doesn\'t open the pane again)', await B.evaluate(() => location.search === ''), await B.evaluate(() => location.href));
  check(L + ': the invite warns the guest too, before Join', await notice(B));
  if (await B.evaluate(() => document.getElementById('dlg-mode').hidden || document.getElementById('pane-online').hidden)) { await openOnline(B); await B.fill('#opt-code', code); } // (so the rest still runs)
  await B.fill('#opt-name', 'Bo');
  await B.click('#on-join');
  check(L + ': B joins: "Waiting for Ada"', await until(B, () => document.getElementById('dlg-mode').hidden && document.getElementById('st-msg').textContent === 'Waiting for Ada', null, 12000), await statusLine(B));
  check(L + ': A sees Bo', await until(A, () => document.querySelector('#panel-top .pn').textContent === 'Bo', null, 6000), await topName(A));
  check(L + ': A\'s title says "Your move · Super Chess"', await until(A, () => document.title === 'Your move · Super Chess', null, 3000), await A.title());
  check(L + ': B\'s title is "Super Chess"', (await B.title()) === 'Super Chess', await B.title());
  let exp = E.apply(E.newGame(), act(E.newGame(), 'move', 'e2', 'e4'));
  await clickMove(A, 'e2', 'e4');
  check(L + ': B sees e2-e4', await waitBoard(B, exp.b), await pageBoard(B));
  check(L + ': then B\'s title says "Your move · Super Chess"', await until(B, () => document.title === 'Your move · Super Chess', null, 3000), await B.title());
  check(L + ': and A\'s is "Super Chess" again', (await A.title()) === 'Super Chess', await A.title());
  await B.click('#btn-mode');
  check(L + ': the guest pane has no Copy link button', await B.evaluate(() => { const b = document.getElementById('on-copy'); return !b || !!b.closest('[hidden]'); }));
  check(L + ': nor the "Send your friend the code or the link" line', (await helpShown(B)) === '', await helpShown(B));
  await B.keyboard.press('Escape');
  await A.click('#btn-mode');
  check(L + ': once Bo is there, the host pane drops that line too', (await helpShown(A)) === '', await helpShown(A));
  await A.keyboard.press('Escape');

  // a second invite while B's game with Ada isn't over: B is asked first, then gets the join form with the new code
  const cc = await relayContext('C', brokers);
  const C = await cc.newPage(); watchErrors(C, 'C', errs);
  await C.goto(base);
  const code2 = await create(C, 'Cy');
  await C.click('#on-done');
  await B.goto(base + '?join=' + code2);
  check(L + ': unfinished game: B is asked "Leave game ' + code + '?"', await until(B, (c) => !document.getElementById('dlg-confirm').hidden && document.getElementById('dc-title').textContent === 'Leave game ' + c + '?', code, 4000),
    await txt(B, '#dc-title'));
  if (await B.evaluate(() => !document.getElementById('dlg-confirm').hidden)) await B.click('#dc-ok');
  const form = (c) => !document.getElementById('dlg-mode').hidden && !document.getElementById('pane-online').hidden && !document.getElementById('on-form').hidden &&
    document.getElementById('on-live').hidden && document.getElementById('opt-code').value === c;
  const formState = (P) => P.evaluate(() => ({ live: !document.getElementById('on-live').hidden, code: document.getElementById('opt-code').value, mode: document.getElementById('mode-label').textContent }));
  if (!check(L + ': then B sees the join form with ' + code2 + ' filled in', await until(B, form, code2, 4000), await formState(B))) { noErrors(errs, L); await ca.close(); await cb.close(); await cc.close(); return; }
  await B.click('#on-join');
  check(L + ': B joins Cy', await until(B, () => document.getElementById('dlg-mode').hidden && document.getElementById('st-msg').textContent === 'Waiting for Cy', null, 12000), await statusLine(B));

  // a third invite once that game is over: no question, straight to the join form
  await B.click('#btn-resign'); await B.click('#dc-ok');
  check(L + ': B\'s game with Cy is over', await until(B, () => /resigned/.test(document.getElementById('st-msg').textContent), null, 4000), await statusLine(B));
  await openOnline(A); await A.click('#on-leave');
  if (await A.evaluate(() => !document.getElementById('dlg-confirm').hidden)) await A.click('#dc-ok');
  const code3 = await create(A, 'Ada');
  await A.click('#on-done');
  await B.goto(base + '?join=' + code3);
  if (!check(L + ': finished game: B gets the join form with ' + code3 + ' and no question', await until(B, form, code3, 4000) && await B.evaluate(() => document.getElementById('dlg-confirm').hidden), await formState(B))) { noErrors(errs, L); await ca.close(); await cb.close(); await cc.close(); return; }
  await B.click('#on-join');
  check(L + ': B joins Ada\'s new game', await until(B, () => document.getElementById('dlg-mode').hidden && document.getElementById('st-msg').textContent === 'Waiting for Ada', null, 12000), await statusLine(B));
  noErrors(errs, L);
  await ca.close(); await cb.close(); await cc.close();
}

/* ======================================================================
   The host opens their own invite link in another tab (a bot game was saved there last): the link must not seat that tab
   as the opponent, which would lock the friend out. It says so where it can be seen: in the pane, or in the status line of
   a tab that has an online game of its own. A guest opening the link again is told its game is open; a tab that died
   without letting go of the seat doesn't count.
   ====================================================================== */
async function ownLink() {
  const L = 'own link', errs = [], brokers = freshBrokers();
  const ca = await relayContext('A', brokers), cb = await relayContext('B', brokers);
  const A0 = await ca.newPage(); watchErrors(A0, 'A0', errs);
  await A0.goto(base);
  const B0 = await cb.newPage(); watchErrors(B0, 'B0', errs); // the friend's own bot game, in a tab opened first
  await B0.goto(base);
  const A1 = await ca.newPage(); watchErrors(A1, 'A1', errs);
  await A1.goto(base);
  const code = await create(A1, 'Ada');
  if (!check(L + ': A creates a game', /^[A-Z]{4}$/.test(code), code)) { await ca.close(); await cb.close(); return; }
  await A1.click('#on-done');
  await clickMove(A0, 'e2', 'e4'); // the bot game in the first tab is now the browser's latest save
  check(L + ': the first tab plays its bot game on', await until(A0, () => document.getElementById('st-msg').textContent === 'Your move', null, 6000), await statusLine(A0));

  const A2 = await ca.newPage(); watchErrors(A2, 'A2', errs);
  await A2.goto(base + '?join=' + code);
  const said = hostSaid(code);
  check(L + ': the host\'s own link says, in view, that the host already plays it', await until(A2, (s) => !document.getElementById('dlg-mode').hidden && !document.getElementById('pane-online').hidden &&
    document.getElementById('on-err').textContent === s, said, 4000) && (await shown(A2, '#on-err')) === said, await shown(A2, '#on-err'));
  check(L + ': and offers no Join with the code', (await A2.evaluate(() => document.getElementById('opt-code').value)) === '', await A2.evaluate(() => document.getElementById('opt-code').value));
  check(L + ': that tab keeps its bot game', (await txt(A2, '#mode-label')) === 'Medium bot', await txt(A2, '#mode-label'));
  await A2.keyboard.press('Escape');

  // a tab hosting another game (still waiting for its friend): its pane shows that game, so the line under the board says it
  await openOnline(A2);
  await A2.fill('#opt-name', 'Ada');
  await A2.click('#on-create');
  if (await until(A2, () => !document.getElementById('dlg-confirm').hidden, null, 2000)) await A2.click('#dc-ok');
  await until(A2, () => !document.getElementById('on-live').hidden, null, 12000);
  const other = await txt(A2, '#on-code');
  await A2.click('#on-done');
  await A2.goto(base + '?join=' + code);
  check(L + ': a tab with game ' + other + ' of its own: the status line says, in view, that the host already plays ' + code, await until(A2, (s) =>
    document.getElementById('st-sub').textContent.startsWith(s), said, 4000) && (await shown(A2, '#st-sub')).startsWith(said), await statusLine(A2));
  check(L + ': no dialog opens, and the tab keeps game ' + other, await A2.evaluate(() => document.getElementById('dlg-mode').hidden) && (await txt(A2, '#mode-label')) === 'Online · ' + other, await txt(A2, '#mode-label'));

  // the friend: a wrong code first (on the relay the game is saved, so the friend's page needn't be open), then the link
  const B = await cb.newPage(); watchErrors(B, 'B', errs);
  await B.goto(base);
  await openOnline(B);
  await B.fill('#opt-name', 'Bo');
  await B.fill('#opt-code', 'ZZZZ');
  await B.click('#on-join');
  const nogame = 'No game ZZZZ yet. Check the code with your friend, and that you both have the latest version of the page: reload it.';
  check(L + ': a wrong code: "' + nogame + '"', await until(B, (s) => document.getElementById('on-msg').textContent === s, nogame, 15000), (await pane(B)).msg);
  check(L + ': a guest still looking gets no "Send your friend the code or the link" line', (await helpShown(B)) === '', await helpShown(B));
  await B.click('#on-leave');
  await B.goto(base + '?join=' + code);
  await until(B, (c) => document.getElementById('opt-code').value === c, code, 4000);
  await B.click('#on-join');
  check(L + ': the friend joins with the link', await until(B, () => document.getElementById('dlg-mode').hidden && document.getElementById('st-msg').textContent === 'Waiting for Ada', null, 12000), await statusLine(B));
  check(L + ': the host plays Bo', await until(A1, () => document.querySelector('#panel-top .pn').textContent === 'Bo', null, 6000), await topName(A1));

  // the friend opens the link again in a new tab (its bot game was saved last): its game is open already, the link isn't "for your friend"
  await clickMove(B0, 'e2', 'e4');
  await until(B0, () => document.getElementById('st-msg').textContent === 'Your move', null, 6000);
  const B2 = await cb.newPage(); watchErrors(B2, 'B2', errs);
  await B2.goto(base + '?join=' + code);
  const open = 'Game ' + code + ' is already open in another tab of this browser.';
  check(L + ': the guest\'s link again: "' + open + '", in view', await until(B2, (s) => document.getElementById('on-err').textContent === s, open, 4000) && (await shown(B2, '#on-err')) === open, await shown(B2, '#on-err'));
  await B2.close();

  // once no tab of the browser plays it (the host's tab died, without pagehide, as a phone kills a background tab), the
  // link offers Join again, which takes the seat back
  const hostKey = await A1.evaluate(() => JSON.parse(sessionStorage.getItem('powerchess.v1')).online.key);
  const cdp = await ca.newCDPSession(A1);
  const crashed = new Promise((r) => { A1.once('crash', () => r(true)); setTimeout(() => r(false), 10000); });
  cdp.send('Page.crash').catch(() => { /* the page is gone */ });
  check(L + ': the host\'s tab crashes', await crashed); // Page.crash only asks: on a busy machine the tab lives on a second or so
  await lockGone(A0, 'powerchess.seat.' + code + '.' + hostKey);
  await clickMove(A0, 'd2', 'd4'); // the bot game is the latest save again, so a new tab doesn't simply resume the online game
  await until(A0, () => document.getElementById('st-msg').textContent === 'Your move', null, 6000);
  const A3 = await ca.newPage(); watchErrors(A3, 'A3', errs);
  await A3.goto(base + '?join=' + code);
  check(L + ': host tab died: the link opens the join form with the code, in view, and no "already play"', await until(A3, (c) => !document.getElementById('dlg-mode').hidden && document.getElementById('opt-code').value === c &&
    document.getElementById('on-err').textContent === '', code, 4000) && await A3.evaluate(() => document.getElementById('opt-code').checkVisibility()),
  [await A3.evaluate(() => document.getElementById('opt-code').value), await txt(A3, '#on-err')]);
  await A3.click('#on-join');
  if (await A3.evaluate(() => !document.getElementById('dlg-confirm').hidden)) await A3.click('#dc-ok');
  check(L + ': and Join takes the host seat back (White, playing Bo)', await until(A3, () => document.getElementById('dlg-mode').hidden && document.getElementById('panel-bottom').dataset.side === 'w' &&
    /Bo/.test(document.getElementById('st-sub').textContent + document.getElementById('st-msg').textContent), null, 12000), await statusLine(A3));
  noErrors(errs.filter((e) => !/^A1 /.test(e)), L); // (the crashed tab's own errors)
  await ca.close(); await cb.close();
}

/* ======================================================================
   The link opened while the host's tab was away (navigated off: the form shows), then the host's tab comes back: Join
   checks again and doesn't seat this tab as the guest. Typed by hand, the code still joins (a friend sharing the browser).
   ====================================================================== */
async function linkRace() {
  const L = 'link race', errs = [], brokers = freshBrokers();
  const ca = await relayContext('A', brokers);
  const A0 = await ca.newPage(); watchErrors(A0, 'A0', errs);
  await A0.goto(base);
  const A1 = await ca.newPage(); watchErrors(A1, 'A1', errs);
  await A1.goto(base);
  const code = await create(A1, 'Ada');
  if (!check(L + ': A creates a game', /^[A-Z]{4}$/.test(code), code)) { await ca.close(); return; }
  await A1.click('#on-done');
  await A1.goto('about:blank'); // the host's tab goes elsewhere: its seat is let go of
  await clickMove(A0, 'e2', 'e4');
  await until(A0, () => document.getElementById('st-msg').textContent === 'Your move', null, 6000);
  const A2 = await ca.newPage(); watchErrors(A2, 'A2', errs);
  await A2.goto(base + '?join=' + code);
  check(L + ': host tab away: the link fills in the code', await until(A2, (c) => !document.getElementById('dlg-mode').hidden && document.getElementById('opt-code').value === c, code, 4000));
  await A1.goto(base); // the host's tab comes back to its game
  await until(A1, (c) => document.getElementById('mode-label').textContent === 'Online · ' + c, code, 6000);
  await wait(500);
  await A2.fill('#opt-name', 'Ada');
  await A2.click('#on-join');
  if (await until(A2, () => !document.getElementById('dlg-confirm').hidden, null, 1500)) await A2.click('#dc-ok');
  const said = hostSaid(code);
  check(L + ': Join from the link now says, in view, that the host already plays it', await until(A2, (s) => document.getElementById('on-err').textContent === s, said, 6000) && (await shown(A2, '#on-err')) === said, await shown(A2, '#on-err'));
  if (!check(L + ': and this tab isn\'t seated (it keeps its bot game)', (await txt(A2, '#mode-label')) === 'Medium bot', await txt(A2, '#mode-label'))) { noErrors(errs, L); await ca.close(); return; }
  check(L + ': the host still waits for a friend', await until(A1, (c) => document.getElementById('st-msg').textContent === 'Share code ' + c + ' — waiting for your friend', code, 3000), await statusLine(A1));
  await A2.fill('#opt-name', 'Bo');
  await A2.fill('#opt-code', code);
  await A2.click('#on-join');
  if (await until(A2, () => !document.getElementById('dlg-confirm').hidden, null, 1500)) await A2.click('#dc-ok');
  check(L + ': typed by hand, the code joins (a friend sharing this browser)', await until(A2, () => document.getElementById('dlg-mode').hidden && document.getElementById('st-msg').textContent === 'Waiting for Ada', null, 12000), await statusLine(A2));
  noErrors(errs, L);
  await ca.close();
}

/* ======================================================================
   The host comes back with the code before anyone joined: it is still the host waiting for a friend, who gets the code
   (not "Your friend is away"), and the pane still says how to send it.
   ====================================================================== */
async function comeBack() {
  const L = 'come back', errs = [], brokers = freshBrokers();
  const ca = await relayContext('A', brokers);
  const A0 = await ca.newPage(); watchErrors(A0, 'A0', errs);
  await A0.goto(base);
  const A1 = await ca.newPage(); watchErrors(A1, 'A1', errs);
  await A1.goto(base);
  const code = await create(A1, 'Ada');
  if (!check(L + ': A creates a game', /^[A-Z]{4}$/.test(code), code)) { await ca.close(); return; }
  await A1.click('#on-done');
  await A1.close();
  await clickMove(A0, 'e2', 'e4'); // the bot game is the latest save: a new tab doesn't resume the online game
  await until(A0, () => document.getElementById('st-msg').textContent === 'Your move', null, 6000);
  const A2 = await ca.newPage(); watchErrors(A2, 'A2', errs);
  await A2.goto(base + '?join=' + code);
  await until(A2, (c) => document.getElementById('opt-code').value === c, code, 4000);
  await A2.click('#on-join');
  if (await until(A2, () => !document.getElementById('dlg-confirm').hidden, null, 1500)) await A2.click('#dc-ok');
  const share = 'Share code ' + code + ' — waiting for your friend';
  check(L + ': back as the host: "' + share + '"', await until(A2, (s) => document.getElementById('st-msg').textContent === s, share, 12000), await statusLine(A2));
  if (await A2.evaluate(() => document.getElementById('dlg-mode').hidden)) await openOnline(A2);
  check(L + ': and the pane says how to bring the friend in', await until(A2, () => {
    const el = document.getElementById('on-help');
    return !el.closest('[hidden]') && el.textContent === 'Send your friend the code or the link. They can join now or later.';
  }, null, 3000), await helpShown(A2));
  noErrors(errs, L);
  await ca.close();
}

/* ======================================================================
   The friend joins while the host's tab is closed (the relay keeps the game); the host comes back with the code and
   plays them. A stranger with the code can't hand that host a game: not as a guest of another host, and not with a
   position the host's absence doesn't allow.
   ====================================================================== */
// put a saved game straight on every broker, as anyone could (retained, and to the pages watching it)
function inject(brokers, code, d) {
  const env = Buffer.from(JSON.stringify({ d, v: Date.now() + 1000, by: 'stranger01' }));
  for (const b of brokers.values()) {
    const t = [...b.retained.keys()].find((x) => x.endsWith('/doc/games/' + code));
    if (!t) continue;
    b.retained.set(t, env);
    for (const c of b.conns) if (c.subs.has(t)) b.send(c, frame(0x30, utf(t), env));
  }
}
async function awayJoin() {
  const { seat, signedDoc } = require('./seats');
  // newgame: the host picks Black, then presses New game while waiting (now White, game 2): its first move there counts too;
  // resigned, e4 resigned: the host resigns while it waits (at once, or after its first move), and comes back to that game
  for (const who of ['friend', 'newgame', 'stranger', 'resigned', 'e4 resigned']) {
    const L = 'away join (' + who + ')', errs = [], brokers = freshBrokers();
    const ca = await relayContext('A', brokers), cb = await relayContext('B', brokers);
    const A0 = await ca.newPage(); watchErrors(A0, 'A0', errs);
    await A0.goto(base);
    const A1 = await ca.newPage(); watchErrors(A1, 'A1', errs);
    await A1.goto(base);
    if (who === 'newgame') { await openOnline(A1); await A1.check('input[name=hostside][value=b]'); }
    const code = await create(A1, 'Ada');
    if (!check(L + ': A creates a game', /^[A-Z]{4}$/.test(code), code)) { await ca.close(); await cb.close(); return; }
    await A1.click('#on-done');
    if (who === 'newgame') {
      await A1.click('#btn-new'); await A1.click('#dc-ok');
      check(L + ': New game while waiting: the host plays White', await until(A1, () => document.getElementById('panel-bottom').dataset.side === 'w', null, 4000));
    }
    const resigns = /resigned/.test(who);
    let exp = E.newGame();
    if (who !== 'resigned') { exp = E.apply(exp, act(exp, 'move', 'e2', 'e4')); await clickMove(A1, 'e2', 'e4'); } // the host's first move
    if (resigns) { await A1.click('#btn-resign'); await A1.click('#dc-ok'); exp = E.resign(exp, 'w'); }
    await wait(1500); // then it goes
    const hostKey = (await A1.evaluate(() => JSON.parse(sessionStorage.getItem('powerchess.v1')).online.key));
    await A1.close();
    let B = null;
    if (who !== 'stranger') {
      B = await cb.newPage(); watchErrors(B, 'B', errs);
      await B.goto(base + '?join=' + code);
      await until(B, (c) => document.getElementById('opt-code').value === c, code, 4000);
      await B.fill('#opt-name', 'Bo');
      await B.click('#on-join');
      if (resigns) check(L + ': the friend joins while the host is away and finds that Ada resigned', await until(B, () => document.getElementById('dlg-mode').hidden && document.getElementById('st-msg').textContent === 'Ada resigned — you win', null, 12000), await statusLine(B));
      else {
        check(L + ': the friend joins while the host is away: Black, its move', await until(B, () => document.getElementById('dlg-mode').hidden && document.getElementById('st-msg').textContent === 'Your move', null, 12000), await statusLine(B));
        exp = E.apply(exp, act(exp, 'move', 'e7', 'e5'));
        await clickMove(B, 'e7', 'e5');
        await wait(1500);
      }
    } else {
      // a guest of another host, with a game that could be this one: refused
      const mal = await seat(), other = await seat();
      const fair = E.encode(E.apply(exp, act(exp, 'move', 'e7', 'e5')));
      inject(brokers, code, await signedDoc(mal, { code, g: 1, s: 2, st: fair, by: 'guest', opp: other.key, host: { name: 'Ada', side: 'w', key: hostKey }, guest: { name: 'Mal', key: mal.key }, t: Date.now() }));
    }
    await clickMove(A0, 'd2', 'd4'); // the bot game is the latest save: a new tab doesn't resume the online game
    await until(A0, () => document.getElementById('st-msg').textContent === 'Your move', null, 6000);
    const A2 = await ca.newPage(); watchErrors(A2, 'A2', errs);
    await A2.goto(base + '?join=' + code);
    await until(A2, (c) => document.getElementById('opt-code').value === c, code, 4000);
    await A2.click('#on-join');
    if (await until(A2, () => !document.getElementById('dlg-confirm').hidden, null, 1500)) await A2.click('#dc-ok');
    if (resigns) {
      // its own ring says it resigned that game, so it takes it from the friend, and a rematch from there reaches the friend
      if (check(L + ': the host is back as White in the game it resigned, playing Bo', await waitBoard(A2, exp.b, 12000) && await until(A2, () => document.getElementById('panel-bottom').dataset.side === 'w' &&
        /^You resigned — /.test(document.getElementById('st-msg').textContent) && document.querySelector('#panel-top .pn').textContent === 'Bo', null, 6000), await statusLine(A2))) {
        await A2.click('#btn-again');
        check(L + ': the host\'s rematch reaches the friend, now White, to move', await until(B, () => document.getElementById('panel-bottom').dataset.side === 'w' && document.getElementById('st-msg').textContent === 'Your move', null, 8000), await statusLine(B));
      }
    } else if (who !== 'stranger') {
      if (check(L + ': the host is back as White on the friend\'s board, its move, playing Bo', await waitBoard(A2, exp.b, 12000) && await until(A2, () => document.getElementById('panel-bottom').dataset.side === 'w' &&
        document.getElementById('st-msg').textContent === 'Your move' && document.querySelector('#panel-top .pn').textContent === 'Bo', null, 6000), await statusLine(A2))) {
        exp = E.apply(exp, act(exp, 'move', 'g1', 'f3'));
        await clickMove(A2, 'g1', 'f3');
        check(L + ': the friend gets the host\'s next move', await waitBoard(B, exp.b, 8000), await pageBoard(B));
      }
    } else {
      await wait(4000);
      const seated = () => A2.evaluate(() => { const o = JSON.parse(sessionStorage.getItem('powerchess.v1')).online; return !!(o && o.side); });
      check(L + ': a guest of another host doesn\'t seat the returning host', !(await seated()), await statusLine(A2));
      // this host's key, but a position its absence doesn't allow (White's queen gone)
      const mal = await seat();
      const s0 = E.newGame(), forged = E.encode(Object.assign({}, s0, { b: s0.b.slice(0, 3) + '.' + s0.b.slice(4), turn: 'w', ply: 2 }));
      inject(brokers, code, await signedDoc(mal, { code, g: 1, s: 2, st: forged, by: 'guest', opp: hostKey, host: { name: 'Ada', side: 'w', key: hostKey }, guest: { name: 'Mal', key: mal.key }, t: Date.now() }));
      await wait(4000);
      check(L + ': nor does one that locked this host with a position the host\'s absence doesn\'t allow', !(await seated()) && (await pageBoard(A2)) !== E.decode(forged).b, await statusLine(A2));
      // nor one that says the host resigned after its first move: the host's own ring doesn't, and a guest's word can't end its game
      const liar = await seat(), quit = E.encode(E.resign(exp, 'w'));
      inject(brokers, code, await signedDoc(liar, { code, g: 1, s: 2, st: quit, by: 'guest', opp: hostKey, host: { name: 'Ada', side: 'w', key: hostKey }, guest: { name: 'Liar', key: liar.key }, t: Date.now() }));
      await wait(4000);
      check(L + ': nor one that locked this host with a resignation the host never made', !(await seated()) && !/resigned/.test(await statusLine(A2)), await statusLine(A2));
    }
    noErrors(errs, L);
    await ca.close(); await cb.close();
  }
}

/* ======================================================================
   The host's own link opened in a tab that plays another game, whose friend moved while the tab was away: the note
   "You already play game X…" stays when that move arrives a moment later.
   ====================================================================== */
async function noteKept() {
  const L = 'note kept', errs = [], brokers = freshBrokers();
  const ca = await relayContext('A', brokers), cc = await relayContext('C', brokers);
  const A2 = await ca.newPage(); watchErrors(A2, 'A2', errs); // opened first: a bot game of its own
  await A2.goto(base);
  const A1 = await ca.newPage(); watchErrors(A1, 'A1', errs);
  await A1.goto(base);
  const code = await create(A1, 'Ada');
  if (!check(L + ': A creates game X', /^[A-Z]{4}$/.test(code), code)) { await ca.close(); await cc.close(); return; }
  await A1.click('#on-done');
  const other = await create(A2, 'Ada'); // the second tab hosts game Y
  await A2.click('#on-done');
  const C = await cc.newPage(); watchErrors(C, 'C', errs);
  await C.goto(base);
  if (!check(L + ': Cy joins game Y', await join(C, 'Cy', other), await statusLine(C))) { noErrors(errs, L); await ca.close(); await cc.close(); return; }
  let exp = E.apply(E.newGame(), act(E.newGame(), 'move', 'e2', 'e4'));
  await clickMove(A2, 'e2', 'e4');
  await waitBoard(C, exp.b);
  await A2.goto('about:blank'); // the tab goes; Cy answers meanwhile
  exp = E.apply(exp, act(exp, 'move', 'e7', 'e5'));
  await clickMove(C, 'e7', 'e5');
  await wait(1500);
  await A2.goto(base + '?join=' + code); // back, with the link to game X
  const said = hostSaid(code);
  check(L + ': Cy\'s e5 arrives', await waitBoard(A2, exp.b, 12000), await pageBoard(A2));
  await wait(1000);
  check(L + ': and the note about game ' + code + ' is still in view', (await shown(A2, '#st-sub')).startsWith(said), await statusLine(A2));
  exp = E.apply(exp, act(exp, 'move', 'g1', 'f3'));
  await clickMove(A2, 'g1', 'f3');
  check(L + ': once Ada moves, it goes', await until(A2, (s) => !document.getElementById('st-sub').textContent.startsWith(s), said, 3000), await statusLine(A2));
  noErrors(errs, L);
  await ca.close(); await cc.close();
}

/* ======================================================================
   Both players leave in turn mid-game: Ada closes her tab, Bo moves and closes his, Ada opens the game again. Her page
   is a move behind the saved game; it must read that before it saves, or Bo's move is gone. Opened on a network that
   reaches no broker, the page still shows its game, and saves the next move once a broker answers.
   ====================================================================== */
async function bothLeave() {
  const L = 'both leave', errs = [], brokers = freshBrokers();
  const { A, B, close } = await pair(brokers, errs);
  const code = await create(A, 'Ada');
  if (!check(L + ': A creates a game', /^[A-Z]{4}$/.test(code), code)) { await close(); return; }
  await A.click('#on-done');
  if (!check(L + ': B joins', await join(B, 'Bo', code), await statusLine(B))) { noErrors(errs, L); await close(); return; }
  let exp = E.newGame();
  for (const [P, Q, f, t] of [[A, B, 'e2', 'e4'], [B, A, 'e7', 'e5'], [A, B, 'g1', 'f3']]) {
    exp = E.apply(exp, act(exp, 'move', f, t));
    await clickMove(P, f, t);
    await waitBoard(Q, exp.b);
  }
  await wait(1500);
  const ctxA = A.context();
  await A.close(); // Ada goes
  exp = E.apply(exp, act(exp, 'move', 'b8', 'c6'));
  await clickMove(B, 'b8', 'c6');
  const saved = (s) => [...brokers.values()].every((b) => { const e = b.doc(code); return !!e && e.d.s === s; });
  for (let i = 0; i < 50 && !saved(4); i++) await wait(100);
  check(L + ': Bo\'s Nc6 is saved (s = 4) on both brokers', saved(4), HOSTS.map((h) => { const e = brokers.get(h).doc(code); return e && e.d.s; }));
  await B.close(); // then Bo goes

  const A2 = await ctxA.newPage(); watchErrors(A2, 'A2', errs); // Ada opens the game again: a new tab takes her last save
  await A2.goto(base);
  check(L + ': Ada\'s page shows Bo\'s Nc6, her move', await waitBoard(A2, exp.b, 12000) && await until(A2, () => document.getElementById('st-msg').textContent === 'Your move', null, 4000), await statusLine(A2));
  await wait(1500);
  check(L + ': the saved game still holds Nc6 (s = 4)', saved(4), HOSTS.map((h) => { const e = brokers.get(h).doc(code); return e && e.d.s; }));

  // the same page reloaded where no broker can be reached: the game shows at once, and the next move is saved later
  for (const b of brokers.values()) { b.blocked.add('A'); b.kill('A'); }
  await A2.reload();
  check(L + ': no broker: the reloaded page shows the game at once', await waitBoard(A2, exp.b, 2000), await pageBoard(A2));
  await wait(3000);
  for (const b of brokers.values()) b.blocked.delete('A');
  await A2.evaluate(() => window.dispatchEvent(new Event('online'))); // the network is back: the page dials at once
  check(L + ': a broker answers: Ada can move', await until(A2, () => document.getElementById('st-msg').textContent === 'Your move' && !document.getElementById('board').classList.contains('locked'), null, 20000), await statusLine(A2));
  exp = E.apply(exp, act(exp, 'move', 'f1', 'b5'));
  await clickMove(A2, 'f1', 'b5');
  for (let i = 0; i < 150 && !saved(5); i++) await wait(100);
  check(L + ': and her Bb5 is saved (s = 5)', saved(5), HOSTS.map((h) => { const e = brokers.get(h).doc(code); return e && e.d.s; }));
  noErrors(errs.filter((e) => !/ERR_|WebSocket/.test(e)), L);
  await close();
}

/* ======================================================================
   Two pages that share only one broker still meet: A can't reach the first broker at all.
   ====================================================================== */
async function split() {
  const L = 'split', errs = [], brokers = freshBrokers();
  brokers.get(HOSTS[0]).blocked.add('A');
  const { A, B, close } = await pair(brokers, errs);
  let exp = E.newGame();
  const code = await create(A, 'Ada');
  check(L + ': A creates a game through the one broker it reaches', /^[A-Z]{4}$/.test(code), code);
  if (!code) { noErrors(errs, L); await close(); return; }
  check(L + ': A tried the first broker and is held only by the second', dialed(brokers, 'A')[0] >= 1 && !brokers.get(HOSTS[0]).holds('A') && brokers.get(HOSTS[1]).holds('A'), dialed(brokers, 'A'));
  await A.click('#on-done');
  check(L + ': B joins', await join(B, 'Bo', code), await statusLine(B));
  check(L + ': A sees Bo', await until(A, () => document.querySelector('#panel-top .pn').textContent === 'Bo', null, 6000), await topName(A));
  exp = E.apply(exp, act(exp, 'move', 'e2', 'e4'));
  await clickMove(A, 'e2', 'e4');
  check(L + ': B sees e2-e4', await waitBoard(B, exp.b), await pageBoard(B));
  exp = E.apply(exp, act(exp, 'move', 'e7', 'e5'));
  await clickMove(B, 'e7', 'e5');
  check(L + ': A sees e7-e5', await waitBoard(A, exp.b), await pageBoard(A));
  await wait(300);
  const docs = HOSTS.map((h) => brokers.get(h).doc(code));
  check(L + ': both brokers end up with the current game saved (s:2)', docs.every((env) => env && env.d.s === 2 && E.decode(env.d.st).b === exp.b), docs.map((env) => env && { v: env.v, s: env.d.s }));
  noErrors(errs, L);
  await close();
}

/* ======================================================================
   A page whose connections drop says it is reconnecting, comes back by itself, and catches up with the move it missed.
   ====================================================================== */
async function drop() {
  const L = 'drop', errs = [], brokers = freshBrokers();
  const { A, B, close } = await pair(brokers, errs);
  let exp = E.newGame();
  const code = await create(A, 'Ada');
  if (!check(L + ': A creates a game', /^[A-Z]{4}$/.test(code), code)) { await close(); return; }
  await A.click('#on-done');
  check(L + ': B joins', await join(B, 'Bo', code), await statusLine(B));
  exp = E.apply(exp, act(exp, 'move', 'd2', 'd4'));
  await clickMove(A, 'd2', 'd4');
  check(L + ': B sees d2-d4', await waitBoard(B, exp.b), await pageBoard(B));
  exp = E.apply(exp, act(exp, 'move', 'g8', 'f6'));
  await clickMove(B, 'g8', 'f6');
  check(L + ': A sees Ng8-f6', await waitBoard(A, exp.b), await pageBoard(A));

  await wait(1500); // B idle, its last save long confirmed
  await B.evaluate(() => { // every status line B shows from now on
    const seen = window.__subs = [];
    new MutationObserver(() => seen.push(document.getElementById('st-sub').textContent)).observe(document.getElementById('st-sub'), { childList: true, characterData: true, subtree: true });
  });
  for (const b of brokers.values()) { b.blocked.add('B'); b.kill('B'); }
  check(L + ': B says it is reconnecting', await until(B, () => document.getElementById('st-sub').textContent.startsWith('Reconnecting…'), null, 6000), await statusLine(B));
  await wait(1500);
  // the saved game shares the same brokers, so nothing is saved either: B must not say its moves still get through
  const said = await B.evaluate(() => window.__subs.filter((t) => /still go to the saved game/.test(t)));
  check(L + ': B never says its moves still go to the saved game', said.length === 0, said.slice(0, 2));
  check(L + ': B says its moves may be delayed', /^Reconnecting… moves may be delayed/.test(await txt(B, '#st-sub')), await statusLine(B));
  await B.click('#btn-mode');
  check(L + ': B\'s pane: saved games "reconnecting…", not "on"', await until(B, () => document.getElementById('on-db').textContent === 'reconnecting…', null, 3000), (await pane(B)).db);
  await B.keyboard.press('Escape');
  exp = E.apply(exp, act(exp, 'move', 'c2', 'c4'));
  await clickMove(A, 'c2', 'c4');
  await wait(1500);
  check(L + ': B hasn\'t seen c2-c4 while cut off', (await pageBoard(B)) !== exp.b);
  for (const b of brokers.values()) b.blocked.delete('B');
  check(L + ': B reconnects and catches up with c2-c4', await waitBoard(B, exp.b, 25000), await pageBoard(B));
  check(L + ': B "Your move" again', await until(B, () => document.getElementById('st-msg').textContent === 'Your move', null, 6000), await statusLine(B));
  exp = E.apply(exp, act(exp, 'move', 'e7', 'e6'));
  await clickMove(B, 'e7', 'e6');
  check(L + ': A sees e7-e6 from the reconnected page', await waitBoard(A, exp.b), await pageBoard(A));
  noErrors(errs, L);
  await close();
}

/* ======================================================================
   Connections that go silent without closing: a page coming back into view (or back online) checks its links and
   replaces the dead ones within seconds; a save no broker confirms counts as failed, so the page says so and connects
   again, instead of waiting for its keep-alive (20 to 40 s) while nobody gets the move.
   ====================================================================== */
async function silent() {
  const L = 'silent', errs = [], brokers = freshBrokers();
  const { A, B, close } = await pair(brokers, errs);
  let exp = E.newGame();
  const code = await create(A, 'Ada');
  if (!check(L + ': A creates a game', /^[A-Z]{4}$/.test(code), code)) { await close(); return; }
  await A.click('#on-done');
  check(L + ': B joins', await join(B, 'Bo', code), await statusLine(B));
  exp = E.apply(exp, act(exp, 'move', 'e2', 'e4'));
  await clickMove(A, 'e2', 'e4');
  check(L + ': B sees e2-e4', await waitBoard(B, exp.b), await pageBoard(B));
  exp = E.apply(exp, act(exp, 'move', 'e7', 'e5'));
  await clickMove(B, 'e7', 'e5');
  check(L + ': A sees e7-e5', await waitBoard(A, exp.b), await pageBoard(A));
  await wait(1000);

  // A's phone wakes up on a dead connection: the page comes into view and A moves at once
  for (const b of brokers.values()) b.mute('A');
  await A.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  exp = E.apply(exp, act(exp, 'move', 'g1', 'f3'));
  let t0 = Date.now();
  await clickMove(A, 'g1', 'f3');
  let got = await waitBoard(B, exp.b, 12000);
  check(L + ': back in view, A\'s move reaches B within 9 s (' + ((Date.now() - t0) / 1000).toFixed(1) + ' s)', got && Date.now() - t0 < 9000, await pageBoard(B));

  // B's connections die with no event at all: B moves, no broker confirms the save
  await wait(1000);
  for (const b of brokers.values()) b.mute('B');
  // every line under B's status from now on: the redialled link may confirm the save again within moments of the failure,
  // quicker than a poll would see the line
  await B.evaluate(() => {
    const el = document.getElementById('st-sub'), seen = window.__subs = [];
    new MutationObserver(() => seen.push(el.textContent)).observe(el, { childList: true, characterData: true, subtree: true });
  });
  exp = E.apply(exp, act(exp, 'move', 'b8', 'c6'));
  t0 = Date.now();
  await clickMove(B, 'b8', 'c6');
  check(L + ': B says its move didn\'t get through (within 12 s)', await until(B, () => window.__subs.some((t) => /couldn't save|Reconnecting/.test(t)), null, 12000),
    await B.evaluate(() => window.__subs.slice(-4)));
  got = await waitBoard(A, exp.b, 16000);
  check(L + ': B\'s move reaches A within 15 s (' + ((Date.now() - t0) / 1000).toFixed(1) + ' s)', got && Date.now() - t0 < 15000, await pageBoard(A));
  check(L + ': B is back to "Waiting for Ada | Playing Ada (online)"', await until(B, () => document.getElementById('st-msg').textContent === 'Waiting for Ada' && document.getElementById('st-sub').textContent === 'Playing Ada (online)', null, 12000), await statusLine(B));
  exp = E.apply(exp, act(exp, 'move', 'f1', 'c4'));
  await clickMove(A, 'f1', 'c4');
  check(L + ': play goes on (B sees Bf1-c4)', await waitBoard(B, exp.b), await pageBoard(B));
  noErrors(errs, L);
  await close();
}

/* ======================================================================
   A network that reaches no broker: Create says so plainly and hands out no code (nobody could join it), and the game
   on the board stays as it was.
   ====================================================================== */
async function blocked() {
  const L = 'blocked', errs = [], brokers = freshBrokers();
  for (const b of brokers.values()) b.blocked.add('A');
  const ctx = await relayContext('A', brokers);
  const A = await ctx.newPage(); watchErrors(A, 'A', errs);
  await A.goto(base);
  await openOnline(A);
  await A.fill('#opt-name', 'Ada');
  const t0 = Date.now();
  await A.click('#on-create');
  const ended = await until(A, () => !document.getElementById('on-live').hidden || document.getElementById('on-err').textContent !== '', null, 25000);
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  check(L + ': Create ends within 12 s (' + secs + ' s)', ended && Date.now() - t0 < 12000, secs);
  check(L + ': no code is shown', await A.evaluate(() => document.getElementById('on-live').hidden), await txt(A, '#on-code'));
  check(L + ': the pane says the online service can\'t be reached from this network', (await txt(A, '#on-err')) === 'Can\'t reach the online service from this network. Try another one, such as mobile data.', await txt(A, '#on-err'));
  check(L + ': the page stays on its bot game', /bot/.test(await txt(A, '#mode-label')), await txt(A, '#mode-label'));
  check(L + ': the pane never says saved games are "on"', (await pane(A)).db !== 'on', (await pane(A)).db);
  check(L + ': next to the message, the live room line doesn\'t say "connected"', !/^connected/.test((await pane(A)).room), (await pane(A)).room);
  check(L + ': A tried both brokers', dialed(brokers, 'A').every((n) => n >= 1), dialed(brokers, 'A'));
  noErrors(errs, L);
  await ctx.close();
}

/* ======================================================================
   Connections that died without closing, on a network that now reaches no broker: Create and Join count a broker only
   once it has answered since the press, so neither hands out a code nobody can join, nor looks for a game it can't see.
   ====================================================================== */
async function deadLinks() {
  const L = 'dead links';
  for (const what of ['create', 'join']) {
    const errs = [], brokers = freshBrokers();
    const ctx = await relayContext('A', brokers);
    const A = await ctx.newPage(); watchErrors(A, 'A', errs);
    await A.goto(base);
    await openOnline(A);
    check(L + ' (' + what + '): connected first', await until(A, () => /^connected/.test(document.getElementById('on-room').textContent), null, 6000), (await pane(A)).room);
    await A.fill('#opt-name', 'Ada');
    for (const b of brokers.values()) { b.blocked.add('A'); b.mute('A'); }
    if (what === 'create') await A.click('#on-create');
    else { await A.fill('#opt-code', 'KXQM'); await A.click('#on-join'); }
    const t0 = Date.now();
    const ended = await until(A, () => !document.getElementById('on-live').hidden || document.getElementById('on-err').textContent !== '', null, 25000);
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    check(L + ' (' + what + '): ends within 12 s (' + secs + ' s)', ended && Date.now() - t0 < 12000, secs);
    await wait(300);
    check(L + ' (' + what + '): no game is started (no code, no "No game KXQM yet")', await A.evaluate(() => document.getElementById('on-live').hidden), (await pane(A)).msg);
    check(L + ' (' + what + '): the pane says the online service can\'t be reached from this network', (await txt(A, '#on-err')) === 'Can\'t reach the online service from this network. Try another one, such as mobile data.', await txt(A, '#on-err'));
    const p = await pane(A);
    check(L + ' (' + what + '): the connection lines don\'t say "connected" or "on"', !/^connected/.test(p.room) && p.db !== 'on', p);
    noErrors(errs, L + ' (' + what + ')');
    await ctx.close();
  }
}

/* ======================================================================
   The page opened as a file keeps online play off and opens no connection.
   ====================================================================== */
async function file() {
  const L = 'file', errs = [], brokers = freshBrokers();
  const ctx = await relayContext('F', brokers);
  const P = await ctx.newPage(); watchErrors(P, 'F', errs);
  await P.goto(pathToFileURL(FILE).href);
  await P.click('#btn-mode');
  check(L + ': the online choice says "Requires the published page."', (await txt(P, '#online-hint')) === 'Requires the published page.', await txt(P, '#online-hint'));
  await P.click('#mo-online');
  check(L + ': the online pane says "Online play works on the published page."', (await pane(P)).unavail === 'Online play works on the published page.', (await pane(P)).unavail);
  await wait(500);
  check(L + ': no connection to any broker', dialed(brokers, 'F').every((n) => n === 0), dialed(brokers, 'F'));
  noErrors(errs, L);
  await ctx.close();
}

(async () => {
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/' || p === '/index.html') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(fs.readFileSync(FILE)); } else { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + server.address().port + '/';
  browser = await chromium.launch();
  const cases = { play, invite, ownlink: ownLink, linkrace: linkRace, comeback: comeBack, awayjoin: awayJoin, bothleave: bothLeave, notekept: noteKept, split, drop, silent, blocked, deadlinks: deadLinks, file };
  try {
    for (const [name, fn] of Object.entries(cases)) {
      if (ONLY.length && !ONLY.includes(name)) continue;
      console.log('== ' + name);
      await fn();
    }
  } catch (e) {
    check('no harness exception', false, String(e && e.stack || e));
  } finally {
    await browser.close();
    server.close();
  }
  const failed = results.filter((r) => !r.ok);
  console.log('\n' + (results.length - failed.length) + '/' + results.length + ' passed' + (failed.length ? '\nFAIL:\n' + failed.map((r) => '  ' + r.name).join('\n') : ''));
  process.exit(failed.length ? 1 : 0);
})();
