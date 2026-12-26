// The opening titles (SPEC §3) through the real page: the web page opens on the board, and Credits plays them and takes the
// focus back; the desktop version (?shell=desktop) opens on them and they run the studio, References, Acknowledgements and
// the title, then end by themselves; the ways to end them sooner, none of which reaches the board; a reload, ?intro=off and
// storage the page can't use go straight to the board; someone's first visit goes into the tutorial, which opens like a film
// of its own, and the titles wait for the next; the credit lines only some pages show; every slide on phones, short
// screens and at 200% zoom; without motion; a tap; forced colours (Chromium only). Screenshots go to shots/intro-*.png.
// Run: node tests/intro-page.js   (PW_BROWSER=chromium|firefox|webkit; exits non-zero on any failure)
'use strict';
const { launch, NAME, SEEN_STORY } = require('./browser');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const FILE = path.resolve(__dirname, '../index.html');
const URL = pathToFileURL(FILE).href;
const DESK = URL + '?shell=desktop'; // the desktop version's page, which opens on the titles
const SHOTS = path.resolve(__dirname, '../shots', NAME === 'chromium' ? '' : NAME); // other browsers keep their own shots
fs.mkdirSync(SHOTS, { recursive: true });
const STUB = () => { window.claude = { use: async () => null }; };
const MS = [3500, 6000, 6000, 3500]; // INTRO_MS in ui.html: the studio, References, Acknowledgements, the title
const ORDER = ['studio', 'References', 'Acknowledgements', 'Super Chess'];
const BLOCK_STORAGE = "for (const k of ['localStorage', 'sessionStorage']) Object.defineProperty(window, k, { get() { throw new DOMException('blocked', 'SecurityError'); } });";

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
// o: { viewport, dsf, reducedMotion, forcedColors, hasTouch, stub (false: no window.claude), init (more init scripts),
// newcomer (a first visit, which goes into the tutorial) }
async function context(browser, o = {}) {
  const ctx = await browser.newContext(Object.assign({ viewport: o.viewport || { width: 1280, height: 800 }, deviceScaleFactor: o.dsf || 1,
    reducedMotion: o.reducedMotion || 'no-preference', hasTouch: !!o.hasTouch }, o.forcedColors ? { forcedColors: o.forcedColors } : {}));
  if (!o.newcomer) await ctx.addInitScript(SEEN_STORY);
  if (o.stub !== false) await ctx.addInitScript(STUB);
  for (const s of o.init || []) await ctx.addInitScript({ content: s });
  return ctx;
}
// A new tab, whose sessionStorage is its own, so the desktop version's page plays the titles. `clock` holds the page's timers for clock.runFor.
async function open(ctx, tag, url, clock) {
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(tag + ' console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push(tag + ' pageerror: ' + e.message));
  if (clock) await page.clock.install();
  await page.goto(url || URL);
  await page.waitForSelector('#sq-e2');
  if (clock) await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  return page;
}
const playing = (page) => page.evaluate(() => document.documentElement.hasAttribute('data-intro'));
// the slide on show: 'studio', its heading, or the title; 'none' once the titles are gone
const shown = (page) => page.evaluate(() => {
  if (!document.documentElement.hasAttribute('data-intro')) return 'none';
  const s = document.querySelector('#intro .it-slide.on');
  return !s ? '' : s.querySelector('.it-tts') ? 'studio' : s.querySelector('h2, .it-game').textContent;
});
async function until(page, fn, arg, ms) { try { await page.waitForFunction(fn, arg, { timeout: ms || 3000 }); return true; } catch (e) { return false; } }
// ended, and faded out: no longer drawn
const gone = (page, ms) => until(page, () => !document.documentElement.hasAttribute('data-intro') && getComputedStyle(document.getElementById('intro')).display === 'none', null, ms || 2000);
const focusedId = (page) => page.evaluate(() => document.activeElement === document.body ? 'body' : document.activeElement.id || document.activeElement.tagName);
// for each of the page's other top-level elements, whether it is inert
const inert = (page) => page.evaluate(() => [...document.body.children].filter((e) => e.id !== 'intro').map((e) => e.inert));
const label = (page, sq) => page.getAttribute('#sq-' + sq, 'aria-label');
const centre = (page, sq) => page.evaluate((id) => { const r = document.getElementById('sq-' + id).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, sq);
// nothing picked up on the board: e2 not selected, no move dots or capture rings
const untouched = (page) => page.evaluate(() => !/selected/.test(document.getElementById('sq-e2').getAttribute('aria-label')) && !document.querySelector('#hit .sq.mv, #hit .sq.cap'));
async function plays(page) {
  await page.click('#sq-e2');
  await page.click('#sq-e4');
  return until(page, () => /white pawn/.test(document.getElementById('sq-e4').getAttribute('aria-label')));
}

(async () => {
  const browser = await launch();
  try {
    await step('The web page opens on the board, on a phone too', async () => {
      for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 664 }]) {
        const ctx = await context(browser, { viewport });
        const p = await open(ctx, 'web' + viewport.width);
        check(viewport.width + ': no titles in a new tab, nothing inert, nothing focused', !(await playing(p)) && (await shown(p)) === 'none' &&
          (await inert(p)).every((x) => !x) && (await focusedId(p)) === 'body', [await shown(p), await inert(p), await focusedId(p)]);
        check(viewport.width + ': the board plays at once: e2-e4', await plays(p), await label(p, 'e4'));
        check(viewport.width + ': a file:// page credits neither the relay\'s brokers nor the desktop version', await p.evaluate(() => document.getElementById('intro-relay').hidden && document.getElementById('intro-desktop').hidden));
        await ctx.close();
      }
    });

    await step('The desktop version opens on the titles, which run to the board by themselves (1280x800)', async () => {
      const ctx = await context(browser);
      const page = await open(ctx, 'run', DESK);
      const t0 = Date.now();
      check('they cover the whole page', await page.evaluate(() => {
        const el = document.getElementById('intro'), r = el.getBoundingClientRect(), root = document.documentElement;
        return root.hasAttribute('data-intro') && getComputedStyle(el).display === 'block' && r.width === root.clientWidth && r.height === root.clientHeight;
      }));
      const dlg = await page.evaluate(() => ['role', 'aria-modal', 'aria-label'].map((a) => document.getElementById('intro').getAttribute(a)));
      check('a modal dialog, "Opening titles"', JSON.stringify(dlg) === JSON.stringify(['dialog', 'true', 'Opening titles']), dlg);
      check('Skip has the focus', (await focusedId(page)) === 'intro-skip', await focusedId(page));
      check('the page behind is inert', (await inert(page)).every(Boolean), await inert(page));
      check('the studio first', (await shown(page)) === 'studio', await shown(page));
      const mark = await page.evaluate(() => { const s = document.querySelector('.it-tts'), r = s.getBoundingClientRect(); return { role: s.getAttribute('role'), name: s.getAttribute('aria-label'), w: r.width, h: r.height }; });
      check('its wordmark is an image named Two Turtles Studio, 5 screen pixels to each of its own', mark.role === 'img' && mark.name === 'Two Turtles Studio' && mark.w === 730 && mark.h === 130, mark);
      const seen = [['studio', 0]];
      while (Date.now() - t0 < 26000) {
        const s = await shown(page);
        if (s && s !== seen[seen.length - 1][0]) { seen.push([s, Date.now() - t0]); if (s === 'none') break; }
        await page.waitForTimeout(100);
      }
      check('then References, Acknowledgements and the title, and then the board', JSON.stringify(seen.map((x) => x[0])) === JSON.stringify(ORDER.concat('none')), seen);
      const at = Object.fromEntries(seen);
      check('References and Acknowledgements stay 6 s each', Math.abs(at.Acknowledgements - at.References - MS[1]) < 600 && Math.abs(at['Super Chess'] - at.Acknowledgements - MS[2]) < 600, seen);
      check('19 s in all, and half a second later the page has faded in', Math.abs(at.none - MS.reduce((a, b) => a + b) - 500) < 1200, seen);
      check('afterwards nothing is inert and nothing has the focus', (await inert(page)).every((x) => !x) && (await focusedId(page)) === 'body', [await inert(page), await focusedId(page)]);
      check('the board plays: e2-e4', await plays(page), await label(page, 'e4'));
      await page.reload();
      await page.waitForSelector('#sq-e2');
      check('a reload goes straight to the board, with the game', !(await playing(page)) && /white pawn/.test(await label(page, 'e4')), await label(page, 'e4'));
      const other = await open(ctx, 'other', DESK);
      check('another window plays them again', await playing(other));
      await ctx.close();
    });

    await step('The first time, the tutorial takes their place: one opening, not two', async () => {
      const ctx = await context(browser, { newcomer: true });
      const p = await open(ctx, 'first', DESK);
      check('no titles: the tutorial\'s film opens with the studio\'s name itself, nothing focused', !(await playing(p)) && (await shown(p)) === 'none' && await p.isVisible('.film .fl-card') && await p.isVisible('#sy-skip') && (await focusedId(p)) === 'body', [await shown(p), await focusedId(p)]);
      check('nothing is inert', (await inert(p)).every((x) => !x), await inert(p));
      await until(p, () => !document.querySelector('.film .fl-card'), null, 5000);
      check('then its first part, with no key named', (await p.textContent('#sy-k')) === 'Part 1 of 10' && (await p.textContent('#st-msg')) === 'Choose Next to go on, or turn on Auto.', await p.textContent('#st-msg'));
      await p.click('#sy-skip');
      const q = await open(ctx, 'second', DESK);
      await q.click('#intro-skip');
      check('the next time the titles play, and lead to the board', await gone(q) && !(await q.isVisible('#story')) && await plays(q), await q.textContent('#st-msg'));
      await ctx.close();
    });

    await step('Ending them sooner: a key as it comes up, Skip, a click; none reaches the board', async () => {
      const ctx = await context(browser);
      for (const [how, act] of [
        ['Escape', (p) => p.keyboard.press('Escape')],
        ['Enter on Skip', (p) => p.keyboard.press('Enter')],
        ['Space', (p) => p.keyboard.press('Space')],
        ['a letter', (p) => p.keyboard.press('k')],
        ['a click on Skip', (p) => p.click('#intro-skip')],
        ['a click on the board under them', async (p) => { const [x, y] = await centre(p, 'e2'); await p.mouse.click(x, y); }],
      ]) {
        const p = await open(ctx, how, DESK);
        await act(p);
        check(how + ' ends them', await gone(p), await shown(p));
        check(how + ': nothing has the focus, nothing is picked up, the page hasn\'t scrolled',
          (await focusedId(p)) === 'body' && await untouched(p) && await p.evaluate(() => scrollY === 0), [await focusedId(p), await label(p, 'e2')]);
        await p.close();
      }
      const held = await open(ctx, 'held', DESK);
      await held.keyboard.down('Escape');
      await held.waitForTimeout(200);
      check('a key held down: they play on until it comes up', (await shown(held)) === 'studio');
      await held.keyboard.up('Escape');
      check('…and then they end', await gone(held));
      await held.close();
      const keep = await open(ctx, 'keep', DESK);
      for (const k of ['Tab', 'Shift+Tab', 'Shift', 'Control+c']) await keep.keyboard.press(k);
      check('Tab, Shift+Tab, Shift alone and a shortcut leave them playing, with the focus on Skip', (await shown(keep)) === 'studio' && (await focusedId(keep)) === 'intro-skip', [await shown(keep), await focusedId(keep)]);
      await ctx.close();
    });

    await step('Credits in the footer plays them and takes the focus back', async () => {
      const ctx = await context(browser);
      const p = await open(ctx, 'credits');
      await p.focus('#btn-credits');
      await p.keyboard.press('Enter');
      check('Enter on Credits plays them from the studio, Skip focused, the page inert', (await shown(p)) === 'studio' && (await focusedId(p)) === 'intro-skip' && (await inert(p)).every(Boolean), [await shown(p), await focusedId(p)]);
      await p.waitForTimeout(300);
      check('the Enter that started them doesn\'t end them as it comes up', await playing(p));
      await p.keyboard.press('Space');
      check('Space ends them, and Credits has the focus again', await gone(p) && (await focusedId(p)) === 'btn-credits', await focusedId(p));
      await p.waitForTimeout(400);
      check('the Space that ended them doesn\'t press Credits again', !(await playing(p)));
      await p.click('#btn-credits');
      check('a click on Credits plays them too', (await shown(p)) === 'studio');
      await p.mouse.click(30, 30);
      check('and a click ends them', await gone(p));
      await ctx.close();
    });

    await step('Straight to the board: ?intro=off, and storage the page can\'t use', async () => {
      const ctx = await context(browser);
      const p = await open(ctx, 'off', DESK + '&intro=off');
      check('?shell=desktop&intro=off: no titles', !(await playing(p)) && await p.evaluate(() => getComputedStyle(document.getElementById('intro')).display === 'none'));
      await ctx.close();
      const blocked = await context(browser, { init: [BLOCK_STORAGE] });
      const q = await open(blocked, 'blocked', DESK);
      check('storage blocked: no titles, which would otherwise play at every reload', !(await playing(q)));
      check('and the board plays', await plays(q), await label(q, 'e4'));
      await blocked.close();
    });

    await step('The credit lines only some pages show', async () => {
      const ctx = await context(browser);
      const d = await open(ctx, 'desktop', DESK);
      check('the desktop version (?shell=desktop over file://) credits Electron and steamworks.js, not the brokers',
        await d.evaluate(() => !document.getElementById('intro-desktop').hidden && document.getElementById('intro-relay').hidden));
      await ctx.close();
      const server = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(fs.readFileSync(FILE)); });
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      try {
        const web = await context(browser, { stub: false });
        const w = await open(web, 'http', 'http://127.0.0.1:' + server.address().port + '/');
        check('a page served over http opens on the board, with ?shell=desktop too', !(await playing(w)) &&
          !(await playing(await open(web, 'http-shell', w.url() + '?shell=desktop'))));
        await w.click('#btn-credits');
        check('without Claude, its Credits name the relay\'s brokers, not the desktop version',
          await playing(w) && await w.evaluate(() => !document.getElementById('intro-relay').hidden && document.getElementById('intro-desktop').hidden));
        await web.close();
      } finally {
        server.closeAllConnections();
        server.close();
      }
    });

    await step('Every slide on phones, short screens and at 200% zoom', async () => {
      for (const [w, h, dsf] of [[360, 740, 1], [390, 844, 1], [640, 360, 1], [844, 390, 1], [1280, 800, 1], [640, 400, 2], [1600, 1000, 1]]) {
        const ctx = await context(browser, { viewport: { width: w, height: h }, dsf, reducedMotion: 'reduce' });
        const p = await open(ctx, w + 'x' + h, DESK, true); // the desktop version's acknowledgements are the longest
        await p.evaluate(() => document.fonts.ready);
        const size = w + 'x' + h + (dsf > 1 ? ' (1280x800 at 200%)' : '');
        for (let i = 0; i < ORDER.length; i++) {
          if (i) await p.clock.runFor(MS[i - 1]);
          const L = await p.evaluate(() => {
            const s = document.querySelector('#intro .it-slide.on'), skip = document.getElementById('intro-skip').getBoundingClientRect();
            const out = { slide: s.querySelector('.it-tts') ? 'studio' : s.querySelector('h2, .it-game').textContent, small: [], underSkip: [],
              sideways: document.documentElement.scrollWidth > innerWidth || s.scrollWidth > s.clientWidth, scrolls: s.scrollHeight > s.clientHeight };
            const walker = document.createTreeWalker(s, NodeFilter.SHOW_TEXT);
            for (let n; (n = walker.nextNode());) {
              const el = n.parentElement, px = parseFloat(getComputedStyle(el).fontSize);
              if (n.textContent.trim() && !el.closest('[hidden]') && px < 13) out.small.push(n.textContent.trim().slice(0, 20) + ' ' + px);
            }
            for (const el of s.querySelectorAll('h2, dt, dd, p, svg')) {
              const r = el.getBoundingClientRect();
              if (!el.closest('[hidden]') && r.right > skip.left && r.left < skip.right && r.bottom > skip.top && r.top < skip.bottom) out.underSkip.push(el.tagName + ' ' + el.textContent.slice(0, 20));
            }
            return out;
          });
          check(size + ' ' + L.slide + ': no sideways scroll, nothing below the fold, no text under 13px, nothing under Skip',
            L.slide === ORDER[i] && !L.sideways && !L.scrolls && !L.small.length && !L.underSkip.length, L);
          await p.screenshot({ path: path.join(SHOTS, 'intro-' + (i + 1) + '-' + w + 'x' + h + '.png') });
        }
        await ctx.close();
      }
    });

    await step('Without motion: the slides still change, and end at once', async () => {
      const ctx = await context(browser, { reducedMotion: 'reduce' });
      const p = await open(ctx, 'still', DESK);
      check('the studio, then References', (await shown(p)) === 'studio' &&
        await until(p, () => { const h = document.querySelector('#intro .it-slide.on h2'); return !!h && h.textContent === 'References'; }, null, MS[0] + 1500), await shown(p));
      const moving = await p.evaluate(() => document.getAnimations().length);
      check('nothing animates', moving === 0, moving);
      await p.mouse.click(30, 30);
      check('a click: gone at once, with no fade', await gone(p, 150), await shown(p));
      await ctx.close();
    });

    await step('A tap on a phone ends them, without reaching the board (390x844)', async () => {
      const ctx = await context(browser, { viewport: { width: 390, height: 844 }, hasTouch: true });
      const p = await open(ctx, 'tap', DESK);
      const [x, y] = await centre(p, 'e2');
      await p.touchscreen.tap(x, y);
      check('a tap on the board under them ends them', await gone(p), await shown(p));
      check('nothing is picked up', await untouched(p), await label(p, 'e2'));
      await ctx.close();
    });

    if (NAME === 'chromium') await step('Forced colours: the title in system colours, the wordmark and the crest in their own', async () => {
      const ctx = await context(browser, { forcedColors: 'active', reducedMotion: 'reduce' });
      const p = await open(ctx, 'forced', DESK, true);
      const mark = await p.evaluate(() => getComputedStyle(document.querySelector('.it-tts')).forcedColorAdjust);
      check('the studio\'s wordmark keeps its colours', mark === 'none', mark);
      await p.clock.runFor(MS[0] + MS[1] + MS[2]);
      const t = await p.evaluate(() => { const s = getComputedStyle(document.querySelector('.it-game')); return { slide: !!document.querySelector('.it-title.on'), color: s.color, bg: s.backgroundImage, crest: getComputedStyle(document.querySelector('.it-mark svg')).forcedColorAdjust }; });
      check('the title shows in a system colour, not a gradient clipped to transparent letters', t.slide && t.color !== 'rgba(0, 0, 0, 0)' && t.bg === 'none', t);
      check('the crest keeps its colours', t.crest === 'none', t);
      await p.screenshot({ path: path.join(SHOTS, 'intro-forced-colors.png') });
      await ctx.close();
    });

    await step('No console or page errors', async () => {
      check('no errors', errors.length === 0, errors);
    });
  } finally {
    await browser.close();
  }
  console.log('\n' + passes + ' passed, ' + failures + ' failed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
