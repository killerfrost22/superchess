// Puzzles through the real page (MODES.md G): the mode dialog's Puzzles choice and its pane (groups, numbered tiles, progress,
// names, solved marks, bad saved progress), starting a puzzle (over a game in progress too), the header, status and panels in a
// puzzle, a wrong move said and taken back, a winning line through the engine's defence to "solved" (tick, progress, saved),
// another winning move than the stored one, Hint and Show solution (no tick after it, an earlier tick kept and said), Retry,
// Next and the header's Retry, reloads (mid-puzzle, with the defence to come, with a wrong move pending, a generated puzzle, a
// finish with the solution shown, a bad save), Fresh puzzle (its real search, giving up, and wins in 1 and 2 in turn once 20
// are kept), phones at 360 px in both themes, the guide, and the bot still playing afterwards.
// Run: node tests/puzzles-page.js   (exits non-zero on any failure)
'use strict';
const { launch, NAME, SEEN_INTRO } = require('./browser');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const E = require('../engine.js')();

const URL = pathToFileURL(path.resolve(__dirname, '../index.html')).href;
const SHOTS = path.resolve(__dirname, '../shots', NAME === 'chromium' ? '' : NAME);
fs.mkdirSync(SHOTS, { recursive: true });
const KEY = 'powerchess.v1';
const PKEY = 'powerchess.puzzles';
const STUB = () => { window.claude = { use: async () => null }; };
const WRONG = 'Not the winning move — try again';
const UI = fs.readFileSync(path.resolve(__dirname, '../ui.html'), 'utf8');
const PUZZLES = new Function(/\/\*puzzles:start\*\/([\s\S]*?)\/\*puzzles:end\*\//.exec(UI)[1] + '\nreturn PUZZLES;')();
const byId = (id) => PUZZLES.find((p) => p.id === id);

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
// o: { viewport, theme, tag, save (powerchess.v1 object), store (powerchess.puzzles value), init (another init script), initArg (its argument) }
async function open(browser, o) {
  o = o || {};
  const ctx = await browser.newContext({ viewport: o.viewport || { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(SEEN_INTRO);
  await ctx.addInitScript(STUB);
  if (o.theme) await ctx.addInitScript((t) => {
    const set = () => { if (document.documentElement) { document.documentElement.setAttribute('data-theme', t); return true; } return false; };
    if (!set()) { const mo = new MutationObserver(() => { if (set()) mo.disconnect(); }); mo.observe(document, { childList: true }); }
  }, o.theme);
  if (o.init) await ctx.addInitScript(o.init, o.initArg);
  const page = await ctx.newPage();
  const tag = o.tag || 'page';
  page.on('console', (m) => { if (m.type() === 'error') errors.push(tag + ' console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push(tag + ' pageerror: ' + e.message));
  await page.goto(URL);
  await page.waitForSelector('#sq-e2');
  if (o.save || o.store) {
    await page.evaluate(([k, v, pk, pv]) => {
      sessionStorage.removeItem(k);
      if (v) localStorage.setItem(k, v);
      if (pv) localStorage.setItem(pk, pv);
    }, [KEY, o.save ? JSON.stringify(o.save) : '', PKEY, o.store ? (typeof o.store === 'string' ? o.store : JSON.stringify(o.store)) : '']);
    await page.reload();
    await page.waitForSelector('#sq-e2');
  }
  return { ctx, page };
}
const txt = (page, sel) => page.evaluate((s) => document.querySelector(s).textContent, sel);
const msg = (page) => txt(page, '#st-msg');
const sub = (page) => txt(page, '#st-sub');
const saved = (page) => page.evaluate((k) => JSON.parse(sessionStorage.getItem(k)), KEY);
const store = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), PKEY);
const visible = (page, sel) => page.isVisible(sel);
const label = (page, sel) => page.getAttribute(sel, 'aria-label');
const waitMsg = (page, want, ms) => page.waitForFunction((w) => {
  const t = document.getElementById('st-msg').textContent;
  return w.re ? new RegExp(w.re).test(t) : t === w.s;
}, want instanceof RegExp ? { re: want.source } : { s: want }, { timeout: ms || 10000 });
// an action through the board: the piece, its power's button for a power, then the square
async function play(page, a) {
  await page.click('#sq-' + E.name(a.from));
  if (a.t !== 'move') await page.click('#btn-use');
  await page.click('#sq-' + E.name(a.to ?? a.target));
  if (a.promo) await page.click('#promo-' + a.promo);
}
const byNote = (s, n) => E.legalActions(s).find((a) => E.notation(s, a) === n);
async function openPane(page) {
  await page.click('#btn-mode');
  await page.click('#mo-puzzle');
}
async function startTile(page, id) {
  if (!(await visible(page, '#pane-puzzle'))) await openPane(page);
  await page.click('#pz-t-' + id);
  if (await visible(page, '#dlg-confirm')) await page.click('#dc-ok');
  await page.waitForFunction(() => document.getElementById('dlg-mode').hidden);
}
const save = (id, states, extra) => Object.assign({ v: 2, mode: 'puzzle', settings: { diff: 'medium', sideChoice: 'w', human: 'w' },
  history: states.map((s) => E.encode(s)), hinted: false, clock: null, online: null, puzzle: { id, shown: false, done: false, data: null } }, extra || {});
const start = (id) => E.decode(byId(id).st);
// relative luminance contrast of the colours of an element's text and its own or nearest background
const contrastOf = (page, sel) => page.evaluate((s) => {
  const rgb = (c) => (c.match(/[\d.]+/g) || []).map(Number);
  const lum = (c) => { const v = rgb(c).slice(0, 3).map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  const e = document.querySelector(s);
  let b = e, bg = 'rgba(0, 0, 0, 0)';
  while (b && (bg = getComputedStyle(b).backgroundColor) && (rgb(bg)[3] === 0)) b = b.parentElement;
  const l1 = lum(getComputedStyle(e).color), l2 = lum(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}, sel);

(async () => {
  const t0 = Date.now();
  const browser = await launch();

  await step('The Puzzles pane: groups of numbered tiles, progress, names, no game options, and the guide', async () => {
    const { ctx, page } = await open(browser, { tag: 'pane' });
    await page.click('#btn-mode');
    check('a last choice, "Puzzles"', /Puzzles/.test(await txt(page, '#mo-puzzle')) && (await page.locator('#dlg-mode .mode-opt').count()) === 5);
    await page.click('#mo-puzzle');
    check('it is pressed and shows its pane', (await page.getAttribute('#mo-puzzle', 'aria-pressed')) === 'true' && await visible(page, '#pane-puzzle'));
    check('no game options for puzzles', !(await visible(page, '#game-opts')));
    check('progress: "0 of 30 solved"', (await txt(page, '#pz-progress')) === '0 of 30 solved', await txt(page, '#pz-progress'));
    const heads = await page.evaluate(() => [...document.querySelectorAll('#pane-puzzle h3')].map((h) => h.textContent));
    check('groups "Win in 1", "Win in 2", "Harder" and "Your puzzles"', heads.join('|') === 'Win in 1|Win in 2|Harder|Your puzzles', heads);
    const counts = await page.evaluate(() => [...document.querySelectorAll('#pane-puzzle [role=group]')].map((g) => [g.getAttribute('aria-labelledby'), g.querySelectorAll('button').length]));
    check('12, 12 and 6 tiles in groups named by their headings, none of your own yet', JSON.stringify(counts) === JSON.stringify([['pzg-w1', 12], ['pzg-w2', 12], ['pzg-h', 6], ['pzg-u', 0]]), counts);
    const tile = async (id) => [await txt(page, '#pz-t-' + id + ' .tn'), await txt(page, '#pz-t-' + id + ' .tt'), await label(page, '#pz-t-' + id)];
    check('a tile shows its number and its name, and is named for its group, number and title',
      JSON.stringify(await tile('w1-03')) === JSON.stringify(['3', 'The cannon’s reach', 'Win in 1, puzzle 3: Mate in 1: the cannon’s reach']), await tile('w1-03'));
    check('…a harder one says how many moves too, which its heading doesn\'t',
      JSON.stringify(await tile('h-05')) === JSON.stringify(['5', 'Mate in 3: an opening trap', 'Harder, puzzle 5: Mate in 3: an opening trap']), await tile('h-05'));
    const blank = await page.evaluate(() => [...document.querySelectorAll('.pz-tile')].filter((t) => { const n = t.querySelector('.tt'); return !n.textContent || n.getBoundingClientRect().width < 40; }).map((t) => t.id));
    check('every tile shows a name', blank.length === 0, blank);
    check('"Your puzzles" explains Fresh puzzle', await visible(page, '#pz-mine-none') && await visible(page, '#pz-fresh'));
    const snap = await page.locator('#pane-puzzle').ariaSnapshot();
    check('screen readers get the groups and buttons', /group "Win in 2"/.test(snap) && /button "Fresh puzzle"/.test(snap), snap.slice(0, 400));
    await page.focus('#mo-puzzle');
    await page.keyboard.press('Tab');
    check('Tab goes from the choice to the first tile', (await page.evaluate(() => document.activeElement.id)) === 'pz-t-w1-01');
    await page.keyboard.press('Escape');
    const guide = await page.evaluate(() => [...document.querySelectorAll('#ex-modes li b')].map((e) => e.textContent));
    check('the guide\'s Game modes card has a Puzzles item', guide.includes('Puzzles:'), guide);
    await ctx.close();

    // saved progress: solved ones are ticked and counted; anything unknown or broken is dropped
    const bad = { v: 1, solved: ['w1-03', 'h-02', 'w1-99', 7, null, 'u-4'], mine: [{ id: 'u-1', n: 1, title: 'x', hint: '', st: 'garbage', sol: ['a'] }, 'junk'] };
    const p2 = await open(browser, { tag: 'pane-store', store: bad });
    await openPane(p2.page);
    check('two solved: "2 of 30 solved"', (await txt(p2.page, '#pz-progress')) === '2 of 30 solved', await txt(p2.page, '#pz-progress'));
    check('a solved tile says so in its name', (await label(p2.page, '#pz-t-w1-03')) === 'Win in 1, puzzle 3: Mate in 1: the cannon’s reach, solved');
    const marks = await p2.page.evaluate(() => ['w1-03', 'w1-04'].map((id) => { const b = document.getElementById('pz-t-' + id); return [b.classList.contains('done'), !!b.querySelector('svg.tk')]; }));
    check('…and shows a tick (not colour alone); an unsolved one has neither', JSON.stringify(marks) === JSON.stringify([[true, true], [false, false]]), marks);
    check('the broken generated puzzle is not listed', (await p2.page.locator('#pz-mine button').count()) === 0);
    await p2.page.keyboard.press('Escape');
    const garbage = await open(browser, { tag: 'pane-garbage', store: '{nope' });
    await openPane(garbage.page);
    check('unreadable progress counts as none', (await txt(garbage.page, '#pz-progress')) === '0 of 30 solved');
    await garbage.ctx.close();
    await p2.ctx.close();
  });

  await step('Starting a puzzle: the board, header, status, panels and save; a wrong move is said and taken back after 800 ms', async () => {
    const { ctx, page } = await open(browser, { tag: 'start' });
    await startTile(page, 'w1-01');
    check('the Play button names the puzzle', (await page.innerText('#btn-mode')) === 'Play: Puzzle 1 · Win in 1' && (await label(page, '#btn-mode')) === 'Play: Puzzle 1 · Win in 1. Change game mode', await page.innerText('#btn-mode'));
    check('the status says what to do, and which puzzle', (await msg(page)) === 'White to move and win in 1' && (await sub(page)) === 'Mate in 1: through the screen', [await msg(page), await sub(page)]);
    check('the panels: you play White at the bottom, the defender Black', await page.evaluate(() => {
      const b = document.getElementById('panel-bottom'), t = document.getElementById('panel-top');
      return b.dataset.side === 'w' && b.querySelector('.pn').textContent === 'You' && t.querySelector('.pn').textContent === 'Defender';
    }));
    check('no Undo or Resign; New game is Retry', !(await visible(page, '#btn-undo')) && !(await visible(page, '#btn-resign')) &&
      (await label(page, '#btn-new')) === 'Retry the puzzle' && (await txt(page, '#btn-new .lbl')) === 'Retry');
    check('the puzzle\'s buttons: Hint, Show solution, Retry (nothing to retry yet), Next puzzle', await page.evaluate(() =>
      [...document.querySelectorAll('#pz-bar button')].map((b) => b.textContent + (b.disabled ? '-' : '') + (b.offsetParent ? '' : '(hidden)')).join('|')) === 'Hint|Show solution|Retry-|Next puzzle');
    let sv = await saved(page);
    check('the save: mode puzzle, its id, the puzzle\'s start', sv.mode === 'puzzle' && JSON.stringify(sv.puzzle) === JSON.stringify({ id: 'w1-01', shown: false, done: false, data: null }) &&
      sv.history.length === 1 && sv.history[0] === E.encode(start('w1-01')), sv.puzzle);
    await play(page, { t: 'move', from: E.sq('a2'), to: E.sq('a3') });
    await waitMsg(page, WRONG);
    const t1 = Date.now();
    check('a wrong move: the message, and what was played', (await sub(page)) === 'You played a3 · Mate in 1: through the screen', await sub(page));
    check('…it stays on the board for now', /a3, white pawn/.test(await label(page, '#sq-a3')));
    check('…and the board waits meanwhile', await page.evaluate(() => { document.getElementById('sq-b2').click(); return !/selected/.test(document.getElementById('sq-b2').getAttribute('aria-label')); }));
    await waitMsg(page, 'White to move and win in 1', 3000);
    const took = Date.now() - t1;
    check('taken back after about 800 ms', took > 500 && took < 2000, took);
    check('the pawn is back on a2', /a2, white pawn/.test(await label(page, '#sq-a2')) && /a3, empty/.test(await label(page, '#sq-a3')));
    check('the message stays under the status until the next action', (await sub(page)) === WRONG + ' · Mate in 1: through the screen', await sub(page));
    sv = await saved(page);
    check('…and the save is back at the start', sv.history.length === 1);
    // a Black puzzle is seen from Black's side
    await startTile(page, 'w1-05');
    check('a Black puzzle: Black at the bottom, "Black to move and win in 1"', (await page.getAttribute('#panel-bottom', 'data-side')) === 'b' && (await msg(page)) === 'Black to move and win in 1', await msg(page));
    await ctx.close();

    // over a game in progress: asked first
    const g = await open(browser, { tag: 'replace' });
    await play(g.page, { t: 'move', from: E.sq('e2'), to: E.sq('e4') });
    await g.page.waitForFunction(() => document.getElementById('st-msg').textContent === 'Your move', null, { timeout: 15000 });
    await openPane(g.page);
    await g.page.click('#pz-t-w2-01');
    check('a game in progress is not replaced without asking', await visible(g.page, '#dlg-confirm') && (await txt(g.page, '#dc-title')) === 'Replace the current game?' &&
      (await txt(g.page, '#dc-ok')) === 'Start puzzle', await txt(g.page, '#dc-ok'));
    await g.page.click('#dc-ok');
    check('…and starts the puzzle once accepted', (await txt(g.page, '#mode-label')) === 'Puzzle 1 · Win in 2' && (await msg(g.page)) === 'White to move and win in 2');
    await g.ctx.close();
  });

  await step('A winning line through the defence to "solved": tick, progress, save; another winning move counts too', async () => {
    const { ctx, page } = await open(browser, { tag: 'solve' });
    const p = byId('w2-06'), s0 = start('w2-06');
    await startTile(page, 'w2-06');
    const a1 = byNote(s0, p.sol[0]);
    await play(page, a1);
    await waitMsg(page, 'White to move and win in 1');
    check('the engine defends: its reply is named', (await sub(page)) === 'Black played ' + p.sol[1] + ' · ' + p.title, await sub(page));
    let sv = await saved(page);
    check('three positions so far', sv.history.length === 3);
    const s2 = E.decode(sv.history[2]);
    await play(page, byNote(s2, p.sol[2]));
    await waitMsg(page, 'Solved — checkmate');
    check('the status counts it', (await sub(page)) === '1 of 30 solved · ' + p.title, await sub(page));
    check('ticked and saved', JSON.stringify(await store(page)) === JSON.stringify({ v: 1, solved: ['w2-06'], mine: [] }), await store(page));
    sv = await saved(page);
    check('the save says it is done', sv.puzzle.done === true && sv.puzzle.shown === false);
    check('Hint and Show solution go; Next puzzle leads', !(await visible(page, '#pz-hint')) && !(await visible(page, '#pz-show')) &&
      await page.evaluate(() => document.getElementById('pz-next').classList.contains('primary')) && !(await visible(page, '#btn-again')));
    check('the log has the line', (await txt(page, '#moves')).includes(p.sol[0]) && (await txt(page, '#moves')).includes(p.sol[2].replace('#', '')));
    await openPane(page);
    check('the pane: "1 of 30 solved", its tile ticked and marked as the current one', (await txt(page, '#pz-progress')) === '1 of 30 solved' &&
      (await label(page, '#pz-t-w2-06')).endsWith(', solved') && (await page.getAttribute('#pz-t-w2-06', 'aria-current')) === 'true');
    await page.keyboard.press('Escape');

    // a winning last move that is not the stored one
    let alt = null;
    for (const q of PUZZLES.filter((x) => x.n === 2)) {
      let s = E.decode(q.st);
      s = E.apply(s, byNote(s, q.sol[0])); s = E.apply(s, byNote(s, q.sol[1]));
      const other = E.forcedWin(s, 1).moves.find((a) => a.t === 'move' && !a.promo && E.notation(s, a) !== q.sol[2]);
      if (other) { alt = { q, other, s }; break; }
    }
    check('a puzzle with another winning last move exists', !!alt);
    if (alt) {
      await startTile(page, alt.q.id);
      await play(page, byNote(E.decode(alt.q.st), alt.q.sol[0]));
      await waitMsg(page, /to move and win in 1$/);
      await play(page, alt.other);
      await waitMsg(page, /^Solved — /);
      check('any winning move counts, not only the stored one: ' + E.notation(alt.s, alt.other) + ' for ' + alt.q.sol[2], (await store(page)).solved.includes(alt.q.id));
    }
    await ctx.close();
  });

  await step('Hint and Show solution; a puzzle solved after it is not ticked; Retry, Next and the header\'s Retry', async () => {
    const { ctx, page } = await open(browser, { tag: 'hint' });
    await startTile(page, 'w1-01');
    await page.click('#pz-hint');
    await waitMsg(page, 'Try the queen on f3');
    check('Hint names the piece, with the puzzle\'s own hint', (await sub(page)) === 'Your queen can jump one piece in her way.', await sub(page));
    check('…and picks it', (await txt(page, '#pp-kicker')) === 'White queen on f3');
    await page.click('#pz-hint');
    check('Hint again: its power', (await sub(page)) === 'Use its power, Pierce' && await page.isDisabled('#pz-hint'), await sub(page));
    check('no tick has been lost by a hint', !(await saved(page)).puzzle.shown);
    await page.click('#pz-show');
    await waitMsg(page, 'Play Pierce Qf3×f7#');
    check('Show solution says it like Solve', /^Checkmate/.test(await sub(page)) && /choose f7 to play it$/.test(await sub(page)), await sub(page));
    check('…draws it as a power', await page.evaluate(() => { const a = document.getElementById('arrow'); return a.classList.contains('pw') && !!a.querySelector('path'); }));
    check('…and the save says the solution was shown', (await saved(page)).puzzle.shown === true);
    await page.click('#sq-f7');
    await waitMsg(page, 'Done with the solution shown — checkmate');
    check('solved with the solution shown: not ticked, and it says how to get the tick',
      (await sub(page)) === 'Not ticked: retry it without the solution to tick it · Mate in 1: through the screen' && !((await store(page)) || { solved: [] }).solved.includes('w1-01'), await sub(page));
    await page.click('#pz-retry');
    await waitMsg(page, 'White to move and win in 1');
    check('Retry: back to the start, a clean slate', (await saved(page)).history.length === 1 && (await saved(page)).puzzle.shown === false);
    await play(page, byNote(start('w1-01'), byId('w1-01').sol[0]));
    await waitMsg(page, 'Solved — checkmate');
    check('…then solved on its own: ticked', (await store(page)).solved.includes('w1-01'));
    // a replay with the solution shown after that: the tick earned stays, and the status says so (also after a reload)
    await page.click('#pz-retry');
    await waitMsg(page, 'White to move and win in 1');
    await page.click('#pz-show');
    await waitMsg(page, 'Play Pierce Qf3×f7#');
    await page.click('#sq-f7');
    await waitMsg(page, 'Done with the solution shown — checkmate');
    const kept = 'Still ticked: you solved it on your own before · 1 of 30 solved · Mate in 1: through the screen';
    check('a replay with the solution shown after solving it: the tick is kept, and it says so', (await sub(page)) === kept &&
      JSON.stringify((await store(page)).solved) === JSON.stringify(['w1-01']) && (await saved(page)).puzzle.shown === true, await sub(page));
    await page.reload();
    await page.waitForSelector('#sq-e2');
    await waitMsg(page, 'Done with the solution shown — checkmate');
    check('…and after a reload', (await sub(page)) === kept && JSON.stringify((await store(page)).solved) === JSON.stringify(['w1-01']), await sub(page));
    await openPane(page);
    check('…the pane still counts and ticks it', (await txt(page, '#pz-progress')) === '1 of 30 solved' && (await label(page, '#pz-t-w1-01')).endsWith(', solved'),
      await txt(page, '#pz-progress'));
    await page.keyboard.press('Escape');
    await page.click('#pz-next');
    check('Next: the next puzzle not solved yet', (await txt(page, '#mode-label')) === 'Puzzle 2 · Win in 1' && (await msg(page)) === 'White to move and win in 1', await txt(page, '#mode-label'));
    await page.evaluate((k) => localStorage.setItem(k, JSON.stringify({ v: 1, solved: ['w1-01', 'w1-03', 'w1-04'], mine: [] })), PKEY);
    await page.click('#pz-next');
    check('…skipping solved ones', (await txt(page, '#mode-label')) === 'Puzzle 5 · Win in 1', await txt(page, '#mode-label'));
    await play(page, { t: 'move', from: E.sq('h2'), to: E.sq('h1') });
    await waitMsg(page, WRONG);
    await waitMsg(page, 'Black to move and win in 1', 3000);
    await page.click('#btn-new');
    check('the header\'s Retry starts it again at once', !(await visible(page, '#dlg-confirm')) && (await saved(page)).history.length === 1);
    await ctx.close();
  });

  await step('Reloads: mid-puzzle, with the defence to come, with a wrong move pending; a generated puzzle; a bad save', async () => {
    const p = byId('w2-06'), s0 = start('w2-06'), s1 = E.apply(s0, byNote(s0, p.sol[0])), s2 = E.apply(s1, byNote(s1, p.sol[1]));
    const { ctx, page } = await open(browser, { tag: 'reload', save: save('w2-06', [s0, s1, s2]) });
    check('mid-puzzle: the same puzzle, position and moves left', (await txt(page, '#mode-label')) === 'Puzzle 6 · Win in 2' && (await msg(page)) === 'White to move and win in 1' &&
      (await saved(page)).history.length === 3, [await txt(page, '#mode-label'), await msg(page)]);
    await play(page, byNote(s2, p.sol[2]));
    await waitMsg(page, 'Solved — checkmate');
    check('…and it can be finished', (await store(page)).solved.includes('w2-06'));
    await ctx.close();

    const r2 = await open(browser, { tag: 'reload-defend', save: save('w2-06', [s0, s1]) });
    await waitMsg(r2.page, 'White to move and win in 1');
    check('the defence to come is played after the reload', (await saved(r2.page)).history.length === 3 && (await sub(r2.page)).startsWith('Black played ' + p.sol[1]), await sub(r2.page));
    await r2.ctx.close();

    const wrong = E.apply(s0, E.legalActions(s0).find((a) => a.t === 'move' && E.notation(s0, a) === 'a4'));
    const r3 = await open(browser, { tag: 'reload-wrong', save: save('w2-06', [s0, wrong]) });
    await waitMsg(r3.page, 'White to move and win in 2', 5000);
    check('a wrong move saved just before a reload is taken back', (await saved(r3.page)).history.length === 1);
    await r3.ctx.close();

    const gen = Object.assign({ id: 'u-1' }, E.makePuzzle({ seed: 1, timeMs: 20000, n: 1 }));
    const r4 = await open(browser, { tag: 'reload-gen', save: save('u-1', [E.decode(gen.st)], { puzzle: { id: 'u-1', shown: false, done: false, data: gen } }) });
    check('a generated puzzle comes back from its save', (await txt(r4.page, '#mode-label')) === 'Your puzzle' && / to move and win in 1$/.test(await msg(r4.page)) && (await sub(r4.page)) === gen.title,
      [await txt(r4.page, '#mode-label'), await msg(r4.page)]);
    await r4.ctx.close();

    // finished with the solution shown: a first time stays not ticked; a generated one solved on its own before keeps its tick
    const w = start('w1-01'), wEnd = E.apply(w, byNote(w, byId('w1-01').sol[0]));
    const r7 = await open(browser, { tag: 'reload-shown', save: save('w1-01', [w, wEnd], { puzzle: { id: 'w1-01', shown: true, done: true, data: null } }) });
    await waitMsg(r7.page, 'Done with the solution shown — checkmate');
    check('a first finish with the solution shown is not ticked after a reload either',
      (await sub(r7.page)) === 'Not ticked: retry it without the solution to tick it · Mate in 1: through the screen' && !((await store(r7.page)) || { solved: [] }).solved.includes('w1-01'),
      await sub(r7.page));
    await r7.ctx.close();
    const g0 = E.decode(gen.st), gEnd = E.apply(g0, byNote(g0, gen.sol[0]));
    const r8 = await open(browser, { tag: 'reload-shown-gen', store: { v: 1, solved: ['u-1'], mine: [gen] },
      save: save('u-1', [g0, gEnd], { puzzle: { id: 'u-1', shown: true, done: true, data: gen } }) });
    await waitMsg(r8.page, /^Done with the solution shown — /);
    check('…and a generated one ticked before keeps it, with no count of the 30', (await sub(r8.page)) === 'Still ticked: you solved it on your own before · ' + gen.title &&
      JSON.stringify((await store(r8.page)).solved) === JSON.stringify(['u-1']), await sub(r8.page));
    await r8.ctx.close();

    const r5 = await open(browser, { tag: 'reload-bad', save: save('w9-01', [s0]) });
    check('a save of an unknown puzzle starts a bot game instead', (await txt(r5.page, '#mode-label')) === 'Medium bot' && (await saved(r5.page)).mode === 'bot');
    await r5.ctx.close();
    const r6 = await open(browser, { tag: 'reload-mismatch', save: save('w2-06', [start('w2-01')]) });
    check('…and so does a puzzle save whose start is not the puzzle\'s', (await saved(r6.page)).mode === 'bot');
    await r6.ctx.close();
  });

  await step('Fresh puzzle: a real search in its own Worker, kept under "Your puzzles" and started; and when it gives up', async () => {
    // the real search in its Worker, with its seed fixed so that every run finds the same puzzle: seed 5's is a Charge that
    // promotes (Charge d3–d1=Q#), so the promotion picker is part of it
    const { ctx, page } = await open(browser, { tag: 'fresh', init: () => {
      const send = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (m) { if (m && m.op === 'puzzle') m = Object.assign({}, m, { opts: Object.assign({}, m.opts, { seed: 5 }) }); send.call(this, m); };
    } });
    await openPane(page);
    await page.click('#pz-fresh');
    check('a progress note while it searches', (await txt(page, '#pz-gen')) === 'Looking for a win in 1 in the bot’s games… this can take a few seconds.' &&
      (await page.getAttribute('#pz-fresh', 'aria-disabled')) === 'true', await txt(page, '#pz-gen'));
    await page.waitForFunction(() => document.getElementById('dlg-mode').hidden, null, { timeout: 30000 });
    const st = await store(page);
    check('kept under your puzzles as u-1, a win in 1', st && st.mine.length === 1 && st.mine[0].id === 'u-1' && st.mine[0].n === 1, st);
    check('…and started', (await txt(page, '#mode-label')) === 'Your puzzle 1' && / to move and win in 1$/.test(await msg(page)) && (await sub(page)) === st.mine[0].title,
      [await txt(page, '#mode-label'), await msg(page)]);
    check('its title and solution use a power', /^(Mate|Win) in 1: /.test(st.mine[0].title) && /^(Charge|Leap|Convert|Cannon|Pierce|Revive) /.test(st.mine[0].sol[0]), st.mine[0]);
    const sv = await saved(page);
    check('the save carries the generated puzzle whole', sv.puzzle.id === 'u-1' && sv.puzzle.data && sv.puzzle.data.st === st.mine[0].st);
    await openPane(page);
    check('"Your puzzles" lists it', (await label(page, '#pz-t-u-1')) === 'Your puzzles, puzzle 1: ' + st.mine[0].title && !(await visible(page, '#pz-mine-none')) &&
      (await page.getAttribute('#pz-t-u-1', 'aria-current')) === 'true');
    check('the progress counts only the 30', (await txt(page, '#pz-progress')) === '0 of 30 solved');
    await page.keyboard.press('Escape');
    const s = E.decode(st.mine[0].st);
    await play(page, byNote(s, st.mine[0].sol[0]));
    await waitMsg(page, /^Solved — /);
    check('solving it ticks it', (await store(page)).solved.includes('u-1') && (await sub(page)) === st.mine[0].title, await sub(page));
    await ctx.close();

    // the search gives up (its time cut to 1 ms on the way to the Worker)
    const g = await open(browser, { tag: 'fresh-none', init: () => {
      const send = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (m) { if (m && m.op === 'puzzle') m = Object.assign({}, m, { opts: Object.assign({}, m.opts, { timeMs: 1 }) }); send.call(this, m); };
    } });
    await openPane(g.page);
    await g.page.click('#pz-fresh');
    await g.page.waitForFunction(() => /^No puzzle/.test(document.getElementById('pz-gen').textContent), null, { timeout: 20000 });
    check('a friendly message when nothing turns up', (await txt(g.page, '#pz-gen')) === 'No puzzle turned up this time. Try again: each search plays new games.' &&
      (await g.page.getAttribute('#pz-fresh', 'aria-disabled')) === 'false' && await visible(g.page, '#dlg-mode') && (await g.page.locator('#pz-mine button').count()) === 0);
    await g.ctx.close();
  });

  await step('Fresh puzzle in turn once 20 are kept: puzzles 21, 22 and 23 ask for a win in 1, 2 and 1, through reloads and a search that gives up', async () => {
    // 20 kept already, u-1…u-20 in turn from a win in 1, so the newest is a win in 2. The test answers the search with a
    // curated puzzle of the length asked (or with nothing), so no real search runs.
    const pick = (n, k) => { const q = PUZZLES.filter((p) => p.id.startsWith('w' + n + '-'))[k % 12]; return { n, st: q.st, sol: q.sol, title: q.title, hint: q.hint }; };
    const mine = [];
    for (let k = 1; k <= 20; k++) mine.push(Object.assign({ id: 'u-' + k }, pick(2 - (k % 2), k)));
    const { ctx, page } = await open(browser, { tag: 'fresh-turn', store: { v: 1, solved: [], mine }, initArg: { 1: pick(1, 0), 2: pick(2, 0) }, init: (fix) => {
      const send = Worker.prototype.postMessage;
      window.pzAsked = [];
      Worker.prototype.postMessage = function (m) {
        if (!m || m.op !== 'puzzle') { send.call(this, m); return; }
        window.pzAsked.push(m.opts.n);
        window.pzAnswer = (ok) => this.dispatchEvent(new MessageEvent('message', { data: { id: m.id, a: ok ? fix[m.opts.n] : null } }));
      };
    } });
    const ids = async () => (await store(page)).mine.map((p) => p.id + ':' + p.n).join(' ');
    const newest = (k) => Array.from({ length: 20 }, (x, i) => 'u-' + (k - 19 + i) + ':' + (2 - ((k - 19 + i) % 2))).join(' ');
    const fresh = async (n) => {
      await page.click('#pz-fresh');
      return (await txt(page, '#pz-gen')) === 'Looking for a win in ' + n + ' in the bot’s games… this can take a few seconds.';
    };
    for (const [k, n] of [[21, 1], [22, 2], [23, 1]]) {
      if (k > 21) { await page.reload(); await page.waitForSelector('#sq-e2'); }
      await openPane(page);
      const said = [await fresh(n)];
      if (k === 22) {
        await page.evaluate(() => window.pzAnswer(false));
        await page.waitForFunction(() => /^No puzzle/.test(document.getElementById('pz-gen').textContent));
        check('a search that gives up keeps the 20 as they were', (await ids()) === newest(21), await ids());
        said.push(await fresh(n));
      }
      await page.evaluate(() => window.pzAnswer(true));
      await page.waitForFunction(() => document.getElementById('dlg-mode').hidden);
      const asked = await page.evaluate(() => window.pzAsked);
      check('puzzle ' + k + ': a win in ' + n + ' is asked for' + (k === 22 ? ', again after the search gave up' : ''),
        said.every(Boolean) && JSON.stringify(asked) === JSON.stringify(said.map(() => n)), asked);
      check('…kept as u-' + k + ', with only the newest 20', (await ids()) === newest(k), await ids());
      check('…and started', (await txt(page, '#mode-label')) === 'Your puzzle 20' && new RegExp(' to move and win in ' + n + '$').test(await msg(page)),
        [await txt(page, '#mode-label'), await msg(page)]);
    }
    await ctx.close();
  });

  await step('Phones at 360 px in both themes: the five choices, the tiles and a puzzle fit, 44 px targets, readable', async () => {
    for (const theme of ['dark', 'light']) {
      const { ctx, page } = await open(browser, { viewport: { width: 360, height: 740 }, theme, tag: 'phone-' + theme, store: { v: 1, solved: ['w1-02'], mine: [] } });
      await openPane(page);
      const m = await page.evaluate(() => {
        const r = (e) => e.getBoundingClientRect();
        const tiles = [...document.querySelectorAll('.pz-tile')].map(r);
        const dlg = document.querySelector('#dlg-mode .dialog');
        return { sw: document.documentElement.scrollWidth, dsw: dlg.scrollWidth - dlg.clientWidth, choices: [...document.querySelectorAll('.mode-opt')].map((e) => Math.round(r(e).height)),
          names: [...document.querySelectorAll('.mode-opt .mo-t')].every((e) => e.scrollWidth <= e.clientWidth + 1),
          minW: Math.min(...tiles.map((t) => t.width)), minH: Math.min(...tiles.map((t) => t.height)), right: Math.max(...tiles.map((t) => t.right)),
          cut: [...document.querySelectorAll('.pz-tile')].filter((e) => {
            const n = e.querySelector('.tt'), t = e.querySelector('.tk'), a = r(n), b = r(e), k = t && r(t);
            return n.scrollWidth > n.clientWidth + 1 || a.right > b.right || a.top < b.top || a.bottom > b.bottom || (k && a.right > k.left && a.top < k.bottom);
          }).map((e) => e.id),
          small: [...document.querySelectorAll('#pane-puzzle *')].filter((e) => e.offsetParent && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 13).length };
      });
      check(theme + ': no sideways scroll, in the page or the dialog', m.sw <= 360 && m.dsw <= 0, m);
      check(theme + ': five choices of 44 px or more, their names whole', m.choices.length === 5 && m.choices.every((h) => h >= 44) && m.names, m);
      check(theme + ': tiles at least 44 px each way, inside the screen', m.minW >= 44 && m.minH >= 44 && m.right <= 360, m);
      check(theme + ': no text under 13 px', m.small === 0, m.small);
      check(theme + ': every name fits its tile, clear of a solved one\'s tick', m.cut.length === 0, m.cut);
      for (const id of ['w1-01', 'w1-02']) {
        const c = await contrastOf(page, '#pz-t-' + id);
        check(theme + ': tile ' + id + (id === 'w1-02' ? ' (solved)' : '') + ' reads well (contrast ' + c.toFixed(1) + ')', c >= 4.5);
      }
      await page.screenshot({ path: path.join(SHOTS, 'puzzles-pane-360-' + theme + '.png') });
      await startTile(page, 'w2-06');
      await page.click('#pz-hint');
      await waitMsg(page, 'Try the queen on h4');
      const b = await page.evaluate(() => {
        const r = (e) => e.getBoundingClientRect();
        const btns = [...document.querySelectorAll('#pz-bar button')].filter((x) => x.offsetParent).map(r);
        return { sw: document.documentElement.scrollWidth, n: btns.length, minH: Math.min(...btns.map((x) => x.height)), minW: Math.min(...btns.map((x) => x.width)), right: Math.max(...btns.map((x) => x.right)),
          status: r(document.getElementById('status')).right };
      });
      check(theme + ': in a puzzle no sideways scroll, its four buttons 44 px and on screen', b.sw <= 360 && b.n === 4 && b.minH >= 44 && b.minW >= 44 && b.right <= 360 && b.status <= 360, b);
      for (const id of ['pz-hint', 'pz-next']) {
        const c = await contrastOf(page, '#' + id);
        check(theme + ': ' + id + ' reads well (contrast ' + c.toFixed(1) + ')', c >= 4.5);
      }
      await page.screenshot({ path: path.join(SHOTS, 'puzzles-play-360-' + theme + '.png'), fullPage: true });
      await ctx.close();
    }
  });

  await step('Leaving puzzles: the bot plays again (its Worker protocol unchanged)', async () => {
    const { ctx, page } = await open(browser, { tag: 'back' });
    await startTile(page, 'w1-01');
    await page.click('#btn-mode');
    await page.click('#mo-bot');
    await page.click('#start-bot');
    check('the header and buttons are the bot game\'s again', (await txt(page, '#mode-label')) === 'Medium bot' && await visible(page, '#btn-undo') && await visible(page, '#btn-resign') &&
      (await label(page, '#btn-new')) === 'New game' && !(await visible(page, '#pz-bar')));
    await play(page, { t: 'move', from: E.sq('e2'), to: E.sq('e4') });
    await page.waitForFunction(() => document.getElementById('st-msg').textContent === 'Your move', null, { timeout: 15000 });
    const sv = await saved(page);
    check('the bot replied; the save has no puzzle', sv.history.length === 3 && sv.mode === 'bot' && !('puzzle' in sv));
    await ctx.close();

    // a wrong move waiting to be taken back belongs to the puzzle: a game started in those 800 ms plays at once
    const w = await open(browser, { tag: 'back-wrong' });
    await startTile(w.page, 'w1-01');
    await play(w.page, { t: 'move', from: E.sq('a2'), to: E.sq('a3') });
    await waitMsg(w.page, WRONG);
    await w.page.evaluate(() => { // all in one go, well inside the 800 ms
      const c = (id) => document.getElementById(id).click();
      c('btn-mode'); c('mo-bot'); c('start-bot');
      if (!document.getElementById('dlg-confirm').hidden) c('dc-ok');
    });
    await w.page.waitForTimeout(1200);
    check('a bot game started while a wrong move waited: its board is open, the move taken back with the puzzle',
      await w.page.evaluate(() => !document.getElementById('board').classList.contains('locked') && document.querySelectorAll('#hit .sq.own').length === 16) &&
      (await msg(w.page)) === 'Your move' && (await saved(w.page)).history.length === 1, await msg(w.page));
    await play(w.page, { t: 'move', from: E.sq('e2'), to: E.sq('e4') });
    await w.page.waitForFunction(() => document.getElementById('st-msg').textContent === 'Your move', null, { timeout: 15000 });
    check('…and the first move plays', (await saved(w.page)).history.length === 3);
    await w.ctx.close();
  });

  check('no page errors', errors.length === 0, errors);
  await browser.close();
  console.log(`\n${passes} passed, ${failures} failed (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  process.exit(failures ? 1 : 0);
})();
