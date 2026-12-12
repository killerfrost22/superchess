// Throwaway: screenshot index.html at several sizes/themes and report console errors.
const { chromium } = require('playwright');
const path = require('path');
const { pathToFileURL } = require('url');
const URL = pathToFileURL(path.resolve(__dirname, '../index.html')).href;
const OUT = path.resolve(__dirname, 'shots');
require('fs').mkdirSync(OUT, { recursive: true });

(async () => {
  const browser = await chromium.launch();
  const sizes = (process.argv[2] || '390x844,1280x800').split(',');
  const themes = (process.argv[3] || 'light,dark').split(',');
  const full = process.argv[4] === 'full';
  for (const sz of sizes) {
    const [w, h] = sz.split('x').map(Number);
    for (const theme of themes) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, colorScheme: theme === 'dark' ? 'dark' : 'light' });
      const page = await ctx.newPage();
      const errs = [];
      page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text()); });
      page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
      await page.goto(URL);
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await page.waitForTimeout(400);
      const sw = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
      const file = path.join(OUT, `${sz}-${theme}${full ? '-full' : ''}.png`);
      await page.screenshot({ path: file, fullPage: full });
      console.log(sz, theme, 'scrollWidth/clientWidth', sw.join('/'), errs.length ? errs : 'no errors');
      await ctx.close();
    }
  }
  await browser.close();
})();
