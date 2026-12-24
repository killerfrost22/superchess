// Release checks through the real page (index.html over file://), for what the playtest report left untested:
// 1. end states from seeded saved games in both modes and for both colours (stalemate wins, power stalemate and power
//    mate, the 50-move draw, insufficient material after a capture, Black resigning), and what the page allows after
//    each end (no board input, Resign off, Undo per mode, reload keeps the result);
// 2. every bot difficulty chosen through the mode dialog, as White, as Black and Random: legal replies within the
//    preset's time, check answered, thinking indicator cleared;
// 3. save/reload: mid-think, two players with "Flip board each turn", targeting and promotion pickers, after Revive and
//    Convert, and garbage in powerchess.v1.
// Run: node tests/release-page.js   (PW_BROWSER=chromium|firefox|webkit; exits non-zero on any failure)
'use strict';
const path = require('path');
const { pathToFileURL } = require('url');
const { launch, NAME, SEEN_INTRO } = require('./browser');
const E = require('../engine.js')();

const URL = pathToFileURL(path.resolve(__dirname, '../index.html')).href;
const KEY = 'powerchess.v1';
const STUB = () => { window.claude = { use: async () => null }; };
// SPEC §2 presets, as the page uses them
const PRESET = { easy: { depth: 1, timeMs: 300, noise: 150 }, medium: { depth: 2, timeMs: 700, noise: 25 }, hard: { depth: 5, timeMs: 1500, noise: 0 } };
const MIN_THINK = 350;   // SPEC §3: minimum "thinking" time
const SLACK = 3500;      // other agents share this machine: generous
const DIFFN = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };

