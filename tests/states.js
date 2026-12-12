const { chromium } = require('playwright');
const path = require('path');
const { pathToFileURL } = require('url');
const E = require('../engine.js')();
const URL = pathToFileURL(path.resolve(__dirname, '../index.html')).href;
function board(rows) { // rows from rank 8 to rank 1
  let b = '';
  for (let r = 7; r >= 0; r--) b += rows[7 - r];
  // convert display (rank8 first) to sq order (rank1 first)
  let out = '';
  for (let r = 0; r < 8; r++) out += rows[7 - r];
  return out;
}
function mk(rows, extra) { return Object.assign(E.newGame(), { b: board(rows), cs: '' }, extra); }
const scen = {
  convert: mk(['r...k..r', 'pp.n.ppp', '..p.....', '...p....', '..B.N...', '.....Q..', 'PPP..PPP', 'R...K..R'], { pw: { w: 8, b: 3 } }),
  pierce: mk(['r...k..r', 'pp.n.ppp', '..p.....', '...p....', '..B.N...', '.....Q..', 'PPP..PPP', 'R...K..R'], { pw: { w: 8, b: 3 } }),
  check: mk(['....k...', '........', '........', '........', '....R...', '........', '........', '....K...'], { turn: 'b', pw: { w: 3, b: 4 } }),
  promo: mk(['.......k', '....P...', '........', '........', '........', '........', '........', '....K...'], { pw: { w: 2, b: 2 } }),
  cannon: mk(['....k...', '........', '........', 'p..n....', '........', '........', '........', 'R...K...'], { pw: { w: 6, b: 2 } }),
  leap: mk(['....k...', '........', '...p....', '........', '........', '........', '........', '.N..K...'], { pw: { w: 6, b: 2 } }),
};
(async () => {
  const b = await chromium.launch();
  for (const [name, st] of Object.entries(scen)) {
    for (const vp of [{ width: 1280, height: 800 }]) {
      const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: 1 });
      await ctx.addInitScript((data) => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('powerchess.v1', data); sessionStorage.setItem('seeded', '1'); } }, JSON.stringify({ v: 2, mode: 'local', settings: { flipEach: false }, history: [E.encode(st)] }));
      const p = await ctx.newPage();
      const errs = []; p.on('pageerror', (e) => errs.push(e.message));
      await p.goto(URL);
      await p.waitForTimeout(300);
      const S = (n) => p.screenshot({ path: path.resolve(__dirname, 'shots/s-' + n + '.png') });
      if (name === 'convert') { await p.click('#sq-c4'); await p.click('#btn-use'); await S('convert-aim'); const t = await p.$$eval('.sq.pt', (e) => e.map((x) => x.id)); console.log('convert targets', t, 'card:', await p.textContent('#pp-why')); await p.click('#' + t[0]); await p.waitForTimeout(280); await S('convert-fx'); await p.waitForTimeout(700); console.log('d5 after convert:', await p.getAttribute('#sq-d5', 'aria-label'), '| log:', await p.textContent('#moves')); }
      if (name === 'pierce') { await p.click('#sq-f3'); await p.click('#btn-use'); const t = await p.$$eval('.sq.pt', (e) => e.map((x) => x.id)); await p.hover('#' + t[0]); console.log('pierce targets', t, 'screen', await p.$$eval('.bg i.scr', (e) => e.length), 'label', await p.getAttribute('#' + t[0], 'aria-label')); await S('pierce-aim'); await p.click('#' + t[0]); await p.waitForTimeout(300); await S('pierce-fx'); await p.waitForTimeout(700); console.log('log:', await p.textContent('#moves')); }
      if (name === 'check') { await S('check'); console.log('check status:', await p.textContent('#st-msg')); }
      if (name === 'promo') { await p.click('#sq-e7'); await p.click('#sq-e8'); await p.waitForTimeout(100); await S('promo'); await p.click('#promo-N'); await p.waitForTimeout(300); console.log('after promo log:', await p.textContent('#moves')); }
      if (name === 'cannon') { await p.click('#sq-a1'); await p.click('#btn-use'); await S('cannon-aim'); const t = await p.$$eval('.sq.pt', (e) => e.map((x) => x.id)); console.log('cannon targets', t); await p.click('#' + t[0]); await p.waitForTimeout(260); await S('cannon-fx'); await p.waitForTimeout(600); console.log('log:', await p.textContent('#moves')); }
      if (name === 'leap') { await p.click('#sq-b1'); await p.click('#btn-use'); const t = await p.$$eval('.sq.pt', (e) => e.map((x) => x.id)); console.log('leap targets', t.length); await S('leap-aim'); await p.click('#' + t[t.length - 1]); await p.waitForTimeout(280); await S('leap-fx'); await p.waitForTimeout(600); console.log('log:', await p.textContent('#moves')); }
      if (errs.length) console.log(name, 'errors', errs);
      await ctx.close();
    }
  }
  await b.close();
})();
