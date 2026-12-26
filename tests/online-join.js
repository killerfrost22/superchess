/* Online join fix (ONLINE-FIX.md): two transports (live room presence + saved game doc), no silent failures.
   Two pages in one browser context load the built index.html from file:// with a mock window.claude.use (tests/mock-claude.js)
   configured per page by the query string. Each case either plays a full short game (create, join, moves both ways, a power,
   each side away and back with a missed move resynced, resign, rematch) or shows the right explanation, with no console errors.
   Usage: node tests/online-join.js      ONLY=room,db to run some cases. Exit code 0 = all checks passed. */
'use strict';
const { chromium } = require('playwright');
const { SEEN_INTRO } = require('./browser');
const path = require('path');
const { pathToFileURL } = require('url');
const PowerChess = require('../engine.js');
const { MOCK_CLAUDE } = require('./mock-claude.js');
const { seat, signedDoc, pageSeat, PROTO } = require('./seats');

const E = PowerChess();
const PAGE = pathToFileURL(path.resolve(process.env.PAGE || path.resolve(__dirname, '../index.html'))).href;
const ONLY = (process.env.ONLY || '').split(',').filter(Boolean);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const FILE_MSG = 'Online play works on the published page';
const NONE_TXT = 'Your view can\'t reach other players. Sign in to Claude and open the page from an invite sent to you by name (a public link can\'t play online), then reload.';
const RO_DB = 'read-only for you — the owner can give you Contributor access to save moves';
const ILO = 'Codes never use I, L, O or numbers — check the code';
const noGame = (c) => 'No game ' + c + ' yet. Check the code; your friend needs the page open on the Online screen, and you both need the same version of the page (the owner can move the shared version forward in Share).';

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
const shown = (page, sel) => page.evaluate((s) => { const el = document.querySelector(s); return !!el && !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length); }, sel);
const statusLine = async (page) => (await txt(page, '#st-msg')) + ' | ' + (await txt(page, '#st-sub'));
const stMsg = (page) => txt(page, '#st-msg');
const pane = (page) => page.evaluate(() => {
  const t = (id) => { const el = document.getElementById(id); return el ? el.textContent.replace(/\s+/g, ' ').trim() : ''; };
  return { unavail: document.getElementById('on-unavail').hidden ? '' : t('on-unavail'), wait: t('on-wait'), err: t('on-err'), msg: document.getElementById('on-live').hidden ? '' : t('on-msg'),
    sub: t('on-sub'), room: t('on-room'), roomErr: t('on-room-err'), db: t('on-db'), dbErr: t('on-db-err'), conn: !document.getElementById('on-conn').hidden };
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
const logText = (page) => page.evaluate(() => [...document.querySelectorAll('#moves li')].map((li) => li.textContent).join(' / '));
const topName = (page) => txt(page, '#panel-top .pn');
const bottomSide = (page) => page.evaluate(() => document.getElementById('panel-bottom').dataset.side);
const modeLabel = (page) => txt(page, '#mode-label');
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
async function noErrors(errs, pages, label) {
  const handler = [];
  for (const p of pages) { try { handler.push(...await p.evaluate(() => (window.__mock ? window.__mock.handlerErrors : []))); } catch (e) { /* page gone */ } }
  check(label + ': no page/console errors', errs.length === 0, errs.slice(0, 4));
  check(label + ': no exceptions in room/db callbacks', handler.length === 0, handler.slice(0, 2));
}

let browser;
async function pair(qa, qb, errs) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await ctx.addInitScript({ content: MOCK_CLAUDE });
  await ctx.addInitScript(SEEN_INTRO);
  const A = await ctx.newPage(); watchErrors(A, 'A', errs);
  const B = await ctx.newPage(); watchErrors(B, 'B', errs);
  const ua = PAGE + (qa ? '?' + qa : ''), ub = PAGE + (qb ? '?' + qb : '');
  await A.goto(ua); await B.goto(ub);
  return { ctx, A, B, ua, ub };
}
async function create(A, name, ms) {
  await openOnline(A);
  await until(A, () => !/connecting/.test(document.getElementById('on-conn').textContent), null, 4000);
  await A.fill('#opt-name', name);
  await A.click('#on-create');
  const ok = await until(A, () => !document.getElementById('on-live').hidden, null, ms || 8000);
  return ok ? (await txt(A, '#on-code')) : '';
}

/* ======================================================================
   A full short game between two pages: o.qa / o.qb configure the mock for host A / guest B.
   ====================================================================== */
async function fullGame(o) {
  const errs = [];
  const { ctx, A, B, ua, ub } = await pair(o.qa, o.qb, errs);
  const L = o.label;
  let exp = E.newGame();

  // --- A creates ---
  let code;
  if (o.early) {
    // press Create while the room is still connecting: it says so, then carries on by itself
    await openOnline(A);
    await A.fill('#opt-name', 'Ada');
    check(L + ': while connecting, the room line counts seconds', /^connecting… \ds$/.test((await pane(A)).room), (await pane(A)).room);
    check(L + ': while connecting, Create and Join are enabled', !(await A.isDisabled('#on-create')) && !(await A.isDisabled('#on-join')));
    await A.click('#on-create');
    const p = await pane(A);
    check(L + ': pressing Create while connecting shows "Connecting…"', p.wait === 'Connecting… your game starts as soon as the live room or saved games connect.', p.wait);
    check(L + ': …and keeps the current bot game meanwhile', (await modeLabel(A)) === 'Medium bot', await modeLabel(A));
    const ok = await until(A, () => !document.getElementById('on-live').hidden, null, 9000);
    check(L + ': the game is created once the room connects', ok, await pane(A));
    code = ok ? await txt(A, '#on-code') : '';
  } else code = await create(A, 'Ada');
  check(L + ': A created a game with a valid code', /^[ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/.test(code || ''), code);
  if (!code) { await ctx.close(); return; }
  let pa = await pane(A);
  if (o.hostMsg) check(L + ': host pane message', o.hostMsg.test(pa.msg), pa.msg);
  else check(L + ': host pane says "Share code ' + code + ' — waiting for your friend"', pa.msg === 'Share code ' + code + ' — waiting for your friend', pa.msg);
  check(L + ': host pane, live room line', o.roomLine.test(pa.room), pa.room);
  check(L + ': host pane, saved games line', o.dbLineA.test(pa.db), pa.db);
  if (o.roomErr) check(L + ': host pane shows the live room failure with its code', await until(A, (t) => document.getElementById('on-room-err').textContent === t, o.roomErr, 3000), (await pane(A)).roomErr);
  else check(L + ': host pane shows no live room failure', pa.roomErr === '', pa.roomErr);
  const st0 = await statusLine(A);
  check(L + ': host status shows the code and a connection line', /^Share code [A-Z]{4} — waiting for your friend \| You can make your first move meanwhile · live room: .+ · saved games: .+$/.test(st0), st0);
  await A.click('#on-done');

  // --- B: code input (uppercase, no spaces, I/L/O kept visible with a reason) ---
  if (o.codeChecks) {
    await clickMove(B, 'e2', 'e4');
    await B.waitForFunction(() => document.getElementById('st-msg').textContent === 'Your move');
  }
  await openOnline(B);
  await B.fill('#opt-name', 'Bo');
  if (o.codeChecks) {
    const inView = (sel) => B.evaluate((s) => {
      const r = document.querySelector(s).getBoundingClientRect(), d = document.querySelector('#dlg-mode .dialog');
      return d.scrollTop === 0 && r.height > 0 && r.top >= 0 && r.bottom <= d.getBoundingClientRect().bottom;
    }, sel);
    const size = B.viewportSize();
    for (const [w, h, sel] of [[390, 664, '.on-box h3'], [390, 844, '#on-join']]) {
      await B.setViewportSize({ width: w, height: h });
      await B.evaluate(() => { document.querySelector('#dlg-mode .dialog').scrollTop = 0; });
      check(L + ': ' + w + 'x' + h + ': Join a game comes first and needs no scrolling (' + sel + ')', (await txt(B, '.on-box h3')) === 'Join a game' && await inView(sel), await B.evaluate((s) => document.querySelector(s).getBoundingClientRect().toJSON(), sel));
    }
    if (size) await B.setViewportSize(size);
    await B.fill('#opt-code', '');
    await B.locator('#opt-code').pressSequentially('kx ql');
    check(L + ': code field uppercases and drops spaces as you type, keeps L', (await B.inputValue('#opt-code')) === 'KXQL', await B.inputValue('#opt-code'));
    check(L + ': typing L says "' + ILO + '"', (await txt(B, '#on-err')) === ILO, await txt(B, '#on-err'));
    check(L + ': …in the Join box, under its button', await B.evaluate(() => document.getElementById('on-err').parentNode === document.getElementById('on-join').parentNode));
    await B.click('#on-join');
    check(L + ': Join with that code does not join', (await shown(B, '#on-form')) && (await modeLabel(B)) === 'Medium bot' && (await txt(B, '#on-err')) === ILO, await modeLabel(B));
    await B.fill('#opt-code', '');
    await B.locator('#opt-code').pressSequentially('ab12');
    check(L + ': digits stay visible with the same reason', (await B.inputValue('#opt-code')) === 'AB12' && (await txt(B, '#on-err')) === ILO, [await B.inputValue('#opt-code'), await txt(B, '#on-err')]);
    await B.fill('#opt-code', '');
    await B.locator('#opt-code').pressSequentially('ab');
    check(L + ': fixing the code clears the message', (await txt(B, '#on-err')) === '', await txt(B, '#on-err'));
  }
  if (o.wrongFirst) {
    const wrong = code === 'ZZZZ' ? 'YYYY' : 'ZZZZ';
    await B.fill('#opt-code', wrong);
    await B.click('#on-join');
    const looking = await until(B, (w) => { const m = document.getElementById('on-msg').textContent; return m.startsWith('Looking for game ' + w + '… live room: 2 people, nobody hosting ' + w) && /saved games: not found/.test(m); }, wrong, 6000);
    const m1 = (await pane(B)).msg;
    check(L + ': wrong code: "Looking for game ' + wrong + '… live room: 2 people, nobody hosting ' + wrong + ' · saved games: not found"', looking && m1.startsWith('Looking for game ' + wrong + '… live room: 2 people, nobody hosting ' + wrong + ' · saved games: not found'), m1);
    check(L + ': wrong code: "1 other game is open here (different code)"', / · 1 other game is open here \(different code\)$/.test(m1), m1);
    check(L + ': wrong code: status says it too, on one line', /^Looking for game [A-Z]{4}… \| Live room: 2 people, nobody hosting [A-Z]{4} · saved games: not found · 1 other game is open here \(different code\)$/.test(await statusLine(B)), await statusLine(B));
    const nf = await until(B, (w) => document.getElementById('on-msg').textContent === w, noGame(wrong), 11000);
    check(L + ': wrong code: after 9 s "No game ' + wrong + ' yet. Check the code; …"', nf, (await pane(B)).msg);
    check(L + ': wrong code: the details stay under it', /^Live room: 2 people, nobody hosting [A-Z]{4} · saved games: not found · 1 other game is open here \(different code\)$/.test((await pane(B)).sub), (await pane(B)).sub);
    check(L + ': wrong code: status "No game ' + wrong + ' yet — check the code"', (await stMsg(B)) === 'No game ' + wrong + ' yet — check the code', await statusLine(B));
    await B.click('#on-leave');
    await B.click('#mo-online');
    await B.fill('#opt-name', 'Bo');
  }
  await B.fill('#opt-code', '');
  await B.locator('#opt-code').pressSequentially(code.slice(0, 2).toLowerCase() + ' ' + code.slice(2).toLowerCase());
  check(L + ': code typed in lowercase with a space reads "' + code + '"', (await B.inputValue('#opt-code')) === code, await B.inputValue('#opt-code'));
  await B.click('#on-join');
  if (o.codeChecks) {
    check(L + ': joining only replaces the bot game after confirmation', await shown(B, '#dlg-confirm') && (await modeLabel(B)) === 'Medium bot');
    await B.click('#dc-ok');
  }
  if (o.early) {
    const p = await pane(B);
    check(L + ': B pressing Join while connecting shows "Connecting…"', /^Connecting…/.test(p.wait), p.wait);
  }
  const seated = await until(B, () => document.getElementById('dlg-mode').hidden && document.getElementById('st-msg').textContent === 'Waiting for Ada', null, o.early ? 10000 : 6000);
  check(L + ': B joins: dialog closes, "Waiting for Ada"', seated, await statusLine(B));
  if (!seated) { await noErrors(errs, [A, B], L); await ctx.close(); return; }
  check(L + ': B status line', o.guestSub.test(await txt(B, '#st-sub')), await statusLine(B));
  check(L + ': B plays Black, board flipped', (await bottomSide(B)) === 'b');
  check(L + ': A sees Bo', await until(A, () => document.querySelector('#panel-top .pn').textContent === 'Bo', null, 6000), await topName(A));
  if (o.guestPane) {
    await B.click('#btn-mode');
    const ids = { room: 'on-room', roomErr: 'on-room-err', db: 'on-db', dbErr: 'on-db-err' };
    for (const [k, re] of Object.entries(o.guestPane)) {
      const ok = await until(B, ([id, src]) => new RegExp(src).test(document.getElementById(id).textContent), [ids[k], re.source], 3000);
      check(L + ': guest pane ' + k + ' ' + re, ok, (await pane(B))[k]);
    }
    await B.keyboard.press('Escape');
  }

  // --- moves both ways, and a power ---
  exp = E.apply(exp, act(exp, 'move', 'e2', 'e4'));
  await clickMove(A, 'e2', 'e4');
  check(L + ': B sees e2-e4', await waitBoard(B, exp.b), await pageBoard(B));
  check(L + ': B "Your move"', await until(B, () => document.getElementById('st-msg').textContent === 'Your move', null, 4000), await statusLine(B));
  exp = E.apply(exp, act(exp, 'move', 'd7', 'd6'));
  await clickMove(B, 'd7', 'd6');
  check(L + ': A sees d7-d6', await waitBoard(A, exp.b), await pageBoard(A));
  exp = E.apply(exp, act(exp, 'charge', 'e4', 'e6'));
  await usePower(A, 'e4', 'e6');
  check(L + ': B sees the Charge e4-e6', await waitBoard(B, exp.b), await pageBoard(B));
  check(L + ': B log has "Charge e4–e6" and power ' + exp.pw.w, /Charge e4–e6/.test(await logText(B)) && (await txt(B, '#panel-top .pv')) === String(exp.pw.w), [await logText(B), await txt(B, '#panel-top .pv')]);
  exp = E.apply(exp, act(exp, 'move', 'g8', 'f6'));
  await clickMove(B, 'g8', 'f6');
  check(L + ': A sees Ng8-f6', await waitBoard(A, exp.b), await pageBoard(A));

  // --- B goes away, A moves, B comes back and catches up ---
  await B.goto('about:blank');
  exp = E.apply(exp, act(exp, 'move', 'g1', 'f3'));
  await clickMove(A, 'g1', 'f3');
  await wait(400);
  await B.goto(ub);
  const back = o.early ? 11000 : 6000;
  check(L + ': B back: resynced the move it missed', await waitBoard(B, exp.b, back), await pageBoard(B));
  check(L + ': B back: still Black, "Your move"', await until(B, () => document.getElementById('st-msg').textContent === 'Your move' && document.getElementById('panel-bottom').dataset.side === 'b', null, back), await statusLine(B));

  // --- A goes away, B moves, A comes back and catches up ---
  await A.goto('about:blank');
  exp = E.apply(exp, act(exp, 'move', 'b8', 'c6'));
  await clickMove(B, 'b8', 'c6');
  await wait(400);
  await A.goto(ua);
  check(L + ': A back: resynced the move it missed', await waitBoard(A, exp.b, back), await pageBoard(A));
  check(L + ': A back: still White, "Your move"', await until(A, () => document.getElementById('st-msg').textContent === 'Your move' && document.getElementById('panel-bottom').dataset.side === 'w', null, back), await statusLine(A));
  check(L + ': A back: knows its opponent is Bo', await until(A, () => document.querySelector('#panel-top .pn').textContent === 'Bo', null, back), await topName(A));
  exp = E.apply(exp, act(exp, 'move', 'b1', 'c3'));
  await clickMove(A, 'b1', 'c3');
  check(L + ': after both came back, B sees Nb1-c3', await waitBoard(B, exp.b), await pageBoard(B));

  // --- resign + rematch ---
  await B.click('#btn-resign');
  await B.click('#dc-ok');
  check(L + ': B "You resigned — Ada wins"', await until(B, () => document.getElementById('st-msg').textContent === 'You resigned — Ada wins', null, 4000), await statusLine(B));
  check(L + ': A "Bo resigned — you win"', await until(A, () => document.getElementById('st-msg').textContent === 'Bo resigned — you win', null, 6000), await statusLine(A));
  await A.click('#btn-again');
  check(L + ': rematch: B is White and to move', await until(B, () => document.getElementById('st-msg').textContent === 'Your move' && document.getElementById('panel-bottom').dataset.side === 'w', null, 6000), await statusLine(B));
  check(L + ': rematch: A is Black, "Waiting for Bo"', (await bottomSide(A)) === 'b' && (await stMsg(A)) === 'Waiting for Bo', await statusLine(A));
  let r = E.newGame();
  r = E.apply(r, act(r, 'move', 'e2', 'e4'));
  await clickMove(B, 'e2', 'e4');
  check(L + ': rematch: A sees B\'s e2-e4', await waitBoard(A, r.b), await pageBoard(A));

  // --- the saved game (db cases) ---
  if (o.doc) {
    await wait(300);
    const d = await A.evaluate((c) => window.__mock.dbPeek('games/' + c), code);
    check(L + ': saved game doc games/' + code + ' = {v:' + PROTO + ', code, g:2, s:1, st, by, sig, host:{Ada, b, key}, guest:{Bo, key}, t} (no clk: an untimed game)',
      !!d && d.v === PROTO && d.code === code && d.g === 2 && d.s === 1 && typeof d.st === 'string' && E.decode(d.st).b === r.b && d.host && d.host.name === 'Ada' && d.host.side === 'b' && d.guest && d.guest.name === 'Bo' && typeof d.t === 'number' &&
      typeof d.host.key === 'string' && typeof d.guest.key === 'string' && typeof d.sig === 'string' && (d.by === 'host' || d.by === 'guest') && !('clk' in d),
      d && { v: d.v, code: d.code, g: d.g, s: d.s, host: d.host, guest: d.guest, t: d.t });
    const subs = [await A.evaluate((c) => window.__mock.listenerCount('games/' + c), code), await B.evaluate((c) => window.__mock.listenerCount('games/' + c), code)];
    check(L + ': one doc subscription per page', subs[0] === 1 && subs[1] === 1, subs);
    // leaving unsubscribes
    await B.click('#btn-mode'); await B.click('#on-leave');
    await B.click('#dc-cancel');
    check(L + ': Keep playing keeps the seat and current position', await bottomSide(B) === 'w' && await pageBoard(B) === r.b && (await modeLabel(B)).includes(code));
    await B.click('#btn-mode'); await B.click('#on-leave'); await B.click('#dc-ok');
    check(L + ': leaving the game unsubscribes from the doc', (await B.evaluate((c) => window.__mock.listenerCount('games/' + c), code)) === 0);
    await B.keyboard.press('Escape');
  }
  if (o.after) await o.after({ A, B, code, L });
  await noErrors(errs, [A, B], L);
  await ctx.close();
}

/* ======================================================================
   Explanation cases
   ====================================================================== */
async function neither() {
  const errs = [];
  const q = 'room=0&db=0&roomDelay=1500&dbDelay=1500';
  const { ctx, A, B } = await pair(q, q, errs);
  const L = 'neither';
  await openOnline(A);
  let p = await pane(A);
  check(L + ': while asking, both lines say "connecting… Ns"', /^connecting… \ds$/.test(p.room) && /^connecting… \ds$/.test(p.db), [p.room, p.db]);
  await A.fill('#opt-name', 'Ada');
  await A.click('#on-create');
  p = await pane(A);
  check(L + ': Create while connecting shows "Connecting…"', /^Connecting…/.test(p.wait), p.wait);
  const ok = await until(A, (t) => !document.getElementById('on-unavail').hidden && document.getElementById('on-unavail').textContent === t, NONE_TXT, 4000);
  p = await pane(A);
  check(L + ': then the pane explains: "' + NONE_TXT.slice(0, 40) + '…"', ok, p.unavail);
  check(L + ': both lines say "not available here"', p.room === 'not available here' && p.db === 'not available here', [p.room, p.db]);
  check(L + ': "Connecting…" is gone, no share code', p.wait === '' && p.msg === '', p);
  check(L + ': Create and Join disabled, with the reason shown', (await A.isDisabled('#on-create')) && (await A.isDisabled('#on-join')) && (await shown(A, '#on-unavail')));
  check(L + ': the bot game is kept', (await modeLabel(A)) === 'Medium bot');
  await A.keyboard.press('Escape');
  await clickMove(A, 'e2', 'e4');
  check(L + ': the bot game still plays', await until(A, () => document.querySelectorAll('#moves .mv').length === 2 && !/…/.test(document.querySelector('#moves li').textContent), null, 8000));
  // the other page: an online seat saved earlier, opened where neither transport is available
  const seat = { v: 2, mode: 'online', settings: { name: 'Bo' }, history: [E.encode(E.newGame())], online: { code: 'KXQM', role: 'guest', side: 'b', g: 1, s: 0 } };
  await B.evaluate((j) => { sessionStorage.setItem('powerchess.v1', j); }, JSON.stringify(seat));
  await B.reload();
  const st = await until(B, (m) => document.getElementById('st-msg').textContent === m, 'Your view can\'t reach other players', 4000);
  check(L + ': a saved online game explains it in the status', st && (await txt(B, '#st-sub')) === NONE_TXT.slice(NONE_TXT.indexOf('Sign in')), await statusLine(B));
  await B.click('#sq-d7');
  check(L + ': tapping the board says it too', (await stMsg(B)) === 'Your view can\'t reach other players', await statusLine(B));
  check(L + ': board locked', await B.evaluate(() => document.getElementById('board').classList.contains('locked')));
  await openOnline(B);
  check(L + ': B pane explains it', (await pane(B)).unavail === NONE_TXT, (await pane(B)).unavail);
  await noErrors(errs, [A, B], L);
  await ctx.close();
  // use() itself failing (not just null) is shown with its code under each line
  const errs2 = [];
  const c2 = await pair('roomUseErr=unavailable&dbUseErr=not_permitted', '', errs2);
  await openOnline(c2.A);
  const shownNone = await until(c2.A, () => !document.getElementById('on-unavail').hidden, null, 3000);
  const p2 = await pane(c2.A);
  check(L + ', use() rejects: same explanation', shownNone && p2.unavail === NONE_TXT, p2.unavail);
  check(L + ', use() rejects: "Couldn\'t open the live room (unavailable)" / "Couldn\'t open saved games (not_permitted)"',
    p2.roomErr === 'Couldn\'t open the live room (unavailable)' && p2.dbErr === 'Couldn\'t open saved games (not_permitted)', [p2.roomErr, p2.dbErr]);
  await noErrors(errs2, [c2.A], L + ', use() rejects');
  await c2.ctx.close();
}

async function noClaude() {
  const errs = [];
  const { ctx, A } = await pair('noclaude=1', 'noclaude=1', errs);
  const L = 'opened as a file (no window.claude)';
  check(L + ': precondition', await A.evaluate(() => typeof window.claude === 'undefined'));
  await openOnline(A);
  const p = await pane(A);
  check(L + ': pane says "' + FILE_MSG + '."', p.unavail === FILE_MSG + '.', p.unavail);
  check(L + ': no connection lines (nothing to connect to)', !p.conn);
  check(L + ': Create and Join disabled with that reason', (await A.isDisabled('#on-create')) && (await A.isDisabled('#on-join')));
  await noErrors(errs, [A], L);
  await ctx.close();
}

async function presenceRejects() {
  const errs = [];
  const q = 'room=1&presErr=not_permitted';
  const { ctx, A, B } = await pair(q, q, errs);
  const L = 'room, presence() rejects';
  const code = await create(A, 'Ada');
  check(L + ': A still gets a code (the room is there)', /^[A-Z]{4}$/.test(code || ''), code);
  const shownErr = await until(A, () => document.getElementById('on-room-err').textContent === 'Couldn\'t share your game over the live room (not_permitted)', null, 3000);
  let p = await pane(A);
  check(L + ': A pane: "Couldn\'t share your game over the live room (not_permitted)"', shownErr, p.roomErr);
  check(L + ': A pane: "Your friend can\'t see game ' + code + ' yet"', p.msg === 'Your friend can\'t see game ' + code + ' yet', p.msg);
  check(L + ': A pane: why', p.sub === 'The live room refused your updates (not_permitted) and saved games aren\'t available here', p.sub);
  await A.click('#on-done');
  check(L + ': A status says the friend can\'t see it', (await stMsg(A)) === 'Your friend can\'t see game ' + code + ' yet', await statusLine(A));
  await A.click('#sq-e2');
  check(L + ': A board locked, tapping explains', (await stMsg(A)) === 'Your moves can\'t reach your friend', await statusLine(A));
  // B tries to join: nobody is hosting as far as the room shows, and B's own presence is refused too
  await openOnline(B);
  await B.fill('#opt-name', 'Bo');
  await B.fill('#opt-code', code);
  await B.click('#on-join');
  check(L + ': B pane shows its own presence failure', await until(B, () => document.getElementById('on-room-err').textContent === 'Couldn\'t share your game over the live room (not_permitted)', null, 3000), (await pane(B)).roomErr);
  p = await pane(B);
  check(L + ': B: "Looking for game ' + code + '… live room: 2 people, nobody hosting ' + code + ' · saved games: not available here"', p.msg === 'Looking for game ' + code + '… live room: 2 people, nobody hosting ' + code + ' · saved games: not available here', p.msg);
  check(L + ': B after 9 s: "No game ' + code + ' yet…"', await until(B, (m) => document.getElementById('on-msg').textContent === m, noGame(code), 11000), (await pane(B)).msg);
  check(L + ': B never seated', (await stMsg(B)) === 'No game ' + code + ' yet — check the code', await statusLine(B));
  await noErrors(errs, [A, B], L);
  await ctx.close();
}

async function readOnlyGuestNoRoom() {
  const errs = [];
  const { ctx, A, B } = await pair('db=1', 'db=1&dbRO=1', errs);
  const L = 'db only, guest read-only';
  const code = await create(A, 'Ada');
  check(L + ': A created', /^[A-Z]{4}$/.test(code || ''), code);
  await A.click('#on-done');
  await openOnline(B);
  await B.fill('#opt-name', 'Bo');
  await B.fill('#opt-code', code);
  await B.click('#on-join');
  const seated = await until(B, () => document.getElementById('st-msg').textContent === 'You can watch, but your moves can\'t reach Ada', null, 6000);
  check(L + ': B is seated from the saved game but told its moves can\'t reach Ada', seated, await statusLine(B));
  check(L + ': B status says why', (await txt(B, '#st-sub')) === 'The live room isn\'t available here and saved games are ' + RO_DB, await statusLine(B));
  await B.click('#btn-mode');
  const p = await pane(B);
  check(L + ': B pane: "Saved games: ' + RO_DB + '"', p.db === RO_DB, p.db);
  check(L + ': B pane: "Saving is off for you (not_permitted)"', p.dbErr === 'Saving is off for you (not_permitted)', p.dbErr);
  await B.keyboard.press('Escape');
  check(L + ': B board locked; resign disabled', await B.evaluate(() => document.getElementById('board').classList.contains('locked') && document.getElementById('btn-resign').disabled));
  let exp = E.newGame();
  exp = E.apply(exp, act(exp, 'move', 'e2', 'e4'));
  await clickMove(A, 'e2', 'e4');
  check(L + ': B can still watch: sees e2-e4', await waitBoard(B, exp.b), await pageBoard(B));
  await B.click('#sq-e7');
  check(L + ': tapping explains "Your moves can\'t reach Ada"', (await stMsg(B)) === 'Your moves can\'t reach Ada', await statusLine(B));
  check(L + ': B never wrote the doc', (await B.evaluate(() => window.__mock.writes.length)) === 0 && (await B.evaluate(() => window.__mock.writeErrors.map((e) => e.op + ':' + e.code).join(','))) === 'update:not_permitted',
    await B.evaluate(() => window.__mock.writeErrors));
  await noErrors(errs, [A, B], L);
  await ctx.close();
}

/* nothing answers: after 15 s the pending Create reports it (and leaves the current game alone) */
async function connectTimeout() {
  const errs = [];
  const q = 'room=1&db=1&roomDelay=40000&dbDelay=40000';
  const { ctx, A } = await pair(q, q, errs);
  const L = 'nothing answers for 15 s';
  await openOnline(A);
  await A.fill('#opt-name', 'Ada');
  await A.click('#on-create');
  check(L + ': "Connecting…" right away', /^Connecting…/.test((await pane(A)).wait), (await pane(A)).wait);
  check(L + ': …under Create game, where the error will be too', await A.evaluate(() => ['on-wait', 'on-err'].every((id) => document.getElementById(id).parentNode === document.getElementById('on-create').parentNode)));
  await wait(8000);
  let p = await pane(A);
  check(L + ': still connecting at 8 s, no failure yet; the lines count seconds', /^Connecting…/.test(p.wait) && p.err === '' && /^connecting… [789]s$/.test(p.room) && /^connecting… [789]s$/.test(p.db), p);
  const failed = await until(A, () => /^Couldn't connect in 15 s/.test(document.getElementById('on-err').textContent), null, 9000);
  p = await pane(A);
  check(L + ': at 15 s the pane reports the failure', failed && p.err === 'Couldn\'t connect in 15 s: neither the live room nor saved games answered. Check that you\'re signed in to Claude, then try again or reload the page.', p.err);
  check(L + ': "Connecting…" is gone; Create and Join still enabled', p.wait === '' && !(await A.isDisabled('#on-create')) && !(await A.isDisabled('#on-join')), p.wait);
  check(L + ': the bot game is kept', (await modeLabel(A)) === 'Medium bot', await modeLabel(A));
  await noErrors(errs, [A], L);
  await ctx.close();
}

/* the host may not save (viewer): it plays over the live room, and the pane says saving is off for it */
async function hostReadOnly() {
  const errs = [];
  const { ctx, A, B } = await pair('room=1&db=1&dbRO=1', 'room=1&db=1', errs);
  const L = 'host db read-only';
  const code = await create(A, 'Ada');
  check(L + ': A created', /^[A-Z]{4}$/.test(code || ''), code);
  const off = await until(A, () => /^Saving is off for you/.test(document.getElementById('on-db-err').textContent), null, 3000);
  const p = await pane(A);
  check(L + ': A pane: "Saving is off for you (not_permitted) — your moves still go over the live room"', off && p.dbErr === 'Saving is off for you (not_permitted) — your moves still go over the live room', p.dbErr);
  check(L + ': A pane: saved games "' + RO_DB + '"', p.db === RO_DB, p.db);
  check(L + ': A pane still offers the code', p.msg === 'Share code ' + code + ' — waiting for your friend', p.msg);
  await A.click('#on-done');
  check(L + ': A status says saved games are read-only', /saved games: read-only for you$/.test(await txt(A, '#st-sub')), await statusLine(A));
  await openOnline(B); await B.fill('#opt-name', 'Bo'); await B.fill('#opt-code', code); await B.click('#on-join');
  check(L + ': B joins over the live room', await until(B, () => document.getElementById('st-msg').textContent === 'Waiting for Ada', null, 6000), await statusLine(B));
  let exp = E.newGame();
  exp = E.apply(exp, act(exp, 'move', 'e2', 'e4')); await clickMove(A, 'e2', 'e4');
  check(L + ': B sees e2-e4', await waitBoard(B, exp.b), await pageBoard(B));
  exp = E.apply(exp, act(exp, 'move', 'c7', 'c5')); await clickMove(B, 'c7', 'c5');
  check(L + ': A sees c7-c5', await waitBoard(A, exp.b), await pageBoard(A));
  await wait(300);
  const d = await B.evaluate((c) => window.__mock.dbPeek('games/' + c), code);
  check(L + ': B (who may write) saved the game for both: host Ada, guest Bo, s=2', !!d && d.s === 2 && d.host && d.host.name === 'Ada' && d.host.side === 'w' && d.guest && d.guest.name === 'Bo', d && { s: d.s, host: d.host, guest: d.guest });
  check(L + ': A never wrote', (await A.evaluate(() => window.__mock.writes.length)) === 0);
  await noErrors(errs, [A, B], L);
  await ctx.close();
}

/* rejoining later through the saved game, with the opponent gone (a third page keeps the mock store alive) */
async function rejoinLater() {
  const errs = [];
  const { ctx, A, B, ua, ub } = await pair('db=1', 'db=1', errs);
  const L = 'rejoin later (saved game)';
  const S = await ctx.newPage(); watchErrors(S, 'S', errs);
  await S.goto(PAGE + '?db=1');
  await S.evaluate(() => window.claude.use('db'));
  const code = await create(A, 'Ada');
  await A.click('#on-done');
  await openOnline(B); await B.fill('#opt-name', 'Bo'); await B.fill('#opt-code', code); await B.click('#on-join');
  check(L + ': B joined', await until(B, () => document.getElementById('st-msg').textContent === 'Waiting for Ada', null, 6000), await statusLine(B));
  let exp = E.newGame();
  exp = E.apply(exp, act(exp, 'move', 'd2', 'd4')); await clickMove(A, 'd2', 'd4');
  check(L + ': B sees d2-d4', await waitBoard(B, exp.b), await pageBoard(B));
  // both leave; the move is dated 3 minutes back
  await A.goto('about:blank');
  await B.goto('about:blank');
  await S.evaluate((c) => { const d = window.__mock.dbPeek('games/' + c); d.t = Date.now() - 3 * 60 * 1000 - 5000; window.__mock.dbPut('games/' + c, d); }, code);
  await B.goto(ub);
  check(L + ': B back with Ada gone: board from the saved game', await waitBoard(B, exp.b), await pageBoard(B));
  check(L + ': B: "Your move" · "Ada\'s last move was 3 min ago"', await until(B, () => document.getElementById('st-msg').textContent === 'Your move' && / · Ada's last move was 3 min ago$/.test(document.getElementById('st-sub').textContent), null, 4000), await statusLine(B));
  exp = E.apply(exp, act(exp, 'move', 'd7', 'd5')); await clickMove(B, 'd7', 'd5');
  await wait(300);
  await B.goto('about:blank');
  await A.goto(ua);
  check(L + ': A back later sees B\'s reply', await waitBoard(A, exp.b), await pageBoard(A));
  check(L + ': A: "Your move" · "Bo\'s last move was just now"', await until(A, () => document.getElementById('st-msg').textContent === 'Your move' && / · Bo's last move was just now$/.test(document.getElementById('st-sub').textContent), null, 4000), await statusLine(A));
  await noErrors(errs, [A, S], L);
  await ctx.close();
}

/* the saved game never answers: the first read is limited to 10 s, then the join line says so */
async function silentDoc() {
  const errs = [];
  const { ctx, B } = await pair('', 'db=1&docSilent=1', errs);
  const L = 'saved game never answers';
  await openOnline(B); await B.fill('#opt-name', 'Bo'); await B.fill('#opt-code', 'KXQM'); await B.click('#on-join');
  await wait(500);
  let p = await pane(B);
  check(L + ': "Looking for game KXQM… live room: not available here · saved games: looking…"', p.msg === 'Looking for game KXQM… live room: not available here · saved games: looking…', p.msg);
  await wait(9000);
  check(L + ': still looking at 9.5 s (the read has 10 s)', /saved games: looking…$/.test((await pane(B)).msg), (await pane(B)).msg);
  const done = await until(B, (m) => document.getElementById('on-msg').textContent === m, noGame('KXQM'), 3000);
  p = await pane(B);
  check(L + ': after 10 s: "No game KXQM yet…" with "saved games: no answer after 10 s"', done && p.sub === 'Live room: not available here · saved games: no answer after 10 s', [p.msg, p.sub]);
  await noErrors(errs, [B], L);
  await ctx.close();
}

/* a cached (stale) doc snapshot must not roll a page back */
async function staleCache() {
  const errs = [];
  const { ctx, A, B, ub } = await pair('db=1', 'db=1', errs);
  const L = 'db only, stale cached snapshot';
  const code = await create(A, 'Ada');
  await A.click('#on-done');
  await openOnline(B); await B.fill('#opt-name', 'Bo'); await B.fill('#opt-code', code); await B.click('#on-join');
  await until(B, () => document.getElementById('st-msg').textContent === 'Waiting for Ada', null, 6000);
  let exp = E.newGame();
  exp = E.apply(exp, act(exp, 'move', 'e2', 'e4')); await clickMove(A, 'e2', 'e4'); await waitBoard(B, exp.b);
  exp = E.apply(exp, act(exp, 'move', 'e7', 'e5')); await clickMove(B, 'e7', 'e5'); await waitBoard(A, exp.b);
  await wait(300);
  // B's tab cache now holds an older copy than B's own saved game (signed by Ada, as she wrote it at the start)
  const old = E.newGame();
  const ada = await seat((await pageSeat(A)).priv);
  const stale = await signedDoc(ada, { code, g: 1, s: 0, st: E.encode(old), by: 'host', host: { name: 'Ada', side: 'w', key: ada.key }, guest: null, t: 1 });
  await B.evaluate(([c, d]) => { const k = '__mockdb_cache'; const all = JSON.parse(sessionStorage.getItem(k) || '{}'); all['games/' + c] = d; sessionStorage.setItem(k, JSON.stringify(all)); }, [code, stale]);
  await B.goto(ub);
  await wait(1200);
  check(L + ': B got the stale cached snapshot', (await B.evaluate(() => window.__mock.snaps.filter((s) => s.fromCache).length)) >= 1);
  check(L + ': B kept the newer game (not rolled back)', (await pageBoard(B)) === exp.b, await pageBoard(B));
  check(L + ': B did not write the stale state back', (await B.evaluate(() => window.__mock.writes.filter((w) => w.data && w.data.s < 2).length)) === 0);
  const d = await A.evaluate((c) => window.__mock.dbPeek('games/' + c), code);
  check(L + ': the doc still has s=2', d && d.s === 2, d && d.s);
  await noErrors(errs, [A, B], L);
  await ctx.close();
}

/* ---------------- main ---------------- */
const CASES = [
  ['room', 'room only: full game', () => fullGame({ label: 'room only', qa: 'room=1', qb: 'room=1', codeChecks: true,
    roomLine: /^connected · (only you have|\d people have) this page open$/, dbLineA: /^not available here$/, guestSub: /^Playing Ada \(online\)$/ })],
  ['db', 'db only: full game', () => fullGame({ label: 'db only', qa: 'db=1', qb: 'db=1', doc: true,
    roomLine: /^not available here$/, dbLineA: /^on$/, guestSub: /^Playing Ada through the saved game$/ })],
  ['both', 'room and db: full game (wrong code first)', () => fullGame({ label: 'room+db', qa: 'room=1&db=1', qb: 'room=1&db=1', doc: true, wrongFirst: true,
    roomLine: /^connected · (only you have|\d people have) this page open$/, dbLineA: /^on$/, guestSub: /^Playing Ada \(online\)$/,
    guestPane: { room: /^connected · 2 people have this page open$/, db: /^on$/, roomErr: /^$/, dbErr: /^$/ } })],
  ['neither', 'neither: explanation', neither],
  ['file', 'no window.claude: published page note', noClaude],
  ['presrej', 'room whose presence() rejects: explanation', presenceRejects],
  ['presrej-db', 'presence() rejects, db on: full game over the saved game', () => fullGame({ label: 'presence rejects + db', qa: 'room=1&db=1&presErr=not_permitted', qb: 'room=1&db=1&presErr=not_permitted', doc: true,
    roomLine: /^connected · (only you have|\d people have) this page open$/, dbLineA: /^on$/, roomErr: 'Couldn\'t share your game over the live room (not_permitted)',
    guestSub: /^Playing Ada through the saved game$/,
    guestPane: { roomErr: /^Couldn't share your game over the live room \(not_permitted\)$/, db: /^on$/, dbErr: /^$/ } })],
  ['dbro', 'db writes refused for the guest (room on): full game', () => fullGame({ label: 'guest db read-only', qa: 'room=1&db=1', qb: 'room=1&db=1&dbRO=1', doc: true,
    roomLine: /^connected · (only you have|\d people have) this page open$/, dbLineA: /^on$/, guestSub: /^Playing Ada \(online\)$/,
    guestPane: { db: new RegExp('^' + RO_DB + '$'), dbErr: /^Saving is off for you \(not_permitted\) — your moves still go over the live room$/ } })],
  ['dbro-noroom', 'db writes refused for the guest, no room: explanation', readOnlyGuestNoRoom],
  ['slowroom', 'room resolving after 5 s: Create/Join wait, then a full game', () => fullGame({ label: 'room after 5 s', qa: 'room=1&roomDelay=5000', qb: 'room=1&roomDelay=5000', early: true,
    roomLine: /^connected · (only you have|\d people have) this page open$/, dbLineA: /^not available here$/, guestSub: /^Playing Ada \(online\)$/ })],
  ['hostro', 'db writes refused for the host: plays over the room, says saving is off', hostReadOnly],
  ['later', 'rejoin later through the saved game, opponent gone', rejoinLater],
  ['silent', 'saved game never answers: 10 s limit on the first read', silentDoc],
  ['timeout', 'Create while nothing answers: failure reported after 15 s', connectTimeout],
  ['stale', 'stale cached doc snapshot is ignored', staleCache]
];
(async () => {
  const t0 = Date.now();
  browser = await chromium.launch();
  for (const [key, name, fn] of CASES) {
    if (ONLY.length && !ONLY.includes(key)) continue;
    scen = key;
    console.log('\n== ' + name);
    try { await fn(); } catch (e) { check('case ran to completion', false, String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')); }
  }
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log('\n' + (results.length - failed.length) + ' passed, ' + failed.length + ' failed (' + ((Date.now() - t0) / 1000).toFixed(1) + 's)');
  if (failed.length) { console.log('Failures:'); for (const f of failed) console.log('  [' + f.scen + '] ' + f.name); }
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
