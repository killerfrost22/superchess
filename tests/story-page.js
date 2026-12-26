// The tutorial through the real page (SPEC §3 "Tutorial"): the first visit, which goes into it by itself, and who isn't taken
// in (a saved game, an invite link, storage the page can't use); the ways in later (Tutorial beside the title, the mode
// dialog's pane, the button above the rules); every part played to its end by following the words on the screen, with the
// moves the page shows; that they go by themselves with motion and by Next without it; the power meter's lesson and what each
// power costs; a wrong action said and taken back, Show me, the part again; Skip and the game that comes back (a bot game, a
// timed one, a puzzle); reloads; the last button's two endings, the real match and that game; starting another game from the
// tutorial, Back over a dialog in it, the keyboard, what screen readers get, and phones, a landscape phone and wide screens in
// both themes: each part's words, board and next step on the first screen, the board still through a part, 44 px targets,
// readable.
// Run: node tests/story-page.js   (exits non-zero on any failure)
'use strict';
const { launch, NAME, SEEN_INTRO, SEEN_TITLES } = require('./browser');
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
const storyText = new Function('E', /\nconst storyText = [^\n]+/.exec(UI)[0] + '\nreturn storyText;')(E);
for (const p of STORY) for (const b of p.beats) for (const k of ['say', 'show', 'ask', 'tip', 'back']) if (b[k]) b[k] = storyText(b[k]);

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
  await ctx.addInitScript(o.newcomer ? SEEN_TITLES : SEEN_INTRO); // a newcomer's first visit goes into the tutorial
  await ctx.addInitScript(STUB);
  if (o.init) await ctx.addInitScript({ content: o.init });
  if (o.theme) await ctx.addInitScript({ content: 'try { if (!localStorage.getItem("powerchess.theme")) localStorage.setItem("powerchess.theme", ' + JSON.stringify(o.theme) + '); } catch (e) {}' });
  if (o.save) await ctx.addInitScript({ content: 'if (location.protocol === "file:" && !localStorage.getItem(' + JSON.stringify(KEY) + ')) localStorage.setItem(' + JSON.stringify(KEY) + ', ' + JSON.stringify(JSON.stringify(o.save)) + ');' });
  return { ctx, page: await tab(ctx, o.tag, o.url) };
}
async function tab(ctx, tag, url) {
  const page = await ctx.newPage();
  tag = tag || 'page';
  page.on('console', (m) => { if (m.type() === 'error') errors.push(tag + ' console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push(tag + ' pageerror: ' + e.message));
  await page.goto(url || URL);
  await page.waitForSelector('#sq-e2');
  return page;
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
const next = (page) => page.click('#sy-next');
const arrow = (page) => page.evaluate(() => document.getElementById('arrow').innerHTML !== '');
const nextSays = (page) => txt(page, '#sy-next');
/* follows one part as a player does, by what the status line says, without motion, where the page's own moves wait for Next;
   checks the words, the ring on the next square, the arrow of a shown move and the lesson of each beat. `at` runs after each
   step with its name. Ends on the part's last lesson. */
async function follow(page, p, at) {
  let words = '';
  const good = [];
  const see = async (n) => { if (at) await at(n); };
  const last = p === STORY[STORY.length - 1];
  for (const [k, b] of p.beats.entries()) {
    words = b.say || words;
    if (b.play && !b.say) { // White answers by itself
      good.push(await waitSay(page, p.beats[k + 1].say || words));
      continue;
    }
    good.push((await waitSay(page, words)) || 'words: ' + await say(page));
    const w = b.want || b.play;
    if (b.show) { // the page's move, or White's: it waits for Next
      good.push((await msg(page)) === b.show || await msg(page));
      good.push((await nextSays(page)) === 'Next' || await nextSays(page));
      good.push((await cue(page)) === (b.play ? w.from : w.to || w.best) || 'ring ' + await cue(page));
      good.push((await arrow(page)) === !b.play || 'arrow');
      await see('watch');
      await next(page);
    } else if (w) {
      const first = await msg(page);
      good.push(new RegExp('^Select your (pawn|knight|bishop|rook|queen|king) on ' + w.from + '\\.$').test(first) || first);
      good.push((await cue(page)) === w.from || 'ring ' + await cue(page));
      good.push((await nextSays(page)) === 'Show me' || await nextSays(page));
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
      await page.click('#sq-' + (w.to || w.best));
    } else {
      good.push((await waitMsg(page, b.tip)) || (await waitMsg(page, b.back || '', 200)) || 'lesson: ' + await msg(page));
      good.push((last && k === p.beats.length - 1) || (await nextSays(page)) === 'Continue' || await nextSays(page));
      await see('lesson');
      if (k < p.beats.length - 1) await next(page);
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

  await step('The first visit goes into the tutorial; Skip leaves it, and it starts by itself only once', async () => {
    const { ctx, page } = await open(browser, { tag: 'first', newcomer: true, viewport: { width: 390, height: 664 } });
    check('the first part is on the board, with nothing pressed', await visible(page, '#story') && (await txt(page, '#sy-k')) === 'Part 1 of 10' && (await msg(page)) === 'Select your queen on e4.' && (await saved(page)).mode === 'story', await msg(page));
    check('Skip is in view, and nothing has taken the focus', await visible(page, '#sy-skip') && (await txt(page, '#sy-skip')) === 'Skip' && (await focused(page)) === '' &&
      await page.evaluate(() => { const r = document.getElementById('sy-skip').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth && r.height >= 44; }));
    await page.screenshot({ path: path.join(SHOTS, 'story-first-390x664.png') });
    await page.click('#sq-e4'); await page.click('#sq-e8');
    await waitMsg(page, STORY[0].beats[2].tip);
    await next(page);
    // closed halfway: another tab of the same browser goes on with the part it was on
    const again = await tab(ctx, 'first-again');
    check('closed halfway, the next visit goes on with the same part', (await txt(again, '#sy-k')) === 'Part 2 of 10' && (await saved(again)).story.first === true, await txt(again, '#sy-k'));
    await again.click('#sy-skip');
    check('Skip: a new game against the bot, as White, focus on the board', !(await visible(again, '#story')) && (await msg(again)) === 'Your move' && (await txt(again, '#mode-label')) === 'Medium bot' && (await saved(again)).history.length === 1 && /^sq-/.test(await focused(again)), await msg(again));
    check('the Tutorial button is there for later', await visible(again, '#btn-learn'));
    const third = await tab(ctx, 'first-third');
    check('the visit after opens on the board', !(await visible(third, '#story')) && (await msg(third)) === 'Your move');
    await ctx.close();
  });

  await step('Who isn\'t taken into it', async () => {
    const BLOCK = "for (const k of ['localStorage', 'sessionStorage']) Object.defineProperty(window, k, { get() { throw new DOMException('blocked', 'SecurityError'); } });";
    for (const [n, o] of [['someone with a saved game', { save: { v: 2, mode: 'bot', settings: {}, history: [E.encode(E.newGame())] } }], ['a friend\'s invite link', { url: URL + '?join=ABCDE' }], ['a page whose storage is blocked', { init: BLOCK }]]) {
      const { ctx, page } = await open(browser, Object.assign({ tag: 'not', newcomer: true }, o));
      check(n + ': no tutorial by itself', !(await visible(page, '#story')), await msg(page));
      if (o.url) check('…and it still waits for their next visit', await visible(await tab(ctx, 'after-invite'), '#story'));
      await ctx.close();
    }
    // a friend who came by an invite link and played: it waits for a visit with no game under way
    const start = E.newGame(), e4 = E.apply(start, E.legalActions(start).find((x) => x.t === 'move' && E.name(x.from) === 'e2' && E.name(x.to) === 'e4'));
    const NEXT = 'if (location.protocol === "file:" && !localStorage.getItem("powerchess.story")) localStorage.setItem("powerchess.story", "next");';
    for (const [n, history, want] of [['is still under way', [start, e4], false], ['is over', [start, e4, E.resign(e4, 'b')], true]]) {
      const { ctx, page } = await open(browser, { tag: 'invited', newcomer: true, init: NEXT, save: { v: 2, mode: 'bot', settings: {}, history: history.map((x) => E.encode(x)) } });
      check('an invited friend whose game ' + n + ': ' + (want ? 'the tutorial starts' : 'not yet'), (await visible(page, '#story')) === want, await msg(page));
      check('…and it is marked so', (await page.evaluate(() => localStorage.getItem('powerchess.story'))) === (want ? '1' : 'next'));
      await ctx.close();
    }
  });

  await step('The ways in', async () => {
    const { ctx, page } = await open(browser, { tag: 'ways' });
    check('the page opens on the board', !(await visible(page, '#story')) && (await msg(page)) === 'Your move' && (await saved(page)).mode === 'bot');
    check('Tutorial stands beside the title, marked as new', await visible(page, '#btn-learn') && (await txt(page, '#btn-learn .lbl')) === 'Tutorial' && (await page.getAttribute('#btn-learn', 'aria-label')) === 'Tutorial' &&
      await page.evaluate(() => document.getElementById('btn-learn').classList.contains('new')));
    await page.click('#btn-mode');
    await page.click('#mo-story');
    const tiles = await page.evaluate(() => [...document.querySelectorAll('#sy-parts button')].map((b) => b.getAttribute('aria-label')));
    check('the mode dialog has a Tutorial pane, a tile for each part', (await txt(page, '#mo-story .mo-t')) === 'Tutorial' && (await txt(page, '#sy-start')) === 'Start the tutorial' && tiles.length === STORY.length && tiles[1] === 'Part 2: The spark', tiles);
    check('no game options there', !(await visible(page, '#game-opts')));
    await page.click('#sy-start');
    check('Start opens part 1', !(await visible(page, '#dlg-mode')) && (await txt(page, '#sy-k')) === 'Part 1 of 10' && (await txt(page, '#sy-name')) === 'The two queens');
    check('the header says so, and Undo, Resign and Tutorial are away', (await txt(page, '#mode-label')) === 'Tutorial · 1 of 10' && !(await visible(page, '#btn-undo')) && !(await visible(page, '#btn-resign')) && !(await visible(page, '#btn-learn')));
    check('Black is at the bottom, and its queen on e4 has the focus', (await page.getAttribute('#board', 'data-orient')) === 'b' && (await focused(page)) === 'sq-e4', await focused(page));
    await page.click('#sy-skip');
    check('Skip goes back to the board, focus on it', !(await visible(page, '#story')) && (await msg(page)) === 'Your move' && /^sq-/.test(await focused(page)), await focused(page));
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
    const all = () => page.evaluate(() => [...document.querySelectorAll('#hit .sq')].map((e) => e.getAttribute('aria-label')).join());
    for (const [i, p] of STORY.entries()) {
      check((i + 1) + ': its number and name', (await txt(page, '#sy-k')) === 'Part ' + (i + 1) + ' of 10' && (await txt(page, '#sy-name')) === p.name, await txt(page, '#sy-title'));
      check((i + 1) + ': the other side\'s panel shows only where its power counts', !p.foe === !(await page.evaluate(() => document.getElementById('play').classList.contains('foe'))));
      let costs = null;
      await follow(page, p, p.id === 'cannon' ? async (n) => {
        if (n === 'lesson' && await visible(page, '#sy-costs')) costs = await page.evaluate(() => ({ rows: [...document.querySelectorAll('#sy-costs li')].map((l) => [l.querySelector('b').textContent, l.querySelector('.sc-t span').textContent, Number(l.querySelector('.pv').textContent), l.querySelectorAll('.segs .on').length].join(' ')), inert: document.getElementById('hit').inert }));
      } : null);
      if (p.id === 'spark') check('the meter is full, with a ring on it', (await page.getAttribute('#panel-bottom .meter', 'aria-valuenow')) === '10' && await page.evaluate(() => document.getElementById('play').classList.contains('mtr') && getComputedStyle(document.querySelector('#panel-bottom .meter')).outlineStyle === 'solid'));
      if (p.id === 'revive') check('a knight came back, and the panel says what it took', /black knight/.test(await all()) && (await txt(page, '#panel-bottom .spent')) === 'Revive −10', await txt(page, '#panel-bottom .spent'));
      if (p.id === 'leap') check('the panel adds what the capture gave', (await txt(page, '#panel-bottom .spent')) === 'Leap −2 · capture +1', await txt(page, '#panel-bottom .spent'));
      if (p.id === 'queen') check('the queen came back', /black queen/.test(await all()));
      if (p.id === 'white') check('the white rook stands on f1, and White\'s meter is empty', /white rook/.test(await on(page, 'f1')) && (await page.getAttribute('#panel-top .meter', 'aria-valuenow')) === '0' && (await txt(page, '#panel-top .spent')) === 'Revive −10');
      if (p.id === 'cannon') {
        const want = E.POWERS.filter((x) => x.std !== false).sort((a, b) => a.cost - b.cost).map((x) => [x.name, { P: 'Pawn', N: 'Knight', B: 'Bishop', R: 'Rook', Q: 'Queen', K: 'King' }[x.piece], x.cost, x.cost].join(' '));
        check('what each of the six costs stood over the board, from the engine', costs && JSON.stringify(costs.rows) === JSON.stringify(want) && costs.inert, costs);
        check('and is away again', !(await visible(page, '#sy-costs')) && !(await page.evaluate(() => document.getElementById('hit').inert)));
      }
      if (i < STORY.length - 1) await next(page);
    }
    check('the last button leads back to the game', (await nextSays(page)) === 'Back to your game' && (await msg(page)) === STORY[9].beats[STORY[9].beats.length - 1].back, await msg(page));
    await next(page);
    const s = await saved(page);
    check('the bot game is on the board again, as it was', s.mode === 'bot' && JSON.stringify(s.history) === JSON.stringify(game) && (await msg(page)) === 'Your move' && !(await visible(page, '#dlg-mode')), s.mode);
    check('all parts are marked as seen, and Tutorial is no longer new', s.settings.story === 10 && !(await page.evaluate(() => document.getElementById('btn-learn').classList.contains('new'))));
    await page.click('#btn-mode');
    await page.click('#mo-story');
    check('the pane ticks them and offers to play it again', (await page.locator('#sy-parts .tk').count()) === 10 && (await txt(page, '#sy-start')) === 'Play it again' && (await page.getAttribute('#sy-p-spark', 'aria-label')) === 'Part 2: The spark, seen');
    await page.keyboard.press('Escape');
    await page.click('#btn-learn');
    check('Tutorial starts it over', (await txt(page, '#sy-k')) === 'Part 1 of 10');
    await ctx.close();
  });

  await step('The end leads into a real match, as Black', async () => {
    for (const [n, first, level] of [['a new player', true, 'Easy bot'], ['anyone else', false, 'Medium bot']]) {
      const { ctx, page } = await open(browser, { tag: 'end' });
      await openPart0(page, 9, first);
      await follow(page, STORY[9]);
      check(n + ': the last words say so', /real match/.test(await msg(page)) && (await nextSays(page)) === 'Play', await msg(page));
      await next(page);
      check(n + ': the match is on, against the ' + level, !(await visible(page, '#story')) && !(await visible(page, '#dlg-mode')) && (await txt(page, '#mode-label')) === level && (await page.getAttribute('#board', 'data-orient')) === 'b', await txt(page, '#mode-label'));
      check('White moves first, then it is their move, every piece there', await waitMsg(page, 'Your move', 20000) && (await saved(page)).history.length === 2 && (await page.locator('#pieces .pc').count()) === 32 && (await saved(page)).settings.human === 'b', await msg(page));
      await ctx.close();
    }
  });

  await step('A wrong action is said, taken back, and the step asked for again', async () => {
    const { ctx, page } = await open(browser, { tag: 'wrong' });
    await openPart(page, 9);
    await next(page);
    await page.click('#sq-a1');
    await page.click('#sq-e1');
    check('taking the guarded rook: why not', (await msg(page)) === STORY[9].beats[1].no, await msg(page));
    await page.click('#sq-e8');
    check('the board waits meanwhile', (await page.locator('#hit .sq.mv').count()) === 0);
    check('then it is taken back', await waitMsg(page, STORY[9].beats[1].no + ' Select your rook on a1.') && /black rook/.test(await on(page, 'a1')) && /white rook/.test(await on(page, 'e1')), await msg(page));
    await page.click('#sq-e8');
    await page.click('#sq-d7');
    check('any other move: "Not this time."', (await msg(page)) === 'Not this time.', await msg(page));
    check('taken back too, the king and the meter as before', await waitMsg(page, 'Not this time. Select your rook on a1.') && /black king/.test(await on(page, 'e8')) && (await page.getAttribute('#panel-bottom .meter', 'aria-valuenow')) === '6', await msg(page));
    await page.click('#sq-c7');
    check('another piece may be picked; the words still name the right one', (await msg(page)) === 'Not this time. Select your rook on a1.' && (await cue(page)) === 'a1');
    await page.click('#sq-a1'); await page.click('#btn-use'); await page.click('#sq-e1');
    check('the right one then goes on', await waitMsg(page, STORY[9].beats[2].tip) && /empty/.test(await on(page, 'e1')), await msg(page));
    await page.click('#sq-e8');
    check('a tap on the board under a lesson points to the button', (await msg(page)) === 'Press Continue', await msg(page));
    await ctx.close();
  });

  await step('Shown moves: the board only watches; Show me plays the player\'s own; a part again', async () => {
    const { ctx, page } = await open(browser, { tag: 'shown' });
    await openPart(page, 3);
    check('the knight is picked, its power aimed, the way drawn', (await msg(page)) === STORY[3].beats[0].show && await arrow(page) && await visible(page, '#pp-name') && (await txt(page, '#pp-name')) === 'Leap');
    check('its card asks for nothing', !(await visible(page, '#btn-use')) && !(await visible(page, '#btn-cancel')) && (await txt(page, '#pp-why')) === 'It can reach every highlighted square.', await txt(page, '#pp-why'));
    await page.click('#sq-d8');
    check('a tap says how it goes on', (await msg(page)) === 'Watch, or press Next', await msg(page));
    await page.keyboard.press('Escape');
    check('Escape leaves it be', await arrow(page) && await page.evaluate(() => document.getElementById('powers').inert) && /black knight/.test(await on(page, 'e7')));
    await page.waitForTimeout(3500);
    check('without motion it waits for Next', /black knight/.test(await on(page, 'e7')));
    await next(page);
    check('Next plays it', await waitMsg(page, STORY[3].beats[1].tip) && /black knight/.test(await on(page, 'f4')), await msg(page));
    await page.click('#sy-again');
    check('the part again', (await txt(page, '#sy-k')) === 'Part 4 of 10' && (await msg(page)) === STORY[3].beats[0].show && /black knight/.test(await on(page, 'e7')));
    await openPart(page, 2);
    await next(page);
    check('Show me: the way drawn, then Next plays it', (await msg(page)) === 'Watch how it goes.' && await arrow(page) && (await cue(page)) === STORY[2].beats[0].want.best && (await nextSays(page)) === 'Next', await msg(page));
    await next(page);
    check('and it goes on', await waitMsg(page, STORY[2].beats[1].tip) && /black knight/.test(await on(page, STORY[2].beats[0].want.best)), await msg(page));
    await ctx.close();
  });

  await step('Reloads, and starting a part again', async () => {
    const { ctx, page } = await open(browser, { tag: 'reload' });
    await openPart(page, 2);
    await page.click('#sq-d8'); await page.click('#btn-use'); await page.click('#sq-c8');
    await waitMsg(page, STORY[2].beats[1].tip);
    await page.reload();
    await page.waitForSelector('#sq-e2');
    check('a reload stays in the tutorial, at the start of the part', (await txt(page, '#sy-k')) === 'Part 3 of 10' && (await msg(page)) === 'Select your king on d8.', await msg(page));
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
    await page.click('#sy-skip');
    await page.waitForTimeout(900);
    check('left while White is to answer: nothing moves in the game after', (await msg(page)) === 'Your move' && (await saved(page)).history.length === 1);
    await openPart(page, 0);
    await page.click('#sq-e4'); await page.click('#sq-e8');
    await waitMsg(page, STORY[0].beats[2].tip);
    await next(page);
    await page.click('#sy-skip');
    await page.click('#btn-mode');
    await page.click('#mo-story');
    check('the pane goes on with the first part not seen', (await txt(page, '#sy-start')) === 'Go on with part 2', await txt(page, '#sy-start'));
    await ctx.close();
    // a bad save
    for (const [n, story] of [['a part that isn\'t there', { i: 99 }], ['no part', null], ['a bad kept game', { i: 1, kept: { mode: 'bot', history: ['x'] } }]]) {
      const o = await open(browser, { tag: 'bad', save: { v: 2, mode: 'story', settings: { story: 4 }, history: [], story } });
      if (await visible(o.page, '#story')) await o.page.click('#sy-skip');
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
    await t.page.click('#sy-skip');
    const now = (await saved(t.page)).clock;
    check('the clocks waited, over a reload too', kept.b - now.b < 700 && kept.w === now.w && (await visible(t.page, '#panel-top .clock')), [kept, now]);
    await t.ctx.close();
    const p = await open(browser, { tag: 'puzzle' });
    await p.page.click('#btn-mode');
    await p.page.click('#mo-puzzle');
    await p.page.click('#pz-t-w1-03');
    await p.page.click('#btn-learn');
    await p.page.click('#sy-skip');
    check('a puzzle', (await txt(p.page, '#mode-label')) === 'Puzzle 3 · Win in 1' && await visible(p.page, '#pz-bar'), await txt(p.page, '#mode-label'));
    await p.page.click('#btn-learn');
    await p.page.click('#btn-mode');
    await p.page.click('#mo-local');
    await p.page.click('#start-local');
    check('a game started from the tutorial takes its place', !(await visible(p.page, '#story')) && (await txt(p.page, '#mode-label')) === 'Two players' && (await msg(p.page)) === 'White to move', await msg(p.page));
    await p.page.click('#sq-e2'); await p.page.click('#sq-e4');
    await p.page.click('#btn-learn');
    await p.page.click('#btn-mode');
    await p.page.click('#mo-bot');
    await p.page.click('#start-bot');
    check('…asking first when a game is waiting behind it', await visible(p.page, '#dlg-confirm') && (await txt(p.page, '#dc-title')) === 'Replace the current game?');
    await p.page.click('#dc-cancel');
    check('Cancel stays in the tutorial', await visible(p.page, '#story'));
    await p.ctx.close();
  });

  await step('Keyboard, focus and what screen readers get', async () => {
    const { ctx, page } = await open(browser, { tag: 'keys' });
    await page.focus('#btn-learn');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter'); // the queen on e4 has the focus
    check('Enter selects the piece the tutorial asks for', (await msg(page)) === 'Take the white queen on e8.');
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    check('arrows and Enter take the queen', await waitMsg(page, STORY[0].beats[2].tip), await msg(page));
    await page.focus('#sy-next');
    await page.keyboard.press('Enter');
    check('while the page shows moves the focus stays on Next', (await focused(page)) === 'sy-next' && (await nextSays(page)) === 'Next', await focused(page));
    await page.keyboard.press('Enter');
    await waitMsg(page, STORY[1].beats[2].show);
    await page.keyboard.press('Enter');
    check('so Enter alone goes through them', await waitMsg(page, STORY[1].beats[3].tip), await msg(page));
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    check('and where the player acts it goes to the piece', (await focused(page)) === 'sq-d8' && (await txt(page, '#sy-k')) === 'Part 3 of 10', await focused(page));
    const a = await page.evaluate(() => {
      const s = document.getElementById('story');
      return { heads: [...document.querySelectorAll('h1, h2')].filter((h) => h.offsetParent).slice(0, 2).map((h) => h.textContent), live: document.getElementById('sy-say').getAttribute('aria-live'),
        twice: [...s.querySelectorAll('.sy-size')].every((e) => e.getAttribute('aria-hidden') === 'true' && getComputedStyle(e).visibility === 'hidden'), name: s.getAttribute('aria-labelledby'), again: document.getElementById('sy-again').getAttribute('aria-label') };
    });
    check('the part is the first heading after the page\'s, its words a live region, said once', a.heads[0] === 'Power Chess' && a.heads[1] === 'Part 3 of 10Reaching for her' && a.live === 'polite' && a.twice && a.name === 'sy-title' && a.again === 'Play this part again', a);
    await ctx.close();
  });

  await step('Back over a dialog in the tutorial closes the dialog', async () => {
    const { ctx, page } = await open(browser, { tag: 'back', viewport: { width: 844, height: 390 } });
    check('a landscape phone has the Tutorial button too', await visible(page, '#btn-learn'));
    await page.click('#btn-learn');
    await page.click('#btn-mode');
    await until(page, () => !!(history.state && history.state.over));
    await page.goBack();
    check('the dialog is closed, the tutorial still there', await until(page, () => document.getElementById('dlg-mode').hidden) && await visible(page, '#story') && page.url() === URL, page.url());
    await ctx.close();
  });

  await step('Phones, a landscape phone and wide screens: everything a part needs on the first screen', async () => {
    for (const [w, h, theme] of [[360, 640, 'dark'], [390, 664, 'light'], [390, 844, 'dark'], [500, 664, 'dark'], [768, 954, 'light'], [844, 390, 'dark'], [1000, 700, 'dark'], [1280, 800, 'light']]) {
      const { ctx, page } = await open(browser, { viewport: { width: w, height: h }, theme, touch: w < 800, tag: w + 'x' + h });
      const n = w + 'x' + h + ' ' + theme + ': ';
      const stacked = w < 960 && !(w > h && h <= 540);
      if (stacked) {
        const L = await page.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); const a = r('.brand h1'), b = r('#btn-learn'), c = r('#btn-theme'); return { w: b.width, h: b.height, row: Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2), gap: b.left - a.right, right: c.right, next: c.left - b.right, sw: document.documentElement.scrollWidth, whole: document.getElementById('btn-learn').scrollWidth <= document.getElementById('btn-learn').clientWidth }; });
        check(n + 'Tutorial is on the title\'s row, clear of its neighbours, 44 px, its word whole', L.w >= 44 && L.h >= 44 && L.row <= 3 && L.gap >= 0 && L.next >= 0 && L.right <= w && L.sw <= w && L.whole, L);
        await page.screenshot({ path: path.join(SHOTS, 'story-home-' + w + 'x' + h + '.png') });
      } else if (w >= 960) {
        const L = await page.evaluate(() => { const m = document.querySelector('#btn-mode .mode-name'); return { word: !!document.querySelector('#btn-learn .lbl').offsetParent, mode: m.scrollWidth <= m.clientWidth, rows: new Set([...document.querySelectorAll('claude-header button')].filter((e) => e.offsetParent).map((e) => Math.round(e.getBoundingClientRect().top))).size, sw: document.documentElement.scrollWidth }; });
        check(n + 'Tutorial reads as a word in the top bar, the level beside it isn\'t cut, all on one row', L.word && L.mode && L.rows === 1 && L.sw <= w, L);
        await page.screenshot({ path: path.join(SHOTS, 'story-home-' + w + 'x' + h + '.png') });
      }
      const look = () => page.evaluate(() => {
        const r = (s) => { const e = document.querySelector(s); return e && e.offsetParent !== null ? e.getBoundingClientRect() : null; };
        const small = [...document.querySelectorAll('#story button, #status button, #btn-use')].filter((e) => e.offsetParent).filter((e) => { const q = e.getBoundingClientRect(); return q.width < 44 || q.height < 44; }).map((e) => e.id);
        const s = r('#sy-say'), c = r('#story'), b = r('#board'), t = r('#status'), u = r('#btn-use'), m = r('#st-msg'), x = r('#sy-next'), o = r('#sy-costs'), pb = r('#panel-bottom');
        const cut = [...document.querySelectorAll('.board-col .panel .nm, .board-col .panel .pn, #sy-title, #sy-title span')].filter((e) => e.offsetParent && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').map((e) => e.textContent);
        const over = (p, q) => p && q && p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1;
        return { sw: document.documentElement.scrollWidth, cut, small, top: Math.round(b.top), bw: Math.round(b.width), end: Math.round(Math.max(b.bottom, t.bottom, c.bottom, u ? u.bottom : 0)), sayIn: s.bottom <= c.bottom && s.top >= c.top,
          clash: [over(c, b) && 'words/board', over(t, b) && 'status/board', over(t, c) && 'status/words', x && over(m, x) && 'lesson/button', u && over(u, t) && 'button/status', o && [...document.querySelectorAll('#sy-costs li')].some((e) => e.scrollWidth > e.clientWidth || e.scrollHeight > e.clientHeight + 1 || e.getBoundingClientRect().bottom > o.bottom) && 'costs cut'].filter(Boolean),
          meter: document.getElementById('play').classList.contains('mtr') ? (!!pb && pb.bottom <= innerHeight + 1) : true,
          fonts: [...document.querySelectorAll('#story *, #status *, #sy-costs *, .spent')].filter((e) => e.offsetParent && [...e.childNodes].some((k) => k.nodeType === 3 && k.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 13).length };
      });
      const bad = [];
      let worst = 0, least = 1e9;
      for (const i of [0, 1, 3, 8, 9]) {
        await openPart0(page, i);
        let top = -1;
        await follow(page, STORY[i], async (at) => {
          const m = await look();
          worst = Math.max(worst, m.end); least = Math.min(least, m.bw);
          if (m.sw > w || m.cut.length || m.small.length || m.clash.length || !m.sayIn || !m.meter || m.fonts || m.end > h + 1) bad.push([STORY[i].id, at, m]);
          // the board stays where it is through a part
          if (top < 0) top = m.top;
          else if (m.top !== top) bad.push([STORY[i].id, at, 'the board moved', top, m.top]);
          if (['390x664', '844x390', '1280x800'].includes(w + 'x' + h) && (i === 1 || (i === 0 && at === 'select') || (i === 3 && at === 'watch') || i > 7)) await page.screenshot({ path: path.join(SHOTS, 'story-' + (i + 1) + '-' + at + '-' + w + 'x' + h + '.png') });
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

  await step('With motion the shown moves go by themselves, and wait for a dialog', async () => {
    const { ctx, page } = await open(browser, { tag: 'motion', motion: true, viewport: { width: 390, height: 664 } });
    await openPart0(page, 1);
    check('time to read first: only a ring on the king', (await msg(page)) === STORY[1].beats[0].show && !(await arrow(page)) && (await cue(page)) === 'f8');
    check('then the way is drawn, and it takes the bishop', await until(page, () => document.getElementById('arrow').innerHTML !== '', null, 9000) && await until(page, () => /black king/.test(document.getElementById('sq-e8').getAttribute('aria-label'))), await msg(page));
    check('White answers and it takes the rook, all without a press', await waitMsg(page, STORY[1].beats[3].tip, 15000), await msg(page));
    await page.waitForTimeout(2500);
    check('a lesson waits for Continue', (await msg(page)) === STORY[1].beats[3].tip && (await nextSays(page)) === 'Continue');
    await openPart0(page, 3);
    check('a power goes in three steps: the piece, its Use button, the way', await until(page, () => document.getElementById('play').classList.contains('use'), null, 9000) && await until(page, () => document.getElementById('arrow').innerHTML !== '') && await waitMsg(page, STORY[3].beats[1].tip), await msg(page));
    await openPart0(page, 4);
    await page.click('#sy-next');
    check('Next hurries it: the piece at once', await page.evaluate(() => document.getElementById('play').classList.contains('use')));
    await page.click('#sy-next', { delay: 30 });
    check('and the move with the next press', await waitMsg(page, STORY[4].beats[1].tip, 1500), await msg(page));
    await openPart0(page, 8);
    await page.evaluate(() => document.getElementById('btn-mode').click());
    await page.waitForTimeout(7500);
    check('nothing moves behind a dialog', /black queen/.test(await on(page, 'd8')) && !(await arrow(page)));
    await page.keyboard.press('Escape');
    check('the ring of light, then the rook', await until(page, () => document.querySelector('#fx .fx-cv, #fx .fx-land'), null, 9000) && await waitSay(page, STORY[8].beats[2].say) && /white rook/.test(await on(page, 'f1')), await say(page));
    await openPart0(page, 9);
    check('the beam, then the bishop is gone', await until(page, () => document.querySelector('#fx .fx-beam'), null, 9000) && await waitSay(page, STORY[9].beats[1].say) && /empty/.test(await on(page, 'e5')), await say(page));
    await ctx.close();
  });

  check('no page errors', errors.length === 0, errors);
  await browser.close();
  console.log(`\n${passes} passed, ${failures} failed (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  process.exit(failures ? 1 : 0);
})();
// a part from anywhere: phones have no mode button in the tutorial, so by the save (as a reload would find it)
async function openPart0(page, i, first) {
  await page.evaluate(([k, n, first]) => {
    const d = JSON.parse(sessionStorage.getItem(k));
    d.mode = 'story'; d.history = []; d.story = { i: n, kept: null, first: !!first };
    sessionStorage.setItem(k, JSON.stringify(d));
  }, [KEY, i, first]);
  await page.reload();
  await page.waitForSelector('#sq-e2');
}
