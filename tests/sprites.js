const { chromium } = require('playwright');
const path = require('path');
const { pathToFileURL } = require('url');
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1180, height: 560 }, deviceScaleFactor: 1 });
  await p.goto(pathToFileURL(path.resolve(__dirname, '../index.html')).href);
  await p.evaluate(() => {
    const keep = [...document.querySelectorAll('svg.sprites')];
    document.body.innerHTML = '';
    keep.forEach((k) => document.body.appendChild(k));
    const wrap = document.createElement('div');
    wrap.style.cssText = 'padding:10px;display:grid;gap:6px;background:#fbf7f2';
    for (const size of [40, 90]) for (const c of ['w', 'b']) {
      const row = document.createElement('div'); row.style.cssText = 'display:flex';
      ['P','N','B','R','Q','K'].forEach((P, i) => {
        for (const light of [true, false]) {
          const cell = document.createElement('div');
          cell.style.cssText = `width:${size}px;height:${size}px;background:${light ? '#efe2c6' : '#8a5a3c'}`;
          cell.innerHTML = `<svg viewBox="0 0 100 100" style="width:100%;height:100%"><use href="#p-${c}${P}"/></svg>`;
          row.appendChild(cell);
        }
      });
      wrap.appendChild(row);
    }
    document.body.appendChild(wrap);
  });
  await p.waitForTimeout(200);
  await p.screenshot({ path: path.resolve(__dirname, 'shots/sprites.png') });
  await b.close();
})();
