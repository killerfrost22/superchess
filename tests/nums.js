const { chromium } = require('playwright');
const path = require('path');
const { pathToFileURL } = require('url');
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 600, height: 160 }, deviceScaleFactor: 1 });
  await p.goto(pathToFileURL(path.resolve(__dirname, '../index.html')).href);
  await p.evaluate(() => document.fonts.ready);
  await p.evaluate(() => { const d = document.createElement('div'); d.style.cssText = 'position:fixed;inset:0;z-index:999;background:#fff;font:400 40px/1.4 var(--sans);padding:10px'; d.innerHTML = '<div>lnum: 0 1 2 3 10 50</div><div style="font-variant-numeric:normal">onum: 0 1 2 3 10 50</div>'; document.body.appendChild(d); });
  await p.screenshot({ path: path.resolve(__dirname, 'shots/nums.png') });
  await b.close();
})();
