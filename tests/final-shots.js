// Final screenshots (throwaway): shots/final-1280-light.png, shots/final-390-dark.png, shots/final-720-light-power.png,
// and the rules-v2 pictures shots/v2-pierce-aim-{390-dark,1280-light}.png, shots/v2-convert-{390-dark,1280-light}.png
'use strict';
const { chromium } = require('playwright');
const path = require('path');
const { pathToFileURL } = require('url');
const E = require('../engine.js')();
const URL = pathToFileURL(path.resolve(__dirname, '../index.html')).href;
const SHOTS = path.resolve(__dirname, '../shots');
const KEY = 'powerchess.v1';
const sq = (n) => E.sq(n);

// A real game: normal moves and powers, all checked legal by the engine.
function play(steps) {
  let g = E.newGame(); const hist = [g];
  for (const [t, a1, a2, a3] of steps) {
    const a = E.legalActions(g).find((x) => x.t === t && x.from === sq(a1) &&
      (t === 'move' || t === 'charge' || t === 'pierce' ? x.to === sq(a2) : t === 'leap' ? x.mid === sq(a2) && x.to === sq(a3) : x.target === sq(a2)));
    if (!a) throw new Error('illegal step ' + [t, a1, a2, a3].join(' ') + ' at ply ' + g.ply);
    g = E.apply(g, a); hist.push(g);
  }
  return hist;
}
// The Medium bot (Black) answers d4 by converting the pawn with its c5 bishop; White can now Pierce d7 over that pawn.
const GAME = [
  ['move', 'e2', 'e4'], ['move', 'e7', 'e5'], ['move', 'g1', 'f3'], ['move', 'b8', 'c6'],
  ['move', 'f1', 'c4'], ['move', 'f8', 'c5'], ['move', 'c2', 'c3'], ['move', 'g8', 'f6'],
  ['move', 'd2', 'd4'], ['convert', 'c5', 'd4']
];
(async () => {
  const hist = play(GAME);
  const last = hist[hist.length - 1];
  const pierces = E.legalActions(last).filter((a) => a.t === 'pierce');
  console.log('final state: turn', last.turn, 'pw', last.pw, 'last', E.notation(hist[hist.length - 2], last.last),
    'pierces', pierces.map((a) => E.notation(last, a) + ' over ' + E.name(a.over)).join(', '));

  const browser = await chromium.launch();
  const errs = [];
  const open = async (w, h, theme, data) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, colorScheme: theme === 'dark' ? 'dark' : 'light' });
    await ctx.addInitScript(() => { window.claude = { use: async () => null }; });
    await ctx.addInitScript((t) => { const set = () => { if (document.documentElement) { document.documentElement.setAttribute('data-theme', t); return true; } return false; }; if (!set()) { const mo = new MutationObserver(() => { if (set()) mo.disconnect(); }); mo.observe(document, { childList: true }); } }, theme);
    if (data) await ctx.addInitScript(([k, v]) => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem(k, v); sessionStorage.setItem('seeded', '1'); } }, [KEY, data]);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errs.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    await page.goto(URL); await page.waitForSelector('#sq-e2');
    await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(500);
    return { ctx, page };
  };
  const saveOf = (mode, states, settings) => JSON.stringify({ v: 2, mode, settings: Object.assign({ diff: 'medium', sideChoice: 'w', human: 'w', flipEach: false, flipped: false, name: '', hostSide: 'w' }, settings || {}), history: states.map((s) => E.encode(s)), online: null });
  const info = (page) => page.evaluate(() => ({ msg: document.getElementById('st-msg').textContent, sub: document.getElementById('st-sub').textContent, why: document.getElementById('pp-why').textContent,
    targets: [...document.querySelectorAll('#hit .sq.pt')].map((e) => e.id.slice(3)), screen: (() => { const c = [...document.querySelectorAll('#hit .sq')]; return [...document.querySelectorAll('#bg i')].map((b, i) => (b.classList.contains('scr') ? c[i].id.slice(3) : '')).filter(Boolean); })() }));
  // Pierce aim: select the queen, press Use, point at the d7 target: its screen (the converted d4 pawn) is marked
  const aim = async (page) => {
    await page.click('#sq-d1'); await page.waitForTimeout(150);
    await page.click('#btn-use'); await page.waitForTimeout(700);
    await page.hover('#sq-d7'); await page.waitForTimeout(150);
  };

  // 1. 1280x800 light: the game vs the Medium bot, a few moves in, the queen selected (Pierce ready)
  {
    const { ctx, page } = await open(1280, 800, 'light', saveOf('bot', hist));
    await page.click('#sq-d1'); await page.waitForTimeout(300);
    await page.mouse.move(5, 5);
    await page.screenshot({ path: path.join(SHOTS, 'final-1280-light.png') });
    await ctx.close();
  }
  // 2. 390x844 dark: same game on a phone
  {
    const { ctx, page } = await open(390, 844, 'dark', saveOf('bot', hist));
    await page.screenshot({ path: path.join(SHOTS, 'final-390-dark.png') });
    await ctx.close();
  }
  // 3. 720 light: the Powers card in targeting mode (Pierce from d1), the screen marked
  {
    const { ctx, page } = await open(720, 900, 'light', saveOf('bot', hist));
    await aim(page);
    const r = await page.evaluate(() => { const p = document.getElementById('play').getBoundingClientRect(); return { x: p.left, y: p.top + scrollY, w: p.width, h: document.getElementById('powers').getBoundingClientRect().bottom + scrollY + 16 - (p.top + scrollY) }; });
    await page.screenshot({ path: path.join(SHOTS, 'final-720-light-power.png'), fullPage: true, clip: { x: 0, y: 0, width: 720, height: Math.ceil(r.y + r.h) } });
    console.log('720 targeting:', JSON.stringify(await info(page)));
    await ctx.close();
  }
  // 4. rules v2: Convert result (the bot just converted d4) and Pierce aim, 390 dark and 1280 light
  for (const [w, h, theme] of [[390, 844, 'dark'], [1280, 800, 'light']]) {
    const tag = w + '-' + theme;
    {
      const { ctx, page } = await open(w, h, theme, saveOf('bot', hist));
      await page.mouse.move(2, 2);
      await page.screenshot({ path: path.join(SHOTS, 'v2-convert-' + tag + '.png') });
      console.log('convert ' + tag + ':', JSON.stringify(await info(page)), 'd4 =', await page.getAttribute('#sq-d4', 'aria-label'));
      await ctx.close();
    }
    {
      const { ctx, page } = await open(w, h, theme, saveOf('bot', hist));
      await aim(page);
      await page.screenshot({ path: path.join(SHOTS, 'v2-pierce-aim-' + tag + '.png') });
      console.log('pierce aim ' + tag + ':', JSON.stringify(await info(page)), 'd7 =', await page.getAttribute('#sq-d7', 'aria-label'));
      await ctx.close();
    }
  }
  await browser.close();
  console.log(errs.length ? 'ERRORS: ' + errs.join(' | ') : 'no page errors');
  process.exit(errs.length ? 1 : 0);
})();
