// The tutorial through the real page (SPEC §3 "Tutorial"): the first visit, which goes into it by itself, and who isn't taken
// in (a saved game, an invite link, storage the page can't use); the ways in later (Tutorial beside the title, the mode
// dialog's pane, the button above the rules); every part played to its end by following the words on the screen, the player
// making two actions, the first Revive and the last Cannon, and watching the rest; the ways on (a tap anywhere, Next, the keys,
// Auto) and what they do while something plays; the power meter's lesson and what each power costs; a wrong action said and
// taken back, Show me, the part again; Skip and the game that comes back (a bot game, a timed one, a puzzle); reloads; the
// title at the end and its button's two ways, a real match and that game; starting another game from the tutorial, Back over a
// dialog in it, the keyboard, what screen readers get, and phones, a landscape phone and wide screens in both themes: each
// part's words, board and next step on the first screen, the board still through a part, 44 px targets, readable. Then the
// film that plays where motion is on: its stage shows what the board has, a tap ends what plays, it makes way for the player's
// own moves, and with Auto it runs from the studio's name to the title by itself.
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
  return { ctx, page: await tab(ctx, o.tag, o.url, o.clock) };
}
// `clock`: the page's timers stand still until clock.runFor
async function tab(ctx, tag, url, clock) {
  const page = await ctx.newPage();
  tag = tag || 'page';
  page.on('console', (m) => { if (m.type() === 'error') errors.push(tag + ' console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push(tag + ' pageerror: ' + e.message));
  if (clock) await page.clock.install();
  await page.goto(url || URL);
  await page.waitForSelector('#sq-e2');
  if (clock) await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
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
  if (await visible(page, '#story')) await page.click('#sy-skip'); // (the tutorial covers the header)
  await page.click('#btn-mode');
  if (!(await visible(page, '#pane-story'))) await page.click('#mo-story');
  await page.click('#sy-p-' + STORY[i].id);
}
// a part from anywhere, by the save, as a reload would find it
async function openPart0(page, i, o = {}) {
  await page.evaluate(([k, n, o]) => {
    const d = JSON.parse(sessionStorage.getItem(k));
    d.mode = 'story'; d.history = []; d.story = { i: n, kept: null, first: !!o.first, auto: !!o.auto };
    sessionStorage.setItem(k, JSON.stringify(d));
  }, [KEY, i, o]);
  await page.reload(); // (done once the page has loaded, the tutorial with it)
}
const next = (page) => page.click('#sy-next');
const tap = (page) => page.click('.sy-top h2'); // anywhere that isn't a control
const arrow = (page) => page.evaluate(() => document.getElementById('arrow').innerHTML !== '');
const nextSays = (page) => txt(page, '#sy-next');
const HINT = ['Click or press Space to go on, or turn on Auto.', 'Tap anywhere to go on, or turn on Auto.'];
/* follows one part as a player does, by what the page says, without motion, where every step waits; checks the words, the ring
   on the next square, the arrow of a shown move and the lesson of each beat. `at` runs after each step with its name; `go`
   takes a step (Next). Ends on the part's last lesson, or the title. */
async function follow(page, p, at, go) {
  let words = '';
  const good = [];
  const see = async (n) => { if (at) await at(n); };
  go = go || next;
  for (const [k, b] of p.beats.entries()) {
    if (b.title) {
      good.push(await until(page, () => !document.getElementById('sy-end').hidden) || 'no title');
      good.push((await txt(page, '#se-say')) === b.say || await txt(page, '#se-say'));
      await see('title');
      break;
    }
    words = b.say || words;
    if (b.play && !b.say) { // White answers by itself
      good.push(await waitSay(page, p.beats[k + 1].say || words));
      continue;
    }
    good.push((await waitSay(page, words)) || 'words: ' + await say(page));
    const w = b.want || b.play;
    if (b.show) { // the page's move, or White's
      good.push((await msg(page)) === b.show || await msg(page));
      good.push((await nextSays(page)) === 'Next' || await nextSays(page));
      good.push((await cue(page)) === (b.play ? w.from : w.to || w.best) || 'ring ' + await cue(page));
      good.push((await arrow(page)) === !b.play || 'arrow');
      await see('watch');
      await go(page);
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
      const m = await msg(page);
      good.push((b.tip ? m === b.tip : p === STORY[0] && !k ? HINT.includes(m) : m === '') || 'lesson: ' + m);
      good.push((await nextSays(page)) === 'Next' || await nextSays(page));
      await see('lesson');
      if (k < p.beats.length - 1) await go(page);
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

const LAST = STORY.length - 1;
const lines = (i) => STORY[i].beats;
const MINE = lines(LAST).findIndex((b) => b.want); // the player's own Cannon in the last part
// what stands on the film's stage, and on the board beneath it, as "square: piece"
const stage = (page) => page.evaluate(() => {
  const pc = [...document.querySelectorAll('.film .fl-pc use')].map((e) => e.getAttribute('href').slice(3)).sort().join(' ');
  const K = { pawn: 'P', knight: 'N', bishop: 'B', rook: 'R', queen: 'Q', king: 'K' };
  const bd = [...document.querySelectorAll('#hit .sq')].map((e) => /(white|black) (pawn|knight|bishop|rook|queen|king)/.exec(e.getAttribute('aria-label'))).filter(Boolean).map((m) => m[1][0] + K[m[2]]).sort().join(' ');
  return { on: !!document.querySelector('.film:not(.out)'), same: pc === bd, pc, bd };
});
const filming = (page) => page.evaluate(() => !!document.querySelector('.film:not(.out)'));

(async () => {
  const t0 = Date.now();
  const browser = await launch();

  await step('The first visit goes into the tutorial; Skip leaves it, and it starts by itself only once', async () => {
    const { ctx, page } = await open(browser, { tag: 'first', newcomer: true, viewport: { width: 390, height: 664 } });
    check('the first part is on, with nothing pressed', await visible(page, '#story') && (await txt(page, '#sy-k')) === 'Part 1 of 10' && (await say(page)) === lines(0)[0].say && HINT.includes(await msg(page)) && (await saved(page)).mode === 'story', [await say(page), await msg(page)]);
    check('the page around it is away', !(await visible(page, '#btn-mode')) && !(await visible(page, '#btn-learn')) && !(await visible(page, '#btn-resign')) && !(await visible(page, '#foot-text')));
    check('Skip is in view, and nothing has taken the focus', await visible(page, '#sy-skip') && (await txt(page, '#sy-skip')) === 'Skip' && (await focused(page)) === '' &&
      await page.evaluate(() => { const r = document.getElementById('sy-skip').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth && r.height >= 44; }));
    await page.screenshot({ path: path.join(SHOTS, 'story-first-390x664.png') });
    await follow(page, STORY[0]);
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
    check('Start opens part 1, over the whole page', !(await visible(page, '#dlg-mode')) && (await txt(page, '#sy-k')) === 'Part 1 of 10' && (await txt(page, '#sy-name')) === 'The two queens' && !(await visible(page, '#btn-mode')) && !(await visible(page, '#btn-undo')) && !(await visible(page, '#btn-resign')) && !(await visible(page, '#btn-learn')));
    check('Black is at the bottom, and Next has the focus', (await page.getAttribute('#board', 'data-orient')) === 'b' && (await focused(page)) === 'sy-next', await focused(page));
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
    let costs = null;
    for (const [i, p] of STORY.entries()) {
      check((i + 1) + ': its number and name', (await txt(page, '#sy-k')) === 'Part ' + (i + 1) + ' of 10' && (await txt(page, '#sy-name')) === p.name, await txt(page, '#sy-title'));
      check((i + 1) + ': the other side\'s panel shows only where its power counts', !p.foe === !(await page.evaluate(() => document.getElementById('play').classList.contains('foe'))));
      await follow(page, p, async (n) => {
        if (n === 'lesson' && await visible(page, '#sy-costs')) {
          costs = await page.evaluate(() => ({ rows: [...document.querySelectorAll('#sy-costs li')].map((l) => [l.querySelector('b').textContent, l.querySelector('.sc-t span').textContent, Number(l.querySelector('.pv').textContent), l.querySelectorAll('.segs .on').length].join(' ')), inert: document.getElementById('hit').inert }));
        }
        if (p.id === 'cannon' && n === 'select') {
          const want = E.POWERS.filter((x) => x.std !== false).sort((a, b) => a.cost - b.cost).map((x) => [x.name, { P: 'Pawn', N: 'Knight', B: 'Bishop', R: 'Rook', Q: 'Queen', K: 'King' }[x.piece], x.cost, x.cost].join(' '));
          check('what each of the six costs stood over the board, from the engine', costs && JSON.stringify(costs.rows) === JSON.stringify(want) && costs.inert, costs);
          check('and is away for the player\'s own Cannon, their meter in view', !(await visible(page, '#sy-costs')) && !(await page.evaluate(() => document.getElementById('hit').inert)) && await visible(page, '#panel-bottom') && (await page.getAttribute('#panel-bottom .meter', 'aria-valuenow')) === '4');
        }
      });
      if (p.id === 'spark') check('the meter is full, with a ring on it', (await page.getAttribute('#panel-bottom .meter', 'aria-valuenow')) === '10' && await page.evaluate(() => document.getElementById('play').classList.contains('mtr') && getComputedStyle(document.querySelector('#panel-bottom .meter')).outlineStyle === 'solid'));
      if (p.id === 'revive') check('a knight came back, and the panel says what it took', /black knight/.test(await all()) && (await txt(page, '#panel-bottom .spent')) === 'Revive −10', await txt(page, '#panel-bottom .spent'));
      if (p.id === 'leap') check('the panel adds what the capture gave', (await txt(page, '#panel-bottom .spent')) === 'Leap −2 · capture +1', await txt(page, '#panel-bottom .spent'));
      if (p.id === 'queen') check('the queen came back', /black queen/.test(await all()));
      if (p.id === 'white') check('the white rook stands on f1, and White\'s meter is empty', /white rook/.test(await on(page, 'f1')) && (await page.getAttribute('#panel-top .meter', 'aria-valuenow')) === '0' && (await txt(page, '#panel-top .spent')) === 'Revive −10');
      if (i < LAST) await next(page);
    }
    check('the title comes last: the game\'s name, and the way back to the game', (await txt(page, '#se-name')) === 'Super Chess' && (await txt(page, '#sy-play')) === 'Back to your game' && (await txt(page, '#se-tip')) === lines(LAST)[lines(LAST).length - 1].back, await txt(page, '#sy-end'));
    check('its button has the focus, and is the only one', (await until(page, () => document.activeElement.id === 'sy-play')) && !(await visible(page, '#sy-skip')) && !(await visible(page, '#sy-next')), await focused(page));
    await page.click('#se-name');
    check('a tap beside it does nothing', await visible(page, '#sy-end'));
    await page.click('#sy-play');
    const s = await saved(page);
    check('the bot game is on the board again, as it was', s.mode === 'bot' && JSON.stringify(s.history) === JSON.stringify(game) && (await msg(page)) === 'Your move' && !(await visible(page, '#dlg-mode')) && !(await visible(page, '#sy-end')), s.mode);
    check('all parts are marked as seen, and Tutorial is no longer new', s.settings.story === 10 && !(await page.evaluate(() => document.getElementById('btn-learn').classList.contains('new'))));
    await page.click('#btn-mode');
    await page.click('#mo-story');
    check('the pane ticks them and offers to play it again', (await page.locator('#sy-parts .tk').count()) === 10 && (await txt(page, '#sy-start')) === 'Play it again' && (await page.getAttribute('#sy-p-spark', 'aria-label')) === 'Part 2: The spark, seen');
    await page.keyboard.press('Escape');
    await page.click('#btn-learn');
    check('Tutorial starts it over', (await txt(page, '#sy-k')) === 'Part 1 of 10');
    await ctx.close();
  });

  await step('The title leads into a real match, as Black', async () => {
    for (const [n, first, level] of [['a new player', true, 'Easy bot'], ['anyone else', false, 'Medium bot']]) {
      const { ctx, page } = await open(browser, { tag: 'end' });
      await openPart0(page, LAST, { first });
      await follow(page, STORY[LAST]);
      check(n + ': the title says so', (await txt(page, '#se-name')) === 'Super Chess' && /real match/.test(await txt(page, '#se-tip')) && (await txt(page, '#sy-play')) === 'Start', await txt(page, '#sy-end'));
      await page.click('#sy-play');
      check(n + ': the match is on, against the ' + level, !(await visible(page, '#story')) && !(await visible(page, '#dlg-mode')) && await visible(page, '#btn-mode') && (await txt(page, '#mode-label')) === level && (await page.getAttribute('#board', 'data-orient')) === 'b', await txt(page, '#mode-label'));
      check('White moves first, then it is their move, every piece there', await waitMsg(page, 'Your move', 20000) && (await saved(page)).history.length === 2 && (await page.locator('#pieces .pc').count()) === 32 && (await saved(page)).settings.human === 'b', await msg(page));
      await ctx.close();
    }
  });

  await step('A wrong action is said, taken back, and the step asked for again', async () => {
    const { ctx, page } = await open(browser, { tag: 'wrong' });
    await openPart(page, LAST);
    for (let k = 0; k < MINE - 1; k++) await next(page);
    await page.dblclick('#sy-next');
    check('a double click on Next stops at the player\'s own Cannon, without pressing Show me', (await msg(page)) === 'Select your rook on a1.' && (await nextSays(page)) === 'Show me', await msg(page));
    const no = lines(LAST)[MINE].no;
    await page.click('#sq-a1');
    await page.click('#sq-e1');
    check('taking the guarded rook: why not', (await msg(page)) === no, await msg(page));
    await page.click('#sq-e8');
    check('the board waits meanwhile', (await page.locator('#hit .sq.mv').count()) === 0);
    check('then it is taken back', await waitMsg(page, no + ' Select your rook on a1.') && /black rook/.test(await on(page, 'a1')) && /white rook/.test(await on(page, 'e1')), await msg(page));
    await page.click('#sq-e8');
    await page.click('#sq-d7');
    check('any other move: "Not this time."', (await msg(page)) === 'Not this time.', await msg(page));
    check('taken back too, the king and the meter as before', await waitMsg(page, 'Not this time. Select your rook on a1.') && /black king/.test(await on(page, 'e8')) && (await page.getAttribute('#panel-bottom .meter', 'aria-valuenow')) === '4', await msg(page));
    await page.click('#sq-c7');
    check('another piece may be picked; the words still name the right one', (await msg(page)) === 'Not this time. Select your rook on a1.' && (await cue(page)) === 'a1');
    await page.click('#sq-a1'); await page.click('#btn-use'); await page.click('#sq-e1');
    check('the right one then goes on, to the title', await until(page, () => !document.getElementById('sy-end').hidden) && /empty/.test(await on(page, 'e1')), await msg(page));
    await ctx.close();
  });

  await step('Going on: a tap anywhere, Next, the keys; where the move is the player\'s, only their move or Show me', async () => {
    const { ctx, page } = await open(browser, { tag: 'taps', viewport: { width: 390, height: 664 }, touch: true });
    await openPart(page, 3);
    const [a, b] = lines(3);
    check('the knight is picked, its power aimed, the way drawn', (await msg(page)) === a.show && await arrow(page));
    await page.keyboard.press('Escape');
    check('Escape leaves it be', await arrow(page) && await page.evaluate(() => document.getElementById('powers').inert) && /black knight/.test(await on(page, 'e7')));
    await page.waitForTimeout(3500);
    check('without Auto it waits', /black knight/.test(await on(page, 'e7')));
    await page.click('#sq-d8');
    check('a tap on the board makes the move', await waitMsg(page, b.tip) && /black knight/.test(await on(page, 'f4')), await msg(page));
    await page.click('#sy-again');
    check('Play this part again: from its start, no further', (await txt(page, '#sy-k')) === 'Part 4 of 10' && (await msg(page)) === a.show && /black knight/.test(await on(page, 'e7')));
    await tap(page);
    check('a tap on the top does the same as one on the board', await waitMsg(page, b.tip));
    await page.click('#sy-text');
    check('and on the words: the next part', (await txt(page, '#sy-k')) === 'Part 5 of 10');
    for (const [k, at] of [['Space', lines(4)[1].tip], ['ArrowRight', lines(5)[0].show], ['Enter', lines(5)[1].tip]]) {
      await page.evaluate(() => document.activeElement.blur());
      await page.keyboard.press(k);
      check('the ' + k + ' key goes on too', await waitMsg(page, at), await msg(page));
    }
    await openPart(page, 2);
    const w = lines(2)[0].want;
    await tap(page);
    await page.click('#sy-text');
    await page.click('#sq-h1');
    await page.keyboard.press('ArrowRight');
    check('where the move is the player\'s, taps and keys beside it change nothing', (await msg(page)) === 'Select your king on ' + w.from + '.' && /black king/.test(await on(page, w.from)), await msg(page));
    await next(page);
    check('Show me: the way drawn, then Next plays it', (await msg(page)) === 'Watch how it goes.' && await arrow(page) && (await cue(page)) === w.best && (await nextSays(page)) === 'Next', [await msg(page), await nextSays(page)]);
    await next(page);
    check('and it goes on', await waitMsg(page, lines(2)[1].tip) && /black knight/.test(await on(page, w.best)), await msg(page));
    await openPart(page, 3);
    await page.dblclick('#sy-next');
    check('a double click is one step', await waitMsg(page, b.tip) && (await txt(page, '#sy-k')) === 'Part 4 of 10', await txt(page, '#sy-k'));
    await ctx.close();
  });

  await step('Auto goes on by itself, after time to read, and stops for the player\'s moves', async () => {
    const { ctx, page } = await open(browser, { tag: 'auto', clock: true });
    await page.evaluate(() => document.getElementById('btn-learn').click());
    const read = (b) => 1100 + 50 * ((b.say || '').length + (b.tip || '').length); // readMs in ui.html
    check('it is off at first', (await page.getAttribute('#sy-auto', 'aria-pressed')) === 'false' && (await txt(page, '#sy-auto')) === 'Auto');
    await page.clock.runFor(15000);
    check('…and nothing moves', (await say(page)) === lines(0)[0].say);
    const press = (sel) => page.evaluate((s) => document.querySelector(s).click(), sel);
    await press('#sy-auto');
    check('pressing it turns it on and takes no step', (await page.getAttribute('#sy-auto', 'aria-pressed')) === 'true' && (await say(page)) === lines(0)[0].say);
    await page.clock.runFor(read(lines(0)[0]) - 100);
    check('the first line stays while it is read', (await say(page)) === lines(0)[0].say);
    await page.clock.runFor(200);
    check('then the next one comes', (await say(page)) === lines(0)[1].say, await say(page));
    // on to the first Revive, which is the player's
    let ms = 0;
    for (; ms < 120000 && !(await msg(page)).startsWith('Select your king'); ms += 500) await page.clock.runFor(500);
    check('it runs through two parts and stops at the first Revive', (await txt(page, '#sy-k')) === 'Part 3 of 10' && (await nextSays(page)) === 'Show me', [await txt(page, '#sy-k'), await msg(page)]);
    await page.clock.runFor(60000);
    check('where it waits for as long as it takes', (await msg(page)) === 'Select your king on d8.');
    await page.reload();
    check('it is still on after a reload', (await page.getAttribute('#sy-auto', 'aria-pressed')) === 'true' && (await txt(page, '#sy-k')) === 'Part 3 of 10');
    for (const q of ['#sq-d8', '#btn-use', '#sq-e7']) await press(q);
    check('the player\'s move made, its lesson comes', (await msg(page)) === lines(2)[1].tip, await msg(page));
    for (ms = 0; ms < 200000 && !(await msg(page)).startsWith('Select your rook'); ms += 500) await page.clock.runFor(500);
    check('and it runs on by itself to the last Cannon', (await txt(page, '#sy-k')) === 'Part 10 of 10' && (await say(page)) === lines(LAST)[MINE].say, [await txt(page, '#sy-k'), await msg(page)]);
    for (const q of ['#sq-a1', '#btn-use', '#sq-e1']) await press(q);
    await page.clock.runFor(60000);
    check('the title waits for its button', await visible(page, '#sy-end') && await visible(page, '#story'));
    await openPart0(page, 3, { auto: true });
    await page.clock.runFor(1000);
    await press('#sy-auto');
    await page.clock.runFor(30000);
    check('turned off again, it stops where it is', (await page.getAttribute('#sy-auto', 'aria-pressed')) === 'false' && (await msg(page)) === lines(3)[0].show);
    await ctx.close();
  });

  await step('Reloads, and starting a part again', async () => {
    const { ctx, page } = await open(browser, { tag: 'reload' });
    await openPart(page, 2);
    await page.click('#sq-d8'); await page.click('#btn-use'); await page.click('#sq-c8');
    await waitMsg(page, lines(2)[1].tip);
    await page.reload();
    await page.waitForSelector('#sq-e2');
    check('a reload stays in the tutorial, at the start of the part', (await txt(page, '#sy-k')) === 'Part 3 of 10' && (await msg(page)) === 'Select your king on d8.', await msg(page));
    check('the board\'s Tab stop is the king the player needs', (await page.getAttribute('#sq-d8', 'tabindex')) === '0');
    // White's action still to come at the reload
    await openPart(page, 0);
    await next(page); await next(page);
    await page.reload();
    await page.waitForSelector('#sq-e2');
    check('a reload while White is to answer starts the part again', (await txt(page, '#sy-k')) === 'Part 1 of 10' && (await say(page)) === lines(0)[0].say);
    await next(page); await next(page);
    await page.click('#sy-skip');
    await page.waitForTimeout(900);
    check('left while White is to answer: nothing moves in the game after', (await msg(page)) === 'Your move' && (await saved(page)).history.length === 1);
    await openPart(page, 0);
    await follow(page, STORY[0]);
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

  await step('Only parts actually finished are marked seen, even out of order and over a reload', async () => {
    const { ctx, page } = await open(browser, { tag: 'tiles', save: { v: 2, mode: 'bot', settings: { story: 1 }, history: [E.encode(E.newGame())] } });
    const seen = () => page.locator('#sy-parts .done').evaluateAll((els) => els.map((e) => e.id).join());
    await openPart(page, 3);
    await follow(page, STORY[3]);
    await next(page);
    await page.click('#sy-skip');
    await page.reload();
    await page.click('#btn-mode');
    await page.click('#mo-story');
    check('part 1 from an old save and part 4 are ticked, not the parts in between', (await seen()) === 'sy-p-queens,sy-p-leap', await seen());
    check('the pane offers the first unseen part', (await txt(page, '#sy-start')) === 'Go on with part 2');
    await page.click('#sy-start');
    check('it opens part 2', (await txt(page, '#sy-k')) === 'Part 2 of 10');
    await openPart(page, LAST);
    await follow(page, STORY[LAST]);
    await page.click('#sy-play');
    await page.click('#btn-mode');
    await page.click('#mo-story');
    check('the title marks the last part without marking every other part', (await seen()) === 'sy-p-queens,sy-p-leap,sy-p-cannon' && (await txt(page, '#sy-start')) === 'Go on with part 2', await seen());
    await ctx.close();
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
    check('no clock shows in the tutorial', !(await visible(t.page, '#panel-bottom .clock')));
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
    // a controller's menu button opens the menu over the tutorial, where the header is away
    const menu = () => p.page.evaluate(() => document.getElementById('btn-mode').click());
    await p.page.click('#btn-learn');
    await menu();
    await p.page.click('#mo-local');
    await p.page.click('#start-local');
    check('a game started from the tutorial takes its place', !(await visible(p.page, '#story')) && await visible(p.page, '#btn-mode') && (await txt(p.page, '#mode-label')) === 'Two players' && (await msg(p.page)) === 'White to move', await msg(p.page));
    await p.page.click('#sq-e2'); await p.page.click('#sq-e4');
    await p.page.click('#btn-learn');
    await menu();
    await p.page.click('#mo-bot');
    await p.page.click('#start-bot');
    check('…asking first when a game is waiting behind it', await visible(p.page, '#dlg-confirm') && (await txt(p.page, '#dc-title')) === 'Replace the current game?');
    await p.page.click('#dc-cancel');
    check('Cancel stays in the tutorial, on the same line', await visible(p.page, '#story') && (await say(p.page)) === lines(0)[0].say, await say(p.page));
    await p.ctx.close();
  });

  await step('Keyboard, focus and what screen readers get', async () => {
    const { ctx, page } = await open(browser, { tag: 'keys' });
    await page.focus('#btn-learn');
    await page.keyboard.press('Enter');
    check('the focus goes to Next', (await focused(page)) === 'sy-next' && (await say(page)) === lines(0)[0].say, await focused(page));
    await page.keyboard.press('ArrowRight');
    check('the right arrow goes on with Next focused', (await msg(page)) === lines(0)[1].show, await msg(page));
    await page.click('#sy-again');
    await page.focus('#sy-next');
    await page.keyboard.press('Enter');
    await waitMsg(page, lines(0)[1].show);
    await page.keyboard.press('Enter');
    check('Enter alone goes through the shown moves', await waitMsg(page, lines(0)[3].tip) && (await focused(page)) === 'sy-next', [await msg(page), await focused(page)]);
    await openPart(page, 1);
    for (let n = 0; n < 12 && (await txt(page, '#sy-k')) === 'Part 2 of 10'; n++) { await page.keyboard.press('Enter'); await page.waitForTimeout(600); }
    check('and where the player acts the focus goes to the piece', (await focused(page)) === 'sq-d8' && (await txt(page, '#sy-k')) === 'Part 3 of 10', await focused(page));
    await page.keyboard.press('Enter');
    check('Enter selects it', (await msg(page)) === 'Press Use Revive.', await msg(page));
    await page.focus('#btn-use');
    await page.keyboard.press('Enter');
    check('and presses Use', (await msg(page)) === lines(2)[0].ask, await msg(page));
    await page.focus('#sq-e7');
    await page.keyboard.press('Enter');
    check('and the square; then the focus is on Next again', await waitMsg(page, lines(2)[1].tip) && (await focused(page)) === 'sy-next', [await msg(page), await focused(page)]);
    const a = await page.evaluate(() => {
      const s = document.getElementById('story');
      return { heads: [...document.querySelectorAll('h1, h2')].filter((h) => h.offsetParent).slice(0, 1).map((h) => h.textContent), live: document.getElementById('sy-say').getAttribute('aria-live'), name: s.getAttribute('aria-labelledby'), again: document.getElementById('sy-again').getAttribute('aria-label'), stage: [...document.querySelectorAll('.film')].every((e) => e.getAttribute('aria-hidden') === 'true') };
    });
    check('the part is the first heading, its words a live region', a.heads[0] === 'Part 3 of 10Reaching for her' && a.live === 'polite' && a.name === 'sy-title' && a.again === 'Play this part again' && a.stage, a);
    await ctx.close();
  });

  await step('Back over a dialog in the tutorial closes the dialog', async () => {
    const { ctx, page } = await open(browser, { tag: 'back', viewport: { width: 844, height: 390 } });
    check('a landscape phone has the Tutorial button too', await visible(page, '#btn-learn'));
    await page.click('#btn-learn');
    await page.evaluate(() => document.getElementById('btn-mode').click());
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
        const seen = (e) => e && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && e.textContent.trim();
        const r = (s) => { const e = document.querySelector(s); return seen(e) ? e.getBoundingClientRect() : null; };
        const small = [...document.querySelectorAll('.play.sy button:not(.sq)')].filter(seen).concat([document.getElementById('sy-again')].filter((e) => e.getClientRects().length)).filter((e) => { const q = e.getBoundingClientRect(); return q.width < 44 || q.height < 44; }).map((e) => e.id);
        const b = document.getElementById('board').getBoundingClientRect(), o = r('#sy-costs');
        const parts = { top: r('.sy-top'), board: b, words: r('#sy-say'), tip: r('#st-msg'), mine: r('#panel-bottom'), his: r('#panel-top'), card: r('#powers'), bar: r('#sy-bar'), use: r('#btn-use') };
        if (r('#sy-end')) for (const k of Object.keys(parts)) if (k !== 'top') parts[k] = null;
        for (const [k, s] of [['name', '#se-name'], ['last', '#se-say'], ['play', '#sy-play'], ['more', '#se-tip']]) parts[k] = r(s);
        const over = (p, q) => p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1;
        const L = Object.entries(parts).filter((x) => x[1]), clash = [], out = [];
        if (parts.card && parts.board && innerHeight > 540 && Math.abs(parts.card.left + parts.card.right - b.left - b.right) > 2) clash.push('card not centered under board');
        for (const [i, [k, p]] of L.entries()) {
          if (p.top < -1 || p.left < -1 || p.bottom > innerHeight + 1 || p.right > innerWidth + 1) out.push(k);
          for (const [m, q] of L.slice(i + 1)) if (over(p, q) && !(k === 'card' && m === 'use')) clash.push(k + '/' + m);
        }
        if (o && [...document.querySelectorAll('#sy-costs li')].some((e) => e.scrollWidth > e.clientWidth || e.scrollHeight > e.clientHeight + 1 || e.getBoundingClientRect().bottom > o.bottom)) clash.push('costs cut');
        const cut = [...document.querySelectorAll('.play.sy .panel .nm, .play.sy .panel .pn, #sy-title, #sy-title span, .play.sy button:not(.sq), #se-name')].filter((e) => seen(e) && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').map((e) => e.textContent);
        return { sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight, cut, small, clash, out, top: Math.round(b.top), bw: Math.round(b.width),
          fonts: [...document.querySelectorAll('.play.sy *')].filter((e) => seen(e) && !e.closest('#board, .ranks, .files, .film') && [...e.childNodes].some((k) => k.nodeType === 3 && k.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 13).map((e) => e.textContent) };
      });
      const bad = [];
      let least = 1e9;
      for (const i of [0, 1, 2, 8, 9]) {
        await openPart0(page, i);
        let top = -1;
        await follow(page, STORY[i], async (at) => {
          const m = await look();
          least = Math.min(least, m.bw);
          if (m.sw > w || m.sh > h + 1 || m.cut.length || m.small.length || m.clash.length || m.out.length || m.fonts.length) bad.push([STORY[i].id, at, m]);
          // the board stays where it is through a part
          if (top < 0) top = m.top;
          else if (m.top !== top) bad.push([STORY[i].id, at, 'the board moved', top, m.top]);
          if (['360x640', '390x664', '844x390', '1280x800'].includes(w + 'x' + h) && (i === 2 || at === 'title' || i === 9 || (i < 2 && at === 'lesson'))) await page.screenshot({ path: path.join(SHOTS, 'story-' + (i + 1) + '-' + at + '-' + w + 'x' + h + '.png') });
        });
      }
      check(n + 'words, board and next step on the first screen, nothing cut or overlapping, targets 44 px (board ' + least + ')', bad.length === 0, bad.slice(0, 3));
      check(n + 'the board is big enough to tap (squares of 32 px or more)', least / 8 >= 32, least);
      await openPart0(page, 1);
      for (const sel of ['#sy-k', '#sy-name', '#sy-say', '#st-msg', '#panel-bottom .pn', '#sy-skip', '#sy-next']) {
        const c = await contrastOf(page, sel);
        if (c < 4.5) check(n + sel + ' reads well', false, c.toFixed(1));
      }
      await ctx.close();
    }
  });

  await step('With motion it is a film: the first visit, on a phone', async () => {
    const { ctx, page } = await open(browser, { tag: 'film', motion: true, newcomer: true, viewport: { width: 390, height: 844 } });
    const shot = (n) => page.screenshot({ path: path.join(SHOTS, 'film-' + n + '-390x844.png') });
    check('it opens on the studio\'s name, Skip in view', await page.isVisible('.film .fl-card') && await visible(page, '#sy-skip') && (await txt(page, '.film .fl-card')).includes('presents'));
    check('the stage is hidden from screen readers, the board under it out of reach', await page.evaluate(() => document.querySelector('.film').getAttribute('aria-hidden') === 'true' && document.getElementById('hit').inert));
    await shot('1-card');
    check('the war follows by itself, with the first line', await until(page, () => !document.querySelector('.film .fl-card') && !!document.querySelector('.film .fl-pc')) && await visible(page, '#sy-say') && (await say(page)) === lines(0)[0].say);
    await page.waitForTimeout(3300);
    check('it moves', await page.evaluate(async () => { const c = document.querySelector('.fl-cam'), a = c.style.transform; await new Promise((r) => setTimeout(r, 200)); return c.style.transform !== a; }));
    await shot('2-war');
    await tap(page);
    const S1 = await stage(page);
    check('a tap ends it: the stage has the part\'s own pieces', S1.on && S1.same && (await say(page)) === lines(0)[0].say, S1);
    await tap(page); // (its words were all there: on to the next line)
    check('the next tap goes on', await waitSay(page, lines(0)[1].say));
    check('its words come one after the other', await page.evaluate(() => [...document.querySelectorAll('#sy-say .w')].some((e) => Number(getComputedStyle(e).opacity) < 1)));
    await tap(page);
    check('a tap meanwhile brings them all, and goes no further', (await say(page)) === lines(0)[1].say && await page.evaluate(() => [...document.querySelectorAll('#sy-say .w')].every((e) => Number(getComputedStyle(e).opacity) === 1)), await say(page));
    await shot('3-words');
    await tap(page);
    check('then the queen goes: the words are away while it plays', await until(page, () => document.getElementById('play').classList.contains('hush')) && !(await visible(page, '#sy-say')));
    await page.waitForTimeout(900);
    await shot('4-queens');
    check('White answers and the next words come, all without a tap', await until(page, (line) => document.getElementById('sy-say').textContent === line && !document.getElementById('play').classList.contains('hush'), lines(0)[3].say, 9000), await say(page));
    const S2 = await stage(page);
    check('both queens are gone, on the stage as on the board', S2.on && S2.same && !/[wb]Q/.test(S2.bd), S2);
    await page.click('#sy-skip');
    check('Skip leaves at once, for the board', !(await visible(page, '#story')) && (await msg(page)) === 'Your move' && await until(page, () => !document.querySelector('.film'), null, 2000) && !(await page.evaluate(() => document.getElementById('hit').inert)));
    await ctx.close();
  });

  await step('The film makes way for the player\'s two moves, and ends on the title', async () => {
    const { ctx, page } = await open(browser, { tag: 'film2', motion: true, viewport: { width: 390, height: 844 } });
    const shot = (n) => page.screenshot({ path: path.join(SHOTS, 'film-' + n + '-390x844.png') });
    await openPart0(page, 2, { first: true });
    check('the camera comes down to the board', await filming(page) && await until(page, () => !document.querySelector('.film') && !document.getElementById('hit').inert, null, 6000));
    check('and asks for the first Revive', (await msg(page)) === 'Select your king on d8.' && (await nextSays(page)) === 'Show me', await msg(page));
    await page.click('#sq-d8'); await page.click('#btn-use'); await page.click('#sq-e7');
    check('made, it plays on the stage: the power\'s name and its cost', await until(page, () => { const e = document.querySelector('.film .fl-word'); return e && e.dataset.t === 'Revive' && e.dataset.c === '10 power'; }));
    await page.waitForTimeout(1900);
    await shot('5-revive');
    check('the live region does not give the knight away during Revive', (await say(page)) === lines(2)[0].say, await say(page));
    check('to its end by itself, then the lesson', await waitMsg(page, lines(2)[1].tip, 8000) && await until(page, () => !document.getElementById('play').classList.contains('hush'), null, 8000), await msg(page));
    const S = await stage(page);
    check('the knight stands on the stage and the live region announces it', S.on && S.same && S.bd.includes('bN') && (await say(page)) === lines(2)[1].say, S);
    // each of the other actions, ended by a tap
    for (const i of [3, 4, 5, 6, 7, 8]) {
      await openPart0(page, i);
      const part = lines(i), k = part.findIndex((b) => b.tip);
      for (let n = 0; n < 12 && (await msg(page)) !== part[k].tip; n++) { await tap(page); await page.waitForTimeout(120); }
      await until(page, () => !document.getElementById('play').classList.contains('hush'), null, 6000);
      const s = await stage(page);
      check(STORY[i].name + ': ended by a tap, the stage has what the board has', s.on && s.same && (await msg(page)) === part[k].tip, [await msg(page), s]);
    }
    await openPart0(page, LAST, { first: true });
    for (let n = 0; n < 24 && !(await visible(page, '#sy-costs')); n++) { await tap(page); await page.waitForTimeout(150); }
    check('the costs show on the board, the stage away', await visible(page, '#sy-costs') && await until(page, () => !document.querySelector('.film'), null, 6000));
    await page.waitForTimeout(700);
    await shot('6-costs');
    for (let n = 0; n < 6 && !(await msg(page)).startsWith('Select your rook'); n++) { await tap(page); await page.waitForTimeout(150); }
    await page.click('#sq-a1'); await page.click('#btn-use'); await page.click('#sq-e1');
    check('the last Cannon plays before the title comes', await filming(page) && !(await visible(page, '#sy-end')) && !(await visible(page, '#sy-say')));
    await page.waitForTimeout(1300);
    await shot('7-cannon');
    check('then the title: the name, both armies whole again', await until(page, () => !document.getElementById('sy-end').hidden, null, 8000) && (await txt(page, '#se-name')) === 'Super Chess' && (await page.locator('.film .fl-pc use').count()) === 32);
    check('its button gets the focus once it is there', await until(page, () => document.activeElement.id === 'sy-play', null, 4000), await focused(page));
    // the board stands between the name and the words, both ranks whole: here, and once the window has another size
    const room = () => page.evaluate(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect(), pc = [...document.querySelectorAll('.film .fl-pc')].map((e) => e.getBoundingClientRect());
      return { name: Math.round(r('#se-name').bottom), heads: Math.round(Math.min(...pc.map((q) => q.top + q.height * .055))), feet: Math.round(Math.max(...pc.map((q) => q.bottom))), words: Math.round(r('#se-say').top), left: Math.round(Math.min(...pc.map((q) => q.left))), right: Math.round(innerWidth - Math.max(...pc.map((q) => q.right))) };
    });
    for (const [w, h] of [[390, 844], [1280, 800], [1000, 700]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(5000);
      const R = await room();
      check(w + 'x' + h + ': the title\'s board is between the name and the words', R.heads >= R.name - 3 && R.feet <= R.words + 3 && Math.abs(R.left - R.right) < w * .12, R);
      await page.screenshot({ path: path.join(SHOTS, 'film-8-title-' + w + 'x' + h + '.png') });
    }
    await page.click('#sy-play');
    check('Start: a real match against the Easy bot', !(await visible(page, '#sy-end')) && (await txt(page, '#mode-label')) === 'Easy bot' && await waitMsg(page, 'Your move', 20000) && !(await filming(page)));
    await ctx.close();
  });

  await step('The film on a wide screen: a dialog holds Auto back, and it takes a new size', async () => {
    const { ctx, page } = await open(browser, { tag: 'film3', motion: true });
    await openPart0(page, 6, { auto: true });
    await page.evaluate(() => document.getElementById('btn-mode').click());
    await page.waitForTimeout(7500);
    check('nothing moves behind a dialog', (await msg(page)) === lines(6)[0].show && /empty/.test(await on(page, 'd8')), await msg(page));
    await page.keyboard.press('Escape');
    check('then Auto goes on', await until(page, () => /black queen/.test(document.getElementById('sq-d8').getAttribute('aria-label')), null, 9000));
    await page.waitForTimeout(1800);
    await page.screenshot({ path: path.join(SHOTS, 'film-queen-1280x800.png') });
    await page.setViewportSize({ width: 900, height: 700 });
    await page.waitForTimeout(300);
    const s = await stage(page), fits = await page.evaluate(() => { const r = document.querySelector('.film').getBoundingClientRect(); return r.width === innerWidth && r.height === innerHeight && document.documentElement.scrollWidth <= innerWidth; });
    check('a new size: the stage fills it, with the same pieces', s.on && s.same && fits, s);
    await ctx.close();
  });

  await step('Changing games from the controller menu while the film plays leaves a playable board', async () => {
    const { ctx, page } = await open(browser, { tag: 'film-menu', motion: true });
    await page.click('#btn-learn');
    await page.click('#sy-auto');
    await page.evaluate(() => document.getElementById('btn-mode').click());
    await page.click('#mo-local');
    await page.click('#start-local');
    check('the stage is gone and the board is available', !(await filming(page)) && !(await page.evaluate(() => document.getElementById('hit').inert)));
    await page.click('#sq-e2'); await page.click('#sq-e4');
    check('the new game accepts e4', (await msg(page)) === 'Black to move' && /white pawn/.test(await on(page, 'e4')), await msg(page));
    await page.click('#btn-learn');
    check('the new tutorial starts with Auto off', (await page.getAttribute('#sy-auto', 'aria-pressed')) === 'false');
    await ctx.close();
  });

  await step('Turning off the film mid-part shows the same step on the real board', async () => {
    const { ctx, page } = await open(browser, { tag: 'film-media', motion: true });
    await openPart(page, 3);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    check('the stage makes way for the Leap arrow and the next click plays it', await until(page, () => !document.getElementById('hit').inert) && await arrow(page) && (await msg(page)) === lines(3)[0].show);
    await next(page);
    check('the knight took the white knight', /black knight/.test(await on(page, 'f4')) && (await msg(page)) === lines(3)[1].tip);
    if (NAME === 'chromium') {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await openPart(page, 2);
      await page.emulateMedia({ forcedColors: 'active' });
      check('forced colours release the board for the player\'s own Revive', await until(page, () => !document.getElementById('hit').inert) && !(await filming(page)));
      await page.click('#sq-d8'); await page.click('#btn-use'); await page.click('#sq-e7');
      check('the lesson appears without another film', /black knight/.test(await on(page, 'e7')) && (await msg(page)) === lines(2)[1].tip && !(await filming(page)));
    }
    await ctx.close();
  });

  await step('Changing size during the first capture cannot lose White\'s answer or the next lesson', async () => {
    const { ctx, page } = await open(browser, { tag: 'film-turn', motion: true, clock: true });
    const press = (id) => page.evaluate((id) => document.getElementById(id).click(), id);
    await press('btn-learn');
    await page.clock.runFor(8000);
    await press('sy-next');
    await page.clock.runFor(1500);
    await press('sy-next');
    check('Black has just taken the white queen', /black queen/.test(await on(page, 'e8')) && !(await visible(page, '#sy-say')));
    await page.setViewportSize({ width: 390, height: 664 });
    await page.clock.runFor(9000);
    check('White answered and the lesson is visible', /white bishop/.test(await on(page, 'e8')) && await visible(page, '#sy-say') && (await msg(page)) === lines(0)[3].tip && (await stage(page)).same, await msg(page));
    await ctx.close();
  });

  await step('The whole film in Auto, from the studio\'s name to the title, on a held clock', async () => {
    const { ctx, page } = await open(browser, { tag: 'film4', motion: true, newcomer: true, clock: true, viewport: { width: 390, height: 664 } });
    const press = (sel) => page.evaluate((s) => document.querySelector(s).click(), sel);
    await press('#sy-auto');
    let ms = 0, mine = 0;
    const seen = new Set();
    for (; ms < 400000; ms += 250) {
      const at = await page.evaluate(() => ({ k: document.getElementById('sy-k').textContent, say: document.getElementById('sy-say').textContent, end: !document.getElementById('sy-end').hidden, m: document.getElementById('st-msg').textContent, on: !document.getElementById('hit').inert }));
      seen.add(at.say);
      if (at.end) break;
      if (at.on && /^Select your (king|rook)/.test(at.m)) {
        mine++;
        for (const q of /king/.test(at.m) ? ['#sq-d8', '#btn-use', '#sq-e7'] : ['#sq-a1', '#btn-use', '#sq-e1']) await press(q);
      }
      await page.clock.runFor(250);
    }
    const want = STORY.flatMap((p) => p.beats).filter((b) => b.say && !b.title).map((b) => b.say);
    check('every line was shown, and the player made two moves', want.every((x) => seen.has(x)) && mine === 2, [want.filter((x) => !seen.has(x)), mine]);
    check('it runs for between 3 and 5 minutes, the player\'s moves aside: ' + (ms / 1000).toFixed(0) + ' s', ms > 180000 && ms < 300000 && await visible(page, '#sy-end'), ms);
    await ctx.close();
  });

  check('no page errors', errors.length === 0, errors);
  await browser.close();
  console.log(`\n${passes} passed, ${failures} failed (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  process.exit(failures ? 1 : 0);
})();
