const { chromium } = require('playwright');
const path = require('path');
const { pathToFileURL } = require('url');
const E = require('../engine.js')();
const rows = ['r...k..r', 'pp.n.ppp', '..p.....', '...q....', '..B.N...', '.....Q..', 'PPP..PPP', 'R...K..R'];
let b = ''; for (let r = 0; r < 8; r++) b += rows[7 - r];
const st = Object.assign(E.newGame(), { b, cs: '', pw: { w: 8, b: 3 } });
(async () => {
  const br = await chromium.launch();
  for (const [w, h, theme] of [[1280, 800, 'dark'], [390, 844, 'dark']]) {
    const ctx = await br.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, colorScheme: theme });
    await ctx.addInitScript((d) => { if (!sessionStorage.getItem('s')) { localStorage.setItem('powerchess.v1', d); sessionStorage.setItem('s', '1'); } }, JSON.stringify({ v: 2, mode: 'local', settings: {}, history: [E.encode(st)] }));
    const p = await ctx.newPage();
    await p.goto(pathToFileURL(path.resolve(__dirname, '../index.html')).href);
    await p.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await p.click('#sq-f3'); await p.click('#btn-use'); await p.hover('#sq-d5'); await p.waitForTimeout(200);
    await p.screenshot({ path: path.resolve(__dirname, `shots/d-effects-${w}.png`) });
    if (w === 390) { await p.keyboard.press('Escape'); await p.click('#btn-mode'); await p.click('#mo-online'); await p.screenshot({ path: path.resolve(__dirname, 'shots/d-dialog-390.png') }); }
    await ctx.close();
  }
  await br.close();
})();
