// Power flow through the real page (rules v2): Convert, Pierce, Royal swap, castling, undo.
const { chromium } = require('playwright');
const path = require('path');
const { pathToFileURL } = require('url');
const E = require('../engine.js')();
const rows = ['r..qk..r', 'pp.n.ppp', '..p.....', '...p....', '..B.N...', '.....Q..', 'PPP..PPP', 'R...K..R'];
let b = ''; for (let r = 0; r < 8; r++) b += rows[7 - r];
const st = Object.assign(E.newGame(), { b, cs: 'KQkq', pw: { w: 9, b: 9 } });
(async () => {
  const br = await chromium.launch();
  const ctx = await br.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await ctx.addInitScript((d) => { if (!sessionStorage.getItem('s')) { localStorage.setItem('powerchess.v1', d); sessionStorage.setItem('s', '1'); } }, JSON.stringify({ v: 2, mode: 'local', settings: { flipEach: true }, history: [E.encode(st)] }));
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(pathToFileURL(path.resolve(__dirname, '../index.html')).href);
  const last = () => p.evaluate(() => { const h = JSON.parse(localStorage.getItem('powerchess.v1')).history; return JSON.parse(h[h.length - 1]); });
  const power = async (from, to, shot) => { await p.click('#sq-' + from); await p.click('#btn-use'); await p.click('#sq-' + to); if (shot) { await p.waitForTimeout(shot); await p.screenshot({ path: path.resolve(__dirname, 'shots/pw-' + from + to + '.png') }); } await p.waitForTimeout(900); };
  // White: Convert the d5 pawn with the c4 bishop
  await power('c4', 'd5', 250);
  let s = await last(); console.log('convert ->', JSON.stringify(s.last), 'd5:', s.b[35], 'turn', s.turn, 'pw', JSON.stringify(s.pw));
  console.log('orient after flipEach:', await p.evaluate(() => document.getElementById('board').dataset.orient));
  console.log('d5 label:', await p.getAttribute('#sq-d5', 'aria-label'));
  // Black: Pierce from d8 over the d7 knight onto the converted d5 pawn
  await p.click('#sq-d8'); await p.click('#btn-use');
  await p.hover('#sq-d5');
  console.log('pierce targets:', await p.$$eval('.sq.pt', (e) => e.map((x) => x.id)), 'screen marked:', await p.$$eval('.bg i.scr', (e) => e.length), 'label', await p.getAttribute('#sq-d5', 'aria-label'));
  await p.click('#sq-d5'); await p.waitForTimeout(300); await p.screenshot({ path: path.resolve(__dirname, 'shots/pw-d8d5.png') }); await p.waitForTimeout(900);
  s = await last(); console.log('pierce ->', JSON.stringify(s.last), 'd5:', s.b[35], 'pw', JSON.stringify(s.pw));
  // White: royal swap king e1 with the f3 queen (distance 2)
  await power('e1', 'f3', 180);
  s = await last(); console.log('swap ->', JSON.stringify(s.last), 'K at', s.b.indexOf('K'), 'cs', s.cs);
  // Black castles kingside
  await p.click('#sq-e8'); await p.click('#sq-g8'); await p.waitForTimeout(800);
  s = await last(); console.log('castle ->', JSON.stringify(s.last), 'f8:', s.b[61], 'g8:', s.b[62]);
  console.log('dom pieces vs board:', await p.evaluate(() => document.querySelectorAll('#pieces .pc').length), s.b.replace(/\./g, '').length);
  console.log('log:', await p.textContent('#moves'));
  await p.click('#btn-undo'); await p.waitForTimeout(300);
  s = await last(); console.log('undo ->', JSON.stringify(s.last), 'dom pieces', await p.evaluate(() => document.querySelectorAll('#pieces .pc').length), s.b.replace(/\./g, '').length);
  console.log('errors', errs);
  await br.close();
  if (errs.length) process.exit(1);
})();
