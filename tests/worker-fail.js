const { chromium } = require('playwright');
const path = require('path');
const { pathToFileURL } = require('url');
(async () => {
  const b = await chromium.launch();
  for (const mode of ['async-error', 'throws']) {
    const ctx = await b.newContext({ viewport: { width: 800, height: 800 } });
    await ctx.addInitScript((m) => {
      window.__calls = 0;
      if (m === 'throws') window.Worker = function () { throw new Error('blocked'); };
      else window.Worker = class { constructor() { setTimeout(() => this.onerror && this.onerror({ preventDefault() {} }), 30); } postMessage() { window.__calls++; } terminate() {} };
    }, mode);
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(pathToFileURL(path.resolve(__dirname, '../index.html')).href);
    await p.click('#sq-e2'); await p.click('#sq-e4');
    await p.waitForFunction(() => document.getElementById('st-msg').textContent === 'Your move', null, { timeout: 8000 });
    await p.click('#sq-d2'); await p.click('#sq-d4');
    await p.waitForFunction(() => document.getElementById('st-msg').textContent === 'Your move', null, { timeout: 8000 });
    console.log(mode, 'log:', await p.textContent('#moves'), 'errors', errs);
    await ctx.close();
  }
  await b.close();
})();
