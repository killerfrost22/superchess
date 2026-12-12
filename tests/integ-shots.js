// Extra visual states for the integration pass (throwaway).
const { chromium } = require('playwright');
const path = require('path');
const { pathToFileURL } = require('url');
const E = require('../engine.js')();
const URL = pathToFileURL(path.resolve(__dirname, '../index.html')).href;
function rows(r) { let o = ''; for (let i = 0; i < 8; i++) o += r[7 - i]; return o; }
const RICH = Object.assign(E.newGame(), { b: rows(['r..qk..r', 'ppp..ppp', '...n....', '........', 'n.B.....', '....P...', '.PP..PPP', 'RN.QK.NR']), cs: 'Kkq', ply: 20, pw: { w: 10, b: 10 } });
(async () => {
  const b = await chromium.launch();
  async function open(w, h, theme, states, mode) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    await ctx.addInitScript(([t, d]) => {
      window.claude = { use: async () => null };
      if (d && !sessionStorage.getItem('x')) { localStorage.setItem('powerchess.v1', d); sessionStorage.setItem('x', '1'); }
      if (t) new MutationObserver((r, mo) => { if (document.documentElement) { document.documentElement.setAttribute('data-theme', t); mo.disconnect(); } }).observe(document, { childList: true });
    }, [theme, states ? JSON.stringify({ v: 2, mode: mode || 'local', settings: {}, history: states.map(E.encode) }) : null]);
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
    await p.goto(URL); await p.waitForTimeout(400);
    return { ctx, p, errs };
  }
  const out = (n) => path.resolve(__dirname, '../shots/' + n);
  // 700 light, leap targeting
  let { ctx, p, errs } = await open(700, 900, 'light', [RICH]);
  await p.click('#sq-b1'); await p.click('#btn-use'); await p.waitForTimeout(300);
  await p.screenshot({ path: out('integ-700-leap.png') });
  console.log('700', errs); await ctx.close();
  // 1280 dark, Pierce applied (Qd1 over c2 onto the a4 knight), then Black replies
  const s1 = E.apply(RICH, E.legalActions(RICH).find((a) => a.t === 'pierce' && a.to === E.sq('a4')));
  const s2 = E.apply(s1, { t: 'move', from: E.sq('h7'), to: E.sq('h6') });
  ({ ctx, p, errs } = await open(1280, 800, 'dark', [RICH, s1, s2]));
  await p.click('#sq-a4'); await p.waitForTimeout(500);
  await p.screenshot({ path: out('integ-1280-dark-pierced.png') });
  console.log('1280d', errs); await ctx.close();
  // 360 light: cannon targeting
  ({ ctx, p, errs } = await open(360, 740, 'light', [RICH]));
  await p.click('#sq-a1'); await p.click('#btn-use'); await p.waitForTimeout(900);
  await p.screenshot({ path: out('integ-360-cannon.png'), fullPage: false });
  await p.evaluate(() => document.getElementById('powers').scrollIntoView());
  await p.screenshot({ path: out('integ-360-card.png') });
  console.log('360', errs); await ctx.close();
  await b.close();
})();
