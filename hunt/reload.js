// Does a reload ever lose the game? Many reloads right after moves, and what the page had in storage before and after.
'use strict';
const { launch, NAME, E, open, wait } = require('./h');
(async () => {
  const browser = await launch(); const h = [E.newGame({ hill: true })]; let i = 5; while (h.length < 40) { const a = E.legalActions(h.at(-1)).filter((x) => !E.status(E.apply(h.at(-1), x)).over); i = (i * 7919 + 13) % 104729; h.push(E.apply(h.at(-1), a[i % a.length])); }
  let n = 0, empty = 0, lost = 0; const T0 = Date.now();
  while (Date.now() - T0 < 150000) {
    const { page, ctx } = await open(browser, { save: { v: 2, mode: n % 2 ? 'bot' : 'local', settings: { diff: 'beginner', human: h.at(-1).turn, sideChoice: h.at(-1).turn }, history: h.slice(-12).map((x) => E.encode(x)) }, ctx: { viewport: { width: 768, height: 1024 }, hasTouch: true, isMobile: NAME === 'chromium', reducedMotion: 'reduce' } });
    await page.addInitScript({ content: 'window.__was = { hot: !!window.claude };' });
    for (let k = 0; k < 8; k++) {
      await page.waitForFunction(() => window.__t.canAct() || window.__t.st().over, null, { timeout: 20000 });
      const go = await page.evaluate((k) => { const t = window.__t; if (t.st().over) return false; const c = t.cur(), l = t.legalActions(c).filter((a) => a.t === 'move'); const a = l[(k * 5 + 2) % l.length]; document.getElementById('sq-' + t.E.name(a.from)).click(); document.getElementById('sq-' + t.E.name(a.to)).click(); if (a.promo) document.getElementById('promo-' + a.promo)?.click(); if (k % 3 === 1) document.getElementById('btn-flip').click(); return true; }, k);
      if (k % 2) await wait(k * 40);
      const was = await page.evaluate(() => ({ st: window.__t.G.history.at(-1), n: window.__t.G.history.length, ses: (JSON.parse(sessionStorage.getItem('powerchess.v1')) || { history: [] }).history.length, loc: (JSON.parse(localStorage.getItem('powerchess.v1')) || { history: [] }).history.length, think: window.__t.ui.thinking }));
      await page.reload(); await page.waitForFunction(() => window.__t && window.__was); n++;
      const now = await page.evaluate(() => ({ st: window.__t.G.history.at(-1), n: window.__t.G.history.length, was: window.__was }));
      if (now.was.hot) { empty++; if (empty < 4) console.log('storage empty at reload', JSON.stringify({ k, was: Object.assign({}, was, { st: 0 }), now: Object.assign({}, now, { st: 0 }) })); }
      else if (now.n < was.n) { lost++; if (lost < 4) console.log('LOST', JSON.stringify({ k, was, now })); }
      if (!go) break;
    }
    await ctx.close();
  }
  console.log(NAME, 'reloads', n, 'storage empty', empty, 'game lost with storage there', lost); await browser.close();
})().catch((e) => { console.log('CRASH', e); process.exit(1); });
