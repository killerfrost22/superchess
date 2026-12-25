// The story through the real page (SPEC §3 "Story"): the ways in (Learn beside the title, the mode dialog's Story pane, the
// button above the rules) and that it never starts by itself, every part played to its end by following the words on the
// screen, a wrong action said and taken back, White's own actions, Skip, Leave and the game that comes back (a bot game, a
// timed one, a puzzle), reloads, the last button's two endings, starting another game from the story, Back over a dialog in
// it, the keyboard, what screen readers get, and phones, a landscape phone and a wide screen in both themes: each part's words,
// board and next step on the first screen, the board still while a move is made, 44 px targets, readable.
// Run: node tests/story-page.js   (exits non-zero on any failure)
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
const STUB = () => { window.claude = { use: async () => null }; };
const UI = fs.readFileSync(path.resolve(__dirname, '../ui.html'), 'utf8');
const STORY = new Function(/\/\*story:start\*\/([\s\S]*?)\/\*story:end\*\//.exec(UI)[1] + '\nreturn STORY;')();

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
async function open(browser, o = {}) {
  const ctx = await browser.newContext({ viewport: o.viewport || { width: 1280, height: 800 }, deviceScaleFactor: 1, hasTouch: !!o.touch, reducedMotion: o.motion ? 'no-preference' : 'reduce' });
  ctx.setDefaultTimeout(10000);
  await ctx.addInitScript(SEEN_INTRO);
  await ctx.addInitScript(STUB);
  if (o.theme) await ctx.addInitScript({ content: 'try { if (!localStorage.getItem("powerchess.theme")) localStorage.setItem("powerchess.theme", ' + JSON.stringify(o.theme) + '); } catch (e) {}' });
  if (o.save) await ctx.addInitScript({ content: 'if (location.protocol === "file:" && !localStorage.getItem(' + JSON.stringify(KEY) + ')) localStorage.setItem(' + JSON.stringify(KEY) + ', ' + JSON.stringify(JSON.stringify(o.save)) + ');' });
  const page = await ctx.newPage();
  const tag = o.tag || 'page';
  page.on('console', (m) => { if (m.type() === 'error') errors.push(tag + ' console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push(tag + ' pageerror: ' + e.message));
  await page.goto(URL);
  await page.waitForSelector('#sq-e2');
  return { ctx, page };
}
const txt = (page, sel) => page.evaluate((s) => document.querySelector(s).textContent, sel);
const msg = (page) => txt(page, '#st-msg');
const say = (page) => txt(page, '#sy-say');
const saved = (page) => page.evaluate((k) => JSON.parse(sessionStorage.getItem(k)), KEY);
const visible = (page, sel) => page.isVisible(sel);
const focused = (page) => page.evaluate(() => document.activeElement.id);
const on = (page, q) => page.getAttribute('#sq-' + q, 'aria-label');
const until = async (page, fn, arg, ms) => { try { await page.waitForFunction(fn, arg, { timeout: ms || 5000 }); return true; } catch (e) { return false; } };
const waitMsg = (page, want, ms) => until(page, (w) => document.getElementById('st-msg').textContent === w, want, ms);
const waitSay = (page, want) => until(page, (w) => document.getElementById('sy-say').textContent === w, want);
const cue = (page) => page.evaluate(() => [...document.querySelectorAll('#bg i')].map((e, i) => (e.classList.contains('cue') ? document.querySelectorAll('#hit .sq')[i].id.slice(3) : '')).filter(Boolean).join());
async function openPart(page, i) {
  await page.click('#btn-mode');
  if (!(await visible(page, '#pane-story'))) await page.click('#mo-story');
  await page.click('#sy-p-' + STORY[i].id);
}
const PN = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
/* follows one part as a player does, by what the status line says; checks the words, the ring on the next square and the
   lesson of each beat. `at` runs after each step with its name. Ends on the part's last lesson. */
async function follow(page, p, at) {
  let words = '';
  const seen = [];
  const good = [];
  const see = async (n) => { if (at) await at(n); };
  for (const [k, b] of p.beats.entries()) {
    words = b.say || words;
    if (b.play) { // White answers by itself
      const next = p.beats[k + 1];
      good.push(await waitSay(page, next.say || words));
      continue;
    }
    good.push((await waitSay(page, words)) || 'words: ' + await say(page));
    if (b.want) {
      const w = b.want;
      const first = await msg(page);
      seen.push(first);
      good.push(new RegExp('^Select your (pawn|knight|bishop|rook|queen|king) on ' + w.from + '\\.$').test(first) || first);
      good.push((await cue(page)) === w.from || 'ring ' + await cue(page));
      await see('select');
      await page.click('#sq-' + w.from);
      if (w.t !== 'move') {
        const pow = E.POWERS.find((x) => x.t === w.t).name;
        good.push((await msg(page)) === 'Press Use ' + pow + '.' || await msg(page));
        good.push(!(await page.isDisabled('#btn-use')) || 'the button is off');
        await see('use');
        await page.click('#btn-use');
      }
      good.push((await msg(page)) === b.ask || await msg(page));
      good.push((await cue(page)) === (w.to || '') || 'ring ' + await cue(page));
      await see('choose');
      await page.click('#sq-' + (w.to || await page.evaluate(() => document.querySelector('#hit .sq.pt').id.slice(3))));
    } else {
      good.push((await waitMsg(page, b.tip)) || 'lesson: ' + await msg(page));
      good.push(await visible(page, '#sy-next') || 'no button');
      await see('lesson');
      if (k < p.beats.length - 1) await page.click('#sy-next');
    }
  }
  const bad = good.filter((x) => x !== true);
  check('part "' + p.name + '" plays to its end by following its words', bad.length === 0, bad);
}
async function playE4(page) {
  await page.click('#sq-e2');
  await page.click('#sq-e4');
  return waitMsg(page, 'Your move', 15000);
}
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

  await step('The ways in, and that it never starts by itself', async () => {
    const { ctx, page } = await open(browser, { tag: 'ways' });
    check('the page opens on the board, with no story', !(await visible(page, '#story')) && (await msg(page)) === 'Your move' && (await saved(page)).mode === 'bot');
    check('Learn stands beside the title, marked as new', await visible(page, '#btn-learn') && (await page.getAttribute('#btn-learn', 'aria-label')) === 'Learn the powers in a story' &&
      await page.evaluate(() => document.getElementById('btn-learn').classList.contains('new')));
    await page.click('#btn-mode');
    await page.click('#mo-story');
    const tiles = await page.evaluate(() => [...document.querySelectorAll('#sy-parts button')].map((b) => b.getAttribute('aria-label')));
    check('the mode dialog has a Story pane, a tile for each part', (await txt(page, '#sy-start')) === 'Start the story' && tiles.length === STORY.length && tiles[1] === 'Part 2: The spark', tiles);
    check('no game options there', !(await visible(page, '#game-opts')));
    await page.click('#sy-start');
    check('Start opens part 1', !(await visible(page, '#dlg-mode')) && (await txt(page, '#sy-k')) === 'Part 1 of 10' && (await txt(page, '#sy-name')) === 'The two queens');
    check('the header says so, and Undo, Resign and Learn are away', (await txt(page, '#mode-label')) === 'Story · 1 of 10' && !(await visible(page, '#btn-undo')) && !(await visible(page, '#btn-resign')) && !(await visible(page, '#btn-learn')));
    check('Black is at the bottom, and its queen on e4 has the focus', (await page.getAttribute('#board', 'data-orient')) === 'b' && (await focused(page)) === 'sq-e4', await focused(page));
    await page.click('#sy-leave');
    check('Leave goes back to the board, focus on it', !(await visible(page, '#story')) && (await msg(page)) === 'Your move' && /^sq-/.test(await focused(page)), await focused(page));
    await page.click('#btn-learn-guide');
    check('the button above the rules opens it too, at the top of the page', await visible(page, '#story') && (await page.evaluate(() => window.scrollY)) === 0);
    await ctx.close();
  });

  await step('All ten parts, one after the other, over a bot game that comes back', async () => {
    const { ctx, page } = await open(browser, { tag: 'all' });
    check('a bot game is under way', await playE4(page));
    const game = (await saved(page)).history;
    await page.click('#btn-learn');
    check('no question asked: the game is kept', !(await visible(page, '#dlg-confirm')) && JSON.stringify((await saved(page)).story.kept.history) === JSON.stringify(game));
    for (const [i, p] of STORY.entries()) {
      check((i + 1) + ': its number and name', (await txt(page, '#sy-k')) === 'Part ' + (i + 1) + ' of 10' && (await txt(page, '#sy-name')) === p.name, await txt(page, '#sy-title'));
      check((i + 1) + ': the other side\'s panel shows only where its power counts', !p.foe === !(await page.evaluate(() => document.getElementById('play').classList.contains('foe'))));
      await follow(page, p);
      if (p.id === 'spark') check('the meter is full', (await page.getAttribute('#panel-bottom .meter', 'aria-valuenow')) === '10');
      if (p.id === 'revive') check('a knight came back', /black knight/.test(await page.evaluate(() => [...document.querySelectorAll('#hit .sq')].map((e) => e.getAttribute('aria-label')).join())));
      if (p.id === 'queen') check('the queen came back', /black queen/.test(await page.evaluate(() => [...document.querySelectorAll('#hit .sq')].map((e) => e.getAttribute('aria-label')).join())));
      if (p.id === 'white') check('the white rook stands on f1, and White\'s meter is empty', /white rook/.test(await on(page, 'f1')) && (await page.getAttribute('#panel-top .meter', 'aria-valuenow')) === '0');
      if (p.id === 'cannon') check('no Skip in the last part', !(await visible(page, '#sy-skip')));
      if (i < STORY.length - 1) await page.click('#sy-next');
    }
    check('the last button leads back to the game', (await txt(page, '#sy-next')) === 'Back to your game', await txt(page, '#sy-next'));
    await page.click('#sy-next');
    const s = await saved(page);
    check('the bot game is on the board again, as it was', s.mode === 'bot' && JSON.stringify(s.history) === JSON.stringify(game) && (await msg(page)) === 'Your move' && !(await visible(page, '#dlg-mode')), s.mode);
    check('all parts are marked as seen, and Learn is no longer new', s.settings.story === 10 && !(await page.evaluate(() => document.getElementById('btn-learn').classList.contains('new'))));
    await page.click('#btn-mode');
    await page.click('#mo-story');
    check('the pane ticks them and offers to play it again', (await page.locator('#sy-parts .tk').count()) === 10 && (await txt(page, '#sy-start')) === 'Play it again' && (await page.getAttribute('#sy-p-spark', 'aria-label')) === 'Part 2: The spark, seen');
    await page.keyboard.press('Escape');
    await page.click('#btn-learn');
    check('Learn starts it over', (await txt(page, '#sy-k')) === 'Part 1 of 10');
    await ctx.close();
  });

  await step('With no game under way, the end leads to one', async () => {
    const { ctx, page } = await open(browser, { tag: 'end' });
    await openPart(page, 9);
    await follow(page, STORY[9]);
    check('the last words hand over to a normal game', /every power from the first move/.test(await msg(page)) && (await txt(page, '#sy-next')) === 'Play a game', await msg(page));
    await page.click('#sy-next');
    check('the mode dialog opens on the bot, to pick a level and a side', !(await visible(page, '#story')) && await visible(page, '#dlg-mode') && await visible(page, '#pane-bot') && (await focused(page)) === 'mo-bot', await focused(page));
    await page.click('#start-bot');
    check('and Start game starts one, asking nothing', !(await visible(page, '#dlg-confirm')) && (await txt(page, '#mode-label')) === 'Medium bot' && (await msg(page)) === 'Your move' && (await saved(page)).history.length === 1);
    check('with White\'s and Black\'s pieces all there', (await page.locator('#pieces .pc').count()) === 32);
    await ctx.close();
  });

  await step('A wrong action is said, taken back, and the step asked for again', async () => {
    const { ctx, page } = await open(browser, { tag: 'wrong' });
    await openPart(page, 4);
    await page.click('#sq-f6');
    await page.click('#sq-e5');
    check('taking the guarded pawn: why not', (await msg(page)) === 'Take it, and the other pawn takes your bishop.', await msg(page));
    await page.click('#sq-e8');
    check('the board waits meanwhile', (await page.locator('#hit .sq.mv').count()) === 0);
    check('then it is taken back', await waitMsg(page, 'Take it, and the other pawn takes your bishop. Select your bishop on f6.') && /black bishop/.test(await on(page, 'f6')) && /white pawn/.test(await on(page, 'e5')), await msg(page));
    await page.click('#sq-e8');
    await page.click('#sq-d7');
    check('any other move: "Not this time."', (await msg(page)) === 'Not this time.', await msg(page));
    check('taken back too, the king and the meter as before', await waitMsg(page, 'Not this time. Select your bishop on f6.') && /black king/.test(await on(page, 'e8')) && (await page.getAttribute('#panel-bottom .meter', 'aria-valuenow')) === '5', await msg(page));
    await page.click('#sq-c7');
    check('another piece may be picked; the words still name the right one', (await msg(page)) === 'Not this time. Select your bishop on f6.' && (await cue(page)) === 'f6');
    await ctx.close();
    const n = await open(browser, { tag: 'right-after' });
    await openPart(n.page, 4);
    await n.page.click('#sq-e8'); await n.page.click('#sq-e7');
    await waitMsg(n.page, 'Not this time. Select your bishop on f6.');
    await n.page.click('#sq-f6'); await n.page.click('#btn-use'); await n.page.click('#sq-e5');
    check('the right one then goes on', await waitMsg(n.page, STORY[4].beats[1].tip) && /black pawn/.test(await on(n.page, 'e5')), await msg(n.page));
    await n.page.click('#sq-f6');
    check('a tap on the board under a lesson points to the button', (await msg(n.page)) === 'Press Continue', await msg(n.page));
    await n.ctx.close();
  });

  await step('Skip, reloads, and starting a part again', async () => {
    const { ctx, page } = await open(browser, { tag: 'skip' });
    await page.click('#btn-learn');
    await page.click('#sy-skip');
    await page.click('#sy-skip');
    check('Skip goes to the next part and keeps the focus', (await txt(page, '#sy-k')) === 'Part 3 of 10' && (await focused(page)) === 'sy-skip', await focused(page));
    await page.click('#sq-d8'); await page.click('#btn-use'); await page.click('#sq-c8');
    await waitMsg(page, STORY[2].beats[1].tip);
    await page.reload();
    await page.waitForSelector('#sq-e2');
    check('a reload stays in the story, at the start of the part', (await txt(page, '#sy-k')) === 'Part 3 of 10' && (await msg(page)) === 'Select your king on d8.', await msg(page));
    await page.click('#sq-d8');
    await page.click('#btn-new');
    check('the header\'s Retry starts the part again', (await msg(page)) === 'Select your king on d8.' && (await page.getAttribute('#btn-new', 'aria-label')) === 'Start this part again');
    // White's action still to come at the reload
    await openPart(page, 0);
    await page.click('#sq-e4'); await page.click('#sq-e8');
    await page.reload();
    await page.waitForSelector('#sq-e2');
    check('a reload while White is to answer starts the part again', (await txt(page, '#sy-k')) === 'Part 1 of 10' && (await msg(page)) === 'Select your queen on e4.');
    await page.click('#sq-e4'); await page.click('#sq-e8');
    await page.click('#sy-leave');
    await page.waitForTimeout(900);
    check('left while White is to answer: nothing moves in the game after', (await msg(page)) === 'Your move' && (await saved(page)).history.length === 1);
    await page.click('#btn-learn');
    check('Learn goes on with the first part not seen', (await txt(page, '#sy-k')) === 'Part 3 of 10', await txt(page, '#sy-k'));
    await ctx.close();
    // a bad save
    for (const [n, story] of [['a part that isn\'t there', { i: 99 }], ['no part', null], ['a bad kept game', { i: 1, kept: { mode: 'bot', history: ['x'] } }]]) {
      const o = await open(browser, { tag: 'bad', save: { v: 2, mode: 'story', settings: { story: 4 }, history: [], story } });
      if (await visible(o.page, '#story')) await o.page.click('#sy-leave');
      check('a save with ' + n + ': a fresh game', (await msg(o.page)) === 'Your move' && (await saved(o.page)).mode === 'bot', await msg(o.page));
      await o.ctx.close();
    }
  });

  await step('What comes back: a timed game with its clocks, a puzzle, two players', async () => {
    const t = await open(browser, { tag: 'timed' });
    await t.page.click('#btn-mode');
    await t.page.click('#mo-local');
    await t.page.click('#game-opts label:has(input[name=clock][value="3+2"])');
    await t.page.click('#start-local');
    await t.page.click('#sq-e2'); await t.page.click('#sq-e4');
    await t.page.click('#btn-learn');
    const kept = (await saved(t.page)).story.kept.clock;
    await t.page.waitForTimeout(1500);
    await t.page.reload();
    await t.page.waitForSelector('#sq-e2');
    await t.page.click('#sy-leave');
    const now = (await saved(t.page)).clock;
    check('the clocks waited, over a reload too', kept.b - now.b < 700 && kept.w === now.w && (await visible(t.page, '#panel-top .clock')), [kept, now]);
    await t.ctx.close();
    const p = await open(browser, { tag: 'puzzle' });
    await p.page.click('#btn-mode');
    await p.page.click('#mo-puzzle');
    await p.page.click('#pz-t-w1-03');
    await p.page.click('#btn-learn');
    await p.page.click('#sy-leave');
    check('a puzzle', (await txt(p.page, '#mode-label')) === 'Puzzle 3 · Win in 1' && await visible(p.page, '#pz-bar'), await txt(p.page, '#mode-label'));
    await p.page.click('#btn-learn');
    await p.page.click('#btn-mode');
    await p.page.click('#mo-local');
    await p.page.click('#start-local');
    check('a game started from the story takes its place', !(await visible(p.page, '#story')) && (await txt(p.page, '#mode-label')) === 'Two players' && (await msg(p.page)) === 'White to move', await msg(p.page));
    await p.page.click('#sq-e2'); await p.page.click('#sq-e4');
    await p.page.click('#btn-learn');
    await p.page.click('#btn-mode');
    await p.page.click('#mo-bot');
    await p.page.click('#start-bot');
    check('…asking first when a game is waiting behind it', await visible(p.page, '#dlg-confirm') && (await txt(p.page, '#dc-title')) === 'Replace the current game?');
    await p.page.click('#dc-cancel');
    check('Cancel stays in the story', await visible(p.page, '#story'));
    await p.ctx.close();
  });

  await step('Keyboard, focus and what screen readers get', async () => {
    const { ctx, page } = await open(browser, { tag: 'keys' });
    await page.focus('#btn-learn');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter'); // the queen on e4 has the focus
    check('Enter selects the piece the story asks for', (await msg(page)) === 'Take the white queen on e8.');
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    check('arrows and Enter take the queen', await waitMsg(page, STORY[0].beats[2].tip), await msg(page));
    await page.focus('#sy-next');
    await page.keyboard.press('Enter');
    check('after Continue the focus is on the next piece', (await focused(page)) === 'sq-f8', await focused(page));
    const a = await page.evaluate(() => {
      const s = document.getElementById('story');
      return { heads: [...document.querySelectorAll('h1, h2')].filter((h) => h.offsetParent).slice(0, 2).map((h) => h.textContent), live: document.getElementById('sy-say').getAttribute('aria-live'),
        twice: [...s.querySelectorAll('.sy-size')].every((e) => e.getAttribute('aria-hidden') === 'true' && getComputedStyle(e).visibility === 'hidden'), name: s.getAttribute('aria-labelledby') };
    });
    check('the part is the first heading after the page\'s, its words a live region, said once', a.heads[0] === 'Power Chess' && a.heads[1] === 'Part 2 of 10The spark' && a.live === 'polite' && a.twice && a.name === 'sy-title', a);
    await ctx.close();
  });

  await step('Back over a dialog in the story closes the dialog', async () => {
    const { ctx, page } = await open(browser, { tag: 'back', viewport: { width: 844, height: 390 } });
    await page.click('#btn-mode');
    await page.click('#mo-story');
    await page.click('#sy-start');
    await page.click('#btn-mode');
    await until(page, () => !!(history.state && history.state.over));
    await page.goBack();
    check('the dialog is closed, the story still there', await until(page, () => document.getElementById('dlg-mode').hidden) && await visible(page, '#story') && page.url() === URL, page.url());
    await ctx.close();
  });

  await step('Phones, a landscape phone and wide screens: everything a part needs on the first screen', async () => {
    for (const [w, h, theme] of [[360, 640, 'dark'], [390, 664, 'light'], [390, 844, 'dark'], [500, 664, 'dark'], [768, 954, 'light'], [844, 390, 'dark'], [1000, 700, 'dark'], [1280, 800, 'light']]) {
      const { ctx, page } = await open(browser, { viewport: { width: w, height: h }, theme, touch: w < 800, tag: w + 'x' + h });
      const n = w + 'x' + h + ' ' + theme + ': ';
      const stacked = w < 960 && !(w > h && h <= 540);
      if (stacked) {
        const L = await page.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); const a = r('.brand h1'), b = r('#btn-learn'), c = r('#btn-theme'); return { w: b.width, h: b.height, row: Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2), gap: b.left - a.right, right: c.right, next: c.left - b.right, sw: document.documentElement.scrollWidth }; });
        check(n + 'Learn is on the title\'s row, clear of its neighbours, 44 px', L.w >= 44 && L.h >= 44 && L.row <= 3 && L.gap >= 0 && L.next >= 0 && L.right <= w && L.sw <= w, L);
        await page.screenshot({ path: path.join(SHOTS, 'story-home-' + w + 'x' + h + '.png') });
      }
      const look = () => page.evaluate(() => {
        const r = (s) => { const e = document.querySelector(s); return e && e.offsetParent !== null ? e.getBoundingClientRect() : null; };
        const small = [...document.querySelectorAll('#story button, #status button, #btn-use')].filter((e) => e.offsetParent).filter((e) => { const q = e.getBoundingClientRect(); return q.width < 44 || q.height < 44; }).map((e) => e.id);
        const s = r('#sy-say'), c = r('#story'), b = r('#board'), t = r('#status'), u = r('#btn-use'), m = r('#st-msg'), x = r('#sy-next');
        const cut = [...document.querySelectorAll('.board-col .panel .nm, .board-col .panel .pn, #sy-title, #sy-title span')].filter((e) => e.offsetParent && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').map((e) => e.textContent);
        const over = (p, q) => p && q && p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1;
        return { sw: document.documentElement.scrollWidth, cut, small, top: Math.round(b.top), bw: Math.round(b.width), end: Math.round(Math.max(b.bottom, t.bottom, c.bottom, u ? u.bottom : 0)), sayIn: s.bottom <= c.bottom && s.top >= c.top,
          clash: [over(c, b) && 'words/board', over(t, b) && 'status/board', over(t, c) && 'status/words', x && over(m, x) && 'lesson/button', u && over(u, t) && 'button/status'].filter(Boolean),
          fonts: [...document.querySelectorAll('#story *, #status *')].filter((e) => e.offsetParent && [...e.childNodes].some((k) => k.nodeType === 3 && k.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 13).length };
      });
      const bad = [];
      let worst = 0, least = 1e9;
      for (const i of [0, 3, 4, 8, 9]) {
        await openPart0(page, i);
        let top = -1;
        await follow(page, STORY[i], async (at) => {
          const m = await look();
          worst = Math.max(worst, m.end); least = Math.min(least, m.bw);
          if (m.sw > w || m.cut.length || m.small.length || m.clash.length || !m.sayIn || m.fonts || m.end > h + 1) bad.push([STORY[i].id, at, m]);
          // the board stays where it is from the first tap to the last
          if (at === 'select') top = m.top;
          else if ((at === 'use' || at === 'choose') && m.top !== top) bad.push([STORY[i].id, at, 'the board moved', top, m.top]);
          if ((i === 0 || i === 4 || i === 8) && (at === 'select' || at === 'use' || at === 'lesson')) await page.screenshot({ path: path.join(SHOTS, 'story-' + (i + 1) + '-' + at + '-' + w + 'x' + h + '.png') });
        });
      }
      check(n + 'words, board and next step on the first screen, nothing cut or overlapping, targets 44 px (lowest edge ' + worst + ', board ' + least + ')', bad.length === 0, bad.slice(0, 3));
      check(n + 'the board is big enough to tap (squares of 32 px or more)', least / 8 >= 32, least);
      for (const sel of ['#sy-k', '#sy-name', '#sy-say', '#st-msg', '#sy-next']) {
        const c = await contrastOf(page, sel);
        if (sel !== '#sy-next' && c < 4.5) check(n + sel + ' reads well', false, c.toFixed(1));
      }
      await ctx.close();
    }
  });

  await step('With motion: White\'s Revive and Cannon play their effects', async () => {
    const { ctx, page } = await open(browser, { tag: 'motion', motion: true, viewport: { width: 390, height: 664 } });
    await openPart0(page, 8);
    await page.click('#sq-d8');
    await page.click('#sq-d1');
    check('the ring of light, then the rook', await until(page, () => document.querySelector('#fx .fx-cv, #fx .fx-land')) && await waitSay(page, STORY[8].beats[2].say) && /white rook/.test(await on(page, 'f1')), await say(page));
    await openPart0(page, 9);
    await page.click('#sy-next');
    check('the beam, then the bishop is gone', await until(page, () => document.querySelector('#fx .fx-beam')) && await waitSay(page, STORY[9].beats[2].say) && /empty/.test(await on(page, 'e5')), await say(page));
    await ctx.close();
  });

  check('no page errors', errors.length === 0, errors);
  await browser.close();
  console.log(`\n${passes} passed, ${failures} failed (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  process.exit(failures ? 1 : 0);
})();
// a part from anywhere: phones have no mode button in the story, so by the save (as a reload would find it)
async function openPart0(page, i) {
  await page.evaluate(([k, n]) => {
    const d = JSON.parse(sessionStorage.getItem(k));
    d.mode = 'story'; d.history = []; d.story = { i: n, kept: null };
    sessionStorage.setItem(k, JSON.stringify(d));
  }, [KEY, i]);
  await page.reload();
  await page.waitForSelector('#sq-e2');
}
