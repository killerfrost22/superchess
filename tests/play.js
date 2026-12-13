const { chromium } = require('playwright');
const path = require('path');
const { pathToFileURL } = require('url');
const URL = pathToFileURL(path.resolve(__dirname, '../index.html')).href;
const shot = (p, n) => p.screenshot({ path: path.resolve(__dirname, 'shots/' + n + '.png') });
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(URL);
  await p.click('#sq-e2');
  await shot(p, 'p1-selected');
  await p.click('#sq-e4');
  await p.waitForTimeout(120);
  const thinking = await p.isVisible('#panel-top .thinking');
  const locked = await p.evaluate(() => document.getElementById('board').classList.contains('locked'));
  console.log('thinking visible:', thinking, 'board locked:', locked, 'status:', await p.textContent('#st-msg'));
  await shot(p, 'p2-thinking');
  await p.waitForFunction(() => document.getElementById('st-msg').textContent === 'Your move', null, { timeout: 8000 });
  console.log('after bot:', await p.textContent('#moves'));
  // play a few moves to build power
  for (const [a, c] of [['d2', 'd4'], ['g1', 'f3'], ['b1', 'c3']]) {
    const free = await p.evaluate(([a]) => document.getElementById('sq-' + a).classList.contains('own'), [a]);
    if (!free) continue;
    await p.click('#sq-' + a); await p.click('#sq-' + c);
    await p.waitForFunction(() => document.getElementById('st-msg').textContent.startsWith('Your move') || document.getElementById('st-msg').textContent.startsWith('Check'), null, { timeout: 8000 });
  }
  console.log('log:', await p.textContent('#moves'));
  console.log('power:', await p.textContent('#panel-bottom .pv'));
  // select the e4 pawn and use Charge
  const pawnSq = await p.evaluate(() => { const h = JSON.parse(localStorage.getItem('powerchess.v1')).history; const st = JSON.parse(h[h.length - 1]); for (let sq = 16; sq < 56; sq++) if (st.b[sq] === 'P' && st.b[sq + 8] === '.' && st.b[sq + 16] === '.') return 'abcdefgh'[sq % 8] + (Math.floor(sq / 8) + 1); return null; });
  console.log('pawn for charge:', pawnSq);
  // The Medium bot's replies vary (noise), so sometimes no pawn can Charge; skip the Charge step then.
  if (pawnSq) await p.click('#sq-' + pawnSq);
  if (pawnSq) console.log('card:', await p.textContent('#pp-name'), '|', await p.textContent('#btn-use-lbl'), '| disabled', await p.isDisabled('#btn-use'), '|', await p.textContent('#pp-why'));
  await shot(p, 'p3-card');
  if (pawnSq && !(await p.isDisabled('#btn-use'))) {
    await p.click('#btn-use');
    const tg = await p.$$eval('.sq.pt', (els) => els.map((e) => e.id));
    console.log('targets:', tg);
    await shot(p, 'p4-targeting');
    await p.keyboard.press('Escape');
    console.log('after esc targeting?', await p.$$eval('.sq.pt', (els) => els.length), 'selected still', await p.$$eval('.bg i.sel', (e) => e.length));
    await p.click('#btn-use');
    if (tg.length) { await p.click('#' + tg[0]); await p.waitForTimeout(150); await shot(p, 'p5-charge'); }
    await p.waitForFunction(() => document.getElementById('st-msg').textContent.startsWith('Your move') || document.getElementById('st-msg').textContent.startsWith('Check'), null, { timeout: 8000 });
    console.log('log2:', await p.textContent('#moves'));
  }
  // undo
  const before = await p.evaluate(() => JSON.parse(localStorage.getItem('powerchess.v1')).history.length);
  await p.click('#btn-undo');
  const after = await p.evaluate(() => JSON.parse(localStorage.getItem('powerchess.v1')).history.length);
  console.log('undo history', before, '->', after);
  // keyboard nav
  await p.focus('#sq-e1');
  await p.keyboard.press('ArrowUp');
  console.log('focused after ArrowUp:', await p.evaluate(() => document.activeElement.id));
  // mode dialog
  await p.click('#btn-mode');
  await shot(p, 'p6-dialog');
  await p.keyboard.press('Escape');
  console.log('dialog hidden after Esc:', await p.isHidden('#dlg-mode'));
  await p.click('#btn-mode');
  await p.click('#mo-local');
  await shot(p, 'p7-dialog-local');
  await p.click('#start-local');
  await p.click('#dc-ok');
  console.log('mode label:', await p.textContent('#mode-label'), 'status:', await p.textContent('#st-msg'));
  await p.click('#btn-resign');
  await shot(p, 'p8-resign');
  await p.click('#dc-ok');
  console.log('after resign:', await p.textContent('#st-msg'), 'again visible', await p.isVisible('#btn-again'));
  await shot(p, 'p9-over');
  await p.click('#btn-mode');
  await p.click('#mo-online');
  await shot(p, 'p10-online');
  console.log('online unavailable note visible:', await p.isVisible('#on-unavail'));
  console.log('errors:', errs);
  await b.close();
})();
