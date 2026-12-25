// Regression tests through the real page for the scenarios of the Power Chess playtest report (December 2026):
// meters restored by Undo, en passant after a Charge, Pierce check, Cannon + Undo, Revive in the report's line,
// check that a power escapes, reload then Undo, castling Undo and replay, input locked after resignation and mate.
// Run: node tests/playtest-page.js   (PW_BROWSER=chromium|webkit; exits non-zero on any failure)
'use strict';
const path = require('path');
const { pathToFileURL } = require('url');
const { launch, NAME, SEEN_INTRO } = require('./browser');
const E = require('../engine.js')();

const URL = pathToFileURL(path.resolve(__dirname, '../index.html')).href;
const KEY = 'powerchess.v1';
const STUB = () => { window.claude = { use: async () => null }; };
const T = 15000; // generous: several agents drive browsers on this machine at once

let failures = 0, passes = 0;
function check(name, cond, detail) {
  if (cond) { passes++; console.log('  ok   ' + name); }
  else { failures++; console.log('  FAIL ' + name + (detail !== undefined ? '  -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
async function step(name, fn) {
  console.log('\n# ' + name);
  try { await fn(); } catch (e) { failures++; console.log('  FAIL (exception) ' + name + ': ' + (e && e.stack || e)); }
}

/* ---------- engine helpers ---------- */
const sq = (n) => E.sq(n);
function boardFromRows(rows) { let out = ''; for (let r = 0; r < 8; r++) out += rows[7 - r]; return out; }
function mk(rows, extra) { return Object.assign(E.newGame(), { b: boardFromRows(rows), cs: '', ply: 40 }, extra); }
// Play a line in the engine: 'e2e4', 'c7b8=N', or [type, from, to] for powers (Convert/Cannon: `to` is the target).
function line(moves, s0) {
  const out = [s0 || E.newGame()];
  for (const m of moves) {
    const s = out[out.length - 1];
    let a;
    if (typeof m === 'string') {
      const promo = m.includes('=') ? m.slice(-1) : undefined;
      a = E.actionsFrom(s, sq(m.slice(0, 2))).find((x) => x.t === 'move' && x.to === sq(m.slice(2, 4)) && x.promo === promo);
    } else {
      a = E.actionsFrom(s, sq(m[1])).find((x) => x.t === m[0] && (x.to === sq(m[2]) || x.target === sq(m[2])));
    }
    if (!a) throw new Error('illegal in the engine: ' + JSON.stringify(m) + ' at ply ' + s.ply);
    out.push(E.apply(s, a));
  }
  return out;
}
function saveData(mode, states, settings) {
  return JSON.stringify({ v: 2, mode, settings: Object.assign({ diff: 'medium', sideChoice: 'w', human: 'w', flipEach: false, flipped: false }, settings || {}), history: states.map((s) => E.encode(s)), online: null });
}

/* ---------- page helpers ---------- */
const errors = [];
async function newPage(browser, tag) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  await ctx.addInitScript(STUB);
  await ctx.addInitScript(SEEN_INTRO);
  const page = await ctx.newPage();
  page.setDefaultTimeout(T);
  page.on('console', (m) => { if (m.type() === 'error') errors.push(tag + ' console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push(tag + ' pageerror: ' + e.message));
  await page.goto(URL);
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
async function waitHist(page, n, timeout) {
  const t0 = Date.now();
  while (Date.now() - t0 < (timeout || T)) { if (await histLen(page) >= n) return true; await page.waitForTimeout(60); }
  return false;
}
async function waitYourMove(page) {
  await page.waitForFunction(() => /^(Check — )?[Yy]our move$/.test(document.getElementById('st-msg').textContent), null, { timeout: T });
}
async function text(page, sel) { return (await page.textContent(sel)).replace(/\s+/g, ' ').trim(); }
async function classes(page, sel) { return (await page.getAttribute(sel, 'class')) || ''; }
async function ptTargets(page) { return page.$$eval('#hit .sq.pt', (els) => els.map((e) => e.id.slice(3)).sort()); }
async function moveTargets(page) { return page.$$eval('#hit .sq.mv, #hit .sq.cap', (els) => els.map((e) => e.id.slice(3)).sort()); }
async function selected(page, n) { return /selected/.test(await page.getAttribute('#sq-' + n, 'aria-label')); }
// classes of the board background cell under a square (last-move tint, check glow)
async function bgClass(page, n) {
  return page.evaluate((id) => {
    const cells = [...document.querySelectorAll('#hit .sq')]; const bg = [...document.querySelectorAll('#bg i')];
    return bg[cells.findIndex((c) => c.id === id)].className;
  }, 'sq-' + n);
}
async function glowing(page) {
  return page.evaluate(() => {
    const cells = [...document.querySelectorAll('#hit .sq')]; const bg = [...document.querySelectorAll('#bg i')];
    return bg.map((b, i) => (b.classList.contains('chk') ? cells[i].id.slice(3) : '')).filter(Boolean);
  });
}
// Both panels' meters as drawn: lit segments, number and aria-valuenow, keyed by the panel's side.
async function meters(page) {
  return page.evaluate(() => {
    const r = {};
    for (const id of ['panel-bottom', 'panel-top']) {
      const P = document.getElementById(id);
      r[P.dataset.side] = { segs: P.querySelectorAll('.segs i.on').length, pv: P.querySelector('.pv').textContent, now: P.querySelector('.meter').getAttribute('aria-valuenow') };
    }
    return r;
  });
}
async function checkMeters(page, pw, label) {
  const m = await meters(page);
  const ok = ['w', 'b'].every((c) => m[c] && m[c].segs === pw[c] && m[c].pv === String(pw[c]) && m[c].now === String(pw[c]));
  check(label + ': both meters show W ' + pw.w + ' / B ' + pw.b + ' (segments, number, aria)', ok, m);
}
const PN = { P: 'pawn', N: 'knight', B: 'bishop', R: 'rook', Q: 'queen', K: 'king' };
// The squares' aria-labels against an engine board (the sprites are compared by smoke.js; labels catch a stale board).
async function checkLabels(page, s, label) {
  await page.waitForTimeout(250);
  const labels = await page.$$eval('#hit .sq', (els) => Object.fromEntries(els.map((e) => [e.id.slice(3), e.getAttribute('aria-label')])));
  const bad = [];
  for (let i = 0; i < 64; i++) {
    const n = E.name(i), p = s.b[i], lab = labels[n] || '';
    const want = p === '.' ? n + ', empty' : n + ', ' + (p === p.toUpperCase() ? 'white ' : 'black ') + PN[p.toUpperCase()];
    if (!lab.startsWith(want)) bad.push(n + ': ' + lab);
  }
  check(label + ': board on screen matches the engine', bad.length === 0, bad.slice(0, 6).join('; '));
}
async function sameState(page, want, label) {
  const s = await curState(page);
  check(label + ': saved state equals the earlier one', E.encode(s) === E.encode(want), { b: s.b, pw: s.pw, turn: s.turn, ply: s.ply });
}
// UI actions: a normal move by two clicks, a power through the Powers card.
async function move(page, from, to) { await clickSq(page, from); await clickSq(page, to); }
async function power(page, name, from, to) {
  await clickSq(page, from);
  const card = await text(page, '#pp-name');
  if (card !== name) throw new Error('Powers card shows ' + card + ', not ' + name + ', for ' + from);
  await page.click('#btn-use');
  await clickSq(page, to);
}

/* ---------- positions ---------- */
// The report's local line: 1.e3 d5 2.Charge e3–e5 a6 3.a3 Pierce Qd8×d2+ 4.Qxd2 h6 5.Bb5+ c6 6.Convert Bb5→c6 h5
// 7.g4 hxg4 8.h4, then (Cannon Rh8×h4, undone) 8…Nf6 9.c7+ Bd7 10.cxb8=N Rxb8 11.h5 Revive Ke8→Qd8.
const L = line(['e2e3', 'd7d5', ['charge', 'e3', 'e5'], 'a7a6', 'a2a3', ['pierce', 'd8', 'd2'], 'd1d2', 'h7h6', 'f1b5', 'c7c6',
  ['convert', 'b5', 'c6'], 'h6h5', 'g2g4', 'h5g4', 'h2h4']);
// L[3]: after the Charge; L[5]: after 3.a3; L[6]: after Pierce+; L[15]: after 8.h4
const LC = line([['cannon', 'h8', 'h4']], L[15]);
const LR = line(['g8f6', 'c6c7', 'c8d7', 'c7b8=N', 'a8b8', 'h4h5'], L[15]);
// The report's Medium game: 1.e4 Nc6 2.Nf3 Leap Nc6–e5×f3+ 3.gxf3 Nf6 4.Bc4 e5, White to castle.
const CASTLE = line(['e2e4', 'b8c6', 'g1f3', ['leap', 'c6', 'f3'], 'g2f3', 'g8f6', 'f1c4', 'e7e5']);
// Back rank: after any quiet White move, Black's only mate is …Rd1#. White's pawns stand on their start rank (no Charge)
// and White has no other piece, so no power can escape.
const MATE = mk(['...r..k.', '.....ppp', '........', '........', '........', '........', 'P....PPP', '......K.'], { pw: { w: 3, b: 2 } });

/* ================= main ================= */
(async () => {
  const browser = await launch();
  console.log('browser: ' + NAME);

  await step('Local: Charge e3–e5 is taken en passant at once; Undo restores position and meters; the chance passes', async () => {
    const { ctx, page } = await newPage(browser, 'ep');
    await seed(page, saveData('local', [L[0]]));
    await move(page, 'e2', 'e3'); await move(page, 'd7', 'd5');
    await clickSq(page, 'e3');
    check('e3 pawn: Use Charge (1) enabled', (await text(page, '#btn-use-lbl')) === 'Use Charge (1)' && !(await page.isDisabled('#btn-use')));
    await page.click('#btn-use');
    check('Charge from e3 targets e5 only', JSON.stringify(await ptTargets(page)) === '["e5"]', await ptTargets(page));
    await clickSq(page, 'e5');
    await sameState(page, L[3], 'after 2.Charge e3–e5');
    await checkMeters(page, L[3].pw, 'after the Charge');
    await clickSq(page, 'd5');
    check('d5 pawn is offered e4 at once (capture ring)', /\bcap\b/.test(await classes(page, '#sq-e4')), await moveTargets(page));
    await clickSq(page, 'e4');
    let s = await curState(page);
    check('dxe4 e.p. removes the charged e5 pawn', s.b[sq('e4')] === 'p' && s.b[sq('e5')] === '.' && s.b[sq('d5')] === '.' && s.last.ep === true, s.b);
    check('en passant earns Black 2 (move + capture)', s.pw.b === L[3].pw.b + 2, s.pw);
    check('log shows dxe4', /dxe4/.test(await text(page, '#moves')), await text(page, '#moves'));
    await checkMeters(page, s.pw, 'after dxe4');
    await page.click('#btn-undo');
    await sameState(page, L[3], 'Undo of dxe4');
    await checkLabels(page, L[3], 'Undo of dxe4');
    await checkMeters(page, L[3].pw, 'Undo of dxe4');
    check('Undo of dxe4: log is back to 1.e3 d5 2.Charge e3–e5', (await text(page, '#moves')).replace(/\s/g, '') === '1.e3d52.Chargee3–e5', await text(page, '#moves'));
    await page.click('#btn-undo');
    await sameState(page, L[2], 'Undo of the Charge');
    await checkMeters(page, L[2].pw, 'Undo of the Charge (White gets its power back)');
    await checkLabels(page, L[2], 'Undo of the Charge');
    await power(page, 'Charge', 'e3', 'e5');
    await move(page, 'a7', 'a6'); await move(page, 'a2', 'a3');
    await sameState(page, L[5], 'after 2…a6 3.a3');
    await clickSq(page, 'd5');
    check('after 2…a6 3.a3 the d5 pawn is no longer offered e4', JSON.stringify(await moveTargets(page)) === '["d4"]', await moveTargets(page));
    await ctx.close();
  });

  await step('Local: Pierce Qd8×d2+ through the Powers card, check, no unrelated reply, Qxd2; Cannon Rh8×h4 and Undo; Revive in the line', async () => {
    const { ctx, page } = await newPage(browser, 'line');
    await seed(page, saveData('local', L.slice(0, 6)));
    await clickSq(page, 'd8');
    check('d8 queen: Use Pierce (3) enabled', (await text(page, '#btn-use-lbl')) === 'Use Pierce (3)' && !(await page.isDisabled('#btn-use')), await text(page, '#btn-use-lbl'));
    await page.click('#btn-use');
    check('Pierce targets include d2 (over d5)', (await ptTargets(page)).includes('d2') && /jumping over d5/.test(await page.getAttribute('#sq-d2', 'aria-label')), await page.getAttribute('#sq-d2', 'aria-label'));
    await clickSq(page, 'd2');
    await sameState(page, L[6], 'after 3…Pierce Qd8×d2+');
    check('status: White to move — check', (await text(page, '#st-msg')) === 'White to move — check', await text(page, '#st-msg'));
    check('only the white king glows', JSON.stringify(await glowing(page)) === '["e1"]', await glowing(page));
    check('log shows Pierce Qd8×d2+', /Pierce Qd8×d2\+/.test(await text(page, '#moves')), await text(page, '#moves'));
    await clickSq(page, 'h2');
    check('unrelated h2 pawn: no move dots', (await moveTargets(page)).length === 0, await moveTargets(page));
    check('unrelated h2 pawn: Charge has no target', await page.isDisabled('#btn-use'), await text(page, '#pp-why'));
    await clickSq(page, 'h3');
    check('clicking h3 does not move the h2 pawn', (await histLen(page)) === 7 && (await curState(page)).b[sq('h2')] === 'P');
    await move(page, 'd1', 'd2');
    let s = await curState(page);
    check('4.Qxd2 takes the queen and ends the check', s.b[sq('d2')] === 'Q' && s.caps.w === 'q' && !E.status(s).check, s.caps);
    check('status: Black to move, no check', (await text(page, '#st-msg')) === 'Black to move', await text(page, '#st-msg'));
    check('no king glows after Qxd2', (await glowing(page)).length === 0, await glowing(page));

    // 4…h6 5.Bb5+ c6 6.Convert Bb5→c6 h5 7.g4 hxg4 8.h4
    await move(page, 'h7', 'h6'); await move(page, 'f1', 'b5'); await move(page, 'c7', 'c6');
    await power(page, 'Convert', 'b5', 'c6');
    await move(page, 'h6', 'h5'); await move(page, 'g2', 'g4'); await move(page, 'h5', 'g4'); await move(page, 'h2', 'h4');
    await sameState(page, L[15], 'after 8.h4');
    await checkMeters(page, L[15].pw, 'after 8.h4');
    await clickSq(page, 'h8');
    await page.click('#btn-use');
    check('Cannon from h8 targets h4 only (4 squares away)', JSON.stringify(await ptTargets(page)) === '["h4"]', await ptTargets(page));
    await clickSq(page, 'h4');
    await sameState(page, LC[1], 'after 8…Cannon Rh8×h4');
    check('Cannon: rook stays on h8, h4 is empty', /^h8, black rook/.test(await page.getAttribute('#sq-h8', 'aria-label')) && /^h4, empty/.test(await page.getAttribute('#sq-h4', 'aria-label')));
    await checkMeters(page, LC[1].pw, 'after the Cannon');
    await page.click('#btn-undo');
    await sameState(page, L[15], 'Undo of the Cannon');
    check('Undo of the Cannon: pawn back on h4, Black to move', /^h4, white pawn/.test(await page.getAttribute('#sq-h4', 'aria-label')) && (await text(page, '#st-msg')) === 'Black to move');
    await checkMeters(page, L[15].pw, 'Undo of the Cannon (Black\'s power back)');

    // 8…Nf6 9.c7+ Bd7 10.cxb8=N Rxb8 11.h5, Revive Ke8 → d8
    await move(page, 'g8', 'f6'); await move(page, 'c6', 'c7');
    check('9.c7 is a discovered check', (await text(page, '#st-msg')) === 'Black to move — check', await text(page, '#st-msg'));
    await move(page, 'c8', 'd7');
    await move(page, 'c7', 'b8');
    await page.click('#promo-N');
    await move(page, 'a8', 'b8'); await move(page, 'h4', 'h5');
    await sameState(page, LR[6], 'after 11.h5');
    await checkMeters(page, { w: LR[6].pw.w, b: 10 }, 'after 11.h5 (Black full)');
    const rv = E.legalActions(LR[6]).filter((a) => a.t === 'revive');
    await clickSq(page, 'e8');
    check('Revive card ready with one target', (await text(page, '#btn-use-lbl')) === 'Use Revive (10)' && !(await page.isDisabled('#btn-use')) && (await text(page, '#pp-why')) === '1 target available.', await text(page, '#pp-why'));
    await page.click('#btn-use');
    check('Revive target d8 only (the one empty square next to e8)', JSON.stringify(await ptTargets(page)) === '["d8"]', await ptTargets(page));
    await clickSq(page, 'd8');
    s = await curState(page);
    check('engine picks the queen here (pool N, Q)', rv.length === 1 && rv[0].piece === 'Q', rv);
    check('Revive: the engine\'s piece (black queen) stands on d8', s.b[sq('d8')] === 'q' && /^d8, black queen/.test(await page.getAttribute('#sq-d8', 'aria-label')) && s.last.t === 'revive', s.b);
    check('Revive: queen leaves White\'s captures', s.caps.w === 'n', s.caps);
    await checkMeters(page, { w: LR[6].pw.w, b: 0 }, 'after Revive (Black spent the whole meter)');
    check('log shows Revive Ke8→Qd8', /Revive Ke8→Qd8/.test(await text(page, '#moves')), await text(page, '#moves'));
    await ctx.close();
  });

  await step('Local: 1.f3 e5 2.g4 Qh4+ is check, not mate; Leap Ng1–h3–f2 blocks; reload keeps it; Undo after reload', async () => {
    const { ctx, page } = await newPage(browser, 'leapcheck');
    await seed(page, saveData('local', [E.newGame()]));
    await move(page, 'f2', 'f3'); await move(page, 'e7', 'e5'); await move(page, 'g2', 'g4'); await move(page, 'd8', 'h4');
    const checked = await curState(page);
    check('status: White to move — check (not mate)', (await text(page, '#st-msg')) === 'White to move — check' && !(await page.isVisible('#btn-again')), await text(page, '#st-msg'));
    check('log shows Qh4+ (not #)', /Qh4\+/.test(await text(page, '#moves')) && !/#/.test(await text(page, '#moves')), await text(page, '#moves'));
    await clickSq(page, 'g1');
    check('g1 knight: Use Leap (2) enabled', (await text(page, '#btn-use-lbl')) === 'Use Leap (2)' && !(await page.isDisabled('#btn-use')), await text(page, '#pp-why'));
    await page.click('#btn-use');
    check('Leap targets include f2', (await ptTargets(page)).includes('f2'), await ptTargets(page));
    await clickSq(page, 'f2');
    const after = await curState(page);
    check('Leap g1–h3–f2 blocks: knight on f2, Black to move, no check', after.b[sq('f2')] === 'N' && after.last.mid === sq('h3') && (await text(page, '#st-msg')) === 'Black to move', await text(page, '#st-msg'));
    const log = await text(page, '#moves');
    check('log shows Leap Ng1–h3–f2', /Leap Ng1–h3–f2/.test(log), log);
    await page.reload(); await page.waitForSelector('#sq-e2'); await page.waitForTimeout(300);
    await sameState(page, after, 'after reload');
    await checkLabels(page, after, 'after reload');
    check('after reload: Black to move, same log', (await text(page, '#st-msg')) === 'Black to move' && (await text(page, '#moves')) === log, await text(page, '#moves'));
    await checkMeters(page, after.pw, 'after reload');
    await page.click('#btn-undo');
    await sameState(page, checked, 'Undo after reload');
    await checkLabels(page, checked, 'Undo after reload');
    check('Undo after reload: back to White to move — check, the king glows', (await text(page, '#st-msg')) === 'White to move — check' && JSON.stringify(await glowing(page)) === '["e1"]', await glowing(page));
    await checkMeters(page, checked.pw, 'Undo after reload');
    await ctx.close();
  });

  await step('Medium bot: O-O, Undo takes back the pair, castling can be played again', async () => {
    const { ctx, page } = await newPage(browser, 'castle');
    const pos = CASTLE[CASTLE.length - 1];
    await seed(page, saveData('bot', CASTLE, { diff: 'medium' }));
    const log0 = await text(page, '#moves');
    await checkMeters(page, pos.pw, 'seeded castling position');
    await clickSq(page, 'e1');
    check('king e1 offers g1', (await moveTargets(page)).includes('g1'), await moveTargets(page));
    await clickSq(page, 'g1');
    check('bot replied to O-O', await waitHist(page, CASTLE.length + 2));
    await waitYourMove(page);
    const d = await readSave(page);
    const s1 = E.decode(d.history[CASTLE.length]);
    check('O-O: king g1, rook f1, e1 and h1 empty', s1.b[sq('g1')] === 'K' && s1.b[sq('f1')] === 'R' && s1.b[sq('e1')] === '.' && s1.b[sq('h1')] === '.' && s1.last.castle === 'K', s1.b);
    check('log shows 5.O-O', /5\.O-O/.test((await text(page, '#moves')).replace(/\s/g, '')), await text(page, '#moves'));
    await page.click('#btn-undo');
    check('Undo takes back the move pair', (await histLen(page)) === CASTLE.length, await histLen(page));
    await sameState(page, pos, 'Undo of O-O');
    await checkLabels(page, pos, 'Undo of O-O');
    await checkMeters(page, pos.pw, 'Undo of O-O');
    check('Undo of O-O: move log as before', (await text(page, '#moves')) === log0, await text(page, '#moves'));
    check('Undo of O-O: your move', (await text(page, '#st-msg')) === 'Your move', await text(page, '#st-msg'));
    await clickSq(page, 'e1'); await clickSq(page, 'g1');
    check('bot replied to the replayed O-O', await waitHist(page, CASTLE.length + 2));
    const s2 = E.decode((await readSave(page)).history[CASTLE.length]);
    check('replayed O-O: king g1, rook f1', s2.b[sq('g1')] === 'K' && s2.b[sq('f1')] === 'R' && s2.last.castle === 'K', s2.b);
    await waitYourMove(page);
    await ctx.close();
  });

  await step('Medium bot: Resign shows 0–1, the board is locked, Undo removes the result and play continues', async () => {
    const { ctx, page } = await newPage(browser, 'resign');
    const pos = CASTLE[CASTLE.length - 1];
    await seed(page, saveData('bot', CASTLE, { diff: 'medium' }));
    await page.click('#btn-resign'); await page.click('#dc-ok');
    check('status: You resigned — Medium bot wins', (await text(page, '#st-msg')) === 'You resigned — Medium bot wins', await text(page, '#st-msg'));
    check('status: Result 0–1', /Result 0–1/.test(await text(page, '#st-sub')), await text(page, '#st-sub'));
    check('Undo enabled after resignation', await page.isEnabled('#btn-undo'));
    await clickSq(page, 'd2');
    check('after resigning, clicking d2 selects nothing', !(await selected(page, 'd2')) && (await moveTargets(page)).length === 0);
    await clickSq(page, 'd3');
    check('after resigning, the pawn does not move', (await histLen(page)) === CASTLE.length + 1 && (await curState(page)).b[sq('d2')] === 'P');
    await page.click('#btn-undo');
    await sameState(page, pos, 'Undo of the resignation');
    await checkLabels(page, pos, 'Undo of the resignation');
    await checkMeters(page, pos.pw, 'Undo of the resignation');
    check('Undo of the resignation: Your move, no result, no Play again', (await text(page, '#st-msg')) === 'Your move' && !/0–1|resigned/.test(await text(page, '#moves')) && !(await page.isVisible('#btn-again')), await text(page, '#st-msg'));
    check('Resign enabled again', await page.isEnabled('#btn-resign'));
    await move(page, 'd2', 'd3');
    check('play continues: d3 and the bot replies', await waitHist(page, CASTLE.length + 2) && (await curState(page)).turn === 'w');
    await waitYourMove(page);
    await ctx.close();
  });

  await step('Medium bot mates in one: 0–1, the board is locked, Undo removes the result and the pair', async () => {
    const { ctx, page } = await newPage(browser, 'mate');
    await seed(page, saveData('bot', [MATE], { diff: 'medium' }));
    await move(page, 'a2', 'a3');
    check('bot replied', await waitHist(page, 3));
    await page.waitForFunction(() => /Checkmate/.test(document.getElementById('st-msg').textContent), null, { timeout: T });
    const s = await curState(page);
    check('bot played Rd1#', s.b[sq('d1')] === 'r' && E.status(s).reason === 'checkmate', s.b);
    check('status: Checkmate — Medium bot wins', (await text(page, '#st-msg')) === 'Checkmate — Medium bot wins', await text(page, '#st-msg'));
    check('status: Result 0–1', /Result 0–1/.test(await text(page, '#st-sub')), await text(page, '#st-sub'));
    check('log shows Rd1#', /Rd1#/.test(await text(page, '#moves')), await text(page, '#moves'));
    await clickSq(page, 'h2');
    check('after mate, clicking h2 selects nothing', !(await selected(page, 'h2')) && (await moveTargets(page)).length === 0);
    await clickSq(page, 'h3');
    check('after mate, the pawn does not move', (await histLen(page)) === 3 && (await curState(page)).b[sq('h2')] === 'P');
    await page.click('#btn-undo');
    check('Undo takes back the move pair', (await histLen(page)) === 1, await histLen(page));
    await sameState(page, MATE, 'Undo after mate');
    await checkLabels(page, MATE, 'Undo after mate');
    await checkMeters(page, MATE.pw, 'Undo after mate');
    check('Undo after mate: Your move, empty log, no Play again', (await text(page, '#st-msg')) === 'Your move' && (await page.$$eval('#moves li', (e) => e.length)) === 0 && !(await page.isVisible('#btn-again')), await text(page, '#st-msg'));
    check('no king glows after Undo', (await glowing(page)).length === 0, await glowing(page));
    await ctx.close();
  });

  check('no page errors', errors.length === 0, errors.slice(0, 5));
  await browser.close();
  console.log('\n' + passes + ' passed, ' + failures + ' failed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