let failures = 0, passes = 0;
function check(name, cond, detail) {
  if (cond) { passes++; console.log('  ok   ' + name); }
  else { failures++; console.log('  FAIL ' + name + (detail !== undefined ? '  -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
async function step(name, fn) {
  console.log('\n# ' + name);
  try { await fn(); } catch (e) { failures++; console.log('  FAIL (exception) ' + name + ': ' + (e && e.stack || e)); }
}

/* ---------- positions ---------- */
// rows from rank 8 down to rank 1
function boardFromRows(rows) { let out = ''; for (let r = 0; r < 8; r++) out += rows[7 - r]; return out; }
function mk(rows, extra) { return Object.assign(E.newGame(), { b: boardFromRows(rows), cs: '', ply: 20 }, extra); }
const swapCase = (c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase());
// the same position with the colours swapped and the board turned over (White's idea, played by Black)
const mirror = (rows) => rows.slice().reverse().map((r) => [...r].map(swapCase).join(''));
const sq = (n) => E.sq(n);
function act(s, from, to, t) {
  const a = E.legalActions(s).find((x) => x.from === sq(from) && (x.to === sq(to) || x.target === sq(to)) && (!t || x.t === t) && (!x.promo || x.promo === 'Q'));
  if (!a) throw new Error('no ' + (t || 'action') + ' ' + from + '-' + to);
  return a;
}
const play = (s, from, to, t) => E.apply(s, act(s, from, to, t));
function saveData(mode, states, settings) {
  return JSON.stringify({ v: 2, mode, settings: Object.assign({ diff: 'medium', sideChoice: 'w', human: 'w', flipEach: false, flipped: false }, settings || {}), history: states.map((s) => E.encode(s)), online: null });
}
const isLegalStep = (s1, enc) => E.legalActions(s1).some((a) => E.encode(E.apply(s1, a)) === enc);

// White's Qf5-f7 stalemates the h8 king (smoke.js); here Black plays it: ...Qf4-f2 stalemates the h1 king, so Black wins
const SM_ROWS = ['.......k', '........', '......K.', '.....Q..', '........', '........', '........', '........'];
const SMB = mk(mirror(SM_ROWS), { pw: { w: 3, b: 2 }, turn: 'b' });
// Cannon Rc1xc4 destroys Black's only piece besides the a8 king, which the c7 queen has boxed in: stalemate by a power
const CANNON_SM = mk(['k.......', '..Q.....', '........', '........', '..n.....', '........', '........', '..R....K'], { pw: { w: 5, b: 0 } });
// Leap Nc4-(d6|e5)-f7 smothers the h8 king: checkmate by a power. Its mirror lets Black do it to the h1 king.
const LEAP_ROWS = ['......rk', '......pp', '........', '........', '..N.....', '........', '........', 'K.......'];
const LEAP_MATE = mk(LEAP_ROWS, { pw: { w: 3, b: 3 } });
const LEAP_MATE_B = mk(mirror(LEAP_ROWS), { pw: { w: 3, b: 3 }, turn: 'b' });
// rooks only, 99 plies without a capture or pawn move: the next quiet move draws
const FIFTY_ROWS = ['....k...', 'r.......', '........', '........', '........', '........', '.......R', '....K...'];
const FIFTY_W = mk(FIFTY_ROWS, { pw: { w: 2, b: 2 }, half: 99 });
const FIFTY_B = mk(FIFTY_ROWS, { pw: { w: 2, b: 2 }, half: 99, turn: 'b' });
// Rg1-g8+ leaves the h8 king one legal action (h7 is the d3 bishop's): Kxg8, leaving K+B v K
const KB = mk(['.......k', '........', '........', '........', '........', '...B....', '........', 'K.....R.'], { pw: { w: 2, b: 0 } });
// ...Nd4xc2 takes White's last piece: K v K+N
const KN = mk(['....k...', '........', '........', '........', '...n....', '........', '..B.....', '....K...'], { pw: { w: 2, b: 2 }, turn: 'b' });
// powers positions from smoke.js
const RICH = mk(['r..qk..r', 'ppp..ppp', '...n....', '........', 'n.B.....', '....P...', '.PP..PPP', 'RN.QK.NR'], { pw: { w: 10, b: 10 }, cs: 'Kkq' });
const CONV = mk(['r...k..r', 'pp...ppp', '..n.....', '...p....', '..B.....', '........', 'PPPP.PPP', 'RN.QK.NR'], { pw: { w: 8, b: 4 } });
const REV = mk(['r...k..r', 'ppp..ppp', '...n....', '........', '........', '....P...', 'PPPP.PPP', 'R.BQK..R'], { pw: { w: 10, b: 10 }, caps: { w: '', b: 'NB' } });
const PROMO = mk(['.......k', 'p...P...', '........', '........', '........', '........', 'P.......', '....K...'], { pw: { w: 2, b: 2 } });
const CHARGE_PROMO = mk(['.......k', 'p.......', '....P...', '........', '........', '........', 'P.......', '....K...'], { pw: { w: 3, b: 2 } });
// openings where the human's next move checks the bot: 1.e4 d6 (Bb5+), and 1.d4 e5 2.e3 (...Bb4+)
const G0 = E.newGame();
const CHECK_W = play(play(G0, 'e2', 'e4'), 'd7', 'd6');
const CHECK_B = [G0, play(G0, 'd2', 'd4')]; CHECK_B.push(play(CHECK_B[1], 'e7', 'e5')); CHECK_B.push(play(CHECK_B[2], 'e2', 'e3'));

/* ---------- page helpers ---------- */
const errors = [];
async function newPage(browser, tag) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  await ctx.addInitScript(STUB);
  await ctx.addInitScript(SEEN_INTRO);
  // no network: answer the Google Fonts request with an empty sheet (the page must work on its fallback fonts)
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on('console', (m) => { if (m.type() === 'error') errors.push(tag + ' console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push(tag + ' pageerror: ' + e.message));
  await page.goto(URL);
  await page.waitForSelector('#sq-e2');
  return { ctx, page };
}
async function readSave(page) { return page.evaluate((k) => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }, KEY); }
async function histLen(page) { const d = await readSave(page); return d && Array.isArray(d.history) ? d.history.length : 0; }
async function curState(page) { const d = await readSave(page); return E.decode(d.history[d.history.length - 1]); }
async function seed(page, data) {
  await page.evaluate(([k, v]) => { sessionStorage.removeItem(k); localStorage.setItem(k, v); }, [KEY, data]);
  await reload(page);
}
async function reload(page) { await page.reload(); await page.waitForSelector('#sq-e2'); await page.waitForTimeout(200); }
async function clickSq(page, name) { await page.click('#sq-' + name); }
async function waitHist(page, n, timeout) {
  const t0 = Date.now();
  while (Date.now() - t0 < (timeout || 15000)) { if (await histLen(page) >= n) return true; await page.waitForTimeout(60); }
  return false;
}
async function waitMsg(page, re, timeout) {
  try { await page.waitForFunction((src) => new RegExp(src).test(document.getElementById('st-msg').textContent), re.source, { timeout: timeout || 15000 }); return true; } catch (e) { return false; }
}
async function text(page, sel) { return ((await page.textContent(sel)) || '').replace(/\s+/g, ' ').trim(); }
async function orient(page) { return page.getAttribute('#board', 'data-orient'); }
async function ptTargets(page) { return page.$$eval('#hit .sq.pt', (els) => els.map((e) => e.id.slice(3)).sort()); }
async function selectedSquares(page) { return page.$$eval('#hit .sq', (els) => els.filter((e) => /selected/.test(e.getAttribute('aria-label'))).map((e) => e.id.slice(3))); }
async function logRes(page) { return page.$$eval('#moves li.res', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()).join('|')); }
async function logText(page) { return text(page, '#moves'); }
async function meters(page) { return [await text(page, '#panel-bottom .pv'), await text(page, '#panel-top .pv')]; }
const PN = { P: 'pawn', N: 'knight', B: 'bishop', R: 'rook', Q: 'queen', K: 'king' };
// every square's label and piece sprite agree with the engine state
async function screenMismatch(page, s) {
  await page.waitForTimeout(400);
  return page.evaluate(([b, PN]) => {
    const names = (i) => 'abcdefgh'[i & 7] + ((i >> 3) + 1);
    const cells = [...document.querySelectorAll('#hit .sq')];
    const rects = cells.map((c) => [c.id.slice(3), c.getBoundingClientRect()]);
    const sprites = {}, bad = [];
    for (const pc of document.querySelectorAll('#pieces .pc')) {
      if (pc.classList.contains('gone')) continue;
      const r = pc.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const hit = rects.find(([, q]) => cx > q.left && cx < q.right && cy > q.top && cy < q.bottom);
      const href = pc.querySelector('.art use').getAttribute('href');
      if (!hit || sprites[hit[0]]) { bad.push('stray ' + href); continue; }
      sprites[hit[0]] = href;
    }
    for (let i = 0; i < 64; i++) {
      const n = names(i), p = b[i], lab = (document.getElementById('sq-' + n) || {}).getAttribute?.('aria-label') || '';
      if (p === '.') { if (!/^\w\d, empty/.test(lab) || sprites[n]) bad.push(n + ' ' + lab + ' ' + (sprites[n] || '')); continue; }
      const col = p === p.toUpperCase() ? 'white' : 'black';
      if (!lab.startsWith(n + ', ' + col + ' ' + PN[p.toUpperCase()]) || sprites[n] !== '#p-' + col[0] + p.toUpperCase()) bad.push(n + ' ' + lab + ' ' + sprites[n]);
    }
    return bad;
  }, [s.b, PN]);
}
// a square holding a piece the page would let you move, if the game were on
function ownSquare(s, side) { for (let i = 0; i < 64; i++) { const p = s.b[i]; if (p !== '.' && (p === p.toUpperCase() ? 'w' : 'b') === side) return E.name(i); } return null; }

/* After an end: the banner, the log's result row, no board input, Resign off, a reload keeping all that, and Undo per mode. */
async function checkEnded(page, label, o) {
  const s = await curState(page);
  const st = E.status(s);
  check(label + ': engine reason ' + o.reason + ', result ' + o.result, st.over && st.reason === o.reason && st.result === o.result, st);
  const look = async () => ({
    msg: await text(page, '#st-msg'), sub: await text(page, '#st-sub'), res: await logRes(page),
    over: /\bover\b/.test(await page.getAttribute('#status', 'class')), again: await page.isVisible('#btn-again'),
    resignOff: await page.isDisabled('#btn-resign'), locked: /\blocked\b/.test(await page.getAttribute('#board', 'class')),
    undoOn: await page.isEnabled('#btn-undo')
  });
  let v = await look();
  check(label + ': banner "' + o.msg + '"', v.msg === o.msg, v.msg);
  check(label + ': sub line "' + o.sub + '"', v.sub === o.sub, v.sub);
  check(label + ': log result row "' + o.res + '"', v.res === o.res, v.res);
  check(label + ': game-over styling, Play again shown, Resign disabled, board locked, Undo enabled', v.over && v.again && v.resignOff && v.locked && v.undoOn, v);
  const n = await histLen(page);
  const from = ownSquare(s, o.inputSide);
  await clickSq(page, from);
  const flashMsg = await text(page, '#st-msg');
  check(label + ': clicking ' + from + ' selects nothing and says the game is over', (await selectedSquares(page)).length === 0 &&
    (await page.$$eval('#hit .sq.mv, #hit .sq.cap', (e) => e.length)) === 0 && flashMsg === 'The game is over', { sel: await selectedSquares(page), flashMsg });
  if (o.extra) await o.extra();
  await page.waitForTimeout(o.mode === 'bot' ? 900 : 100); // a bot that wrongly moves on would do it now
  check(label + ': nothing added to the history (no bot move after the end)', (await histLen(page)) === n, await histLen(page));
  const histBefore = (await readSave(page)).history;
  const logBefore = await logText(page);
  await reload(page);
  v = await look();
  check(label + ': reload keeps the history, banner, result row and log', JSON.stringify((await readSave(page)).history) === JSON.stringify(histBefore) &&
    v.msg === o.msg && v.sub === o.sub && v.res === o.res && (await logText(page)) === logBefore, v);
  check(label + ': after reload Play again shown, Resign disabled, board locked', v.again && v.resignOff && v.locked, v);
  await clickSq(page, from);
  check(label + ': after reload the board still takes no input', (await selectedSquares(page)).length === 0 && (await text(page, '#st-msg')) === 'The game is over');
  await page.waitForTimeout(o.mode === 'bot' ? 900 : 100);
  check(label + ': after reload no move is added', (await histLen(page)) === n, await histLen(page));
  // Undo: vs the bot back to your previous turn, two players one action
  await page.click('#btn-undo');
  await page.waitForTimeout(250);
  const d = await readSave(page);
  check(label + ': Undo (' + o.mode + ') back to ' + o.undoLen + ' state(s)', d.history.length === o.undoLen && d.history[d.history.length - 1] === histBefore[o.undoLen - 1], d.history.length);
  v = await look();
  check(label + ': after Undo the game is on again ("' + o.undoMsg + '", Resign on, no Play again, no result row)', v.msg === o.undoMsg && !v.resignOff && !v.again && !v.over && v.res === '', v);
  const bad = await screenMismatch(page, E.decode(histBefore[o.undoLen - 1]));
  check(label + ': after Undo the board shows the earlier position', bad.length === 0, bad.slice(0, 5));
}

/* Choose bot / side through the mode dialog; returns the time from the start click to the bot's first reply (if it moves first). */
async function chooseBot(page, diff, side) {
  await page.click('#btn-mode');
  await page.click('#mo-bot');
  await page.click('#pane-bot label:has(input[name=diff][value=' + diff + '])');
  await page.click('#pane-bot label:has(input[name=side][value=' + side + '])');
  // start (confirming the replacement if a game is on), then time the page until the history holds n states
  return timed(page, ['#start-bot']);
}
// clicks, in the page, then the time until the saved history grows past its length before the clicks plus `grow`
// (resolved at once if it does not grow because the human moves next); also whether "Thinking…" showed meanwhile
async function timed(page, clicks, grow) {
  return page.evaluate(async ([clicks, grow, key]) => {
    const len = () => { try { return JSON.parse(localStorage.getItem(key)).history.length; } catch (e) { return 0; } };
    for (const c of clicks) document.querySelector(c).click();
    if (!document.getElementById('dlg-confirm').hidden) document.getElementById('dc-ok').click();
    const t0 = performance.now();
    const n0 = len();
    const want = grow === undefined ? null : n0 + grow;
    let saw = false;
    const thinkingShown = () => [...document.querySelectorAll('.panel .thinking')].some((e) => !e.hidden);
    while (performance.now() - t0 < 20000) {
      saw = saw || thinkingShown();
      if (want === null) {
        // a fresh game: the bot moves first only when it plays White
        const d = JSON.parse(localStorage.getItem(key));
        if (d.settings.human === 'w' && d.history.length === 1) return { ms: 0, saw, botFirst: false, human: 'w' };
        if (d.history.length >= 2) return { ms: performance.now() - t0, saw, botFirst: true, human: d.settings.human };
      } else if (len() >= want) return { ms: performance.now() - t0, saw, n: len() };
      await new Promise((r) => setTimeout(r, 10));
    }
    return { ms: Infinity, saw, n: len() };
  }, [clicks, grow, KEY]);
}
// the human's move is saved synchronously by the clicks, so the bot's reply is the one state after it
async function humanMoveTimed(page, from, to) { return timed(page, ['#sq-' + from, '#sq-' + to], 1); }
async function checkReply(page, label, diff, r, s1) {
  const lim = Math.max(PRESET[diff].timeMs, MIN_THINK) + SLACK;
  check(label + ': reply after ' + Math.round(r.ms) + ' ms (>= ' + MIN_THINK + ' ms minimum, <= ' + lim + ' ms)', r.ms >= MIN_THINK - 15 && r.ms <= lim, r);
  check(label + ': "Thinking…" shown while the bot chose', r.saw, r);
  const d = await readSave(page);
  const enc = d.history[d.history.length - 1];
  check(label + ': reply is a legal action', isLegalStep(s1, enc));
  const s2 = E.decode(enc);
  await waitMsg(page, /^(Check — y|Y)our move$|— /);
  check(label + ': thinking indicator cleared, your move', (await page.$$eval('.panel .thinking', (e) => e.every((x) => x.hidden))) && /^(Check — y|Y)our move$|— /.test(await text(page, '#st-msg')), await text(page, '#st-msg'));
  return s2;
}

/* ================= main ================= */
(async () => {
  const browser = await launch();
  console.log('browser: ' + NAME);

  /* ---------- 1. end states ---------- */
  await step('Stalemate delivered by Black wins: two players, then vs the bot as Black; Play again', async () => {
    const { ctx, page } = await newPage(browser, 'stalemate-b');
    await seed(page, saveData('local', [SMB]));
    await clickSq(page, 'f4'); await clickSq(page, 'f2');
    await checkEnded(page, 'two players ...Qf2 stalemate', {
      reason: 'stalemate', result: '0-1', msg: 'Stalemate — Black wins', sub: 'Black played Qf2 · White has no legal action left · Result 0–1',
      res: '0–1 · Stalemate — Black wins', mode: 'local', inputSide: 'w', undoLen: 1, undoMsg: 'Black to move'
    });
    await clickSq(page, 'f4'); await clickSq(page, 'f2');
    await page.click('#btn-again');
    await page.waitForTimeout(250);
    let d = await readSave(page);
    check('two players: Play again starts a fresh game, White to move, log empty', d.history.length === 1 && d.history[0] === E.encode(E.newGame()) &&
      (await text(page, '#st-msg')) === 'White to move' && (await logText(page)) === '' && d.mode === 'local', { n: d.history.length, msg: await text(page, '#st-msg') });
    check('two players: Play again re-enables Resign and the board', await page.isEnabled('#btn-resign') && !/\blocked\b/.test(await page.getAttribute('#board', 'class')));

    await seed(page, saveData('bot', [SMB], { human: 'b', sideChoice: 'b' }));
    check('vs bot as Black: board oriented for Black, your move', (await orient(page)) === 'b' && (await text(page, '#st-msg')) === 'Your move', await text(page, '#st-msg'));
    await clickSq(page, 'f4'); await clickSq(page, 'f2');
    await checkEnded(page, 'vs bot as Black ...Qf2 stalemate', {
      reason: 'stalemate', result: '0-1', msg: 'Stalemate — you win', sub: 'White has no legal action left, so Black wins · Result 0–1',
      res: '0–1 · Stalemate — you win', mode: 'bot', inputSide: 'b', undoLen: 1, undoMsg: 'Your move'
    });
    await clickSq(page, 'f4'); await clickSq(page, 'f2');
    await page.click('#btn-again');
    check('vs bot as Black: after Play again the bot (White) opens', await waitHist(page, 2));
    await waitMsg(page, /^Your move$/);
    d = await readSave(page);
    check('vs bot as Black: the new game starts from the opening position, bot move legal, you are still Black',
      d.history[0] === E.encode(E.newGame()) && isLegalStep(E.newGame(), d.history[1]) && d.settings.human === 'b' && (await orient(page)) === 'b' && !(await page.isVisible('#btn-again')));
    await ctx.close();
  });

  await step('Stalemate by a power: Cannon Rc1xc4 vs the bot', async () => {
    const { ctx, page } = await newPage(browser, 'cannon-sm');
    await seed(page, saveData('bot', [CANNON_SM], { diff: 'easy' }));
    await clickSq(page, 'c1');
    await page.click('#btn-use');
    check('Cannon target c4 only', JSON.stringify(await ptTargets(page)) === '["c4"]', await ptTargets(page));
    await clickSq(page, 'c4');
    const s = await curState(page);
    check('Cannon fired: rook stays on c1, knight gone, cost 4 +1 capture', s.b[sq('c1')] === 'R' && s.b[sq('c4')] === '.' && s.last.t === 'cannon' && s.pw.w === 2, s.pw);
    check('log shows "Cannon Rc1×c4"', /Cannon Rc1×c4/.test(await logText(page)), await logText(page));
    await checkEnded(page, 'Cannon stalemate vs Easy bot', {
      reason: 'stalemate', result: '1-0', msg: 'Stalemate — you win', sub: 'Black has no legal action left, so White wins · Result 1–0',
      res: '1–0 · Stalemate — you win', mode: 'bot', inputSide: 'w', undoLen: 1, undoMsg: 'Your move'
    });
    check('Undo gives the Cannon\'s power back', JSON.stringify(await meters(page)) === '["5","0"]', await meters(page));
    await ctx.close();
  });

  await step('Checkmate by a power: Leap smothered mate, White in two players, Black vs the bot', async () => {
    const { ctx, page } = await newPage(browser, 'leap-mate');
    await seed(page, saveData('local', [LEAP_MATE]));
    await clickSq(page, 'c4'); await page.click('#btn-use');
    check('Leap targets include f7', (await ptTargets(page)).includes('f7'), await ptTargets(page));
    await clickSq(page, 'f7');
    let d = await readSave(page);
    let s = E.decode(d.history[1]);
    const say = E.notation(LEAP_MATE, s.last);
    check('White Leap to f7 spent 2 power (no capture)', s.last.t === 'leap' && s.b[sq('f7')] === 'N' && s.pw.w === 1, s.pw);
    check('log shows "' + say + '" with the mate sign', /^Leap Nc4–(d6|e5)–f7#$/.test(say) && (await logText(page)).includes(say), await logText(page));
    await checkEnded(page, 'two players Leap mate', {
      reason: 'checkmate', result: '1-0', msg: 'Checkmate — White wins', sub: 'White played ' + say + ' · Result 1–0',
      res: '1–0 · Checkmate — White wins', mode: 'local', inputSide: 'b', undoLen: 1, undoMsg: 'White to move'
    });

    await seed(page, saveData('bot', [LEAP_MATE_B], { human: 'b', sideChoice: 'b', diff: 'hard' }));
    await clickSq(page, 'c5'); await page.click('#btn-use'); await clickSq(page, 'f2');
    d = await readSave(page);
    s = E.decode(d.history[1]);
    check('Black Leap to f2 is mate', s.last.t === 'leap' && s.b[sq('f2')] === 'n' && /#$/.test(E.notation(LEAP_MATE_B, s.last)));
    await checkEnded(page, 'vs Hard bot as Black, Leap mate', {
      reason: 'checkmate', result: '0-1', msg: 'Checkmate — you win', sub: 'Result 0–1',
      res: '0–1 · Checkmate — you win', mode: 'bot', inputSide: 'b', undoLen: 1, undoMsg: 'Your move'
    });
    await ctx.close();
  });

  await step('Fifty-move draw: a quiet move at half = 99, vs the bot (White) and two players (Black)', async () => {
    const { ctx, page } = await newPage(browser, 'fifty');
    await seed(page, saveData('bot', [FIFTY_W]));
    check('at 99 plies the game is still on', (await text(page, '#st-msg')) === 'Your move', await text(page, '#st-msg'));
    await clickSq(page, 'h2'); await clickSq(page, 'h3');
    await checkEnded(page, 'vs bot Rh3 at half 99', {
      reason: 'fifty', result: '1/2-1/2', msg: 'Draw by the 50-move rule', sub: 'Result ½–½',
      res: '½–½ · Draw by the 50-move rule', mode: 'bot', inputSide: 'w', undoLen: 1, undoMsg: 'Your move'
    });
    await seed(page, saveData('local', [FIFTY_B]));
    await clickSq(page, 'a7'); await clickSq(page, 'a6');
    await checkEnded(page, 'two players ...Ra6 at half 99', {
      reason: 'fifty', result: '1/2-1/2', msg: 'Draw by the 50-move rule', sub: 'Black played Ra6 · Result ½–½',
      res: '½–½ · Draw by the 50-move rule', mode: 'local', inputSide: 'w', undoLen: 1, undoMsg: 'Black to move'
    });
    await ctx.close();
  });

  await step('Insufficient material after a capture: the bot\'s forced Kxg8 (K+B v K), then ...Nxc2 (K v K+N)', async () => {
    const { ctx, page } = await newPage(browser, 'material');
    await seed(page, saveData('bot', [KB], { diff: 'medium' }));
    await clickSq(page, 'g1'); await clickSq(page, 'g8');
    check('the bot answers Rg8+ with its only action', await waitHist(page, 3));
    const d = await readSave(page);
    const s2 = E.decode(d.history[2]);
    check('bot took the rook: Kxg8, White has king and bishop only', s2.b[sq('g8')] === 'k' && s2.b.replace(/\./g, '').split('').sort().join('') === 'BKk', s2.b);
    check('log shows Rg8+ and Kxg8', /Rg8\+/.test(await logText(page)) && /Kxg8/.test(await logText(page)), await logText(page));
    await checkEnded(page, 'K+B v K after the bot\'s capture', {
      reason: 'material', result: '1/2-1/2', msg: 'Draw — not enough material to mate', sub: 'Medium bot played Kxg8 · Result ½–½',
      res: '½–½ · Draw — not enough material to mate', mode: 'bot', inputSide: 'w', undoLen: 1, undoMsg: 'Your move'
    });
    await seed(page, saveData('local', [KN]));
    await clickSq(page, 'd4'); await clickSq(page, 'c2');
    await checkEnded(page, 'K v K+N after ...Nxc2', {
      reason: 'material', result: '1/2-1/2', msg: 'Draw — not enough material to mate', sub: 'Black played Nxc2+ · Result ½–½',
      res: '½–½ · Draw — not enough material to mate', mode: 'local', inputSide: 'w', undoLen: 1, undoMsg: 'Black to move'
    });
    await ctx.close();
  });

  await step('Black resigns in two-player mode', async () => {
    const { ctx, page } = await newPage(browser, 'resign-b');
    const e4 = play(G0, 'e2', 'e4');
    await seed(page, saveData('local', [G0, e4]));
    await page.click('#btn-resign');
    check('confirm asks "Resign for Black?"', (await text(page, '#dc-title')) === 'Resign for Black?' && /Black resigns and White wins/.test(await text(page, '#dc-text')), await text(page, '#dc-title'));
    await page.click('#dc-ok');
    const s = await curState(page);
    check('engine state: Black resigned, 1-0', s.end && s.end.reason === 'resign' && s.end.result === '1-0', s.end);
    await checkEnded(page, 'Black resigned', {
      reason: 'resign', result: '1-0', msg: 'Black resigned — White wins', sub: 'Result 1–0',
      res: '1–0 · Black resigned — White wins', mode: 'local', inputSide: 'b', undoLen: 2, undoMsg: 'Black to move'
    });
    await ctx.close();
  });

  /* ---------- 2. bot difficulties ---------- */
  await step('Every difficulty through the mode dialog, as White and as Black: legal, timely replies', async () => {
    const { ctx, page } = await newPage(browser, 'diffs');
    for (const diff of ['easy', 'medium', 'hard']) {
      const L = DIFFN[diff] + ' bot';
      let r = await chooseBot(page, diff, 'w');
      check(L + ' as White: mode label, You/White at the bottom, fresh game, your move',
        (await text(page, '#mode-label')) === L && (await text(page, '#panel-top .pn')) === L && (await text(page, '#panel-bottom .ps')) === 'White' &&
        (await orient(page)) === 'w' && !r.botFirst && (await histLen(page)) === 1 && (await text(page, '#st-msg')) === 'Your move', r);
      r = await humanMoveTimed(page, 'e2', 'e4');
      const d = await readSave(page);
      check(L + ' as White: saved settings', d.mode === 'bot' && d.settings.diff === diff && d.settings.human === 'w', d.settings);
      await checkReply(page, L + ' as White after e4', diff, r, play(G0, 'e2', 'e4'));

      r = await chooseBot(page, diff, 'b');
      check(L + ' as Black: board turned, the bot (White) opens', (await orient(page)) === 'b' && (await text(page, '#panel-bottom .ps')) === 'Black' && r.botFirst, r);
      await checkReply(page, L + ' as Black, opening move', diff, r, G0);
      let s1 = await curState(page);
      const blackMove = E.legalActions(s1).find((a) => a.t === 'move' && E.name(a.from) === 'e7' && E.name(a.to) === 'e5') ? ['e7', 'e5'] : ['d7', 'd5'];
      r = await humanMoveTimed(page, blackMove[0], blackMove[1]);
      s1 = play(s1, blackMove[0], blackMove[1]);
      await checkReply(page, L + ' as Black after ...' + blackMove[1], diff, r, s1);
    }
    await ctx.close();
  });

  await step('Random side through the dialog comes out White or Black, and the page follows it', async () => {
    const { ctx, page } = await newPage(browser, 'random');
    // the page draws the side with Math.random: pin the draw so both outcomes are seen, deterministically
    const draws = [0.9, 0.1, 0.6];
    for (let i = 0; i < draws.length; i++) {
      await page.evaluate((v) => { window.__rnd = Math.random; Math.random = () => v; }, draws[i]);
      const r = await chooseBot(page, 'medium', 'r');
      await page.evaluate(() => { Math.random = window.__rnd; });
      const d = await readSave(page);
      const want = draws[i] < 0.5 ? 'w' : 'b';
      check('Random #' + (i + 1) + ' (draw ' + draws[i] + '): you play ' + want + ', sideChoice kept as r', d.settings.human === want && d.settings.sideChoice === 'r', d.settings);
      check('Random #' + (i + 1) + ': orientation and bottom panel follow the side; the bot opens only when it is White',
        (await orient(page)) === d.settings.human && (await text(page, '#panel-bottom .ps')) === (d.settings.human === 'w' ? 'White' : 'Black') && r.botFirst === (d.settings.human === 'b'), r);
      if (r.botFirst) await checkReply(page, 'Random #' + (i + 1) + ' bot opening', 'medium', r, G0);
      // play one move so the next start asks to replace a game in progress (also exercises the confirm path)
      if (r.botFirst) { const s = await curState(page); const m = E.legalActions(s).find((a) => a.t === 'move'); await clickSq(page, E.name(m.from)); await clickSq(page, E.name(m.to)); }
      else { await clickSq(page, 'e2'); await clickSq(page, 'e4'); }
      await waitHist(page, 3); await waitMsg(page, /^(Check — y|Y)our move$/);
    }
    await ctx.close();
  });

  await step('Each difficulty answers a check legally (Bb5+ as White, ...Bb4+ as Black vs Hard)', async () => {
    const { ctx, page } = await newPage(browser, 'checks');
    for (const diff of ['easy', 'medium', 'hard']) {
      await seed(page, saveData('bot', [G0, play(G0, 'e2', 'e4'), CHECK_W], { diff }));
      const r = await humanMoveTimed(page, 'f1', 'b5');
      const s1 = play(CHECK_W, 'f1', 'b5');
      const s2 = await checkReply(page, DIFFN[diff] + ' vs Bb5+', diff, r, s1);
      check(DIFFN[diff] + ': Black is out of check after its reply', E.inCheck(s1) && !E.inCheck(s2, 'b'));
    }
    await seed(page, saveData('bot', CHECK_B, { diff: 'hard', human: 'b', sideChoice: 'b' }));
    const r = await humanMoveTimed(page, 'f8', 'b4');
    const s1 = play(CHECK_B[3], 'f8', 'b4');
    const s2 = await checkReply(page, 'Hard (White) vs ...Bb4+', 'hard', r, s1);
    check('Hard: White is out of check after its reply', E.inCheck(s1) && !E.inCheck(s2, 'w'));
    await ctx.close();
  });

  /* ---------- 3. save / reload ---------- */
  await step('Reload while the bot is thinking: it moves exactly once, history consistent', async () => {
    const { ctx, page } = await newPage(browser, 'mid-think');
    await seed(page, saveData('bot', [G0], { diff: 'hard' }));
    await clickSq(page, 'e2'); await clickSq(page, 'e4');
    await page.waitForSelector('#panel-top .thinking:not([hidden])', { timeout: 5000 });
    const before = (await readSave(page)).history;
    check('reloading mid-think with the bot to move (2 states saved)', before.length === 2, before.length);
    await reload(page);
    check('after reload the bot answers', await waitHist(page, 3));
    await waitMsg(page, /^(Check — y|Y)our move$/);
    await page.waitForTimeout(2500 + PRESET.hard.timeMs); // a second, stale search would land by now
    const d = await readSave(page);
    check('exactly one bot move (3 states), the first two unchanged', d.history.length === 3 && d.history[0] === before[0] && d.history[1] === before[1], d.history.length);
    const s1 = E.decode(d.history[1]);
    check('the bot move is legal from the saved position', isLegalStep(s1, d.history[2]));
    const s2 = E.decode(d.history[2]);
    const rows = await page.$$eval('#moves li', (els) => els.map((e) => e.textContent.replace(/\s+/g, '')));
    check('log: one row "1.e4 ' + E.notation(s1, s2.last) + '"', rows.length === 1 && rows[0] === '1.e4' + E.notation(s1, s2.last).replace(/\s+/g, ''), rows);
    const bad = await screenMismatch(page, s2);
    check('screen matches the saved position', bad.length === 0, bad.slice(0, 5));
    check('thinking indicator gone, Undo takes back the pair', (await page.$$eval('.panel .thinking', (e) => e.every((x) => x.hidden))) &&
      await page.isEnabled('#btn-undo'));
    await page.click('#btn-undo');
    check('Undo back to the start', (await histLen(page)) === 1);
    await ctx.close();
  });

  await step('Two players with "Flip board each turn": reload keeps orientation, turn and the option', async () => {
    const { ctx, page } = await newPage(browser, 'flip-each');
    await page.click('#btn-mode'); await page.click('#mo-local'); await page.check('#opt-flip');
    await timed(page, ['#start-local'], 0);
    check('two players started, White at the bottom', (await text(page, '#mode-label')) === 'Two players' && (await orient(page)) === 'w');
    await clickSq(page, 'e2'); await clickSq(page, 'e4');
    await page.waitForSelector('#board[data-orient=b]');
    await reload(page);
    let d = await readSave(page);
    check('reload after e4: board turned for Black, "Black to move", flipEach saved', (await orient(page)) === 'b' && (await text(page, '#st-msg')) === 'Black to move' &&
      (await text(page, '#panel-bottom .pn')) === 'Black' && d.settings.flipEach === true && d.history.length === 2,
    { o: await orient(page), msg: await text(page, '#st-msg'), pn: await text(page, '#panel-bottom .pn'), flipEach: d.settings.flipEach, n: d.history.length });
    await clickSq(page, 'e7'); await clickSq(page, 'e5');
    await page.waitForSelector('#board[data-orient=w]');
    await reload(page);
    check('reload after ...e5: board back for White, "White to move"', (await orient(page)) === 'w' && (await text(page, '#st-msg')) === 'White to move' && (await histLen(page)) === 3);
    await page.click('#btn-mode');
    check('the mode dialog still shows "Flip board each turn" checked', await page.isChecked('#opt-flip'));
    await page.keyboard.press('Escape');
    await clickSq(page, 'g1'); await clickSq(page, 'f3');
    await page.waitForSelector('#board[data-orient=b]');
    check('flipping still works after the reloads', (await orient(page)) === 'b');
    await ctx.close();
  });

  await step('Reload during power targeting and with promotion pickers open: nothing spent, nothing stuck', async () => {
    const { ctx, page } = await newPage(browser, 'pickers');
    await seed(page, saveData('local', [RICH]));
    await clickSq(page, 'a1'); await page.click('#btn-use');
    check('targeting Cannon (a4)', JSON.stringify(await ptTargets(page)) === '["a4"]');
    await reload(page);
    check('after reload: no targeting, nothing selected, Cancel hidden', (await ptTargets(page)).length === 0 && (await selectedSquares(page)).length === 0 && !(await page.isVisible('#btn-cancel')));
    check('after reload: no power spent, same position, White to move', JSON.stringify(await meters(page)) === '["10","10"]' && (await histLen(page)) === 1 &&
      (await text(page, '#st-msg')) === 'White to move', await meters(page));
    await clickSq(page, 'a1'); await page.click('#btn-use'); await clickSq(page, 'a4');
    let s = await curState(page);
    check('the Cannon still fires after the reload', s.last && s.last.t === 'cannon' && s.b[sq('a4')] === '.' && s.pw.w === 7, s.pw);

    await seed(page, saveData('local', [PROMO]));
    await clickSq(page, 'e7'); await clickSq(page, 'e8');
    check('promotion picker open', await page.isVisible('#promo'));
    await reload(page);
    check('after reload: picker gone, pawn still on e7, nothing played', !(await page.isVisible('#promo')) && (await histLen(page)) === 1 &&
      /^e7, white pawn/.test(await page.getAttribute('#sq-e7', 'aria-label')) && (await text(page, '#st-msg')) === 'White to move');
    await clickSq(page, 'e7'); await clickSq(page, 'e8'); await page.click('#promo-Q');
    s = await curState(page);
    check('promotion works after the reload (e8=Q)', s.b[sq('e8')] === 'Q' && /e8=Q/.test(await logText(page)));

    await seed(page, saveData('local', [CHARGE_PROMO]));
    await clickSq(page, 'e6'); await page.click('#btn-use'); await clickSq(page, 'e8');
    check('Charge promotion picker open', await page.isVisible('#promo'));
    await reload(page);
    check('after reload: no picker, no targeting, Charge power not spent', !(await page.isVisible('#promo')) && (await ptTargets(page)).length === 0 &&
      JSON.stringify(await meters(page)) === '["3","2"]' && (await histLen(page)) === 1, await meters(page));
    await clickSq(page, 'e6'); await page.click('#btn-use'); await clickSq(page, 'e8'); await page.click('#promo-N');
    s = await curState(page);
    check('Charge promotion works after the reload (e8=N, cost 1)', s.last.t === 'charge' && s.b[sq('e8')] === 'N' && s.pw.w === 2, s.pw);

    // the same in bot mode: a picker open when reloading must not hand the turn to the bot
    await seed(page, saveData('bot', [PROMO], { diff: 'easy' }));
    await clickSq(page, 'e7'); await clickSq(page, 'e8');
    await reload(page);
    await page.waitForTimeout(900);
    check('vs bot: reload with the picker open leaves it your move, no bot move', (await histLen(page)) === 1 && (await text(page, '#st-msg')) === 'Your move' && !(await page.isVisible('#promo')));
    await ctx.close();
  });

  await step('Reload after a Revive and after a Convert: the page equals the engine decode of the save', async () => {
    const { ctx, page } = await newPage(browser, 'revive-convert');
    const same = async (label) => {
      const d = await readSave(page);
      const s = E.decode(d.history[d.history.length - 1]);
      const bad = await screenMismatch(page, s);
      check(label + ': board matches the decoded save', bad.length === 0, bad.slice(0, 5));
      const m = await meters(page);
      const want = (await orient(page)) === 'w' ? [String(s.pw.w), String(s.pw.b)] : [String(s.pw.b), String(s.pw.w)];
      check(label + ': meters match the decoded save ' + JSON.stringify(s.pw), JSON.stringify(m) === JSON.stringify(want), m);
      const caps = await page.$$eval('#panel-bottom .caps svg, #panel-top .caps svg', (e) => e.length);
      return { s, caps, log: await logText(page), msg: await text(page, '#st-msg'), sub: await text(page, '#st-sub'), hist: d.history };
    };
    await seed(page, saveData('local', [REV]));
    await clickSq(page, 'e1'); await page.click('#btn-use'); await clickSq(page, 'f1');
    const a = await same('after Revive');
    check('Revive played: a piece on f1, whole meter spent', a.s.last.t === 'revive' && 'NB'.includes(a.s.b[sq('f1')]) && a.s.pw.w === 0, a.s.pw);
    await reload(page);
    const b = await same('Revive, reloaded');
    check('Revive, reloaded: same history, log, captures and status', JSON.stringify(b.hist) === JSON.stringify(a.hist) && b.log === a.log && b.caps === a.caps &&
      b.msg === a.msg && b.sub === a.sub && /Revive Ke1→[NB]f1/.test(b.log), { a: [a.log, a.caps, a.msg], b: [b.log, b.caps, b.msg] });
    await page.click('#btn-undo');
    check('Undo after the reload takes the Revive back (meter 10, f1 empty)', (await histLen(page)) === 1 && JSON.stringify(await meters(page)) === '["10","10"]' &&
      /^f1, empty/.test(await page.getAttribute('#sq-f1', 'aria-label')));

    await seed(page, saveData('bot', [CONV], { diff: 'easy' }));
    await clickSq(page, 'c4'); await page.click('#btn-use'); await clickSq(page, 'd5');
    check('Convert vs Easy bot: bot replied', await waitHist(page, 3));
    await waitMsg(page, /^(Check — y|Y)our move$/);
    const c = await same('after Convert and the bot reply');
    check('Convert in the history: d5 turned White, bishop stayed', E.decode(c.hist[1]).last.t === 'convert' && E.decode(c.hist[1]).b[sq('d5')] === 'P' && E.decode(c.hist[1]).b[sq('c4')] === 'B');
    await reload(page);
    await page.waitForTimeout(700);
    const e = await same('Convert, reloaded');
    check('Convert, reloaded: same history (no extra bot move), log, captures and status', JSON.stringify(e.hist) === JSON.stringify(c.hist) && e.log === c.log && e.caps === c.caps &&
      e.msg === c.msg && e.sub === c.sub && /Convert Bc4→d5/.test(e.log), { c: [c.log, c.msg, c.sub], e: [e.log, e.msg, e.sub] });
    await page.click('#btn-undo');
    check('Undo after the reload goes back before the Convert (2 plies)', (await histLen(page)) === 1 && /^d5, black pawn/.test(await page.getAttribute('#sq-d5', 'aria-label')) &&
      JSON.stringify(await meters(page)) === '["8","4"]', await meters(page));
    await ctx.close();
  });

  await step('Garbage in powerchess.v1: a fresh game, no console errors, play goes on', async () => {
    const { ctx, page } = await newPage(browser, 'garbage');
    const noKings = Object.assign(E.newGame(), { b: E.newGame().b.replace('K', 'Q') });
    const cases = [
      ['not JSON', 'not json {', 'bot'],
      ['empty string', '', 'bot'],
      ['null', 'null', 'bot'],
      ['a number', '42', 'bot'],
      ['an array', '[1,2,3]', 'bot'],
      ['history of junk strings', JSON.stringify({ v: 2, mode: 'bot', history: ['garbage', '{"b":1}'] }), 'bot'],
      ['history not an array, bad settings', JSON.stringify({ v: 2, mode: 'bot', settings: { diff: 'insane', human: 'x', sideChoice: 7 }, history: 'abc' }), 'bot'],
      ['two-player save with numbers for states', JSON.stringify({ v: 2, mode: 'local', history: [123, null] }), 'local'],
      ['a state without a white king', JSON.stringify({ v: 2, mode: 'bot', history: [E.encode(noKings)] }), 'bot'],
      ['a 5000-character state', JSON.stringify({ v: 2, mode: 'bot', history: ['x'.repeat(5000)] }), 'bot'],
      ['online save with a bad code', JSON.stringify({ v: 2, mode: 'online', history: [E.encode(G0)], online: { code: '<b>', role: 'host' } }), 'bot']
    ];
    for (const [label, data, mode] of cases) {
      const e0 = errors.length;
      await seed(page, data);
      const want = mode === 'local' ? ['Two players', 'White to move'] : ['Medium bot', 'Your move'];
      check(label + ': fresh game (' + want.join(', ') + '), log empty', (await text(page, '#mode-label')) === want[0] && (await text(page, '#st-msg')) === want[1] &&
        (await page.$$eval('#moves li', (x) => x.length)) === 0, [await text(page, '#mode-label'), await text(page, '#st-msg')]);
      const bad = await screenMismatch(page, G0);
      check(label + ': the opening position on screen', bad.length === 0, bad.slice(0, 4));
      await clickSq(page, 'e2'); await clickSq(page, 'e4');
      const d = await readSave(page);
      check(label + ': a move then saves a clean game', d && d.mode === mode && d.history[0] === E.encode(G0) && E.decode(d.history[1]).b[sq('e4')] === 'P', d && d.history && d.history.length);
      if (mode === 'bot') { await waitHist(page, 3); await waitMsg(page, /^(Check — y|Y)our move$/); }
      check(label + ': no console or page errors', errors.length === e0, errors.slice(e0));
    }
    await ctx.close();
  });

  await browser.close();
  console.log('\nconsole/page errors: ' + errors.length);
  for (const e of errors) console.log('  ' + e);
  if (errors.length) failures++;
  console.log('\n' + passes + ' passed, ' + failures + ' failed');
  process.exit(failures ? 1 : 0);
})();
