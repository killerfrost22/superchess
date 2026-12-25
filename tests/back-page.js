// Back (the browser's button, Android's, the swipe from the edge of an iPhone's screen) over the built index.html: it closes
// what lies over the board, once for each, and leaves the page only when nothing does (SPEC §3 Back).
// Playwright's goBack stands in for all of them: they all go one step back through the tab's history.
// Run: node tests/back-page.js   (PW_BROWSER=chromium|firefox|webkit; exits non-zero on any failure)
'use strict';
const { launch, SEEN_INTRO } = require('./browser');
const path = require('path');
const { pathToFileURL } = require('url');
const E = require('../engine.js')();

const URL = pathToFileURL(path.resolve(__dirname, '../index.html')).href;
const KEY = 'powerchess.v1';
const STUB = () => { window.claude = { use: async () => null }; };
const CONNECTING = () => { window.claude = { use: () => new Promise(() => {}) }; }; // online play still connecting: its form shows
const PHONE = { width: 390, height: 664 };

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
// a tab that was somewhere else first (about:blank), so that Back can leave the game
async function open(browser, tag, o = {}) {
  const ctx = await browser.newContext({ viewport: PHONE, hasTouch: true, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  ctx.setDefaultTimeout(10000);
  await ctx.addInitScript(o.stub || STUB);
  await ctx.addInitScript(SEEN_INTRO);
  if (o.save) await ctx.addInitScript({ content: 'if (location.protocol === "file:" && !localStorage.getItem(' + JSON.stringify(KEY) + ')) localStorage.setItem(' + JSON.stringify(KEY) + ', ' + JSON.stringify(o.save) + ');' });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(tag + ' console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push(tag + ' pageerror: ' + e.message));
  await page.goto(URL + (o.query || ''));
  await page.waitForSelector('#sq-e2');
  return page;
}
async function until(page, fn, arg, ms) { try { await page.waitForFunction(fn, arg, { timeout: ms || 3000 }); return true; } catch (e) { return false; } }
const shut = (page, id) => until(page, (i) => document.getElementById(i).hidden, id);
const shows = (page, id) => page.evaluate((i) => !document.getElementById(i).hidden, id);
// the tab's history is at the step added for a dialog, or (settled) at the page's own entry
const onStep = (page) => page.evaluate(() => !!(history.state && history.state.over));
const offStep = (page) => until(page, () => !history.state);
const focusedId = (page) => page.evaluate(() => document.activeElement.id || document.activeElement.tagName);
const moves = (page) => page.evaluate((k) => JSON.parse(sessionStorage.getItem(k)).history.length - 1, KEY);
const label = (page) => page.textContent('#mode-label');
const left = async (page) => { await page.goBack(); return page.url() === 'about:blank'; };
async function playE4(page) {
  await page.click('#sq-e2');
  await page.click('#sq-e4');
  await until(page, () => /white pawn/.test(document.getElementById('sq-e4').getAttribute('aria-label')));
  await until(page, () => /^(Check — y|Y)our move$/.test(document.getElementById('st-msg').textContent), null, 15000);
}

(async () => {
  const browser = await launch();

  await step('Back closes the mode dialog, then leaves the page', async () => {
    const page = await open(browser, 'mode');
    check('the page adds nothing to the tab\'s history by itself', !(await onStep(page)));
    await page.click('#btn-mode');
    check('the dialog is open, with a step of its own', (await shows(page, 'dlg-mode')) && (await onStep(page)));
    await page.goBack();
    check('Back closes it', await shut(page, 'dlg-mode'));
    check('…and stays on the page', page.url().startsWith(URL), page.url());
    check('…with the focus back on its button', (await focusedId(page)) === 'btn-mode', await focusedId(page));
    check('a second Back leaves', await left(page), page.url());
    await page.context().close();
  });

  await step('closed another way, it leaves nothing behind for Back', async () => {
    for (const [how, fn] of [
      ['its Close button', (p) => p.click('#dm-close')],
      ['Esc', (p) => p.keyboard.press('Escape')],
      ['a tap outside it', (p) => p.mouse.click(4, 4)],
    ]) {
      const page = await open(browser, how);
      await page.click('#btn-mode');
      await fn(page);
      check(how + ' closes it', await shut(page, 'dlg-mode'));
      check('…its step is gone', await offStep(page));
      check('…and one Back leaves', await left(page), page.url());
      await page.context().close();
    }
    const page = await open(browser, 'start');
    await page.click('#btn-mode');
    await page.click('#mo-local');
    await page.click('#start-local');
    check('Start game closes it', await shut(page, 'dlg-mode'));
    check('…its step is gone', await offStep(page));
    check('…and one Back leaves', await left(page), page.url());
    await page.context().close();
  });

  await step('a question over a game in progress', async () => {
    const page = await open(browser, 'question');
    await playE4(page);
    const n = await moves(page);
    await page.click('#btn-resign');
    await page.goBack();
    check('Back from "Resign this game?" keeps playing', (await shut(page, 'dlg-confirm')) && !(await shows(page, 'btn-again')) && (await moves(page)) === n);
    const len = await page.evaluate(() => history.length);
    await page.click('#btn-mode');
    await page.click('#mo-local');
    await page.click('#start-local');
    check('the question takes the mode dialog\'s place', (await shows(page, 'dlg-confirm')) && !(await shows(page, 'dlg-mode')));
    check('…and its step', (await onStep(page)) && (await page.evaluate(() => history.length)) === len, await page.evaluate(() => history.length));
    await page.goBack();
    check('Back keeps the game', (await shut(page, 'dlg-confirm')) && (await moves(page)) === n && /bot/.test(await label(page)), await label(page));
    check('one more Back leaves', await left(page), page.url());
    await page.context().close();
  });

  await step('the power draft', async () => {
    const page = await open(browser, 'draft');
    await page.click('#btn-mode');
    await page.click('#mo-local');
    await page.check('#opt-draft');
    await page.click('#start-local');
    check('the draft panel is open', await shows(page, 'dlg-draft'));
    await page.goBack();
    check('Back cancels it, and the game stays as it was', (await shut(page, 'dlg-draft')) && /bot/.test(await label(page)), await label(page));
    check('one more Back leaves', await left(page), page.url());
    await page.context().close();
  });

  await step('the promotion picker', async () => {
    const rows = ['.......k', 'p...P...', '........', '........', '........', '........', 'P.......', '....K...'];
    let b = '';
    for (let r = 0; r < 8; r++) b += rows[7 - r];
    const s = Object.assign(E.newGame(), { b, cs: '', ply: 20, pw: { w: 2, b: 2 } });
    const save = JSON.stringify({ v: 2, mode: 'local', settings: { diff: 'medium', sideChoice: 'w', human: 'w', flipEach: false, flipped: false }, history: [E.encode(s)], online: null });
    const page = await open(browser, 'promotion', { save });
    await page.click('#sq-e7');
    await page.click('#sq-e8');
    check('the picker is open', await shows(page, 'promo'));
    await page.goBack();
    check('Back closes it, and nothing is played', (await shut(page, 'promo')) && (await moves(page)) === 0);
    if (!/selected/.test(await page.getAttribute('#sq-e7', 'aria-label'))) await page.click('#sq-e7');
    await page.click('#sq-e8');
    await page.click('#promo-Q');
    check('a pick is played', await until(page, () => /white queen/.test(document.getElementById('sq-e8').getAttribute('aria-label'))));
    check('…and its step is gone', await offStep(page));
    check('one Back leaves', await left(page), page.url());
    await page.context().close();
  });

  await step('the opening titles, played from Credits', async () => {
    const page = await open(browser, 'credits');
    await page.click('#btn-credits');
    check('they play', await page.evaluate(() => document.documentElement.hasAttribute('data-intro')));
    await page.goBack();
    check('Back ends them', await until(page, () => !document.documentElement.hasAttribute('data-intro')));
    check('…with the focus back on Credits', (await focusedId(page)) === 'btn-credits', await focusedId(page));
    check('one more Back leaves', await left(page), page.url());
    await page.context().close();
  });

  await step('Forward and reload', async () => {
    const page = await open(browser, 'forward');
    await page.click('#btn-mode');
    await page.goBack();
    await shut(page, 'dlg-mode');
    await page.goForward();
    check('Forward opens nothing, and settles on the page', (await offStep(page)) && !(await shows(page, 'dlg-mode')));
    await page.click('#btn-mode');
    check('the dialog opens again, with its step', (await shows(page, 'dlg-mode')) && await until(page, () => history.state && history.state.over));
    await page.reload();
    await page.waitForSelector('#sq-e2');
    check('a reload starts without the dialog and its step', !(await shows(page, 'dlg-mode')) && await offStep(page));
    check('one Back leaves', await left(page), page.url());
    await page.context().close();
  });

  await step('closing a dialog doesn\'t scroll the page', async () => {
    const page = await open(browser, 'scroll');
    await page.click('#btn-mode');
    await page.evaluate(() => window.scrollTo(0, 200));
    const y = await page.evaluate(() => window.scrollY);
    await page.evaluate(() => { document.getElementById('btn-mode').focus = () => {}; }); // getting the focus back would scroll to it
    await page.click('#dm-close');
    await offStep(page);
    await page.waitForTimeout(200);
    check('it stays where it was', y > 0 && (await page.evaluate(() => window.scrollY)) === y, [y, await page.evaluate(() => window.scrollY)]);
    check('a reload keeps the place on the page again', (await page.evaluate(() => history.scrollRestoration)) === 'auto');
    await page.context().close();
  });

  await step('an invite link\'s dialog, once touched', async () => {
    const page = await open(browser, 'invite', { query: '?join=ABCD', stub: CONNECTING });
    check('it opens by itself', await until(page, () => !document.getElementById('dlg-mode').hidden));
    await page.click('#opt-name');
    check('it has its step', await onStep(page));
    await page.goBack();
    check('Back closes it', await shut(page, 'dlg-mode'));
    check('…and stays on the page, the link done with', page.url() === URL, page.url());
    check('one more Back leaves', await left(page), page.url());
    await page.context().close();
  });

  await step('the desktop version, which has no Back', async () => {
    const page = await open(browser, 'desktop', { query: '?shell=desktop' });
    const len = await page.evaluate(() => history.length);
    await page.click('#btn-mode');
    check('adds nothing', !(await onStep(page)) && (await page.evaluate(() => history.length)) === len);
    await page.click('#dm-close');
    check('and its dialog closes as before', await shut(page, 'dlg-mode'));
    await page.context().close();
  });

  check('no page or console errors', errors.length === 0, errors);
  await browser.close();
  console.log('\n' + passes + ' passed, ' + failures + ' failed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
