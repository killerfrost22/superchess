// Zoomed clip of the live page for visual checks: node tests/peek.js W H x y w h out [theme] [scale]
const { chromium } = require('playwright');
const path = require('path');
const { pathToFileURL } = require('url');
(async () => {
  const [,, W, H, x, y, w, h, out, theme, scale] = process.argv;
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: +W, height: +H }, deviceScaleFactor: +scale || 2 });
  await ctx.addInitScript((t) => { window.claude = { use: async () => null }; if (t) new MutationObserver((r, mo) => { if (document.documentElement) { document.documentElement.setAttribute('data-theme', t); mo.disconnect(); } }).observe(document, { childList: true }); }, theme || '');
  const p = await ctx.newPage();
  await p.goto(pathToFileURL(path.resolve(__dirname, '../index.html')).href);
  await p.waitForTimeout(500);
  const info = await p.evaluate(() => ['a1', 'a8', 'h1'].map((n) => { const b = document.getElementById('sq-' + n); const i = [...document.getElementById('hit').children].indexOf(b); return n + ':' + document.getElementById('bg').children[i].className; }));
  console.log(info.join(' '));
  await p.screenshot({ path: out, clip: { x: +x, y: +y, width: +w, height: +h } });
  await b.close();
})();
