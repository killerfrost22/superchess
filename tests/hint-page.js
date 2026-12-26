// Hint and Solve through the real page (SPEC §3): what each one says and the reasons Solve gives, Solve's arrow, that choosing
// the arrow's end plays exactly the hinted action (the power, not a normal capture of the same square; the hinted promotion
// piece), a Revive that keeps its piece hidden, what ends a hint, a finished game's "with hints", where the status line sits
// on phones, and where the page never offers one.
// Run: node tests/hint-page.js   (exits non-zero on any failure)
'use strict';
const { launch, NAME, SEEN_INTRO } = require('./browser');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const E = require('../engine.js')();
const { MOCK_CLAUDE } = require('./mock-claude.js');

const URL = pathToFileURL(path.resolve(__dirname, '../index.html')).href;
const SHOTS = path.resolve(__dirname, '../shots', NAME === 'chromium' ? '' : NAME); // other browsers keep their own shots
fs.mkdirSync(SHOTS, { recursive: true });
const KEY = 'powerchess.v1';
const STUB = () => { window.claude = { use: async () => null }; };

let failures = 0, passes = 0;
function check(name, cond, detail) {
  if (cond) { passes++; console.log('  ok   ' + name); }
  else { failures++; console.log('  FAIL ' + name + (detail !== undefined ? '  -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
async function step(name, fn) {
  console.log('\n# ' + name);
  try { await fn(); } catch (e) { failures++; console.log('  FAIL (exception) ' + name + ': ' + (e && e.stack || e)); }
}

/* ---------- page helpers ---------- */
const errors = [];
function saveData(mode, states) {
  return JSON.stringify({ v: 2, mode, settings: { diff: 'medium', sideChoice: 'w', human: 'w', flipEach: false, flipped: false }, history: states.map((s) => E.encode(s)), online: null });
}
// o: { mode, states, viewport, theme, mock, query }
async function open(browser, o) {
  const ctx = await browser.newContext({ viewport: o.viewport || { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(o.mock ? { content: MOCK_CLAUDE } : STUB);
  await ctx.addInitScript(SEEN_INTRO);
  if (o.theme) await ctx.addInitScript((t) => {
    const set = () => { if (document.documentElement) { document.documentElement.setAttribute('data-theme', t); return true; } return false; };
    if (!set()) { const mo = new MutationObserver(() => { if (set()) mo.disconnect(); }); mo.observe(document, { childList: true }); }
  }, o.theme);
  const page = await ctx.newPage();
  const tag = o.tag || 'page';
  page.on('console', (m) => { if (m.type() === 'error') errors.push(tag + ' console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push(tag + ' pageerror: ' + e.message));
  await page.goto(URL + (o.query || ''));
  await page.waitForSelector('#sq-e2');
  if (o.states) {
    await page.evaluate(([k, v]) => { sessionStorage.removeItem(k); localStorage.setItem(k, v); }, [KEY, saveData(o.mode || 'bot', o.states)]);
    await page.reload();
    await page.waitForSelector('#sq-e2');
  }
  return { ctx, page };
}
const pos = (fen, pw, caps) => Object.assign(E.fromFEN(fen, pw || { w: 0, b: 0 }), caps ? { caps } : {});
const status = (page) => page.evaluate(() => document.getElementById('st-msg').textContent + ' | ' + document.getElementById('st-sub').textContent);
// until the status reads `want` ('message | second line'; a RegExp matches the whole line)
async function waitStatus(page, want, ms) {
  const w = want instanceof RegExp ? { re: want.source } : { s: want };
  try {
    await page.waitForFunction((x) => {
      const s = document.getElementById('st-msg').textContent + ' | ' + document.getElementById('st-sub').textContent;
      return x.re ? new RegExp(x.re).test(s) : s === x.s;
    }, w, { timeout: ms || 8000, polling: 50 });
    return true;
  } catch (e) { return false; }
}
const label = (page, sq) => page.getAttribute('#sq-' + sq, 'aria-label');
const focused = (page) => page.evaluate(() => document.activeElement && document.activeElement.id);
const hintBtn = (page) => page.evaluate(() => { const b = document.getElementById('btn-hint'); return b.hidden ? '' : b.textContent; });
const selected = (page) => page.$$eval('#hit .sq', (els) => els.filter((e) => /selected/.test(e.getAttribute('aria-label'))).map((e) => e.id.slice(3)));
// Solve's arrow: whether it has the power colour, and the points of its shaft in board units (a square is 100)
const arrow = (page) => page.evaluate(() => {
  const svg = document.getElementById('arrow'), shaft = svg.querySelector('g:not(.edge) path:not(.head)');
  const d = shaft ? shaft.getAttribute('d') : '';
  return { pw: svg.classList.contains('pw'), points: d.split(/[ML]/).filter(Boolean) };
});
const history = async (page) => (await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).history, KEY)).map((x) => E.decode(x));
// the save's mark that this game has had a hint (the desktop version gives it no achievement for winning)
const hinted = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)).hinted, KEY);
// Solve's words in s, with two players on one device, so whichever side is to move gets the Hint
async function solved(browser, s, tag) {
  const { ctx, page } = await open(browser, { mode: 'local', states: [s], tag });
  await page.click('#btn-hint');
  await waitStatus(page, /^Try the /);
  await page.click('#btn-hint');
  await waitStatus(page, /^Play /);
  const words = await status(page);
  await ctx.close();
  return words;
}

(async () => {
  const t0 = Date.now();
  const browser = await launch();

  await step('Against the bot, by keyboard: Hint picks the piece, Solve draws and sets up the Leap, its end plays it', async () => {
    // Leap e4-g5-f7 mates (so does the path by d6): Hard plays the first
    const { ctx, page } = await open(browser, { mode: 'bot', states: [pos('6rk/6pp/8/8/4N3/8/8/K7 w - - 0 1', { w: 2, b: 0 })], tag: 'leap' });
    check('on your turn the status line offers Hint', (await hintBtn(page)) === 'Hint', await hintBtn(page));
    check('no arrow yet', (await arrow(page)).points.length === 0);
    await page.focus('#btn-hint');
    await page.keyboard.press('Enter');
    check('Hint names the piece and its power', await waitStatus(page, 'Try the knight on e4 | Use its power, Leap'), await status(page));
    check('…and selects it', (await selected(page)).join() === 'e4', await selected(page));
    check('the button is now Solve and keeps the focus', (await hintBtn(page)) === 'Solve' && (await focused(page)) === 'btn-hint', [await hintBtn(page), await focused(page)]);
    await page.keyboard.press('Enter');
    check('Solve says the action, what it does and how to play it', await waitStatus(page, 'Play Leap Ne4–g5–f7# | Checkmate · choose f7 to play it'), await status(page));
    const a = await arrow(page);
    check('it draws a power-coloured arrow bent at g5', a.pw && a.points.length === 3 && a.points[1] === '650 350', a);
    check('focus is on f7, which shows as a Leap target', (await focused(page)) === 'sq-f7' && /Leap target/.test(await label(page, 'f7')), [await focused(page), await label(page, 'f7')]);
    check('its button is hidden while the action is set up', (await hintBtn(page)) === '');
    await page.locator('#frame').screenshot({ path: path.join(SHOTS, 'hint-solve-leap-dark.png') });
    await page.keyboard.press('Enter');
    check('choosing f7 plays it: checkmate', await waitStatus(page, /^Checkmate — you win \| /), await status(page));
    const last = (await history(page))[1].last;
    check('…by the path the arrow showed', last && last.t === 'leap' && last.mid === E.sq('g5') && last.to === E.sq('f7'), last);
    check('the arrow and the button are gone once the game is over', (await arrow(page)).points.length === 0 && (await hintBtn(page)) === '');
    await ctx.close();
  });

  await step('Two players, by mouse: Solve sets up the Cannon, not the normal capture of the same square, and again after Esc', async () => {
    // Rxa4 would lose the rook to bxa4; Cannon Ra1×a4 takes the queen from where the rook stands
    const { ctx, page } = await open(browser, { mode: 'local', states: [pos('4k3/8/8/1p6/q7/8/8/R3K3 w - - 0 1', { w: 10, b: 3 })], theme: 'light', tag: 'cannon' });
    await page.click('#btn-hint');
    check('Hint: the rook, by its power', await waitStatus(page, 'Try the rook on a1 | Use its power, Cannon'), await status(page));
    await page.click('#btn-hint');
    check('Solve: the Cannon and its target, then how the game stands', await waitStatus(page, 'Play Cannon Ra1×a4 | Destroys the queen on a4 · keeps you ahead · choose a4 to play it'), await status(page));
    const a = await arrow(page);
    check('a straight power-coloured arrow from a1 to a4', a.pw && a.points.length === 2, a);
    await page.locator('#frame').screenshot({ path: path.join(SHOTS, 'hint-solve-cannon-light.png') });
    await page.keyboard.press('Escape');
    check('Esc leaves targeting: the words drop "choose a4", the arrow stays', await waitStatus(page, 'Play Cannon Ra1×a4 | Destroys the queen on a4 · keeps you ahead') && (await arrow(page)).points.length === 2, await status(page));
    check('…and Solve is back to set it up again', (await hintBtn(page)) === 'Solve', await hintBtn(page));
    await page.click('#btn-hint');
    check('Solve sets it up once more', await waitStatus(page, 'Play Cannon Ra1×a4 | Destroys the queen on a4 · keeps you ahead · choose a4 to play it') && (await focused(page)) === 'sq-a4', [await status(page), await focused(page)]);
    await page.click('#sq-a4');
    const h = await history(page);
    const s = h[h.length - 1];
    check('choosing a4 fires the Cannon: the rook stays on a1 and a4 is empty', h.length === 2 && s.last.t === 'cannon' && s.b[E.sq('a1')] === 'R' && s.b[E.sq('a4')] === '.', s.last);
    check('the hint ends with the move: no arrow, and Black is offered a Hint of its own', (await arrow(page)).points.length === 0 && (await hintBtn(page)) === 'Hint', await hintBtn(page));
    await ctx.close();
  });

  await step('Revive: Solve never names the piece it brings back', async () => {
    // in check along the first rank, with a captured knight: Revive onto g1 is the only legal action
    const { ctx, page } = await open(browser, { mode: 'local', states: [pos('4k3/8/8/8/8/8/6PP/r6K w - - 0 1', { w: 10, b: 0 }, { w: '', b: 'N' })], tag: 'revive' });
    await page.click('#btn-hint');
    check('Hint: the king, by its power', await waitStatus(page, 'Try the king on h1 | Use its power, Revive'), await status(page));
    await page.click('#btn-hint');
    check('Solve: where, but not which piece', await waitStatus(page, 'Play Revive Kh1→g1 | Brings back one of your captured pieces, picked at random · choose g1 to play it'), await status(page));
    check('the status never says knight', !/knight/i.test(await status(page)), await status(page));
    await page.keyboard.press('Enter');
    check('choosing g1 revives the piece there', /^g1, white knight/.test(await label(page, 'g1')), await label(page, 'g1'));
    await ctx.close();
  });

  await step('Solve promises a forced win only if no captured piece a Revive may bring back can stop it', async () => {
    const at = (caps) => Object.assign(E.newGame(), { b: 'R.B.KB.RP...PN.P.PP.......p..Pp.pp..N.........q...p.ppp.Q.b.kb.r', cs: '', ply: 26, pw: { w: 1, b: 10 }, caps: { w: caps, b: 'PP' } });
    for (const [caps, says, what] of [['nn', 'Wins by force in 2 turns · takes the bishop on c8', 'Black has only knights to bring back: the win is forced'],
      ['nnr', 'Takes the bishop on c8 · gives check', 'a rook on d8 would hold: no promise']]) {
      const { ctx, page } = await open(browser, { mode: 'local', states: [at(caps)], tag: 'revive-win' });
      await page.click('#btn-hint');
      await waitStatus(page, /^Try the queen on a8/);
      await page.click('#btn-hint');
      const said = await status(page);
      check(what, said.startsWith('Play Qxc8+ | ' + says), said);
      await ctx.close();
    }
  });

  await step('Promotion: Solve opens the picker on the hinted piece (a knight fork)', async () => {
    const { ctx, page } = await open(browser, { mode: 'local', states: [pos('8/2q1P3/5k2/8/8/8/6PP/6K1 w - - 0 1')], tag: 'promo' });
    await page.click('#btn-hint');
    check('Hint: the pawn, by a normal move', await waitStatus(page, 'Try the pawn on e7 | Make a normal move with it'), await status(page));
    await page.click('#btn-hint');
    check('Solve: the knight promotion, and to pick the knight', await waitStatus(page, 'Play e8=N+ | Promotes to a knight · gives check · choose e8, then the knight'), await status(page));
    const a = await arrow(page);
    check('a straight move-coloured arrow', !a.pw && a.points.length === 2, a);
    await page.keyboard.press('Enter');
    check('choosing e8 opens the picker with focus on the knight', await page.isVisible('#promo') && (await focused(page)) === 'promo-N', await focused(page));
    await page.keyboard.press('Enter');
    const s = (await history(page))[1];
    check('it plays e8=N+', s && s.last.promo === 'N' && s.b[E.sq('e8')] === 'N', s && s.last);
    await ctx.close();
  });

  await step('Solve says why: what a quiet action does, how the game then stands where there is room, nothing after the only legal action', async () => {
    // neither side has power. d5 forks the queen and the rook; the queen has no check to escape with
    let s = await solved(browser, pos('6k1/8/2q1r3/8/3PP3/8/6PP/QR5K w - - 0 1'), 'fork');
    check('a pawn fork: it attacks the queen and the rook, the dearer first, and the game stands well', s === 'Play d5 | Attacks the queen on c6 and the rook on e6 · keeps you ahead · choose d5 to play it', s);
    // the pawn on e5 attacks the knight
    s = await solved(browser, pos('6k1/5ppp/8/4p3/3N4/8/5PPP/6K1 w - - 0 1'), 'saves');
    check('a knight the pawn attacks: Solve saves it, then says how the game stands', /^Play N[a-h][1-8] \| Saves the knight on d4 · keeps you ahead · choose [a-h][1-8] to play it$/.test(s), s);
    // the pinned knight can't move and the bishop and rook attack it: a pawn has to guard it
    s = await solved(browser, pos('4r1k1/1b3ppp/8/8/4N3/8/3P1PPP/4K3 w - - 0 1'), 'protects');
    check('a pinned knight under attack: a pawn protects it, from behind', /^Play [df]3 \| Protects the knight on e4 · your best try from behind · choose [df]3 to play it$/.test(s), s);
    // the king has no square and h4 blocks the pawn's double step: h3 is all there is, and no search judged it
    s = await solved(browser, pos('k7/8/8/8/7p/1q6/7P/K7 w - - 0 1'), 'only');
    check('the only legal action says so and nothing about how the game stands', s === 'Play h3 | Your only legal action · choose h3 to play it', s);
  });

  await step('Solve says what a piece attacks by its power, and a quiet reason after a check too (from a playtest game)', async () => {
    // after Bxf7+ Kxf7: the Leap to e5 gives check, and from there the knight's next Leap takes the queen on d8 (by c6)
    // or the rook on h8 (by g6). Were White to pass, Black's knight on a1 would take the pawn on c2: the check spares it
    // only for the turn Black spends getting out of it, so Solve doesn't say it protects the pawn.
    let s = await solved(browser, pos('r1bq1b1r/pppppkpp/8/8/4P3/8/PPPP1PPP/nNB1K1NR w K - 0 6', { w: 8, b: 3 }, { w: 'np', b: 'QRB' }), 'leap-check');
    check('a check, then what the knight\'s Leap attacks from e5', s === 'Play Leap Ng1–f3–e5+ | Gives check · attacks the queen on d8 and the rook on h8 with Leap · choose e5 to play it', s);
    // the knight that took on f2 checks the king on d1, and nothing defends it: the king gets out of check next to it
    s = await solved(browser, pos('r1bk1b2/ppppp1pp/8/8/4P3/8/PPPP1nPP/1N1K3R w - - 0 10', { w: 5, b: 4 }, { w: 'nprq', b: 'QRBBNP' }), 'out-of-check');
    check('getting out of check, then what the king attacks', /^Play Ke[12] \| Gets out of check · attacks the knight on f2 · choose e[12] to play it$/.test(s), s);
  });

  await step('Hint prefers an action Solve can give a reason for, among those the search scores nearly as well', async () => {
    // from a playtest game: the search's own best is Ke2, a king walk Solve has nothing to say for, and so is Kf1 a point
    // below it (100 is a pawn); Na4 scores 3 below it, and from a4 a Leap by b6 takes the rook on a8, so Hint takes that
    // over castling, 6 below
    const s = pos('r2qkb1r/ppp1ppp1/4bn1p/3p4/3P4/2N1PB2/PPP2PPP/R1BQK2R w KQkq - 0 7', { w: 8, b: 5 }, { w: 'n', b: 'N' });
    const best = E.bestAction(s, { depth: 5, timeMs: 60000, noise: 0 });
    check('the search alone plays Ke2', E.notation(s, best) === 'Ke2', E.notation(s, best));
    const { ctx, page } = await open(browser, { mode: 'bot', states: [s], tag: 'near' });
    await page.click('#btn-hint');
    check('Hint: the knight, by a normal move', await waitStatus(page, 'Try the knight on c3 | Make a normal move with it'), await status(page));
    await page.click('#btn-hint');
    check('Solve: Na4, and what its Leap then attacks', await waitStatus(page, 'Play Na4 | Attacks the rook on a8 and the pawn on b7 with Leap · keeps the game level · choose a4 to play it'), await status(page));
    await ctx.close();
  });

  await step('Solve says when a power guards a piece the action leaves looking free, and taking it loses', async () => {
    // from a playtest game: Ra1 attacks the queen, which could take the rook with nothing normal to take back, but
    // Pierce Qd1×a1 (over the bishop on c1) does
    const s = pos('3rkb1r/1pp1ppp1/4b2p/p2p4/3P1N2/2P1P3/q1P1BPPP/1RBQ1K1R w k - 0 14', { w: 3, b: 7 }, { w: 'nn', b: 'NP' });
    const { ctx, page } = await open(browser, { mode: 'local', states: [s], tag: 'guard' });
    await page.click('#btn-hint');
    await waitStatus(page, /^Try the /);
    await page.click('#btn-hint');
    check('Solve: what Ra1 does, then that Pierce guards the rook', await waitStatus(page, 'Play Ra1 | Attacks the queen on a2 · Pierce guards the rook on a1 · choose a1 to play it'), await status(page));
    await page.click('#sq-a1');
    await page.click('#sq-a2'); await page.click('#sq-a1');
    check('Black takes the rook', /^a1, black queen/.test(await label(page, 'a1')), await label(page, 'a1'));
    await page.click('#btn-hint');
    check('White\'s hint: the queen\'s Pierce takes it back', await waitStatus(page, 'Try the queen on d1 | Use its power, Pierce'), await status(page));
    await ctx.close();
  });

  await step('The save marks a game with a hint at once, through a reload and Undo, until a new game', async () => {
    const { ctx, page } = await open(browser, { mode: 'bot', states: [pos('6rk/6pp/8/8/4N3/8/8/K7 w - - 0 1', { w: 2, b: 0 })], tag: 'mark' });
    await page.click('#btn-hint');
    check('the hint shows', await waitStatus(page, 'Try the knight on e4 | Use its power, Leap'), await status(page));
    check('…and the save says so before any move', (await hinted(page)) === true, await hinted(page));
    await page.reload();
    await page.waitForSelector('#sq-e2');
    await page.click('#sq-e4'); await page.click('#btn-use'); await page.click('#sq-f7');
    check('after a reload, the hinted mate played by hand: its result says it had hints', await waitStatus(page, 'Checkmate — you win | Result 1–0 · with hints'), await status(page));
    check('…is still marked', (await hinted(page)) === true, await hinted(page));
    await page.click('#btn-undo');
    check('Undo keeps the mark', (await history(page)).length === 1 && (await hinted(page)) === true, await hinted(page));
    await page.click('#btn-new');
    check('a new game starts without it', (await history(page))[0].b === E.newGame().b && (await hinted(page)) === false, await hinted(page));
    await ctx.close();
  });

  await step('Desktop: a game won against the bot after a hint says the win earns no achievement', async () => {
    const { ctx, page } = await open(browser, { mode: 'bot', states: [pos('6rk/6pp/8/8/4N3/8/8/K7 w - - 0 1', { w: 2, b: 0 })], query: '?shell=desktop', tag: 'desktop' });
    await page.click('#btn-hint');
    await waitStatus(page, /^Try the /);
    await page.click('#btn-hint');
    await waitStatus(page, /^Play /);
    await page.keyboard.press('Enter');
    check('the result says why no achievement comes', await waitStatus(page, 'Checkmate — you win | Result 1–0 · with hints, so the win earns no achievement'), await status(page));
    await ctx.close();
  });

  await step('A board change ends a search still running; Esc ends a hint once nothing is selected', async () => {
    const { ctx, page } = await open(browser, { mode: 'local', states: [pos('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', { w: 10, b: 10 })], tag: 'ends' });
    // Hint, then a2-a3, in one task: the search's answer can't arrive in between
    const seen = await page.evaluate(() => {
      document.getElementById('btn-hint').click();
      const s = document.getElementById('st-msg').textContent;
      document.getElementById('sq-a2').click();
      document.getElementById('sq-a3').click();
      return s;
    });
    check('while it searches, the status says so', seen === 'Looking for a good action…', seen);
    await page.waitForTimeout(2500); // longer than the search could take
    check('after a2-a3 its answer never shows: Black to move, nothing selected', /^Black to move \| /.test(await status(page)) && (await selected(page)).length === 0 && (await hintBtn(page)) === 'Hint', [await status(page), await selected(page)]);
    check('…and the game is not marked as having had a hint', (await hinted(page)) === false, await hinted(page));
    await page.click('#btn-hint');
    check('Black gets a hint', await waitStatus(page, /^Try the \w+ on [a-h][1-8] \| /), await status(page));
    await page.keyboard.press('Escape');
    check('Esc first lets go of the hinted piece; the hint stays', (await selected(page)).length === 0 && /^Try the /.test(await status(page)) && (await hintBtn(page)) === 'Solve', [await status(page), await hintBtn(page)]);
    await page.keyboard.press('Escape');
    check('a second Esc ends it', /^Black to move \| /.test(await status(page)) && (await hintBtn(page)) === 'Hint', [await status(page), await hintBtn(page)]);
    await ctx.close();
  });

  await step('Phone: the status line with Solve stays right under the board while the hinted piece is selected', async () => {
    const { ctx, page } = await open(browser, { mode: 'bot', states: [E.newGame()], viewport: { width: 390, height: 844 }, tag: 'phone' });
    await page.click('#btn-hint');
    const ok = await waitStatus(page, /^Try the \w+ on [a-h]2 \| Make a normal move with it$|^Try the \w+ on [a-h]1 \| Make a normal move with it$/);
    check('Hint names a piece for the first move', ok, await status(page));
    const from = (await status(page)).match(/on ([a-h][12]) \|/)[1];
    const order = () => page.evaluate(() => {
      const top = (id) => Math.round(document.getElementById(id).getBoundingClientRect().top);
      return { boardBottom: Math.round(document.getElementById('board').getBoundingClientRect().bottom), status: top('status'), card: top('powers') };
    });
    let o = await order();
    check('board, then the status line, then the Powers card', o.boardBottom < o.status && o.status < o.card, o);
    await page.screenshot({ path: path.join(SHOTS, 'hint-phone-390.png') });
    const other = from === 'h2' ? 'a2' : 'h2';
    await page.click('#sq-' + other);
    o = await order();
    check('another piece selected: its Powers card moves up under the board', o.card < o.status, o);
    await page.click('#sq-' + from);
    o = await order();
    check('the hinted piece again: the status line is back under the board', o.boardBottom < o.status && o.status < o.card, o);
    await page.click('#btn-hint');
    await page.keyboard.press('Enter');
    check('Solve then Enter plays the move and the bot thinks, with no Hint meanwhile', await waitStatus(page, /^Medium bot is thinking… \| /, 3000) && (await hintBtn(page)) === '', [await status(page), await hintBtn(page)]);
    await ctx.close();
  });

  await step('Hint gives the best action every time, without the Hard bot\'s noise', async () => {
    // at the start Hard with noise picks among several first moves; the best one alone is 1.Nc3, and as no first move has a
    // reason Solve could give, Hint keeps it
    const best = E.bestAction(E.newGame(), { depth: 5, timeMs: 60000, noise: 0 });
    const want = 'Try the ' + { N: 'knight', P: 'pawn', B: 'bishop', R: 'rook', Q: 'queen', K: 'king' }[E.newGame().b[best.from]] + ' on ' + E.name(best.from);
    const { ctx, page } = await open(browser, { mode: 'bot', states: [E.newGame()], tag: 'nonoise' });
    const said = [];
    for (let i = 0; i < 5; i++) {
      if (i) { await page.reload(); await page.waitForSelector('#sq-e2'); }
      await page.click('#btn-hint');
      await waitStatus(page, /^Try the /);
      said.push((await status(page)).split(' | ')[0]);
    }
    check('5 hints at the start all say "' + want + '"', said.every((x) => x === want), said);
    await ctx.close();
  });

  await step('Repeatedly cancelling Hint and the bot still leaves a playable game', async () => {
    const { ctx, page } = await open(browser, { tag: 'cancel', mode: 'bot', states: [E.newGame()] });
    const live = await page.evaluate(() => {
      const urls = new Set(), create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
      URL.createObjectURL = (b) => { const u = create(b); urls.add(u); return u; };
      URL.revokeObjectURL = (u) => { urls.delete(u); revoke(u); };
      const click = (id) => document.getElementById(id).click();
      // All in this task, before a reply can arrive. Each move cancels the pending hint and Undo cancels the bot.
      for (let i = 0; i < 4; i++) {
        click('btn-hint'); click('sq-e2'); click('sq-e4'); click('btn-undo');
      }
      return urls.size;
    });
    check('no cancelled search leaves its script URL live', live === 0, live);
    check('the board is back at the start, with no hint used', (await history(page)).length === 1 && !(await hinted(page)) && /white pawn/.test(await label(page, 'e2')));
    await page.click('#btn-hint');
    check('a new Hint answers', await waitStatus(page, /^Try the /), await status(page));
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await page.click('#sq-d2'); await page.click('#sq-d4');
    check('only the new game line gets a reply', await waitStatus(page, /^Your move .*bot played/) && (await history(page)).length === 3 &&
      /white pawn/.test(await label(page, 'd4')) && /white pawn/.test(await label(page, 'e2')), await status(page));
    await ctx.close();
  });

  await step('Online: never a Hint, even on your move', async () => {
    const { ctx, page } = await open(browser, { mock: true, query: '?room=1&db=1', tag: 'online' });
    await page.click('#btn-mode'); await page.click('#mo-online');
    await page.waitForFunction(() => !/connecting/.test(document.getElementById('on-conn').textContent), null, { timeout: 4000 }).catch(() => {});
    await page.fill('#opt-name', 'Ada');
    await page.click('#on-create');
    await page.waitForFunction(() => !document.getElementById('on-live').hidden, null, { timeout: 8000 });
    await page.click('#on-done');
    await page.click('#sq-e2');
    check('the host may move first (e2 selected)', /selected/.test(await label(page, 'e2')), await label(page, 'e2'));
    check('no Hint button', (await hintBtn(page)) === '');
    await ctx.close();
  });

  await browser.close();
  console.log('\n' + (errors.length ? 'Page errors:\n  ' + errors.join('\n  ') : 'No console or page errors.'));
  check('no console or page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  console.log('\n' + passes + ' passed, ' + failures + ' failed  (' + Math.round((Date.now() - t0) / 1000) + 's)');
  process.exit(failures ? 1 : 0);
})();
